// The World Boss's Developer backend (Plan S task S22; spec 2.15 and 5.11;
// owner answers 31, 34 and 35, and Q12).
//
// The Developer menu in Bay controls sends {type: 'wb', op: 'dev', cmd, ...}
// frames, and this file answers them. It decides two things and leaves
// everything else to the runtime (index.js), which holds the events, the
// schedule and the alerts:
//   - WHO may send them. A socket is a developer only when its hello verified
//     a LINKED account (isGuest === false) whose id is in WB_DEV_IDS; App
//     Review's account, in WB_REVIEW_IDS, may start a test boss and its crowd
//     and nothing else (so a reviewer can see a fight on demand without
//     being able to move or end the real one, 10.4). The ids live only in
//     Render's environment, never in the repository (house rule 27), and are
//     read in server.js alone. The role is worked out again on EVERY frame,
//     from the sets as they are then, never kept from the hello: a guest
//     session that once carried a listed id, or an id taken out of the list,
//     gets nothing more from the next frame on;
//   - WHAT each command may ask: its arguments in their spec ranges, ten
//     frames a minute a socket, and the reply, {type: 'wb', op: 'dev', cmd,
//     ok, error?, data?, warn?} (Plan C's C20 reads it).
//
// The commands (5.11):
//   testBoss {lv 1-5, mega}   a private arena for the developer, any level,
//                             merged 20 s in when mega is set; it never
//                             counts and ends when they leave or after 15
//                             minutes; two at once at most (error 'limit');
//   testCrowd {n 0-49}        CPU 1 ... CPU n in that arena; the reply's size
//                             is what the arena becomes once they fire;
//   leaveTest                 the developer leaves their test arena;
//   status                    the server's numbers, with the next spawn's
//                             level and arena, labelled for the developer;
//   moveSpawn {at}            the next spawn moved to `at` (server ms), until
//                             its 5-minute alert is out; warns of the 8-hour
//                             gap without enforcing it;
//   endLive                   the live boss ends now as an escape, with no
//                             results and no rewards, the day still counted
//                             for its joiners' streaks (Q12);
//   testAlert {kind}          the 5-minute or the mega text to the
//                             developer's own devices only.
// Both spawn controls ask the developer to confirm on their screen first
// (2.15); the server takes the frame as the confirmation.
//
// The errors: 'forbidden' (not a developer, or App Review asking for more
// than its two), 'slow_down' (more than ten frames in a minute), 'input' (an
// argument outside its spec range or of the wrong kind), 'unknown' (no such
// command), and the runtime's own: 'limit', 'match', 'join', 'no_test',
// 'range', 'alert_sent', 'none', 'elsewhere', 'unavailable' and 'failed'.
//
// parseIds(raw) -> Set<string>, and createDev({ devIds, reviewIds, runtime,
// now }) -> { role(ws), handle(ws, msg) }. runtime is index.js's:
//   send(ws, frame)                     a frame to the socket;
//   report(kind, err)                   reportServerError;
//   testBoss(ws, {lv, mega}), testCrowd(ws, n), leaveTest(ws), endLive()
//                                       -> {ok, error?, data?};
//   status()                            -> the server's numbers;
//   moveSpawn(at)                       -> promise of {result: 'ok' |
//                                       'alert_sent' | 'range', prevSpawnAt
//                                       (the spawn before it, server ms, or
//                                       null)};
//   testAlert(ws, kind)                 -> promise of {ok, error?, data?}.
// now() is the time in milliseconds; the file reads no clock of its own.

import { ARENA_CAP, MEGA_AT } from '../../public/wb/wb-const.js';

