// The World Boss's database: every read and write it makes (Plan S task S16;
// spec 5.3, 5.10, 7.2-7.6; the plan's R5 and R19).
//
// The World Boss keeps three tables of its own (world_boss_events, _results
// and _records, the build 10 migration) and reads four new columns of
// push_subscriptions. Every request to them goes through here, and every one
// goes through the one function it is given, `rest`: server.js's sbRest,
// which answers {ok, status, code, data} and never throws (R5), or a suite's
// in-memory PostgREST (test/wb/fake-rest.mjs), which answers the same way.
// Nothing here reads a clock but the `now` it is given, so a suite runs a
// day, a lease and a 24-hour sweep on a virtual clock.
//
// WHAT A CALLER CAN COUNT ON
//   - A request that fails is never read as an answer. Each function below
//     either answers what the database said or throws an Error carrying the
//     request's `status` and PostgREST `code` (status 0 is no answer at all:
//     sbRest's timeout or a connection that failed). So "false" from claim,
//     refresh or moveSpawn always means the database said no, never that it
//     could not be asked: a refresh that cannot reach the database must not
//     stop a fight as a lost lease would. The caller (the runtime, S18)
//     catches and retries on its own beat. The one exception is probe(),
//     whose whole job is to turn failures into a verdict.
//   - Every write can be repeated. The day rows are made with on conflict
//     (day) do nothing and read back; the alert claims, the spawn move and
//     the lease are conditional updates that change a row only from the
//     state the caller saw; the results rows are inserted with on conflict
//     do nothing on their unique keys; the records fold is skipped for an
//     event at or below a record's last_event_id (score.js foldRecord). A
//     retry after a timeout, a restart in the middle, or two processes
//     during a deploy can therefore never send an alert twice, count a
//     fight twice or move a published spawn after its alert.
//   - Times in and out are milliseconds since the epoch. PostgREST speaks
//     ISO strings, and they stay inside this file: a row's timestamptz
//     columns come back as numbers (or null), and every time handed in is a
//     number. A day is 'YYYY-MM-DD' (Australia/Brisbane), as the table keeps
//     it.
//   - An identity is the fight's: 'u:' and an account id, or 'r:' and a name
//     reservation's id (spec 5.6). This file turns it into the row's two
//     columns, user_id and reservation_id, of which exactly one is set.
//
// createPersist({ rest, now, report }) -> {
//   probe()                 'ok' | 'migration_missing' | 'bad_secret_key' |
//                           'upstream_error' | 'unreachable' (7.6)
//   ensureDays(days, draw)  the days' rows, made where missing (5.3)
//   events(days)            the days' rows
//   playedDays(from, to)    the days in [from, to] that had an ended or
//                           finishing event (R19)
//   claim(id, field)        an alert claim (5.3), won once
//   setLive(id, startedAt), moveSpawn(id, at), setState(id, state)
//   takeLease(id, boot, seen), refresh(id, boot, snapshot),
//   release(id, boot, snapshot)        the lease (5.3, 5.10)
//   finish(id, pending), clearPending(id)   the results not yet saved (5.10)
//   insertResults(rows)     one arena's results rows (7.3)
//   loadRecords(identities), upsertRecords(records)   the record fold (7.3)
//   moveGuest(reservationId, userId), catchUp(userId)   a guest's rows to
//                           their account (7.4)
//   setCarry(userId), takeCarry(key, toUserId)   a guest account's one-time
//                           carry key (7.4)
//   sweep()                 the retention sweep (7.5)
// }
// Each is described where it is written.

import { createHash, randomBytes } from 'node:crypto';
import { mergeRecords } from './score.js';

const EVENTS = '/world_boss_events';
const RESULTS = '/world_boss_results';
const RECORDS = '/world_boss_records';

// Every column of the three tables and the four new push_subscriptions
// columns, as the build 10 migration makes them. probe() names each one, so
// a table made from an earlier draft of the migration, or a column missing,
// reads as migration_missing rather than passing (the round 3 probe's rule:
// an unknown column is a 400, so one zero-row read proves the table and its
// shape together).
const EVENT_COLS = 'id,day,spawn_at,level,state,started_at,ended_at,alert_sent_at,mega_alert_sent_at,moved_at,owner_boot,snapshot,snapshot_at,pending,pending_at,arenas,peak_players,created_at';
const RESULT_COLS = 'id,event_id,arena,user_id,reservation_id,level,mega,outcome,damage,share_bp,kill_credit,final_blow,shots,hits,weak_hits,volleys,minions,deaths,seconds_in,rank,players,created_at';
const RECORD_COLS = 'id,user_id,reservation_id,joined,kills,kills_l1,kills_l2,kills_l3,kills_l4,kills_l5,mega_kills,final_blows,best_damage,weak_hits,volleys,minions,streak,best_streak,last_day,best_level,achievements,last_event_id,carry_hash,carry_until,updated_at';
const PUSH_COLS = 'nudges,wb_alerts,tz,quiet';

// The columns a results row is written with: exactly what score.js's
// resultRow makes. Every row of one POST carries the same keys, because
// PostgREST builds one INSERT from them.
const RESULT_WRITE = ['event_id', 'arena', 'user_id', 'reservation_id', 'level', 'mega', 'outcome', 'damage', 'share_bp',
  'kill_credit', 'final_blow', 'shots', 'hits', 'weak_hits', 'volleys', 'minions', 'deaths', 'seconds_in', 'rank', 'players'];
// The columns the record fold owns (score.js foldRecord and newRecord), and
// only those: an upsert sets what it names, so the carry key (7.4), the
// row's id and its key are never touched by a fold.
const RECORD_WRITE = ['joined', 'kills', 'kills_l1', 'kills_l2', 'kills_l3', 'kills_l4', 'kills_l5', 'mega_kills', 'final_blows',
  'best_damage', 'weak_hits', 'volleys', 'minions', 'streak', 'best_streak', 'last_day', 'best_level', 'achievements', 'last_event_id'];

