// An in-memory PostgREST for the World Boss suites (Plan S task S16; spec
// 7.2, 7.3, house rule 25).
//
// No suite reaches the live database, so every World Boss read and write is
// tested against this instead. It answers exactly as server.js's sbRest
// does, {ok, status, code, data}, and never throws, so server/worldboss/
// persist.js is handed it in place of sbRest and cannot tell the two apart.
// What it holds is design 7.2's tables, and the two older ones they point
// at, with the rules PostgreSQL itself enforces on them, because those rules
// are what the World Boss's writes depend on:
//   world_boss_events, world_boss_results, world_boss_records
//                 the build 10 migration's three tables, column for column;
//   push_subscriptions, with the migration's four new columns
//                 (nudges, wb_alerts, tz, quiet);
//   name_reservations, and auth_users (auth.users), which PostgREST does
//                 not serve at all: auth_users is only here for the foreign
//                 keys that point at it, so a request for it is a 404, as
//                 it would be on Supabase.
//
// What it does, as PostgREST and PostgreSQL do:
//   GET    filters eq, neq, gt, gte, lt, lte, in.(...), is.null|true|false,
//          each with not. in front; a column filtered twice is both
//          (day=gte.X&day=lte.Y); select=* or a list of columns; order=
//          col.asc|desc[.nullsfirst|.nullslast], comma separated; limit.
//   POST   one object or an array of objects with the same keys
//          (PGRST102 otherwise); Prefer resolution=ignore-duplicates or
//          merge-duplicates with on_conflict=<the columns of one unique
//          key> (the primary key when on_conflict is absent): a duplicate
//          on THAT key is skipped or updated, a duplicate on any other
//          unique key is a 409 23505 (the S15 finding: one POST's
//          on_conflict names one key, so a batch that mixes account and
//          reservation rows cannot be retried as one POST), and a target
//          that is no unique key is a 400 42P10.
//   PATCH  filters, one object; DELETE filters, with the ON DELETE CASCADE
//          of every foreign key here.
//   return=representation answers the rows written (or deleted), the
//          select= columns of them; return=minimal answers no body.
//   A statement is all or nothing: one bad row and no row is written.
//   Errors: NOT NULL 400 23502, CHECK 400 23514, UNIQUE 409 23505,
//          FOREIGN KEY 409 23503, a bad value 400 22P02 / 22007 / 22003,
//          an id written into a GENERATED ALWAYS column 400 428C9, the
//          same row updated twice by one upsert 500 21000, a column the
//          request names that is not there 400 (42703 in a select or a
//          filter, PGRST204 in a body), a table that is not there 404
//          PGRST205.
//   A unique key is NULLS DISTINCT, as a PostgreSQL constraint is: a row
//          whose key holds a null collides with nothing on that key.
//   timestamptz is answered as PostgreSQL's JSON writes it, in UTC with
//          +00:00 and no trailing zeros in the fraction, and only ever read
//          from a string, so a caller that compared the strings it wrote
//          with the strings it read back, or that sent a number for a time,
//          fails here as it would there. The query string is decoded as
//          PostgREST decodes it, a '+' included (it reads as a space), so a
//          time sent with +00:00 unescaped fails here as it would there.
//
// createFakeRest({ migrated = true, now = Date.now } = {}) -> {
//   rest(method, path, body, prefer)   sbRest's signature and answers;
//   tables      { <table>: rows[] }, the rows themselves, for a suite to
//               seed and to read (they are the stored values: times as
//               PostgreSQL writes them);
//   failNext(status, code, match?)   the next call (or the next call whose
//               method and path match match = {method, path: RegExp}) is
//               answered with that failure and changes nothing; status 0
//               answers {status: 0, code: 'network'}, sbRest's timeout;
//   calls       every call as {method, path, body, prefer, status, code,
//               injected};
//   migrate(part = 'all')   applies the build 10 migration: 'tables' (the
//               three tables), 'push' (the four columns, every existing row
//               reading their defaults) or 'all'. With migrated: false the
//               fake starts as production does before it;
//   remove(table, pred)     deletes the rows pred picks, with the cascades,
//               the way an account deletion or the reservation sweep does
//               (auth_users cannot be reached through rest at all).
// }
// Every answer is a fresh copy: nothing a caller is handed is a live row.

