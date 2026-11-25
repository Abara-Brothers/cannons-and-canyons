// wb_push: push plumbing for build 10 (Plan S task S20; spec 7.6, 8.1, 8.2,
// 8.4; the plan's R10).
//
// Three things change in the push path, and each one is held here:
//   1. ONE DEVICE-LEVEL SEND. sendToDevice(row, payload, {ttl, tag}) is
//      extracted from pushToUser, with a per-send expiry on every transport
//      (web push TTL, FCM android.ttl, APNs apns-expiration), and answers
//      'ok', 'dead' or 'error' without ever throwing. pushToUser stays a thin
//      wrapper over it with exactly today's values: web push's own default
//      TTL, APNs now + 600 and no FCM ttl.
//   2. NUDGES KEPT APART FROM WORLD BOSS ALERTS. A pushSub carries kinds,
//      tz and quiet; the engine keeps the seat copy and answers pushOk only
//      for nudges, and answers wbPushOk for World Boss alerts. pushToUser's
//      read skips nudges=false rows, but only once the column probe has seen
//      the build 10 columns: before the migration PostgREST would refuse the
//      filter, and every stored turn nudge and squad invite would silently
//      stop (7.6). Before the migration a pushSub that turns nudges off
//      writes no row, and the upsert body is today's.
//   3. pushPrefs. A device's kinds, quiet and tz are read back and changed by
//      endpoint or token AND the asking socket's own account; turning nudges
//      off clears the seat copies at once, both off deletes the row, another
//      account's device is not_found, and before the columns it is
//      unavailable.
//
// SELF-HOSTED. Two real servers are spawned on free ports: one against a
// database before the build 10 migration and one after it. Each database is
// test/wb/fake-rest.mjs (the in-memory PostgREST every World Boss suite uses,
// with push_subscriptions and its four new columns) served over HTTP, beside
// a mock GoTrue and the few social tables a squad invite reads. FCM, both
// Apple hosts and the web push inbox are local mocks reached through the
// existing env seams (FCM_OAUTH_URL, FCM_API_BASE, APNS_HOST,
// APNS_FALLBACK_HOST, PUSH_EXTRA_HOSTS). Nothing here can reach production,
// Apple or Google (house rule 25). Every id is the synthetic shape (rule 27).
//
// The expiry case runs server.js's own sendToDevice and the senders it calls,
// read out of server.js by their declarations (as wb_recovery reads sbRest):
// server.js exports nothing and binds a port on import, and nothing in this
// build calls sendToDevice with a ttl yet (the World Boss alerts do, later).
// The same senders are then driven end to end through the real servers by a
// turn nudge, which reaches them only through sendToDevice.
import http from 'node:http';
import https from 'node:https';
import http2 from 'node:http2';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import webpushLib from 'web-push';
import { makeSuite } from './wb/kit.mjs';
import { createFakeRest } from './wb/fake-rest.mjs';
import { webPushHostAllowed } from '../server/push-hosts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = makeSuite('wb_push');
const { ok, eq, near } = t;

// ---- the cast (synthetic ids only: house rule 27) ----------------------------
const ANN = '00000000-0000-4000-8000-0000000000b1';   // before: a turn nudge and a squad invite
const BOB = '00000000-0000-4000-8000-0000000000b2';   // before: invites Ann to his squad
const DAN = '00000000-0000-4000-8000-0000000000b3';   // after: unseated pushSub, pushPrefs
const EVE = '00000000-0000-4000-8000-0000000000b4';   // after: a nudge past the filter, a World Boss-only opt-in
const FAY = '00000000-0000-4000-8000-0000000000b5';   // after: nudges off clears her seat copy
const GUS = '00000000-0000-4000-8000-0000000000b6';   // before: a World Boss-only opt-in writes no row
const HAL = '00000000-0000-4000-8000-0000000000b7';   // after: another account, asking about Dan's device
const TOKENS = { 'tok-ann': ANN, 'tok-bob': BOB, 'tok-dan': DAN, 'tok-eve': EVE, 'tok-fay': FAY, 'tok-gus': GUS, 'tok-hal': HAL };
const profile = (id, callsign, code) => ({ id, callsign, callsign_key: callsign.toLowerCase(), friend_code: code, callsign_set_at: '2026-01-01T00:00:00.000Z' });
const PROFILES = { [ANN]: profile(ANN, 'Ridge Hammer', 'AAAA22'), [BOB]: profile(BOB, 'Stone Falcon', 'BBBB33') };
const FRIENDS = [[ANN, BOB]];

// ---- the transports' keys ---------------------------------------------------
const TEAM = 'ABCDE12345', KID = 'KEY1234567';
const { privateKey: APNS_P8 } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const SA_KEYS = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SA = {
  client_email: 'cc-test@cannons-and-canyons.iam.gserviceaccount.com',
  private_key: SA_KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  project_id: 'cannons-and-canyons',
};
const VAPID = webpushLib.generateVAPIDKeys();
// One real P-256 key for every browser here: web-push must be able to
// encrypt to it. The endpoints tell the browsers apart.
const ecdh = crypto.createECDH('prime256v1');
ecdh.generateKeys();
const KEYS = { p256dh: Buffer.from(ecdh.getPublicKey()).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };

// The TLS inbox, because the engine takes only https:// web endpoints. The
// throwaway key and cert live only as long as it takes to read them.
let tlsOpts = null;
{
  let dir = null;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-wbpush-'));
    const key = path.join(dir, 'k.pem'), crt = path.join(dir, 'c.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1',
      '-keyout', key, '-out', crt, '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1'], { stdio: 'ignore' });
    tlsOpts = { key: fs.readFileSync(key), cert: fs.readFileSync(crt) };
  } catch { /* judged in the first case */ } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  }
}

// ---- what every mock saw ----------------------------------------------------
const hits = { web: [], fcm: [], apns: [], reports: [] };
// The after world's reads of a device's row whose ANSWER is held back (the
// read itself is answered from the table as it is when it arrives): two
// opt-ins on one device that are not taken in turn both read the old row.
const HOLD_READS = [];
const HOLD_MS = 400;
// A read the CASE lets go (ruling C10-N44): the first GET of the after world
// whose path matches is answered from the table as it is when it arrives, but
// only once the case calls release(), so a case can put a pushPrefs between
// an opt-in's read and its write and see what the chain does with it.
const GATES = [];
function gateRead(re) {
  let release = null;
  const open = new Promise((r) => { release = r; });
  const g = { re, open, release: () => release(), used: false };
  GATES.push(g);
  return g;
}
const webHits = (name) => hits.web.filter((h) => h.path === `/inbox/${name}`);
const fcmHits = (token) => hits.fcm.filter((h) => h.message && h.message.token === token);
const apnsHits = (token) => hits.apns.filter((h) => h.token === token);

const inbox = tlsOpts ? https.createServer(tlsOpts, (req, res) => {
  req.resume();
  req.on('end', () => {
    hits.web.push({ path: req.url, ttl: req.headers.ttl, at: Date.now() });
    // A push service that says the subscription is gone.
    res.writeHead(req.url.startsWith('/inbox/gone/') ? 410 : 201);
    res.end();
  });
}) : null;

