#!/usr/bin/env bash
#
# lib-awake.sh — decide whether a scheduled check should back up at all.
#
# WHY THIS EXISTS: on 2026-10-18 launchd started the weekly job at 10:09:35
# local inside a two-second "DarkWake from Deep Idle", and the Mac was asleep
# again at 10:09:37. A dark wake is the Mac doing housekeeping while it sleeps,
# not a machine anyone is using, and a network dump cannot finish in one.
# The run crept forward in dark-wake slices until 23:52Z, and every attempt's
# connection to the Supabase pooler died while the Mac slept: "server closed the
# connection unexpectedly", then "Operation timed out". Nothing pointed at the
# credential or the pooler; the same settings made the 2026-10-04 backup. A fixed time
# on a calendar was simply the wrong trigger for a laptop.
#
# So the schedule now only ASKS, every hour: is a backup due, and is somebody
# using this Mac? It backs up when both are true, and says nothing when either
# is not — a check that finds nothing to do is not news. The dump itself then
# runs under `caffeinate -i` (see backup-auto.sh), so idle sleep cannot cut it
# off part way through.
#
# These are pure functions with no I/O on purpose: tools/backup/test-validate.sh
# runs them with no database and no ioreg, so the decision that matters most —
# skip in a dark wake, run when the reading is unknown — is pinned by the suite.

# No keyboard or mouse for this long and the Mac is not "in use". Fifteen
# minutes is longer than anyone reads a page without touching anything, and far
# longer than any dark wake lasts.
IDLE_LIMIT_S=900
# A backup is due once the newest COMPLETE one is this many whole days old.
DUE_EVERY_DAYS=7

# idle_seconds_from_ioreg <ioreg text>
#   Whole seconds since the last keyboard or mouse input, read from the
#   "HIDIdleTime" line of `ioreg -c IOHIDSystem`, which counts nanoseconds.
#   Prints nothing (and fails) when there is no such line, so a changed or
#   missing ioreg is an UNKNOWN reading, never a made-up number. 10# forces base
#   ten, so a value with a leading zero is never read as octal.
idle_seconds_from_ioreg() {
  local ns
  ns="$(printf '%s\n' "$1" | sed -n 's/.*"HIDIdleTime" = \([0-9][0-9]*\).*/\1/p' | head -1)"
  [ -n "$ns" ] || return 1
  printf '%s' "$(( 10#$ns / 1000000000 ))"
}

# awake_for_backup <idle_s> <limit_s>
#   Exits 0 (back up) while the Mac has been idle for less than the limit, and 1
#   (skip) at or past it. An EMPTY or unreadable idle time exits 0: that is how
#   every run behaved before this gate existed, and a backup that runs when it
#   did not need to costs a minute, while one that never runs costs the data.
awake_for_backup() {
  local idle="${1:-}" limit="${2:-$IDLE_LIMIT_S}"
  case "$idle" in ''|*[!0-9]*) return 0 ;; esac
  [ "$idle" -lt "$limit" ]
}

# backup_due <age_days or empty> <every_days>
#   Exits 0 when a backup is due: there is no complete backup at all (an empty
#   age), or the newest one is at least every_days old. Anything that is not a
#   whole number of days is treated as no backup, for the same reason as above.
backup_due() {
  local age="${1:-}" every="${2:-$DUE_EVERY_DAYS}"
  case "$age" in ''|*[!0-9]*) return 0 ;; esac
  [ "$age" -ge "$every" ]
}
