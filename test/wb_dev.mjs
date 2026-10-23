// wb_dev: the World Boss's Developer backend, headless (Plan S task S22;
// spec 2.15 and 5.11; owner answers 31, 34 and 35, and Q12).
//
// server/worldboss/dev.js answers the Developer menu's frames ({type: 'wb',
// op: 'dev', cmd, ...}): who may send them (a LINKED account whose id is in
// WB_DEV_IDS, or in WB_REVIEW_IDS for App Review's two commands), checked on
// every frame; ten a minute a socket; and what each command asks of the
// runtime (server/worldboss/index.js), which runs the test arenas, moves the
// spawn, ends the live boss and sends the test alert.
//
// Two ways in, as wb_recovery and wb_alerts have them:
//   - createDev itself, over a stand-in runtime, where the rule is dev.js's
//     own: the id list and its reload, the roles, the size a crowd reaches;
//   - the runtime as server.js builds it (createWorldBoss), with stand-in
//     sockets that declared wb1, the in-memory PostgREST (test/wb/fake-
//     rest.mjs), the stub boss script and a virtual clock whose timers fire
//     in time order, so a test boss, its crowd, a spawn move, a developer's
//     end and a test alert run for real. No case reaches any database (house
//     rule 25) or any push service.
//
// Every id is the synthetic shape house rule 27 allows, and every value the
// spec gives (the label, the 8 hours, the 15 minutes, the 20 s, the two test
// arenas, 0-49, ten a minute, S / M / L / MEGA) is written here from the
// spec, not read from the module, so a module that drifted from the spec
// fails here rather than agreeing with itself.
//
// The case labels and their count (9) are the plan's.
import { readFileSync } from 'node:fs';
import { makeSuite, makeClock, KIT_RACK } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { newRecord } from '../server/worldboss/score.js';
import { brisbaneDay } from '../server/worldboss/schedule.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { ENTRANCE_MS, ESCAPE_MS } from '../public/wb/wb-const.js';

// dev.js and index.js are loaded inside the cases, so that before dev.js
// exists every case fails on its own line rather than the whole suite on the
// import.
const DEV = new URL('../server/worldboss/dev.js', import.meta.url);
const INDEX = new URL('../server/worldboss/index.js', import.meta.url);
let M = null;
async function need() {
  if (!M) M = await import(DEV);
  return M;
}

const t = makeSuite('wb_dev');
const { ok, eq } = t;

const SEC = 1000;
const MIN = 60 * SEC;
const H = 60 * MIN;
const BEAT = 45;                   // the runtime steps its fights on the drive beat
const BOOT = 'bootDDDDDDDDDDDD';
const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));

// Ids in the one synthetic shape house rule 27 allows: n is 1-255 (hex NN).
const UUID = (n) => `00000000-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`;
const ID = (n) => `u:${UUID(n)}`;
const DEV1 = 0xd1, DEV2 = 0xd2, DEV3 = 0xd3, REVIEW = 0xe1;

// The spec's values (5.11, 2.15).
const LABEL = 'PLAYERS CANNOT SEE THIS';
const TEST_MS = 15 * MIN;          // a test arena ends after 15 minutes
const MERGE_AT_MS = 20 * SEC;      // the Mega form toggle's forced merge
const GAP_MS = 8 * H;              // the 8-hour gap, warned of, not enforced
// The size a test arena reaches once its crowd fires (2.15, 4.2): by the
// players, the developer included.
const SIZE = (players) => (players >= 15 ? 'MEGA' : players >= 10 ? 'L' : players >= 5 ? 'M' : 'S');
// The spec's copy (8.4), word for word.
const FIVE = { title: 'World Boss in 5 minutes', body: 'Tap to get ready. The level stays secret until it spawns.' };
const MEGA = (name) => ({ title: 'MEGA World Boss!', body: `It fused into the ${name}. Join before it escapes.` });

const JOIN = { op: 'join', rack: [...KIT_RACK], skin: 'olive' };
// A Cannon shell lobbed a short way out (fight-event's poke): an accepted
// fire, so the player counts as active, whatever it hits.
const POKE = { op: 'fire', w: 'cannon', a: 600, p: 8 };
const settle = () => new Promise((r) => setImmediate(r));
async function drain() { for (let i = 0; i < 30; i++) await settle(); }
const named = (n) => `Tank ${String(n).padStart(2, '0')}`;
const ofOp = (ws, op) => ws.got.filter((f) => f.op === op);
const lastOf = (ws, op) => ofOp(ws, op).pop();
// The last dev reply a socket was sent for a command.
const answer = (ws, cmd) => ws.got.filter((f) => f.op === 'dev' && f.cmd === cmd).pop();
// A Brisbane wall-clock moment (UTC+10, no daylight saving, 5.3) on a day.
const bne = (day, hh, mm = 0) => Date.parse(`${day}T00:00:00Z`) + ((hh - 10) * 60 + mm) * MIN;
const DAY0 = '2026-11-02';

// ---- A world: one database, one clock, and the timers on it -----------------------------
// run(ms) fires every live timer due in the next ms, in time order (in the
// order they were set, at one moment), and lets each one's requests settle
// before the next fires; it leaves the clock ms on (wb_recovery's world).
function world(t0) {
  const clock = makeClock(t0);
  const fake = createFakeRest({ now: clock.now });
  const W = { clock, fake, reports: [], timers: [], seq: 0 };
  W.timersOf = (owner) => {
    const add = (ms, fn, every) => {
      if (!(Number.isFinite(ms) && ms > 0) || typeof fn !== 'function') throw new TypeError('a timer is ms above 0 and a function');
      const e = { at: clock.now() + ms, ms: every ? ms : 0, fn, owner, seq: W.seq++, live: true };
      W.timers.push(e);
      return () => { e.live = false; };
    };
    return { every: (ms, fn) => add(ms, fn, true), after: (ms, fn) => add(ms, fn, false) };
  };
  W.run = async (ms) => {
    const end = clock.now() + ms;
    for (;;) {
      let next = null;
      for (const e of W.timers) if (e.live && e.at <= end && (!next || e.at < next.at || (e.at === next.at && e.seq < next.seq))) next = e;
      if (!next) break;
      if (next.at > clock.now()) clock.advance(next.at - clock.now());
      if (next.ms) next.at += next.ms; else next.live = false;
      try { next.fn(); } catch (e) { W.reports.push(['a timer threw', String((e && e.stack) || e)]); }
      await settle();
      if (W.timers.length > 4096) W.timers = W.timers.filter((e) => e.live);
    }
    if (end > clock.now()) clock.advance(end - clock.now());
    await drain();
  };
  W.live = (owner) => W.timers.filter((e) => e.live && (!owner || e.owner === owner));
  return W;
}
const user = (W, n) => { if (!W.fake.tables.auth_users.some((u) => u.id === UUID(n))) W.fake.tables.auth_users.push({ id: UUID(n) }); };

