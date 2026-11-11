// The World Boss fight camera (Plan C task C5; spec 6.3, 6.6, 6.12).
// Headless: public/wb/wb-camera.js is pure, and the shot-follow helper is a
// stub handed in, as the fight hands in CameraFollow.followStep.
//
// The first fifteen cases are the plan's own. Two carry the controller's
// rulings: the framing ease is 99% of the way at 0.6 s and the return at
// 0.9 s (RL-19, the approved preview's own ease), and the zoom floors are
// z_base for the normal forms, Z_FIGHT_MIN x z_base for a zoomed-out form and
// Z_MIN x z_base for the boss framings (P2-2). The cases after them pin the
// rules the plan names but gives no case of its own: the framing retaken only
// when your tank moves more than 1 unit or the phase, size, form or respawn
// changes; a resize; the boss framing's precedence and its way back; the
// screen mapping.
import assert from 'node:assert/strict';
import {
  Z_MIN, Z_FIGHT_MIN, K, BOUNDS, zBase, framing, createCamera, resize, stepCamera, pinch, pan, release, bossTrip,
  toScreen, toWorld, artCam,
} from '../public/wb/wb-camera.js';
import { laneX } from '../public/wb/arena-ground.js';
import { WB_W, WB_FX, WB_FW } from '../public/wb/wb-const.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const DT = 1 / 60;
const HW = 373;   // TANK_HW, half a hull
const GROUND = { x0: 0.31, x1: 0.69 }, LOOP = { x0: 0.08, x1: 0.92 };
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not within ${eps} of ${b}`);
// The view's world width at z_base, from the spec's own numbers (the 874:402
// frame fitted inside the view is 12,000 units wide), not from zBase.
const worldW = (vw, vh) => 12000 * vw / Math.min(vw, vh * 874 / 402);
const frameAt = (arena, side, lane, reach, vw, vh, z) => framing({ tankX: laneX(arena, side, lane), side, reach, viewW: vw, viewH: vh, z });
const run = (cam, input, seconds) => { for (let i = 0, n = Math.round(seconds * 60); i < n; i++) stepCamera(cam, input, DT); return cam; };
// A critically damped step from rest is 1 - (1 + 6.64) e^-6.64 = 99.004% of the way at its tau.
const AT_TAU = 1 - (1 + K.OMEGA_TAU) * Math.exp(-K.OMEGA_TAU);

// Lanes 1..fitUpTo hold your tank with the whole reach, centred on the
// margined union; from the next lane on (to lane 24; lane 25 meets the
// world's end) the view keeps your tank's margin at its outer edge.
function lanes(arena, reach, vw, vh, fitUpTo) {
  const w = worldW(vw, vh), m = 0.06 * w;
  for (const side of [-1, 1]) {
    for (let lane = 1; lane <= 24; lane++) {
      const x = laneX(arena, side, lane), f = framing({ tankX: x, side, reach, viewW: vw, viewH: vh });
      const a0 = x - HW - m, a1 = x + HW + m;
      const lo = Math.min(a0, WB_FX + reach.x0 * WB_FW - m), hi = Math.max(a1, WB_FX + reach.x1 * WB_FW + m);
      const at = `${arena} side ${side} lane ${lane} at ${vw} x ${vh}`;
      assert.equal(f.cy, 2760, at + ': the arena\'s full height in view');
      if (lane <= fitUpTo) {
        assert.ok(hi - lo <= w, at + ': the margined union should fit the view');
        assert.equal(f.fits, true, at + ': fits');
        near(f.cx, (lo + hi) / 2, 1e-6, at + ': centred on the union');
      } else {
        assert.ok(hi - lo > w, at + ': the margined union should not fit the view');
        assert.equal(f.fits, false, at + ': fits');
        if (side < 0) near(f.cx - w / 2, a0, 1e-6, at + ': your margin at the view\'s left edge');
        else near(f.cx + w / 2, a1, 1e-6, at + ': your margin at the view\'s right edge');
      }
    }
  }
}

t('z_base fits the approved frame', () => {
  // 441.6 = 0.08 x 5,520, one tank height in world units. At z_base it is
  // 0.0368 of the fitted frame's width: 19.04 px with the dock open (the
  // fitted frame 517 x 238) and 32.16 px at 874 x 402, to the spec's two
  // decimals (the frame is 874:402 and the world 12,000:5,520, so the exact
  // values are 19.0419 and 32.1632; the art's own U, 0.08 h, is 19.04 and
  // 32.16).
  near(zBase(750, 238) * 441.6, 0.0368 * (238 * 874 / 402), 1e-9, '750 x 238');
  near(zBase(874, 402) * 441.6, 0.0368 * 874, 1e-9, '874 x 402');
  near(zBase(750, 238) * 441.6, 19.04, 0.005, '750 x 238, the spec\'s 19.04 px');
  near(zBase(874, 402) * 441.6, 32.16, 0.005, '874 x 402, the spec\'s 32.16 px');
  assert.equal(zBase(667, 375), 667 / 12000);
});

t('the ground stage is framed with your tank from lanes 1-12 at 750 x 238', () => lanes('lunar', GROUND, 750, 238, 12));

t('the ground stage is framed with your tank from lanes 1-6 at 874 x 402', () => lanes('lunar', GROUND, 874, 402, 6));

t('Stormwing\'s loop is framed from lanes 1-8 and 1-3', () => {
  lanes('lunar', LOOP, 750, 238, 8);
  lanes('lunar', LOOP, 874, 402, 3);
});

t('the farthest lane meets the world\'s end', () => {
  for (const [vw, vh] of [[750, 238], [874, 402]]) {
    const l = frameAt('lunar', -1, 25, GROUND, vw, vh);
    assert.equal(laneX('lunar', -1, 25), 600);
    assert.equal(l.cx - vw / (2 * l.z), 0, `left lane 25 at ${vw} x ${vh}: the view's left edge`);
    const r = frameAt('lunar', 1, 25, GROUND, vw, vh);
    near(r.cx + vw / (2 * r.z), WB_W, 1e-9, `right lane 25 at ${vw} x ${vh}: the view's right edge`);
  }
});

