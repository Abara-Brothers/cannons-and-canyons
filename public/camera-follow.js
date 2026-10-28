// The shot-follow camera (spec 2.16, 6.6, 6.12; Plan K; the owner's answer 50).
//
// The owner's rule, in every mode: when a shot flies off the screen, the
// camera zooms out; if the shot leaves that zoomed-out view too, the camera
// follows it (the shot has priority, and there is no ceiling: it follows the
// shell to its apex however high it goes); when the shot ends, the camera
// holds on the impact and then flies back to your tank. The normal modes
// watch every shot, anyone's; the World Boss watches only your own.
//
// This file is the one place that rule lives. app.js's cameraTarget() blends
// its answer in, the way the killcam blends, and the World Boss fight camera
// calls the same function, so the two can never drift apart. That is also why
// it is pure: followStep(prev, input) reads only its arguments, never changes
// them, and returns a new state and a target. It reads no window, document,
// clock or random number, so the suite (test/camera_follow.mjs) runs it in an
// empty vm context, and it puts nothing on the global object but
// CameraFollow. It only reads where the projectiles are: shell physics and
// playback never see it.
//
//   followStep(prev, input) -> {next, target}
//       prev: the state the last call returned (null when idle);
//       input: {shot, box, done, end, cam, base, view, bounds, dt, reduced};
//       target: {x, y, z, mix, cut} or null. The caller's final camera is
//       lerp(normal, target, mix) per field, drawn EXACTLY when mix is 1 or
//       cut is true and eased toward otherwise.
//   followCancel(shot)   the state that keeps the follow off for that shot
//       (a pinch or a pan hands the camera back to the player at once);
//   smoothDamp(cur, target, vel, smoothTime, dt) -> {x, v}
//       a critically damped step that never overshoots;
//   boxOutside(box, cam, view, margin)   is any part of the box outside the
//       view inset by `margin` of its width and height.
//
// Units: cam {x, y, z} is the world point at the view's centre and z is css
// px per world unit; box {x0, y0, x1, y1, vx, vy} is the world box round the
// watched shot's live projectiles (every fragment of a split) and their mean
// velocity in world units per real second; view {w, h} is css px; bounds
// {x0, x1, y0, y1, padPx} lets the view show x0 - padPx / z to x1 + padPx / z
// and down to y1, and y0 limits only the zoomed-out view.
globalThis.CameraFollow = (() => {
  'use strict';

  // MARGIN: the shot "leaves the visible frame" when its box crosses the view
  // inset by 6%. OUT_S: the zoom-out eases over 0.45 s. TRACK_S: the follow is
  // a critically damped spring with a 0.25 s smooth time, and LEAD_S aims it
  // 0.25 s ahead of the box, because a 0.25 s spring alone trails a
  // full-power shell by about 4,900 world units, more than half a dock-open
  // view. EDGE: while following, the box centre is never let closer than 10%
  // to the view's edge, and under reduced motion a new still view is cut to
  // when the shell comes that close. HOLD_S: the hold on the impact. BACK_S:
  // the ease back to your tank.
  const FOLLOW = Object.freeze({ MARGIN: 0.06, OUT_S: 0.45, TRACK_S: 0.25, LEAD_S: 0.25, EDGE: 0.1, HOLD_S: 0.5, BACK_S: 0.9 });

  const NONE = () => ({ next: null, target: null });
  // A zero or negative zoom is refused with the non-finite ones: every view
  // size below divides by it.
  const camOk = (c) => !!c && Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.z) && c.z > 0;
  const noShot = (shot) => shot === null || shot === undefined;
  // Written as a weighted sum so u = 0 gives a and u = 1 gives b exactly: the
  // trigger frame must not move the camera, and a finished ease must land on
  // the zoomed-out view itself.
  const lerp = (a, b, u) => a * (1 - u) + b * u;
  const lerpCam = (a, b, u) => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z: lerp(a.z, b.z, u) });
  const easeOutCubic = (u) => 1 - (1 - u) * (1 - u) * (1 - u);
  const easeInOutCubic = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  const centre = (box) => ({ x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 });

  function boxOutside(box, cam, view, m) {
    const hx = (0.5 - m) * view.w / cam.z, hy = (0.5 - m) * view.h / cam.z;
    return box.x0 < cam.x - hx || box.x1 > cam.x + hx || box.y0 < cam.y - hy || box.y1 > cam.y + hy;
  }
  const pointOutside = (p, cam, view, m) => boxOutside({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, cam, view, m);

  // Critically damped, so the camera settles on a still shell without
  // swinging past it; the last line stops it ever overshooting the target.
  function smoothDamp(cur, target, vel, T, dt) {
    const w = 2 / T, k = w * dt, e = 1 / (1 + k + 0.48 * k * k + 0.235 * k * k * k);
    const c = cur - target, tmp = (vel + w * c) * dt;
    let v = (vel - w * tmp) * e, x = target + (c + tmp) * e;
    if ((target - cur > 0) === (x > target)) { x = target; v = 0; }
    return { x, v };
  }

  // The clamps every followed view keeps. The horizontal world clamp is never
  // lifted (a view wider than the world is centred on it), and the camera
  // never looks below the ground. The top is left open on purpose: the owner
  // wants the shell followed to its apex however high it goes.
  function clampOpen(c, view, b) {
    const hw = view.w / (2 * c.z), hh = view.h / (2 * c.z), pad = (b.padPx || 0) / c.z;
    const x = (b.x1 - b.x0) + 2 * pad <= 2 * hw ? (b.x0 + b.x1) / 2 : Math.min(b.x1 + pad - hw, Math.max(b.x0 - pad + hw, c.x));
    return { x, y: Math.min(c.y, b.y1 - hh), z: c.z };
  }
  // The zoomed-out view is a view of the battle, not of the shell, so it also
  // keeps today's normal vertical rule: inside the world's top edge, or on
  // the ground when the view is taller than the world.
  function clampOut(c, view, b) {
    const o = clampOpen(c, view, b), hh = view.h / (2 * c.z);
    const y = 2 * hh >= b.y1 - b.y0 ? b.y1 - hh : Math.min(b.y1 - hh, Math.max(b.y0 + hh, o.y));
    return { x: o.x, y, z: o.z };
  }
  // Clamps a step's camera; an axis a clamp moves loses its velocity, so the
  // spring does not keep pushing into the world's edge.
  function clampStep(c, v, view, b) {
    const o = clampOpen(c, view, b);
    return { cam: o, v: { x: o.x === c.x ? v.x : 0, y: o.y === c.y ? v.y : 0 } };
  }

  // A shot that leaves the view starts a follow; the zoomed-out view is the
  // smaller of the current zoom and the base view's (a player already zoomed
  // out further is never zoomed in), centred on the base view.
  function start(input) {
    const { shot, box, cam, base, view, bounds } = input;
    if (noShot(shot) || !box || !boxOutside(box, cam, view, FOLLOW.MARGIN)) return null;
    const from = { x: cam.x, y: cam.y, z: cam.z };
    return {
      phase: 'out', shot, t: 0, zt: 0, from,
      view: clampOut({ x: base.x, y: base.y, z: Math.min(cam.z, base.z) }, view, bounds),
      cam: { x: from.x, y: from.y, z: from.z }, v: { x: 0, y: 0 }, end: null, followed: false, stepped: false,
    };
  }

  function followStep(prev, input) {
    const { shot, box, done, end, cam, base, view, bounds, dt, reduced } = input;
    if (!camOk(cam) || !camOk(base) || !Number.isFinite(dt) || !view || !(view.w >= 1) || !(view.h >= 1)) return NONE();
    const F = FOLLOW;

    // 1. The clock, then at most one transition. A phase entered in this
    // call starts at t = 0 and makes its step in this same call.
    let s;
    if (!prev) {
      s = start(input);
      if (!s) return NONE();
    } else if (prev.phase === 'off') {
      // Cancelled by the player for this shot: stays off until another shot.
      if (shot === prev.shot) return { next: { phase: 'off', shot: prev.shot }, target: null };
      s = start(input);
      if (!s) return NONE();
    } else {
      s = { ...prev, t: prev.t + dt, zt: prev.zt + dt };
      if (!noShot(shot) && shot !== prev.shot) {
        s = start(input);
        if (!s) return NONE();
      } else if (s.phase === 'out' || s.phase === 'follow') {
        if (noShot(shot)) s = { ...s, phase: 'back', t: 0 };
        else if (done) s = { ...s, phase: 'hold', t: 0, end: end ? { x: end.x, y: end.y } : null, followed: s.phase === 'follow' };
        else if (s.phase === 'out' && box && boxOutside(box, s.view, view, F.MARGIN)) s = { ...s, phase: 'follow', t: 0 };
      } else if (s.phase === 'hold') {
        if (s.t >= F.HOLD_S) s = { ...s, phase: 'back', t: 0 };
      } else if (s.phase === 'back') {
        if (s.t >= F.BACK_S || (reduced && s.stepped)) return NONE();
      }
    }

    // 2. The step of the current phase.
    const was = s.cam;
    let c = { x: was.x, y: was.y, z: was.z }, v = { x: s.v.x, y: s.v.y };
    let mix = 1, cut = false, stepped = s.stepped;
    // The zoom eases to the zoomed-out view's from the moment the follow
    // starts, whatever phase it is in by then; reduced motion cuts to it.
    const zOut = reduced ? s.view.z : lerp(s.from.z, s.view.z, easeOutCubic(Math.min(1, s.zt / F.OUT_S)));
    if (s.phase === 'out' || (s.phase === 'hold' && !s.followed)) {
      c = reduced ? { x: s.view.x, y: s.view.y, z: s.view.z } : lerpCam(s.from, s.view, easeOutCubic(Math.min(1, s.zt / F.OUT_S)));
      if (s.phase === 'hold') ({ cam: c, v } = clampStep(c, v, view, bounds));
    } else if (s.phase === 'follow') {
      c.z = zOut;
      if (box) {
        const m = centre(box);
        const aim = { x: m.x + (box.vx || 0) * F.LEAD_S, y: m.y + (box.vy || 0) * F.LEAD_S };
        if (reduced) {
          // No continuous panning: a cut to a new still view each time the
          // shell comes within 10% of the view's edge.
          if (boxOutside(box, c, view, F.EDGE)) { c.x = aim.x; c.y = aim.y; }
        } else {
          const sx = smoothDamp(c.x, aim.x, v.x, F.TRACK_S, dt), sy = smoothDamp(c.y, aim.y, v.y, F.TRACK_S, dt);
          c.x = sx.x; c.y = sy.x; v = { x: sx.v, y: sy.v };
        }
        // The guard: however the spring lags, the box centre never gets
        // closer than 10% to the view's edge, so the shot stays on screen.
        const gx = (0.5 - F.EDGE) * view.w / c.z, gy = (0.5 - F.EDGE) * view.h / c.z;
        c.x = Math.min(m.x + gx, Math.max(m.x - gx, c.x));
        c.y = Math.min(m.y + gy, Math.max(m.y - gy, c.y));
      } else {
        // No live projectile this frame (a split between parts, or the next
        // fragment still on its delay): the camera waits where it is.
        v = { x: 0, y: 0 };
      }
      ({ cam: c, v } = clampStep(c, v, view, bounds));
    } else if (s.phase === 'hold') {
      // The hold on the impact after a follow: the camera settles on the
      // point the shot ended, with no lead (nothing is moving any more).
      c.z = zOut;
      if (s.end) {
        if (reduced) {
          if (pointOutside(s.end, c, view, F.EDGE)) { c.x = s.end.x; c.y = s.end.y; }
        } else {
          const sx = smoothDamp(c.x, s.end.x, v.x, F.TRACK_S, dt), sy = smoothDamp(c.y, s.end.y, v.y, F.TRACK_S, dt);
          c.x = sx.x; c.y = sy.x; v = { x: sx.v, y: sy.v };
        }
      } else {
        v = { x: 0, y: 0 };
      }
      ({ cam: c, v } = clampStep(c, v, view, bounds));
    } else {
      // Back to your tank: the follow's camera stays where it is and its
      // weight eases out, so the caller's normal target (your tank at your
      // zoom) takes over smoothly; reduced motion cuts straight back.
      if (reduced) { mix = 0; cut = true; stepped = true; }
      else mix = 1 - easeInOutCubic(Math.min(1, s.t / F.BACK_S));
    }
    // Under reduced motion every change of view is a cut, which the caller
    // draws at once instead of easing toward it.
    if (reduced && s.phase !== 'back') cut = c.x !== was.x || c.y !== was.y || c.z !== was.z;

    return { next: { ...s, cam: c, v, stepped }, target: { x: c.x, y: c.y, z: c.z, mix, cut } };
  }

  // A pinch or a pan hands the camera back to the player at once and keeps
  // the follow off for the rest of that shot.
  const followCancel = (shot) => (noShot(shot) ? null : { phase: 'off', shot });

  return Object.freeze({ FOLLOW, followStep, followCancel, smoothDamp, boxOutside });
})();
