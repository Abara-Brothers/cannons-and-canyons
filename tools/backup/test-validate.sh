#!/usr/bin/env bash
#
# Tests for validate_db_password and for the live_rows query builder. Every
# credential value below is FAKE and nothing here touches a database.
#
# These exist because the check they replace was itself a shell-pattern bug:
# `case` patterns passed as function arguments matched nothing and reported a
# malformed value as clean. Pattern matching that has not been run is not
# pattern matching.
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/lib-validate.sh"
. "$HERE/lib-counts.sh"
. "$HERE/lib-alert.sh"
. "$HERE/lib-retry.sh"
. "$HERE/lib-awake.sh"

pass=0; fail=0
ok(){ if validate_db_password "$2" >/dev/null; then echo "  ok    $1"; pass=$((pass+1));
      else echo "  FAIL  $1 — rejected: $(validate_db_password "$2")"; fail=$((fail+1)); fi; }
bad(){ local r; if r="$(validate_db_password "$3")"; then echo "  FAIL  $1 — ACCEPTED"; fail=$((fail+1)); return; fi
       case "$r" in *"$2"*) echo "  ok    $1"; pass=$((pass+1));; *) echo "  FAIL  $1 — wrong reason: $r"; fail=$((fail+1));; esac; }

echo "== accepts real passwords, including awkward ones =="
ok  "ordinary generated password"      'Ilxxxx2MGCg2x50yp'
ok  "contains punctuation"             'p@ss!w#rd$%^&*()'
ok  "contains an interior space"       'correct horse battery staple'
ok  "contains brackets legitimately"   'ab[cd]ef'
ok  "very long"                        "$(printf 'a%.0s' $(seq 1 200))"

echo "== rejects the wrong secret =="
bad "empty"                  "empty"             ""
bad "whole URI pasted"       "connection string" 'postgresql://postgres.abc:Fake@aws-1.pooler.supabase.com:5432/postgres'
bad "service key"            "API key"           'sb_secret_FAKEFAKEFAKE'
bad "publishable key"        "API key"           'sb_publishable_FAKEFAKE'
bad "legacy JWT"             "API key"           'eyJhbGciOiJIUzI1NiJ9.FAKE.FAKE'
bad "placeholder text"       "placeholder"       '[YOUR-PASSWORD]'

echo "== rejects invisible paste artefacts =="
bad "leading space"          "paste artefact"    ' FakePassw0rd'
bad "trailing space"         "paste artefact"    'FakePassw0rd '

is(){ if [ "$2" = "$3" ]; then echo "  ok    $1"; pass=$((pass+1));
      else echo "  FAIL  $1 — got [$2] want [$3]"; fail=$((fail+1)); fi; }
has(){ case "$2" in *"$3"*) echo "  ok    $1"; pass=$((pass+1));;
       *) echo "  FAIL  $1 — [$3] is missing"; fail=$((fail+1));; esac; }
hasnt(){ case "$2" in *"$3"*) echo "  FAIL  $1 — [$3] is there"; fail=$((fail+1));;
         *) echo "  ok    $1"; pass=$((pass+1));; esac; }

# WHY THESE EXIST: the phase 6 commit put all seven counts in one SELECT, so the
# four tables that do not exist until the owner applies the migration by hand
# took the three that have always worked down with them. The manifest then read
# `live_rows  : unavailable`, and backup-auto.sh refused to bless a perfectly
# good dump with "no accounts". Nothing in the suite ran backup.sh, so nothing
# saw it. These run the builder itself, with no database, in both windows.
echo
echo "== the live_rows query names only tables that exist =="
q_none="$(counts_sql)"
has   "before the migration: still counts auth.users"   "$q_none" "from auth.users"
has   "before the migration: still counts profiles"     "$q_none" "from public.profiles"
has   "before the migration: still counts push_subs"    "$q_none" "from public.push_subscriptions"
for t in friendships friend_requests blocks name_reports; do
  hasnt "before the migration: never names $t"          "$q_none" "public.$t"
