// The World Boss fight camera (spec 6.3, 6.6, 6.12; Plan C, task C5).
//
// Why the camera pans: the fight's scale is the owner's (answer 54, kept by
// answer 58). The approved 874:402 frame fitted inside the view sets it, one
// tank height being min(0.08 h, 0.0368 w) of that fitted frame (19 px on his
// iPhone with the dock open), and the widened arena is three to four times
// wider than a phone shows at that scale. So the camera chooses which stretch
// of the arena you see, at that scale, and it must never shrink the fight to
// fit more of it in (spec 6.3). It frames your own tank with the boss's reach
// for the phase, eases there, holds your pinch or pan, follows your own
// shells through the shared helper (public/camera-follow.js, injected by the
// caller and never read as a global here, so the normal modes and the fight
// can never drift apart), and travels to the boss for the merge, the replay,
// the finale and the escape.
//
// It is pure: no DOM, no clock, no random number, no global. Every function
// reads only its arguments and the camera object it is handed; the renderer,
// the HUD and the cinema read the camera, and only app.js's fight seam steps
// it. It must never read the boss's live position for the framing (the
// camera would chase the boss within a phase, which the spec forbids), and
// never let the view show past either end of the world or below the
// bedrock's foot.
//
// Units, as app.js's cam: a camera {cx, cy, z} is the world point at the
// view's centre and its zoom in css px per world unit; a view is {w, h} css
// px. z_base (zBase) is the approved scale, the arenas' zoom 1.
//
// The numbers. The framing ease is critically damped with omega = 6.64 / tau,
// 99% of the way at tau = 0.6 s (0.9 s back from a pan or a follow): the
// approved preview's own ease (Plan P's P10, ruling RL-19). The fight camera
// never zooms out below Z_FIGHT_MIN x z_base (ruling P2-2: the owner's own
// tank stays easy to spot, about 11 px with the dock open, and a mega form's
// extremities may leave the view, with edge markers); the boss framings never
// below Z_MIN x z_base (0.3909, measured from the approved modules; task C8).
// Every camera this module gives out is pre-clamped the way
// WB_ARENA_CAM.clamp clamps (ruling P3-M3), so artCam's o.cam passes the
// arenas' own clamp unchanged and the tanks, shells and boss land on the
// terrain the arena drew.
//
// Exports:
//   Z_MIN, Z_FIGHT_MIN, K, BOUNDS
//   zBase(viewW, viewH) -> z
//   framing({tankX, side, reach, viewW, viewH, z}) -> {cx, cy, z, fits, tankX}
//   createCamera(viewW, viewH) -> Cam;  resize(cam, viewW, viewH) -> Cam
//   stepCamera(cam, input, dt) -> Cam
//       input: {target, reduced, follow: {shot, box, done, end} | null,
//       followStep, boss: {target, trip} | null, tankMoved, reframe}
//   pinch(cam, scale, tankX, tankY) -> Cam;  pan(cam, dxPx) -> Cam
//   release(cam, 'drive' | 'follow-end') -> boolean (a hold was let go)
//   bossTrip(cam, target, reduced, back) -> {kind: 'pan' | 'fade' | 'cut', ms}
//   toScreen(cam, view, x, y) -> {x, y};  toWorld(cam, view, sx, sy) -> {x, y}
//   artCam(cam, viewW, viewH) -> {x, y, z}   the arena's o.cam
//   bossFraming({anchor, bounds, fw, fh, U, vw, vh, zBase, zMin, bottom})
//       -> {x, y, z, fits}   the merge, replay, finale and escape framing,
//       in the approved frame's fractions (the hand-off's WB_CAMERA.bossFraming)
import { WB_W, WB_H, WB_FX, WB_FW, BOSS_X } from './wb-const.js';
import { TANK_HW } from '../game-core.js';

