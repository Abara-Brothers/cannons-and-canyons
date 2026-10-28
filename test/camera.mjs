// The shot-follow camera in the page (Plan K; spec 2.16, 6.6, 6.12; the
// owner's answer 50: "All shots, but only yours in World Boss"). Zoomed in,
// a shell that leaves the screen makes the camera zoom out; if it leaves that
// zoomed-out view too, the camera follows it (the shot has priority) to the
// end, holds on the impact and flies back to YOUR tank at your zoom. Matches
// are started the way a player starts them (home's Launch, then Start Game)
// against the computer, FIRE is a real press, and the other shots are real
// shots replayed by the page's own playback (REPLAY below). Headless Chrome
// over CDP at 874x402 and deviceScaleFactor 3; skips without Chrome.
//
// WHY THIS EXISTS: nothing else watches the camera during a shot. The owner's
// rule spans five modes, every weapon, the killcam and reduced motion, and
// each of them fails silently, as a shell flying out of view: no throw, no
// red HUD, just a player who never sees where the shot went. So every check
// here reads the camera the page actually drew, frame by frame, against the
// test's own formulas, never against the code under test.
//
// Self-hosted: spawns its own server on a free port. Exit 3 = SKIP when Chrome
// is absent.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(CHROME)) { console.log(`SKIP  camera tests -- no Chrome at ${CHROME}`); process.exit(3); }
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const errors = [];
const ok = (m) => console.log('  ok -- ' + m);
const fail = (m) => { errors.push(m); console.error('FAIL ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });

// Every CDP call has a deadline, and so does the whole run, the same way
// test/dock.mjs does it: a Chrome or a server that stops answering fails the
// suite loudly and never hangs it. Every way out takes Chrome and the server
// with it, registered before either is spawned.
const CDP_MS = 15000;                                           // one call
const RUN_MS = 600000;                                          // the whole suite
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });
let srv = null, chrome = null, prof = null;
const cleanup = () => {
  try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv && srv.kill('SIGKILL'); } catch {}
  try { prof && rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
};
process.on('exit', cleanup);
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });
const watchdog = setTimeout(() => { console.error(`FAIL camera overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);

// ---- server ----------------------------------------------------------------
// The CPU keeps its shipped pace (BOT_FIRE_MS is NOT shortened). A shorter
// wind-up also shortens the server's wait for the replay to finish, so on a
// loaded machine a CPU could fire while this page is still replaying the last
// shot, and its turn would never be seen with no shot in flight.
const appPort = await freePort();
srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(appPort) }, stdio: 'ignore' });
let up = false;
for (let i = 0; i < 80; i++) { try { await get(`http://127.0.0.1:${appPort}/health`); up = true; break; } catch {} await sleep(150); }
if (!up) { console.error('FAIL camera: server never came up'); process.exit(1); }

// ---- browser ---------------------------------------------------------------
const dbg = await freePort(); prof = join(tmpdir(), `cc-camera-${dbg}`); rmSync(prof, { recursive: true, force: true });
chrome = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 60; i++) { try { const l = await (await get(`http://127.0.0.1:${dbg}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; } } catch {} await sleep(200); }
if (!wsUrl) { console.error('FAIL camera: Chrome never offered a page to drive'); process.exit(1); }
let id = 0; const pend = new Map(); const ws = new WebSocket(wsUrl);
await Promise.race([new Promise((r) => (ws.onopen = r)), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
// Uncaught page exceptions are collected: a throw inside the camera would land
// in the frame loop's recovery path, which snaps the camera and hides it.
const pageErrors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails || {};
    pageErrors.push((d.exception && d.exception.description) || d.text || 'exception');
    return;
  }
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
    pageErrors.push('console.error: ' + (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
    return;
  }
  const p = pend.get(m.id); if (!p) return; pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  const t = setTimeout(() => { pend.delete(i); rej(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pend.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description)); return r.result.value; };
const until = async (expr, ms, step = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return true; await sleep(step); } return ev(expr).catch(() => false); };
await send('Page.enable'); await send('Runtime.enable');
// The cold-start intro, the first-battle coach card and the first-play aim
// demo are all off: each covers the battlefield, and none is under test here.
await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__ccNoIntro = true;
  try { localStorage.setItem('cc_coach', '1'); localStorage.setItem('cc_aim_guide', '1'); } catch {}` });
// A phone in landscape at 3x, the size the spec's camera numbers are read at.
await send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 3, mobile: false });
// A headless page has no focus until its first real input, and that input
// then fires the window's focus event, which the game takes for a return
// from the background (resyncOnReturn): the snapshot it asks for ends the
// shot in flight under the test's fingers. A phone's page has focus all
// along, so this one is held focused from the start.
await send('Emulation.setFocusEmulationEnabled', { enabled: true });

// ---- helpers ---------------------------------------------------------------
const READY = `typeof intent === 'function' && typeof cameraTarget === 'function' && !!window.Bay && S.connected === true`;
async function newDocument(what) {
  if (!(await until(`!window.__oldDoc && (${READY})`, 15000, 150))) throw new Error(what + ': the page never came back ready');
}
async function load() {
  await ev('window.__oldDoc = true').catch(() => {});
  await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
  await newDocument('load');
  await until(`!!document.querySelector('#bay .lbar')`, 8000);
  await ev(`(window.showToast = () => {}, true)`);
}
async function leave() {
  await ev(`(window.__oldDoc = true, $('leaveYesBtn').click(), true)`);
  await newDocument('leave');
  if (!(await until(`!!document.querySelector('#bay .lbar') && !S.playing`, 8000))) throw new Error('leave: never landed on the bay home');
  await ev(`(window.showToast = () => {}, true)`);
}
// Home's Launch, then Match setup's Start Game, the way a player starts one.
// Duel and Free-for-all are against the computer; golf is a solo round. The
// dock's remembered state is written first: every new battle reads it back,
// and the dock open or shut changes the canvas the camera frames.
async function launch(mode, { shut = false } = {}) {
  await ev(`(() => { try { localStorage.setItem('cc_dock_shut', ${JSON.stringify(shut ? '1' : '0')}); } catch {}
    ccMode = ${JSON.stringify(mode)}; Bay.show('home'); document.querySelector('#bay .launch').click();
    document.querySelector('#bay .pfoot [data-launch]').click(); return true; })()`);
  if (!(await until(`S.playing === true && S.mode === ${JSON.stringify(mode)} && $('game').classList.contains('active')`, 15000)))
    throw new Error('launch ' + mode + ': no match: ' + JSON.stringify(await ev(`({ playing: S.playing, mode: S.mode })`)));
}
const near = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-12);
// Let the camera's own easing run until it rests on its target.
const settle = (ms = 4000) => until(`(() => { const t = cameraTarget(); return Math.abs(cam.zoom - t.tz) <= 0.004 * t.tz; })()`, ms, 60);

const MY_TURN = `S.playing && S.turn === S.you && !S.anim && !S.killcam && !S.shotSent && !(typeof followEngaged === 'function' && followEngaged())`;
const THEIR_TURN = `S.playing && S.turn !== S.you && !S.anim && !S.killcam`;
const SHOT_OVER = `!S.anim && !(typeof followEngaged === 'function' && followEngaged())`;
// One row per frame, registered after the frame loop so it reads what that frame drew. The box
// is the test's own (live = past its visible start and not done), never the code under test's.
// `sid` numbers the playback's own shot object (S.anim), so the log splits into shots even when
// one starts the frame another ends; `fz` is the follow's own zoom; `ltz` is the zoom of the
// player's own framing with the killcam's blend, the camera as it was before the follow existed.
const LOG_ON = `(() => { window.__cam = []; window.__camOn = true; window.__sids = new WeakMap(); window.__sidN = 0;
  const tick = () => { if (!window.__camOn) return;
    const A = S.anim; let box = null, done = false;
    if (A && Array.isArray(A.projectiles)) { done = A.projectiles.every((p) => p.done);
      for (const p of A.projectiles) { if (p.done || A.elapsed - p.delay < p.from) continue; const q = projPos(p); if (!q) continue;
        box = box ? { x0: Math.min(box.x0, q.x), y0: Math.min(box.y0, q.y), x1: Math.max(box.x1, q.x), y1: Math.max(box.y1, q.y) } : { x0: q.x, y0: q.y, x1: q.x, y1: q.y }; } }
    const top = cam.cy - view.cssH / (2 * cam.zoom); let sky = null;
    if (top < 0) { const d = ctx.getImageData(0, 0, canvas.width, 2).data; sky = 255; for (let i = 3; i < d.length; i += 4) sky = Math.min(sky, d[i]); }
    const F = S.followTo, T = cameraTarget();
    const sid = A ? (__sids.get(A) || (__sids.set(A, ++window.__sidN), window.__sidN)) : null;
    __cam.push({ t: performance.now() / 1000, x: cam.cx, y: cam.cy, z: cam.zoom, w: view.cssW, h: view.cssH, W: WW(),
      ph: S.follow ? S.follow.phase : null, mix: F ? F.mix : null, cut: !!(F && F.cut), fz: F ? F.z : null, tz: T.tz, tx: T.tx, ty: T.ty,
      ltz: framingTarget(S.userZoom, S.panX || 0, S.panY || 0, aimFocusActive(), S.killcam).tz, box, done, sid, by: A && A.m ? A.m.by : null, kc: S.killcam ? S.killcam.phase : null, f: aimFocusActive(),
      uz: S.userZoom, me: S.you, turn: S.turn, sky, golf: S.mode === 'golf' });
    if (__cam.length > 20000) __cam.shift(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return true; })()`;
const LOG_OFF = `(() => { window.__camOn = false; return window.__cam; })()`;
// A real shot: the page's own game-core simulates it on the live terrain and tanks, and the real
// playback (enqueueShot) replays it, with no server turn spent. Same physics as a fired shot.
const REPLAY = ({ weapon, angle, power, by = 'S.you', moveTanks = false, killcam = false }) => `import('./game-core.js').then((gc) => {
  const by = ${by}, st = { terrain: S.terrain.slice(), tanks: S.tanks.map((t, i) => ({ x: t.x, y: t.y, alive: S.alive[i] !== false })), lavaY: S.lavaY, biome: S.biome };
  const r = gc.simulateShot(st, { by, weapon: ${JSON.stringify(weapon)}, angle: ${angle}, power: ${power}, dir: facingOf(by) });
  const det = r.projectiles[0] && r.projectiles[0].det;
  enqueueShot({ type: 'shot', by, weapon: ${JSON.stringify(weapon)}, projectiles: r.projectiles, terrainDiff: null,
    tanks: ${moveTanks ? 'r.tanks.map((t) => ({ x: t.x, y: t.y }))' : 'S.tanks.map((t) => ({ x: t.x, y: t.y }))'},
    hp: S.hp.slice(), damage: [], hazards: S.hazards, scorch: S.scorch, alive: S.alive.slice(),
    killcam: ${killcam ? '(det ? { seat: (S.you + 1) % S.n, proj: 0, x: det.x, y: det.y } : null)' : 'null'} });
  return { n: r.projectiles.length, last: r.projectiles.map((p) => p.path[p.path.length - 1]), tank: r.tanks[by] };
})`;

// ---- checks over a log (the test's own formulas) ----------------------------
// Each returns its violations; an empty list is a pass.
const edges = (r) => ({ l: r.x - r.w / (2 * r.z), r: r.x + r.w / (2 * r.z), t: r.y - r.h / (2 * r.z), b: r.y + r.h / (2 * r.z) });
const centre = (b) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const engaged = (r) => r.mix !== null;
const killcamOn = (r) => r.kc === 'run' || r.kc === 'hold' || r.kc === 'out';
// Spec 6.6: the shot "leaves the visible frame" when any part of its box is
// outside `row`'s view inset by `m` of the view's width and height.
function outside(box, row, m) {
  const hx = (0.5 - m) * row.w / row.z, hy = (0.5 - m) * row.h / row.z;
  return box.x0 < row.x - hx || box.x1 > row.x + hx || box.y0 < row.y - hy || box.y1 > row.y + hy;
}
// The log split into shots, by the playback's own shot object. Rows after a
// shot's playback ended (sid null) stay with it: the hold on the impact and
// the flight back outlive S.anim. Rows before the first shot belong to none.
function shots(log) {
  const out = []; let cur = null;
  for (const r of log) {
    if (r.sid !== null && (!cur || cur.sid !== r.sid)) { cur = { sid: r.sid, rows: [] }; out.push(cur); }
    if (cur) cur.rows.push(r);
  }
  return out;
}
// Every frame whose box is outside the camera that frame started from (the
// row before) at the 6% margin has the follow engaged, unless the killcam
// holds the camera or the player cancelled the follow for that shot.
function zoomOutOnLeave(log) {
  const bad = [];
  for (let i = 1; i < log.length; i++) {
    const a = log[i - 1], r = log[i];
    if (!r.box || killcamOn(r) || a.ph === 'off' || r.ph === 'off') continue;
    if (outside(r.box, a, 0.06) && r.mix === null) bad.push({ i, t: r.t, box: r.box, cam: [a.x, a.y, a.z], ph: r.ph });
  }
  return bad;
}
// Once following, the shell stays on screen: the box centre is inside the
// view that frame drew, except where the view rests on the horizontal world
// clamp (which is never lifted, so a shell past the side may leave it).
function keptInView(log) {
  const bad = [];
  for (const s of shots(log)) {
    const k = s.rows.findIndex((r) => r.ph === 'follow');
    if (k < 0) continue;
    for (const r of s.rows.slice(k + 1)) {
      if (r.ph !== 'follow' || !r.box) continue;
      const e = edges(r), c = centre(r.box), pad = r.golf ? 40 / r.z : 0;
      if (Math.abs(e.l - (0 - pad)) < 1e-6 || Math.abs(e.r - (r.W + pad)) < 1e-6) continue;
      if (c.x < e.l || c.x > e.r || c.y < e.t || c.y > e.b) bad.push({ sid: s.sid, t: r.t, c, e });
    }
  }
  return bad;
}
// No ceiling: the highest point the shot reached while followed is inside
// the view of that frame, and wherever the camera looks above the world's top
// edge the canvas is still fully painted (the sky is drawn, nothing shows
// through).
function apex(log) {
  const bad = [];
  for (const s of shots(log)) {
    let hi = null;
    for (const r of s.rows) if (engaged(r) && r.box && (!hi || r.box.y0 < hi.box.y0)) hi = r;
    if (hi) { const e = edges(hi); if (!(e.t <= hi.box.y0 && hi.box.y0 <= e.b)) bad.push({ sid: s.sid, t: hi.t, y0: hi.box.y0, top: e.t, bottom: e.b }); }
  }
  for (const r of log) if (r.sky !== null && r.sky !== 255) bad.push({ t: r.t, sky: r.sky });
  return bad;
}
// The time from row a to row b, against `want` seconds, to within one frame:
// [-m, m + s], where m is the largest frame interval in the span and s the
// time the frame loop's 50 ms dt cap dropped in it.
function span(rows, a, b, want) {
  let m = 0, s = 0;
  for (let k = a + 1; k <= b; k++) { const d = rows[k].t - rows[k - 1].t; m = Math.max(m, d); s += Math.max(0, d - 0.05); }
  const T = rows[b].t - rows[a].t;
  return { T: +T.toFixed(4), ok: T - want >= -m && T - want <= m + s, m: +m.toFixed(4), s: +s.toFixed(4) };
}
// Every followed shot (engaged and never cancelled) holds on its end for
// 0.5 s from the frame it ended, then flies back for 0.9 s and hands the
// camera back. A new shot may start during the flight back, and then starts
// its own follow, so that flight back is not timed.
function holdBack(log) {
  const bad = [], all = shots(log);
  all.forEach((s, si) => {
    const rows = s.rows;
    if (!rows.some(engaged) || rows.some((r) => r.ph === 'off')) return;
    const h = rows.findIndex((r) => r.ph === 'hold');
    const d = rows.findIndex((r) => r.sid === s.sid && r.done);
    if (h < 0) { bad.push({ sid: s.sid, why: 'never held on the end' }); return; }
    if (h !== d) bad.push({ sid: s.sid, why: 'the hold did not start on the frame the shot ended', hold: h, done: d });
    const b = rows.findIndex((r, k) => k > h && r.ph === 'back');
    if (b < 0) { bad.push({ sid: s.sid, why: 'never flew back' }); return; }
    const hs = span(rows, h, b, 0.5);
    if (!hs.ok) bad.push({ sid: s.sid, why: 'hold is not 0.5 s', ...hs });
    const e = rows.findIndex((r, k) => k > b && r.ph !== 'back');
    if (e < 0) { if (si === all.length - 1) bad.push({ sid: s.sid, why: 'still flying back when the log ended' }); return; }
    if (rows[e].ph !== null) { bad.push({ sid: s.sid, why: 'left the flight back for ' + rows[e].ph }); return; }
    const bs = span(rows, b, e, 0.9);
    if (!bs.ok) bad.push({ sid: s.sid, why: 'flight back is not 0.9 s', ...bs });
  });
  return bad;
}
const engagedRows = (log, pred) => log.filter((r) => engaged(r) && pred(r));
const show = (list) => JSON.stringify(list.slice(0, 3)) + (list.length > 3 ? ` (+${list.length - 3} more)` : '');

// ---- sections ----------------------------------------------------------------
// Each section runs on its own: a throw is reported as that section stopping,
// and the next section starts from a fresh page. A section also fails on any
// page error and on a frame that recovered from a throw (frameFailAt), which
// would otherwise hide a broken camera behind snapCamera().
let fresh = true;
async function section(n, body) {
  const errs0 = pageErrors.length;
  try {
    await body();
  } catch (e) {
    fail(`${n}: stopped: ${e && e.message}`);
    fresh = true;
  }
  if (pageErrors.length > errs0) { fail(`${n}: page errors: ` + JSON.stringify(pageErrors.slice(errs0, errs0 + 5))); fresh = true; }
  const ff = await ev(`frameFailAt`).catch(() => null);
  if (ff !== 0) { fail(`${n}: a frame recovered from a throw (frameFailAt ${ff})`); fresh = true; }
}
// A fresh page on the bay home. A page left in a match would resume that
// match on a reload (cc_resume), so the match is left first, the way a
// player leaves it (which reloads the page); failing that, the resume record
// is dropped and the page reloaded.
async function freshPage() {
  if (await ev(`!!(window.S && S.playing)`).catch(() => false)) { try { await leave(); return; } catch {} }
  await ev(`(() => { try { localStorage.removeItem('cc_resume'); } catch {} return true; })()`).catch(() => {});
  await load();
}
// A duel against the computer, on the player's turn: the match the earlier
// section left, or a fresh page and a fresh match after a section stopped.
async function duelTurn() {
  if (fresh) { await freshPage(); await launch('duel', { shut: false }); fresh = false; }
  if (!(await until(MY_TURN, 60000))) throw new Error('never the player\'s turn: ' + JSON.stringify(await ev(`({ playing: S.playing, turn: S.turn, you: S.you, anim: !!S.anim, kc: !!S.killcam, sent: S.shotSent })`)));
}
async function zoomedIn() {
  await ev(`(S.userZoom = 2.5, S.panX = 0, S.panY = 0, true)`);
  await settle();
}

// ---- 1. a real duel shot, then the CPU's -----------------------------------
await section(1, async () => {
  await duelTurn();
  await zoomedIn();
  await ev(LOG_ON);
  await ev(`(() => { S.selected = 'cannon'; Object.assign(myAim(), { angle: 80, power: 100 }); const b = $('fireBtn');
    if (b.disabled) throw new Error('FIRE is disabled on your turn'); b.click(); return true; })()`);
  const theirs = await until(THEIR_TURN, 30000, 50);
  const back = theirs && await until(MY_TURN, 60000, 50);
  await sleep(2000);
  const log = await ev(LOG_OFF);
  const st = await ev(`({ playing: S.playing, mine: S.turn === S.you })`);
  const zo = zoomOutOnLeave(log), kv = keptInView(log), ap = apex(log), hb = holdBack(log);
  const skyRows = log.filter((r) => r.sky !== null).length;
  if (zo.length === 0) ok(`1: on all ${log.length} frames, a shot outside the camera it started from (6% margin) had the follow engaged`);
  else fail('1: zoomOutOnLeave: the shot left the screen and the camera stayed ' + show(zo));
  if (kv.length === 0) ok('1: keptInView: once following, the shell stayed inside the view on every frame');
  else fail('1: keptInView: the followed shell left the view ' + show(kv));
  if (ap.length === 0 && skyRows > 0) ok(`1: apex: no ceiling, the top of each followed shot was in view, and the ${skyRows} frames above the world's top edge were fully painted`);
  else fail('1: apex: ' + JSON.stringify({ skyRows, bad: ap.slice(0, 3) }));
  if (hb.length === 0) ok('1: holdBack: each followed shot held 0.5 s on its end from the frame it ended, then flew back over 0.9 s');
  else fail('1: holdBack: ' + show(hb));
  const mine = engagedRows(log, (r) => r.by === r.me).length, theirsRows = engagedRows(log, (r) => r.by !== null && r.by !== r.me).length;
  if (mine > 0 && theirsRows > 0) ok(`1: every shot is watched, anyone's: the follow engaged on ${mine} frames of your shot and ${theirsRows} of the CPU's`);
  else fail('1: not every shot was watched ' + JSON.stringify({ mine, theirs: theirsRows }));
  const uz = log.filter((r) => r.uz !== 2.5);
  if (log.length > 0 && uz.length === 0) ok('1: your zoom stayed 2.5 on every frame: the follow never changes it');
  else fail('1: user zoom changed ' + show(uz));
  if (theirs && back && st.playing && st.mine) ok('1: the match plays on and the turn came back to you');
  else fail('1: turn cycle ' + JSON.stringify({ theirs, back, st }));
});

// ---- 2. back to your tank, and the aim focus eases in ------------------------
await section(2, async () => {
  await duelTurn();
  await zoomedIn();
  await ev(LOG_ON);
  await ev(REPLAY({ weapon: 'cannon', angle: 80, power: 100 }));
  const over = await until(SHOT_OVER, 30000, 50);
  await settle();
  await sleep(300);
  const log = await ev(LOG_OFF);
  const st = await ev(`(() => ({ uz: S.userZoom, z: cam.zoom, t: cameraTarget(), ts: tankScreen(S.you), w: view.cssW, h: view.cssH, f: aimFocusActive(),
    focused: Math.min(0.32, Math.max(minMapZoom(), aimZoom() * 2.5 * 1.35)) }))()`);
  const on = engagedRows(log, () => true).length;
  if (over && on > 0) ok(`2: the replayed 80/100 shot was followed (${on} frames) and ended`);
  else fail('2: the shot never zoomed out ' + JSON.stringify({ over, engaged: on, rows: log.length }));
  if (st.uz === 2.5 && Math.abs(st.z - st.t.tz) <= 0.004 * st.t.tz) ok(`2: the camera is back at your zoom: ${st.z.toFixed(5)} against ${st.t.tz.toFixed(5)}, your zoom still 2.5`);
  else fail('2: zoom not back ' + JSON.stringify(st));
  if (st.f && near(st.t.tz, st.focused)) ok('2: on your turn the target is the aim focus one, aimZoom x 2.5 x 1.35, clamped');
  else fail('2: focus target ' + JSON.stringify(st));
  if (st.ts.sx >= 0 && st.ts.sx <= st.w && st.ts.sy >= 0 && st.ts.sy <= st.h) ok(`2: your tank is on screen (${st.ts.sx.toFixed(0)}, ${st.ts.sy.toFixed(0)})`);
  else fail('2: your tank is off screen ' + JSON.stringify(st));
  // Review Focus 2: your turn comes back (the focus turns on) while the follow
  // still holds the camera. In the hold the follow wins over the focus; in the
  // flight back the 1.35x zoom eases in and never jumps.
  const i = log.findIndex((r, k) => k > 0 && !log[k - 1].f && r.f && engaged(r));
  if (i < 0) fail('2: the focus never turned on while the follow held the camera ' + JSON.stringify({ engaged: on }));
  else {
    const a = log[i - 1], r = log[i];
    if (r.ph === 'hold') {
      if (near(r.tz, r.fz)) ok('2: the focus turned on in the hold, and the target stayed the follow\'s own zoom (follow beats focus)');
      else fail('2: focus in the hold moved the target ' + JSON.stringify({ tz: r.tz, fz: r.fz }));
    } else if (r.ph === 'back') {
      const gap = r.tz - a.z, share = gap === 0 ? 0 : (r.z - a.z) / gap;
      if (share >= 0 && share <= 0.3) ok(`2: the focus turned on in the flight back, and that frame covered ${(share * 100).toFixed(1)}% of the way to its target (an ease, never a jump)`);
      else fail('2: the zoom jumped when the focus turned on ' + JSON.stringify({ share, prev: a.z, z: r.z, tz: r.tz }));
    } else fail('2: the focus turned on in phase ' + r.ph);
  }
});

// ---- 3. a shot off the side of the world -----------------------------------
await section(3, async () => {
  await duelTurn();
  // The first angle, backwards over your tank first, then forwards, that the
  // page's own game-core sends off either side of the world at full power.
  const pick = await ev(`import('./game-core.js').then((gc) => { const by = S.you;
    const angles = []; for (let a = 100; a <= 170; a += 5) angles.push(a); for (let a = 10; a <= 80; a += 5) angles.push(a);
    for (const a of angles) {
      const st = { terrain: S.terrain.slice(), tanks: S.tanks.map((t, i) => ({ x: t.x, y: t.y, alive: S.alive[i] !== false })), lavaY: S.lavaY, biome: S.biome };
      const r = gc.simulateShot(st, { by, weapon: 'cannon', angle: a, power: 100, dir: facingOf(by) });
      const p = r.projectiles[0], last = p && p.path[p.path.length - 1];
      if (last && (last[0] < 0 || last[0] > WW())) return { angle: a, last, W: WW() };
    }
    return null; })`);
  if (!pick) { fail('3: no angle in 100..170 or 10..80 at power 100 sends the shell off either side of the world'); return; }
  await zoomedIn();
  await ev(LOG_ON);
  await ev(REPLAY({ weapon: 'cannon', angle: pick.angle, power: 100 }));
  const over = await until(SHOT_OVER, 30000, 50);
  await sleep(300);
  const log = await ev(LOG_OFF);
  const shot = shots(log)[0];
  const rows = shot ? shot.rows : [];
  const hb = holdBack(log);
  if (over && rows.some(engaged) && hb.length === 0)
    ok(`3: the shell fired at ${pick.angle} deg left the world at x ${pick.last[0].toFixed(0)}; it was followed, held 0.5 s on its end from the frame it ended, and flew back over 0.9 s`);
  else fail('3: holdBack: ' + JSON.stringify({ over, engaged: rows.filter(engaged).length, bad: hb.slice(0, 3) }));
  const wide = rows.filter((r) => { const e = edges(r); return e.l < -1e-6 || e.r > r.W + 1e-6; });
  if (rows.length > 0 && wide.length === 0) ok(`3: on all ${rows.length} frames of that shot the view stayed inside the world's sides (the horizontal clamp never lifts)`);
  else fail('3: the view crossed a side of the world ' + show(wide.map((r) => ({ t: r.t, ph: r.ph, ...edges(r), W: r.W }))));
});

// ---- 4. your input wins ------------------------------------------------------
// The player takes the camera back from a followed shot: a real two-finger
// pinch, the zoom-out button, the mouse wheel, a held pan button and, in golf,
// the tap that pans to the cup. Each lets the follow go within 0.1 s of the
// input, keeps it off for the rest of that shot, and the camera eases to the
// player's own framing instead of snapping there.
const CANVAS_MID = `(() => { const b = canvas.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`;
const twoFingers = (c, d) => [{ x: c.x - d, y: c.y, id: 1 }, { x: c.x + d, y: c.y, id: 2 }];
// The hand-back after an input at page time `at` (seconds), on the shot that
// was being followed: the first row after it that is off, how long that took,
// any engaged row after it, and how far the first row after it moved the zoom
// toward its own target.
function handBack(log, at) {
  const f = log.find((r) => r.ph === 'follow');
  const s = f && shots(log).find((x) => x.sid === f.sid);
  if (!s || typeof at !== 'number') return { ok: false, why: 'no followed shot or no input time', at };
  const rows = s.rows;
  const k = rows.findIndex((r) => r.t > at && r.ph === 'off' && r.mix === null);
  if (k < 1) return { ok: false, why: 'never off after the input', at };
  const late = rows.filter((r) => r.t > at && engaged(r)).length;
  const a = rows[k - 1], r = rows[k], gap = r.tz - a.z, share = gap === 0 ? 0 : (r.z - a.z) / gap;
  const dt = r.t - at;
  return { ok: dt <= 0.1 && late === 0 && share >= 0 && share <= 0.3, dt: +dt.toFixed(4), late, share: +share.toFixed(4) };
}
// One shot zoomed in at 2.5, the input on the first frame the follow is in
// its follow phase, then the shot to its end.
async function cancelOn(name, shoot, act) {
  await zoomedIn();
  await ev(LOG_ON);
  await ev(shoot);
  if (!(await until(`window.__cam.some((r) => r.ph === 'follow')`, 20000, 20))) { await ev(LOG_OFF); throw new Error(name + ': the shot was never followed'); }
  await act();
  await until(SHOT_OVER, 30000, 50);
  await sleep(300);
  const log = await ev(LOG_OFF), at = await ev(`window.__inAt`);
  const h = handBack(log, at);
  if (h.ok) ok(`4: ${name} took the camera back: off ${h.dt} s after the input, never engaged again for that shot, and the first frame covered ${(h.share * 100).toFixed(1)}% of the way to your framing (an ease)`);
  else fail(`4: ${name} did not take the camera back from the follow ` + JSON.stringify(h));
  return h;
}
const FIRE_REPLAY = REPLAY({ weapon: 'cannon', angle: 80, power: 100 });
await section(4, async () => {
  await duelTurn();
  await cancelOn('a two-finger pinch', FIRE_REPLAY, async () => {
    const c = await ev(CANVAS_MID);
    await ev(`(window.__inAt = null, window.addEventListener('pointerdown', () => { if (window.__inAt === null) window.__inAt = performance.now() / 1000; }, { capture: true, once: true }), true)`);
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: twoFingers(c, 60) });
    await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: twoFingers(c, 90) });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    // A frame the follow cannot read (a hidden stage, a camera that is not a
    // number) must not forget that the player took this shot back: the next
    // readable frame would otherwise start the follow again. Probed in one
    // synchronous evaluate, every probe put back before it returns.
    const p = await ev(`(() => { const A = S.anim, w = view.cssW, z = cam.zoom, r = { anim: !!A };
      const off = () => !!(S.follow && S.follow.phase === 'off' && S.follow.shot === A);
      r.before = off();
      try { view.cssW = 0; stepFollow(1 / 60); r.zero = off(); } finally { view.cssW = w; }
      try { cam.zoom = NaN; stepFollow(1 / 60); r.nan = off(); } finally { cam.zoom = z; }
      return r; })()`);
    if (p.anim && p.before && p.zero && p.nan) ok('4: a cancelled shot stays the player\'s through a frame the follow cannot read (zero-size stage, camera not a number)');
    else fail('4: a frame the follow cannot read forgot the cancel ' + JSON.stringify(p));
  });
  await duelTurn();
  await cancelOn('the zoom-out button', FIRE_REPLAY, () => ev(`(window.__inAt = performance.now() / 1000, $('zoomOut').click(), true)`));
  await duelTurn();
  await cancelOn('the mouse wheel', FIRE_REPLAY, () => ev(`(window.__inAt = performance.now() / 1000, canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true })), true)`));
  await duelTurn();
  await cancelOn('a held pan-up button', FIRE_REPLAY, () => ev(`(() => { const b = $('panUp'); window.__inAt = performance.now() / 1000;
    b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7 }));
    return new Promise((res) => setTimeout(() => { b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 })); res(true); }, 120)); })()`));
  // Golf: a real stroke, and the tap on the off-screen flag marker (panToCup).
  fresh = true;
  await freshPage();
  await launch('golf');
  if (!(await until(MY_TURN, 30000))) throw new Error('golf: never the player\'s turn');
  await cancelOn('the pan to the cup in golf', `(() => { S.selected = 'golfball'; Object.assign(myAim(), { angle: 80, power: 100 }); const b = $('fireBtn');
    if (b.disabled) throw new Error('FIRE is disabled on your turn'); b.click(); return true; })()`,
  () => ev(`(window.__inAt = performance.now() / 1000, panToCup(), true)`));
});

