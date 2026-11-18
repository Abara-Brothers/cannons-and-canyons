// The World Boss fight camera in the real page (Plan C task C23; spec 2.16,
// 6.3, 6.6, 6.12, 12.3). The World Boss half of spec 12.3's `camera` suite:
// the normal modes' half is test/camera.mjs (Plan K). Headless Chrome over CDP
// against a server of its own on a free port, through test/fixtures/wb-page.mjs;
// exit 3 = SKIP when Chrome is absent.
//
// WHY THIS EXISTS. wb_camera_unit proves wb-camera.js's rules on numbers; this
// proves the fight in the page obeys them, with the real art, the real shells
// and the real input: the scale never drops below z_base (and a boss framing
// never below Z_MIN x z_base) through drives, phases, pinches, pans, follows,
// the merge and the end; your tank and the boss's whole ground stage share the
// view from lanes 1-12 with the dock open (750 x 238) and 1-6 at 874 x 402,
// and from a far lane your tank keeps the view's outer edge with the boss's
// marker showing; the camera stays still while the boss leaps and you neither
// drive nor change phase; a two-finger pan (real touches, sent over CDP) holds
// until you drive, then eases back in 0.9 s; the view never shows past the
// world's ends; your own shells are followed into a Skyline roof gap, across
// the arena from lane 25 to the boss, and up a Lunar Rim lob over painted sky;
// and the trips to the boss pan within one view width, else crossfade, and cut
// under reduced motion.
//
// THE CLOCK. Every case scripts its frames: requestAnimationFrame is held by a
// shim (so app.js's own loop never steps the fight in between), and inside each
// CDP call performance.now() is frozen to a scripted client time that at(S)
// moves so the fight's server time is exactly S before it calls WB.frame. A
// case is then the same frames on any machine, at any frame rate. Real touches
// (Input.dispatchTouchEvent) land between calls; the camera's pan reads no
// clock. The view sizes are the fight canvas's own: a window of 874 x 545 with
// the dock open gives the 874 x 402 view, 750 x 371 the 750 x 238 one (both
// checked at every fight). Cases that need no pixels draw only the edge
// markers (window.__wbOnly), which keeps them fast; the camera is stepped
// before any drawing, the same either way.
//
// What it must never do: reach any host but this machine (the harness launches
// Chrome with house rule 25's resolver flag); wait without a deadline (every
// CDP call has one, and so does the whole run); or decide where a shell goes
// itself: every shell here is flown in node exactly as the server flies it
// (fight.js simulate, wb_shells' pattern) and handed to the page with the
// server's ends. WB_CAMERA_ONLY=<keys> runs some cases (scale, stage, still,
// pan, ends, gap, lane25, lob, trips).
import assert from 'node:assert/strict';
import { CHROME, hasChrome, startServer, openChrome, openGame, stubSocket, sleep } from './fixtures/wb-page.mjs';
import { SERVER0, snapFrame, shotFrame, phaseFrame, megaFrame, endFrame } from './fixtures/wb-frames.mjs';
import { createFight, minionsAt } from '../public/wb/wb-state.js';
import { surfaceY } from '../public/wb/wb-world.js';
import { shotState, wellsAt } from '../public/wb/shot-state.js';
import { poseAt, weakSpotAt, reach } from '../public/wb/boss-script.js';
import { HIT } from '../public/wb/hit-volumes.js';
import { laneX, inGap, gravityMul } from '../public/wb/arena-ground.js';
import { simulateShot, TANK_HW } from '../public/game-core.js';
import { WB_W, WB_FX, WB_FW, BOSS_X, MERGE_MS, PLAYBACK_HZ } from '../public/wb/wb-const.js';
import { Z_MIN, Z_FIGHT_MIN, K as CAMK } from '../public/wb/wb-camera.js';
import { megaZoom } from '../public/wb/wb-cinema.js';
import { WEAPONS } from '../server/worldboss/bosses.js';

