#!/usr/bin/env node
// THE WORLD BOSS STAND (Plan C task C24; spec 12.5, house rule 25).
//
// WHY THIS FILE EXISTS. The World Boss client is proven in two places that
// need a server which is not production: test/wb_e2e.mjs drives the REAL
// server.js over CDP, and tools/worldboss/sim-run.sh shows a whole fight to
// Safari and to the app on the iOS simulator. Both get their server here:
//
//   --real    server.js on a free port with WORLD_BOSS=on, one developer in
//             WB_DEV_IDS (the synthetic DEV_ID below, house rule 27) and
//             SUPABASE_URL at test/fixtures/wb-mock-db.mjs, whose mock
//             PostgREST holds the World Boss tables and the push columns and
//             whose mock GoTrue answers bearer DEV_TOKEN with that linked
//             account. The server's schedule, claims and writes run exactly
//             as against the real tables, on this machine.
//   --script  public/ served as the game serves it, and a WebSocket that
//             answers every hello with the World Boss state and a JOIN with
//             the scripted fight of test/fixtures/wb-frames.mjs fullFight()
//             (a snap, a storm, a merge at 20 s, a defeat at 60 s, the card),
//             its times moved to the moment of the join. The page is given
//             the stand's driver (DRIVER_JS, below), which a simulator run
//             needs because nothing can tap Safari or the app from a script:
//             it presses the page's own buttons when the stand is cued
//             (POST /__stand/go) and reports what the page shows at the
//             marks (POST /__stand/mark, read back at GET /__stand/log).
//   --tls     either of them behind HTTPS and WSS, with a local certificate
//             authority written to the scratch directory (ca.pem), for the
//             app, whose WebSocket is always wss.
//
// What it must never do: listen beyond 127.0.0.1 (every server here, and
// server.js through the BIND_LOOPBACK preload, binds the loopback address
// only); reach the live database or any host but this machine (the mock
// database is on this machine; --script serves a page whose CSP allows only
// its own origin, and config.js turns the cloud off on any host but the
// live one); hold a real account id or a real secret (rule 27); or leave a
// child process running on any way out a process can see (its own end,
// SIGINT and SIGTERM, as a command or as a module; a SIGKILL ends a process
// before it can do anything).
//
// As a module: startStand({ mode: 'real' | 'script', tls, scratch }) ->
//   Promise<{ mode, url, wsUrl, port, ca, db, log(), cue(c, who), close() }>.
// As a command: node tools/worldboss/stand.mjs --real|--script [--tls]
//   [--scratch DIR] [--port N] prints one JSON line ({ready, url, port, ca})
//   and serves until SIGINT or SIGTERM.
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { startWbMockDb } from '../../test/fixtures/wb-mock-db.mjs';
import { fullFight, rebase, SERVER0, FULL } from '../../test/fixtures/wb-frames.mjs';
import { brisbaneDay, dayBounds } from '../../server/worldboss/schedule.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const LOOPBACK = '127.0.0.1';
// The developer, in the synthetic shape house rule 27 allows in tools/, and
// the bearer token the mock GoTrue answers with that linked account.
export const DEV_ID = '00000000-0000-4000-8000-0000000000d1';
export const DEV_TOKEN = 'tok-dev';
// The next spawn --real seeds, so home has a countdown to show, and the one
// --script's state names while nothing is live.
const NEXT_MS = 2 * 3600 * 1000;

