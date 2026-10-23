#!/usr/bin/env bash
#
# migration-roundtrip.sh — prove that every reverse script in supabase/rollback/
# takes its migration back out exactly, on a throwaway database.
#
#   bash tools/backup/migration-roundtrip.sh
#
#   exit 0  every reverse script passed, or there is none ("nothing to check")
#   exit 1  a reverse script failed; what differs is printed above the verdict
#   exit 3  SKIPPED: this machine has no initdb (a CI runner); run-all shows SKIP
#
# WHY: a reverse script runs once, by hand, against the live database, on the
# owner's instruction, when something has already gone wrong (World Boss design
# 13.5). That is the worst moment to learn that it leaves a column behind, drops
# one too many, or does not run at all. Nothing else ever executes it, so
# without this nothing would notice it falling out of step with its migration.
#
# WHAT IT DOES, for each supabase/rollback/<S>_<name>_reverse.sql, in a fresh
# cluster of its own:
#   1. a throwaway PostgreSQL cluster in a scratch directory (initdb and
#      pg_ctl, as restore-drill.sh builds its own);
#   2. the stand-in for what Supabase provides and the migrations assume:
#      auth.users (id uuid primary key), auth.uid() answering null, and the
#      roles anon, authenticated and service_role;
#   3. every supabase/migrations/*.sql with a stamp below S, in stamp order;
#   4. one account, its profiles row and its push_subscriptions row;
#   5. the public schema dumped (A), and those rows read;
#   6. migration S (whose effect the next dump must see, or the run fails),
#      then a second push_subscriptions row with nudges = false;
#   7. the reverse script;
#   8. the public schema dumped again (B).
# PASS when A and B are identical once comment and blank lines are dropped, the
# rows of step 4 read exactly as they did, and the nudges = false row is gone;
# and, first, the reverse script is one transaction with lock_timeout first
# and no `if exists` (see shape below: no round trip can see those).
#
# NEVER TOUCHES PRODUCTION. It reads no credential and no db.conf, it clears
# every PG* variable before the first command, and every command it runs names
# the scratch cluster's own socket.
set -uo pipefail
# A valid locale, and the C one. On macOS a postmaster started with no valid
# LC_ALL refuses to run ("postmaster became multithreaded during startup",
# seen here on 2026-10-23 when LANG was unset), and C also gives every sort and
# glob below byte order, so the stamps sort the same way on every machine.
export LC_ALL=C

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
MIG="$ROOT/supabase/migrations"
REV="$ROOT/supabase/rollback"
shopt -s nullglob

# libpq reads PGHOST, PGPORT, PGUSER, PGDATABASE, PGPASSWORD, PGSERVICE,
# PGOPTIONS and more from the environment. A shell that has the production
# connection exported must not be able to point a single command below at it,
# so every one of them goes before anything runs.
for v in $(compgen -e | grep '^PG'); do unset "$v"; done

# The one synthetic account (house rule 27's shape) and the two device rows.
UID_F1="00000000-0000-4000-8000-0000000000f1"
SEEDED="https://push.example.test/roundtrip-seeded"
NUDGES_OFF="https://push.example.test/roundtrip-nudges-off"

# Step 2's stand-in and step 4's rows, kept here rather than in here-documents
# inside $(...), which the macOS /bin/bash (3.2) misparses on some quotes.
STUB_SQL='create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;'
SEED_SQL="insert into auth.users (id) values ('$UID_F1');
insert into public.profiles (id, callsign) values ('$UID_F1', 'Round Trip');
insert into public.push_subscriptions (user_id, endpoint, sub)
  values ('$UID_F1', '$SEEDED', '{\"endpoint\": \"$SEEDED\"}');"