done
q_all="$(counts_sql friendships friend_requests blocks name_reports)"
for t in friendships friend_requests blocks name_reports; do
  has   "after the migration: counts $t"                "$q_all"  "from public.$t"
  has   "after the migration: labels it $t="            "$q_all"  "' $t='"
done
q_some="$(counts_sql blocks name_reports)"
has   "half a schema: counts the table that is there"   "$q_some" "from public.blocks"
hasnt "half a schema: omits the one that is not"        "$q_some" "public.friendships"

echo "== which tables are named as absent =="
is "none present names all ten"   "$(counts_absent)" "${CC_OPTIONAL_TABLES-}"
is "all ten present names none"   "$(counts_absent ${CC_OPTIONAL_TABLES-})" ""
is "the phase 6 four present names the other six" "$(counts_absent friendships friend_requests blocks name_reports)" \
   "match_results error_reports name_reservations world_boss_events world_boss_results world_boss_records"
is "two present names the other eight" "$(counts_absent friendships blocks)" \
   "friend_requests name_reports match_results error_reports name_reservations world_boss_events world_boss_results world_boss_records"

# The contract between backup.sh's manifest line and the two scripts that read
# it: backup-auto.sh:106 and offsite.sh:181 both pull auth.users out with this
# exact sed, and refuse the backup when it yields nothing. The refusal must stay
# armed for an empty database and must not fire for an un-migrated one.
echo "== what backup-auto.sh and offsite.sh read out of that line =="
users_of(){ printf '%s' "$1" | sed -n 's/.*auth\.users=\([0-9][0-9]*\).*/\1/p'; }
is "an un-migrated line still yields the account count" \
   "$(users_of 'auth.users=17 profiles=15 push_subs=0')" "17"
is "a migrated line still yields it" \
   "$(users_of 'auth.users=17 profiles=15 push_subs=0 friendships=2 friend_requests=0 blocks=1 name_reports=0')" "17"
is "'unavailable' still yields nothing, so the guard still refuses" \
   "$(users_of 'unavailable')" ""
is "an empty database still yields 0, so the guard still refuses" \
   "$(users_of 'auth.users=0 profiles=0 push_subs=0')" "0"


# ---------------------------------------------------------------------------
# THE ALARM (lib-alert.sh) and THE RETRY SCHEDULE (lib-retry.sh).
#
# These are pinned here for the same reason everything above is: the code that
# only runs when something has already gone wrong is the code nobody ever sees
# run. A backoff that returns an empty string, or an alert whose text does not
# survive a pg_dump error message with quotes in it, fails silently ON THE ONE
# DAY IT MATTERS. No database, no credentials, and nothing here puts a window on
# anybody's screen.

echo
echo "== the retry schedule never runs off the end of its own list =="
is "first wait"                   "$(backoff_for 1 15 60 180)" "15"
is "second wait"                  "$(backoff_for 2 15 60 180)" "60"
is "third wait"                   "$(backoff_for 3 15 60 180)" "180"
is "past the end reuses the last" "$(backoff_for 9 15 60 180)" "180"
is "a one-entry list"             "$(backoff_for 4 7)"         "7"
# The bug this exists for: an empty wait is a hot retry loop against a pooler
# that just dropped the connection, and `sleep ""` under set -e kills the backup
# on the RECOVERY path rather than on the fault.
case "$(backoff_for 3 15 60 180)" in "") echo "  FAIL  a wait is never empty"; fail=$((fail+1));;
  *) echo "  ok    a wait is never empty"; pass=$((pass+1));; esac

