#!/usr/bin/env bash
# Run the whole suite. Use this rather than starting servers by hand.
#
# The subtle failure this guards against: if an old `node server.js` is still
# bound to the port when a new one starts, BOTH end up listening and incoming
# connections split between them. A multi-client test (ffa / ffa_elim) then has
# its players land in different processes, the room only exists in one, and the
# test fails with a bare "timeout waiting for gameover" that looks like a
# product bug. So: always wait for the port to actually be free.
#
#   ./test/run-all.sh              # localhost
#   WS=wss://host/ws ./test/run-all.sh --remote   # against a deployment
set -u
cd "$(dirname "$0")/.."

PORT="${PORT:-3000}"
# The tests default to ws://localhost:3000/ws individually, so overriding PORT
# alone started the server somewhere else and left eleven suites connecting to
# 3000 — 7 passed / 11 ECONNREFUSED. This header exists to prevent exactly that
# class of misleading failure. The ${WS:-…} form leaves --remote untouched.
export WS="${WS:-ws://localhost:$PORT/ws}"
# ONE RUN'S LOGS, NAMED BY ITS PORT. Every suite's output and the shared
# server's went to fixed /tmp/cc_<name>.log paths, so two runs at once (two
# sessions, even on different ports) wrote over each other's logs and the
# readiness grep could see the other run's banner: fake failures. Each run
# now writes /tmp/cc_<PORT>_<name>.log and /tmp/cc_<PORT>_server.log.
# .github/workflows/ci.yml's failure-log step reads the same names.
LOG="/tmp/cc_${PORT}"
REMOTE=0
[ "${1:-}" = "--remote" ] && REMOTE=1

pass=0; fail=0; skip=0
run() {                      # run <name> <cmd...>
  local name="$1"; shift
  "$@" > "${LOG}_$name.log" 2>&1
  local rc=$?
  if [ "$rc" -eq 0 ]; then
    printf '  %-16s PASS\n' "$name"; pass=$((pass+1))
  elif [ "$rc" -eq 3 ]; then
    # EXIT 3 = SKIPPED, not passed. merge.mjs exits when Chrome is absent, and
    # scoring that as PASS meant the only client-side coverage in the tree
    # reported success on every CI run without ever executing — CI is
    # ubuntu-latest and never sets CHROME_PATH. A skip must be VISIBLE.
    printf '  %-16s SKIP  %s\n' "$name" "$(tail -1 "${LOG}_$name.log")"; skip=$((skip+1))
  else
    printf '  %-16s FAIL\n' "$name"; fail=$((fail+1))
    sed 's/^/      /' "${LOG}_$name.log" | tail -14
  fi
}

# The PIDs of the servers THIS run started, space separated. kill_server() kills
# exactly these, by PID, and never by command-line pattern. What used to stand
# here was `pkill -f "node server.js"`, which matched EVERY process on the
# machine whose command line contained that string — so a server someone had
# started by hand, in this checkout or any other, died silently the next time
# anyone ran the suite. The one long-lived server that survived did so purely by
# accident: it had been started as `node /abs/path/server.js`, and the pattern
# wanted the bare relative spelling.
SERVER_PIDS=""
REPO_DIR="$PWD"

# Kill only what this run started. Nothing else can ever reach SERVER_PIDS:
# every entry came from $! at the instant we backgrounded the job.
kill_own_servers() {
  [ -n "$SERVER_PIDS" ] || return 0
  local pid alive=""
  for pid in $SERVER_PIDS; do kill -TERM "$pid" 2>/dev/null; done
  for _ in $(seq 1 12); do                     # ~3s for a graceful shutdown
    alive=""
    for pid in $SERVER_PIDS; do kill -0 "$pid" 2>/dev/null && alive="$alive $pid"; done
    [ -z "$alive" ] && break
    sleep 0.25
  done
  for pid in $alive; do kill -KILL "$pid" 2>/dev/null; done
  SERVER_PIDS=""
}
# So an interrupted run cleans up after itself, rather than leaving behind the
# orphan that the old machine-wide pkill existed to sweep away.
trap kill_own_servers EXIT

# Is $1 this checkout's own server? Consulted ONLY to decide whether something
# squatting on our port may be cleared. Two ways to be sure, and both are
# needed: the command line names this checkout's server.js outright (how an
# absolute-path launch looks, whatever its cwd), or the process's cwd is this
# checkout (how a bare `node server.js` from the repo root looks).
is_our_server() {
  local pid="$1" cmd cwd
  cmd=$(ps -o command= -p "$pid" 2>/dev/null)
  [ -n "$cmd" ] || return 1
  case "$cmd" in *server.js*) ;; *) return 1 ;; esac
  case "$cmd" in *"$REPO_DIR/server.js"*) return 0 ;; esac
  cwd=$(lsof -a -d cwd -p "$pid" -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)
  [ -n "${cwd:-}" ] && [ "$cwd" = "$REPO_DIR" ]
}