const IDENTITY = Symbol('identity');
const NOW = Symbol('now');
const WB_TABLES = ['world_boss_events', 'world_boss_results', 'world_boss_records'];
const PUSH_NEW = ['nudges', 'wb_alerts', 'tz', 'quiet'];

const c = (type, o = {}) => ({ type, notNull: false, def: undefined, ...o });
const between = (v, lo, hi) => v == null || (v >= lo && v <= hi);
const oneOf = (v, list) => v == null || list.includes(v);
const jsonSize = (v) => (v == null ? 0 : JSON.stringify(v).length);

// The tables. Every column, type, NOT NULL, default, CHECK, UNIQUE and FOREIGN
// KEY of the build 10 migration (supabase/migrations/20261023004150_build10_
// world_boss.sql) and of the two older tables, as written there.
const SCHEMA = {
  world_boss_events: {
    cols: {
      id: c('bigint', { notNull: true, def: IDENTITY }),
      day: c('date', { notNull: true }),
      spawn_at: c('timestamptz', { notNull: true }),
      level: c('smallint', { notNull: true }),
      state: c('text', { notNull: true, def: 'scheduled' }),
      started_at: c('timestamptz'), ended_at: c('timestamptz'),
      alert_sent_at: c('timestamptz'), mega_alert_sent_at: c('timestamptz'), moved_at: c('timestamptz'),
      owner_boot: c('text'),
      snapshot: c('jsonb'), snapshot_at: c('timestamptz'),
      pending: c('jsonb'), pending_at: c('timestamptz'),
      arenas: c('smallint', { def: 0 }), peak_players: c('smallint', { def: 0 }),
      created_at: c('timestamptz', { def: NOW }),
    },
    unique: [['id'], ['day']],
    checks: [
      (r) => between(r.level, 1, 5),
      (r) => oneOf(r.state, ['scheduled', 'live', 'finishing', 'ended', 'missed', 'cancelled']),
      (r) => r.owner_boot == null || (r.owner_boot.length >= 8 && r.owner_boot.length <= 40),
      (r) => jsonSize(r.snapshot) <= 65536,
      (r) => jsonSize(r.pending) <= 65536,
      (r) => between(r.arenas, 0, 6),
      (r) => between(r.peak_players, 0, 300),
    ],
    fks: [],
  },
  world_boss_results: {
    cols: {
      id: c('bigint', { notNull: true, def: IDENTITY }),
      event_id: c('bigint', { notNull: true }),
      arena: c('smallint'),
      user_id: c('uuid'),
      reservation_id: c('bigint'),
      level: c('smallint'),
      mega: c('boolean', { notNull: true }),
      outcome: c('text'),
      damage: c('int'),
      share_bp: c('smallint'),
      kill_credit: c('boolean', { notNull: true }),
      final_blow: c('boolean', { notNull: true }),
      shots: c('int', { notNull: true, def: 0 }), hits: c('int', { notNull: true, def: 0 }),
      weak_hits: c('int', { notNull: true, def: 0 }), volleys: c('int', { notNull: true, def: 0 }),
      minions: c('int', { notNull: true, def: 0 }), deaths: c('int', { notNull: true, def: 0 }),
      seconds_in: c('smallint'),
      rank: c('smallint'),
      players: c('smallint'),
      created_at: c('timestamptz', { def: NOW }),
    },
    unique: [['id'], ['event_id', 'arena', 'user_id'], ['event_id', 'arena', 'reservation_id']],
    checks: [
      (r) => between(r.arena, 1, 6),
      (r) => between(r.level, 1, 5),
      (r) => oneOf(r.outcome, ['defeated', 'escaped']),
      (r) => between(r.damage, 0, 100000000),
      (r) => between(r.share_bp, 0, 10000),
      (r) => ['shots', 'hits', 'weak_hits', 'volleys', 'minions', 'deaths'].every((k) => between(r[k], 0, 100000)),
      (r) => between(r.seconds_in, 0, 1200),
      (r) => between(r.rank, 1, 50),
      (r) => between(r.players, 1, 50),
      (r) => [r.user_id, r.reservation_id].filter((v) => v != null).length === 1,
    ],
    fks: [
      { col: 'event_id', table: 'world_boss_events' },
      { col: 'user_id', table: 'auth_users' },
      { col: 'reservation_id', table: 'name_reservations' },
    ],
  },
  world_boss_records: {
    cols: {
      id: c('bigint', { notNull: true, def: IDENTITY }),
      user_id: c('uuid'),
      reservation_id: c('bigint'),
      joined: c('int', { def: 0 }), kills: c('int', { def: 0 }),
      kills_l1: c('int', { def: 0 }), kills_l2: c('int', { def: 0 }), kills_l3: c('int', { def: 0 }),
      kills_l4: c('int', { def: 0 }), kills_l5: c('int', { def: 0 }),
      mega_kills: c('int', { def: 0 }), final_blows: c('int', { def: 0 }),
      best_damage: c('int', { def: 0 }), weak_hits: c('int', { def: 0 }),
      volleys: c('int', { def: 0 }), minions: c('int', { def: 0 }),
      streak: c('smallint', { def: 0 }), best_streak: c('smallint', { def: 0 }),
      last_day: c('date'),
      best_level: c('smallint', { def: 0 }),
      achievements: c('jsonb'),
      last_event_id: c('bigint'),
      carry_hash: c('text'), carry_until: c('timestamptz'),
      updated_at: c('timestamptz', { def: NOW }),
    },
    unique: [['id'], ['user_id'], ['reservation_id']],
    checks: [
      (r) => between(r.best_level, 0, 5),
      (r) => r.achievements == null
        || (typeof r.achievements === 'object' && !Array.isArray(r.achievements) && jsonSize(r.achievements) <= 2048),
      (r) => [r.user_id, r.reservation_id].filter((v) => v != null).length === 1,
    ],
    fks: [
      { col: 'user_id', table: 'auth_users' },
      { col: 'reservation_id', table: 'name_reservations' },
    ],
  },
  push_subscriptions: {
    cols: {
      id: c('bigint', { notNull: true, def: IDENTITY }),
      user_id: c('uuid', { notNull: true }),
      endpoint: c('text', { notNull: true }),
      sub: c('jsonb', { notNull: true }),
      created_at: c('timestamptz', { notNull: true, def: NOW }),
      last_seen_at: c('timestamptz', { notNull: true, def: NOW }),
      platform: c('text', { notNull: true, def: 'web' }),
      nudges: c('boolean', { notNull: true, def: true, build10: true }),
      wb_alerts: c('boolean', { notNull: true, def: false, build10: true }),
      tz: c('text', { build10: true }),
      quiet: c('boolean', { notNull: true, def: true, build10: true }),
    },
    unique: [['id'], ['endpoint']],
    checks: [
      (r) => oneOf(r.platform, ['web', 'android', 'ios']),
      (r) => r.tz == null || /^[A-Za-z0-9_+/-]{3,64}$/.test(r.tz),
    ],
    fks: [{ col: 'user_id', table: 'auth_users' }],
  },
  name_reservations: {
    cols: {
      id: c('bigint', { notNull: true, def: IDENTITY }),
      name: c('text', { notNull: true }),
      name_key: c('text', { notNull: true }),
      secret_hash: c('text'),
      user_id: c('uuid'),
      linked: c('boolean', { notNull: true, def: false }),
      created_at: c('timestamptz', { notNull: true, def: NOW }),
      last_seen_at: c('timestamptz', { notNull: true, def: NOW }),
      reused: c('boolean', { notNull: true, def: false }),
    },
    unique: [['id'], ['name_key'], ['secret_hash'], ['user_id']],
    checks: [
      (r) => r.name == null || (r.name.length >= 3 && r.name.length <= 16),
      (r) => (r.secret_hash == null) !== (r.user_id == null),
    ],
    fks: [{ col: 'user_id', table: 'auth_users' }],
  },
  auth_users: {
    cols: { id: c('uuid', { notNull: true }) },
    unique: [['id']],
    checks: [],
    fks: [],
    hidden: true,
  },
};

