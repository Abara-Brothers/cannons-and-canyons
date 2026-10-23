// wb_schedule: the World Boss's daily schedule, headless (Plan S task S17;
// spec 5.3, 5.11, 5.13 and 13.3; owner answers 4, 5, 7, 14, 30 and 57).
//
// server/worldboss/schedule.js decides when each day's boss spawns and which
// level it is, and keeps to it: the Brisbane day, the day rows, the draws,
// the first boss after the deploy, a spawn missed by an outage, the 5-minute
// alert's moment, a developer's spawn move and the deploy freeze. Here it
// runs over server/worldboss/persist.js on test/wb/fake-rest.mjs, the
// in-memory PostgREST S16 built, on a virtual clock, so no case reaches any
// database (house rule 25) and a whole day runs in milliseconds. Two
// schedulers on one fake are two server processes during a deploy, each with
// its own persist: the races 5.3 is written against (the day row, the alert
// claim) are run for real, one request at a time each, interleaved.
//
// The case labels and their count (15) are the plan's. The times a case
// checks are written from the spec, not read from the module: Brisbane is
// UTC+10 here because 5.3 says so, so a module that drifted from the spec
// fails here rather than agreeing with itself.
//
// The scheduler calls the runtime (S18) at three moments, onSpawn(row, at),
// onAlert5(row) and onMissed(row). Each scheduler below records those calls
// with the clock's time, so a case reads what the runtime would have been
// told, and when.
import { randomInt } from 'node:crypto';
import { makeSuite, makeClock, makeArena } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { createPersist } from '../server/worldboss/persist.js';
import { stateFrame } from '../server/worldboss/protocol.js';
import { BOSSES, ARENAS, LEVELS, CLOCK_MS } from '../public/wb/wb-const.js';

// schedule.js is loaded inside the cases, so that before it exists every
// case fails on its own line rather than the whole suite on the import.
const SCHEDULE = new URL('../server/worldboss/schedule.js', import.meta.url);
let M = null;
async function need() {
  if (!M) M = await import(SCHEDULE);
  return M;
}

const t = makeSuite('wb_schedule');
const { ok, eq } = t;

const SEC = 1000;
const MIN = 60 * SEC;
const H = 60 * MIN;
const DAY = 24 * H;
// 5.3: Australia/Brisbane, UTC+10 with no daylight saving.
const OFFSET = 10 * H;

// Days as the table keeps them, and Brisbane wall-clock times on them.
const D0 = '2026-11-02';
const D1 = '2026-11-03';
const D2 = '2026-11-04';
const utcDay = (day) => Date.parse(`${day}T00:00:00Z`);
const plusDays = (day, n) => new Date(utcDay(day) + n * DAY).toISOString().slice(0, 10);
const startOf = (day) => utcDay(day) - OFFSET;
const endOf = (day) => startOf(day) + DAY;
const bne = (day, h, m = 0, s = 0, ms = 0) => startOf(day) + h * H + m * MIN + s * SEC + ms;

// A world: one fake database on one virtual clock, starting at t0.
function world(t0) {
  const clock = makeClock(t0);
  const fake = createFakeRest({ now: clock.now });
  const persist = createPersist({ rest: fake.rest, now: clock.now });
  return { clock, fake, persist };
}
// A rest that can be cut off: while net.down every request answers as
// sbRest does when the database cannot be reached (status 0, network).
function cutOff(w) {
  const net = { down: false };
  const rest = async (...a) => (net.down ? { ok: false, status: 0, code: 'network', data: null } : w.fake.rest(...a));
  return { net, rest };
}
// A rest where the other process gets in first: before the request `when`
// picks is passed on, `first()` is written to the database, as an update
// from another process landing between this one's read and its write.
function before(w, when, first) {
  return async (method, path, body, prefer) => {
    if (when(method, path, body)) await first();
    return w.fake.rest(method, path, body, prefer);
  };
}
// A server process on the world, booting now: its own persist and its own
// scheduler, with every callback recorded.
async function proc(w, { randInt = randomInt, rest = null, onSpawn = null, onAlert5 = null, onMissed = null } = {}) {
  const { createScheduler } = await need();
  const log = { spawn: [], alert: [], missed: [], reports: [] };
  const persist = createPersist({ rest: rest || w.fake.rest, now: w.clock.now });
  const s = createScheduler({
    persist, now: w.clock.now, randInt,
    onSpawn: (row, at) => { log.spawn.push({ day: row.day, id: row.id, spawn_at: row.spawn_at, level: row.level, at, t: w.clock.now() }); return onSpawn ? onSpawn(row, at) : undefined; },
    onAlert5: (row) => { log.alert.push({ day: row.day, id: row.id, spawn_at: row.spawn_at, t: w.clock.now() }); return onAlert5 ? onAlert5(row) : undefined; },
    onMissed: (row) => { log.missed.push({ day: row.day, id: row.id, state: row.state, t: w.clock.now() }); return onMissed ? onMissed(row) : undefined; },
    report: (kind, err) => log.reports.push([kind, err && err.message]),
  });
  return { s, log, persist };
}
// The clock moved on to `ms`, then one tick at that time. Answers the
// tick's rejection (an Error) or null.
async function go(w, p, ms) {
  const n = w.clock.now();
  if (ms < n) throw new Error(`go: the clock only moves forward (asked ${ms}, it is ${n})`);
  w.clock.advance(ms - n);
  try { await p.s.tick(w.clock.now()); return null; } catch (e) { return e; }
}
// Day rows made exactly as production makes them (persist.ensureDays), with
// the spawn and level a case wants.
async function seed(w, days, spawnOf, level = 3) {
  await w.persist.ensureDays(days, (day) => ({ spawn_at: spawnOf(day), level: typeof level === 'function' ? level(day) : level }));
}
const rowsOf = (w) => w.fake.tables.world_boss_events.slice().sort((a, b) => (a.day < b.day ? -1 : 1));
const rowOf = (w, day) => w.fake.tables.world_boss_events.find((r) => r.day === day) || null;
const ms = (v) => (v == null ? null : Date.parse(v));
const spawnOf = (w, day) => ms((rowOf(w, day) || {}).spawn_at);
// randInt stand-ins: always k (or k(n)), recording each n asked.
function pick(k, asked = []) {
  const f = (n) => { asked.push(n); return typeof k === 'function' ? k(n) : k; };
  f.asked = asked;
  return f;
}
function throws(fn, Type, m) {
  try { fn(); } catch (e) { return ok(e instanceof Type, `${m}: threw ${e && e.name}, want ${Type.name}`); }
  return ok(false, `${m}: did not throw`);
}