t('the camera stays still while nothing changes', () => {
  const cam = createCamera(750, 238), x = laneX('lunar', -1, 6);
  const at = (dx) => framing({ tankX: x + dx, side: -1, reach: GROUND, viewW: 750, viewH: 238 });
  stepCamera(cam, { target: frameAt('lunar', -1, 20, GROUND, 750, 238) }, DT);
  stepCamera(cam, { target: at(0), reframe: 'respawn' }, DT);
  run(cam, { target: at(0) }, 4);
  const cx0 = cam.cx;
  run(cam, { target: at(0) }, 2);
  assert.ok(Math.abs(cam.cx - cx0) < 0.01, `the same target for 2 s moved the camera ${cam.cx - cx0}`);
  // A prediction's sub-unit wobble in your tank's x is not a move.
  for (let i = 0; i < 120; i++) stepCamera(cam, { target: at(((i * 7) % 19 - 9) / 10) }, DT);
  assert.ok(Math.abs(cam.cx - cx0) < 0.01, `a wobble under 1 unit moved the camera ${cam.cx - cx0}`);
});

t('the framing ease is critically damped', () => {
  const cam = createCamera(750, 238), zb = cam.zb;
  const A = { cx: 20000, cy: 2760, z: zb }, B = { cx: 25000, cy: 2760, z: zb };
  stepCamera(cam, { target: A }, DT);
  assert.equal(cam.cx, 20000, 'the first framing is a cut');
  let top = -Infinity;
  for (let i = 0; i < 36; i++) { stepCamera(cam, { target: B, reframe: i === 0 ? 'phase' : null }, DT); top = Math.max(top, cam.cx); }
  const done = (cam.cx - 20000) / 5000;
  near(done, AT_TAU, 1e-9, 'the closed form at 0.6 s');
  near(done, 0.99, 0.002, 'a 5,000-unit reframe at 0.6 s (RL-19: 99%)');
  for (let i = 0; i < 600; i++) { stepCamera(cam, { target: B }, DT); top = Math.max(top, cam.cx); }
  assert.ok(top <= 25000, `overshot the target: ${top}`);
  near(cam.cx, 25000, 1e-6, 'settled');
});