// Every foreign key here is ON DELETE CASCADE.
const CASCADES = [];
for (const [name, t] of Object.entries(SCHEMA)) for (const fk of t.fks) CASCADES.push({ from: name, col: fk.col, to: fk.table });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const INT_RANGE = { smallint: [-32768, 32767], int: [-2147483648, 2147483647], bigint: [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER] };

class Refusal {
  constructor(status, code, message) { this.status = status; this.code = code; this.message = message; }
}
const refuse = (status, code, message) => { throw new Refusal(status, code, message); };
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// A time as PostgreSQL's JSON writes a timestamptz in a UTC session.
function pgTime(ms) {
  const [main, frac] = new Date(ms).toISOString().slice(0, -1).split('.');
  const f = (frac || '').replace(/0+$/, '');
  return `${main}${f ? `.${f}` : ''}+00:00`;
}
function realDay(s) {
  const m = DAY.exec(s);
  if (!m) return false;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === s;
}

// A value from a body (JSON) into the column's stored form, or a refusal.
function store(col, name, v) {
  if (v === null) return null;
  switch (col.type) {
    case 'smallint': case 'int': case 'bigint': {
      const n = typeof v === 'string' && /^-?[0-9]+$/.test(v) ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isInteger(n)) refuse(400, '22P02', `invalid input syntax for type ${col.type}: ${JSON.stringify(v)} (${name})`);
      const [lo, hi] = INT_RANGE[col.type];
      if (n < lo || n > hi) refuse(400, '22003', `value out of range for type ${col.type} (${name})`);
      return n;
    }
    case 'boolean':
      if (v === true || v === 'true') return true;
      if (v === false || v === 'false') return false;
      return refuse(400, '22P02', `invalid input syntax for type boolean (${name})`);
    case 'text':
      if (typeof v !== 'string') refuse(400, '22P02', `a text column takes a string here (${name})`);
      return v;
    case 'uuid':
      if (typeof v !== 'string' || !UUID.test(v)) refuse(400, '22P02', `invalid input syntax for type uuid (${name})`);
      return v.toLowerCase();
    case 'date':
      if (typeof v !== 'string' || !realDay(v)) refuse(400, '22007', `invalid input syntax for type date (${name})`);
      return v;
    case 'timestamptz': {
      const t = typeof v === 'string' ? Date.parse(v) : NaN;
      if (!Number.isFinite(t)) refuse(400, '22007', `invalid input syntax for type timestamp with time zone (${name})`);
      return pgTime(t);
    }
    case 'jsonb':
      return clone(v);
    default:
      return refuse(500, 'XX000', `fake-rest: no type ${col.type}`);
  }
}