t.case('Brisbane day boundaries are a fixed +10', async () => {
  const { BRISBANE_OFFSET_MS, brisbaneDay, dayBounds } = await need();
  eq(BRISBANE_OFFSET_MS, 36000000, 'the offset is UTC+10 in milliseconds');
  eq(brisbaneDay(Date.UTC(2026, 10, 1, 13, 59, 59)), '2026-11-01', '13:59:59 UTC on 1 November is still 1 November in Brisbane');
  eq(brisbaneDay(Date.UTC(2026, 10, 1, 13, 59, 59, 999)), '2026-11-01', 'and so is its last millisecond');
  eq(brisbaneDay(Date.UTC(2026, 10, 1, 14, 0, 0)), '2026-11-02', '14:00 UTC is midnight in Brisbane');
  eq(dayBounds('2026-11-02'), { start: Date.UTC(2026, 10, 1, 14), end: Date.UTC(2026, 10, 2, 14) }, 'day D runs from (D-1) 14:00 UTC to D 14:00 UTC');
  eq(brisbaneDay(Date.UTC(2026, 11, 31, 14)), '2027-01-01', 'over the year end');
  eq(dayBounds('2027-01-01').start, Date.UTC(2026, 11, 31, 14), 'a new year begins at 14:00 UTC on 31 December');
  const leap = dayBounds('2028-02-29');
  eq(leap.end - leap.start, DAY, 'a leap day is a day');

  // Fixed: every day of 2026 and 2027 is 24 hours and starts at 14:00 UTC,
  // the days Sydney and Melbourne change their clocks included.
  let days = 0;
  const off = [];
  for (let d = Date.UTC(2026, 0, 1); d < Date.UTC(2028, 0, 1); d += DAY) {
    const day = new Date(d).toISOString().slice(0, 10);
    const next = new Date(d + DAY).toISOString().slice(0, 10);
    const b = dayBounds(day);
    days++;
    if (b.start !== d - OFFSET || b.end - b.start !== DAY || brisbaneDay(b.start) !== day || brisbaneDay(b.end - 1) !== day || brisbaneDay(b.end) !== next) off.push(day);
  }
  eq(days, 730, 'two years of days were walked');
  eq(off, [], 'every day of 2026 and 2027 is (D-1) 14:00 UTC to D 14:00 UTC');

  // Against the time zone database itself: Brisbane has kept no daylight
  // saving since 1992, so the fixed offset and Intl agree at every moment.
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit' });
  const tzDay = (x) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(x)).map((q) => [q.type, q.value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
  let samples = 0;
  const differ = [];
  for (let x = Date.UTC(2026, 0, 1); x < Date.UTC(2028, 0, 1); x += 37 * MIN + 13 * SEC) {
    samples++;
    if (brisbaneDay(x) !== tzDay(x) && differ.length < 5) differ.push(new Date(x).toISOString());
  }
  ok(samples > 28000, `the time zone database was sampled (${samples} moments)`);
  eq(differ, [], 'brisbaneDay agrees with Intl\'s Australia/Brisbane at every sampled moment');
  // The two days of 2026 when Sydney's clocks change.
  for (const x of [Date.UTC(2026, 3, 4, 15, 59), Date.UTC(2026, 3, 4, 16, 1), Date.UTC(2026, 9, 3, 15, 59), Date.UTC(2026, 9, 3, 16, 1)]) {
    eq(brisbaneDay(x), tzDay(x), `around a Sydney clock change (${new Date(x).toISOString()})`);
  }

  for (const bad of ['2026-11-31', '2026-13-01', '2026-02-29', '2026-1-01', '', 'tomorrow', 20261102, null]) {
    throws(() => dayBounds(bad), RangeError, `dayBounds(${JSON.stringify(bad)})`);
  }
  for (const bad of [NaN, Infinity, '0', null, undefined]) throws(() => brisbaneDay(bad), RangeError, `brisbaneDay(${String(bad)})`);
});

t.case('level weights within 2 points over 10,000 draws', async () => {
  const { drawLevel, createScheduler } = await need();
  // The table itself (answer 14): 0-29 -> 1, 30-54 -> 2, 55-74 -> 3, 75-89 -> 4, 90-99 -> 5.
  const counts = [0, 0, 0, 0, 0, 0];
  for (let r = 0; r < 100; r++) counts[drawLevel(r)]++;
  eq(counts.slice(1), [30, 25, 20, 15, 10], 'each level holds its share of 0-99 exactly');
  eq([0, 29, 30, 54, 55, 74, 75, 89, 90, 99].map((r) => drawLevel(r)), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5], 'the edges of each band');
  for (const bad of [-1, 100, 1.5, NaN, '3', null]) throws(() => drawLevel(bad), RangeError, `drawLevel(${String(bad)})`);

  // Drawn the way the server draws them, with crypto.randomInt.
  const n = 10000;
  const seen = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) seen[drawLevel(randomInt(100))]++;
  const want = [30, 25, 20, 15, 10];
  for (let lv = 1; lv <= 5; lv++) {
    const pct = (100 * seen[lv]) / n;
    ok(Math.abs(pct - want[lv - 1]) <= 2, `level ${lv}: ${pct.toFixed(2)}% of ${n} draws, want ${want[lv - 1]} +- 2`);
  }

  // And a day row's level is exactly that: drawLevel of randInt(100), asked
  // straight after the row's spawn is drawn.
  const w = world(bne(D0, 10));
  const calls = [];
  const rec = (k) => { const v = randomInt(k); calls.push([k, v]); return v; };
  const s = createScheduler({ persist: w.persist, now: w.clock.now, randInt: rec, onSpawn: () => {} });
  await s.tick(w.clock.now());
  const rows = rowsOf(w);
  eq(rows.map((r) => r.day), [D0, D1], 'the first tick made today\'s and tomorrow\'s rows');
  eq(calls.length, 4, 'four draws: a spawn and a level for each row');
  if (calls.length === 4 && rows.length === 2) {
    eq([calls[1][0], calls[3][0]], [100, 100], 'each level is drawn from 0-99');
    eq(rows.map((r) => r.level), [drawLevel(calls[1][1]), drawLevel(calls[3][1])], 'and stored as drawLevel of that draw');
  }
});

