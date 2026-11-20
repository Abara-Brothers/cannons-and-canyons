#!/usr/bin/env bash
# tools/worldboss/sim-run.sh -- the World Boss simulator run (spec 12.5, task C24).
#
# What it shows, on an iPhone 17 simulator and an iPhone SE one ("WB SE",
# made here when it is missing):
#   1. Safari plays the scripted fight of tools/worldboss/stand.mjs --script
#      from the join through the merge, the finale and the score card, with
#      the screen recorded. At the ten marks of stand.mjs the recording's
#      frame is set beside headless Chrome playing the same fight at the same
#      moment after its own join, at the same page size, pixel ratio and user
#      agent: the HUD is up, the boss is inside the view, and the mean
#      absolute difference of each colour channel is 6 or less (at the score
#      card's mark, inside the card's own box as Safari reports it: around
#      the card headless Chrome draws the blurred backdrop wrongly under the
#      shim's turn, ruling C10-N33 (1)); and at that mark Safari's card,
#      CONTINUE and player list each lie inside the visible page. Two things
#      are registered once per recording, never per mark: where the page
#      sits on the screen (under the status bar) and the recording's clock
#      (simctl says when it started only to about a frame or two, so the
#      offset from -300 to +300 ms that fits all ten marks best is taken).
#   2. The native app, built for the simulator from this checkout with its
#      game server pointed at a local TLS stand: no notification prompt at
#      launch, a scripted fight through the merge and the finale (a
#      recording, and the page's own report at every mark), then, launched
#      again, the bell opens the alerts sheet and its Turn on brings up the
#      system prompt (screenshots, which a person looks at: nothing here can
#      read a system alert). The prompt comes last because nothing here can
#      answer it, and an unanswered one stays over the app.
#
# Usage: bash tools/worldboss/sim-run.sh [OUT_DIR]
#   Everything it makes goes in OUT_DIR (or $SIM_OUT): recordings, frames,
#   screenshots, logs, the build and report.md. It must be outside the repo
#   (a session scratchpad); the default is a new folder under $TMPDIR.
#   It exits 0 only when every check passed.
#
# What it never does: download or install anything (the app's Swift packages
# come from the copy Xcode already holds, with package resolution switched
# off; when there is none the native part is reported as not run), touch a
# physical device, add a certificate to the Mac's own keychain (the stand's
# local CA goes into the simulators' keychains only), or reach a host other
# than 127.0.0.1 (headless Chrome runs with house rule 25's resolver flag; the
# app's cloud is config.js's dormant /no-cloud because its host is not the
# live one). The one file outside OUT_DIR it changes is the ignored
# ios/App/App/public/config.js (the native host, and the stand's page driver
# appended): `npx cap copy ios` puts it back as soon as the app is built and
# again on the way out, whatever happened.
#
# Landscape: simctl cannot turn a simulator, so the devices stay upright.
# Safari then shows the game as a phone held upright does, turned landscape
# by the game's own rotation shim (styles.css); the app, landscape-only by its
# Info.plist, lays itself out landscape on the upright device.
#
# Written for the bash 3.2 macOS ships: no associative arrays, no mapfile.
set -o pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)"
OUT="${1:-${SIM_OUT:-${TMPDIR:-/tmp}/cc-sim-run-$(date +%Y%m%d-%H%M%S)}}"
mkdir -p "$OUT" || exit 2
OUT="$(cd "$OUT" && pwd -P)"
case "$OUT/" in "$ROOT/"*) echo "sim-run: OUT_DIR must be outside the repo, not $OUT" >&2; exit 2 ;; esac

