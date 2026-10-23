// wb_alerts: the World Boss's phone alerts, headless (Plan S task S21; spec
// 8.4 and 8.5; owner answers 8, 17, 18, 37, 55 and 60; ADR-002).
//
// server/worldboss/alerts.js sends three alerts to the devices that turned
// World Boss alerts on: the 5-minute alert before each spawn, the mega alert
// the first time a day's boss fuses, and a developer's test alert. Here it
// runs over test/wb/fake-rest.mjs, the in-memory PostgREST S16 built, on a
// virtual clock, with a stand-in for server.js's sendToDevice that records
// every send, so no case reaches any database (house rule 25) or any push
// service. The runtime (server/worldboss/index.js) is driven too, as
// wb_recovery drives it, where the alerts' call sites are the thing under
// test: the schedule's 5-minute moment, and the event's first merge with
// its claim.
//
// The case labels and their count (13) are the plan's. The copy, the tags,
// the expiries and the quiet hours are written here from the spec, not read
// from the module, so a module that drifted from the spec fails here rather
// than agreeing with itself. So are the local hours: each zone's offset is
// written out (Perth +8, Brisbane +10, Sydney +10/+11, Auckland +12/+13) on
// dates well inside or outside daylight saving.
//
// Spec 12.1's other wb_alerts items (expiry per transport, pushToUser's
// nudges and invites unchanged, the nudges filter, pushSub from an unseated
// socket, wbPushOk) run against the real server.js in test/wb_push.mjs (the
// plan's R13 splits the two).
import { readFileSync, readdirSync } from 'node:fs';
import { makeSuite, makeClock, KIT_RACK } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { createPushPrefs } from '../server/push-prefs.js';
import { brisbaneDay } from '../server/worldboss/schedule.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { BOSSES, ARENAS, LEVELS, MERGE_MS } from '../public/wb/wb-const.js';

// alerts.js and index.js are loaded inside the cases, so that before they
// exist (or before index.js calls alerts.js) every case fails on its own line
// rather than the whole suite on the import.
const ALERTS = new URL('../server/worldboss/alerts.js', import.meta.url);
const INDEX = new URL('../server/worldboss/index.js', import.meta.url);
let M = null;
async function need() {
  if (!M) M = await import(ALERTS);
  return M;
}

const t = makeSuite('wb_alerts');
const { ok, eq } = t;

const SEC = 1000;
const MIN = 60 * SEC;
const H = 60 * MIN;
const BEAT = 45;

// Ids in the one synthetic shape house rule 27 allows: n is 1-255 (hex NN).
const UUID = (n) => `00000000-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`;
const ID = (n) => `u:${UUID(n)}`;

// The spec's copy (8.4, 2.2), word for word.
const FIVE = { title: 'World Boss in 5 minutes', body: 'Tap to get ready. The level stays secret until it spawns.', url: '/?wb=1', tag: 'cc-wb' };
const MEGA = (name) => ({ title: 'MEGA World Boss!', body: `It fused into the ${name}. Join before it escapes.`, url: '/?wb=1', tag: 'cc-wb-mega' });

// A Brisbane wall-clock moment (UTC+10, no daylight saving, 5.3) on a day,
// and a UTC one.
const bne = (day, hh, mm = 0, ss = 0) => Date.parse(`${day}T00:00:00Z`) + ((hh - 10) * 60 + mm) * MIN + ss * SEC;
const utc = (iso) => Date.parse(iso);
const DAY0 = '2026-11-02';

// ---- A world: one fake database, one clock, one transport -------------------------
// The transport records every send (row, payload, options and the moment)
// and answers 'ok', or what answers[endpoint] says. Each send settles a
// microtask later, as a real one settles later.
function world(t0 = bne(DAY0, 12)) {
  const clock = makeClock(t0);
  const fake = createFakeRest({ now: clock.now });
  const w = { clock, fake, sends: [], reports: [], yields: 0, answers: new Map(), devs: 0 };
  w.send = async (row, payload, opts) => {
    w.sends.push({ row: JSON.parse(JSON.stringify(row)), payload: JSON.parse(JSON.stringify(payload)), opts: JSON.parse(JSON.stringify(opts)), at: clock.now() });
    await null;
    return w.answers.has(row.endpoint) ? w.answers.get(row.endpoint) : 'ok';
  };
  w.alerts = async (o = {}) => {
    const { createAlerts } = await need();
    return createAlerts({
      rest: o.rest || fake.rest, sendToDevice: o.send || w.send, now: clock.now,
      report: (kind, err) => w.reports.push([kind, (err && err.message) || String(err)]),
      yieldNow: () => { w.yields++; return new Promise((r) => setImmediate(r)); },
    });
  };
  return w;
}
const user = (w, n) => { if (!w.fake.tables.auth_users.some((u) => u.id === UUID(n))) w.fake.tables.auth_users.push({ id: UUID(n) }); };
// A device row as pushSub stores it: o.wb (World Boss alerts, on unless
// false), o.tz and o.quiet (left to the column defaults when not given),
// o.seen (last_seen_at), o.platform.
async function device(w, n, o = {}) {
  user(w, n);
  const k = ++w.devs;
  const platform = o.platform || 'web';
  const endpoint = o.endpoint || (platform === 'web' ? `https://push.example.test/wb/${n}/${k}` : `token-${platform}-${n}-${k}`);
  const body = {
    user_id: UUID(n), endpoint, platform, wb_alerts: o.wb !== false,
    sub: platform === 'web' ? { endpoint, keys: { p256dh: `p${k}`, auth: `a${k}` } } : { platform, token: endpoint },
    last_seen_at: new Date(o.seen === undefined ? w.clock.now() - k * SEC : o.seen).toISOString(),
  };
  if (o.tz !== undefined) body.tz = o.tz;
  if (o.quiet !== undefined) body.quiet = o.quiet;
  const r = await w.fake.rest('POST', '/push_subscriptions?select=*', body, 'return=representation');
  if (!r.ok) throw new Error(`seeding a device failed: ${r.status} ${r.code}`);
  return r.data[0];
}
// An event row as the schedule hands it to onAlert5 (times in ms).
const event = (spawnAt, level = 1, id = 7) => ({ id, day: brisbaneDay(spawnAt), spawn_at: spawnAt, level, state: 'scheduled', alert_sent_at: spawnAt - 300 * SEC });
const sentTo = (w, from = 0) => w.sends.slice(from).map((s) => s.row.endpoint).sort();
const endpointsOf = (rows) => rows.map((r) => r.endpoint).sort();
const STATS = (o) => ({ sent: 0, quiet: 0, fighting: 0, dead: 0, unsent: 0, ...o });
// Plain printable ASCII: no emoji and no symbol glyph (house rule 1).
const ascii = (s) => typeof s === 'string' && /^[\x20-\x7e]*$/.test(s);

