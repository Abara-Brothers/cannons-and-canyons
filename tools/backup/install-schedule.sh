#!/usr/bin/env bash
#
# Install (or remove) the launchd job that keeps the weekly backup current.
#
#   bash tools/backup/install-schedule.sh            # install + load
#   bash tools/backup/install-schedule.sh --remove   # unload + delete
#
# Every hour, launchd runs `backup-auto.sh --if-due`, which backs up only when
# the newest complete backup is at least 7 days old (or there is none) AND the
# Mac is in use (input within the last 15 minutes, and macOS reporting somebody
# at the Mac); otherwise it exits without a word.
#
# It used to be a fixed slot, Sundays 10:00. launchd runs a missed slot when the
# Mac next wakes, and that is what broke it: on 2026-10-18 the next wake was a
# two-second dark wake (the Mac doing housekeeping while asleep), it slept again
# mid-dump, and every connection to the database died with it. A laptop is
# reliably awake when someone is using it, not at an hour on a calendar, so the
# job now asks hourly and lets lib-awake.sh decide.
set -euo pipefail

LABEL="com.abarabrothers.cannons-backup"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"

if [ "${1:-}" = "--remove" ]; then
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
  rm -f "$PLIST"
  echo "removed $LABEL"
  exit 0
fi

# Refuse to schedule something that cannot work — a job that fails silently every
# week is worse than no job, because the calendar entry reads as protection.
if ! command -v pg_dump >/dev/null 2>&1 \
   && [ ! -x /opt/homebrew/opt/libpq/bin/pg_dump ] && [ ! -x /usr/local/opt/libpq/bin/pg_dump ]; then
  echo "REFUSING: pg_dump not found. Install it first:" >&2
  echo "  brew install libpq" >&2
  exit 1
fi
if [ ! -f "$HERE/db.conf" ]; then
  echo "REFUSING: no db.conf. Run this first:" >&2
  echo "  bash tools/backup/setup-credential.sh" >&2
  exit 1
fi
if ! security find-generic-password -s cc-supabase-db-password >/dev/null 2>&1; then
  echo "REFUSING: no 'cc-supabase-db-password' entry in your Keychain." >&2
  echo "  Run: bash tools/backup/setup-credential.sh" >&2
  exit 1
fi

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$HERE/backup-auto.sh</string>
    <string>--if-due</string>
  </array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>StartInterval</key><integer>3600</integer>
  <key>RunAtLoad</key><false/>
  <key>StandardOutPath</key><string>$ROOT/backups/launchd.out.log</string>
  <key>StandardErrorPath</key><string>$ROOT/backups/launchd.err.log</string>
</dict>
</plist>
PLIST_EOF

mkdir -p "$ROOT/backups"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "installed $LABEL: checks every hour, backs up when 7 days have passed and the Mac is in use"
echo
echo "  run one now:   bash $HERE/backup-auto.sh"
echo "  check it ran:  tail $ROOT/backups/backup.log"
echo "  remove:        bash $HERE/install-schedule.sh --remove"
echo
echo "Note: these dumps stay on THIS machine. That protects against a bad"
echo "migration or a mistaken delete, not against losing the laptop."