echo "== the alert text survives the errors it has to carry =="
# THE REAL MESSAGE from backups/backup.log, 2026-08-30. It contains double
# quotes; unescaped they close the AppleScript literal early and osascript dies
# with a syntax error — the alarm failing on exactly the failure it reports.
dns_err='pg_dump: error: could not translate host name "aws-0-ap-southeast-1.pooler.supabase.com" to address'
has   "a double quote is escaped"      "$(as_quote "$dns_err")"       '\"aws-0'
hasnt "and is not left bare"           "$(as_quote 'say "hi"')"       'say "hi"'
is    "a backslash is escaped first"   "$(as_quote 'a\b')"            'a\\b'
is    "plain text is untouched"        "$(as_quote 'nothing to do')"  'nothing to do'
if command -v osascript >/dev/null 2>&1; then
  # Compile the real literal — assign it to a variable and measure it, so this
  # proves the quoting parses WITHOUT displaying anything.
  if osascript -e "set m to \"$(as_quote "$dns_err")\"" -e "return length of m" >/dev/null 2>&1; then
    echo "  ok    the escaped message compiles as AppleScript"; pass=$((pass+1))
  else
    echo "  FAIL  the escaped message does NOT compile as AppleScript"; fail=$((fail+1))
  fi
else
  echo "  ok    (no osascript here — AppleScript compile check is macOS-only)"; pass=$((pass+1))
fi

echo "== how old a backup is, against a pinned clock =="
# 2026-08-23 is the newest backup that was ever COMPLETE; 2026-09-21T10:54:28Z
# is when this was written. 29 days is the real gap that went unnoticed.
is "the real 29-day gap"           "$(stamp_age_days 20260823T001117Z 1789968868)" "29"
is "a backup from today"           "$(stamp_age_days 20260921T000000Z 1789968868)" "0"
is "a clock skewed backwards"      "$(stamp_age_days 20270101T000000Z 1789968868)" "0"
# `backups/offsite` is a real directory next to the stamps. An age must never be
# invented for something that is not a backup.
is "a non-stamp yields no age"     "$(stamp_age_days offsite 1789968868 || true)" ""
is "a near-miss yields no age"     "$(stamp_age_days 20260823T001117 1789968868 || true)" ""

echo "== what the owner is actually shown =="
has "names the failure count"   "$(alert_failure_text 3 20260823T001117Z 29 "$dns_err")" "Consecutive failures: 3"
has "names the newest good one" "$(alert_failure_text 3 20260823T001117Z 29 "$dns_err")" "20260823T001117Z (29 days old)"
has "carries the real reason"   "$(alert_failure_text 3 20260823T001117Z 29 "$dns_err")" "could not translate host name"
has "promises to repeat"        "$(alert_failure_text 3 20260823T001117Z 29 "$dns_err")" "repeats every run"
# "no backup at all" and "a backup from a while ago" are different emergencies
# and must never render the same way.
has "no backup says so plainly" "$(alert_failure_text 1 "" "" "$dns_err")" "NONE"
has "one day is singular"       "$(alert_failure_text 1 20260920T000000Z 1 x)" "(1 day old)"
has "a missing reason is named" "$(alert_failure_text 1 "" "" "")" "unrecorded"
has "recovery names the gap"    "$(alert_recovery_text 3 20260921T000000Z 29)" "29 days"
has "recovery counts failures"  "$(alert_recovery_text 3 20260921T000000Z 29)" "failed 3 times in a row"
has "one failure is singular"   "$(alert_recovery_text 1 20260921T000000Z 2)" "failed 1 time in a row"

# The Notification Center layer: one line, no newlines, and it must still carry
# the two facts that matter after the alert window is gone.
echo "== the one-line notification body =="
has "short form counts failures"  "$(alert_failure_short 3 20260823T001117Z 29)" "Failed 3 times in a row"
has "short form names the fallback" "$(alert_failure_short 3 20260823T001117Z 29)" "20260823T001117Z (29 days old)"
has "short form says NONE plainly" "$(alert_failure_short 1 "" "")" "NONE"
is  "short form is a single line"  "$(alert_failure_short 3 20260823T001117Z 29 | wc -l | tr -d ' ')" "0"
has "short recovery form"          "$(alert_recovery_short 2)" "after 2 failures"
has "one failure is singular"      "$(alert_recovery_short 1)" "after 1 failure"