// One server process: the runtime as server.js builds it (S23). Its requests
// are kept in calls; its device sends in sends (each answered ok); gate(method,
// path, body), when set, is waited for before a request is passed on, so a
// case can hold one in flight, and fail(...) when it answers true makes the
// request fail (503) as a database that refuses it would. sock() is
// a socket that has said hello, its account verified as given (userId,
// isGuest); account(n) is the linked account NN's socket, its row in
// auth.users made. dev(ws, cmd, args) sends a Developer frame.
async function proc(W, { env = {} } = {}) {
  const { createWorldBoss } = await import(INDEX);
  const p = { socks: [], who: new Map(), names: new Map(), caps: [], calls: [], sends: [], draw: 7, gate: null, fail: null };
  const rest = async (method, path, body, prefer) => {
    if (p.gate) await p.gate(method, path, body);
    p.calls.push({ method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), at: W.clock.now() });
    if (p.fail && p.fail(method, path, body)) { await null; return { ok: false, status: 503, code: null, data: null }; }
    return W.fake.rest(method, path, body, prefer);
  };
  p.wb = createWorldBoss({
    now: W.clock.now, rest,
    sendToDevice: async (row, payload, opts) => {
      p.sends.push({ endpoint: row.endpoint, payload: JSON.parse(JSON.stringify(payload)), opts: JSON.parse(JSON.stringify(opts)), at: W.clock.now() });
      await null;
      return 'ok';
    },
    report: (kind, err) => W.reports.push([kind, (err && err.message) || String(err)]),
    randInt: (n) => { p.draw = (p.draw * 48271) % 2147483647; return p.draw % n; },
    timers: W.timersOf(p),
    identityOf: (ws) => (p.who.has(ws) ? p.who.get(ws) : null),
    nameOf: (ws) => (p.names.has(ws) ? p.names.get(ws) : null),
    squadOf: () => null,
    blockedBy: async () => new Set(),
    engine: { holdForWorldBoss: () => 'none', setRoomCapOffset: (n) => p.caps.push(n), roomCap: () => 240 },
    lagP99Ms: () => 12.5,
    env: { WORLD_BOSS: undefined, WB_DEV_IDS: '', WB_REVIEW_IDS: '', WB_TEST_SPAWN_AT: undefined, SB_HOST: '127.0.0.1', ...env },
    script: STUB, volumes: STUB.HIT, tuning: TUNING, boot: BOOT,
    sockets: () => p.socks,
  });
  p.sock = (identity, name, { caps = ['wb1'], userId, isGuest } = {}) => {
    const ws = {
      readyState: 1, bufferedAmount: 0, caps, clientAddr: null, got: [], closed: null,
      send(text) { this.got.push(JSON.parse(text)); },
      close(code, why) { this.readyState = 3; this.closed = [code, why]; },
    };
    if (userId !== undefined) ws.userId = userId;
    if (isGuest !== undefined) ws.isGuest = isGuest;
    p.socks.push(ws);
    p.who.set(ws, identity);
    p.names.set(ws, name);
    p.wb.onHello(ws);
    return ws;
  };
  p.account = (n, opts = {}) => {
    user(W, n);
    return p.sock(ID(n), named(n), { userId: UUID(n), isGuest: false, ...opts });
  };
  p.send = (ws, msg) => p.wb.route(ws, { type: 'wb', ...msg });
  p.dev = (ws, cmd, args = {}) => p.send(ws, { op: 'dev', cmd, ...args });
  p.join = (ws) => p.send(ws, JOIN);
  await p.wb.start();
  return p;
}
// A drive released from every socket given: activity, so nobody is idled
// out of a long case (180 s). runBusy runs ms in minutes, busy at each.
const busy = (p, socks) => { for (const ws of socks) if (ws.readyState === 1) p.send(ws, { op: 'drive', d: 0 }); };
async function runBusy(W, p, socks, ms) {
  for (let left = ms; left > 0; left -= MIN) {
    busy(p, socks);
    await W.run(Math.min(MIN, left));
  }
}
// An event row, as the scheduler would have made it (times in ms).
async function dayRow(W, day, at, level, state = 'scheduled') {
  const r = await W.fake.rest('POST', '/world_boss_events?select=*', { day, spawn_at: new Date(at).toISOString(), level, state }, 'return=representation');
  if (!r.ok) throw new Error(`seeding a day failed: ${r.status} ${r.code}`);
  return { id: r.data[0].id, day, spawnAt: at };
}
// Today's row (its spawn spawnIn from now, at level) and tomorrow's.
async function seedDays(W, { spawnIn = 10 * SEC, level = 1, tomorrowLevel = 2 } = {}) {
  const now = W.clock.now();
  const today = await dayRow(W, brisbaneDay(now), now + spawnIn, level);
  const tomorrow = await dayRow(W, brisbaneDay(now + 24 * H), now + 24 * H, tomorrowLevel);
  return { ...today, nextAt: tomorrow.spawnAt };
}
// An event row as it stands, its times in milliseconds.
async function rowOf(W, id) {
  const r = await W.fake.rest('GET', `/world_boss_events?id=eq.${id}&select=*`);
  const row = { ...r.data[0] };
  for (const k of ['spawn_at', 'started_at', 'ended_at', 'alert_sent_at', 'snapshot_at', 'pending_at']) if (row[k] != null) row[k] = Date.parse(row[k]);
  return row;
}
const recordOf = (W, n) => W.fake.tables.world_boss_records.find((r) => r.user_id === UUID(n)) || null;
// A device row as pushSub stores it (wb_alerts' device()): o.wb (World Boss
// alerts, on unless false), o.platform, o.quiet.
async function device(W, n, o = {}) {
  user(W, n);
  W.devs = (W.devs || 0) + 1;
  const k = W.devs;
  const platform = o.platform || 'web';
  const endpoint = platform === 'web' ? `https://push.example.test/dev/${n}/${k}` : `token-${platform}-${n}-${k}`;
  const body = {
    user_id: UUID(n), endpoint, platform, wb_alerts: o.wb !== false,
    sub: platform === 'web' ? { endpoint, keys: { p256dh: `p${k}`, auth: `a${k}` } } : { platform, token: endpoint },
    last_seen_at: new Date(W.clock.now() - k * SEC).toISOString(),
  };
  if (o.quiet !== undefined) body.quiet = o.quiet;
  const r = await W.fake.rest('POST', '/push_subscriptions?select=*', body, 'return=representation');
  if (!r.ok) throw new Error(`seeding a device failed: ${r.status} ${r.code}`);
  return r.data[0];
}
// Every write (anything but a read) the process made from call index `from`.
const writesFrom = (p, from) => p.calls.slice(from).filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.split('?')[0]}`);

// A stand-in runtime for createDev: each command answers what `o` says and
// is counted, and every frame sent is kept on the socket.
function standIn(o = {}) {
  const R = { calls: [] };
  const log = (name, fn) => (...a) => { R.calls.push([name, ...a.slice(1)]); return fn(...a); };
  R.runtime = {
    send: (ws, frame) => ws.got.push(JSON.parse(JSON.stringify(frame))),
    report: (kind, e) => R.calls.push(['report', kind, (e && e.message) || String(e)]),
    testBoss: log('testBoss', o.testBoss || ((ws, a) => ({ ok: true, data: { lv: a.lv, mega: a.mega } }))),
    testCrowd: log('testCrowd', o.testCrowd || ((ws, n) => ({ ok: true, data: { n } }))),
    leaveTest: log('leaveTest', o.leaveTest || (() => ({ ok: true, data: { left: true } }))),
    status: log('status', o.status || (() => ({ state: 'scheduled' }))),
    moveSpawn: log('moveSpawn', o.moveSpawn || (async () => ({ result: 'ok', prevSpawnAt: null }))),
    endLive: log('endLive', o.endLive || (() => ({ ok: true, data: { arenas: 1, players: 0 } }))),
    testAlert: log('testAlert', o.testAlert || (async () => ({ ok: true, data: {} }))),
  };
  return R;
}
const socket = (o = {}) => ({ got: [], ...o });
// A snapshot refresh (persist.refresh: a PATCH carrying a version 1
// snapshot), not the cancel's own write (which empties the snapshot).
const isRefresh = (method, body) => method === 'PATCH' && !!body && !!body.snapshot && body.snapshot.v === 1;
// Holds every snapshot refresh in flight until released: held counts them.
function holdRefreshes(p) {
  const hold = { held: 0, release: null };
  const until = new Promise((r) => { hold.release = r; });
  p.gate = async (method, path, body) => { if (isRefresh(method, body)) { hold.held++; await until; } };
  return hold;
}

// ---- 1 -----------------------------------------------------------------------------------
t.case('only linked accounts in WB_DEV_IDS, checked per frame', async () => {
  const { parseIds, createDev } = await need();
  eq([...parseIds(` ${UUID(DEV1).toUpperCase()} , not-an-id,,${UUID(DEV2)} ,${UUID(DEV1)}`)], [UUID(DEV1), UUID(DEV2)],
    'comma-separated, trimmed, lower-cased, each id once, anything else ignored');
  for (const raw of [undefined, null, '', ' , ', 42, `{${UUID(DEV1)}}`, `urn:uuid:${UUID(DEV1)}`, `${UUID(DEV1)}0`, UUID(DEV1).replace(/-/g, ''), '00000000-0000-4000-8000-00000000000g']) {
    eq(parseIds(raw).size, 0, `nothing from ${JSON.stringify(raw)}`);
  }
  const clock = makeClock();
  const devIds = parseIds(UUID(DEV1));
  const reviewIds = parseIds(UUID(REVIEW));
  const R = standIn();
  const D = createDev({ devIds, reviewIds, runtime: R.runtime, now: clock.now });
  const linked = socket({ userId: UUID(DEV1), isGuest: false });
  const upper = socket({ userId: UUID(DEV1).toUpperCase(), isGuest: false });
  const guest = socket({ userId: UUID(DEV1), isGuest: true });
  const unknown = socket({ userId: UUID(DEV1) });
  const other = socket({ userId: UUID(DEV2), isGuest: false });
  const anon = socket({ isGuest: false });
  eq([D.role(linked), D.role(upper), D.role(guest), D.role(unknown), D.role(other), D.role(anon)], ['dev', 'dev', null, null, null, null],
    'a developer only when the hello verified a LINKED account whose id is listed');
  eq(D.role(socket({ userId: UUID(REVIEW), isGuest: false })), 'review', 'a listed App Review account is review');
  for (const ws of [guest, unknown, other, anon]) {
    D.handle(ws, { type: 'wb', op: 'dev', cmd: 'status' });
    eq(ws.got, [{ type: 'wb', op: 'dev', cmd: 'status', ok: false, error: 'forbidden' }], 'a guest with a listed id, an unknown kind of account, an unlisted one and none: forbidden');
  }
  eq(R.calls.filter((c) => c[0] === 'status').length, 0, 'and the runtime was never asked');
  D.handle(linked, { type: 'wb', op: 'dev', cmd: 'status' });
  const okReply = linked.got.pop();
  eq([okReply.op, okReply.cmd, okReply.ok, okReply.data && okReply.data.label], ['dev', 'status', true, LABEL], 'the linked, listed account is answered');
  // The set is read on every frame: an id taken out of it mid-session is
  // refused at the very next frame, and one put back is answered again.
  clock.advance(SEC);
  devIds.delete(UUID(DEV1));
  D.handle(linked, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(linked.got.pop(), { type: 'wb', op: 'dev', cmd: 'status', ok: false, error: 'forbidden' }, 'removed mid-session: the next frame is forbidden');
  eq(D.role(linked), null, 'and the role is gone');
  clock.advance(SEC);
  devIds.add(UUID(DEV1));
  D.handle(linked, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(linked.got.pop().ok, true, 'put back: answered again');
  // The same check per frame, and the same isGuest rule, through the runtime
  // as server.js builds it: the env's ids, a guest with a listed id refused.
  const W = world();
  await seedDays(W, { spawnIn: 2 * H, level: 3 });
  const p = await proc(W, { env: { WB_DEV_IDS: `${UUID(DEV1)},${UUID(DEV2).toUpperCase()}` } });
  const dev = p.account(DEV1);
  const dev2 = p.account(DEV2);
  const g = p.account(DEV1, { isGuest: true });
  const old = p.account(DEV1, { caps: [] });
  p.dev(g, 'status');
  eq(answer(g, 'status'), { type: 'wb', op: 'dev', cmd: 'status', ok: false, error: 'forbidden' }, 'runtime: a guest account with a listed id is forbidden');
  p.dev(dev, 'status');
  p.dev(dev2, 'status');
  ok(answer(dev, 'status') && answer(dev, 'status').ok === true && answer(dev2, 'status').ok === true, 'runtime: linked listed accounts are answered (an id listed in capitals too)');
  p.dev(old, 'status');
  eq(old.got, [], 'a socket that did not declare wb1 is sent nothing at all');
  const st = lastOf(g, 'state');
  ok(st && st.dev === undefined && !/"lv"/.test(JSON.stringify(g.got)), 'the guest\'s state frame carries no developer fields and no level');
});

// ---- 2 -----------------------------------------------------------------------------------
t.case('test boss: private, never counts, at most 2, 15 minutes', async () => {
  const W = world();
  const D = await seedDays(W, { spawnIn: 2 * H, level: 1 });
  const p = await proc(W, { env: { WB_DEV_IDS: [DEV1, DEV2, DEV3].map(UUID).join(',') } });
  const a = p.account(DEV1), b = p.account(DEV2), c = p.account(DEV3);
  const watch = p.account(1);
  await W.run(SEC);
  const mark = p.calls.length;
  watch.got.length = 0;
  // A bad level or Mega flag is refused, and nothing starts.
  for (const args of [{ lv: 0 }, { lv: 6 }, { lv: 2.5 }, { lv: '3' }, {}, { lv: 2, mega: 'yes' }]) {
    p.dev(a, 'testBoss', args);
    eq(answer(a, 'testBoss'), { type: 'wb', op: 'dev', cmd: 'testBoss', ok: false, error: 'input' }, `testBoss ${JSON.stringify(args)}: input`);
    await W.run(6 * SEC);
  }
  eq(lastOf(a, 'snap'), undefined, 'and no arena was opened');
  p.dev(a, 'testBoss', { lv: 3, mega: false });
  const r = answer(a, 'testBoss');
  eq([r.ok, r.data], [true, { lv: 3, boss: 'hydra', arena: 'skyline', mega: false }], 'Level 3: started');
  const snap = lastOf(a, 'snap');
  ok(snap && snap.lv === 3 && snap.bossId === 'hydra' && snap.arenaId === 'skyline' && snap.arena === 1, 'the developer is seated in a Level 3 fight at once');
  const tA = snap.clock.startAt - ENTRANCE_MS;
  eq(tA, W.clock.now(), 'opened now');
  ok(snap.ev !== D.id && Number.isSafeInteger(snap.ev) && !W.fake.tables.world_boss_events.some((e) => e.id === snap.ev), 'its event number is no real event\'s');
  eq(p.wb.resolveWbHandle(a, { ev: snap.ev, arena: 1, h: snap.you.h }), null, 'its handles resolve to nobody (nothing to report or block)');
  ok(p.wb.inFight(a), 'the developer is in a fight');
  const h = p.wb.health();
  eq([h.state, h.players, h.arenas, h.level], ['scheduled', 0, 0, undefined], '/health counts no test arena and no level');
  // The developer plays: the fight's frames come to them and nobody else.
  await W.run(4 * SEC);
  p.send(a, { ...POKE, f: snap.you.side });
  await W.run(3 * SEC);
  ok(ofOp(a, 'tick').length > 5 && ofOp(a, 'shot').length >= 1, 'ticks and their shot reach the developer');
  ok(watch.got.every((f) => f.op === 'state' && f.live === null), 'another player is sent nothing of it, and the state frame says nothing is live');
  eq(p.wb.status().testArenas, 1, 'the server status counts one test arena');
  // At most two at once.
  p.dev(b, 'testBoss', { lv: 1 });
  eq(answer(b, 'testBoss').ok, true, 'a second developer starts a second');
  p.dev(c, 'testBoss', { lv: 2, mega: true });
  eq(answer(c, 'testBoss'), { type: 'wb', op: 'dev', cmd: 'testBoss', ok: false, error: 'limit' }, 'a third: limit');
  eq(lastOf(c, 'snap'), undefined, 'and is seated nowhere');
  // The developer leaves (Leave fight): the arena ends with the escape at once.
  p.send(b, { op: 'leave' });
  ok(lastOf(b, 'left') && lastOf(b, 'endYou'), 'the developer who leaves is let go and sent the card');
  eq(p.wb.inFight(b), false, 'and is in no fight');
  await W.run(6 * SEC);
  p.dev(c, 'testBoss', { lv: 2, mega: true });
  eq(answer(c, 'testBoss').ok, true, 'once that one has ended, the third starts');
  const tC = lastOf(c, 'snap').clock.startAt - ENTRANCE_MS;
  eq(p.wb.status().testArenas, 2, 'two test arenas');
  // The Mega form toggle: merged 20 s after it opened (within the 2 s the
  // merge waits for the boss's attacks to land).
  await runBusy(W, p, [a, c], 25 * SEC);
  const mg = lastOf(c, 'mega');
  ok(mg && mg.at >= tC + MERGE_AT_MS && mg.at <= tC + MERGE_AT_MS + 2 * SEC, `the forced merge begins 20 s in (at +${mg ? mg.at - tC : 'never'} ms)`);
  eq(lastOf(a, 'mega'), undefined, 'the other test arena is not merged');
  // Over by 15 minutes, the developer still in it and active: the fight's
  // own 10:00 clock ends it first (the merge's 6 s at most on top), as an
  // escape; 15 minutes is event.js's backstop behind it (fight-event's
  // 'test arenas never count' pins that one).
  const endsA = snap.clock.endsAt;
  await runBusy(W, p, [a, c], endsA - 1 - W.clock.now());
  eq(lastOf(a, 'end'), undefined, 'still on 1 ms before its clock runs out');
  await W.run(BEAT + 1);
  const end = lastOf(a, 'end');
  eq(end && [end.kind, end.at], ['escape', endsA], 'it ends as an escape at 0:00');
  ok(endsA + ESCAPE_MS < tA + TEST_MS, 'closing well inside 15 minutes');
  const you = lastOf(a, 'endYou');
  ok(you && Array.isArray(you.achievements) && you.achievements.length === 0, 'the card earns nothing');
  await W.run(ESCAPE_MS + SEC);
  eq(p.wb.status().testArenas, 1, 'and once closed it is gone (the other one goes on)');
  eq(p.wb.inFight(a), false, 'the developer is in no fight');
  ok(W.clock.now() < tA + TEST_MS, 'all of it before 15 minutes');
  // Never counted, never written.
  eq([W.fake.tables.world_boss_results.length, W.fake.tables.world_boss_records.length], [0, 0], 'no results row and no record');
  eq(writesFrom(p, mark), [], 'nothing at all was written while the test arenas ran');
  ok(watch.got.every((f) => f.op === 'state' && f.live === null), 'the other player was never sent any of it');
  eq((await rowOf(W, D.id)).state, 'scheduled', 'the real event is untouched');
  // A developer who starts again while in one is moved to the new one.
  await runBusy(W, p, [c], 5 * SEC);
  eq(lastOf(c, 'end'), undefined, 'the third developer\'s test boss is still on');
  const before = lastOf(c, 'snap');
  p.dev(c, 'testBoss', { lv: 5 });
  const again = lastOf(c, 'snap');
  ok(answer(c, 'testBoss').ok && again !== before && again.lv === 5, 'a new start moves the developer to a new test boss');
  const i = c.got.indexOf(again);
  ok(c.got.slice(0, i).some((f) => f.op === 'left') && c.got.slice(0, i).some((f) => f.op === 'endYou'), 'the old one is left (its card first)');
  eq(p.wb.status().testArenas, 1, 'one test arena running (the old one is playing its escape)');
});

// ---- 3 -----------------------------------------------------------------------------------
t.case('test crowd 0-49 counts toward health, size and merge', async () => {
  // The size the reply carries: the developer and n computer tanks.
  const { parseIds, createDev } = await need();
  const clock = makeClock();
  const R = standIn();
  const D = createDev({ devIds: parseIds(UUID(DEV1)), reviewIds: new Set(), runtime: R.runtime, now: clock.now });
  const ws = socket({ userId: UUID(DEV1), isGuest: false });
  const sizes = [];
  for (let n = 0; n <= 49; n++) {
    clock.advance(6 * SEC);
    D.handle(ws, { type: 'wb', op: 'dev', cmd: 'testCrowd', n });
    sizes.push(ws.got.pop());
  }
  eq(sizes.map((f) => f.data && f.data.size), Array.from({ length: 50 }, (_, n) => SIZE(n + 1)), 'S for 1-4 tanks with the developer, M 5-9, L 10-14, MEGA 15 or more');
  eq(sizes.map((f) => f.data && f.data.n), Array.from({ length: 50 }, (_, n) => n), 'with the crowd it has');
  for (const n of [50, -1, 2.5, '3', null, undefined]) {
    clock.advance(6 * SEC);
    D.handle(ws, { type: 'wb', op: 'dev', cmd: 'testCrowd', n });
    eq(ws.got.pop(), { type: 'wb', op: 'dev', cmd: 'testCrowd', ok: false, error: 'input' }, `n ${String(n)}: input`);
  }
  eq(R.calls.filter((c) => c[0] === 'testCrowd').length, 50, 'the runtime is asked only for 0-49');

  // The crowd in a real test arena.
  const W = world();
  await seedDays(W, { spawnIn: 2 * H });
  const p = await proc(W, { env: { WB_DEV_IDS: UUID(DEV1) } });
  const a = p.account(DEV1);
  p.dev(a, 'testCrowd', { n: 3 });
  eq(answer(a, 'testCrowd'), { type: 'wb', op: 'dev', cmd: 'testCrowd', ok: false, error: 'no_test' }, 'no test arena yet: no_test');
  p.dev(a, 'testBoss', { lv: 1 });
  const snap = lastOf(a, 'snap');
  const max0 = snap.boss.max;
  p.dev(a, 'testCrowd', { n: 14 });
  eq([answer(a, 'testCrowd').ok, answer(a, 'testCrowd').data], [true, { n: 14, size: 'MEGA' }], '14 computer tanks: MEGA (they fuse)');
  eq(ofOp(a, 'join').map((f) => f.p[1]), Array.from({ length: 14 }, (_, k) => `CPU ${k + 1}`), 'named CPU 1 ... CPU 14');
  eq(p.wb.health().players, 0, 'and /health counts none of them');
  await W.run(4 * SEC);
  p.send(a, { ...POKE, f: snap.you.side });
  // They fire, so they count: the boss grows with them (health and size),
  // and at 15 active the merge is called.
  await runBusy(W, p, [a], 40 * SEC);
  const grows = ofOp(a, 'grow');
  ok(grows.some((g) => g.size === 'M') && grows.some((g) => g.size === 'L'), `the boss grew through M to L (${grows.map((g) => g.size).join(' ')})`);
  ok(grows.length && grows[grows.length - 1].max > max0, `its health grew with them (${max0} -> ${grows.length ? grows[grows.length - 1].max : max0})`);
  ok(!!lastOf(a, 'mega'), 'and with the developer, 15 active: the merge');
  // A smaller crowd: the highest numbers leave first.
  p.dev(a, 'testCrowd', { n: 2 });
  eq(answer(a, 'testCrowd').data, { n: 2, size: 'S' }, 'shrunk to 2: S');
  const lefts = ofOp(a, 'left').map((f) => f.h);
  eq(lefts.length, 12, 'twelve computer tanks left');
  eq(p.wb.health().players, 0, 'still nothing counted on /health');
});

// ---- 4 -----------------------------------------------------------------------------------
t.case('server status carries the next level and the label', async () => {
  const W = world();
  const D = await seedDays(W, { spawnIn: 3 * H, level: 4 });
  const p = await proc(W, { env: { WB_DEV_IDS: UUID(DEV1) } });
  const dev = p.account(DEV1);
  const plain = p.account(5);
  await W.run(SEC);
  p.dev(dev, 'status');
  const r = answer(dev, 'status');
  ok(r && r.ok === true, 'answered');
  const s = (r && r.data) || {};
  eq(s.label, LABEL, 'labelled PLAYERS CANNOT SEE THIS');
  eq(s.next, { at: D.spawnAt, lv: 4, boss: 'stormwing', arena: 'citadel' }, 'the next spawn with its level, boss and arena');
  const want = ['state', 'sockets', 'players', 'arenas', 'testArenas', 'rssMB', 'heapMB', 'lagP99Ms', 'outboundMB', 'roomCap', 'roomCapOffset',
    'pushesQueued', 'writesPending', 'migration', 'next', 'freeze', 'label'];
  eq(want.filter((k) => !(k in s)), [], 'every field of 5.11\'s server status');
  eq([s.state, s.sockets, s.players, s.arenas, s.testArenas, s.lagP99Ms, s.roomCap, s.roomCapOffset, s.writesPending, s.migration],
    ['scheduled', 2, 0, 0, 0, 12.5, 240, 0, 0, 'ok'], 'the values as they stand');
  ok(Number.isFinite(s.rssMB) && Number.isFinite(s.heapMB) && s.rssMB > 0, 'memory in MB');
  eq(s.freeze, { on: false, from: D.spawnAt - 30 * MIN }, 'the freeze window: from 30 minutes before the spawn');
  eq(lastOf(dev, 'state').dev, { role: 'dev', lv: 4, boss: 'stormwing', arena: 'citadel' }, 'the developer\'s state frame names the next level too');
  p.dev(plain, 'status');
  eq(answer(plain, 'status'), { type: 'wb', op: 'dev', cmd: 'status', ok: false, error: 'forbidden' }, 'a player is refused it');
  ok(!/stormwing|citadel|"lv"/i.test(JSON.stringify(plain.got)), 'and no frame a player was sent names the boss, its arena or its level');
  eq(ofOp(plain, 'dev').length, 1, 'the developer\'s reply went to the developer alone');
});

// ---- 5 -----------------------------------------------------------------------------------
t.case('spawn move refused after the alert; range; gap warning', async () => {
  // 05:00 in Brisbane. Yesterday's boss came at 23:00 (6 h ago); today's is
  // at 12:00.
  const T0 = bne(DAY0, 5);
  const W = world(T0);
  await dayRow(W, '2026-11-01', bne('2026-11-01', 23), 2, 'ended');
  const today = await dayRow(W, DAY0, bne(DAY0, 12), 3);
  await dayRow(W, '2026-11-03', bne('2026-11-03', 15), 1);
  const p = await proc(W, { env: { WB_DEV_IDS: UUID(DEV1) } });
  const dev = p.account(DEV1);
  const watch = p.account(5);
  await W.run(SEC);
  const move = async (at) => { p.dev(dev, 'moveSpawn', { at }); await drain(); return answer(dev, 'moveSpawn'); };
  const now = () => W.clock.now();
  // Today's Brisbane day: from its midnight to the next.
  const start = bne(DAY0, 0);
  const end = bne('2026-11-03', 0);
  for (const at of [now() + 6 * MIN - 1, end, end + H, start - 1]) {
    eq(await move(at), { type: 'wb', op: 'dev', cmd: 'moveSpawn', ok: false, error: 'range' }, `${new Date(at).toISOString()}: range [now + 6 min, end of that day)`);
    await W.run(7 * SEC);
  }
  for (const at of ['2026-11-02T03:00:00Z', null, Infinity]) {
    eq(await move(at), { type: 'wb', op: 'dev', cmd: 'moveSpawn', ok: false, error: 'input' }, `${String(at)}: input (server ms)`);
    await W.run(7 * SEC);
  }
  eq((await rowOf(W, today.id)).spawn_at, bne(DAY0, 12), 'nothing moved');
  // 08:00: 9 hours after yesterday's: no warning.
  const r1 = await move(bne(DAY0, 8));
  eq([r1.ok, r1.data, r1.warn], [true, { at: bne(DAY0, 8) }, undefined], 'moved to 08:00, no warning (9 h after the last)');
  eq((await rowOf(W, today.id)).spawn_at, bne(DAY0, 8), 'the row holds the new time');
  eq(lastOf(watch, 'state').next, bne(DAY0, 8), 'every player\'s timer is told at once');
  await W.run(7 * SEC);
  // 06:59: under 8 hours after yesterday's 23:00: moved, with the warning.
  const r2 = await move(bne(DAY0, 6, 59));
  eq([r2.ok, r2.warn], [true, 'gap'], 'moved to 06:59 with warn gap (7 h 59 min after the last)');
  ok(bne(DAY0, 6, 59) - bne('2026-11-01', 23) < GAP_MS, 'which is under 8 hours');
  eq((await rowOf(W, today.id)).spawn_at, bne(DAY0, 6, 59), 'the gap is not enforced: the row holds it');
  await W.run(7 * SEC);
  const r3 = await move(bne(DAY0, 7));
  eq([r3.ok, r3.warn], [true, undefined], 'exactly 8 hours after: no warning');
  // The 5-minute alert goes out at 06:55; from then the spawn stays.
  await W.run(bne(DAY0, 6, 55) + 2 * SEC - now());
  ok((await rowOf(W, today.id)).alert_sent_at != null, 'the 5-minute alert has gone out');
  const r4 = await move(bne(DAY0, 9));
  eq(r4, { type: 'wb', op: 'dev', cmd: 'moveSpawn', ok: false, error: 'alert_sent' }, 'refused once the alert is out');
  eq((await rowOf(W, today.id)).spawn_at, bne(DAY0, 7), 'and the spawn stays');
});

// ---- 6 -----------------------------------------------------------------------------------
t.case('end live: escape look, no results, joiners keep the streak day', async () => {
  const W = world();
  const D = await seedDays(W, { spawnIn: 20 * SEC, level: 2 });
  const p = await proc(W, { env: { WB_DEV_IDS: UUID(DEV1) } });
  const dev = p.account(DEV1);
  const a = p.account(1), b = p.account(2), watch = p.account(9);
  // Player 2 has played four days running, the last yesterday.
  const yesterday = brisbaneDay(W.clock.now() - 24 * H);
  user(W, 2);
  const seeded = await W.fake.rest('POST', '/world_boss_records', { ...newRecord(), joined: 4, streak: 4, best_streak: 4, last_day: yesterday, user_id: UUID(2) }, 'return=minimal');
  ok(seeded.ok, 'player 2\'s record seeded');
  p.dev(dev, 'endLive');
  eq(answer(dev, 'endLive'), { type: 'wb', op: 'dev', cmd: 'endLive', ok: false, error: 'none' }, 'nothing live yet: none');
  await W.run(20 * SEC + BEAT);
  p.join(a);
  p.join(b);
  ok(lastOf(a, 'snap') && lastOf(b, 'snap'), 'both joined the live boss');
  await W.run(4 * SEC);
  p.send(a, { ...POKE, f: lastOf(a, 'snap').you.side });
  p.send(b, { ...POKE, f: lastOf(b, 'snap').you.side });
  await W.run(5 * SEC);
  // A snapshot refresh is in flight as the developer ends the boss, and is
  // answered only after the row has gone cancelled: refused, which is this
  // process's own doing and no lease lost.
  const hold = holdRefreshes(p);
  await W.run(6 * SEC);
  ok(hold.held >= 1, 'a snapshot refresh is in flight');
  const mark = p.calls.length;
  const t1 = W.clock.now();
  watch.got.length = 0;
  p.dev(dev, 'endLive');
  const r = answer(dev, 'endLive');
  eq([r.ok, r.data], [true, { arenas: 1, players: 2 }], 'ended: one arena, two players');
  await drain();
  eq((await rowOf(W, D.id)).state, 'cancelled', 'the row is cancelled at once');
  p.gate = null;
  hold.release();
  await drain();
  const late = p.calls.slice(mark).filter((c) => isRefresh(c.method, c.body));
  ok(late.length >= 1, 'the held refresh reached the database after the cancel (and was refused)');
  for (const [ws, n] of [[a, 1], [b, 2]]) {
    const end = lastOf(ws, 'end');
    eq(end && [end.kind, end.at, end.fb], ['escape', t1, null], `player ${n}: the escape, at once`);
    const you = lastOf(ws, 'endYou');
    ok(you && you.achievements === null && you.record === null, `player ${n}: the card shows no achievement and no record (nobody gets rewards)`);
    eq(ws.closed, null, `player ${n}: never closed (no lease lost)`);
  }
  eq(lastOf(b, 'endYou').streak, 5, 'player 2\'s card shows the streak the day keeps');
  const st = lastOf(watch, 'state');
  ok(st && st.live === null && st.now === t1, 'every player is told at once that nothing is live');
  p.join(watch);
  eq(lastOf(watch, 'snap'), undefined, 'a join after the end opens no new arena');
  ok(lastOf(watch, 'state') && lastOf(watch, 'state').live === null, 'it is answered with the state');
  p.dev(dev, 'endLive');
  eq(answer(dev, 'endLive').error, 'none', 'a second end: none');
  await W.run(ESCAPE_MS + 5 * SEC);
  eq(p.calls.slice(mark).filter((x) => isRefresh(x.method, x.body)).length, hold.held, 'no snapshot is written once the row is cancelled (only the one in flight)');
  const row = await rowOf(W, D.id);
  eq([row.state, row.pending, row.snapshot], ['cancelled', null, null], 'the row is cancelled, its pending cleared once written, no snapshot');
  ok(row.ended_at != null, 'with its end time');
  const pend = p.calls.slice(mark).find((c) => c.method === 'PATCH' && c.body && c.body.pending);
  ok(!!pend, 'pending was written');
  if (pend) {
    eq([pend.body.pending.cancelled, pend.body.pending.results, [...pend.body.pending.joiners].sort()], [true, [], [ID(1), ID(2)]], 'pending: cancelled, no results, the joiners');
  }
  eq(W.fake.tables.world_boss_results.length, 0, 'no results row');
  const r1 = recordOf(W, 1), r2 = recordOf(W, 2);
  eq(r1 && [r1.joined, r1.streak, r1.last_day, r1.last_event_id, r1.kills, r1.best_damage, r1.weak_hits], [1, 1, D.day, D.id, 0, 0, 0], 'player 1: the day counted, nothing else');
  eq(r1 && Object.keys(r1.achievements || {}), ['wb_first'], 'only First Contact (they joined)');
  eq(r2 && [r2.joined, r2.streak, r2.best_streak, r2.last_day, r2.last_event_id], [5, 5, 5, D.day, D.id], 'player 2: the streak goes on to 5');
  ok(r2 && r2.achievements && 'wb_streak' in r2.achievements, 'and earns On a Roll');
  eq(p.wb.health().state, 'scheduled', '/health: on to the next');
  eq(lastOf(watch, 'state').next, D.nextAt, 'the next spawn is tomorrow\'s');
  eq(W.reports.filter((x) => /Lease|Write|Refresh/.test(x[0])), [], 'nothing went wrong on the way');

  // The same race with the held refresh failing outright (the database did
  // not answer it): the row is read to check the lease, finds it cancelled,
  // and that is no lease lost either.
  const W2 = world();
  const D2 = await seedDays(W2, { spawnIn: 20 * SEC, level: 1 });
  const p2 = await proc(W2, { env: { WB_DEV_IDS: UUID(DEV1) } });
  const dev2 = p2.account(DEV1);
  const c = p2.account(3);
  await W2.run(20 * SEC + BEAT);
  p2.join(c);
  await W2.run(5 * SEC);
  const hold2 = holdRefreshes(p2);
  await W2.run(6 * SEC);
  ok(hold2.held >= 1, 'a snapshot refresh is in flight');
  p2.dev(dev2, 'endLive');
  await drain();
  p2.gate = null;
  p2.fail = (method, path, body) => isRefresh(method, body);
  hold2.release();
  await drain();
  ok(p2.calls.some((x) => x.method === 'GET' && /world_boss_events\?/.test(x.path) && x.at === W2.clock.now()), 'the failed refresh had the row read');
  await W2.run(ESCAPE_MS + 5 * SEC);
  eq(c.closed, null, 'the player is never closed');
  eq(lastOf(c, 'end') && lastOf(c, 'end').kind, 'escape', 'and sees the escape');
  eq(W2.reports.filter((x) => /Lease/.test(x[0])), [], 'no lease lost');
  eq((await rowOf(W2, D2.id)).state, 'cancelled', 'the row is cancelled');
});

// ---- 7 -----------------------------------------------------------------------------------
t.case('test alert to own devices only', async () => {
  // 23:00 in Brisbane: inside every device's quiet hours.
  const W = world(bne(DAY0, 23));
  await seedDays(W, { spawnIn: 3 * H, level: 3 });
  const mine = [await device(W, DEV1), await device(W, DEV1, { platform: 'ios', quiet: true })];
  await device(W, DEV1, { wb: false });
  const theirs = await device(W, 5);
  const p = await proc(W, { env: { WB_DEV_IDS: [DEV1, DEV2].map(UUID).join(',') } });
  const dev = p.account(DEV1);
  const plain = p.account(5);
  p.dev(dev, 'testAlert', { kind: '5min' });
  await drain();
  const r = answer(dev, 'testAlert');
  eq(r && r.ok, true, 'sent');
  eq(p.sends.map((s) => s.endpoint).sort(), mine.map((d) => d.endpoint).sort(), 'to the developer\'s own devices with World Boss alerts on, quiet hours ignored');
  ok(!p.sends.some((s) => s.endpoint === theirs.endpoint), 'never another account\'s');
  eq(p.sends.map((s) => [s.payload.title, s.payload.body, s.payload.tag, s.opts.ttl]), mine.map(() => [FIVE.title, FIVE.body, 'cc-wb-test', 300]), 'the 5-minute text, tag cc-wb-test, expiring in 300 s');
  eq(r && r.data, { kind: '5min', title: FIVE.title, body: FIVE.body, text: `${FIVE.title} - ${FIVE.body}`, sent: 2, quiet: 0, fighting: 0, dead: 0, unsent: 0 }, 'the reply says what was sent and to how many');
  p.sends.length = 0;
  p.dev(dev, 'testAlert', { kind: 'mega' });
  await drain();
  const m = MEGA('HYDRA OVERLORD');
  eq(p.sends.map((s) => [s.payload.title, s.payload.body, s.payload.tag]), mine.map(() => [m.title, m.body, 'cc-wb-test']), 'the mega text, naming the next boss\'s mega form');
  eq(answer(dev, 'testAlert').data.text, `${m.title} - ${m.body}`, 'its text in the reply');
  p.sends.length = 0;
  for (const kind of ['five', undefined, 'MEGA']) {
    p.dev(dev, 'testAlert', { kind });
    await drain();
    eq(answer(dev, 'testAlert'), { type: 'wb', op: 'dev', cmd: 'testAlert', ok: false, error: 'input' }, `kind ${String(kind)}: input`);
  }
  p.dev(plain, 'testAlert', { kind: '5min' });
  await drain();
  eq(answer(plain, 'testAlert').error, 'forbidden', 'a player cannot send one');
  eq(p.sends, [], 'and nothing went out for any of those');
  // A developer with no device that takes World Boss alerts: sent to none.
  const dev2 = p.account(DEV2);
  p.dev(dev2, 'testAlert', { kind: '5min' });
  await drain();
  eq([answer(dev2, 'testAlert').ok, answer(dev2, 'testAlert').data.sent, p.sends.length], [true, 0, 0], 'no device: sent to none');
});

// ---- 8 -----------------------------------------------------------------------------------
t.case('review role: test boss and crowd only', async () => {
  const W = world();
  const D = await seedDays(W, { spawnIn: 2 * H, level: 5 });
  await device(W, REVIEW);
  const p = await proc(W, { env: { WB_REVIEW_IDS: UUID(REVIEW), WB_DEV_IDS: UUID(DEV1) } });
  const rv = p.account(REVIEW);
  await W.run(SEC);
  eq(lastOf(rv, 'state').dev, { role: 'review' }, 'state.dev says review, and nothing more');
  ok(!/warden|eclipse|"lv"/i.test(JSON.stringify(rv.got)), 'no frame names the next boss, its arena or its level');
  for (const [cmd, args] of [['status', {}], ['moveSpawn', { at: W.clock.now() + H }], ['endLive', {}], ['testAlert', { kind: '5min' }], ['nonsense', {}]]) {
    p.dev(rv, cmd, args);
    await drain();
    eq(answer(rv, cmd), { type: 'wb', op: 'dev', cmd, ok: false, error: 'forbidden' }, `${cmd}: forbidden`);
    await W.run(7 * SEC);
  }
  eq([(await rowOf(W, D.id)).spawn_at, p.sends.length], [D.spawnAt, 0], 'nothing moved, nothing sent');
  p.dev(rv, 'testBoss', { lv: 2 });
  eq(answer(rv, 'testBoss').ok, true, 'testBoss: answered');
  ok(lastOf(rv, 'snap') && lastOf(rv, 'snap').lv === 2, 'a private fight');
  p.dev(rv, 'testCrowd', { n: 4 });
  eq(answer(rv, 'testCrowd').data, { n: 4, size: 'M' }, 'testCrowd: answered');
  p.dev(rv, 'leaveTest');
  eq(answer(rv, 'leaveTest').ok, true, 'leaveTest: answered');
  ok(lastOf(rv, 'endYou') && !p.wb.inFight(rv), 'the arena ends as they leave');
  await W.run(ESCAPE_MS + SEC);
  eq(p.wb.status().testArenas, 0, 'and closes');
  // An id in both lists is a developer.
  const W2 = world();
  await seedDays(W2, { spawnIn: 2 * H, level: 5 });
  const p2 = await proc(W2, { env: { WB_REVIEW_IDS: UUID(REVIEW), WB_DEV_IDS: UUID(REVIEW) } });
  const both = p2.account(REVIEW);
  await W2.run(SEC);
  eq(lastOf(both, 'state').dev && lastOf(both, 'state').dev.role, 'dev', 'listed in both: developer');
});

// ---- 9 -----------------------------------------------------------------------------------
t.case('dev frames rate-limited to 10 a minute', async () => {
  const { parseIds, createDev } = await need();
  const clock = makeClock();
  const R = standIn();
  const D = createDev({ devIds: parseIds(`${UUID(DEV1)},${UUID(DEV2)}`), reviewIds: new Set(), runtime: R.runtime, now: clock.now });
  const a = socket({ userId: UUID(DEV1), isGuest: false });
  const b = socket({ userId: UUID(DEV2), isGuest: false });
  const nobody = socket({});
  const t0 = clock.now();
  for (let k = 0; k < 10; k++) { D.handle(a, { type: 'wb', op: 'dev', cmd: 'status' }); clock.advance(100); }
  eq(a.got.map((f) => f.ok), Array(10).fill(true), 'ten in a minute are answered');
  D.handle(a, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(a.got.pop(), { type: 'wb', op: 'dev', cmd: 'status', ok: false, error: 'slow_down' }, 'the eleventh: slow_down');
  D.handle(a, { type: 'wb', op: 'dev', cmd: 'endLive' });
  eq(a.got.pop().error, 'slow_down', 'whatever the command');
  eq(R.calls.filter((c) => c[0] !== 'report').length, 10, 'and the runtime is not asked');
  D.handle(b, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(b.got.pop().ok, true, 'another socket has its own ten');
  clock.advance(t0 + 60 * SEC - 1 - clock.now());
  D.handle(a, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(a.got.pop().error, 'slow_down', 'still 1 ms before the first is a minute old');
  clock.advance(1);
  D.handle(a, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(a.got.pop().ok, true, 'a minute after the first: answered again');
  for (let k = 0; k < 11; k++) D.handle(nobody, { type: 'wb', op: 'dev', cmd: 'status' });
  eq(nobody.got.map((f) => f.error), [...Array(10).fill('forbidden'), 'slow_down'], 'a socket that is no developer is held to ten a minute too');
});

await t.run();