// THE MARKS of a scripted fight, in ms after the join, and what each must
// show: 'fight' and 'merge' the HUD and the boss inside the view, 'finale'
// the finale with the boss inside the view, 'card' the score card. The
// driver reports the page at each one; sim-run.sh compares the simulator's
// frame there with headless Chrome's. They sit where the camera is still
// (never while it follows your shell, in the merge's trip to the boss, the
// zoom out after it or the replay), so a frame taken a little early or late
// is the same picture.
export const MARKS = Object.freeze([
  { k: 'm01', at: 1500, kind: 'fight' },
  { k: 'm02', at: 3200, kind: 'fight' },
  { k: 'm03', at: 15000, kind: 'fight' },
  { k: 'm04', at: 18500, kind: 'fight' },
  { k: 'm05', at: 23000, kind: 'merge' },
  { k: 'm06', at: 25200, kind: 'merge' },
  { k: 'm07', at: 34000, kind: 'fight' },
  { k: 'm08', at: 48000, kind: 'fight' },
  { k: 'm09', at: 65000, kind: 'finale' },
  { k: 'm10', at: 74000, kind: 'card' },
].map(Object.freeze));
// How long after the join a scripted fight's recording must run: the last
// mark and a little more.
export const SCRIPT_MS = 78000;

// server.js listens on every interface (server.listen(PORT)); the stand's
// copy must not. This preload, given to its node by --import, makes every
// listen that names a port and no host bind the loopback address instead.
const BIND_LOOPBACK = 'data:text/javascript,' + encodeURIComponent(
  "import net from 'node:net';"
  + 'const L = net.Server.prototype.listen;'
  + 'net.Server.prototype.listen = function (...a) {'
  + "  if ((typeof a[0] === 'number' || /^\\d+$/.test(String(a[0]))) && typeof a[1] !== 'string') a.splice(1, 0, '127.0.0.1');"
  + "  else if (a[0] && typeof a[0] === 'object' && !a[0].host && !a[0].path) a[0] = { ...a[0], host: '127.0.0.1' };"
  + '  return L.apply(this, a);'
  + '};');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, LOOPBACK, () => { const { port } = s.address(); s.close(() => res(port)); });
});

// Everything this process started, killed on every way out. 'exit' covers an
// end of the process's own (its work done, process.exit, the suite's
// watchdog). A SIGINT or SIGTERM ends a process without 'exit' when nothing
// listens for it, which is how a suite that imports this file is stopped
// from outside (a person's Ctrl-C, a kill by PID): then the children are
// killed first and the same signal raised again with this listener gone, so
// the process still ends by that signal, as it would have without this
// file. When anything else listens (the command below, or a suite's own
// handler), that listener decides how the process ends, and 'exit' kills
// the children when it does.
const owned = new Set();
const cleanup = () => { for (const p of owned) { try { p.kill('SIGKILL'); } catch {} } };
process.on('exit', cleanup);
for (const sig of ['SIGINT', 'SIGTERM']) {
  const onSignal = () => {
    if (process.listenerCount(sig) > 1) return;
    cleanup();
    process.removeListener(sig, onSignal);
    process.kill(process.pid, sig);
  };
  process.on(sig, onSignal);
}