# ---- which reverse scripts, and which migration each one reverses ----------
# A reverse script whose name does not lead to its migration FAILS rather than
# being passed over: a misspelt name would otherwise read "nothing to check"
# and leave the one script that matters unproven.
PAIRS=()
BAD=0
for r in "$REV"/*.sql; do
  b="$(basename "$r")"
  if [[ "$b" =~ ^([0-9]+)_(.+)_reverse\.sql$ ]]; then
    s="${BASH_REMATCH[1]}"; n="${BASH_REMATCH[2]}"
    if [ -f "$MIG/${s}_${n}.sql" ]; then
      PAIRS+=("$s $n")
    else
      echo "  supabase/rollback/$b reverses supabase/migrations/${s}_${n}.sql, and there is no such file"
      echo "rollback round trip: FAIL ($n)"
      BAD=1
    fi
  else
    echo "  supabase/rollback/$b is not named <stamp>_<name>_reverse.sql, so nothing says which migration it reverses"
    echo "rollback round trip: FAIL ($b)"
    BAD=1
  fi
done
if [ "${#PAIRS[@]}" -eq 0 ]; then
  [ "$BAD" -eq 0 ] && { echo "rollback round trip: nothing to check"; exit 0; }
  exit 1
fi

# ---- PostgreSQL 17, the version Supabase runs ------------------------------
# Homebrew's postgresql@17 first, as restore-drill.sh uses it, then whatever
# initdb is on PATH. A CI runner has neither, and that is a SKIP (exit 3), never
# a pass: run-all prints it as "not run, not proven".
PGBIN=""
if [ -x /opt/homebrew/opt/postgresql@17/bin/initdb ]; then
  PGBIN=/opt/homebrew/opt/postgresql@17/bin
elif command -v initdb >/dev/null 2>&1; then
  PGBIN="$(dirname "$(command -v initdb)")"
fi
if [ -z "$PGBIN" ]; then
  [ "$BAD" -ne 0 ] && exit 1
  echo "rollback round trip: SKIP, no initdb on this machine (brew install postgresql@17)"
  exit 3
fi
for t in pg_ctl psql pg_dump; do
  [ -x "$PGBIN/$t" ] || { echo "rollback round trip: FAIL, $PGBIN has initdb but no $t"; exit 1; }
done

# ---- the scratch directory, removed on every way out -----------------------
# Under /tmp, not $TMPDIR: the cluster's socket lives in this directory, a Unix
# socket's path is limited to about 100 bytes, and a macOS $TMPDIR (or a
# session's scratch path) is long enough to push it over, which stops the
# cluster from starting at all.
WORK="$(mktemp -d /tmp/ccrt.XXXXXX)" || { echo "rollback round trip: FAIL, no scratch directory"; exit 1; }
cleanup() {
  local d
  for d in "$WORK"/*/data; do
    [ -f "$d/postmaster.pid" ] && "$PGBIN/pg_ctl" -D "$d" stop -m immediate >/dev/null 2>&1
  done
  rm -rf "$WORK"
}
trap cleanup EXIT
# An interrupted run still stops its cluster: the signal becomes an ordinary
# exit, and the exit runs cleanup.
trap 'exit 1' HUP INT TERM

CL=""   # the current pair's cluster directory; its socket is the only way in
NTH=0   # pairs started, which names each one's directory (c1, c2, ...)
q() { "$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$CL" -U postgres -d roundtrip "$@" 2>&1; }

