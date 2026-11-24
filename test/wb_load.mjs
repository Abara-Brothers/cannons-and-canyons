// THE WORLD BOSS LOAD TEST (Plan S task S25; spec 5.12, 5.14 and 12.2;
// owner answers 36 and 57). Self-hosted and long (about 35 minutes): every
// server here is the REAL server.js, spawned by this file against
// test/fixtures/wb-mock-db.mjs (a mock Supabase on this machine; house rule
// 25: no suite reaches the live database). Never aim it at a deployment: it
// takes no URL, and every server it talks to is one it started on
// 127.0.0.1.
//
//   node test/wb_load.mjs             the whole run; run-all.sh runs it only
//                                     with WB_LOAD=1 (RL-15: there with PORT
//                                     unset, so it takes free ports);
//   PORT=3202 node test/wb_load.mjs   every server on that port, one after
//                                     the other (Plan R's R13);
//   node test/wb_load.mjs --guards    the heap pin (check 9) and the test
//                                     hooks' guard cases only (below), in
//                                     seconds and with no load: run-all.sh
//                                     runs it every time, WB_LOAD or not
//                                     (final review R-5), on free ports
//                                     whatever PORT says;
//   --record                          on a pass, write the measured
//                                     arenaMemMiB and roomMemMiB into
//                                     server/worldboss/tuning.json. Without
//                                     it the file is never touched, so a
//                                     release run leaves the tree clean (the
//                                     reason RL-14 gives for wb_sim);
//   WB_LOAD_LEVEL=1..5                the level of the day (default 1,
//                                     Cratermaw: the Lunar Rim's 0.42 gravity
//                                     keeps the most shells in the air, and
//                                     its re-test at a gen change is the
//                                     slowest at 100 in flight, S23b);
//   WB_LOAD_QUICK=1                   every stretch shortened, for working
//                                     on this file: it prints what it saw and
//                                     ends "wb_load: QUICK" with exit 3, never
//                                     a pass; with it, WB_LOAD_ONLY=A|B|C
//                                     runs one stretch and WB_LOAD_MEM=<MiB>
//                                     sets the arena memory its cap uses.
// Every server here starts as production starts (ruling C10-N40): with the
// --max-old-space-size flag of render.yaml's startCommand, read from that
// line, which the Dockerfile's CMD and package.json's start must carry too
// (final review R-7: `npm start` is pinned as the blueprint is). A flag
// missing there, or a Dockerfile or a package.json that disagrees, fails the
// run at its start.
// The last line is "wb_load: PASS" (exit 0) or "wb_load: FAIL" (exit 1), as
// Plan R pins.
//
// WHAT IT RUNS. Three servers, one after the other, each a fresh process on
// a fresh mock database whose day row is the chosen level, its spawn forced
// a minute or two after the boot through WB_TEST_SPAWN_AT (which the server
// honours only against a database on this machine; the guard cases below
// prove both halves). They are three processes because an event opens at
// most six arenas (5.12) and the three stretches need eight; a fresh process
// also gives each stretch its own memory and its own peak.
//   A  50 clients in one arena for 10 minutes, each firing on its own 5 s
//      reload from its lane (the far lanes too), aiming at the boss as it
//      stands with the error of the mixed crowd the tuning was solved for,
//      driving now and then and moving its aim; a client whose boss went
//      down sits again in a fresh arena. Before the spawn, a minute for the
//      CPU baseline: the bot rooms and the stretch's 50 clients, connected
//      and named but in no arena (none opens before the spawn), and the
//      /health reading every second. The clients are connected before it,
//      not after, so the baseline holds their idle sockets (the heartbeat's
//      pings, any state frame) as the window does, and check 7's difference
//      is the fight's own CPU (final review R-6).
//   B  60 clients: 50 fill arena 1 and 10 overflow to arena 2, a fresh boss
//      on its own clock; 3 minutes.
//   C  300 clients across the six arenas, 30 of them (5 an arena) reading
//      slowly (their sockets paused after the join and kept alive with a
//      pong of their own, so the server's 256 KB detach is what ends them),
//      and a developer's test arena with its 49-tank test crowd; 10 minutes,
//      or less: the window closes when the first of its arenas ends (none
//      can open after it, so what followed would measure less than seven
//      arenas), and a pass needs five minutes of it.
// Each server's room cap is the one an event sets (5.12): 250 rooms, less
// roomsPerArena (index.js: ceil(arenaMemMiB / roomMemMiB), an arena's live
// memory over a room's, one unit) for each arena the stretch opens, never
// below 100. The two are tuning.json's committed values; while either is
// null or missing (the first run of each) every stretch runs with the full
// 250, as production would, which holds more memory than any real event and
// so is the harder test (ruling C10-N40 (5)); a run with --record writes the
// values the next run's cap uses. Before the spawn the cap is filled with bot rooms
// (one socket and one CPU opponent each, test/load.mjs's room), and once the
// arenas are open one more room must be refused.
//
// THE PASS (12.2): eight checks, and four more that make the eight mean
// what they say (rulings C10-N40, C10-N42), so twelve in all:
//   1 event-loop lag p99 under 50 ms in every stretch: a histogram in the
//     server's own process, made as server.js makes /health's (resolution
//     20 ms, so it reads about 21 ms on an idle loop), reset when a
//     stretch's window opens and read when it closes;
//   2 peak RSS under 430 MB, the process's own high-water mark
//     (resourceUsage().maxRSS) over its whole life, bot rooms included, the
//     server run as render.yaml runs it (node --max-old-space-size=256
//     server.js: the heap pinned, so RSS does not depend on the memory of
//     the machine the test runs on);
//   3 the World Boss outbound buffers never above the 32 MB budget: /health
//     outboundMB, read every second;
//   4 no socket closed by the server but the slow readers, each with 4031
//     (the server's own closes counted in its process, the heartbeat's
//     terminate() among them, as many as /health's socketsDetached), every
//     slow reader gone by the window's end with ticks held back first
//     (framesSkipped: 5.12's ladder), and no client put out of its arena;
//   5 every client's boss health within 500 ms of the server's: every tick
//     carries the boss's health and the server's time t, and every tick a
//     client that reads normally takes in arrives within 500 ms of t (this
//     machine's clock is both the server's and the clients');
//   6 mean egress per client under 7 KB/s: every byte a normally reading
//     client is sent in the window (frame headers included), over its time
//     in the window;
//   7 World Boss CPU under 15% of one core: process.cpuUsage() in the
//     server over stretch A, less the baseline minute's rate (the bot
//     rooms, A's clients connected and named, and /health every second:
//     everything the window has but the fight);
//   8 snapshot write p99 under 100 ms (5.14), over every snapshot write of
//     the three stretches, timed in the server from its request to the
//     answer read;
//   9 the heap pin: render.yaml's startCommand carries --max-old-space-size,
//     and the Dockerfile's CMD and package.json's start the same value
//     (checked first: the run stops there if not; --guards checks it too);
//  10 the heap limit in every server reflects the flag: V8's heap_size_limit,
//     read through the probe, is exactly what this Node gives a process
//     started with that flag alone, and lies between the flag's MB and the
//     flag's MB plus the young generation (at most 96 MB: three 32 MB
//     semi-spaces, Node 26's V8 measured 352 for 256);
//  11 arenaMemMiB measured and positive (below), with every arena of
//     stretch C still open when it was read;
//  12 roomMemMiB measured and positive (below), with no room open at its
//     first reading and every bot room of stretch C open at its second.
// MB and KB here are 1048576 and 1024 bytes, as /health's rssMB and
// outboundMB are and as protocol.js's 32 << 20 budget is. The gen re-test's
// worst case (5.8) is measured beside the run with tools/worldboss/
// retest-bench.mjs (ruling C10-N32 (1): this test's lag p99 is the binding
// gate; the bench's times are recorded beside it, every boss, 10 runs, 50
// players and 100 shells), and printed as retestWorstMs; it gates nothing.
// The arena memory (arenaMemMiB, ruling C10-N40 (4)) is live memory after
// collection: the server runs with --expose-gc, and the probe answers a
// 'mem' message by collecting twice and reading process.memoryUsage(). In
// stretch C it is read once before the spawn, with the bot rooms and every
// client connected, and once after the window's checks are all read (lag,
// CPU, writes, egress, ticks, the last /health reading), with all seven
// arenas still open. arenaMemMiB = ((heapUsed + external) after, less the
// same before) / the arenas open, in MiB, rounded up to 0.1; with --record
// it is written on a pass. Both collections fall outside every window a
// check reads: the first before the 'mark' that opens the closes and the
// largest-RSS count (and before /health is read at all), the second after
// the window's last reading, the RSS high-water mark taken before it; the
// run prints the times to show it. The RSS-based figure of the run before
// this ruling (the window's median RSS less the median before the spawn,
// over the arenas) is printed beside it for the record and gates nothing:
// garbage is in it, and V8 collects when it likes.
// The room memory (roomMemMiB, ruling C10-N41 (3) and final review R-4) is
// read the same way, in the same unit and on the same server, so the room
// cap divides like by like: in stretch C, once on the empty server (before
// the first bot room, /health's rooms 0) and once with every bot room open
// (before the first client connects, /health's rooms the rooms made).
// roomMemMiB = ((heapUsed + external) with the rooms, less the same empty)
// / the rooms open, in MiB, rounded up to 0.1; with --record it is written
// on a pass, beside arenaMemMiB. Both collections come before the readings
// above and so before every window a check reads.
//
// THE GUARDS (final review R-5). The server's two test-only switches are
// each honoured only when SUPABASE_URL's host is 127.0.0.1 or localhost:
// WB_TEST_SPAWN_AT (index.js) and WB_TEST_ARENA_MEM_MIB (server.js, the
// arena memory the room cap uses). The guard cases prove both halves of
// both, in process for the first and in two real servers for both: one
// against 127.0.0.1, where each switch takes, and one against [::1], this
// machine under a name that is neither of the two, where neither may. The
// servers' cases need tuning.json's measured roomMemMiB to see the arena
// memory at all, so they are --guards' alone: a whole run starts with the
// in-process cases (it may be the run that first measures roomMemMiB), and
// run-all.sh runs --guards every time, the release run's included.
//
// The times are this machine's (wall time): record pmset -g batt beside a
// run, and never trust one whose window holds a sleep (rulings C10-N20 (7),
// C10-N21 (5)). Its first and last lines before the verdict are
// pmset -g batt where pmset exists.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Worker } from 'node:worker_threads';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import WebSocket from 'ws';
import { createWorldBoss, roomsPerArena } from '../server/worldboss/index.js';
import { brisbaneDay } from '../server/worldboss/schedule.js';
import { solveAim, jitter } from '../server/worldboss/aim.js';
import { PROFILES } from '../server/worldboss/bots.js';
import { makeRng } from '../server/worldboss/rng.js';
import { createFakeRest } from './wb/fake-rest.mjs';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { createScript, poseAt } from '../public/wb/boss-script.js';
import { groundY01, gravityMul, x01Of } from '../public/wb/arena-ground.js';
import { BOSSES, WB_FX, WB_FW, WB_H, COOLDOWN_MS, ARENA_CAP, REPLAY_MS, FINALE_MS, ESCAPE_MS } from '../public/wb/wb-const.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TUNING_FILE = path.join(ROOT, 'server', 'worldboss', 'tuning.json');
const TUNING = JSON.parse(readFileSync(TUNING_FILE, 'utf8'));
const MOCK_DB = pathToFileURL(path.join(ROOT, 'test', 'fixtures', 'wb-mock-db.mjs')).href;
const BENCH = path.join(ROOT, 'tools', 'worldboss', 'retest-bench.mjs');

// ---- The run's settings -------------------------------------------------------------------
const QUICK = process.env.WB_LOAD_QUICK === '1';
const RECORD = process.argv.includes('--record');
const GUARDS = process.argv.includes('--guards');
const LEVEL = process.env.WB_LOAD_LEVEL ? Number(process.env.WB_LOAD_LEVEL) : 1;
const FIXED_PORT = process.env.PORT ? Number(process.env.PORT) : null;
if (!(Number.isInteger(LEVEL) && LEVEL >= 1 && LEVEL <= 5)) { console.log(`wb_load: WB_LOAD_LEVEL is 1-5, not ${process.env.WB_LOAD_LEVEL}`); console.log('wb_load: FAIL'); process.exit(1); }
if (FIXED_PORT !== null && !(Number.isInteger(FIXED_PORT) && FIXED_PORT > 0 && FIXED_PORT < 65536)) { console.log(`wb_load: PORT is a port number, not ${process.env.PORT}`); console.log('wb_load: FAIL'); process.exit(1); }
const BOSS = Object.keys(BOSSES).find((b) => BOSSES[b].level === LEVEL);

