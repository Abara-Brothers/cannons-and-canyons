// Cannons & Canyons -- WORLD BOSS preview module: L1 CRATERMAW (lunar excavator mech).
//
// PREVIEW ART ONLY, for the owner to approve before anything is built into the
// game. A classic script: it registers window.WB_BOSSES.cratermaw and needs
// shared/tank.js (window.WB_drawTank) loaded first for the player tanks in the
// demo scenes (without it the scenes still run, just with no tanks).
//
// REVISION 2 (owner, 2026-10-15: "avoid the cardboard look ... make the animation
// as 3D as possible"). Cratermaw is now a RIG OF 3D PARTS. Every part is an
// extruded solid (a profile pushed through a depth, with real side walls), a
// faceted cylinder or a low-poly mesh, placed in the boss's own 3D frame and
// projected by one camera (yaw, pitch, bank, a 10 degree look-down and a
// perspective focal length). So:
//   - a TURN is a real rotation about the vertical axis: it passes through 3/4
//     views and the full front view, the near flank narrows while the front
//     widens, near and far tracks, arms and jet pods swap draw order at the
//     front view, the drill-maw goes from an ellipse to a full circle and back,
//     the wheels squeeze to slivers, and the light slides across the panels;
//   - surfaces are lit by a key light (upper left, toward the viewer) and a cool
//     rim light (upper right, from behind), with a slow glint on flat panels;
//   - the contact shadow is an ellipse on the ground plane that turns and
//     stretches with the boss and spreads and fades as it lifts off;
//   - things that fly (spit rocks, wreckage, fusion parts) travel through depth
//     with perspective scale, tumbling with visible side faces.
// DESIGN BIBLE REVISION 2 (owner, 2026-10-16: "scale up the size of the arena and the boss as the
// player tanks feel too large compared to the boss"). The design is approved and unchanged; only the
// scale moved: tanks 20% smaller (the fight's u = min(0.08h, 0.0368w), 32 px at 874x402), the size
// ladder S 4.0 / M 4.6 / L 5.2 / MEGA 8.0 tank heights (LADDER), the driller 1.25. The boss's own
// attacks, markers and dust grow with it (BU, its unit), tank shells, crates and damage numbers stay
// on u. Phases 2 and 3 (leaps, eruptions), the mega view and the fusion ease the camera out so the
// boss never leaves the frame. Reduced-motion fusions switch to the mega size instantly at 4.40.
//
// The art language is still the game's (public/app.js drawMech / drawAlien /
// ORD / drawQuakes): flat posterised fills, chunky polygons, WARLORD-7's
// "digital" grime cells, glow as gradients, square soil chips and spark streaks,
// lumpy dust. No outlines, no emoji, no text glyphs as icons. Every motion is a
// pure function of time, so any frame can be rendered on demand and every demo
// loop is seamless. Glows blend with 'screen' (never 'lighter') so stacked light
// never clips to pure white.
//
// API
//   s = { t        seconds (animation clock)
//         x        screen x of the ground point under the boss's centre
//         groundY  screen y of the ground there
//         u        ONE player tank's on-screen height in px (WB_TANK_INFO.heightPerR * r)
//         face     -1 .. 1   facing. -1 = left, 1 = right, in between = mid-TURN: the boss
//                            rotates in 3D through its front view (0 = facing the viewer)
//         yaw      radians (optional, overrides face; 0.56 = resting 3/4 facing right,
//                  PI - 0.56 facing left). orbit: extra camera yaw (cinematics)
//         size     'S' | 'M' | 'L'   (4.0 / 4.6 / 5.2 tank heights tall; the mega form 8.0)
//         phase    1 | 2 | 3   (visor and throat heat up phase by phase)
//         act      'idle' | 'move' | 'attack' | 'fly' | 'special'
//         hp       0..1   DAMAGE LOOK (REVISION 1): >= 0.66 clean, light scuffs;
//                  0.66-0.33 dents, a missing panel, a broken lamp, a lost tooth, sparking
//                  wires, one thin smoke trail; 0.33-0.10 torn hull with glowing internals,
//                  cracked brow, snapped antenna, hanging skirt plate, three smoke trails and
//                  a small fire now and then; < 0.10 critical: lights flicker, the core
//                  surges, a lost road wheel, two small fires. All damage sits on its part
//                  and turns with it.
//         reduced  bool   (calmer motion: slower spin, smaller sway, no flicker)
//       optional extras the demo scenes use:
//         alt      px above groundY (flight). burrow 0..1 (sunk into the ground, clipped
//         at the surface; groundAt(x) gives that surface). pitch radians (+ = nose down).
//         bank radians (roll). depth: design units toward the viewer (flight arcs).
//         squash 0..1 (landing crouch). vent 0..1 (weak-spot louvres open = core exposed).
//         atk 0..1 (Regolith Spit cycle: scoop, feed the maw, spit at 0.72).
//         slam 0..1 (arms swing from overhead to the ground). arms [x, y, curl]
//         (bucket target in design units, overrides the act pose). roll (track
//         travel in design units). jets 0..1 (jump-jet thrust). spin (drill speed scale).
//         spread 0..1 (arms splay out sideways), browLift 0..1, mawExt (units), alpha. }
//   draw(ctx, s)  drawMinion(ctx, s)  drawMega(ctx, s)   (ctx in CSS px; the caller sets dpr)
//   coreAt(s) -> { x, y, r }  the weak spot's screen position (also coreAtMega)
//   heightPx(s) -> px  the boss's body height for s.u and s.size
//   scene(ctx, w, h, t, view, o)   view: 'p1' 'p2' 'p3' 'minion' 'mega' 'sizes' 'turn' 'damage' 'fusion'
//     o = { backdrop: fn(ctx, w, h, t, info) | null   arena art, drawn first (no stage then)
//           ground: fn(x01) | null              surface y (a 0..1 fraction of h, or px)
//           reduced: bool                       calmer motion, no shake, no flashes
//                                               (omitted: follows prefers-reduced-motion)
//           labels: bool                        on-canvas callouts (default true)
//           arenaCam: bool                      the fusion's dolly and orbit use the ARENA's own
//                                               camera: the backdrop forwards info.cam to the
//                                               arena's draw (WB_ARENAS.lunar.draw(..., { cam:
//                                               info.cam })), so every background plane
//                                               parallaxes by its depth -- the convention Stormwing
//                                               and the Warden share. Without it the arena picture
//                                               is split at the ground line into a far layer (slid
//                                               by the orbit) and a near layer (dollied). }
//     w, h are CSS px. Loops: p1 12 s, p2 12 s, p3 12 s, minion 9 s, mega 12 s, sizes 6 s,
//     turn 12 s, damage 8 s, fusion 8.5 s (the 6 s fusion plus lead-in and hold).
//   fusion(ctx, w, h, t, o)   THE MEGA FUSION, t = 0..6 s, a pure function of time (every
//     player renders the same frame for the same t). Same o as scene(). Draws the whole
//     frame: arena, tanks, the boss suiting up, letterbox and the name card.
//     (Plan P task P9) o.game === true is the game's fusion: no demo tanks or shells, no
//     text, tags, callouts, letterbox or name card, the arena always through its own camera
//     (as o.arenaCam), and o.drawPlay(ctx, cam, info) called once a frame where the demo tanks
//     were drawn: ctx under the play-plane transform, cam = { x, y, z } the camera the backdrop
//     was handed, info = { w, h: the frame the backdrop was handed, r: the radius the approved
//     fusion draws its demo tanks with }. Without o.game nothing changes.
//   fusionLetterbox(t) -> the approved letterbox bars' height at fusion time t as a fraction of
//     0.1 h (0 when no bars show; 1.05 at full, the bars being clamp(0.105 h, 20, 70) px), for
//     the game's own bars in game mode.
(function () {
  'use strict';

  const TAU = Math.PI * 2;
  const FONT = "'Rajdhani', 'Barlow', system-ui, -apple-system, 'Segoe UI', sans-serif";

  // ---- palette ----------------------------------------------------------------
  const C = {
    shellL: '#f1ece0', shell: '#d8d2c4', shellD: '#b5af9f', shellDD: '#8d877a', shellK: '#6c675c',
    dust1: '#c5bdaa', dust2: '#a9a18e',
    haz: '#ff8a1f', hazL: '#ffad5c', hazD: '#cf6418', hazK: '#2b2a30',
    st0: '#121418', st1: '#1f2228', st2: '#30353d', st3: '#4b525c', st4: '#7c8490', chrome: '#c3c9d1',
    trk: '#191b20', grouser: '#3a3f47',
    glass: '#0f2a33', glassL: '#1d4855',
    core: '#ff7a1a', coreH: '#ffb347', coreW: '#ffe6bd',
    warn: '#ff3b30',
    rock1: '#9b968b', rock2: '#bfbaae', rock3: '#706b62', rock4: '#55514a',
    lamp: '#fff0c0', beacon: '#ff4a3d',
    soot: '#1a1714', wire1: '#d14b2a', wire2: '#2f8fd6', wire3: '#e8c547',
  };
  // visor + throat heat per phase: calm cyan, alert amber, furious red; MEGA violet
  const VISOR = { 1: [99, 240, 255], 2: [255, 196, 64], 3: [255, 84, 64], 4: [196, 132, 255] };
  const MEGA_COL = '#c9a6ff';

  // ---- helpers ------------------------------------------------------------------
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const c01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, k) => a + (b - a) * k;
  const ease = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eOut = (k) => 1 - Math.pow(1 - c01(k), 3);
  const eIn = (k) => Math.pow(c01(k), 3);
  const eInOut = (k) => { k = c01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const eBackS = (k, s) => { k = c01(k); return 1 + (s + 1) * Math.pow(k - 1, 3) + s * Math.pow(k - 1, 2); };
  const frac = (v) => v - Math.floor(v);
  const hash = (a, b, c) => frac(Math.sin(a * 127.1 + b * 311.7 + (c || 0) * 74.7) * 43758.5453);
  const kIn = (tau, a, b) => c01((tau - a) / (b - a));
  const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin(Math.PI * (t - a) / (b - a)));
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a < 0 ? 0 : a > 1 ? 1 : +a.toFixed(3)})`;
  const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);

  function poly(ctx, col, p) {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
    if (col) { ctx.fillStyle = col; ctx.fill(); }
  }
  function box(ctx, col, x, y, w, h) { ctx.fillStyle = col; ctx.fillRect(x, y, w, h); }
  // Faceted ellipse: chunky n-gon, so even the round parts keep the game's polygon look.
  function ngon(ctx, col, cx, cy, rx, ry, n, rot) {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const a = (rot || 0) + (i / n) * TAU, x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
    if (col) { ctx.fillStyle = col; ctx.fill(); }
  }
  function taper(ctx, col, ax, ay, bx, by, wa, wb) {
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    poly(ctx, col, [ax + nx * wa, ay + ny * wa, bx + nx * wb, by + ny * wb, bx - nx * wb, by - ny * wb, ax - nx * wa, ay - ny * wa]);
  }
  function taperPts(ax, ay, bx, by, wa, wb) {
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    return [ax + nx * wa, ay + ny * wa, bx + nx * wb, by + ny * wb, bx - nx * wb, by - ny * wb, ax - nx * wa, ay - ny * wa];
  }
  function line(ctx, col, lw, pts) {
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.stroke();
  }
  // WARLORD-7's digital camo idiom, in moon dust: a stable cell grid, a hash per cell.
  function grime(ctx, x, y, w, h, seed, cols, rows, dens, c1, c2) {
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const v = hash(seed, cx, cy);
      if (v < dens * 0.55) ctx.fillStyle = c1; else if (v < dens) ctx.fillStyle = c2; else continue;
      ctx.fillRect(x + (cx / cols) * w, y + (cy / rows) * h, (w / cols) * 0.86, (h / rows) * 0.8);
    }
  }
  // Hazard stripes inside a clip polygon: diagonal dark bars on the current fill.
  function hazard(ctx, clip, x0, x1, y0, y1, step, bar, col, slant) {
    ctx.save(); poly(ctx, null, clip); ctx.clip();
    ctx.fillStyle = col;
    const sl = slant == null ? (y1 - y0) : slant;
    for (let x = x0 - sl - step; x < x1 + step; x += step) {
      ctx.beginPath(); ctx.moveTo(x, y1); ctx.lineTo(x + sl, y0); ctx.lineTo(x + sl + bar, y0); ctx.lineTo(x + bar, y1); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  // Glow: a radial gradient inside a rect (the game's "glare, not a circle" trick).
  function glow(ctx, cx, cy, r, c, a) {
    if (QFX) return;
    if (a <= 0.003 || r <= 0.5 || !isFinite(cx) || !isFinite(cy)) return;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, rgba(c, a)); g.addColorStop(0.45, rgba(c, a * 0.45)); g.addColorStop(1, rgba(c, 0));
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }
  function star4(ctx, col, cx, cy, L, wd) {
    poly(ctx, col, [cx, cy - L, cx + wd, cy - wd, cx + L, cy, cx + wd, cy + wd, cx, cy + L, cx - wd, cy + wd, cx - L, cy, cx - wd, cy - wd]);
  }
  // Lumpy puff (mzPuff idiom): never a clean disc.
  function puff(ctx, cx, cy, rad, seed, col, a) {
    if (a <= 0.01 || rad <= 0.4) return;
    const N = 8, rAt = (th) => rad * (0.80 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const th = (k / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (!k) { ctx.moveTo(x, y); continue; }
      const tm = ((k - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(col, a); ctx.fill();
  }
  // Two-bone IK, elbow on the up-and-forward side.
  function ik(sx, sy, tx, ty, L1, L2, kneeUp) {
    let dx = tx - sx, dy = ty - sy, d = Math.hypot(dx, dy) || 0.001;
    const dmax = L1 + L2 - 0.5, dmin = Math.abs(L1 - L2) + 2;
    if (d > dmax) { dx *= dmax / d; dy *= dmax / d; d = dmax; }
    if (d < dmin) { dx *= dmin / d; dy *= dmin / d; d = dmin; }
    const a = Math.atan2(dy, dx), b = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const e1x = sx + Math.cos(a - b) * L1, e1y = sy + Math.sin(a - b) * L1;
    const e2x = sx + Math.cos(a + b) * L1, e2y = sy + Math.sin(a + b) * L1;
    const up = kneeUp ? e1y <= e2y : (-e1y + 0.35 * e1x) >= (-e2y + 0.35 * e2x);
    return { ex: up ? e1x : e2x, ey: up ? e1y : e2y, wx: sx + dx, wy: sy + dy };
  }

  // =====================================================================================
  // 3D CORE
  // Body frame (design units, 100 = body height): x forward, y DOWN (ground at y 0, up is
  // negative), z lateral (+z is the flank toward the viewer when the boss faces right).
  // Camera frame: X right, Y down (the screen), D toward the viewer.
  // =====================================================================================
  const TH0 = 0.56;            // resting 3/4 yaw: the front turned 32 degrees toward the viewer
  const ELEV = 0.17;           // the camera looks down ~10 degrees: roofs and ground ellipses show
  const FOC = 1100;            // focal distance in design units (strength of the perspective)
  const CE = Math.cos(ELEV), SE = Math.sin(ELEV);
  const nrm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const LK = nrm3([-0.18, -0.7, 0.69]);              // key light (camera frame): upper left, toward us
  const LR = nrm3([0.75, -0.35, -0.55]);             // rim light: upper right, from behind (cool)
  const LH = nrm3([LK[0], LK[1], LK[2] + 1]);        // half vector key / viewer: panel glints
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mul3(A, B) {
    return [
      A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  }
  const ap3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  // rotations (y is DOWN): rx turns +y toward +z (bank), ry turns +x toward +z (yaw: with the
  // boss facing right, + turns its front toward the viewer), rz turns +x toward +y (pitch: nose down)
  const rx3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const ry3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  const rz3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  const ELM = [1, 0, 0, 0, CE, SE, 0, -SE, CE];
  // An orientation from three tumble angles (applied z, then y, then x).
  const eul3 = (ax, ay, az) => mul3(rx3(ax), mul3(ry3(ay), rz3(az)));
  // pose composition: a pose {R, T} maps local -> parent (p' = R p + T)
  const pose = (R, T) => ({ R: R || I3, T: T || [0, 0, 0] });
  function poseMul(P, R, T) {
    const t = T ? ap3(P.R, T[0], T[1], T[2]) : [0, 0, 0];
    return { R: R ? mul3(P.R, R) : P.R, T: [t[0] + P.T[0], t[1] + P.T[1], t[2] + P.T[2]] };
  }
  // a pose that turns a part about its own pivot c (in parent coords) and then moves it by off
  function poseAbout(R, c, off) {
    const rc = ap3(R, c[0], c[1], c[2]);
    return { R, T: [c[0] - rc[0] + (off ? off[0] : 0), c[1] - rc[1] + (off ? off[1] : 0), c[2] - rc[2] + (off ? off[2] : 0)] };
  }

  // The body -> camera view. (cx, cy): screen point of the body origin (ground under the
  // centre); k: px per design unit. The pivot for pitch and bank is the body centre (0,-50,0).
  function mkView(cx, cy, k, yaw, pitch, bank, sq, off) {
    const R = mul3(ELM, mul3(ry3(yaw), mul3(rz3(pitch || 0), rx3(bank || 0))));
    const s = sq == null ? 1 : sq;
    const M = [R[0], R[1] * s, R[2], R[3], R[4] * s, R[5], R[6], R[7] * s, R[8]];
    const rp = ap3(R, 0, -50, 0), o = off || [0, 0, 0];
    return { R, M, N: R, c0: [-rp[0] + o[0], -50 * CE - rp[1] + o[1], 50 * SE - rp[2] + o[2]], cx, cy, k, foc: FOC, yaw, near: Math.cos(yaw) >= 0 ? 1 : -1 };
  }
  // A part's frame: P maps the part's local coords to the body. The frame maps local coords
  // to the camera with ONE perspective scale for the whole part, taken at its reference point
  // lc, so every face of the part is an exact affine image of its art (no seams between faces).
  function frm(V, P, lc) {
    const A = P ? mul3(V.M, P.R) : V.M, N = P ? mul3(V.N, P.R) : V.N;
    const t = P ? ap3(V.M, P.T[0], P.T[1], P.T[2]) : null;
    const a0 = t ? [t[0] + V.c0[0], t[1] + V.c0[1], t[2] + V.c0[2]] : V.c0;
    const D = lc ? A[6] * lc[0] + A[7] * lc[1] + A[8] * lc[2] + a0[2] : a0[2];
    const p = V.foc / Math.max(V.foc * 0.22, V.foc - D);
    return { A, N, a0, kp: V.k * p, p, cx: V.cx, cy: V.cy, D, V };
  }
  // (ruling C10-N13 1.8) the bone pass under way (qaBones, below), or null; and whether a qa draw is under
  // way, which draws no glow, smoke, flame, sparks, thrusters, seam lines or plumes (ruling C10-N4)
  let QB = null, QFX = false;
  const PX = (F, x, y, z) => {
    if (QB !== null && QB.cur !== null) qbPt(F, x, y, z);
    return F.cx + (F.A[0] * x + F.A[1] * y + F.A[2] * z + F.a0[0]) * F.kp;
  };
  const PY = (F, x, y, z) => F.cy + (F.A[3] * x + F.A[4] * y + F.A[5] * z + F.a0[1]) * F.kp;
  const PD = (F, x, y, z) => F.A[6] * x + F.A[7] * y + F.A[8] * z + F.a0[2];
  const facing = (F, nx, ny, nz) => F.N[6] * nx + F.N[7] * ny + F.N[8] * nz;
  // ctx onto a local plane: o + a*u + b*v (local coords) -> art drawn in (a, b)
  function plane(ctx, F, ox, oy, oz, ux, uy, uz, vx, vy, vz) {
    const A = F.A, k = F.kp;
    ctx.transform((A[0] * ux + A[1] * uy + A[2] * uz) * k, (A[3] * ux + A[4] * uy + A[5] * uz) * k,
      (A[0] * vx + A[1] * vy + A[2] * vz) * k, (A[3] * vx + A[4] * vy + A[5] * vz) * k,
      PX(F, ox, oy, oz), PY(F, ox, oy, oz));
  }
  const onCap = (ctx, F, z) => plane(ctx, F, 0, 0, z, 1, 0, 0, 0, 1, 0);

  // lighting of a local normal: v brightness 0.36..1, r rim 0..1, g glint 0..1, x camera X
  const LT = { v: 1, r: 0, g: 0, x: 0, d: 0 };
  function lit(F, nx, ny, nz) {
    const N = F.N;
    const X = N[0] * nx + N[1] * ny + N[2] * nz, Y = N[3] * nx + N[4] * ny + N[5] * nz, D = N[6] * nx + N[7] * ny + N[8] * nz;
    const l = X * LK[0] + Y * LK[1] + D * LK[2];
    LT.v = 0.36 + 0.64 * Math.max(0, l);
    LT.r = Math.max(0, X * LR[0] + Y * LR[1] + D * LR[2]);
    LT.g = Math.max(0, X * LH[0] + Y * LH[1] + D * LH[2]);
    LT.x = X; LT.d = D;
    return LT;
  }
  // materials: a brightness ramp of colours; shade() caches the strings
  function mat(stops, rimK) {
    return { s: stops.map(([v, h]) => [v, hexRgb(h)]), rimK: rimK == null ? 0.5 : rimK, cache: new Map() };
  }
  function shade(m, v, rim, ao) {
    const vv = clamp(v * (ao == null ? 1 : ao), 0, 1.1), rr = clamp(rim || 0, 0, 1);
    const q = Math.round(vv * 60) * 32 + Math.round(rr * 24);
    let c = m.cache.get(q);
    if (c) return c;
    const vq = Math.round(vv * 60) / 60, s = m.s;
    let rgb = s[s.length - 1][1];
    if (vq <= s[0][0]) rgb = s[0][1];
    else for (let i = 0; i < s.length - 1; i++) if (vq <= s[i + 1][0]) { const k = (vq - s[i][0]) / (s[i + 1][0] - s[i][0]); rgb = [0, 1, 2].map((j) => s[i][1][j] + (s[i + 1][1][j] - s[i][1][j]) * k); break; }
    const rk = (Math.round(rr * 24) / 24) * m.rimK;
    c = `rgb(${Math.round(clamp(rgb[0] + rk * 55, 0, 255))},${Math.round(clamp(rgb[1] + rk * 75, 0, 255))},${Math.round(clamp(rgb[2] + rk * 105, 0, 255))})`;
    m.cache.set(q, c);
    return c;
  }
  const M_SHELL = mat([[0.3, '#5e5a50'], [0.48, '#8d877a'], [0.6, '#b5af9f'], [0.74, '#d8d2c4'], [0.9, '#f1ece0'], [1.05, '#fffbf2']]);
  const M_STEEL = mat([[0.3, '#0d0f12'], [0.5, '#1f2228'], [0.66, '#30353d'], [0.82, '#4b525c'], [1.0, '#6d747f']], 0.7);
  const M_DARK = mat([[0.3, '#08090b'], [0.6, '#15171b'], [0.85, '#22252b'], [1.0, '#30343b']], 0.6);
  const M_HAZ = mat([[0.3, '#9a4710'], [0.5, '#c65d14'], [0.66, '#e8731b'], [0.8, '#ff8a1f'], [1.0, '#ffb066']], 0.4);
  const M_CHROME = mat([[0.3, '#4b525c'], [0.55, '#7c8490'], [0.75, '#aab1bb'], [0.9, '#c9cfd6'], [1.05, '#eef1f4']], 0.6);
  const M_TRACK = mat([[0.3, '#0b0c0f'], [0.6, '#16181c'], [0.85, '#24272d'], [1.0, '#34383f']], 0.5);
  const M_GLASS = mat([[0.3, '#07161b'], [0.6, '#0f2a33'], [0.85, '#1d4855'], [1.0, '#2c6676']], 0.8);
  const M_ROCK = mat([[0.3, '#3d3a35'], [0.5, '#55514a'], [0.65, '#706b62'], [0.8, '#9b968b'], [1.0, '#c9c4b8']], 0.4);
  const M_INNER = mat([[0.3, '#060607'], [1.0, '#1b1a1d']], 0.2);
  const M_BLADE = mat([[0.3, '#2a2c30'], [0.5, '#474b52'], [0.7, '#6c727b'], [0.86, '#9aa1aa'], [1.02, '#d7dce2']], 0.6);

  // ---- the extruded solid --------------------------------------------------------------------
  // prof: local (x, y) pairs, pushed from z0 to z1. Draws the side walls that face the viewer
  // (flat-shaded with the material, back to front), then the cap that faces the viewer with its
  // art painted ON the cap plane, so the art foreshortens and the far cap's art shows mirrored
  // after a turn. o = { mat, wmat: {edge: mat}, cap: fn(ctx, side, pass) (pass 0 = paint, then a
  // lighting film, then pass 1 = emissive), capMat, ao (darkening 0..1), ref (the brightness the
  // cap art is painted for), wart: {edge: fn(ctx, len, z0, z1)}, gloss, noCap, noFilm }
  const SB0 = new Float64Array(160), SB1 = new Float64Array(160), SBD = new Float64Array(80), SBN = new Float64Array(160);
  const WL = [];
  function profPath(ctx, p) {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
  }
  function prism(ctx, F, prof, z0, z1, o) {
    const n = prof.length >> 1, A = F.A, a0 = F.a0, k = F.kp, N = F.N;
    const ao = o.ao == null ? 1 : o.ao;
    let a2 = 0;
    for (let i = 0; i < n; i++) { const j = i + 1 < n ? i + 1 : 0; a2 += prof[2 * i] * prof[2 * j + 1] - prof[2 * j] * prof[2 * i + 1]; }
    const sg = a2 > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const x = prof[2 * i], y = prof[2 * i + 1];
      if (QB !== null && QB.cur !== null) { qbPt(F, x, y, z0); qbPt(F, x, y, z1); }
      const bx = A[0] * x + A[1] * y + a0[0], by = A[3] * x + A[4] * y + a0[1];
      SB0[2 * i] = F.cx + (bx + A[2] * z0) * k; SB0[2 * i + 1] = F.cy + (by + A[5] * z0) * k;
      SB1[2 * i] = F.cx + (bx + A[2] * z1) * k; SB1[2 * i + 1] = F.cy + (by + A[5] * z1) * k;
      SBD[i] = A[6] * x + A[7] * y + a0[2] + A[8] * (z0 + z1) * 0.5;
    }
    WL.length = 0;
    for (let i = 0; i < n; i++) {
      const j = i + 1 < n ? i + 1 : 0;
      const ex = prof[2 * j] - prof[2 * i], ey = prof[2 * j + 1] - prof[2 * i + 1], L = Math.hypot(ex, ey) || 1;
      const nx = sg * ey / L, ny = -sg * ex / L;
      SBN[2 * i] = nx; SBN[2 * i + 1] = ny;
      if (L > 0.01 && N[6] * nx + N[7] * ny > 0.003) WL.push(i);
    }
    if (WL.length > 1) WL.sort((a, b) => (SBD[a] + SBD[a + 1 < n ? a + 1 : 0]) - (SBD[b] + SBD[b + 1 < n ? b + 1 : 0]));
    ctx.lineJoin = 'round'; ctx.lineWidth = 0.9;
    for (let w = 0; w < WL.length; w++) {
      const i = WL[w], j = i + 1 < n ? i + 1 : 0;
      const L = lit(F, SBN[2 * i], SBN[2 * i + 1], 0);
      const m = (o.wmat && o.wmat[i]) || o.mat;
      const col = shade(m, L.v, L.r, ao);
      ctx.beginPath(); ctx.moveTo(SB0[2 * i], SB0[2 * i + 1]); ctx.lineTo(SB0[2 * j], SB0[2 * j + 1]);
      ctx.lineTo(SB1[2 * j], SB1[2 * j + 1]); ctx.lineTo(SB1[2 * i], SB1[2 * i + 1]); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = col; ctx.stroke();
      if (o.wart && o.wart[i]) {
        const ex = prof[2 * j] - prof[2 * i], ey = prof[2 * j + 1] - prof[2 * i + 1], len = Math.hypot(ex, ey) || 1;
        const v = L.v * ao;
        ctx.save(); plane(ctx, F, prof[2 * i], prof[2 * i + 1], 0, ex / len, ey / len, 0, 0, 0, 1);
        o.wart[i](ctx, len, z0, z1, v);
        ctx.restore();
      }
    }
    const cz = N[8];
    if (o.noCap || Math.abs(cz) < 0.004) return;
    const side = cz > 0 ? 1 : -1, z = side > 0 ? z1 : z0;
    const L = lit(F, 0, 0, side), v = L.v * ao, r = L.r, g = L.g, gx = L.x;
    ctx.save(); onCap(ctx, F, z);
    if (o.cap) {
      o.cap(ctx, side, 0);
      if (!o.noFilm) capFilm(ctx, prof, v, r, g, gx, o);
      o.cap(ctx, side, 1);
    } else {
      profPath(ctx, prof);
      const col = shade(o.capMat || o.mat, v, r, 1);
      ctx.fillStyle = col; ctx.fill();
      ctx.lineWidth = 0.9 / Math.max(0.05, F.kp); ctx.strokeStyle = col; ctx.stroke();
    }
    ctx.restore();
  }
  // Cap art is painted for brightness o.ref (0.74 = a flank in the key light); the film darkens
  // or lifts it to the real light, adds the cool rim and slides a soft glint across glossy panels.
  function capFilm(ctx, prof, v, r, g, gx, o) {
    const d = (o.ref || 0.74) - v;
    profPath(ctx, prof);
    if (d > 0.01) { ctx.fillStyle = `rgba(14,13,20,${Math.min(0.58, d * 1.3).toFixed(3)})`; ctx.fill(); }
    else if (d < -0.01) { ctx.fillStyle = `rgba(255,248,232,${Math.min(0.32, -d * 0.95).toFixed(3)})`; ctx.fill(); }
    if (r > 0.04) { ctx.fillStyle = `rgba(140,180,255,${Math.min(0.2, r * 0.2).toFixed(3)})`; ctx.fill(); }
    if (o.gloss && g > 0.55) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (let i = 0; i < prof.length; i += 2) { x0 = Math.min(x0, prof[i]); x1 = Math.max(x1, prof[i]); y0 = Math.min(y0, prof[i + 1]); y1 = Math.max(y1, prof[i + 1]); }
      const a = Math.pow((g - 0.55) / 0.45, 2) * 0.22 * o.gloss;
      if (a > 0.004) {
        // the glint slides across the panel as the panel turns (its normal's screen X)
        const cxg = lerp(x0, x1, c01(0.5 - gx * 1.6)), wd = (x1 - x0) * 0.16, hh = y1 - y0;
        ctx.save(); profPath(ctx, prof); ctx.clip();
        const gr = ctx.createLinearGradient(cxg - wd, 0, cxg + wd, 0);
        gr.addColorStop(0, 'rgba(255,252,240,0)'); gr.addColorStop(0.5, `rgba(255,252,240,${a.toFixed(3)})`); gr.addColorStop(1, 'rgba(255,252,240,0)');
        ctx.fillStyle = gr;
        poly(ctx, null, [cxg - wd - hh * 0.25, y1, cxg + wd - hh * 0.25, y1, cxg + wd + hh * 0.25, y0, cxg - wd + hh * 0.25, y0]);
        ctx.fill();
        ctx.restore();
      }
    }
  }
  // n-gon profiles (cached): a faceted cylinder is a prism with one of these
  const NGC = new Map();
  function ngonProf(n, r, rot) {
    const key = n + '|' + r + '|' + (rot || 0);
    let p = NGC.get(key);
    if (!p) {
      p = [];
      for (let i = 0; i < n; i++) { const a = (rot || 0) + (i / n) * TAU; p.push(Math.cos(a) * r, Math.sin(a) * r); }
      NGC.set(key, p);
    }
    return p;
  }
  // frames whose local z runs along a body axis (for cylinders): ALONG_X: local z = body +x,
  // local x = body -z, local y = body y. ALONG_Z: identity. UP: local z = body up (-y).
  const ALONG_X = [0, 0, 1, 0, 1, 0, -1, 0, 0];
  const UPF = [1, 0, 0, 0, 0, -1, 0, 1, 0];

  // ---- low-poly rock: a jittered icosahedron, flat-shaded, back faces culled -------------------
  const ICO_V = (() => {
    const p = (1 + Math.sqrt(5)) / 2, v = [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]];
    return v.map(nrm3);
  })();
  const ICO_F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  const ROCKS = new Map();
  function rockMesh(seed) {
    const key = Math.round(seed * 1000);
    let m = ROCKS.get(key);
    if (!m) { m = ICO_V.map((v, i) => { const r = 0.74 + 0.42 * hash(seed, i, 3); return [v[0] * r, v[1] * r * 0.86, v[2] * r]; }); ROCKS.set(key, m); }
    return m;
  }
  const RV = new Float64Array(36), RD = new Float64Array(12);
  // draw a rock of radius R (design units) centred at local c of frame F, turned by Rr
  function drawRock(ctx, F, c, R, Rr, seed, mt, glowK) {
    const m = rockMesh(seed), A = F.A, k = F.kp;
    for (let i = 0; i < 12; i++) {
      const v = Rr ? ap3(Rr, m[i][0], m[i][1], m[i][2]) : m[i];
      const x = c[0] + v[0] * R, y = c[1] + v[1] * R, z = c[2] + v[2] * R;
      if (QB !== null && QB.cur !== null) qbPt(F, x, y, z);
      RV[3 * i] = F.cx + (A[0] * x + A[1] * y + A[2] * z + F.a0[0]) * k;
      RV[3 * i + 1] = F.cy + (A[3] * x + A[4] * y + A[5] * z + F.a0[1]) * k;
      RD[i] = A[6] * x + A[7] * y + A[8] * z;
    }
    ctx.lineJoin = 'round'; ctx.lineWidth = 0.7;
    for (const f of ICO_F) {
      const [a, b, d] = f;
      // face normal in the camera frame, from the mesh normal turned by Rr and the frame
      const nm = nrm3([m[a][0] + m[b][0] + m[d][0], m[a][1] + m[b][1] + m[d][1], m[a][2] + m[b][2] + m[d][2]]);
      const nn = Rr ? ap3(Rr, nm[0], nm[1], nm[2]) : nm;
      const L = lit(F, nn[0], nn[1], nn[2]);
      if (L.d <= 0.02) continue;                           // back face
      const col = shade(mt || M_ROCK, L.v, L.r, 1);
      ctx.beginPath(); ctx.moveTo(RV[3 * a], RV[3 * a + 1]); ctx.lineTo(RV[3 * b], RV[3 * b + 1]); ctx.lineTo(RV[3 * d], RV[3 * d + 1]); ctx.closePath();
      ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = col; ctx.stroke();
    }
    if (glowK > 0) {          // hot seams of a spit rock
      const ci = [0, 5, 9, 3];
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      ctx.strokeStyle = `rgba(255,160,60,${(0.55 + 0.4 * glowK).toFixed(3)})`; ctx.lineWidth = Math.max(1, R * k * 0.14);
      ctx.beginPath(); ctx.moveTo(RV[3 * ci[0]] * 0.5 + RV[3 * ci[1]] * 0.5, RV[3 * ci[0] + 1] * 0.5 + RV[3 * ci[1] + 1] * 0.5);
      const mx = (RV[0] + RV[3 * 5] + RV[3 * 9] + RV[3 * 3]) / 4, my = (RV[1] + RV[3 * 5 + 1] + RV[3 * 9 + 1] + RV[3 * 3 + 1]) / 4;
      ctx.lineTo(mx, my); ctx.lineTo(RV[3 * ci[2]] * 0.5 + RV[3 * ci[3]] * 0.5, RV[3 * ci[2] + 1] * 0.5 + RV[3 * ci[3] + 1] * 0.5);
      ctx.stroke(); ctx.restore();
    }
  }

  // ---- ground-plane ellipse (contact shadows, shockwave rings): a circle on y = gy turned
  // and foreshortened by the view, so it rotates and stretches with the boss -------------------
  function groundEllipse(ctx, F, cx, gy, cz, rx, rz, fn) {
    ctx.save();
    plane(ctx, F, cx, gy, cz, rx, 0, 0, 0, 0, rz);
    fn(ctx);
    ctx.restore();
  }
  function softShadow(ctx, F, cx, gy, cz, rx, rz, a) {
    if (a <= 0.004) return;
    groundEllipse(ctx, F, cx, gy, cz, rx, rz, (g) => {
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      gr.addColorStop(0, `rgba(4,5,8,${a.toFixed(3)})`); gr.addColorStop(0.62, `rgba(4,5,8,${(a * 0.8).toFixed(3)})`); gr.addColorStop(1, 'rgba(4,5,8,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill();
    });
  }

  // ---- small flames and thin smoke (billboards at projected 3D anchor points) ----------------
  // Thin smoke: a few soft lumpy puffs that rise straight up and fade fast, so it never hides
  // the play area. s = scale in px.
  function smokeTrail(ctx, x, y, t, seed, s, dark, red, n) {
    if (QFX) return;
    // a thin column: puffs start small at the damaged spot and widen as they climb about two
    // tank heights, drifting a little and fading out well above the boss
    const N = n || 7, spd = red ? 0.16 : 0.26;
    for (let i = 0; i < N; i++) {
      const a = frac(t * spd + i / N + seed * 0.37);
      const px = x + Math.sin(i * 2.7 + seed) * s * 0.2 + Math.sin(a * 2.4 + seed) * s * 0.9 * a - a * s * 2.2;
      const py = y - a * s * 13;
      // sooty near the damaged spot, greying as it climbs and thins out
      const g = Math.round(lerp(dark ? 44 : 66, dark ? 112 : 170, Math.min(1, a * 1.6)));
      const al = (a < 0.08 ? a / 0.08 : 1) * Math.pow(1 - a, 1.3) * (dark ? 0.58 : 0.52);
      const r = s * (0.28 + a * 1.5);
      puff(ctx, px, py, r, i * 3.1 + seed, [g, g - 2, g + 2], al);
      // the side toward the key light (upper left) is lighter, so every puff has volume
      puff(ctx, px - r * 0.24, py - r * 0.26, r * 0.6, i * 3.1 + seed + 1.3, [g + 42, g + 40, g + 44], al * 0.5);
    }
  }
  // A small flame: three teardrop tongues, flickering in size (not in brightness).
  function flame(ctx, x, y, s, t, seed, red, k) {
    if (QFX) return;
    const kk = k == null ? 1 : k;
    if (kk <= 0.02 || s <= 0.5) return;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, x, y - s * 0.5, s * 2.2, [255, 120, 40], 0.28 * kk);
    ctx.restore();
    const tongue = (dx, hgt, wd, col, ph) => {
      const f = red ? 1 : 0.82 + 0.18 * Math.sin(t * 13 + ph + seed) * Math.sin(t * 7.7 + ph * 2);
      const hh = hgt * f * kk, sway = red ? 0 : Math.sin(t * 6 + ph + seed) * wd * 0.35;
      ctx.beginPath();
      ctx.moveTo(x + dx - wd, y);
      ctx.quadraticCurveTo(x + dx - wd * 1.05, y - hh * 0.55, x + dx + sway, y - hh);
      ctx.quadraticCurveTo(x + dx + wd * 1.05, y - hh * 0.55, x + dx + wd, y);
      ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    };
    tongue(-s * 0.35, s * 1.4, s * 0.42, 'rgba(230,80,30,0.9)', 0);
    tongue(s * 0.3, s * 1.2, s * 0.38, 'rgba(240,96,34,0.9)', 1.7);
    tongue(0, s * 1.9, s * 0.5, 'rgba(255,140,44,0.92)', 3.1);
    tongue(0, s * 1.05, s * 0.28, 'rgba(255,214,120,0.95)', 4.4);
  }
  function sparkBurst(ctx, x, y, a, seed, n, spd, life, dirA, spread, g, lw) {
    if (QFX || !(a >= 0) || a >= life) return;
    ctx.save(); ctx.lineCap = 'butt';   // drawn over, not screened: overlapping sparks never sum to pure white
    for (let i = 0; i < n; i++) {
      const li = life * (0.55 + 0.45 * hash(seed, i, 1)); if (a >= li) continue;
      const ang = dirA + (hash(seed, i, 2) - 0.5) * spread, v = spd * (0.4 + 0.6 * hash(seed, i, 3));
      const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v + g * a;
      const px = x + Math.cos(ang) * v * a, py = y + Math.sin(ang) * v * a + 0.5 * g * a * a;
      const sp = Math.hypot(vx, vy) || 1, L = Math.min(lw * 6, sp * 0.028), kk = 1 - a / li;
      ctx.strokeStyle = `rgba(255,${Math.round(150 + 90 * hash(seed, i, 5))},${Math.round(60 + 80 * kk)},${kk.toFixed(3)})`;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - (vx / sp) * L, py - (vy / sp) * L); ctx.stroke();
    }
    ctx.restore();
  }

  // =====================================================================================
  // CRATERMAW'S PARTS (design units: 100 = body height, ground y 0, x forward, z lateral)
  // =====================================================================================
  const P_HULL = [-60, -39, -64, -64, -50, -80, -22, -86, 12, -88, 30, -86, 40, -74, 40, -39];
  const HULL_Z = 30;
  const P_SKIRT = [-74, -21, -68, -39, 52, -39, 62, -28, 61, -21];
  const SKIRT_Z = 42;
  const TRK_X0 = -66, TRK_X1 = 54;
  const P_TRACK = [TRK_X0 - 7, -11, TRK_X0 - 1, -23, TRK_X1 + 1, -23, TRK_X1 + 8, -11, TRK_X1 + 1, 1.5, TRK_X0 - 1, 1.5];
  const TRK_Z0 = 24, TRK_Z1 = 40;
  const P_CAB = [-26, -86, -22, -101, 8, -101, 18, -86];
  const CAB_Z = 17;
  const P_LAMPBAR = [-14, -105, 6, -105, 8.5, -101, -14, -101];
  const P_LAMP = [-1, -111, 6.6, -111, 8.4, -105, -1, -105];
  const LAMP_Z = [-9.5, 0, 9.5];
  const P_BROW = [24, -86, 40, -90, 60, -87, 64, -81, 44, -80, 30, -77];
  const BROW_Z = 22;
  const P_HOPPER = [-58, -78, -61, -96, -27, -96, -30, -82];
  const HOP_Z = 19;
  const MAW = { x: 41, y: -58, r: 26, hl: 9, throat: 17.5 };
  const JETS = [-46, 22];
  const P_JETS = JETS.map((px) => [px - 8, -45, px + 8, -45, px + 9, -28, px - 9, -28]);
  const JET_Z0 = 42, JET_Z1 = 47.5;
  const SHOULDER = [27, -74], ARM_Z = 36, ARM_L1 = 54, ARM_L2 = 82;
  const VENT = { x: 13, y: -60 };
  const P_BUCKET = [-4, -8, 9, -12.5, 21, -10, 27, 0, 23, 12, 7, 14, -3, 8];

  // ---- arm poses (bucket target in design units, curl in radians) -------------
  const POSE = {
    rest:   [94, -24, 0.35],
    move:   [92, -40, 0.0],
    raise:  [62, -138, -0.9],
    strike: [108, -2, 0.8],
    scoop:  [108, -6, 1.1],
    feed:   [88, -66, -1.9],
    tuck:   [60, -132, -0.6],
    roar:   [86, -134, -0.2],
    spread: [74, -118, -0.4],
  };
  const mixPose = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  function actPose(s) {
    const act = s.act || 'idle';
    if (typeof s.slam === 'number' && s.slam > 0) return mixPose(POSE.raise, POSE.strike, eIn(s.slam));
    if (act === 'attack') {
      const a = c01(typeof s.atk === 'number' ? s.atk : frac((s.t || 0) / 1.6));
      if (a < 0.3) return mixPose(POSE.rest, POSE.scoop, ease(a / 0.3));
      if (a < 0.6) return mixPose(POSE.scoop, POSE.feed, ease((a - 0.3) / 0.3));
      if (a < 0.74) return POSE.feed.slice();
      return mixPose(POSE.feed, POSE.rest, ease((a - 0.74) / 0.26));
    }
    if (act === 'fly') return POSE.raise.slice();
    if (act === 'special') return POSE.tuck.slice();
    if (act === 'move') return POSE.move.slice();
    return POSE.rest.slice();
  }

  // ---- damage stage (REVISION 1): 0 clean 100-66, 1 dented 66-33, 2 wrecked 33-10, 3 critical <10
  const stageOf = (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3);
  // critical flicker: a smooth dim-and-recover wave, at most 2.2 cycles a second, never off
  function flickerOf(st) {
    if (st.stage < 3) return 1;
    if (st.red) return 0.62;
    const t = st.t;
    return 0.38 + 0.62 * c01(0.5 + 0.9 * Math.sin(TAU * 2.2 * t) * Math.sin(TAU * 0.53 * t + 1));
  }
  // "sometimes": a small fire burns for a few seconds, then dies down, on a fixed rhythm
  function fireDuty(t, seed, on) {
    const P = 3.4, k = frac(t / P + seed * 0.37), i = Math.floor(t / P + seed * 0.37);
    if (hash(i, seed, 5) > on) return 0;
    return c01(k / 0.12) * c01((0.85 - k) / 0.15);
  }

  // ---- cap and wall art --------------------------------------------------------------------
  function hullArt(st) {
    return (ctx, side, pass) => {
      if (pass === 0) {
        poly(ctx, C.shell, P_HULL);
        poly(ctx, C.shellL, [-64, -64, -50, -80, -22, -86, 12, -88, 30, -86, 28, -82.6, 11, -84.5, -22, -82.5, -48.5, -77, -60.5, -62.5]);
        poly(ctx, C.shellD, [-60, -39, -64, -64, -60.5, -62.5, -56.5, -39]);
        poly(ctx, C.shellD, [-60, -39, -60, -49, 40, -49, 40, -39]);
        box(ctx, C.shellDD, -60, -41, 100, 2);
        grime(ctx, -54, -76, 50, 28, 17, 7, 4, 0.40, C.dust1, C.dust2);
        grime(ctx, -14, -84, 22, 10, 23, 4, 2, 0.30, C.dust1, C.dust2);
        ctx.fillStyle = 'rgba(52,57,65,0.55)';
        ctx.fillRect(-36, -82, 1.2, 33); ctx.fillRect(-12, -85, 1.2, 36); ctx.fillRect(-60, -60, 46, 1.2);
        ctx.fillStyle = C.st3;
        for (const [x, y] of [[-33, -78], [-33, -64], [-33, -52], [-9, -80], [-9, -52], [-54, -56], [-44, -56], [-24, -56]]) ctx.fillRect(x, y, 1.7, 1.7);
        const rear = [-64, -64, -50, -80, -42, -81.4, -57, -63];
        poly(ctx, C.haz, rear);
        hazard(ctx, rear, -70, -36, -82, -63, 7, 3.2, C.hazK, 6);
        box(ctx, C.st2, -55, -54, 15, 9);
        ctx.fillStyle = C.st0;
        for (let i = 0; i < 4; i++) ctx.fillRect(-53.6 + i * 3.6, -52.5, 2.1, 6);
        // vent bezel (the core itself is emissive, pass 1)
        ctx.save(); ctx.translate(VENT.x, VENT.y);
        poly(ctx, C.st1, [-12.5, -13, 12.5, -13, 13.5, -12, 13.5, 12, 12.5, 13, -12.5, 13, -13.5, 12, -13.5, -12]);
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) poly(ctx, C.haz, [sx * 16.5, sy * 16.5, sx * 8.5, sy * 16.5, sx * 8.5, sy * 13.8, sx * 13.8, sy * 13.8, sx * 13.8, sy * 8.5, sx * 16.5, sy * 8.5]);
        ctx.restore();
        hullDamage(ctx, st, side);
      } else {
        drawVentCore(ctx, st);
        hullDamageEmit(ctx, st, side);
      }
    };
  }
  // light scuffs at every stage; dents, chipped paint and a crack from 66%; a torn plate
  // with glowing internals and soot from 33%; more soot and a surging core under 10%
  function hullDamage(ctx, st, side) {
    const sg = st.stage, sd = side > 0 ? 0 : 1;
    ctx.lineCap = 'round';
    line(ctx, 'rgba(255,255,255,0.38)', 0.7, [-41, -71, -33, -66.5]);
    line(ctx, 'rgba(255,255,255,0.3)', 0.6, [-6, -57, 1, -53.5]);
    line(ctx, 'rgba(255,255,255,0.32)', 0.6, [22, -79, 27, -74.5]);
    line(ctx, 'rgba(80,74,64,0.45)', 0.6, [-48, -46, -40, -44]);
    if (sg >= 1) {
      // dents: a shadowed bowl with a lit lower lip, chipped paint round it
      const dent = (x, y, r, rot) => {
        ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
        ngon(ctx, '#9c9686', 0, 0, r * 1.35, r * 1.05, 9, 0.3);
        ngon(ctx, 'rgba(60,56,50,0.55)', -r * 0.1, -r * 0.15, r, r * 0.75, 9, 0);
        poly(ctx, 'rgba(255,252,240,0.55)', [-r * 0.9, r * 0.25, -r * 0.2, r * 0.72, r * 0.8, r * 0.5, r * 0.4, r * 0.32, -r * 0.3, r * 0.42]);
        ctx.restore();
      };
      dent(sd ? -26 : -35, -69, 4.4, 0.3);
      dent(sd ? 30 : 25, -50, 3.6, -0.5);
      box(ctx, '#8f8a80', -20, -47, 5, 2.4); box(ctx, '#8f8a80', 5, -79, 3, 2);
      line(ctx, C.st1, 1.3, [-41, -75, -38, -69, -41, -64, -37, -58, -39, -53]);
      line(ctx, C.st1, 1.0, [-38, -69, -33, -67]);
      line(ctx, C.st1, 1.1, [-4, -84, -7, -79, -4, -75, -6, -70]);
    }
    if (sg >= 2) {
      // torn plate: a jagged hole with pipes and a piston inside, petals of bent metal round it
      const hole = [-41, -73, -33, -76, -24, -72, -21, -64, -25, -57, -33, -55, -40, -59, -43, -66];
      ngon(ctx, 'rgba(26,22,18,0.55)', -32, -65, 15, 13, 12, 0.2);        // soot halo
      poly(ctx, '#0d0b0a', hole);
      ctx.save(); poly(ctx, null, hole); ctx.clip();
      box(ctx, '#2a2420', -44, -70, 26, 3); box(ctx, '#3a2a20', -44, -63, 26, 2.6);
      box(ctx, C.st3, -36, -76, 4, 22); box(ctx, C.chrome, -35.2, -72, 1.6, 10);
      box(ctx, C.wire1, -44, -60, 26, 1.2); box(ctx, C.wire2, -44, -58.4, 26, 1.1);
      ctx.restore();
      for (const [x, y, a] of [[-41, -73, -2.4], [-24, -72, -0.8], [-21, -64, 0.1], [-33, -55, 1.6], [-43, -66, 3.0]]) {
        ctx.save(); ctx.translate(x, y); ctx.rotate(a);
        poly(ctx, '#e8e2d4', [0, -2.2, 5.5, -0.6, 6.2, 1.4, 0, 2.2]);
        poly(ctx, '#9a9486', [0, 0.6, 6.2, 1.4, 0, 2.2]);
        ctx.restore();
      }
      ngon(ctx, 'rgba(26,22,18,0.45)', 24, -44, 8, 4, 9, 0);
      line(ctx, C.st1, 1.2, [-58, -62, -52, -56, -55, -50, -50, -45]);
      line(ctx, C.st1, 1.2, [-20, -76, -16, -70, -20, -64]);
      line(ctx, C.st1, 1.0, [34, -84, 31, -78, 35, -73]);
    }
    if (sg >= 3) {
      ngon(ctx, 'rgba(20,17,14,0.55)', 4, -82, 10, 4, 10, 0);
      ngon(ctx, 'rgba(20,17,14,0.5)', -52, -72, 7, 9, 9, 0.4);
      line(ctx, C.st1, 1.3, [8, -66, 12, -72, 9, -77, 14, -84]);
    }
  }
  function hullDamageEmit(ctx, st, side) {
    if (st.stage < 2) return;
    const t = st.t;
    const hot = st.red ? 0.7 : 0.6 + 0.3 * Math.sin(t * 3.1 + side);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, -32, -65, 11, [255, 120, 40], 0.5 * hot);
    ctx.restore();
    box(ctx, `rgba(255,${Math.round(150 + 60 * hot)},70,0.9)`, -44, -66.6, 26, 1.1);
    box(ctx, 'rgba(255,190,90,0.8)', -31, -76, 1.1, 21);
  }
  // The weak spot: reactor core behind louvres, always glowing, glinting every 2.4 s; the
  // louvres part when exposed. Under 10% the core surges faster and redder.
  function drawVentCore(ctx, st) {
    const t = st.t, vent = st.vent, red = st.red, crit = st.stage >= 3;
    ctx.save(); ctx.translate(VENT.x, VENT.y);
    const beat = red ? 0.75 : 0.62 + 0.38 * Math.sin(t * (crit ? 11 : st.stage >= 2 ? 8 : 4.2));
    const hc = crit ? [255, 96, 40] : [255, 140, 40];
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, 0, 0, 25 + vent * 14, hc, 0.24 + 0.16 * beat + vent * 0.3);
    ctx.restore();
    box(ctx, C.st0, -10, -10.5, 20, 21);
    const cr = 7.2 + vent * 1.8 + beat * 0.5;
    glow(ctx, 0, 0, 12 + vent * 6, [255, 150, 50], 0.7 + 0.25 * beat);
    ngon(ctx, crit ? '#ff5a1a' : C.core, 0, 0, cr, cr, 8, Math.PI / 8 + t * 0.6);
    ngon(ctx, C.coreH, 0, 0, cr * 0.66, cr * 0.66, 8, Math.PI / 8 - t * 0.9);
    ngon(ctx, C.coreW, 0, 0, cr * 0.3, cr * 0.3, 6, t * 1.4);
    for (let i = 0; i < 4; i++) {
      const y0 = -9.2 + i * 5.3, open = ease(vent);
      const home = i < 2 ? -10.5 + i * 1.3 : 7.9 + (i - 2) * 1.3;
      const y = lerp(y0, home, open), hh = lerp(2.7, 1.1, open);
      if (st.stage >= 2 && i === 1 && vent < 0.5) {            // one louvre bent loose
        poly(ctx, C.st3, [-10, y, 10, y - 2.2, 10, y - 0.2, -10, y + hh]);
        continue;
      }
      box(ctx, C.st3, -10, y, 20, hh);
      box(ctx, C.st4, -10, y, 20, Math.min(0.9, hh * 0.35));
    }
    const g = frac(t / 2.4) / 0.24;
    if (g < 1) {
      ctx.save(); ctx.beginPath(); ctx.rect(-10, -10.5, 20, 21); ctx.clip();
      const gx = lerp(-22, 22, g);
      poly(ctx, `rgba(255,246,220,${(0.55 * Math.sin(Math.PI * g)).toFixed(3)})`, [gx - 4, 12, gx + 2, -12, gx + 6, -12, gx, 12]);
      ctx.restore();
      const sa = Math.sin(Math.PI * g);
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      star4(ctx, `rgba(255,240,205,${(0.9 * sa).toFixed(3)})`, 6.5, -7.5, 8 * sa + 1, 1.4);
      ctx.restore();
    }
    if (vent > 0.4) {
      ctx.save();
      ctx.globalAlpha = c01((vent - 0.4) / 0.4);
      ngon(ctx, null, 0, 0, 20, 20, 20, 0);
      ctx.setLineDash([4, 3.4]); ctx.lineDashOffset = -t * 18;
      ctx.strokeStyle = C.haz; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function skirtArt(st) {
    return (ctx, side, pass) => {
      if (pass === 1) { skirtEmit(ctx, st, side); return; }
      poly(ctx, C.shell, P_SKIRT);
      poly(ctx, C.shellL, [-68, -39, 52, -39, 54, -36.2, -69, -36.2]);
      const band = [-73, -28, 61.5, -28, 61, -21, -74, -21];
      poly(ctx, C.haz, band);
      hazard(ctx, band, -80, 68, -28, -21, 9, 4.2, C.hazK);
      box(ctx, C.shellD, -72, -30, 132, 2);
      grime(ctx, -64, -36, 112, 6, 3, 14, 2, 0.34, C.dust1, C.dust2);
      ctx.fillStyle = C.st3;
      for (let x = -62; x < 52; x += 13) ctx.fillRect(x, -34.6, 1.8, 1.8);
      if (st.stage >= 1) {
        // the rear access panel is gone: pipes, cables and a torn wire behind it
        const hole = [-66, -36.5, -48, -36.5, -47, -28.5, -65.5, -28.5];
        poly(ctx, '#0e0d0c', hole);
        ctx.save(); poly(ctx, null, hole); ctx.clip();
        box(ctx, C.st2, -67, -35, 20, 2.4); box(ctx, C.st3, -67, -34.6, 20, 0.7);
        box(ctx, C.wire1, -67, -31.6, 20, 1.1); box(ctx, C.wire2, -67, -30.2, 20, 1.0);
        ngon(ctx, C.st2, -52, -32, 2.6, 2.6, 8, 0);
        ctx.restore();
        line(ctx, C.wire3, 0.8, [-56, -29, -55, -25, -57.5, -22.5]);
        for (const [x, y] of [[-66, -36.5], [-48, -36.5], [-47, -28.5], [-65.5, -28.5]]) box(ctx, C.st4, x - 0.8, y - 0.8, 1.6, 1.6);
      }
      if (st.stage >= 2) {
        ngon(ctx, 'rgba(26,22,18,0.5)', -57, -38, 12, 5, 9, 0);
        // a plate torn loose at the back corner, hanging from one bolt and swinging
        const sw = st.red ? 0 : Math.sin(st.t * 2.3) * 0.09;
        ctx.save(); ctx.translate(-70, -24); ctx.rotate(0.5 + sw);
        poly(ctx, C.shellD, [0, 0, 13, 0, 12, 8, -1, 8]);
        poly(ctx, C.haz, [-1, 5.4, 12.3, 5.4, 12, 8, -1, 8]);
        box(ctx, C.st1, -0.6, -0.6, 2, 2);
        ctx.restore();
      }
    };
  }
  function skirtEmit(ctx, st, side) {
    if (st.stage < 1 || st.red) return;
    // the torn wire arcs about once a second (soft, small; well under 3 flashes a second)
    const t = st.t, P = 1.15, k = frac(t / P + (side > 0 ? 0 : 0.4));
    if (k < 0.16) {
      const a = Math.sin(Math.PI * k / 0.16), i = Math.floor(t / P);
      line(ctx, `rgba(170,255,240,${(0.9 * a).toFixed(3)})`, 0.9, [-57.5, -22.5, -59 + hash(i, 1) * 3, -20 + hash(i, 2) * 2, -56 + hash(i, 3) * 2, -18.5]);
      ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, -57.5, -22.5, 6, [160, 255, 236], 0.5 * a); ctx.restore();
    }
  }

  function trackArt(st, sgn) {
    const roll = st.rollT[sgn > 0 ? 1 : 0];
    return (ctx, side, pass) => {
      if (pass === 1) return;
      poly(ctx, C.trk, P_TRACK);
      const x0 = TRK_X0, x1 = TRK_X1, span = x1 - x0, n = Math.round(span / 7.6), step = span / n;
      ctx.fillStyle = C.grouser;
      for (let i = 0; i < n; i++) {
        const xb = x0 + ((((i * step - roll) % span) + span) % span);
        ctx.fillRect(xb, -0.6, step * 0.55, 2.4);
        const xt = x0 + ((((i * step + roll) % span) + span) % span);
        ctx.fillRect(xt, -23, step * 0.55, 2.4);
      }
      if (side !== sgn) return;                      // the inner face is plain
      const rot = roll / 7.4, nW = 5;
      for (let i = 0; i < nW; i++) {
        const wx = lerp(x0 + 13, x1 - 12, i / (nW - 1));
        if (st.stage >= 3 && i === 2) {               // critical: a road wheel is gone, bare axle
          ngon(ctx, '#0b0c0e', wx, -10, 6.8, 6.8, 8, 0);
          box(ctx, C.st3, wx - 1.5, -11.5, 3, 3);
          continue;
        }
        ngon(ctx, C.st2, wx, -10, 7.6, 7.6, 8, rot + Math.PI / 8);
        ngon(ctx, C.st3, wx, -10, 4.7, 4.7, 8, rot);
        poly(ctx, 'rgba(255,255,255,0.12)', [wx - 6.4, -13.5, wx - 3.2, -16.6, wx + 1, -17.2, wx - 2, -14]);
        box(ctx, C.chrome, wx - 1.3, -11.3, 2.6, 2.6);
      }
      for (const [sx, sr] of [[x1 + 2, 8.8], [x0 - 1, 7.4]]) {
        ngon(ctx, C.st3, sx, -11, sr, sr, 10, rot * 1.2);
        ngon(ctx, C.st2, sx, -11, sr * 0.62, sr * 0.62, 6, -rot);
        box(ctx, C.st4, sx - 1.5, -12.5, 3, 3);
      }
    };
  }
  // grousers sliding over the top run of the belt (wall art, in wall coords: s along, w across)
  function grouserWall(roll, x0Off) {
    return (ctx, len, z0, z1) => {
      const step = 7.6;
      ctx.fillStyle = C.grouser;
      for (let s = -step + (((roll + x0Off) % step) + step) % step; s < len; s += step) {
        const a = Math.max(0, s), b = Math.min(len, s + step * 0.5);
        if (b > a) ctx.fillRect(a, z0, b - a, z1 - z0);
      }
    };
  }

  function jetArt(px, sgn) {
    return (ctx, side, pass) => {
      if (pass === 1) return;
      poly(ctx, C.st2, [px - 8, -45, px + 8, -45, px + 9, -28, px - 9, -28]);
      box(ctx, C.st3, px - 8, -45, 16, 2.6);
      const bd = [px - 8.4, -40, px + 8.4, -40, px + 8.7, -35, px - 8.7, -35];
      poly(ctx, C.haz, bd); hazard(ctx, bd, px - 12, px + 12, -40, -35, 5.5, 2.6, C.hazK);
      poly(ctx, C.st1, [px - 6, -28, px + 6, -28, px + 5, -24.5, px - 5, -24.5]);
      void side; void sgn;
    };
  }
  function drawPlume(ctx, x, y, L, hw, jets, t, red, seed) {
    if (QFX || jets <= 0.01 || !(L > 1)) return;
    const fl = red ? 0.9 : 0.82 + 0.18 * Math.sin(t * 41 + seed) * Math.sin(t * 23);
    const LL = L * (0.62 + 0.38 * fl);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const g = ctx.createLinearGradient(x, y, x, y + LL);
    g.addColorStop(0, `rgba(255,236,190,${(0.95 * jets).toFixed(3)})`);
    g.addColorStop(0.3, `rgba(255,170,60,${(0.75 * jets).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255,90,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x - hw, y); ctx.quadraticCurveTo(x - hw * 0.9, y + LL * 0.45, x, y + LL);
    ctx.quadraticCurveTo(x + hw * 0.9, y + LL * 0.45, x + hw, y); ctx.closePath(); ctx.fill();
    const g2 = ctx.createLinearGradient(x, y, x, y + LL * 0.5);
    g2.addColorStop(0, `rgba(255,248,226,${(0.9 * jets).toFixed(3)})`); g2.addColorStop(1, 'rgba(255,214,120,0)');
    ctx.fillStyle = g2;
    ctx.beginPath(); ctx.moveTo(x - hw * 0.42, y); ctx.lineTo(x, y + LL * 0.5); ctx.lineTo(x + hw * 0.42, y); ctx.closePath(); ctx.fill();
    glow(ctx, x, y + 2, hw * 2.3, [255, 170, 70], 0.38 * jets);
    ctx.restore();
  }

  function hopperArt(st) {
    return (ctx, side, pass) => {
      if (pass === 1) return;
      poly(ctx, C.st2, P_HOPPER);
      poly(ctx, C.st1, [-58, -78, -59.6, -88, -28.6, -88, -30, -82]);
      const rim = st.stage >= 2 ? [-61.5, -96, -45, -96, -40, -93.4, -26.5, -96, -27, -93, -40, -91, -45, -93, -61, -93] : [-61.5, -96, -26.5, -96, -27, -93, -61, -93];
      poly(ctx, C.haz, rim);
      hazard(ctx, rim, -66, -22, -96, -91, 6, 2.6, C.hazK);
      for (const x of [-55, -44, -33]) box(ctx, C.st3, x, -86, 1.6, 1.6);
      void side;
    };
  }

  function cabArt(st) {
    return (ctx, side, pass) => {
      if (pass === 1) return;
      poly(ctx, C.shell, P_CAB);
      poly(ctx, C.shellL, [-22, -101, 8, -101, 9.2, -98.4, -22.6, -98.4]);
      poly(ctx, C.shellD, [-26, -86, -25.2, -89, 16.4, -89, 18, -86]);
      // side window: dark glass with a cool sheen (the glowing visor is on the front)
      poly(ctx, C.glass, [-17, -97, 3, -97, 8, -90, -17, -90]);
      poly(ctx, C.glassL, [-17, -97, 3, -97, 4, -95.4, -17, -95.4]);
      line(ctx, 'rgba(200,240,255,0.35)', 0.8, [-12, -97, -15, -90]);
      if (st.stage >= 2) line(ctx, 'rgba(230,250,255,0.7)', 0.8, [-6, -97, -3, -93.5, -6, -90]);
      box(ctx, C.st3, -24, -94, 1.6, 1.6); box(ctx, C.st3, 12, -94, 1.6, 1.6);
      void side;
    };
  }
  // the cracked visor on the cab's front wall (wall coords: s 0 at the roof edge .. 18; w = z)
  function visorWall(st) {
    return (ctx, len, z0, z1) => {
      const vis = st.vis, flick = flickerOf(st);
      poly(ctx, C.glass, [1.5, -14.5, 15.5, -15.5, 15.5, 15.5, 1.5, 14.5]);
      poly(ctx, C.glassL, [1.5, -14.5, 3.5, -14.6, 3.5, 14.6, 1.5, 14.5]);
      // glowing band (the eyes)
      const ga = 0.92 * flick;
      poly(ctx, rgba(vis, ga), [5, -12.5, 10.5, -13, 10.5, 13, 5, 12.5]);
      box(ctx, rgba([255, 255, 255], 0.6 * flick), 5.6, 3, 3.2, 4.2);
      box(ctx, rgba([255, 255, 255], 0.6 * flick), 5.6, -7.6, 3.2, 4.2);
      line(ctx, 'rgba(230,250,255,0.85)', 0.9, [1.5, 4, 6, 1, 9, 3.4, 15.5, -1]);
      line(ctx, 'rgba(230,250,255,0.6)', 0.7, [6, 1, 3, -4]);
      if (st.stage >= 2) {
        poly(ctx, 'rgba(6,14,18,0.85)', [9, -13, 15.5, -14.5, 15.5, -5, 11, -7]);
        line(ctx, 'rgba(230,250,255,0.7)', 0.7, [9, -13, 11, -7, 15.5, -5]);
      }
      if (st.stage >= 1) line(ctx, 'rgba(230,250,255,0.55)', 0.7, [12, 9, 8, 12, 4, 10.5]);
      void len; void z0; void z1;
    };
  }
  function lampArt(st, i) {
    return (ctx, len, z0, z1) => {
      // lens on the front wall: s along the (short) front edge, w across the lamp
      const broken = (st.stage >= 1 && i === 2) || (st.stage >= 2 && i === 0);
      const fl = flickerOf(st);
      if (broken) {
        box(ctx, '#2a2a26', 0.6, z0 + 0.6, len - 1.2, z1 - z0 - 1.2);
        line(ctx, 'rgba(220,220,200,0.6)', 0.4, [0.8, z0 + 1, len - 1, z1 - 1.5, len * 0.5, z0 + 2]);
      } else {
        box(ctx, rgba([255, 240, 192], 0.5 + 0.5 * fl), 0.6, z0 + 0.6, len - 1.2, z1 - z0 - 1.2);
        box(ctx, rgba([255, 255, 240], 0.7 * fl), 1, z0 + 1, (len - 2) * 0.5, (z1 - z0) * 0.35);
      }
    };
  }

  function browArt(st) {
    return (ctx, side, pass) => {
      if (pass === 1) return;
      const P = st.stage >= 2 ? [24, -86, 40, -90, 54, -88, 57, -84, 61, -84.5, 64, -81, 44, -80, 30, -77] : P_BROW;
      poly(ctx, C.shell, P);
      poly(ctx, C.shellL, [24, -86, 40, -90, st.stage >= 2 ? 54 : 60, st.stage >= 2 ? -88 : -87, st.stage >= 2 ? 53.5 : 59.5, -85.5, 40, -87.6, 25.4, -84]);
      const und = [30, -77, 44, -80, 64, -81, 62.6, -78.6, 44.4, -77.4, 31, -74.6];
      poly(ctx, C.haz, und);
      hazard(ctx, und, 26, 70, -81, -74.6, 6, 2.6, C.hazK);
      box(ctx, C.st3, 50, -86, 1.7, 1.7); box(ctx, C.st3, 58, -84.6, 1.7, 1.7);
      if (st.stage >= 1) line(ctx, C.st1, 0.9, [36, -88.5, 38, -84, 35, -81]);
      if (st.stage >= 2) { line(ctx, C.st1, 1.1, [48, -88, 50, -83, 47, -80.5]); poly(ctx, '#8f897c', [54, -88, 57, -84, 55.5, -84.3]); }
      void side;
    };
  }

  // ---- the drill-maw: a drum with a deep furnace throat, a rim of blunt teeth that spins ------
  // teethOff (optional, Plan P task P12): a bit mask of teeth already gone (the finale's teeth shooting
  // out); without it every tooth the damage stage keeps is drawn, as approved
  function drawMaw(ctx, V, P, st, ext, teethOff) {
    const r = MAW.r, rt = MAW.throat, hl = MAW.hl, zf = hl + (ext || 0);
    const F = frm(V, P, [0, 0, zf]);
    if (facing(F, 0, 0, 1) <= 0.01) {                  // seen from behind (never in play)
      prism(ctx, F, ngonProf(20, r), -hl, zf, { mat: M_STEEL });
      return F;
    }
    // drum side, with a hazard band round it
    prism(ctx, F, ngonProf(20, r), -hl, zf, {
      mat: M_STEEL, noCap: true,
      wart: drumBands(zf),
    });
    // the throat: inner wall facets seen through the mouth, grinder rings at depth, furnace glow
    const tw = ngonProf(16, rt), zb = -16, heat = st.heat;
    const vis = [];
    for (let i = 0; i < 16; i++) {
      const a = (i + 0.5) / 16 * TAU, nx = -Math.cos(a), ny = -Math.sin(a);
      if (facing(F, nx, ny, 0) > 0) vis.push(i);
    }
    // everything inside the throat is seen only through the mouth: clip to the opening
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 20; i++) { const a = (i / 20) * TAU, x = Math.cos(a) * rt, y = Math.sin(a) * rt; i ? ctx.lineTo(PX(F, x, y, zf), PY(F, x, y, zf)) : ctx.moveTo(PX(F, x, y, zf), PY(F, x, y, zf)); }
    ctx.closePath(); ctx.clip();
    ctx.save();
    onCap(ctx, F, zb);
    ngon(ctx, '#160d0a', 0, 0, rt * 1.4, rt * 1.4, 16, 0);
    ctx.restore();
    for (const i of vis) {
      const j = (i + 1) % 16;
      const x0 = tw[2 * i], y0 = tw[2 * i + 1], x1 = tw[2 * j], y1 = tw[2 * j + 1];
      const a = (i + 0.5) / 16 * TAU, L = lit(F, -Math.cos(a), -Math.sin(a), 0);
      const w = Math.round(lerp(18, 42, L.v) + heat * 20);
      ctx.fillStyle = `rgb(${w + 14},${Math.round(w * 0.55)},${Math.round(w * 0.35)})`;
      ctx.beginPath(); ctx.moveTo(PX(F, x0, y0, zb), PY(F, x0, y0, zb)); ctx.lineTo(PX(F, x1, y1, zb), PY(F, x1, y1, zb));
      ctx.lineTo(PX(F, x1, y1, zf), PY(F, x1, y1, zf)); ctx.lineTo(PX(F, x0, y0, zf), PY(F, x0, y0, zf)); ctx.closePath(); ctx.fill();
    }
    const hc = [255, lerp(120, 64, st.fierce), 26], spin = st.spin;
    ctx.save(); onCap(ctx, F, zb + 1);
    ctx.globalCompositeOperation = 'screen';
    glow(ctx, 0, 0, rt * 1.1, hc, 0.4 + heat * 0.6);
    ctx.restore();
    for (const [zz, f, dir, col, lw] of [[-11, 0.74, -1, C.st3, 2.6], [-5, 0.46, 1, C.st4, 2.2]]) {
      ctx.save(); onCap(ctx, F, zz);
      ngon(ctx, null, 0, 0, rt * f, rt * f, 18, 0);
      ctx.setLineDash([3.6, 3]); ctx.lineDashOffset = dir * spin * 15;
      ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    ctx.save(); onCap(ctx, F, zb + 2); ctx.globalCompositeOperation = 'screen';
    glow(ctx, 0, 0, 7 + heat * 5, [255, 230, 180], 0.25 + heat * 0.6);
    ctx.restore();
    ctx.restore();                                       // end of the throat clip
    // the face: an orange annulus with a spinning hazard dash ring
    ctx.save(); onCap(ctx, F, zf);
    const Lf = lit(F, 0, 0, 1);
    ctx.beginPath();
    for (let i = 0; i < 24; i++) { const a = (i / 24) * TAU; i ? ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r) : ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath();
    for (let i = 0; i < 20; i++) { const a = -(i / 20) * TAU; i ? ctx.lineTo(Math.cos(a) * rt, Math.sin(a) * rt) : ctx.moveTo(Math.cos(a) * rt, Math.sin(a) * rt); }
    ctx.closePath();
    ctx.fillStyle = shade(M_HAZ, Lf.v, Lf.r, 1); ctx.fill('evenodd');
    ngon(ctx, null, 0, 0, r - 2.6, r - 2.6, 24, 0);
    ctx.setLineDash([5, 5]); ctx.lineDashOffset = -spin * 22;
    ctx.strokeStyle = C.hazK; ctx.lineWidth = 2.6; ctx.stroke(); ctx.setLineDash([]);
    ngon(ctx, null, 0, 0, rt + 0.4, rt + 0.4, 20, 0); ctx.strokeStyle = '#2a1a12'; ctx.lineWidth = 1.2; ctx.stroke();
    ctx.restore();
    // blunt teeth riding the rim: real little solids that stick out of the face
    const N = 10, teeth = [];
    for (let i = 0; i < N; i++) {
      if (st.stage >= 1 && i === 3) continue;
      if (st.stage >= 2 && i === 7) continue;
      if (teethOff && (teethOff >> i) & 1) continue;
      const a = spin + (i / N) * TAU;
      const Pt = poseMul(P, rz3(a), [0, 0, 0]);
      const Ft = frm(V, Pt, [29, 0, zf]);
      teeth.push([Ft.D, Ft, i]);
    }
    teeth.sort((p, q) => p[0] - q[0]);
    for (const [, Ft, i] of teeth) {
      const chip = st.stage >= 2 && i === 5;
      prism(ctx, Ft, chip ? [r - 3, -4.4, r + 5, -3.3, r + 5, 3.3, r - 3, 4.4] : [r - 3, -4.4, r + 6.5, -3.3, r + 8, -1.3, r + 8, 1.3, r + 6.5, 3.3, r - 3, 4.4], zf - 3, zf + 3.6, { mat: M_CHROME, capMat: M_CHROME });
    }
    return F;
  }
  function drumBands(zf) {
    // a hazard band round the drum: per facet an orange strip, with a black bar on every other facet
    const o = {};
    for (let i = 0; i < 20; i++) {
      o[i] = (ctx, len) => {
        ctx.fillStyle = 'rgba(255,138,31,0.92)'; ctx.fillRect(0, -2.5, len, 6.5);
        if (i % 2 === 0) { ctx.fillStyle = C.hazK; poly(ctx, null, [len * 0.1, 4, len * 0.45, -2.5, len * 0.75, -2.5, len * 0.4, 4]); ctx.fill(); }
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(0, zf - 1.5, len, 1.5);
      };
    }
    return o;
  }

  // ---- hydraulic mining arm: boom + stick + rams + bucket, each a solid, in a plane at the
  // flank that can splay out sideways (the fusion's "arms spread")
  function armFrame(sgn, spread) {
    const R = mul3(ry3(sgn * 0.5 * spread), rx3(sgn * 0.42 * spread));
    return pose(R, [SHOULDER[0], SHOULDER[1], sgn * ARM_Z]);
  }
  // returns the joints in arm-local coords (for gauntlets and sparks)
  function armJoints(pz) {
    const J = ik(0, 0, pz[0] - SHOULDER[0], pz[1] - SHOULDER[1], ARM_L1, ARM_L2);
    return J;
  }
  // part: 'all' (default), 'back' (the boom, its ram and the shoulder pin) or 'fore' (the forearm:
  // the stick, its ram, the elbow pin, the bucket and anything riding on them). The rig draws the
  // far arm in two passes around the front view, where its forearm reaches out in front of the
  // skirt and the maw while its shoulder stays behind the hull.
  function drawArm(ctx, V, st, sgn, pz, spread, ao, extra, part) {
    const PA = armFrame(sgn, spread);
    const J = armJoints(pz);
    const F = frm(V, PA, [J.ex * 0.6, J.ey * 0.6, 0]);
    const face = facing(F, 0, 0, 1) >= 0 ? 1 : -1;
    const pt = part || 'all', wantB = pt !== 'fore', wantF = pt !== 'back';
    const items = [];
    const bdx = J.ex, bdy = J.ey, bl = Math.hypot(bdx, bdy) || 1, bnx = -bdy / bl, bny = bdx / bl;
    // (ruling C10-N13 1.8) each piece is its own bone in a bone pass (qbBone): its frame, as the boss
    // script's derive builds it, from these same expressions; inert otherwise
    const B = sgn > 0 ? 'armR_' : 'armL_', Z3 = [0, 0, 0];
    // boom ram (inboard)
    const ax = -12, ay = 12, px = bdx * 0.55 + bnx * 6.5, py = bdy * 0.55 + bny * 6.5;
    const mx = lerp(ax, px, 0.55), my = lerp(ay, py, 0.55);
    if (wantB) items.push([-sgn * 5.5, 0, () => qbBone(B + 'boomram', () => ({ m: qaM(V, PA, [ax, ay, 0], rz3(Math.atan2(py - ay, px - ax)), Math.hypot(px - ax, py - ay) / RAM_L0), w: F.p }), () => {
      prism(ctx, F, taperPts(ax, ay, mx, my, 2.8, 2.8), -sgn * 5.5 - 2, -sgn * 5.5 + 2, { mat: M_STEEL, ao });
      prism(ctx, F, taperPts(mx, my, px, py, 1.4, 1.4), -sgn * 5.5 - 1.4, -sgn * 5.5 + 1.4, { mat: M_CHROME, ao });
    })]);
    // boom
    if (wantB) items.push([0, 1, () => qbBone(B + 'boom', () => ({ m: qaM(V, PA, Z3, rz3(Math.atan2(J.ey, J.ex)), 1), w: F.p }),
      () => prism(ctx, F, taperPts(0, 0, J.ex, J.ey, 7.4, 5.6), -4, 4, { mat: M_STEEL, ao, cap: boomArt(J), gloss: 0.6 }))]);
    // stick + its ram
    const fdx = J.wx - J.ex, fdy = J.wy - J.ey, fl = Math.hypot(fdx, fdy) || 1, fnx = -fdy / fl, fny = fdx / fl;
    const sd = fnx > 0 ? 1 : -1;
    const q0 = [J.ex + fdx * 0.1 + fnx * 6.4 * sd, J.ey + fdy * 0.1 + fny * 6.4 * sd], q1 = [J.ex + fdx * 0.76 + fnx * 4.6 * sd, J.ey + fdy * 0.76 + fny * 4.6 * sd];
    const qm = [lerp(q0[0], q1[0], 0.5), lerp(q0[1], q1[1], 0.5)];
    if (wantF) items.push([-sgn * 4.4, 0, () => qbBone(B + 'stickram', () => ({ m: qaM(V, PA, [q0[0], q0[1], 0], rz3(Math.atan2(q1[1] - q0[1], q1[0] - q0[0])), 1), w: F.p }), () => {
      prism(ctx, F, taperPts(q0[0], q0[1], qm[0], qm[1], 2.1, 2.1), -sgn * 4.4 - 1.8, -sgn * 4.4 + 1.8, { mat: M_STEEL, ao });
      prism(ctx, F, taperPts(qm[0], qm[1], q1[0], q1[1], 1.1, 1.1), -sgn * 4.4 - 1.1, -sgn * 4.4 + 1.1, { mat: M_CHROME, ao });
    })]);
    if (wantF) items.push([0, 2, () => qbBone(B + 'stick', () => ({ m: qaM(V, PA, [J.ex, J.ey, 0], rz3(Math.atan2(fdy, fdx)), 1), w: F.p }),
      () => prism(ctx, F, taperPts(J.ex, J.ey, J.wx, J.wy, 4.8, 3.6), -3.4, 3.4, { mat: M_STEEL, ao, cap: stickArt(J) }))]);
    // joints: pins right through, wider than the bars (each pin builds its own frame: its own bone)
    const pinBone = (id, P0, x, y, fn) => qbBone(id, () => { const P = poseMul(P0, null, [x, y, 0]); return { m: qaM(V, P, Z3, null, 1), w: frm(V, P, [0, 0, 0]).p }; }, fn);
    items.push([0, 3, () => {
      if (wantF) pinBone(B + 'pinE', PA, J.ex, J.ey, () => pin(ctx, V, PA, J.ex, J.ey, 6.6, 6, ao, C.haz));
      if (wantB) pinBone(B + 'pinS', PA, 0, 0, () => pin(ctx, V, PA, 0, 0, 7.4, 6.6, ao, C.st4));
    }]);
    // bucket claw
    const ang = Math.atan2(fdy, fdx) + pz[2];
    const PB = poseMul(PA, rz3(ang), [J.wx, J.wy, 0]);
    if (wantF && !(extra && extra.hideBucket)) {
      items.push([0, 5, () => {
        const FB = frm(V, PB, [12, 0, 0]);
        qbBone(B + 'bucket', () => ({ m: qaM(V, PB, Z3, null, 1), w: FB.p }), () => {
          prism(ctx, FB, P_BUCKET, -6.5, 6.5, { mat: M_HAZ, ao, cap: bucketArt(st), wmat: { 6: M_DARK, 5: M_DARK } });
          const teeth = [-4.2, 0, 4.2].map((zc) => [PD(FB, 28, 0, zc), zc]).sort((a, b) => a[0] - b[0]);
          for (const [, zc] of teeth) prism(ctx, FB, [23.5, -2.6, 31.5, -1.2, 31.5, 1.8, 24, 3], zc - 1.5, zc + 1.5, { mat: M_CHROME, ao, capMat: M_CHROME });
        });
        pinBone(B + 'pinB', PB, 0, 0, () => pin(ctx, V, PB, 0, 0, 4.8, 7.5, ao, C.st4));
      }]);
    }
    if (wantF && extra && extra.items) for (const it of extra.items(PA, J, PB, F)) items.push(it);
    items.sort((a, b) => (a[0] - b[0]) * face || a[1] - b[1]);
    for (const it of items) it[2]();
    // hydraulic sparks from the near elbow when damaged
    if (wantF && st.stage >= 1 && !st.red) {
      const t = st.t, tk = Math.floor(t * 3.3), a = frac(t * 3.3);
      if (hash(tk, 7, sgn) > (st.stage >= 2 ? 0.25 : 0.6)) {
        const ex = PX(F, J.ex, J.ey, sgn * 5), ey = PY(F, J.ex, J.ey, sgn * 5), u = F.kp;
        sparkBurst(ctx, ex, ey, a * 0.5, tk * 3 + sgn, 6, 30 * u, 0.5, -Math.PI / 2, 2.2, 40 * u, Math.max(1, u * 1.1));
      }
    }
    return { PA, J, PB, F };
  }
  function pin(ctx, V, PA, x, y, r, hz, ao, hub) {
    const Fp = frm(V, poseMul(PA, null, [x, y, 0]), [0, 0, 0]);
    prism(ctx, Fp, ngonProf(8, r, Math.PI / 8), -hz, hz, {
      mat: M_STEEL, ao,
      cap: (c, side, pass) => { if (pass) return; ngon(c, C.st1, 0, 0, r, r, 8, Math.PI / 8); ngon(c, hub, 0, 0, r * 0.58, r * 0.58, 8, 0); box(c, C.st0, -r * 0.18, -r * 0.18, r * 0.36, r * 0.36); },
    });
  }
  function boomArt(J) {
    return (ctx, side, pass) => {
      if (pass) return;
      const bdx = J.ex, bdy = J.ey, bl = Math.hypot(bdx, bdy) || 1, bnx = -bdy / bl, bny = bdx / bl;
      taper(ctx, C.st3, 0, 0, J.ex, J.ey, 7.4, 5.6);
      taper(ctx, C.st4, -bnx * 5.8, -bny * 5.8, J.ex - bnx * 4.2, J.ey - bny * 4.2, 1.6, 1.4);
      taper(ctx, C.st2, bnx * 6, bny * 6, J.ex + bnx * 4.6, J.ey + bny * 4.6, 1.4, 1.0);
      const hs = [J.ex - (bdx / bl) * 16, J.ey - (bdy / bl) * 16];
      const sl = [hs[0] + bnx * 6, hs[1] + bny * 6, J.ex + bnx * 5.6, J.ey + bny * 5.6, J.ex - bnx * 5.6, J.ey - bny * 5.6, hs[0] - bnx * 6, hs[1] - bny * 6];
      poly(ctx, C.haz, sl);
      ctx.save(); poly(ctx, null, sl); ctx.clip();
      for (let k = 0; k < 5; k++) {
        const f = k / 4, cxk = lerp(hs[0], J.ex, f), cyk = lerp(hs[1], J.ey, f);
        taper(ctx, C.hazK, cxk + bnx * 7, cyk + bny * 7, cxk - bnx * 7 + (bdx / bl) * 3.5, cyk - bny * 7 + (bdy / bl) * 3.5, 1.1, 1.1);
      }
      ctx.restore();
      void side;
    };
  }
  function stickArt(J) {
    return (ctx, side, pass) => {
      if (pass) return;
      const fdx = J.wx - J.ex, fdy = J.wy - J.ey, fl = Math.hypot(fdx, fdy) || 1, fnx = -fdy / fl, fny = fdx / fl;
      taper(ctx, C.st2, J.ex, J.ey, J.wx, J.wy, 4.8, 3.6);
      taper(ctx, C.st3, J.ex - fnx * 4.8, J.ey - fny * 4.8, J.wx - fnx * 3.6, J.wy - fny * 3.6, 1.3, 1.0);
      void side;
    };
  }
  function bucketArt(st) {
    return (ctx, side, pass) => {
      if (pass) return;
      poly(ctx, C.haz, P_BUCKET);
      poly(ctx, C.hazD, [-3, 8, 7, 14, 23, 12, 27, 0, 24, 3.6, 9, 9.4]);
      poly(ctx, C.st0, [10, -6.5, 20, -5.5, 23.5, 1, 18.6, 7.2, 11, 3.4]);
      hazard(ctx, [-4, -8, 9, -12.5, 21, -10, 16.4, -4.4, 2, -2.2], -10, 26, -13, -2, 7, 2.8, C.hazK);
      if (st.stage >= 1) { line(ctx, 'rgba(255,240,220,0.55)', 0.7, [2, 6, 8, 9]); box(ctx, '#7c8490', 14, 9, 3, 2); }
      void side;
    };
  }

  // =====================================================================================
  // THE RIG: builds Cratermaw from its parts in draw-order slots. Body parts keep a fixed
  // order that depends only on which flank faces the viewer (the turn swaps it at the front
  // view, where the two sides cannot overlap). Each slot also gets a depth KEY spread over the
  // body's real depth, so extra drawables (fusion parts in flight) can be merged by depth and
  // pass in front of or behind the body correctly.
  // =====================================================================================
  // the World Boss size ladder (design bible REVISION 2): S 4.0, M 4.6, L 5.2 tank heights, MEGA 8.0
  const LADDER = { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 };
  // the minion keeps its approved on-screen size: 1.25 of the (20% smaller) tank height
  const MINION_H = 1.25;
  function heightPx(s) { return LADDER.S * (s.u || 30) * sizeMul(s.size) * (s.scale || 1); }
  function yawOf(s) {
    if (typeof s.yaw === 'number' && isFinite(s.yaw)) return s.yaw + (s.orbit || 0);
    let f = s.face == null ? 1 : +s.face;
    if (!isFinite(f)) f = 1;
    f = clamp(f, -1, 1);
    return lerp(Math.PI - TH0, TH0, (f + 1) / 2) + (s.orbit || 0);
  }
  // the view for a boss state (H = body height in px)
  function viewOf(s, H) {
    const k = H / 100, burrow = c01(s.burrow || 0), squash = c01(s.squash || 0);
    const yaw = yawOf(s);
    const dz = s.depth || 0;
    const V = mkView(s.x, s.groundY - (s.alt || 0) + burrow * H * 1.55, k, yaw, s.pitch || 0, s.bank || 0, 1 - 0.16 * squash, [0, SE * dz, CE * dz]);
    return V;
  }
  function stateOf(s, H) {
    const t = s.t || 0, red = !!s.reduced;
    const act = s.act || 'idle', hp = c01(s.hp == null ? 1 : s.hp), ph = s.mega ? 4 : s.phase === 3 ? 3 : s.phase === 2 ? 2 : 1;
    const rate = { idle: 1.1, move: 2.6, attack: 4, fly: 1.8, special: 12 }[act] || 1.1;
    const spin = (typeof s.spinAngle === 'number' ? s.spinAngle : t * rate * (s.spin || 1)) * (red ? 0.45 : 1);
    let heat = act === 'special' ? 0.85 : 0.15 + (Math.min(ph, 3) - 1) * 0.12;
    if (act === 'attack') { const a = typeof s.atk === 'number' ? s.atk : frac(t / 1.6); heat = Math.max(heat, Math.exp(-Math.pow((a - 0.72) / 0.07, 2))); }
    if (typeof s.heat === 'number') heat = s.heat;
    const roll = typeof s.roll === 'number' ? s.roll : act === 'move' ? t * 34 : act === 'special' ? t * 10 : 0;
    const yaw = yawOf(s);
    // skid steer: turning on the spot drives the two tracks in opposite directions
    const turn = (yaw - TH0) * 46;
    return {
      t, red, act, hp, ph, stage: s.stage != null ? s.stage : stageOf(hp), vis: s.visCol || VISOR[ph], spin, heat,
      fierce: ph >= 3 ? 1 : 0, roll, rollT: [roll + turn, roll - turn],
      jets: typeof s.jets === 'number' ? c01(s.jets) : act === 'fly' ? 0.8 : 0,
      vent: c01(s.vent || 0), H, yaw,
    };
  }

  // Assemble the body draw list. extras: [{key, fn}] merged by depth key; suit: mega parts.
  function rigList(ctx, s, V, st, suit) {
    const near = V.near, far = -near;
    const list = [];
    const t = st.t, red = st.red;
    // arm poses with sway (the far arm a beat behind)
    const pz = Array.isArray(s.arms) ? s.arms : actPose(s);
    const sway = red ? 0.4 : 1, swayPh = t * 1.7;
    const armP = (sgn) => {
      const d = sgn === near ? 0 : 1.3;
      return [pz[0] + Math.sin(swayPh + d) * 2.2 * sway, pz[1] + Math.cos(swayPh * 0.8 + d * 0.85) * 2 * sway, pz[2]];
    };
    const spread = c01(s.spread || 0);
    // ambient occlusion: parts on the flank turned away sit in the hull's shadow
    const aoOf = (sgn) => 0.74 + 0.26 * c01((sgn * Math.cos(V.yaw) + 1) / 2);
    const P0 = pose();
    const add = (name, fn) => list.push({ name, fn });
    const jig = st.act === 'attack' ? 1 : 0;
    const browLift = c01(s.browLift || 0), mawExt = s.mawExt || 0;
    const sx = suit || null;

    // near the front view (|cos yaw| small) the far forearm reaches out IN FRONT of the skirt, maw
    // and brow while its shoulder stays behind the hull: draw the boom here and the forearm late
    const farFront = Math.abs(Math.cos(V.yaw)) < 0.45;
    const farArm = sx && sx.arm ? sx.arm(far) : null;
    add('arm-far', () => (st.armFar = drawArm(ctx, V, st, far, armP(far), spread, aoOf(far), farArm, farFront ? 'back' : 'all')));
    if (sx && sx.slot) sx.slot('far-low', list);
    for (let j = 0; j < 2; j++) add('jet-far', () => { if (!(sx && sx.noJets)) prism(ctx, frm(V, P0, [JETS[j], -36, far * 45]), P_JETS[j], far > 0 ? JET_Z0 : -JET_Z1, far > 0 ? JET_Z1 : -JET_Z0, { mat: M_STEEL, cap: jetArt(JETS[j], far), ao: aoOf(far) }); });
    add('track-far', () => trackDraw(ctx, V, st, far));
    add('hopper', () => hopperDraw(ctx, V, st, jig, s));
    if (sx && sx.slot) sx.slot('after-hopper', list);
    add('track-near', () => trackDraw(ctx, V, st, near));
    add('skirt', () => prism(ctx, frm(V, P0, [-6, -30, 0]), P_SKIRT, -SKIRT_Z, SKIRT_Z, {
      mat: M_SHELL, cap: skirtArt(st), gloss: 0.5,
      wmat: { 1: M_SHELL, 4: M_DARK }, wart: { 2: hazWall(), 3: hazWall() },
    }));
    for (let j = 0; j < 2; j++) add('jet-near', () => { if (!(sx && sx.noJets)) prism(ctx, frm(V, P0, [JETS[j], -36, near * 45]), P_JETS[j], near > 0 ? JET_Z0 : -JET_Z1, near > 0 ? JET_Z1 : -JET_Z0, { mat: M_STEEL, cap: jetArt(JETS[j], near) }); });
    if (sx && sx.slot) sx.slot('near-low', list);
    add('hull', () => prism(ctx, frm(V, P0, [-12, -62, 0]), P_HULL, -HULL_Z, HULL_Z, { mat: M_SHELL, cap: hullArt(st), gloss: 1, wmat: { 0: M_DARK, 7: M_DARK } }));
    if (sx && sx.slot) sx.slot('after-hull', list);
    add('cab', () => cabDraw(ctx, V, st, s));
    if (sx && sx.slot) sx.slot('after-cab', list);
    // (Plan P task P12) s.mawOff: the drill-maw has torn free (the finale draws it on its own);
    // s.teethOff: the teeth already shot out of it. Both absent in every approved view.
    add('maw', () => { if (s.mawOff) return; st.mawF = drawMaw(ctx, V, pose(ALONG_X, [MAW.x, MAW.y, 0]), st, mawExt, s.teethOff); });
    if (sx && sx.slot) sx.slot('after-maw', list);
    add('brow', () => prism(ctx, frm(V, browLift ? poseAbout(rz3(-0.55 * browLift), [24, -86, 0]) : P0, [44, -84, 0]), P_BROW, -BROW_Z, BROW_Z, { mat: M_SHELL, cap: browArt(st), wmat: { 4: M_HAZ, 3: M_HAZ, 5: M_HAZ } }));
    if (sx && sx.slot) sx.slot('after-brow', list);
    if (farFront) add('arm-far-fore', () => drawArm(ctx, V, st, far, armP(far), spread, aoOf(far), farArm, 'fore'));
    add('arm-near', () => (st.armNear = drawArm(ctx, V, st, near, armP(near), spread, aoOf(near), sx && sx.arm ? sx.arm(near) : null)));
    if (sx && sx.slot) sx.slot('front', list);
    // depth keys spread over the body's real depth (far flank -> near flank)
    const Ff = frm(V, P0, [-6, -50, far * 46]), Fn = frm(V, P0, [-6, -50, near * 46]);
    const d0 = Math.min(Ff.D, Fn.D), d1 = Math.max(Ff.D, Fn.D, d0 + 1);
    list.forEach((it, i) => { if (it.key == null) it.key = lerp(d0, d1, (i + 0.5) / list.length); });
    return list;
  }
  function hazWall() {
    return (ctx, len) => {
      ctx.save(); ctx.beginPath(); ctx.rect(0, -SKIRT_Z, len, SKIRT_Z * 2); ctx.clip();
      ctx.fillStyle = 'rgba(255,138,31,0.9)'; ctx.fillRect(0, -SKIRT_Z, len, SKIRT_Z * 2);
      ctx.fillStyle = C.hazK;
      for (let w = -SKIRT_Z - 10; w < SKIRT_Z + 10; w += 9) poly(ctx, null, [0, w, len, w + 5, len, w + 9.2, 0, w + 4.2]), ctx.fill();
      ctx.restore();
    };
  }
  function trackDraw(ctx, V, st, sgn) {
    const z0 = sgn > 0 ? TRK_Z0 : -TRK_Z1, z1 = sgn > 0 ? TRK_Z1 : -TRK_Z0;
    const roll = st.rollT[sgn > 0 ? 1 : 0];
    prism(ctx, frm(V, pose(), [-6, -11, sgn * 32]), P_TRACK, z0, z1, {
      mat: M_TRACK, cap: trackArt(st, sgn), noFilm: false, ref: 0.6,
      wart: { 1: grouserWall(roll, 0), 2: grouserWall(roll, 3), 3: grouserWall(-roll, 1) },
    });
  }
  function hopperDraw(ctx, V, st, jig, s) {
    const F = frm(V, pose(), [-44, -88, 0]);
    prism(ctx, F, P_HOPPER, -HOP_Z, HOP_Z, { mat: M_STEEL, cap: hopperArt(st), wmat: { 1: M_INNER } });
    if (s.hopperEmpty) return;
    const rocks = [[-53, -97, -9, 5.4], [-45, -99, 4, 6.4], [-36, -98, -4, 5.8], [-30, -97, 10, 4.2], [-42, -102, -1, 4.8], [-52, -98, 9, 4.4]];
    const items = rocks.map((r, i) => [PD(F, r[0], r[1], r[2]), r, i]).sort((a, b) => a[0] - b[0]);
    for (const [, r, i] of items) {
      const yy = r[1] + jig * Math.sin(st.t * 31 + i * 2.1) * 1.3;
      drawRock(ctx, F, [r[0], yy, r[2]], r[3], eul3(i * 1.3, i * 0.7, i * 2.1), 10 + i, M_ROCK, 0);
    }
  }
  function cabDraw(ctx, V, st, s) {
    const F = frm(V, pose(), [-4, -94, 0]);
    prism(ctx, F, P_CAB, -CAB_Z, CAB_Z, { mat: M_SHELL, cap: cabArt(st), gloss: 1, wart: { 2: visorWall(st) }, wmat: { 1: M_SHELL } });
    if (s.noLamps) return;
    prism(ctx, frm(V, pose(), [-3, -103, 0]), P_LAMPBAR, -15, 15, { mat: M_DARK });
    const order = LAMP_Z.map((z, i) => [PD(F, 4, -108, z), z, i]).sort((a, b) => a[0] - b[0]);
    for (const [, z, i] of order) prism(ctx, frm(V, pose(), [4, -108, z]), P_LAMP, z - 3.6, z + 3.6, { mat: M_STEEL, wart: { 1: lampArt(st, i) } });
    // antenna + beacon (snapped and hanging from 33%)
    const a0 = [PX(F, -18, -101, -9), PY(F, -18, -101, -9)];
    const bent = st.stage >= 2;
    const mid = bent ? [-20, -110, -9] : [-20.5, -111, -9], tip = bent ? [-13, -106, -9] : [-23, -121, -9];
    const am = [PX(F, mid[0], mid[1], mid[2]), PY(F, mid[0], mid[1], mid[2])], at = [PX(F, tip[0], tip[1], tip[2]), PY(F, tip[0], tip[1], tip[2])];
    ctx.lineCap = 'round';
    line(ctx, C.st3, Math.max(1, 1.4 * F.kp), [a0[0], a0[1], am[0], am[1], at[0], at[1]]);
    const fl = flickerOf(st);
    const on = st.red ? true : frac(st.t * 0.9) < 0.5;
    const bc = bent ? '#7a2a24' : on ? C.beacon : '#7a2a24';
    const bs = 3.6 * F.kp;
    box(ctx, bc, at[0] - bs / 2, at[1] - bs * 0.8, bs, bs * 0.95);
    if (on && !bent) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, at[0], at[1] - bs * 0.3, bs * 2.6, [255, 74, 61], 0.35 * fl); ctx.restore(); }
  }

  // floodlight beams + visor glow: screen-space light, aimed along the boss's real forward axis
  function drawBeams(ctx, V, st, dim) {
    const F = frm(V, pose(), [8, -108, 0]);
    const fl = flickerOf(st);
    const fx = F.A[0], fy = F.A[3], fd = F.A[6];          // body +x in camera
    const toward = c01(fd);                               // the lamps pointing at us glow brighter
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    LAMP_Z.forEach((z, i) => {
      const broken = (st.stage >= 1 && i === 2) || (st.stage >= 2 && i === 0);
      if (broken) return;
      const x = PX(F, 8.4, -108, z), y = PY(F, 8.4, -108, z);
      const bx = fx + 0.32 * F.A[1], by = fy + 0.32 * F.A[4], bl = Math.hypot(bx, by) || 1;
      const L = 150 * F.kp * Math.min(1, bl / 1.05), dx = bx / bl, dy = by / bl, nx = -dy, ny = dx;
      const W0 = 3 * F.kp, W1 = 30 * F.kp;
      const g = ctx.createLinearGradient(x, y, x + dx * L, y + dy * L);
      g.addColorStop(0, `rgba(255,236,180,${(0.13 * fl * dim).toFixed(3)})`); g.addColorStop(1, 'rgba(255,236,180,0)');
      ctx.fillStyle = g;
      poly(ctx, null, [x + nx * W0, y + ny * W0, x + dx * L + nx * W1, y + dy * L + ny * W1, x + dx * L - nx * W1, y + dy * L - ny * W1, x - nx * W0, y - ny * W0]);
      ctx.fill();
      glow(ctx, x, y, (5 + 7 * toward) * F.kp, [255, 240, 196], (0.45 + 0.35 * toward) * fl * dim);
    });
    // visor glow, strongest when the cab looks at us
    const vx = PX(F, 13, -94, 0), vy = PY(F, 13, -94, 0);
    glow(ctx, vx, vy, 16 * F.kp, st.vis, (0.18 + 0.2 * toward) * flickerOf(st));
    ctx.restore();
  }

  // thin smoke and small fires at damaged spots: anchors on the parts, projected each frame.
  // [x, y, z (flank sign multiplies), side-dependent, stage from, kind, seed]
  const EMIT = [
    [-57, -32, SKIRT_Z, true, 1, 'smoke', 1],
    [-31, -66, HULL_Z, true, 2, 'smoke', 2],
    [-31, -66, HULL_Z, true, 2, 'fire', 3],
    [40, -84, 0, false, 2, 'smoke', 4],
    [-44, -96, 0, false, 3, 'smokeD', 5],
    [-20, -101, -7, false, 3, 'fire', 6],
  ];
  function drawEmitters(ctx, V, st, layer) {
    if (st.stage < 1) return;
    const F = frm(V, pose(), [0, -60, 0]);
    const t = st.t, u = F.kp * 100 / 2.6;               // a body-relative unit (H / 2.6), so smoke and fires keep their size on the body
    for (const [x, y, z, sided, from, kind, seed] of EMIT) {
      if (st.stage < from) continue;
      const sides = sided ? [V.near, -V.near] : [0];
      for (const sg of sides) {
        const zz = sided ? z * sg : z;
        const front = !sided || sg === V.near;
        if ((layer === 'back') === front) continue;
        const px = PX(F, x, y, zz), py = PY(F, x, y, zz);
        if (kind === 'fire') {
          const k = st.stage >= 3 ? 1 : fireDuty(t, seed, 0.55);
          if (front) flame(ctx, px, py, u * 0.13, t, seed, st.red, k);
        } else {
          smokeTrail(ctx, px, py, t, seed + (sg > 0 ? 0 : 7), u * (kind === 'smokeD' ? 0.2 : 0.16), kind === 'smokeD' || st.stage >= 3, st.red, st.stage >= 3 ? 6 : 5);
        }
      }
    }
  }

  // ---- THE BOSS ----------------------------------------------------------------------------
  function drawBoss(ctx, s, opt) {
    if (!ctx || !s) return null;
    const H = opt && opt.H ? opt.H : heightPx(s);
    const V = viewOf(s, H), st = stateOf(s, H);
    const burrow = c01(s.burrow || 0), alt = s.alt || 0;
    // (Plan C task C10, edit e) s.qaPart: only that part's solid pixels, in its own frame (qaFrame);
    // (ruling C10-N13 1.8) s.qaBone: only bones' solid pixels, in the world (qaBones)
    const qa = s.qaPart || null, qb = s.qaBone || null;
    // contact shadow on the ground plane: turns and stretches with the boss, spreads and fades
    // with height (its own view, pinned to the ground)
    if (burrow < 0.98 && !(opt && opt.noShadow) && !qa && !qb) {
      const Vg = mkView(s.x, s.groundY, H / 100, st.yaw, 0, 0, 1, [0, SE * (s.depth || 0), CE * (s.depth || 0)]);
      const Fg = frm(Vg, pose(), [0, 0, 0]);
      const au = alt / (H / 100), spreadK = 1 + au / 180;
      softShadow(ctx, Fg, -6 + au * 0.25, 0, 0, 80 * spreadK, 50 * spreadK, (0.5 / (1 + au / 70)) * (1 - burrow) * (s.alpha == null ? 1 : s.alpha));
      if (au < 20) softShadow(ctx, Fg, -6, 0, 0, 70, 44, 0.25 * (1 - au / 20) * (1 - burrow));
    }
    ctx.save();
    const qf = qa ? qaFrame(ctx, s, V, st, qa) : null;
    if (s.alpha != null && s.alpha < 1) ctx.globalAlpha = c01(s.alpha);
    // a qa draw is never clipped at the ground (ruling C10-N13 1.8): the hit-shape tool cuts what is
    // under the line itself, where the game draws it cut
    if (burrow > 0 && !qa && !qb) clipAboveGround(ctx, s, s.x - H * 3, s.x + H * 3);
    if (s.bob !== false) {
      const bob = st.act === 'move' && !st.red ? Math.sin(st.t * 15) * 0.6 : st.act === 'idle' && !st.red ? Math.sin(st.t * 2) * 0.4 : 0;
      V.cy += bob * V.k;
    }
    if (qa) {
      // the part's own rig items only (its draw order kept); no emitter, plume, beam or extra
      QFX = true;
      try {
        const suitQ = opt && opt.suitFn ? opt.suitFn(V, st) : opt && opt.suit;
        for (const it of rigList(ctx, s, V, st, suitQ)) if (partOfItem(it.name, V.near) === qa) it.fn();
      } finally { QFX = false; }
      ctx.restore();
      return { V, st, H, qa: qf };
    }
    if (qb) {
      const res = qaBones(ctx, s, V, st, opt, qb);
      ctx.restore();
      return { V, st, H, qa: res.qa, cam: res.cam };
    }
    drawEmitters(ctx, V, st, 'back');
    const suit = opt && opt.suitFn ? opt.suitFn(V, st) : opt && opt.suit;
    const list = rigList(ctx, s, V, st, suit);
    let all = list;
    const ex = opt && opt.extrasFn ? opt.extrasFn(V, st) : opt && opt.extras;
    if (ex && ex.length) all = list.concat(ex).sort((a, b) => a.key - b.key);
    for (const it of all) it.fn();
    // jump-jet plumes fire straight down past the tracks
    if (st.jets > 0.01 && !(suit && suit.noJets)) {
      const F = frm(V, pose(), [0, -30, 0]);
      for (const sg of [-V.near, V.near]) for (const px of JETS) {
        const x = PX(F, px, -24.5, sg * 44.7), y = PY(F, px, -24.5, sg * 44.7);
        drawPlume(ctx, x, y, (30 + 18) * st.jets * F.kp, 6.8 * (0.7 + 0.3 * st.jets) * F.kp, st.jets, st.t, st.red, px + sg);
      }
    }
    drawBeams(ctx, V, st, burrow > 0 ? 0.3 : 1);
    drawEmitters(ctx, V, st, 'front');
    ctx.restore();
    return { V, st, H };
  }
  function clipAboveGround(ctx, s, x0, x1) {
    const ga = typeof s.groundAt === 'function' ? s.groundAt : null;
    ctx.beginPath();
    ctx.moveTo(x0, -1e5);
    ctx.lineTo(x1, -1e5);
    for (let x = x1; x >= x0; x -= 4) ctx.lineTo(x, (ga ? ga(x) : s.groundY) + 0.5);
    ctx.closePath();
    ctx.clip();
  }
  // (Plan C task C10, edit e; rulings C9-F4, C10-N4) s.qaPart 'body' | 'armR' | 'armL': drawBoss draws only
  // that part's solid pixels (no contact shadow, smoke, fire, jet plume or lamp beam: a hit volume is
  // what a shell can strike), so tools/worldboss/hitshapes.mjs can see each part on its own. The arms are
  // the rig's arm sgn +1 (armR) and -1 (armL), each drawn by drawArm (boom, stick, bucket, the mega
  // form's gauntlet in it); everything else in the rig list (tracks, hull, cab, maw, the mega form's
  // pods, blade, crown, mast and helmet) is the body. The part is drawn under the inverse of its frame,
  // the boss script's C9-F4 frame (public/wb/boss-script.js derive): translate by -joint, rotate by
  // -rot, scale by 1 / scale, so its pixels land in the frame the hit volumes' circles are fitted in
  // (shot-state.js placeCircles places them back with the same transform). With s.qaWorld the part is
  // drawn where it stands instead (the c10 coverage case). Inert unless s.qaPart is set.
  function partOfItem(name, near) {
    const sgn = name.indexOf('arm-near') === 0 ? near : name.indexOf('arm-far') === 0 ? -near : 0;
    return sgn > 0 ? 'armR' : sgn < 0 ? 'armL' : 'body';
  }
  function qaFrame(ctx, s, V, st, part) {
    // the frame is taken from the view as drawn, the idle and move bob in it (derive's V)
    const bob = s.bob === false ? 0 : st.act === 'move' && !st.red ? Math.sin(st.t * 15) * 0.6 : st.act === 'idle' && !st.red ? Math.sin(st.t * 2) * 0.4 : 0;
    const Vb = Object.assign({}, V, { cy: V.cy + bob * V.k });
    let F, ox, oy, ex, ey;
    if (part === 'body') {
      F = frm(Vb, pose(), [0, -50, 0]);
      ox = PX(F, 0, -50, 0); oy = PY(F, 0, -50, 0); ex = PX(F, 0, -100, 0); ey = PY(F, 0, -100, 0);
    } else if (part === 'armR' || part === 'armL') {
      // rigList's arm pose and sway, exactly
      const sgn = part === 'armR' ? 1 : -1, pz = Array.isArray(s.arms) ? s.arms : actPose(s);
      const sway = st.red ? 0.4 : 1, swayPh = st.t * 1.7, d = sgn === V.near ? 0 : 1.3;
      const J = armJoints([pz[0] + Math.sin(swayPh + d) * 2.2 * sway, pz[1] + Math.cos(swayPh * 0.8 + d * 0.85) * 2 * sway, pz[2]]);
      F = frm(Vb, armFrame(sgn, c01(s.spread || 0)), [J.ex * 0.6, J.ey * 0.6, 0]);
      ox = PX(F, 0, 0, 0); oy = PY(F, 0, 0, 0); ex = PX(F, J.wx, J.wy, 0); ey = PY(F, J.wx, J.wy, 0);
    } else throw new RangeError('cratermaw qaPart: body, armR or armL, not ' + String(part));
    const fr = { x: ox, y: oy, rot: Math.atan2(ey - oy, ex - ox), scale: F.p };
    if (!s.qaWorld) { ctx.scale(1 / fr.scale, 1 / fr.scale); ctx.rotate(-fr.rot); ctx.translate(-fr.x, -fr.y); }
    return fr;
  }
  // (ruling C10-N13 1.8, A4, A5) s.qaBone: a bone pass. s.qaBone is a bone id (public/wb/boss-script.js
  // BONES.cratermaw: body, body_crown, body_dish, armR_* and armL_*), drawn alone on ctx; or
  // {boneId: ctx2d}, every bone named drawn on its own context in ONE evaluation of the rig (the
  // others drawn nowhere). It draws in the world (no inverse frame, no ground clip), with no shadow,
  // emitter, beam, plume, glow, smoke, flame, sparks, thruster or seam line (ruling C10-N4), and
  // answers each bone's frame from this module's own math: {m, w, box}, m the row-major 3x4 matrix from
  // the bone's local frame (world units at w 1) to the camera, w its perspective factor (null: its
  // pieces are drawn at several), box [x0, y0, z0, x1, y1, z1] the bone-local bounds of the 3D points
  // projected for it; null for a bone nothing of which was drawn. With a bone id, qa is that bone's
  // {m, w, box} or null; with a map, {boneId: {m, w, box}} for the bones drawn. cam is the projection
  // centre the pass drew with ({ox: V.cx, oy: V.cy}). The rig draws through a router: each bone's
  // pieces go to its own context, everything outside the arms, the crown and the dish is the body.
  // Inert unless s.qaBone is set: the scene path draws exactly as before.
  const RAM_L0 = 40;                 // the boom ram's length the boss script's derive scales its bone by
  let qbSink = null;
  function qaM(V, P, tb, Rb, sx) {
    const A = mul3(V.M, P.R), L = Rb ? mul3(A, Rb) : A, s = sx || 1, k = V.k;
    const c = ap3(A, tb[0], tb[1], tb[2]), t = ap3(V.M, P.T[0], P.T[1], P.T[2]);
    return [L[0] * s, L[1], L[2], k * (c[0] + t[0] + V.c0[0]), L[3] * s, L[4], L[5], k * (c[1] + t[1] + V.c0[1]), L[6] * s, L[7], L[8], k * (c[2] + t[2] + V.c0[2])];
  }
  // the inverse of m's 3x3 part, row-major
  function inv3(m) {
    const a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6], g = m[8], h = m[9], i = m[10];
    const A = e * i - f * h, B = f * g - d * i, Cc = d * h - e * g, det = a * A + b * B + c * Cc;
    return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, Cc / det, (b * g - a * h) / det, (a * e - b * d) / det];
  }
  // a 3D point (x, y, z) of frame F projected for the bone under way: into its box
  function qbPt(F, x, y, z) {
    const f = QB.cur, A = F.A, a0 = F.a0, k = F.V.k, iv = f.iv, m = f.m;
    const X = k * (A[0] * x + A[1] * y + A[2] * z + a0[0]) - m[3], Y = k * (A[3] * x + A[4] * y + A[5] * z + a0[1]) - m[7], Z = k * (A[6] * x + A[7] * y + A[8] * z + a0[2]) - m[11];
    const lx = iv[0] * X + iv[1] * Y + iv[2] * Z, ly = iv[3] * X + iv[4] * Y + iv[5] * Z, lz = iv[6] * X + iv[7] * Y + iv[8] * Z, b = f.box;
    if (lx < b[0]) b[0] = lx; if (ly < b[1]) b[1] = ly; if (lz < b[2]) b[2] = lz;
    if (lx > b[3]) b[3] = lx; if (ly > b[4]) b[4] = ly; if (lz > b[5]) b[5] = lz;
  }
  // draws fn as bone id: outside a bone pass, just fn(); in one, onto the bone's context (or nowhere),
  // its frame mk() taken the first time the bone is drawn; answers what fn answers
  function qbBone(id, mk, fn) {
    if (QB === null) return fn();
    const pc = QB.cur, pl = QB.layer;
    let f = QB.frames[id];
    if (!f) {
      const fr = mk();
      f = QB.frames[id] = { m: fr.m, w: fr.w, box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], iv: inv3(fr.m) };
    }
    QB.cur = f; QB.layer = QB.layers[id] || qbSink;
    try { return fn(); } finally { QB.cur = pc; QB.layer = pl; }
  }
  function qaBones(ctx, s, V, st, opt, qb) {
    if (QB !== null) throw new Error('cratermaw qaBone: a bone pass is already under way');
    const one = typeof qb === 'string', layers = one ? { [qb]: ctx } : qb;
    if (!layers || typeof layers !== 'object') throw new TypeError('cratermaw qaBone: a bone id, or {boneId: ctx2d}');
    if (!qbSink) qbSink = (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')).getContext('2d');
    const router = new Proxy({}, {
      get: (_, k) => { const c = QB.layer; const v = c[k]; return typeof v === 'function' ? v.bind(c) : v; },
      set: (_, k, v) => { QB.layer[k] = v; return true; },
    });
    QB = { layers, layer: qbSink, cur: null, frames: {}, router };
    QFX = true;
    let frames;
    try {
      qbBone('body', () => ({ m: qaM(V, pose(), [0, 0, 0], null, 1), w: null }), () => {
        const suitQ = opt && opt.suitFn ? opt.suitFn(V, st) : opt && opt.suit;
        for (const it of rigList(router, s, V, st, suitQ)) it.fn();
      });
      frames = QB.frames;
    } finally { QB = null; QFX = false; }
    const out = {};
    for (const id of Object.keys(frames)) out[id] = { m: frames[id].m, w: frames[id].w, box: frames[id].box };
    return { qa: one ? out[qb] || null : out, cam: { ox: V.cx, oy: V.cy } };
  }
  // the weak spot on the flank that faces the viewer
  function coreAt(s) {
    const H = heightPx(s), V = viewOf(s, H);
    const bob = s.act === 'move' && !s.reduced ? Math.sin((s.t || 0) * 15) * 0.6 : s.act === 'idle' && !s.reduced ? Math.sin((s.t || 0) * 2) * 0.4 : 0;
    V.cy += bob * V.k;
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }
  // a point on the flank facing the viewer (shot targets): design (dx, dy) on the hull side
  function bossPoint(s, dx, dy) {
    const H = heightPx(s), V = viewOf(s, H);
    const z = dy > -39 ? SKIRT_Z : dy < -86 ? CAB_Z : HULL_Z;
    const F = frm(V, pose(), [dx, dy, V.near * z]);
    return { x: PX(F, dx, dy, V.near * z), y: PY(F, dx, dy, V.near * z) };
  }
  function mawAt(s) {
    const H = heightPx(s), V = viewOf(s, H);
    const F = frm(V, pose(), [MAW.x + MAW.hl + 4, MAW.y, 0]);
    return { x: PX(F, MAW.x + MAW.hl + 4, MAW.y, 0), y: PY(F, MAW.x + MAW.hl + 4, MAW.y, 0) };
  }

  // =====================================================================================
  // MEGA FORM: CRATERMAW PRIME -- Cratermaw itself, suited up in its own heavy mining
  // hardware (REVISION 1: parts of the boss fly in and lock on, like an armour suit-up):
  //   TRACK PODS (x2)   outer track units with big road wheels and armoured fenders; they bolt
  //                     to both flanks and double the stance
  //   DOZER BLADE       a curved moldboard with ripper teeth on push arms across the front
  //   ARM GAUNTLETS (x2) armoured sleeves that slide up both forearms, with giant ripper buckets
  //   MAW CROWN         a second, bigger toothed ring that slides over the drill-maw and turns
  //                     against it (CROWN GRINDER)
  //   UPLINK MAST       a telescoping lattice mast plugged into the hopper; its dish petals unfold
  //                     (ORBITAL DRILL)
  //   HELMET            an armoured cab cage with a slit visor and a crest of floodlights
  // Every part is authored in the boss's body coords where it SITS. A flying part is the same
  // geometry under a pose (turned about its own centre, moved anywhere in 3D).
  // =====================================================================================
  const POD_X0 = -58, POD_X1 = 48, POD_Z0 = 47, POD_Z1 = 63;
  const P_POD = [POD_X0 - 9, -13, POD_X0 - 2, -31, POD_X1 + 2, -31, POD_X1 + 10, -13, POD_X1 + 2, 2, POD_X0 - 2, 2];
  const P_FEND = [-72, -31, -66, -46, 50, -46, 61, -31];
  const FEND_Z0 = 44, FEND_Z1 = 66;
  const P_BLADE = [78, 1, 73, -6, 71, -13, 71, -19, 73, -24, 77, -29, 72, -30, 67, -24, 65, -17, 65, -10, 67, -4, 72, 1];
  const BLADE_Z = 54;
  const P_PUSH = [46, -27, 50, -31, 68, -16, 66, -12];
  const P_HELM = [-30, -85, -26, -108, 9, -108, 23, -85];
  const HELM_Z = 21;
  const P_HLAMP = [-2, -114.5, 7, -114.5, 9, -108, -2, -108];
  const HLAMP_Z = [-13.5, -4.5, 4.5, 13.5];
  const CROWN = { rin: 27.2, rout: 34, n: 18, teeth: 12, z0: -2.5, z1: 4.5 };
  const MAST = { x: -44, y: -96 };
  const MEGA_VIS = VISOR[4];
  // the seat-centre of every part (body coords), used as the pivot when it flies
  const CENTRE = {
    podP: [-5, -16, 55], podM: [-5, -16, -55], blade: [70, -14, 0], crown: [MAW.x + MAW.hl + 9, MAW.y, 0],
    mast: [MAST.x, -112, 0], helm: [-3, -97, 0],
  };
  const poseInv = (P) => {
    const R = P.R, Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];
    const t = ap3(Rt, P.T[0], P.T[1], P.T[2]);
    return { R: Rt, T: [-t[0], -t[1], -t[2]] };
  };
  // a flying pose: the part, seated by `seat`, turned by Rf about its centre c and moved so that
  // the centre sits at pos (body coords)
  function flyPose(seat, c, pos, Rf) {
    const rc = ap3(Rf, c[0], c[1], c[2]);
    return poseMul(pose(Rf, [pos[0] - rc[0], pos[1] - rc[1], pos[2] - rc[2]]), seat.R, seat.T);
  }

  // arm geometry, shared by the arm itself and the gauntlets
  function armGeom(sgn, pz, spread) {
    const PA = armFrame(sgn, spread), J = armJoints(pz);
    const fdx = J.wx - J.ex, fdy = J.wy - J.ey, fl = Math.hypot(fdx, fdy) || 1, dx = fdx / fl, dy = fdy / fl;
    const PS = poseMul(PA, [-dy, 0, dx, dx, 0, dy, 0, 1, 0], [J.ex, J.ey, 0]);      // local z along the stick
    const PB = poseMul(PA, rz3(Math.atan2(fdy, fdx) + pz[2]), [J.wx, J.wy, 0]);
    return { PA, J, PS, PB, fl };
  }

  // ---- seam light: heat (orange, at a fresh lock) and power (MEGA violet, after the surge) ------
  function seamCol(a) {
    const h = c01(a.heat || 0), p = c01(a.power || 0);
    if (h <= 0.01 && p <= 0.01) return null;
    if (h >= p) return [[255, Math.round(150 + 60 * h), 60], h];
    return [MEGA_VIS, p];
  }
  function seamLine(ctx, pts, a, lw) {
    if (QFX) return;
    const sc = seamCol(a); if (!sc) return;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = rgba(sc[0], 0.35 * sc[1]); ctx.lineWidth = lw * 3.2;
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke();
    ctx.strokeStyle = rgba(sc[0], 0.9 * sc[1]); ctx.lineWidth = lw;
    ctx.stroke();
    ctx.restore();
  }
  // a little retro-thruster: a flame cone from a nozzle, pointing along dir (screen), for flight
  function thruster(ctx, x, y, dx, dy, len, wd, k, t, seed, red) {
    if (QFX || k <= 0.02 || !(len > 0.5)) return;
    const f = red ? 0.9 : 0.8 + 0.2 * Math.sin(t * 47 + seed) * Math.sin(t * 29 + seed * 2);
    const L = len * k * f, nx = -dy, ny = dx;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const g = ctx.createLinearGradient(x, y, x + dx * L, y + dy * L);
    g.addColorStop(0, `rgba(255,240,200,${(0.95 * k).toFixed(3)})`); g.addColorStop(0.35, `rgba(255,160,60,${(0.7 * k).toFixed(3)})`); g.addColorStop(1, 'rgba(255,80,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x + nx * wd, y + ny * wd); ctx.quadraticCurveTo(x + dx * L * 0.45 + nx * wd, y + dy * L * 0.45 + ny * wd, x + dx * L, y + dy * L);
    ctx.quadraticCurveTo(x + dx * L * 0.45 - nx * wd, y + dy * L * 0.45 - ny * wd, x - nx * wd, y - ny * wd); ctx.closePath(); ctx.fill();
    glow(ctx, x, y, wd * 3.2, [255, 170, 70], 0.45 * k);
    ctx.restore();
  }

  // ---- TRACK POD -------------------------------------------------------------------------------
  function drawPod(ctx, V, st, P, sgn, a) {
    const F = frm(V, P, [-5, -14, sgn * 55]);
    const outerFaces = facing(F, 0, 0, sgn) > 0;
    const z0 = sgn > 0 ? POD_Z0 : -POD_Z1, z1 = sgn > 0 ? POD_Z1 : -POD_Z0;
    const fz0 = sgn > 0 ? FEND_Z0 : -FEND_Z1, fz1 = sgn > 0 ? FEND_Z1 : -FEND_Z0;
    const roll = st.rollT[sgn > 0 ? 1 : 0] + (a.spinW || 0);
    const clamps = () => {
      for (const cx of [-44, -4, 34]) {
        const open = 1 - c01(a.clamp == null ? 1 : a.clamp);
        const pa = poseAbout(rx3(sgn * open * 1.3), [cx, -38, sgn * 45]), Pc = poseMul(P, pa.R, pa.T);
        const Fc = frm(V, Pc, [cx, -38, sgn * 42]);
        prism(ctx, Fc, [cx - 4.5, -42, cx + 4.5, -42, cx + 4, -34, cx - 4, -34], sgn > 0 ? 38.5 : -46, sgn > 0 ? 46 : -38.5, { mat: M_STEEL, capMat: M_HAZ });
      }
    };
    if (outerFaces) clamps();
    prism(ctx, F, P_POD, z0, z1, {
      mat: M_TRACK, ref: 0.6, cap: podArt(st, sgn, roll, a),
      wart: { 1: grouserWall(roll, 0), 2: grouserWall(roll, 3), 3: grouserWall(-roll, 1) },
    });
    const Ff = frm(V, P, [-5, -38, sgn * 55]);
    prism(ctx, Ff, P_FEND, fz0, fz1, { mat: M_SHELL, cap: fenderArt(st, sgn, a), gloss: 0.8, wmat: { 0: M_HAZ, 2: M_HAZ } });
    if (!outerFaces) clamps();
    // nozzles under the fender: thrust while it flies (in the fusion)
    if (a.thrust > 0.02) {
      for (const nx of [-50, 32]) {
        const x = PX(Ff, nx, -31, sgn * 58), y = PY(Ff, nx, -31, sgn * 58);
        const d = a.thrustDir || [0, 1];
        thruster(ctx, x, y, d[0], d[1], 36 * Ff.kp, 4.5 * Ff.kp, a.thrust, st.t, nx + sgn, st.red);
      }
    }
  }
  function podArt(st, sgn, roll, a) {
    return (ctx, side, pass) => {
      if (pass === 1) { const sc = seamCol(a); if (sc && side === sgn) { ctx.save(); ctx.globalCompositeOperation = 'screen'; for (const wx of [-40, -14, 12, 38]) glow(ctx, wx, -13, 7, sc[0], 0.5 * sc[1]); ctx.restore(); } return; }
      poly(ctx, C.trk, P_POD);
      const x0 = POD_X0, x1 = POD_X1, span = x1 - x0, n = Math.round(span / 8.4), step = span / n;
      ctx.fillStyle = C.grouser;
      for (let i = 0; i < n; i++) {
        const xb = x0 + ((((i * step - roll) % span) + span) % span);
        ctx.fillRect(xb, 0, step * 0.55, 2.6);
        const xt = x0 + ((((i * step + roll) % span) + span) % span);
        ctx.fillRect(xt, -31, step * 0.55, 2.6);
      }
      if (side !== sgn) return;
      const rot = roll / 10;
      for (const wx of [-40, -14, 12, 38]) {
        ngon(ctx, C.st2, wx, -13, 10.5, 10.5, 10, rot + Math.PI / 10);
        ngon(ctx, C.haz, wx, -13, 6.6, 6.6, 10, rot);
        ngon(ctx, C.st1, wx, -13, 3.6, 3.6, 6, -rot);
        box(ctx, C.chrome, wx - 1.4, -14.4, 2.8, 2.8);
        poly(ctx, 'rgba(255,255,255,0.13)', [wx - 9, -17, wx - 4.5, -21.6, wx + 1, -22.4, wx - 3, -18]);
      }
      for (const [sx, sr] of [[x1 + 4, 12.5], [x0 - 3, 10.5]]) {
        ngon(ctx, C.st3, sx, -14, sr, sr, 12, rot * 1.2);
        ngon(ctx, C.st2, sx, -14, sr * 0.6, sr * 0.6, 6, -rot);
        box(ctx, C.st4, sx - 1.7, -15.7, 3.4, 3.4);
      }
    };
  }
  function fenderArt(st, sgn, a) {
    return (ctx, side, pass) => {
      if (pass === 1) {
        if (side === sgn) seamLineLocal(ctx, [-66, -46, 50, -46], a, 1.6);
        return;
      }
      poly(ctx, C.shell, P_FEND);
      poly(ctx, C.shellL, [-66, -46, 50, -46, 52.5, -43, -67, -43]);
      const band = [-70, -38, 56, -38, 61, -31, -72, -31];
      poly(ctx, C.haz, band);
      hazard(ctx, band, -78, 66, -38, -31, 8, 3.6, C.hazK);
      grime(ctx, -60, -44, 104, 5, 61, 13, 1, 0.34, C.dust1, C.dust2);
      ctx.fillStyle = C.st3;
      for (let x = -60; x < 48; x += 12) ctx.fillRect(x, -41.4, 1.8, 1.8);
      for (const x of [-48, 30]) { box(ctx, C.st1, x - 5, -31.5, 10, 2.6); box(ctx, C.st0, x - 3.4, -30, 6.8, 1.3); }
      void side; void st;
    };
  }
  // seam light drawn inside a cap transform (local units)
  function seamLineLocal(ctx, pts, a, lw) { seamLine(ctx, pts, a, lw); }

  // ---- DOZER BLADE -------------------------------------------------------------------------------
  function drawBlade(ctx, V, st, P, a) {
    const F = frm(V, P, [71, -14, 0]);
    const fromFront = facing(F, 1, 0, 0) > 0;
    const push = () => {
      for (const zc of [-36, 36]) {
        const Fp = frm(V, P, [58, -22, zc]);
        prism(ctx, Fp, P_PUSH, zc - 3, zc + 3, { mat: M_STEEL, capMat: M_STEEL });
      }
    };
    const teeth = () => {
      const T = [];
      for (let i = 0; i < 9; i++) { const zc = -46 + i * 11.5; T.push([PD(F, 80, 2, zc), zc]); }
      T.sort((p, q) => p[0] - q[0]);
      for (const [, zc] of T) prism(ctx, F, [72, -1.5, 82.5, 1.5, 81.5, 4, 71, 2.5], zc - 2.4, zc + 2.4, { mat: M_CHROME, capMat: M_CHROME });
    };
    if (fromFront) push();
    prism(ctx, F, P_BLADE, -BLADE_Z, BLADE_Z, {
      mat: M_BLADE, cap: bladeEnd(a), wmat: { 5: M_HAZ, 6: M_STEEL, 7: M_STEEL, 8: M_STEEL, 9: M_STEEL, 10: M_STEEL, 11: M_DARK },
      wart: { 4: bladeHaz(), 5: bladeHaz(), 2: bladeWear(1), 1: bladeWear(2), 3: bladeWear(3) },
    });
    if (fromFront) teeth(); else { teeth(); push(); }
    if (a.thrust > 0.02) {
      for (const zc of [-40, 40]) {
        const x = PX(F, 66, -14, zc), y = PY(F, 66, -14, zc), d = a.thrustDir || [0, 1];
        thruster(ctx, x, y, d[0], d[1], 34 * F.kp, 4.6 * F.kp, a.thrust, st.t, zc, st.red);
      }
    }
    const sc = seamCol(a);
    if (sc) {
      const pts = [];
      for (const zc of [-BLADE_Z, BLADE_Z]) pts.push(PX(F, 65, -17, zc), PY(F, 65, -17, zc));
      seamLine(ctx, pts, a, Math.max(1, 1.2 * F.kp));
    }
  }
  function bladeEnd(a) {
    return (ctx, side, pass) => {
      if (pass) return;
      poly(ctx, C.st2, P_BLADE);
      poly(ctx, C.haz, [77, -29, 72, -30, 70.5, -27.5, 75, -26.5]);
      box(ctx, C.st4, 68, -16, 1.8, 1.8);
      void side; void a;
    };
  }
  function bladeHaz() {
    return (ctx, len, z0, z1) => {
      ctx.fillStyle = C.haz; ctx.fillRect(0, z0, len, z1 - z0);
      ctx.fillStyle = C.hazK;
      for (let w = z0 - 8; w < z1 + 8; w += 8) { poly(ctx, null, [0, w, len, w + 3, len, w + 6.6, 0, w + 3.6]); ctx.fill(); }
    };
  }
  function bladeWear(seed) {
    return (ctx, len, z0, z1) => {
      ctx.fillStyle = 'rgba(230,236,242,0.28)';
      for (let i = 0; i < 7; i++) { const w = z0 + (z1 - z0) * hash(seed, i, 2); ctx.fillRect(0, w, len, 0.7); }
      ctx.fillStyle = 'rgba(40,36,32,0.25)';
      for (let i = 0; i < 4; i++) { const w = z0 + (z1 - z0) * hash(seed, i, 7); ctx.fillRect(len * 0.2, w, len * 0.6, 2.2); }
    };
  }

  // ---- ARM GAUNTLET (sleeve along the stick + giant ripper bucket) ---------------------------------
  const P_MBUCKET = P_BUCKET.map((v, i) => v * 1.32 + (i % 2 === 0 ? -1.5 : 0));
  function drawGauntlet(ctx, V, st, PS, PBk, fl, a, ao, B) {
    // the sleeve: an octagonal armour tube from just past the elbow to the wrist
    const Fs = frm(V, PS, [0, 0, fl * 0.5]);
    // (ruling C10-N13 1.8) in a bone pass: the sleeve, the jaws and the giant bucket are B's bones
    const Z3 = [0, 0, 0], jawF = () => ({ m: qaM(V, PS, Z3, null, 1), w: null });
    const zA = 9, zB = Math.max(zA + 10, fl - 6);
    const collar = c01(a.clamp == null ? 1 : a.clamp);
    // collar clamps at the elbow end: four jaws that swing shut round the stick
    const jaws = [];
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * TAU + Math.PI / 4, open = (1 - collar) * 0.9;
      const Pj = poseMul(PS, mul3(rz3(ang), ry3(-open)), [Math.cos(ang) * 8.6, Math.sin(ang) * 8.6, zA]);
      jaws.push(Pj);
    }
    const drawJaws = () => qbBone(B + 'jaws', jawF, () => jaws.forEach((Pj) => prism(ctx, frm(V, Pj, [0, 0, -3]), [-1.5, -3.2, 3.5, -2.4, 3.5, 2.4, -1.5, 3.2], -7, 1, { mat: M_HAZ, ao, capMat: M_HAZ })));
    const endFace = facing(Fs, 0, 0, -1) > 0;
    if (!endFace) drawJaws();
    qbBone(B + 'sleeve', () => ({ m: qaM(V, PS, Z3, null, 1), w: Fs.p }), () => prism(ctx, Fs, ngonProf(8, 8.8, Math.PI / 8), zA, zB, {
      mat: M_STEEL, ao, cap: sleeveEnd(a), wart: sleeveBands(zB - zA),
    }));
    if (endFace) drawJaws();
    // the giant bucket (rides on the bucket's frame)
    const Fb = frm(V, PBk, [16, 0, 0]);
    qbBone(B + 'bucket', () => ({ m: qaM(V, PBk, Z3, null, 1), w: Fb.p }), () => {
      prism(ctx, Fb, P_MBUCKET, -10, 10, { mat: M_HAZ, ao, cap: megaBucketArt(a), wmat: { 6: M_DARK, 5: M_DARK } });
      const T = [-8, -4, 0, 4, 8].map((zc) => [PD(Fb, 38, 0, zc), zc]).sort((p, q) => p[0] - q[0]);
      for (const [, zc] of T) prism(ctx, Fb, [32, -3.2, 42.5, -1.5, 43, 2.2, 33, 3.6], zc - 1.6, zc + 1.6, { mat: M_CHROME, ao, capMat: M_CHROME });
    });
    if (a.thrust > 0.02) {
      const x = PX(Fs, 0, 0, zA), y = PY(Fs, 0, 0, zA), d = a.thrustDir || [0, 1];
      thruster(ctx, x, y, d[0], d[1], 30 * Fs.kp, 4 * Fs.kp, a.thrust, st.t, 9, st.red);
    }
    const sc = seamCol(a);
    if (sc) {
      const pts = [];
      for (let i = 0; i <= 8; i++) { const an = (i / 8) * TAU + Math.PI / 8; pts.push(PX(Fs, Math.cos(an) * 9, Math.sin(an) * 9, zA + 0.5), PY(Fs, Math.cos(an) * 9, Math.sin(an) * 9, zA + 0.5)); }
      seamLine(ctx, pts, a, Math.max(1, 1.1 * Fs.kp));
    }
  }
  function sleeveEnd(a) {
    return (ctx, side, pass) => {
      if (pass) return;
      ngon(ctx, C.st2, 0, 0, 8.8, 8.8, 8, Math.PI / 8);
      ngon(ctx, C.haz, 0, 0, 7.4, 7.4, 8, Math.PI / 8);
      ngon(ctx, '#15171b', 0, 0, 5.4, 5.4, 8, Math.PI / 8);
      box(ctx, C.st3, -4.6, -3.4, 9.2, 6.8);                // the forearm running through it
      box(ctx, C.st4, -4.6, -3.4, 9.2, 1.4);
      void side; void a;
    };
  }
  function sleeveBands(len) {
    const o = {};
    for (let i = 0; i < 8; i++) o[i] = (ctx, L, z0, z1) => {
      ctx.fillStyle = C.haz; ctx.fillRect(0, z0 + 1, L, 4.5); ctx.fillRect(0, z1 - 5.5, L, 4.5);
      if (i % 2 === 0) { ctx.fillStyle = C.hazK; ctx.fillRect(L * 0.3, z0 + 1, L * 0.3, 4.5); ctx.fillRect(L * 0.3, z1 - 5.5, L * 0.3, 4.5); }
      ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fillRect(0, z0 + 8, L * 0.35, len - 16);
      ctx.fillStyle = C.st4; ctx.fillRect(L * 0.45, (z0 + z1) / 2 - 0.9, 1.8, 1.8);
    };
    return o;
  }
  function megaBucketArt(a) {
    return (ctx, side, pass) => {
      if (pass) return;
      poly(ctx, C.haz, P_MBUCKET);
      poly(ctx, C.hazD, P_MBUCKET.slice(0, 2).concat([P_MBUCKET[10], P_MBUCKET[11], P_MBUCKET[8], P_MBUCKET[9], P_MBUCKET[6], P_MBUCKET[7], 30, 4.5, 11, 11]));
      poly(ctx, C.st0, [12, -8, 26, -7, 30, 1.3, 24, 9, 14, 4.5]);
      hazard(ctx, [-6.5, -10.5, 10.5, -16.5, 26, -13, 21, -6, 2, -3], -13, 32, -17, -3, 7, 2.8, C.hazK);
      box(ctx, C.st4, 2, -4, 2, 2); box(ctx, C.st4, 18, 10.5, 2, 2);
      void side; void a;
    };
  }

  // ---- MAW CROWN ---------------------------------------------------------------------------------
  // P: the crown's pose in the MAW frame (seated: spin about the axis, at the face plane)
  function drawCrown(ctx, V, st, Pc, a) {
    const items = [];
    const n = CROWN.n, da = TAU / n, h = da * 0.5;
    const c0 = Math.cos(-h), s0 = Math.sin(-h), c1 = Math.cos(h), s1 = Math.sin(h);
    const seg = [CROWN.rin * c0, CROWN.rin * s0, CROWN.rout * c0, CROWN.rout * s0, CROWN.rout * c1, CROWN.rout * s1, CROWN.rin * c1, CROWN.rin * s1];
    for (let i = 0; i < n; i++) {
      const Pi = poseMul(Pc, rz3(i * da), [0, 0, 0]);
      const Fi = frm(V, Pi, [(CROWN.rin + CROWN.rout) / 2, 0, 1]);
      items.push([Fi.D, () => prism(ctx, Fi, seg, CROWN.z0, CROWN.z1, { mat: M_STEEL, cap: crownSegArt(i, a), wmat: { 0: M_DARK, 1: M_HAZ, 2: M_DARK, 3: M_DARK } })]);
    }
    for (let j = 0; j < CROWN.teeth; j++) {
      const Pj = poseMul(Pc, rz3((j + 0.5) / CROWN.teeth * TAU), [0, 0, 0]);
      const Fj = frm(V, Pj, [CROWN.rout + 5, 0, 2]);
      items.push([Fj.D + 0.5, () => prism(ctx, Fj, [CROWN.rout - 1, -5.4, CROWN.rout + 7.5, -4.4, CROWN.rout + 11, -1.5, CROWN.rout + 11, 1.5, CROWN.rout + 7.5, 4.4, CROWN.rout - 1, 5.4], CROWN.z0 + 0.5, CROWN.z1 + 2.8, { mat: M_CHROME, capMat: M_CHROME })]);
    }
    // six clamp jaws behind the ring that bite down onto the drum as it locks
    const bite = c01(a.clamp == null ? 1 : a.clamp);
    for (let j = 0; j < 6; j++) {
      const ang = (j / 6) * TAU + 0.26;
      const r0 = lerp(31, 25.6, bite);
      const Pj = poseMul(Pc, rz3(ang), [0, 0, 0]);
      const Fj = frm(V, Pj, [r0, 0, -4]);
      items.push([Fj.D - 2, () => prism(ctx, Fj, [r0, -3.2, r0 + 6, -3.6, r0 + 6, 3.6, r0, 3.2], -7.5, CROWN.z0 + 0.2, { mat: M_HAZ, capMat: M_STEEL })]);
    }
    items.sort((p, q) => p[0] - q[0]);
    for (const it of items) it[1]();
    const sc = seamCol(a);
    if (sc) {
      const F = frm(V, Pc, [0, 0, CROWN.z1]);
      const pts = [];
      for (let i = 0; i <= 24; i++) { const an = (i / 24) * TAU; pts.push(PX(F, Math.cos(an) * CROWN.rin, Math.sin(an) * CROWN.rin, CROWN.z1), PY(F, Math.cos(an) * CROWN.rin, Math.sin(an) * CROWN.rin, CROWN.z1)); }
      seamLine(ctx, pts, a, Math.max(1, 1.3 * F.kp));
    }
    if (a.thrust > 0.02) {
      const F = frm(V, Pc, [0, 0, 0]);
      for (let j = 0; j < 3; j++) {
        const an = j / 3 * TAU + 0.5, x = PX(F, Math.cos(an) * 30, Math.sin(an) * 30, CROWN.z0), y = PY(F, Math.cos(an) * 30, Math.sin(an) * 30, CROWN.z0), d = a.thrustDir || [0, 1];
        thruster(ctx, x, y, d[0], d[1], 26 * F.kp, 3.6 * F.kp, a.thrust, st.t, j, st.red);
      }
    }
  }
  function crownSegArt(i, a) {
    return (ctx, side, pass) => {
      if (pass) return;
      const n = CROWN.n, h = TAU / n * 0.5;
      const c0 = Math.cos(-h), s0 = Math.sin(-h), c1 = Math.cos(h), s1 = Math.sin(h);
      const P = [CROWN.rin * c0, CROWN.rin * s0, CROWN.rout * c0, CROWN.rout * s0, CROWN.rout * c1, CROWN.rout * s1, CROWN.rin * c1, CROWN.rin * s1];
      if (side > 0) {
        poly(ctx, C.haz, P);
        if (i % 2 === 0) poly(ctx, C.hazK, [CROWN.rin * c0 + 1, CROWN.rin * s0 + 0.4, CROWN.rout * c0, CROWN.rout * s0 + 1.5, CROWN.rout * c1, CROWN.rout * s1 - 1.2, CROWN.rin * c1 + 1, CROWN.rin * s1 - 2.4]);
        box(ctx, C.st4, (CROWN.rin + CROWN.rout) / 2 - 0.9, -0.9, 1.8, 1.8);
      } else {
        poly(ctx, C.st2, P);
      }
      void a;
    };
  }

  // ---- UPLINK MAST + DISH ------------------------------------------------------------------------
  // a.ext 0..1 telescopes the mast; a.petals 0..1 unfolds the dish; a.aim 0..1 tips it to the sky
  function drawMast(ctx, V, st, P, a) {
    const PM = poseMul(P, UPF, [MAST.x, MAST.y, 0]);       // local z = up
    const e = c01(a.ext == null ? 1 : a.ext);
    const items = [];
    const sq = (r) => [-r, -r, r, -r, r, r, -r, r];
    const Fb = frm(V, PM, [0, 0, 5]);
    items.push(() => prism(ctx, Fb, sq(9), 0, 9, { mat: M_STEEL, wart: mastBase(), capMat: M_DARK }));
    const top1 = 9 + lerp(8, 22, e), top2 = top1 + lerp(4, 16, e);
    items.push(() => prism(ctx, frm(V, PM, [0, 0, (9 + top1) / 2]), sq(5.6), 9, top1, { mat: M_STEEL, wart: lattice(5.6 * 2), capMat: M_STEEL }));
    items.push(() => prism(ctx, frm(V, PM, [0, 0, (top1 + top2) / 2]), sq(3.8), top1, top2, { mat: M_SHELL, wart: lattice(3.8 * 2), capMat: M_STEEL }));
    for (const f of items) f();
    // the dish: eight petals on a hub, tipped forward and up
    const aim = lerp(0.62, 0.95, c01(a.aim || 0));
    const PD0 = poseMul(PM, ry3(-aim), [0, 0, top2 + 2]);
    // (ruling C10-N13 1.8) in a bone pass the dish (hub, petals, horn) is its own bone
    const { hx, hy } = qbBone('body_dish', () => ({ m: qaM(V, PD0, [0, 0, 0], null, 1), w: null }), () => drawDish(ctx, V, st, a, PD0));
    if (a.thrust > 0.02) {
      for (const sx of [-1, 1]) {
        const x = PX(Fb, sx * 9, 0, 1), y = PY(Fb, sx * 9, 0, 1), d = a.thrustDir || [0, 1];
        thruster(ctx, x, y, d[0], d[1], 34 * Fb.kp, 4.2 * Fb.kp, a.thrust, st.t, sx, st.red);
      }
    }
    const sc = seamCol(a);
    if (sc) {
      const pts = [];
      for (const [x, y] of [[-9, -9], [9, -9], [9, 9], [-9, 9], [-9, -9]]) pts.push(PX(Fb, x, y, 0.5), PY(Fb, x, y, 0.5));
      seamLine(ctx, pts, a, Math.max(1, 1.1 * Fb.kp));
    }
    return { hx, hy, PD0 };
  }
  // the dish: its hub, eight petals and the feed horn, on PD0; answers the horn's tip
  function drawDish(ctx, V, st, a, PD0) {
    const fold = lerp(1.38, 0.38, ease(c01(a.petals == null ? 1 : a.petals)));
    const Fh = frm(V, PD0, [0, 0, 0]);
    prism(ctx, Fh, ngonProf(8, 4.4, 0), -3, 1.5, { mat: M_STEEL, capMat: M_SHELL });
    const petals = [];
    for (let i = 0; i < 8; i++) {
      const ang = (i + 0.5) / 8 * TAU, Rr = mul3(rz3(ang), ry3(fold));
      const Pp = poseMul(PD0, Rr, ap3(rz3(ang), 3.4, 0, 0));
      const Fp = frm(V, Pp, [9, 0, 0]);
      petals.push([Fp.D, Fp, i]);
    }
    petals.sort((p, q) => p[0] - q[0]);
    for (const [, Fp, i] of petals) prism(ctx, Fp, [0, -1.5, 19, -7.6, 19, 7.6, 0, 1.5], -0.8, 0.8, { mat: M_SHELL, cap: petalArt(i) });
    // feed horn on three struts
    const open = ease(c01(a.petals == null ? 1 : a.petals));
    const hz = lerp(6, 17, open);
    const hx = PX(Fh, 0, 0, hz), hy = PY(Fh, 0, 0, hz);
    ctx.lineCap = 'round';
    for (let j = 0; j < 3; j++) {
      const an = j / 3 * TAU + 0.3, rr = lerp(4, 15, open), zz = lerp(2, 5, open);
      line(ctx, C.st3, Math.max(1, 1.1 * Fh.kp), [PX(Fh, Math.cos(an) * rr, Math.sin(an) * rr, zz), PY(Fh, Math.cos(an) * rr, Math.sin(an) * rr, zz), hx, hy]);
    }
    const hs = 3.2 * Fh.kp;
    box(ctx, C.st2, hx - hs / 2, hy - hs / 2, hs, hs);
    const ch = c01(a.charge || 0), pw = Math.max(c01(a.power || 0) * 0.6, ch);
    if (pw > 0.01 || a.power) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      glow(ctx, hx, hy, (8 + ch * 16) * Fh.kp, [120, 240, 255], (st.red ? 0.35 : 0.3 + 0.15 * Math.sin(st.t * 5)) * (0.4 + pw));
      ctx.restore();
      box(ctx, rgba([150, 245, 255], 0.95), hx - hs * 0.3, hy - hs * 0.3, hs * 0.6, hs * 0.6);
    }
    return { hx, hy };
  }
  function mastBase() {
    return (ctx, L, z0, z1) => {
      ctx.fillStyle = C.haz; ctx.fillRect(0, z0, L, z1 - z0);
      ctx.fillStyle = C.hazK;
      for (let s = -8; s < L + 8; s += 6) { poly(ctx, null, [s, z0, s + 2.6, z0, s + 2.6 + (z1 - z0) * 0.6, z1, s + (z1 - z0) * 0.6, z1]); ctx.fill(); }
    };
  }
  function lattice(wd) {
    return (ctx, L, z0, z1) => {
      ctx.strokeStyle = 'rgba(10,12,16,0.75)'; ctx.lineWidth = Math.max(0.5, wd * 0.08);
      const step = Math.max(4, wd * 1.1);
      ctx.beginPath();
      for (let z = z0; z < z1 - 0.5; z += step) { const zz = Math.min(z1, z + step); ctx.moveTo(0.6, z); ctx.lineTo(L - 0.6, zz); ctx.moveTo(L - 0.6, z); ctx.lineTo(0.6, zz); }
      ctx.stroke();
      ctx.fillStyle = 'rgba(10,12,16,0.75)';
      ctx.fillRect(0, z0, Math.max(0.6, wd * 0.1), z1 - z0); ctx.fillRect(L - Math.max(0.6, wd * 0.1), z0, Math.max(0.6, wd * 0.1), z1 - z0);
    };
  }
  function petalArt(i) {
    return (ctx, side, pass) => {
      if (pass) return;
      if (side > 0) {
        poly(ctx, C.shellL, [0, -1.5, 19, -7.6, 19, 7.6, 0, 1.5]);
        poly(ctx, C.shellD, [9, -4.4, 19, -7.6, 19, -5.8, 9, -3]);
        box(ctx, C.haz, 16.5, -7.4, 2.5, 14.8);
        box(ctx, 'rgba(60,60,64,0.3)', 6, -0.5, 13, 1);
      } else {
        poly(ctx, C.st3, [0, -1.5, 19, -7.6, 19, 7.6, 0, 1.5]);
        box(ctx, C.st2, 2, -0.8, 16, 1.6);
      }
      void i;
    };
  }

  // ---- HELMET (armoured cab cage) -------------------------------------------------------------------
  function drawHelm(ctx, V, st, P, a) {
    const F = frm(V, P, [-3, -97, 0]);
    prism(ctx, F, P_HELM, -HELM_Z, HELM_Z, { mat: M_SHELL, cap: helmArt(st, a), gloss: 1, wmat: { 3: M_INNER, 1: M_SHELL }, wart: { 2: helmVisor(st, a) } });
    // two crest fins and four floodlights on the roof
    for (const zc of [-HELM_Z + 3, HELM_Z - 3]) {
      prism(ctx, frm(V, P, [-22, -112, zc]), [-28, -107.5, -16, -107.5, -24, -119], zc - 1.6, zc + 1.6, { mat: M_HAZ, capMat: M_HAZ });
    }
    const order = HLAMP_Z.map((z, i) => [PD(F, 3, -111, z), z, i]).sort((p, q) => p[0] - q[0]);
    for (const [, z, i] of order) prism(ctx, frm(V, P, [3, -111, z]), P_HLAMP, z - 3.4, z + 3.4, { mat: M_STEEL, wart: { 1: megaLampArt(st, a, i) } });
    if (a.thrust > 0.02) {
      for (const zc of [-14, 14]) {
        const x = PX(F, -20, -86, zc), y = PY(F, -20, -86, zc), d = a.thrustDir || [0, 1];
        thruster(ctx, x, y, d[0], d[1], 30 * F.kp, 4 * F.kp, a.thrust, st.t, zc, st.red);
      }
    }
    return F;
  }
  function helmArt(st, a) {
    return (ctx, side, pass) => {
      if (pass === 1) { seamLine(ctx, [-30, -85, -26, -108, 9, -108, 23, -85], a, 1.2); return; }
      poly(ctx, C.shell, P_HELM);
      poly(ctx, C.shellL, [-26, -108, 9, -108, 10.6, -104.5, -26.6, -104.5]);
      const band = [-29.2, -92, 19.4, -92, 23, -85, -30, -85];
      poly(ctx, C.haz, band); hazard(ctx, band, -36, 28, -92, -85, 7, 3, C.hazK);
      poly(ctx, C.st2, [-21, -103, 2, -103, 6, -96, -21, -96]);
      for (let i = 0; i < 5; i++) box(ctx, C.st0, -19 + i * 4.6, -101.5, 2.4, 4);
      grime(ctx, -24, -104, 30, 6, 91, 6, 1, 0.3, C.dust1, C.dust2);
      for (const [x, y] of [[-27, -100], [-27, -89], [17, -89], [5, -106]]) box(ctx, C.st3, x, y, 1.8, 1.8);
      void side; void st;
    };
  }
  function helmVisor(st, a) {
    return (ctx, len, z0, z1) => {
      const on = c01(a.eyes == null ? 1 : a.eyes), fl = flickerOf(st);
      poly(ctx, C.st1, [4, -17, 15, -17.5, 15, 17.5, 4, 17]);
      // the slit: a chevron of light, dark until the eyes open
      const g = [[90, 60, 120], MEGA_VIS];
      const col = [lerp(g[0][0], g[1][0], on), lerp(g[0][1], g[1][1], on), lerp(g[0][2], g[1][2], on)].map(Math.round);
      poly(ctx, rgba(col, (0.5 + 0.5 * on) * fl), [7.2, -14, 10.8, -15, 12.6, 0, 10.8, 15, 7.2, 14, 9, 0]);
      if (on > 0.05) poly(ctx, rgba([255, 240, 255], 0.7 * on * fl), [8.4, -9, 10, -9.6, 11, 0, 10, 9.6, 8.4, 9, 9.4, 0]);
      for (const w of [-19, 19]) box(ctx, C.st4, 19, w - 0.9, 1.8, 1.8);
      void len; void z0; void z1;
    };
  }
  function megaLampArt(st, a, i) {
    return (ctx, len, z0, z1) => {
      const on = c01(a.lamps == null ? 1 : a.lamps) * flickerOf(st);
      box(ctx, rgba([255, 240, 192], 0.25 + 0.7 * on), 0.6, z0 + 0.6, len - 1.2, z1 - z0 - 1.2);
      box(ctx, rgba([255, 255, 240], 0.7 * on), 1, z0 + 1, (len - 2) * 0.5, (z1 - z0) * 0.35);
      void i;
    };
  }

  // =====================================================================================
  // THE SUIT: per part { mode: 'off' | 'slot' (seated or nearly) | 'free' (flying), P (pose,
  // null = seated), clamp, heat, power, thrust, thrustDir ...}. In 'slot' mode a part draws in
  // its body slot; in 'free' mode it is an extra drawable sorted by its own depth.
  // =====================================================================================
  const SUIT_PARTS = ['podP', 'podM', 'blade', 'gauntP', 'gauntM', 'crown', 'mast', 'helm'];
  function seatedSuit(power) {
    const o = {};
    for (const k of SUIT_PARTS) o[k] = { mode: 'slot', P: null, clamp: 1, heat: 0, power: power == null ? 1 : power, thrust: 0, ext: 1, petals: 1, eyes: 1, lamps: 1 };
    return o;
  }
  // draws one part wherever it is; returns nothing. g: geometry context (arm geoms, maw ext)
  function drawSuitPart(ctx, V, st, name, A, g) {
    const P = A.P || pose();
    if (name === 'podP' || name === 'podM') drawPod(ctx, V, st, P, name === 'podP' ? 1 : -1, A);
    else if (name === 'blade') drawBlade(ctx, V, st, P, A);
    else if (name === 'mast') st.dish = drawMast(ctx, V, st, P, A);
    else if (name === 'helm') drawHelm(ctx, V, st, P, A);
    else if (name === 'crown') {
      const seat = poseMul(pose(ALONG_X, [MAW.x, MAW.y, 0]), rz3(A.spin || 0), [0, 0, MAW.hl + g.ext]);
      const Pc = A.P ? poseMul(A.P, seat.R, seat.T) : seat;
      qbBone('body_crown', () => ({ m: qaM(V, Pc, [0, 0, 0], null, 1), w: null }), () => drawCrown(ctx, V, st, Pc, A));
    } else if (name === 'gauntP' || name === 'gauntM') {
      const G = g.arms[name === 'gauntP' ? 1 : -1];
      if (!G) return;
      const rel = poseMul(poseInv(G.PS), G.PB.R, G.PB.T);         // bucket relative to the sleeve
      const PS = A.P ? poseMul(A.P, G.PS.R, G.PS.T) : G.PS;
      drawGauntlet(ctx, V, st, PS, poseMul(PS, rel.R, rel.T), G.fl, A, A.ao == null ? 1 : A.ao, name === 'gauntP' ? 'armR_' : 'armL_');
    }
  }
  // the suit hook for rigList: pushes seated parts into their slots and dresses the arms
  function makeSuit(ctx, V, st, S, g) {
    const near = V.near;
    const slotOf = { podP: near > 0 ? 'near-low' : 'far-low', podM: near > 0 ? 'far-low' : 'near-low', mast: 'after-hopper', helm: 'after-cab', crown: 'after-maw', blade: 'after-maw' };
    return {
      noJets: S.podP.mode !== 'off' && S.podM.mode !== 'off' && S.podP.mode === 'slot' && S.podM.mode === 'slot',
      slot(name, list) {
        for (const k of ['blade', 'crown', 'podP', 'podM', 'mast', 'helm']) {
          if (slotOf[k] !== name || S[k].mode !== 'slot') continue;
          list.push({ name: k, fn: () => drawSuitPart(ctx, V, st, k, S[k], g) });
        }
      },
      arm(sgn) {
        const k = sgn > 0 ? 'gauntP' : 'gauntM', A = S[k];
        if (A.mode !== 'slot') return null;
        return {
          hideBucket: true,
          items: () => [[0, 4, () => drawSuitPart(ctx, V, st, k, Object.assign({}, A, { ao: 0.74 + 0.26 * c01((sgn * Math.cos(V.yaw) + 1) / 2) }), g)]],
        };
      },
    };
  }
  // the geometry the suit needs before the rig is drawn: arm frames (with sway) and the maw
  function suitGeom(s, V, st) {
    const pz = Array.isArray(s.arms) ? s.arms : actPose(s);
    const sway = st.red ? 0.4 : 1, swayPh = st.t * 1.7, spread = c01(s.spread || 0);
    const arms = {};
    for (const sgn of [1, -1]) {
      const d = sgn === V.near ? 0 : 1.3;
      arms[sgn] = armGeom(sgn, [pz[0] + Math.sin(swayPh + d) * 2.2 * sway, pz[1] + Math.cos(swayPh * 0.8 + d * 0.85) * 2 * sway, pz[2]], spread);
    }
    return { arms, ext: s.mawExt || 0 };
  }

  // ---- the mega form, assembled ----------------------------------------------------------------------
  function megaH(s) { return LADDER.mega * (s.u || 30) * (s.scale || 1); }
  // the mega's guard: both gauntlets raised high and wide like fists, so the crown and maw, the
  // weak spot, the blade and the dish all stay in clear view (the arms splay out with the spread)
  const MEGA_ARMS = [84, -126, -0.45], MEGA_SPREAD = 0.85;
  const MEGA_ROAR = [60, -134, -0.65];           // fists to the sky: the surge, and calling the drill
  function primeState(s) {
    return Object.assign({ spread: MEGA_SPREAD, browLift: 0.62, mawExt: 8, noLamps: true, hopperEmpty: true, visCol: MEGA_VIS, mega: true }, s, { arms: s.arms || MEGA_ARMS.slice() });
  }
  function drawPrime(ctx, s, extra) {
    if (!ctx || !s) return null;
    const sp = primeState(s);
    const H = megaH(s);
    const V0 = viewOf(sp, H), st0 = stateOf(sp, H);
    const S = (extra && extra.S) || seatedSuit(1);
    const crownSpin = -(s.t || 0) * (s.reduced ? 0.5 : 1.3) * (s.crownRate || 1);
    if (S.crown && S.crown.spin == null) S.crown.spin = crownSpin;
    if (S.mast) { S.mast.aim = c01(s.charge || 0); S.mast.charge = c01(s.charge || 0); }
    const g = suitGeom(sp, V0, st0);
    const res = drawBoss(ctx, sp, {
      H, suit: null, extras: extra && extra.extras,
      // in a bone pass the suit draws through the pass's router, as the rig does (qaBones)
      suitFn: (V, st) => makeSuit(QB !== null ? QB.router : ctx, V, st, S, g),
    });
    return res;
  }
  function coreAtMega(s) {
    const sp = primeState(s);
    const H = megaH(s), V = viewOf(sp, H);
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }
  // the dish's feed horn (where the Orbital Drill uplink leaves)
  function dishAtMega(s) {
    const sp = primeState(s), H = megaH(s), V = viewOf(sp, H);
    const aim = lerp(0.62, 0.95, c01(s.charge || 0));
    const PM = poseMul(pose(), UPF, [MAST.x, MAST.y, 0]);
    const top2 = 9 + 22 + 16;
    const PD0 = poseMul(PM, ry3(-aim), [0, 0, top2 + 2]);
    const F = frm(V, PD0, [0, 0, 0]);
    return { x: PX(F, 0, 0, 17), y: PY(F, 0, 0, 17) };
  }

  // =====================================================================================
  // MINION: DRILLER -- a small drill drone of Cratermaw's own kind, built from the same 3D
  // parts: an extruded carapace, a real faceted drill cone that spins about its axis (its
  // spiral bands are painted on the facets, so they turn with it), legs splayed out to both
  // sides in their own planes. (design units: 100 = the driller's height, 1.0 tank height)
  // =====================================================================================
  const P_DCARA = [-46, -30, -49, -50, -40, -70, -18, -82, 6, -80, 18, -70, 17, -28];
  const DRILL_HIPS = [[-30, -40], [-8, -42], [12, -40]];
  const DRILL_REACH = [-22, -2, 18];
  function drillerH(s) { return MINION_H * (s.u || 30) * (s.scale || 1); }
  // a faceted cone along local z (base radius R at z 0, apex at z L), drawn in frame F
  function drawCone(ctx, F, R, L, ao, cols) {
    const n = 12, rows = 3, vis = [];
    const nz = R / L, nl = Math.hypot(1, nz);
    for (let i = 0; i < n; i++) {
      const a = (i + 0.5) / n * TAU, nx = Math.cos(a) / nl, ny = Math.sin(a) / nl;
      if (facing(F, nx, ny, nz / nl) <= 0.004) continue;
      vis.push([PD(F, Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, L * 0.5), i, nx, ny]);
    }
    vis.sort((p, q) => p[0] - q[0]);
    ctx.lineJoin = 'round'; ctx.lineWidth = 0.8;
    for (const [, i, nx, ny] of vis) {
      const a0 = i / n * TAU, a1 = (i + 1) / n * TAU;
      const L0 = lit(F, nx, ny, nz / nl), v = L0.v, rr = L0.r;
      for (let r = 0; r < rows; r++) {
        const z0 = L * r / rows, z1 = L * (r + 1) / rows, r0 = R * (1 - r / rows), r1 = R * (1 - (r + 1) / rows);
        const m = (i + r) % 3 === 0 ? (cols ? cols[0] : M_CHROME) : (cols ? cols[1] : M_STEEL);
        const col = shade(m, v, rr, ao);
        ctx.beginPath();
        ctx.moveTo(PX(F, Math.cos(a0) * r0, Math.sin(a0) * r0, z0), PY(F, Math.cos(a0) * r0, Math.sin(a0) * r0, z0));
        ctx.lineTo(PX(F, Math.cos(a1) * r0, Math.sin(a1) * r0, z0), PY(F, Math.cos(a1) * r0, Math.sin(a1) * r0, z0));
        ctx.lineTo(PX(F, Math.cos(a1) * r1, Math.sin(a1) * r1, z1), PY(F, Math.cos(a1) * r1, Math.sin(a1) * r1, z1));
        if (r1 > 0.01) ctx.lineTo(PX(F, Math.cos(a0) * r1, Math.sin(a0) * r1, z1), PY(F, Math.cos(a0) * r1, Math.sin(a0) * r1, z1));
        ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = col; ctx.stroke();
      }
    }
    if (facing(F, 0, 0, -1) > 0.01) {          // the base, seen from behind
      ctx.save(); onCap(ctx, F, 0); ngon(ctx, C.st1, 0, 0, R, R, n, 0); ctx.restore();
    }
  }
  function drillerArt(st) {
    return (ctx, side, pass) => {
      if (pass === 1) {
        // the eye glows on both flanks
        poly(ctx, rgba(st.vis, 0.9), [1, -71, 12, -69.6, 13, -66, 1, -67]);
        ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, 8, -68, 11, st.vis, 0.35); ctx.restore();
        return;
      }
      poly(ctx, C.shell, P_DCARA);
      poly(ctx, C.shellL, [-40, -70, -18, -82, 6, -80, 18, -70, 14, -68, 4, -76, -17, -78, -37, -67]);
      poly(ctx, C.shellD, [-46, -30, -48, -42, 17, -42, 17, -28]);
      const band = [-48, -52, 17.5, -52, 17.5, -45, -47.6, -45];
      poly(ctx, C.haz, band);
      hazard(ctx, band, -54, 24, -52, -45, 8, 3.2, C.hazK);
      grime(ctx, -38, -74, 40, 16, 41, 6, 2, 0.4, C.dust1, C.dust2);
      ctx.fillStyle = 'rgba(52,57,65,0.5)'; ctx.fillRect(-16, -80, 1.2, 28); ctx.fillRect(-34, -68, 1.2, 16);
      poly(ctx, C.glass, [-2, -74, 13, -72, 15, -63, -2, -64]);
      if (st.hp < 0.5) { line(ctx, C.st1, 1.3, [-26, -74, -22, -66, -26, -58]); line(ctx, C.st1, 1, [0, -80, -3, -74]); }
      void side;
    };
  }
  function drawDriller(ctx, s) {
    if (!ctx || !s) return;
    const H = drillerH(s), t = s.t || 0, red = !!s.reduced;
    const act = s.act || 'move', hp = c01(s.hp == null ? 1 : s.hp);
    const yaw = yawOf(s);
    const alt = s.alt || 0;
    const V = mkView(s.x, s.groundY - alt, H / 100, yaw, s.pitch || 0, 0, 1, null);
    const spdK = red ? 0.6 : 1;
    const gait = (typeof s.gait === 'number' ? s.gait : t * (act === 'move' ? 9 : act === 'attack' ? 2.5 : 1.2)) * spdK;
    const drillSpin = t * (act === 'attack' ? 26 : act === 'move' ? 12 : 5) * spdK;
    const vis = VISOR[s.phase === 3 ? 3 : s.phase === 2 ? 2 : 1];
    const st = { t, red, hp, vis, stage: 0 };
    // contact shadow on the ground plane
    const Vg = mkView(s.x, s.groundY, H / 100, yaw, 0, 0, 1, null);
    softShadow(ctx, frm(Vg, pose(), [0, 0, 0]), -10, 0, 0, 62, 40, 0.42 * c01(1 - alt / (H * 3)));
    const bodyBob = act === 'move' && !red ? Math.abs(Math.sin(gait)) * -2.4 : 0;
    const Pb = pose(null, [0, bodyBob, 0]);
    const near = V.near;
    const legs = (sgn) => {
      const far = sgn !== near;
      const items = [];
      for (let j = 0; j < 3; j++) {
        const phs = gait + (j % 2 ? Math.PI : 0) + (sgn > 0 ? 0 : Math.PI);
        const hip = [DRILL_HIPS[j][0], DRILL_HIPS[j][1] + bodyBob];
        const foot = [DRILL_HIPS[j][0] + DRILL_REACH[j] + 9 * Math.sin(phs), -Math.max(0, Math.cos(phs)) * 9 * (act === 'move' ? 1 : 0.2)];
        // the leg's own plane, splayed out from the hip
        const PL = pose(rx3(sgn * 0.42), [0, -40, sgn * 17]);
        const hipL = [hip[0], hip[1] + 40], footL = [foot[0], (foot[1] + 40) / Math.cos(0.42)];
        const J = ik(hipL[0], hipL[1], footL[0], footL[1], 30, 46, true);
        const F = frm(V, PL, [J.ex, J.ey, 0]);
        items.push([F.D, () => {
          const ao = far ? 0.78 : 1;
          prism(ctx, F, taperPts(hipL[0], hipL[1], J.ex, J.ey, 5.2, 4.2), -2.6, 2.6, { mat: M_STEEL, ao });
          prism(ctx, F, taperPts(J.ex, J.ey, J.wx, J.wy, 4.0, 1.6), -2.2, 2.2, { mat: M_STEEL, ao, capMat: M_STEEL });
          prism(ctx, frm(V, poseMul(PL, null, [J.ex, J.ey, 0]), [0, 0, 0]), ngonProf(8, 4.6, Math.PI / 8), -3.2, 3.2, {
            mat: M_DARK, ao, cap: (c, side, pass) => { if (pass) return; ngon(c, C.st1, 0, 0, 4.6, 4.6, 8, Math.PI / 8); box(c, far ? C.hazD : C.haz, -2, -2, 4, 4); },
          });
        }]);
      }
      items.sort((p, q) => p[0] - q[0]);
      for (const it of items) it[1]();
    };
    legs(-near);
    // drill cone (spinning about its own axis) + collar
    const Pc = poseMul(pose(ALONG_X, [22, -50 + bodyBob, 0]), rz3(drillSpin), [0, 0, 0]);
    const Fc = frm(V, Pc, [0, 0, 26]);
    const coneFirst = facing(Fc, 0, 0, 1) < 0;        // seen from behind: cone before the body
    const cone = () => {
      drawCone(ctx, Fc, 23, 54, 1);
      if (act === 'attack') {
        const tx = PX(Fc, 0, 0, 54), ty = PY(Fc, 0, 0, 54);
        ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, tx, ty, 12 * Fc.kp, [255, 170, 70], 0.5); ctx.restore();
      }
    };
    if (coneFirst) cone();
    const Fk = frm(V, Pb, [-14, -55, 0]);
    prism(ctx, frm(V, Pb, [-14, -28, 0]), [-44, -31, 16, -31, 14, -25, -40, -25], -13, 13, { mat: M_DARK });
    prism(ctx, Fk, P_DCARA, -17, 17, { mat: M_SHELL, cap: drillerArt(st), gloss: 0.8 });
    // tail light + antenna stub
    const ax = PX(Fk, -30, -80, -6), ay = PY(Fk, -30, -80, -6), bx = PX(Fk, -34, -92, -6), by = PY(Fk, -34, -92, -6);
    ctx.lineCap = 'round'; line(ctx, C.st3, Math.max(1, 1.4 * Fk.kp), [ax, ay, bx, by]);
    const bs = 4 * Fk.kp; box(ctx, frac(t * 1.3) < 0.5 || red ? C.haz : '#7a3a10', bx - bs / 2, by - bs, bs, bs * 0.85);
    // collar drum (hazard ring) at the cone's base
    prism(ctx, frm(V, poseMul(pose(ALONG_X, [19.5, -50 + bodyBob, 0]), null, null), [0, 0, 0]), ngonProf(14, 26, 0), -4.5, 4.5, {
      mat: M_HAZ, cap: (c, side, pass) => { if (pass) return; ngon(c, C.haz, 0, 0, 26, 26, 14, 0); ngon(c, C.st1, 0, 0, 19, 19, 14, 0); },
      wart: (() => { const o = {}; for (let i = 0; i < 14; i++) o[i] = (c, len) => { if (i % 2) { c.fillStyle = C.hazK; poly(c, null, [len * 0.2, 4.5, len * 0.55, -4.5, len * 0.85, -4.5, len * 0.5, 4.5]); c.fill(); } }; return o; })(),
    });
    if (!coneFirst) cone();
    legs(near);
    if (act === 'attack' && !red) {
      const tx = PX(Fc, 0, 0, 54), ty = PY(Fc, 0, 0, 54);
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 6; i++) {
        const a = frac(t * 4 + i / 6), ang = Math.PI + (hash(Math.floor(t * 4 + i / 6), i) - 0.5) * 2.4;
        const dx = Math.cos(ang) * (yaw > Math.PI / 2 ? -1 : 1), dy = Math.sin(ang);
        ctx.strokeStyle = `rgba(255,${210 - i * 12},90,${(1 - a).toFixed(3)})`; ctx.lineWidth = Math.max(1, 1.6 * Fc.kp);
        ctx.beginPath(); ctx.moveTo(tx - dx * a * 20 * Fc.kp, ty + dy * a * 22 * Fc.kp); ctx.lineTo(tx - dx * (a * 20 + 6) * Fc.kp, ty + dy * (a * 22 + 5) * Fc.kp); ctx.stroke();
      }
      ctx.restore();
    }
  }
  // A downed driller's wreckage: the cone and two legs tumble through depth (perspective
  // grows them as they come toward us), bounce once and settle. a = age in s.
  function drillerWreck(ctx, W, x, gy, a, seed, face) {
    if (!(a >= 0) || a > 2.2) return;
    const u = W.u, H = drillerH({ u }), k = H / 100;
    const f = face || -1, yaw = f > 0 ? TH0 : Math.PI - TH0;
    const V = mkView(x, gy, k, yaw, 0, 0, 1, null);
    const al = a > 1.6 ? 1 - (a - 1.6) / 0.6 : 1;
    const pieces = [
      { c: [40, -50, 0], v: [70, -230, 150], spin: [6, 3, 9], kind: 'cone' },
      { c: [-20, -40, 16], v: [-90, -190, 210], spin: [9, -4, 6], kind: 'leg' },
      { c: [0, -40, -16], v: [30, -260, -120], spin: [-7, 5, -8], kind: 'leg' },
      { c: [-10, -60, 0], v: [-40, -210, 60], spin: [4, 7, -3], kind: 'plate' },
    ];
    const g = 520, tt = Math.min(a, 1.4);
    const items = [];
    for (const p of pieces) {
      let px = p.c[0] + p.v[0] * tt, py = p.c[1] + p.v[1] * tt + 0.5 * g * tt * tt, pz = p.c[2] + p.v[2] * tt;
      let land = 1;
      if (py > -6) { py = -6; land = 0.25; }
      const R = eul3(p.spin[0] * tt * land + seed, p.spin[1] * tt * land, p.spin[2] * tt * land);
      const P = pose(R, [px, py, pz]);
      const F = frm(V, P, [0, 0, 0]);
      items.push([F.D, () => {
        ctx.save(); ctx.globalAlpha = al;
        if (p.kind === 'cone') { const Fc = frm(V, poseMul(P, ALONG_X, [-20, 0, 0]), [0, 0, 20]); drawCone(ctx, Fc, 18, 40, 1); }
        else if (p.kind === 'leg') prism(ctx, F, taperPts(-18, 0, 18, 6, 4.6, 2), -2.4, 2.4, { mat: M_STEEL, capMat: M_STEEL });
        else prism(ctx, F, [-14, -6, 14, -8, 12, 6, -12, 5], -1.6, 1.6, { mat: M_SHELL, cap: (c, side, pass) => { if (!pass) { poly(c, C.shell, [-14, -6, 14, -8, 12, 6, -12, 5]); box(c, C.haz, -12, 1, 24, 3); } } });
        ctx.restore();
      }]);
    }
    items.sort((p, q) => p[0] - q[0]);
    for (const it of items) it[1]();
  }
  // ======================================================================================
  // SCENES -- self-contained animated demos. Everything is a pure function of the loop
  // time tau, so the loop is seamless and any frame can be shot on demand.
  // ======================================================================================
  const SKIN_ORDER = ['olive', 'desert', 'jungle', 'midnight', 'arctic', 'gold'];
  const SEATS = ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a', '#54c8ff', '#ff6b6b'];

  function groundFn(w, h, o) {
    const user = o && typeof o.ground === 'function' ? o.ground : null;
    return (x) => {
      if (user) {
        const v = +user(clamp(x / w, 0, 1));
        if (isFinite(v)) return v <= 1.5 ? v * h : v;
      }
      const f = x / w;
      return h * (0.83 + 0.008 * Math.sin(f * 9.3 + 0.6) + 0.005 * Math.sin(f * 23.1 + 2.1) - 0.03 * Math.exp(-Math.pow((f - 0.5) / 0.15, 2)));
    };
  }
  function neutralStage(ctx, w, h, G) {
    const bands = ['#0a0e18', '#0c111d', '#0e1423', '#111829', '#141c30'];
    const bh = (h * 0.86) / bands.length;
    box(ctx, '#0a0e18', 0, 0, w, h);
    for (let i = 0; i < bands.length; i++) box(ctx, bands[i], 0, Math.floor(i * bh), w, Math.ceil(bh) + 1);
    const layer = (d0, col) => {
      ctx.beginPath(); ctx.moveTo(0, h + 2);
      for (let x = 0; x <= w + 4; x += 4) ctx.lineTo(x, G(x) + d0);
      ctx.lineTo(w + 4, h + 2); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    };
    layer(0, '#3a3f4a'); layer(Math.max(3, h * 0.012), '#2c3039'); layer(Math.max(9, h * 0.045), '#22252d'); layer(Math.max(20, h * 0.11), '#1a1d23');
    ctx.strokeStyle = 'rgba(150,160,180,0.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); for (let x = 0; x <= w + 4; x += 4) { const y = G(x) + 0.5; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke();
  }

  // ---- event ages with loop wrap ----
  function ageOf(W, te, life) {
    const a = W.tau - te; if (a >= 0 && a < life) return a;
    const b = W.tau + W.P - te; if (b >= 0 && b < life) return b;
    const c = W.tau - W.P - te; if (c >= 0 && c < life) return c;
    return -1;
  }
  // keyframed scalar: [[tau, v], ...] smoothstep between, holds at the ends
  function keyed(m, tau) {
    if (tau <= m[0][0]) return m[0][1];
    for (let i = 0; i < m.length - 1; i++) if (tau < m[i + 1][0]) return lerp(m[i][1], m[i + 1][1], ease((tau - m[i][0]) / (m[i + 1][0] - m[i][0])));
    return m[m.length - 1][1];
  }

  // ---- FX primitives (each draws one event at age a) ----
  function fxSparks(ctx, x, y, a, seed, n, spd, life, dirA, spread, g, lw, warm) {
    if (!(a >= 0)) return;
    ctx.save(); ctx.lineCap = 'butt';   // drawn over, not screened: overlapping sparks never sum to pure white
    for (let i = 0; i < n; i++) {
      const li = life * (0.55 + 0.45 * hash(seed, i, 1)); if (a >= li) continue;
      const ang = dirA + (hash(seed, i, 2) - 0.5) * spread, v = spd * (0.4 + 0.6 * hash(seed, i, 3));
      const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v + g * a;
      const px = x + Math.cos(ang) * v * a, py = y + Math.sin(ang) * v * a + 0.5 * g * a * a;
      const sp = Math.hypot(vx, vy) || 1, L = Math.min(lw * 6, sp * 0.028);
      const k = 1 - a / li;
      ctx.strokeStyle = warm ? `rgba(255,${Math.round(150 + 90 * hash(seed, i, 5))},${Math.round(60 + 80 * k)},${k})` : `rgba(160,255,230,${k})`;
      ctx.lineWidth = lw;
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - (vx / sp) * L, py - (vy / sp) * L); ctx.stroke();
    }
    ctx.restore();
  }
  function fxChips(ctx, G, x, y, a, seed, n, spd, life, dirA, spread, g, sz, cols) {
    if (!(a >= 0)) return;
    for (let i = 0; i < n; i++) {
      const li = life * (0.6 + 0.4 * hash(seed, i, 1)); if (a >= li) continue;
      const ang = dirA + (hash(seed, i, 2) - 0.5) * spread, v = spd * (0.35 + 0.65 * hash(seed, i, 3));
      let px = x + Math.cos(ang) * v * a, py = y + Math.sin(ang) * v * a + 0.5 * g * a * a;
      const gy = G(px); if (py > gy) py = gy;
      const k = 1 - a / li, s = Math.max(1.5, sz * (0.5 + 0.7 * hash(seed, i, 4)) * (0.55 + 0.45 * k));
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.fillStyle = cols[i % cols.length];
      ctx.fillRect(Math.round(px - s / 2), Math.round(py - s / 2), Math.round(s), Math.round(s));
    }
    ctx.globalAlpha = 1;
  }
  function fxDust(ctx, x, y, a, seed, n, spread, rise, life, r0, r1, col, alpha) {
    if (!(a >= 0)) return;
    for (let i = 0; i < n; i++) {
      const li = life * (0.7 + 0.3 * hash(seed, i, 1)); if (a >= li) continue;
      const k = a / li, dir = (hash(seed, i, 2) - 0.5) * 2;
      const px = x + dir * spread * eOut(k), py = y - rise * (0.3 + 0.7 * hash(seed, i, 3)) * eOut(k);
      puff(ctx, px, py, lerp(r0, r1, eOut(k)) * (0.7 + 0.5 * hash(seed, i, 4)), seed + i, col, alpha * (1 - k) * (1 - k * 0.3));
    }
  }
  function fxRing(ctx, x, y, a, life, r0, r1, col, lw, flat) {
    if (a < 0 || a >= life) return;
    const k = a / life, r = lerp(r0, r1, eOut(k));
    ctx.save(); ctx.globalAlpha = (1 - k) * 0.8; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, lw * (1 - k * 0.6));
    ngon(ctx, null, x, y, r, r * (flat || 1), 28, 0); ctx.stroke(); ctx.restore();
  }
  function fxColumns(ctx, G, x, a, life, R, u) {         // drawQuakes, in moon dust
    if (a < 0 || a >= life) return;
    const k = a / life, up = Math.sin(Math.min(1, k * 1.6) * Math.PI);
    for (let c = -4; c <= 4; c++) {
      const cx = x + c * R * 0.22, gy = G(cx);
      const jag = 0.7 + ((Math.abs(c * 2654435761) % 97) / 97) * 0.6;
      const hh = Math.max(0, up * R * 0.42 * jag * (1 - Math.abs(c) * 0.15)), ww = Math.max(2, R * 0.09);
      ctx.globalAlpha = (1 - k) * 0.85;
      box(ctx, c % 2 ? C.rock3 : C.rock1, cx - ww / 2, gy - hh, ww, hh);
      box(ctx, C.rock2, cx - ww / 2, gy - hh, ww, Math.max(1.5, hh * 0.14));
    }
    ctx.globalAlpha = 1;
  }
  function fxFloater(ctx, x, y, a, text, col, size) {
    const life = 1.15; if (a < 0 || a >= life) return;
    const k = a / life;
    ctx.save(); ctx.globalAlpha = Math.min(1, (1 - k) * 1.8);
    ctx.font = `800 ${Math.round(size)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, size * 0.16); ctx.strokeStyle = 'rgba(8,10,16,0.85)'; ctx.lineJoin = 'round';
    const yy = y - eOut(k) * size * 1.6;
    ctx.strokeText(text, x, yy); ctx.fillStyle = col; ctx.fillText(text, x, yy);
    ctx.restore();
  }
  // The weak-spot pop: a big "x2" with the damage beside it and WEAK SPOT under it,
  // on a dark plate so it reads over the busy boss. (x, y) is the badge centre.
  function fxX2(ctx, x, y, a, size, red, dmg) {
    const life = 1.2; if (a < 0 || a >= life) return;
    const k = a / life, pop = red ? 1 : (a < 0.14 ? lerp(1.7, 0.92, a / 0.14) : a < 0.24 ? lerp(0.92, 1, (a - 0.14) / 0.1) : 1);
    ctx.save(); ctx.translate(x, y - eOut(k) * size * 0.7); ctx.scale(pop, pop);
    ctx.globalAlpha = Math.min(1, (1 - k) * 2.2);
    const s2 = Math.max(12, Math.round(size * 0.36)), sd = Math.max(12, Math.round(size * 0.62));
    ctx.font = `800 ${Math.round(size)}px ${FONT}`;
    const wX = ctx.measureText('x2').width;
    ctx.font = `800 ${sd}px ${FONT}`;
    const wD = dmg ? ctx.measureText(dmg).width + size * 0.18 : 0;
    ctx.font = `700 ${s2}px ${FONT}`;
    const wW = ctx.measureText('WEAK SPOT').width;
    const pw = Math.max(wX + wD, wW) + size * 0.5, top = -size * 0.62, bot = size * 0.72 + s2 * 0.75;
    poly(ctx, 'rgba(28,10,0,0.72)', [-pw / 2, top + size * 0.12, -pw / 2 + size * 0.12, top, pw / 2, top, pw / 2, bot - size * 0.12, pw / 2 - size * 0.12, bot, -pw / 2, bot]);
    box(ctx, C.haz, -pw / 2, top, pw, Math.max(2, size * 0.07));
    ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const x0 = -(wX + wD) / 2;
    ctx.font = `800 ${Math.round(size)}px ${FONT}`; ctx.textAlign = 'left';
    ctx.lineWidth = Math.max(3, size * 0.2); ctx.strokeStyle = 'rgba(40,12,0,0.92)';
    ctx.strokeText('x2', x0, 0);
    const g = ctx.createLinearGradient(0, -size * 0.5, 0, size * 0.5);
    g.addColorStop(0, '#ffe58a'); g.addColorStop(1, '#ff8a1f');
    ctx.fillStyle = g; ctx.fillText('x2', x0, 0);
    if (dmg) {
      ctx.font = `800 ${sd}px ${FONT}`; ctx.lineWidth = Math.max(2.5, sd * 0.2);
      ctx.strokeText(dmg, x0 + wX + size * 0.18, size * 0.08); ctx.fillStyle = '#ffb347'; ctx.fillText(dmg, x0 + wX + size * 0.18, size * 0.08);
    }
    ctx.textAlign = 'center';
    ctx.font = `700 ${s2}px ${FONT}`; ctx.lineWidth = Math.max(2.5, s2 * 0.22);
    ctx.strokeText('WEAK SPOT', 0, size * 0.72); ctx.fillStyle = '#ffd9a8'; ctx.fillText('WEAK SPOT', 0, size * 0.72);
    ctx.restore();
  }
  // Warning markers: soft 2 Hz pulse (never a strobe), red, with a fill that closes as impact nears.
  function markCircle(ctx, x, y, R, k, t, red, u) {
    const pulse = red ? 0.85 : 0.72 + 0.28 * Math.sin(t * TAU * 2);
    const ry = R * 0.2;
    ctx.save();
    ctx.globalAlpha = Math.min(1, k * 6);
    ngon(ctx, `rgba(255,59,48,${0.16 + 0.12 * pulse})`, x, y, R, ry, 32, 0);
    ngon(ctx, `rgba(255,59,48,${0.28 + 0.2 * k})`, x, y, R * k, ry * k, 32, 0);
    ngon(ctx, null, x, y, R, ry, 32, 0);
    ctx.strokeStyle = `rgba(255,80,66,${0.7 + 0.3 * pulse})`; ctx.lineWidth = Math.max(1.5, u * 0.07);
    ctx.setLineDash([Math.max(4, u * 0.22), Math.max(3, u * 0.14)]); ctx.lineDashOffset = red ? 0 : -t * 40; ctx.stroke();
    ctx.setLineDash([]);
    // three chevrons pointing down at the spot
    const bobY = red ? 0 : Math.sin(t * TAU * 1.5) * u * 0.08;
    for (let i = 0; i < 3; i++) {
      const cy = y - u * (1.15 + i * 0.32) + bobY, cw = u * (0.34 - i * 0.05), al = (0.95 - i * 0.25) * pulse;
      poly(ctx, `rgba(255,70,56,${al})`, [x - cw, cy - cw * 0.55, x, cy, x + cw, cy - cw * 0.55, x + cw, cy - cw * 0.55 + u * 0.09, x, cy + u * 0.09, x - cw, cy - cw * 0.55 + u * 0.09]);
    }
    ctx.restore();
  }
  function markStrip(ctx, G, x0, x1, k, t, red, u, dir) {
    const a = Math.min(x0, x1), b = Math.max(x0, x1), hh = u * 0.5;
    const pulse = red ? 0.85 : 0.72 + 0.28 * Math.sin(t * TAU * 2);
    ctx.save(); ctx.globalAlpha = Math.min(1, k * 6);
    const top = [], bot = [];
    for (let x = a; x <= b + 0.1; x += 6) { top.push(x, G(x) - hh); }
    for (let x = b; x >= a - 0.1; x -= 6) { bot.push(x, G(x) + hh * 0.35); }
    const shape = top.concat(bot);
    poly(ctx, `rgba(255,59,48,${0.18 + 0.12 * pulse})`, shape);
    ctx.save(); poly(ctx, null, shape); ctx.clip();
    const off = red ? 0 : frac(t * 1.6) * u * 0.9 * dir;
    ctx.fillStyle = `rgba(255,59,48,${0.32 + 0.18 * pulse})`;
    for (let x = a - u * 2 + off; x < b + u * 2; x += u * 0.9) {
      const gy = G(clamp(x, a, b));
      ctx.beginPath(); ctx.moveTo(x, gy + hh); ctx.lineTo(x + dir * u * 0.45, gy - hh * 1.2); ctx.lineTo(x + dir * u * 0.45 + u * 0.32, gy - hh * 1.2); ctx.lineTo(x + u * 0.32, gy + hh); ctx.closePath(); ctx.fill();
    }
    // closing fill
    const fx = dir > 0 ? lerp(a, b, k) : lerp(b, a, k);
    ctx.fillStyle = 'rgba(255,59,48,0.22)';
    ctx.fillRect(Math.min(dir > 0 ? a : fx, dir > 0 ? fx : b), 0, Math.abs(fx - (dir > 0 ? a : b)), 1e4);
    ctx.restore();
    ctx.strokeStyle = `rgba(255,80,66,${0.75 + 0.25 * pulse})`; ctx.lineWidth = Math.max(1.5, u * 0.06);
    ctx.beginPath(); for (let i = 0; i < top.length; i += 2) i ? ctx.lineTo(top[i], top[i + 1]) : ctx.moveTo(top[i], top[i + 1]); ctx.stroke();
    // arrowheads along it
    for (let i = 1; i <= 3; i++) {
      const x = lerp(dir > 0 ? a : b, dir > 0 ? b : a, i / 4), gy = G(x) - hh * 2.4;
      const s = u * 0.22;
      poly(ctx, `rgba(255,70,56,${0.85 * pulse})`, [x - dir * s, gy - s, x + dir * s * 0.4, gy, x - dir * s, gy + s, x - dir * s * 0.4, gy]);
    }
    ctx.restore();
  }
  function markLine(ctx, x, gy, k, t, red, u, h) {
    const pulse = red ? 0.85 : 0.72 + 0.28 * Math.sin(t * TAU * 2);
    ctx.save(); ctx.globalAlpha = Math.min(1, k * 6);
    const g = ctx.createLinearGradient(0, 0, 0, gy);
    g.addColorStop(0, 'rgba(255,59,48,0)'); g.addColorStop(1, `rgba(255,59,48,${0.22 + 0.1 * pulse})`);
    ctx.fillStyle = g; ctx.fillRect(x - u * 0.5, 0, u, gy);
    ctx.strokeStyle = `rgba(255,80,66,${0.75 + 0.25 * pulse})`; ctx.lineWidth = Math.max(1.5, u * 0.06);
    ctx.setLineDash([u * 0.3, u * 0.2]); ctx.lineDashOffset = red ? 0 : t * 50;
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, gy); ctx.stroke(); ctx.setLineDash([]);
    // closing brackets on the ground
    const bw = u * lerp(1.6, 0.55, k);
    for (const sg of [-1, 1]) poly(ctx, `rgba(255,70,56,${0.9 * pulse})`, [x + sg * bw, gy - u * 0.4, x + sg * (bw + u * 0.12), gy - u * 0.4, x + sg * (bw + u * 0.12), gy + u * 0.1, x + sg * bw, gy + u * 0.1]);
    ngon(ctx, `rgba(255,59,48,${0.3 + 0.2 * k})`, x, gy, u * 0.9, u * 0.18, 24, 0);
    ctx.restore();
  }
  // Attack callout across the top. sub = 'hint' or ['long hint', 'short hint']. It sits to
  // the right of the corner tag (phaseTag / titleBlock record W.reserveL / reserveB);
  // when the frame is narrow it falls back to the short hint, then no hint, then a row
  // under the tag, so it never covers the tag or runs off the frame.
  function callout(W, text, a, life, sub, ax) {
    if (!W.labels || a < 0 || a >= life) return;
    const { ctx, w, h } = W;
    const al = Math.min(1, a / 0.18, (life - a) / 0.3);
    const KIT = window.WB_KIT;
    if (KIT) {                                       // the roster's shared HUD: one style for all five bosses
      const subs0 = Array.isArray(sub) ? sub : sub ? [sub] : [];
      KIT.callout(ctx, w, h, { text, sub: subs0[0], a: al, kind: text === 'DRILLERS' || text === 'CORE EXPOSED' ? 'info' : 'attack', level: 1, reduced: W.red, avoid: W.tagRect });
      return;
    }
    const fs = Math.max(13, Math.round(h * 0.05)), fs2 = Math.max(12, Math.round(fs * 0.62));
    let subs = Array.isArray(sub) ? sub : sub ? [sub] : [];
    if (w < 640 && subs.length > 1) subs = subs.slice(1);           // phones: the short hint
    const setMain = () => { ctx.font = `700 ${fs}px ${FONT}`; try { ctx.letterSpacing = `${Math.round(fs * 0.12)}px`; } catch (e) { /* older canvas */ } };
    const setSub = () => { ctx.font = `600 ${fs2}px ${FONT}`; try { ctx.letterSpacing = `${Math.round(fs2 * 0.06)}px`; } catch (e) { /* noop */ } };
    ctx.save(); ctx.globalAlpha = al; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    setMain();
    const tw = ctx.measureText(text).width, padX = fs * 0.9, plateW = tw + padX * 2;
    setSub();
    const opts = subs.map((s) => ({ s, bw: Math.max(plateW, ctx.measureText(s).width + 8) })).concat([{ s: null, bw: plateW }]);
    const want = ax == null ? w / 2 : ax * w, L = W.reserveL || 0, gap = fs * 0.6;
    let pick = null;
    for (const o of opts) {
      const lo = L + gap + o.bw / 2, hi = w - 4 - o.bw / 2;
      if (lo <= hi) { pick = { s: o.s, cx: clamp(want, lo, hi), y: Math.max(fs * 0.9, h * 0.075) }; break; }
    }
    if (!pick) {
      const o = opts.find((q) => q.bw <= w - 8) || opts[opts.length - 1];
      pick = { s: o.s, cx: clamp(want, o.bw / 2 + 4, w - o.bw / 2 - 4), y: (W.reserveB || 0) + fs * 0.95 };
    }
    const cxw = pick.cx, y = pick.y + (1 - eOut(Math.min(1, a / 0.25))) * -fs * 0.4;
    setMain();
    poly(ctx, 'rgba(8,10,18,0.72)', [cxw - tw / 2 - padX, y - fs * 0.72, cxw + tw / 2 + padX, y - fs * 0.72, cxw + tw / 2 + padX - fs * 0.4, y + fs * 0.72, cxw - tw / 2 - padX + fs * 0.4, y + fs * 0.72]);
    box(ctx, C.haz, cxw - tw / 2 - padX * 0.6, y + fs * 0.5, tw + padX * 1.2, Math.max(2, fs * 0.09));
    ctx.fillStyle = '#f3efe6'; ctx.fillText(text, cxw, y + 1);
    if (pick.s) {
      setSub();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,10,18,0.85)'; ctx.lineJoin = 'round';
      ctx.strokeText(pick.s, cxw, y + fs * 1.3); ctx.fillStyle = '#ffcf9e'; ctx.fillText(pick.s, cxw, y + fs * 1.3);
    }
    ctx.restore();
  }
  function phaseTag(W, text) {
    if (!W.labels) return;
    if (window.WB_KIT) {
      const i = Math.max(1, Math.min(3, W.phase || 1)), P = def.phases[i - 1];
      const r = window.WB_KIT.tag(W.ctx, W.w, W.h, { a: 'PHASE ' + i, b: P.name.toUpperCase(), sub: P.range + ' health  |  6 players: size M', hp: W.hp(W.tau), level: 1 });
      W.tagRect = r; W.reserveL = r.x1; W.reserveB = r.y1;
      return;
    }
    const { ctx, h } = W, fs = Math.max(12, Math.round(h * 0.034));
    ctx.save(); ctx.font = `700 ${fs}px ${FONT}`; ctx.textBaseline = 'middle';
    try { ctx.letterSpacing = `${Math.round(fs * 0.1)}px`; } catch (e) { /* noop */ }
    const tw = ctx.measureText(text).width, x = Math.max(10, h * 0.03), y = Math.max(fs, h * 0.06);
    poly(ctx, 'rgba(8,10,18,0.66)', [x - fs * 0.5, y - fs * 0.75, x + tw + fs * 0.6, y - fs * 0.75, x + tw + fs * 0.6, y + fs * 0.75, x - fs * 0.5, y + fs * 0.75]);
    box(ctx, C.haz, x - fs * 0.5, y - fs * 0.75, Math.max(2, fs * 0.16), fs * 1.5);
    ctx.fillStyle = '#e9e4d8'; ctx.fillText(text, x + fs * 0.1, y + 1);
    ctx.restore();
    W.reserveL = x + tw + fs * 0.6; W.reserveB = y + fs * 0.75;
  }
  // Big corner title (minion / mega views) on its own dark plate.
  function titleBlock(W, title, sub) {
    if (!W.labels) return;
    if (window.WB_KIT) {
      const mega = title !== 'DRILLER';
      const r = window.WB_KIT.tag(W.ctx, W.w, W.h, mega
        ? { a: 'MEGA FORM', b: title, sub: '15+ players  |  its own parts fly in and lock on', level: 1, mega: true }
        : { a: 'MINION', b: title, sub: 'Phase 2 summon  |  1 hit downs it, drops a supply crate', level: 1 });
      W.tagRect = r; W.reserveL = r.x1; W.reserveB = r.y1;
      return;
    }
    const { ctx, h } = W;
    const fs = Math.max(13, Math.round(h * 0.05)), fs2 = Math.max(12, Math.round(fs * 0.62));
    const x = Math.max(12, h * 0.04), y = Math.max(10, h * 0.04);
    ctx.save(); ctx.textBaseline = 'top';
    ctx.font = `700 ${fs}px ${FONT}`;
    try { ctx.letterSpacing = `${Math.round(fs * 0.12)}px`; } catch (e) { /* noop */ }
    const tw = ctx.measureText(title).width;
    ctx.font = `600 ${fs2}px ${FONT}`;
    try { ctx.letterSpacing = '1px'; } catch (e) { /* noop */ }
    const sw = ctx.measureText(sub).width;
    const left = x - fs * 0.35, right = x + fs * 0.5 + Math.max(tw, sw) + fs * 0.45, top = y - fs * 0.35, bottom = y + fs * 1.25 + fs2 * 1.3;
    poly(ctx, 'rgba(8,10,18,0.74)', [left, top, right, top, right, bottom - fs * 0.3, right - fs * 0.3, bottom, left, bottom]);
    box(ctx, C.haz, x, y, Math.max(3, fs * 0.16), fs * 2.2);
    ctx.font = `700 ${fs}px ${FONT}`;
    try { ctx.letterSpacing = `${Math.round(fs * 0.12)}px`; } catch (e) { /* noop */ }
    ctx.fillStyle = '#f3efe6'; ctx.fillText(title, x + fs * 0.5, y);
    ctx.font = `600 ${fs2}px ${FONT}`;
    try { ctx.letterSpacing = '1px'; } catch (e) { /* noop */ }
    ctx.fillStyle = '#c9c2b2'; ctx.fillText(sub, x + fs * 0.5, y + fs * 1.25);
    ctx.restore();
    W.reserveL = right; W.reserveB = bottom;
  }

  // ---- shells: the game's Cannon round (ORD.cannon), local copy ----
  function shellSprite(ctx, R) {
    const og = (x0, x1, x2, hh, f) => { ctx.beginPath(); ctx.moveTo(x0, -hh); ctx.lineTo(x1, -hh); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, -hh * 0.66, x2, 0); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, hh * 0.66, x1, hh); ctx.lineTo(x0, hh); ctx.closePath(); ctx.fillStyle = f; ctx.fill(); };
    const orr = (xa, xb, hh, f) => { ctx.fillStyle = f; ctx.fillRect(xa, -hh, xb - xa, hh * 2); };
    og(-1.05 * R, 0.25 * R, 1.25 * R, 0.40 * R, '#aab4c4');
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.40 * R, 1.30 * R, 0.20 * R);
    orr(-0.88 * R, -0.60 * R, 0.44 * R, '#c98a4b');
    orr(-1.18 * R, -1.05 * R, 0.34 * R, '#7c8698');
    poly(ctx, '#ff5a52', [0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R]);
  }
  // a spit rock: a low-poly 3D boulder tumbling on all three axes (pr = its perspective scale)
  function rock3(ctx, x, y, R, t, seed, glowK, pr) {
    const V = mkView(x, y, 1, 0, 0, 0, 1, null);
    const F = frm(V, pose(), [0, 0, 0]);
    F.kp = (pr || 1);
    drawRock(ctx, F, [0, 0, 0], R, eul3(t * 4.1 + seed, t * 2.7 + seed * 2, t * 5.3), seed, M_ROCK, glowK);
  }
  function muzzleFlash(ctx, x, y, dx, dy, a, R) {
    const life = 0.16; if (a < 0 || a >= life) return;
    const ft = a / life, g = Math.pow(ft, 0.38), al = Math.pow(1 - ft, 1.25);
    const len = R * (1.8 + 2 * g), hw = R * (0.55 + 0.5 * g), nx = -dy, ny = dx;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const lance = (L, W2, stops) => {
      const p = (aa, n) => [x + dx * aa + nx * n, y + dy * aa + ny * n];
      ctx.beginPath(); ctx.moveTo(...p(-L * 0.12, 0));
      ctx.quadraticCurveTo(...p(L * 0.1, W2 * 0.95), ...p(L * 0.4, W2)); ctx.quadraticCurveTo(...p(L * 0.76, W2 * 0.5), ...p(L, 0));
      ctx.quadraticCurveTo(...p(L * 0.76, -W2 * 0.5), ...p(L * 0.4, -W2)); ctx.quadraticCurveTo(...p(L * 0.1, -W2 * 0.95), ...p(-L * 0.12, 0));
      ctx.closePath();
      const gr = ctx.createLinearGradient(x, y, x + dx * L, y + dy * L);
      for (const [s2, c] of stops) gr.addColorStop(s2, c);
      ctx.fillStyle = gr; ctx.fill();
    };
    lance(len, hw, [[0, `rgba(255,248,222,${0.9 * al})`], [0.22, `rgba(255,206,92,${0.82 * al})`], [0.58, `rgba(255,134,28,${0.55 * al})`], [1, 'rgba(190,52,10,0)']]);
    lance(len * 0.52, hw * 0.44, [[0, `rgba(255,246,226,${0.95 * al})`], [1, 'rgba(255,214,120,0)']]);
    ctx.restore();
  }

  // ---- shared scene machinery -------------------------------------------------------------
  // Tanks: spec { x01, face, skin, accent, moves:[[tau,x01]..], hops:[[tau, amp]..], hp }
  function tankR(W) { return W.u / 1.59; }
  function tankAt(W, T, tau) {
    const x = (T.moves ? keyed(T.moves, tau) : T.x01) * W.w;
    let hop = 0, lean = 0;
    for (const [th, amp] of T.hops || []) {
      const a = ageOfT(W, tau, th, 0.62);
      if (a >= 0) { const k = a / 0.62; hop += Math.sin(Math.PI * k) * amp * W.u * (1 - k * 0.2); lean += Math.sin(k * TAU * 1.5) * 0.22 * (1 - k) * (W.red ? 0.3 : 1); }
    }
    return { x, hop, lean };
  }
  function ageOfT(W, tau, te, life) {
    for (const a of [tau - te, tau + W.P - te, tau - W.P - te]) if (a >= 0 && a < life) return a;
    return -1;
  }
  function shotGeom(W, sh) {
    const T = W.tanks[sh.tank], r = tankR(W);
    const st = tankAt(W, T, sh.t0);
    const gy = W.G(st.x);
    const tilt = window.WB_tankTilt ? window.WB_tankTilt(W.G, st.x, r, 0) : 0;
    const tgt = sh.to(sh.t0 + sh.dur);
    let aim = 45, M = { x: st.x, y: gy - r };
    const ap = sh.ap != null ? sh.ap * W.h : clamp(Math.abs(tgt.x - st.x) * 0.3, W.h * 0.07, W.h * 0.3);
    for (let it = 0; it < 4; it++) {
      M = window.WB_tankMuzzle ? window.WB_tankMuzzle(st.x, gy, r, { face: T.face, aim, tilt }) : M;
      const dx = tgt.x - M.x, dy = tgt.y - M.y - 4 * ap;
      aim = (Math.atan2(-dy, dx * T.face) * 180) / Math.PI;
    }
    return { M, tgt, ap, aim };
  }
  function shellPos(g, k) {
    return { x: lerp(g.M.x, g.tgt.x, k), y: lerp(g.M.y, g.tgt.y, k) - 4 * g.ap * k * (1 - k) };
  }
  function drawTanks(W) {
    if (typeof window.WB_drawTank !== 'function') return;
    const { ctx, tau } = W, r = tankR(W);
    W.tanks.forEach((T, i) => {
      const st = tankAt(W, T, tau);
      // aim: blend toward the next shot over the 0.8 s before it
      const mine = W.geoms.filter((g) => g.sh.tank === i);
      let aim = T.aim0 != null ? T.aim0 : 40, rec = 0;
      if (mine.length) {
        const cands = [];
        for (const g of mine) for (const off of [-W.P, 0, W.P]) cands.push({ t: g.sh.t0 + off, aim: g.aim });
        cands.sort((a, b) => a.t - b.t);
        let prev = cands[0], next = null;
        for (const c of cands) { if (c.t <= tau) prev = c; else { next = c; break; } }
        aim = prev.aim;
        if (next && tau > next.t - 0.8) aim = lerp(prev.aim, next.aim, ease((tau - (next.t - 0.8)) / 0.8));
        const sinceShot = tau - prev.t;
        rec = sinceShot >= 0 && sinceShot < 0.5 ? 1 - sinceShot / 0.5 : 0;
      }
      for (const tf of T.fire || []) { const q = ageOfT(W, tau, tf, 0.5); if (q >= 0) rec = Math.max(rec, 1 - q / 0.5); }
      if (T.aimOverride) aim = T.aimOverride(tau, aim);
      const gy = W.G(st.x) - st.hop;
      const tilt = window.WB_tankTilt ? window.WB_tankTilt(W.G, st.x, r, st.lean) : st.lean;
      window.WB_drawTank(ctx, st.x, gy, r, { face: T.face, skin: T.skin, accent: T.accent, aim, tilt, hp: T.hp != null ? T.hp : 1, recoil: rec });
      T._last = { x: st.x, gy, aim, tilt };
    });
  }
  function drawShots(W) {
    const { ctx } = W, R = Math.max(3, tankR(W) * 0.36);
    for (const g of W.geoms) {
      const sh = g.sh;
      const a = ageOf(W, sh.t0, sh.dur);
      // muzzle flash
      const am = ageOf(W, sh.t0, 0.2);
      if (am >= 0) { const d0 = { x: g.tgt.x - g.M.x, y: g.tgt.y - g.M.y - 4 * g.ap }; const dl = Math.hypot(d0.x, d0.y) || 1; muzzleFlash(ctx, g.M.x, g.M.y, d0.x / dl, d0.y / dl, am, tankR(W) * 0.42); }
      if (a < 0) continue;
      const k = a / sh.dur, p = shellPos(g, k), p2 = shellPos(g, Math.min(1, k + 0.01));
      ctx.save();
      ctx.strokeStyle = 'rgba(255,220,150,.5)'; ctx.lineWidth = 2; ctx.beginPath();
      for (let j = 0; j <= 6; j++) { const q = shellPos(g, Math.max(0, k - j * 0.02)); j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
      ctx.stroke();
      ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p2.y - p.y, p2.x - p.x));
      shellSprite(ctx, R);
      ctx.restore();
    }
  }
  // impact FX for tank shells
  function drawShotHits(W, layer) {
    const { ctx, u, G } = W;
    for (const g of W.geoms) {
      const sh = g.sh, te = sh.t0 + sh.dur, a = ageOf(W, te, 1.4);
      if (a < 0) continue;
      const { x, y } = g.tgt, seed = sh.t0 * 13.7 + sh.tank;
      if (layer === 'back') {
        if (sh.hit === 'ground') fxDust(ctx, x, G(x), a, seed, 4, u * 0.6, u * 0.7, 1.2, u * 0.12, u * 0.36, [150, 146, 136], 0.5);
        else fxDust(ctx, x, y, a, seed, 3, u * 0.3, u * 0.8, 1.1, u * 0.08, u * 0.26, [70, 70, 76], 0.5);
      } else if (layer === 'front') {
        if (sh.hit === 'ground') {
          fxChips(ctx, G, x, G(x) - 2, a, seed, 12, u * 3.2, 0.9, -Math.PI / 2, 1.8, u * 4.5, u * 0.11, [C.rock1, C.rock2, C.rock3]);
          fxRing(ctx, x, G(x), a, 0.4, u * 0.1, u * 0.7, '#ffd9a0', Math.max(2, u * 0.08), 0.35);
        } else {
          const core = sh.hit === 'core';
          fxSparks(ctx, x, y, a, seed, core ? 16 : 10, u * (core ? 5 : 3.6), 0.5, -Math.PI / 2, TAU * 0.9, u * 3, Math.max(1.2, u * 0.05), true);
          fxRing(ctx, x, y, a, 0.36, u * 0.1, u * (core ? 0.9 : 0.55), core ? '#ffb347' : '#fff2c0', Math.max(2, u * 0.08), 1);
          if (!W.red && core && a < 0.3) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, y, u * 0.9, [255, 170, 70], 0.6 * (1 - a / 0.3)); ctx.restore(); }
          if (sh.hit === 'minion') fxChips(ctx, G, x, y, a, seed, 14, u * 3, 1.0, -Math.PI / 2, 2.4, u * 4, u * 0.12, [C.shell, C.haz, C.st3]);
        }
      } else if (layer === 'text') {
        const L = hitTextLayout(W).get(g);
        if (!L) continue;
        if (sh.hit === 'core') fxX2(ctx, L.x, L.y, a, L.size, W.red, `-${sh.dmg || 24}`);
        else if (sh.hit === 'armor') fxFloater(ctx, L.x, L.y, a, `-${sh.dmg || 12}`, '#ffd9a0', L.size);
      }
    }
  }
  // Damage text never piles up: every hit's label gets a fixed slot, chosen from the
  // shot schedule alone (not from what happens to be on screen), so a label never jumps.
  // Labels whose lifetimes overlap are nudged up / sideways until their boxes are clear.
  function hitTextLayout(W) {
    if (W._txt) return W._txt;
    const { u, w, h } = W, out = new Map(), placed = [];
    // keep clear of the callout band across the top of the frame
    const fsC = Math.max(13, Math.round(h * 0.05)), topLimit = Math.max(fsC * 0.9, h * 0.075) + fsC * 1.9;
    const items = W.geoms.filter((g) => g.sh.hit === 'core' || g.sh.hit === 'armor').map((g) => {
      const te = g.sh.t0 + g.sh.dur, core = g.sh.hit === 'core';
      const size = core ? Math.max(18, u * 0.7) : Math.max(12, u * 0.44);
      const bw = core ? size * 2.5 : size * 1.9, bh = core ? size * 1.85 : size * 1.25;
      const jx = core ? 0 : (hash(g.sh.t0 * 13.7 + g.sh.tank, 9) - 0.5) * u * 0.9;
      return { g, te, core, size, bw, bh, rise: core ? size * 0.65 : size * 1.5, x: g.tgt.x + jx, y: g.tgt.y - (core ? size * 1.35 : u * 0.3) };
    }).sort((p, q) => p.te - q.te);
    const tgap = (p, q) => { const d = Math.abs(p - q) % W.P; return Math.min(d, W.P - d); };
    const hits = (it, x, y) => placed.some((o) => tgap(o.te, it.te) < 1.3 &&
      Math.abs(o.x - x) * 2 < o.bw + it.bw + 4 && Math.abs(o.y - y) * 2 < o.bh + it.bh + 2);
    for (const it of items) {
      const sy = it.bh + 3, sx = it.bw * 0.75;
      const tries = [[0, 0], [0, -1], [1, 0], [-1, 0], [0, -2], [1, -1], [-1, -1], [0, 1], [1, 1], [-1, 1], [1, -2], [-1, -2], [0, 2], [0, -3]];
      const floor = topLimit + it.bh / 2 + it.rise;          // highest centre that never drifts into the band
      let px = clamp(it.x, it.bw / 2 + 4, w - it.bw / 2 - 4), py = Math.max(it.y, floor), found = false;
      for (const [ix, iy] of tries) {
        const cx = clamp(it.x + ix * sx, it.bw / 2 + 4, w - it.bw / 2 - 4), cy = it.y + iy * sy;
        if (cy < floor) continue;
        if (!hits(it, cx, cy)) { px = cx; py = cy; found = true; break; }
      }
      if (!found) for (let n = 1; n <= 4 && hits(it, px, py); n++) py = Math.max(it.y, floor) + n * sy;
      placed.push({ te: it.te, x: px, y: py, bw: it.bw, bh: it.bh });
      out.set(it.g, { x: px, y: py, size: it.size });
    }
    W._txt = out;
    return out;
  }
  function shakeOf(W, events) {
    if (W.red) return { x: 0, y: 0 };
    let sx = 0, sy = 0;
    for (const [te, amp] of events) {
      const a = ageOf(W, te, 0.7); if (a < 0) continue;
      // the five bosses share one shake scale: at most about 0.2 tank heights (the Warden's stomp)
      const d = Math.exp(-a * 7) * amp * W.u * 0.06;
      sx += Math.sin(a * 63) * d; sy += Math.cos(a * 51) * d * 0.8;
    }
    const cap = W.u * 0.2;
    return { x: clamp(sx, -cap, cap), y: clamp(sy, -cap, cap) };
  }
  // Impact flash: a short warm bloom centred on the hit (never a full-screen white
  // flash; events are seconds apart, so far under 3 flashes a second). Off in reduced motion.
  function flashOf(W, events) {
    if (W.red) return;
    const { ctx, w, h } = W;
    for (const [te, amp, x, y] of events) {
      const a = ageOf(W, te, 0.24); if (a < 0) continue;
      const f = Math.min(0.3, amp * 1.8 * (1 - a / 0.24)); if (f < 0.005) continue;
      const R = Math.max(w, h) * 0.6;
      const g = ctx.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, `rgba(255,214,160,${f})`); g.addColorStop(0.45, `rgba(255,214,160,${f * 0.3})`); g.addColorStop(1, 'rgba(255,214,160,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    }
  }
  // supply crate (the game's care-package look) riding down on lunar retro-jets
  function drawCrate(W, x, y, s, landK, t) {
    const { ctx } = W, u = s, bw = u * 2.3, bh = u * 2.1, bx0 = x - bw / 2, by0 = y - bh;
    if (landK < 1) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      for (const sg of [-1, 1]) {
        const jx = x + sg * bw * 0.36, jy = y, L = u * (1.6 + (W.red ? 0 : 0.4 * Math.sin(t * 40 + sg)));
        const g = ctx.createLinearGradient(jx, jy, jx, jy + L);
        g.addColorStop(0, 'rgba(255,236,190,0.9)'); g.addColorStop(0.4, 'rgba(255,160,60,0.6)'); g.addColorStop(1, 'rgba(255,90,20,0)');
        ctx.fillStyle = g; poly(ctx, null, [jx - u * 0.3, jy, jx + u * 0.3, jy, jx, jy + L]); ctx.fill();
      }
      ctx.restore();
    }
    box(ctx, '#c9a468', bx0, by0, bw, bh);
    box(ctx, '#b28c50', bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e'; for (let k = 1; k <= 2; k++) ctx.fillRect(bx0, by0 + (bh / 3) * k, bw, Math.max(1, u * 0.07));
    ctx.fillStyle = '#4c3b22'; ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, u * 0.2), bh); ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, u * 0.2), bh);
    ctx.fillStyle = '#7a828c';
    for (const [cxk, cyk] of [[0, 0], [1, 0], [0, 1], [1, 1]]) ctx.fillRect(bx0 + cxk * (bw - u * 0.34), by0 + cyk * (bh - u * 0.34), u * 0.34, u * 0.34);
    // special-ammo stencil: a fan of three shells, in the World Boss orange tag
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    const gx = x - bw * 0.06, gy2 = by0 + bh * 0.44, gr = u * 0.5;
    for (let k = -1; k <= 1; k++) {
      const cx2 = gx + k * gr * 0.6;
      ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr * 1.0);
      poly(ctx, 'rgba(240,240,235,0.92)', [cx2 - gr * 0.15, gy2 - gr * 0.25, cx2, gy2 - gr * 0.62, cx2 + gr * 0.15, gy2 - gr * 0.25]);
    }
    box(ctx, C.haz, bx0 + bw * 0.74, by0 + bh * 0.12, bw * 0.2, bh * 0.2);
    // jet pods under the box
    if (landK < 1) for (const sg of [-1, 1]) box(ctx, C.st2, x + sg * bw * 0.36 - u * 0.22, y - u * 0.1, u * 0.44, u * 0.3);
    // soft orange beacon glow while it waits to be collected
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, x, by0 + bh * 0.4, bw * 0.9, [255, 160, 60], 0.12 + (W.red ? 0 : 0.06 * Math.sin(t * 4)));
    ctx.restore();
  }
  // Driller death pop + crate: returns crate state at tau
  function drillerPop(W, x, gy, a, seed, face) {
    const { ctx, G, u } = W;
    if (!(a >= 0) || a > 2.2) return;
    const H = drillerH({ u }), cy = gy - H * 0.5, f = face || -1;
    if (a < 1.2) {
      fxDust(ctx, x, gy, a, seed + 9, 6, H * 0.8, H * 0.9, 1.2, H * 0.12, H * 0.45, [96, 94, 96], 0.6);
      fxSparks(ctx, x, cy, a, seed, 20, H * 5, 0.6, -Math.PI / 2, TAU, H * 4, Math.max(1.4, H * 0.05), true);
      fxChips(ctx, G, x, cy, a, seed + 3, 18, H * 3.4, 1.2, -Math.PI / 2, 2.6, H * 4, H * 0.1, [C.shell, C.haz, C.st3, C.chrome]);
      fxRing(ctx, x, cy, a, 0.32, H * 0.15, H * 1.0, '#ffd9a0', Math.max(2, H * 0.06), 1);
      fxRing(ctx, x, gy, a, 0.5, H * 0.2, H * 1.6, '#c9b391', Math.max(2, H * 0.06), 0.25);
      if (a < 0.25 && !W.red) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, cy, H * 1.2, [255, 180, 90], 0.6 * (1 - a / 0.25)); ctx.restore(); }
    }
    // the wreckage tumbles through depth in 3D: cone, legs and a carapace plate
    drillerWreck(ctx, W, x, gy, a, seed, f);
  }

  // Boss at tau from a segment list. seg: {a, b, act, x0, x1, f0, f1, alt?, ...extra fn}
  function bossFrom(W, segs, tau, extra) {
    let seg = segs[segs.length - 1], prev = segs[segs.length - 2] || seg;
    for (let i = 0; i < segs.length; i++) if (tau >= segs[i].a && tau < segs[i].b) { seg = segs[i]; prev = segs[(i - 1 + segs.length) % segs.length]; break; }
    const k = c01((tau - seg.a) / (seg.b - seg.a));
    const kk = seg.lin ? k : ease(k);
    const s = {
      t: W.t, x: lerp(seg.x0, seg.x1 == null ? seg.x0 : seg.x1, kk) * W.w, u: W.u, size: W.size || 'M',
      face: lerp(seg.f0, seg.f1 == null ? seg.f0 : seg.f1, ease(k)), phase: W.phase, act: seg.act, hp: W.hp(tau), reduced: W.red,
      groundAt: W.G,
    };
    s.groundY = W.G(s.x);
    if (seg.act === 'move') s.roll = (tau - seg.a) * 34 * (((seg.x1 - seg.x0) * s.face) < 0 ? -1 : 1);
    if (extra) extra(s, seg, k, tau);
    // blend arm poses across act changes
    if (!Array.isArray(s.arms) && prev && prev.act !== seg.act && tau - seg.a < 0.35) {
      const ps = Object.assign({}, s, { act: prev.act, atk: 1, slam: prev.slamEnd || 0 });
      s.arms = mixPose(actPose(ps), actPose(s), ease((tau - seg.a) / 0.35));
    }
    return s;
  }


  // ======================================================================================
  // VIEW p1 -- SURVEY (100-66%: CLEAN, light scuffs): trundles the plateau, Regolith Spit,
  // Drill Charge. Its two turns are real 3D rotations through the front view (0.7 s each).
  // ======================================================================================
  function tanks6(W, extra) {
    const L = [0.06, 0.145, 0.23], R = [0.77, 0.855, 0.94];
    const out = [];
    L.forEach((x, i) => out.push({ x01: x, face: 1, skin: SKIN_ORDER[i], accent: SEATS[i], hp: 0.92 - i * 0.05 }));
    R.forEach((x, i) => out.push({ x01: x, face: -1, skin: SKIN_ORDER[3 + i], accent: SEATS[3 + i], hp: 0.96 - i * 0.06 }));
    if (extra) extra(out);
    return out;
  }
  // a spit rock's flight: an arc that also swings toward the viewer (perspective grows it)
  function spitRock(ctx, W, x0, y0, x1, y1, k, ap, depth, R, seed, glowK, trail) {
    const pr = FOC / (FOC - depth * Math.sin(Math.PI * k));
    const bu = W.bu || W.u;
    const x = lerp(x0, x1, k), y = lerp(y0, y1, k) - 4 * ap * k * (1 - k) + SE * depth * Math.sin(Math.PI * k) * bu / 38;
    if (trail) {
      for (let j = 1, nj = aq(W, 4); j <= nj; j++) {
        const kj = Math.max(0, k - j * 0.055), pj = FOC / (FOC - depth * Math.sin(Math.PI * kj));
        puff(ctx, lerp(x0, x1, kj), lerp(y0, y1, kj) - 4 * ap * kj * (1 - kj) + SE * depth * Math.sin(Math.PI * kj) * bu / 38, R * (0.3 + j * 0.09) * pj, j + seed, [150, 146, 136], 0.34 - j * 0.06);
      }
    }
    rock3(ctx, x, y, R, W.t, seed, glowK, pr);
  }
  function viewP1(W) {
    const { ctx, w, h, u, bu, tau, G } = W;
    W.size = 'M'; W.phase = 1; W.hp = (tt) => lerp(0.95, 0.72, tt / W.P);
    const segs = [
      { a: 0.0, b: 1.6, act: 'move', x0: 0.5, x1: 0.43, f0: -1 },
      { a: 1.6, b: 3.2, act: 'attack', x0: 0.43, f0: -1 },
      { a: 3.2, b: 3.9, act: 'idle', x0: 0.43, f0: -1, f1: 1 },
      { a: 3.9, b: 5.4, act: 'move', x0: 0.43, x1: 0.57, f0: 1 },
      { a: 5.4, b: 7.0, act: 'attack', x0: 0.57, f0: 1 },
      { a: 7.0, b: 7.7, act: 'idle', x0: 0.57, f0: 1, f1: -1 },
      { a: 7.7, b: 9.2, act: 'special', x0: 0.57, f0: -1 },
      { a: 9.2, b: 9.85, act: 'special', x0: 0.57, x1: 0.33, f0: -1, lin: true },
      { a: 9.85, b: 10.3, act: 'idle', x0: 0.33, f0: -1 },
      { a: 10.3, b: 12.0, act: 'move', x0: 0.33, x1: 0.5, f0: -1, rev: true },
    ];
    const B = (tt) => bossFrom(W, segs, tt, (s, seg, k) => {
      if (seg.act === 'attack') s.atk = k;
      if (seg.a === 9.2) { s.x = lerp(0.57, 0.33, Math.pow(k, 1.7)) * w; s.groundY = G(s.x); s.roll = -k * 240; s.arms = POSE.tuck.slice(); s.pitch = 0.06 * Math.sin(Math.PI * k); }
      if (seg.a === 9.85) { s.squash = (1 - k) * 0.6; }
      if (seg.a === 10.3) s.roll = -(tt - 10.3) * 34;
    });
    W.tanks = tanks6(W, (T) => {
      T[2].moves = [[0, 0.23], [9.75, 0.23], [10.05, 0.19], [11.1, 0.19], [11.75, 0.23]];
      T[2].hops = [[9.75, 0.55], [4.04, 0.25]];
      T[0].hops = [[3.92, 0.2]]; T[3].hops = [[7.72, 0.2]]; T[4].hops = [[7.78, 0.18]]; T[5].hops = [[7.84, 0.22]];
    });
    const offs = [0.3, 1.2, 2.1, 0.75, 1.65, 2.55];
    const coreShots = { '1:0': 1, '3:1': 1, '5:1': 1 };
    const shots = [];
    offs.forEach((o0, i) => [0, 1].forEach((n) => {
      const t0 = o0 + n * 6, dur = 1.05 + (i % 3) * 0.1;
      const kind = coreShots[`${i}:${n}`] ? 'core' : (i === 0 && n === 1 ? 'ground' : 'armor');
      const spots = [[-30, -62], [-55, -48], [0, -96], [-10, -44], [20, -80], [-40, -82]];
      const sp = spots[(i + n * 3) % spots.length];
      shots.push({ tank: i, t0, dur, hit: kind, dmg: kind === 'core' ? 26 : 9 + ((i * 7 + n * 3) % 6),
        to: (tt) => { const s = B(tt); if (kind === 'core') return coreAt(s); if (kind === 'ground') return { x: s.x - W.w * 0.17, y: G(s.x - W.w * 0.17) }; return bossPoint(s, sp[0], sp[1]); } });
    }));
    W.geoms = shots.map((sh) => Object.assign(shotGeom(W, sh), { sh }));
    const spits = [{ rel: 1.6 + 1.6 * 0.72, side: -1 }, { rel: 5.4 + 1.6 * 0.72, side: 1 }];
    const spitData = spits.map((sp) => {
      const s = B(sp.rel), M = mawAt(s);
      const tgtX = sp.side < 0 ? [0.06, 0.145, 0.25] : [0.75, 0.855, 0.94];
      const S0 = { x: (sp.side < 0 ? 0.28 : 0.72) * w, y: h * 0.26 };
      return { rel: sp.rel, M, S0, split: sp.rel + 0.62, tg: tgtX.map((x01, j) => ({ x: x01 * w + (j - 1) * bu * 0.2, land: sp.rel + 0.62 + 0.55 + j * 0.06, depth: [160, -60, 60][j] })) };
    });
    const sB = B(tau);
    const shake = shakeOf(W, [[9.75, 1.6], ...spitData.flatMap((d) => d.tg.map((g) => [g.land, 0.35]))]);
    ctx.save(); ctx.translate(shake.x, shake.y);
    const mk = kIn(tau, 7.7, 9.2);
    if (tau >= 7.7 && tau < 9.8) {
      const fx = B(7.7).x;
      markStrip(ctx, G, fx - bu * 1.4, 0.18 * w, tau < 9.2 ? mk : 1, W.t, W.red, bu, -1);
    }
    drawShotHits(W, 'back');
    // (Plan C task C10, edit c) the weapons are drawn by def.attacks; a.art carries this view's own values
    const drillA = sceneAtk('drill_charge', 7.7, 9.75, { ram: 9.2, ramEnd: 10.4, ramHit: 9.85, ramX: (tt) => B(tt).x + bu * 1.6, hit: { t: 9.75, x: 0.235 * w + bu * 0.6 }, cur: sB, chargeX: sB.x + bu * 1.5, chargeDir: -Math.PI * 0.35 }, W);
    const spitA = spitData.map((d) => sceneAtk('regolith_spit', d.rel - SPIT_REL, d.tg[0].land, d, W));
    ATTACKS.drill_charge.draw(ctx, drillA, 0, sceneP(W, 'back'));
    // skid-steer dust while it turns on the spot
    for (const tt0 of [3.2, 7.0]) {
      const a = tau - tt0;
      if (a >= 0 && a < 1.4) for (let j = 0; j < 2; j++) { const s = B(tt0 + 0.35); fxDust(ctx, s.x + (j ? 1 : -1) * bu * 1.3, G(s.x + (j ? 1 : -1) * bu * 1.3), a, tt0 * 9 + j, 3, bu * 0.6, bu * 0.5, 1.2, bu * 0.15, bu * 0.5, [150, 146, 136], 0.45); }
    }
    for (const A of spitA) ATTACKS.regolith_spit.draw(ctx, A, 0, sceneP(W, 'back'));
    drawBoss(ctx, sB);
    drawTanks(W);
    drawShots(W);
    for (const A of spitA) ATTACKS.regolith_spit.draw(ctx, A, 0, sceneP(W, 'front'));
    ATTACKS.drill_charge.draw(ctx, drillA, 0, sceneP(W, 'front'));
    drawShotHits(W, 'front');
    drawShotHits(W, 'text');
    for (const d of spitData) d.tg.forEach((g, j) => { if (j !== 2 || d === spitData[1]) fxFloater(ctx, g.x, G(g.x) - u * 1.3, ageOf(W, g.land, 1.2), `-${8 + j * 2}`, '#ff8a6e', Math.max(12, u * 0.42)); });
    fxFloater(ctx, 0.2 * w, G(0.2 * w) - u * 1.4, ageOf(W, 9.75, 1.2), '-22', '#ff8a6e', Math.max(13, u * 0.5));
    ctx.restore();
    flashOf(W, [[9.75, 0.12, 0.235 * w + bu * 0.6, G(0.235 * w + bu * 0.6) - bu * 0.5]]);
    phaseTag(W, 'PHASE 1  100-66%');
    callout(W, 'REGOLITH SPIT', ageOf(W, 1.7, 1.6), 1.6, ['lobbed rock splits in three', 'splits in three']);
    callout(W, 'REGOLITH SPIT', ageOf(W, 5.5, 1.6), 1.6, ['lobbed rock splits in three', 'splits in three']);
    callout(W, 'DRILL CHARGE', ageOf(W, 7.7, 2.3), 2.3, ['drive clear of the red strip', 'clear the red strip']);
  }

  // ======================================================================================
  // VIEW p2 -- LOW-G RAMPAGE (66-33%: DENTED, a missing panel, sparking wires, thin smoke):
  // Moon Slam leaps travel on 3D arcs (swinging toward the viewer, turning its front to us
  // mid-air, banking), Drillers summoned.
  // ======================================================================================
  function viewP2(W) {
    // the camera eases out for the leaps (EASE_OUT: tanks at the 26 px floor); never so close that the
    // raised arms on the central plateau (~1.81 body heights) would leave the frame
    W.u = Math.min(W.u * EASE_OUT, (W.G(0.5 * W.w) - Math.max(6, W.h * 0.015)) / (1.81 * LADDER.M)); W.bu = BU(W.u);
    const { ctx, w, h, u, bu, tau, G } = W, du = drillerH({ u });
    W.size = 'M'; W.phase = 2; W.hp = (tt) => lerp(0.64, 0.52, tt / W.P);
    // leap height: as before, and capped so the leap's top (~1.81 body heights early on, ~1.74 at the apex,
    // its raised arms) stays in the frame
    const Hm = heightPx({ u, size: 'M' }), mTop = Math.max(6, h * 0.015);
    const jumpH = Math.max(0, Math.min(clamp(Math.min(G(0.37 * w), G(0.5 * w), G(0.565 * w), G(0.63 * w)) - h * 0.59, h * 0.09, h * 0.235),
      (G(0.5 * w) - mTop - 1.81 * Hm) / 0.42, Math.min(G(0.435 * w), G(0.5 * w), G(0.565 * w)) - mTop - 1.74 * Hm));
    const segs = [
      { a: 0.0, b: 0.75, act: 'idle', x0: 0.5, f0: 1 },
      { a: 0.75, b: 3.5, act: 'fly', x0: 0.5, x1: 0.63, f0: 1 },
      { a: 3.5, b: 4.2, act: 'attack', x0: 0.63, f0: 1, slamEnd: 1 },
      { a: 4.2, b: 5.0, act: 'special', x0: 0.63, f0: 1 },
      { a: 5.0, b: 5.6, act: 'idle', x0: 0.63, f0: 1, f1: -1 },
      { a: 5.6, b: 6.0, act: 'idle', x0: 0.63, f0: -1 },
      { a: 6.0, b: 8.75, act: 'fly', x0: 0.63, x1: 0.37, f0: -1 },
      { a: 8.75, b: 9.45, act: 'attack', x0: 0.37, f0: -1, slamEnd: 1 },
      { a: 9.45, b: 10.05, act: 'idle', x0: 0.37, f0: -1, f1: 1 },
      { a: 10.05, b: 11.6, act: 'move', x0: 0.37, x1: 0.5, f0: 1 },
      { a: 11.6, b: 12.0, act: 'idle', x0: 0.5, f0: 1 },
    ];
    const jumps = [{ a: 0.75, b: 3.5 }, { a: 6.0, b: 8.75 }];
    const B = (tt) => bossFrom(W, segs, tt, (s, seg, k, t2) => {
      if (seg.act === 'fly') {
        const lift = Math.pow(Math.sin(Math.PI * k), 0.75), sg = seg.f0 > 0 ? 1 : -1;
        s.alt = jumpH * lift;
        s.x = lerp(seg.x0, seg.x1, ease(k)) * w; s.groundY = G(s.x);
        s.jets = k < 0.22 ? 1 - (k / 0.22) * 0.38 : k > 0.78 ? 0.62 + 0.38 * (k - 0.78) / 0.22 : 0.62 + (W.red ? 0 : 0.06 * Math.sin(t2 * 11));
        s.slam = k > 0.8 ? (k - 0.8) / 0.2 : 0;
        s.spin = 0.6;
        // a 3D arc: it swings toward the viewer and turns its front to us at the top, banking
        const arc = Math.sin(Math.PI * k);
        s.depth = 42 * arc;
        s.yaw = (sg > 0 ? TH0 : Math.PI - TH0) + sg * 0.42 * arc * (W.red ? 0.5 : 1);
        s.bank = -0.1 * arc * sg * (W.red ? 0.4 : 1);
        s.pitch = lerp(-0.12, 0.16, ease(k)) * (W.red ? 0.5 : 1);
      }
      if (seg.act === 'attack') { s.slam = 1; s.atk = 0; s.arms = mixPose(POSE.strike, POSE.rest, ease(k)); s.squash = Math.max(0, 1 - k * 2.2); }
      if ((seg.a === 0.0 && k > 0.5) || seg.a === 5.6) { const q = seg.a === 0.0 ? (k - 0.5) / 0.5 : k; s.squash = q; s.arms = mixPose(POSE.rest, POSE.raise, ease(q)); }
      if (seg.act === 'special') { s.arms = mixPose(POSE.rest, POSE.roar, Math.sin(Math.PI * k)); }
    });
    const slams = [{ t: 3.5, x: 0.63 * w }, { t: 8.75, x: 0.37 * w }];
    const drillers = [
      { e: 4.45, x0: 0.555, x1: 0.30, die: 6.45, face: -1 },
      { e: 4.65, x0: 0.70, x1: 0.742, die: 7.05, face: 1, arrive: 5.9 },
      { e: 4.85, x0: 0.47, x1: 0.33, die: 5.85, face: -1 },
    ];
    const drX = (d, tt) => {
      const end = d.arrive || d.die;
      return lerp(d.x0, d.x1, c01((tt - d.e - 0.35) / (end - d.e - 0.35))) * w;
    };
    const crates = drillers.map((d, i) => ({ x: drX(d, d.die), t0: d.die, land: d.die + 1.0, take: [7.95, 8.3, 7.35][i] }));
    W.tanks = tanks6(W, (T) => {
      T[2].moves = [[0, 0.23], [6.6, 0.23], [7.4, 0.33], [7.7, 0.33], [8.6, 0.23], [12, 0.23]];
      T[3].moves = [[0, 0.77], [8.0, 0.77], [8.3, 0.745], [8.6, 0.745], [9.2, 0.77]];
      T[3].hops = [[3.5, 0.45], [6.2, 0.12], [6.6, 0.12]];
      T[4].hops = [[3.5, 0.2]];
      T[2].hops = [[8.75, 0.4]];
      T[1].hops = [[8.75, 0.16]];
    });
    // every tank fires twice a loop, 5-7 s apart across the loop seam too (the 5 s fire cooldown)
    const plan = [
      [3, 0.6, 1.0, 'core'], [4, 0.9, 1.2, 'core'], [5, 1.8, 1.2, 'armor', [-50, -50]], [2, 2.6, 1.2, 'armor', [-20, -30]],
      [1, 4.1, 0.95, 'minion', 2], [0, 4.3, 1.05, 'minion', 0], [4, 5.9, 1.15, 'minion', 1], [3, 6.4, 1.1, 'core'],
      [5, 7.6, 1.2, 'armor', [0, -80]], [2, 9.2, 1.1, 'armor', [-45, -70]], [1, 10.0, 1.1, 'armor', [10, -90]], [0, 10.6, 1.2, 'core'],
    ];
    const shots = plan.map(([i, t0, dur, kind, tg]) => ({
      tank: i, t0, dur, hit: kind, dmg: kind === 'core' ? 24 : 8 + ((i * 5 + Math.round(t0)) % 7),
      to: (tt) => {
        if (kind === 'minion') { const d = drillers[tg]; return { x: drX(d, tt), y: G(drX(d, tt)) - drillerH({ u }) * 0.5 }; }
        const s = B(tt); return kind === 'core' ? coreAt(s) : bossPoint(s, tg[0], tg[1]);
      },
    }));
    shots.forEach((sh) => { if (sh.hit === 'minion') { const d = drillers[plan[shots.indexOf(sh)][4]]; sh.dur = d.die - sh.t0; } });
    W.geoms = shots.map((sh) => Object.assign(shotGeom(W, sh), { sh }));
    const sB = B(tau);
    const shake = shakeOf(W, slams.map((sl) => [sl.t, 2.2]));
    ctx.save(); ctx.translate(shake.x, shake.y);
    for (const sl of slams) {
      const a = ageOf(W, sl.t - 1.5, 1.5);
      if (a >= 0) markCircle(ctx, sl.x, G(sl.x), bu * 2.6, a / 1.5, W.t, W.red, bu);
    }
    drawShotHits(W, 'back');
    // (Plan C task C10, edit c) the Moon Slams are drawn by def.attacks; a.art carries this view's own values
    const slamA = slams.map((sl, i) => sceneAtk('moon_slam', sl.t - 1.5, sl.t, { slam: sl, launch: jumps[i].a, launchX: B(jumps[i].a).x, flight: jumps[i], cur: sB }, W));
    for (const A of slamA) ATTACKS.moon_slam.draw(ctx, A, 0, sceneP(W, 'back', ['landDust']));
    for (const d of drillers) fxDust(ctx, d.x0 * w, G(d.x0 * w), ageOf(W, d.e, 1.4), d.e, 5, du * 0.7, du * 1.3, 1.4, du * 0.15, du * 0.5, [150, 146, 136], 0.6);
    for (const A of slamA) ATTACKS.moon_slam.draw(ctx, A, 0, sceneP(W, 'back', ['launchDust']));
    for (const A of slamA) ATTACKS.moon_slam.draw(ctx, A, 0, sceneP(W, 'back', ['wash']));
    drawBoss(ctx, sB);
    drillers.forEach((d, i) => {
      if (!(ageOf(W, d.e, d.die - d.e) >= 0)) return;
      const a = ageOf(W, d.e, d.die - d.e);
      const x = drX(d, tau), emerge = c01(a / 0.4);
      const drilling = d.arrive && tau > d.arrive;
      const ds = { t: W.t + i, x, groundY: G(x), u, face: d.face, act: drilling ? 'attack' : a < 0.4 ? 'idle' : 'move', hp: 1, phase: 2, reduced: W.red, alt: -drillerH({ u }) * (1 - emerge) * 0.9 };
      ctx.save();
      if (emerge < 1) clipAboveGround(ctx, { groundY: G(x), groundAt: G }, x - bu * 3, x + bu * 3);
      drawDriller(ctx, ds);
      ctx.restore();
      if (a < 0.6) fxChips(ctx, G, d.x0 * w, G(d.x0 * w), a, d.e * 9, 10, du * 2.6, 0.8, -Math.PI / 2, 1.6, du * 4, du * 0.11, [C.rock1, C.rock2, C.rock3]);
    });
    crates.forEach((c, i) => {
      const a = ageOf(W, c.t0, c.take + 0.3 - c.t0);
      if (a < 0) return;
      const landK = c01(a / (c.land - c.t0));
      const gy = G(c.x);
      const y = landK < 1 ? lerp(gy - u * 2.4, gy, ease(landK)) - Math.sin(Math.PI * c01(a / 0.4)) * u * 0.6 * (1 - landK) : gy;
      const vanish = c01((tau - c.take) / 0.3);
      ctx.save(); ctx.globalAlpha = 1 - vanish;
      drawCrate(W, c.x, y, tankR(W) * (261 / 276) * (0.3 + 0.7 * ease(c01(a / 0.35))), landK, W.t + i);
      ctx.restore();
    });
    drawTanks(W);
    drawShots(W);
    for (const A of slamA) ATTACKS.moon_slam.draw(ctx, A, 0, sceneP(W, 'front'));
    drillers.forEach((d, i) => drillerPop(W, drX(d, d.die), G(drX(d, d.die)), ageOf(W, d.die, 2.2), 90 + i, d.face));
    { const d = drillers[1]; ATTACKS.minion_driller.draw(ctx, sceneAtk('minion_driller', d.arrive, d.die, { on: tau > d.arrive && tau < d.die, x: drX(d, tau) + du * 0.65, y: G(drX(d, tau)) - du * 0.42, n: 8, spd: du * 3, dir: Math.PI, spread: 2, g: du * 2, lw: Math.max(1.2, du * 0.05) }, W), 0, sceneP(W, 'front')); }
    drawShotHits(W, 'front');
    drawShotHits(W, 'text');
    const fs = Math.max(12, u * 0.44);
    fxFloater(ctx, 0.77 * w, G(0.77 * w) - u * 1.5, ageOf(W, 3.55, 1.2), '-24', '#ff8a6e', fs * 1.1);
    fxFloater(ctx, 0.855 * w, G(0.855 * w) - u * 1.4, ageOf(W, 3.6, 1.2), '-10', '#ff8a6e', fs);
    fxFloater(ctx, 0.215 * w, G(0.215 * w) - u * 1.5, ageOf(W, 8.8, 1.2), '-20', '#ff8a6e', fs * 1.1);
    fxFloater(ctx, 0.77 * w, G(0.77 * w) - u * 1.4, ageOf(W, 6.3, 1.2), '-6', '#ff8a6e', fs);
    crates.forEach((c) => fxFloater(ctx, c.x, G(c.x) - u * 1.5, ageOf(W, c.take, 1.2), '+2 SPECIAL', '#ffd23f', fs));
    ctx.restore();
    flashOf(W, slams.map((sl) => [sl.t, 0.16, sl.x, G(sl.x)]));
    phaseTag(W, 'PHASE 2  66-33%');
    callout(W, 'MOON SLAM', ageOf(W, 0.8, 2.6), 2.6, ['move off the red circle', 'leave the red circle']);
    callout(W, 'DRILLERS', ageOf(W, 4.4, 1.6), 1.6, ['shoot them for supply crates', 'shoot for crates']);
    callout(W, 'MOON SLAM', ageOf(W, 6.05, 2.6), 2.6, ['move off the red circle', 'leave the red circle']);
  }

  // ======================================================================================
  // VIEW p3 -- UNDERMINE (33-0%: WRECKED, torn hull, three smoke trails, a fire now and then):
  // burrows, hunts a player, erupts corkscrewing out of the ground (a real 3D spin), the core
  // is exposed 3 s.
  // ======================================================================================
  function viewP3(W) {
    W.u = W.u * EASE_OUT; W.bu = BU(W.u);               // the camera eases out for the eruptions
    const { ctx, w, h, u, bu, tau, G } = W;
    W.size = 'M'; W.phase = 3; W.hp = (tt) => lerp(0.30, 0.21, tt / W.P);
    const cyc = [
      { off: 0, target: 1, land: 0.37, from: 0.63, face: 1 },
      { off: 6, target: 4, land: 0.63, from: 0.37, face: -1 },
    ];
    W.tanks = tanks6(W, (T) => {
      T[1].moves = [[0, 0.145], [0.3, 0.145], [1.4, 0.105], [3.4, 0.105], [5.0, 0.145]];
      T[4].moves = [[6, 0.855], [6.3, 0.855], [7.4, 0.895], [9.4, 0.895], [11.0, 0.855]];
      T[1].hops = [[1.5, 0.6]]; T[0].hops = [[1.55, 0.2]];
      T[4].hops = [[7.5, 0.6]]; T[5].hops = [[7.55, 0.2]];
      T.forEach((t2) => { t2.hp = Math.max(0.35, (t2.hp || 1) - 0.25); });
    });
    const lockX = (c) => keyed(W.tanks[c.target].moves, c.off + 0.9) * w;
    // the eruption hop: as before (0.2 of the frame), capped so its top (~1.84 body heights, tucked arms
    // over a pitched-up nose) stays in the frame
    const Hm = heightPx({ u, size: 'M' });
    const hopH = (c) => Math.max(0, Math.min(h * 0.2, Math.min(G(lockX(c)), G(c.land * w), G((lockX(c) + c.land * w) / 2)) - Math.max(6, h * 0.015) - 1.84 * Hm));
    const tgtX = (c, tt) => (tt < c.off + 0.9 ? keyed(W.tanks[c.target].moves, tt) * w : lockX(c));
    const st = (tt) => {
      const c = tt >= 6 ? cyc[1] : cyc[0], k = tt - c.off;
      const s = { t: W.t, u, size: 'M', phase: 3, hp: W.hp(tt), reduced: W.red, groundAt: G, face: c.face };
      const base = c.face > 0 ? TH0 : Math.PI - TH0, sg = c.face;
      if (k < 1.5) { s.burrow = 1; s.x = lerp(c.from * w, tgtX(c, tt), ease(k / 1.5)); s.act = 'special'; }
      else if (k < 2.0) {
        const q = (k - 1.5) / 0.5;
        s.x = lerp(lockX(c), c.land * w, ease(q)); s.burrow = Math.max(0, 1 - q * 3);
        s.alt = Math.sin(Math.PI * q) * hopH(c); s.pitch = lerp(-0.7, 0.1, q); s.act = 'fly'; s.jets = 0.6 * (1 - q); s.arms = POSE.tuck.slice();
        // corkscrews out of the regolith: a real 3D spin that settles on its facing
        s.yaw = base - sg * (1 - eOut(q)) * (W.red ? 0.6 : 1.5);
        s.depth = 30 * Math.sin(Math.PI * q);
      } else if (k < 5.2) {
        s.x = c.land * w; s.act = 'idle';
        s.squash = Math.max(0, 1 - (k - 2.0) / 0.3) * 0.8;
        s.vent = k < 2.2 ? (k - 2.0) / 0.2 : k > 5.05 ? Math.max(0, 1 - (k - 5.05) / 0.15) : 1;
        if (k > 2.2 && k < 5.0) s.arms = mixPose(POSE.rest, [74, -30, 0.5], 0.5 + 0.5 * Math.sin((k - 2.2) * 3) * (W.red ? 0.3 : 1));
      } else {
        const q = (k - 5.2) / 0.8;
        s.x = c.land * w; s.act = 'special'; s.pitch = lerp(0, 0.95, ease(q * 1.6)); s.burrow = eIn(q); s.arms = POSE.tuck.slice();
        s.yaw = base + sg * 0.5 * ease(q) * (W.red ? 0.5 : 1);
      }
      s.groundY = G(s.x);
      return s;
    };
    // one shot per tank per 6 s cycle, at the same moment of each cycle: every tank fires exactly
    // 6 s apart (the 5 s fire cooldown)
    const plan = [
      [0, 0.4, 1.0, 'ground', 0], [5, 0.9, 1.3, 'ground', 0], [2, 2.4, 1.0, 'core'], [3, 2.8, 1.1, 'core'], [4, 3.4, 1.2, 'core'], [1, 4.0, 1.0, 'armor', [-40, -70]],
      [0, 6.4, 1.0, 'ground', 0], [5, 6.9, 1.2, 'ground', 0], [2, 8.4, 1.0, 'core'], [3, 8.8, 1.1, 'core'], [4, 9.4, 1.2, 'core'], [1, 10.0, 0.9, 'armor', [-30, -50]],
    ];
    const CORE_DMG = [27, 29, 26, 28, 30, 27, 29, 28];
    let coreN = 0;
    const shots = plan.map(([i, t0, dur, kind, tg]) => ({
      tank: i, t0, dur, hit: kind, dmg: kind === 'core' ? CORE_DMG[coreN++ % CORE_DMG.length] : 10,
      to: (tt) => {
        const s = st(tt);
        if (kind === 'ground') { const x = s.x + (i < 3 ? -1 : 1) * bu * 0.4; return { x, y: G(x) }; }
        return kind === 'core' ? coreAt(s) : bossPoint(s, tg[0], tg[1]);
      },
    }));
    W.geoms = shots.map((sh) => Object.assign(shotGeom(W, sh), { sh }));
    const sB = st(tau);
    const shake = shakeOf(W, cyc.flatMap((c) => [[c.off + 1.5, 2.4], [c.off + 2.0, 1.0]]));
    ctx.save(); ctx.translate(shake.x, shake.y);
    for (const c of cyc) {
      const k = tau - c.off;
      if (k >= 0 && k < 1.5) markCircle(ctx, tgtX(c, tau), G(tgtX(c, tau)), bu * 1.7, k / 1.5, W.t, W.red, bu);
    }
    drawShotHits(W, 'back');
    // (Plan C task C10, edit c) the Undermines are drawn by def.attacks; a.art carries this view's own values.
    // Each record's beat runs from the dive that ends the cycle before it (0.8 s before its burrow run)
    // to its landing, so record A's dive is cycle B's and B's is A's, drawn where the scene drew them.
    const mineA = cyc.map((c, i) => {
      const p = cyc[1 - i];
      return sceneAtk('undermine', c.off - 0.8, c.off + 1.5, {
        erupt: { t: c.off + 1.5, x: lockX(c), so: c.off }, land: { t: c.off + 2.0, x: c.land * w, so: c.off },
        dive: { tDust: p.off + 5.3, tChips: p.off + 5.25, x: p.land * w, face: p.face, so: p.off }, mound: { t: c.off - 0.8, life: 2.8 }, cur: sB,
      }, W);
    });
    ATTACKS.undermine.draw(ctx, mineA[0], 0, sceneP(W, 'back', ['eruptDust', 'landDust']));
    ATTACKS.undermine.draw(ctx, mineA[1], 0, sceneP(W, 'back', ['diveDust']));
    ATTACKS.undermine.draw(ctx, mineA[1], 0, sceneP(W, 'back', ['eruptDust', 'landDust']));
    ATTACKS.undermine.draw(ctx, mineA[0], 0, sceneP(W, 'back', ['diveDust']));
    for (const A of mineA) ATTACKS.undermine.draw(ctx, A, 0, sceneP(W, 'back', ['mound']));
    drawBoss(ctx, sB);
    ATTACKS.undermine.draw(ctx, mineA[1], 0, sceneP(W, 'front', ['diveChips']));
    ATTACKS.undermine.draw(ctx, mineA[0], 0, sceneP(W, 'front', ['diveChips']));
    drawTanks(W);
    drawShots(W);
    for (const A of mineA) ATTACKS.undermine.draw(ctx, A, 0, sceneP(W, 'front', ['erupt']));
    {
      const c = tau >= 6 ? cyc[1] : cyc[0], k = tau - c.off;
      if (k >= 2.2 && k < 5.2) {
        const cp = coreAt(sB), left = 1 - (k - 2.2) / 3, R = cp.r * 1.9;
        ctx.save();
        ctx.strokeStyle = 'rgba(8,10,16,0.6)'; ctx.lineWidth = Math.max(3, bu * 0.12);
        ngon(ctx, null, cp.x, cp.y, R, R, 40, 0); ctx.stroke();
        ctx.strokeStyle = '#ffb347'; ctx.lineWidth = Math.max(2, bu * 0.08); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(cp.x, cp.y, R, -Math.PI / 2, -Math.PI / 2 + TAU * left); ctx.stroke();
        const fs = Math.max(12, Math.round(bu * 0.4));
        ctx.font = `700 ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,10,16,0.9)'; ctx.lineJoin = 'round';
        const txt = `${Math.ceil(left * 3)}`;
        ctx.strokeText(txt, cp.x + R * 0.95, cp.y - R * 0.95); ctx.fillStyle = '#ffe2b8'; ctx.fillText(txt, cp.x + R * 0.95, cp.y - R * 0.95);
        ctx.restore();
      }
    }
    drawShotHits(W, 'front');
    drawShotHits(W, 'text');
    const fs = Math.max(12, u * 0.46);
    fxFloater(ctx, 0.105 * w, G(0.105 * w) - u * 1.6, ageOf(W, 1.55, 1.2), '-18', '#ff8a6e', fs);
    fxFloater(ctx, 0.895 * w, G(0.895 * w) - u * 1.6, ageOf(W, 7.55, 1.2), '-18', '#ff8a6e', fs);
    ctx.restore();
    flashOf(W, cyc.map((c) => [c.off + 1.5, 0.15, lockX(c), G(lockX(c))]));
    phaseTag(W, 'PHASE 3  33-0%');
    for (const c of cyc) {
      callout(W, 'UNDERMINE', ageOf(W, c.off + 0.05, 1.5), 1.5, ['it tunnels to you - keep driving', 'keep driving']);
      callout(W, 'CORE EXPOSED', ageOf(W, c.off + 2.15, 2.9), 2.9, ['double damage for 3 seconds', 'double damage, 3 s']);
    }
  }
  // the burrowing mound: broken regolith with the drill-maw breaching through it like a fin --
  // a real ring seen edge-on-ish (its axis along the travel), spinning, half buried
  function burrowMound(W, sB) {
    const { ctx, G } = W, u = W.bu || W.u;              // sized to the boss
    const x = sB.x, gy = G(x), mw = u * 1.9, mh = u * (0.46 + (W.red ? 0 : 0.07 * Math.sin(W.t * 18)));
    for (let j = 1; j <= 6; j++) {
      const tx2 = x - sB.face * mw * (0.6 + j * 0.42), ty2 = G(tx2), rh = mh * (0.42 - j * 0.055);
      if (rh > 0.5) poly(ctx, j % 2 ? C.rock3 : C.rock4, [tx2 - mw * 0.32, ty2 + 1, tx2 - mw * 0.1, ty2 - rh, tx2 + mw * 0.15, ty2 - rh * 0.7, tx2 + mw * 0.32, ty2 + 1]);
    }
    {
      const yaw = sB.face > 0 ? TH0 : Math.PI - TH0;
      const k = u * 0.95 / 26;
      const V = mkView(x + sB.face * mw * 0.12, gy + u * 0.5, k, yaw, 0, 0, 1, null);
      const st = { t: W.t, red: W.red, heat: 0.9, fierce: 1, spin: W.t * (W.red ? 2.5 : 8), stage: 0 };
      ctx.save();
      clipAboveGround(ctx, { groundY: gy, groundAt: G }, x - u * 4, x + u * 4);
      drawMaw(ctx, V, pose(ALONG_X, [-6, -26, 0]), st, 0);
      ctx.restore();
      if (!W.red) fxSparks(ctx, x, gy - u * 0.9, frac(W.t * 6) * 0.35, Math.floor(W.t * 6), aq(W, 7), u * 3.2, 0.35, -Math.PI / 2 - sB.face * 0.9, 1.0, u * 3, Math.max(1.2, u * 0.05), true);
    }
    poly(ctx, C.rock3, [x - mw, gy + 1, x - mw * 0.5, gy - mh * 0.7, x - mw * 0.1, gy - mh, x + mw * 0.4, gy - mh * 0.8, x + mw, gy + 1]);
    poly(ctx, C.rock2, [x - mw * 0.5, gy - mh * 0.7, x - mw * 0.1, gy - mh, x + mw * 0.4, gy - mh * 0.8, x + mw * 0.2, gy - mh * 0.55, x - mw * 0.3, gy - mh * 0.5]);
    for (const [ox2, sz2] of [[-0.62, 0.22], [0.55, 0.18], [0.1, 0.26]]) box(ctx, C.rock1, x + mw * ox2, gy - mh * 0.95 - sz2 * u * 0.3, sz2 * u, sz2 * u * 0.7);
    if (!W.red) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, gy - mh * 0.4, mw * 0.9, [255, 140, 50], 0.22); ctx.restore(); }
    ctx.strokeStyle = `rgba(255,${W.red ? 120 : Math.round(100 + 50 * Math.sin(W.t * 9))},40,0.85)`; ctx.lineWidth = Math.max(1.2, u * 0.05);
    ctx.beginPath(); ctx.moveTo(x - mw * 0.6, gy - mh * 0.3); ctx.lineTo(x - mw * 0.15, gy - mh * 0.75); ctx.lineTo(x + mw * 0.1, gy - mh * 0.4); ctx.lineTo(x + mw * 0.5, gy - mh * 0.6); ctx.stroke();
    fxChips(ctx, G, x, gy - mh, frac(W.t * 2.5) * 0.4, Math.floor(W.t * 2.5), aq(W, 6), u * 2, 0.4, -Math.PI / 2, 1.5, u * 4, u * 0.1, [C.rock1, C.rock2, C.rock3]);
    for (let j = 0; j < 3; j++) { const q = frac(W.t * 1.3 + j / 3); fxDust(ctx, x - sB.face * mw * 0.3, gy - mh * 0.6, q * 1.0, Math.floor(W.t * 1.3 + j / 3) * 3 + j, aq(W, 2), u * 0.5, u * 1.1, 1, u * 0.2, u * 0.6, [150, 146, 136], 0.55); }
  }

  // ======================================================================================
  // VIEW minion -- the DRILLER up close
  // ======================================================================================
  function viewMinion(W) {
    const { ctx, w, h, tau, G } = W;
    // the close-up: the driller keeps its approved size, the tank takes the new 20% smaller scale
    const u = Math.min(h * 0.3, w * 0.14) * 0.8; W.u = u;
    const r = u / 1.59, H = drillerH({ u });
    const T0 = 0.22, hullFront = T0 * w + 1.35 * r;
    const DX = (hullFront + 0.74 * H) / w;
    const dx = (tt) => keyed([[0, 1.18], [2.7, DX], [4.0, DX]], tt) * w;
    const die = 4.85, land = 5.9, take = 6.85;
    W.tanks = [{ x01: T0, face: 1, skin: 'olive', accent: SEATS[0], moves: [[0, T0], [4.0, T0], [4.45, 0.12], [5.9, 0.12], [6.85, DX - 0.07], [7.6, DX - 0.07], [8.6, T0]], hops: [[3.0, 0.05], [3.45, 0.05], [3.9, 0.05]], aim0: 22, fire: [4.6] }];
    W.tanks[0].aimOverride = (tt) => keyed([[0, 22], [3.9, 22], [4.4, 3], [4.95, 3], [5.6, 22]], tt);
    W.geoms = [];
    const ddx = dx(tau), gy = G(ddx), attack = tau > 2.7 && tau < die;
    if (tau < die) {
      for (let j = 0; j < 2; j++) { const q = frac(W.t * 1.6 + j / 2); fxDust(ctx, ddx + H * 0.4, gy, q * 1.0, Math.floor(W.t * 1.6 + j / 2) * 2 + j, 2, H * 0.25, H * 0.25, 1, H * 0.06, H * 0.18, [150, 146, 136], attack ? 0.15 : 0.45); }
      drawDriller(ctx, { t: W.t, x: ddx, groundY: gy, u, face: -1, act: attack ? 'attack' : 'move', hp: tau > 4.2 ? 0.4 : 1, phase: 2, reduced: W.red, pitch: attack ? -0.07 * Math.sin(Math.min(1, (tau - 2.7) / 0.3) * Math.PI / 2) : 0 });
    }
    if (tau >= die && tau < take + 0.3) {
      const cx = DX * w, landK = c01((tau - die) / (land - die));
      const pop = Math.sin(Math.PI * c01((tau - die) / 0.5)) * H * 0.9;
      const y = landK < 1 ? lerp(gy - H * 0.2, G(cx), ease(landK)) - pop * (1 - landK) : G(cx);
      ctx.save(); ctx.globalAlpha = 1 - c01((tau - take) / 0.3);
      drawCrate(W, cx, y, r * (261 / 276) * (0.3 + 0.7 * ease(c01((tau - die) / 0.35))), landK, W.t);
      ctx.restore();
    }
    drawTanks(W);
    const st0 = W.tanks[0]._last;
    if (st0 && tau >= 4.6 && tau < die && window.WB_tankMuzzle) {
      const M = window.WB_tankMuzzle(st0.x, st0.gy, r, { face: 1, aim: st0.aim, tilt: st0.tilt });
      const k = (tau - 4.6) / (die - 4.6), tx = ddx - H * 0.1, ty = gy - H * 0.5;
      ctx.save(); ctx.translate(lerp(M.x, tx, k), lerp(M.y, ty, k)); ctx.rotate(Math.atan2(ty - M.y, tx - M.x)); shellSprite(ctx, r * 0.36); ctx.restore();
      muzzleFlash(ctx, M.x, M.y, Math.cos((st0.aim * Math.PI) / 180), -Math.sin((st0.aim * Math.PI) / 180), tau - 4.6, r * 0.42);
    }
    ATTACKS.minion_driller.draw(ctx, sceneAtk('minion_driller', 2.7, die, { on: attack, x: hullFront + H * 0.02, y: gy - H * 0.47, n: 12, spd: H * 2.2, dir: Math.PI * 0.08, spread: 2.0, g: H * 2, lw: Math.max(1.5, H * 0.025) }, W), 0, sceneP(W, 'front'));
    drillerPop(W, DX * w, gy, tau - die, 7, -1);
    fxChips(ctx, G, DX * w, gy - H * 0.5, tau - die, 8, 8, H * 2.2, 1.4, -Math.PI * 0.6, 1.2, H * 3, H * 0.07, [C.st3, C.chrome, C.haz]);
    const fs = Math.max(13, h * 0.05);
    fxFloater(ctx, hullFront - r * 0.3, gy - u * 1.15, tau - 3.0, '-6', '#ff8a6e', fs);
    fxFloater(ctx, hullFront - r * 0.3, gy - u * 1.15, tau - 3.45, '-6', '#ff8a6e', fs);
    const yTop = h * 0.24;
    fxFloater(ctx, DX * w + H * 1.45, Math.max(yTop, gy - H * 1.1), tau - die, 'DOWNED', '#ffd9a0', fs);
    if (w < 640) fxFloater(ctx, DX * w + H * 1.45, Math.max(yTop, gy - H * 1.1), tau - take, '+2 SPECIAL', '#ffd23f', fs * 1.1);
    else fxFloater(ctx, DX * w, Math.max(yTop + fs, gy - u * 1.5), tau - take, '+2 SPECIAL', '#ffd23f', fs * 1.1);
    titleBlock(W, 'DRILLER', w < 640 ? 'shoot it for a supply crate' : 'crawls at tanks and drills in  -  shoot it for a supply crate');
  }

  // ======================================================================================
  // VIEW mega -- CRATERMAW PRIME: Cratermaw suited up. Idles with its crown grinding, the
  // camera orbits slowly round it (so its new parts read in 3D), and it calls the ORBITAL
  // DRILL from its uplink dish twice.
  // ======================================================================================
  // The mega form is 8.0 tank heights and its raised guard (fists high, the dish on its mast) reaches
  // ~13.75 tank heights above its tracks, more than this landscape frame holds at the fight scale: the
  // camera eases out until it fits under a thin top margin (never cropped), never past the fight scale.
  function megaFit(W, px) {
    const { w, h, G } = W;
    return Math.min(TANK_U(w, h), (G(px) - Math.max(8, h * 0.025)) / 13.9);
  }
  function viewMega(W) {
    const { ctx, w, h, tau, G } = W;
    const narrow = w < 640, px = (narrow ? 0.52 : 0.5) * w;
    const u = megaFit(W, px), bu = BU(u); W.u = u; W.bu = bu;
    const strikes = [{ c0: 1.8, m0: 2.6, hit: 4.1, x: 0.1 }, { c0: 7.0, m0: 7.8, hit: 9.3, x: 0.9 }];
    const charge = Math.max(...strikes.map((s2) => (tau >= s2.c0 && tau < s2.hit + 0.6 ? Math.min(1, (tau - s2.c0) / 0.6, (s2.hit + 0.6 - tau) / 0.5) : 0)));
    // a slow orbit round it: +-0.22 rad, once per loop (seamless)
    const orbit = (W.red ? 0.08 : 0.22) * Math.sin(TAU * tau / W.P);
    // the gauntlets breathe in a raised guard and punch up to the sky as the dish calls the strike
    const arms = mixPose(mixPose(MEGA_ARMS, [76, -130, -0.5], 0.5 + 0.5 * Math.sin(TAU * tau / W.P * 2 + 1) * (W.red ? 0.3 : 1)), MEGA_ROAR, charge * 0.85);
    const sP = { t: W.t, x: px, groundY: G(px), u, face: 1, orbit, act: 'idle', hp: 0.9, phase: 2, reduced: W.red, charge, arms, spread: lerp(MEGA_SPREAD, 1, charge) };
    W.tanks = [
      { x01: 0.1, face: 1, skin: 'olive', accent: SEATS[0], hops: [[4.15, 0.5]], aim0: 48 },
      { x01: 0.9, face: -1, skin: 'desert', accent: SEATS[1], hops: [[9.35, 0.5]], aim0: 48 },
    ];
    W.geoms = [];
    const shake = shakeOf(W, strikes.map((s2) => [s2.hit, 2.6]));
    ctx.save(); ctx.translate(shake.x, shake.y);
    // (Plan C task C10, edit c) the Orbital Drills are drawn by def.attacks; a.art carries this view's own values
    const orbA = (s2, dish) => sceneAtk('orbital_drill', s2.m0, s2.hit, { x: s2.x * w, hit: s2.hit, c0: s2.c0, seed: s2.hit, dish }, W);
    for (const s2 of strikes) {
      const a = ageOf(W, s2.m0, s2.hit - s2.m0);
      if (a >= 0) markLine(ctx, s2.x * w, G(s2.x * w), a / (s2.hit - s2.m0), W.t, W.red, bu, h);
      ATTACKS.orbital_drill.draw(ctx, orbA(s2, null), 0, sceneP(W, 'back'));
    }
    drawPrime(ctx, sP);
    const dish = dishAtMega(Object.assign({}, sP));
    for (const s2 of strikes) ATTACKS.orbital_drill.draw(ctx, orbA(s2, dish), 0, sceneP(W, 'front', ['uplink']));
    drawTanks(W);
    for (const s2 of strikes) ATTACKS.orbital_drill.draw(ctx, orbA(s2, dish), 0, sceneP(W, 'front', ['beam']));
    const fs = Math.max(13, u * 0.5);
    fxFloater(ctx, 0.1 * w, G(0.1 * w) - u * 1.7, ageOf(W, 4.2, 1.2), '-40', '#ff8a6e', fs);
    fxFloater(ctx, 0.9 * w, G(0.9 * w) - u * 1.7, ageOf(W, 9.4, 1.2), '-40', '#ff8a6e', fs);
    ctx.restore();
    flashOf(W, strikes.map((s2) => [s2.hit, 0.14, s2.x * w, G(s2.x * w)]));
    titleBlock(W, 'CRATERMAW PRIME', narrow ? 'MEGA FORM - 15+' : 'MEGA FORM  -  15+ players');
    for (const s2 of strikes) callout(W, 'ORBITAL DRILL', ageOf(W, s2.m0, 1.9), 1.9, ['beam from orbit on the red line', 'beam on the red line'], 0.7);
  }
  // the Orbital Drill: a boring beam from orbit, spiral bands and falling drill rings (ellipses
  // on the ground plane, foreshortened like the rest of the 3D world)
  function orbitalBeam(W, x, a, seed) {
    const { ctx, G } = W, u = W.bu || W.u;               // sized to the mega form
    if (a < 0) return;
    const gy = G(x);
    const head = c01(a / 0.15), fade = a > 0.85 ? 1 - (a - 0.85) / 0.35 : 1, bw = u * 0.8 * (a < 0.15 ? 0.6 : 1) * fade;
    const yb = lerp(0, gy, head);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    let g = ctx.createLinearGradient(x - bw * 2, 0, x + bw * 2, 0);
    g.addColorStop(0, 'rgba(255,150,50,0)'); g.addColorStop(0.5, `rgba(255,150,50,${(0.38 * fade).toFixed(3)})`); g.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = g; ctx.fillRect(x - bw * 2, 0, bw * 4, yb);
    ctx.restore();
    g = ctx.createLinearGradient(x - bw * 0.6, 0, x + bw * 0.6, 0);
    g.addColorStop(0, `rgba(255,150,60,${(0.7 * fade).toFixed(3)})`); g.addColorStop(0.5, `rgba(255,214,150,${(0.95 * fade).toFixed(3)})`); g.addColorStop(1, `rgba(255,150,60,${(0.7 * fade).toFixed(3)})`);
    ctx.fillStyle = g; ctx.fillRect(x - bw * 0.6, 0, bw * 1.2, yb);
    ctx.save(); ctx.beginPath(); ctx.rect(x - bw, 0, bw * 2, yb); ctx.clip();
    ctx.fillStyle = `rgba(255,120,30,${(0.3 * fade).toFixed(3)})`;
    const off = W.red ? 0 : frac(W.t * 1.5) * u * 0.9;
    for (let y = -u + off; y < yb; y += u * 0.9) { poly(ctx, null, [x - bw, y, x + bw, y + u * 0.35, x + bw, y + u * 0.55, x - bw, y + u * 0.2]); ctx.fill(); }
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      const q = frac(a * 0.8 + i / 3), y = q * yb;
      ctx.save(); ctx.globalAlpha = 0.5 * fade * (1 - q * 0.5); ctx.strokeStyle = '#ffb347'; ctx.lineWidth = Math.max(1.5, u * 0.07);
      ngon(ctx, null, x, y, bw * 1.5, bw * 1.5 * SE * 1.6, 20, 0); ctx.stroke(); ctx.restore();
    }
    if (head >= 1) {
      const ai = a - 0.15;
      fxChips(ctx, G, x, gy - 2, ai, seed * 3, aq(W, 30), u * 4.6, 1.4, -Math.PI / 2, 2.2, u * 3, u * 0.16, [C.rock1, C.rock2, C.rock3, C.rock4]);
      fxSparks(ctx, x, gy - u * 0.2, frac(W.t * 3) * 0.5, Math.floor(W.t * 3), aq(W, 10), u * 4, 0.5, -Math.PI / 2, 2.6, u * 3, Math.max(1.4, u * 0.06), true);
      fxRing(ctx, x, gy, ai, 0.7, u * 0.4, u * 4.6, '#ffb347', Math.max(2.5, u * 0.12), SE * 1.6);
      if (!W.red) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, gy - u * 0.2, u * 2.2, [255, 140, 50], 0.4 * fade); ctx.restore(); }
    }
  }

  // ======================================================================================
  // VIEW sizes -- S / M / L next to a tank for scale (+ the MEGA height line). The shared roster
  // layout (WB_KIT.sizes: a flat measuring deck, the tank, S, M, L, height guides and the mega line),
  // drawn here with the REVISION 2 ladder (S 4.0, M 4.6, L 5.2, MEGA 8.0 tank heights) so the guide
  // lines and labels match the boss; WB_KIT's own copy still carries the old 2.6 ladder.
  // ======================================================================================
  const SIZE_COLS = [['S', 1, '1-4 players'], ['M', 1.15, '5-9 players'], ['L', 1.3, '10-14 players']];
  function viewSizes(ctx, w, h, t, o) {
    const KIT = window.WB_KIT;
    if (!(w > 10 && h > 10)) return;
    const red = !!o.reduced, lc = KIT ? KIT.color(1) : '#3ce88f', MEGA = KIT ? KIT.MEGA : MEGA_COL, F = KIT ? KIT.FONT : FONT;
    const labels = o.labels !== false && o.hud !== false;
    const box = KIT && KIT.measure ? KIT.measure('cratermaw', drawBoss, PORTRAIT) : { l: 4.6, r: 3.4, top: 5.1, bot: 0.1 };
    const compact = h < 250;
    ctx.save();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
    if (typeof o.backdrop === 'function') { ctx.save(); o.backdrop(ctx, w, h, t, { view: 'sizes', phase: 1, dark: 0, reduced: red, lights: null }); ctx.restore(); }
    else { const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0a0e1f'); g.addColorStop(1, '#161c36'); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); }
    // the flat measuring deck
    const deckY = Math.round(h * (compact ? 0.8 : 0.78));
    ctx.fillStyle = 'rgba(6,8,16,0.88)'; ctx.fillRect(0, deckY, w, h - deckY);
    ctx.fillStyle = lc; ctx.globalAlpha = 0.75; ctx.fillRect(0, deckY, w, 2); ctx.globalAlpha = 1;
    // fit: tank + S + M + L across the frame, L's top under the tag, the mega line in view
    const topM = labels ? (compact ? h * 0.2 : h * 0.19) : h * 0.06;
    const span = box.l + box.r, tankW = 2.15;
    const uW = (w * 0.94) / (tankW + span * (1 + 1.15 + 1.3) + 0.55 * 4);
    const uH = (deckY - topM) / (Math.max(box.top, LADDER.S) * 1.3);
    const uMega = labels ? (deckY - topM * 0.62) / LADDER.mega : Infinity;
    const u = Math.max(4, Math.min(uW, uH, uMega, h * 0.16));
    const r = u / ((window.WB_TANK_INFO && window.WB_TANK_INFO.heightPerR) || 1.59);
    const used = u * (tankW + span * 3.45 + 0.55 * 3);
    let x = (w - used) / 2;
    // ruler ticks along the deck edge, one per tank height
    ctx.fillStyle = 'rgba(234,240,255,0.22)';
    for (let tx = x % u; tx < w; tx += u) ctx.fillRect(Math.round(tx), deckY + 2, 1, 5);
    const tankX = x + tankW * u * 0.5;
    x += tankW * u + 0.55 * u;
    const cols = SIZE_COLS.map((sz) => { const m = sz[1], cx = x + box.r * m * u; x += span * m * u + 0.55 * u; return { s: sz, m, cx }; });
    // height guides (behind the figures)
    const fsN = clamp(Math.round(h * 0.034), 12, 15);
    ctx.save(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(159,216,255,0.7)';
    ctx.beginPath(); ctx.moveTo(tankX - u * 1.0, deckY - u + 0.5); ctx.lineTo(tankX + u * 1.0, deckY - u + 0.5); ctx.stroke();
    ctx.strokeStyle = lc; ctx.globalAlpha = 0.75;
    for (const c of cols) {
      const yy = Math.round(deckY - LADDER.S * c.m * u) + 0.5, x0 = c.cx - box.r * c.m * u - u * 0.15, x1 = c.cx + box.l * c.m * u + u * 0.15;
      ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
    }
    // the mega line: twice size S
    const megaY = Math.round(deckY - LADDER.mega * u) + 0.5, megaOn = megaY > topM * 0.55;
    if (megaOn) { ctx.strokeStyle = MEGA; ctx.globalAlpha = 0.7; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(w * 0.02, megaY); ctx.lineTo(w * 0.98, megaY); ctx.stroke(); }
    ctx.restore();
    // the tank and the three sizes
    if (typeof window.WB_drawTank === 'function') {
      try { window.WB_drawTank(ctx, tankX, deckY, r, { face: 1, skin: 'olive', accent: '#54c8ff', aim: 32, tilt: 0, hp: 1 }); } catch (e) { /* tank.js missing */ }
    }
    cols.forEach((c, i) => {
      ctx.save();
      try { drawBoss(ctx, Object.assign({ t: t + i * 0.7, x: c.cx, groundY: deckY, u, face: -1, size: c.s[0], phase: 1, act: 'idle', hp: 1, reduced: red }, PORTRAIT)); } catch (e) { /* skip */ }
      ctx.restore();
    });
    if (labels) {
      const mul = (m) => (LADDER.S * m).toFixed(1) + 'x';
      ctx.save(); ctx.textBaseline = 'bottom'; ctx.textAlign = 'right';
      ctx.font = '700 ' + fsN + 'px ' + F;
      const tagTxt = (txt, x0, y0, c) => {
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(6,8,16,0.72)'; ctx.fillRect(x0 - tw - 6, y0 - fsN - 3, tw + 8, fsN + 4);
        ctx.fillStyle = c; ctx.fillText(txt, x0, y0);
      };
      for (const c of cols) tagTxt(mul(c.m), c.cx + box.l * c.m * u + u * 0.15, Math.round(deckY - LADDER.S * c.m * u) - 2, lc);
      if (megaOn) tagTxt('MEGA FORM 15+  ' + LADDER.mega.toFixed(1) + 'x', w * 0.98, megaY - 2, MEGA);
      ctx.restore();
      // names under the deck
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const fsB = compact ? 13 : clamp(Math.round(h * 0.058), 14, 26), fsS = compact ? 12 : clamp(Math.round(h * 0.032), 12, 15);
      const y0 = deckY + (compact ? 4 : Math.max(6, h * 0.02));
      const put = (x0, big, small, c) => {
        if (compact) { ctx.font = '700 ' + fsB + 'px ' + F; ctx.fillStyle = c; ctx.fillText(big + (small ? '  ' + small : ''), x0, y0); return; }
        ctx.font = '700 ' + fsB + 'px ' + F; ctx.fillStyle = c; ctx.fillText(big, x0, y0);
        ctx.font = '600 ' + fsS + 'px ' + F; ctx.fillStyle = '#c9d2ee'; ctx.fillText(small, x0, y0 + fsB * 1.05);
      };
      put(tankX, 'TANK', compact ? '' : '1 tank height', '#9fd8ff');
      cols.forEach((c) => put(c.cx, c.s[0], compact ? c.s[2].replace(' players', '') : c.s[2] + '  ' + mul(c.m), lc));
      ctx.restore();
      if (KIT) KIT.tag(ctx, w, h, { a: 'SIZE', b: 'GROWS WITH THE CROWD', sub: megaOn ? 'Health scales separately. 15+ players: the mega form, about 2x size S.' : 'Health scales separately. 15+ players: the mega form, about 2x S (' + LADDER.mega.toFixed(1) + ' tank heights).', level: 1 });
    }
    ctx.restore();
  }

  // ======================================================================================
  // VIEW turn -- for the owner to judge the 3D turn: Cratermaw turns slowly from facing left
  // to facing right and back, through the full front view. Watch the near and far tracks,
  // arms and jet pods swap draw order, the drill-maw open from an ellipse to a full circle,
  // the wheels squeeze to slivers, the light slide off the flank onto the front, the tracks
  // counter-rotate (skid steer) and the contact shadow turn and stretch on the ground.
  // ======================================================================================
  function turnYaw(tau, red) {
    const L = Math.PI - TH0, R = TH0;
    // 0-1.2 hold left, 1.2-4.8 turn to the right, 4.8-6.2 hold, 6.2-9.8 turn back, 9.8-12 hold
    if (tau < 1.2) return L;
    if (tau < 4.8) return lerp(L, R, eInOut((tau - 1.2) / 3.6));
    if (tau < 6.2) return R;
    if (tau < 9.8) return lerp(R, L, eInOut((tau - 6.2) / 3.6));
    void red;
    return L;
  }
  function viewTurn(W) {
    const { ctx, w, h, tau, G } = W;
    const px = 0.5 * w, gy = G(px);
    // no tanks here: frame the size-S boss as approved (body height Hs), u follows from the ladder
    const Hs = Math.min(h * 0.429, w * 0.182, (gy - h * 0.2) / 1.269), u = Hs / LADDER.S, uo = Hs / 2.6; W.u = u;
    const yaw = turnYaw(tau, W.red);
    const turning = (tau > 1.2 && tau < 4.8) || (tau > 6.2 && tau < 9.8);
    const s = { t: W.t, x: px, groundY: gy, u, size: 'S', yaw, act: 'idle', hp: 1, phase: 1, reduced: W.red, roll: 0 };
    // skid-steer dust at the track ends while it turns
    if (turning) {
      const H = heightPx(s), V = viewOf(s, H), F = frm(V, pose(), [0, 0, 0]);
      for (const [x, z] of [[-70, 1], [58, -1], [-70, -1], [58, 1]]) {
        for (let j = 0; j < 2; j++) {
          const q = frac(W.t * (W.red ? 0.6 : 1.4) + j / 2 + x * 0.01 + z * 0.3);
          const sx = PX(F, x, 0, z * 34), sy = PY(F, x, 0, z * 34);
          puff(ctx, sx + (x > 0 ? 1 : -1) * q * uo * 0.5, sy - q * uo * 0.35, uo * (0.12 + 0.3 * q), j + x, [150, 146, 136], 0.42 * (1 - q));
        }
      }
    }
    drawBoss(ctx, s);
    if (!W.labels) return;
    if (window.WB_KIT) {
      const r = window.WB_KIT.tag(ctx, w, h, { a: '3D TURN', b: 'A REAL ROTATION', sub: 'left to right and back, through the front view', level: 1 });
      W.tagRect = r; W.reserveL = r.x1; W.reserveB = r.y1;
    } else titleBlock(W, 'TURN', 'a real 3D rotation, through the front view');
    headingDial(W, yaw);
  }
  // a small top-down dial: the boss's heading arrow and where the camera stands
  function headingDial(W, yaw) {
    const { ctx, w, h } = W;
    const R = clamp(h * 0.075, 16, 34), cx = w - R - Math.max(10, h * 0.03), cy = h - R - Math.max(10, h * 0.03) - (W.labels ? 14 : 0);
    ctx.save();
    ctx.fillStyle = 'rgba(8,9,22,0.72)'; ctx.beginPath(); ctx.arc(cx, cy, R + 6, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(234,240,255,0.25)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R, 0, TAU); ctx.stroke();
    // camera marker at the bottom (the viewer)
    poly(ctx, '#9fd8ff', [cx - R * 0.22, cy + R + 4, cx + R * 0.22, cy + R + 4, cx, cy + R - 4]);
    // heading: x = cos(yaw) to the right, toward the viewer = down on the dial
    const hx = Math.cos(yaw), hz = Math.sin(yaw), nx = -hz, nz = hx;
    const P = (a, b) => [cx + hx * R * a + nx * R * b, cy + hz * R * a + nz * R * b];
    poly(ctx, '#ff8a1f', [...P(0.86, 0), ...P(0.3, 0.36), ...P(0.3, 0.12), ...P(-0.62, 0.12), ...P(-0.62, -0.12), ...P(0.3, -0.12), ...P(0.3, -0.36)]);
    ctx.font = `700 12px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#c9d2ee';
    ctx.fillText('HEADING', cx, cy + R + 8);
    ctx.restore();
  }

  // ======================================================================================
  // VIEW damage -- the four damage stages side by side (REVISION 1): each stage keeps the
  // last one's damage and adds its own, on Cratermaw's own parts.
  // ======================================================================================
  const DMG_STAGES = [
    { hp: 1.0, ph: 1, a: '100%', b: 'CLEAN', c: 'light scuffs' },
    { hp: 0.6, ph: 2, a: '60%', b: 'DENTED', c: 'panel gone, sparking wire' },
    { hp: 0.25, ph: 3, a: '25%', b: 'WRECKED', c: 'torn hull, smoke, fire' },
    { hp: 0.08, ph: 3, a: '8%', b: 'CRITICAL', c: 'lights flicker, fires' },
  ];
  function viewDamage(W) {
    const { ctx, w, h, tau } = W;
    const grid = w < 560;
    const deckY = (row) => (grid ? (row === 0 ? h * 0.47 : h * 0.86) : h * 0.76);
    if (W.hasBackdrop) {
      for (let row = 0; row < (grid ? 2 : 1); row++) {
        const y = deckY(row);
        ctx.fillStyle = 'rgba(6,8,16,0.82)'; ctx.fillRect(0, y, w, grid ? h * 0.09 : h - y);
        ctx.fillStyle = 'rgba(60,232,143,0.6)'; ctx.fillRect(0, y, w, 2);
      }
    }
    const cols = grid ? 2 : 4;
    const cw = w / cols;
    // no tanks here: frame each size-S boss as approved (body height Hs), u follows from the ladder
    const Hs = grid ? Math.min(cw / 2.538, h * 0.221) : Math.min(cw / 2.308, (deckY(0) - h * 0.2) / 1.308);
    const u = Hs / LADDER.S, uo = Hs / 2.6;
    DMG_STAGES.forEach((d, i) => {
      const col = i % cols, row = grid ? Math.floor(i / 2) : 0;
      const x = cw * (col + 0.5) - uo * 0.15, gy = deckY(row);
      drawBoss(ctx, { t: W.t + i * 0.37, x, groundY: gy, u, size: 'S', yaw: TH0 + (W.red ? 0 : 0.06 * Math.sin(TAU * tau / W.P + i)), act: 'idle', hp: d.hp, phase: d.ph, reduced: W.red });
      if (!W.labels) return;
      const fsA = clamp(Math.round(h * 0.05), 13, 22), fsB = clamp(Math.round(h * 0.034), 12, 15);
      const ty = gy + (grid ? Math.max(4, uo * 0.35) : Math.max(10, uo * 0.55));
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.font = `700 ${fsA}px ${FONT}`;
      const cA = ['#3ce88f', '#ffd23f', '#ff8a2e', '#ff4b4b'][i];
      ctx.fillStyle = cA; ctx.fillText(d.a + '  ' + d.b, cw * (col + 0.5), ty);
      if (!grid || h > 330) { ctx.font = `600 ${fsB}px ${FONT}`; ctx.fillStyle = '#c9d2ee'; ctx.fillText(d.c, cw * (col + 0.5), ty + fsA * 1.12); }
      ctx.restore();
    });
    if (!W.labels) return;
    if (window.WB_KIT) {
      const r = window.WB_KIT.tag(ctx, w, h, { a: 'DAMAGE', b: 'FOUR STAGES', sub: 'smoke stays thin and rises clear of the play area', level: 1 });
      W.tagRect = r; W.reserveL = r.x1; W.reserveB = r.y1;
    } else titleBlock(W, 'DAMAGE', 'four stages');
  }

  // ======================================================================================
  // THE MEGA FUSION -- CRATERMAW SUITS UP (about 6 s; a pure function of t, so every player
  // renders the same frame for the same moment)
  //
  // STORYBOARD (t in s; positions in the boss's body units, 100 = its height; D = depth toward
  // the viewer; the boss stands at the centre facing right-front, front turned toward us)
  //
  // 0.00-0.80  THE CALL
  //   - Killcam-style letterbox slides in (0.00-0.45), MEGA violet edge, 'MEGA FUSION' and
  //     'FIRING PAUSED' lettered in the bars. The arena drains of colour and darkens at the
  //     edges so the boss owns the frame. Tanks stop firing; their barrels swing up to track the
  //     sky (they react to every part that flies past from now on).
  //   - Cratermaw brakes and TURNS its front toward the camera (yaw 0.56 -> 0.94 rad, a real 3D
  //     rotation through the 3/4 view: the maw opens from an ellipse toward a circle), rears up
  //     (pitch -0.10), throws both arms high and the drill-maw spins up, visor flaring.
  //   - THE SIGNAL: two rings of light climb from its antenna beacon into the sky (0.25, 0.55):
  //     it is calling its parts. Camera dollies in (zoom 1.00 -> 1.30 by 0.9 s, creeping on to
  //     1.35) and orbits a little (-0.06 rad, then round to +0.16 by 4.4 s and +0.20 by 5.4 s).
  //     With o.arenaCam the arena's own camera does it, so every background plane parallaxes by
  //     its depth: the sky and Earth stay put, the far ridges barely move, the base slides.
  //     WHY: a clear wind-up so 50 players know the fight is paused and something big is coming.
  // EVERY PART (0.75-4.33): while it flies, its socket on the boss lights amber and a dashed
  //   targeting ring lying in the socket's own plane closes onto it (DOCKING LIGHTS), so the
  //   destination is obvious before the part arrives; the ring goes out at the lock.
  // 0.75-1.65  TRACK PODS (lock 1.45 near, 1.65 far)
  //   - NEAR POD comes from BEHIND THE CAMERA, lower left (D +460, drawn 1.7x size), rolling
  //     1.25 turns about its long axis so its wheels, its fender top and its underside all show;
  //     retro-jets brake it; it lines up beside the near flank (40 units out) and slides in
  //     sideways onto the tracks. Three clamp jaws swing shut, sparks, steam.
  //   - FAR POD launches from far behind the boss (D -1060, drawn at half size, top right), flies
  //     a low arc that passes BEHIND the hull (correct draw order), grows as it nears, yaws to
  //     line up and slides onto the far flank.
  //   - Body: it braces for each (a squat), and the clamp kick rocks it toward that side (bank).
  //     WHY: the stance doubles first, so everything after is built on a wider base.
  // 1.35-2.15  DOZER BLADE (lock 2.12)
  //   - Drops from high in front of the boss (D +520 -> 56), tumbling one full turn end over end
  //     about its long axis (curved moldboard, ribbed back, the plate's thickness all show), jets
  //     braking; levels out at the approach point 40 units ahead of its seat, then is driven back
  //     onto the push arms. The boss dips its nose to take it; the cutting edge bites the
  //     regolith: dust spray, clamp sparks.
  // 1.90-2.92  ARM GAUNTLETS (lock 2.72 near, 2.92 far)
  //   - The boss SPREADS ITS ARMS wide and forward, forearms level (the arm planes splay out
  //     0.42 rad and roll out) and curls its little buckets in like fists.
  //   - NEAR GAUNTLET: from in front, upper right (D +520), spinning about its own long axis
  //     (its open octagonal mouth shows end-on as it lines up), it slides UP the forearm from
  //     the wrist; four collar jaws close round the elbow; the giant ripper bucket takes the
  //     little bucket's place.
  //   - FAR GAUNTLET: from far behind, upper left (D -800), passes behind the cab, lines up
  //     with the far forearm and slides on. Each arm flexes as its gauntlet locks; steam jets.
  // 2.55-3.45  MAW CROWN (lock 3.45)
  //   - The boss OPENS ITS MOUTH: the brow plate hinges up and the drill drum telescopes 8 units,
  //     and it FLINGS BOTH GAUNTLETED ARMS UP AND WIDE (2.95-3.35), clearing the maw so every
  //     player sees the crown go on (the arms splay out in their own planes, a real 3D spread).
  //   - The crown (a second, bigger toothed ring) rises from far behind (D -900, high), arcs OVER
  //     the roof and comes down IN FRONT of the boss, tumbling on two axes (face-on, then edge-on
  //     as a thin slab showing its thickness and tooth tips, then face-on), aligns with the maw's
  //     axis 40 units out, slides back onto the drum SPINNING FAST and slows to index its teeth
  //     (spin-to-align); six jaws bite; the joint glows hot orange, sparks fly off tangentially.
  // 3.25-4.05  UPLINK MAST (lock 3.85)
  //   - Drops straight down from high above the boss's back on retro-jets, folded, turning half
  //     a turn about its own axis (the lattice faces turn past); its shadow falls on the roof and
  //     sharpens as it nears; it plugs into the hopper: the hopper's moon rocks are knocked out
  //     and tumble down the back. The boss ducks (squat) and its raised fists dip to take the
  //     weight. Then the mast telescopes up
  //     (3.85-4.20) and the dish petals unfold (4.00-4.35).
  // 3.75-4.40  HELMET (lock 4.33)
  //   - The armoured cab cage comes from in front, upper right (D +480, big), turned BACKWARDS
  //     (its hollow inside and back show), yawing 180 degrees to face forward as it comes down
  //     over the cab. At 4.40 its slit visor lights MEGA violet: the eyes open.
  // 4.40-5.40  POWER SURGE + GROWTH
  //   - Violet power runs from the core out along every seam in assembly order (pods, blade,
  //     gauntlets, crown, mast, helmet); one warm flash at 4.45 (never white; off in reduced).
  //   - It GROWS from size L (5.2 tank heights) to the MEGA size (8.0) with a small overshoot;
  //     glowing cracks run out across the ground, a shockwave ring expands ON THE GROUND PLANE (an
  //     ellipse that matches the 3D floor) and the tanks rock back from it.
  //   - It punches both fists to the sky (MEGA_ROAR). Camera dollies back out (1.35 -> 1.00 by
  //     4.85) and keeps orbiting while the background planes slide at their own depths
  //     (parallax), so the bigger boss fills the frame without leaving it.
  //   - Reduced motion: no flash, no shake; the L-size boss SWITCHES INSTANTLY to the mega size at
  //     4.40, the growth beat (owner, 2026-10-16: no cross-fade showing both sizes).
  // 5.40-6.00  REVEAL
  //   - Mega pose: its raised guard (MEGA_ARMS: fists high and wide, so the crown and maw, the
  //     weak spot, the blade and the dish all read), crown grinding; the name card rises
  //     (MEGA badge, CRATERMAW PRIME, its new weapons); the letterbox retracts 5.60-6.00.
  // ======================================================================================
  const FUS = {
    // part: t0 launch, tA reach the approach point (aligned), tL locked; from / via (body
    // coords); app: offset of the approach point from the seat; tum: tumble angles (radians,
    // unwound by tA); size: for shadows and trails
    podP: { t0: 0.75, tA: 1.30, tL: 1.45, from: [-160, 40, 900], via: [-120, -130, 360], app: [0, 0, 44], tum: [TAU * 1.25, 0.6, 0.3], size: 60 },
    podM: { t0: 0.85, tA: 1.50, tL: 1.65, from: [-520, -300, -1100], via: [-260, -180, -420], app: [0, 0, -44], tum: [0.8, -Math.PI, 0.5], size: 60 },
    blade: { t0: 1.35, tA: 1.95, tL: 2.12, from: [430, -560, 320], via: [230, -280, 170], app: [40, -12, 0], tum: [0.2, 0.4, TAU], size: 55 },
    gauntP: { t0: 1.95, tA: 2.55, tL: 2.72, from: [320, -420, 560], via: [220, -230, 260], tum: [TAU * 2, 0.8, 0.5], size: 40 },
    gauntM: { t0: 2.10, tA: 2.72, tL: 2.92, from: [-460, -460, -820], via: [-160, -280, -300], tum: [-TAU * 1.5, -0.7, 0.4], size: 40 },
    crown: { t0: 2.55, tA: 3.25, tL: 3.45, from: [-320, -640, -900], via: [120, -420, 120], app: [40, 0, 0], tum: [TAU * 1.5, TAU * 0.75, 0], size: 45 },
    mast: { t0: 3.25, tA: 3.70, tL: 3.85, from: [-44, -760, -40], via: [-44, -460, -30], app: [0, -58, 0], tum: [0, Math.PI, 0], size: 30 },
    helm: { t0: 3.75, tA: 4.15, tL: 4.33, from: [280, -420, 480], via: [130, -280, 210], app: [0, -52, 0], tum: [0.3, Math.PI, 0.2], size: 40 },
  };
  const FUS_ORDER = ['podP', 'podM', 'blade', 'gauntP', 'gauntM', 'crown', 'mast', 'helm'];
  // sized so the finished mega clears the letterbox at zoom 1: its raised fists and the dish top reach
  // ~1.83 mega heights (14.6 tank heights at the 8.0 ladder) while it rears up in the surge. The camera
  // eases out to this framing for the reveal; the boss keeps the approved on-screen size of the fusion.
  const FUS_U = (w, h, G) => Math.min(h * 0.0481, w * 0.0221, (G(w * 0.5) - h * 0.13) / (1.827 * LADDER.mega));
  // a boss-relative unit for the fusion's camera, rings and shots (the fusion's original tank height),
  // so the cinematic keeps its approved framing while the tanks take the new, smaller scale
  const FUS_BU = (u) => u * LADDER.mega / 5.2;
  const quadB = (a, b, c, k) => [0, 1, 2].map((i) => (1 - k) * (1 - k) * a[i] + 2 * (1 - k) * k * b[i] + k * k * c[i]);
  const lockBump = (t, tL, d) => { const a = t - tL; return a < 0 || a > d ? 0 : Math.sin(Math.PI * a / d); };

  // the boss's own performance (pure functions of t)
  function fusBoss(T, red) {
    const call = ease(T / 0.8);
    let yaw = lerp(TH0, 0.94, call);
    yaw = lerp(yaw, 0.82, ease((T - 4.4) / 1.0));
    let pitch = -0.1 * bump(T, 0.15, 1.3) + 0.08 * bump(T, 1.85, 2.45) - 0.12 * bump(T, 4.35, 5.6) - 0.05 * ease((T - 5.2) / 0.6);
    let squash = 0, bank = 0;
    for (const k of FUS_ORDER) squash += 0.28 * lockBump(T, FUS[k].tL, 0.28);
    squash += 0.35 * lockBump(T, 3.85, 0.4);
    squash = Math.min(0.6, squash);
    // the pod clamps kick it toward that side, a damped rock
    for (const [k, sg] of [['podP', 1], ['podM', -1]]) {
      const a = T - FUS[k].tL;
      if (a > 0 && a < 1.4) bank += sg * 0.07 * Math.exp(-a * 3.2) * Math.sin(a * 13);
    }
    // arms: call high, then spread wide for the gauntlets (fists curled), braced, power pose
    let arms = mixPose(POSE.rest, POSE.raise, ease(T / 0.6));
    arms = mixPose(arms, [74, -112, -0.6], ease((T - 0.8) / 0.6));
    arms = mixPose(arms, [92, -96, -1.6], ease((T - 1.85) / 0.35));
    // gauntlets on: it flings both arms up and wide, opening itself for the crown (the maw is clear)
    arms = mixPose(arms, [60, -132, -0.6], ease((T - 2.95) / 0.4));
    arms = mixPose(arms, MEGA_ROAR, ease((T - 4.4) / 0.5));        // the surge: fists to the sky
    arms = mixPose(arms, MEGA_ARMS, ease((T - 5.3) / 0.5));        // the reveal: its raised guard
    for (const k of ['gauntP', 'gauntM']) { const b = lockBump(T, FUS[k].tL, 0.35); arms = [arms[0] - 6 * b, arms[1], arms[2] + 0.5 * b]; }
    { const b = lockBump(T, 3.85, 0.45); arms = [arms[0] + 10 * b, arms[1] + 16 * b, arms[2] + 0.3 * b]; }   // the mast lands: fists dip
    let spread = lerp(0, 0.18, ease(T / 0.8));
    spread = lerp(spread, 0.9, ease((T - 1.85) / 0.35));
    spread = lerp(spread, 0.95, ease((T - 2.95) / 0.4));
    spread = lerp(spread, 1.0, ease((T - 4.4) / 0.5));
    spread = lerp(spread, MEGA_SPREAD, ease((T - 5.3) / 0.5));
    const browLift = Math.max(ease((T - 2.6) / 0.3) * (1 - 0.38 * ease((T - 3.5) / 0.35)), 0);
    const mawExt = 8 * ease((T - 2.7) / 0.3);
    const spinK = 1 + 2.5 * bump(T, 0.1, 1.2) + 3 * bump(T, 3.2, 3.8) + 2 * bump(T, 4.4, 5.6);
    return { yaw, pitch: pitch * (red ? 0.5 : 1), squash: squash * (red ? 0.5 : 1), bank: bank * (red ? 0.3 : 1), arms, spread, browLift, mawExt, spinK };
  }
  // where every part is at t: mode, pose, flight progress and its lock effects
  function fusParts(T, g, red) {
    const S = {};
    for (const name of FUS_ORDER) {
      const f = FUS[name];
      const A = { mode: 'off', P: null, clamp: 0, heat: 0, power: 0, thrust: 0, ext: 0, petals: 0, eyes: 0, lamps: 0, k: 0, spin: 0 };
      S[name] = A;
      if (T < f.t0) continue;
      // the part's seat centre and approach vector (gauntlets ride the moving forearm)
      let c, app;
      if (name === 'gauntP' || name === 'gauntM') {
        const G = g.arms[name === 'gauntP' ? 1 : -1];
        const sc = ap3(G.PS.R, 0, 0, G.fl * 0.5), dir = ap3(G.PS.R, 0, 0, 1);
        c = [sc[0] + G.PS.T[0], sc[1] + G.PS.T[1], sc[2] + G.PS.T[2]];
        app = [dir[0] * 52, dir[1] * 52, dir[2] * 52];
      } else if (name === 'crown') {
        c = [MAW.x + MAW.hl + g.ext + 1, MAW.y, 0]; app = f.app;
      } else { c = CENTRE[name]; app = f.app; }
      const appPt = [c[0] + app[0], c[1] + app[1], c[2] + app[2]];
      let pos, R = I3;
      if (T < f.tA) {
        const fr = (T - f.t0) / (f.tA - f.t0);
        const k = 1 - Math.pow(1 - fr, 2.1);
        const via = red ? [(f.from[0] + appPt[0]) / 2, (f.from[1] + appPt[1]) / 2 - 60, (f.from[2] + appPt[2]) / 2] : f.via;
        pos = quadB(f.from, via, appPt, k);
        const un = 1 - ease(fr * 1.08);
        const tk = red ? 0 : 1;                          // reduced motion: parts glide in already aligned
        R = eul3(f.tum[0] * un * tk, f.tum[1] * un * tk, f.tum[2] * un * tk);
        A.mode = 'free'; A.k = fr;
        A.thrust = fr < 0.3 ? 0.9 : 0.55 + 0.4 * c01((fr - 0.55) / 0.45);
        A.retro = fr >= 0.3;
      } else if (T < f.tL) {
        const fr = (T - f.tA) / (f.tL - f.tA);
        pos = [lerp(appPt[0], c[0], fr * fr), lerp(appPt[1], c[1], fr * fr), lerp(appPt[2], c[2], fr * fr)];
        A.mode = fr > 0.35 ? 'slot' : 'free'; A.k = 1;
        A.thrust = 0.75 * (1 - fr * 0.6); A.retro = false; A.push = true;
      } else {
        pos = c; A.mode = 'slot'; A.k = 1;
      }
      A.P = (T < f.tL) ? flyPose(pose(), c, pos, R) : null;
      A.pos = pos; A.c = c; A.f = f;
      A.prevPos = T < f.tL ? partCentreAt(name, T - 0.03, g) : pos;
      const la = T - f.tL;
      A.clamp = c01(la / 0.16);
      A.heat = la >= 0 ? Math.exp(-la * 2.4) : 0;
      // the surge: violet power runs out along the seams in assembly order
      const ps = 4.4 + FUS_ORDER.indexOf(name) * 0.07;
      A.power = c01((T - ps) / 0.25) * (1 + 0.6 * Math.exp(-Math.max(0, T - ps - 0.25) * 3));
      A.lockAge = la;
    }
    // part-specific: crown spin-to-align, mast telescope + petals, helmet eyes + lamps
    const cr = S.crown, fc = FUS.crown;
    if (T >= fc.tA) {
      const fast = 13;
      if (T < fc.tL) cr.spin = fast * (T - fc.tA);
      else { const a = T - fc.tL; cr.spin = fast * (fc.tL - fc.tA) + (fast / 5) * (1 - Math.exp(-5 * a)) - 1.3 * a; }
    } else cr.spin = 0;
    S.mast.ext = ease((T - 3.85) / 0.35); S.mast.petals = ease((T - 4.0) / 0.35);
    S.mast.aim = 0; S.mast.charge = 0.35 * bump(T, 4.3, 5.6);
    S.helm.eyes = ease((T - 4.38) / 0.12); S.helm.lamps = ease((T - 4.42) / 0.2);
    return S;
  }

  // draws one fusion frame. Returns nothing.
  function fusion(ctx, w, h, t, o) {
    if (!ctx || !(w > 0) || !(h > 0)) return;
    o = o || {};
    const T = clamp(isFinite(t) ? +t : 0, 0, 6);
    const red = o.reduced == null ? prefersReduced() : !!o.reduced;
    const G = groundFn(w, h, o);
    const labels = o.labels !== false;
    // (P9) game mode: the scene's lead-in and after-state (o._post) never apply, and nothing is lettered;
    // an error thrown by the game's drawPlay is held until this frame's state is restored, then re-thrown
    const game = o.game === true;
    const oo = Object.assign({}, o, { reduced: red });
    if (game) oo.playErr = null;
    ctx.save();
    try { fusionFrame(ctx, w, h, T, oo, red, G, game ? false : labels, game ? null : o._post || null); }
    finally { ctx.restore(); }
    if (game && oo.playErr) throw oo.playErr;
  }
  // (P9) the approved bars' height factor at fusion time T (0..1); the letterbox is round(clamp(0.105 h,
  // 20, 70) x this) px tall and drawn while it is above 0.004
  const fusBars = (T) => ease(T / 0.45) * (1 - ease((T - 5.6) / 0.4));
  function fusionLetterbox(t) {
    const k = fusBars(clamp(isFinite(t) ? +t : 0, 0, 6));
    return k > 0.004 ? k * 1.05 : 0;
  }
  function fusionFrame(ctx, w, h, T, o, red, G, labels, post) {
    const u = FUS_U(w, h, G), bu = FUS_BU(u);
    const px = w * 0.5, gy0 = G(px);
    const W = { ctx, w, h, t: T, tau: T, P: 6, red, labels, G, u, bu, hasBackdrop: typeof o.backdrop === 'function', tanks: [], geoms: [], hp: () => 1 };
    // (Plan C task C10, edit d) the fusion's sparks, steam, dust puffs and spilled rocks thin with o.cine
    // (o.quality) as the finale's do: every count is nq(n, W.q), so at the default (cine 1) nothing changes
    W.q = qOf(o);
    const game = !post && o.game === true;
    const bars = post ? 0 : fusBars(T);
    // ---- camera: dolly + orbit (the boss turns with the orbit; the far layer slides with parallax)
    // dolly in close for the assembly, creep in, then pull back to the full frame as it grows
    let zoom = 1 + 0.3 * ease(T / 0.9) + 0.05 * ease((T - 0.9) / 3.4);
    zoom = lerp(zoom, 1.0, ease((T - 4.3) / 0.55));
    let orbit = -0.06 * ease(T / 0.8) + 0.12 * ease((T - 0.8) / 3.6) + 0.04 * ease((T - 4.4) / 1.0);
    if (post) { zoom = 1; orbit = post.orbit; }
    if (red) { zoom = 1; orbit = 0; }   // reduced motion: the camera holds the fight framing (as the other four bosses do)
    const fx = px, fy = gy0 - bu * 2.0;
    // the camera shake keeps the approved cinematic's size in px (the boss's unit, not the smaller tanks')
    let shx = 0, shy = 0;
    if (!red && !post) {
      const ev = FUS_ORDER.map((k) => [FUS[k].tL, 0.9]).concat([[3.85, 1.2], [4.45, 3.2], [5.0, 1.2]]);
      for (const [te, amp] of ev) { const a = T - te; if (a < 0 || a > 0.7) continue; const d = Math.exp(-a * 7) * amp * bu * 0.06; shx += Math.sin(a * 63) * d; shy += Math.cos(a * 51) * d * 0.8; }
      const cap = bu * 0.2; shx = clamp(shx, -cap, cap); shy = clamp(shy, -cap, cap);
    }
    // With o.arenaCam (the page forwards info.cam to the arena's draw as o.cam, the convention the
    // other bosses share), the ARENA's own camera does the dolly and the orbit's track: every
    // background plane parallaxes by its own depth (the sky and Earth stay put, the far ridges barely
    // move, the base and the near ridges slide), and the play plane -- terrain, tanks, the boss and
    // its parts -- takes WB_ARENA_CAM's k = 1 transform. Without it, the arena picture is split at
    // the near ground line into a far layer (slid by the orbit) and a near layer (dollied).
    const AC = window.WB_ARENA_CAM;
    // (P9) game mode always takes the arena's own camera: drawPlay's cam is that camera
    const useAC = !!((o.arenaCam || game) && W.hasBackdrop && AC && typeof AC.xf === 'function' && typeof AC.clamp === 'function');
    let nearT, cam = null;
    if (useAC) {
      cam = AC.clamp({ x: 0.5 + orbit * 0.12, y: (fy + (h / 2 - fy) / zoom) / h, z: zoom });
      const Tc = AC.xf(cam, w, h, 1);
      nearT = (c) => { c.translate(shx, shy); c.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]); };
    } else nearT = (c) => { c.translate(fx + shx, fy + shy); c.scale(zoom, zoom); c.translate(-fx, -fy); };
    const sxF = orbit * w * 0.32, zf = Math.max(1 + (zoom - 1) * 0.35, 1 + (2 * Math.abs(sxF) + 4) / w);
    const farT = (c) => { c.translate(fx + sxF + shx * 0.4, fy + shy * 0.4); c.scale(zf, zf); c.translate(-fx, -fy); };
    // ---- backdrop: painted ONCE per frame at a fixed scale (the arena's layer caches stay warm
    // while the camera zooms), then laid down twice: the far layer above the near ground line,
    // the near layer below it
    const back = W.hasBackdrop && !useAC ? backdropImage(ctx, w, h, T, o) : null;
    if (useAC) {
      ctx.fillStyle = '#05070f'; ctx.fillRect(0, 0, w, h);
      ctx.save(); ctx.translate(shx, shy);
      o.backdrop(ctx, w, h, T, { view: 'fusion', phase: 1, dark: 0, reduced: red, lights: null, cam });
      ctx.restore();
    } else if (back) {
      // the near terrain line in screen space (where the near layer's ground is)
      const surf = [];
      for (let x = -8; x <= w + 8; x += 6) { const ax = fx + (x - fx - shx) / zoom; surf.push(x, fy + shy + (G(ax) - fy) * zoom); }
      ctx.save();
      ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(w + 10, -10);
      for (let i = surf.length - 2; i >= 0; i -= 2) ctx.lineTo(surf[i], surf[i + 1] + 1);
      ctx.closePath(); ctx.clip();
      farT(ctx); ctx.drawImage(back, 0, 0, w, h);
      ctx.restore();
      ctx.save();
      ctx.beginPath(); ctx.moveTo(-10, h + 10); ctx.lineTo(w + 10, h + 10);
      for (let i = surf.length - 2; i >= 0; i -= 2) ctx.lineTo(surf[i], surf[i + 1] - 0.5);
      ctx.closePath(); ctx.clip();
      nearT(ctx); ctx.drawImage(back, 0, 0, w, h);
      ctx.restore();
    } else if (W.hasBackdrop) {
      ctx.save(); nearT(ctx); o.backdrop(ctx, w, h, T, { view: 'fusion', phase: 1, dark: 0, reduced: !!o.reduced, lights: null }); ctx.restore();
    } else {
      ctx.save(); nearT(ctx); neutralStage(ctx, w, h, G); ctx.restore();
    }
    // the killcam treatment: drain colour, vignette (the boss is drawn after, at full colour)
    if (bars > 0.01) {
      // dim and cool the arena (cheap, unlike a saturation blend) so the boss owns the frame
      ctx.fillStyle = `rgba(16,18,30,${(0.34 * bars).toFixed(3)})`; ctx.fillRect(0, 0, w, h);
      const vg = ctx.createRadialGradient(fx, fy, Math.min(w, h) * 0.2, fx, fy, Math.max(w, h) * 0.8);
      vg.addColorStop(0, 'rgba(4,6,14,0)'); vg.addColorStop(0.55, `rgba(4,6,14,${(0.26 * bars).toFixed(3)})`); vg.addColorStop(1, `rgba(2,3,9,${(0.6 * bars).toFixed(3)})`);
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    }
    // ---- the near layer: ground FX, tanks, the boss and its parts
    ctx.save(); nearT(ctx);
    const B = post ? post.boss : fusBoss(T, red);
    const hL = LADDER.L, hM = LADDER.mega;
    const done = post && !post.lead;
    // the growth beat (4.40): normal motion grows with a small overshoot; reduced motion switches to
    // the mega size instantly at the beat (never both sizes on screen at once)
    let grow = post ? (post.lead ? 0 : 1) : (red ? (T >= 4.4 ? 1 : 0) : eBackS((T - 4.4) / 1.0, 0.5));
    if (!post && T < 4.4) grow = 0;
    const s0 = {
      t: post ? post.idleT : T + 7.3, x: px, groundY: gy0, u, yaw: B.yaw, orbit, pitch: B.pitch, bank: B.bank, squash: B.squash, act: 'idle', hp: 1, phase: 1,
      reduced: red, arms: B.arms, spread: B.spread, browLift: B.browLift, mawExt: B.mawExt, spin: B.spinK, bob: false,
      noLamps: done ? true : !post && T > FUS.helm.tL - 0.08, hopperEmpty: done ? true : !post && T > FUS.mast.tL,
      visCol: done || (!post && T > 4.38) ? VISOR[4] : (T < 0.8 ? mixRgb(VISOR[1], [200, 255, 255], bump(T, 0.1, 0.9) * 0.6) : VISOR[1]),
      heat: 0.3 + 0.5 * bump(T, 0.2, 1.2) + 0.5 * bump(T, 4.4, 5.8),
    };
    // ground: glowing cracks and the shockwave ring of the surge
    if (!post) surgeGround(W, s0, T);
    // tanks (they stop firing; their barrels track the parts flying in)
    W.aimPts = post ? null : partTargets(s0, T, red, lerp(hL, hM, grow));
    // (P9) game mode: the game draws its terrain and tanks here instead, under this same play-plane
    // transform (the backdrop's base moved by the shake, then WB_ARENA_CAM.xf(cam, w, h, 1))
    if (game) {
      if (typeof o.drawPlay === 'function') {
        ctx.save();
        try { o.drawPlay(ctx, cam || { x: 0.5, y: 0.5, z: 1 }, { w, h, r: u / 1.59 }); } catch (e) { if (!o.playErr) o.playErr = e; }
        finally { ctx.restore(); }
      }
    } else fusTanks(W, T, post);
    // draw the boss (size L growing into the mega; in reduced motion one size or the other)
    const drawAt = (c, Hmul) => {
      const sp = Object.assign({}, s0, { scale: Hmul / hM });
      const H = megaH(sp);
      const V0 = viewOf(sp, H), st0 = stateOf(sp, H);
      const g = suitGeom(sp, V0, st0);
      const SS = post ? post.S : fusParts(T, g, red);
      drawBoss(c, sp, {
        H,
        suitFn: (V, st) => fusSuit(c, V, st, SS, g, T, red),
        extrasFn: (V, st) => fusFree(c, V, st, SS, g, T, red, W),
      });
      return { V0, SS, g };
    };
    const R = drawAt(ctx, lerp(hL, hM, grow));
    // the call: two signal rings climb from the antenna into the sky
    if (!post) signalRings(W, s0, T, lerp(hL, hM, grow));
    // the eyes open: the helmet's slit visor flares violet (a soft glow and a lens streak)
    if (!post && R.V0 && T > 4.3 && T < 5.2) eyesFlare(W, R.V0, T);
    // docking lights: each socket lights up and a targeting ring closes on it while its part flies in
    if (!post && R.V0) socketLights(W, R.V0, T, R.g);
    // lock effects: sparks, steam, a shock ring at each joint
    if (!post && R.V0) lockFx(W, R.V0, R.SS, T, R.g);
    // rocks knocked out of the hopper by the mast
    if (!post && R.V0) hopperSpill(W, R.V0, T);
    ctx.restore();
    // ---- overlays: flash, letterbox, name card
    if (!red && !post) {
      for (const [te, amp] of [[4.45, 0.26], [5.42, 0.12]]) {
        const a = T - te; if (a < 0 || a > 0.24) continue;
        const f = Math.min(0.3, amp * (1 - a / 0.24));
        const gr = ctx.createRadialGradient(fx, fy, 0, fx, fy, Math.max(w, h) * 0.6);
        gr.addColorStop(0, `rgba(230,200,255,${f.toFixed(3)})`); gr.addColorStop(0.45, `rgba(230,200,255,${(f * 0.3).toFixed(3)})`); gr.addColorStop(1, 'rgba(230,200,255,0)');
        ctx.fillStyle = gr; ctx.fillRect(0, 0, w, h);
      }
    }
    // (P9) game mode: no letterbox (the game draws its own bars by fusionLetterbox) and no name card
    if (game) return;
    if (labels) letterbox(W, bars, T);
    else if (bars > 0.01) letterbox(Object.assign({}, W, { labels: false }), bars, T);
    const card = post ? post.card : ease((T - 5.35) / 0.35);
    if (card > 0.01 && labels) nameCard(W, card, T);
  }
  let BACK = null;
  function backdropImage(ctx, w, h, T, o) {
    let g = null;
    const m = ctx.getTransform(), base = Math.sqrt(m.a * m.a + m.b * m.b) || 1;
    const sc = Math.min(2, base) * 1.25;                 // a little over-resolved for the dolly-in
    try {
      if (!BACK) BACK = document.createElement('canvas');
      const cw = Math.max(1, Math.round(w * sc)), ch = Math.max(1, Math.round(h * sc));
      if (BACK.width !== cw || BACK.height !== ch) { BACK.width = cw; BACK.height = ch; }
      g = BACK.getContext('2d');
    } catch (e) { return null; }
    if (!g) return null;
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    g.clearRect(0, 0, BACK.width, BACK.height);
    g.setTransform(sc, 0, 0, sc, 0, 0);
    g.save(); o.backdrop(g, w, h, T, { view: 'fusion', phase: 1, dark: 0, reduced: !!o.reduced, lights: null }); g.restore();
    return BACK;
  }
  const mixRgb = (a, b, k) => [0, 1, 2].map((i) => Math.round(lerp(a[i], b[i], k)));

  // the suit hook for the rig during the fusion (seated or nearly seated parts in their slots,
  // plus the shadows that flying parts throw on the roof)
  function fusSuit(ctx, V, st, S, g, T, red) {
    const base = makeSuit(ctx, V, st, S, g);
    const prev = base.slot;
    base.noJets = S.podP.mode === 'slot' && S.podM.mode === 'slot' && S.podP.clamp > 0.5 && S.podM.clamp > 0.5;
    base.slot = (name, list) => {
      if (name === 'after-hull') list.push({ name: 'roof-shadow', fn: () => roofShadows(ctx, V, S, 'hull') });
      if (name === 'after-cab') list.push({ name: 'cab-shadow', fn: () => roofShadows(ctx, V, S, 'cab') });
      // thrust direction for parts in their final slide (pushed home: exhaust away from the seat)
      for (const k of FUS_ORDER) if (S[k].mode === 'slot' && S[k].thrust > 0) S[k].thrustDir = thrustDirOf(V, S[k], T);
      prev(name, list);
    };
    void red;
    return base;
  }
  // free-flying parts as extra drawables sorted by their real depth, each with a motion trail
  // along its 3D path and its soft shadow on the ground
  function fusFree(ctx, V, st, S, g, T, red, W) {
    const out = [];
    for (const k of FUS_ORDER) {
      const A = S[k];
      if (A.mode !== 'free') continue;
      A.thrustDir = thrustDirOf(V, A, T);
      const F = frm(V, pose(), A.pos);
      const key = F.D;
      out.push({ key: key - 1e-3, name: k + '-shadow', fn: () => partShadow(ctx, V, A, k) });
      out.push({ key: key - 5e-4, name: k + '-trail', fn: () => partTrail(ctx, V, A, k, T, red, g) });
      out.push({ key, name: k, fn: () => drawSuitPart(ctx, V, st, k, A, g) });
    }
    void W;
    return out;
  }
  function partCentreAt(name, tt, g) {
    const f = FUS[name];
    let c, app;
    if (name === 'gauntP' || name === 'gauntM') {
      const G = g.arms[name === 'gauntP' ? 1 : -1];
      const sc = ap3(G.PS.R, 0, 0, G.fl * 0.5), dir = ap3(G.PS.R, 0, 0, 1);
      c = [sc[0] + G.PS.T[0], sc[1] + G.PS.T[1], sc[2] + G.PS.T[2]]; app = [dir[0] * 52, dir[1] * 52, dir[2] * 52];
    } else if (name === 'crown') { c = [MAW.x + MAW.hl + g.ext + 1, MAW.y, 0]; app = f.app; }
    else { c = CENTRE[name]; app = f.app; }
    const appPt = [c[0] + app[0], c[1] + app[1], c[2] + app[2]];
    if (tt <= f.t0) return f.from;
    if (tt < f.tA) { const fr = (tt - f.t0) / (f.tA - f.t0); return quadB(f.from, f.via, appPt, 1 - Math.pow(1 - fr, 2.1)); }
    if (tt < f.tL) { const fr = (tt - f.tA) / (f.tL - f.tA); return [lerp(appPt[0], c[0], fr * fr), lerp(appPt[1], c[1], fr * fr), lerp(appPt[2], c[2], fr * fr)]; }
    return c;
  }
  function thrustDirOf(V, A, T) {
    const F = frm(V, pose(), A.pos);
    const x1 = PX(F, A.pos[0], A.pos[1], A.pos[2]), y1 = PY(F, A.pos[0], A.pos[1], A.pos[2]);
    const p0 = A.prevPos || A.pos;
    const x0 = PX(F, p0[0], p0[1], p0[2]), y0 = PY(F, p0[0], p0[1], p0[2]);
    let dx = x1 - x0, dy = y1 - y0; const l = Math.hypot(dx, dy);
    if (l < 0.01) return [0, 1];
    dx /= l; dy /= l;
    void T;
    // boosting early: exhaust trails behind; braking late: retro-jets fire forward
    return A.retro ? [dx, dy] : [-dx, -dy];
  }
  function partTrail(ctx, V, A, name, T, red, g) {
    const pts = [];
    for (let j = 0; j <= 9; j++) {
      const tt = Math.max(A.f.t0, T - j * 0.04);
      const p = partCentreAt(name, tt, g);
      const F = frm(V, pose(), p);
      pts.push([PX(F, p[0], p[1], p[2]), PY(F, p[0], p[1], p[2]), F.kp]);
    }
    const sz = A.f.size;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
    for (let j = 0; j < pts.length - 1; j++) {
      const a = (1 - j / pts.length), wd = sz * 0.28 * pts[j][2] * a;
      if (Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1]) < 0.5) continue;
      ctx.strokeStyle = `rgba(255,190,120,${(0.22 * a * (red ? 0.6 : 1)).toFixed(3)})`; ctx.lineWidth = Math.max(1, wd);
      ctx.beginPath(); ctx.moveTo(pts[j][0], pts[j][1]); ctx.lineTo(pts[j + 1][0], pts[j + 1][1]); ctx.stroke();
      ctx.strokeStyle = `rgba(255,236,200,${(0.3 * a).toFixed(3)})`; ctx.lineWidth = Math.max(0.8, wd * 0.25);
      ctx.stroke();
    }
    ctx.restore();
    // a few puffs of thruster smoke along the path (thin)
    for (let j = 3; j < pts.length; j += 2) puff(ctx, pts[j][0], pts[j][1], sz * 0.12 * pts[j][2] * (1 + j * 0.12), j + name.length, [150, 146, 150], 0.16 * (1 - j / pts.length));
  }
  function partShadow(ctx, V, A, name) {
    const p = A.pos, hgt = Math.max(0, -p[1]);
    if (Math.abs(p[2]) > 260 || Math.abs(p[0]) > 420) return;
    const Vg = mkView(V.cx, V.cy, V.k, V.yaw, 0, 0, 1, null);
    const F = frm(Vg, pose(), [p[0], 0, p[2]]);
    const r = A.f.size * (1 + hgt / 220), a = 0.34 / (1 + hgt / 90);
    softShadow(ctx, F, p[0] + hgt * 0.15, 0, p[2], r, r * 0.62, a);
    void name;
  }
  // a flying part directly above the boss darkens the roof under it (clipped to the roof)
  function roofShadows(ctx, V, S, which) {
    const roof = which === 'hull' ? { x0: -58, x1: 36, z: HULL_Z, y: -86 } : { x0: -22, x1: 8, z: CAB_Z, y: -101 };
    for (const k of FUS_ORDER) {
      const A = S[k];
      if (A.mode !== 'free' || !A.pos) continue;
      const p = A.pos, above = roof.y - p[1];
      if (above < 4 || above > 380 || p[0] < roof.x0 - 40 || p[0] > roof.x1 + 40 || Math.abs(p[2]) > roof.z + 40) continue;
      const F = frm(V, pose(), [p[0], roof.y, 0]);
      ctx.save();
      ctx.beginPath();
      for (const [x, z] of [[roof.x0, -roof.z], [roof.x1, -roof.z], [roof.x1, roof.z], [roof.x0, roof.z]]) ctx.lineTo(PX(F, x, roof.y, z), PY(F, x, roof.y, z));
      ctx.closePath(); ctx.clip();
      const r = A.f.size * (0.6 + above / 260), a = 0.45 / (1 + above / 70);
      softShadow(ctx, F, p[0] + above * 0.12, roof.y, clamp(p[2], -roof.z, roof.z), r, r * 0.7, a);
      ctx.restore();
    }
  }
  // sparks, steam and a little shock ring at each joint as its part locks
  const LOCK_PTS = {
    podP: [[-44, -36, 45], [-4, -36, 45], [34, -36, 45]], podM: [[-44, -36, -45], [-4, -36, -45], [34, -36, -45]],
    blade: [[50, -28, 36], [50, -28, -36], [72, 0, 0]], mast: [[-44, -96, 8], [-44, -96, -8]], helm: [[18, -86, 18], [18, -86, -18], [-26, -86, 0]],
  };
  function lockFx(W, V, S, T, g) {
    const { ctx, red, u } = W;
    for (const k of FUS_ORDER) {
      const A = S[k], a = T - FUS[k].tL;
      if (!(a >= 0 && a < 1.2)) continue;
      let pts = LOCK_PTS[k];
      if (k === 'crown') { const x = MAW.x + MAW.hl + (g ? g.ext : 8); pts = [[x, MAW.y - 27, 0], [x, MAW.y + 27, 0], [x, MAW.y, 27], [x, MAW.y, -27]]; }
      if ((k === 'gauntP' || k === 'gauntM') && g && g.arms) {
        const G = g.arms[k === 'gauntP' ? 1 : -1], e = ap3(G.PS.R, 0, 0, 9);
        pts = [[e[0] + G.PS.T[0], e[1] + G.PS.T[1], e[2] + G.PS.T[2]]];
      }
      if (!pts) continue;
      pts.forEach((p, i) => {
        const F = frm(V, pose(), p);
        const x = PX(F, p[0], p[1], p[2]), y = PY(F, p[0], p[1], p[2]), kp = F.kp;
        if (!red) sparkBurst(ctx, x, y, a, k.length * 7 + i, nq(12, W.q), 60 * kp, 0.5, k === 'crown' ? (i * Math.PI / 2) : -Math.PI / 2, k === 'crown' ? 1.2 : 2.6, 90 * kp, Math.max(1, 1.2 * kp));
        // steam: soft white puffs rising and spreading
        for (let j = 0, nj = nq(3, W.q); j < nj; j++) {
          const q = c01((a - j * 0.08) / 0.9);
          if (q <= 0 || q >= 1) continue;
          puff(ctx, x + (j - 1) * 4 * kp + q * 10 * kp * (i % 2 ? 1 : -1), y - q * 26 * kp, (3 + q * 9) * kp, j + i * 3, [232, 236, 240], 0.42 * (1 - q));
        }
        if (a < 0.35) fxRing(ctx, x, y, a, 0.35, 2 * kp, 16 * kp, A.heat > 0.5 ? '#ffd9a0' : '#e8dcff', Math.max(1.5, 1.4 * kp), 0.8);
      });
    }
    void u;
  }
  // DOCKING LIGHTS: while a part is in flight its socket on the boss lights amber and a dashed
  // targeting ring, lying IN THE PLANE OF THAT SOCKET (so it foreshortens with the body like the
  // rest of the 3D world), closes in on it -- every flying part has an obvious destination. Only
  // sockets facing the viewer are lit (the far flank's are hidden behind the hull). A soft 1.6 Hz
  // breathing, never a strobe; steady in reduced motion.
  const SOCKETS = {
    podP: { n: [0, 0, 1], pts: [[-44, -36, 45], [-4, -36, 45], [34, -36, 45]] },
    podM: { n: [0, 0, -1], pts: [[-44, -36, -45], [-4, -36, -45], [34, -36, -45]] },
    blade: { n: [1, 0, 0], pts: [[52, -27, 36], [52, -27, -36]] },
    mast: { n: [0, -1, 0], pts: [[-44, -96, 0]] },
    helm: { n: [0, -1, 0], pts: [[-4, -101.5, 0]], r: 1.6 },
  };
  function socketLights(W, V, T, g) {
    const { ctx, red } = W;
    ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round';
    for (const name of FUS_ORDER) {
      const f = FUS[name];
      if (T < f.t0 - 0.15 || T >= f.tL) continue;
      const k = c01((T - (f.t0 - 0.15)) / (f.tL - f.t0 + 0.15)), out = 1 - c01((T - f.tL + 0.08) / 0.08);
      const breathe = red ? 0.85 : 0.7 + 0.3 * Math.sin(TAU * 1.6 * T);
      const a = c01(k * 3) * out * breathe;
      if (a <= 0.01) continue;
      let list;
      if (name === 'crown') {
        const x = MAW.x + MAW.hl + (g ? g.ext : 0) + 0.5;
        list = [{ c: [x, MAW.y, 0], n: [1, 0, 0], r0: 50, r1: 31, big: true }];
      } else if (name === 'gauntP' || name === 'gauntM') {
        const G = g && g.arms ? g.arms[name === 'gauntP' ? 1 : -1] : null;
        if (!G) continue;
        const e = ap3(G.PS.R, 0, 0, 9), d = ap3(G.PS.R, 0, 0, 1);
        list = [{ c: [e[0] + G.PS.T[0], e[1] + G.PS.T[1], e[2] + G.PS.T[2]], n: d, r0: 20, r1: 10 }];
      } else {
        const S = SOCKETS[name];
        list = S.pts.map((p) => ({ c: p, n: S.n, r0: 22 * (S.r || 1), r1: 6 * (S.r || 1) }));
      }
      for (const it of list) {
        const F = frm(V, pose(), it.c);
        const fz = facing(F, it.n[0], it.n[1], it.n[2]);
        if (fz <= 0.06) continue;
        // two axes in the socket plane
        const n = nrm3(it.n), up = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
        let u = [n[1] * up[2] - n[2] * up[1], n[2] * up[0] - n[0] * up[2], n[0] * up[1] - n[1] * up[0]];
        u = nrm3(u);
        const v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
        const px = PX(F, it.c[0], it.c[1], it.c[2]), py = PY(F, it.c[0], it.c[1], it.c[2]);
        glow(ctx, px, py, (it.big ? 34 : 16) * F.kp, [255, 160, 60], 0.6 * a * (0.5 + 0.5 * fz));
        ctx.save();
        plane(ctx, F, it.c[0], it.c[1], it.c[2], u[0], u[1], u[2], v[0], v[1], v[2]);
        const r = lerp(it.r0, it.r1, eOut(k)), lw = it.big ? 3 : 2.2, tk = it.big ? 7 : 5;
        const ring = (col, wd, dash) => {
          ctx.strokeStyle = col; ctx.lineWidth = wd;
          if (dash) { ctx.setLineDash([r * 0.42, r * 0.3]); ctx.lineDashOffset = red ? 0 : -T * 16; }
          ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
          ctx.setLineDash([]);
          for (let j = 0; j < 4; j++) {          // four ticks pointing in at the socket
            const an = j * Math.PI / 2 + Math.PI / 4, c = Math.cos(an), s = Math.sin(an);
            ctx.beginPath(); ctx.moveTo(c * (r + 1.5), s * (r + 1.5)); ctx.lineTo(c * (r + tk), s * (r + tk)); ctx.stroke();
          }
        };
        // a dark backing so the ring reads on the pale hull, then the light itself
        ctx.globalCompositeOperation = 'source-over';
        ring(`rgba(30,14,4,${(0.45 * a).toFixed(3)})`, lw * 2, true);
        ring(`rgba(255,${Math.round(178 + 40 * breathe)},90,${(0.95 * a).toFixed(3)})`, lw, true);
        ctx.globalCompositeOperation = 'screen';
        // the socket itself glows: a hot little core where the part will seat
        ngon(ctx, `rgba(255,214,150,${(0.9 * a).toFixed(3)})`, 0, 0, it.big ? 3 : 2.2, it.big ? 3 : 2.2, 8, 0);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  // the boss's call: two rings of light climb from the antenna beacon into the sky
  function signalRings(W, s0, T, Hmul) {
    const { ctx, red } = W, u = W.bu || W.u;           // sized to the boss, not the tanks
    if (T > 1.4) return;
    const sp = Object.assign({}, s0, { scale: Hmul / LADDER.mega });
    const V = viewOf(sp, megaH(sp)), F = frm(V, pose(), [-23, -122, -9]);
    const bx = PX(F, -23, -122, -9), by = PY(F, -23, -122, -9);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (const te of [0.25, 0.55]) {
      const a = T - te; if (a < 0 || a > 0.85) continue;
      const k = a / 0.85, y = by - k * u * 3.2, r = u * (0.25 + k * 1.3);
      ctx.strokeStyle = `rgba(255,120,100,${(0.7 * (1 - k)).toFixed(3)})`; ctx.lineWidth = Math.max(1.5, u * 0.08);
      ngon(ctx, null, bx, y, r, r * 0.3, 24, 0); ctx.stroke();
    }
    glow(ctx, bx, by, u * 0.7, [255, 90, 70], (red ? 0.4 : 0.5) * bump(T, 0.1, 1.2));
    ctx.restore();
  }
  function eyesFlare(W, V, T) {
    const { ctx, red } = W;
    const k = bump(T, 4.36, 5.1) * (red ? 0.6 : 1);
    if (k <= 0.01) return;
    const F = frm(V, pose(), [17, -96, 0]);
    if (facing(F, 1, 0.45, 0) <= 0) return;
    const x = PX(F, 17, -96, 0), y = PY(F, 17, -96, 0), s = F.kp;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glow(ctx, x, y, 26 * s, [196, 132, 255], 0.55 * k);
    const L = 70 * s * (0.6 + 0.4 * k), th = 1.6 * s;
    const g = ctx.createLinearGradient(x - L, y, x + L, y);
    g.addColorStop(0, 'rgba(196,132,255,0)'); g.addColorStop(0.5, `rgba(226,200,255,${(0.75 * k).toFixed(3)})`); g.addColorStop(1, 'rgba(196,132,255,0)');
    ctx.fillStyle = g; ctx.fillRect(x - L, y - th, L * 2, th * 2);
    ctx.restore();
  }
  // the surge on the ground: glowing cracks run out from under the tracks, a shockwave ring on
  // the ground plane (an ellipse that turns with the camera), dust lifted along it
  function surgeGround(W, s0, T) {
    const { ctx, red } = W;
    const a = T - 4.42;
    if (a < 0 || a > 1.8) return;
    const V = mkView(s0.x, s0.groundY, (LADDER.mega * W.u) / 100, s0.yaw + s0.orbit, 0, 0, 1, null);
    const F = frm(V, pose(), [0, 0, 0]);
    const k = c01(a / 1.2), fade = 1 - c01((a - 0.8) / 1.0);
    // the arena is a side view: keep these ground marks on the ground (below its surface line)
    ctx.save();
    ctx.beginPath(); ctx.moveTo(-20, W.h + 20);
    for (let x = -20; x <= W.w + 20; x += 6) ctx.lineTo(x, W.G(clamp(x, 0, W.w)) - 2);
    ctx.lineTo(W.w + 20, W.h + 20); ctx.closePath(); ctx.clip();
    // cracks
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (let i = 0; i < 9; i++) {
      const ang = i / 9 * TAU + 0.3, L = (70 + 60 * hash(i, 3)) * eOut(c01(a / 0.5));
      const pts = [];
      for (let j = 0; j <= 4; j++) {
        const r = 52 + L * j / 4, wob = (hash(i, j) - 0.5) * 14;
        const x = Math.cos(ang) * r * 1.3 + Math.cos(ang + 1.57) * wob, z = Math.sin(ang) * r * 0.9 + Math.sin(ang + 1.57) * wob;
        pts.push(PX(F, x, 0, z), PY(F, x, 0, z));
      }
      ctx.strokeStyle = `rgba(20,16,26,${(0.6 * fade).toFixed(3)})`; ctx.lineWidth = Math.max(1.5, 2.6 * F.kp);
      ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let j = 2; j < pts.length; j += 2) ctx.lineTo(pts[j], pts[j + 1]); ctx.stroke();
      ctx.globalCompositeOperation = 'screen';
      ctx.strokeStyle = `rgba(200,140,255,${(0.7 * fade).toFixed(3)})`; ctx.lineWidth = Math.max(1, 1.1 * F.kp);
      ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    }
    ctx.restore();
    // the ring on the ground plane
    const R = lerp(60, 560, eOut(k));
    groundEllipse(ctx, F, 0, 0, 0, R, R, (g) => {
      g.strokeStyle = `rgba(214,200,255,${(0.55 * (1 - k)).toFixed(3)})`; g.lineWidth = 0.035;
      g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.stroke();
      g.strokeStyle = `rgba(201,179,145,${(0.45 * (1 - k)).toFixed(3)})`; g.lineWidth = 0.08;
      g.beginPath(); g.arc(0, 0, 0.93, 0, TAU); g.stroke();
    });
    if (!red) for (let i = 0, n = nq(14, W.q); i < n; i++) {
      const an = i / n * TAU, x = Math.cos(an) * R, z = Math.sin(an) * R;
      if (Math.abs(z) > 330) continue;
      puff(ctx, PX(F, x, 0, z), PY(F, x, 0, z) - 6 * F.kp * k, (8 + 20 * k) * F.kp, i, [160, 156, 150], 0.3 * (1 - k));
    }
    ctx.restore();
  }
  // moon rocks knocked out of the hopper by the mast: tumbling 3D rocks in low gravity
  function hopperSpill(W, V, T) {
    const a = T - FUS.mast.tL;
    if (a < 0 || a > 1.6) return;
    const { ctx } = W;
    const rocks = [[-53, -97, -9, 5.4], [-45, -99, 4, 6.4], [-36, -98, -4, 5.8], [-30, -97, 10, 4.2], [-42, -102, -1, 4.8], [-52, -98, 9, 4.4]].slice(0, nq(6, W.q));
    const items = [];
    rocks.forEach((r, i) => {
      const vx = -60 - 50 * hash(i, 1), vy = -120 - 60 * hash(i, 2), vz = (hash(i, 3) - 0.5) * 160, gg = 260;
      let x = r[0] + vx * a, y = r[1] + vy * a + 0.5 * gg * a * a, z = r[2] + vz * a;
      if (y > -r[3]) y = -r[3];
      const F = frm(V, pose(), [x, y, z]);
      items.push([F.D, () => { ctx.save(); ctx.globalAlpha = c01((1.6 - a) / 0.3); drawRock(ctx, F, [x, y, z], r[3], eul3(a * 5 + i, a * 3, a * 4 + i * 2), 10 + i, M_ROCK, 0); ctx.restore(); }]);
    });
    items.sort((p, q) => p[0] - q[0]);
    for (const it of items) it[1]();
  }
  // screen points the tanks aim at: every part in flight (weighted up and down over its flight, so
  // the barrels swing smoothly from one to the next) plus the boss's head
  function partTargets(s0, T, red, Hmul) {
    const sp = Object.assign({}, s0, { scale: Hmul / LADDER.mega });
    const H = megaH(sp), V = viewOf(sp, H), st = stateOf(sp, H), g = suitGeom(sp, V, st);
    const S = fusParts(T, g, red), out = [];
    const Fh = frm(V, pose(), [0, -90, 0]);
    out.push([PX(Fh, 0, -90, 0), PY(Fh, 0, -90, 0), 0.25]);
    for (const k of FUS_ORDER) {
      const A = S[k], f = FUS[k];
      if (A.mode !== 'free' || !A.pos || T > f.tA) continue;
      const wgt = Math.sin(Math.PI * c01((T - f.t0) / (f.tA - f.t0)));
      const F = frm(V, pose(), A.pos);
      out.push([PX(F, A.pos[0], A.pos[1], A.pos[2]), PY(F, A.pos[0], A.pos[1], A.pos[2]), wgt * 1.5]);
    }
    return out;
  }
  // the tanks: firing stops; barrels track whatever is flying in; they rock back from the surge
  function fusTanks(W, T, post) {
    const { ctx, w, G, u } = W;
    if (typeof window.WB_drawTank !== 'function') return;
    const r = u / 1.59;
    const xs = [[0.09, 1, 'olive', 0], [0.17, 1, 'desert', 1], [0.26, 1, 'jungle', 2], [0.74, -1, 'midnight', 3], [0.83, -1, 'arctic', 4], [0.91, -1, 'gold', 5]];
    for (const [x01, face, skin, i] of xs) {
      const x = x01 * w, gy = G(x);
      let hop = 0, lean = 0;
      if (!post) {
        for (const [te, amp] of [[4.5 + Math.abs(x01 - 0.5) * 0.9, 0.5], [2.15, 0.12]]) {
          const a = T - te; if (a < 0 || a > 0.62) continue;
          const k = a / 0.62; hop += Math.sin(Math.PI * k) * amp * u * (W.red ? 0.4 : 1); lean += -face * Math.sin(k * TAU * 1.5) * 0.25 * (1 - k) * (W.red ? 0.3 : 1);
        }
      }
      // aim: from the firing angle toward the weighted centre of the parts in flight (and the boss)
      let aim = 40;
      if (!post && W.aimPts) {
        let sx = 0, sy = 0, sw = 0;
        for (const p of W.aimPts) { sx += p[0] * p[2]; sy += p[1] * p[2]; sw += p[2]; }
        if (sw > 0) {
          const mx = x, my = gy - r * 1.1, tx = sx / sw, ty = sy / sw;
          let a = Math.atan2(-(ty - my), (tx - mx) * face) * 180 / Math.PI;
          a = clamp(a, -10, 170);
          aim = lerp(40, a, ease(T / 0.7));
        }
      }
      const tilt = window.WB_tankTilt ? window.WB_tankTilt(G, x, r, lean) : lean;
      window.WB_drawTank(ctx, x, gy - hop, r, { face, skin, accent: SEATS[i], aim, tilt, hp: 0.8 - (i % 3) * 0.1, recoil: 0 });
    }
  }
  // killcam letterbox: dark bars with a MEGA violet inner edge and lettering
  function letterbox(W, k, T) {
    const { ctx, w, h } = W;
    if (k <= 0.004) return;
    const barH = Math.round(Math.max(20, Math.min(70, h * 0.105)) * k);
    if (barH < 2) return;
    ctx.save();
    ctx.fillStyle = '#05070f';
    ctx.fillRect(0, 0, w, barH); ctx.fillRect(0, h - barH, w, barH);
    ctx.globalAlpha = 0.85 * k; ctx.fillStyle = MEGA_COL;
    ctx.fillRect(0, barH - 2, w, 2); ctx.fillRect(0, h - barH, w, 2);
    ctx.globalAlpha = 1;
    if (W.labels && barH >= 18) {
      const fs = clamp(barH * 0.46, 12, 20), cy = barH / 2;
      const pulse = W.red ? 0.9 : 0.62 + 0.38 * Math.sin(T * TAU * 1.1);       // a slow 1.1 Hz pulse
      ctx.globalAlpha = Math.min(1, k * 1.4);
      ctx.textBaseline = 'middle';
      const d = fs * 0.34, dx = 14 + d;
      ctx.fillStyle = rgba([201, 166, 255], pulse);
      ctx.beginPath(); ctx.moveTo(dx, cy - d); ctx.lineTo(dx + d, cy); ctx.lineTo(dx, cy + d); ctx.lineTo(dx - d, cy); ctx.closePath(); ctx.fill();
      ctx.font = `700 ${Math.round(fs)}px ${FONT}`; ctx.textAlign = 'left'; ctx.fillStyle = '#f3efff';
      try { ctx.letterSpacing = Math.round(fs * 0.16) + 'px'; } catch (e) { /* noop */ }
      ctx.fillText('MEGA FUSION', dx + d + 9, cy + 1);
      try { ctx.letterSpacing = '0px'; } catch (e) { /* noop */ }
      if (w > 420) {
        ctx.textAlign = 'right'; ctx.fillStyle = MEGA_COL; ctx.font = `700 ${Math.round(Math.max(12, fs * 0.8))}px ${FONT}`;
        ctx.fillText('FIRING PAUSED', w - 14, cy + 1);
      }
      if (T < 5.3) {
        ctx.textAlign = 'left'; ctx.fillStyle = 'rgba(234,240,255,0.78)'; ctx.font = `600 ${Math.round(Math.max(12, fs * 0.72))}px ${FONT}`;
        ctx.fillText(w > 560 ? '15+ PLAYERS  -  CRATERMAW CALLS IN ITS HEAVY PARTS' : '15+ PLAYERS', 14, h - barH / 2 + 1);
      }
    }
    ctx.restore();
  }
  // the name card: MEGA badge + CRATERMAW PRIME + its new weapons
  function nameCard(W, k, T) {
    const { ctx, w, h } = W;
    const fsT = clamp(Math.round(h * 0.07), 16, 34), fsB = clamp(Math.round(h * 0.04), 12, 16), fsS = clamp(Math.round(h * 0.034), 12, 15);
    ctx.save();
    ctx.font = `700 ${fsT}px ${FONT}`;
    try { ctx.letterSpacing = Math.round(fsT * 0.08) + 'px'; } catch (e) { /* noop */ }
    const title = 'CRATERMAW PRIME', tw = ctx.measureText(title).width;
    try { ctx.letterSpacing = '0px'; } catch (e) { /* noop */ }
    ctx.font = `700 ${fsB}px ${FONT}`;
    const bw = ctx.measureText('MEGA').width + fsB * 1.2;
    ctx.font = `600 ${fsS}px ${FONT}`;
    const sub = w > 520 ? 'NEW WEAPONS  ORBITAL DRILL  +  CROWN GRINDER' : 'ORBITAL DRILL + CROWN GRINDER';
    const sw = ctx.measureText(sub).width;
    const inner = Math.max(bw + fsT * 0.4 + tw, sw), padX = fsT * 0.55;
    const cw = Math.min(w - 16, inner + padX * 2), chh = fsT * 1.25 + fsS * 1.5 + fsT * 0.35;
    const cx = w / 2, y1 = h - Math.max(10, h * 0.035) - (1 - eOut(k)) * fsT, y0 = y1 - chh;
    ctx.globalAlpha = c01(k * 1.3);
    const KIT = window.WB_KIT;
    ctx.fillStyle = 'rgba(8,9,22,0.84)';
    if (KIT && KIT.rrect) { KIT.rrect(ctx, cx - cw / 2, y0, cw, chh, 8); ctx.fill(); } else ctx.fillRect(cx - cw / 2, y0, cw, chh);
    ctx.fillStyle = MEGA_COL; ctx.fillRect(cx - cw / 2, y0 + 6, 3, chh - 12);
    // badge
    const bx = cx - inner / 2, byc = y0 + fsT * 0.2 + fsT * 0.55;
    ctx.fillStyle = MEGA_COL;
    if (KIT && KIT.rrect) { KIT.rrect(ctx, bx, byc - fsB * 0.78, bw, fsB * 1.56, fsB * 0.4); ctx.fill(); } else ctx.fillRect(bx, byc - fsB * 0.78, bw, fsB * 1.56);
    ctx.fillStyle = '#1a1030'; ctx.font = `700 ${fsB}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('MEGA', bx + bw / 2, byc + 1);
    ctx.textAlign = 'left'; ctx.fillStyle = '#f6f2ff'; ctx.font = `700 ${fsT}px ${FONT}`;
    try { ctx.letterSpacing = Math.round(fsT * 0.08) + 'px'; } catch (e) { /* noop */ }
    ctx.fillText(title, bx + bw + fsT * 0.4, byc + 1);
    try { ctx.letterSpacing = '0px'; } catch (e) { /* noop */ }
    ctx.font = `600 ${fsS}px ${FONT}`; ctx.fillStyle = '#d8ccff'; ctx.textAlign = 'center';
    ctx.fillText(sub, cx, y1 - fsS * 0.95);
    ctx.restore();
    void T;
  }

  // ======================================================================================
  // VIEW fusion -- the fight in progress, the 6 s fusion, then the mega fighting on.
  // Loop 8.5 s: 0-0.8 the fight (tanks firing at size L), 0.8-6.8 the fusion, 6.8-8.5 the mega
  // turns back to its fighting stance and the tanks open fire again; a short dip to dark hides
  // the loop seam.
  // ======================================================================================
  const FUS_LEAD = 0.8, FUS_HOLD = 1.7;
  function viewFusion(W, o) {
    const { ctx, w, h, tau } = W;
    const P = W.P;
    if (tau >= FUS_LEAD && tau < FUS_LEAD + 6) {
      fusionFrame(ctx, w, h, tau - FUS_LEAD, o, W.red, W.G, W.labels, null);
    } else if (tau < FUS_LEAD) {
      fusionLead(W, o, tau);
    } else {
      const a = tau - FUS_LEAD - 6;
      const k = ease(a / 1.0);
      const T6 = fusBoss(6, W.red);
      const post = {
        orbit: lerp(0.1 * (W.red ? 0.5 : 1), 0, k),
        boss: Object.assign({}, T6, { yaw: lerp(T6.yaw, TH0 + 0.12, k), arms: mixPose(T6.arms, MEGA_ARMS, ease(a / 1.2)), spread: lerp(T6.spread, MEGA_SPREAD, k), pitch: lerp(T6.pitch, 0, k), squash: 0, bank: 0, browLift: 0.62, mawExt: 8, spinK: 1.3 }),
        S: seatedSuit(1), card: 1 - ease(a / 0.5), idleT: 13.3 + a,
      };
      post.S.mast.aim = 0; post.S.crown.spin = -(tau) * 1.3;
      fusionFrame(ctx, w, h, 6, o, W.red, W.G, W.labels, post);
      // the fight resumes: two tanks fire
      fusShots(W, a);
    }
    // dip to dark across the loop seam
    const dip = Math.max(c01((tau - (P - 0.3)) / 0.3), 1 - c01(tau / 0.25));
    if (dip > 0.004) { ctx.fillStyle = `rgba(5,7,15,${dip.toFixed(3)})`; ctx.fillRect(0, 0, w, h); }
    if (W.labels && (tau < FUS_LEAD || tau > FUS_LEAD + 6.5)) {
      if (window.WB_KIT) {
        const r = window.WB_KIT.tag(ctx, w, h, tau < FUS_LEAD ? { a: '15 PLAYERS', b: 'MEGA FUSION', sub: 'the fight pauses about 6 s, everyone sees it live', level: 1 } : { a: 'MEGA FORM', b: 'CRATERMAW PRIME', sub: 'the fight resumes', level: 1, mega: true });
        W.tagRect = r;
      } else titleBlock(W, 'MEGA FUSION', '15 players');
    }
  }
  function fusionLead(W, o, tau) {
    // the normal fight, a beat before the fusion: the boss at size L idles, tanks fire at it
    const T = 0;
    fusionFrame(W.ctx, W.w, W.h, T, o, W.red, W.G, false, { orbit: 0, boss: Object.assign({}, fusBoss(0, W.red), { arms: POSE.rest.slice() }), S: offSuit(), card: 0, lead: true, idleT: 7.3 - (FUS_LEAD - tau) });
    fusShots(W, tau + 0.6);
  }
  function offSuit() { const S = seatedSuit(0); for (const k of SUIT_PARTS) S[k].mode = 'off'; return S; }
  // a couple of tank shells (the game's cannon round) arcing at the boss during the lead/hold
  function fusShots(W, a) {
    const { ctx, w, G } = W;
    const u = FUS_U(W.w, W.h, G), bu = FUS_BU(u), r = u / 1.59, R = Math.max(3, r * 0.36);
    const shots = [[0.17, 1, 0.1], [0.83, -1, 0.45], [0.26, 1, 0.8]];
    for (const [x01, face, t0] of shots) {
      const k = (a - t0) / 0.9; if (k < 0 || k > 1) continue;
      // from the tank's muzzle height to a point on the boss (boss-relative)
      const x0 = x01 * w, y0 = G(x0) - u * 0.9, x1 = w * 0.5 - face * bu * 1.2, y1 = G(w * 0.5) - bu * 2.4;
      const ap = W.h * 0.12;
      const x = lerp(x0, x1, k), y = lerp(y0, y1, k) - 4 * ap * k * (1 - k);
      const x2 = lerp(x0, x1, k + 0.01), y2 = lerp(y0, y1, k + 0.01) - 4 * ap * (k + 0.01) * (1 - k - 0.01);
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(y2 - y, x2 - x)); shellSprite(ctx, R); ctx.restore();
    }
  }

  // ======================================================================================
  // scene() + the module's registration
  // ======================================================================================
  const PORTRAIT = {};
  const VIEWS = {
    p1: { P: 12, fn: viewP1 }, p2: { P: 12, fn: viewP2 }, p3: { P: 12, fn: viewP3 },
    minion: { P: 9, fn: viewMinion }, mega: { P: 12, fn: viewMega }, sizes: { P: 6, fn: null /* drawn by viewSizes(ctx, w, h, t, o) in scene() */ },
    turn: { P: 12, fn: viewTurn }, damage: { P: 8, fn: viewDamage }, fusion: { P: 8.5, fn: viewFusion },
  };
  // the fight scale (design bible REVISION 2): one player tank's height in px, 20% smaller than
  // preview set 2 (was min(0.1h, 0.046w)); 32 px at 874x402
  const TANK_U = (w, h) => Math.min(h * 0.08, w * 0.0368);
  // The boss's own unit for its attacks and dust (the original tank height): the boss is LADDER.S / 2.6
  // times bigger in tank heights than before, so its Moon Slam rings, spit rocks, markers and dust grow
  // with it and keep their approved look on its body; tank shells, crates and damage numbers stay on u.
  const BU = (u) => u * LADDER.S / 2.6;
  // Phases 2 and 3 leap and erupt high above the plateau: the camera eases out (tanks 26 px at
  // 874x402, the floor for spotting your own tank) so the size-M boss never leaves the frame
  const EASE_OUT = 0.81;
  function prefersReduced() {
    try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
  }
  function scene(ctx, w, h, t, view, o) {
    if (!ctx || !(w > 0) || !(h > 0)) return;
    o = o || {};
    const V = VIEWS[view] || VIEWS.p1;
    const tt = isFinite(t) ? t : 0;
    const W = {
      ctx, w, h, t: tt, P: V.P, tau: ((tt % V.P) + V.P) % V.P,
      red: o.reduced == null ? prefersReduced() : !!o.reduced, labels: o.labels !== false, G: groundFn(w, h, o),
      u: TANK_U(w, h), bu: BU(TANK_U(w, h)), hasBackdrop: typeof o.backdrop === 'function',
      tanks: [], geoms: [], hp: () => 1,
    };
    if (view === 'sizes') { viewSizes(ctx, w, h, tt, Object.assign({}, o, { reduced: W.red })); return; }
    ctx.save();
    try {
      if (view === 'fusion') { viewFusion(W, Object.assign({}, o, { reduced: W.red })); return; }
      if (W.hasBackdrop) { ctx.save(); o.backdrop(ctx, w, h, tt, { view, phase: view === 'p2' ? 2 : view === 'p3' ? 3 : 1, dark: 0, reduced: W.red, lights: null }); ctx.restore(); }
      else neutralStage(ctx, w, h, W.G);
      ctx.lineJoin = 'miter'; ctx.lineCap = 'butt'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      V.fn(W);
    } finally {
      ctx.restore();
    }
  }

  // ======================================================================================
  // THE ENTRANCE, THE VICTORY FINALE AND THE ESCAPE (Plan P task P12; spec 2.11, 2.16, 3.0, 6.2, 6.12)
  //   entrance(ctx, s, k)  3.0 s: Cratermaw drops onto the plateau on its jump-jets. s is the pose it
  //                        lands on, and at k = 1 the frame is draw(ctx, s) exactly.
  //   finale(ctx, s, k)    4.0 s, the Victory finale from the pose of the final blow (s.mega: CRATERMAW
  //                        PRIME). 0-1.2 s the reactor overloads: it staggers and locks rigid while light
  //                        pours out of the louvres and along the hazard-stripe seams; 1.2-2.8 s it comes
  //                        apart: cracks spread with light bursting out of them in shafts, the drill teeth
  //                        shoot out of the maw one by one, the hopper spills, the drill-maw ring tears
  //                        free and rolls away in 3D; 2.8-3.3 s one large blast in its own orange (never
  //                        white) flings the parts out through depth and throws a regolith ring that hangs
  //                        in the low gravity; 3.3-4.0 s the debris settles. The mega form first blows its
  //                        suit parts off in reverse fusion order (helmet, mast, crown, gauntlets, blade,
  //                        pods, 0.3-1.5 s), then the core goes, with a bigger blast and a wider ring. At
  //                        k = 0 the frame is draw(ctx, s) (drawMega for the mega form) exactly.
  //   escape(ctx, s, k)    3.0 s, normal and mega: it drops to the ground if it was airborne, tucks its
  //                        arms, revs the drill, noses down and corkscrews into the regolith, leaving a
  //                        mound. At k = 0 the frame is the pose exactly.
  // Each returns { particles } (sparks, chips, dust and fire puffs and debris chunks drawn, for the game's
  // budget). k is clamped to [0, 1] (NaN reads as 0). s.quality 2 | 1 | 0 (default 2) keeps every
  // particle system at 1, 0.6 or 0.35 of its count. s.reduced: the same lengths and beats, calmer: no
  // stagger, tremor or shake, nothing travels (parts fade where they are), the blast is a soft bloom, and
  // the entrance and the escape fade in and out on the spot. A frame is a pure function of (s, k): nothing
  // is kept between calls and s is never written. The new code here builds no canvas, gradient or colour
  // string per frame (unit glows cached per context, constant colours under globalAlpha); the approved
  // body it draws keeps its own idiom. The module never flashes or shakes the screen: the page does, from
  // the beats (flash, shake), through its mirror of the game's addFlash.
  // animBounds(kind, size, mega) -> { l, r, top } in tank heights from the start pose's ground point: the
  // reach of everything these renderers draw over the finale's first 2.8 s, the escape's first 1.5 s and
  // the entrance's last 1.5 s, either facing, from the art's own reach in body heights (the camera's boss
  // framing, WB_CAMERA.bossFraming).
  // ======================================================================================
  // QA switch (renderers.mjs, Plan P), the WB_POSE_PROBE pattern: off unless a QA page sets
  // globalThis.WB_ANIM_FX, and read once at the start of every renderer call.
  //   false     the body alone, in the same poses: no new light, particles, free parts (the teeth, the drill-maw
  //             ring, the spilled rocks, the mega's flying suit parts) or blast. The comfort check's twin frame,
  //             so a near-white pixel of the approved shading is told apart from one anything new adds.
  //   'nofree'  everything but the free parts. The free parts' own footprint is the difference, for the check
  //             that they never fade with the body as it goes inside the fireball.
  let FXON = true, FREEON = true;
  const fxRead = () => { const m = globalThis.WB_ANIM_FX; FXON = m !== false; FREEON = FXON && m !== 'nofree'; };
  const kOf = (k) => (k > 0 ? (k < 1 ? +k : 1) : 0);
  const QMUL = [0.35, 0.6, 1];
  // (Plan C task C10, edit d; ruling C10-N5) s.cine, the Arena detail level's cinema scale (C7's LEVELS: 1,
  // 0.6, 0.35), picks the thinning s.quality picks (2, 1, 0), never a second scaling on top of it
  const qOf = (s) => (typeof s.cine === 'number' ? (s.cine <= 0.35 ? 0 : s.cine <= 0.6 ? 1 : 2) : s.quality === 0 || s.quality === 1 ? s.quality : 2);
  const nq = (n, q) => Math.floor(n * QMUL[q] + 1e-9);
  // (ruling C10-N11) an attack's burst of n particles at its detail level W.q (atkX: P.quality 2, 1 or 0,
  // default 2) keeps nq(n, q), the finale's rule (spec 6.10); the approved scene passes quality 2, so its
  // frames do not change. QA tally, inert unless a QA page sets globalThis.WB_ATK_TALLY to an array: each
  // burst's count is pushed. Changes no pixel.
  const aq = (W, n) => { const r = W.q === 0 || W.q === 1 ? nq(n, W.q) : n; const T = globalThis.WB_ATK_TALLY; if (Array.isArray(T)) T.push(r); return r; };
  // (Plan C task C10, ruling C10-N5) QA tally, inert unless a QA page sets globalThis.WB_ANIM_TALLY to an
  // array: every live burst the finale counts is pushed as [its count, how many times it counts], so a test
  // rebuilds the returned particles from the bursts' own counts at each detail level. Changes no pixel.
  const tal = (r, m = 1) => { const T = globalThis.WB_ANIM_TALLY; if (Array.isArray(T)) T.push([r, m]); return r * m; };
  // stateOf's drill and track rates, so a wind-down starts exactly where the pose was
  const ANIM_RATE = { idle: 1.1, move: 2.6, attack: 4, fly: 1.8, special: 12 };
  const spinBase = (s) => (typeof s.spinAngle === 'number' ? s.spinAngle : (s.t || 0) * (ANIM_RATE[s.act || 'idle'] || 1.1) * (s.spin || 1));
  const rollBase = (s) => { const a = s.act || 'idle', t = s.t || 0; return typeof s.roll === 'number' ? s.roll : a === 'move' ? t * 34 : a === 'special' ? t * 10 : 0; };
  const rollRate = (s) => { const a = s.act || 'idle'; return typeof s.roll === 'number' ? 0 : a === 'move' ? 34 : a === 'special' ? 10 : 0; };
  // the distance a speed of 1 covers while it falls linearly to 0 over d seconds
  const coast = (x, d) => { const a = clamp(x, 0, d); return a - a * a / (2 * d); };
  const mixRGB = (a, b, k) => [Math.round(lerp(a[0], b[0], k)), Math.round(lerp(a[1], b[1], k)), Math.round(lerp(a[2], b[2], k))];
  const bodyH = (s, mega) => (mega ? megaH(s) : heightPx(s));
  const groundOf = (s) => (typeof s.groundAt === 'function' ? s.groundAt : () => s.groundY);

  // ---- light and particles without per-frame strings or gradients ----------------------------------------
  // The light the new effects screen over the body has no blue in it, and screen only ever raises a channel,
  // so it can carry a pixel to near-white (all three channels >= 250, the comfort rule) only where the
  // approved art already has blue >= 250 without being near-white (here the mega's violet power seams over
  // its lit shell, which the reactor's light crossed at 0.9 s). The finale drains that violet power as the
  // light rises (suitOff); renderers.mjs checks every start pose for a near-white pixel the body lacks.
  // The fire is drawn over (normal blend) in colours that stop well short of white.
  const L_HOT = [255, 140, 0], L_WARM = [255, 176, 0], L_EMB = [255, 110, 0], L_HOLE = [255, 128, 0];
  const COL_F = {
    light: 'rgb(255,140,0)', lightHi: 'rgb(255,190,0)', crack: '#24150e', soot: 'rgb(26,20,16)',
    fire: ['#8f3412', '#cf5a18', '#ff8a1f', '#ffb347', '#ffd08a'], smoke: 'rgb(64,58,54)', smokeL: 'rgb(104,98,92)',
    dust: 'rgb(150,146,136)', dustL: 'rgb(186,180,166)', vio: 'rgb(196,132,255)',
  };
  const SPK = ['rgb(255,168,76)', 'rgb(255,196,104)', 'rgb(255,222,140)'];
  const ROCKC = [C.rock1, C.rock2, C.rock3, C.rock4];
  // the module's glow() look from a unit gradient built once per context and colour, scaled into place
  const GLOWS = new WeakMap();
  function glowU(ctx, x, y, r, c, a) {
    if (!FXON || !(a > 0.003) || !(r > 0.5) || !isFinite(x) || !isFinite(y)) return;
    let m = GLOWS.get(ctx);
    if (!m) { m = new Map(); GLOWS.set(ctx, m); }
    let g = m.get(c);
    if (!g) { g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, rgba(c, 1)); g.addColorStop(0.45, rgba(c, 0.45)); g.addColorStop(1, rgba(c, 0)); m.set(c, g); }
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.globalAlpha = ga * Math.min(1, a); ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2); ctx.restore();
  }
  // softShadow's look (a dark ground-plane ellipse) from a unit gradient built once per context
  const SHADOWS = new WeakMap();
  function shadowU(ctx, F, cx, gy, cz, rx, rz, a) {
    if (!(a > 0.004)) return;
    let g = SHADOWS.get(ctx);
    if (!g) { g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, 'rgba(4,5,8,1)'); g.addColorStop(0.62, 'rgba(4,5,8,0.8)'); g.addColorStop(1, 'rgba(4,5,8,0)'); SHADOWS.set(ctx, g); }
    const ga = ctx.globalAlpha;
    groundEllipse(ctx, F, cx, gy, cz, rx, rz, (c) => { c.globalAlpha = ga * Math.min(1, a); c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1, 0, TAU); c.fill(); });
  }
  // puff() with a constant colour under globalAlpha
  function lump(ctx, cx, cy, rad, seed, col, a) {
    if (!FXON || !(a > 0.01) || !(rad > 0.4)) return;
    const N = 8, rAt = (th) => rad * (0.80 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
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
  // spark streaks (sparkBurst's), drawn over, not screened: overlapping sparks never sum to white.
  // Returns n, the particles of a live burst (a burst counts whole while it lives, so quality thins it evenly).
  function sparksA(ctx, x, y, a, seed, n, spd, life, dirA, spread, g, lw) {
    if (!(a >= 0) || a >= life) return 0;
    if (n <= 0) return tal(0);
    if (!FXON) return tal(n);
    const ga = ctx.globalAlpha;
    ctx.lineCap = 'butt'; ctx.lineWidth = lw;
    for (let i = 0; i < n; i++) {
      const li = life * (0.55 + 0.45 * hash(seed, i, 1)); if (a >= li) continue;
      const ang = dirA + (hash(seed, i, 2) - 0.5) * spread, v = spd * (0.4 + 0.6 * hash(seed, i, 3));
      const vx = Math.cos(ang) * v, vy = Math.sin(ang) * v + g * a;
      const px = x + Math.cos(ang) * v * a, py = y + Math.sin(ang) * v * a + 0.5 * g * a * a;
      const sp = Math.hypot(vx, vy) || 1, L = Math.min(lw * 6, sp * 0.028);
      ctx.globalAlpha = ga * (1 - a / li); ctx.strokeStyle = SPK[i % 3];
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - (vx / sp) * L, py - (vy / sp) * L); ctx.stroke();
    }
    ctx.globalAlpha = ga;
    return tal(n);
  }
  // square regolith chips (fxChips's), landing on the ground G; returns n while the burst lives
  function chipsA(ctx, G, x, y, a, seed, n, spd, life, dirA, spread, g, sz) {
    if (!(a >= 0) || a >= life) return 0;
    if (n <= 0) return tal(0);
    if (!FXON) return tal(n);
    const ga = ctx.globalAlpha;
    for (let i = 0; i < n; i++) {
      const li = life * (0.6 + 0.4 * hash(seed, i, 1)); if (a >= li) continue;
      const ang = dirA + (hash(seed, i, 2) - 0.5) * spread, v = spd * (0.35 + 0.65 * hash(seed, i, 3));
      const px = x + Math.cos(ang) * v * a;
      let py = y + Math.sin(ang) * v * a + 0.5 * g * a * a;
      const gy = G(px); if (py > gy) py = gy;
      const k = 1 - a / li, s = Math.max(1.5, sz * (0.5 + 0.7 * hash(seed, i, 4)) * (0.55 + 0.45 * k));
      ctx.globalAlpha = ga * Math.min(1, k * 1.6); ctx.fillStyle = ROCKC[i % 4];
      ctx.fillRect(Math.round(px - s / 2), Math.round(py - s / 2), Math.round(s), Math.round(s));
    }
    ctx.globalAlpha = ga;
    return tal(n);
  }
  // lumpy dust (fxDust's) that billows out and up and thins; returns n while it lives
  function dustA(ctx, x, y, a, seed, n, spread, rise, life, r0, r1, col, alpha) {
    if (!(a >= 0) || a >= life) return 0;
    if (n <= 0) return tal(0);
    for (let i = 0; i < n; i++) {
      const li = life * (0.7 + 0.3 * hash(seed, i, 1)); if (a >= li) continue;
      const k = a / li, dir = (hash(seed, i, 2) - 0.5) * 2;
      lump(ctx, x + dir * spread * eOut(k), y - rise * (0.3 + 0.7 * hash(seed, i, 3)) * eOut(k), lerp(r0, r1, eOut(k)) * (0.7 + 0.5 * hash(seed, i, 4)), seed + i, col, alpha * (1 - k) * (1 - k * 0.3));
    }
    return tal(n);
  }
  // a point of the body frame (or a ground view) on screen: [x, y, px per unit, depth toward the viewer]
  const pt3 = (V, x, y, z) => { const F = frm(V, null, [x, y, z]); return [PX(F, x, y, z), PY(F, x, y, z), F.kp, F.D]; };
  // the view of the ground the boss stands on, unpitched: free parts fly in it (its body frame at rest)
  function groundView(b, H) { return mkView(b.x, b.groundY, H / 100, yawOf(b), 0, 0, 1, null); }

  // ---- the overload light that rises inside the body --------------------------------------------------------
  // Hazard-stripe and panel seams as body-frame polylines ('n' sides use the flank toward the viewer),
  // each drawn on its own part's frame (the reference point the part's prism uses), so the light sits
  // exactly on the art and a near arm still covers it (the lines are slotted into rigList's order).
  const SEAMS = {
    'near-low': [
      { ref: [-6, -30, 0], z: SKIRT_Z, pts: [-68, -39, 52, -39] },                    // skirt top
      { ref: [-6, -30, 0], z: SKIRT_Z, pts: [52, -39, 62, -28, 61, -21] },            // its hazard corner
      { ref: [-6, -30, 0], across: true, pts: [52, -39, 62, -28, 61, -21], zz: SKIRT_Z },
    ],
    'after-hull': [{ ref: [-12, -62, 0], z: HULL_Z, pts: [-60, -39, 40, -39] }, { ref: [-12, -62, 0], z: HULL_Z, pts: [40, -74, 40, -39] }],
    'after-cab': [{ ref: [-4, -94, 0], z: CAB_Z, pts: [-26, -86, 18, -86] }],
    'after-brow': [{ ref: [44, -84, 0], z: BROW_Z, pts: [64, -81, 44, -80, 30, -77], brow: true }, { ref: [44, -84, 0], across: true, pts: [64, -81, 44, -80, 30, -77], zz: BROW_Z, brow: true }],
  };
  function seamStroke(ctx, V, sm, near, browLift, I, red) {
    if (!FXON) return;
    const P = sm.brow && browLift ? poseAbout(rz3(-0.55 * browLift), [24, -86, 0]) : pose();
    const F = frm(V, P, sm.ref), p = sm.pts;
    ctx.beginPath();
    if (sm.across) {
      for (let i = 0; i < p.length; i += 2) { ctx.moveTo(PX(F, p[i], p[i + 1], -sm.zz), PY(F, p[i], p[i + 1], -sm.zz)); ctx.lineTo(PX(F, p[i], p[i + 1], sm.zz), PY(F, p[i], p[i + 1], sm.zz)); }
    } else {
      const z = near * sm.z;
      for (let i = 0; i < p.length; i += 2) { const x = PX(F, p[i], p[i + 1], z), y = PY(F, p[i], p[i + 1], z); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    }
    const ga = ctx.globalAlpha;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = COL_F.light; ctx.lineWidth = Math.max(1.2, 3.4 * F.kp); ctx.globalAlpha = ga * 0.26 * I; ctx.stroke();
    ctx.strokeStyle = COL_F.lightHi; ctx.lineWidth = Math.max(0.8, 1.15 * F.kp); ctx.globalAlpha = ga * Math.min(1, 0.95 * I); ctx.stroke();
    ctx.globalAlpha = ga;
    void red;
  }
  // cracks: random walks from the core across the near flank (hull), the skirt and the cab, built once
  const CRACKS = (() => {
    const out = [];
    const walk = (seed, x, y, n, step, box, dir) => {
      const p = [x, y];
      let a = dir;
      for (let i = 0; i < n; i++) {
        a += (hash(seed, i, 7) - 0.5) * 1.1;
        x = clamp(x + Math.cos(a) * step * (0.7 + 0.6 * hash(seed, i, 8)), box[0], box[1]);
        y = clamp(y + Math.sin(a) * step * (0.7 + 0.6 * hash(seed, i, 9)), box[2], box[3]);
        p.push(x, y);
      }
      return p;
    };
    const HB = [-57, 37, -84, -42];
    for (let j = 0; j < 7; j++) out.push({ part: 'hull', ref: [-12, -62, 0], z: HULL_Z, t0: 1.25 + j * 0.17, pts: walk(30 + j, VENT.x + (hash(j, 1, 2) - 0.5) * 8, VENT.y + (hash(j, 2, 3) - 0.5) * 8, 6, 9, HB, (j / 7) * TAU + 0.4) });
    for (let j = 0; j < 3; j++) out.push({ part: 'skirt', ref: [-6, -30, 0], z: SKIRT_Z, t0: 1.55 + j * 0.24, pts: walk(50 + j, -40 + j * 34, -37, 5, 9, [-64, 50, -37, -24], Math.PI / 2 + (j - 1) * 0.5) });
    for (let j = 0; j < 2; j++) out.push({ part: 'cab', ref: [-4, -94, 0], z: CAB_Z, t0: 1.85 + j * 0.3, pts: walk(60 + j, -10 + j * 14, -88, 4, 6, [-22, 14, -99, -87], -Math.PI / 2 + (j - 0.5) * 0.8) });
    return out;
  })();
  // one crack at growth g (0..1, the share of its length drawn) and light I; shafts: the light that
  // bursts out of it, quads leaving the flank toward the viewer (shorter under reduced motion)
  function crackDraw(ctx, V, cr, near, g, I, red) {
    if (!FXON || g <= 0.001) return;
    // reduced motion: the whole crack fades in where it is (it does not run across the plate)
    const F = frm(V, pose(), cr.ref), z = near * cr.z, p = cr.pts, nSeg = p.length / 2 - 1, upto = red ? nSeg : g * nSeg;
    const xs = [], ys = [], bx = [], by = [];
    for (let i = 0; i <= nSeg; i++) {
      if (i > upto + 1) break;
      let x = p[2 * i], y = p[2 * i + 1];
      if (i > upto) { const f = upto - (i - 1); x = lerp(p[2 * i - 2], x, f); y = lerp(p[2 * i - 1], y, f); }
      bx.push(x); by.push(y); xs.push(PX(F, x, y, z)); ys.push(PY(F, x, y, z));
    }
    if (xs.length < 2) return;
    const ga0 = ctx.globalAlpha;
    if (red) ctx.globalAlpha = ga0 * g;
    ctx.beginPath(); ctx.moveTo(xs[0], ys[0]); for (let i = 1; i < xs.length; i++) ctx.lineTo(xs[i], ys[i]);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = COL_F.crack; ctx.lineWidth = Math.max(1.2, 2.2 * F.kp); ctx.stroke();
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const ga = ctx.globalAlpha;
    ctx.strokeStyle = COL_F.light; ctx.lineWidth = Math.max(1.2, 3.6 * F.kp); ctx.globalAlpha = ga * 0.3 * I; ctx.stroke();
    ctx.strokeStyle = COL_F.lightHi; ctx.lineWidth = Math.max(0.7, 1.0 * F.kp); ctx.globalAlpha = ga * Math.min(1, I); ctx.stroke();
    // shafts out of every second segment, toward the viewer and a little up
    const Ls = (red ? 7 : 24) * I;
    if (Ls > 0.5) {
      for (let i = 0; i + 1 < bx.length; i += 2) {
        const x0 = bx[i], y0 = by[i], x1 = bx[i + 1], y1 = by[i + 1];
        if (Math.hypot(x1 - x0, y1 - y0) < 1.5) continue;
        const zf = z + near * Ls, lift = -Ls * 0.35, sp = Ls * 0.18;
        const q = [PX(F, x0, y0, z), PY(F, x0, y0, z), PX(F, x1, y1, z), PY(F, x1, y1, z),
          PX(F, x1 + sp, y1 + lift, zf), PY(F, x1 + sp, y1 + lift, zf), PX(F, x0 - sp, y0 + lift, zf), PY(F, x0 - sp, y0 + lift, zf)];
        poly(ctx, null, q);
        ctx.fillStyle = COL_F.light; ctx.globalAlpha = ga * 0.16 * I; ctx.fill();
      }
    }
    ctx.globalAlpha = ga;
    ctx.restore();
    ctx.globalAlpha = ga0;
  }
  // the light hook: rigList slots get the seams, cracks, the louvre light and the core; L = {I, tau,
  // crackK (0..1 growth, or null), red, browLift, mawOff, mawExt, near}. pre(name, list) runs first
  // (the suit parts, pushed after, then cover the light under them).
  function lightSlots(ctx, V, st, L) {
    const near = V.near;
    return (name, list) => {
      if (L.I > 0.002) for (const sm of SEAMS[name] || []) list.push({ name: 'seam', fn: () => { ctx.save(); ctx.globalCompositeOperation = 'screen'; seamStroke(ctx, V, sm, near, L.browLift, L.I, L.red); ctx.restore(); } });
      if (L.cracks) for (const cr of CRACKS) {
        const slot = cr.part === 'hull' ? 'after-hull' : cr.part === 'skirt' ? 'near-low' : 'after-cab';
        if (slot !== name) continue;
        const g = L.cracks(cr);
        if (g > 0) list.push({ name: 'crack', fn: () => crackDraw(ctx, V, cr, near, g, L.crackI, L.red) });
      }
      if (name === 'after-hull' && L.I > 0.002) list.push({ name: 'core-light', fn: () => coreLight(ctx, V, near, L) });
      if (name === 'after-maw' && L.mawOff) list.push({ name: 'socket', fn: () => mawSocket(ctx, V, L) });
    };
  }
  // the reactor: louvre light pouring out toward the viewer and the core's glow through the open louvres
  function coreLight(ctx, V, near, L) {
    if (!FXON) return;
    const F = frm(V, pose(), [VENT.x, VENT.y, near * HULL_Z]), z = near * HULL_Z, I = L.I;
    const c = [PX(F, VENT.x, VENT.y, z), PY(F, VENT.x, VENT.y, z)];
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const ga = ctx.globalAlpha;
    const Ls = (L.red ? 6 : 26) * I;
    for (let i = 0; i < 4; i++) {
      const y = VENT.y - 9.2 + i * 5.3 + 1.6, zf = z + near * Ls;
      poly(ctx, null, [PX(F, VENT.x - 10, y, z), PY(F, VENT.x - 10, y, z), PX(F, VENT.x + 10, y, z), PY(F, VENT.x + 10, y, z),
        PX(F, VENT.x + 13, y + Ls * 0.18, zf), PY(F, VENT.x + 13, y + Ls * 0.18, zf), PX(F, VENT.x - 13, y + Ls * 0.18, zf), PY(F, VENT.x - 13, y + Ls * 0.18, zf)]);
      ctx.fillStyle = COL_F.light; ctx.globalAlpha = ga * 0.2 * I; ctx.fill();
    }
    ctx.globalAlpha = ga;
    glowU(ctx, c[0], c[1], (12 + 16 * I) * F.kp, L_HOT, 0.3 + 0.55 * I);
    glowU(ctx, c[0], c[1], (6 + 5 * I) * F.kp, L_WARM, 0.5 * I);
    ctx.restore();
  }
  // where the drill-maw tore away: a dark socket on the front plate with the furnace showing through
  function mawSocket(ctx, V, L) {
    const P = pose(ALONG_X, [MAW.x, MAW.y, 0]), F = frm(V, P, [0, 0, 0]);
    if (facing(F, 0, 0, 1) <= 0.01) return;
    const ring = (r, z) => { ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU, x = Math.cos(a) * r, y = Math.sin(a) * r; i ? ctx.lineTo(PX(F, x, y, z), PY(F, x, y, z)) : ctx.moveTo(PX(F, x, y, z), PY(F, x, y, z)); } ctx.closePath(); };
    ring(MAW.r - 3, -MAW.hl); ctx.fillStyle = C.st0; ctx.fill();
    ring(MAW.throat, -MAW.hl); ctx.fillStyle = '#3a160a'; ctx.fill();
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    glowU(ctx, PX(F, 0, 0, -MAW.hl), PY(F, 0, 0, -MAW.hl), MAW.throat * 1.5 * F.kp, L_HOLE, 0.55 * L.I);
    ctx.restore();
  }

  // ---- free parts (teeth, the drill-maw ring, spilled rocks, suit parts, debris) --------------------------
  // a ballistic flight in a ground view's body frame (y down, ground at y 0) that lands at rest height
  // `rest` above the ground and slides to a stop; returns [x, y, z, time in flight, time since landing].
  // Depth stays modest (the parts' own speeds keep them within about 60 units of the boss's plane), so a
  // part at rest lies on the arena's ground line as the boss's own near track does, never below it.
  function flight(c, v, g, a, rest) {
    const A = 0.5 * g, B = v[1], Cc = c[1] + rest;            // y(a) = c + v a + 0.5 g a^2; lands when y = -rest
    let aL = Infinity;
    if (g > 0) { const D = B * B - 4 * A * Cc; aL = D >= 0 ? Math.max(0, (-B + Math.sqrt(D)) / (2 * A)) : 0; }
    if (a <= aL) return [c[0] + v[0] * a, c[1] + v[1] * a + A * a * a, c[2] + v[2] * a, a, 0];
    const s = (1 - Math.exp(-(a - aL) * 5)) / 5 * 0.35;        // a short slide on landing
    return [c[0] + v[0] * (aL + s), -rest, c[2] + v[2] * (aL + s), aL + s * 0.5, a - aL];
  }
  // a free part's tumble: it spins through depth in flight and, once down, falls flat (its tilts ease to
  // the nearest half turn, or onto its side) in 0.35 s, a real 3D turn; p is flight()'s result
  const flatTo = (th, k, side) => lerp(th, side ? Math.round((th - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2 : Math.round(th / Math.PI) * Math.PI, k);
  function tumble(w, p, side) {
    const af = p[3];
    if (!(p[4] > 0)) return eul3(w[0] * af, w[1] * af, w[2] * af);
    const k = ease(p[4] / 0.35);
    return eul3(flatTo(w[0] * af, k, side), w[1] * af, flatTo(w[2] * af, k, false));
  }
  // a prism for a free part, drawn without canvas transforms: prism's own walls (o.noCap) and its plain cap
  // projected point by point (prism's no-art cap, the same fill and 0.9 px edge), so a tumbling part never
  // goes through the shared plane mapper and parts sort freely by depth
  function solid(ctx, F, prof, z0, z1, o) {
    prism(ctx, F, prof, z0, z1, o);
    const cz = F.N[8];
    if (Math.abs(cz) < 0.004) return;
    const side = cz > 0 ? 1 : -1, z = side > 0 ? z1 : z0, L = lit(F, 0, 0, side), col = shade(o.capMat || o.mat, L.v * (o.ao == null ? 1 : o.ao), L.r, 1);
    ctx.beginPath();
    for (let i = 0; i < prof.length; i += 2) { const x = PX(F, prof[i], prof[i + 1], z), y = PY(F, prof[i], prof[i + 1], z); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.lineJoin = 'round'; ctx.lineWidth = 0.9; ctx.strokeStyle = col; ctx.stroke();
  }
  const TOOTH_O = { mat: M_CHROME, capMat: M_CHROME, noCap: true };
  const TOOTH = [MAW.r - 3, -4.4, MAW.r + 6.5, -3.3, MAW.r + 8, -1.3, MAW.r + 8, 1.3, MAW.r + 6.5, 3.3, MAW.r - 3, 4.4];
  const TOOTH_CHIP = [MAW.r - 3, -4.4, MAW.r + 5, -3.3, MAW.r + 5, 3.3, MAW.r - 3, 4.4];
  // which teeth the pose still has (drawMaw's damage: 3 lost from stage 1, 7 from stage 2)
  const toothThere = (stage, i) => !((stage >= 1 && i === 3) || (stage >= 2 && i === 7));
  const TEETH_T0 = 1.25, TEETH_DT = 0.1, TEETH_ORDER = [0, 6, 2, 8, 4, 9, 5, 1, 7, 3];
  const MAW_T = 2.3, SPILL_T = 1.6, BLAST_T = 2.8;
  // the teeth that have left the maw by tau, as drawMaw's teethOff bit mask
  function teethGone(tau, red) {
    if (red) return 0;
    let m = 0;
    for (let j = 0; j < 10; j++) if (tau >= TEETH_T0 + j * TEETH_DT) m |= 1 << TEETH_ORDER[j];
    return m;
  }
  // free teeth as depth-keyed drawables (Vg: the ground view; spin: the drum's stopped angle)
  function freeTeeth(ctx, Vg, tau, spin, ext, stage, out) {
    const zf = MAW.hl + ext, PM = pose(ALONG_X, [MAW.x, MAW.y, 0]), cl = [MAW.r + 2.5, 0, zf + 0.3];
    for (let j = 0; j < 10; j++) {
      const i = TEETH_ORDER[j], t0 = TEETH_T0 + j * TEETH_DT;
      if (tau < t0 || !toothThere(stage, i)) continue;
      const a = tau - t0, Pt = poseMul(PM, rz3(spin + (i / 10) * TAU), [0, 0, 0]);
      const cb = ap3(Pt.R, cl[0], cl[1], cl[2]), c = [cb[0] + Pt.T[0], cb[1] + Pt.T[1], cb[2] + Pt.T[2]];
      const rd = ap3(Pt.R, 1, 0, 0), sp = 70 + 40 * hash(i, 3, 1);
      const v = [rd[0] * sp + 35, rd[1] * sp - 60 - 30 * hash(i, 4, 1), rd[2] * sp + (hash(i, 5, 1) - 0.4) * 80];
      const p = flight(c, v, 380, a, 3);
      const R = tumble([(hash(i, 6, 1) - 0.5) * 16, (hash(i, 7, 1) - 0.5) * 14, (hash(i, 8, 1) - 0.5) * 18], p, false);
      const P = flyPose(Pt, c, [p[0], p[1], p[2]], R), F = frm(Vg, P, cl);
      const chip = stage >= 2 && i === 5;
      out.push({ key: F.D, fn: () => solid(ctx, F, chip ? TOOTH_CHIP : TOOTH, zf - 3, zf + 3.6, TOOTH_O) });
    }
  }
  // the drill-maw ring: it shudders, pops forward off its mount, drops and rolls away toward the
  // viewer (its axis level, turning slowly as it rolls), then topples onto its face. The drum turns
  // about its own axis by the distance rolled (rolling, not sliding).
  function mawRing(ctx, Vg, tau, ext, heat, red, out, near) {
    const a = tau - MAW_T;
    if (a < 0) return;
    const zf = MAW.hl + ext, half = (zf + MAW.hl) / 2, c0 = [MAW.x + (zf - MAW.hl) / 2, MAW.y, 0];
    const drop = 0.42, R = MAW.r;
    let pos, rollD = 0, lean = 0, yawD = 0;
    if (a < drop) {
      const k = a / drop;
      pos = [c0[0] + 46 * eOut(k), lerp(c0[1], -R, k * k), c0[2] + near * 10 * k];
    } else {
      // it rolls off toward the viewer and curves forward as it turns (a rolling ring steers into its
      // lean), slows, and topples onto its back face up
      const b = a - drop, v0 = 95, d = 1.4, dist = v0 * coast(b, d), kap = 1.3 / (v0 * d / 2);
      rollD = dist; yawD = kap * dist;
      lean = (Math.PI / 2) * ease((b - 1.0) / 0.45);
      const hgt = R * Math.cos(lean) + half * Math.sin(lean);
      pos = [c0[0] + 46 + (1 - Math.cos(yawD)) / kap, -hgt, c0[2] + near * (10 + Math.sin(yawD) / kap)];
    }
    const Rr = mul3(ry3(-near * yawD), mul3(rz3(-lean), mul3(ALONG_X, rz3(-near * rollD / R + 1.1 * Math.min(a, drop)))));
    const P = { R: Rr, T: [0, 0, 0] }, cl = [0, 0, (zf - MAW.hl) / 2], cb = ap3(Rr, cl[0], cl[1], cl[2]);
    P.T = [pos[0] - cb[0], pos[1] - cb[1], pos[2] - cb[2]];
    const F = frm(Vg, P, cl);
    const st = { t: 0, red, heat: heat * (1 - ease((a - 0.4) / 1.2)), fierce: 1, spin: 0, stage: 0 };
    out.push({ key: F.D, fn: () => drawMaw(ctx, Vg, P, st, ext, 1023) });
    out.push({ key: F.D - 1e-3, fn: () => { const Fg = frm(Vg, pose(), [pos[0], 0, pos[2]]); shadowU(ctx, Fg, pos[0], 0, pos[2], R * 1.1, R * 0.7, 0.32 * c01(1 - Math.max(0, -pos[1] - R) / 60)); } });
  }
  // the hopper's rocks spill over its rim and tumble down (drawn as hopperDraw drew them, then free)
  const HOP_ROCKS = [[-53, -97, -9, 5.4], [-45, -99, 4, 6.4], [-36, -98, -4, 5.8], [-30, -97, 10, 4.2], [-42, -102, -1, 4.8], [-52, -98, 9, 4.4]];
  function spill(ctx, Vg, tau, out) {
    const a = tau - SPILL_T;
    if (a < 0) return;
    HOP_ROCKS.forEach((r, i) => {
      const ai = a - i * 0.05;
      if (ai < 0) { out.push({ key: frm(Vg, pose(), [r[0], r[1], r[2]]).D, fn: () => drawRock(ctx, frm(Vg, pose(), [r[0], r[1], r[2]]), [r[0], r[1], r[2]], r[3], eul3(i * 1.3, i * 0.7, i * 2.1), 10 + i, M_ROCK, 0) }); return; }
      const v = [-40 - 50 * hash(i, 1, 9), -60 - 40 * hash(i, 2, 9), (hash(i, 3, 9) - 0.5) * 110];
      const p = flight([r[0], r[1], r[2]], v, 300, ai, r[3] * 0.8), af = p[3];
      const R = mul3(eul3(4 * af * (hash(i, 4, 9) - 0.5), 5 * af, 3 * af * (hash(i, 5, 9) - 0.5)), eul3(i * 1.3, i * 0.7, i * 2.1));
      const F = frm(Vg, pose(), [p[0], p[1], p[2]]);
      out.push({ key: F.D, fn: () => drawRock(ctx, F, [p[0], p[1], p[2]], r[3], R, 10 + i, M_ROCK, 0) });
    });
  }

  // ---- the blast and its debris ----------------------------------------------------------------------------
  // body parts flung out through depth: [profile, z0, z1, mat, wmat, seat centre (lc), velocity, spin]
  const DEBRIS = [
    { prof: P_CAB, z0: -CAB_Z, z1: CAB_Z, mat: M_SHELL, c: [-4, -94, 0], v: [-50, -170, 30], w: [2.4, 3.0, -1.6], rest: 8 },
    { prof: P_BROW, z0: -BROW_Z, z1: BROW_Z, mat: M_SHELL, wmat: { 3: M_HAZ, 4: M_HAZ, 5: M_HAZ }, c: [44, -84, 0], v: [150, -170, 20], w: [-3, 1.6, 4], rest: 6 },
    { prof: P_HOPPER, z0: -HOP_Z, z1: HOP_Z, mat: M_STEEL, wmat: { 1: M_INNER }, c: [-44, -88, 0], v: [-160, -165, -25], w: [1.6, -2.6, 3], rest: 9 },
    { prof: P_TRACK, z0: TRK_Z0, z1: TRK_Z1, mat: M_TRACK, capMat: M_STEEL, c: [-6, -11, 32], v: [40, -150, 60], w: [1.2, 0.8, 2.2], near: true, rest: 12 },
    { prof: P_TRACK, z0: -TRK_Z1, z1: -TRK_Z0, mat: M_TRACK, capMat: M_STEEL, c: [-6, -11, -32], v: [-30, -140, -60], w: [-1, 1.2, -2], far: true, rest: 12 },
    { prof: P_JETS[0], z0: JET_Z0, z1: JET_Z1, mat: M_STEEL, c: [JETS[0], -36, 45], v: [-140, -160, 50], w: [3, 4, 2], near: true, rest: 9 },
    { prof: P_JETS[1], z0: JET_Z0, z1: JET_Z1, mat: M_STEEL, c: [JETS[1], -36, 45], v: [110, -170, 50], w: [-3, 3, 3], near: true, rest: 9 },
    { prof: P_JETS[0], z0: -JET_Z1, z1: -JET_Z0, mat: M_STEEL, c: [JETS[0], -36, -45], v: [-130, -160, -50], w: [2, -3, 3], far: true, rest: 9 },
    { prof: P_JETS[1], z0: -JET_Z1, z1: -JET_Z0, mat: M_STEEL, c: [JETS[1], -36, -45], v: [120, -150, -50], w: [3, 2, -3], far: true, rest: 9 },
  ];
  for (const d of DEBRIS) d.o = { mat: d.mat, capMat: d.capMat, wmat: d.wmat, ao: 0.6, noCap: true };
  const BLAST_C = [-6, -52, 0];
  // hull chunks (low-poly, in the shell, steel and hazard materials), built once
  const CHUNKS = Array.from({ length: 26 }, (_, i) => {
    const th = hash(i, 1, 11) * TAU, ph = (hash(i, 2, 11) - 0.5) * 2.2, sp = 110 + 120 * hash(i, 3, 11);
    const d = [Math.cos(th) * Math.cos(ph), -Math.abs(Math.sin(ph)) - 0.35, Math.sin(th) * Math.cos(ph)];
    return {
      c: [BLAST_C[0] + d[0] * 26, BLAST_C[1] + d[1] * 20, d[2] * 24], v: [d[0] * sp, d[1] * sp * 0.65, d[2] * sp * 0.25], R: 3.5 + 5 * hash(i, 4, 11),
      w: [(hash(i, 5, 11) - 0.5) * 12, (hash(i, 6, 11) - 0.5) * 12, (hash(i, 7, 11) - 0.5) * 12], mt: i % 5 === 4 ? M_HAZ : i % 3 === 2 ? M_STEEL : M_SHELL, seed: 40 + i, hot: i % 4 === 0,
    };
  });
  // the fireball, in the boss's own oranges (never white): lumpy fire puffs over a screen glow, grows
  // out of the core 2.8-3.0 s, burns down into smoke that rises a little 3.0-4.0 s; returns particles
  function fireball(ctx, x, y, R, tau, q, red) {
    const a = tau - BLAST_T;
    if (a < 0) return 0;
    const grow = eOut(a / 0.2), burn = 1 - ease((a - 0.25) / 0.65), smoke = ease((a - 0.3) / 0.5) * (1 - ease((a - 0.7) / 0.5));
    const r = R * (0.3 + 0.7 * grow) * (1 + 0.12 * ease((a - 0.2) / 0.8)), lift = R * 0.25 * ease((a - 0.25) / 0.95);
    let n = 0;
    if (red) {
      // the soft bloom: light swells in the core and fades where the boss stood
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      glowU(ctx, x, y, R * 0.55, L_HOT, 0.62 * bump(a, 0, 0.8));
      glowU(ctx, x, y, R * 0.3, L_WARM, 0.45 * bump(a, 0, 0.7));
      ctx.restore();
      return 0;
    }
    const nS = nq(9, q), nF = nq(12, q);
    if (smoke > 0.01) { for (let i = 0; i < nS; i++) { const an = (i / Math.max(1, nS)) * TAU + 0.4; lump(ctx, x + Math.cos(an) * r * 0.5, y - lift + Math.sin(an) * r * 0.36 - r * 0.15, r * (0.42 + 0.12 * hash(i, 2, 13)), 70 + i, i % 2 ? COL_F.smoke : COL_F.smokeL, 0.75 * smoke); } n += tal(nS); }
    if (burn > 0.01) {
      const layers = [[1.0, 0, 0.86], [0.78, 1, 0.92], [0.56, 2, 0.95], [0.36, 3, 0.95], [0.18, 4, 0.9]];
      for (const [f, ci, al] of layers) {
        const rr = r * f, col = COL_F.fire[ci];
        for (let i = 0; i < nF; i++) { const an = (i / Math.max(1, nF)) * TAU + ci * 0.7 + a * 0.6; const off = rr * 0.42; lump(ctx, x + Math.cos(an) * off, y - lift * f + Math.sin(an) * off * 0.8, rr * (0.55 + 0.15 * hash(i, ci, 14)), 80 + i + ci * 13, col, al * burn * (ci >= 3 ? burn : 1)); }
        lump(ctx, x, y - lift * f, rr * 0.7, 90 + ci, col, al * burn);
      }
      n += tal(nF, layers.length);
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      glowU(ctx, x, y - lift * 0.5, r * 1.6, L_EMB, 0.42 * burn);
      ctx.restore();
    }
    return n;
  }
  // the regolith ring: dust thrown out along the ground that rises and hangs in the low gravity, the
  // far half behind the blast and the near half in front (half: -1 far, 1 near); returns particles
  function regolithRing(ctx, Vg, cx, tau, R1, q, half, red) {
    const a = tau - (BLAST_T + 0.05);
    if (a < 0 || red) return 0;
    const k = eOut(a / 0.9), rr = lerp(20, R1, k), hgt = 22 * eOut(a / 0.6) + 6 * ease((a - 0.6) / 0.6), fade = 1 - ease((a - 0.55) / 0.6);
    if (fade <= 0.01) return 0;
    const N = nq(30, q), Fc = frm(Vg, pose(), [cx, 0, 0]);
    for (let i = 0; i < N; i++) {
      const th = (i / N) * TAU + hash(i, 1, 15) * 0.2, x = cx + Math.cos(th) * rr, z = Math.sin(th) * rr;
      const F = frm(Vg, pose(), [x, -hgt, z]);
      if ((F.D >= Fc.D ? 1 : -1) !== half) continue;
      const px = PX(F, x, -hgt, z), py = PY(F, x, -hgt, z), rad = (8 + 7 * hash(i, 2, 15)) * (0.7 + 0.5 * k) * F.kp;
      lump(ctx, px, py, rad, 100 + i, i % 3 ? COL_F.dust : COL_F.dustL, 0.5 * fade);
      if (FXON && i % 3 === 0) { const ch = Math.max(1.5, 2.2 * F.kp), ga = ctx.globalAlpha; ctx.globalAlpha = ga * 0.85 * fade; ctx.fillStyle = ROCKC[i % 4]; ctx.fillRect(Math.round(px - ch / 2), Math.round(py - rad * (1.3 + hash(i, 3, 15))), Math.round(ch), Math.round(ch)); ctx.globalAlpha = ga; }
    }
    return tal(N);
  }
  // everything the blast throws: parts, chunks, the ring and the fireball, sorted by depth
  function blastScene(ctx, Vg, G, tau, H, q, red, mega, near) {
    let n = 0;
    const a = tau - BLAST_T, items = [], kb = mega ? 1.25 : 1;
    const ctr = pt3(Vg, BLAST_C[0], BLAST_C[1], BLAST_C[2]);
    if (a >= 0 && !red) {
      // scorched ground under the blast
      items.push({ key: -1e8, fn: () => { n += regolithRing(ctx, Vg, BLAST_C[0], tau, (mega ? 330 : 250), q, -1, red); } });
      for (const d of DEBRIS) {
        const v = [d.v[0] * kb, d.v[1] * (mega ? 1.1 : 1), d.v[2] * (d.near ? near : d.far ? near : 1) * kb], c = [d.c[0], d.c[1], d.near || d.far ? d.c[2] * near : d.c[2]];
        const p = flight(c, v, 600, a, d.rest);
        const R = tumble(d.w, p, false);
        const P = flyPose(pose(), c, [p[0], p[1], p[2]], R), F = frm(Vg, P, c);
        const z0 = d.near || d.far ? (near > 0 ? d.z0 : -d.z1) : d.z0, z1 = d.near || d.far ? (near > 0 ? d.z1 : -d.z0) : d.z1;
        items.push({ key: F.D, fn: () => solid(ctx, F, d.prof, z0, z1, d.o) });
      }
      const nC = nq(mega ? 26 : 18, q);
      for (let i = 0; i < nC; i++) {
        const ch = CHUNKS[i], c = ch.c, v = [ch.v[0] * kb, ch.v[1], ch.v[2] * kb];
        const p = flight(c, v, 600, a, ch.R * 0.8), af = p[3];
        const F = frm(Vg, pose(), [p[0], p[1], p[2]]), Rr = eul3(ch.w[0] * af, ch.w[1] * af, ch.w[2] * af);
        items.push({ key: F.D, fn: () => {
          drawRock(ctx, F, [p[0], p[1], p[2]], ch.R * (mega ? 1.2 : 1), Rr, ch.seed, ch.mt, 0);
          if (ch.hot) { const e = 1 - ease((a - 0.2) / 1.0); if (e > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glowU(ctx, PX(F, p[0], p[1], p[2]), PY(F, p[0], p[1], p[2]), ch.R * 2.4 * F.kp, L_EMB, 0.5 * e); ctx.restore(); } }
        } });
      }
      n += tal(nC);
      // sparks and chips out of the blast
      items.push({ key: ctr[3] + 0.5, fn: () => {
        n += sparksA(ctx, ctr[0], ctr[1], a, 7, nq(mega ? 30 : 22, q), H * 2.4, 0.7, -Math.PI / 2, 5.6, H * 1.2, Math.max(1.2, H * 0.012));
        n += chipsA(ctx, G, ctr[0], ctr[1], a, 9, nq(mega ? 24 : 18, q), H * 1.9, 1.1, -Math.PI / 2, 3.4, H * 1.5, Math.max(2, H * 0.03));
      } });
      items.push({ key: ctr[3], fn: () => { n += fireball(ctx, ctr[0], ctr[1], H * (mega ? 1.05 : 0.9), tau, q, red); } });
      items.push({ key: 1e8, fn: () => { n += regolithRing(ctx, Vg, BLAST_C[0], tau, (mega ? 330 : 250), q, 1, red); } });
    } else if (a >= 0) {
      items.push({ key: ctr[3], fn: () => { n += fireball(ctx, ctr[0], ctr[1], H * (mega ? 1.05 : 0.9), tau, q, red); } });
    }
    return { items, count: () => n };
  }

  // ---- the boss's own body through the finale -----------------------------------------------------------------
  const SLACK = [96, -14, 0.6];                  // the arms hang loose, buckets down: the reactor has it now
  const OVER_VIS = [255, 150, 60];               // the visor and eyes go reactor-orange
  const TREMOR_MEGA = 15;
  function finBody(s, tau, red, mega) {
    const sp = mega ? primeState(s) : s, H = bodyH(s, mega), st0 = stateOf(sp, H), b = Object.assign({}, sp);
    const act = s.act || 'idle', rate = ANIM_RATE[act] || 1.1, mul = s.spin || 1;
    b.spinAngle = spinBase(s) + rate * mul * coast(tau, 0.8);          // the drill winds down and stops
    b.roll = rollBase(s) + rollRate(s) * coast(tau, 0.4);               // the tracks coast to a halt
    b.heat = lerp(st0.heat, 1, ease(tau / 1.1));
    // reduced motion: the pose holds where it is (it fades out there); otherwise an airborne boss drops
    const hold = red ? 0 : 1;
    b.jets = st0.jets * (1 - hold * ease(tau / 0.45));
    b.alt = (s.alt || 0) * (1 - hold * eIn(tau / 0.45));
    b.depth = (s.depth || 0) * (1 - hold * ease(tau / 0.6));
    // time slows as it locks up (its smoke and fires creep on); reduced motion holds it still
    if (!red) b.t = (s.t || 0) + 0.35 * tau;
    // the stagger rocks it back on its tracks; the mega's is over before its suit starts to come off
    // (0.3 s), so a part leaving its seat starts exactly where it sat
    const stag = red ? 0 : 1, sd = mega ? 0.28 : 0.6;
    b.pitch = (s.pitch || 0) * (1 - hold * ease(tau / sd)) - 0.09 * stag * bump(tau, 0, sd) + 0.05 * stag * ease((tau - MAW_T - 0.05) / 0.3);
    b.bank = (s.bank || 0) * (1 - hold * ease(tau / sd)) + 0.035 * stag * Math.sin(tau * 10) * Math.exp(-tau * (mega ? 9 : 4)) * (tau < sd ? 1 : 0);
    b.squash = (s.squash || 0) * (1 - hold * ease(tau / 0.25)) + stag * (0.22 * bump(tau, 0.04, mega ? 0.26 : 0.4) + 0.1 * ease((tau - MAW_T - 0.05) / 0.3));
    // the overload's tremor. The mega's is slower (2.4 Hz, not 7.5): at its size the shake walks the hull's hazard stripes
    // across a 12 px block of the page about 8 times a second, over the comfort rule's 3 (fflash-fin.mjs)
    if (!red) b.pitch += 0.006 * Math.sin(tau * (mega ? TREMOR_MEGA : 47)) * c01((tau - 0.4) / 0.4);
    const arms0 = Array.isArray(sp.arms) ? sp.arms : actPose(sp);
    b.arms = red ? arms0.slice() : mixPose(mixPose(arms0, POSE.rest, ease(tau / 0.7)), SLACK, ease((tau - 1.3) / 0.9));
    const spread0 = sp.spread || 0;
    b.spread = red ? spread0 : lerp(spread0, Math.max(spread0, 0.75), ease((tau - 1.4) / 0.8));
    b.vent = lerp(s.vent || 0, 1, ease((tau - 0.1) / 0.7));
    const brow0 = sp.browLift || 0;
    b.browLift = red ? brow0 : clamp(lerp(brow0, 0.85, ease((tau - 1.7) / 0.35)) + 0.12 * Math.sin((tau - 1.7) * 14) * bump(tau, 1.7, 2.6), 0, 1);
    b.visCol = mixRGB(sp.visCol || VISOR[st0.ph], OVER_VIS, ease((tau - 0.2) / 0.8));
    b.teethOff = teethGone(tau, red);
    if (!red && tau >= MAW_T) b.mawOff = true;
    if (!red && !mega && tau >= SPILL_T) b.hopperEmpty = true;
    // the body goes inside the fireball (normal) or fades where it stands (reduced)
    b.alpha = red ? 1 - ease((tau - BLAST_T - 0.05) / 0.75) : 1 - ease((tau - BLAST_T - 0.04) / 0.12);
    return { b, H, st0 };
  }
  // light state for the slots
  function finLight(tau, red, b) {
    // (PH) the first glow fades in over 0.15 s, so the frame just after k = 0 is draw(s) (it lit at 0.15 at once)
    const I = Math.min(1.25, 0.15 * ease(tau / 0.15) + 0.85 * ease((tau - 0.15) / 0.9) + 0.25 * ease((tau - 1.2) / 1.2));
    return {
      I, red, browLift: b.browLift || 0, mawOff: !!b.mawOff,
      cracks: tau >= 1.2 ? (cr) => (red ? ease((tau - cr.t0) / 0.5) : ease((tau - cr.t0) / 0.45)) : null, crackI: 0.6 + 0.4 * ease((tau - 1.2) / 1.0),
    };
  }

  // ---- the mega's suit coming off (reverse fusion order) ------------------------------------------------------
  const SUIT_OFF = { helm: 0.3, mast: 0.5, crown: 0.7, gauntP: 0.9, gauntM: 0.98, blade: 1.1, podP: 1.3, podM: 1.38 };
  // each part flies out away from the body (the front parts forward, the pods and the mast back) so it
  // comes down clear of the boss, then falls flat (the mast onto its side, the crown onto its edge like the
  // drill-maw ring) at rest height `rest` (its half height lying that way)
  const SUIT_FLY = {
    helm: { v: [-50, -190, 10], w: [2, 3, -1.5], size: 40, rest: 12 }, mast: { v: [-80, -170, -10], w: [-2.5, 1.5, 3], size: 30, rest: 8, side: true },
    crown: { v: [90, -140, 10], w: [3, -2, 2.5], size: 45, rest: 34 }, gauntP: { v: [70, -130, 20], w: [2.5, 3, 2], size: 40, rest: 14 },
    gauntM: { v: [60, -120, -20], w: [-2, 2.5, -3], size: 40, rest: 14 }, blade: { v: [110, -100, 10], w: [1.5, -2, 3], size: 55, rest: 14 },
    podP: { v: [-130, -120, 10], w: [1.2, 0.8, 2], size: 60, rest: 16 }, podM: { v: [-90, -110, -10], w: [-1, 1.2, -2], size: 60, rest: 16 },
  };
  // where every suit part is at tau: seated (power seams heating to orange as it lets go), or flying
  // off (normal) / fading where it sits (reduced); g: the arm geometry for the gauntlets' seats.
  // The overload drains the suit's violet power in the first 0.45 s (the fusion's own power ramp, run
  // down): violet seam light screened over the brightly lit shell, and the reactor's orange over it,
  // would otherwise reach near-white (the comfort rule), and each part's seams then heat orange alone.
  const SUIT_DRAIN = 0.45;
  function suitOff(tau, red, g, crownSpin, gAt) {
    const S = seatedSuit(1), drain = 1 - ease(tau / SUIT_DRAIN);
    for (const name of SUIT_PARTS) {
      const A = S[name], t0 = SUIT_OFF[name], a = tau - t0;
      A.heat = c01((tau - (t0 - 0.25)) / 0.25) * (a > 0 ? Math.exp(-a * 2.5) : 1);
      A.power = drain * (1 - c01((tau - (t0 - 0.25)) / 0.3));
      if (name === 'crown') A.spin = crownSpin;
      if (a < 0) continue;
      if (red) { A.alpha = 1 - ease(a / 0.3); if (A.alpha <= 0.01) A.mode = 'off'; continue; }
      let c;
      if (name === 'gauntP' || name === 'gauntM') {
        // a gauntlet leaves from where its forearm was at that moment, and flies on from there
        A.g = gAt ? gAt(t0) : g;
        const G = A.g.arms[name === 'gauntP' ? 1 : -1], sc = ap3(G.PS.R, 0, 0, G.fl * 0.5);
        c = [sc[0] + G.PS.T[0], sc[1] + G.PS.T[1], sc[2] + G.PS.T[2]];
      }
      else if (name === 'crown') c = [MAW.x + MAW.hl + g.ext + 1, MAW.y, 0];
      else c = CENTRE[name];
      const f = SUIT_FLY[name], p = flight(c, f.v, 360, a, f.rest);
      A.mode = 'free'; A.clamp = 0; A.c = c; A.pos = [p[0], p[1], p[2]];
      A.P = flyPose(pose(), c, A.pos, tumble(f.w, p, !!f.side));
    }
    return S;
  }
  // makeSuit with alpha (reduced fades) and the light slots pushed under the parts
  function finSuit(ctx, V, st, S, g, light) {
    const near = V.near;
    const slotOf = { podP: near > 0 ? 'near-low' : 'far-low', podM: near > 0 ? 'far-low' : 'near-low', mast: 'after-hopper', helm: 'after-cab', crown: 'after-maw', blade: 'after-maw' };
    const withA = (A, fn) => () => { if (A.alpha != null && A.alpha < 1) { ctx.save(); ctx.globalAlpha *= A.alpha; try { fn(); } finally { ctx.restore(); } } else fn(); };
    return {
      // the base jets stay hidden while either pod is still on and unfaded (as in the approved form); the
      // moment the last pod leaves, or the pods start to fade (reduced motion), they show
      noJets: !!S && (S.podP.mode === 'slot' || S.podM.mode === 'slot') && !(S.podP.alpha < 1) && !(S.podM.alpha < 1),
      slot(name, list) {
        if (light) light(name, list);
        if (!S) return;
        for (const k of ['blade', 'crown', 'podP', 'podM', 'mast', 'helm']) {
          if (slotOf[k] !== name || S[k].mode !== 'slot') continue;
          list.push({ name: k, fn: withA(S[k], () => drawSuitPart(ctx, V, st, k, S[k], g)) });
        }
      },
      arm: S ? (sgn) => {
        const k = sgn > 0 ? 'gauntP' : 'gauntM', A = S[k];
        if (A.mode !== 'slot') return null;
        return { hideBucket: true, items: () => [[0, 4, withA(A, () => drawSuitPart(ctx, V, st, k, Object.assign({}, A, { ao: 0.74 + 0.26 * c01((sgn * Math.cos(V.yaw) + 1) / 2) }), g))]] };
      } : null,
    };
  }
  function suitFree(ctx, Vg, st, S, g, out) {
    if (!S) return;
    for (const k of SUIT_PARTS) {
      const A = S[k];
      if (A.mode !== 'free') continue;
      const F = frm(Vg, pose(), A.pos), sz = SUIT_FLY[k].size;
      out.push({ key: F.D - 1e-3, fn: () => { const hg = Math.max(0, -A.pos[1]), Fg = frm(Vg, pose(), [A.pos[0], 0, A.pos[2]]); shadowU(ctx, Fg, A.pos[0] + hg * 0.15, 0, A.pos[2], sz * (1 + hg / 220), sz * 0.62 * (1 + hg / 220), 0.34 / (1 + hg / 90)); } });
      out.push({ key: F.D, fn: () => drawSuitPart(ctx, Vg, st, k, A, A.g || g) });
    }
  }

  // ---- THE VICTORY FINALE ------------------------------------------------------------------------------------
  function finale(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k), mega = !!s.mega;
    if (kk === 0) { if (mega) drawPrime(ctx, s, {}); else drawBoss(ctx, s, {}); return { particles: 0 }; }
    const tau = kk * 4, red = !!s.reduced, q = qOf(s);
    const { b, H } = finBody(s, tau, red, mega);
    const Vg = groundView(b, H), near = Vg.near, ext = b.mawExt || 0;
    const L = finLight(tau, red, b);
    const crownSpin = -(s.t || 0) * (red ? 0.5 : 1.3) * (s.crownRate || 1) - (red ? 0.5 : 1.3) * (s.crownRate || 1) * coast(tau, 0.8);
    let n = 0;
    // the body's own state (the drum's stopped angle, for the teeth leaving it) and, for the mega, its suit
    const stB = stateOf(b, H);
    const geomAt = (t) => { const fb = finBody(s, t, red, true).b; return suitGeom(fb, viewOf(fb, H), stateOf(fb, H)); };
    const g = mega ? suitGeom(b, viewOf(b, H), stB) : null;
    const S = mega ? suitOff(tau, red, g, crownSpin, geomAt) : null;
    if (S) { S.mast.aim = c01(s.charge || 0); S.mast.charge = c01(s.charge || 0); }
    // the scorch the blast leaves on the ground, under everything (the body still standing over it)
    if (tau >= BLAST_T && FXON) {
      const a = tau - BLAST_T, kb = mega ? 1.25 : 1, Fg = frm(Vg, pose(), [BLAST_C[0], 0, 0]);
      const rx = red ? 60 : 78 * kb, rz = red ? 38 : 52 * kb, al = red ? 0.45 * ease(a / 0.6) : 0.55 * ease(a / 0.3);
      groundEllipse(ctx, Fg, BLAST_C[0], 0, 0, rx, rz, (g2) => { g2.beginPath(); g2.arc(0, 0, 1, 0, TAU); g2.globalAlpha *= al; g2.fillStyle = COL_F.soot; g2.fill(); });
    }
    // The free parts are drawn at the caller's alpha, never the body's: drawBoss sets the body's own alpha
    // before it draws its rig list and these extras, and the body fades out inside the fireball 2.84-2.96 s
    // while what flew off it (the drill-maw ring a body height and more from the blast) stays in full view.
    const ga0 = ctx.globalAlpha;
    const free = (st, out) => {
      if (!FREEON) return out;
      if (!red) { freeTeeth(ctx, Vg, tau, stB.spin, ext, stB.stage, out); mawRing(ctx, Vg, tau, ext, 1, red, out, near); if (!mega) spill(ctx, Vg, tau, out); }
      suitFree(ctx, Vg, st, S, g, out);
      for (const it of out) { const f = it.fn; it.fn = () => { ctx.save(); ctx.globalAlpha = ga0; try { f(); } finally { ctx.restore(); } }; }
      return out;
    };
    if (b.alpha > 0.003) {
      drawBoss(ctx, b, { H, suitFn: (V, st) => finSuit(ctx, V, st, S, g, lightSlots(ctx, V, st, L)), extrasFn: (V, st) => free(st, []) });
    } else {
      // after the blast the body is gone: what flew before keeps flying, in the same ground frame
      const out = free(stB, []);
      out.sort((p, q2) => p.key - q2.key);
      for (const it of out) it.fn();
    }
    // tooth launch sparks, at the rim as each one goes
    if (!red) {
      const Fm = pt3(Vg, MAW.x + MAW.hl + ext, MAW.y, 0);
      for (let j = 0; j < 10; j++) n += sparksA(ctx, Fm[0], Fm[1], tau - (TEETH_T0 + j * TEETH_DT), 20 + j, nq(6, q), H * 0.9, 0.35, -Math.PI / 2 + (hash(j, 1, 21) - 0.5) * 2, 1.4, H * 1.5, Math.max(1, H * 0.01));
      n += sparksA(ctx, Fm[0], Fm[1], tau - MAW_T, 31, nq(14, q), H * 1.2, 0.5, -Math.PI / 2, 3.2, H * 1.4, Math.max(1.1, H * 0.012));
    }
    // the blast, its debris and the ring
    if (tau >= BLAST_T && FXON) {
      const bs = blastScene(ctx, Vg, groundOf(s), tau, H, q, red, mega, near);
      bs.items.sort((p, q2) => p.key - q2.key);
      for (const it of bs.items) it.fn();
      n += bs.count();
      if (red) {
        // a scorch where it stood and a little smoke that thickens and thins in place
        const a = tau - BLAST_T;
        const c = pt3(Vg, BLAST_C[0], BLAST_C[1], 0), nS = nq(5, q), al = 0.55 * bump(a, 0.1, 1.2);
        if (al > 0.01) { for (let i = 0; i < nS; i++) lump(ctx, c[0] + (i - (nS - 1) / 2) * H * 0.14, c[1] + H * 0.05 - i % 2 * H * 0.08, H * 0.13, 120 + i, COL_F.smoke, al); n += tal(nS); }
      }
    }
    return { particles: n };
  }

  // ---- THE ENTRANCE -------------------------------------------------------------------------------------------------
  // It comes down out of the sky on its jump-jets with its arms raised, turning into its facing as it
  // drops, retro-burns, lands in a crouch at 2.1 s in a burst of regolith, and settles into the pose.
  const TD = 2.1;
  // the jets' thrust on the way down: the approved plume's hot root, screened over the lit shell above it,
  // reaches near-white as the boss turns in (15 px in a frame at full thrust, over the approved views' 14)
  const ENT_JETS = 0.8;
  // (PH) the touchdown squash decays to exactly 0 at 3.0 s, so the last frame meets draw(s) (it was 0.6% of H short)
  const LAND_E = Math.exp(-(3 - TD) * 5);
  function entrance(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k);
    if (kk === 1) { drawBoss(ctx, s, {}); return { particles: 0 }; }
    const tau = kk * 3, red = !!s.reduced, q = qOf(s), H = heightPx(s), b = Object.assign({}, s);
    const st1 = stateOf(s, H), act = s.act || 'idle';
    b.t = (s.t || 0) + (tau - 3);
    b.spinAngle = spinBase(s) - (3 - tau) * (ANIM_RATE[act] || 1.1) * (s.spin || 1);   // the drill keeps its own turn
    b.roll = rollBase(s) - rollRate(s) * (3 - Math.max(tau, TD));
    if (red) {
      b.alpha = ease(tau / 2.7);
      drawBoss(ctx, b, {});
      return { particles: 0 };
    }
    const u = c01(tau / TD), air = tau < TD;
    const A0 = H * 2.7;
    b.alt = air ? A0 * (1 - u) * (1 - 0.65 * u) + (s.alt || 0) * u : (s.alt || 0);
    const face = Math.cos(yawOf(s)) >= 0 ? 1 : -1;
    b.x = s.x - face * H * 0.3 * (1 - u) * (1 - u);
    b.yaw = yawOf(s) - (s.orbit || 0) + face * 0.45 * (1 - eOut(u));
    b.pitch = (s.pitch || 0) + 0.07 * (1 - u) * (air ? 1 : 0);
    b.bank = (s.bank || 0) + 0.05 * Math.sin(tau * 2.3) * (1 - u);
    b.jets = air ? (tau < 1.5 ? ENT_JETS : lerp(ENT_JETS, 0.4, (tau - 1.5) / (TD - 1.5))) : st1.jets * ease((tau - TD) / 0.6) + 0.4 * (1 - ease((tau - TD) / 0.25));
    const land = tau - TD;
    b.squash = (s.squash || 0) + (land >= 0 ? 0.55 * (Math.exp(-land * 5) - LAND_E) / (1 - LAND_E) * (1 - Math.exp(-land * 30)) : 0);
    const armsEnd = Array.isArray(s.arms) ? s.arms : actPose(s);
    b.arms = air ? mixPose(POSE.raise, POSE.spread, ease(u)) : mixPose(mixPose(POSE.spread, POSE.rest, ease(land / 0.25)), armsEnd, ease((land - 0.2) / 0.6));
    if (air) b.act = 'fly';
    drawBoss(ctx, b, {});
    // regolith: the jets scour the ground as it comes in, the touchdown throws a ring of dust and chips
    let n = 0;
    const G = groundOf(s), gx = s.x, gy = G(gx);
    if (tau > 1.2) for (let j = 0; j < 6; j++) { const t0 = 1.2 + j * 0.15; n += dustA(ctx, gx + (j % 2 ? 1 : -1) * H * 0.3, gy, tau - t0, 300 + j, nq(4, q), H * 0.9, H * 0.18, 0.7, H * 0.08, H * 0.22, COL_F.dust, 0.5 * c01((tau - 1.2) / 0.5)); }
    n += dustA(ctx, gx, gy, land, 320, nq(10, q), H * 1.3, H * 0.3, 0.85, H * 0.1, H * 0.3, COL_F.dust, 0.6);
    n += chipsA(ctx, G, gx, gy - 2, land, 330, nq(14, q), H * 1.4, 0.75, -Math.PI / 2, 2.6, H * 2.6, Math.max(2, H * 0.03));
    return { particles: n };
  }

  // ---- THE ESCAPE -----------------------------------------------------------------------------------------------------
  // It drops to the ground if it was airborne, tucks its arms, revs the drill, noses down into the
  // regolith and corkscrews under (the eruption's dive, slower), leaving a mound. Normal and mega.
  const ESC_POWER = 0.4;
  function escape(ctx, s, k) {
    if (!ctx || !s) return { particles: 0 };
    fxRead();
    const kk = kOf(k), mega = !!s.mega;
    if (kk === 0) { if (mega) drawPrime(ctx, s, {}); else drawBoss(ctx, s, {}); return { particles: 0 }; }
    const tau = kk * 3, red = !!s.reduced, q = qOf(s), H = bodyH(s, mega);
    if (red) {
      const b = Object.assign({}, s, { alpha: 1 - ease(tau / 2.7) });
      if (b.alpha > 0.003) { if (mega) drawPrime(ctx, b, {}); else drawBoss(ctx, b, {}); }
      return { particles: 0 };
    }
    const sp = mega ? primeState(s) : s, st0 = stateOf(sp, H), b = Object.assign({}, sp);
    const act = s.act || 'idle', rate = ANIM_RATE[act] || 1.1, mul = s.spin || 1;
    const rev = (x) => rate * mul * x + (12 - rate * mul) * (Math.max(0, Math.min(x, 1.0) - 0.4) ** 2 / 1.2 + Math.max(0, x - 1.0));
    b.t = (s.t || 0) + tau;
    b.spinAngle = spinBase(s) + rev(tau);
    b.roll = rollBase(s) + rollRate(s) * coast(tau, 0.4) + 22 * Math.max(0, tau - 0.7);
    const alt0 = s.alt || 0, burrow0 = c01(s.burrow || 0);
    b.alt = alt0 * (1 - eIn(tau / 0.45));
    b.depth = (s.depth || 0) * (1 - ease(tau / 0.5));
    b.bank = (s.bank || 0) * (1 - ease(tau / 0.5));
    b.jets = st0.jets * (1 - ease(tau / 0.45));
    b.heat = lerp(st0.heat, 0.9, ease((tau - 0.4) / 0.6));
    b.squash = (s.squash || 0) * (1 - ease(tau / 0.3)) + (alt0 > 0 ? 0.3 * bump(tau, 0.4, 0.8) : 0);
    b.vent = (s.vent || 0) * (1 - ease(tau / 0.4));
    b.pitch = (s.pitch || 0) * (1 - ease(tau / 0.5)) + 0.3 * ease((tau - 0.6) / 0.5) + 0.65 * eIn((tau - 1.1) / 1.2);
    const face = Math.cos(yawOf(s)) >= 0 ? 1 : -1;
    b.yaw = yawOf(s) - (s.orbit || 0) + face * 0.5 * ease((tau - 1.1) / 1.4);
    b.burrow = Math.max(burrow0, eIn((tau - 1.1) / 1.5));
    const arms0 = Array.isArray(sp.arms) ? sp.arms : actPose(sp);
    b.arms = mixPose(arms0, POSE.tuck, ease((tau - 0.15) / 0.6));
    if (mega) b.spread = lerp(sp.spread || 0, 0.3, ease((tau - 0.15) / 0.6));
    const G = groundOf(s);
    if (typeof s.groundAt !== 'function') b.groundAt = G;
    let n = 0;
    const vis = 1 - burrow0;
    // the dig point, under the maw as it noses into the ground
    const dx = s.x + face * H * 0.42, dy = G(dx);
    // the mega's suit puts its power into the drill from the first frame (its violet seams dim to
    // ESC_POWER over 0.7 s): the seams screened over the shell the dive tips into the key light would
    // otherwise reach near-white (the comfort rule)
    // (PH) a boss already under (burrow0 >= 0.999) keeps what draw(s) shows of it (a few pixels at the ground line)
    // and fades it out over 0.5 s, so the frame just after k = 0 is draw(s) (it vanished at once)
    const under = burrow0 >= 0.999;
    if (under) b.alpha = (s.alpha == null ? 1 : c01(s.alpha)) * (1 - ease(tau / 0.5));
    if (b.burrow < 0.999 || (under && b.alpha > 0.003)) { if (mega) drawPrime(ctx, b, { S: seatedSuit(1 - (1 - ESC_POWER) * ease(tau / 0.7)) }); else drawBoss(ctx, b, {}); }
    if (vis > 0.01) {
      ctx.save(); ctx.globalAlpha = vis;
      // the mound grows round the hole as it goes under, then the dust settles
      moundA(ctx, G, dx - face * H * 0.15, H, ease((tau - 1.3) / 1.1), face, tau);
      // sparks where the teeth meet the rock, then regolith thrown back over its shoulders
      n += sparksA(ctx, dx, dy - H * 0.05, tau - 0.75, 400, nq(10, q), H * 1.1, 0.4, -Math.PI / 2 - face * 0.7, 1.6, H * 1.8, Math.max(1, H * 0.011));
      for (let j = 0; j < 12; j++) {
        const t0 = 0.85 + j * 0.15;
        n += chipsA(ctx, G, dx, dy - 2, tau - t0, 410 + j, nq(8, q), H * 1.5, 0.55, -Math.PI / 2 - face * 0.6, 1.3, H * 3, Math.max(2, H * 0.028));
        n += dustA(ctx, dx - face * H * 0.1, dy, tau - t0, 440 + j, nq(3, q), H * 0.5, H * 0.45, 0.9, H * 0.07, H * 0.2, COL_F.dust, 0.5);
      }
      ctx.restore();
    }
    return { particles: n };
  }
  // the mound of broken regolith it leaves (burrowMound's look), grown by m (0..1)
  function moundA(ctx, G, x, H, m, face, tau) {
    if (m <= 0.01) return;
    const mw = H * 0.5 * (0.6 + 0.4 * m), mh = H * 0.13 * m, gy = G(x);
    poly(ctx, C.rock3, [x - mw, gy + 1, x - mw * 0.5, gy - mh * 0.7, x - mw * 0.1, gy - mh, x + mw * 0.4, gy - mh * 0.8, x + mw, gy + 1]);
    poly(ctx, C.rock2, [x - mw * 0.5, gy - mh * 0.7, x - mw * 0.1, gy - mh, x + mw * 0.4, gy - mh * 0.8, x + mw * 0.2, gy - mh * 0.55, x - mw * 0.3, gy - mh * 0.5]);
    for (const [ox, sz] of [[-0.62, 0.22], [0.55, 0.18], [0.1, 0.26]]) box(ctx, C.rock1, x + mw * ox, gy - mh * 0.95 - sz * mh * 0.6, sz * mw * 0.5, sz * mw * 0.35);
    // the hole still glows from the drill while it is fresh
    const hot = 1 - ease((tau - 2.4) / 0.6);
    if (hot > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glowU(ctx, x + face * mw * 0.1, gy - mh * 0.4, mw * 0.8, L_HOLE, 0.22 * hot * m); ctx.restore(); }
  }

  // ---- beats, lengths and the camera's reach -------------------------------------------------------------------------------
  const finaleBeats = [
    { t: 0, label: 'Inner glow', line: 'The final blow lands. Cratermaw staggers and locks up as its reactor overloads and light pours out of it.' },
    { t: 1.2, label: 'Break-up', line: 'Cracks split its plating, the drill teeth shoot out one by one and the drill-maw tears free and rolls away.' },
    { t: 2.8, label: 'Final explosion', flash: 0.35, shake: 14, line: 'The reactor goes up in one huge orange blast that throws a ring of moon dust.' },
    { t: 3.3, label: 'Debris settles', line: 'Wreckage drifts down in the low gravity and the dust ring hangs over the plateau.' },
    { t: 4.0, label: 'Score card', line: 'Victory. The score card.' },
  ];
  const finaleBeatsMega = [
    { t: 0, label: 'Inner glow', line: 'CRATERMAW PRIME staggers as power floods its seams and the reactor starts to overload.' },
    { t: 0.3, label: 'Suit off', line: 'Its suit blows off in reverse order: helmet, mast, crown, gauntlets, blade, then the track pods.' },
    { t: 1.2, label: 'Break-up', line: 'Cracks split its plating, the drill teeth shoot out one by one and the drill-maw tears free.' },
    { t: 2.8, label: 'Final explosion', flash: 0.45, shake: 14, line: 'The core goes up in a bigger orange blast with a wider ring of moon dust.' },
    { t: 3.3, label: 'Debris settles', line: 'Wreckage and suit parts drift down in the low gravity while the dust ring hangs.' },
    { t: 4.0, label: 'Score card', line: 'Victory. The score card.' },
  ];
  const entranceBeats = [
    { t: 0, label: 'Incoming', line: 'Jump-jets roar overhead as Cratermaw drops out of the black sky toward the plateau.' },
    { t: 1.2, label: 'Retro-burn', line: 'It turns into its facing and burns hard to slow down, scouring the regolith.' },
    { t: 2.1, label: 'Touchdown', line: 'It lands in a crouch and throws a ring of moon dust.' },
    { t: 3.0, label: 'Fight', line: 'The clock starts.' },
  ];
  const escapeBeats = [
    { t: 0, label: 'Dig in', line: 'Cratermaw tucks its arms and revs its drill-maw.' },
    { t: 1.1, label: 'Burrow', line: 'It noses into the regolith and corkscrews under the plateau.' },
    { t: 2.6, label: 'Mound', line: 'Only a mound of broken moon rock is left.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  const escapeBeatsMega = [
    { t: 0, label: 'Dig in', line: 'CRATERMAW PRIME tucks its gauntlets and revs its crowned drill.' },
    { t: 1.1, label: 'Burrow', line: 'It noses into the regolith and corkscrews under the plateau, suit and all.' },
    { t: 2.6, label: 'Mound', line: 'Only a mound of broken moon rock is left.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  for (const a of [finaleBeats, finaleBeatsMega, entranceBeats, escapeBeats, escapeBeatsMega]) { a.forEach(Object.freeze); Object.freeze(a); }
  // The reach of each renderer from the start pose's ground point, either facing, measured by renderers.mjs
  // over every approved start pose (sizes S, M, L and the mega form) and rounded up: side (left and right)
  // and top in BODY heights, so the normal form scales with its size and the mega with its own height,
  // plus alt, in tank heights: a finale or an escape may start from any pose of the fight, and the highest
  // the approved views lift Cratermaw off its ground point is P3's eruption hop (3.08 tank heights; P2's
  // Moon Slam hang reaches 1.53). The finale's side reach is its teeth and spilled rocks (the mega's, its
  // suit parts flying off); the entrance's, its touchdown dust; the escape's, its regolith spray.
  const ANIM_REACH = {
    entrance: { n: { side: 1.32, top: 1.88, alt: 0 } },
    finale: { n: { side: 1.78, top: 1.84, alt: 3.1 }, m: { side: 2.4, top: 1.9, alt: 0 } },
    escape: { n: { side: 1.25, top: 1.84, alt: 3.1 }, m: { side: 1.4, top: 1.84, alt: 0 } },
  };
  // ======================================================================================
  // THE GAME'S POSE (Plan C task C10, edit a; ruling C10-N2). With s.game the boss is drawn from the boss
  // script: s.pose is public/wb/boss-script.js artPoseAt's module-shaped pose (x01 / groundY01 fractions
  // of the fight's frame, alt in tank heights, t the animation clock, and this module's own fields) and
  // s.P the projection the attacks get ({x(x01), y(y01), u}). The drawing side adds what the script's
  // header says it adds: x = P.x(x01), groundY = P.y(groundY01), u (s.u, else P.u), alt x u, hp (s.hp,
  // default 1) and reduced; s.qaPart, s.qaWorld, s.qaBone, s.cine and s.quality pass through. There is no groundAt:
  // a burrow clips at the flat groundY line, as the script's own placement (its derive) assumes. Without
  // s.game, s is drawn exactly as before.
  // ======================================================================================
  function gameS(s) {
    if (!s || !s.game) return s;
    const a = s.pose, P = s.P;
    if (!a || typeof a !== 'object') throw new TypeError('cratermaw: s.game needs s.pose, the boss script\'s artPoseAt pose');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function') throw new TypeError('cratermaw: s.game needs s.P = {x(x01), y(y01), u}');
    const u = s.u > 0 ? s.u : P.u;
    if (!(u > 0)) throw new TypeError('cratermaw: s.game needs a tank height in px, s.u or s.P.u');
    const o = {};
    for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01') o[k] = a[k];
    o.x = P.x(a.x01); o.groundY = P.y(a.groundY01); o.u = u;
    if (a.alt !== undefined) o.alt = a.alt * u;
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
  // before the boss and 'front' after it. Optional: P.t, the animation clock in s (sparkle and spin
  // phases; else the attack's own art clock), and P.at(kk), the boss's module-shaped pose kk s after t0,
  // for what rides on the body (the ram dust and charge sparks, the leap's jet wash, the burrow mound, the
  // uplink beam; without P.at they are left out). minion_driller's P.from is the driller's {x01, face}.
  // Markers, damage numbers, callouts, shake and flash are not drawn here: C12 draws its own.
  // (ruling C10-N11) P.quality (2, 1 or 0; default 2) thins every burst of particles as the finale's detail
  // does (aq); rings, ground columns, boulders and beams are drawn whole.
  // The approved scene() draws every weapon through these same functions: it passes a.art (its own
  // placements and times, its clock T and loop length P) and a scene-only P (G: its ground in px; pieces:
  // the parts of a layer to draw at that point of its draw order), so its frames are the frames it drew
  // before. Without a.art the placements are DERIVED from the record (each rule marked below) and the
  // art's own times are scaled into [t0, impactAt] as the boss script scales the body's (ruling C9-F2):
  // art time T = k off / Tk up to the impact (Tk = (impactAt - t0) / 1000, off the art's impact time from
  // the beat's start), then at the art's own speed.
  // ======================================================================================
  const WFX = 18900, WFW = 12000;                      // public/wb/wb-const.js WB_FX, WB_FW
  const mx01 = (wx) => (wx - WFX) / WFW;
  function atkX(ctx, a, k, P, off) {
    if (!a || typeof a !== 'object') throw new TypeError('cratermaw attacks: a is an AttackRecord');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || !(P.u > 0)) throw new TypeError('cratermaw attacks: P = {x(x01), y(y01), u, ground(x01), from, layer}');
    if (P.layer !== 'back' && P.layer !== 'front') throw new TypeError('cratermaw attacks: P.layer is \'back\' or \'front\', not ' + String(P.layer));
    if (!a.art && !P.G && typeof P.ground !== 'function') throw new TypeError('cratermaw attacks: P.ground(x01) -> y01');
    const w = P.x(1) - P.x(0), h = P.y(1) - P.y(0);
    const G = P.G || ((x) => P.y(P.ground((x - P.x(0)) / w)));
    const X = { ctx, w, h, u: P.u, bu: BU(P.u), red: !!P.reduced, G, q: P.quality === 0 || P.quality === 1 ? P.quality : 2 };
    if (a.art) { X.tau = a.art.T; X.P = a.art.P; }
    else {
      const Tk = (a.impactAt - a.t0) / 1000;
      X.tau = !(Tk > 0) ? k : k <= Tk ? k * off / Tk : off + (k - Tk);
      X.P = Infinity;
      const kOf = (tt) => (!(Tk > 0) ? tt : tt <= off ? tt * Tk / off : Tk + (tt - off));
      const at = typeof P.at === 'function' ? P.at : null;
      X.at = (tt) => (at ? gameS({ game: true, pose: at(kOf(tt)), P }) : null);
      X.cur = at ? gameS({ game: true, pose: at(k), P }) : null;
      X.from = P.from && typeof P.from === 'object' && 'groundY01' in P.from ? gameS({ game: true, pose: P.from, P }) : null;
    }
    X.t = typeof P.t === 'number' ? P.t : X.tau;
    X.want = (layer, name) => P.layer === layer && (!P.pieces || P.pieces.indexOf(name) >= 0);
    return X;
  }
  const markerOf = (a, kind, id) => {
    const m = (a.markers || []).find((q) => q && q.k === kind);
    if (!m) throw new RangeError(`cratermaw ${id}: record ${a.id} has no ${kind} marker`);
    return m;
  };
  const needFrom = (X, id) => { if (!X.from) throw new TypeError(`cratermaw ${id}: P.from, the boss's artPoseAt pose at release`); return X.from; };
  const seedOf = (a) => (Math.abs(Math.round(a.seed || 0)) % 97) + 1;

  // ---- regolith_spit (viewP1): the beat's spit at 0.72 of the 1.6 s attack, the split 0.62 s later,
  // the fragments landing 0.55 + 0.06 j s after the split ----
  const SPIT_REL = 1.6 * 0.72, SPIT_OFF = SPIT_REL + 0.62 + 0.55;
  function spitPlan(a, X, P) {
    const M = mawAt(needFrom(X, 'regolith_spit')), split = SPIT_REL + 0.62;
    const tg = (a.markers || []).filter((m) => m && m.k === 'circle').map((m, j) => ({ x: P.x(mx01(m.x)), land: split + 0.55 + j * 0.06, depth: [160, -60, 60][j % 3] }));
    if (!tg.length) throw new RangeError(`cratermaw regolith_spit: record ${a.id} has no circle marker`);
    const xm = tg.reduce((q, g) => q + g.x, 0) / tg.length;
    // DERIVED: the split point halfway from the maw to the landing circles' middle, at 0.26 of the
    // frame's height (the approved 0.28 w / 0.72 w, 0.26 h); each fragment lands on its circle's centre
    return { rel: SPIT_REL, M, S0: { x: (M.x + xm) / 2, y: P.y(0.26) }, split, tg };
  }
  function drawSpit(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, SPIT_OFF), d = a.art || spitPlan(a, X, P), { h, bu, G } = X;
    if (X.want('back', 'landDust')) for (const g of d.tg) fxDust(ctx, g.x, G(g.x), ageOf(X, g.land, 1.5), g.x, aq(X, 4), bu * 0.5, bu * 0.8, 1.4, bu * 0.15, bu * 0.5, [150, 146, 136], 0.55);
    if (!X.want('front', 'flight')) return;
    const a1 = ageOf(X, d.rel, d.split - d.rel);
    if (a1 >= 0) spitRock(ctx, X, d.M.x, d.M.y, d.S0.x, d.S0.y, a1 / (d.split - d.rel), h * 0.04, 120, bu * 0.4, 3, X.red ? 0.7 : 0.5 + 0.5 * Math.sin(X.t * 20), true);
    const am = ageOf(X, d.rel, 0.3);
    if (am >= 0) fxDust(ctx, d.M.x, d.M.y, am, 9, aq(X, 3), bu * 0.3, bu * 0.2, 0.5, bu * 0.1, bu * 0.3, [150, 146, 136], 0.6);
    const as = ageOf(X, d.split, 0.6);
    if (as >= 0) { fxSparks(ctx, d.S0.x, d.S0.y, as, 77, aq(X, 10), bu * 3, 0.5, 0, TAU, bu * 2, Math.max(1.2, bu * 0.05), true); fxRing(ctx, d.S0.x, d.S0.y, as, 0.35, bu * 0.1, bu * 0.7, '#ffb347', Math.max(2, bu * 0.07), 1); }
    for (const g of d.tg) {
      const af = ageOf(X, d.split, g.land - d.split);
      if (af >= 0) spitRock(ctx, X, d.S0.x, d.S0.y, g.x, G(g.x), af / (g.land - d.split), h * 0.06, g.depth, bu * 0.26, g.x, 1, true);
      const al = ageOf(X, g.land, 1.2);
      if (al >= 0) {
        fxChips(ctx, G, g.x, G(g.x) - 2, al, g.x, aq(X, 12), bu * 3, 1.0, -Math.PI / 2, 1.9, bu * 3.5, bu * 0.12, [C.rock1, C.rock2, C.rock3, C.rock4]);
        fxRing(ctx, g.x, G(g.x), al, 0.45, bu * 0.1, bu * 0.9, '#ffb347', Math.max(2, bu * 0.08), 0.3);
        fxSparks(ctx, g.x, G(g.x) - bu * 0.1, al, g.x + 3, aq(X, 6), bu * 2.4, 0.4, -Math.PI / 2, 2, bu * 2, Math.max(1.2, bu * 0.05), true);
      }
    }
  }

  // ---- drill_charge (viewP1) and crown_grinder: the beat from the strip's showing (7.7 s): the ram
  // 1.5-2.15 s, its dust to 2.7 s, the impact at 2.05 s ----
  const RAM_OFF = 2.05;
  function ramPlan(a, X, P, id) {
    const st = markerOf(a, 'strip', id), f0 = needFrom(X, id);
    const x0 = P.x(mx01(st.x0)), x1 = P.x(mx01(st.x1));
    // DERIVED: it rams from the strip's end nearer the boss toward the far end and hits 0.86 of the way
    // along (the approved 0.235 w on its 0.57 w .. 0.18 w strip); the dust and the charge sparks behind it
    const near = Math.abs(x0 - f0.x) <= Math.abs(x1 - f0.x) ? x0 : x1, far = near === x0 ? x1 : x0, dir = far >= near ? 1 : -1;
    const cur = X.cur, bu = X.bu;
    return {
      ram: 1.5, ramEnd: 2.7, ramHit: 2.15, ramX: (tt) => { const s = X.at(tt); return s ? s.x - dir * bu * 1.6 : null; },
      hit: { t: RAM_OFF, x: lerp(near, far, 0.86) }, cur, chargeX: cur ? cur.x - dir * bu * 1.5 : 0, chargeDir: dir < 0 ? -Math.PI * 0.35 : -Math.PI * 0.65,
    };
  }
  function drawRam(ctx, a, k, P, id) {
    const X = atkX(ctx, a, k, P, RAM_OFF), d = a.art || ramPlan(a, X, P, id), { bu, G } = X;
    if (X.want('back', 'ramDust') && X.tau >= d.ram && X.tau < d.ramEnd) {
      for (let i = 0; i < 6; i++) {
        const tt = d.ram + i * 0.11, a2 = X.tau - tt; if (a2 < 0) continue;
        const bx = d.ramX(tt); if (bx == null) continue;
        fxDust(ctx, bx, G(bx), a2, 50 + i, aq(X, 3), bu * 0.7, bu * 0.9, 1.1, bu * 0.2, bu * 0.6, [150, 146, 136], 0.55);
      }
    }
    if (X.want('front', 'impact')) {
      const ai = ageOf(X, d.hit.t, 1.0);
      if (ai >= 0) {
        const x = d.hit.x, y = G(x) - bu * 0.5;
        fxSparks(ctx, x, y, ai, 31, aq(X, 20), bu * 5, 0.55, Math.PI, 2.6, bu * 3, Math.max(1.4, bu * 0.06), true);
        fxChips(ctx, G, x, G(x), ai, 32, aq(X, 16), bu * 3, 1.0, -Math.PI * 0.75, 1.4, bu * 4, bu * 0.13, [C.rock1, C.rock2, C.rock3]);
        fxRing(ctx, x, y, ai, 0.4, bu * 0.2, bu * 1.3, '#ffd9a0', Math.max(2, bu * 0.1), 1);
      }
    }
    if (X.want('front', 'charge') && d.cur) {
      const ch = kIn(X.tau, d.ram, d.ramHit);
      if (ch > 0 && ch < 1) fxSparks(ctx, d.chargeX, G(d.cur.x) - 2, frac(X.t * 5) * 0.3, Math.floor(X.t * 5), aq(X, 8), bu * 3, 0.3, d.chargeDir, 0.8, bu * 3, Math.max(1.2, bu * 0.05), true);
    }
  }

  // ---- moon_slam (viewP2): the beat from the crouch: launch 0.375 s, slam 3.125 s (rightward leap),
  // launch 0.4 s, slam 3.15 s (leftward) ----
  const slamRight = (a, P) => {
    if (!P.from || typeof P.from.x01 !== 'number') throw new TypeError('cratermaw moon_slam: P.from, the boss\'s artPoseAt pose at t0');
    return mx01(markerOf(a, 'circle', 'moon_slam').x) >= P.from.x01;
  };
  function slamPlan(a, X, P) {
    const f0 = needFrom(X, 'moon_slam'), right = slamRight(a, P), launch = right ? 0.375 : 0.4, t = right ? 3.125 : 3.15;
    // DERIVED: it slams down on the circle's centre; it launches where it stood at t0
    return { slam: { t, x: P.x(mx01(markerOf(a, 'circle', 'moon_slam').x)) }, launch, launchX: f0.x, flight: { a: launch, b: t }, cur: X.cur };
  }
  function drawSlam(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, a.art ? 1 : slamRight(a, P) ? 3.125 : 3.15), d = a.art || slamPlan(a, X, P), { bu, G } = X;
    if (X.want('back', 'landDust')) fxDust(ctx, d.slam.x, G(d.slam.x), ageOf(X, d.slam.t, 2.4), d.slam.t, aq(X, 12), bu * 3.6, bu * 1.6, 2.4, bu * 0.4, bu * 1.3, [150, 146, 136], 0.6);
    if (X.want('back', 'launchDust')) fxDust(ctx, d.launchX, G(d.launchX), ageOf(X, d.launch, 1.4), d.launch + 5, aq(X, 6), bu * 2, bu * 0.6, 1.4, bu * 0.25, bu * 0.8, [150, 146, 136], 0.5);
    // the jump-jets' wash on the ground under it, while this leap is in the air
    const sB = d.cur;
    if (X.want('back', 'wash') && sB && ageOf(X, d.flight.a, d.flight.b - d.flight.a) >= 0 && sB.act === 'fly' && sB.jets > 0) {
      const thr = bu * 4.2, near = c01(1 - (sB.alt || 0) / thr) * sB.jets;
      if (near > 0.02) {
        const gx = sB.x, gyy = G(gx);
        for (let j = 0, nj = aq(X, 8); j < nj; j++) {
          const q = frac(X.t * (X.red ? 0.6 : 1.5) + j / 8), sg = j % 2 ? 1 : -1;
          const px = gx + sg * (bu * 0.6 + q * bu * 2.8), py = G(px) - q * bu * 0.45;
          puff(ctx, px, py, bu * (0.18 + 0.42 * q), j * 1.7, [150, 146, 136], 0.5 * (1 - q) * near);
        }
        ctx.save(); ctx.globalCompositeOperation = 'screen';
        const gl = ctx.createRadialGradient(gx, gyy, 0, gx, gyy, bu * 2.2);
        gl.addColorStop(0, `rgba(255,170,70,${(0.32 * near).toFixed(3)})`); gl.addColorStop(1, 'rgba(255,170,70,0)');
        ctx.fillStyle = gl; ctx.fillRect(gx - bu * 2.2, gyy - bu * 0.8, bu * 4.4, bu * 1.1);
        ctx.restore();
      }
    }
    if (X.want('front', 'impact')) {
      const sl = d.slam, a2 = ageOf(X, sl.t, 1.4);
      if (a2 >= 0) {
        const gy = G(sl.x);
        fxColumns(ctx, G, sl.x, a2, 1.0, bu * 3.2, bu);
        fxRing(ctx, sl.x, gy, a2, 0.8, bu * 0.5, bu * 5.6, '#c9b391', Math.max(3, bu * 0.16), 0.24);
        fxRing(ctx, sl.x, gy, a2 - 0.06, 0.6, bu * 0.3, bu * 3.6, '#ffb347', Math.max(2.5, bu * 0.12), 0.24);
        fxRing(ctx, sl.x, gy - bu * 0.6, a2, 0.35, bu * 0.4, bu * 2.2, '#ffe2b8', Math.max(2, bu * 0.08), 0.55);
        fxChips(ctx, G, sl.x, gy - 2, a2, sl.t * 7, aq(X, 40), bu * 4.6, 1.5, -Math.PI / 2, 2.4, bu * 3.0, bu * 0.17, [C.rock1, C.rock2, C.rock3, C.rock4]);
        fxSparks(ctx, sl.x, gy - bu * 0.2, a2, sl.t * 9, aq(X, 16), bu * 5, 0.5, -Math.PI / 2, 2.8, bu * 3, Math.max(1.4, bu * 0.06), true);
        if (!X.red && a2 < 0.3) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, sl.x, gy - bu * 0.3, bu * 2.4, [255, 170, 80], 0.45 * (1 - a2 / 0.3)); ctx.restore(); }
      }
    }
  }

  // ---- undermine (viewP3): the beat from the dive (0.8 s before the burrow run): the dive's dust
  // 0.1 s and chips 0.05 s, the eruption at 2.3 s, the landing 2.8 s, the mound while it is under ----
  const MINE_OFF = 2.3;
  function minePlan(a, X, P) {
    const f0 = needFrom(X, 'undermine'), ex = P.x(mx01(markerOf(a, 'circle', 'undermine').x)), so = seedOf(a);
    // DERIVED: it erupts under the circle's centre and lands where the script has it at 2.8 s (where it
    // erupts without P.at); it dives where it stood at t0, nose first along its facing
    const L = X.at(2.8);
    return {
      erupt: { t: MINE_OFF, x: ex, so }, land: { t: 2.8, x: L ? L.x : ex, so },
      dive: { tDust: 0.1, tChips: 0.05, x: f0.x, face: (f0.face || 0) >= 0 ? 1 : -1, so }, mound: { t: 0, life: 2.8 }, cur: X.cur,
    };
  }
  function drawMine(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, MINE_OFF), d = a.art || minePlan(a, X, P), { u, bu, G } = X;
    const e = d.erupt, l = d.land, v = d.dive;
    if (X.want('back', 'eruptDust')) fxDust(ctx, e.x, G(e.x), ageOf(X, e.t, 2.4), e.so + 11, aq(X, 12), bu * 2.0, bu * 2.8, 2.4, bu * 0.35, bu * 1.2, [150, 146, 136], 0.65);
    if (X.want('back', 'landDust')) fxDust(ctx, l.x, G(l.x), ageOf(X, l.t, 1.6), l.so + 21, aq(X, 6), bu * 2.2, bu * 0.5, 1.6, bu * 0.3, bu * 0.8, [150, 146, 136], 0.5);
    if (X.want('back', 'diveDust')) fxDust(ctx, v.x, G(v.x), ageOf(X, v.tDust, 1.8), v.so + 31, aq(X, 7), bu * 1.2, bu * 1.6, 1.8, bu * 0.3, bu * 0.9, [150, 146, 136], 0.6);
    if (X.want('back', 'mound') && d.cur && d.cur.burrow >= 0.999 && ageOf(X, d.mound.t, d.mound.life) >= 0) burrowMound(X, d.cur);
    if (X.want('front', 'diveChips')) {
      const a2 = ageOf(X, v.tChips, 0.75);
      if (a2 >= 0) {
        const x = v.x + v.face * bu * 1.2;
        fxChips(ctx, G, x, G(x) - 2, frac(a2 * 4) * 0.5, Math.floor(a2 * 4) + v.so, aq(X, 9), bu * 3, 0.5, -Math.PI / 2, 1.4, bu * 4, bu * 0.12, [C.rock1, C.rock2, C.rock3]);
      }
    }
    if (X.want('front', 'erupt')) {
      const a2 = ageOf(X, e.t, 1.6), x = e.x, gy = G(x);
      if (a2 >= 0) {
        fxChips(ctx, G, x, gy - 2, a2, e.so + 41, aq(X, 46), bu * 5.4, 1.6, -Math.PI / 2, 1.2, bu * 3.2, bu * 0.19, [C.rock1, C.rock2, C.rock3, C.rock4]);
        fxSparks(ctx, x, gy - bu * 0.2, a2, e.so + 42, aq(X, 14), bu * 4, 0.6, -Math.PI / 2, 1.4, bu * 3, Math.max(1.3, bu * 0.06), true);
        fxRing(ctx, x, gy, a2, 0.7, bu * 0.4, bu * 4.4, '#c9b391', Math.max(2.5, bu * 0.12), 0.24);
        fxColumns(ctx, G, x, a2, 1.0, bu * 2.6, bu);
        // big tumbling boulders thrown out of the eruption, through depth
        for (let j = 0; j < 3; j++) {
          const tt = Math.min(a2, 1.3), vx = [-1.3, 0.4, 1.5][j] * bu * 2.4, vy = [-5.2, -6.4, -4.8][j] * bu, dz = [220, -90, 120][j];
          const px = x + vx * tt, py = Math.min(gy - bu * 0.2, gy - bu * 0.3 + vy * tt + 0.5 * 7.5 * bu * tt * tt);
          const pr = FOC / (FOC - dz * Math.min(1, tt));
          if (a2 < 1.5) { ctx.save(); ctx.globalAlpha = c01((1.5 - a2) / 0.3); rock3(ctx, px, py + SE * dz * Math.min(1, tt) * u / 38, bu * 0.24, X.t, e.so + j * 3, 0, pr); ctx.restore(); }
        }
        if (!X.red && a2 < 0.3) { ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, x, gy - bu * 0.3, bu * 1.6, [255, 150, 60], 0.45 * (1 - a2 / 0.3)); ctx.restore(); }
      }
    }
  }

  // ---- orbital_drill (viewMega): the beat from the charge (0.8 s before the line shows): the uplink
  // 0.4-2.0 s, the beam 2.15 s, the impact at 2.3 s ----
  const ORB_OFF = 2.3;
  function orbPlan(a, X, P) {
    const cur = X.cur;
    // DERIVED: the beam bores on the beam marker's x; the uplink leaves the dish of the pose at k
    return { x: P.x(mx01(markerOf(a, 'beam', 'orbital_drill').x)), hit: ORB_OFF, c0: 0, seed: seedOf(a), dish: cur ? dishAtMega(Object.assign({}, cur)) : null };
  }
  function drawOrb(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, ORB_OFF), d = a.art || orbPlan(a, X, P), { bu, G } = X;
    if (X.want('back', 'dust')) fxDust(ctx, d.x, G(d.x), ageOf(X, d.hit, 2.4), d.seed, aq(X, 10), bu * 2.2, bu * 1.8, 2.4, bu * 0.3, bu * 1.1, [150, 146, 136], 0.6);
    if (X.want('front', 'uplink') && d.dish) {
      const a2 = ageOf(X, d.c0 + 0.4, 1.6), dish = d.dish;
      if (a2 >= 0) {
        ctx.save(); ctx.globalCompositeOperation = 'screen';
        const g = ctx.createLinearGradient(0, dish.y, 0, 0);
        g.addColorStop(0, `rgba(120,240,255,${(0.35 * Math.min(1, a2 * 3, (1.6 - a2) * 3)).toFixed(3)})`); g.addColorStop(1, 'rgba(120,240,255,0)');
        ctx.fillStyle = g; ctx.fillRect(dish.x - bu * 0.12, 0, bu * 0.24, dish.y);
        for (let i = 0; i < 4; i++) {
          if (a2 * 1.6 - i * 0.25 < 0) continue;
          const q = frac(a2 * 1.6 - i * 0.25), y = lerp(dish.y, -10, q), r2 = bu * (0.25 + q * 0.5);
          ctx.strokeStyle = `rgba(120,240,255,${(0.75 * (1 - q)).toFixed(3)})`; ctx.lineWidth = Math.max(1.5, bu * 0.07);
          ctx.beginPath(); ctx.moveTo(dish.x - r2, y + r2 * 0.5); ctx.lineTo(dish.x, y); ctx.lineTo(dish.x + r2, y + r2 * 0.5); ctx.stroke();
        }
        ctx.restore();
      }
    }
    if (X.want('front', 'beam')) orbitalBeam(X, d.x, ageOf(X, d.hit - 0.15, 1.2), d.seed);
  }

  // ---- minion_driller (viewP2, viewMinion): the drilling sparks while a driller drills into a tank ----
  function drillerSparkPlan(X, P) {
    const f = P.from;
    if (!f || typeof f.x01 !== 'number') throw new TypeError('cratermaw minion_driller: P.from = {x01, face}, the driller');
    const du = drillerH({ u: P.u }), fc = (f.face || 0) >= 0 ? 1 : -1, x = P.x(f.x01);
    // DERIVED (viewP2's driller): at its drill tip, flying back toward it
    return { on: true, x: x + fc * du * 0.65, y: X.G(x) - du * 0.42, n: 8, spd: du * 3, dir: fc > 0 ? Math.PI : 0, spread: 2, g: du * 2, lw: Math.max(1.2, du * 0.05) };
  }
  function drawDrillerSparks(ctx, a, k, P) {
    const X = atkX(ctx, a, k, P, 1), d = a.art || drillerSparkPlan(X, P);
    if (X.want('front', 'sparks') && d.on) fxSparks(ctx, d.x, d.y, frac(X.t * 4) * 0.4, Math.floor(X.t * 4), aq(X, d.n), d.spd, 0.4, d.dir, d.spread, d.g, d.lw, true);
  }

  const ATTACKS = {
    regolith_spit: { release: SPIT_REL / SPIT_OFF, draw: drawSpit },
    drill_charge: { release: 0, draw: (ctx, a, k, P) => drawRam(ctx, a, k, P, 'drill_charge') },
    moon_slam: { release: 0, draw: drawSlam },
    undermine: { release: 0, draw: drawMine },
    orbital_drill: { release: 0, draw: drawOrb },
    // DERIVED: the approved art has no Crown Grinder scene; it is drawn as the Drill Charge's ram
    crown_grinder: { release: 0, draw: (ctx, a, k, P) => drawRam(ctx, a, k, P, 'crown_grinder') },
    minion_driller: { release: 0, draw: drawDrillerSparks },
  };
  // the scene's record-shaped a (its own values in a.art) and its P
  function sceneAtk(weapon, start, impact, art, W) {
    return { id: 0, weapon, t0: Math.round(start * 1000), markerAt: Math.round(start * 1000), impactAt: Math.round(impact * 1000), markers: [], seed: 0, targets: [], art: Object.assign({ T: W.tau, P: W.P }, art) };
  }
  function sceneP(W, layer, pieces) {
    return { x: (x01) => x01 * W.w, y: (y01) => y01 * W.h, u: W.u, ground: (x01) => W.G(x01 * W.w) / W.h, from: null, layer, reduced: W.red, quality: 2, t: W.t, G: W.G, pieces: pieces || null };
  }

  const up3 = (v) => Math.ceil(v * 1000 - 1e-9) / 1000;
  function animBounds(kind, size, mega) {
    const R = ANIM_REACH[kind];
    if (!R) return null;
    const r = (mega && R.m) || R.n, hu = mega ? LADDER.mega : LADDER.S * sizeMul(size);
    return { l: up3(r.side * hu), r: up3(r.side * hu), top: up3(r.alt + r.top * hu) };
  }

  const def = {
    id: 'cratermaw',
    name: 'CRATERMAW',
    level: 1,
    word: 'NORMAL',
    arena: 'lunar',
    weakSpot: 'Orange reactor core behind louvres on both flanks, framed in hazard brackets. Double damage always; after every eruption in phase 3 the louvres open and the core sits exposed for 3 seconds.',
    weapons: [
      { name: 'Regolith Spit', desc: 'The arms scoop moon rock into the drill-maw and it spits a glowing boulder that splits into three in mid-air.', marker: null },
      { name: 'Drill Charge', desc: 'Revs the drill-maw and rams along the ground; a red strip shows its path 1.5 s ahead. Drive out of the strip.', marker: 'strip' },
      { name: 'Moon Slam', desc: 'A huge low-gravity leap on its jump-jets; it hangs, then slams down arms-first with a shockwave ring. A red circle marks the landing.', marker: 'circle' },
      { name: 'Undermine', desc: 'Burrows under the regolith and hunts one player; the red circle follows them, locks, and the boss corkscrews up out of the ground beneath it.', marker: 'circle' },
    ],
    phases: [
      { name: 'Survey', range: '100-66%', desc: 'Trundles the central plateau, spits Regolith at each side, then revs up and Drill Charges along a red strip.' },
      { name: 'Low-G Rampage', range: '66-33%', desc: 'Moon Slam leaps from side to side with long hang time, and Drillers burst out of the ground and crawl at tanks.' },
      { name: 'Undermine', range: '33-0%', desc: 'Burrows, hunts a player with a tracking marker and erupts under them; its core is exposed for 3 s after every eruption.' },
    ],
    damage: [
      { range: '100-66%', name: 'Clean', desc: 'Light scuffs and scratches on the dusty white plating.' },
      { range: '66-33%', name: 'Dented', desc: 'Dents and chipped paint on the hull, the rear skirt panel gone with a sparking wire behind it, a floodlight smashed, a drill tooth knocked out, a thin trail of smoke.' },
      { range: '33-10%', name: 'Wrecked', desc: 'A hull plate torn open over glowing pipes, a cracked brow, the antenna snapped, a skirt plate hanging loose, two more teeth gone, three thin smoke trails and a small fire now and then.' },
      { range: 'under 10%', name: 'Critical', desc: 'Its lights flicker, the reactor core surges, a road wheel is gone and two small fires burn.' },
    ],
    minion: { name: 'DRILLER', desc: 'Small drill drones of its own kind that crawl at the nearest tank and drill in. Shooting one down drops a supply crate (special ammo refill) on lunar retro-jets.' },
    mega: {
      name: 'CRATERMAW PRIME',
      desc: 'At 15+ players Cratermaw calls in its heavy mining hardware and suits up: two track pods double its stance, a dozer blade bolts across its front, gauntlets slide up both arms, a second toothed crown locks over its drill-maw, an uplink mast plugs into its hopper and an armoured helmet closes over its cab.',
      weapon: { name: 'Orbital Drill', desc: 'The uplink dish calls a drilling beam down from orbit onto a red line marker; it bores a crater and throws anyone near it.', marker: 'line' },
      weapons: [
        { name: 'Orbital Drill', desc: 'The uplink dish calls a drilling beam down from orbit onto a red line marker; it bores a crater and throws anyone near it.', marker: 'line' },
        { name: 'Crown Grinder', desc: 'The crown and the maw grind in opposite directions; it ploughs forward behind the dozer blade along a red strip.', marker: 'strip' },
      ],
      fusion: 'Its parts fly in from all sides and lock on in order: track pods, dozer blade, arm gauntlets, the maw crown, the uplink mast and the helmet. Then power surges through every seam and it grows to mega size.',
      parts: ['track pods', 'dozer blade', 'arm gauntlets', 'maw crown', 'uplink mast', 'helmet'],
    },
    // the fusion storyboard's beats (t = beat start in s, 0..6), for scrubbers and captions
    fusionBeats: [
      { t: 0, label: 'The call', line: 'Cratermaw turns to face you, rears up, throws its arms high and beams a signal from its antenna.' },
      { t: 0.75, label: 'Track pods', line: 'Two track pods fly in, one from behind the camera and one from far behind the boss, and clamp onto its tracks.' },
      { t: 1.35, label: 'Dozer blade', line: 'A dozer blade tumbles down in front of it and is driven back onto the push arms.' },
      { t: 1.9, label: 'Gauntlets', line: 'It spreads its arms; two gauntlets slide up its forearms and collar jaws close round the elbows.' },
      { t: 2.55, label: 'Maw crown', line: 'It opens its maw and flings its arms wide; a second toothed ring spins onto the drill and indexes its teeth.' },
      { t: 3.25, label: 'Uplink mast', line: 'A folded mast drops into the hopper on retro-jets, telescopes up and unfolds its dish.' },
      { t: 3.75, label: 'Helmet', line: 'An armoured helmet turns round in the air and closes over the cab; the visor lights violet.' },
      { t: 4.4, label: 'Power surge', line: 'Power runs along every seam, it grows to mega size and punches both fists to the sky.' },
      { t: 5.4, label: 'Reveal', line: 'CRATERMAW PRIME: the name card rises and the letterbox opens.' },
    ],
    // (Plan C task C10, edit a) with s.game, s.pose and s.P: the boss script's pose, converted by gameS
    draw: (ctx, s, opt) => drawBoss(ctx, gameS(s), opt),
    drawMinion: drawDriller,
    drawMega: (ctx, s, extra) => drawPrime(ctx, gameS(s), extra),
    scene,
    fusion,
    fusionLength: 6,
    fusionLetterbox,
    // extras for the assembler / later previews
    coreAt: (s) => coreAt(gameS(s)), coreAtMega: (s) => coreAtMega(gameS(s)), heightPx: (s) => heightPx(gameS(s)), megaHeightPx: megaH, minionHeightPx: drillerH, actPose, dishAtMega,
    loops: { p1: 12, p2: 12, p3: 12, minion: 9, mega: 12, sizes: 6, turn: 12, damage: 8, fusion: 8.5 },
    views: ['p1', 'p2', 'p3', 'minion', 'mega', 'sizes', 'turn', 'damage', 'fusion'],
    portrait: PORTRAIT,
    heights: { S: LADDER.S, M: LADDER.M, L: LADDER.L, mega: LADDER.mega, minion: MINION_H },
    // (Plan P task P12) the entrance, the Victory finale and the escape: renderers, lengths, beats, reach
    entrance: (ctx, s, k) => entrance(ctx, gameS(s), k), finale: (ctx, s, k) => finale(ctx, gameS(s), k), escape: (ctx, s, k) => escape(ctx, gameS(s), k), animBounds,
    // (Plan C task C10, edit c) attacks[weaponId] = { release, draw(ctx, a, k, P) }, the server's weapon ids
    attacks: ATTACKS,
    entranceLength: 3, finaleLength: 4, escapeLength: 3,
    entranceBeats, finaleBeats, finaleBeatsMega, escapeBeats, escapeBeatsMega,
  };
  (window.WB_BOSSES = window.WB_BOSSES || {}).cratermaw = def;
})();