t('pinch stays between z_base and 2.2 z_base and centres on your tank', () => {
  const cam = createCamera(874, 402), zb = zBase(874, 402), x = laneX('lunar', 1, 3);
  stepCamera(cam, { target: frameAt('lunar', 1, 3, GROUND, 874, 402) }, DT);
  pinch(cam, 10, x, 4000);
  assert.equal(cam.z, 2.2 * zb, 'all the way in');
  assert.equal(cam.cx, x, 'centred on your tank (x)');
  assert.equal(cam.cy, 4000, 'centred on your tank (y)');
  for (const s of [0.5, 3, 0.2, 1.7, 0.01, 50, 0.9, 1.01]) {
    pinch(cam, s, x, 4000);
    assert.ok(cam.z >= zb && cam.z <= 2.2 * zb, `pinch ${s}: z ${cam.z / zb} x z_base`);
  }
  pinch(cam, 0.001, x, 4000);
  assert.equal(cam.z, zb, 'all the way out is z_base');
  // In proportion to 1.5 x z_base, fully from there on (the approved preview's rule).
  const cx0 = cam.cx, cy0 = cam.cy;
  pinch(cam, 1.2, x, 4000);
  near(cam.z, 1.2 * zb, 1e-15, 'z');
  near(cam.cx, cx0 + (x - cx0) * 0.4, 1e-6, 'two fifths of the way to your tank at 1.2 x z_base');
  near(cam.cy, cy0 + (4000 - cy0) * 0.4, 1e-6, 'and in y');
  pinch(cam, 1.5 / 1.2, x, 4000);
  near(cam.cx, x, 1e-9, 'centred on your tank at 1.5 x z_base');
  run(cam, { target: frameAt('lunar', 1, 3, GROUND, 874, 402) }, 1);
  near(cam.cx, x, 1e-9, 'the pinch holds');
});

t('a pan holds until you drive or the follow ends, then returns in 0.9 s', () => {
  const start = () => {
    const cam = createCamera(750, 238), tg = frameAt('lunar', -1, 2, GROUND, 750, 238);
    stepCamera(cam, { target: tg }, DT);
    return { cam, tg };
  };
  // Driving lets go.
  {
    const { cam, tg } = start(), F = cam.cx;
    pan(cam, 200);
    const P = cam.cx;
    near(P, F + 200 / cam.z, 1e-9, 'the pan');
    run(cam, { target: tg }, 2);
    assert.equal(cam.cx, P, 'held where you left it');
    for (let i = 0; i < 54; i++) stepCamera(cam, { target: tg, tankMoved: i === 0 }, DT);
    near((P - cam.cx) / (P - F), AT_TAU, 1e-9, 'driving: the closed form at 0.9 s');
    near((P - cam.cx) / (P - F), 0.99, 0.002, 'driving: back at 0.9 s (RL-19: 99%)');
  }
  // Your tank's x moving more than 1 unit lets go too, flag or no flag; a
  // respawn's move (a reframe) does not.
  {
    const { cam } = start(), x = laneX('lunar', -1, 2);
    const at = (dx) => framing({ tankX: x + dx, side: -1, reach: GROUND, viewW: 750, viewH: 238 });
    pan(cam, 200);
    stepCamera(cam, { target: at(900), reframe: 'respawn' }, DT);
    assert.notEqual(cam.hold, null, 'a respawn keeps the hold');
    stepCamera(cam, { target: at(950) }, DT);
    assert.equal(cam.hold, null, 'a 50-unit drive lets go');
  }
  // Your next shot's follow ending lets go; the shell in flight when you
  // panned is never followed again and its end does not let go.
  {
    const { cam, tg } = start(), F = cam.cx, S0 = { id: 0 }, S1 = { id: 1 };
    let calls = 0;
    const stub = () => { calls++; return { next: null, target: null }; };   // the shell stays in view
    const box = { x0: 19000, y0: 1000, x1: 19100, y1: 1100, vx: 900, vy: -200 };
    stepCamera(cam, { target: tg, follow: { shot: S0, box, done: false, end: null }, followStep: stub }, DT);
    assert.equal(calls, 1, 'S0 watched before the pan');
    pan(cam, 200);
    const P = cam.cx;
    for (let i = 0; i < 30; i++) stepCamera(cam, { target: tg, follow: { shot: S0, box, done: false, end: null }, followStep: stub }, DT);
    run(cam, { target: tg, follow: null, followStep: stub }, 0.5);
    assert.equal(calls, 1, 'the shell in flight at the pan is not followed again');
    assert.equal(cam.cx, P, 'its end does not let go');
    for (let i = 0; i < 30; i++) stepCamera(cam, { target: tg, follow: { shot: S1, box, done: false, end: null }, followStep: stub }, DT);
    assert.equal(cam.cx, P, 'held while your next shot flies in view');
    for (let i = 0; i < 54; i++) stepCamera(cam, { target: tg, follow: null, followStep: stub }, DT);
    near((P - cam.cx) / (P - F), 0.99, 0.002, 'the follow ended: back at 0.9 s (RL-19: 99%)');
  }
  // Your next shot leaving the held view: its follow takes the camera from
  // the hold at once (the owner's rule, answer 50), and its own return
  // brings you back to the framing.
  {
    const { cam, tg } = start(), S1 = { id: 1 };
    pan(cam, 200);
    const stub = () => ({ next: { on: 1 }, target: { x: 30000, y: 1500, z: tg.z, mix: 1, cut: false } });
    stepCamera(cam, { target: tg, follow: { shot: S1, box: { x0: 29900, y0: 1400, x1: 30100, y1: 1600, vx: 0, vy: 0 }, done: false, end: null }, followStep: stub }, DT);
    assert.deepEqual([cam.cx, cam.cy], [30000, 1500], 'the follow has the camera');
    assert.equal(cam.hold, null, 'the hold is over');
  }
  // A second pan while your next shot flies starts the hold afresh: that
  // shot is now the one taken back, so only the shot after it lets go.
  {
    const { cam, tg } = start(), S1 = { id: 1 }, S2 = { id: 2 };
    const stub = () => ({ next: null, target: null });
    const fl = (shot) => ({ target: tg, follow: shot ? { shot, box: null, done: false, end: null } : null, followStep: stub });
    pan(cam, 200);
    run(cam, fl(S1), 0.2);
    pan(cam, 50);
    const P = cam.cx;
    run(cam, fl(S1), 0.2);
    run(cam, fl(null), 0.2);
    assert.equal(cam.cx, P, 'the shot taken back by the second pan does not let go');
    run(cam, fl(S2), 0.2);
    stepCamera(cam, fl(null), DT);
    assert.equal(cam.hold, null, 'the shot after it does');
  }
  // release itself, and only for the two reasons.
  {
    const { cam } = start();
    assert.equal(release(cam, 'drive'), false, 'nothing held');
    pan(cam, -100);
    assert.equal(release(cam, 'tap'), false, 'not a reason');
    assert.notEqual(cam.hold, null);
    assert.equal(release(cam, 'follow-end'), true);
    assert.equal(cam.hold, null);
    assert.equal(cam.tau, K.BACK_S);
  }
});

