// Cannons & Canyons -- WORLD BOSS WORLD GEOMETRY (preview hand-off module, Plan P task P1).
// This file holds the World Boss world's numbers from spec 5.4 and 6.3: the size of the world, the
// approved 874:402 frame inside it, the 25 lanes a side, the player bands, the frame fitted into a
// view, and the camera clamp. It must stay DOM-free (no browser globals and no drawing), because
// the game's shared modules are built from it: Plan C ports it byte for byte into public/wb/art/,
// and the node checks load it on its own in a node:vm sandbox.
//
// globalThis.WB_GEOM (frozen) = {
//   W, H                 the world, 49,800 x 5,520 units (WB_W, WB_H)
//   FX, FW               the approved frame, from x 18,900 and 12,000 units wide (WB_FX, WB_FW)
//   X01_MIN, X01_MAX     the two world ends in frame fractions, -1.575 and 2.575
//   BOSS_X               the boss's centre stage, x 24,900 (x01 0.5)
//   HULL_HALF            half a hull at its widest, TANK_HW 373 units
//   LANE_STEP            900 units between neighbouring lanes from lane 4 outward
//   END_PAD              a tank stops 360 units inside each world end
//   BEDROCK              0.25 frame heights of bedrock below the arena's floor
//   toX01(x), fromX01(x01)              world x to and from a fraction of the approved frame
//   lanes(arenaId) -> {left, right}     25 integer world x a side, index 0 = lane 1 (nearest the
//                                       boss); throws on an unknown arena id
//   band(arenaId) -> {left: [360, 22920], right: [26880, 49440]}   where tank centres may stand
//   fitFrame(vw, vh) -> {fw, fh, U, ox, oy}   the 874:402 frame fitted inside a vw x vh view
//   clampCam(cam, vw01 = 1, vh01 = 1, zMin = 1) -> {x, y, z}   a camera kept inside the world }
(function () {
  'use strict';
  const W = 49800, H = 5520, FX = 18900, FW = 12000;
  const HULL_HALF = 373, LANE_STEP = 900, END_PAD = 360, BEDROCK = 0.25;
  const toX01 = (x) => (x - FX) / FW;
  const fromX01 = (x01) => FX + FW * x01;
  const X01_MIN = toX01(0), X01_MAX = toX01(W), BOSS_X = fromX01(0.5);

  // Lanes 1-4 are the approved preview slots inside the frame, nearest the boss first. The Sky
  // Citadel keeps its own slots, so its lanes 1 and 2 stand only 600 units apart and their hulls
  // overlap by 146; the owner rules on that at the preview gate (R10), and Plan C follows him.
  const STD = { left: [0.32, 0.245, 0.125, 0.05], right: [0.68, 0.755, 0.875, 0.95] };
  const SLOTS = {
    lunar: STD, geode: STD, skyline: STD, eclipse: STD,
    citadel: { left: [0.31, 0.26, 0.12, 0.05], right: [0.69, 0.74, 0.88, 0.95] },
  };
  // Lanes 5-25 stand in the extensions, every LANE_STEP outward from lane 4 (the approved slots'
  // own spacing): on the left x = 19,500 - 900 (n - 4), from 18,600 down to 600; on the right the
  // mirror image, from 31,200 up to 49,200.
  function side(slots, dir) {
    const xs = slots.map((s) => Math.round(fromX01(s)));
    for (let n = 5; n <= 25; n++) xs.push(xs[3] + dir * LANE_STEP * (n - 4));
    return Object.freeze(xs);
  }
  const LANES = {};
  for (const id of Object.keys(SLOTS)) LANES[id] = Object.freeze({ left: side(SLOTS[id].left, -1), right: side(SLOTS[id].right, 1) });
  const known = (id, what) => {
    if (!Object.prototype.hasOwnProperty.call(LANES, id)) throw new Error('WB_GEOM.' + what + ': unknown arena id ' + String(id));
  };

  // The player bands run from END_PAD inside each world end to the approved band's inner end
  // (x01 0.335 and 0.665); the boss stage between them is closed to tanks. These are spec 5.4's
  // outer ends only: Skyline Nine's narrowing at its approved roof gaps is derived from
  // WB_GROUND.skyline.gaps by the code that drives tanks, not here.
  const INNER = Math.round(fromX01(0.335));
  const BAND = Object.freeze({ left: Object.freeze([END_PAD, INNER]), right: Object.freeze([W - INNER, W - END_PAD]) });

  // The approved 874:402 frame fitted inside a view, centred: height-fit when the view is wider
  // than 874:402, width-fit otherwise. U is the tank unit of the approved art, min(0.08 h, 0.0368 w)
  // of the fitted frame, which is one real tank height at camera zoom 1.
  const FRAME_W = 874, FRAME_H = 402;
  function fitFrame(vw, vh) {
    const wide = vw * FRAME_H > vh * FRAME_W;
    const fw = wide ? vh * FRAME_W / FRAME_H : vw, fh = wide ? vh : vw * FRAME_H / FRAME_W;
    return { fw, fh, U: Math.min(0.08 * fh, 0.0368 * fw), ox: (vw - fw) / 2, oy: (vh - fh) / 2 };
  }

  // The camera clamp. cam = {x, y, z}: the view's centre in frame fractions and its zoom; vw01 and
  // vh01 are the view's size at zoom 1 in fitted-frame widths and heights. The zoom never drops
  // below zMin, the view never shows past either world end, and its bottom edge stops at the
  // bedrock's foot (1 + BEDROCK frame heights). There is no top limit: the sky carries on upward.
  function clampCam(cam, vw01 = 1, vh01 = 1, zMin = 1) {
    const z = Math.max(zMin, cam.z), halfW = 0.5 * vw01 / z, halfH = 0.5 * vh01 / z;
    const x = Math.min(Math.max(cam.x, X01_MIN + halfW), X01_MAX - halfW);
    const y = Math.min(cam.y, 1 + BEDROCK - halfH);
    return { x, y, z };
  }

  globalThis.WB_GEOM = Object.freeze({
    W, H, FX, FW, X01_MIN, X01_MAX, BOSS_X, HULL_HALF, LANE_STEP, END_PAD, BEDROCK,
    toX01, fromX01,
    lanes: (arenaId) => { known(arenaId, 'lanes'); return LANES[arenaId]; },
    band: (arenaId) => { known(arenaId, 'band'); return BAND; },
    fitFrame, clampCam,
  });
})();
