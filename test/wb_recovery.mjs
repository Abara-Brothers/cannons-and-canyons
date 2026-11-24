// wb_recovery: the World Boss's database, headless (Plan S task S16; spec
// 5.3, 5.10, 7.2-7.6; the plan's R5 and R19).
//
// server/worldboss/persist.js makes every World Boss read and write, through
// server.js's sbRest (R5). Here it is handed test/wb/fake-rest.mjs instead,
// an in-memory PostgREST with the build 10 migration's tables and the rules
// PostgreSQL enforces on them (unique keys, foreign keys, checks, one POST
// naming one conflict key), so no case reaches any database (house rule
// 25). Two persist instances on one fake are two server processes during a
// deploy: the races 5.3 and 7.3 are written against are run for real, one
// request at a time each, interleaved.
//
// The case labels and their count (10) are the plan's; the runtime (S18)
// and the guest move (S19) add their cases after these. Each function's
// edges are checked inside the case its rule belongs to: the lease sits
// with the alert claims (both are a conditional update two processes race
// for, won once), the state transitions with the spawn move (both refuse to
// set an event back), and the results not yet saved with the sweep that
// empties them.
//
// The tenth case reads sbRest out of server.js itself (from its declaration
// to the next top-level close, as house rule 13 reads sbAdmin) and runs it
// against stand-ins on this machine's own free ports: server.js cannot be
// imported without starting a server.
//
// PART 2, THE RUNTIME (task S18; spec 5.2, 5.3, 5.10, 7.3, 7.5). Its 13
// cases drive server/worldboss/index.js (createWorldBoss) as server.js will:
// stand-in sockets that declared wb1, the fake database, the stub boss script
// (test/fixtures/wb-script-stub.mjs) and a virtual clock whose timers fire in
// time order, each process's own. Two runtimes on one fake are two server
// processes during a deploy, so the lease, the takeover and the SIGTERM
// release run for real; killing a process stops its timers and closes its
// sockets with nothing written, as a crash would. What a player would see is
// read from the frames their socket was sent (a resumed fight's snap, the end
// card), and what the database holds from the fake's own rows.
//
// PART 3, THE GUEST MOVE (task S19; spec 7.4, answer 20). A player's World
// Boss rows follow them to their account on every kind of sign-in. Its 6
// cases run the name desk server.js runs (server/reservations.js over
// server/store.js) on the same fake database as the runtime, its
// onDeviceAccount hook handed the runtime's as S23 wires it, so a claim is
// the sign-in; the carry key goes out in a carry frame and comes back on a
// linked account's verified hello (ws.wbCarry, read in onAuth). What moved is
// read from the fake's own rows and the record frame, and every move is run
// twice: the second finds nothing to move.
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import http from 'node:http';
import { makeSuite, makeClock, KIT_RACK } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { resultRow, newRecord, foldRecord, mergeRecords, recordView } from '../server/worldboss/score.js';
import { createReservations, hashSecret } from '../server/reservations.js';
import { createStore } from '../server/store.js';
import { brisbaneDay } from '../server/worldboss/schedule.js';
import { createOut } from '../server/worldboss/protocol.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { CLOCK_MS, ENTRANCE_MS, MERGE_MS, ESCAPE_MS, TANK_HP } from '../public/wb/wb-const.js';
import { laneX } from '../public/wb/arena-ground.js';

// persist.js is loaded inside the cases, so that before it exists every case
// fails on its own line rather than the whole suite on the import. The
// runtime (index.js) and the event (event.js) are loaded the same way.
const PERSIST = new URL('../server/worldboss/persist.js', import.meta.url);
let P = null;
async function need() {
  if (!P) P = await import(PERSIST);
  return P;
}
const INDEX = new URL('../server/worldboss/index.js', import.meta.url);
const EVENT = new URL('../server/worldboss/event.js', import.meta.url);
const FIGHT = new URL('../server/worldboss/fight.js', import.meta.url);

const t = makeSuite('wb_recovery');
const { ok, eq, near } = t;

// Ids in the one synthetic shape house rule 27 allows: n is 1-255 (hex NN).
const UUID = (n) => `00000000-0000-4000-8000-0000000000${n.toString(16).padStart(2, '0')}`;
const ID = (n) => `u:${UUID(n)}`;
const H = 3600 * 1000;
const BOOT_A = 'bootAAAAAAAAAAAA';
const BOOT_B = 'bootBBBBBBBBBBBB';

// The build 10 migration's own column lists, read from the file, so the
// probe is held to the tables the owner approves and not to a copy of them.
const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);
const SQL_FILE = readdirSync(MIGRATIONS).find((f) => /_build10_world_boss\.sql$/.test(f));
const SQL = SQL_FILE ? readFileSync(new URL(SQL_FILE, MIGRATIONS), 'utf8') : '';
function migrationColumns(table) {
  const start = SQL.indexOf(`create table public.${table} (`);
  if (start < 0) return [];
  const end = SQL.indexOf('\n);', start);
  return SQL.slice(start, end).split('\n').slice(1)
    .map((l) => /^ {2}([a-z_][a-z0-9_]*) /.exec(l)).filter(Boolean).map((m) => m[1])
    .filter((n) => n !== 'check' && n !== 'constraint');
}
const migrationPushColumns = () => [...SQL.matchAll(/add column ([a-z_]+) /g)].map((m) => m[1]);

// A world: one fake database on one virtual clock, and a process on it.
function world({ migrated = true } = {}) {
  const clock = makeClock();
  const fake = createFakeRest({ migrated, now: clock.now });
  const reports = [];
  return { clock, fake, reports };
}
async function proc(w, rest = w.fake.rest) {
  const { createPersist } = await need();
  return createPersist({ rest, now: w.clock.now, report: (kind, err) => w.reports.push([kind, err.message]) });
}
const dayMs = (day) => Date.parse(`${day}T00:00:00Z`);
const draw = (offset = 3 * H, level = 2) => (day) => ({ spawn_at: dayMs(day) + offset, level });
async function rejects(promise) {
  try { await promise; } catch (e) { return e; }
  return null;
}
const user = (w, n) => { w.fake.tables.auth_users.push({ id: UUID(n) }); return ID(n); };
// A device's name reservation (no account yet), or an account's.
async function reservation(w, n, account = null) {
  const r = await w.fake.rest('POST', '/name_reservations?select=id', {
    name: `Tank ${n}`, name_key: `tank ${n}`,
    secret_hash: account ? null : n.toString(16).padStart(2, '0').repeat(32), user_id: account,
  }, 'return=representation');
  if (!r.ok) throw new Error(`seeding a reservation failed: ${r.status} ${r.code}`);
  return r.data[0].id;
}
// The device's row moving to its account (store.moveReservation): the same
// row, the account written on and the secret written off.
async function moveTo(w, resId, n) {
  const r = await w.fake.rest('PATCH', `/name_reservations?id=eq.${resId}`, { user_id: UUID(n), secret_hash: null, linked: true });
  if (!r.ok) throw new Error(`moving a reservation failed: ${r.status} ${r.code}`);
}
function result(eventId, arena, identity, o = {}) {
  return resultRow({
    eventId, arena, identity, level: o.level || 2, mega: false, outcome: o.outcome || 'defeated',
    totals: { damage: o.damage === undefined ? 1000 : o.damage, shots: 10, hits: 8, weak: 2, volleys: 1, minions: 0, deaths: 1, secondsIn: 300 },
    share: o.share === undefined ? 0.2 : o.share, credit: o.credit === undefined ? true : o.credit, finalBlow: !!o.finalBlow,
    rank: o.rank || 1, players: o.players || 5,
  });
}
const rowsOf = (w, pred = () => true) => w.fake.tables.world_boss_results.filter(pred);
const holderOf = (r) => (r.user_id != null ? `u:${r.user_id}` : `r:${r.reservation_id}`);

t.case('probe: missing columns -> migration_missing; present -> ok', async () => {
  const w = world({ migrated: false });
  const p = await proc(w);
  eq(await p.probe(), 'migration_missing', 'before the migration');
  w.fake.migrate('tables');
  eq(await p.probe(), 'migration_missing', 'the three tables there, the four push columns not yet');
  const push = w.fake.calls.filter((c) => c.path.startsWith('/push_subscriptions')).pop();
  eq(push && [push.status, push.code], [400, '42703'], 'the push read is the one refused, as a missing column');
  w.fake.migrate('push');
  eq(await p.probe(), 'ok', 'after it');

  // Every column of the migration's three tables and its four push columns is
  // named, in zero-row reads only: no row read, nothing written.
  const last = w.fake.calls.slice(-4);
  ok(last.every((c) => c.method === 'GET' && /[?&]limit=0(?:&|$)/.test(c.path)), 'the probe is four zero-row GETs');
  const asked = (prefix) => {
    const c = last.find((x) => x.path.startsWith(`${prefix}?`));
    const m = c ? /[?&]select=([^&]*)/.exec(c.path) : null;
    return m ? m[1].split(',').sort() : null;
  };
  for (const table of ['world_boss_events', 'world_boss_results', 'world_boss_records']) {
    const cols = migrationColumns(table).sort();
    ok(cols.length > 10, `the migration's ${table} columns were read (${cols.length})`);
    eq(asked(`/${table}`), cols, `the probe names every column of ${table}, as the migration makes it`);
  }
  eq(migrationPushColumns().sort(), ['nudges', 'quiet', 'tz', 'wb_alerts'], 'the migration adds the four push columns');
  eq(asked('/push_subscriptions'), ['nudges', 'quiet', 'tz', 'wb_alerts'], 'the probe names the four push columns');

  // The other verdicts, in /health's words.
  w.fake.failNext(401);
  eq(await p.probe(), 'bad_secret_key', 'a refused key');
  w.fake.failNext(503);
  eq(await p.probe(), 'upstream_error', 'a 5xx');
  w.fake.failNext(429);
  eq(await p.probe(), 'upstream_error', 'a 429');
  w.fake.failNext(0);
  eq(await p.probe(), 'unreachable', 'no answer');
  w.fake.failNext(503);
  w.fake.failNext(404);
  eq(await p.probe(), 'migration_missing', 'a missing table is not masked by a coincident 5xx');
  eq(await p.probe(), 'ok', 'and the failures changed nothing');
});

t.case('two processes racing to create a day both read the winner', async () => {
  const w = world();
  const A = await proc(w), B = await proc(w);
  const days = ['2026-11-02', '2026-11-03'];
  const prevs = { A: [], B: [] };
  const drawOf = (who, offset, level) => (day, prev) => {
    prevs[who].push([day, prev === null ? null : prev.spawn_at]);
    return { spawn_at: dayMs(day) + offset, level };
  };
  const [ra, rb] = await Promise.all([A.ensureDays(days, drawOf('A', 3 * H, 2)), B.ensureDays(days, drawOf('B', 5 * H, 4))]);
  const view = (rows) => rows.map((r) => [r.id, r.day, r.spawn_at, r.level]);
  eq(view(ra), view(rb), 'both processes read the same rows');
  eq(ra.map((r) => r.day), days, 'a row for each day, oldest first');
  eq(w.fake.tables.world_boss_events.length, 2, 'one row per day');
  const posts = w.fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_events'));
  eq(posts.length, 4, 'both processes drew and inserted both days (the race really ran)');
  ok(posts.every((c) => /on_conflict=day/.test(c.path) && /resolution=ignore-duplicates/.test(c.prefer)), 'every insert is on conflict (day) do nothing');
  eq(typeof ra[0].spawn_at, 'number', 'times come back as milliseconds');
  eq(ra[0].state, 'scheduled', 'a new day is scheduled');
  // Each next day is drawn from the winner of the day before it, in both.
  eq(prevs.A, [['2026-11-02', null], ['2026-11-03', ra[0].spawn_at]], 'process A drew day 2 from the winning day 1');
  eq(prevs.B, [['2026-11-02', null], ['2026-11-03', ra[0].spawn_at]], 'process B drew day 2 from the winning day 1');
  // Rows that exist are never drawn again: a published time does not move.
  const again = await B.ensureDays(days, () => { throw new Error('a day that exists was drawn again'); });
  eq(view(again), view(ra), 'a third call reads the same rows and draws nothing');
  eq(view(await A.events(days)), view(ra), 'events() reads them too');
  // A day the draw gives no row now (the first-ever day with under 45
  // minutes left) is not made, and the next day's prev is then null.
  const seen = [];
  const rc = await A.ensureDays(['2026-11-10', '2026-11-11'], (day, prev) => {
    seen.push([day, prev]);
    return day === '2026-11-10' ? null : { spawn_at: dayMs(day), level: 1 };
  });
  eq(rc.map((r) => r.day), ['2026-11-11'], 'only the day with a draw has a row');
  eq(seen, [['2026-11-10', null], ['2026-11-11', null]], 'and it was drawn with no previous row');
  // The day before the first is read for prev: tomorrow drawn alone keeps
  // its 8 hours from today's spawn.
  const one = [];
  await A.ensureDays(['2026-11-04'], (day, prev) => { one.push(prev && prev.day); return { spawn_at: dayMs(day), level: 3 }; });
  eq(one, ['2026-11-03'], 'a day drawn alone is given the stored day before it');
  // A failed insert throws; nothing is read as a row.
  w.fake.failNext(503, null, { method: 'POST' });
  const e = await rejects(A.ensureDays(['2026-11-20'], draw()));
  ok(e && e.status === 503, `a failed insert throws with its status (got ${e && e.status})`);
});

t.case('alert claim is won once', async () => {
  const w = world();
  const A = await proc(w), B = await proc(w);
  const [ev, ev2] = await A.ensureDays(['2026-11-02', '2026-11-03'], draw());
  w.clock.advance(1000);
  eq(await Promise.all([A.claim(ev.id, 'alert_sent_at'), B.claim(ev.id, 'alert_sent_at')]), [true, false], 'two processes claim the 5-minute alert: one wins');
  eq(await A.claim(ev.id, 'alert_sent_at'), false, 'a third claim, by the winner itself, loses');
  const [row] = await A.events(['2026-11-02']);
  eq(row.alert_sent_at, w.clock.now(), 'alert_sent_at is the claim\'s time');
  eq(row.mega_alert_sent_at, null, 'the mega alert is a claim of its own');
  eq([await B.claim(ev.id, 'mega_alert_sent_at'), await A.claim(ev.id, 'mega_alert_sent_at')], [true, false], 'the mega alert is won once too');
  // A claim that cannot be made is not a claim lost: it throws, and changes
  // nothing, so a later try can still win it.
  w.fake.failNext(0);
  const e0 = await rejects(A.claim(ev2.id, 'alert_sent_at'));
  ok(e0 && e0.status === 0 && e0.code === 'network', 'no answer throws with status 0');
  w.fake.failNext(503);
  const e5 = await rejects(A.claim(ev2.id, 'alert_sent_at'));
  ok(e5 && e5.status === 503, 'a 5xx throws');
  eq(await B.claim(ev2.id, 'alert_sent_at'), true, 'the failed tries changed nothing');
  ok(await rejects(A.claim(ev2.id, 'snapshot')) instanceof TypeError, 'only the two alert columns can be claimed');
  const claims = w.fake.calls.filter((c) => c.method === 'PATCH');
  ok(claims.length > 0 && claims.every((c) => /(alert_sent_at|mega_alert_sent_at)=is\.null/.test(c.path) && c.prefer === 'return=representation'), 'every claim is a conditional update on a null value that answers its row');

  // The lease is claimed the same way (5.3): at the spawn of the live event
  // both processes take it from nothing, and only one gets it.
  const [live] = await A.ensureDays(['2026-11-05'], draw());
  eq(await A.setLive(live.id, w.clock.now()), true, 'the event goes live');
  const none = { owner_boot: null, snapshot_at: null };
  eq(await Promise.all([A.takeLease(live.id, BOOT_A, none), B.takeLease(live.id, BOOT_B, none)]), [true, false], 'one process takes the lease');
  w.clock.advance(5000);
  eq(await A.refresh(live.id, BOOT_A, { v: 1, n: 1 }), true, 'the holder refreshes');
  const [r1] = await B.events(['2026-11-05']);
  eq([r1.owner_boot, r1.snapshot, r1.snapshot_at], [BOOT_A, { v: 1, n: 1 }, w.clock.now()], 'the refresh wrote the snapshot and its time');
  eq(await B.refresh(live.id, BOOT_B, { v: 1, n: 9 }), false, 'a process that does not hold the lease refreshes nothing: lost');
  eq(await B.takeLease(live.id, BOOT_B, { owner_boot: BOOT_A, snapshot_at: r1.snapshot_at - 5000 }), false, 'a takeover from an older view than the holder\'s last refresh is refused');
  // SIGTERM: the final snapshot and owner_boot null in one update, and the
  // other process takes over at once from what it reads.
  w.clock.advance(1000);
  eq(await A.release(live.id, BOOT_A, { v: 1, n: 2 }), true, 'the holder releases');
  const releases = w.fake.calls.filter((c) => c.method === 'PATCH' && c.body && 'owner_boot' in c.body && c.body.owner_boot === null);
  eq(releases.length, 1, 'the release is one request');
  eq(releases[0] && Object.keys(releases[0].body).sort(), ['owner_boot', 'snapshot', 'snapshot_at'], 'with the final snapshot in it');
  const [r2] = await B.events(['2026-11-05']);
  eq([r2.owner_boot, r2.snapshot], [null, { v: 1, n: 2 }], 'released, with the final snapshot');
  eq(await B.takeLease(live.id, BOOT_B, r2), true, 'the other process takes over at once');
  eq(await A.refresh(live.id, BOOT_A, { v: 1, n: 3 }), false, 'the old holder has lost it');
  eq(await A.release(live.id, BOOT_A, { v: 1, n: 3 }), false, 'and cannot release it');
  // A refresh that cannot reach the database is not a lost lease.
  w.fake.failNext(0);
  const er = await rejects(B.refresh(live.id, BOOT_B, { v: 1, n: 4 }));
  ok(er && er.status === 0, 'a refresh with no answer throws instead of answering false');
  eq(await B.refresh(live.id, BOOT_B, { v: 1, n: 4 }), true, 'and the lease is still held');
  ok(await rejects(B.takeLease(live.id, 'short', none)) instanceof RangeError, 'a boot id is 8 to 40 characters');
  // Once the event is over nothing writes a snapshot onto it, the holder
  // included, and nobody takes it over.
  eq(await B.setState(live.id, 'finishing'), true, 'the event ends');
  eq(await B.refresh(live.id, BOOT_B, { v: 1, n: 5 }), false, 'a refresh after the end writes nothing');
  const [r3] = await A.events(['2026-11-05']);
  eq(r3.snapshot, null, 'and the row keeps no snapshot');
  eq(await A.takeLease(live.id, BOOT_A, r3), false, 'an event that is not live is not taken over');
});

t.case('spawn move refused once the alert is out', async () => {
  const w = world();
  const p = await proc(w);
  const [ev] = await p.ensureDays(['2026-11-02'], draw());
  w.clock.advance(1000);
  eq(await p.moveSpawn(ev.id, ev.spawn_at + 600000), true, 'a developer moves the spawn before its alert');
  const [m] = await p.events(['2026-11-02']);
  eq([m.spawn_at, m.moved_at], [ev.spawn_at + 600000, w.clock.now()], 'moved, with moved_at');
  eq(await p.claim(ev.id, 'alert_sent_at'), true, 'the 5-minute alert goes out');
  eq(await p.moveSpawn(ev.id, ev.spawn_at + 1200000), false, 'a move after it is refused');
  const [kept] = await p.events(['2026-11-02']);
  eq(kept.spawn_at, ev.spawn_at + 600000, 'and the published time stands');
  const moves = w.fake.calls.filter((c) => c.method === 'PATCH' && c.body && 'spawn_at' in c.body);
  ok(moves.length === 2 && moves.every((c) => /alert_sent_at=is\.null/.test(c.path) && /state=eq\.scheduled/.test(c.path)), 'every move is conditional on no alert and a scheduled row');

  // The states: a spawn once, never set back, and a live event's spawn is
  // not moved.
  const [ev2] = await p.ensureDays(['2026-11-03'], draw());
  eq(await p.setLive(ev2.id, w.clock.now()), true, 'the event goes live');
  eq(await p.setLive(ev2.id, w.clock.now() + 1), false, 'a second spawn of it does nothing');
  eq(await p.moveSpawn(ev2.id, ev2.spawn_at + 600000), false, 'a live event\'s spawn is not moved');
  eq(await p.setState(ev2.id, 'missed'), false, 'a live event is never marked missed');
  w.fake.tables.world_boss_events.forEach((r) => { if (r.id === ev2.id) r.snapshot = { v: 1 }; });
  w.clock.advance(1000);
  eq(await p.setState(ev2.id, 'finishing'), true, 'live -> finishing');
  const [f] = await p.events(['2026-11-03']);
  eq([f.state, f.snapshot, f.ended_at], ['finishing', null, w.clock.now()], 'finishing empties the snapshot and records the end');
  w.clock.advance(1000);
  eq(await p.setState(ev2.id, 'finishing'), true, 'a repeat finds it there already');
  const [f2] = await p.events(['2026-11-03']);
  eq(f2.ended_at, f.ended_at, 'and leaves its end as it was');
  eq(await p.setState(ev2.id, 'ended'), true, 'finishing -> ended');
  eq(await p.setState(ev2.id, 'cancelled'), false, 'an ended event is not cancelled');
  eq(await p.setState(ev2.id, 'finishing'), false, 'nor made finishing again');
  const [e] = await p.events(['2026-11-03']);
  eq([e.state, e.ended_at], ['ended', f.ended_at], 'it stays ended');
  const [ev3] = await p.ensureDays(['2026-11-04'], draw());
  eq(await p.setState(ev3.id, 'missed'), true, 'a scheduled event can be missed');
  eq(await p.setLive(ev3.id, w.clock.now()), false, 'and a missed event never goes live');
  ok(await rejects(p.setState(ev3.id, 'live')) instanceof TypeError, 'live is reached only by setLive');
});