// ---- the local certificate authority (--tls) ----------------------------------------------
// A CA made once per scratch directory (ca.pem, ca.key), so a simulator that
// trusted it on an earlier run need not be given a second root, and a server
// certificate for 127.0.0.1 signed by it on every start. Apple's rules for a
// TLS server certificate: the address in subjectAltName, serverAuth, RSA
// 2048 and SHA-256, and at most 398 days (this one: 30).
function makeCerts(dir) {
  mkdirSync(dir, { recursive: true });
  const p = (f) => path.join(dir, f);
  const ssl = (args) => execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
  if (!existsSync(p('ca.pem')) || !existsSync(p('ca.key'))) {
    writeFileSync(p('ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=Cannons and Canyons stand local CA\n'
      + '[v3]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\nsubjectKeyIdentifier=hash\n');
    ssl(['req', '-x509', '-new', '-nodes', '-newkey', 'rsa:2048', '-sha256', '-days', '30', '-config', p('ca.cnf'), '-keyout', p('ca.key'), '-out', p('ca.pem')]);
  }
  writeFileSync(p('srv.ext'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:localhost\n');
  ssl(['req', '-new', '-nodes', '-newkey', 'rsa:2048', '-sha256', '-subj', '/CN=127.0.0.1', '-keyout', p('srv.key'), '-out', p('srv.csr')]);
  ssl(['x509', '-req', '-in', p('srv.csr'), '-CA', p('ca.pem'), '-CAkey', p('ca.key'), '-set_serial', String(Date.now()), '-days', '30', '-sha256', '-extfile', p('srv.ext'), '-out', p('srv.pem')]);
  return { ca: p('ca.pem'), key: readFileSync(p('srv.key')), cert: readFileSync(p('srv.pem')) };
}

// ---- --real: server.js against the mock database --------------------------------------------
async function startReal({ scratch }) {
  const db = await startWbMockDb({ users: { [DEV_TOKEN]: { id: DEV_ID, isGuest: false } } });
  // The next event, two hours away, so home has a countdown (the schedule
  // keeps today's row and tomorrow's and draws whichever is missing; a test
  // boss never touches them). From 22:00 in Brisbane those two hours end on
  // tomorrow's day, and the schedule would draw today's row itself, at a
  // time before it: today's goes in as already missed.
  const t = Date.now(), spawnAt = t + NEXT_MS, today = brisbaneDay(t);
  const rows = [{ day: brisbaneDay(spawnAt), spawn_at: new Date(spawnAt).toISOString(), level: 1 }];
  if (rows[0].day !== today) rows.push({ day: today, spawn_at: new Date(dayBounds(today).start + 60000).toISOString(), level: 1, state: 'missed' });
  for (const row of rows) {
    const seeded = await db.fake.rest('POST', '/world_boss_events', row, 'return=representation');
    if (seeded.status !== 201) throw new Error(`stand: seeding the event of ${row.day}: ${seeded.status} ${JSON.stringify(seeded.data)}`);
  }
  const port = await freePort();
  const base = { ...process.env };
  // The World Boss's switches, the database and every push service are this
  // file's to set: none is inherited, so no key in the shell reaches a
  // service from here.
  for (const k of Object.keys(base)) {
    if (/^(WORLD_BOSS|WB_|SUPABASE_|APNS_|APPLE_TEAM_ID$|FIREBASE_|FCM_|VAPID_|PUSH_EXTRA_HOSTS$|MAX_ROOMS$|MAX_HELD_ROOMS$|PORT$)/.test(k)) delete base[k];
  }
  const child = spawn(process.execPath, ['--import', BIND_LOOPBACK, 'server.js'], {
    cwd: ROOT,
    env: { ...base, PORT: String(port), WORLD_BOSS: 'on', WB_DEV_IDS: DEV_ID, SUPABASE_URL: db.url, SUPABASE_PUBLISHABLE_KEY: 'pk_test', SUPABASE_SECRET_KEY: 'sk_test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  owned.add(child);
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    if (child.exitCode !== null) break;
    try { const r = await fetch(`http://${LOOPBACK}:${port}/health`, { signal: AbortSignal.timeout(1500) }); up = r.ok; } catch {}
    if (!up) await sleep(150);
  }
  if (!up) { try { child.kill('SIGKILL'); } catch {} await db.close(); throw new Error('stand: server.js never answered /health: ' + out.slice(-800)); }
  const stop = async () => {
    if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]); }
    try { child.kill('SIGKILL'); } catch {}
    owned.delete(child);
    await db.close();
  };
  return { port, db, spawnAt, log: () => out, stop };
}

// A TLS front for --real: requests and WebSocket upgrades passed to server.js
// as they came.
function tlsFront(certs, backPort) {
  const front = https.createServer({ key: certs.key, cert: certs.cert }, (req, res) => {
    const up = http.request({ host: LOOPBACK, port: backPort, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  front.on('upgrade', (req, sock, head) => {
    const back = net.connect(backPort, LOOPBACK, () => {
      back.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n\r\n');
      if (head && head.length) back.write(head);
      sock.pipe(back); back.pipe(sock);
    });
    const end = () => { sock.destroy(); back.destroy(); };
    back.on('error', end); sock.on('error', end);
  });
  return front;
}

// ---- --script: public/ and the scripted fight -------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

// THE DRIVER, served at /__stand/drive.js and loaded by the page before any
// of its own scripts (--script puts its tag ahead of config.js; sim-run.sh
// puts the same text at the end of the app's copy of config.js, with
// window.__STAND_BASE naming the stand). It never changes what the game
// draws or sends: it sets what a first launch would ask about (the intro,
// the coach card, the aim guide and the fight's first-time card off, Arena
// detail High so Auto cannot pick differently on two browsers), presses the
// page's own buttons when the stand is cued, and reports.
export const DRIVER_JS = String.raw`// tools/worldboss/stand.mjs's page driver (task C24). Not part of the game.
(() => {
  if (window.__standDriver) return;
  window.__standDriver = true;
  const BASE = typeof window.__STAND_BASE === 'string' ? window.__STAND_BASE : '';
  let who = typeof window.__STAND_WHO === 'string' ? window.__STAND_WHO : '';
  try { who = who || new URLSearchParams(location.search).get('who') || 'page'; } catch (e) { who = who || 'page'; }
  window.__ccNoIntro = true;
  try { for (const [k, v] of [['cc_coach', '1'], ['cc_aim_guide', '1'], ['cc_wb_seen', '1'], ['cc_wb_detail', 'high']]) localStorage.setItem(k, v); } catch (e) {}
  const post = (p, body) => fetch(BASE + p, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(Object.assign({ who }, body || {})) }).then((r) => r.json());
  const q = (s) => document.querySelector(s);
  const shown = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
  const wait = (test, ms) => new Promise((res) => {
    const t0 = Date.now();
    const k = setInterval(() => { let v = false; try { v = !!test(); } catch (e) {} if (v || Date.now() - t0 > ms) { clearInterval(k); res(v); } }, 100);
  });
  let mods = null;
  // The game's own modules, by the page's address (a dynamic import in this
  // script resolves against the script's own URL, which is the stand's).
  const mod = (f) => import(new URL('wb/' + f, document.baseURI).href);
  const load = () => mods || (mods = Promise.all([mod('boss-script.js'), mod('wb-camera.js'), mod('wb-const.js')]));
  async function facts() {
    const o = { t: Date.now(), iw: innerWidth, ih: innerHeight, dpr: devicePixelRatio, sw: screen.width, sh: screen.height, ua: navigator.userAgent };
    if (window.visualViewport) o.vv = [visualViewport.offsetLeft, visualViewport.offsetTop, visualViewport.width, visualViewport.height];
    const cv = q('#canvas');
    if (cv) { const r = cv.getBoundingClientRect(); o.canvas = [r.left, r.top, r.width, r.height]; }
    // Where the page is on the screen: the body's box (the landscape shim
    // turns it), the viewport heights CSS sees and the safe areas, so a
    // screen recording can be cut to the page.
    const br = document.body.getBoundingClientRect();
    o.body = [br.left, br.top, br.width, br.height];
    const pr = document.createElement('div');
    pr.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.documentElement.appendChild(pr);
    const cs = getComputedStyle(pr);
    o.sa = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(parseFloat);
    o.vh = ['100vh', '100dvh', '100lvh', '100svh'].map((h) => { pr.style.height = h; return pr.getBoundingClientRect().height - o.sa[0] - o.sa[2]; });
    pr.remove();
    o.hud = shown(q('#wbHud .whud'));
    o.card = shown(q('.wbc'));
    o.sheet = shown(q('.wba'));
    // The score card's own box, CONTINUE's and the player list's, each as
    // [left, top, right, bottom] in this page's own frame (the layout
    // viewport, CSS px, as getBoundingClientRect gives them, so the shim's
    // turn is already in them), or null when it is not on the page:
    // sim-run.sh compares the card mark inside the card's box, and checks
    // all three lie inside the visible page.
    const box = (s) => { const e = q(s); if (!shown(e)) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; };
    if (o.card) o.boxes = { card: box('.wbc .sc'), go: box('.wbc .go'), list: box('.wbc .list') };
    try {
      const P = typeof WB !== 'undefined' && WB && WB.active() ? WB.peek() : null;
      if (P) {
        o.serverNow = P.serverNow; o.cine = P.cine.kind; o.drawn = P.drawnAt !== null;
        o.name = (q('#wbHud .bn') || {}).textContent || '';
        const [BS, CAM, C] = await load();
        const pose = BS.poseAt(P.f.boss.script, P.serverNow);
        const s = CAM.toScreen(P.cam, null, C.WB_FX + pose.x01 * C.WB_FW, pose.y01 * C.WB_H);
        o.boss = { sx: Math.round(s.x), sy: Math.round(s.y), vw: P.cam.vw, vh: P.cam.vh, inView: s.x >= 0 && s.x <= P.cam.vw && s.y >= 0 && s.y <= P.cam.vh };
      }
    } catch (e) { o.err = String((e && e.message) || e); }
    return o;
  }
  const report = async (k, extra) => { try { await post('/__stand/mark', Object.assign({ k }, extra || {}, await facts())); } catch (e) {} };
  const panel = (re) => { const b = q('#bay .wbt'); return b && re.test(b.className) && shown(b) ? b : null; };
  const ACT = {
    join: async () => { const ok = await wait(() => panel(/\bs-(live|mega)\b/), 20000); if (ok) panel(/\bs-(live|mega)\b/).click(); return { ok }; },
    bell: async () => {
      const ok = await wait(() => panel(/\bs-(count|final)\b/), 20000);
      if (ok) panel(/\bs-(count|final)\b/).click();
      return { ok, sheet: ok && (await wait(() => shown(q('.wba')), 5000)) };
    },
    turnon: async () => { const b = q('.wba [data-k=on]'); if (!shown(b)) return { ok: false }; b.click(); return { ok: true }; },
    look: async () => ({ ok: true }),
  };
  // T0: a join the stand recorded before this page loaded was another page's
  // (the app's copy of the driver has one tag on every simulator).
  let seq = -1, booted = false, J = null, busy = false;
  const T0 = Date.now();
  const timers = [];
  async function step() {
    if (busy) return;
    busy = true;
    try {
      const c = await post('/__stand/cue');
      // A cue given before this page was up was for an earlier page: take its
      // number as seen, so only cues from now on are acted on.
      if (!booted && window.Bay && typeof S !== 'undefined' && S.connected === true && q('#bay .lbar')) { booted = true; seq = c.seq; await report('boot'); }
      if (booted && c.seq !== seq) {
        seq = c.seq;
        if ((c.who === '*' || c.who === who) && ACT[c.cue]) await report(c.cue, { r: await ACT[c.cue]() });
      }
      if (c.join && c.join.who === who && c.join.at !== J && c.join.at >= T0) {
        J = c.join.at;
        for (const t of timers.splice(0)) clearTimeout(t);
        for (const m of c.marks) timers.push(setTimeout(() => report(m.k, { at: m.at, kind: m.kind }), Math.max(0, J + m.at - Date.now())));
      }
    } catch (e) {} finally { busy = false; }
  }
  setInterval(step, 250);
})();
`;

function startScriptWorld() {
  const nextAt = Date.now() + NEXT_MS;
  const W = { live: false, cue: { seq: 0, cue: '', who: '*' }, join: null, joins: [], marks: [], sockets: new Set(), lastCue: { who: '*', at: 0 } };
  W.state = () => ({
    type: 'wb', op: 'state', on: true, next: W.live ? null : nextAt,
    live: W.live ? { lv: 1, boss: 'cratermaw', arena: 'lunar', mega: false, ends: Date.now() + 8 * 60000, players: FULL.N - 1, full: false } : null,
    now: Date.now(),
  });
  W.broadcast = () => { for (const s of W.sockets) if (s.readyState === 1) s.send(JSON.stringify(W.state())); };
  W.go = ({ cue, who = '*' } = {}) => {
    if (cue === 'join') W.live = true;
    if (cue === 'bell') W.live = false;
    W.cue = { seq: W.cue.seq + 1, cue: String(cue || ''), who: String(who) };
    W.lastCue = { who: String(who), at: Date.now() };
    W.broadcast();
    return W.cue;
  };
  W.onSocket = (ws) => {
    W.sockets.add(ws);
    let timers = [];
    const stopFight = () => { for (const t of timers) clearTimeout(t); timers = []; };
    const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
    ws.on('close', () => { stopFight(); W.sockets.delete(ws); });
    ws.on('message', (d) => {
      let m;
      try { m = JSON.parse(String(d)); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.type === 'hello') { send(W.state()); return; }
      if (m.type === 'name') { send({ type: 'name', ok: true, name: typeof m.name === 'string' && m.name ? m.name.slice(0, 24) : 'Stand Pilot' }); return; }
      if (m.type !== 'wb') return;
      if (m.op === 'join' && !timers.length) {
        // The scripted fight, moved to now: the snap at once, every other
        // frame at its own moment after it.
        const J = Date.now();
        const { snap, frames } = fullFight({ seed: 1 });
        const shift = J - SERVER0;
        const who = Date.now() - W.lastCue.at < 30000 ? W.lastCue.who : '?';
        W.join = { at: J, who };
        W.joins.push({ at: J, who });
        send(rebase(snap, shift));
        for (const f of frames) {
          const m2 = rebase(f.m, shift);
          timers.push(setTimeout(() => send(m2), f.at - SERVER0));
        }
        timers.push(setTimeout(() => { timers = []; }, SCRIPT_MS));
        return;
      }
      if (m.op === 'leave') { stopFight(); send(W.state()); }
    });
  };
  return W;
}

function scriptHandler(W, origin) {
  const CSP = ["default-src 'self'", "base-uri 'self'", "object-src 'none'", "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'",
    "script-src 'self'", `connect-src 'self' ${origin.replace(/^http/, 'ws')}`, "worker-src 'self'", "manifest-src 'self'"].join('; ');
  const json = (res, v, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(v)); };
  const body = (req) => new Promise((resolve) => { let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); }); req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } }); });
  return async (req, res) => {
    let u;
    try { u = new URL(req.url, origin); } catch { res.writeHead(400); res.end(); return; }
    const p = u.pathname;
    if (p === '/health') return json(res, { ok: true, mode: 'script' });
    if (p.startsWith('/__stand/')) {
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' }); res.end(); return; }
      if (p === '/__stand/drive.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP }); res.end(DRIVER_JS); return; }
      const b = req.method === 'POST' ? await body(req) : {};
      if (p === '/__stand/cue') return json(res, { ...W.cue, join: W.join, marks: MARKS });
      if (p === '/__stand/go') return json(res, W.go({ cue: u.searchParams.get('cue') || b.cue, who: u.searchParams.get('who') || b.who || '*' }));
      if (p === '/__stand/mark') { W.marks.push({ ...b, got: Date.now() }); return json(res, { ok: true }); }
      if (p === '/__stand/log') return json(res, { joins: W.joins, marks: W.marks, cue: W.cue });
      return json(res, { error: 'unknown' }, 404);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let rel;
    try { rel = decodeURIComponent(p); } catch { res.writeHead(400); res.end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC + path.sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); return; }
    let data = readFileSync(file);
    if (file === path.join(PUBLIC, 'index.html')) {
      const html = data.toString('utf8');
      const at = html.indexOf('<script src="config.js');
      if (at < 0) { res.writeHead(500); res.end('stand: index.html has no config.js tag to put the driver ahead of'); return; }
      data = Buffer.from(html.slice(0, at) + '<script src="/__stand/drive.js"></script>\n' + html.slice(at));
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : data);
  };
}

