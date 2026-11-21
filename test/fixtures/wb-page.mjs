// The CDP harness for every World Boss browser suite (Plan C; created by task
// C11 under pre-flight ruling RL-5, task C8 adds its art helpers).
//
// WHY ONE HARNESS. The World Boss suites (wb_ui, and later wb_render, wb_perf,
// wb_camera, wb_e2e) all need the same few things: a server of their own on a
// free port, a headless Chrome that can reach nothing but this machine, the
// game page opened at a chosen size, a socket whose frames can be read back,
// frames handed to the page's own handle(), and a hash of a canvas's pixels.
// Each suite used to carry its own copy of that plumbing; here it is written
// once, with every guard the copies learned the hard way.
//
// What this file must never do: let Chrome resolve any host but this machine
// (house rule 25: '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
// on every launch, so no suite can reach the live database); wait on Chrome
// without a deadline (every CDP call gives up after CDP_MS, so a Chrome that
// stops answering fails a suite loudly instead of hanging the pre-push hook);
// or leave a server, a Chrome or a profile directory behind on any way out
// (they are SIGKILLed and removed on exit and on SIGINT, SIGTERM and SIGHUP).
//
// Pixel checks need a deterministic raster, so Chrome runs with the GPU and
// the accelerated 2D canvas off: software raster gives the same pixels for the
// same drawing on every run on one machine (as Plan P found).
//
// The art harness (task C8) puts the game's copy of the approved art and the
// frozen hand-off side by side in one page, so a suite can hold the two to
// the same pixels: the page's own window has public/wb/art/*.js, loaded by URL
// from the server as the game loads them, and window.APPROVED is a same-origin
// iframe running test/fixtures/wb-approved/*.js, the bytes the owner approved.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const hasChrome = () => existsSync(CHROME);
export const ROOT = fileURLToPath(new URL('../..', import.meta.url));   // decoded: the path has spaces
export const CDP_MS = 15000;                                              // one CDP call
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });

// Everything this process started, killed by its own handle on every way out.
const owned = { procs: new Set(), dirs: new Set() };
const cleanup = () => {
  for (const p of owned.procs) { try { p.kill('SIGKILL'); } catch {} }
  for (const d of owned.dirs) { try { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {} }
};
process.on('exit', cleanup);
// Under Node's default handlers a signal kills the process without an 'exit'
// event, which would leave server.js and Chrome running; exit the way a shell
// reports a signal.
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });

export const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

// server.js on a free port, with `env` added to this process's environment
// (PORT is always the free port). Resolves once /health answers.
export async function startServer({ env = {} } = {}) {
  const port = await freePort();
  const proc = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...env, PORT: String(port) }, stdio: 'ignore' });
  owned.procs.add(proc);
  for (let i = 0; i < 80; i++) {
    try { await get(`http://127.0.0.1:${port}/health`); return { port, stop: () => { try { proc.kill('SIGKILL'); } catch {} owned.procs.delete(proc); } }; } catch {}
    await sleep(150);
  }
  throw new Error('server.js never answered /health');
}