// ---- 5. a pinch held through the shot (Review Focus 1) ----------------------
// Two fingers down before the shot and still down when the shell leaves the
// screen: the player is steering, so the follow never starts for that shot.
await section(5, async () => {
  await duelTurn();
  await zoomedIn();
  const c = await ev(CANVAS_MID);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: twoFingers(c, 60) });
  let over = false, log = [];
  try {
    await ev(LOG_ON);
    await ev(FIRE_REPLAY);
    over = await until(SHOT_OVER, 30000, 50);
  } finally {
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).catch(() => {});
  }
  await sleep(300);
  log = await ev(LOG_OFF);
  const s = shots(log)[0], rows = s ? s.rows : [];
  const left = rows.filter((r, k) => k > 0 && r.box && outside(r.box, rows[k - 1], 0.06)).length;
  const on = rows.filter(engaged).length;
  if (over && left > 0 && on === 0) ok(`5: with two fingers held through the shot the follow never started, though the shell left the view on ${left} frames`);
  else fail('5: a pinch held through the shot ' + JSON.stringify({ over, rows: rows.length, left, engaged: on }));
});

// ---- 6. the blend, probed ---------------------------------------------------
// One synchronous evaluate on your turn, every probe put back before it
// returns, so no frame ever runs with a probe state.
await section(6, async () => {
  await duelTurn();
  const p = await ev(`(() => { const keep = S.followTo, me = S.tanks[S.you], r = {};
    try {
      r.n = framingTarget(S.userZoom, S.panX || 0, S.panY || 0, aimFocusActive(), S.killcam);
      S.followTo = { x: me.x, y: -30000, z: 0.02, mix: 1, cut: false }; r.full = cameraTarget();
      S.followTo = { x: -99999, y: -30000, z: 0.02, mix: 1, cut: false }; r.left = cameraTarget();
      S.followTo = { x: me.x, y: -30000, z: 0.02, mix: 0.5, cut: false }; r.half = cameraTarget();
      S.followTo = null; r.none = cameraTarget();
    } finally { S.followTo = keep; }
    return { ...r, me: me.x, w: view.cssW, h: view.cssH, W: WW() }; })()`);
  const lo = p.w / 0.04, hi = p.W - p.w / 0.04, want = Math.min(hi, Math.max(lo, p.me));
  if (Math.abs(p.full.tz - 0.02) <= 1e-12 && Math.abs(p.full.ty + 30000) <= 1e-6 && Math.abs(p.full.tx - want) <= 1e-6)
    ok('6: at full mix the target is the follow\'s own: zoom 0.02, y -30000 (the top clamp is lifted), x on your tank inside the horizontal clamp');
  else fail('6: full mix ' + JSON.stringify({ full: p.full, want }));
  if (Math.abs(p.left.tx - lo) <= 1e-6) ok('6: a follow target far past the left side is held at the world\'s side (the horizontal clamp never lifts)');
  else fail('6: horizontal clamp ' + JSON.stringify({ left: p.left, lo }));
  if (Math.abs(p.half.tz - (p.n.tz + 0.02) / 2) <= 1e-12) ok('6: at half mix the zoom is half way between your framing and the follow\'s');
  else fail('6: half mix ' + JSON.stringify({ half: p.half, n: p.n }));
  if (JSON.stringify(p.none) === JSON.stringify(p.n) && p.none.ty >= p.h / (2 * p.n.tz)) ok('6: with no follow the target is exactly framingTarget\'s, top clamp included');
  else fail('6: no follow ' + JSON.stringify({ none: p.none, n: p.n }));
});