kill_server() {
  kill_own_servers
  # Safety net for an orphan left behind by a crashed earlier run. Deliberately
  # narrow: a process qualifies only if it is holding the port THIS run needs
  # AND is this checkout's own server. That is the entire overlap in which an
  # outsider can still be in our way. A server on any other port, and any other
  # program on this one, is reported and left alone — never killed, never
  # silently. Widening either half of that test brings the old bug back.
  local pid pids cmd seen=""
  for _ in $(seq 1 40); do                     # up to ~10s for the port to clear
    pids=$(lsof -ti :"$PORT" 2>/dev/null)
    [ -z "$pids" ] && return 0
    for pid in $pids; do
      case " $seen " in *" $pid "*) continue ;; esac
      cmd=$(ps -o command= -p "$pid" 2>/dev/null)
      [ -n "$cmd" ] || continue                # already gone; the port will clear
      seen="$seen $pid"
      if is_our_server "$pid"; then
        echo "  note: clearing an orphaned server holding port $PORT (pid $pid)"
        kill -KILL "$pid" 2>/dev/null
      else
        echo "  WARNING: port $PORT is held by pid $pid, which this run did not"
        echo "           start and which is not this checkout's server. Left alone:"
        echo "           $cmd"
        echo "           Stop it yourself, or run the suite with PORT=<a free port>."
      fi
    done
    sleep 0.25
  done
  echo "  WARNING: port $PORT still busy: $(lsof -ti :"$PORT" 2>/dev/null | tr '\n' ' ')"
  return 1
}

start_server() {             # start_server [extra env assignments...]
  kill_server
  # Truncate FIRST. The readiness check greps this file for the banner, and a
  # previous server's line would satisfy it instantly — the tests would then
  # connect before this server is listening, which shows up much later as a
  # bare "timeout waiting for gameover" that looks like a product bug.
  : > "${LOG}_server.log"
  env "$@" node server.js >> "${LOG}_server.log" 2>&1 &
  # Record the PID NOW: $! is clobbered by the next background job, and a server
  # that never reports ready still has to be cleaned up.
  SERVER_PIDS="$SERVER_PIDS $!"
  for _ in $(seq 1 40); do
    grep -q "running at" "${LOG}_server.log" 2>/dev/null && sleep 0.3 && return 0
    sleep 0.25
  done
  echo "  WARNING: server did not report ready"; return 1
}

echo "== headless (no server needed) =="
run house_rules node test/house-rules.mjs
# The shot-follow camera helper (Plan K, K1): a pure state machine, run in an
# empty node:vm context so it can never lean on a browser or Node global. No server.
run camera_follow node test/camera_follow.mjs
# The account data export's shape, which privacy.html describes field by field,
# and where it goes: a download on the web, the in-game panel on a phone, with
# no claim of a download there. Headless: it lifts exportMyData() out of app.js
# by brace-matching and runs that one function against stubs, because app.js
# itself cannot be loaded under Node.
run export_shape node test/export_shape.mjs
# The chosen-callsign rules (design 4.5): normalising, length, characters, the
# folded blocklist, and the loader's own guards. Pure module, no server.
run callsign node test/callsign.mjs
# ONE proof of a name, for every screen that shows one: server/display-name.js.
# Two callers -- the social layer's panels, search results, the blocked list, the
# squad roster and its invites, the name a report records and the name check a
# guest asks before keeping a name; and server.js, which installs the same
# guidelines as the room engine's name check (section 7). It stays
# its own module because it is a security rule with its own suite against the
# SHIPPED server/blocklist.txt (BINDING.md resolution 27), not because two files
# import it -- a suite with its own term list would not notice the shipped list
# and the rule drifting apart. No server.
run display_name node test/display_name.mjs
# Web push is only ever SENT to a real push service (live hotfix, 2026-09-25):
# server/push-hosts.js, a pure module. Every legitimate endpoint shape, every
# spoofing trick, and a fuzz that hands each accepted string to https.request,
# as server.js's webPushSend connects, and to url.parse(), to prove the host
# either would reach is a push service; and a pin that server.js makes every web
# push request that one way, straight after the gate. No server. push_persist
# and push_invite below prove the same end to end.
run push_hosts node test/push_hosts.mjs
run timer_safety node test/timer_safety.mjs
# FFA vs CPUs, in-process: the 'ai' case's duel seat stays key-for-key the
# historical literal, and a room of plain CPUs hands the turn bot to bot.
run ffa_bots node test/ffa_bots.mjs
# Same feature, production fire hold: ffa CPUs use the 550 ms survival hold,
# the duel CPU keeps 1500 ms. Separate because the 40 ms knob above hides it.
run ffa_bots_pace node test/ffa_bots_pace.mjs
# The exact offline entry points: boss/aliens/golf create+startMatch with one
# commander, a one-seat ffa create refused, the ffa 'ai' frame starting at once.
run solo_engine node test/solo_engine.mjs
# A match with no other human waits a day for its player (owner, 2026-10-07),
# on the REAL engine with a FAKE CLOCK, so a day is 24 real hours: every mode
# kept 23 hours with nothing moving and resumed on the player's turn, gone at
# 24 hours and 1 ms, no CPU finishing a turn while nobody watches, one held
# match per player, the server-wide cap, and a room with another human on
# today's rules. Headless: no server, no Chrome.
run solo_hold node test/solo_hold.mjs
# Artillery Golf for four, in-process: seat cap (a one-seat room tees off on
# create), the honour rule (farthest ball plays next), forfeits inside a
# four-player round, the winner rule, and real four-, three- and two-player
# holes played right through the engine.
run golf_order node test/golf_order.mjs
# The social layer's callsign message, in process: the two sign-in gates (a
# linked account for callsigns and friends, any account for report and block —
# a guest HAS an anonymous account id), the character/length/blocklist codes,
# the uniqueness race, the once-a-day gate against an injected clock, the 3/min
# bucket, and any throw answering unavailable instead of crashing a socket.
# Fake store, no server, no Supabase.
run social node test/social.mjs
# The social data store: the exact PostgREST path of every method, the uuid gate
# before any value is spliced into a query string, the friendship pair ordering,
# the unique-violation-to-'taken' translation and the friend-code retry. Headless
# — a recording fake stands in for sbAdmin, so it never reaches Supabase.
run social_store node test/social_store.mjs
# EVERY PLAYER'S ONE NAME, HELD BY THE SERVER (owner, 2026-10-10, item 28: no
# two players with the same name), in process: server/reservations.js against a
# fake of name_reservations that keeps its three unique keys, the social layer on
# top of it as server.js builds it, and the REAL room engine's door with the two
# hooks server.js installs. Off with the table missing (the old rules), first
# keeps it, look-alikes, the move to an account, unused defaults, the 90-day
# sweep. Headless — no server, no Supabase.
run reserve node test/reserve.mjs
# The per-room seat handle (BINDING.md resolution 24), both halves and the join
# between them: the REAL room engine mints one per occupied accounted seat and
# puts it in the lobby payload, the REAL social layer reports and blocks through
# it, and they are wired exactly as server.js wires them. Proves no account id
# reaches a lobby, a handle is useless in another room and dead with its own,
# a raw uuid cannot take the handle's door, the resolution order, and that the
# handle never reaches the [report] log line. Headless — no server, no Supabase.
run seat_handle node test/seat_handle.mjs
# ONE CODE NAMESPACE, and the two frame types squads reach the server through.
# Drives the REAL room engine (real makeCode, real `rooms` Map, real create
# path) and the REAL social layer in one process, wired exactly as server.js
# wires them, so a squad code and a room code cannot name the same thing and a
# squad frame is answered rather than dropped. Headless — no server, no
# Chrome, no Supabase.
run squad node test/squad.mjs

  # The OAuth redirect contract: provider, return URL, and the anti-login-CSRF
  # guard on BOTH carriers. Headless — cloud.js is evaluated against stubs.
  run auth_redirect   node test/auth_redirect.mjs
  # Sign in with Apple, natively: the id_token grant, the link variant with the
  # guest's bearer, and every refusal. Headless — the same stub harness.
  run apple_native    node test/apple_native.mjs
  # whoami()'s per-provider account list, the source of the account chip and
  # the Bay controls row. Headless — the same stub harness.
  run account         node test/account.mjs
  # THE CLOUD SAVE, and the one thing it must never be able to do: write this
  # device's name over an account's CHOSEN callsign. public/cloud.js is not in
  # the phase 6 diff at all, which is exactly why nothing caught it -- 27 commits
  # made profiles.callsign load-bearing around a file nobody touched. Headless,
  # the same stub harness.
  run cloud_save      node test/cloud_save.mjs