STAMP="$(date +%H%M%S)"
REPORT="$OUT/report.md"
H="$ROOT/tools/worldboss/sim-help.mjs"   # the helper: JSON, the stand's log, Chrome, frames, the comparison
CFG="$ROOT/ios/App/App/public/config.js"
BUNDLE=com.abarabrothers.cannonsandcanyons
SE_TYPE=com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation
FPS=10         # frames a second pulled from a Safari recording (one every 100 ms)
SPREAD=3       # the recording's clock is registered within +-SPREAD frames
APP_FPS=2      # and from the app's, which is only looked at
FAILS=0
PIDS=""        # the stands this run started
REC=""         # the recording running now
SLEEPER=""     # the wait running now
CFG_DIRTY=0
BOOTED=""      # simulators this run booted, shut down on the way out

say() { printf '%s\n' "$*" | tee -a "$REPORT"; }
fail() { FAILS=$((FAILS + 1)); say "- FAIL: $*"; }
now_ms() { perl -MTime::HiRes=time -e 'printf "%d\n", time * 1000'; }
# Waits in the background so a TERM or INT ends the run at once (bash runs a
# trap only between commands, and `wait` is one it can break).
sleep_until() { perl -MTime::HiRes=time,sleep -e 'my $d = $ARGV[0] / 1000 - time; sleep $d if $d > 0' "$1" & SLEEPER=$!; wait "$SLEEPER"; SLEEPER=""; }
hx() { node "$H" "$@"; }
hxt() { NODE_EXTRA_CA_CERTS="$CA" node "$H" "$@"; }
hostline() { say "- $1: battery $(pmset -g batt | grep -o '[0-9]*%; [^;]*' | head -1); lid $(ioreg -r -k AppleClamshellState -d 4 | grep -o '"AppleClamshellState" = [A-Za-z]*' | head -1 | sed 's/.*= //') (No = open); $(date '+%H:%M:%S')"; }
cap_copy() { (cd "$ROOT" && npx --no-install cap copy ios) >> "$OUT/cap-copy.log" 2>&1; }