t.case('results: a retry is harmless', async () => {
  const w = world();
  const p = await proc(w);
  const [ev] = await p.ensureDays(['2026-11-02'], draw());
  const u1 = user(w, 1), u2 = user(w, 2);
  const r1 = await reservation(w, 3);
  const rows = [result(ev.id, 1, u1, { rank: 1 }), result(ev.id, 1, u2, { rank: 2 }), result(ev.id, 1, `r:${r1}`, { rank: 3 })];
  eq(await p.insertResults(rows), { written: 3, dropped: 0, gone: [] }, 'the first write');
  eq(await p.insertResults(rows), { written: 3, dropped: 0, gone: [] }, 'the same rows again');
  eq(rowsOf(w).length, 3, 'the table holds each row once');
  eq(rowsOf(w).map(holderOf).sort(), [u1, u2, `r:${r1}`].sort(), 'one row per player');
  // One POST per holder kind, each naming its own key (the S15 finding).
  const posts = w.fake.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_results'));
  eq(posts.length, 4, 'two POSTs a write');
  ok(posts.every((c) => /resolution=ignore-duplicates/.test(c.prefer)), 'each on conflict do nothing');
  ok(posts.every((c) => {
    const key = /on_conflict=event_id,arena,(user_id|reservation_id)$/.exec(c.path);
    const other = key && key[1] === 'user_id' ? 'reservation_id' : 'user_id';
    return key && Array.isArray(c.body) && c.body.every((b) => b[key[1]] != null && b[other] === null);
  }), 'each POST holds one holder kind and names that kind\'s key');
  // Why: the same rows retried as one mixed POST are refused, here as by
  // PostgreSQL, on the key the POST did not name.
  const mixed = await w.fake.rest('POST', '/world_boss_results?on_conflict=event_id,arena,user_id', rows, 'resolution=ignore-duplicates,return=minimal');
  eq([mixed.status, mixed.code], [409, '23505'], 'a mixed retry would fail on the reservation key');
  // A retry after a write that failed part way: the reservation rows went
  // in, then the account POST got no answer. The call throws, and the whole
  // call made again finishes the job without a second copy of anything.
  const rows2 = [result(ev.id, 2, u1), result(ev.id, 2, `r:${r1}`)];
  w.fake.failNext(0, null, { method: 'POST', path: /on_conflict=event_id,arena,user_id/ });
  const e = await rejects(p.insertResults(rows2));
  ok(e && e.status === 0, 'a write with no answer throws, so it is retried');
  eq(rowsOf(w, (r) => r.arena === 2).map(holderOf), [`r:${r1}`], 'the part that landed');
  eq(await p.insertResults(rows2), { written: 2, dropped: 0, gone: [] }, 'the retry');
  eq(rowsOf(w, (r) => r.arena === 2).length, 2, 'each row once');
  eq(await p.insertResults([]), { written: 0, dropped: 0, gone: [] }, 'no rows, no request');
  const stored = rowsOf(w, (r) => r.user_id === UUID(1) && r.arena === 1)[0];
  eq(stored && [stored.damage, stored.share_bp, stored.kill_credit, stored.seconds_in], [1000, 2000, true, 300], 'the row as resultRow made it');
  ok(await rejects(p.insertResults([{ ...rows[0], user_id: null }])) instanceof TypeError, 'a row with no holder is refused before any request');
});

t.case('23503: deleted account dropped, the rest written', async () => {
  const w = world();
  const p = await proc(w);
  const [ev] = await p.ensureDays(['2026-11-02'], draw());
  const ids = [user(w, 1), user(w, 2), user(w, 3)];
  const r1 = await reservation(w, 4);
  const rows = [...ids.map((id, i) => result(ev.id, 1, id, { rank: i + 1 })), result(ev.id, 1, `r:${r1}`, { rank: 4 })];
  // The second player deletes their account during the fight.
  w.fake.remove('auth_users', (r) => r.id === UUID(2));
  const before = w.fake.calls.length;
  const out = await p.insertResults(rows);
  eq(out, { written: 3, dropped: 1, gone: [ID(2)] }, 'the deleted account\'s row dropped, the rest written');
  eq(rowsOf(w).map(holderOf).sort(), [ID(1), ID(3), `r:${r1}`].sort(), 'what the table holds');
  const made = w.fake.calls.slice(before).filter((c) => c.method === 'POST');
  eq(made.map((c) => [Array.isArray(c.body) ? c.body.length : 1, c.status, c.code]),
    [[1, 201, null], [3, 409, '23503'], [1, 201, null], [1, 409, '23503'], [1, 201, null]], 'the batch refused, then row by row');
  eq(await p.insertResults(rows), out, 'a retry drops it again and writes nothing twice');
  eq(rowsOf(w).length, 3, 'still three rows');
  // A row the table refuses for its own sake is set aside and reported, and
  // the arena's other rows are written (one row never blocks an arena).
  const bad = { ...result(ev.id, 2, ID(3)), damage: -5 };
  eq(await p.insertResults([result(ev.id, 2, ID(1)), bad]), { written: 1, dropped: 1, gone: [] }, 'a row out of range set aside');
  eq(w.reports.map((r) => r[0]), ['worldBossResults'], 'and reported');
  ok(w.reports.length === 1 && !w.reports[0][1].includes(UUID(3)), 'the report names no account');
  // A failure that is not the rows' own throws, and sets nothing aside.
  w.fake.failNext(503);
  const e = await rejects(p.insertResults([result(ev.id, 3, ID(1))]));
  ok(e && e.status === 503, 'a 5xx throws');
  eq(rowsOf(w, (r) => r.arena === 3).length, 0, 'nothing written');
  w.fake.failNext(401, null, { method: 'POST' });
  const k = await rejects(p.insertResults([result(ev.id, 3, ID(1))]));
  ok(k && k.status === 401, 'a refused key throws');
  eq(w.reports.length, 1, 'neither was reported as a bad row');
});

t.case('23503: swept reservation dropped; reservation now held by an account re-keyed', async () => {
  const w = world();
  const p = await proc(w);
  const [ev] = await p.ensureDays(['2026-11-02'], draw());
  const u1 = user(w, 1);
  user(w, 5); user(w, 6); user(w, 7);
  // The calls insertResults itself makes (the seeding above and below is
  // the suite's own, through the fake directly).
  const mine = [];
  const insert = async (rows) => {
    const from = w.fake.calls.length;
    try { return await p.insertResults(rows); } finally { mine.push(...w.fake.calls.slice(from)); }
  };
  const res = {};
  for (const n of [11, 12, 13, 14, 15, 17, 18]) res[n] = await reservation(w, n);
  // Arena 1: reservation 11 is swept before the write, 12 moves to account 5
  // (the device's row moved to its account during the fight), 13 is still a
  // device's, and account 1 plays as itself.
  w.fake.remove('name_reservations', (r) => r.id === res[11]);
  await moveTo(w, res[12], 5);
  const a1 = [result(ev.id, 1, `r:${res[11]}`, { damage: 111 }), result(ev.id, 1, `r:${res[12]}`, { damage: 222 }),
    result(ev.id, 1, `r:${res[13]}`, { damage: 333 }), result(ev.id, 1, u1, { damage: 444 })];
  eq(await insert(a1), { written: 3, dropped: 1, gone: [`r:${res[11]}`] }, 'the swept reservation dropped, the rest written');
  const in1 = rowsOf(w, (r) => r.arena === 1);
  eq(in1.map((r) => [holderOf(r), r.damage]).sort(), [[ID(5), 222], [`r:${res[13]}`, 333], [u1, 444]].sort(), 'reservation 12\'s row re-keyed to its account');
  eq(rowsOf(w, (r) => r.reservation_id === res[12]).length, 0, 'and not also kept on the reservation');
  // Arena 2: reservation 14 moved to account 6, which also has a row of its
  // own in this arena (the same player before and after signing in): the
  // reservation's row stays on it, for the guest move to sum (7.4), rather
  // than collide with the account's.
  await moveTo(w, res[14], 6);
  w.fake.remove('name_reservations', (r) => r.id === res[15]);
  const a2 = [result(ev.id, 2, `r:${res[14]}`, { damage: 10 }), result(ev.id, 2, ID(6), { damage: 20 }), result(ev.id, 2, `r:${res[15]}`, { damage: 30 })];
  eq(await insert(a2), { written: 2, dropped: 1, gone: [`r:${res[15]}`] }, 'arena 2');
  eq(rowsOf(w, (r) => r.arena === 2).map((r) => [holderOf(r), r.damage]).sort(), [[`r:${res[14]}`, 10], [ID(6), 20]].sort(), 'both of account 6\'s parts kept, neither lost');
  // Arena 3: an earlier try stored the reservation rows and then failed on
  // the account POST. Before the retry, reservation 17 moves to account 7
  // and reservation 18 is swept (its stored row goes with it). The retry
  // drops 18 and leaves 17's stored row where it is: a fight written once.
  const a3 = [result(ev.id, 3, `r:${res[17]}`), result(ev.id, 3, `r:${res[18]}`), result(ev.id, 3, u1)];
  w.fake.failNext(0, null, { method: 'POST', path: /on_conflict=event_id,arena,user_id/ });
  ok(await rejects(insert(a3)), 'the first try fails part way');
  eq(rowsOf(w, (r) => r.arena === 3).length, 2, 'with the two reservation rows stored');
  await moveTo(w, res[17], 7);
  w.fake.remove('name_reservations', (r) => r.id === res[18]);
  eq(await insert(a3), { written: 2, dropped: 1, gone: [`r:${res[18]}`] }, 'the retry');
  eq(rowsOf(w, (r) => r.arena === 3).map(holderOf).sort(), [`r:${res[17]}`, u1].sort(), 'reservation 17\'s fight is on it once, and not copied to account 7');
  // Every lookup the re-resolve made was a read.
  const looks = mine.filter((c) => c.path.startsWith('/name_reservations?'));
  ok(looks.length >= 3 && looks.every((c) => c.method === 'GET'), `reservations are looked up, never changed (${looks.map((c) => c.method).join(' ')})`);
  ok(mine.every((c) => c.path.startsWith('/name_reservations?') || c.path.startsWith('/world_boss_results?')), 'and nothing else is touched');
});

t.case('fold once per event via last_event_id', async () => {
  const w = world();
  const p = await proc(w);
  const u1 = user(w, 1);
  const r1 = await reservation(w, 2);
  const ids = [u1, `r:${r1}`];
  const [e1, e2] = await p.ensureDays(['2026-11-02', '2026-11-03'], draw());
  // The end of an event (7.3): the results, then the fold from them.
  async function endEvent(ev) {
    eq(await p.setLive(ev.id, w.clock.now()), true, `event ${ev.day} live`);
    const rows = [result(ev.id, 1, u1, { finalBlow: true }), result(ev.id, 1, `r:${r1}`, { rank: 2, share: 0.05 })];
    await p.finish(ev.id, { v: 1, results: rows, joiners: ids, cancelled: false });
    eq(await p.setState(ev.id, 'finishing'), true, 'finishing');
    eq((await p.insertResults(rows)).written, 2, 'results written');
    return rows;
  }
  async function fold(ev, rows) {
    const recs = await p.loadRecords(ids);
    const played = await p.playedDays('2026-10-01', ev.day);
    const out = new Map();
    for (const id of ids) {
      const mine = rows.filter((r) => holderOf(r) === id);
      out.set(id, foldRecord(recs.get(id) || newRecord(), mine, { eventId: ev.id, day: ev.day, playedDays: played, at: w.clock.now() }));
    }
    return p.upsertRecords(out);
  }
  const record = (id) => {
    const recs = w.fake.tables.world_boss_records;
    return id.startsWith('u:') ? recs.find((r) => r.user_id === id.slice(2)) : recs.find((r) => r.reservation_id === Number(id.slice(2)));
  };
  const rows1 = await endEvent(e1);
  // The writer is killed between its two upserts: the accounts' landed,
  // the reservations' did not.
  w.fake.failNext(0, null, { method: 'POST', path: /world_boss_records\?on_conflict=reservation_id/ });
  ok(await rejects(fold(e1, rows1)), 'the first fold fails part way');
  eq(record(u1) && record(u1).joined, 1, 'the account\'s record was written');
  eq(record(`r:${r1}`), undefined, 'the reservation\'s was not');
  // The writer runs again: the account's record already has this event and
  // is skipped; the reservation's is folded now.
  eq(await fold(e1, rows1), { written: 1, dropped: 0 }, 'the second fold writes only what is missing');
  const view = (id) => { const r = record(id); return r && [r.joined, r.kills, r.final_blows, r.streak, r.last_day, r.last_event_id]; };
  eq(view(u1), [1, 1, 1, 1, '2026-11-02', e1.id], 'the account counted once');
  eq(view(`r:${r1}`), [1, 1, 0, 1, '2026-11-02', e1.id], 'the reservation counted once');
  const before = w.fake.calls.filter((c) => c.path.startsWith('/world_boss_records') && c.method === 'POST').length;
  eq(await fold(e1, rows1), { written: 0, dropped: 0 }, 'a third fold');
  eq(w.fake.calls.filter((c) => c.path.startsWith('/world_boss_records') && c.method === 'POST').length, before, 'writes nothing at all');
  eq(view(u1), [1, 1, 1, 1, '2026-11-02', e1.id], 'and changes nothing');
  await p.clearPending(e1.id);
  eq(await p.setState(e1.id, 'ended'), true, 'ended');
  const [done] = await p.events(['2026-11-02']);
  eq([done.state, done.pending, done.pending_at, done.snapshot], ['ended', null, null, null], 'the event row keeps nothing personal');
  // The next day's event folds on top, with the streak from the event days
  // that ended or are finishing.
  await w.fake.rest('PATCH', `/world_boss_records?user_id=eq.${UUID(1)}`, { carry_hash: 'ab'.repeat(32) });
  w.clock.advance(H);
  const rows2 = await endEvent(e2);
  eq(await p.playedDays('2026-11-02', '2026-11-03'), new Set(['2026-11-02', '2026-11-03']), 'played days: ended and finishing');
  // R19: a cancelled, missed or still scheduled day is not a played day.
  const [c3, c4, c5] = await p.ensureDays(['2026-10-28', '2026-10-29', '2026-10-30'], draw());
  // The cancel lands but its end time does not: the retry finds it
  // cancelled already and still records when it ended.
  w.fake.failNext(503, null, { path: /ended_at=is\.null/ });
  ok(await rejects(p.setState(c3.id, 'cancelled')), 'a cancel whose end could not be written throws');
  eq((await p.events([c3.day]))[0].state, 'cancelled', 'with the state moved');
  eq(await p.setState(c3.id, 'cancelled'), true, 'a cancelled day (the retry)');
  eq((await p.events([c3.day]))[0].ended_at, w.clock.now(), 'the retry records when it ended');
  eq(await p.setState(c4.id, 'missed'), true, 'a missed day');
  eq(await p.playedDays('2026-10-01', '2026-11-03'), new Set(['2026-11-02', '2026-11-03']), 'neither counts, nor a scheduled one');
  ok(c5.state === 'scheduled', 'the scheduled day is still scheduled');
  eq(await p.playedDays('2026-11-04', '2026-11-03'), new Set(), 'an empty range');
  // This time the first upsert (the accounts') fails: the second is still
  // made, and the next fold writes only the account's.
  w.fake.failNext(503, null, { method: 'POST', path: /world_boss_records\?on_conflict=user_id/ });
  const e503 = await rejects(fold(e2, rows2));
  ok(e503 && e503.status === 503, 'the fold throws the first upsert\'s failure');
  eq([record(u1).joined, record(`r:${r1}`).joined], [1, 2], 'after making the second upsert anyway');
  eq(await fold(e2, rows2), { written: 1, dropped: 0 }, 'the next fold writes only the account\'s');
  eq(view(u1), [2, 2, 2, 2, '2026-11-03', e2.id], 'two days in a row');
  eq(view(`r:${r1}`), [2, 2, 0, 2, '2026-11-03', e2.id], 'for both, each event counted once');
  eq(record(u1).carry_hash, 'ab'.repeat(32), 'a fold never touches the carry key');
  eq(Date.parse(record(u1).updated_at), w.clock.now(), 'updated_at is the fold\'s time');
  // A record whose holder is gone by the fold is dropped, the rest written.
  w.fake.remove('auth_users', (r) => r.id === UUID(1));
  const late = new Map([[u1, { ...newRecord(), joined: 1 }], [`r:${r1}`, { ...record(`r:${r1}`), joined: 9 }]]);
  eq(await p.upsertRecords(late), { written: 1, dropped: 1 }, 'a deleted account\'s record dropped');
  eq(record(`r:${r1}`).joined, 9, 'the other written');
  ok(await rejects(p.loadRecords(['u:1),reservation_id.not.is.null'])) instanceof TypeError, 'an identity that is not one never reaches a query string');
  ok(await rejects(p.upsertRecords(new Map([['r:0', newRecord()]]))) instanceof TypeError, 'nor a reservation id that is not one');
  // Records are read in lists of at most 100 ids.
  const many = Array.from({ length: 150 }, (_, i) => ID(i + 10));
  const got = await p.loadRecords([...many, `r:${r1}`]);
  eq([...got.keys()], [`r:${r1}`], 'only identities with a record are in the map, under the identity asked');
  const reads = w.fake.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/world_boss_records?user_id=in.')).slice(-2);
  eq(reads.map((c) => (/in\.\(([^)]*)\)/.exec(c.path) || [, ''])[1].split(',').length), [100, 50], 'two reads for 150 accounts');
});

t.case('sweep nulls snapshot and pending', async () => {
  const w = world();
  const p = await proc(w);
  const days = ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05'];
  const [a, b, c, d, e] = await p.ensureDays(days, draw());
  const t0 = w.clock.now();
  // b: live, its snapshot written at t0 and never again (a lost lease).
  await p.setLive(b.id, t0);
  await p.takeLease(b.id, BOOT_A, { owner_boot: null, snapshot_at: null });
  await p.refresh(b.id, BOOT_A, { v: 1, who: 'b' });
  // c: ended, but left holding a snapshot (an older build, a revert).
  await w.fake.rest('PATCH', `/world_boss_events?id=eq.${c.id}`, { state: 'ended', snapshot: { v: 1, who: 'c' }, snapshot_at: new Date(t0).toISOString() });
  // d: results not saved since t0.
  await p.setLive(d.id, t0);
  await p.finish(d.id, { v: 1, results: [], joiners: [], cancelled: false });
  await p.setState(d.id, 'finishing');
  w.clock.advance(24 * H);
  // a: live and refreshed an hour before the sweep; e: results set then too.
  await p.setLive(a.id, w.clock.now());
  await p.takeLease(a.id, BOOT_B, { owner_boot: null, snapshot_at: null });
  await p.refresh(a.id, BOOT_B, { v: 1, who: 'a' });
  await p.setLive(e.id, w.clock.now());
  await p.finish(e.id, { v: 1, results: [], joiners: [], cancelled: false });
  w.clock.advance(H);
  eq(await p.sweep(), { snapshots: 2, pending: 1 }, 'two snapshots and one pending emptied');
  const rows = await p.events(days);
  const at = (ev) => rows.find((r) => r.id === ev.id);
  eq(at(a).snapshot, { v: 1, who: 'a' }, 'a live snapshot an hour old is kept');
  eq(at(b).snapshot, null, 'a live snapshot 25 hours old is emptied');
  eq(at(b).state, 'live', 'and its row is otherwise left as it was');
  eq(at(c).snapshot, null, 'a snapshot on a row that is not live is emptied');
  eq(at(d).pending, null, 'results pending 25 hours are emptied');
  eq(at(e).pending, { v: 1, results: [], joiners: [], cancelled: false }, 'results pending an hour are kept');
  eq(w.reports.map((r) => r[0]), ['worldBossPending'], 'the dropped results are reported');
  ok(w.reports.length === 1 && w.reports[0][1].includes(`event ${d.id}`), 'naming the event');
  const sweeps = w.fake.calls.filter((c2) => c2.method === 'PATCH' && /snapshot=not\.is\.null|pending=not\.is\.null/.test(c2.path));
  eq(sweeps.length, 3, 'three updates');
  ok(sweeps.every((c2) => /snapshot=not\.is\.null|pending=not\.is\.null/.test(c2.path)), 'each touches only rows still holding data');
  eq(await p.sweep(), { snapshots: 0, pending: 0 }, 'a second sweep finds nothing');
  // One update failing does not stop the others, and the sweep throws.
  await p.finish(a.id, { v: 1, results: [], joiners: [], cancelled: false });
  w.clock.advance(25 * H);
  w.fake.failNext(503, null, { path: /snapshot_at=lt\./ });
  const err = await rejects(p.sweep());
  ok(err && err.status === 503, 'the sweep throws the failure');
  eq((await p.events([a.day]))[0].pending, null, 'after running the update that did not fail');
  // The results not yet saved, set and emptied.
  await p.clearPending(e.id);
  const [ee] = await p.events([e.day]);
  eq([ee.pending, ee.pending_at], [null, null], 'clearPending empties them');
  const missing = await rejects(p.finish(9999, { v: 1, results: [], joiners: [], cancelled: false }));
  ok(missing && missing.code === 'no_row', 'finish on no such event throws');
});