// The smallest zoom the boss framings reach, relative to z_base: the approved
// hand-off's wb-cam-data.json zMin (Plan P's P2, ruling P2-2; frozen as
// test/fixtures/wb-approved/wb-cam-data.json), the zoom the largest mega form
// needs to be framed whole. A module cannot read that JSON in every browser the
// game runs in, so the number is written here; test/wb_render.mjs (c8) fails
// the day the two differ, and C10's tools/worldboss/zmin.mjs reproduces it.
export const Z_MIN = 0.3909;
// The fight camera's own floor, relative to z_base (ruling P2-2): a mega
// form's fight framing eases out to its module's zoom, never further.
export const Z_FIGHT_MIN = 0.6;

// MARGIN: the framing's margin beyond your hull and beyond the boss's reach,
// a fraction of the view's width in world units. EASE_S, BACK_S: the framing
// ease and the return from a pan, a follow or the boss. OMEGA_TAU: omega =
// 6.64 / tau puts a critically damped step from rest 99% of the way at tau.
// PAN_MS, BACK_MS, FADE_MS: the trips to the boss (a pan within one view
// width, 0.9 s back, a crossfade from farther). PINCH_MAX: two fingers zoom in
// up to 2.2 x z_base. CENTRE: a pinch centres on your tank in proportion,
// fully from 1.5 x z_base on (the approved preview's own rule). MOVE: the
// framing is retaken only when your tank's x moved by more than this, so a
// prediction's sub-unit wobble never moves the view. SETTLED: the return's
// slower ease hands back to the framing ease once this close (world units).
export const K = Object.freeze({
  MARGIN: 0.06, EASE_S: 0.6, BACK_S: 0.9, OMEGA_TAU: 6.64,
  PAN_MS: 800, BACK_MS: 900, FADE_MS: 300,
  PINCH_MAX: 2.2, CENTRE: 0.5, MOVE: 1, SETTLED: 0.5,
});

// The world's bounds for the shot-follow helper: the view never shows past
// either world end (no pad) and stops at the bedrock's foot, 0.25 frame
// heights below the arena's floor; the top is the helper's to leave open.
const BOTTOM = 1.25 * WB_H;
export const BOUNDS = Object.freeze({ x0: 0, x1: WB_W, y0: 0, y1: BOTTOM, padPx: 0 });

const FRAME_W = 874, FRAME_H = 402;
const finite = Number.isFinite;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// A weighted sum, so u = 0 gives a and u = 1 gives b exactly.
const lerp = (a, b, u) => a * (1 - u) + b * u;
// A hidden stage measures 0 x 0; a 1 px view keeps every division finite.
const size = (v) => (finite(v) && v >= 1 ? v : 1);
const camOk = (c) => !!c && finite(c.cx) && finite(c.cy) && finite(c.z) && c.z > 0;

// ---- The scale (spec 6.3) ------------------------------------------------------
// The approved 874:402 frame fitted inside the view, 12,000 world units wide:
// height-fit on a view wider than 874:402, width-fit on a narrower one.
export function zBase(viewW, viewH) {
  return Math.min(viewW, viewH * FRAME_W / FRAME_H) / WB_FW;
}

// Half the view's height in world units, measured the way the arenas' own
// clamp measures it (in fitted-frame heights, WB_GEOM.clampCam), so a camera
// kept here is one WB_ARENA_CAM.clamp passes unchanged. It is 1.0001 of the
// geometric half-height (the frame is 874:402, the world 12,000:5,520), so the
// view stops 0.3 units short of the bedrock's foot, never past it.
function halfH(vw, vh, z) {
  const fh = Math.min(vh, vw * FRAME_H / FRAME_W);
  return 0.5 * (vh / fh) * (zBase(vw, vh) / z) * WB_H;
}

// The camera kept inside the world: the zoom in [zLo, zHi], the view never
// past either world end (centred on the world if it is wider), its bottom
// edge never below the bedrock's foot. There is no top limit: the sky goes on.
function keep(c, vw, vh, zLo, zHi) {
  const z = clamp(c.z, zLo, Math.max(zLo, zHi)), hw = vw / (2 * z);
  const cx = 2 * hw >= WB_W ? WB_W / 2 : clamp(c.cx, hw, WB_W - hw);
  const cy = Math.min(c.cy, BOTTOM - halfH(vw, vh, z));
  return { cx, cy, z };
}