// ---- A transport that takes time ---------------------------------------------------
// Every send takes `ms` of the virtual clock: it is held until drive() moves
// the clock to its end. inFlight counts the sends started and not yet
// answered; max is the most there ever were at once.
function slowTransport(clock, ms) {
  const T = { held: [], inFlight: 0, max: 0, calls: [] };
  T.send = (row, payload, opts) => {
    T.inFlight++;
    T.max = Math.max(T.max, T.inFlight);
    T.calls.push({ row: { endpoint: row.endpoint }, payload: { ...payload }, opts: { ...opts }, at: clock.now() });
    return new Promise((resolve) => T.held.push({ due: clock.now() + ms, go: () => { T.inFlight--; resolve('ok'); } }));
  };
  return T;
}
const turn = () => new Promise((r) => setImmediate(r));
// Runs `promise` (an alert run) to its end on the virtual clock: everything
// that can happen at this moment happens first (the turns go on until two in
// a row change nothing), then the clock moves to the earliest held send's end
// and every send due by then is answered. onTick(now), when given, is told
// each new moment before its sends are answered.
async function drive(w, T, promise, onTick = null) {
  let done = false, out = null, err = null;
  promise.then((v) => { done = true; out = v; }, (e) => { done = true; err = e; });
  let idle = 0;
  for (let rounds = 0; rounds < 200000; rounds++) {
    const mark = `${T.calls.length}/${w.fake.calls.length}/${T.held.length}`;
    await turn();
    if (done) break;
    if (`${T.calls.length}/${w.fake.calls.length}/${T.held.length}` !== mark) { idle = 0; continue; }
    if (++idle < 2) continue;
    idle = 0;
    if (!T.held.length) throw new Error('the run is waiting on nothing the transport holds');
    const due = Math.min(...T.held.map((h) => h.due));
    if (due > w.clock.now()) w.clock.advance(due - w.clock.now());
    const now = w.clock.now();
    if (onTick) onTick(now);
    const go = T.held.filter((h) => h.due <= now);
    T.held = T.held.filter((h) => h.due > now);
    for (const h of go) h.go();
  }
  if (!done) throw new Error('the run never ended');
  if (err) throw err;
  return out;
}

// ---- The runtime, as server.js builds it (S23), on the same fake --------------------
// As wb_recovery's: one database and one clock, and the timers of the
// process on them. run(ms) fires every live timer due in the next ms, in time
// order, and lets each one's requests settle before the next fires. A
// process's gate(method, path), when set, is waited for before a request
// goes on, so a case can hold one request while the fight goes on.
function rworld(t0) {
  const w = world(t0);
  w.timers = [];
  w.seq = 0;
  w.timersOf = () => {
    const add = (ms, fn, every) => {
      const e = { at: w.clock.now() + ms, ms: every ? ms : 0, fn, seq: w.seq++, live: true };
      w.timers.push(e);
      return () => { e.live = false; };
    };
    return { every: (ms, fn) => add(ms, fn, true), after: (ms, fn) => add(ms, fn, false) };
  };
  w.run = async (ms) => {
    const end = w.clock.now() + ms;
    for (;;) {
      let next = null;
      for (const e of w.timers) if (e.live && e.at <= end && (!next || e.at < next.at || (e.at === next.at && e.seq < next.seq))) next = e;
      if (!next) break;
      if (next.at > w.clock.now()) w.clock.advance(next.at - w.clock.now());
      if (next.ms) next.at += next.ms; else next.live = false;
      try { next.fn(); } catch (e) { w.reports.push(['a timer threw', String((e && e.stack) || e)]); }
      await turn();
      if (w.timers.length > 4096) w.timers = w.timers.filter((e) => e.live);
    }
    if (end > w.clock.now()) w.clock.advance(end - w.clock.now());
    await turn();
  };
  return w;
}
const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
const JOIN = { op: 'join', rack: [...KIT_RACK], skin: 'olive' };
// fight-event's poke: a Cannon shell lobbed a short way out behind the tank
// (f its own side). It makes a player active and hits nothing.
const POKE = { op: 'fire', w: 'cannon', a: 600, p: 8 };
const ofOp = (ws, op) => ws.got.filter((f) => f.op === op);
const lastOf = (ws, op) => ofOp(ws, op).pop();
const sideOf = (ws) => lastOf(ws, 'snap').you.side;
async function rproc(w, { boot = 'bootAAAAAAAAAAAA', send = w.send } = {}) {
  const { createWorldBoss } = await import(INDEX);
  const p = { socks: [], who: new Map(), calls: [], draw: 7, gate: null };
  const rest = async (method, path, body, prefer) => {
    if (p.gate) await p.gate(method, path);
    p.calls.push({ method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), at: w.clock.now() });
    return w.fake.rest(method, path, body, prefer);
  };
  p.wb = createWorldBoss({
    now: w.clock.now, rest, sendToDevice: send,
    report: (kind, err) => w.reports.push([kind, (err && err.message) || String(err)]),
    randInt: (n) => { p.draw = (p.draw * 48271) % 2147483647; return p.draw % n; },
    timers: w.timersOf(),
    identityOf: (ws) => (p.who.has(ws) ? p.who.get(ws) : null),
    nameOf: (ws) => (p.who.has(ws) ? `Tank ${p.who.get(ws).slice(-2)}` : null),
    squadOf: () => null,
    blockedBy: async () => new Set(),
    engine: { holdForWorldBoss: () => 'none', setRoomCapOffset: () => {} },
    env: { WORLD_BOSS: undefined, WB_DEV_IDS: '', WB_REVIEW_IDS: '', WB_TEST_SPAWN_AT: undefined, SB_HOST: '127.0.0.1' },
    script: STUB, volumes: STUB.HIT, tuning: TUNING, boot,
    sockets: () => p.socks,
  });
  p.player = (n) => {
    user(w, n);
    const ws = {
      readyState: 1, bufferedAmount: 0, caps: ['wb1'], clientAddr: null, got: [], closed: null,
      send(text) { this.got.push(JSON.parse(text)); },
      close(code, why) { this.readyState = 3; this.closed = [code, why]; },
    };
    p.socks.push(ws);
    p.who.set(ws, ID(n));
    p.wb.onHello(ws);
    return ws;
  };
  p.send = (ws, msg) => p.wb.route(ws, { type: 'wb', ...msg });
  await p.wb.start();
  return p;
}
// Today's row (its spawn spawnIn from now, at level) and tomorrow's, as the
// scheduler would have made them.
async function seedDays(w, { spawnIn, level = 1 }) {
  const now = w.clock.now();
  const post = async (day, at, lv) => {
    const r = await w.fake.rest('POST', '/world_boss_events?select=*', { day, spawn_at: new Date(at).toISOString(), level: lv }, 'return=representation');
    if (!r.ok) throw new Error(`seeding a day failed: ${r.status} ${r.code}`);
    return r.data[0];
  };
  const row = await post(brisbaneDay(now), now + spawnIn, level);
  await post(brisbaneDay(now + 24 * H), now + 24 * H, 2);
  return { id: row.id, spawnAt: now + spawnIn };
}
const eventRow = (w, id) => w.fake.tables.world_boss_events.find((r) => r.id === id);
const megaClaims = (p) => p.calls.filter((c) => c.method === 'PATCH' && /mega_alert_sent_at=is\.null/.test(c.path));

