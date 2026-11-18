// A whole mock Supabase on one local port, for the suites and tools that run
// the REAL server.js with the World Boss on (Plan S task S23; spec 7.2, 7.6,
// house rule 25). No suite reaches the live database.
//
// startWbMockDb({ port = 0, users = {}, migrated = true, now }) ->
//   Promise<{ url, port, fake, extra, requests, close() }>
//   url        what SUPABASE_URL is set to (http://127.0.0.1:<port>);
//   fake       test/wb/fake-rest.mjs's createFakeRest, which answers every
//              request to its tables (the three World Boss tables,
//              push_subscriptions and name_reservations) exactly as
//              PostgREST and PostgreSQL would: a suite seeds and reads its
//              rows through fake.tables, fake.rest and fake.migrate;
//   extra      { <table>: rows[] } for every other table server.js reads or
//              writes (profiles, blocks, name_reports, friendships, ...):
//              a plain in-memory store that keeps what is written and
//              answers a GET with the rows its eq / neq / in / is / gt /
//              gte / lt / lte filters pick, so a zero-row probe is 200 []
//              and a report or a block lands somewhere a suite can see;
//   requests   every request as { method, path, body, at } (body parsed,
//              or null), for a suite that must see a write go out and when
//              (the SIGTERM release);
//   close()    stops the server.
// `users` maps a bearer token to { id, isGuest }: the mock GoTrue answers
// /auth/v1/user for that token with { id, is_anonymous: isGuest }, any other
// token with 401. Each account gets a profiles row, so it can be reported and
// blocked. Ids are synthetic only (00000000-0000-4000-8000-0000000000NN, rule
// 27). `migrated: false` starts the fake as production stands before the
// build 10 migration (the World Boss's migration_missing).
//
// Its consumers: test/wb_wire.mjs (S23), test/wb_load.mjs (S25),
// tools/worldboss/stand.mjs --real (Plan C's C24) and Plan R's simulator
// check.
import http from 'node:http';
import { createFakeRest } from '../wb/fake-rest.mjs';

const FAKE_TABLES = new Set(['world_boss_events', 'world_boss_results', 'world_boss_records', 'push_subscriptions', 'name_reservations']);

// One PostgREST filter value against one stored value, as text (every value
// a suite compares here is an id, a key or an ISO time, all of which compare
// as text). Unknown operators keep the row, so a query this does not model
// reads as "no filter" rather than as an error.
function matches(v, spec) {
  let neg = false;
  let f = spec;
  if (f.startsWith('not.')) { neg = true; f = f.slice(4); }
  const dot = f.indexOf('.');
  const op = dot < 0 ? f : f.slice(0, dot);
  const arg = dot < 0 ? '' : decodeURIComponent(f.slice(dot + 1));
  const s = v == null ? null : String(v);
  let r;
  if (op === 'eq') r = s === arg;
  else if (op === 'neq') r = s !== arg;
  else if (op === 'is') r = arg === 'null' ? v == null : arg === 'true' ? v === true : arg === 'false' ? v === false : true;
  else if (op === 'in') r = arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')).includes(s);
  else if (op === 'gt') r = s !== null && s > arg;
  else if (op === 'gte') r = s !== null && s >= arg;
  else if (op === 'lt') r = s !== null && s < arg;
  else if (op === 'lte') r = s !== null && s <= arg;
  else return true;
  return neg ? !r : r;
}
const CONTROL = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'or', 'and', 'columns']);
function picks(row, params) {
  for (const [k, v] of params) {
    if (CONTROL.has(k)) continue;
    if (!matches(row[k], v)) return false;
  }
  return true;
}

export async function startWbMockDb({ port = 0, users = {}, migrated = true, now } = {}) {
  const fake = createFakeRest(now ? { migrated, now } : { migrated });
  const extra = { profiles: [] };
  for (const u of Object.values(users)) {
    if (u && typeof u.id === 'string') extra.profiles.push({ id: u.id, callsign: null, callsign_key: null, friend_code: null, progression: null, progression_version: 0 });
  }
  const requests = [];

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const u = new URL(req.url, 'http://x');
      let sent = null;
      try { sent = raw ? JSON.parse(raw) : null; } catch { sent = null; }
      requests.push({ method: req.method, path: req.url, body: sent, at: Date.now() });
      const json = (v, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(v === undefined ? '' : JSON.stringify(v)); };
      try {
        if (u.pathname === '/auth/v1/health') return json({ name: 'GoTrue' });
        if (u.pathname === '/auth/v1/user') {
          const who = users[String(req.headers.authorization || '').replace(/^Bearer /, '')];
          return who ? json({ id: who.id, aud: 'authenticated', is_anonymous: who.isGuest === true }) : json({ message: 'invalid token' }, 401);
        }
        if (!u.pathname.startsWith('/rest/v1/')) return json({ message: 'not found' }, 404);
        const table = u.pathname.slice('/rest/v1/'.length);
        let body;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { return json({ code: 'PGRST102', message: 'bad json' }, 400); }
        if (FAKE_TABLES.has(table)) {
          const r = await fake.rest(req.method, req.url.slice('/rest/v1'.length), body, req.headers.prefer);
          if (r.status === 0) { req.socket.destroy(); return undefined; }
          res.writeHead(r.status, { 'Content-Type': 'application/json' });
          return res.end(r.data == null ? '' : JSON.stringify(r.data));
        }
        // Every other table: kept as written.
        const rows = extra[table] || (extra[table] = []);
        const params = [...u.searchParams.entries()];
        const representation = /return=representation/.test(String(req.headers.prefer || ''));
        if (req.method === 'GET' || req.method === 'HEAD') {
          let got = rows.filter((r) => picks(r, params));
          const lim = Number(u.searchParams.get('limit'));
          if (Number.isInteger(lim) && lim >= 0) got = got.slice(0, lim);
          return json(got);
        }
        if (req.method === 'POST') {
          const add = (Array.isArray(body) ? body : [body]).filter((r) => r && typeof r === 'object').map((r) => ({ ...r }));
          rows.push(...add);
          return representation ? json(add, 201) : json(undefined, 201);
        }
        if (req.method === 'PATCH') {
          const hit = rows.filter((r) => picks(r, params));
          for (const r of hit) Object.assign(r, body || {});
          return representation ? json(hit.map((r) => ({ ...r }))) : json(undefined, 204);
        }
        if (req.method === 'DELETE') {
          const gone = rows.filter((r) => picks(r, params));
          extra[table] = rows.filter((r) => !gone.includes(r));
          return representation ? json(gone) : json(undefined, 204);
        }
        return json({ message: 'method' }, 405);
      } catch (e) {
        return json({ message: String((e && e.message) || e) }, 500);
      }
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const at = server.address().port;
  return {
    url: `http://127.0.0.1:${at}`,
    port: at,
    fake,
    extra,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