const EVENT_TIMES = ['spawn_at', 'started_at', 'ended_at', 'alert_sent_at', 'mega_alert_sent_at', 'moved_at', 'snapshot_at', 'pending_at', 'created_at'];
const RECORD_TIMES = ['carry_until', 'updated_at'];
const CLAIMS = new Set(['alert_sent_at', 'mega_alert_sent_at']);
// Where each later state may be reached from. A transition is a conditional
// update on these, so a slow process can never set a row back: an event
// another process has made live is not marked missed, and an ended one is
// not made finishing again.
const FROM = {
  finishing: ['live'],
  ended: ['live', 'finishing'],
  cancelled: ['scheduled', 'live', 'finishing'],
  missed: ['scheduled'],
};
const DAY_MS = 24 * 60 * 60 * 1000;
// 7.5: a snapshot and the results not yet saved are kept at most 24 hours.
const KEEP_MS = DAY_MS;
// At most this many ids in one in.(...) list. A whole event's players (6
// arenas of 50) as account ids would make a query string of about 11 KB, and
// a request line that long can be refused by the gateway in front of
// PostgREST (a 414) on every retry, which would hold an event in finishing,
// with the deploy freeze on, for 24 hours. A hundred ids is under 4 KB.
const IN_CHUNK = 100;

const FK = '23503';
const UNIQUE = '23505';
// 7.4: a guest account's carry key works for 10 minutes. It is the
// 43-character base64url of 32 random bytes (the hello's wbCarry), and the
// table keeps only its SHA-256 (hex), as the name reservations keep a
// device's secret: 256 random bits need no salt, and a copy of the table
// cannot carry anybody's record anywhere.
const CARRY_MS = 10 * 60 * 1000;
const CARRY_KEY = /^[A-Za-z0-9_-]{43}$/;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');
// The results columns two rows of one fight and arena add up in (7.4: the
// same player before and after signing in), each held to its column's
// limit (7.2).
const SUMMED = {
  damage: 100000000, share_bp: 10000, shots: 100000, hits: 100000, weak_hits: 100000,
  volleys: 100000, minions: 100000, deaths: 100000, seconds_in: 1200,
};
// The answers that say this one row can never be written as it stands,
// however often it is retried: a column's NOT NULL or CHECK, a value of the
// wrong type or out of range (class 22), or a unique key the request's
// on_conflict did not name. A retry in a minute fails the same way, so such
// a row is set aside and reported rather than retried (7.3: one row never
// blocks an arena). Anything else (no answer, a 5xx, a refused key, a table
// that is not there) is not the row's fault, and the whole write is retried.
const rowFault = (r) => typeof r.code === 'string' && (r.code === '23502' || r.code === '23514' || r.code === '23505' || /^22[0-9A-Z]{3}$/.test(r.code));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

function failure(op, r) {
  const what = r.status === 0 ? `no answer (${r.code || 'network'})` : `PostgREST ${r.status}${r.code ? ` ${r.code}` : ''}`;
  const e = new Error(`world boss ${op}: ${what}`);
  e.status = r.status;
  e.code = r.code == null ? null : r.code;
  return e;
}
// An answer that came back ok but is not the shape asked for. It is still a
// failure: reading it as "no rows" would turn a broken upstream into a
// claim lost or a lease lost.
const shape = (op, r) => failure(op, { status: r.status, code: 'shape' });

function iso(ms, what) {
  if (!Number.isFinite(ms)) throw new RangeError(`world boss: ${what} is a time in milliseconds, not ${String(ms)}`);
  return new Date(ms).toISOString();
}
function msOf(v) {
  if (v == null) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) throw new RangeError('world boss: PostgREST answered a time this code cannot read');
  return t;
}
function checkDay(d, what) {
  const m = typeof d === 'string' ? DAY.exec(d) : null;
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  if (!m || new Date(t).toISOString().slice(0, 10) !== d) throw new RangeError(`world boss: ${what} is a day, YYYY-MM-DD, not ${String(d)}`);
  return t;
}
const dayBefore = (d) => new Date(checkDay(d, 'a day') - DAY_MS).toISOString().slice(0, 10);
function checkId(id, op) {
  if (!(Number.isSafeInteger(id) && id > 0)) throw new RangeError(`world boss ${op}: an event id is a whole number above 0, not ${String(id)}`);
  return id;
}
function checkBoot(boot, op) {
  // The lease column's own check: 8 to 40 characters (7.2).
  if (typeof boot !== 'string' || boot.length < 8 || boot.length > 40) throw new RangeError(`world boss ${op}: a boot id is 8 to 40 characters`);
  return boot;
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const enc = encodeURIComponent;
const inList = (values) => `in.(${values.map((v) => enc(String(v))).join(',')})`;
function chunks(list) {
  const out = [];
  for (let i = 0; i < list.length; i += IN_CHUNK) out.push(list.slice(i, i + IN_CHUNK));
  return out;
}

// An identity as the two columns of a row. The account id is checked to be
// one, since it is written into a query string.
function holder(identity, op) {
  if (typeof identity === 'string') {
    if (identity.startsWith('u:') && UUID.test(identity.slice(2))) return { user_id: identity.slice(2).toLowerCase(), reservation_id: null };
    const m = /^r:([1-9][0-9]*)$/.exec(identity);
    if (m && Number.isSafeInteger(Number(m[1]))) return { user_id: null, reservation_id: Number(m[1]) };
  }
  throw new TypeError(`world boss ${op}: an identity is 'u:' and an account id, or 'r:' and a reservation id`);
}
const identityOfRow = (row) => (row.user_id != null ? `u:${String(row.user_id).toLowerCase()}` : `r:${row.reservation_id}`);
function accountId(id, op) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new TypeError(`world boss ${op}: an account id is a uuid`);
  return id.toLowerCase();
}
const num = (v) => (Number.isFinite(v) ? v : 0);

function eventRow(row) {
  const out = { ...row };
  for (const k of EVENT_TIMES) if (k in out) out[k] = msOf(out[k]);
  return out;
}
function recordRow(row) {
  const out = { ...row };
  for (const k of RECORD_TIMES) if (k in out) out[k] = msOf(out[k]);
  return out;
}