// The spec's numbers (5.12, 5.14, 12.2), each where its check reads it.
const LAG_P99_MS = 50;
const PEAK_RSS_MB = 430;
const OUTBOUND_MB = 32;
const HP_WITHIN_MS = 500;
const EGRESS_KBPS = 7;
const WB_CPU_PCT = 15;
const SNAPSHOT_P99_MS = 100;
const MAX_ROOMS = 250;              // room-engine.js's default; this file sets no MAX_ROOMS
const ROOM_FLOOR = 100;             // 5.12: the lowered cap is never below 100 rooms
const SLOW_SHARE = 10;              // 12.2: 10% of stretch C's clients read slowly
const CROWD = ARENA_CAP - 1;        // 49: the developer and the test crowd fill one arena

// The stretches' lengths, in ms. QUICK shortens every one (and proves nothing).
const MIN = 60000;
const LEN = QUICK
  ? { baseline: 20000, a: 90000, b: 40000, c: 240000, benchRuns: 2 }
  : { baseline: MIN, a: 10 * MIN, b: 3 * MIN, c: 10 * MIN, benchRuns: 10 };
const C_FULL_MS = 5 * MIN;          // the least of stretch C a pass accepts (it closes at the first arena's end)
// QUICK only, for working on one stretch: WB_LOAD_ONLY=A|B|C runs that one,
// and WB_LOAD_MEM=<MiB> sets the arena memory its room cap is lowered by.
const ONLY = QUICK && /^[ABC]$/.test(process.env.WB_LOAD_ONLY || '') ? process.env.WB_LOAD_ONLY : null;
const QUICK_MEM = QUICK && Number(process.env.WB_LOAD_MEM) > 0 ? Number(process.env.WB_LOAD_MEM) : null;
// THE HEAP PIN (ruling C10-N40). The server is started with the
// --max-old-space-size flag of render.yaml's startCommand, so it runs on the
// heap production runs on; the Dockerfile's CMD and package.json's start
// (`npm start`, final review R-7) must carry the same value, and the start
// must be the same command. Comments are taken off each render.yaml and
// Dockerfile line first, so a flag only mentioned in a comment does not
// count.
const HEAP_YOUNG_MAX_MB = 96;       // V8's young generation at most: 3 x 32 MB semi-spaces (Node 26 here)
function heapPin() {
  const read = (f) => { try { return readFileSync(path.join(ROOT, f), 'utf8'); } catch { return null; } };
  const ry = read('render.yaml'), df = read('Dockerfile'), pj = read('package.json');
  const starts = ry === null ? [] : ry.split('\n').map((l) => l.replace(/(?:^|\s)#.*$/, '')).filter((l) => /^\s*startCommand\s*:/.test(l));
  const flagsOf = (text) => [...text.matchAll(/--max-old-space-size=(\d+)(?=["'\s,\]]|$)/g)].map((m) => Number(m[1]));
  const rf = starts.length === 1 ? flagsOf(starts[0]) : [];
  const cmds = df === null ? [] : df.split('\n').filter((l) => /^\s*CMD\b/.test(l));
  const dfl = cmds.length === 1 ? flagsOf(cmds[0]) : [];
  if (ry === null) return { ok: false, why: 'render.yaml is missing' };
  if (starts.length !== 1) return { ok: false, why: `render.yaml has ${starts.length} startCommand lines, not one` };
  if (rf.length !== 1 || !(rf[0] > 0)) return { ok: false, why: `render.yaml's startCommand carries no --max-old-space-size flag: ${starts[0].trim()}` };
  if (!/\bnode\s+--max-old-space-size=\d+\s+server\.js\s*$/.test(starts[0])) return { ok: false, why: `render.yaml's startCommand is not node --max-old-space-size=<MB> server.js: ${starts[0].trim()}` };
  if (df === null) return { ok: false, why: 'the Dockerfile is missing' };
  if (cmds.length !== 1) return { ok: false, why: `the Dockerfile has ${cmds.length} CMD lines, not one` };
  if (dfl.length !== 1 || dfl[0] !== rf[0]) return { ok: false, why: `the Dockerfile's CMD carries ${dfl.length ? dfl.map((v) => `--max-old-space-size=${v}`).join(' ') : 'no --max-old-space-size flag'}, not render.yaml's --max-old-space-size=${rf[0]}: ${cmds[0].trim()}` };
  if (pj === null) return { ok: false, why: 'package.json is missing' };
  let start;
  try { start = JSON.parse(pj).scripts.start; } catch { start = undefined; }
  if (typeof start !== 'string') return { ok: false, why: 'package.json has no scripts.start' };
  const pf = flagsOf(start);
  if (!/^node\s+--max-old-space-size=\d+\s+server\.js$/.test(start.trim()) || pf.length !== 1 || pf[0] !== rf[0]) {
    return { ok: false, why: `package.json's start is not render.yaml's node --max-old-space-size=${rf[0]} server.js: ${JSON.stringify(start)}` };
  }
  return { ok: true, mb: rf[0], flag: `--max-old-space-size=${rf[0]}` };
}
const PIN = heapPin();
// What this Node makes of the flag alone: a process started with it and
// nothing else, asked for V8's heap_size_limit. The server's must be the same.
function refLimit(flag) {
  const r = spawnSync(process.execPath, [flag, '-p', "require('node:v8').getHeapStatistics().heap_size_limit"], { encoding: 'utf8', timeout: 20000 });
  const v = Number(String(r.stdout || '').trim());
  return r.status === 0 && Number.isFinite(v) && v > 0 ? v : null;
}
// The aim error of each load client, in degrees (aim.js jitter): the mixed
// crowd the tuning was solved for (spec 4.4; tools/worldboss/sim-worker.mjs),
// 15% skilled, 60% typical and 25% poor, with bots.js's errors for each, so
// a boss lasts about as long as players make it last. Clients 1-3 of every
// 20 are skilled and 16-20 poor. (With every client skilled the six bosses
// of stretch C were all down halfway through its ten minutes, and the rest
// of the window measured nothing.)
const aimErrorDeg = (i) => { const k = (i - 1) % 20; return PROFILES[k < 3 ? 'skilled' : k < 15 ? 'typical' : 'poor'].errorDeg; };
// A special is fired on one shot in five while the rack holds one.
const SPECIAL_ODDS = 0.2;
// Synthetic ids only (house rule 27): the developer of stretch C.
const DEV_ID = '00000000-0000-4000-8000-0000000000d1';
const DEV_TOKEN = 'tok-dev';
const RACK = ['mortar', 'cluster', 'napalm'];

// ---- Small tools ----------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
async function until(test, ms, every = 100) {
  const t0 = Date.now();
  for (;;) {
    const v = await test();
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(every);
  }
}
// The q quantile of a list (nearest rank), or null for none.
function quantile(list, q) {
  if (!list.length) return null;
  const v = list.slice().sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}
const r1 = (v) => (Number.isFinite(v) ? Math.round(v * 10) / 10 : v);
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
const iso = (t) => (Number.isFinite(t) ? new Date(t).toISOString() : 'not read');
const limMB = (v) => (Number.isFinite(v) ? r1(v / 1048576) : 'not read');
// Live memory after the probe's collections: the heap in use and the memory
// outside it that V8 accounts for (buffers), as the arena and room memory
// are both measured.
const liveMem = (x) => x.heapUsed + x.external;
function batt() {
  try { return execFileSync('pmset', ['-g', 'batt'], { encoding: 'utf8' }).trim().split('\n').slice(-1)[0].trim(); } catch { return null; }
}
const say = (s) => console.log(s);

// Everything this file started, killed on every way out. A SIGINT or SIGTERM
// from outside kills the children first.
const children = new Set();
const workers = new Set();
const killAll = () => {
  for (const c of children) { try { c.kill('SIGKILL'); } catch {} }
  for (const w of workers) { try { w.terminate(); } catch {} }
};
process.on('exit', killAll);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { killAll(); console.log(`wb_load: stopped by ${sig}`); console.log('wb_load: FAIL'); process.exit(1); });
// The whole run's watchdog: the stretches, the boots and the bench take
// about 35 minutes; 75 is a run that has hung. --guards takes seconds, so
// two minutes is one that has.
const WATCH_MIN = GUARDS ? 2 : 75;
setTimeout(() => { console.log(`  FAIL — wb_load timed out after ${WATCH_MIN} minutes`); console.log('wb_load: FAIL'); process.exit(1); }, WATCH_MIN * MIN).unref();

// This process's own event loop: 300 sockets are read here, and a tick read
// late because this process was busy is not the server's lateness. It is
// printed beside check 5 so a reader can tell the two apart.
const ownLag = monitorEventLoopDelay({ resolution: 20 });
ownLag.enable();

// ---- 0. WB_TEST_SPAWN_AT, in process ------------------------------------------------------
// The server's test-only spawn (index.js) on a fake database, before any
// server is spawned: honoured against 127.0.0.1 and localhost (a day with no
// row gets one at that moment; a scheduled row is moved there and keeps its
// level), and ignored against any other host and for a value that is not a
// time. The clock stands still at noon in Brisbane and the timers never run:
// only the module's start is looked at.
const T0 = Date.UTC(2026, 10, 22, 2, 0, 0);
async function bootGuard({ host, at, seedLevel = null }) {
  const fake = createFakeRest({ migrated: true, now: () => T0 });
  const day = brisbaneDay(T0);
  if (seedLevel !== null) {
    const r = await fake.rest('POST', '/world_boss_events', { day, spawn_at: new Date(T0 + 5 * 3600000).toISOString(), level: seedLevel }, 'return=representation');
    if (r.status !== 201) throw new Error(`seeding the guard's day: ${r.status}`);
  }
  const reports = [];
  const wb = createWorldBoss({
    now: () => T0, rest: (m, p, b, pr) => fake.rest(m, p, b, pr), sendToDevice: async () => 'ok',
    report: (kind, err) => reports.push(`${kind}: ${err && err.message}`), randInt: (n) => 7 % n,
    timers: { every: () => () => {}, after: () => () => {} },
    identityOf: () => null, nameOf: () => null, squadOf: () => null, blockedBy: async () => new Set(),
    engine: { holdForWorldBoss: () => 'none', setRoomCapOffset: () => {} },
    env: { WORLD_BOSS: undefined, WB_DEV_IDS: '', WB_REVIEW_IDS: '', WB_TEST_SPAWN_AT: at, SB_HOST: host },
    script: STUB, volumes: STUB.HIT, tuning: TUNING, boot: 'loadguard0000001', sockets: () => [],
  });
  await wb.start();
  const row = fake.tables.world_boss_events.find((r) => r.day === day) || null;
  return { spawnAt: row ? Date.parse(row.spawn_at) : null, level: row ? row.level : null, reports };
}
async function guardCases() {
  const at = T0 + 90000;
  const results = [];
  const check = (cond, label, got) => { results.push({ cond: !!cond, label, got }); };
  let g = await bootGuard({ host: '127.0.0.1', at: String(at) });
  check(g.spawnAt === at, 'a day with no row spawns at WB_TEST_SPAWN_AT against 127.0.0.1', g);
  g = await bootGuard({ host: 'localhost', at: String(at), seedLevel: 3 });
  check(g.spawnAt === at && g.level === 3, 'a scheduled row is moved to WB_TEST_SPAWN_AT against localhost, keeping its level', g);
  g = await bootGuard({ host: 'abcdefghijklmnop.supabase.co', at: String(at), seedLevel: 3 });
  check(g.spawnAt === T0 + 5 * 3600000, 'against any other host the row stays where it was', g);
  g = await bootGuard({ host: 'abcdefghijklmnop.supabase.co', at: String(at) });
  check(g.spawnAt !== null && g.spawnAt !== at, 'and a day with no row is drawn as every day is', g);
  for (const bad of ['soon', '-90000', '1.5e12', '']) {
    g = await bootGuard({ host: '127.0.0.1', at: bad, seedLevel: 3 });
    check(g.spawnAt === T0 + 5 * 3600000, `a value that is not a time (${JSON.stringify(bad)}) is ignored`, g);
  }
  return results;
}

// ---- 0b. Both test hooks, in the real server.js ------------------------------------------
// Two real servers side by side on free ports (whatever PORT says), each
// against a mock database of its own on this machine, each with
// WB_TEST_SPAWN_AT and WB_TEST_ARENA_MEM_MIB set:
//   'local', SUPABASE_URL http://127.0.0.1:<port>: WB_TEST_SPAWN_AT moves
//     the day's row (seeded five hours out) to HOOK_LEAD_MS from now, and
//     once the event is live the room cap is lowered by the hook's memory,
//     arenas x ceil(HOOK_MEM / roomMemMiB) rooms;
//   'other', SUPABASE_URL http://[::1]:<port>, reached through a relay to
//     its mock: the guards compare the host's name, so to them this is any
//     host but the two, a production one included, while nothing leaves
//     this machine (house rule 25; where [::1] cannot be listened on,
//     http://0.0.0.0:<port>, the same machine again). Its row is seeded
//     HOOK_LEAD_MS out and WB_TEST_SPAWN_AT names a moment an hour after:
//     the row must not move, and once live the cap must be lowered by
//     tuning.json's own arenaMemMiB, arenas x ceil(arenaMemMiB /
//     roomMemMiB), never by the hook's.
// The two must differ, or the cases could not tell the hook from the file:
// so HOOK_MEM is far from any arena's memory, and tuning.json must carry a
// measured arenaMemMiB and roomMemMiB (with either missing no memory lowers
// the cap, and the first case says so and fails).
const HOOK_MEM = 60;                // MiB, the hook's arena memory: about 46 arenas of 1.3 MiB
const HOOK_LEAD_MS = 12000;         // the spawn, this long after the servers are asked for
async function relayTo(port) {
  const conns = new Set();
  const relay = net.createServer((c) => {
    const u = net.connect(port, '127.0.0.1');
    conns.add(c); conns.add(u);
    const end = () => { c.destroy(); u.destroy(); conns.delete(c); conns.delete(u); };
    c.on('error', end); u.on('error', end); c.on('close', end); u.on('close', end);
    c.pipe(u); u.pipe(c);
  });
  try {
    await new Promise((res, rej) => { relay.once('error', rej); relay.listen(0, '::1', res); });
  } catch {
    return { url: `http://0.0.0.0:${port}`, host: '0.0.0.0', close: async () => {} };
  }
  return {
    url: `http://[::1]:${relay.address().port}`, host: '[::1]',
    close: () => new Promise((r) => { for (const s of conns) s.destroy(); relay.close(() => r()); }),
  };
}
async function hookCases() {
  const results = [];
  const check = (cond, label, got) => { results.push({ cond: !!cond, label, got }); };
  const A = TUNING.arenaMemMiB, R = TUNING.roomMemMiB;
  const measured = Number.isFinite(A) && A > 0 && Number.isFinite(R) && R > 0;
  check(measured, `tuning.json carries a measured arenaMemMiB and roomMemMiB (${A} and ${R} MiB): without both no memory lowers the room cap, and these cases could not see the hook`, { arenaMemMiB: A, roomMemMiB: R });
  if (!measured) return results;
  const perHook = Math.ceil(HOOK_MEM / R), perFile = Math.ceil(A / R);
  check(perHook !== perFile, `and the hook's ${HOOK_MEM} MiB lowers it by other than the file's ${A} (${perHook} and ${perFile} rooms an arena), so the cases can tell them apart`, { perHook, perFile });
  const t = Date.now();
  const localAt = t + HOOK_LEAD_MS, otherAt = t + HOOK_LEAD_MS;
  const dbs = [], servers = [];
  let relay = null;
  try {
    const dbL = await startDb({ level: LEVEL }); dbs.push(dbL);
    const dbO = await startDb({ level: LEVEL, spawnAt: otherAt }); dbs.push(dbO);
    relay = await relayTo(Number(new URL(dbO.url).port));
    const got = await Promise.allSettled([
      startServer({ dbUrl: dbL.url, spawnAt: localAt, memMiB: HOOK_MEM, port: null }),
      startServer({ dbUrl: relay.url, spawnAt: otherAt + 3600000, memMiB: HOOK_MEM, port: null }),
    ]);
    for (const g of got) if (g.status === 'fulfilled') servers.push(g.value);
    for (const g of got) if (g.status === 'rejected') throw g.reason;
    const [sL, sO] = got.map((g) => g.value);
    const nextOf = async (srv) => until(async () => { const h = await srv.health(); return h && h.worldBoss && h.worldBoss.nextSpawnAt ? h : null; }, 15000, 150);
    const [hL, hO] = await Promise.all([nextOf(sL), nextOf(sO)]);
    const nL = hL ? Date.parse(hL.worldBoss.nextSpawnAt) : null, nO = hO ? Date.parse(hO.worldBoss.nextSpawnAt) : null;
    check(nL === localAt, 'WB_TEST_SPAWN_AT moves the day\'s row in server.js against 127.0.0.1', { nextSpawnAt: hL && hL.worldBoss.nextSpawnAt, want: iso(localAt) });
    check(nO === otherAt, `and against ${relay.host} (any other host) the row stays where it was`, { nextSpawnAt: hO && hO.worldBoss.nextSpawnAt, want: iso(otherAt), hook: iso(otherAt + 3600000) });
    // Only a server whose spawn is where it should be is waited for: the
    // other could not go live in these seconds, and the case below says so.
    const liveOf = async (srv, at) => until(async () => { const h = await srv.health(); return h && h.worldBoss && h.worldBoss.state === 'live' ? h : null; }, Math.max(0, at - Date.now()) + 15000, 200);
    const [lL, lO] = await Promise.all([nL === localAt ? liveOf(sL, localAt) : null, nO === otherAt ? liveOf(sO, otherAt) : null]);
    const capOf = (h) => (h ? { arenas: h.worldBoss.arenas, offset: h.worldBoss.roomCapOffset } : null);
    const cL = capOf(lL), cO = capOf(lO);
    check(cL && cL.arenas >= 1 && cL.offset === cL.arenas * perHook,
      `WB_TEST_ARENA_MEM_MIB=${HOOK_MEM} lowers the live room cap against 127.0.0.1: ${cL ? `${cL.arenas} arena(s) x ceil(${HOOK_MEM} / ${R}) = ${cL.arenas * perHook} rooms` : 'never live'}`, cL || { live: false });
    check(cO && cO.arenas >= 1 && cO.offset === cO.arenas * perFile,
      `and against ${relay.host} it is ignored, the cap lowered by tuning.json's own: ${cO ? `${cO.arenas} arena(s) x ceil(${A} / ${R}) = ${cO.arenas * perFile} rooms` : 'never live'}`, cO || { live: false });
  } finally {
    await Promise.all(servers.map((s) => s.stop()));
    if (relay) await relay.close();
    await Promise.all(dbs.map((d) => d.close()));
  }
  return results;
}

// ---- The mock database, in a worker thread ----------------------------------------------------
// Its own event loop, so the 300 clients this thread reads never hold up an
// answer to the server, and the snapshot writes are timed against the mock
// rather than against this file. Its day row is seeded at the level with a
// spawn five hours away, which WB_TEST_SPAWN_AT moves, or at spawnAt when
// given (the guard cases' other server, whose WB_TEST_SPAWN_AT must not).
function startDb({ level, spawnAt = null }) {
  const code = `
    const { parentPort, workerData } = require('node:worker_threads');
    (async () => {
      const { startWbMockDb } = await import(workerData.mod);
      const db = await startWbMockDb({ users: workerData.users });
      for (const row of workerData.rows) {
        const r = await db.fake.rest('POST', '/world_boss_events', row, 'return=representation');
        if (r.status !== 201) throw new Error('seeding the day: ' + r.status + ' ' + JSON.stringify(r.data));
      }
      parentPort.on('message', async (m) => { if (m === 'close') { await db.close(); parentPort.postMessage({ closed: true }); } });
      parentPort.postMessage({ url: db.url });
    })().catch((e) => parentPort.postMessage({ error: String(e && e.stack || e) }));`;
  const t = Date.now();
  const worker = new Worker(code, {
    eval: true,
    workerData: {
      mod: MOCK_DB,
      users: { [DEV_TOKEN]: { id: DEV_ID, isGuest: false } },
      rows: [spawnAt === null
        ? { day: brisbaneDay(t), spawn_at: new Date(t + 5 * 3600000).toISOString(), level }
        : { day: brisbaneDay(spawnAt), spawn_at: new Date(spawnAt).toISOString(), level }],
    },
  });
  workers.add(worker);
  return new Promise((res, rej) => {
    worker.once('error', rej);
    worker.once('message', (m) => {
      if (m.error) { rej(new Error(m.error)); return; }
      res({
        url: m.url,
        close: () => new Promise((done) => {
          const end = () => { workers.delete(worker); worker.terminate().then(done, done); };
          const timer = setTimeout(end, 3000);
          worker.once('message', () => { clearTimeout(timer); end(); });
          worker.postMessage('close');
        }),
      });
    });
  });
}

// ---- The server, with a probe in its own process ------------------------------------------
// A preload (node --import) that the server never sees: it binds every
// listen to 127.0.0.1 (as tools/worldboss/stand.mjs does), keeps an event
// loop histogram made as server.js makes /health's, times every snapshot
// write (a PATCH of world_boss_events carrying a snapshot, from the request
// to its answer read), looks at its memory every 250 ms and keeps the
// largest RSS it saw (with the heap beside it), and answers this file over
// the IPC channel with the lag, the CPU used, the memory and the writes.
// It also counts every close the server starts, by code: a ws close() of an
// open socket that has not sent its own close frame first, and a
// terminate() of an open one (the heartbeat's). 'reset' empties the
// histogram and the writes; 'mark' forgets the largest RSS and the closes.
// Every answer carries V8's heap_size_limit (check 10). 'mem' is answered on
// its own: two forced collections (the server runs with --expose-gc), then
// process.memoryUsage(), with the reading before them and the RSS
// high-water mark before and after, so the run can show the collections
// raised no peak (the arena memory, ruling C10-N40 (4)).
const PROBE = 'data:text/javascript,' + encodeURIComponent(`
import net from 'node:net';
import v8 from 'node:v8';
import { createRequire } from 'node:module';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
const WS = createRequire(process.cwd() + '/server.js')('ws');
let closes = {};
const wsClose = WS.prototype.close, wsTerminate = WS.prototype.terminate;
WS.prototype.close = function (code, data) {
  if (this._isServer && this.readyState === 1 && !this._closeFrameReceived) { const k = code === undefined ? 'none' : String(code); closes[k] = (closes[k] || 0) + 1; }
  return wsClose.call(this, code, data);
};
WS.prototype.terminate = function () {
  if (this._isServer && this.readyState === 1) closes.terminate = (closes.terminate || 0) + 1;
  return wsTerminate.call(this);
};
const L = net.Server.prototype.listen;
net.Server.prototype.listen = function (...a) {
  if ((typeof a[0] === 'number' || /^\\d+$/.test(String(a[0]))) && typeof a[1] !== 'string') a.splice(1, 0, '127.0.0.1');
  else if (a[0] && typeof a[0] === 'object' && !a[0].host && !a[0].path) a[0] = { ...a[0], host: '127.0.0.1' };
  return L.apply(this, a);
};
const lag = monitorEventLoopDelay({ resolution: 20 });
lag.enable();
let writes = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async function (url, opts) {
  const snap = !!opts && opts.method === 'PATCH' && typeof opts.body === 'string' && String(url).includes('/world_boss_events?') && opts.body.includes('"snapshot":{');
  if (!snap) return realFetch(url, opts);
  const t0 = performance.now();
  const res = await realFetch(url, opts);
  const text = await res.text();
  writes.push(performance.now() - t0);
  return new Response(text === '' ? null : text, { status: res.status, statusText: res.statusText, headers: res.headers });
};
let peak = null;
const look = () => { const u = process.memoryUsage(); if (!peak || u.rss > peak.rss) peak = { rss: u.rss, heapUsed: u.heapUsed, heapTotal: u.heapTotal, external: u.external, arrayBuffers: u.arrayBuffers }; };
setInterval(look, 250).unref();
const mem = () => { const u = process.memoryUsage(); return { rss: u.rss, heapUsed: u.heapUsed, heapTotal: u.heapTotal, external: u.external, arrayBuffers: u.arrayBuffers }; };
process.on('message', (m) => {
  if (!m || typeof m !== 'object' || typeof process.send !== 'function') return;
  if (m.q === 'mem') {
    const before = mem(), maxBeforeKB = process.resourceUsage().maxRSS;
    const t0 = performance.now();
    if (typeof global.gc === 'function') { global.gc(); global.gc(); }
    const gcMs = performance.now() - t0;
    process.send({ id: m.id, gc: typeof global.gc === 'function' ? { before, after: mem(), gcMs, maxBeforeKB, maxAfterKB: process.resourceUsage().maxRSS } : null, heapLimit: v8.getHeapStatistics().heap_size_limit });
    return;
  }
  if (m.q === 'reset') { lag.reset(); writes = []; }
  if (m.q === 'mark') { peak = null; closes = {}; }
  look();
  const ms = (q) => (lag.count > 0 ? lag.percentile(q) / 1e6 : null);
  const u = process.memoryUsage();
  process.send({
    id: m.id, lag: { p50: ms(50), p99: ms(99), max: lag.count > 0 ? lag.max / 1e6 : null, count: lag.count },
    cpu: process.cpuUsage(), mem: { rss: u.rss, heapUsed: u.heapUsed, heapTotal: u.heapTotal, external: u.external, arrayBuffers: u.arrayBuffers },
    peak, maxRSSKB: process.resourceUsage().maxRSS, closes, heapLimit: v8.getHeapStatistics().heap_size_limit,
    writes: m.q === 'read' ? writes.slice() : [],
  });
});
`);

// port: the stretches' (PORT's, else a free one); null is always a free one
// (the guard cases run two servers at once).
async function startServer({ dbUrl, spawnAt, memMiB, port: fixed = FIXED_PORT }) {
  const port = fixed !== null ? fixed : await freePort();
  const base = { ...process.env };
  // The World Boss's switches, the database, every push service and the
  // room engine's knobs are this file's to set: none is inherited, so no key
  // in the shell reaches a service from here.
  for (const k of Object.keys(base)) {
    if (/^(WORLD_BOSS|WB_|SUPABASE_|APNS_|APPLE_TEAM_ID$|FIREBASE_|FCM_|VAPID_|PUSH_EXTRA_HOSTS$|MAX_ROOMS$|MAX_HELD_ROOMS$|PORT$|BOT_FIRE_MS$|PICK_MS$|RESUME_GRACE_MS$|MSG_RATE$|MSG_BURST$)/.test(k)) delete base[k];
  }
  const env = {
    ...base, PORT: String(port), WORLD_BOSS: 'on', WB_DEV_IDS: DEV_ID, WB_TEST_SPAWN_AT: String(spawnAt),
    SUPABASE_URL: dbUrl, SUPABASE_PUBLISHABLE_KEY: 'pk_test', SUPABASE_SECRET_KEY: 'sk_test',
  };
  if (memMiB !== null) env.WB_TEST_ARENA_MEM_MIB = String(memMiB);
  // As render.yaml starts it (PIN.flag), with gc() for the probe's 'mem'.
  const child = spawn(process.execPath, [PIN.flag, '--expose-gc', '--import', PROBE, 'server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  children.add(child);
  let log = '';
  const keep = (d) => { log += d; if (log.length > 400000) log = log.slice(-200000); };
  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  const exited = new Promise((r) => child.once('exit', (code, signal) => { children.delete(child); r({ code, signal }); }));
  let seq = 0;
  const waiting = new Map();
  child.on('message', (m) => { const w = m && waiting.get(m.id); if (w) { waiting.delete(m.id); w(m); } });
  const probe = (q) => new Promise((res) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); res(null); }, 10000);
    waiting.set(id, (m) => { clearTimeout(timer); res(m); });
    try { child.send({ id, q }); } catch { clearTimeout(timer); waiting.delete(id); res(null); }
  });
  const health = async () => {
    try { return await (await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) })).json(); } catch { return null; }
  };
  const up = await until(async () => { const h = await health(); return h && h.worldBoss ? h : null; }, 30000, 150);
  if (!up) { try { child.kill('SIGKILL'); } catch {} throw new Error(`server.js never answered /health with the World Boss: ${log.slice(-800)}`); }
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      const done = await Promise.race([exited, sleep(10000).then(() => null)]);
      if (!done) { try { child.kill('SIGKILL'); } catch {} await exited; }
    }
  };
  return { port, child, health, probe, stop, log: () => log };
}