cleanup() {
  [ -n "$SLEEPER" ] && kill "$SLEEPER" 2>/dev/null
  [ -n "$REC" ] && kill -INT "$REC" 2>/dev/null && wait "$REC" 2>/dev/null
  for p in $PIDS; do kill "$p" 2>/dev/null; done
  if [ "$CFG_DIRTY" = 1 ]; then cap_copy && CFG_DIRTY=0; fi
  for u in $BOOTED; do xcrun simctl shutdown "$u" >/dev/null 2>&1; done
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Start a stand; its JSON line lands in $OUT/<name>.out.
start_stand() {
  local name="$1"; shift
  node "$ROOT/tools/worldboss/stand.mjs" "$@" --scratch "$OUT/$name" > "$OUT/$name.out" 2> "$OUT/$name.err" &
  PIDS="$PIDS $!"
  local i=0
  while [ $i -lt 150 ]; do grep -q '"ready":true' "$OUT/$name.out" 2>/dev/null && return 0; sleep 0.1; i=$((i + 1)); done
  return 1
}
# Start recording $1's screen into $2: REC is the recorder, R0 the moment it
# said it started (ms). Not to be called inside $(...): REC would be lost and
# the substitution would wait for the recorder.
record() {
  xcrun simctl io "$1" recordVideo --codec=h264 --force "$2" > /dev/null 2> "$2.err" &
  REC=$!
  R0="$(perl -MTime::HiRes=time,sleep -e 'my ($f) = @ARGV; my $t0 = time; while (time - $t0 < 20) { if (open my $h, "<", $f) { local $/; my $s = <$h>; if ($s =~ /Recording started/) { printf "%d\n", time * 1000; exit 0 } } sleep 0.02 } exit 1' "$2.err")"
}
stop_recording() { [ -n "$REC" ] && kill -INT "$REC" 2>/dev/null && wait "$REC" 2>/dev/null; REC=""; }
# Boot a simulator if it is not up, and remember that this run did.
boot() {
  local u="$1" state="$2"
  if [ "$state" != "Booted" ]; then BOOTED="$BOOTED $u"; xcrun simctl boot "$u" >/dev/null 2>&1; fi
  xcrun simctl bootstatus "$u" >/dev/null 2>&1
}
# Keep the recording frames the plan names (in <dir>/keep), drop the rest.
keep_frames() {
  local dir="$1" n f
  rm -rf "$dir/keep"; mkdir -p "$dir/keep"
  for n in $2; do
    f="$dir/frames/f-$(printf %03d "$n").png"
    if [ -f "$f" ]; then mv "$f" "$dir/keep/"; else rm -rf "$dir/frames"; return 1; fi
  done
  rm -rf "$dir/frames"
}

# ---- 1. Safari beside headless Chrome -----------------------------------------------------------------
safari_run() {
  local tag="$1" u="$2" who="$1-$STAMP" d="$OUT/$1" t0 t1 J R0 picks
  mkdir -p "$d"
  say ""; say "### Safari on $tag ($u)"; hostline "start"
  xcrun simctl terminate "$u" com.apple.mobilesafari >/dev/null 2>&1
  t0="$(now_ms)"
  xcrun simctl openurl "$u" "$BASE/?who=$who" || { fail "$tag: Safari would not open the stand"; return; }
  if ! hx wait-mark "$BASE" "$who" boot "$t0" 90000 > "$d/facts.json"; then
    xcrun simctl io "$u" screenshot "$d/boot-fail.png" >/dev/null 2>&1
    fail "$tag: the page never started in Safari (screen: $d/boot-fail.png)"; return
  fi
  say "- page: $(node -e 'const f=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(`${f.iw}x${f.ih} CSS px at dpr ${f.dpr} on a ${f.sw}x${f.sh} screen; ${f.ua}`)' "$d/facts.json")"
  sleep 1
  record "$u" "$d/safari.mov" || { stop_recording; fail "$tag: the recording never started"; return; }
  t1="$(now_ms)"
  hx cue "$BASE" join "$who" > /dev/null
  J="$(hx wait-join "$BASE" "$who" "$t1" 30000)" || { stop_recording; fail "$tag: Safari never joined the fight"; return; }
  sleep_until $((J + SCRIPT_MS + 1000))
  stop_recording
  xcrun simctl terminate "$u" com.apple.mobilesafari >/dev/null 2>&1
  say "- recorded from the join through the card: $d/safari.mov (recording began $((J - R0)) ms before the join)"
  swift "$ROOT/tools/shots/frames.swift" "$d/safari.mov" "$d/frames" f "$FPS" > "$d/frames.log" 2>&1 || { fail "$tag: frames.swift failed (see $d/frames.log)"; return; }
  picks="$(hx plan "$d" "$J" "$R0" "$FPS" "$SPREAD")"
  keep_frames "$d" "$picks" || { fail "$tag: the recording is short of a mark"; return; }
  hostline "Chrome capture"
  hx chrome "$BASE" "chrome-$who" "$d" > "$d/chrome.log" 2>&1 || { fail "$tag: the Chrome capture failed (see $d/chrome.log)"; return; }
  [ -s "$d/chrome.log" ] && say "- $(cat "$d/chrome.log")"
  hx save-log "$BASE" "$d/stand-log.json"
  hx compare "$d" "$who" "chrome-$who" "$d/stand-log.json" > "$d/compare.md" 2>&1
  local rc=$?
  cat "$d/compare.md" >> "$REPORT"; cat "$d/compare.md"
  [ $rc = 0 ] || fail "$tag: a mark missed its bound (table above)"
  # The score card in the page a player can see: one check per fact.
  hx page-facts "$d/stand-log.json" "$who" > "$d/page-facts.txt" 2> "$d/page-facts.err"
  local res txt n=0
  while IFS="$(printf '\t')" read -r res txt; do
    n=$((n + 1))
    if [ "$res" = ok ]; then say "- Safari fact: $txt"; else fail "$tag: Safari fact: $txt"; fi
  done < "$d/page-facts.txt"
  [ "$n" -ge 3 ] || fail "$tag: the Safari facts could not be read (see $d/page-facts.err)"
  rm -rf "$d/keep"
  say "- side by side (Safari, Chrome, difference x4): $d/pair-m01.png ... $d/pair-m10.png"
  hostline "end"
}

# ---- 2. the native app --------------------------------------------------------------------------------
build_app() {
  say ""; say "### The native app: build"
  cap_copy || { fail "npx cap copy ios failed (see $OUT/cap-copy.log)"; return 1; }
  start_stand stand-tls --script --tls || { fail "the TLS stand never started (see $OUT/stand-tls.err)"; return 1; }
  TBASE="$(hx field "$OUT/stand-tls.out" url)"; TPORT="$(hx field "$OUT/stand-tls.out" port)"; CA="$(hx field "$OUT/stand-tls.out" ca)"
  say "- TLS stand: $TBASE (local CA $CA)"
  local spm="" p
  for p in "$HOME"/Library/Developer/Xcode/DerivedData/App-*/SourcePackages; do [ -d "$p/checkouts/capacitor-swift-pm" ] && spm="$p" && break; done
  if [ -z "$spm" ]; then say "- NOT RUN: Xcode holds no copy of the app's Swift packages; fetching them is a download (owner step)"; return 1; fi
  rm -rf "$OUT/spm" && cp -R "$spm" "$OUT/spm"
  CFG_DIRTY=1
  hx patch-config "$CFG" "127.0.0.1:$TPORT" "$TBASE" "$APPWHO" || { fail "could not point config.js at the stand"; return 1; }
  hostline "xcodebuild"
  xcodebuild -project "$ROOT/ios/App/App.xcodeproj" -scheme App -sdk iphonesimulator -configuration Debug \
    -destination "platform=iOS Simulator,id=$U_IP17" -derivedDataPath "$OUT/dd" -clonedSourcePackagesDirPath "$OUT/spm" \
    -disableAutomaticPackageResolution -onlyUsePackageVersionsFromResolvedFile -skipPackageUpdates build > "$OUT/xcodebuild.log" 2>&1
  local rc=$?
  cap_copy && CFG_DIRTY=0
  if grep -Eq '(Fetching|Cloning|Downloading) ' "$OUT/xcodebuild.log"; then fail "xcodebuild fetched something (an owner step), see $OUT/xcodebuild.log"; return 1; fi
  [ $rc = 0 ] || { fail "xcodebuild failed ($rc): $(grep -m3 -E 'error:' "$OUT/xcodebuild.log" | tr '\n' ' ') (see $OUT/xcodebuild.log)"; return 1; }
  APP="$OUT/dd/Build/Products/Debug-iphonesimulator/App.app"
  grep -q "CC_NATIVE_HOST = '127.0.0.1:$TPORT'" "$APP/public/config.js" || { fail "the built app does not carry the stand's host"; return 1; }
  say "- built from this checkout with no package fetch: $APP"
  return 0
}

app_run() {
  local tag="$1" u="$2" d="$OUT/$1/app" t0 J R0 m picks
  mkdir -p "$d"
  say ""; say "### The native app on $tag ($u)"; hostline "start"
  xcrun simctl keychain "$u" add-root-cert "$CA" || { fail "$tag: the local CA would not go into the simulator's keychain"; return; }
  xcrun simctl uninstall "$u" "$BUNDLE" >/dev/null 2>&1
  xcrun simctl install "$u" "$APP" || { fail "$tag: install failed"; return; }
  # The first launch: home, and no prompt.
  t0="$(now_ms)"
  xcrun simctl launch "$u" "$BUNDLE" >/dev/null || { fail "$tag: launch failed"; return; }
  if ! hxt wait-mark "$TBASE" "$APPWHO" boot "$t0" 90000 > "$d/boot.json"; then
    xcrun simctl io "$u" screenshot "$d/boot-fail.png" >/dev/null 2>&1
    fail "$tag: the app never reached home connected to the stand (screen: $d/boot-fail.png)"; return
  fi
  sleep 3
  xcrun simctl io "$u" screenshot "$d/launch.png" >/dev/null 2>&1
  say "- first launch, home (to look at: no prompt): $d/launch.png"
  # The scripted fight, recorded.
  record "$u" "$d/fight.mov" || { stop_recording; fail "$tag: the recording never started"; return; }
  t0="$(now_ms)"; hxt cue "$TBASE" join "$APPWHO" > /dev/null
  J="$(hxt wait-join "$TBASE" "$APPWHO" "$t0" 30000)" || { stop_recording; fail "$tag: the app never joined the fight"; return; }
  sleep_until $((J + SCRIPT_MS + 1000))
  stop_recording
  say "- the scripted fight, join through card: $d/fight.mov"
  hxt save-log "$TBASE" "$d/stand-log.json"
  hx app-check "$d/stand-log.json" "$APPWHO" "$J" > "$d/app-check.md" 2>&1
  local rc=$?
  cat "$d/app-check.md" >> "$REPORT"; cat "$d/app-check.md"
  [ $rc = 0 ] || fail "$tag: the app missed a mark (table above)"
  if swift "$ROOT/tools/shots/frames.swift" "$d/fight.mov" "$d/frames" f "$APP_FPS" > "$d/frames.log" 2>&1; then
    picks="$(hx plan "$d" "$J" "$R0" "$APP_FPS" 0)"
    keep_frames "$d" "$picks" && hx name-frames "$d" fight && rm -rf "$d/keep" && say "- frames at the marks: $d/fight-m01.png ... $d/fight-m10.png"
  fi
  # Launched again: the bell, its sheet, and Turn on's system prompt, last
  # because nothing here can answer it.
  xcrun simctl terminate "$u" "$BUNDLE" >/dev/null 2>&1
  t0="$(now_ms)"
  xcrun simctl launch "$u" "$BUNDLE" >/dev/null || { fail "$tag: the second launch failed"; return; }
  hxt wait-mark "$TBASE" "$APPWHO" boot "$t0" 90000 > /dev/null || { fail "$tag: the app never came back home on the second launch"; return; }
  sleep 2
  xcrun simctl io "$u" screenshot "$d/relaunch.png" >/dev/null 2>&1
  t0="$(now_ms)"; hxt cue "$TBASE" bell "$APPWHO" > /dev/null
  m="$(hxt wait-mark "$TBASE" "$APPWHO" bell "$t0" 30000)" || { fail "$tag: the bell was never pressed"; return; }
  case "$m" in *'"sheet":true'*) ;; *) fail "$tag: the bell did not open the alerts sheet" ;; esac
  sleep 1
  xcrun simctl io "$u" screenshot "$d/sheet.png" >/dev/null 2>&1
  t0="$(now_ms)"; hxt cue "$TBASE" turnon "$APPWHO" > /dev/null
  m="$(hxt wait-mark "$TBASE" "$APPWHO" turnon "$t0" 30000)" || { fail "$tag: Turn on was never pressed"; return; }
  case "$m" in *'"ok":true'*) ;; *) fail "$tag: the sheet had no Turn on" ;; esac
  sleep 3
  xcrun simctl io "$u" screenshot "$d/prompt.png" >/dev/null 2>&1
  say "- launched again (to look at: no prompt) $d/relaunch.png; the bell's sheet $d/sheet.png; after Turn on (the system prompt) $d/prompt.png"
  say "- brightness (a system alert dims what is behind it): $(hx luma "$d/launch.png" "$d/relaunch.png" "$d/sheet.png" "$d/prompt.png")"
  xcrun simctl terminate "$u" "$BUNDLE" >/dev/null 2>&1
  xcrun simctl uninstall "$u" "$BUNDLE" >/dev/null 2>&1
  # The unanswered prompt stays over everything on the simulator, app gone or
  # not, until it restarts: shut it down, and boot it again if it was up
  # before this run.
  xcrun simctl shutdown "$u" >/dev/null 2>&1
  case " $BOOTED " in *" $u "*) ;; *) xcrun simctl boot "$u" >/dev/null 2>&1; xcrun simctl bootstatus "$u" >/dev/null 2>&1 ;; esac
  hostline "end"
}