const apnsMock = http2.createServer((req, res) => {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const token = String(req.headers[':path'] || '').replace('/3/device/', '');
    let payload = null; try { payload = JSON.parse(body); } catch {}
    hits.apns.push({ token, headers: req.headers, payload, at: Date.now() });
    const [status, reason] = token === 'apns-gone' ? [410, 'Unregistered']
      : token === 'apns-badtopic' ? [400, 'BadTopic'] : [200, null];
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(reason ? JSON.stringify({ reason }) : '');
  });
});

// One database world: GoTrue, FCM, and PostgREST over the fake (for
// push_subscriptions and name_reservations) or the few social reads a squad
// invite makes. Anything else answers [] so an unexpected read degrades to
// "no rows" instead of a 500.
function worldMock(fake) {
  return http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const u = new URL(req.url, 'http://x');
      const json = (v, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (u.pathname === '/auth/v1/health') return json({ name: 'GoTrue' });
      if (u.pathname === '/auth/v1/user') {
        const id = TOKENS[String(req.headers.authorization || '').replace('Bearer ', '')];
        return id ? json({ id, aud: 'authenticated', is_anonymous: false }) : json({}, 401);
      }
      if (u.pathname === '/fcm-oauth') return json({ access_token: 'ya29.mock-access', expires_in: 3600 });
      if (u.pathname.endsWith('/messages:send')) {
        let message = null; try { message = JSON.parse(raw).message; } catch {}
        hits.fcm.push({ message, at: Date.now() });
        if (message && String(message.token).startsWith('fcm-gone')) return json({ error: { status: 'UNREGISTERED' } }, 404);
        return json({ name: 'projects/x/messages/1' });
      }
      if (u.pathname === '/rest/v1/push_subscriptions' || u.pathname === '/rest/v1/name_reservations') {
        let body;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { return json({ code: 'PGRST102', message: 'bad json' }, 400); }
        const r = await fake.rest(req.method, req.url.slice('/rest/v1'.length), body, req.headers.prefer);
        if (req.method === 'GET' && HOLD_READS.some((re) => re.test(req.url))) await settle(HOLD_MS);
        const gate = fake === after && req.method === 'GET' ? GATES.find((g) => !g.used && g.re.test(req.url)) : null;
        if (gate) { gate.used = true; await gate.open; }
        res.writeHead(r.status || 500, { 'Content-Type': 'application/json' });
        return res.end(r.data == null ? '' : JSON.stringify(r.data));
      }
      // The server's own fault reports (reportServerError), kept to be read.
      if (u.pathname === '/rest/v1/error_reports' && req.method === 'POST') {
        try { hits.reports.push(JSON.parse(raw)); } catch {}
        res.writeHead(201); return res.end();
      }
      if (u.pathname === '/rest/v1/profiles') {
        const q = u.searchParams.get('id') || '';
        const ids = q.startsWith('eq.') ? [q.slice(3)] : q.startsWith('in.(') ? q.slice(4, -1).split(',') : [];
        return json(ids.map((id) => PROFILES[id]).filter(Boolean));
      }
      if (u.pathname === '/rest/v1/friendships' && req.method === 'GET') {
        const me = ((u.searchParams.get('or') || '').match(/user_a\.eq\.([0-9a-f-]{36})/) || [])[1];
        return json(FRIENDS.filter((p) => p.includes(me)).map(([a, b]) => ({ user_a: a, user_b: b })));
      }
      return json([]);
    });
  });
}

// ---- small tools -------------------------------------------------------------
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (test, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (test()) return true; await settle(50); }
  return !!test();
};
const once = (fn) => { let p = null; return () => (p = p || fn().catch((e) => ({ threw: String((e && e.stack) || e) }))); };
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});
const listen = (server, port) => new Promise((r) => server.listen(port, '127.0.0.1', r));

const sockets = [];
const openWs = (port) => new Promise((res, rej) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  ws._rx = [];
  ws.on('message', (raw) => { try { ws._rx.push(JSON.parse(raw)); } catch {} });
  ws.on('open', () => { sockets.push(ws); res(ws); });
  ws.on('error', rej);
});
const send = (ws, m) => ws.send(JSON.stringify(m));
const frames = (ws, type) => ws._rx.filter((m) => m.type === type);
// The next frame of `type` after the `from`th one.
async function next(ws, type, ms = 8000, from = frames(ws, type).length) {
  await waitFor(() => frames(ws, type).length > from, ms);
  return frames(ws, type)[from] || null;
}
// One pushPrefs question and its answer, without the type.
async function prefs(ws, frame) {
  const from = frames(ws, 'pushPrefs').length;
  send(ws, { type: 'pushPrefs', ...frame });
  const m = await next(ws, 'pushPrefs', 8000, from);
  if (!m) return null;
  const { type, ...rest } = m;
  return rest;
}
const rowOf = (fake, endpoint) => fake.tables.push_subscriptions.find((r) => r.endpoint === endpoint) || null;
// The writes one device's endpoint is named in. The scenes run side by side,
// so a case counts only the calls about its own device.
const writesAbout = (fake, endpoint, method = null) => fake.calls.filter((c) => c.method !== 'GET'
  && (!method || c.method === method) && decodeURIComponent(c.path).includes(`endpoint=eq.${endpoint}`));
// Dan's socket: introduced by a pushSub's token alone, then asked pushPrefs.
const DAN_SOCKET = [];
const NO_ROW = { row: false, nudges: false, wb: false, quiet: true, tz: null };

// ---- the worlds --------------------------------------------------------------
const before = createFakeRest({ migrated: false });
const after = createFakeRest({ migrated: true });
for (const f of [before, after]) for (const id of Object.values(TOKENS)) f.tables.auth_users.push({ id });
const children = [];
let PORTS = null;
const webSub = (name) => ({ endpoint: `https://127.0.0.1:${PORTS.inbox}/inbox/${name}`, keys: KEYS });

async function boot(port, mockPort) {
  const env = {
    ...process.env,
    PORT: String(port),
    SUPABASE_URL: `http://127.0.0.1:${mockPort}`, SUPABASE_PUBLISHABLE_KEY: 'pk_test', SUPABASE_SECRET_KEY: 'sk_test',
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(SA),
    FCM_OAUTH_URL: `http://127.0.0.1:${mockPort}/fcm-oauth`, FCM_API_BASE: `http://127.0.0.1:${mockPort}`,
    APNS_KEY: APNS_P8, APNS_KEY_ID: KID, APPLE_TEAM_ID: TEAM,
    APNS_HOST: `http://127.0.0.1:${PORTS.apns}`, APNS_FALLBACK_HOST: '',
    VAPID_PUBLIC_KEY: VAPID.publicKey, VAPID_PRIVATE_KEY: VAPID.privateKey,
    // Test-only: admits this suite's inbox as a push service, and lets the
    // child trust its throwaway cert. Production never sets either.
    PUSH_EXTRA_HOSTS: `127.0.0.1:${PORTS.inbox}`, NODE_TLS_REJECT_UNAUTHORIZED: '0',
    BOT_FIRE_MS: '150', PICK_MS: '300', SOCIAL_PUSH_MS: '0', SQUAD_INVITE_COOLDOWN_MS: '0',
  };
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  children.push(child);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const up = await waitFor(() => /running at/.test(out), 10000);
  return { up, out: () => out };
}