t.case('sbRest never throws', async () => {
  const SRC = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = SRC.indexOf('async function sbRest(');
  if (!ok(start >= 0, 'server.js declares async function sbRest(')) return;
  const end = SRC.indexOf('\n}\n', start);
  const fnSrc = SRC.slice(start, end + 2);
  ok(/signal:\s*AbortSignal\.timeout\(8000\)/.test(fnSrc), 'its fetch is bounded at 8 s, as sbAdmin\'s is');
  ok(SRC.indexOf('async function sbAdmin(') >= 0 && SRC.indexOf('async function sbAdmin(') < start, 'it sits beside sbAdmin');
  const asked = [];
  const make = (url, { fetchFn = fetch, short = null } = {}) => new Function('fetch', 'SB_URL', 'SB_SECRET', 'AbortSignal', `${fnSrc}\nreturn sbRest;`)(
    fetchFn, url, 'test-secret-key',
    { timeout: (ms) => { asked.push(ms); return AbortSignal.timeout(short === null ? ms : short); } });

  const seen = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body });
      const u = req.url;
      if (u.startsWith('/rest/v1/fk')) { res.writeHead(409, { 'content-type': 'application/json' }); res.end(JSON.stringify({ code: '23503', details: null, hint: null, message: 'violates foreign key constraint' })); }
      else if (u.startsWith('/rest/v1/empty')) { res.writeHead(201); res.end(); }
      else if (u.startsWith('/rest/v1/json')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('[{"id":7}]'); }
      else if (u.startsWith('/rest/v1/html')) { res.writeHead(502, { 'content-type': 'text/html' }); res.end('<html>bad gateway</html>'); }
      else if (u.startsWith('/rest/v1/hang')) { /* never answers */ }
      else { res.writeHead(404); res.end(); }
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dead = http.createServer();
  await new Promise((r) => dead.listen(0, '127.0.0.1', r));
  const deadPort = dead.address().port;
  await new Promise((r) => dead.close(r));
  try {
    const sb = make(base);
    eq(await sb('POST', '/fk?on_conflict=event_id,arena,user_id', [{ a: 1 }], 'resolution=ignore-duplicates,return=minimal'),
      { ok: false, status: 409, code: '23503', data: { code: '23503', details: null, hint: null, message: 'violates foreign key constraint' } },
      'a 409 answers its PostgREST code and body');
    const req = seen[seen.length - 1];
    eq(req && [req.method, req.url, req.body], ['POST', '/rest/v1/fk?on_conflict=event_id,arena,user_id', '[{"a":1}]'], 'the request as sent');
    eq(req && [req.headers.apikey, req.headers.authorization, req.headers['content-type'], req.headers.prefer],
      ['test-secret-key', 'Bearer test-secret-key', 'application/json', 'resolution=ignore-duplicates,return=minimal'], 'with the secret key and Prefer');
    eq(await sb('PATCH', '/empty', { b: 2 }), { ok: true, status: 201, code: null, data: null }, 'an empty 2xx (return=minimal) answers data null');
    ok(seen[seen.length - 1].headers.prefer === undefined, 'no Prefer when none is given');
    eq(await sb('GET', '/json?select=id'), { ok: true, status: 200, code: null, data: [{ id: 7 }] }, 'a JSON body is parsed');
    eq(seen[seen.length - 1].body, '', 'a GET sends no body');
    eq(await sb('GET', '/html'), { ok: false, status: 502, code: null, data: '<html>bad gateway</html>' }, 'a body that is not JSON does not throw');
    eq(await make(`http://127.0.0.1:${deadPort}`)('GET', '/json'), { ok: false, status: 0, code: 'network', data: null }, 'an unreachable host: status 0, network');
    // A host that never answers. The stand-in timeout is 50 ms, and the
    // case gives up on its own after 3 s, so an sbRest with no timeout at
    // all fails here instead of hanging the suite.
    asked.length = 0;
    let deadline = null;
    const hung = await Promise.race([
      make(base, { short: 50 })('GET', '/hang'),
      new Promise((r) => { deadline = setTimeout(() => r('still waiting after 3 s'), 3000); }),
    ]);
    clearTimeout(deadline);
    eq(hung, { ok: false, status: 0, code: 'network', data: null }, 'a timeout: status 0, network');
    eq(asked, [8000], 'the timeout asked for is 8 s');
    const n = seen.length;
    eq(await sb('POST', '/json', { n: 1n }), { ok: false, status: 0, code: 'body', data: null }, 'a body that cannot be sent answers code body');
    eq(seen.length, n, 'and nothing was sent');
    eq(await make(base, { fetchFn: () => { throw new Error('boom'); } })('GET', '/json'), { ok: false, status: 0, code: 'network', data: null }, 'a fetch that throws');
    const badText = async () => ({ ok: true, status: 200, text: async () => { throw new Error('reset mid-body'); } });
    eq(await make(base, { fetchFn: badText })('GET', '/json'), { ok: false, status: 0, code: 'network', data: null }, 'a body that breaks off');
  } finally {
    srv.closeAllConnections();
    await new Promise((r) => srv.close(r));
  }
});

// ---- Part 2: the runtime (task S18) ----------------------------------------------

const SEC = 1000;
const MIN = 60 * SEC;
const BEAT = 45;                       // the runtime steps its fights on the drive beat
const BOOT_C = 'bootCCCCCCCCCCCC';
const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// A boss whose bar is 60 a player (as fight-attacks' H 60): one Cannon hit
// takes a lone player's boss below 66%, so a case reaches phase 2 in a shot.
const TUNING_60 = { ...TUNING, H: [60, 60, 60, 60, 60] };
const JOIN = { op: 'join', rack: [...KIT_RACK], skin: 'olive' };
// fight-event's poke (a Cannon shell lobbed a short way out behind the tank,
// f the tank's own side), and fight-damage's crown shot from left lane 1 onto
// the Level 1 boss's crown (1,748 ms in flight).
const POKE = { op: 'fire', w: 'cannon', a: 600, p: 8 };
const CROWN_L = { op: 'fire', w: 'cannon', a: 800, p: 30, f: 1 };
const settle = () => new Promise((r) => setImmediate(r));
const isState = (f) => f.op === 'state';
const named = (n) => `Tank ${String(n).padStart(2, '0')}`;
const ofOp = (ws, op) => ws.got.filter((f) => f.op === op);
const lastOf = (ws, op) => ofOp(ws, op).pop();
const sideOf = (ws) => lastOf(ws, 'snap').you.side;

// One database and one clock, and the timers of every process on them.
// run(ms) fires every live timer due in the next ms, in time order (in the
// order they were set, at one moment), and lets each one's database requests
// settle before the next fires; it leaves the clock ms on. kill(p) is a
// crash: the process's timers stop and its sockets close, with nothing
// written.
function rworld({ migrated = true, t0 } = {}) {
  const clock = makeClock(t0);
  const fake = createFakeRest({ migrated, now: clock.now });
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
      // A real timer does not wait for what its function starts; the
      // requests it makes to the fake settle in the turn after it.
      try { next.fn(); } catch (e) { W.reports.push(['a timer threw', String((e && e.stack) || e)]); }
      await settle();
      if (W.timers.length > 4096) W.timers = W.timers.filter((e) => e.live);
    }
    if (end > clock.now()) clock.advance(end - clock.now());
    await settle();
  };
  W.live = (owner) => W.timers.filter((e) => e.live && (!owner || e.owner === owner));
  W.kill = (p) => {
    for (const e of W.timers) if (e.owner === p) e.live = false;
    for (const ws of p.socks) if (ws.readyState === 1) ws.close(1006, '');
    p.dead = true;
  };
  return W;
}

// One server process: the runtime as server.js builds it (S23), on the
// world's database and clock. Every request it makes is kept in calls (with
// the moment it was made); fail(method, path, body), when set, answers a
// request 503 instead of passing it on, as a database that refuses it would;
// gate(method, path, body), when set, is waited for before a request is
// passed on, so a case can hold one request in flight (part 3).
// sock(identity, name, {caps}) is a socket that has said hello (the runtime
// is told of every one; it must send World Boss frames only to wb1 ones);
// player(n) is the account u:NN's socket, the account made in auth.users.
async function rproc(W, { boot = BOOT_A, env = {}, tuning = TUNING, noRest = false } = {}) {
  const { createWorldBoss } = await import(INDEX);
  const p = { boot, socks: [], who: new Map(), names: new Map(), caps: [], calls: [], fail: null, gate: null, draw: 7, dead: false };
  const rest = async (method, path, body, prefer) => {
    if (p.gate) await p.gate(method, path, body);
    p.calls.push({ method, path, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)), prefer: prefer || null, at: W.clock.now() });
    if (p.fail && p.fail(method, path, body)) { await null; return { ok: false, status: 503, code: null, data: null }; }
    return W.fake.rest(method, path, body, prefer);
  };
  p.wb = createWorldBoss({
    now: W.clock.now, rest: noRest ? null : rest, sendToDevice: async () => 'ok',
    report: (kind, err) => W.reports.push([kind, (err && err.message) || String(err), boot]),
    randInt: (n) => { p.draw = (p.draw * 48271) % 2147483647; return p.draw % n; },
    timers: W.timersOf(p),
    identityOf: (ws) => (p.who.has(ws) ? p.who.get(ws) : null),
    nameOf: (ws) => (p.names.has(ws) ? p.names.get(ws) : null),
    squadOf: () => null,
    blockedBy: async () => new Set(),
    engine: { holdForWorldBoss: () => 'none', setRoomCapOffset: (n) => p.caps.push(n) },
    env: { WORLD_BOSS: undefined, WB_DEV_IDS: '', WB_REVIEW_IDS: '', WB_TEST_SPAWN_AT: undefined, SB_HOST: '127.0.0.1', ...env },
    script: STUB, volumes: STUB.HIT, tuning, boot,
    sockets: () => p.socks,
  });
  p.sock = (identity, name, { caps = ['wb1'] } = {}) => {
    const ws = {
      readyState: 1, bufferedAmount: 0, caps, clientAddr: null, got: [], closed: null,
      send(text) { this.got.push(JSON.parse(text)); },
      close(code, why) { this.readyState = 3; this.closed = [code, why]; },
    };
    p.socks.push(ws);
    p.who.set(ws, identity);
    p.names.set(ws, name);
    p.wb.onHello(ws);
    return ws;
  };
  p.player = (n, opts) => {
    if (!W.fake.tables.auth_users.some((u) => u.id === UUID(n))) user(W, n);
    return p.sock(ID(n), named(n), opts);
  };
  p.send = (ws, msg) => p.wb.route(ws, { type: 'wb', ...msg });
  p.join = (ws) => p.send(ws, JOIN);
  await p.wb.start();
  return p;
}

// Today's row (its spawn spawnIn from now, at level) and tomorrow's, made as
// the scheduler would have made them, so a case knows its spawn.
async function seedDays(W, { spawnIn = 10 * SEC, level = 1, tomorrowIn = 24 * H } = {}) {
  const now = W.clock.now();
  const post = async (day, at, lv) => {
    const r = await W.fake.rest('POST', '/world_boss_events?select=*', { day, spawn_at: new Date(at).toISOString(), level: lv }, 'return=representation');
    if (!r.ok) throw new Error(`seeding a day failed: ${r.status} ${r.code}`);
    return r.data[0];
  };
  const row = await post(brisbaneDay(now), now + spawnIn, level);
  await post(brisbaneDay(now + 24 * H), now + tomorrowIn, 2);
  return { id: row.id, day: row.day, spawnAt: now + spawnIn, nextAt: now + tomorrowIn };
}
// An event row as it stands, its times in milliseconds.
async function rowOf(W, id) {
  const r = await W.fake.rest('GET', `/world_boss_events?id=eq.${id}&select=*`);
  const row = { ...r.data[0] };
  for (const k of ['spawn_at', 'started_at', 'ended_at', 'alert_sent_at', 'snapshot_at', 'pending_at']) if (row[k] != null) row[k] = Date.parse(row[k]);
  return row;
}
// Which of the processes holds the event's lease.
async function holder(W, id, procs) {
  const row = await rowOf(W, id);
  return procs.find((p) => p.boot === row.owner_boot) || null;
}
// A drive released, from every socket given: activity, so nobody is idled
// out of a long case. runBusy runs ms in minutes, busy at each.
const busy = (p, socks) => { for (const ws of socks) if (ws.readyState === 1) p.send(ws, { op: 'drive', d: 0 }); };
async function runBusy(W, p, socks, ms) {
  for (let left = ms; left > 0; left -= MIN) {
    busy(p, socks);
    await W.run(Math.min(MIN, left));
  }
}
// A snapshot arena's clock left at the snapshot's moment, as 5.10 keeps it:
// all 10:00 in the entrance, held through a merge's pause, else to endsAt.
function leftAt(a, at) {
  if (a.state === 'open') return CLOCK_MS;
  if (a.state === 'merging') return a.endsAt - (a.boss.megaAt + MERGE_MS);
  return a.endsAt - at;
}
// The moment a process took the lease: its takeLease request's snapshot_at.
function takenAt(p) {
  const c = p.calls.find((x) => x.method === 'PATCH' && /owner_boot=(is\.null|eq\.)/.test(x.path) && x.body && x.body.owner_boot === p.boot);
  return c ? Date.parse(c.body.snapshot_at) : null;
}
// The retention sweep's three updates (persist.sweep, 7.5), in its order:
// 0 the snapshots of rows not live, 1 the snapshots more than 24 h old, 2 the
// results pending more than 24 h. Any other request is -1.
const SWEEP_PATHS = [
  /^\/world_boss_events\?state=neq\.live&snapshot=not\.is\.null&select=id$/,
  /^\/world_boss_events\?snapshot_at=lt\.[^&]+&snapshot=not\.is\.null&select=id$/,
  /^\/world_boss_events\?pending_at=lt\.[^&]+&pending=not\.is\.null&select=id$/,
];
const sweepStep = (c) => (c.method === 'PATCH' ? SWEEP_PATHS.findIndex((re) => re.test(c.path)) : -1);

t.case('off: every wb frame answered with state on false', async () => {
  const W = rworld();
  const p = await rproc(W, { env: { WORLD_BOSS: 'off' } });
  const ws = p.player(1);
  eq(ws.got.map((f) => [f.type, f.op, f.on, f.next, f.live]), [['wb', 'state', false, null, null]], 'a hello is answered with state on false at once');
  const frames = [JOIN, { op: 'resume' }, { op: 'leave' }, { ...POKE, f: 1 }, { op: 'drive', d: 1 }, { op: 'aim', a: 450 },
    { op: 'ping', c: 5 }, { op: 'record' }, { op: 'carry' }, { op: 'dev', cmd: 'status' }, { op: 'nonsense' }];
  for (const msg of frames) {
    ws.got.length = 0;
    p.send(ws, msg);
    eq(ws.got.map((f) => [f.op, f.on, f.live]), [['state', false, null]], `${msg.op} is answered with state on false, and nothing else`);
  }
  const old = p.sock(ID(2), named(2), { caps: [] });
  p.send(old, JOIN);
  eq(old.got, [], 'a socket that did not declare wb1 is sent nothing at all');
  await W.run(10 * MIN);
  // S28 (final review S-2): the kill switch still keeps 7.5's promise. The
  // retention sweep runs at boot and once a day, and it is the only thing
  // that runs: no probe, no schedule, no alert, no event.
  eq(W.fake.calls.map((c) => [c.method, sweepStep(c)]), [['PATCH', 0], ['PATCH', 1], ['PATCH', 2]],
    'the retention sweep at boot (its three updates), and not one other database request: no probe, no schedule, no write');
  eq(W.live(p).length, 1, 'and one timer runs, the daily sweep\'s');
  const h = p.wb.health();
  eq([h.state, h.nextSpawnAt, h.freeze, h.players, h.level, p.wb.verdict()], ['off', null, false, 0, undefined, 'unchecked'], '/health says off, and the probe was never asked');
  ws.got.length = 0;
  p.wb.onAuth(ws);
  eq(ws.got, [], 'a sign-in changes nothing while it is off');
  await W.run(24 * H);
  eq(W.fake.calls.map((c) => [c.method, sweepStep(c)]), [0, 1, 2, 0, 1, 2].map((k) => ['PATCH', k]), 'a day later the sweep again, and still nothing else');
  eq(W.reports, [], 'nothing reported');
});

t.case('off: the sweep empties a row left live, and a missing table is reported once and is nothing more', async () => {
  const W = rworld();
  for (const n of [1, 2]) user(W, n);
  const t0 = W.clock.now();
  const at = (ms) => new Date(ms).toISOString();
  // The kill switch flipped during an event 25 hours ago: the row is still
  // live, holding the last snapshot (callsigns, totals) and an arena's
  // results not yet saved.
  const made = await W.fake.rest('POST', '/world_boss_events?select=*', {
    day: brisbaneDay(t0 - 25 * H), spawn_at: at(t0 - 25 * H), level: 2, state: 'live', started_at: at(t0 - 25 * H),
    owner_boot: BOOT_B, snapshot: { v: 1, arenas: [{ idx: 1, seats: [{ id: ID(1), name: 'Tank 01' }], left: [] }] }, snapshot_at: at(t0 - 25 * H + 5 * MIN),
  }, 'return=representation');
  ok(made.ok, 'seeded the row left live');
  if (!made.ok) return;
  const id = made.data[0].id;
  const set = await W.fake.rest('PATCH', `/world_boss_events?id=eq.${id}`, {
    pending: { v: 1, results: [result(id, 1, ID(2))], joiners: [ID(2)], cancelled: false }, pending_at: at(t0 - 25 * H + 4 * MIN),
  });
  ok(set.ok, 'with results pending');
  const seeded = W.fake.calls.length;
  const p = await rproc(W, { env: { WORLD_BOSS: 'off' } });
  await W.run(MIN);
  eq(W.fake.calls.slice(seeded).map((c) => [c.method, sweepStep(c)]), [['PATCH', 0], ['PATCH', 1], ['PATCH', 2]], 'the process asks the sweep\'s three updates and nothing else');
  const row = await rowOf(W, id);
  eq([row.state, row.snapshot, row.pending, row.owner_boot], ['live', null, null, BOOT_B], 'while off, the boot sweep empties its snapshot and its pending, and changes nothing else');
  eq(W.reports.map((r) => r[0]), ['worldBossPending'], 'the dropped results are reported, as when on');
  eq(p.wb.health().state, 'off', 'and it stays off');

  // No tables at all (the migration not applied while off): the sweep's
  // failure is reported once, and that is all.
  const M = rworld({ migrated: false });
  const q = await rproc(M, { env: { WORLD_BOSS: 'off' } });
  await M.run(10 * MIN);
  eq(M.reports.map((r) => r[0]), ['worldBossSweep'], 'a missing table is reported once');
  eq(M.fake.calls.map((c) => [c.method, sweepStep(c)]), [['PATCH', 0], ['PATCH', 1], ['PATCH', 2]], 'after the sweep\'s three tries, nothing else is asked');
  eq([q.wb.health().state, q.wb.verdict()], ['off', 'unchecked'], 'still off, the probe never asked');
});

t.case('off or unconfigured with no database: not one timer, nothing asked', async () => {
  for (const env of [{ WORLD_BOSS: 'off' }, {}]) {
    const W = rworld();
    const p = await rproc(W, { env, noRest: true });
    await W.run(24 * H + MIN);
    eq(W.fake.calls.length, 0, `${env.WORLD_BOSS || 'unconfigured'}: not one database request`);
    eq(W.live(p).length, 0, `${env.WORLD_BOSS || 'unconfigured'}: and no timer runs`);
    eq(p.wb.health().state, env.WORLD_BOSS === 'off' ? 'off' : 'unconfigured', `${env.WORLD_BOSS || 'unconfigured'}: /health says so`);
  }
});