// ---- The cases -----------------------------------------------------------------------

t.case('copy and tags exact', async () => {
  const { COPY } = await need();
  eq(COPY.five, FIVE, 'the 5-minute alert, as spec 8.4 writes it');
  eq(COPY.mega('TWINSTING'), MEGA('TWINSTING'), 'the mega alert names the mega form');
  eq(COPY.testTag, 'cc-wb-test', 'a test alert collapses under its own tag');
  for (const b of Object.values(BOSSES)) eq(COPY.mega(b.mega), MEGA(b.mega), `the mega alert for ${b.mega}`);
  ok([COPY.five.title, COPY.five.body, COPY.five.url, COPY.mega('ECLIPSE TITAN').title, COPY.mega('ECLIPSE TITAN').body].every(ascii), 'every string is plain ASCII: no emoji, no symbol glyph');

  const w = world();
  const d1 = await device(w, 1, { quiet: false });
  const a = await w.alerts();
  const spawn = w.clock.now() + 300 * SEC;
  await a.sendFive(event(spawn));
  await a.sendMega({ id: 7, day: DAY0 }, 'TWINSTING', new Set(), 420);
  await a.sendTest(UUID(1), '5min');
  await a.sendTest(UUID(1), 'mega', 'HYDRA OVERLORD');
  eq(w.sends.map((s) => s.row.endpoint), [d1.endpoint, d1.endpoint, d1.endpoint, d1.endpoint], 'four sends to the one device');
  eq(w.sends.map((s) => s.payload), [FIVE, MEGA('TWINSTING'), { ...FIVE, tag: 'cc-wb-test' }, { ...MEGA('HYDRA OVERLORD'), tag: 'cc-wb-test' }], 'each payload is the spec\'s copy, a test alert with the test tag');
  eq(w.sends.map((s) => s.opts.tag), ['cc-wb', 'cc-wb-mega', 'cc-wb-test', 'cc-wb-test'], 'each send collapses under its tag on every transport');
  eq(w.sends.map((s) => s.row), w.sends.map(() => ({ endpoint: d1.endpoint, sub: d1.sub, platform: 'web' })), 'sendToDevice is handed the stored device');
  eq(COPY.five, FIVE, 'a send cannot change the copy');
});

t.case('quiet at night on by default for a new subscription', async () => {
  const { quietNow } = await need();
  // The migration's own column, read from the file the owner approves.
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const file = readdirSync(dir).find((f) => /_build10_world_boss\.sql$/.test(f));
  const sql = file ? readFileSync(new URL(file, dir), 'utf8') : '';
  ok(/add column quiet boolean not null default true/.test(sql), 'the migration starts every device with Quiet at night on');

  const w = world(bne(DAY0, 23));
  const d = await device(w, 1);          // no quiet, no tz: the defaults
  eq([d.quiet, d.tz, d.wb_alerts], [true, null, true], 'a new subscription reads quiet true and no zone');
  const a = await w.alerts();
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ quiet: 1 }), 'at 23:00 Brisbane it is skipped as quiet');
  eq(w.sends.length, 0, 'and nothing is sent');
  for (const row of [{ quiet: null, tz: null }, { quiet: true, tz: null }, { tz: 'Australia/Brisbane' }, {}]) {
    eq(quietNow(row, bne(DAY0, 23)), true, `quiet ${JSON.stringify(row)} at 23:00 Brisbane`);
  }
  w.clock.advance(13 * H);               // 12:00 the next day
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ sent: 1 }), 'at noon the same device is sent');
});

t.case('22:00 and 07:59 skipped; 08:00 sent', async () => {
  const { quietNow, localHour } = await need();
  const BNE = 'Australia/Brisbane';
  const at = [
    [bne(DAY0, 21, 59, 59), 21, false], [bne(DAY0, 22), 22, true], [bne(DAY0, 23, 59, 59), 23, true],
    [bne(DAY0, 0), 0, true], [bne(DAY0, 3, 30), 3, true], [bne(DAY0, 7, 59, 59), 7, true], [bne(DAY0, 8), 8, false], [bne(DAY0, 12), 12, false],
  ];
  for (const [ms, h, q] of at) {
    eq(localHour(BNE, ms), h, `local hour at ${new Date(ms).toISOString()}`);
    eq(quietNow({ tz: BNE, quiet: true }, ms), q, `quiet at ${String(h).padStart(2, '0')}h${q ? '' : ' (not)'}`);
  }
  // The same through a real send at each edge.
  for (const [ms, want] of [[bne(DAY0, 21, 59, 59), 1], [bne(DAY0, 22), 0], [bne(DAY0, 7, 59, 59), 0], [bne(DAY0, 8), 1]]) {
    const w = world(ms);
    await device(w, 1, { tz: BNE, quiet: true });
    const a = await w.alerts();
    const s = await a.sendFive(event(ms + 300 * SEC));
    eq([s.sent, s.quiet], [want, 1 - want], `a send at ${new Date(ms).toISOString()}`);
  }
});

t.case('time zones both sides of Brisbane and daylight saving', async () => {
  const { quietNow, localHour } = await need();
  // Summer (both Sydney and Auckland on daylight saving), winter (neither),
  // and an early morning.
  const SUMMER = utc('2026-12-15T11:00:00Z');
  const WINTER = utc('2026-07-15T11:00:00Z');
  const DAWN = utc('2026-07-15T21:30:00Z');
  const want = {
    'Australia/Perth': [19, 19, 5],         // +8, west of Brisbane
    'Australia/Brisbane': [21, 21, 7],      // +10
    'Australia/Sydney': [22, 21, 7],        // +11 in summer, +10 in winter
    'Pacific/Auckland': [0, 23, 9],         // +13 in summer, +12 in winter: east of Brisbane
  };
  for (const [tz, hours] of Object.entries(want)) {
    eq([localHour(tz, SUMMER), localHour(tz, WINTER), localHour(tz, DAWN)], hours, `${tz}: local hours in summer, winter and at dawn`);
    eq([SUMMER, WINTER, DAWN].map((ms) => quietNow({ tz, quiet: true }, ms)), hours.map((h) => h >= 22 || h < 8), `${tz}: quiet by its own hour`);
  }
  // Daylight saving's own edge: Sydney's clocks went forward at 2026-10-03
  // 16:00 UTC, so 11:30 UTC that day is 21:30 there and the next day 22:30.
  eq([localHour('Australia/Sydney', utc('2026-10-03T11:30:00Z')), localHour('Australia/Sydney', utc('2026-10-04T11:30:00Z'))], [21, 22], 'Sydney either side of its clock change');

  // One device in each zone, one send in summer at 11:00 UTC.
  const w = world(SUMMER);
  const dev = {};
  let n = 1;
  for (const tz of Object.keys(want)) dev[tz] = await device(w, n++, { tz, quiet: true });
  const a = await w.alerts();
  eq(await a.sendFive(event(SUMMER + 300 * SEC)), STATS({ sent: 2, quiet: 2 }), 'two awake, two at night');
  eq(sentTo(w), endpointsOf([dev['Australia/Perth'], dev['Australia/Brisbane']]), 'Perth (19:00) and Brisbane (21:00) are sent; Sydney (22:00) and Auckland (00:00) are not');
  // And in winter the same moment of the day reaches Sydney too.
  const w2 = world(WINTER);
  n = 1;
  for (const tz of Object.keys(want)) dev[tz] = await device(w2, n++, { tz, quiet: true });
  const a2 = await w2.alerts();
  eq(await a2.sendFive(event(WINTER + 300 * SEC)), STATS({ sent: 3, quiet: 1 }), 'in winter only Auckland (23:00) is at night');
  eq(sentTo(w2), endpointsOf([dev['Australia/Perth'], dev['Australia/Brisbane'], dev['Australia/Sydney']]), 'Sydney is 21:00 in winter');
});