// ---- 7. a resync snapshot mid-follow (Review Focus 5) -----------------------
// The snapshot replaces the field (the app back from the background, the next
// golf hole), so the follow state must be gone in that same call: an old
// camera must never bleed into the new field.
await section(7, async () => {
  await duelTurn();
  await zoomedIn();
  await ev(`(() => { window.__snap = []; window.__realApply = applySnapshot;
    applySnapshot = function (m) { const r = window.__realApply.apply(this, arguments);
      window.__snap.push({ follow: S.follow === undefined ? 'undefined' : S.follow, to: S.followTo === undefined ? 'undefined' : S.followTo }); return r; };
    return true; })()`);
  try {
    await ev(LOG_ON);
    // Watches the log, after its row is written: the first row in the
    // follow phase asks the server for a resync, once.
    await ev(`(() => { window.__syncAt = null; const t0 = performance.now();
      const w = () => { const r = __cam[__cam.length - 1];
        if (r && r.ph === 'follow') { window.__syncAt = performance.now(); sendMsg({ type: 'sync' }); return; }
        if (performance.now() - t0 < 20000) requestAnimationFrame(w); };
      requestAnimationFrame(w); return true; })()`);
    await ev(REPLAY({ weapon: 'cannon', angle: 80, power: 100 }));
    const synced = await until(`window.__syncAt !== null`, 20000, 50);
    const ran = synced && await until(`window.__snap.length > 0`, 3000, 25);
    const rec = await ev(`window.__snap[0] || null`);
    await ev(LOG_OFF);
    if (synced && ran && rec && rec.follow === null && rec.to === null) ok('7: a resync snapshot that lands mid-follow clears the follow in the same call');
    else fail('7: resync mid-follow ' + JSON.stringify({ synced, ran, rec }));
    if (await until(MY_TURN, 30000)) ok('7: your turn comes back after the resync');
    else fail('7: the turn never came back after the resync');
  } finally {
    await ev(`(window.__realApply && (applySnapshot = window.__realApply), true)`).catch(() => {});
  }
});