// Every server and mock this file started is stopped however it ends: the
// kit exits the process when the last case is done.
process.on('exit', () => { for (const c of children) { try { c.kill('SIGKILL'); } catch {} } });
setTimeout(() => { console.log('  FAIL — wb_push timed out'); process.exit(1); }, 170000).unref();

const ready = once(async () => {
  PORTS = { inbox: await freePort(), apns: await freePort(), mockB: await freePort(), mockA: await freePort(), gB: await freePort(), gA: await freePort() };
  if (inbox) await listen(inbox, PORTS.inbox);
  await listen(apnsMock, PORTS.apns);
  await listen(worldMock(before), PORTS.mockB);
  await listen(worldMock(after), PORTS.mockA);
  const [b, a] = await Promise.all([boot(PORTS.gB, PORTS.mockB), boot(PORTS.gA, PORTS.mockA)]);
  return { tls: !!inbox, before: b, after: a };
});

// The after world is "after" only once its server's probe has seen the
// columns. The probe's answer is read from the fake, then pushPrefs, which
// answers unavailable until the flag is up, says the server has taken it in.
const afterReady = once(async () => {
  const w = await ready();
  if (!w.after.up) return { ok: false, why: 'the after server did not boot' };
  const probed = await waitFor(() => after.calls.some((c) => c.method === 'GET' && c.status === 200
    && /^\/push_subscriptions\?select=nudges,wb_alerts,tz,quiet&limit=0$/.test(c.path)), 10000);
  const hal = await openWs(PORTS.gA);
  send(hal, { type: 'hello', token: 'tok-hal' });
  let answer = null;
  for (let i = 0; probed && i < 5; i++) {
    answer = await prefs(hal, { endpoint: webSub('nobody').endpoint });
    if (answer && answer.error !== 'unavailable') break;
    await settle(1000);
  }
  return { ok: probed && !!answer && answer.error !== 'unavailable', probed, answer, hal };
});

// A duel the token's player leaves on their own turn, so that their next
// turn nudges them (push_persist's choreography: fire, then go 150 ms later,
// with the turn already handed over). `prep` runs once the room exists.
async function duelThenLeave(port, token, name, joiner, prep) {
  const a = await openWs(port), b = await openWs(port);
  send(a, { type: 'hello', token });
  send(a, { type: 'create', name, skin: 'olive', mode: 'duel' });
  const created = await next(a, 'created');
  if (!created) return null;
  if (prep) await prep(a);
  let aSeat = -1, aFired = false, bSeat = -1, bShots = 0;
  a.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'start') aSeat = m.you;
    if (m.type === 'turn' && m.turn === aSeat && !aFired) {
      aFired = true;
      send(a, { type: 'fire', weapon: 'cannon', angle: 45, power: 55 });
      setTimeout(() => a.terminate(), 150);
    }
  });
  b.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'start') bSeat = m.you;
    if (m.type === 'turn' && m.turn === bSeat && bShots < 8) { bShots++; send(b, { type: 'fire', weapon: 'cannon', angle: 45, power: 55 }); }
  });
  send(b, { type: 'join', code: created.code, name: joiner, skin: 'desert' });
  return { a, b };
}

// BEFORE: Ann's three stored devices, a turn nudge to them, then Bob's squad
// invite to her once she is offline.
const annScene = once(async () => {
  const w = await ready();
  const r = { up: w.before.up };
  if (!r.up) return r;
  const seed = await Promise.all([
    before.rest('POST', '/push_subscriptions', { user_id: ANN, endpoint: webSub('ann-web').endpoint, sub: webSub('ann-web'), platform: 'web' }),
    before.rest('POST', '/push_subscriptions', { user_id: ANN, endpoint: 'apns-ann', sub: { platform: 'ios', token: 'apns-ann' }, platform: 'ios' }),
    before.rest('POST', '/push_subscriptions', { user_id: ANN, endpoint: 'fcm-ann', sub: { platform: 'android', token: 'fcm-ann' }, platform: 'android' }),
  ]);
  r.seeded = seed.every((s) => s.ok);
  const d = await duelThenLeave(PORTS.gB, 'tok-ann', 'Iron Ridge', 'Cobalt Falcon');
  r.duel = !!d;
  r.nudged = await waitFor(() => (!w.tls || webHits('ann-web').length) && apnsHits('apns-ann').length && fcmHits('fcm-ann').length, 30000);
  r.nudgeRead = before.calls.find((c) => c.method === 'GET' && c.path.includes(`user_id=eq.${ANN}`)) || null;
  // Ann is offline now (her socket went), so a friend's invite is a push.
  const bob = await openWs(PORTS.gB);
  send(bob, { type: 'hello', token: 'tok-bob' });
  send(bob, { type: 'squad', op: 'create', id: 'c1' });
  const made = await waitFor(() => bob._rx.some((m) => m.type === 'squad' && m.id === 'c1'), 8000);
  r.code = made ? (bob._rx.find((m) => m.type === 'squad' && m.id === 'c1') || {}).code : null;
  const reads0 = before.calls.length;
  const apns0 = apnsHits('apns-ann').length, fcm0 = fcmHits('fcm-ann').length, web0 = webHits('ann-web').length;
  send(bob, { type: 'squad', op: 'invite', to: ANN, id: 'i1' });
  await waitFor(() => bob._rx.some((m) => m.type === 'squad' && m.id === 'i1'), 10000);
  r.invite = bob._rx.find((m) => m.type === 'squad' && m.id === 'i1') || null;
  r.invited = await waitFor(() => (!w.tls || webHits('ann-web').length > web0) && apnsHits('apns-ann').length > apns0 && fcmHits('fcm-ann').length > fcm0, 15000);
  r.inviteApns = apnsHits('apns-ann')[apns0] || null;
  r.inviteFcm = fcmHits('fcm-ann')[fcm0] || null;
  r.inviteRead = before.calls.slice(reads0).find((c) => c.method === 'GET' && c.path.includes(`user_id=eq.${ANN}`)) || null;
  return r;
});

// AFTER: Eve's stored devices, two with nudges off, and a World Boss-only
// opt-in made from her seat; then a turn nudge.
const eveScene = once(async () => {
  const w = await ready();
  const gate = await afterReady();
  const r = { gate };
  if (!gate.ok) return r;
  const row = (endpoint, sub, platform, nudges) => after.rest('POST', '/push_subscriptions',
    { user_id: EVE, endpoint, sub, platform, nudges, wb_alerts: !nudges, tz: null, quiet: true });
  const seed = await Promise.all([
    row(webSub('eve-on').endpoint, webSub('eve-on'), 'web', true),
    row('apns-eve-on', { platform: 'ios', token: 'apns-eve-on' }, 'ios', true),
    row('fcm-eve-on', { platform: 'android', token: 'fcm-eve-on' }, 'android', true),
    row('fcm-eve-off', { platform: 'android', token: 'fcm-eve-off' }, 'android', false),
  ]);
  r.seeded = seed.every((s) => s.ok);
  const d = await duelThenLeave(PORTS.gA, 'tok-eve', 'Steel Mesa', 'Rusty Hawk', async (a) => {
    send(a, { type: 'pushSub', sub: webSub('eve-wb'), token: 'tok-eve', kinds: { nudges: false, wb: true }, tz: 'Australia/Brisbane', quiet: true });
    r.wbOk = await next(a, 'wbPushOk', 5000);
    await waitFor(() => rowOf(after, webSub('eve-wb').endpoint), 5000);
    await settle(800);
    r.pushOks = frames(a, 'pushOk').length;
    r.wbRow = rowOf(after, webSub('eve-wb').endpoint);
  });
  r.duel = !!d;
  r.nudged = await waitFor(() => (!w.tls || webHits('eve-on').length) && apnsHits('apns-eve-on').length && fcmHits('fcm-eve-on').length, 30000);
  await settle(1500);   // room for anything wrongly sent beside them
  r.nudgeRead = after.calls.find((c) => c.method === 'GET' && c.path.includes(`user_id=eq.${EVE}`)) || null;
  return r;
});

