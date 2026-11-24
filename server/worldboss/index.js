// The World Boss runtime (Plan S task S18; spec 5.2, 5.3, 5.9, 5.10, 5.12,
// 5.13, 7.3, 7.5 and 7.6; owner answers 30 and 36).
//
// Everything else under server/worldboss/ is a part: the fight of one arena
// (fight.js), the event that holds a day's arenas (event.js), the frames
// (protocol.js), the database (persist.js) and the schedule (schedule.js).
// This file is the one that runs them, in the game's own process, beside the
// rooms (answer 36), and it is the only one server.js talks to (S23):
//   - the module's state: off by the kill switch, unconfigured with no
//     database, migration_missing until the probe finds the tables (7.6),
//     then on: scheduled, live, finishing, or recovering after a restart;
//   - the frames: every {type: 'wb'} frame a wb1 socket sends is routed
//     here, and the state frame (protocol.js stateFrame, the one door the
//     level has to a player, house rule 28) is sent on every hello and
//     broadcast whenever what it says changes;
//   - the day's event: opened at the spawn the schedule calls, stepped on
//     the fight's own beat, its ticks sent, slow sockets handled (5.12), its
//     snapshot written every 5 s under the lease (5.3, 5.10), its results
//     and records written at its end (7.3), with every write retried for a
//     day;
//   - the restart: a process that finds a live event whose lease is free or
//     stale takes it over and brings the fight back a minute later, as it
//     stood, with the clock held while it was down; a process that holds the
//     lease and loses it stops its fight and sends its fighters to the
//     holder; a SIGTERM hands the lease over at once.
//
// createWorldBoss(deps) -> WorldBoss. deps are server.js's (S23):
//   now()                    the time in milliseconds;
//   rest                     sbRest (method, path, body, prefer) -> {ok,
//                            status, code, data}, never throwing (R5), or
//                            null with no Supabase (state unconfigured);
//   sendToDevice             the device-level push send (8.4): the alerts
//                            (alerts.js) send through it; without it no
//                            alert is sent;
//   report(kind, err)        reportServerError;
//   randInt(n)               crypto.randomInt: the day draws and each
//                            event's seed;
//   timers                   {every(ms, fn) -> stop, after(ms, fn) -> cancel};
//   identityOf(ws), nameOf(ws), squadOf(ws), blockedBy(identity)
//                            who a socket is, the name it is shown under, its
//                            squad, and whom an identity has blocked (S14);
//   engine                   {holdForWorldBoss(ws) -> 'held'|'none'|'busy',
//                            setRoomCapOffset(n)} (9.6, 5.12), and
//                            optionally roomCap() -> the room engine's cap
//                            now, for the developers' server status (5.11);
//   lagP99Ms()               optional: the event loop's p99 lag in ms, as
//                            /health reads it (S23), for the server status;
//   env                      {WORLD_BOSS, WB_DEV_IDS, WB_REVIEW_IDS,
//                            WB_TEST_SPAWN_AT, SB_HOST}, read in server.js;
//   script, volumes, tuning  the boss script module, its hit volumes and
//                            tuning.json, for every fight;
//   boot                     this process's boot id (16 characters), the
//                            lease's owner_boot;
//   sockets()                every socket of the server, for a broadcast.
// WorldBoss = { start, route, onHello, onAuth, onSignOut, onClose, leaveFor,
//   inFight, resolveWbHandle, onDeviceAccount, health, verdict, status,
//   shutdown }, each described where it is written. A guest's rows moving to
//   their account (7.4, S19) come through three of them: route('record') and
//   route('carry'), onAuth (a linked account's hello carrying a carry key, its
//   wbCarry) and onDeviceAccount (server/reservations.js's hook). route('dev')
//   goes to dev.js (S22), which decides who may ask and what; what it asks
//   is run here: the developers' test arenas, the spawn move, the end of the
//   live boss and the test alert (5.11). The alerts (8.4, S21) are sent from
//   two moments here: the schedule's 5-minute moment (onAlert5), and the
//   event's first merge, claimed first (megaAlert).
//
// Unlike the parts, this file is not pure: it runs on the timers it is given
// and on the database's answers. It still reads the time only through
// deps.now and draws only through deps.randInt, so a suite runs a day of it,
// two processes and a restart on a virtual clock (wb_recovery).

import { createPersist } from './persist.js';
import { createAlerts, COPY } from './alerts.js';
import { createDev, parseIds } from './dev.js';
import { createScheduler, brisbaneDay, drawLevel } from './schedule.js';
import { createEvent, restoreEvent, jsonbSize } from './event.js';
import { snapshotClockLeft } from './fight.js';
import { createOut, stateFrame } from './protocol.js';
import { foldRecord, newRecord, recordView } from './score.js';
import {
  BOSSES, ARENA_CAP, ARENAS_MAX, TEST_ARENAS_MAX, ENTRANCE_MS, CLOCK_MS, DRIVE_TICK_MS,
  NEW_ARENA_WINDOW_MS, MERGE_MS, REPLAY_MS, FINALE_MS, ESCAPE_MS,
} from '../../public/wb/wb-const.js';