// A headless Chrome and a CDP session on its first page. ev(expr) evaluates in
// the page (promises awaited, the value returned by value) and throws the
// page's exception text; until(expr, ms) polls ev until it is truthy.
// errors collects uncaught page exceptions and console.error lines, so a throw
// inside a draw that the frame loop recovers from is still seen by the suite.
// The canvas is drawn in software (pixels the same on any machine) unless
// gpu is set: test/wb_perf.mjs times the draw as spec 6.13's harness does,
// with Chrome's accelerated canvas, where a draw call records its work and
// the raster is the GPU's (the approved art's own timing, ext.mjs perf).
// exposeGc gives the page window.gc() (V8's --expose-gc): test/wb_render.mjs's c8
// collects what a release let go before it times a pan's bakes (task C8f).
export async function openChrome({ gpu = false, exposeGc = false } = {}) {
  const dbg = await freePort();
  const prof = join(tmpdir(), `cc-wb-${dbg}`);
  rmSync(prof, { recursive: true, force: true });
  owned.dirs.add(prof);
  const proc = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbg}`,
    `--user-data-dir=${prof}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    ...(gpu ? [] : ['--disable-gpu', '--disable-accelerated-2d-canvas']), ...(exposeGc ? ['--js-flags=--expose-gc'] : []), 'about:blank'], { stdio: 'ignore' });
  owned.procs.add(proc);
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try { const l = await (await get(`http://127.0.0.1:${dbg}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p && p.webSocketDebuggerUrl) wsUrl = p.webSocketDebuggerUrl; } catch {}
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) throw new Error('Chrome never offered a page to drive');
  const ws = new WebSocket(wsUrl);
  await Promise.race([new Promise((r) => { ws.onopen = r; }), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
  let id = 0;
  const pend = new Map();
  const errors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails || {};
      errors.push((d.exception && d.exception.description) || d.text || 'exception');
      return;
    }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('console.error: ' + (m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
      return;
    }
    const p = pend.get(m.id); if (!p) return;
    pend.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pend.delete(i); rej(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
    pend.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (er) => { clearTimeout(t); rej(er); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description));
    return r.result.value;
  };
  const until = async (expr, ms, step = 100) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return true; await sleep(step); }
    return ev(expr).catch(() => false);
  };
  await send('Page.enable');
  await send('Runtime.enable');
  const close = () => { try { ws.close(); } catch {} try { proc.kill('SIGKILL'); } catch {} owned.procs.delete(proc); };
  return { send, ev, until, close, errors, scripts: [] };
}

// THE SOCKET TAP, for a suite whose subject is which frames are SENT (the
// deeplink suite's pattern): it wraps send() on the real WebSocket and forwards
// every byte, so the socket opens, says hello and is answered by the real
// server, while window.__tx records each frame. Pass it as openGame's `init`.
export const TAP_SOCKET = `(() => {
  const Real = window.WebSocket;
  window.__tx = [];
  const Tap = function (url, proto) {
    const s = new Real(url, proto);
    const real = s.send.bind(s);
    s.send = (d) => { try { window.__tx.push(JSON.parse(d)); } catch {} real(d); };
    return s;
  };
  Tap.prototype = Real.prototype;
  Tap.OPEN = Real.OPEN; Tap.CONNECTING = Real.CONNECTING; Tap.CLOSING = Real.CLOSING; Tap.CLOSED = Real.CLOSED;
  window.WebSocket = Tap;
})();`;

// The requestAnimationFrame shim (test/detail.mjs's): free, it calls the page's callbacks on every real
// frame; held (window.__raf.hold()), never: the suite steps the fight itself. One copy for wb_camera and wb_perf (C23f).
export const RAF_SHIM = `(() => {
  const real = window.requestAnimationFrame.bind(window);
  const q = new Map();
  let id = 0, t = null, held = false;
  const fire = () => { const cbs = [...q.values()]; q.clear(); for (const cb of cbs) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }, 0); } } };
  const pump = () => { if (!held) { t = t === null ? performance.now() : t + 1000 / 60; fire(); } real(pump); };
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => { q.delete(i); };
  window.__raf = { hold() { held = true; }, free() { held = false; } };
  real(pump);
})();`;

// The game page (index.html) at w x h CSS px and dpr, with the cold-start
// intro off (window.__ccNoIntro) and, when `reduced`, prefers-reduced-motion
// emulated. `init` is more script to run before any page script on this load
// only: the scripts a previous openGame added are removed first, so nothing
// one block installs (a socket tap, a clock shim) leaks into the next page.
// Resolves once window.Bay exists and the socket is connected.
export async function openGame(cdp, port, { w = 874, h = 402, dpr = 2, reduced = false, init = '' } = {}) {
  for (const identifier of cdp.scripts.splice(0)) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  const add = async (source) => { const r = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }); cdp.scripts.push(r.identifier); };
  // The first-battle coach card and the first-play aim demo cover the
  // battlefield; neither is under test in a World Boss suite.
  await add(`window.__ccNoIntro = true;
    try { localStorage.setItem('cc_coach', '1'); localStorage.setItem('cc_aim_guide', '1'); } catch {}`);
  if (init) await add(init);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  await cdp.ev('window.__oldDoc = true').catch(() => {});
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  const ready = `!window.__oldDoc && !!window.Bay && typeof handle === 'function' && S.connected === true`;
  if (!(await cdp.until(ready, 15000, 150))) throw new Error('openGame: the page never came up ready');
  if (!(await cdp.until(`!!document.querySelector('#bay .lbar')`, 8000))) throw new Error('openGame: the bay home never drew');
}

// The socket becomes a recorder (squad_ui's pattern): the real one is closed
// with its handlers detached and connect() is stubbed out, so neither its
// onclose nor the reconnect timer can swap a live socket back in; every frame
// the page sends lands in window.__tx.
export const stubSocket = (cdp) => cdp.ev(`(() => {
  const real = S.ws;
  if (real) { try { real.onclose = null; real.onmessage = null; real.onerror = null; real.close(); } catch {} }
  window.__connect = window.__connect || connect;
  window.connect = () => {};
  window.__tx = [];
  S.ws = { readyState: 1, send(s) { window.__tx.push(JSON.parse(s)); } };
  S.connected = true; S.local = false;
  return true;
})()`);

// Frames handed to the page's own handle(), in order, as the socket would.
export const inject = (cdp, frames) => cdp.ev(`(() => { for (const f of ${JSON.stringify(frames)}) handle(f); return true; })()`);

// A canvas's size and a hash of every pixel (32-bit FNV-1a over the RGBA
// bytes, computed in the page so only the answer crosses the socket).
export const pixelHash = (cdp, canvasExpr) => cdp.ev(`(() => {
  const c = ${canvasExpr};
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let h = 0x811c9dc5;
  for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); }
  let lit = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]) lit++;
  return { w: c.width, h: c.height, hash: (h >>> 0).toString(16).padStart(8, '0'), lit };
})()`);

// THE ART HARNESS (task C8). A blank page on the server's own origin (a
// missing file's 404, plain text, so no game script runs), the game's art
// scripts loaded into it by URL in the order the game loads them (wb-geom.js
// first: the arenas' camera clamp reads WB_GEOM, ruling RL-4), and the frozen
// hand-off's modules in a same-origin srcdoc iframe exposed as
// window.APPROVED. The frozen files are read here and handed over as script
// text, so the oracle is exactly the committed bytes. The page's CSP allows
// only same-origin script files, so CSP is bypassed for this page alone
// (Page.setBypassCSP): the iframe's scripts are inline by design. The view is
// w x h CSS px at DPR 1; a suite draws at any DPR by scaling its own canvas.
// (task C10) bosses: ids whose modules load after the arenas on both sides
// (the game's public/wb/art/boss-<id>.js by URL, the frozen copies as text);
// tank: the frozen hand-off's tank.js (WB_drawTank, WB_TANK_INFO) loaded first
// on both sides, the same bytes, so the demo tanks the approved scenes draw are
// the same on both (the game draws its battle tanks itself, never with it).
export const ART_FILES = Object.freeze(['wb-geom.js', 'wb-kit.js', 'arenas.js']);
export const APPROVED_FILES = Object.freeze(['wb-geom.js', 'wb-kit.js', 'arenas.js']);
export async function artHarness(cdp, port, { w = 1000, h = 700, bosses = [], tank = false } = {}) {
  for (const identifier of cdp.scripts.splice(0)) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  await cdp.send('Page.setBypassCSP', { enabled: true });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await cdp.ev('window.__oldDoc = true').catch(() => {});
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/__wb_art.txt` });
  if (!(await cdp.until(`!window.__oldDoc && document.readyState === 'complete'`, 15000))) throw new Error('artHarness: the blank page never loaded');
  const ok = await cdp.ev(`(async () => {
    for (const f of ${JSON.stringify(ART_FILES)}) await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = '/wb/art/' + f; s.onload = res; s.onerror = () => rej(new Error('artHarness: /wb/art/' + f + ' did not load'));
      document.head.appendChild(s);
    });
    return !!(window.WB_GEOM && window.WB_ARENAS && window.WB_ARENA_CAM);
  })()`);
  if (!ok) throw new Error('artHarness: the game\'s art scripts set no WB_GEOM / WB_ARENAS / WB_ARENA_CAM');
  const frozen = (f) => readFileSync(join(ROOT, 'test', 'fixtures', 'wb-approved', f), 'utf8');
  const tankSrc = tank ? frozen('tank.js') : null;
  if (tank || bosses.length) {
    const ok3 = await cdp.ev(`(async () => {
      const t = ${JSON.stringify(tankSrc)};
      if (t !== null) { const s = document.createElement('script'); s.textContent = t; document.head.appendChild(s); }
      for (const id of ${JSON.stringify(bosses)}) await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = '/wb/art/boss-' + id + '.js'; s.onload = res; s.onerror = () => rej(new Error('artHarness: /wb/art/boss-' + id + '.js did not load'));
        document.head.appendChild(s);
      });
      return (t === null || typeof window.WB_drawTank === 'function') && ${JSON.stringify(bosses)}.every((id) => window.WB_BOSSES && window.WB_BOSSES[id]);
    })()`);
    if (!ok3) throw new Error('artHarness: the frozen tank.js or a game boss module set nothing');
  }
  const src = (tank ? ['tank.js'] : []).concat(APPROVED_FILES, bosses.map((id) => 'boss-' + id + '.js')).map(frozen);
  const ok2 = await cdp.ev(`(async () => {
    const f = document.createElement('iframe');
    f.style.cssText = 'position:absolute;left:0;top:0;width:10px;height:10px;border:0;visibility:hidden';
    const loaded = new Promise((res) => { f.onload = res; });
    f.srcdoc = '<!doctype html><meta charset="utf-8"><title>approved</title><body></body>';
    document.body.appendChild(f);
    await loaded;
    const d = f.contentDocument;
    for (const text of ${JSON.stringify(src)}) { const s = d.createElement('script'); s.textContent = text; d.head.appendChild(s); }
    window.APPROVED = f.contentWindow;
    return !!(window.APPROVED.WB_GEOM && window.APPROVED.WB_ARENAS && window.APPROVED.WB_ARENA_CAM) && window.APPROVED.WB_ARENAS !== window.WB_ARENAS
      && ${JSON.stringify(bosses)}.every((id) => window.APPROVED.WB_BOSSES && window.APPROVED.WB_BOSSES[id] && window.APPROVED.WB_BOSSES[id] !== window.WB_BOSSES[id]);
  })()`);
  if (!ok2) throw new Error('artHarness: the frozen hand-off did not load in the iframe');
}

// How two canvases of one size differ: the number of pixels whose RGBA
// differs at all, and the largest difference in any one channel.
export const pixelDiff = (cdp, exprA, exprB) => cdp.ev(`(() => {
  const a = ${exprA}, b = ${exprB};
  if (a.width !== b.width || a.height !== b.height) throw new Error('pixelDiff: ' + a.width + 'x' + a.height + ' against ' + b.width + 'x' + b.height);
  const p = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, q = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let count = 0, maxDelta = 0;
  for (let i = 0; i < p.length; i += 4) {
    let px = 0;
    for (let c = 0; c < 4; c++) { const d = Math.abs(p[i + c] - q[i + c]); if (d) { px = 1; if (d > maxDelta) maxDelta = d; } }
    count += px;
  }
  return { count, maxDelta };
})()`);