t.case('invalid or unknown zone treated as Brisbane', async () => {
  const { quietNow, localHour } = await need();
  const night = bne(DAY0, 23, 15);
  const noon = bne(DAY0, 12, 15);
  for (const tz of [null, undefined, '', 'Mars/Olympus_Mons', 'not a zone', 'Australia/Brisbane ', 42, {}, ['Australia/Perth']]) {
    eq([localHour(tz, night), localHour(tz, noon)], [23, 12], `zone ${JSON.stringify(tz)} reads Brisbane's hours`);
    eq([quietNow({ tz, quiet: true }, night), quietNow({ tz, quiet: true }, noon)], [true, false], `zone ${JSON.stringify(tz)}: quiet by Brisbane's hour`);
  }
  // A zone the column takes (its check is only the characters) but no time
  // zone database knows.
  const w = world(night);
  const d = await device(w, 1, { tz: 'Mars/Phobos', quiet: true });
  eq(d.tz, 'Mars/Phobos', 'the column holds the unknown zone');
  const a = await w.alerts();
  eq(await a.sendFive(event(night + 300 * SEC)), STATS({ quiet: 1 }), 'at 23:15 Brisbane the device is skipped');
  w.clock.advance(13 * H);
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ sent: 1 }), 'at 12:15 Brisbane it is sent');
});

t.case('quiet off sends at any hour', async () => {
  const { quietNow } = await need();
  const hours = [[22, 0], [23, 59], [0, 0], [3, 0], [7, 59], [8, 0], [12, 0], [21, 59]];
  for (const [hh, mm] of hours) {
    eq(quietNow({ tz: 'Australia/Brisbane', quiet: false }, bne(DAY0, hh, mm)), false, `quiet off at ${hh}:${mm}`);
    eq(quietNow({ tz: 'Pacific/Auckland', quiet: false }, bne(DAY0, hh, mm)), false, `quiet off in Auckland at Brisbane ${hh}:${mm}`);
  }
  const w = world(bne(DAY0, 21));
  const d = await device(w, 1, { quiet: false });
  const on = await device(w, 2, { quiet: true });
  const a = await w.alerts();
  const got = [];
  for (const [hh, mm] of hours) {
    // The next moment that is hh:mm in Brisbane: the clock only goes forward.
    let ms = bne(DAY0, hh, mm);
    while (ms <= w.clock.now()) ms += 24 * H;
    w.clock.advance(ms - w.clock.now());
    const from = w.sends.length;
    const s = await a.sendFive(event(w.clock.now() + 300 * SEC));
    got.push([`${hh}:${mm}`, s.sent, sentTo(w, from).includes(d.endpoint), sentTo(w, from).includes(on.endpoint)]);
  }
  eq(got.map((g) => g[2]), hours.map(() => true), 'the device with Quiet at night off is sent at every hour');
  eq(got.map((g) => g[3]), hours.map(([hh]) => hh >= 8 && hh < 22), 'the one with it on only from 08:00 to 21:59');
});

t.case('a changed tz is used at the next send', async () => {
  const w = world(utc('2026-11-02T12:30:00Z'));      // Brisbane 22:30, Perth 20:30
  const d = await device(w, 5, { tz: 'Australia/Brisbane', quiet: true });
  const a = await w.alerts();
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ quiet: 1 }), 'at 22:30 in Brisbane the device is quiet');
  // The player is in Perth now: the page sends pushPrefs with the phone's
  // zone (8.2), through the real frame handler.
  const prefs = createPushPrefs({ rest: w.fake.rest, columns: () => true, clearSeatCopies: () => 0, now: w.clock.now });
  const ws = { userId: UUID(5), isGuest: false };
  const ans = await prefs.handle(ws, { type: 'pushPrefs', endpoint: d.endpoint, tz: 'Australia/Perth' });
  eq(ans && [ans.row, ans.tz, ans.quiet], [true, 'Australia/Perth', true], 'pushPrefs stored the new zone');
  w.clock.advance(MIN);
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ sent: 1 }), 'the next send reads it: 20:31 in Perth is sent');
  const ans2 = await prefs.handle(ws, { type: 'pushPrefs', endpoint: d.endpoint, tz: 'Pacific/Auckland' });
  eq(ans2 && ans2.tz, 'Pacific/Auckland', 'and again to Auckland');
  w.clock.advance(MIN);
  eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ quiet: 1 }), '01:32 in Auckland is quiet');
  // A device read in one run is read again in the next: nothing is cached
  // between runs but the zone's formatter.
  eq(w.fake.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/push_subscriptions?wb_alerts=is.true')).length, 3, 'each send read the rows afresh');
});

t.case('test alert ignores quiet hours and goes to own devices only', async () => {
  const w = world(bne(DAY0, 23, 30));
  const mine1 = await device(w, 1, { tz: 'Australia/Brisbane', quiet: true });
  const mine2 = await device(w, 1, { tz: 'Pacific/Auckland', quiet: true, platform: 'ios' });
  const off = await device(w, 1, { wb: false });       // World Boss alerts off on this one
  await device(w, 2, { quiet: false });
  await device(w, 3, { quiet: false, platform: 'android' });
  const a = await w.alerts();
  const s = await a.sendTest(UUID(1), '5min');
  eq(s, STATS({ sent: 2 }), 'both of the developer\'s devices are sent, at 23:30, with Quiet at night on');
  eq(sentTo(w), endpointsOf([mine1, mine2]), 'only the developer\'s own devices with World Boss alerts on');
  ok(!sentTo(w).includes(off.endpoint), 'a device that turned World Boss alerts off gets no test either');
  eq(w.sends.map((x) => [x.payload, x.opts]), w.sends.map(() => [{ ...FIVE, tag: 'cc-wb-test' }, { ttl: 300, tag: 'cc-wb-test' }]), 'the 5-minute copy, tag cc-wb-test, expiring after 300 s');
  const from = w.sends.length;
  eq(await a.sendTest(UUID(1).toUpperCase(), 'mega', 'TEMPEST STORMWING'), STATS({ sent: 2 }), 'the mega test, the id in any case');
  eq(w.sends.slice(from).map((x) => [x.payload, x.opts]), [0, 1].map(() => [{ ...MEGA('TEMPEST STORMWING'), tag: 'cc-wb-test' }, { ttl: 300, tag: 'cc-wb-test' }]), 'the mega copy under the test tag');
  const reads = w.fake.calls.filter((c) => c.method === 'GET');
  ok(reads.length === 2 && reads.every((c) => c.path.includes(`user_id=eq.${UUID(1)}`) && c.path.includes('wb_alerts=is.true')), 'each test reads only the developer\'s own rows');
  let refused = 0;
  for (const [id, kind] of [['not-an-id', '5min'], [UUID(1), 'later'], [null, 'mega']]) {
    try { await a.sendTest(id, kind); } catch { refused++; }
  }
  eq(refused, 3, 'an id that is not one, or a kind that is neither, is refused');
});