t.case('migration_missing, then on within 60 s with no restart', async () => {
  const W = rworld({ migrated: false });
  const p = await rproc(W);
  const probes = () => W.fake.calls.filter((c) => c.path.startsWith('/world_boss_records?select=') && /[?&]limit=0/.test(c.path)).length;
  eq(probes(), 1, 'probed once at boot');
  eq([p.wb.health().state, p.wb.verdict()], ['migration_missing', 'migration_missing'], 'state and verdict migration_missing');
  const ws = p.player(1);
  eq(ws.got.map((f) => [f.op, f.on]), [['state', false]], 'a hello is told the World Boss is off');
  p.join(ws);
  eq(ws.got.map((f) => [f.op, f.on]), [['state', false], ['state', false]], 'a join is answered with state on false');
  await W.run(SEC);
  W.fake.migrate('all');
  const migratedAt = W.clock.now();
  await W.run(58 * SEC);
  eq(probes(), 1, 'not probed again within the minute');
  eq(p.wb.health().state, 'migration_missing', 'still off just before the minute');
  ok(W.fake.calls.every((c) => c.method === 'GET'), 'nothing was written while the migration was missing (no schedule, no sweep)');
  await W.run(SEC);
  eq(probes(), 2, 'the next probe, a minute after the first');
  eq([p.wb.health().state, p.wb.verdict()], ['scheduled', 'ok'], 'on, with no restart');
  ok(W.clock.now() - migratedAt <= 60 * SEC, `on within 60 s of the migration (${W.clock.now() - migratedAt} ms)`);
  const st = lastOf(ws, 'state');
  ok(st && st.on === true && st.live === null && Number.isFinite(st.next), 'every wb1 socket is told it is on, with the next spawn');
  const days = W.fake.tables.world_boss_events.map((r) => r.day).sort();
  eq(days, [brisbaneDay(W.clock.now()), brisbaneDay(W.clock.now() + 24 * H)], 'the schedule made today\'s and tomorrow\'s rows');
  ok(W.fake.calls.some((c) => c.method === 'PATCH' && /snapshot=not\.is\.null/.test(c.path)), 'the retention sweep ran once it was on');
  await W.run(3 * MIN);
  eq(probes(), 2, 'no probe once on');
});

t.case('spawn makes the event live and broadcasts state', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 30 * SEC, level: 1 });
  const p = await rproc(W, { env: { WB_DEV_IDS: ` ${UUID(171).toUpperCase()} ,not-an-id` } });
  const a = p.player(1);
  const old = p.player(2, { caps: [] });
  const before = ofOp(a, 'state');
  ok(before.length >= 1 && before.every((f) => f.on === true && f.live === null && f.next === D.spawnAt), 'before the spawn: on, the spawn time, nothing live');
  // 5.2: a hello's verified account sends the state again only when it
  // changes the developer role (5.11: a linked account in WB_DEV_IDS).
  const dev = p.player(171), guest = p.player(8), plain = p.player(9);
  Object.assign(dev, { userId: UUID(171), isGuest: false });
  Object.assign(guest, { userId: UUID(171), isGuest: true });
  Object.assign(plain, { userId: UUID(9), isGuest: false });
  for (const ws of [dev, guest, plain]) { ws.got.length = 0; p.wb.onAuth(ws); }
  eq(dev.got.map((f) => [f.op, f.dev]), [['state', { role: 'dev', lv: 1, boss: 'cratermaw', arena: 'lunar' }]], 'a developer is sent the state again, with the next level, boss and arena');
  eq([guest.got, plain.got], [[], []], 'a guest with a listed id and an unlisted account are not: their role did not change');
  p.wb.onAuth(dev);
  eq(dev.got.length, 1, 'nor is the developer a second time');
  await W.run(29 * SEC);
  ok(!/cratermaw|lunar|"lv"/i.test(JSON.stringify(a.got)), 'no frame names the boss, its arena or its level before the spawn');
  eq([p.wb.health().state, p.wb.health().level, p.wb.health().freeze], ['scheduled', undefined, true], '/health: scheduled, no level, the freeze on 30 minutes before');
  await W.run(2 * SEC);
  const row = await rowOf(W, D.id);
  eq([row.state, row.owner_boot, row.started_at], ['live', BOOT_A, D.spawnAt], 'the row is live from the spawn, and this process holds its lease');
  ok(row.snapshot && row.snapshot.v === 1 && row.snapshot.owner === BOOT_A, 'its first snapshot is written at once');
  const st = ofOp(a, 'state').pop();
  eq(st.live, { lv: 1, boss: 'cratermaw', arena: 'lunar', mega: false, ends: D.spawnAt + ENTRANCE_MS + CLOCK_MS, players: 0, full: false }, 'state carries the live boss as a join would meet it');
  ok(st.now >= D.spawnAt && st.now < D.spawnAt + SEC, `broadcast at the spawn (${st.now - D.spawnAt} ms after it)`);
  eq(st.next, D.nextAt, 'next is tomorrow\'s spawn');
  eq(old.got, [], 'a socket without wb1 is never sent a World Boss frame');
  eq([p.wb.health().state, p.wb.health().level, p.wb.health().arenas], ['live', 1, 1], '/health: live, its level, one arena');
  ok(lastOf(dev, 'state').dev && lastOf(dev, 'state').live && lastOf(dev, 'state').live.lv === 1, 'the developer\'s own state frame at the spawn carries both');
  const sts = p.wb.status();
  eq([sts.state, sts.players, sts.arenas, sts.next && sts.next.at, sts.next && sts.next.lv, sts.writesPending], ['live', 0, 1, D.nextAt, 2, 0], 'the server status: live, the next spawn with its level');
  p.join(a);
  const snap = lastOf(a, 'snap');
  eq(snap && [snap.ev, snap.arena, snap.lv, snap.bossId], [D.id, 1, 1, 'cratermaw'], 'a join is seated in arena 1 of this event');
  ok(p.wb.inFight(a) && !p.wb.inFight(old), 'the joined socket is in the fight');
  // 5.9: aim at most 4 a second and drive at most 10; past that a frame is
  // dropped. Six aims at one moment: the fourth stands.
  await W.run(4 * SEC);
  const h = snap.you.h;
  const mine = () => { const tk = ofOp(a, 'tick').filter((f) => f.m.some((m) => m[0] === h)).pop(); return tk ? tk.m.find((m) => m[0] === h) : null; };
  for (const v of [100, 200, 300, 400, 500, 600]) p.send(a, { op: 'aim', a: v });
  await W.run(2 * SEC + BEAT);
  eq(mine() && mine()[3], 400, 'four aims in a second are taken, the rest dropped');
  p.send(a, { op: 'aim', a: 700 });
  await W.run(2 * SEC + BEAT);
  eq(mine() && mine()[3], 700, 'and one more a second later is taken');
  // Ten drives to the left, then an eleventh to the right in the same
  // second: dropped, so the tank keeps driving left.
  const x0 = mine()[1];
  for (let k = 0; k < 10; k++) p.send(a, { op: 'drive', d: -1 });
  p.send(a, { op: 'drive', d: 1 });
  await W.run(SEC + BEAT);
  const x1 = mine()[1];
  ok(x1 < x0 - 600, `ten drives in a second are taken and the eleventh dropped: it drove left (${x0} -> ${x1})`);
  p.send(a, { op: 'drive', d: 0 });
  await W.run(SEC);
  const x2 = mine()[1];
  await W.run(SEC);
  eq(mine()[1], x2, 'a drive a second later is taken: it stopped');
  // Review Focus 3: a socket that signs in to another identity mid-fight
  // leaves the seat to the one it had.
  p.who.set(a, ID(11));
  p.wb.onAuth(a);
  eq(lastOf(a, 'left') && [lastOf(a, 'left').h, lastOf(a, 'left').why], [h, 'identity'], 'a socket that is someone else now leaves the seat, told why');
  ok(!p.wb.inFight(a), 'and is no longer in the fight');
});

t.case('state broadcast at merge and arena end; the count at most every 5 s', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const p = await rproc(W);
  const watch = p.player(99);
  await W.run(10 * SEC);
  const T = D.spawnAt;
  const socks = [];
  for (let k = 1; k <= 20; k++) {
    const ws = p.player(k);
    p.join(ws);
    socks.push(ws);
    await W.run(150);
  }
  await W.run(5 * SEC);
  const counts = ofOp(watch, 'state').filter((f) => f.now > T && f.live && f.live.players > 0);
  eq(counts.length, 1, 'twenty joins within 3 s are told in one state frame');
  const c = counts[0];
  ok(c && c.now >= T + 5000 && c.now <= T + 5000 + BEAT, `5 s after the spawn's state, not sooner (${c && c.now - T} ms after the spawn)`);
  eq(c && c.live.players, 20, 'with all twenty');
  // Fifteen or more active players call the merge.
  for (const ws of socks) p.send(ws, { ...POKE, f: sideOf(ws) });
  await W.run(15 * SEC);
  const mega = lastOf(socks[0], 'mega');
  ok(!!mega, 'the boss merged');
  const atMerge = ofOp(watch, 'state').filter((f) => f.live && f.live.mega === true);
  ok(atMerge.length >= 1 && mega && atMerge[0].now >= mega.at && atMerge[0].now <= mega.at + BEAT, `state is broadcast as the merge begins (${atMerge[0] && mega && atMerge[0].now - mega.at} ms after it)`);
  // The arena ends at its clock (the merge's pause on it), and the event
  // with it once the arena has closed and no new arena may open.
  await W.run(mega.endsAt + ESCAPE_MS + 2 * SEC - W.clock.now());
  const atEnd = ofOp(watch, 'state').filter((f) => f.now >= mega.endsAt && f.now <= mega.endsAt + BEAT);
  ok(atEnd.length === 1 && atEnd[0].live === null, 'state is broadcast as the arena ends (nothing left to join)');
  const atClose = ofOp(watch, 'state').filter((f) => f.now >= mega.endsAt + ESCAPE_MS && f.now <= mega.endsAt + ESCAPE_MS + BEAT);
  ok(atClose.length === 1 && atClose[0].live === null && atClose[0].next === D.nextAt, 'and as the event ends, with the next spawn');
  // Every state frame in between that only moved the count came at least 5 s
  // after the one before it.
  const all = ofOp(watch, 'state').filter((f) => f.now > T);
  let gapsOk = true;
  for (let i = 1; i < all.length; i++) {
    const was = all[i - 1], is = all[i];
    const onlyCount = was.live && is.live && was.live.mega === is.live.mega && was.live.players !== is.live.players;
    if (onlyCount && is.now - was.now < 5000) gapsOk = false;
  }
  ok(gapsOk, 'a change of the count alone is never told within 5 s of the last state');
});

t.case('end of event: results inserted, records folded once, pending cleared, state ended', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  // Player 1 has a record already: five fights, a 3-day streak to yesterday.
  user(W, 1);
  const seeded = await W.fake.rest('POST', '/world_boss_records', { user_id: UUID(1), joined: 5, streak: 3, best_streak: 3, last_day: brisbaneDay(W.clock.now() - 24 * H) });
  ok(seeded.ok, 'a record seeded');
  const p = await rproc(W);
  await W.run(10 * SEC);
  const a = p.player(1), b = p.player(2);
  p.join(a);
  p.join(b);
  await W.run(4 * SEC);
  p.send(a, CROWN_L);
  p.send(b, { ...POKE, f: sideOf(b) });
  // The clearPending request fails once: the runtime tries it again 60 s on,
  // from where it stopped, and never folds the event a second time.
  let clearFails = 1;
  p.fail = (method, path, body) => method === 'PATCH' && body && body.pending === null && 'pending_at' in body && clearFails-- > 0;
  await runBusy(W, p, [a, b], 12 * MIN);
  const res = W.fake.tables.world_boss_results.filter((r) => r.event_id === D.id);
  eq(res.map((r) => [r.arena, r.user_id]).sort(), [[1, UUID(1)], [1, UUID(2)]], 'one results row each, for arena 1');
  const recs = W.fake.tables.world_boss_records;
  eq(recs.map((r) => [r.user_id, r.joined, r.streak, Number(r.last_event_id)]).sort(), [[UUID(1), 6, 4, D.id], [UUID(2), 1, 1, D.id]],
    'each record folded with this event once, onto what it held (the streak runs on from yesterday)');
  ok(recs.every((r) => r.achievements && typeof r.achievements.wb_held === 'string'), 'both joined at the start and stayed to the end: Held the Line');
  eq(p.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_records')).length, 1, 'one upsert: the clearPending retry did not fold again');
  const fin = p.calls.find((c) => c.method === 'PATCH' && c.body && c.body.pending && c.body.pending.v === 1);
  ok(!!fin && fin.body.pending.results.length === 2 && fin.body.pending.cancelled === false
    && [...fin.body.pending.joiners].sort().join() === [ID(1), ID(2)].join(), 'the arena\'s results went to pending first, with its joiners');
  const ins = p.calls.findIndex((c) => c.method === 'POST' && c.path.startsWith('/world_boss_results'));
  ok(ins > p.calls.indexOf(fin), 'and were inserted after it');
  const clears = p.calls.filter((c) => c.method === 'PATCH' && c.body && c.body.pending === null && 'pending_at' in c.body);
  eq(clears.length, 2, 'clearPending failed once and was made again');
  ok(clears.length === 2 && clears[1].at - clears[0].at >= 60 * SEC && clears[1].at - clears[0].at <= 61 * SEC, `60 s later (${clears.length === 2 && clears[1].at - clears[0].at} ms)`);
  const row = await rowOf(W, D.id);
  eq([row.state, row.pending, row.snapshot], ['ended', null, null], 'the row is ended, with no pending and no snapshot');
  ok(Number.isFinite(row.ended_at), 'ended_at is set');
  eq([p.wb.health().writesPending, p.wb.health().state, p.wb.health().freeze], [0, 'scheduled', false], '/health: no write pending, scheduled, the freeze off');
  const st = lastOf(a, 'state');
  eq([st.live, st.next], [null, D.nextAt], 'the players were told nothing is live and when the next comes');
});

t.case('a failed write retries every 60 s and from pending after a restart; nulled after 24 h with a report', async () => {
  // (a) From memory: the results insert fails twice and is made again every
  // 60 s; the event ends only once it is in.
  {
    const W = rworld();
    const D = await seedDays(W, { spawnIn: 10 * SEC });
    const p = await rproc(W);
    await W.run(10 * SEC);
    const a = p.player(1);
    p.join(a);
    await W.run(4 * SEC);
    p.send(a, { ...POKE, f: sideOf(a) });
    // The row's move to finishing fails twice as well: for two minutes it
    // stays live, under this process's own lease, unrefreshed, and must not
    // be taken over as a stale lease by the process that ended it.
    let fails = 2, finFails = 2;
    p.fail = (method, path, body) => (method === 'POST' && path.startsWith('/world_boss_results') && fails-- > 0)
      || (method === 'PATCH' && body && body.state === 'finishing' && finFails-- > 0);
    await runBusy(W, p, [a], 14 * MIN);
    const takes = p.calls.filter((c) => c.method === 'PATCH' && /owner_boot=(is\.null|eq\.)[^&]*&snapshot_at=/.test(c.path));
    eq(takes.length, 1, 'the lease was taken once, at the spawn, never again for its own ended event');
    const tries = p.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_results'));
    eq(tries.length, 3, 'tried three times');
    const gaps = tries.slice(1).map((c, i) => c.at - tries[i].at);
    ok(gaps.length === 2 && gaps.every((g) => g >= 60 * SEC && g <= 61 * SEC), `60 s apart (${gaps.join(', ')} ms)`);
    eq(W.fake.tables.world_boss_results.filter((r) => r.event_id === D.id).length, 1, 'and the row is in');
    eq([(await rowOf(W, D.id)).state, p.wb.health().writesPending], ['ended', 0], 'the event ended once every write was in');
  }
  // (b) From pending after a restart: the fold fails until the process dies
  // in finishing; another process finds the row's pending and finishes it.
  {
    const W = rworld();
    const D = await seedDays(W, { spawnIn: 10 * SEC });
    const A = await rproc(W);
    await W.run(10 * SEC);
    const a = A.player(1), b = A.player(2);
    A.join(a);
    A.join(b);
    await W.run(4 * SEC);
    A.send(a, CROWN_L);
    A.fail = (method, path) => method === 'POST' && path.startsWith('/world_boss_records');
    await runBusy(W, A, [a, b], 11 * MIN);
    const was = await rowOf(W, D.id);
    eq([was.state, was.pending && was.pending.results.length], ['finishing', 2], 'the process is stuck in finishing, its pending holding both rows');
    ok(A.wb.health().writesPending >= 1, 'with a write pending');
    W.kill(A);
    const B = await rproc(W, { boot: BOOT_B });
    await W.run(2 * MIN);
    const row = await rowOf(W, D.id);
    eq([row.state, row.pending], ['ended', null], 'the other process finished it from pending');
    eq(W.fake.tables.world_boss_results.filter((r) => r.event_id === D.id).length, 2, 'two results rows, not four');
    eq(W.fake.tables.world_boss_records.map((r) => [r.joined, Number(r.last_event_id)]), [[1, D.id], [1, D.id]], 'each record folded once');
    eq(B.wb.health().writesPending, 0, 'nothing pending on the new process');
  }
  // (b2) From pending after a takeover: arena 1's boss falls and its results
  // cannot be written before its process dies, while arena 2 fights on. The
  // process that takes the event over writes arena 1's results from the
  // row's pending, keeps arena 1 closed, and folds both arenas once.
  {
    const W = rworld();
    const D = await seedDays(W, { spawnIn: 10 * SEC });
    const tiny = { ...TUNING, H: [1, 1, 1, 1, 1] };   // a bar of 1: one hit and the boss falls
    const A = await rproc(W, { tuning: tiny });
    await W.run(10 * SEC);
    const a = A.player(1);
    A.join(a);
    await W.run(4 * SEC);
    A.fail = (method, path) => method === 'POST' && path.startsWith('/world_boss_results');
    A.send(a, CROWN_L);
    await W.run(5 * SEC);
    ok(lastOf(a, 'end') && lastOf(a, 'end').kind === 'defeat', 'arena 1\'s boss fell');
    const b = A.player(2);
    A.join(b);
    eq(lastOf(b, 'snap') && lastOf(b, 'snap').arena, 2, 'a join after that opened arena 2');
    await W.run(8 * SEC);
    const was = await rowOf(W, D.id);
    eq([was.state, was.pending && was.pending.results.map((r) => [r.arena, r.user_id])], ['live', [[1, UUID(1)]]], 'arena 1\'s results are in pending');
    eq(W.fake.tables.world_boss_results.length, 0, 'and nowhere else');
    W.kill(A);
    const B = await rproc(W, { boot: BOOT_B, tuning: tiny });
    await W.run(30 * SEC);
    const R = takenAt(B) + 60 * SEC;
    await W.run(R - W.clock.now() + SEC);
    eq(W.fake.tables.world_boss_results.map((r) => [r.arena, r.user_id]), [[1, UUID(1)]], 'the new holder wrote arena 1\'s results from pending');
    const bb = B.sock(ID(2), named(2));
    B.send(bb, { op: 'resume' });
    eq(lastOf(bb, 'snap') && lastOf(bb, 'snap').arena, 2, 'arena 2 came back, arena 1 stayed closed');
    B.send(bb, CROWN_L);
    await runBusy(W, B, [bb], 13 * MIN);
    const end2 = lastOf(bb, 'end'), sn2 = lastOf(bb, 'snap');
    ok(!!end2 && end2.kind === 'defeat', 'arena 2\'s boss fell after the resume');
    eq(end2 && end2.card.secs, end2 && Math.ceil((end2.at - sn2.clock.startAt - sn2.clock.pausedMs) / 1000), 'its card\'s time is the fight\'s own, without the time it was down');
    const row = await rowOf(W, D.id);
    eq([row.state, row.pending], ['ended', null], 'the event ended');
    eq(W.fake.tables.world_boss_results.map((r) => [r.arena, r.user_id]).sort(), [[1, UUID(1)], [2, UUID(2)]], 'one row for each arena\'s player');
    eq(W.fake.tables.world_boss_records.map((r) => [r.user_id, r.joined, r.kills]).sort(), [[UUID(1), 1, 1], [UUID(2), 1, 1]], 'both arenas folded, once each');
  }
  // (c) After 24 hours: the results insert fails every time, so after a day
  // pending is emptied anyway, the event ends, and the failure is reported.
  {
    const W = rworld();
    const D = await seedDays(W, { spawnIn: 10 * SEC, tomorrowIn: 30 * H });
    const p = await rproc(W);
    await W.run(10 * SEC);
    const a = p.player(1);
    p.join(a);
    await W.run(4 * SEC);
    p.send(a, { ...POKE, f: sideOf(a) });
    p.fail = (method, path) => method === 'POST' && path.startsWith('/world_boss_results');
    await runBusy(W, p, [a], 11 * MIN);
    const endAt = W.clock.now();
    ok(p.wb.health().writesPending >= 1 && (await rowOf(W, D.id)).pending !== null, 'a write is pending and pending is kept');
    await W.run(23 * H);
    ok((await rowOf(W, D.id)).pending !== null && p.wb.health().writesPending >= 1, 'still kept and still retried after 23 hours');
    await W.run(H + 2 * MIN);
    const row = await rowOf(W, D.id);
    eq([row.pending, row.state, p.wb.health().writesPending], [null, 'ended', 0], 'after 24 hours pending is emptied and the event ends');
    const told = W.reports.filter((r) => r[0] === 'worldBossWrites');
    ok(told.length === 1 && /24 hours/.test(told[0][1]) && !told[0][1].includes(UUID(1)), `the failure is reported once, with no identity in it (${JSON.stringify(told)})`);
    const tries = p.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/world_boss_results'));
    ok(tries.length >= 1400 && tries.length <= 1442, `tried about once a minute for the day (${tries.length})`);
    ok(tries[tries.length - 1].at - endAt <= 24 * H + MIN, 'and never after it');
    const sweeps = p.calls.filter((c) => c.method === 'PATCH' && c.path.startsWith('/world_boss_events?state=neq.live&snapshot=not.is.null'));
    eq(sweeps.map((c) => c.at - sweeps[0].at), [0, 24 * H], 'the retention sweep ran when it came on and once a day after (7.5)');
  }
});