// ---- The framing: your tank and the boss's reach (spec 6.3) ----------------------
// The smallest stretch holding your hull (tankX +- TANK_HW) and the boss's
// reach for the phase (frame fractions x0..x1), each with a margin of 0.06 of
// the view's world width, centred. When that stretch is wider than the view,
// the view keeps your tank's margin at its outer edge and looks toward the
// boss, whose edge marker shows the rest. The arena's full height stays in
// view (cy the frame's centre). z is the form's fight zoom (z_base for the
// normal forms, the module's mega zoom x z_base after the merge), never below
// Z_FIGHT_MIN x z_base. The boss's live position is never an input.
export function framing({ tankX, side, reach, viewW, viewH, z } = {}) {
  const vw = size(viewW), vh = size(viewH), zb = zBase(vw, vh);
  const zz = Math.max(Z_FIGHT_MIN * zb, finite(z) && z > 0 ? z : zb);
  const x = finite(tankX) ? tankX : BOSS_X;
  const w = vw / zz, m = K.MARGIN * w;
  const a0 = x - TANK_HW - m, a1 = x + TANK_HW + m;
  let lo = a0, hi = a1;
  if (reach && finite(reach.x0) && finite(reach.x1)) {
    lo = Math.min(lo, WB_FX + reach.x0 * WB_FW - m);
    hi = Math.max(hi, WB_FX + reach.x1 * WB_FW + m);
  }
  const fits = hi - lo <= w + 1e-8;
  const left = side === -1 || (side !== 1 && x < BOSS_X);
  const cx = fits ? (lo + hi) / 2 : left ? a0 + w / 2 : a1 - w / 2;
  const c = keep({ cx, cy: WB_H / 2, z: zz }, vw, vh, zz, zz);
  return { cx: c.cx, cy: c.cy, z: c.z, fits, tankX: x };
}

// ---- The camera ------------------------------------------------------------------
// Cam: {cx, cy, z} the camera now, {vx, vy, vz} its ease velocities, {vw, vh,
// zb} the view and its z_base, frame the framing in force, tau the framing's
// ease (EASE_S, or BACK_S on a return), cut (the next framing step jumps),
// stale (a resize: retake the framing and cut to it), hold (your pinch or pan:
// {shot, next}), follow / followTo (the helper's state and last target), shot
// (your shell being watched), cancelled (the shot your pinch or pan took the
// camera back from: it is never followed again), boss ({trip} during a boss
// framing), reduced (the last step's reduced motion).
export function createCamera(viewW, viewH) {
  const vw = size(viewW), vh = size(viewH), zb = zBase(vw, vh);
  const c = keep({ cx: WB_FX + WB_FW / 2, cy: WB_H / 2, z: zb }, vw, vh, zb, zb);
  return {
    cx: c.cx, cy: c.cy, z: c.z, vx: 0, vy: 0, vz: 0, vw, vh, zb,
    frame: null, tau: K.EASE_S, cut: false, stale: false,
    hold: null, follow: null, followTo: null, shot: null, cancelled: null,
    boss: null, reduced: false,
  };
}

// The view changed size (the dock, a rotation, the safe areas): z_base
// follows it, the zoom keeps its ratio to z_base, and the next step retakes
// the framing for the new size and cuts to it (a dock toggled mid-fight: the
// framing follows the new size on the next frame).
export function resize(cam, viewW, viewH) {
  const vw = size(viewW), vh = size(viewH), zb = zBase(vw, vh), k = zb / cam.zb;
  cam.vw = vw; cam.vh = vh; cam.zb = zb;
  cam.z *= k; cam.vz *= k;
  if (cam.frame) cam.frame = { ...cam.frame, z: cam.frame.z * k };
  cam.stale = true;
  const lo = cam.boss ? Z_MIN * zb : Math.min(Z_MIN, Z_FIGHT_MIN) * zb;
  return settle(cam, lo, cam.boss ? Infinity : K.PINCH_MAX * zb);
}