// AFTER: Fay's seat copy (nudges and World Boss alerts on, from her seat),
// then nudges off by pushPrefs, then a turn nudge. Her phone is the control
// that shows the nudge went out at all.
const fayScene = once(async () => {
  const w = await ready();
  const gate = await afterReady();
  const r = { gate };
  if (!gate.ok) return r;
  const seed = await after.rest('POST', '/push_subscriptions',
    { user_id: FAY, endpoint: 'fcm-fay-on', sub: { platform: 'android', token: 'fcm-fay-on' }, platform: 'android', nudges: true, wb_alerts: false, tz: null, quiet: true });
  r.seeded = seed.ok;
  const d = await duelThenLeave(PORTS.gA, 'tok-fay', 'Brass Gulch', 'Dusty Raven', async (a) => {
    send(a, { type: 'pushSub', sub: webSub('fay-seat'), token: 'tok-fay', kinds: { nudges: true, wb: true }, tz: 'Europe/Paris', quiet: true });
    r.pushOk = await next(a, 'pushOk', 5000, 0);
    r.wbOk = await next(a, 'wbPushOk', 5000, 0);
    await waitFor(() => rowOf(after, webSub('fay-seat').endpoint), 5000);
    r.answer = await prefs(a, { endpoint: webSub('fay-seat').endpoint, nudges: false });
    r.row = rowOf(after, webSub('fay-seat').endpoint);
  });
  r.duel = !!d;
  r.nudged = await waitFor(() => fcmHits('fcm-fay-on').length > 0, 30000);
  await settle(1500);
  r.tls = w.tls;
  return r;
});

// ---- the cases ---------------------------------------------------------------
// The senders, sendToDevice and what they need from the top of server.js,
// read out of it by their declarations.
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const PIECES = [
  'const WEB_PUSH_MS =', 'function noteRefusedPushHost(', 'function webPushGate(', 'function webPushSend(',
  'const b64url =', 'async function fcmAccessToken(', 'async function mintFcmToken(', 'async function fcmSend(',
  'function apnsJwt(', 'function apnsSession(', 'function apnsRequest(', 'const APNS_DEAD =', 'async function apnsSend(',
  'async function sendToDevice(',
];
function piece(head) {
  const at = SRC.indexOf(`\n${head}`);
  if (at < 0) return null;
  const end = /function /.test(head) ? SRC.indexOf('\n}\n', at + 1) : SRC.indexOf(';\n', at + 1);
  return end < 0 ? null : SRC.slice(at + 1, end + 2);
}

t.case('expiry per transport', async () => {
  const w = await ready();
  ok(w.tls, 'openssl made the throwaway cert for the TLS inbox (the web legs need it)');
  const found = PIECES.map((h) => [h, piece(h)]);
  const missing = found.filter(([, s]) => !s).map(([h]) => h);
  if (!ok(!missing.length, `server.js declares every piece the device send needs (missing: ${missing.join(', ')})`)) return;
  const webpush = webpushLib;
  webpush.setVapidDetails('mailto:test@example.invalid', VAPID.publicKey, VAPID.privateKey);
  const quiet = { warn() {}, log() {}, error() {} };
  const deps = {
    webpush,
    // The inbox's cert is the throwaway one: trusted here, and only here.
    https: { request: (url, o) => https.request(url, { ...o, rejectUnauthorized: false }) },
    http2, crypto, webPushHostAllowed, console: quiet,
    PUSH_EXTRA_HOSTS: [`127.0.0.1:${PORTS.inbox}`],
    fcm: { email: SA.client_email, key: SA.private_key, project: SA.project_id, token: null, exp: 0 },
    FCM_OAUTH_URL: `http://127.0.0.1:${PORTS.mockA}/fcm-oauth`, FCM_API_BASE: `http://127.0.0.1:${PORTS.mockA}`,
    apns: { key: APNS_P8, kid: KID, iss: TEAM, jwt: null, jwtAt: 0 },
    APNS_TOPIC: 'com.abarabrothers.cannonsandcanyons', APNS_HOST: `http://127.0.0.1:${PORTS.apns}`, APNS_FALLBACK_HOST: '',
  };
  const body = 'const refusedPushHosts = new Set(); let refusedPushLogFull = false; let fcmMint = null; const apnsSessions = new Map();\n'
    + found.map(([, s]) => s).join('\n') + '\nreturn sendToDevice;';
  let sendToDevice;
  try { sendToDevice = new Function(...Object.keys(deps), body)(...Object.values(deps)); }
  catch (e) { ok(false, `the device send compiles out of server.js: ${e.message}`); return; }
  const alert = { title: 'World Boss in 5 minutes', body: 'Tap to get ready.', url: '/?wb=1', tag: 'cc-wb' };

  // Web push: the TTL header is the ttl.
  if (w.tls) {
    const s = webSub('slice-web');
    eq(await sendToDevice({ endpoint: s.endpoint, sub: s, platform: 'web' }, alert, { ttl: 300, tag: 'cc-wb' }), 'ok', 'a web push is ok');
    const h = webHits('slice-web')[0];
    eq(h && h.ttl, '300', 'the web push TTL header is the ttl');
    const g = { endpoint: `https://127.0.0.1:${PORTS.inbox}/inbox/gone/slice`, keys: KEYS };
    eq(await sendToDevice({ endpoint: g.endpoint, sub: g, platform: 'web' }, alert, { ttl: 300, tag: 'cc-wb' }), 'dead', 'a web push answered 410 is dead');
  }
  // FCM: android.ttl is the ttl in seconds, as a duration string.
  eq(await sendToDevice({ endpoint: 'fcm-slice', sub: { platform: 'android', token: 'fcm-slice' }, platform: 'android' }, alert, { ttl: 300, tag: 'cc-wb' }), 'ok', 'an FCM send is ok');
  const f = fcmHits('fcm-slice')[0];
  eq(f && f.message.android && f.message.android.ttl, '300s', "FCM's android.ttl is '300s'");
  eq(f && f.message.android && f.message.android.notification && f.message.android.notification.tag, 'cc-wb', "FCM's tag is the send's tag");
  eq(await sendToDevice({ endpoint: 'fcm-gone-slice', sub: { platform: 'android', token: 'fcm-gone-slice' }, platform: 'android' }, alert, { ttl: 300, tag: 'cc-wb' }), 'dead', 'an FCM token answered UNREGISTERED is dead');
  // APNs: apns-expiration is now + ttl.
  eq(await sendToDevice({ endpoint: 'apns-slice', sub: { platform: 'ios', token: 'apns-slice' }, platform: 'ios' }, alert, { ttl: 300, tag: 'cc-wb' }), 'ok', 'an APNs send is ok');
  const a = apnsHits('apns-slice')[0];
  near(a ? Number(a.headers['apns-expiration']) : NaN, a ? a.at / 1000 + 300 : NaN, 2, 'apns-expiration is now + 300');
  eq(a && a.headers['apns-collapse-id'], 'cc-wb', 'the APNs collapse id is the tag');
  eq(await sendToDevice({ endpoint: 'apns-gone', sub: { platform: 'ios', token: 'apns-gone' }, platform: 'ios' }, alert, { ttl: 300 }), 'dead', 'APNs 410 Unregistered is dead');
  eq(await sendToDevice({ endpoint: 'apns-badtopic', sub: { platform: 'ios', token: 'apns-badtopic' }, platform: 'ios' }, alert, { ttl: 300 }), 'error', 'APNs 400 BadTopic is an error, never dead (it applies to every device)');
  // Without a ttl, today's APNs expiry: now + 600.
  await sendToDevice({ endpoint: 'apns-slice-default', sub: { platform: 'ios', token: 'apns-slice-default' }, platform: 'ios' }, alert);
  const d = apnsHits('apns-slice-default')[0];
  near(d ? Number(d.headers['apns-expiration']) : NaN, d ? d.at / 1000 + 600 : NaN, 2, 'with no ttl, apns-expiration is now + 600');
  // It never throws: a missing row, a web row with no sub, a host that is no
  // push service (refused at the gate, so nothing is requested).
  const before0 = hits.web.length;
  let threw = null;
  const odd = [];
  try {
    odd.push(await sendToDevice(null, alert, { ttl: 300 }));
    odd.push(await sendToDevice({ endpoint: 'x', sub: null, platform: 'web' }, alert, { ttl: 300 }));
    const far = { endpoint: 'https://push.example.invalid/x', keys: KEYS };
    odd.push(await sendToDevice({ endpoint: far.endpoint, sub: far, platform: 'web' }, alert, { ttl: 300 }));
    odd.push(await sendToDevice({ endpoint: 'apns-slice-bare', sub: {}, platform: 'ios' }));
  } catch (e) { threw = e; }
  ok(!threw, `sendToDevice never throws (${threw && threw.message})`);
  eq(odd.slice(0, 3), ['error', 'error', 'error'], 'a missing row, a missing sub and a refused host are errors');
  ok(['ok', 'dead', 'error'].includes(odd[3]), `a send with no payload and no options still answers one of the three words (${odd[3]})`);
  eq(hits.web.length, before0, 'nothing reached a host that is no push service');
});