if (!hasChrome()) { console.log(`SKIP  wb_camera tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 600000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_camera overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
const KEYS = ['scale', 'stage', 'still', 'pan', 'ends', 'gap', 'lane25', 'lob', 'trips'];
const ONLY = (process.env.WB_CAMERA_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
{
  const bad = ONLY.filter((k) => !KEYS.includes(k));
  if (bad.length) { console.error(`FAIL WB_CAMERA_ONLY names no case: ${bad.join(', ')} (the cases: ${KEYS.join(', ')})`); process.exit(1); }
}
const want = (k) => !ONLY.length || ONLY.includes(k);
let failed = 0;
const t = async (key, name, fn) => {
  if (!want(key)) return;
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};
const J = (v) => JSON.stringify(v);
const FPS = 60, DT = 1000 / FPS;

// The two views (the fight canvas, CSS px) and the windows that give them with
// the dock open.
const V874 = { w: 874, h: 402, win: [874, 545] };
const V750 = { w: 750, h: 238, win: [750, 371] };
// The approved scale (wb-camera.js zBase), in css px per world unit.
const zBaseOf = (V) => Math.min(V.w, V.h * 874 / 402) / WB_FW;
const X = (x01) => WB_FX + x01 * WB_FW;

// ---- the shells, flown as the server flies them (wb_shells.mjs's pattern) ----
// The server's flight of a shot (fight.js simulate) over the fight's ground.
function serverFlight(f, o) {
  const st = shotState({
    arenaId: f.arenaId, terrain: f.world.h.slice(), guard: f.world.guard,
    script: { bossId: f.bossId, s: f.boss.script, poseAt, weakSpotAt, HIT }, minions: (tm) => minionsAt(f, tm),
    firer: { x: o.x, y: o.y, facing: o.f }, t0: o.t0, wells: wellsAt(f.boss.script.records.attacks, o.t0),
  });
  return simulateShot(st, { by: 0, weapon: o.w, angle: o.a / 10, power: o.p, dir: o.f }).projectiles;
}
// Your shot from your own lane in the fight `snap` opens: its frame, with the
// server's ends, and its projectiles.
function ownShot(snap, o) {
  const f = createFight(snap, null);
  const x = laneX(snap.arenaId, snap.you.side, snap.you.lane);
  const q = { id: o.id, h: snap.you.h, w: o.w || 'cannon', a: o.a, p: o.p, f: o.f === undefined ? -snap.you.side : o.f, x, y: surfaceY(f.world, x), t0: o.t0, gen: f.boss.script.records.gen };
  const proj = serverFlight(f, q);
  return { frame: shotFrame({ ...q, ends: proj.map((p) => [p.path[p.endIndex][0], p.path[p.endIndex][1], p.endIndex, p.end]) }), proj };
}
// The server time a projectile's last point shows.
const lastAt = (t0, P) => t0 + ((P.delay || 0) + P.endIndex) * 1000 / PLAYBACK_HZ;

// ---- the page ----
// The requestAnimationFrame shim (test/detail.mjs's): free, it calls the page's
// callbacks on every real frame; held, never (each case steps the fight itself).
const RAF_SHIM = `(() => {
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
// The first-time card seen; High fixed (Auto would judge these scripted
// frames' real draw time and could step the canvas's resolution mid-case).
const STORE = `try { localStorage.setItem('cc_wb_seen', '1'); localStorage.setItem('cc_wb_detail', 'high'); } catch {}`;
// A body run with the page's clock frozen at the scripted client time
// window.__T, which only at(S) moves. Helpers inside it:
//   at(S, dt)    one fight frame at server time S (dt in s, 1/60 unless given)
//   span(a, b, fn)  frames from a to b, 60 a second, fn(S, i) after each
//   adv(ms, fn)  ms more frames after the last one adv or open drew (window.__S)
//   cam()        the camera now: {cx, cy, z, zb, vw, vh, hold, boss, ph, ft, frame, l, r, t, b}
//   own(S)       your newest shell's follow input at S (wb-shells ownBox)
//   only(list)   the renderer's test hooks on, drawing only those sections
//                from now on (null: everything)
const FROZEN = (body) => `(() => {
  const P = performance;
  if (window.__T == null) window.__T = Performance.prototype.now.call(P);
  P.now = () => window.__T;
  // app.js's own fight frame: the canvas re-measured when its box changed, then WB.frame
  const at = (S, dt = 1 / 60) => {
    window.__T += S - WB.now();
    if (view.dispW !== (canvas.clientWidth || 0) || view.dispH !== (canvas.clientHeight || 0)) resize();
    WB.frame(dt, window.__T);
    return S;
  };
  const span = (a, b, fn) => { const n = Math.round((b - a) * ${FPS} / 1000); for (let i = 0; i <= n; i++) { const S = a + i * ${DT}; at(S); if (fn) fn(S, i); } };
  // ms more of frames from the fight's last scripted frame (window.__S), fn(S) after each
  const adv = (ms, fn) => { const n = Math.round(ms * ${FPS} / 1000); for (let i = 0; i < n; i++) { const S = (window.__S += ${DT}); at(S); if (fn) fn(S); } return window.__S; };
  const cam = () => {
    const c = WB.peek().cam, hw = c.vw / (2 * c.z), hh = c.vh / (2 * c.z);
    return { cx: c.cx, cy: c.cy, z: c.z, zb: c.zb, vw: c.vw, vh: c.vh, hold: !!c.hold, boss: !!c.boss, ph: c.follow ? c.follow.phase : null,
      ft: c.followTo ? { x: c.followTo.x, y: c.followTo.y, z: c.followTo.z, mix: c.followTo.mix } : null,
      frame: c.frame && { cx: c.frame.cx, cy: c.frame.cy, z: c.frame.z }, l: c.cx - hw, r: c.cx + hw, t: c.cy - hh, b: c.cy + hh };
  };
  const own = (S) => { const o = WB.peek().shells.ownBox(S); return o && { shot: o.shot, box: o.box && { ...o.box }, done: o.done, end: o.end && { ...o.end } }; };
  const only = (list) => { window.__wbPerf = true; window.__wbOnly = list; };
  try { ${body} } finally { delete P.now; }
})()`;

const srv = await startServer();
const cdp = await openChrome();
let EV = 0, VIEW = null, laidOut = false;
const motion = async (reduced) => {
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  if (!(await cdp.until(`MOTION_OK === ${!reduced}`, 5000))) throw new Error('MOTION_OK did not follow the media query');
};
// The game page in the window that gives view V, its socket a recorder and
// requestAnimationFrame held.
const page = async (V) => {
  await openGame(cdp, srv.port, { w: V.win[0], h: V.win[1], dpr: 2, init: RAF_SHIM + '\n' + STORE });
  await stubSocket(cdp);
  await cdp.ev('(__raf.hold(), window.__T = null, true)');
  VIEW = V; laidOut = false;
};
// A fight opened by its snap (the art is fetched the first time) and its
// first frame drawn at the snap's own server time. The first fight on a page
// opens the dock and lays the screen out; every fight checks the view's size.
const open = async (o = {}) => {
  const snap = snapFrame({ ...o, ev: ++EV });
  await cdp.ev(FROZEN(`handle(${J(snap)}); return true;`));
  if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev}`, 40000, 100))) throw new Error(`fight ${snap.ev} never opened`);
  if (!laidOut) {
    // the fight screen settles its dock after it opens: open it, and draw a
    // frame (which re-measures the canvas as app.js's frame does) until the
    // view is the one asked for and stays so
    let ok = 0;
    for (let i = 0; i < 40 && ok < 3; i++) {
      await sleep(200);
      const v = await cdp.ev(FROZEN(`setDockCollapsed(false, false); only(['edges']); at(WB.now()); return [view.cssW, view.cssH];`));
      ok = v[0] === VIEW.w && v[1] === VIEW.h ? ok + 1 : 0;
    }
    if (ok < 3) throw new Error(`the fight's view never settled at ${VIEW.w} x ${VIEW.h}: ${J(await cdp.ev('[view.cssW, view.cssH]'))}`);
    laidOut = true;
  }
  const v = await cdp.ev(FROZEN(`only(${J(o.draw === undefined ? ['edges'] : o.draw)}); at(window.__S = ${snap.now}); return [view.cssW, view.cssH, WB.peek().cam.vw, WB.peek().cam.vh];`));
  assert.deepEqual(v, [VIEW.w, VIEW.h, VIEW.w, VIEW.h], `the fight's view is ${v[0]} x ${v[1]}, not ${VIEW.w} x ${VIEW.h}`);
  return snap;
};
// Real touches on the canvas over CDP: two fingers `gap` px apart about the
// canvas's centre, moved together by `dx` px in steps of `step`.
const twoFingerPan = async (dx, step = 5, gap = 120) => {
  const c = await cdp.ev(`(() => { const b = canvas.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  const pts = (d) => [{ x: c.x - gap / 2 + d, y: c.y, id: 1 }, { x: c.x + gap / 2 + d, y: c.y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(0) });
  const n = Math.round(Math.abs(dx) / step);
  for (let i = 1; i <= n; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(Math.sign(dx) * step * i) });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(50);
};
const close = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} against ${b} (within ${eps})`);

// The boss framings' floor and the mega fight's: the mega form's fight framing
// is its module's approved zoom, never below Z_FIGHT_MIN (ruling P2-2), so
// after the merge that zoom is the fight's floor.
const megaFloor = (bossId, V) => Math.max(megaZoom(bossId, Math.min(V.h, V.w * 402 / 874)), Z_FIGHT_MIN);

try {
  // ======== 874 x 402 ========
  await page(V874);


  // ---- your tank and the ground stage together (spec 6.3) ----
  // From every lane the spec names, either side, the view holds your hull and
  // the boss's ground stage (frame fractions 0.31-0.69, every boss's), at
  // z_base; on the Geode (the Scorpion's reach the narrowest of the stretch
  // checks) the boss's whole reach for the phase as well. From left lane 20
  // the stretch is wider than the view: your tank's margin keeps the view's
  // outer edge and the boss's edge marker shows.
  const stage = async (V, lanes) => {
    const zb = zBaseOf(V);
    for (const [arenaId, bossId, lv] of [['lunar', 'cratermaw', 1], ['geode', 'scorpion', 2]]) {
      const R = reach(bossId, 1, 'S', false);
      for (const side of [-1, 1]) for (const lane of lanes) {
        await open({ arenaId, bossId, lv, youLane: lane, youSide: side });
        const c = await cdp.ev(FROZEN(`adv(500); return cam();`));
        const x = laneX(arenaId, side, lane), at = `${arenaId} ${side < 0 ? 'left' : 'right'} lane ${lane} at ${V.w} x ${V.h}`;
        close(c.z, zb, 1e-12, `${at}: the scale`);
        assert.ok(c.l <= x - TANK_HW && x + TANK_HW <= c.r, `${at}: your hull ${x - TANK_HW}..${x + TANK_HW} not in the view ${c.l}..${c.r}`);
        assert.ok(c.l <= X(0.31) && X(0.69) <= c.r, `${at}: the ground stage ${X(0.31)}..${X(0.69)} not in the view ${c.l}..${c.r}`);
        if (bossId === 'scorpion') assert.ok(c.l <= X(R.x0) && X(R.x1) <= c.r, `${at}: the boss's reach ${X(R.x0)}..${X(R.x1)} not in the view ${c.l}..${c.r}`);
      }
    }
    const snap = await open({ youLane: 20, youSide: -1 });
    const c = await cdp.ev(FROZEN(`adv(500); return { ...cam(), marks: (window.__wbMarks || []).map((m) => m.kind) };`));
    const x = laneX('lunar', -1, 20), w = V.w / c.z;
    close(c.l, x - TANK_HW - CAMK.MARGIN * w, 1e-6, `left lane 20 at ${V.w} x ${V.h}: the view's outer edge against your tank's margin`);
    assert.ok(c.r < X(0.69), `left lane 20 at ${V.w} x ${V.h}: the whole stage fits, so this is not the far-lane case`);
    assert.ok(c.marks.includes('boss'), `left lane 20 at ${V.w} x ${V.h}: no boss marker (${J(c.marks)})`);
    console.log(`    ${V.w} x ${V.h}: lanes ${lanes[0]}-${lanes[lanes.length - 1]} both sides hold your hull and the stage (Lunar, Geode with the Scorpion's reach); left lane 20 keeps its margin at the edge (view ${c.l.toFixed(0)}..${c.r.toFixed(0)}), boss marker shown`);
    return snap;
  };

  // ---- the scale never drops below z_base ----
  // One fight scripted through all the camera's inputs: a lob followed to its
  // end, drives both ways, pinches out and in, a pan, a phase change, the
  // merge and the mega fight (a drive, a pinch out), the finale. Every frame's
  // zoom is at least z_base before the merge, at least Z_MIN x z_base in a
  // boss framing, and in the mega fight at least its approved zoom (the
  // module's megaZoom, never below Z_FIGHT_MIN: ruling P2-2), which for
  // Cratermaw is the only floor under z_base.
  const scale = async (V) => {
    const zb = zBaseOf(V), mf = megaFloor('cratermaw', V);
    const snap = await open({ youLane: 3 });
    const lob = ownShot(snap, { id: 1, a: 800, p: 100, t0: snap.now + 100 });
    const rec = `const out = []; const rec = (S) => { const c = cam(); out.push([S, c.z / c.zb, c.boss ? 1 : 0, c.zb]); };`;
    const rows = [];
    const run = async (body) => { rows.push(...await cdp.ev(FROZEN(`${rec} ${body}; return out;`))); };
    await run(`handle(${J(lob.frame)}); adv(8000, rec)`);
    await run(`WB.gesture('drive', { d: -1 }); adv(1000, rec); WB.gesture('drive', { d: 0 }); adv(500, rec);
      WB.gesture('drive', { d: 1 }); adv(1000, rec); WB.gesture('drive', { d: 0 }); adv(500, rec)`);
    await run(`WB.gesture('pinch', { scale: 0.3, cx: ${V.w / 2} }); rec(window.__S); adv(500, rec);
      WB.gesture('pinch', { scale: 3, cx: ${V.w / 2} }); rec(window.__S); adv(500, rec);
      WB.gesture('pan', { dx: -300 }); rec(window.__S); adv(500, rec);
      WB.gesture('pinch', { scale: 0.2, cx: ${V.w / 2} }); rec(window.__S); adv(300, rec);
      WB.gesture('drive', { d: 1 }); adv(100, rec); WB.gesture('drive', { d: 0 }); adv(1000, rec)`);
    await run(`handle({ ...${J(phaseFrame({ phase: 2 }))}, at: window.__S }); adv(2000, rec)`);
    await run(`handle({ ...${J(megaFrame({ xm: 0.4, max: 30000 }))}, at: window.__S }); adv(${MERGE_MS + 3000}, rec)`);
    await run(`WB.gesture('drive', { d: -1 }); adv(500, rec); WB.gesture('drive', { d: 0 });
      WB.gesture('pinch', { scale: 0.3, cx: ${V.w / 2} }); rec(window.__S); adv(500, rec)`);
    const megaAt = await cdp.ev(`WB.peek().f.boss.megaAt`);
    await run(`handle({ ...${J(endFrame({ kind: 'defeat' }))}, at: window.__S }); adv(6000, rec)`);
    let low = { fight: Infinity, boss: Infinity, mega: Infinity }, n = { fight: 0, boss: 0, mega: 0 };
    for (const [S, zr, boss, zbP] of rows) {
      close(zbP, zb, 1e-12, `${V.w} x ${V.h}: z_base at ${S - SERVER0} ms`);
      const k = boss ? 'boss' : S >= megaAt ? 'mega' : 'fight';
      const floor = k === 'boss' ? Z_MIN : k === 'mega' ? mf : 1;
      assert.ok(zr >= floor * (1 - 1e-9), `${V.w} x ${V.h}: z ${zr} x z_base at ${S - SERVER0} ms (${k}) is below ${floor}`);
      low[k] = Math.min(low[k], zr); n[k]++;
    }
    assert.ok(n.fight > 900 && n.boss > 300 && n.mega > 60, `${V.w} x ${V.h}: the script missed a part (${J(n)})`);
    console.log(`    ${V.w} x ${V.h}: ${rows.length} frames; lowest z / z_base ${low.fight.toFixed(4)} in the fight (${n.fight}), ${low.boss.toFixed(4)} in the boss framings (${n.boss}; floor ${Z_MIN}), ${low.mega.toFixed(4)} in the mega fight (${n.mega}; floor ${mf.toFixed(4)})`);
  };

  await t('stage', 'wb_camera your tank and the ground stage together (874 x 402)', () => stage(V874, [1, 2, 3, 4, 5, 6]));
  await t('scale', 'wb_camera the scale never drops below z_base (874 x 402)', () => scale(V874));

  // ---- still while you neither drive nor change phase ----
  // Phase 2 on the Lunar Rim: 5 s of Moon Slam leaps between the two landing
  // spots. The framing reads the phase's reach, never the boss's live
  // position, so the camera's centre does not move at all.
  await t('still', 'wb_camera still while you neither drive nor change phase', async () => {
    const W = WEAPONS.moon_slam;
    const slam = (id, t0, x) => ({ id, weapon: 'moon_slam', t0, markerAt: t0, impactAt: t0 + W.leadMs, markers: [{ k: 'circle', x, r: W.r }], seed: id, targets: [], show: true });
    const attacks = [slam(1, SERVER0 - 1000, W.landX[1]), slam(2, SERVER0 + 700, W.landX[0]), slam(3, SERVER0 + 2400, W.landX[1]), slam(4, SERVER0 + 4100, W.landX[0])];
    const snap = await open({ phase: 2, attacks });
    const f = createFight(snap, null);
    const xs = [];
    for (let s = 0; s <= 5000; s += 50) xs.push(poseAt(f.boss.script, SERVER0 + s).x01);
    const lo = Math.min(...xs), hi = Math.max(...xs);
    assert.ok(hi - lo > 0.2, `the boss did not leap (x ${lo}..${hi})`);
    const r = await cdp.ev(FROZEN(`const out = []; adv(5000, () => { const c = cam(); out.push([c.cx, c.cy, c.z]); }); return out;`));
    const moved = r.filter((c) => c[0] !== r[0][0] || c[1] !== r[0][1] || c[2] !== r[0][2]);
    assert.equal(moved.length, 0, `the camera moved in ${moved.length} of ${r.length} frames while the boss leapt (first ${J(moved[0])} against ${J(r[0])})`);
    console.log(`    the boss leapt across x ${lo.toFixed(3)}..${hi.toFixed(3)} of the frame; the camera held (${r[0][0].toFixed(1)}, ${r[0][1].toFixed(1)}) over ${r.length} frames`);
  });

  // ---- a two-finger pan holds ----
  // Real touches over CDP: two fingers 120 px apart move together 200 px to
  // the right in 5 px steps. The view moves 200 px the other way with its
  // zoom unchanged, is held 3 s later, and a drive lets it go: it eases back
  // to the framing in 0.9 s (99% of the way, the ease's own definition).
  await t('pan', 'wb_camera a two-finger pan holds', async () => {
    await open({ youLane: 3 });
    const c0 = await cdp.ev(FROZEN(`return cam();`));
    await twoFingerPan(200);
    const c1 = await cdp.ev(FROZEN(`return cam();`));
    assert.ok(c1.hold, 'the pan did not hold the view');
    assert.equal(c1.z, c0.z, `two fingers moving together zoomed the view (${c0.z / c0.zb} to ${c1.z / c1.zb} z_base)`);
    close(c1.cx, c0.cx - 200 / c0.z, 1e-6 * 200 / c0.z, 'the view after the fingers moved 200 px right');
    const held = await cdp.ev(FROZEN(`const out = []; adv(3000, () => { const c = cam(); out.push([c.cx, c.z, c.hold]); }); return out;`));
    assert.ok(held.every((h) => h[0] === c1.cx && h[1] === c1.z && h[2]), 'the view moved within 3 s of the pan');
    const d = await cdp.ev(FROZEN(`WB.gesture('drive', { d: 1 }); const out = []; let rel = null;
      adv(1500, (S) => { const c = cam(); if (rel === null && !c.hold) { rel = out.length; WB.gesture('drive', { d: 0 }); } out.push({ S, cx: c.cx, z: c.z, f: c.frame.cx }); });
      return { out, rel };`));
    assert.ok(d.rel !== null && d.rel <= 6, `the drive did not let the view go within 0.1 s (frame ${d.rel})`);
    const F = d.out[d.out.length - 1].f, D0 = Math.abs(c1.cx - F);
    assert.equal(d.out[d.rel].f, F, 'the framing moved after the drive stopped');
    const off = (k) => Math.abs(d.out[d.rel - 1 + k].cx - F) / D0;
    assert.ok(off(18) > 0.2, `the view was ${((1 - off(18)) * 100).toFixed(1)}% of the way back 0.3 s after the drive: a cut, not an ease`);
    assert.ok(off(54) <= 0.011, `the view was ${((1 - off(54)) * 100).toFixed(2)}% of the way back 0.9 s after the drive`);
    assert.ok(d.out.every((o) => o.z === c1.z), 'the zoom changed on the way back');
    console.log(`    the pan moved the view ${(c0.cx - c1.cx).toFixed(1)} units (200 px at z ${(c0.z / c0.zb).toFixed(3)} z_base), held 3 s; after the drive ${((1 - off(18)) * 100).toFixed(1)}% back at 0.3 s, ${((1 - off(54)) * 100).toFixed(2)}% at 0.9 s`);
  });

  // ---- never past the world's ends ----
  // From lane 25 on each side: two fingers pan the view hard toward the
  // world's end, a pinch out, and a shell fired away from the boss, off the
  // end of the world, followed. No frame's view reaches past either end.
  await t('ends', "wb_camera never past the world's ends", async () => {
    let n = 0, edge = { l: Infinity, r: -Infinity };
    for (const side of [-1, 1]) {
      const snap = await open({ youLane: 25, youSide: side });
      const away = ownShot(snap, { id: 1, a: 450, p: 100, f: side, t0: snap.now + 1500 });
      const P = away.proj[0];
      assert.ok(P.path.some((q) => q[0] < 0 || q[0] > WB_W), `side ${side}: the shell fired away never left the world`);
      await twoFingerPan(-side * 600);
      const rows = await cdp.ev(FROZEN(`const out = [cam()]; WB.gesture('pinch', { scale: 0.3, cx: ${V874.w / 2} }); out.push(cam());
        adv(1000, () => out.push(cam())); handle(${J(away.frame)}); adv(${lastAt(snap.now + 1500, P) - snap.now - 1000 + 3000}, () => out.push(cam()));
        return out.map((c) => [c.l, c.r, c.ph]);`));
      for (const [l, r] of rows) {
        assert.ok(l >= -1e-6 && r <= WB_W + 1e-6, `side ${side}: the view ${l}..${r} past the world's ends 0..${WB_W}`);
        edge = { l: Math.min(edge.l, l), r: Math.max(edge.r, r) };
      }
      assert.ok(rows.some((r) => r[2] === 'follow'), `side ${side}: the shell fired away was never followed`);
      n += rows.length;
    }
    console.log(`    ${n} frames from lane 25 both sides (pans to the end, a pinch out, a shell off the world followed): the view spanned ${edge.l.toFixed(3)}..${edge.r.toFixed(3)} of 0..${WB_W}`);
  });

  // A shell followed from your lane: every frame's camera, phase and the
  // shell's box (wb-shells ownBox) from the frame before it is fired.
  const followRun = async (snap, shot, ms) => cdp.ev(FROZEN(`handle(${J(shot.frame)}); const out = [];
    adv(${ms}, (S) => { const c = cam(), o = own(S); out.push({ S, ph: c.ph, cx: c.cx, cy: c.cy, z: c.z, l: c.l, r: c.r, t: c.t, b: c.b, f: c.frame, box: o && o.box, done: o ? o.done : null }); });
    return out;`));
  const phases = (rows) => rows.map((r) => r.ph).filter((p, i, a) => p !== null && p !== a[i - 1]);
  const settledBack = (rows, what) => {
    const b0 = rows.findIndex((r) => r.ph === 'back');
    const b1 = rows.findIndex((r, i) => i > b0 && r.ph === null);
    assert.ok(b0 > 0 && b1 > b0, `${what}: no return`);
    close((rows[b1].S - rows[b0].S) / 1000, 0.9, 1.5 / FPS, `${what}: the return's length (s)`);
    const L = rows[rows.length - 1];
    assert.ok(Math.abs(L.cx - L.f.cx) < 1 && Math.abs(L.cy - L.f.cy) < 1 && Math.abs(L.z - L.f.z) < 1e-9, `${what}: the camera never came back to the framing (${J(L)})`);
    return rows[b0];
  };

  // ---- a shell into a Skyline roof gap ends the follow there ----
  await t('gap', 'wb_camera a shell into a Skyline roof gap ends the follow there', async () => {
    const snap = await open({ arenaId: 'skyline', bossId: 'hydra', lv: 3, youLane: 3 });
    const t0 = snap.now + 100, shot = ownShot(snap, { id: 1, a: 780, p: 80, t0 });
    const P = shot.proj[0], E = P.path[P.endIndex], last = lastAt(t0, P);
    assert.ok(P.end === 'vanish' && inGap('skyline', E[0]), `the shell ends ${P.end} at x ${E[0]}, not in a roof gap`);
    const rows = await followRun(snap, shot, last - snap.now + 3000);
    assert.deepEqual(phases(rows), ['out', 'follow', 'hold', 'back'], 'the follow\'s phases');
    const hold = rows.filter((r) => r.ph === 'hold');
    assert.ok(hold[0].S >= last && hold[0].S <= last + DT + 1e-6, `the hold began at ${hold[0].S - t0} ms, the shell's last point at ${last - t0} ms`);
    close(hold.length / FPS, 0.5, 1.5 / FPS, 'the hold at the gap (s)');
    for (const h of hold) assert.ok(h.l <= E[0] && E[0] <= h.r && h.t <= E[1] && E[1] <= h.b, `the gap at (${E[0]}, ${E[1]}) left the view in the hold`);
    const H = hold[hold.length - 1], w = H.r - H.l;
    const off = Math.abs(H.cx - E[0]) / w;
    assert.ok(off < 0.1, `the camera did not settle on the gap in the hold (${(off * 100).toFixed(1)}% of the view from it)`);
    settledBack(rows, 'the gap');
    console.log(`    the shell vanished into the gap at x ${E[0].toFixed(0)} after ${((last - t0) / 1000).toFixed(2)} s; held ${hold.length} frames, ending ${(off * 100).toFixed(1)}% of the view from it; back to the framing in 0.9 s`);
  });

  // ---- a shell from lane 25 is followed to the boss and back ----
  await t('lane25', 'wb_camera a shell from lane 25 is followed to the boss and back', async () => {
    const snap = await open({ youLane: 25 });
    const t0 = snap.now + 100, shot = ownShot(snap, { id: 1, a: 240, p: 72, t0 });
    const P = shot.proj[0], E = P.path[P.endIndex], last = lastAt(t0, P);
    assert.ok(P.end === 'burst' && Math.abs(E[0] - BOSS_X) < 2000, `the shell ends ${P.end} at x ${E[0]}, not on the boss`);
    const rows = await followRun(snap, shot, last - snap.now + 3000);
    assert.deepEqual(phases(rows), ['out', 'follow', 'hold', 'back'], 'the follow\'s phases');
    // the follow takes the shell up as it crosses the view's edge margin, so
    // its first frames hold it at the guard (10% from the edge) while the
    // spring (TRACK_S 0.25 s, with its lead) catches up; from 0.3 s in, and
    // until it bursts on the boss, it is in the view's middle third
    const fol = rows.filter((r) => r.ph === 'follow' && r.box);
    const fx = (r) => ((r.box.x0 + r.box.x1) / 2 - r.l) / (r.r - r.l);
    assert.ok(fol.length > 30, `only ${fol.length} followed frames`);
    for (const r of fol) assert.ok(fx(r) >= 0.1 - 1e-9 && fx(r) <= 0.9 + 1e-9, `the shell at ${fx(r)} of the view at ${r.S - t0} ms: past the follow's guard`);
    const caught = fol.filter((r) => r.S >= fol[0].S + 300);
    const off = caught.filter((r) => fx(r) < 1 / 3 || fx(r) > 2 / 3);
    assert.equal(off.length, 0, `the shell left the view's middle third ${off.length} times after the follow caught up (first at ${off.length ? (off[0].S - t0).toFixed(0) : 0} ms, ${off.length ? fx(off[0]).toFixed(3) : ''})`);
    assert.ok(caught[caught.length - 1].S >= last - DT, 'the follow ended before the shell reached the boss');
    const hx = rows.filter((r) => r.ph === 'hold');
    assert.ok(hx.every((r) => r.l <= E[0] && E[0] <= r.r && r.t <= E[1] && E[1] <= r.b), 'the burst left the view in the hold');
    console.log(`    from lane 25 (x ${laneX('lunar', -1, 25)}) the shell flew ${((last - t0) / 1000).toFixed(2)} s to burst at x ${E[0].toFixed(0)}: ${fol.length} followed frames, at ${fx(fol[0]).toFixed(3)} of the view when the follow took it, in the middle third ${fx(caught[0]).toFixed(3)}..${fx(caught[caught.length - 1]).toFixed(3)} from 0.3 s to the burst; held ${hx.length} frames, back in 0.9 s`);
    const hold = rows.filter((r) => r.ph === 'hold');
    close(hold.length / FPS, 0.5, 1.5 / FPS, 'the hold at the boss (s)');
    settledBack(rows, 'lane 25');
  });

  // ---- a Lunar Rim lob above the arena's top stays in frame over painted sky ----
  await t('lob', "wb_camera a Lunar Rim lob above the arena's top stays in frame over painted sky", async () => {
    assert.equal(gravityMul('lunar'), 0.42, "the Lunar Rim's gravity");
    const snap = await open({ youLane: 3 });
    const t0 = snap.now + 100, shot = ownShot(snap, { id: 1, a: 800, p: 100, t0 });
    const P = shot.proj[0], last = lastAt(t0, P);
    const apex = Math.min(...P.path.slice(0, P.endIndex + 1).map((q) => q[1]));
    assert.ok(apex < 0, `the lob's apex ${apex} is not above the arena's top`);
    const rows = await followRun(snap, shot, last - snap.now + 2500);
    // the shell is in view on every frame the camera watches it
    const live = rows.filter((r) => (r.ph === 'out' || r.ph === 'follow') && r.box);
    assert.ok(live.length > 300, `only ${live.length} followed frames`);
    const outOf = live.filter((r) => r.box.x0 < r.l || r.box.x1 > r.r || r.box.y0 < r.t || r.box.y1 > r.b);
    assert.equal(outOf.length, 0, `the shell out of view in ${outOf.length} followed frames (first at ${outOf.length ? (outOf[0].S - t0).toFixed(0) : 0} ms)`);
    const top = rows.reduce((a, r) => (r.t < a.t ? r : a));
    assert.ok(top.t < 0, `the camera's top never went above the arena's top (lowest ${top.t})`);
    // The same fight again, every frame drawn in full: the frame where the
    // view straddles the arena's top edge (about half above it) and the
    // highest one. Every pixel above the edge is painted, and each row of it
    // is one colour (the approved sky check, widen.mjs: at least 98% of the
    // row within 8 of its median): sky, never a landmark repeated above it.
    const half = rows.filter((r) => r.S < top.S && r.t < 0 && r.b > 0).reduce((a, r) => (Math.abs(-r.t / (r.b - r.t) - 0.5) < Math.abs(-a.t / (a.b - a.t) - 0.5) ? r : a));
    const snap2 = await open({ youLane: 3, draw: null });
    const grabs = await cdp.ev(FROZEN(`handle(${J(shot.frame)}); const out = [];
      // the frame as drawn (every pixel above the edge painted), then the
      // same frame again (dt 0: nothing steps) without what is drawn over the
      // sky (the shell, its trail and sparks, the edge markers' arrows), for
      // the rows' one colour
      const NO_EDGES = ${J(['arena', 'hazards', 'boss', 'minions', 'tanks', 'you', 'names', 'crates', 'markers', 'numbers', 'front'])};
      const grab = () => {
        const c = cam(), g = canvas.getContext('2d'), W = canvas.width, k = W / c.vw;
        const rows = Math.min(canvas.height, Math.floor((0 - c.t) * c.z * k));
        const full = g.getImageData(0, 0, W, Math.max(1, rows)).data;
        let minA = 255;
        for (let i = 3; i < full.length; i += 4) if (full[i] < minA) minA = full[i];
        only(NO_EDGES); at(window.__S, 0);
        const d = g.getImageData(0, 0, W, Math.max(1, rows)).data;
        only(null);
        // (this one drawn on a cleared canvas: a pixel the arena leaves unpainted reads alpha 0 here)
        for (let i = 3; i < d.length; i += 4) if (d[i] < minA) minA = d[i];
        let worst = 1, worstRow = -1;
        const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
        for (let y = 0; y < rows; y++) {
          for (const h of hist) h.fill(0);
          for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; hist[0][d[i]]++; hist[1][d[i + 1]]++; hist[2][d[i + 2]]++; }
          const med = hist.map((h) => { let n = 0, v = 0; while (v < 255 && (n += h[v]) < W / 2) v++; return v; });
          let ok = 0;
          for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; if (Math.abs(d[i] - med[0]) <= 8 && Math.abs(d[i + 1] - med[1]) <= 8 && Math.abs(d[i + 2] - med[2]) <= 8) ok++; }
          if (ok / W < worst) { worst = ok / W; worstRow = y; }
        }
        out.push({ S: window.__S, t: c.t, b: c.b, rows, of: canvas.height, minA, worst, worstRow });
      };
      adv(${half.S - snap.now}); grab(); adv(${top.S - half.S}); grab();
      return out;`));
    assert.equal(snap2.now, snap.now, 'the second fight is not the same one');
    for (const [k, gr] of grabs.entries()) {
      const what = k === 0 ? 'the view across the arena\'s top' : 'the highest view';
      assert.ok(gr.rows >= 0.3 * gr.of, `${what}: only ${gr.rows} of ${gr.of} rows above the arena's top`);
      assert.equal(gr.minA, 255, `${what}: a pixel above the arena's top is not painted (alpha ${gr.minA})`);
      assert.ok(gr.worst >= 0.98, `${what}: row ${gr.worstRow} above the arena's top is not one colour (${(gr.worst * 100).toFixed(1)}% within 8 of its median)`);
    }
    console.log(`    the lob's apex ${apex.toFixed(0)}; ${live.length} followed frames, the shell in view in all; the camera's top reached ${top.t.toFixed(0)}; ` +
      grabs.map((g) => `${g.rows} of ${g.of} rows above the edge painted, the least uniform ${(g.worst * 100).toFixed(1)}% one colour`).join('; '));
  });

  await t('trips', 'wb_camera trips to the boss', async () => {
    const MEGA_AT = SERVER0 + 2000, mega = megaFrame({ at: MEGA_AT, xm: 0.4, max: 30000 });
    const END_AT = SERVER0 + 2000, escape = endFrame({ kind: 'escape', at: END_AT });
    // The trip to the boss for a beat (the merge, or the escape) from the fight
    // framing at `lane`, every frame drawn. Half-way through a crossfade the
    // frame is taken apart where it is made: a spy on drawImage catches the
    // renderer laying the old frame over the new one, so the suite holds the
    // canvas before that draw (the new view), the image laid over it (the old
    // frame) and the canvas after it to the blend, pixel by pixel.
    const trip = async (lane, reduced, beat) => {
      await motion(reduced);
      await open({ youLane: lane, draw: null });
      const at0 = beat === 'merge' ? MEGA_AT : END_AT, frame = beat === 'merge' ? mega : escape;
      return cdp.ev(FROZEN(`only(null);
        const px = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        span(${SERVER0}, ${at0 - DT}); const c0 = cam(), before = px(canvas);
        handle(${J(frame)});
        const go = []; let spy = null, real = null;
        const P2 = CanvasRenderingContext2D.prototype;
        try {
          span(${at0}, ${at0 + 1000}, (S, i) => {
            if (real) { P2.drawImage = real; real = null; if (spy) spy.after = px(canvas); }
            const c = cam();
            go.push({ S, cx: c.cx, z: c.z, boss: c.boss, fade: window.__wbCine && window.__wbCine.fade ? window.__wbCine.fade.a : null });
            // the next frame is half-way through a 0.3 s crossfade: watch it being made
            if (i === 8) {
              real = P2.drawImage;
              const keep = real;
              P2.drawImage = function (img, ...rest) {
                if (!spy && this.canvas === canvas && img instanceof HTMLCanvasElement && img.width === canvas.width && img.height === canvas.height && this.globalAlpha > 0 && this.globalAlpha < 1) {
                  spy = { a: this.globalAlpha, under: px(canvas), over: px(img) };
                }
                return keep.call(this, img, ...rest);
              };
            }
          });
        } finally { if (real) P2.drawImage = real; }
        const tin = WB.peek().cine.trip;
        let blend = null;
        if (spy) {
          const A = spy.over, B = spy.under, M = spy.after;
          let n = 0, off = 0, worst = 0, oldDiff = 0, differ = 0, px2 = 0;
          for (let i = 0; i < A.length; i += 4) {
            px2++;
            let d = 0;
            for (let k = i; k < i + 3; k++) {
              n++;
              const e = Math.abs(M[k] - (spy.a * A[k] + (1 - spy.a) * B[k]));
              if (e > worst) worst = e;
              if (e > 2) off++;
              if (A[k] !== before[k]) oldDiff++;
              d = Math.max(d, Math.abs(A[k] - B[k]));
            }
            if (d > 24) differ++;
          }
          blend = { a: spy.a, n, px: px2, off, worst, oldDiff, differ };
        }
        return { c0, go, tin, blend };`));
    };
    const near = (c, x) => Math.abs(x - c.cx) <= c.vw / c.z;
    const at = (list, ms) => list.find((f) => f.S >= list[0].S + ms - 1e-6);
    try {
      for (const beat of ['merge', 'escape']) {
        // how far a frame's view is from the boss framing the trip ends on: the
        // centre's offset in view widths plus the zoom's ratio (the merge moves
        // the centre, the escape mostly draws the view out)
        const end = (r) => r.go[r.go.length - 1];
        const gap = (r, f) => { const T = end(r); return Math.abs(f.cx - T.cx) * T.z / V874.w + Math.abs(Math.log(f.z / T.z)); };
        // lane 3: the boss within one view width, a 0.8 s pan
        const a = await trip(3, false, beat);
        assert.ok(near(a.c0, BOSS_X), `${beat} lane 3: the boss more than one view width from the fight camera`);
        assert.deepEqual({ kind: a.tin.kind, ms: a.tin.ms }, { kind: 'pan', ms: CAMK.PAN_MS }, `${beat} lane 3: the trip there`);
        const d0 = gap(a, a.c0);
        assert.ok(d0 > 0.02, `${beat} lane 3: the fight camera already on the boss framing (${J(a.c0)} against ${J(end(a))})`);
        assert.ok(gap(a, at(a.go, 100)) > 0.3 * d0, `${beat} lane 3: at the boss within 0.1 s, not a pan`);
        assert.ok(gap(a, at(a.go, 400)) > 0.01 * d0, `${beat} lane 3: the pan arrived before 0.4 s`);
        assert.ok(gap(a, at(a.go, 800 + DT)) <= 0.011 * d0, `${beat} lane 3: the pan had not arrived by 0.8 s (${J(at(a.go, 800 + DT))} against ${J(end(a))})`);
        assert.ok(a.go.every((f) => f.fade === null), `${beat} lane 3: a crossfade on a pan`);
        // lane 20: farther than one view width, a 0.3 s crossfade (the camera cuts under it)
        const b = await trip(20, false, beat);
        assert.ok(!near(b.c0, BOSS_X), `${beat} lane 20: the boss within one view width of the fight camera`);
        assert.deepEqual({ kind: b.tin.kind, ms: b.tin.ms }, { kind: 'fade', ms: CAMK.FADE_MS }, `${beat} lane 20: the trip there`);
        assert.ok(gap(b, b.go[0]) < 1e-4, `${beat} lane 20: the camera did not cut to the boss`);
        const fades = b.go.filter((f) => f.fade !== null);
        assert.ok(fades.length >= 16 && fades.length <= 19, `${beat} lane 20: the crossfade lasted ${fades.length} frames`);
        for (let i = 1; i < fades.length; i++) assert.ok(fades[i].fade < fades[i - 1].fade, `${beat} lane 20: the old frame did not fade out`);
        assert.ok(b.go.filter((f) => f.S >= b.go[0].S + CAMK.FADE_MS + DT).every((f) => f.fade === null), `${beat} lane 20: the crossfade outlasted 0.3 s`);
        // two images blended mid-way: the old frame (the frame drawn before the trip, exactly) laid at
        // its alpha over the new view, the two different over much of the picture
        const B2 = b.blend;
        assert.ok(B2, `${beat} lane 20: no old frame was laid over the new one mid-way`);
        console.log(`    ${beat} lane 20 mid-way: the old frame at alpha ${B2.a.toFixed(3)} over the new view; ${B2.differ} of ${B2.px} pixels (${(100 * B2.differ / B2.px).toFixed(1)}%) differ by more than 24 between the two; the blend is off by more than 2 in ${B2.off} (worst ${B2.worst.toFixed(2)})`);
        assert.ok(B2.a > 0.3 && B2.a < 0.7, `${beat} lane 20: the old frame's alpha mid-way is ${B2.a}`);
        assert.equal(B2.oldDiff, 0, `${beat} lane 20: the image laid over is not the frame drawn before the trip`);
        assert.ok(B2.differ > 0.1 * B2.px, `${beat} lane 20: the old frame and the new view are nearly the same picture`);
        assert.ok(B2.off <= 0.001 * B2.n, `${beat} lane 20: the frame is not the two blended (${B2.off} values off)`);
        // reduced motion: a cut, no crossfade
        const c = await trip(3, true, beat);
        assert.deepEqual({ kind: c.tin.kind, ms: c.tin.ms }, { kind: 'cut', ms: 0 }, `${beat} reduced: the trip there`);
        assert.ok(gap(c, c.go[0]) < 1e-4, `${beat} reduced: the camera did not cut to the boss`);
        assert.ok(c.go.every((f) => f.fade === null), `${beat} reduced: a crossfade`);
        console.log(`    ${beat}: lane 3 a ${a.tin.kind} of ${a.tin.ms} ms over ${Math.abs(a.c0.cx - end(a).cx).toFixed(0)} units, z ${(a.c0.z / a.c0.zb).toFixed(3)} to ${(end(a).z / a.c0.zb).toFixed(3)} z_base; lane 20 a ${b.tin.kind} of ${b.tin.ms} ms; reduced a ${c.tin.kind}`);
      }
    } finally { await motion(false); }
  });

  // ======== 750 x 238 (the dock open) ========
  if (want('stage') || want('scale')) {
    await page(V750);
    await t('stage', 'wb_camera your tank and the ground stage together (750 x 238)', () => stage(V750, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]));
    await t('scale', 'wb_camera the scale never drops below z_base (750 x 238)', () => scale(V750));
  }
} finally {
  cdp.close(); srv.stop();
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