t.case('mega: not to anyone fighting; once per event', async () => {
  // The sender: the accounts in the fight are skipped, every device of them.
  {
    const w = world();
    const f1 = await device(w, 1, { quiet: false });
    const f2 = await device(w, 1, { quiet: false, platform: 'android' });
    const out1 = await device(w, 2, { quiet: false });
    const out2 = await device(w, 3);
    const a = await w.alerts();
    const s = await a.sendMega({ id: 7, day: DAY0 }, 'TWINSTING', new Set([UUID(1).toUpperCase(), UUID(9)]), 420);
    eq(s, STATS({ sent: 2, fighting: 2 }), 'two fighting devices skipped, two sent');
    eq(sentTo(w), endpointsOf([out1, out2]), 'only the accounts not in the fight');
    ok(![f1, f2].some((d) => sentTo(w).includes(d.endpoint)), 'neither of the fighter\'s devices');
  }

  // The runtime: the event's first merge is claimed on mega_alert_sent_at and
  // sent; a second arena's merge in the same event sends nothing.
  const w = rworld(bne(DAY0, 10));
  const D = await seedDays(w, { spawnIn: 10 * SEC, level: 1 });
  const fighters = [];
  for (let n = 1; n <= 5; n++) fighters.push(await device(w, n, { quiet: false }));
  const outsiders = [await device(w, 70), await device(w, 71, { platform: 'ios' })];
  await device(w, 72, { wb: false });
  const p = await rproc(w);
  await w.run(10 * SEC);
  const one = [];
  for (let n = 1; n <= 50; n++) { const ws = p.player(n); p.send(ws, JOIN); one.push(ws); }
  await w.run(4 * SEC);
  for (const ws of one.slice(0, 20)) p.send(ws, { ...POKE, f: sideOf(ws) });
  await w.run(16 * SEC);
  const mega1 = lastOf(one[0], 'mega');
  if (!ok(!!mega1, 'arena 1 merged')) return;
  const megaSends = () => w.sends.filter((s) => s.opts.tag === 'cc-wb-mega');
  eq(megaSends().map((s) => s.row.endpoint).sort(), endpointsOf(outsiders), 'the mega alert went to the two outsiders, none of the fifty in the fight');
  eq(megaSends().map((s) => s.payload), outsiders.map(() => MEGA(BOSSES.cratermaw.mega)), 'naming the level 1 mega form');
  eq(megaClaims(p).length, 1, 'claimed once');
  const row = eventRow(w, D.id);
  ok(row && row.mega_alert_sent_at != null && Math.abs(Date.parse(row.mega_alert_sent_at) - mega1.at) <= BEAT, `the claim was made as the merge began (${row && Date.parse(row.mega_alert_sent_at) - mega1.at} ms after it)`);
  ok(megaSends().every((s) => s.at - mega1.at <= BEAT), 'sent as the merge began');
  // Arena 2: sixteen more join after the merge and call their own.
  const two = [];
  for (let n = 51; n <= 66; n++) { const ws = p.player(n); p.send(ws, JOIN); two.push(ws); }
  if (!eq(lastOf(two[0], 'snap').arena, 2, 'the 51st opened arena 2')) return;
  await w.run(4 * SEC);
  for (const ws of two) p.send(ws, { ...POKE, f: sideOf(ws) });
  for (const ws of one) p.send(ws, { op: 'drive', d: 0 });
  await w.run(16 * SEC);
  ok(!!lastOf(two[0], 'mega'), 'arena 2 merged too');
  eq([megaSends().length, megaClaims(p).length], [2, 1], 'its merge claimed nothing and sent nothing: one mega alert an event');

  // A row whose mega alert the other process already claimed: no send here.
  const w2 = rworld(bne(DAY0, 10));
  const D2 = await seedDays(w2, { spawnIn: 10 * SEC, level: 2 });
  await device(w2, 70);
  w2.fake.tables.world_boss_events.find((r) => r.id === D2.id).mega_alert_sent_at = '2026-11-02T00:00:05+00:00';
  const p2 = await rproc(w2, { boot: 'bootBBBBBBBBBBBB' });
  await w2.run(10 * SEC);
  const socks = [];
  for (let n = 1; n <= 20; n++) { const ws = p2.player(n); p2.send(ws, JOIN); socks.push(ws); }
  await w2.run(4 * SEC);
  for (const ws of socks) p2.send(ws, { ...POKE, f: sideOf(ws) });
  await w2.run(16 * SEC);
  ok(!!lastOf(socks[0], 'mega'), 'the boss merged');
  eq([megaClaims(p2).length, w2.sends.filter((s) => s.opts.tag === 'cc-wb-mega').length], [1, 0], 'the claim was tried, refused, and nothing sent');

  // A claim the database does not answer is tried again 5 s later, three
  // times in all; then it is reported and nothing is sent.
  const merged = async (failures) => {
    const r = rworld(bne(DAY0, 10));
    await seedDays(r, { spawnIn: 10 * SEC, level: 5 });
    const out = await device(r, 70, { quiet: false });
    for (let k = 0; k < failures; k++) r.fake.failNext(503, null, { method: 'PATCH', path: /mega_alert_sent_at=is\.null/ });
    const q = await rproc(r);
    await r.run(10 * SEC);
    const list = [];
    for (let n = 1; n <= 20; n++) { const ws = q.player(n); q.send(ws, JOIN); list.push(ws); }
    await r.run(4 * SEC);
    for (const ws of list) q.send(ws, { ...POKE, f: sideOf(ws) });
    await r.run(30 * SEC);
    return { r, q, out, m: lastOf(list[0], 'mega') };
  };
  {
    const { r, q, out, m } = await merged(2);
    const claims = megaClaims(q);
    const first = claims.length ? claims[0].at : NaN;
    eq(claims.map((c) => c.at - first), [0, 5 * SEC, 10 * SEC], 'two failed claims, tried again 5 s apart');
    ok(first - m.at <= BEAT, `the first as the merge began (${first - m.at} ms after it)`);
    const sent = r.sends.filter((s) => s.opts.tag === 'cc-wb-mega');
    eq(sent.map((s) => [s.row.endpoint, s.payload, s.at]), [[out.endpoint, MEGA(BOSSES.warden.mega), claims[2] && claims[2].at]], 'the third won and sent');
  }
  {
    const { r, q } = await merged(3);
    eq([megaClaims(q).length, r.sends.filter((s) => s.opts.tag === 'cc-wb-mega').length], [3, 0], 'three failed claims: no fourth, nothing sent');
    ok(r.reports.some(([kind]) => kind === 'worldBossMegaAlert'), 'and the failure reported');
  }

  // A claim answered only after the merged arena has ended sends nothing:
  // "Join before it escapes" would be false. The event goes on in arena 2,
  // opened later, so it is the arena that is over, not the event.
  {
    const r = rworld(bne(DAY0, 10));
    await seedDays(r, { spawnIn: 10 * SEC, level: 1 });
    await device(r, 70, { quiet: false });
    const q = await rproc(r);
    let open = null;
    q.gate = (method, path) => (method === 'PATCH' && /mega_alert_sent_at=is\.null/.test(path) ? new Promise((go) => { open = go; }) : null);
    await r.run(10 * SEC);
    const list = [];
    for (let n = 1; n <= 50; n++) { const ws = q.player(n); q.send(ws, JOIN); list.push(ws); }
    await r.run(4 * SEC);
    for (const ws of list.slice(0, 20)) q.send(ws, { ...POKE, f: sideOf(ws) });
    await r.run(20 * SEC);
    const m = lastOf(list[0], 'mega');
    if (!ok(!!m && typeof open === 'function', 'the boss merged and its claim is held')) return;
    const late = q.player(51);
    q.send(late, JOIN);
    list.push(late);
    eq(lastOf(late, 'snap') && lastOf(late, 'snap').arena, 2, 'a 51st player opened arena 2');
    // Busy every minute so nobody is idled out, until arena 1's clock runs out.
    while (r.clock.now() < m.endsAt + 5 * SEC) {
      for (const ws of list) q.send(ws, { op: 'drive', d: 0 });
      await r.run(Math.min(MIN, m.endsAt + 5 * SEC - r.clock.now()));
    }
    const end = lastOf(list[0], 'end');
    ok(!!end && end.kind === 'escape', `arena 1 ended, its boss escaping at 0:00 (${end ? end.kind : 'no end frame'})`);
    ok(!lastOf(late, 'end') && q.wb.health().state === 'live', 'arena 2 and the event go on');
    q.gate = null;
    open();
    for (let k = 0; k < 6; k++) await turn();
    eq(megaClaims(q).length, 1, 'the claim went through');
    eq(r.sends.filter((s) => s.opts.tag === 'cc-wb-mega').length, 0, 'and no mega alert was sent for an arena already over');
  }
});