// ---- Bot rooms ------------------------------------------------------------------------------
// One vs-CPU match a socket (test/load.mjs's room: the cheapest real room).
// The socket never fires, so once the CPU has had its turn the room holds
// still, and what it costs is mostly its memory, which is what the cap is
// sized by (5.12).
function botRoom(port, i) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } };
    const timer = setTimeout(() => done({ ok: false, why: 'timeout', ws }), 15000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'ai', name: `Load${i}`, skin: 'desert', difficulty: 'easy', loadout: ['mortar', 'cluster', 'napalm', 'airstrike', 'gas'] })));
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.type === 'state' || m.type === 'start' || m.type === 'match') done({ ok: true, ws });
      else if (m.type === 'joinError') done({ ok: false, why: m.reason || 'refused', ws });
    });
    ws.on('error', () => done({ ok: false, why: 'error', ws }));
  });
}
// Ten at a time with a pause between: players start matches one by one, and
// fifty made at once leave a heap of start-up garbage that a machine with
// this much RAM is slow to collect, which would be the harness's peak and
// not the server's.
async function fillRooms(port, n) {
  const socks = [];
  let refused = 0;
  for (let b = 0; b < n; b += 10) {
    const got = await Promise.all(Array.from({ length: Math.min(10, n - b) }, (_, k) => botRoom(port, b + k)));
    for (const g of got) { if (g.ok) socks.push(g.ws); else { refused++; try { g.ws.close(); } catch {} } }
    await sleep(250);
  }
  return { socks, refused };
}
// The cap an event with this many arenas sets: index.js's own rule for the
// rooms an arena costs (roomsPerArena, imported, never copied), and the room
// engine's floor and ceiling (room-engine.js roomCapNow).
const capFor = (arenas, arenaMemMiB, roomMemMiB) => {
  const off = arenas * roomsPerArena({ arenaMemMiB, roomMemMiB });
  return off > 0 ? Math.min(MAX_ROOMS, Math.max(ROOM_FLOOR, MAX_ROOMS - off)) : MAX_ROOMS;
};