echo "== the marker round-trips through the reader backup-auto.sh uses =="
# The contract that keeps the alarm sticky: alert_marker_body writes it, and
# backup-auto.sh's markerget() reads it back with this exact grep+cut. If those
# two drift, the count resets every week and "3 consecutive failures" silently
# becomes "1" forever.
_m="$(mktemp -t ccmarker)"
alert_marker_body 3 "2026-08-30T23:59:45Z" "2026-09-20T00:15:52Z" "$dns_err" >"$_m"
mg() { grep -E "^$1=" "$_m" 2>/dev/null | head -1 | cut -d= -f2-; }
is "the count reads back"       "$(mg CONSECUTIVE_FAILURES)" "3"
is "the first failure reads back" "$(mg FIRST_FAILED_AT)"    "2026-08-30T23:59:45Z"
is "the last failure reads back"  "$(mg LAST_FAILED_AT)"     "2026-09-20T00:15:52Z"
# cut -d= -f2- , not -f2: the reason contains no '=' today, but a pg_dump error
# easily could, and a truncated reason is a misleading one.
is "a reason with an = survives" \
   "$(alert_marker_body 1 a b 'search_path=; failed' >"$_m"; mg LAST_REASON)" "search_path=; failed"
has "it says what clears it"    "$(cat "$_m")" "deleted ONLY by a run that produces a complete backup"
rm -f "$_m"

echo "== the alert sink stands in for the screen =="
_s="$(mktemp -t ccsink)"
( CC_ALERT_SINK="$_s"; alert_owner "T" "$dns_err" )
has "the sink captured the title"  "$(cat "$_s")" "T"
has "the sink captured the body"   "$(cat "$_s")" "could not translate host name"
rm -f "$_s"


# ---------------------------------------------------------------------------
# THE AWAKE GATE (lib-awake.sh) and THE HOURLY CHECK (backup-auto.sh --if-due).
#
# WHY THESE EXIST: on 2026-10-18 launchd started the Sunday job inside a
# two-second dark wake, the Mac went back to sleep, and every connection the run
# opened died with it. The fix is a gate that decides whether to run at all, and
# a gate spends most of its life deciding NOT to — so its "skip" and its "go" are
# both pinned here, with no database, no ioreg and nothing on the screen.

# yes_ <label> <cmd...> passes when the command exits 0; no_ when it exits
# non-zero. Both fail outright when the command does not exist, because "command
# not found" is a non-zero exit too, and a no_ case must never pass on a function
# that was never written.
yes_(){ local l="$1"; shift
  if ! type "$1" >/dev/null 2>&1; then echo "  FAIL  $l — $1 does not exist"; fail=$((fail+1)); return; fi
  if "$@"; then echo "  ok    $l"; pass=$((pass+1)); else echo "  FAIL  $l — exited non-zero"; fail=$((fail+1)); fi; }
no_(){ local l="$1"; shift
  if ! type "$1" >/dev/null 2>&1; then echo "  FAIL  $l — $1 does not exist"; fail=$((fail+1)); return; fi
  if "$@"; then echo "  FAIL  $l — exited 0"; fail=$((fail+1)); else echo "  ok    $l"; pass=$((pass+1)); fi; }