// The probe's verdict, in the words server.js's /health already uses for
// supabaseNames, and in the order its probeVerdict gives them, with one
// more first: a probe that got no answer at all is 'unreachable', as a
// throw inside server.js's own probes is. Then 401 (the key is refused, and
// nothing else read through it can be trusted); then 404 or 400 (a table or
// a column PostgREST does not have: durable, the migration's own answer,
// so a coincident 5xx must not mask it); then 5xx or 429; anything else
// stays with the key.
function verdict(answers) {
  if (answers.every((a) => a.ok)) return 'ok';
  if (answers.some((a) => a.status === 0)) return 'unreachable';
  if (answers.some((a) => a.status === 401)) return 'bad_secret_key';
  if (answers.some((a) => a.status === 404 || a.status === 400)) return 'migration_missing';
  if (answers.some((a) => a.status >= 500 || a.status === 429)) return 'upstream_error';
  return 'bad_secret_key';
}

export function createPersist({ rest, now, report = () => {} } = {}) {
  if (typeof rest !== 'function') throw new TypeError('createPersist: rest is sbRest (method, path, body, prefer) -> {ok, status, code, data}');
  if (typeof now !== 'function') throw new TypeError('createPersist: now() is the time in milliseconds');
  if (typeof report !== 'function') throw new TypeError('createPersist: report(kind, err) is where a write set aside is reported');
  const at = () => iso(now(), 'now()');

  async function getRows(path, op) {
    const r = await rest('GET', path);
    if (!r.ok) throw failure(op, r);
    if (!Array.isArray(r.data)) throw shape(op, r);
    return r.data;
  }
  // A PATCH that answers the rows it changed (their ids): the conditional
  // updates read "did it happen" from whether a row came back.
  async function patchRows(path, body, op) {
    const r = await rest('PATCH', path, body, 'return=representation');
    if (!r.ok) throw failure(op, r);
    if (!Array.isArray(r.data)) throw shape(op, r);
    return r.data;
  }
  async function patchOne(id, body, op) {
    const rows = await patchRows(`${EVENTS}?id=eq.${checkId(id, op)}&select=id`, body, op);
    if (!rows.length) throw failure(op, { status: 200, code: 'no_row' });
  }
  async function readDays(days, op) {
    const out = [];
    for (const part of chunks(days)) {
      for (const row of await getRows(`${EVENTS}?day=${inList(part)}&select=*&order=day.asc`, op)) out.push(eventRow(row));
    }
    return out;
  }
  function wantDays(days, op) {
    if (!Array.isArray(days)) throw new TypeError(`world boss ${op}: days is an array of days, YYYY-MM-DD`);
    for (const d of days) checkDay(d, `every one of ${op}'s days`);
    return [...new Set(days)].sort();
  }

  // ---- The probe (7.6) ----------------------------------------------------------
  // Zero-row reads naming every column of the three tables and the four new
  // push columns: no row is returned and nothing is written, so it is safe
  // at boot and once a minute. 'migration_missing' is the server's state
  // until the migration is applied by hand; within a minute of it the next
  // probe answers 'ok' and the World Boss comes on with no restart.
  async function probe() {
    const answers = await Promise.all([
      rest('GET', `${EVENTS}?select=${EVENT_COLS}&limit=0`),
      rest('GET', `${RESULTS}?select=${RESULT_COLS}&limit=0`),
      rest('GET', `${RECORDS}?select=${RECORD_COLS}&limit=0`),
      rest('GET', `/push_subscriptions?select=${PUSH_COLS}&limit=0`),
    ]);
    return verdict(answers);
  }

  // ---- The day rows (5.3) -----------------------------------------------------------
  // ensureDays(days, draw): the rows of these days, each made where it is
  // missing. draw(day, prev) answers {spawn_at (ms), level (1-5)} for a new
  // row, or null for a day that gets no row now (the first-ever day with
  // under 45 minutes left, S17); prev is the row of the day before (made
  // here a moment ago, or already there), or null, so a spawn can keep its
  // 8 hours from the previous one.
  // A row is inserted with on conflict (day) do nothing and then READ BACK,
  // and the row read back is the day's: when two processes race to make a
  // day, both draw, one insert wins, and both go on with the winner's spawn
  // and level, so the countdown players see is the same whichever process
  // they ask (5.3). The next day is drawn from the winner too.
  async function ensureDays(days, draw) {
    const want = wantDays(days, 'ensureDays');
    if (typeof draw !== 'function') throw new TypeError('world boss ensureDays: draw(day, prev) answers {spawn_at, level} or null');
    if (!want.length) return [];
    const have = new Map();
    for (const row of await readDays([dayBefore(want[0]), ...want], 'ensureDays')) have.set(row.day, row);
    for (const day of want) {
      if (have.has(day)) continue;
      const drawn = draw(day, have.get(dayBefore(day)) || null);
      if (drawn == null) continue;
      if (!isObject(drawn) || !(Number.isInteger(drawn.level) && drawn.level >= 1 && drawn.level <= 5)) {
        throw new TypeError(`world boss ensureDays: draw answered no level 1-5 for ${day}`);
      }
      const w = await rest('POST', `${EVENTS}?on_conflict=day`,
        { day, spawn_at: iso(drawn.spawn_at, `the drawn spawn_at of ${day}`), level: drawn.level },
        'resolution=ignore-duplicates,return=minimal');
      if (!w.ok) throw failure('ensureDays', w);
      const [back] = await readDays([day], 'ensureDays');
      if (!back) throw failure('ensureDays', { status: w.status, code: 'no_row' });
      have.set(day, back);
    }
    return want.filter((d) => have.has(d)).map((d) => have.get(d));
  }

  // events(days): the rows of these days, as they are, oldest day first.
  // Whole rows, snapshot and pending included (the runtime's recovery reads
  // them), so a caller that polls keeps what it read rather than asking
  // every second.
  async function events(days) {
    return readDays(wantDays(days, 'events'), 'events');
  }

  // playedDays(fromDay, toDay): the days from fromDay to toDay, both
  // included, whose event ended or is finishing (R19): a streak survives a
  // day with no fight to join (missed, cancelled or no row), and is set back
  // only by a day that had one. foldRecord reads the days strictly between
  // a record's last day and the event's.
  async function playedDays(fromDay, toDay) {
    checkDay(fromDay, 'playedDays\' fromDay');
    checkDay(toDay, 'playedDays\' toDay');
    if (fromDay > toDay) return new Set();
    const rows = await getRows(`${EVENTS}?select=day&state=in.(ended,finishing)&day=gte.${fromDay}&day=lte.${toDay}`, 'playedDays');
    return new Set(rows.map((r) => r.day));
  }

  // ---- Claims and moves (5.3, 5.11) -------------------------------------------------
  // claim(id, field): an alert claimed by a conditional update on a null
  // value. Only the request that finds the field still null changes the row
  // and gets it back, so two processes can never both send the 5-minute
  // alert (or the mega alert), and a day has one row: at most one alert a
  // day. True iff this call won it.
  async function claim(id, field) {
    if (!CLAIMS.has(field)) throw new TypeError(`world boss claim: the field is alert_sent_at or mega_alert_sent_at, not ${String(field)}`);
    const rows = await patchRows(`${EVENTS}?id=eq.${checkId(id, 'claim')}&${field}=is.null&select=id`, { [field]: at() }, 'claim');
    return rows.length > 0;
  }

  // setLive(id, startedAt): a scheduled event goes live at the spawn. True
  // iff this call made it live; a second process finds it live already and
  // false, and the lease (takeLease) decides which one runs the fight.
  async function setLive(id, startedAt) {
    const rows = await patchRows(`${EVENTS}?id=eq.${checkId(id, 'setLive')}&state=eq.scheduled&select=id`,
      { state: 'live', started_at: iso(startedAt, 'setLive\'s startedAt') }, 'setLive');
    return rows.length > 0;
  }

  // moveSpawn(id, at): a developer moves a scheduled spawn (5.11). Refused,
  // false, once its 5-minute alert has been claimed: players were told a
  // time, and published times never move after that (5.3). The range a move
  // may take is the scheduler's rule (S17).
  async function moveSpawn(id, atMs) {
    const rows = await patchRows(`${EVENTS}?id=eq.${checkId(id, 'moveSpawn')}&state=eq.scheduled&alert_sent_at=is.null&select=id`,
      { spawn_at: iso(atMs, 'moveSpawn\'s at'), moved_at: at() }, 'moveSpawn');
    return rows.length > 0;
  }

  // setState(id, state): 'finishing' (every arena has ended; the results and
  // records are still being written, and the freeze holds), 'ended' (every
  // write confirmed), 'missed' (the server came back too late, 5.3) or
  // 'cancelled' (a developer ended it). Only from the states in FROM. A row
  // in any of these keeps no snapshot (7.5: an event that is not live holds
  // no player's data), so the same update empties it. ended_at is the end
  // of the fight: written on the way into finishing, and for ended or
  // cancelled filled in only when the row has none yet (a conditional
  // update of its own, made whenever the row is found in that state, so a
  // retry after it failed still fills it). True when the row is in that
  // state afterwards (this call moved it, or it was already there, so a
  // retry after a lost answer is not read as a refusal); false when it is
  // in a state the transition may not come from.
  async function setState(id, state) {
    checkId(id, 'setState');
    if (!Object.prototype.hasOwnProperty.call(FROM, state)) throw new TypeError(`world boss setState: the state is finishing, ended, missed or cancelled, not ${String(state)} (a spawn is setLive)`);
    const body = { state, snapshot: null };
    if (state === 'finishing') body.ended_at = at();
    const moved = await patchRows(`${EVENTS}?id=eq.${id}&state=in.(${FROM[state].join(',')})&select=id`, body, 'setState');
    let there = moved.length > 0;
    if (!there) {
      const [row] = await getRows(`${EVENTS}?id=eq.${id}&select=state`, 'setState');
      there = !!row && row.state === state;
    }
    if (there && (state === 'ended' || state === 'cancelled')) {
      await patchRows(`${EVENTS}?id=eq.${id}&state=eq.${state}&ended_at=is.null&select=id`, { ended_at: at() }, 'setState');
    }
    return there;
  }

  // ---- The lease (5.3, 5.10) --------------------------------------------------------
  // takeLease(id, boot, seen): this process takes the live event over, by a
  // conditional update on owner_boot and snapshot_at exactly as `seen` read
  // them (a row from events()). Whether the event may be taken (owner_boot
  // null, or snapshot_at more than 20 s old) is the runtime's call; this
  // makes sure nothing changed since it looked. A holder that refreshed in
  // the meantime has moved snapshot_at, so the update matches nothing and
  // the answer is false. At a spawn, seen is {owner_boot: null,
  // snapshot_at: null}, and of two processes only one gets true.
  async function takeLease(id, boot, seen) {
    checkId(id, 'takeLease');
    checkBoot(boot, 'takeLease');
    if (!isObject(seen)) throw new TypeError('world boss takeLease: seen is {owner_boot, snapshot_at} as the row was read');
    const ob = seen.owner_boot == null ? 'is.null' : `eq.${enc(checkBoot(seen.owner_boot, 'takeLease (seen)'))}`;
    const sa = seen.snapshot_at == null ? 'is.null' : `eq.${enc(iso(seen.snapshot_at, 'seen.snapshot_at'))}`;
    const rows = await patchRows(`${EVENTS}?id=eq.${id}&state=eq.live&owner_boot=${ob}&snapshot_at=${sa}&select=id`,
      { owner_boot: boot, snapshot_at: at() }, 'takeLease');
    return rows.length > 0;
  }

  // refresh(id, boot, snapshot): the holder's write every 5 s (and at each
  // phase change and merge): the snapshot and its time, only while this
  // process still holds the lease on a live event. False means it does not
  // (the update matched no row): the lease is lost, and the runtime stops
  // that fight so its players reconnect to the holder. A request that fails
  // throws instead, because a database that cannot be reached is no reason
  // to end a fight. The 64 KB cap (5.10) is the runtime's: the column's
  // check refuses a larger snapshot, and that throws too.
  async function refresh(id, boot, snapshot) {
    checkId(id, 'refresh');
    checkBoot(boot, 'refresh');
    if (!isObject(snapshot)) throw new TypeError('world boss refresh: the snapshot is an object (5.10)');
    const rows = await patchRows(`${EVENTS}?id=eq.${id}&state=eq.live&owner_boot=eq.${enc(boot)}&select=id`,
      { snapshot, snapshot_at: at() }, 'refresh');
    return rows.length > 0;
  }

  // release(id, boot, snapshot): at SIGTERM, the final snapshot and
  // owner_boot = null in ONE update (5.3), so the other process can take
  // over at once instead of waiting 20 s for the lease to go stale. The
  // snapshot is left as it is when none is given. True iff this process
  // held the lease.
  async function release(id, boot, snapshot) {
    checkId(id, 'release');
    checkBoot(boot, 'release');
    if (snapshot !== undefined && !isObject(snapshot)) throw new TypeError('world boss release: the snapshot is an object, or left out');
    const body = { owner_boot: null, snapshot_at: at() };
    if (snapshot !== undefined) body.snapshot = snapshot;
    const rows = await patchRows(`${EVENTS}?id=eq.${id}&state=eq.live&owner_boot=eq.${enc(boot)}&select=id`, body, 'release');
    return rows.length > 0;
  }

  // ---- The results not yet saved (5.10) -------------------------------------------
  // finish(id, pending): the event's results not yet confirmed, {v: 1,
  // results, joiners, cancelled}, as each arena ends, so a restart can
  // still write them. pending_at is when it was set; the sweep empties it
  // 24 hours after that. clearPending(id) empties it once every write is
  // confirmed. Both throw when there is no such event.
  async function finish(id, pending) {
    if (!isObject(pending)) throw new TypeError('world boss finish: pending is {v: 1, results, joiners, cancelled}');
    await patchOne(id, { pending, pending_at: at() }, 'finish');
  }
  async function clearPending(id) {
    await patchOne(id, { pending: null, pending_at: null }, 'clearPending');
  }

  // ---- Results (7.3) -----------------------------------------------------------------
  // insertResults(rows): one arena's results rows (score.js resultRow), at
  // most 50, so that each ends up written exactly once, or set aside.
  // Answers {written, dropped, gone}: written counts the rows the table now
  // holds (inserted now, or already there from an earlier try), dropped the
  // rows set aside, and gone the identities among them whose account or
  // reservation no longer exists (7.3: never written; the deletion stands).
  // written + dropped is every row. A failure that is not the rows' own
  // throws, and the whole call can then simply be made again.
  //
  // WHY TWO POSTS, NOT ONE. Each holder kind has its own unique key, (event,
  // arena, user_id) and (event, arena, reservation_id), and a PostgREST POST
  // names one key in on_conflict (task S15, measured on PostgreSQL 17: a
  // retried batch that mixes the two kinds is refused with 23505 on the key
  // it did not name). So the account rows and the reservation rows go in
  // one POST each, each naming its own key, and a retry is harmless for
  // both.
  //
  // A ROW THAT CAN NO LONGER BE WRITTEN (409 23503, a foreign key: an account
  // deleted during the fight, or a reservation swept, released or moved
  // away) fails its whole POST. Then every identity of it is resolved again:
  //   - a reservation that is gone: its row is dropped;
  //   - a reservation that an account now holds (the device's row moved to
  //     its account during the fight): its row is re-keyed to that account,
  //     unless the account has a row of its own in this arena (the same
  //     player, before and after signing in), in which case it stays on the
  //     reservation, whose foreign key still holds, for the guest move to
  //     sum the two (7.4); and a row already stored on the reservation by an
  //     earlier try is left there, so no fight is ever written twice;
  //   - the rest are written again, and row by row if the batch still
  //     fails, so the one row that fails alone is the one whose holder is
  //     gone.
  // An account cannot be looked up through PostgREST (auth.users is not
  // served), so for the account rows the lone row's own 23503 is the answer.
  // The reservation rows go first: a re-keyed row joins the account rows,
  // which are not written yet, and goes in with them.
  async function insertResults(rows) {
    if (!Array.isArray(rows)) throw new TypeError('world boss insertResults: rows are one arena\'s results rows');
    const list = rows.map((row) => {
      if (!isObject(row)) throw new TypeError('world boss insertResults: a row is a results row (score.js resultRow)');
      const out = {};
      for (const k of RESULT_WRITE) {
        if (row[k] === undefined) throw new TypeError(`world boss insertResults: a row has no ${k}`);
        out[k] = row[k];
      }
      checkId(out.event_id, 'insertResults');
      if (!(Number.isInteger(out.arena) && out.arena >= 1 && out.arena <= 6)) throw new RangeError('world boss insertResults: a row\'s arena is 1-6');
      if ((out.user_id == null) === (out.reservation_id == null)) throw new TypeError('world boss insertResults: a row has exactly one holder, user_id or reservation_id');
      holder(identityOfRow(out), 'insertResults');
      return out;
    });
    const out = { written: 0, dropped: 0, gone: [] };
    if (!list.length) return out;
    const res = list.filter((r) => r.reservation_id != null);
    const acc = list.filter((r) => r.user_id != null);
    if (res.length) {
      const r = await postResults('reservation_id', res);
      if (r.ok) out.written += res.length;
      else if (r.code === FK) await resolveReservations(res, acc, out);
      else if (rowFault(r)) await oneByOne('reservation_id', res, out);
      else throw failure('insertResults', r);
    }
    if (acc.length) {
      const r = await postResults('user_id', acc);
      if (r.ok) out.written += acc.length;
      else if (r.code === FK || rowFault(r)) await oneByOne('user_id', acc, out);
      else throw failure('insertResults', r);
    }
    return out;
  }
  const postResults = (key, body) => rest('POST', `${RESULTS}?on_conflict=event_id,arena,${key}`, body, 'resolution=ignore-duplicates,return=minimal');

  async function resolveReservations(res, acc, out) {
    const ids = [...new Set(res.map((r) => r.reservation_id))];
    const events = [...new Set(res.map((r) => r.event_id))];
    const owner = new Map();
    for (const part of chunks(ids)) {
      for (const row of await getRows(`/name_reservations?id=${inList(part)}&select=id,user_id`, 'insertResults')) owner.set(row.id, row.user_id);
    }
    const stored = new Set();
    for (const part of chunks(ids)) {
      const path = `${RESULTS}?event_id=${inList(events)}&reservation_id=${inList(part)}&select=event_id,arena,reservation_id`;
      for (const row of await getRows(path, 'insertResults')) stored.add(`${row.event_id}/${row.arena}/${row.reservation_id}`);
    }
    const accKeys = new Set(acc.map((r) => `${r.event_id}/${r.arena}/${String(r.user_id).toLowerCase()}`));
    const keep = [];
    for (const row of res) {
      if (stored.has(`${row.event_id}/${row.arena}/${row.reservation_id}`)) { out.written++; continue; }
      if (!owner.has(row.reservation_id)) { out.dropped++; out.gone.push(identityOfRow(row)); continue; }
      const userId = owner.get(row.reservation_id);
      if (userId != null) {
        const k = `${row.event_id}/${row.arena}/${String(userId).toLowerCase()}`;
        if (!accKeys.has(k)) {
          accKeys.add(k);
          acc.push({ ...row, user_id: String(userId).toLowerCase(), reservation_id: null });
          continue;
        }
      }
      keep.push(row);
    }
    if (!keep.length) return;
    const r = await postResults('reservation_id', keep);
    if (r.ok) out.written += keep.length;
    else if (r.code === FK || rowFault(r)) await oneByOne('reservation_id', keep, out);
    else throw failure('insertResults', r);
  }

  async function oneByOne(key, rows, out) {
    for (const row of rows) {
      const r = await postResults(key, row);
      if (r.ok) out.written++;
      else if (r.code === FK) { out.dropped++; out.gone.push(identityOfRow(row)); }
      else if (rowFault(r)) {
        out.dropped++;
        report('worldBossResults', new Error(`a results row of event ${row.event_id} arena ${row.arena} was refused (${r.code}) and set aside`));
      } else throw failure('insertResults', r);
    }
  }

  // ---- Records (7.3) -----------------------------------------------------------------
  // loadRecords(identities): the records of these identities, as a Map from
  // each identity (as given) to its world_boss_records row; an identity with
  // no record yet is not in it (newRecord() is its start). One read per key,
  // user_id=in.(...) and reservation_id=in.(...), in lists of at most
  // IN_CHUNK ids.
  async function loadRecords(identities) {
    if (!Array.isArray(identities)) throw new TypeError('world boss loadRecords: identities is an array');
    const asked = new Map();
    const users = [], reservations = [];
    for (const identity of new Set(identities)) {
      const h = holder(identity, 'loadRecords');
      if (h.user_id != null) { asked.set(`u:${h.user_id}`, identity); users.push(h.user_id); }
      else { asked.set(`r:${h.reservation_id}`, identity); reservations.push(h.reservation_id); }
    }
    const out = new Map();
    for (const [col, ids] of [['user_id', users], ['reservation_id', reservations]]) {
      for (const part of chunks(ids)) {
        for (const row of await getRows(`${RECORDS}?${col}=${inList(part)}&select=*`, 'loadRecords')) {
          const identity = asked.get(identityOfRow(row));
          if (identity !== undefined) out.set(identity, recordRow(row));
        }
      }
    }
    return out;
  }

  // upsertRecords(records): the folded records, a Map from identity to
  // record (score.js foldRecord's answer; an entry whose record is null, an
  // event already folded, is passed over). Two upserts, one per key
  // (on_conflict=user_id and on_conflict=reservation_id, merge-duplicates),
  // each writing only the fold's own columns and updated_at. Both are
  // tried even when the first fails, and the first failure is thrown after
  // them. A record whose holder is gone (23503) is dropped, and one the
  // table refuses is set aside and reported, row by row as results are, so
  // one record never holds back the rest. Answers {written, dropped}.
  // A fold repeated after a crash between the two upserts counts nothing
  // twice: the records written by the first carry this event's id in
  // last_event_id, and foldRecord skips them.
  async function upsertRecords(records) {
    if (!(records instanceof Map)) throw new TypeError('world boss upsertRecords: records is a Map from identity to record');
    const stamp = at();
    const groups = { user_id: [], reservation_id: [] };
    for (const [identity, rec] of records) {
      if (rec == null) continue;
      if (!isObject(rec)) throw new TypeError('world boss upsertRecords: a record is a world_boss_records row');
      const h = holder(identity, 'upsertRecords');
      const key = h.user_id != null ? 'user_id' : 'reservation_id';
      const body = { [key]: h[key] };
      for (const k of RECORD_WRITE) {
        if (rec[k] === undefined) throw new TypeError(`world boss upsertRecords: a record has no ${k}`);
        body[k] = rec[k];
      }
      body.updated_at = stamp;
      groups[key].push(body);
    }
    const out = { written: 0, dropped: 0 };
    let first = null;
    for (const key of ['user_id', 'reservation_id']) {
      const list = groups[key];
      if (!list.length) continue;
      try {
        const r = await postRecords(key, list);
        if (r.ok) { out.written += list.length; continue; }
        if (r.code !== FK && !rowFault(r)) throw failure('upsertRecords', r);
        for (const body of list) {
          const one = await postRecords(key, body);
          if (one.ok) out.written++;
          else if (one.code === FK) out.dropped++;
          else if (rowFault(one)) {
            out.dropped++;
            report('worldBossRecords', new Error(`a World Boss record was refused (${one.code}) and set aside`));
          } else throw failure('upsertRecords', one);
        }
      } catch (e) {
        if (!first) first = e;
      }
    }
    if (first) throw first;
    return out;
  }
  const postRecords = (key, body) => rest('POST', `${RECORDS}?on_conflict=${key}`, body, 'resolution=merge-duplicates,return=minimal');

  // ---- The guest move (7.4, answer 20) -------------------------------------------------
  // A player's World Boss rows go to their account on every kind of sign-in:
  //   moveGuest(reservationId, userId)  the rows kept against a device's name
  //       reservation (a player with no account yet) to an account
  //       (server/reservations.js's onDeviceAccount, on every claim of an
  //       account that presents that device's secret);
  //   catchUp(userId)  the rows still kept against a reservation that the
  //       account now holds (a hook that failed, a race), before any load of
  //       the account's record;
  //   setCarry(userId) and takeCarry(key, toUserId)  a guest account's rows
  //       to the linked account it signs in to after signing out.
  // A move answers {results, summed, record}: how many results rows became
  // the account's whole, how many were summed into the account's own row of
  // the same fight and arena (the same player before and after signing in),
  // and 'moved' (the record became the account's: it had none), 'merged'
  // (folded into the account's with score.js mergeRecords, and deleted) or
  // null (no record to move).
  //
  // EVERY STEP CAN BE RUN AGAIN, AND RACED, AND COUNTS NOTHING TWICE. A row
  // becomes the account's by an update that names its old holder, so of two
  // moves only one finds it, and a move run again finds nothing left. A row
  // that must be added into the account's (a results row of a fight the
  // account has its own row of, or a record when the account has one) is
  // first TAKEN: deleted, and handed back by the same request, so only one
  // move ever holds it. The sum is written next; if that write fails, the
  // row taken is put back as it was and the failure thrown, so a later move
  // adds it, once. A row taken is lost only if putting it back fails as well
  // (reported), or if the process stops between the two requests: taking
  // first is what makes a fight never count twice, which 7.3 puts first. A
  // fold that reads a record before a move takes it and writes it back after
  // would bring it back; the runtime never runs the two side by side in one
  // process (index.js).
  const fromReservation = (id) => ({ col: 'reservation_id', filter: `reservation_id=eq.${id}` });
  const fromAccount = (id) => ({ col: 'user_id', filter: `user_id=eq.${id}` });

  async function moveGuest(reservationId, userId) {
    if (!(Number.isSafeInteger(reservationId) && reservationId > 0)) throw new RangeError(`world boss moveGuest: a reservation id is a whole number above 0, not ${String(reservationId)}`);
    return moveInto(fromReservation(reservationId), accountId(userId, 'moveGuest'), 'moveGuest');
  }

  // Every reservation the account holds (a name reservation has one holder,
  // so at most one), and the rows still kept against it.
  async function catchUp(userId) {
    const to = accountId(userId, 'catchUp');
    const out = { results: 0, summed: 0, record: null };
    for (const row of await getRows(`/name_reservations?user_id=eq.${to}&select=id`, 'catchUp')) {
      if (!(Number.isSafeInteger(row.id) && row.id > 0)) throw shape('catchUp', { status: 200 });
      const m = await moveInto(fromReservation(row.id), to, 'catchUp');
      out.results += m.results;
      out.summed += m.summed;
      out.record = out.record || m.record;
    }
    return out;
  }

  // setCarry(userId): the key a guest account's page takes with it across a
  // sign-out (7.4 step 4), or null when the account has no World Boss data,
  // in which case nothing is written. Whether the account is a guest's is the
  // runtime's to know (the socket's verified hello); this keeps the key on
  // the account's record, made empty if it has none yet, as its SHA-256 and
  // an expiry, and never the key. Rows still on a reservation the account
  // holds are caught up onto it first, so the key carries them too. A key
  // asked for again replaces the one before.
  async function setCarry(userId) {
    const u = accountId(userId, 'setCarry');
    await catchUp(u);
    const [rec] = await getRows(`${RECORDS}?user_id=eq.${u}&select=id`, 'setCarry');
    if (!rec && !(await getRows(`${RESULTS}?user_id=eq.${u}&select=id&limit=1`, 'setCarry')).length) return null;
    const key = randomBytes(32).toString('base64url');
    const w = await rest('POST', `${RECORDS}?on_conflict=user_id`,
      { user_id: u, carry_hash: sha256(key), carry_until: iso(now() + CARRY_MS, 'now() + 10 minutes') },
      'resolution=merge-duplicates,return=minimal');
    if (!w.ok) throw failure('setCarry', w);
    return key;
  }

  // takeCarry(key, toUserId): the guest account that holds this key moves
  // into the linked account `toUserId` (the runtime calls this only for a
  // linked account's verified hello). True when it did. False, and nothing
  // moved, for a key that is malformed, unknown, used, expired (10 minutes
  // after it was made, to the millisecond) or held by this very account
  // (linking a guest account keeps its id: nothing needs to move). A key is
  // used once: the move ends by re-keying or deleting the record that holds
  // it, which takes the key with it. Until that last step the key still
  // works, so a move that failed half-way can simply be made again.
  async function takeCarry(key, toUserId) {
    const to = accountId(toUserId, 'takeCarry');
    if (typeof key !== 'string' || !CARRY_KEY.test(key)) return false;
    const [rec] = await getRows(`${RECORDS}?carry_hash=eq.${sha256(key)}&select=user_id,carry_until`, 'takeCarry');
    if (!rec || typeof rec.user_id !== 'string' || !UUID.test(rec.user_id)) return false;
    const from = rec.user_id.toLowerCase();
    const until = msOf(rec.carry_until);
    if (from === to || until === null || !(until > now())) return false;
    await catchUp(from);
    await moveInto(fromAccount(from), to, 'takeCarry');
    return true;
  }

  async function moveInto(src, to, op) {
    const out = { results: 0, summed: 0, record: null };
    await moveResults(src, to, out, op);
    out.record = await moveRecord(src, to, op);
    return out;
  }

  // The results rows: those of a fight and arena the account has no row of
  // become its own, IN_CHUNK at a time; the others are summed into the
  // account's. A row of the account's own that is written meanwhile (its
  // arena's results, inserted as the move runs) refuses the chunk on the
  // unique key; its rows are then moved one by one, and the clash summed.
  async function moveResults(src, to, out, op) {
    const rows = await getRows(`${RESULTS}?${src.filter}&select=*&order=id.asc`, op);
    if (!rows.length) return;
    const keyOf = (r) => `${r.event_id}/${r.arena}`;
    const mine = new Map();
    for (const part of chunks([...new Set(rows.map((r) => r.event_id))])) {
      for (const r of await getRows(`${RESULTS}?user_id=eq.${to}&event_id=${inList(part)}&select=*`, op)) mine.set(keyOf(r), r);
    }
    const clash = rows.filter((r) => mine.has(keyOf(r)));
    const rekey = { user_id: to, reservation_id: null };
    for (const part of chunks(rows.filter((r) => !mine.has(keyOf(r))))) {
      const r = await rest('PATCH', `${RESULTS}?id=${inList(part.map((x) => x.id))}&${src.filter}&select=id`, rekey, 'return=representation');
      if (r.ok) {
        if (!Array.isArray(r.data)) throw shape(op, r);
        out.results += r.data.length;
        continue;
      }
      if (r.code !== UNIQUE) throw failure(op, r);
      for (const row of part) {
        const one = await rest('PATCH', `${RESULTS}?id=eq.${row.id}&${src.filter}&select=id`, rekey, 'return=representation');
        if (one.ok) {
          if (!Array.isArray(one.data)) throw shape(op, one);
          out.results += one.data.length;
          continue;
        }
        if (one.code !== UNIQUE) throw failure(op, one);
        const [own] = await getRows(`${RESULTS}?user_id=eq.${to}&event_id=eq.${row.event_id}&arena=eq.${row.arena}&select=*`, op);
        if (!own) throw failure(op, one);
        mine.set(keyOf(row), own);
        clash.push(row);
      }
    }
    for (const row of clash) {
      const own = mine.get(keyOf(row));
      const sum = await sumInto(own, row, src, to, op);
      if (sum) { out.summed++; mine.set(keyOf(row), { ...own, ...sum }); }
    }
  }

  // Two rows of one fight and arena, one player's: the counts added up (each
  // held to its column's limit), credit and final blow either row's, the
  // better rank. The level, the outcome and the arena's player count are
  // the arena's, the same in both. Answers what was written, or null when
  // another move took the row first.
  async function sumInto(own, row, src, to, op) {
    const taken = await take(RESULTS, row.id, src, op);
    if (!taken) return null;
    const sum = {};
    for (const [k, max] of Object.entries(SUMMED)) sum[k] = Math.min(max, num(own[k]) + num(taken[k]));
    sum.kill_credit = own.kill_credit === true || taken.kill_credit === true;
    sum.final_blow = own.final_blow === true || taken.final_blow === true;
    const ranks = [own.rank, taken.rank].filter((v) => Number.isInteger(v) && v > 0);
    if (ranks.length) sum.rank = Math.min(...ranks);
    const w = await rest('PATCH', `${RESULTS}?id=eq.${own.id}&user_id=eq.${to}&select=id`, sum, 'return=representation');
    if (w.ok && Array.isArray(w.data) && w.data.length) return sum;
    await putBack(RESULTS, taken, `event_id,arena,${src.col}`, op);
    throw notWritten(op, w);
  }

  // The record: the account's when it has none, in one update naming its old
  // holder (the carry key, if it held one, goes in the same update); else
  // taken and folded into the account's. An account's record made meanwhile
  // refuses the update on the unique key, and the fold is made instead.
  async function moveRecord(src, to, op) {
    for (let tries = 0; tries < 3; tries++) {
      const [rec] = await getRows(`${RECORDS}?${src.filter}&select=*`, op);
      if (!rec) return null;
      const [own] = await getRows(`${RECORDS}?user_id=eq.${to}&select=*`, op);
      if (!own) {
        const r = await rest('PATCH', `${RECORDS}?id=eq.${rec.id}&${src.filter}&select=id`,
          { user_id: to, reservation_id: null, carry_hash: null, carry_until: null, updated_at: at() }, 'return=representation');
        if (r.ok) {
          if (!Array.isArray(r.data)) throw shape(op, r);
          return r.data.length ? 'moved' : null;
        }
        if (r.code === UNIQUE) continue;
        throw failure(op, r);
      }
      const taken = await take(RECORDS, rec.id, src, op);
      if (!taken) return null;
      const merged = mergeRecords(recordRow(own), recordRow(taken));
      const body = { updated_at: at() };
      for (const k of RECORD_WRITE) body[k] = merged[k];
      const w = await rest('PATCH', `${RECORDS}?id=eq.${own.id}&user_id=eq.${to}&select=id`, body, 'return=representation');
      if (w.ok && Array.isArray(w.data) && w.data.length) return 'merged';
      await putBack(RECORDS, taken, src.col, op);
      throw notWritten(op, w);
    }
    throw failure(op, { status: 409, code: UNIQUE });
  }

  // A row taken for a move: deleted, and answered by the same request, so of
  // two moves only one gets it. null when it was gone already.
  async function take(table, id, src, op) {
    const r = await rest('DELETE', `${table}?id=eq.${id}&${src.filter}&select=*`, undefined, 'return=representation');
    if (!r.ok) throw failure(op, r);
    if (!Array.isArray(r.data)) throw shape(op, r);
    return r.data[0] || null;
  }
  // A row taken for a move whose sum could not be written goes back as it
  // was (under a new id), so that a later move finds it.
  async function putBack(table, row, conflict, op) {
    const body = { ...row };
    delete body.id;
    const r = await rest('POST', `${table}?on_conflict=${conflict}`, body, 'resolution=ignore-duplicates,return=minimal');
    if (!r.ok) report('worldBossMove', failure(`${op} (a row taken for the move could not be put back)`, r));
  }
  const notWritten = (op, w) => (w.ok ? failure(op, { status: w.status, code: Array.isArray(w.data) ? 'no_row' : 'shape' }) : failure(op, w));

  // ---- The retention sweep (7.5) ------------------------------------------------------
  // At boot and once a day (the runtime's timer): no row keeps a snapshot
  // unless it is live and was written in the last 24 hours, and no row
  // keeps results not yet saved for more than 24 hours after they were set.
  // So a row left live by WORLD_BOSS=off, a code revert or a lost lease
  // never keeps a player's data. Results dropped this way could not be
  // written in a whole day, and that is reported (5.10). All three updates
  // are tried; the first failure is thrown after them. Answers how many
  // snapshots and pending results it emptied.
  async function sweep() {
    const cut = enc(iso(now() - KEEP_MS, 'now() - 24 h'));
    const out = { snapshots: 0, pending: 0 };
    let first = null;
    const step = async (path, body, fn) => {
      try { fn(await patchRows(path, body, 'sweep')); } catch (e) { if (!first) first = e; }
    };
    await step(`${EVENTS}?state=neq.live&snapshot=not.is.null&select=id`, { snapshot: null }, (rows) => { out.snapshots += rows.length; });
    await step(`${EVENTS}?snapshot_at=lt.${cut}&snapshot=not.is.null&select=id`, { snapshot: null }, (rows) => { out.snapshots += rows.length; });
    await step(`${EVENTS}?pending_at=lt.${cut}&pending=not.is.null&select=id`, { pending: null }, (rows) => {
      out.pending += rows.length;
      for (const row of rows) report('worldBossPending', new Error(`event ${row.id}: results not saved within 24 hours were dropped`));
    });
    if (first) throw first;
    return out;
  }

  return {
    probe, ensureDays, events, playedDays, claim, setLive, moveSpawn, setState,
    takeLease, refresh, release, finish, clearPending, insertResults, loadRecords, upsertRecords,
    moveGuest, catchUp, setCarry, takeCarry, sweep,
  };
}
