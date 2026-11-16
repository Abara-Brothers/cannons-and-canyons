// Cannons & Canyons -- World Boss PREVIEW: L3 NEON HYDRA (concept module, not game code).
// REVISION 2 (2026-10-15): a real 3D rig (owner's 3D MOTION RULE), damage looks, own-kind fusion.
// DESIGN BIBLE REVISION 2 (owner, 2026-10-16; the design is approved and unchanged): the new SCALE --
// a fight-screen tank is u = min(0.08 h, 0.0368 w) (TANK_U) and the boss is S 4.0u / M 4.6u / L 5.2u /
// MEGA 8.0u (draw, drawMega, every scene view and the fusion); the mega view and the fusion ease the
// camera out (smaller u, never under 0.8125 of the fight scale) so the Overlord is never cropped; and in
// REDUCED MOTION the fusion's growth switches instantly at the surge beat (4.4 s), no crossfade.
//
// Registers (window.WB_BOSSES = window.WB_BOSSES || {}).hydra with the roster
// contract: id, name, level, word, arena, weakSpot, weapons, phases, minion,
// mega, draw(ctx, s), drawMinion(ctx, s), drawMega(ctx, s), scene(ctx, w, h, t, view, o),
// and (new) fusion(ctx, w, h, t, o) -- the 6 s HYDRA OVERLORD fusion, t in 0..6.
//
// 3D RIG. The hydra is a set of 3D parts, each with a depth and a pivot, projected by a
// camera that looks slightly DOWN onto the roofs (PITCH) with perspective (EYE):
//   - the spire is a fixed building part; the coil is a 3D helix wrapped round it, so loops
//     behind the spire are drawn before it (and dimmed), loops in front overlap it;
//   - the body is a lit 3D tube: dark / base / lit / specular bands come from the angle
//     between each cross-section and the key light, so highlights slide as the coil turns;
//     plate seams are the visible half-ellipse of each ring, the neon spine is a stripe at
//     a fixed spot on the tube surface (it rolls round to the silhouette and out of view);
//   - heads, jaws, crests, the cobra hood, the collar and the missiles are faceted meshes
//     (outward normals, back-face culled, depth sorted, posterized flat shading from a key
//     light with a neon rim light), so a head seen from the side, in 3/4 and from the front
//     is the same solid object;
//   - a turn is a yaw of the head cluster and a twist that runs down the coil (the bottom
//     loop turns least), never a mirror: near heads pass in front, far heads behind the spire;
//   - everything that flies (heads on thrusters, spark snakes, darts, missiles, halo parts)
//     moves on 3D paths, scales with perspective and drops a contact shadow on the roof.
// Art language follows public/app.js: posterized flat fills, bold dark outlines, bloom as a
// radial gradient to alpha 0 inside a rect, rect/spark particles, rings, the care-package
// crate and the cannon round (ORD). Player tanks are the game's own (shared/tank.js).
//
// Everything is a PURE function of time: scene(t) draws the same frame for the same t, so
// it can be scrubbed, paused and screenshotted. No RNG, no state besides per-view layout
// caches and the meshes built once at load. ASCII only in this file.
//
// s (draw*): { t seconds, x, groundY, u (one tank's on-screen height, px), face -1|1,
//   size 'S'|'M'|'L', phase 1|2|3, act 'idle'|'move'|'attack'|'fly'|'special',
//   hp 0..1 (drives the four DAMAGE LOOKS), reduced bool,
//   optional: yaw (radians, overrides face; + turns the heads to screen right),
//   rig false (no spire / plinth), cables false,
//   QA only (Plan P task P2): pose, a body pose a scene built, drawn exactly as the scene drew it (see poseS) }
// scene o: { backdrop(ctx,w,h,t,info) | null, ground(x01) | null, reduced bool, hud bool (default true),
//   arenaCam bool }
//   o.ground(x01) -> the surface's screen y: a value in 0..1 is read as a fraction
//   of h from the top, 1.05..1.5 is a gap (Skyline roofs), anything larger as CSS px.
//   info = { view, reduced, cam? }: the 'turn' view (a closer, still camera) and the fusion (a
//   dolly and orbit) pass info.cam = { x, y, z } for the ARENA's camera (arenas.js o.cam). With
//   o.arenaCam = true the page forwards it to WB_ARENAS[..].draw(.., { cam: info.cam }) and every
//   background plane parallaxes by its depth; without it this module applies the play-plane
//   transform to the whole backdrop itself (aligned, no parallax). fusion(ctx,w,h,t,o) takes the same o.
//   (Plan P task P9) fusion's o.game === true is the game's fusion: no demo tanks or shells, no text,
//   captions, letterbox or name card, the arena always through its own camera (as o.arenaCam, and an
//   explicit centred camera where the approved fusion hands none), and o.drawPlay(ctx, cam, info)
//   called once a frame where the demo tanks were drawn: ctx under the play-plane transform, cam =
//   { x, y, z } the camera the backdrop was handed, info = { w, h: the frame the backdrop was handed,
//   r: the radius the approved fusion draws its demo tanks with }. Without o.game nothing changes.
//   fusionLetterbox(t): the approved letterbox bars' height at fusion time t as a fraction of 0.1 h
//   (0 when no bars show; 0.85 at full, the bars being max(18, round(0.085 h)) px), for the game's bars.
// views: p1 p2 p3 minion mega sizes turn damage fusion
//
// Comfort rules: reduced swaps every burst for a soft fade, stops shake and camera moves,
// slows motion and freezes arcs; arcs and jitters writhe smoothly (shash) instead of
// re-rolling per frame; glows use 'screen' so nothing burns to pure white; at most 3 flashes
// a second; every in-scene word is >= 12 CSS px; smoke stays thin and rises away from play.
(function () {
  'use strict';

  // ---------------------------------------------------------------- helpers
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, f) => a + (b - a) * f;
  const ease = (f) => { f = clamp01(f); return f * f * (3 - 2 * f); };
  const easeOut = (f) => { f = clamp01(f); return 1 - Math.pow(1 - f, 3); };
  const easeIn = (f) => { f = clamp01(f); return f * f * f; };
  const easeIO = (f) => { f = clamp01(f); return f < 0.5 ? 4 * f * f * f : 1 - Math.pow(-2 * f + 2, 3) / 2; };
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  // Smooth value noise: eases between hash(floor) and hash(floor + 1). A seed
  // that runs with time therefore WRITHES instead of re-rolling every frame, so
  // arcs and jitters never strobe (owner rule: never more than 3 flashes a second).
  const shash = (n) => { const i = Math.floor(n), f = n - i, e = f * f * (3 - 2 * f); return hash(i) + (hash(i + 1) - hash(i)) * e; };
  // 0..1 envelope: ramps up over [a, a+ra], holds, ramps down over [b-rb, b]
  const env = (x, a, b, ra, rb) => (x < a || x > b ? 0 : Math.min(ra > 0 ? clamp01((x - a) / ra) : 1, rb > 0 ? clamp01((b - x) / rb) : 1));
  const FONT = 'Rajdhani, Barlow, system-ui, sans-serif';
  // CALM = reduced motion for the draw call in progress (set by scene/draw*,
  // always restored). Effects read it to swap bright bursts for soft fades.
  let CALM = false;

  // ---------------------------------------------------------------- palette
  const HY = {
    rim: '#121624',
    seam: '#252b3e',
    crest: '#252b3e', hood: '#2b3249', hoodPanel: '#3a4462', hoodLite: '#8fb8cf',
    steel: '#252c3e', steelLite: '#3b4661', steelDark: '#171c29',
    pink: '#ff3ec8', pinkHot: '#ffb3ec', cyan: '#3ef0ff', cyanHot: '#c8fbff', cyanDeep: '#169fbd',
    core: '#ffd23f', coreHot: '#fff1a6', fang: '#e4ebf6', mouth: '#2a0e2c',
    red: '#ff4b55', redDeep: '#b3122a', gold: '#ffc94a', violet: '#9a5cff',
  };
  const PINK = 'rgba(255,62,200,', CYAN = 'rgba(62,240,255,', GOLD = 'rgba(255,210,63,', REDA = 'rgba(255,75,85,';
  const SEAT = ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a'];
  const hex2 = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const rgbS = (c) => 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
  const mixC = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];

  // ---------------------------------------------------------------- primitives
  function poly(ctx, fill, p) {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  function stroke(ctx, col, lw, p) {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
  }
  // Bloom: radial gradient to alpha 0 inside a rect (the game's trick), blended
  // with 'screen' rather than 'lighter' so stacked glows can never burn to pure white.
  function glow(ctx, x, y, r, rgba, a) {
    if (!(a > 0.004) || !(r > 0.5)) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba + a.toFixed(3) + ')');
    g.addColorStop(0.42, rgba + (a * 0.42).toFixed(3) + ')');
    g.addColorStop(1, rgba + '0)');
    const op = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.globalCompositeOperation = op;
  }
  // Tapered lance from (x,y) along (dx,dy): the game's oLance/mzLanceFill shape.
  function lance(ctx, x, y, dx, dy, len, hw, stops) {
    const nx = -dy, ny = dx;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + dx * len * 0.35 + nx * hw, y + dy * len * 0.35 + ny * hw, x + dx * len, y + dy * len);
    ctx.quadraticCurveTo(x + dx * len * 0.35 - nx * hw, y + dy * len * 0.35 - ny * hw, x, y);
    ctx.closePath();
    const g = ctx.createLinearGradient(x, y, x + dx * len, y + dy * len);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    ctx.fillStyle = g; ctx.fill();
  }
  // Jagged lightning. seed may run with time: each kink eases to its next spot
  // (shash) so the arc writhes smoothly. Integer seeds give the old fixed shapes.
  function bolt(ctx, x0, y0, x1, y1, seed, segs, jag, lw, a, col, core) {
    if (a <= 0.01) return;
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    const pts = [x0, y0];
    for (let i = 1; i < segs; i++) {
      const f = i / segs, off = (shash(seed + i * 3.7) - 0.5) * 2 * jag * Math.sin(Math.PI * f);
      pts.push(x0 + dx * f + nx * off, y0 + dy * f + ny * off);
    }
    pts.push(x1, y1);
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.globalAlpha = a * 0.45; ctx.globalCompositeOperation = 'screen';
    stroke(ctx, col, lw * 3.2, pts);
    ctx.globalAlpha = a; ctx.globalCompositeOperation = 'source-over';
    stroke(ctx, core || col, lw, pts);
    ctx.restore();
  }
  // Point on a cubic bezier (2D or 3D: any of x, y, z present).
  function bez(p0, p1, p2, p3, f) {
    const u = 1 - f, a = u * u * u, b = 3 * u * u * f, c = 3 * u * f * f, d = f * f * f;
    return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y, z: a * (p0.z || 0) + b * (p1.z || 0) + c * (p2.z || 0) + d * (p3.z || 0) };
  }
  function star4(ctx, x, y, L, wdt, col) {
    poly(ctx, col, [x, y - L, x + wdt, y - wdt, x + L, y, x + wdt, y + wdt, x, y + L, x - wdt, y + wdt, x - L, y, x - wdt, y - wdt]);
  }
  // Soft smoke puff (lumpy, the game's mzPuff idea).
  function puff(ctx, cx, cy, rad, seed, a, dark) {
    if (a <= 0.01 || rad <= 0.5) return;
    const N = 8, rAt = (th) => rad * (0.8 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let q = 0; q <= N; q++) {
      const th = (q / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (q === 0) { ctx.moveTo(x, y); continue; }
      const tm = ((q - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad * 1.05);
    const c0 = dark ? '40,38,52' : '120,116,128', c1 = dark ? '28,27,38' : '92,88,100';
    g.addColorStop(0, 'rgba(' + c0 + ',' + (0.55 * a).toFixed(3) + ')');
    g.addColorStop(0.6, 'rgba(' + c1 + ',' + (0.34 * a).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + c1 + ',0)');
    ctx.fillStyle = g; ctx.fill();
  }
  // (Plan C task C10, ruling C10-N11) an attack's burst of n particles at the detail level W.q (2 | 1 | 0, the
  // attacks' P.quality; the approved scene's sc has none: n) is floor(n x 1 | 0.6 | 0.35 + 1e-9), the finale's
  // rule (spec 6.10; nq). QA tally, inert unless a QA page sets globalThis.WB_ATK_TALLY to an array: each
  // burst's count is pushed. Changes no pixel.
  const QMUL = [0.35, 0.6, 1];
  const nq = (n, q) => Math.floor(n * QMUL[q] + 1e-9);
  const aq = (W, n) => { const r = W && (W.q === 0 || W.q === 1) ? nq(n, W.q) : n; const T = globalThis.WB_ATK_TALLY; if (Array.isArray(T)) T.push(r); return r; };
  // Deterministic particle burst at age (s). shape 'rect' | 'spark' | 'disc'.
  function burst(ctx, x, y, age, seed, n, o) {
    for (let i = 0; i < n; i++) {
      const r1 = hash(seed + i * 7.31), r2 = hash(seed + i * 3.17 + 1), r3 = hash(seed + i * 5.71 + 2), r4 = hash(seed + i * 9.13 + 3);
      const life = o.life * (0.55 + 0.65 * r3);
      if (age > life || age < 0) continue;
      const ang = o.a0 + (o.a1 - o.a0) * r1, sp = o.sp * (0.35 + 0.85 * r2);
      const px = x + Math.cos(ang) * sp * age, py = y + Math.sin(ang) * sp * age + 0.5 * (o.g || 0) * age * age;
      const a = 1 - age / life;
      const col = o.cols[i % o.cols.length];
      ctx.globalAlpha = clamp01(a * (o.alpha || 1));
      ctx.fillStyle = col;
      if (o.shape === 'disc') {
        ctx.beginPath(); ctx.arc(px, py, Math.max(0.8, o.size * (0.6 + 0.8 * r4) * (0.5 + age / life)), 0, TAU); ctx.fill();
      } else if (o.shape === 'spark') {
        const s = Math.max(1, Math.min(3, o.size)), vy = Math.sin(ang) * sp + (o.g || 0) * age, vx = Math.cos(ang) * sp;
        const tail = Math.min(10, Math.hypot(vx, vy) * 0.02);
        ctx.fillRect(Math.round(px), Math.round(py), Math.round(s), Math.round(s + tail));
      } else {
        const s = Math.max(1.5, o.size * (0.5 + 0.9 * r4) * (0.55 + 0.45 * a));
        ctx.fillRect(Math.round(px - s / 2), Math.round(py - s / 2), Math.round(s), Math.round(s));
      }
    }
    ctx.globalAlpha = 1;
  }
  // A ring lying on the ROOF plane: its depth axis is foreshortened by the camera pitch.
  function ring(ctx, x, y, age, life, r0, r1, col, lw, squash) {
    if (age < 0 || age > life) return;
    const f = age / life, r = r0 + (r1 - r0) * easeOut(f);
    ctx.globalAlpha = (1 - f) * 0.8; ctx.strokeStyle = col; ctx.lineWidth = lw;
    ctx.beginPath(); ctx.ellipse(x, y, Math.max(1, r), Math.max(1, r * (squash || 1)), 0, 0, TAU); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // Diamond shockwave (startWarp's angular stand-in for a ring).
  function diamond(ctx, x, y, age, life, r1, col, lw) {
    if (age < 0 || age > life) return;
    const f = age / life, rad = r1 * (0.15 + 0.85 * easeOut(f));
    ctx.globalAlpha = (1 - f) * 0.85; ctx.strokeStyle = col; ctx.lineWidth = lw * (1 - f * 0.6);
    ctx.beginPath(); ctx.moveTo(x, y - rad * 1.2); ctx.lineTo(x + rad, y); ctx.lineTo(x, y + rad * 0.55); ctx.lineTo(x - rad, y); ctx.closePath(); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // In-scene words: never under 12 CSS px (phone legibility), dark outline for contrast.
  function label(ctx, txt, x, y, px, fill, align, weight) {
    px = Math.max(12, px);
    ctx.font = (weight || 700) + ' ' + px.toFixed(1) + 'px ' + FONT;
    ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, px * 0.22); ctx.strokeStyle = 'rgba(8,10,20,0.85)';
    ctx.strokeText(txt, x, y); ctx.fillStyle = fill; ctx.fillText(txt, x, y);
  }

  // ================================================================ 3D CORE
  // World space: design units, x right, y UP, z toward the viewer; the origin is the
  // boss's base point on the roof (screen C.x, C.G). The camera looks DOWN by PITCH (so a
  // horizontal ring reads as an ellipse and the tops of things show), may ORBIT round the
  // boss's vertical axis (fusion camera), and projects with perspective: a point nearer
  // the eye is bigger and further from the horizon point (C.x, horizon height yh).
  const PITCH = 0.25, EYE = 360, HORIZ = 44;
  const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const LK = norm3([-0.5, 0.76, 0.42]);          // key light: upper left, a little in front
  const LR = norm3([0.74, 0.16, -0.66]);         // rim light: the city's neon behind, right
  function camVec(C, x, y, z) {
    const x1 = x * C.oc + z * C.os, z1 = -x * C.os + z * C.oc;
    return [x1, y * C.cp - z1 * C.sp, z1 * C.cp + y * C.sp];
  }
  // mkCam(screen x of the axis, screen y of the base, px per unit, { pitch, orbit, eye, kRef, yh })
  function mkCam(x, G, k, o) {
    o = o || {};
    const pitch = o.pitch == null ? PITCH : o.pitch, orb = o.orbit || 0;
    const C = { x, G, k, cp: Math.cos(pitch), sp: Math.sin(pitch), oc: Math.cos(orb), os: Math.sin(orb), orbit: orb,
      D: (o.eye || EYE) * (o.kRef || k), yh: o.yh == null ? HORIZ : o.yh };
    C.L = camVec(C, LK[0], LK[1], LK[2]); C.R = camVec(C, LR[0], LR[1], LR[2]);
    const hl = Math.hypot(C.L[0], C.L[1], C.L[2] + 1); C.H = [C.L[0] / hl, C.L[1] / hl, (C.L[2] + 1) / hl];
    return C;
  }
  // world point -> o { x, y (screen px), s (perspective scale), d (depth toward the eye, units), cx, cy, cz }
  function pj(C, X, Y, Z, o) {
    o = o || {};
    const x1 = X * C.oc + Z * C.os, z1 = -X * C.os + Z * C.oc;
    const cy = Y * C.cp - z1 * C.sp, cz = z1 * C.cp + Y * C.sp;
    const s = C.D / (C.D - Math.min(cz * C.k, C.D * 0.8));
    o.x = C.x + x1 * C.k * s; o.y = C.G - (C.yh + (cy - C.yh) * s) * C.k; o.s = s; o.d = cz;
    o.cx = x1; o.cy = cy; o.cz = cz; o.zk = z1;
    return o;
  }
  const pjv = (C, v) => pj(C, v[0], v[1], v[2], {});
  // yaw a vector round the vertical axis: + turns +z (toward the viewer) to +x (screen right)
  const yawV = (v, c, s) => [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul3 = (a, f) => [a[0] * f, a[1] * f, a[2] * f];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp3 = (a, b, f) => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  const bez3 = (p0, p1, p2, p3, f) => { const u = 1 - f, a = u * u * u, b = 3 * u * u * f, c = 3 * u * f * f, d = f * f * f; return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1], a * p0[2] + b * p1[2] + c * p2[2] + d * p3[2]]; };
  // An orthonormal frame from a heading (radians in the ground plane, 0 = +x, pi/2 = +z toward
  // the viewer) and a pitch (+ = nose down). F forward, U up, L = F x U (the part's right side).
  function frame(hd, p) {
    const cp = Math.cos(p), sp = Math.sin(p), ch = Math.cos(hd), sh = Math.sin(hd);
    const F = [cp * ch, -sp, cp * sh], U = [sp * ch, cp, sp * sh];
    return { F, U, L: cross3(F, U) };
  }
  // the heading of a world vector (inverse of frame's hd)
  const headingOf = (v) => Math.atan2(v[2], v[0]);

  // ---------------------------------------------------------------- shading
  // Posterized flat shading: tone 0..3 from the key light, 4 = a specular glint, plus a
  // rim tone where a facet turns away toward the neon behind. Materials are 5-tone ramps.
  function mat(ramp, rim, o) { return Object.assign({ ramp: ramp.map((c) => c), rim, rgb: ramp.map(hex2) }, o || {}); }
  const MAT = {
    skull: mat(['#3a3457', '#5a5486', '#8e9ab4', '#c6d9ee', '#eaf8ff'], '#ff7fd8'),
    skullTop: mat(['#423c62', '#66628f', '#a1adc5', '#d2ecff', '#f1fbff'], '#ff7fd8'),
    jaw: mat(['#2c2848', '#3a3456', '#6e7893', '#97a6c0', '#cfe6f6'], '#ff6ad0'),
    mouth: mat(['#1c0a1f', '#2a0e2c', '#3a1240', '#4a1650', '#5a1a60'], null),
    socket: mat(['#24223a', '#363a58', '#5d6884', '#7f8aa6', '#a8b8cf'], null),
    crest: mat(['#141824', '#1d2232', '#252b3e', '#323a52', '#46506c'], '#ff3ec8'),
    fang: mat(['#8e98ae', '#b7c1d4', '#dfe7f3', '#eef3fa', '#f6f9fd'], null),
    hood: mat(['#1b1f30', '#232a3f', '#2b3249', '#353e59', '#45507a'], '#ff3ec8'),
    hoodBack: mat(['#2a2948', '#3f4166', '#6b7590', '#9cb0c8', '#cfe6f6'], '#ff7fd8'),
    hoodEdge: mat(['#20253a', '#2d3450', '#4a5577', '#6e7ea3', '#9fb6d2'], '#ff7fd8'),
    collar: mat(['#2e3048', '#40486a', '#56617e', '#8fa0bd', '#c9dbef'], '#ff7fd8'),
    collarTop: mat(['#252a40', '#353d5a', '#4a5472', '#7686a6', '#a8bbd6'], null),
    steel: mat(['#141824', '#1b2131', '#252c3e', '#3b4661', '#56648a'], '#3ef0ff'),
    snake: mat(['#2b2a46', '#3a3359', '#5d6884', '#8fa3bf', '#bfeaf6'], '#3ef0ff'),
    missile: mat(['#151a28', '#20263a', '#3a4462', '#5b6886', '#8a9ec0'], '#ff3ec8'),
    gold: mat(['#7a5a10', '#b88a1a', '#ffc94a', '#ffe08a', '#fff1a6'], null),
    halo: mat(['#3a1640', '#6a1e6a', '#b02f9a', '#ff3ec8', '#ff9ee6'], null),
  };
  // tone index for a camera-space unit normal n
  function toneOf(C, n, dim) {
    const l = n[0] * C.L[0] + n[1] * C.L[1] + n[2] * C.L[2];
    let i = l < 0.08 ? 0 : l < 0.42 ? 1 : l < 0.74 ? 2 : 3;
    if (i === 3 && n[0] * C.H[0] + n[1] * C.H[1] + n[2] * C.H[2] > 0.972) i = 4;
    if (dim) i = Math.max(0, i - dim);
    return i;
  }
  function rimOf(C, n) { const r = n[0] * C.R[0] + n[1] * C.R[1] + n[2] * C.R[2]; return r > 0.5 && n[2] < 0.5 ? r : 0; }

  // ---------------------------------------------------------------- meshes
  // A part: vertices in local units (a forward, b up, c the part's right), faces with
  // outward normals (oriented at build time by a hint), decals (flat polygons on the surface,
  // drawn if they face the eye) and neon lines (drawn if their normal faces the eye).
  function mkPart(name) { return { name, V: [], F: [], dec: [], lines: [], hull: null }; }
  function addV(P, a, b, c) { P.V.push(a, b, c); return P.V.length / 3 - 1; }
  function newell(V, idx) {
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[i] * 3, b = idx[(i + 1) % idx.length] * 3;
      nx += (V[a + 1] - V[b + 1]) * (V[a + 2] + V[b + 2]);
      ny += (V[a + 2] - V[b + 2]) * (V[a] + V[b]);
      nz += (V[a] - V[b]) * (V[a + 1] + V[b + 1]);
    }
    return norm3([nx, ny, nz]);
  }
  function centroidOf(V, idx) { let x = 0, y = 0, z = 0; for (const i of idx) { x += V[i * 3]; y += V[i * 3 + 1]; z += V[i * 3 + 2]; } return [x / idx.length, y / idx.length, z / idx.length]; }
  // add a face; hint = a direction the outward normal must agree with (default: away from `ctr`)
  function addF(P, idx, m, hint) { P.F.push({ v: idx, m, hint: hint || null }); return P.F.length - 1; }
  function finish(P) {
    const all = []; for (let i = 0; i < P.V.length / 3; i++) all.push(i);
    const ctr = centroidOf(P.V, all);
    for (const f of P.F) {
      let n = newell(P.V, f.v);
      const h = f.hint || sub3(centroidOf(P.V, f.v), ctr);
      if (dot3(n, h) < 0) { f.v = f.v.slice().reverse(); n = mul3(n, -1); }
      f.n = n;
    }
    for (const d of P.dec) {
      const V = d.pts, n = norm3(polyNormal(V));
      if (dot3(n, d.hint) < 0) { const r = []; for (let i = V.length - 3; i >= 0; i -= 3) r.push(V[i], V[i + 1], V[i + 2]); d.pts = r; d.n = mul3(n, -1); } else d.n = n;
    }
    return P;
  }
  function polyNormal(V) {
    let nx = 0, ny = 0, nz = 0; const n = V.length / 3;
    for (let i = 0; i < n; i++) {
      const a = i * 3, b = ((i + 1) % n) * 3;
      nx += (V[a + 1] - V[b + 1]) * (V[a + 2] + V[b + 2]); ny += (V[a + 2] - V[b + 2]) * (V[a] + V[b]); nz += (V[a] - V[b]) * (V[a + 1] + V[b + 1]);
    }
    return [nx, ny, nz];
  }
  // Loft: sections [{a, ring: [[b, c], ...]}] (same ring length) -> quads between rings;
  // capA: cap the first ring, tip: [a, b, c] a point that closes the last ring as a fan.
  function loft(P, secs, mats, capMat, tip, tipMat) {
    const n = secs[0].ring.length, ids = [];
    for (const s of secs) ids.push(s.ring.map((r) => addV(P, s.a, r[0], r[1])));
    for (let k = 0; k < secs.length - 1; k++) for (let j = 0; j < n; j++) {
      const j2 = (j + 1) % n;
      addF(P, [ids[k][j], ids[k][j2], ids[k + 1][j2], ids[k + 1][j]], mats(j, k));
    }
    if (capMat) addF(P, ids[0].slice(), capMat, [-1, 0, 0]);
    if (tip) { const ti = addV(P, tip[0], tip[1], tip[2]); const L = ids[ids.length - 1]; for (let j = 0; j < n; j++) addF(P, [L[j], L[(j + 1) % n], ti], tipMat ? tipMat(j) : mats(j, secs.length - 1)); }
    return ids;
  }
  // a thin plate (fin / horn) from a local triangle or quad, thickness th along `side` (unit)
  function plate(P, pts, th, m, side) {
    side = side || [0, 0, 1];
    const A = pts.map((p) => addV(P, p[0] + side[0] * th, p[1] + side[1] * th, p[2] + side[2] * th));
    const B = pts.map((p) => addV(P, p[0] - side[0] * th, p[1] - side[1] * th, p[2] - side[2] * th));
    addF(P, A.slice(), m, side.slice());
    addF(P, B.slice(), m, mul3(side, -1));
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      const e = sub3(pts[j], pts[i]), ctr = mul3(add3(pts[0], add3(pts[1], pts[2])), 1 / 3);
      const mid = mul3(add3(pts[i], pts[j]), 0.5);
      addF(P, [A[i], A[j], B[j], B[i]], m, sub3(mid, ctr));
      void e;
    }
  }
  function addDecal(P, pts3, fill, hint, o) { P.dec.push(Object.assign({ pts: pts3.flat(), fill, hint }, o || {})); }
  function addLine(P, pts3, col, w, hint, o) { P.lines.push(Object.assign({ pts: pts3.flat(), col, w, n: norm3(hint) }, o || {})); }

  // ---------------------------------------------------------------- mesh renderer
  // xf: { o: [x,y,z] world origin, a, b, c: world unit axes of the local a/b/c, sc: units per local unit }
  // o:  { dim 0..2 (tone shift: parts behind the spire), rimPx, alpha, mats: {name: MAT} overrides,
  //       decals: bool, onDecal(d) -> fill | null (damage swaps), hide: Set of face indices }
  const MP = { sx: new Float64Array(512), sy: new Float64Array(512), sd: new Float64Array(512) };
  const QP = {};
  function projPart(C, P, xf) {
    const n = P.V.length / 3, V = P.V, o = xf.o, a = xf.a, b = xf.b, c = xf.c, sc = xf.sc;
    if (MP.sx.length < n) { MP.sx = new Float64Array(n * 2); MP.sy = new Float64Array(n * 2); MP.sd = new Float64Array(n * 2); }
    for (let i = 0; i < n; i++) {
      const x = V[i * 3] * sc, y = V[i * 3 + 1] * sc, z = V[i * 3 + 2] * sc;
      pj(C, o[0] + a[0] * x + b[0] * y + c[0] * z, o[1] + a[1] * x + b[1] * y + c[1] * z, o[2] + a[2] * x + b[2] * y + c[2] * z, QP);
      MP.sx[i] = QP.x; MP.sy[i] = QP.y; MP.sd[i] = QP.d;
    }
    return n;
  }
  function hull(n, out) {
    const idx = []; for (let i = 0; i < n; i++) idx.push(i);
    idx.sort((p, q) => MP.sx[p] - MP.sx[q] || MP.sy[p] - MP.sy[q]);
    const cr = (o, a, b) => (MP.sx[a] - MP.sx[o]) * (MP.sy[b] - MP.sy[o]) - (MP.sy[a] - MP.sy[o]) * (MP.sx[b] - MP.sx[o]);
    const lo = [], up = [];
    for (const p of idx) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = idx.length - 1; i >= 0; i--) { const p = idx[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop();
    const h = lo.concat(up);
    out.length = 0; for (const i of h) out.push(MP.sx[i], MP.sy[i]);
    return out;
  }
  const HULL = [], CN = [0, 0, 0];
  const xfN = (xf, n) => [xf.a[0] * n[0] + xf.b[0] * n[1] + xf.c[0] * n[2], xf.a[1] * n[0] + xf.b[1] * n[1] + xf.c[1] * n[2], xf.a[2] * n[0] + xf.b[2] * n[1] + xf.c[2] * n[2]];
  function drawPart(ctx, C, P, xf, o) {
    o = o || {};
    const n = projPart(C, P, xf);
    const sx = MP.sx, sy = MP.sy, sd = MP.sd;
    const rimPx = o.rimPx == null ? Math.max(0.8, xf.sc * C.k * 0.55) : o.rimPx;
    ctx.save();
    if (o.alpha != null && o.alpha < 1) ctx.globalAlpha = o.alpha;
    ctx.lineJoin = 'round';
    // 1. the part's own bold outline: its projected hull, fattened by the rim width
    if (rimPx > 0 && o.outline !== false) {
      hull(n, HULL);
      ctx.beginPath(); ctx.moveTo(HULL[0], HULL[1]); for (let i = 2; i < HULL.length; i += 2) ctx.lineTo(HULL[i], HULL[i + 1]); ctx.closePath();
      ctx.fillStyle = o.rimCol || HY.rim; ctx.strokeStyle = o.rimCol || HY.rim; ctx.lineWidth = rimPx * 2; ctx.fill(); ctx.stroke();
    }
    // 2. facets: front facing (screen winding), sorted far to near, flat posterized shade
    const vis = [];
    for (let fi = 0; fi < P.F.length; fi++) {
      const f = P.F[fi]; if (o.hide && o.hide.has(fi)) continue;
      const v = f.v; let ar = 0, dd = 0;
      for (let i = 0; i < v.length; i++) { const p = v[i], q = v[(i + 1) % v.length]; ar += sx[p] * sy[q] - sx[q] * sy[p]; dd += sd[p]; }
      if (ar > -0.02) continue;                         // back facing (y-down screen: front faces wind negative)
      vis.push(fi, dd / v.length);
    }
    const ord = []; for (let i = 0; i < vis.length; i += 2) ord.push(i);
    ord.sort((p, q) => vis[p + 1] - vis[q + 1]);
    ctx.lineWidth = Math.max(0.6, rimPx * 0.35);
    for (const oi of ord) {
      const f = P.F[vis[oi]], M = (o.mats && o.mats[f.m]) || MAT[f.m] || MAT.skull;
      const n0 = f.n[0], n1 = f.n[1], n2 = f.n[2];
      const wx = xf.a[0] * n0 + xf.b[0] * n1 + xf.c[0] * n2, wy = xf.a[1] * n0 + xf.b[1] * n1 + xf.c[1] * n2, wz = xf.a[2] * n0 + xf.b[2] * n1 + xf.c[2] * n2;
      const x1 = wx * C.oc + wz * C.os, z1 = -wx * C.os + wz * C.oc;
      CN[0] = x1; CN[1] = wy * C.cp - z1 * C.sp; CN[2] = z1 * C.cp + wy * C.sp;
      const cn = CN;
      let col;
      if (M.emit) col = M.ramp[2];
      else {
        const ti = toneOf(C, cn, o.dim || 0), rr = M.rim ? rimOf(C, cn) : 0;
        col = rr > 0.62 && !o.dim ? M.rim : M.ramp[ti];
      }
      const v = f.v;
      ctx.beginPath(); ctx.moveTo(sx[v[0]], sy[v[0]]); for (let i = 1; i < v.length; i++) ctx.lineTo(sx[v[i]], sy[v[i]]); ctx.closePath();
      ctx.fillStyle = col; ctx.strokeStyle = col; ctx.fill(); ctx.stroke();
    }
    // 3. decals + neon lines on the facing side
    if (o.decals !== false) {
      for (const d of P.dec) {
        if (d.show && !d.show(o)) continue;
        const fill = o.onDecal ? o.onDecal(d) : d.fill; if (!fill) continue;
        const pts = d.pts, m = pts.length / 3;
        let ar = 0; const xs = [], ys = [];
        for (let i = 0; i < m; i++) {
          const x = pts[i * 3] * xf.sc, y = pts[i * 3 + 1] * xf.sc, z = pts[i * 3 + 2] * xf.sc;
          pj(C, xf.o[0] + xf.a[0] * x + xf.b[0] * y + xf.c[0] * z, xf.o[1] + xf.a[1] * x + xf.b[1] * y + xf.c[1] * z, xf.o[2] + xf.a[2] * x + xf.b[2] * y + xf.c[2] * z, QP);
          xs.push(QP.x); ys.push(QP.y);
        }
        for (let i = 0; i < m; i++) { const j = (i + 1) % m; ar += xs[i] * ys[j] - xs[j] * ys[i]; }
        if (ar > -0.01) continue;
        ctx.beginPath(); ctx.moveTo(xs[0], ys[0]); for (let i = 1; i < m; i++) ctx.lineTo(xs[i], ys[i]); ctx.closePath();
        ctx.fillStyle = typeof fill === 'function' ? fill(o) : fill; ctx.fill();
        if (d.glow && o.glowA !== 0) { let cx = 0, cy = 0; for (let i = 0; i < m; i++) { cx += xs[i]; cy += ys[i]; } glow(ctx, cx / m, cy / m, d.glow * xf.sc * C.k, d.glowRgba || CYAN, (d.glowA || 0.3) * (o.glowA == null ? 1 : o.glowA)); }
        const dg = o.decGlow ? o.decGlow(d) : null;
        if (dg) { let cx = 0, cy = 0; for (let i = 0; i < m; i++) { cx += xs[i]; cy += ys[i]; } glow(ctx, cx / m, cy / m, dg[0] * xf.sc * C.k, dg[1], dg[2]); }
      }
      ctx.lineCap = 'round';
      for (const L of P.lines) {
        if (L.show && !L.show(o)) continue;
        const wn = xfN(xf, L.n), cn = camVec(C, wn[0], wn[1], wn[2]);
        if (cn[2] < 0.06) continue;
        const pts = L.pts, m = pts.length / 3;
        ctx.beginPath();
        for (let i = 0; i < m; i++) {
          const x = pts[i * 3] * xf.sc, y = pts[i * 3 + 1] * xf.sc, z = pts[i * 3 + 2] * xf.sc;
          pj(C, xf.o[0] + xf.a[0] * x + xf.b[0] * y + xf.c[0] * z, xf.o[1] + xf.a[1] * x + xf.b[1] * y + xf.c[1] * z, xf.o[2] + xf.a[2] * x + xf.b[2] * y + xf.c[2] * z, QP);
          i ? ctx.lineTo(QP.x, QP.y) : ctx.moveTo(QP.x, QP.y);
        }
        const col = o.lineCol ? o.lineCol(L) : L.col; if (!col) continue;
        const ww = Math.max(0.8, L.w * xf.sc * C.k * (0.4 + 0.6 * cn[2]));
        if (L.glow) { ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = (o.alpha == null ? 1 : o.alpha) * 0.3 * (o.neon == null ? 1 : o.neon); ctx.strokeStyle = col; ctx.lineWidth = ww * 3; ctx.stroke(); ctx.restore(); }
        ctx.strokeStyle = col; ctx.lineWidth = ww; ctx.stroke();
      }
    }
    ctx.restore();
  }
  // a world transform for a part: origin, frame {F, U, L}, scale
  const XF = (o, fr, sc) => ({ o, a: fr.F, b: fr.U, c: fr.L, sc });
  // the transform of a part's local point
  const xfP = (xf, p) => [xf.o[0] + (xf.a[0] * p[0] + xf.b[0] * p[1] + xf.c[0] * p[2]) * xf.sc, xf.o[1] + (xf.a[1] * p[0] + xf.b[1] * p[1] + xf.c[1] * p[2]) * xf.sc, xf.o[2] + (xf.a[2] * p[0] + xf.b[2] * p[1] + xf.c[2] * p[2]) * xf.sc];

  // ================================================================ THE HYDRA'S MESHES (built once)
  // Viper skull, local units: a forward (snout tip at +28), b up, c to the head's right side.
  // The same skull serves the side heads, the middle head (with a cobra hood and brow horns),
  // the Overlord's heads and (scaled down) the spark snakes.
  const SKULL = [
    { a: -4.5, top: 6.0, hw: 5.4, mid: 2.2, bot: -1.6 },
    { a: 2.5, top: 9.6, hw: 7.2, mid: 3.8, bot: -2.0 },
    { a: 10.5, top: 10.2, hw: 6.6, mid: 4.1, bot: -1.5 },
    { a: 17.5, top: 7.0, hw: 4.8, mid: 2.7, bot: -1.0 },
    { a: 25.0, top: 2.9, hw: 2.5, mid: 1.1, bot: -0.6 },
  ];
  const skRing = (s) => [[s.top, 0], [s.top - 1.4, s.hw * 0.6], [s.mid, s.hw], [s.bot, s.hw * 0.78], [s.bot, -s.hw * 0.78], [s.mid, -s.hw], [s.top - 1.4, -s.hw * 0.6]];
  function skAt(a) {
    let i = 0; while (i < SKULL.length - 2 && a > SKULL[i + 1].a) i++;
    const p = SKULL[i], q = SKULL[i + 1], f = clamp01((a - p.a) / (q.a - p.a));
    return { a, top: lerp(p.top, q.top, f), hw: lerp(p.hw, q.hw, f), mid: lerp(p.mid, q.mid, f), bot: lerp(p.bot, q.bot, f) };
  }
  // a point on the skull's SIDE at (a, b), side +1 = right (c+), lifted off the surface
  function onSide(a, b, side, lift) {
    const s = skAt(a), pr = [[s.top, 0], [s.top - 1.4, s.hw * 0.6], [s.mid, s.hw], [s.bot, s.hw * 0.78]];
    let c = pr[3][1];
    if (b >= pr[0][0]) c = 0;
    else for (let i = 0; i < 3; i++) { const p = pr[i], q = pr[i + 1]; if (b <= p[0] && b >= q[0]) { c = lerp(p[1], q[1], (p[0] - b) / ((p[0] - q[0]) || 1)); break; } }
    return [a, b, side * (c + (lift == null ? 0.14 : lift))];
  }
  // a point on the skull's TOP at (a, c)
  function onTop(a, c, lift) {
    const s = skAt(a), w = s.hw * 0.6, f = clamp01(Math.abs(c) / w);
    return [a, s.top - 1.4 * f + (lift == null ? 0.14 : lift), c];
  }
  const sideHint = (side) => [0, 0.25, side];

  function buildSkull(o) {
    o = o || {};
    const P = mkPart('skull');
    const secs = SKULL.map((s) => ({ a: s.a, ring: skRing(s) }));
    loft(P, secs, (j) => (j === 0 || j === 6 ? 'skullTop' : j === 3 ? 'jaw' : 'skull'), 'socket', [28.2, 0.5, 0], (j) => (j === 0 || j === 6 ? 'skullTop' : j === 3 ? 'jaw' : 'skull'));
    const visorCol = o.visorCol || 'rgba(62,240,255,0.95)', visorDeep = o.visorDeep || 'rgba(22,159,189,0.95)';
    for (const sd of [-1, 1]) {
      // brow ridge, visor socket, the visor, its lower lens, the cheek neon, the nostril vent
      addDecal(P, [onSide(5.6, 8.7, sd, 0.2), onSide(17.4, 6.5, sd, 0.2), onSide(18.6, 5.2, sd, 0.2), onSide(6.0, 7.3, sd, 0.2)], '#2a3046', sideHint(sd));
      addDecal(P, [onSide(6.2, 7.3, sd, 0.22), onSide(18.3, 5.3, sd, 0.22), onSide(17.7, 2.5, sd, 0.22), onSide(6.8, 4.1, sd, 0.22)], '#0f2a36', sideHint(sd), { kind: 'socket', side: sd });
      addDecal(P, [onSide(7, 6.7, sd, 0.3), onSide(17.5, 4.8, sd, 0.3), onSide(17, 3.2, sd, 0.3), onSide(7.6, 4.7, sd, 0.3)], visorCol, sideHint(sd), { kind: 'visor', side: sd, glow: 7, glowRgba: o.visorRgba || CYAN, glowA: 0.28 });
      addDecal(P, [onSide(7.6, 4.7, sd, 0.34), onSide(17, 3.2, sd, 0.34), onSide(16.8, 2.7, sd, 0.34), onSide(7.9, 4.0, sd, 0.34)], visorDeep, sideHint(sd), { kind: 'visorLo', side: sd });
      addLine(P, [onSide(-2, 2.4, sd, 0.25), onSide(4, 1.6, sd, 0.25), onSide(13, 2.2, sd, 0.25), onSide(20, 1.2, sd, 0.25)], o.neonCol || HY.pink, 0.55, [0, -0.1, sd], { kind: 'cheek', side: sd });
      addDecal(P, [onTop(22.8, sd * 0.9, 0.15), onTop(24.6, sd * 0.8, 0.15), onTop(24.5, sd * 1.5, 0.15), onTop(22.7, sd * 1.7, 0.15)], '#1b2232', [0, 1, 0]);
    }
    return finish(P);
  }
  function buildJaw() {
    const P = mkPart('jaw');
    const J = [{ a: -1, top: -1.7, hw: 4.4, bot: -5.6 }, { a: 12, top: -1.4, hw: 3.5, bot: -6.5 }, { a: 23, top: -0.9, hw: 1.6, bot: -3.4 }];
    const ring = (s) => [[s.top, s.hw], [s.bot + 0.9, s.hw * 0.74], [s.bot, 0], [s.bot + 0.9, -s.hw * 0.74], [s.top, -s.hw]];
    loft(P, J.map((s) => ({ a: s.a, ring: ring(s) })), (j) => (j === 4 ? 'mouth' : 'jaw'), 'jaw', [25.6, -1.0, 0], (j) => (j === 4 ? 'mouth' : 'jaw'));
    for (const sd of [-1, 1]) addLine(P, [[1.5, -4.1, sd * 4.5], [12, -4.4, sd * 3.75], [21.5, -2.7, sd * 1.95]], HY.pink, 0.55, [0, -0.15, sd], { kind: 'jawNeon' });
    return finish(P);
  }
  // fang = a small tetrahedron: base on a surface, tip pointing `dir`
  function tetra(P, base, tip, m) {
    const ids = base.map((p) => addV(P, p[0], p[1], p[2])), ti = addV(P, tip[0], tip[1], tip[2]);
    const ctr = mul3(add3(add3(base[0], base[1]), add3(base[2], tip)), 0.25);
    const face = (a, b, c, pa, pb, pc) => addF(P, [a, b, c], m, sub3(mul3(add3(add3(pa, pb), pc), 1 / 3), ctr));
    face(ids[0], ids[1], ids[2], base[0], base[1], base[2]);
    face(ids[0], ids[1], ti, base[0], base[1], tip); face(ids[1], ids[2], ti, base[1], base[2], tip); face(ids[2], ids[0], ti, base[2], base[0], tip);
  }
  function buildFangs(up) {
    const P = mkPart('fangs');
    for (const sd of [-1, 1]) {
      if (up) { tetra(P, [[19.3, -1.3, sd * 1.4], [21.3, -1.3, sd * 1.4], [20.3, -1.3, sd * 0.6]], [20.3, 1.9, sd * 1.15], 'fang'); continue; }
      tetra(P, [[22.3, -0.4, sd * 1.5], [24.5, -0.3, sd * 1.4], [23.4, -0.4, sd * 0.7]], [23.5, -4.3, sd * 1.25], 'fang');
      tetra(P, [[17.1, -0.7, sd * 2.4], [19.3, -0.6, sd * 2.2], [18.2, -0.7, sd * 1.5]], [18.2, -3.8, sd * 2.1], 'fang');
    }
    return finish(P);
  }
  // swept crest fins (thin plates on the skull's centre line), neon on the leading edge
  const FIN_PTS = [[[-2.5, 5.5, 0], [-13, 14.5, 0], [1, 8.2, 0]], [[2.8, 8.9, 0], [-3.6, 19.2, 0], [7.3, 9.9, 0]], [[8, 10, 0], [5.6, 16.6, 0], [12.2, 9.9, 0]]];
  const FIN_BROKEN = [[2.8, 8.9, 0], [1.0, 12.4, 0], [2.3, 12.0, 0], [1.9, 13.4, 0], [4.1, 11.2, 0], [7.3, 9.9, 0]];
  function buildFin(pts, broken) {
    const P = mkPart('fin');
    plate(P, pts, 0.55, 'crest', [0, 0, 1]);
    for (const sd of [-1, 1]) {
      const a = pts[0], b = broken ? pts[1] : pts[1];
      addLine(P, [[a[0] + 0.8, a[1] + 0.1, sd * 0.6], [b[0], b[1], sd * 0.6]], HY.pink, 0.55, [0, 0, sd], { kind: 'fin', glow: true });
    }
    return finish(P);
  }
  // the cobra hood behind the middle head: a curved plate with thickness (front, back, rim)
  const HOOD_SC = 0.86;                               // the hood's size relative to the skull
  const HOOD_OUT = [[0, 21.4], [8, 20.6], [15, 16.6], [20, 9], [20.6, 2], [17.6, -4], [11, -8.6], [6.2, -11.6], [4.4, -15.4], [-4.4, -15.4], [-6.2, -11.6], [-11, -8.6], [-17.6, -4], [-20.6, 2], [-20, 9], [-15, 16.6], [-8, 20.6]].map(([c, b]) => [c * HOOD_SC, 3 + (b - 3) * HOOD_SC]);
  const hoodA = (c, b) => -6.2 + 0.0105 * c * c + 0.0035 * (b - 3) * (b - 3);
  const onHood = (c, b, lift) => { c *= HOOD_SC; b = 3 + (b - 3) * HOOD_SC; return [hoodA(c, b) + (lift == null ? 0.18 : lift), b, c]; };
  function buildHood() {
    const P = mkPart('hood'), TH = 1.8;
    const fc = addV(P, hoodA(0, 3), 3, 0), bc = addV(P, hoodA(0, 3) - TH, 3, 0);
    const F = HOOD_OUT.map(([c, b]) => addV(P, hoodA(c, b), b, c)), B = HOOD_OUT.map(([c, b]) => addV(P, hoodA(c, b) - TH, b, c));
    const n = HOOD_OUT.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ci = HOOD_OUT[i], cj = HOOD_OUT[j];
      const mc = (ci[0] + cj[0]) / 2, mb = (ci[1] + cj[1]) / 2;
      const nrmF = norm3([1, -0.007 * (mb - 3), -0.021 * mc]);
      addF(P, [fc, F[i], F[j]], 'hood', nrmF);
      addF(P, [bc, B[j], B[i]], 'hoodBack', mul3(nrmF, -1));
      addF(P, [F[i], B[i], B[j], F[j]], 'hoodEdge', [0, mb - 3, mc]);
    }
    // the inner panel, the lit top band, neon chevrons (the cobra's "eyes" made circuitry), cyan dots
    const sc = (k) => HOOD_OUT.map(([c, b]) => onHood((c / HOOD_SC) * k, 3 + ((b - 3) / HOOD_SC) * k, 0.2));
    addDecal(P, sc(0.86), HY.hoodPanel, [1, 0, 0]);
    addDecal(P, [onHood(-8, 20.6, 0.25), onHood(0, 21.4, 0.25), onHood(8, 20.6, 0.25), onHood(15, 16.6, 0.25), onHood(13.6, 15.8, 0.25), onHood(7.2, 19.2, 0.25), onHood(0, 19.9, 0.25), onHood(-7.2, 19.2, 0.25), onHood(-13.6, 15.8, 0.25), onHood(-15, 16.6, 0.25)], HY.hoodLite, [1, 0, 0]);
    for (const sx of [-1, 1]) {
      addLine(P, [onHood(sx * 9, 16.4, 0.3), onHood(sx * 15.6, 10, 0.3), onHood(sx * 16.4, 2.5, 0.3), onHood(sx * 12.4, -3.6, 0.3)], HY.pink, 0.75, [1, 0, sx * -0.1], { kind: 'chev', glow: true });
      addLine(P, [onHood(sx * 10.4, 8.2, 0.3), onHood(sx * 13.6, 5.4, 0.3), onHood(sx * 10.6, 1, 0.3)], HY.pink, 0.6, [1, 0, 0], { kind: 'chev' });
      for (const [c, b] of [[17.6, 5.6], [13.6, -5], [6, 19.2]]) {
        const q = 0.8; addDecal(P, [onHood(sx * c - q, b - q, 0.32), onHood(sx * c + q, b - q, 0.32), onHood(sx * c + q, b + q, 0.32), onHood(sx * c - q, b + q, 0.32)], HY.cyan, [1, 0, 0], { kind: 'dot' });
      }
    }
    return finish(P);
  }
  // swept brow horns of the middle head (plates)
  function buildHorn(sx) {
    const P = mkPart('horn');
    const a = [6, 9.4, sx * 3.4], b = [-3.5, 20.5, sx * 15.5], c = [1.6, 10.2, sx * 7.4];
    const n = norm3(cross3(sub3(b, a), sub3(c, a)));
    plate(P, [a, b, c], 0.5, 'crest', n);
    for (const sd of [-1, 1]) addLine(P, [add3(a, mul3(n, sd * 0.55)), add3(b, mul3(n, sd * 0.55))], HY.pink, 0.6, mul3(n, sd), { kind: 'fin', glow: true });
    return finish(P);
  }
  // the collar: a 12-sided ring round the top of the body, studded with lights
  function buildCollar() {
    const P = mkPart('collar'), N = 12, r0 = 1, r1 = 0.7, h = 0.22;
    const O = [], T = [], I = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU, ca = Math.cos(a), sa = Math.sin(a);
      O.push(addV(P, ca * r0, -h, sa * r0)); T.push(addV(P, ca * r0 * 0.94, h, sa * r0 * 0.94)); I.push(addV(P, ca * r1, h * 0.8, sa * r1));
    }
    addF(P, I.slice(), 'socket', [0, 1, 0]);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N, am = ((i + 0.5) / N) * TAU;
      addF(P, [O[i], O[j], T[j], T[i]], 'collar', [Math.cos(am), 0.2, Math.sin(am)]);
      addF(P, [T[i], T[j], I[j], I[i]], 'collarTop', [Math.cos(am) * 0.3, 1, Math.sin(am) * 0.3]);
      if (i % 2 === 0) {
        const p = (a, b) => [Math.cos(am + a) * (r0 * 0.99 + 0.02), b, Math.sin(am + a) * (r0 * 0.99 + 0.02)];
        addDecal(P, [p(-0.07, -0.08), p(0.07, -0.08), p(0.07, 0.07), p(-0.07, 0.07)], (i / 2) % 2 ? HY.pink : HY.cyan, [Math.cos(am), 0, Math.sin(am)], { kind: 'stud', idx: i / 2 });
      }
    }
    return finish(P);
  }
  // Glitch Missile: a hex body, a cyan nose cone, four tail fins, magenta bands
  function buildMissile() {
    const P = mkPart('missile'), r = 0.46;
    const hex = () => { const out = []; for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU + Math.PI / 6; out.push([Math.sin(a) * r, Math.cos(a) * r]); } return out; };
    loft(P, [{ a: -1.5, ring: hex() }, { a: 0.6, ring: hex() }], () => 'missile', 'missile', [1.7, 0, 0], () => 'nose');
    for (let q = 0; q < 4; q++) {
      const a = (q / 4) * TAU + Math.PI / 4, ca = Math.cos(a), sa = Math.sin(a);
      const pt = (x, rr) => [x, ca * rr, sa * rr];
      plate(P, [pt(-1.6, 0.4), pt(-1.62, 1.0), pt(-0.9, 0.4)], 0.06, 'missile', [0, -sa, ca]);
    }
    for (const x of [-0.9, -0.4]) for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * TAU + Math.PI / 6, a1 = ((i + 1) / 6) * TAU + Math.PI / 6, rr = r + 0.02;
      const am = (a0 + a1) / 2;
      addDecal(P, [[x, Math.cos(a0) * rr, Math.sin(a0) * rr], [x + 0.24, Math.cos(a0) * rr, Math.sin(a0) * rr], [x + 0.24, Math.cos(a1) * rr, Math.sin(a1) * rr], [x, Math.cos(a1) * rr, Math.sin(a1) * rr]], HY.pink, [0, Math.cos(am), Math.sin(am)]);
    }
    return finish(P);
  }
  MAT.nose = mat(['#126f86', '#169fbd', '#3ef0ff', '#8af6ff', '#c8fbff'], null);
  // one halo segment (the Overlord's crown ring is assembled from twelve)
  function buildHaloSeg() {
    const P = mkPart('haloSeg');
    const a0 = -0.23, a1 = 0.23, R0 = 0.9, R1 = 1.0, th = 0.045, ids = [];
    for (const a of [a0, a1]) for (const rr of [R0, R1]) for (const z of [-th, th]) ids.push(addV(P, Math.cos(a) * rr, Math.sin(a) * rr, z));
    const q = (a, b, c, d, m, h) => addF(P, [ids[a], ids[b], ids[c], ids[d]], m, h);
    q(1, 3, 7, 5, 'halo', [0, 0, 1]); q(0, 4, 6, 2, 'halo', [0, 0, -1]);
    q(2, 6, 7, 3, 'haloEdge', [1, 0, 0]); q(0, 1, 5, 4, 'haloEdge', [-1, 0, 0]);
    q(0, 2, 3, 1, 'haloEdge', [0, -1, 0]); q(4, 5, 7, 6, 'haloEdge', [0, 1, 0]);
    for (const z of [-1, 1]) {
      const arc = (rr) => { const out = []; for (let i = 0; i <= 6; i++) { const a = a0 + ((a1 - a0) * i) / 6; out.push([Math.cos(a) * rr, Math.sin(a) * rr, z * (th + 0.004)]); } return out; };
      addLine(P, arc(R1 - 0.012), HY.pink, 0.016, [0, 0, z], { glow: true });
      addLine(P, arc(R0 + 0.012), HY.cyan, 0.01, [0, 0, z]);
    }
    return finish(P);
  }
  MAT.halo = mat(['#24102c', '#3c1446', '#5c1c66', '#7a2486', '#a03aa6'], null);
  MAT.haloEdge = mat(['#1a0c22', '#2e1238', '#4a1a56', '#6a2276', '#8c3496'], null);
  const PART = {
    skull: buildSkull(), jaw: buildJaw(), fangs: buildFangs(false), fangsUp: buildFangs(true),
    fins: FIN_PTS.map((p) => buildFin(p)), finBroken: buildFin(FIN_BROKEN.slice(0, 3)),
    hood: buildHood(), horns: [buildHorn(-1), buildHorn(1)], collar: buildCollar(),
    missile: buildMissile(), haloSeg: buildHaloSeg(),
    snakeSkull: buildSkull({ visorCol: 'rgba(255,62,200,0.95)', visorDeep: 'rgba(161,42,134,0.95)', visorRgba: PINK, neonCol: HY.cyan }),
  };

  // ================================================================ SPECIES CONFIGS (3D)
  // Design units: the S hydra's hood top is ~104 units above the roof. Head p = the head's
  // neck socket relative to the collar (boss-local, before yaw); hd = heading in the ground
  // plane (0 = +x, pi/2 = toward the viewer); pitch + = nose down; hs = head scale.
  const HYDRA = {
    top: 104,
    coil: { R0: 27, R1: 17, y0: 7.6, y1: 40, turns: 2.25, w0: 8, w1: 15, rise: 52, lean: 4 },
    tail: { len: 0.2 },
    heads: [
      { kind: 'side', p: [-33, 9, 6], hd: Math.PI - 0.36, pitch: 0.1, hs: 1.45 },
      { kind: 'front', p: [0, 17, 2], hd: Math.PI / 2, pitch: 0.2, hs: 1.4 },
      { kind: 'side', p: [33, 9, 6], hd: 0.36, pitch: 0.1, hs: 1.45 },
    ],
    neckW: [11, 8.5], collarR: 15,
    spire: { h: 66, arm: 18, base: 20, cableY: -60 },
  };
  // HYDRA OVERLORD in the same units (2x size S: top ~208). Heads 3/4/5 are the hydra's own
  // three (magenta spines); the other six are the braided spark-snake necks (cyan, two strands).
  const OVER = {
    top: 208,
    coil: { R0: 42, R1: 28, y0: 10, y1: 77, turns: 2.75, w0: 12, w1: 25, rise: 94, lean: 6 },
    tail: { len: 0.16 },
    heads: [
      { kind: 'side', braid: 1, p: [-42, 64, -18], hd: Math.PI - 0.16, pitch: -0.2, hs: 1.5 },
      { kind: 'side', braid: 1, p: [-84, 26, -12], hd: Math.PI - 0.04, pitch: 0.12, hs: 1.55 },
      { kind: 'side', braid: 1, p: [-68, 50, 4], hd: Math.PI - 0.28, pitch: -0.06, hs: 1.6 },
      { kind: 'side', p: [-58, 6, 14], hd: Math.PI - 0.46, pitch: 0.26, hs: 1.6 },
      { kind: 'front', p: [0, 33, 4], hd: Math.PI / 2, pitch: 0.2, hs: 1.95 },
      { kind: 'side', p: [58, 6, 14], hd: 0.46, pitch: 0.26, hs: 1.6 },
      { kind: 'side', braid: 1, p: [68, 50, 4], hd: 0.28, pitch: -0.06, hs: 1.6 },
      { kind: 'side', braid: 1, p: [84, 26, -12], hd: 0.04, pitch: 0.12, hs: 1.55 },
      { kind: 'side', braid: 1, p: [42, 64, -18], hd: 0.16, pitch: -0.2, hs: 1.5 },
    ],
    neckW: [15, 11], collarR: 25,
  };
  const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
  // THE SCALE (REVISION 2, owner 2026-10-16). A player tank on the fight screen is
  // u = min(0.08 h, 0.0368 w) tall (20% smaller than before; 32 px at 874x402, never under the
  // ~26 px the owner needs to spot his own tank), and the boss ladder is S 4.0u, M 4.6u (x1.15),
  // L 5.2u (x1.3), MEGA 8.0u (2x S). draw() and drawMega() take u from the caller; the battle
  // scenes, the mega view and the fusion use TANK_U; the turn close-up uses 0.8x its old camera u
  // and eases its zoom out so the hydra keeps the same framing.
  const TANK_U = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const S_TANKS = 4.0, MEGA_TANKS = 8.0;
  const HEIGHTS = Object.freeze({ S: S_TANKS, M: S_TANKS * SIZE_MUL.M, L: S_TANKS * SIZE_MUL.L, mega: MEGA_TANKS });
  // The battle scenes perch the hydra on a TALL rooftop antenna spire: its power
  // cables hang from the cross-arm high above the tanks, so the phase-2 cable run
  // passes OVER the players instead of through them. draw() keeps the compact
  // spire so a roster card's silhouette stays the creature's own.
  // REVISION 2: the hydra grew 1.23x on screen (4.0 x 0.8 / 2.6) but the antenna tower is part of the
  // skyline, so it keeps its approved on-screen height and cable line (its units x 0.8125); the mast
  // keeps its width in hydra units so the coil still wraps it snugly.
  const SPIRE_F = 2.6 / (S_TANKS * 0.8);
  const SPIRE_TALL = { h: 150 * SPIRE_F, arm: 22 * SPIRE_F, base: 22, cableY: -138 * SPIRE_F, needle: 26 * SPIRE_F };
  const stageOf = (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3);
  // critical (< 10%): the neon dips now and then (smooth dips, never a strobe)
  function neonDip(t, reduced) {
    if (reduced) return 0.72;
    const n = Math.floor(t * 1.25), f = t * 1.25 - n;
    const d = hash(n * 7.7 + 1) > 0.42 ? Math.sin(Math.PI * clamp01((f - 0.25) / 0.4)) : 0;
    return 1 - 0.62 * d * d;
  }

  // ================================================================ BODY PATHS (world space)
  function coilPt(s, P, CF) {
    const c = CF.coil, br = P.reduced ? 0 : Math.sin(P.t * 1.6) * 0.012, sw = 1 + (P.swell || 0), yaw = P.yaw || 0;
    if (s > 1) {                                       // the rise: out of the top loop, up into the collar
      const f = (s - 1) / 0.1, lz = c.R1 + c.lean * f * f;
      return { p: [lz * Math.sin(yaw), lerp(c.y1, c.rise, f) * (1 + br), lz * Math.cos(yaw)], w: c.w1 * sw };
    }
    if (s < 0) {                                       // the tail: off the bottom loop, out and forward over the plinth
      const th0 = -c.turns * TAU + yaw * 0.35, f = -s / CF.tail.len;
      const o = [Math.sin(th0), 0, Math.cos(th0)], bk = [-Math.cos(th0), 0, Math.sin(th0)];
      const p0 = [c.R0 * o[0], c.y0, c.R0 * o[2]];
      const flick = (P.reduced ? 0.3 : 1) * Math.sin(P.t * 2.1 + 0.7) * 2.6 * f * f;
      const q = bez3(p0, add3(p0, mul3(bk, 7)), add3(add3(p0, mul3(bk, 9)), add3(mul3(o, 9), [0, -0.6, 5])), add3(add3(p0, mul3(bk, 6)), add3(mul3(o, 19), [0, -1.4 + flick, 12])), f);
      return { p: q, w: lerp(c.w0, c.w0 * 0.3, f) * sw };
    }
    const th = -(1 - s) * c.turns * TAU + yaw * (0.35 + 0.65 * s), R = lerp(c.R0, c.R1, s);
    return { p: [R * Math.sin(th), lerp(c.y0, c.y1, s) * (1 + br), R * Math.cos(th)], w: lerp(c.w0, c.w1, s) * sw };
  }
  function cabY(cb, X) { const f = clamp01((X - cb.ax) / ((cb.bx - cb.ax) || 1)); return lerp(cb.ay, cb.by, f) + cb.sag * 4 * f * (1 - f); }
  // Wrapped round a power cable: the loops are fixed to the WORLD (a travelling body flows
  // through them like a real serpent), passing over the wire, down the far side, under it
  // and up the near side, hanging a little with their weight.
  function cablePt(s, P, CF) {
    const cb = P.cab, k = P.k, c = CF.coil, sc = clamp(s, 0, 1);
    const Xp = cb.xh - cb.dir * (1 - sc) * cb.L, yc = cabY(cb, Xp);
    const X = (Xp - P.x) / k, Yc = (P.G - yc) / k;
    const ph = ((Xp + (cb.slide || 0)) / cb.lam) * TAU;
    let w = lerp(c.w0 * 1.25, c.w1 * 1.05, sc);
    let x = X, y = Yc + 1.5 + Math.cos(ph) * 5.5 - (0.5 - 0.5 * Math.cos(ph)) * 6, z = Math.sin(ph) * 8;
    if (s > 0.84) { const f = ease((s - 0.84) / 0.26); x += cb.dir * f * 3; y = lerp(y, Yc + 21, f); z = lerp(z, 3, f); }
    if (s < 0) { const f = -s / CF.tail.len; y -= f * f * 12; x -= cb.dir * f * 10; z += f * 4; w = lerp(c.w0, c.w0 * 0.3, f); }
    return { p: [x, y, z], w };
  }
  const BODY_N = 84;
  function bodySamples(P, CF, C) {
    const out = [], s0 = -CF.tail.len, s1 = 1.1;
    let S = 0, prev = null;
    for (let i = 0; i <= BODY_N; i++) {
      const s = s0 + (s1 - s0) * (i / BODY_N);
      let a = coilPt(s, P, CF);
      if (P.cab && P.blend > 0) { const b = cablePt(s, P, CF), f = P.blend; a = { p: lerp3(a.p, b.p, f), w: lerp(a.w, b.w, f) }; }
      const q = { bs: s, X: a.p[0], Y: a.p[1], Z: a.p[2], w: a.w };   // bs = body parameter (pj writes .s = perspective scale)
      if (prev) S += Math.hypot(q.X - prev.X, q.Y - prev.Y, q.Z - prev.Z);
      q.S = S; prev = q;
      pj(C, q.X, q.Y, q.Z, q); q.wp = q.w * P.k * q.s;
      out.push(q);
    }
    return out;
  }

  // ================================================================ RIG
  // Build the pose's 3D rig: camera, body samples (world + screen), collar, and per head a
  // world transform + the screen points the scenes aim at (mouth, weak-spot core, socket).
  function headFrameXF(H) { return H.xf; }
  function rigOf(P, CF) {
    const C = P.cam || mkCam(P.x, P.G, P.k, P.camO);
    const samples = bodySamples(P, CF, C), Cw = samples[samples.length - 1];
    const k = P.k, t = P.t, yaw = P.yaw || 0, cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const collar = [Cw.X, Cw.Y, Cw.Z];
    const am = P.reduced ? 0.35 : 1, sp = P.reduced ? 0.6 : 1;
    const heads = CF.heads.map((hd, i) => {
      const ov = (P.heads && P.heads[i]) || {}, ph = i * 1.7 + 0.4, side = hd.kind === 'side';
      const bob = [Math.sin(t * 1.1 * sp + ph) * (side ? 2.0 : 1.2) * am, Math.sin(t * 1.5 * sp + ph * 1.3) * 1.7 * am, Math.sin(t * 0.8 * sp + ph) * 1.1 * am];
      const loc = [hd.p[0] + bob[0] + (ov.dx || 0), hd.p[1] + bob[1] + (ov.dy || 0), hd.p[2] + bob[2] + (ov.dz || 0)];
      const hdg = hd.hd + (ov.dhd || 0) + Math.sin(t * 1.2 * sp + ph) * 0.07 * am;
      const pit = hd.pitch + (ov.dp || 0) + Math.sin(t * 1.3 * sp + ph * 0.7) * 0.05 * am;
      const homeO = add3(collar, yawV(loc, cyw, syw)), homeFr = frame(hdg - yaw, pit);
      let o = homeO, fr = homeFr;
      if (ov.off) { o = [ov.wx, ov.wy, ov.wz]; fr = frame(ov.whd, ov.wp || 0); }
      const sc = hd.hs * (ov.grow == null ? 1 : ov.grow);
      const xf = XF(o, fr, sc), home = XF(homeO, homeFr, hd.hs);
      const jaw = clamp01(ov.jaw || 0);
      const mw = xfP(xf, hd.kind === 'side' ? [26.5, -0.9 - jaw * 2.6, 0] : [24, -2 - jaw * 3, 0]);
      const op = pj(C, o[0], o[1], o[2], {}), mp = pj(C, mw[0], mw[1], mw[2], {});
      const Fc = camVec(C, fr.F[0], fr.F[1], fr.F[2]);
      const H = { hd, i, xf, home, x: op.x, y: op.y, zk: op.zk, s: op.s, hs: sc * k * op.s, f: Fc[0] >= 0 ? 1 : -1, Fc,
        jaw, charge: clamp01(ov.charge || 0), off: !!ov.off, thrust: ov.thrust || 0, visor: ov.visor == null ? 1 : ov.visor,
        mouth: { x: mp.x, y: mp.y, w: mw }, ang: Math.atan2(-Fc[1], Math.abs(Fc[0]) + 1e-3), fade: ov.fade == null ? 1 : ov.fade, braid: ov.braid != null ? ov.braid : hd.braid ? 1 : 0, form: ov.form == null ? 1 : ov.form };
      if (hd.kind === 'front') { const cw = xfP(xf, [9.6, 10.7, 0]); const cp = pj(C, cw[0], cw[1], cw[2], {}); H.core = { x: cp.x, y: cp.y, w: cw }; }
      H.socketW = xfP(xf, [-4.2, 1.6, 0]); H.homeSocket = xfP(home, [-4.2, 1.6, 0]);
      return H;
    });
    const cp = pj(C, collar[0], collar[1], collar[2], {});
    return { samples, C: { x: cp.x, y: cp.y, w: collar, zk: cp.zk, s: cp.s }, C3: C, heads, k, P, CF };
  }

  // ================================================================ THE LIT TUBE
  // Each sample gets a cross-section frame: E (the silhouette direction, in the screen plane)
  // and Fv (the part of the view direction across the tube). A surface point at angle alpha
  // round the visible half is centre + r (sin(alpha) E + cos(alpha) Fv). Bands are the alpha
  // windows where the key light (or the half vector, or the rim light) is above a threshold,
  // so they move across the tube as it turns.
  const HPI = Math.PI / 2;
  function iv(a0, A, c, out, o0) {
    if (A <= Math.abs(c)) { if (c < 0) { out[o0] = -HPI; out[o0 + 1] = HPI; } else { const m = clamp(a0, -HPI, HPI); out[o0] = m; out[o0 + 1] = m; } return; }
    const b = Math.acos(c / A);
    let best = -1, lo = 0, hi = 0;
    for (const off of [0, -TAU, TAU]) {
      const l = Math.max(a0 + off - b, -HPI), h = Math.min(a0 + off + b, HPI);
      if (h - l > best) { best = h - l; lo = l; hi = h; }
    }
    if (best <= 0) { const m = clamp(a0, -HPI, HPI); lo = m; hi = m; }
    out[o0] = lo; out[o0 + 1] = hi;
  }
  // interval slots: subarray views into one growing pool, recycled every frame (no per-sample allocation)
  const IVP = { buf: new Float64Array(8 * 4096), views: [], n: 0, t: -1 };
  for (let i = 0; i < 4096; i++) IVP.views.push(IVP.buf.subarray(i * 8, i * 8 + 8));
  function ivSlot() { if (IVP.n >= IVP.views.length) IVP.n = 0; return IVP.views[IVP.n++]; }
  function ivReset() { IVP.n = 0; }
  // frames for every sample of a tube (writes into the samples). stripeN(i, p) -> world normal or null
  function tubePrep(C, pts, k, stripeN) {
    const n = pts.length, L = C.L, H = C.H, Rl = C.R;
    let pex = 1, pey = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = b.cx - a.cx, ty = b.cy - a.cy, tz = b.cz - a.cz; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      let ex = ty, ey = -tx; const el = Math.hypot(ex, ey);
      if (el < 1e-3) { ex = pex; ey = pey; } else { ex /= el; ey /= el; }
      pex = ex; pey = ey;
      let fx = -tz * tx, fy = -tz * ty, fz = 1 - tz * tz; const fl = Math.hypot(fx, fy, fz) || 1; fx /= fl; fy /= fl; fz /= fl;
      p.tx = tx; p.ty = ty; p.tz = tz; p.ex = ex; p.ey = ey; p.fx = fx; p.fy = fy; p.fz = fz;
      p.r = Math.max(0.6, p.w * 0.5 * k * p.s);
      p.iv = ivSlot();
      const aL = ex * L[0] + ey * L[1], bL = fx * L[0] + fy * L[1] + fz * L[2], AL = Math.hypot(aL, bL), a0 = Math.atan2(aL, bL);
      iv(a0, AL, 0.06, p.iv, 0); iv(a0, AL, 0.6, p.iv, 2);
      const aH = ex * H[0] + ey * H[1], bH = fx * H[0] + fy * H[1] + fz * H[2];
      iv(Math.atan2(aH, bH), Math.hypot(aH, bH), 0.962, p.iv, 4);
      const aR = ex * Rl[0] + ey * Rl[1], bR = fx * Rl[0] + fy * Rl[1] + fz * Rl[2];
      iv(Math.atan2(aR, bR), Math.hypot(aR, bR), 0.42, p.iv, 6);
      // the neon spine's angle on the visible half
      p.as = 0; p.sv = 0;
      const nw = stripeN ? stripeN(i, p) : null;
      if (nw) {
        const nc = camVec(C, nw[0], nw[1], nw[2]), d = nc[0] * tx + nc[1] * ty + nc[2] * tz;
        const nx = nc[0] - d * tx, ny = nc[1] - d * ty, nz = nc[2] - d * tz;
        const ce = nx * ex + ny * ey, cf = nx * fx + ny * fy + nz * fz;
        p.as = Math.atan2(ce, cf); p.sv = cf / (Math.hypot(ce, cf) || 1);
      }
    }
  }
  const surfX = (p, a) => p.x + p.r * (Math.sin(a) * p.ex + Math.cos(a) * p.fx);
  const surfY = (p, a) => p.y - p.r * (Math.sin(a) * p.ey + Math.cos(a) * p.fy);
  function bandPath(ctx, pts, i0, i1, lo, hi) {
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) { const p = pts[i], a = lo(p); i === i0 ? ctx.moveTo(surfX(p, a), surfY(p, a)) : ctx.lineTo(surfX(p, a), surfY(p, a)); }
    for (let i = i1; i >= i0; i--) { const p = pts[i], a = hi(p); ctx.lineTo(surfX(p, a), surfY(p, a)); }
    ctx.closePath();
  }
  // palettes as rgb triples: rim, dark, base, lite, spec (front) -- and the dimmed back variant
  const TP = {
    hydra: { dark: hex2('#584d80'), base: hex2('#8e9ab4'), lite: hex2('#cfe9fb'), spec: hex2('#f0fbff') },
    hydraB: { dark: hex2('#2a2846'), base: hex2('#454e69'), lite: hex2('#5f7590'), spec: hex2('#7d93ad') },
    snake: { dark: hex2('#3a3359'), base: hex2('#5d6884'), lite: hex2('#a7e9f6'), spec: hex2('#dcfbff') },
    snakeB: { dark: hex2('#221f38'), base: hex2('#363d55'), lite: hex2('#56708a'), spec: hex2('#6d8aa3') },
    strand: { dark: hex2('#2f2d4f'), base: hex2('#56607e'), lite: hex2('#9fdcef'), spec: hex2('#d6f7ff') },
  };
  const NEG = (p) => -HPI, POS = (p) => HPI;
  // Draw samples i0..i1 of a prepared tube. dim 0..1 darkens toward the back palette (ambient
  // occlusion behind the spire / inside the coil).
  function tubePiece(ctx, C, pts, o, i0, i1, dim) {
    if (i1 <= i0) return;
    const pa = o.pal, pb = o.palB || o.pal, cc = (key) => rgbS(mixC(pa[key], pb[key], dim));
    const rimPx = o.rimPx == null ? Math.max(1, C.k * 0.9) : o.rimPx;
    ctx.save(); ctx.lineJoin = 'round';
    if (o.alpha != null) ctx.globalAlpha = o.alpha;
    // outline, dark side, the lit window, the bright window, the specular streak
    ctx.beginPath();
    for (let i = i0; i <= i1; i++) { const p = pts[i], R = p.r + rimPx; i === i0 ? ctx.moveTo(p.x - R * p.ex, p.y + R * p.ey) : ctx.lineTo(p.x - R * p.ex, p.y + R * p.ey); }
    for (let i = i1; i >= i0; i--) { const p = pts[i], R = p.r + rimPx; ctx.lineTo(p.x + R * p.ex, p.y - R * p.ey); }
    ctx.closePath(); ctx.fillStyle = o.rimCol || HY.rim; ctx.fill();
    bandPath(ctx, pts, i0, i1, NEG, POS); ctx.fillStyle = cc('dark'); ctx.fill();
    bandPath(ctx, pts, i0, i1, (p) => p.iv[0], (p) => p.iv[1]); ctx.fillStyle = cc('base'); ctx.fill();
    bandPath(ctx, pts, i0, i1, (p) => p.iv[2], (p) => p.iv[3]); ctx.fillStyle = cc('lite'); ctx.fill();
    const thin = pts[(i0 + i1) >> 1].r < 2.6;
    if (dim < 0.7 && !thin) { bandPath(ctx, pts, i0, i1, (p) => p.iv[4], (p) => p.iv[5]); ctx.fillStyle = cc('spec'); ctx.fill(); }
    // the neon city's rim light on the edge that turns away toward it
    if (o.rimLight !== false && !thin) {
      bandPath(ctx, pts, i0, i1, (p) => p.iv[6], (p) => p.iv[7]);
      ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = o.rimLightCol || 'rgba(255,62,200,' + (0.55 * (1 - dim * 0.6)).toFixed(3) + ')'; ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
    }
    // plate seams: the visible half of each ring, at fixed arc length (they ride with the body)
    if (o.seamEvery && !thin) {
      const ev = o.seamEvery, sh = o.seamShift || 0;
      ctx.beginPath();
      for (let i = Math.max(i0, 1); i <= i1; i++) {
        const a = pts[i - 1], b = pts[i], m0 = Math.floor((a.S + sh) / ev), m1 = Math.floor((b.S + sh) / ev);
        if (m0 === m1) continue;
        const p = b;
        for (let q = 0; q <= 6; q++) { const al = -HPI * 0.94 + (q / 6) * Math.PI * 0.94; q ? ctx.lineTo(surfX(p, al), surfY(p, al)) : ctx.moveTo(surfX(p, al), surfY(p, al)); }
      }
      ctx.strokeStyle = cc('dark'); ctx.globalAlpha = (o.alpha == null ? 1 : o.alpha) * 0.9; ctx.lineWidth = Math.max(0.8, C.k * 0.7); ctx.stroke();
      ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
    }
    // the neon spine: a stripe at a fixed spot on the surface (it rolls to the edge and away)
    const neon = (o.neon == null ? 1 : o.neon) * (1 - dim * 0.55);
    if (o.stripe !== false && neon > 0.02) {
      const hw = o.stripeW || 0.16;
      let run = -1;
      const flush = (a, b) => {
        if (b - a < 1) return;
        bandPath(ctx, pts, a, b, (p) => p.as - hw, (p) => p.as + hw);
        ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.3 * neon; ctx.strokeStyle = o.neonCol || HY.pink; ctx.lineWidth = Math.max(2, pts[a].r * 0.55); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = Math.min(1, neon); ctx.fillStyle = o.neonCol || HY.pink; ctx.fill();
        if (o.pulse !== false) {
          ctx.beginPath();
          for (let i = a; i <= b; i++) { const p = pts[i]; i === a ? ctx.moveTo(surfX(p, p.as), surfY(p, p.as)) : ctx.lineTo(surfX(p, p.as), surfY(p, p.as)); }
          const per = 26 * C.k * (o.pulseScale || 1);
          ctx.setLineDash([per * 0.16, per * 0.84]); ctx.lineDashOffset = (o.pulseOff || 0) - (o.t || 0) * per * (o.reduced ? 0.5 : 1.6) * (o.pulseSpeed || 1);
          ctx.strokeStyle = o.pulseCol || HY.pinkHot; ctx.lineWidth = Math.max(1, pts[a].r * 0.22); ctx.globalAlpha = 0.9 * neon; ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.globalAlpha = o.alpha == null ? 1 : o.alpha;
      };
      for (let i = i0; i <= i1; i++) {
        const ok = pts[i].sv > 0.12 && !(o.gap && o.gap(pts[i]));
        if (ok && run < 0) run = i;
        if ((!ok || i === i1) && run >= 0) { flush(run, ok ? i : i - 1); run = -1; }
      }
    }
    // decals (damage, battery cells): each is anchored at one spot on the tube and may spread onto
    // the neighbouring pieces; every piece draws the part that lies on it (clipped to its own band),
    // so a nearer loop still covers it correctly
    if (o.decals) {
      let clipped = false;
      for (const d of o.decals) {
        let j = 0; while (j < pts.length - 2 && pts[j + 1].bs < d.s) j++;
        const reach = d.reach == null ? 7 : d.reach;
        if (j + reach < i0 || j - reach > i1) continue;
        const p = pts[j], al = p.as + d.phi;
        if (Math.cos(al) < 0.12) continue;
        if (!clipped) { ctx.save(); bandPath(ctx, pts, i0, i1, NEG, POS); ctx.clip(); clipped = true; }
        const q = pts[Math.min(pts.length - 1, j + 1)], ux0 = q.x - p.x, uy0 = q.y - p.y, ul = Math.hypot(ux0, uy0) || 1;
        const ppu = C.k * p.s, su = d.su == null ? 1.8 : d.su, sv = d.sv == null ? 1.35 : d.sv;
        const F = { x: surfX(p, al), y: surfY(p, al), ux: (ux0 / ul) * ppu * su, uy: (uy0 / ul) * ppu * su,
          vx: (Math.cos(al) * p.ex - Math.sin(al) * p.fx) * ppu * sv, vy: -(Math.cos(al) * p.ey - Math.sin(al) * p.fy) * ppu * sv, face: Math.cos(al), ppu: ppu * Math.sqrt(su * sv), dim };
        d.fn(ctx, F, o);
      }
      if (clipped) ctx.restore();
    }
    ctx.restore();
  }
  // decal helper: a polygon in a tube frame (u along, v across, in units)
  function fpoly(ctx, F, pts, fill) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) { const x = F.x + pts[i] * F.ux + pts[i + 1] * F.vx, y = F.y + pts[i] * F.uy + pts[i + 1] * F.vy; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  function fline(ctx, F, pts, col, lw) {
    ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) { const x = F.x + pts[i] * F.ux + pts[i + 1] * F.vx, y = F.y + pts[i] * F.uy + pts[i + 1] * F.vy; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.stroke();
  }

  // ================================================================ SPIRE, PLINTH, CABLES (fixed building parts)
  // The rooftop pad the hydra coils on: a raised steel slab whose TOP shows (the camera looks down),
  // so the contact shadow has a surface to lie on and stretch across as the boss turns.
  function padDims(sp, CF) { const bw = Math.max(sp.base, CF.coil.R0 + 5); return { bw, bd: bw * 0.86, hgt: 6 }; }
  function drawPlinth(ctx, C, P, sp, CF) {
    const { bw: b, bd: d, hgt } = padDims(sp, CF);
    const v = (x, y, z) => pj(C, x, y, z, {});
    const A = [v(-b, 0, d), v(b, 0, d), v(b, hgt, d), v(-b, hgt, d)];          // front face
    const T = [v(-b, hgt, d), v(b, hgt, d), v(b, hgt, -d), v(-b, hgt, -d)];     // top
    const qd = (Q, f) => poly(ctx, f, [Q[0].x, Q[0].y, Q[1].x, Q[1].y, Q[2].x, Q[2].y, Q[3].x, Q[3].y]);
    // the end face that turns into view when the camera orbits
    if (Math.abs(C.os) > 0.001) { const sx = C.os > 0 ? -1 : 1; qd([v(sx * b, 0, d), v(sx * b, 0, -d), v(sx * b, hgt, -d), v(sx * b, hgt, d)], '#151a28'); }
    qd(T, '#2e3652');
    // deck plates and a landing ring on the top (they foreshorten with the pitch)
    ctx.save(); ctx.strokeStyle = 'rgba(14,16,28,0.55)'; ctx.lineWidth = Math.max(1, C.k * 0.5); ctx.beginPath();
    for (const f of [-0.5, 0, 0.5]) { const a = v(f * b, hgt, d), c = v(f * b, hgt, -d); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(62,240,255,0.35)'; ctx.lineWidth = Math.max(1, C.k * 0.6); ctx.beginPath();
    for (let i = 0; i <= 36; i++) { const an = (i / 36) * TAU, q = v(Math.cos(an) * d * 0.93, hgt, Math.sin(an) * d * 0.93); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }
    ctx.stroke(); ctx.restore();
    qd(A, '#1d2336');
    ctx.fillStyle = '#56648a'; ctx.fillRect(Math.min(T[0].x, T[1].x), T[0].y - 0.6, Math.abs(T[1].x - T[0].x), Math.max(1, C.k * 0.6));
    // hazard band and a cyan edge light on the front face
    ctx.save();
    const y0 = lerp(A[3].y, A[0].y, 0.38), y1 = lerp(A[3].y, A[0].y, 0.7);
    ctx.beginPath(); ctx.rect(A[0].x, y0, A[1].x - A[0].x, y1 - y0); ctx.clip();
    const hh = y1 - y0, step = hh * 2;
    for (let x = A[0].x - hh; x < A[1].x + hh; x += step) poly(ctx, '#b8952c', [x, y1, x + hh, y0, x + hh * 2, y0, x + hh, y1]);
    ctx.restore();
    ctx.fillStyle = 'rgba(62,240,255,0.7)'; ctx.fillRect(A[0].x, A[0].y - Math.max(1, C.k * 0.5), A[1].x - A[0].x, Math.max(1, C.k * 0.5));
    return T;
  }
  // The contact shadow, lying ON the pad top (clipped to it): a dark pool under the coil, and the
  // collar and heads casting theirs right-back from the key light (upper left), so as the boss
  // turns and leans, the shadow slides and stretches across the pad.
  function contactShadow(ctx, C, P, R, CF, top) {
    const hgt = 6, list = [[0, hgt, 0, CF.coil.R0 * 0.95, 0.5]];
    if (R) {
      list.push([R.C.w[0], R.C.w[1], R.C.w[2], CF.collarR * 1.4, 0.34]);
      for (const H of R.heads) { if (H.off || H.fade <= 0.01) continue; const o = H.xf.o; list.push([o[0], o[1], o[2], 15 * H.xf.sc, 0.3 * H.fade]); }
    }
    ctx.save();
    if (top) { ctx.beginPath(); ctx.moveTo(top[0].x, top[0].y); for (let i = 1; i < 4; i++) ctx.lineTo(top[i].x, top[i].y); ctx.closePath(); ctx.clip(); }
    for (const [X, Y, Z, rad, a0] of list) {
      const hh = Math.max(0, Y - hgt), q = pj(C, X + hh * 0.42, hgt, Z - hh * 0.25, {});
      const rx = rad * C.k * q.s * (1 + hh * 0.008), ry = Math.max(1, rx * C.sp * 1.15), a = a0 / (1 + hh / 90);
      ctx.save(); ctx.translate(q.x, q.y); ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, 'rgba(4,5,14,' + a.toFixed(3) + ')'); g.addColorStop(0.55, 'rgba(4,5,14,' + (a * 0.6).toFixed(3) + ')'); g.addColorStop(1, 'rgba(4,5,14,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, TAU); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  // a soft contact shadow for something in the air at world (X, Y, Z): bigger, fainter with height
  function airShadow(ctx, C, X, Y, Z, rad, a0, groundY) {
    const q = pj(C, X + Y * 0.42, 0, Z - Y * 0.2, {});
    const gy = groundY == null ? q.y : groundY;
    const rx = rad * C.k * q.s * (1 + Y * 0.008), ry = Math.max(1, rx * C.sp * 1.5), a = a0 / (1 + Y / 60);
    if (a < 0.01) return;
    ctx.save();
    ctx.translate(q.x, gy); ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    g.addColorStop(0, 'rgba(4,5,12,' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(4,5,12,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, TAU); ctx.fill();
    ctx.restore();
  }
  function drawSpire3(ctx, C, P, sp) {
    const t = P.t, red = P.reduced, top = sp.h, w0 = sp.base * 0.34, w1 = sp.base * 0.2, rot = 0.62;
    const cn = (y, w, q) => { const a = rot + (q * TAU) / 4; return pj(C, Math.cos(a) * w * 1.4142, y, Math.sin(a) * w * 1.4142, {}); };
    const B = [0, 1, 2, 3].map((q) => cn(6, w0, q)), T = [0, 1, 2, 3].map((q) => cn(top, w1, q));
    ctx.save(); ctx.lineJoin = 'round';
    // outline of the mast
    const hullPts = B.concat(T);
    let minX = Infinity, maxX = -Infinity; for (const p of B) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); }
    void hullPts;
    for (let q = 0; q < 4; q++) {
      const q2 = (q + 1) % 4, an = rot + ((q + 0.5) * TAU) / 4, nc = camVec(C, Math.cos(an), 0.05, Math.sin(an));
      if (nc[2] <= 0.02) continue;
      const l = nc[0] * C.L[0] + nc[1] * C.L[1] + nc[2] * C.L[2];
      const col = l > 0.35 ? '#3b4661' : l > 0.05 ? '#2b3348' : '#1d2333';
      poly(ctx, HY.rim, [B[q].x - 1, B[q].y, B[q2].x + 1, B[q2].y, T[q2].x + 1, T[q2].y - 1, T[q].x - 1, T[q].y - 1]);
      poly(ctx, col, [B[q].x, B[q].y, B[q2].x, B[q2].y, T[q2].x, T[q2].y, T[q].x, T[q].y]);
      // lattice cross-bracing on this face
      ctx.strokeStyle = HY.steelDark; ctx.lineWidth = Math.max(1, C.k * 0.7);
      ctx.beginPath();
      const segs = Math.max(3, Math.round((top - 6) / 9));
      for (let s = 0; s < segs; s++) {
        const f0 = s / segs, f1 = (s + 1) / segs;
        const a0x = lerp(B[q].x, T[q].x, f0), a0y = lerp(B[q].y, T[q].y, f0), b0x = lerp(B[q2].x, T[q2].x, f0), b0y = lerp(B[q2].y, T[q2].y, f0);
        const a1x = lerp(B[q].x, T[q].x, f1), a1y = lerp(B[q].y, T[q].y, f1), b1x = lerp(B[q2].x, T[q2].x, f1), b1y = lerp(B[q2].y, T[q2].y, f1);
        ctx.moveTo(a0x, a0y); ctx.lineTo(b1x, b1y); ctx.moveTo(b0x, b0y); ctx.lineTo(a1x, a1y);
      }
      ctx.stroke();
      if (l > 0.35) { ctx.strokeStyle = '#56648a'; ctx.lineWidth = Math.max(1, C.k * 0.5); ctx.beginPath(); ctx.moveTo(B[q].x, B[q].y); ctx.lineTo(T[q].x, T[q].y); ctx.stroke(); }
    }
    // neon rings round the mast: the front half of each horizontal ring (the back half is behind the mast)
    const nR = Math.max(3, Math.round(top / 24));
    for (let q = 0; q < nR; q++) {
      const yu = 14 + (q * (top - 18)) / nR, rr = lerp(w0, w1, (yu - 6) / (top - 6)) * 1.5 + 0.8;
      ctx.beginPath();
      for (let j = 0; j <= 12; j++) { const a = (j / 12) * Math.PI, p = pj(C, Math.cos(a) * rr, yu, Math.sin(a) * rr, QP); j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
      ctx.strokeStyle = HY.cyan; ctx.lineWidth = Math.max(1, C.k * 1.1); ctx.stroke();
      const f = pj(C, 0, yu, rr, {}); glow(ctx, f.x, f.y, 7 * C.k, CYAN, 0.3);
    }
    // the antenna needle and its slow red aircraft beacon (a steady glow when reduced)
    if (sp.needle) {
      const y0 = pj(C, 0, top, 0, {}), y1 = pj(C, 0, top + sp.needle, 0, {}), ww = w1 * 0.55 * C.k;
      poly(ctx, HY.steel, [y0.x - ww, y0.y, y0.x + ww, y0.y, y1.x + 0.5 * C.k, y1.y, y1.x - 0.5 * C.k, y1.y]);
      ctx.fillStyle = HY.steelLite; ctx.fillRect(y0.x - ww, y0.y - 0.8 * C.k, ww * 2, 1.6 * C.k);
      const bl = red ? 0.7 : 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * TAU * 0.6), 3);
      ctx.fillStyle = '#5a1018'; ctx.fillRect(y1.x - 1.5 * C.k, y1.y - 2.4 * C.k, 3 * C.k, 2.6 * C.k);
      ctx.fillStyle = 'rgba(255,75,85,' + (0.45 + 0.55 * bl).toFixed(3) + ')'; ctx.fillRect(y1.x - 1.1 * C.k, y1.y - 2 * C.k, 2.2 * C.k, 1.8 * C.k);
      glow(ctx, y1.x, y1.y - 1.1 * C.k, 9 * C.k, REDA, 0.42 * bl);
    }
    // the utility cross-arm: a box along x; the cables hang from its insulated tips
    if (sp.arm) {
      const yA = -sp.cableY, a = sp.arm;
      const p = (x, y, z) => pj(C, x, y, z, {});
      const F = [p(-a, yA - 1.6, 1.4), p(a, yA - 1.6, 1.4), p(a - 1.5, yA + 1.6, 1.4), p(-a + 1.5, yA + 1.6, 1.4)];
      const Tp = [p(-a + 1.5, yA + 1.6, 1.4), p(a - 1.5, yA + 1.6, 1.4), p(a - 1.5, yA + 1.6, -1.4), p(-a + 1.5, yA + 1.6, -1.4)];
      poly(ctx, HY.steelLite, [Tp[0].x, Tp[0].y, Tp[1].x, Tp[1].y, Tp[2].x, Tp[2].y, Tp[3].x, Tp[3].y]);
      poly(ctx, HY.steelDark, [F[0].x, F[0].y, F[1].x, F[1].y, F[2].x, F[2].y, F[3].x, F[3].y]);
      const pulse = red ? 0.7 : 0.45 + 0.4 * (0.5 + 0.5 * Math.sin(t * TAU * 0.8));
      for (const sx of [-1, 1]) {
        const q = p(sx * (a - 0.4), yA + 2.8, 0);
        ctx.fillStyle = '#1b2131'; ctx.fillRect(q.x - 1.4 * C.k, q.y - 1.4 * C.k, 2.8 * C.k, 2.8 * C.k);
        ctx.fillStyle = HY.cyan; ctx.fillRect(q.x - 1 * C.k, q.y - 0.8 * C.k, 2 * C.k, 0.8 * C.k);
        poly(ctx, HY.red, [q.x, q.y - 4 * C.k, q.x + 1.3 * C.k, q.y - 2.4 * C.k, q.x, q.y - 1.4 * C.k, q.x - 1.3 * C.k, q.y - 2.4 * C.k]);
        glow(ctx, q.x, q.y - 2.6 * C.k, 6 * C.k, REDA, 0.5 * pulse);
      }
    }
    ctx.restore();
  }
  // Cables (the hydra's power lines) hang from the cross-arm tips: a fixed part of the spire at depth 0.
  function cableDef(P, CF, side, xEnd, rise) {
    const sp = P.spire || CF.spire, C = P.cam || mkCam(P.x, P.G, P.k);
    const tip = pj(C, side * ((sp.arm || 7) - 0.4), -sp.cableY + 0.2, 0, {});
    const ax = tip.x, y = tip.y;
    return side > 0
      ? { ax, ay: y, bx: xEnd, by: y - (rise || 0), sag: Math.abs(xEnd - ax) * 0.075 }
      : { ax: xEnd, ay: y - (rise || 0), bx: ax, by: y, sag: Math.abs(xEnd - ax) * 0.075 };
  }
  function drawCable(ctx, cb, P, fadeEnds) {
    const k = P.k, N = 28;
    const pts = [];
    for (let i = 0; i <= N; i++) { const X = lerp(cb.ax, cb.bx, i / N); pts.push(X, cabY(cb, X)); }
    ctx.save();
    if (fadeEnds === 'both') {
      const g = ctx.createLinearGradient(cb.ax, 0, cb.bx, 0);
      g.addColorStop(0, 'rgba(10,13,22,0)'); g.addColorStop(0.22, 'rgba(10,13,22,1)'); g.addColorStop(0.78, 'rgba(10,13,22,1)'); g.addColorStop(1, 'rgba(10,13,22,0)');
      ctx.strokeStyle = g;
    } else if (fadeEnds) {
      const g = ctx.createLinearGradient(cb.ax, 0, cb.bx, 0);
      const inner = cb.ax < P.x ? 1 : 0;
      g.addColorStop(inner ? 0 : 1, 'rgba(10,13,22,0)'); g.addColorStop(0.5, 'rgba(10,13,22,1)'); g.addColorStop(inner ? 1 : 0, 'rgba(10,13,22,1)');
      ctx.strokeStyle = g;
    } else ctx.strokeStyle = '#0a0d16';
    ctx.lineWidth = Math.max(1.5, 1.6 * k); ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke();
    ctx.globalAlpha = fadeEnds ? 0.5 : 0.85; ctx.strokeStyle = '#33405c'; ctx.lineWidth = Math.max(0.8, 0.5 * k);
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1] - 0.5 * k); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1] - 0.5 * k); ctx.stroke();
    ctx.globalAlpha = 0.75; ctx.globalCompositeOperation = 'screen';
    const L = Math.abs(cb.bx - cb.ax), per = 46 * k;
    for (let q = 0; q < Math.ceil(L / per) + 1; q++) {
      const d = ((q * per + P.t * (P.reduced ? 18 : 60) * k) % (L + per));
      if (d > L) continue;
      const X = cb.ax < P.x ? cb.bx - d : cb.ax + d, Y = cabY(cb, X);
      glow(ctx, X, Y, 4 * k, CYAN, fadeEnds ? 0.35 : 0.55);
    }
    ctx.restore();
  }

  // ================================================================ HEADS
  // the jaw's transform: the head's, turned about the hinge (a 0, b -2) so the snout end drops
  function jawXF(xf, th) {
    const c = Math.cos(th), s = Math.sin(th), hb = -2.0, F = xf.a, U = xf.b;
    const A = [c * F[0] - s * U[0], c * F[1] - s * U[1], c * F[2] - s * U[2]];
    const B = [s * F[0] + c * U[0], s * F[1] + c * U[1], s * F[2] + c * U[2]];
    const o = [xf.o[0] + xf.sc * (-hb * s * F[0] + hb * (1 - c) * U[0]), xf.o[1] + xf.sc * (-hb * s * F[1] + hb * (1 - c) * U[1]), xf.o[2] + xf.sc * (-hb * s * F[2] + hb * (1 - c) * U[2])];
    return { o, a: A, b: B, c: xf.c, sc: xf.sc };
  }
  const pjw = (C, w) => pj(C, w[0], w[1], w[2], {});
  function thrusterFlame(ctx, x, y, dx, dy, len, hw, t, seed, reduced) {
    const fl = reduced ? 1 : 0.84 + 0.16 * Math.sin(t * 23 + seed) * Math.sin(t * 13.7 + seed * 2.3);
    lance(ctx, x, y, dx, dy, len * fl, hw, [[0, 'rgba(200,251,255,0.95)'], [0.35, 'rgba(62,240,255,0.7)'], [0.75, 'rgba(255,62,200,0.35)'], [1, 'rgba(255,62,200,0)']]);
    lance(ctx, x, y, dx, dy, len * 0.48 * fl, hw * 0.45, [[0, 'rgba(196,248,255,0.95)'], [1, 'rgba(170,246,255,0)']]);
    glow(ctx, x + dx * len * 0.2, y + dy * len * 0.2, hw * 3.2, CYAN, 0.35);
  }
  // thruster pods under a flying head: each jet points down and back in WORLD space, so it
  // foreshortens and swings with the head's 3D heading
  function drawThrusters(ctx, C, H, P) {
    const xf = H.xf, t = P.t, sc = xf.sc;
    const pods = H.hd.kind === 'side' ? [[4.5, -3.2, 2.6], [4.5, -3.2, -2.6], [13, -2.6, 0], [-5.5, 1.2, 0]] : [[2, -3, 6], [2, -3, -6]];
    for (let i = 0; i < pods.length; i++) {
      const p = pods[i], w0 = xfP(xf, p);
      const dirW = i === 3 ? add3(mul3(xf.a, -0.9), [0, -0.35, 0]) : add3(mul3(xf.a, -0.3), [0, -0.95, 0]);
      const w1 = add3(w0, mul3(norm3(dirW), 6));
      const a = pjw(C, w0), b = pjw(C, w1);
      let dx = b.x - a.x, dy = b.y - a.y; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
      const fore = Math.min(1, dl / (6 * C.k * a.s) + 0.25);        // a jet pointing at the eye is short
      ctx.fillStyle = '#232839'; ctx.fillRect(a.x - 1.6 * sc * C.k * a.s, a.y - 1 * sc * C.k * a.s, 3.2 * sc * C.k * a.s, 2 * sc * C.k * a.s);
      thrusterFlame(ctx, a.x, a.y, dx, dy, (i === 3 ? 15 : 18) * sc * C.k * a.s * H.thrust * fore, 2.8 * sc * C.k * a.s, t, H.i * 3.1 + i, P.reduced);
    }
  }
  // Weak spot glint: a 4-point flare that blooms every 2.2 s (static when reduced).
  function coreGlint(ctx, x, y, hs, t, reduced, hot) {
    const base = 0.5 + 0.18 * (reduced ? 0 : Math.sin(t * TAU * 0.9));
    // capped so the gold bloom over the pale brow facets never burns to pure white
    glow(ctx, x, y, 11 * hs, GOLD, Math.min(0.62, (0.55 + 0.35 * (hot || 0)) * base + 0.18));
    if (reduced) { star4(ctx, x, y, 3.6 * hs, 0.55 * hs, 'rgba(255,241,166,0.55)'); return; }
    const ph = (t % 2.2) / 2.2;
    if (ph < 0.22) {
      const g = Math.sin((ph / 0.22) * Math.PI);
      star4(ctx, x, y, (3 + 7 * g) * hs, 0.7 * hs, 'rgba(255,241,166,' + (0.85 * g).toFixed(3) + ')');
      glow(ctx, x, y, 7 * hs * g + 1, GOLD, 0.45 * g);
    }
  }
  // the gold weak-spot diamond set in the middle head's brow (drawn as a decal on the skull top)
  const CORE_PTS = (lift) => [onTop(5.4, 0, lift), onTop(9.6, 3.4, lift), onTop(13.8, 0, lift), onTop(9.6, -3.4, lift)];
  const CORE_IN = (lift) => [onTop(7.6, 0, lift), onTop(9.6, 1.7, lift), onTop(11.6, 0, lift), onTop(9.6, -1.7, lift)];
  (function addCore() {
    const P = PART.skull;
    addDecal(P, [onTop(4.6, 0, 0.3), onTop(9.6, 4.2, 0.3), onTop(14.6, 0, 0.3), onTop(9.6, -4.2, 0.3)], HY.rim, [0, 1, 0], { show: (o) => o.core });
    addDecal(P, CORE_PTS(0.4), HY.core, [0, 1, 0], { show: (o) => o.core });
    addDecal(P, CORE_IN(0.5), HY.coreHot, [0, 1, 0], { show: (o) => o.core });
    finish(P);
  })();

  function drawHead(ctx, C, H, P, o) {
    o = o || {};
    const xf = H.xf, kind = H.hd.kind, jaw = clamp01(H.jaw), t = P.t, red = P.reduced;
    const stage = o.dmg ? P.stage || 0 : 0;
    const flick = stage >= 3 ? neonDip(t + H.i * 0.37, red) : 1;
    const vis = H.visor * flick;
    const po = { dim: o.dim || 0, stage, hid: H.i, dmg: !!o.dmg, core: kind === 'front' && o.core !== false, alpha: o.alpha, neon: flick, glowA: vis,
      onDecal: (d) => (d.kind === 'visor' ? (o.visorCol || 'rgba(62,240,255,') + (0.95 * vis).toFixed(3) + ')' : d.kind === 'visorLo' ? 'rgba(22,159,189,' + (0.95 * vis).toFixed(3) + ')' : d.fill) };
    if (o.snake) po.onDecal = null;
    else if (stage >= 3 && kind === 'front') {
      // critical (< 10%): the hood's cyan rim lamps turn to red warning lamps with a slow, smooth
      // pulse (about 1 Hz, never a flash; steady when reduced) and its chevrons run hot toward red
      const pu = red ? 0.7 : 0.55 + 0.45 * Math.sin(t * TAU * 1.05), lamp = rgbS([255, 70 + 110 * pu, 70 + 50 * pu]);
      const chev = rgbS(mixC(hex2(HY.pink), [255, 70, 60], clamp01(0.45 + (1 - flick) * 0.9)));
      const base = po.onDecal;
      po.onDecal = (d) => (d.kind === 'dot' ? lamp : base(d));
      po.decGlow = (d) => (d.kind === 'dot' ? [3.2, REDA, 0.34 * pu] : null);
      po.lineCol = (L) => (L.kind === 'chev' ? chev : L.col);
    }
    const skull = o.skull || PART.skull;
    if (H.thrust > 0) drawThrusters(ctx, C, H, P);
    const hoodFirst = kind === 'front' && H.Fc[2] > -0.2;
    if (kind === 'front' && hoodFirst) drawPart(ctx, C, PART.hood, xf, po);
    const hang = stage >= 3 && H.i === 0 && !o.snake ? 0.3 + (red ? 0 : 0.07 * Math.sin(t * 1.9)) : 0;   // critical: the left jaw hangs loose
    const jx = jawXF(xf, Math.max(jaw * 0.5, hang));
    if (jaw > 0.02 || hang > 0) {                       // the open mouth: a dark throat between skull and jaw
      const a = [[-1, -1.2, 0], [12, -1.4, 0], [24, -0.6, 0]].map((p) => pjw(C, xfP(xf, p)));
      const b = [[24, -1.2, 0], [12, -1.6, 0], [-1, -1.8, 0]].map((p) => pjw(C, xfP(jx, p)));
      const pts = []; for (const q of a.concat(b)) pts.push(q.x, q.y);
      poly(ctx, HY.mouth, pts);
      const th = pjw(C, xfP(xf, [3, -1.6, 0]));
      glow(ctx, th.x, th.y, 9 * H.hs, PINK, 0.3 + 0.4 * H.charge);
    }
    const small = H.hs < 1.05;                        // level of detail for small (far or tiny) heads
    if (!small || jaw > 0.05) drawPart(ctx, C, PART.jaw, jx, po);
    if (!small) {
      drawPart(ctx, C, PART.fangsUp, jx, Object.assign({}, po, { rimPx: Math.max(0.5, xf.sc * C.k * 0.25) }));
      drawPart(ctx, C, PART.fangs, xf, Object.assign({}, po, { rimPx: Math.max(0.5, xf.sc * C.k * 0.25) }));
    }
    drawPart(ctx, C, skull, xf, po);
    // visor scanner light: a bright dot sweeping along the visor on the side that faces the eye
    const Lc = camVec(C, xf.c[0], xf.c[1], xf.c[2]);
    if (Math.abs(Lc[2]) > 0.22 && vis > 0.05) {
      const sd = Lc[2] > 0 ? 1 : -1, sc = red ? 0.5 : 0.5 + 0.5 * Math.sin(t * 2.6 + H.i * 1.9);
      const q = pjw(C, xfP(xf, onSide(8.2 + sc * 7.6, 5.9 - sc * 1.3, sd, 0.42)));
      const sz = Math.max(1, 1.7 * H.hs * Math.abs(Lc[2]));
      ctx.fillStyle = (o.snake ? 'rgba(255,214,246,' : 'rgba(200,250,255,') + (0.95 * vis).toFixed(3) + ')'; ctx.fillRect(q.x - sz / 2, q.y - sz * 0.45, sz, sz * 0.9);
    }
    // crest fins / brow horns, far to near
    if (kind === 'front') {
      const hs2 = PART.horns.map((p, i) => ({ p, z: pjw(C, xfP(xf, [2, 14, i ? 9 : -9])).zk }));
      hs2.sort((a, b) => a.z - b.z);
      for (const h of hs2) drawPart(ctx, C, h.p, xf, po);
    } else if (!o.noFins && H.hs >= 0.7) {
      const fins = [0, 1, 2].map((i) => ({ i, z: pjw(C, xfP(xf, [FIN_PTS[i][0][0], 12, 0])).zk }));
      for (const f of fins) {
        let part = PART.fins[f.i];
        if (f.i === 1 && stage >= 2 && H.i === 2) part = PART.finBroken;
        drawPart(ctx, C, part, xf, po);
      }
    }
    if (kind === 'front' && !hoodFirst) drawPart(ctx, C, PART.hood, xf, po);
    // the mouth's charge glow and the weak spot
    if (jaw > 0.02 || H.charge > 0) glow(ctx, H.mouth.x, H.mouth.y, (3.5 + 4.5 * H.charge) * H.hs, PINK, 0.22 + 0.33 * H.charge);
    if (kind === 'front' && H.core && o.core !== false) {
      const up = camVec(C, xf.b[0], xf.b[1], xf.b[2]);
      const seen = clamp01((up[2] + 0.35) / 0.4);
      if (seen > 0.02) {
        coreGlint(ctx, H.core.x, H.core.y, H.hs * (0.6 + 0.4 * seen), t, red, H.charge);
        if (o.brackets !== false) {
          const pr = red ? 0.6 : 0.45 + 0.25 * Math.sin(t * TAU * 0.75);
          const Rr = 6.6 * H.hs, Lb = 2.3 * H.hs;
          ctx.strokeStyle = 'rgba(255,210,63,' + (pr * seen).toFixed(3) + ')'; ctx.lineWidth = Math.max(1, 0.6 * H.hs);
          ctx.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const cx = H.core.x, cy = H.core.y; ctx.moveTo(cx + sx * Rr, cy + sy * Rr - sy * Lb); ctx.lineTo(cx + sx * Rr, cy + sy * Rr); ctx.lineTo(cx + sx * Rr - sx * Lb, cy + sy * Rr); }
          ctx.stroke();
        }
      }
    }
  }

  // ================================================================ NECKS
  // A neck: a 3D bezier from a root on the collar's top ring to the head's socket, leaving the
  // collar upward and arriving along the head's own axis.
  function neckCtl(R, H, useHome) {
    if (!useHome && H._ctl && H._ctlR === R) return H._ctl;    // memo: one set of control points per head per frame
    const P = R.P, CF = R.CF, collar = R.C.w, yaw = P.yaw || 0, cy = Math.cos(yaw), sy = Math.sin(yaw);
    const hd = H.hd, side = hd.kind === 'side';
    let dl = side ? norm3([hd.p[0], 0, hd.p[2] * 0.6]) : [0, 0, 1];
    const rr = CF.collarR * 0.42;
    const root = add3(collar, yawV([dl[0] * rr, 2.6, dl[2] * rr + (side ? 0 : 1)], cy, sy));
    const X = useHome || H.off ? H.home : H.xf;
    const sock = xfP(X, [-4.2, 1.6, 0]);
    const lift = hd.p[1];
    const p1 = add3(root, yawV(side ? [dl[0] * 12, Math.max(1.5, lift * 0.3), dl[2] * 12 + 3] : [0, 8, 1.5], cy, sy));
    const p2 = add3(sock, add3(mul3(X.a, -9 * X.sc * 0.62), [0, side ? -7 : -7, 0]));
    const out = [root, p1, p2, sock];
    if (!useHome) { H._ctl = out; H._ctlR = R; }
    return out;
  }
  function neckSamples(C, R, H, frac, n, w0, w1) {
    const [p0, p1, p2, p3] = neckCtl(R, H);
    const out = [];
    let S = 0, prev = null;
    for (let i = 0; i <= n; i++) {
      const f = (i / n) * frac, q = bez3(p0, p1, p2, p3, f);
      const s = { bs: f, X: q[0], Y: q[1], Z: q[2], w: lerp(w0, w1, f) };
      if (prev) S += Math.hypot(s.X - prev.X, s.Y - prev.Y, s.Z - prev.Z);
      s.S = S; prev = s;
      pj(C, s.X, s.Y, s.Z, s); s.wp = s.w * C.k * s.s;
      out.push(s);
    }
    return out;
  }
  // a braided neck: two spark-snake strands twisted round the neck's centre line
  function braidSamples(C, R, H, frac, n, w0, w1, twist, ph0) {
    const [p0, p1, p2, p3] = neckCtl(R, H);
    const ctr = [];
    for (let i = 0; i <= n; i++) ctr.push(bez3(p0, p1, p2, p3, (i / n) * frac));
    const strands = [[], []];
    for (let i = 0; i <= n; i++) {
      const a = ctr[Math.max(0, i - 1)], b = ctr[Math.min(n, i + 1)], T = norm3(sub3(b, a));
      let N1 = cross3(T, [0, 1, 0]); if (Math.hypot(N1[0], N1[1], N1[2]) < 0.1) N1 = cross3(T, [1, 0, 0]); N1 = norm3(N1);
      const N2 = cross3(T, N1), f = (i / n) * frac, w = lerp(w0, w1, f), rb = w * 0.3;
      for (let j = 0; j < 2; j++) {
        const an = (ph0 || 0) + f * twist * TAU + j * Math.PI;
        const off = add3(mul3(N1, Math.cos(an) * rb), mul3(N2, Math.sin(an) * rb));
        const q = add3(ctr[i], off);
        const s = { bs: f, X: q[0], Y: q[1], Z: q[2], w: w * 0.6, out: norm3(off) };
        pj(C, s.X, s.Y, s.Z, s); s.wp = s.w * C.k * s.s;
        strands[j].push(s);
      }
    }
    for (const st of strands) { let S = 0; for (let i = 0; i < st.length; i++) { if (i) S += Math.hypot(st[i].X - st[i - 1].X, st[i].Y - st[i - 1].Y, st[i].Z - st[i - 1].Z); st[i].S = S; } }
    return strands;
  }
  const UPN = () => [0, 1, 0];
  // the coil's spine runs along the OUTSIDE of each loop, a little above its equator
  const coilStripeN = (i, p) => { const r = Math.hypot(p.X, p.Z) || 1; return norm3([p.X / r * 0.82, 0.58, p.Z / r * 0.82]); };

  // ================================================================ DAMAGE LOOKS (owner, REVISION 1)
  // Four escalating stages, each on a particular part of THIS boss, drawn in that part's 3D
  // frame so they turn with it:
  //   0  100-66%  clean: a few scuffs and scratches on the coil plates and the left head
  //   1   66-33%  dents in the coil, a coil plate missing (cables showing, the magenta spine
  //               broken and arcing), the left head's cheek panel gone, a crack across the
  //               middle head's brow; thin smoke from the open plate
  //   2   33-10%  a coil section blown open (glowing ribs), the right head's visor cracked and
  //               its crest fin snapped, the cobra hood torn; thin smoke from three spots and
  //               small fires that come and go at the blown section and the hood tear
  //   3    < 10%  critical: the neon and the visors dip and stutter (smooth, never a strobe),
  //               the left jaw hangs loose, more sparks, a severed cable swings from the wound
  // coil spots chosen on the FRONT of the loops at yaw 0 (s = 1 - n / 2.25 faces the viewer), so the
  // owner sees them head on; they still turn away and back with the coil
  const COIL_DMG = [
    { st: 0, s: 0.66, phi: -0.2, fn: (ctx, F) => scratches(ctx, F, 0) },
    { st: 0, s: 0.07, phi: -0.45, fn: (ctx, F) => scratches(ctx, F, 1) },
    { st: 1, s: 0.47, phi: -0.25, fn: (ctx, F) => dent(ctx, F, 3.4, 2.6) },
    { st: 1, s: 0.94, phi: -0.55, fn: (ctx, F) => dent(ctx, F, 3.2, 2.4) },
    { st: 1, s: 0.6, phi: -0.35, fn: (ctx, F, o) => openPlate(ctx, F, o) },
    { st: 2, s: 0.13, phi: -0.3, fn: (ctx, F, o) => blownOpen(ctx, F, o) },
    { st: 2, s: 0.21, phi: -0.6, fn: (ctx, F) => dent(ctx, F, 3.6, 2.8) },
    { st: 2, s: 0.53, phi: 0.25, fn: (ctx, F) => scorch(ctx, F, 4.4, 3.2) },
    { st: 3, s: 0.72, phi: -0.4, fn: (ctx, F) => scorch(ctx, F, 3.6, 2.8) },
    { st: 3, s: 0.34, phi: -0.15, fn: (ctx, F) => scorch(ctx, F, 4.0, 3.0) },
    { st: 3, s: 0.86, phi: -0.2, fn: (ctx, F) => dent(ctx, F, 3.8, 2.8) },
    { st: 3, s: 0.42, phi: 0.3, fn: (ctx, F) => scratches(ctx, F, 1) },
  ];
  function scratches(ctx, F, v) {
    const lw = Math.max(0.8, F.ppu * 0.32);
    if (v) { fline(ctx, F, [-2.8, 1.2, 1.8, -0.9], 'rgba(236,246,255,0.75)', lw); fline(ctx, F, [-1.4, 2.0, 2.6, 0.4], 'rgba(40,34,62,0.6)', lw); return; }
    fline(ctx, F, [-3.2, -1.4, 1.6, 0.6], 'rgba(236,246,255,0.75)', lw); fline(ctx, F, [-1.6, -2.2, 2.4, -0.6], 'rgba(236,246,255,0.6)', lw); fline(ctx, F, [-2.6, -0.2, 0.6, 1.4], 'rgba(40,34,62,0.6)', lw);
  }
  function dent(ctx, F, a, b) {
    const pts = []; for (let q = 0; q < 12; q++) { const an = (q / 12) * TAU, rr = 0.86 + 0.18 * hash(q * 1.7 + a); pts.push(Math.cos(an) * a * rr, Math.sin(an) * b * rr); }
    fpoly(ctx, F, pts, 'rgba(30,24,54,0.62)');
    const sh = []; for (let q = 0; q <= 6; q++) { const an = Math.PI * 1.1 + (q / 6) * Math.PI * 0.8; sh.push(Math.cos(an) * a * 0.7, Math.sin(an) * b * 0.7); }
    fline(ctx, F, sh, 'rgba(14,10,28,0.7)', Math.max(1, F.ppu * 0.7));
    const hl = []; for (let q = 0; q <= 6; q++) { const an = Math.PI * 0.12 + (q / 6) * Math.PI * 0.76; hl.push(Math.cos(an) * a * 0.86, Math.sin(an) * b * 0.86); }
    fline(ctx, F, hl, 'rgba(232,244,255,0.8)', Math.max(0.9, F.ppu * 0.45));
  }
  function scorch(ctx, F, a, b) {
    const pts = []; for (let q = 0; q < 10; q++) { const an = (q / 10) * TAU, rr = 0.7 + 0.35 * hash(q * 3.1 + a); pts.push(Math.cos(an) * a * rr, Math.sin(an) * b * rr); }
    fpoly(ctx, F, pts, 'rgba(14,12,22,0.62)');
    const inn = pts.map((v) => v * 0.55); fpoly(ctx, F, inn, 'rgba(8,6,12,0.55)');
  }
  function openPlate(ctx, F, o) {
    const t = (o && o.t) || 0, lw = Math.max(0.9, F.ppu * 0.55);
    fpoly(ctx, F, [-4.4, -3.2, 4.0, -3.4, 4.6, 3.0, -3.8, 3.4], HY.rim);
    fpoly(ctx, F, [-3.7, -2.5, 3.4, -2.7, 3.9, 2.4, -3.2, 2.7], '#0a0c16');
    // ribs and cables behind the missing plate
    for (const u of [-2, 0, 2]) fline(ctx, F, [u, -2.4, u + 0.3, 2.4], '#2b3350', Math.max(1, F.ppu * 0.6));
    fline(ctx, F, [-3.4, -1.2, -1.0, 0.6, 1.2, -0.9, 3.4, 0.8], HY.cyan, lw);
    fline(ctx, F, [-3.0, 1.4, -0.2, -0.3, 3.0, 1.6], HY.pink, lw);
    const g = 0.45 + 0.35 * shash(t * 2.3 + 4);
    ctx.save(); ctx.globalCompositeOperation = 'screen'; glow(ctx, F.x, F.y, F.ppu * 4.5, CYAN, 0.32 * g); ctx.restore();
    fline(ctx, F, [-4.4, -3.2, 4.0, -3.4], 'rgba(220,236,255,0.7)', Math.max(0.8, F.ppu * 0.35));
  }
  function blownOpen(ctx, F, o) {
    const t = (o && o.t) || 0, red = o && o.reduced;
    fpoly(ctx, F, [-6.4, -3.6, -2.0, -4.8, 2.6, -3.8, 6.6, -4.4, 5.6, 0.4, 6.4, 4.2, 1.0, 3.4, -3.0, 4.6, -6.2, 2.6, -5.2, -0.2], HY.rim);
    fpoly(ctx, F, [-5.5, -2.9, -1.7, -3.9, 2.4, -3.1, 5.7, -3.5, 4.8, 0.4, 5.5, 3.4, 0.9, 2.7, -2.8, 3.7, -5.3, 2.0, -4.4, -0.1], '#160b10');
    const hot = red ? 0.75 : 0.62 + 0.38 * shash(t * 1.7);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    const g = ctx.createRadialGradient(F.x, F.y, 0, F.x, F.y, F.ppu * 6);
    g.addColorStop(0, 'rgba(255,140,50,' + (0.6 * hot).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,90,30,0)');
    ctx.fillStyle = g; ctx.fillRect(F.x - F.ppu * 6, F.y - F.ppu * 6, F.ppu * 12, F.ppu * 12);
    ctx.restore();
    for (const u of [-3.6, -1.2, 1.2, 3.6]) fline(ctx, F, [u, -3.0, u + 0.3, 2.8], 'rgba(255,176,96,' + (0.85 * hot).toFixed(3) + ')', Math.max(1, F.ppu * 0.7));
    fline(ctx, F, [-5.0, 0.3, 5.0, -0.3], '#3a4462', Math.max(1, F.ppu * 0.9));
    // jagged bent-out plate edges catching the light
    fline(ctx, F, [-6.4, -3.6, -2.0, -4.8, 2.6, -3.8, 6.6, -4.4], 'rgba(230,242,255,0.75)', Math.max(0.8, F.ppu * 0.4));
  }
  // head damage: decals + lines on the shared skull and hood, shown by stage and head
  (function addHeadDamage() {
    const S = PART.skull, Hd = PART.hood;
    const L = -1, Rt = 1;
    addLine(S, [onSide(1.5, 7.6, L, 0.3), onSide(6, 6.8, L, 0.3), onSide(9.5, 7.4, L, 0.3)], 'rgba(28,24,44,0.8)', 0.4, [0, 0.3, L], { show: (o) => o.dmg && o.hid === 0 });
    addLine(S, [onSide(0, 4.2, Rt, 0.3), onSide(4.5, 3.4, Rt, 0.3)], 'rgba(28,24,44,0.75)', 0.4, [0, 0, Rt], { show: (o) => o.dmg && o.hid === 2 });
    // stage 1: the left head's cheek panel is gone (dark hole, cables), a crack over the middle brow
    addDecal(S, [onSide(-2.0, 4.0, L, 0.36), onSide(4.0, 3.2, L, 0.36), onSide(10.4, 3.9, L, 0.36), onSide(10.0, -0.6, L, 0.36), onSide(3.0, -1.0, L, 0.36), onSide(-1.6, -0.8, L, 0.36)], HY.rim, [0, 0, L], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 0 });
    addDecal(S, [onSide(-1.2, 3.3, L, 0.4), onSide(4.0, 2.6, L, 0.4), onSide(9.5, 3.2, L, 0.4), onSide(9.2, -0.1, L, 0.4), onSide(3.0, -0.4, L, 0.4), onSide(-0.8, -0.2, L, 0.4)], '#090b14', [0, 0, L], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 0 });
    addLine(S, [onSide(-0.6, 2.2, L, 0.45), onSide(2.5, 0.6, L, 0.45), onSide(5.5, 2.4, L, 0.45), onSide(8.8, 0.8, L, 0.45)], HY.cyan, 0.6, [0, 0, L], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 0 });
    addLine(S, [onSide(-0.4, 0.6, L, 0.45), onSide(3.4, 2.6, L, 0.45), onSide(6.4, 0.4, L, 0.45), onSide(8.8, 2.4, L, 0.45)], HY.pink, 0.6, [0, 0, L], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 0 });
    addLine(S, [onSide(-2.0, 4.0, L, 0.42), onSide(4.0, 3.2, L, 0.42), onSide(10.4, 3.9, L, 0.42)], 'rgba(226,240,255,0.8)', 0.35, [0, 0.2, L], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 0 });
    for (const lift of [0.42, 0.46]) addLine(S, [onTop(3.5, -3.6, lift), onTop(5.6, -1.6, lift), onTop(4.8, 0.6, lift), onTop(7.2, 2.8, lift)], lift < 0.44 ? '#151a28' : 'rgba(255,62,200,0.55)', lift < 0.44 ? 0.6 : 0.25, [0, 1, 0], { show: (o) => o.dmg && o.stage >= 1 && o.hid === 1 });
    // stage 2: the right head's visor cracked (half dark), a scorch on the left head's crown
    addDecal(S, [onSide(12.4, 5.75, Rt, 0.38), onSide(17.5, 4.8, Rt, 0.38), onSide(17, 3.2, Rt, 0.38), onSide(12.8, 3.85, Rt, 0.38)], 'rgba(10,26,34,0.92)', [0, 0, Rt], { show: (o) => o.dmg && o.stage >= 2 && o.hid === 2 });
    addLine(S, [onSide(10.2, 6.6, Rt, 0.42), onSide(12.0, 5.0, Rt, 0.42), onSide(11.2, 4.3, Rt, 0.42), onSide(13.2, 3.0, Rt, 0.42)], '#e8f8ff', 0.3, [0, 0, Rt], { show: (o) => o.dmg && o.stage >= 2 && o.hid === 2 });
    addDecal(S, [onTop(1.0, -2.8, 0.36), onTop(6.0, -3.6, 0.36), onTop(8.4, -1.0, 0.36), onTop(3.6, 0.6, 0.36)], 'rgba(16,14,22,0.5)', [0, 1, 0], { show: (o) => o.dmg && o.stage >= 2 && o.hid === 0 });
    // the hood: a torn notch on its left wing with wiring, a scorch on the right
    addDecal(Hd, [onHood(-20.6, 0, 0.34), onHood(-11.5, 3.2, 0.34), onHood(-15.5, 8.0, 0.34), onHood(-9.6, 12.6, 0.34), onHood(-16.5, 15.8, 0.34), onHood(-20, 9, 0.34)], '#0b0d16', [1, 0, 0], { show: (o) => o.dmg && o.stage >= 2 });
    addLine(Hd, [onHood(-20.6, 0, 0.38), onHood(-11.5, 3.2, 0.38), onHood(-15.5, 8.0, 0.38), onHood(-9.6, 12.6, 0.38), onHood(-16.5, 15.8, 0.38)], 'rgba(226,240,255,0.7)', 0.4, [1, 0, 0], { show: (o) => o.dmg && o.stage >= 2 });
    addLine(Hd, [onHood(-19.4, 4.2, 0.4), onHood(-16.4, 6.6, 0.4), onHood(-18.2, 8.2, 0.4)], HY.cyanDeep, 0.5, [1, 0, 0], { show: (o) => o.dmg && o.stage >= 2 });
    addDecal(Hd, [onHood(9, 13, 0.36), onHood(15, 9, 0.36), onHood(14, 3, 0.36), onHood(8.6, 7, 0.36)], 'rgba(14,12,20,0.55)', [1, 0, 0], { show: (o) => o.dmg && o.stage >= 2 });
    finish(S); finish(Hd);
  })();
  // smoke: thin, slow, rising straight up away from the play area
  // dark 0..1: light steam-grey (a hot wire, stage 1) .. charcoal (something burning, stages 2-3);
  // either way a thin column: about 3 tank-widths tall, never wider than a head
  const SMOKE_LO = [[184, 178, 204], [128, 120, 154], [96, 88, 124]], SMOKE_HI = [[96, 88, 116], [58, 52, 76], [40, 36, 56]];
  function smokeCol(ctx, x, y, k, t, seed, str, red, dark) {
    const dk = clamp01(dark || 0);
    for (let q = 0; q < 7; q++) {
      const ph = (t * (red ? 0.16 : 0.34) + q / 7 + seed * 0.137) % 1;
      const dx = Math.sin(ph * 3.1 + seed) * 3.5 * k + ph * 10 * k;
      const a = Math.min(1, Math.min(1, ph * 6) * (1 - ph) * str * 1.5);
      smokePuff(ctx, x + dx, y - ph * 72 * k, (2.8 + ph * 10.5) * k, seed * 3 + q, a, dk);
    }
  }
  function smokePuff(ctx, cx, cy, rad, seed, a, dk) {
    if (a <= 0.01 || rad <= 0.5) return;
    const c = (i) => { const A = SMOKE_LO[i], B = SMOKE_HI[i], f = dk || 0; return 'rgba(' + ((A[0] + (B[0] - A[0]) * f) | 0) + ',' + ((A[1] + (B[1] - A[1]) * f) | 0) + ',' + ((A[2] + (B[2] - A[2]) * f) | 0) + ','; };
    const g = ctx.createRadialGradient(cx - rad * 0.25, cy - rad * 0.3, rad * 0.1, cx, cy, rad);
    g.addColorStop(0, c(0) + (0.72 * a).toFixed(3) + ')');
    g.addColorStop(0.55, c(1) + (0.52 * a).toFixed(3) + ')');
    g.addColorStop(1, c(2) + '0)');
    ctx.fillStyle = g; ctx.beginPath();
    const N = 7;
    for (let q = 0; q <= N; q++) { const th = (q / N) * TAU, r0 = rad * (0.82 + 0.2 * Math.sin(th * 3 + seed)); const x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0; q ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.closePath(); ctx.fill();
  }
  // a small flame that comes and goes (smooth, never a flash); steady and low when reduced
  function fireEnv(t, seed) { const n = Math.floor(t / 2.6 + seed), f = t / 2.6 + seed - n; return hash(n * 3.7 + seed) > 0.38 ? Math.min(1, f / 0.14, (1 - f) / 0.14) : 0; }
  function smallFire(ctx, x, y, k, t, seed, a, red) {
    if (a <= 0.02) return;
    ctx.save(); ctx.globalAlpha = clamp01(a);
    const tongues = [[-1.6, 0.8, 0], [0, 1.15, 1.3], [1.5, 0.75, 2.1]];
    for (const [ox, hm, sd] of tongues) {
      const fl = red ? 1 : 0.75 + 0.25 * shash(t * 7 + seed + sd) + 0.12 * Math.sin(t * 17 + sd * 3);
      const hh = 7 * k * hm * fl, ww = 2.2 * k, bx = x + ox * k, sway = red ? 0 : (shash(t * 3 + sd + seed) - 0.5) * 2.2 * k;
      const path = (sc) => { ctx.beginPath(); ctx.moveTo(bx - ww * sc, y); ctx.quadraticCurveTo(bx - ww * sc * 1.1, y - hh * sc * 0.55, bx + sway * sc, y - hh * sc); ctx.quadraticCurveTo(bx + ww * sc * 1.1, y - hh * sc * 0.55, bx + ww * sc, y); ctx.closePath(); };
      path(1); ctx.fillStyle = 'rgba(255,110,36,0.85)'; ctx.fill();
      path(0.68); ctx.fillStyle = 'rgba(255,184,72,0.9)'; ctx.fill();
      path(0.36); ctx.fillStyle = 'rgba(255,232,160,0.92)'; ctx.fill();
    }
    ctx.restore();
    glow(ctx, x, y - 3 * k, 9 * k, 'rgba(255,140,50,', 0.32 * a);
  }
  // the 3D spots damage comes from, by stage (world positions follow the parts)
  function surfAt(R, s, phi) {
    const S = R.samples; let j = 1; while (j < S.length - 2 && S[j].bs < s) j++;
    const p = S[j], a = S[j - 1], b = S[j + 1];
    const T = norm3([b.X - a.X, b.Y - a.Y, b.Z - a.Z]);
    let N = coilStripeN(j, p); const d = dot3(N, T); N = norm3(sub3(N, mul3(T, d)));
    const B = cross3(T, N), nn = add3(mul3(N, Math.cos(phi)), mul3(B, Math.sin(phi)));
    return { w: add3([p.X, p.Y, p.Z], mul3(nn, p.w * 0.5)), n: nn };
  }
  function damageEmitters(R, P) {
    const st = P.stage || 0, out = [];
    if (st >= 1) out.push({ w: surfAt(R, 0.6, -0.35).w, smoke: 0.8, spark: 1, seed: 1 });
    if (st >= 2) {
      out.push({ w: surfAt(R, 0.13, -0.3).w, smoke: 1, fire: 1, spark: st >= 3 ? 1 : 0, seed: 2, big: 1 });
      out.push({ w: add3(R.C.w, [0, 3, 2]), smoke: 0.7, fire: st >= 3 ? 1 : 0, seed: 3 });
      const mid = R.heads.find((H) => H.hd.kind === 'front');
      if (mid && !mid.off) out.push({ w: xfP(mid.xf, onHood(-16.5, 6.5, 0.6)), smoke: 0.55, fire: 1, seed: 4, small: 1 });
      const H2 = R.heads[2]; if (H2 && H2.hd.kind === 'side') out.push({ w: xfP(H2.xf, onTop(6, 2, 0.4)), smoke: 0.5, seed: 7, small: 1 });
    }
    if (st >= 1) { const H0 = R.heads[0]; if (H0 && H0.hd.kind === 'side') out.push({ w: xfP(H0.xf, onSide(4, 1.8, -1, 0.6)), smoke: st >= 2 ? 0.5 : 0, spark: 1, seed: 5, small: 1 }); }
    if (st >= 3) {
      const H2 = R.heads[2]; if (H2 && H2.hd.kind === 'side') out.push({ w: xfP(H2.xf, onSide(14, 4.2, 1, 0.6)), spark: 1, seed: 6, small: 1 });
      out.push({ w: surfAt(R, 0.72, -0.4).w, smoke: 0.7, fire: 1, seed: 8, small: 1 });
      out.push({ w: surfAt(R, 0.13, -0.05).w, cable: 1, seed: 9 });
    }
    return out;
  }
  function drawEmitter(ctx, C, P, e) {
    const q = pjw(C, e.w), k = C.k * q.s, t = P.t, red = P.reduced;
    if (e.cable) {
      // a severed power cable hangs from the wound and swings (a pendulum in 3D: it swings toward the eye and back)
      const sw = (red ? 0.18 : 0.55) * Math.sin(t * 2.3), sw2 = (red ? 0.1 : 0.4) * Math.sin(t * 1.7 + 1);
      const L = 16, pts = [];
      for (let i = 0; i <= 10; i++) { const f = i / 10, a = sw * f, b = sw2 * f; pts.push(pjw(C, add3(e.w, [Math.sin(a) * L * f, -Math.cos(a) * Math.cos(b) * L * f - 2 * f * f, Math.sin(b) * L * f * 0.8]))); }
      const flat = []; for (const p of pts) flat.push(p.x, p.y);
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      stroke(ctx, HY.rim, Math.max(2, k * 2.2), flat); stroke(ctx, '#3a4462', Math.max(1.2, k * 1.3), flat);
      ctx.restore();
      const tip = pts[pts.length - 1];
      glow(ctx, tip.x, tip.y, 5 * k, CYAN, red ? 0.25 : 0.35 + 0.25 * shash(t * 4));
      if (!red) { const n = Math.floor(t * 2.4), age = t * 2.4 - n; if (hash(n * 1.9) > 0.35) burst(ctx, tip.x, tip.y, age / 2.4, n * 5 + 3, 5, { a0: -0.4, a1: 3.5, sp: 40 * k, life: 0.35, g: 260 * k, cols: [HY.cyanHot, '#ffd9a0'], shape: 'spark', size: 2 }); }
      return;
    }
    if (e.smoke) smokeCol(ctx, q.x, q.y, k * (e.small ? 0.8 : 1), t, e.seed, e.smoke * (P.stage >= 3 ? 1.25 : 1), red, P.stage >= 2 ? (e.fire ? 0.85 : 0.55) : 0.1);
    if (e.fire) { const a = red ? 0.6 : Math.max(P.stage >= 3 ? 0.35 : 0, fireEnv(t, e.seed * 1.37)); smallFire(ctx, q.x, q.y + 1.5 * k, k * (e.small ? 1.0 : e.big ? 1.5 : 1.25), t, e.seed, a, red); }
    if (e.spark && !red) {
      const per = 0.78 + e.seed * 0.11, n = Math.floor(t / per), age = t - n * per;
      if (hash(n * 3.3 + e.seed) > (P.stage >= 3 ? 0.15 : 0.4)) burst(ctx, q.x, q.y, age, n * 11 + e.seed * 5, 6, { a0: -2.7, a1: -0.4, sp: 60 * k, life: 0.45, g: 240 * k, cols: [HY.cyanHot, HY.pinkHot, '#ffd9a0'], shape: 'spark', size: 2 });
    }
  }

  // critical (< 10%): two red warning lamps on the collar studs at the front, fixed to the collar in
  // 3D (they turn with it and hide when they face away); a slow smooth pulse (about 1 Hz, never a
  // flash), steady when reduced
  function critBeacons(ctx, C, R, CF, fr, t, red) {
    for (const s of [-1, 1]) {
      const an = s * 0.62, n = add3(mul3(fr.F, Math.sin(an)), mul3(fr.L, Math.cos(an)));
      const nn = norm3([n[0], 0.25, n[2]]), nc = camVec(C, nn[0], nn[1], nn[2]);
      if (nc[2] < 0.05) continue;
      const w = add3(R.C.w, add3(mul3(nn, CF.collarR * 1.02), [0, 1.2, 0])), q = pjw(C, w);
      const pu = red ? 0.7 : 0.55 + 0.45 * Math.sin(t * TAU * 1.05 + (s > 0 ? 1.2 : 0)), r = Math.max(1.2, 1.6 * C.k * q.s);
      glow(ctx, q.x, q.y, r * 6, REDA, 0.42 * pu * nc[2]);
      ctx.fillStyle = HY.rim; ctx.beginPath(); ctx.arc(q.x, q.y, r * 1.35, 0, TAU); ctx.fill();
      ctx.fillStyle = rgbS([255, 70 + 100 * pu, 70 + 40 * pu]); ctx.beginPath(); ctx.arc(q.x, q.y, r, 0, TAU); ctx.fill();
    }
  }

  // ================================================================ THE WHOLE SERPENT (depth sorted)
  // Every part is an item with a depth key (zk = horizontal depth toward the eye); the plinth
  // and shadow go first, then far to near: coil pieces behind the spire, the spire, the coil
  // in front, the collar, necks and heads, damage smoke at its own depth.
  function drawSerpent(ctx, P, CF, R, o) {
    o = o || {};
    R = R || rigOf(P, CF);
    const C = R.C3, k = P.k, t = P.t, S = R.samples;
    P.stage = P.stage == null ? stageOf(P.hp == null ? 1 : P.hp) : P.stage;
    const st = P.stage, flick = st >= 3 ? neonDip(t, P.reduced) : 1;
    const neon = (P.neon == null ? 1 : P.neon) * flick;
    // critical (< 10%): the magenta spine runs hot toward red, more so as it dips (a failing supply)
    const critCol = st >= 3 && !o.noDamage && !o.neonCol ? rgbS(mixC(hex2(HY.pink), [255, 70, 60], clamp01(0.4 + (1 - flick) * 0.9))) : null;
    const items = [];
    const sp = P.spire || CF.spire;
    if (!o.noGround) {
      if (P.rig !== false) { const top = drawPlinth(ctx, C, P, sp, CF); contactShadow(ctx, C, P, R, CF, top); }
      else contactShadow(ctx, C, P, R, CF, null);
    }
    if (P.rig !== false) items.push({ zk: 0, fn: () => { if (P.cables) for (const cb of P.cables) drawCable(ctx, cb, P, P.cableFade); drawSpire3(ctx, C, P, sp); } });
    else if (P.cables) items.push({ zk: 0, fn: () => { for (const cb of P.cables) drawCable(ctx, cb, P, P.cableFade); } });
    // the body: lit tube pieces
    tubePrep(C, S, k, coilStripeN);
    const decals = o.noDamage ? null : COIL_DMG.filter((d) => d.st <= st);
    const tubeO = { pal: o.pal || TP.hydra, palB: o.palB || TP.hydraB, neon, t, reduced: P.reduced, seamEvery: 8, seamShift: P.seamShift || 0, decals, alpha: o.alpha,
      gap: st >= 1 && !o.noDamage ? (p) => (p.bs > 0.572 && p.bs < 0.628) || (st >= 2 && p.bs > -0.04 && p.bs < 0.25) : null, pulseSpeed: o.pulseSpeed, neonCol: o.neonCol || critCol, pulseCol: o.pulseCol || (critCol ? '#ffb0a0' : null) };
    const PC = 6, back = CF.coil.R0 * 0.9;
    for (let i0 = 0; i0 < S.length - 1; i0 += PC) {
      const i1 = Math.min(S.length - 1, i0 + PC);
      let z = 0; for (let i = i0; i <= i1; i++) z += S[i].zk; z /= (i1 - i0 + 1);
      const dim = P.rig !== false || P.blend > 0.5 ? clamp01((-z + 3) / back) * 0.85 : clamp01((-z + 3) / back) * 0.5;
      items.push({ zk: z, fn: () => {
        tubePiece(ctx, C, S, tubeO, i0, i1, dim);
        if (i0 === 0) tailTip(ctx, C, S, P);
        if (st >= 1 && !o.noDamage) brokenSpine(ctx, C, S, P, i0, i1);
      } });
    }
    // collar ring
    const cz = R.C.zk;
    const yaw = P.yaw || 0;
    const colFr = { F: [Math.cos(-yaw), 0, Math.sin(-yaw)], U: [0, 1, 0], L: [0, 0, 0] }; colFr.L = cross3(colFr.F, colFr.U);
    items.push({ zk: cz + 0.4, fn: () => {
      drawPart(ctx, C, PART.collar, XF(add3(R.C.w, [0, 0.6, 0]), colFr, CF.collarR), { rimPx: Math.max(1, k * 0.8), alpha: o.alpha,
        onDecal: (d) => (d.kind === 'stud' ? (st >= 2 && d.idx === 2 ? '#2a2f40' : flick < 0.8 && d.idx % 2 ? '#3a4058' : d.fill) : d.fill) });
      if (o.crown) o.crown(ctx, C, R);
      glow(ctx, R.C.x, R.C.y, CF.collarR * 1.3 * k, PINK, 0.14 * neon);
      if (critCol) critBeacons(ctx, C, R, CF, colFr, t, P.reduced);
    } });
    // necks + heads
    const neckO = { pal: o.pal || TP.hydra, palB: o.palB || TP.hydraB, neon, t, reduced: P.reduced, seamEvery: 7, decals: null, alpha: o.alpha, neonCol: o.neonCol || critCol, pulseCol: o.pulseCol || (critCol ? '#ffb0a0' : null) };
    const braidO = { pal: TP.strand, palB: TP.snakeB, neon, t, reduced: P.reduced, seamEvery: 5, neonCol: HY.cyan, pulseCol: HY.cyanHot, stripeW: 0.2, alpha: o.alpha, pulseScale: 0.6 };
    R.stumps = R.stumps || {};
    for (const H of R.heads) {
      if (H.fade <= 0.001) continue;
      const nw = CF.neckW, side = H.hd.kind === 'side';
      const ph = (o.headStyle && o.headStyle(H)) || {};
      const frac = H.off ? 0.42 : ph.neckFrac == null ? 1 : ph.neckFrac;
      if (frac > 0.02) {
        if (H.braid && !H.off) {
          const strands = braidSamples(C, R, H, frac, 18, nw[0] * 1.05, nw[1] * 1.05, 2.4, H.i * 0.9);
          for (const sd of strands) {
            tubePrep(C, sd, k, (i, p) => p.out);
            let z = 0; for (const p of sd) z += p.zk; z /= sd.length;
            items.push({ zk: z + 0.2, fn: () => { tubePiece(ctx, C, sd, Object.assign({}, braidO, { alpha: (o.alpha == null ? 1 : o.alpha) * H.fade }), 0, sd.length - 1, clamp01(-z / 40) * 0.6); } });
          }
        } else {
          const pts = neckSamples(C, R, H, frac, 16, nw[0], nw[1]);
          tubePrep(C, pts, k, UPN);
          let z = 0; for (const p of pts) z += p.zk; z /= pts.length;
          items.push({ zk: z + 0.2, fn: () => {
            tubePiece(ctx, C, pts, Object.assign({}, neckO, { alpha: (o.alpha == null ? 1 : o.alpha) * H.fade }), 0, pts.length - 1, clamp01(-z / 40) * 0.6);
            if (side && !H.off) finsOnTube(ctx, C, pts.slice(4, 15), 4.2, 3);
            if (H.off) stumpCap(ctx, C, pts, P, H.i * 7.7);
          } });
          if (H.off) R.stumps[H.i] = pts[pts.length - 1];
        }
      }
      if (!H.off) {
        const dimH = H.zk < -8 && P.rig !== false ? 1 : 0;
        items.push({ zk: H.zk + (side ? 0.6 : 0.3), fn: () => drawHead(ctx, C, H, P, Object.assign({ dmg: !o.noDamage, dim: dimH, alpha: (o.alpha == null ? 1 : o.alpha) * H.fade }, ph)) });
      }
    }
    // flying heads, their tethers and their shadows
    for (const H of R.heads) {
      if (!H.off) continue;
      const sock = H.socketW, stump = R.stumps[H.i];
      if (stump && P.tethers !== false) items.push({ zk: (stump.zk + H.zk) / 2, fn: () => tether3(ctx, C, [stump.X, stump.Y, stump.Z], sock, P, H.i) });
      items.push({ zk: H.zk + 0.6, fn: () => drawHead(ctx, C, H, P, { dmg: !o.noDamage }) });
    }
    // damage smoke, fires, sparks at their 3D spots
    if (!o.noDamage) for (const e of damageEmitters(R, P)) { const q = pjw(C, e.w); items.push({ zk: q.zk + 0.8, fn: () => drawEmitter(ctx, C, P, e) }); }
    if (o.extraItems) for (const it of o.extraItems(C, R)) items.push(it);
    items.sort((a, b) => a.zk - b.zk);
    for (const it of items) it.fn();
    return R;
  }
  // the tail's neon plug (follows the tail tip in 3D)
  function tailTip(ctx, C, S, P) {
    const tip = S[0], b = S[2];
    const dx = tip.x - b.x, dy = tip.y - b.y, dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl, k = C.k * tip.s;
    poly(ctx, '#2a3046', [tip.x - uy * 2 * k, tip.y + ux * 2 * k, tip.x + ux * 5 * k, tip.y + uy * 5 * k, tip.x + uy * 2 * k, tip.y - ux * 2 * k]);
    poly(ctx, HY.cyan, [tip.x + ux * 2.4 * k - uy * 0.8 * k, tip.y + uy * 2.4 * k + ux * 0.8 * k, tip.x + ux * 4.6 * k, tip.y + uy * 4.6 * k, tip.x + ux * 2.4 * k + uy * 0.8 * k, tip.y + uy * 2.4 * k - ux * 0.8 * k]);
    glow(ctx, tip.x + ux * 4 * k, tip.y + uy * 4 * k, 5 * k, CYAN, 0.4);
  }
  // the broken magenta spine at the open plate arcs across its gap now and then
  function brokenSpine(ctx, C, S, P, i0, i1) {
    if (P.reduced) return;
    let a = -1, b = -1;
    for (let i = i0; i <= i1; i++) { if (S[i].bs >= 0.567 && a < 0) a = i; if (S[i].bs <= 0.633) b = i; }
    if (a < 0 || b < a || S[a].sv < 0.15) return;
    const n = Math.floor(P.t * 1.6), age = P.t * 1.6 - n;
    if (hash(n * 5.1) < 0.45 || age > 0.3) return;
    const p = S[Math.max(0, a - 1)], q = S[Math.min(S.length - 1, b + 1)];
    bolt(ctx, surfX(p, p.as), surfY(p, p.as), surfX(q, q.as), surfY(q, q.as), n + age * 6, 5, p.r * 0.5, Math.max(1, C.k * 0.5), 0.9 * (1 - age / 0.3), 'rgba(255,62,200,1)', HY.pinkHot);
  }
  // swept fins along the top of a neck tube (the WARLORD's spine-spike language), upright in 3D
  function finsOnTube(ctx, C, pts, size, n) {
    if (pts.length < 3) return;
    for (let q = 0; q < n; q++) {
      const i = Math.min(pts.length - 2, Math.max(1, Math.round(((q + 0.5) / n) * (pts.length - 1))));
      const a = pts[i - 1], b = pts[i + 1], p = pts[i];
      const T = norm3([b.X - a.X, b.Y - a.Y, b.Z - a.Z]);
      let up = sub3([0, 1, 0], mul3(T, T[1])); up = norm3(up);
      const base = [p.X + up[0] * p.w * 0.42, p.Y + up[1] * p.w * 0.42, p.Z + up[2] * p.w * 0.42], hgt = size * (q % 2 ? 0.8 : 1);
      const P0 = pjw(C, add3(base, mul3(T, -hgt * 0.55))), P1 = pjw(C, add3(add3(base, mul3(up, hgt)), mul3(T, -hgt * 0.5))), P2 = pjw(C, add3(base, mul3(T, hgt * 0.45)));
      poly(ctx, HY.rim, [P0.x, P0.y, P1.x, P1.y, P2.x, P2.y]);
      poly(ctx, HY.crest, [lerp(P0.x, P2.x, 0.12), lerp(P0.y, P2.y, 0.12), lerp(P1.x, P2.x, 0.08), lerp(P1.y, P2.y, 0.08) + 0.5, lerp(P2.x, P0.x, 0.12), lerp(P2.y, P0.y, 0.12)]);
      stroke(ctx, HY.pink, Math.max(0.8, C.k * 0.45), [lerp(P0.x, P1.x, 0.2), lerp(P0.y, P1.y, 0.2), P1.x, P1.y]);
    }
  }
  function stumpCap(ctx, C, pts, P, seed) {
    const e = pts[pts.length - 1], e2 = pts[pts.length - 3], t = P.t;
    const ux2 = e.x - e2.x, uy2 = e.y - e2.y, L2 = Math.hypot(ux2, uy2) || 1, nx2 = -uy2 / L2, ny2 = ux2 / L2, w = e.r || e.wp * 0.5;
    poly(ctx, '#1a1f2d', [e.x + nx2 * w, e.y + ny2 * w, e.x + ux2 / L2 * w * 0.5, e.y + uy2 / L2 * w * 0.5, e.x + ux2 / L2 * w * 0.1 + nx2 * w * 0.2, e.y + uy2 / L2 * w * 0.1 + ny2 * w * 0.2, e.x + ux2 / L2 * w * 0.6 - nx2 * w * 0.4, e.y + uy2 / L2 * w * 0.6 - ny2 * w * 0.4, e.x - nx2 * w, e.y - ny2 * w]);
    glow(ctx, e.x, e.y, w * 1.6, PINK, 0.4);
    if (!P.reduced) {
      const bt = t * 5 + seed;
      bolt(ctx, e.x, e.y, e.x + (shash(bt) - 0.5) * w * 4, e.y - shash(bt * 1.3 + 17) * w * 3, bt, 4, w * 0.5, Math.max(1, C.k * 0.5), 0.9, 'rgba(62,240,255,1)', HY.cyanHot);
    } else bolt(ctx, e.x, e.y, e.x + w, e.y - w * 1.5, seed, 4, w * 0.4, Math.max(1, C.k * 0.45), 0.6, 'rgba(62,240,255,1)', HY.cyanHot);
    smokeCol(ctx, e.x, e.y, C.k * 0.8, t, seed, 0.6, P.reduced, 0.45);
  }
  // A flying head stays linked to its severed neck by a thin neon data tether: a 3D curve
  // that sags under the head and passes in front of or behind the body with it.
  function tether3(ctx, C, a, b, P, i) {
    const m = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - Math.abs(b[0] - a[0]) * 0.18 - 6, (a[2] + b[2]) / 2 + 4];
    const pts = []; for (let q = 0; q <= 14; q++) { const f = q / 14, u = 1 - f; const w = [u * u * a[0] + 2 * u * f * m[0] + f * f * b[0], u * u * a[1] + 2 * u * f * m[1] + f * f * b[1], u * u * a[2] + 2 * u * f * m[2] + f * f * b[2]]; const p = pjw(C, w); pts.push(p.x, p.y); }
    const path = () => { ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let q = 2; q < pts.length; q += 2) ctx.lineTo(pts[q], pts[q + 1]); };
    const k = C.k;
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.globalCompositeOperation = 'screen';
    path(); ctx.globalAlpha = 0.16; ctx.strokeStyle = i === 1 ? HY.cyan : HY.pink; ctx.lineWidth = Math.max(2, 2.6 * k); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    path(); ctx.globalAlpha = 0.5; ctx.strokeStyle = i === 1 ? HY.cyanDeep : '#a12a86'; ctx.lineWidth = Math.max(1, 0.7 * k); ctx.stroke();
    const per = 9 * k;
    ctx.setLineDash([per * 0.3, per * 0.7]); ctx.lineDashOffset = -(P.reduced ? 0 : P.t * per * 2.2);
    path(); ctx.globalAlpha = 0.85; ctx.strokeStyle = i === 1 ? HY.cyanHot : HY.pinkHot; ctx.lineWidth = Math.max(1, 0.9 * k); ctx.stroke();
    ctx.restore();
  }

  // ================================================================ SPARK SNAKE (minion), in 3D
  // Units: ~34 = reared crest height. Gunmetal chrome, a CYAN neon spine (the hydra's is
  // magenta), a magenta visor, battery cells, a tesla-prong tail. It undulates SIDE TO SIDE like
  // a real snake (the camera sees the waves in depth), rears its cobra neck, turns its head in 3D.
  const SNK_H = 34;
  // Rodrigues rotation of v about unit axis ax by angle an
  function rotAx(v, ax, an) {
    const c = Math.cos(an), s = Math.sin(an), d = dot3(ax, v), cr = cross3(ax, v);
    return [v[0] * c + cr[0] * s + ax[0] * d * (1 - c), v[1] * c + cr[1] * s + ax[1] * d * (1 - c), v[2] * c + cr[2] * s + ax[2] * d * (1 - c)];
  }
  // a snake on the ground: base (world, its front coil), heading hd, scale sc (world units per
  // snake unit). o: { reduced, rear, lunge, slither, travel, jaw, charge, look (head turn), tumble: {ax, an, ctr} }
  function snakeGround(base, hd, sc, t, o) {
    const am = o.reduced ? 0.4 : 1, rear = clamp01(o.rear == null ? 1 : o.rear), lunge = clamp01(o.lunge || 0);
    const F = [Math.cos(hd), 0, Math.sin(hd)], U = [0, 1, 0], Lt = cross3(F, U), trav = o.travel || 0;
    const at = (u, side, up) => add3(base, add3(mul3(F, u * sc), add3(mul3(Lt, side * sc), mul3(U, up * sc))));
    const pts = [];
    const N = 26;
    for (let i = 0; i <= N; i++) {
      const s = i / N, u = -38 + s * 40;
      const ph = (u + trav) / 9.5 - t * 2.6 * am * (o.slither ? 1 : 0.45);
      const A = (o.slither ? 5.2 : 3.2) * (0.35 + 0.65 * (1 - s)) * Math.min(1, (1 - s) * 5);
      pts.push({ p: at(u, Math.sin(ph) * A, 3.6 + Math.max(0, Math.cos(ph)) * 0.9 * A * 0.25), w: lerp(3.4, 8.2, Math.min(1, s * 1.5)) * sc });
    }
    const sway = Math.sin(t * 1.9) * 1.6 * am * rear;
    const hx = lerp(12, 5, rear) + lunge * 17 + sway * 0.5, hy = lerp(8, 30, rear) - lunge * 13 + sway * 0.4;
    const p0 = at(2, 0, 4), p1 = at(13, 0, 3.5), p2 = at(lerp(14, -10, rear) + lunge * 12, sway * 0.6, lerp(5, 20, rear)), p3 = at(hx, sway * 1.2, hy);
    for (let i = 1; i <= 14; i++) pts.push({ p: bez3(p0, p1, p2, p3, i / 14), w: lerp(8.2, 6.4, i / 14) * sc });
    const pitch = lerp(lerp(0.35, -0.12, rear), 0.45, lunge);
    let fr = frame(hd + (o.look || 0) + sway * 0.04, pitch), head = p3;
    if (o.tumble) {
      const T = o.tumble;
      for (const q of pts) q.p = add3(T.ctr, rotAx(sub3(q.p, T.ctr), T.ax, T.an));
      head = add3(T.ctr, rotAx(sub3(head, T.ctr), T.ax, T.an));
      fr = { F: rotAx(fr.F, T.ax, T.an), U: rotAx(fr.U, T.ax, T.an), L: rotAx(fr.L, T.ax, T.an) };
    }
    return { pts, xf: XF(head, fr, 0.72 * sc), F, Lt, sc, jaw: o.jaw || 0, charge: o.charge || 0 };
  }
  // a snake flying along a 3D path: its head at path(tHead); its body trails along the path
  // behind it (so it curves through depth); a little lateral writhe rides on top.
  function snakeFly(path, tHead, len, sc, t, o) {
    const N = 22, pts = [];
    const head = path(tHead), ahead = path(tHead + 0.02);
    for (let i = 0; i <= N; i++) {
      const f = i / N, tt = tHead - (1 - f) * len;
      const p = path(tt), q = path(tt + 0.01);
      const T = norm3(sub3(q, p));
      let side = cross3(T, [0, 1, 0]); if (Math.hypot(side[0], side[1], side[2]) < 0.1) side = [1, 0, 0]; side = norm3(side);
      const wr = Math.sin(f * 9 - t * 9) * 2.6 * sc * (1 - f) * (o.reduced ? 0.3 : 1);
      pts.push({ p: add3(p, mul3(side, wr)), w: lerp(3.4, 7.2, Math.min(1, f * 1.4)) * sc });
    }
    const dir = norm3(sub3(ahead, head));
    const hd = headingOf(dir), pitch = -Math.asin(clamp(dir[1], -0.95, 0.95));
    return { pts, xf: XF(head, frame(hd, pitch * 0.8), 0.72 * sc), sc, jaw: o.jaw == null ? 0.25 : o.jaw, charge: o.charge || 0, fly: true };
  }
  const BATT = [0.3, 0.45, 0.6, 0.75].map((s) => ({ s, phi: 0, su: 1, sv: 1, reach: 1, fn: (ctx, F) => {
    fpoly(ctx, F, [-1.6, -1.1, 1.6, -1.1, 1.6, 1.0, -1.6, 1.0], HY.rim);
    fpoly(ctx, F, [-1.2, -0.7, 1.2, -0.7, 1.2, 0.6, -1.2, 0.6], HY.cyan);
    glow(ctx, F.x, F.y, 4 * F.ppu, CYAN, 0.3);
  } }));
  // draw a snake rig (from snakeGround / snakeFly) with camera C. o: { reduced, t, alpha, shadow (groundY fn), dim }
  function drawSnake3(ctx, C, S, o) {
    o = o || {};
    const t = o.t || 0, red = !!o.reduced, sc = S.sc;
    const pts = S.pts.map((q, i) => { const s = { bs: i / (S.pts.length - 1), X: q.p[0], Y: q.p[1], Z: q.p[2], w: q.w }; pj(C, s.X, s.Y, s.Z, s); return s; });
    let Sx = 0; for (let i = 0; i < pts.length; i++) { if (i) Sx += Math.hypot(pts[i].X - pts[i - 1].X, pts[i].Y - pts[i - 1].Y, pts[i].Z - pts[i - 1].Z); pts[i].S = Sx; }
    if (o.shadow !== false && !S.fly) { const m = pts[(pts.length / 2) | 0]; airShadow(ctx, C, m.X, 0, m.Z, 22 * sc, 0.4); }
    // tesla-prong tail: two tines spread SIDEWAYS in 3D, a live arc between their tips
    const tl = pts[0], t2 = pts[3];
    const bk = norm3([tl.X - t2.X, tl.Y - t2.Y, tl.Z - t2.Z]);
    let sd = cross3(bk, [0, 1, 0]); if (Math.hypot(sd[0], sd[1], sd[2]) < 0.1) sd = [0, 0, 1]; sd = norm3(sd);
    const T0 = [tl.X, tl.Y, tl.Z], tips = [];
    for (const s of [-1, 1]) {
      const a = pjw(C, add3(T0, add3(mul3(bk, 4 * sc), mul3(sd, s * 3 * sc)))), b = pjw(C, add3(T0, add3(mul3(bk, 8 * sc), mul3(sd, s * 2.6 * sc))));
      const pp = [tl.x, tl.y, a.x, a.y, b.x, b.y];
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      stroke(ctx, HY.rim, Math.max(1.5, sc * C.k * 1.6), pp); stroke(ctx, '#9aa6c2', Math.max(1, sc * C.k * 0.9), pp);
      tips.push(b);
    }
    bolt(ctx, tips[0].x, tips[0].y, tips[1].x, tips[1].y, red ? 3 : t * 6, 4, 2 * sc * C.k, Math.max(1, sc * C.k * 0.5), 0.95 * (o.alpha == null ? 1 : o.alpha), 'rgba(62,240,255,1)', HY.cyanHot);
    glow(ctx, (tips[0].x + tips[1].x) / 2, (tips[0].y + tips[1].y) / 2, 7 * sc * C.k, CYAN, 0.5);
    tubePrep(C, pts, C.k, UPN);
    // body pieces and the head, depth sorted among themselves (a coiled snake overlaps itself)
    const items = [];
    const tO = { pal: TP.snake, palB: TP.snakeB, neon: 1, t, reduced: red, seamEvery: 5 * sc, neonCol: HY.cyan, pulseCol: HY.cyanHot, rimPx: Math.max(1, sc * C.k * 0.9), alpha: o.alpha, decals: BATT, pulseScale: sc * 0.5 };
    for (let i0 = 0; i0 < pts.length - 1; i0 += 5) {
      const i1 = Math.min(pts.length - 1, i0 + 5); let z = 0; for (let i = i0; i <= i1; i++) z += pts[i].zk; z /= i1 - i0 + 1;
      items.push({ zk: z, fn: () => { tubePiece(ctx, C, pts, tO, i0, i1, o.dim || 0); if (i1 >= pts.length - 13 && i0 <= pts.length - 4) finsOnTube(ctx, C, pts.slice(Math.max(i0, pts.length - 13), Math.min(i1 + 1, pts.length - 2)), 3.2 * sc, 2); } });
    }
    const hp = pjw(C, S.xf.o), Fc = camVec(C, S.xf.a[0], S.xf.a[1], S.xf.a[2]);
    const jaw = clamp01(S.jaw), mw = xfP(S.xf, [26.5, -0.9 - jaw * 2.6, 0]), mp = pjw(C, mw);
    const H = { hd: { kind: 'side' }, i: 5, xf: S.xf, x: hp.x, y: hp.y, zk: hp.zk, s: hp.s, hs: S.xf.sc * C.k * hp.s, Fc, jaw, charge: clamp01(S.charge), off: false, thrust: 0, visor: 1, mouth: { x: mp.x, y: mp.y, w: mw }, fade: 1 };
    items.push({ zk: hp.zk + 0.5, fn: () => drawHead(ctx, C, H, { t, reduced: red, stage: 0 }, { snake: true, skull: PART.snakeSkull, visorCol: 'rgba(255,62,200,', alpha: o.alpha, dmg: false }) });
    items.sort((a, b) => a.zk - b.zk);
    for (const it of items) it.fn();
    // crackle along the body (bursts, never more than ~2 per second)
    const cyc = Math.floor(t * 2.2), age = t * 2.2 - cyc;
    if (!red && !o.calmArc && age < 0.35 && hash(cyc * 2.1) > 0.3) {
      const a = pts[4 + (cyc % 8)], b = pts[14 + (cyc % 7)];
      bolt(ctx, a.x, a.y - a.r * 1.1, b.x, b.y - b.r * 1.1, cyc, 6, 2.4 * sc * C.k, Math.max(1, sc * C.k * 0.45), 0.85 * (1 - age / 0.35), 'rgba(62,240,255,1)', HY.cyanHot);
    }
    return { mouth: H.mouth, head: { x: hp.x, y: hp.y }, pts };
  }
  // the classic call: a snake standing at screen (x, G), facing f (+1 right), size by u
  function drawSnakeAt(ctx, x, G, u, f, t, o) {
    o = o || {};
    const k = (0.95 * u) / SNK_H, C = mkCam(x, G, k, { yh: 14 });
    const hd = f > 0 ? -0.32 : Math.PI + 0.32;           // a 3/4 view: the far side of the body shows
    const S = snakeGround([0, 0, 0], hd, 1, t, o);
    return drawSnake3(ctx, C, S, { t, reduced: o.reduced, alpha: o.alpha });
  }

  // ================================================================ HYDRA OVERLORD (mega)
  // The halo: twelve extruded ring segments in a plane behind the middle head (turning with the
  // boss's yaw, so it narrows to an ellipse as it turns), spinning in that plane, with a
  // counter-rotating inner ring and gold gems. asm(q) -> null | { o, fr, sc } overrides a
  // segment (the fusion flies them in).
  function haloFrame(R) {
    const mid = R.heads.find((H) => H.hd.kind === 'front'), yaw = R.P.yaw || 0;
    const ctr = xfP(mid.home, [-10, 9, 0]);
    const X = [Math.cos(yaw), 0, -Math.sin(yaw)], tilt = 0.22;
    const N0 = [Math.sin(yaw), 0, Math.cos(yaw)];
    const Y = norm3(add3(mul3([0, 1, 0], Math.cos(tilt)), mul3(N0, -Math.sin(tilt))));
    return { ctr, X, Y, N: cross3(X, Y), R: 54 };
  }
  function haloSegXF(Hf, q, rot) {
    const a = rot + (q * TAU) / 12, ca = Math.cos(a), sa = Math.sin(a);
    const A = add3(mul3(Hf.X, ca), mul3(Hf.Y, sa)), B = add3(mul3(Hf.X, -sa), mul3(Hf.Y, ca));
    return { o: Hf.ctr, a: A, b: B, c: Hf.N, sc: Hf.R };
  }
  function drawHalo(ctx, C, R, t, red, o) {
    o = o || {};
    const Hf = haloFrame(R), rot = (red ? 0.04 : 0.16) * t + (o.rotAdd || 0), on = o.on == null ? 1 : o.on;
    const pc = pjw(C, Hf.ctr);
    if (on > 0.05) glow(ctx, pc.x, pc.y, Hf.R * C.k * pc.s * 0.95, PINK, 0.13 * on);
    // the counter-rotating inner ring (a projected circle: an ellipse that turns with the boss)
    if (on > 0.05) {
      ctx.save(); ctx.globalAlpha = 0.7 * on; ctx.strokeStyle = HY.cyan; ctx.lineWidth = Math.max(1, C.k);
      ctx.beginPath();
      for (let q = 0; q <= 48; q++) { const a = -rot * 1.6 + (q * TAU) / 48, w = add3(Hf.ctr, add3(mul3(Hf.X, Math.cos(a) * Hf.R * 0.78), mul3(Hf.Y, Math.sin(a) * Hf.R * 0.78))); const p = pjw(C, w); q ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
      ctx.stroke();
      ctx.setLineDash([3 * C.k, 5 * C.k]); ctx.lineDashOffset = red ? 0 : -t * 12 * C.k; ctx.strokeStyle = HY.cyanHot; ctx.stroke(); ctx.setLineDash([]);
      ctx.restore();
    }
    // segments far to near
    const segs = [];
    for (let q = 0; q < 12; q++) {
      const ov = o.asm ? o.asm(q, Hf, rot) : null;
      if (ov === false) continue;
      const xf = ov || haloSegXF(Hf, q, rot), c = xfP(xf, [0.93, 0, 0]);
      segs.push({ xf, z: pjw(C, c).zk, q, lit: ov ? ov.lit == null ? 0 : ov.lit : 1 });
    }
    segs.sort((a, b) => a.z - b.z);
    for (const s of segs) {
      drawPart(ctx, C, PART.haloSeg, s.xf, { rimPx: Math.max(0.8, C.k * 0.7) });
      if (s.lit > 0.05) {
        const g = pjw(C, xfP(s.xf, [1.06, 0.26, 0])), sz = Math.max(1.5, 2.4 * C.k * g.s);
        const col = s.q % 3 === 0 ? HY.gold : s.q % 2 ? HY.cyan : HY.pink;
        poly(ctx, col, [g.x, g.y - sz, g.x + sz * 0.8, g.y, g.x, g.y + sz, g.x - sz * 0.8, g.y]);
        if (s.q % 3 === 0) glow(ctx, g.x, g.y, sz * 3, GOLD, 0.35 * s.lit);
      }
    }
  }
  function overlordPose(x, G, k, t, reduced, hp, extra) {
    const P = { x, G, k, t, yaw: 0, look: 0, phase: 3, act: 'idle', hp: hp == null ? 1 : hp, reduced, blend: 0, cab: null, heads: [], rig: true, cables: null, neon: 1.25 };
    const am = reduced ? 0.4 : 1;
    // the crown of heads breathes as a wave running round it
    P.heads = OVER.heads.map((hd, i) => {
      if (hd.kind === 'front') return { dy: Math.sin(t * 0.9) * 1.5 * am };
      const w = Math.sin(t * 1.25 * (reduced ? 0.6 : 1) - i * 0.7) * am, sd = hd.p[0] < 0 ? -1 : 1;
      return { dx: sd * w * 2.5, dy: w * 3, dp: w * 0.08, dhd: -sd * w * 0.06 };
    });
    if (extra) extra(P);
    return P;
  }
  // gold crown trim round the collar (3D teeth on the collar ring)
  function crownTrim(ctx, C, R) {
    const CF = R.CF, yaw = R.P.yaw || 0, rr = CF.collarR * 1.02, out = [];
    for (let q = 0; q < 14; q++) {
      const a = (q / 14) * TAU - yaw, dir = [Math.cos(a), 0, Math.sin(a)];
      const base = add3(R.C.w, mul3(dir, rr)), tipY = q % 2 ? 7 : 10;
      const b0 = pjw(C, add3(base, add3([0, 2.4, 0], mul3([-dir[2], 0, dir[0]], 2.4)))), b1 = pjw(C, add3(base, add3([0, 2.4, 0], mul3([-dir[2], 0, dir[0]], -2.4)))), tp = pjw(C, add3(base, [0, tipY, 0]));
      out.push({ z: b0.zk, pts: [b0.x, b0.y, tp.x, tp.y, b1.x, b1.y], lit: camVec(C, dir[0], 0, dir[2])[0] < 0.2 });
    }
    out.sort((a, b) => a.z - b.z);
    for (const s of out) { if (s.z < R.C.zk - 2) continue; poly(ctx, HY.rim, s.pts.map((v, i) => v + (i % 2 ? 0 : 0))); poly(ctx, s.lit ? '#ffd86a' : '#c9962a', s.pts); }
  }
  function drawOverlord(ctx, P, o) {
    o = o || {};
    P.spire = P.spire || OVER_SPIRE;
    const R = rigOf(P, OVER);
    const halo = { zk: 0, fn: null };
    drawSerpent(ctx, P, OVER, R, Object.assign({
      crown: crownTrim,
      extraItems: (C, R2) => { const Hf = haloFrame(R2), z = pjw(C, Hf.ctr).zk; halo.zk = z; return [{ zk: z, fn: () => drawHalo(ctx, C, R2, P.t, P.reduced, o.halo) }]; },
    }, o));
    return R;
  }
  // the Overlord's tower: the same rooftop antenna spire, scaled into Overlord units by the caller
  let OVER_SPIRE = { h: 110, arm: 0, base: 30, cableY: 0 };
  function drawMega(ctx, s) {
    s = s || {};
    const was = CALM; CALM = !!s.reduced;
    try { return drawMegaBody(ctx, s); } finally { CALM = was; }
  }
  function drawMegaBody(ctx, s) {
    if (s.pose) return drawPose(ctx, s, true);            // QA pass-through (task P2): a scene's pose, see poseS
    const u = s.u || 40, k = (MEGA_TANKS * u) / OVER.top;     // 8.0 tank heights, 2x size S
    const P = overlordPose(s.x || 0, s.groundY || 0, k, s.t || 0, !!s.reduced, s.hp);
    P.yaw = s.yaw != null ? s.yaw : (s.face === -1 ? -0.22 : 0.22);
    P.spire = { h: 104, arm: 0, base: 30, cableY: 0, needle: 18 };
    if (s.rig === false) P.rig = false;
    if (s.act === 'attack' || s.act === 'special') P.heads.forEach((h) => { h.jaw = 0.8; h.charge = 0.8; });
    return drawOverlord(ctx, P);
  }

  // ================================================================ SCENE EFFECTS
  // ---- player round: the game's ORD.cannon, verbatim geometry
  function shellSprite(ctx, R) {
    const ogive = (x0, x1, x2, h, f) => { ctx.beginPath(); ctx.moveTo(x0, -h); ctx.lineTo(x1, -h); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, -h * 0.66, x2, 0); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, h * 0.66, x1, h); ctx.lineTo(x0, h); ctx.closePath(); ctx.fillStyle = f; ctx.fill(); };
    const rect = (xa, xb, h, f) => { ctx.fillStyle = f; ctx.fillRect(xa, -h, xb - xa, h * 2); };
    ogive(-1.05 * R, 0.25 * R, 1.25 * R, 0.40 * R, '#aab4c4');
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.40 * R, 1.30 * R, 0.20 * R);
    rect(-0.88 * R, -0.60 * R, 0.44 * R, '#c98a4b');
    rect(-1.18 * R, -1.05 * R, 0.34 * R, '#7c8698');
    poly(ctx, '#ff5a52', [0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R]);
  }
  function muzzleFlash(ctx, x, y, dx, dy, R, age) {
    const ft = age / (CALM ? 0.4 : 0.155);
    if (ft >= 0 && ft < 1) {
      const g = Math.pow(ft, 0.38), a = Math.pow(1 - ft, 1.25) * (CALM ? 0.4 : 1), len = R * (1.8 + 2 * g), hw = R * (0.55 + 0.5 * g);
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      lance(ctx, x, y, dx, dy, len, hw, [[0, 'rgba(255,236,190,' + (0.9 * a).toFixed(3) + ')'], [0.25, 'rgba(255,206,92,' + (0.8 * a).toFixed(3) + ')'], [0.6, 'rgba(255,134,28,' + (0.5 * a).toFixed(3) + ')'], [1, 'rgba(190,52,10,0)']]);
      lance(ctx, x, y, dx, dy, len * 0.5, hw * 0.44, [[0, 'rgba(255,240,200,' + (0.95 * a).toFixed(3) + ')'], [1, 'rgba(255,214,120,0)']]);
      ctx.restore();
      glow(ctx, x, y, R * (1.5 + 0.9 * g), 'rgba(255,196,92,', 0.45 * a);
    }
    const st = clamp01(age / 0.6);
    if (age >= 0 && st < 1) for (let q = 0; q < 3; q++) puff(ctx, x + dx * R * (0.9 + q * 1.2) * (0.4 + st * 1.6), y + dy * R * (0.9 + q * 1.2) * (0.4 + st * 1.6) - R * st * (0.7 + q * 0.3), R * (0.8 + q * 0.3) * (0.5 + st * 1.5), q * 2.7, Math.pow(1 - st, 1.7) * (0.9 - q * 0.2), false);
  }
  // Shell impact on the boss: the game's detonate() look (rings + fireball + sparks + smoke).
  function shellHit(ctx, x, y, age, seed, r, big) {
    if (age < 0 || age > 1.6) return;
    const R = r * (big ? 1.3 : 1);
    ring(ctx, x, y, age, 0.5, R * 0.3, R * 2.2, '#ffb84d', 2.5);
    if (CALM) glow(ctx, x, y, R * 1.6, 'rgba(255,190,90,', 0.2 * env(age, 0, 0.7, 0.2, 0.5));
    else {
      ring(ctx, x, y, age, 0.32, R * 0.15, R * 1.4, '#ffe2a0', 2);
      if (age < 0.16) glow(ctx, x, y, R * 2.2, 'rgba(255,190,90,', 0.6 * (1 - age / 0.16));
    }
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    burst(ctx, x, y, age, seed, 7, { a0: 0, a1: TAU, sp: R * 3.2, life: 0.5, g: R * 2, cols: ['rgba(255,140,50,0.55)', 'rgba(255,200,110,0.45)'], shape: 'disc', size: R * 0.26 });
    ctx.restore();
    burst(ctx, x, y, age, seed + 50, 12, { a0: 0, a1: TAU, sp: R * 6, life: 0.6, g: R * 9, cols: ['#ffd9a0', '#ffb84d', big ? HY.coreHot : '#fff2c0'], shape: 'spark', size: 2 });
    burst(ctx, x, y, age, seed + 90, 6, { a0: -2.6, a1: -0.5, sp: R * 4.5, life: 0.8, g: R * 14, cols: ['#596482', '#8e9ab4', '#3c4560'], shape: 'rect', size: R * 0.32 });
    for (let q = 0; q < 3; q++) { const ph = clamp01((age - 0.05) / 1.4); if (ph > 0 && ph < 1) puff(ctx, x + (q - 1) * R * 0.5, y - ph * R * 2.6, R * (0.4 + ph * 0.9), seed + q, (1 - ph) * 0.7, true); }
  }
  // "x2" weak-spot pop and plain damage numbers.
  function popX2(ctx, x, y, age, px) {
    if (age < 0 || age > 1.25) return;
    const sc = age < 0.12 ? lerp(0.4, 1.3, age / 0.12) : age < 0.24 ? lerp(1.3, 1, (age - 0.12) / 0.12) : 1;
    const a = age > 0.95 ? 1 - (age - 0.95) / 0.3 : 1;
    const yy = y - easeOut(age / 1.25) * px * 1.6;
    ctx.save(); ctx.globalAlpha = clamp01(a);
    if (age < 0.4 && !CALM) { const g = 1 - age / 0.4; ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.translate(x, yy); ctx.rotate(0.3); star4(ctx, 0, 0, px * 1.9 * sc, px * 0.2, 'rgba(255,200,70,' + (0.7 * g).toFixed(3) + ')'); ctx.restore(); glow(ctx, x, yy, px * 2.4, GOLD, 0.35 * g); }
    ctx.translate(x, yy); ctx.scale(sc, sc);
    label(ctx, 'x2', 0, 0, px * 1.5, HY.core, 'center', 700);
    label(ctx, 'WEAK SPOT', 0, px * 1.15, px * 0.62, '#ffe9b0', 'center', 700);
    ctx.restore();
  }
  function popNum(ctx, txt, x, y, age, px, col) {
    if (age < 0 || age > 1.1) return;
    const a = age > 0.75 ? 1 - (age - 0.75) / 0.35 : 1;
    ctx.save(); ctx.globalAlpha = clamp01(a);
    label(ctx, txt, x, y - easeOut(age / 1.1) * px * 1.8, px, col || '#fff0d6', 'center', 700);
    ctx.restore();
  }
  // ---- warning markers (~1.5 s before impact). k01 = 0 at show .. 1 at impact.
  function markerCircle(ctx, x, gy, rx, k01, t, red) {
    if (k01 < 0 || k01 > 1) return;
    const ry = rx * 0.3, pulse = red ? 0.75 : 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(t * TAU * 2));
    const inA = clamp01(k01 / 0.12);
    ctx.save();
    ctx.globalAlpha = inA;
    ctx.fillStyle = 'rgba(255,40,60,0.16)';
    ctx.beginPath(); ctx.ellipse(x, gy, rx, ry, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = 'rgba(255,60,70,' + (0.28 + 0.12 * k01).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(x, gy, rx * k01, ry * k01, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(255,75,85,' + (0.95 * pulse).toFixed(3) + ')'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.ellipse(x, gy, rx, ry, 0, 0, TAU); ctx.stroke();
    ctx.lineWidth = 1.4; ctx.strokeStyle = 'rgba(255,120,120,' + (0.7 * pulse).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(x, gy, rx * 1.12, ry * 1.12, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = 'rgba(255,75,85,0.95)';
    for (const sx of [-1, 1]) { ctx.fillRect(x + sx * rx * 0.62 - (sx > 0 ? 0 : rx * 0.22), gy - 1, rx * 0.22, 2); }
    ctx.fillRect(x - 1, gy - ry * 0.75, 2, ry * 0.4); ctx.fillRect(x - 1, gy + ry * 0.35, 2, ry * 0.4);
    // a red drop line from the sky marks the column
    const g = ctx.createLinearGradient(0, gy - rx * 2.4, 0, gy);
    g.addColorStop(0, 'rgba(255,75,85,0)'); g.addColorStop(1, 'rgba(255,75,85,' + (0.35 * pulse).toFixed(3) + ')');
    ctx.fillStyle = g; ctx.fillRect(x - 1.5, gy - rx * 2.4, 3, rx * 2.4);
    ctx.restore();
    warnIcon(ctx, x, gy - ry - 16, 9, inA * pulse);
  }
  function warnIcon(ctx, x, y, s, a) {         // drawn exclamation in a red triangle (paths, not a glyph)
    if (a <= 0.02) return;
    ctx.save(); ctx.globalAlpha = clamp01(a);
    poly(ctx, '#3a0910', [x, y - s * 1.12, x + s * 1.1, y + s * 0.8, x - s * 1.1, y + s * 0.8]);
    poly(ctx, HY.red, [x, y - s * 0.86, x + s * 0.86, y + s * 0.64, x - s * 0.86, y + s * 0.64]);
    ctx.fillStyle = '#2a0508'; ctx.fillRect(x - s * 0.11, y - s * 0.38, s * 0.22, s * 0.6); ctx.fillRect(x - s * 0.11, y + s * 0.3, s * 0.22, s * 0.2);
    ctx.restore();
  }
  let STG = null;                                   // the stage being drawn (for gap-aware markers)
  function markerStrip(ctx, x0, x1, gyFn, k01, t, red, h, inRun) {
    if (k01 < 0 || k01 > 1) return;
    if (!inRun && STG && STG.hasGaps && STG.raw) {
      const runs = []; let a = null;
      for (let x = x0; x <= x1 + 0.01; x += 2) {
        const ok = isFinite(STG.raw(Math.min(x, x1)));
        if (ok && a == null) a = x;
        if ((!ok || x + 2 > x1 + 0.01) && a != null) { const b = ok ? Math.min(x, x1) : x - 2; if (b - a > 6) runs.push([a, b]); a = null; }
      }
      if (runs.length && !(runs.length === 1 && runs[0][0] <= x0 + 2 && runs[0][1] >= x1 - 2)) {
        for (const r of runs) markerStrip(ctx, r[0], r[1], gyFn, k01, t, red, h, true);
        return;
      }
    }
    const pulse = red ? 0.75 : 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(t * TAU * 2)), inA = clamp01(k01 / 0.12);
    const N = 16, top = [], bot = [];
    for (let i = 0; i <= N; i++) { const x = lerp(x0, x1, i / N), g = gyFn(x); top.push(x, g - h * 0.5); bot.push(x, g + h * 0.5); }
    ctx.save(); ctx.globalAlpha = inA;
    const band = () => { ctx.beginPath(); ctx.moveTo(top[0], top[1]); for (let i = 2; i < top.length; i += 2) ctx.lineTo(top[i], top[i + 1]); for (let i = bot.length - 2; i >= 0; i -= 2) ctx.lineTo(bot[i], bot[i + 1]); ctx.closePath(); };
    band(); ctx.fillStyle = 'rgba(255,40,60,0.2)'; ctx.fill();
    ctx.save(); band(); ctx.clip();
    const sh = red ? 0 : (t * 18) % (h * 1.6);
    ctx.fillStyle = 'rgba(255,75,85,' + (0.42 * pulse).toFixed(3) + ')';
    for (let x = x0 - h * 2 + sh; x < x1 + h; x += h * 1.6) { const g = gyFn(clamp(x, x0, x1)); poly(ctx, ctx.fillStyle, [x, g + h, x + h * 0.7, g + h, x + h * 1.7, g - h, x + h, g - h]); }
    // countdown fill closes in from both ends
    const cw = (x1 - x0) * 0.5 * k01;
    ctx.fillStyle = 'rgba(255,60,70,0.3)'; ctx.fillRect(x0, 0, cw, 1e4); ctx.fillRect(x1 - cw, 0, cw, 1e4);
    ctx.restore();
    ctx.strokeStyle = 'rgba(255,75,85,' + (0.95 * pulse).toFixed(3) + ')'; ctx.lineWidth = 2;
    band(); ctx.stroke();
    for (const ex of [x0, x1]) { const g = gyFn(ex); ctx.fillStyle = 'rgba(255,75,85,' + (0.9 * pulse).toFixed(3) + ')'; ctx.fillRect(ex - 1.5, g - h * 2.4, 3, h * 2.4); }
    ctx.restore();
    warnIcon(ctx, (x0 + x1) / 2, gyFn((x0 + x1) / 2) - h * 2.2, 9, inA * pulse);
  }
  function markerLine(ctx, ax, ay, bx, by, k01, t, red) {
    if (k01 < 0 || k01 > 1) return;
    const pulse = red ? 0.8 : 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(t * TAU * 2)), inA = clamp01(k01 / 0.15);
    ctx.save(); ctx.globalAlpha = inA;
    ctx.strokeStyle = 'rgba(255,75,85,' + (0.22 + 0.25 * k01).toFixed(3) + ')'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.setLineDash([7, 6]); ctx.lineDashOffset = red ? 0 : -t * 30;
    ctx.strokeStyle = 'rgba(255,90,100,' + (0.95 * pulse).toFixed(3) + ')'; ctx.lineWidth = 1.8;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.setLineDash([]);
    poly(ctx, 'rgba(255,75,85,' + (0.95 * pulse).toFixed(3) + ')', [bx, by - 6, bx + 5, by, bx, by + 3, bx - 5, by]);
    ctx.restore();
  }
  // ---- Neon Dart: a slim magenta dart with a cyan after-image
  function dartSprite(ctx, x, y, ang, R, t) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.globalCompositeOperation = 'screen';
    lance(ctx, -0.4 * R, 0, -1, 0, 3.6 * R, 0.5 * R, [[0, 'rgba(255,62,200,0.85)'], [0.5, 'rgba(255,62,200,0.3)'], [1, 'rgba(255,62,200,0)']]);
    ctx.globalAlpha = 0.6; poly(ctx, 'rgba(62,240,255,0.8)', [-1.4 * R, -0.24 * R - 0.12 * R, 0.6 * R, -0.12 * R, -1.4 * R, 0.24 * R - 0.12 * R]);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    poly(ctx, HY.pink, [-1.2 * R, -0.32 * R, 1.4 * R, 0, -1.2 * R, 0.32 * R, -0.8 * R, 0]);
    poly(ctx, HY.pinkHot, [-0.5 * R, -0.12 * R, 1.15 * R, 0, -0.5 * R, 0.12 * R]);
    ctx.restore();
    glow(ctx, x, y, 2.6 * R, PINK, 0.4);
  }
  // lead = the first dart of a triple: only it gets the bright burst, so a
  // salvo reads as ONE flash with a stitch of sparks after it.
  function dartHit(ctx, x, y, age, seed, r, lead, W) {
    if (age < 0 || age > 0.9) return;
    if (CALM || !lead) glow(ctx, x, y, r * 1.6, PINK, 0.2 * env(age, 0, 0.8, 0.2, 0.5));
    else if (age < 0.22) {
      const g = 1 - age / 0.22;
      ctx.save(); ctx.translate(x, y); ctx.rotate(seed);
      star4(ctx, 0, 0, r * (0.9 + 1.4 * (1 - g)), r * 0.2, 'rgba(255,62,200,' + (0.85 * g).toFixed(3) + ')');
      ctx.rotate(Math.PI / 4); star4(ctx, 0, 0, r * (0.5 + 0.9 * (1 - g)), r * 0.14, 'rgba(255,179,236,' + (0.8 * g).toFixed(3) + ')');
      ctx.restore();
      glow(ctx, x, y, r * 2.2, PINK, 0.55 * g);
    }
    diamond(ctx, x, y - r * 0.2, age, 0.42, r * 1.9, HY.pink, 2.2);
    burst(ctx, x, y, age, seed, aq(W, 9), { a0: -2.9, a1: -0.25, sp: r * 7, life: 0.55, g: r * 22, cols: [HY.pinkHot, HY.cyanHot, HY.pink], shape: 'spark', size: 2 });
    burst(ctx, x, y, age, seed + 30, aq(W, 4), { a0: -2.4, a1: -0.7, sp: r * 4, life: 0.6, g: r * 18, cols: ['#2a2f3f', '#454c60'], shape: 'rect', size: r * 0.35 });
    const sc = clamp01(age / 0.9);
    ctx.fillStyle = 'rgba(255,62,200,' + (0.35 * (1 - sc)).toFixed(3) + ')'; ctx.fillRect(x - r * 0.9, y - 1.5, r * 1.8, 3);
  }
  // ---- Glitch Missile: chunky slow missile, RGB split + glitch slices, blocky exhaust
  function missileHit(ctx, x, y, age, seed, r, W) {
    if (age < 0 || age > 1.8) return;
    // datamosh: quantized pixel blocks bursting out
    const q = Math.max(3, r * 0.42);
    for (let i = 0, nB = aq(W, 26); i < nB; i++) {
      const h1 = hash(seed + i * 1.37), h2 = hash(seed + i * 2.91), life = 0.35 + 0.55 * hash(seed + i * 4.1);
      if (age > life) continue;
      const a = -Math.PI * (0.08 + 0.84 * h1), sp = r * (2.5 + 5 * h2), f = age / life;
      const px = Math.round((x + Math.cos(a) * sp * age) / q) * q, py = Math.round((y + Math.sin(a) * sp * age + r * 6 * age * age) / q) * q;
      ctx.globalAlpha = 1 - f;
      ctx.fillStyle = i % 3 === 0 ? HY.pink : i % 3 === 1 ? HY.cyan : HY.violet;
      const s = q * (1 + Math.floor(h2 * 2));
      ctx.fillRect(px - s / 2, py - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
    if (CALM) glow(ctx, x, y - r * 0.4, r * 2.4, 'rgba(255,120,220,', 0.22 * env(age, 0, 1, 0.25, 0.6));
    else if (age < 0.25) {
      const g = 1 - age / 0.25;
      glow(ctx, x, y - r * 0.4, r * 3.4, 'rgba(255,120,220,', 0.7 * g);
      poly(ctx, 'rgba(255,214,246,' + (0.8 * g).toFixed(3) + ')', [x - r * 1.4 * (1.4 - g), y, x - r * 0.3, y - r * 0.5, x, y - r * 2.2 * (1.3 - g * 0.5), x + r * 0.3, y - r * 0.5, x + r * 1.4 * (1.4 - g), y, x, y + r * 0.3]);
    }
    ring(ctx, x, y, age, 0.55, r * 0.4, r * 3, HY.pink, 2.6, 0.32);
    ring(ctx, x, y, age - 0.06, 0.45, r * 0.3, r * 2.2, HY.cyan, 2, 0.32);
    burst(ctx, x, y, age, seed + 7, aq(W, 14), { a0: -2.9, a1: -0.25, sp: r * 8, life: 0.7, g: r * 20, cols: ['#2a2f3f', '#454c60', '#1c2130'], shape: 'rect', size: r * 0.45 });
    for (let i = 0, nP = aq(W, 4); i < nP; i++) { const ph = clamp01((age - 0.1) / 1.6); if (ph > 0 && ph < 1) puff(ctx, x + (i - 1.5) * r * 0.6, y - ph * r * 3.4, r * (0.6 + ph * 1.2), seed + i, (1 - ph) * 0.75, true); }
  }
  // ---- EMP lock on a tank: crackle + a drawn padlock + a draining bar
  function empLock(ctx, x, gy, r, rem, t, red) {
    const top = gy - r * 2.1;
    for (let q = 0; q < 3; q++) {
      const bt = red ? q : t * 6 + q * 11;
      const a = -1.3 + q * 1.2;
      bolt(ctx, x + Math.cos(a) * r * 1.2, gy - r * 0.9 + Math.sin(a) * r * 0.5, x - Math.cos(a) * r * 1.0, gy - r * 0.5, bt, 5, r * 0.25, 1.4, 0.85, 'rgba(62,240,255,1)', HY.cyanHot);
    }
    glow(ctx, x, gy - r * 0.8, r * 2.2, CYAN, 0.25);
    const s = Math.max(7, r * 0.5);
    ctx.save();
    ctx.strokeStyle = HY.cyanHot; ctx.lineWidth = Math.max(1.6, s * 0.26);
    ctx.beginPath(); ctx.arc(x, top - s * 0.4, s * 0.48, Math.PI, 0); ctx.stroke();
    ctx.fillStyle = '#0d2733'; ctx.fillRect(x - s * 0.82, top - s * 0.46, s * 1.64, s * 1.2);
    ctx.fillStyle = HY.cyan; ctx.fillRect(x - s * 0.7, top - s * 0.34, s * 1.4, s * 0.96);
    ctx.fillStyle = '#0d2733'; ctx.fillRect(x - s * 0.12, top - s * 0.1, s * 0.24, s * 0.44);
    const bw = r * 2.2;
    ctx.fillStyle = 'rgba(8,10,20,0.8)'; ctx.fillRect(x - bw / 2, top + s * 1.0, bw, 4);
    ctx.fillStyle = HY.cyan; ctx.fillRect(x - bw / 2 + 1, top + s * 1.0 + 1, (bw - 2) * clamp01(rem), 2);
    ctx.restore();
    label(ctx, 'EMP', x + s * 1.2, top + s * 0.1, Math.max(12, s * 1.15), HY.cyanHot, 'left', 700);
  }
  // ---- a spark snake popping: cyan shock diamond, a flare, chrome chunks, sparks, a puff
  function snakePop(ctx, x, y, age, seed, ms, u) {
    if (age < 0 || age > 1.6) return;
    if (CALM) glow(ctx, x, y, u * 0.7, CYAN, 0.22 * env(age, 0, 0.9, 0.2, 0.6));
    else if (age < 0.2) {
      const g = 1 - age / 0.2;
      glow(ctx, x, y, u * 0.9, CYAN, 0.7 * g);
      ctx.save(); ctx.translate(x, y); ctx.rotate(0.4);
      star4(ctx, 0, 0, u * (0.35 + 0.5 * (1 - g)), u * 0.05, 'rgba(200,251,255,' + (0.85 * g).toFixed(3) + ')');
      ctx.restore();
    }
    diamond(ctx, x, y, age, 0.45, u * 0.95, HY.cyan, 2.6);
    ring(ctx, x, y + u * 0.3, age, 0.55, u * 0.1, u * 1.1, HY.cyan, 2, 0.28);
    burst(ctx, x, y, age, seed, 14, { a0: -2.95, a1: -0.2, sp: 150 * ms, life: 1.0, g: 520 * ms, cols: ['#5d6884', '#a7e9f6', '#3a3359', '#8e9ab4'], shape: 'rect', size: 3.2 * ms });
    burst(ctx, x, y, age, seed + 40, 18, { a0: 0, a1: TAU, sp: 230 * ms, life: 0.6, g: 300 * ms, cols: [HY.cyanHot, HY.cyan, HY.pinkHot], shape: 'spark', size: 2 });
    for (let q = 0; q < 3; q++) { const ph = clamp01((age - 0.08) / 1.4); if (ph > 0 && ph < 1) puff(ctx, x + (q - 1) * u * 0.2, y - ph * u * 0.9, u * (0.12 + ph * 0.3), seed + q, (1 - ph) * 0.8, false); }
  }
  // ---- supply crate: the game's care package (drawCrates), ammo stencil + yellow tag
  function crate(ctx, x, gy, r, dropT, alpha, t, red, y0, o) {
    if (alpha <= 0.01) return;
    const u = r * (261 / 276);
    const ease2 = 1 - Math.pow(1 - clamp01(dropT), 1.6);
    const sy = dropT >= 1 ? gy : lerp(y0 == null ? gy - u * 9 : y0, gy, ease2);
    const sway = dropT < 1 && !red ? Math.sin(t * 3) * 0.06 : 0;
    ctx.save(); ctx.globalAlpha = clamp01(alpha) * (dropT < 1 ? clamp01(dropT / 0.15) : 1);   // fades in, never pops
    ctx.translate(x, sy); ctx.rotate(sway); ctx.translate(-x, -sy);
    if (dropT < 1) {
      const cw = u * 3.1, ch = u * 2, cy2 = sy - u * 2.1 - ch;
      ctx.fillStyle = '#e8e2d2';
      ctx.beginPath(); ctx.moveTo(x - cw, cy2 + ch); ctx.quadraticCurveTo(x, cy2 - ch * 0.55, x + cw, cy2 + ch); ctx.lineTo(x + cw * 0.62, cy2 + ch * 0.72); ctx.quadraticCurveTo(x, cy2 + ch * 0.1, x - cw * 0.62, cy2 + ch * 0.72); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(230,225,210,0.9)'; ctx.lineWidth = Math.max(1, u * 0.1);
      ctx.beginPath(); ctx.moveTo(x - cw, cy2 + ch); ctx.lineTo(x - u * 0.8, sy - u); ctx.moveTo(x + cw, cy2 + ch); ctx.lineTo(x + u * 0.8, sy - u); ctx.moveTo(x, cy2 + ch * 0.8); ctx.lineTo(x, sy - u); ctx.stroke();
    }
    const bw = u * 2.3, bh = u * 2.1, bx0 = x - bw / 2, by0 = sy - bh;
    ctx.fillStyle = '#c9a468'; ctx.fillRect(bx0, by0, bw, bh);
    ctx.fillStyle = '#b28c50'; ctx.fillRect(bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e'; for (let q = 1; q <= 2; q++) ctx.fillRect(bx0, by0 + (bh / 3) * q, bw, Math.max(1, u * 0.07));
    ctx.fillStyle = '#4c3b22'; ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, u * 0.2), bh); ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, u * 0.2), bh);
    ctx.fillStyle = '#7a828c'; for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) ctx.fillRect(bx0 + a * (bw - u * 0.34), by0 + b * (bh - u * 0.34), u * 0.34, u * 0.34);
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    const gx = x - bw * 0.06, gy2 = by0 + bh * 0.44, gr = u * 0.5;
    for (let q = -1; q <= 1; q++) { const cx2 = gx + q * gr * 0.6; ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr); ctx.beginPath(); ctx.moveTo(cx2 - gr * 0.15, gy2 - gr * 0.25); ctx.lineTo(cx2, gy2 - gr * 0.72); ctx.lineTo(cx2 + gr * 0.15, gy2 - gr * 0.25); ctx.closePath(); ctx.fill(); }
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(bx0, by0 + bh - Math.max(2, u * 0.34), bw, Math.max(2, u * 0.34));
    if (dropT >= 1 && !(o && o.noMark)) { ctx.fillStyle = 'rgba(255,210,63,0.6)'; ctx.beginPath(); ctx.moveTo(x, gy - u * 3.4); ctx.lineTo(x + u * 0.55, gy - u * 2.5); ctx.lineTo(x - u * 0.55, gy - u * 2.5); ctx.closePath(); ctx.fill(); }
    ctx.restore();
  }
  // ---- LOOT DROP: a downed minion coughs its crate out of the burst. It pops
  // out small, hops in an arc, thumps down in a dust ring, then stands in a soft
  // gold loot beam (slow, smooth pulse) with motes rising until a tank drives in.
  // (x0, y0) = burst point, (x, gy) = landing spot, age s since the burst.
  function lootCrate(ctx, x, gy, r, age, alpha, t, red, x0, y0, hopPx) {
    if (age < 0 || alpha <= 0.01) return;
    const uc = r * (261 / 276), HOP = red ? 0.8 : 0.6, hp2 = red ? 0 : hopPx == null ? uc * 1.8 : hopPx;   // reduced: it just settles, no hop
    const f = clamp01(age / HOP), e = easeOut(f);
    const px = lerp(x0, x, e), py = lerp(y0, gy, f * f) - Math.sin(f * Math.PI) * hp2;
    const sc2 = 0.45 + 0.55 * easeOut(clamp01(age / 0.3));
    const la = age - HOP;
    if (la > 0) {                                       // loot beam + motes (behind the box)
      const pul = red ? 0.85 : 0.8 + 0.2 * Math.sin(t * TAU * 0.7);
      const fin = clamp01(la / 0.5) * clamp01(alpha) * pul, bw = uc * 1.7, top = gy - uc * 7;
      const g = ctx.createLinearGradient(0, gy - uc * 2.1, 0, top);
      g.addColorStop(0, 'rgba(255,210,63,' + (0.3 * fin).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,210,63,0)');
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - bw * 0.5, gy - uc * 2.1); ctx.lineTo(x + bw * 0.5, gy - uc * 2.1); ctx.lineTo(x + bw * 0.32, top); ctx.lineTo(x - bw * 0.32, top); ctx.closePath(); ctx.fill();
      for (let q = 0; q < 6; q++) {
        const ph = ((t * (red ? 0.18 : 0.45) + q / 6) % 1);
        ctx.globalAlpha = fin * (1 - ph) * 0.9; ctx.fillStyle = q % 2 ? HY.gold : '#ffe9a6';
        const mx = x + (hash(q * 3.1) - 0.5) * bw * 0.7, my = gy - uc * 2.2 - ph * uc * 4.4, ms2 = Math.max(1.5, uc * 0.16);
        ctx.fillRect(mx - ms2 / 2, my - ms2 / 2, ms2, ms2);
      }
      ctx.restore();
      if (la < 0.55) {                                  // the thump: dust ring + puffs
        ring(ctx, x, gy, la, 0.5, uc * 0.4, uc * 2.4, 'rgba(255,214,140,0.9)', 2, 0.3);
        for (let q = 0; q < 3; q++) puff(ctx, x + (q - 1) * uc * 1.2, gy - uc * 0.3 - la * uc * 0.8, uc * (0.4 + la * 1.2), q * 5.1, (1 - la / 0.55) * 0.7, false);
      }
    }
    ctx.save(); ctx.translate(px, py); ctx.scale(sc2, sc2); ctx.rotate(la > 0 || red ? 0 : Math.sin(f * Math.PI) * 0.22 * Math.sign(x - x0 || 1)); ctx.translate(-px, -py);
    crate(ctx, px, py, r, 1, alpha, t, red, null, { noMark: true });   // the loot beam replaces the far-off marker
    ctx.restore();
  }
  // ---- neutral stage (only when no backdrop is given): posterized dark bands + a plain floor
  // A close-up camera on one DRY rooftop (Skyline Nine has no rain): drawn over the arena when
  // the arena's own roofs have gaps too narrow for close-up-scale actors (the minion view).
  // Membrane seams, gravel patches and a parapet lip; the neon edge is the roof's own trim.
  function roofDeck(ctx, w, h, y0, tl, red) {
    ctx.save();
    ctx.fillStyle = '#15132b'; ctx.fillRect(0, y0, w, h - y0);
    ctx.fillStyle = '#211e40'; ctx.fillRect(0, y0, w, Math.max(3, h * 0.012));
    ctx.fillStyle = 'rgba(255,62,200,0.75)'; ctx.fillRect(0, y0 + Math.max(3, h * 0.012), w, 2);
    ctx.fillStyle = '#100e22';
    for (let i = 0; i < 7; i++) ctx.fillRect(w * (0.03 + i * 0.15), y0 + h * 0.05, w * 0.07, h * 0.02);
    ctx.fillStyle = '#1b1838';
    for (let i = 0; i < 9; i++) ctx.fillRect(w * (0.06 + i * 0.11), y0 + h * 0.035, 1, h * 0.06);
    ctx.fillStyle = 'rgba(70,66,110,0.35)';
    for (let i = 0; i < 6; i++) { const x = w * (0.1 + i * 0.16 + 0.03 * hash(i * 3.3)); ctx.fillRect(x, y0 + h * (0.09 + 0.02 * hash(i)), w * 0.03, 2); }
    void tl; void red;
    ctx.restore();
  }
  function neutralStage(ctx, w, h, gy) {
    const bands = ['#090d1b', '#0b1122', '#0e1529', '#111a31', '#141e39'];
    const gm = gy(w / 2);
    for (let i = 0; i < bands.length; i++) { ctx.fillStyle = bands[i]; ctx.fillRect(0, Math.floor(i * gm / bands.length), w, Math.ceil(gm / bands.length) + 1); }
    const strata = [[0, '#2a3452'], [3, '#1a2135'], [22, '#131929']];
    for (let li = 0; li < strata.length; li++) {
      ctx.fillStyle = strata[li][1];
      ctx.beginPath(); ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 6) ctx.lineTo(x, gy(x) + strata[li][0]);
      ctx.lineTo(w, gy(w) + strata[li][0]); ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    }
  }
  // ---- HUD tag (o.hud === false hides it)
  // Every word is at least 12 CSS px (the owner's phone legibility rule), and the
  // panel is sized from the measured text so nothing ever spills out of it.
  function hudTag(ctx, w, h, hd) {
    const title = hd.title, sub = hd.sub, hpFrac = hd.hp, mega = !!hd.mega;
    const px = Math.max(13, Math.min(17, h * 0.036)), x = Math.max(8, w * 0.016);
    const fB = Math.max(12, px * 0.78), fW = Math.max(12, px * 0.8), fS = Math.max(12, px * 0.82);
    const fnt = (wt, f) => wt + ' ' + f.toFixed(1) + 'px ' + FONT;
    // Small frame (a phone held upright, h < 250): ONE line (badge, pips, short
    // title) and a thin health line; battle views park it in the floor band so
    // the sky and the flying heads stay clear.
    const compact = h < 250;
    const line1 = compact ? (hd.short || title) : 'BRUTAL';
    ctx.save();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const btxt = mega ? 'MEGA' : 'LVL 3';
    ctx.font = fnt(700, fB); const bwid = ctx.measureText(btxt).width + fB * 0.8;
    ctx.font = fnt(700, compact ? px : fW); const l1W = ctx.measureText(line1).width;
    ctx.font = fnt(700, px); const titleW = compact ? 0 : ctx.measureText(title).width;
    ctx.font = fnt(600, fS); const subW = compact ? 0 : ctx.measureText(sub).width;
    const pip = px * 0.78, row1 = bwid + px * 0.45 + pip * 5 + px * 0.2 + l1W;
    const bw = Math.min(w - x * 2, Math.max(row1, titleW, subW, 110) + 22);
    const barH = compact ? 3 : Math.max(4, px * 0.34);
    let hh;
    if (compact) hh = fB * 1.24 + 7 + (hpFrac == null ? 0 : barH + 4);
    else hh = px * 0.8 + px * 1.25 + fS * 1.15 + (hpFrac == null ? fS * 0.75 : fS * 0.85 + barH + px * 0.55);
    const y = compact && hd.bottom ? h - hh - 3 : Math.max(8, h * 0.03);
    const by = compact ? y + 3.5 + fB * 0.62 : y + px * 0.8, ty = by + px * 1.25, sy = ty + fS * 1.15;
    const y2 = compact ? by + fB * 0.62 + 3 : sy + fS * 0.85;
    ctx.fillStyle = 'rgba(9,12,24,0.74)'; ctx.fillRect(x, y, bw, hh);
    ctx.fillStyle = 'rgba(255,62,200,0.85)'; ctx.fillRect(x, y, 3, hh);
    // badge + five hand-drawn pips + the word
    const bx = x + 10;
    ctx.fillStyle = mega ? HY.violet : '#ff8f3a'; ctx.fillRect(bx, by - fB * 0.62, bwid, fB * 1.24);
    ctx.font = fnt(700, fB); ctx.fillStyle = '#140a04'; ctx.fillText(btxt, bx + fB * 0.4, by + 0.5);
    let pxx = bx + bwid + px * 0.45;
    for (let q = 0; q < 5; q++) { poly(ctx, q < 3 ? '#ff8f3a' : 'rgba(255,143,58,0.25)', [pxx + pip * 0.41, by - px * 0.36, pxx + pip * 0.82, by, pxx + pip * 0.41, by + px * 0.36, pxx, by]); pxx += pip; }
    if (compact) { ctx.font = fnt(700, px); ctx.fillStyle = '#f2f5ff'; ctx.fillText(line1, pxx + px * 0.2, by + 0.5); }
    else {
      ctx.font = fnt(700, fW); ctx.fillStyle = '#ffb27a'; ctx.fillText('BRUTAL', pxx + px * 0.2, by + 0.5);
      ctx.font = fnt(700, px); ctx.fillStyle = '#f2f5ff'; ctx.fillText(title, bx, ty);
      ctx.font = fnt(600, fS); ctx.fillStyle = '#c3cbe6'; ctx.fillText(sub, bx, sy);
    }
    if (hpFrac != null) {
      const w2 = bw - 22;
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(bx, y2, w2, barH);
      ctx.fillStyle = HY.pink; ctx.fillRect(bx, y2, w2 * clamp01(hpFrac), barH);
      ctx.fillStyle = '#f2f5ff'; for (const f of [1 / 3, 2 / 3]) ctx.fillRect(bx + w2 * f - 1, y2 - 2, 2, barH + 4);
    }
    ctx.restore();
  }

  // ---- stage + tanks + shots (shared by the battle scenes)
  function makeStage(w, h, o, gFrac) {
    const gf = o && typeof o.ground === 'function' ? o.ground : null;
    const half = 1.35 * (TANK_U(w, h) / 1.59) + 1;                   // a battle tank's half-width (2.7 r wide) + 1 px
    const K = window.WB_KIT;
    if (gf && K) {
      const G = K.ground(o, w, h, gFrac);
      return { w, h, gy: G.gy, raw: G.raw, solid: G.solid, snap: G.snap, hasGaps: G.hasGaps, half };
    }
    const gy = (x) => {
      if (!gf) return h * gFrac;
      let v = +gf(clamp01(x / w));
      if (!isFinite(v)) return h * gFrac;
      if (v > 1.05 && v <= 1.5) return h * gFrac;                     // a gap: no kit loaded, keep the default floor
      return v <= 1.05 ? v * h : v;
    };
    return { w, h, gy, hasGaps: false, half };
  }
  // A tank: drives are [t0, t1, xFrom01, xTo01]; hits are [t, dmg]; locks are [t0, t1].
  // Over gaps (Skyline Nine) a tank snaps onto the nearest solid roof and never drives
  // across a gap: a drive stops at the edge of the roof it starts on.
  function mkTank(st, x01, face, skin, accent, hp0, drives) {
    if (st.hasGaps && st.snap) {
      const w = st.w, half = st.half, stp = Math.max(1, w / 400);
      const sx = (x) => st.snap(x * w, half) / w;
      const reach = (from, to) => {
        const b = to * w, dir = Math.sign(b - from * w);
        let x = from * w;
        while (dir && Math.abs(b - x) > stp && st.solid(x + dir * stp - half, x + dir * stp + half)) x += dir * stp;
        return x / w;
      };
      const orig = x01;
      x01 = sx(x01);
      if (drives) { let cur = x01; drives = drives.map((d) => { const from = cur, to = reach(from, sx(d[3])); cur = to; return [d[0], d[1], from, to]; }); }
      return { st, x01, x01orig: orig, face, skin, accent, hp0, drives: drives || [], hits: [], shots: [], locks: [] };
    }
    return { st, x01, x01orig: x01, face, skin, accent, hp0, drives: drives || [], hits: [], shots: [], locks: [] };
  }
  // Over gaps: tanks sharing one roof are spread so they never overlap (a tank is 2.7 r wide),
  // kept inside that roof; their drives move with them, and each dart salvo follows the tank
  // it was aimed at and is trimmed to that roof. Runs once per cached layout.
  function settleTanks(sc) {
    const st = sc.st;
    if (!st.hasGaps || !st.raw || sc.settled) return;
    sc.settled = true;
    const w = st.w, stp = Math.max(1, w / 400), half = st.half, D = (2.7 * sc.r + 4) / w;
    const seg = (x01) => {
      let a = x01 * w, b = a;
      while (a - stp >= 0 && isFinite(st.raw(a - stp))) a -= stp;
      while (b + stp <= w && isFinite(st.raw(b + stp))) b += stp;
      return [a / w, b / w];
    };
    const groups = new Map();
    for (const tk of sc.tanks) { const s = seg(tk.x01), k = s[0].toFixed(4); tk.seg = s; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(tk); }
    for (const g of groups.values()) {
      g.sort((a, b) => a.x01 - b.x01);
      const lo = g[0].seg[0] + half / w, hi = g[0].seg[1] - half / w;
      const xs = g.map((tk) => clamp(tk.x01, lo, hi));
      for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1] + D);
      if (xs.length) xs[xs.length - 1] = Math.min(xs[xs.length - 1], hi);
      for (let i = xs.length - 2; i >= 0; i--) xs[i] = Math.min(xs[i], xs[i + 1] - D);
      g.forEach((tk, i) => {
        const nx = Math.max(lo, xs[i]), d = nx - tk.x01;
        tk.x01 = nx;
        tk.drives = tk.drives.map((dv) => [dv[0], dv[1], clamp(dv[2] + d, lo, hi), clamp(dv[3] + d, lo, hi)]);
      });
    }
    for (const sv of sc.salvos) {
      const c = (sv.x0 + sv.x1) / (2 * w);
      let best = null;
      for (const tk of sc.tanks) if (!best || Math.abs(tk.x01orig - c) < Math.abs(best.x01orig - c)) best = tk;
      if (!best) continue;
      const d = (best.x01 - best.x01orig) * w;
      sv.x0 = clamp(sv.x0 + d, best.seg[0] * w + 2, best.seg[1] * w - 2); sv.x1 = clamp(sv.x1 + d, best.seg[0] * w + 2, best.seg[1] * w - 2);
    }
  }
  // the follower's shift: a missile aimed at a tank's spot lands on that tank's settled spot
  const shiftOf = (tk) => (tk && tk.x01orig != null ? tk.x01 - tk.x01orig : 0);
  function tankX(tk, tl) {
    let x = tk.x01;
    for (const d of tk.drives) { if (tl >= d[1]) x = d[3]; else if (tl > d[0]) { x = lerp(d[2], d[3], ease((tl - d[0]) / (d[1] - d[0]))); break; } else break; }
    return x * tk.st.w;
  }
  function tankMoving(tk, tl) { for (const d of tk.drives) if (tl > d[0] && tl < d[1]) return Math.sign(d[3] - d[2]); return 0; }
  function tankHp(tk, tl) { let hp = tk.hp0; for (const hh of tk.hits) if (tl >= hh[0]) hp -= hh[1]; return clamp01(hp); }
  function tankAim(tk, tl, L) {
    if (!tk.shots.length) return tk.idleAim || 45;
    // aim of the next shot eases in over the 0.8 s before it; held after
    const sh = tk.shots.slice().sort((a, b) => a.t0 - b.t0);
    let prev = sh[sh.length - 1], next = null;
    for (const s of sh) { if (s.t0 > tl) { next = s; break; } prev = s; }
    if (!next) next = sh[0];
    let dt = next.t0 - tl; if (dt < 0) dt += L;
    if (dt < 0.8) return lerp(prev.aim, next.aim, ease(1 - dt / 0.8));
    return prev.aim;
  }
  function tankRecoil(tk, tl, L) { let r = 0; for (const s of tk.shots) { let a = tl - s.t0; if (a < 0) a += L; if (a < 0.3) r = Math.max(r, 1 - a * 3.4); } return clamp01(r); }
  function tankGeom(sc, tk, tl) {
    const x = tankX(tk, tl), gy = sc.st.gy(x);
    const tilt = window.WB_tankTilt ? window.WB_tankTilt(sc.st.gy, x, sc.r, 0) : 0;
    return { x, gy, tilt };
  }
  function drawTankAt(ctx, sc, tk, tl) {
    const g = tankGeom(sc, tk, tl);
    const opts = { face: tk.face, skin: tk.skin, accent: tk.accent, aim: tankAim(tk, tl, sc.L), tilt: g.tilt, hp: tankHp(tk, tl), recoil: tankRecoil(tk, tl, sc.L) };
    const mv = tankMoving(tk, tl);
    if (mv) {                                          // track dust while driving
      for (let q = 0; q < 4; q++) {
        const ph = ((tl * 2.6 + q / 4) % 1);
        puff(ctx, g.x - mv * sc.r * (1.1 + ph * 1.6), g.gy - sc.r * (0.15 + ph * 0.5), sc.r * (0.18 + ph * 0.35), q * 3.3, (1 - ph) * 0.55, false);
      }
    }
    if (window.WB_drawTank) window.WB_drawTank(ctx, g.x, g.gy, sc.r, opts);
    else { ctx.fillStyle = '#5d7050'; ctx.fillRect(g.x - sc.r * 1.3, g.gy - sc.r * 1.2, sc.r * 2.6, sc.r * 1.2); }
  }
  function tankMuzzle(sc, tk, tl, aim) {
    const g = tankGeom(sc, tk, tl);
    if (window.WB_tankMuzzle) return window.WB_tankMuzzle(g.x, g.gy, sc.r, { face: tk.face, aim, tilt: g.tilt });
    const a = aim * Math.PI / 180; return { x: g.x + tk.face * sc.r * 0.5 + Math.cos(a) * tk.face * sc.r * 1.7, y: g.gy - sc.r * 1.1 - Math.sin(a) * sc.r * 1.7, dx: Math.cos(a) * tk.face, dy: -Math.sin(a) };
  }
  // A player shot at time t0 with flight T to target(tImpact) -> {x,y}. Solves the
  // ballistic arc so the barrel's aim and the shell's launch direction agree.
  function addShot(sc, tk, t0, T, target, kind, dmg) {
    const gA = sc.h * 1.35;
    const tgt = target(t0 + T);
    let aim = 45, m = null, vx = 0, vy = 0;
    for (let it = 0; it < 4; it++) {
      m = tankMuzzle(sc, tk, t0, aim);
      vx = (tgt.x - m.x) / T; vy = (tgt.y - m.y - 0.5 * gA * T * T) / T;
      aim = Math.atan2(-vy, vx * tk.face) * 180 / Math.PI;
    }
    m = tankMuzzle(sc, tk, t0, aim);
    vx = (tgt.x - m.x) / T; vy = (tgt.y - m.y - 0.5 * gA * T * T) / T;
    const shot = { tk, t0, T, aim, m, vx, vy, g: gA, tgt, kind, dmg, seed: t0 * 17.3 + tk.x01 * 91 };
    tk.shots.push(shot); sc.shots.push(shot);
    return shot;
  }
  function shotPos(s, a) { return { x: s.m.x + s.vx * a, y: s.m.y + s.vy * a + 0.5 * s.g * a * a }; }
  function drawShots(ctx, sc, tl) {
    const R = Math.max(3, sc.r * 0.36);
    for (const s of sc.shots) {
      let a = tl - s.t0; if (a < 0) a += sc.L;
      if (a <= 0.7) muzzleFlash(ctx, s.m.x, s.m.y, s.m.dx, s.m.dy, sc.r * 0.62, a);
      if (a > 0 && a < s.T) {
        const p = shotPos(s, a), q = shotPos(s, Math.max(0, a - 0.09));
        ctx.strokeStyle = 'rgba(255,220,150,.5)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(p.x, p.y); ctx.stroke();
        const vx = s.vx, vy = s.vy + s.g * a;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(vy, vx)); shellSprite(ctx, R); ctx.restore();
      }
    }
  }
  function drawShotImpacts(ctx, sc, tl, px) {
    for (const s of sc.shots) {
      let a = tl - s.t0 - s.T; if (a < -0.0001) a += sc.L;
      if (a < 0 || a > 1.6) continue;
      if (s.kind === 'minion') continue;              // minion deaths draw their own burst
      shellHit(ctx, s.tgt.x, s.tgt.y, a, s.seed, sc.r * 0.7, s.kind === 'weak');
      if (s.kind === 'weak') popX2(ctx, s.tgt.x + sc.r * 0.2, s.tgt.y - sc.r * 1.1, a, px);
      else popNum(ctx, '-' + s.dmg, s.tgt.x - s.tk.face * sc.r * 0.9, s.tgt.y - sc.r * 0.8, a, px * 0.95, '#ffe9c4');
    }
  }
  function ageOf(tl, t0, L) { let a = tl - t0; if (a < 0) a += L; return a; }
  function shakeAt(sc, tl, red) {
    if (red || !sc.shakes) return [0, 0];
    let x = 0, y = 0;
    for (const s of sc.shakes) {
      const a = ageOf(tl, s[0], sc.L); if (a > 0.35) continue;
      const k = s[1] * (1 - a / 0.35);
      x += Math.sin(a * 83 + s[0]) * k; y += Math.cos(a * 71 + s[0] * 2) * k;
    }
    return [clamp(x, -3, 3), clamp(y, -3, 3)];
  }
  // ---- the ARENA's camera (arenas.js WB_ARENA_CAM): a frame-fraction centre and a zoom >= 1, clamped
  // so the play plane always covers the frame. The boss, the tanks and the shots are drawn under the
  // play-plane (k = 1) transform. A page that passes o.arenaCam = true forwards info.cam from
  // backdrop(ctx, w, h, t, info) to the arena's draw as o.cam, so every background plane parallaxes
  // by its own depth; otherwise the whole backdrop takes the play-plane transform (still aligned).
  function camClampH(cam) {
    const A = window.WB_ARENA_CAM;
    if (A && A.clamp) return A.clamp(cam);
    const z = Math.max(1, +cam.z || 1), m = 0.5 / z;
    return { x: clamp(cam.x == null ? 0.5 : +cam.x, m, 1 - m), y: clamp(cam.y == null ? 0.5 : +cam.y, m, 1 - m), z };
  }
  function camXfH(cam, w, h, k) {
    const A = window.WB_ARENA_CAM;
    if (A && A.xf) return A.xf(cam, w, h, k);
    const c = camClampH(cam), z = 1 + (c.z - 1) * k, cx = w * (0.5 + (c.x - 0.5) * k), cy = h * (0.5 + (c.y - 0.5) * k);
    return [z, w / 2 - cx * z, h / 2 - cy * z];
  }
  // draw the page's backdrop for a camera (or none); returns the play-plane transform [z, tx, ty] or null
  function backdropCam(ctx, w, h, t, o, cam, info, st) {
    const Tc = cam ? camXfH(camClampH(cam), w, h, 1) : null;
    ctx.save();
    if (typeof o.backdrop === 'function') {
      if (Tc && o.arenaCam) o.backdrop(ctx, w, h, t, Object.assign({ cam: camClampH(cam) }, info));
      else { if (Tc) ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]); o.backdrop(ctx, w, h, t, info); }
    } else { if (Tc) ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]); neutralStage(ctx, w, h, st.gy); }
    ctx.restore();
    return Tc;
  }

  // ================================================================ 3D ATTACK HELPERS
  const wrapA = (a) => a - TAU * Math.round(a / TAU);
  // world point of a screen x on the ground (Z = 0 plane through the roof under it)
  function groundW(sc, x) { const C = sc.cam, gy = sc.st.gy(x); return [(x - C.x) / C.k, (C.G - gy) / C.k, 0]; }
  // dart salvo: a head spits n darts at a strip; marker shows 1.5 s before the first impact
  function addSalvo(sc, headIdx, tImpact, x0, x1, n) {
    sc.salvos.push({ headIdx, tImpact, x0, x1, n: n || 3, flight: 0.42, gap: 0.12 });
  }
  function drawSalvos(ctx, sc, tl, layer, red) {
    const st = sc.st;
    for (const sv of sc.salvos) {
      const a0 = ageOf(tl, sv.tImpact - 1.5, sc.L);
      if (layer === 'ground') markerStrip(ctx, sv.x0, sv.x1, st.gy, a0 / 1.5, tl, red, Math.max(5, sc.r * 0.42));
      for (let q = 0; q < sv.n; q++) {
        const ti = sv.tImpact + q * sv.gap, tL = ti - sv.flight;
        const tx = lerp(sv.x0, sv.x1, (q + 0.5) / sv.n + (hash(q + sv.tImpact) - 0.5) * 0.12), ty = st.gy(tx);
        const a = ageOf(tl, tL, sc.L);
        if (layer === 'front' && a <= sv.flight) {
          // a 3D arc from the mouth to the roof: it bows toward the camera (grows) and drops in
          const R = sc.bossAt(tL), m = R.heads[sv.headIdx].mouth.w, g = groundW(sc, tx), C = sc.cam;
          const f = a / sv.flight, f2 = Math.min(1, f + 0.06);
          const pt = (u) => [lerp(m[0], g[0], u), lerp(m[1], g[1], u) + Math.sin(u * Math.PI) * 6, lerp(m[2], g[2], u) + Math.sin(u * Math.PI) * 14];
          const p = pjw(C, pt(f)), p2 = pjw(C, pt(f2));
          dartSprite(ctx, p.x, p.y, Math.atan2(p2.y - p.y, p2.x - p.x), Math.max(3, sc.r * 0.34 * p.s), tl);
        }
        if (layer === 'front' && a > sv.flight && a < sv.flight + 0.9) dartHit(ctx, tx, ty, a - sv.flight, q * 3 + sv.tImpact, sc.r * 0.62, q === 0, sc);
      }
    }
  }
  // head state for attacks: jaw opens + head lunges toward the strip in the last 0.6 s
  function salvoHeadOv(sc, tl, headIdx, base) {
    const ov = Object.assign({}, base || {});
    for (const sv of sc.salvos) {
      if (sv.headIdx !== headIdx) continue;
      const tL = sv.tImpact - sv.flight, a = ageOf(tl, tL - 0.7, sc.L), dur = 0.7 + sv.gap * sv.n + 0.35;
      if (a > dur) continue;
      const e = env(a, 0, dur, 0.4, 0.35);
      ov.jaw = Math.max(ov.jaw || 0, e); ov.charge = Math.max(ov.charge || 0, e * (a < 0.7 ? a / 0.7 : 1));
      ov.lunge = e; ov.aimX = (sv.x0 + sv.x1) / 2;
    }
    return ov;
  }
  // turn lunge + aimX into a real 3D head turn: the head yaws and pitches to point at the
  // target on the roof, and lunges a little along that line
  function applyAim(P, CF, ovs, sc) {
    const R0 = rigOf(Object.assign({}, P, { heads: ovs.map((o) => ({ dx: o.dx, dy: o.dy, off: o.off, wx: o.wx, wy: o.wy, wz: o.wz, whd: o.whd })) }), CF);
    const yaw = P.yaw || 0;
    return ovs.map((o, i) => {
      const H = R0.heads[i];
      if (!o.lunge || o.aimX == null || o.off) return o;
      const tg = groundW(sc, o.aimX), D = sub3(tg, H.xf.o);
      const hW = Math.atan2(D[2], D[0]), pW = Math.atan2(-D[1], Math.hypot(D[0], D[2]));
      const dh = wrapA(hW + yaw - H.hd.hd), dp = clamp(pW - H.hd.pitch, -0.4, 0.9);
      const Dl = yawV(norm3(D), Math.cos(-yaw), Math.sin(-yaw));
      return Object.assign({}, o, { dhd: (o.dhd || 0) + dh * o.lunge * 0.85, dp: (o.dp || 0) + dp * o.lunge, dx: (o.dx || 0) + Dl[0] * 5 * o.lunge, dy: (o.dy || 0) + Dl[1] * 5 * o.lunge, dz: (o.dz || 0) + Dl[2] * 5 * o.lunge });
    });
  }
  // ---- Neon Dart: a slim magenta dart with a cyan after-image
  // ---- Glitch Missile: a faceted 3D missile (hex body, cyan nose, four fins) rolling along a
  // 3D arc, with an RGB-split ghost and a blocky glitch exhaust that follows the 3D path
  function missileFrame(dir, roll) {
    const hd = headingOf(dir), pitch = -Math.asin(clamp(dir[1], -0.999, 0.999)), fr = frame(hd, pitch);
    const c = Math.cos(roll), s = Math.sin(roll);
    return { F: fr.F, U: add3(mul3(fr.U, c), mul3(fr.L, s)), L: sub3(mul3(fr.L, c), mul3(fr.U, s)) };
  }
  function drawMissile3(ctx, C, w, dir, sc, t, seed, red) {
    const xf = XF(w, missileFrame(dir, (red ? 0.3 : 3.2) * t + seed), sc);
    const p = pjw(C, w), q = pjw(C, add3(w, mul3(dir, -2 * sc)));
    const gl = red ? 0 : (Math.floor(t * 2.5 + seed) % 3 === 0 && ((t * 2.5 + seed) % 1) < 0.25) ? 1 : 0;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (const [dx, dy, col] of [[-1.8 - gl * 3, 0.9, CYAN], [1.8 + gl * 3, -0.9, PINK]]) {
      ctx.globalAlpha = 0.5; lance(ctx, p.x + dx, p.y + dy, (q.x - p.x) / (Math.hypot(q.x - p.x, q.y - p.y) || 1), (q.y - p.y) / (Math.hypot(q.x - p.x, q.y - p.y) || 1), Math.max(6, Math.hypot(q.x - p.x, q.y - p.y) * 1.4), 0.5 * sc * C.k * p.s, [[0, col + '0.85)'], [1, col + '0)']]);
    }
    ctx.restore();
    drawPart(ctx, C, PART.missile, xf, { rimPx: Math.max(0.8, sc * C.k * 0.25) });
    glow(ctx, p.x, p.y, 2.4 * sc * C.k * p.s, CYAN, 0.32);
  }
  // EMP Pulse release: a SPHERE of charge (three great circles, turning) bursts off the head, a
  // column drops to the roofs and a ring lying ON the roof plane races out to the strip's ends.
  function empBlast(ctx, sc, H1, emp, ea, tl, red) {
    const st = sc.st, u = sc.u, C = sc.cam, k = C.k;
    const jt = red ? 0 : ea * 8, ck = red ? 0.4 : 1;
    const cW = H1.xf.o;
    if (ea < 0.45) {
      const f = easeOut(ea / 0.45), Rr = 14 * H1.xf.sc + ((emp.x1 - emp.x0) / k) * 0.16 * f, al = (1 - ea / 0.45) * ck;
      const pc = pjw(C, cW);
      glow(ctx, pc.x, pc.y, Rr * k * 1.1, CYAN, 0.35 * al);
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineJoin = 'round';
      const spin = red ? 0.4 : tl * 2.2;
      const circles = [[[1, 0, 0], [0, 0, 1]], [[Math.cos(spin), 0, Math.sin(spin)], [0, 1, 0]], [[Math.cos(spin + 1.6), 0, Math.sin(spin + 1.6)], [0, 1, 0]]];
      for (let ci = 0; ci < circles.length; ci++) {
        const [A, B] = circles[ci], pts = [];
        for (let q = 0; q <= 40; q++) { const an = (q / 40) * TAU, j = 1 + (shash(jt + q * 13.37 + ci * 7) - 0.5) * 0.05; const p = pjw(C, add3(cW, add3(mul3(A, Math.cos(an) * Rr * j), mul3(B, Math.sin(an) * Rr * j)))); pts.push(p.x, p.y); }
        ctx.globalAlpha = 0.25 * al; stroke(ctx, HY.cyan, 6, pts);
        ctx.globalAlpha = 0.9 * al; stroke(ctx, ci ? HY.cyan : HY.cyanHot, ci ? 1.4 : 2, pts);
      }
      ctx.restore();
    }
    const bx = H1.x, gyc = st.gy(bx);
    if (ea < 0.3) {
      const al = (1 - ea / 0.3) * ck, top = H1.y + H1.hs * 14;
      const g = ctx.createLinearGradient(0, top, 0, gyc);
      g.addColorStop(0, 'rgba(62,240,255,0)'); g.addColorStop(1, 'rgba(200,251,255,' + (0.7 * al).toFixed(3) + ')');
      ctx.fillStyle = g; ctx.fillRect(bx - u * 0.12, top, u * 0.24, gyc - top);
      bolt(ctx, bx, top, bx, gyc, jt + 7, 8, u * 0.18, 1.8, al, 'rgba(62,240,255,1)', HY.cyanHot);
    }
    const cx = (emp.x0 + emp.x1) / 2;
    const f = easeOut(clamp01((ea - 0.08) / 0.55)), rx = Math.max(2, (emp.x1 - emp.x0) * 0.5 * f), ry = Math.max(2, rx * C.sp * 0.9);
    const al = (1 - clamp01((ea - 0.55) / 0.35)) * (red ? 0.6 : 1), gc = st.gy(cx);
    if (ea > 0.08 && al > 0) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const band = ctx.createLinearGradient(cx - rx, 0, cx + rx, 0);
      band.addColorStop(0, 'rgba(62,240,255,' + (0.35 * al).toFixed(3) + ')'); band.addColorStop(0.5, 'rgba(62,240,255,' + (0.08 * al).toFixed(3) + ')'); band.addColorStop(1, 'rgba(62,240,255,' + (0.35 * al).toFixed(3) + ')');
      ctx.fillStyle = band; ctx.fillRect(cx - rx, gc - u * 0.5, rx * 2, u * 0.5 + 3);
      for (const [lw, a, col] of [[8, 0.25, HY.cyan], [2.2, 0.95, HY.cyanHot]]) {
        const pts = [];
        for (let q = 0; q <= 56; q++) { const an = (q / 56) * TAU, j = 1 + (shash(jt + q * 17.31) - 0.5) * 0.04; pts.push(cx + Math.cos(an) * rx * j, gc - ry * 0.2 + Math.sin(an) * ry * j); }
        ctx.globalCompositeOperation = lw > 4 ? 'screen' : 'source-over';
        ctx.globalAlpha = a * al; stroke(ctx, col, lw, pts);
      }
      ctx.restore();
      for (const sd of [-1, 1]) {
        const gx = cx + sd * rx;
        bolt(ctx, gx, st.gy(gx) - 2, gx - sd * u * 0.9, st.gy(gx) - u * 0.5, jt * 3 + sd, 5, u * 0.15, 1.6, 0.9 * al, 'rgba(62,240,255,1)', HY.cyanHot);
        burst(ctx, gx, st.gy(gx), (ea * 10) % 0.4, Math.floor(ea * 10) + sd * 3, aq(sc, 6), { a0: -2.7, a1: -0.4, sp: 110 * k, life: 0.35, g: 420 * k, cols: [HY.cyanHot, HY.cyan], shape: 'spark', size: 2 });
        glow(ctx, gx, st.gy(gx) - 4, u * 0.9, CYAN, 0.55 * al);
      }
    }
  }
  // (Plan C task C10, edit c) the attacks' pieces, drawn by the approved views and by attacks[] alike: sc is the
  // view's (st.gy, u, r, k, cam, L, bossAt(tl) -> the rig in px; kOv for the grid) or attacks[]'s W of the same shape.
  // A Glitch Missile m = [head, launch, landing] (art s) to the roof at screen x: its 3D path (buildP3's misPath),
  // its shadow, and its trail, body and impact
  function misPath3(sc, m, x, f) {
    const R = sc.bossAt(m[1]), H = R.heads[m[0]], p0 = H.mouth.w, tg = groundW(sc, x);
    const p1 = add3(p0, [H.xf.a[0] * 26, 34, 40]), p2 = add3(tg, [0, 64, 26]);
    const b = bez3(p0, p1, p2, tg, f), wob = Math.sin(f * 17 + m[1]) * 2.4 * (1 - f);
    return [b[0] + wob, b[1], b[2]];
  }
  function misShadow(ctx, sc, m, x, tl) { const a = ageOf(tl, m[1], sc.L), T = m[2] - m[1]; if (a < T) shadowOnRoof(ctx, sc, misPath3(sc, m, x, a / T), 3, 0.35); }
  function misFly(ctx, sc, m, x, tl, red2) {
    const a = ageOf(tl, m[1], sc.L), T = m[2] - m[1], r = sc.r;
    if (a < T) {
      const f = a / T, pw = misPath3(sc, m, x, f), qw = misPath3(sc, m, x, Math.min(1, f + 0.015));
      for (let j = 1; j <= 8; j++) {
        const pj2 = pjw(sc.cam, misPath3(sc, m, x, Math.max(0, f - j * 0.022))), s = Math.max(2, (9 - j) * r * 0.06 * pj2.s);
        ctx.globalAlpha = (1 - j / 9) * 0.8; ctx.fillStyle = j % 2 ? HY.pink : HY.cyan;
        ctx.fillRect(Math.round(pj2.x / 3) * 3 - s / 2, Math.round(pj2.y / 3) * 3 - s / 2, s, s);
      }
      ctx.globalAlpha = 1;
      drawMissile3(ctx, sc.cam, pw, norm3(sub3(qw, pw)), (r * 0.27) / sc.k, tl, m[1], red2);
    }
    const ia = ageOf(tl, m[2], sc.L);
    if (ia < 1.8) missileHit(ctx, x, sc.st.gy(x), ia, m[2] * 13, r * 0.95, sc);
  }
  // the EMP Pulse's charge round the head H1 (buildP3): five bolts closing in and its glow, at charge c
  function empCharge(ctx, H1, c, tl, red2) {
    for (let q = 0; q < 5; q++) {
      const bt = red2 ? q : tl * 7 + q * 9, a0 = (q * TAU) / 5 + tl * (red2 ? 0.4 : 2);
      const rr = H1.hs * (30 - 14 * c);
      bolt(ctx, H1.x + Math.cos(a0) * rr, H1.y + Math.sin(a0) * rr * 0.8, H1.x + Math.cos(a0) * H1.hs * 6, H1.y + Math.sin(a0) * H1.hs * 5, bt, 5, H1.hs * 2.5, 1.6, 0.4 + 0.6 * c, 'rgba(62,240,255,1)', HY.cyanHot);
    }
    glow(ctx, H1.x, H1.y, H1.hs * (14 + 18 * c), CYAN, 0.25 + 0.3 * c);
  }
  // the Laser Grid's beams (buildMega) from the Overlord's eight side heads (rig R) to the roof at bx(j, tl), for a
  // grid gd = [lines shown, fire, sweep end, sweep direction] (art s); 0.25 s of fade after the sweep
  const GRID_SIDE = [0, 1, 2, 3, 5, 6, 7, 8];
  function gridBeams(ctx, sc, R, gd, bx, tl, red2) {
    if (tl < gd[1] || tl > gd[2] + 0.25) return;
    const st = sc.st, u = sc.u, kOv = sc.kOv;
    const fa = (tl > gd[2] ? 1 - (tl - gd[2]) / 0.25 : clamp01((tl - gd[1]) / (red2 ? 0.45 : 0.08))) * (red2 ? 0.75 : 1);
    GRID_SIDE.forEach((hi, j) => {
      const m = R.heads[hi].mouth, x = bx(j, Math.min(tl, gd[2])), y = st.gy(x);
      ctx.save(); ctx.lineCap = 'round'; ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = 0.35 * fa; ctx.strokeStyle = HY.pink; ctx.lineWidth = Math.max(5, kOv * 6);
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(x, y); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 0.95 * fa; ctx.strokeStyle = '#ffa8ea'; ctx.lineWidth = Math.max(1.6, kOv * 1.6);
      ctx.beginPath(); ctx.moveTo(m.x, m.y); ctx.lineTo(x, y); ctx.stroke();
      ctx.restore();
      glow(ctx, x, y - 2, u * 0.7, PINK, 0.55 * fa);
      glow(ctx, m.x, m.y, u * 0.45, PINK, 0.6 * fa);
      const n = Math.floor(tl * 10), a = tl * 10 - n;
      burst(ctx, x, y, a / 10, n * 3 + j, aq(sc, 3), { a0: -2.7, a1: -0.4, sp: 90 * kOv, life: 0.12, g: 300 * kOv, cols: [HY.pinkHot, HY.cyanHot], shape: 'spark', size: 2 });
      ctx.fillStyle = 'rgba(255,62,200,' + (0.5 * fa).toFixed(3) + ')'; ctx.fillRect(x - u * 0.35, y - 1.5, u * 0.7, 3);
    });
  }
  // a spark snake's zap: its bolt from the mouth to the target and the glow where it lands
  function zapBolt(ctx, x0, y0, x1, y1, seed, segs, jag, lw, gr, ga) {
    bolt(ctx, x0, y0, x1, y1, seed, segs, jag, lw, 1, 'rgba(62,240,255,1)', HY.cyanHot);
    glow(ctx, x1, y1, gr, CYAN, ga);
  }
  // a soft shadow on whichever roof is under a thing in the air (none over a gap)
  function shadowOnRoof(ctx, sc, w, rad, a0) {
    const C = sc.cam, q = pj(C, w[0] + Math.max(0, w[1]) * 0.42, 0, w[2] - Math.max(0, w[1]) * 0.2, {});
    if (sc.st.raw && !isFinite(sc.st.raw(q.x))) return;
    const gy = sc.st.gy(q.x), Yg = (C.G - gy) / C.k, hgt = Math.max(0, w[1] - Yg);
    airShadow(ctx, C, w[0] + (hgt - w[1]) * 0.42 * 0, hgt, w[2], rad, a0, gy);
  }
  // common pose for the battle scenes
  function battleP(sc, tl, extra) {
    const P = Object.assign({ x: sc.bx, G: sc.G, k: sc.k, t: tl, yaw: 0, look: 0, phase: 1, act: 'idle', hp: 1, reduced: sc.red, blend: 0, cab: null, rig: true, neon: 1, spire: SPIRE_TALL, cam: sc.cam }, extra || {});
    P.stage = stageOf(P.hp);
    return P;
  }
  function scStage(w, h, o, gFrac, sizeMul) {
    const st = makeStage(w, h, o, gFrac), red = !!o.reduced;
    const u = TANK_U(w, h), r = u / 1.59;
    const bx = w * 0.5, G = st.gy(bx), k = (S_TANKS * u * (sizeMul || 1.15)) / HYDRA.top;
    const sc = { st, r, u, w, h, shots: [], salvos: [], tanks: [], shakes: [], bx, G, k, red, cam: mkCam(bx, G, k) };
    return sc;
  }
  const bodyT = (sc, s) => (tI) => { const R = sc.bossAt(tI); const p = R.samples.reduce((b, q) => (Math.abs(q.bs - s) < Math.abs(b.bs - s) ? q : b)); return { x: p.x, y: p.y - p.wp * 0.1 }; };
  // the boss turns its whole upper body toward the side it is attacking (a real 3D yaw)
  function yawTrack(tl, keys) { let y = 0; for (const [a, b, v] of keys) y += v * env(tl, a, b, 0.7, 0.8); return y; }

  // ================================================================ view: p1 (coiled, Neon Darts)
  function buildP1(w, h, o) {
    const sc = scStage(w, h, o, 0.8), L = 10, st = sc.st, u = sc.u, r = sc.r;
    sc.L = L;
    const cabs = (P) => [cableDef(P, HYDRA, -1, -10, h * 0.05), cableDef(P, HYDRA, 1, w + 10, h * 0.05)];
    const L1 = mkTank(st, 0.06, 1, 'olive', SEAT[0], 0.95), L2 = mkTank(st, 0.16, 1, 'desert', SEAT[2], 0.8), L3 = mkTank(st, 0.27, 1, 'jungle', SEAT[3], 0.9);
    const R1 = mkTank(st, 0.73, -1, 'midnight', SEAT[1], 0.9, [[2.15, 3.05, 0.73, 0.64], [8.4, 9.2, 0.64, 0.73]]);
    const R2 = mkTank(st, 0.84, -1, 'arctic', SEAT[0], 0.85), R3 = mkTank(st, 0.94, -1, 'gold', SEAT[2], 1);
    sc.tanks = [L1, L2, L3, R1, R2, R3];
    addSalvo(sc, 2, 3.4, w * 0.69, w * 0.79, 3);
    sc.calls = [{ a: 1.9, b: 3.9, text: 'NEON DARTS', sub: 'drive out of the red strip' }, { a: 5.6, b: 7.6, text: 'NEON DARTS', sub: 'drive out of the red strip' }];
    addSalvo(sc, 0, 7.1, w * 0.11, w * 0.21, 3);
    L2.hits.push([7.1, 0.12], [7.22, 0.12], [7.34, 0.12]);
    const P0 = battleP(sc, 0); const cabList = cabs(P0);
    sc.bossAt = (tl) => {
      const P = battleP(sc, tl, { hp: lerp(0.86, 0.7, tl / L), yaw: yawTrack(tl, [[1.6, 4.4, 0.3], [5.3, 8.1, -0.3]]) });
      P.cables = cabList; P.cableFade = false;
      const ovs = [salvoHeadOv(sc, tl, 0), {}, salvoHeadOv(sc, tl, 2)];
      const hiss = env(tl, 8.1, 9.2, 0.25, 0.4);
      ovs[1] = { jaw: hiss, charge: hiss * 0.6, dy: 2 * hiss, dp: -0.15 * hiss, dhd: Math.sin((tl * TAU) / L) * 0.25 };
      P.flare = hiss;
      P.heads = applyAim(P, HYDRA, ovs, sc);
      return rigOf(P, HYDRA);
    };
    const weak = (tI) => sc.bossAt(tI).heads[1].core;
    addShot(sc, L1, 0.4, 1.15, bodyT(sc, 0.5), 'body', 14); addShot(sc, L1, 5.4, 1.15, bodyT(sc, 0.27), 'body', 13);
    addShot(sc, L2, 1.6, 1.0, bodyT(sc, 0.75), 'body', 12); addShot(sc, L2, 6.6, 1.0, bodyT(sc, 0.98), 'body', 14);
    addShot(sc, L3, 2.2, 0.95, weak, 'weak', 0); addShot(sc, L3, 7.2, 0.85, bodyT(sc, 0.6), 'body', 13);
    addShot(sc, R1, 4.3, 0.9, weak, 'weak', 0); addShot(sc, R1, 9.3, 0.85, bodyT(sc, 0.36), 'body', 12);
    addShot(sc, R2, 1.0, 1.0, bodyT(sc, 0.62), 'body', 15); addShot(sc, R2, 6.0, 1.0, bodyT(sc, 0.88), 'body', 13);
    addShot(sc, R3, 3.0, 1.15, bodyT(sc, 0.12), 'body', 11); addShot(sc, R3, 8.0, 1.2, weak, 'weak', 0);
    sc.hud = (tl) => ({ hp: lerp(0.86, 0.7, tl / L) });
    sc.frame = (ctx, tl, red) => {
      drawSalvos(ctx, sc, tl, 'ground', red);
      const R = sc.bossAt(tl); drawSerpent(ctx, R.P, HYDRA, R);
      for (const tk of sc.tanks) drawTankAt(ctx, sc, tk, tl);
      for (const hh of L2.hits) { const a = ageOf(tl, hh[0], L); if (a < 1.1) popNum(ctx, '-18', tankX(L2, tl), st.gy(tankX(L2, tl)) - r * 2.4 - (hh[0] - 7.1) * 40, a, sc.px * 0.9, '#ff8a8a'); }
      drawShots(ctx, sc, tl);
      drawSalvos(ctx, sc, tl, 'front', red);
      drawShotImpacts(ctx, sc, tl, sc.px);
      void u;
    };
    return sc;
  }

  // ================================================================ view: p2 (cable run + spark snakes)
  function buildP2(w, h, o) {
    const sc = scStage(w, h, o, 0.8), L = 12, st = sc.st, u = sc.u, r = sc.r, red = sc.red, k = sc.k, bx = sc.bx;
    sc.L = L;
    const P0 = battleP(sc, 0);
    // the cables slope down toward the frame edge (REVISION 2: by 46 more hydra units, as the hydra
    // grew), so on the run the bigger head cluster stays in frame and clear of the attack callout in the
    // top right corner, while the body still hangs well above the tanks
    const drop = h * 0.03 + 46 * k;
    const cabR = cableDef(P0, HYDRA, 1, w + 10, -drop), cabL = cableDef(P0, HYDRA, -1, -10, -drop);
    const bodyL = 124 * k, lam = 42 * k;
    // REVISION 2: the bigger body leaves the spire further right, so the run's far end moves out a little
    // (0.79w -> 0.82w) to keep most of its approved travel; the head cluster still clears the frame edge
    const xh0 = bx + 12 * k + bodyL, xh1 = w * 0.82;
    const xhAt = (tl) => {
      if (tl < 2.2) return xh0;
      if (tl < 5.2) return lerp(xh0, xh1, ease((tl - 2.2) / 3));
      if (tl < 7.6) return xh1;
      if (tl < 10.4) return lerp(xh1, xh0, ease((tl - 7.6) / 2.8));
      return xh0;
    };
    const blendAt = (tl) => (tl < 1.1 ? 0 : tl < 2.2 ? ease((tl - 1.1) / 1.1) : tl < 10.4 ? 1 : tl < 11.4 ? 1 - ease((tl - 10.4) / 1.0) : 0);
    const L1 = mkTank(st, 0.06, 1, 'olive', SEAT[0], 0.8), L2 = mkTank(st, 0.16, 1, 'desert', SEAT[2], 0.75);
    const L3 = mkTank(st, 0.27, 1, 'jungle', SEAT[3], 0.7, [[8.7, 9.5, 0.27, 0.345], [10.1, 10.9, 0.345, 0.27]]);
    const R1 = mkTank(st, 0.76, -1, 'midnight', SEAT[1], 0.75, [[8.8, 9.6, 0.76, 0.69], [10.3, 11.1, 0.69, 0.76]]);
    const R2 = mkTank(st, 0.86, -1, 'arctic', SEAT[0], 0.7), R3 = mkTank(st, 0.95, -1, 'gold', SEAT[1], 0.85);
    sc.tanks = [L1, L2, L3, R1, R2, R3];
    addSalvo(sc, 0, 6.75, w * 0.815, w * 0.905, 3);
    sc.calls = [{ a: 2.4, b: 4.0, text: 'SPARK SNAKES', sub: 'shoot them for supply crates', soft: true }, { a: 5.25, b: 7.25, text: 'NEON DARTS', sub: 'drive out of the red strip' }];
    R2.hits.push([6.75, 0.12], [6.87, 0.12], [6.99, 0.12]);
    R1.hits.push([6.15, 0.1]);
    // on the run the head cluster faces its way (right), then looks back over its shoulder as it backs up
    const yawAt = (tl) => 0.55 * env(tl, 1.6, 7.9, 0.9, 0.9) - 0.42 * env(tl, 7.8, 10.9, 0.7, 0.7);
    sc.bossAt = (tl) => {
      const P = battleP(sc, tl, { hp: lerp(0.56, 0.42, tl / L), blend: blendAt(tl), yaw: yawAt(tl), phase: 2, neon: 1.2 });
      P.cab = Object.assign({}, cabR, { xh: xhAt(tl), dir: 1, L: bodyL, lam, slide: 0 });
      P.cables = [cabL, cabR]; P.cableFade = false;
      const roar = env(tl, 0.05, 1.15, 0.25, 0.35);
      P.flare = Math.max(roar, 0.35);
      const ovs = [salvoHeadOv(sc, tl, 0), { jaw: roar, charge: roar * 0.8, dy: 2 * roar, dp: -0.2 * roar }, salvoHeadOv(sc, tl, 2)];
      P.heads = applyAim(P, HYDRA, ovs, sc);
      return rigOf(P, HYDRA);
    };
    // spark snakes: dropped from the body, they TUMBLE in 3D as they fall, land, slither, one zaps
    const snA = { tDrop: 3.4, s: 0.5, xTo: w * 0.69, tArrive: 5.7, f: 1, tZap: 6.0, tDie: 0, killer: R2 };
    const snB = { tDrop: 2.5, s: 0.22, xTo: w * 0.365, tArrive: 6.9, f: -1, tZap: -1, tDie: 0, killer: L3 };
    for (const sn of [snA, snB]) {
      const R = sc.bossAt(sn.tDrop), p = R.samples.reduce((b, q) => (Math.abs(q.bs - sn.s) < Math.abs(b.bs - sn.s) ? q : b));
      sn.x0 = p.x; sn.y0 = p.y; sn.xLand = p.x + sn.f * u * 0.4;
    }
    const ms = (0.95 * u) / SNK_H;
    const snX = (sn, tl) => (tl < sn.tDrop + 0.5 ? lerp(sn.x0, sn.xLand, clamp01((tl - sn.tDrop) / 0.5)) : lerp(sn.xLand, sn.xTo, ease((tl - sn.tDrop - 0.5) / (sn.tArrive - sn.tDrop - 0.5))));
    snA.tDie = 6.4 + 0.75; snB.tDie = 5.95 + 0.95;
    const snShotTarget = (sn) => (tI) => ({ x: snX(sn, tI) + sn.f * ms * 8, y: st.gy(snX(sn, tI)) - ms * 16 });
    addShot(sc, R2, 6.4, 0.75, snShotTarget(snA), 'minion', 0);
    addShot(sc, L3, 5.95, 0.95, snShotTarget(snB), 'minion', 0);
    const weak = (tI) => sc.bossAt(tI).heads[1].core;
    addShot(sc, L1, 0.6, 1.15, bodyT(sc, 0.5), 'body', 13); addShot(sc, L1, 6.6, 1.4, bodyT(sc, 0.7), 'body', 14);
    // REVISION 2: L2's first weak-spot hit lands at 4.0 s (was 2.4 s): with the bigger hydra its x2 pop would
    // rise under the SPARK SNAKES callout (2.4-4.0 s); now it shows in the clear gap before NEON DARTS
    addShot(sc, L2, 3.0, 1.0, weak, 'weak', 0); addShot(sc, L2, 7.9, 1.25, weak, 'weak', 0);
    addShot(sc, L3, 0.9, 0.95, bodyT(sc, 0.3), 'body', 12);
    addShot(sc, R1, 4.2, 0.8, bodyT(sc, 0.55), 'body', 13); addShot(sc, R1, 11.3, 0.9, bodyT(sc, 0.62), 'body', 12);
    addShot(sc, R2, 1.2, 1.0, bodyT(sc, 0.8), 'body', 14);
    addShot(sc, R3, 2.8, 1.0, bodyT(sc, 0.45), 'body', 12); addShot(sc, R3, 9.0, 1.1, weak, 'weak', 0);
    sc.hud = (tl) => ({ hp: lerp(0.56, 0.42, tl / L) });
    const crates = [{ sn: snA, t0: snA.tDie + 0.12, take: 9.6, by: R1 }, { sn: snB, t0: snB.tDie + 0.12, take: 9.5, by: L3 }];
    sc.frame = (ctx, tl, red2) => {
      drawSalvos(ctx, sc, tl, 'ground', red2);
      const R = sc.bossAt(tl); drawSerpent(ctx, R.P, HYDRA, R);
      if (tl > 2.2 && tl < 10.4 && Math.abs(xhAt(tl + 0.05) - xhAt(tl)) > 0.2) {
        const n = Math.floor(tl / 0.33), a = tl - n * 0.33, p = R.samples[Math.floor(R.samples.length * 0.62)];
        burst(ctx, p.x, cabY(R.P.cab, p.x), a, n * 7, 6, { a0: 0.3, a1: 2.8, sp: 60 * k, life: 0.4, g: 300 * k, cols: [HY.cyanHot, '#ffd9a0'], shape: 'spark', size: 2 });
      }
      for (const sn of [snA, snB]) {
        if (tl < sn.tDrop || tl > sn.tDie + 1.2) continue;
        const x = snX(sn, tl), gy = st.gy(x);
        if (tl < sn.tDrop + 0.5) {                     // falling: curled, tumbling end over end in 3D
          const f = (tl - sn.tDrop) / 0.5, y = lerp(sn.y0, gy, f * f);
          const Cs = mkCam(x, y, ms * 0.85, { yh: 14 });
          const S = snakeGround([0, 0, 0], sn.f > 0 ? 0.3 : Math.PI - 0.3, 1, tl, { rear: 0.2, reduced: red2, tumble: { ax: norm3([0.3, 0.2, 1]), an: (red2 ? 1.2 : 4) * f * sn.f, ctr: [-14, 8, 0] } });
          drawSnake3(ctx, Cs, S, { t: tl, reduced: red2, shadow: false });
          burst(ctx, x, y, f * 0.5, sn.tDrop * 9, 6, { a0: -1.9, a1: -1.2, sp: 40 * ms, life: 0.4, g: 0, cols: [HY.cyanHot], shape: 'spark', size: 2 });
          continue;
        }
        const la = tl - sn.tDrop - 0.5;
        if (la < 0.5) { ring(ctx, sn.xLand, gy, la, 0.45, 2, u * 0.9, HY.cyan, 2, 0.3); burst(ctx, sn.xLand, gy, la, sn.tDrop * 5, 8, { a0: -2.8, a1: -0.3, sp: 120 * ms, life: 0.45, g: 500 * ms, cols: [HY.cyanHot, HY.cyan], shape: 'spark', size: 2 }); }
        if (tl < sn.tDie) {
          const zap = sn.tZap > 0 ? env(tl, sn.tZap - 0.25, sn.tZap + 0.45, 0.2, 0.25) : 0;
          const moving = tl < sn.tArrive;
          const mout = drawSnakeAt(ctx, x, gy, u, sn.f, tl, { rear: moving ? 0.35 : ease((tl - sn.tArrive) / 0.4), slither: moving, lunge: zap, jaw: zap, charge: zap, travel: Math.abs(x - sn.xLand) / ms, reduced: red2 });
          if (sn.tZap > 0 && tl > sn.tZap && tl < sn.tZap + 0.35) {
            const tg = tankGeom(sc, R1, tl);
            zapBolt(ctx, mout.mouth.x, mout.mouth.y, tg.x, tg.gy - r * 0.9, tl * 9, 7, u * 0.18, 2, r * 1.6, 0.5);
          }
        } else snakePop(ctx, x + sn.f * ms * 6, gy - ms * 14, tl - sn.tDie, sn.tDie * 7, ms, u);
      }
      for (const c of crates) {
        const a = tl - c.t0; if (a < 0) continue;
        const x = snX(c.sn, c.t0) + c.sn.f * u * 0.5, gy = st.gy(x);
        const take = tl - c.take;
        if (take > 0.4) continue;
        const bx0 = snX(c.sn, c.sn.tDie) + c.sn.f * ms * 6, by0 = st.gy(bx0) - ms * 14;
        lootCrate(ctx, x, gy, r, a, take > 0 ? 1 - take / 0.4 : 1, tl, red2, bx0, by0);
        if (take > 0 && take < 0.4) glow(ctx, x, gy - r, r * 2.2 * (1 - take / 0.4), GOLD, 0.5);
      }
      for (const tk of sc.tanks) drawTankAt(ctx, sc, tk, tl);
      drawShots(ctx, sc, tl);
      drawSalvos(ctx, sc, tl, 'front', red2);
      drawShotImpacts(ctx, sc, tl, sc.px);
      for (const sn of [snA, snB]) { const a = tl - sn.tDie; if (a >= 0 && a < 1.1) popNum(ctx, 'MINION DOWN', snX(sn, sn.tDie), st.gy(snX(sn, sn.tDie)) - u * 2.6, a, sc.px * 0.8, HY.cyanHot); }
      for (const c of crates) { const take = tl - c.take; if (take > 0 && take < 1.2) popNum(ctx, '+2 SPECIALS', snX(c.sn, c.t0) + c.sn.f * u * 0.5, st.gy(snX(c.sn, c.t0)) - u * 2.4, take, sc.px * 0.85, HY.core); }
      for (const hh of R2.hits) { const a = ageOf(tl, hh[0], L); if (a < 1.1) popNum(ctx, '-18', tankX(R2, tl), st.gy(tankX(R2, tl)) - r * 2.4 - (hh[0] - 6.75) * 40, a, sc.px * 0.9, '#ff8a8a'); }
      { const a = ageOf(tl, 6.15, L); if (a < 1.1) popNum(ctx, '-15', tankX(R1, tl), st.gy(tankX(R1, tl)) - r * 2.4, a, sc.px * 0.9, '#8afcff'); }
    };
    return sc;
  }

  // ================================================================ view: p3 (heads fly: Glitch Missiles + EMP)
  function buildP3(w, h, o) {
    const sc = scStage(w, h, o, 0.8), L = 12, st = sc.st, u = sc.u, r = sc.r, red = sc.red, k = sc.k, G = sc.G;
    sc.L = L;
    const P0 = battleP(sc, 0);
    const cabs = [cableDef(P0, HYDRA, -1, -10, h * 0.05), cableDef(P0, HYDRA, 1, w + 10, h * 0.05)];
    const om = (TAU * 2) / L, am = red ? 0.55 : 1;
    const vk = clamp((G - h * 0.16) / (h * 0.64), 0.6, 1);
    // the flying heads swing on 3D orbits round the spire: out wide, through depth (in front of
    // and behind the tower), banking and turning to face their way, with a shadow on the roofs
    const toW = (x, y) => [(x - sc.bx) / k, (G - y) / k];
    const headW = (i, tl) => {
      let X, Y, Z;
      if (i === 0) { const a = om * tl; [X, Y] = toW(w * 0.3 + w * 0.075 * Math.sin(a) * am, G - (h * 0.47 - h * 0.06 * Math.sin(2 * a + 0.6) * am) * vk); Z = 26 * Math.cos(a) * am + 6; }
      else if (i === 2) { const a = om * tl + 1.1; [X, Y] = toW(w * 0.7 - w * 0.075 * Math.sin(a) * am, G - (h * 0.45 - h * 0.06 * Math.sin(2 * a + 1.1) * am) * vk); Z = 26 * Math.cos(a + Math.PI) * am + 6; }
      else { const a = (TAU * tl) / L; [X, Y] = toW(w * 0.5 + w * 0.03 * Math.sin(a) * am, G - (h * 0.5 - h * 0.025 * Math.sin(3 * a) * am) * vk); Z = 30 + 10 * Math.cos(a) * am; }
      return [X, Y, Z];
    };
    const L1 = mkTank(st, 0.05, 1, 'olive', SEAT[0], 0.7), L2 = mkTank(st, 0.13, 1, 'desert', SEAT[2], 0.6);
    const L3 = mkTank(st, 0.215, 1, 'jungle', SEAT[3], 0.7, [[1.85, 2.6, 0.215, 0.33], [6.75, 7.65, 0.33, 0.215]]);
    const R1 = mkTank(st, 0.73, -1, 'midnight', SEAT[1], 0.6), R2 = mkTank(st, 0.835, -1, 'arctic', SEAT[0], 0.65), R3 = mkTank(st, 0.935, -1, 'gold', SEAT[2], 0.7);
    sc.tanks = [L1, L2, L3, R1, R2, R3];
    const mis = [[0, 0.95, 2.85, 0.05, L1, L1], [0, 1.3, 3.2, 0.215, null, L3], [2, 4.0, 5.9, 0.73, R1, R1], [2, 4.35, 6.25, 0.935, R3, R3]];
    const misX = (m) => (m[3] + shiftOf(m[5])) * w;
    for (const m of mis) { if (m[4]) m[4].hits.push([m[2], 0.2]); sc.shakes.push([m[2], 2.4]); }
    const emp = { t0: 6.6, t1: 8.1, x0: w * 0.26, x1: w * 0.74 };
    sc.calls = [{ a: 0.5, b: 2.6, text: 'GLITCH MISSILES', sub: 'move off the red circles' }, { a: 3.6, b: 5.7, text: 'GLITCH MISSILES', sub: 'move off the red circles' }, { a: 6.6, b: 8.6, text: 'EMP PULSE', sub: 'tanks caught in it cannot drive for 3 s' }];
    R1.locks.push([8.45, 11.45]); R1.hits.push([8.45, 0.08]);
    sc.shakes.push([8.1, 1.6]);
    const chargeAt = (tl) => env(tl, emp.t0, emp.t1 + 0.15, 1.5, 0.15);
    const hpAt = (tl) => lerp(0.28, 0.07, tl / L);
    sc.bossAt = (tl) => {
      const P = battleP(sc, tl, { hp: hpAt(tl), phase: 3, neon: 1.3 });
      P.cables = cabs; P.cableFade = false;
      P.heads = [0, 1, 2].map((i) => {
        const p = headW(i, tl), q = headW(i, tl + 0.12);
        const v = sub3(q, p), hv = Math.hypot(v[0], v[2]);
        if (i === 1) { const c = chargeAt(tl); return { off: true, wx: p[0], wy: p[1], wz: p[2], whd: Math.PI / 2 + 0.25 * Math.sin((TAU * tl) / L), wp: 0.25 - 0.2 * c, thrust: 1 + 0.4 * c, charge: c, jaw: Math.max(c, env(tl, emp.t1, emp.t1 + 0.6, 0.05, 0.4)) }; }
        // face the way it flies, but keep turned toward the middle of the arena to fire
        let hd = Math.atan2(v[2], v[0]); const toMid = i === 0 ? 0.25 : Math.PI - 0.25;
        hd = lerp(toMid, hd, hv > 0.5 ? 0.45 : 0);
        let jaw = 0, wp = 0.18;
        for (const m of mis) if (m[0] === i) { const e = env(tl, m[1] - 0.45, m[1] + 0.35, 0.3, 0.3); jaw = Math.max(jaw, e); wp = lerp(wp, -0.35, e); }
        return { off: true, wx: p[0], wy: p[1], wz: p[2], whd: hd, wp, thrust: 1, jaw, charge: jaw };
      });
      return rigOf(P, HYDRA);
    };
    // missile path: launch -> loft toward the camera -> dive, a 3D cubic with a glitch wobble (misPath3)
    const weak = (tI) => sc.bossAt(tI).heads[1].core;
    const headT = (i) => (tI) => { const H = sc.bossAt(tI).heads[i]; const p = pjw(sc.cam, xfP(H.xf, [9, 5, 0])); return { x: p.x, y: p.y }; };
    addShot(sc, L1, 0.3, 1.1, headT(0), 'body', 14); addShot(sc, L1, 5.3, 1.25, bodyT(sc, 0.5), 'body', 12);
    addShot(sc, L2, 2.2, 1.0, headT(0), 'body', 15); addShot(sc, L2, 7.25, 1.25, weak, 'weak', 0);
    addShot(sc, L3, 3.6, 1.05, weak, 'weak', 0); addShot(sc, L3, 9.2, 1.0, bodyT(sc, 0.3), 'body', 13);
    addShot(sc, R1, 4.6, 1.0, headT(2), 'body', 14); addShot(sc, R1, 10.2, 0.95, bodyT(sc, 0.66), 'body', 12);
    addShot(sc, R2, 0.9, 1.2, weak, 'weak', 0); addShot(sc, R2, 6.0, 1.0, bodyT(sc, 0.9), 'body', 13);
    addShot(sc, R3, 3.0, 1.1, bodyT(sc, 0.75), 'body', 11); addShot(sc, R3, 8.0, 1.0, headT(2), 'body', 14);
    sc.hud = (tl) => ({ hp: hpAt(tl) });
    sc.frame = (ctx, tl, red2) => {
      for (const m of mis) { const a = ageOf(tl, m[2] - 1.5, L); markerCircle(ctx, misX(m), st.gy(misX(m)), u * 1.35, a / 1.5, tl, red2); }
      markerStrip(ctx, emp.x0, emp.x1, st.gy, ageOf(tl, emp.t0, L) / 1.5, tl, red2, Math.max(5, r * 0.42));
      const R = sc.bossAt(tl), P = R.P;
      for (const H of R.heads) shadowOnRoof(ctx, sc, H.xf.o, 12 * H.xf.sc, 0.5);
      for (const m of mis) misShadow(ctx, sc, m, misX(m), tl);
      drawSerpent(ctx, P, HYDRA, R);
      for (const tk of sc.tanks) drawTankAt(ctx, sc, tk, tl);
      const H1 = R.heads[1], c = chargeAt(tl);
      if (c > 0.02) {
        empCharge(ctx, H1, c, tl, red2);
        if (tl > emp.t0 + 0.2 && tl < emp.t1) label(ctx, 'EMP', H1.x, H1.y - H1.hs * 30, Math.max(12, sc.px * 0.9), HY.cyanHot, 'center', 700);
      }
      const ea = ageOf(tl, emp.t1, L);
      if (ea < 0.9) empBlast(ctx, sc, H1, emp, ea, tl, red2);
      for (const tk of sc.tanks) for (const lk of tk.locks) {
        const a = ageOf(tl, lk[0], L), dur = lk[1] - lk[0];
        if (a < dur) { const g = tankGeom(sc, tk, tl); empLock(ctx, g.x, g.gy, r, 1 - a / dur, tl, red2); }
      }
      for (const m of mis) {
        misFly(ctx, sc, m, misX(m), tl, red2);
        const ia = ageOf(tl, m[2], L);
        if (m[4] && ia < 1.1) popNum(ctx, '-30', tankX(m[4], tl), st.gy(tankX(m[4], tl)) - r * 2.6, ia, sc.px * 0.9, '#ff8a8a');
      }
      drawShots(ctx, sc, tl);
      drawShotImpacts(ctx, sc, tl, sc.px);
    };
    return sc;
  }

  // ================================================================ view: minion (Spark Snake up close)
  function buildMinion(w, h, o) {
    const st0 = makeStage(w, h, o, 0.8), deck = st0.hasGaps ? Math.round(h * 0.84) : 0;
    const st = deck ? makeStage(w, h, {}, deck / h) : st0, L = 8;
    const u = Math.min(h * 0.36, w * 0.15), r = u / 1.59, ms = (0.95 * u) / SNK_H;
    const sc = { st, L, r, u, w, h, shots: [], salvos: [], tanks: [], shakes: [[4.85, 2]], deck };
    sc.calls = [{ a: 2.0, b: 3.6, text: 'ZAP' }];
    const T = mkTank(st, 0.8, -1, 'desert', SEAT[0], 0.9);
    sc.tanks = [T];
    T.hits.push([3.25, 0.1]);
    const xAt = (tl) => (tl < 1.7 ? lerp(w * 0.06, w * 0.38, easeOut(tl / 1.7)) : w * 0.38);
    const tDie = 4.85;
    addShot(sc, T, 4.3, 0.55, (tI) => ({ x: xAt(tI) + ms * 8, y: st.gy(xAt(tI)) - ms * 18 }), 'minion', 0);
    sc.frame = (ctx, tl, red) => {
      const x = xAt(tl), gy = st.gy(x);
      if (tl < tDie) {
        const rear = tl < 1.6 ? 0.3 : ease((tl - 1.6) / 0.8);
        const zap = env(tl, 2.85, 3.6, 0.25, 0.35);
        // it slithers in, rears, then turns its head toward the tank before it strikes
        const look = 0.3 * env(tl, 1.9, 4.6, 0.5, 0.4);
        const out = drawSnakeAt(ctx, x, gy, u, 1, tl, { rear: Math.max(0.3, rear), slither: tl < 1.7, lunge: zap, look, jaw: Math.max(zap, env(tl, 2.0, 2.6, 0.15, 0.2) * 0.6), charge: Math.max(zap, env(tl, 2.0, 2.6, 0.15, 0.2) * 0.5), travel: (x - w * 0.06) / ms, reduced: red });
        if (tl > 3.15 && tl < 3.5) {
          const tg = tankGeom(sc, T, tl);
          zapBolt(ctx, out.mouth.x, out.mouth.y, tg.x - r * 0.4, tg.gy - r * 0.9, tl * 9, 9, u * 0.12, 2.4, r * 1.5, 0.55);
        }
      }
      let words = null;
      if (tl >= tDie) {
        const a = tl - tDie;
        snakePop(ctx, x + ms * 6, gy - ms * 16, a, 31, ms, u);
        const cx = x + ms * 6, fade = tl > 7.45 ? 1 - (tl - 7.45) / 0.5 : 1, ca = a - 0.12, uc = r * (261 / 276);
        lootCrate(ctx, cx, gy, r, ca, fade, tl, red, cx, gy - ms * 16, u * 0.4);
        if (ca > 0.9 && fade > 0) { const ph = ((ca - 0.9) % 1.4) / 1.4; if (!red && ph < 0.25) star4(ctx, cx + uc * 0.95, gy - uc * 2.0, r * 0.45 * Math.sin((ph / 0.25) * Math.PI), r * 0.07, 'rgba(255,241,166,0.85)'); }
        words = () => {
          if (a < 1.2) popNum(ctx, 'MINION DOWN', cx, gy - uc * 2.9, a, sc.px * 0.9, HY.cyanHot);
          if (ca > 1.0 && ca < 2.2) popNum(ctx, 'SPECIAL AMMO', cx, gy - uc * 2.6, ca - 1.0, sc.px * 0.85, HY.core);
        };
      }
      drawTankAt(ctx, sc, T, tl);
      { const a = ageOf(tl, 3.25, L); if (a < 1.1) popNum(ctx, '-15', tankX(T, tl), st.gy(tankX(T, tl)) - r * 2.4, a, sc.px * 0.9, '#8afcff'); }
      drawShots(ctx, sc, tl);
      if (words) words();
    };
    return sc;
  }

  // ================================================================ view: mega (HYDRA OVERLORD + Laser Grid)
  // The same framing and scale as the end of the fusion (the Overlord is 8.0 tank heights, 2x size S),
  // on the same tall spire, so the fusion ends where this begins.
  // NEVER CROPPED (REVISION 2): at 8.0 tank heights the Overlord's full reach (its halo rises above its
  // body: OVER_REACH units, measured over the mega loop and the fusion's end) is more than the sky over the
  // arena's centre roof holds at the fight scale, so the camera EASES OUT: u (the tanks AND the Overlord)
  // shrinks until the reach fits under the top edge with a small margin, never below MEGA_U_MIN of the fight
  // scale (26 px tanks at 874x402) and never above it. Only if even that is not enough does the Overlord
  // alone ease down below 8.0u (never cropped). At 874x402: tanks 29.7 px, the Overlord 8.0u.
  const OVER_REACH = 228, MEGA_U_MIN = 0.8125;         // reach: 226 measured (mega loop t 7.55, the halo at the 2nd grid)
  function megaFrame(w, h, o) {
    const sc = scStage(w, h, o, 0.8, 1.3), u0 = sc.u, top = Math.max(6, h * 0.02);
    const kFit = (sc.G - top) / OVER_REACH;
    const u = clamp((kFit * OVER.top) / MEGA_TANKS, u0 * MEGA_U_MIN, u0);
    if (u < u0) { const f = u / u0; sc.u = u; sc.r = u / 1.59; sc.k *= f; sc.cam = mkCam(sc.bx, sc.G, sc.k); }
    sc.uFight = u0;
    sc.kOv = Math.max(0.6 * (MEGA_TANKS * u) / OVER.top, Math.min((MEGA_TANKS * u) / OVER.top, kFit));
    sc.megaTanks = (sc.kOv * OVER.top) / u;                 // the Overlord's body height in (this view's) tank heights
    sc.camOv = mkCam(sc.bx, sc.G, sc.kOv, { kRef: sc.k });
    const f = sc.k / sc.kOv;                                // Overlord units per hydra-L unit
    sc.spireOv = { h: SPIRE_TALL.h * f, arm: SPIRE_TALL.arm * f, base: SPIRE_TALL.base * f, cableY: SPIRE_TALL.cableY * f, needle: SPIRE_TALL.needle * f };
    return sc;
  }
  function buildMega(w, h, o) {
    const sc = megaFrame(w, h, o), L = 12, st = sc.st, u = sc.u, r = sc.r, red = sc.red, kOv = sc.kOv, bx = sc.bx, G = sc.G;
    sc.L = L;
    const T = [mkTank(st, 0.07, 1, 'olive', SEAT[0], 0.9), mkTank(st, 0.19, 1, 'gold', SEAT[2], 0.85), mkTank(st, 0.81, -1, 'midnight', SEAT[1], 0.9), mkTank(st, 0.93, -1, 'arctic', SEAT[3], 0.85)];
    sc.tanks = T;
    const grids = [[2.4, 3.9, 5.5, 1], [8.0, 9.5, 11.1, -1]];
    sc.calls = grids.map((gd) => ({ a: gd[0], b: gd[2], text: 'LASER GRID', sub: 'every beam shows a red line first' }));
    const sideIdx = GRID_SIDE;                         // the Laser Grid's eight side heads (one list, gridBeams')
    const beamX = (gi, j, tl) => {
      const gd = grids[gi], f = ease((tl - gd[1]) / (gd[2] - gd[1])), left = j < 4;
      const lane = j % 4;
      const start = left ? lerp(0.58, 0.96, lane / 3) : lerp(0.42, 0.04, lane / 3);
      return (start + gd[3] * (left ? 1 : -1) * -0.1 * clamp01(f)) * w;
    };
    const P0 = { x: bx, G, k: kOv, cam: sc.camOv, spire: sc.spireOv };
    const cabList = [cableDef(Object.assign({}, P0), OVER, -1, -10, h * 0.05), cableDef(Object.assign({}, P0), OVER, 1, w + 10, h * 0.05)];
    sc.bossAt = (tl) => {
      const P = overlordPose(bx, G, kOv, tl, red, 1, (P2) => {
        for (let gi = 0; gi < grids.length; gi++) {
          const gd = grids[gi], e = env(tl, gd[0], gd[2] + 0.3, 0.6, 0.4);
          if (e <= 0) continue;
          sideIdx.forEach((hi) => { P2.heads[hi].jaw = Math.max(P2.heads[hi].jaw || 0, e); P2.heads[hi].charge = e; P2.heads[hi].dp = (P2.heads[hi].dp || 0) + 0.4 * e; });
          P2.heads[4].charge = e * 0.6; P2.heads[4].jaw = e * 0.4;
        }
      });
      // it sways its whole crown slowly between attacks: a real 3D turn of nine heads
      P.yaw = 0.24 * Math.sin((TAU * tl) / L) * (1 - Math.max(...grids.map((gd) => env(tl, gd[0] - 0.4, gd[2] + 0.5, 0.5, 0.6))) * 0.8);
      P.cam = sc.camOv; P.spire = sc.spireOv; P.cables = cabList; P.cableFade = false;
      return rigOf(P, OVER);
    };
    addShot(sc, T[1], 1.2, 1.15, (tI) => sc.bossAt(tI).heads[4].core, 'weak', 0);
    addShot(sc, T[2], 6.4, 1.15, (tI) => { const R = sc.bossAt(tI); const p = R.samples[Math.floor(R.samples.length * 0.8)]; return { x: p.x, y: p.y }; }, 'body', 16);
    for (const gd of grids) sc.shakes.push([gd[1] + 0.05, 2]);
    const hitsOf = [];
    grids.forEach((gd, gi) => {
      for (const tk of T) {
        let hit = -1;
        for (let tt = gd[1]; tt < gd[2]; tt += 0.04) { for (let j = 0; j < 8; j++) if (Math.abs(beamX(gi, j, tt) - tk.x01 * w) < r * 1.1) { hit = tt; break; } if (hit > 0) break; }
        if (hit > 0) { tk.hits.push([hit, 0.15]); hitsOf.push([hit, tk]); }
      }
    });
    sc.frame = (ctx, tl, red2) => {
      const R = sc.bossAt(tl), P = R.P;
      grids.forEach((gd, gi) => {
        const ma = ageOf(tl, gd[0], L);
        if (ma < gd[1] - gd[0]) sideIdx.forEach((hi, j) => { const m = R.heads[hi].mouth, bxj = beamX(gi, j, gd[1]); markerLine(ctx, m.x, m.y, bxj, st.gy(bxj), ma / (gd[1] - gd[0]), tl, red2); });
      });
      drawOverlord(ctx, P);
      for (const tk of T) drawTankAt(ctx, sc, tk, tl);
      grids.forEach((gd, gi) => gridBeams(ctx, sc, R, gd, (j, tt) => beamX(gi, j, tt), tl, red2));
      for (const [ht, tk] of hitsOf) { const a = ageOf(tl, ht, L); if (a < 1.1) popNum(ctx, '-22', tankX(tk, tl), st.gy(tankX(tk, tl)) - r * 2.4, a, sc.px * 0.9, '#ff8a8a'); }
      drawShots(ctx, sc, tl);
      drawShotImpacts(ctx, sc, tl, sc.px);
    };
    return sc;
  }

  // ================================================================ view: turn (the 3D turn, slowly)
  // The hydra on its spire turns from facing LEFT to facing RIGHT and back. The coil twists round
  // the fixed spire (the bottom loop least), the near heads pass in front of the tower and the
  // far ones behind it, the hood narrows to its edge, highlights slide, the shadow stretches.
  // Slow and even: 5 s for each 148 degree turn on a smoothstep (top speed about 45 degrees a
  // second, mid-turn), a 1 s hold facing right, and 2 s facing left across the loop.
  const TURN_L = 13, TURN_Y = 1.3;
  const turnYaw = (tl) => (tl < 1.0 ? -TURN_Y : tl < 6.0 ? lerp(-TURN_Y, TURN_Y, ease((tl - 1.0) / 5.0)) : tl < 7.0 ? TURN_Y : tl < 12.0 ? lerp(TURN_Y, -TURN_Y, ease((tl - 7.0) / 5.0)) : -TURN_Y);
  function buildTurn(w, h, o) {
    const st = makeStage(w, h, o, 0.8), red = !!o.reduced, L = TURN_L;
    const u = Math.min(h * 0.132, w * 0.064), r = u / 1.59;             // 0.8x the old close-up tank (REVISION 2)
    const bx = w * 0.5, G = st.gy(bx), k = (S_TANKS * u * 1.0) / HYDRA.top;
    const sc = { st, L, r, u, w, h, shots: [], salvos: [], tanks: [], shakes: [], bx, G, k, red, cam: mkCam(bx, G, k) };
    sc.bossAt = (tl) => {
      const P = battleP(sc, tl, { hp: 1, yaw: turnYaw(tl), spire: SPIRE_CARD, neon: 1.1 });
      return rigOf(P, HYDRA);
    };
    // A closer, STILL camera (the arena's own, so the far city parallaxes against the roofs): the
    // hydra fills about two thirds of the frame so the owner can judge the turn. Nothing moves the
    // camera; only the boss turns.
    // (the boss is 4.0 of these tank heights at size S, so the zoom eases out to keep the same framing)
    const zT = clamp((h * 0.64) / (S_TANKS * u), 1, 1.75), bodyMid = G - (1.25 / 2.6) * S_TANKS * u;
    sc.camAt = () => ({ x: bx / w, y: bodyMid / h + 0.04 / zT, z: zT });
    sc.frame = (ctx, tl) => { const R = sc.bossAt(tl); drawSerpent(ctx, R.P, HYDRA, R); };
    sc.overlay = (ctx, tl) => {
      const y = turnYaw(tl), deg = Math.round((y * 180) / Math.PI);
      const moving = Math.abs(turnYaw(tl + 0.05) - y) > 0.002;
      const txt = moving ? (turnYaw(tl + 0.05) > y ? 'TURNING RIGHT' : 'TURNING LEFT') : y > 0 ? 'FACING RIGHT' : 'FACING LEFT';
      const px = Math.max(12, Math.min(18, h * 0.04));
      ctx.save(); ctx.font = '700 ' + px + 'px ' + FONT; const tw = ctx.measureText(txt + '   YAW +00').width;
      ctx.fillStyle = 'rgba(9,12,24,0.74)'; ctx.fillRect(bx - tw / 2 - px * 0.6, h - px * 2.3, tw + px * 1.2, px * 1.7); ctx.restore();
      label(ctx, txt + '   YAW ' + (deg > 0 ? '+' : '') + deg, bx, h - px * 1.45, px, '#eef2ff', 'center', 700);
    };
    return sc;
  }

  // ================================================================ view: damage (the four damage looks)
  const DMG_STAGES = [[1, '100%', 'CLEAN'], [0.6, '60%', 'DENTED, SPARKING'], [0.25, '25%', 'TORN OPEN, BURNING'], [0.08, '8%', 'CRITICAL']];
  function buildDamage(w, h, o) {
    const st0 = makeStage(w, h, o, 0.8), red = !!o.reduced, L = 8;
    const compact = h < 250, deckY = Math.round(h * (compact ? 0.8 : 0.76));
    const kW = (w / 4) * 0.86 / 150, kH = (deckY - h * (compact ? 0.2 : 0.2)) / 112;
    const k = Math.max(0.3, Math.min(kW, kH));
    const sc = { st: st0, L, r: 10, u: 10, w, h, shots: [], salvos: [], tanks: [], shakes: [], red, deckY, k };
    sc.frame = (ctx, tl, red2) => {
      ctx.fillStyle = 'rgba(6,8,16,0.86)'; ctx.fillRect(0, deckY, w, h - deckY);
      ctx.fillStyle = 'rgba(255,138,46,0.75)'; ctx.fillRect(0, deckY, w, 2);
      DMG_STAGES.forEach(([hp, pct, name], i) => {
        const x = (w * (i + 0.5)) / 4;
        // each one turns slowly back and forth, so its damage is seen to ride its parts in 3D
        const yaw = 0.3 * Math.sin(tl * 0.8 + i * 1.3) * (red2 ? 0.5 : 1) + (i % 2 ? -0.12 : 0.12);
        const P = { x, G: deckY, k, t: tl + i * 1.7, yaw, hp, reduced: red2, rig: true, spire: SPIRE_CARD, neon: 1, cam: mkCam(x, deckY, k) };
        P.stage = stageOf(hp);
        const R = rigOf(P, HYDRA);
        drawSerpent(ctx, P, HYDRA, R);
        const f1 = compact ? 13 : Math.max(14, Math.min(26, h * 0.055)), f2 = Math.max(12, Math.min(15, h * 0.032));
        if (compact) label(ctx, pct, x, deckY + (h - deckY) * 0.5, 13, '#eef2ff', 'center', 700);
        else {
          label(ctx, pct, x, deckY + f1 * 0.85, f1, i === 3 ? '#ff8a8a' : '#eef2ff', 'center', 700);
          label(ctx, name, x, deckY + f1 * 1.7 + f2 * 0.5, f2, '#c9d2ee', 'center', 600);
        }
      });
    };
    return sc;
  }

  // ================================================================ FUSION: HYDRA OVERLORD (0..6 s)
  // STORYBOARD (Neon Hydra keeps its OWN-KIND fusion: its spark snakes braid into new necks).
  // A pure function of time: every player sees the same frame in sync. Firing is paused.
  //
  //  0.00-0.80  THE CALL. Killcam letterbox slides in. The hydra rears on its spire: all three
  //             heads pitch up and roar, the cobra hood flares, the middle head's gold core
  //             swells. A ring of light climbs the mast to the antenna and a pulse rolls out
  //             across the sky (a horizontal ring seen in perspective). The camera dollies in
  //             to frame the upper body (to about 1.36x) and starts a slow orbit, a real 3D
  //             swing round the boss (up to 0.24 rad at mid-fusion): the boss turns in view while
  //             the far city parallaxes against the roofs (the arena's own camera, every plane
  //             by its depth). Caption: IT CALLS ITS SPARK SNAKES.
  //  0.80-4.40  THE BRAID. Twelve spark snakes stream in, in six pairs, from every depth: from far
  //             behind the skyline (tiny, then growing), sweeping in low over the roofs (their
  //             shadows run across the roofs), dropping from the sky, rising out of the streets
  //             and two that rush past right in front of the lens. Each pair converges on the
  //             spot where a new head will be, then the two bodies wind round each other into a
  //             double-helix neck that reaches back down to the collar; their tails plug in with
  //             a clamp ring, sparks and a puff of steam. The two snake heads twist together
  //             and swell into one new hydra head; its visor lights. Order: upper pair, wide
  //             pair, high-back pair (left/right alternating). Meanwhile the hydra watches each
  //             pair arrive (the middle head tracks it), its coil tightens and swells, the
  //             collar studs light one by one. Caption: THEY BRAID INTO SIX NEW NECKS.
  //  4.40-5.40  THE SURGE. A power surge races up the coil from the tail to all nine heads (the
  //             spine pulses run fast and hot), visors ignite in sequence, and the whole serpent
  //             GROWS to Overlord size: the coil winds a further half turn and thickens, the
  //             necks lengthen, the crown spreads. Twelve halo segments fly in from all round,
  //             tumbling in 3D, and lock into a ring behind the middle head that spins up.
  //             The camera pulls back to the fight framing while it grows, so the Overlord
  //             swells to fill the frame. A camera shake at the lock and at the peak (none
  //             when reduced).
  //  5.40-6.00  THE REVEAL. Nine heads fan out and roar together; the name card: MEGA badge +
  //             HYDRA OVERLORD + "nine heads  |  laser grid". The letterbox slides out, the
  //             camera settles where the mega view begins (so fusion -> mega is seamless).
  // REDUCED MOTION: same beats and timing; no shake, no camera orbit or dolly, no flashes (soft
  // glows only); the snakes glide in gently on smooth arcs (no lens fly-bys, no writhing); the
  // growth SWITCHES INSTANTLY at the surge beat (4.4 s): no scale-up, no crossfade, never both sizes.
  // Flashes: soft envelopes (>= 0.3 s ramps), so at most the surge reads as one; nothing to white.
  const FU_T = 6, FU_GROW_T = 4.4;                      // the fusion's length; the growth beat (surge)
  const scaleCF = (CF, f) => ({
    top: CF.top * f, coil: Object.fromEntries(Object.entries(CF.coil).map(([kk, v]) => [kk, kk === 'turns' ? v : v * f])), tail: CF.tail,
    heads: CF.heads.map((hd) => Object.assign({}, hd, { p: mul3(hd.p, f), hs: hd.hs * f })), neckW: CF.neckW.map((v) => v * f), collarR: CF.collarR * f,
  });
  const HYD_L = scaleCF(HYDRA, 1.3);                     // the hydra at size L in Overlord units
  // nine heads in the Overlord's order: its own three at 3/4/5, six braid heads waiting (scaled in)
  const HYD9 = Object.assign({}, HYD_L, { heads: OVER.heads.map((hd, i) => (i === 3 ? HYD_L.heads[0] : i === 4 ? HYD_L.heads[1] : i === 5 ? HYD_L.heads[2] : Object.assign({}, hd, { p: mul3(hd.p, 0.68), hs: hd.hs * 0.7 }))) });
  function blendCF(A, B, g) {
    const c = {}; for (const kk in A.coil) c[kk] = lerp(A.coil[kk], B.coil[kk], g);
    return {
      top: lerp(A.top, B.top, g), coil: c, tail: { len: lerp(A.tail.len, B.tail.len, g) },
      heads: A.heads.map((ha, i) => { const hb = B.heads[i]; return Object.assign({}, hb, { kind: hb.kind, braid: hb.braid, p: lerp3(ha.p, hb.p, g), hd: ha.hd + wrapA(hb.hd - ha.hd) * g, pitch: lerp(ha.pitch, hb.pitch, g), hs: lerp(ha.hs, hb.hs, g) }); }),
      neckW: [lerp(A.neckW[0], B.neckW[0], g), lerp(A.neckW[1], B.neckW[1], g)], collarR: lerp(A.collarR, B.collarR, g),
    };
  }
  // the six pairs: braid head index, start time, and the two snakes' origins (Overlord units, world)
  const FU_PAIRS = [
    { head: 2, t0: 0.78, from: [[-300, 190, -760], [-560, 46, 70]] },
    { head: 6, t0: 1.14, from: [[300, 210, -700], [150, 70, 340]] },
    { head: 1, t0: 1.5, from: [[-70, 560, -140], [-330, -170, 140]] },
    { head: 7, t0: 1.86, from: [[580, 96, -50], [330, -190, 90]] },
    { head: 0, t0: 2.22, from: [[-130, 330, -560], [-190, 96, 320]] },
    { head: 8, t0: 2.58, from: [[150, 600, -70], [400, 170, -760]] },
  ];
  // calm origins (reduced motion): nearer, never in front of the lens
  const FU_CALM = [[[-260, 120, -160], [-320, 40, 20]], [[260, 130, -150], [320, 60, 10]], [[-120, 260, -90], [-300, 10, -40]], [[300, 70, -60], [280, 10, 20]], [[-140, 220, -200], [-260, 90, -30]], [[140, 260, -80], [300, 140, -180]]];
  const FU_FLY = 0.95, FU_BRAID = 0.55, FU_MERGE = 0.3, FU_LEN = 0.3;
  const fuG = (t) => easeIO((t - 4.4) / 1.0);
  const fuPre = (t) => 0.12 * ease((t - 0.8) / 3.6);
  const fuOrbit = (t, red) => (red ? 0 : 0.24 * Math.sin((Math.PI * clamp(t, 0, FU_T)) / FU_T));
  const fuZoom = (t, red) => (red ? 1 : 1 + (0.3 * ease(t / 0.9) + 0.07 * ease((t - 1.0) / 3.2)) * (1 - easeIO((t - 4.25) / 1.35)));
  const FU_ZPK = 1.37;                                   // fuZoom's peak
  // the camera/stage for a frame size (cached)
  const FU_CACHE = new Map();
  function fuStage(w, h, o) {
    const key = w + 'x' + h + '|' + (o.reduced ? 1 : 0) + '|' + groundSig(o);
    let F = FU_CACHE.get(key);
    if (F) return F;
    F = megaFrame(w, h, o);
    F.tanks = [mkTank(F.st, 0.07, 1, 'olive', SEAT[0], 0.9), mkTank(F.st, 0.19, 1, 'gold', SEAT[2], 0.85), mkTank(F.st, 0.81, -1, 'midnight', SEAT[1], 0.9), mkTank(F.st, 0.93, -1, 'arctic', SEAT[3], 0.85)];
    F.tanks.forEach((tk) => { tk.idleAim = 62; });
    F.L = 8; F.shots = []; F.salvos = [];
    // REVISION 2: the boss is drawn bigger, so the dolly pushes in less: at its peak (1.37x before) the
    // braid fills the frame exactly as in the approved fusion, whose Overlord was 5.2 old tank heights
    // (old tank = fight u / 0.8) tall: peak = 1.37 x old Overlord px / today's (never below 1)
    const kOvOld = (5.2 * (F.uFight / 0.8)) / OVER.top;
    F.zoomK = clamp((FU_ZPK * (kOvOld / F.kOv) - 1) / (FU_ZPK - 1), 0, 1);
    const P0 = { x: F.bx, G: F.G, k: F.kOv, cam: F.camOv, spire: F.spireOv };
    F.cabs = [cableDef(P0, OVER, -1, -10, h * 0.05), cableDef(P0, OVER, 1, w + 10, h * 0.05)];
    settleTanks({ st: F.st, tanks: F.tanks, salvos: [], r: F.r });
    FU_CACHE.set(key, F); if (FU_CACHE.size > 8) FU_CACHE.delete(FU_CACHE.keys().next().value);
    return F;
  }
  // per-pair progress: fly 0..1, braid 0..1, merge 0..1
  function fuPair(p, t) {
    const a = t - p.t0;
    return { fly: clamp01(a / FU_FLY), braid: clamp01((a - FU_FLY) / FU_BRAID), merge: clamp01((a - FU_FLY - FU_BRAID) / FU_MERGE), on: a >= 0 };
  }
  // the pose of the fusing serpent at time t (Overlord units, camera with orbit)
  function fuPose(F, t, red, C) {
    const g = fuG(t), pre = fuPre(t);
    const CF = blendCF(HYD9, OVER, clamp01(pre + (1 - pre) * g));
    const call = env(t, 0.05, 1.0, 0.25, 0.35), roar = env(t, 5.4, 6.0, 0.12, 0.25);
    const P = overlordPose(F.bx, F.G, F.kOv, t - FU_T + (F.hold || 0), red, 1);
    P.cam = C; P.spire = F.spireOv; P.cables = F.cabs; P.cableFade = false; P.yaw = 0; P.neon = 1.15 + 0.5 * env(t, 4.4, 5.6, 0.2, 0.4);
    P.swell = 0.05 * env(t, 4.3, 5.5, 0.4, 0.6);
    P.flare = Math.max(call, roar);
    // which pair is arriving: the middle head tracks it
    let look = 0;
    for (const p of FU_PAIRS) { const q = fuPair(p, t); if (q.on && q.merge < 1) { const hx = OVER.heads[p.head].p[0]; look = lerp(look, clamp(hx / 70, -1, 1) * 0.5, 0.6); } }
    P.heads = P.heads.map((ov, i) => {
      const o2 = Object.assign({}, ov);
      const hd = OVER.heads[i];
      if (hd.braid) {
        const pr = FU_PAIRS.find((p) => p.head === i), q = fuPair(pr, t);
        o2.fade = q.merge <= 0 ? 0 : clamp01((q.merge - 0.25) / 0.5);
        o2.grow = lerp(0.55, 1, ease(q.merge));
        o2.visor = clamp01((q.merge - 0.5) / 0.4);
      } else {
        // the hydra's own three: rear and roar at the call, watch the arrivals, roar at the reveal
        o2.dp = (o2.dp || 0) - 0.38 * call - 0.2 * roar;
        o2.jaw = Math.max(call * 0.9, roar);
        o2.charge = Math.max(o2.jaw * 0.7, i === 4 ? 0.6 * call : 0);
        if (i === 4) o2.dhd = (o2.dhd || 0) - look;
        else o2.dhd = (o2.dhd || 0) + (i === 3 ? 1 : -1) * 0.15 * call;
      }
      if (hd.braid && t > 5.4) { o2.jaw = roar; o2.charge = roar * 0.7; o2.dp = (o2.dp || 0) - 0.2 * roar; }
      // the surge: visors light up in sequence (left to right)
      const sv = clamp01((t - 4.5 - i * 0.07) / 0.25);
      if (t > 4.4 && t < 5.4) o2.visor = Math.min(o2.visor == null ? 1 : o2.visor, 0.35 + 0.65 * sv);
      return o2;
    });
    return { P, CF, g };
  }
  // the braid strand point of pair head H, strand j, at f (0 root .. 1 head)
  function strandPt(R, H, f, j) {
    const [p0, p1, p2, p3] = neckCtl(R, H);
    const c = bez3(p0, p1, p2, p3, f), c2 = bez3(p0, p1, p2, p3, Math.min(1, f + 0.02)), c1 = bez3(p0, p1, p2, p3, Math.max(0, f - 0.02));
    const T = norm3(sub3(c2, c1));
    let N1 = cross3(T, [0, 1, 0]); if (Math.hypot(N1[0], N1[1], N1[2]) < 0.1) N1 = cross3(T, [1, 0, 0]); N1 = norm3(N1);
    const N2 = cross3(T, N1), nw = R.CF.neckW, w = lerp(nw[0], nw[1], f) * 1.05, rb = w * 0.3;
    const an = H.i * 0.9 + f * 2.4 * TAU + j * Math.PI;
    return { p: add3(c, add3(mul3(N1, Math.cos(an) * rb), mul3(N2, Math.sin(an) * rb))), w: w * 0.6, T, root: p0, tip: p3 };
  }
  // one spark snake of a pair at time t: flight -> braid -> merge
  function fuSnake(R, H, pr, j, t, red) {
    const q = fuPair(pr, t);
    if (!q.on || q.merge >= 0.85) return null;
    const from = red ? FU_CALM[FU_PAIRS.indexOf(pr)][j] : pr.from[j];
    const tip = strandPt(R, H, 1, j).p;
    const side = j ? 1 : -1;
    // a 3D arc: out of its origin, curving round (a different bend for each of the pair), into the tip
    const mid = add3(lerp3(from, tip, 0.55), [side * 60 * (red ? 0.4 : 1), 70 * (red ? 0.4 : 1), side * -40 * (red ? 0.3 : 1)]);
    const path = (u) => { u = clamp01(u); const a = lerp3(from, mid, u), b = lerp3(mid, tip, u); return lerp3(a, b, u); };
    const N = 22, pts = [], fe = red ? ease(q.fly) : easeOut(q.fly);
    const plen = Math.hypot(...sub3(mid, from)) + Math.hypot(...sub3(tip, mid)), LT = clamp(54 / (plen * 0.92), 0.04, 0.6);
    for (let i = 0; i <= N; i++) {
      const fi = i / N;
      const fp = path(fe - (1 - fi) * LT);
      const wr = red ? 0 : Math.sin(fi * 9 - t * 9) * 2.4 * (1 - fi) * (1 - q.braid);
      const tang = norm3(sub3(path(fe - (1 - fi) * LT + 0.01), fp));
      let sdv = cross3(tang, [0, 1, 0]); if (Math.hypot(sdv[0], sdv[1], sdv[2]) < 0.1) sdv = [1, 0, 0]; sdv = norm3(sdv);
      const flyP = add3(fp, mul3(sdv, wr)), flyW = lerp(3.4, 7.6, Math.min(1, fi * 1.4)) * 1.15;
      // braid: the head end settles first, the tail last; the tail reaches the collar root
      const bi = clamp01(q.braid * 1.7 - (1 - fi) * 0.7), be = ease(bi);
      const sp = strandPt(R, H, fi, j);
      pts.push({ p: lerp3(flyP, sp.p, be), w: lerp(flyW, sp.w, be) });
    }
    // the head: along the path while flying, then at the strand tip facing out along the neck
    const hS = pts[N].p, hdir = norm3(sub3(pts[N].p, pts[N - 1].p));
    const tipT = strandPt(R, H, 1, j).T;
    const mrg = ease(q.merge), dir = norm3(lerp3(hdir, tipT, ease(q.braid)));
    const headW = lerp3(hS, H.xf.o, mrg * 0.8);
    const fr = frame(headingOf(dir), -Math.asin(clamp(dir[1], -0.95, 0.95)) * 0.8);
    const alpha = ease(q.fly / 0.1) * (1 - clamp01((q.merge - 0.3) / 0.5));
    // a neon motion trail that follows the 3D flight path behind the tail (fades as it braids)
    const trail = [];
    if (q.braid < 0.35 && q.fly > 0.05) for (let j = 0; j <= 9; j++) trail.push(path(fe - LT - j * 0.03));
    return { pts, xf: XF(headW, fr, 0.72 * 1.15 * (1 - 0.3 * mrg)), sc: 1.15, jaw: 0.3 + 0.4 * env(q.fly, 0.7, 1, 0.2, 0.1), charge: 0.4, fly: true, alpha, q, trail, trailA: (1 - q.braid / 0.35) * (red ? 0.4 : 0.75) };
  }
  // draw the fusing serpent + its snakes for time t into ctx (camera C)
  function fuBoss(ctx, F, t, red, C, forceG) {
    const { P, CF } = (() => {
      if (forceG == null) return fuPose(F, t, red, C);
      const r2 = fuPose(F, t, red, C); r2.CF = blendCF(HYD9, OVER, forceG); return r2;
    })();
    const R = rigOf(P, CF);
    // halo: segments fly in 4.85-5.35 and lock; the ring lights after
    const haloOn = t >= 4.75;
    const asm = (q, Hf, rot) => {
      const t0 = 4.8 + q * 0.035, e = clamp01((t - t0) / 0.42);
      if (t < t0) return false;
      const slot = haloSegXF(Hf, q, rot);
      if (e >= 1) return Object.assign(slot, { lit: clamp01((t - t0 - 0.42) / 0.3) });
      const dirq = norm3([Math.cos(q * 2.4) * 1.0, 0.4 + 0.6 * hash(q * 3.1), Math.sin(q * 2.4) * 1.2]);
      const start = add3(Hf.ctr, mul3(dirq, Hf.R * (red ? 1.6 : 3.4)));
      const slotC = add3(Hf.ctr, mul3(slot.a, Hf.R * 0.93));
      const ee = red ? ease(e) : easeOut(e), cNow = lerp3(start, slotC, ee);
      const ax = norm3([hash(q + 1) - 0.5, hash(q + 2) - 0.5, hash(q + 3) - 0.5]), an = (1 - ee) * (red ? 0.5 : 3.2) * Math.PI;
      const A = rotAx(slot.a, ax, an), B = rotAx(slot.b, ax, an), N = rotAx(slot.c, ax, an);
      return { o: sub3(cNow, mul3(A, Hf.R * 0.93)), a: A, b: B, c: N, sc: Hf.R, lit: 0 };
    };
    const extra = (C2, R2) => {
      const out = [];
      if (haloOn) { const Hf = haloFrame(R2); out.push({ zk: pjw(C2, Hf.ctr).zk, fn: () => drawHalo(ctx, C2, R2, t - FU_T, red, { asm, on: clamp01((t - 5.25) / 0.4) }) }); }
      // the snakes, each at its own depth (they pass in front of and behind the body)
      for (const pr of FU_PAIRS) {
        const H = R2.heads[pr.head];
        for (let j = 0; j < 2; j++) {
          const S = fuSnake(R2, H, pr, j, t, red);
          if (!S || S.alpha <= 0.01) continue;
          const hp = pjw(C2, S.xf.o);
          out.push({ zk: hp.zk, fn: () => {
            if (S.q.braid < 0.3) { const m = S.pts[(S.pts.length / 2) | 0].p; shadowAt(ctx, C2, F, m, 18, 0.32 * S.alpha); }
            if (S.trail.length > 1) {
              // a tapered streak: three nested strokes (wide + faint over the whole trail, narrow + bright near the tail)
              ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
              const tp = S.trail.map((w3) => pjw(C2, w3)), ws = 5 * C2.k * tp[0].s;
              for (const [n, a, wm, col] of [[tp.length, 0.28, 1, HY.cyan], [6, 0.45, 0.62, HY.cyan], [3, 0.7, 0.34, HY.cyanHot]]) {
                ctx.beginPath(); ctx.moveTo(tp[0].x, tp[0].y); for (let j = 1; j < Math.min(n, tp.length); j++) ctx.lineTo(tp[j].x, tp[j].y);
                ctx.globalAlpha = S.alpha * S.trailA * a; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, ws * wm); ctx.stroke();
              }
              ctx.restore();
            }
            drawSnake3(ctx, C2, S, { t, reduced: red, alpha: S.alpha, shadow: false, calmArc: true });
          } });
        }
        // the lock at the root: a clamp ring closing round the new neck, sparks, a puff of steam
        const q = fuPair(pr, t), la = t - (pr.t0 + FU_FLY + FU_BRAID * 0.95);
        if (q.on && la > -0.05 && la < 0.7) {
          const sp = strandPt(R2, H, 0.02, 0), c0 = sp.root, T = sp.T;
          let N1 = cross3(T, [0, 1, 0]); if (Math.hypot(N1[0], N1[1], N1[2]) < 0.1) N1 = [1, 0, 0]; N1 = norm3(N1); const N2 = cross3(T, N1);
          const rr = R2.CF.neckW[0] * (0.9 + 0.8 * (1 - easeOut(clamp01(la / 0.22))));
          out.push({ zk: pjw(C2, c0).zk + 1, fn: () => {
            const pts = []; for (let i = 0; i <= 24; i++) { const an = (i / 24) * TAU; const p = pjw(C2, add3(c0, add3(mul3(N1, Math.cos(an) * rr), mul3(N2, Math.sin(an) * rr)))); pts.push(p.x, p.y); }
            const a = clamp01(1 - la / 0.7);
            ctx.save(); ctx.lineJoin = 'round';
            ctx.globalAlpha = a; stroke(ctx, HY.rim, Math.max(2, C2.k * 2.4), pts); stroke(ctx, '#ffd86a', Math.max(1.2, C2.k * 1.3), pts);
            ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = a * 0.5; stroke(ctx, HY.cyan, Math.max(3, C2.k * 4), pts);
            ctx.restore();
            const pc = pjw(C2, c0);
            glow(ctx, pc.x, pc.y, rr * C2.k * 2.2, CYAN, (red ? 0.2 : 0.32) * env(la, 0, 0.7, 0.25, 0.4));
            if (!red && la > 0) burst(ctx, pc.x, pc.y, la, pr.head * 13, nq(10, FQ), { a0: -2.9, a1: -0.25, sp: 80 * C2.k, life: 0.5, g: 260 * C2.k, cols: [HY.cyanHot, '#ffd86a', HY.pinkHot], shape: 'spark', size: 2 });
            for (let k2 = 0, nP = nq(2, FQ); k2 < nP; k2++) { const ph = clamp01((la - 0.05 * k2) / 0.65); if (ph > 0 && ph < 1) puff(ctx, pc.x + (k2 - 0.5) * rr * C2.k, pc.y - ph * 18 * C2.k, (2 + ph * 7) * C2.k, pr.head + k2, (1 - ph) * 0.5, false); }
          } });
        }
        // the merge: a soft glow where two snake heads become one (slow, never a flash)
        if (q.merge > 0 && q.merge < 1) { const hp = pjw(C2, H.xf.o); out.push({ zk: hp.zk + 2, fn: () => glow(ctx, hp.x, hp.y, 16 * H.xf.sc * C2.k * hp.s, CYAN, (red ? 0.18 : 0.3) * Math.sin(Math.PI * q.merge)) }); }
      }
      return out;
    };
    // the surge: hot pulses race up the coil and every neck
    const surge = env(t, 4.4, 5.5, 0.15, 0.4);
    drawSerpent(ctx, P, CF, R, {
      crown: (cx, C2, R2) => { if (t > 4.9) { cx.save(); cx.globalAlpha = clamp01((t - 4.9) / 0.4); crownTrim(cx, C2, R2); cx.restore(); } },
      extraItems: extra, noDamage: true, pulseSpeed: 1 + 4 * surge, pulseCol: surge > 0.05 ? '#ffe2f6' : null,
      headStyle: (H) => (H.braid ? { neckFrac: H.fade > 0 || fuPair(FU_PAIRS.find((p) => p.head === H.i), t).merge > 0 ? 1 : 0 } : null),
    });
    return { P, R };
  }
  function shadowAt(ctx, C, F, w, rad, a0) {
    const q = pj(C, w[0] + Math.max(0, w[1]) * 0.42, 0, w[2] - Math.max(0, w[1]) * 0.2, {});
    if (F.st.raw && !isFinite(F.st.raw(q.x))) return;
    const gy = F.st.gy(q.x), Yg = (C.G - gy) / C.k, hgt = Math.max(0, w[1] - Yg);
    if (hgt > 240) return;
    airShadow(ctx, C, w[0], hgt, w[2], rad, a0, gy);
  }
  // the call: a ring of light climbs the mast, then a pulse rolls out across the sky
  function fuCall(ctx, C, F, t, red) {
    const sp = F.spireOv, topY = sp.h + (sp.needle || 0);
    const a = clamp01((t - 0.12) / 0.6);
    if (t > 0.12 && t < 0.85) {
      const y = lerp(8, topY, easeIO(a)), rr = sp.base * 0.5 * lerp(1, 0.4, a) + 3;
      const pts = []; for (let i = 0; i <= 28; i++) { const an = (i / 28) * TAU; const p = pjw(C, [Math.cos(an) * rr, y, Math.sin(an) * rr]); pts.push(p.x, p.y); }
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.9; stroke(ctx, HY.cyanHot, Math.max(1.5, C.k * 1.4), pts); ctx.globalAlpha = 0.35; stroke(ctx, HY.cyan, Math.max(4, C.k * 5), pts); ctx.restore();
      const c = pjw(C, [0, y, 0]); glow(ctx, c.x, c.y, 14 * C.k, CYAN, 0.35);
    }
    for (const [d0, col] of [[0.7, CYAN], [1.3, PINK]]) {
      const b = (t - d0) / 1.1;
      if (b <= 0 || b >= 1) continue;
      const rr = lerp(8, 520, easeOut(b)), al = (1 - b) * Math.min(1, b * 5) * (red ? 0.28 : 0.4);
      const pts = []; for (let i = 0; i <= 64; i++) { const an = (i / 64) * TAU; const p = pjw(C, [Math.cos(an) * rr, topY, Math.sin(an) * rr]); pts.push(p.x, p.y); }
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = al; stroke(ctx, col + '1)', Math.max(1.5, C.k * 1.6), pts); ctx.globalAlpha = al * 0.3; stroke(ctx, col + '1)', Math.max(5, C.k * 6), pts); ctx.restore();
    }
  }
  // killcam letterbox + captions + the name card
  // (P9) the letterbox's slide at fusion time t (0..1): in over 0.5 s, out over 5.6-6.0 s
  const fuLb = (t) => { const inn = easeOut(t / 0.5), out = 1 - ease((t - 5.6) / 0.4); return Math.min(inn, out); };
  function fusionLetterbox(t) { const lb = fuLb(clamp(+t || 0, 0, FU_T)); return lb > 0.002 ? lb * 0.85 : 0; }
  function fuOverlay(ctx, w, h, t, red) {
    const bh = Math.max(18, Math.round(h * 0.085));
    const lb = fuLb(t);
    if (lb > 0.002) {
      const y = bh * lb;
      ctx.fillStyle = '#05060c'; ctx.fillRect(0, 0, w, y); ctx.fillRect(0, h - y, w, y);
      ctx.fillStyle = 'rgba(201,166,255,0.7)'; ctx.fillRect(0, y - 1, w, 1); ctx.fillRect(0, h - y, w, 1);
      const fs = Math.max(12, Math.min(15, bh * 0.5));
      ctx.save(); ctx.globalAlpha = clamp01((lb - 0.55) / 0.4); ctx.textBaseline = 'middle';
      ctx.font = '700 ' + fs + 'px ' + FONT; ctx.fillStyle = '#c9a6ff'; ctx.textAlign = 'left'; ctx.fillText('MEGA FUSION', Math.max(10, w * 0.02), y - bh / 2);
      ctx.textAlign = 'right'; ctx.fillStyle = '#c9d2ee'; ctx.fillText('FIRING PAUSED', w - Math.max(10, w * 0.02), y - bh / 2);
      // the 6 s pause, as a thin bar under the caption
      const bw = Math.min(160, w * 0.24), bx = w - Math.max(10, w * 0.02) - bw;
      ctx.fillStyle = 'rgba(255,255,255,0.14)'; ctx.fillRect(bx, y - 4, bw, 2); ctx.fillStyle = '#c9a6ff'; ctx.fillRect(bx, y - 4, bw * clamp01(t / FU_T), 2);
      // the beat caption in the lower bar
      const caps = [[0.35, 2.0, 'IT CALLS ITS SPARK SNAKES'], [2.2, 4.25, 'THEY BRAID INTO SIX NEW NECKS'], [4.4, 5.3, 'POWER SURGE']];
      for (const [a, b, txt] of caps) { const al = env(t, a, b, 0.25, 0.25); if (al > 0.01) { ctx.globalAlpha = al * clamp01((lb - 0.55) / 0.4); ctx.textAlign = 'center'; ctx.fillStyle = '#eef2ff'; ctx.font = '700 ' + fs + 'px ' + FONT; ctx.fillText(txt, w / 2, h - y + bh / 2); } }
      ctx.restore();
    }
    // the name card
    const nc = env(t, 5.3, 6.6, 0.3, 0.5);
    if (nc > 0.01) {
      const f1 = Math.max(16, Math.min(34, h * 0.075)), f2 = Math.max(12, Math.min(15, h * 0.034)), fb = Math.max(12, f1 * 0.48);
      const cy = h - bh - f1 * 1.9;
      ctx.save(); ctx.globalAlpha = nc; ctx.textBaseline = 'middle';
      if (!red) ctx.translate(0, (1 - ease(nc * 1.6)) * f1 * 0.4);
      ctx.font = '700 ' + f1 + 'px ' + FONT;
      try { ctx.letterSpacing = Math.round(f1 * 0.08) + 'px'; } catch (e) { /* older canvas */ }
      const name = 'HYDRA OVERLORD', tw = ctx.measureText(name).width;
      ctx.font = '700 ' + fb + 'px ' + FONT; const bw = ctx.measureText('MEGA').width + fb * 0.9;
      const total = bw + f1 * 0.4 + tw, x0 = w / 2 - total / 2;
      ctx.fillStyle = 'rgba(8,9,22,0.72)'; ctx.fillRect(x0 - f1 * 0.5, cy - f1 * 0.75, total + f1, f1 * 1.5 + f2 * 1.4);
      ctx.fillStyle = '#c9a6ff'; ctx.fillRect(x0, cy - fb * 0.68, bw, fb * 1.36);
      ctx.fillStyle = '#140a24'; ctx.textAlign = 'left'; ctx.fillText('MEGA', x0 + fb * 0.45, cy + 0.5);
      ctx.font = '700 ' + f1 + 'px ' + FONT; ctx.fillStyle = '#f2ecff'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, f1 * 0.12); ctx.strokeStyle = 'rgba(8,10,20,0.85)';
      ctx.strokeText(name, x0 + bw + f1 * 0.4, cy + 1); ctx.fillText(name, x0 + bw + f1 * 0.4, cy + 1);
      try { ctx.letterSpacing = '0px'; } catch (e) { /* older canvas */ }
      ctx.font = '600 ' + f2 + 'px ' + FONT; ctx.fillStyle = '#c9d2ee'; ctx.textAlign = 'center';
      ctx.fillText('NINE HEADS  |  NEW WEAPON: LASER GRID', w / 2, cy + f1 * 0.75 + f2 * 0.6);
      ctx.restore();
    }
  }
  // fusion(ctx, w, h, t, o): one frame of the 6 s fusion (t clamped to 0..6), a full cinematic frame
  // including the arena (o.backdrop), the tanks, letterbox, captions and name card.
  // (Plan C task C10, ruling C10-N12) the fusion's detail level while it draws: qOf(o) (o.cine, else o.quality)
  let FQ = 2;
  function fusion(ctx, w, h, t, o) {
    o = o || {};
    const red = !!(o.reduced || o.reducedMotion);
    w = Math.max(40, w || 0); h = Math.max(20, h || 0); t = clamp(+t || 0, 0, FU_T);
    const was = CALM, fq0 = FQ; CALM = red; FQ = qOf(o);
    const F = fuStage(w, h, Object.assign({}, o, { reduced: red }));
    F.hold = Math.max(0, +o.hold || 0);
    STG = F.st;
    let playErr = null;                                  // (P9) an error from the game's drawPlay, re-thrown after the frame
    try {
      ctx.save();
      // THE CAMERA. A dolly in on the call (to about 1.36x, framing the upper body), a slow push and a
      // real 3D orbit (the boss's own 3D camera swings round it, up to 0.24 rad) through the braid,
      // then a pull back to the fight framing as the surge makes it grow, so the Overlord swells to
      // fill the frame it ends in (the mega view's). Parallax: with o.arenaCam the ARENA's camera
      // moves every background plane by its own depth (the sky stays, the far towers barely move,
      // the roofs move most); without it the backdrop moves as one layer under the roofs' camera
      // (aligned, while the 3D orbit still turns the boss). Reduced motion: a still camera.
      const orb = fuOrbit(t, red), z = 1 + (fuZoom(t, red) - 1) * F.zoomK, g0 = fuG(t);
      const ax = F.bx, ay = F.G;
      const focusY = ay - lerp(HYD_L.top * 0.6, OVER.top * 0.5, g0) * F.kOv;
      // (P9) game mode: the arena's own camera always, an explicit centred one where Reduced motion hands none
      const game = o.game === true;
      const cam = red ? (game ? { x: 0.5, y: 0.5, z: 1 } : null) : { x: ax / w - orb * 0.1, y: lerp(0.5, focusY / h, clamp01((z - 1) / Math.max(1e-6, 0.12 * F.zoomK))), z };
      let sh = [0, 0];
      if (!red) { for (const [t0, m] of [[4.47, 2.6], [5.28, 3]]) { const a = t - t0; if (a > 0 && a < 0.35) { const kk = m * (1 - a / 0.35); sh[0] += Math.sin(a * 83 + t0) * kk; sh[1] += Math.cos(a * 71 + t0 * 2) * kk; } } }
      ctx.save(); ctx.translate(sh[0], sh[1]);
      const Tc = backdropCam(ctx, w, h, t, game ? Object.assign({}, o, { arenaCam: true }) : o, cam, { view: 'fusion', reduced: red }, F.st);
      ctx.restore();
      // the play plane: the tanks and the serpent, under the roofs' transform
      ctx.save(); ctx.translate(sh[0], sh[1]);
      if (Tc) ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]);
      // (P9) game mode: the game draws its terrain and tanks here instead, under this same play-plane transform
      // (the backdrop's base moved by the shake, then WB_ARENA_CAM.xf of the camera the backdrop was handed)
      if (game) {
        if (typeof o.drawPlay === 'function') {
          ctx.save();
          try { o.drawPlay(ctx, Tc ? camClampH(cam) : { x: 0.5, y: 0.5, z: 1 }, { w, h, r: F.r }); } catch (e) { if (!playErr) playErr = e; }
          finally { ctx.restore(); }
        }
      } else for (const tk of F.tanks) drawTankAt(ctx, F, tk, 0);
      const C = mkCam(F.bx, F.G, F.kOv, { kRef: F.k, orbit: orb });
      fuCall(ctx, C, F, t, red);
      // reduced motion (owner, REVISION 2): the growth SWITCHES INSTANTLY at its beat (the surge, 4.4 s):
      // one frame the nine-headed hydra, the next the finished Overlord at full size. No scale-up and no
      // crossfade (never both sizes on screen); the surge pulses, visors and halo then play on the Overlord.
      if (red && t >= FU_GROW_T) fuBoss(ctx, F, t, red, C, 1);
      else fuBoss(ctx, F, t, red, C);
      // the surge peak: one soft bloom on the collar (never white)
      const pk = env(t, 4.95, 5.6, 0.3, 0.35);
      if (pk > 0.01) { const R0 = pjw(C, [0, 120, 20]); glow(ctx, R0.x, R0.y, F.kOv * 150, PINK, (red ? 0.14 : 0.3) * pk); }
      ctx.restore();
      if (!game) fuOverlay(ctx, w, h, t, red);            // (P9) game mode: the game draws its own bars (fusionLetterbox)
      ctx.restore();
    } finally { CALM = was; FQ = fq0; STG = null; }
    if (playErr) throw playErr;
  }

  // ================================================================ public draw (roster cards, sizes, minion, mega)
  const SPIRE_CARD = { h: 66, arm: 0, base: 20, cableY: 0, needle: 12 };
  // QA pose probe and pass-through (Plan P task P2; both off unless a QA page asks for them). The scenes
  // build their own body poses P (battleP and overlordPose, the heads aimed by applyAim, the cable run) and
  // draw them with drawSerpent and drawOverlord, never through draw(). So the probe records a draw-shaped s
  // that carries the pose itself as s.pose, with the u and size that give the pose its own scale k, and
  // draw(ctx, s) (drawMega for the Overlord) then draws that pose exactly as the scene drew it. s.x,
  // s.groundY, s.u and s.size still place and scale the pose about its ground point as in any draw call,
  // so a QA check can draw a scene pose at sizes S, M and L. No approved caller passes s.pose.
  function poseS(P, mega) {
    const s = { t: P.t, x: P.x, groundY: P.G, u: mega ? (P.k * OVER.top) / MEGA_TANKS : (P.k * HYDRA.top) / (S_TANKS * SIZE_MUL.M),
      face: (P.yaw || 0) < 0 ? -1 : 1, yaw: P.yaw || 0, phase: P.phase, act: P.act, hp: P.hp, reduced: !!P.reduced, pose: P };
    if (!mega) s.size = 'M';
    return s;
  }
  // ======================================================================================
  // THE BONE PASS (Plan C task C10, edit e; rulings C9-F4, C10-N4, C10-N13 1.8, A4, A5, A10, C10-N16). With s.pose
  // (the QA pass-through above; the game's s.game pose, gameS) draw and drawMega answer a bone pass instead of
  // drawing the body when s.qaPart or s.qaBone is set; the scene path draws as before.
  //   s.qaPart 'body' | 'headL' | 'headM' | 'headR': only that part's bones (the part a bone id starts with:
  //     public/wb/boss-script.js BONES.hydra) under the inverse of the part's C9-F4 frame (boss-script.js derive:
  //     translate by -joint, rotate by -rot, scale by 1 / scale), or where it stands with s.qaWorld (the c10
  //     coverage case); answers { qa: the frame {x, y, rot, scale}, near }.
  //   s.qaBone: a bone id, drawn alone on ctx, or {boneId: ctx2d}, each bone named drawn on its own context from
  //     one evaluation of the rig (the others drawn nowhere), in the world; answers { qa: {boneId: {m, w: null,
  //     box}} (one id: its frame, or null when nothing of it is drawn), cam: {ox, oy, D, mn: 0.2, kz: 1}, near }.
  // A bone's pixels are its pieces' silhouettes, flat and opaque (a hit volume is what a shell can strike): the
  // coil's 42 tube pieces (body_tube00 at the tail tip: samples 2j to 2j + 2 of the 85, the outline strip
  // tubePiece fills and the cross-section discs at its ends, qaDisc's), the collar ring (body_collar), each
  // head's skull (its fangs, and its crest fins or its hood and horns ride it), its jaw (the upper fangs and the
  // open throat ride it) and its neck's four pieces n0-n3
  // (the neck's samples in quarters, both strands of a braided one; a flying head's stump), the right head's
  // snapped fin (headR_finBroken: the base form from stage 2; the Overlord's head 2's rides its skull) and the
  // halo's twelve segments (body_halo). Never a bone's: the glows, the thrusters, the weak spot's glint and
  // brackets, the visor light, tethers, damage smoke, fires and sparks, the spire, its pad, the cables, the crown's
  // trim, the halo's inner ring and gems, the neck fins and the stump's cap. Every head is drawn whole at every
  // size (the far-head detail cut, H.hs < 1.05, never applies at the world's scale). m is the row-major 3 x 4
  // matrix from the bone's local frame (world units at w = 1) to the camera's (X, Y, Z): X and Y the drawn offset
  // from (ox, oy) in world units at w = 1, Z the depth (the camera's cz) in world units, the perspective
  // w = D / max(0.2 D, D - Z) (pj's s); a rigid bone's local axes are its frame's unit axes, a stretched one's (a
  // tube or neck piece: x along it from its first sample, z level across it, y = z x x) are scaled by its length
  // and width over the rest pose's (qaRest). box [x0, y0, z0, x1, y1, z1] is the bone-local bounds of its mesh
  // vertices and its tube samples' centres +- their drawn radius, with 2 world units of slack, and of nothing
  // else (ruling C10-N16 (3)).
  // ======================================================================================
  const QA_U = [0, 0.25, 0.5, 0.75, 1], QA_NECK = { 16: [0, 4, 8, 12, 16], 18: [0, 5, 9, 14, 18] };
  const QA_PARTS = ['body', 'headL', 'headM', 'headR'];
  const qaNeckW = (CF, H, u) => { const m = H.braid && !H.off ? 1.05 : 1; return lerp(CF.neckW[0] * m, CF.neckW[1] * m, u); };
  // the rest pose the stretched pieces are measured from: the body at its world origin, at t 0, unturned, every
  // head home (boss-script.js restOf, the same pose)
  const QA_REST = new Map();
  function qaRest(CF) {
    if (QA_REST.has(CF)) return QA_REST.get(CF);
    const P = { x: 0, G: 0, k: 1, t: 0, yaw: 0, reduced: false, blend: 0, cab: null, heads: [] }, R = rigOf(P, CF), S = R.samples;
    const tube = [];
    for (let j = 0; j < 42; j++) { const a = S[2 * j], b = S[2 * j + 2]; tube.push({ L: Math.hypot(b.X - a.X, b.Y - a.Y, b.Z - a.Z), w: S[2 * j + 1].w }); }
    const necks = R.heads.map((H) => {
      const c = neckCtl(R, H);
      return [0, 1, 2, 3].map((j) => { const a = bez3(c[0], c[1], c[2], c[3], QA_U[j]), b = bez3(c[0], c[1], c[2], c[3], QA_U[j + 1]); return { L: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), w: qaNeckW(CF, H, (QA_U[j] + QA_U[j + 1]) / 2) }; });
    });
    const out = { tube, necks };
    QA_REST.set(CF, out);
    return out;
  }
  // a stretched piece's frame from design point a to b (rest length Lr, width ratio sw): {O, A, B, N}, design
  // units a local unit times K
  function qaStretch(a, b, Lr, sw) {
    const d = sub3(b, a), L = Math.hypot(d[0], d[1], d[2]), X = norm3(d);
    let Z = cross3(X, [0, 1, 0]);
    if (Math.hypot(Z[0], Z[1], Z[2]) < 0.1) Z = cross3(X, [1, 0, 0]);
    Z = norm3(Z);
    return { O: a, A: mul3(X, L / Lr), B: mul3(cross3(Z, X), sw), N: mul3(Z, sw) };
  }
  const qaRigid = (xf) => ({ O: xf.o, A: xf.a, B: xf.b, N: xf.c });
  // a tube's silhouette per sample, as tubePrep has it (its edge direction e, its radius r in px), its light left out;
  // and, for a piece's ends, its 3D tangent t (design units, from the same neighbours) and its px a design unit
  function qaPrep(pts, k) {
    const n = pts.length;
    let pex = 1, pey = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      let tx = b.cx - a.cx, ty = b.cy - a.cy; const tz = b.cz - a.cz, tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl;
      let ex = ty, ey = -tx; const el = Math.hypot(ex, ey);
      if (el < 1e-3) { ex = pex; ey = pey; } else { ex /= el; ey /= el; }
      pex = ex; pey = ey;
      p.qex = ex; p.qey = ey; p.qr = Math.max(0.6, p.w * 0.5 * k * p.s);
      p.qt = norm3([b.X - a.X, b.Y - a.Y, b.Z - a.Z]); p.qk = k * p.s;
    }
    return pts;
  }
  // A tube piece's end: its cross-section, the disc square to its 3D tangent at the strip's drawn radius,
  // projected point by point. The art's strips end square to the screen, so a piece that turns into the depth
  // would show the shell a shorter piece than its own 3D length (what the strip leaves out at one end its
  // neighbour draws); with its two end discs the piece's pixels are the silhouette of its own 3D length, the
  // same piece in its frame whichever way it turns (ruling C10-N17 (2)). The discs fall inside the tube the art
  // draws, but at the free ends (the tail tip's 0.3 width, the rise's end inside the collar).
  function qaDisc(g, C, p, rim, X, Y) {
    const t = p.qt, e1 = norm3(cross3(t, Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), e2 = cross3(t, e1), rho = (p.qr + rim) / p.qk;
    g.beginPath();
    for (let q = 0; q < 24; q++) {
      const an = (q / 24) * TAU, ca = Math.cos(an) * rho, sa = Math.sin(an) * rho;
      const w = pjw(C, [p.X + e1[0] * ca + e2[0] * sa, p.Y + e1[1] * ca + e2[1] * sa, p.Z + e1[2] * ca + e2[2] * sa]);
      q ? g.lineTo(X(w.x), Y(w.y)) : g.moveTo(X(w.x), Y(w.y));
    }
    g.closePath(); g.fill();
  }
  function qaPose(ctx, s, Q, mega, x, G, fe) {
    const CF = mega ? OVER : HYDRA, P = copyPose(Q), R = rigOf(P, CF), C = R.C3, k = P.k, rest = qaRest(CF);
    const stage = stageOf(P.hp == null ? 1 : P.hp), red = !!P.reduced, t = P.t, yaw = P.yaw || 0, K = fe * C.k;
    // P's px to the drawn px: drawPose's transform about the ground point
    const X = (v) => x + fe * (v - Q.x), Y = (v) => G + fe * (v - Q.G);
    const tubeRim = Math.max(1, C.k * 0.9), B = {};
    const bone = (id, fr) => (B[id] = { fr, items: [] });
    const mesh = (b, part, xf, rimPx) => b.items.push({ mesh: part, xf, rim: rimPx == null ? Math.max(0.8, xf.sc * C.k * 0.55) : rimPx });
    // the coil (bodySamples' 85 samples) and the collar ring
    const S = qaPrep(R.samples, k);
    for (let j = 0; j < 42; j++) {
      const a = S[2 * j], b = S[2 * j + 2];
      bone('body_tube' + String(j).padStart(2, '0'), qaStretch([a.X, a.Y, a.Z], [b.X, b.Y, b.Z], rest.tube[j].L, S[2 * j + 1].w / rest.tube[j].w)).items.push({ tube: S, i0: 2 * j, i1: 2 * j + 2 });
    }
    const colFr = { F: [Math.cos(-yaw), 0, Math.sin(-yaw)], U: [0, 1, 0], L: [0, 0, 0] }; colFr.L = cross3(colFr.F, colFr.U);
    const colXF = XF(add3(R.C.w, [0, 0.6, 0]), colFr, CF.collarR);
    mesh(bone('body_collar', qaRigid(colXF)), PART.collar, colXF, Math.max(1, k * 0.8));
    // the heads, their jaws and necks (drawHead, drawSerpent's necks)
    const names = mega ? ['body_h0', 'body_h1', 'body_h2', 'headL_', 'headM_', 'headR_', 'body_h6', 'body_h7', 'body_h8'] : ['headL_', 'headM_', 'headR_'];
    for (const H of R.heads) {
      const p = names[H.i], xf = H.xf, kind = H.hd.kind, jaw = clamp01(H.jaw), fang = Math.max(0.5, xf.sc * C.k * 0.25);
      const sk = bone(p + 'skull', qaRigid(xf));
      mesh(sk, PART.skull, xf); mesh(sk, PART.fangs, xf, fang);
      if (kind === 'front') { mesh(sk, PART.hood, xf); for (const h of PART.horns) mesh(sk, h, xf); }
      else for (let i = 0; i < 3; i++) {
        if (i === 1 && stage >= 2 && H.i === 2) mesh(mega ? sk : bone('headR_finBroken', qaRigid(xf)), PART.finBroken, xf);
        else mesh(sk, PART.fins[i], xf);
      }
      const hang = stage >= 3 && H.i === 0 ? 0.3 + (red ? 0 : 0.07 * Math.sin(t * 1.9)) : 0;
      const jx = jawXF(xf, Math.max(jaw * 0.5, hang)), jb = bone(p + 'jaw', qaRigid(jx));
      if (jaw > 0.02 || hang > 0) jb.items.push({ poly: [[-1, -1.2, 0], [12, -1.4, 0], [24, -0.6, 0]].map((q) => xfP(xf, q)).concat([[24, -1.2, 0], [12, -1.6, 0], [-1, -1.8, 0]].map((q) => xfP(jx, q))) });
      mesh(jb, PART.jaw, jx); mesh(jb, PART.fangsUp, jx, fang);
      const frac = H.off ? 0.42 : 1, nw = CF.neckW, braid = H.braid && !H.off;
      const strands = braid ? braidSamples(C, R, H, frac, 18, nw[0] * 1.05, nw[1] * 1.05, 2.4, H.i * 0.9) : [neckSamples(C, R, H, frac, 16, nw[0], nw[1])];
      for (const sd of strands) qaPrep(sd, k);
      const c = neckCtl(R, H), cut = QA_NECK[braid ? 18 : 16];
      for (let j = 0; j < 4; j++) {
        const u0 = QA_U[j] * frac, u1 = QA_U[j + 1] * frac, r = rest.necks[H.i][j];
        const nb = bone(p + 'n' + j, qaStretch(bez3(c[0], c[1], c[2], c[3], u0), bez3(c[0], c[1], c[2], c[3], u1), r.L, qaNeckW(CF, H, (u0 + u1) / 2) / r.w));
        for (const sd of strands) nb.items.push({ tube: sd, i0: cut[j], i1: cut[j + 1] });
      }
    }
    // the Overlord's halo: its twelve segments (drawHalo)
    if (mega) {
      const Hf = haloFrame(R), rot = (red ? 0.04 : 0.16) * t, hb = bone('body_halo', qaRigid(haloSegXF(Hf, 0, rot)));
      for (let q = 0; q < 12; q++) mesh(hb, PART.haloSeg, haloSegXF(Hf, q, rot), Math.max(0.8, C.k * 0.7));
    }
    const near = yaw < 0 ? -1 : 1;
    if (s.qaPart !== undefined) {
      if (QA_PARTS.indexOf(s.qaPart) < 0) throw new RangeError('hydra qaPart: body, headL, headM or headR, not ' + String(s.qaPart));
      const fr = qaFrame(R, mega, s.qaPart, X, Y);
      ctx.save();
      if (!s.qaWorld) { ctx.scale(1 / fr.scale, 1 / fr.scale); ctx.rotate(-fr.rot); ctx.translate(-fr.x, -fr.y); }
      for (const id of Object.keys(B)) if (id.split('_')[0] === s.qaPart) qaPaint(ctx, C, B[id].items, X, Y, fe);
      ctx.restore();
      return { qa: fr, near };
    }
    const qb = s.qaBone, one = typeof qb === 'string', layers = one ? { [qb]: ctx } : qb;
    if (!layers || typeof layers !== 'object') throw new TypeError('hydra qaBone: a bone id, or {boneId: ctx2d}');
    const out = {};
    for (const id of Object.keys(B)) {
      const { fr, items } = B[id], cols = [fr.A, fr.B, fr.N], box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      // a point, padded by pad world units; or (t, a unit vector) the disc of radius pad square to t round it
      const add = (w, pad, t) => {
        const d = sub3(w, fr.O);
        for (let i = 0; i < 3; i++) {
          const cv = cols[i], l2 = dot3(cv, cv), l = (K * dot3(cv, d)) / l2, ct = t ? dot3(cv, t) / Math.sqrt(l2) : 0, e = (pad * Math.sqrt(Math.max(0, 1 - ct * ct))) / Math.sqrt(l2) + 2;
          if (l - e < box[i]) box[i] = l - e; if (l + e > box[i + 3]) box[i + 3] = l + e;
        }
      };
      for (const it of items) {
        // a tube piece: its samples' cross-sections (the end discs qaDisc draws, and those between them)
        if (it.tube) for (let i = it.i0; i <= it.i1; i++) { const q = it.tube[i]; add([q.X, q.Y, q.Z], (fe * (q.qr + tubeRim)) / q.s, q.qt); }
        else if (it.poly) for (const w of it.poly) add(w, 0);
        else { const V = it.mesh.V, a = it.xf.a, b = it.xf.b, cc = it.xf.c, o = it.xf.o, sc = it.xf.sc; for (let i = 0; i < V.length; i += 3) { const vx = V[i] * sc, vy = V[i + 1] * sc, vz = V[i + 2] * sc; add([o[0] + a[0] * vx + b[0] * vy + cc[0] * vz, o[1] + a[1] * vx + b[1] * vy + cc[1] * vz, o[2] + a[2] * vx + b[2] * vy + cc[2] * vz], 0); } }
      }
      out[id] = { m: qaM(C, K, fr), w: null, box };
      if (layers[id]) qaPaint(layers[id], C, items, X, Y, fe);
    }
    return { qa: one ? out[qb] || null : out, cam: { ox: X(C.x), oy: G + fe * (C.G - Q.G) - C.yh * K, D: fe * C.D, mn: 0.2, kz: 1 }, near };
  }
  // the bone's matrix: the camera's rows (pj) on its axes, its origin's at K world units a design unit
  function qaM(C, K, fr) {
    const R1 = [C.oc, 0, C.os], R2 = [C.os * C.sp, C.cp, -C.oc * C.sp], R3 = [-C.os * C.cp, C.sp, C.oc * C.cp], O = fr.O, A = fr.A, Bv = fr.B, N = fr.N;
    return [dot3(R1, A), dot3(R1, Bv), dot3(R1, N), K * dot3(R1, O), -dot3(R2, A), -dot3(R2, Bv), -dot3(R2, N), K * C.yh - K * dot3(R2, O), dot3(R3, A), dot3(R3, Bv), dot3(R3, N), K * dot3(R3, O)];
  }
  // a part's C9-F4 frame as drawn (boss-script.js derive): the body at the collar, turned to its up axis; a head at
  // its origin, turned to its forward axis
  function qaFrame(R, mega, part, X, Y) {
    const C = R.C3;
    let o, e, sc;
    if (part === 'body') { const w = R.C.w; o = pj(C, w[0], w[1], w[2], {}); e = pj(C, w[0], w[1] + 1, w[2], {}); sc = o.s; }
    else { const H = R.heads[(mega ? 3 : 0) + QA_PARTS.indexOf(part) - 1], f = xfP(H.xf, [1, 0, 0]); o = { x: H.x, y: H.y }; e = pjw(C, f); sc = H.s; }
    return { x: X(o.x), y: Y(o.y), rot: Math.atan2(e.y - o.y, e.x - o.x), scale: sc };
  }
  // a bone's items, flat and opaque, at the drawn place (X, Y; widths x fe): a mesh's hull filled and stroked with
  // its rim (drawPart's outline), a tube piece's outline strip (tubePiece's) and its end discs (qaDisc's), a polygon
  function qaPaint(g, C, items, X, Y, fe) {
    g.save();
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.lineJoin = 'round'; g.fillStyle = HY.rim; g.strokeStyle = HY.rim;
    const rim = Math.max(1, C.k * 0.9);
    for (const it of items) {
      g.beginPath();
      if (it.tube) {
        const pts = it.tube;
        for (let i = it.i0; i <= it.i1; i++) { const p = pts[i], Rr = p.qr + rim; i === it.i0 ? g.moveTo(X(p.x - Rr * p.qex), Y(p.y + Rr * p.qey)) : g.lineTo(X(p.x - Rr * p.qex), Y(p.y + Rr * p.qey)); }
        for (let i = it.i1; i >= it.i0; i--) { const p = pts[i], Rr = p.qr + rim; g.lineTo(X(p.x + Rr * p.qex), Y(p.y - Rr * p.qey)); }
        g.closePath(); g.fill();
        qaDisc(g, C, pts[it.i0], rim, X, Y); qaDisc(g, C, pts[it.i1], rim, X, Y);
      } else if (it.poly) {
        it.poly.forEach((w, i) => { const q = pjw(C, w); i ? g.lineTo(X(q.x), Y(q.y)) : g.moveTo(X(q.x), Y(q.y)); });
        g.closePath(); g.fill();
      } else {
        hull(projPart(C, it.mesh, it.xf), HULL);
        g.moveTo(X(HULL[0]), Y(HULL[1])); for (let i = 2; i < HULL.length; i += 2) g.lineTo(X(HULL[i]), Y(HULL[i + 1]));
        g.closePath(); g.lineWidth = it.rim * 2 * fe; g.fill(); g.stroke();
      }
    }
    g.restore();
  }

  function drawPose(ctx, s, mega) {
    const P = s.pose, u = s.u || 40;
    const f = (mega ? (MEGA_TANKS * u) / OVER.top : (S_TANKS * u * (SIZE_MUL[s.size] || 1)) / HYDRA.top) / P.k;
    const x = s.x == null ? P.x : s.x, G = s.groundY == null ? P.G : s.groundY;
    // (Plan C task C10, edit e) the bone pass (qaPose): the same placement, drawn point by point
    if (s.qaPart !== undefined || s.qaBone !== undefined) return qaPose(ctx, s, P, mega, x, G, x !== P.x || G !== P.G || Math.abs(f - 1) > 1e-9 ? f : 1);
    ctx.save();
    try {
      // the probe's own values give f = 1 to within rounding: then nothing is transformed
      if (x !== P.x || G !== P.G || Math.abs(f - 1) > 1e-9) { ctx.translate(x, G); ctx.scale(f, f); ctx.translate(-P.x, -P.G); }
      return mega ? drawOverlord(ctx, P) : drawSerpent(ctx, P, HYDRA, rigOf(P, HYDRA));
    } finally { ctx.restore(); }
  }
  function draw(ctx, s) {
    const was = CALM; CALM = !!(s && s.reduced);
    try { return drawBoss(ctx, s || {}); } finally { CALM = was; }
  }
  function drawBoss(ctx, s) {
    if (s.pose) return drawPose(ctx, s, false);           // QA pass-through (task P2): a scene's pose, see poseS
    const size = SIZE_MUL[s.size] || 1, u = s.u || 40, k = (S_TANKS * u * size) / HYDRA.top;
    const hp = s.hp == null ? 1 : clamp01(s.hp), red = !!s.reduced, t = s.t || 0, am = red ? 0.4 : 1;
    const P = { x: s.x || 0, G: s.groundY || 0, k, t, yaw: s.yaw != null ? s.yaw : s.face === -1 ? -0.38 : 0.38, hp, reduced: red, phase: s.phase || 1, act: s.act || 'idle',
      blend: 0, cab: null, heads: [], rig: s.rig !== false, neon: (s.phase || 1) >= 2 ? 1.25 : 1, spire: s.cables === false ? SPIRE_CARD : HYDRA.spire };
    P.cam = mkCam(P.x, P.G, k);
    P.stage = stageOf(hp);
    if (P.rig && s.cables !== false) { P.cables = [cableDef(P, HYDRA, -1, P.x - 100 * k, 0), cableDef(P, HYDRA, 1, P.x + 100 * k, 0)]; P.cableFade = true; }
    if (P.act === 'attack') {
      const cyc = (t % 1.6) / 1.6, l = Math.sin(Math.min(1, cyc / 0.5) * Math.PI);
      P.heads = [{ jaw: l, dp: 0.35 * l, dhd: -0.2 * l, charge: l, dy: -2 * l }, { jaw: 0.3 * l }, { jaw: l, dp: 0.35 * l, dhd: 0.2 * l, charge: l, dy: -2 * l }];
    } else if (P.act === 'special') {
      const c = 0.5 + 0.5 * Math.sin(t * 2.2);
      P.heads = [{ dp: -0.3, jaw: 0.3, dy: 2 }, { jaw: 0.6 + 0.4 * c, charge: c, dy: 2, dp: -0.2 }, { dp: -0.3, jaw: 0.3, dy: 2 }];
      P.flare = 1;
    } else if (P.act === 'move') {
      P.blend = 1;
      const L = 118 * k, dir = P.yaw >= 0 ? 1 : -1;
      P.cab = { ax: P.x - 104 * k, bx: P.x + 104 * k, ay: P.G - 140 * k * 0, by: 0, sag: 6 * k, xh: P.x + dir * 62 * k, dir, L, lam: 34 * k, slide: -t * 30 * k * dir * am };
      P.cab.ay = P.cab.by = P.G - 60 * k; P.rig = false; P.cables = [P.cab]; P.cableFade = 'both';
      P.seamShift = t * 30 * am;
    } else if (P.act === 'fly') {
      const R0 = rigOf(P, HYDRA), Cw = R0.C.w;
      P.heads = R0.heads.map((H, i) => {
        const side = i === 0 ? -1 : i === 2 ? 1 : 0, b = Math.sin(t * 2.1 * (red ? 0.5 : 1) + i * 2) * 3 * am, a = t * 0.9 * (red ? 0.4 : 1) + i * 2.1;
        return side ? { off: true, wx: Cw[0] + side * 46 + Math.sin(a) * 4, wy: Cw[1] + 30 + b, wz: Cw[2] + 12 * Math.cos(a), whd: side > 0 ? 0.3 : Math.PI - 0.3, wp: 0.15, thrust: 1 }
          : { off: true, wx: Cw[0], wy: Cw[1] + 62 + b, wz: Cw[2] + 8, whd: Math.PI / 2, wp: 0.25, thrust: 1 };
      });
    }
    ctx.save();
    const R = rigOf(P, HYDRA);
    drawSerpent(ctx, P, HYDRA, R);
    ctx.restore();
  }
  function drawMinion(ctx, s) {
    s = s || {};
    const was = CALM; CALM = !!s.reduced;
    try {
      const u = s.u || 40, f = s.face === -1 ? -1 : 1, t = s.t || 0, act = s.act || 'idle', red = !!s.reduced;
      const ms = (0.95 * u) / SNK_H;
      const o = { reduced: red, travel: act === 'move' ? t * 40 : 0, slither: act === 'move' };
      if (act === 'attack') { const c = (t % 1.4) / 1.4, l = Math.sin(Math.min(1, c / 0.45) * Math.PI); o.lunge = l; o.jaw = l; o.charge = l; }
      if (act === 'move') o.rear = 0.3;
      void ms;
      return drawSnakeAt(ctx, s.x || 0, s.groundY || 0, u, f, t, o);
    } finally { CALM = was; }
  }

  // ================================================================ scene()
  const BUILD = { p1: buildP1, p2: buildP2, p3: buildP3, minion: buildMinion, mega: buildMega, turn: buildTurn, damage: buildDamage };
  const VIEWS = ['p1', 'p2', 'p3', 'minion', 'mega', 'sizes', 'turn', 'damage', 'fusion'];
  const LOOPS = { p1: 10, p2: 12, p3: 12, minion: 8, mega: 12, sizes: 6, turn: TURN_L, damage: 8, fusion: 7.5 };
  const PORTRAIT = { cables: false };                  // extra draw() args for a standing showcase pose
  // Layouts are cached per (view, size, motion, ground shape) so several canvases
  // can run different views at once; a new ground function with the same shape
  // reuses its layout.
  const cache = new Map();
  function groundSig(o) {
    if (!o || typeof o.ground !== 'function') return 'flat';
    let sg = '';
    for (const x of [0, 0.1, 0.19, 0.25, 0.4, 0.5, 0.6, 0.75, 0.81, 0.9, 1]) { const v = +o.ground(x); sg += (isFinite(v) ? v.toFixed(4) : 'x') + ','; }
    return sg;
  }
  function scene(ctx, w, h, t, view, o) {
    o = o || {};
    if (VIEWS.indexOf(view) < 0) view = 'p1';
    const red = !!(o.reduced || o.reducedMotion);
    if (view === 'sizes' && window.WB_KIT) { window.WB_KIT.sizes(ctx, w, h, +t || 0, Object.assign({}, o, { reduced: red }), { id: 'hydra', level: 3, name: 'NEON HYDRA', draw, portrait: PORTRAIT, heights: HEIGHTS, heightTankMul: S_TANKS }); return; }
    w = Math.max(40, w || 0); h = Math.max(20, h || 0); t = +t || 0;
    if (view === 'fusion') {
      const L = LOOPS.fusion, tl = ((t % L) + L) % L;
      fusion(ctx, w, h, Math.min(tl, FU_T), Object.assign({}, o, { reduced: red, hold: Math.max(0, tl - FU_T) }));
      const fo = Math.max(env(tl, 7.05, L + 0.01, 0.4, 0), 1 - clamp01(tl / 0.3));
      if (fo > 0.01) { ctx.save(); ctx.fillStyle = 'rgba(4,5,12,' + (0.92 * fo).toFixed(3) + ')'; ctx.fillRect(0, 0, w, h); ctx.restore(); }
      return;
    }
    const key = view + '|' + w + '|' + h + '|' + (red ? 1 : 0) + '|' + groundSig(o);
    let sc = cache.get(key);
    if (!sc) {
      sc = BUILD[view](w, h, Object.assign({}, o, { reduced: red }));
      sc.px = Math.max(12, Math.min(22, h * 0.042));
      settleTanks(sc);
      if (cache.size > 24) cache.delete(cache.keys().next().value);
      cache.set(key, sc);
    }
    const tl = ((t % sc.L) + sc.L) % sc.L;
    const was = CALM; CALM = red; STG = sc.st;
    try {
      ctx.save();
      const camA = sc.camAt ? sc.camAt(tl, red) : null;
      const Tc = backdropCam(ctx, w, h, t, o, camA, { view, reduced: red }, sc.st);
      if (typeof o.backdrop === 'function' && sc.deck) roofDeck(ctx, w, h, sc.deck, tl, red);
      const sh = shakeAt(sc, tl, red);
      ctx.save(); ctx.translate(sh[0], sh[1]);
      if (Tc) ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]);
      sc.frame(ctx, tl, red);
      ctx.restore();
      if (sc.overlay) sc.overlay(ctx, tl, red);
      if (o.hud !== false) {
        const KIT = window.WB_KIT;
        const ph = { p1: 1, p2: 2, p3: 3 }[view];
        const hd = sc.hud ? sc.hud(tl) : {};
        const spec = ph ? { a: 'PHASE ' + ph, b: BOSS.phases[ph - 1].name.toUpperCase(), sub: BOSS.phases[ph - 1].range + ' health  |  6 players: size M  |  ' + ['light scuffs', 'dents, sparks, smoke', 'torn open, small fires'][ph - 1], hp: hd.hp, level: 3 }
          : view === 'minion' ? { a: 'MINION', b: 'SPARK SNAKE', sub: 'Phase 2 summon  |  1 hit downs it, drops a supply crate', level: 3 }
          : view === 'turn' ? { a: '3D TURN', b: 'A REAL ROTATION', sub: 'Near heads pass in front of the spire, far heads behind it', level: 3 }
          : view === 'damage' ? { a: 'DAMAGE', b: 'FOUR STAGES', sub: 'Damage rides its own parts in 3D: dents, sparks, smoke, small fires', level: 3 }
          : { a: 'MEGA FORM', b: 'HYDRA OVERLORD', sub: '15+ players  |  six spark-snake necks braided on  |  Laser Grid', level: 3, mega: true };
        if (KIT) {
          const r = KIT.tag(ctx, w, h, spec);
          for (const c of sc.calls || []) {
            const a = ageOf(tl, c.a, sc.L), life = c.b - c.a;
            if (a < life) KIT.callout(ctx, w, h, { text: c.text, sub: c.sub, a: Math.min(1, a / 0.15, (life - a) / 0.25), kind: c.soft ? 'info' : 'attack', level: 3, reduced: red, avoid: r });
          }
        } else hudTag(ctx, w, h, { title: spec.b, sub: spec.a + '  ' + (spec.sub || ''), short: spec.a, bottom: true, hp: spec.hp, mega: spec.mega });
      }
      ctx.restore();
    } finally { CALM = was; STG = null; }
  }

  // ======================================================================================
  // THE ENTRANCE, THE VICTORY FINALE AND THE ESCAPE (Plan P task P14; spec 2.11, 2.16, 3.0, 3.3, 6.2, 6.12)
  //   entrance(ctx, s, k)  3.0 s: the Neon Hydra coils up the spire from the street. Dark and tucked, it rises out of the
  //                        street over the roof's front edge and corkscrews up round the spire into its coil (a real
  //                        rotation: loops pass behind the mast and the three heads orbit with the collar, 0-2.45 s);
  //                        its neon lights up as it arrives (1.2-2.2 s), and it rears and hisses (2.25-3.0 s) into s,
  //                        the pose it lands on: at k = 1 the frame is draw(ctx, s) exactly.
  //   finale(ctx, s, k)    4.0 s, the Victory finale from the pose of the final blow (s.mega: HYDRA OVERLORD). 0-1.2 s it
  //                        staggers and freezes while a surge runs up the neon spine from the tail to the collar and on
  //                        up the necks and tethers to the heads; behind it the plate seams, the visors and the weak
  //                        spot light up. 1.2-2.8 s the heads short out in turn (left, right, then the middle head with
  //                        the weak spot), each with a visor burst: a flying head's thrusters die, its tether snaps and
  //                        it tumbles down onto the roof; a head on its neck goes limp. Cracks spread over the coil from
  //                        its middle with light shafts bursting out of them, plates pop off, and the coil unwinds round
  //                        the spire and slumps (1.6-2.8 s). 2.8-3.3 s the blast, a sphere of neon pixel blocks
  //                        (magenta, cyan, violet and gold, never white) over a bloom and a ring on the roof: the
  //                        heads, the collar ring and pieces of the coil are flung out through depth. 3.3-4.0 s it all
  //                        settles on the roof and smoke rises; the spire stands. HYDRA OVERLORD first unbraids its six
  //                        braided necks back into sparks, 0.3-1.5 s, in the reverse of the fusion order (the last pair
  //                        braided goes first); then the same break-up, a bigger blast with a wider ring, and its halo
  //                        is flung apart with the heads. At k = 0 the frame is draw(ctx, s) (drawMega) exactly.
  //   escape(ctx, s, k)    3.0 s, normal and mega: it slithers off the spire into the city. It turns to the side it
  //                        faces (on its power cable already: the way it runs) and powers its neon down (0-0.3 s),
  //                        climbs onto that power cable (the approved Cable Run blend, 0.3-1.4 s) and races along it,
  //                        its loops fixed to the wire, out over the city, fading into the haze from 2.0 s; flying
  //                        heads keep with the collar on their tethers.
  //                        Without an approved cable on that side (a roster pose) it runs along a new line from the
  //                        mast that fades in. At k = 0 the frame is the pose exactly.
  // Each returns { particles } (sparks, chips of the visor bursts, the blast's pixel blocks, embers, dust and smoke
  // drawn, for the game's budget; the heads, the collar, the coil pieces, the plates and the halo segments are parts, not
  // particles). k is clamped to [0, 1] (NaN reads as 0). s.quality 2 | 1 | 0 (default 2) draws 1, 0.6 or 0.35 of each
  // particle system's live particles. s.reduced: the same lengths and beats, calmer: no stagger or shake, nothing
  // travels (the surge, the seams' light and the cracks stay; the visors die softly; the heads, the tethers, the
  // unbraiding necks and the body fade where they are), the blast is a soft bloom, and the entrance and the escape fade
  // in and out on the spot. The spire, its pad and its power cables are the building the hydra coils on: they never
  // fade. A frame is a pure function of (s, k): nothing is kept between calls and s (and s.pose) is never written. The
  // new code builds no gradient or colour string per frame (unit glows cached per context, constant colours under
  // globalAlpha); a fade draws the body once with every alpha it sets scaled by the fade (see faded()), so no canvas is
  // made. The approved rig it draws keeps its own idiom.
  // The module never flashes or shakes the screen: the page does, from the beats (flash, shake).
  // animBounds(kind, size, mega) -> { l, r, top } in tank heights from the start pose's ground point (s.x, s.groundY):
  //   the reach of everything these renderers draw over the finale's first 2.8 s, the escape's first 1.5 s and the
  //   entrance's last 1.5 s, either facing, from every approved start pose (its power cables included, P2-1).
  // ======================================================================================
  // QA switch (renderers.mjs, Plan P), the WB_POSE_PROBE pattern: off unless a QA page sets globalThis.WB_ANIM_FX, read
  // once at the start of every renderer call.
  //   false     the body alone, in the same poses (the parts that have left it stay gone): no new light, particles,
  //             free parts (the flung heads, collar, coil pieces and halo segments, the popped plates, the snapped
  //             tethers' ends) or blast. The comfort check's twin frame.
  //   'nofree'  everything but the free parts (the check that they never blink as the body goes inside the blast).
  //   'nounbraid' (task PH) everything but HYDRA OVERLORD's unbraiding necks (their strands, heads and sparks): the
  //             check that the unbraid is over by 1.5 s (from then on a frame equals its twin drawn this way).
  let AFX = true, AFREE = true, AUB = true;
  const afxRead = () => { const m = globalThis.WB_ANIM_FX; AFX = m !== false; AFREE = AFX && m !== 'nofree'; AUB = m !== 'nounbraid'; };
  const kOf = (k) => (k > 0 ? (k < 1 ? +k : 1) : 0);
  const AQ = [0.35, 0.6, 1];
  // (Plan C task C10, edit d; ruling C10-N5) s.cine, the cinema's detail level, wins over s.quality: 0.35 or less draws
  // quality 0, 0.6 or less quality 1, more quality 2
  const qOf = (s) => (typeof s.cine === 'number' ? (s.cine <= 0.35 ? 0 : s.cine <= 0.6 ? 1 : 2) : s.quality === 0 || s.quality === 1 ? s.quality : 2);
  // (ruling C10-N5) QA tally, inert unless a QA page sets globalThis.WB_ANIM_TALLY to an array: each burst's drawn
  // count is pushed as [count, 1]. Changes no pixel.
  const tal = (r) => { const T = globalThis.WB_ANIM_TALLY; if (Array.isArray(T)) T.push([r, 1]); return r; };
  // the distance a speed of 1 covers while it falls linearly to 0 over d seconds
  const coast = (x, d) => { const a = clamp(x, 0, d); return a - (a * a) / (2 * d); };
  const A_G = 300;                                   // the parts' gravity, body units / s^2 (they land inside the 4 s)

  // ---- the start pose, exactly as the approved draw builds it ---------------------------------------------------------
  function copyPose(Q) {
    const P = Object.assign({}, Q);
    P.heads = (Q.heads || []).map((h) => Object.assign({}, h));
    if (Q.cab) P.cab = Object.assign({}, Q.cab);
    return P;
  }
  // drawBoss's pose for a draw-shaped s without s.pose (the same lines)
  function bossPose(s) {
    const size = SIZE_MUL[s.size] || 1, u = s.u || 40, k = (S_TANKS * u * size) / HYDRA.top;
    const hp = s.hp == null ? 1 : clamp01(s.hp), red = !!s.reduced, t = s.t || 0, am = red ? 0.4 : 1;
    const P = { x: s.x || 0, G: s.groundY || 0, k, t, yaw: s.yaw != null ? s.yaw : s.face === -1 ? -0.38 : 0.38, hp, reduced: red, phase: s.phase || 1, act: s.act || 'idle',
      blend: 0, cab: null, heads: [], rig: s.rig !== false, neon: (s.phase || 1) >= 2 ? 1.25 : 1, spire: s.cables === false ? SPIRE_CARD : HYDRA.spire };
    P.cam = mkCam(P.x, P.G, k);
    P.stage = stageOf(hp);
    if (P.rig && s.cables !== false) { P.cables = [cableDef(P, HYDRA, -1, P.x - 100 * k, 0), cableDef(P, HYDRA, 1, P.x + 100 * k, 0)]; P.cableFade = true; }
    if (P.act === 'attack') {
      const cyc = (t % 1.6) / 1.6, l = Math.sin(Math.min(1, cyc / 0.5) * Math.PI);
      P.heads = [{ jaw: l, dp: 0.35 * l, dhd: -0.2 * l, charge: l, dy: -2 * l }, { jaw: 0.3 * l }, { jaw: l, dp: 0.35 * l, dhd: 0.2 * l, charge: l, dy: -2 * l }];
    } else if (P.act === 'special') {
      const c = 0.5 + 0.5 * Math.sin(t * 2.2);
      P.heads = [{ dp: -0.3, jaw: 0.3, dy: 2 }, { jaw: 0.6 + 0.4 * c, charge: c, dy: 2, dp: -0.2 }, { dp: -0.3, jaw: 0.3, dy: 2 }];
      P.flare = 1;
    } else if (P.act === 'move') {
      P.blend = 1;
      const L = 118 * k, dir = P.yaw >= 0 ? 1 : -1;
      P.cab = { ax: P.x - 104 * k, bx: P.x + 104 * k, ay: P.G - 140 * k * 0, by: 0, sag: 6 * k, xh: P.x + dir * 62 * k, dir, L, lam: 34 * k, slide: -t * 30 * k * dir * am };
      P.cab.ay = P.cab.by = P.G - 60 * k; P.rig = false; P.cables = [P.cab]; P.cableFade = 'both';
      P.seamShift = t * 30 * am;
    } else if (P.act === 'fly') {
      const R0 = rigOf(P, HYDRA), Cw = R0.C.w;
      P.heads = R0.heads.map((H, i) => {
        const side = i === 0 ? -1 : i === 2 ? 1 : 0, b = Math.sin(t * 2.1 * (red ? 0.5 : 1) + i * 2) * 3 * am, a = t * 0.9 * (red ? 0.4 : 1) + i * 2.1;
        return side ? { off: true, wx: Cw[0] + side * 46 + Math.sin(a) * 4, wy: Cw[1] + 30 + b, wz: Cw[2] + 12 * Math.cos(a), whd: side > 0 ? 0.3 : Math.PI - 0.3, wp: 0.15, thrust: 1 }
          : { off: true, wx: Cw[0], wy: Cw[1] + 62 + b, wz: Cw[2] + 8, whd: Math.PI / 2, wp: 0.25, thrust: 1 };
      });
    }
    return P;
  }
  // drawMegaBody's (and drawOverlord's) pose for a draw-shaped s without s.pose
  function megaPose(s) {
    const u = s.u || 40, k = (MEGA_TANKS * u) / OVER.top;
    const P = overlordPose(s.x || 0, s.groundY || 0, k, s.t || 0, !!s.reduced, s.hp);
    P.yaw = s.yaw != null ? s.yaw : (s.face === -1 ? -0.22 : 0.22);
    P.spire = { h: 104, arm: 0, base: 30, cableY: 0, needle: 18 };
    if (s.rig === false) P.rig = false;
    if (s.act === 'attack' || s.act === 'special') P.heads.forEach((h) => { h.jaw = 0.8; h.charge = 0.8; });
    return P;
  }
  // { P (a fresh copy), CF, mega, tr }: tr is drawPose's transform of a probe pose drawn at another place or size
  function startOf(s, mega) {
    if (s.pose) {
      const Q = s.pose, u = s.u || 40;
      const f = (mega ? (MEGA_TANKS * u) / OVER.top : (S_TANKS * u * (SIZE_MUL[s.size] || 1)) / HYDRA.top) / Q.k;
      const x = s.x == null ? Q.x : s.x, G = s.groundY == null ? Q.G : s.groundY, P = copyPose(Q);
      if (mega) P.spire = P.spire || OVER_SPIRE;
      return { P, CF: mega ? OVER : HYDRA, mega, tr: x !== Q.x || G !== Q.G || Math.abs(f - 1) > 1e-9 ? { x, G, f, x0: Q.x, G0: Q.G } : null };
    }
    const P = mega ? megaPose(s) : bossPose(s);
    if (mega) P.spire = P.spire || OVER_SPIRE;
    return { P, CF: mega ? OVER : HYDRA, mega, tr: null };
  }
  const applyTr = (ctx, tr) => { if (tr) { ctx.translate(tr.x, tr.G); ctx.scale(tr.f, tr.f); ctx.translate(-tr.x0, -tr.G0); } };
  const coilOf = (CF, c) => Object.assign({}, CF, { coil: Object.assign({}, CF.coil, c) });

  // ---- the body and the building ----------------------------------------------------------------------------------
  // The approved body draw of P (drawSerpent; drawOverlord's crown and halo for the Overlord) with this frame's items.
  function drawBody(ctx, A, P, CF, R, o, halo) {
    if (!A.mega) return drawSerpent(ctx, P, CF, R, o);
    const extra = o.extraItems;
    return drawSerpent(ctx, P, CF, R, Object.assign({}, o, { crown: crownTrim, extraItems: (C, R2) => {
      const Hf = haloFrame(R2), z = pjw(C, Hf.ctr).zk, list = [{ zk: z, fn: () => drawHalo(ctx, C, R2, P.t, P.reduced, halo) }];
      return extra ? list.concat(extra(C, R2)) : list;
    } }));
  }
  // the fixed building parts the hydra coils on (its pad, its power cables and the spire): they never fade
  function building(ctx, P, CF, C) {
    const sp = P.spire || CF.spire;
    if (P.rig !== false) drawPlinth(ctx, C, P, sp, CF);
    if (P.cables) for (const cb of P.cables) drawCable(ctx, cb, P, P.cableFade);
    if (P.rig !== false) drawSpire3(ctx, C, P, sp);
  }
  // a line the escape runs along where the pose has no cable on that side (a roster pose): drawCable's look in
  // constant colours, so it can fade in
  function lineA(ctx, cb, P, a) {
    if (!(a > 0.01)) return;
    const k = P.k, N = 28, ga = ctx.globalAlpha;
    ctx.save(); ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i <= N; i++) { const X = lerp(cb.ax, cb.bx, i / N), Y = cabY(cb, X); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); }
    ctx.globalAlpha = ga * a; ctx.strokeStyle = '#0a0d16'; ctx.lineWidth = Math.max(1.5, 1.6 * k); ctx.stroke();
    ctx.globalAlpha = ga * a * 0.85; ctx.strokeStyle = '#33405c'; ctx.lineWidth = Math.max(0.8, 0.5 * k); ctx.translate(0, -0.5 * k); ctx.stroke();
    ctx.restore();
  }
  // Fades: while the body draw runs, the context's globalAlpha is shimmed with an own accessor property that scales every
  // value the approved code sets (it sets globalAlpha outright in many places) by the fade a, and reads back the value it
  // set; out-of-range values are ignored as the canvas ignores them. save() and restore() keep the scaled values, and the
  // shim is removed (the prototype's accessor shows through again) and the caller's alpha put back when the draw returns.
  // It fades every part where it is (overlaps show through a little as it fades), with no layer canvas: a layer would
  // force the whole body to be rasterised again inside the call.
  let A_FADE = 1, A_GA = null;
  const A_SHIM = { configurable: true, enumerable: false,
    get() { return A_GA.get.call(this) / A_FADE; },
    set(v) { if (v >= 0 && v <= 1) A_GA.set.call(this, v * A_FADE); } };
  function faded(ctx, a, fn) {
    if (!(a < 1) || Object.prototype.hasOwnProperty.call(ctx, 'globalAlpha')) return fn();
    let pr = Object.getPrototypeOf(ctx), d = null;
    while (pr && !(d = Object.getOwnPropertyDescriptor(pr, 'globalAlpha'))) pr = Object.getPrototypeOf(pr);
    if (!d || !d.get || !d.set) return fn();
    const ga = d.get.call(ctx), wasGA = A_GA, wasF = A_FADE;
    A_GA = d; A_FADE = Math.max(1e-4, a);
    Object.defineProperty(ctx, 'globalAlpha', A_SHIM);
    try { d.set.call(ctx, ga * A_FADE); return fn(); } finally { delete ctx.globalAlpha; d.set.call(ctx, ga); A_GA = wasGA; A_FADE = wasF; }
  }
  // the body at alpha a over the building, which never fades (a = 1: drawn straight on)
  function bodyAt(ctx, A, P, CF, R, o, halo, a) {
    if (a >= 1) return drawBody(ctx, A, P, CF, R, o, halo);
    building(ctx, P, CF, R.C3);
    if (!(a > 0.002)) return null;
    return faded(ctx, a, () => drawBody(ctx, A, P, CF, R, o, halo));
  }


  // ---- light and particles without per-frame strings or gradients -------------------------------------------------
  // New colours stay at or under 248 in every channel (a source-over fill can then never make a near-white pixel), and
  // glows blend with 'screen' at moderate strength, the cyan and violet ones over the pale facets.
  const AC = {
    hot: 'rgb(248,112,212)', core: 'rgb(248,184,236)', seam: 'rgb(244,92,206)', crackD: 'rgb(34,10,40)', crack: 'rgb(246,150,228)',
    shaft: 'rgb(214,120,248)', shaftC: 'rgb(240,170,246)', cyan: 'rgb(70,226,246)', cyanL: 'rgb(150,236,248)', violet: 'rgb(150,96,246)',
    pink: 'rgb(246,70,196)', gold: 'rgb(246,196,70)', ringP: 'rgb(244,80,200)', ringC: 'rgb(80,220,246)', dust: 'rgb(92,86,116)',
    smoke: 'rgb(54,48,72)', ember: 'rgb(240,120,60)', tetherP: 'rgb(161,42,134)', tetherC: 'rgb(22,159,189)', tetherH: 'rgb(246,150,226)',
  };
  const A_BLOCK = [AC.pink, AC.cyan, AC.violet, AC.gold, AC.hot, AC.cyanL];
  const A_GLOW = { pink: [255, 62, 200], cyan: [62, 240, 255], violet: [154, 92, 255], gold: [255, 200, 70] };
  const A_GLOWS = new WeakMap();
  function glowU(ctx, x, y, r, key, a) {
    if (!AFX || !(a > 0.003) || !(r > 0.5) || !isFinite(x) || !isFinite(y)) return;
    let m = A_GLOWS.get(ctx);
    if (!m) { m = new Map(); A_GLOWS.set(ctx, m); }
    let g = m.get(key);
    if (!g) {
      const c = A_GLOW[key], cs = (al) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + al + ')';
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, cs(1)); g.addColorStop(0.42, cs(0.42)); g.addColorStop(1, cs(0)); m.set(key, g);
    }
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.globalAlpha = ga * Math.min(1, a); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2); ctx.restore();
  }
  function sq(ctx, x, y, sz, col, a) {
    if (!(a > 0.01) || !(sz > 0.2)) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a); ctx.fillStyle = col; ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz); ctx.globalAlpha = ga;
  }
  function streak(ctx, x0, y0, x1, y1, w, col, a) {
    if (!(a > 0.01)) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a);
    ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.globalAlpha = ga;
  }
  function wedgeA(ctx, x, y, dx, dy, len, w, col, a) {
    if (!(a > 0.01) || !(len > 0.5)) return;
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a);
    poly(ctx, col, [x - dy * w, y + dx * w, x + dx * len, y + dy * len, x + dy * w, y - dx * w]);
    ctx.globalAlpha = ga;
  }
  // puff()'s lumpy outline in a constant colour under globalAlpha
  function lumpA(ctx, cx, cy, rad, seed, col, a) {
    if (!(a > 0.01) || !(rad > 0.4) || !isFinite(cx) || !isFinite(cy)) return;
    const N = 8, rAt = (th) => rad * (0.8 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let q = 0; q <= N; q++) {
      const th = (q / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (!q) { ctx.moveTo(x, y); continue; }
      const tm = ((q - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath();
    const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a); ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = ga;
  }
  // A particle system: the same schedule at every quality (age(i) >= 0 while particle i lives), and the first
  // floor(live x 1 | 0.6 | 0.35) of the live ones are drawn, so the counts scale at every k.
  function emit(n, q, age, fn) {
    if (!AFX) return 0;
    let live = 0;
    for (let i = 0; i < n; i++) if (age(i) >= 0) live++;
    const m = Math.floor(live * AQ[q] + 1e-9);
    let d = 0;
    for (let i = 0; i < n && d < m; i++) { const a = age(i); if (a >= 0) { fn(i, a); d++; } }
    return tal(d);
  }

  // ---- parts in flight ---------------------------------------------------------------------------------------------
  // a ballistic flight from p0 with velocity v0 for dt s under gravity (the form's), landing (lift above the floor: the
  // pad's top inside the pad, the roof outside it) with a small hop and a short skid, then resting: { p, v, T (landing time), on (landed) }
  function flight(p0, v0, dt, pad, lift, g) {
    g = g || pad.g || A_G;
    const hit = (h) => { const D = v0[1] * v0[1] + 2 * g * (p0[1] - h); return D < 0 ? null : (v0[1] + Math.sqrt(D)) / g; };
    let T = hit(pad.h + lift), land = pad.h;
    if (T != null) { const x = p0[0] + v0[0] * T, z = p0[2] + v0[2] * T; if (Math.abs(x) > pad.bw || Math.abs(z) > pad.bd) T = null; }
    if (T == null) { T = hit(lift); land = 0; if (T == null) T = 0; }
    if (dt <= T) return { p: [p0[0] + v0[0] * dt, p0[1] + v0[1] * dt - 0.5 * g * dt * dt, p0[2] + v0[2] * dt], v: [v0[0], v0[1] - g * dt, v0[2]], T, on: false };
    const a = dt - T, vy = Math.abs(v0[1] - g * T), hv = 0.22 * vy, th = (2 * hv) / g;
    const hop = a < th ? hv * a - 0.5 * g * a * a : 0, sk = 0.3 * coast(a, 0.35);
    return { p: [p0[0] + v0[0] * (T + sk), land + lift + hop, p0[2] + v0[2] * (T + sk)], v: [0, 0, 0], T, on: true };
  }
  // a frame turned by angle an about the unit axis ax
  const turnFr = (fr, ax, an) => ({ F: rotAx(fr.F, ax, an), U: rotAx(fr.U, ax, an), L: rotAx(fr.L, ax, an) });
  // a tumble's angle: spinning at w rad/s while in the air, rolling a little further after landing
  const tumble = (w, dt, f) => w * (f.on ? f.T + 0.14 * (1 - Math.exp(-7 * (dt - f.T))) : dt);
  // a popped coil plate: a thin curved shard, built once
  const A_CHIP = (function () {
    const P = mkPart('chip');
    plate(P, [[-1, 0, -0.62], [0.95, 0.08, -0.72], [1.08, 0.12, 0.58], [-0.86, 0.04, 0.74]], 0.14, 'collar', [0, 1, 0]);
    addLine(P, [[-0.8, 0.16, 0.02], [0.9, 0.2, 0.02]], HY.pink, 0.22, [0, 1, 0]);
    return finish(P);
  })();
  // the pad the parts land on
  // (gravity scales with the form: the Overlord, twice the hydra, drops its debris in the same time)
  const padOf = (P, CF) => { const d = padDims(P.spire || CF.spire, CF), g = A_G * (CF.top / HYDRA.top); return P.rig === false ? { h: 0, bw: 0, bd: 0, g } : { h: d.hgt, bw: d.bw, bd: d.bd, g }; };

  // a head's rig entry (rigOf's own lines for a head off its neck) at world o with heading whd and pitch wp
  function headAt(C, CF, i, k, ov) {
    const hd = CF.heads[i], o = [ov.wx, ov.wy, ov.wz], fr = frame(ov.whd, ov.wp || 0);
    const sc = hd.hs * (ov.grow == null ? 1 : ov.grow), xf = XF(o, fr, sc);
    const jaw = clamp01(ov.jaw || 0);
    const mw = xfP(xf, hd.kind === 'side' ? [26.5, -0.9 - jaw * 2.6, 0] : [24, -2 - jaw * 3, 0]);
    const op = pj(C, o[0], o[1], o[2], {}), mp = pj(C, mw[0], mw[1], mw[2], {});
    const Fc = camVec(C, fr.F[0], fr.F[1], fr.F[2]);
    const H = { hd, i, xf, home: xf, x: op.x, y: op.y, zk: op.zk, s: op.s, hs: sc * k * op.s, f: Fc[0] >= 0 ? 1 : -1, Fc,
      jaw, charge: clamp01(ov.charge || 0), off: true, thrust: ov.thrust || 0, visor: ov.visor == null ? 1 : ov.visor,
      mouth: { x: mp.x, y: mp.y, w: mw }, ang: Math.atan2(-Fc[1], Math.abs(Fc[0]) + 1e-3), fade: 1, braid: 0, form: 1 };
    if (hd.kind === 'front') { const cw = xfP(xf, [9.6, 10.7, 0]); const cp = pj(C, cw[0], cw[1], cw[2], {}); H.core = { x: cp.x, y: cp.y, w: cw }; }
    H.socketW = xfP(xf, [-4.2, 1.6, 0]);
    return H;
  }
  // rigOf's rig with given body samples (the entrance's climb), the head cluster turned by ya round the spire's axis
  function rigFrom(P, CF, samples, ya) {
    const C = P.cam || mkCam(P.x, P.G, P.k, P.camO);
    const Cw = samples[samples.length - 1];
    const k = P.k, t = P.t, yaw = (P.yaw || 0) + ya, cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const collar = [Cw.X, Cw.Y, Cw.Z];
    const am = P.reduced ? 0.35 : 1, sp = P.reduced ? 0.6 : 1;
    const heads = CF.heads.map((hd, i) => {
      const ov = (P.heads && P.heads[i]) || {}, ph = i * 1.7 + 0.4, side = hd.kind === 'side';
      const bob = [Math.sin(t * 1.1 * sp + ph) * (side ? 2.0 : 1.2) * am, Math.sin(t * 1.5 * sp + ph * 1.3) * 1.7 * am, Math.sin(t * 0.8 * sp + ph) * 1.1 * am];
      const loc = [hd.p[0] + bob[0] + (ov.dx || 0), hd.p[1] + bob[1] + (ov.dy || 0), hd.p[2] + bob[2] + (ov.dz || 0)];
      const hdg = hd.hd + (ov.dhd || 0) + Math.sin(t * 1.2 * sp + ph) * 0.07 * am;
      const pit = hd.pitch + (ov.dp || 0) + Math.sin(t * 1.3 * sp + ph * 0.7) * 0.05 * am;
      const homeO = add3(collar, yawV(loc, cyw, syw)), homeFr = frame(hdg - yaw, pit);
      const sc = hd.hs * (ov.grow == null ? 1 : ov.grow);
      const xf = XF(homeO, homeFr, sc), home = XF(homeO, homeFr, hd.hs);
      const jaw = clamp01(ov.jaw || 0);
      const mw = xfP(xf, hd.kind === 'side' ? [26.5, -0.9 - jaw * 2.6, 0] : [24, -2 - jaw * 3, 0]);
      const op = pj(C, homeO[0], homeO[1], homeO[2], {}), mp = pj(C, mw[0], mw[1], mw[2], {});
      const Fc = camVec(C, homeFr.F[0], homeFr.F[1], homeFr.F[2]);
      const H = { hd, i, xf, home, x: op.x, y: op.y, zk: op.zk, s: op.s, hs: sc * k * op.s, f: Fc[0] >= 0 ? 1 : -1, Fc,
        jaw, charge: clamp01(ov.charge || 0), off: false, thrust: ov.thrust || 0, visor: ov.visor == null ? 1 : ov.visor,
        mouth: { x: mp.x, y: mp.y, w: mw }, ang: Math.atan2(-Fc[1], Math.abs(Fc[0]) + 1e-3), fade: ov.fade == null ? 1 : ov.fade, braid: ov.braid != null ? ov.braid : hd.braid ? 1 : 0, form: ov.form == null ? 1 : ov.form };
      if (hd.kind === 'front') { const cw = xfP(xf, [9.6, 10.7, 0]); const cp = pj(C, cw[0], cw[1], cw[2], {}); H.core = { x: cp.x, y: cp.y, w: cw }; }
      H.socketW = xfP(xf, [-4.2, 1.6, 0]); H.homeSocket = xfP(home, [-4.2, 1.6, 0]);
      return H;
    });
    const cp = pj(C, collar[0], collar[1], collar[2], {});
    return { samples, C: { x: cp.x, y: cp.y, w: collar, zk: cp.zk, s: cp.s }, C3: C, heads, k, P, CF };
  }

  // ======================================================================================== THE ENTRANCE
  const EN_CLIMB = 2.45;                            // the climb ends here; then it rears and hisses into the pose
  function entrance(ctx, s, k) {
    s = s || {}; afxRead();
    const mega = !!s.mega, kk = kOf(k), was = CALM; CALM = !!s.reduced;
    ctx.save();
    try {
      if (kk >= 1) { (mega ? drawMegaBody : drawBoss)(ctx, s); return { particles: 0 }; }
      return enFrame(ctx, s, mega, kk * 3);
    } finally { ctx.restore(); CALM = was; }
  }
  function enFrame(ctx, s, mega, tau) {
    const A = startOf(s, mega), P0 = A.P, CF = A.CF, red = !!s.reduced, q = qOf(s);
    applyTr(ctx, A.tr);
    const P = copyPose(P0);
    P.t = P0.t - (3 - tau);                          // its own time runs on into the pose it lands on
    if (red) {                                       // reduced: it fades in on the spot (the pose's own idle)
      const R = rigOf(P, CF);
      bodyAt(ctx, A, P, CF, R, {}, undefined, ease((tau - 0.15) / 2.6));
      return { particles: 0 };
    }
    const e = 1 - Math.pow(1 - clamp01(tau / EN_CLIMB), 3), drop = (CF.top + 34) * (1 - e), ang = -1.6 * TAU * (1 - e);
    // it lights up as it arrives, tucked, then rears and hisses into the pose
    // (task PH) the hiss ends at 2.9 s (it ran to 3.0): a head's mouth glow is on at any charge > 0 (drawn at 0.22 at
    // least), so it went out on the landing frame itself; now it goes out as the jaws close, and the last 0.1 s is the pose
    const lit = ease((tau - 1.2) / 1.0), tuck = 1 - ease((tau - 1.6) / 0.9), hiss = env(tau, 2.25, 2.9, 0.25, 0.4);
    P.neon = (P0.neon == null ? 1 : P0.neon) * lit;
    P.heads = CF.heads.map((hd, i) => {
      const ov = Object.assign({}, P0.heads[i] || {});
      if (ov.off) return ov;
      ov.dp = (ov.dp || 0) + 0.35 * tuck - 0.22 * hiss; ov.dy = (ov.dy || 0) - 6 * tuck + 4 * hiss;
      ov.jaw = Math.max(ov.jaw || 0, 0.65 * hiss); ov.charge = Math.max(ov.charge || 0, 0.4 * hiss);
      ov.visor = (ov.visor == null ? 1 : ov.visor) * ease((tau - 1.5) / 0.7);
      return ov;
    });
    const C = P.cam || mkCam(P.x, P.G, P.k, P.camO), ca = Math.cos(ang), sa = Math.sin(ang);
    const S = [];
    let SS = 0, prev = null;
    for (let i = 0; i <= BODY_N; i++) {
      const bs = -CF.tail.len + (1.1 + CF.tail.len) * (i / BODY_N);
      const a = coilPt(bs, P, CF), p = a.p;
      const qq = { bs, X: p[0] * ca + p[2] * sa, Y: p[1] - drop, Z: -p[0] * sa + p[2] * ca, w: a.w };
      if (prev) SS += Math.hypot(qq.X - prev.X, qq.Y - prev.Y, qq.Z - prev.Z);
      qq.S = SS; prev = qq;
      pj(C, qq.X, qq.Y, qq.Z, qq); qq.wp = qq.w * P.k * qq.s;
      S.push(qq);
    }
    const R = rigFrom(P, CF, S, ang);
    // it comes up from beyond the roof's front edge: below the pad's front foot the street hides it
    const pd = padDims(P.spire || CF.spire, CF), edge = pj(C, 0, 0, pd.bd, {}).y + CF.coil.w0 * 0.6 * P.k;
    let n = 0;
    if (drop > 0.5) {
      // the pad and the body's contact shadow on it (growing as it arrives), then the body without its ground,
      // clipped at the edge (the spire and the cables stand above it, so they are never cut)
      const T = P.rig !== false ? drawPlinth(ctx, C, P, P.spire || CF.spire, CF) : null;
      ctx.save(); ctx.globalAlpha *= e * e; contactShadow(ctx, C, P, R, CF, T); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.rect(-1e5, -1e5, 2e5, 1e5 + edge); ctx.clip();
      drawBody(ctx, A, P, CF, R, { noGround: true });
      ctx.restore();
      // sparks where it comes over the edge
      const near = [];
      for (let i = 0; i < S.length && near.length < 6; i += 7) if (Math.abs(S[i].y - edge) < S[i].wp) near.push(S[i]);
      n += emit(18, q, (i) => (near.length && tau < EN_CLIMB ? ((tau * 3 + i * 0.37) % 0.6) : -1), (i, a) => {
        const p = near[i % near.length], f = a / 0.6, sd = hash(i * 3.3 + Math.floor((tau * 3 + i * 0.37) / 0.6) * 1.7) - 0.5;
        sq(ctx, p.x + sd * p.wp * 2.4, edge - f * p.wp * 1.6, Math.max(1, P.k * 1.2 * (1 - f)), i % 3 ? AC.cyan : AC.pink, 0.9 * (1 - f));
      });
    } else drawBody(ctx, A, P, CF, R, {});
    return { particles: n };
  }

  // ======================================================================================== THE VICTORY FINALE
  const FB = { surge0: 0.18, surge1: 0.95, neck1: 1.2, unwind0: 1.6, unwind1: 2.8, blast: 2.8, gone: 2.95, gone2: 3.6 };
  // the order the heads short out in: the outer heads first, the middle head with the weak spot last
  const burstOf = (hd) => (hd.kind === 'front' ? 1.75 : hd.p[0] < 0 ? 1.25 : 1.5);
  // HYDRA OVERLORD: the braided necks unbraid in the reverse of the fusion order (FU_PAIRS: 2, 6, 1, 7, 0, 8)
  // (task PH) UB_GAP 0.152 (was 0.16): the last pair starts at 1.06 s and is gone by 1.5 s, the end of the suit-off
  const UNBRAID = [8, 0, 7, 1, 6, 2], UB_T0 = 0.3, UB_GAP = 0.152, UB_LEN = 0.44;
  const ubStart = (i) => { const j = UNBRAID.indexOf(i); return j < 0 ? -1 : UB_T0 + j * UB_GAP; };
  const jolt = (tau) => (tau < 0.45 ? Math.sin((Math.PI * tau) / 0.45) * (1 - tau / 0.45) * 1.6 : 0);
  // the coil plates that pop off as the cracks reach them (body parameter, birth time)
  const CHIPS = [[0.62, 1.72], [0.44, 1.84], [0.8, 1.95], [0.3, 2.06], [0.95, 2.16], [0.52, 2.27], [0.12, 2.38], [0.71, 2.49], [0.2, 2.6]];
  // the pieces of the coil flung by the blast (body sample ranges)
  const PIECES = [[2, 13], [15, 26], [28, 39], [42, 53], [56, 67], [70, 82]];
  // when a coil piece (samples i0..i1) cracks: from the middle of the coil outward
  const crackAt = (bs) => 1.22 + 1.25 * clamp01(Math.abs(bs - 0.55) / 0.75);

  function finale(ctx, s, k) {
    s = s || {}; afxRead();
    const mega = !!s.mega, kk = kOf(k), was = CALM; CALM = !!s.reduced;
    ctx.save();
    try {
      if (kk <= 0) { (mega ? drawMegaBody : drawBoss)(ctx, s); return { particles: 0 }; }
      return fnFrame(ctx, s, mega, kk * 4);
    } finally { ctx.restore(); CALM = was; }
  }
  // the body's pose at finale time tau (frozen at the final blow; the beats move it)
  function fnPose(A, tau, red) {
    const P0 = A.P, CF0 = A.CF, P = copyPose(P0);
    const j = red ? 0 : jolt(tau), glowIn = ease((tau - 0.3) / 0.9);
    P.tethers = false;                                 // the finale draws the tethers (they snap)
    P.neon = Math.max(P0.neon == null ? 1 : P0.neon, 1.25 * glowIn) * (1 - ease((tau - 2.2) / 0.6) * 0.5);
    const u = red ? 0 : ease((tau - FB.unwind0) / (FB.unwind1 - FB.unwind0)), c = CF0.coil;
    const CF = u > 0 ? coilOf(CF0, { turns: c.turns * (1 - 0.42 * u), R0: c.R0 * (1 + 0.22 * u), R1: c.R1 * (1 + 0.75 * u), y1: c.y1 * (1 - 0.28 * u), rise: c.rise * (1 - 0.3 * u), lean: c.lean + 6 * u }) : CF0;
    const pad = padOf(P0, CF0);
    P.heads = CF0.heads.map((hd, i) => {
      const ov0 = P0.heads[i] || {}, ov = Object.assign({}, ov0), front = hd.kind === 'front', sd = hd.p[0] < 0 ? -1 : 1;
      const ub = A.mega ? ubStart(i) : -1;
      if (ub >= 0) {                                 // a braided neck: it unbraids (the finale draws it from then on)
        ov.dy = (ov.dy || 0) + 3 * j; ov.dp = (ov.dp || 0) - 0.2 * j;
        if (tau >= ub) ov.fade = 0;
        return ov;
      }
      const tb = burstOf(hd);
      ov.visor = (ov0.visor == null ? 1 : ov0.visor) * (1 - ease((tau - tb) / (red ? 0.45 : 0.1)));
      ov.charge = front ? Math.max(ov0.charge || 0, 0.8 * glowIn * (1 - ease((tau - tb) / 0.3))) : Math.max(ov0.charge || 0, 0.3 * glowIn) * (1 - ease((tau - tb) / 0.3));
      if (!ov0.off) {
        const limp = red ? 0 : ease((tau - tb - 0.06) / 0.6);
        ov.dy = (ov0.dy || 0) + 4 * j - 10 * limp; ov.dp = (ov0.dp || 0) - 0.3 * j + 0.75 * limp; ov.dhd = (ov0.dhd || 0) + 0.22 * limp * sd;
        ov.jaw = Math.max(ov0.jaw || 0, 0.22 * glowIn, 0.7 * limp);
        return ov;
      }
      // a flying head: it hovers, shorts out, its thrusters die, its tether snaps and it falls
      ov.thrust = (ov0.thrust == null ? 1 : ov0.thrust) * (1 - ease((tau - tb) / 0.18));
      ov.jaw = Math.max(ov0.jaw || 0, 0.22 * glowIn);
      ov.wy = ov0.wy + 5 * j; ov.wp = (ov0.wp || 0) - 0.25 * j;
      const ts = tb + 0.12;
      if (!red && tau > ts) {
        const f = headFall(ov0, hd, ts, tau, pad);
        ov.wx = f.p[0]; ov.wy = f.p[1]; ov.wz = f.p[2]; ov.whd = ov0.whd + f.spin; ov.wp = (ov0.wp || 0) + f.pitch; ov.jaw = 0.7;
      }
      return ov;
    });
    return { P, CF, u };
  }
  // a flying head's fall from its tether's snap at ts: { p, v, spin, pitch, f }
  function headFall(ov0, hd, ts, tau, pad) {
    const dt = tau - ts, sd = hd.p[0] < 0 ? -1 : hd.p[0] > 0 ? 1 : 0;
    const f = flight([ov0.wx, ov0.wy, ov0.wz], [sd * 14, 10, sd ? 12 : 18], dt, pad, 6.2 * hd.hs);
    // (a slow nose-down pitch: it lands on its jaw or a cheek, never with the hood face-up)
    return { p: f.p, v: f.v, f, spin: (sd || 1) * tumble(1.6, dt, f), pitch: tumble(0.85, dt, f) };
  }
  // a surface point of a prepared tube sample at angle al (screen px) and the outward normal there
  const surfN = (p, al) => { const nx = Math.sin(al) * p.ex + Math.cos(al) * p.fx, ny = -(Math.sin(al) * p.ey + Math.cos(al) * p.fy), l = Math.hypot(nx, ny) || 1; return [nx / l, ny / l]; };
  // my own braid for an unbraiding neck: braidSamples with the strands spread (sep x its radius) and a looser twist
  function braidOpen(C, R, H, frac, n, w0, w1, twist, ph0, sep) {
    const [p0, p1, p2, p3] = neckCtl(R, H);
    const ctr = [];
    for (let i = 0; i <= n; i++) ctr.push(bez3(p0, p1, p2, p3, (i / n) * frac));
    const strands = [[], []];
    for (let i = 0; i <= n; i++) {
      const a = ctr[Math.max(0, i - 1)], b = ctr[Math.min(n, i + 1)], T = norm3(sub3(b, a));
      let N1 = cross3(T, [0, 1, 0]); if (Math.hypot(N1[0], N1[1], N1[2]) < 0.1) N1 = cross3(T, [1, 0, 0]); N1 = norm3(N1);
      const N2 = cross3(T, N1), f = (i / n) * frac, w = lerp(w0, w1, f), rb = w * 0.3 * sep;
      for (let jj = 0; jj < 2; jj++) {
        const an = (ph0 || 0) + f * twist * TAU + jj * Math.PI;
        const off = add3(mul3(N1, Math.cos(an) * rb), mul3(N2, Math.sin(an) * rb));
        const q = add3(ctr[i], off);
        const sm = { bs: f, X: q[0], Y: q[1], Z: q[2], w: w * 0.6, out: norm3(off) };
        pj(C, sm.X, sm.Y, sm.Z, sm); sm.wp = sm.w * C.k * sm.s;
        strands[jj].push(sm);
      }
    }
    for (const st of strands) { let S = 0; for (let i = 0; i < st.length; i++) { if (i) S += Math.hypot(st[i].X - st[i - 1].X, st[i].Y - st[i - 1].Y, st[i].Z - st[i - 1].Z); st[i].S = S; } }
    return strands;
  }


  function fnFrame(ctx, s, mega, tau) {
    const A = startOf(s, mega), CF0 = A.CF, red = !!s.reduced, q = qOf(s), P0 = A.P;
    applyTr(ctx, A.tr);
    const pad = padOf(P0, CF0);
    const pose = fnPose(A, Math.min(tau, FB.blast), red), P = pose.P, CF = pose.CF, R = rigOf(P, CF), C = R.C3, k = P.k;
    const cnt = { n: 0 };
    const items = [];                                   // this frame's items, sorted with the body's own by depth
    const loose = [];                                   // free parts from the blast on (drawn over its light)
    const free = (zk, fn) => { if (AFREE) (tau < FB.blast ? items : loose).push({ zk, fn }); };
    const bodyA = tau < FB.blast ? 1 : 1 - ease((tau - FB.blast) / ((red ? FB.gone2 : FB.gone) - FB.blast));
    // ---- the surge, the seams' light and the cracks on the coil (each with its coil piece, cut as drawSerpent cuts) ----
    const S = R.samples, sh = P.seamShift || 0, step = (1.1 + CF.tail.len) / BODY_N;
    const front = lerp(-CF.tail.len, 1.1, clamp01((tau - FB.surge0) / (FB.surge1 - FB.surge0)));
    const out = 1 - ease((tau - 2.62) / 0.2);           // the coil's light goes as it bursts
    const seamA = clamp01((tau - FB.surge0) / 0.3) * (0.55 + 0.45 * ease((tau - 1.2) / 1.4)) * out;
    const coilItem = (i0, i1) => () => {
      const thin = S[(i0 + i1) >> 1].r < 2.6;
      // behind the surge the spine runs hot
      if (tau > FB.surge0 && S[i0].bs < front && out > 0.01) {
        let a = -1;
        const run = (b) => {
          if (a >= 0 && b > a) {
            bandPath(ctx, S, a, b, (p) => p.as - 0.26, (p) => p.as + 0.26);
            ctx.globalAlpha = 0.78 * out; ctx.fillStyle = AC.hot; ctx.fill();
            ctx.beginPath(); for (let i = a; i <= b; i++) { const p = S[i]; i === a ? ctx.moveTo(surfX(p, p.as), surfY(p, p.as)) : ctx.lineTo(surfX(p, p.as), surfY(p, p.as)); }
            ctx.strokeStyle = AC.core; ctx.lineWidth = Math.max(1, S[a].r * 0.2); ctx.stroke(); ctx.globalAlpha = 1;
          }
          a = -1;
        };
        for (let i = i0; i <= i1; i++) { const ok = S[i].sv > 0.12 && S[i].bs <= front; if (ok && a < 0) a = i; if (!ok) run(i - 1); }
        run(i1);
      }
      // the plate seams light up behind it, more as the break-up comes
      if (!thin && seamA > 0.01) {
        ctx.beginPath();
        for (let i = Math.max(i0, 1); i <= i1; i++) {
          const a = S[i - 1], b = S[i];
          if (b.bs > front || Math.floor((a.S + sh) / 8) === Math.floor((b.S + sh) / 8)) continue;
          for (let qq = 0; qq <= 6; qq++) { const al = -HPI * 0.9 + (qq / 6) * Math.PI * 0.9; qq ? ctx.lineTo(surfX(b, al), surfY(b, al)) : ctx.moveTo(surfX(b, al), surfY(b, al)); }
        }
        ctx.globalAlpha = seamA; ctx.strokeStyle = AC.seam; ctx.lineWidth = Math.max(1, k * 0.75); ctx.stroke(); ctx.globalAlpha = 1;
      }
      // cracks spread from the coil's middle, light bursting out of each in shafts
      const im = (i0 + i1) >> 1, pm = S[im], tc = crackAt(pm.bs), g = ease((tau - tc) / 0.35) * out;
      if (!thin && g > 0.01) {
        const pa = S[Math.max(0, im - 1)], pb = S[Math.min(S.length - 1, im + 1)], zz = [pm, pb, pm, pa, pm];
        ctx.beginPath();
        for (let qq = 0; qq <= 4; qq++) { const al = -1.25 + 2.5 * (qq / 4) * g, p = zz[qq]; qq ? ctx.lineTo(surfX(p, al), surfY(p, al)) : ctx.moveTo(surfX(p, al), surfY(p, al)); }
        ctx.lineJoin = 'round';
        ctx.strokeStyle = AC.crackD; ctx.lineWidth = Math.max(1.5, k * 1.1); ctx.stroke();
        ctx.strokeStyle = AC.crack; ctx.lineWidth = Math.max(1, k * 0.5); ctx.stroke();
        if (!red) {
          const g2 = ease((tau - tc - 0.12) / 0.4) * out;
          for (const sd of [-1, 1]) {
            const al = sd * 1.15 * g, nn = surfN(pm, al), x = surfX(pm, al), y = surfY(pm, al);
            const L = pm.r * (2.2 + 1.6 * hash(im * 3.1 + sd)) * g2;
            wedgeA(ctx, x, y, nn[0], nn[1], L, pm.r * 0.32, AC.shaft, 0.5);
            wedgeA(ctx, x, y, nn[0], nn[1], L * 0.6, pm.r * 0.14, AC.shaftC, 0.65);
          }
          glowU(ctx, surfX(pm, 0), surfY(pm, 0), pm.r * 2.2, 'violet', 0.32 * g);
        }
      }
      // the surge's travelling front
      if (tau > FB.surge0 && tau < FB.surge1) for (let i = i0; i <= i1; i++) {
        const p = S[i]; if (Math.abs(p.bs - front) > step * 0.5 + 1e-9 || p.sv < 0.12) continue;
        const x = surfX(p, p.as), y = surfY(p, p.as);
        glowU(ctx, x, y, p.r * 2.8, 'violet', 0.38); glowU(ctx, x, y, p.r * 1.4, 'cyan', 0.3);
        ctx.fillStyle = AC.core; ctx.beginPath(); ctx.arc(x, y, Math.max(1, p.r * 0.45), 0, TAU); ctx.fill();
        break;
      }
    };
    if (AFX && tau < FB.blast + 0.2) for (let i0 = 0; i0 < S.length - 1; i0 += 6) {
      const i1 = Math.min(S.length - 1, i0 + 6);
      let z = 0; for (let i = i0; i <= i1; i++) z += S[i].zk; z /= (i1 - i0 + 1);
      items.push({ zk: z + 1e-3, fn: coilItem(i0, i1) });
    }
    // ---- the heads: the surge reaching them, the visor bursts, the tethers --------------------------------------------
    const tethers = [];                                 // whole tethers, added once drawSerpent has cut the stumps
    for (const H of R.heads) {
      const hd = H.hd;
      if (mega && ubStart(H.i) >= 0) continue;
      const tb = burstOf(hd), ov0 = P0.heads[H.i] || {}, ts = tb + 0.12;
      // the visor on the side that faces the eye
      const Lc = camVec(C, H.xf.c[0], H.xf.c[1], H.xf.c[2]), vsd = Lc[2] >= 0 ? 1 : -1, vw = xfP(H.xf, onSide(12, 5.6, vsd, 0.5)), vp = pjw(C, vw);
      const inner = ease((tau - 0.5) / 0.7) * (1 - ease((tau - tb) / 0.12)), ba = tau - tb;
      if (AFX && (inner > 0.01 || (ba >= 0 && ba < 0.5))) items.push({ zk: H.zk + 0.9, fn: () => {
        glowU(ctx, vp.x, vp.y, H.hs * 9, 'cyan', 0.34 * inner);
        if (ba >= 0 && ba < 0.5) {
          const e1 = red ? env(ba, 0, 0.5, 0.15, 0.3) * 0.5 : env(ba, 0, 0.5, 0.05, 0.4);
          glowU(ctx, vp.x, vp.y, H.hs * (red ? 10 : 18), 'cyan', 0.55 * e1); glowU(ctx, vp.x, vp.y, H.hs * (red ? 7 : 11), 'violet', 0.4 * e1);
        }
      } });
      // the surge climbs the neck (or the tether) to the head
      if (AFX && tau >= FB.surge1 && tau < FB.neck1 + 0.05) {
        const f = clamp01((tau - FB.surge1) / (FB.neck1 - FB.surge1));
        items.push({ zk: H.zk + 0.8, fn: () => {
          let w;
          const st = R.stumps && R.stumps[H.i];
          if (ov0.off) {
            const a = st ? [st.X, st.Y, st.Z] : R.C.w, b = H.socketW, m = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - Math.abs(b[0] - a[0]) * 0.18 - 6, (a[2] + b[2]) / 2 + 4], uu = 1 - f;
            w = [uu * uu * a[0] + 2 * uu * f * m[0] + f * f * b[0], uu * uu * a[1] + 2 * uu * f * m[1] + f * f * b[1], uu * uu * a[2] + 2 * uu * f * m[2] + f * f * b[2]];
          } else { const c4 = neckCtl(R, H); w = bez3(c4[0], c4[1], c4[2], c4[3], f); }
          const p = pjw(C, w), rr = Math.max(2, H.hs * 3);
          glowU(ctx, p.x, p.y, rr * 1.8, 'cyan', 0.3);
          ctx.fillStyle = AC.core; ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(1, rr * 0.35), 0, TAU); ctx.fill();
        } });
      }
      // the burst's spray of chips and sparks from the visor, through depth
      if (!red && ba >= 0 && ba < 0.7) {
        const F = H.xf.c, U = H.xf.b;
        items.push({ zk: H.zk + 1.0, fn: () => {
          cnt.n += emit(16, q, (i) => (ba < 0.45 + 0.2 * hash(i * 1.3 + H.i) ? ba : -1), (i, a) => {
            const r1 = hash(i * 7.1 + H.i * 3), r2 = hash(i * 3.7 + H.i), r3 = hash(i * 5.3 + 2), life = 0.45 + 0.2 * hash(i * 1.3 + H.i);
            const d = norm3(add3(add3(mul3(F, vsd * (0.6 + r1)), mul3(U, r2 * 1.4 - 0.4)), [0, 0, r3 - 0.3]));
            const sp = (40 + 50 * r1) * H.xf.sc, w = add3(vw, add3(mul3(d, sp * coast(a, 0.6)), [0, -45 * a * a, 0]));
            const p = pjw(C, w), fa = 1 - a / life;
            if (i % 4 === 3) { const p2 = pjw(C, add3(w, mul3(d, -sp * 0.05))); streak(ctx, p2.x, p2.y, p.x, p.y, Math.max(1, k * 0.5), AC.cyanL, fa); }
            else sq(ctx, p.x, p.y, Math.max(1.2, (1.4 + 1.6 * r2) * k * p.s), i % 3 === 0 ? AC.violet : i % 3 === 1 ? AC.cyan : AC.pink, fa);
          });
        } });
      }
      if (!ov0.off || P0.tethers === false) continue;
      // the tether: whole until it snaps (the approved tether), then its two ends whip, droop and fade
      if (tau < ts) { tethers.push(H); continue; }
      const ta = tau - ts;
      if (ta < 0.75) {
        const fade = 1 - ease(ta / (red ? 0.5 : 0.75));
        free(H.zk - 0.5, () => {
          const st = R.stumps && R.stumps[H.i]; if (!st) return;
          const a0 = [st.X, st.Y, st.Z], b0 = H.socketW;
          const half = (from, toward) => {
            ctx.beginPath();
            for (let qq = 0; qq <= 6; qq++) {
              const f = (qq / 6) * 0.5 * (red ? 1 : 1 - 0.55 * ease(ta / 0.5)), w = lerp3(from, toward, f);
              if (!red) { w[1] -= 0.5 * 75 * ta * ta * (qq / 6); w[0] += Math.sin(ta * 14 + qq) * 2 * (qq / 6) * (1 - ta); }
              const p = pjw(C, w); qq ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y);
            }
            ctx.globalAlpha = 0.6 * fade; ctx.strokeStyle = H.i === 1 ? AC.tetherC : AC.tetherP; ctx.lineWidth = Math.max(1, 0.7 * k); ctx.stroke();
            ctx.globalAlpha = 0.85 * fade; ctx.strokeStyle = AC.tetherH; ctx.lineWidth = Math.max(1, 0.54 * k); ctx.stroke(); ctx.globalAlpha = 1;
          };
          ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          half(a0, b0); half(b0, a0);
          ctx.restore();
        });
        if (!red) items.push({ zk: H.zk + 0.2, fn: () => {
          const st = R.stumps && R.stumps[H.i]; if (!st) return;
          const m = pjw(C, lerp3([st.X, st.Y, st.Z], H.socketW, 0.5));
          cnt.n += emit(8, q, (i) => (ta < 0.35 + 0.05 * i ? ta : -1), (i, a) => {
            const an = hash(i * 2.9 + H.i) * TAU, sp = (14 + 18 * hash(i * 1.7)) * k;
            sq(ctx, m.x + Math.cos(an) * sp * a * 2.2, m.y + Math.sin(an) * sp * a * 2.2 + 60 * k * a * a, Math.max(1, k), i % 2 ? AC.pink : AC.cyanL, 1 - a / (0.35 + 0.05 * i));
          });
        } });
      }
      // dust as the fallen head hits the roof
      if (!red && tau < FB.blast + 0.6) {
        const hf = headFall(ov0, hd, ts, Math.min(tau, FB.blast), pad), la = ta - hf.f.T;
        if (hf.f.on && la >= 0 && la < 0.6) {
          const p = pjw(C, [hf.p[0], hf.p[1] - 5 * hd.hs, hf.p[2]]);
          items.push({ zk: H.zk + 0.4, fn: () => {
            cnt.n += emit(10, q, () => la, (i, a) => {
              const sd = (i / 9 - 0.5) * 2, f = a / 0.6;
              lumpA(ctx, p.x + sd * H.hs * 14 * easeOut(f), p.y - H.hs * 4 * f * (0.5 + hash(i)), H.hs * (3 + 3 * f), i, AC.dust, 0.55 * (1 - f));
            });
          } });
        }
      }
    }
    // ---- HYDRA OVERLORD: the braided necks unbraid back into sparks ---------------------------------------------------
    if (mega && AUB) for (const H of R.heads) {
      const ub = ubStart(H.i);
      if (ub < 0 || tau < ub) continue;
      const u = clamp01((tau - ub) / UB_LEN), nw = CF.neckW, eu = ease(u);
      const hdA = red ? 1 - eu : 1 - ease(u / 0.5), strA = red ? 1 - eu : 1 - ease((u - 0.55) / 0.45), wm = red ? 1 : 1 - 0.3 * eu;
      const strands = braidOpen(C, R, H, red ? 1 : 1 - 0.85 * eu, 18, nw[0] * 1.05 * wm, nw[1] * 1.05 * wm, red ? 2.4 : 2.4 * (1 - 0.6 * eu), H.i * 0.9, red ? 1 : 1 + 2.4 * eu);
      if (strA > 0.003) for (const sd of strands) {
        tubePrep(C, sd, k, (i, p) => p.out);
        let z = 0; for (const p of sd) z += p.zk; z /= sd.length;
        const so = { pal: TP.strand, palB: TP.snakeB, neon: (P.neon == null ? 1 : P.neon) * strA, t: P.t, reduced: P.reduced, seamEvery: 5, neonCol: HY.cyan, pulseCol: HY.cyanHot, stripeW: 0.2, alpha: strA, pulseScale: 0.6 };
        items.push({ zk: z + 0.2, fn: () => tubePiece(ctx, C, sd, so, 0, sd.length - 1, clamp01(-z / 40) * 0.6) });
      }
      if (hdA > 0.003) {
        const dimH = H.zk < -8 && P.rig !== false ? 1 : 0;
        items.push({ zk: H.zk + 0.6, fn: () => drawHead(ctx, C, H, P, { dmg: true, dim: dimH, alpha: hdA }) });
      }
      // sparks from the head as it goes and from the strands' ends as they draw back
      // (task PH) the sparks stop at ub + UB_LEN itself: u = (tau - ub) / UB_LEN rounds to just under 1 at 1.5 s
      if (!red && tau < ub + UB_LEN) {
        const ends = strands.map((sd) => sd[sd.length - 1]), ua = u * UB_LEN;
        items.push({ zk: H.zk + 0.9, fn: () => {
          const hp = pjw(C, H.xf.o);
          glowU(ctx, hp.x, hp.y, H.hs * 16, 'cyan', 0.4 * env(u, 0, 0.6, 0.05, 0.5));
          cnt.n += emit(22, q, (i) => { const b = (i % 11) * 0.04; return ua >= b && ua < b + 0.4 ? ua - b : -1; }, (i, a) => {
            const fromHead = i < 11, r1 = hash(i * 4.3 + H.i * 7), r2 = hash(i * 2.1 + H.i), an = r1 * TAU, el = r2 * 2 - 0.6;
            const o0 = fromHead ? H.xf.o : [ends[i % 2].X, ends[i % 2].Y, ends[i % 2].Z];
            const d = [Math.cos(an) * Math.cos(el), Math.sin(el), Math.sin(an) * Math.cos(el)], sp = (fromHead ? 70 : 40) * (0.5 + r1);
            const w = add3(o0, add3(mul3(d, sp * coast(a, 0.5)), [0, -30 * a * a, 0])), p = pjw(C, w), fa = 1 - a / 0.4;
            if (i % 3 === 0) { const p2 = pjw(C, add3(w, mul3(d, -sp * 0.06))); streak(ctx, p2.x, p2.y, p.x, p.y, Math.max(1, k * 0.6), AC.cyanL, fa); }
            else sq(ctx, p.x, p.y, Math.max(1.2, (1.6 + 1.4 * r2) * k * p.s), i % 2 ? AC.cyan : AC.pink, fa);
          });
        } });
      }
    }
    // ---- the popped plates (free parts): they fly off the cracks, tumble and land ---------------------------------------
    if (!red) for (let j = 0; j < CHIPS.length; j++) {
      const bs = CHIPS[j][0], tb = CHIPS[j][1]; if (tau < tb) continue;
      const pb = fnPose(A, tb, red), cp = coilPt(bs, pb.P, pb.CF), o0 = cp.p, rr = Math.hypot(o0[0], o0[2]) || 1;
      const ou = [o0[0] / rr, 0, o0[2] / rr], v0 = add3(mul3(ou, 34 + 18 * hash(j * 2.3)), [0, 46 + 20 * hash(j * 1.1), 10 * (hash(j * 3.9) - 0.3)]);
      const f = flight(add3(o0, mul3(ou, cp.w * 0.5)), v0, tau - tb, pad, 1.2);
      const ax = norm3([hash(j * 5.1) - 0.5, 0.4, hash(j * 6.7) - 0.5]), fr = turnFr(frame(Math.atan2(ou[2], ou[0]) + HPI, 0), ax, tumble(8 + 4 * hash(j), tau - tb, f));
      const xf = XF(f.p, fr, cp.w * 0.62);
      free(pjw(C, f.p).zk, () => drawPart(ctx, C, A_CHIP, xf, { rimPx: Math.max(0.8, k * 0.5) }));
    }
    // ---- draw: the body (fading inside the blast) with this frame's items, then the blast over it ----------------------
    const o = { extraItems: () => {
      for (const H of tethers) { const st = R.stumps && R.stumps[H.i]; if (st) items.push({ zk: (st.zk + H.zk) / 2, fn: () => tether3(ctx, C, [st.X, st.Y, st.Z], H.socketW, P, H.i) }); }
      return items;
    } };
    bodyAt(ctx, A, P, CF, R, o, mega ? { on: 1 - 0.7 * ease((tau - 1.6) / 0.9) } : undefined, bodyA);
    if (tau >= FB.blast) cnt.n += fnBlast(ctx, A, P, CF, R, tau - FB.blast, red, q, pad, loose);
    return { particles: cnt.n };
  }
  // the blast at 2.8 s: its light, then the parts it flings (over the light, so they stay in view), then its pixel
  // blocks, fire and smoke. P, CF, R: the pose at the blast.
  function fnBlast(ctx, A, P, CF, R, dt, red, q, pad, loose) {
    const C = R.C3, k = P.k, mega = A.mega, top = A.CF.top, big = mega ? 1.3 : 1;
    const Bc = [0, lerp(CF.coil.y0, CF.coil.rise, 0.45), 0], bp = pjw(C, Bc), kb = k * bp.s;
    if (red) { glowU(ctx, bp.x, bp.y, top * 0.42 * kb, 'violet', 0.4 * env(dt, 0, 1.0, 0.45, 0.5)); return 0; }
    let n = 0;
    const e = env(dt, 0, 1.0, 0.12, 0.75);
    glowU(ctx, bp.x, bp.y, top * 0.95 * big * kb, 'pink', 0.42 * e); glowU(ctx, bp.x, bp.y, top * 0.6 * big * kb, 'violet', 0.5 * e);
    glowU(ctx, bp.x, bp.y, top * 0.24 * big * kb, 'cyan', 0.55 * e);
    // the ring on the roof (wider for the Overlord)
    if (AFX && dt < 0.75) {
      const rr = top * (mega ? 1.7 : 1.15) * easeOut(dt / 0.7), fa = 1 - ease(dt / 0.75);
      for (const [col, f, lw] of [[AC.ringP, 1, 3], [AC.ringC, 0.82, 1.6]]) {
        ctx.beginPath();
        for (let qq = 0; qq <= 40; qq++) { const an = (qq / 40) * TAU, p = pj(C, Math.cos(an) * rr * f, pad.h, Math.sin(an) * rr * f, {}); qq ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
        ctx.globalAlpha = 0.8 * fa; ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, lw * k); ctx.stroke(); ctx.globalAlpha = 1;
      }
    }
    // the parts: the heads, the collar ring, the coil's pieces and (Overlord) the halo, flung out through depth
    const parts = loose.slice();
    if (AFREE) {
      const out2 = (p) => { const r = Math.hypot(p[0], p[2]); return r > 1 ? [p[0] / r, 0, p[2] / r] : [p[0] >= 0 ? 1 : -1, 0, 0]; };
      for (const H of R.heads) {
        if (mega && ubStart(H.i) >= 0) continue;
        const hd = H.hd, ov = P.heads[H.i] || {}, p0 = H.xf.o, F = H.xf.a;
        let v28 = [0, 0, 0], on = false;
        if ((A.P.heads[H.i] || {}).off) { const hf = headFall(A.P.heads[H.i], hd, burstOf(hd) + 0.12, FB.blast, pad); v28 = hf.v; on = hf.f.on; }
        const whd0 = ov.off ? ov.whd : Math.atan2(F[2], F[0]), wp0 = ov.off ? ov.wp || 0 : Math.asin(clamp(-F[1], -1, 1)), dirH = out2(p0);
        const v = add3(v28, add3(mul3(dirH, on ? 26 : 48), [0, on ? 42 : 72, 20]));
        const f = flight(p0, v, dt, pad, 6.2 * hd.hs), sd = dirH[0] >= 0 ? 1 : -1;
        const H2 = headAt(C, CF, H.i, k, { wx: f.p[0], wy: f.p[1], wz: f.p[2], whd: whd0 + sd * tumble(2.2, dt, f), wp: wp0 + tumble(1.1, dt, f), visor: 0, thrust: 0, jaw: 0.7 });
        parts.push({ zk: H2.zk, fn: () => drawHead(ctx, C, H2, P, { dmg: true }) });
      }
      // the collar ring
      {
        const yaw = P.yaw || 0, fr0 = { F: [Math.cos(-yaw), 0, Math.sin(-yaw)], U: [0, 1, 0], L: [0, 0, 0] }; fr0.L = cross3(fr0.F, fr0.U);
        const f = flight(add3(R.C.w, [0, 0.6, 0]), [0, 95, 22], dt, pad, CF.collarR * 0.25), fr = turnFr(fr0, norm3([1, 0, 0.4]), tumble(5, dt, f));
        const xf = XF(f.p, fr, CF.collarR), z = pjw(C, f.p).zk;
        parts.push({ zk: z, fn: () => drawPart(ctx, C, PART.collar, xf, { rimPx: Math.max(1, k * 0.8) }) });
      }
      // pieces of the coil
      const S = R.samples;
      PIECES.forEach(([a, b], j) => {
        if (b >= S.length) return;
        let c = [0, 0, 0]; for (let i = a; i <= b; i++) c = add3(c, [S[i].X, S[i].Y, S[i].Z]); c = mul3(c, 1 / (b - a + 1));
        const v = mul3(add3(mul3(out2(c), 40 + 25 * hash(j * 1.9)), [0, 62 + 30 * hash(j * 2.7), 34 * (hash(j * 4.1) - 0.35)]), big);
        const f = flight(c, v, dt, pad, S[(a + b) >> 1].w * 0.5), ax = norm3([hash(j * 3.3) - 0.5, hash(j * 7.7) - 0.5, hash(j * 5.5) - 0.5]), an = tumble(5 + 4 * hash(j), dt, f);
        const pts = [];
        let z = 0;
        for (let i = a; i <= b; i++) {
          const s0 = S[i], d = rotAx([s0.X - c[0], s0.Y - c[1], s0.Z - c[2]], ax, an), W = add3(f.p, d);
          const sm = { bs: s0.bs, X: W[0], Y: W[1], Z: W[2], w: s0.w, S: s0.S, nrm: rotAx(coilStripeN(i, s0), ax, an) };
          pj(C, sm.X, sm.Y, sm.Z, sm); sm.wp = sm.w * k * sm.s; z += sm.zk; pts.push(sm);
        }
        z /= pts.length;
        parts.push({ zk: z, fn: () => { tubePrep(C, pts, k, (i, p) => p.nrm); tubePiece(ctx, C, pts, { pal: TP.hydra, palB: TP.hydraB, neon: 0.6, t: P.t, reduced: false, seamEvery: 8 }, 0, pts.length - 1, 0.25); } });
      });
      // the Overlord's halo flies apart
      if (mega) {
        const Hf = haloFrame(R), rot = 0.16 * P.t;
        for (let qh = 0; qh < 12; qh++) {
          const xf = haloSegXF(Hf, qh, rot), cw = xfP(xf, [0.95, 0, 0]), dirS = norm3(sub3(cw, Hf.ctr));
          const v = add3(mul3(dirS, 80 + 30 * hash(qh * 2.2)), [0, 36, 26]), f = flight(cw, v, dt, pad, 2), ax = norm3(add3(Hf.N, mul3(dirS, 0.6))), an = tumble(6 + 3 * hash(qh), dt, f);
          const a2 = rotAx(xf.a, ax, an), xf2 = { o: sub3(f.p, mul3(a2, 0.95 * xf.sc)), a: a2, b: rotAx(xf.b, ax, an), c: rotAx(xf.c, ax, an), sc: xf.sc };
          parts.push({ zk: pjw(C, f.p).zk, fn: () => drawPart(ctx, C, PART.haloSeg, xf2, { rimPx: Math.max(0.8, C.k * 0.7) }) });
        }
      }
    }
    parts.sort((a, b) => a.zk - b.zk);
    for (const it of parts) it.fn();
    // the sphere of neon pixel blocks, far to near
    if (AFX) {
      const N = mega ? 140 : 100, blocks = [], life = (i) => 0.55 + 0.42 * hash(i * 1.91 + 0.3);
      n += emit(N, q, (i) => (dt < life(i) ? dt : -1), (i, a) => {
        const y = 1 - (2 * (i + 0.5)) / N, rr = Math.sqrt(Math.max(0, 1 - y * y)), th = i * 2.39996;
        const d = [rr * Math.cos(th), y * 0.85 + 0.15, rr * Math.sin(th)], sp = (top * big * (0.5 + 0.5 * hash(i * 1.37))) / 0.55;
        const w = add3(Bc, add3(mul3(d, sp * coast(a, 1.0)), [0, -20 * a * a, 0])), p = pjw(C, w), L = life(i);
        blocks.push({ zk: p.zk, x: p.x, y: p.y, sz: Math.max(1.5, (2.2 + 2 * hash(i * 2.71)) * big * 0.85 * k * p.s), col: A_BLOCK[i % A_BLOCK.length], a: 1 - ease((a - L * 0.55) / (L * 0.45)) });
      });
      blocks.sort((a, b) => a.zk - b.zk);
      for (const b of blocks) sq(ctx, b.x, b.y, b.sz, b.col, b.a);
      // fire puffs at the burst, then smoke rising round the spire
      n += emit(10, q, (i) => (dt < 0.5 + 0.03 * i ? dt : -1), (i, a) => {
        const an = (i / 10) * TAU, f = a / (0.5 + 0.03 * i), r = top * 0.28 * big * kb * easeOut(f);
        lumpA(ctx, bp.x + Math.cos(an) * r, bp.y + Math.sin(an) * r * 0.6 - top * 0.1 * kb * f, top * (0.06 + 0.04 * hash(i)) * big * kb * (1 + f), i * 1.3, i % 3 ? AC.ember : AC.violet, 0.5 * Math.min(1, a / 0.08) * (1 - f));
      });
      n += emit(8, q, (i) => (dt >= 0.3 + 0.06 * i ? dt - 0.3 - 0.06 * i : -1), (i, a) => {
        const f = clamp01(a / 0.9), x = bp.x + (hash(i * 3.1) - 0.5) * top * 0.7 * kb + Math.sin(a * 2 + i) * 4 * k, y = bp.y + top * 0.15 * kb - f * top * 0.5 * kb;
        lumpA(ctx, x, y, top * (0.07 + 0.05 * f) * big * kb, i * 2.2, AC.smoke, 0.5 * Math.min(1, a / 0.2) * (1 - f));
      });
    }
    return n;
  }

  // ======================================================================================== THE ESCAPE
  function escape(ctx, s, k) {
    s = s || {}; afxRead();
    const mega = !!s.mega, kk = kOf(k), was = CALM; CALM = !!s.reduced;
    ctx.save();
    try {
      if (kk <= 0) { (mega ? drawMegaBody : drawBoss)(ctx, s); return { particles: 0 }; }
      return esFrame(ctx, s, mega, kk * 3);
    } finally { ctx.restore(); CALM = was; }
  }
  // the power cable it runs along: its own (on the cable already), the approved one on that side, else a new line from
  // the mast (made: it fades in)
  function esCable(P, CF, dir) {
    if (P.cab && P.blend > 0) return { cb: P.cab, made: false };
    for (const cb of P.cables || []) if (dir > 0 ? cb.bx > P.x + 1 && cb.ax <= P.x + 60 * P.k : cb.ax < P.x - 1 && cb.bx >= P.x - 60 * P.k) return { cb, made: false };
    const sp = P.spire || CF.spire, C = P.cam || mkCam(P.x, P.G, P.k, P.camO);
    const tip = pj(C, dir * ((sp.arm || 7) - 0.4), sp.arm ? -sp.cableY + 0.2 : sp.h * 0.72, 0, {}), xEnd = P.x + dir * 340 * P.k, rise = 36 * P.k;
    const cb = dir > 0 ? { ax: tip.x, ay: tip.y, bx: xEnd, by: tip.y - rise, sag: Math.abs(xEnd - tip.x) * 0.075 } : { ax: xEnd, ay: tip.y - rise, bx: tip.x, by: tip.y, sag: Math.abs(xEnd - tip.x) * 0.075 };
    return { cb, made: true };
  }
  // the collar's world point (rigOf's last body sample) without building the rig
  const collarW = (P, CF) => { const a = coilPt(1.1, P, CF).p; return P.cab && P.blend > 0 ? lerp3(a, cablePt(1.1, P, CF).p, P.blend) : a; };
  function esFrame(ctx, s, mega, tau) {
    const A = startOf(s, mega), P0 = A.P, CF = A.CF, red = !!s.reduced;
    applyTr(ctx, A.tr);
    const P = copyPose(P0);
    if (red) {                                       // reduced: it fades out on the spot
      const R = rigOf(P, CF);
      bodyAt(ctx, A, P, CF, R, {}, undefined, 1 - ease((tau - 0.25) / 2.5));
      return { particles: 0 };
    }
    P.t = P0.t + tau;
    const k = P0.k, onCab = !!(P0.cab && P0.blend > 0), dir = onCab ? (P0.cab.dir < 0 ? -1 : 1) : (P0.yaw || 0) < 0 ? -1 : 1;
    const E = esCable(P0, CF, dir);
    const Lb = 124 * k * (mega ? 1.5 : 1), lam = 42 * k * (mega ? 1.4 : 1), V = (mega ? 150 : 170) * k;
    const t0 = onCab ? 0.35 : 0.9, ramp = tau < t0 ? 0 : tau < t0 + 1 ? ((tau - t0) * (tau - t0)) / 2 : 0.5 + (tau - t0 - 1);
    const xh0 = onCab ? P0.cab.xh : P0.x + dir * (12 * k + Lb);
    P.blend = (onCab ? P0.blend : 0) + (1 - (onCab ? P0.blend : 0)) * ease((tau - 0.3) / 1.1);
    // its neon powers down as it turns to flee (0-0.3 s), before it reshapes onto the cable: the spine's glow stays too
    // weak to lift the coil's pale highlight to near-white where the rim light crosses it
    P.neon = (P0.neon == null ? 1 : P0.neon) * (1 - 0.6 * ease(tau / 0.3));
    P.cab = Object.assign({}, E.cb, onCab ? {} : { L: Lb, lam, slide: 0 }, { xh: xh0 + dir * V * ramp, dir });
    const look = ease((tau - 0.1) / 0.8);
    P.yaw = lerp(P0.yaw || 0, 0.55 * dir, look);
    // the attack is over: jaws and charge die down. Heads on their necks ride with the collar and lift as it turns;
    // flying heads keep with the collar on their tethers
    const c0 = collarW(P0, CF), c1 = collarW(P, CF), cy = Math.cos(P.yaw), sy = Math.sin(P.yaw);
    const calm = 1 - ease(tau / 0.4);
    P.heads = CF.heads.map((hd, i) => {
      const ov0 = P0.heads[i] || {}, ov = Object.assign({}, ov0);
      ov.jaw = (ov0.jaw || 0) * calm; ov.charge = (ov0.charge || 0) * calm;
      if (ov0.off) {
        const off0 = sub3([ov0.wx, ov0.wy, ov0.wz], c0), offT = add3(yawV(hd.p, cy, sy), [0, 6, 8]), w = add3(c1, lerp3(off0, offT, ease((tau - 0.15) / 1.1)));
        ov.wx = w[0]; ov.wy = w[1]; ov.wz = w[2];
        ov.whd = ov0.whd + wrapA((hd.kind === 'front' ? HPI : dir > 0 ? 0.25 : Math.PI - 0.25) - ov0.whd) * look; ov.wp = lerp(ov0.wp || 0, 0.12, look);
      } else {
        ov.dp = (ov0.dp || 0) * (1 - look) - 0.1 * look;
      }
      return ov;
    });
    if (E.made) lineA(ctx, E.cb, P, ease(tau / 0.35));
    const R = rigOf(P, CF);
    bodyAt(ctx, A, P, CF, R, {}, undefined, 1 - ease((tau - 2.0) / 0.95));
    return { particles: 0 };
  }

  // ======================================================================================== beats, bounds
  const finaleBeats = [
    { t: 0, label: 'Inner glow', line: 'It staggers and freezes; a surge runs up its neon spine from the coil to the heads.' },
    { t: 1.2, label: 'Break-up', line: 'The heads short out one by one in visor bursts, the tethers snap and the coil unwinds round the spire.' },
    { t: 2.8, label: 'Final explosion', flash: 0.35, shake: 14, line: 'It bursts in a sphere of neon pixel blocks and flings its heads and coil across the roof.' },
    { t: 3.3, label: 'Debris settles', line: 'The pieces land on the roof and smoke rises round the spire.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ];
  const finaleBeatsMega = [
    { t: 0, label: 'Inner glow', line: 'The Overlord staggers and freezes; a surge starts up its neon spine.' },
    { t: 0.3, label: 'Necks unbraid', line: 'The six braided necks unbraid back into sparks, the last pair braided first.' },
    { t: 1.2, label: 'Break-up', line: 'Its own three heads short out in visor bursts and the coil unwinds round the spire.' },
    { t: 2.8, label: 'Final explosion', flash: 0.45, shake: 14, line: 'A bigger sphere of neon pixel blocks with a wider ring flings its heads, halo and coil apart.' },
    { t: 3.3, label: 'Debris settles', line: 'The pieces land on the roof and smoke rises round the spire.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ];
  const entranceBeats = [
    { t: 0, label: 'From the street', line: 'Dark and tucked, it rises from the street over the roof edge.' },
    { t: 0.6, label: 'Up the spire', line: 'It corkscrews up round the spire into its coil.' },
    { t: 1.2, label: 'Lights up', line: 'Its neon lights up from the coil to the visors.' },
    { t: 2.25, label: 'Hiss', line: 'It rears and hisses at the tanks.' },
    { t: 3.0, label: 'Fight', line: 'The clock starts.' },
  ];
  const escapeBeats = [
    { t: 0, label: 'Onto the cable', line: 'Its neon dims as it turns and climbs onto its power cable.' },
    { t: 0.9, label: 'Slithers off', line: 'It races along the cable, off the spire and out over the city.' },
    { t: 2.0, label: 'Into the city', line: 'It fades into the haze of the skyline.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  const escapeBeatsMega = [
    { t: 0, label: 'Onto the cable', line: 'The neon of the Overlord dims as it turns and climbs onto its power cable.' },
    { t: 0.9, label: 'Slithers off', line: 'Nine heads high, it races along the cable out over the city.' },
    { t: 2.0, label: 'Into the city', line: 'It fades into the haze of the skyline.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ];
  for (const a of [finaleBeats, finaleBeatsMega, entranceBeats, escapeBeats, escapeBeatsMega]) { a.forEach(Object.freeze); Object.freeze(a); }
  // the reach in body heights (the form's height in tank heights times these), either facing, measured over every
  // approved start pose by renderers.mjs (bounds) and rounded up; the power cables of the approved views set the sides
  const A_REACH = {
    entrance: { n: { side: 3.04, top: 1.47 } },
    finale: { n: { side: 3.04, top: 1.79 }, m: { side: 1.84, top: 1.09 } },
    escape: { n: { side: 3.88, top: 1.92 }, m: { side: 1.84, top: 1.4 } },
  };
  const up3 = (v) => Math.ceil(v * 1000 - 1e-9) / 1000;
  function animBounds(kind, size, mega) {
    const R0 = A_REACH[kind];
    if (!R0) return null;
    const r = (mega && R0.m) || R0.n, hu = mega ? MEGA_TANKS : S_TANKS * (SIZE_MUL[size] || 1);
    return { l: up3(r.side * hu), r: up3(r.side * hu), top: up3(r.top * hu) };
  }
  // QA switch (task PH, renderers.mjs; the WB_ANIM_FX pattern, off unless a QA page sets globalThis.WB_ANIM_BLD = false):
  // the three renderers' frames without the building the hydra coils on (its pad, the spire, its power cables and the
  // escape's new line). The building is drawn at full width in every frame, so flip.mjs's silhouette of the whole frame
  // never narrows; this twin frame shows the body's own, where a flat flip or squash of the body would show. Every
  // building draw still runs, with the same result (the pad top the contact shadow sits on), but inside an empty clip,
  // so it leaves no pixel; the module's bindings are put back before the call returns.
  let BLD_CLIP = null;
  function qaBld(f) {
    return function (ctx, s, k) {
      if (globalThis.WB_ANIM_BLD !== false) return f.call(this, ctx, s, k);
      const p0 = drawPlinth, c0 = drawCable, s0 = drawSpire3, l0 = lineA;
      if (!BLD_CLIP) { BLD_CLIP = new Path2D(); BLD_CLIP.rect(0, 0, 0, 0); }
      const hide = (g) => function (c) { c.save(); c.clip(BLD_CLIP); try { return g.apply(this, arguments); } finally { c.restore(); } };
      drawPlinth = hide(p0); drawCable = hide(c0); drawSpire3 = hide(s0); lineA = hide(l0);
      try { return f.call(this, ctx, s, k); } finally { drawPlinth = p0; drawCable = c0; drawSpire3 = s0; lineA = l0; }
    };
  }

  // ======================================================================================
  // THE GAME'S POSE (Plan C task C10, edit a; ruling C10-N2). With s.game the boss is drawn from the boss script:
  // s.pose is public/wb/boss-script.js artPoseAt's module-shaped pose (t, x01, groundY01, face, yaw, act, phase,
  // size (none in the mega form), mega, and pose: the scene's body pose at the world frame, size M's scale; the
  // Overlord's own) and s.P the projection ({x(x01), y(y01), u}). The drawing side adds what the script's header
  // says it adds: x = P.x(x01), groundY = P.y(groundY01), u (s.u, else P.u), and on a copy of the body pose hp
  // (s.hp, default 1; the damage stage follows from it) and reduced (s.reduced); s.qaPart, s.qaWorld, s.qaBone,
  // s.cine and s.quality pass through. The pose is then drawn as the QA pass-through draws a scene's (drawPose),
  // placed and scaled about its ground point. Without s.game, s is drawn exactly as before.
  // ======================================================================================
  function gameS(s) {
    if (!s || !s.game) return s;
    const a = s.pose, P = s.P;
    if (!a || typeof a !== 'object' || !a.pose || typeof a.x01 !== 'number') throw new TypeError('hydra: s.game needs s.pose, the boss script\'s artPoseAt pose (with its x01 and pose)');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function') throw new TypeError('hydra: s.game needs s.P = {x(x01), y(y01), u}');
    const u = s.u > 0 ? s.u : P.u;
    if (!(u > 0)) throw new TypeError('hydra: s.game needs a tank height in px, s.u or s.P.u');
    const o = {};
    for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01' && k !== 'pose') o[k] = a[k];
    o.x = P.x(a.x01); o.groundY = P.y(a.groundY01); o.u = u;
    o.hp = typeof s.hp === 'number' ? s.hp : 1;
    o.reduced = !!s.reduced;
    o.pose = Object.assign({}, a.pose, { hp: o.hp, reduced: o.reduced });
    for (const k of ['qaPart', 'qaWorld', 'qaBone', 'cine', 'quality']) if (s[k] !== undefined) o[k] = s[k];
    return o;
  }
  // the weak spot's core (rigOf's H.core) where draw / drawMega draw it: {x, y, r} in px, r the circle round the
  // gold diamond (CORE_PTS: 5.4 to 13.8 along the head, half its length) at the head's own scale
  const CORE_R = (13.8 - 5.4) / 2;
  function coreAt(s, mega) {
    const A = startOf(s || {}, mega), R = rigOf(A.P, A.CF), H = R.heads[mega ? 4 : 1], tr = A.tr, fe = tr ? tr.f : 1;
    return tr ? { x: tr.x + (H.core.x - tr.x0) * fe, y: tr.G + (H.core.y - tr.G0) * fe, r: CORE_R * H.hs * fe } : { x: H.core.x, y: H.core.y, r: CORE_R * H.hs };
  }

  // ======================================================================================
  // THE ATTACKS (Plan C task C10, edit c; ruling C10-N1): attacks[weaponId].draw(ctx, a, k, P) draws the AttackRecord
  // a, k seconds after a.t0, through P = { x(x01), y(y01), u, ground(x01) -> y01, from, layer: 'back' | 'front',
  // reduced, quality }: x01 / y01 fractions of the fight's frame (WB_FX .. WB_FX + WB_FW by WB_H world units,
  // public/wb/wb-const.js), u one tank height in px, from the boss's module-shaped pose (artPoseAt) at a.t0 + release
  // x (impactAt - t0) (attacks[id].release), 'back' drawn before the boss and 'front' after it. Optional: P.at(kk),
  // the boss's module-shaped pose kk s after t0, for what leaves the heads as they move (without it, from P.from).
  // minion_spark_snake's P.from is the spark snake's {x01, face}. The heads are placed as draw / drawMega place the
  // body through the same P (placeP), so what leaves a mouth lines up with the body drawn. Markers, damage numbers,
  // the EMP label and lock, callouts, shake and flash are not drawn here: C12 draws its own. P.quality 2 | 1 | 0
  // (default 2; ruling C10-N11) thins each burst of particles to nq(n, quality) (aq): the darts' and the missiles'
  // impact sparks, chips, blocks and puffs, the pulse's ground sparks, the beams' sparks. The darts, missiles,
  // trails, rings, beams and bolts are the attacks themselves, never thinned. The approved scene() draws every
  // weapon through these same pieces (drawSalvos, misShadow / misFly, empCharge / empBlast, gridBeams, zapBolt)
  // with its own placements and times, so its frames are the frames it drew before. Here the placements are
  // DERIVED from the record (each rule marked below) and the art's own times are scaled into [t0, impactAt] as the
  // boss script scales the body's (ruling C9-F2): art time T = k off / Tk up to the impact (Tk = (impactAt - t0) /
  // 1000, off the art's impact time from the beat's start), then at the art's own speed.
  // ======================================================================================
  const WFX = 18900, WFW = 12000;                      // public/wb/wb-const.js WB_FX, WB_FW
  const mx01 = (wx) => (wx - WFX) / WFW;
  // a module-shaped pose placed in P's px as drawPose places it (scaled by f about its ground point), as a pose: the
  // cable run's wave keeps its phase
  function placeP(a, P) {
    const Q = a.pose, mega = !!a.mega, u = P.u, x = P.x(a.x01), G = P.y(a.groundY01);
    const f = (mega ? (MEGA_TANKS * u) / OVER.top : (S_TANKS * u * (SIZE_MUL[a.size] || 1)) / HYDRA.top) / Q.k;
    const X = (v) => x + (v - Q.x) * f, Y = (v) => G + (v - Q.G) * f;
    const cb = (c) => ({ ax: X(c.ax), ay: Y(c.ay), bx: X(c.bx), by: Y(c.by), sag: c.sag * f });
    const out = copyPose(Q);
    out.x = x; out.G = G; out.k = Q.k * f; out.reduced = !!P.reduced;
    if (Q.cab) out.cab = Object.assign(cb(Q.cab), { xh: X(Q.cab.xh), dir: Q.cab.dir, L: Q.cab.L * f, lam: Q.cab.lam * f, slide: (Q.cab.slide || 0) * f + Q.x * f - x });
    if (Q.cables) out.cables = Q.cables.map(cb);
    if (Q.camO) out.camO = { kRef: Q.camO.kRef * f };
    return rigOf(out, mega ? OVER : HYDRA);
  }
  // the attacks' W: the scenes' sc in shape (st.gy, u, r, k, kOv, cam, L, bossAt) for the record at k, and tl, its
  // art time
  function atkW(ctx, a, k, P, off, boss) {
    if (!a || typeof a !== 'object') throw new TypeError('hydra attacks: a is an AttackRecord');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || !(P.u > 0) || typeof P.ground !== 'function') throw new TypeError('hydra attacks: P = {x(x01), y(y01), u, ground(x01), from, layer}');
    if (P.layer !== 'back' && P.layer !== 'front') throw new TypeError('hydra attacks: P.layer is \'back\' or \'front\', not ' + String(P.layer));
    const w = P.x(1) - P.x(0), Tk = (a.impactAt - a.t0) / 1000;
    const W = { u: P.u, r: P.u / 1.59, L: 1e6, red: !!P.reduced, q: P.quality === 0 || P.quality === 1 ? P.quality : 2, st: { gy: (sx) => P.y(P.ground((sx - P.x(0)) / w)) } };
    W.tl = !(Tk > 0) ? k : k <= Tk ? (k * off) / Tk : off + (k - Tk);
    if (!boss) return W;
    if (!P.from || typeof P.from !== 'object' || !P.from.pose) throw new TypeError(`hydra ${a.weapon}: P.from, the boss's artPoseAt pose at release`);
    const kOf = (tt) => (!(Tk > 0) ? tt : tt <= off ? (tt * Tk) / off : Tk + (tt - off));
    const R0 = placeP(P.from, P), at = typeof P.at === 'function' ? P.at : null;
    W.from = P.from; W.cam = R0.C3; W.k = W.kOv = R0.C3.k;
    W.bossAt = (tt) => (at ? placeP(at(kOf(tt)), P) : R0);
    return W;
  }
  const markerOf = (a, kind, id) => {
    const m = (a.markers || []).find((q) => q && q.k === kind);
    if (!m) throw new RangeError(`hydra ${id}: record ${a.id} has no ${kind} marker`);
    return m;
  };
  // ---- neon_darts (viewP1, viewP2): three darts, the first landing 1.5 s after its strip shows, each 0.42 s in
  // flight, 0.12 s apart (addSalvo) ----
  const DARTS = { off: 1.5, flight: 0.42 };
  function drawDarts(ctx, a, k, P) {
    const W = atkW(ctx, a, k, P, DARTS.off, true);
    if (P.layer !== 'front') return;
    const st = markerOf(a, 'strip', 'neon_darts'), fr = W.from, mid = mx01((st.x0 + st.x1) / 2);
    // DERIVED (the boss script's beat): phase 1 fires the side head on the strip's side; phase 2 the near head as
    // the run faces (the left head facing right); the Overlord its heads 3 / 5 on the strip's side
    const h = fr.mega ? (mid < fr.x01 ? 3 : 5) : fr.phase === 2 ? ((fr.yaw || 0) >= 0 ? 0 : 2) : mid < fr.x01 ? 0 : 2;
    W.salvos = [{ headIdx: h, tImpact: DARTS.off, x0: P.x(mx01(Math.min(st.x0, st.x1))), x1: P.x(mx01(Math.max(st.x0, st.x1))), n: 3, flight: DARTS.flight, gap: 0.12 }];
    drawSalvos(ctx, W, W.tl, 'front', W.red);
  }
  // ---- glitch_missiles (viewP3): launched 0.45 and 0.8 s into the beat; DERIVED: every circle's missile lands at
  // the impact, 2.35 s in (the art's first lands 1.9 s after its launch), from the side head on its side (the
  // Overlord's 3 / 5) ----
  const MIS = { launch: [0.45, 0.8], land: 2.35 };
  function drawMissiles(ctx, a, k, P) {
    const W = atkW(ctx, a, k, P, MIS.land, true), fr = W.from;
    const cs = (a.markers || []).filter((m) => m && m.k === 'circle');
    if (!cs.length) throw new RangeError(`hydra glitch_missiles: record ${a.id} has no circle marker`);
    cs.forEach((c, i) => {
      const x = P.x(mx01(c.x)), m = [(mx01(c.x) < fr.x01 ? 0 : 2) + (fr.mega ? 3 : 0), MIS.launch[i % 2], MIS.land];
      if (P.layer === 'back') misShadow(ctx, W, m, x, W.tl); else misFly(ctx, W, m, x, W.tl, W.red);
    });
  }
  // ---- emp_pulse (viewP3): the middle head charges 1.5 s (the Overlord's head 4; DERIVED), then the pulse runs
  // out along the strip ----
  const EMP_OFF = 1.5;
  function drawEmp(ctx, a, k, P) {
    const W = atkW(ctx, a, k, P, EMP_OFF, true);
    if (P.layer !== 'front') return;
    const st = markerOf(a, 'strip', 'emp_pulse'), emp = { x0: P.x(mx01(Math.min(st.x0, st.x1))), x1: P.x(mx01(Math.max(st.x0, st.x1))) };
    const H1 = W.bossAt(W.tl).heads[W.from.mega ? 4 : 1], c = env(W.tl, 0, EMP_OFF + 0.15, 1.5, 0.15);
    if (c > 0.02) empCharge(ctx, H1, c, W.tl, W.red);
    const ea = ageOf(W.tl, EMP_OFF, W.L);
    if (ea < 0.9) empBlast(ctx, W, H1, emp, ea, W.tl, W.red);
  }
  // ---- laser_grid (viewMega): the beams fire 1.5 s after the lines show and sweep 1.6 s; DERIVED: beam j along
  // line j mod n, from its first end to its last ----
  const GRID = [0, 1.5, 3.1, 1];
  function drawGrid(ctx, a, k, P) {
    const W = atkW(ctx, a, k, P, GRID[1], true);
    if (P.layer !== 'front') return;
    if (!W.from.mega) throw new TypeError('hydra laser_grid: P.from is the Overlord\'s pose (the mega form)');
    const lines = (a.markers || []).filter((m) => m && m.k === 'line');
    if (!lines.length) throw new RangeError(`hydra laser_grid: record ${a.id} has no line marker`);
    const bx = (j, tt) => { const Ln = lines[j % lines.length]; return P.x(mx01(lerp(Ln.x0, Ln.x1, ease((tt - GRID[1]) / (GRID[2] - GRID[1]))))); };
    gridBeams(ctx, W, W.bossAt(W.tl), GRID, bx, W.tl, W.red);
  }
  // ---- minion_spark_snake (viewMinion): its bolt from 0.3 s, for 0.35 s; DERIVED: from its mouth reared as the
  // minion view rears it (8 and 18 snake units ahead and up) to the strip's middle, else 3 tank heights ahead, at
  // the tank's height ----
  const ZAP = { off: 0.3, len: 0.35 };
  function drawZap(ctx, a, k, P) {
    const W = atkW(ctx, a, k, P, ZAP.off, false), m = P.from;
    if (P.layer !== 'front') return;
    if (!m || typeof m.x01 !== 'number') throw new TypeError('hydra minion_spark_snake: P.from is the spark snake\'s {x01, face}');
    if (!(W.tl > ZAP.off && W.tl < ZAP.off + ZAP.len)) return;
    const u = W.u, r = W.r, ms = (0.95 * u) / SNK_H, face = m.face === -1 ? -1 : 1, x = P.x(m.x01), gy = W.st.gy(x);
    const st = (a.markers || []).find((q) => q && q.k === 'strip'), tx = st ? P.x(mx01((st.x0 + st.x1) / 2)) : x + face * 3 * u;
    zapBolt(ctx, x + face * ms * 8, gy - ms * 18, tx, W.st.gy(tx) - r * 0.9, W.tl * 9, 9, u * 0.12, 2.4, r * 1.5, 0.55);
  }
  // each drawn calm (the module's reduced motion) as P.reduced asks
  const calm = (f) => (ctx, a, k, P) => { const was = CALM; CALM = !!(P && P.reduced); try { return f(ctx, a, k, P); } finally { CALM = was; } };
  const ATTACKS = {
    neon_darts: { release: (DARTS.off - DARTS.flight) / DARTS.off, draw: calm(drawDarts) },
    glitch_missiles: { release: MIS.launch[0] / MIS.land, draw: calm(drawMissiles) },
    emp_pulse: { release: 1, draw: calm(drawEmp) },
    laser_grid: { release: 1, draw: calm(drawGrid) },
    minion_spark_snake: { release: 0, draw: calm(drawZap) },
  };

  const BOSS = {
    id: 'hydra', name: 'NEON HYDRA', level: 3, word: 'BRUTAL', arena: 'skyline',
    weakSpot: 'The middle head\'s gold core: a glowing diamond set in its brow between the two cyan visors, framed by the cobra hood (double damage). In phase 3 it flies loose and charges up to EMP, so it glows brighter but moves.',
    weapons: [
      { name: 'Neon Darts', desc: 'A side head turns and lunges at a strip of rooftop and spits a rapid triple of magenta energy darts that arc toward the camera and stitch across it.', marker: 'strip' },
      { name: 'Glitch Missiles', desc: 'Slow chunky missiles that loft high and out toward the camera, roll as they turn, wobble with RGB glitches and dive onto a marked spot in a burst of neon pixel blocks.', marker: 'circle' },
      { name: 'EMP Pulse', desc: 'The middle head charges inside a sphere of crackling rings, then a pulse races out across a wide strip of roof; tanks caught in it cannot drive for 3 s.', marker: 'strip' },
    ],
    phases: [
      { name: 'Coiled Sentinel', range: '100-66%', desc: 'Coiled round the rooftop spire, it turns its whole upper body toward each side in turn: the outer heads fire Neon Darts down at that side. Drive out of the red strip to dodge.' },
      { name: 'Cable Run', range: '66-33%', desc: 'It climbs onto its power cable and slithers along it high above the tanks, wrapped round the wire, to the far side and back, looking back over its shoulder: darts stab down from above and SPARK SNAKES tumble onto the roofs.' },
      { name: 'Severed Swarm', range: '33-0%', desc: 'The three heads blast off their necks and fly on thrusters, swinging round the tower in front of and behind it, still linked to the body by neon data tethers: the outer heads fire Glitch Missiles, the middle head (the weak spot) charges an EMP Pulse.' },
    ],
    minion: { name: 'SPARK SNAKE', desc: 'A small gunmetal cyber-snake with a cyan neon spine and a tesla-prong tail. It slithers side to side at the nearest tank, rears up, turns its head and zaps it. Shoot one down and it coughs up a supply crate (+2 for each special) that waits in a gold loot beam until a tank drives over it.' },
    mega: {
      name: 'HYDRA OVERLORD',
      desc: 'At 15+ players the hydra calls its own spark snakes. Twelve stream in from every direction and braid in pairs into six new necks and heads, the coil tightens and swells, a halo of twelve segments locks on, and a nine-headed giant rises on the spire. The weak spot is still the middle head\'s gold core, now larger.',
      weapon: { name: 'Laser Grid', desc: 'Eight heads fire crossing beams that form a lattice and sweep across the ground. Red line markers show every beam 1.5 s before it fires.', marker: 'line' },
      weapons: [
        { name: 'Laser Grid', desc: 'Eight heads fire crossing beams that form a lattice and sweep across the ground. Red line markers show every beam 1.5 s before it fires.', marker: 'line' },
      ],
      parts: ['twelve spark snakes (six braided necks and heads)', 'a halo of twelve segments'],
      fusion: 'Own kind: the spark snakes braid into the new necks (6 s, the same frame for every player).',
    },
    // the fusion storyboard's beats (t = beat start in s, 0..6), for scrubbers and captions
    fusionBeats: [
      { t: 0, label: 'The call', line: 'The hydra rears on its spire, all three heads roar, and a pulse climbs the mast and rolls out across the sky.' },
      { t: 0.78, label: 'Upper necks', line: 'The first spark snakes stream in from far behind the skyline and twist round each other into two new necks.' },
      { t: 1.5, label: 'Wide necks', line: 'Two more pairs dive from the sky and climb out of the streets and braid into the wide necks.' },
      { t: 2.22, label: 'High necks', line: 'The last pairs rush in past the lens and braid into the high back necks; each new head lights its visor.' },
      { t: 4.4, label: 'Surge + halo', line: 'A surge races up the coil to all nine heads, it swells to Overlord size and twelve halo segments lock on.' },
      { t: 5.4, label: 'Reveal', line: 'HYDRA OVERLORD: nine heads fan out and roar together.' },
    ],
    // the four damage looks in the shared shape { range, name, desc } (damageLooks kept as is)
    damage: [
      { range: '100-66%', name: 'Clean', desc: 'A few scuffs on the coil plates and a scratch across the left head.' },
      { range: '66-33%', name: 'Dented', desc: 'Dented coil plates, one plate torn off with cables showing and the magenta spine broken and arcing, the left head\'s cheek panel gone, a crack over the middle brow; a thin line of smoke.' },
      { range: '33-10%', name: 'Blown open', desc: 'A coil section blown open with glowing ribs, the right head\'s visor cracked and a crest fin snapped, the cobra hood torn; thin smoke from three spots and small fires that come and go.' },
      { range: 'under 10%', name: 'Critical', desc: 'The neon and the visors dip and stutter, the left jaw hangs loose, sparks everywhere.' },
    ],
    damageLooks: [
      { range: '100-66%', look: 'Clean: a few scuffs on the coil plates and a scratch across the left head.' },
      { range: '66-33%', look: 'Dented coil plates, one plate torn off with cables showing and the magenta spine broken and arcing, the left head\'s cheek panel gone, a crack over the middle brow; a thin line of smoke.' },
      { range: '33-10%', look: 'A coil section blown open with glowing ribs, the right head\'s visor cracked and a crest fin snapped, the cobra hood torn; thin smoke from three spots and small fires that come and go.' },
      { range: 'under 10%', look: 'Critical: the neon and the visors dip and stutter, the left jaw hangs loose, sparks everywhere.' },
    ],
    // (Plan C task C10, edit a) with s.game, s.pose and s.P: the boss script's pose, converted by gameS
    draw: (ctx, s) => draw(ctx, gameS(s)), drawMinion, drawMega: (ctx, s) => drawMega(ctx, gameS(s)), scene, fusion, fusionLetterbox,
    coreAt: (s) => coreAt(gameS(s), false), coreAtMega: (s) => coreAt(gameS(s), true),
    // the entrance, the Victory finale and the escape (Plan P task P14)
    entrance: qaBld((ctx, s, k) => entrance(ctx, gameS(s), k)), finale: qaBld((ctx, s, k) => finale(ctx, gameS(s), k)), escape: qaBld((ctx, s, k) => escape(ctx, gameS(s), k)), animBounds,
    // (Plan C task C10, edit c) attacks[weaponId] = { release, draw(ctx, a, k, P) }, the server's weapon ids
    attacks: ATTACKS, entranceLength: 3, finaleLength: 4, escapeLength: 3,
    entranceBeats, finaleBeats, finaleBeatsMega, escapeBeats, escapeBeatsMega,
    // extras for the assembler / QA (not part of the contract)
    views: VIEWS, fusionLength: FU_T,
    sizes: SIZE_MUL, heightTankMul: S_TANKS,
    loops: LOOPS,
    portrait: PORTRAIT,
    heights: HEIGHTS,                                   // tank heights (REVISION 2), the same scale rule for all five bosses
    tankU: TANK_U,                                      // (w, h) -> a player tank's height on the fight screen, px
  };
  (window.WB_BOSSES = window.WB_BOSSES || {}).hydra = BOSS;
})();