// An account id's shape (a UUID, any case): anything else in the list is a
// typo or a stray, never an account, and is left out. A pattern, not an id:
// no account id is ever written in the repository (house rule 27).
const ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The spec's values (5.11, 2.15, 4.2, 5.3).
const PER_MINUTE = 10;              // dev frames a socket may send in a minute
const MINUTE_MS = 60 * 1000;
const LEVELS_MAX = 5;
const CROWD_MAX = ARENA_CAP - 1;    // 0-49 computer tanks: with the developer, one arena
const GAP_MS = 8 * 60 * 60 * 1000;  // spawns at least 8 hours apart (5.3): warned of here
const LABEL = 'PLAYERS CANNOT SEE THIS';
// The boss's size by the players active at once (4.2, fight.js sizeFor): S
// for 1-4, M from 5, L from 10, and from 15 the merge into the mega form,
// which the Developer menu shows as MEGA (2.15).
const SIZE_M = 5;
const SIZE_L = 10;
const sizeFor = (players) => (players >= MEGA_AT ? 'MEGA' : players >= SIZE_L ? 'L' : players >= SIZE_M ? 'M' : 'S');

const COMMANDS = new Set(['testBoss', 'testCrowd', 'leaveTest', 'status', 'moveSpawn', 'endLive', 'testAlert']);
// App Review's commands (5.11): a private fight that never counts, and
// nothing that reads the server or touches the real boss.
const REVIEW_COMMANDS = new Set(['testBoss', 'testCrowd', 'leaveTest']);
const RUNTIME = ['send', 'report', 'testBoss', 'testCrowd', 'leaveTest', 'status', 'moveSpawn', 'endLive', 'testAlert'];
// A command name is echoed back at most this long.
const CMD_MAX = 32;

// parseIds(raw): WB_DEV_IDS or WB_REVIEW_IDS as Render holds it, comma-
// separated account ids. Each is trimmed and lower-cased (Supabase writes
// ids in lower case, and a socket's userId is compared in lower case), and
// anything that is not an id's shape is ignored. Unset or empty: none.
export function parseIds(raw) {
  const out = new Set();
  if (typeof raw !== 'string') return out;
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (ID_SHAPE.test(id)) out.add(id);
  }
  return out;
}