// ---- The values the spec gives (5.2, 5.3, 5.9, 5.10, 7.3, 7.5, 7.6) --------------------
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY_MS = 24 * HOUR;
const PROBE_MS = MINUTE;            // 7.6: the probe at most once a minute until the tables are there
const REFRESH_MS = 5 * SECOND;      // 5.3: the holder writes its snapshot every 5 s
const POLL_MS = 5 * SECOND;         // 5.3: a process that does not hold the lease reads it every 5 s
const STALE_MS = 20 * SECOND;       // 5.3: a lease not refreshed for 20 s may be taken over
const RESUME_MS = MINUTE;           // 5.3: the fight resumes 60 s after the takeover
const HELD_ELSEWHERE_MS = 30 * SECOND;   // 5.3: resumeIn while another process holds the lease
const RETRY_MS = MINUTE;            // 5.10: a failed write is tried again every 60 s,
const GIVE_UP_MS = DAY_MS;          // for 24 hours
const COUNT_MS = 5 * SECOND;        // 5.2: the player count at most every 5 s
const SWEEP_MS = DAY_MS;            // 7.5: the retention sweep at boot and once a day
const HANDLES_KEPT_MS = 30 * MINUTE;     // 5.9: the card's handles resolve for 30 minutes
const RATES = Object.freeze({ drive: 10, aim: 4 });   // 5.9: drive at most 10 a second, aim 4
// THE PER-SOCKET BUDGETS (S28; final review S-4), like push-prefs.js's: a
// burst, then one more every refillMs. join and resume share one (each
// builds and sends a whole snap, 33-50 KB), record has one (2-4 PostgREST
// round trips) and carry one (a write). A normal client sends one join a
// tap (app.js wbJoin, one at a time), one resume a reconnected socket, one
// record each time the Service record opens or the data is exported, and
// one carry a guest's sign-out. A frame past its budget is answered as one
// that cannot be served is (busy limit, record null, carry key null), with
// no database request and no snap.
const BUDGETS = Object.freeze({
  seat: Object.freeze({ burst: 3, refillMs: 2 * SECOND }),
  record: Object.freeze({ burst: 5, refillMs: 2 * SECOND }),
  carry: Object.freeze({ burst: 5, refillMs: 2 * SECOND }),
});
// A LIVE ROW PAST ITS WINDOW (S28; final review S-3). 5.5: a new arena opens
// only in the event's first 10 minutes, and one opened at the last moment
// runs its 3 s entrance, its 10:00 clock, a merge's 6 s pause and its end
// (the final blow's replay and the finale, 7 s; an escape takes 3): "an
// event lasts at most about 20 minutes". 5.3 gives a spawn an outage of 10
// minutes (back within them the fight opens, later it is missed), and the
// same 10 minutes cover the pauses a restart adds to a fight (5.10: the
// clock does not run while it is down). So a row still live this long after
// its start is over, however long its server was away, and is never resumed.
const EVENT_LONGEST_MS = NEW_ARENA_WINDOW_MS + ENTRANCE_MS + CLOCK_MS + MERGE_MS + Math.max(REPLAY_MS + FINALE_MS, ESCAPE_MS);
const OUTAGE_GRACE_MS = 10 * MINUTE;
const LIVE_PASSED_MS = EVENT_LONGEST_MS + OUTAGE_GRACE_MS;
const RESTART_CODE = 1012;          // shutdown()'s close in server.js: clients reconnect as after a restart
const RESTART_WHY = 'server restarting';
const PENDING_CAP = 65536;          // 5.10: pending holds 64 KB at most, measured as jsonb
// The fight's own drive beat (45 ms): the runtime steps its fights on it, so
// every timer of a fight (a drive tick, a respawn, an arrival) is acted on
// within a beat of its moment, and the test crowd's computer tanks stop
// their drives where they mean to (bots.js).
const BEAT_MS = DRIVE_TICK_MS;
const TICK_MS = 200;                // 5.9: the tick at 5 Hz,
const FULL_TICK_MS = 2000;          // with every tank in it every 2 s
// PROPOSAL (plan S): the schedule is ticked once a second (S17's own
// intent), and the writes waiting for a retry are looked at on the same
// beat, so a retry comes at most a second after its minute.
const SCHEDULE_MS = SECOND;
// PROPOSAL (plan S): away from an event (no freeze, nothing live here or
// elsewhere), the lease is read once a minute instead of every 5 s: nobody
// holds a lease then, and a row read every 5 s all day would cost the
// database for nothing. Within the freeze (30 minutes before a spawn until
// the event has ended) it is read every 5 s, as 5.3 has it.
const POLL_IDLE_MS = MINUTE;
// PROPOSAL (plan S): a finishing (or developer-ended) event whose results
// another process set down more than a minute ago, and that this process is
// not writing itself, is taken up from its pending (5.10): its writer died,
// or is retrying as this one would. Writing it twice is harmless (every
// write is idempotent, 7.3); waiting a minute only keeps two live processes
// from doing each write twice.
const ORPHAN_MS = MINUTE;
// PROPOSAL (plan S): the card's streak (R19) is shown from the days played
// in the year before the event; the fold at the end reads exactly the days
// since each record's last.
const PLAYED_BACK_DAYS = 400;
// PROPOSAL (plan S): a failure that recurs every second (the schedule's,
// while the database is down) is reported at most once in 10 minutes.
const REPORT_EVERY_MS = 10 * MINUTE;
const CARRY_MAX = 64;               // 5.2: the hello's wbCarry is at most 64 characters
// PROPOSAL (plan S): a carry key the database could not take in is tried
// three times in all, 10 s apart. The player's page sends it once (7.4), so
// one failed request would otherwise leave their record on the guest account
// they have just left; the key works for 10 minutes, and a move half made is
// made again from where it stopped (persist.js).
const CARRY_TRIES = 3;
const CARRY_RETRY_MS = 10 * SECOND;
// PROPOSAL (plan S): the mega alert's claim, when the request fails (the
// database did not answer, which is not a claim lost), is tried three times
// in all, 5 s apart, while the merged fight goes on: the alert is only worth
// sending while the mega form can still be joined.
const MEGA_CLAIM_TRIES = 3;
const MEGA_CLAIM_RETRY_MS = 5 * SECOND;
// A developer's test event is numbered from here up (5.11). Its number is
// the snap's ev, and a score card's Report and Block name a player by ev,
// arena and handle (5.9): were a test event numbered like the real ones
// (the database's ids, 1 up), a card from test event 5 could name a player
// of real event 5's arena 1. Real ids, one a day, never come near 2^40.
const TEST_ID_BASE = 2 ** 40;
// PROPOSAL (plan S): the developer is seated in their test boss with the
// Armoury's default rack's first three specials (app.js ARM_DEFAULT), the
// rack a new player brings and the computer tanks bring, and the olive
// skin: the testBoss frame carries the level and the Mega toggle only
// (Plan C's C20).
const TEST_RACK = Object.freeze(['mortar', 'cluster', 'napalm']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIVE_STATES = new Set(['open', 'fighting', 'merging']);
const noop = () => {};

const bossOfLevel = (lv) => Object.keys(BOSSES).find((b) => BOSSES[b].level === lv) || null;
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}
const identityOfRow = (r) => (r.user_id != null ? `u:${String(r.user_id).toLowerCase()}` : `r:${r.reservation_id}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// An identity a results row can hold, as event.js's isIdentity.
const isIdentity = (v) => typeof v === 'string' && (/^u:./.test(v) || /^r:[1-9][0-9]*$/.test(v));

// 5.12: THE ROOMS AN OPEN ARENA COSTS. An arena's measured memory over a
// room's, rounded up to whole rooms: tuning.json's arenaMemMiB and
// roomMemMiB, both live memory after collection (heapUsed + external),
// measured in the same load-test run and written by test/wb_load.mjs
// --record (ruling C10-N42). The two are in one unit on purpose: the
// constant this replaces, 1.4 MiB a room, was RSS with garbage in it, and
// dividing the live arenaMemMiB by it mixed the units (final review R-4);
// it is gone, and no RSS figure is divided by a live one. 0 while either is
// unmeasured (null, missing, not a positive number), so the cap never moves
// on a guess. The room engine keeps the lowered cap at 100 rooms or more
// (public/room-engine.js roomCapNow), so this is never a cap below that
// floor. Exported for test/wb_load.mjs, so the load test sets its rooms by
// this rule and not by a copy of it.
export function roomsPerArena(tuning) {
  const a = tuning ? tuning.arenaMemMiB : null, r = tuning ? tuning.roomMemMiB : null;
  return Number.isFinite(a) && a > 0 && Number.isFinite(r) && r > 0 ? Math.ceil(a / r) : 0;
}

export function createWorldBoss(deps = {}) {
  for (const f of ['now', 'report', 'randInt', 'identityOf', 'nameOf', 'squadOf', 'blockedBy', 'sockets']) {
    if (typeof deps[f] !== 'function') throw new TypeError(`createWorldBoss: deps.${f} is required, a function`);
  }
  const { timers, engine, script, volumes, tuning, boot } = deps;
  if (!timers || typeof timers.every !== 'function' || typeof timers.after !== 'function') throw new TypeError('createWorldBoss: deps.timers is {every(ms, fn), after(ms, fn)}');
  if (!engine || typeof engine.holdForWorldBoss !== 'function' || typeof engine.setRoomCapOffset !== 'function') {
    throw new TypeError('createWorldBoss: deps.engine is {holdForWorldBoss(ws), setRoomCapOffset(n)}');
  }
  if (typeof boot !== 'string' || boot.length < 8 || boot.length > 40) throw new TypeError('createWorldBoss: deps.boot is this process\'s boot id, 8 to 40 characters');
  if (deps.rest != null && typeof deps.rest !== 'function') throw new TypeError('createWorldBoss: deps.rest is sbRest, or null with no Supabase');
  const env = deps.env || {};
  const now = () => deps.now();
  const report = (kind, err) => {
    try { deps.report(kind, err instanceof Error ? err : new Error(String(err))); } catch { /* a reporter that throws must not stop the World Boss */ }
  };
  // The developers' and App Review's account ids (5.11), read from Render's
  // environment by server.js and parsed by dev.js, which checks them on
  // every developer frame. The state frame's dev field reads the same sets
  // (5.2: a sign-in sends state again only when it changes the role).
  const devIds = parseIds(env.WB_DEV_IDS);
  const reviewIds = parseIds(env.WB_REVIEW_IDS);
  // THE TEST SPAWN, FOR THE LOAD TEST ONLY (S25; spec 12.2). WB_TEST_SPAWN_AT
  // is a moment in milliseconds, and the Brisbane day it falls in spawns
  // then: the day's row is made at that moment if the day has none, or moved
  // there while it is still scheduled with no alert out, before the
  // schedule's first tick reads it. The level is the row's own (drawn as
  // every day's is, or the one a suite seeded), so test/wb_load.mjs fights
  // the boss it chose a minute after the boot instead of waiting for a day's
  // draw. It is honoured ONLY when SUPABASE_URL's host is 127.0.0.1 or
  // localhost, which a production deploy can never be: production's
  // database is Supabase's, so a stray variable on Render moves no spawn a
  // player has been shown. Anything but a whole number of milliseconds is
  // ignored.
  const testSpawnRaw = typeof env.WB_TEST_SPAWN_AT === 'string' ? env.WB_TEST_SPAWN_AT.trim() : '';
  const testSpawnAt = (env.SB_HOST === '127.0.0.1' || env.SB_HOST === 'localhost') && /^[1-9]\d{0,15}$/.test(testSpawnRaw)
    && Number.isSafeInteger(Number(testSpawnRaw)) ? Number(testSpawnRaw) : null;

  // ---- The module's state (5.13, 7.6) ------------------------------------------------
  // mode: 'off' (WORLD_BOSS=off: nothing runs, every frame is answered with
  // state on false), 'unconfigured' (no Supabase), 'migration_missing' (on
  // until the probe has said ok: still nothing runs), 'on'. Once on, /health
  // says scheduled, live, finishing or recovering (stateWord).
  let mode = env.WORLD_BOSS === 'off' ? 'off' : typeof deps.rest !== 'function' ? 'unconfigured' : 'migration_missing';
  // The probe's verdict, in supabaseNames' words: unchecked until the first
  // probe (and always, while off), unconfigured with no Supabase.
  let verdictWord = mode === 'unconfigured' ? 'unconfigured' : 'unchecked';
  let persist = null;
  let scheduler = null;
  // The alerts (alerts.js): made with persist, so only once there is a
  // database, and only when server.js hands over its device send.
  let alerts = null;
  let started = false;
  let stopped = false;
  const stops = [];                  // the timers to stop at shutdown
  let stopProbe = null;
  let probing = false;

  // The live event this process runs (holds the lease of), or null:
  //   {id, day, level, ev, carried: {rows, joiners, held} (from pending,
  //   after a restart), heldIds (who Held the Line in this process's
  //   arenas), confirmed (arenas whose results are in), seen (each arena's
  //   phase, mega and end as last looked at), snapshotAt (the last refresh
  //   the database took), triedAt (the last refresh tried, taken or not),
  //   checkedAt (the try whose failure last had the row read), refreshing,
  //   again, nextTickAt, nextFullAt, over, stopBeat, trimmed, stepFailed,
  //   played, and once a developer has ended it (endLive, S22): cancelled,
  //   voided (the numbers of the arenas it ended), cancelWritten (the row is
  //   cancelled in the database); mark is what its sender reads of that}.
  let held = null;
  // The live event this process has taken over and is waiting to resume
  // (5.10): {row, snapshot, pending, resumeAt, waiting (socket -> its join
  // or resume, answered at the resume), cancel}.
  let recovering = null;
  // The live event another process holds, as last read: {row, readAt}.
  let elsewhere = null;
  // Whether a finishing row was seen at the last read (another process's
  // writes): /health says finishing.
  let finishingSeen = false;
  // The last event this process ran, kept so its cards' handles still
  // resolve for Report and Block for 30 minutes after it (5.9).
  let lastEvent = null;
  // The writes still to be confirmed (5.10, 7.3), in the order they were
  // set down: each {evId, kind ('results' | 'finishing' | 'end' | 'ended'),
  // arena, run(), firstAt, nextAt}. /health's writesPending counts them.
  const writes = [];
  let pumping = false;
  let lastPollAt = -Infinity;
  let polling = false;
  let lastCount = null;
  let lastCountAt = -Infinity;
  let roomOffset = 0;
  const reportedAt = new Map();      // kind -> when last reported (REPORT_EVERY_MS)
  const roles = new WeakMap();       // socket -> the role its last state frame was built for
  const rates = new WeakMap();       // socket -> {drive: [times], aim: [times]}
  const budgets = new WeakMap();     // socket -> {seat, record, carry: {tokens, at}} (BUDGETS)
  // A spawn the schedule called while this process ran or was recovering
  // another event, {row, at}: it goes once that one is over (onSecond).
  let deferredSpawn = null;
  // The developers' test events (5.11), each {ev, owner (the identity that
  // started it), nextTickAt, nextFullAt, stepFailed}, kept until they are
  // over; stepped on a beat of their own (testBeat) while there are any.
  const tests = new Set();
  let testSeq = 0;
  let stopTestBeat = null;

  // The one sender for every World Boss socket (protocol.js, 5.12). A socket
  // it lets go as slow keeps its seat for the disconnect hold and comes back
  // with a snapshot, in the live fight or a test one.
  const out = createOut({
    onDetach: (ws) => {
      const t = now();
      if (held && !held.over) held.ev.leave(ws, 'close', t);
      for (const T of tests) T.ev.leave(ws, 'close', t);
    },
  });

  // ---- Sockets and frames ----------------------------------------------------------------
  // Only a socket whose hello declared wb1 (5.2) is ever sent a World Boss
  // frame: builds 1-9 never declare it, and never get one.
  const wb1 = (ws) => !!ws && Array.isArray(ws.caps) && ws.caps.includes('wb1');
  const notice = (ws, frame) => { if (wb1(ws)) out.one(ws, { type: 'wb', ...frame }); };
  // The Developer menu's frames (5.11): dev.js decides who may ask and
  // checks what is asked; what it asks for is run here (the developers'
  // part, below).
  const dev = createDev({
    devIds, reviewIds, now,
    runtime: {
      send: (ws, frame) => notice(ws, frame),
      report: (kind, e) => report(kind, e),
      testBoss: (ws, o) => startTest(ws, o, now()),
      testCrowd: (ws, n) => crowdTest(ws, n, now()),
      leaveTest: (ws) => leaveTestFor(ws, now()),
      status: () => statusNow(),
      moveSpawn: (at) => moveSpawn(at),
      endLive: () => endLive(now()),
      testAlert: (ws, kind) => testAlert(ws, kind),
    },
  });
  // A socket's role (5.11): a developer or an App Review account only when
  // its hello verified a linked account whose id is listed. dev.js's rule,
  // so the state frame's dev field and the developer frames never disagree.
  const roleOf = (ws) => dev.role(ws);
  const nextRow = () => (scheduler ? scheduler.next() : null);

  // What the state frame says of the live boss (5.9), from wherever this
  // process knows it: the event it runs; the snapshot of one it is waiting
  // to resume; or the snapshot the other process last wrote. null when
  // nothing is live, which is always so before a spawn: the level, the boss
  // and the arena reach a player only through this, and only for a row that
  // is live (house rule 28).
  function liveNow(t) {
    // An event a developer has ended is over for every player at once: its
    // arenas play their escape, and nothing may be joined (5.11).
    if (held && !held.over) return held.cancelled ? null : held.ev.liveInfo(t);
    if (recovering) return liveFrom(recovering.row, recovering.snapshot, recovering.resumeAt, t);
    if (elsewhere) return liveFrom(elsewhere.row, elsewhere.row.snapshot, null, t);
    return null;
  }
  // The live info of an event this process does not run, from its row and
  // its snapshot: the arena a join would use (the lowest-numbered still
  // fighting with room), its mega and its end (after the resume, for one
  // waiting to resume), and every arena's players.
  function liveFrom(row, snap, resumeAt, t) {
    const boss = bossOfLevel(row.level);
    if (!boss || row.state !== 'live') return null;
    const arena = BOSSES[boss].arena;
    const list = snap && Array.isArray(snap.arenas) ? snap.arenas.filter((a) => a && LIVE_STATES.has(a.state)) : [];
    let players = 0;
    for (const a of list) players += Array.isArray(a.seats) ? a.seats.length : 0;
    const into = list.find((a) => !Array.isArray(a.seats) || a.seats.length < ARENA_CAP) || null;
    const down = snap && resumeAt !== null && Number.isFinite(snap.at) ? resumeAt - snap.at : 0;
    const canOpen = !!snap && Array.isArray(snap.arenas) && snap.arenas.length < ARENAS_MAX && Number.isFinite(snap.windowEndsAt) && snap.windowEndsAt + down > t;
    const start = resumeAt !== null ? resumeAt : t;
    if (into) {
      const ends = resumeAt !== null ? resumeAt + snapshotClockLeft(into, snap.at) : into.endsAt;
      return { lv: row.level, boss, arena, mega: !!(into.boss && into.boss.mega), ends, players, full: false };
    }
    if (canOpen || !snap) return { lv: row.level, boss, arena, mega: false, ends: start + ENTRANCE_MS + CLOCK_MS, players, full: false };
    const first = list[0];
    if (!first) return null;
    const ends = resumeAt !== null ? resumeAt + snapshotClockLeft(first, snap.at) : first.endsAt;
    return { lv: row.level, boss, arena, mega: !!(first.boss && first.boss.mega), ends, players, full: true };
  }

  // The state frame for one socket (5.9): built by protocol.js's stateFrame
  // alone. A developer is told the next spawn's level, boss and arena; App
  // Review only its role (5.11).
  function stateFor(ws, t) {
    if (mode !== 'on') return stateFrame({ on: false, next: null, live: null, now: t });
    const nx = nextRow();
    const role = roleOf(ws);
    let dev = null;
    if (role === 'dev') {
      const b = nx ? bossOfLevel(nx.level) : null;
      dev = { role: 'dev', lv: nx ? nx.level : null, boss: b, arena: b ? BOSSES[b].arena : null };
    } else if (role === 'review') dev = { role: 'review' };
    return stateFrame({ on: true, next: nx ? nx.spawn_at : null, live: liveNow(t), dev, now: t });
  }
  // The state to every wb1 socket (5.2): one string for everyone but the
  // developers, whose frames are their own.
  function broadcast(t) {
    if (stopped) return;
    const common = [];
    for (const ws of deps.sockets()) {
      if (!wb1(ws) || ws.readyState !== 1) continue;
      const role = mode === 'on' ? roleOf(ws) : null;
      roles.set(ws, role);
      if (role) out.one(ws, stateFor(ws, t));
      else common.push(ws);
    }
    if (common.length) out.arena(common, stateFor(null, t));
    lastCount = countNow(t);
    lastCountAt = t;
  }
  const countNow = (t) => { const live = liveNow(t); return live ? live.players : 0; };
  // 5.2: the count is broadcast at most every 5 s while it changes.
  function countState(t) {
    if (countNow(t) !== lastCount && t - lastCountAt >= COUNT_MS) broadcast(t);
  }

  // 5.9: drive at most 10 a second and aim at most 4, per socket; beyond
  // that a frame is dropped.
  function allow(ws, op, t) {
    let r = rates.get(ws);
    if (!r) { r = { drive: [], aim: [] }; rates.set(ws, r); }
    const list = r[op];
    while (list.length && list[0] <= t - SECOND) list.shift();
    if (list.length >= RATES[op]) return false;
    list.push(t);
    return true;
  }
  // The per-socket budgets (BUDGETS): true when the frame may be served,
  // and then it is spent.
  function spend(ws, kind, t) {
    const B = BUDGETS[kind];
    let all = budgets.get(ws);
    if (!all) { all = {}; budgets.set(ws, all); }
    let s = all[kind];
    if (!s) { s = { tokens: B.burst, at: t }; all[kind] = s; }
    s.tokens = Math.min(B.burst, s.tokens + Math.max(0, t - s.at) / B.refillMs);
    s.at = t;
    if (s.tokens < 1) return false;
    s.tokens -= 1;
    return true;
  }

  function reportOnce(kind, err) {
    const t = now();
    if (t - (reportedAt.has(kind) ? reportedAt.get(kind) : -Infinity) < REPORT_EVERY_MS) return;
    reportedAt.set(kind, t);
    report(kind, err);
  }

  // ---- Starting (5.2, 7.6) ------------------------------------------------------------------
  // The probe at boot, then at most once a minute until the tables are
  // there; the moment it says ok the module comes on, with no restart.
  async function probeOnce() {
    if (probing || mode !== 'migration_missing' || stopped) return;
    probing = true;
    try { verdictWord = await persist.probe(); } catch { verdictWord = 'unreachable'; } finally { probing = false; }
    if (verdictWord === 'ok') await enable();
  }
  async function enable() {
    if (mode === 'on' || stopped) return;
    mode = 'on';
    if (stopProbe) { stopProbe(); stopProbe = null; }
    scheduler = createScheduler({
      persist, now, randInt: deps.randInt, report: (kind, e) => report(kind, e),
      onSpawn: (row, at) => spawn(row, at),
      // The 5-minute alert, once the schedule has claimed it (8.4). The
      // schedule does not wait for it (a run takes up to 90 s) and reports
      // a rejection.
      onAlert5: (row) => (alerts ? alerts.sendFive(row) : undefined),
      onMissed: () => broadcast(now()),
    });
    stops.push(timers.every(SCHEDULE_MS, onSecond));
    stops.push(timers.every(POLL_MS, () => poll(false)));
    stops.push(timers.every(SWEEP_MS, sweep));
    // The sweep first, so that the first poll reads the rows as it leaves
    // them (final review S-3).
    await sweep();
    if (testSpawnAt !== null) await forceTestSpawn();
    await tickSchedule();
    await poll(true);
    broadcast(now());
  }
  async function tickSchedule() {
    try { await scheduler.tick(now()); } catch (e) { reportOnce('worldBossSchedule', e); }
  }
  // The test spawn (WB_TEST_SPAWN_AT, above), made or moved once, as the
  // module comes on, so the schedule's first tick already reads it. A
  // request that fails is reported, and the day stands as the schedule
  // draws it.
  async function forceTestSpawn() {
    try {
      const [row] = await persist.ensureDays([brisbaneDay(testSpawnAt)], () => ({ spawn_at: testSpawnAt, level: drawLevel(deps.randInt(100)) }));
      if (row && row.state === 'scheduled' && row.spawn_at !== testSpawnAt && !await persist.moveSpawn(row.id, testSpawnAt)) {
        throw new Error('the day\'s row could not be moved to WB_TEST_SPAWN_AT (its alert is out, or it is no longer scheduled)');
      }
    } catch (e) { report('worldBossTestSpawn', e); }
  }
  function onSecond() {
    tickSchedule();
    pump();
    if (lastEvent && now() > lastEvent.until) lastEvent = null;
    if (deferredSpawn && !held && !recovering && !stopped) {
      const d = deferredSpawn;
      deferredSpawn = null;
      spawn(d.row, Math.max(d.at, now()));
    }
  }
  // 7.5: no row keeps a snapshot unless it is live and fresh, or pending
  // results for more than 24 hours. Never rejects: a failure is reported.
  function sweep() {
    return persist.sweep().catch((e) => reportOnce('worldBossSweep', e));
  }

  // ---- The spawn (5.3, 7.3) ----------------------------------------------------------------
  // The schedule calls this at the spawn, once, when it reads the row still
  // scheduled. The row goes live; of two processes only one makes it live,
  // and the lease (taken from nobody) says which runs the fight. A request
  // that fails is made again every 5 s while the row may still spawn: the
  // schedule does not call twice. So a spawn that comes while this process
  // runs or is recovering another event (a developer's move across
  // midnight, a restart in the minute before a spawn) is never dropped
  // (final review S-3): it waits, and goes the moment that one is over
  // (onSecond), its fight opening then with its full clock.
  async function spawn(row, at) {
    if (stopped) return;
    if (held || recovering) { deferredSpawn = { row, at }; return; }
    try {
      let seen = { owner_boot: null, snapshot_at: null };
      if (!await persist.setLive(row.id, at)) {
        const [f] = await persist.events([row.day]);
        if (!f || f.id !== row.id || f.state !== 'live') return;
        if (f.owner_boot != null || f.snapshot_at != null) { await poll(true); return; }
        seen = { owner_boot: f.owner_boot, snapshot_at: f.snapshot_at };
      }
      if (!await persist.takeLease(row.id, boot, seen)) { await poll(true); return; }
      begin({ ...row, state: 'live', started_at: at }, at);
    } catch (e) {
      reportOnce('worldBossSpawn', e);
      if (now() - at < 10 * MINUTE && !stopped) timers.after(POLL_MS, () => { spawn(row, at); });
    }
  }
  // The event begins: arena 1 opens at `spawnAt` with a seed of its own,
  // its first snapshot is written, and every wb1 socket is told.
  function begin(row, spawnAt) {
    const t = now();
    const played = new Set();
    const mark = { voided: null, who: null };
    const ev = createEvent({ id: row.id, day: row.day, level: row.level, spawnAt, seed: deps.randInt(2147483647), now: t, deps: eventDeps(played, mark) });
    run(row, ev, { rows: [], joiners: [], held: [] }, played, t, mark);
    fillPlayed(played, row.day);
  }
  // What an event is given (event.js createEvent's deps). A live event's
  // frames go through liveOut, which a developer's end of it reads (mark);
  // a test event's go straight to the sender.
  function eventDeps(played, mark = null) {
    return {
      script, volumes, tuning, out: mark ? liveOut(mark) : out,
      identityOf: deps.identityOf, nameOf: deps.nameOf, squadOf: deps.squadOf, blockedBy: deps.blockedBy,
      loadRecord, playedDays: played,
      nextAt: () => { const n = nextRow(); return n ? n.spawn_at : null; },
    };
  }
  // The live event's sender. Once a developer has ended the boss (endLive),
  // nobody gets rewards (5.11): the card of each player who was in an arena
  // it ended (mark.voided, their identities) still shows their fight, the
  // escape and their place, but no achievement and no record (shown as a
  // record that could not be read, R15), since none of that fight is
  // written; only the day counts, for the streak the card still shows (Q12).
  // Every other frame, and every other card, goes as it is.
  function liveOut(mark) {
    return {
      arena: (socks, frame) => out.arena(socks, frame),
      one: (ws, frame) => {
        if (mark.voided && frame && frame.op === 'endYou' && mark.voided.has(mark.who(ws))) out.one(ws, { ...frame, achievements: null, record: null });
        else out.one(ws, frame);
      },
      forget: (ws) => out.forget(ws),
    };
  }
  // A player's record, read when they first sit down in the event (R15):
  // the row, a new record when they have none, or null when the read fails
  // (their card then shows no achievements rather than a guess). An
  // account's rows still on a reservation it holds are caught up first
  // (7.4 step 3), so the card shows them.
  async function loadRecord(identity) {
    try {
      await catchUpFor(identity);
      const got = await persist.loadRecords([identity]);
      return got.get(identity) || newRecord();
    } catch { return null; }
  }
  // The card's streak (R19) needs the days that had an event; they are read
  // once the event has begun and filled into the Set the event already has.
  function fillPlayed(set, day) {
    persist.playedDays(addDays(day, -PLAYED_BACK_DAYS), addDays(day, -1))
      .then((days) => { for (const d of days) set.add(d); }, noop);
  }

  // ---- Running the event ----------------------------------------------------------------
  function run(row, ev, carried, played, t, mark) {
    held = {
      id: row.id, day: row.day, level: row.level, ev, carried, played,
      heldIds: new Set(carried.held), confirmed: new Set(), seen: new Map(),
      snapshotAt: null, triedAt: null, checkedAt: null,
      refreshing: false, again: false, nextTickAt: t, nextFullAt: t, over: false, stopBeat: null, trimmed: false, stepFailed: false,
      megaAlerted: false, cancelled: false, voided: new Set(), cancelWritten: false, mark,
    };
    mark.who = (ws) => ev.who(ws);
    for (const f of ev.arenas) held.seen.set(f.idx, { phase: f.phase, mega: f.mega, ended: f.state === 'ending' || f.state === 'closed' });
    held.stopBeat = timers.every(BEAT_MS, beat);
    elsewhere = null;
    roomCap();
    refresh();
    broadcast(t);
  }

  // One beat (45 ms): the event brought up to now, its ticks (5 Hz, every
  // tank every 2 s), the slow sockets (5.12), then what changed: a phase or
  // a merge (a snapshot at once; the merge is also told), an arena's end
  // (its results set down and written, 7.3), the count, the room cap, the
  // snapshot's own 5 s, and the event's end.
  function beat() {
    const h = held;
    if (!h || h.over) return;
    const t = now();
    const E = h.ev;
    try { E.step(t); } catch (e) {
      if (!h.stepFailed) { h.stepFailed = true; report('worldBossStep', e); }
    }
    if (t >= h.nextTickAt) {
      const full = t >= h.nextFullAt;
      E.ticks(t, full);
      h.nextTickAt = t + TICK_MS;
      if (full) h.nextFullAt = t + FULL_TICK_MS;
    }
    out.sweep();
    for (const ws of E.fighters()) if (out.drained(ws)) E.resnap(ws, t);
    let told = false;
    for (const f of E.arenas) {
      const s = h.seen.get(f.idx) || { phase: 1, mega: false, ended: false };
      h.seen.set(f.idx, s);
      if (f.phase !== s.phase) { s.phase = f.phase; h.again = true; }
      if (f.mega && !s.mega) { s.mega = true; h.again = true; told = true; megaAlert(h, f); }
      if (!s.ended && (f.state === 'ending' || f.state === 'closed')) {
        s.ended = true;
        arenaEnded(h, f);
        h.again = true;
        told = true;
      }
    }
    if (told) broadcast(t);
    roomCap();
    // An event a developer ended opens no new arena, so it is over as soon
    // as the arenas it ended have closed, whatever is left of its window.
    if (E.over(t) || (h.cancelled && E.arenas.every((f) => f.state === 'closed'))) { eventEnded(h, t); return; }
    countState(t);
    // The 5 s runs from the last refresh tried, not the last one the
    // database took: a refresh that keeps failing is tried again on the 5 s,
    // not on every beat (triedAt is set at every try, a taken one's too, so
    // it is never earlier than snapshotAt). A phase change or a merge
    // (again) is written at once all the same.
    if (h.again || h.triedAt === null || t - h.triedAt >= REFRESH_MS) refresh();
  }

  // ---- The mega alert (8.4; answer 37) ------------------------------------------------------
  // The first merge of an event this process runs is claimed on the row's
  // mega_alert_sent_at, and only the claim's winner sends: of two processes
  // during a deploy one sends, and a day has one row, so a device gets at
  // most one mega alert a day. A later merge in the same event (an overflow
  // arena's) tries no claim at all. An arena that merged before a restart
  // was seen merged when this process took the event over (run: seen), so
  // it is not taken for a first merge here. The alert goes to every device
  // with World Boss alerts on whose account is not in this event's fight,
  // and expires with the merged arena's clock.
  function megaAlert(h, f) {
    if (h.megaAlerted || !alerts || f.test) return;
    h.megaAlerted = true;
    claimMega(h, f.idx, 1);
  }
  async function claimMega(h, idx, n) {
    let won = false;
    try {
      won = await persist.claim(h.id, 'mega_alert_sent_at');
    } catch (e) {
      if (stopped || held !== h || h.over) return;
      if (n >= MEGA_CLAIM_TRIES) { report('worldBossMegaAlert', e); return; }
      timers.after(MEGA_CLAIM_RETRY_MS, () => { claimMega(h, idx, n + 1); });
      return;
    }
    if (!won || stopped || held !== h || h.over) return;
    // The merged arena as it stands now: an alert to join a fight that has
    // ended would be a false one, so none is sent then (the claim stays
    // spent: it was this event's one).
    const f = h.ev.arenas.find((a) => a.idx === idx);
    if (!f || (f.state !== 'merging' && f.state !== 'fighting')) return;
    const boss = bossOfLevel(h.level);
    alerts.sendMega({ id: h.id, day: h.day }, BOSSES[boss].mega, fightingIds(h), f.clockLeft(now()) / 1000)
      .catch((e) => report('worldBossMegaAlert', e));
  }
  // The accounts in this event's fight: every seat, a disconnect hold's
  // included, in every arena not yet closed. A player with no account (a
  // reservation's identity) has no device to leave out.
  function fightingIds(h) {
    const ids = new Set();
    for (const f of h.ev.arenas) {
      if (f.state === 'closed') continue;
      for (const s of f.seats()) if (typeof s.id === 'string' && s.id.startsWith('u:')) ids.add(s.id.slice(2).toLowerCase());
    }
    return ids;
  }

  // 5.12: while an event is live, the room engine's cap is lowered by
  // roomsPerArena(tuning) rooms for each open arena (an arena's measured
  // memory over a room's, above), and restored when it ends.
  function roomCap() {
    let n = 0;
    if (held && !held.over) for (const f of held.ev.arenas) if (f.state !== 'closed') n++;
    setRoomOffset(n * roomsPerArena(tuning));
  }
  function setRoomOffset(v) {
    if (v === roomOffset) return;
    roomOffset = v;
    try { engine.setRoomCapOffset(v); } catch (e) { report('worldBossRoomCap', e); }
  }

  // ---- The snapshot and the lease (5.3, 5.10) ----------------------------------------------
  // The holder writes its snapshot every 5 s and at each phase change and
  // merge, only while it still holds the lease. False from the database is
  // the lease lost. A request that fails is not (a database that cannot be
  // reached is no reason to end a fight), but then the row is read: a
  // refresh the database keeps refusing would let the lease go stale, and a
  // lease another process has taken must stop this fight even then. The row
  // is read after a snapshot that cannot be built too: nothing is written
  // then, and the lease goes stale all the same. A failed refresh is tried
  // again on the 5 s (beat), not on the next beat, so a database that is
  // struggling, or a CHECK that refuses the snapshot, is sent one snapshot
  // of up to 64 KB in 5 s (and one at each phase change and merge), and the
  // fight's own beat does not build one every 45 ms.
  function refresh() {
    const h = held;
    if (!h || h.over || stopped) return;
    // A developer ended the event: once its row is cancelled the row is
    // nobody's to take over, and there is nothing left to resume.
    if (h.cancelWritten) return;
    if (h.refreshing) { h.again = true; return; }
    h.again = false;
    h.refreshing = true;
    const t = now();
    h.triedAt = t;
    let snap;
    try {
      snap = h.ev.snapshot(t, { owner: boot, onTrim: (info) => trimmed(h, info) });
    } catch (e) {
      h.refreshing = false;
      reportOnce('worldBossSnapshot', e);
      checkLease(h, t);
      return;
    }
    persist.refresh(h.id, boot, snap).then((ok) => {
      if (held !== h) return;
      if (ok) h.snapshotAt = t;
      // Refused once a developer has ended it: the row has gone cancelled
      // (this process's own write), which is no lease lost. Until that write
      // lands the lease is kept fresh, so no other process takes over a
      // fight that is ending here.
      else if (!h.cancelled) leaseLost(h);
    }, (e) => {
      if (held !== h) return;
      reportOnce('worldBossRefresh', e);
      // /health's snapshot age then counts from the first try, rather than
      // showing none for a holder that has never written one.
      if (h.snapshotAt === null) h.snapshotAt = t;
      checkLease(h, t);
    }).finally(() => {
      h.refreshing = false;
      if (h.again && held === h && !h.over) refresh();
    });
  }
  function trimmed(h, info) {
    if (h.trimmed) return;
    h.trimmed = true;
    report('worldBossSnapshot', new Error(`event ${h.id}: the snapshot was over 64 KB even with its ground every 32 units; the ground was left out${info.players ? ` and ${info.players} players` : ''}`));
  }
  // The row read after the refresh tried at `t` failed: at most once in 5 s
  // of tries. The 5 s is counted between the tries, not the answers, so an
  // answer that comes back quicker than the one before it does not skip a
  // read and leave the lease unchecked for 10 s; and a phase change's own
  // refresh, failing within 5 s of the one before it, adds no read.
  async function checkLease(h, t) {
    if (h.checkedAt !== null && t - h.checkedAt < REFRESH_MS) return;
    h.checkedAt = t;
    try {
      const [row] = await persist.events([h.day]);
      if (held === h && !h.cancelled && row && row.id === h.id && (row.state !== 'live' || row.owner_boot !== boot)) leaseLost(h);
    } catch { /* the next failed refresh asks again */ }
  }
  // The lease is lost (5.3): another process holds the event. This one
  // stops its fight and closes its fighters' sockets with the restart close
  // code, so they reconnect, as after a restart, and reach the holder.
  function leaseLost(h) {
    if (held !== h) return;
    held = null;
    if (h.stopBeat) h.stopBeat();
    for (const ws of h.ev.fighters()) {
      out.forget(ws);
      try { ws.close(RESTART_CODE, RESTART_WHY); } catch { /* already gone */ }
    }
    roomCap();
    report('worldBossLease', new Error(`event ${h.id}: the lease was lost; this process stopped its fight`));
    poll(true);
  }

  // ---- The end (5.10, 7.3) -------------------------------------------------------------------
  // At each arena's end its results are set down in the row's pending first,
  // then inserted, in that order and in one write (retried as one): a restart
  // between the two would otherwise find rows in the table that its pending
  // does not hold, and its fold would miss them. Pending is written with
  // every arena's rows so far, as it stands when the write is made, so a
  // later arena's write, or a retry, never sets an older copy down. An arena
  // nobody sat in has nothing to set down.
  function arenaEnded(h, f) {
    // An arena a developer ended writes nothing and earns nobody anything
    // (5.11): not its rows, not Held the Line. Its joiners' day is in the
    // event's pending (endLive).
    if (h.voided.has(f.idx)) { h.confirmed.add(f.idx); return; }
    const players = f.results() || [];
    for (const p of players) if (p.held) h.heldIds.add(p.id);
    const rows = players.map((p) => p.row).filter(Boolean);
    const arena = f.idx;
    if (!rows.length) { h.confirmed.add(arena); return; }
    const job = { evId: h.id, kind: 'results', arena, set: false };
    job.run = async () => {
      if (!job.set) { await persist.finish(h.id, pendingOf(h)); job.set = true; }
      await persist.insertResults(rows);
      h.confirmed.add(arena);
    };
    enqueue(job);
  }
  // When every arena has closed and no new one may open, the event is
  // finishing (5.5): the row says so at once, whatever its results' writes
  // are doing, which also ends the lease (a finishing row is nobody's to
  // take over) and empties the snapshot (7.5). Its records are then folded
  // once, from its results rows (7.3), once those are in; then pending is
  // emptied and the row ended. Players see the next countdown at once (F5).
  // An event a developer ended (endLive) is already cancelled, or on its way
  // there: it never goes finishing, and only the rows of arenas that ended
  // on their own before it are folded, with every joiner's day (Q12).
  function eventEnded(h, t) {
    h.over = true;
    if (h.stopBeat) h.stopBeat();
    held = null;
    lastEvent = { id: h.id, ev: h.ev, until: t + HANDLES_KEPT_MS };
    roomCap();
    const r = h.ev.results();
    const rows = rowsOf(h, r);
    if (!h.cancelled) enqueue({ evId: h.id, kind: 'finishing', run: async () => { await persist.setState(h.id, 'finishing'); } });
    finishWrites({ id: h.id, day: h.day, rows, joiners: [...h.carried.joiners, ...r.joiners], heldIds: h.heldIds, cancelled: h.cancelled, firstAt: t });
    broadcast(t);
    poll(true);
  }
  // The event's results rows: those carried from before a restart and those
  // of every arena that has ended, less the arenas a developer ended.
  const rowsOf = (h, r) => [...h.carried.rows, ...r.rows].filter((x) => !h.voided.has(x.arena));
  // The event's pending (5.10): every results row of every arena that has
  // ended (with those carried from before a restart), the event's joiners
  // (the streak day of a developer-ended event, Q12) and who Held the Line
  // (an achievement the rows do not hold). At most 64 KB as the database
  // measures it. PROPOSAL (plan S): an event of more than about 120 players
  // passes that; then the joiners and the Held the Line list go first (a
  // normal event's joiners are its rows' players), then the rows already
  // written (a fold after a restart would miss them), then the rest by
  // least damage, and it is reported: pending is only the copy for a
  // restart, and the writes themselves go on from memory. A developer-ended
  // event's joiners are what its fold is for (Q12), so there the rows
  // already written go first, and the joiners only after them.
  function pendingOf(h) {
    const r = h.ev.results();
    const rows = rowsOf(h, r);
    const joiners = [...new Set([...h.carried.joiners, ...r.joiners])];
    const cancelled = !!h.cancelled;
    let p = { v: 1, results: rows, joiners, cancelled, held: [...h.heldIds] };
    if (jsonbSize(p) <= PENDING_CAP) return p;
    if (cancelled) {
      p = { ...p, results: rows.filter((x) => !h.confirmed.has(x.arena)) };
      if (jsonbSize(p) <= PENDING_CAP) {
        reportOnce('worldBossPending', new Error(`event ${h.id}: its pending results were over 64 KB, so the rows already written are left out of the copy for a restart`));
        return p;
      }
    }
    p = { v: 1, results: rows, joiners: [], cancelled, held: [] };
    if (jsonbSize(p) > PENDING_CAP) p.results = rows.filter((x) => !h.confirmed.has(x.arena));
    if (jsonbSize(p) > PENDING_CAP) {
      const kept = [...p.results].sort((a, b) => b.damage - a.damage);
      while (kept.length && jsonbSize({ ...p, results: kept }) > PENDING_CAP) kept.pop();
      p.results = kept;
    }
    reportOnce('worldBossPending', new Error(`event ${h.id}: its pending results were over 64 KB, so only part of them is kept for a restart`));
    return p;
  }

  // ---- The writes (5.10, 7.3) ----------------------------------------------------------------
  // Each write is made once and, if it fails, again every 60 s; a write the
  // event's end waits on (its results) comes before it. After 24 hours of
  // failing, the event's writes are given up: pending is emptied (the sweep
  // would empty it too), the row is ended so the deploy freeze lifts, and the
  // failure is reported. Every write is idempotent (7.3), so a retry, a
  // restart in the middle or two processes writing the same event count
  // nothing twice.
  function enqueue(job) {
    const t = now();
    if (job.firstAt === undefined) job.firstAt = t;
    job.nextAt = t;
    writes.push(job);
    pump();
  }
  // An event's last writes, once its results are in and its row is
  // finishing: the fold, pending emptied, the row ended (a developer-ended
  // event stays cancelled, and only its joiners' streak day is folded, Q12).
  // Each step is made once; a retry goes on from the step that failed.
  function finishWrites({ id, day, rows, joiners, heldIds, cancelled, firstAt }) {
    const job = { evId: id, kind: 'end', step: 1, firstAt };
    job.run = async () => {
      if (job.step === 1) { await asFold(() => fold(id, day, rows, cancelled ? joiners : rows.map(identityOfRow), heldIds)); job.step = 2; }
      if (job.step === 2) { await persist.clearPending(id); job.step = 3; }
      if (job.step === 3) { if (!cancelled) await persist.setState(id, 'ended'); job.step = 4; }
    };
    enqueue(job);
  }
  // 7.3: the records are folded once per event per player, from the event's
  // results rows (all of a player's arenas), in one read and two upserts. A
  // record already holding this event (last_event_id) is passed over, so a
  // retry or a restart in the middle counts nothing twice. The streak reads
  // the days played since the earliest last day among them (R19).
  async function fold(id, day, rows, identities, heldIds) {
    const ids = [...new Set(identities)];
    if (!ids.length) return;
    const recs = await persist.loadRecords(ids);
    let from = null;
    for (const r of recs.values()) if (r.last_day && (from === null || r.last_day < from)) from = r.last_day;
    const playedDays = from !== null && from < day ? await persist.playedDays(from, day) : new Set();
    const at = now();
    const folded = new Map();
    for (const who of ids) {
      const mine = rows.filter((r) => identityOfRow(r) === who);
      folded.set(who, foldRecord(recs.get(who) || newRecord(), mine, { eventId: id, day, playedDays, at, held: heldIds.has(who) }));
    }
    await persist.upsertRecords(folded);
  }
  // The end waits for the event's results to be in and its row finishing;
  // the others go in order.
  const ready = (j) => j.kind !== 'end' || !writes.some((o) => o.evId === j.evId && (o.kind === 'results' || o.kind === 'finishing'));
  async function pump() {
    if (pumping || stopped) return;
    pumping = true;
    try {
      for (;;) {
        const t = now();
        const job = writes.find((j) => j.nextAt <= t && ready(j));
        if (!job) break;
        try {
          await job.run();
          writes.splice(writes.indexOf(job), 1);
        } catch (e) {
          if (now() - job.firstAt >= GIVE_UP_MS) await giveUp(job.evId);
          else {
            job.nextAt = now() + RETRY_MS;
            reportOnce(`worldBossWrite:${job.kind}`, e);
          }
        }
      }
    } finally { pumping = false; }
  }
  async function giveUp(evId) {
    for (let i = writes.length - 1; i >= 0; i--) if (writes[i].evId === evId) writes.splice(i, 1);
    report('worldBossWrites', new Error(`event ${evId}: its results could not be saved within 24 hours and were dropped`));
    try { await persist.clearPending(evId); } catch { /* the retention sweep empties it */ }
    try { await persist.setState(evId, 'ended'); } catch { /* the next process to find it finishing ends it */ }
  }

  // ---- A guest's rows move to their account (7.4, answer 20) -----------------------------
  // Four ways in, each one move of persist.js (which says how a move is made
  // safe to repeat and to race): onDeviceAccount (a claim by an account that
  // presented a device's secret), the catch-up before every load of an
  // account's record (the record frame, and a seat's record at sitting
  // down), the carry frame (a guest account about to sign out asks for a
  // key) and a linked account's hello carrying that key (onAuth).
  //
  // A MOVE NEVER RUNS BESIDE A FOLD. The event's fold (7.3) reads its
  // players' records, works out each one's, and writes them back with an
  // upsert; a move reads records, takes one and writes another. PostgREST can
  // lock neither, so run side by side, a fold that read a guest's record just
  // before a move took it writes it back just after (the upsert makes the row
  // again), and the next catch-up adds to the account a record it already
  // holds: a fight counted twice, which 7.3 forbids. So in this process a fold
  // waits for the moves already running and a move waits for a running fold;
  // moves into one account also run one after the other. Both are rare and
  // short, so neither waits long. (Two processes overlap only for the minute
  // of a deploy; a fold there would also need a sign-in in the same second.)
  const chains = new Map();          // account id -> its last move, settled
  const moving = new Set();          // the moves running now
  let folding = null;                // the fold running now: settles when it is done
  function asMove(userId, fn) {
    const before = chains.get(userId);
    const run = (async () => {
      if (before) await before;
      while (folding) await folding;
      // Counted as running from this very turn, before fn starts, so a fold
      // that begins in between waits for it.
      const job = Promise.resolve().then(fn);
      moving.add(job);
      try { return await job; } finally { moving.delete(job); }
    })();
    const tail = run.then(noop, noop);
    chains.set(userId, tail);
    tail.then(() => { if (chains.get(userId) === tail) chains.delete(userId); });
    return run;
  }
  // A fold never starts a move: the move would wait for the fold, which
  // waits for it. So the fold catches nothing up. It needs no catch-up
  // either: a guest's rows still on a reservation hold their own counts,
  // and the next catch-up adds them to the account's record.
  async function asFold(fn) {
    while (folding) await folding;
    let done = noop;
    const mine = new Promise((r) => { done = r; });
    folding = mine;
    try {
      await Promise.allSettled([...moving]);
      return await fn();
    } finally {
      if (folding === mine) folding = null;
      done();
    }
  }
  const accountOf = (ws) => (ws && typeof ws.userId === 'string' && UUID.test(ws.userId) ? ws.userId.toLowerCase() : null);

  // 7.4 step 3: an account's rows still on a reservation it holds (a hook
  // that failed, a race) are folded in before its record is loaded. A
  // catch-up that fails is reported and the load goes on: the next one
  // catches up.
  async function catchUpFor(identity) {
    if (typeof identity !== 'string' || !identity.startsWith('u:') || !UUID.test(identity.slice(2))) return;
    const id = identity.slice(2).toLowerCase();
    try { await asMove(id, () => persist.catchUp(id)); } catch (e) { reportOnce('worldBossMove', e); }
  }

  // The record frame (5.9; the Service record): the record of the socket's
  // identity as it is now, through recordView (never its key, its id, the
  // last event folded or a carry key). A player with no record yet is shown
  // an empty one, so a page never goes on showing an earlier account's copy;
  // null when the socket has no identity, the record cannot be read, or the
  // socket became someone else meanwhile (the page then shows its own last
  // copy). PROPOSAL (plan S): one record and one carry at a time per socket;
  // a frame that comes while one is being answered is answered by it.
  const asking = { record: new WeakSet(), carry: new WeakSet() };
  async function sendRecord(ws) {
    if (asking.record.has(ws)) return;
    asking.record.add(ws);
    let identity = null;
    let rec = null;
    try {
      identity = deps.identityOf(ws);
      if (typeof identity === 'string') {
        await catchUpFor(identity);
        const got = await persist.loadRecords([identity]);
        rec = recordView(got.get(identity) || newRecord());
        if (deps.identityOf(ws) !== identity) rec = null;
      }
    } catch (e) {
      reportOnce('worldBossRecord', e);
      rec = null;
    } finally { asking.record.delete(ws); }
    if (!stopped) notice(ws, { op: 'record', rec });
  }

  // The carry frame (7.4 step 4): a guest account about to sign out (to sign
  // in to an account it cannot be linked to) asks for a key that carries its
  // World Boss rows across. Only a guest account, as its hello verified it,
  // with World Boss data gets one; anybody else is answered key null.
  async function sendCarry(ws) {
    if (asking.carry.has(ws)) return;
    asking.carry.add(ws);
    let key = null;
    try {
      const id = ws.isGuest === true ? accountOf(ws) : null;
      if (id) key = await asMove(id, () => persist.setCarry(id));
    } catch (e) {
      reportOnce('worldBossCarry', e);
      key = null;
    } finally { asking.carry.delete(ws); }
    if (!stopped) notice(ws, { op: 'carry', key: typeof key === 'string' ? key : null });
  }

  // The key comes back on the next verified hello of a LINKED account
  // (ws.wbCarry, at most 64 characters, server.js), read here once. A
  // guest's hello never takes a key (7.4: only into a linked account), and
  // leaves it where it is. persist.js refuses a key that is unknown, used,
  // expired or the account's own.
  function carryIn(ws) {
    if (!ws || ws.wbCarry === undefined || ws.wbCarry === null || ws.isGuest !== false) return;
    if (mode !== 'on' || stopped) return;
    const key = ws.wbCarry;
    ws.wbCarry = null;
    const to = accountOf(ws);
    if (!to || typeof key !== 'string' || key.length > CARRY_MAX) return;
    takeCarry(key, to, 1);
  }
  function takeCarry(key, to, n) {
    asMove(to, () => persist.takeCarry(key, to)).catch((e) => {
      if (stopped) return;
      if (n >= CARRY_TRIES) { report('worldBossCarry', e); return; }
      timers.after(CARRY_RETRY_MS, () => { takeCarry(key, to, n + 1); });
    });
  }

  // ---- Reading the lease, taking it over, resuming (5.3, 5.10) --------------------------------
  // A process that does not hold the live event reads its row every 5 s
  // (POLL_IDLE_MS away from an event): one another process holds with a
  // fresh lease is that process's (joins are told resumeIn 30 s); one whose
  // lease is free or 20 s stale is taken over, by a conditional update on the
  // lease as read. A finishing or developer-ended row whose writer has gone
  // quiet is finished from its pending.
  async function poll(force) {
    if (mode !== 'on' || polling || stopped) return;
    if (held && !held.over) return;            // the holder refreshes; it does not poll
    const t = now();
    const busyNow = !!recovering || !!elsewhere || finishingSeen || scheduler.freeze(t);
    if (!force && !busyNow && t - lastPollAt < POLL_IDLE_MS) return;
    polling = true;
    lastPollAt = t;
    try {
      const today = brisbaneDay(t);
      const rows = await persist.events([addDays(today, -2), addDays(today, -1), today, addDays(today, 1)]);
      let live = null;
      finishingSeen = false;
      for (const row of rows) {
        if (row.state === 'live') live = row;
        else if (row.state === 'finishing' || row.state === 'cancelled') {
          if (row.state === 'finishing') finishingSeen = true;
          orphan(row, now());
        }
      }
      if (live) await liveRow(live, now());
      else if (elsewhere) { elsewhere = null; broadcast(now()); }
    } catch (e) {
      reportOnce('worldBossPoll', e);
    } finally { polling = false; }
  }
  async function liveRow(row, t) {
    if (held && held.id === row.id) return;
    // This process's own lease on an event it no longer runs: one it has
    // ended, whose row is still on its way to finishing. It is never taken
    // over (that would run a finished fight again).
    if (row.owner_boot === boot && !recovering) return;
    if (recovering && recovering.row.id === row.id) {
      // Waiting to resume: the lease is kept with the snapshot as it was
      // read, so another process that takes over after this one resumes from
      // the same moment.
      if (row.owner_boot !== boot) { abandon(row, t); return; }
      try {
        if (!await persist.refresh(row.id, boot, recovering.snapshot || {})) abandon(row, now());
      } catch (e) { reportOnce('worldBossRefresh', e); }
      return;
    }
    const fresh = row.owner_boot != null && row.owner_boot !== boot && row.snapshot_at != null && t - row.snapshot_at <= STALE_MS;
    if (fresh) {
      const first = !elsewhere || elsewhere.row.id !== row.id;
      elsewhere = { row, readAt: t };
      if (first) broadcast(t);
      else countState(t);
      return;
    }
    if (!await persist.takeLease(row.id, boot, { owner_boot: row.owner_boot, snapshot_at: row.snapshot_at })) return;
    elsewhere = null;
    // Past its window (LIVE_PASSED_MS): its fight is over, and it is ended,
    // never resumed or begun again (final review S-3).
    if (pastWindow(row, t)) { endStale(row, now()); return; }
    // Never held by anyone (the process that made it live went before it
    // took the lease): nobody has fought it yet, so it begins now.
    if (row.owner_boot == null && row.snapshot == null) { begin(row, now()); return; }
    beginRecovery(row, now());
  }
  function pastWindow(row, t) {
    const from = Number.isFinite(row.started_at) ? row.started_at : row.spawn_at;
    return Number.isFinite(from) && t - from > LIVE_PASSED_MS;
  }
  // A live row past its window, whose lease this process has just taken. It
  // is ended as a developer ends a live boss (5.11, Q12): cancelled, so no
  // arena still fighting gives results or rewards and the day sets back
  // nobody's streak (playedDays reads only ended and finishing days), while
  // each joiner's day is folded. The arenas that had ended before keep their
  // results (its pending). The joiners are its pending's, its results', and
  // every seat and every player who left in its snapshot's arenas, read
  // before the cancel empties the snapshot.
  function endStale(row, t) {
    const p = isObject(row.pending) ? row.pending : null;
    const rows = p && Array.isArray(p.results) ? p.results.filter(isObject) : [];
    const joiners = new Set(p && Array.isArray(p.joiners) ? p.joiners.filter(isIdentity) : []);
    for (const x of rows) joiners.add(identityOfRow(x));
    const arenas = isObject(row.snapshot) && Array.isArray(row.snapshot.arenas) ? row.snapshot.arenas : [];
    for (const a of arenas) {
      if (!isObject(a)) continue;
      for (const list of [a.seats, a.left]) if (Array.isArray(list)) for (const x of list) if (isObject(x) && isIdentity(x.id)) joiners.add(x.id);
    }
    report('worldBossStale', new Error(`event ${row.id}: still live past its window, so it was cancelled, not resumed`));
    enqueue({
      evId: row.id, kind: 'finishing', firstAt: t,
      run: async () => {
        if (!await persist.setState(row.id, 'cancelled')) report('worldBossStale', new Error(`event ${row.id}: the row could not be cancelled (it is no longer live)`));
      },
    });
    const byArena = new Map();
    for (const x of rows) {
      if (!byArena.has(x.arena)) byArena.set(x.arena, []);
      byArena.get(x.arena).push(x);
    }
    for (const [arena, list] of byArena) enqueue({ evId: row.id, kind: 'results', arena, firstAt: t, run: async () => { await persist.insertResults(list); } });
    finishWrites({
      id: row.id, day: row.day, rows, joiners: [...joiners], cancelled: true, firstAt: t,
      heldIds: new Set(p && Array.isArray(p.held) ? p.held.filter(isIdentity) : []),
    });
  }
  // 5.10: the fight resumes 60 s after the takeover (not after boot), so a
  // process that booted earlier and takes over later still gives everyone
  // the same minute to come back. Meanwhile a join or a resume is answered
  // resumeIn and remembered, and answered for real at the resume.
  function beginRecovery(row, t) {
    recovering = { row, snapshot: isObject(row.snapshot) ? row.snapshot : null, pending: isObject(row.pending) ? row.pending : null, resumeAt: t + RESUME_MS, waiting: new Map(), cancel: null };
    const r = recovering;
    r.cancel = timers.after(RESUME_MS, () => resume(r));
    broadcast(t);
  }
  function abandon(row, t) {
    const r = recovering;
    recovering = null;
    if (r && r.cancel) r.cancel();
    if (r) for (const ws of r.waiting.keys()) notice(ws, { op: 'resumeIn', ms: HELD_ELSEWHERE_MS });
    if (row.owner_boot != null && row.owner_boot !== boot) elsewhere = { row, readAt: t };
    broadcast(t);
  }
  function resume(r) {
    if (recovering !== r || stopped) return;
    recovering = null;
    const t = now();
    const { row } = r;
    const p = r.pending && Array.isArray(r.pending.results) ? r.pending : null;
    const carried = {
      rows: p ? p.results.filter(isObject) : [],
      joiners: p && Array.isArray(p.joiners) ? p.joiners.filter((x) => typeof x === 'string') : [],
      held: p && Array.isArray(p.held) ? p.held.filter((x) => typeof x === 'string') : [],
    };
    const played = new Set();
    const mark = { voided: null, who: null };
    const done = new Set(carried.rows.map((x) => x.arena));
    let ev = null;
    if (r.snapshot) {
      try {
        ev = restoreEvent({ id: row.id, day: row.day, level: row.level, snapshot: r.snapshot, done, now: t, deps: eventDeps(played, mark) });
      } catch (e) { report('worldBossRecover', e); }
    }
    // PROPOSAL (plan S): with no snapshot to resume from (the holder went
    // before its first, or wrote one this code cannot read), the boss
    // spawns again now, fresh, rather than leave the day without its fight.
    if (!ev) ev = createEvent({ id: row.id, day: row.day, level: row.level, spawnAt: t, seed: deps.randInt(2147483647), now: t, deps: eventDeps(played, mark) });
    run(row, ev, carried, played, t, mark);
    fillPlayed(played, row.day);
    // The results carried over are written again (they may not have been
    // in before the restart; a second insert is harmless, 7.3).
    const byArena = new Map();
    for (const x of carried.rows) {
      if (!byArena.has(x.arena)) byArena.set(x.arena, []);
      byArena.get(x.arena).push(x);
    }
    for (const [arena, list] of byArena) {
      const h = held;
      enqueue({ evId: row.id, kind: 'results', arena, firstAt: row.pending_at || t, run: async () => { await persist.insertResults(list); if (h) h.confirmed.add(arena); } });
    }
    for (const [ws, msg] of r.waiting) if (ws.readyState === 1) joinOrResume(ws, msg, now());
  }
  // A finishing (or developer-ended) event that nobody here is writing: its
  // writes are made from its pending (5.10). A finishing row with no pending
  // has had them all made (or had none): it is ended. Past 24 hours its
  // writes are given up.
  function orphan(row, t) {
    if (writes.some((j) => j.evId === row.id) || (held && held.id === row.id)) return;
    const p = isObject(row.pending) ? row.pending : null;
    if (!p) {
      if (row.state === 'finishing') enqueue({ evId: row.id, kind: 'ended', run: async () => { await persist.setState(row.id, 'ended'); } });
      return;
    }
    if (row.pending_at != null && t - row.pending_at < ORPHAN_MS) return;
    const firstAt = row.pending_at != null ? row.pending_at : t;
    if (t - firstAt >= GIVE_UP_MS) { giveUp(row.id); return; }
    const rows = Array.isArray(p.results) ? p.results.filter(isObject) : [];
    const byArena = new Map();
    for (const x of rows) {
      if (!byArena.has(x.arena)) byArena.set(x.arena, []);
      byArena.get(x.arena).push(x);
    }
    for (const [arena, list] of byArena) enqueue({ evId: row.id, kind: 'results', arena, firstAt, run: async () => { await persist.insertResults(list); } });
    finishWrites({
      id: row.id, day: row.day, rows, firstAt, cancelled: p.cancelled === true || row.state === 'cancelled',
      joiners: Array.isArray(p.joiners) ? p.joiners.filter((x) => typeof x === 'string') : [],
      heldIds: new Set(Array.isArray(p.held) ? p.held : []),
    });
  }

  // ---- Frames from players (5.9) -------------------------------------------------------------
  // join and resume: to the event this process runs. While it is down and
  // waiting to resume, or while another process holds it, they are answered
  // resumeIn, the best estimate of when the fight is back: the time to the
  // resume, or 30 s while another process holds the lease (5.3).
  function joinOrResume(ws, msg, t) {
    const op = msg.op;
    // A resume of a developer's test boss (their seat there is held 60 s
    // after their connection dropped, as in any fight) goes back to it,
    // unless the live fight holds a seat for them too.
    if (op === 'resume') {
      const ident = deps.identityOf(ws);
      const T = testSeatOf(ident);
      if (T && !liveSeatOf(ident)) { T.ev.input(ws, { op: 'resume' }, t); return; }
    }
    if (recovering) {
      recovering.waiting.set(ws, op === 'join' ? { op, rack: msg.rack, skin: msg.skin } : { op });
      notice(ws, { op: 'resumeIn', ms: Math.max(0, recovering.resumeAt - t) });
      return;
    }
    // An event a developer has ended takes nobody new (5.11): a join is
    // answered as when nothing is live. A resume still reaches its arena,
    // which plays its escape.
    if (!held || held.over || (op === 'join' && held.cancelled)) {
      if (elsewhere) {
        const fresh = elsewhere.row.owner_boot != null && t - elsewhere.row.snapshot_at <= STALE_MS;
        notice(ws, { op: 'resumeIn', ms: fresh ? HELD_ELSEWHERE_MS : Math.max(0, lastPollAt + POLL_MS - t) + RESUME_MS });
      } else if (op === 'resume') notice(ws, { op: 'left', h: null, why: 'gone' });
      else out.one(ws, stateFor(ws, t));
      return;
    }
    if (op === 'resume') { held.ev.input(ws, { op: 'resume' }, t); return; }
    // 9.6: a player in a match with another human cannot leave it for the
    // fight; a match against the computer is held for them (S23's engine).
    if (deps.identityOf(ws) != null) {
      let hold = 'none';
      try { hold = engine.holdForWorldBoss(ws); } catch (e) { report('worldBossHold', e); }
      if (hold === 'busy') { notice(ws, { op: 'busy', why: 'match' }); return; }
    }
    // One fight at a time: a developer in a test boss leaves it for the
    // live one (its card comes first).
    leaveTests(ws, 'leave', t);
    held.ev.join(ws, { rack: msg.rack, skin: msg.skin }, t);
  }

  // A player whose socket now belongs to another identity (a guest signed in
  // to a linked account, or signed out) leaves the seat to the identity it
  // had (Review Focus 3).
  function identityMoved(ws, t) {
    for (const T of tests) {
      const was = T.ev.who(ws);
      if (was !== null && was !== deps.identityOf(ws)) T.ev.leave(ws, 'identity', t);
    }
    if (!held || held.over) return;
    const was = held.ev.who(ws);
    if (was !== null && was !== deps.identityOf(ws)) held.ev.leave(ws, 'identity', t);
  }
  function authChanged(ws) {
    if (!wb1(ws) || stopped) return;
    const t = now();
    if (mode === 'on') identityMoved(ws, t);
    if (mode !== 'on') return;
    const role = roleOf(ws);
    if (roles.has(ws) && roles.get(ws) === role) return;
    roles.set(ws, role);
    out.one(ws, stateFor(ws, t));
  }

  // ---- The developers' part (5.11, 2.15; S22) ---------------------------------------------
  // dev.js has checked the role and the arguments of every call below.

  // THE TEST ARENAS. A test boss is an event of its own (event.js, test:
  // true): one arena, the same fight code, private to the developer and
  // their computer tanks, never in the state frame, /health's counts or the
  // database, merged 20 s in when asked, ended when the developer leaves it
  // or after 15 minutes (event.js), and two at most at once. A socket is in
  // one fight at a time: a test boss started leaves the live fight's seat
  // and the developer's earlier test boss, and a join of the live boss
  // leaves a test one, each before the new fight's snap, so the old fight's
  // last frames (its card) come first.
  const testLive = (T) => T.ev.arenas.some((f) => LIVE_STATES.has(f.state));
  // The test event this socket holds a seat in now, or null.
  function testOf(ws) {
    for (const T of tests) if (T.ev.seated(ws)) return T;
    return null;
  }
  // The identity's test boss still being fought, from whichever of its
  // sockets: the one a crowd joins and a new start replaces.
  function ownTest(ident) {
    if (typeof ident !== 'string') return null;
    for (const T of tests) if (T.owner === ident && testLive(T)) return T;
    return null;
  }
  // The test event that holds a seat for this identity (a disconnect hold
  // included), and whether the live one does: where a resume goes back to.
  function testSeatOf(ident) {
    if (typeof ident !== 'string') return null;
    for (const T of tests) if (T.ev.arenas.some((f) => f.state !== 'closed' && f.seatOf(ident))) return T;
    return null;
  }
  const liveSeatOf = (ident) => typeof ident === 'string' && !!held && !held.over && held.ev.arenas.some((f) => f.state !== 'closed' && f.seatOf(ident));
  // The socket leaves every test arena it is in (an event that does not
  // know it does nothing): why as event.js's leave.
  function leaveTests(ws, why, t) {
    for (const T of tests) T.ev.leave(ws, why, t);
  }
  const endTest = (T, t) => { for (const f of T.ev.arenas) f.end(t); };

  function startTest(ws, { lv, mega }, t) {
    const ident = deps.identityOf(ws);
    if (typeof ident !== 'string') return { ok: false, error: 'join' };
    // Two at once at most (5.11, 5.12), not counting the developer's own,
    // which this one replaces. One that is playing its escape is not
    // fought any more and is not counted either.
    let n = 0;
    for (const T of tests) if (T.owner !== ident && testLive(T)) n++;
    if (n >= TEST_ARENAS_MAX) return { ok: false, error: 'limit' };
    // 9.6, as for the live boss: a player in a match with another human
    // cannot leave it for a fight; a match against the computer is held.
    let hold = 'none';
    try { hold = engine.holdForWorldBoss(ws); } catch (e) { report('worldBossHold', e); }
    if (hold === 'busy') return { ok: false, error: 'match' };
    if (held && !held.over) held.ev.leave(ws, 'leave', t);
    leaveTests(ws, 'leave', t);
    // Their earlier test boss still being fought on another of their
    // sockets ends as they leave it.
    const old = ownTest(ident);
    if (old) endTest(old, t);
    const boss = bossOfLevel(lv);
    const ev = createEvent({
      id: TEST_ID_BASE + (++testSeq), day: brisbaneDay(t), level: lv, spawnAt: t, seed: deps.randInt(2147483647), now: t, mega,
      deps: { ...eventDeps(new Set()), test: true },
    });
    const T = { ev, owner: ident, nextTickAt: t, nextFullAt: t, stepFailed: false };
    tests.add(T);
    if (!stopTestBeat) stopTestBeat = timers.every(BEAT_MS, testBeat);
    ev.join(ws, { rack: [...TEST_RACK], skin: 'olive' }, t);
    if (!ev.seated(ws)) {
      // Seated nowhere (the join was refused, and the socket told why): an
      // arena with nobody in it would run its 15 minutes for nobody.
      endTest(T, t);
      return { ok: false, error: 'join' };
    }
    return { ok: true, data: { lv, boss, arena: BOSSES[boss].arena, mega } };
  }
  // The test crowd (5.11): CPU 1 ... CPU n in the developer's test boss,
  // with the harness's typical profile (event.js crowd); dev.js works out
  // the size it brings the arena to.
  function crowdTest(ws, n, t) {
    const T = ownTest(deps.identityOf(ws));
    if (!T) return { ok: false, error: 'no_test' };
    return { ok: true, data: { n: T.ev.crowd(n, t) } };
  }
  // Leave test: this socket leaves its test boss, and the developer's test
  // boss still being fought on another of their sockets ends too.
  function leaveTestFor(ws, t) {
    const ident = deps.identityOf(ws);
    const was = !!testOf(ws) || !!ownTest(ident);
    leaveTests(ws, 'leave', t);
    const still = ownTest(ident);
    if (still) endTest(still, t);
    return { ok: true, data: { left: was } };
  }
  // The test events' own beat, as the live fight's (beat): each brought up to
  // now, its ticks at 5 Hz with every tank every 2 s, a fresh snap for a
  // socket that has drained; dropped once over. The beat stops with the last.
  function testBeat() {
    const t = now();
    for (const T of [...tests]) {
      const E = T.ev;
      try { E.step(t); } catch (e) {
        if (!T.stepFailed) { T.stepFailed = true; report('worldBossTestStep', e); }
      }
      if (t >= T.nextTickAt) {
        const full = t >= T.nextFullAt;
        E.ticks(t, full);
        T.nextTickAt = t + TICK_MS;
        if (full) T.nextFullAt = t + FULL_TICK_MS;
      }
      for (const ws of E.fighters()) if (out.drained(ws)) E.resnap(ws, t);
      if (E.over(t)) tests.delete(T);
    }
    // The live fight's beat sweeps the slow sockets (5.12); with none, this
    // one does.
    if (!held || held.over) out.sweep();
    if (!tests.size && stopTestBeat) { stopTestBeat(); stopTestBeat = null; }
  }

  // END THE LIVE BOSS (5.11; Q12). Every arena still being fought ends now
  // with the escape look, and no new one opens; nothing of those arenas is
  // written (no results, no records but the day) and nobody gets rewards
  // (liveOut). The row goes cancelled at once, which also ends the lease (a
  // cancelled row is nobody's to take over), and then its pending holds the
  // joiners, so their day is folded (Q12) even if this process stops before
  // the end. An arena that had already ended on its own keeps its results.
  // Only the process that runs the fight can end it: another (whose fight
  // is held elsewhere, or down and waiting to resume) answers elsewhere, and
  // the developer asks again in a moment.
  function endLive(t) {
    const h = held;
    if (!h || h.over || h.cancelled) return { ok: false, error: recovering || elsewhere ? 'elsewhere' : 'none' };
    const voided = new Set();
    let players = 0;
    for (const f of h.ev.arenas) {
      if (!LIVE_STATES.has(f.state)) continue;
      h.voided.add(f.idx);
      const seats = f.seats();
      players += seats.length;
      for (const s of seats) voided.add(s.id);
      for (const l of f.left) voided.add(l.id);
    }
    h.cancelled = true;
    // Before the ends, so their cards are caught.
    h.mark.voided = voided;
    for (const f of h.ev.arenas) if (h.voided.has(f.idx)) f.end(t);
    const job = { evId: h.id, kind: 'finishing', step: 1 };
    job.run = async () => {
      if (job.step === 1) {
        const there = await persist.setState(h.id, 'cancelled');
        h.cancelWritten = true;
        job.step = there ? 2 : 3;
        if (!there) report('worldBossEndLive', new Error(`event ${h.id}: the row could not be cancelled (it is no longer live or finishing)`));
      }
      if (job.step === 2) { await persist.finish(h.id, pendingOf(h)); job.step = 3; }
    };
    enqueue(job);
    broadcast(t);
    return { ok: true, data: { arenas: h.voided.size, players } };
  }

  // MOVE THE NEXT SPAWN (5.11): the scheduler's move, its range and its
  // refusal once the 5-minute alert is out (schedule.js). A spawn moved is
  // told to every player's timer at once. The spawn before it is read for
  // dev.js's 8-hour warning: the moved one lies in its own Brisbane day,
  // and any spawn under 8 hours before it is the day before's.
  async function moveSpawn(at) {
    const result = await scheduler.move(at, now());
    if (result !== 'ok') return { result, prevSpawnAt: null };
    broadcast(now());
    let prevSpawnAt = null;
    try {
      const [prev] = await persist.events([addDays(brisbaneDay(at), -1)]);
      if (prev && Number.isFinite(prev.spawn_at)) prevSpawnAt = prev.spawn_at;
    } catch (e) { reportOnce('worldBossDev', e); }
    return { result, prevSpawnAt };
  }

  // THE TEST ALERT (5.11, 8.4): either text to the developer's own devices
  // (alerts.js sendTest: those with World Boss alerts on, quiet hours
  // ignored, tag cc-wb-test). The mega text names the mega form of the boss
  // live now, else of the next one, as the real alert would; the reply says
  // what was sent (Plan C's C20 shows data.text) and to how many devices.
  async function testAlert(ws, kind) {
    const id = accountOf(ws);
    if (!alerts || !id) return { ok: false, error: 'unavailable' };
    const live = liveNow(now());
    const nx = nextRow();
    const boss = bossOfLevel(live ? live.lv : nx ? nx.level : 1) || 'cratermaw';
    const megaName = BOSSES[boss].mega;
    const copy = kind === 'mega' ? COPY.mega(megaName) : COPY.five;
    const stats = await alerts.sendTest(id, kind, megaName);
    return { ok: true, data: { kind, title: copy.title, body: copy.body, text: `${copy.title} - ${copy.body}`, ...stats } };
  }

  // THE SERVER STATUS (5.11): for developers only (dev.js; it carries the
  // next spawn's level and arena). The lag and the room cap are server.js's
  // and the room engine's, null when not handed in.
  function statusNow() {
    const t = now();
    const nx = nextRow();
    const mem = process.memoryUsage();
    const st = out.stats();
    let sockets = 0;
    for (const ws of deps.sockets()) if (ws && ws.readyState === 1) sockets++;
    let testArenas = 0;
    for (const T of tests) if (testLive(T)) testArenas++;
    const b = nx ? bossOfLevel(nx.level) : null;
    // An optional reading (called on its own object), or null when it is
    // not handed in, throws, or is not a number.
    const ask = (from, name) => {
      if (typeof from[name] !== 'function') return null;
      try { const v = from[name](); return Number.isFinite(v) ? v : null; } catch { return null; }
    };
    return {
      state: stateWord(), sockets, players: countNow(t), arenas: arenasNow(), testArenas,
      rssMB: Math.round(mem.rss / 1048576), heapMB: Math.round(mem.heapUsed / 1048576), lagP99Ms: ask(deps, 'lagP99Ms'),
      outboundMB: st.outboundMB, roomCap: ask(engine, 'roomCap'), roomCapOffset: roomOffset,
      pushesQueued: alerts ? alerts.queued() : 0, writesPending: writes.length, migration: verdictWord,
      next: nx ? { at: nx.spawn_at, lv: nx.level, boss: b, arena: b ? BOSSES[b].arena : null } : null,
      freeze: { on: freezeNow(t), from: nx ? nx.spawn_at - 30 * MINUTE : null },
    };
  }

  // ---- What server.js calls ------------------------------------------------------------------
  return Object.freeze({
    // Boot: unconfigured runs nothing, and off only the retention sweep;
    // otherwise the probe, and the module comes on as soon as it says ok
    // (at once, or within a minute of the migration).
    async start() {
      if (started) return;
      started = true;
      // 7.5 WHILE OFF (final review S-2): WORLD_BOSS=off is the kill switch,
      // and a row it leaves live must still give up its player data within
      // 24 hours. So with a database the sweep runs, at boot and once a day,
      // and nothing else does: no probe, no schedule, no alert, no event. A
      // sweep that fails (the migration not applied, the database away) is
      // reported, and is otherwise nothing.
      if (mode === 'off' && typeof deps.rest === 'function') {
        persist = createPersist({ rest: deps.rest, now, report: (kind, e) => report(kind, e) });
        stops.push(timers.every(SWEEP_MS, sweep));
        await sweep();
        return;
      }
      if (mode !== 'migration_missing') return;
      persist = createPersist({ rest: deps.rest, now, report: (kind, e) => report(kind, e) });
      if (typeof deps.sendToDevice === 'function') alerts = createAlerts({ rest: deps.rest, sendToDevice: deps.sendToDevice, now, report: (kind, e) => report(kind, e) });
      await probeOnce();
      if (mode === 'migration_missing' && !stopped) stopProbe = timers.every(PROBE_MS, () => { probeOnce(); });
      if (stopProbe) stops.push(stopProbe);
    },

    // Every {type: 'wb'} frame of a wb1 socket. Off, or before the
    // migration, each is answered with state on false and nothing else.
    route(ws, msg) {
      if (!wb1(ws) || stopped || !msg || typeof msg !== 'object') return;
      const t = now();
      if (mode !== 'on') { out.one(ws, stateFrame({ on: false, next: null, live: null, now: t })); return; }
      const op = msg.op;
      if (op === 'ping') { notice(ws, { op: 'pong', c: Number.isFinite(msg.c) ? msg.c : null, now: t }); return; }
      // The budgets (BUDGETS). A socket with no identity yet is answered noid
      // (or the state) with no snap and no request, so only an identity's
      // join or resume spends: a first join that has its name claimed first
      // is two frames, and the first costs nothing.
      if (op === 'join' || op === 'resume') {
        if (deps.identityOf(ws) != null && !spend(ws, 'seat', t)) { notice(ws, { op: 'busy', why: 'limit' }); return; }
        joinOrResume(ws, msg, t);
        return;
      }
      if (op === 'leave') {
        if (recovering) recovering.waiting.delete(ws);
        if (held && !held.over) held.ev.leave(ws, 'leave', t);
        leaveTests(ws, 'leave', t);
        return;
      }
      if (op === 'fire' || op === 'drive' || op === 'aim') {
        if (op !== 'fire' && !allow(ws, op, t)) return;
        const T = testOf(ws);
        if (T) T.ev.input(ws, msg, t);
        else if (held && !held.over) held.ev.input(ws, msg, t);
        // A fire with the fight down here: the player is shown the restart
        // notice and resumes (Plan C's busy recovering).
        else if (op === 'fire' && (recovering || elsewhere)) notice(ws, { op: 'busy', why: 'recovering' });
        return;
      }
      if (op === 'record') {
        if (!spend(ws, 'record', t)) { notice(ws, { op: 'record', rec: null }); return; }
        sendRecord(ws).catch((e) => report('worldBossRecord', e));
        return;
      }
      if (op === 'carry') {
        if (!spend(ws, 'carry', t)) { notice(ws, { op: 'carry', key: null }); return; }
        sendCarry(ws).catch((e) => report('worldBossCarry', e));
        return;
      }
      // The Developer menu (5.11): dev.js checks who asks, on every frame.
      if (op === 'dev') dev.handle(ws, msg);
    },

    // 5.2: every wb1 hello is sent the state at once, with or without a
    // token. After the hello's account is verified the state is sent again
    // only if the developer role changed (onAuth), and a sign-in or out
    // mid-fight leaves the seat to the identity it was. A linked account's
    // verified hello may also bring a guest account's carry key (7.4).
    onHello(ws) {
      if (!wb1(ws) || stopped) return;
      roles.set(ws, mode === 'on' ? roleOf(ws) : null);
      out.one(ws, stateFor(ws, now()));
    },
    onAuth(ws) {
      authChanged(ws);
      carryIn(ws);
    },
    onSignOut(ws) { authChanged(ws); },
    // A socket that closed keeps its seat 60 s (2.18).
    onClose(ws) {
      const t = now();
      if (recovering) recovering.waiting.delete(ws);
      if (held && !held.over) held.ev.leave(ws, 'close', t);
      if (lastEvent) lastEvent.ev.leave(ws, 'close', t);
      leaveTests(ws, 'close', t);
      out.forget(ws);
    },
    // A socket that creates or joins a room, or starts a squad match, leaves
    // its arena; its seat goes (5.2).
    leaveFor(ws, why) {
      if (why !== 'room' && why !== 'squad') throw new RangeError(`worldBoss leaveFor: why is room or squad, not ${String(why)}`);
      const t = now();
      if (recovering) recovering.waiting.delete(ws);
      if (held && !held.over) held.ev.leave(ws, why, t);
      leaveTests(ws, why, t);
    },
    // In the live fight, or a developer's test boss (9.6: a squad member in
    // a fight is not ready).
    inFight(ws) { return (!!held && !held.over && held.ev.seated(ws)) || !!testOf(ws); },
    // Report and Block on a score card (5.9): a handle of an arena of this
    // event, or of the last one for 30 minutes after its end. id is the
    // account id, or null for a player with no account (who can be reported
    // but not blocked); shown is the name the card showed.
    resolveWbHandle(ws, q) {
      if (!q || typeof q !== 'object' || typeof q.h !== 'string' || !Number.isInteger(q.arena) || !Number.isSafeInteger(q.ev)) return null;
      const t = now();
      for (const e of [held, lastEvent]) {
        if (!e || e.id !== q.ev) continue;
        const r = e.ev.resolveHandle({ arena: q.arena, h: q.h }, t);
        if (r) return { id: r.identity.startsWith('u:') ? r.identity.slice(2) : null, shown: r.shown == null ? null : r.shown, fight: `wb ${q.ev}/${q.arena}` };
      }
      return null;
    },
    // server/reservations.js's hook (7.4): a verified account presented the
    // secret of a device's row with no account on it, so the World Boss rows
    // kept against that row move to the account. It never throws: a move
    // that fails is reported, and the next claim, or the account's next
    // catch-up, makes it again. Nothing runs while the module is not on.
    async onDeviceAccount(devId, userId) {
      const id = typeof devId === 'string' && /^[1-9][0-9]{0,15}$/.test(devId) ? Number(devId) : devId;
      const to = typeof userId === 'string' && UUID.test(userId) ? userId.toLowerCase() : null;
      if (mode !== 'on' || stopped || !(Number.isSafeInteger(id) && id > 0) || !to) return;
      try { await asMove(to, () => persist.moveGuest(id, to)); } catch (e) { reportOnce('worldBossMove', e); }
    },

    // /health's worldBoss (5.13). The level is here only while an event is
    // live (house rule 28); nextSpawnAt is ISO 8601 UTC or null (R14).
    health() {
      const t = now();
      const live = liveNow(t);
      const nx = nextRow();
      const st = out.stats();
      return {
        state: stateWord(),
        nextSpawnAt: nx ? new Date(nx.spawn_at).toISOString() : null,
        freeze: freezeNow(t),
        arenas: arenasNow(),
        players: live ? live.players : 0,
        level: live ? live.lv : undefined,
        snapshotAgeS: snapshotAge(t),
        framesSkipped: st.framesSkipped,
        socketsDetached: st.socketsDetached,
        outboundMB: st.outboundMB,
        roomCapOffset: roomOffset,
        pushesQueued: alerts ? alerts.queued() : 0,
        writesPending: writes.length,
      };
    },
    // /health's supabaseWorldBoss: the probe's verdict, in supabaseNames'
    // words.
    verdict() { return verdictWord; },
    // The developers' server status (5.11; dev.js sends it, to developers
    // only: it carries the next spawn's level and arena).
    status() { return statusNow(); },

    // SIGTERM (5.2, 5.3): the final snapshot and the lease released in ONE
    // request, so the other process takes over at once instead of waiting
    // 20 s for the lease to go stale. server.js waits for it at most 1.5 s
    // (S23). Nothing runs after it.
    async shutdown() {
      if (stopped) return;
      stopped = true;
      for (const stop of stops) stop();
      // The test arenas are never written (5.11): they simply stop.
      if (stopTestBeat) { stopTestBeat(); stopTestBeat = null; }
      const h = held;
      const r = recovering;
      if (h && h.stopBeat) h.stopBeat();
      if (r && r.cancel) r.cancel();
      try {
        if (h && !h.over) await persist.release(h.id, boot, h.ev.snapshot(now(), { owner: boot }));
        else if (r) await persist.release(r.row.id, boot);
      } catch (e) { report('worldBossRelease', e); }
    },
  });

  // ---- /health's words -------------------------------------------------------------------
  function stateWord() {
    if (mode !== 'on') return mode;
    if (recovering) return 'recovering';
    if ((held && !held.over) || elsewhere) return 'live';
    if (writes.some((j) => j.kind === 'finishing' || j.kind === 'end' || j.kind === 'ended') || finishingSeen) return 'finishing';
    return 'scheduled';
  }
  function freezeNow(t) {
    if (mode !== 'on' || !scheduler) return false;
    return scheduler.freeze(t) || !!(held && !held.over) || !!recovering || !!elsewhere || writes.some((j) => j.kind === 'finishing' || j.kind === 'end');
  }
  function arenasNow() {
    let n = 0;
    if (held && !held.over) { for (const f of held.ev.arenas) if (f.state !== 'closed') n++; return n; }
    const snap = recovering ? recovering.snapshot : elsewhere ? elsewhere.row.snapshot : null;
    if (snap && Array.isArray(snap.arenas)) for (const a of snap.arenas) if (a && LIVE_STATES.has(a.state)) n++;
    return n;
  }
  function snapshotAge(t) {
    if (held && !held.over) return held.snapshotAt === null ? null : Math.round((t - held.snapshotAt) / 1000);
    const row = recovering ? recovering.row : elsewhere ? elsewhere.row : null;
    return row && Number.isFinite(row.snapshot_at) ? Math.round((t - row.snapshot_at) / 1000) : null;
  }
}
