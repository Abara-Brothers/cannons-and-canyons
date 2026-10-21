#!/usr/bin/env bash
#
# restore-drill.sh — prove the backup can actually be restored.
#
#   bash tools/backup/restore-drill.sh [<backup-dir>]     # default: newest in backups/
#
# WHY: a backup that has never been restored is a hypothesis. The 2026-08-14
# drill proved the restore PATH, but it did so with dumps produced by the
# Supabase CLI; on 2026-08-17 that producer was replaced with pg_dump, so that
# evidence no longer covers the files actually on disk.
#
# WHAT IT SIMULATES — RESTORE.md Case 2, "the project is gone, rebuild":
#   1. roles.sql        from the backup
#   2. auth schema DDL  pulled live from production, standing in for what
#                       Supabase creates automatically in a fresh project
#                       (our migrations do NOT create auth, and cannot)
#   3. supabase/migrations/*.sql   the repo rebuilding `public` from scratch
#   4. auth.sql         data — MUST precede public.sql
#   5. public.sql       data — every row FKs to auth.users
#
# Then it compares row counts against production and checks the foreign key
# that made the 2026-08-14 drill fail. Everything happens in a throwaway
# cluster on port 55432; nothing touches production but one read.
set -uo pipefail

PGV="/opt/homebrew/opt/postgresql@17/bin"
[ -x "$PGV/psql" ] || { echo "PostgreSQL 17 not found: brew install postgresql@17" >&2; exit 1; }
export PATH="$PGV:/opt/homebrew/opt/libpq/bin:$PATH"
export LC_ALL=en_US.UTF-8
# Both sides must render timestamps identically or the content hashes compare
# formatting, not data. Supabase runs UTC; a local cluster inherits the Mac's
# zone, so the same instant renders as +10 here and +00 there and every hash
# differs for a reason that has nothing to do with the backup.
export PGTZ=UTC

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
# The same list of optional tables backup.sh counts, the same probe that asks
# which of them exist, and the same function that says which are missing.
# Written twice, the two would drift, and the drill would be judging a manifest
# against a different idea of the schema.
. "$HERE/lib-counts.sh"
# Filter to STAMP-SHAPED directories. backups/ also holds offsite/, whose mtime
# jumps to newest every time an archive is written — after which this selector
# picked offsite/ and the command aborted with "no usable backup found", which
# was false: several usable backups were sitting right there.
SRC="${1:-$(ls -1dt "$ROOT"/backups/*/ 2>/dev/null | grep -E '/[0-9]{8}T[0-9]{6}Z/$' | head -1)}"
[ -n "$SRC" ] && [ -s "$SRC/auth.sql" ] || { echo "no usable backup found in $ROOT/backups" >&2; exit 1; }

PORT=55432
D="$(mktemp -d /tmp/ccdrill.XXXXXX)"
trap 'pg_ctl -D "$D/data" stop -m immediate >/dev/null 2>&1; rm -rf "$D"' EXIT

echo "restoring: $SRC"
echo "scratch  : $D"

initdb -D "$D/data" -U postgres --encoding=UTF8 >"$D/initdb.log" 2>&1 || { tail -5 "$D/initdb.log"; exit 1; }
# REFUSE if something already owns the port. Without this the readiness probe
# below cannot tell whose cluster answered: pg_ctl's failure was discarded
# (>/dev/null with no `||`, and `set -uo pipefail` has no -e), the probe passed
# against the FOREIGN cluster, and everything after it — roles, the live auth DDL,
# the migrations, and auth.sql with real users' emails — was replayed into a
# database this script does not own and its EXIT trap does not clean up.
if psql -h 127.0.0.1 -p "$PORT" -U postgres -Atc 'select 1' >/dev/null 2>&1; then
  echo "REFUSING: something is already listening on port $PORT. The drill will not" >&2
  echo "          write production data into a cluster it does not own." >&2
  exit 1