t.case('8-hour gap', async () => {
  const { drawSpawn } = await need();
  const start = startOf(D0), end = endOf(D0);
  const now = start - 6 * H; // drawn the day before, as tomorrow's row is
  for (const [prev, lo, what] of [
    [start + 90 * MIN, start + 90 * MIN + 8 * H, 'a previous spawn 1 h 30 min into the day'],
    [start - 30 * MIN, start + 7 * H + 30 * MIN, 'a previous spawn at 23:30 the day before'],
    [start - 9 * H, start, 'a previous spawn more than 8 h before the day begins'],
  ]) {
    let below = 0, past = 0, min = Infinity;
    for (let i = 0; i < 1000; i++) {
      const x = drawSpawn({ day: D0, prevSpawnAt: prev, now, first: false, randInt: randomInt });
      if (!(x >= lo)) below++;
      if (!(x < end)) past++;
      if (x < min) min = x;
    }
    eq(below, 0, `${what}: no draw of 1,000 lands before ${new Date(lo).toISOString()}`);
    eq(past, 0, `${what}: none at or after the day's end`);
    ok(min - lo < 30 * MIN, `${what}: and the draws reach down to the bound (lowest ${(min - lo) / SEC} s above it)`);
  }
  // The bound is tight: the lowest draw is the first whole second at or
  // after prev + 8 h.
  eq(drawSpawn({ day: D0, prevSpawnAt: start + 90 * MIN, now, first: false, randInt: pick(0) }), start + 90 * MIN + 8 * H, 'prev + 8 h exactly, when that is a whole second');
  eq(drawSpawn({ day: D0, prevSpawnAt: start + 90 * MIN + 250, now, first: false, randInt: pick(0) }), start + 90 * MIN + 8 * H + SEC, 'the next whole second, when prev + 8 h is not');
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now, first: false, randInt: pick(0) }), start, 'with no previous spawn the whole day is open (answer 5)');

  // The scheduler draws tomorrow from today's row.
  const w = world(bne(D0, 10));
  await seed(w, [D0], () => bne(D0, 23, 30));
  const p = await proc(w, { randInt: pick(0) });
  await p.s.tick(w.clock.now());
  eq(spawnOf(w, D1), bne(D0, 23, 30) + 8 * H, 'tomorrow\'s lowest spawn is today\'s + 8 h');
  const w2 = world(bne(D0, 10));
  await seed(w2, [D0], () => bne(D0, 23, 30));
  const p2 = await proc(w2);
  await p2.s.tick(w2.clock.now());
  ok(spawnOf(w2, D1) >= bne(D0, 23, 30) + 8 * H && spawnOf(w2, D1) < endOf(D1), 'and a real draw keeps the gap inside tomorrow');
});

t.case('uniform to the second', async () => {
  const { drawSpawn } = await need();
  const start = startOf(D0), end = endOf(D0);
  const now = start + 12 * H + 34 * MIN + 56 * SEC + 789; // a now with milliseconds
  let off = 0;
  for (let i = 0; i < 1000; i++) {
    const a = drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: randomInt });
    const b = drawSpawn({ day: D1, prevSpawnAt: now + 321, now, first: false, randInt: randomInt });
    if (a % 1000 !== 0 || b % 1000 !== 0) off++;
  }
  eq(off, 0, 'every draw of 2,000 is a whole second, whatever the milliseconds of now and the previous spawn');

  // randInt is asked for the number of whole seconds in the range, and its
  // answer k is the k-th of them: each second equally likely.
  const lo = Math.ceil((now + 30 * MIN) / SEC) * SEC;
  const asked = [];
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: pick(0, asked) }), lo, 'k = 0 is the first whole second of the range');
  eq(asked, [(end - lo) / SEC], 'randInt is asked for the count of whole seconds in [lo, end)');
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: pick((n) => n - 1) }), end - SEC, 'k = n - 1 is the last whole second before the day ends');
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: pick(1234) }), lo + 1234 * SEC, 'k is k seconds after the first');

  // Over the whole day (answer 5: any time of the 24 hours), every hour
  // gets its share: 24,000 draws, 1,000 an hour expected (sd about 31).
  const bins = new Array(24).fill(0);
  for (let i = 0; i < 24000; i++) bins[Math.floor((drawSpawn({ day: D0, prevSpawnAt: null, now: start - H, first: false, randInt: randomInt }) - start) / H)]++;
  const bad = bins.map((c, h) => [h, c]).filter(([, c]) => Math.abs(c - 1000) > 150);
  eq(bad, [], 'every hour of the day holds 1,000 +- 150 of 24,000 draws');

  // A randInt answering outside [0, n) is refused, never written.
  for (const k of [(n) => n, -1, 0.5, '3']) throws(() => drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: pick(k) }), RangeError, `randInt answering ${String(k)}`);
});

t.case('first ever: at least 30 minutes after now; under 45 left -> tomorrow only', async () => {
  const { drawSpawn } = await need();
  const end = endOf(D0);
  const now = bne(D0, 10);
  let early = 0, late = 0;
  for (let i = 0; i < 1000; i++) {
    const x = drawSpawn({ day: D0, prevSpawnAt: null, now, first: true, randInt: randomInt });
    if (x < now + 30 * MIN) early++;
    if (x >= end) late++;
  }
  eq([early, late], [0, 0], 'a first spawn is never under 30 minutes after now, nor past the day');
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now: end - 45 * MIN, first: true, randInt: pick(0) }), end - 15 * MIN, 'with exactly 45 minutes left: drawn in the last 15');
  eq(drawSpawn({ day: D0, prevSpawnAt: null, now: end - 45 * MIN + 1, first: true, randInt: pick(0) }), null, 'with under 45 minutes left: no spawn today');

  // The tables just made, mid-morning: today's row and tomorrow's.
  const w = world(now);
  const a = await proc(w);
  await a.s.tick(now);
  const rows = rowsOf(w);
  eq(rows.map((r) => [r.day, r.state]), [[D0, 'scheduled'], [D1, 'scheduled']], 'today\'s and tomorrow\'s rows, both scheduled');
  if (rows.length === 2) {
    ok(ms(rows[0].spawn_at) >= now + 30 * MIN && ms(rows[0].spawn_at) < end, 'today\'s first spawn is at least 30 minutes away and today');
    ok(ms(rows[1].spawn_at) >= ms(rows[0].spawn_at) + 8 * H && ms(rows[1].spawn_at) < endOf(D1), 'tomorrow\'s keeps the 8 hours from it');
    eq(a.s.next() && [a.s.next().day, a.s.next().spawn_at], [D0, ms(rows[0].spawn_at)], 'next() is today\'s');
  }
  eq([a.log.spawn.length, a.log.alert.length, a.log.missed.length], [0, 0, 0], 'nothing spawned, alerted or missed');

  // The tables just made at 23:45, 15 minutes before midnight: only
  // tomorrow's row, and still no sooner than 30 minutes after now (the
  // deploy's window, answer 57), though tomorrow begins in 15.
  const w2 = world(bne(D0, 23, 45));
  const b = await proc(w2, { randInt: pick(0) });
  await b.s.tick(w2.clock.now());
  eq(rowsOf(w2).map((r) => r.day), [D1], 'tomorrow\'s row only');
  eq(spawnOf(w2, D1), bne(D0, 23, 45) + 30 * MIN, 'its lowest draw is 30 minutes after now, not tomorrow\'s first second');
  eq(b.s.next() && b.s.next().day, D1, 'next() is tomorrow\'s');
  // A restart before midnight does not draw today's row after all: it would
  // be drawn over a day mostly gone, and spawn into the deploy or be missed.
  const b2 = await proc(w2);
  await go(w2, b2, bne(D0, 23, 50));
  eq(rowsOf(w2).map((r) => r.day), [D1], 'a process starting at 23:50 makes no row for today either');
  eq([b2.log.spawn.length, b2.log.missed.length], [0, 0], 'and spawns or misses nothing');
  // With 40 minutes left the same: tomorrow's row only, its first second
  // already 40 minutes away.
  const w3 = world(bne(D0, 23, 20));
  const c = await proc(w3, { randInt: pick(0) });
  await c.s.tick(w3.clock.now());
  eq(rowsOf(w3).map((r) => [r.day, ms(r.spawn_at)]), [[D1, startOf(D1)]], 'with 40 minutes left: tomorrow only, from its first second');
  // With exactly 45 minutes left, today's row is made, in its last 15.
  const w4 = world(end - 45 * MIN);
  const d = await proc(w4);
  await d.s.tick(w4.clock.now());
  eq(rowsOf(w4).map((r) => r.day), [D0, D1], 'with exactly 45 minutes left: today and tomorrow');
  ok(spawnOf(w4, D0) >= end - 15 * MIN && spawnOf(w4, D0) < end, 'today\'s spawn in the last 15 minutes');
});