t('the view never shows past the world\'s ends', () => {
  for (const [vw, vh] of [[750, 238], [874, 402], [667, 375]]) {
    const cam = createCamera(vw, vh), x = laneX('lunar', 1, 9);
    stepCamera(cam, { target: frameAt('lunar', 1, 9, GROUND, vw, vh) }, DT);
    for (const zoomIn of [1, 2]) {
      if (zoomIn > 1) pinch(cam, zoomIn, x, 4000);
      pan(cam, 100000);
      const hw = vw / (2 * cam.z);
      assert.ok(cam.cx + hw <= WB_W + 1e-9, `${vw} x ${vh} z ${zoomIn}: the right edge ${cam.cx + hw}`);
      near(cam.cx + hw, WB_W, 1e-9, `${vw} x ${vh} z ${zoomIn}: stopped at the right end`);
      pan(cam, -100000);
      assert.equal(cam.cx - hw, 0, `${vw} x ${vh} z ${zoomIn}: stopped at the left end`);
      run(cam, { target: frameAt('lunar', 1, 9, GROUND, vw, vh) }, 0.5);
      assert.ok(cam.cx - hw >= 0 && cam.cx + hw <= WB_W + 1e-9, `${vw} x ${vh}: held inside the world`);
    }
    // Nor below the bedrock's foot (1.25 frame heights), however low the
    // point a pinch centres on.
    pinch(cam, 1.5, x, 9000);
    assert.ok(cam.cy + vh / (2 * cam.z) <= 1.25 * 5520, `${vw} x ${vh}: the view's foot ${cam.cy + vh / (2 * cam.z)}`);
  }
});