fi
pg_ctl -D "$D/data" -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp" \
       -l "$D/server.log" start >/dev/null 2>&1 \
  || { echo "pg_ctl failed to start the drill cluster:" >&2; tail -10 "$D/server.log" >&2; exit 1; }
for i in $(seq 1 20); do psql -h 127.0.0.1 -p $PORT -U postgres -Atc "select 1" >/dev/null 2>&1 && break; sleep 1; done
psql -h 127.0.0.1 -p $PORT -U postgres -Atc "select 1" >/dev/null 2>&1 || { tail -10 "$D/server.log"; exit 1; }

# A shell FUNCTION, not a variable holding a command line: under zsh an
# unquoted "$CMD" is NOT word-split, so it is looked up as a single executable
# name and silently fails. That produced a clean-looking pass on a drill where
# nothing had run at all.
pd() { psql -h 127.0.0.1 -p $PORT -U postgres -d drill -v ON_ERROR_STOP=0 "$@" 2>&1; }

psql -h 127.0.0.1 -p $PORT -U postgres -q -c "create database drill" >/dev/null 2>&1

# step <label> <file> [regex matching errors that are EXPECTED here]
#
# The third argument is not a way to make the drill go green. Roles on Supabase
# are platform-managed: they already exist, and the login doing the restore is
# not `supabase_admin`, so re-creating or re-granting them is refused. Those
# refusals say nothing about whether the DATA is restorable, and they would
# happen against a real fresh Supabase project too. Anything NOT matching the
# expected pattern is still counted as a genuine failure.
step() {
  local out all real benign
  out="$(pd -q -f "$2")"
  # Match BOTH shapes. `ERROR:` is what the SERVER says; `psql: error:` (lowercase,
  # client-side) is what a connection failure, a missing file or a bad flag says —
  # and grepping only the first reported "clean" for a step that never ran at all.
  all="$(printf '%s\n' "$out" | grep -E 'ERROR:|psql: error:|FATAL:' || true)"
  if [ -z "$all" ]; then
    printf '  %-34s %s\n' "$1" "clean"; return
  fi
  if [ -n "${3:-}" ]; then
    real="$(printf '%s\n' "$all" | grep -Ev "$3" || true)"
    benign="$(printf '%s\n' "$all" | grep -Ec "$3" || true)"
  else
    real="$all"; benign=0
  fi
  local rn=0
  [ -n "$real" ] && rn="$(printf '%s\n' "$real" | grep -cE 'ERROR:|psql: error:|FATAL:' || true)"
  if [ "$rn" -eq 0 ]; then
    printf '  %-34s %s\n' "$1" "clean ($benign expected refusals, see note)"
  else
    printf '  %-34s %s\n' "$1" "$rn UNEXPECTED ERRORS"
    printf '%s\n' "$real" | sed -E 's/^.*(ERROR:)/      \1/' | sort -u | head -8
  fi
  ERRS=$((ERRS + rn))
}

echo
echo "== pulling the auth schema from production (read-only) =="
PW="$(security find-generic-password -s cc-supabase-db-password -w 2>/dev/null)"
getc() { grep -E "^$1=" "$HERE/db.conf" | head -1 | cut -d= -f2-; }
if ! env PGHOST="$(getc PGHOST)" PGPORT="$(getc PGPORT)" PGUSER="$(getc PGUSER)" \
         PGDATABASE="$(getc PGDATABASE)" PGPASSWORD="$PW" \
     pg_dump --schema-only --schema=auth --no-owner --no-privileges -f "$D/auth-schema.sql" 2>"$D/pgdump.err"; then
  echo "  FAILED to read the auth schema — see $D/pgdump.err"; exit 1
fi
echo "  auth DDL: $(wc -l < "$D/auth-schema.sql" | tr -d ' ') lines"

ERRS=0
echo
echo "== restoring, in dependency order =="
step "1. roles.sql"        "$SRC/roles.sql" \
     "already exists|permission denied to (alter role|grant privileges as role)"