t.case('pushToUser unchanged', async () => {
  const r = await eveScene();
  if (!ok(!r.threw, `the scene ran (${r.threw})`) || !ok(r.gate && r.gate.ok, `the after world is up and probed (${JSON.stringify(r.gate && { probed: r.gate.probed, answer: r.gate.answer })})`)) return;
  ok(r.seeded && r.duel, 'Eve\'s devices are stored and her duel started');
  if (!ok(r.nudged, 'the turn nudge reached Eve\'s browser, iPhone and Android phone')) return;
  const a = apnsHits('apns-eve-on')[0];
  near(Number(a.headers['apns-expiration']), a.at / 1000 + 600, 2, 'a turn nudge still expires now + 600 on APNs');
  eq([a.headers['apns-collapse-id'], a.payload && a.payload.aps && a.payload.aps['thread-id']], ['cc-turn', 'cc-turn'], 'a turn nudge collapses under cc-turn');
  ok(/your move/.test(a.payload && a.payload.aps && a.payload.aps.alert && a.payload.aps.alert.title), 'the nudge title is today\'s');
  const f = fcmHits('fcm-eve-on')[0];
  eq(f.message.android, { priority: 'high', notification: { tag: 'cc-turn' } }, 'FCM carries no ttl for a nudge, as today');
  const wh = webHits('eve-on')[0];
  if (wh) eq(wh.ttl, '2419200', "a nudge's web push TTL is web-push's own default, 2419200");
});

t.case('before the migration a turn nudge and a squad invite still reach a stored device', async () => {
  const r = await annScene();
  if (!ok(!r.threw, `the scene ran (${r.threw})`) || !ok(r.up, 'the before server booted')) return;
  const probe = before.calls.find((c) => c.method === 'GET' && c.path.startsWith('/push_subscriptions?select=nudges'));
  eq(probe && [probe.status, probe.code], [400, '42703'], 'the column probe is refused, as PostgREST refuses a missing column');
  ok(r.seeded && r.duel, 'Ann\'s three devices are stored and her duel started');
  ok(r.nudged, 'the turn nudge reached Ann\'s browser, iPhone and Android phone');
  ok(r.nudgeRead && r.nudgeRead.status === 200 && !/nudges/.test(r.nudgeRead.path), `the nudge read carries no nudges filter and is answered (${r.nudgeRead && r.nudgeRead.path})`);
  ok(r.code, 'Bob made a squad');
  eq(r.invite && [r.invite.ok, r.invite.delivered], [true, 'push'], 'Bob\'s invite to offline Ann is answered push');
  ok(r.invited, 'the invite reached Ann\'s devices');
  eq(r.inviteApns && r.inviteApns.headers['apns-collapse-id'], `cc-squad-${r.code}`, 'the invite carries its own collapse key');
  ok(r.inviteRead && r.inviteRead.status === 200 && !/nudges/.test(r.inviteRead.path), 'the invite read carries no nudges filter and is answered');
});

t.case('after the probe sees the column, nudges skip nudges=false rows', async () => {
  const r = await eveScene();
  if (!ok(!r.threw, `the scene ran (${r.threw})`) || !ok(r.gate && r.gate.ok, 'the after world is up and probed')) return;
  ok(r.nudged, 'the nudge went out to the devices that take nudges');
  ok(r.nudgeRead && /[?&]nudges=is\.true(&|$)/.test(r.nudgeRead.path) && r.nudgeRead.status === 200, `the nudge read asks only for nudges=true rows (${r.nudgeRead && r.nudgeRead.path})`);
  eq(fcmHits('fcm-eve-off').length, 0, 'the phone with nudges off was not sent the nudge');
});