t('the zoom never drops below z_base in the fight and never below Z_MIN x z_base anywhere', () => {
  const cam = createCamera(750, 238), S = { id: 'mine' };
  // A follow helper gone wrong, asking for a tenth of the framing's zoom.
  const stub = (prev, inp) => ({ next: { n: 1 }, target: { x: inp.base.x + 3000, y: inp.base.y - 2000, z: inp.base.z * 0.1, mix: 1, cut: false } });
  const box = { x0: 30000, y0: -3000, x1: 30100, y1: -2900, vx: 1000, vy: 0 };
  for (let i = 0; i < 600; i++) {
    if (i === 300) resize(cam, 874, 402);
    if (i === 450) resize(cam, 750, 238);
    const lane = 1 + (i % 25), side = i % 200 < 100 ? -1 : 1;
    const target = frameAt('lunar', side, lane, i % 120 < 60 ? GROUND : LOOP, cam.vw, cam.vh);
    if (i % 50 === 10) pinch(cam, i % 100 === 10 ? 0.01 : 7, laneX('lunar', side, lane), 4000);
    if (i % 50 === 30) pan(cam, i % 100 === 30 ? 300 : -300);
    const follow = i >= 200 && i < 260 ? { shot: S, box, done: false, end: null } : null;
    stepCamera(cam, { target, tankMoved: i % 50 === 40, reframe: i % 60 === 0 ? 'phase' : null, follow, followStep: stub }, DT);
    assert.ok(cam.z >= cam.zb * (1 - 1e-12), `step ${i}: z ${cam.z / cam.zb} x z_base`);
  }
  // A zoomed-out form (a mega fight asking for 0.1 x z_base) eases out to
  // Z_FIGHT_MIN x z_base and no further (ruling P2-2).
  const zb = cam.zb, x = laneX('lunar', -1, 3);
  const mega = framing({ tankX: x, side: -1, reach: GROUND, viewW: 750, viewH: 238, z: 0.1 * zb });
  assert.equal(mega.z, Z_FIGHT_MIN * zb, 'the framing floors the form\'s zoom');
  for (let i = 0; i < 180; i++) {
    stepCamera(cam, { target: mega, reframe: i === 0 ? 'form' : null, tankMoved: i === 0 }, DT);
    assert.ok(cam.z >= Z_FIGHT_MIN * zb * (1 - 1e-12), `mega step ${i}: z ${cam.z / zb}`);
  }
  near(cam.z / zb, Z_FIGHT_MIN, 1e-6, 'settled at the fight\'s floor');
  // A boss framing asking for 0.01 x z_base stops at Z_MIN x z_base.
  for (let i = 0; i < 180; i++) {
    stepCamera(cam, { target: mega, boss: { target: { cx: 24900, cy: 2760, z: 0.01 * zb }, trip: { kind: 'pan', ms: 800 } } }, DT);
    assert.ok(cam.z >= Math.min(Z_MIN, Z_FIGHT_MIN) * zb * (1 - 1e-12), `boss step ${i}: z ${cam.z / zb}`);
  }
  near(cam.z / zb, Z_MIN, 1e-4, 'the boss framing at Z_MIN');
  assert.ok(cam.z >= Z_MIN * zb * (1 - 1e-12), 'never below Z_MIN x z_base');
});

t('boss trips: pan within one view width, crossfade beyond, cut under reduced motion', () => {
  for (const [vw, vh] of [[750, 238], [874, 402]]) {
    const cam = createCamera(vw, vh);
    stepCamera(cam, { target: frameAt('lunar', -1, 1, GROUND, vw, vh) }, DT);
    const W = cam.vw / cam.z;
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 0.8 * W }, false), { kind: 'pan', ms: 800 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx - 0.8 * W }, false), { kind: 'pan', ms: 800 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 1.2 * W }, false), { kind: 'fade', ms: 300 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx - 1.2 * W }, false), { kind: 'fade', ms: 300 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 0.8 * W }, true), { kind: 'cut', ms: 0 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 1.2 * W }, true), { kind: 'cut', ms: 0 });
    // The way back from the merge: a 0.9 s pan.
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 0.8 * W }, false, true), { kind: 'pan', ms: 900 });
    assert.deepEqual(bossTrip(cam, { cx: cam.cx + 1.2 * W }, false, true), { kind: 'fade', ms: 300 });
  }
});