export function createDev({ devIds, reviewIds, runtime, now } = {}) {
  if (!(devIds instanceof Set) || !(reviewIds instanceof Set)) throw new TypeError('createDev: devIds and reviewIds are Sets of account ids (parseIds)');
  if (!runtime || typeof runtime !== 'object') throw new TypeError('createDev: runtime is index.js\'s developer facade');
  for (const f of RUNTIME) if (typeof runtime[f] !== 'function') throw new TypeError(`createDev: runtime.${f} is required, a function`);
  if (typeof now !== 'function') throw new TypeError('createDev: now is a function answering the time in milliseconds');

  // The frames each socket sent in the last minute (their times): the
  // eleventh within a minute is answered slow_down and not counted, so a
  // socket that keeps sending still gets ten a minute through.
  const sent = new WeakMap();
  function allow(ws, t) {
    let list = sent.get(ws);
    if (!list) { list = []; sent.set(ws, list); }
    while (list.length && list[0] <= t - MINUTE_MS) list.shift();
    if (list.length >= PER_MINUTE) return false;
    list.push(t);
    return true;
  }

  // role(ws): 'dev', 'review' or null, from the sets as they are now. A
  // listed id on a guest account (isGuest true, or not known to be false) is
  // nobody: a guest's id is not an account the owner chose (5.11). An id in
  // both lists is a developer.
  function role(ws) {
    if (!ws || typeof ws.userId !== 'string' || ws.isGuest !== false) return null;
    const id = ws.userId.toLowerCase();
    if (devIds.has(id)) return 'dev';
    if (reviewIds.has(id)) return 'review';
    return null;
  }

  const reply = (ws, cmd, body) => runtime.send(ws, { type: 'wb', op: 'dev', cmd, ...body });
  const fail = (ws, cmd, error) => reply(ws, cmd, { ok: false, error });
  // A runtime answer as the reply carries it: ok, and error or data when
  // there is one.
  const pass = (ws, cmd, r) => {
    const body = { ok: !!(r && r.ok) };
    if (r && r.error) body.error = r.error;
    if (r && r.data !== undefined) body.data = r.data;
    reply(ws, cmd, body);
  };
  // A request that failed (the database did not answer, the push send threw)
  // is answered failed and reported; the developer may try again.
  const failed = (ws, cmd, e) => {
    try { runtime.report('worldBossDev', e instanceof Error ? e : new Error(String(e))); } catch { /* a reporter that throws must not stop the reply */ }
    fail(ws, cmd, 'failed');
  };

  // handle(ws, msg): one dev frame. The rate first, so a socket that floods
  // the server costs it no more than a count; then the role, then the
  // command and its arguments.
  function handle(ws, msg) {
    const cmd = msg && typeof msg.cmd === 'string' ? msg.cmd.slice(0, CMD_MAX) : null;
    if (!allow(ws, now())) { fail(ws, cmd, 'slow_down'); return; }
    const r = role(ws);
    if (r === null || (r === 'review' && !REVIEW_COMMANDS.has(cmd))) { fail(ws, cmd, 'forbidden'); return; }
    if (!COMMANDS.has(cmd)) { fail(ws, cmd, 'unknown'); return; }
    try { run(ws, cmd, msg); } catch (e) { failed(ws, cmd, e); }
  }

  function run(ws, cmd, msg) {
    if (cmd === 'testBoss') {
      const { lv } = msg;
      const mega = msg.mega === undefined ? false : msg.mega;
      if (!(Number.isInteger(lv) && lv >= 1 && lv <= LEVELS_MAX) || typeof mega !== 'boolean') { fail(ws, cmd, 'input'); return; }
      pass(ws, cmd, runtime.testBoss(ws, { lv, mega }));
      return;
    }
    if (cmd === 'testCrowd') {
      const { n } = msg;
      if (!(Number.isInteger(n) && n >= 0 && n <= CROWD_MAX)) { fail(ws, cmd, 'input'); return; }
      const got = runtime.testCrowd(ws, n);
      if (!got || !got.ok) { pass(ws, cmd, got); return; }
      // The size is the arena's once the crowd has fired: the computer
      // tanks it now has, and the developer.
      const k = got.data && Number.isInteger(got.data.n) ? got.data.n : n;
      reply(ws, cmd, { ok: true, data: { n: k, size: sizeFor(k + 1) } });
      return;
    }
    if (cmd === 'leaveTest') { pass(ws, cmd, runtime.leaveTest(ws)); return; }
    if (cmd === 'status') {
      // Only a developer reaches this (App Review is refused above): it
      // carries the next spawn's level and arena, which no player may see
      // before the spawn (answer 7), so it says so on the screen.
      reply(ws, cmd, { ok: true, data: { ...runtime.status(), label: LABEL } });
      return;
    }
    if (cmd === 'moveSpawn') {
      const { at } = msg;
      if (!Number.isFinite(at)) { fail(ws, cmd, 'input'); return; }
      Promise.resolve(runtime.moveSpawn(at)).then((m) => {
        if (!m || m.result !== 'ok') { fail(ws, cmd, m && (m.result === 'alert_sent' || m.result === 'range') ? m.result : 'failed'); return; }
        const body = { ok: true, data: { at } };
        // 5.11: the 8-hour gap is not enforced but shown as a warning, from
        // the spawn before the moved one.
        if (Number.isFinite(m.prevSpawnAt) && at - m.prevSpawnAt < GAP_MS) body.warn = 'gap';
        reply(ws, cmd, body);
      }, (e) => failed(ws, cmd, e));
      return;
    }
    if (cmd === 'endLive') { pass(ws, cmd, runtime.endLive()); return; }
    // testAlert
    const { kind } = msg;
    if (kind !== '5min' && kind !== 'mega') { fail(ws, cmd, 'input'); return; }
    Promise.resolve(runtime.testAlert(ws, kind)).then((a) => pass(ws, cmd, a), (e) => failed(ws, cmd, e));
  }

  return Object.freeze({ role, handle });
}