# say <what failed> [<output>]: the reason, then the output indented under it.
say() {
  echo "  $1"
  [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/      /' | head -40
  return 0
}

# apply <label> <file>: one file through psql, which stops at its first error.
apply() {
  local out
  if ! out="$(q -f "$2")"; then say "$1 did not apply:" "$out"; return 1; fi
}

# dump <path>: the public schema as pg_dump writes it, with its comment lines,
# its blank lines and its \restrict and \unrestrict lines dropped. pg_dump
# 17.6 and later brackets every dump with those two, carrying a key it draws at
# random each time, so two dumps of the very same schema never match on them.
dump() {
  local err
  if ! err="$("$PGBIN/pg_dump" -h "$CL" -U postgres -d roundtrip --schema-only --schema=public -f "$1.raw" 2>&1)"; then
    say "pg_dump failed:" "$err"; return 1
  fi
  # grep exits 1 when every line was dropped: that is an empty dump, which the
  # checks below report by name, not a failure to read the file.
  grep -v -E '^--|^[[:space:]]*$|^\\(un)?restrict ' "$1.raw" > "$1"
  [ "$?" -le 1 ] || { say "could not read the dump back from $1.raw"; return 1; }
}

# shape <file>: what no round trip can see, read from the file itself. Without
# its begin; and commit; a reverse script ends in exactly the same schema, but
# a failure halfway through it on the live database would leave the delete
# and every drop before the failure applied. Without lock_timeout it ends the
# same too, but a drop that waits would queue every sign-in behind it. And an
# `if exists` would let it half-apply against a schema that had drifted and
# report success. So, as house rule 26 reads the migration (comments stripped
# first, so prose cannot satisfy or trip a check): "begin;" is the first
# executable line, "set local lock_timeout = '5s';" the second, "commit;" the
# last, there is no other transaction control between them, and no "if exists".
shape() {
  local lines n bad=""
  lines="$(sed -e 's/--.*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' "$1" | grep -v '^$')"
  n="$(printf '%s\n' "$lines" | grep -c '')"
  printf '%s\n' "$lines" | sed -n 1p | grep -qiE '^begin[[:space:]]*;$' \
    || bad="$bad
\"begin;\" is not its first executable line"
  printf '%s\n' "$lines" | sed -n 2p | grep -qiE "^set[[:space:]]+local[[:space:]]+lock_timeout[[:space:]]*=[[:space:]]*'5s'[[:space:]]*;$" \
    || bad="$bad
\"set local lock_timeout = '5s';\" is not the line straight after \"begin;\""
  printf '%s\n' "$lines" | sed -n '$p' | grep -qiE '^commit[[:space:]]*;$' \
    || bad="$bad
\"commit;\" is not its last executable line"
  [ "$n" -gt 2 ] && printf '%s\n' "$lines" | sed -n "2,$((n - 1))p" \
    | grep -qiE '^(begin|start[[:space:]]+transaction|commit|end|rollback|abort)([[:space:]]+(work|transaction))?([[:space:]]+and([[:space:]]+no)?[[:space:]]+chain)?[[:space:]]*;$' \
    && bad="$bad
transaction control between \"begin;\" and \"commit;\", so it is not one transaction"
  printf '%s\n' "$lines" | grep -qiE '(^|[^a-z0-9_])if[[:space:]]+exists([^a-z0-9_]|$)' \
    && bad="$bad
an \"if exists\": run against a schema that has drifted, it would half-apply and report success"
  [ -z "$bad" ] && return 0
  say "supabase/rollback/$(basename "$1") is not one fail-fast transaction:" "${bad#?}"
  return 1
}

# rows: the seeded rows, read whole. The nudges = false row is left out here
# and checked on its own, so a failure says which of the two went wrong.
rows() {
  q -At \
    -c "select 'auth.users: ' || coalesce(string_agg(u::text, ' ; ' order by u.id), 'no rows') from auth.users u" \
    -c "select 'public.profiles: ' || coalesce(string_agg(p::text, ' ; ' order by p.id), 'no rows') from public.profiles p" \
    -c "select 'public.push_subscriptions: ' || coalesce(string_agg(s::text, ' ; ' order by s.id), 'no rows') from public.push_subscriptions s where s.endpoint <> '$NUDGES_OFF'"
}

# roundtrip <S> <name>: steps 1 to 8 for one pair. 0 PASS, 1 FAIL.
roundtrip() {
  local S="$1" name="$2" m mb s out before after left applied=0
  local MIGF="$MIG/${S}_${name}.sql" REVF="$REV/${S}_${name}_reverse.sql"
  shape "$REVF" || return 1
  NTH=$((NTH + 1)); CL="$WORK/c$NTH"
  mkdir "$CL" || { say "could not make $CL"; return 1; }
  echo "rollback round trip: ${S}_${name} (PostgreSQL $("$PGBIN/initdb" --version | sed -E 's/^[^)]*\) *//'), scratch $CL)"

  # 1. The cluster. No TCP at all: the socket sits in this run's own scratch
  # directory, which nothing else can be listening in, so there is no port to
  # find free, no race for one between the check and the start, and no way to
  # reach somebody else's cluster (restore-drill.sh's refusal exists for exactly
  # that). fsync off because the cluster is thrown away when the run ends.
  if ! out="$("$PGBIN/initdb" -D "$CL/data" -U postgres --auth=trust --no-locale --encoding=UTF8 2>&1)"; then
    say "initdb failed:" "$out"; return 1
  fi
  printf "listen_addresses = ''\nunix_socket_directories = '%s'\nfsync = off\n" "$CL" >> "$CL/data/postgresql.conf"
  if ! "$PGBIN/pg_ctl" -D "$CL/data" -l "$CL/server.log" -w -t 60 start >/dev/null 2>&1; then
    say "pg_ctl could not start the scratch cluster:" "$(tail -10 "$CL/server.log" 2>/dev/null)"; return 1
  fi
  if ! out="$("$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$CL" -U postgres -d postgres -c 'create database roundtrip' 2>&1)"; then
    say "could not create the scratch database:" "$out"; return 1
  fi

  # 2. What Supabase makes in every project and the migrations name: the
  # auth.users table their foreign keys point at, the auth.uid() their policies
  # call, and the three roles their grants and policies name.
  out="$(printf '%s\n' "$STUB_SQL" | q)" || { say "the auth stand-in did not apply:" "$out"; return 1; }

  # 3. Every earlier migration, in stamp order. A file without a stamp cannot
  # be placed in that order, so it fails the run rather than being guessed at.
  for m in "$MIG"/*.sql; do
    mb="$(basename "$m")"
    [[ "$mb" =~ ^([0-9]+)_ ]] || { say "supabase/migrations/$mb has no <stamp>_ prefix, so its place in the order is unknown"; return 1; }
  done
  while IFS= read -r mb; do
    [ -n "$mb" ] || continue
    s="${mb%%_*}"
    (( 10#$s < 10#$S )) || continue
    apply "supabase/migrations/$mb" "$MIG/$mb" || return 1
    applied=$((applied + 1))
  done < <(for m in "$MIG"/*.sql; do basename "$m"; done | sort -t_ -k1,1n)
  echo "  applied the $applied migrations before $S"

  # 4. One account with the rows a player has.
  out="$(printf '%s\n' "$SEED_SQL" | q)" || { say "the seed rows did not insert:" "$out"; return 1; }

  # 5. A: the schema, and the rows, before migration S.
  dump "$CL/A.sql" || return 1
  grep -q '^CREATE TABLE public.push_subscriptions ($' "$CL/A.sql" \
    || { say "the dump before the migration holds no push_subscriptions table, so it is not a dump of this schema"; return 1; }
  before="$(rows)" || { say "could not read the seeded rows:" "$before"; return 1; }
  case "$before" in
    *"no rows"*) say "a seeded row is missing before the migration has even run:" "$before"; return 1 ;;
  esac

  # 6. Migration S, and a device that wants World Boss alerts and no nudges:
  # exactly the row the reverse script must delete before it drops the column.
  apply "supabase/migrations/${S}_${name}.sql" "$MIGF" || return 1
  # The dump must see what the migration makes. If it cannot (a migration
  # that changes only rows, or only another schema), A equals B whatever the
  # reverse does, and a PASS would prove nothing, so that is a FAIL.
  dump "$CL/M.sql" || return 1
  if cmp -s "$CL/A.sql" "$CL/M.sql"; then
    say "the dump after the migration is the dump before it: it cannot see what the migration makes, so comparing it would prove nothing"
    return 1
  fi
  out="$(q -At -c "insert into public.push_subscriptions (user_id, endpoint, sub, nudges, wb_alerts)
                   values ('$UID_F1', '$NUDGES_OFF', '{\"endpoint\": \"$NUDGES_OFF\"}', false, true)" \
               -c "select count(*) from public.push_subscriptions where endpoint = '$NUDGES_OFF' and nudges = false")"
  [ "$out" = "1" ] || { say "the nudges = false row did not insert, so its deletion would prove nothing:" "$out"; return 1; }

  # 7. The reverse.
  apply "supabase/rollback/${S}_${name}_reverse.sql" "$REVF" || return 1

  # 8. B, and the three checks.
  dump "$CL/B.sql" || return 1
  after="$(rows)" || { say "could not read the rows after the reverse:" "$after"; return 1; }
  left="$(q -At -c "select count(*) from public.push_subscriptions where endpoint = '$NUDGES_OFF'")" \
    || { say "could not look for the nudges = false row:" "$left"; return 1; }

  local fails=0
  if ! out="$(diff -u -L 'before the migration' -L 'after the reverse' "$CL/A.sql" "$CL/B.sql")"; then
    echo "  the public schema after the reverse is not the schema before the migration:"
    printf '%s\n' "$out" | sed 's/^/      /'
    fails=1
  fi
  if [ "$before" != "$after" ]; then
    say "the seeded rows did not survive the reverse. Before, then after:" "$before
$after"
    fails=1
  fi
  if [ "$left" != "0" ]; then
    say "the nudges = false row is still there ($left), so a reverted server would start sending that device turn nudges"
    fails=1
  fi
  return "$fails"
}

STATUS="$BAD"
for p in "${PAIRS[@]}"; do
  S="${p%% *}"; name="${p#* }"
  if roundtrip "$S" "$name"; then
    echo "rollback round trip: PASS ($name)"
  else
    echo "rollback round trip: FAIL ($name)"
    STATUS=1
  fi
  # Each pair's cluster stops as soon as it is done with, not at exit.
  [ -f "$CL/data/postmaster.pid" ] && "$PGBIN/pg_ctl" -D "$CL/data" stop -m immediate >/dev/null 2>&1
done
exit "$STATUS"