// ---- The World Boss clients ---------------------------------------------------------------------
// Each from its own internet address (CF-Connecting-IP, the header the
// server keys addresses by: 5.6 lets six seats come from one), with a name
// of its own (a guest's reservation, which is who it is in the fight).
// Everything a client does is driven by one loop (drive()) rather than a
// timer each, and nothing it is sent is kept but the numbers below.
const arenas = new Map();     // `${ev}:${arena}` -> { key, arenaId, bossId, script, endsAt, at, pose, poseAt, ended }
let rng = makeRng(25);
function arenaOf(snap) {
  const key = `${snap.ev}:${snap.arena}`;
  let A = arenas.get(key);
  if (!A) {
    let script = null;
    try { script = createScript({ bossId: snap.bossId, seed: snap.boss.script.seed, openAt: snap.boss.script.openAt }, structuredClone(snap.boss.script)); } catch {}
    A = { key, ev: snap.ev, idx: snap.arena, arenaId: snap.arenaId, bossId: snap.bossId, script, endsAt: snap.clock && snap.clock.endsAt, hp0: snap.boss.hp, max0: snap.boss.max, pose: null, poseAt: 0, ended: null, minHp: snap.boss.hp, lastHp: snap.boss.hp, lastMax: snap.boss.max };
    arenas.set(key, A);
  }
  return A;
}
// The boss's body point now, from the records its first snap carried
// (boss-script.js poseAt, as the client draws it), looked up at most every
// 250 ms an arena. Records sent after the snap are not applied, so after a
// move the aim drifts as a player's would until they see it: good enough to
// hit and to miss.
function bossPoint(A, t) {
  if (!A.script) return null;
  if (!A.pose || t - A.poseAt > 250) {
    try { const p = poseAt(A.script, t); A.pose = { x: WB_FX + p.x01 * WB_FW, y: p.y01 * WB_H }; A.poseAt = t; } catch { return A.pose; }
  }
  return A.pose;
}

function client(P, i, kind) {
  const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
  const c = {
    P, i, kind, ip, ws: null, state: 'new', name: null, h: null, lane: null, side: null, x: null, arena: null,
    alive: true, ammo: {}, nextFire: 0, nextAim: 0, driveUntil: 0, nextDrive: 0, driving: 0,
    paused: false, keepAlive: null, closed: null, byUs: false, left: null, notices: [], joins: 0, seatedAt: null,
    bytes: 0, ticks: 0, tickLagMax: 0, late: 0, shots: 0, crowd: 0,
    waiters: [],
  };
  c.send = (o) => { if (c.ws && c.ws.readyState === 1) c.ws.send(JSON.stringify(o)); };
  c.wait = (pred, ms) => new Promise((res) => {
    const w = { pred, res, timer: setTimeout(() => { c.waiters = c.waiters.filter((x) => x !== w); res(null); }, ms) };
    c.waiters.push(w);
  });
  return c;
}
function onFrame(c, f) {
  for (const w of c.waiters.slice()) {
    if (w.pred(f)) { clearTimeout(w.timer); c.waiters = c.waiters.filter((x) => x !== w); w.res(f); }
  }
  if (f.type !== 'wb') return;
  const P = c.P;
  switch (f.op) {
    case 'snap': {
      const A = arenaOf(f);
      c.arena = A.key; c.h = f.you.h; c.lane = f.you.lane; c.side = f.you.side;
      c.alive = !!f.me.alive; c.ammo = { ...f.me.ammo };
      const me = f.players.find((p) => p[0] === c.h);
      c.x = me ? me[5] : null;
      c.crowd = f.players.length;
      if (c.seatedAt === null) c.seatedAt = Date.now();
      c.state = 'seated';
      break;
    }
    case 'tick': {
      const now = Date.now();
      if (P.window && !P.windowEnd && c.kind !== 'slow') {
        const lag = now - f.t;
        c.ticks++;
        if (lag > c.tickLagMax) c.tickLagMax = lag;
        if (lag > HP_WITHIN_MS) c.late++;
      }
      if (Array.isArray(f.m)) for (const m of f.m) if (m[0] === c.h) c.x = m[1];
      const A = arenas.get(c.arena);
      if (A) { A.lastHp = f.hp; if (f.hp < A.minHp) A.minHp = f.hp; }
      break;
    }
    case 'impact': { const A = arenas.get(c.arena); if (A && Number.isFinite(f.hp)) { A.lastHp = f.hp; A.lastMax = f.max; if (f.hp < A.minHp) A.minHp = f.hp; } break; }
    case 'shot': if (f.h === c.h) c.shots++; break;
    case 'you': if (f.ammo) c.ammo = { ...f.ammo }; break;
    case 'hit': if (Array.isArray(f.hits)) for (const x of f.hits) if (x[0] === c.h && x[3]) c.alive = false; break;
    case 'respawn': if (f.h === c.h) { c.alive = true; if (Number.isFinite(f.x)) c.x = f.x; if (Number.isFinite(f.lane)) c.lane = f.lane; } break;
    case 'join': c.crowd++; break;
    case 'end': { const A = arenas.get(c.arena); if (A && !A.ended) A.ended = { kind: f.kind, at: f.at, seen: Date.now() }; c.state = 'ended'; break; }
    case 'left':
      if (f.h === c.h && f.why) {
        const A = arenas.get(c.arena);
        // Out of its arena while the arena still fights: the server let it go.
        if (!(A && A.ended) && !c.byUs) c.left = c.left || { why: f.why, at: Date.now() };
        c.state = 'out';
      } else if (f.h !== c.h) c.crowd--;
      break;
    case 'busy': case 'full': case 'noid': case 'idle': case 'moved': case 'resumeIn':
      if (c.notices.length < 8) c.notices.push(f.why ? `${f.op}:${f.why}` : f.op);
      break;
    default: break;
  }
}
function connect(c, port, { token = null } = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { 'CF-Connecting-IP': c.ip } });
    c.ws = ws;
    ws.on('message', (data) => {
      const len = data.length;
      let f;
      try { f = JSON.parse(data); } catch { f = null; }
      if (c.P.window && !c.P.windowEnd && c.kind !== 'slow') {
        const n = len + (len < 126 ? 2 : len < 65536 ? 4 : 10);
        c.bytes += n;
        const op = f && (f.type === 'wb' ? f.op : f.type) || '?';
        c.P.byOp.set(op, (c.P.byOp.get(op) || 0) + n);
      }
      if (f) onFrame(c, f);
    });
    ws.on('close', (code, reason) => { if (!c.closed) c.closed = { code, why: String(reason || ''), at: Date.now(), byUs: c.byUs }; if (c.keepAlive) { clearInterval(c.keepAlive); c.keepAlive = null; } });
    ws.on('error', () => {});
    ws.once('open', () => {
      c.send(token ? { type: 'hello', caps: ['wb1'], token } : { type: 'hello', caps: ['wb1'] });
      resolve(true);
    });
    ws.once('unexpected-response', () => resolve(false));
  });
}
async function named(c, name) {
  c.send({ type: 'name', name });
  const r = await c.wait((f) => f.type === 'name', 15000);
  if (!r || r.ok !== true) return false;
  c.name = name;
  return true;
}
async function join(c) {
  c.joins++;
  c.state = 'joining';
  c.send({ type: 'wb', op: 'join', rack: RACK, skin: 'olive' });
  const r = await c.wait((f) => f.type === 'wb' && ['snap', 'busy', 'full', 'noid'].includes(f.op), 15000);
  return r && r.op === 'snap' ? r : null;
}
// The play of every seated client, every 100 ms: fire on its reload (a
// special one shot in five while it has one), move its aim between shots,
// and drive a little now and then. A dead tank waits for its respawn.
function play(list, t) {
  for (const c of list) {
    if (c.state !== 'seated' || !c.ws || c.ws.readyState !== 1) continue;
    const A = arenas.get(c.arena);
    if (!A || A.ended) continue;
    if (c.driving && t >= c.driveUntil) { c.send({ type: 'wb', op: 'drive', d: 0 }); c.driving = 0; }
    if (!c.alive) continue;
    if (t >= c.nextFire) {
      const p = bossPoint(A, t);
      if (p && Number.isFinite(c.x)) {
        const from = { x: c.x, y: groundY01(A.arenaId, x01Of(c.x)) * WB_H };
        const f = p.x >= c.x ? 1 : -1;
        const specials = RACK.filter((w) => c.ammo[w] > 0);
        let w = specials.length && rng.next() < SPECIAL_ODDS ? specials[Math.floor(rng.next() * specials.length)] : 'cannon';
        let sol = solveAim({ from, to: p, facing: f, gravityMul: gravityMul(A.arenaId), weapon: w });
        if (!sol && w !== 'cannon') { w = 'cannon'; sol = solveAim({ from, to: p, facing: f, gravityMul: gravityMul(A.arenaId), weapon: w }); }
        if (sol) {
          const j = jitter(sol, aimErrorDeg(c.i), rng);
          c.send({ type: 'wb', op: 'aim', a: j.a });
          c.send({ type: 'wb', op: 'fire', w, a: j.a, p: j.p, f });
        }
      }
      // The next shot on the reload, a little late as a thumb is.
      c.nextFire = t + COOLDOWN_MS + 20 + Math.floor(rng.next() * 150);
      c.nextAim = t + 2000 + Math.floor(rng.next() * 1000);
    } else if (t >= c.nextAim) {
      c.send({ type: 'wb', op: 'aim', a: 300 + Math.floor(rng.next() * 400) });
      c.nextAim = c.nextFire + 1000;
    }
    if (!c.driving && t >= c.nextDrive && t < c.nextFire - 1200) {
      c.driving = rng.next() < 0.5 ? -1 : 1;
      c.send({ type: 'wb', op: 'drive', d: c.driving });
      c.driveUntil = t + 300 + Math.floor(rng.next() * 500);
      c.nextDrive = t + 8000 + Math.floor(rng.next() * 6000);
    }
  }
}