step "2. auth schema DDL"  "$D/auth-schema.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  step "3. $(basename "$f" | cut -c1-28)" "$f"
done
step "4. auth.sql (data)"  "$SRC/auth.sql"
step "5. public.sql (data)" "$SRC/public.sql"

echo
echo "== verifying against production =="
# Normalise BOTH sides identically. Comparing a squeezed string against an
# unsqueezed one reported a MISMATCH on numbers that were in fact equal.
norm() { printf '%s' "$1" | tr -s ' ' ' ' | sed -e 's/^ *//' -e 's/ *$//'; }
LIVE="$(norm "$(grep '^live_rows' "$SRC/MANIFEST.txt" 2>/dev/null | cut -d: -f2-)")"
# The restored side is counted the way backup.sh counted production: ask which
# optional tables this cluster has, then count exactly those. A fixed list here
# fails the whole statement on the first table the migrations in this checkout
# do not create yet (42P01), and every count with it.
R_PROBE="$(pd -Atc "$(counts_probe_sql)" | tr -d '\r')"
case "$R_PROBE" in
  ok:*) R_PRESENT="${R_PROBE#ok:}" ;;
  *)    R_PRESENT="" ;;
esac
GOT="$(norm "$(pd -Atc "$(counts_sql $R_PRESENT)")")"
echo "  at dump time : $LIVE"
echo "  restored     : $GOT"
# Compare FIELD BY FIELD over the keys the manifest actually carries, not as one
# string. A manifest written before a table existed names fewer keys, and a
# whole-string compare would report MISMATCH for every archive taken before
# phase 6 — a drill that cries wolf is a drill nobody runs, which costs more
# than the check is worth. Keys the manifest does not name are still printed on
# the line above, so a new table is visible even when the backup predates it.
# 'unavailable' is what backup.sh wrote whenever the counts query failed, and
# every backup taken between the phase 6 commit and this fix carries it. Reading
# it as a key and reporting "MISMATCH on: unavailable" told an operator his
# restore was wrong when what is wrong is that this manifest never counted.
if [ -z "$LIVE" ] || [ "$LIVE" = "unavailable" ]; then
  echo "  live_rows is '${LIVE:-(no such line)}' — this manifest can verify nothing"; ERRS=$((ERRS + 1))
else
  MISS=""
  for kv in $LIVE; do
    case " $GOT " in
      *" $kv "*) ;;
      *) MISS="$MISS $kv" ;;
    esac
  done
  [ -z "$MISS" ] && echo "  MATCH" || { echo "  MISMATCH on:$MISS"; ERRS=$((ERRS + 1)); }
fi

echo
echo "== content fidelity (hashes, never the data itself) =="
# Row counts can match while every value is wrong. These hashes compare the
# actual contents, computed identically on both sides.
#
# Production keeps moving while the drill runs, so mutable rows are excluded
# by the dump's own timestamp rather than pretending the two are frozen: a
# profile touched after the dump SHOULD differ, and counting those separately
# is the difference between a real check and one tuned to pass.
prod() {
  env PGHOST="$(getc PGHOST)" PGPORT="$(getc PGPORT)" PGUSER="$(getc PGUSER)" \
      PGDATABASE="$(getc PGDATABASE)" PGPASSWORD="$PW" PGCONNECT_TIMEOUT=30 \
      psql -Atc "$1" 2>/dev/null
}
TS="$(grep '^taken_at' "$SRC/MANIFEST.txt" | cut -d: -f2- | tr -d ' ' \
      | sed -E 's/^([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z$/\1-\2-\3 \4:\5:\6+00/')"
echo "  dump taken at: $TS"