t.case('pushSub from an unseated socket is stored with kinds, tz and quiet', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  // No hello and no room: the token in the frame is the whole introduction.
  const dan = await openWs(PORTS.gA);
  DAN_SOCKET.push(dan);
  send(dan, { type: 'pushSub', sub: webSub('dan-web'), token: 'tok-dan', kinds: { nudges: true, wb: true }, tz: 'Europe/London', quiet: false });
  // Counted from the first frame: both acks are sent together.
  ok(await next(dan, 'pushOk', 5000, 0), 'nudges on: pushOk');
  ok(await next(dan, 'wbPushOk', 5000, 0), 'World Boss alerts on: wbPushOk');
  await waitFor(() => rowOf(after, webSub('dan-web').endpoint), 5000);
  const r = rowOf(after, webSub('dan-web').endpoint);
  eq(r && { user_id: r.user_id, platform: r.platform, nudges: r.nudges, wb_alerts: r.wb_alerts, tz: r.tz, quiet: r.quiet },
    { user_id: DAN, platform: 'web', nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false }, 'the row holds the account, kinds, tz and quiet');
  // A zone Intl cannot build, and no quiet: tz null, quiet on (a new row starts on).
  send(dan, { type: 'pushSub', sub: webSub('dan-odd'), token: 'tok-dan', kinds: { nudges: true, wb: false }, tz: 'Mars/Olympus' });
  await waitFor(() => rowOf(after, webSub('dan-odd').endpoint), 5000);
  const o = rowOf(after, webSub('dan-odd').endpoint);
  eq(o && [o.tz, o.quiet, o.nudges, o.wb_alerts], [null, true, true, false], 'an unknown zone is stored as null, and quiet starts on');
  // A native token whose zone is the wrong shape; World Boss alerts only.
  const ok0 = frames(dan, 'pushOk').length;
  send(dan, { type: 'pushSub', sub: { platform: 'android', token: 'fcm-dan' }, token: 'tok-dan', kinds: { nudges: false, wb: true }, tz: 'bad tz!', quiet: true });
  ok(await next(dan, 'wbPushOk', 5000, 1), 'the native World Boss opt-in gets wbPushOk');
  await waitFor(() => rowOf(after, 'fcm-dan'), 5000);
  const n = rowOf(after, 'fcm-dan');
  eq(n && [n.platform, n.nudges, n.wb_alerts, n.tz, n.quiet], ['android', false, true, null, true], 'the native row: android, World Boss alerts only, tz null');
  await settle(500);
  eq(frames(dan, 'pushOk').length, ok0, 'and no pushOk for it');
});

t.case('a World Boss-only opt-in gets wbPushOk, never pushOk, and no seat copy', async () => {
  const r = await eveScene();
  if (!ok(!r.threw, `the scene ran (${r.threw})`) || !ok(r.gate && r.gate.ok, 'the after world is up and probed')) return;
  ok(r.wbOk, 'the seated World Boss-only opt-in is answered wbPushOk');
  eq(r.pushOks, 0, 'and never pushOk');
  eq(r.wbRow && [r.wbRow.user_id, r.wbRow.nudges, r.wbRow.wb_alerts, r.wbRow.tz, r.wbRow.quiet], [EVE, false, true, 'Australia/Brisbane', true], 'its row: World Boss alerts on, nudges off');
  ok(r.nudged, 'the nudge went out (the control)');
  // Her seat's own subscription would be sent whatever the store says: only
  // a seat copy can reach this browser, since the store row has nudges off.
  eq(webHits('eve-wb').length, 0, 'the turn nudge never reached the World Boss-only browser: no seat copy was made');
});

t.case('before the migration a pushSub with kinds.nudges false writes no row', async () => {
  const w = await ready();
  if (!ok(w.before.up, 'the before server booted')) return;
  const gus = await openWs(PORTS.gB);
  send(gus, { type: 'hello', token: 'tok-gus' });
  send(gus, { type: 'pushSub', sub: webSub('gus-wb'), token: 'tok-gus', kinds: { nudges: false, wb: true }, tz: 'Europe/London', quiet: true });
  ok(await next(gus, 'wbPushOk', 5000), 'the engine acknowledges the World Boss opt-in');
  // The control: a nudges opt-in after it is stored, with today's body.
  send(gus, { type: 'pushSub', sub: webSub('gus-nudge'), token: 'tok-gus' });
  ok(await next(gus, 'pushOk', 5000), 'a build 1-9 frame (no kinds) is a nudges opt-in: pushOk');
  await waitFor(() => rowOf(before, webSub('gus-nudge').endpoint), 5000);
  await settle(800);
  const posts = before.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/push_subscriptions'));
  eq(posts.filter((c) => c.body && c.body.endpoint === webSub('gus-wb').endpoint).length, 0, 'the World Boss-only opt-in wrote no row');
  const p = posts.find((c) => c.body && c.body.endpoint === webSub('gus-nudge').endpoint);
  eq(p && Object.keys(p.body).sort(), ['endpoint', 'last_seen_at', 'platform', 'sub', 'user_id'], 'the nudges opt-in is upserted with today\'s body');
  eq(p && [p.status, rowOf(before, webSub('gus-nudge').endpoint) && rowOf(before, webSub('gus-nudge').endpoint).user_id], [201, GUS], 'and it is stored for Gus');
  eq(await prefs(gus, { endpoint: webSub('gus-nudge').endpoint }), { error: 'unavailable' }, 'pushPrefs before the columns: unavailable');
});

t.case('pushPrefs reads back the kinds; refuses another account\'s device', async () => {
  const gate = await afterReady();
  const dan = DAN_SOCKET[0];
  if (!ok(gate.ok && dan, 'the after world is up and Dan\'s socket is there')) return;
  eq(await prefs(dan, { endpoint: webSub('dan-web').endpoint }), { row: true, nudges: true, wb: true, quiet: false, tz: 'Europe/London' }, 'Dan reads his browser back');
  eq(await prefs(dan, { token: 'fcm-dan' }), { row: true, nudges: false, wb: true, quiet: true, tz: null }, 'and his phone, by its token');
  const hal = gate.hal;
  eq(await prefs(hal, { endpoint: webSub('dan-web').endpoint }), { error: 'not_found' }, 'Hal cannot read Dan\'s device');
  const writes0 = writesAbout(after, webSub('dan-web').endpoint).length;
  eq(await prefs(hal, { endpoint: webSub('dan-web').endpoint, nudges: false, wb: false }), { error: 'not_found' }, 'nor change it');
  const r = rowOf(after, webSub('dan-web').endpoint);
  eq(r && [r.user_id, r.nudges, r.wb_alerts], [DAN, true, true], 'Dan\'s row is untouched');
  eq(writesAbout(after, webSub('dan-web').endpoint).length, writes0, 'and nothing was written about it');
  eq(await prefs(hal, { endpoint: webSub('nobody').endpoint }), NO_ROW, 'a device with no row reads row false, both kinds off');
  eq(await prefs(hal, {}), { error: 'not_found' }, 'a frame naming no device is not_found');
});

t.case('turning nudges off clears the seat copy at once', async () => {
  const r = await fayScene();
  if (!ok(!r.threw, `the scene ran (${r.threw})`) || !ok(r.gate && r.gate.ok, 'the after world is up and probed')) return;
  ok(r.seeded && r.duel && r.pushOk && r.wbOk, 'Fay\'s seat subscription was taken (pushOk and wbPushOk)');
  eq(r.answer, { row: true, nudges: false, wb: true, quiet: true, tz: 'Europe/Paris' }, 'pushPrefs nudges off answers the row');
  eq(r.row && [r.row.nudges, r.row.wb_alerts], [false, true], 'the stored row has nudges off and alerts on');
  ok(r.nudged, 'the next turn nudge went out to her phone (the control)');
  if (r.tls) eq(webHits('fay-seat').length, 0, 'and not to the seat\'s own subscription: the seat copy was cleared');
});