// A value from a query string, as the column compares it: numbers, times as
// milliseconds, everything else as its stored string.
function operand(col, name, raw) {
  switch (col.type) {
    case 'smallint': case 'int': case 'bigint':
      if (!/^-?[0-9]+$/.test(raw)) refuse(400, '22P02', `invalid input syntax for type ${col.type}: "${raw}" (${name})`);
      return Number(raw);
    case 'boolean':
      if (raw !== 'true' && raw !== 'false') refuse(400, '22P02', `invalid input syntax for type boolean: "${raw}" (${name})`);
      return raw === 'true';
    case 'uuid':
      if (!UUID.test(raw)) refuse(400, '22P02', `invalid input syntax for type uuid: "${raw}" (${name})`);
      return raw.toLowerCase();
    case 'date':
      if (!realDay(raw)) refuse(400, '22007', `invalid input syntax for type date: "${raw}" (${name})`);
      return raw;
    case 'timestamptz': {
      const t = Date.parse(raw);
      if (!Number.isFinite(t)) refuse(400, '22007', `invalid input syntax for type timestamp with time zone: "${raw}" (${name})`);
      return t;
    }
    case 'text':
      return raw;
    default:
      return refuse(400, '42883', `operator does not exist for ${col.type} (${name})`);
  }
}
const comparable = (col, v) => (v == null ? null : col.type === 'timestamptz' ? Date.parse(v) : v);
function cmp(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

// The items of in.(a,b,"c,d"): a double-quoted item may hold a comma.
function inItems(list) {
  const out = [];
  let cur = '', quoted = false, i = 0;
  for (; i < list.length; i++) {
    const ch = list[i];
    if (quoted) {
      if (ch === '\\' && i + 1 < list.length) cur += list[++i];
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// One column filter, col=[not.]op.value, as a row test answering true, false
// or null (SQL's unknown, which a WHERE drops, negated or not).
function filterOf(t, name, expr) {
  const col = t.cols[name];
  if (!col || (col.build10 && !t.migratedPush)) refuse(400, '42703', `column ${name} does not exist`);
  let e = expr, neg = false;
  if (e.startsWith('not.')) { neg = true; e = e.slice(4); }
  const dot = e.indexOf('.');
  if (dot < 1) refuse(400, 'PGRST100', `failed to parse filter (${name}=${expr})`);
  const op = e.slice(0, dot), raw = e.slice(dot + 1);
  let test;
  if (op === 'is') {
    if (raw === 'null') test = (v) => v == null;
    else if (raw === 'true' || raw === 'false') test = (v) => (v == null ? false : v === (raw === 'true'));
    else refuse(400, 'PGRST100', `failed to parse filter (${name}=${expr})`);
  } else if (op === 'in') {
    if (!raw.startsWith('(') || !raw.endsWith(')')) refuse(400, 'PGRST100', `failed to parse filter (${name}=${expr})`);
    const items = inItems(raw.slice(1, -1)).map((x) => operand(col, name, x));
    test = (v) => (v == null ? null : items.some((x) => cmp(comparable(col, v), x) === 0));
  } else if (['eq', 'neq', 'gt', 'gte', 'lt', 'lte'].includes(op)) {
    if (col.type === 'jsonb') refuse(400, '42883', `operator does not exist: jsonb ${op} (${name})`);
    const x = operand(col, name, raw);
    const want = { eq: (k) => k === 0, neq: (k) => k !== 0, gt: (k) => k > 0, gte: (k) => k >= 0, lt: (k) => k < 0, lte: (k) => k <= 0 }[op];
    test = (v) => (v == null ? null : want(cmp(comparable(col, v), x)));
  } else refuse(400, 'PGRST100', `unknown operator ${op} (${name}=${expr})`);
  return (row) => {
    const r = test(row[name]);
    if (r === null) return null;
    return neg ? !r : r;
  };
}

function parsePrefer(prefer) {
  const p = {};
  if (typeof prefer === 'string') {
    for (const part of prefer.split(',')) {
      const [k, v] = part.split('=').map((s) => s.trim());
      if (k) p[k] = v;
    }
  }
  return p;
}

export function createFakeRest({ migrated = true, now = () => Date.now() } = {}) {
  const tables = {};
  for (const name of Object.keys(SCHEMA)) tables[name] = [];
  const present = new Set(Object.keys(SCHEMA).filter((n) => migrated || !WB_TABLES.includes(n)));
  // push_subscriptions' new columns: a flag on the table, read by filters too.
  const pushT = SCHEMA.push_subscriptions;
  const state = { migratedPush: !!migrated };
  const seq = {};
  for (const name of Object.keys(SCHEMA)) seq[name] = 0;
  const calls = [];
  const injected = [];

  const tableView = (name) => {
    const t = SCHEMA[name];
    return { ...t, name, migratedPush: name === 'push_subscriptions' ? state.migratedPush : true };
  };
  const liveCols = (t) => Object.keys(t.cols).filter((k) => !(t.cols[k].build10 && !t.migratedPush));

  function tableOf(raw) {
    const name = decodeURIComponent(raw);
    const t = SCHEMA[name];
    if (!t || t.hidden || !present.has(name)) refuse(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);
    return tableView(name);
  }

  function project(t, rows, select) {
    if (select === undefined || select === '*') return rows.map((r) => clone(r));
    const cols = select.split(',').map((s) => s.trim()).filter(Boolean);
    for (const k of cols) if (!liveCols(t).includes(k)) refuse(400, '42703', `column ${t.name}.${k} does not exist`);
    return rows.map((r) => Object.fromEntries(cols.map((k) => [k, clone(r[k])])));
  }

  function where(t, params) {
    const tests = [];
    for (const [k, v] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
      tests.push(filterOf(t, k, v));
    }
    return (row) => tests.every((f) => f(row) === true);
  }

  // NOT NULL, then CHECK, on a whole row about to be stored.
  function vet(t, row) {
    for (const k of liveCols(t)) if (t.cols[k].notNull && row[k] == null) refuse(400, '23502', `null value in column "${k}" of relation "${t.name}" violates not-null constraint`);
    t.checks.forEach((f, i) => { if (!f(row)) refuse(400, '23514', `new row for relation "${t.name}" violates check constraint ${i + 1}`); });
  }
  const keyOf = (row, key) => (key.some((k) => row[k] == null) ? null : JSON.stringify(key.map((k) => row[k])));
  const sameKey = (a, b) => a.length === b.length && a.every((k) => b.includes(k));

  // Foreign keys of rows inserted or whose key columns changed, checked at the
  // end of the statement against what the statement leaves.
  function checkFks(t, rows, world) {
    for (const row of rows) {
      for (const fk of t.fks) {
        const v = row[fk.col];
        if (v == null) continue;
        if (!world[fk.table].some((r) => r.id === v)) refuse(409, '23503', `insert or update on table "${t.name}" violates foreign key constraint on ${fk.col}`);
      }
    }
  }

  // Deletes rows and everything that cascades from them, in `world`.
  function cascadeDelete(world, name, doomed) {
    if (!doomed.length) return;
    const gone = new Set(doomed);
    world[name] = world[name].filter((r) => !gone.has(r));
    const ids = new Set(doomed.map((r) => r.id));
    for (const k of CASCADES) {
      if (k.to !== name) continue;
      cascadeDelete(world, k.from, world[k.from].filter((r) => r[k.col] != null && ids.has(r[k.col])));
    }
  }

  function commit(world) {
    for (const name of Object.keys(tables)) tables[name].splice(0, tables[name].length, ...world[name]);
  }
  const worldCopy = () => {
    const w = {};
    for (const name of Object.keys(tables)) w[name] = tables[name].map((r) => ({ ...r }));
    return w;
  };

  function bodyKeys(t, obj) {
    for (const k of Object.keys(obj)) if (!liveCols(t).includes(k)) refuse(400, 'PGRST204', `Could not find the '${k}' column of '${t.name}' in the schema cache`);
    if (Object.prototype.hasOwnProperty.call(obj, 'id') && obj.id !== null && t.cols.id && t.cols.id.def === IDENTITY) refuse(400, '428C9', `cannot insert a non-DEFAULT value into column "id"`);
  }

  function doGet(t, params) {
    let rows = tables[t.name].filter(where(t, params));
    const order = params.get('order');
    if (order) {
      const keys = order.split(',').map((s) => {
        const [k, dir = 'asc', nulls] = s.split('.');
        if (!liveCols(t).includes(k)) refuse(400, '42703', `column ${t.name}.${k} does not exist`);
        return { k, desc: dir === 'desc', nullsFirst: nulls ? nulls === 'nullsfirst' : dir === 'desc' };
      });
      rows = rows.slice().sort((a, b) => {
        for (const o of keys) {
          const x = comparable(t.cols[o.k], a[o.k]), y = comparable(t.cols[o.k], b[o.k]);
          if (x == null || y == null) {
            if (x == null && y == null) continue;
            return (x == null) === o.nullsFirst ? -1 : 1;
          }
          const d = cmp(x, y);
          if (d) return o.desc ? -d : d;
        }
        return 0;
      });
    }
    const limit = params.get('limit');
    if (limit !== null) {
      if (!/^[0-9]+$/.test(limit)) refuse(400, 'PGRST100', `limit is a whole number`);
      rows = rows.slice(0, Number(limit));
    }
    return { status: 200, data: project(t, rows, params.get('select') || undefined) };
  }

  function doPost(t, params, body, p) {
    const list = Array.isArray(body) ? body : [body];
    if (!list.length) return { status: 201, data: p.return === 'representation' ? [] : null };
    if (list.some((o) => !o || typeof o !== 'object' || Array.isArray(o))) refuse(400, 'PGRST102', 'the body is an object or an array of objects');
    const keys = Object.keys(list[0]).sort().join(',');
    if (list.some((o) => Object.keys(o).sort().join(',') !== keys)) refuse(400, 'PGRST102', 'All object keys must match');
    for (const o of list) bodyKeys(t, o);
    const res = p.resolution;
    if (res && res !== 'ignore-duplicates' && res !== 'merge-duplicates') refuse(400, 'PGRST122', `unknown resolution ${res}`);
    let target = null;
    const oc = params.get('on_conflict');
    if (oc !== null) {
      target = oc.split(',').map((s) => s.trim());
      for (const k of target) if (!liveCols(t).includes(k)) refuse(400, '42703', `column ${k} does not exist`);
      if (!t.unique.some((u) => sameKey(u, target))) refuse(400, '42P10', 'there is no unique or exclusion constraint matching the ON CONFLICT specification');
    } else if (res) target = ['id'];
    const world = worldCopy();
    const rows = world[t.name];
    const written = [], fkRows = [], touched = new Set();
    for (const o of list) {
      const row = {};
      for (const k of liveCols(t)) {
        const col = t.cols[k];
        if (Object.prototype.hasOwnProperty.call(o, k)) row[k] = store(col, k, o[k]);
        else if (col.def === IDENTITY) row[k] = null;
        else if (col.def === NOW) row[k] = pgTime(now());
        else row[k] = col.def === undefined ? null : col.def;
      }
      if (t.cols.id && t.cols.id.def === IDENTITY && row.id == null) row.id = ++seq[t.name];
      vet(t, row);
      const tk = res && target ? keyOf(row, target) : null;
      const hit = tk !== null ? rows.find((r) => keyOf(r, target) === tk) : null;
      if (hit) {
        if (res === 'ignore-duplicates') continue;
        if (touched.has(hit)) refuse(500, '21000', 'ON CONFLICT DO UPDATE command cannot affect row a second time');
        const before = { ...hit };
        for (const k of Object.keys(o)) if (k !== 'id') hit[k] = row[k];
        vet(t, hit);
        for (const u of t.unique) {
          if (sameKey(u, target)) continue;
          const kk = keyOf(hit, u);
          if (kk !== null && rows.some((r) => r !== hit && keyOf(r, u) === kk)) refuse(409, '23505', `duplicate key value violates unique constraint (${u.join(', ')})`);
        }
        if (t.fks.some((fk) => hit[fk.col] !== before[fk.col])) fkRows.push(hit);
        touched.add(hit);
        written.push(hit);
        continue;
      }
      for (const u of t.unique) {
        const kk = keyOf(row, u);
        if (kk !== null && rows.some((r) => keyOf(r, u) === kk)) refuse(409, '23505', `duplicate key value violates unique constraint (${u.join(', ')})`);
      }
      rows.push(row);
      touched.add(row);
      fkRows.push(row);
      written.push(row);
    }
    checkFks(t, fkRows, world);
    commit(world);
    return { status: 201, data: p.return === 'representation' ? project(t, written, params.get('select') || undefined) : null };
  }

  function doPatch(t, params, body, p) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'PGRST102', 'a PATCH body is one object');
    bodyKeys(t, body);
    const vals = {};
    for (const k of Object.keys(body)) vals[k] = store(t.cols[k], k, body[k]);
    const world = worldCopy();
    const rows = world[t.name];
    const match = where(t, params);
    const hit = rows.filter(match);
    for (const r of hit) {
      Object.assign(r, vals);
      vet(t, r);
    }
    for (const r of hit) {
      for (const u of t.unique) {
        const kk = keyOf(r, u);
        if (kk !== null && rows.some((x) => x !== r && keyOf(x, u) === kk)) refuse(409, '23505', `duplicate key value violates unique constraint (${u.join(', ')})`);
      }
    }
    if (t.fks.some((fk) => Object.prototype.hasOwnProperty.call(vals, fk.col))) checkFks(t, hit, world);
    commit(world);
    if (p.return === 'representation') return { status: 200, data: project(t, hit, params.get('select') || undefined) };
    return { status: 204, data: null };
  }

  function doDelete(t, params, p) {
    const world = worldCopy();
    const doomed = world[t.name].filter(where(t, params));
    const shown = p.return === 'representation' ? project(t, doomed, params.get('select') || undefined) : null;
    cascadeDelete(world, t.name, doomed);
    commit(world);
    return shown ? { status: 200, data: shown } : { status: 204, data: null };
  }

  function handle(method, path, body, prefer) {
    if (typeof path !== 'string' || !path.startsWith('/')) refuse(400, 'PGRST100', 'a path starts with /');
    const q = path.indexOf('?');
    const t = tableOf(q < 0 ? path.slice(1) : path.slice(1, q));
    // PostgREST decodes the query string as a form does: %XX, and '+' as a space.
    const params = new URLSearchParams(q < 0 ? '' : path.slice(q + 1));
    const p = parsePrefer(prefer);
    if (method === 'GET') return doGet(t, params);
    if (method === 'POST') return doPost(t, params, body, p);
    if (method === 'PATCH') return doPatch(t, params, body, p);
    if (method === 'DELETE') return doDelete(t, params, p);
    return refuse(405, 'PGRST117', `unsupported method ${method}`);
  }

  async function rest(method, path, body, prefer) {
    // A turn of the event loop, as a real request takes: two callers racing
    // each other interleave at every request, as two processes would.
    await null;
    const call = { method, path, body: undefined, prefer: prefer || null, status: 0, code: null, injected: false };
    calls.push(call);
    let sent;
    try { sent = clone(body); }
    catch { call.code = 'body'; return { ok: false, status: 0, code: 'body', data: null }; }
    call.body = clone(sent);
    const i = injected.findIndex((f) => !f.match
      || ((!f.match.method || f.match.method === method) && (!f.match.path || f.match.path.test(path))));
    if (i >= 0) {
      const [f] = injected.splice(i, 1);
      call.injected = true;
      call.status = f.status;
      if (f.status === 0) { call.code = 'network'; return { ok: false, status: 0, code: 'network', data: null }; }
      call.code = f.code == null ? null : f.code;
      return { ok: false, status: f.status, code: call.code, data: { code: call.code, details: null, hint: null, message: 'injected by the suite' } };
    }
    try {
      const out = handle(method, path, sent, prefer);
      call.status = out.status;
      return { ok: true, status: out.status, code: null, data: out.data };
    } catch (e) {
      const r = e instanceof Refusal ? e : new Refusal(500, 'XX000', `fake-rest fault: ${(e && e.stack) || e}`);
      call.status = r.status;
      call.code = r.code;
      return { ok: false, status: r.status, code: r.code, data: { code: r.code, details: null, hint: null, message: r.message } };
    }
  }

  function failNext(status, code = null, match = null) {
    if (!Number.isInteger(status) || status < 0) throw new RangeError(`failNext: status is 0 (no answer) or an HTTP status, not ${status}`);
    injected.push({ status, code, match });
  }

  function migrate(part = 'all') {
    if (!['all', 'tables', 'push'].includes(part)) throw new RangeError(`migrate: 'all', 'tables' or 'push', not ${part}`);
    if (part !== 'push') for (const n of WB_TABLES) present.add(n);
    if (part !== 'tables' && !state.migratedPush) {
      state.migratedPush = true;
      // ADD COLUMN with a constant default: every existing row reads it.
      for (const r of tables.push_subscriptions) for (const k of PUSH_NEW) if (!(k in r)) r[k] = pushT.cols[k].def === undefined ? null : pushT.cols[k].def;
    }
  }

  function remove(name, pred) {
    if (!SCHEMA[name]) throw new RangeError(`remove: no table ${name}`);
    const world = worldCopy();
    cascadeDelete(world, name, world[name].filter((r) => pred(r)));
    commit(world);
  }

  return { rest, tables, failNext, calls, migrate, remove };
}
