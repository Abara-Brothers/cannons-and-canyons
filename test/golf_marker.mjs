// Artillery Golf: the off-screen flag marker and its tap, in a real page,
// and the Wedge in the dock, on the aim line and in flight (section 7).
// A local solo round is started through the same in-page engine the offline
// path uses, then the camera is placed by hand and cupMarker() read back in
// the same synchronous evaluation, so the draw loop's easing cannot interfere.
// Headless Chrome over CDP; skips without Chrome.
//
// WHY THIS EXISTS: the marker is computed from four things that only meet in a
// browser — the camera, the terrain surface, the cup and your tank — and the
// tap is consumed ahead of the aim gesture. A marker that never appears, sits
// under the tank markers, or lets a tap start an aim drag would all be silent.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(CHROME)) { console.log(`SKIP  golf_marker tests — no Chrome at ${CHROME}`); process.exit(3); }
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const errors = [];
const ok = (m) => console.log('  ok — ' + m);
const fail = (m) => { errors.push(m); console.error('FAIL ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
// EVERY CDP CALL HAS A DEADLINE, AND SO DOES THE WHOLE RUN (fix wave A4). This
// suite runs in the pre-push hook: a Chrome or a server that stops answering
// must fail it loudly, never hang the push. Measured before this: Chrome
// frozen mid-run, the suite was still waiting a minute later, and killing it
// left Chrome and a stopped server.js behind.
const CDP_MS = 15000;                                           // one call
const RUN_MS = 120000;                                          // the whole suite
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });

// EVERY WAY OUT TAKES CHROME AND THE SERVER WITH IT: the end, a failed check, a
// throw, a signal, the watchdog. Registered before either is spawned. SIGKILL,
// because a stopped process ignores SIGTERM until it is continued -- this
// suite freezes its own server on purpose, and a frozen Chrome is the hang this
// exists for.
let srv = null, chrome = null, prof = null;
const cleanup = () => {
  try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv && srv.kill('SIGKILL'); } catch {}
  try { prof && rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
};
process.on('exit', cleanup);
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });
const watchdog = setTimeout(() => { console.error(`FAIL golf_marker overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);

const appPort = await freePort();
srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(appPort) }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { await get(`http://127.0.0.1:${appPort}/health`); break; } catch {} await sleep(150); }
const dbg = await freePort(); prof = join(tmpdir(), `cc-golf-${dbg}`); rmSync(prof, { recursive: true, force: true });
chrome = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 60; i++) { try { const l = await (await get(`http://127.0.0.1:${dbg}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; } } catch {} await sleep(200); }
if (!wsUrl) { console.error('FAIL golf_marker: Chrome never offered a page to drive'); process.exit(1); }
let id = 0; const pend = new Map(); const ws = new WebSocket(wsUrl);
await Promise.race([new Promise((r) => (ws.onopen = r)), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
ws.onmessage = (e) => { const m = JSON.parse(e.data); const p = pend.get(m.id); if (!p) return; pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); };
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  const t = setTimeout(() => { pend.delete(i); rej(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pend.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description)); return r.result.value; };
const until = async (expr, ms, step = 100) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(expr).catch(() => false)) return true; await sleep(step); } return ev(expr).catch(() => false); };
await send('Page.enable'); await send('Runtime.enable');
// The cold-start intro (public/intro.js) is off for this suite: it covers the bay
// with a pointer-catching canvas for six seconds on a fresh load. test/intro.mjs
// owns it. Scripts for new documents only run while the Page domain is enabled.
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ccNoIntro = true;' });
await send('Emulation.setDeviceMetricsOverride', { width: 932, height: 430, deviceScaleFactor: 2, mobile: false });
await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
const ready = await until(`typeof cupMarker === 'function' && typeof startLocal === 'function' && !!window.Bay && S.connected === true`, 15000, 150);
if (!ready) { fail('page never became ready'); cleanup(); process.exit(1); }
await ev(`(() => { window.showToast = () => {}; try { localStorage.setItem('cc_dock_learned', '1'); localStorage.setItem('cc_coach', '1'); } catch {} return true; })()`);

// Lose the server the way the offline suite does (socket closed first, then
// the process frozen), or startLocal() rightly honours the live connection and
// sends the create online instead of booting the in-page engine.
await ev(`import('./room-engine.js').then(() => true)`);
await ev(`(() => { Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true }); S.ws.close(); return true; })()`);
if (!(await until('S.connected === false', 4000, 25))) { fail('socket never reported closed'); cleanup(); process.exit(1); }
srv.kill('SIGSTOP');
// A local solo golf round, the way Play solo boots one.
await ev(`(() => { soloAutoStart = true; startLocal({ type: 'create', mode: 'golf', max: 2, tees: 'mens', name: 'T', skin: 'olive' }); return true; })()`);
const started = await until(`S.local === true && S.playing === true && S.mode === 'golf' && !!S.golf && !!S.golf.cup && !!S.tanks[S.you] && view.cssW > 0`, 8000);
if (started) ok('a local solo golf round is up with a cup and a tank'); else { fail('no golf round: ' + (await ev('JSON.stringify({ local: S.local, playing: S.playing, mode: S.mode })'))); cleanup(); process.exit(1); }

// 1. cup in view -> no marker; far left -> marker on the right edge; far right -> left edge
const geo = await ev(`(() => {
  const cup = S.golf.cup.x, me = S.tanks[S.you].x, span = view.cssW / cam.zoom;
  cam.cx = cup; const onScreen = cupMarker();
  cam.cx = cup - span; const right = cupMarker();
  cam.cx = cup + span; const left = cupMarker();
  return { onScreen, right, left, dist: Math.abs(cup - me), cssW: view.cssW, cssH: view.cssH };
})()`);
if (geo.onScreen === null) ok('cup in view: no marker'); else fail('marker drawn with the cup in view: ' + JSON.stringify(geo.onScreen));
if (geo.right && geo.right.left === false && geo.right.ex === geo.cssW - 14) ok('cup off to the right: marker on the right edge'); else fail('right marker: ' + JSON.stringify(geo.right));
if (geo.left && geo.left.left === true && geo.left.ex === 14) ok('cup off to the left: marker on the left edge'); else fail('left marker: ' + JSON.stringify(geo.left));
if (geo.right && Math.abs(geo.right.dist - geo.dist) < 1e-6) ok('the distance is cup to your tank'); else fail('distance: ' + JSON.stringify({ got: geo.right && geo.right.dist, want: geo.dist }));
if (geo.right && geo.right.ey >= 40 && geo.right.ey <= geo.cssH - 90) ok('the marker sits in the band above the tank markers'); else fail('marker y: ' + JSON.stringify(geo.right && geo.right.ey));

// 2. seat 0's REAL edge marker, with that tank moved to the cup, lands 30px
//    below the flag marker — read off drawEdgeIndicators() itself, not a copy
//    of either formula, so a change to the tank marker's clamp or stagger fails here.
const band = await ev(`(() => { const cup = S.golf.cup.x, span = view.cssW / cam.zoom; cam.cx = cup - span; const m = cupMarker();
  const t = S.tanks[0], keep = { x: t.x, y: t.y }; t.x = cup; t.y = surfaceAt(cup);
  const ys = [], orig = ctx.moveTo; ctx.moveTo = function (x, y) { ys.push(y); return orig.call(this, x, y); };
  try { drawEdgeIndicators(); } finally { ctx.moveTo = orig; t.x = keep.x; t.y = keep.y; }
  return { my: m.ey, tankMarkerY: ys[0], drew: ys.length }; })()`);
if (band.drew >= 1 && band.tankMarkerY - band.my === 30) ok('sits exactly 30px above where the real tank marker draws for a tank at the cup'); else fail('band: ' + JSON.stringify(band));

// 3. a tap on the marker pans to the cup and starts no aim; a tap elsewhere still aims
const tap = await ev(`(() => {
  const cup = S.golf.cup.x, me = S.tanks[S.you].x, span = view.cssW / cam.zoom;
  cam.cx = cup - span; const m = cupMarker();
  const r = canvas.getBoundingClientRect();
  const down = (x, y, pid) => canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + x, clientY: r.top + y, pointerId: pid, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true }));
  S.panX = 0; S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear();
  down(m.ex - 30, m.ey, 71);
  const after = { panX: S.panX, charging: S.charging, pull: S.pullPointer, pointers: pointers.size, want: Math.max(-WW(), Math.min(WW(), cup - me)), canAim: canAim() };
  canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + m.ex - 30, clientY: r.top + m.ey, pointerId: 71, pointerType: 'touch', bubbles: true }));
  S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear();
  cam.cx = cup - span;
  down(view.cssW / 2, view.cssH / 2, 72);
  const elsewhere = { charging: S.charging, pointers: pointers.size };
  canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + view.cssW / 2, clientY: r.top + view.cssH / 2, pointerId: 72, pointerType: 'touch', bubbles: true }));
  S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear(); S.panX = 0;
  return { after, elsewhere };
})()`);
if (tap.after.panX === tap.after.want && tap.after.want !== 0) ok('a tap on the marker sets the pan so the cup is mid-screen'); else fail('pan after tap: ' + JSON.stringify(tap.after));
if (tap.after.charging === false && tap.after.pull === null && tap.after.pointers === 0) ok('the marker tap is consumed: no aim anchored, no pointer tracked'); else fail('aim leaked from the marker tap: ' + JSON.stringify(tap.after));
if (tap.after.canAim && tap.elsewhere.charging === true && tap.elsewhere.pointers === 1) ok('a tap elsewhere still anchors an aim (the consumption is specific)'); else fail('control tap: ' + JSON.stringify({ canAim: tap.after.canAim, elsewhere: tap.elsewhere }));

// 4. holed out -> no marker, even with the cup off-screen
const holed = await ev(`(() => { const cup = S.golf.cup.x, span = view.cssW / cam.zoom; cam.cx = cup - span;
  const before = !!cupMarker(); S.golf.done = S.golf.done || []; const keep = S.golf.done[S.you]; S.golf.done[S.you] = true;
  const during = cupMarker(); S.golf.done[S.you] = keep; return { before, during }; })()`);
if (holed.before && holed.during === null) ok('once you have holed out the marker is gone'); else fail('holed out: ' + JSON.stringify(holed));

// 3b. the LEFT-edge marker: its mirrored box is tappable and pans too
const tapL = await ev(`(() => {
  const cup = S.golf.cup.x, me = S.tanks[S.you].x, span = view.cssW / cam.zoom;
  cam.cx = cup + span; const m = cupMarker();
  const r = canvas.getBoundingClientRect();
  S.panX = 0; S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear();
  canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + m.ex + 30, clientY: r.top + m.ey, pointerId: 73, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true }));
  const out = { left: m.left, panX: S.panX, want: Math.max(-WW(), Math.min(WW(), cup - me)), charging: S.charging, pointers: pointers.size,
    hitOn: cupMarkerHit(m.ex + 40, m.ey - 10), hitFar: cupMarkerHit(m.ex + 120, m.ey), hitBehind: cupMarkerHit(m.ex - 30, m.ey) };
  canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + m.ex + 30, clientY: r.top + m.ey, pointerId: 73, pointerType: 'touch', bubbles: true }));
  S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear(); S.panX = 0;
  return out; })()`);
if (tapL.left === true && tapL.panX === tapL.want && tapL.charging === false && tapL.pointers === 0) ok('left edge: a tap on the marker pans to the cup and is consumed'); else fail('left tap: ' + JSON.stringify(tapL));
if (tapL.hitOn && !tapL.hitFar && !tapL.hitBehind) ok('left edge: the hit box is mirrored — it covers the marker and its distance, not off-screen'); else fail('left hit box: ' + JSON.stringify(tapL));

// 3c. a SECOND finger landing on the marker mid-aim is a pinch, never a pan
const pinch = await ev(`(() => {
  const cup = S.golf.cup.x, span = view.cssW / cam.zoom; cam.cx = cup - span; const m = cupMarker();
  const r = canvas.getBoundingClientRect();
  const down = (x, y, pid) => canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + x, clientY: r.top + y, pointerId: pid, pointerType: 'touch', bubbles: true, cancelable: true }));
  S.panX = 0; S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear();
  down(view.cssW / 2, view.cssH / 2, 81); const oneDown = { charging: S.charging, pointers: pointers.size };
  down(m.ex - 30, m.ey, 82);
  const out = { oneDown, panX: S.panX, pointers: pointers.size, charging: S.charging, pinch: !!pinchStart };
  for (const pid of [81, 82]) canvas.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left, clientY: r.top, pointerId: pid, pointerType: 'touch', bubbles: true }));
  S.charging = false; S.pullPointer = null; S.pullAnchor = null; pointers.clear(); S.panX = 0; pinchStart = null;
  return out; })()`);
if (pinch.oneDown.charging && pinch.oneDown.pointers === 1 && pinch.panX === 0 && pinch.pointers === 2 && pinch.charging === false && pinch.pinch) ok('a second finger on the marker mid-aim becomes a pinch: no pan, both pointers tracked'); else fail('pinch guard: ' + JSON.stringify(pinch));

// 5. the hit box: just outside the marker's padded box is not a hit
const box = await ev(`(() => { const cup = S.golf.cup.x, span = view.cssW / cam.zoom; cam.cx = cup - span; const m = cupMarker();
  return { on: cupMarkerHit(m.ex - 40, m.ey + 10), above: cupMarkerHit(m.ex - 40, m.ey - 40), far: cupMarkerHit(m.ex - 120, m.ey) }; })()`);
if (box.on && !box.above && !box.far) ok('the hit box covers the marker and its distance, not the space around'); else fail('hit box: ' + JSON.stringify(box));

// 7. THE WEDGE IN THE DOCK AND ON THE AIM LINE (owner, 2026-10-06). The strip
//    carries game-core's GOLF_BAG in its order, each club with its own art; the
//    client's loftedAngleC gives game-core's loftedAngle's answer for every aim;
//    and the aim line drawn for the Wedge is the REAL launch: every dot drawAim
//    paints sits on the path game-core's simulateShot flies from the same tank,
//    aim and power -- the lofted heading, not the barrel's. In flight it is the
//    golf ball, and the lesson and the field manual name all four clubs.
const wedge = await ev(`import('./game-core.js').then((gc) => {
  const chips = [...document.querySelectorAll('#weaponStrip .wchip')].map((c) => c.dataset.wid);
  const art = chips.every((id) => { const t = document.createElement('template'); t.innerHTML = ICONS[id] || ''; const want = t.innerHTML;
    const c = document.querySelector('#weaponStrip .wchip[data-wid="' + id + '"] .wi'); return !!want && !!c && c.innerHTML === want; });
  const entry = S.weapons.find((w) => w.id === 'wedge');
  let mirror = null;
  for (let a = -60; a <= 240; a += 0.5) {
    const c = loftedAngleC(a, entry && entry.loft), g = gc.loftedAngle(gc.WEAPON_BY_ID.wedge, a);
    if (c !== g) { mirror = { a, c, g }; break; }
    if (loftedAngleC(a, undefined) !== a) { mirror = { a, plain: loftedAngleC(a, undefined) }; break; }
  }
  // The aim line, read off drawAim itself: every yellow square it fills.
  const keep = { sel: S.selected, aim: { ...myAim() }, cx: cam.cx, cy: cam.cy, zoom: cam.zoom };
  S.selected = 'wedge'; const a = myAim(); a.angle = 45; a.power = 40;
  const me = S.tanks[S.you];
  cam.zoom = 0.06; cam.cx = me.x + 2000; cam.cy = me.y - 2500;
  const dots = [], orig = ctx.fillRect;
  ctx.fillRect = function (x, y, w, h) { if (String(this.fillStyle).startsWith('rgba(255, 214, 70')) dots.push([x + w / 2, y + h / 2]); return orig.call(this, x, y, w, h); };
  try { drawAim(); } finally { ctx.fillRect = orig; }
  const shot = gc.simulateShot({ terrain: S.terrain.slice(), tanks: S.tanks.map((t) => ({ x: t.x, y: t.y })) },
    { by: S.you, weapon: 'wedge', angle: 45, power: 40, dir: facingOf(S.you) });
  const path = shot.projectiles[0].path.map((q) => [wx2s(q[0]), wy2s(q[1])]);
  const plain = gc.simulateShot({ terrain: S.terrain.slice(), tanks: S.tanks.map((t) => ({ x: t.x, y: t.y })) },
    { by: S.you, weapon: 'golfball', angle: 45, power: 40, dir: facingOf(S.you) }).projectiles[0].path.map((q) => [wx2s(q[0]), wy2s(q[1])]);
  const near = (d, P) => P.reduce((m, q) => Math.min(m, Math.hypot(q[0] - d[0], q[1] - d[1])), Infinity);
  const off = dots.map((d) => near(d, path));
  const offIron = dots.map((d) => near(d, plain));
  S.selected = keep.sel; Object.assign(myAim(), keep.aim); cam.cx = keep.cx; cam.cy = keep.cy; cam.zoom = keep.zoom;
  // In flight every club strikes the same ball: the Wedge's round is the golf
  // ball's sprite and trail, never the cannon shell the fallback would draw.
  const ball = ordnanceKind({ m: { weapon: 'wedge' } }, { delay: 0 }) === 'golfball' && ORD_TRAIL.wedge === ORD_TRAIL.golfball;
  // The words name all four clubs: the golf lesson's club step and the field
  // manual's golf line.
  const club = (COACH_GOLF.find((st) => st.id === 'club') || {}).body || '';
  const manual = [...document.querySelectorAll('#helpModal .hm-txt')].map((e) => e.textContent).find((t) => /Artillery Golf/.test(t)) || '';
  const named = (t) => ['Driver', 'Iron', 'Wedge', 'Putter'].every((c) => t.includes(c));
  return { chips, bag: gc.GOLF_BAG.slice(), art, loft: entry && entry.loft, mirror, dots: dots.length, worst: Math.max(...off), ironBest: Math.max(...offIron),
    ball, coach: named(club), manual: named(manual) && /four clubs/.test(manual) };
})`);
if (wedge.chips.join() === wedge.bag.join() && wedge.bag.join() === 'driver,golfball,wedge,putter') ok('the dock carries the bag in its order: Driver, Iron, Wedge, Putter'); else fail('dock bag: ' + JSON.stringify({ chips: wedge.chips, bag: wedge.bag }));
if (wedge.art) ok('every club chip draws its own art, the Wedge included'); else fail('club chip art missing or wrong');
if (wedge.loft && wedge.mirror === null) ok('loftedAngleC gives game-core\'s loftedAngle answer at every half degree from -60 to 240, and leaves an unlofted aim alone'); else fail('loft mirror: ' + JSON.stringify({ loft: wedge.loft, mirror: wedge.mirror }));
if (wedge.dots >= 3 && wedge.worst < 0.5) ok(`the Wedge's aim line is the real launch: ${wedge.dots} dots, each within ${wedge.worst.toFixed(3)}px of game-core's lofted path`);
else fail('wedge aim line: ' + JSON.stringify({ dots: wedge.dots, worst: wedge.worst }));
if (wedge.ironBest > 5) ok(`and it is not the unlofted flight: the same dots sit up to ${Math.round(wedge.ironBest)}px off the Iron's path at the same aim`); else fail('wedge aim line matches the unlofted Iron flight: ' + wedge.ironBest);
if (wedge.ball) ok('a Wedge stroke flies the golf ball sprite and trail'); else fail('wedge in flight is not drawn as the golf ball');
if (wedge.coach && wedge.manual) ok('the golf lesson and the field manual both name Driver, Iron, Wedge and Putter'); else fail('club copy: ' + JSON.stringify({ coach: wedge.coach, manual: wedge.manual }));