// A critically damped step toward t, in closed form, so the camera is in the
// same place after the same time whatever the frame rate (a phone at 30 fps
// on low battery and one at 120 fps see the same move) and never overshoots
// from rest. x(t) = target + (c1 + c2 t) e^(-w t), c1 = x0 - target,
// c2 = v0 + w c1.
function ease(cam, t, dt, tau) {
  if (!(tau > 0)) { put(cam, t, dt, true); return; }
  const w = K.OMEGA_TAU / tau, e = Math.exp(-w * dt);
  for (const [k, vk] of [['cx', 'vx'], ['cy', 'vy'], ['z', 'vz']]) {
    const c1 = cam[k] - t[k], c2 = cam[vk] + w * c1;
    cam[k] = t[k] + (c1 + c2 * dt) * e;
    cam[vk] = (c2 - w * (c1 + c2 * dt)) * e;
  }
}
// The camera put exactly on t. A cut carries no velocity; an exact move (a
// follow at full mix) carries its own, so an ease taking over from it is
// continuous.
function put(cam, t, dt, cut) {
  const still = cut || !(dt > 0);
  cam.vx = still ? 0 : (t.cx - cam.cx) / dt;
  cam.vy = still ? 0 : (t.cy - cam.cy) / dt;
  cam.vz = still ? 0 : (t.z - cam.z) / dt;
  cam.cx = t.cx; cam.cy = t.cy; cam.z = t.z;
}
// Keeps the camera inside the world; an axis the clamp moves loses its
// velocity, so the ease does not keep pushing into the world's end. A camera
// that is not a number heals onto the framing in force.
function settle(cam, zLo, zHi) {
  if (!camOk(cam) || !finite(cam.vx) || !finite(cam.vy) || !finite(cam.vz)) {
    const f = cam.frame && camOk(cam.frame) ? cam.frame : { cx: WB_FX + WB_FW / 2, cy: WB_H / 2, z: cam.zb };
    cam.cx = f.cx; cam.cy = f.cy; cam.z = f.z; cam.vx = cam.vy = cam.vz = 0;
  }
  const c = keep(cam, cam.vw, cam.vh, zLo, zHi);
  if (c.cx !== cam.cx) cam.vx = 0;
  if (c.cy !== cam.cy) cam.vy = 0;
  if (c.z !== cam.z) cam.vz = 0;
  cam.cx = c.cx; cam.cy = c.cy; cam.z = c.z;
  return cam;
}