// ---- One stretch ---------------------------------------------------------------------------------
// name, the clients (players, slow), the arenas it opens, the window's
// length; baseline: a minute before the spawn with the bot rooms, the
// stretch's clients connected and named (in no arena yet) and /health read
// every second, for the CPU baseline; dev: the developer's test arena and
// its crowd; mem: the room memory, read through the probe's 'mem' on the
// empty server and with the bot rooms open, and the arena memory, read
// before the spawn and after the window.
// Every server's V8 heap limit, as the probe read it, for check 10.
const heapSeen = [];
async function stretch({ name, players, slow = 0, arenasOpen, windowMs, memMiB, roomMemMiB = null, baseline = false, dev = false, untilFirstEnd = false, mem = false }) {
  const S = { name, ok: true, notes: [], window: false, windowEnd: false, byOp: new Map() };
  const fail = (msg) => { S.ok = false; S.notes.push(msg); say(`  setup FAIL — ${name}: ${msg}`); };
  say(`-- stretch ${name}: ${players} clients${slow ? ` (${slow} reading slowly)` : ''}${dev ? `, a test arena with ${CROWD} CPU tanks` : ''}, ${Math.round(windowMs / 1000)} s; ${batt() || 'no pmset'}`);
  arenas.clear();
  const db = await startDb({ level: LEVEL });
  const lead = (baseline ? LEN.baseline + 50000 : 60000) + (players > 100 ? 20000 : 0);
  const spawnAt = Date.now() + lead;
  let srv;
  try { srv = await startServer({ dbUrl: db.url, spawnAt, memMiB }); } catch (e) { await db.close(); throw e; }
  S.port = srv.port;
  // The heap this server runs on (check 10): nothing is measured on any
  // other, so a limit that does not reflect the flag ends the run here.
  {
    const r = await srv.probe('look');
    const lim = r && Number.isFinite(r.heapLimit) ? r.heapLimit : null;
    heapSeen.push({ name, limit: lim });
    if (!heapReflects(lim)) {
      await srv.stop();
      await db.close();
      throw new Error(`${name}: the server's heap limit ${lim === null ? 'was not read' : `is ${r1(lim / 1048576)} MB`}, which does not reflect ${PIN.flag} (this Node gives that flag ${REF_LIMIT === null ? 'no reading' : `${r1(REF_LIMIT / 1048576)} MB`})`);
    }
  }
  const all = [];
  let rooms = { socks: [] };
  const samples = [];
  let sampler = null, player = null;
  try {
    // The schedule's first look at the database fills nextSpawnAt a moment
    // after /health first answers.
    const h0 = await until(async () => { const h = await srv.health(); return h && h.worldBoss && h.worldBoss.nextSpawnAt ? h : null; }, 15000, 150);
    if (!h0 || h0.worldBoss.state !== 'scheduled' || Date.parse(h0.worldBoss.nextSpawnAt) !== spawnAt) {
      fail(`the spawn is not WB_TEST_SPAWN_AT: ${JSON.stringify(h0 && h0.worldBoss)}`);
    }
    await until(async () => { const h = await srv.health(); return h && h.nameReservations === 'on'; }, 30000, 250);
    // The room memory's first reading (ruling C10-N41 (3)): the empty
    // server, before the first bot room. /health's rooms says it is empty.
    if (mem) {
      const h = await srv.health();
      S.roomsEmpty = h && Number.isInteger(h.rooms) ? h.rooms : null;
      S.roomEmptyAsk = Date.now();
      S.roomEmpty = await srv.probe('mem');
      S.roomEmptyAt = Date.now();
      if (!S.roomEmpty || !S.roomEmpty.gc) fail('the probe did not collect and read the memory of the empty server');
    }
    // The bot rooms, to the cap the event will set.
    const cap = capFor(arenasOpen, memMiB, roomMemMiB);
    rooms = await fillRooms(srv.port, cap);
    if (rooms.socks.length !== cap) fail(`${rooms.socks.length} of ${cap} bot rooms were made (${rooms.refused} refused)`);
    S.cap = cap;
    S.rooms = rooms.socks.length;
    // Its second: every bot room open (/health's rooms, which must be the
    // rooms made), before the first client connects. Three seconds first, so
    // the last rooms made have had their computer's first turn, as every
    // other room has.
    if (mem) {
      await sleep(3000);
      const h = await srv.health();
      S.roomsOpen = h && Number.isInteger(h.rooms) ? h.rooms : null;
      S.roomFullAsk = Date.now();
      S.roomFull = await srv.probe('mem');
      S.roomFullAt = Date.now();
      if (!S.roomFull || !S.roomFull.gc) fail('the probe did not collect and read the memory with the bot rooms open');
    }
    // The clients, connected and named before the spawn.
    for (let i = 0; i < players; i++) all.push(client(S, i + 1, i % SLOW_SHARE === SLOW_SHARE - 1 && slow ? 'slow' : 'player'));
    for (let b = 0; b < all.length; b += 50) {
      const part = all.slice(b, b + 50);
      const opened = await Promise.all(part.map((c) => connect(c, srv.port)));
      if (opened.some((o) => !o)) fail('a client could not connect');
      const ok = await Promise.all(part.map((c) => named(c, `Load ${String(c.i).padStart(3, '0')}`)));
      if (ok.some((o) => !o)) fail(`${ok.filter((o) => !o).length} name claims were refused`);
    }
    let devC = null;
    if (dev) {
      devC = client(S, 9000, 'dev');
      if (!await connect(devC, srv.port, { token: DEV_TOKEN })) fail('the developer could not connect');
      await devC.wait((f) => f.type === 'wb' && f.op === 'state' && f.dev, 15000);
      all.push(devC);
    }
    await sleep(3000);
    // The arena memory's first reading: the bot rooms and every client are
    // ready, the spawn has not come, and nothing a check reads has started
    // (/health is not yet read, and 'mark' below opens the RSS and close
    // counts), so the two collections fall outside every window.
    if (mem) {
      S.memBaseAsk = Date.now();
      S.memBase = await srv.probe('mem');
      S.memBaseAt = Date.now();
      if (!S.memBase || !S.memBase.gc) fail('the probe did not collect and read the memory before the spawn');
    }
    // /health every second from here: the outbound buffers, the detaches,
    // the memory. Before the spawn its RSS readings are the memory of the
    // bot rooms and the clients connected. No reading is kept once sampling
    // stops (an answer still on its way then is dropped).
    let phase = 'pre';
    let sampling = true;
    const sampleNow = async () => {
      const h = await srv.health();
      if (sampling && h && h.worldBoss) samples.push({ at: Date.now(), phase, outboundMB: h.worldBoss.outboundMB, detached: h.worldBoss.socketsDetached, skipped: h.worldBoss.framesSkipped, rssMB: h.rssMB, heapMB: h.heapMB, lagP99Ms: h.lagP99Ms, offset: h.worldBoss.roomCapOffset, window: S.window && !S.windowEnd });
    };
    sampler = setInterval(sampleNow, 1000);
    // The baseline: a minute of the bot rooms, the clients connected and
    // named above (in no arena: none opens before the spawn) and the
    // sampler's /health every second. The window has all three too, so its
    // rate less this one is the fight's (check 7).
    if (baseline) {
      const b0 = await srv.probe('read');
      await sleep(LEN.baseline);
      const b1 = await srv.probe('read');
      if (!b0 || !b1) fail('the probe did not answer for the baseline');
      else S.baselineUsPerS = ((b1.cpu.user + b1.cpu.system) - (b0.cpu.user + b0.cpu.system)) / (LEN.baseline / 1000);
      if (Date.now() > spawnAt) fail('the baseline minute ran into the spawn');
    }
    // From here the probe keeps the largest RSS.
    await srv.probe('mark');
    if (Date.now() > spawnAt) fail('the bot rooms and the clients were not ready before the spawn');
    const live = await until(async () => { const h = await srv.health(); return h && h.worldBoss && h.worldBoss.state === 'live' ? h : null; }, Math.max(0, spawnAt - Date.now()) + 30000, 250);
    if (!live) throw new Error(`the event never went live: ${srv.log().slice(-600)}`);
    phase = 'live';
    const pre = samples.filter((x) => x.phase === 'pre');
    if (pre.length < 10) fail(`only ${pre.length} memory readings before the spawn`);
    S.rssBefore = quantile(pre.map((x) => x.rssMB), 0.5);
    S.heapBefore = quantile(pre.map((x) => x.heapMB), 0.5);
    player = setInterval(() => { try { play(all, Date.now()); } catch (e) { S.notes.push(`play: ${e.message}`); } }, 100);
    // The joins, spread over a few seconds as players arrive.
    const joiners = all.filter((c) => c.kind !== 'dev');
    const snaps = [];
    for (let b = 0; b < joiners.length; b += 10) {
      const got = await Promise.all(joiners.slice(b, b + 10).map((c) => join(c)));
      snaps.push(...got);
      await sleep(250);
    }
    const seated = joiners.filter((c) => c.state === 'seated');
    if (seated.length !== joiners.length) fail(`${seated.length} of ${joiners.length} clients were seated (${[...new Set(joiners.filter((c) => c.state !== 'seated').flatMap((c) => c.notices))].join(', ') || 'no answer'})`);
    const byArena = new Map();
    for (const c of seated) { const A = arenas.get(c.arena); const k = A ? A.idx : '?'; byArena.set(k, (byArena.get(k) || 0) + 1); }
    S.byArena = Object.fromEntries([...byArena.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
    // The developer's test arena, then its crowd.
    if (devC) {
      devC.send({ type: 'wb', op: 'dev', cmd: 'testBoss', lv: LEVEL, mega: false });
      const r = await devC.wait((f) => f.type === 'wb' && f.op === 'dev' && f.cmd === 'testBoss', 10000);
      const snap = r && r.ok ? await devC.wait((f) => f.type === 'wb' && f.op === 'snap', 10000) || (devC.state === 'seated' ? true : null) : null;
      if (!r || !r.ok || !snap) fail(`the test boss did not start: ${JSON.stringify(r)}`);
      devC.send({ type: 'wb', op: 'dev', cmd: 'testCrowd', n: CROWD });
      const r2 = await devC.wait((f) => f.type === 'wb' && f.op === 'dev' && f.cmd === 'testCrowd', 10000);
      if (!r2 || !r2.ok) fail(`the test crowd did not start: ${JSON.stringify(r2)}`);
    }
    // Stretch C's slow readers stop reading now: the server's buffers for
    // them fill, ticks and pops wait past 32 and 96 KB, and past 256 KB the
    // server lets them go (4031). A socket that reads nothing also answers
    // no ping, and server.js's heartbeat ends a socket that has not answered
    // one in 30 s, long before its buffers could pass 256 KB (this machine's
    // loopback holds about 800 KB in the kernel before ws's bufferedAmount
    // grows at all). So each
    // slow reader sends a pong of its own every 10 s (RFC 6455 lets either
    // side send one unasked; ws counts it as the answer): it is alive and
    // reading nothing, which is the reader 5.12's 256 KB is for, and the
    // heartbeat's own part, a socket that is gone, is not what this tests.
    for (const c of all) {
      if (c.kind !== 'slow' || !c.ws) continue;
      c.ws.pause();
      c.paused = true;
      c.keepAlive = setInterval(() => { try { if (c.ws.readyState === 1) c.ws.pong(); } catch {} }, 10000);
    }
    // One more room must be refused: the cap the event set is full.
    await sleep(2000);
    const extra = await botRoom(srv.port, 99999);
    try { extra.ws.close(); } catch {}
    S.extraRefused = !extra.ok;
    if (extra.ok) fail('one more bot room was let in: the room cap is not full');
    if (dev) {
      devC.send({ type: 'wb', op: 'dev', cmd: 'status' });
      const st = await devC.wait((f) => f.type === 'wb' && f.op === 'dev' && f.cmd === 'status', 10000);
      S.status = st && st.data ? { roomCap: st.data.roomCap, roomCapOffset: st.data.roomCapOffset, arenas: st.data.arenas, testArenas: st.data.testArenas, players: st.data.players } : null;
      if (!S.status || S.status.roomCap !== S.cap) fail(`the server's room cap is ${S.status && S.status.roomCap}, not ${S.cap}`);
    }

    // ---- The window.
    await sleep(2000);
    const p0 = await srv.probe('reset');
    S.window = true;
    S.windowAt = Date.now();
    ownLag.reset();
    for (const c of all) { c.bytes = 0; c.ticks = 0; c.tickLagMax = 0; c.late = 0; c.shots = 0; }
    const rejoined = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < windowMs) {
      // Stretch C looks four times a second, so the arena memory is read
      // soon after its first arena ends, while every arena is still open.
      await sleep(untilFirstEnd ? 250 : 1000);
      // Stretch C's arenas are the event's six and its test arena: none can
      // open after one ends, so the window closes at the first end, while
      // every arena still fights.
      if (untilFirstEnd && [...arenas.values()].some((A) => A.ended)) { S.closedAtEnd = true; break; }
      // A client whose boss went down early sits again (a fresh arena, while
      // the event may still open one), as a player who wants to keep playing
      // does. The developer's crowd stays in its arena.
      for (const c of all) {
        if (c.kind === 'player' && c.state === 'ended' && !rejoined.has(c)) {
          rejoined.add(c);
          setTimeout(() => { if (S.window && !S.windowEnd) join(c).then(() => rejoined.delete(c)); }, 3000);
        }
      }
    }
    const p1 = await srv.probe('read');
    S.windowEnd = true;
    S.windowMs = Date.now() - S.windowAt;
    S.ownLag = { p99: ownLag.percentile(99) / 1e6, max: ownLag.max / 1e6 };
    clearInterval(player); player = null;
    // The last /health reading, with the window closed; then no more.
    clearInterval(sampler); sampler = null;
    await sampleNow();
    sampling = false;
    S.samplesEndAt = Date.now();
    // The arena memory's second reading: every check's window is read by
    // now (the probe's lag, CPU, writes, closes and RSS high-water mark in
    // p1; the clients' bytes and ticks stopped counting at windowEnd; the
    // last /health reading above), so the two collections fall outside them
    // all. Every arena must still be open: one that ended closes
    // REPLAY_MS + FINALE_MS (a defeat) or ESCAPE_MS (an escape) after its
    // end, never sooner, so an answer back before that proves the reading
    // came while it was open.
    if (mem) {
      S.memPeakAsk = Date.now();
      S.memPeak = await srv.probe('mem');
      S.memPeakAt = Date.now();
      const first = [...arenas.values()][0];
      S.memOpen = [...arenas.values()].map((A) => {
        const shut = A.ended ? Math.min(A.ended.at, A.ended.seen) + (A.ended.kind === 'defeat' ? REPLAY_MS + FINALE_MS : ESCAPE_MS) : Infinity;
        return { idx: A.idx, test: A.ev !== first.ev, ended: A.ended ? A.ended.kind : null, open: S.memPeakAt < shut, msToClose: Number.isFinite(shut) ? shut - S.memPeakAt : null };
      });
      if (!S.memPeak || !S.memPeak.gc) fail('the probe did not collect and read the memory after the window');
    }
    if (!p0 || !p1) fail('the probe did not answer for the window');
    else {
      S.lag = p1.lag;
      S.cpuUsPerS = ((p1.cpu.user + p1.cpu.system) - (p0.cpu.user + p0.cpu.system)) / (S.windowMs / 1000);
      S.maxRSSMB = p1.maxRSSKB / 1024;
      S.peak = p1.peak;
      S.serverCloses = p1.closes;
      S.peakRssMB = p1.peak ? p1.peak.rss / 1048576 : null;
      S.writes = p1.writes;
      S.windowReadAt = S.windowAt + S.windowMs;
    }
    const inWin = samples.filter((s) => s.window);
    S.samples = inWin.length;
    S.maxOutboundMB = Math.max(0, ...samples.map((s) => s.outboundMB));
    S.detached = Math.max(0, ...samples.map((s) => s.detached));
    S.skipped = Math.max(0, ...samples.map((s) => s.skipped));
    S.maxHealthLag = Math.max(0, ...inWin.map((s) => s.lagP99Ms || 0));
    S.offsets = [...new Set(inWin.map((s) => s.offset))];
    // The clients.
    const normal = all.filter((c) => c.kind !== 'slow');
    // A slow reader reads nothing, so it never reads the server's close frame
    // either: ws ends the socket 30 s after its close() (closeTimeout), and
    // the client sees 1006. The code the server closed with is the probe's.
    const slowSeen = all.filter((c) => c.kind === 'slow' && c.closed && !c.closed.byUs);
    S.slowClosed = slowSeen.length;
    S.slowCodes = {};
    for (const c of slowSeen) S.slowCodes[c.closed.code] = (S.slowCodes[c.closed.code] || 0) + 1;
    S.slowCount = all.filter((c) => c.kind === 'slow').length;
    S.badCloses = normal.filter((c) => c.closed && !c.closed.byUs).map((c) => `client ${c.i} closed ${c.closed.code} ${c.closed.why}`);
    S.badLefts = normal.filter((c) => c.left).map((c) => `client ${c.i} left (${c.left.why})`);
    S.lateClients = normal.filter((c) => c.late > 0).map((c) => `client ${c.i}: ${c.late} ticks late, worst ${c.tickLagMax} ms`);
    S.tickLagMax = Math.max(0, ...normal.map((c) => c.tickLagMax));
    S.tickless = normal.filter((c) => c.seatedAt !== null && c.ticks === 0 && !(arenas.get(c.arena) || {}).ended).length;
    const rates = normal.filter((c) => c.seatedAt !== null).map((c) => c.bytes / 1024 / (S.windowMs / 1000));
    S.egressKBps = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
    S.egressMaxKBps = rates.length ? Math.max(...rates) : null;
    S.shots = all.reduce((a, c) => a + c.shots, 0);
    S.arenaEnds = [...arenas.values()].map((A) => `${A.idx}${A.ev !== [...arenas.values()][0].ev ? ' (test)' : ''}: ${A.ended ? `${A.ended.kind}` : 'fighting'}, hp ${A.lastHp}/${A.lastMax}`);
    S.devCrowd = devC ? devC.crowd : null;
    // Every arena as its first snap showed it: its clock's end and whether
    // its boss was fresh (full health) when the first client sat down.
    S.arenaInfo = [...arenas.values()].map((A) => ({ ev: A.ev, idx: A.idx, endsAt: A.endsAt, fresh: A.hp0 === A.max0 }));
    // Each arena's memory: the window's median RSS less the median before
    // the spawn (the bot rooms and the clients connected), over the arenas
    // open, the test arena included. Medians, because V8 on a machine with
    // this much RAM collects when it likes, and a single reading (a peak, or
    // one just after a collection) swings by tens of MB either way; beside
    // it the share of the peak, which gates nothing.
    const nA = arenasOpen + (dev ? 1 : 0);
    S.rssWindow = quantile(inWin.map((x) => x.rssMB), 0.5);
    S.heapWindow = quantile(inWin.map((x) => x.heapMB), 0.5);
    S.heapPerArena = Number.isFinite(S.heapBefore) && Number.isFinite(S.heapWindow) ? (S.heapWindow - S.heapBefore) / nA : null;
    S.memPerArena = Number.isFinite(S.rssBefore) && Number.isFinite(S.rssWindow) ? (S.rssWindow - S.rssBefore) / nA : null;
    S.memPerArenaPeak = Number.isFinite(S.rssBefore) && Number.isFinite(S.peakRssMB) ? (S.peakRssMB - S.rssBefore) / nA : null;
    // The arena memory of ruling C10-N40 (4): live memory after collection.
    S.nA = nA;
    S.memLivePerArena = S.memBase && S.memBase.gc && S.memPeak && S.memPeak.gc ? (liveMem(S.memPeak.gc.after) - liveMem(S.memBase.gc.after)) / 1048576 / nA : null;
    // And a room's (C10-N41 (3)), in the same unit, over the rooms open.
    S.roomMemLive = S.roomEmpty && S.roomEmpty.gc && S.roomFull && S.roomFull.gc && S.roomsOpen > 0
      ? (liveMem(S.roomFull.gc.after) - liveMem(S.roomEmpty.gc.after)) / 1048576 / S.roomsOpen : null;
    S.byOpKBps = [...S.byOp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([op, n]) => `${op} ${r2(n / 1024 / (S.windowMs / 1000) / Math.max(1, rates.length))}`);
  } finally {
    if (player) clearInterval(player);
    if (sampler) clearInterval(sampler);
    for (const c of all) { c.byUs = true; try { if (c.paused) c.ws.resume(); c.ws.close(); } catch {} }
    for (const ws of rooms.socks) { try { ws.close(); } catch {} }
    await sleep(500);
    await srv.stop();
    await db.close();
  }
  return S;
}

// ---- The re-test bench, beside the run ---------------------------------------------------------
// tools/worldboss/retest-bench.mjs, every boss, at 50 players and at 100
// shells (ruling C10-N32 (1)). Its own gate (the 40 ms median, on mains) is
// R13's to read; here its numbers are printed and the worst becomes
// retestWorstMs.
function bench(shells) {
  const dir = mkdtempSync(path.join(tmpdir(), 'wb-load-bench-'));
  const out = path.join(dir, 'bench.json');
  try {
    const r = spawnSync(process.execPath, [BENCH, '--runs', String(LEN.benchRuns), '--shells', String(shells), '--json', out], { cwd: ROOT, encoding: 'utf8', timeout: 20 * MIN });
    const j = JSON.parse(readFileSync(out, 'utf8'));
    return { exit: r.status, bosses: j.bosses.map((b) => ({ boss: b.boss, worst: b.worst })), text: (r.stdout || '').trim() };
  } catch (e) {
    return { exit: null, bosses: [], text: String(e && e.message) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- The run --------------------------------------------------------------------------------------
const verdict = [];
const pass = (cond, label) => { verdict.push(!!cond); say(`  ${cond ? 'ok' : 'FAIL'} — ${label}`); };
say(`wb_load: ${GUARDS ? 'the heap pin and the guard cases (--guards)' : `level ${LEVEL} (${BOSS}), ${QUICK ? 'QUICK (shortened, proves nothing)' : 'full'}`}; ${batt() || 'no pmset'}`);

// Check 9 first: without the pin there is no heap to measure on, so the run
// stops here, QUICK or not.
say('-- the heap pin (ruling C10-N40, final review R-7)');
pass(PIN.ok, `9 render.yaml's startCommand carries --max-old-space-size, and the Dockerfile's CMD and package.json's start the same: ${PIN.ok ? PIN.flag : PIN.why}`);
if (!PIN.ok) { say('wb_load: FAIL'); process.exit(1); }

// --guards: the in-process cases and the two servers' cases, then the verdict.
if (GUARDS) {
  let n = 0, bad = 0;
  const show = (g) => { n++; if (!g.cond) bad++; say(`  ${g.cond ? 'ok' : 'FAIL'} — ${g.label}${g.cond ? '' : `: ${JSON.stringify(g.got)}`}`); };
  say('-- WB_TEST_SPAWN_AT, in process');
  try { for (const g of await guardCases()) show(g); } catch (e) { bad++; say(`  FAIL — the in-process guard cases threw: ${e && e.stack}`); }
  say('-- WB_TEST_SPAWN_AT and WB_TEST_ARENA_MEM_MIB, in server.js');
  try { for (const g of await hookCases()) show(g); } catch (e) { bad++; say(`  FAIL — the server guard cases threw: ${e && e.stack}`); }
  say(`-- ${n - bad} of ${n} guard cases passed; ${batt() || 'no pmset'}`);
  say(`wb_load: ${bad === 0 && n > 0 ? 'PASS' : 'FAIL'}`);
  process.exit(bad === 0 && n > 0 ? 0 : 1);
}
const REF_LIMIT = refLimit(PIN.flag);
// Check 10's test of one server's heap_size_limit (bytes).
function heapReflects(lim) {
  if (!(Number.isFinite(lim) && REF_LIMIT !== null && lim === REF_LIMIT)) return false;
  const mb = lim / 1048576;
  return mb >= PIN.mb && mb <= PIN.mb + HEAP_YOUNG_MAX_MB;
}
say(`   this Node (${process.version}) gives a process started with ${PIN.flag} a heap limit of ${REF_LIMIT === null ? 'no reading' : `${r1(REF_LIMIT / 1048576)} MB`}`);

say('-- WB_TEST_SPAWN_AT');
let guardOk = true;
try {
  for (const g of await guardCases()) { if (!g.cond) guardOk = false; say(`  ${g.cond ? 'ok' : 'FAIL'} — ${g.label}${g.cond ? '' : `: ${JSON.stringify(g.got)}`}`); }
} catch (e) { guardOk = false; say(`  FAIL — the guard cases threw: ${e && e.stack}`); }

const S = {};
let setupOk = guardOk;
const committedMem = Number.isFinite(TUNING.arenaMemMiB) && TUNING.arenaMemMiB > 0 ? TUNING.arenaMemMiB : null;
const committedRoom = Number.isFinite(TUNING.roomMemMiB) && TUNING.roomMemMiB > 0 ? TUNING.roomMemMiB : null;
// Every stretch's cap comes from the committed arena and room memory
// (ruling C10-N40 (5)), as the server's own does: while either is missing,
// the full 250 rooms.
const memForCap = QUICK_MEM !== null ? QUICK_MEM : committedMem;
try {
  if (guardOk) {
    S.memForCap = memForCap;
    S.roomForCap = committedRoom;
    if (!ONLY || ONLY === 'A') S.A = await stretch({ name: 'A', players: ARENA_CAP, arenasOpen: 1, windowMs: LEN.a, memMiB: memForCap, roomMemMiB: committedRoom, baseline: true });
    if (!ONLY || ONLY === 'B') S.B = await stretch({ name: 'B', players: ARENA_CAP + 10, arenasOpen: 2, windowMs: LEN.b, memMiB: memForCap, roomMemMiB: committedRoom });
    if (!ONLY || ONLY === 'C') S.C = await stretch({ name: 'C', players: 6 * ARENA_CAP, slow: 6 * ARENA_CAP / SLOW_SHARE, arenasOpen: 6, windowMs: LEN.c, memMiB: memForCap, roomMemMiB: committedRoom, dev: true, untilFirstEnd: true, mem: true });
  }
} catch (e) {
  setupOk = false;
  say(`  FAIL — a stretch could not run: ${e && e.stack}`);
}

// ---- What each stretch was, and what it must have been -------------------------------------------
const stretches = ['A', 'B', 'C'].map((k) => S[k]).filter(Boolean);
for (const s of stretches) {
  say(`-- ${s.name}: port ${s.port}, heap limit ${limMB((heapSeen.find((x) => x.name === s.name) || {}).limit)} MB, ${s.rooms} bot rooms (cap ${s.cap}${s.extraRefused ? ', one more refused' : ''}), clients by arena ${JSON.stringify(s.byArena)}, window ${r1(s.windowMs / 1000)} s${s.closedAtEnd ? ' (closed at its first arena\'s end)' : ''}`);
  say(`   lag p50/p99/max ${r1(s.lag && s.lag.p50)}/${r1(s.lag && s.lag.p99)}/${r1(s.lag && s.lag.max)} ms (/health's worst minute ${s.maxHealthLag}); CPU ${r1(s.cpuUsPerS / 1e4)}% of a core${s.baselineUsPerS !== undefined ? ` (baseline ${r1(s.baselineUsPerS / 1e4)}%)` : ''}`);
  const pk = s.peak || {};
  say(`   RSS median ${r1(s.rssBefore)} MB before the spawn and ${r1(s.rssWindow)} MB in the window; ${r1(s.peakRssMB)} MB the largest from the spawn (heap ${r1(pk.heapUsed / 1048576)} used of ${r1(pk.heapTotal / 1048576)}, external ${r1(pk.external / 1048576)}), ${r1(s.maxRSSMB)} MB the process's high-water mark`);
  say(`   an arena: ${r1(s.memPerArena)} MiB (RSS medians), ${r1(s.memPerArenaPeak)} MiB of the peak, ${r1(s.heapPerArena)} MiB of heap (medians ${s.heapBefore} -> ${s.heapWindow} MB); egress by op (KB/s a client) ${s.byOpKBps.join(', ')}`);
  if (s.memBase || s.memPeak) {
    const mb = (v) => r1(v / 1048576);
    const line = (tag, m, ask, at) => (m && m.gc
      ? `${tag} asked ${iso(ask)}, answered ${iso(at)}: heapUsed ${mb(m.gc.before.heapUsed)} -> ${mb(m.gc.after.heapUsed)} MB, external ${mb(m.gc.before.external)} -> ${mb(m.gc.after.external)} MB, RSS ${mb(m.gc.before.rss)} -> ${mb(m.gc.after.rss)} MB, two collections ${r1(m.gc.gcMs)} ms, RSS high-water ${r1(m.gc.maxBeforeKB / 1024)} -> ${r1(m.gc.maxAfterKB / 1024)} MB`
      : `${tag}: no collection answered`);
    say(`   arena memory after collection (C10-N40): ${line('before the spawn', s.memBase, s.memBaseAsk, s.memBaseAt)}`);
    say(`     ${line('after the window', s.memPeak, s.memPeakAsk, s.memPeakAt)}`);
    say(`     the windows: lag, CPU, writes and closes ${iso(s.windowAt)} to ${iso(s.windowReadAt)}; /health readings until ${iso(s.samplesEndAt)}; ${r1(s.memLivePerArena)} MiB an arena over ${s.nA} arenas (beside ${r1(s.memPerArena)} MiB from RSS medians); arenas at the reading ${JSON.stringify(s.memOpen)}`);
  }
  if (s.roomEmpty || s.roomFull) {
    const mb = (v) => r1(v / 1048576);
    const line = (tag, m, ask, at, n) => (m && m.gc
      ? `${tag} (${n} rooms) asked ${iso(ask)}, answered ${iso(at)}: heapUsed ${mb(m.gc.before.heapUsed)} -> ${mb(m.gc.after.heapUsed)} MB, external ${mb(m.gc.before.external)} -> ${mb(m.gc.after.external)} MB, RSS ${mb(m.gc.before.rss)} -> ${mb(m.gc.after.rss)} MB, two collections ${r1(m.gc.gcMs)} ms, RSS high-water ${r1(m.gc.maxBeforeKB / 1024)} -> ${r1(m.gc.maxAfterKB / 1024)} MB`
      : `${tag}: no collection answered`);
    say(`   room memory after collection (C10-N41): ${line('the empty server', s.roomEmpty, s.roomEmptyAsk, s.roomEmptyAt, s.roomsEmpty)}`);
    say(`     ${line('the bot rooms open', s.roomFull, s.roomFullAsk, s.roomFullAt, s.roomsOpen)}`);
    say(`     ${Number.isFinite(s.roomMemLive) ? `${r2(s.roomMemLive)} MiB a room over ${s.roomsOpen} rooms (${Math.round(s.roomMemLive * 1024)} KiB)` : 'no figure'}; both before the first client connected and before every window a check reads`);
  }
  say(`   outbound at most ${s.maxOutboundMB} MB; frames skipped ${s.skipped}; sockets detached ${s.detached}; the server's closes ${JSON.stringify(s.serverCloses)}; slow readers gone ${s.slowClosed} of ${s.slowCount} (seen as ${JSON.stringify(s.slowCodes)}); room cap offsets ${JSON.stringify(s.offsets)}`);
  say(`   egress mean ${r2(s.egressKBps)} KB/s (most ${r2(s.egressMaxKBps)}); ticks at most ${s.tickLagMax} ms late; this process's own lag p99/max ${r1(s.ownLag && s.ownLag.p99)}/${r1(s.ownLag && s.ownLag.max)} ms; shots ${s.shots}`);
  say(`   snapshot writes ${s.writes ? s.writes.length : 0}, p99 ${r1(quantile(s.writes || [], 0.99))} ms; arenas ${s.arenaEnds.join('; ')}${s.devCrowd !== null ? `; test arena tanks ${s.devCrowd}` : ''}${s.status ? `; dev status ${JSON.stringify(s.status)}` : ''}`);
  for (const n of s.notes) say(`   note: ${n}`);
  if (!s.ok) setupOk = false;
}
// The shape of each stretch, so that a pass is never a pass of less than
// 12.2 asks for.
if (S.A) {
  if (!(S.A.byArena && S.A.byArena[1] === ARENA_CAP && Object.keys(S.A.byArena).length === 1)) { setupOk = false; say(`  setup FAIL — A: not ${ARENA_CAP} clients in one arena`); }
  if (!(S.A.baselineUsPerS > 0)) { setupOk = false; say('  setup FAIL — A: no baseline minute'); }
}
if (S.B && !(S.B.byArena && S.B.byArena[1] === ARENA_CAP && S.B.byArena[2] === 10)) { setupOk = false; say('  setup FAIL — B: not 50 in arena 1 and 10 in arena 2'); }
if (S.B) {
  // Arena 2 is a fresh boss on its own clock (answer 59): full health when
  // its first client sat down, and a clock that ends after arena 1's.
  const a1 = S.B.arenaInfo.find((a) => a.idx === 1), a2 = S.B.arenaInfo.find((a) => a.idx === 2);
  if (!(a1 && a2 && a2.fresh && Number.isFinite(a1.endsAt) && Number.isFinite(a2.endsAt) && a2.endsAt > a1.endsAt)) {
    setupOk = false;
    say(`  setup FAIL — B: arena 2 is not a fresh boss on its own clock: ${JSON.stringify([a1, a2])}`);
  }
}
if (S.C) {
  const six = S.C.byArena && [1, 2, 3, 4, 5, 6].every((k) => S.C.byArena[k] === ARENA_CAP);
  if (!six) { setupOk = false; say('  setup FAIL — C: not 50 clients in each of six arenas'); }
  if (!(S.C.devCrowd >= ARENA_CAP)) { setupOk = false; say(`  setup FAIL — C: the test arena held ${S.C.devCrowd} tanks, not ${ARENA_CAP}`); }
  // Its window closes at the first arena's end; a pass needs five minutes
  // of all seven fighting.
  if (!QUICK && !(S.C.windowMs >= C_FULL_MS)) { setupOk = false; say(`  setup FAIL — C: its arenas all fought for only ${r1(S.C.windowMs / 1000)} s, not ${C_FULL_MS / 1000}`); }
}

// ---- The eight checks (12.2) ----------------------------------------------------------------
say('-- the pass (12.2)');
const lagP99Ms = stretches.length ? Math.max(...stretches.map((s) => (s.lag && Number.isFinite(s.lag.p99) ? s.lag.p99 : Infinity))) : Infinity;
const peakRssMB = stretches.length ? Math.max(...stretches.map((s) => (Number.isFinite(s.maxRSSMB) ? s.maxRSSMB : Infinity))) : Infinity;
const maxOutboundMB = stretches.length ? Math.max(...stretches.map((s) => s.maxOutboundMB)) : Infinity;
const egressKBps = stretches.length ? Math.max(...stretches.map((s) => (Number.isFinite(s.egressKBps) ? s.egressKBps : Infinity))) : Infinity;
const wbCpuPct = S.A && Number.isFinite(S.A.cpuUsPerS) && Number.isFinite(S.A.baselineUsPerS) ? (S.A.cpuUsPerS - S.A.baselineUsPerS) / 1e4 : Infinity;
const writes = stretches.flatMap((s) => s.writes || []);
const snapshotP99Ms = writes.length ? quantile(writes, 0.99) : Infinity;
const badCloses = stretches.flatMap((s) => [...s.badCloses, ...s.badLefts].map((x) => `${s.name}: ${x}`));
// The server's own closes, from just before the spawn to the window's end:
// 4031 once for each slow reader and nothing else (no other code, no
// heartbeat terminate()), as many as /health's socketsDetached; every slow
// reader gone by the window's end; and, where there were slow readers, ticks
// held back first (5.12's ladder: past 32 KB a tick waits, past 256 KB the
// socket goes).
const closeFaults = stretches.flatMap((s) => {
  const out = [];
  const codes = s.serverCloses || null;
  if (!codes) return [`${s.name}: the probe did not count the closes`];
  for (const [k, n] of Object.entries(codes)) if (k !== String(4031)) out.push(`${s.name}: the server closed ${n} with ${k}`);
  const slowGone = codes[4031] || 0;
  if (slowGone !== s.slowCount) out.push(`${s.name}: the server let go ${slowGone} with 4031, not the ${s.slowCount} slow readers`);
  if (s.detached !== s.slowCount) out.push(`${s.name}: /health counted ${s.detached} detached, not ${s.slowCount}`);
  if (s.slowClosed !== s.slowCount) out.push(`${s.name}: ${s.slowClosed} of ${s.slowCount} slow readers were gone by the window's end`);
  if (s.slowCount > 0 && !(s.skipped > 0)) out.push(`${s.name}: no tick was held back before the slow readers went (framesSkipped 0)`);
  return out;
});
const lateClients = stretches.flatMap((s) => s.lateClients.map((x) => `${s.name}: ${x}`));
const tickless = stretches.reduce((a, s) => a + s.tickless, 0);
const tickLagMax = stretches.length ? Math.max(...stretches.map((s) => s.tickLagMax)) : Infinity;
const ran = stretches.length === 3;
pass(ran && lagP99Ms < LAG_P99_MS, `1 event-loop lag p99 under ${LAG_P99_MS} ms in every stretch: ${stretches.map((s) => `${s.name} ${r1(s.lag && s.lag.p99)}`).join(', ')} ms`);
pass(ran && peakRssMB < PEAK_RSS_MB, `2 peak RSS under ${PEAK_RSS_MB} MB: ${stretches.map((s) => `${s.name} ${r1(s.maxRSSMB)}`).join(', ')} MB`);
pass(ran && maxOutboundMB <= OUTBOUND_MB && stretches.every((s) => s.samples > 0), `3 World Boss outbound never above ${OUTBOUND_MB} MB: at most ${maxOutboundMB} MB over ${stretches.reduce((a, s) => a + s.samples, 0)} readings`);
pass(ran && !badCloses.length && !closeFaults.length, `4 no close by the server but the slow readers' (4031): ${badCloses.length + closeFaults.length ? [...closeFaults, ...badCloses].slice(0, 6).join('; ') : (S.C ? `none (C: ${S.C.serverCloses[4031]} of ${S.C.slowCount} slow readers let go with 4031, ${S.C.skipped} frames held back before)` : 'C did not run')}`);
pass(ran && !lateClients.length && !tickless, `5 every client's boss health within ${HP_WITHIN_MS} ms of the server's: ${lateClients.length || tickless ? `${lateClients.slice(0, 4).join('; ')}${tickless ? `; ${tickless} seated clients had no tick` : ''}` : `every tick within ${tickLagMax} ms`}`);
pass(ran && egressKBps < EGRESS_KBPS, `6 mean egress per client under ${EGRESS_KBPS} KB/s: ${stretches.map((s) => `${s.name} ${r2(s.egressKBps)}`).join(', ')} KB/s`);
pass(ran && wbCpuPct < WB_CPU_PCT, `7 World Boss CPU under ${WB_CPU_PCT}% of one core over A: ${r1(wbCpuPct)}%`);
pass(ran && snapshotP99Ms < SNAPSHOT_P99_MS && writes.length >= 10, `8 snapshot write p99 under ${SNAPSHOT_P99_MS} ms: ${r1(snapshotP99Ms)} ms over ${writes.length} writes`);
// Check 9 passed at the start, or the run would have stopped there.
pass(ran && heapSeen.length === 3 && heapSeen.every((x) => heapReflects(x.limit)), `10 every server's heap limit reflects ${PIN.flag} (${limMB(REF_LIMIT)} MB in a process started with it alone; between ${PIN.mb} and ${PIN.mb + HEAP_YOUNG_MAX_MB} MB): ${heapSeen.map((x) => `${x.name} ${limMB(x.limit)}`).join(', ') || 'none read'} MB`);
// Stretch C's arena memory, live after collection, with all its arenas open.
const memC = S.C ? S.C.memLivePerArena : null;
const arenaMemMiB = Number.isFinite(memC) && memC > 0 ? Math.ceil(memC * 10) / 10 : null;
const memOpenOk = !!(S.C && S.C.memOpen && S.C.memOpen.length === S.C.nA && S.C.memOpen.every((a) => a.open));
pass(ran && arenaMemMiB !== null && memOpenOk, `11 arenaMemMiB measured after two collections, positive, with every arena of C open: ${arenaMemMiB === null ? `none (${S.C ? (S.C.memBase && S.C.memBase.gc && S.C.memPeak && S.C.memPeak.gc ? `${r1(memC)} MiB an arena is not positive` : 'the probe did not collect and answer') : 'C did not run'})` : `${arenaMemMiB} MiB`}${S.C && !memOpenOk ? `; arenas at the reading ${JSON.stringify(S.C.memOpen)}` : ''}`);
// Stretch C's room memory, in the same unit (ruling C10-N41 (3)): a figure
// of 0 or less FAILs, as does a reading with any room open on the "empty"
// server or with other than the rooms made open at the second.
const roomC = S.C ? S.C.roomMemLive : null;
const roomMemMiB = Number.isFinite(roomC) && roomC > 0 ? Math.ceil(roomC * 10) / 10 : null;
const roomOpenOk = !!(S.C && S.C.roomsEmpty === 0 && S.C.rooms > 0 && S.C.roomsOpen === S.C.rooms);
pass(ran && roomMemMiB !== null && roomOpenOk, `12 roomMemMiB measured after two collections, positive, on C's empty server and with its ${S.C ? S.C.rooms : '?'} bot rooms open: ${roomMemMiB === null ? `none (${S.C ? (S.C.roomEmpty && S.C.roomEmpty.gc && S.C.roomFull && S.C.roomFull.gc ? `${Number.isFinite(roomC) ? r2(roomC) : roomC} MiB a room is not positive` : 'the probe did not collect and answer') : 'C did not run'})` : `${roomMemMiB} MiB`}${S.C && !roomOpenOk ? `; rooms at the readings ${S.C.roomsEmpty} and ${S.C.roomsOpen}, ${S.C.rooms} made` : ''}`);

// ---- The re-test bench, and the arena memory ----------------------------------------------------
say(`-- the gen re-test (tools/worldboss/retest-bench.mjs, ${LEN.benchRuns} runs a boss); ${batt() || 'no pmset'}`);
const notRun = { exit: null, bosses: [], text: 'not run: the stretches did not all run' };
const b50 = ran ? bench(50) : notRun;
const b100 = ran ? bench(100) : notRun;
for (const [label, b] of [['50 players', b50], ['100 shells', b100]]) {
  if (!b.bosses.length) say(`   ${label}: the bench did not run (${b.text.slice(0, 300)})`);
  for (const x of b.bosses) say(`   ${label} ${x.boss}: worst step a run median ${r1(x.worst && x.worst.median)}, p95 ${r1(x.worst && x.worst.p95)}, max ${r1(x.worst && x.worst.max)} ms`);
}
const worstOf = (b) => Math.max(0, ...b.bosses.map((x) => (x.worst && Number.isFinite(x.worst.max) ? x.worst.max : 0)));
const retestWorstMs = Math.max(worstOf(b50), worstOf(b100));

const passed = verdict.filter(Boolean).length;
const rssMem = S.C && Number.isFinite(S.C.memPerArena) ? r1(S.C.memPerArena) : null;
const capsUsed = `${S.memForCap === undefined || S.memForCap === null ? 'no arena memory' : `arena ${S.memForCap}`} and ${S.roomForCap === undefined || S.roomForCap === null ? 'no room memory' : `room ${S.roomForCap}`} MiB: ${S.memForCap > 0 && S.roomForCap > 0 ? `${roomsPerArena({ arenaMemMiB: S.memForCap, roomMemMiB: S.roomForCap })} rooms an arena` : '250 rooms'}`;
say(`-- ${passed} of ${verdict.length} checks passed; lagP99Ms ${r1(lagP99Ms)}, peakRssMB ${r1(peakRssMB)}, maxOutboundMB ${maxOutboundMB}, egressKBps ${r2(egressKBps)}, wbCpuPct ${r1(wbCpuPct)}, snapshotP99Ms ${r1(snapshotP99Ms)}, retestWorstMs ${r1(retestWorstMs)}, heapLimitMB ${heapSeen.map((x) => limMB(x.limit)).join('/')}, arenaMemMiB ${arenaMemMiB} (RSS-based ${rssMem}; tuning.json has ${TUNING.arenaMemMiB}), roomMemMiB ${roomMemMiB} (tuning.json has ${TUNING.roomMemMiB}); the caps used ${capsUsed}`);
if (arenaMemMiB !== null && roomMemMiB !== null) {
  const per = roomsPerArena({ arenaMemMiB, roomMemMiB });
  say(`   with ${arenaMemMiB} MiB an arena and ${roomMemMiB} MiB a room, an arena costs ceil(${arenaMemMiB} / ${roomMemMiB}) = ${per} rooms, and the room cap is ${[1, 2, 3, 4, 5, 6].map((n) => `${n} arena${n > 1 ? 's' : ''} ${capFor(n, arenaMemMiB, roomMemMiB)}`).join(', ')}`);
}
const ok = setupOk && passed === verdict.length && verdict.length === 12;
// --record writes the two figures and nothing else: the arenaMemMiB line
// becomes it and a roomMemMiB line beside it (one already there is
// replaced), and the file must then parse to what it held at the start
// with only those two values changed, or nothing is written.
if (ok && RECORD && !QUICK) {
  if (!(arenaMemMiB > 0 && roomMemMiB > 0)) say('  not recorded: the arena or the room memory was not measured');
  else {
    const text = readFileSync(TUNING_FILE, 'utf8');
    const lines = text.split('\n').filter((l) => !/^ {2}"roomMemMiB": /.test(l));
    const at = lines.findIndex((l) => /^ {2}"arenaMemMiB": (?:null|[0-9.]+),$/.test(l));
    if (at < 0) say('  not recorded: tuning.json has no "arenaMemMiB" line to write');
    else {
      lines.splice(at, 1, `  "arenaMemMiB": ${arenaMemMiB},`, `  "roomMemMiB": ${roomMemMiB},`);
      const next = lines.join('\n');
      let parsed = null;
      try { parsed = JSON.parse(next); } catch { parsed = null; }
      if (!isDeepStrictEqual(parsed, { ...TUNING, arenaMemMiB, roomMemMiB })) say('  not recorded: the edit would change tuning.json beyond arenaMemMiB and roomMemMiB (or the file changed during the run)');
      else { writeFileSync(TUNING_FILE, next); say(`  recorded: tuning.json arenaMemMiB ${arenaMemMiB}, roomMemMiB ${roomMemMiB}`); }
    }
  }
}
say(`   ${batt() || 'no pmset'}`);
if (QUICK) { say('wb_load: QUICK'); process.exit(3); }
say(`wb_load: ${ok ? 'PASS' : 'FAIL'}`);
process.exit(ok ? 0 : 1);