// 6. your own stroke clears the marker pan: panToCup's offset is tank-relative,
//    so left in place it would frame cup + shot length after the ball moves.
//    A REAL stroke through the local engine, replay and all.
//    The ball's x may end where it started (a penalty returns it to its lie),
//    so the proof is the stroke COUNT going up and the replay finishing.
const fired = await ev(`(() => { S.panX = 5000; const s0 = (S.golf.strokes && S.golf.strokes[S.you]) || 0; sendMsg({ type: 'fire', weapon: 'driver', angle: 45, power: 70 }); return { s0, panX: S.panX }; })()`);
const settled = await until(`S.anim === null && ((S.golf.strokes && S.golf.strokes[S.you]) || 0) > ${fired.s0}`, 25000, 200);
const afterStroke = await ev(`({ panX: S.panX, strokes: (S.golf.strokes && S.golf.strokes[S.you]) || 0, anim: S.anim === null })`);
if (settled && fired.panX === 5000 && afterStroke.panX === 0) ok('after your own stroke resolves the pan is cleared, so the camera frames your new lie'); else fail('stroke pan: ' + JSON.stringify({ fired, afterStroke, settled }));

clearTimeout(watchdog);
cleanup();
console.log(errors.length ? `\n${errors.length} FAILED` : '\nall golf_marker checks passed');
process.exit(errors.length ? 1 : 0);