# ---- the run --------------------------------------------------------------------------------------------
: > "$REPORT"
T_START="$(date '+%Y-%m-%d %H:%M:%S')"
say "# World Boss simulator run, $T_START"
say ""
say "- out: $OUT"
say "- $(xcodebuild -version 2>/dev/null | head -1); $(sw_vers -productName) $(sw_vers -productVersion)"
hostline "run start"
SCRIPT_MS="$(hx const SCRIPT_MS)"
APPWHO="app-$STAMP"

devs() { xcrun simctl list devices available -j | hx pick-devices; }
LINE_IP17="$(devs | awk '$1 == "IP17"')"
LINE_SE="$(devs | awk '$1 == "SE"')"
if [ -z "$LINE_SE" ]; then
  for rt in $(xcrun simctl list runtimes available -j | hx se-runtimes "$SE_TYPE"); do
    if xcrun simctl create "WB SE" "$SE_TYPE" "$rt" > "$OUT/se-create.out" 2> "$OUT/se-create.err"; then say "- WB SE: made on $rt ($(cat "$OUT/se-create.out"))"; break; fi
    say "- WB SE: $rt refused it: $(tr '\n' ' ' < "$OUT/se-create.err")"
  done
  LINE_SE="$(devs | awk '$1 == "SE"')"
  [ -z "$LINE_SE" ] && say "- WB SE: NOT RUN (no runtime here would make an iPhone SE simulator); the run goes on with the iPhone 17 alone"