t.case('snapshot round trip: names, lanes and every arena clock', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W, { tuning: TUNING_60 });
  await W.run(10 * SEC);
  const T = D.spawnAt;
  const one = [];
  for (let k = 1; k <= 50; k++) { const ws = A.player(k); A.join(ws); one.push(ws); }
  await W.run(4 * SEC);
  for (const ws of one.slice(0, 20)) A.send(ws, { ...POKE, f: sideOf(ws) });   // twenty active: the merge
  await W.run(16 * SEC);
  ok(!!lastOf(one[0], 'mega'), 'arena 1 merged');
  const p51 = A.player(51), p52 = A.player(52);
  A.join(p51);
  A.join(p52);
  eq([lastOf(p51, 'snap').arena, lastOf(p52, 'snap').arena], [2, 2], 'the 51st and 52nd opened arena 2, on its own clock');
  await W.run(4 * SEC);
  // A lone player's boss: one hit (25, or 50 on the weak spot, of its 60)
  // and it is past phase 1. The 52nd fires nothing, so the boss stays sized
  // for one, and leaves.
  A.send(p51, CROWN_L);
  await W.run(SEC);
  A.send(p52, { op: 'leave' });
  await W.run(8 * SEC);
  ok(lastOf(p51, 'phase') && lastOf(p51, 'phase').phase >= 2, 'arena 2\'s boss is past phase 1');
  busy(A, [...one, p51]);
  await W.run(2 * SEC);
  W.kill(A);
  const snap = (await rowOf(W, D.id)).snapshot;
  ok(snap && snap.v === 1 && snap.owner === BOOT_A && snap.arenas.length === 2, 'the last snapshot holds both arenas');
  const [e1, e2] = snap.arenas;
  // A snapshot is written at the merge and at the phase change itself, not
  // only on the 5 s (5.10).
  const refreshes = A.calls.filter((c) => c.method === 'PATCH' && c.body && c.body.snapshot && c.body.owner_boot === undefined);
  const mega = lastOf(one[0], 'mega'), ph = ofOp(p51, 'phase')[0];
  const atMega = refreshes.find((c) => c.body.snapshot.arenas[0].boss && c.body.snapshot.arenas[0].boss.mega);
  const atPhase = refreshes.find((c) => c.body.snapshot.arenas[1] && c.body.snapshot.arenas[1].boss && c.body.snapshot.arenas[1].boss.phase >= 2);
  ok(atMega && atMega.at - mega.at <= BEAT, `written as the merge begins (${atMega && atMega.at - mega.at} ms after it)`);
  ok(atPhase && atPhase.at - ph.at <= BEAT, `and at the phase change (${atPhase && atPhase.at - ph.at} ms after it)`);
  const s01 = e1.seats.find((x) => x.id === ID(1));
  near(s01 && s01.totals.secondsIn, (snap.at - T) / 1000, 0.05, 'a seated player\'s time in the fight runs to the snapshot');
  eq([e1.boss.mega, e2.boss.phase >= 2, e2.boss.hp < e2.boss.max, e1.seats.length, e2.seats.length, e2.left.map((l) => l.name)],
    [true, true, true, 50, 1, [named(52)]], 'arena 1 merged, arena 2 hit and past phase 1, the seats, and who left');
  ok(e1.startAt !== e2.startAt && leftAt(e1, snap.at) !== leftAt(e2, snap.at), 'the two arenas\' clocks differ');

  const B = await rproc(W, { boot: BOOT_B, tuning: TUNING_60 });
  await W.run(30 * SEC);
  eq(B.wb.health().state, 'recovering', 'the other process took the event over');
  const R = takenAt(B) + 60 * SEC;
  // To the resume itself: the players come back at that moment, before
  // anything of the fight going on again (a phase 2 boss's next minion
  // wave) can reach them.
  await W.run(R - W.clock.now());
  const b1 = B.sock(ID(1), named(1)), b51 = B.sock(ID(51), named(51));
  B.send(b1, { op: 'resume' });
  B.send(b51, { op: 'resume' });
  const s1 = lastOf(b1, 'snap'), s51 = lastOf(b51, 'snap');
  ok(!!s1 && !!s51, 'both resume into their own arenas');
  if (!s1 || !s51) return;
  eq([s1.arena, s1.boss.hp, s1.boss.max, s1.boss.phase, s1.boss.mega, s1.boss.megaAt, s1.boss.xm, s1.boss.size],
    [1, e1.boss.hp, e1.boss.max, e1.boss.phase, true, e1.boss.megaAt, e1.boss.xm, e1.boss.size], 'arena 1: health, phase and the mega as they were');
  eq([s51.arena, s51.boss.hp, s51.boss.max, s51.boss.phase, s51.boss.phaseAt, s51.boss.mega],
    [2, e2.boss.hp, e2.boss.max, e2.boss.phase, e2.boss.phaseAt, false], 'arena 2: health and phase as they were');
  eq([s1.clock.endsAt, s51.clock.endsAt], [R + leftAt(e1, snap.at), R + leftAt(e2, snap.at)], 'each arena\'s own clock: the time it had left, from the resume');
  eq([s1.clock.startAt, s51.clock.startAt], [e1.startAt, e2.startAt], 'and its own start');
  const lanes = (s) => s.players.map((r) => [r[1], r[3], r[4]]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const want = (e) => e.seats.map((x) => [x.name, x.side, x.lane]).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  eq(lanes(s1), want(e1), 'arena 1: every name in its lane and on its side');
  eq(lanes(s51), want(e2), 'arena 2: the same');
  ok([...s1.players, ...s51.players].every((r) => r[9] === true && r[8] === TANK_HP && r[5] === laneX('lunar', r[3], r[4])),
    'every fighter is back whole, standing at their own lane (a safe spot: nothing is under way to land there)');
  eq([s1.me.ammo, s51.me.ammo], [e1.seats.find((x) => x.id === ID(1)).ammo, e2.seats[0].ammo], 'with their specials as they were');
  await W.run(6 * SEC);
  const again = (await rowOf(W, D.id)).snapshot;
  eq(again && again.owner, BOOT_B, 'the new holder writes the snapshot now');
  const tot = (e) => e.seats.map((x) => [x.id, x.totals.damage, x.totals.parts, x.totals.shots, x.totals.hits]).sort();
  eq(again && tot(again.arenas[0]), tot(e1), 'arena 1\'s running totals came through');
  eq(again && again.arenas[1].left.map((l) => [l.id, l.name, l.totals]), e2.left.map((l) => [l.id, l.name, l.totals]), 'arena 2\'s left list, its name and totals, came through');
  // The seats came back held, as a lost connection's are: 60 s from the
  // resume for their players to come back, then they go (their numbers
  // kept for the card).
  eq(B.wb.health().players, 51, 'all 51 seats held after the resume');
  await W.run(R + 60 * SEC + SEC - W.clock.now());
  eq(B.wb.health().players, 2, 'and a minute on, only the two who came back are seated');

  // A merge under way when the snapshot is taken comes back merged: written
  // with the bar full at HP_mega (M times the maximum, M 2 here), since the
  // fight is down for longer than the merge's 6 s.
  const { createFight, snapshotClockLeft } = await import(FIGHT);
  const tune = { ...TUNING, M: [2, 2, 2, 2, 2] };
  const clock = makeClock();
  const t0 = clock.now();
  const mk = (from = null) => createFight({ level: 1, idx: 1, seed: 3, openAt: t0, tuning: tune, script: STUB, volumes: STUB.HIT, out: () => {}, from });
  const f = mk();
  f.hooks.holdAttacks();
  for (let k = 1; k <= 16; k++) f.join({ id: `r:${k}`, name: named(k), squad: null, rack: [...KIT_RACK], skin: 'olive' }, clock.now());
  clock.advance(4 * SEC);
  for (let k = 1; k <= 16; k++) f.fire(`r:${k}`, { w: 'cannon', a: 600, p: 8, f: f.seatOf(`r:${k}`).side }, clock.now());
  clock.advance(SEC);
  const mid = clock.now();
  const e = f.snapshot(mid, 16);
  ok(f.state === 'merging' && f.merge && !f.merge.filled, 'the merge is under way, its bar not yet filled');
  eq([e.state, e.boss.mega, e.boss.max, e.boss.hp], ['merging', true, f.merge.max, f.merge.max], 'it is written as it will stand: the bar full at HP_mega');
  const g = mk({ arena: e, at: mid, now: mid + 60 * SEC });
  eq([g.state, g.mega, g.boss.max, g.boss.hp, g.merge.filled, g.endsAt], ['fighting', true, e.boss.max, e.boss.max, true, mid + 60 * SEC + snapshotClockLeft(e, mid)],
    'and comes back merged, the clock held where the merge held it');
});

t.case('snapshot capped at 64 KB, terrain coarsened to 32', async () => {
  const EV = await import(EVENT);
  // The size is the database's own measure. jsonbSize agrees with
  // PostgreSQL 17's pg_column_size on these shapes, measured on a
  // throwaway local cluster when this was written; the JSON text is
  // smaller, which is why the text cannot be the measure.
  const seatOf = (n, i) => ({ id: `u:${UUID(n)}`, name: `Player ${n}`.slice(0, 16), side: i % 2 ? 1 : -1, lane: 1 + (i % 25), squad: null,
    totals: { damage: 1234.5 + n, parts: 0.012345678901234567 + n / 1e7, shots: 120, hits: 100, weak: 20, volleys: 10, minions: 3, deaths: 2,
      joinedAt: 1793577603000 + n, firstShotAt: 1793577608000 + n, secondsIn: 601.234 + n / 1000 }, lastFireAt: 1793577700000 + n });
  const shape = (per, k) => {
    let n = 1;
    const arenas = [];
    for (let a = 1; a <= k; a++) {
      const seats = [];
      for (let i = 0; i < per; i++) seats.push(seatOf(n++, i));
      arenas.push({ idx: a, seed: 123456789, lv: 3, startAt: 1793577603000, pausedMs: 0, endsAt: 1793578203000, state: 'fighting',
        boss: { max: 45000.5, hp: 22000.25, phase: 2, phaseAt: 1793577800000, mega: false, megaAt: null, xm: null, nScale: 50, top: 45000, nSize: 50, size: 'L' },
        seats, left: [], tally: { volleys: 10, minions: 3, weak: 20 }, terrain: [] });
    }
    return { v: 1, owner: BOOT_A, at: 1793577900000, windowEndsAt: 1793578200000, arenas };
  };
  eq([EV.jsonbSize(shape(1, 1)), EV.jsonbSize(shape(50, 1)), EV.jsonbSize(shape(50, 3))], [1128, 24088, 72092], 'jsonbSize is PostgreSQL\'s measure (1,128, 24,088 and 72,092 bytes, as measured)');
  eq(JSON.stringify(shape(50, 3)).length, 50260, 'while that last one is 50,260 characters of JSON, which the check still refuses');

  // An event of 'r:' players, its ground dug from end to end, seated until
  // a snapshot with the ground every 16 units would pass 64 KB.
  const now0 = makeClock().now();
  const who = new Map();
  const deps = {
    script: STUB, volumes: STUB.HIT, tuning: TUNING, out: createOut(),
    identityOf: (ws) => (who.has(ws) ? who.get(ws) : null), nameOf: (ws) => `Tank ${who.get(ws).slice(2)}`,
    squadOf: () => null, blockedBy: async () => new Set(), loadRecord: async () => null, log: () => {},
  };
  const ev = EV.createEvent({ id: 41, day: '2026-11-02', level: 1, spawnAt: now0, seed: 5, now: now0, deps });
  const at = now0 + 30 * SEC;
  const dug = new Set();
  const dig = () => {
    for (const f of ev.arenas) {
      if (dug.has(f.idx)) continue;
      dug.add(f.idx);
      // Smooth, as craters of a few hundred units are, so the heights
      // between two samples are a line's to within a few units.
      for (let x = 0; x < f.terrain.length; x++) f.terrain[x] -= Math.round(60 + 40 * Math.sin(x / 400));
    }
  };
  const size = (step) => EV.jsonbSize({ v: 1, owner: BOOT_A, at, windowEndsAt: ev.windowEndsAt, arenas: ev.arenas.map((f) => f.snapshot(at, step)) });
  let n = 0;
  const seat = () => {
    n++;
    const ws = { readyState: 1, bufferedAmount: 0, clientAddr: null, send() {}, close() {} };
    who.set(ws, `r:${n}`);
    ev.join(ws, { rack: [...KIT_RACK], skin: 'olive' }, now0 + 5 * SEC);
    dig();
  };
  while (size(16) <= 65536 && n < 300) seat();
  ok(size(16) > 65536 && size(32) <= 65536, `with ${n} players and the ground dug, 16 units is over 64 KB and 32 is not (${size(16)}, ${size(32)})`);
  const trims = [];
  const s = ev.snapshot(at, { owner: BOOT_A, onTrim: (info) => trims.push(info) });
  ok(EV.jsonbSize(s) <= 65536, `the snapshot is 64 KB at most (${EV.jsonbSize(s)})`);
  eq([s.v, s.owner, s.at, s.windowEndsAt], [1, BOOT_A, at, ev.windowEndsAt], 'the snapshot\'s head');
  eq(s.arenas.map((a) => a.terrainStep), ev.arenas.map(() => 32), 'its ground every 32 units');
  eq(s.arenas.reduce((k, a) => k + a.seats.length, 0), n, 'every player still in it');
  eq(trims, [], 'and nothing else given up');
  // The ground comes back from it: every 32nd unit exactly, the rest
  // between them (craters a little softer, 5.10).
  const back = EV.restoreEvent({ id: 41, day: '2026-11-02', level: 1, snapshot: s, now: at + 60 * SEC, deps });
  // Between the samples the heights are a line's: the ground's own
  // curvature over 32 units is lost, a few units at most (16 is under 4% of
  // a tank's 439-unit height).
  let exact = true, worst = 0;
  ev.arenas.forEach((f, i) => {
    const g = back.arenas[i].terrain;
    for (let x = 0; x < f.terrain.length; x++) {
      if (x % 32 === 0 && g[x] !== f.terrain[x]) exact = false;
      worst = Math.max(worst, Math.abs(g[x] - f.terrain[x]));
    }
  });
  ok(exact, 'the restored ground matches at every 32nd unit');
  ok(worst <= 16, `and is within 16 units between (${worst})`);
  // Past what coarsening saves (5.10 names only the coarsening): the ground
  // is left out, then the players who did least, and that is reported, so a
  // refresh is never refused by the database and the lease always holds.
  while (size(32) <= 65536 && n < 300) seat();
  ok(size(32) > 65536, `with ${n} players even 32 units is over 64 KB (${size(32)})`);
  const s2 = ev.snapshot(at, { owner: BOOT_A, onTrim: (info) => trims.push(info) });
  ok(EV.jsonbSize(s2) <= 65536, `still 64 KB at most (${EV.jsonbSize(s2)})`);
  eq(trims.length, 1, 'the trimming is told once');
  ok(s2.arenas.every((a) => a.terrain.length === 0), 'the ground is the first thing left out');
});

t.case('resume 60 s after the takeover, clock frozen meanwhile, window pushed back', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W), B = await rproc(W, { boot: BOOT_B });
  await W.run(10 * SEC);
  const X = await holder(W, D.id, [A, B]);
  const Y = X === A ? B : A;
  ok(!!X, 'one of the two holds the event');
  if (!X) return;
  const a = X.player(1);
  X.join(a);
  await W.run(4 * SEC);
  X.send(a, { ...POKE, f: sideOf(a) });
  await W.run(26 * SEC);
  W.kill(X);
  const snap = (await rowOf(W, D.id)).snapshot;
  const snapAt = (await rowOf(W, D.id)).snapshot_at;
  await W.run(26 * SEC);
  const T2 = takenAt(Y);
  eq((await rowOf(W, D.id)).owner_boot, Y.boot, 'the other process took the lease');
  ok(T2 !== null && T2 - snapAt > 20 * SEC && T2 - snapAt <= 25 * SEC + SEC, `once the lease was 20 s stale (${T2 - snapAt} ms after the last refresh)`);
  eq(Y.wb.health().state, 'recovering', 'and is recovering');
  const ya = Y.sock(ID(1), named(1));
  ok(lastOf(ya, 'state').live && lastOf(ya, 'state').live.lv === 1, 'a reconnecting player is told the boss is live');
  Y.send(ya, { op: 'resume' });
  const r = lastOf(ya, 'resumeIn');
  eq(r && r.ms, T2 + 60 * SEC - W.clock.now(), 'a resume is answered resumeIn, the time to the resume');
  Y.join(ya);
  eq(lastOf(ya, 'resumeIn').ms, T2 + 60 * SEC - W.clock.now(), 'and so is a join');
  await W.run(T2 + 60 * SEC - BEAT - W.clock.now());
  ok(!ya.got.some((f) => ['snap', 'tick', 'shot', 'atk'].includes(f.op)), 'nothing of the fight runs while it is down');
  await W.run(2 * BEAT);
  const s = lastOf(ya, 'snap');
  ok(!!s, 'the fight resumes 60 s after the takeover, and the player is put back');
  if (!s) return;
  const R = T2 + 60 * SEC;
  eq(s.clock.endsAt, R + leftAt(snap.arenas[0], snap.at), 'the clock did not run while the fight was down');
  eq(s.clock.pausedMs, snap.arenas[0].pausedMs + (R - snap.at), 'pausedMs grew by the time it was down');
  eq(Y.wb.health().state, 'live', 'live again');
  await W.run(6 * SEC);
  const next = (await rowOf(W, D.id)).snapshot;
  eq(next && next.windowEndsAt, snap.windowEndsAt + (R - snap.at), 'the window for new arenas is pushed back by the pause too');
});

t.case('SIGTERM path: shutdown releases the lease and the other process takes over at once', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W), B = await rproc(W, { boot: BOOT_B });
  await W.run(10 * SEC);
  const X = await holder(W, D.id, [A, B]);
  const Y = X === A ? B : A;
  if (!ok(!!X, 'one of the two holds the event')) return;
  const a = X.player(1);
  X.join(a);
  await W.run(7 * SEC);
  const n = X.calls.length;
  const down = W.clock.now();
  await X.wb.shutdown();
  const mine = X.calls.slice(n);
  eq(mine.map((c) => c.method), ['PATCH'], 'shutdown makes one request');
  const body = mine[0] && mine[0].body;
  ok(!!body && body.owner_boot === null && body.snapshot && body.snapshot.owner === X.boot && body.snapshot.at === down && 'snapshot_at' in body,
    'releasing the lease and writing the final snapshot in it');
  eq(W.live(X).length, 0, 'every timer of the process is stopped');
  eq((await rowOf(W, D.id)).owner_boot, null, 'the lease is free');
  W.kill(X);
  await W.run(5 * SEC + SEC);
  eq((await rowOf(W, D.id)).owner_boot, Y.boot, 'the other process took it over at its next poll');
  const T2 = takenAt(Y);
  ok(T2 !== null && T2 - down <= 5 * SEC, `within 5 s, not after the 20 s a stale lease waits (${T2 - down} ms)`);
  eq(X.calls.length, n + 1, 'the process that shut down made no request after it');
  const ya = Y.sock(ID(1), named(1));
  Y.send(ya, { op: 'resume' });
  eq(lastOf(ya, 'resumeIn') && lastOf(ya, 'resumeIn').ms, T2 + 60 * SEC - W.clock.now(), 'the player waits out the minute');
  await W.run(T2 + 60 * SEC - W.clock.now() + BEAT);
  const s = lastOf(ya, 'snap');
  ok(!!s && s.clock.endsAt === T2 + 60 * SEC + leftAt(body.snapshot.arenas[0], down), 'and is put back, with the time it had left at the release');
});

t.case('overlapping processes: the non-owner answers join with resumeIn and polls', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W), B = await rproc(W, { boot: BOOT_B });
  await W.run(10 * SEC);
  const X = await holder(W, D.id, [A, B]);
  const Y = X === A ? B : A;
  if (!ok(!!X, 'one of the two holds the event')) return;
  const xa = X.player(1);
  X.join(xa);
  await W.run(12 * SEC);                        // past the holder's next snapshot and this one's next read
  const y = Y.player(2);
  const st = lastOf(y, 'state');
  ok(st && st.live && st.live.lv === 1 && st.live.boss === 'cratermaw' && st.live.players === 1, 'the non-owner tells its sockets the boss is live, from the holder\'s snapshot');
  Y.join(y);
  eq(lastOf(y, 'resumeIn'), { type: 'wb', op: 'resumeIn', ms: 30000 }, 'a join is answered resumeIn 30 s while the other process holds the lease');
  Y.send(y, { op: 'resume' });
  eq(ofOp(y, 'resumeIn').length, 2, 'and so is a resume');
  eq(lastOf(y, 'resumeIn').ms, 30000, 'with the same 30 s');
  Y.send(y, { ...POKE, f: 1 });
  eq(lastOf(y, 'busy'), { type: 'wb', op: 'busy', why: 'recovering' }, 'a fire is answered busy recovering');
  eq(ofOp(y, 'snap').length, 0, 'it seats nobody');
  const reads = () => Y.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/world_boss_events?day=')).length;
  const r0 = reads();
  await W.run(20 * SEC);
  ok(reads() - r0 >= 4 && reads() - r0 <= 5, `it reads the lease every 5 s (${reads() - r0} reads in 20 s)`);
  eq((await rowOf(W, D.id)).owner_boot, X.boot, 'and leaves it with its holder');
  eq(Y.wb.health().state, 'live', 'its /health says live');
  Y.send(y, { op: 'ping', c: 9 });
  eq(lastOf(y, 'pong'), { type: 'wb', op: 'pong', c: 9, now: W.clock.now() }, 'a ping is answered pong {c, now}');
});