// A fatal shot with a killcam. The page would tape it (startClipRecording),
// and a recorder in headless Chrome is not under test, so the recorder is a
// no-op for the call that queues the shot and is put back right after.
async function fatalReplay() {
  await ev(`(window.__realClip = startClipRecording, startClipRecording = () => {}, true)`);
  try { await ev(REPLAY({ weapon: 'cannon', angle: 80, power: 100, killcam: true })); }
  finally { await ev(`(window.__realClip && (startClipRecording = window.__realClip), true)`).catch(() => {}); }
}
const REDUCE = (on) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] });

// ---- 8. the killcam wins ----------------------------------------------------
// The owner's precedence is killcam > follow > aim focus > normal. An armed
// killcam waits in idle while the shell flies, so the follow runs until it
// wakes; from then on the killcam's frame is exactly what it was before the
// follow existed.
await section(8, async () => {
  await duelTurn();
  await zoomedIn();
  let log = [], done = false;
  try {
    await ev(LOG_ON);
    await fatalReplay();
    done = await until(`!S.anim && !!S.killcam && S.killcam.phase === 'done' && !followEngaged()`, 30000, 50);
    await sleep(300);
    log = await ev(LOG_OFF);
  } finally {
    // The replayed blow kills no one, so no game over clears the finished
    // killcam; it is cleared here, as the game over would, for the next turn.
    await ev(`(clearKillcam(), true)`).catch(() => {});
  }
  const hold = await ev(`KC.hold`);
  const s = shots(log)[0], rows = s ? s.rows : [];
  const run = rows.findIndex((r) => r.kc === 'run');
  const before = run > 0 ? rows.slice(0, run).filter(engaged).length : 0;
  if (done && before > 0) ok(`8: the shot was followed on ${before} frames before the killcam woke`);
  else fail('8: the shot was not followed before the killcam woke ' + JSON.stringify({ done, run, before }));
  const kcRows = log.filter(killcamOn), bad = kcRows.filter((r) => engaged(r) || r.tz !== r.ltz);
  if (kcRows.length > 0 && bad.length === 0) ok(`8: on all ${kcRows.length} killcam frames the follow was off and the target was the killcam's own frame exactly`);
  else fail('8: the follow held the camera during the killcam ' + JSON.stringify({ frames: kcRows.length, bad: bad.length, first: bad.slice(0, 2).map((r) => ({ kc: r.kc, ph: r.ph, mix: r.mix, tz: r.tz, ltz: r.ltz })) }));
  const seq = [];
  for (const r of log) if (r.kc !== null && seq[seq.length - 1] !== r.kc) seq.push(r.kc);
  const h = log.findIndex((r) => r.kc === 'hold'), o = log.findIndex((r, k) => k > h && r.kc === 'out');
  let m = 0;
  for (let k = h + 1; h >= 0 && k <= o; k++) m = Math.max(m, log[k].t - log[k - 1].t);
  const T = h >= 0 && o > h ? log[o].t - log[h].t : null;
  if (seq.join(',') === 'idle,run,hold,out,done' && T !== null && T >= hold - m)
    ok(`8: the killcam ran idle, run, hold, out, done, and held ${T.toFixed(3)} s (KC.hold ${hold} s, frame ${m.toFixed(4)} s)`);
  else fail('8: killcam phases ' + JSON.stringify({ seq, T, hold, m }));
});