t.case('both off deletes the row', async () => {
  const gate = await afterReady();
  const dan = DAN_SOCKET[0];
  if (!ok(gate.ok && dan, 'the after world is up and Dan\'s socket is there')) return;
  send(dan, { type: 'pushSub', sub: webSub('dan-both'), token: 'tok-dan', kinds: { nudges: true, wb: true }, tz: 'Europe/London', quiet: true });
  await waitFor(() => rowOf(after, webSub('dan-both').endpoint), 5000);
  ok(rowOf(after, webSub('dan-both').endpoint), 'the row is there');
  eq(await prefs(dan, { endpoint: webSub('dan-both').endpoint, wb: false }), { row: true, nudges: true, wb: false, quiet: true, tz: null }, 'one kind off keeps the row, and World Boss alerts off clears the time zone (final review R-1)');
  eq(rowOf(after, webSub('dan-both').endpoint).tz, null, 'the stored zone is cleared with them');
  eq(await prefs(dan, { endpoint: webSub('dan-both').endpoint, tz: 'Asia/Tokyo' }), { row: true, nudges: true, wb: false, quiet: true, tz: null }, 'a zone is never patched onto a row without World Boss alerts');
  eq(rowOf(after, webSub('dan-both').endpoint).tz, null, 'and none is stored');
  eq(await prefs(dan, { endpoint: webSub('dan-both').endpoint, nudges: false }), NO_ROW, 'both off answers row false');
  eq(rowOf(after, webSub('dan-both').endpoint), null, 'and the row is deleted');
  const del = writesAbout(after, webSub('dan-both').endpoint, 'DELETE')[0];
  ok(del && del.path.includes(`user_id=eq.${DAN}`) && del.path.includes('endpoint=eq.'), `the DELETE names the device and the owner (${del && del.path})`);
});

t.case('a changed tz from pushPrefs is stored', async () => {
  const gate = await afterReady();
  const dan = DAN_SOCKET[0];
  if (!ok(gate.ok && dan, 'the after world is up and Dan\'s socket is there')) return;
  const ep = webSub('dan-web').endpoint;
  const p0 = writesAbout(after, ep, 'PATCH').length;
  eq(await prefs(dan, { endpoint: ep, tz: 'Asia/Tokyo' }), { row: true, nudges: true, wb: true, quiet: false, tz: 'Asia/Tokyo' }, 'the answer carries the new zone');
  eq(rowOf(after, ep).tz, 'Asia/Tokyo', 'and the row holds it');
  const patch = writesAbout(after, ep, 'PATCH')[p0];
  ok(patch && patch.path.includes(`user_id=eq.${DAN}`) && patch.path.includes('endpoint=eq.'), `the PATCH names the device and the owner (${patch && patch.path})`);
  eq(await prefs(dan, { endpoint: ep, tz: 'Nowhere/Never' }), { row: true, nudges: true, wb: true, quiet: false, tz: 'Asia/Tokyo' }, 'a zone Intl cannot build changes nothing');
  eq(await prefs(dan, { endpoint: ep, quiet: true }), { row: true, nudges: true, wb: true, quiet: true, tz: 'Asia/Tokyo' }, 'quiet changes on its own');
  eq(rowOf(after, ep).quiet, true, 'and is stored');
});

// ---- a pushSub only ever turns a kind on (final review X-1, R-1) -------------
// pushSub turns a kind on; offs are pushPrefs' alone. So the stored row is
// read first and a kind the row has on stays on, Quiet at night stays as
// stored unless the client sent it (it sends it only once it has read the
// row), and the time zone is kept only while the row has World Boss alerts.
// Each case has a socket of Dan's own: the engine takes five subscriptions a
// socket, and his first socket has spent four.
async function danSocket() {
  const s = await openWs(PORTS.gA);
  send(s, { type: 'hello', token: 'tok-dan' });
  return s;
}
const seedDan = (name, o) => after.rest('POST', '/push_subscriptions',
  { user_id: DAN, endpoint: webSub(name).endpoint, sub: webSub(name), platform: 'web', ...o });
const upserts = (ep) => after.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/push_subscriptions?on_conflict=') && c.body && c.body.endpoint === ep);
const kept = (r) => r && { nudges: r.nudges, wb_alerts: r.wb_alerts, tz: r.tz, quiet: r.quiet };
// pushSub frames for one device, then the row once the server has upserted
// each of them.
async function optIn(s, name, ...frames) {
  const ep = webSub(name).endpoint;
  const from = upserts(ep).length;
  for (const f of frames) send(s, { type: 'pushSub', sub: webSub(name), token: 'tok-dan', ...f });
  if (!(await waitFor(() => upserts(ep).length >= from + frames.length, 5000))) return { notWritten: upserts(ep).length - from };
  return kept(rowOf(after, ep));
}

t.case('a pushSub never turns the other kind off, nor Quiet at night (final review X-1)', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  // Both kinds on and Quiet at night off; then a World Boss opt-in made
  // before the row was read back: the client sends only its own kind.
  ok((await seedDan('dan-keep-n', { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false })).ok, 'Dan\'s browser is stored with both kinds on, Quiet at night off');
  eq(await optIn(s, 'dan-keep-n', { kinds: { wb: true }, tz: 'Asia/Tokyo' }), { nudges: true, wb_alerts: true, tz: 'Asia/Tokyo', quiet: false },
    'a World Boss opt-in keeps nudges on and Quiet at night off, and stores the phone\'s zone');
  eq(await optIn(s, 'dan-keep-n', { kinds: { nudges: false, wb: true } }), { nudges: true, wb_alerts: true, tz: 'Asia/Tokyo', quiet: false },
    'a frame that says nudges false never turns them off either, and a frame with no zone keeps the stored one');
  // The mirror: a Nudges opt-in keeps World Boss alerts, with their zone.
  ok((await seedDan('dan-keep-w', { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false })).ok, 'a second browser is stored the same way');
  eq(await optIn(s, 'dan-keep-w', { kinds: { nudges: true } }), { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false },
    'a Nudges opt-in keeps World Boss alerts on, their zone and Quiet at night off');
  // A client that has read the row sends its Quiet at night: that is stored.
  eq(await optIn(s, 'dan-keep-w', { kinds: { wb: true }, tz: 'Europe/London', quiet: true }), { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: true },
    'a quiet the client sends is stored');
});

t.case('a build 1-9 pushSub turns nudges on and leaves World Boss alerts as they are', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  ok((await seedDan('dan-old', { nudges: false, wb_alerts: true, tz: 'Europe/London', quiet: false })).ok, 'a browser with World Boss alerts only is stored');
  eq(await optIn(s, 'dan-old', {}), { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false },
    'a frame with no kinds turns nudges on and leaves World Boss alerts, their zone and Quiet at night as they were');
  eq(await optIn(s, 'dan-old-new', {}), { nudges: true, wb_alerts: false, tz: null, quiet: true }, 'on a new device it is nudges only, as it always was');
});