t('your shell is followed and the camera comes back', () => {
  const cam = createCamera(874, 402), tg = frameAt('lunar', -1, 6, GROUND, 874, 402);
  stepCamera(cam, { target: tg }, DT);
  const SHOT = { id: 7 }, calls = [];
  let mode = 'follow';
  const stub = (prev, inp) => {
    calls.push({ prev, inp });
    if (mode === 'off') return { next: null, target: null };
    return { next: { k: calls.length }, target: { x: 31000, y: -4000, z: inp.base.z, mix: mode === 'follow' ? 1 : 0.5, cut: false } };
  };
  const box = { x0: 30900, y0: -4100, x1: 31100, y1: -3900, vx: 2000, vy: -300 };
  const before = { x: cam.cx, y: cam.cy, z: cam.z };
  stepCamera(cam, { target: tg, follow: { shot: SHOT, box, done: false, end: null }, followStep: stub }, DT);
  const c0 = calls[0];
  assert.equal(c0.prev, null, 'no state yet');
  assert.deepEqual(c0.inp.cam, before, 'the camera as the helper\'s {x, y, z}');
  assert.deepEqual(c0.inp.base, { x: tg.cx, y: tg.cy, z: tg.z }, 'the framing is the base view');
  assert.deepEqual(c0.inp.view, { w: 874, h: 402 });
  assert.deepEqual(c0.inp.bounds, { x0: 0, x1: 49800, y0: 0, y1: 1.25 * 5520, padPx: 0 });
  assert.deepEqual(BOUNDS, c0.inp.bounds);
  assert.equal(c0.inp.shot, SHOT); assert.equal(c0.inp.box, box); assert.equal(c0.inp.done, false); assert.equal(c0.inp.end, null);
  assert.equal(c0.inp.dt, DT); assert.equal(c0.inp.reduced, false);
  assert.equal(cam.cx, 31000, 'exactly on the follow (x)');
  assert.equal(cam.cy, -4000, 'exactly on the follow, above the arena\'s top (y)');
  assert.equal(cam.z, tg.z, 'exactly on the follow (z)');
  stepCamera(cam, { target: tg, follow: { shot: SHOT, box, done: false, end: null }, followStep: stub }, DT);
  assert.deepEqual(calls[1].prev, { k: 1 }, 'the helper\'s own state goes back to it');
  assert.equal(cam.cx, 31000);
  // Below full mix the camera eases toward the blend, not onto it.
  mode = 'blend';
  const prev = cam.cx, blend = tg.cx + (31000 - tg.cx) * 0.5;
  stepCamera(cam, { target: tg, follow: { shot: SHOT, box, done: true, end: { x: 31000, y: 2000 } }, followStep: stub }, DT);
  assert.ok(cam.cx !== blend && Math.abs(cam.cx - blend) < Math.abs(prev - blend), `eased toward the blend: ${prev} -> ${cam.cx}, blend ${blend}`);
  // No target: back to the framing.
  mode = 'off';
  run(cam, { target: tg, follow: null, followStep: stub }, 3);
  near(cam.cx, tg.cx, 0.5, 'back on the framing (x)');
  near(cam.cy, tg.cy, 0.5, 'back on the framing (y)');
  near(cam.z, tg.z, 1e-9, 'back on the framing (z)');
});

t('reduced motion: a phase change cuts, driving still eases', () => {
  const vw = 750, vh = 238, x = laneX('geode', 1, 4);
  const fr = (dx, reach) => framing({ tankX: x + dx, side: 1, reach, viewW: vw, viewH: vh });
  const cam = createCamera(vw, vh);
  stepCamera(cam, { target: fr(0, GROUND), reduced: true }, DT);
  const B = fr(0, LOOP);
  assert.ok(Math.abs(B.cx - cam.cx) > 100, 'the new phase\'s framing is elsewhere');
  stepCamera(cam, { target: B, reframe: 'phase', reduced: true }, DT);
  assert.deepEqual([cam.cx, cam.cy, cam.z], [B.cx, B.cy, B.z], 'a phase change is a cut');
  for (const [why, reach] of [['size', GROUND], ['form', LOOP], ['respawn', GROUND]]) {
    const g = fr(0, reach);
    stepCamera(cam, { target: g, reframe: why, reduced: true }, DT);
    assert.deepEqual([cam.cx, cam.cy, cam.z], [g.cx, g.cy, g.z], `a ${why} change is a cut`);
  }
  // Your own driving still eases.
  const C = fr(600, GROUND), from = cam.cx;
  stepCamera(cam, { target: C, tankMoved: true, reduced: true }, DT);
  assert.ok(cam.cx !== C.cx && Math.abs(cam.cx - C.cx) < Math.abs(from - C.cx), `driving eases: ${from} -> ${cam.cx}, target ${C.cx}`);
  run(cam, { target: C, reduced: true }, 2);
  near(cam.cx, C.cx, 0.01, 'and arrives');
  // Without reduced motion a phase change eases.
  const D = fr(600, LOOP), from2 = cam.cx;
  stepCamera(cam, { target: D, reframe: 'phase', reduced: false }, DT);
  assert.ok(cam.cx !== D.cx && Math.abs(cam.cx - D.cx) < Math.abs(from2 - D.cx), 'a phase change eases with motion on');
  // A pan let go by your next shot's follow ending cuts back; driving eases back.
  run(cam, { target: D, reduced: true }, 2);
  pan(cam, 150);
  stepCamera(cam, { target: D, follow: { shot: { id: 1 }, box: null, done: false, end: null }, reduced: true }, DT);
  stepCamera(cam, { target: D, follow: null, reduced: true }, DT);
  assert.equal(cam.cx, D.cx, 'the follow ended: a cut back');
  pan(cam, 150);
  const P = cam.cx;
  stepCamera(cam, { target: D, tankMoved: true, reduced: true }, DT);
  assert.ok(cam.cx !== D.cx && cam.cx < P, 'your driving: eased back');
});