t.case('never more than 16 in flight; stops at 90 s and counts the rest', async () => {
  // 3,000 rows: 250 accounts of 12 devices each, interleaved by id, so every
  // account's devices are spread over all six pages and each keeps its ten
  // newest. Seeded straight into the table (a POST of 3,000 rows into the
  // fake checks its unique keys row against row), as PostgreSQL stores them.
  const seed = (w) => {
    const rows = w.fake.tables.push_subscriptions;
    for (let n = 1; n <= 250; n++) user(w, n);
    for (let i = 0; i < 3000; i++) {
      const n = (i % 250) + 1;
      const endpoint = `https://push.example.test/load/${i + 1}`;
      rows.push({
        id: i + 1, user_id: UUID(n), endpoint, sub: { endpoint, keys: { p256dh: 'p', auth: 'a' } },
        created_at: '2026-11-01T00:00:00+00:00', last_seen_at: new Date(w.clock.now() - ((i * 7919) % 3000) * SEC).toISOString().replace('Z', '+00:00').replace('.000', ''),
        platform: 'web', nudges: true, wb_alerts: true, tz: null, quiet: false,
      });
    }
  };
  // Each account's ten newest, by last_seen_at.
  const newest = (w) => {
    const by = new Map();
    for (const r of w.fake.tables.push_subscriptions) {
      if (!by.has(r.user_id)) by.set(r.user_id, []);
      by.get(r.user_id).push(r);
    }
    const out = [];
    for (const list of by.values()) out.push(...list.sort((x, y) => Date.parse(y.last_seen_at) - Date.parse(x.last_seen_at)).slice(0, 10).map((r) => r.endpoint));
    return out.sort();
  };

  // 200 ms a send: all 2,500 go out within the 90 s, sixteen at a time.
  {
    const w = world();
    seed(w);
    const T = slowTransport(w.clock, 200);
    // The devices still waiting (/health's pushesQueued), read at every send.
    let queuedSeen = 0;
    let a = null;
    a = await w.alerts({ send: (...x) => { queuedSeen = Math.max(queuedSeen, a.queued()); return T.send(...x); } });
    const start = w.clock.now();
    const s = await drive(w, T, a.sendFive(event(start + 300 * SEC)));
    eq(T.max, 16, 'sixteen sends in flight at the most, and the pool was full');
    eq(s, STATS({ sent: 2500 }), 'every account\'s ten devices were sent; the two over ten a account were not');
    eq(T.calls.map((c) => c.row.endpoint).sort(), newest(w), 'the ten each account was seen on last');
    ok(w.clock.now() - start <= 32 * SEC, `the run took ${(w.clock.now() - start) / 1000} s of sends 200 ms long`);
    const pages = w.fake.calls.filter((c) => c.method === 'GET');
    eq(pages.map((c) => c.path), [0, 500, 1000, 1500, 2000, 2500, 3000].map((last) => `/push_subscriptions?wb_alerts=is.true&id=gt.${last}&order=id.asc&limit=500&select=id,user_id,endpoint,sub,platform,tz,quiet,last_seen_at`), 'paged by id, 500 a page, until a short page');
    ok(w.yields >= 6, `the event loop was given a turn between pages (${w.yields} yields)`);
    ok(queuedSeen > 0 && a.queued() === 0, `the devices waiting were counted while it ran (${queuedSeen} at most) and none after`);
  }

  // A push service slowed to 1 s a send: at 90 s no new send starts, those
  // in flight finish, and the rest are counted unsent.
  {
    const w = world();
    seed(w);
    const T = slowTransport(w.clock, 1000);
    const a = await w.alerts({ send: T.send });
    const start = w.clock.now();
    const s = await drive(w, T, a.sendFive(event(start + 300 * SEC)));
    eq(T.max, 16, 'still sixteen at the most');
    ok(T.calls.every((c) => c.at < start + 90 * SEC), 'no send started at or after 90 s');
    eq(s, STATS({ sent: 16 * 90, unsent: 2500 - 16 * 90 }), 'ninety seconds of sixteen a second sent, the rest counted unsent');
    eq(w.clock.now() - start, 90 * SEC, 'the run ended as the last sends in flight came back');
    ok(w.reports.some(([kind, m]) => kind === 'worldBossAlerts' && /90 s/.test(m) && m.includes(String(2500 - 16 * 90))), `the stop was reported (${JSON.stringify(w.reports)})`);
  }

  // A page the database does not answer is asked for again, three times in
  // all; a page that never comes stops the reading there, the devices
  // already read are sent, and it is reported.
  {
    const w = world();
    seed(w);
    const a = await w.alerts();
    w.fake.failNext(503, null, { method: 'GET', path: /id=gt\.500&/ });
    w.fake.failNext(0, null, { method: 'GET', path: /id=gt\.500&/ });
    eq(await a.sendFive(event(w.clock.now() + 300 * SEC)), STATS({ sent: 2500 }), 'two failed reads of page 2, and the third read it');
    eq(w.fake.calls.filter((c) => c.method === 'GET' && c.path.includes('id=gt.500&')).length, 3, 'page 2 was asked for three times');
    const w2 = world();
    seed(w2);
    const a2 = await w2.alerts();
    for (let k = 0; k < 3; k++) w2.fake.failNext(503, null, { method: 'GET', path: /id=gt\.500&/ });
    const s2 = await a2.sendFive(event(w2.clock.now() + 300 * SEC));
    eq([s2.sent, w2.sends.length, w2.fake.calls.filter((c) => c.method === 'GET').length], [500, 500, 4], 'three failures: the first page\'s 500 devices are sent and nothing more is read');
    ok(w2.reports.some(([kind, m]) => kind === 'worldBossAlerts' && /could not read/.test(m)), 'and it is reported');
  }

  // Two runs at once (a developer's alert while the 5-minute alert is going
  // out) share the sixteen; each stops at its own 90 s, and a send that
  // waited for a slot past its run's 90 s is not made.
  {
    const w = world();
    seed(w);
    const T = slowTransport(w.clock, 1000);
    const a = await w.alerts({ send: T.send });
    const start = w.clock.now();
    let startMega = null;
    const mega = new Promise((r) => { startMega = r; }).then(() => a.sendMega({ id: 7, day: DAY0 }, 'TWINSTING', new Set(), 600));
    const [s5, sm] = await drive(w, T, Promise.all([a.sendFive(event(start + 300 * SEC)), mega]), (now) => { if (now - start >= 30 * SEC) startMega(); });
    eq(T.max, 16, 'sixteen in flight at the most across both runs');
    const fives = T.calls.filter((c) => c.opts.tag === 'cc-wb');
    const megas = T.calls.filter((c) => c.opts.tag === 'cc-wb-mega');
    ok(fives.length > 0 && fives.every((c) => c.at < start + 90 * SEC), `no 5-minute send at or after its 90 s (last at ${Math.max(...fives.map((c) => c.at)) - start} ms)`);
    ok(megas.length > 0 && megas.every((c) => c.at >= start + 30 * SEC && c.at < start + 120 * SEC), `the mega run's sends within its own 90 s (${Math.min(...megas.map((c) => c.at)) - start} to ${Math.max(...megas.map((c) => c.at)) - start} ms)`);
    eq([s5.sent, s5.sent + s5.unsent, sm.sent, sm.sent + sm.unsent], [fives.length, 2500, megas.length, 2500], 'each run counts its own sends and the rest');
  }

  // The runtime: while the 5-minute alert waits on the push services,
  // /health's pushesQueued and the developers' status count the devices not
  // yet reached (5.13), and none once it is done.
  {
    const r = rworld(bne(DAY0, 10));
    await seedDays(r, { spawnIn: 6 * MIN, level: 2 });
    for (let n = 1; n <= 20; n++) await device(r, n, { quiet: false });
    const T = slowTransport(r.clock, 200);
    const p = await rproc(r, { send: T.send });
    eq(p.wb.health().pushesQueued, 0, 'nothing queued before the alert');
    await r.run(60 * SEC);
    await turn();
    eq([T.calls.length, T.inFlight, p.wb.health().pushesQueued, p.wb.status().pushesQueued], [16, 16, 4, 4], 'sixteen in flight and four waiting, in /health and the status');
    for (const h of T.held.splice(0)) h.go();
    for (let k = 0; k < 4; k++) await turn();
    for (const h of T.held.splice(0)) h.go();
    for (let k = 0; k < 4; k++) await turn();
    eq([T.calls.length, p.wb.health().pushesQueued], [20, 0], 'all twenty sent, nothing left queued');
  }
});