fi
[ -z "$LINE_IP17" ] && { fail "no iPhone 17 simulator here"; exit 1; }
set -- $LINE_IP17; U_IP17="$2"; S_IP17="$4"; say "- iPhone 17: $2 ($3)"
U_SE=""; if [ -n "$LINE_SE" ]; then set -- $LINE_SE; U_SE="$2"; S_SE="$4"; say "- WB SE: $2 ($3)"; fi

start_stand stand --script || { fail "the stand never started (see $OUT/stand.err)"; exit 1; }
BASE="$(hx field "$OUT/stand.out" url)"
say "- stand: $BASE (scripted fight, ${SCRIPT_MS} ms from the join)"

boot "$U_IP17" "$S_IP17"
safari_run ip17 "$U_IP17"
if [ -n "$U_SE" ]; then
  if boot "$U_SE" "$S_SE"; then safari_run se "$U_SE"; else fail "WB SE would not boot"; U_SE=""; fi
fi

if build_app; then
  app_run ip17 "$U_IP17"
  [ -n "$U_SE" ] && app_run se "$U_SE"
fi

# The bundle back to the checkout's own files.
cap_copy && CFG_DIRTY=0
if cmp -s "$ROOT/public/config.js" "$CFG"; then say ""; say "- ios/App/App/public/config.js is the checkout's again (npx cap copy ios)"; else fail "ios/App/App/public/config.js still differs from public/config.js"; fi

T_END="$(date '+%Y-%m-%d %H:%M:%S')"
hostline "run end"
SLEEPS="$(pmset -g log | awk -v a="$T_START" -v b="$T_END" '{ t = $1 " " $2 } t >= a && t <= b && ($4 == "Sleep" || $4 == "DarkWake")' | head -5)"
if [ -n "$SLEEPS" ]; then fail "the Mac slept during the run, so its timings are not to be trusted: $SLEEPS"; else say "- no Sleep or DarkWake in pmset -g log between $T_START and $T_END"; fi
say ""
if [ "$FAILS" = 0 ]; then say "RESULT: every check passed"; else say "RESULT: $FAILS check(s) failed"; fi
[ "$FAILS" = 0 ]