// ---- 9. reduced motion: every step a cut ---------------------------------------
// The same steps as cuts: the zoomed-out view, a new still view each time the
// shell comes within 10% of the view's edge, the hold on the impact, and a
// cut back to your tank.
const moved = (a, r) => Math.abs(r.x - a.x) + Math.abs(r.y - a.y) > 1e-6 || Math.abs(r.z - a.z) > 1e-9;
await section(9, async () => {
  await duelTurn();
  await REDUCE(true);
  try {
    if (!(await until(`MOTION_OK === false`, 3000, 50))) throw new Error('reduced motion never reached the page');
    await zoomedIn();
    await ev(LOG_ON);
    await ev(FIRE_REPLAY);
    const over = await until(SHOT_OVER, 30000, 50);
    await sleep(300);
    const log = await ev(LOG_OFF);
    const twice = [], uncut = [];
    for (let k = 1; k < log.length; k++) {
      const r = log[k];
      if (!engaged(r) || !moved(log[k - 1], r)) continue;
      if (!r.cut) uncut.push({ k, ph: r.ph, mix: r.mix });
      if (k >= 2 && engaged(log[k - 1]) && moved(log[k - 2], log[k - 1])) twice.push({ k, ph: [log[k - 1].ph, r.ph] });
    }
    const on = log.filter(engaged).length;
    if (over && on > 0 && twice.length === 0 && uncut.length === 0) ok(`9: on all ${on} engaged frames the camera only ever cut: every frame that moved it was a cut, and no two frames in a row moved it`);
    else fail('9: the camera moved without a cut ' + JSON.stringify({ over, on, twice: twice.slice(0, 3), uncut: uncut.slice(0, 3) }));
    const kv = keptInView(log), fr = log.filter((r) => r.ph === 'follow' && r.box);
    const outs = fr.filter((r) => { const e = edges(r), c = centre(r.box); return c.x < e.l || c.x > e.r || c.y < e.t || c.y > e.b; });
    if (fr.length > 0 && kv.length === 0 && outs.length === 0) ok(`9: the shell stayed in view on all ${fr.length} frames it was followed`);
    else fail('9: keptInView under reduced motion ' + JSON.stringify({ follow: fr.length, kv: kv.slice(0, 2), outs: outs.length }));
    const h = log.findIndex((r) => r.ph === 'hold'), b = log.findIndex((r, k) => k > h && r.ph === 'back');
    let m = 0;
    for (let k = h + 1; h >= 0 && k <= b; k++) m = Math.max(m, log[k].t - log[k - 1].t);
    const T = h >= 0 && b > h ? log[b].t - log[h].t : null;
    if (T !== null && T >= 0.5 - m) ok(`9: the hold on the impact lasted ${T.toFixed(3)} s (frame ${m.toFixed(4)} s)`);
    else fail('9: hold under reduced motion ' + JSON.stringify({ h, b, T, m }));
    const r = b > 0 ? log[b] : null, nx = b > 0 ? log[b + 1] : null;
    if (r && near(r.z, r.tz) && near(r.x, r.tx) && near(r.y, r.ty) && nx && nx.ph === null)
      ok('9: the camera cut straight back to your framing on the first frame of the flight back, and the follow ended on the next');
    else fail('9: the flight back was not a cut ' + JSON.stringify({ back: r && { z: r.z, tz: r.tz, x: r.x, tx: r.tx, y: r.y, ty: r.ty, mix: r.mix, cut: r.cut }, next: nx && nx.ph }));
  } finally {
    await REDUCE(false).catch(() => {});
    await until(`MOTION_OK === true`, 3000, 50);
  }
});

// ---- 10. no killcam under reduced motion -------------------------------------
// Pins today's skip: under reduced motion the fatal shot never arms a killcam
// and is followed like any other shot.
await section(10, async () => {
  await duelTurn();
  await REDUCE(true);
  try {
    if (!(await until(`MOTION_OK === false`, 3000, 50))) throw new Error('reduced motion never reached the page');
    await zoomedIn();
    await ev(LOG_ON);
    await fatalReplay();
    const over = await until(SHOT_OVER, 30000, 50);
    await sleep(300);
    const log = await ev(LOG_OFF);
    const kc = log.filter((r) => r.kc !== null).length, on = log.filter(engaged).length;
    if (over && kc === 0 && on > 0) ok(`10: under reduced motion the fatal shot armed no killcam and was followed (${on} frames)`);
    else fail('10: fatal shot under reduced motion ' + JSON.stringify({ over, killcamFrames: kc, engaged: on }));
  } finally {
    await REDUCE(false).catch(() => {});
    await until(`MOTION_OK === true`, 3000, 50);
  }
});

clearTimeout(watchdog);
cleanup();
console.log(errors.length ? `\n${errors.length} FAILED` : '\nall camera checks passed');
process.exit(errors.length ? 1 : 0);