t.case('10 devices per account at most; dead endpoints deleted', async () => {
  const w = world();
  // Account 7's thirteen devices, seen in a shuffled order and spread over
  // two pages (ids 1-13 and 501-...), with 500 devices of other accounts
  // between them.
  const seen = [5, 12, 1, 9, 13, 3, 7, 11, 2, 10, 6, 8, 4];   // minutes ago, by device
  const mine = [];
  for (let k = 0; k < 7; k++) mine.push(await device(w, 7, { quiet: false, seen: w.clock.now() - seen[k] * MIN }));
  for (let k = 0; k < 494; k++) await device(w, 100 + (k % 50), { quiet: false });
  for (let k = 7; k < 13; k++) mine.push(await device(w, 7, { quiet: false, seen: w.clock.now() - seen[k] * MIN }));
  ok(mine[0].id <= 500 && mine[12].id > 500, `account 7's devices are on two pages (ids ${mine[0].id} to ${mine[12].id})`);
  const ten = mine.filter((d, k) => seen[k] <= 10);
  // Three of account 7's ten are dead, and one answers an error (kept, and
  // counted unsent).
  const dead = [ten[0], ten[3], ten[6]];
  for (const d of dead) w.answers.set(d.endpoint, 'dead');
  w.answers.set(ten[1].endpoint, 'error');
  const a = await w.alerts();
  const s = await a.sendFive(event(w.clock.now() + 300 * SEC));
  const sevens = w.sends.filter((x) => x.row.endpoint.includes('/wb/7/'));
  eq(sevens.map((x) => x.row.endpoint).sort(), endpointsOf(ten), 'account 7 is sent its ten devices seen last, from both pages');
  eq(s, STATS({ sent: 494 + 6, dead: 3, unsent: 1 }), 'the others all sent, three dead, one error unsent');
  const left = new Set(w.fake.tables.push_subscriptions.map((r) => r.endpoint));
  eq(dead.map((d) => left.has(d.endpoint)), [false, false, false], 'the dead devices\' rows are deleted');
  ok(left.has(ten[1].endpoint) && left.size === 507 - 3, 'the device that answered an error, and every other row, is kept');
  const dels = w.fake.calls.filter((c) => c.method === 'DELETE');
  eq(dels.map((c) => c.path).sort(), dead.map((d) => `/push_subscriptions?endpoint=eq.${encodeURIComponent(d.endpoint)}`).sort(), 'deleted by endpoint, as the turn nudge deletes');

  // And one account's eleven native devices, all on one page.
  const w2 = world();
  const natives = [];
  for (let k = 0; k < 11; k++) natives.push(await device(w2, 9, { platform: k % 2 ? 'ios' : 'android', quiet: false, seen: w2.clock.now() - (11 - k) * MIN }));
  const a2 = await w2.alerts();
  eq(await a2.sendFive(event(w2.clock.now() + 300 * SEC)), STATS({ sent: 10 }), 'ten of eleven');
  eq(sentTo(w2), endpointsOf(natives.slice(1)), 'the oldest is the one left out');
  eq(w2.sends.map((x) => x.row.platform).sort(), natives.slice(1).map((d) => d.platform).sort(), 'each on its own transport');
});