echo
echo "== the awake gate (lib-awake.sh) =="
is   "idle 0.08 s reads 0"        "$(idle_seconds_from_ioreg '    |   "HIDIdleTime" = 81462416')" "0"
is   "idle 905 s reads 905"       "$(idle_seconds_from_ioreg '"HIDIdleTime" = 905000000000')" "905"
is   "no HIDIdleTime line"        "$(idle_seconds_from_ioreg 'IOHIDSystem  <class IOHIDSystem>')" ""
yes_ "in use at 0 s idle"         awake_for_backup 0 900
yes_ "in use at 899 s idle"       awake_for_backup 899 900
no_  "asleep at 900 s idle"       awake_for_backup 900 900
yes_ "an unknown idle time backs up" awake_for_backup "" 900
yes_ "no complete backup is due"  backup_due "" 7
no_  "6 days old is not due"      backup_due 6 7
yes_ "7 days old is due"          backup_due 7 7
is   "the optional tables"        "${CC_OPTIONAL_TABLES-}" "friendships friend_requests blocks name_reports match_results error_reports name_reservations world_boss_events world_boss_results world_boss_records"
has  "counts a World Boss table that exists"    "$(counts_sql world_boss_events)" "' world_boss_events=' || (select count(*) from public.world_boss_events)"
hasnt "never names one that does not"          "$(counts_sql match_results)" "world_boss_events"
# backup.sh and restore-drill.sh both ask which tables exist with this one probe,
# so the drill judges a manifest against the same idea of the schema that wrote it.
has  "the probe asks after all ten, in order"  "$(counts_probe_sql 2>/dev/null)" \
     "array['friendships','friend_requests','blocks','name_reports','match_results','error_reports','name_reservations','world_boss_events','world_boss_results','world_boss_records']"

# WHY THESE EXIST: the idle clock above may stand still while the Mac sleeps, so
# a dark wake soon after the Mac went to sleep can read a small idle time and
# start a backup the Mac is about to sleep through. The gate also asks macOS
# directly, with `pmset -g useractivity`, whether anybody is at the Mac.
echo "== the full-wake signal (pmset -g useractivity) =="
# THE REAL TEXT: what this Mac printed on 2026-10-21 at 23:50 local, while it
# reported its user idle. Two lines say "Level"; only the quoted one is the
# reading. (Eleven minutes later it printed the same shape with 0x01 and
# 'PresentActive', which is what pm_level below builds.)
pm_nobody="$(printf '%s\n' \
  "2026-10-21 23:50:09 +1000 [KernelDisplayEvent] User is idle on the system" \
  "2026-10-21 23:50:09 +1000 UserActivity Level=0x00" \
  "  Level = 'Inactive'" \
  "  MostSignificant = 'Inactive'")"
# The same shape, for any other level.
pm_level(){ printf '%s\n' "2026-10-21 10:00:00 +1000 UserActivity Level=0x01" \
  "  Level = '$1'" "  MostSignificant = '${1%% *}'"; }
yes_ "PresentActive is a full wake"                    full_wake_from_pmset "$(pm_level PresentActive)"
yes_ "and so is PresentActive beside another level"    full_wake_from_pmset "$(pm_level 'PresentActive NotificationActive')"
yes_ "PresentPassive: present, display not said off"   full_wake_from_pmset "$(pm_level PresentPassive)"
yes_ "PresentPassiveWithDisplay: the display is on"    full_wake_from_pmset "$(pm_level PresentPassiveWithDisplay)"
yes_ "AbsentWithDisplay: the display is on"            full_wake_from_pmset "$(pm_level AbsentWithDisplay)"
no_  "Inactive, as this Mac printed it, is not"        full_wake_from_pmset "$pm_nobody"
no_  "Absent is not"                                   full_wake_from_pmset "$(pm_level Absent)"
no_  "PresentPassiveWithoutDisplay: the display is off" full_wake_from_pmset "$(pm_level PresentPassiveWithoutDisplay)"
yes_ "no Level line is unknown, and backs up"          full_wake_from_pmset "usage: pmset <options>"
yes_ "an empty reading is unknown, and backs up"       full_wake_from_pmset ""
yes_ "the Level=0x line alone is not a reading"        full_wake_from_pmset "2026-10-21 23:50:09 +1000 UserActivity Level=0x00"
yes_ "a level this file does not know backs up"        full_wake_from_pmset "$(pm_level SomeLaterLevel)"

echo "== --if-due =="
# A complete backup as newest_complete() judges one: four non-empty files.
mk_complete(){ mkdir -p "$1"
  for f in roles.sql auth.sql public.sql MANIFEST.txt; do printf 'x\n' >"$1/$f"; done; }