t('artCam centred on the approved frame is the arena\'s own camera', () => {
  for (const [vw, vh] of [[750, 238], [874, 402], [667, 375]]) {
    const cam = createCamera(vw, vh);
    assert.deepEqual([cam.cx, cam.cy, cam.z], [24900, 2760, zBase(vw, vh)], `${vw} x ${vh}: a new camera`);
    assert.deepEqual(artCam(cam, vw, vh), { x: 0.5, y: 0.5, z: 1 }, `${vw} x ${vh}`);
    assert.deepEqual(artCam({ cx: 24900, cy: 2760, z: zBase(vw, vh) }, vw, vh), { x: 0.5, y: 0.5, z: 1 });
  }
});

t('the framing is retaken only when your tank moves more than 1 unit, or the phase, size, form or respawn changes', () => {
  const vw = 750, vh = 238, x = laneX('lunar', -1, 9);
  const fr = (dx, reach) => framing({ tankX: x + dx, side: -1, reach, viewW: vw, viewH: vh });
  const cam = createCamera(vw, vh);
  stepCamera(cam, { target: fr(0, GROUND) }, DT);
  const f0 = cam.frame;
  stepCamera(cam, { target: fr(1, GROUND) }, DT);
  assert.equal(cam.frame, f0, 'exactly 1 unit is not a move');
  stepCamera(cam, { target: fr(-1, GROUND) }, DT);
  assert.equal(cam.frame, f0, 'nor -1');
  // A target worked out from anything but your tank (say the boss's live
  // reach within a phase) does not move the camera.
  assert.notEqual(fr(0, LOOP).cx, f0.cx);
  stepCamera(cam, { target: fr(0, LOOP) }, DT);
  assert.equal(cam.frame, f0, 'the same tank, another reach, no reframe');
  stepCamera(cam, { target: fr(1.5, GROUND) }, DT);
  assert.notEqual(cam.frame, f0, 'more than 1 unit is a move');
  assert.equal(cam.frame.tankX, x + 1.5);
  for (const why of ['phase', 'size', 'form', 'respawn']) {
    const g = fr(1.5, why === 'size' || why === 'respawn' ? GROUND : LOOP), was = cam.frame;
    stepCamera(cam, { target: g, reframe: why }, DT);
    assert.notEqual(cam.frame, was, why + ': retaken');
    assert.deepEqual([cam.frame.cx, cam.frame.cy, cam.frame.z], [g.cx, g.cy, g.z], why);
  }
  // A step with no framing yet holds the approved frame's centre; the first
  // real framing after it is taken at once, as a cut.
  const c2 = createCamera(vw, vh);
  stepCamera(c2, {}, DT);
  const g2 = fr(0, GROUND);
  stepCamera(c2, { target: g2 }, DT);
  assert.deepEqual([c2.cx, c2.cy, c2.z], [g2.cx, g2.cy, g2.z], 'the first real framing');
  // A bare target (no tankX) is taken when you drove.
  const bare = { cx: 20000, cy: 2760, z: cam.zb }, was = cam.frame;
  stepCamera(cam, { target: bare }, DT);
  assert.equal(cam.frame, was, 'a bare target without a drive');
  stepCamera(cam, { target: bare, tankMoved: true }, DT);
  assert.equal(cam.frame.cx, 20000, 'a bare target after a drive');
});

t('a resize keeps the zoom\'s ratio to z_base and cuts to the new framing on the next step', () => {
  const x = laneX('lunar', 1, 7), fr = (vw, vh) => framing({ tankX: x, side: 1, reach: GROUND, viewW: vw, viewH: vh });
  const cam = createCamera(874, 402);
  stepCamera(cam, { target: fr(874, 402) }, DT);
  run(cam, { target: fr(874, 402) }, 1);
  resize(cam, 750, 238);
  assert.equal(cam.zb, zBase(750, 238));
  near(cam.z / cam.zb, 1, 1e-12, 'the zoom kept its ratio');
  const g = fr(750, 238);
  stepCamera(cam, { target: g }, DT);
  assert.deepEqual([cam.cx, cam.cy, cam.z], [g.cx, g.cy, g.z], 'on the new framing at once');
  // A pinch held through a resize keeps its own ratio and stays held; let
  // go, it eases back rather than cutting.
  pinch(cam, 2, x, 4000);
  const ratio = cam.z / cam.zb;
  resize(cam, 874, 402);
  near(cam.z / cam.zb, ratio, 1e-12, 'the pinch kept its ratio');
  const h = fr(874, 402);
  stepCamera(cam, { target: h }, DT);
  near(cam.z / cam.zb, ratio, 1e-12, 'still held');
  assert.deepEqual([cam.frame.cx, cam.frame.z], [h.cx, h.z], 'the framing retaken for the new size');
  stepCamera(cam, { target: h, tankMoved: true }, DT);
  assert.ok(cam.z > h.z * (1 + 1e-6), 'let go: eased back, not cut');
});