t.case('a lost lease stops the fight and closes its fighters with 1012', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const p = await rproc(W);
  await W.run(10 * SEC);
  const a = p.player(1), b = p.player(2), watch = p.player(3), roomer = p.player(5), gone = p.player(6);
  for (const ws of [a, b, roomer, gone]) p.join(ws);
  await W.run(3 * SEC);
  // A socket that goes to a room leaves its arena (5.2); one that closes
  // keeps its seat for a resume, from another socket.
  p.wb.leaveFor(roomer, 'room');
  eq(lastOf(roomer, 'left') && lastOf(roomer, 'left').why, 'leave', 'a socket that goes to a room leaves its seat');
  p.wb.onClose(gone);
  ok(!p.wb.inFight(roomer) && !p.wb.inFight(gone), 'neither is in the fight any more');
  // Another process takes the lease (a stale view of it, a clock skew):
  // owner_boot is no longer this process's.
  const r = await W.fake.rest('PATCH', `/world_boss_events?id=eq.${D.id}`, { owner_boot: BOOT_C, snapshot_at: new Date(W.clock.now()).toISOString() });
  ok(r.ok, 'the lease moved to another process');
  const ticks = a.got.length;
  await W.run(5 * SEC + SEC);
  eq([a.closed, b.closed], [[1012, 'server restarting'], [1012, 'server restarting']], 'every fighter\'s socket is closed with the restart code, so they reconnect to the holder');
  eq([watch.closed, roomer.closed], [null, null], 'a socket with no seat is not');
  const n = watch.got.length;
  await W.run(2 * SEC);
  ok(!watch.got.slice(n).some((f) => f.op === 'tick'), 'no fight frame is sent any more');
  ok(a.got.length > ticks, 'the fighters had been in the fight until then');
  const c = p.player(4);
  p.join(c);
  eq(lastOf(c, 'resumeIn'), { type: 'wb', op: 'resumeIn', ms: 30000 }, 'a join is now answered resumeIn: another process holds the event');
  const g2 = p.sock(ID(6), named(6));
  p.send(g2, { op: 'resume' });
  eq(lastOf(g2, 'resumeIn') && lastOf(g2, 'resumeIn').ms, 30000, 'and so is a resume');
  eq(p.wb.inFight(c), false, 'nobody is in a fight here');
  ok(W.reports.some((x) => x[0] === 'worldBossLease'), 'the lost lease is reported');

  // Its refreshes failing (the database refusing them) does not hide a lost
  // lease: the row is read, and the fight stops all the same.
  const W2 = rworld();
  const D2 = await seedDays(W2, { spawnIn: 10 * SEC });
  const q = await rproc(W2);
  await W2.run(10 * SEC);
  const z = q.player(1);
  q.join(z);
  await W2.run(3 * SEC);
  q.fail = (method, path, body) => method === 'PATCH' && body && 'snapshot' in body;
  await W2.fake.rest('PATCH', `/world_boss_events?id=eq.${D2.id}`, { owner_boot: BOOT_C, snapshot_at: new Date(W2.clock.now()).toISOString() });
  await W2.run(5 * SEC + SEC);
  eq(z.closed, [1012, 'server restarting'], 'a failed refresh reads the row, finds the lease gone and stops the fight');

  // Refreshes the database keeps refusing while the lease is still this
  // process's (a database that is struggling, or a CHECK that refuses the
  // snapshot): the fight goes on, a refused refresh is tried again on the
  // 5 s, not on every 45 ms beat, and the row is read at most once in 5 s
  // after them. A phase change is still written at once, and its own
  // refused refresh adds no read.
  const gaps = (ats) => ats.slice(1).map((a, i) => a - ats[i]);
  const least = (gs) => (gs.length ? Math.min(...gs) : 'no');
  const leaseReads = (calls, day) => calls.filter((c) => c.method === 'GET' && c.path === `/world_boss_events?day=in.(${day})&select=*&order=day.asc`);
  const W3 = rworld();
  const D3 = await seedDays(W3, { spawnIn: 10 * SEC });
  const s = await rproc(W3, { tuning: TUNING_60 });
  await W3.run(10 * SEC);
  const v = s.player(1);
  s.join(v);
  await W3.run(4 * SEC);
  s.fail = (method, path, body) => method === 'PATCH' && body && 'snapshot' in body;
  const from3 = s.calls.length, ticks3 = ofOp(v, 'tick').length;
  await W3.run(12 * SEC);
  s.send(v, CROWN_L);
  await W3.run(23 * SEC);
  const win3 = s.calls.slice(from3);
  const tries3 = win3.filter((c) => c.method === 'PATCH' && c.body && 'snapshot' in c.body).map((c) => c.at);
  const reads3 = leaseReads(win3, D3.day).map((c) => c.at);
  const ph3 = ofOp(v, 'phase')[0];
  const atPh3 = ph3 ? tries3.findIndex((at) => at >= ph3.at && at - ph3.at <= BEAT) : -1;
  ok(atPh3 > 0 && tries3[atPh3] - tries3[atPh3 - 1] < 5000, `the phase change is still written at once, within 5 s of the refresh before it (${atPh3 > 0 ? tries3[atPh3] - tries3[atPh3 - 1] : 'none'} ms)`);
  const g3 = gaps(tries3).filter((g, i) => i !== atPh3 - 1);
  ok(tries3.length >= 7 && g3.every((g) => g >= 5000), `a refused refresh is tried again on the 5 s, not on every beat (${tries3.length} in 35 s, the phase change's aside at least ${least(g3)} ms apart)`);
  ok(reads3.length >= 6 && gaps(reads3).every((g) => g >= 5000), `the row is read at most once in 5 s after them (${reads3.length} reads, at least ${least(gaps(reads3))} ms apart)`);
  eq(reads3.length, tries3.length - 1, 'once for each refused refresh but the phase change\'s own');
  eq([v.closed, s.wb.health().state], [null, 'live'], 'the lease still this process\'s, the fight goes on');
  ok(ofOp(v, 'tick').length > ticks3, 'its ticks still sent');

  // A snapshot that cannot be built (a player's name whose measure throws
  // stands in here for any fault in building one) writes nothing, so the
  // lease goes stale all the same: it is tried again on the 5 s, not on
  // every beat, the row is read after each try, and a lease another process
  // has taken meanwhile stops the fight.
  const W4 = rworld();
  const D4 = await seedDays(W4, { spawnIn: 10 * SEC });
  const u = await rproc(W4);
  await W4.run(10 * SEC);
  const k = u.player(1);
  let fault = false;
  const built = [];
  u.names.set(k, {
    toJSON: () => named(1),
    get n() {
      if (!fault) return named(1);
      built.push(W4.clock.now());
      throw new Error('a fault in building the snapshot');
    },
  });
  u.join(k);
  await W4.run(4 * SEC);
  fault = true;
  const from4 = u.calls.length;
  await W4.run(30 * SEC);
  const win4 = u.calls.slice(from4);
  const reads4 = leaseReads(win4, D4.day).map((c) => c.at);
  eq(win4.filter((c) => c.method === 'PATCH' && c.body && 'snapshot' in c.body).length, 0, 'a snapshot that cannot be built writes nothing');
  ok(built.length >= 5 && gaps(built).every((g) => g >= 5000), `it is tried again on the 5 s, not on every beat (${built.length} in 30 s, at least ${least(gaps(built))} ms apart)`);
  ok(reads4.length >= 5 && gaps(reads4).every((g) => g >= 5000), `the row is read after it, at most once in 5 s (${reads4.length} reads, at least ${least(gaps(reads4))} ms apart)`);
  eq(k.closed, null, 'the lease still this process\'s, the fight goes on');
  ok(W4.reports.some((x) => x[0] === 'worldBossSnapshot'), 'the failure is reported');
  await W4.fake.rest('PATCH', `/world_boss_events?id=eq.${D4.id}`, { owner_boot: BOOT_C, snapshot_at: new Date(W4.clock.now()).toISOString() });
  await W4.run(5 * SEC + SEC);
  eq(k.closed, [1012, 'server restarting'], 'a lease another process has taken meanwhile stops the fight');
});

// ---- S28 (final review S-3, S-4) ---------------------------------------------------
t.case('a live row past its window is cancelled at boot, never resumed, and today\'s spawn opens (S-3)', async () => {
  const W = rworld();
  for (const n of [1, 2, 3]) user(W, n);
  const t0 = W.clock.now();
  const at = (ms) => new Date(ms).toISOString();
  const yday = brisbaneDay(t0 - 24 * H);
  // Yesterday's event, live when its server went away 20 hours ago (so the
  // 24-hour sweep has not emptied it yet): two players in its arena 2, and
  // arena 1 already ended, its results still pending.
  const made = await W.fake.rest('POST', '/world_boss_events?select=*', {
    day: yday, spawn_at: at(t0 - 20 * H - 6 * MIN), level: 1, state: 'live', started_at: at(t0 - 20 * H - 6 * MIN),
    owner_boot: BOOT_C, snapshot_at: at(t0 - 20 * H),
    snapshot: { v: 1, at: t0 - 20 * H, arenas: [{ idx: 1, seats: [], left: [] }, { idx: 2, seats: [{ id: ID(1), name: 'Tank 01' }], left: [{ id: ID(2), name: 'Tank 02' }] }] },
  }, 'return=representation');
  if (!ok(made.ok, 'seeded yesterday\'s live row')) return;
  const Y = made.data[0];
  await W.fake.rest('PATCH', `/world_boss_events?id=eq.${Y.id}`, {
    pending: { v: 1, results: [result(Y.id, 1, ID(3), { level: 1 })], joiners: [ID(3)], cancelled: false, held: [] }, pending_at: at(t0 - 20 * H - MIN),
  });
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const p = await rproc(W);
  const k = p.calls.findIndex((c) => sweepStep(c) >= 0);
  ok(k > 0 && p.calls.slice(0, k).every((c) => c.method === 'GET' && /[?&]limit=0/.test(c.path)), 'the probe first');
  eq(p.calls.slice(k, k + 3).map(sweepStep), [0, 1, 2], 'then the retention sweep, all of it before the schedule\'s or the poll\'s first request');
  ok(!['recovering', 'live'].includes(p.wb.health().state), `the process boots with yesterday's fight not recovered (${p.wb.health().state}: its writes)`);
  const ws = p.player(4);
  p.join(ws);
  ok(!ws.got.some((f) => f.op === 'resumeIn' || f.op === 'snap'), 'a join before today\'s spawn is not told to wait for yesterday\'s fight');
  await W.run(SEC);
  const y = await rowOf(W, Y.id);
  eq([y.state, y.snapshot, y.pending], ['cancelled', null, null], 'yesterday\'s row is cancelled, as a developer\'s end leaves one (5.11), and holds no player data');
  ok(W.reports.some((r) => r[0] === 'worldBossStale' && r[1].includes(`event ${Y.id}`)), 'and that is reported');
  eq(p.wb.health().state, 'scheduled', 'its writes done, the process waits for today\'s spawn');
  eq(rowsOf(W, (r) => r.event_id === Y.id).map(holderOf), [ID(3)], 'the arena that had ended keeps its results; the one still fighting gives none');
  const rec = (n) => W.fake.tables.world_boss_records.find((r) => r.user_id === UUID(n)) || null;
  eq([1, 2, 3].map((n) => rec(n) && [Number(rec(n).last_event_id), rec(n).last_day, rec(n).joined]), [1, 2, 3].map(() => [Y.id, yday, 1]),
    'every joiner\'s day is folded once (Q12): the seated, the one who left and the one whose arena ended');
  await W.run(10 * SEC);
  const d = await rowOf(W, D.id);
  eq([d.state, d.owner_boot, d.started_at], ['live', p.boot, D.spawnAt], 'today\'s spawn opens on time');
  p.join(ws);
  const s = lastOf(ws, 'snap');
  eq(s && s.ev, D.id, 'and a join is seated in today\'s event');
});

t.case('a spawn that falls in another event\'s recovery waits for it, opens once, and the freeze ends (S-3)', async () => {
  // 23:50 in Brisbane: the day's boss spawns at 23:50:10, and the next day's
  // (a developer's move: the 8-hour gap is only a warning) 10 minutes later.
  const t0 = Date.parse('2026-11-02T13:50:00Z');
  const W = rworld({ t0 });
  const D = await seedDays(W, { spawnIn: 10 * SEC, level: 1, tomorrowIn: 10 * SEC + 10 * MIN });
  const N = W.fake.tables.world_boss_events.find((r) => r.day === brisbaneDay(D.nextAt));
  if (!ok(!!N && N.id !== D.id, 'the next day\'s row is there')) return;
  const A = await rproc(W);
  await W.run(10 * SEC);
  eq((await rowOf(W, D.id)).owner_boot, A.boot, 'the first event is live, run by A');
  // The restart, 30 s before the next spawn: A goes (SIGTERM) and B comes up,
  // takes the first event over and waits out its minute.
  await W.run(D.nextAt - 30 * SEC - W.clock.now());
  await A.wb.shutdown();
  W.kill(A);
  const B = await rproc(W, { boot: BOOT_B });
  eq(B.wb.health().state, 'recovering', 'B recovers the first event');
  await W.run(31 * SEC);
  eq((await rowOf(W, N.id)).state, 'scheduled', 'the next spawn passes while B is recovering, and waits: no second event beside it');
  // The first resumes 60 s after the takeover with the 33 s it had left, and
  // ends (its escape, 3 s); the next one opens then.
  await W.run(69 * SEC);
  const first = await rowOf(W, D.id);
  ok(['finishing', 'ended'].includes(first.state), `the first event is over (${first.state})`);
  const n = await rowOf(W, N.id);
  eq([n.state, n.owner_boot], ['live', B.boot], 'the next event opens once the first is over');
  ok(n.started_at > D.nextAt && n.started_at - first.ended_at <= 2 * SEC, `the moment the first ended, with its full clock (${n.started_at - D.nextAt} ms after its spawn time)`);
  eq(B.calls.filter((c) => c.method === 'PATCH' && c.path.startsWith(`/world_boss_events?id=eq.${N.id}&state=eq.scheduled`) && c.body && c.body.state === 'live').length, 1, 'it is made live once');
  const ws = B.player(1);
  B.join(ws);
  eq(lastOf(ws, 'snap') && lastOf(ws, 'snap').ev, N.id, 'a join is seated in it');
  B.send(ws, { op: 'leave' });
  eq(B.wb.health().freeze, true, 'the freeze holds while it is live');
  await W.run(10 * MIN + 20 * SEC);
  eq((await rowOf(W, N.id)).state, 'ended', 'it runs its fight and ends');
  await W.run(31 * SEC);
  eq(B.wb.health().freeze, false, '/health\'s freeze ends with it');
});

// The per-socket budgets (S28; final review S-4): join and resume share one
// (a burst of 3, then one every 2 s), record and carry have one each (a burst
// of 5, then one every 2 s). sixty(ws, msg) sends 60 frames in a second.
async function sixty(W, p, ws, msg) {
  for (let i = 0; i < 60; i++) {
    p.send(ws, msg);
    await W.run(16);
  }
}
const dbOf = (p, from) => p.calls.slice(from).filter((c) => /^\/world_boss_(records|results)\b/.test(c.path));
t.case('per-socket budgets: sixty join, resume, record and carry frames a second cost no more than the budget (S-4)', async () => {
  const W = rworld();
  for (const n of [1, 2, 3]) user(W, n);
  await seedDays(W, { spawnIn: 10 * SEC });
  const p = await rproc(W);
  await W.run(10 * SEC);
  eq(p.wb.health().state, 'live', 'the event is live');
  const limited = (ws) => ofOp(ws, 'busy').filter((f) => f.why === 'limit').length;

  // join, then resume: one budget.
  const a = p.player(1);
  await sixty(W, p, a, JOIN);
  eq([ofOp(a, 'snap').length, limited(a)], [3, 57], 'sixty joins in a second: three snaps (the burst), and 57 answered busy limit');
  await W.run(10 * SEC);
  a.got.length = 0;
  await sixty(W, p, a, { op: 'resume' });
  eq([ofOp(a, 'snap').length, limited(a)], [3, 57], 'sixty resumes, after the budget refilled: three snaps, 57 busy limit');
  a.got.length = 0;
  await W.run(2 * SEC);
  p.join(a);
  eq(ofOp(a, 'snap').length, 1, 'and 2 s later one more');

  // record: one alone first, to count what one costs.
  const b = p.player(2);
  let from = p.calls.length;
  p.send(b, { op: 'record' });
  await W.run(SEC);
  const one = dbOf(p, from).length;
  ok(one >= 1 && lastOf(b, 'record').rec !== null, `one record frame: ${one} database requests and the record`);
  await W.run(20 * SEC);
  b.got.length = 0;
  from = p.calls.length;
  await sixty(W, p, b, { op: 'record' });
  await W.run(SEC);
  const recs = ofOp(b, 'record');
  eq([recs.length, recs.filter((f) => f.rec !== null).length], [60, 5], 'sixty record frames: every one answered, five with the record (the burst), the rest rec null');
  eq(dbOf(p, from).length, 5 * one, `and 5 x ${one} database requests, not 60 x ${one}`);

  // carry: a guest account's socket, with World Boss data to carry.
  await putRecord(W, ID(3), { joined: 1 });
  const g = p.player(3);
  g.isGuest = true;
  g.userId = UUID(3);
  from = p.calls.length;
  await sixty(W, p, g, { op: 'carry' });
  await W.run(SEC);
  const keys = ofOp(g, 'carry');
  eq([keys.length, keys.filter((f) => typeof f.key === 'string').length], [60, 5], 'sixty carry frames: every one answered, five with a key, the rest key null');
  const carries = dbOf(p, from).filter((c) => c.method === 'POST' && c.body && 'carry_hash' in c.body);
  eq(carries.length, 5, 'and five carry writes');
});

t.case('per-socket budgets: a normal client is never refused (S-4)', async () => {
  const W = rworld();
  for (const n of [1, 2]) user(W, n);
  await seedDays(W, { spawnIn: 10 * SEC });
  const p = await rproc(W);
  await W.run(10 * SEC);
  const all = [];
  // A first join from a socket with no name yet: noid, the name claimed, the
  // join again (app.js wbJoinSend, twice).
  const ws = p.sock(null, null);
  all.push(ws);
  p.join(ws);
  eq(lastOf(ws, 'noid') && lastOf(ws, 'noid').op, 'noid', 'a socket with no name is answered noid');
  p.who.set(ws, ID(1));
  p.names.set(ws, named(1));
  p.join(ws);
  ok(!!lastOf(ws, 'snap'), 'and after the claim its join is seated');
  // The Service record opened, then the data export, a second apart.
  p.send(ws, { op: 'record' });
  await W.run(SEC);
  p.send(ws, { op: 'record' });
  await W.run(SEC);
  // Leaving and joining again, every 2 s for a minute (the load test's
  // clients join once and again 3 s after their arena ends: far slower).
  let seated = 0;
  for (let i = 0; i < 30; i++) {
    p.send(ws, { op: 'leave' });
    const k = ws.got.length;
    p.join(ws);
    if (ws.got.slice(k).some((f) => f.op === 'snap')) seated++;
    await W.run(2 * SEC);
  }
  eq(seated, 30, 'a leave and a join again every 2 s for a minute: seated every time');
  // A reconnect: the new socket resumes (app.js, once a socket), and opens
  // the Service record.
  const again = p.player(1);
  all.push(again);
  p.send(again, { op: 'resume' });
  ok(!!lastOf(again, 'snap'), 'a reconnected socket\'s resume is put back');
  p.send(again, { op: 'record' });
  await W.run(SEC);
  // A guest signing out asks for its carry key, once.
  await putRecord(W, ID(2), { joined: 1 });
  const g = p.player(2);
  g.isGuest = true;
  g.userId = UUID(2);
  all.push(g);
  p.send(g, { op: 'carry' });
  await W.run(SEC);
  ok(typeof (lastOf(g, 'carry') || {}).key === 'string', 'a guest\'s carry gets its key');
  eq(all.map((s) => ofOp(s, 'busy').filter((f) => f.why === 'limit').length).reduce((x, y) => x + y, 0), 0, 'no frame of a normal client is answered busy limit');
  eq([...ofOp(ws, 'record'), ...ofOp(again, 'record')].map((f) => f.rec !== null), [true, true, true], 'and every record frame gets the record');
});