A="$(mktemp -d)"; B="$(mktemp -d)"; C="$(mktemp -d)"; D="$(mktemp -d)"; E="$(mktemp -d)"
F="$(mktemp -d)"; G="$(mktemp -d)"; H="$(mktemp -d)"
# Every run below is pointed at a conf that does not exist (or names a host that
# cannot resolve), so a gate that wrongly lets a run through fails here, at once,
# instead of dumping the live database from inside the suite.
# Every gated run also says what macOS reports (CC_PMSET_ACTIVITY), so the state
# of the Mac running the suite never decides a case. a, b and c report a person
# at it, so only the gate each case is about can be what stops the run.
pm_on="$(pm_level PresentActive)"
# a. a complete backup made today: not due, nothing logged
mk_complete "$A/$(date -u +%Y%m%dT%H%M%SZ)"
CC_BACKUP_DIR="$A" CC_ALERT_SINK="$A/alerts" CC_HID_IDLE_S=0 CC_PMSET_ACTIVITY="$pm_on" CC_BACKUP_CONF="$A/none.conf" \
  bash "$HERE/backup-auto.sh" --if-due >"$A/run.out" 2>&1; is "a: exit" "$?" "0"
hasnt "a: no run started" "$(cat "$A/backup.log" 2>/dev/null)" "starting"
# b. nothing complete, Mac asleep: skipped, no run, no alarm
CC_BACKUP_DIR="$B" CC_ALERT_SINK="$B/alerts" CC_HID_IDLE_S=5000 CC_PMSET_ACTIVITY="$pm_on" CC_BACKUP_CONF="$B/none.conf" \
  bash "$HERE/backup-auto.sh" --if-due >"$B/run.out" 2>&1; is "b: exit" "$?" "0"
hasnt "b: no run started" "$(cat "$B/backup.log" 2>/dev/null)" "starting"
is   "b: no alarm marker" "$([ -e "$B/BACKUP-IS-FAILING.txt" ] && echo yes || echo no)" "no"
# c. nothing complete, Mac in use and macOS reporting PresentActive: the real run
#    starts (and fails here on the missing conf, loudly)
CC_BACKUP_DIR="$C" CC_ALERT_SINK="$C/alerts" CC_HID_IDLE_S=10 CC_PMSET_ACTIVITY="$pm_on" CC_BACKUP_CONF="$C/none.conf" \
  bash "$HERE/backup-auto.sh" --if-due >"$C/run.out" 2>&1; is "c: exit" "$?" "1"
has  "c: the run started"   "$(cat "$C/backup.log" 2>/dev/null)" "starting"
has  "c: and raised the alarm into the sink" "$(cat "$C/alerts" 2>/dev/null)" "backup FAILED"
# f. nothing complete, a small idle time, but macOS reports nobody at the Mac
#    (the real reading above): the dark wake this gate is for. Skipped, no run, no alarm
CC_BACKUP_DIR="$F" CC_ALERT_SINK="$F/alerts" CC_HID_IDLE_S=10 CC_PMSET_ACTIVITY="$pm_nobody" CC_BACKUP_CONF="$F/none.conf" \
  bash "$HERE/backup-auto.sh" --if-due >"$F/run.out" 2>&1; is "f: exit" "$?" "0"
hasnt "f: no run started" "$(cat "$F/backup.log" 2>/dev/null)" "starting"
is   "f: no alarm marker" "$([ -e "$F/BACKUP-IS-FAILING.txt" ] && echo yes || echo no)" "no"
is   "f: nothing in the sink" "$(cat "$F/alerts" 2>/dev/null)" ""
# g. nothing complete, CC_HID_IDLE_S unset and ioreg printing nothing: an unknown
#    idle time backs up, end to end (a stand-in ioreg on PATH)
mkdir -p "$G/bin"; printf '#!/bin/sh\nexit 0\n' >"$G/bin/ioreg"; chmod +x "$G/bin/ioreg"
( unset CC_HID_IDLE_S
  PATH="$G/bin:$PATH" CC_BACKUP_DIR="$G" CC_ALERT_SINK="$G/alerts" CC_PMSET_ACTIVITY="$pm_on" CC_BACKUP_CONF="$G/none.conf" \
    bash "$HERE/backup-auto.sh" --if-due >"$G/run.out" 2>&1 ); is "g: exit" "$?" "1"