// One frame of the camera. Precedence: a boss framing > your pinch or pan >
// the follow of your own shell > the framing. A pinch or pan cancels the
// follow of the shell in flight at once (that shot is never followed again);
// your next shot's follow takes the camera from the hold, and its own return
// brings you back to the framing in 0.9 s.
//   target     the framing for this frame (framing()); it is taken only when
//              your tank's x moved by more than 1 unit (target.tankX against
//              the framing in force; without a tankX, when tankMoved), when
//              reframe names a change ('phase' | 'size' | 'form' | 'respawn'),
//              or after a resize. Under reduced motion a reframe is a cut,
//              while your own driving still eases (spec 6.12).
//   tankMoved  your tank drove this frame: it ends a held pinch or pan (so
//              does a framing retaken for a move of more than 1 unit).
//   follow     your own shell being watched {shot, box, done, end}, or null;
//              followStep the shared helper (CameraFollow.followStep). Its
//              target is drawn exactly when mix is 1 or cut is true and eased
//              toward otherwise, as app.js draws it.
//   boss       {target, trip} during the merge, the replay, the finale and
//              the escape: trip is bossTrip's (a pan eases there in trip.ms,
//              a fade or a cut puts the camera there at once and the cinema
//              crossfades the picture); when it goes back to null the camera
//              returns to the framing the same way (bossTrip's way back).
export function stepCamera(cam, input, dt) {
  const I = input || {}, h = finite(dt) && dt > 0 ? dt : 0, rd = !!I.reduced;
  cam.reduced = rd;
  const zb = cam.zb, wasZ = cam.z;

  // 1. The framing in force.
  const T = I.target;
  let drove = !!I.tankMoved;
  if (camOk(T)) {
    // The first framing (or the first after a step that had none) is a cut.
    const F = cam.frame, first = !F || F.auto, re = !!I.reframe;
    const moved = !first && (finite(T.tankX) && finite(F.tankX) ? Math.abs(T.tankX - F.tankX) > K.MOVE : !!I.tankMoved);
    if (moved && !re) drove = true;
    if (first || cam.stale || re || moved) {
      if (first || cam.stale || (rd && re)) cam.cut = true;
      const c = keep(T, cam.vw, cam.vh, Z_FIGHT_MIN * zb, K.PINCH_MAX * zb);
      cam.frame = { cx: c.cx, cy: c.cy, z: c.z, tankX: finite(T.tankX) ? T.tankX : NaN };
      cam.stale = false;
    }
  }
  if (!cam.frame) {
    const c = keep({ cx: WB_FX + WB_FW / 2, cy: WB_H / 2, z: zb }, cam.vw, cam.vh, zb, zb);
    cam.frame = { cx: c.cx, cy: c.cy, z: c.z, tankX: NaN, auto: true };
    cam.cut = true;
  }
  const F = cam.frame;
  // The fight's zoom never drops below the framing's, nor below where the
  // camera already was (a return from a boss framing eases back up).
  const fightLo = Math.max(Math.min(Z_MIN, Z_FIGHT_MIN) * zb, Math.min(F.z, wasZ));
  const fightHi = K.PINCH_MAX * zb;

  // 2. Your driving ends a held pinch or pan: the drive the caller reports,
  // or your tank's x moving more than 1 unit with no reframe to explain it.
  if (drove && cam.hold) release(cam, 'drive');

  // 3. The boss framings come first.
  const B = I.boss;
  if (B && camOk(B.target)) {
    const t = keep(B.target, cam.vw, cam.vh, Z_MIN * zb, Infinity);
    if (!cam.boss) { cam.boss = { trip: null }; cam.hold = null; cam.follow = null; cam.followTo = null; }
    // The trip the caller gives (a new one for the next framing is taken at
    // once); without one, bossTrip's from where the camera starts.
    const given = B.trip && (B.trip.kind === 'pan' || B.trip.kind === 'fade' || B.trip.kind === 'cut') ? B.trip : null;
    if (given || !cam.boss.trip) {
      const tr = given || bossTrip(cam, t, rd);
      cam.boss.trip = { kind: rd ? 'cut' : tr.kind, ms: rd ? 0 : tr.ms };
    }
    const tr = cam.boss.trip;
    if (tr.kind === 'pan' && tr.ms > 0) ease(cam, t, h, tr.ms / 1000);
    else put(cam, t, h, true);
    cam.cut = false;
    return settle(cam, Z_MIN * zb, Infinity);
  }
  if (cam.boss) {
    // Back to your framing the way the camera came: a pan within one view
    // width eases back in 0.9 s; from farther (the cinema crossfades) and
    // under reduced motion it cuts.
    const back = bossTrip(cam, F, rd, true);
    cam.boss = null;
    if (back.kind === 'pan') cam.tau = K.BACK_S; else cam.cut = true;
  }

  // 4. Your own shells (spec 6.6).
  const f = I.follow || null, shot = f && f.shot != null ? f.shot : null;
  cam.shot = shot;
  if (cam.cancelled != null && shot !== cam.cancelled) cam.cancelled = null;
  if (cam.hold) {
    // The hold lasts until your next shot's follow ends: a shot other than
    // the one your pinch or pan took the camera back from.
    if (cam.hold.next == null) { if (shot != null && shot !== cam.hold.shot) cam.hold.next = shot; }
    else if (shot !== cam.hold.next || f.done) release(cam, 'follow-end');
  }
  let FT = null;
  if (typeof I.followStep === 'function' && (f || cam.follow)) {
    if (shot != null && shot === cam.cancelled) {
      cam.follow = null;
    } else {
      const r = I.followStep(cam.follow, {
        shot, box: f ? f.box : null, done: f ? !!f.done : false, end: f ? f.end : null,
        cam: { x: cam.cx, y: cam.cy, z: cam.z }, base: { x: F.cx, y: F.cy, z: F.z },
        view: { w: cam.vw, h: cam.vh }, bounds: BOUNDS, dt: h, reduced: rd,
      }) || {};
      cam.follow = r.next || null;
      const g = r.target;
      FT = g && finite(g.x) && finite(g.y) && finite(g.z) && g.z > 0 && finite(g.mix) ? g : null;
    }
  }
  cam.followTo = FT;
  if (FT) {
    if (cam.hold) { cam.hold = null; cam.tau = K.BACK_S; }
    const u = clamp(FT.mix, 0, 1);
    const t = { cx: lerp(F.cx, FT.x, u), cy: lerp(F.cy, FT.y, u), z: lerp(F.z, FT.z, u) };
    if (u === 1 || FT.cut) put(cam, t, h, !!FT.cut);
    else ease(cam, t, h, K.EASE_S);
    cam.cut = false;
    return settle(cam, fightLo, fightHi);
  }

  // 5. Your pinch or pan holds the view where you left it.
  if (cam.hold) {
    cam.vx = cam.vy = cam.vz = 0;
    cam.cut = false;
    return settle(cam, fightLo, fightHi);
  }

  // 6. The framing.
  if (cam.cut) put(cam, F, h, true);
  else ease(cam, F, h, cam.tau);
  cam.cut = false;
  if (cam.tau !== K.EASE_S && Math.abs(cam.cx - F.cx) < K.SETTLED && Math.abs(cam.cy - F.cy) < K.SETTLED && Math.abs(cam.z - F.z) < 1e-6 * zb) cam.tau = K.EASE_S;
  return settle(cam, fightLo, fightHi);
}