# WHAT SCHEMA DOES PRODUCTION ACTUALLY HAVE? Migrations are applied by hand,
# after the deploy, so for the whole window between the two, production lacks
# what the newest migration adds (phase 6: three profile columns and four tables;
# build 10: the three World Boss tables) — while the restored side, which step 3
# built from supabase/migrations/*.sql, has it.
# Asking production for a column it does not have is 42703 and for a table it
# does not have is 42P01; prod() discards stderr, so either one comes back as an
# empty string and the comparison below prints DIFFERS. Four of them, on the one
# command the owner runs to decide whether his backup is sound BEFORE a risky
# migration — and nothing in the output would tell him that the backup is fine
# and only the production schema is a migration behind.
#
# A drill that cries wolf is a drill nobody runs: the sentence the row-count
# block above was written for, applied to the hashes that did not get it.
#
# The 'ok:' prefix separates "the answer is none" from "there was no answer".
# An unreachable production must keep failing loudly — never be quietly
# rewritten as "not migrated yet", which would turn this guard into a way of
# passing a drill that proved nothing.
P6_COLS="$(prod "select 'ok:' || count(*) from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles'
                    and column_name in ('friend_code','callsign_key','callsign_set_at')")"
P6_PROBE="$(prod "$(counts_probe_sql)")"
case "$P6_PROBE" in
  ok:*) P6_ABSENT="$(counts_absent ${P6_PROBE#ok:})" ;;
  *)    P6_ABSENT="" ;;
esac
[ -n "$P6_ABSENT" ] && echo "  not in production yet: $P6_ABSENT (any hash of these is SKIPPED below, not failed)"

Q_USERS="select md5(string_agg(id::text||'|'||coalesce(role,'')||'|'||coalesce(email,'')||'|'||created_at::text||'|'||coalesce(is_anonymous::text,''), chr(10) order by id::text)) from auth.users"
Q_PROF="select md5(string_agg(id::text||'|'||coalesce(callsign,'')||'|'||coalesce(progression::text,'')||'|'||coalesce(progression_version::text,'')||'|'||coalesce(friend_code,'')||'|'||coalesce(callsign_key,'')||'|'||coalesce(callsign_set_at::text,'')||'|'||created_at::text, chr(10) order by id::text)) from public.profiles where updated_at <= '$TS'::timestamptz"
# Before the migration the three new columns do not exist on the production side,
# so the hash is computed WITHOUT them — the same query on both sides, still
# comparing every byte that exists in both schemas. Dropping the profiles pair
# entirely would throw away the one check this drill exists to make; it is the
# fingerprint, not a nice-to-have.
Q_PROF_PRE="select md5(string_agg(id::text||'|'||coalesce(callsign,'')||'|'||coalesce(progression::text,'')||'|'||coalesce(progression_version::text,'')||'|'||created_at::text, chr(10) order by id::text)) from public.profiles where updated_at <= '$TS'::timestamptz"
PROF_NOTE=""
case "$P6_COLS" in
  ok:3) ;;
  ok:0) Q_PROF="$Q_PROF_PRE"; PROF_NOTE="  (without the phase 6 columns — production is not migrated)" ;;
  # One or two of three is not a window to tolerate, it is a HALF-APPLIED
  # migration, which is the state the owner steps promise cannot happen. Say so
  # in the loudest words this script has, and still compare what both sides do
  # have so the run is not wasted.
  ok:*) Q_PROF="$Q_PROF_PRE"
        PROF_NOTE="  (without the phase 6 columns — SCHEMA IS HALF APPLIED)"
        echo "  WARNING: production has ${P6_COLS#ok:} of the 3 phase 6 profile columns."
        echo "           The migration is HALF APPLIED. Stop and look before trusting anything below."
        ERRS=$((ERRS + 1)) ;;
  *) ;;
esac