has  "g: an unreadable idle time still starts the run" "$(cat "$G/backup.log" 2>/dev/null)" "starting"
# h. CC_PMSET_ACTIVITY unset: the gate asks pmset itself. The stand-in answers
#    only `pmset -g useractivity`, with the real "nobody here" text, so a run that
#    starts means the gate asked the wrong question (or none) and backed up blind.
mkdir -p "$H/bin"; printf '%s\n' "$pm_nobody" >"$H/pm.txt"
printf '#!/bin/sh\n[ "$*" = "-g useractivity" ] && cat "%s/pm.txt"\nexit 0\n' "$H" >"$H/bin/pmset"; chmod +x "$H/bin/pmset"
( unset CC_PMSET_ACTIVITY
  PATH="$H/bin:$PATH" CC_BACKUP_DIR="$H" CC_ALERT_SINK="$H/alerts" CC_HID_IDLE_S=10 CC_BACKUP_CONF="$H/none.conf" \
    bash "$HERE/backup-auto.sh" --if-due >"$H/run.out" 2>&1 ); is "h: exit" "$?" "0"
hasnt "h: the gate asked pmset -g useractivity, and stopped" "$(cat "$H/backup.log" 2>/dev/null)" "starting"

echo "== the dump holds the Mac awake =="
# Stand-ins for `security` (a fake password, so the Keychain is never read) and
# `pg_dump` (so the run gets this far on a runner without libpq), and a
# caffeinate that records how it was called and stops there, so nothing is dumped.
mkdir -p "$D/bin"
printf '#!/bin/sh\nprintf "%%s\\n" "$*" >>"%s/caffeinate.args"\n' "$D" >"$D/bin/caffeinate"
printf '#!/bin/sh\necho FakePassw0rd\n' >"$D/bin/security"
printf '#!/bin/sh\nexit 1\n' >"$D/bin/pg_dump"
chmod +x "$D/bin/caffeinate" "$D/bin/security" "$D/bin/pg_dump"
printf 'PGHOST=unreachable.invalid\nPGPORT=5432\nPGUSER=postgres.x\nPGDATABASE=postgres\n' >"$D/conf"
# d. a manual run: backup.sh goes through `caffeinate -i`
PATH="$D/bin:$PATH" CC_BACKUP_DIR="$D" CC_ALERT_SINK="$D/alerts" CC_BACKUP_CONF="$D/conf" \
  CC_CAFFEINATE="$D/bin/caffeinate" CC_BACKUP_ATTEMPTS=1 bash "$HERE/backup-auto.sh" >"$D/run.out" 2>&1
is   "d: backup.sh runs under caffeinate -i" "$(cat "$D/caffeinate.args" 2>/dev/null)" "-i bash $HERE/backup.sh $D"
# e. no caffeinate at that path (a Linux runner, a stripped Mac): the dump still runs, plainly
PATH="$D/bin:$PATH" CC_BACKUP_DIR="$E" CC_ALERT_SINK="$E/alerts" CC_BACKUP_CONF="$D/conf" \
  CC_CAFFEINATE="$E/no-caffeinate" CC_BACKUP_ATTEMPTS=1 bash "$HERE/backup-auto.sh" >"$E/run.out" 2>&1
has  "e: without caffeinate the dump still runs" "$(cat "$E/backup.log" 2>/dev/null)" "backing up to"

echo "== the schedule asks every hour, and only through the gate =="
sched="$(cat "$HERE/install-schedule.sh")"
has  "launchd checks every hour"   "$sched" "<key>StartInterval</key><integer>3600</integer>"
has  "and passes --if-due"         "$sched" "<string>--if-due</string>"
rm -rf "$A" "$B" "$C" "$D" "$E" "$F" "$G" "$H"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