run validate    bash tools/backup/test-validate.sh
# The migration can be reversed (spec 13.5): each supabase/rollback/ script,
# run after its migration on a throwaway PostgreSQL cluster in a scratch
# directory, gives back the public schema line for line, keeps the rows that
# were there and deletes the nudges = false devices. Never touches production;
# SKIPS where there is no initdb (the CI runners).
run rollback    bash tools/backup/migration-roundtrip.sh
# The deploy freeze (spec 13.3): the rule in tools/hooks/freeze-check.mjs, its
# command line, and the pre-push hook asking before the suite and again after
# it. Headless: every /health it reads is a stub on this machine's own free
# ports, never the live server; the hook's order is proven in a scratch
# repository whose suite is a stand-in.
run freeze_check node test/freeze_check.mjs
run hitbox node test/hitbox.mjs
# game-core's World Boss options (spec 5.7): the arena's gravity, wells, the
# world's bounds, the interceptor, air bursts, each projectile's end and the
# exported crater function. Every one is off by default, and every weapon's
# shots are held to hashes recorded before game-core.js changed, so no other
# mode moves by a byte. Headless.
run game_core_wb node test/game_core_wb.mjs
# The World Boss's shared constants and its widened ground (spec 3.7, 5.4):
# the approved frame's ground held to samples of the owner-approved preview,
# the provisional extensions, Skyline's gaps, the bands, the 50 lanes, the
# crater call and the snapshot's terrain encoding. Headless.
run wb_ground node test/wb_ground.mjs
# The World Boss fight (spec 3, 4, 5.5-5.8): one arena's fight is pure code on
# a virtual clock, so its sections under test/wb/ run headless in one suite.
# So far the boss data held to spec 3.1-3.5, the starting tuning, the cadence
# with the crowd and the seeded random streams.
run wb_fight node test/wb_fight.mjs
# The World Boss aim solver and computer tanks (spec 4.4, 4.5, 5.11): the
# solver held to game-core's own flight at the Lunar Rim's gravity and the
# normal one, lane 25 reaching the boss, the seeded aim error, the time a
# solve takes, and a computer tank in the real fight firing on its reload,
# keeping its lane, dodging and taking crates. Headless: both are pure.
run wb_aim node test/wb_aim.mjs
# The World Boss tuning harness (spec 4.4, 4.5): a seed is one fight, inline
# or in a worker thread; the fight is the server's own fight.js with the real
# boss script and hit volumes; a lone Level 1 player plays to the end; gate
# 6's lane groups; and a partial gate run stamps gates {at, sources, passed,
# failed} into a temporary copy of the tuning, never the tracked tuning.json
# (ruling RL-14). Headless: worker threads, no server.
run wb_sim node test/wb_sim.mjs
# The World Boss wired into the server (spec 5.2, 5.3, 5.6, 5.8, 5.9, 5.12,
# 5.13, 9.6): the state to a wb1 hello and nothing to an old client, /health's
# fields, a room or a squad Ready leaving or refusing the fight, Report and
# Block from a score card's handle, the room cap while live, WORLD_BOSS=off,
# the migration missing, the SIGTERM snapshot and release; and, on the real
# boss script, the guard on its geometry, a splash under a sinking Cratermaw,
# the pose generation after a size step, a bot's copy and a joiner's snap.
# Self-hosted: it spawns the real server.js on free ports against the mock
# Supabase (test/fixtures/wb-mock-db.mjs), never the live database.
run wb_wire node test/wb_wire.mjs
# The load test's fast half, every run (final review R-5, R-7; WB_LOAD or
# not): the heap pin (render.yaml's startCommand, the Dockerfile's CMD and
# package.json's start agree), and the guards of the two test-only switches,
# WB_TEST_SPAWN_AT and WB_TEST_ARENA_MEM_MIB, each honoured against a
# database on 127.0.0.1 and ignored against any other host: in process, and
# in two real server.js processes side by side, one against [::1] (this
# machine under another name, so nothing leaves it). Seconds, no load. Its
# servers always take free ports, so PORT is taken out of its environment.
run wb_load_guards env -u PORT node test/wb_load.mjs --guards
# The World Boss protocol (spec 5.9, 5.12): the snap, tick and state frames in
# their pinned shapes, the two-character handles, an arena's frame stringified
# once for every socket, no identity, account id or squad code in any frame,
# the backpressure tiers and the process-wide outbound budget. Headless: the
# fights are the real one on a virtual clock and the sockets are stand-ins.
run wb_protocol node test/wb_protocol.mjs
# The World Boss client's clock (spec 6.14): the server-time offset from the
# lowest round trip of the last 8 pongs, the 10:00 clock held through the merge
# without a jump, the FIRE ring run to cdUntil, and the MM:SS and HH:MM:SS
# formats. Headless: public/wb/wb-clock.js is pure.
run wb_clock node test/wb_clock.mjs
# The World Boss client's world (spec 5.7, 5.9, 6.7): a new world is the
# arena's untouched ground, each impact's crater dug with the server's own
# call down to the unbreakable floor, a snap's dug stretches rebuilding the
# terrain, no surface inside a Skyline gap, and the spans the arena redraws,
# merged. Headless: public/wb/wb-world.js is pure.
run wb_world node test/wb_world.mjs
# The World Boss boss script (spec 5.8): the boss's pose, parts and weak spot
# as a pure function of the fight's records, held to the approved modules' own
# poses (the probe's committed recordings, test/fixtures/wb-pose-probe/), the
# measured reach, the pose generations the server re-tests shells on, a pose
# never changing before its record and never jumping. Headless: only
# committed files, no browser.
run wb_script node test/wb_script.mjs
# The World Boss client's fight state (spec 5.9, 6.4, 6.5, 6.14, 4.2-4.7):
# one reducer for every server frame (test/fixtures/wb-frames.mjs), the boss
# bar kept through growth and filled in the merge, your share and kill credit
# as the server counts them, other tanks and the minions 250 ms behind, the
# arena's events of the last 8 s, the finale's start. Headless:
# public/wb/wb-state.js is pure.
run wb_state node test/wb_state.mjs
# The scripted fight of the simulator run (Plan C task C24; spec 12.5):
# test/fixtures/wb-frames.mjs fullFight() is the same for one seed, flies no
# shell across the merge and ends with the boss at exactly 0 at END_AT; every
# op it sends is one rebase() knows, rebase moves every time field and
# nothing else, and its refusals and the final-blow guard throw. Headless.
run wb_frames node test/wb_frames.mjs
# The World Boss client's shells (spec 6.7, 6.10, 6.13): clients never
# decide a hit; they fly the server's paths point for point, at the place
# server time puts each shell, and stop where the shot, reend and impact
# frames say; a re-test flown over the fire-time ground with what was shown
# kept; split bomblets at their offsets; at most 64 drawn with your own
# always among them; plain arcs for others' shells on Low; the follow's box;
# the fire or gas an impact leaves. Headless: public/wb/wb-shells.js is pure.
run wb_shells node test/wb_shells.mjs
# The World Boss fight camera (spec 6.3, 6.6, 6.12): z_base from the approved
# frame, your tank framed with the boss's reach from the near lanes, the
# critically damped ease, pinch and pan held until you drive or your next
# shot's follow ends, the world's ends and the zoom floors, the boss trips,
# your own shells followed through the shared helper, reduced motion's cuts.
# Headless: public/wb/wb-camera.js is pure.
run wb_camera_unit node test/wb_camera_unit.mjs
# The World Boss edge markers (spec 2.4 item 13, 6.3): the boss while its
# weak spot is out of view (level colour, MEGA lilac, the gold dot), the
# nearest three minions per edge within one view width, squad callsigns at
# 12 px, YOU pulsing while covered, never a stranger, none during the merge,
# replay, finale and escape; placed 10 px inside the border, clear of the HUD
# and 4 px from each other. Headless: public/wb/wb-markers.js is pure.
run wb_markers node test/wb_markers.mjs
# The World Boss Arena detail (spec 6.10, answer 53): the display's refresh R
# from home's steady intervals, the 3 s frame-interval meter (slow, capped by
# Low Power Mode, a heavy draw, nothing decided before 3 s), Auto stepping
# High, Medium, Low and trying one level up after a smooth fight, a manual
# level fixed, and the spec's level table. Headless: public/wb/wb-detail.js
# is pure.
run wb_detail_unit node test/wb_detail_unit.mjs
# The World Boss's database (spec 5.3, 5.10, 7.2-7.6): the probe of every
# migration column, day rows two processes race to make, the alert claims and
# the lease won once, a spawn never moved after its alert, results written
# once per key and dropped only for a holder that is gone, the record fold
# counting each event once, the retention sweep, and server.js's sbRest, which
# never throws. Headless: an in-memory PostgREST (test/wb/fake-rest.mjs) and
# stand-ins on this machine's own free ports, never a database.
run wb_recovery node test/wb_recovery.mjs
# The World Boss's daily schedule (spec 5.3, 5.11, 13.3): the fixed Brisbane
# day, the level weights, spawns uniform to the second and 8 h apart, the
# first boss after the deploy, one row a day when two processes race, an
# outage spawning 60 s after boot or marking the day missed, the 5-minute
# alert sent once, the developer's spawn move, a restart never moving a
# published spawn, the deploy freeze, a live fight across midnight, and no
# level in what a player is told before the spawn. Headless: an in-memory
# PostgREST (test/wb/fake-rest.mjs) on a virtual clock, never a database.
run wb_schedule node test/wb_schedule.mjs
# The World Boss's phone alerts (spec 8.4, 8.5): the 5-minute, mega and test
# alerts' exact copy and tags, Quiet at night on by default with 22:00-07:59
# skipped by each device's own zone (daylight saving, either side of Brisbane,
# an unknown zone read as Brisbane), the mega alert claimed once an event and
# never to anyone fighting, ten devices an account, dead rows deleted, sixteen
# sends in flight and the stop at 90 s, and each expiry. Headless: an
# in-memory PostgREST (test/wb/fake-rest.mjs) and a stand-in push send on a
# virtual clock, never a database or a push service.
run wb_alerts node test/wb_alerts.mjs
# The World Boss's Developer backend (spec 2.15, 5.11; Q12): only a linked
# account whose id is in WB_DEV_IDS (App Review's in WB_REVIEW_IDS, for its
# two commands), checked on every frame, ten frames a minute; a private test
# boss that never counts, two at once, over by 15 minutes, and its test crowd
# counting toward health, size and the merge; the server status with the
# next level, labelled; the spawn move with its range, its refusal once the
# alert is out and the 8-hour warning; the live boss ended with the escape,
# no results and the joiners' streak day kept; the test alert to the
# developer's own devices only. Headless: an in-memory PostgREST
# (test/wb/fake-rest.mjs) and a stand-in push send on a virtual clock, never
# a database or a push service.
run wb_dev node test/wb_dev.mjs
run golf_hazards node test/golf_hazards.mjs

