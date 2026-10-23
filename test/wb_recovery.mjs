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
// The last case reads sbRest out of server.js itself (from its declaration
// to the next top-level close, as house rule 13 reads sbAdmin) and runs it
// against stand-ins on this machine's own free ports: server.js cannot be
// imported without starting a server.
import { readFileSync, readdirSync } from 'node:fs';
import http from 'node:http';
import { makeSuite, makeClock } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { resultRow, newRecord, foldRecord } from '../server/worldboss/score.js';

// persist.js is loaded inside the cases, so that before it exists every case
// fails on its own line rather than the whole suite on the import.
const PERSIST = new URL('../server/worldboss/persist.js', import.meta.url);
let P = null;
async function need() {
  if (!P) P = await import(PERSIST);
  return P;
}

const t = makeSuite('wb_recovery');
const { ok, eq } = t;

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
async function proc(w) {
  const { createPersist } = await need();
  return createPersist({ rest: w.fake.rest, now: w.clock.now, report: (kind, err) => w.reports.push([kind, err.message]) });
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

t.run();