t.case('score card names a player who left before the restart', async () => {
  const W = rworld();
  const D = await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W);
  await W.run(10 * SEC);
  const x = A.player(1), y = A.player(2);
  A.join(x);
  A.join(y);
  await W.run(4 * SEC);
  A.send(x, { ...POKE, f: sideOf(x) });
  await W.run(SEC);
  A.send(x, { op: 'leave' });
  await W.run(6 * SEC);
  W.kill(A);
  const snap = (await rowOf(W, D.id)).snapshot;
  eq(snap && snap.arenas[0].left.map((l) => [l.id, l.name, l.totals.shots]), [[ID(1), named(1), 1]], 'the snapshot keeps who left, the name they were shown under and their numbers');
  const B = await rproc(W, { boot: BOOT_B });
  await W.run(30 * SEC);
  const R = takenAt(B) + 60 * SEC;
  await W.run(R - W.clock.now() + SEC);
  const yb = B.sock(ID(2), named(2));
  B.send(yb, { op: 'resume' });
  ok(!!lastOf(yb, 'snap'), 'the player who stayed is back in the fight');
  ok(B.wb.inFight(yb), 'and in it');
  // The one who left joins again: their numbers carry on (2.18), and since
  // the snapshot keeps no specials for them, they bring their rack's.
  const xb = B.sock(ID(1), named(1));
  B.join(xb);
  const sx = lastOf(xb, 'snap');
  ok(!!sx && sx.arena === 1, 'the player who left before the restart joins the arena again');
  eq(sx && sx.me.ammo, { mortar: 2, cluster: 2, napalm: 2 }, 'with their rack\'s specials');
  await runBusy(W, B, [yb, xb], 11 * MIN);
  const end = lastOf(yb, 'end');
  ok(!!end, 'the arena ended');
  if (!end) return;
  eq(end.card.rows.map((row) => row[1]).sort(), [named(1), named(2)], 'the card names both, the one who left before the restart too');
  // Report and Block from the card (5.9): each handle names its player for
  // 30 minutes after the end, the one who left before the restart too.
  const asked = end.card.rows.map((row) => B.wb.resolveWbHandle(yb, { ev: D.id, arena: 1, h: row[0] })).sort((p, q) => (p && q && p.id < q.id ? -1 : 1));
  eq(asked, [UUID(1), UUID(2)].map((u, i) => ({ id: u, shown: named(i + 1), fight: `wb ${D.id}/1` })), 'every handle on the card resolves to its account and the name shown');
  eq(B.wb.resolveWbHandle(yb, { ev: D.id + 1, arena: 1, h: end.card.rows[0][0] }), null, 'not for another event');
  await W.run(31 * MIN);
  eq(B.wb.resolveWbHandle(yb, { ev: D.id, arena: 1, h: end.card.rows[0][0] }), null, 'and not 30 minutes after the end');
  const res = W.fake.tables.world_boss_results.filter((row) => row.event_id === D.id);
  eq(res.map((row) => [row.user_id, row.shots]).sort(), [[UUID(1), 1], [UUID(2), 0]], 'and both have their results row, with their numbers');
});

// ---- Part 3: the guest move (task S19) ----------------------------------------------

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// Every request a move started, answered: the fake answers in the turn after a
// request, so a few turns see a move of any length through.
async function drain() { for (let i = 0; i < 20; i++) await settle(); }

// The name desk server.js runs (server/reservations.js over server/store.js),
// on the world's database, its guest-move hook the runtime's as S23 wires it
// (onDeviceAccount: (devId, userId) => worldBoss.onDeviceAccount(devId,
// userId)). Each hook's promise is kept so a case can wait for the move it
// started (the desk itself never waits for one). checkName stands in for the
// guidelines, which reserve.mjs holds the desk to, and no chosen callsign
// stands in the way of a name.
async function nameDesk(W, A) {
  const sbAdmin = async (method, path, body, prefer) => {
    const r = await W.fake.rest(method, path, body, prefer);
    if (!r.ok) throw new Error(`sb ${method} ${r.status}`);
    return r.data;
  };
  const d = { hooks: [], errors: [] };
  d.res = createReservations({
    store: createStore({ sbAdmin }), chosenState: () => 'free', now: W.clock.now, schedule: () => () => {},
    checkName: (raw) => {
      const n = String(raw || '').trim();
      return n.length >= 3 && n.length <= 16 ? { ok: true, name: n, key: n.toLowerCase() } : { ok: false, error: 'length' };
    },
    onDeviceAccount: (devId, userId) => {
      const p = A.wb.onDeviceAccount(devId, userId);
      d.hooks.push([devId, userId, p]);
      return p;
    },
    onError: (e) => d.errors.push(String((e && e.message) || e)),
  });
  await d.res.refresh();
  d.moved = async () => { await Promise.all(d.hooks.map((h) => h[2])); await drain(); };
  d.calls = () => d.hooks.map(([devId, userId]) => [devId, userId]);
  return d;
}

// A past day's ended event, for results rows to point at.
async function pastEvent(W, day, level = 2) {
  const r = await W.fake.rest('POST', '/world_boss_events?select=id', { day, spawn_at: `${day}T02:00:00Z`, level, state: 'ended' }, 'return=representation');
  if (!r.ok) throw new Error(`seeding an event failed: ${r.status} ${r.code}`);
  return r.data[0].id;
}
async function putResults(W, rows) {
  const r = await W.fake.rest('POST', '/world_boss_results', rows, 'return=minimal');
  if (!r.ok) throw new Error(`seeding results failed: ${r.status} ${r.code}`);
}
// A record as a fold leaves one: newRecord() with o over it, kept against the
// identity's account or reservation. Answers the record as written.
const holderCols = (identity) => (identity.startsWith('u:') ? { user_id: identity.slice(2) } : { reservation_id: Number(identity.slice(2)) });
async function putRecord(W, identity, o) {
  const rec = { ...newRecord(), ...o };
  const r = await W.fake.rest('POST', '/world_boss_records', { ...rec, ...holderCols(identity) }, 'return=minimal');
  if (!r.ok) throw new Error(`seeding a record failed: ${r.status} ${r.code}`);
  return rec;
}
const recordAt = (W, identity) => {
  const h = holderCols(identity);
  return W.fake.tables.world_boss_records.find((r) => (h.user_id ? r.user_id === h.user_id : r.reservation_id === h.reservation_id)) || null;
};
// What a record says, as the record frame shows it, and the last event folded.
const shown = (rec) => (rec ? { ...recordView(rec), last_event_id: rec.last_event_id } : null);
// Every results row as [event, arena, holder, damage], in that order.
const ledger = (W) => rowsOf(W).map((r) => [r.event_id, r.arena, holderOf(r), r.damage])
  .sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0));
const wbTables = (W) => JSON.stringify([W.fake.tables.world_boss_results, W.fake.tables.world_boss_records]);
const NOTHING = { results: 0, summed: 0, record: null };
// A socket of an account, as server.js leaves one after its hello: its
// account and whether that account is a guest (anonymous).
function acctSock(p, n, name, isGuest) {
  const ws = p.sock(ID(n), name);
  ws.userId = UUID(n);
  ws.isGuest = isGuest;
  return ws;
}

t.case('guest move: the reservation moves', async () => {
  const W = rworld();
  const A = await rproc(W);
  const D = await nameDesk(W, A);
  const P = await proc(W);
  // A player with no account yet: their device's name, and the World Boss
  // rows kept against it (two fights, and the record they were folded into).
  const g = await D.res.claim({ name: 'Rust Vandal' });
  const R = g.row.id;
  const e1 = await pastEvent(W, '2026-10-01', 2);
  const e2 = await pastEvent(W, '2026-10-02', 3);
  await putResults(W, [result(e1, 1, `r:${R}`, { damage: 4000 }), result(e2, 2, `r:${R}`, { level: 3, damage: 900, credit: false })]);
  const before = await putRecord(W, `r:${R}`, {
    joined: 2, kills: 1, kills_l2: 1, best_damage: 4000, weak_hits: 4, volleys: 2, streak: 2, best_streak: 2,
    last_day: '2026-10-02', best_level: 2, achievements: { wb_first: '2026-10-01T02:05:00.000Z', wb_l2: '2026-10-01T02:15:00.000Z' }, last_event_id: e2,
  });
  const fresh = A.player(42);
  A.send(fresh, { op: 'record' });
  const nobody = A.sock(null, null);
  A.send(nobody, { op: 'record' });
  await drain();
  eq(lastOf(fresh, 'record'), { type: 'wb', op: 'record', rec: recordView(newRecord()) }, 'an account with no record yet is shown an empty one');
  eq(lastOf(nobody, 'record'), { type: 'wb', op: 'record', rec: null }, 'a socket with no identity is answered null');
  // Their first save makes them an account: the claim after it moves the
  // device's row to the account, and its World Boss rows go with it.
  const u = user(W, 41);
  const m = await D.res.claim({ userId: UUID(41), linked: false, secret: g.secret, name: 'Rust Vandal' });
  await D.moved();
  eq(D.calls(), [[R, UUID(41)]], 'the claim hands the runtime the device\'s row and the account, once');
  ok(m.ok && m.name === 'Rust Vandal' && m.row.user_id === UUID(41), 'the name moved to the account, as it always has');
  eq(ledger(W), [[e1, 1, u, 4000], [e2, 2, u, 900]], 'both results rows are the account\'s now, with their numbers');
  ok(rowsOf(W).every((r) => r.reservation_id === null), 'and none keeps the reservation');
  eq(W.fake.tables.world_boss_records.length, 1, 'one record');
  eq(shown(recordAt(W, u)), shown(before), 'the record is the account\'s now, every number as it was');
  eq(recordAt(W, `r:${R}`), null, 'nothing is left on the reservation');
  const ws = A.sock(u, 'Rust Vandal');
  A.send(ws, { op: 'record' });
  A.send(ws, { op: 'record' });
  await drain();
  eq(lastOf(ws, 'record'), { type: 'wb', op: 'record', rec: recordView(before) }, 'the record frame shows the moved record, its view and nothing else');
  eq(ofOp(ws, 'record').length, 1, 'a second record frame sent while the first is answered is answered by it');
  // A socket that becomes someone else while its record is read (a sign-out)
  // is not shown that record.
  A.send(ws, { op: 'record' });
  A.who.set(ws, null);
  await drain();
  eq(lastOf(ws, 'record').rec, null, 'a socket that is someone else by the answer is answered null');
  A.who.set(ws, u);
  // Twice: a second move finds nothing, directly or through the runtime.
  const was = wbTables(W);
  eq(await P.moveGuest(R, UUID(41)), NOTHING, 'a second move finds nothing to move');
  await A.wb.onDeviceAccount(R, UUID(41));
  eq(wbTables(W), was, 'and changes nothing, through the runtime too');
  // The device's secret came off its row with the move, so a later claim
  // from that device is the account's alone and calls no hook.
  await D.res.claim({ userId: UUID(41), linked: false, secret: g.secret, name: 'Rust Vandal' });
  await D.moved();
  eq(D.calls().length, 1, 'a later claim from the device calls no hook: its row is the account\'s');
  eq(W.reports.filter((x) => /worldBoss(Move|Record)/.test(x[0])), [], 'nothing was reported');
  // Under the kill switch (WORLD_BOSS=off) nothing runs but the retention
  // sweep (S28): the hook and a carry key move nothing, ask the database
  // nothing and report nothing.
  const off = await rproc(W, { boot: BOOT_C, env: { WORLD_BOSS: 'off' } });
  eq(off.calls.map(sweepStep), [0, 1, 2], 'while off, the boot\'s retention sweep is all it asks');
  off.calls.length = 0;
  const g2 = await D.res.claim({ name: 'Idle Pike' });
  await putResults(W, [result(e1, 2, `r:${g2.row.id}`, { damage: 10 })]);
  await off.wb.onDeviceAccount(g2.row.id, UUID(41));
  const os = acctSock(off, 41, 'Rust Vandal', false);
  os.wbCarry = 'k'.repeat(43);
  off.wb.onAuth(os);
  await drain();
  eq([off.calls.length, rowsOf(W, (r) => r.reservation_id === g2.row.id).length, W.reports.filter((x) => x[2] === BOOT_C)], [0, 1, []],
    'while off, a device\'s rows stay where they are, with no request and no report');
});

t.case('guest move: the account already has a reservation', async () => {
  const W = rworld();
  const A = await rproc(W);
  const D = await nameDesk(W, A);
  // An account with a name of its own, signing in on a new phone that has
  // played as a guest: the phone's reservation stays the phone's (the
  // account keeps its own name), and the phone's World Boss rows still move.
  const u = user(W, 43);
  const own = await D.res.claim({ userId: UUID(43), linked: true, name: 'Cobalt Ranger' });
  const g = await D.res.claim({ name: 'Dusty Lark' });
  const R = g.row.id;
  const e1 = await pastEvent(W, '2026-10-01', 2);
  const e2 = await pastEvent(W, '2026-10-02', 3);
  const e3 = await pastEvent(W, '2026-10-03', 2);
  await putResults(W, [result(e1, 1, u, { damage: 2000 }), result(e2, 1, `r:${R}`, { level: 3, damage: 3000 }), result(e3, 2, `r:${R}`, { damage: 500, credit: false })]);
  const mine = await putRecord(W, u, {
    joined: 1, kills: 1, kills_l2: 1, best_damage: 2000, weak_hits: 1, volleys: 0, streak: 1, best_streak: 1, last_day: '2026-10-01', best_level: 2,
    achievements: { wb_first: '2026-10-01T02:05:00.000Z', wb_credit: '2026-10-01T02:15:00.000Z' }, last_event_id: e1,
  });
  const theirs = await putRecord(W, `r:${R}`, {
    joined: 2, kills: 1, kills_l3: 1, best_damage: 3000, weak_hits: 6, volleys: 3, streak: 2, best_streak: 2, last_day: '2026-10-03', best_level: 3,
    achievements: { wb_first: '2026-10-02T02:05:00.000Z', wb_l3: '2026-10-02T02:15:00.000Z' }, last_event_id: e3,
  });
  const m = await D.res.claim({ userId: UUID(43), linked: true, secret: g.secret, name: 'Dusty Lark' });
  await D.moved();
  eq(D.calls(), [[R, UUID(43)]], 'the claim that finds the account\'s own row still hands the runtime the phone\'s row');
  ok(own.ok && m.ok && m.name === 'Cobalt Ranger', 'the account is answered with its own name');
  const dev = W.fake.tables.name_reservations.find((r) => r.id === R);
  ok(!!dev && dev.user_id === null && dev.secret_hash === hashSecret(g.secret) && dev.name === 'Dusty Lark', 'the phone\'s reservation stays as it is');
  eq(ledger(W), [[e1, 1, u, 2000], [e2, 1, u, 3000], [e3, 2, u, 500]], 'every results row is the account\'s');
  const rec = recordAt(W, u);
  eq(shown(rec), shown(mergeRecords(mine, theirs)), 'the phone\'s record is folded into the account\'s (7.4)');
  ok(!!rec && rec.joined === 3 && rec.kills === 2 && rec.best_damage === 3000 && rec.weak_hits === 7 && rec.streak === 2 && rec.best_streak === 2
    && rec.last_day === '2026-10-03' && rec.best_level === 3 && rec.last_event_id === e3,
    'counters summed, bests and badge the higher, the streak of the later day, last_event_id the larger');
  eq(rec && rec.achievements, { wb_first: '2026-10-01T02:05:00.000Z', wb_credit: '2026-10-01T02:15:00.000Z', wb_l3: '2026-10-02T02:15:00.000Z' }, 'achievements united, each at its earliest date');
  eq(recordAt(W, `r:${R}`), null, 'and the phone\'s record is deleted');
  // Twice: the phone's row is still the phone's, so its next claim calls the
  // hook again, and the move finds nothing.
  const was = wbTables(W);
  await D.res.claim({ userId: UUID(43), linked: true, secret: g.secret, name: 'Dusty Lark' });
  await D.moved();
  eq(D.calls().length, 2, 'the next claim from the phone calls the hook again');
  eq(wbTables(W), was, 'and finds nothing left to move');
  // A merged record that cannot be written puts the phone's record back, so
  // nothing is lost, and the next sign-in folds it in once.
  const u2 = user(W, 44);
  await D.res.claim({ userId: UUID(44), linked: true, name: 'Basalt Heron' });
  const g2 = await D.res.claim({ name: 'Ember Stoat' });
  const R2 = g2.row.id;
  const mine2 = await putRecord(W, u2, { joined: 4, best_damage: 100, last_day: '2026-10-01', last_event_id: e1 });
  const theirs2 = await putRecord(W, `r:${R2}`, { joined: 1, kills: 1, kills_l2: 1, best_damage: 800, last_day: '2026-10-03', best_level: 2, last_event_id: e3 });
  W.fake.failNext(503, null, { method: 'PATCH', path: /^\/world_boss_records\?id=eq\./ });
  await D.res.claim({ userId: UUID(44), linked: true, secret: g2.secret, name: 'Ember Stoat' });
  await D.moved();
  ok(W.reports.some((x) => x[0] === 'worldBossMove'), 'the failed move is reported');
  eq(shown(recordAt(W, `r:${R2}`)), shown(theirs2), 'the phone\'s record is back, as it was');
  eq(shown(recordAt(W, u2)), shown(mine2), 'and the account\'s is unchanged');
  await D.res.claim({ userId: UUID(44), linked: true, secret: g2.secret, name: 'Ember Stoat' });
  await D.moved();
  eq(shown(recordAt(W, u2)), shown(mergeRecords(mine2, theirs2)), 'the next sign-in folds it in');
  eq(recordAt(W, `r:${R2}`), null, 'once');
  ok(W.reports.every((x) => !String(x[1]).includes(UUID(44))), 'a report names no account');
});

t.case('guest move: linked account with a chosen callsign', async () => {
  const W = rworld();
  const A = await rproc(W);
  const D = await nameDesk(W, A);
  const P = await proc(W);
  // A linked account with a chosen callsign signs in on a device that has
  // played as a guest. Its claim answers the callsign and returns before it
  // ever looked at the device's row, so the hook is called ahead of that.
  const u = user(W, 45);
  const g = await D.res.claim({ name: 'Ashen Wolf' });
  const R = g.row.id;
  const e1 = await pastEvent(W, '2026-10-01', 1);
  const e2 = await pastEvent(W, '2026-10-02', 4);
  await putResults(W, [result(e1, 3, `r:${R}`, { level: 1, damage: 1200 }), result(e2, 1, `r:${R}`, { level: 4, damage: 60, credit: false })]);
  const before = await putRecord(W, `r:${R}`, { joined: 2, kills: 1, kills_l1: 1, best_damage: 1200, streak: 2, best_streak: 2, last_day: '2026-10-02', best_level: 1, achievements: { wb_first: '2026-10-01T02:05:00.000Z' }, last_event_id: e2 });
  const c = await D.res.claim({ userId: UUID(45), linked: true, chosen: 'Marguerite Vale', secret: g.secret, name: 'Ashen Wolf' });
  await D.moved();
  ok(c.ok && c.chosen === true && c.name === 'Marguerite Vale' && c.row === null, 'the claim is answered with the chosen callsign, as before');
  eq(D.calls(), [[R, UUID(45)]], 'and the hook was called before that early return');
  const dev = W.fake.tables.name_reservations.find((r) => r.id === R);
  ok(!!dev && dev.user_id === null && dev.secret_hash === hashSecret(g.secret), 'the device\'s reservation stays the device\'s');
  eq(ledger(W), [[e1, 3, u, 1200], [e2, 1, u, 60]], 'its results rows are the account\'s');
  eq(shown(recordAt(W, u)), shown(before), 'its record is the account\'s (the account had none)');
  eq(recordAt(W, `r:${R}`), null, 'nothing is left on the reservation');
  // Twice: the next claim calls the hook again, and finds nothing.
  const was = wbTables(W);
  await D.res.claim({ userId: UUID(45), linked: true, chosen: 'Marguerite Vale', secret: g.secret, name: 'Ashen Wolf' });
  await D.moved();
  eq(D.calls().length, 2, 'the next claim calls the hook again');
  eq(wbTables(W), was, 'and the move finds nothing');
  eq(await P.moveGuest(R, UUID(45)), NOTHING, 'nothing, directly too');
});