t.case('a new device\'s World Boss opt-in starts no nudges, and a nudges-only device keeps no zone (final review X-1, R-1)', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  eq(await optIn(s, 'dan-new-wb', { kinds: { wb: true }, tz: 'Europe/Paris' }), { nudges: false, wb_alerts: true, tz: 'Europe/Paris', quiet: true },
    'a World Boss opt-in on a new device: World Boss alerts only, with its zone, Quiet at night on');
  const p = upserts(webSub('dan-new-wb').endpoint).slice(-1)[0];
  eq(p && p.body.nudges, false, 'nudges is written false, never left to the column\'s default (true)');
  eq(await optIn(s, 'dan-new-n', { kinds: { nudges: true }, tz: 'Europe/Paris' }), { nudges: true, wb_alerts: false, tz: null, quiet: true },
    'a nudges-only device keeps no time zone, even a valid one');
  eq(await optIn(s, 'dan-new-n2', { kinds: { nudges: true, wb: false }, tz: 'Australia/Sydney', quiet: true }), { nudges: true, wb_alerts: false, tz: null, quiet: true },
    'nor from a frame that names both kinds');
});

t.case('two opt-ins at once on one device end with both kinds on', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  HOLD_READS.push(/dan-race/);
  try {
    eq(await optIn(s, 'dan-race', { kinds: { nudges: true } }, { kinds: { wb: true }, tz: 'Europe/Paris' }), { nudges: true, wb_alerts: true, tz: 'Europe/Paris', quiet: true },
      'the second opt-in read the row the first wrote: both kinds are on');
    const reads = after.calls.filter((c) => c.method === 'GET' && c.path.includes('dan-race'));
    eq(reads.length, 2, 'each opt-in read the row first');
  } finally { HOLD_READS.length = 0; }
});

// ---- Quiet at night and the per-device chain (S29 review; ruling C10-N44) ----
// The client sends quiet only once the server has answered its value on that
// page (an ack never makes it known), so the server's half is this: a quiet
// it is not sent keeps the stored value, and a new row starts with it on.
t.case('a pushSub with no quiet keeps the stored Quiet at night, and a new row starts with it on (ruling C10-N44)', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  // The reviewer's scenario A: the World Boss off, so no read-back, and two
  // Nudges opt-ins from the lobby's button, neither carrying quiet.
  ok((await seedDan('dan-quiet-a', { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false })).ok, 'Dan\'s browser is stored with both kinds on, Quiet at night off');
  eq(await optIn(s, 'dan-quiet-a', { kinds: { nudges: true } }, { kinds: { nudges: true } }), { nudges: true, wb_alerts: true, tz: 'Europe/London', quiet: false },
    'two Nudges opt-ins with no quiet leave Quiet at night off');
  eq(await optIn(s, 'dan-quiet-new', { kinds: { nudges: true } }), { nudges: true, wb_alerts: false, tz: null, quiet: true },
    'a new row starts with Quiet at night on');
});

// A pushPrefs write and an opt-in on one device go through ONE chain: the
// opt-in reads the row, merges and writes, and an off that lands between its
// read and its write would be overwritten by the merge.
t.case('a Nudges off is never undone by an opt-in in flight on the same device (S29 review; ruling C10-N44)', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  const ep = webSub('dan-offrace').endpoint;
  ok((await seedDan('dan-offrace', { nudges: true, wb_alerts: false, tz: null, quiet: true })).ok, 'Dan\'s browser is stored with nudges on');
  const held = gateRead(/dan-offrace/);
  const from = upserts(ep).length;
  // A World Boss opt-in: its read is answered (nudges on) and held.
  send(s, { type: 'pushSub', sub: webSub('dan-offrace'), token: 'tok-dan', kinds: { wb: true }, tz: 'Europe/Paris' });
  if (!ok(await waitFor(() => held.used, 5000), 'the opt-in read the row, and its answer is held')) { held.release(); return; }
  // The player turns Nudges off meanwhile. Without the chain it is read,
  // written and answered here, inside the opt-in's read and write.
  const p0 = frames(s, 'pushPrefs').length;
  send(s, { type: 'pushPrefs', endpoint: ep, nudges: false });
  const early = await next(s, 'pushPrefs', 1500, p0);
  held.release();
  const answer = early || await next(s, 'pushPrefs', 8000, p0);
  ok(await waitFor(() => upserts(ep).length > from, 5000), 'the opt-in was written');
  eq(early, null, 'the off waited for the opt-in in flight on its device');
  eq(answer, { type: 'pushPrefs', row: true, nudges: false, wb: true, quiet: true, tz: 'Europe/Paris' }, 'the off is answered on the row the opt-in wrote');
  eq(kept(rowOf(after, ep)), { nudges: false, wb_alerts: true, tz: 'Europe/Paris', quiet: true }, 'the stored row ends with nudges off and World Boss alerts on');
});

t.case('a read-only pushPrefs, and one for a device with no row, behave as before beside the chain (ruling C10-N44)', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  const ep = webSub('dan-readonly').endpoint;
  ok((await seedDan('dan-readonly', { nudges: true, wb_alerts: false, tz: null, quiet: false })).ok, 'Dan\'s browser is stored');
  const held = gateRead(/dan-readonly/);
  const from = upserts(ep).length;
  send(s, { type: 'pushSub', sub: webSub('dan-readonly'), token: 'tok-dan', kinds: { wb: true }, tz: 'Europe/Paris' });
  if (!ok(await waitFor(() => held.used, 5000), 'the opt-in read the row, and its answer is held')) { held.release(); return; }
  try {
    // A read changes nothing, so it waits for nothing: answered at once,
    // from the row as stored.
    eq(await prefs(s, { endpoint: ep }), { row: true, nudges: true, wb: false, quiet: false, tz: null }, 'a read is answered while an opt-in on the device is in flight, from the stored row');
  } finally { held.release(); }
  ok(await waitFor(() => upserts(ep).length > from, 5000), 'the opt-in was written');
  const none = webSub('dan-norow').endpoint;
  eq(await prefs(s, { endpoint: none, nudges: false }), NO_ROW, 'a change for a device with no row answers no row');
  eq(await prefs(s, { endpoint: none }), NO_ROW, 'and so does a read');
  eq(writesAbout(after, none).length, 0, 'and nothing is written for it');
});

t.case('a row that cannot be read is written as before, and the failure reported', async () => {
  const gate = await afterReady();
  if (!ok(gate.ok, 'the after world is up and probed')) return;
  const s = await danSocket();
  const r0 = hits.reports.length;
  after.failNext(503, 'PGRST000', { method: 'GET', path: /endpoint=eq\.[^&]*dan-fail/ });
  eq(await optIn(s, 'dan-fail', { kinds: { wb: true }, tz: 'Europe/Paris' }), { nudges: false, wb_alerts: true, tz: 'Europe/Paris', quiet: true },
    'the opt-in is still stored, as it was before the read');
  ok(after.calls.some((c) => c.injected && c.path.includes('dan-fail')), 'the read was the one refused');
  ok(await waitFor(() => hits.reports.slice(r0).some((r) => /^pushSubRead: /.test(r.message) && r.side === 'server'), 3000),
    `the failed read is reported (${JSON.stringify(hits.reports.slice(r0).map((r) => r.message))})`);
});

// Every scene starts as soon as both servers are up, so the turn nudges run
// side by side; each case waits for the scene it reads.
ready().then(() => { annScene(); eveScene(); fayScene(); });
await t.run();