t.case('the 5-minute alert never carries the level, boss or arena', async () => {
  const secret = [];
  for (const [id, b] of Object.entries(BOSSES)) secret.push(id, b.name, b.mega, b.arena, b.minion, ARENAS[b.arena].name);
  for (const L of LEVELS) if (L) secret.push(L.word);
  const leaks = (text) => secret.filter((s) => text.toLowerCase().includes(String(s).toLowerCase()));

  // The sender: the payload is the same whatever the row's level.
  const w = world();
  await device(w, 1, { quiet: false });
  const a = await w.alerts();
  for (let lv = 1; lv <= 5; lv++) await a.sendFive(event(w.clock.now() + 300 * SEC, lv, 10 + lv));
  eq(w.sends.length, 5, 'one send a level');
  eq(w.sends.map((s) => [s.payload, s.opts.tag]), w.sends.map(() => [FIVE, 'cc-wb']), 'every level sends the same words');
  eq(leaks(JSON.stringify(w.sends.map((s) => [s.payload, s.opts]))), [], 'no boss, mega form, arena, minion or level word in any of them');
  ok(w.sends.every((s) => !/[0-9]/.test(`${s.payload.title.replace('in 5 minutes', '')} ${s.payload.body}`) && s.payload.url === '/?wb=1' && !('lv' in s.payload) && !('level' in s.payload)), 'nor a level number, in the words (but their 5 minutes) or beside them');

  // The runtime: the schedule's 5-minute moment sends it, once, to every
  // device with alerts on, before anything of the boss is told.
  const r = rworld(bne(DAY0, 10));
  const D = await seedDays(r, { spawnIn: 6 * MIN, level: 4 });
  const d1 = await device(r, 1, { quiet: false });
  const d2 = await device(r, 2);
  await device(r, 3, { wb: false });
  const p = await rproc(r);
  const watch = p.player(99);
  await r.run(61 * SEC);
  eq(r.sends.map((s) => s.row.endpoint).sort(), endpointsOf([d1, d2]), 'the alert went to the two devices with World Boss alerts on');
  eq(r.sends.map((s) => [s.payload, s.opts.tag]), [0, 1].map(() => [FIVE, 'cc-wb']), 'the 5-minute copy');
  ok(r.sends.every((s) => s.at === D.spawnAt - 300 * SEC), `at the spawn's 300 s (${r.sends.map((s) => (D.spawnAt - s.at) / 1000)} s before it)`);
  eq(leaks(JSON.stringify(r.sends.map((s) => [s.payload, s.opts]))), [], 'nothing of the level 4 boss in it');
  ok(eventRow(r, D.id).alert_sent_at != null, 'the alert was claimed on the row');
  await r.run(4 * MIN);
  eq(r.sends.length, 2, 'and sent once');
  ok(watch.got.filter((f) => f.op === 'state').every((f) => f.live === null), 'the state before the spawn names no boss either');
});

t.case('expiry: five = seconds to spawn (<= 300); mega = clock left (<= 600)', async () => {
  const w = world();
  await device(w, 1, { quiet: false });
  const a = await w.alerts();
  const now = w.clock.now();
  const five = [];
  for (const ahead of [300 * SEC, 400 * SEC, 120.5 * SEC, 61 * SEC, 200, -5 * SEC]) {
    const from = w.sends.length;
    await a.sendFive(event(now + ahead));
    five.push(w.sends[from].opts.ttl);
  }
  eq(five, [300, 300, 120, 61, 1, 1], 'seconds to the spawn: at most 300, at least 1');
  const mega = [];
  for (const left of [420, 600, 700, 180.9, 0.4]) {
    const from = w.sends.length;
    await a.sendMega({ id: 7, day: DAY0 }, 'TWINSTING', new Set(), left);
    mega.push(w.sends[from].opts.ttl);
  }
  eq(mega, [420, 600, 600, 180, 1], 'the merged arena\'s clock left: at most 600, at least 1');
  const from = w.sends.length;
  await a.sendTest(UUID(1), 'mega');
  eq(w.sends[from].opts.ttl, 300, 'a test alert expires after 300 s');

  // Within a run the expiry is the moment, not the length: a device sent a
  // second later is held a second less.
  const w2 = world();
  for (let n = 1; n <= 20; n++) await device(w2, n, { quiet: false });
  const T = slowTransport(w2.clock, 1000);
  const a2 = await w2.alerts({ send: T.send });
  const t0 = w2.clock.now();
  await drive(w2, T, a2.sendFive(event(t0 + 300 * SEC)));
  eq(T.calls.map((c) => [(c.at - t0) / 1000, c.opts.ttl]), [...Array(16).fill([0, 300]), ...Array(4).fill([1, 299])], 'five: sixteen at once expire at the spawn, four a second later too');
  T.calls.length = 0;
  const t1 = w2.clock.now();
  await drive(w2, T, a2.sendMega({ id: 7, day: DAY0 }, 'ECLIPSE TITAN', new Set(), 420));
  eq(T.calls.map((c) => [(c.at - t1) / 1000, c.opts.ttl]), [...Array(16).fill([0, 420]), ...Array(4).fill([1, 419])], 'mega: the same, from the clock left');

  // The runtime: the mega alert expires with the merged arena's clock.
  const r = rworld(bne(DAY0, 10));
  await seedDays(r, { spawnIn: 10 * SEC, level: 3 });
  await device(r, 80, { quiet: false });
  const p = await rproc(r);
  await r.run(10 * SEC);
  const socks = [];
  for (let n = 1; n <= 20; n++) { const ws = p.player(n); p.send(ws, JOIN); socks.push(ws); }
  await r.run(4 * SEC);
  for (const ws of socks) p.send(ws, { ...POKE, f: sideOf(ws) });
  await r.run(16 * SEC);
  const m = lastOf(socks[0], 'mega');
  if (!ok(!!m, 'the boss merged')) return;
  const sent = r.sends.filter((s) => s.opts.tag === 'cc-wb-mega');
  const clockLeft = m.endsAt - m.at - MERGE_MS;    // the clock is held through the merge's 6 s
  eq(sent.map((s) => [s.payload, s.opts.ttl]), [[MEGA(BOSSES.hydra.mega), Math.floor(clockLeft / 1000)]], `the mega alert expires with the arena's clock (${clockLeft} ms left)`);
  ok(sent.length === 1 && sent[0].opts.ttl <= 600 && sent[0].opts.ttl >= 180, 'within 3:00 and 10:00');
});

await t.run();
