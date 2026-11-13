// Cannons & Canyons -- WORLD BOSS preview module: L2 CRYSTAL SCORPION (mega form TWINSTING).
//
// PREVIEW ART ONLY, for the owner to approve before anything is built into the game. It
// replaces the earlier Level 2 boss (its module is retired, not deleted). A classic script:
// it registers window.WB_BOSSES.scorpion and uses shared/tank.js (WB_drawTank) for the
// player tanks and shared/wb-kit.js (WB_KIT) for the HUD when they are loaded first.
//
// 3D, NOT CARDBOARD (owner rule 2026-10-15). The scorpion is a real 3D rig: every part is a
// small convex mesh (extruded, bevelled crystal plates; lofted chassis segments; tapered leg
// and tail bones) with a pivot and a depth. Each frame the rig is posed in 3D (yaw, pitch,
// roll of the body; 2-bone IK legs and claws; a jointed tail), projected through ONE camera
// (elevated 9.7 degrees, gentle perspective) and painted far-to-near, so near and far legs,
// claws and tails swap draw order on their own as it turns, ellipses foreshorten with angle,
// and flat-shaded facets are lit by a key light, a rim light and a moving specular glint
// (posterized into the game's 3-4 tone bands). Nothing ever flips or squashes through zero:
// face -1..1 maps to a real yaw through the 3/4 views. Contact shadows are drawn on the
// surface it stands on (floor, wall or roof) and stretch with height.
//
// NAMES (REVISION 2, 2026-10-16): the boss is the CRYSTAL SCORPION, its minions are SCORPLINGS,
// its mega form is TWINSTING (the scorpion suited up with a second tail and two claw cannons),
// whose new weapons are TWIN STINGER BEAMS and the CLAW MORTAR. Shard Volley, Stinger Laser and
// Ceiling Drop keep their names.
//
// SCALE (REVISION 2, 2026-10-16): a player tank is u = min(0.08 h, 0.0368 w) px tall in the fight
// views (20% smaller than before; 32 px at 874x402) and the boss ladder is S 4.0u, M 4.6u, L 5.2u,
// MEGA 8.0u. The rig is modelled 2.6 units tall at size S, so ONE camera unit (a "boss unit") is
// BK = 4.0 / 2.6 tank heights: W.ub = W.u * BK px. Everything that belongs to the boss (the rig,
// its shadows, smoke and fire, its ordnance and beams, its rings and landing dust, the fusion's
// parts and lock effects, the red circles of its Ceiling Drop and Claw Mortar) lives in boss
// units and keeps its approved proportions to it; tanks, tank shells, crates, the red strips and
// lines, ground blasts and damage pops stay tank-sized (W.u). The Scorplings keep their previous
// on-screen size (1.37 tank heights tall, was 1.09) so they stay small next to the bigger boss.
// The mega view and the fusion ease their camera out (a smaller u) so the mega form is never
// cropped, never below 0.81 of the fight u (26 px tanks at 874x402); the turn and damage
// close-ups keep their framing. Phase 2 and 3 stop on the roof a little further from the HUD
// corners, and the Ceiling Drop grips the crown a little lower and half-rolls a little lower, so
// the bigger boss stays inside the frame.
//
// API (same contract as the other four bosses)
//   s = { t        seconds (animation clock; idle motion, gait phase)
//         x        screen x of the ground point under the boss's centre
//         groundY  screen y of the ground there
//         u        ONE player tank's on-screen height in px (WB_TANK_INFO.heightPerR * r)
//         face     -1 | 1, or anything between: it is a real yaw (0 = facing the camera)
//         size     'S' | 'M' | 'L'  (4.0 / 4.6 / 5.2 tank heights tall)
//         phase    1 | 2 | 3   (eye colour: cyan, amber, red)
//         act      'idle' | 'move' | 'attack' | 'fly' | 'special'
//         hp       0..1   DAMAGE LOOKS: 100-66 light scuffs; 66-33 a cracked plate, a missing
//                         back plate with sparking wires and thin smoke, dents; 33-10 the cracked
//                         middle plate torn loose and swinging from a hinge, a snapped claw finger,
//                         a broken leg, a snapped tail spike, exposed glowing internals, more
//                         smoke and small fires; under 10% critical: the loose plate gone, eyes
//                         and core flicker, red emergency glow, more fire
//         reduced  bool   (calmer motion, no flicker)
//       optional extras the demo scenes use (all safe to leave out):
//         yaw      radians, overrides face (0 = facing right, PI/2 = facing the camera)
//         rear 0..1 (front lifts, claws spread)  crouch 0..1  spread 0..1  thrust 0..1
//         open 0..1 (claw fingers)  atk 0..1 (Shard Volley tail cycle)  plateOpen 0..1
//         aim [x,y,z] world point the stinger points at, aimK 0..1
//         cam, rootAt(t) -> {o, F, U}: world-space mode used by the scenes (walls, roof)
//         scale (extra size), haze 0..1 (background depth tint), alpha }
//   draw(ctx, s) -> info { core:{x,y,r}, sting:{x,y}, head:{x,y}, top, ... }
//   drawMinion(ctx, s)   a SCORPLING drone (s as above, plus pop 0..1)
//   drawMega(ctx, s)     TWINSTING, the mega form, 2x size S (8.0 tank heights)
//   coreAt(s), heightPx(s), fusion(ctx, w, h, t, o)  (t 0..6 s, a pure function of time)
//   scene(ctx, w, h, t, view, o)  view: 'p1' 'p2' 'p3' 'minion' 'mega' 'sizes' 'turn'
//                                       'damage' 'fusion'
//     o = { backdrop(ctx, w, h, t, info), ground(x01) -> y01, front(ctx, w, h, t, info),
//           reduced, labels (default true), hud (default true),
//           arenaCam: bool  the fusion's dolly and orbit run through the ARENA's own camera: the
//                           backdrop forwards info.cam to WB_ARENAS.geode.draw(..., { cam: info.cam }),
//                           so every background plane parallaxes by its depth (the convention all
//                           five bosses share); the boss's 3D camera follows the arena's play plane.
//                           Without it the backdrop dollies as one picture. }
//   (Plan P task P9) fusion's o.game === true is the game's fusion: no demo tanks or shells, no
//     text, letterbox bars or name card (the killcam vignette stays), the arena always through its
//     own camera (as arenaCam), and o.drawPlay(ctx, cam, info) called once a frame where the demo
//     tanks were drawn: ctx under the play-plane transform (the backdrop's base, then
//     WB_ARENA_CAM.xf(cam, w, h, 1)), cam = { x, y, z } the camera the backdrop was handed, info =
//     { w, h: the frame the backdrop was handed, r: the radius the approved fusion draws its demo
//     tanks with before its 3D projection }. Without o.game nothing changes.
//   fusionLetterbox(t): the approved letterbox bars' height at fusion time t as a fraction of 0.1 h
//     (0 when no bars show; 1 at full, the bars being clamp(0.1 h, 18, 64) px), for the game's bars.
// Every motion is a pure function of time (no state, no Math.random): any frame can be
// rendered on demand and the fusion is identical for every player at the same t. Glows blend
// with 'screen' (never 'lighter') so stacked light can never clip to pure white.
(function () {
  'use strict';

  // ======================================================================================
  // UTILITIES
  // ======================================================================================
  const TAU = Math.PI * 2;
  const FONT = "Rajdhani, Barlow, system-ui, -apple-system, 'Segoe UI', sans-serif";
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const c01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, k) => a + (b - a) * k;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eOut = (k) => 1 - Math.pow(1 - c01(k), 3);
  const eIn = (k) => { k = c01(k); return k * k * k; };
  const eIO = (k) => { k = c01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const eBack = (k) => { k = c01(k); const c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); };
  const frac = (v) => v - Math.floor(v);
  const hash = (a, b, c) => frac(Math.sin(a * 127.1 + (b || 0) * 311.7 + (c || 0) * 74.7) * 43758.5453);
  const kIn = (t, a, b) => c01((t - a) / (b - a));
  const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a)));
  const wrap = (t, P) => ((t % P) + P) % P;
  const age = (lt, t0, P) => wrap(lt - t0, P);
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);
  // REVISION 2 scale: tank heights per boss unit (the rig is 2.6 units tall at S, shown 4.0u tall)
  const BK = 4.0 / 2.6;
  const uStd = (w, h) => Math.min(h * 0.08, w * 0.0368);      // a player tank's height on the fight screen
  const uMin = (w, h) => 0.81 * uStd(w, h);                    // the furthest a view eases out (26 px at 874x402)
  // the Scorplings keep their earlier on-screen size: 0.42 of the old boss, i.e. 1.25 old-u / BK
  const MINI_SCALE = (0.42 * 1.25) / BK;
  const DEG = Math.PI / 180;

  const rgbS = (c, a) => (a == null || a >= 1
    ? 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')'
    : 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + c01(a).toFixed(3) + ')');
  const mixC = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

  function poly(ctx, pts, fill) {
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  }
  // a radial glow inside a rect ('screen' blending is set by the caller)
  function glow(ctx, x, y, r, c, a) {
    if (!(a > 0.004) || !(r > 0.5) || !isFinite(x + y)) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgbS(c, a)); g.addColorStop(0.42, rgbS(c, a * 0.42)); g.addColorStop(1, rgbS(c, 0));
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  function star4(ctx, x, y, L, wd, col) {
    poly(ctx, [x, y - L, x + wd, y - wd, x + L, y, x + wd, y + wd, x, y + L, x - wd, y + wd, x - L, y, x - wd, y - wd], col);
  }
  // lumpy puff (never a clean disc)
  function puff(ctx, cx, cy, rad, seed, col, a) {
    if (a <= 0.01 || rad <= 0.4) return;
    const N = 8, rAt = (th) => rad * (0.8 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const th = (k / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (!k) { ctx.moveTo(x, y); continue; }
      const tm = ((k - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath(); ctx.fillStyle = rgbS(col, a); ctx.fill();
  }
  function label(ctx, txt, x, y, px, fill, align, a, wt) {
    if (a != null && a <= 0.01) return;
    ctx.save();
    if (a != null) ctx.globalAlpha = c01(a);
    ctx.font = (wt || 700) + ' ' + Math.round(Math.max(12, px)) + 'px ' + FONT;
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, px * 0.2); ctx.strokeStyle = 'rgba(8,6,18,0.88)'; ctx.strokeText(txt, x, y);
    ctx.fillStyle = fill; ctx.fillText(txt, x, y);
    ctx.restore();
  }

  // ======================================================================================
  // 3D MATH  (world: x right, y up, z toward the viewer; units = boss units, BK tank heights each)
  // ======================================================================================
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vmad = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const vlerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  function vortho(v, n) {
    let r = vsub(v, vmul(n, vdot(v, n)));
    if (vlen(r) < 1e-4) r = vsub([0, 0, 1], vmul(n, n[2]));
    if (vlen(r) < 1e-4) r = vsub([1, 0, 0], vmul(n, n[0]));
    return vnorm(r);
  }
  // quaternions [x, y, z, w]
  function qAxis(ax, an) { const n = vnorm(ax), s = Math.sin(an / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(an / 2)]; }
  function qMul(a, b) {
    return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  }
  function qRot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
  }
  function qSlerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
    let bb = b;
    if (d < 0) { d = -d; bb = [-b[0], -b[1], -b[2], -b[3]]; }
    if (d > 0.9995) { const r = [lerp(a[0], bb[0], t), lerp(a[1], bb[1], t), lerp(a[2], bb[2], t), lerp(a[3], bb[3], t)]; const l = Math.hypot(r[0], r[1], r[2], r[3]); return r.map((v) => v / l); }
    const th = Math.acos(d), s = Math.sin(th), wa = Math.sin((1 - t) * th) / s, wb = Math.sin(t * th) / s;
    return [a[0] * wa + bb[0] * wb, a[1] * wa + bb[1] * wb, a[2] * wa + bb[2] * wb, a[3] * wa + bb[3] * wb];
  }
  // rotation from an orthonormal basis (columns a, b, c)
  function qBasis(a, b, c) {
    const m00 = a[0], m10 = a[1], m20 = a[2], m01 = b[0], m11 = b[1], m21 = b[2], m02 = c[0], m12 = c[1], m22 = c[2];
    const tr = m00 + m11 + m22;
    let q;
    if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; q = [(m21 - m12) / S, (m02 - m20) / S, (m10 - m01) / S, 0.25 * S]; }
    else if (m00 > m11 && m00 > m22) { const S = Math.sqrt(1 + m00 - m11 - m22) * 2; q = [0.25 * S, (m01 + m10) / S, (m02 + m20) / S, (m21 - m12) / S]; }
    else if (m11 > m22) { const S = Math.sqrt(1 + m11 - m00 - m22) * 2; q = [(m01 + m10) / S, 0.25 * S, (m12 + m21) / S, (m02 - m20) / S]; }
    else { const S = Math.sqrt(1 + m22 - m00 - m11) * 2; q = [(m02 + m20) / S, (m12 + m21) / S, 0.25 * S, (m10 - m01) / S]; }
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  }
  // frames: local (x, y, z) -> o + a x + b y + c z; a, b, c orthogonal with length m
  function fPt(F, x, y, z) {
    return [F.o[0] + F.a[0] * x + F.b[0] * y + F.c[0] * z, F.o[1] + F.a[1] * x + F.b[1] * y + F.c[1] * z, F.o[2] + F.a[2] * x + F.b[2] * y + F.c[2] * z];
  }
  function fVec(F, x, y, z) {
    return [F.a[0] * x + F.b[0] * y + F.c[0] * z, F.a[1] * x + F.b[1] * y + F.c[1] * z, F.a[2] * x + F.b[2] * y + F.c[2] * z];
  }
  function fMul(P, L) {
    const lm = L.m == null ? 1 : L.m;
    return { o: fPt(P, L.o[0], L.o[1], L.o[2]), a: fVec(P, L.a[0], L.a[1], L.a[2]), b: fVec(P, L.b[0], L.b[1], L.b[2]), c: fVec(P, L.c[0], L.c[1], L.c[2]), m: (P.m == null ? 1 : P.m) * lm };
  }
  // world point -> local coordinates of F
  function fInv(F, p) {
    const d = vsub(p, F.o), m2 = (F.m || 1) * (F.m || 1);
    return [vdot(d, F.a) / m2, vdot(d, F.b) / m2, vdot(d, F.c) / m2];
  }
  function fAxis(o, dir, up, m) {
    const a = vnorm(dir), b = vortho(up, a), c = vcross(a, b);
    return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m };
  }
  function fQ(o, q, m) {
    return { o, a: vmul(qRot(q, [1, 0, 0]), m), b: vmul(qRot(q, [0, 1, 0]), m), c: vmul(qRot(q, [0, 0, 1]), m), m };
  }
  // local helper frames (unit scale)
  const fT = (x, y, z) => ({ o: [x, y, z], a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1], m: 1 });
  function fRZ(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [c, s, 0], b: [-s, c, 0], c: [0, 0, 1], m: 1 }; }
  function fRX(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [1, 0, 0], b: [0, c, s], c: [0, -s, c], m: 1 }; }
  function fRY(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [c, 0, -s], b: [0, 1, 0], c: [s, 0, c], m: 1 }; }
  function frameFU(o, F, U, m) { const b = vnorm(U), a = vortho(F, b), c = vcross(a, b); return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m }; }

  // 2-bone IK in 3D: start S, target T, lengths, pole direction -> knee + reached end
  function ik3(S, T, L1, L2, pole) {
    let d = vsub(T, S), dist = vlen(d) || 1e-3;
    const dn = vmul(d, 1 / dist);
    dist = clamp(dist, Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3);
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const p = vortho(pole, dn);
    return { knee: vmad(vmad(S, dn, a), p, hh), end: vmad(S, dn, dist) };
  }

  // ======================================================================================
  // CAMERA  (one camera for the boss, its parts, flying fusion parts and the scene)
  // ======================================================================================
  const ELEV = 0.17, CAMD = 16;
  const LIGHT = vnorm([-0.42, 0.82, 0.42]);          // key: upper left, a little in front
  const RIM = vnorm([0.78, 0.22, -0.58]);            // rim: back right (crystal-wall bounce)
  const FILL = vnorm([0.15, -0.8, 0.58]);            // bounce from the glowing crystal floor, below-front
  function makeCam(ox, oy, k, o) {
    o = o || {};
    const e = o.e == null ? ELEV : o.e, yaw = o.yaw || 0;
    const cam = { ox, oy, k, e, ce: Math.cos(e), se: Math.sin(e), D: o.D || CAMD, yaw, cw: Math.cos(yaw), sw: Math.sin(yaw) };
    cam.V = [-cam.sw * cam.ce, cam.se, cam.cw * cam.ce];      // unit vector toward the camera (world)
    cam.P = vmul(cam.V, cam.D);                                 // camera position (world)
    cam.H = vnorm(vadd(LIGHT, cam.V));                          // half vector for speculars
    return cam;
  }
  // world -> screen; writes out[i], out[i+1]; returns view depth (bigger = nearer)
  function proj(cam, x, y, z, out, i) {
    const X = x * cam.cw + z * cam.sw, Z = -x * cam.sw + z * cam.cw;
    const vy = y * cam.ce - Z * cam.se, vz = y * cam.se + Z * cam.ce, f = cam.D / Math.max(0.6, cam.D - vz);
    out[i] = cam.ox + X * f * cam.k; out[i + 1] = cam.oy - vy * f * cam.k;
    return vz;
  }
  const TMP2 = [0, 0];
  function P2(cam, p) { const o = [0, 0]; proj(cam, p[0], p[1], p[2], o, 0); return o; }
  function vzOf(cam, p) { const Z = -p[0] * cam.sw + p[2] * cam.cw; return p[1] * cam.se + Z * cam.ce; }
  function fOf(cam, p) { return cam.D / Math.max(0.6, cam.D - vzOf(cam, p)); }
  // the world point at world-depth z that projects to screen (sx, sy)  (camera yaw 0)
  function unproject(cam, sx, sy, z) {
    let y = (cam.oy - sy) / cam.k, x = (sx - cam.ox) / cam.k;
    for (let i = 0; i < 8; i++) {
      const f = cam.D / (cam.D - (y * cam.se + z * cam.ce));
      y = ((cam.oy - sy) / (cam.k * f) + z * cam.se) / cam.ce; x = (sx - cam.ox) / (cam.k * f);
    }
    return [x, y, z];
  }

  // ======================================================================================
  // MATERIALS  (posterized bands: 0 dark, 1 mid, 2 light, 3 top, 4 specular glint,
  //             5/6 rim-lit dark/mid; each also pre-mixed toward the cave haze)
  // ======================================================================================
  const HAZE = [44, 26, 82], HAZE_K = [0, 0.14, 0.28, 0.42, 0.56];
  function makeMat(d) {
    const lv = [d.c[0], d.c[1], d.c[2], d.c[3], d.spec ? d.spec[0] : d.c[3], mixC(d.c[0], d.rim, 0.42), mixC(d.c[1], d.rim, 0.4)];
    return { rgb: lv, css: HAZE_K.map((hz) => lv.map((c) => rgbS(mixC(c, HAZE, hz)))), specT: d.spec ? d.spec[1] : 9, gem: !!d.gem, b0: d.b0 == null ? -0.12 : d.b0 };
  }
  const MATS = {
    hull: makeMat({ c: [[28, 32, 50], [50, 58, 86], [82, 94, 130], [122, 136, 178]], spec: [[184, 198, 236], 0.975], rim: [110, 222, 238] }),
    hullD: makeMat({ c: [[17, 19, 31], [33, 38, 57], [55, 63, 90], [84, 94, 128]], spec: [[130, 144, 180], 0.98], rim: [84, 176, 196] }),
    brass: makeMat({ c: [[58, 38, 14], [122, 82, 30], [190, 138, 56], [232, 192, 110]], spec: [[255, 230, 168], 0.95], rim: [255, 190, 120] }),
    cit: makeMat({ c: [[134, 64, 14], [208, 118, 26], [246, 170, 50], [255, 212, 106]], spec: [[255, 234, 178], 0.9], rim: [255, 196, 140], gem: true }),
    citD: makeMat({ c: [[94, 42, 12], [162, 82, 20], [216, 132, 36], [248, 182, 82]], spec: [[255, 220, 160], 0.93], rim: [230, 150, 110], gem: true }),
    inner: makeMat({ c: [[22, 14, 20], [52, 28, 26], [96, 46, 30], [150, 74, 36]], rim: [255, 120, 60] }),
    scorch: makeMat({ c: [[10, 8, 12], [22, 18, 22], [36, 30, 34], [56, 48, 50]], rim: [80, 70, 80] }),
  };
  // emissive palettes: [dim, bright] per band
  const EMIT = {
    core: { lo: [30, 120, 150], hi: [170, 252, 255] },
    hot: { lo: [120, 40, 20], hi: [255, 190, 90] },
    venom: { lo: [120, 20, 90], hi: [255, 150, 230] },
    red: { lo: [110, 16, 22], hi: [255, 120, 110] },
  };
  function shadeIdx(MT, nx, ny, nz, cam) {
    const lam = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2];
    let i = lam < MT.b0 ? 0 : lam < 0.3 ? 1 : lam < 0.7 ? 2 : 3;
    if (nx * cam.H[0] + ny * cam.H[1] + nz * cam.H[2] > MT.specT) i = 4;
    else if (i <= 1) {
      const fl = nx * FILL[0] + ny * FILL[1] + nz * FILL[2];
      if (fl > 0.82) i = 6; else if (fl > 0.6 || nx * RIM[0] + ny * RIM[1] + nz * RIM[2] > 0.42) i += 5;
    }
    return i;
  }

  // ======================================================================================
  // MESHES  (convex parts, so back-face culling alone draws each one correctly)
  // ======================================================================================
  function mNew() { return { v: [], f: [] }; }
  function mV(M, x, y, z) { M.v.push(x, y, z); return M.v.length / 3 - 1; }
  function mF(M, idx) { M.f.push({ i: idx }); }
  function mDone(M, paint) {
    const v = M.v, nv = v.length / 3;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < v.length; i += 3) { cx += v[i]; cy += v[i + 1]; cz += v[i + 2]; }
    cx /= nv; cy /= nv; cz /= nv;
    let rad = 0;
    for (let i = 0; i < v.length; i += 3) rad = Math.max(rad, Math.hypot(v[i] - cx, v[i + 1] - cy, v[i + 2] - cz));
    const out = [];
    for (const f of M.f) {
      const ii = f.i;
      let nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0;
      for (let k = 0; k < ii.length; k++) {
        const a = ii[k] * 3, b = ii[(k + 1) % ii.length] * 3;
        nx += (v[a + 1] - v[b + 1]) * (v[a + 2] + v[b + 2]);
        ny += (v[a + 2] - v[b + 2]) * (v[a] + v[b]);
        nz += (v[a] - v[b]) * (v[a + 1] + v[b + 1]);
        fx += v[a]; fy += v[a + 1]; fz += v[a + 2];
      }
      fx /= ii.length; fy /= ii.length; fz /= ii.length;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-9) continue;
      nx /= l; ny /= l; nz /= l;
      if (nx * (fx - cx) + ny * (fy - cy) + nz * (fz - cz) < 0) { ii.reverse(); nx = -nx; ny = -ny; nz = -nz; }
      const face = { i: ii, n: [nx, ny, nz], c: [fx, fy, fz] };
      face.m = paint ? paint(face.n, face.c) : 'hull';
      out.push(face);
    }
    // crystal glints: the gem faces, and a smooth (ellipsoid) normal per vertex that only
    // steers WHERE on a glinting facet the sparkle sits, so it slides as the part turns
    let ex = 1e-3, ey = 1e-3, ez = 1e-3;
    for (let i = 0; i < v.length; i += 3) { ex = Math.max(ex, Math.abs(v[i] - cx)); ey = Math.max(ey, Math.abs(v[i + 1] - cy)); ez = Math.max(ez, Math.abs(v[i + 2] - cz)); }
    const sn = new Float32Array(v.length);
    for (let i = 0; i < v.length; i += 3) {
      const gx = (v[i] - cx) / (ex * ex), gy = (v[i + 1] - cy) / (ey * ey), gz = (v[i + 2] - cz) / (ez * ez), l = Math.hypot(gx, gy, gz) || 1;
      sn[i] = gx / l; sn[i + 1] = gy / l; sn[i + 2] = gz / l;
    }
    const gemF = out.filter((f) => MATS[f.m] && MATS[f.m].gem);
    return { vf: new Float32Array(v), f: out, cen: [cx, cy, cz], rad, nv, sn, gemF: gemF.length ? gemF : null };
  }
  // n-gon profile in the (y, z) plane
  const ring = (n, rot) => Array.from({ length: n }, (_, i) => { const a = rot + (i / n) * TAU; return [Math.sin(a), Math.cos(a)]; });
  const PR_OCT = ring(8, Math.PI / 8), PR_HEX = ring(6, 0), PR_SQ = ring(4, Math.PI / 4), PR_PENT = ring(5, 0);
  const PR_BODY = [[1, 0.42], [0.62, 1], [-0.5, 1], [-1, 0.52], [-1, -0.52], [-0.5, -1], [0.62, -1], [1, -0.42]];
  const PR_RIDGE = [[0, 1], [0.55, 0.74], [1, 0], [0.55, -0.74], [0, -1]];
  // loft along local x: rings {x, sy, sz, dy, dz}; sy = sz = 0 makes an apex
  function loft(prof, rings, paint) {
    const M = mNew(), rows = [];
    for (const R of rings) {
      const sy = R.sy == null ? R.r || 0 : R.sy, sz = R.sz == null ? R.r || 0 : R.sz;
      if (!sy && !sz) { rows.push([mV(M, R.x, R.dy || 0, R.dz || 0)]); continue; }
      rows.push(prof.map((p) => mV(M, R.x, (R.dy || 0) + p[0] * sy, (R.dz || 0) + p[1] * sz)));
    }
    const n = prof.length;
    for (let r = 0; r < rows.length - 1; r++) {
      const A = rows[r], B = rows[r + 1];
      if (A.length === 1 && B.length === 1) continue;
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n;
        if (A.length === 1) mF(M, [A[0], B[k], B[k2]]);
        else if (B.length === 1) mF(M, [A[k], B[0], A[k2]]);
        else mF(M, [A[k], B[k], B[k2], A[k2]]);
      }
    }
    if (rows[0].length > 1) mF(M, rows[0].slice());
    if (rows[rows.length - 1].length > 1) mF(M, rows[rows.length - 1].slice());
    return mDone(M, paint);
  }
  // bevelled plate: outline [[x, z]] (convex) extruded up local y with a chamfered top
  function slab(out, th, inset, paint) {
    const M = mNew(), n = out.length;
    let cx = 0, cz = 0; for (const p of out) { cx += p[0] / n; cz += p[1] / n; }
    const bot = out.map((p) => mV(M, p[0], 0, p[1]));
    const mid = out.map((p) => mV(M, p[0], th * 0.6, p[1]));
    const top = out.map((p) => mV(M, cx + (p[0] - cx) * (1 - inset), th, cz + (p[1] - cz) * (1 - inset)));
    mF(M, bot.slice()); mF(M, top.slice());
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; mF(M, [bot[k], bot[k2], mid[k2], mid[k]]); mF(M, [mid[k], mid[k2], top[k2], top[k]]); }
    return mDone(M, paint);
  }
  // double-bevelled blade: outline [[x, y]] (convex) with thickness along local z
  function blade(out, th, inset, paint) {
    const M = mNew(), n = out.length;
    let cx = 0, cy = 0; for (const p of out) { cx += p[0] / n; cy += p[1] / n; }
    const ins = (p) => [cx + (p[0] - cx) * (1 - inset), cy + (p[1] - cy) * (1 - inset)];
    const A = out.map((p) => { const q = ins(p); return mV(M, q[0], q[1], -th / 2); });
    const B = out.map((p) => mV(M, p[0], p[1], -th * 0.18));
    const Cc = out.map((p) => mV(M, p[0], p[1], th * 0.18));
    const Dd = out.map((p) => { const q = ins(p); return mV(M, q[0], q[1], th / 2); });
    mF(M, A.slice()); mF(M, Dd.slice());
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      mF(M, [A[k], A[k2], B[k2], B[k]]); mF(M, [B[k], B[k2], Cc[k2], Cc[k]]); mF(M, [Cc[k], Cc[k2], Dd[k2], Dd[k]]);
    }
    return mDone(M, paint);
  }
  const solid = (key) => () => key;
  const byUp = (up, dn, thr) => (n) => (n[1] > (thr == null ? 0 : thr) ? up : dn);

  // ======================================================================================
  // RENDERER  (collect parts -> project -> sort far to near -> flat-shade each face)
  // ======================================================================================
  const POOL = { xy: new Float32Array(16384) };
  const NO = {};
  function R3(cam, haze) { return { cam, items: [], haze: haze || 0 }; }
  function rAdd(R, mesh, F, opt) { const it = { mesh, F, opt: opt || NO, depth: 0, off: 0, k: 0 }; R.items.push(it); return it; }
  function rCustom(R, depth, paint) { R.items.push({ k: 1, depth, paint }); }
  function rFlush(ctx, R) {
    const cam = R.cam;
    let need = 0;
    for (const it of R.items) if (!it.k) need += it.mesh.nv;
    if (POOL.xy.length < need * 2) POOL.xy = new Float32Array(need * 2 + 4096);
    const xy = POOL.xy;
    let off = 0;
    for (const it of R.items) {
      if (it.k) continue;
      const F = it.F, o = F.o, a = F.a, b = F.b, c = F.c, v = it.mesh.vf;
      it.off = off;
      for (let i = 0; i < v.length; i += 3) {
        const x = v[i], y = v[i + 1], z = v[i + 2];
        proj(cam, o[0] + a[0] * x + b[0] * y + c[0] * z, o[1] + a[1] * x + b[1] * y + c[1] * z, o[2] + a[2] * x + b[2] * y + c[2] * z, xy, off);
        off += 2;
      }
      const ce = it.mesh.cen;
      it.depth = vzOf(cam, fPt(F, ce[0], ce[1], ce[2])) + (it.opt.bias || 0);
    }
    R.items.sort((p, q) => p.depth - q.depth);
    // crystal glints: work out every candidate, keep only the brightest few (no confetti)
    const gl = [];
    for (const it of R.items) {
      it.gl = null;
      // (Plan C task C10, edit e) R.qa (qaDraw): no glints, a part's solid pixels only
      if (it.k || R.qa || !it.mesh.gemF || it.opt.emit || it.opt.mat || (it.opt.alpha != null && it.opt.alpha <= 0.3)) continue;
      const g = glintCalc(R, it);
      if (g) { it.gl = g; gl.push(it); }
    }
    if (gl.length > GL_MAX) { gl.sort((a, b) => b.gl.k - a.gl.k); for (let i = GL_MAX; i < gl.length; i++) gl[i].gl = null; }
    ctx.save();
    ctx.lineJoin = 'round';
    for (const it of R.items) {
      if (it.k) { ctx.save(); it.paint(ctx); ctx.restore(); }
      else paintItem(ctx, R, it);
    }
    ctx.restore();
  }
  function paintItem(ctx, R, it) {
    const cam = R.cam, M = it.mesh, F = it.F, xy = POOL.xy, off = it.off, op = it.opt;
    const alpha = op.alpha == null ? 1 : op.alpha;
    if (alpha <= 0.01) return;
    const inv = 1 / (F.m || 1), A = F.a, B = F.b, C = F.c, O = F.o;
    const hz = op.haze == null ? R.haze : op.haze, hb = Math.min(4, Math.max(0, Math.round(hz / 0.14)));
    ctx.globalAlpha = alpha;
    const em = op.emit ? EMIT[op.emit] || op.emit : null, ek = op.emitK == null ? 1 : op.emitK;
    // one convex-hull underlay in the part's own mid tone: anti-aliasing seams between its
    // faces show the part, never the background (cheaper than stroking every face)
    if (alpha >= 0.99) {
      const H = hull2(xy, off, M.nv);
      if (H.length >= 6) {
        const key0 = op.mat || (M.f[0] && M.f[0].m) || 'hull', MT0 = MATS[key0] || MATS.hull;
        poly(ctx, H, em ? rgbS(mixC(em.lo, em.hi, c01(ek * 0.6))) : MT0.css[hb][1]);
      }
    }
    for (const f of M.f) {
      const n = f.n, fc = f.c;
      const nx = (A[0] * n[0] + B[0] * n[1] + C[0] * n[2]) * inv, ny = (A[1] * n[0] + B[1] * n[1] + C[1] * n[2]) * inv, nz = (A[2] * n[0] + B[2] * n[1] + C[2] * n[2]) * inv;
      const wx = O[0] + A[0] * fc[0] + B[0] * fc[1] + C[0] * fc[2], wy = O[1] + A[1] * fc[0] + B[1] * fc[1] + C[1] * fc[2], wz = O[2] + A[2] * fc[0] + B[2] * fc[1] + C[2] * fc[2];
      if ((cam.P[0] - wx) * nx + (cam.P[1] - wy) * ny + (cam.P[2] - wz) * nz <= 0) continue;
      const ii = f.i;
      let col, MT = null, idx = 0;
      if (em) {
        const lit = 0.5 + 0.5 * c01(nx * cam.V[0] + ny * cam.V[1] + nz * cam.V[2]);
        const lam = c01(nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
        col = rgbS(mixC(em.lo, em.hi, c01(ek * (0.45 * lit + 0.35 + 0.2 * lam))));
      } else {
        MT = MATS[op.mat || f.m] || MATS.hull;
        idx = shadeIdx(MT, nx, ny, nz, cam);
        col = MT.css[hb][idx];
      }
      ctx.beginPath();
      let p = off + ii[0] * 2;
      ctx.moveTo(xy[p], xy[p + 1]);
      for (let k = 1; k < ii.length; k++) { p = off + ii[k] * 2; ctx.lineTo(xy[p], xy[p + 1]); }
      ctx.closePath();
      ctx.fillStyle = col; ctx.fill();
      // cut-gem table facet: an inset polygon one band brighter (or darker on the lit side)
      if (MT && MT.gem && ii.length >= 3) {
        let ar = 0, gx = 0, gy = 0;
        for (let k = 0; k < ii.length; k++) {
          const p0 = off + ii[k] * 2, p1 = off + ii[(k + 1) % ii.length] * 2;
          ar += xy[p0] * xy[p1 + 1] - xy[p1] * xy[p0 + 1]; gx += xy[p0]; gy += xy[p0 + 1];
        }
        if (Math.abs(ar) > 700) {
          gx /= ii.length; gy /= ii.length;
          const j = idx === 3 || idx === 4 ? 2 : Math.min(3, (idx >= 5 ? idx - 5 : idx) + 1), sh = 0.5;
          ctx.beginPath();
          for (let k = 0; k < ii.length; k++) {
            const p0 = off + ii[k] * 2, x = gx + (xy[p0] - gx) * sh - nx * 0.6, y = gy + (xy[p0 + 1] - gy) * sh + ny * 0.6;
            k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          }
          ctx.closePath(); ctx.globalAlpha = alpha * 0.4; ctx.fillStyle = MT.css[hb][j]; ctx.fill(); ctx.globalAlpha = alpha;
        }
      }
    }
    ctx.globalAlpha = 1;
    if (it.gl) glintPaint(ctx, it.gl, alpha, hb);
    if (op.after) { ctx.save(); op.after(ctx, R, it); ctx.restore(); }
  }
  // ---- crystal glint: when a golden facet swings into the mirror angle between the key light
  // and the camera it flashes a small star. Strength comes from the FLAT facet normal (so it
  // only happens at the right angle, like a cut gem); its position is weighted by the smooth
  // normals of that facet's corners, so the star slides across the facet and on to the next
  // one as the part turns. Painted right after its part, so nearer parts still cover it.
  const GL_T = 0.94, GL_MAX = 3;
  function glintCalc(R, it) {
    const M = it.mesh, F = it.F, cam = R.cam, inv = 1 / (F.m || 1), A = F.a, B = F.b, C = F.c, H = cam.H, V = cam.V, xy = POOL.xy, off = it.off, sn = M.sn;
    let sw = 0, gx = 0, gy = 0, smax = 0;
    for (const f of M.gemF) {
      const n = f.n;
      const nx = (A[0] * n[0] + B[0] * n[1] + C[0] * n[2]) * inv, ny = (A[1] * n[0] + B[1] * n[1] + C[1] * n[2]) * inv, nz = (A[2] * n[0] + B[2] * n[1] + C[2] * n[2]) * inv;
      if (nx * V[0] + ny * V[1] + nz * V[2] < 0.12) continue;
      const sf = nx * H[0] + ny * H[1] + nz * H[2];
      if (sf <= GL_T) continue;
      const wf = (sf - GL_T) * (sf - GL_T);
      let vw = 0, vx = 0, vy = 0;
      for (const vi of f.i) {
        const j = vi * 3;
        const mx = (A[0] * sn[j] + B[0] * sn[j + 1] + C[0] * sn[j + 2]) * inv, my = (A[1] * sn[j] + B[1] * sn[j + 1] + C[1] * sn[j + 2]) * inv, mz = (A[2] * sn[j] + B[2] * sn[j + 1] + C[2] * sn[j + 2]) * inv;
        const sv = Math.max(0.02, mx * H[0] + my * H[1] + mz * H[2] + 0.35), w = sv * sv * sv * sv;
        vw += w; vx += xy[off + vi * 2] * w; vy += xy[off + vi * 2 + 1] * w;
      }
      if (vw <= 0) continue;
      sw += wf; gx += (vx / vw) * wf; gy += (vy / vw) * wf;
      if (sf > smax) smax = sf;
    }
    if (sw <= 0) return null;
    const k = c01((smax - GL_T) / (1 - GL_T));
    if (k <= 0.02) return null;
    return { x: gx / sw, y: gy / sw, k, s: (F.m || 1) * cam.k };
  }
  function glintPaint(ctx, g, alpha, hb) {
    const k = g.k * alpha * (1 - hb * 0.3), gx = g.x, gy = g.y;
    if (k <= 0.02) return;
    const L = Math.max(2, (0.055 + 0.085 * k) * g.s);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, gx, gy, L * 1.5, [255, 226, 160], 0.5 * k);
    ctx.globalCompositeOperation = 'source-over';
    star4(ctx, gx, gy, L, L * 0.13, rgbS([255, 246, 222], 0.92 * k));
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.PI / 4); star4(ctx, 0, 0, L * 0.45, L * 0.1, rgbS([255, 236, 190], 0.8 * k)); ctx.restore();
    ctx.restore();
  }
  // 2-D convex hull (monotone chain) of a part's projected vertices -> flat [x, y, ...]
  const HB = { idx: new Int32Array(512), up: [], lo: [] };
  function hull2(xy, off, n) {
    if (HB.idx.length < n) HB.idx = new Int32Array(n * 2);
    const id = HB.idx;
    for (let i = 0; i < n; i++) id[i] = i;
    const ix = (i) => xy[off + i * 2], iy = (i) => xy[off + i * 2 + 1];
    const arr = Array.prototype.slice.call(id, 0, n).sort((a, b) => ix(a) - ix(b) || iy(a) - iy(b));
    const cross = (o, a, b) => (ix(a) - ix(o)) * (iy(b) - iy(o)) - (iy(a) - iy(o)) * (ix(b) - ix(o));
    const lo = [], up = [];
    for (const p of arr) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = arr.length - 1; i >= 0; i--) { const p = arr[i]; while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop();
    const out = [];
    for (const p of lo.concat(up)) out.push(ix(p), iy(p));
    return out;
  }
  // a flat soft disc lying in the plane y = 0 of frame F (contact shadows, ground rings)
  function planeDisc(cam, F, cx, cz, rx, rz, n) {
    const pts = [], o = [0, 0];
    n = n || 22;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, p = fPt(F, cx + Math.cos(a) * rx, 0, cz + Math.sin(a) * rz);
      proj(cam, p[0], p[1], p[2], o, 0); pts.push(o[0], o[1]);
    }
    return pts;
  }
  function softShadow(ctx, cam, F, cx, cz, rx, rz, a) {
    if (a <= 0.01) return;
    for (const [k, al] of [[1.25, 0.32], [1.0, 0.45], [0.72, 0.6]]) poly(ctx, planeDisc(cam, F, cx, cz, rx * k, rz * k), 'rgba(6,3,14,' + (a * al).toFixed(3) + ')');
  }
  // a ring (circle of radius r in the plane y = 0 of frame F), stroked: foreshortens with angle
  function planeRing(ctx, cam, F, r, col, a, lw) {
    if (a <= 0.01) return;
    poly(ctx, planeDisc(cam, F, 0, 0, r, r, 40));
    ctx.strokeStyle = rgbS(col, a); ctx.lineWidth = lw; ctx.stroke();
  }

  // ======================================================================================
  // THE CRYSTAL SCORPION RIG  (model units: boss units, 2.6 = its height at size S = 4.0 tank
  // heights, so 1 unit = BK tank heights on screen; facing +x, up +y,
  // its left side +z. Graphite chassis, golden crystal armour, a cyan core, magenta sting.)
  // ======================================================================================
  const Lf = 0.62, Lt = 0.8, TAILL = [0.4, 0.41, 0.42, 0.44, 0.46];
  function buildSet(lod) {
    const P8 = lod ? PR_HEX : PR_OCT, P6 = lod ? PR_SQ : PR_HEX, PB = lod ? PR_HEX : PR_BODY;
    const hd = byUp('hull', 'hullD', -0.55);
    const S = {};
    S.meso = loft(PB, [{ x: -1.15, sy: 0.13, sz: 0.17 }, { x: -0.98, sy: 0.2, sz: 0.36 }, { x: -0.6, sy: 0.25, sz: 0.52 },
      { x: -0.15, sy: 0.27, sz: 0.56 }, { x: 0.3, sy: 0.25, sz: 0.5 }, { x: 0.55, sy: 0.2, sz: 0.4 }], hd);
    S.pro = loft(PB, [{ x: 0.42, sy: 0.22, sz: 0.44 }, { x: 0.78, sy: 0.22, sz: 0.43 }, { x: 1.06, sy: 0.17, sz: 0.36, dy: -0.03 },
      { x: 1.22, sy: 0.1, sz: 0.24, dy: -0.06 }], hd);
    S.headPlate = loft(PR_RIDGE, [{ x: 0.44, sy: 0.12, sz: 0.4 }, { x: 0.8, sy: 0.15, sz: 0.4 }, { x: 1.13, sy: 0.08, sz: 0.25, dy: -0.04 }], byUp('cit', 'hull', -0.4));
    S.plate = [0.6, 0.66, 0.66, 0.6].map((w) => loft(PR_RIDGE, [{ x: -0.25, sy: 0.12, sz: w * 0.9 }, { x: 0, sy: 0.155, sz: w }, { x: 0.25, sy: 0.12, sz: w * 0.94 }], byUp('cit', 'hull', -0.4)));
    // the outer half of the cracked middle plate, left hanging on its hinge at 33-10%
    S.plateHalf = loft(PR_RIDGE, [{ x: -0.24, sy: 0.11, sz: 0.3 }, { x: 0, sy: 0.15, sz: 0.33 }, { x: 0.23, sy: 0.11, sz: 0.31 }], byUp('cit', 'hull', -0.4));
    S.inner = loft(PR_RIDGE, [{ x: -0.22, sy: 0.05, sz: 0.5 }, { x: 0.22, sy: 0.05, sz: 0.5 }], solid('inner'));
    S.core = loft(P6, [{ x: -0.17 }, { x: -0.07, r: 0.15 }, { x: 0.07, r: 0.15 }, { x: 0.17 }]);
    S.chel = slab([[0, -0.05], [0.15, -0.04], [0.17, 0], [0.15, 0.04], [0, 0.05]], 0.1, 0.25, solid('brass'));
    S.femur = loft(P6, [{ x: 0, r: 0.08 }, { x: Lf * 0.45, sy: 0.1, sz: 0.088 }, { x: Lf, r: 0.066 }], byUp('cit', 'hull', 0.35));
    S.tibia = loft(P6, [{ x: 0, r: 0.064 }, { x: Lt * 0.5, r: 0.054 }, { x: Lt * 0.86, r: 0.036 }, { x: Lt }], (n, c) => (c[0] > Lt * 0.8 ? 'brass' : 'hull'));
    S.tibiaB = loft(P6, [{ x: 0, r: 0.064 }, { x: Lt * 0.36, r: 0.056 }, { x: Lt * 0.5, sy: 0.03, sz: 0.06, dy: 0.02 }], solid('hull'));
    S.knee = loft(P6, [{ x: -0.07 }, { x: -0.03, r: 0.075 }, { x: 0.03, r: 0.075 }, { x: 0.07 }], solid('brass'));
    S.arm1 = loft(P6, [{ x: 0, r: 0.1 }, { x: 0.55, r: 0.085 }], byUp('cit', 'hull', 0.3));
    S.arm2 = loft(P8, [{ x: 0, r: 0.095 }, { x: 0.5, r: 0.125 }], byUp('cit', 'hull', 0.3));
    S.palm = loft(P8, [{ x: -0.05, sy: 0.13, sz: 0.1 }, { x: 0.12, sy: 0.25, sz: 0.17 }, { x: 0.42, sy: 0.265, sz: 0.18 }, { x: 0.6, sy: 0.18, sz: 0.13 }], byUp('cit', 'hull', -0.25));
    S.fingF = loft(P6, [{ x: 0, sy: 0.095, sz: 0.08 }, { x: 0.27, sy: 0.075, sz: 0.068, dy: -0.012 }, { x: 0.49, sy: 0.032, sz: 0.032, dy: -0.06 }, { x: 0.58, dy: -0.1 }], byUp('cit', 'citD', -0.3));
    S.fingM = loft(P6, [{ x: 0, sy: 0.085, sz: 0.072 }, { x: 0.25, sy: 0.066, sz: 0.06, dy: 0.012 }, { x: 0.44, sy: 0.03, sz: 0.03, dy: 0.055 }, { x: 0.52, dy: 0.09 }], byUp('citD', 'cit', 0.3));
    S.fingMb = loft(P6, [{ x: 0, sy: 0.085, sz: 0.072 }, { x: 0.18, sy: 0.07, sz: 0.062, dy: 0.01 }, { x: 0.23, sy: 0.035, sz: 0.05, dy: 0.0 }], byUp('citD', 'cit', 0.3));
    S.tseg = TAILL.map((L) => loft(P8, [{ x: -0.02, sy: 0.125, sz: 0.135 }, { x: L * 0.55, sy: 0.15, sz: 0.15 }, { x: L + 0.02, sy: 0.125, sz: 0.13 }], byUp('cit', 'hull', 0.25)));
    S.telson = loft(P8, [{ x: -0.02, r: 0.12 }, { x: 0.15, sy: 0.19, sz: 0.17 }, { x: 0.32, sy: 0.17, sz: 0.15 }, { x: 0.46, r: 0.07 }], byUp('cit', 'hull', -0.1));
    S.barb = loft(P6, [{ x: 0, r: 0.07 }, { x: 0.16, r: 0.05, dy: -0.01 }, { x: 0.3, dy: -0.05 }], solid('hull'));
    S.spike = loft(PR_SQ, [{ x: 0, r: 0.05 }, { x: 0.07, r: 0.045 }, { x: 0.17 }], solid('cit'));
    if (!lod) {
      // TWINSTING armour (the fusion parts)
      S.greave = loft(PR_HEX, [{ x: 0.02, r: 0.12 }, { x: 0.08, r: 0.15 }, { x: 0.46, r: 0.14 }, { x: 0.54, r: 0.11 }], (n, c) => (c[0] < 0.1 || c[0] > 0.44 ? 'brass' : n[1] > -0.1 ? 'cit' : 'citD'));
      // a crystal spur along the top of each greave (a dorsal fin on the thigh, pointing at the knee)
      S.spur = blade([[0.08, 0.12], [0.5, 0.12], [0.44, 0.2], [0.3, 0.36]], 0.06, 0.3, solid('cit'));
      S.gaunt = loft(P8, [{ x: -0.08, sy: 0.17, sz: 0.13 }, { x: 0.1, sy: 0.33, sz: 0.235 }, { x: 0.48, sy: 0.345, sz: 0.24 }, { x: 0.66, sy: 0.24, sz: 0.17 }], byUp('cit', 'hull', -0.2));
      S.barrel = loft(P8, [{ x: 0.35, r: 0.085 }, { x: 1.06, r: 0.085 }, { x: 1.1, r: 0.11 }, { x: 1.22, r: 0.11 }], (n, c) => (c[0] > 1.04 ? 'brass' : 'hull'));
      S.fin = blade([[-0.18, 0], [0.22, 0], [0.12, 0.2], [-0.12, 0.13]], 0.05, 0.3, solid('cit'));
      S.crest = blade([[-0.2, 0], [0.16, 0], [0.04, 0.36], [-0.12, 0.52]], 0.075, 0.35, solid('cit'));
      S.crownC = loft(PR_HEX, [{ x: 0, r: 0.07 }, { x: 0.26, r: 0.07 }, { x: 0.42 }], solid('cit'));
      S.crownS = loft(PR_HEX, [{ x: 0, r: 0.05 }, { x: 0.16, r: 0.05 }, { x: 0.27 }], solid('cit'));
      S.collar = loft(P8, [{ x: -0.04, r: 0.17 }, { x: 0.06, r: 0.17 }], solid('brass'));
    }
    return S;
  }
  let SET0 = null, SET1 = null;
  const set0 = () => SET0 || (SET0 = buildSet(0));
  const set1 = () => SET1 || (SET1 = buildSet(1));

  const SPEC = {
    boss: {
      set: set0, scale: 1, bodyY: 0.6, hipY: -0.08, knees: true, tailN: 5, tailL: TAILL, tailBase: [-1.08, 0.08],
      legs: [{ hx: 0.4, hz: 0.44, fx: 0.95, fz: 1.0 }, { hx: 0.12, hz: 0.46, fx: 0.34, fz: 1.12 }, { hx: -0.18, hz: 0.46, fx: -0.3, fz: 1.12 }, { hx: -0.48, hz: 0.42, fx: -0.92, fz: 1.0 }],
      gait: [[0, 0.5, 0.04, 0.54], [0.5, 0.02, 0.54, 0.06]],
      plates: [-0.8, -0.42, -0.04, 0.33], plateY: 0.19, coreP: [-0.92, 0.2], coreR: 0.17,
    },
    mini: {
      set: set1, scale: MINI_SCALE, bodyY: 0.6, hipY: -0.08, knees: false, tailN: 4, tailL: [0.4, 0.41, 0.42, 0.44], tailBase: [-1.08, 0.08],
      legs: [{ hx: 0.34, hz: 0.44, fx: 0.86, fz: 1.04 }, { hx: -0.04, hz: 0.46, fx: 0.0, fz: 1.14 }, { hx: -0.42, hz: 0.42, fx: -0.84, fz: 1.04 }],
      gait: [[0, 0.5, 0.0], [0.5, 0.0, 0.5]],
      plates: [-0.6, -0.1], plateY: 0.19, coreP: [-0.92, 0.2], coreR: 0.17,
    },
  };
  // tail curl (degrees): first segment angle a, total curl c across the segments, telson bend d
  const TAIL = { rest: [120, 104, -26], cock: [126, 134, -34], whip: [104, 80, -20], high: [100, 32, -12], fall: [128, 120, -30] };
  const CLAW = {
    rest: { h: [1.44, -0.04, 0.62], d: [1, -0.06, -0.28], roll: 0 },
    guard: { h: [1.32, 0.42, 0.68], d: [0.85, 0.42, -0.25], roll: 0.15 },
    spread: { h: [1.2, 0.8, 1.06], d: [0.42, 0.62, 0.72], roll: 0.6 },
    thrust: { h: [1.86, 0.02, 0.48], d: [1, -0.02, -0.04], roll: 0 },
    // the mega's reveal: claws raised forward and out, cannons presented to both sides
    present: { h: [1.56, 0.44, 1.0], d: [0.86, 0.16, 0.5], roll: 0.25 },
  };
  const mixT = (A, B, k) => [lerp(A[0], B[0], k), lerp(A[1], B[1], k), lerp(A[2], B[2], k)];
  function mixClaw(P, k, w) {
    if (w <= 0) return P;
    const Q = CLAW[k];
    return { h: vlerp(P.h, Q.h, w), d: vlerp(P.d, Q.d, w), roll: lerp(P.roll, Q.roll, w) };
  }

  // ---- pose: act + extras -> numbers ---------------------------------------------------------
  function poseOf(s, t, red) {
    const act = s.act || 'idle', A = red ? 0.45 : 1;
    const P = {
      dy: 0.016 * Math.sin(t * 2.1) * A, pitch: (+s.pitch || 0), roll: (+s.roll || 0), crouch: c01(+s.crouch || 0),
      tail: TAIL.rest.slice(), lam: 0.12 * Math.sin(t * 0.8) * A, open: [0, 0], guard: 0, spread: 0, thrust: 0,
      rear: c01(+s.rear || 0), fly: act === 'fly', plateOpen: c01(+s.plateOpen || 0), aim: s.aim || null,
      aimK: s.aimK == null ? (s.aim || s.aim2 ? 1 : 0) : c01(s.aimK), split: c01(+s.split || 0), aim2: s.aim2 || null,
      present: c01(+s.present || 0),
    };
    P.tail[0] += 3 * Math.sin(t * 1.4) * A; P.tail[1] += 5 * Math.sin(t * 1.4 + 0.6) * A;
    for (let k = 0; k < 2; k++) {
      const ph = frac(t / 3.7 + k * 0.41);
      const snap = red ? 0 : ph < 0.07 ? sm(ph / 0.025) * (1 - sm((ph - 0.035) / 0.035)) : 0;
      P.open[k] = 0.16 + 0.09 * Math.sin(t * 1.3 + k * 2) * A + 0.55 * snap;
    }
    if (act === 'move') P.guard = 0.3;
    if (act === 'attack') {
      const a = c01(typeof s.atk === 'number' ? s.atk : frac(t / 1.8));
      const cock = a < 0.55 ? sm(a / 0.55) : a < 0.68 ? 1 - sm((a - 0.55) / 0.13) : 0;
      const whip = a < 0.55 ? 0 : a < 0.68 ? sm((a - 0.55) / 0.13) : 1 - sm((a - 0.68) / 0.32);
      P.tail = mixT(mixT(P.tail, TAIL.cock, cock), TAIL.whip, whip);
      P.pitch += -0.06 * whip + 0.04 * cock; P.guard = Math.max(P.guard, 0.55 * cock); P.thrust = 0.2 * whip;
    }
    let rear = P.rear;
    if (act === 'special') rear = Math.max(rear, 1);
    if (rear > 0) {
      P.pitch += 0.3 * rear; P.dy += 0.08 * rear; P.spread = Math.max(P.spread, rear);
      P.tail = mixT(P.tail, TAIL.high, rear); P.open = P.open.map((o) => lerp(o, 0.8, rear));
    }
    if (P.fly) { P.spread = Math.max(P.spread, 0.75); P.tail = mixT(P.tail, TAIL.fall, 0.6); }
    if (s.spread != null) P.spread = c01(+s.spread);
    if (s.guard != null) P.guard = c01(+s.guard);
    if (s.thrust != null) P.thrust = c01(+s.thrust);
    if (s.open != null) { const o = Array.isArray(s.open) ? s.open : [s.open, s.open]; P.open = [c01(+o[0]), c01(+o[1])]; }
    if (Array.isArray(s.tail)) P.tail = s.tail.slice(0, 3);
    if (s.lam != null) P.lam = +s.lam;
    P.dy -= 0.15 * P.crouch;
    return P;
  }

  // ---- damage stages -------------------------------------------------------------------------
  // 0: 100-66 light scuffs   1: 66-33 cracked + missing plate, wires, dents, thin smoke
  // 2: 33-10 snapped finger, broken leg, snapped spike, internals, fires  3: < 10 critical
  function stageOf(hp) { hp = hp == null || !isFinite(hp) ? 1 : +hp; return hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3; }

  // ---- the rig: poses every part in 3D and queues it for the depth-sorted painter --------------
  // returns info (screen + world anchors). R may be null (anchors only, nothing painted).
  function buildRig(R, s, SP, cam, extraOpt) {
    const S = SP.set(), t = isFinite(s.t) ? +s.t : 0, red = !!s.reduced;
    const m = SP.scale * sizeMul(s.size) * (s.scale > 0 ? +s.scale : 1) * (s.megaScale > 0 ? +s.megaScale : 1);
    let rs;
    if (typeof s.rootAt === 'function') rs = s.rootAt(t);
    else if (s.root) rs = s.root;
    else {
      let yaw = s.yaw;
      if (yaw == null || !isFinite(yaw)) {
        let f = s.face == null ? 1 : +s.face; if (!isFinite(f)) f = 1;
        yaw = 0.3 + ((Math.PI - 0.6) * Math.acos(clamp(f, -1, 1))) / Math.PI;      // a real turn through the front
      }
      rs = { o: [0, isFinite(s.alt) ? +s.alt : 0, 0], F: [Math.cos(yaw), 0, Math.sin(yaw)], U: [0, 1, 0] };
    }
    const root = frameFU(rs.o, rs.F, rs.U, m);
    const P = poseOf(s, t, red);
    const st = stageOf(s.hp), mega = !!s.mega, crit = st === 3;
    const op = Object.assign({ haze: s.haze || 0, alpha: s.alpha == null ? 1 : +s.alpha }, extraOpt || {});
    // (Plan C task C10, edit e; ruling C10-N13 1.8) every item carries the bone it belongs to (qb, read by qaDraw
    // and qaBones; public/wb/boss-script.js BONES.scorpion) and info.bones each bone's frame (bone(id, F)); the
    // legs and their greaves carry none (drawn only, never a part or a bone)
    let qb = 'body';
    const add = (mesh, F, o2) => (R ? qbOf(rAdd(R, mesh, F, o2 ? Object.assign({}, op, o2) : op), qb) : null);
    const info = { m, root, P, st, fx: [], parts: {}, bones: {} };
    const bone = (id, F) => { qb = id; if (id) info.bones[id] = F; };
    // body frame: pitch about the rear hips, then roll
    let B = fMul(root, fT(-0.45, SP.bodyY + P.dy, 0));
    B = fMul(B, fRZ(0, 0, 0, P.pitch)); B = fMul(B, fT(0.45, 0, 0)); B = fMul(B, fRX(0, 0, 0, P.roll));
    info.B = B;
    bone('body', B);
    const up = vnorm(root.b), side = vnorm(root.c), fwd = vnorm(root.a);
    // ---- body, head, plates, core
    add(S.meso, B);
    add(S.pro, B, { bias: 0.004 });
    const missing = new Set(st >= 1 ? (st >= 3 ? [1, 2] : [1]) : []);
    if (SP === SPEC.mini) missing.clear();
    // the middle back plate: cracked at 66-33%, torn loose at 33-10% (it hangs off its left
    // hinge over the flank and swings), gone under 10%
    const hang = SP === SPEC.boss && !mega && st === 2;
    SP.plates.forEach((px, i) => {
      let F;
      if (i === 0 && P.plateOpen > 0) F = fMul(fMul(fMul(B, fT(px + 0.25, SP.plateY, 0)), fRZ(0, 0, 0, -P.plateOpen * 1.05)), fT(-0.25, 0, 0));
      else if (hang && i === 2) {
        const hz = 0.66 * 0.92, sw = red ? 0 : 0.1 * Math.sin(t * 2.3) + 0.04 * Math.sin(t * 5.1);
        // the crack went right through: the inner half is gone, the outer half has fallen past
        // vertical over the flank on its hinge, showing its dark underside and edge thickness
        F = fMul(fMul(fMul(B, fT(px, SP.plateY + 0.03, hz)), fRX(0, 0, 0, -1.95 + sw)), fT(0, 0, -0.33));
        const Fi = fMul(B, fT(px, SP.plateY - 0.02, 0));
        add(S.inner, Fi, { after: (ctx, RR) => decalInner(ctx, RR, Fi, t, st, red) });
        info.fx.push({ k: 'spark', p: fPt(B, px, SP.plateY + 0.08, hz), n: vnorm(fVec(B, 0, 1, 0.8)), seed: 17, s: m * 0.8 });
      } else F = fMul(B, fRZ(px, SP.plateY, 0, -0.06));
      info.parts['plate' + i] = F;
      // plates 0-2 are bones of their own (the hinge, and the damage that takes 1 and 2); plate 3 is the body's
      if (i < 3) info.bones[hang && i === 2 ? 'body_plate2half' : 'body_plate' + i] = F;
      if (missing.has(i)) {
        const Fi = fMul(B, fT(px, SP.plateY - 0.02, 0));
        info.parts['inner' + i] = Fi;
        add(S.inner, Fi, { after: (ctx, RR) => decalInner(ctx, RR, Fi, t, st, red) });
        info.fx.push({ k: 'smoke', p: fPt(Fi, 0, 0.05, 0.1), n: fVec(Fi, 0, 1, 0), seed: i + 1, s: m });
        info.fx.push({ k: 'spark', p: fPt(Fi, 0.12, 0.06, 0.3), n: fVec(Fi, 0, 1, 0.4), seed: i * 7 + 2, s: m });
        if (st >= 2) info.fx.push({ k: 'fire', p: fPt(Fi, -0.08, 0.05, -0.18), n: fVec(Fi, 0, 1, 0), seed: i * 3 + 1, s: m });
        return;
      }
      if (hang && i === 2) { qb = 'body_plate2half'; add(S.plateHalf, F); qb = 'body'; return; }
      const dec = i === 2 ? (st >= 1 ? 'crack' : 'scuff') : i === 0 && st >= 2 ? 'crack' : i === 3 && st >= 2 ? 'scorch' : null;
      qb = i < 3 ? 'body_plate' + i : 'body';
      add(S.plate[i] || S.plate[0], F, dec ? { after: (ctx, RR) => decalPlate(ctx, RR, F, dec, i, i ? 0.66 : 0.6) } : null);
      qb = 'body';
    });
    add(S.headPlate, fMul(B, fT(0, 0.16, 0)), { after: st >= 0 ? (ctx, RR) => decalHead(ctx, RR, fMul(B, fT(0, 0.16, 0)), st) : null });
    const coreF = fMul(B, fT(SP.coreP[0], SP.coreP[1], 0));
    let coreK = 0.75 + 0.25 * Math.sin(t * (st >= 2 ? 6 : 3));
    if (crit && !red) coreK *= hash(Math.floor(t * 6), 3) > 0.3 ? 1 : 0.35;
    add(S.core, coreF, { emit: 'core', emitK: coreK, bias: -0.03 });
    info.coreW = coreF.o; info.coreK = coreK;
    if (S.chel) for (const z of [0.09, -0.09]) add(S.chel, fMul(B, fT(1.16, -0.1, z)));
    // ---- legs (2-bone IK; feet planted in the world by the gait)
    qb = null;
    const nL = SP.legs.length;
    info.feet = [];
    for (let sd = 0; sd < 2; sd++) {
      const sg = sd ? -1 : 1;
      for (let li = 0; li < nL; li++) {
        const L = SP.legs[li];
        const hip = fPt(B, L.hx, SP.hipY, sg * L.hz);
        const broken = SP === SPEC.boss && st >= 2 && sd === 0 && li === 3;
        let foot = footAt(SP, li, sd, s, root, m, P, t);
        if (broken) foot = vmad(vlerp(foot, hip, 0.25), up, 0.16 * m + 0.03 * m * Math.sin(t * 2.3));
        if (s.legLift && s.legLift[sd * nL + li]) foot = vmad(foot, up, s.legLift[sd * nL + li] * m);
        const pole = vnorm(vadd(vadd(vmul(up, 1.5), vmul(side, sg * 0.75)), vmul(fwd, li < nL / 2 ? 0.25 : -0.25)));
        const K = ik3(hip, foot, Lf * m, Lt * m, pole);
        const fF = fAxis(hip, vsub(K.knee, hip), pole, m), tF = fAxis(K.knee, vsub(K.end, K.knee), pole, m);
        info.parts['femur' + sd + li] = fF;
        add(S.femur, fF);
        if (SP.knees) add(S.knee, fAxis(K.knee, vsub(K.end, K.knee), pole, m), { bias: 0.01 });
        add(broken ? S.tibiaB : S.tibia, tF, broken ? { after: (ctx, RR) => decalStump(ctx, RR, tF, Lt * 0.5) } : null);
        if (broken) { info.fx.push({ k: 'spark', p: fPt(tF, Lt * 0.5, 0, 0), n: vnorm(vadd(up, vmul(side, sg))), seed: 11, s: m }); info.fx.push({ k: 'fire', p: hip, n: vmul(side, sg), seed: 5, s: m * 0.8 }); }
        info.feet.push(K.end);
      }
    }
    // ---- claws (pedipalps)
    info.claws = [];
    for (let sd = 0; sd < 2; sd++) {
      const sg = sd ? -1 : 1;
      const cp = sd ? 'clawR_' : 'clawL_';
      let C = CLAW.rest;
      C = mixClaw(C, 'guard', P.guard); C = mixClaw(C, 'thrust', P.thrust); C = mixClaw(C, 'spread', P.spread); C = mixClaw(C, 'present', P.present);
      if (s.claw && s.claw[sd]) C = { h: s.claw[sd].h || C.h, d: s.claw[sd].d || C.d, roll: s.claw[sd].roll == null ? C.roll : s.claw[sd].roll };
      const sh = fPt(B, 0.95, -0.03, sg * 0.3), hand = fPt(B, C.h[0], C.h[1], sg * C.h[2]);
      const pole = vnorm(fVec(B, -0.3, 0.75, sg * 0.75));
      const K = ik3(sh, hand, 0.55 * m, 0.5 * m, pole);
      const A1 = fAxis(sh, vsub(K.knee, sh), pole, m), A2 = fAxis(K.knee, vsub(K.end, K.knee), pole, m);
      bone(cp + 'arm1', A1); add(S.arm1, A1);
      bone(cp + 'arm2', A2); add(S.arm2, A2);
      const dW = vnorm(fVec(B, C.d[0], C.d[1], sg * C.d[2]));
      const bu = vnorm(fVec(B, 0, 1, 0)), bc = vnorm(fVec(B, 0, 0, 1));
      const upH = vnorm(vadd(vmul(bu, Math.cos(C.roll)), vmul(bc, sg * Math.sin(C.roll))));
      const H = fAxis(K.end, dW, upH, m);
      info.parts['hand' + sd] = H;
      bone(cp + 'hand', H);
      const hidePalm = mega || (s.gaunt && s.gaunt[sd] >= 1);
      if (!hidePalm) add(S.palm, H, st >= 1 && sd === 0 ? { after: (ctx, RR) => decalDent(ctx, RR, H, st) } : null);
      const op1 = P.open[sd];
      const fFx = fMul(H, fRZ(0.57, 0.09, 0, 0.05 - 0.08 * op1)), fMv = fMul(H, fRZ(0.54, -0.1, 0, -0.85 * op1));
      bone(cp + 'fingerF', fFx); add(S.fingF, fFx);
      const brokenF = SP === SPEC.boss && st >= 2 && sd === 1;
      bone(cp + 'fingerM', fMv); add(brokenF ? S.fingMb : S.fingM, fMv);
      if (brokenF) info.fx.push({ k: 'smoke', p: fPt(fMv, 0.23, 0.02, 0), n: vnorm(fVec(H, 0, 1, 0)), seed: 9, s: m * 0.7 });
      info.claws.push({ tip: fPt(fFx, 0.55, -0.1, 0), hand: H, dir: dW });
    }
    // ---- tail(s): each segment (its spike) and the telson (its barb) a bone, the second tail's 'tail_2...'
    const tails = [];
    const nT = mega || P.split > 0 ? 2 : 1;
    for (let k = 0; k < nT; k++) {
      const addK = R && (k === 0 || mega || s.tail2) ? add : null;
      const spl = mega ? 1 : P.split, zoff = (k ? -0.2 : 0.2) * spl, lamOff = (k ? -0.22 : 0.22) * spl, roll = (k ? -0.42 : 0.42) * spl;
      const lamK = k ? -P.lam * 0.8 + 0.05 * Math.sin(t * 1.1) : P.lam;
      tails.push(addTail(addK, S, SP, B, P, zoff, lamOff + lamK, m, st, info, k, t, roll, bone));
    }
    info.tails = tails;
    info.sting = tails[0].tip;
    // ---- TWINSTING armour on its sockets (all of it for the mega; the locked ones in the fusion)
    if (R && (mega || s.armour)) {
      for (const A of armourList(info).concat(flankList(info))) {
        const on = mega ? 1 : s.armour[A.id];
        if (!on) continue;
        // the greaves ride the legs (none); the gauntlets the hands; the crest blades plates 0-2 (3: the body's); the
        // crown and the flank shields the body
        const ci = A.grp === 'crest' ? +A.id.slice(1) : -1;
        qb = A.grp === 'greave' ? null : A.grp === 'gaunt' ? (A.id === 'G0' ? 'clawL_hand' : 'clawR_hand')
          : ci >= 0 && ci < 3 ? (hang && ci === 2 ? 'body_plate2half' : 'body_plate' + ci) : 'body';
        for (const it of A.items) add(it[0], it[1] ? fMul(A.F, it[1]) : A.F, { bias: A.grp === 'gaunt' ? (it[0] === S.gaunt ? 0.05 : 0.07) : A.grp === 'greave' ? 0.03 : 0.003 });
      }
      qb = 'tail_2seg0';
      if (tails[1] && (mega || s.armour.collar)) add(S.collar, tails[1].segs[0], { bias: 0.01 });
    }
    // ---- eyes (emissive), as custom depth-sorted items
    const eyeCol = crit && !red && hash(Math.floor(t * 6), 7) < 0.3 ? null : s.phase === 3 ? [255, 84, 64] : s.phase === 2 ? [255, 196, 64] : [96, 240, 255];
    const eyes = [[0.98, 0.29, 0.075, 0.35, 1, 0.2], [1.12, 0.12, 0.29, 0.5, 0.3, 1], [1.06, 0.14, 0.33, 0.3, 0.3, 1]];
    if (R && eyeCol) {
      for (const e of eyes) for (const sg of [1, -1]) {
        const p = fPt(B, e[0], e[1], sg * e[2]), n = vnorm(fVec(B, e[3], e[4], sg * e[5]));
        const vis = vdot(n, vnorm(vsub(R.cam.P, p)));
        if (vis <= 0.05) continue;
        rCustom(R, vzOf(R.cam, p) + 0.02, (ctx) => {
          const q = P2(R.cam, p), r = Math.max(1.2, 0.045 * m * R.cam.k * fOf(R.cam, p)) * (e[0] < 1 ? 1.25 : 0.9);
          ctx.globalAlpha = (op.alpha) * c01(vis * 2);
          star4(ctx, q[0], q[1], r * 1.5, r * 0.55, rgbS(eyeCol));
          ctx.fillStyle = rgbS(mixC(eyeCol, [255, 255, 255], 0.55)); ctx.fillRect(q[0] - r * 0.3, q[1] - r * 0.3, r * 0.6, r * 0.6);
        });
      }
    }
    info.eyeCol = eyeCol;
    // ---- damage anchors at stage 3: the tail base burns too
    if (st >= 2) info.fx.push({ k: 'smoke', p: fPt(B, -1.0, 0.2, 0.2), n: vnorm(fVec(B, -0.3, 1, 0.4)), seed: 4, s: m * 0.8 });
    if (st >= 3) {
      info.fx.push({ k: 'fire', p: fPt(B, -0.95, 0.24, -0.25), n: vnorm(fVec(B, 0, 1, -0.5)), seed: 8, s: m * 0.9 });
      info.fx.push({ k: 'spark', p: fPt(B, 0.75, 0.22, 0.3), n: vnorm(fVec(B, 0.2, 1, 0.6)), seed: 13, s: m });
    }
    // ---- screen info
    const k = cam.k;
    const cS = P2(cam, info.coreW);
    info.core = { x: cS[0], y: cS[1], r: SP.coreR * m * k * fOf(cam, info.coreW) * 1.15 };
    const hS = P2(cam, fPt(B, 0.9, 0.2, 0));
    info.head = { x: hS[0], y: hS[1] };
    const bS = P2(cam, fPt(B, -0.25, 0.32, 0));
    info.bodyS = { x: bS[0], y: bS[1] };
    info.bellyW = fPt(B, -0.2, -0.3, 0);
    const tS = P2(cam, info.sting);
    info.sting = { x: tS[0], y: tS[1], w: info.sting };
    const rootS = P2(cam, root.o);
    info.rootS = { x: rootS[0], y: rootS[1] };
    const top = P2(cam, tails[0].top);
    info.top = Math.min(top[1], P2(cam, fPt(B, 0, 0.35, 0))[1]);
    info.K = m * k;
    return info;
  }

  function footAt(SP, li, sd, s, root, m, P, t) {
    const L = SP.legs[li], sg = sd ? -1 : 1;
    const spread = 1 + 0.12 * P.crouch + (P.fly ? 0.12 : 0) + 0.06 * P.rear;
    const fx = L.fx * (P.fly ? 1.05 : 1), fy = P.fly ? 0.3 : 0, fz = sg * L.fz * spread;
    if (typeof s.rootAt !== 'function' || P.fly) return fPt(root, fx, fy, fz);
    const g = s.gaitHz || 2.5, beta = 0.62;
    const ph = frac(t * g + SP.gait[sd][li]);
    const t0 = t - ph / g, tm = t0 + beta / (2 * g);
    const RF = (tt) => { const r = s.rootAt(tt); return frameFU(r.o, r.F, r.U, m); };
    if (ph < beta) return fPt(RF(tm), fx, fy, fz);
    const q = (ph - beta) / (1 - beta);
    const a = fPt(RF(tm), fx, fy, fz), b = fPt(RF(tm + 1 / g), fx, fy, fz);
    const d = vlen(vsub(b, a)), lift = Math.min(0.32 * m, d * 0.9);
    return vmad(vlerp(a, b, sm(q)), vnorm(root.b), lift * Math.sin(Math.PI * q));
  }

  // the tail chain in the body's sagittal plane, swung sideways by lam (a real 3D curve)
  function addTail(add, S, SP, B, P, zoff, lam, m, st, info, which, t, roll, bone) {
    const n = SP.tailN, TL = SP.tailL;
    const cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
    const rx = (v) => [v[0], v[1] * cr - v[2] * sr, v[1] * sr + v[2] * cr];     // tilt the tail's plane outward (twin tails: a V)
    let a0 = P.tail[0], C = P.tail[1], d = P.tail[2];
    let lamA = lam;
    const aimP = P.aim2 ? P.aim2[which] || P.aim2[0] : P.aim;
    if (aimP && P.aimK > 0) {
      const base = fPt(B, SP.tailBase[0], SP.tailBase[1] + 0.9, zoff);
      const loc = fInv(B, aimP), b0 = fInv(B, base);
      const dx = loc[0] - b0[0], dy = loc[1] - b0[1], dz = loc[2] - b0[2];
      const la = clamp(Math.atan2(-dz, Math.abs(dx) + 0.6), -0.7, 0.7);
      const phi = clamp(Math.atan2(dy, dx * Math.cos(la) - dz * Math.sin(la)) / DEG, -50, 115);
      const aimT = [112, 112 - (phi + 85), -20];
      a0 = lerp(a0, aimT[0], P.aimK); C = lerp(C, aimT[1], P.aimK); d = lerp(d, aimT[2], P.aimK); lamA = lerp(lam, la, P.aimK);
    }
    let p = [SP.tailBase[0], SP.tailBase[1], zoff];
    const out = { segs: [], top: null };
    let best = null;
    for (let i = 0; i <= n; i++) {
      const th = (i < n ? a0 - (C * i) / (n - 1) : a0 - C + d) * DEG;
      const la = lamA * (0.4 + (0.6 * i) / n) + 0.05 * Math.sin(t * 1.7 - i * 0.6) * (1 - 0.6 * (st === 0 ? 0 : 0));
      const ct = Math.cos(th), sn = Math.sin(th), cl = Math.cos(la), sl = Math.sin(la);
      const dirL = rx([ct * cl, sn, -ct * sl]), upL = rx([-sn * cl, ct, sn * sl]);
      const pw = fPt(B, p[0], p[1], p[2]), F = fAxis(pw, fVec(B, dirL[0], dirL[1], dirL[2]), fVec(B, upL[0], upL[1], upL[2]), m);
      out.segs.push(F);
      if (bone) bone((which ? 'tail_2' : 'tail_') + (i < n ? 'seg' + i : 'telson'), F);
      if (i < n) {
        if (add) add(S.tseg[Math.min(i, S.tseg.length - 1)], F);
        const snapped = st >= 2 && i === 2 && which === 0 && SP === SPEC.boss;
        if (add && !snapped) add(S.spike, fAxis(fPt(F, TL[i] * 0.5, 0.13, 0), F.b, vmul(F.a, -1), m * (0.8 + 0.12 * i)), { bias: -0.002 });
        if (snapped && add) info.fx.push({ k: 'spark', p: fPt(F, TL[i] * 0.5, 0.15, 0), n: vnorm(F.b), seed: 21, s: m * 0.7 });
        p = vadd(p, vmul(dirL, TL[i]));
      } else {
        if (add) add(S.telson, F);
        const thb = th - 65 * DEG, cb = Math.cos(thb), sb = Math.sin(thb);
        const bd = rx([cb * cl, sb, -cb * sl]), bu = rx([-sb * cl, cb, sb * sl]);
        const bF = fAxis(fPt(F, 0.4, -0.05, 0), fVec(B, bd[0], bd[1], bd[2]), fVec(B, bu[0], bu[1], bu[2]), m);
        if (add) add(S.barb, bF);
        out.tip = fPt(bF, 0.3, -0.05, 0); out.barb = bF; out.telson = F;
      }
      const tp = fPt(F, 0, 0.16, 0);
      if (!best || tp[1] > best[1]) best = tp;
    }
    out.top = best;
    return out;
  }

  // ---- damage decals (drawn right after their part, in its 3D frame) ---------------------------
  function facing(cam, F, ln, lp) {
    const n = vnorm(fVec(F, ln[0], ln[1], ln[2])), p = fPt(F, lp[0], lp[1], lp[2]);
    return vdot(n, vsub(cam.P, p));
  }
  function strokeLocal(ctx, cam, F, pts, col, lw) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) { const q = P2(cam, fPt(F, pts[i][0], pts[i][1], pts[i][2])); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
  }
  // ridge plate top facet height at z (plate half width w, ridge height h)
  const ridgeY = (z, w, h) => { const a = Math.abs(z); return a <= 0.74 * w ? h - (0.45 * h * a) / (0.74 * w) : (0.55 * h * (w - a)) / (0.26 * w); };
  function decalPlate(ctx, R, F, kind, i, w) {
    const cam = R.cam, h = 0.155, lw = Math.max(0.8, 0.014 * F.m * cam.k);
    for (const sg of [1, -1]) {
      const ln = [0, 0.74 * w, sg * 0.45 * h];
      if (facing(cam, F, ln, [0, ridgeY(0.3 * w, w, h), sg * 0.3 * w]) <= 0) continue;
      const P = (x, z) => [x, ridgeY(z, w, h) + 0.004, sg * z];
      if (kind === 'scuff') {
        strokeLocal(ctx, cam, F, [P(-0.12, 0.18), P(0.06, 0.26)], 'rgba(90,40,10,0.55)', lw);
        strokeLocal(ctx, cam, F, [P(-0.05, 0.12), P(0.1, 0.2)], 'rgba(255,236,190,0.35)', lw * 0.8);
      } else if (kind === 'crack') {
        const pts = [P(-0.2, 0.06), P(-0.08, 0.2), P(0.02, 0.14), P(0.12, 0.32), P(0.2, 0.36)];
        strokeLocal(ctx, cam, F, pts, 'rgba(40,14,4,0.85)', lw * 2.2);
        strokeLocal(ctx, cam, F, pts, 'rgba(255,240,205,0.85)', lw * 0.9);
        strokeLocal(ctx, cam, F, [P(-0.08, 0.2), P(-0.14, 0.36)], 'rgba(255,240,205,0.7)', lw * 0.7);
      } else if (kind === 'scorch') {
        const ring = [];
        for (let k = 0; k < 9; k++) { const a = (k / 9) * TAU; ring.push(P(Math.cos(a) * 0.13, 0.28 + Math.sin(a) * 0.12 * (0.8 + 0.3 * hash(k, i)))); }
        ctx.beginPath();
        ring.forEach((p, k) => { const q = P2(cam, fPt(F, p[0], p[1], p[2])); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); });
        ctx.closePath(); ctx.fillStyle = 'rgba(16,8,10,0.55)'; ctx.fill();
      }
    }
  }
  function decalHead(ctx, R, F, st) {
    const cam = R.cam, lw = Math.max(0.8, 0.014 * F.m * cam.k);
    if (facing(cam, F, [0, 1, 0.4], [0.8, 0.12, 0.2]) > 0) {
      strokeLocal(ctx, cam, F, [[0.62, 0.12, 0.16], [0.8, 0.11, 0.26]], 'rgba(90,40,10,0.55)', lw);
      if (st >= 2) {
        strokeLocal(ctx, cam, F, [[0.55, 0.12, 0.05], [0.7, 0.12, 0.18], [0.78, 0.11, 0.13], [0.95, 0.1, 0.25]], 'rgba(40,14,4,0.85)', lw * 2);
        strokeLocal(ctx, cam, F, [[0.55, 0.12, 0.05], [0.7, 0.12, 0.18], [0.78, 0.11, 0.13], [0.95, 0.1, 0.25]], 'rgba(255,240,205,0.8)', lw * 0.8);
      }
    }
  }
  function decalDent(ctx, R, H, st) {
    const cam = R.cam;
    if (facing(cam, H, [0, 1, 0], [0.3, 0.245, 0]) <= 0) return;
    const D = fMul(H, fT(0.3, 0.245, 0.04));
    poly(ctx, planeDisc(cam, D, 0, 0, 0.07, 0.055, 12), 'rgba(40,14,6,0.6)');
    poly(ctx, planeDisc(cam, D, 0.012, -0.008, 0.045, 0.035, 10), 'rgba(255,230,170,0.35)');
    if (st >= 2) { const D2 = fMul(H, fT(0.15, 0.235, -0.05)); poly(ctx, planeDisc(cam, D2, 0, 0, 0.05, 0.04, 10), 'rgba(40,14,6,0.6)'); }
  }
  function decalStump(ctx, R, F, x) {
    const q = P2(R.cam, fPt(F, x, 0, 0)), r = Math.max(1.5, 0.05 * F.m * R.cam.k);
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, q[0], q[1], r * 3, [255, 140, 50], 0.6);
  }
  function decalInner(ctx, R, F, t, st, red) {
    const cam = R.cam, lw = Math.max(1, 0.02 * F.m * cam.k);
    // exposed ribs and glowing heat lines in the gap
    if (facing(cam, F, [0, 1, 0], [0, 0.05, 0]) <= 0) return;
    // a dark hole where the plate was: torn edges, brass ribs, a glowing cable bundle
    const hole = [];
    for (let k = 0; k < 10; k++) { const a = (k / 10) * TAU, j = 0.78 + 0.22 * hash(k, 5); hole.push([Math.cos(a) * 0.23 * j, 0.056, Math.sin(a) * 0.5 * j]); }
    ctx.beginPath(); hole.forEach((p, k) => { const q = P2(cam, fPt(F, p[0], p[1], p[2])); k ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath();
    ctx.fillStyle = 'rgba(10,6,14,0.92)'; ctx.fill(); ctx.strokeStyle = 'rgba(255,214,140,0.55)'; ctx.lineWidth = lw * 0.8; ctx.stroke();
    for (const z of [-0.3, -0.1, 0.1, 0.3]) strokeLocal(ctx, cam, F, [[-0.17, 0.058, z], [0.17, 0.058, z * 0.9]], 'rgba(176,130,60,0.95)', lw * 1.3);
    const heat = st >= 3 ? 0.75 + 0.25 * Math.sin(t * 2 * Math.PI) : st >= 2 ? 0.85 : 0.65;
    const col = st >= 3 ? [255, 90, 60] : [255, 150, 60];
    strokeLocal(ctx, cam, F, [[-0.18, 0.06, -0.2], [-0.04, 0.06, 0.0], [0.08, 0.06, -0.06], [0.18, 0.06, 0.18]], rgbS(col, heat), lw * 1.6);
    strokeLocal(ctx, cam, F, [[-0.16, 0.06, 0.25], [-0.02, 0.06, 0.12], [0.14, 0.06, 0.3]], rgbS(col, heat * 0.8), lw * 1.1);
    const q = P2(cam, fPt(F, 0, 0.05, 0));
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, q[0], q[1], 0.36 * F.m * cam.k, st >= 3 ? [255, 70, 50] : [255, 130, 50], 0.5 * heat);
  }

  // ---- after the body: glows, sparks, thin smoke, small fires -----------------------------------
  function paintFx(ctx, cam, info, s, alpha) {
    const t = isFinite(s.t) ? +s.t : 0, red = !!s.reduced, k = cam.k;
    ctx.save();
    ctx.globalAlpha = alpha;
    // the core: glows through its plate, brighter when the plate opens (double damage)
    const cw = info.coreW, cq = P2(cam, cw), cr = info.core.r;
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, cq[0], cq[1], cr * (2.2 + 1.6 * info.P.plateOpen), [80, 230, 255], (0.28 + 0.4 * info.P.plateOpen) * info.coreK);
    if (s.charge > 0) { const q = P2(cam, info.sting.w); glow(ctx, q[0], q[1], info.K * (0.25 + 0.5 * s.charge), [255, 70, 200], 0.65 * s.charge); }
    if (s.surge > 0) for (const f of info.feet) { const q = P2(cam, f); glow(ctx, q[0], q[1], info.K * 0.35, [255, 190, 70], 0.4 * s.surge); }
    ctx.globalCompositeOperation = 'source-over';
    for (const e of info.fx) {
      const p = P2(cam, e.p), f = fOf(cam, e.p), sc = e.s * k * f;
      const vis = vdot(vnorm(e.n), vnorm(vsub(cam.P, e.p)));
      if (e.k === 'smoke') {
        // thin, rising, never more than ~1.3 boss units: it never hides the play area
        for (let i = 0; i < 5; i++) {
          const a = frac(t * (red ? 0.28 : 0.5) + i / 5 + e.seed * 0.17);
          const x = p[0] + Math.sin(a * 3 + e.seed + i) * sc * 0.12 + a * sc * 0.25, y = p[1] - a * sc * 1.35;
          puff(ctx, x, y, sc * (0.08 + 0.26 * a), e.seed + i, [118, 110, 128], 0.4 * Math.min(1, a * 5) * (1 - a));
        }
      } else if (e.k === 'fire' && vis > -0.15) {
        // a small fire: three layered tongues that sway and lick upward, embers above
        const fl = red ? 0.85 : 0.78 + 0.22 * Math.sin(t * 11 + e.seed) * Math.sin(t * 6.3 + e.seed * 2);
        const hgt = sc * 0.36 * fl, wd = sc * 0.2;
        ctx.globalCompositeOperation = 'screen';
        glow(ctx, p[0], p[1] - hgt * 0.35, sc * 0.45, [255, 120, 40], 0.42 * fl);
        ctx.globalCompositeOperation = 'source-over';
        const tongue = (x0, w0, h0, sway, col, a) => {
          ctx.beginPath(); ctx.moveTo(x0 - w0 / 2, p[1]);
          ctx.bezierCurveTo(x0 - w0 * 0.62, p[1] - h0 * 0.42, x0 - w0 * 0.12 + sway * 0.5, p[1] - h0 * 0.72, x0 + sway, p[1] - h0);
          ctx.bezierCurveTo(x0 + w0 * 0.16 + sway * 0.5, p[1] - h0 * 0.7, x0 + w0 * 0.62, p[1] - h0 * 0.4, x0 + w0 / 2, p[1]);
          ctx.quadraticCurveTo(x0, p[1] + w0 * 0.3, x0 - w0 / 2, p[1]); ctx.closePath(); ctx.fillStyle = rgbS(col, a); ctx.fill();
        };
        const sw = (k2) => (red ? 0 : Math.sin(t * 7 + e.seed + k2) * wd * 0.35);
        tongue(p[0] - wd * 0.25, wd * 0.7, hgt * 0.7 * (0.9 + 0.1 * Math.sin(t * 13 + e.seed)), sw(2), [235, 86, 30], 0.9);
        tongue(p[0] + wd * 0.22, wd * 0.62, hgt * 0.62 * (0.9 + 0.1 * Math.sin(t * 15 + e.seed * 3)), sw(4), [235, 86, 30], 0.9);
        tongue(p[0], wd, hgt, sw(0), [255, 128, 36], 0.95);
        tongue(p[0], wd * 0.62, hgt * 0.66, sw(1) * 0.7, [255, 182, 64], 0.95);
        tongue(p[0], wd * 0.3, hgt * 0.36, sw(3) * 0.4, [255, 232, 150], 0.95);
        if (!red) for (let j = 0; j < 3; j++) { const a = frac(t * 0.9 + j / 3 + e.seed * 0.13), z = Math.max(1, sc * 0.025); ctx.fillStyle = rgbS([255, 170, 70], 0.9 * (1 - a)); ctx.fillRect(p[0] + Math.sin(a * 5 + j * 2 + e.seed) * wd * 0.5, p[1] - hgt * (0.8 + a * 1.4), z, z); }
      } else if (e.k === 'spark' && vis > 0 && !red) {
        // short arcs, at most twice a second, each a small spark (never a screen flash)
        const ph = frac(t * 1.7 + e.seed * 0.31);
        if (ph < 0.16) {
          const q = ph / 0.16, b = Math.floor(t * 1.7 + e.seed * 0.31);
          ctx.strokeStyle = 'rgba(190,240,255,' + (0.9 * (1 - q)).toFixed(3) + ')'; ctx.lineWidth = Math.max(1, sc * 0.02);
          ctx.beginPath(); ctx.moveTo(p[0], p[1]);
          let x = p[0], y = p[1];
          for (let j = 0; j < 4; j++) { x += (hash(b, j, e.seed) - 0.5) * sc * 0.18; y -= hash(b, j + 9, e.seed) * sc * 0.08; ctx.lineTo(x, y); }
          ctx.stroke();
          for (let j = 0; j < 5; j++) {
            const an = -Math.PI / 2 + (hash(b, j, 3) - 0.5) * 2.2, d = sc * (0.08 + 0.3 * q) * (0.5 + hash(b, j, 4));
            ctx.fillStyle = 'rgba(255,214,120,' + (1 - q).toFixed(3) + ')';
            const xx = p[0] + Math.cos(an) * d, yy = p[1] + Math.sin(an) * d + q * q * sc * 0.25, z = Math.max(1, sc * 0.022);
            ctx.fillRect(xx - z / 2, yy - z / 2, z, z);
          }
        }
      }
    }
    // critical: slow red emergency pulse around the core (no strobe)
    if (info.st >= 3) {
      ctx.globalCompositeOperation = 'screen';
      glow(ctx, cq[0], cq[1], info.K * 0.9, [255, 40, 40], 0.18 + 0.12 * Math.sin(t * TAU * 0.9));
    }
    ctx.restore();
  }

  // ---- the three draw entry points ---------------------------------------------------------------
  function camFor(s) {
    if (s.cam) return s.cam;
    return makeCam(isFinite(s.x) ? +s.x : 0, isFinite(s.groundY) ? +s.groundY : 0, Math.max(1, isFinite(s.u) ? +s.u : 30) * BK);
  }
  function drawRig(ctx, s, SP) {
    s = s || {};
    const cam = camFor(s);
    const R = R3(cam, s.haze || 0);
    const info = buildRig(R, s, SP, cam);
    // (Plan C task C10, edit e) s.qaPart: only that part's solid pixels, in its own frame (qaDraw); (ruling C10-N13
    // 1.8) s.qaBone: each bone's own, in the world (qaBones)
    if (s.qaPart) return qaDraw(ctx, s, R, info, cam);
    if (s.qaBone) return qaBones(ctx, s, R, info, cam);
    const alpha = s.alpha == null ? 1 : c01(+s.alpha);
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    // contact shadow on the surface it stands on; it stretches and fades with height
    if (!s.noShadow) {
      const m = info.m, hgt = s.shadowH > 0 ? +s.shadowH : 0;
      const sf = s.shadowAt ? frameFU(s.shadowAt, info.root.a, [0, 1, 0], m) : info.root;
      const lp = vortho(LIGHT, vnorm(sf.b)), lo = fInv(sf, vmad(s.shadowAt || info.root.o, lp, -(hgt + 0.4) * 0.35 * m));
      const sc = 1 + hgt * 0.35, a = alpha * 0.85 / (1 + hgt * 0.9);
      softShadow(ctx, cam, sf, lo[0] - 0.1, lo[2], 1.55 * sc, 0.95 * sc, a);
      if (!hgt) for (const f of info.feet) {
        const lf = fInv(sf, f);
        if (Math.abs(lf[1]) < 0.12) poly(ctx, planeDisc(cam, sf, lf[0], lf[2], 0.09, 0.06, 10), 'rgba(6,3,14,' + (0.4 * alpha).toFixed(3) + ')');
      }
    }
    if (typeof s.extra === 'function') s.extra(R, info);
    rFlush(ctx, R);
    paintFx(ctx, cam, info, s, alpha);
    ctx.restore();
    return info;
  }
  function drawBoss(ctx, s) {
    return drawRig(ctx, s, SPEC.boss);
  }
  function drawMinion(ctx, s) {
    s = Object.assign({}, s || {});
    const pop = s.pop == null ? 1 : c01(+s.pop);
    if (pop <= 0.01) return null;
    s.scale = (s.scale > 0 ? +s.scale : 1) * (0.35 + 0.65 * eBack(pop));
    s.hp = 1; s.mega = false;
    return drawRig(ctx, s, SPEC.mini);
  }
  function drawMega(ctx, s) {
    s = Object.assign({}, s || {});
    s.mega = true; s.megaScale = 2; s.split = 1;
    return drawRig(ctx, s, SPEC.boss);
  }
  // TWINSTING armour: every piece has a socket on the posed rig (a frame that moves
  // with its bone), so the same list drives drawMega and the fusion's locked parts
  const LOC = (o, dir, upH) => fAxis(o, dir, upH, 1);
  function armourList(info) {
    const S = set0(), L = [], B = info.B;
    for (let sd = 0; sd < 2; sd++) for (let li = 0; li < 4; li++) {
      const fF = info.parts['femur' + sd + li];
      if (fF) L.push({ id: 'g' + sd + li, grp: 'greave', F: fMul(fF, fT(0.03, 0, 0)), items: [[S.greave, null], [S.spur, null]], r: 0.3 });
    }
    for (let sd = 0; sd < 2; sd++) {
      const H = info.parts['hand' + sd];
      if (H) L.push({ id: 'G' + sd, grp: 'gaunt', F: H, items: [[S.gaunt, null], [S.barrel, fT(0, 0.24, 0)], [S.fin, fT(0.16, 0.32, 0)]], r: 0.6 });
    }
    for (let i = 0; i < 4; i++) { const F = info.parts['plate' + i]; if (F) L.push({ id: 'c' + i, grp: 'crest', F: fMul(F, fT(0.02, 0.14, 0)), items: [[S.crest, null]], r: 0.3 }); }
    L.push({ id: 'K', grp: 'crown', F: fMul(B, fT(0.8, 0.27, 0)), r: 0.3, items: [
      [S.crownC, LOC([0, 0, 0], [0.12, 1, 0], [-1, 0, 0])],
      [S.crownS, LOC([-0.04, 0, 0.13], [-0.05, 0.8, 0.6], [-1, 0, 0])],
      [S.crownS, LOC([-0.04, 0, -0.13], [-0.05, 0.8, -0.6], [-1, 0, 0])]] });
    return L;
  }
  function heightPx(s) { return 2.6 * BK * (s && s.u > 0 ? +s.u : 30) * sizeMul(s && s.size) * (s && s.scale > 0 ? +s.scale : 1); }
  function coreAt(s) { const cam = camFor(s || {}); return buildRig(null, s || {}, SPEC.boss, cam).core; }
  function coreAtMega(s) { const q = Object.assign({}, s || {}, { mega: true, megaScale: 2, split: 1 }); return buildRig(null, q, SPEC.boss, camFor(q)).core; }
  // (Plan C task C10, edit e; rulings C9-F4, C10-N4, C10-N13 1.8) s.qaPart 'body' | 'tail' | 'clawL' | 'clawR':
  // draw and drawMega draw only that part's solid pixels (no contact shadow, eyes, glints, damage decals, smoke,
  // sparks, fire or s.extra: a hit volume is what a shell can strike), so tools/worldboss/hitshapes.mjs can see
  // each part on its own. buildRig tags every item with its bone (qb; public/wb/boss-script.js BONES.scorpion),
  // and a bone belongs to the part its id starts with: the claws (sd 0 clawL, sd 1 clawR) with their arm, palm
  // and fingers and the mega form's gauntlet, barrel and fin on that hand; the tail with every tail's segments,
  // spikes, telson and barb (the mega form's second tail and its collar too); the legs and their greaves are
  // drawn only, never a part or hit (the boss script's header); everything else (the body, head, plates, core,
  // chelicerae, the crest blades, the crown and the flank shields) is the body. The part is drawn under the
  // inverse of its frame, the boss script's C9-F4 frame (public/wb/boss-script.js derive): translate by -joint,
  // rotate by -rot, scale by 1 / scale. With s.qaWorld the part is drawn where it stands instead (the c10
  // coverage case). Answers { qa: the frame, near: the facing it drew (-1 left, 1 right) }. Inert unless
  // s.qaPart is set.
  function qbOf(it, id) { it.qb = id; return it; }
  const partOfBone = (id) => id.split('_')[0];
  const nearOf = (info, cam) => (vdot(vnorm(info.root.c), cam.V) >= 0 ? 1 : -1);
  function qaFrame(info, cam, part) {
    const B = info.B;
    let j, e;
    if (part === 'body') { j = B.o; e = fPt(B, 1, 0, 0); }
    else if (part === 'tail') { j = info.tails[0].segs[0].o; e = info.tails[0].tip; }
    else if (part === 'clawL' || part === 'clawR') { const sd = part === 'clawL' ? 0 : 1; j = fPt(B, 0.95, -0.03, (sd ? -1 : 1) * 0.3); e = info.claws[sd].tip; }
    else throw new RangeError('scorpion qaPart: body, tail, clawL or clawR, not ' + String(part));
    const o = P2(cam, j), b = P2(cam, e);
    return { x: o[0], y: o[1], rot: Math.atan2(b[1] - o[1], b[0] - o[0]), scale: fOf(cam, j), near: nearOf(info, cam) };
  }
  // a qa pass's items: the rig's meshes of the bones wanted (keep(id)), without their decals; no custom item (the
  // eyes) and nothing of the legs
  const qaItems = (R, keep) => R.items.filter((it) => !it.k && it.qb && keep(it.qb)).map((it) => (it.opt.after ? Object.assign({}, it, { opt: Object.assign({}, it.opt, { after: null }) }) : it));
  // paints items as rFlush does (depth-sorted, flat-shaded), with no glint (R.qa)
  function qaFlush(ctx, R, items) {
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    rFlush(ctx, { cam: R.cam, items, haze: R.haze, qa: true });
    ctx.restore();
  }
  function qaDraw(ctx, s, R, info, cam) {
    const fr = qaFrame(info, cam, s.qaPart);
    const items = qaItems(R, (id) => partOfBone(id) === s.qaPart);
    ctx.save();
    if (!s.qaWorld) { ctx.scale(1 / fr.scale, 1 / fr.scale); ctx.rotate(-fr.rot); ctx.translate(-fr.x, -fr.y); }
    qaFlush(ctx, R, items);
    ctx.restore();
    return { qa: { x: fr.x, y: fr.y, rot: fr.rot, scale: fr.scale }, near: fr.near };
  }
  // (ruling C10-N13 1.8, A4, A5, A10) s.qaBone: a bone pass. s.qaBone is a bone id (public/wb/boss-script.js
  // BONES.scorpion), drawn alone on ctx; or {boneId: ctx2d}, every bone named drawn on its own context from ONE
  // evaluation of the rig (the others drawn nowhere). It draws in the world, with the qaPart exclusions above,
  // and answers each bone's frame from this module's own math: {m, w, box}. m is the row-major 3 x 4 matrix
  // from the bone's local frame (world units at w = 1: its rig frame's unit axes, a boss unit being k world
  // units) to the camera: X = k x, Y = -k vy and Z = k vz of the camera's proj (so a point lands at (ox + X f,
  // oy + Y f), f = D / max(mn D, D - kz Z), D 16, mn 0.6 / 16, kz = 1 / k: proj's own f); w is null (every
  // piece is drawn point by point); box [x0, y0, z0, x1, y1, z1] is the bone-local bounds of the mesh vertices
  // projected for it, and of nothing else: no effect anchor (a spark's, a smoke's, a muzzle's) is ever a point of
  // a box (ruling C10-N16 (3)). A bone none of whose meshes was queued is null (left out of the map). cam is
  // {ox, oy, D, mn, kz}; near the facing drawn. Inert unless s.qaBone is set: the scene path draws as before.
  function qaM(cam, F) {
    const k = cam.k, cw = cam.cw, sw = cam.sw, ce = cam.ce, se = cam.se, im = 1 / (F.m || 1), o = F.o;
    const C = [[cw, 0, sw], [-sw * se, -ce, cw * se], [-sw * ce, se, cw * ce]];      // rows: X, -vy, vz
    const ax = [vmul(F.a, im), vmul(F.b, im), vmul(F.c, im)], m = [];
    for (const r of C) m.push(vdot(r, ax[0]), vdot(r, ax[1]), vdot(r, ax[2]), k * vdot(r, o));
    return m;
  }
  function qaBones(ctx, s, R, info, cam) {
    const qb = s.qaBone, one = typeof qb === 'string', layers = one ? { [qb]: ctx } : qb;
    if (!layers || typeof layers !== 'object') throw new TypeError('scorpion qaBone: a bone id, or {boneId: ctx2d}');
    const items = qaItems(R, () => true), by = {};
    for (const it of items) (by[it.qb] = by[it.qb] || []).push(it);
    const k = cam.k, out = {};
    for (const id of Object.keys(by)) {
      const F = info.bones[id];
      if (!F) throw new Error('scorpion qaBone: an item of bone ' + id + ' with no frame');
      const im = 1 / (F.m || 1), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const it of by[id]) {
        const G = it.F, v = it.mesh.vf;
        for (let i = 0; i < v.length; i += 3) {
          const x = v[i], y = v[i + 1], z = v[i + 2];
          const d = [G.o[0] + G.a[0] * x + G.b[0] * y + G.c[0] * z - F.o[0], G.o[1] + G.a[1] * x + G.b[1] * y + G.c[1] * z - F.o[1], G.o[2] + G.a[2] * x + G.b[2] * y + G.c[2] * z - F.o[2]];
          const l = [k * im * vdot(d, F.a), k * im * vdot(d, F.b), k * im * vdot(d, F.c)];
          for (let q = 0; q < 3; q++) { if (l[q] < box[q]) box[q] = l[q]; if (l[q] > box[q + 3]) box[q + 3] = l[q]; }
        }
      }
      out[id] = { m: qaM(cam, F), w: null, box };
      if (layers[id]) qaFlush(layers[id], R, by[id]);
    }
    return { qa: one ? out[qb] || null : out, cam: { ox: cam.ox, oy: cam.oy, D: cam.D, mn: 0.6 / cam.D, kz: 1 / k }, near: nearOf(info, cam) };
  }

  // ======================================================================================
  // SCENE KIT  (tanks, shells, markers, crystal shards, lasers, crates, paths, HUD)
  // ======================================================================================
  const SEAT = ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a'];
  const SLOTS_DEF = [0.05, 0.12, 0.272, 0.338, 0.662, 0.728, 0.88, 0.95];
  const TI = () => window.WB_TANK_INFO || { heightPerR: 1.59 };
  const slotsOf = () => { const A = window.WB_ARENAS && window.WB_ARENAS.geode; return A && Array.isArray(A.slots) && A.slots.length >= 8 ? A.slots : SLOTS_DEF; };
  function prefersReduced() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function defGround(w, h) {
    return (x) => { const k = x / w, d = Math.abs(k - 0.5) - 0.062, pl = d <= 0 ? 1 : d >= 0.03 ? 0 : 1 - sm(d / 0.03); return h * (0.75 + 0.01 * Math.sin(k * 13) - 0.075 * pl); };
  }
  function groundFn(w, h, o) {
    const def = defGround(w, h);
    if (typeof o.ground !== 'function') return def;
    return (x) => {
      const xx = clamp(x, 0, w);
      let v = +o.ground(xx / w);
      if (!isFinite(v)) return def(xx);
      if (v > 1.05 && v <= 1.5) return def(xx);
      return v > 1.5 ? v : v * h;
    };
  }
  function neutralStage(ctx, w, h, G) {
    const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#120a24'); g.addColorStop(1, '#2a1748');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    for (const [off, col] of [[0, '#b58cff'], [h * 0.008, '#6a3daf'], [h * 0.05, '#3a1f66'], [h * 0.14, '#24123f']]) {
      ctx.beginPath(); ctx.moveTo(-2, h + 2);
      for (let x = -2; x <= w + 4; x += 4) ctx.lineTo(x, G(x) + off);
      ctx.lineTo(w + 4, h + 2); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    }
  }

  // ---- keyframed root paths (walls, roof, falls): {t, p, F, U, stop, ease, fall} -----------
  function makePath(keys, P) {
    const K = keys.map((k) => {
      const U = vnorm(k.U || [0, 1, 0]), a = vortho(k.F || [1, 0, 0], U), c = vcross(a, U);
      return Object.assign({}, k, { q: qBasis(a, U, c) });
    });
    const n = K.length;
    const at = (i) => { const j = ((i % n) + n) % n, wr = Math.floor(i / n); return { k: K[j], t: K[j].t + wr * P }; };
    const vel = (i) => {
      const c = at(i);
      if (c.k.stop) return [0, 0, 0];
      const a = at(i - 1), b = at(i + 1);
      return vmul(vsub(b.k.p, a.k.p), 1 / Math.max(1e-3, b.t - a.t));
    };
    const V = K.map((_, i) => vel(i));
    return function (tau) {
      const t = wrap(tau, P);
      let i = n - 1;
      for (let j = 0; j < n; j++) if (K[j].t <= t) i = j;
      const A = K[i], j2 = (i + 1) % n, Bk = K[j2], tB = j2 === 0 ? Bk.t + P : Bk.t, tA = A.t;
      const dt = Math.max(1e-3, tB - tA), k = c01((t - tA) / dt);
      let o;
      if (Bk.fall) {
        o = [lerp(A.p[0], Bk.p[0], k), lerp(A.p[1], Bk.p[1], eIn(k * 0.9 + 0.1 * k * k) ), lerp(A.p[2], Bk.p[2], k)];
      } else {
        const h00 = 2 * k * k * k - 3 * k * k + 1, h10 = k * k * k - 2 * k * k + k, h01 = -2 * k * k * k + 3 * k * k, h11 = k * k * k - k * k;
        const va = A.fall ? [0, 0, 0] : V[i], vb = V[j2];
        o = [0, 1, 2].map((c) => h00 * A.p[c] + h10 * dt * va[c] + h01 * Bk.p[c] + h11 * dt * vb[c]);
      }
      const q = qSlerp(A.q, Bk.q, Bk.ease ? sm(k) : k);
      return { o, F: qRot(q, [1, 0, 0]), U: qRot(q, [0, 1, 0]) };
    };
  }

  // ---- tanks and their shells ----------------------------------------------------------------
  function mkTanks(W, list) {
    return list.map((d, i) => ({ x0: d.x * W.w, skin: d.skin, accent: SEAT[i % 4], face: d.face || 0, moves: (d.moves || []).map((m) => [m[0], m[1], m[2] * W.w]), hops: d.hops || [], aim0: d.aim0 || 40, hp: d.hp == null ? 1 : d.hp }));
  }
  function tankX(Tk, lt) { let x = Tk.x0; for (const m of Tk.moves) x += m[2] * sm((lt - m[0]) / (m[1] - m[0])); return x; }
  function tankFace(W, Tk, x) { return Tk.face || (x < W.w * 0.5 ? 1 : -1); }
  function solveShot(W, sh) {
    const Tk = W.tanks[sh.ti], x = tankX(Tk, sh.t0), gy = W.G(x), face = tankFace(W, Tk, x), r = W.r;
    const tilt = window.WB_tankTilt ? window.WB_tankTilt(W.G, x, r, 0) : 0;
    const tg = sh.tgt(sh.t0 + sh.T), g = W.grav;
    let aim = 45, mz = { x, y: gy - W.u }, v = [0, 0];
    for (let it = 0; it < 4; it++) {
      if (window.WB_tankMuzzle) mz = window.WB_tankMuzzle(x, gy, r, { face, aim, tilt });
      v = [(tg[0] - mz.x) / sh.T, (tg[1] - mz.y - 0.5 * g * sh.T * sh.T) / sh.T];
      aim = (Math.atan2(-v[1], v[0] * face) * 180) / Math.PI;
    }
    return { p0: [mz.x, mz.y], v, aim, tg };
  }
  // shot solutions are pure functions of loop time: solved once per frame size, then cached
  function prepShots(W) {
    W.byTank = {};
    for (const sh of W.shots) { if (!sh.sol) sh.sol = solveShot(W, sh); (W.byTank[sh.ti] = W.byTank[sh.ti] || []).push(sh); }
  }
  function aimRecoil(W, ti, lt) {
    const list = W.byTank[ti], Tk = W.tanks[ti];
    if (!list || !list.length) return { aim: Tk.aim0, recoil: 0, since: 9 };
    let next = null, prev = null, dn = 1e9, dp = 1e9;
    for (const sh of list) {
      const until = age(sh.t0, lt, W.P), since = age(lt, sh.t0, W.P);
      if (until < dn) { dn = until; next = sh; }
      if (since < dp) { dp = since; prev = sh; }
    }
    const k = sm(1 - (dn - 0.15) / 1.1);
    return { aim: lerp(prev.sol.aim, next.sol.aim, k), recoil: dp < 0.5 ? 1 - dp / 0.5 : 0, since: dp };
  }
  function drawTanks(W, opt) {
    opt = opt || {};
    const ctx = W.ctx, r = W.r;
    for (let i = 0; i < W.tanks.length; i++) {
      const Tk = W.tanks[i];
      let x = tankX(Tk, W.lt);
      let lift = 0;
      for (const hp of Tk.hops) { const a = age(W.lt, hp[0], W.P); if (a < hp[1]) lift = Math.max(lift, Math.sin((Math.PI * a) / hp[1]) * W.u * 0.35); }
      let gy = W.G(x) - lift;
      const face = tankFace(W, Tk, x);
      const ar = aimRecoil(W, i, W.lt);
      let aim = ar.aim;
      if (opt.hold != null) aim = lerp(aim, face > 0 ? 18 : 162, opt.hold) ;
      let rr = r;
      if (W.camT) { const p = W.camT(x, W.G(x)); x = p[0]; gy = p[1] - lift * p[2]; rr = r * p[2]; }
      const tilt = window.WB_tankTilt ? window.WB_tankTilt(W.G, x, rr, 0) : 0;
      if (window.WB_drawTank) {
        try { window.WB_drawTank(ctx, x, gy, rr, { face, skin: Tk.skin, accent: Tk.accent, aim: face > 0 ? aim : aim, tilt, hp: Tk.hp, recoil: ar.recoil }); } catch (e) { /* tank.js missing */ }
      } else { ctx.fillStyle = '#5d7050'; ctx.fillRect(x - rr * 1.3, gy - rr * 1.4, rr * 2.6, rr * 1.4); }
      if (ar.since < 0.09 && !opt.hold) {
        const sh = W.byTank[i].reduce((m, s2) => (age(W.lt, s2.t0, W.P) < age(W.lt, m.t0, W.P) ? s2 : m));
        const p = sh.sol.p0, an = Math.atan2(sh.sol.v[1], sh.sol.v[0]), k = ar.since / 0.09;
        ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(an);
        const L = r * (1.5 - 0.6 * k), g = ctx.createLinearGradient(0, 0, L, 0);
        g.addColorStop(0, 'rgba(255,236,190,0.95)'); g.addColorStop(0.4, 'rgba(255,190,80,0.7)'); g.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = g; poly(ctx, [0, -r * 0.4, L, 0, 0, r * 0.4]); ctx.fill(); ctx.restore();
      }
    }
  }
  function ordPlayer(ctx, x, y, ang, R) {           // the game's own cannon round (ORD.cannon)
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(-1.05 * R, -0.4 * R); ctx.lineTo(0.25 * R, -0.4 * R);
    ctx.quadraticCurveTo(0.25 * R + R * 0.62, -0.264 * R, 1.25 * R, 0); ctx.quadraticCurveTo(0.25 * R + R * 0.62, 0.264 * R, 0.25 * R, 0.4 * R);
    ctx.lineTo(-1.05 * R, 0.4 * R); ctx.closePath(); ctx.fillStyle = '#aab4c4'; ctx.fill();
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.4 * R, 1.3 * R, 0.2 * R);
    ctx.fillStyle = '#c98a4b'; ctx.fillRect(-0.88 * R, -0.6 * R, 0.44 * R, 1.2 * R);
    ctx.fillStyle = '#7c8698'; ctx.fillRect(-1.18 * R, -1.05 * R, 0.34 * R, 2.1 * R);
    poly(ctx, [0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R], '#ff5a52');
    ctx.restore();
  }
  function drawShells(W) {
    const ctx = W.ctx;
    for (const sh of W.shots) {
      const a = age(W.lt, sh.t0, W.P), S = sh.sol;
      if (a >= sh.T) continue;
      const pos = (tt) => [S.p0[0] + S.v[0] * tt, S.p0[1] + S.v[1] * tt + 0.5 * W.grav * tt * tt];
      for (let k = 5; k >= 1; k--) {
        const tt = a - k * 0.035; if (tt < 0) continue;
        const p = pos(tt), z = Math.max(1.5, W.r * 0.22 * (1 - k / 7));
        ctx.fillStyle = 'rgba(255,224,170,' + (0.5 * (1 - k / 6)).toFixed(3) + ')'; ctx.fillRect(p[0] - z / 2, p[1] - z / 2, z, z);
      }
      const p = pos(a);
      ordPlayer(ctx, p[0], p[1], Math.atan2(S.v[1] + W.grav * a, S.v[0]), Math.max(3, W.r * 0.42));
    }
  }
  function hitSpark(ctx, x, y, a, s, red, weak) {
    if (a < 0 || a > 0.7) return;
    const k = a / 0.7;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, x, y, s * (1.2 + k), weak ? [120, 240, 255] : [255, 210, 150], (red ? 0.4 : 0.8) * (1 - k));
    ctx.restore();
    for (let i = 0; i < 8; i++) {
      const an = (i / 8) * TAU + hash(i, x) * 0.5, l = s * (0.5 + 1.6 * eOut(k));
      ctx.strokeStyle = rgbS(i % 2 ? [255, 210, 63] : [255, 240, 190], 1 - k); ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.beginPath(); ctx.moveTo(x + Math.cos(an) * l * 0.55, y + Math.sin(an) * l * 0.55); ctx.lineTo(x + Math.cos(an) * l, y + Math.sin(an) * l); ctx.stroke();
    }
    if (weak) { ctx.strokeStyle = rgbS([110, 236, 255], 0.9 * (1 - k)); ctx.lineWidth = Math.max(1.5, s * 0.14); ctx.beginPath(); ctx.arc(x, y, s * (0.6 + 2.2 * eOut(k)), 0, TAU); ctx.stroke(); }
  }
  function popTxt(W, x, y, a, txt, col, big, sub) {
    if (a < 0 || a > 1.3) return;
    const px = Math.max(13, W.u * (big ? 0.6 : 0.42)), al = a > 0.9 ? 1 - (a - 0.9) / 0.4 : 1;
    const sc = big && !W.red ? (a < 0.16 ? eOut(a / 0.16) * 1.25 : a < 0.3 ? lerp(1.25, 1, (a - 0.16) / 0.14) : 1) : 1;
    const below = y < W.h * 0.3;
    const yy = below ? y + px * 1.5 + (W.red ? 0.2 : 0.5) * px * eOut(a / 1.3) : Math.max(px * 0.8 + 4, y - px * 0.6 - (W.red ? 0.4 : 1) * px * 1.1 * eOut(a / 1.3));
    W.ctx.save(); W.ctx.translate(x, yy); W.ctx.scale(sc, sc);
    label(W.ctx, txt, 0, 0, px, col, 'center', al, 700);
    if (sub) label(W.ctx, sub, 0, px * 0.95, Math.max(12, px * 0.5), '#e8fbff', 'center', al, 700);
    W.ctx.restore();
  }
  function drawHits(W) {
    for (const sh of W.shots) {
      const a = age(W.lt, sh.t0, W.P) - sh.T;
      if (a < 0 || a > 1.3) continue;
      const p = sh.live ? sh.live(W.lt) : sh.sol.tg, weak = sh.kind === 'weak';
      if (sh.kind === 'minion') continue;
      hitSpark(W.ctx, p[0], p[1], a, Math.max(5, W.u * (weak ? 0.36 : 0.26)), W.red, weak);
      const side = sh.sol.p0[0] < p[0] ? -1 : 1;
      if (weak) popTxt(W, p[0] + side * W.u * 1.3, p[1] - W.u * 0.3, a, 'x2', '#7ff0ff', true, 'WEAK SPOT');
      else popTxt(W, p[0] + side * W.u * 0.7, p[1] - W.u * 0.2, a, '-' + (sh.dmg || 12), '#eaf0ff');
    }
  }

  // ---- warning markers (red, 1.5 s before the hit; a gentle pulse, never a strobe) ------------
  // k runs 0 -> 1 over the 1.5 s warning and reaches 1 at impact; hold (k units) keeps the
  // marker up through a sweep or a spread of impacts, then it fades in about 0.1 s
  function markStrip(W, x0, x1, k, hold) {
    const kE = 1.05 + (hold || 0);
    if (k <= 0 || k >= kE) return;
    const ctx = W.ctx, hgt = W.u * 0.22, al = Math.min(1, k * 6, (kE - k) * 12), pul = W.red ? 0.8 : 0.72 + 0.28 * Math.sin(W.t * TAU * 1.5);
    const top = [], bot = [];
    for (let x = x0; x <= x1 + 0.5; x += 4) { const g = W.G(x); top.push(x, g - hgt); bot.push(x, g + hgt * 0.35); }
    const pts = top.slice(); for (let i = bot.length - 2; i >= 0; i -= 2) pts.push(bot[i], bot[i + 1]);
    ctx.save(); ctx.globalAlpha = al;
    poly(ctx, pts, 'rgba(255,59,48,' + (0.22 * pul).toFixed(3) + ')');
    ctx.strokeStyle = 'rgba(255,90,80,' + (0.85 * pul).toFixed(3) + ')'; ctx.lineWidth = 2; ctx.stroke();
    const xf = lerp(x0, x1, c01(k));
    ctx.beginPath(); ctx.rect(x0, -1e4, xf - x0, 2e4); ctx.clip();
    poly(ctx, pts, 'rgba(255,59,48,0.32)');
    ctx.restore();
    // chevrons along the strip
    ctx.save(); ctx.globalAlpha = al * 0.9; ctx.fillStyle = '#ff5a52';
    const n = Math.max(2, Math.round((x1 - x0) / (W.u * 1.1)));
    for (let i = 0; i < n; i++) { const x = lerp(x0, x1, (i + 0.5) / n), g = W.G(x) - hgt * 0.35, z = hgt * 0.45; poly(ctx, [x - z, g - z * 0.5, x, g + z * 0.5, x + z, g - z * 0.5, x + z, g - z * 1.1, x, g - z * 0.1, x - z, g - z * 1.1], '#ff5a52'); }
    ctx.restore();
  }
  // a circle on the floor, drawn as a real projected ground ring (it foreshortens)
  function markCircle(W, x, R, k, hold) {
    const kE = 1.05 + (hold || 0);
    if (k <= 0 || k >= kE) return;
    const ctx = W.ctx, al = Math.min(1, k * 6, (kE - k) * 12), pul = W.red ? 0.8 : 0.72 + 0.28 * Math.sin(W.t * TAU * 1.5);
    const Fl = frameFU(W.floor(x / W.w, 0), [1, 0, 0], [0, 1, 0], 1);
    ctx.save(); ctx.globalAlpha = al;
    poly(ctx, planeDisc(W.cam, Fl, 0, 0, R, R, 40), 'rgba(255,59,48,' + (0.2 * pul).toFixed(3) + ')');
    ctx.strokeStyle = 'rgba(255,90,80,' + (0.9 * pul).toFixed(3) + ')'; ctx.lineWidth = 2.5; ctx.stroke();
    poly(ctx, planeDisc(W.cam, Fl, 0, 0, R * c01(k), R * c01(k), 40), 'rgba(255,59,48,0.3)');
    poly(ctx, planeDisc(W.cam, Fl, 0, 0, R * 0.12, R * 0.12, 16), 'rgba(255,90,80,0.9)');
    ctx.restore();
  }
  function markLine(W, x0, x1, k, hold) {
    const kE = 1.05 + (hold || 0);
    if (k <= 0 || k >= kE) return;
    const ctx = W.ctx, al = Math.min(1, k * 6, (kE - k) * 12), pul = W.red ? 0.8 : 0.72 + 0.28 * Math.sin(W.t * TAU * 1.5);
    ctx.save(); ctx.globalAlpha = al; ctx.lineCap = 'round';
    const path = () => { ctx.beginPath(); const n = 24; for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n), y = W.G(x) - W.u * 0.06; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } };
    path(); ctx.strokeStyle = 'rgba(255,59,48,' + (0.3 * pul).toFixed(3) + ')'; ctx.lineWidth = Math.max(5, W.u * 0.22); ctx.stroke();
    path(); ctx.setLineDash([W.u * 0.3, W.u * 0.2]); ctx.lineDashOffset = W.red ? 0 : -W.t * W.u; ctx.strokeStyle = 'rgba(255,90,80,' + (0.95 * pul).toFixed(3) + ')'; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.setLineDash([]);
    const xf = lerp(x0, x1, c01(k));
    ctx.beginPath(); for (let i = 0; i <= 12; i++) { const x = lerp(x0, xf, i / 12), y = W.G(x) - W.u * 0.06; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.strokeStyle = 'rgba(255,90,80,0.7)'; ctx.lineWidth = Math.max(3, W.u * 0.1); ctx.stroke();
    for (const x of [x0, x1]) { const y = W.G(x) - W.u * 0.06; ctx.fillStyle = '#ff5a52'; ctx.fillRect(x - 3, y - W.u * 0.3, 6, W.u * 0.36); }
    ctx.restore();
  }

  // ---- crystal shards in flight: real tumbling 3D gems on ballistic world arcs ---------------
  let SHARD = null;
  const shardMesh = () => SHARD || (SHARD = loft(PR_HEX, [{ x: -0.14 }, { x: -0.04, r: 0.065 }, { x: 0.1, r: 0.055 }, { x: 0.24 }], solid('cit')));
  const GW = 9;                                         // world gravity, boss units / s^2
  // shard list: [{p0 (world), tgt (world), T, t0, seed}] ; draws the flying ones, returns impacts
  function drawShards(W, list, scale) {
    const R = R3(W.cam);
    const ctx = W.ctx;
    for (const sd of list) {
      const a = age(W.lt, sd.t0, W.P);
      if (a < 0 || a > sd.T) continue;
      const g = sd.g || GW;
      const v = [(sd.tgt[0] - sd.p0[0]) / sd.T, (sd.tgt[1] - sd.p0[1] + 0.5 * g * sd.T * sd.T) / sd.T, (sd.tgt[2] - sd.p0[2]) / sd.T];
      const pos = (tt) => [sd.p0[0] + v[0] * tt, sd.p0[1] + v[1] * tt - 0.5 * g * tt * tt, sd.p0[2] + v[2] * tt];
      const p = pos(a);
      // a fading streak along the true 3D path
      const tr = [];
      for (let j = 0; j <= 5; j++) { const q = P2(W.cam, pos(Math.max(0, a - j * 0.03))); tr.push(q); }
      ctx.save(); ctx.lineCap = 'round';
      for (let j = 0; j < 5; j++) { ctx.strokeStyle = 'rgba(255,200,90,' + (0.5 * (1 - j / 5)).toFixed(3) + ')'; ctx.lineWidth = Math.max(1, W.ub * 0.08 * (1 - j / 6)); ctx.beginPath(); ctx.moveTo(tr[j][0], tr[j][1]); ctx.lineTo(tr[j + 1][0], tr[j + 1][1]); ctx.stroke(); }
      ctx.restore();
      const ax = vnorm([hash(sd.seed, 1) - 0.5, hash(sd.seed, 2) - 0.5, hash(sd.seed, 3) - 0.5]);
      const q = qMul(qAxis(ax, a * (W.red ? 3 : 11) * (0.7 + hash(sd.seed, 4))), qAxis([0, 0, 1], hash(sd.seed, 5) * TAU));
      rAdd(R, shardMesh(), fQ(p, q, (scale || 1) * (0.8 + 0.5 * hash(sd.seed, 6))));
    }
    rFlush(ctx, R);
  }
  function drawShardImpacts(W, list) {
    const ctx = W.ctx;
    for (const sd of list) {
      const a = age(W.lt, sd.t0, W.P) - sd.T;
      if (a < 0 || a > 1.1) continue;
      const q = P2(W.cam, sd.tgt), u = W.u;
      const Fl = frameFU(sd.tgt, [1, 0, 0], [0, 1, 0], 1);
      planeRing(ctx, W.cam, Fl, 0.2 + 1.1 * eOut(a / 0.5), [255, 190, 90], 0.7 * (1 - c01(a / 0.5)), Math.max(1.5, u * 0.06));
      ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, q[0], q[1] - u * 0.1, u * 0.7, [255, 170, 60], 0.5 * (1 - c01(a / 0.4))); ctx.restore();
      for (let i = 0, ni = aq(W, 6); i < ni; i++) {
        const an = -Math.PI / 2 + (hash(sd.seed, i) - 0.5) * 2.6, sp = u * (1.2 + 1.6 * hash(sd.seed, i + 7));
        const x = q[0] + Math.cos(an) * sp * a, y = q[1] + Math.sin(an) * sp * a + 0.5 * u * 9 * a * a;
        if (y > q[1] + u * 0.2) continue;
        const z = u * (0.06 + 0.05 * hash(sd.seed, i + 3));
        ctx.save(); ctx.translate(x, y); ctx.rotate(a * 9 + i);
        poly(ctx, [0, -z * 1.6, z * 0.7, 0, 0, z * 1.2, -z * 0.7, 0], i % 2 ? '#ffc65a' : '#d68a1a');
        ctx.restore();
      }
      puff(ctx, q[0], q[1] - u * 0.15, u * (0.2 + 0.35 * a), sd.seed, [120, 90, 150], 0.35 * (1 - a / 1.1));
    }
  }
  // a ballistic volley of shards from the stinger tip to points along a ground strip
  function volley(W, tip, x0, x1, t0, n, seed) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const x01 = lerp(x0, x1, (i + 0.5) / n + (hash(seed, i) - 0.5) * 0.6 / n);
      out.push({ p0: tip, tgt: W.floor(x01, (hash(seed, i + 3) - 0.5) * 0.8), T: 0.72 + 0.22 * hash(seed, i + 9), t0: t0 + i * 0.035, seed: seed * 31 + i });
    }
    return out;
  }

  // ---- the Stinger Laser: magenta beam, painted warm (never burns to white) ------------------
  function beam(W, from, to, k, width) {
    const ctx = W.ctx, wd = (width || W.ub * 0.16) * (0.6 + 0.4 * k);
    const dx = to[0] - from[0], dy = to[1] - from[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const g = (w2, col, a) => { poly(ctx, [from[0] + nx * w2 * 0.5, from[1] + ny * w2 * 0.5, to[0] + nx * w2, to[1] + ny * w2, to[0] - nx * w2, to[1] - ny * w2, from[0] - nx * w2 * 0.5, from[1] - ny * w2 * 0.5], rgbS(col, a)); };
    g(wd * 2.6, [255, 40, 180], 0.22 * k); g(wd * 1.4, [255, 70, 200], 0.45 * k);
    glow(ctx, to[0], to[1], wd * 4, [255, 80, 200], 0.6 * k);
    glow(ctx, from[0], from[1], wd * 2.4, [255, 80, 210], 0.6 * k);
    ctx.restore();
    poly(ctx, [from[0] + nx * wd * 0.22, from[1] + ny * wd * 0.22, to[0] + nx * wd * 0.42, to[1] + ny * wd * 0.42, to[0] - nx * wd * 0.42, to[1] - ny * wd * 0.42, from[0] - nx * wd * 0.22, from[1] - ny * wd * 0.22], rgbS([255, 200, 240], 0.95 * k));
  }
  function burnTrail(W, x0, xNow, k) {
    if (k <= 0) return;
    const ctx = W.ctx;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
    ctx.beginPath(); for (let i = 0; i <= 16; i++) { const x = lerp(x0, xNow, i / 16), y = W.G(x) - W.ub * 0.03; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.strokeStyle = rgbS([255, 80, 190], 0.55 * k); ctx.lineWidth = Math.max(3, W.ub * 0.14); ctx.stroke();
    ctx.strokeStyle = rgbS([255, 190, 230], 0.6 * k); ctx.lineWidth = Math.max(1.5, W.ub * 0.05); ctx.stroke();
    ctx.restore();
  }

  // ---- the game's supply crate (drawCrates idiom): pine box, straps, ammo stencil, chute -------
  function crate(ctx, x, by, uc, chute, a) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = c01(a);
    const bw = uc * 2.3, bh = uc * 2.1, bx0 = x - bw / 2, by0 = by - bh;
    if (chute > 0.01) {
      const cw = uc * 3.1 * chute, ch = uc * 2.0 * chute, cy2 = by - uc * 2.1 - ch;
      ctx.fillStyle = '#e8e2d2';
      ctx.beginPath(); ctx.moveTo(x - cw, cy2 + ch); ctx.quadraticCurveTo(x, cy2 - ch * 0.55, x + cw, cy2 + ch);
      ctx.lineTo(x + cw * 0.62, cy2 + ch * 0.72); ctx.quadraticCurveTo(x, cy2 + ch * 0.1, x - cw * 0.62, cy2 + ch * 0.72); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(230,225,210,0.9)'; ctx.lineWidth = Math.max(1, uc * 0.1);
      ctx.beginPath(); ctx.moveTo(x - cw, cy2 + ch); ctx.lineTo(x - uc * 0.8, by - uc); ctx.moveTo(x + cw, cy2 + ch); ctx.lineTo(x + uc * 0.8, by - uc); ctx.moveTo(x, cy2 + ch * 0.8); ctx.lineTo(x, by - uc); ctx.stroke();
    }
    ctx.fillStyle = '#c9a468'; ctx.fillRect(bx0, by0, bw, bh);
    ctx.fillStyle = '#b28c50'; ctx.fillRect(bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e'; for (let k = 1; k <= 2; k++) ctx.fillRect(bx0, by0 + (bh / 3) * k, bw, Math.max(1, uc * 0.07));
    ctx.fillStyle = '#4c3b22'; ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, uc * 0.2), bh); ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, uc * 0.2), bh);
    ctx.fillStyle = '#7a828c';
    for (const q of [[0, 0], [1, 0], [0, 1], [1, 1]]) ctx.fillRect(bx0 + q[0] * (bw - uc * 0.34), by0 + q[1] * (bh - uc * 0.34), uc * 0.34, uc * 0.34);
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    const gx = x - bw * 0.06, gy2 = by0 + bh * 0.44, gr = uc * 0.5;
    for (let k = -1; k <= 1; k++) { const cx2 = gx + k * gr * 0.6; ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr); poly(ctx, [cx2 - gr * 0.15, gy2 - gr * 0.25, cx2, gy2 - gr * 0.72, cx2 + gr * 0.15, gy2 - gr * 0.25], 'rgba(240,240,235,0.92)'); }
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(bx0, by0 + bh - Math.max(2, uc * 0.34), bw, Math.max(2, uc * 0.34));
    ctx.restore();
  }

  // ---- shake + HUD ------------------------------------------------------------------------
  function shakeOf(W, list) {
    if (W.red) return 0;
    let s = 0;
    for (const q of list) { const a = age(W.lt, q[0], W.P); if (a < q[2]) s = Math.max(s, q[1] * (1 - a / q[2])); }
    return s;
  }
  const CALL = {
    'SHARD VOLLEY': ['crystal shards shower the red strip'], 'STINGER LASER': ['it sweeps the red line'], SCORPLINGS: ['shoot them for supply crates', 1],
    'CEILING DROP': ['it lands on the red circle'], 'CORE EXPOSED': ['double damage while the plate is open', 1], 'TWIN STINGER BEAMS': ['two beams sweep the red lines'],
    'CLAW MORTAR': ['shells burst over the red circles'], 'CLAW SNAP': ['a warning: it is turning to your side', 1],
  };
  function callout(W, txt, a, dur) {
    dur = dur || 1.6;
    if (a < 0 || a > dur) return;
    const al = a < 0.15 ? a / 0.15 : a > dur - 0.35 ? (dur - a) / 0.35 : 1;
    const c = CALL[txt] || ['', 1];
    W.calls.push({ text: txt, sub: c[0], a: al, kind: c[1] ? 'info' : 'attack' });
  }
  function hud(W, spec) {
    const ctx = W.ctx, KIT = window.WB_KIT;
    if (!W.hud || !spec) return;
    if (KIT) {
      const r = KIT.tag(ctx, W.w, W.h, Object.assign({ level: 2 }, spec));
      for (const c of W.calls) KIT.callout(ctx, W.w, W.h, Object.assign({ level: 2, reduced: W.red, avoid: r }, c));
      return;
    }
    const fs = clamp(W.h * 0.04, 12, 18);
    ctx.save(); ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT;
    const txt = (spec.a ? spec.a + '  ' : '') + (spec.b || ''), tw = ctx.measureText(txt).width;
    ctx.fillStyle = 'rgba(8,9,22,0.76)'; ctx.fillRect(8, 8, tw + 20, fs * 1.8);
    ctx.fillStyle = spec.mega ? '#c9a6ff' : '#ffd23f'; ctx.fillRect(8, 12, 3, fs * 1.8 - 8);
    ctx.fillStyle = '#eef2ff'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 18, 8 + fs * 0.9);
    let y = 8 + fs * 2.2;
    for (const c of W.calls) { ctx.globalAlpha = c01(c.a); ctx.fillStyle = c.kind === 'info' ? '#c9d2ee' : '#ff8a80'; const t2 = c.text; ctx.fillText(t2, W.w - 12 - ctx.measureText(t2).width, y); y += fs * 1.3; }
    ctx.restore();
  }

  // ======================================================================================
  // VIEWS
  // ======================================================================================
  const YL = Math.PI - 0.3, YR = 0.3, UP = [0, 1, 0];
  const yawF = (y) => [Math.cos(y), 0, Math.sin(y)];
  const tAbs = (W, lt2) => W.t - W.lt + lt2;
  // the standard eight tanks on the geode's slots
  function stdTanks(W, extra) {
    const S = slotsOf(), skins = ['olive', 'desert', 'jungle', 'midnight', 'arctic', 'olive', 'desert', 'gold'];
    return mkTanks(W, S.map((x, i) => Object.assign({ x, skin: skins[i] }, (extra && extra[i]) || {})));
  }
  // a shot from tank ti at t0 that lands on the boss after T (target from the rig at that time)
  function bindShots(W, list, stateAt, SP) {
    for (const sh of list) {
      if (sh.sol) continue;
      sh.tgt = (tl) => {
        const s = stateAt(W, wrap(tl, W.P));
        if (!s) return [W.w * 0.5, W.h * 0.4];
        if (sh.kind === 'minion' && sh.at) return sh.at(W, wrap(tl, W.P));
        const inf = buildRig(null, s, SP || SPEC.boss, W.cam);
        return sh.kind === 'weak' ? [inf.core.x, inf.core.y] : [inf.bodyS.x, inf.bodyS.y];
      };
    }
    W.shots = list;
    prepShots(W);
  }

  // ---- PHASE 1  FLOOR FIGHT (12 s) -------------------------------------------------------
  const V_P1 = {
    P: 12, phase: 1,
    setup(W) {
      const C = {};
      C.home = W.floor(0.5, 0);
      C.yaw = (t) => { t = wrap(t, 12); return t < 3.6 ? YL : t < 5.4 ? lerp(YL, YR, eIO((t - 3.6) / 1.8)) : t < 8.6 ? YR : t < 10.4 ? lerp(YR, YL - TAU, eIO((t - 8.6) / 1.8)) : YL; };
      C.rootAt = (tau) => ({ o: C.home, F: yawF(C.yaw(tau)), U: UP });
      C.tanks = stdTanks(W, { 1: { hops: [[3.55, 0.45]] }, 6: { hops: [[8.35, 0.45]] } });
      C.shots = [{ ti: 2, t0: 0.3, T: 1.1, kind: 'body', dmg: 12 }, { ti: 6, t0: 1.0, T: 1.2, kind: 'weak' }, { ti: 1, t0: 4.0, T: 1.25, kind: 'body', dmg: 14 },
        { ti: 5, t0: 4.9, T: 1.1, kind: 'weak' }, { ti: 3, t0: 9.0, T: 1.0, kind: 'weak' }, { ti: 7, t0: 10.4, T: 1.3, kind: 'body', dmg: 11 }];
      const tip = (lt2) => buildRig(null, V_P1.state(W, lt2, lt2, C), SPEC.boss, W.cam).sting.w;
      C.vL = volley(W, tip(2.72), 0.03, 0.36, 2.72, 6, 3);
      C.vR = volley(W, tip(7.52), 0.64, 0.97, 7.52, 6, 7);
      return C;
    },
    state(W, lt, ta, C) {
      C = C || W.C;
      const s = { t: ta == null ? tAbs(W, lt) : ta, cam: W.cam, rootAt: C.rootAt, gaitHz: 2.5, size: 'M', phase: 1, hp: 0.86, reduced: W.red, act: 'idle' };
      for (const a0 of [1.6, 6.4]) { const a = (lt - a0) / 1.8; if (a >= 0 && a <= 1) { s.act = 'attack'; s.atk = a; } }
      const sn = lt - 5.4;
      if (sn > 0 && sn < 0.9) { s.rear = 0.3 * bump(sn, 0, 0.9); const o2 = W.red ? 0.5 : 0.15 + 0.8 * Math.abs(Math.sin(sn * Math.PI * 2.2)); s.open = [o2, o2]; }
      return s;
    },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, w = W.w;
      W.tanks = C.tanks;
      bindShots(W, C.shots, (W2, l) => V_P1.state(W2, l));
      // the red strip appears 1.5 s before the first shards land and stays until the last one
      markStrip(W, 0.03 * w, 0.36 * w, (lt - 2.05) / 1.5, 0.2);
      markStrip(W, 0.64 * w, 0.97 * w, (lt - 6.85) / 1.5, 0.2);
      drawBoss(ctx, V_P1.state(W, lt));
      drawTanks(W);
      // (Plan C task C10, edit c) the Shard Volleys are drawn by def.attacks; a.art carries this view's own values.
      // The two volleys' shards and impacts never show at once (2.72-4.94 s and 7.52-9.74 s), so drawing each
      // volley's shards then its impacts is the frame that drew both volleys' shards then both's impacts.
      for (const [list, t0] of [[C.vL, 1.6], [C.vR, 6.4]]) ATTACKS.shard_volley.draw(ctx, sceneAtk('shard_volley', t0, t0 + 1.95, { list }, W), 0, sceneP(W, 'front'));
      drawShells(W); drawHits(W);
      const S = slotsOf();
      popTxt(W, S[1] * w, W.G(S[1] * w) - W.u * 1.2, age(lt, 3.6, 12), '-9', '#ff8a6e');
      popTxt(W, S[6] * w, W.G(S[6] * w) - W.u * 1.2, age(lt, 8.4, 12), '-9', '#ff8a6e');
      callout(W, 'SHARD VOLLEY', age(lt, 1.9, 12), 2.0);
      callout(W, 'SHARD VOLLEY', age(lt, 6.7, 12), 2.0);
      callout(W, 'CLAW SNAP', age(lt, 5.3, 12), 1.2);
    },
    tag: () => ({ a: 'PHASE 1', b: 'FLOOR FIGHT', sub: '100-66% health  |  6 players: size M', hp: 0.86 }),
  };

  // ---- the cave's wall and roof (the Geode exposes its outline; else the same arch here) ------
  // The scorpion climbs it in the BACKGROUND plane, at depth ZW behind the play plane, so it is
  // smaller and a little hazed, and shells always pass in front of it. Its up-vector is the
  // wall's normal tilted toward the camera (the cave is a dome), so on the walls we see its
  // flank and on the roof we see its armoured back: a real roll from floor to wall to roof.
  const ZW = -7;
  function caveOf(W) {
    const A = window.WB_ARENAS && window.WB_ARENAS.geode, cv = A && A.cave;
    let atPx;
    if (cv && typeof cv.atPx === 'function') atPx = (s) => cv.atPx(clamp(s, 0, 1), W.w, W.h);
    else {
      const raw = (s) => { const ph = Math.PI * (1 - clamp(s, 0, 1)), c = Math.cos(ph), sn = Math.sin(ph); return [0.5 + 0.415 * Math.sign(c) * Math.pow(Math.abs(c), 0.62), 0.665 - 0.59 * Math.pow(Math.abs(sn), 0.62)]; };
      atPx = (s) => {
        const p = raw(s), a = raw(s - 0.004), b = raw(s + 0.004), tx = (b[0] - a[0]) * W.w, ty = (b[1] - a[1]) * W.h, l = Math.hypot(tx, ty) || 1;
        return { x: p[0] * W.w, y: p[1] * W.h, ang: Math.atan2(ty, tx), nx: -ty / l, ny: tx / l };
      };
    }
    const roofS = (x01) => { let lo = 0.2, hi = 0.8; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (atPx(m).x / W.w < x01) lo = m; else hi = m; } return (lo + hi) / 2; };
    const inset = W.h * 0.05;
    // a root key on the rock at arc position s, moving toward +s (dir 1) or -s (dir -1); ins scales
    // the inset (how far inside the outline its feet grip)
    const key = (t, s, dir, extra, ins) => {
      const a = atPx(s), b = atPx(s + 0.01 * dir), c = atPx(s - 0.01 * dir), d = inset * (ins > 0 ? ins : 1);
      const p = unproject(W.cam, a.x + a.nx * d, a.y + a.ny * d, ZW);
      const F = [b.x - c.x, -(b.y - c.y), 0];
      return Object.assign({ t, p, F, U: vnorm([a.nx, -a.ny, 0.65]) }, extra || {});
    };
    const foot = (t, side, extra) => {
      const a = atPx(side < 0 ? 0.004 : 0.996);
      return Object.assign({ t, p: unproject(W.cam, a.x - side * W.w * 0.03, a.y, ZW), U: UP }, extra || {});
    };
    return { atPx, roofS, key, foot };
  }
  const zBack = (p) => p[2] < -0.8;
  const hazeAt = (p) => clamp(-p[2] / -ZW, 0, 1) * 0.16;

  // ---- PHASE 2  WALL CRAWL (18 s): up the left wall, across the roof, down the right wall --
  const V_P2 = {
    P: 18, phase: 2,
    setup(W) {
      const C = {}, cv = caveOf(W), fl = (x, z) => W.floor(x, z);
      const sL = cv.roofS(0.4), sM = 0.5, sR = cv.roofS(0.61);          // REVISION 2: clear of the HUD corners at the new size
      C.rootAt = makePath([
        { t: 0, p: fl(0.5, 0), F: [-1, 0, -0.3], U: UP },
        { t: 1.5, p: fl(0.32, -2.6), F: [-1, 0, -0.65], U: UP },
        cv.foot(3.0, -1, { F: [-1, 0, -0.25] }),
        cv.key(3.5, 0.05, 1, { ease: true }),
        cv.key(4.5, 0.2, 1),
        cv.key(5.1, 0.29, 1),
        cv.key(5.6, sL - 0.03, 1),
        cv.key(6.0, sL, 1, { stop: true, ease: true }),
        cv.key(7.95, sL, 1, { stop: true }),
        cv.key(8.7, sM, 1, { stop: true, ease: true }),
        cv.key(9.9, sM, 1, { stop: true }),
        cv.key(10.5, sR, 1, { stop: true, ease: true }),
        cv.key(12.55, sR, 1, { stop: true }),
        cv.key(13.1, 0.71, 1),
        cv.key(13.6, 0.78, 1),
        cv.key(14.4, 0.88, 1),
        cv.key(15.0, 0.95, 1),
        cv.foot(15.5, 1, { F: [-0.6, 0, 0.8], ease: true }),
        { t: 16.9, p: fl(0.68, -2.6), F: [-1, 0, 0.65], U: UP },
      ], 18);
      C.las = [{ m0: 5.95, b0: 7.45, x0: 0.04, x1: 0.34 }, { m0: 10.55, b0: 12.05, x0: 0.96, x1: 0.66 }];
      C.tanks = stdTanks(W);
      // two SCORPLING drones drop on glowing threads from its belly, land between the tanks
      // and the plateau, scuttle at the tanks, and are shot down for supply crates
      const belly = buildRig(null, V_P2.state(W, 9.0, 9.0, C), SPEC.boss, W.cam).bellyW;
      const dr = (land, end, d0, w0, fa, die) => ({ land, end, d0, w0, fa, die, belly });
      C.drones = [dr(fl(0.45, -0.5), fl(0.39, 0.25), 8.9, 10.1, -1, 11.8), dr(fl(0.55, -0.3), fl(0.61, 0.25), 9.1, 10.3, 1, 13.4)];
      C.drones.forEach((D, i) => { D.rootAt = droneRoot(D, 18, i); D.burst = burstOf(D.end, D.die, 40 + i); });
      C.shots = [{ ti: 2, t0: 4.9, T: 1.3, kind: 'weak' }, { ti: 6, t0: 8.1, T: 1.35, kind: 'body', dmg: 12 }, { ti: 1, t0: 9.4, T: 1.3, kind: 'weak' },
        { ti: 3, t0: 11.1, T: 0.7, kind: 'minion', at: (W2) => W2.P2(vadd(C.drones[0].end, [0, 0.25, 0])) },
        { ti: 4, t0: 12.7, T: 0.7, kind: 'minion', at: (W2) => W2.P2(vadd(C.drones[1].end, [0, 0.25, 0])) },
        { ti: 5, t0: 14.4, T: 1.25, kind: 'body', dmg: 10 }, { ti: 7, t0: 16.2, T: 1.2, kind: 'weak' }];
      return C;
    },
    state(W, lt, ta, C) {
      C = C || W.C;
      const s = { t: ta == null ? tAbs(W, lt) : ta, cam: W.cam, rootAt: C.rootAt, gaitHz: 5, size: 'M', phase: 2, hp: 0.52, reduced: W.red, act: 'move' };
      const r = C.rootAt(s.t);
      s.haze = hazeAt(r.o); s.back = zBack(r.o);
      for (const L of C.las) {
        const a = lt - L.m0;
        if (a > -0.1 && a < 2.4) {
          s.act = 'idle';
          const k = c01((lt - L.b0) / 0.5);
          s.aim = W.floor(lerp(L.x0, L.x1, k), 0); s.aimK = sm(a / 0.45) * (1 - sm((lt - L.b0 - 0.5) / 0.4));
          s.charge = c01((lt - (L.b0 - 0.6)) / 0.6) * (lt < L.b0 + 0.5 ? 1 : 0);
          s.open = [0.6, 0.6];
        }
      }
      if (lt > 8.7 && lt < 9.9) { s.act = 'idle'; s.spread = 0.5 * bump(lt, 8.7, 9.9); }
      return s;
    },
    // the boss when it is back on the cave (drawn inside the arena, before the play terrain)
    behind(W) { const s = V_P2.state(W, W.lt); if (s.back) W.info = drawBoss(W.ctx, s); },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, w = W.w, u = W.u;
      W.tanks = C.tanks;
      bindShots(W, C.shots, (W2, l) => V_P2.state(W2, l));
      for (const L of C.las) markLine(W, L.x0 * w, L.x1 * w, (lt - L.m0) / 1.5, 0.34);
      const s = V_P2.state(W, lt);
      let info = W.info;
      if (!s.back) info = drawBoss(ctx, s);
      else if (!W.behindDone) info = drawBoss(ctx, s);
      drawTanks(W);
      C.drones.forEach((D, i) => drawDrone(W, D, i, info));
      for (const L of C.las) {
        // (Plan C task C10, edit c) the Stinger Laser is drawn by def.attacks; a.art carries this view's own values
        ATTACKS.stinger_laser.draw(ctx, sceneAtk('stinger_laser', L.m0 - 0.1, L.b0, { b0: L.b0, x0: L.x0, x1: L.x1, sting: info ? [info.sting.x, info.sting.y] : null }, W), 0, sceneP(W, 'front'));
        const S = slotsOf();
        for (let ti = 0; ti < 8; ti++) {
          const x01 = S[ti];
          if ((x01 - L.x0) * (x01 - L.x1) > 0) continue;
          const tHit = L.b0 + 0.5 * Math.abs(x01 - L.x0) / Math.abs(L.x1 - L.x0);
          popTxt(W, x01 * w, W.G(x01 * w) - u * 1.2, age(lt, tHit, 18), '-10', '#ff8ad8');
        }
      }
      C.drones.forEach((D) => drawShards(W, D.burst, 0.8));
      drawShells(W); drawHits(W);
      C.drones.forEach((D) => {
        const da = age(lt, D.die, 18), q = W.P2(D.end);
        if (da < 0.8) { hitSpark(ctx, q[0], q[1] - u * 0.3, da, u * 0.3, W.red, false); popTxt(W, q[0], q[1] - u * 1.1, da, 'SCORPLING DOWN', '#ffd9a0'); }
        if (da < 4.6) {
          const gy = W.G(q[0]), y = lerp(gy - u * 3.2, gy, eOut(c01(da / 1.1)));
          crate(ctx, q[0], y, u * 0.18, 1 - sm((da - 1.05) / 0.25), Math.min(1, da * 4, (4.6 - da) * 2));
          if (da > 1.3) popTxt(W, q[0], gy - u * 1.0, da - 1.3, '+2 SPECIAL', '#ffd23f');
        }
      });
      callout(W, 'STINGER LASER', age(lt, 5.95, 18), 2.2);
      callout(W, 'STINGER LASER', age(lt, 10.55, 18), 2.2);
      callout(W, 'SCORPLINGS', age(lt, 8.7, 18), 2.0);
    },
    tag: () => ({ a: 'PHASE 2', b: 'WALL CRAWL', sub: '66-33% health  |  6 players: size M', hp: 0.52 }),
  };
  // drone path: hangs from the boss's belly, reels down its thread (spinning slowly), lands, scuttles
  function droneRoot(D, P, i) {
    return (tau) => {
      const t = wrap(tau, P);
      if (t < D.d0 + 1.0) { const k = c01((t - D.d0) / 1.0); return { o: vlerp(D.belly, D.land, sm(k)), F: yawF(1.6 + t * 1.3 + i), U: UP }; }
      if (t < D.w0) return { o: D.land, F: [D.fa, 0, 0.3], U: UP };
      const k = c01((t - D.w0) / 1.2);
      return { o: vlerp(D.land, D.end, sm(k)), F: [D.fa, 0, 0.3], U: UP };
    };
  }
  function burstOf(p, t0, seed) {
    const out = [];
    for (let i = 0; i < 7; i++) {
      const an = (i / 7) * TAU + hash(seed, i), d = 0.5 + 0.9 * hash(seed, i + 5);
      out.push({ p0: vadd(p, [0, 0.35, 0]), tgt: vadd(p, [Math.cos(an) * d, 0, Math.sin(an) * d * 0.6]), T: 0.45 + 0.25 * hash(seed, i + 9), t0, seed: seed * 13 + i });
    }
    return out;
  }
  function drawThread(W, from, to, a) {
    if (a <= 0.01) return;
    const ctx = W.ctx;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    ctx.strokeStyle = rgbS([255, 190, 80], 0.35 * a); ctx.lineWidth = Math.max(2, W.u * 0.08); ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.lineTo(to[0], to[1]); ctx.stroke();
    ctx.strokeStyle = rgbS([255, 230, 160], 0.8 * a); ctx.lineWidth = Math.max(1, W.u * 0.025); ctx.stroke();
    ctx.restore();
  }
  function drawDrone(W, D, i, info) {
    const lt = W.lt, ctx = W.ctx;
    if (lt < D.d0 - 0.15 || lt >= D.die) return;
    const r = D.rootAt(W.t);
    const pop = c01((lt - D.d0 + 0.15) / 0.35);
    const dropping = lt < D.d0 + 1.0;
    if (info) drawThread(W, P2(W.cam, info.bellyW), P2(W.cam, vadd(r.o, [0, 0.4, 0])), dropping ? 1 : 1 - c01((lt - D.d0 - 1.0) / 0.4));
    const flo = W.floor(0.5, 0)[1];
    const s = { t: W.t + i * 0.37, cam: W.cam, rootAt: dropping ? null : D.rootAt, root: dropping ? r : null, gaitHz: 4, act: dropping ? 'fly' : 'move', pop, reduced: W.red, phase: 2, haze: hazeAt(r.o) };
    if (dropping) { s.shadowAt = [r.o[0], flo, r.o[2]]; s.shadowH = Math.max(0, r.o[1] - flo); }
    if (!dropping && lt > D.w0 + 1.3 && lt < D.die) { s.act = 'attack'; s.atk = frac((lt - D.w0 - 1.3) / 1.2); }
    drawMinion(ctx, s);
  }

  // ---- PHASE 3  CEILING DROP (12 s) -------------------------------------------------------
  const V_P3 = {
    P: 12, phase: 3,
    setup(W) {
      const C = {}, cv = caveOf(W), fl = (x, z) => W.floor(x, z);
      C.home = fl(0.5, 0);
      const sT = 0.5, sV = cv.roofS(0.4);                  // clear of the HUD tag at top left (REVISION 2 size)
      // REVISION 2: at the bigger size it grips the crown a little further in, so its back and tail stay
      // inside the frame as it lets go and half-rolls
      const topK = cv.key(8.6, sT, 1, { stop: true, ease: true }, 1.6), top = topK.p, FR = [1, 0, 0.3];
      // the fall: a gravity curve from the roof to the floor; a half-roll shows its back on the way
      // (REVISION 2: the half-roll happens a little lower, 40% of the way down, so the raised claw of the
      // bigger boss stays inside the frame)
      const mid = [lerp(top[0], C.home[0], 0.5), lerp(top[1], C.home[1], 0.4), lerp(top[2], C.home[2], 0.5)];
      C.rootAt = makePath([
        { t: 0, p: C.home, F: FR, U: UP, stop: true },
        { t: 1.6, p: C.home, F: FR, U: UP, stop: true },
        { t: 1.9, p: C.home, F: [0.2, 0, 1], U: UP, stop: true, ease: true },
        { t: 2.2, p: C.home, F: [-1, 0, -0.35], U: UP, stop: true, ease: true },
        { t: 3.3, p: fl(0.3, -3.2), F: [-1, 0, -0.6], U: UP },
        cv.foot(4.4, -1, { F: [-1, 0, -0.25] }),
        cv.key(4.8, 0.05, 1, { ease: true }),
        cv.key(5.5, 0.2, 1),
        cv.key(6.0, 0.29, 1),
        cv.key(6.3, sV, 1, { stop: true, ease: true }),
        cv.key(7.7, sV, 1, { stop: true }),
        topK,
        Object.assign({}, topK, { t: 11.0 }),
        { t: 11.25, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true },
        { t: 11.5, p: C.home, F: FR, U: UP, fall: true, stop: true },
      ], 12);
      C.tanks = stdTanks(W, { 2: { hops: [[11.5, 0.5]] }, 3: { hops: [[11.5, 0.55]] } });
      C.shots = [{ ti: 2, t0: 11.6, T: 1.0, kind: 'weak' }, { ti: 5, t0: 0.15, T: 1.1, kind: 'weak' }, { ti: 6, t0: 0.5, T: 1.15, kind: 'weak' },
        { ti: 1, t0: 6.9, T: 1.3, kind: 'body', dmg: 13 }, { ti: 7, t0: 8.4, T: 1.3, kind: 'weak' }];
      const tip = buildRig(null, V_P3.state(W, 7.18, 7.18, C), SPEC.boss, W.cam).sting.w;
      C.vR = volley(W, tip, 0.62, 0.97, 7.18, 6, 11);
      return C;
    },
    state(W, lt, ta, C) {
      C = C || W.C;
      const s = { t: ta == null ? tAbs(W, lt) : ta, cam: W.cam, rootAt: C.rootAt, gaitHz: 5, size: 'M', phase: 3, hp: 0.22, reduced: W.red, act: 'move' };
      const r = C.rootAt(s.t);
      s.haze = hazeAt(r.o); s.back = zBack(r.o) && !(lt >= 11.0 && lt < 11.5);
      s.plateOpen = lt < 1.6 ? 1 : lt < 1.9 ? 1 - sm((lt - 1.6) / 0.3) : lt > 11.7 ? sm((lt - 11.7) / 0.3) : 0;
      if (lt < 1.6 || lt > 11.5) { s.act = 'idle'; s.crouch = lt > 11.5 ? 0.9 * bump(lt, 11.45, 12.4) : 0.5 * Math.max(0, 1 - lt / 1.2); }
      const a = (lt - 6.3) / 1.4;
      if (a >= 0 && a <= 1) { s.act = 'attack'; s.atk = a; }
      if (lt >= 8.6 && lt < 11.0) { s.act = 'idle'; s.open = W.red ? [0.6, 0.6] : [0.3 + 0.5 * Math.abs(Math.sin(lt * 9)), 0.3 + 0.5 * Math.abs(Math.cos(lt * 8))]; s.spread = 0.3; }
      if (lt >= 11.0 && lt < 11.5) {
        s.act = 'fly';
        const fl = W.floor(0.5, 0);
        s.shadowAt = [r.o[0], fl[1], r.o[2]]; s.shadowH = Math.max(0, r.o[1] - fl[1]);
      }
      return s;
    },
    shake: () => [[11.5, 7, 0.55]],
    behind(W) { const s = V_P3.state(W, W.lt); if (s.back) W.info = drawBoss(W.ctx, s); },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, w = W.w, u = W.u;
      W.tanks = C.tanks;
      bindShots(W, C.shots, (W2, l) => V_P3.state(W2, l));
      markStrip(W, 0.62 * w, 0.97 * w, (lt - 6.5) / 1.5, 0.2);
      const hx = P2(W.cam, C.home)[0];
      markCircle(W, hx, 3.0, (lt - 10.0) / 1.5);
      const s = V_P3.state(W, lt);
      // (Plan C task C10, edit c) the Ceiling Drop's landing and the Shard Volley are drawn by def.attacks; a.art
      // carries this view's own values
      const dropA = sceneAtk('ceiling_drop', 10.0, 11.5, { home: C.home, land: 11.5 }, W);
      ATTACKS.ceiling_drop.draw(ctx, dropA, 0, sceneP(W, 'back'));
      if (!s.back || !W.behindDone) drawBoss(ctx, s);
      ATTACKS.ceiling_drop.draw(ctx, dropA, 0, sceneP(W, 'front'));
      drawTanks(W);
      ATTACKS.shard_volley.draw(ctx, sceneAtk('shard_volley', 6.3, 8.0, { list: C.vR }, W), 0, sceneP(W, 'front'));
      drawShells(W); drawHits(W);
      const S = slotsOf();
      popTxt(W, S[3] * w, W.G(S[3] * w) - u * 1.3, age(lt, 11.55, 12), '-16', '#ff8a6e');
      popTxt(W, S[2] * w, W.G(S[2] * w) - u * 1.3, age(lt, 11.6, 12), '-8', '#ff8a6e');
      callout(W, 'CORE EXPOSED', age(lt, 11.7, 12), 2.0);
      callout(W, 'SHARD VOLLEY', age(lt, 6.4, 12), 1.9);
      callout(W, 'CEILING DROP', age(lt, 9.9, 12), 1.8);
    },
    tag: () => ({ a: 'PHASE 3', b: 'CEILING DROP', sub: '33-0% health  |  enraged', hp: 0.22 }),
  };

  // ---- MINION  SCORPLING drones (8 s): lowered from the boss on the roof --------------------------
  const V_MIN = {
    P: 8, phase: 2,
    // the close-up's tanks are 20% smaller than before, the boss 23% bigger, the Scorplings unchanged
    u: (W) => 0.8 * Math.min(W.h * 0.13, W.w * 0.06),
    setup(W) {
      const C = {}, cv = caveOf(W), fl = (x, z) => W.floor(x, z);
      const k = cv.key(0, 0.5, 1);
      C.boss = { o: k.p, F: k.F, U: k.U };
      const belly = buildRig(null, { t: 0, cam: W.cam, root: C.boss, size: 'S', hp: 1 }, SPEC.boss, W.cam).bellyW;
      C.belly = belly;
      C.A = { d0: 0.2, land: fl(0.46, -0.3), w0: 1.4, w1: 2.8, end: fl(0.4, 0.3), die: 4.5 };
      C.B = { d0: 0.6, land: fl(0.55, -0.2), turn0: 4.3, turn1: 5.3 };
      C.rootA = (tau) => {
        const t = wrap(tau, 8), A = C.A;
        if (t < A.d0 + 1.2) { const q = c01((t - A.d0) / 1.2); return { o: vlerp(belly, A.land, sm(q)), F: yawF(1.2 + t * 1.6), U: UP }; }
        if (t < A.w0) return { o: A.land, F: [-1, 0, 0.3], U: UP };
        const q = c01((t - A.w0) / (A.w1 - A.w0));
        return { o: vlerp(A.land, A.end, sm(q)), F: [-1, 0, 0.3], U: UP };
      };
      C.rootB = (tau) => {
        const t = wrap(tau, 8), B = C.B;
        const p1 = fl(0.62, 0.3), p2 = fl(0.57, 0.1);
        if (t < B.d0 + 1.2) { const q = c01((t - B.d0) / 1.2); return { o: vlerp(belly, B.land, sm(q)), F: yawF(2 + t * 1.4), U: UP }; }
        if (t < 4.2) { const q = c01((t - 1.9) / 2.2); return { o: vlerp(B.land, p1, sm(q)), F: [1, 0, 0.35], U: UP }; }
        if (t < B.turn1) { const q = eIO((t - B.turn0) / (B.turn1 - B.turn0)); return { o: p1, F: yawF(lerp(0.33, Math.PI - 0.3, q)), U: UP }; }
        if (t < 6.8) { const q = c01((t - 5.4) / 1.4); return { o: vlerp(p1, p2, sm(q)), F: yawF(Math.PI - 0.3), U: UP }; }
        const q = c01((t - 6.8) / 1.2);
        return { o: vlerp(p2, belly, sm(q)), F: yawF(Math.PI - 0.3 + q * 2), U: UP };
      };
      C.tanks = stdTanks(W);
      C.shots = [{ ti: 3, t0: 3.9, T: 0.6, kind: 'minion', at: () => P2(W.cam, vadd(C.A.end, [0, 0.2, 0])) }, { ti: 5, t0: 1.0, T: 1.3, kind: 'weak' }];
      C.burst = burstOf(C.A.end, 4.5, 77);
      return C;
    },
    bossS(W) { return { t: W.t, cam: W.cam, root: W.C.boss, size: 'S', hp: 0.52, phase: 2, reduced: W.red, haze: hazeAt(W.C.boss.o), spread: 0.4, act: 'idle' }; },
    behind(W) { W.info = drawBoss(W.ctx, V_MIN.bossS(W)); },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, u = W.u, w = W.w;
      W.tanks = C.tanks;
      const bossS = V_MIN.bossS(W);
      bindShots(W, C.shots, () => bossS);
      const info = W.behindDone ? W.info : drawBoss(ctx, bossS);
      drawTanks(W);
      for (const [rt, D, i] of [[C.rootA, C.A, 0], [C.rootB, C.B, 1]]) {
        if (i === 0 && lt >= C.A.die) continue;
        const r = rt(W.t), drop = lt < D.d0 + 1.2 || (i === 1 && lt > 6.8);
        drawThread(W, P2(W.cam, info.bellyW), P2(W.cam, vadd(r.o, [0, 0.42 * 0.36, 0])), drop ? 1 : 1 - c01((lt - D.d0 - 1.2) / 0.4));
        const flo = W.floor(0.5, 0)[1];
        const s = { t: W.t + i, cam: W.cam, rootAt: drop ? null : rt, root: drop ? r : null, gaitHz: 4, act: drop ? 'fly' : 'move', reduced: W.red, phase: 2, haze: hazeAt(r.o) };
        if (drop) { s.shadowAt = [r.o[0], flo, r.o[2]]; s.shadowH = Math.max(0, r.o[1] - flo); }
        if (i === 0 && lt > 3.0 && lt < 3.7) { s.act = 'attack'; s.atk = (lt - 3.0) / 0.7; }
        drawMinion(ctx, s);
      }
      // the drone's bolt at the tank: (Plan C task C10, edit c) drawn by def.attacks; a.art carries this view's
      // own values (the drone attacks from 3.0 s, its bolt flies 3.4-3.75 s)
      const S = slotsOf(), tx = S[3] * w;
      ATTACKS.minion_scorpling.draw(ctx, sceneAtk('minion_scorpling', 3.0, 3.75, { b0: 3.4, from: P2(W.cam, vadd(C.A.end, [0, 0.55, 0])), to: [tx, W.G(tx) - u * 0.5] }, W), 0, sceneP(W, 'front'));
      popTxt(W, S[3] * w, W.G(S[3] * w) - u * 1.2, age(lt, 3.75, 8), '-4', '#ff8ad8');
      drawShards(W, C.burst, 0.8);
      drawShells(W); drawHits(W);
      const da = age(lt, 4.5, 8), q = P2(W.cam, C.A.end);
      if (da < 0.8) { hitSpark(ctx, q[0], q[1] - u * 0.3, da, u * 0.35, W.red, false); popTxt(W, q[0], q[1] - u * 1.4, da, 'SCORPLING DOWN', '#ffd9a0'); }
      if (da < 3.3) {
        const gy = W.G(q[0]), y = lerp(gy - u * 3, gy, eOut(c01(da / 1.1)));
        crate(ctx, q[0], y, u * 0.18, 1 - sm((da - 1.05) / 0.25), Math.min(1, da * 4, (3.3 - da) * 2));
        if (da > 1.3) popTxt(W, q[0], gy - u * 1.0, da - 1.3, '+2 SPECIAL', '#ffd23f');
      }
      callout(W, 'SCORPLINGS', age(lt, 0.2, 8), 2.2);
    },
    tag: () => ({ a: 'MINION', b: 'SCORPLING', sub: 'Phase 2 summon  |  1 hit downs it, drops a supply crate' }),
  };

  // ---- MEGA  TWINSTING (12 s) ---------------------------------------------------------
  const V_MEGA = {
    P: 12, phase: 2,
    // TWINSTING is 8.0 tank heights tall (2x size S), and its raised twin tails reach about 10.0 above
    // its feet in the Twin Stinger Beams pose: the camera eases out until they clear the top of the frame
    // (never below uMin: 26 px tanks at 874x402)
    u: (W) => clamp((W.G(W.w * 0.5) - W.h * 0.035) / 10.0, uMin(W.w, W.h), uStd(W.w, W.h)),
    setup(W) {
      const C = {};
      C.home = W.floor(0.5, 0);
      const ML = Math.PI - 0.55, MR = 0.55;
      C.yaw = (t) => { t = wrap(t, 12); return t < 3.6 ? ML : t < 5.4 ? lerp(ML, MR, eIO((t - 3.6) / 1.8)) : t < 8.2 ? MR : t < 10 ? lerp(MR, ML - TAU, eIO((t - 8.2) / 1.8)) : ML; };
      C.rootAt = (tau) => ({ o: C.home, F: yawF(C.yaw(tau)), U: UP });
      const S = slotsOf();
      C.tanks = mkTanks(W, [[S[0], 'olive'], [S[1], 'desert'], [S[2], 'jungle'], [S[5], 'arctic'], [S[6], 'olive'], [S[7], 'gold']].map((q) => ({ x: q[0], skin: q[1] })));
      C.tanks[4].hops = [[6.9, 0.45]]; C.tanks[5].hops = [[7.15, 0.45]];
      C.shots = [{ ti: 1, t0: 0.2, T: 1.2, kind: 'weak' }, { ti: 3, t0: 4.2, T: 1.2, kind: 'body', dmg: 9 }, { ti: 2, t0: 9.6, T: 1.1, kind: 'weak' }, { ti: 4, t0: 10.4, T: 1.25, kind: 'body', dmg: 9 }];
      C.cross = [{ x0: 0.05, x1: 0.36 }, { x0: 0.36, x1: 0.05 }];
      C.mort = [{ x: 0.88, c: 5.9, T: 1.0 }, { x: 0.95, c: 6.15, T: 1.0 }];
      return C;
    },
    state(W, lt, ta) {
      const C = W.C;
      const s = { t: ta == null ? tAbs(W, lt) : ta, cam: W.cam, rootAt: C.rootAt, gaitHz: 2.5, size: 'S', phase: 2, hp: 0.9, reduced: W.red, act: 'idle' };
      const a = lt - 1.0;
      if (a > -0.1 && a < 2.6) {
        const k = c01((lt - 2.5) / 0.8);
        s.aim2 = [W.floor(lerp(0.05, 0.36, k), 0), W.floor(lerp(0.36, 0.05, k), 0)]; s.aimK = sm(a / 0.45) * (1 - sm((lt - 3.3) / 0.3));
        s.charge = c01((lt - 1.9) / 0.6) * (lt < 3.3 ? 1 : 0);
      }
      const m = lt - 5.4;
      if (m > 0 && m < 1.4) s.guard = 0.6 * bump(m, 0, 1.4);
      return s;
    },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, w = W.w, u = W.u;
      W.tanks = C.tanks;
      bindShots(W, C.shots, (W2, l) => Object.assign(V_MEGA.state(W2, l), { mega: true, megaScale: 2, split: 1 }));
      for (const L of C.cross) markLine(W, L.x0 * w, L.x1 * w, (lt - 1.0) / 1.5, 0.55);
      for (const M of C.mort) markCircle(W, M.x * w, 1.2, (lt - (M.c + M.T + 0.45 - 1.5)) / 1.5, 0.12);
      const s = V_MEGA.state(W, lt);
      const info = drawMega(ctx, s);
      drawTanks(W);
      // TWIN STINGER BEAMS: both stingers fire; the two beams sweep in opposite directions and cross.
      // (Plan C task C10, edit c) drawn by def.attacks; a.art carries this view's own values
      ATTACKS.twin_stinger_beams.draw(ctx, sceneAtk('twin_stinger_beams', 0.9, 2.5, { b0: 2.5, lines: C.cross, tips: info.tails.map((T) => T.tip), fade: [0] }, W), 0, sceneP(W, 'front'));
      // CLAW MORTAR: the claw cannons lob big crystal shells. Each is a real 3D gem that
      // tumbles on a world ballistic arc from the muzzle (where the cannon really points at
      // that moment) to the floor, with a trail along its 3D path; over the red circle it
      // bursts and a rain of small 3D shards falls through depth onto the circle.
      if (!C.mortShots) {
        C.mortShots = []; C.mortRain = [];
        C.mort.forEach((M, i) => {
          const inf = buildRig(null, Object.assign(V_MEGA.state(W, M.c), { mega: true, megaScale: 2, split: 1 }), SPEC.boss, W.cam);
          const hd = inf.claws[i] && inf.claws[i].hand, tg = W.floor(M.x, i ? -0.4 : 0.4);
          C.mortShots.push({ p0: hd ? fPt(hd, 1.22, 0.24, 0) : vadd(tg, [0, 3, 0]), tgt: vadd(tg, [0, 1.6, 0]), T: M.T, t0: M.c, seed: 90 + i, g: 22 });
          for (let j = 0; j < 9; j++) {
            const an = hash(i, j, 3) * TAU, d = 0.25 + 0.95 * hash(j, i, 5), top = vadd(tg, [Math.cos(an) * d * 0.4, 1.6, Math.sin(an) * d * 0.3]);
            C.mortRain.push({ p0: top, tgt: vadd(tg, [Math.cos(an) * d, 0, Math.sin(an) * d * 0.6]), T: 0.42 + 0.2 * hash(j, i, 9), t0: M.c + M.T + 0.03 * j, seed: 200 + i * 20 + j });
          }
        });
      }
      // (Plan C task C10, edit c) drawn by def.attacks; a.art carries this view's own values (the muzzle flashes
      // and air bursts, the shells, the rain, then each landing with its damage number after it)
      const mortA = sceneAtk('claw_mortar', 5.4, 7.35, { mort: C.mort, shots: C.mortShots, rain: C.mortRain, hands: C.mort.map((M, i) => info.claws[i] && info.claws[i].hand) }, W);
      ATTACKS.claw_mortar.draw(ctx, mortA, 0, sceneP(W, 'front', ['burst', 'shells', 'rain']));
      for (let i = 0; i < C.mort.length; i++) {
        ATTACKS.claw_mortar.draw(ctx, mortA, 0, sceneP(W, 'front', ['impact' + i]));
        const M = C.mort[i], ia = lt - M.c - M.T - 0.45;
        if (ia >= 0 && ia < 1.0) { const tx = M.x * w; popTxt(W, tx, W.G(tx) - u * 1.4, ia, '-18', '#ff8a6e'); }
      }
      drawShells(W); drawHits(W);
      callout(W, 'TWIN STINGER BEAMS', age(lt, 1.0, 12), 2.4);
      callout(W, 'CLAW MORTAR', age(lt, 5.4, 12), 2.2);
    },
    tag: () => ({ a: 'MEGA FORM', b: 'TWINSTING', sub: '15+ players  |  its own armour flies in and locks on', mega: true }),
  };

  // ---- TURN (10 s): left -> right through the FRONT, then back through the BACK ----------------
  const V_TURN = {
    P: 10, phase: 1,
    u: (W) => Math.min(W.h * 0.155, W.w * 0.072) / BK,          // the close-up keeps its framing (no tanks)
    setup(W) {
      const C = {};
      C.home = W.floor(0.5, 0);
      C.yaw = (t) => { t = wrap(t, 10); return t < 1 ? YL : t < 4 ? lerp(YL, YR, eIO((t - 1) / 3)) : t < 5 ? YR : t < 8 ? lerp(YR, YL - TAU, eIO((t - 5) / 3)) : YL; };
      C.rootAt = (tau) => ({ o: C.home, F: yawF(C.yaw(tau)), U: UP });
      return C;
    },
    draw(W) {
      const C = W.C, ctx = W.ctx, lt = W.lt, u = W.u;
      // a turntable ring on the floor: a true ground ellipse with a heading pointer
      const Fl = frameFU(C.home, [1, 0, 0], [0, 1, 0], 1), y = C.yaw(lt);
      ctx.save();
      planeRing(ctx, W.cam, Fl, 2.35, [255, 210, 63], 0.35, 1.5);
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * TAU, p0 = P2(W.cam, fPt(Fl, Math.cos(a) * 2.2, 0, Math.sin(a) * 2.2)), p1 = P2(W.cam, fPt(Fl, Math.cos(a) * 2.35, 0, Math.sin(a) * 2.35));
        ctx.strokeStyle = 'rgba(255,210,63,0.35)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
      }
      const tip = P2(W.cam, fPt(Fl, Math.cos(y) * 2.75, 0, Math.sin(y) * 2.75)), bl = P2(W.cam, fPt(Fl, Math.cos(y + 0.12) * 2.45, 0, Math.sin(y + 0.12) * 2.45)), br = P2(W.cam, fPt(Fl, Math.cos(y - 0.12) * 2.45, 0, Math.sin(y - 0.12) * 2.45));
      poly(ctx, [tip[0], tip[1], bl[0], bl[1], br[0], br[1]], 'rgba(255,210,63,0.85)');
      ctx.restore();
      const s = { t: W.t, cam: W.cam, rootAt: C.rootAt, gaitHz: 2.5, size: 'S', phase: 1, hp: 1, reduced: W.red, act: 'idle' };
      drawBoss(ctx, s);
      // what the viewer is seeing right now
      const deg = ((((y * 180) / Math.PI) % 360) + 360) % 360;
      const view = deg < 25 || deg > 335 ? 'RIGHT SIDE' : deg < 70 ? '3/4 FRONT' : deg < 110 ? 'FRONT' : deg < 155 ? '3/4 FRONT' : deg < 205 ? 'LEFT SIDE' : deg < 250 ? '3/4 BACK' : deg < 290 ? 'BACK' : '3/4 BACK';
      if (W.hud) label(ctx, view + '   ' + Math.round(deg) + ' deg', W.w * 0.5, W.h - Math.max(14, W.h * 0.06), clamp(W.h * 0.042, 13, 18), '#ffe9a8', 'center', 1, 700);
    },
    tag: () => ({ a: '3D TURN', b: 'A REAL ROTATION', sub: 'through its 3/4 views: near and far legs swap' }),
  };

  // ---- DAMAGE (8 s): the four stages side by side ------------------------------------------------
  const V_DMG = {
    P: 8, phase: 2,
    u: (W) => Math.min(W.h * 0.12, W.w / 4 / 4.4) / BK,          // the close-up keeps its framing (no tanks)
    draw(W) {
      const ctx = W.ctx, w = W.w, h = W.h, u = W.u;
      const stages = [[1, '100%', 'LIGHT SCUFFS'], [0.6, '60%', 'CRACKS, MISSING PLATE'], [0.25, '25%', 'TORN PLATE, BROKEN LEG'], [0.08, '8%', 'CRITICAL: LIGHTS FAIL']];
      // a dark deck so all four stand on one line
      const deck = h * 0.74;
      ctx.fillStyle = 'rgba(10,6,20,0.82)'; ctx.fillRect(0, deck, w, h - deck);
      ctx.fillStyle = '#ffd23f'; ctx.globalAlpha = 0.6; ctx.fillRect(0, deck, w, 2); ctx.globalAlpha = 1;
      stages.forEach((st, i) => {
        const x = w * (0.115 + i * 0.245);
        const cam = makeCam(x, deck, W.ub, { e: 0.4 });
        const y = 0.66 + 0.32 * Math.sin(W.t * 0.7 + i * 1.3) * (W.red ? 0.4 : 1);
        drawBoss(ctx, { t: W.t + i * 0.9, cam, yaw: y, size: 'S', phase: i >= 2 ? 3 : i === 1 ? 2 : 1, hp: st[0], reduced: W.red, act: 'idle' });
        const fs = clamp(h * 0.05, 14, 22), fs2 = clamp(h * 0.033, 12, 15);
        label(ctx, st[1], x, deck + fs * 0.9, fs, ['#3ce88f', '#ffd23f', '#ff8a2e', '#ff4b4b'][i], 'center', 1, 700);
        if (h >= 250) label(ctx, st[2], x, deck + fs * 0.9 + fs2 * 1.5, fs2, '#e0dcf2', 'center', 1, 600);
      });
    },
    tag: () => ({ a: 'DAMAGE', b: 'FOUR STAGES', sub: 'every stage adds its own wounds; smoke stays thin and rises' }),
  };

  // ======================================================================================
  // FUSION  -  the CRYSTAL SCORPION suits up into TWINSTING  (6.0 s, a pure function of t)
  // ======================================================================================
  // STORYBOARD (world units = boss units, BK tank heights each; the boss stands at the origin facing the camera
  // three-quarters; +z is toward the viewer; every part below is a real 3D mesh rendered in
  // the SAME depth-sorted pass as the boss, so it passes in front of or behind the body
  // correctly, and every part has an obvious socket on the boss's own bones).
  //
  // BEAT 0  0.00-0.80  THE CALL
  //   Killcam-style letterbox slides in (0.0-0.5). The fight pauses: the last shell already in
  //   flight lands at 0.6, every tank lowers its barrel to "hold fire". The scorpion turns to
  //   face the camera 3/4, REARS UP (front lifts 17 degrees about the rear hips), spreads both
  //   claws wide and opens them, raises its tail straight up. Its core flares and a call pulse
  //   leaves the stinger: one ring expands across the FLOOR (a true ground ellipse) and one
  //   vertical ring expands toward the cave walls; the wall crystals answer with glows where
  //   the parts will come from. Camera dollies in (zoom 1.00 -> 1.10) and starts a slow orbit
  //   (yaw 0 -> +0.10 rad) so near and far layers separate (parallax).
  // BEAT 1  0.80-1.80  LEG ARMOUR - why first: it plants the legs before the heavy parts.
  //   Eight crystal-and-brass greaves. The four REAR ones break out of the BACK WALL (z = -7,
  //   small, hazed), arc up and forward over the body, grow with perspective and tumble to show
  //   their bevelled edges, spin to align with the thigh and sleeve onto it (locks 1.42-1.66).
  //   The four FRONT ones come from IN FRONT of the camera (z = +8, huge, low in frame), sweep
  //   back in and shrink to size (locks 1.55-1.79). Each leg LIFTS to take its greave, then
  //   stamps down: clamp ring, sparks, heat glow, a puff of steam.
  // BEAT 2  1.80-2.80  CLAW CANNONS - the Iron Man moment.
  //   Two giant gauntlets with barrels and fins. The left one swings in from the front-left
  //   (z +7), barrel-rolling once so its whole side and edge thickness pass the camera; the
  //   right one comes from behind-right (z -6) and passes BEHIND the body before turning in.
  //   Both settle in FRONT of the claws, aligned with the forearms; the scorpion PUNCHES both
  //   claws forward into them (2.2-2.6). Locks 2.45 / 2.62: three bolts slam home around each
  //   cuff, orange heat glow, steam, a 2 px shake.
  // BEAT 3  2.80-3.60  SECOND TAIL - its own spine, so it docks into its own spine.
  //   The rear back plate swings OPEN over the core and a brass collar rises (2.75-3.0); the
  //   first tail steps aside (it swings out to one side). A second tail drops from the
  //   roof crack (z -4, high) BASE FIRST, its segments trailing like a chain along one 3D
  //   curve over the body, casting a moving shadow on the plates; the base plugs into the
  //   collar (lock 3.45: core flares, energy runs up both tails) and the rest coils into its
  //   pose. The plate closes around the twin tail roots.
  // BEAT 4  3.60-4.40  CRYSTAL ARMOUR - the shell goes on last, from the outside in.
  //   Four flank shields fly in from the sides (z +-2) and clamp onto its flanks (3.95-4.05).
  //   Four tall crest blades and a three-point crown fall from the roof, rear to front
  //   (3.60-4.40), alternating in front of and behind the tail, slowly spinning about their
  //   long axes, decelerating, then SLAM into the back plates; their shadows sharpen on the
  //   plates as they land; the body dips under each slam.
  // BEAT 5  4.40-5.40  POWER SURGE + GROWTH
  //   A wave of light runs out from the core through every locked part. The scorpion rises
  //   from its crouch and GROWS from size L (1.3) to 2.0 (ease, small overshoot) while the camera pulls
  //   back (zoom 1.13 -> 1.00) and the orbit returns to 0. At 4.9 a shock ring crosses the floor
  //   (3D ring), dust rolls out, the two nearest tanks reverse away. One soft golden tint
  //   (never white), one 5 px shake.
  // BEAT 6  5.40-6.00  REVEAL
  //   Roar pose: claws spread up, cannons glowing, the twin tails cross. A name card rises in:
  //   MEGA badge + TWINSTING + its new weapons. Letterbox slides out (5.55-6.00); the
  //   tanks raise their barrels (the fight resumes at 6.0).
  // REDUCED MOTION: same timing and order; no shake, no tint, no sparks; parts glide in on
  // gentle arcs without tumbling; the growth switches instantly from L to the mega size at
  // 4.9 s (no crossfade); camera still (no dolly, no orbit).
  // SCALE (REVISION 2): world units are boss units; the fusion's camera is eased out to uMin (26 px
  // tanks at 874x402), which keeps TWINSTING, 8.0 tank heights tall, clear of the letterbox.
  const FUS = { T: 6, P: 8 };
  const FLYERS = (() => {
    const L = [];
    const back = [[0, 3, 0.8], [1, 3, 0.88], [0, 2, 0.96], [1, 2, 1.04]], front = [[0, 1, 1.0], [1, 1, 1.08], [0, 0, 1.16], [1, 0, 1.24]];
    for (const [sd, li, tl] of back) L.push({ id: 'g' + sd + li, grp: 'greave', tL: tl, tA: tl + 0.62, from: [(sd ? 1 : -1) * (2.4 + li * 0.5), 3.4 + li * 0.3, -7], cave: sd ? (li === 3 ? 0.9 : 0.82) : (li === 3 ? 0.1 : 0.18), z: -7, spin: 7, app: [0.25, 0.9, 0], leg: sd * 4 + li });
    for (const [sd, li, tl] of front) L.push({ id: 'g' + sd + li, grp: 'greave', tL: tl, tA: tl + 0.55, from: [(sd ? 1 : -1) * (3.2 + li * 0.8), -0.4, 8], spin: 6, app: [0.25, 0.9, 0], leg: sd * 4 + li });
    L.push({ id: 'G0', grp: 'gaunt', tL: 1.75, tA: 2.45, from: [-5.2, 1.4, 7], spin: 9, roll: true, app: [1.6, 0.12, 0], via: [-3.4, 2.6, 4.5] });
    L.push({ id: 'G1', grp: 'gaunt', tL: 1.85, tA: 2.62, from: [5.6, 2.9, -6], cave: 0.74, z: -6, spin: 8, roll: true, app: [1.6, 0.12, 0], via: [2.6, 3.2, -3.2] });
    const fl = [[0, 0, 3.55, 4.0], [1, 0, 3.6, 4.05], [0, 1, 3.66, 3.97], [1, 1, 3.71, 4.02]];
    for (const [sd, i, tl, ta] of fl) L.push(Object.assign({ id: 'f' + sd + i, grp: 'flank', tL: tl, tA: ta, from: [(sd ? 1 : -1) * 6.2, 1.6 + i * 0.5, (i ? -2 : 2)], spin: 6, app: [0, 1.3, 0] }, i ? { cave: sd ? 0.95 : 0.05, z: -4 } : {}));
    [3.6, 3.68, 3.76, 3.84].forEach((tl, i) => L.push({ id: 'c' + i, grp: 'crest', tL: tl, tA: tl + 0.46, from: [(i % 2 ? 0.8 : -0.8), 7.5, (i % 2 ? -1.6 : 1.4)], cave: 0.47 + i * 0.02, z: i % 2 ? -5 : -3, spin: 4, app: [0, 1.7, 0], slam: true }));
    L.push({ id: 'K', grp: 'crown', tL: 3.94, tA: 4.38, from: [0.4, 7.8, 1.2], cave: 0.5, z: -2, spin: 4, app: [0, 1.5, 0], slam: true });
    return L;
  })();
  const T2 = { t0: 2.8, t1: 3.62, lock: 3.45 };
  const FY = 2.3;
  const ML = Math.PI - 0.55;                          // the mega view's facing-left yaw
  const fusionYaw = (t) => (t < 0.8 ? lerp(YL, FY, eIO(t / 0.8)) : t < 4.4 ? FY + 0.06 * Math.sin((t - 0.8) * 1.7) * kIn(t, 0.8, 1.4) * (1 - kIn(t, 3.8, 4.4)) : lerp(FY, ML, eIO((t - 4.4) / 1.6)));
  function flyerSet() { return set0(); }
  function bez(P0, P1, P2_, P3, k) {
    const a = 1 - k;
    return [0, 1, 2].map((c) => a * a * a * P0[c] + 3 * a * a * k * P1[c] + 3 * a * k * k * P2_[c] + k * k * k * P3[c]);
  }
  function fusionPose(W, t, red) {
    const s = { t, cam: W.camF, size: 'S', phase: 2, hp: 0.9, reduced: red, act: 'idle' };
    const y = (tt) => fusionYaw(clamp(tt, 0, 8));
    s.rootAt = (tau) => ({ o: W.home, F: yawF(y(tau)), U: UP });
    s.gaitHz = 2.5;
    const call = sm(t / 0.7), endCall = 1 - sm((t - 0.8) / 0.6);
    let rear = call * endCall + 0.35 * kIn(t, 0.9, 1.3) * (1 - kIn(t, 1.7, 2.0)) + 0.18 * kIn(t, 2.8, 3.1) * (1 - kIn(t, 3.4, 3.7));
    const relax = t < 6 ? 1 : 1 - sm((t - 6.3) / 0.8);
    rear += 0.4 * sm((t - 4.6) / 0.6) * relax;
    s.rear = c01(rear);
    // the call throws the claws wide; the reveal presents the new claw cannons to both sides
    s.spread = c01(call * endCall);
    s.present = sm((t - 4.95) / 0.55) * relax;
    s.thrust = sm((t - 2.05) / 0.3) * (1 - sm((t - 2.75) / 0.35));
    const op = 0.15 + 0.7 * Math.max(call * endCall, s.spread) + 0.45 * s.present * bump(t, 5.15, 5.75);
    s.open = [op, op];
    // locks: the leg lifts to take its greave, then stamps; the body dips under each slam
    s.legLift = new Array(8).fill(0);
    let crouch = 0.2 * kIn(t, 0.9, 1.2) * (1 - kIn(t, 1.8, 2.1));
    for (const F of FLYERS) {
      if (F.grp === 'greave') s.legLift[F.leg] = (red ? 0.1 : 0.2) * bump(t, F.tA - 0.32, F.tA + 0.06);
      if (F.slam) crouch += 0.22 * bump(t, F.tA, F.tA + 0.22);
      if (F.grp === 'gaunt') crouch += 0.1 * bump(t, F.tA, F.tA + 0.2);
    }
    crouch += 0.3 * bump(t, 4.4, 4.75);
    s.crouch = c01(crouch);
    s.plateOpen = sm((t - 2.75) / 0.25) * (1 - sm((t - 3.55) / 0.3));
    s.split = sm((t - 2.8) / 0.4);
    s.tail2 = t >= T2.t1;
    s.armour = { collar: t >= 2.9 };
    for (const F of FLYERS) if (t >= F.tA) s.armour[F.id] = 1;
    if (t >= 5.1) s.lam = -0.7 * sm((t - 5.1) / 0.5) * relax;       // the twin tails cross
    s.surge = bump(t, 4.4, 5.5);
    s.charge = 0.6 * bump(t, 0.2, 0.9);
    return s;
  }
  // growth: 0 -> 1 with a small overshoot. The boss starts the fusion at size L (FUS_L = 1.3x S: at
  // 15+ players it was already at L, like the other four) and grows to the mega form at 2x S.
  // REDUCED MOTION (owner, REVISION 2): the growth SWITCHES INSTANTLY at GROW_SNAP, the middle of the
  // growth beat where the shock ring leaves its feet: one size, then the other, never both at once.
  const FUS_L = 1.3, GROW_SNAP = 4.9;
  const growK = (t) => { if (t < 4.4) return 0; if (t >= 5.4) return 1; const k = (t - 4.4) / 1.0; return sm(k) + 0.035 * bump(k, 0.6, 1); };
  function fusionCam(W, t, red) {
    const z = red ? 1 : t < 0.8 ? lerp(1, 1.32, eOut(t / 0.8)) : t < 4.4 ? lerp(1.32, 1.37, (t - 0.8) / 3.6) : t < 5.4 ? lerp(1.37, 1, sm((t - 4.4) / 1.0)) : 1;
    const om = red ? 0 : t < 0.8 ? 0.1 * eOut(t / 0.8) : t < 4.4 ? lerp(0.1, -0.12, eIO((t - 0.8) / 3.6)) : t < 5.4 ? lerp(-0.12, 0, sm((t - 4.4) / 1.0)) : 0;
    return { z, om };
  }
  // o.arenaCam (the convention all five bosses share): the page forwards info.cam to the arena's
  // draw as o.cam, so the dolly runs through WB_ARENA_CAM and every background plane parallaxes by
  // its own camera depth (P5: the Geode's cave walls ride the play-plane camera, cave.camK 1, as the floor
  // does; the far dome barely moves). The 3D camera is
  // then derived from the arena's play-plane transform, so the boss, its parts and the tanks sit
  // exactly on the arena's floor. Without it the backdrop is dollied as one picture (zb below).
  function acOf(W) {
    const AC = window.WB_ARENA_CAM;
    return W.o && W.o.arenaCam && typeof W.o.backdrop === 'function' && AC && typeof AC.xf === 'function' && typeof AC.clamp === 'function' ? AC : null;
  }
  function fusionArenaCam(W, t) {
    const AC = acOf(W);
    if (!AC) return null;
    const cz = fusionCam(W, t, W.red), pivotY = W.G(W.w * 0.5) - W.ub * 1.1;
    return AC.clamp({ x: 0.5 + cz.om * 0.12, y: (pivotY + (W.h / 2 - pivotY) / cz.z) / W.h, z: cz.z });
  }
  function fusionCamObj(W, t) {
    const cz = fusionCam(W, t, W.red), pivotY = W.G(W.w * 0.5) - W.ub * 1.1;
    const ac = fusionArenaCam(W, t);
    if (ac) {
      const T = acOf(W).xf(ac, W.w, W.h, 1), gx = W.w * 0.5, gy = W.G(gx);
      return makeCam(T[0] * gx + T[1], T[0] * gy + T[2], W.ub * T[0], { yaw: cz.om });
    }
    return makeCam(W.w * 0.5, pivotY + (W.G(W.w * 0.5) - pivotY) * cz.z, W.ub * cz.z, { yaw: cz.om });
  }
  function drawFusion(W, tIn, exported) {
    // u here is the BOSS unit: every effect of the fusion rides on the boss
    const ctx = W.ctx, w = W.w, h = W.h, u = W.ub, red = W.red;
    // (Plan C task C10, edit d) the fusion's growth dust and its lock-on sparks and puffs thin with o.cine
    // (o.quality) as the finale's do: every count is nq(n, W.q), so at the default (cine 1) nothing changes
    W.q = qOf(W.o || {});
    const t = clamp(tIn, 0, FUS.P);
    const S = flyerSet();
    // ---- camera: dolly + slight orbit around a pivot above the boss; background parallax
    const cz = fusionCam(W, t, red), pivotY = W.G(w * 0.5) - u * 1.1;
    W.camF = fusionCamObj(W, t);
    const zb = 1 + (cz.z - 1) * 0.55, px = -cz.om * w * 0.12;
    const shake = red ? 0 : Math.max(2 * bump(t, 2.45, 2.65), 2 * bump(t, 2.62, 2.82), 5 * (t > 4.9 && t < 5.4 ? 1 - (t - 4.9) / 0.5 : 0));
    ctx.save();
    if (shake > 0.05) ctx.translate(Math.sin(t * 91) * shake, Math.cos(t * 77) * shake * 0.7);
    const acCam = fusionArenaCam(W, t);
    const playBase = W.game ? ctx.getTransform() : null;   // (P9) the backdrop's base, for drawPlay
    if (acCam) { ctx.save(); W.o.backdrop(ctx, w, h, W.t, { view: 'fusion', phase: 2, dark: 0, reduced: red, lights: null, cam: acCam }); ctx.restore(); }
    else {
      ctx.save();
      ctx.translate(w * 0.5 + px, pivotY); ctx.scale(zb, zb); ctx.translate(-w * 0.5, -pivotY);
      if (typeof W.o.backdrop === 'function') { ctx.save(); W.o.backdrop(ctx, w, h, W.t, { view: 'fusion', phase: 2, dark: 0, reduced: red, lights: null }); ctx.restore(); }
      else neutralStage(ctx, w, h, W.G);
      ctx.restore();
    }
    // tanks ride the same camera (projected from their world spots)
    W.camT = (x, gy) => { const p = unproject(W.cam, x, gy, 0), f = fOf(W.camF, p), q = P2(W.camF, p); return [q[0], q[1], f * cz.z]; };
    // ---- the call: the wall crystals answer, then each part breaks out where it glowed
    W.cave = caveOf(W);
    for (const F of FLYERS) F.from0 = fromOf(W, F);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (const F of FLYERS) {
      if (F.cave == null) continue;
      const q = P2(W.camF, F.from0), a = bump(t, 0.3, 1.1) * 0.5 + bump(t, F.tL - 0.35, F.tL + 0.12);
      if (a <= 0.01) continue;
      glow(ctx, q[0], q[1], u * 0.9, [255, 190, 90], 0.45 * a * (red ? 0.6 : 1));
      if (!red && t > F.tL - 0.12 && t < F.tL + 0.12) star4(ctx, q[0], q[1], u * 0.5 * bump(t, F.tL - 0.12, F.tL + 0.12), u * 0.08, rgbS([255, 236, 180], 0.9));
    }
    ctx.restore();
    // ---- the boss + every flying part, in ONE depth-sorted 3D pass
    const s = fusionPose(W, t, red);
    const gk = red ? (t >= GROW_SNAP ? 1 : 0) : growK(t);
    const allIn = t >= 4.4;
    const flying = [];
    const extra = (R, info) => {
      const sockets = {};
      for (const A of armourList(info)) sockets[A.id] = A;
      for (const A of flankList(info)) sockets[A.id] = A;
      for (const F of FLYERS) {
        if (t < F.tL - 0.05 || t >= F.tA) continue;
        const A = sockets[F.id];
        if (!A) continue;
        const fr = flyerFrame(W, F, A, t, red, info.m);
        flying.push({ F, A, fr });
        const al = c01((t - F.tL + 0.05) / 0.15) * (fr.near > 5 ? 0.85 : 1);
        for (const it of A.items) rAdd(R, it[0], it[1] ? fMul(fr.F, it[1]) : fr.F, { alpha: al, haze: c01(-fr.F.o[2] / 7) * 0.4, bias: 0.02 });
        // its trail along the true 3D path, just behind it
        rCustom(R, vzOf(W.camF, fr.F.o) - 0.08, (c2) => trail(c2, W, F, A, t, red, info.m));
        // its shadow on the floor (drawn first) and on the boss's back as it comes down over the body
        const fp = fr.F.o, hgt = Math.max(0, fp[1] - W.home[1]);
        rCustom(R, -1e4, (c2) => { const Fl = frameFU([fp[0], W.home[1], fp[2]], [1, 0, 0], UP, 1); poly(c2, planeDisc(W.camF, Fl, 0, 0, A.r * 1.3 * (1 + hgt * 0.2), A.r * (1 + hgt * 0.2), 14), 'rgba(6,3,14,' + (0.32 / (1 + hgt * 0.45) * al).toFixed(3) + ')'); });
        if (F.slam || F.grp === 'crest' || F.grp === 'crown') shadowOnBack(R, W, info, fr.F.o, A.r);
      }
      // the second tail, base first, trailing like a chain
      if (t >= T2.t0 - 0.05 && t < T2.t1) tail2Flight(R, W, info, t, red);
    };
    const drawAt = (scale, alpha) => drawBoss(ctx, Object.assign({}, s, allIn ? { mega: true, megaScale: scale } : { scale }, { alpha, extra }));
    // the call rings: one across the floor, one standing up (both real 3D circles)
    if (t > 0.3 && t < 1.4) {
      const k = (t - 0.3) / 1.1, Fl = frameFU(W.home, [1, 0, 0], UP, 1);
      planeRing(ctx, W.camF, Fl, 0.8 + 7 * eOut(k), [255, 200, 90], 0.7 * (1 - k), Math.max(2, u * 0.08));
    }
    const info = drawAt(FUS_L + (2 - FUS_L) * gk, 1);
    if (t > 0.3 && t < 1.4) {
      const k = (t - 0.3) / 1.1, Fv = { o: info.sting.w, a: [1, 0, 0], b: [0, 0, 1], c: [0, -1, 0], m: 1 };
      planeRing(ctx, W.camF, Fv, 0.4 + 9 * eOut(k), [255, 120, 210], 0.55 * (1 - k), Math.max(1.5, u * 0.06));
    }
    // ---- lock effects (clamp ring, sparks, heat, steam), riding on the socket
    const sockets = {};
    for (const A of armourList(info)) sockets[A.id] = A;
    for (const A of flankList(info)) sockets[A.id] = A;
    for (const F of FLYERS) { const a = t - F.tA; if (a >= 0 && a < 1.0 && sockets[F.id]) lockFx(ctx, W, sockets[F.id], a, red, F); }
    if (t >= T2.lock && t < T2.lock + 1 && info.tails[1]) lockFx(ctx, W, { F: info.tails[1].segs[0], grp: 'tail', r: 0.3 }, t - T2.lock, red, { grp: 'tail' });
    // ---- power surge: a wave of light from the core out through every locked part
    if (t > 4.4 && t < 5.7) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      for (const id in sockets) {
        const A = sockets[id], d = vlen(vsub(A.F.o, info.coreW)) / info.m;
        const k = bump(t, 4.45 + d * 0.13, 4.85 + d * 0.13);
        if (k <= 0) continue;
        const q = P2(W.camF, A.F.o);
        glow(ctx, q[0], q[1], info.K * 0.32, [255, 200, 90], (red ? 0.2 : 0.34) * k);
      }
      const cq = P2(W.camF, info.coreW);
      glow(ctx, cq[0], cq[1], info.K * 0.9, [90, 230, 255], 0.38 * bump(t, 4.4, 5.0));
      ctx.restore();
    }
    // ---- growth shock across the floor + dust
    const ga = t - 4.9;
    if (ga > 0 && ga < 0.9) {
      const Fl = frameFU(W.home, [1, 0, 0], UP, 1);
      planeRing(ctx, W.camF, Fl, 1.5 + 6 * eOut(ga / 0.8), [255, 210, 120], 0.75 * (1 - ga / 0.9), Math.max(2, u * 0.12));
      for (let i = 0, nP = nq(14, W.q); i < nP; i++) {
        const an = (i / nP) * TAU, d = 2.5 + 3 * eOut(ga / 0.9);
        const p = P2(W.camF, [W.home[0] + Math.cos(an) * d, W.home[1] + 0.2, W.home[2] + Math.sin(an) * d * 0.7]);
        puff(ctx, p[0], p[1], u * (0.3 + 0.5 * ga), i, [140, 110, 170], 0.4 * (1 - ga / 0.9));
      }
    }
    // ---- tanks: hold fire, then back away from the growing boss
    if (W.game) {
      // (P9) game mode: no demo tanks and no shell; the game draws its terrain and tanks here instead, under the
      // arena's play-plane transform (the demo tanks are projected through the 3D camera, so the transform is
      // set here from the backdrop's base and the camera it was handed)
      if (typeof W.o.drawPlay === 'function') {
        ctx.save();
        if (acCam) { const X = acOf(W).xf(acCam, w, h, 1); ctx.setTransform(playBase); ctx.transform(X[0], 0, 0, X[0], X[1], X[2]); }
        try { W.o.drawPlay(ctx, acCam || { x: 0.5, y: 0.5, z: 1 }, { w, h, r: W.r }); } catch (e) { if (!W.playErr) W.playErr = e; }
        finally { ctx.restore(); }
      }
    } else {
      W.shots = W.C.shots; prepShots(W);
      drawTanks(W, { hold: t < 6 ? sm((t - 0.3) / 0.5) * (1 - sm((t - 5.7) / 0.3)) : 0 });
      drawShells(W);
      for (const sh of W.C.shots) {
        const a = age(W.lt, sh.t0, W.P) - sh.T;
        if (a >= 0 && a < 0.8) { const tg = sh.sol.tg; hitSpark(ctx, tg[0], tg[1], a, W.u * 0.3, red, false); }
      }
    }
    ctx.restore();
    // ---- one soft golden tint at the surge (never white; never under reduced motion)
    if (!red) { const tk = bump(t, 4.9, 5.35) * 0.14; if (tk > 0.004) { ctx.fillStyle = rgbS([255, 214, 120], tk); ctx.fillRect(0, 0, w, h); } }
    // ---- letterbox (killcam idiom) + labels, then the name card (P9: in game mode only the letterbox's vignette;
    // the game draws its own bars by fusionLetterbox)
    letterbox(W, t, exported);
    if (!W.game) nameCard(W, t, exported);
    W.camT = null;
    return info;
  }
  function flankList(info) {
    const S = flankSet(), L = [], B = info.B;
    for (let sd = 0; sd < 2; sd++) for (let i = 0; i < 2; i++) {
      const sg = sd ? -1 : 1, x = i ? -0.55 : -0.05;
      const o = fPt(B, x, 0.03, sg * 0.56);
      L.push({ id: 'f' + sd + i, grp: 'flank', F: fAxis(o, fVec(B, 1, 0, 0), fVec(B, 0, 0.3, sg), info.m), items: [[S, null]], r: 0.3 });
    }
    return L;
  }
  let FLANK = null;
  const flankSet = () => FLANK || (FLANK = loft(PR_RIDGE, [{ x: -0.26, sy: 0.08, sz: 0.2 }, { x: 0, sy: 0.12, sz: 0.24 }, { x: 0.26, sy: 0.08, sz: 0.2 }], byUp('cit', 'brass', -0.3)));
  // a flying part's frame at time t: a cubic 3D arc into the approach point, then a straight
  // insert along the socket's own axis; tumbling, then spin-to-align over the last 40%
  // where a part starts: on the arch crystals or the roof crack as seen at its launch moment
  // (through that moment's camera and background parallax), else its own point in space
  function unprojectAny(cam, sx, sy, z) {
    let x = (sx - cam.ox) / cam.k, y = (cam.oy - sy) / cam.k;
    const o = [0, 0];
    for (let i = 0; i < 14; i++) { proj(cam, x, y, z, o, 0); const f = fOf(cam, [x, y, z]); x += (sx - o[0]) / (cam.k * f * Math.max(0.3, cam.cw)); y -= (sy - o[1]) / (cam.k * f * cam.ce); }
    return [x, y, z];
  }
  function fromOf(W, F) {
    if (F.cave == null || !W.cave) return F.from;
    const ac = fusionArenaCam(W, F.tL);
    const key = 'from' + F.id + (ac ? 'a' : '');
    if (W.C[key]) return W.C[key];
    const cz = fusionCam(W, F.tL, W.red), zb = 1 + (cz.z - 1) * 0.55, px = -cz.om * W.w * 0.12, pivotY = W.G(W.w * 0.5) - W.ub * 1.1;
    const a = W.cave.atPx(F.cave), x0 = a.x + a.nx * W.h * 0.05, y0 = a.y + a.ny * W.h * 0.05;
    let sx = (x0 - W.w / 2) * zb + W.w / 2 + px, sy = (y0 - pivotY) * zb + pivotY;
    if (ac) {
      // the crystal sits on the cave wall, a background plane drawn at the arena's cave CAMERA depth: (P5) the Geode
      // draws its cave plane in the play-plane camera (cave.camK 1, spec 3.0); an arena without camK keeps it at cave.k
      const cv = window.WB_ARENAS && WB_ARENAS.geode && WB_ARENAS.geode.cave;
      const kc = (cv && (cv.camK != null ? cv.camK : cv.k)) || 0.3;
      const Tk = acOf(W).xf(ac, W.w, W.h, kc);
      sx = Tk[0] * x0 + Tk[1]; sy = Tk[0] * y0 + Tk[2];
    }
    const p = unprojectAny(fusionCamObj(W, F.tL), sx, sy, F.z);
    W.C[key] = p;
    return p;
  }
  function flyerPath(F, A, t, m) {
    const from = F.from0 || F.from;
    const app = fPt(A.F, F.app[0], F.app[1], F.app[2]);
    const via = F.via || [lerp(from[0], app[0], 0.45), Math.max(from[1], app[1]) + 1.6, lerp(from[2], app[2], 0.6)];
    const appDir = vsub(app, A.F.o);
    const P1 = F.via ? via : vlerp(from, via, 0.9), P2_ = vmad(app, appDir, 0.8);
    const k = c01((t - F.tL) / (F.tA - F.tL));
    if (k < 0.8) return { p: bez(from, P1, P2_, app, eIO(k / 0.8) * 0.96 + 0.04 * (k / 0.8)), k, app };
    const q = (k - 0.8) / 0.2;
    return { p: vlerp(app, A.F.o, F.slam ? eIn(q) : eOut(q) * 0.3 + eIn(q) * 0.7), k, app };
  }
  function flyerFrame(W, F, A, t, red, m) {
    const P = flyerPath(F, A, t, m);
    const sockQ = qBasis(vnorm(A.F.a), vnorm(A.F.b), vnorm(A.F.c));
    const ax = vnorm([hash(F.id.length, F.tL * 7) - 0.5, hash(F.tL, 3) - 0.5 + (F.roll ? 0 : 0.6), hash(F.tA, 5) - 0.5]);
    const q0 = qMul(qAxis([0.3, 1, 0.2], hash(F.tL * 13, 1) * TAU), sockQ);
    let qT = red ? sockQ : qMul(qAxis(F.roll ? vnorm(A.F.a) : ax, (t - F.tL) * F.spin * (F.roll ? 1.1 : 1)), q0);
    const wA = red ? 1 : sm((P.k - 0.45) / 0.4);
    const q = qSlerp(qT, sockQ, wA);
    const fr = fQ(P.p, q, m);
    return { F: fr, near: P.p[2] };
  }
  function trail(ctx, W, F, A, t, red, m) {
    const pts = [];
    for (let j = 0; j <= 7; j++) { const tt = t - j * 0.028; if (tt < F.tL) break; pts.push(P2(W.camF, flyerPath(F, A, tt, m).p)); }
    if (pts.length < 2) return;
    ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
    for (let j = 0; j < pts.length - 1; j++) {
      const f = 1 - j / (pts.length - 1);
      ctx.strokeStyle = rgbS([255, 180, 70], (red ? 0.25 : 0.45) * f); ctx.lineWidth = Math.max(1, W.ub * 0.22 * f * (A.r / 0.3));
      ctx.beginPath(); ctx.moveTo(pts[j][0], pts[j][1]); ctx.lineTo(pts[j + 1][0], pts[j + 1][1]); ctx.stroke();
    }
  }
  function shadowOnBack(R, W, info, p, r) {
    const B = info.B, loc = fInv(B, p);
    if (loc[1] < 0.4 || Math.abs(loc[0] + 0.3) > 1.1 || Math.abs(loc[2]) > 0.7) return;
    const d = loc[1] - 0.35, Fs = fMul(B, fT(loc[0], 0.36, loc[2]));
    const top = fPt(B, loc[0], 0.36, loc[2]);
    rCustom(R, vzOf(W.camF, top) + 0.06, (ctx) => {
      const rr = r * (0.7 + 0.35 * d), a = 0.45 / (1 + d * 0.8);
      poly(ctx, planeDisc(W.camF, Fs, 0, 0, rr, rr * 0.8, 14), 'rgba(10,4,16,' + a.toFixed(3) + ')');
    });
  }
  function tail2Flight(R, W, info, t, red) {
    const S = set0(), m = info.m, T = info.tails[1];
    // the final pose of tail 2 (the rig computes it once split > 0)
    const fin = T ? T.segs : null;
    if (!fin) return;
    const sock = fin[0].o;
    // it breaks out of the upper right wall far behind the boss, sweeps up and over through
    // depth (growing as it nears), then comes down base first into the collar
    const P0 = W.C.fromT2 || (W.C.fromT2 = W.cave ? fromOf(W, { id: 'T2', cave: 0.7, z: -5, tL: T2.t0 }) : [4.5, 6.5, -5]);
    const P1 = [lerp(P0[0], sock[0], 0.45) + 0.6, Math.max(P0[1], sock[1] + 4.2 * m), lerp(P0[2], sock[2], 0.35) - 0.8];
    const P2_ = vadd(sock, [0.5 * m, 3.0 * m, -0.9 * m]), P3 = sock;
    const q = c01((t - T2.t0) / (T2.lock - T2.t0));
    const n = fin.length;
    // the segments trail the base along ONE curve, butted end to end by their real lengths (a
    // linked chain): an arc-length table, the base's distance eased along it, each segment one
    // length behind the one before; segments still 'inside' the wall emerge from it
    const NS = 32, pts = [P0], cum = [0];
    for (let i = 1; i <= NS; i++) { const p = bez(P0, P1, P2_, P3, i / NS); cum.push(cum[i - 1] + vlen(vsub(p, pts[i - 1]))); pts.push(p); }
    const plen = cum[NS], back0 = vnorm(vsub(P0, pts[1]));
    const atLen = (L) => {
      if (L <= 0) return vmad(P0, back0, -L);
      if (L >= plen) return P3;
      let i = 0; while (i < NS - 1 && cum[i + 1] < L) i++;
      return vlerp(pts[i], pts[i + 1], (L - cum[i]) / Math.max(1e-6, cum[i + 1] - cum[i]));
    };
    const Lh = plen * (red ? sm(q) : eIO(q));
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const len = (j < n - 1 ? TAILL[j] : 0.46) * m, Lj = Lh - acc;
      acc += len;
      const coil = c01((t - T2.lock - j * 0.025) / 0.17);
      const p = atLen(Lj), p2 = atLen(Lj - 0.05 * m);
      let dir = vsub(p2, p); if (vlen(dir) < 1e-4) dir = [0, 1, 0];
      // its flank toward the camera, the spiked dorsal ridge along the outside of the curve
      // (as the docked tail is seen), so the coil-in only has a small turn left to make
      const fly = fAxis(p, dir, vadd(vcross(vnorm(dir), [0, 0, 1]), [0, 0, 0.35]), m);
      const qa = qBasis(vnorm(fly.a), vnorm(fly.b), vnorm(fly.c)), qb = qBasis(vnorm(fin[j].a), vnorm(fin[j].b), vnorm(fin[j].c));
      const fr = fQ(vlerp(p, fin[j].o, sm(coil)), qSlerp(qa, qb, sm(coil)), m);
      const al = c01((t - T2.t0 + 0.05) / 0.15) * c01((Lj + len * 0.5) / len);
      const mesh = j < n - 1 ? S.tseg[j] : S.telson;
      rAdd(R, mesh, fr, { alpha: al, bias: 0.01 });
      if (j < n - 1) rAdd(R, S.spike, fAxis(fPt(fr, TAILL[j] * 0.5, 0.13, 0), fr.b, vmul(fr.a, -1), m * (0.8 + 0.12 * j)), { alpha: al });
      else rAdd(R, S.barb, fMul(fr, fRZ(0.4, -0.05, 0, -65 * DEG)), { alpha: al });
      if (j === 0) shadowOnBack(R, W, info, p, 0.35);
    }
  }
  function lockFx(ctx, W, A, a, red, F) {
    const cam = W.camF, F0 = A.F, q = P2(cam, F0.o), u = W.ub * fOf(cam, F0.o) * (F0.m || 1);
    ctx.save();
    // clamp ring: a real circle around the bone, closing in
    if (a < 0.3) {
      const k = a / 0.3, r = A.r * (1.5 - 0.5 * k), pts = [];
      for (let i = 0; i < 24; i++) { const an = (i / 24) * TAU, p = fPt(F0, F.grp === 'greave' ? 0.28 : F.grp === 'gaunt' ? 0.05 : 0, Math.cos(an) * r, Math.sin(an) * r); const s2 = P2(cam, p); pts.push(s2[0], s2[1]); }
      poly(ctx, pts); ctx.strokeStyle = rgbS([255, 214, 120], 0.85 * (1 - k)); ctx.lineWidth = Math.max(1.5, u * 0.06); ctx.stroke();
    }
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, q[0], q[1], u * 0.55, [255, 150, 60], (red ? 0.3 : 0.6) * (1 - c01(a / 0.6)));
    ctx.globalCompositeOperation = 'source-over';
    if (!red && a < 0.45) {
      for (let i = 0, nS = nq(9, W.q); i < nS; i++) {
        const an = -Math.PI / 2 + (hash(i, F0.o[0] * 3) - 0.5) * 3, sp = u * (1.2 + 1.8 * hash(i, 7, F0.o[1]));
        const x = q[0] + Math.cos(an) * sp * a, y = q[1] + Math.sin(an) * sp * a + 0.5 * u * 10 * a * a, z = Math.max(1, u * 0.035);
        ctx.fillStyle = rgbS(i % 3 ? [255, 214, 120] : [255, 160, 60], 1 - a / 0.45); ctx.fillRect(x - z / 2, y - z / 2, z, z);
      }
    }
    if (F.grp === 'gaunt' && a < 0.4) {
      for (let b = 0; b < 3; b++) {
        const kb = c01((a - b * 0.05) / 0.08); if (kb <= 0) continue;
        const an = (b / 3) * TAU + 0.5, p = P2(cam, fPt(F0, 0.0, Math.cos(an) * 0.27, Math.sin(an) * 0.2)), z = u * 0.07 * (1.6 - 0.6 * kb);
        ctx.fillStyle = '#e0b04f'; ctx.fillRect(p[0] - z / 2, p[1] - z / 2, z, z);
      }
    }
    for (let i = 0, nP = nq(3, W.q); i < nP; i++) {
      const sa = a - i * 0.08; if (sa < 0 || sa > 0.9) continue;
      puff(ctx, q[0] + (i - 1) * u * 0.15 + sa * u * 0.2, q[1] - sa * u * 0.9, u * (0.1 + 0.18 * sa), i + F0.o[0], [210, 200, 225], 0.32 * (1 - sa / 0.9));
    }
    ctx.restore();
  }
  // (P9) the approved bars' height factor at fusion time t (0..1); the bars are round(clamp(0.1 h, 18, 64) x
  // this) px tall and drawn from 2 px
  const barsK = (t) => (t < 6 ? eOut(t / 0.5) * (1 - eIn((t - 5.55) / 0.45)) : 0);
  function fusionLetterbox(t) { return barsK(clamp(isFinite(t) ? +t : 0, 0, FUS.T)); }
  function letterbox(W, t, exported) {
    const ctx = W.ctx, w = W.w, h = W.h;
    const k = barsK(t);
    const barH = Math.round(Math.max(18, Math.min(64, h * 0.1)) * k);
    if (barH < 2) return;
    ctx.save();
    const vg = ctx.createRadialGradient(w / 2, h * 0.55, Math.min(w, h) * 0.2, w / 2, h * 0.55, Math.max(w, h) * 0.8);
    vg.addColorStop(0, 'rgba(4,6,14,0)'); vg.addColorStop(1, 'rgba(2,3,9,' + (0.45 * k).toFixed(3) + ')');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    // (P9) game mode keeps the killcam vignette (it is not the letterbox) but draws no bars and no lettering: the
    // game draws its own bars by fusionLetterbox
    if (W.game) { ctx.restore(); return; }
    ctx.fillStyle = '#05070f'; ctx.fillRect(0, 0, w, barH); ctx.fillRect(0, h - barH, w, barH);
    ctx.globalAlpha = 0.85 * k; ctx.fillStyle = '#c9a6ff'; ctx.fillRect(0, barH - 2, w, 2); ctx.fillRect(0, h - barH, w, 2);
    ctx.globalAlpha = 1;
    if (barH >= 16) {
      const fs = Math.max(12, Math.min(20, barH * 0.46)), cy = barH / 2, cy2 = h - barH / 2, d = fs * 0.34, dx = 14 + d;
      ctx.globalAlpha = c01(k * 1.4); ctx.textBaseline = 'middle';
      poly(ctx, [dx, cy - d, dx + d, cy, dx, cy + d, dx - d, cy], '#c9a6ff');
      ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT; ctx.fillStyle = '#f3eeff'; ctx.textAlign = 'left';
      try { ctx.letterSpacing = Math.round(fs * 0.12) + 'px'; } catch (e) { /* old canvas */ }
      ctx.fillText('MEGA FUSION', dx + d + 10, cy + 1);
      ctx.textAlign = 'right'; ctx.fillStyle = '#ffd23f'; ctx.fillText(w < 520 ? '15+' : '15+ PLAYERS', w - 14, cy + 1);
      try { ctx.letterSpacing = '0px'; } catch (e) { /* old canvas */ }
      ctx.font = '600 ' + Math.round(Math.max(12, fs * 0.82)) + 'px ' + FONT; ctx.fillStyle = 'rgba(234,240,255,0.82)';
      ctx.textAlign = 'left'; ctx.fillText(w < 520 ? 'FIGHT PAUSED' : 'FIGHT PAUSED  -  NO FIRING', 14, cy2 + 1);
      ctx.textAlign = 'right'; ctx.fillText(w < 520 ? 'CLOCK PAUSED' : 'CLOCK PAUSED  ' + clockTxt(t), w - 14, cy2 + 1);
    }
    ctx.restore();
  }
  const clockTxt = () => '06:42';
  function nameCard(W, t, exported) {
    const end = exported ? 99 : 7.4;
    if (t < 5.35 || t > end) return;
    const ctx = W.ctx, w = W.w, h = W.h, red = W.red;
    const a = c01((t - 5.35) / 0.3) * (t > end - 0.5 ? c01((end - t) / 0.5) : 1);
    const rise = red ? 0 : (1 - eOut((t - 5.35) / 0.35)) * h * 0.03;
    const fsN = clamp(h * 0.062, 16, 32), fsB = clamp(h * 0.036, 12, 16), fsS = clamp(h * 0.032, 12, 14);
    ctx.save(); ctx.globalAlpha = a;
    ctx.font = '700 ' + Math.round(fsN) + 'px ' + FONT;
    const name = 'TWINSTING', nw = Math.min(ctx.measureText(name).width, w * 0.8);
    const sub = w < 520 ? 'Twin Stinger Beams  +  Claw Mortar' : 'New: TWIN STINGER BEAMS from both tails  +  CLAW MORTAR cannons';
    ctx.font = '600 ' + Math.round(fsS) + 'px ' + FONT;
    const sw = Math.min(ctx.measureText(sub).width, w * 0.86);
    const bw = Math.max(nw + fsB * 5, sw) + 28, bh = fsN * 1.25 + fsS * 1.6 + 20;
    const x = (w - bw) / 2, y = h - bh - Math.max(6, h * 0.02) + rise;
    ctx.fillStyle = 'rgba(10,8,24,0.84)'; ctx.fillRect(x, y, bw, bh);
    ctx.fillStyle = '#c9a6ff'; ctx.fillRect(x, y, bw, 2); ctx.fillRect(x, y + bh - 2, bw, 2);
    const bwB = fsB * 3.6, bhB = fsB * 1.5, bx = x + (bw - (bwB + 10 + nw)) / 2, by = y + 10 + (fsN * 1.25 - bhB) / 2;
    ctx.fillStyle = '#c9a6ff'; ctx.fillRect(bx, by, bwB, bhB);
    ctx.font = '700 ' + Math.round(fsB) + 'px ' + FONT; ctx.fillStyle = '#1a0f33'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('MEGA', bx + bwB / 2, by + bhB / 2 + 1);
    ctx.font = '700 ' + Math.round(fsN) + 'px ' + FONT; ctx.fillStyle = '#ffe3a0'; ctx.textAlign = 'left';
    ctx.fillText(name, bx + bwB + 10, y + 10 + fsN * 0.66, nw);
    ctx.font = '600 ' + Math.round(fsS) + 'px ' + FONT; ctx.fillStyle = '#e4dcff'; ctx.textAlign = 'center';
    ctx.fillText(sub, w / 2, y + 10 + fsN * 1.25 + fsS * 0.9, sw);
    ctx.restore();
  }
  const V_FUS = {
    P: FUS.P, phase: 2, full: true,
    u: (W) => uMin(W.w, W.h),
    setup(W) {
      const C = {};
      const S = slotsOf();
      C.tanks = mkTanks(W, [[S[0], 'olive'], [S[1], 'desert'], [S[2], 'jungle'], [S[3], 'midnight', [[4.55, 5.6, -0.06]]], [S[4], 'arctic', [[4.6, 5.65, 0.06]]], [S[5], 'olive'], [S[6], 'desert'], [S[7], 'gold']].map((q) => ({ x: q[0], skin: q[1], moves: q[2] || [] })));
      C.shots = [{ ti: 6, t0: -0.5, T: 1.1, kind: 'body', fixed: true }];
      return C;
    },
    draw(W) {
      W.home = W.floor(0.5, 0);
      const C = W.C;
      W.tanks = C.tanks;
      // the shell in flight when the call comes: it lands on the boss before the pause holds
      for (const sh of C.shots) sh.tgt = () => { const keep = W.camF; W.camF = fusionCamObj(W, 0.6); const p = buildRig(null, Object.assign(fusionPose(W, 0.6, W.red), { scale: FUS_L }), SPEC.boss, W.camF); W.camF = keep; return [p.bodyS.x, p.bodyS.y]; };
      W.camF = W.cam;
      drawFusion(W, W.lt, W.exported);
      if (!W.exported) {
        // loop seam for the demo: a short dip to dark between the mega and the next run
        const d = Math.max(c01((W.lt - 7.6) / 0.4), 1 - c01(W.lt / 0.2));
        if (d > 0.01) { W.ctx.fillStyle = 'rgba(6,4,14,' + (0.85 * d).toFixed(3) + ')'; W.ctx.fillRect(0, 0, W.w, W.h); }
      }
    },
    tag: (W) => (W.lt >= 6.0 && W.lt < 7.6 ? { a: 'MEGA FORM', b: 'TWINSTING', sub: 'the fight resumes', mega: true } : null),
  };

  // ======================================================================================
  // SCENE DISPATCH + EXPORTS
  // ======================================================================================
  const VIEWS = { p1: V_P1, p2: V_P2, p3: V_P3, minion: V_MIN, mega: V_MEGA, turn: V_TURN, damage: V_DMG, fusion: V_FUS };
  const PORTRAIT = {};
  const CACHE = new Map();
  function makeW(ctx, w, h, t, view, o, V, red) {
    const tt = isFinite(t) ? +t : 0;
    const W = { ctx, w, h, t: tt, P: V.P, lt: wrap(tt, V.P), red, hud: o.hud !== false && o.labels !== false, o, calls: [], G: groundFn(w, h, o), view };
    W.u = V.u ? V.u(W) : uStd(w, h);                 // one player tank's height (px)
    W.ub = W.u * BK;                                  // one boss unit (px): the 3D camera's scale
    W.r = W.u / TI().heightPerR; W.grav = h * 1.5;
    W.cam = makeCam(w * 0.5, W.G(w * 0.5), W.ub);
    W.floor = (x01, z) => { const sx = clamp(x01, 0, 1) * w; const p = unproject(W.cam, sx, W.G(sx), 0); return [p[0], p[1], z || 0]; };
    W.scr = (x01, y01, z) => unproject(W.cam, x01 * w, y01 * h, z);
    W.P2 = (p) => P2(W.cam, p);
    const key = view + '|' + Math.round(w) + 'x' + Math.round(h) + '|' + (red ? 1 : 0);
    let C = CACHE.get(key);
    if (!C || C._g !== o.ground) {
      W.C = {};
      C = V.setup ? V.setup(W) : {};
      C._g = o.ground;
      if (CACHE.size > 40) CACHE.clear();
      CACHE.set(key, C);
    }
    W.C = C;
    return W;
  }
  function scene(ctx, w, h, t, view, o) {
    if (!ctx || !(w > 10) || !(h > 10)) return;
    o = o || {};
    const red = o.reduced == null ? prefersReduced() : !!o.reduced;
    if (view === 'sizes') {
      if (window.WB_KIT) { window.WB_KIT.sizes(ctx, w, h, isFinite(t) ? t : 0, Object.assign({}, o, { reduced: red }), { id: 'scorpion', level: 2, name: 'CRYSTAL SCORPION', draw: drawBoss, portrait: PORTRAIT }); return; }
      view = 'turn';
    }
    const V = VIEWS[view] || V_P1;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
      const W = makeW(ctx, w, h, t, VIEWS[view] ? view : 'p1', o, V, red);
      ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      if (V.full) V.draw(W);
      else {
        ctx.save();
        const sh = V.shake ? shakeOf(W, V.shake(W)) : 0;
        if (sh > 0.05) ctx.translate(Math.sin(W.lt * 91) * sh, Math.cos(W.lt * 77) * sh * 0.7);
        // background-plane art (the boss on the cave walls) goes through the arena's o.behind hook,
        // between the cave and the play terrain; if the page does not forward it, V.draw paints it
        const behind = V.behind ? (c2) => { if (W.behindDone) return; W.behindDone = true; const keep = W.ctx; W.ctx = c2; try { V.behind(W); } finally { W.ctx = keep; } } : null;
        if (typeof o.backdrop === 'function') { ctx.save(); o.backdrop(ctx, w, h, W.t, { view, phase: V.phase || 1, dark: 0, reduced: red, lights: null, behind }); ctx.restore(); }
        else { neutralStage(ctx, w, h, W.G); if (behind) behind(ctx); }
        V.draw(W);
        if (typeof o.front === 'function') { ctx.save(); o.front(ctx, w, h, W.t, { view, phase: V.phase || 1, dark: 0, reduced: red, lights: null }); ctx.restore(); }
        ctx.restore();
      }
      ctx.save(); hud(W, V.tag ? V.tag(W) : null); ctx.restore();
    } finally {
      ctx.restore();
    }
  }
  // the fusion on its own: t in 0..6 s, identical for every player at the same t
  function fusion(ctx, w, h, t, o) {
    if (!ctx || !(w > 10) || !(h > 10)) return;
    o = o || {};
    const red = o.reduced == null ? prefersReduced() : !!o.reduced;
    // (P9) game mode always takes the arena's own camera (drawPlay's cam is that camera); an error from the
    // game's drawPlay is held until this frame's state is restored, then re-thrown
    const game = o.game === true;
    let W = null;
    ctx.save();
    try {
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      W = makeW(ctx, w, h, clamp(isFinite(t) ? +t : 0, 0, FUS.T), 'fusion', game ? Object.assign({}, o, { arenaCam: true }) : o, V_FUS, red);
      W.exported = true; W.hud = !game && o.hud !== false && o.labels !== false;
      if (game) { W.game = true; W.playErr = null; }
      ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
      V_FUS.draw(W);
    } finally { ctx.restore(); }
    if (W && W.playErr) throw W.playErr;
  }

  // ======================================================================================
  // THE ENTRANCE, THE VICTORY FINALE AND THE ESCAPE (Plan P task P13; spec 2.11, 2.16, 3.0, 3.2, 6.2, 6.12)
  //   entrance(ctx, s, k)  3.0 s: the Crystal Scorpion drops from the crown crack and half-rolls onto the floor. It
  //                        comes out of the dark of the crack upside down (0-0.55 s), lets go and falls, rolling half
  //                        a turn so its armoured back turns to us on the way (0.55-1.65 s), slams down in a crouch
  //                        with a shock ring, dust and crystal chips, and settles into s, the pose it lands on: at
  //                        k = 1 the frame is draw(ctx, s) exactly.
  //   finale(ctx, s, k)    4.0 s, the Victory finale from the pose of the final blow (s.mega: TWINSTING), wherever that
  //                        is: the floor, a wall, the roof or mid-drop. 0-1.2 s it staggers and freezes while the core's
  //                        light floods the crystal plates, rear to front, and they refract it into rays; 1.2-2.8 s
  //                        the plates craze like glass, light bursting out of every crack in shafts, and shatter
  //                        outward, rear to front, in glittering shards that hang and turn; 2.8-3.3 s the core goes
  //                        in one blast in its own gold, cyan and magenta (never white): the legs and claws are flung
  //                        out through depth and the hanging shards come down in a crystal shower; the tail, the last
  //                        part standing, falls at 3.05 s; 3.3-4.0 s everything settles on the floor (from a wall or
  //                        the roof, what falls fades as it falls). TWINSTING first sheds its suit, 0.3-1.5 s: the
  //                        second tail and the claw cannons break away first (spec 3.2), then the crown, the crest
  //                        blades, the flank shields and the greaves (the rest of the fusion order, reversed, spec
  //                        2.11); then the same break-up, a bigger blast and a wider ring. At k = 0 the frame is
  //                        draw(ctx, s) (drawMega for the mega form) exactly.
  //   escape(ctx, s, k)    3.0 s, normal and mega: it rears, fires a glowing thread from its stinger (both stingers,
  //                        TWINSTING) up into the crown crack and is reeled up it, hanging from its tail and turning
  //                        slowly, into the dark of the crack. At k = 0 the frame is the pose exactly.
  // Each returns { particles } (sparks, twinkles, dust, smoke and fire puffs and the crystal shower's shards drawn,
  // for the game's budget; the plates' shards, the limbs, the tail and the suit parts are parts, not particles).
  // k is clamped to [0, 1] (NaN reads as 0). s.quality 2 | 1 | 0 (default 2) keeps every particle system at 1, 0.6
  // or 0.35 of its count. s.reduced: the same lengths and beats, calmer: no stagger or shake, nothing travels (the
  // light and the cracks stay, the plates and the body fade where they are, the tail last), the blast is a soft
  // bloom, and the entrance and the escape fade in and out on the spot. A frame is a pure function of (s, k):
  // nothing is kept between calls and s is never written. The new code builds no canvas, gradient or colour string
  // per frame (unit glows cached per context, two shading materials and constant colours under globalAlpha); the
  // approved rig it draws keeps its own idiom. The module never flashes or shakes the screen: the page does, from
  // the beats (flash, shake), through its mirror of the game's addFlash.
  // groundPoint(s) -> { x, y, u }: the start pose's ground point, the screen point under its root where its feet
  //   grip the floor, a wall or the roof ((s.x, s.groundY) for a pose given in screen terms), and the tank height u
  //   in px there. animBounds is measured from it, and the camera's boss framing anchors on it.
  // animBounds(kind, size, mega) -> { l, r, top } in tank heights from that ground point: the reach of everything
  //   these renderers draw over the finale's first 2.8 s, the escape's first 1.5 s and the entrance's last 1.5 s,
  //   either facing, from every approved start pose (WB_CAMERA.bossFraming).
  // ======================================================================================
  // QA switch (renderers.mjs, Plan P), the WB_POSE_PROBE pattern: off unless a QA page sets
  // globalThis.WB_ANIM_FX, and read once at the start of every renderer call.
  //   false     the body alone, in the same poses (the parts that have left it stay gone): no new light, particles,
  //             free parts (the plates' shards, the flung limbs, the falling tail, the suit parts) or blast. The
  //             comfort check's twin frame, so a near-white pixel of the approved shading is told apart from one
  //             anything new adds.
  //   'nofree'  everything but the free parts. The free parts' own footprint is the difference, for the check that
  //             they never fade with the body as it goes inside the blast.
  let FXON = true, FREEON = true;
  const fxRead = () => { const m = globalThis.WB_ANIM_FX; FXON = m !== false; FREEON = FXON && m !== 'nofree'; };
  const kOf = (k) => (k > 0 ? (k < 1 ? +k : 1) : 0);
  const QMUL = [0.35, 0.6, 1];
  // (Plan C task C10, edit d; ruling C10-N5) s.cine, the Arena detail level's cinema scale (C7's LEVELS: 1,
  // 0.6, 0.35), picks the thinning s.quality picks (2, 1, 0), never a second scaling on top of it
  const qOf = (s) => (typeof s.cine === 'number' ? (s.cine <= 0.35 ? 0 : s.cine <= 0.6 ? 1 : 2) : s.quality === 0 || s.quality === 1 ? s.quality : 2);
  const nq = (n, q) => Math.floor(n * QMUL[q] + 1e-9);
  // (ruling C10-N11) an attack's burst of n particles at its detail level W.q (atkX: P.quality 2, 1 or 0, default
  // 2) keeps nq(n, q), the finale's rule (spec 6.10). QA tally, inert unless a QA page sets
  // globalThis.WB_ATK_TALLY to an array: each burst's count is pushed. Changes no pixel.
  const aq = (W, n) => { const r = W.q === 0 || W.q === 1 ? nq(n, W.q) : n; const T = globalThis.WB_ATK_TALLY; if (Array.isArray(T)) T.push(r); return r; };
  // (Plan C task C10, ruling C10-N5) QA tally, inert unless a QA page sets globalThis.WB_ANIM_TALLY to an
  // array: every live burst the finale counts is pushed as [its count, how many times it counts], and a burst
  // drawn from what an earlier one left (the twinkles: the brightest of the shower's glinting shards, at most a
  // cap) as [its count, 1, that basis], so a test rebuilds the returned particles from the bursts' own counts at
  // each detail level. Changes no pixel.
  const tal = (r, m = 1, basis) => { const T = globalThis.WB_ANIM_TALLY; if (Array.isArray(T)) T.push(basis === undefined ? [r, m] : [r, m, basis]); return r * m; };
  // the distance a speed of 1 covers while it falls linearly to 0 over d seconds
  const coast = (x, d) => { const a = clamp(x, 0, d); return a - a * a / (2 * d); };
  const tOf = (s) => (isFinite(s.t) ? +s.t : 0);
  const WUP = [0, 1, 0];

  // ---- where the pose stands ------------------------------------------------------------------------------------------
  // its root frame at time t, exactly as buildRig takes it
  function rootOf(s, t) {
    if (typeof s.rootAt === 'function') return s.rootAt(t);
    if (s.root) return s.root;
    let yaw = s.yaw;
    if (yaw == null || !isFinite(yaw)) {
      let f = s.face == null ? 1 : +s.face; if (!isFinite(f)) f = 1;
      yaw = 0.3 + ((Math.PI - 0.6) * Math.acos(clamp(f, -1, 1))) / Math.PI;
    }
    return { o: [0, isFinite(s.alt) ? +s.alt : 0, 0], F: [Math.cos(yaw), 0, Math.sin(yaw)], U: [0, 1, 0] };
  }
  // the point its feet grip (a pose lifted by s.alt in screen terms still has its ground under it)
  const gripOf = (s, r) => (typeof s.rootAt === 'function' || s.root ? r.o : [0, 0, 0]);
  function groundPoint(s) {
    s = s || {};
    const cam = camFor(s), p = P2(cam, gripOf(s, rootOf(s, tOf(s))));
    return { x: p[0], y: p[1], u: cam.k / BK };
  }
  // the floor's height (world y) under a pose standing on it, or under a Ceiling Drop (its shadow point); null on a
  // wall or the roof, where what falls fades as it falls
  function floorOf(s, r) {
    if (vnorm(r.U)[1] > 0.7) return gripOf(s, r)[1];
    return Array.isArray(s.shadowAt) && isFinite(s.shadowAt[1]) ? +s.shadowAt[1] : null;
  }

  // ---- light and particles without per-frame strings or gradients ---------------------------------------------------
  // Two shading materials for the new light (precomputed bands, like the approved ones): the core's light inside the
  // gold crystal (cyan in the rim bands), and a suit part heating before it blows off. Neither reaches near-white
  // (green stays under 250), and they are opaque bands drawn over the part (no 'screen' over its lit facets).
  MATS.flood = makeMat({ c: [[150, 118, 60], [214, 168, 82], [248, 210, 128], [255, 232, 160]], spec: [[255, 240, 186], 0.9], rim: [120, 232, 255] });
  MATS.heat = makeMat({ c: [[168, 78, 30], [228, 128, 48], [255, 176, 78], [255, 212, 128]], spec: [[255, 226, 160], 0.9], rim: [255, 160, 96] });
  const COLS = {
    crackD: 'rgb(40,14,4)', crackL: 'rgb(255,226,150)', shaft: 'rgb(255,200,96)', rays: ['rgb(255,190,80)', 'rgb(70,214,255)', 'rgb(255,96,206)'],
    twinkle: 'rgb(255,234,168)', dust: 'rgb(140,110,170)', smoke: 'rgb(118,110,128)', soot: 'rgb(16,8,14)',
    fire: ['rgb(206,112,40)', 'rgb(232,124,44)', 'rgb(255,160,60)', 'rgb(255,200,110)', 'rgb(214,80,170)'],
    ringG: 'rgb(255,200,120)', ringM: 'rgb(255,120,200)', ringC: 'rgb(90,220,255)', thread: 'rgb(255,190,80)', threadC: 'rgb(255,226,150)',
  };
  const GLOW_RGB = { gold: [255, 186, 70], amber: [255, 136, 40], cyan: [70, 214, 255], mag: [255, 80, 200] };
  // the module's glow() look from a unit gradient built once per context and colour, scaled into place
  const GLOWS = new WeakMap();
  function glowU(ctx, x, y, r, key, a) {
    if (!FXON || !(a > 0.003) || !(r > 0.5) || !isFinite(x) || !isFinite(y)) return;
    let m = GLOWS.get(ctx);
    if (!m) { m = new Map(); GLOWS.set(ctx, m); }
    let g = m.get(key);
    if (!g) { const c = GLOW_RGB[key]; g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, rgbS(c, 1)); g.addColorStop(0.42, rgbS(c, 0.42)); g.addColorStop(1, rgbS(c, 0)); m.set(key, g); }
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.globalAlpha = ga * Math.min(1, a); ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2); ctx.restore();
  }
  // puff()'s lumpy outline in a constant colour under globalAlpha
  function lumpU(ctx, cx, cy, rad, seed, col, a) {
    if (!(a > 0.01) || !(rad > 0.4) || !isFinite(cx) || !isFinite(cy)) return;
    const N = 8, rAt = (th) => rad * (0.8 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const th = (k / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (!k) { ctx.moveTo(x, y); continue; }
      const tm = ((k - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath();
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a); ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = ga;
  }
  // planeRing's look in a constant colour: a circle on the plane y = 0 of F, foreshortened by the camera
  function ringU(ctx, cam, F, r, col, a, lw) {
    if (!(a > 0.01) || !(r > 0)) return;
    const ga = ctx.globalAlpha;
    poly(ctx, planeDisc(cam, F, 0, 0, r, r, 40));
    ctx.globalAlpha = ga * Math.min(1, a); ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke(); ctx.globalAlpha = ga;
  }
  // a four-point twinkle (the glint's star, warmer and never near-white)
  function twinkleU(ctx, x, y, L, a) {
    if (!(a > 0.02) || !(L > 0.5)) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a);
    star4(ctx, x, y, L, L * 0.14, COLS.twinkle);
    ctx.globalAlpha = ga;
  }
  // a thin wedge of light from p toward q (screen px), wide w at q, in a constant colour
  function wedge(ctx, p, q, w, col, a) {
    if (!(a > 0.01)) return;
    const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
    if (!(L > 0.5)) return;
    const nx = -dy / L * w, ny = dx / L * w, ga = ctx.globalAlpha;
    ctx.globalAlpha = ga * Math.min(1, a);
    poly(ctx, [p[0], p[1], q[0] + nx, q[1] + ny, q[0] - nx, q[1] - ny], col);
    ctx.globalAlpha = ga;
  }

  // The approved damage decals and inner glows (an item's 'after') paint at full opacity whatever the part's own alpha
  // (no approved view fades the boss). Where these renderers fade the body, its decals fade with it.
  function alphaAfters(R) {
    for (const it of R.items) {
      const op = it.opt, a = op && op.alpha;
      if (it.k || !op.after || a == null || a >= 1) continue;
      const f = op.after;
      it.opt = Object.assign({}, op, { after: (c, RR, ii) => { c.globalAlpha = a; f(c, RR, ii); } });
    }
  }
  // Twinkles: of the candidates (world point, strength 0..1, size in px per camera unit), the brightest
  // nq(min(cap, candidates), q) are painted, each at its depth, so the count scales with the quality at every frame.
  function twinkles(R, cand, cap, q) {
    const basis = Math.min(cap, cand.length), K = nq(basis, q);
    if (!K) return tal(0, 1, basis);
    cand.sort((x, y) => y.k - x.k);
    for (let i = 0; i < K; i++) {
      const c = cand[i];
      rCustom(R, vzOf(R.cam, c.p) + 0.02, (c2) => { const s2 = P2(R.cam, c.p); twinkleU(c2, s2[0], s2[1], Math.max(1.5, c.L * R.cam.k * fOf(R.cam, c.p)), c.k); });
    }
    return tal(K, 1, basis);
  }

  // ---- free parts: rigid motion, flight, landing ---------------------------------------------------------------------
  // a frame moved rigidly: rotated by q about pivot c, then carried by d
  function moveF(F, c, d, q) {
    const r = qRot(q, vsub(F.o, c));
    return { o: [c[0] + d[0] + r[0], c[1] + d[1] + r[1], c[2] + d[2] + r[2]], a: qRot(q, F.a), b: qRot(q, F.b), c: qRot(q, F.c), m: F.m };
  }
  const QI = [0, 0, 0, 1];
  // the rotation that turns unit vector u onto unit vector v
  function qTurn(u, v) {
    const ax = vcross(u, v), s = vlen(ax), c = clamp(vdot(u, v), -1, 1);
    return s < 1e-6 ? QI : qAxis(ax, Math.atan2(s, c));
  }
  // a ballistic flight from p0 with velocity v under gravity g; with a floor it stops there (its centre at floorY +
  // rest). { p, t: the time flown (up to the landing), land: the time since it landed, or -1 }
  function ballistic(p0, v, g, a, floorY, rest) {
    let aL = Infinity;
    if (floorY != null) {
      const h = p0[1] - (floorY + rest), disc = v[1] * v[1] + 2 * g * h;
      aL = disc <= 0 || (h <= 0 && v[1] <= 0) ? 0 : Math.max(0, (v[1] + Math.sqrt(disc)) / g);
    }
    const t = Math.min(a, aL);
    return { p: [p0[0] + v[0] * t, p0[1] + v[1] * t - 0.5 * g * t * t, p0[2] + v[2] * t], t, land: a > aL ? a - aL : -1 };
  }
  // a tumbling rigid group in flight: its items' frames moved, turned about axis ax at w rad/s while it flies; once
  // landed, a long part (dir: its long axis, world) eases flat onto the floor over 0.35 s, and a bent one (nrm: the
  // normal of the plane it bends in, world) also rolls about that axis until the bend lies flat (no limb left
  // standing on end)
  function tumbleGroup(items, c, fl, ax, w, dir, nrm) {
    let q = qAxis(ax, w * fl.t);
    if (fl.land >= 0 && dir) {
      const d = qRot(q, dir), h = vnorm([d[0], 0, d[2]]);
      let qT = qMul(qTurn(vnorm(d), h), q);
      if (nrm) {
        const n1 = qRot(qT, nrm), np = vsub(n1, vmul(h, vdot(n1, h)));
        if (vlen(np) > 1e-3) qT = qMul(qTurn(vnorm(np), np[1] >= 0 ? WUP : [0, -1, 0]), qT);
      }
      q = qSlerp(q, qT, sm(fl.land / 0.35));
    }
    const dd = vsub(fl.p, c);
    return items.map((it) => ({ mesh: it.mesh, F: moveF(it.F, c, dd, q), opt: it.opt }));
  }
  // the fade of a part falling where there is no floor (from a wall or the roof): it dissolves into the shower,
  // gone 0.7 s after it lets go (the tail, the last to fall at 3.05 s, by 3.75 s: the debris has settled)
  const fallFade = (floorY, a) => (floorY != null ? 1 : 1 - sm((a - 0.3) / 0.4));

  // ---- the posed rig in groups ---------------------------------------------------------------------------------------
  // buildRig's own push order, read back: body, plates by index (4 = the head plate), the core, legs, claws, tails by
  // index (the collar goes with the second tail), and TWINSTING's suit parts by socket id (armourList, flankList)
  function suitKeys(info) {
    const out = [];
    for (const A of armourList(info).concat(flankList(info))) for (const it of A.items) out.push({ mesh: it[0], o: (it[1] ? fMul(A.F, it[1]) : A.F).o, id: A.id });
    return out;
  }
  function groupsOf(items, info, mega) {
    const S = set0(), G = { body: [], plate: [], core: null, legs: [], claws: [], tails: [], suit: {} };
    const plateF = [0, 1, 2, 3].map((i) => info.parts['plate' + i]);
    const keys = mega ? suitKeys(info) : null;
    const LEG = new Set([S.knee, S.tibia, S.tibiaB]), CLAW = new Set([S.arm2, S.palm, S.fingF, S.fingM, S.fingMb]);
    const TAILM = new Set(S.tseg.concat([S.spike, S.telson, S.barb]));
    let cur = null, kind = '';
    for (const it of items) {
      if (it.k) { G.body.push(it); cur = null; continue; }
      const M = it.mesh;
      const pi = plateF.indexOf(it.F);
      if (pi >= 0 && (M === S.plateHalf || S.plate.indexOf(M) >= 0)) { G.plate[pi] = it; cur = null; continue; }
      if (M === S.headPlate) { G.plate[4] = it; cur = null; continue; }
      if (M === S.core) { G.core = it; cur = null; continue; }
      if (M === S.femur) { cur = [it]; kind = 'leg'; G.legs.push(cur); continue; }
      if (M === S.arm1) { cur = [it]; kind = 'claw'; G.claws.push(cur); continue; }
      if (M === S.tseg[0]) { cur = [it]; kind = 'tail'; G.tails.push(cur); continue; }
      if (M === S.collar) { (G.tails[1] || G.body).push(it); cur = null; continue; }
      if (keys) {
        let id = null;
        for (const kk of keys) if (kk.mesh === M && kk.o[0] === it.F.o[0] && kk.o[1] === it.F.o[1] && kk.o[2] === it.F.o[2]) { id = kk.id; break; }
        if (id) { (G.suit[id] = G.suit[id] || []).push(it); cur = null; continue; }
      }
      if (cur && ((kind === 'leg' && LEG.has(M)) || (kind === 'claw' && CLAW.has(M)) || (kind === 'tail' && TAILM.has(M)))) { cur.push(it); continue; }
      cur = null; G.body.push(it);
    }
    return G;
  }
  // A whole-body fade (the entrance and the escape, and their reduced forms): the overlapping parts of the middle
  // (body, plates, core, the mega's crown, crests and shields) fade a little ahead of the legs, claws and tail, so the
  // last of it to go is its outline, never a lingering knot of overlapping parts in the middle. Its decals fade too.
  function fadeParts(R, info, a, mega) {
    if (!(a < 1)) return;
    const G = groupsOf(R.items, info, mega), aB = a * sm((a - 0.2) / 0.8);
    const set = (it) => { if (it && !it.k) it.opt = Object.assign({}, it.opt, { alpha: aB }); };
    G.body.forEach(set); G.plate.forEach(set); set(G.core);
    for (const id of Object.keys(G.suit)) if (id[0] !== 'g' && id[0] !== 'G') G.suit[id].forEach(set);
    alphaAfters(R);
  }
  // the normal of the plane a limb bends in: across its first two bones' long axes (a leg's femur and knee, a claw's
  // upper and lower arm; each frame's a axis runs along its bone), null when they are in line
  function bendOf(items) {
    if (items.length < 2) return null;
    const n = vcross(vnorm(items[0].F.a), vnorm(items[1].F.a));
    return vlen(n) > 1e-3 ? vnorm(n) : null;
  }
  // a group's centre (the mean of its items' origins)
  const centreOf = (items) => { let x = 0, y = 0, z = 0; for (const it of items) { x += it.F.o[0]; y += it.F.o[1]; z += it.F.o[2]; } const n = items.length || 1; return [x / n, y / n, z / n]; };

  // ---- the plates' shards: each plate cut into convex pieces (built once, cached), placed on its ridge ----------------
  // A piece is a bevelled gold slab tilted to the slope of the plate's ridge under it. Plates: 2 x 4 pieces (rear /
  // front, across the ridge); the head plate 3 x 2.
  const PIECES = new Map();
  function piecesOf(key, x0, x1, nx, w0, w1, h, rows) {
    let P = PIECES.get(key);
    if (P) return P;
    P = [];
    const xs = Array.from({ length: nx + 1 }, (_, i) => x0 + ((x1 - x0) * i) / nx), nz = rows.length - 1;
    const half = (x) => lerp(w0, w1, (x - x0) / (x1 - x0));
    // the grid's corners, the inner ones jittered (a crazed, not a ruled, break)
    const cx = (i, j) => xs[i] + (i > 0 && i < nx && j > 0 && j < nz ? (hash(i, j, 7) - 0.5) * 0.3 * (x1 - x0) / nx : 0);
    const cz = (i, j) => rows[j] * half(xs[i]) + (j > 0 && j < nz ? (hash(i, j, 9) - 0.5) * 0.18 * half(xs[i]) : 0);
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const q = [[cx(i, j), cz(i, j)], [cx(i + 1, j), cz(i + 1, j)], [cx(i + 1, j + 1), cz(i + 1, j + 1)], [cx(i, j + 1), cz(i, j + 1)]];
      const mx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, mz = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      const w = half(mx), a = Math.abs(mz), inner = a <= 0.74 * w;
      const slope = inner ? (0.45 * h) / (0.74 * w) : (0.55 * h) / (0.26 * w);
      const th = 0.085;
      P.push({ mesh: slab(q.map((p) => [p[0] - mx, p[1] - mz]), th, 0.3, solid('cit')), x: mx, z: mz, y: ridgeY(mz, w, h) - th * 0.7, tilt: Math.atan(slope) * (mz >= 0 ? 1 : -1), seed: P.length + 1 });
    }
    PIECES.set(key, P);
    return P;
  }
  const ROWS_P = [-1, -0.74, 0, 0.74, 1], ROWS_H = [-1, 0, 1];
  function platePieces(i, it) {
    const S = set0();
    if (i === 4) return piecesOf('head', 0.46, 1.1, 3, 0.4, 0.27, 0.14, ROWS_H);
    if (it.mesh === S.plateHalf) return piecesOf('half', -0.23, 0.22, 2, 0.32, 0.32, 0.15, ROWS_H);
    const w = [0.6, 0.66, 0.66, 0.6][i];
    return piecesOf('p' + w, -0.24, 0.24, 2, w * 0.95, w * 0.95, 0.155, ROWS_P);
  }
  // crack lines on a plate's ridge (plate-local x, z as a fraction of the half width): radiating from the ridge near
  // where the core's light presses, four segments each
  const CRACKS = [0, 1, 2, 3, 4, 5].map((pi) => Array.from({ length: 6 }, (_, c) => {
    const an = (c / 6) * TAU + hash(pi, c, 3) * 0.6, pts = [];
    let x = (hash(pi, c, 5) - 0.5) * 0.06, z = (hash(pi, c, 6) - 0.5) * 0.12;
    pts.push([x, z]);
    for (let j = 1; j <= 4; j++) {
      const a2 = an + (hash(pi, c * 7 + j, 8) - 0.5) * 0.9;
      x = clamp(x + Math.cos(a2) * 0.07, -0.23, 0.23); z = clamp(z + Math.sin(a2) * 0.26, -0.95, 0.95);
      pts.push([x, z]);
    }
    return { pts, d: hash(pi, c, 4) * 0.35 };
  }));

  // ======================================================================================
  // THE VICTORY FINALE
  // ======================================================================================
  const TS = [1.62, 1.84, 2.06, 2.28, 2.5];               // the plates (rear to front) and then the head plate shatter
  const CRACK_T = 1.2, CRACK_STEP = 0.2, CRACK_D = 0.4;   // their cracks grow, rear first, each over 0.4 s
  const BLAST_T = 2.8, TAIL_T = 3.05, FIN_G = 12;
  // TWINSTING's suit: the second tail and the claw cannons first (spec 3.2), then the rest of the armour in the reverse
  // of the fusion order (crown, crest blades, flank shields, greaves), 0.3-1.45 s; each heats for 0.15 s before it goes
  const SUIT_T = { tail2: 0.3, G0: 0.48, G1: 0.56, K: 0.76, c3: 0.86, c2: 0.9, c1: 0.94, c0: 0.98, f00: 1.06, f10: 1.1, f01: 1.14, f11: 1.18 };
  ['g00', 'g10', 'g01', 'g11', 'g02', 'g12', 'g03', 'g13'].forEach((id, i) => { SUIT_T[id] = 1.25 + 0.028 * i; });
  const HEAT_D = 0.15;
  // the light rising inside it: plate i (4 = head) fills rear to front, every plate full by 1.25 s
  const floodK = (tau, i) => sm((tau - 0.15 - 0.12 * i) / 0.48);
  // the pose of the finale: a jolt back as the blow lands (none for the mega, which only flinches, and none reduced),
  // the idle motion running down to a stop (frozen), the fingers opening and the tail rising stiff (the normal form;
  // TWINSTING holds its pose while its suit comes off). From 1.05 s (normal) or SZ (mega) on the body is still, so
  // every part that leaves it starts from the frame it has in the live rig.
  const SZ = 0.3;
  function finBody(s, tau, red, mega) {
    const b = Object.assign({}, s), t0 = tOf(s);
    b.extra = null;
    b.t = t0 + (red ? 0 : coast(tau, mega ? SZ : 0.7));
    if (!red) {
      b.pitch = (+s.pitch || 0) + (mega ? 0.05 * bump(tau, 0, SZ) : 0.12 * bump(tau, 0, 0.55));
      if (!mega) b.roll = (+s.roll || 0) + 0.045 * Math.sin(tau * 15) * (1 - sm(tau / 0.7));
    }
    const aimK0 = s.aimK == null ? (s.aim || s.aim2 ? 1 : 0) : c01(+s.aimK);
    if (aimK0 > 0 && !mega) b.aimK = aimK0 * (1 - sm(tau / 0.8));
    b.charge = (+s.charge || 0) * (1 - sm(tau / 0.4));
    if (!mega && !red) {
      const P0 = poseOf(b, b.t, red), lo = sm((tau - 0.15) / 0.9);
      b.open = [lerp(P0.open[0], 0.85, lo), lerp(P0.open[1], 0.85, lo)];
      b.tail = mixT(P0.tail, TAIL.high, 0.55 * lo);
    }
    if (mega) { b.mega = true; b.megaScale = 2; b.split = 1; }
    return b;
  }
  function finale(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k), mega = !!s.mega;
    if (kk === 0) { if (mega) drawMega(ctx, s); else drawBoss(ctx, s); return { particles: 0 }; }
    const tau = kk * 4, red = !!s.reduced, q = qOf(s);
    const b = finBody(s, tau, red, mega), cam = camFor(b);
    const r0 = rootOf(s, tOf(s)), floorY = floorOf(s, r0);
    // the body fades inside the blast (2.82-2.95 s); reduced, where it stands (2.8-3.5 s), the tail last (3.2-3.9 s)
    const bodyA = red ? 1 - sm((tau - 2.8) / 0.7) : 1 - sm((tau - 2.82) / 0.13);
    b.alpha = (s.alpha == null ? 1 : c01(+s.alpha)) * bodyA;
    let n = 0;
    let blastC = null, blastK = 0, ringF = null;
    b.extra = (R, info) => {
      alphaAfters(R);
      const G = groupsOf(R.items, info, mega), drop = new Set(), adds = [], cand = [];
      const m = info.m, H = 2.6 * m;                     // the body's height, world units
      // what the finale throws falls under a gravity scaled to the body (FIN_G body units / s^2), so the debris of
      // every size and of TWINSTING moves alike relative to the body and is down by about 3.85 s (the world's GW
      // would leave the mega's crystal shower in the air past the score card)
      const gD = FIN_G * m;
      const C = fPt(info.B, -0.2, 0.18, 0);              // the blast's centre: the body's middle
      blastC = C; blastK = H;
      const free = (it) => { if (FREEON) adds.push(it); };
      // a free part's options (task PH): its fade fa times the caller's alpha (s.alpha, as the body's own), its haze, and
      // the depth bias it had on the body, so leaving the body never moves it in the depth sort (a freed gauntlet
      // cannon, bias 0.05/0.07, stays in front of the palm drawn again in its place on the same frame)
      const sA = s.alpha == null ? 1 : c01(+s.alpha);
      const freeOpt = (it, fa) => ({ alpha: fa * sA, haze: it.opt.haze, bias: it.opt.bias || 0 });
      // ---- the core's light ----
      const I = sm(tau / 1.1);
      if (FXON && G.core) G.core.opt = Object.assign({}, G.core.opt, { emitK: lerp(G.core.opt.emitK == null ? 1 : G.core.opt.emitK, 1, I) });
      // ---- TWINSTING's suit comes off (before the body's own break-up) ----
      if (mega) {
        const C0 = fPt(info.B, -0.1, 0.25, 0);
        for (const id of Object.keys(G.suit)) {
          const T0 = SUIT_T[id], list = G.suit[id];
          if (T0 == null) continue;
          if (tau < T0) {
            // the part heats at its seams before it goes
            const hk = FXON ? sm((tau - (T0 - HEAT_D)) / HEAT_D) : 0;
            if (hk > 0.01) for (const it of list) adds.push({ mesh: it.mesh, F: it.F, opt: { mat: 'heat', alpha: 0.75 * hk, bias: (it.opt.bias || 0) + 0.0004 } });
            continue;
          }
          for (const it of list) drop.add(it);
          if (red) {
            // reduced: it fades where it is
            const fa = 1 - sm((tau - T0) / 0.5);
            if (fa > 0.01) for (const it of list) free({ mesh: it.mesh, F: it.F, opt: freeOpt(it, fa) });
            continue;
          }
          const c = centreOf(list), sd = hash(id.charCodeAt(0), id.charCodeAt(1) || 0, id.length);
          const out = vnorm(vadd(vsub(c, C0), [0, 0.6 * vlen(vsub(c, C0)), 0]));
          const heavy = id[0] === 'G';
          const v = vadd(vmul(out, (heavy ? 1.6 : 2.2 + 0.8 * sd) * m * 0.5), [0, (heavy ? 0.6 : 1.4) * m * 0.5, 0]);
          const fl = ballistic(c, v, gD, tau - T0, floorY, 0.08 * m), fa = fallFade(floorY, tau - T0);
          const ax = vnorm([hash(sd, 1) - 0.5, hash(sd, 2) - 0.5, hash(sd, 3) - 0.5]);
          for (const it of tumbleGroup(list, c, fl, ax, heavy ? 3 : 5 + 3 * sd, heavy ? vnorm(list[0].F.a) : null)) { it.opt = freeOpt(it, fa); free(it); }
        }
        // the claw shows its own palm again once its cannon is gone
        for (let sd = 0; sd < 2; sd++) if (tau >= SUIT_T['G' + sd] && info.parts['hand' + sd]) adds.push({ mesh: set0().palm, F: info.parts['hand' + sd], opt: { haze: b.haze || 0, alpha: b.alpha } });
        // the second tail breaks away at its collar and falls back, whole, like a chain
        const T2 = G.tails[1];
        if (T2) {
          for (const it of T2) drop.add(it);
          const a2 = tau - SUIT_T.tail2;
          if (a2 < 0) {
            const hk = FXON ? sm((a2 + HEAT_D) / HEAT_D) : 0;
            for (const it of T2) adds.push(it);
            if (hk > 0.01) for (const it of T2) adds.push({ mesh: it.mesh, F: it.F, opt: { mat: 'heat', alpha: 0.75 * hk, bias: (it.opt.bias || 0) + 0.0004 } });
          } else if (red) {
            const fa = 1 - sm(a2 / 0.5);
            if (fa > 0.01) for (const it of T2) free({ mesh: it.mesh, F: it.F, opt: freeOpt(it, fa) });
          } else {
            const base = T2[0].F.o, side = vnorm(fVec(info.B, 0, 0, 1)), back = vnorm(fVec(info.B, -1, 0, 0));
            const v = vadd(vmul(back, 0.9 * m * 0.5), vadd(vmul(side, -0.7 * m * 0.5), [0, 0.8 * m * 0.5, 0]));
            const fl = ballistic(base, v, gD, a2, floorY, 0.12 * m), fa = fallFade(floorY, a2);
            const tip = T2.length > 2 ? T2[T2.length - 2].F.o : base;
            for (const it of tumbleGroup(T2, base, fl, side, 2.2, vnorm(vsub(tip, base)))) { it.opt = freeOpt(it, fa); free(it); }
          }
        }
      }
      // ---- the plates: the light floods them, they refract it into rays, craze and shatter outward ----
      for (let i = 0; i < 5; i++) {
        const it = G.plate[i];
        if (!it) continue;
        const fk = floodK(tau, i), gk = sm((tau - (CRACK_T + CRACK_STEP * i)) / CRACK_D), F = it.F;
        const w = i === 4 ? 0.4 : it.mesh === set0().plateHalf ? 0.32 : [0.6, 0.66, 0.66, 0.6][i];
        const shattered = !red && tau >= TS[i];
        if (!shattered) {
          if (FXON && fk > 0.01) {
            const fo = red ? 1 - sm((tau - 2.8) / 0.7) : 1;
            const after = (ctx2, RR) => plateLight(ctx2, RR, F, i, w, fk, gk, tau, red, mega, fo);
            adds.push({ mesh: it.mesh, F, opt: { mat: 'flood', alpha: 0.82 * fk * fo, haze: it.opt.haze, bias: (it.opt.bias || 0) + 0.0004, after } });
          }
          continue;
        }
        drop.add(it);
        if (!FREEON) continue;
        // the pieces fly out from the ridge, slow down and hang, turning; the blast throws them out and down
        const a = tau - TS[i], pcs = platePieces(i, it), xc = i === 4 ? 0.78 : 0;
        for (const pc of pcs) {
          const F0 = fMul(F, fRX(pc.x, pc.y, pc.z, pc.tilt)), p0 = F0.o;
          const dir = vnorm(fVec(F, (pc.x - xc) * 2.4, 0.9, pc.z * 1.4));
          const sp = (0.55 + 0.4 * hash(i, pc.seed, 11)) * m, kd = 2.4, g1 = 0.12 * m;
          const hang = (aa) => { const D = (1 - Math.exp(-kd * aa)) / kd; return [p0[0] + dir[0] * sp * D, p0[1] + dir[1] * sp * D - 0.5 * g1 * aa * aa, p0[2] + dir[2] * sp * D]; };
          const ax = vnorm([hash(i, pc.seed, 1) - 0.5, hash(i, pc.seed, 2) - 0.5, hash(i, pc.seed, 3) - 0.5]), wr = 1.4 + 1.8 * hash(i, pc.seed, 4);
          let p, ang, fa = 1, land = -1;
          if (tau < BLAST_T) { p = hang(a); ang = wr * a; }
          else {
            const aB = BLAST_T - TS[i], pB = hang(aB), dB = Math.exp(-kd * aB);
            const vB = vadd(vmul(dir, sp * dB), vmul(vnorm(vsub(pB, C)), (1.6 + 1.2 * hash(i, pc.seed, 5)) * m));
            const fl = ballistic(pB, [vB[0], vB[1] + 0.8 * m, clamp(vB[2], -1.2 * m, 1.2 * m)], gD, tau - BLAST_T, floorY, 0.04 * m);
            p = fl.p; ang = wr * aB + wr * 2.6 * fl.t; land = fl.land; fa = fallFade(floorY, tau - BLAST_T);
          }
          const qq = qAxis(ax, ang), Fp = moveF(F0, p0, vsub(p, p0), qq);
          // the light inside cools off a piece over 0.5 s; the pieces glint as they turn
          const cool = 1 - sm(a / 0.5);
          adds.push({ mesh: pc.mesh, F: Fp, opt: fa < 1 ? { mat: 'cit', alpha: fa } : { mat: 'cit' } });
          if (cool > 0.01 && fa > 0.3) adds.push({ mesh: pc.mesh, F: Fp, opt: { mat: 'flood', alpha: 0.85 * cool * fa, bias: 0.0004 } });
          const tw = frac(hash(i, pc.seed, 6) + (land >= 0 ? land * 0.45 : a * 0.9));
          if (tw < 0.1 && fa > 0.2) cand.push({ p: Fp.o, k: (1 - tw / 0.1) * fa, L: 0.11 * m });
        }
      }
      // ---- the blast: the limbs and claws are flung out through depth; the tail stands, then falls last ----
      if (!red && tau >= BLAST_T) {
        const a = tau - BLAST_T;
        const flung = G.legs.concat(G.claws);
        flung.forEach((list, gi) => {
          for (const it of list) drop.add(it);
          if (!FREEON) return;
          const c = centreOf(list), sd = gi + 1;
          const out = vsub(c, C); out[1] = Math.abs(out[1]) + 0.3 * vlen(out);
          const v = vmul(vnorm(out), (2.4 + 1.4 * hash(sd, 7, 1)) * m);
          v[2] = clamp(v[2] * 1.4, -1.4 * m, 1.4 * m);
          const fl = ballistic(c, v, gD, a, floorY, 0.1 * m), fa = fallFade(floorY, a);
          const ax = vnorm([hash(sd, 7, 2) - 0.5, hash(sd, 7, 3) - 0.5, hash(sd, 7, 4) - 0.5]);
          for (const it of tumbleGroup(list, c, fl, ax, 5 + 4 * hash(sd, 7, 5), vnorm(list[0].F.a), bendOf(list))) { it.opt = freeOpt(it, fa); free(it); }
        });
        const T1 = G.tails[0];
        if (T1) {
          for (const it of T1) drop.add(it);
          if (FREEON) {
            const base = T1[0].F.o, side = vnorm(fVec(info.B, 0, 0, 1)), back = vnorm(fVec(info.B, -1, 0, 0));
            const at = tau - TAIL_T, tip = T1.length > 2 ? T1[T1.length - 2].F.o : base;
            if (at < 0) { for (const it of T1) adds.push({ mesh: it.mesh, F: it.F, opt: freeOpt(it, 1) }); }
            else {
              const fl = ballistic(base, vadd(vmul(back, 0.5 * m), [0, 0.4 * m, 0]), gD, at, floorY, 0.12 * m), fa = fallFade(floorY, at);
              for (const it of tumbleGroup(T1, base, fl, side, 2.4, vnorm(vsub(tip, base)))) { it.opt = freeOpt(it, fa); adds.push(it); }
            }
          }
        }
        // the crystal shower: shards thrown out of the blast, falling and settling, glinting
        if (FXON) {
          const N = nq(mega ? 56 : 40, q), SH = shardMesh();
          let ns = 0;
          for (let j = 0; j < N; j++) {
            const th = hash(j, 3, 1) * TAU, ph = Math.acos(clamp(1 - 1.6 * hash(j, 3, 2), -1, 1));
            const d = [Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th) * 0.6];
            const v = vmul(d, (2.2 + 3.2 * hash(j, 3, 3)) * m);
            const fl = ballistic(vadd(C, vmul(d, 0.3 * m)), v, gD, a, floorY, 0.03 * m), fa = fallFade(floorY, a);
            if (fa <= 0.02) continue;
            const ax = vnorm([hash(j, 4, 1) - 0.5, hash(j, 4, 2) - 0.5, hash(j, 4, 3) - 0.5]);
            const qq = qMul(qAxis(ax, (6 + 6 * hash(j, 4, 4)) * fl.t), qAxis([0, 0, 1], hash(j, 4, 5) * TAU));
            adds.push({ mesh: SH, F: fQ(fl.p, qq, (0.45 + 0.4 * hash(j, 4, 6)) * m * 0.55), opt: fa < 1 ? { mat: 'cit', alpha: fa } : { mat: 'cit' } });
            ns++;
            const tw = frac(hash(j, 4, 7) + a * 1.1);
            if (tw < 0.08) cand.push({ p: fl.p, k: (1 - tw / 0.08) * fa, L: 0.1 * m });
          }
          n += tal(ns);
        }
      } else if (red && tau >= BLAST_T) {
        // reduced: the tail fades last, where it is
        const T1 = G.tails[0];
        if (T1) { const fa = 1 - sm((tau - 3.2) / 0.7); for (const it of T1) { drop.add(it); if (fa > 0.01) adds.push({ mesh: it.mesh, F: it.F, opt: freeOpt(it, fa) }); } }
      }
      // the ground ring's frame: on the floor under the blast, or a level plane through it
      ringF = frameFU(floorY != null ? [C[0], floorY, C[2]] : C, [1, 0, 0], WUP, 1);
      // the scorch the blast leaves on the floor, under every part (where there is a floor to leave it on); reduced, a
      // fainter one where it stands, which stays as the body and then the tail fade
      if (FXON && tau >= BLAST_T && floorY != null) {
        const Fs = ringF, al = red ? 0.45 * sm((tau - BLAST_T) / 0.6) : 0.5 * sm((tau - BLAST_T) / 0.3), kb = mega ? 1.3 : 1;
        rCustom(R, -1e9, (c2) => { c2.globalAlpha = al; poly(c2, planeDisc(R.cam, Fs, 0, 0, 1.3 * m * kb, 0.9 * m * kb, 22), COLS.soot); });
      }
      if (FXON) n += twinkles(R, cand, mega ? 10 : 8, q);
      R.items = R.items.filter((it) => !drop.has(it)).concat(adds);
    };
    drawRig(ctx, b, SPEC.boss);
    // ---- over the rig: the blast, its ring, the smoke ----
    if (FXON && blastC && tau >= BLAST_T) {
      const a = tau - BLAST_T, cq = P2(cam, blastC), Hp = blastK * cam.k * fOf(cam, blastC), kb = mega ? 1.35 : 1;
      ctx.save();
      if (!red) {
        // one large blast in its own colours: a gold bloom with a cyan heart, lumps of amber fire edged in magenta
        ctx.globalCompositeOperation = 'screen';
        const g = eOut(a / 0.22), fade = 1 - sm((a - 0.12) / 0.45);
        glowU(ctx, cq[0], cq[1], Hp * 1.15 * kb * (0.4 + 0.6 * g), 'gold', 0.85 * fade);
        glowU(ctx, cq[0], cq[1], Hp * 0.55 * kb * (0.4 + 0.6 * g), 'cyan', 0.45 * fade);
        glowU(ctx, cq[0], cq[1], Hp * 0.9 * kb * (0.5 + 0.5 * g), 'mag', 0.3 * fade);
        ctx.globalCompositeOperation = 'source-over';
        const NF = nq(mega ? 16 : 12, q);
        for (let j = 0; j < NF; j++) {
          const an = (j / Math.max(1, NF)) * TAU + hash(j, 9, 1), dd = Hp * kb * (0.12 + 0.42 * hash(j, 9, 2)) * (0.3 + 0.7 * g);
          const rr = Hp * kb * (0.16 + 0.12 * hash(j, 9, 3)) * (0.5 + 0.5 * g) * (1 + 0.6 * sm(a / 0.5));
          const al = 0.8 * (1 - sm((a - 0.08 - 0.1 * hash(j, 9, 4)) / 0.4));
          lumpU(ctx, cq[0] + Math.cos(an) * dd, cq[1] + Math.sin(an) * dd * 0.75 - a * Hp * 0.25, rr, j + 3, COLS.fire[j % 5], al);
        }
        n += tal(NF);
        // a wider ring for the mega, out along the floor (or a level plane through the blast)
        if (ringF) {
          const rk = eOut(a / 0.5), sc = blastK / 2.6;
          ringU(ctx, cam, ringF, sc * (0.6 + 3.6 * kb * rk), COLS.ringG, 0.8 * (1 - c01(a / 0.55)), Math.max(2, 0.12 * sc * cam.k));
          ringU(ctx, cam, ringF, sc * (0.4 + 2.6 * kb * rk), COLS.ringC, 0.6 * (1 - c01(a / 0.5)), Math.max(1.5, 0.07 * sc * cam.k));
        }
        // smoke rises and thins
        const NS = nq(8, q);
        const sa = a - 0.2, sal = 0.4 * sm(sa / 0.3) * (1 - sm((sa - 0.4) / 0.6));
        if (sa > 0 && sal > 0.01) {
          for (let j = 0; j < NS; j++) {
            const lift = Hp * (0.3 + (0.35 + 0.3 * hash(j, 11, 2)) * sa), x = cq[0] + (hash(j, 11, 1) - 0.5) * Hp * 0.9 * kb;
            lumpU(ctx, x, cq[1] - lift, Hp * (0.12 + 0.14 * sa), j + 20, COLS.smoke, sal);
          }
          n += tal(NS);
        }
      } else {
        // reduced: a soft bloom that never flashes, inside the body's own box
        ctx.globalCompositeOperation = 'screen';
        const al = 0.45 * bump(a, 0, 1.1);
        glowU(ctx, cq[0], cq[1], Hp * 0.42, 'gold', al);
        glowU(ctx, cq[0], cq[1], Hp * 0.22, 'cyan', al * 0.6);
      }
      ctx.restore();
    }
    return { particles: n };
  }
  // the light in one plate, painted right after its flood shading (so nearer parts still cover it): rays the crystal
  // refracts the core's light into (0.35 s on), cracks crazing its ridge with light bursting out of them in shafts
  // (from 1.2 s, rear plate first), on the side of the ridge the camera sees
  function plateLight(ctx, R, F, i, w, fk, gk, tau, red, mega, fo) {
    const cam = R.cam, m = F.m || 1, px = (v) => v * m * cam.k * fOf(cam, F.o), h = i === 4 ? 0.14 : 0.155;
    const xs = i === 4 ? 0.78 : 0, sx = i === 4 ? 1.4 : 1;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    // rays (shorter under reduced motion: nothing reaches far from the body)
    const rk = sm((tau - 0.35 - 0.1 * i) / 0.5) * fk * (red ? 0.5 : 1), L = (red ? 0.22 : 0.55 + 0.35 * sm((tau - 1.2) / 1.2)) * (mega ? 0.9 : 1);
    if (rk > 0.01) {
      const p0 = fPt(F, xs, h + 0.02, 0), q0 = P2(cam, p0);
      for (let j = 0; j < 3; j++) {
        const sg = j === 1 ? 0 : j ? -1 : 1, dir = [(hash(i, j, 21) - 0.5) * 0.8, 1, sg * 0.75];
        const q1 = P2(cam, fPt(F, xs + dir[0] * L, h + dir[1] * L, dir[2] * L));
        wedge(ctx, q0, q1, px(0.05 + 0.03 * j), COLS.rays[(i + j) % 3], 0.32 * rk * fo * (0.85 + 0.15 * Math.sin(tau * 5 + i * 2 + j)));
      }
    }
    ctx.restore();
    if (gk <= 0.01) return;
    // cracks: dark line, light inside it; a shaft of light out of each crack's middle
    const lw = Math.max(0.8, 0.014 * m * cam.k * fOf(cam, F.o));
    const vis = [1, -1].map((sg) => facing(cam, F, [0, 0.74 * w, sg * 0.45 * h], [xs, ridgeY(0.3 * w, w, h), sg * 0.3 * w]) > 0);
    const at = (x, z) => fPt(F, xs + x * sx, ridgeY(z * w, w, h) + 0.006, z * w);
    for (const cr of CRACKS[i]) {
      const g = c01((gk - cr.d) / (1 - cr.d));
      if (g <= 0.01) continue;
      const P = cr.pts, nSeg = P.length - 1, upto = g * nSeg;
      const pts = [];
      for (let j = 0; j <= Math.ceil(upto); j++) {
        const jj = Math.min(j, nSeg), f = Math.min(1, upto - (j - 1));
        if (j === 0) { pts.push(P[0]); continue; }
        pts.push(f >= 1 ? P[jj] : [lerp(P[jj - 1][0], P[jj][0], f), lerp(P[jj - 1][1], P[jj][1], f)]);
      }
      const side = pts[pts.length - 1][1] >= 0 ? 0 : 1;
      if (!vis[side]) continue;
      const W3 = pts.map((p) => at(p[0], p[1]));
      ctx.globalAlpha = fo; lineW(ctx, cam, W3, COLS.crackD, lw * 2.2);
      ctx.globalAlpha = 0.95 * fo; lineW(ctx, cam, W3, COLS.crackL, lw * 0.9); ctx.globalAlpha = 1;
      // a shaft of light bursting out of the crack along the ridge's normal
      const mid = pts[pts.length >> 1], pm = at(mid[0], mid[1]), nrm = vnorm(fVec(F, 0, 1, (mid[1] >= 0 ? 1 : -1) * 0.5));
      const SL = (red ? 0.18 : 0.35 + 0.3 * g) * (0.7 + 0.6 * hash(i, cr.d * 100, 13));
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      wedge(ctx, P2(cam, pm), P2(cam, vmad(pm, nrm, SL * m)), px(0.045), COLS.shaft, 0.4 * g * fo);
      ctx.restore();
    }
  }
  function lineW(ctx, cam, pts, col, lw) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) { const q = P2(cam, pts[i]); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
  }

  // ======================================================================================
  // THE ENTRANCE
  // ======================================================================================
  // out of the crack upside down (fading in from its dark), lets go at 0.55 s, falls with a half-roll that shows its
  // back (0.7-1.5 s), lands at 1.65 s in a crouch (a shock ring, dust and chips), and settles into the pose
  // ENT_TOP: the height its feet hang from, world units above the floor (just under the crack in the fight frame)
  const ENT_GO = 0.55, ENT_LAND = 1.65, ENT_TOP = 4.4;
  function entrance(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k);
    if (kk === 1) { drawBoss(ctx, s); return { particles: 0 }; }
    const tau = kk * 3, red = !!s.reduced, q = qOf(s), t1 = tOf(s);
    const b = Object.assign({}, s, { extra: null, t: t1 + (tau - 3) });
    b.extra = (R, info) => fadeParts(R, info, b.alpha, false);
    if (red) { b.alpha = (s.alpha == null ? 1 : c01(+s.alpha)) * sm(tau / 2.7); drawRig(ctx, b, SPEC.boss); return { particles: 0 }; }
    const r1 = rootOf(s, t1), cam = camFor(s), o1 = gripOf(s, r1);
    const m = SPEC.boss.scale * sizeMul(s.size) * (s.scale > 0 ? +s.scale : 1), bodyY = SPEC.boss.bodyY * m;
    const F1 = vnorm([r1.F[0], 0, r1.F[2]]), toCam = vnorm(vortho([0, 0, 1], F1));
    let n = 0;
    if (tau < ENT_LAND) {
      // in the air: the body's centre falls straight down onto the landing point; the roll turns its up from down
      // (hanging from the crack) through toward the camera (its back to us) to up
      const fall = c01((tau - ENT_GO) / (ENT_LAND - ENT_GO)), hgt = Math.max(0.5, ENT_TOP - 2 * bodyY) * (1 - fall * fall);
      const th = Math.PI * eIO((tau - 0.7) / 0.8);
      const U = vnorm(vadd(vmul(WUP, -Math.cos(th)), vmul(toCam, Math.sin(th))));
      const c = vadd(o1, [0, bodyY + hgt + (tau < ENT_GO ? 0.06 * m * (1 - sm(tau / ENT_GO)) : 0), 0]);
      b.root = { o: vsub(c, vmul(U, bodyY)), F: F1, U };
      b.rootAt = null; b.act = 'fly'; b.alpha = (s.alpha == null ? 1 : c01(+s.alpha)) * sm(tau / 0.45);
      b.shadowAt = o1; b.shadowH = Math.max(0, hgt + bodyY * (1 - Math.abs(U[1])));
      b.aim = null; b.aim2 = null; b.charge = 0;
      drawRig(ctx, b, SPEC.boss);
      // crystal grit sifting down out of the crack ahead of it
      if (FXON) {
        const N = nq(10, q), top = vadd(o1, [0, ENT_TOP + 0.2, 0]), a = tau;
        if (a < 1.2) for (let j = 0; j < N; j++) {
          const p = vadd(top, [(hash(j, 5, 1) - 0.5) * 0.9 * m, -0.5 * GW * (0.25 + 0.35 * hash(j, 5, 3)) * a * a, (hash(j, 5, 2) - 0.5) * 0.4 * m]), sq = P2(cam, p);
          twinkleU(ctx, sq[0], sq[1], Math.max(1.5, 0.07 * m * cam.k), 0.8 * sm(a / 0.15) * (1 - sm((a - 0.7) / 0.5)));
          n++;
        }
      }
      return { particles: n };
    }
    // down: a crouch that rebounds and settles exactly into the pose by 3.0 s. The legs start from the flight's
    // spread (0.75) and the tail eases out of its flight curl over 0.35 s, so neither snaps at the touchdown; after
    // that the pose's own tail runs untouched (k = 1 is draw(ctx, s) exactly)
    const land = tau - ENT_LAND, set = 1 - sm((tau - 2.55) / 0.45);
    b.crouch = c01((+s.crouch || 0) + 0.9 * Math.exp(-land * 4) * (1 - Math.exp(-land * 40)) * set);
    const sp0 = poseOf(Object.assign({}, s), t1, false).spread;
    b.spread = lerp(sp0, Math.max(sp0, 0.75), Math.exp(-land * 3) * set);
    if (land < 0.35) b.tail = mixT(poseOf(Object.assign({}, s), b.t, false).tail, TAIL.fall, 0.6 * (1 - sm(land / 0.35)));
    drawRig(ctx, b, SPEC.boss);
    if (FXON) {
      const Fl = frameFU(o1, [1, 0, 0], WUP, 1), sc = m;
      ctx.save();
      ringU(ctx, cam, Fl, sc * (0.8 + 4.2 * eOut(land / 0.7)), COLS.ringG, 0.8 * (1 - c01(land / 0.8)), Math.max(2, 0.12 * cam.k * sc));
      ringU(ctx, cam, Fl, sc * (0.5 + 2.6 * eOut(land / 0.6)), COLS.ringM, 0.6 * (1 - c01(land / 0.8)), Math.max(1.5, 0.07 * cam.k * sc));
      // dust rolls out round the feet, crystal chips kick up and fall
      const ND = nq(12, q);
      for (let j = 0; j < ND; j++) {
        if (land > 1.35) break;
        const an = (j / ND) * TAU + hash(j, 6, 1), d = (0.8 + 1.8 * hash(j, 6, 2)) * eOut(land / 1.0) * m;
        const p = P2(cam, [o1[0] + Math.cos(an) * d * 1.6, o1[1] + 0.15 * m, o1[2] + Math.sin(an) * d * 0.6]);
        lumpU(ctx, p[0], p[1] - 0.08 * cam.k * m, cam.k * m * (0.2 + 0.32 * land), j + 30, COLS.dust, 0.45 * (1 - land / 1.35));
        n++;
      }
      const NC = nq(14, q);
      const a = land;
      if (a > 0 && a <= 0.75) for (let j = 0; j < NC; j++) {
        const an = (hash(j, 7, 1) - 0.5) * 2.6, sp = (1.4 + 1.8 * hash(j, 7, 2)) * m;
        const p = [o1[0] + Math.sin(an) * sp * a, o1[1] + 0.05 * m + Math.cos(an) * sp * a * 1.1 - 0.5 * GW * a * a, o1[2] + (hash(j, 7, 3) - 0.5) * m * a];
        p[1] = Math.max(p[1], o1[1]);                    // a chip that comes down lies on the floor
        const sq = P2(cam, p), z = Math.max(1.5, 0.05 * cam.k * m);
        ctx.fillStyle = j % 2 ? COLS.twinkle : COLS.shaft; ctx.globalAlpha = 0.9 * (1 - a / 0.75);
        ctx.fillRect(sq[0] - z / 2, sq[1] - z / 2, z, z); ctx.globalAlpha = 1;
        n++;
      }
      ctx.restore();
    }
    return { particles: n };
  }

  // ======================================================================================
  // THE ESCAPE
  // ======================================================================================
  // It rears and raises its tail (0-0.5 s), fires a glowing thread from its stinger (both, for TWINSTING) up into the
  // crown crack (0.45-0.75 s) and is reeled up it, hanging from its tail, nose down, turning slowly (0.75-3.0 s), and
  // is gone into the dark of the crack (it fades from 1.7 s). From a wall or the roof it goes straight up the same way.
  const ESC_FIRE = 0.45, ESC_REEL = 0.75, ESC_RISE = 4.2, ESC_THREAD = 2.4;
  function escape(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k), mega = !!s.mega;
    if (kk === 0) { if (mega) drawMega(ctx, s); else drawBoss(ctx, s); return { particles: 0 }; }
    const tau = kk * 3, red = !!s.reduced, q = qOf(s), t0 = tOf(s), a0 = s.alpha == null ? 1 : c01(+s.alpha);
    const b = Object.assign({}, s);
    b.extra = (R, info) => fadeParts(R, info, b.alpha, mega);
    if (mega) { b.mega = true; b.megaScale = 2; b.split = 1; }
    if (red) {
      b.alpha = a0 * (1 - sm(tau / 2.7));
      if (b.alpha > 0.003) drawRig(ctx, b, SPEC.boss);
      return { particles: 0 };
    }
    // the idle motion runs down (a walk stops where it is); it rears, opens its claws and points the tail (tails) up
    b.t = t0 + coast(tau, 0.5);
    const re = sm(tau / 0.5);
    b.rear = Math.max(c01(+s.rear || 0), re);
    b.aimK = (s.aimK == null ? (s.aim || s.aim2 ? 1 : 0) : c01(+s.aimK)) * (1 - re);
    b.charge = (+s.charge || 0) * (1 - re);
    const P0 = poseOf(Object.assign({}, s), t0, false);
    b.tail = mixT(P0.tail, [96, 8, -6], re);
    // reeled up: the body rises, pitches nose down as it hangs from the tail, and turns about the thread
    const rk = c01((tau - ESC_REEL) / (3 - ESC_REEL)), rise = ESC_RISE * eIn(rk * 0.9 + 0.1 * rk * rk);
    const r0 = rootOf(s, t0 + coast(ESC_REEL, 0.5));
    if (tau > ESC_REEL) {
      const m = SPEC.boss.scale * sizeMul(s.size) * (s.scale > 0 ? +s.scale : 1) * (mega ? 2 : 1);
      const turn = qAxis(WUP, 0.9 * sm(rk)), pitch = -0.9 * sm(rk / 0.6);
      // (from its root as it stands: the grip for a world-space pose; a pose in screen terms lifted by s.alt keeps
      // its height instead of dropping to the ground as the reel starts)
      const piv = vadd(r0.o, vmul(vnorm(r0.U), SPEC.boss.bodyY * m));
      const F = qRot(turn, r0.F), U = qRot(turn, r0.U), side = vcross(vnorm(F), vnorm(U));
      const qp = qAxis(side, pitch), F2 = qRot(qp, F), U2 = qRot(qp, U);
      const o = vadd(vadd(piv, qRot(turn, qRot(qp, vsub(r0.o, piv)))), [0, rise * m, 0]);
      b.root = { o, F: F2, U: U2 }; b.rootAt = null;
      // the legs draw up as it hangs
      const ll = 0.32 * sm(rk / 0.35); b.legLift = [ll, ll, ll, ll, ll, ll, ll, ll];
      b.shadowAt = gripOf(s, r0); b.shadowH = rise * m;
    }
    b.alpha = a0 * (1 - sm((tau - 1.7) / 1.1));
    let n = 0, info = null;
    if (b.alpha > 0.003) info = drawRig(ctx, b, SPEC.boss);
    else info = buildRig(null, b, SPEC.boss, camFor(b));
    // the thread (threads): out of the stinger straight up into the crack, fading toward its top and with the body
    // (drawn over, never screened: it can never lift a bright pixel of the arena to near-white)
    if (FXON && tau > ESC_FIRE && info) {
      const cam = camFor(b), L = ESC_THREAD * SPEC.boss.scale * sizeMul(s.size) * eOut((tau - ESC_FIRE) / 0.3);
      const ta = b.alpha;
      ctx.save(); ctx.lineCap = 'round';
      for (const T of info.tails.slice(0, mega ? 2 : 1)) {
        const p0 = T.tip, segs = 4;
        for (let j = 0; j < segs; j++) {
          const pa = P2(cam, vadd(p0, [0, (L * j) / segs, 0])), pb = P2(cam, vadd(p0, [0, (L * (j + 1)) / segs, 0])), fa = ta * (1 - j / segs);
          ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]);
          ctx.globalAlpha = 0.3 * fa; ctx.strokeStyle = COLS.thread; ctx.lineWidth = Math.max(2, 0.05 * cam.k); ctx.stroke();
          ctx.globalAlpha = 0.85 * fa; ctx.strokeStyle = COLS.threadC; ctx.lineWidth = Math.max(1, 0.016 * cam.k); ctx.stroke();
        }
        // the spark where it fires
        if (tau < ESC_FIRE + 0.3) { const q0 = P2(cam, p0); ctx.globalAlpha = 1; twinkleU(ctx, q0[0], q0[1], Math.max(2, 0.16 * cam.k), 1 - (tau - ESC_FIRE) / 0.3); }
      }
      ctx.restore();
      // crystal grit shaken loose as it starts up, falling back past it, gone with it
      const N = nq(10, q), mm = SPEC.boss.scale * sizeMul(s.size) * (mega ? 2 : 1), base = vadd(gripOf(s, r0), [0, 2.2 * mm, 0]), a = tau - 1.0;
      if (a > 0 && a < 1.4) for (let j = 0; j < N; j++) {
        const p = vadd(base, [(hash(j, 8, 1) - 0.5) * 1.2 * mm, (0.3 + 0.8 * hash(j, 8, 3)) * mm - 0.5 * GW * 0.6 * a * a, (hash(j, 8, 2) - 0.5) * 0.5 * mm]), sq = P2(cam, p);
        twinkleU(ctx, sq[0], sq[1], Math.max(1.5, 0.07 * mm * cam.k), 0.75 * sm(a / 0.15) * b.alpha);
        n++;
      }
    }
    return { particles: n };
  }

  // ---- beats ---------------------------------------------------------------------------------------------------------
  const finaleBeats = [
    { t: 0, label: 'Inner glow', line: 'The Crystal Scorpion staggers and freezes; its core floods the gold plates with light.' },
    { t: 1.2, label: 'Break-up', line: 'The plates craze like glass, light bursts out of every crack, and they shatter into hanging shards.' },
    { t: 2.8, label: 'Final explosion', flash: 0.35, shake: 14, line: 'The core goes: legs and claws fly and the shards come down in a crystal shower.' },
    { t: 3.3, label: 'Debris settles', line: 'The tail falls last and the shards settle, glinting.' },
    { t: 4.0, label: 'Score card', line: 'Then the score card.' },
  ];
  const finaleBeatsMega = [
    { t: 0, label: 'Inner glow', line: 'TWINSTING flinches and locks rigid; light rises from its core into every plate.' },
    { t: 0.3, label: 'Suit off', line: 'Its second tail and claw cannons break away first, then its crown, blades, shields and greaves.' },
    { t: 1.2, label: 'Break-up', line: 'The plates craze like glass, light bursts out of every crack, and they shatter into hanging shards.' },
    { t: 2.8, label: 'Final explosion', flash: 0.45, shake: 14, line: 'A bigger blast and a wider ring: legs and claws fly and the shards rain down.' },
    { t: 3.3, label: 'Debris settles', line: 'The tail falls last and the shards settle, glinting.' },
    { t: 4.0, label: 'Score card', line: 'Then the score card.' },
  ];
  const entranceBeats = [
    { t: 0, label: 'The crack', line: 'Crystal grit sifts down from the crown crack and the Crystal Scorpion hangs out of the dark.' },
    { t: 0.55, label: 'The drop', line: 'It lets go and falls, half-rolling so its armoured back turns to you.' },
    { t: 1.65, label: 'Landing', line: 'It slams down in a crouch with a ring of light and a burst of dust.' },
    { t: 3.0, label: 'Fight', line: 'The clock starts.' },
  ];
  const escapeBeats = [
    { t: 0, label: 'Rear up', line: 'The Crystal Scorpion rears and points its stinger at the crown crack.' },
    { t: 0.45, label: 'Thread', line: 'It fires a glowing thread up into the crack.' },
    { t: 0.75, label: 'Climb', line: 'It is reeled up its thread, hanging from its tail, into the dark of the crack.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  const escapeBeatsMega = [
    { t: 0, label: 'Rear up', line: 'TWINSTING rears and points both stingers at the crown crack.' },
    { t: 0.45, label: 'Threads', line: 'It fires two glowing threads up into the crack.' },
    { t: 0.75, label: 'Climb', line: 'It is reeled up both threads, hanging from its tails, into the dark of the crack.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  for (const a of [finaleBeats, finaleBeatsMega, entranceBeats, escapeBeats, escapeBeatsMega]) { a.forEach(Object.freeze); Object.freeze(a); }

  // ---- reach (animBounds) --------------------------------------------------------------------------------------------
  // The reach of each renderer from the start pose's ground point (groundPoint), either facing, measured by
  // renderers.mjs over every approved start pose (sizes S, M, L and the mega form) and rounded up: side (left and
  // right) and top in BODY heights, so the normal form scales with its size and the mega with its own height.
  // The entrance's side reach is its landing ring (the Ceiling Drop's own shock ring); the finale's, the plates'
  // shards hanging out from the body (the mega's, its suit parts flying off); the escape's top, its raised tail and
  // the first of the thread above the stinger.
  const ANIM_REACH = {
    entrance: { n: { side: 2.12, top: 1.3 } },
    finale: { n: { side: 1.82, top: 1.14 }, m: { side: 1.36, top: 1.25 } },
    escape: { n: { side: 1.82, top: 2.52 }, m: { side: 1.19, top: 2.24 } },
  };
  const up3 = (v) => Math.ceil(v * 1000 - 1e-9) / 1000;
  function animBounds(kind, size, mega) {
    const R = ANIM_REACH[kind];
    if (!R) return null;
    const r = (mega && R.m) || R.n, hu = mega ? 8.0 : 4.0 * sizeMul(size);
    return { l: up3(r.side * hu), r: up3(r.side * hu), top: up3(r.top * hu) };
  }

  // ======================================================================================
  // THE GAME'S POSE (Plan C task C10, edit a; ruling C10-N2). With s.game the boss is drawn from the boss
  // script: s.pose is public/wb/boss-script.js artPoseAt's module-shaped pose (root, rootAt, t, gaitHz, act,
  // haze, back, phase, size, mega and this module's other fields, in boss units of the world camera whose
  // origin is the ground at the frame's middle) and s.P the projection the attacks get ({x(x01), y(y01), u,
  // ground(x01) -> y01}). The drawing side adds what the script's header says it adds: cam, this module's
  // camera on that point (makeCam(P.x(0.5), P.y(P.ground(0.5)), u x BK)), u (s.u, else P.u), hp (s.hp,
  // default 1) and reduced; s.qaPart, s.qaWorld, s.qaBone, s.cine and s.quality pass through. Without s.game, s is drawn
  // exactly as before.
  // ======================================================================================
  const camOfP = (P, u) => makeCam(P.x(0.5), P.y(P.ground(0.5)), u * BK);
  function gameS(s) {
    if (!s || !s.game) return s;
    const a = s.pose, P = s.P;
    if (!a || typeof a !== 'object' || !a.root) throw new TypeError('scorpion: s.game needs s.pose, the boss script\'s artPoseAt pose (with its root)');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || typeof P.ground !== 'function') throw new TypeError('scorpion: s.game needs s.P = {x(x01), y(y01), u, ground(x01)}');
    const u = s.u > 0 ? s.u : P.u;
    if (!(u > 0)) throw new TypeError('scorpion: s.game needs a tank height in px, s.u or s.P.u');
    const o = {};
    for (const k of Object.keys(a)) o[k] = a[k];
    o.cam = camOfP(P, u); o.u = u;
    o.hp = typeof s.hp === 'number' ? s.hp : 1;
    o.reduced = !!s.reduced;
    for (const k of ['qaPart', 'qaWorld', 'qaBone', 'cine', 'quality']) if (s[k] !== undefined) o[k] = s[k];
    return o;
  }

  // ======================================================================================
  // THE ATTACKS (Plan C task C10, edit c; ruling C10-N1): attacks[weaponId].draw(ctx, a, k, P) draws the
  // AttackRecord a, k seconds after a.t0, through P = { x(x01), y(y01), u, ground(x01) -> y01, from,
  // layer: 'back' | 'front', reduced, quality }: x01 / y01 are fractions of the fight's frame (WB_FX ..
  // WB_FX + WB_FW by WB_H world units, public/wb/wb-const.js), u one tank height in px, from the boss's
  // module-shaped pose (artPoseAt) at a.t0 + release x (impactAt - t0) (attacks[id].release), 'back' drawn
  // before the boss and 'front' after it. Optional: P.t, the animation clock in s (sparkle phases; else the
  // attack's own art clock), and P.at(kk), the boss's module-shaped pose kk s after t0, for what leaves the
  // body as it moves (the volley's stinger, the beams' stingers, the mortar's claws; without P.at they leave
  // from P.from). minion_scorpling's P.from is the scorpling's {x01, face}. What the attacks place in the
  // world is placed through the camera gameS gives the body (on the ground at the frame's middle), so it lines
  // up with the body drawn through the same P. Markers, damage numbers, callouts, shake and flash are not
  // drawn here: C12 draws its own. P.quality 2 | 1 | 0 (default 2; ruling C10-N11) thins each burst of
  // particles to nq(n, quality), the finale's rule (spec 6.10): the impacts' chips, the laser's sparkles, the
  // drop's dust and the mortar's air-burst sparks (aq); the approved scene passes quality 2, so its frames do
  // not change. The shards, shells, beams, burns and the bolt are the attacks themselves, never thinned.
  // The approved scene() draws every weapon through these same functions: it passes a.art (its own
  // placements and times, its clock T and loop length P) and a scene-only P (G: its ground in px; cam: its
  // camera; pieces: the parts of a layer to draw at that point of its draw order), so its frames are the
  // frames it drew before. Without a.art the placements are DERIVED from the record (each rule marked below)
  // and the art's own times are scaled into [t0, impactAt] as the boss script scales the body's (ruling
  // C9-F2): art time T = k off / Tk up to the impact (Tk = (impactAt - t0) / 1000, off the art's impact time
  // from the beat's start), then at the art's own speed.
  // ======================================================================================
  const WFX = 18900, WFW = 12000;                      // public/wb/wb-const.js WB_FX, WB_FW
  const mx01 = (wx) => (wx - WFX) / WFW;
  function atkX(ctx, a, k, P, off) {
    if (!a || typeof a !== 'object') throw new TypeError('scorpion attacks: a is an AttackRecord');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || !(P.u > 0)) throw new TypeError('scorpion attacks: P = {x(x01), y(y01), u, ground(x01), from, layer}');
    if (P.layer !== 'back' && P.layer !== 'front') throw new TypeError('scorpion attacks: P.layer is \'back\' or \'front\', not ' + String(P.layer));
    if (!(P.G && P.cam) && typeof P.ground !== 'function') throw new TypeError('scorpion attacks: P.ground(x01) -> y01');
    const w = P.x(1) - P.x(0), h = P.y(1) - P.y(0);
    const G = P.G || ((x) => P.y(P.ground((x - P.x(0)) / w)));
    const X = { ctx, w, h, u: P.u, ub: P.u * BK, red: !!P.reduced, G, px: P.x, cam: P.cam || camOfP(P, P.u), q: P.quality === 0 || P.quality === 1 ? P.quality : 2 };
    X.floor = (x01, z) => { const sx = P.x(clamp(x01, 0, 1)); const p = unproject(X.cam, sx, G(sx), 0); return [p[0], p[1], z || 0]; };
    if (a.art) { X.lt = a.art.T; X.P = a.art.P; }
    else {
      const Tk = (a.impactAt - a.t0) / 1000;
      X.lt = !(Tk > 0) ? k : k <= Tk ? k * off / Tk : off + (k - Tk);
      // a record never loops: age() wraps by X.P, so a period no record reaches (Infinity would give NaN)
      X.P = 1e6;
      const kOf = (tt) => (!(Tk > 0) ? tt : tt <= off ? tt * Tk / off : Tk + (tt - off));
      const at = typeof P.at === 'function' ? P.at : null;
      X.at = (tt) => (at ? gameS({ game: true, pose: at(kOf(tt)), P }) : null);
      X.cur = at ? gameS({ game: true, pose: at(k), P }) : null;
      X.from = P.from && typeof P.from === 'object' && P.from.root ? gameS({ game: true, pose: P.from, P }) : null;
    }
    X.t = typeof P.t === 'number' ? P.t : X.lt;
    X.want = (layer, name) => P.layer === layer && (!P.pieces || P.pieces.indexOf(name) >= 0);
    return X;
  }
  const markerOf = (a, kind, id) => {
    const m = (a.markers || []).find((q) => q && q.k === kind);
    if (!m) throw new RangeError(`scorpion ${id}: record ${a.id} has no ${kind} marker`);
    return m;
  };
  const needFrom = (X, id) => { if (!X.from) throw new TypeError(`scorpion ${id}: P.from, the boss's artPoseAt pose at release`); return X.from; };
  const seedOf = (a) => (Math.abs(Math.round(a.seed || 0)) % 97) + 1;
  // the posed rig, not drawn (the stinger, the tails' tips, the claws' hands), as draw / drawMega pose it
  const rigAt = (s) => buildRig(null, s.mega ? Object.assign({}, s, { mega: true, megaScale: 2, split: 1 }) : s, SPEC.boss, camFor(s));

  // ---- shard_volley (viewP1, viewP3): the volley leaves the stinger 1.12 s into phase 1's beat (0.88 s into
  // phase 3's), and its last shards land by 1.95 s (1.7 s) ----
  const VOL = { 1: { rel: 1.12, off: 1.95 }, 3: { rel: 0.88, off: 1.7 } };
  const volOf = (P) => VOL[P && P.from && P.from.phase === 3 ? 3 : 1];
  function volleyPlan(a, X, P) {
    const st = markerOf(a, 'strip', 'shard_volley'), b = volOf(P);
    const tip = rigAt(X.at(b.rel) || needFrom(X, 'shard_volley')).sting.w;
    // DERIVED: six shards from the stinger's tip as it releases, spread along the red strip (the approved
    // volleys' count and spacing), seeded by the record
    return { list: volley(X, tip, mx01(Math.min(st.x0, st.x1)), mx01(Math.max(st.x0, st.x1)), b.rel, 6, seedOf(a)) };
  }
  function drawVolley(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, volOf(P).off);
    if (!X.want('front', 'shards')) return;
    const d = a.art || volleyPlan(a, X, P);
    drawShards(X, d.list);
    drawShardImpacts(X, d.list);
  }

  // ---- stinger_laser (viewP2): the beam fires 1.6 s after the line shows (its impact), sweeps the line in
  // 0.5 s, and its burn fades by 1.6 s after it fired ----
  const LAS_OFF = 1.6;
  function laserPlan(a, X) {
    const L = markerOf(a, 'line', 'stinger_laser'), st = rigAt(X.cur || needFrom(X, 'stinger_laser')).sting;
    // DERIVED: from the stinger where it is now, along the line from its first end to its last (the server
    // lays the sweep's direction as x0 -> x1)
    return { b0: LAS_OFF, x0: mx01(L.x0), x1: mx01(L.x1), sting: [st.x, st.y] };
  }
  function drawLaser(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, LAS_OFF);
    if (!X.want('front', 'beam')) return;
    const a2 = X.lt - (a.art ? a.art.b0 : LAS_OFF), ub = X.ub;
    if (!(a2 >= 0 && a2 < 1.6)) return;
    const d = a.art || laserPlan(a, X);
    if (a2 < 0.55 && d.sting) {
      const kk = c01(a2 / 0.5), x = X.px(lerp(d.x0, d.x1, kk)), to = [x, X.G(x) - ub * 0.04];
      beam(X, d.sting, to, Math.min(1, a2 * 8, (0.55 - a2) * 10), ub * 0.18);
      if (!X.red) { ctx.save(); ctx.globalCompositeOperation = 'screen'; for (let j = 0, nj = aq(X, 4); j < nj; j++) { const ph = frac(X.t * 6 + j / 4); glow(ctx, to[0] + (hash(j, Math.floor(X.t * 6)) - 0.5) * ub * 0.6, to[1] - ph * ub * 0.6, ub * 0.12, [255, 140, 220], 0.7 * (1 - ph)); } ctx.restore(); }
    }
    burnTrail(X, X.px(d.x0), X.px(lerp(d.x0, d.x1, c01(a2 / 0.5))), a2 < 0.5 ? 1 : 1 - (a2 - 0.5) / 1.1);
  }

  // ---- ceiling_drop (viewP3): it lands 1.5 s after the circle shows (its impact); two rings spread on the
  // floor under it for 0.8 s ('back', under the body) and twelve puffs of dust for 1.4 s ('front') ----
  const DROP_OFF = 1.5;
  function drawDrop(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, DROP_OFF), ub = X.ub;
    const rings = X.want('back', 'rings'), dust = X.want('front', 'dust');
    if (!rings && !dust) return;
    // DERIVED: on the floor at the circle's centre
    const d = a.art || { home: X.floor(mx01(markerOf(a, 'circle', 'ceiling_drop').x), 0), land: DROP_OFF };
    const la = age(X.lt, d.land, X.P);
    if (rings && la < 0.8) {
      const Fl = frameFU(d.home, [1, 0, 0], [0, 1, 0], 1);
      planeRing(ctx, X.cam, Fl, 0.8 + 4.2 * eOut(la / 0.7), [255, 200, 120], 0.8 * (1 - la / 0.8), Math.max(2, ub * 0.12));
      planeRing(ctx, X.cam, Fl, 0.5 + 2.6 * eOut(la / 0.6), [255, 120, 200], 0.6 * (1 - la / 0.8), Math.max(1.5, ub * 0.07));
    }
    if (dust && la < 1.4) {
      for (let i = 0, ni = aq(X, 12); i < ni; i++) {
        const sd = i * 3.7, an = (i / ni) * TAU, dd = (0.8 + 1.8 * hash(sd, 1)) * eOut(la / 1.0);
        const p = P2(X.cam, [d.home[0] + Math.cos(an) * dd * 2, d.home[1] + 0.2, d.home[2] + Math.sin(an) * dd * 0.8]);
        puff(ctx, p[0], p[1] - ub * 0.1, ub * (0.25 + 0.4 * la), sd, [140, 110, 170], 0.45 * (1 - la / 1.4));
      }
    }
  }

  // ---- twin_stinger_beams (viewMega): both stingers fire 1.6 s after the lines show (its impact); the beams
  // sweep their lines in 0.8 s and cross, and the burn fades by 2 s after they fired ----
  const TWIN_OFF = 1.6;
  function twinPlan(a, X) {
    const ls = (a.markers || []).filter((m) => m && m.k === 'line').map((m) => ({ x0: mx01(m.x0), x1: mx01(m.x1) }));
    if (!ls.length) throw new RangeError(`scorpion twin_stinger_beams: record ${a.id} has no line marker`);
    const tips = rigAt(X.cur || needFrom(X, 'twin_stinger_beams')).tails.map((T) => T.tip);
    // DERIVED: each tail's stinger where it is now, along its own line (the second tail takes the last line
    // when the record lays one), every burn fading after the sweep
    const lines = tips.map((tp, i) => ls[Math.min(i, ls.length - 1)]);
    return { b0: TWIN_OFF, lines, tips, fade: lines.map((L, i) => i) };
  }
  function drawTwin(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, TWIN_OFF);
    if (!X.want('front', 'beams')) return;
    const ba = X.lt - (a.art ? a.art.b0 : TWIN_OFF), ub = X.ub;
    if (!(ba >= 0 && ba < 2)) return;
    const d = a.art || twinPlan(a, X);
    if (ba < 0.85) {
      const kk = c01(ba / 0.8), al = Math.min(1, ba * 8, (0.85 - ba) * 10);
      d.tips.forEach((tp, i) => {
        const L = d.lines[i], x = X.px(lerp(L.x0, L.x1, kk)), from = P2(X.cam, tp);
        beam(X, from, [x, X.G(x) - ub * 0.04], al, ub * 0.2);
      });
      for (const L of d.lines) burnTrail(X, X.px(L.x0), X.px(lerp(L.x0, L.x1, kk)), 1);
    } else for (const i of d.fade) { const L = d.lines[i]; burnTrail(X, X.px(L.x0), X.px(L.x1), 1 - (ba - 0.85) / 1.15); }
  }

  // ---- claw_mortar (viewMega): the claw cannons fire 0.5 s and 0.75 s into the 1.95 s beat; each shell flies
  // 1.0 s and bursts over its circle, its rain falls, and the circle's ring and dust come 0.45 s after the
  // burst (the impact). Pieces, in the approved draw order: 'burst' (every muzzle flash and air burst),
  // 'shells', 'rain' (with its impacts), then 'impact' + i for each circle ----
  const MORT_REL = 0.5, MORT_OFF = 1.95;
  function mortPlan(a, X) {
    const cs = (a.markers || []).filter((m) => m && m.k === 'circle');
    if (!cs.length) throw new RangeError(`scorpion claw_mortar: record ${a.id} has no circle marker`);
    // DERIVED: one shell per circle, the claws taking turns (left, right, left) 0.25 s apart, each from its
    // claw's muzzle as it fires, bursting 1.6 above the circle's centre (the approved shells' arc and rain)
    const mort = cs.map((m, i) => ({ x: mx01(m.x), c: MORT_REL + 0.25 * i, T: 1.0 }));
    const shots = [], rain = [];
    mort.forEach((M, i) => {
      const sd = i % 2, inf = rigAt(X.at(M.c) || needFrom(X, 'claw_mortar'));
      const hd = inf.claws[sd] && inf.claws[sd].hand, tg = X.floor(M.x, sd ? -0.4 : 0.4);
      shots.push({ p0: hd ? fPt(hd, 1.22, 0.24, 0) : vadd(tg, [0, 3, 0]), tgt: vadd(tg, [0, 1.6, 0]), T: M.T, t0: M.c, seed: 90 + i, g: 22 });
      for (let j = 0; j < 9; j++) {
        const an = hash(i, j, 3) * TAU, dd = 0.25 + 0.95 * hash(j, i, 5), top = vadd(tg, [Math.cos(an) * dd * 0.4, 1.6, Math.sin(an) * dd * 0.3]);
        rain.push({ p0: top, tgt: vadd(tg, [Math.cos(an) * dd, 0, Math.sin(an) * dd * 0.6]), T: 0.42 + 0.2 * hash(j, i, 9), t0: M.c + M.T + 0.03 * j, seed: 200 + i * 20 + j });
      }
    });
    const cur = X.cur || X.from, ci = cur ? rigAt(cur) : null;
    return { mort, shots, rain, hands: mort.map((M, i) => (ci && ci.claws[i % 2] ? ci.claws[i % 2].hand : null)) };
  }
  function drawMortar(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, MORT_OFF), ub = X.ub, u = X.u;
    if (P.layer !== 'front') return;
    const d = a.art || mortPlan(a, X);
    if (X.want('front', 'burst')) {
      for (let i = 0; i < d.mort.length; i++) {
        const M = d.mort[i], am = X.lt - M.c, hd = d.hands[i];
        if (hd && am >= 0 && am < 0.14) { const mzS = P2(X.cam, fPt(hd, 1.22, 0.24, 0)); ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, mzS[0], mzS[1], ub * 0.9, [255, 190, 80], 0.8 * (1 - am / 0.14)); ctx.restore(); }
        const bs = d.shots[i], ba2 = X.lt - M.c - M.T;
        if (ba2 >= 0 && ba2 < 0.5) {
          // the air burst: a warm bloom and a crown of sparks where the shell splits
          const q = P2(X.cam, bs.tgt), kk = ba2 / 0.5;
          ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, q[0], q[1], ub * (0.9 + 1.4 * kk), [255, 180, 70], (X.red ? 0.45 : 0.75) * (1 - kk)); ctx.restore();
          if (!X.red) for (let j = 0, nj = aq(X, 10); j < nj; j++) { const an = (j / nj) * TAU, dd = ub * (0.3 + 1.4 * eOut(kk)), z = Math.max(1.5, ub * 0.06); ctx.fillStyle = rgbS([255, 214, 120], 1 - kk); ctx.fillRect(q[0] + Math.cos(an) * dd - z / 2, q[1] + Math.sin(an) * dd * 0.7 + kk * kk * ub * 0.6 - z / 2, z, z); }
        }
      }
    }
    if (X.want('front', 'shells')) drawShards(X, d.shots, 3.2);
    if (X.want('front', 'rain')) { drawShards(X, d.rain, 0.85); drawShardImpacts(X, d.rain.filter((r, j) => j % 3 === 0)); }
    for (let i = 0; i < d.mort.length; i++) {
      if (!X.want('front', 'impact' + i)) continue;
      const M = d.mort[i], ia = X.lt - M.c - M.T - 0.45;
      if (ia >= 0 && ia < 1.0) {
        const tx = X.px(M.x), ty = X.G(tx);
        const Fl = frameFU(X.floor(M.x, 0), [1, 0, 0], [0, 1, 0], 1);
        planeRing(ctx, X.cam, Fl, 0.3 + 1.4 * eOut(ia / 0.5), [255, 190, 90], 0.8 * (1 - c01(ia / 0.5)), Math.max(2, u * 0.08));
        puff(ctx, tx, ty - u * 0.2, u * (0.3 + 0.5 * ia), i * 5, [140, 110, 170], 0.4 * (1 - ia));
      }
    }
  }

  // ---- minion_scorpling (viewMinion): the scorpling's bolt flies 0.4-0.75 s into its attack ----
  const BOLT_B0 = 0.4, BOLT_OFF = 0.75;
  function boltPlan(a, X, P) {
    const f = P.from;
    if (!f || typeof f.x01 !== 'number') throw new TypeError('scorpion minion_scorpling: P.from = {x01, face}, the scorpling');
    const st = (a.markers || []).find((m) => m && m.k === 'strip');
    // DERIVED (viewMinion's drone): from just over the scorpling's back to half a tank height over the strip's
    // middle, else three tank heights ahead of it
    const x = st ? X.px(mx01((st.x0 + st.x1) / 2)) : X.px(f.x01) + ((f.face || 0) >= 0 ? 1 : -1) * 3 * X.u;
    return { b0: BOLT_B0, from: P2(X.cam, vadd(X.floor(f.x01, 0), [0, 0.55, 0])), to: [x, X.G(x) - X.u * 0.5] };
  }
  function drawBolt(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, BOLT_OFF), u = X.u;
    if (!X.want('front', 'bolt')) return;
    const ba = X.lt - (a.art ? a.art.b0 : BOLT_B0);
    if (!(ba > 0 && ba < 0.35)) return;
    const d = a.art || boltPlan(a, X, P), kk = ba / 0.35;
    const x = lerp(d.from[0], d.to[0], kk), y = lerp(d.from[1], d.to[1], kk) - Math.sin(kk * Math.PI) * u * 0.4;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, y, u * 0.3, [255, 90, 210], 0.8); ctx.restore();
    star4(ctx, x, y, u * 0.16, u * 0.05, '#ffc8f0');
  }

  const ATTACKS = {
    shard_volley: { release: VOL[1].rel / VOL[1].off, draw: drawVolley },
    stinger_laser: { release: 1, draw: drawLaser },
    ceiling_drop: { release: 0, draw: drawDrop },
    twin_stinger_beams: { release: 1, draw: drawTwin },
    claw_mortar: { release: MORT_REL / MORT_OFF, draw: drawMortar },
    minion_scorpling: { release: 0, draw: drawBolt },
  };
  // the scene's record-shaped a (its own values in a.art) and its P
  function sceneAtk(weapon, start, impact, art, W) {
    return { id: 0, weapon, t0: Math.round(start * 1000), markerAt: Math.round(start * 1000), impactAt: Math.round(impact * 1000), markers: [], seed: 0, targets: [], art: Object.assign({ T: W.lt, P: W.P }, art) };
  }
  function sceneP(W, layer, pieces) {
    return { x: (x01) => x01 * W.w, y: (y01) => y01 * W.h, u: W.u, ground: (x01) => W.G(x01 * W.w) / W.h, from: null, layer, reduced: W.red, quality: 2, t: W.t, G: W.G, cam: W.cam, pieces: pieces || null };
  }

  const def = {
    id: 'scorpion',
    name: 'CRYSTAL SCORPION',
    level: 2,
    word: 'HARD',
    arena: 'geode',
    weakSpot: 'A cyan crystal core where the tail meets the body, under the rear back plate. Double damage always; after every Ceiling Drop the plate swings open and the core sits exposed.',
    weapons: [
      { name: 'Shard Volley', desc: 'Cocks its tail back and whips it forward: a spray of golden crystal shards showers a red strip on one side.', marker: 'strip' },
      { name: 'Stinger Laser', desc: 'From the cave wall or the roof, the stinger charges magenta and sweeps a laser along a red line on the floor.', marker: 'line' },
      { name: 'Ceiling Drop', desc: 'Hangs from the roof over a red circle, lets go, half-rolls in the air and slams down with a shock ring.', marker: 'circle' },
    ],
    phases: [
      { name: 'Floor Fight', range: '100-66%', desc: 'On the geode floor: claw snaps, turns to face each side and fires Shard Volleys along red strips.' },
      { name: 'Wall Crawl', range: '66-33%', desc: 'Runs up the cave wall and across the roof behind the play area (never blocking shots), fires Stinger Lasers down at red lines and lowers SCORPLINGS on threads.' },
      { name: 'Ceiling Drop', range: '33-0%', desc: 'Enraged and faster: climbs, hangs over a red circle and drops onto it; its core is exposed after every landing.' },
    ],
    damage: [
      { range: '100-66%', name: 'Scuffed', desc: 'Light scuffs on the golden plates and the head shield.' },
      { range: '66-33%', name: 'Cracked', desc: 'A cracked back plate, the plate over the tail root torn off with sparking wires and glowing cables inside, a dented claw, thin rising smoke.' },
      { range: '33-10%', name: 'Broken', desc: 'The cracked middle back plate torn loose and swinging from one hinge over glowing internals, a claw finger snapped off, the rear left leg broken and dragging, a tail spike snapped, cracked head shield, scorched plates, more smoke and small fires at the open back and the broken hip.' },
      { range: 'under 10%', name: 'Critical', desc: 'The loose plate has fallen off; eyes and core flicker, a slow red emergency glow round the core, fire at the tail root.' },
    ],
    minion: { name: 'SCORPLING', desc: 'Small crystal scorpion drones of its own kind, lowered on glowing threads in phase 2. They scuttle at tanks and fire small stinger bolts; one hit downs a SCORPLING and it drops a supply crate.' },
    mega: {
      name: 'TWINSTING',
      desc: 'At 15+ players its own armour flies in and locks on (no copies): eight leg greaves, two giant claw cannons it punches into, a second tail that docks into its spine, flank shields, four crest blades and a crystal crown. Then it grows to twice its size: TWINSTING, the crystal scorpion with two tails and two claw cannons.',
      weapon: { name: 'Twin Stinger Beams', desc: 'Both tails fire at once: two magenta stinger beams sweep the floor in opposite directions along red lines and cross. Its claw cannons also lob Claw Mortar shells at red circles.', marker: 'line' },
      weapons: [
        { name: 'Twin Stinger Beams', desc: 'Both tails fire at once: two magenta stinger beams sweep the floor in opposite directions along red lines and cross.', marker: 'line' },
        { name: 'Claw Mortar', desc: 'The two claw cannons lob big crystal shells that burst in the air over red circles into a shower of shards.', marker: 'circle' },
      ],
      parts: ['leg greaves', 'claw cannons', 'second tail', 'flank shields', 'crest blades', 'crystal crown'],
      fusion: 'It rears and throws its claws wide (0-0.8 s); the leg greaves, the claw cannons it punches into, the second tail that docks into its spine, the flank shields, the crest blades and the crown fly in through depth and lock on in that order (0.8-4.4 s); power surges and it grows to twice its size (4.4-5.4 s); it rises and presents the cannons as the name card comes up (5.4-6.0 s). Firing pauses for the 6 s; every player sees the same frame.',
    },
    // the fusion storyboard's beats (t = beat start in s, 0..6), for scrubbers and captions
    fusionBeats: [
      { t: 0, label: 'The call', line: 'The Crystal Scorpion rears, throws its claws wide and sends a call ring across the cave; the wall crystals answer.' },
      { t: 0.8, label: 'Leg greaves', line: 'Eight greaves break out of the back wall and sweep in from in front; each leg lifts to take one and stamps it home.' },
      { t: 1.8, label: 'Claw cannons', line: 'Two giant claw cannons swing in through depth, one passing behind the body, and it punches both claws into them.' },
      { t: 2.8, label: 'Second tail', line: 'A back plate swings open and a second tail drops in base first, like a chain, and docks into its spine.' },
      { t: 3.6, label: 'Crystal armour', line: 'Flank shields clamp on, then four crest blades and a crown fall from the roof and slam into its back.' },
      { t: 4.4, label: 'Power surge', line: 'Light runs from the core through every locked part and it grows to twice its size.' },
      { t: 5.4, label: 'Reveal', line: 'TWINSTING rises and presents its claw cannons as the name card comes up.' },
    ],
    // (Plan C task C10, edit a) with s.game, s.pose and s.P: the boss script's pose, converted by gameS
    draw: (ctx, s) => drawBoss(ctx, gameS(s)),
    drawMinion,
    drawMega: (ctx, s) => drawMega(ctx, gameS(s)),
    scene,
    fusion,
    coreAt: (s) => coreAt(gameS(s)), coreAtMega: (s) => coreAtMega(gameS(s)), heightPx: (s) => heightPx(gameS(s)),
    megaHeightPx: (s) => 2 * heightPx(gameS(s)),
    minionHeightPx: (s) => MINI_SCALE * heightPx(s),
    views: ['p1', 'p2', 'p3', 'minion', 'mega', 'sizes', 'turn', 'damage', 'fusion'],
    loops: { p1: 12, p2: 18, p3: 12, minion: 8, mega: 12, sizes: 6, turn: 10, damage: 8, fusion: 8 },
    fusionLength: FUS.T,
    fusionLetterbox,
    portrait: PORTRAIT,
    heights: { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 },
    // (Plan P task P13) the entrance, the Victory finale and the escape: renderers, lengths, beats, reach, and the
    // ground point the reach is measured from (a pose in the scenes' own camera has no s.x / s.groundY)
    entrance: (ctx, s, k) => entrance(ctx, gameS(s), k), finale: (ctx, s, k) => finale(ctx, gameS(s), k), escape: (ctx, s, k) => escape(ctx, gameS(s), k),
    animBounds, groundPoint: (s) => groundPoint(gameS(s)),
    // (Plan C task C10, edit c) attacks[weaponId] = { release, draw(ctx, a, k, P) }, the server's weapon ids
    attacks: ATTACKS,
    entranceLength: 3, finaleLength: 4, escapeLength: 3,
    entranceBeats, finaleBeats, finaleBeatsMega, escapeBeats, escapeBeatsMega,
  };
  (window.WB_BOSSES = window.WB_BOSSES || {}).scorpion = def;
})();