t.case('guest move: the carry key across a sign-out', async () => {
  const W = rworld();
  const A = await rproc(W);
  const P = await proc(W);
  const e1 = await pastEvent(W, '2026-10-01', 2);
  const e2 = await pastEvent(W, '2026-10-02', 2);
  const e3 = await pastEvent(W, '2026-10-03', 3);
  // A guest account (anonymous) with World Boss rows: two fights and its
  // record, and one fight still on the name reservation it holds (left
  // there by a hook that failed).
  const G = user(W, 46);
  const rG = await reservation(W, 46, UUID(46));
  await putResults(W, [result(e1, 1, G, { damage: 1500 }), result(e2, 1, G, { damage: 2500 }), result(e3, 1, `r:${rG}`, { level: 3, damage: 700, credit: false })]);
  const gRec = await putRecord(W, G, { joined: 2, kills: 2, kills_l2: 2, best_damage: 2500, streak: 2, best_streak: 2, last_day: '2026-10-02', best_level: 2, achievements: { wb_first: '2026-10-01T02:05:00.000Z' }, last_event_id: e2 });
  const rRec = await putRecord(W, `r:${rG}`, { joined: 1, best_damage: 700, streak: 3, best_streak: 3, last_day: '2026-10-03', last_event_id: e3 });
  // The existing linked account the player signs in to, with its own.
  const L = user(W, 47);
  await putResults(W, [result(e1, 2, L, { damage: 900 })]);
  const lRec = await putRecord(W, L, { joined: 1, kills: 1, kills_l2: 1, best_damage: 900, streak: 1, best_streak: 1, last_day: '2026-10-01', best_level: 2, achievements: { wb_first: '2026-09-30T02:05:00.000Z' }, last_event_id: e1 });
  // Just before signing out, the guest's page asks for a key.
  const gs = acctSock(A, 46, 'Guest Tank', true);
  A.send(gs, { op: 'carry' });
  await drain();
  const key = (lastOf(gs, 'carry') || {}).key;
  ok(typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key), 'a guest account with World Boss data gets a key: 43 characters of base64url');
  const kept = recordAt(W, G);
  ok(!!kept && kept.carry_hash === sha256(key) && Date.parse(kept.carry_until) === W.clock.now() + 10 * MIN, 'its record keeps the key\'s SHA-256, and now + 10 minutes');
  ok(!JSON.stringify(W.fake.tables).includes(key) && !JSON.stringify(A.calls).includes(key), 'and the key itself is never stored or sent to the database');
  eq(rowsOf(W, (r) => r.reservation_id === rG).length + (recordAt(W, `r:${rG}`) ? 1 : 0), 0, 'the fight left on the guest account\'s reservation was caught up onto the account first, so the key carries it too');
  // Signed out, and signed in to the linked account two minutes later: its
  // first verified hello carries the key.
  W.clock.advance(2 * MIN);
  const ls = acctSock(A, 47, 'Linked Tank', false);
  ls.wbCarry = key;
  A.wb.onAuth(ls);
  await drain();
  ok(ls.wbCarry == null, 'the key is read once');
  eq(ledger(W), [[e1, 1, L, 1500], [e1, 2, L, 900], [e2, 1, L, 2500], [e3, 1, L, 700]], 'every results row of the guest account is the linked account\'s');
  eq(shown(recordAt(W, L)), shown(mergeRecords(lRec, mergeRecords(gRec, rRec))), 'the guest\'s record is folded into the account\'s');
  ok(recordAt(W, L).carry_hash === null && recordAt(W, L).carry_until === null, 'the account\'s record holds no key');
  eq(recordAt(W, G), null, 'the guest account\'s record is gone, and its key with it');
  // Single use.
  const was = wbTables(W);
  eq(await P.takeCarry(key, UUID(47)), false, 'a second takeCarry is refused');
  eq(await P.takeCarry(key, UUID(48)), false, 'into any account');
  ls.wbCarry = key;
  A.wb.onAuth(ls);
  await drain();
  eq(wbTables(W), was, 'and moves nothing');
  // Ten minutes, to the millisecond.
  const g2 = user(W, 49), g3 = user(W, 50);
  const two = await putRecord(W, g2, { joined: 1, last_day: '2026-10-01', last_event_id: e1 });
  await putRecord(W, g3, { joined: 1, best_damage: 50, last_day: '2026-10-01', last_event_id: e1 });
  const s2 = acctSock(A, 49, 'Guest Two', true), s3 = acctSock(A, 50, 'Guest Three', true);
  A.send(s2, { op: 'carry' });
  A.send(s3, { op: 'carry' });
  await drain();
  const key2 = lastOf(s2, 'carry').key, key3 = lastOf(s3, 'carry').key;
  ok(typeof key2 === 'string' && typeof key3 === 'string' && key2 !== key3, 'every key is new');
  W.clock.advance(10 * MIN - 1);
  // Into a linked account with no record: the guest's record becomes its own,
  // and the key goes in the same write, so it can never move that record on.
  const L2 = user(W, 60);
  eq(await P.takeCarry(key3, UUID(60)), true, 'a key is good until its 10 minutes are up');
  const moved3 = recordAt(W, L2);
  ok(!!moved3 && moved3.best_damage === 50 && moved3.carry_hash === null && moved3.carry_until === null && !recordAt(W, g3),
    'into an account with no record, the guest\'s record becomes the account\'s, without its key');
  const L3 = user(W, 61);
  eq(await P.takeCarry(key3, UUID(61)), false, 'so the key cannot move it on to a third account');
  ok(!!recordAt(W, L2) && !recordAt(W, L3), 'which keeps it');
  W.clock.advance(1);
  eq(await P.takeCarry(key2, UUID(47)), false, 'and refused once they are');
  eq(shown(recordAt(W, g2)), shown(two), 'an expired key moves nothing');
  // The same account: linking a guest account keeps its id, so nothing moves.
  const g4 = user(W, 51);
  const four = await putRecord(W, g4, { joined: 3, last_day: '2026-10-02', last_event_id: e2 });
  const s4 = acctSock(A, 51, 'Guest Four', true);
  A.send(s4, { op: 'carry' });
  await drain();
  const key4 = lastOf(s4, 'carry').key;
  eq(await P.takeCarry(key4, UUID(51)), false, 'a key never moves an account into itself');
  eq(shown(recordAt(W, g4)), shown(four), 'its record stays');
  // A guest's hello is not where a key is read: only a linked account's is.
  const g5 = user(W, 52);
  const s5b = acctSock(A, 52, 'Guest Five', true);
  s5b.wbCarry = key4;
  A.wb.onAuth(s5b);
  await drain();
  ok(!!recordAt(W, g4) && recordAt(W, g4).carry_hash === sha256(key4) && !recordAt(W, g5) && s5b.wbCarry === key4,
    'another guest account\'s hello carrying the key leaves it unread, and moves nothing');
  // No key for a linked account, a guest with no World Boss data, or a
  // socket with no account; and a malformed key moves nothing.
  const lk = acctSock(A, 47, 'Linked Tank', false);
  const s5 = acctSock(A, 52, 'Guest Five', true);
  const none = A.sock(null, null);
  for (const ws of [lk, s5, none]) A.send(ws, { op: 'carry' });
  await drain();
  eq([lk, s5, none].map((ws) => lastOf(ws, 'carry')), [lk, s5, none].map(() => ({ type: 'wb', op: 'carry', key: null })), 'carry is answered key null for a linked account, a guest with no data and a socket with no account');
  eq(recordAt(W, g5), null, 'and makes no record');
  const before = wbTables(W);
  for (const bad of ['x'.repeat(80), 42, `${key4}=`]) {
    const b = acctSock(A, 47, 'Linked Tank', false);
    b.wbCarry = bad;
    A.wb.onAuth(b);
  }
  await drain();
  eq(wbTables(W), before, 'a malformed key moves nothing');
  // The page sends a key once, so a key the database could not take in is
  // tried again, 10 s later, three times in all; then the failure is
  // reported.
  const g6 = user(W, 63), g7 = user(W, 64), L4 = user(W, 65);
  await putRecord(W, g6, { joined: 1, best_damage: 66, last_day: '2026-10-01', last_event_id: e1 });
  await putRecord(W, g7, { joined: 1, best_damage: 77, last_day: '2026-10-01', last_event_id: e1 });
  const s6 = acctSock(A, 63, 'Guest Six', true), s7 = acctSock(A, 64, 'Guest Seven', true);
  A.send(s6, { op: 'carry' });
  A.send(s7, { op: 'carry' });
  await drain();
  const key6 = lastOf(s6, 'carry').key, key7 = lastOf(s7, 'carry').key;
  const into = (key) => { const s = acctSock(A, 65, 'Linked Four', false); s.wbCarry = key; A.wb.onAuth(s); };
  W.fake.failNext(503, null, { method: 'GET', path: /carry_hash=eq\./ });
  into(key6);
  await drain();
  ok(!!recordAt(W, g6) && !recordAt(W, L4), 'a key the database did not answer for has moved nothing yet');
  await W.run(10 * SEC);
  ok(!recordAt(W, g6) && !!recordAt(W, L4) && recordAt(W, L4).best_damage === 66, 'and is taken in 10 s later');
  const carryReports = () => W.reports.filter((x) => x[0] === 'worldBossCarry').length;
  const r0 = carryReports();
  for (let i = 0; i < 3; i++) W.fake.failNext(503, null, { method: 'GET', path: /carry_hash=eq\./ });
  into(key7);
  await drain();
  await W.run(10 * SEC);
  eq(carryReports(), r0, 'a second failure is not reported yet');
  await W.run(10 * SEC);
  ok(carryReports() === r0 + 1 && !!recordAt(W, g7), 'the third is, and the guest\'s record stays where it is');
  await W.run(30 * SEC);
  ok(!!recordAt(W, g7) && carryReports() === r0 + 1, 'and nothing is tried after the third');
});

t.case('catch-up folds rows left on a reservation the account now holds', async () => {
  const W = rworld();
  await seedDays(W, { spawnIn: 10 * SEC });
  const A = await rproc(W);
  const D = await nameDesk(W, A);
  const P = await proc(W);
  const u = user(W, 53);
  const g = await D.res.claim({ name: 'Tin Badger' });
  const R = g.row.id;
  const e1 = await pastEvent(W, '2026-10-01', 2);
  await putResults(W, [result(e1, 1, `r:${R}`, { damage: 1800 })]);
  const before = await putRecord(W, `r:${R}`, { joined: 1, kills: 1, kills_l2: 1, best_damage: 1800, streak: 1, best_streak: 1, last_day: '2026-10-01', best_level: 2, last_event_id: e1 });
  // The hook fails (the database does not answer the move's first read):
  // the device's row is the account's now, and its World Boss rows are not.
  W.fake.failNext(503, null, { method: 'GET', path: /^\/world_boss_results\?reservation_id=eq\./ });
  await D.res.claim({ userId: UUID(53), linked: false, secret: g.secret, name: 'Tin Badger' });
  await D.moved();
  ok(W.reports.some((x) => x[0] === 'worldBossMove'), 'the failed move is reported');
  eq(ledger(W), [[e1, 1, `r:${R}`, 1800]], 'its rows stayed on the reservation, which the account holds now');
  // The Service record is opened: the record is loaded, and before it every
  // row still on a reservation the account holds is folded in.
  const ws = A.sock(u, 'Tin Badger');
  A.send(ws, { op: 'record' });
  await drain();
  eq(lastOf(ws, 'record'), { type: 'wb', op: 'record', rec: recordView(before) }, 'the record frame shows them');
  eq(ledger(W), [[e1, 1, u, 1800]], 'the results row is the account\'s');
  eq(recordAt(W, `r:${R}`), null, 'and nothing is left on the reservation');
  eq(await P.catchUp(UUID(53)), NOTHING, 'a second catch-up finds nothing');
  // A fight written on the reservation later (a seat stays with the identity
  // that took it, Review Focus 3) is caught up when the account sits down in
  // the next fight: its record is loaded then too.
  const e2 = await pastEvent(W, '2026-10-02', 3);
  await putResults(W, [result(e2, 1, `r:${R}`, { level: 3, damage: 300, credit: false })]);
  const later = await putRecord(W, `r:${R}`, { joined: 1, best_damage: 300, streak: 2, best_streak: 2, last_day: '2026-10-02', last_event_id: e2 });
  await W.run(10 * SEC);
  const f = A.sock(u, 'Tin Badger');
  A.join(f);
  ok(!!lastOf(f, 'snap'), 'the account sits down in the fight');
  await W.run(SEC);
  await drain();
  eq(ledger(W), [[e1, 1, u, 1800], [e2, 1, u, 300]], 'the later fight is the account\'s');
  eq(shown(recordAt(W, u)), shown(mergeRecords(before, later)), 'and folded into its record');
  // A race (7.4 step 3): a device signs in while its event's records are
  // being folded. The move waits for the fold, and the fold's write never
  // brings back a record the move has taken, so nothing is counted twice.
  // (The fight before is an older event, so its id is the lower: a fold skips
  // a record that has folded an event of the same id or a later one.)
  const W2 = rworld();
  const old = await pastEvent(W2, '2026-10-01', 1);
  const Ev2 = await seedDays(W2, { spawnIn: 10 * SEC });
  const B = await rproc(W2);
  const D2 = await nameDesk(W2, B);
  const g2 = await D2.res.claim({ name: 'Quick Otter' });
  const R2 = g2.row.id;
  const first = await putRecord(W2, `r:${R2}`, { joined: 1, kills: 1, kills_l1: 1, best_damage: 800, streak: 1, best_streak: 1, last_day: '2026-10-01', best_level: 1, achievements: { wb_first: '2026-10-01T02:05:00.000Z' }, last_event_id: old });
  user(W2, 54);
  await W2.run(10 * SEC);
  const ds = B.sock(`r:${R2}`, 'Quick Otter');
  B.join(ds);
  let during = null;
  B.gate = async (method, path) => {
    if (method !== 'POST' || !path.startsWith('/world_boss_records?on_conflict=reservation_id')) return;
    B.gate = null;
    const n = B.calls.length;
    await D2.res.claim({ userId: UUID(54), linked: false, secret: g2.secret, name: 'Quick Otter' });
    await drain();
    during = B.calls.slice(n).filter((c) => c.path.includes(`reservation_id=eq.${R2}`)).map((c) => `${c.method} ${c.path}`);
  };
  await runBusy(W2, B, [ds], 11 * MIN);
  await D2.moved();
  ok(!!lastOf(ds, 'end'), 'the event ended');
  eq(D2.calls(), [[R2, UUID(54)]], 'the device signed in while its fold was being written');
  eq(during, [], 'the move waited: none of its requests went out while the fold\'s write was in flight');
  const folded = recordAt(W2, ID(54));
  ok(!!folded && folded.joined === first.joined + 1 && folded.kills === first.kills && folded.last_event_id === Ev2.id,
    `the account's record holds the fight before and this event, once each (joined ${folded && folded.joined})`);
  eq(recordAt(W2, `r:${R2}`), null, 'and nothing is left on the reservation');
  const bs = B.sock(ID(54), 'Quick Otter');
  B.send(bs, { op: 'record' });
  await drain();
  eq((lastOf(bs, 'record') || { rec: {} }).rec.joined, first.joined + 1, 'a catch-up after it finds nothing more to count');
});

t.case('results clash on the same fight and arena is summed', async () => {
  const W = rworld();
  const A = await rproc(W);
  const P = await proc(W);
  const u = user(W, 55);
  const R = await reservation(W, 55);
  const e1 = await pastEvent(W, '2026-10-01', 2);
  const e2 = await pastEvent(W, '2026-10-02', 2);
  // The same player in one arena of one fight before and after signing in: a
  // row on the device's reservation and one on the account; and a fight of
  // the device's alone.
  const acctRow = { ...result(e1, 1, u, { damage: 3000, share: 0.6, rank: 1 }), seconds_in: 700 };
  const devRow = { ...result(e1, 1, `r:${R}`, { damage: 2500, share: 0.55, rank: 2, finalBlow: true }), seconds_in: 600 };
  await putResults(W, [acctRow, devRow, result(e2, 1, `r:${R}`, { damage: 400, credit: false })]);
  eq(await P.moveGuest(R, UUID(55)), { results: 1, summed: 1, record: null }, 'one row moves whole, one is summed');
  const one = rowsOf(W, (r) => r.event_id === e1);
  eq(one.length, 1, 'the clash is one row now');
  const s = one[0];
  eq(s && [s.user_id, s.reservation_id, s.damage, s.share_bp, s.shots, s.hits, s.weak_hits, s.volleys, s.minions, s.deaths, s.seconds_in, s.rank, s.players, s.kill_credit, s.final_blow, s.level, s.outcome, s.mega],
    [UUID(55), null, 5500, 10000, 20, 16, 4, 2, 0, 2, 1200, 1, 5, true, true, 2, 'defeated', false],
    'the account\'s, every count summed (share and time held to their limits), the better rank, credit and final blow either\'s');
  eq(ledger(W), [[e1, 1, u, 5500], [e2, 1, u, 400]], 'and the other fight is the account\'s');
  const was = wbTables(W);
  eq(await P.moveGuest(R, UUID(55)), NOTHING, 'a second move finds nothing');
  eq(wbTables(W), was, 'and sums nothing twice');
  // A sum that cannot be written puts the device's row back, so the next
  // move sums it, once.
  const R2 = await reservation(W, 56);
  const acct = result(e2, 2, u, { damage: 100 });
  await putResults(W, [acct, result(e2, 2, `r:${R2}`, { damage: 250 })]);
  W.fake.failNext(503, null, { method: 'PATCH', path: /^\/world_boss_results\?id=eq\./ });
  const e = await rejects(P.moveGuest(R2, UUID(55)));
  ok(!!e && e.status === 503, `the move fails with the database's answer (${e && e.message})`);
  eq(rowsOf(W, (r) => r.event_id === e2 && r.arena === 2).map((r) => [holderOf(r), r.damage]).sort(), [[`r:${R2}`, 250], [u, 100]], 'the device\'s row is back, and the account\'s unchanged');
  eq(await P.moveGuest(R2, UUID(55)), { results: 0, summed: 1, record: null }, 'the next move sums it');
  eq(rowsOf(W, (r) => r.event_id === e2 && r.arena === 2).map((r) => [holderOf(r), r.damage, r.shots]), [[u, 350, 20]], 'once');
  // Two processes moving one device's rows at once (two sockets' claims
  // during a deploy): the fake answers one request at a time from each, in
  // turn, so the two moves interleave request by request. Every row ends up
  // the account's once, the clash summed once, the record folded once.
  const R4 = await reservation(W, 58);
  const e3 = await pastEvent(W, '2026-10-03', 2);
  await putResults(W, [result(e3, 1, u, { damage: 1000 }), result(e3, 1, `r:${R4}`, { damage: 700 }), result(e3, 2, `r:${R4}`, { damage: 30 })]);
  const acctRec = await putRecord(W, u, { joined: 2, best_damage: 1000, last_day: '2026-10-02', last_event_id: e2 });
  const devRec = await putRecord(W, `r:${R4}`, { joined: 1, kills: 1, kills_l2: 1, best_damage: 700, last_day: '2026-10-03', best_level: 2, last_event_id: e3 });
  const Q = await proc(W);
  const both = await Promise.all([P.moveGuest(R4, UUID(55)), Q.moveGuest(R4, UUID(55))]);
  eq(both.reduce((s, m) => [s[0] + m.results, s[1] + m.summed, s[2] + (m.record === 'merged' ? 1 : 0)], [0, 0, 0]), [1, 1, 1],
    'between them, one row moved, one summed and one record folded');
  eq(rowsOf(W, (r) => r.event_id === e3).map((r) => [r.arena, holderOf(r), r.damage]).sort((a, b) => a[0] - b[0]), [[1, u, 1700], [2, u, 30]], 'the clash summed once');
  eq(shown(recordAt(W, u)), shown(mergeRecords(acctRec, devRec)), 'the record folded once');
  eq(recordAt(W, `r:${R4}`), null, 'and nothing left on the reservation');
  // The account's own row of a fight written while the move runs (its
  // arena's results going in just then): the move's re-key is refused on
  // the unique key, and that row is summed instead. Likewise the account's
  // own record made meanwhile: the device's is folded into it.
  const R5 = await reservation(W, 59);
  const e4 = await pastEvent(W, '2026-10-04', 2);
  await putResults(W, [result(e4, 1, `r:${R5}`, { damage: 600 }), result(e4, 2, `r:${R5}`, { damage: 5 })]);
  const u2 = user(W, 62);
  const late = await putRecord(W, `r:${R5}`, { joined: 1, best_damage: 600, last_day: '2026-10-04', last_event_id: e4 });
  let landed = false, made = null;
  const sly = await proc(W, async (method, path, body, prefer) => {
    if (!landed && method === 'PATCH' && path.startsWith('/world_boss_results?id=in.(')) {
      landed = true;
      await putResults(W, [result(e4, 1, u2, { damage: 400 })]);
    }
    if (!made && method === 'PATCH' && path.startsWith('/world_boss_records?id=eq.') && body && body.user_id === UUID(62)) {
      made = await putRecord(W, u2, { joined: 1, best_damage: 400, last_day: '2026-10-04', last_event_id: e4 });
    }
    return W.fake.rest(method, path, body, prefer);
  });
  eq(await sly.moveGuest(R5, UUID(62)), { results: 1, summed: 1, record: 'merged' }, 'one row moved, the one that met a row written meanwhile summed, and the record folded into one made meanwhile');
  eq(rowsOf(W, (r) => r.event_id === e4).map((r) => [r.arena, holderOf(r), r.damage]).sort((a, b) => a[0] - b[0]), [[1, ID(62), 1000], [2, ID(62), 5]], 'the rows');
  eq(shown(recordAt(W, ID(62))), shown(mergeRecords(made, late)), 'the record');
  ok(landed && !!made, 'both writes did land in the middle of the move');
  // Through the runtime, a failure is reported, not thrown.
  const R3 = await reservation(W, 57);
  await putResults(W, [result(e1, 2, `r:${R3}`, { damage: 10 })]);
  W.fake.failNext(503, null, { method: 'GET', path: /^\/world_boss_results\?reservation_id=eq\./ });
  await A.wb.onDeviceAccount(R3, UUID(55));
  ok(W.reports.some((x) => x[0] === 'worldBossMove'), 'the runtime reports a move that failed');
  await A.wb.onDeviceAccount(R3, UUID(55));
  eq(rowsOf(W, (r) => r.event_id === e1 && r.arena === 2).map((r) => holderOf(r)), [u], 'and the next one moves it');
});

t.run();