// ---- Your pinch and pan (spec 6.3) -------------------------------------------------
// Both hand the camera to you at once: the view stays where you leave it,
// the follow of the shell in flight is cancelled for the rest of that shot.
// Neither does anything during a boss framing (firing is paused or over).
function takeBack(cam, c) {
  cam.cx = c.cx; cam.cy = c.cy; cam.z = c.z;
  cam.vx = cam.vy = cam.vz = 0;
  // Every pinch or pan starts the hold afresh: the shot in flight now is the
  // one taken back, and the next one is the shot after it.
  cam.hold = { shot: cam.shot, next: null };
  if (cam.shot != null) cam.cancelled = cam.shot;
  cam.follow = null; cam.followTo = null; cam.cut = false;
}
// Two fingers zoom by scale, kept between the fight's z_base (the framing's
// zoom) and 2.2 times it; a zoomed-in camera centres on your tank (tankX,
// tankY: the point to centre on), in proportion up to 1.5 x z_base and fully
// from there on, as the approved preview does.
export function pinch(cam, scale, tankX, tankY) {
  if (cam.boss || !(finite(scale) && scale > 0)) return cam;
  const lo = cam.frame ? cam.frame.z : cam.zb, hi = K.PINCH_MAX * lo;
  const z = clamp(cam.z * scale, lo, hi);
  const w = clamp((z - lo) / (K.CENTRE * lo), 0, 1);
  const cx = finite(tankX) ? lerp(cam.cx, tankX, w) : cam.cx;
  const cy = finite(tankY) ? lerp(cam.cy, tankY, w) : cam.cy;
  takeBack(cam, keep({ cx, cy, z }, cam.vw, cam.vh, lo, hi));
  return cam;
}
// Two fingers pan the view along the arena by dxPx css px (positive moves
// the view to the right: the gesture passes minus the fingers' travel). A pan
// stops at the world's ends.
export function pan(cam, dxPx) {
  if (cam.boss || !finite(dxPx)) return cam;
  takeBack(cam, keep({ cx: cam.cx + dxPx / cam.z, cy: cam.cy, z: cam.z }, cam.vw, cam.vh, cam.z, cam.z));
  return cam;
}
// Lets go of your pinch or pan: 'drive' (your tank drove) or 'follow-end'
// (your next shot's follow ended). The camera eases back to the framing in
// 0.9 s; under reduced motion the end of a follow cuts back, as the follow's
// own return does, while your own driving still eases.
export function release(cam, why) {
  if ((why !== 'drive' && why !== 'follow-end') || !cam.hold) return false;
  cam.hold = null;
  if (why === 'follow-end' && cam.reduced) cam.cut = true;
  else cam.tau = K.BACK_S;
  return true;
}