# The social tables have no updated_at, so they are filtered on created_at
# instead: a friendship made after the dump is SUPPOSED to be absent from the
# restore, and hashing it would fail the drill for doing its job. coalesce to
# 'no-rows' because md5(NULL) is NULL, and the comparison below treats an empty
# prod-side answer as a failure — an empty table would otherwise read DIFFERS.
#
# friend_requests is deliberately absent: rows there are deleted the moment they
# are accepted or declined, so a hash of it flaps for reasons that have nothing
# to do with the backup. The row counts above still cover it.
Q_FRIEND="select coalesce(md5(string_agg(user_a::text||'|'||user_b::text, chr(10) order by user_a::text, user_b::text)), 'no-rows') from public.friendships where created_at <= '$TS'::timestamptz"
Q_BLOCKS="select coalesce(md5(string_agg(blocker::text||'|'||blocked::text, chr(10) order by blocker::text, blocked::text)), 'no-rows') from public.blocks where created_at <= '$TS'::timestamptz"
Q_REPORTS="select coalesce(md5(string_agg(id::text||'|'||reporter::text||'|'||reported::text||'|'||callsign, chr(10) order by id)), 'no-rows') from public.name_reports where created_at <= '$TS'::timestamptz"
# match_results is the evidence base for server-derived entitlement and is never
# swept, so it is hashed column by column, like the tables above; a result is
# written once, when the match ends, so ended_at is the cut-off.
Q_MATCHES="select coalesce(md5(string_agg(id::text||'|'||mode||'|'||players::text||'|'||player_count::text||'|'||vs_bot::text||'|'||coalesce(winner_seat::text,'')||'|'||coalesce(winner_user::text,'')||'|'||coalesce(golf::text,'')||'|'||ended_at::text, chr(10) order by id)), 'no-rows') from public.match_results where ended_at <= '$TS'::timestamptz"
# world_boss_results is hashed as WHOLE ROWS. The table is created complete by
# the one build 10 migration on both sides, so its column order is the same on
# both; naming its columns here would tie this drill to a migration it cannot
# see. Rows are written once, at the end of a fight, so created_at is the cut-off.
Q_WB_RESULTS="select coalesce(md5(string_agg(r::text, chr(10) order by r.id)), 'no-rows') from public.world_boss_results r where r.created_at <= '$TS'::timestamptz"

for pair in "auth.users|$Q_USERS" "public.profiles|$Q_PROF" \
            "public.friendships|$Q_FRIEND" "public.blocks|$Q_BLOCKS" \
            "public.name_reports|$Q_REPORTS" "public.match_results|$Q_MATCHES" \
            "public.world_boss_results|$Q_WB_RESULTS"; do
  label="${pair%%|*}"; q="${pair#*|}"
  # A table production does not have yet is a known state with a name, not a
  # mismatch. It is NOT counted as an error: the restored side is right, the
  # backup is intact, and the schema is simply one hand-applied migration behind.
  case " $P6_ABSENT " in
    *" ${label#public.} "*)
      printf '  %-26s SKIPPED    (not in production yet — its migration is unapplied)\n' "$label"
      continue ;;
  esac
  note=""; [ "$label" = "public.profiles" ] && note="$PROF_NOTE"
  a="$(prod "$q")"; b="$(pd -Atc "$q" | tr -d '\r')"
  if [ -n "$a" ] && [ "$a" = "$b" ]; then
    printf '  %-26s IDENTICAL  (md5 %s)%s\n' "$label" "$(printf '%s' "$a" | cut -c1-12)" "$note"
  else
    printf '  %-26s DIFFERS    prod=%s restored=%s%s\n' "$label" "$(printf '%s' "$a" | cut -c1-12)" "$(printf '%s' "$b" | cut -c1-12)" "$note"
    ERRS=$((ERRS + 1))
  fi
done
DRIFT="$(prod "select count(*) from public.profiles where updated_at > '$TS'::timestamptz")"
echo "  profiles changed in production since the dump: ${DRIFT:-?} (excluded above, not a fault)"

echo
echo "== the foreign key that failed the 2026-08-14 drill =="
ORPH="$(pd -Atc "select count(*) from public.profiles p
                 where not exists (select 1 from auth.users u where u.id = p.id)")"
echo "  profiles with no auth.users row: $ORPH"
[ "$ORPH" = "0" ] || ERRS=$((ERRS + 1))

echo
if [ "$ERRS" -eq 0 ]; then
  echo "DRILL PASSED — this backup restores."
else
  echo "DRILL FAILED — $ERRS problem(s) above. The backup is NOT proven restorable."
fi
exit $([ "$ERRS" -eq 0 ] && echo 0 || echo 1)