t.case('one row per day; racing processes read the winner', async () => {
  // Two processes at once on empty tables, drawing differently: one picks
  // the first second of every range, the other the last.
  const now = bne(D0, 10);
  const w = world(now);
  const a = await proc(w, { randInt: pick(0) });
  const b = await proc(w, { randInt: pick((n) => n - 1) });
  await Promise.all([a.s.tick(now), b.s.tick(now)]);
  const rows = rowsOf(w);
  eq(rows.map((r) => r.day), [D0, D1], 'one row a day');
  const posts = w.fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_events'));
  eq(posts.length, 4, 'both processes drew and inserted both days (a real race)');
  const drawsToday = posts.filter((c) => c.body.day === D0).map((c) => ms(c.body.spawn_at));
  ok(drawsToday.length === 2 && drawsToday[0] !== drawsToday[1], 'and their draws for today differed');
  const na = a.s.next(), nb = b.s.next();
  ok(!!na && !!nb, 'both have a next spawn');
  if (na && nb) {
    eq([na.id, na.day, na.spawn_at, na.level], [nb.id, nb.day, nb.spawn_at, nb.level], 'both read the same row');
    eq(na.spawn_at, spawnOf(w, D0), 'the row that won');
    ok(drawsToday.includes(na.spawn_at), 'which is one of the two draws');
  }

  // At the rollover, the same: both make the day after tomorrow's row at
  // once, and both read the one that won.
  const w2 = world(bne(D0, 23, 59, 50));
  const c = await proc(w2, { randInt: pick(0) });
  const d = await proc(w2, { randInt: pick((n) => n - 1) });
  await Promise.all([c.s.tick(w2.clock.now()), d.s.tick(w2.clock.now())]);
  eq(rowsOf(w2).map((r) => r.day), [D1], 'ten seconds before midnight on a first day: tomorrow only');
  w2.clock.advance(10 * SEC);
  await Promise.all([c.s.tick(w2.clock.now()), d.s.tick(w2.clock.now())]);
  eq(rowsOf(w2).map((r) => r.day), [D1, D2], 'at midnight: the new tomorrow, once');
  const posts2 = w2.fake.calls.filter((x) => x.method === 'POST' && x.path.startsWith('/world_boss_events') && x.body.day === D2);
  eq(posts2.length, 2, 'both drew it');
  eq(c.s.next() && [c.s.next().id, c.s.next().spawn_at], d.s.next() && [d.s.next().id, d.s.next().spawn_at], 'and both read the same next spawn');

  // One process's own ticks never overlap: one called while another runs
  // is that same tick.
  const w3 = world(now);
  const e = await proc(w3);
  const t1 = e.s.tick(now);
  const t2 = e.s.tick(now);
  ok(t1 === t2, 'a tick called while one runs shares it');
  await t1;
  eq(w3.fake.calls.filter((x) => x.method === 'POST').length, 2, 'so each day is inserted once');

  // At the spawn: a process that finds the row already made live by the
  // other leaves it to the runtime's lease (S18) and does not open it again,
  // though its own view of the rows was 21 s old.
  const S = bne(D0, 12);
  const w4 = world(bne(D0, 6));
  await seed(w4, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  let making = null;
  const g = await proc(w4, { onSpawn: (row, at) => { making = w4.persist.setLive(row.id, at); return making; } });
  const h = await proc(w4);
  await g.s.tick(w4.clock.now());
  await h.s.tick(w4.clock.now());
  await go(w4, h, S - 20 * SEC);
  await go(w4, g, S);
  eq(making && await making, true, 'one process spawned it and its runtime made it live');
  await go(w4, h, S + SEC);
  eq([g.log.spawn.length, h.log.spawn.length], [1, 0], 'the other did not open it again');
  eq(h.s.next() && h.s.next().day, D1, 'its next spawn is tomorrow\'s');
  eq(h.s.freeze(S + SEC), true, 'and it holds the freeze for the live event');
});

t.case('outage within 10 minutes spawns 60 s after boot with 10:00', async () => {
  const S = bne(D0, 12);
  // The process that made the rows went down before the spawn. This one
  // boots 9 minutes after it.
  const w = world(bne(D0, 6));
  await seed(w, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  const stored = rowOf(w, D0).spawn_at;
  w.clock.advance(S + 9 * MIN - w.clock.now());
  const boot = w.clock.now();
  const p = await proc(w);
  await p.s.tick(boot);
  eq([p.log.spawn.length, p.log.missed.length], [0, 0], 'at boot: neither spawned nor missed');
  await go(w, p, boot + 60 * SEC - 1);
  eq(p.log.spawn.length, 0, 'not before 60 s');
  await go(w, p, boot + 60 * SEC);
  eq(p.log.spawn.map((c) => [c.day, c.at, c.t]), [[D0, boot + 60 * SEC, boot + 60 * SEC]], 'spawned 60 s after boot, and told at that moment');
  eq(rowOf(w, D0).spawn_at, stored, 'the published spawn_at is untouched');
  eq(rowOf(w, D0).moved_at, null, 'and the row was not moved');
  // A full 10:00: a fight opened at the `at` it was handed, at the moment
  // it was handed it, has all of its clock. Opened at the published time
  // instead, it would already have lost those minutes.
  const at = boot + 60 * SEC;
  eq(makeArena({ t0: at, openAt: at }).fight.clockLeft(at), CLOCK_MS, 'the fight opened at `at` has its full 10:00');
  ok(makeArena({ t0: at, openAt: S }).fight.clockLeft(at) < CLOCK_MS - 9 * MIN, '(opened at spawn_at it would not)');
  await go(w, p, boot + 61 * SEC);
  await go(w, p, boot + 10 * MIN);
  eq(p.log.spawn.length, 1, 'spawned once');
  eq(p.s.next() && p.s.next().day, D1, 'next() moved on to tomorrow');

  // Back exactly 10 minutes after: still spawned, 60 s after boot.
  const w2 = world(bne(D0, 6));
  await seed(w2, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  w2.clock.advance(S + 10 * MIN - w2.clock.now());
  const q = await proc(w2);
  await q.s.tick(w2.clock.now());
  await go(w2, q, S + 11 * MIN);
  eq(q.log.spawn.map((c) => c.at), [S + 11 * MIN], 'back exactly 10 minutes after: spawned 60 s after boot');
  eq(q.log.missed.length, 0, 'not missed');

  // Back 5 s after the spawn: the players were cut off by the restart all
  // the same, so they get their minute too.
  const w3 = world(bne(D0, 6));
  await seed(w3, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  w3.clock.advance(S + 5 * SEC - w3.clock.now());
  const r = await proc(w3);
  await r.s.tick(w3.clock.now());
  await go(w3, r, S + 65 * SEC);
  eq(r.log.spawn.map((c) => c.at), [S + 65 * SEC], 'back 5 s after: spawned 60 s after boot');

  // A process that was up at the spawn spawns at the published time itself
  // (5.3: a published time does not move).
  const w4 = world(bne(D0, 6));
  await seed(w4, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  const u = await proc(w4);
  await u.s.tick(w4.clock.now());
  await go(w4, u, S - SEC);
  eq(u.log.spawn.length, 0, 'not a second early');
  await go(w4, u, S + 400);
  eq(u.log.spawn.map((c) => [c.at, c.t]), [[S, S + 400]], 'up at the spawn: spawned at spawn_at, on the next tick');

  // A process that was up, but could not reach the database at the spawn,
  // is back when the database answers: it cannot open a fight it cannot
  // read, and opening it at spawn_at minutes late would cut its clock.
  const w5 = world(bne(D0, 6));
  await seed(w5, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  const link = cutOff(w5);
  const v = await proc(w5, { rest: link.rest });
  await v.s.tick(w5.clock.now());
  await go(w5, v, S - 2 * MIN);
  link.net.down = true;
  const fails = [];
  for (const x of [S, S + MIN, S + 3 * MIN]) fails.push(await go(w5, v, x));
  ok(fails.every((e) => e && e.status === 0), 'while the database is down every tick rejects with no answer (status 0)');
  eq(v.log.spawn.length, 0, 'and nothing spawns');
  link.net.down = false;
  const back = S + 3 * MIN + SEC;
  eq(await go(w5, v, back), null, 'the database back: the tick resolves');
  eq(v.log.spawn.length, 0, 'not yet');
  await go(w5, v, back + 60 * SEC);
  eq(v.log.spawn.map((c) => c.at), [back + 60 * SEC], '60 s after the database came back');
  eq(makeArena({ t0: back + 60 * SEC, openAt: back + 60 * SEC }).fight.clockLeft(back + 60 * SEC), CLOCK_MS, 'with a full 10:00');
  eq([p.log.reports, q.log.reports, r.log.reports, u.log.reports, v.log.reports].flat(), [], 'nothing reported');
});

t.case('outage beyond 10 minutes marks missed', async () => {
  const S = bne(D0, 12);
  const w = world(bne(D0, 6));
  await seed(w, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  w.clock.advance(S + 10 * MIN + 1 - w.clock.now());
  const p = await proc(w);
  await p.s.tick(w.clock.now());
  eq(rowOf(w, D0).state, 'missed', 'back 10 minutes and 1 ms after the spawn: the row is missed');
  eq(p.log.missed.map((c) => [c.day, c.state]), [[D0, 'missed']], 'the runtime is told once');
  eq(p.log.spawn.length, 0, 'nothing spawns');
  eq(rowOf(w, D0).spawn_at && ms(rowOf(w, D0).spawn_at), S, 'the spawn time stays as published');
  eq(p.s.next() && p.s.next().day, D1, 'next() is tomorrow\'s');
  eq(p.s.freeze(w.clock.now()), false, 'and nothing is frozen any more');
  await go(w, p, S + 20 * MIN);
  eq([p.log.missed.length, p.log.spawn.length], [1, 0], 'later ticks change nothing');
  // A second process booting later sees the row missed and leaves it.
  const q = await proc(w);
  await go(w, q, S + 30 * MIN);
  eq([q.log.missed.length, q.log.spawn.length], [0, 0], 'a later process neither misses it again nor spawns it');

  // Nobody was up for two days: both earlier days' rows, still scheduled,
  // are missed at boot, and today's and tomorrow's rows are there.
  const DM2 = plusDays(D0, -2), DM1 = plusDays(D0, -1);
  const w2 = world(bne(DM2, 6));
  await seed(w2, [DM2, DM1], (day) => bne(day, 12));
  w2.clock.advance(bne(D0, 9) - w2.clock.now());
  const r = await proc(w2);
  await r.s.tick(w2.clock.now());
  eq(rowsOf(w2).map((x) => [x.day, x.state]), [[DM2, 'missed'], [DM1, 'missed'], [D0, 'scheduled'], [D1, 'scheduled']], 'two days down: their rows missed, today\'s and tomorrow\'s made');
  eq(r.log.missed.map((c) => c.day).sort(), [DM2, DM1], 'each missed once');

  // A spawn planned for 60 s after boot that cannot be confirmed in time:
  // by the time the database answers it is over 10 minutes after the
  // spawn, and the row is missed.
  const w3 = world(bne(D0, 6));
  await seed(w3, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  w3.clock.advance(S + 9 * MIN + 30 * SEC - w3.clock.now());
  const link = cutOff(w3);
  const v = await proc(w3, { rest: link.rest });
  await v.s.tick(w3.clock.now());
  const T = S + 10 * MIN + 30 * SEC;
  link.net.down = true;
  ok((await go(w3, v, T)) !== null, 'at the planned moment the database is down');
  link.net.down = false;
  await go(w3, v, T + 30 * SEC);
  eq([v.log.spawn.length, rowOf(w3, D0).state], [0, 'missed'], 'answering 30 s later, 11 minutes after the spawn: missed');

  // The other process opens the event at the very moment this one marks it
  // missed, and the database takes the other's update first: the row is
  // not missed, and the runtime is not told it was.
  const w4 = world(bne(D0, 6));
  await seed(w4, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  w4.clock.advance(S + 11 * MIN - w4.clock.now());
  const x = await proc(w4, {
    rest: before(w4, (method, path, body) => method === 'PATCH' && body && body.state === 'missed',
      () => w4.fake.rest('PATCH', `/world_boss_events?day=eq.${D0}&state=eq.scheduled`, { state: 'live', started_at: new Date(w4.clock.now()).toISOString() })),
  });
  await x.s.tick(w4.clock.now());
  eq([rowOf(w4, D0).state, x.log.missed.length], ['live', 0], 'made live by the other first: not missed');
  eq(x.s.freeze(w4.clock.now()), true, 'it holds the freeze for the live event');
  eq(x.s.next() && x.s.next().day, D1, 'and its next spawn is tomorrow\'s');
  eq([p.log.reports, q.log.reports, r.log.reports, v.log.reports, x.log.reports].flat(), [], 'nothing reported');
});

t.case('5-minute alert claimed once by two processes, at most once a day', async () => {
  const S = bne(D0, 12), S2 = bne(D1, 9);
  const w = world(bne(D0, 6));
  await seed(w, [D0, D1], (day) => (day === D0 ? S : S2));
  const a = await proc(w);
  const b = await proc(w);
  await Promise.all([a.s.tick(w.clock.now()), b.s.tick(w.clock.now())]);
  const both = async (x) => { w.clock.advance(x - w.clock.now()); await Promise.all([a.s.tick(x), b.s.tick(x)]); };
  const alerts = () => [...a.log.alert, ...b.log.alert];
  await both(S - 300 * SEC - 1);
  eq(alerts().length, 0, 'not a millisecond before spawn_at - 300 s');
  await both(S - 300 * SEC);
  eq(alerts().map((c) => [c.day, c.spawn_at, c.t]), [[D0, S, S - 300 * SEC]], 'at spawn_at - 300 s: one alert between the two processes');
  eq(ms(rowOf(w, D0).alert_sent_at), S - 300 * SEC, 'claimed in the row (alert_sent_at)');
  for (const x of [S - 299 * SEC, S - 200 * SEC, S - 61 * SEC, S - 60 * SEC]) await both(x);
  eq(alerts().length, 1, 'later ticks inside the window send nothing more');
  const c = await proc(w);
  await go(w, c, S - 59 * SEC);
  eq(c.log.alert.length, 0, 'nor does a process booting inside the window after it went out');
  await both(S);
  await both(S2 - 300 * SEC);
  eq(alerts().map((x) => x.day), [D0, D1], 'tomorrow\'s alert once too: one a day');
  for (const x of [S2 - 200 * SEC, S2]) await both(x);
  eq(alerts().length, 2, 'and still one each');

  // A claim that gets no answer is not counted as sent or lost: the next
  // tick claims it.
  const w2 = world(bne(D0, 6));
  await seed(w2, [D0, D1], (day) => (day === D0 ? S : S2));
  const d = await proc(w2);
  await d.s.tick(w2.clock.now());
  w2.fake.failNext(0, null, { method: 'PATCH', path: /alert_sent_at=is\.null/ });
  const e = await go(w2, d, S - 300 * SEC);
  ok(e && e.status === 0, 'the claim got no answer: the tick rejects');
  eq(d.log.alert.length, 0, 'nothing sent');
  await go(w2, d, S - 299 * SEC);
  eq(d.log.alert.map((x) => x.t), [S - 299 * SEC], 'the next tick claims and sends it');
  await go(w2, d, S - 200 * SEC);
  eq(d.log.alert.length, 1, 'once');

  // The alert is not waited for (a send to every device can take 90 s), and
  // one that fails is reported, never thrown into the schedule.
  const w3 = world(bne(D0, 6));
  await seed(w3, [D0, D1], (day) => (day === D0 ? S : S2));
  let finish = null;
  const f = await proc(w3, { onAlert5: () => new Promise((_, no) => { finish = no; }) });
  await f.s.tick(w3.clock.now());
  eq(await go(w3, f, S - 300 * SEC), null, 'the tick resolves while the alert is still being sent');
  ok(typeof finish === 'function', 'the alert was started');
  if (finish) finish(new Error('push host down'));
  await new Promise((r) => setTimeout(r, 0));
  eq(f.log.reports, [['worldBossAlert5', 'push host down']], 'its failure is reported');
  await go(w3, f, S);
  eq(f.log.spawn.map((x) => x.at), [S], 'and the spawn still comes at its time');
  // A callback that throws at once is reported the same way, and is not
  // called again.
  const w4 = world(bne(D0, 6));
  await seed(w4, [D0, D1], (day) => (day === D0 ? S : S2));
  const g = await proc(w4, { onSpawn: () => { throw new Error('no room'); } });
  await g.s.tick(w4.clock.now());
  eq(await go(w4, g, S), null, 'a spawn callback that throws: the tick still resolves');
  eq(g.log.reports, [['worldBossSpawn', 'no room']], 'and the throw is reported');
  await go(w4, g, S + SEC);
  eq(g.log.spawn.length, 1, 'once');
});

t.case('booting inside the window: sends with >= 60 s left, skips below', async () => {
  const S = bne(D0, 12);
  for (const [lead, sends] of [[300 * SEC, true], [200 * SEC, true], [60 * SEC, true], [60 * SEC - 1, false], [30 * SEC, false]]) {
    const w = world(bne(D0, 6));
    await seed(w, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
    w.clock.advance(S - lead - w.clock.now());
    const p = await proc(w);
    await p.s.tick(w.clock.now());
    const what = `booting ${lead / SEC} s before the spawn`;
    eq(p.log.alert.length, sends ? 1 : 0, `${what}: ${sends ? 'sent' : 'skipped'}`);
    eq(rowOf(w, D0).alert_sent_at != null, sends, `${what}: ${sends ? 'claimed' : 'not claimed either'}`);
    await go(w, p, S - 10 * SEC);
    await go(w, p, S - 1);
    eq(p.log.alert.length, sends ? 1 : 0, `${what}: no change before the spawn`);
  }
  // A process that was up but could not reach the database through the
  // alert's moment: once it can, under 60 s are left, so it skips too.
  const w = world(bne(D0, 6));
  await seed(w, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)));
  const link = cutOff(w);
  const p = await proc(w, { rest: link.rest });
  await p.s.tick(w.clock.now());
  await go(w, p, S - 10 * MIN);
  link.net.down = true;
  await go(w, p, S - 300 * SEC);
  await go(w, p, S - 200 * SEC);
  link.net.down = false;
  await go(w, p, S - 59 * SEC);
  eq([p.log.alert.length, rowOf(w, D0).alert_sent_at], [0, null], 'the database back with 59 s left: skipped, not claimed');
});

t.case('a move is refused once its alert has gone out; range [now+6 min, day end]', async () => {
  const S = bne(D0, 20), S2 = bne(D1, 9);
  const now = bne(D0, 10);
  const w = world(now);
  await seed(w, [D0, D1], (day) => (day === D0 ? S : S2));
  const p = await proc(w);
  const b = await proc(w); // a second process, its view of the rows older
  await p.s.tick(now);
  await b.s.tick(now);
  const end = endOf(D0);
  eq(await p.s.move(now + 6 * MIN - 1, now), 'range', 'a millisecond under 6 minutes ahead: refused');
  eq(await p.s.move(end, now), 'range', 'the end of the day is the next day\'s first moment: refused');
  eq(await p.s.move(end + H, now), 'range', 'into the next day: refused');
  eq(await p.s.move(NaN, now), 'range', 'not a time: refused');
  eq([spawnOf(w, D0), rowOf(w, D0).moved_at], [S, null], 'a refused move changes nothing');
  eq(await p.s.move(end - 1, now), 'ok', 'the last moment of the day: moved');
  eq([spawnOf(w, D0), p.s.next() && p.s.next().spawn_at], [end - 1, end - 1], 'stored, and next() shows it');
  ok(rowOf(w, D0).moved_at != null, 'moved_at is set');
  eq(await p.s.move(now + 6 * MIN, now), 'ok', 'exactly 6 minutes ahead: moved');
  const T = now + 6 * MIN;
  eq([spawnOf(w, D0), p.s.next() && p.s.next().spawn_at], [T, T], 'stored, and next() shows it');
  eq(p.s.freeze(now), true, 'a spawn under 30 minutes away freezes deploys at once');
  // The alert follows the moved spawn: 300 s before it, not before the old.
  await go(w, p, T - 300 * SEC - 1);
  eq(p.log.alert.length, 0, 'not before the moved spawn\'s window');
  await go(w, p, T - 300 * SEC);
  eq(p.log.alert.map((c) => c.spawn_at), [T], 'the alert names the moved spawn');
  const tA = w.clock.now();
  eq(await p.s.move(tA + H, tA), 'alert_sent', 'once the alert is out: refused');
  eq(await p.s.move(tA + 6 * MIN - 1, tA), 'alert_sent', 'whatever the time asked');
  eq(await b.s.move(tA + 2 * H, tA), 'alert_sent', 'refused on another process too, though its view was older');
  eq(spawnOf(w, D0), T, 'and the spawn stayed where the alert said');

  // After today's spawn the next spawn is tomorrow's, and it may not move
  // into today: that would give today two bosses (one row, one alert, a day).
  await go(w, p, T);
  eq(p.log.spawn.map((c) => c.at), [T], 'today\'s boss spawned');
  const tB = w.clock.now();
  eq(p.s.next() && p.s.next().day, D1, 'next() is tomorrow\'s');
  eq(await p.s.move(tB + 7 * MIN, tB), 'range', 'tomorrow\'s spawn may not move into today');
  eq(await p.s.move(startOf(D1) + 2 * H, tB), 'ok', 'but may move within tomorrow');
  eq(spawnOf(w, D1), startOf(D1) + 2 * H, 'stored');
  // The runtime made today's event live; a process whose view still shows
  // it scheduled moves tomorrow's, the next spawn as the database has it.
  eq(await w.persist.setLive(rowOf(w, D0).id, T), true, 'today\'s event is live');
  eq(await b.s.move(startOf(D1) + 3 * H, tB), 'ok', 'the other process moves tomorrow\'s spawn');
  eq([spawnOf(w, D0), spawnOf(w, D1)], [T, startOf(D1) + 3 * H], 'today\'s untouched, tomorrow\'s moved');

  // A move on one process reaches the other's alert in time: the alert is
  // read afresh before it is claimed, so it never names the old time.
  const S3 = bne(D0, 12);
  const w2 = world(bne(D0, 6));
  await seed(w2, [D0, D1], (day) => (day === D0 ? S3 : S2));
  const a2 = await proc(w2);
  const b2 = await proc(w2);
  await a2.s.tick(w2.clock.now());
  await b2.s.tick(w2.clock.now());
  await go(w2, b2, S3 - 315 * SEC);
  w2.clock.advance(5 * SEC);
  eq(await a2.s.move(S3 + H, w2.clock.now()), 'ok', 'one process moves the spawn an hour on, 310 s before it');
  await go(w2, b2, S3 - 300 * SEC);
  eq(b2.log.alert.length, 0, 'the other, its view 15 s old, sends no alert for the old time');
  eq(rowOf(w2, D0).alert_sent_at, null, 'nor claims it');
  await go(w2, b2, S3 + H - 300 * SEC);
  eq(b2.log.alert.map((c) => c.spawn_at), [S3 + H], 'the alert comes for the moved time');

  // A spawn waiting out an outage's minute can still be moved (its alert
  // never went out), and the minute is then forgotten: the moved spawn has
  // its own alert and opens at its own time.
  const S4 = bne(D0, 12);
  const w3 = world(bne(D0, 6));
  await seed(w3, [D0, D1], (day) => (day === D0 ? S4 : S2));
  w3.clock.advance(S4 + 2 * MIN - w3.clock.now());
  const c = await proc(w3);
  const boot = w3.clock.now();
  await c.s.tick(boot);
  eq(await c.s.move(boot + H, boot), 'ok', 'a spawn 2 minutes past, in its outage minute, moved an hour on');
  await go(w3, c, boot + 60 * SEC);
  eq(c.log.spawn.length, 0, 'the outage minute is forgotten');
  await go(w3, c, boot + H - 300 * SEC);
  eq(c.log.alert.map((x) => x.spawn_at), [boot + H], 'the moved spawn gets its alert');
  await go(w3, c, boot + H);
  eq(c.log.spawn.map((x) => x.at), [boot + H], 'and opens at its own time');

  // The other process claims the alert between this one's read and its
  // move: the database refuses the move, and the answer says why.
  const S5 = bne(D0, 12);
  const w5 = world(bne(D0, 6));
  await seed(w5, [D0, D1], (day) => (day === D0 ? S5 : S2));
  const m = await proc(w5, {
    rest: before(w5, (method, path, body) => method === 'PATCH' && body && 'moved_at' in body,
      () => w5.fake.rest('PATCH', `/world_boss_events?day=eq.${D0}&alert_sent_at=is.null`, { alert_sent_at: new Date(w5.clock.now()).toISOString() })),
  });
  await m.s.tick(w5.clock.now());
  w5.clock.advance(S5 - 300 * SEC - w5.clock.now());
  eq(await m.s.move(S5 + H, w5.clock.now()), 'alert_sent', 'the alert went out between the read and the move: refused, alert_sent');
  eq(spawnOf(w5, D0), S5, 'the spawn stays where the alert said');
});

t.case('a restart never moves a published spawn', async () => {
  const now = bne(D0, 10);
  const w = world(now);
  const a = await proc(w);
  await a.s.tick(now);
  const before = JSON.stringify(rowsOf(w).map((r) => [r.id, r.day, r.spawn_at, r.level, r.moved_at]));
  const S = a.s.next() && a.s.next().spawn_at;
  ok(Number.isFinite(S), 'a spawn was drawn');
  let last = null;
  for (const at of [now + MIN, S - 20 * MIN, S - 4 * MIN, S - SEC]) {
    w.clock.advance(at - w.clock.now());
    const r = await proc(w);
    await r.s.tick(at);
    const what = `a process starting ${(S - at) / SEC} s before the spawn`;
    eq(JSON.stringify(rowsOf(w).map((x) => [x.id, x.day, x.spawn_at, x.level, x.moved_at])), before, `${what}: the rows as published, byte for byte`);
    eq(r.s.next() && r.s.next().spawn_at, S, `${what}: next() is the published spawn`);
    last = r;
  }
  await go(w, last, S);
  eq(last.log.spawn.map((c) => c.at), [S], 'restarted a second before the spawn, it still spawns at the published time');
});

t.case('freeze from 30 minutes before spawn until ended', async () => {
  const S = bne(D0, 12), S2 = bne(D1, 9);
  const w = world(bne(D0, 6));
  await seed(w, [D0, D1], (day) => (day === D0 ? S : S2));
  const p = await proc(w);
  await p.s.tick(w.clock.now());
  eq(p.s.freeze(S - 1800001), false, '30 minutes and 1 ms before: not frozen');
  eq(p.s.freeze(S - 1800000), true, '30 minutes before: frozen');
  eq(p.s.freeze(S), true, 'at the spawn: frozen');
  // The runtime moves the event on (S18); the scheduler sees each state
  // within a minute.
  await go(w, p, S);
  const id = rowOf(w, D0).id;
  eq(await w.persist.setLive(id, S), true, 'the runtime made the event live');
  await go(w, p, S + MIN);
  eq(p.s.freeze(w.clock.now()), true, 'live: frozen');
  eq(await w.persist.setState(id, 'finishing'), true, 'every arena ended, the results being written');
  await go(w, p, S + 12 * MIN);
  eq(p.s.freeze(w.clock.now()), true, 'finishing: frozen');
  eq(await w.persist.setState(id, 'ended'), true, 'every write confirmed');
  await go(w, p, S + 13 * MIN);
  eq(p.s.freeze(w.clock.now()), false, 'ended: not frozen');
  eq(p.s.freeze(S2 - 1800001), false, 'tomorrow, 30 minutes and 1 ms before its spawn: not frozen');
  eq(p.s.freeze(S2 - 1800000), true, '30 minutes before it: frozen');

  // A missed spawn and a cancelled one hold no freeze.
  const w2 = world(bne(D0, 6));
  await seed(w2, [D0, D1], (day) => (day === D0 ? S : S2));
  w2.clock.advance(S + 11 * MIN - w2.clock.now());
  const q = await proc(w2);
  await q.s.tick(w2.clock.now());
  eq([rowOf(w2, D0).state, q.s.freeze(w2.clock.now())], ['missed', false], 'missed: not frozen');
  const w3 = world(bne(D0, 6));
  await seed(w3, [D0, D1], (day) => (day === D0 ? S : S2));
  const r = await proc(w3);
  await r.s.tick(w3.clock.now());
  await go(w3, r, S);
  eq(await w3.persist.setLive(rowOf(w3, D0).id, S), true, 'live');
  eq(await w3.persist.setState(rowOf(w3, D0).id, 'cancelled'), true, 'a developer ended the live boss (5.11)');
  await go(w3, r, S + MIN);
  eq(r.s.freeze(w3.clock.now()), false, 'cancelled: not frozen');
});

t.case('midnight rollover during a live event', async () => {
  // Review Focus 4: a boss spawning at 23:55 Brisbane is still being fought
  // when the day rolls over.
  const S = bne(D0, 23, 55);
  const w = world(bne(D0, 10));
  await seed(w, [D0], () => S, 2);
  let making = null;
  const p = await proc(w, {
    onSpawn: (row, at) => { making = w.persist.setLive(row.id, at); return making; }, // the runtime makes it live (S18)
  });
  await p.s.tick(w.clock.now());
  eq(rowsOf(w).map((r) => r.day), [D0, D1], 'today\'s row (23:55) and tomorrow\'s, drawn from it');
  ok(spawnOf(w, D1) >= S + 8 * H, 'tomorrow\'s spawn is at least 8 h after 23:55');
  await go(w, p, S - 300 * SEC);
  await go(w, p, S);
  eq(p.log.spawn.map((c) => c.at), [S], 'spawned at 23:55');
  eq(making && await making, true, 'and the runtime made it live');
  const liveBefore = { ...rowOf(w, D0) };
  eq([liveBefore.state, ms(liveBefore.started_at)], ['live', S], 'live since 23:55');
  const frozen = [];
  let madeAt = null;
  for (let x = S + 5 * SEC; x <= S + 15 * MIN; x += 5 * SEC) {
    await go(w, p, x);
    frozen.push(p.s.freeze(x));
    if (madeAt === null && rowOf(w, D2)) madeAt = x;
  }
  eq(rowOf(w, D0).state, 'live', 'the fight is still live after midnight');
  eq(madeAt, bne(D1, 0), 'the day after tomorrow\'s row is made at the first tick of the new day');
  eq(rowsOf(w).map((r) => r.day), [D0, D1, D2], 'three rows, one a day');
  ok(spawnOf(w, D2) >= spawnOf(w, D1) + 8 * H, 'the new row keeps 8 h from the one before it');
  ok(spawnOf(w, D2) - S >= 8 * H && spawnOf(w, D1) - S >= 8 * H, 'and from the live 23:55 spawn');
  eq(rowOf(w, D0), liveBefore, 'the live event\'s row is untouched by the rollover');
  eq([p.log.spawn.length, p.log.missed.length], [1, 0], 'spawned once, missed never');
  ok(frozen.length === 180 && frozen.every(Boolean), 'deploys stay frozen through midnight while it is live');
  eq(p.s.next() && p.s.next().day, D1, 'next() is the new day\'s spawn');
  // The fight ends after midnight: the freeze lifts only once it is ended.
  const id = rowOf(w, D0).id;
  await w.persist.setState(id, 'finishing');
  await go(w, p, S + 16 * MIN);
  eq(p.s.freeze(w.clock.now()), true, 'finishing after midnight: still frozen');
  await w.persist.setState(id, 'ended');
  await go(w, p, S + 17 * MIN);
  eq(p.s.freeze(w.clock.now()), false, 'ended: the freeze lifts');
  eq(rowOf(w, D0).day, D0, 'the event keeps its own day (the streak\'s day, S11)');
  eq(p.log.reports, [], 'nothing reported');
});

t.case('no frame or /health field carries the level before spawn', async () => {
  const now = bne(D0, 10);
  const S = bne(D0, 15);
  // Every word that would give the boss away.
  const secrets = [];
  for (const [id, b] of Object.entries(BOSSES)) secrets.push(id, b.name, b.mega, b.minion, b.arena);
  for (const [id, a] of Object.entries(ARENAS)) secrets.push(id, a.name);
  for (const l of LEVELS.slice(1)) secrets.push(l.word, l.color);
  for (let lv = 1; lv <= 5; lv++) {
    const w = world(now);
    await seed(w, [D0, D1], (day) => (day === D0 ? S : bne(D1, 12)), lv);
    const p = await proc(w);
    await p.s.tick(now);
    const row = p.s.next();
    eq(row && [row.day, row.level], [D0, lv], `level ${lv}: the next row holds its level (the secret is there to keep)`);
    if (!row) continue;
    // What a non-developer socket is told before the spawn: the state frame
    // built from next(), with no live event.
    const frame = stateFrame({ on: true, next: row.spawn_at, live: null, now });
    eq(Object.keys(frame).sort(), ['live', 'next', 'now', 'on', 'op', 'type'], `level ${lv}: the frame has exactly the six fields`);
    eq([frame.next, frame.live], [S, null], `level ${lv}: the time, and no live part`);
    // And what /health takes from the scheduler (5.13): the next spawn as
    // ISO 8601 UTC, and the freeze.
    const health = { nextSpawnAt: new Date(row.spawn_at).toISOString(), freeze: p.s.freeze(now) };
    eq(health, { nextSpawnAt: new Date(S).toISOString(), freeze: false }, `level ${lv}: /health's two scheduler fields`);
    for (const [what, v] of [['frame', frame], ['/health', health]]) {
      const text = JSON.stringify(v).toLowerCase();
      ok(!/"lv"|"level"|"boss"|"arena"/.test(text), `level ${lv}: the ${what} has no lv, level, boss or arena field`);
      const leaked = secrets.filter((x) => text.includes(String(x).toLowerCase()));
      eq(leaked, [], `level ${lv}: the ${what} names no boss, arena, level word or colour`);
    }
  }
});

t.run();