// ---- The trips to the boss and back (spec 6.3) ----------------------------------------
// Within one view width the camera pans (0.8 s there, 0.9 s back); from
// farther it crossfades in 0.3 s, because a whip pan across the whole arena
// would be neither comfortable nor painted in time (6.13). Reduced motion
// cuts.
export function bossTrip(cam, target, reduced, back) {
  if (reduced) return { kind: 'cut', ms: 0 };
  if (Math.abs(target.cx - cam.cx) <= cam.vw / cam.z) return { kind: 'pan', ms: back ? K.BACK_MS : K.PAN_MS };
  return { kind: 'fade', ms: K.FADE_MS };
}

// ---- The boss framings (spec 6.3) ------------------------------------------------------
// The approved preview's own rule (its WB_CAMERA.bossFraming, Plan P's P10),
// ported unchanged: the same arguments, the same answers, so the merge, the
// final-blow replay, the finale and the escape frame the boss exactly as the
// owner approved them (task C8 holds the two equal). In the approved frame's
// fractions: anchor {x01, y01} the boss's ground point, bounds {top, l, r} its
// extent in tank units U above and either side of it, fw x fh the fitted
// frame and vw x vh the view (px), zBase the zoom the frame is drawn at
// (1 for the approved framing), bottom the lowest ground that matters (0.80 of
// the frame). The fit spans from the top of the boss to that ground, grown by
// 4% of its height each side: while that lies inside the frame the approved
// framing stands (zBase, y 0.5); otherwise the camera centres on it and eases
// out only as far as it needs. The width is checked the same way against the
// view's width. Never below zMin (Z_MIN unless given): a boss too big for it
// is reported (fits false) rather than cropped silently.
export function bossFraming(o) {
  const zMin = o.zMin != null && isFinite(o.zMin) ? +o.zMin : Z_MIN, bottom = o.bottom == null ? 0.80 : o.bottom;
  const A = o.anchor, B = o.bounds, uy = o.U / o.fh, ux = o.U / o.fw;
  const top01 = A.y01 - B.top * uy, pad = 0.04 * (bottom - top01), y0 = top01 - pad, y1 = bottom + pad;
  let z = o.zBase, y = 0.5;
  if (!(y0 >= 0 && y1 <= 1)) { z = Math.min(o.zBase, (o.vh / o.fh) / (y1 - y0)); y = (y0 + y1) / 2; }
  z = Math.min(z, (o.vw / o.fw) / ((B.l + B.r) * ux * 1.08));
  const fits = z >= zMin;
  return { x: A.x01 + (B.r - B.l) / 2 * ux, y, z: fits ? z : zMin, fits };
}

// ---- Screen and art ------------------------------------------------------------------
// app.js's convention: sx = (x - cx) z + w / 2, sy = (y - cy) z + h / 2.
export function toScreen(cam, view, x, y) {
  const w = view ? view.w : cam.vw, hh = view ? view.h : cam.vh;
  return { x: (x - cam.cx) * cam.z + w / 2, y: (y - cam.cy) * cam.z + hh / 2 };
}
export function toWorld(cam, view, sx, sy) {
  const w = view ? view.w : cam.vw, hh = view ? view.h : cam.vh;
  return { x: (sx - w / 2) / cam.z + cam.cx, y: (sy - hh / 2) / cam.z + cam.cy };
}
// The arena's o.cam: the view's centre in frame fractions and the zoom
// relative to z_base. The camera is already kept the way the arenas' clamp
// keeps it, so the arena draws the same stretch the tanks are drawn in.
export function artCam(cam, viewW, viewH) {
  return { x: (cam.cx - WB_FX) / WB_FW, y: cam.cy / WB_H, z: cam.z / zBase(size(viewW), size(viewH)) };
}