// ---- the stand ------------------------------------------------------------------------------------
export async function startStand({ mode, tls = false, scratch = path.join(tmpdir(), 'cc-stand'), port = 0 } = {}) {
  if (mode !== 'real' && mode !== 'script') throw new TypeError(`startStand: mode is 'real' or 'script', not ${String(mode)}`);
  const certs = tls ? makeCerts(scratch) : null;
  const scheme = tls ? 'https' : 'http';
  if (mode === 'real') {
    const R = await startReal({ scratch });
    if (!tls) {
      const url = `http://${LOOPBACK}:${R.port}`;
      return { mode, url, wsUrl: `ws://${LOOPBACK}:${R.port}/ws`, port: R.port, ca: null, db: R.db, spawnAt: R.spawnAt, log: R.log, close: R.stop };
    }
    const front = tlsFront(certs, R.port);
    const fp = port || (await freePort());
    await new Promise((res, rej) => { front.once('error', rej); front.listen(fp, LOOPBACK, res); });
    return {
      mode, url: `https://${LOOPBACK}:${fp}`, wsUrl: `wss://${LOOPBACK}:${fp}/ws`, port: fp, ca: certs.ca, db: R.db, spawnAt: R.spawnAt, log: R.log,
      close: async () => { front.closeAllConnections?.(); await new Promise((r) => front.close(() => r())); await R.stop(); },
    };
  }
  const W = startScriptWorld();
  const fp = port || (await freePort());
  const origin = `${scheme}://${LOOPBACK}:${fp}`;
  const handler = scriptHandler(W, origin);
  const srv = tls ? https.createServer({ key: certs.key, cert: certs.cert }, handler) : http.createServer(handler);
  const wss = new WebSocketServer({ server: srv, path: '/ws' });
  wss.on('connection', (ws) => W.onSocket(ws));
  await new Promise((res, rej) => { srv.once('error', rej); srv.listen(fp, LOOPBACK, res); });
  return {
    mode, url: origin, wsUrl: `${tls ? 'wss' : 'ws'}://${LOOPBACK}:${fp}/ws`, port: fp, ca: certs ? certs.ca : null, db: null,
    log: () => ({ joins: W.joins, marks: W.marks }), cue: (cue, who) => W.go({ cue, who }),
    close: async () => {
      for (const s of W.sockets) { try { s.terminate(); } catch {} }
      wss.close();
      srv.closeAllConnections?.();
      await new Promise((r) => srv.close(() => r()));
    },
  };
}

// ---- the command ------------------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2);
  const val = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
  const mode = a.includes('--real') ? 'real' : a.includes('--script') ? 'script' : null;
  if (!mode || (a.includes('--real') && a.includes('--script'))) {
    console.error('usage: node tools/worldboss/stand.mjs --real|--script [--tls] [--scratch DIR] [--port N]');
    process.exit(2);
  }
  const scratch = val('--scratch') || path.join(tmpdir(), 'cc-stand');
  startStand({ mode, tls: a.includes('--tls'), scratch, port: Number(val('--port')) || 0 }).then((st) => {
    console.log(JSON.stringify({ ready: true, mode: st.mode, url: st.url, wsUrl: st.wsUrl, port: st.port, ca: st.ca, pid: process.pid }));
    const bye = async () => { try { await st.close(); } finally { process.exit(0); } };
    process.on('SIGINT', bye);
    process.on('SIGTERM', bye);
  }, (e) => { console.error('stand: ' + ((e && e.stack) || e)); process.exit(1); });
}