t('a boss framing takes the camera from a pan and a follow, and comes back to your framing', () => {
  const cam = createCamera(750, 238), tg = frameAt('lunar', -1, 5, GROUND, 750, 238);
  stepCamera(cam, { target: tg }, DT);
  pan(cam, -150);
  const SHOT = { id: 3 };
  let calls = 0;
  const stub = () => { calls++; return { next: { a: 1 }, target: { x: 1000, y: 1000, z: tg.z, mix: 1, cut: false } }; };
  const box = { x0: 40000, y0: 1000, x1: 40100, y1: 1100, vx: 0, vy: 0 };
  const boss = { cx: 24900, cy: 2760, z: cam.zb }, trip = bossTrip(cam, boss, false);
  assert.deepEqual(trip, { kind: 'pan', ms: 800 }, 'within one view width');
  const start = cam.cx;
  for (let i = 0; i < 48; i++) stepCamera(cam, { target: tg, boss: { target: boss, trip }, follow: { shot: SHOT, box, done: false, end: null }, followStep: stub }, DT);
  assert.equal(calls, 0, 'the follow is not consulted during a boss framing');
  assert.equal(cam.hold, null, 'the pan is over');
  near((cam.cx - start) / (24900 - start), 0.99, 0.002, 'there in 0.8 s');
  // A new trip given for the next framing is taken at once.
  const next = { cx: 23000, cy: 2600, z: cam.zb };
  stepCamera(cam, { target: tg, boss: { target: next, trip: { kind: 'cut', ms: 0 } } }, DT);
  assert.deepEqual([cam.cx, cam.cy], [23000, 2600], 'the new trip is a cut');
  for (let i = 0; i < 120; i++) stepCamera(cam, { target: tg, boss: { target: boss, trip } }, DT);
  const there = cam.cx;
  pan(cam, 500); pinch(cam, 2, 18600, 4000);
  assert.equal(cam.cx, there, 'no pan or pinch during a boss framing');
  for (let i = 0; i < 54; i++) stepCamera(cam, { target: tg }, DT);
  near((there - cam.cx) / (there - tg.cx), 0.99, 0.002, 'back in 0.9 s');
  // From farther than one view width: a crossfade there, at once for the
  // camera, and the same way back; reduced motion cuts.
  for (const reduced of [false, true]) {
    const c2 = createCamera(874, 402), far = frameAt('lunar', 1, 25, GROUND, 874, 402);
    stepCamera(c2, { target: far }, DT);
    const tr = bossTrip(c2, boss, reduced);
    assert.deepEqual(tr, reduced ? { kind: 'cut', ms: 0 } : { kind: 'fade', ms: 300 });
    stepCamera(c2, { target: far, boss: { target: { ...boss, z: zBase(874, 402) }, trip: tr }, reduced }, DT);
    assert.equal(c2.cx, 24900, 'at the boss at once');
    stepCamera(c2, { target: far, reduced }, DT);
    assert.equal(c2.cx, far.cx, 'back on your framing at once');
  }
});

t('toScreen and toWorld invert each other in app.js\'s convention', () => {
  const cam = createCamera(750, 238), v = { w: 750, h: 238 };
  stepCamera(cam, { target: frameAt('lunar', -1, 25, GROUND, 750, 238) }, DT);
  assert.deepEqual(toScreen(cam, v, cam.cx, cam.cy), { x: 375, y: 119 });
  const p = toScreen(cam, v, 20000, 1000);
  near(p.x, (20000 - cam.cx) * cam.z + 375, 1e-9, 'x');
  near(p.y, (1000 - cam.cy) * cam.z + 119, 1e-9, 'y');
  const q = toWorld(cam, v, p.x, p.y);
  near(q.x, 20000, 1e-6, 'back to x'); near(q.y, 1000, 1e-6, 'back to y');
  near(toScreen(cam, v, 0, 0).x, 0, 1e-9, 'the world\'s left end at the view\'s left edge');
});

process.exit(failed ? 1 : 0);