if [ "$REMOTE" = "1" ]; then
  echo "== against ${WS:-?} =="
  for t in sim resume_test resume_takeover ffa boss golf horde batch6 security rematch; do run "$t" node test/$t.mjs; done
  echo "  (ffa_elim needs RESUME_GRACE_MS on the server — local only)"
else
  echo "== local server =="
  start_server BOT_FIRE_MS=250 PICK_MS=800
  # ffa_bots_live drives three real CPUs on the real event loop; local only
  # until it has run green for a while (it is not in the --remote loop above).
  for t in sim resume_test resume_takeover ffa boss golf horde batch6 security rematch ffa_bots_live; do run "$t" node test/$t.mjs; done

  echo "== local server, short resume grace =="
  start_server RESUME_GRACE_MS=1200 BOT_FIRE_MS=250 PICK_MS=800
  run ffa_elim node test/ffa_elim.mjs
  kill_server

  # Spawns and SIGTERMs its OWN server on its own port, so it must run with no
  # shared server up — and must never be aimed at a deployed one.
  echo "== self-hosted (spawns + signals its own server) =="
  run shutdown node test/shutdown.mjs
  # The AUTH SINK, driven end to end: a profile row whose `callsign` does not
  # normalise to its own `callsign_key` must not become ws.chosenName, because
  # `callsign` is a column the account itself may PATCH. Mocks GoTrue and
  # PostgREST and spawns its own server, so it never reaches Supabase.
  run auth_sink node test/auth_sink.mjs
  # Also self-hosted: mocks Supabase locally and asserts the push-persistence
  # wire shapes (verify, upsert, nudge lookup, delivery, dead-endpoint delete).
  run push_persist node test/push_persist.mjs
  # The Apple half of native push. Mocks Supabase AND both Apple hosts locally,
  # so it never reaches production or APNs. Exercises HTTP/2, ES256 signing and
  # the dead-token contract — including the one that must NOT delete a row.
  run push_apns node test/push_apns.mjs
  # One transport, two callers: the shared pushToUser, the seat-local half of the
  # dead-endpoint cleanup, and the squad invite's own collapse key on all three
  # transports. Mocks Supabase, Apple, FCM and the web push endpoint locally.
  run push_invite node test/push_invite.mjs
  # Build 10's push plumbing (design 7.6, 8.1, 8.2, 8.4): one device-level send
  # with a per-send expiry on every transport, turn nudges and squad invites
  # kept apart from World Boss alerts (a subscription's kinds, wbPushOk, and the
  # nudges filter that waits for the column probe), and pushPrefs, by the
  # device's owner only. Spawns two servers on free ports, one before the
  # migration and one after, against an in-memory PostgREST and local GoTrue,
  # FCM, APNs and web push mocks; it never reaches production.
  run wb_push node test/wb_push.mjs
  # A squad's Start, seated into one room by the REAL seatSquad in server.js --
  # the only place it can be reached, because server.js exports nothing and
  # binds a port on import, so a headless suite could only stub the thing under
  # test. Spawns its own servers on free ports (one with MAX_ROOMS=1 for the
  # capacity refusal) against a local Supabase mock, and drives abandonRoom in
  # process; it never reaches production.
  run squad_seat node test/squad_seat.mjs
  # Also self-hosted, and it asks the OS for a free port rather than taking one
  # — kill_server() above only clears $PORT, so a hardcoded port left busy by a
  # crashed run would surface here as a misleading "server never came up".
  # Guards ISSUE-036 (b) UTF-8 across chunk boundaries in /errors, and (c) a
  # missing asset returning a real 404 instead of 200 + text/html.
  run http_contract node test/http_contract.mjs
  # The "Enter a code" field's question asked of the REAL server.js, twice:
  # with the social layer OFF (no Supabase env) a room code must still answer
  # 'room' -- joining a room by code never needed the database -- and a
  # squad-shaped code 'none', never 'squad', with the engine's own join agreeing
  # with both; and with the layer ON against a mock Supabase that HANGS, a code
  # frame must be answered while that socket's hello is still pending and while
  # a friends read is still running on it. Spawns its own servers on free ports
  # and mocks GoTrue/PostgREST locally; no Chrome, no real Supabase.
  run code_frame node test/code_frame.mjs
  run ledger node test/ledger.mjs
  # /health's three Supabase verdicts, which are what the deploy procedure tells
  # the owner to read and act on. Spawns a server per world against a mock that
  # answers a chosen status, because each verdict is latched at boot. Exists
  # because only the happy path was ever asserted: every non-2xx collapsed into
  # 'bad_secret_key', so a transient 5xx during a deploy's connection churn told
  # the owner his key was broken.
  run health node test/health.mjs
  # First CLIENT-side coverage (RISK-012). Drives the real mergeCloudProgression
  # in a real page over CDP, so it cannot drift from a copy of the logic.
  # Skips cleanly when Chrome is absent, so a bare CI runner stays green.
  run merge node test/merge.mjs
  # THIRD client-side suite: the offline lobby, Play solo, Cancel and the Back
  # arrow, driven in a real page with the server stopped and resumed. Also skips
  # without Chrome — a SKIP here means the offline path shipped unproven.
  run offline node test/offline.mjs
  # FOURTH client-side suite: the account chip, the Account row, the modal
  # lines and the home-only type size, in a real page. Skips without Chrome.
  run account_ui node test/account_ui.mjs
  # The privacy policy opens inside the game (owner, 2026-10-07): Bay controls'
  # row reads the bundled page into a full-screen panel, legible inside the
  # safe area at four phone sizes; Close, Escape and Back close it without a
  # reload; its links never navigate the game's page; and with the server gone
  # the service worker still opens it. On a stand-in phone, Download my data
  # opens in the same panel with Copy (and Share where the sheet takes text),
  # and nothing claims a download. Self-hosted on its own free ports; its
  # Chrome resolves no host but this machine. Skips without Chrome.
  run privacy_panel node test/privacy_panel.mjs
  # FIFTH client-side suite: Artillery Golf's off-screen flag marker and its
  # tap-to-pan, on a local solo round. Skips without Chrome.
  run golf_marker node test/golf_marker.mjs
  # Golf's out of bounds made obvious (owner, 2026-10-07): the stakes, the
  # dashed line and the striped strip at both ends sit exactly on the engine's
  # limit at every zoom, the camera can show them, and a real out-of-bounds
  # stroke raises the banner while an in-bounds one never does. On a local solo
  # round. Skips without Chrome.
  run golf_bounds node test/golf_bounds.mjs
  # SIXTH client-side suite: golf for four in the page — the Players choice
  # into the create frame, four HUD cards, a four-row scorecard. Skips without Chrome.
  run golf_four_ui node test/golf_four_ui.mjs
  # The in-game dock remembers up or down per device (owner, 2026-10-06): the
  # first match opens UP, only the CONTROLS tab writes the choice, and every new
  # battle, golf round and cold resume reads it back, while a same-match resync
  # and the next golf hole leave the dock alone. Real matches against its own
  # server, real taps on the tab. Skips without Chrome.
  run dock node test/dock.mjs
  # The aim focus camera and the power cradle (owner, 2026-10-06, "Option E",
  # mild): the camera eases in 1.35x on your own turn only, never in golf or
  # under reduced motion, eases out when you fire, and the cradle under your
  # tank never crosses it. Real vs-CPU matches against its own server, a real
  # FIRE press and a real pinch. Skips without Chrome.
  run aim_focus node test/aim_focus.mjs
  # The shot-follow camera in every mode (Plan K; owner, answer 50): a shot
  # that leaves the screen is followed, held on its impact and flown back to
  # your tank, with no ceiling and the sides of the world kept. Real vs-CPU
  # duels against its own server, a real FIRE press and replayed real shots.
  # About 6 minutes once Plan K is complete. Skips without Chrome.
  run camera node test/camera.mjs
  # Battle tanks 15% bigger (owner, 2026-10-07: TANK_R 240 -> 276). The page
  # draws, aims and putts from the tank the server hits and fires from: its
  # TANK_R is game-core's, the drawn tank is the hitbox by pixels, the drawn
  # muzzle and the aim line are game-core's shot, the putt line starts at
  # game-core's tee, and the menu picture did not grow. Real vs-CPU duel and
  # solo golf against its own server. Skips without Chrome.
  run tank_size node test/tank_size.mjs
  # SEVENTH client-side suite: the Bay's Set callsign control — the row with Roll
  # and Set, the inline field, every error sentence, the exact frames that reach
  # the socket, what a guest is told, and the landscape keyboard lift. The socket
  # is stubbed and Supabase is never touched. Skips without Chrome.
  run social_ui node test/social_ui.mjs
  # EIGHTH client-side suite: the Squad box in the left home slot -- the bay's
  # first tab bar, the one client squad read model (window.CC_SQUAD, pushes
  # included), and every state before a squad is drawn (guest, offline, not
  # answered yet, ended, no squad). The socket is stubbed and Supabase is never
  # touched. Every CDP call carries a deadline. Skips without Chrome.
  run squad_ui node test/squad_ui.mjs
  # Deep links, in a real page: the ONE parser behind ?room=, ?squad= and the
  # native notification tap, and which of the three claimants on boot wins. The
  # socket is TAPPED, not stubbed, so a frame that was sent can be told from a
  # frame that was merely attempted. Every CDP call carries a deadline. Skips
  # without Chrome.
  run deeplink node test/deeplink.mjs
  # Coming back to a match against the computer, in a real page (owner,
  # 2026-10-07): a free-for-all closed past the old empty-room hold resumes
  # onto the player's turn; past the day, after a deploy, or with session
  # storage refused, the menu says "That match ended while you were away."; a
  # new start lets go of the held match by its token; and the notice is
  # legible inside the safe area at four phone sizes. Self-hosted on its own
  # free ports (it restarts its own server once). Skips without Chrome.
  run solo_resume node test/solo_resume.mjs
  # The player's own name in every mode (owner, 2026-10-10, item 27): offline,
  # online and in a squad, for a guest with the default name, a guest with a
  # typed name and a signed-in player with a chosen one, a tap that beats its
  # own hello, right after a rename, and a name the server refuses (told
  # once). Two real pages against a server of its own on free ports, with a
  # local Supabase stand-in; its Chrome resolves no host but this machine.
  # Skips without Chrome.
  run names node test/names.mjs
  # SECOND client-side suite, and the only one that looks at LAYOUT. Drives the
  # real bundle in headless Chrome at 14 exact viewports and diffs the measured
  # geometry against test/fixtures/layout-baseline.json. It is a change
  # detector, not a correctness oracle: it cannot say the layout is good, only
  # that it has not moved since someone last looked. That is what makes a wide
  # media-query rewrite (ISSUE-039, the iPad reflow) survivable. Also skips
  # cleanly without Chrome.
  run layout node test/layout.mjs
  # The rules home's geometry must keep, which layout cannot say (owner,
  # 2026-10-06): the ribbon on the safe bottom with an iPhone 17's safe areas
  # emulated, one smaller top row with 44px targets, nothing over a board, the
  # tank on its platform under every board, and the Bay controls line legible.
  # Self-hosted on its own free ports. Skips without Chrome.
  run home_fit node test/home_fit.mjs
  # The squad on home (build 10, World Boss spec 9.2; owner answers 51, 62
  # and 64): your mates' tanks beside yours in their own paint, at seats 9 to
  # 11, with their names and READY tick on the top layer, and a faint plus on
  # each empty seat that opens Manage squad; the morph keeps every node as the
  # roster changes; a server without the paint draws Olive; the owner's size
  # rule (one shared factor, yours the biggest, today's tank alone), the
  # glide when the squad's size changes, and every tank clear of the World
  # Boss timer at one scale. Self-hosted on its own free ports. Skips without
  # Chrome.
  run squad_home node test/squad_home.mjs
  # The mode cards are stills from the game (owner, 2026-10-07; made by
  # tools/cards/capture.mjs): each screen shows its mode's own still for its
  # shape, loaded, big enough for an iPad, not dimmed away; the glint stops for
  # reduced motion; with the server gone the precache still shows them; and
  # each card's named subjects (WARLORD-7, FFA's four tanks, the saucers...)
  # stand clear of every pill, badge, icon and label on all three screens,
  # from the boxes the capture tool recorded in tools/cards/subjects.json.
  # Self-hosted on its own free ports. Skips without Chrome.
  run mode_cards node test/mode_cards.mjs
  # The cold-start intro (public/intro.js): that its last frame IS the live
  # menu at seven viewports, whatever the menu currently looks like; skipping;
  # the launches that must not play it; faults inside it; and that the iOS
  # launch image is still its frame 0. Self-hosted on its own free ports.
  # Skips without Chrome.
  run intro node test/intro.mjs
  # The World Boss host bridge (public/app.js WB_HOST, Plan C): that detonate
  # and the turn-based killcam still match their goldens in every mode, that
  # every lending call puts S, cam and view back as it found them, another
  # player's blasts stay quiet, the hello carries the capability, and the
  # refresh rate is measured at home once per launch. Self-hosted on its own
  # free port (test/fixtures/wb-page.mjs). Skips without Chrome.
  run wb_ui node test/wb_ui.mjs
  # The World Boss Arena detail in a real fight (Plan C task C22; spec 6.10):
  # with requestAnimationFrame shimmed to scripted frame times, Low Power
  # Mode's steady 30 fps never steps down, a jittery 28-40 fps or a heavy
  # draw does within 3 s, the quality, particles and trails change at once
  # and the canvas resolution only at a re-bake point, leaving puts the
  # game's cap of 3 back, Auto remembers its pick and tries one level up, a
  # manual level stays. Self-hosted on its own free ports
  # (test/fixtures/wb-page.mjs). Skips without Chrome.
  run detail node test/detail.mjs
  # The World Boss art against the owner-approved hand-off (Plan C task C8,
  # block c8): the game's arenas draw the frozen hand-off's pixels, its ground
  # is the art's ground column for column, its camera and edge markers are the
  # approved ones, and the arenas keep the spec's limits (no holes, nothing in
  # front of the tanks, memory and bakes within 6.13, the comfort rule). The
  # camera and ground checks run in node; the pixel checks skip without
  # Chrome. Self-hosted on its own free ports (test/fixtures/wb-page.mjs).
  # One process a block, each under the file's own 900 s watchdog (ruling
  # C10-N20 (6)): c8, the c10 cases of the whole hit-volume file, and the c10
  # cases of each ported boss (Plan C task C10), then the fight renderer (c12)
  # and the cinemas (c15, task C14f).
  for b in c8 c10-file c10-cratermaw c10-scorpion c10-hydra c10-stormwing c10-warden c12 c15; do
    run "wb_render_${b//-/_}" env WB_RENDER_ONLY="$b" node test/wb_render.mjs
  done
  # The World Boss fight camera in the real page (Plan C task C23; spec 6.3,
  # 6.6, 6.12): the scale never below z_base, your tank and the ground stage
  # together, still while the boss leaps, a two-finger pan (real touches)
  # held, never past the world's ends, your shells followed into a roof gap,
  # across the arena and above its top over painted sky, and the trips to
  # the boss. Scripted frames on a frozen clock. Self-hosted on its own free
  # ports (test/fixtures/wb-page.mjs). Skips without Chrome.
  run wb_camera node test/wb_camera.mjs
  # The World Boss frame budgets and memory (Plan C task C23; spec 6.13): each
  # arena's whole fight timed at 874 x 402, DPR 2, High (50 tanks, 9 shots a
  # second, the event storm, a pan end to end, the merge, the mega fight, the
  # finale) and again at Medium, the art's memory at both views, nothing kept
  # after leaving. Chrome's accelerated canvas, as the spec's harness. Its
  # log's first line is pmset -g batt. Self-hosted on its own free ports.
  # Skips without Chrome.
  run wb_perf node test/wb_perf.mjs
  # The World Boss end to end (Plan C task C24; spec 12.3, 12.5): the REAL
  # server.js (tools/worldboss/stand.mjs --real: WORLD_BOSS=on, a synthetic
  # developer id, the mock Supabase) and the game page in headless Chrome. A
  # developer starts a test boss from Bay controls, a shot lands and the
  # FIRE ring runs to the server's reload, a test crowd merges the boss, and
  # Leave goes home to the countdown. Self-hosted on its own free ports, all
  # on 127.0.0.1. Skips without Chrome.
  run wb_e2e node test/wb_e2e.mjs
  # The World Boss load test (Plan S task S25; spec 5.12, 5.14, 12.2): the
  # REAL server.js at the room cap an event sets, full of bot rooms, with 50
  # players in one arena for 10 minutes, then 60 over two arenas, then 300
  # over six with 30 slow readers and a test arena's 49-tank crowd; the eight
  # budgets (lag, RSS, outbound, closes, boss health, egress, CPU, snapshot
  # writes), on the heap render.yaml's startCommand pins (ruling C10-N40),
  # and the arena and room memory after collection. About 35 minutes, so it
  # runs only with WB_LOAD=1 (the release run sets it); its pin and guard
  # cases run every time, as wb_load_guards above. Under this file it takes
  # free ports: PORT is this run's shared server's, so it is taken out of
  # its environment (ruling RL-15), while a direct PORT=3202 node
  # test/wb_load.mjs still uses 3202. Against the mock Supabase on
  # 127.0.0.1, never the live database.
  if [ "${WB_LOAD:-}" = "1" ]; then
    run wb_load env -u PORT node test/wb_load.mjs
  else
    printf '  %-16s not run (WB_LOAD=1 runs it, about 35 minutes)\n' wb_load
  fi

  # Expected chatter: the listen banner, the readiness line (8.58 — locally it
  # always reads supabase=unconfigured, which is correct with no env), and the
  # graceful-shutdown line the harness itself triggers every time it SIGTERMs a
  # shared server. Anything else in this log is a real problem and must stay
  # loud — do not widen this filter to silence a genuine error. Note the boot
  # line only reaches STDERR when something is wired WRONG, so a `[boot]` here
  # with bad_key_or_url/unreachable is still worth reading.
  benign='running at|^\[boot\]|^\[shutdown\] SIGTERM'
  stray=$(grep -vE "$benign" "${LOG}_server.log" 2>/dev/null | wc -l | tr -d ' ')
  [ "$stray" != "0" ] && { echo "  server stderr:"; grep -vE "$benign" "${LOG}_server.log"; }
fi

echo
echo "$pass passed, $fail failed$([ "$skip" -gt 0 ] && echo ", $skip SKIPPED — not run, not proven")"
exit $([ "$fail" -eq 0 ] && echo 0 || echo 1)
