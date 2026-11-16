// Cannons & Canyons -- WORLD BOSS PREVIEW -- L4 STORMWING (a concept proposal for
// the owner; nothing here is in the game).  REVISION 2: a real 3D rig.
//
// A classic script. Registers window.WB_BOSSES.stormwing:
//   { id, name, level, word, arena, weakSpot, weapons, phases, minion, mega, damage,
//     draw(ctx, s), drawMinion(ctx, s), drawMega(ctx, s), scene(ctx, w, h, t, view, o),
//     fusion(ctx, w, h, t, o), fusionLength }
//
// 3D MOTION RULE (owner, 2026-10-15): nothing here turns by flipping or squashing.
// STORMWING, its WINGLINGS and every part of its mega form are built from small
// rigid 3D parts (extruded armour plates with real edge thickness, lofted hulls,
// tubes, cones, rings), each placed with its own pivot and depth, rotated in 3D
// (yaw / pitch / roll), projected through a perspective camera that looks down a
// touch, and painted far to near. Flat posterized shading from a key light, a warm
// rim light and a specular glint is worked out per facet every frame, so the light
// slides across the armour as it turns. Turbines and fan rings are true discs in 3D
// (ellipses that change with the view), near and far limbs swap draw order mid-turn,
// the contact shadow is the footprint projected on the ground (it swings round with
// the body and spreads and fades with height).
//
// s (all three draw functions), every length in CSS px of ctx:
//   t        seconds (any clock; drives every idle motion)
//   x        screen x of the boss's ground point
//   groundY  screen y of the ground under it
//   u        ONE TANK'S on-screen height in px (WB_TANK_INFO.heightPerR * r)
//   face     1 faces right, -1 faces left (a 3/4 view, turned a little toward us)
//   yaw      radians, overrides face: 0 = side-on facing right, PI/2 = facing us,
//            PI = facing left, -PI/2 = facing away. A turn is a sweep of yaw.
//   roll     bank in flight (radians);  headYaw: the head leads a turn (radians)
//   size     'S' | 'M' | 'L'  (REVISION 2 ladder: S = 4.0 tank heights standing,
//            M 4.6 (+15%), L 5.2 (+30%); the mega form 8.0)
//   phase    1 | 2 | 3        (glow and storm arcs grow with it)
//   act      'idle' | 'move' | 'attack' | 'fly' | 'special'
//   hp       0..1  DAMAGE LOOKS, four stages, each on its own parts and following
//            them in 3D: 100-66% light scuffs; 66-33% dents, two torn-off panels
//            with sparking wires, a cracked shoulder plate, a snapped vane tip, thin
//            smoke; 33-10% exposed glowing internals, snapped spine fin and horn,
//            a missing vane, bent tail fin, cracked turbine housing, small flickering
//            fires on a wing engine and the back; under 10% critical: the eyes,
//            core and storm strips flicker (slow dips, never a strobe), the shoulder
//            plate hangs off one hinge and swings, more smoke and fire. Smoke stays
//            thin and rises away from the play area.
//   reduced  true = calmer motion, no flicker
// Optional extras (all safe to leave out):
//   alt      hover height above groundY in HOVER UNITS (0 = standing): one unit is
//            1/2.6 of size S's standing height (one tank height on the old 2.6
//            ladder), so every approved pose keeps its proportions on the REVISION 2
//            ladder. Default: phase 3 stands, 'fly' 2.1, otherwise a 0.85 hover.
//   scale    extra multiplier (depth in a fly-by); dim 0..1 fades it toward the sky
//   charge   0..1 (collar battery / horn charge), bay 0..1 (bomb bay doors)
//   barrels  [5 angles, radians, 0 = straight ahead, + = down] for the Broadside fan
//   jaw, wing (0..1 beat phase), pitch, vx (px/s, smoke trails back), elev, camYaw
//   spread 0..1 (wings thrown wide), legTuck 0..1, tailCurl -1..1, headAim (rad)
//   paulLift [near, far] (rad): shoulder plates swing up on their hinges (the fusion uses it)
// draw() returns { weak:{x,y,r}, mouth, horns:[2], muzzles:[5 {x,y,dx,dy}], bay,
//   back, wing, tail, chest, head, top, ground, K } in screen px.
//
// drawMinion(ctx, s): the WINGLING (a pocket STORMWING, the same 3D kit). s as above
//   plus y (screen y of its body; else groundY - alt*u*1.25), pop 0..1 (summon scale),
//   aim (chin-gun angle), seed; returns {x, y, r, weak, gun, head}. REVISION 2: a
//   wingling is 1.25x its old size in tank heights, so with tanks 20% smaller on screen
//   it keeps its approved on-screen size (WING_K).
// drawMega(ctx, s): TEMPEST STORMWING, the mega form: STORMWING itself suited up in
//   its own aerial war hardware (2x size S, 8.0 tank heights standing). s as draw();
//   s.y (screen y of the hull's centre) may replace groundY + alt. Returns the draw()
//   anchors plus pods:[2 {x,y,dx,dy}].
// fusion(ctx, w, h, t, o): the mega FUSION cinematic, t = 0..6 s, a PURE FUNCTION OF
//   TIME (every player renders the same frame). o as for scene(); o.card === false
//   hides the name card, o.bars === false hides the letterbox. Values of t outside
//   0..6 hold the first / last pose (the mega keeps idling after 6).
//   (Plan P task P9) o.game === true is the game's fusion: no demo tanks or shells, no
//   text, letterbox or name card, the arena always through its own camera (as o.arenaCam),
//   and o.drawPlay(ctx, cam, info) called once a frame where the demo tanks were drawn: ctx
//   under the play-plane transform (the backdrop's base, then WB_ARENA_CAM.xf(cam, w, h, 1)),
//   cam = { x, y, z } the camera the backdrop was handed (its zoom carries the shake's
//   overscan), info = { w, h: the frame the backdrop was handed, r: the radius the approved
//   fusion draws its demo tanks with }. Without o.game nothing changes.
// fusionLetterbox(t): the approved letterbox bars' height at fusion time t as a fraction of
//   0.1 h (0 when no bars show; 1.05 at full, the bars being round(0.105 h) px), for the
//   game's own bars in game mode.
//
// scene(ctx, w, h, t, view, o): a self-contained animated demo in a w x h CSS-px
// frame. view: 'p1' | 'p2' | 'p3' | 'minion' | 'mega' | 'sizes' | 'turn' | 'damage'
// | 'fusion'. o (all optional):
//   backdrop  function(ctx, w, h, t) drawn first (the arena); the neutral stage and
//             its ground are then NOT drawn (pass drawGround: true to keep the ground)
//   ground    function(x01) -> the surface y as a 0..1 fraction of h (a value > 1.5 is
//             taken as px). The ground is continuous (REVISION 2: the Sky Citadel's
//             islands are joined; nothing here treats any ground value as a gap).
//   reduced   true = Reduced motion: no shake, no screen flashes, calmer motion
//   hud       false hides the in-frame captions
// Loops: p1 10 s, p2 12 s, p3 12 s, minion 8 s, mega 12 s, sizes 6 s, turn 7.2 s,
// damage 8 s, fusion 7.4 s (0.6 s of fight, the 6 s fusion, 0.8 s of the mega).
// Pure function of t everywhere (no state, no Math.random).
// SCALE (REVISION 2, owner 2026-10-16): a player tank is u = min(0.08 h, 0.0368 w) px tall in
// every fight view (20% smaller than before) and the boss ladder is S 4.0u, M 4.6u, L 5.2u,
// mega 8.0u. Effects that ride on the boss (smoke, fire, sparks, glows, muzzle flashes, its
// ordnance) keep their approved proportions to it; markers, blasts and pops stay tank-sized.
// FRAMING: a view whose figure would leave the frame or run under the level tag eases its camera
// out (a smaller u for the whole scene; the figure is sampled every 0.05 s over the loop in both
// motion modes, so Reduced motion never changes the scale). At 874 x 402 over the Sky Citadel the
// fight views and the turn keep their tanks at 26-32 px (p1 and p3 are floored at 26 px); p2 keeps
// the approved flight loop as it was (on the far pass of the loop the up-stroke wing tips still
// beat above the frame's top edge, as in the approved preview). TEMPEST STORMWING's beating wings
// reach about 17 tank heights above its ground point, so the mega view and the fusion (never
// cropped) ease out further: tanks about 12-15 px there.
// Player tanks are the REAL game tank (shared/tank.js WB_drawTank, design locked).
// The Sky Citadel has NO wind and NO rain (owner, round 11): nothing here depends on
// either.
(function () {
  'use strict';

  // ---------------------------------------------------------------- utilities --
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const c01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, k) => a + (b - a) * k;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eOut = (k) => 1 - Math.pow(1 - c01(k), 3);
  const eIn = (k) => { k = c01(k); return k * k; };
  const hash = (n) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  const h2 = (a, b) => hash(a * 12.9898 + b * 78.233);
  const age = (lt, t0, T) => (((lt - t0) % T) + T) % T;      // time since t0, wrapping the loop
  const pt = (p, a, l) => [p[0] + Math.cos(a) * l, p[1] + Math.sin(a) * l];
  const mid = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];

  const RGB = {};
  function rgbOf(hex) {
    if (RGB[hex]) return RGB[hex];
    const n = parseInt(hex.slice(1), 16);
    return (RGB[hex] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]);
  }
  function mixHex(a, b, k) {
    const A = rgbOf(a), B = rgbOf(b);
    return '#' + [0, 1, 2].map((i) => Math.round(A[i] + (B[i] - A[i]) * k).toString(16).padStart(2, '0')).join('');
  }
  function rgba(hex, a) { const A = rgbOf(hex); return 'rgba(' + A[0] + ',' + A[1] + ',' + A[2] + ',' + c01(a).toFixed(3) + ')'; }

  // 2D affine, canvas layout [a, b, c, d, e, f]
  const mT = (x, y) => [1, 0, 0, 1, x, y];
  const mR = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, s, -s, c, 0, 0]; };
  const mS = (x, y) => [x, 0, 0, y, 0, 0];
  const mMul = (A, B) => [A[0] * B[0] + A[2] * B[1], A[1] * B[0] + A[3] * B[1], A[0] * B[2] + A[2] * B[3],
    A[1] * B[2] + A[3] * B[3], A[0] * B[4] + A[2] * B[5] + A[4], A[1] * B[4] + A[3] * B[5] + A[5]];
  const mAp = (M, x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
  const xf = (ctx, M) => ctx.transform(M[0], M[1], M[2], M[3], M[4], M[5]);

  // ------------------------------------------------------------------ palette --
  // Storm grey armour, electric yellow. Lights keep most of their strength when
  // a far limb or a distant fly-by is fogged toward the sky.
  const BASE = {
    steel: '#5f6a79', lite: '#8390a0', pale: '#b4bfcb', dk: '#3f4754', deep: '#2b313b', black: '#181c23',
    camoA: '#535d6b', camoB: '#717c8b', hazard: '#f2c230', volt: '#ffd23f', voltHot: '#ffe98a',
    voltCore: '#fff5d2', voltDeep: '#d9980f', eye: '#ffe45c', red: '#ff3b30',
  };
  const FOG = '#121826';
  const PAL = {};
  function pal(dim, far) {
    const q = Math.round(c01(dim) * 20);
    const key = q + (far ? 'f' : 'n');
    if (PAL[key]) return PAL[key];
    const d = Math.min(0.82, (q / 20) * 0.62 + (far ? 0.3 : 0));
    const P = {};
    for (const k in BASE) {
      const lit = /volt|hazard|eye|red/.test(k);
      P[k] = mixHex(BASE[k], FOG, lit ? d * 0.3 : d);
    }
    return (PAL[key] = P);
  }

  // ------------------------------------------------------------ path helpers --
  function poly(ctx, fill, p) {
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  }
  function octPath(ctx, cx, cy, r, sx) {
    ctx.beginPath();
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + Math.PI / 8;
      const x = cx + Math.cos(a) * r * (sx || 1), y = cy + Math.sin(a) * r;
      k ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
  }
  function oct(ctx, cx, cy, r, fill) { octPath(ctx, cx, cy, r); ctx.fillStyle = fill; ctx.fill(); }
  // tapered limb from A to B, half-widths wa / wb
  function limb(ctx, fill, A, B, wa, wb) {
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    poly(ctx, fill, [A[0] + nx * wa, A[1] + ny * wa, B[0] + nx * wb, B[1] + ny * wb, B[0] - nx * wb, B[1] - ny * wb, A[0] - nx * wa, A[1] - ny * wa]);
  }
  // spear-head flame / plume along angle `ang` (the game's oLance idiom: never a disc)
  function lance(ctx, x0, y0, ang, len, hw, stops) {
    if (!(len > 0.5)) return;
    ctx.save(); ctx.translate(x0, y0); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(0, -hw * 0.55);
    ctx.quadraticCurveTo(len * 0.3, -hw, len, 0);
    ctx.quadraticCurveTo(len * 0.3, hw, 0, hw * 0.55);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, 0, len, 0);
    for (const s of stops) g.addColorStop(s[0], s[1]);
    ctx.fillStyle = g; ctx.fill(); ctx.restore();
  }
  // lumpy cloud / smoke mass (the game's mushBlob idiom, flat posterized fill)
  function blob(ctx, cx, cy, rx, ry, seed, fill) {
    if (!(rx > 0.4) || !(ry > 0.4)) return;
    const N = 9, f = (th) => 0.84 + 0.17 * Math.sin(th * 3 + seed) + 0.1 * Math.sin(th * 5 - seed * 1.7);
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const th = (k / N) * TAU, x = cx + Math.cos(th) * rx * f(th), y = cy + Math.sin(th) * ry * f(th);
      if (!k) { ctx.moveTo(x, y); continue; }
      const tm = ((k - 0.5) / N) * TAU, fm = f(tm) * 1.12;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rx * fm, cy + Math.sin(tm) * ry * fm, x, y);
    }
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  }
  function glow(ctx, x, y, r, col, a) {
    if (!(r > 0.5) || a <= 0.004) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(col, a)); g.addColorStop(0.45, rgba(col, a * 0.42)); g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  }
  // a jagged electric arc (two strokes: a soft halo and a hot core, never white)
  function zap(ctx, ax, ay, bx, by, seed, w, a, jag, maxAmp) {
    if (a <= 0.01) return;
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    const n = Math.max(4, Math.min(22, Math.round(L / Math.max(6, w * 6)) + 3));
    const amp = Math.min(L * (jag || 0.32), maxAmp || 1e9);
    ctx.beginPath(); ctx.moveTo(ax, ay);
    for (let i = 1; i < n; i++) {
      const k = i / n, off = (h2(seed, i) - 0.5) * amp * Math.sin(Math.PI * k);
      ctx.lineTo(ax + dx * k + nx * off, ay + dy * k + ny * off);
    }
    ctx.lineTo(bx, by);
    ctx.lineJoin = 'bevel'; ctx.lineCap = 'round';
    ctx.strokeStyle = rgba('#ffc928', 0.3 * a); ctx.lineWidth = w * 3.4; ctx.stroke();
    ctx.strokeStyle = rgba('#ffe27a', 0.75 * a); ctx.lineWidth = w * 1.7; ctx.stroke();
    ctx.strokeStyle = rgba('#fff5d2', a); ctx.lineWidth = w * 0.7; ctx.stroke();
  }
  // 4-point sparkle (a drawn polygon, not a glyph)
  function sparkle(ctx, x, y, r, a, col) {
    if (a <= 0.01 || r < 0.5) return;
    ctx.save(); ctx.globalAlpha = c01(a);
    poly(ctx, col || '#fff5d2', [x, y - r, x + r * 0.2, y - r * 0.2, x + r, y, x + r * 0.2, y + r * 0.2, x, y + r, x - r * 0.2, y + r * 0.2, x - r, y, x - r * 0.2, y - r * 0.2]);
    ctx.restore();
  }
  function font(px, wt) { return (wt || 700) + ' ' + Math.round(px) + 'px Rajdhani, Barlow, system-ui, sans-serif'; }
  function label(ctx, txt, x, y, px, fill, align, a, wt) {
    ctx.save(); ctx.globalAlpha = a == null ? 1 : c01(a);
    ctx.font = font(px, wt); ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2.5, px * 0.2); ctx.strokeStyle = 'rgba(10,12,18,0.9)';
    ctx.strokeText(txt, x, y); ctx.fillStyle = fill; ctx.fillText(txt, x, y);
    ctx.restore();
  }

  // ======================================================================
  //  3D CORE -- rigid parts, a perspective camera, posterized facet light
  //  frame space:  x forward (the snout), y DOWN, z = the boss's left flank (it
  //                faces the viewer when the boss faces right). 100 = standing height.
  //  camera space: X right, Y down, Z toward the viewer. A part is a template mesh
  //  (made once) placed by a 3x4 matrix; faces are culled, lit and painted far to
  //  near in screen px (no canvas transform), so foreshortening is real.
  // ======================================================================
  const D3 = 520;                 // camera distance in frame units (about 5 standing heights)
  const ELEV = 0.15;              // the game camera looks down a touch, so tops read
  const nrm3 = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const scl3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const crs3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const lerp3 = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
  const LKEY = nrm3([-0.36, -0.8, 0.48]);          // key light: high, from the left and in front
  const LRIM = nrm3([0.6, -0.34, -0.72]);          // warm rim: the sunset behind, to the right

  // 3x4 affine, row-major [a b c tx | d e f ty | g h i tz]
  function mm(A, B) {
    return [
      A[0] * B[0] + A[1] * B[4] + A[2] * B[8], A[0] * B[1] + A[1] * B[5] + A[2] * B[9], A[0] * B[2] + A[1] * B[6] + A[2] * B[10], A[0] * B[3] + A[1] * B[7] + A[2] * B[11] + A[3],
      A[4] * B[0] + A[5] * B[4] + A[6] * B[8], A[4] * B[1] + A[5] * B[5] + A[6] * B[9], A[4] * B[2] + A[5] * B[6] + A[6] * B[10], A[4] * B[3] + A[5] * B[7] + A[6] * B[11] + A[7],
      A[8] * B[0] + A[9] * B[4] + A[10] * B[8], A[8] * B[1] + A[9] * B[5] + A[10] * B[9], A[8] * B[2] + A[9] * B[6] + A[10] * B[10], A[8] * B[3] + A[9] * B[7] + A[10] * B[11] + A[11],
    ];
  }
  const mmm = (...Ms) => Ms.reduce((A, B) => mm(A, B));
  const mT3 = (x, y, z) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z || 0];
  const mS3 = (x, y, z) => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
  const mRx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; };
  const mRy = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0]; };
  const mRz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; };
  function mAxis(ax, a) {                          // rotation of a about the unit axis ax
    const [x, y, z] = nrm3(ax), c = Math.cos(a), s = Math.sin(a), C = 1 - c;
    return [x * x * C + c, x * y * C - z * s, x * z * C + y * s, 0, y * x * C + z * s, y * y * C + c, y * z * C - x * s, 0, z * x * C - y * s, z * y * C + x * s, z * z * C + c, 0];
  }
  const ap3 = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3], M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7], M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11]];
  const dr3 = (M, p) => [M[0] * p[0] + M[1] * p[1] + M[2] * p[2], M[4] * p[0] + M[5] * p[1] + M[6] * p[2], M[8] * p[0] + M[9] * p[1] + M[10] * p[2]];
  const mPos = (M) => [M[3], M[7], M[11]];
  const mAt = (M, p) => { const q = ap3(M, p); const R = M.slice(); R[3] = q[0]; R[7] = q[1]; R[11] = q[2]; return R; };
  // a frame from the columns ex, ey, ez at origin o
  const mCols = (o, ex, ey, ez) => [ex[0], ey[0], ez[0], o[0], ex[1], ey[1], ez[1], o[1], ex[2], ey[2], ez[2], o[2]];
  // a bone: template x in [0, 1] runs from A to B; template y, z are unit axes round it
  function mBone(A, B, hint) {
    const d = sub3(B, A), L = len3(d) || 1e-6, ux = scl3(d, 1 / L);
    let ey = crs3(hint || [0, 0, 1], ux);
    if (len3(ey) < 1e-4) ey = crs3([0, 1, 0], ux);
    ey = nrm3(ey);
    return mCols(A, d, ey, crs3(ux, ey));
  }
  // blend two rigid frames (position lerp, rotation by re-orthonormalised column lerp)
  function mBlend(A, B, k) {
    if (k <= 0) return A; if (k >= 1) return B;
    const col = (M, i) => [M[i], M[4 + i], M[8 + i]];
    const sa = [len3(col(A, 0)), len3(col(A, 1)), len3(col(A, 2))], sb = [len3(col(B, 0)), len3(col(B, 1)), len3(col(B, 2))];
    let ex = nrm3(lerp3(scl3(col(A, 0), 1 / sa[0]), scl3(col(B, 0), 1 / sb[0]), k));
    let ey = lerp3(scl3(col(A, 1), 1 / sa[1]), scl3(col(B, 1), 1 / sb[1]), k);
    const ez = nrm3(crs3(ex, ey)); ey = crs3(ez, ex);
    const s = [lerp(sa[0], sb[0], k), lerp(sa[1], sb[1], k), lerp(sa[2], sb[2], k)];
    return mCols(lerp3(mPos(A), mPos(B), k), scl3(ex, s[0]), scl3(ey, s[1]), scl3(ez, s[2]));
  }

  // ---- materials: base colours; emissive ones are never shaded ----------------
  const MAT = [
    ['steel', '#5f6a79'], ['lite', '#8390a0'], ['pale', '#b4bfcb'], ['dk', '#3f4754'], ['deep', '#2b313b'],
    ['black', '#181c23'], ['camoA', '#535d6b'], ['camoB', '#717c8b'], ['hazard', '#f2c230'], ['inner', '#1d2028'],
    ['gun', '#3a414c'], ['tooth', '#d6dce4'], ['soot', '#262321'], ['scuff', '#4a525e'], ['armour', '#6a7a8e'],
    ['armourDk', '#465264'], ['rib', '#33373f'],
    ['volt', '#ffd23f', 1], ['hot', '#ffe98a', 1], ['eye', '#ffe45c', 1], ['wire', '#ff9a3c', 1], ['core', '#fff1b8', 1],
    ['heat', '#ff8a3a', 1], ['ember', '#ff6a2a', 1],
  ];
  const MI = {};
  MAT.forEach((m, i) => { MI[m[0]] = i; });
  const FOG3 = '#121826', DARK3 = '#0c0f15', LITE3 = '#e6edf6', RIMC = '#ffc596', SPECC = '#f7faff';
  const BANDS = [[DARK3, 0.66], [DARK3, 0.47], [DARK3, 0.26], [null, 0], [LITE3, 0.16], [LITE3, 0.33]];
  const COLC = new Map();
  // colour of one facet: material, light band 0..5, rim, glint, fog 0..20, light level 0..4
  function colOf(m, band, rim, spec, dimQ, lightQ) {
    const key = ((((m * 6 + band) * 2 + rim) * 2 + spec) * 21 + dimQ) * 5 + lightQ;
    let c = COLC.get(key);
    if (c) return c;
    const def = MAT[m], d = Math.min(0.82, (dimQ / 20) * 0.62);
    let hex;
    if (def[2]) {                                    // emissive: dims with the light level only
      hex = mixHex(def[1], '#3a2c1a', [0, 0.25, 0.45, 0.62, 0.76][lightQ]);
      hex = mixHex(hex, FOG3, d * 0.3);
    } else {
      const b = BANDS[band];
      hex = b[0] ? mixHex(def[1], b[0], b[1]) : def[1];
      if (rim) hex = mixHex(hex, RIMC, 0.34);
      if (spec) hex = mixHex(hex, SPECC, 0.42);
      hex = mixHex(hex, FOG3, d);
    }
    COLC.set(key, hex);
    return hex;
  }
  const isEmi = (m) => !!MAT[m][2];

  // ---- templates ---------------------------------------------------------------
  function Tpl() { return { v: [], f: [] }; }
  function tv(T, x, y, z) { T.v.push(x, y, z); return T.v.length / 3 - 1; }
  function nwlT(T, ix) {
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < ix.length; i++) {
      const a = ix[i] * 3, b = ix[(i + 1) % ix.length] * 3, V = T.v;
      nx += (V[a + 1] - V[b + 1]) * (V[a + 2] + V[b + 2]);
      ny += (V[a + 2] - V[b + 2]) * (V[a] + V[b]);
      nz += (V[a] - V[b]) * (V[a + 1] + V[b + 1]);
    }
    return [nx, ny, nz];
  }
  // add a face; `want` = roughly where its outside points (the winding is fixed to match)
  // fl: 1 two-sided (thin sheet), 2 no seam stroke
  function tf(T, ix, m, want, fl) {
    if (want && dot3(nwlT(T, ix), want) < 0) ix = ix.slice().reverse();
    T.f.push({ ix, m, fl: fl || 0 });
  }
  function fin(T) {
    T.V = new Float32Array(T.v); T.nv = T.v.length / 3;
    // the depth pivot: the mean of the vertices the faces actually use
    const used = new Set();
    for (const f of T.f) for (const i of f.ix) used.add(i);
    let cx = 0, cy = 0, cz = 0;
    for (const i of used) { cx += T.V[i * 3]; cy += T.V[i * 3 + 1]; cz += T.V[i * 3 + 2]; }
    const n = used.size || 1;
    T.c = [cx / n, cy / n, cz / n];
    return T;
  }
  const matOf = (m, k) => { if (typeof m === 'function') m = m(k); return typeof m === 'string' ? MI[m] : m; };
  // tube along x from x0 to x1 (default 0..1): n sides, radius r0 -> r1 (ky squashes y)
  function tube(n, r0, r1, ms, mc, o) {
    o = o || {};
    const T = Tpl(), A = [], B = [], ky = o.ky || 1, ro = o.rot == null ? Math.PI / n : o.rot, x0 = o.x0 || 0, x1 = o.x1 == null ? 1 : o.x1;
    for (let k = 0; k < n; k++) {
      const th = ro + (k / n) * TAU, sy = Math.sin(th) * ky, cz = Math.cos(th);
      A.push(tv(T, x0, sy * r0, cz * r0)); B.push(tv(T, x1, sy * r1, cz * r1));
    }
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n, th = ro + ((k + 0.5) / n) * TAU;
      tf(T, [A[k], A[k2], B[k2], B[k]], matOf(ms, k), [0, Math.sin(th), Math.cos(th)]);
    }
    if (mc != null) { tf(T, A.slice(), matOf(mc), [-1, 0, 0]); tf(T, B.slice(), matOf(o.mc1 == null ? mc : o.mc1), [1, 0, 0]); }
    return fin(T);
  }
  // cone: base ring (radius r) at x = 0, apex at x = 1
  function cone(n, r, ms, mc, o) {
    o = o || {};
    const T = Tpl(), A = [], ky = o.ky || 1, ro = o.rot == null ? Math.PI / n : o.rot;
    for (let k = 0; k < n; k++) { const th = ro + (k / n) * TAU; A.push(tv(T, 0, Math.sin(th) * r * ky, Math.cos(th) * r)); }
    const ap = tv(T, 1, 0, 0);
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, th = ro + ((k + 0.5) / n) * TAU; tf(T, [A[k], A[k2], ap], matOf(ms, k), [0.2, Math.sin(th), Math.cos(th)]); }
    if (mc != null) tf(T, A.slice(), matOf(mc), [-1, 0, 0]);
    return fin(T);
  }
  // extruded plate: profile [x0,y0, x1,y1, ...] in the x-y plane, thickness t along z
  function plate(pts, t, mf, ms, mb, T0) {
    const T = T0 || Tpl(), n = pts.length / 2, F = [], Bk = [];
    let area = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1]; }
    for (let i = 0; i < n; i++) { F.push(tv(T, pts[i * 2], pts[i * 2 + 1], t / 2)); Bk.push(tv(T, pts[i * 2], pts[i * 2 + 1], -t / 2)); }
    tf(T, F.slice(), matOf(mf), [0, 0, 1]);
    tf(T, Bk.slice(), matOf(mb == null ? mf : mb), [0, 0, -1]);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1];
      tf(T, [F[i], F[j], Bk[j], Bk[i]], matOf(ms), area > 0 ? [dy, -dx, 0] : [-dy, dx, 0]);
    }
    return T0 ? T : fin(T);
  }
  // annulus prism round the z axis from z0 to z1: outer band, inner band, face at z1, face at z0
  function ringT(n, R, r, z0, z1, mo, mi, m1, m0, rot) {
    const T = Tpl(), O0 = [], O1 = [], I0 = [], I1 = [], ro = rot || 0;
    for (let k = 0; k < n; k++) {
      const th = ro + (k / n) * TAU, c = Math.cos(th), s = Math.sin(th);
      O0.push(tv(T, c * R, s * R, z0)); O1.push(tv(T, c * R, s * R, z1)); I0.push(tv(T, c * r, s * r, z0)); I1.push(tv(T, c * r, s * r, z1));
    }
    const sgn = z1 > z0 ? 1 : -1;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n, th = ro + ((k + 0.5) / n) * TAU, c = Math.cos(th), s = Math.sin(th);
      if (mo != null) tf(T, [O0[k], O0[k2], O1[k2], O1[k]], matOf(mo, k), [c, s, 0]);
      if (mi != null) tf(T, [I0[k], I0[k2], I1[k2], I1[k]], matOf(mi, k), [-c, -s, 0]);
      if (m1 != null) tf(T, [O1[k], O1[k2], I1[k2], I1[k]], matOf(m1, k), [0, 0, sgn]);
      if (m0 != null) tf(T, [O0[k], O0[k2], I0[k2], I0[k]], matOf(m0, k), [0, 0, -sgn]);
    }
    return fin(T);
  }
  // lofted hull along x. st: [[x, top, bot, halfWidth], ...]; N sides (N = 2 mod 4, so
  // there is a vertex on the keel and on the spine); mat(seg, fi) -> material, where the
  // facet fi has its centre at fi * 360/N deg (0 = the +z flank, N/4 = keel side).
  // dents: [[station, vertex, depth 0..1]]. part: 'near' | 'far' | 'all'.
  function loftRings(st, N, dents) {
    return st.map(([x, top, bot, hw], i) => {
      const yc = (top + bot) / 2, hh = (bot - top) / 2, R = [];
      for (let k = 0; k < N; k++) {
        const th = ((k + 0.5) / N) * TAU;
        let y = yc + Math.sin(th) * hh, z = Math.cos(th) * hw;
        for (const d of dents || []) if (d[0] === i && d[1] === k) { y = yc + (y - yc) * (1 - d[2]); z *= 1 - d[2]; }
        R.push([x, y, z]);
      }
      return R;
    });
  }
  function loft(st, N, mat, part, dents, capM) {
    const T = Tpl(), rings = loftRings(st, N, dents), idx = rings.map((R) => R.map((p) => tv(T, p[0], p[1], p[2])));
    const sel = (c) => (part === 'near' ? Math.cos(c) > 1e-6 : part === 'far' ? Math.cos(c) < -1e-6 : true);
    for (let i = 0; i < st.length - 1; i++) for (let k = 0; k < N; k++) {
      const fi = (k + 1) % N, c = (fi / N) * TAU;
      if (!sel(c)) continue;
      tf(T, [idx[i][k], idx[i][(k + 1) % N], idx[i + 1][(k + 1) % N], idx[i + 1][k]], matOf(mat(i, fi)), [0, Math.sin(c), Math.cos(c)]);
    }
    const spine = (3 * N) / 4 - 0.5, keel = N / 4 - 0.5, cap = [];
    if (part === 'near') for (let k = spine; k !== keel + 1; k = (k + 1) % N) cap.push(k);
    else if (part === 'far') for (let k = keel; k !== spine + 1; k = (k + 1) % N) cap.push(k);
    else for (let k = 0; k < N; k++) cap.push(k);
    const cm = matOf(capM == null ? 'dk' : capM);
    tf(T, cap.map((k) => idx[0][k]), cm, [-1, 0, 0]);
    tf(T, cap.map((k) => idx[st.length - 1][k]), cm, [1, 0, 0]);
    T.rings = rings;
    return T;                                        // not finished: callers may add decals
  }
  // a point on facet (seg, fi) of a loft: u along x (0..1), v across the facet (0..1),
  // `off` out along its normal. Returns [point, normal, alongX, across] (template space).
  function facetAt(rings, N, seg, fi, u, v, off) {
    const k = (fi - 1 + N) % N, k2 = fi % N;
    const a = rings[seg][k], b = rings[seg][k2], c = rings[seg + 1][k2], d = rings[seg + 1][k];
    const p0 = lerp3(a, d, u), p1 = lerp3(b, c, u), p = lerp3(p0, p1, v);
    const ax = sub3(lerp3(d, c, v), lerp3(a, b, v)), ac = sub3(p1, p0);
    let n = nrm3(crs3(ax, ac));
    const th = (fi / N) * TAU;
    if (dot3(n, [0, Math.sin(th), Math.cos(th)]) < 0) n = scl3(n, -1);
    return [add3(p, scl3(n, off || 0)), n, ax, ac];
  }
  // a decal polygon [u0,v0, u1,v1, ...] laid on a facet, a hair above it
  function decal(T, rings, N, seg, fi, uv, m, off, fl) {
    const ix = [];
    let n = null;
    for (let i = 0; i < uv.length; i += 2) { const q = facetAt(rings, N, seg, fi, uv[i], uv[i + 1], off == null ? 0.35 : off); n = q[1]; ix.push(tv(T, q[0][0], q[0][1], q[0][2])); }
    tf(T, ix, matOf(m), n, fl);
  }

  // ---- the camera ----------------------------------------------------------------
  // o: { ox, oy (screen px of the frame origin), K (px per unit), D, yaw, roll, pitch,
  //      pivot [x,y,z] (the turn / bank centre), elev, camYaw, dim 0..1, light 0..1 }
  function cam3(o) {
    const pv = o.pivot || [0, 0, 0];
    const Rf = mmm(mT3(pv[0], pv[1], pv[2]), mRy(o.yaw || 0), mRx(o.roll || 0), mRz(-(o.pitch || 0)), mT3(-pv[0], -pv[1], -pv[2]));
    const Rc = mm(mRx(-(o.elev == null ? ELEV : o.elev)), mRy(o.camYaw || 0));
    const R = mm(Rc, Rf), L = nrm3(dr3(Rc, LKEY)), Rl = nrm3(dr3(Rc, LRIM));
    const C = {
      ox: o.ox || 0, oy: o.oy || 0, K: o.K || 1, D: o.D || D3, R, Rf, Rc, L, Rl,
      H: nrm3([L[0], L[1], L[2] + 1]), dimQ: Math.round(c01(o.dim || 0) * 20),
      lightQ: clamp(Math.round((1 - c01(o.light == null ? 1 : o.light)) * 4), 0, 4), seam: o.seam == null ? 0.75 : o.seam,
    };
    C.pc = (X, Y, Z) => { const p = C.D / Math.max(C.D * 0.12, C.D - Z); return { x: C.ox + X * p * C.K, y: C.oy + Y * p * C.K, z: Z, s: p }; };
    C.P = (q) => { const M = C.R; return C.pc(M[0] * q[0] + M[1] * q[1] + M[2] * q[2] + M[3], M[4] * q[0] + M[5] * q[1] + M[6] * q[2] + M[7], M[8] * q[0] + M[9] * q[1] + M[10] * q[2] + M[11]); };
    C.Pw = (q) => { const M = C.Rc; return C.pc(M[0] * q[0] + M[1] * q[1] + M[2] * q[2], M[4] * q[0] + M[5] * q[1] + M[6] * q[2], M[8] * q[0] + M[9] * q[1] + M[10] * q[2]); };
    C.dir = (v) => nrm3(dr3(C.R, v));               // a frame direction in camera space
    return C;
  }

  // ---- projecting parts and painting them ---------------------------------------------
  // (Plan C task C10, edit e) the bone pass's tags (qaPose): while QB is set, every part, ball and fan face built is
  // tagged with the bone it rides (QB.cur, set by qaTag), and a part keeps its frame matrix; QB is null the rest of
  // the time, when nothing is tagged and no pixel changes
  let QB = null;
  const qaTag = (id) => { if (QB) QB.cur = id; };
  function proj(C, T, M, bias, fx) {
    const F = mm(C.R, M), n = T.nv, V = T.V, b = new Float32Array(n * 5);
    const D = C.D, Dm = D * 0.12, K = C.K;
    for (let i = 0; i < n; i++) {
      const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
      const X = F[0] * x + F[1] * y + F[2] * z + F[3], Y = F[4] * x + F[5] * y + F[6] * z + F[7], Z = F[8] * x + F[9] * y + F[10] * z + F[11];
      const p = D / Math.max(Dm, D - Z);
      b[i * 5] = X; b[i * 5 + 1] = Y; b[i * 5 + 2] = Z; b[i * 5 + 3] = C.ox + X * p * K; b[i * 5 + 4] = C.oy + Y * p * K;
    }
    const c = T.c, zc = F[8] * c[0] + F[9] * c[1] + F[10] * c[2] + F[11];
    const it = { z: zc + (bias || 0), T, b, C, fx: fx || null };
    if (QB) { it.bone = QB.cur; it.M = M; }
    return it;
  }
  // Faces are painted in template order; a run of faces that come out the same colour is
  // batched into one path (one fill + one seam stroke), every sub-polygon wound the same way
  // round on screen (a two-sided face seen from behind is walked backwards), so the nonzero fill
  // is exactly the union of the faces. This cuts the draw calls about threefold.
  function paintPart(ctx, it) {
    const T = it.T, b = it.b, C = it.C, fx = it.fx || 0;
    const L = C.L, Rl = C.Rl, H = C.H, D = C.D;
    const seam = C.seam;
    let cur = null, curNS = false, open = false;
    const flush = () => {
      if (!open) return;
      ctx.fillStyle = cur; ctx.fill();
      if (seam > 0 && !curNS) { ctx.strokeStyle = cur; ctx.lineWidth = seam; ctx.stroke(); }
      open = false;
    };
    for (let fi = 0; fi < T.f.length; fi++) {
      const f = T.f[fi], ix = f.ix, k = ix.length;
      let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < k; i++) {
        const p = ix[i] * 5, q = ix[(i + 1) % k] * 5;
        nx += (b[p + 1] - b[q + 1]) * (b[p + 2] + b[q + 2]);
        ny += (b[p + 2] - b[q + 2]) * (b[p] + b[q]);
        nz += (b[p] - b[q]) * (b[p + 1] + b[q + 1]);
        cx += b[p]; cy += b[p + 1]; cz += b[p + 2];
      }
      cx /= k; cy /= k; cz /= k;
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-9) continue;
      nx /= nl; ny /= nl; nz /= nl;
      const vx = -cx, vy = -cy, vz = D - cz, vl = Math.hypot(vx, vy, vz) || 1;
      let facing = (nx * vx + ny * vy + nz * vz) / vl, back = false;
      if (facing <= 0) {
        if (!(f.fl & 1)) continue;
        nx = -nx; ny = -ny; nz = -nz; facing = -facing; back = true;
      }
      let m = f.m;
      if (C.remap) m = C.remap[m];
      if (fx && fx.mat) m = fx.mat(m);
      let col;
      if (isEmi(m)) col = colOf(m, 0, 0, 0, C.dimQ, fx && fx.lightQ != null ? fx.lightQ : C.lightQ);
      else {
        const lam = nx * L[0] + ny * L[1] + nz * L[2];
        const band = lam > 0.74 ? 5 : lam > 0.44 ? 4 : lam > 0.14 ? 3 : lam > -0.16 ? 2 : lam > -0.5 ? 1 : 0;
        const rim = facing < 0.42 && nx * Rl[0] + ny * Rl[1] + nz * Rl[2] > 0.2 ? 1 : 0;
        const spec = nx * H[0] + ny * H[1] + nz * H[2] > 0.962 ? 1 : 0;
        col = colOf(m, band, rim, spec, C.dimQ, 0);
      }
      const ns = !!(f.fl & 2);
      if (!open || col !== cur || ns !== curNS) { flush(); ctx.beginPath(); cur = col; curNS = ns; open = true; }
      let p = ix[back ? k - 1 : 0] * 5;
      ctx.moveTo(b[p + 3], b[p + 4]);
      if (back) for (let i = k - 2; i >= 0; i--) { p = ix[i] * 5; ctx.lineTo(b[p + 3], b[p + 4]); }
      else for (let i = 1; i < k; i++) { p = ix[i] * 5; ctx.lineTo(b[p + 3], b[p + 4]); }
      ctx.closePath();
    }
    flush();
  }
  // a render list: parts, groups (painted in their own order) and effects, far to near
  function List(C) { return { C, items: [] }; }
  function addP(Ls, T, M, bias, fx) { const it = proj(Ls.C, T, M, bias, fx); Ls.items.push(it); return it; }
  function addG(Ls, parts, bias) {            // a group: one depth, painted in the given order
    if (!parts.length) return null;
    let z = 0; for (const p of parts) z += p.z;
    const g = { z: z / parts.length + (bias || 0), g: parts };
    Ls.items.push(g); return g;
  }
  function addF(Ls, z, fn) { Ls.items.push({ z, fn }); }
  function paintList(ctx, Ls, filter) {
    const its = filter ? Ls.items.filter(filter) : Ls.items;
    its.sort((a, b) => a.z - b.z);
    ctx.save();
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const it of its) {
      if (it.fn) it.fn(ctx);
      else if (it.g) { for (const p of it.g) p.fn ? p.fn(ctx) : paintPart(ctx, p); }
      else paintPart(ctx, it);
    }
    ctx.restore();
  }
  // a posterized ball joint at frame point q, radius r (frame units)
  function ballFx(Ls, q, r, m, bias) {
    const C = Ls.C, P = C.P(q);
    const ballCol = (k) => colOf(MI[m || 'deep'], k, 0, 0, C.dimQ, 0);
    addF(Ls, P.z + (bias || 0), (ctx) => {
      const R = r * C.K * P.s;
      if (R < 0.4) return;
      const lx = C.L[0], ly = C.L[1];
      ctx.fillStyle = ballCol(1); ctx.beginPath(); ctx.arc(P.x, P.y, R, 0, TAU); ctx.fill();
      ctx.fillStyle = ballCol(3); ctx.beginPath(); ctx.arc(P.x + lx * R * 0.22, P.y + ly * R * 0.22, R * 0.74, 0, TAU); ctx.fill();
      ctx.fillStyle = ballCol(5); ctx.beginPath(); ctx.arc(P.x + lx * R * 0.42, P.y + ly * R * 0.42, R * 0.32, 0, TAU); ctx.fill();
    });
  }
  // the affine image of a disc of radius r centred at q in the plane spanned by the frame
  // axes e1, e2 (unit): returns {x, y, a, b, c, d, z, facing} so that ctx.transform(a,b,c,d,x,y)
  // maps the unit circle onto its projection (an ellipse that turns with the view)
  function discAff(C, q, e1, e2, r) {
    const P0 = C.P(q), P1 = C.P(add3(q, scl3(e1, r))), P2 = C.P(add3(q, scl3(e2, r)));
    const n = C.dir(crs3(e1, e2)), v = nrm3([-(P0.x - C.ox) / (C.K * P0.s), -(P0.y - C.oy) / (C.K * P0.s), C.D - P0.z]);
    return { x: P0.x, y: P0.y, a: P1.x - P0.x, b: P1.y - P0.y, c: P2.x - P0.x, d: P2.y - P0.y, z: P0.z, s: P0.s, facing: dot3(n, v) };
  }
  // ground shadow: the footprint (an ellipse of half-lengths a along the body, b across,
  // centred at frame point q) dropped onto the ground (y = 0) in world space
  function shadowFx(ctx, C, q, a, b, alt, strength) {
    const w = ap3(C.Rf, q), fx = dr3(C.Rf, [1, 0, 0]), fl = Math.hypot(fx[0], fx[2]) || 1;
    const f = [fx[0] / fl, 0, fx[2] / fl], sd = [-f[2], 0, f[0]];
    const spread = 1 + alt / 140, k = c01(1 - alt / 220) * (strength == null ? 1 : strength);
    if (k <= 0.01) return;
    const cx = w[0] - LKEY[0] * alt * 0.25, cz = w[2] - LKEY[2] * alt * 0.25;
    for (const [mul, al] of [[1.35, 0.12], [1, 0.2], [0.62, 0.16]]) {
      ctx.beginPath();
      for (let i = 0; i <= 18; i++) {
        const th = (i / 18) * TAU, A = a * spread * mul * Math.cos(th), B = b * spread * mul * Math.sin(th);
        const P = C.Pw([cx + f[0] * A + sd[0] * B, 0, cz + f[2] * A + sd[2] * B]);
        i ? ctx.lineTo(P.x, P.y) : ctx.moveTo(P.x, P.y);
      }
      ctx.closePath(); ctx.fillStyle = 'rgba(6,8,12,' + (al * k).toFixed(3) + ')'; ctx.fill();
    }
  }

  // ======================================================================
  //  STORMWING -- part library (built once, on the first draw)
  //  Body frame: origin at the hip, x forward, y down (the hull rides in it and
  //  pitches with it). Every template keeps its own pivot at its frame origin.
  // ======================================================================
  function merge(...Ts) {
    const T = Tpl();
    for (const S of Ts) {
      const base = T.v.length / 3;
      for (let i = 0; i < S.V.length; i++) T.v.push(S.V[i]);
      for (const f of S.f) T.f.push({ ix: f.ix.map((i) => i + base), m: f.m, fl: f.fl });
    }
    return fin(T);
  }
  function mirZ(S) {
    const T = Tpl();
    for (let i = 0; i < S.nv; i++) T.v.push(S.V[i * 3], S.V[i * 3 + 1], -S.V[i * 3 + 2]);
    for (const f of S.f) T.f.push({ ix: f.ix.slice().reverse(), m: f.m, fl: f.fl });
    return fin(T);
  }
  function moveT(S, M) {                               // bake a matrix into a template
    const T = Tpl();
    for (let i = 0; i < S.nv; i++) { const q = ap3(M, [S.V[i * 3], S.V[i * 3 + 1], S.V[i * 3 + 2]]); T.v.push(q[0], q[1], q[2]); }
    for (const f of S.f) T.f.push({ ix: f.ix.slice(), m: f.m, fl: f.fl });
    return fin(T);
  }
  // a small irregular blob [u,v,...] for decals
  function blobUV(cu, cv, ru, rv, seed, n) {
    const o = [];
    n = n || 6;
    for (let k = 0; k < n; k++) { const a = (k / n) * TAU, f = 0.72 + 0.4 * hash(seed * 13.7 + k * 3.1); o.push(c01(cu + Math.cos(a) * ru * f), c01(cv + Math.sin(a) * rv * f)); }
    return o;
  }
  const HULL_ST = [[-37, -3, 4, 5.5], [-29, -11, 10, 10], [-15, -18.5, 16.5, 13], [1, -23.5, 20.5, 15], [16, -27, 20, 15.5],
    [29, -22.5, 15.5, 13.5], [37.5, -14, 10.5, 10], [42, -5, 3, 5]];
  const HN = 10;
  // DAMAGE LOOKS, by stage (0: 100-66, 1: 66-33, 2: 33-10, 3: under 10). A facet id is
  // [segment, facet]: facet 0 = the +z flank, 9 / 1 the +z upper / lower side, 8 / 7 the back
  // (either side of the spine), 5 = the -z flank, 6 / 4 its upper / lower side.
  // HOLES: torn-off armour folded over a facet edge [seg, facet, adjacent facet, u, u-radius,
  // seed]; each shows a dark cavity, ribs, live wiring (glowing), a torn flap, a soot ring, and
  // from 33% down a glowing core of exposed internals. Both flanks get their own (not mirrored).
  const H1 = [[2, 0, 9, 0.38, 0.3, 1], [1, 9, 8, 0.55, 0.3, 2], [2, 5, 6, 0.55, 0.3, 3], [1, 6, 7, 0.42, 0.28, 4]];
  const H2 = H1.concat([[1, 0, 1, 0.45, 0.34, 5], [3, 8, 7, 0.5, 0.3, 6], [5, 0, 9, 0.5, 0.36, 7], [1, 5, 4, 0.6, 0.32, 8], [5, 5, 6, 0.45, 0.36, 9]]);
  const H3 = H2.concat([[2, 1, 2, 0.6, 0.28, 10], [0, 0, 9, 0.5, 0.4, 11], [4, 8, 9, 0.4, 0.3, 12], [2, 4, 3, 0.35, 0.28, 13], [0, 5, 6, 0.5, 0.4, 14], [4, 7, 6, 0.55, 0.3, 15]]);
  const HOLES = [[], H1, H2, H3];
  const DENTS = [[], [[3, 9, 0.14], [2, 1, 0.12], [1, 6, 0.12]], [[3, 9, 0.16], [2, 1, 0.14], [1, 6, 0.14], [4, 6, 0.16], [5, 0, 0.12]],
    [[3, 9, 0.18], [2, 1, 0.16], [1, 6, 0.16], [4, 6, 0.18], [5, 0, 0.14], [1, 8, 0.2], [5, 5, 0.14]]];
  // scuffs (light, stage 0 on), soot burns (heavier, stage 1 on), cracks
  const SC0 = [[2, 9, blobUV(0.3, 0.45, 0.16, 0.22, 1), 'scuff'], [3, 1, blobUV(0.55, 0.5, 0.14, 0.2, 2), 'scuff'], [1, 8, blobUV(0.5, 0.4, 0.2, 0.25, 3), 'scuff'],
    [4, 6, blobUV(0.4, 0.5, 0.15, 0.22, 4), 'scuff'], [2, 4, blobUV(0.6, 0.5, 0.18, 0.25, 5), 'scuff'], [5, 9, blobUV(0.45, 0.5, 0.2, 0.25, 6), 'scuff'],
    [1, 5, blobUV(0.3, 0.5, 0.14, 0.2, 61), 'scuff'], [3, 4, blobUV(0.5, 0.5, 0.16, 0.2, 62), 'scuff']];
  const SC1 = SC0.concat([[3, 9, [0.55, 0.15, 0.7, 0.4, 0.68, 0.44, 0.52, 0.2], 'black'], [3, 9, [0.68, 0.4, 0.62, 0.7, 0.66, 0.72, 0.72, 0.42], 'black'],
    [3, 6, [0.3, 0.2, 0.45, 0.5, 0.43, 0.54, 0.28, 0.24], 'black'], [0, 9, blobUV(0.5, 0.5, 0.4, 0.4, 63), 'soot']]);
  const SC2 = SC1.concat([[3, 9, blobUV(0.5, 0.5, 0.35, 0.45, 11), 'soot'], [5, 1, blobUV(0.4, 0.5, 0.3, 0.4, 13), 'soot'], [4, 4, blobUV(0.5, 0.45, 0.3, 0.4, 15), 'soot'],
    [6, 0, blobUV(0.5, 0.5, 0.35, 0.4, 16), 'soot'], [6, 5, blobUV(0.5, 0.5, 0.35, 0.4, 64), 'soot'], [3, 6, blobUV(0.6, 0.5, 0.3, 0.4, 65), 'soot']]);
  const SC3 = SC2.concat([[4, 1, blobUV(0.5, 0.5, 0.3, 0.4, 18), 'soot'], [3, 3, blobUV(0.5, 0.5, 0.35, 0.4, 19), 'soot'], [6, 9, blobUV(0.5, 0.5, 0.35, 0.4, 66), 'soot']]);
  const SCUFFS = [SC0, SC1, SC2, SC3];
  function jagUV(cu, cv, ru, rv, seed) {
    const o = [];
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * TAU, f = (k % 2 ? 0.62 : 1) * (0.8 + 0.35 * hash(seed * 7.7 + k * 1.9));
      o.push(clamp(cu + Math.cos(a) * ru * f, 0.02, 0.98), clamp(cv + Math.sin(a) * rv * f, 0, 1));
    }
    return o;
  }
  // the hole's half on facet fi; `edge` = the v (0 or 1) of the edge it shares with its twin
  function holeHalf(T, seg, fi, edge, cu, ru, seed, stage, flap) {
    const R = T.rings, cv = edge ? 0.7 : 0.3, rv = 0.42;
    decal(T, R, HN, seg, fi, blobUV(cu, cv, ru * 1.5, rv * 1.15, seed + 40, 8), 'soot', 0.3);
    decal(T, R, HN, seg, fi, jagUV(cu, cv, ru, rv, seed), 'inner', 0.34);
    decal(T, R, HN, seg, fi, [cu - ru * 0.38, cv - rv * 0.6, cu - ru * 0.26, cv - rv * 0.6, cu - ru * 0.26, cv + rv * 0.6, cu - ru * 0.38, cv + rv * 0.6].map((v, i) => (i % 2 ? clamp(v, 0, 1) : v)), 'rib', 0.38);
    decal(T, R, HN, seg, fi, [cu + ru * 0.2, cv - rv * 0.55, cu + ru * 0.31, cv - rv * 0.55, cu + ru * 0.31, cv + rv * 0.55, cu + ru * 0.2, cv + rv * 0.55].map((v, i) => (i % 2 ? clamp(v, 0, 1) : v)), 'rib', 0.38);
    const w = 0.055;
    decal(T, R, HN, seg, fi, [cu - ru * 0.55, cv - rv * 0.3, cu - ru * 0.05, cv + rv * 0.25, cu - ru * 0.05 + w, cv + rv * 0.25 + 0.1, cu - ru * 0.55 + w, cv - rv * 0.3 + 0.1].map((v, i) => (i % 2 ? clamp(v, 0, 1) : v)), 'wire', 0.42);
    decal(T, R, HN, seg, fi, [cu - ru * 0.05, cv + rv * 0.25, cu + ru * 0.5, cv - rv * 0.2, cu + ru * 0.5 + w, cv - rv * 0.2 + 0.1, cu - ru * 0.05 + w, cv + rv * 0.25 + 0.1].map((v, i) => (i % 2 ? clamp(v, 0, 1) : v)), 'wire', 0.42);
    if (stage >= 2) decal(T, R, HN, seg, fi, blobUV(cu, cv, ru * 0.36, rv * 0.32, seed + 9, 7), 'heat', 0.44);
    if (flap) {                                         // a torn plate bent out over the far rim
      const vE = edge ? cv - rv * 0.85 : cv + rv * 0.85;
      const E0 = facetAt(R, HN, seg, fi, cu - ru * 0.7, clamp(vE, 0, 1), 0.3), E1 = facetAt(R, HN, seg, fi, cu + ru * 0.35, clamp(vE, 0, 1), 0.3);
      const ac = scl3(nrm3(E0[3]), edge ? -1 : 1), len = len3(E0[3]) * 0.4, th = 1.0 + 0.4 * hash(seed);
      const tip = (E) => add3(E[0], add3(scl3(ac, Math.cos(th) * len), scl3(E[1], Math.sin(th) * len)));
      tf(T, [E0[0], E1[0], tip(E1), add3(tip(E0), scl3(E0[1], len * 0.25))].map((p) => tv(T, p[0], p[1], p[2])), MI.steel, null, 1);
    }
  }
  function holeSides(fi, fi2) { return ((fi + 1) % HN) === fi2 ? [1, 0] : [0, 1]; }
  // hole centres (body frame) for the smoke, fire and glow that ride on them
  function holeSpots(stage) {
    const R = loftRings(HULL_ST, HN, DENTS[stage]);
    return HOLES[stage].map(([seg, fi, fi2, cu]) => {
      const [e1] = holeSides(fi, fi2), q = facetAt(R, HN, seg, fi, cu, e1, 0.2), q2 = facetAt(R, HN, seg, fi2, cu, e1 ? 0 : 1, 0.2);
      return { p: q[0], n: nrm3(add3(q[1], q2[1])), near: Math.cos((fi / HN) * TAU) + Math.cos((fi2 / HN) * TAU) > 0 };
    });
  }
  function hullT(stage) {
    const mat = (i, fi) => {
      const sn = Math.sin((fi / HN) * TAU);
      if (sn > 0.8) return 'dk';
      if (sn < -0.8) return 'lite';
      const hs = hash(i * 7.31 + fi * 3.17 + 0.37);
      return hs < 0.34 ? 'camoA' : hs < 0.62 ? 'camoB' : 'steel';
    };
    const out = {};
    for (const part of ['near', 'far']) {
      const T = loft(HULL_ST, HN, mat, part, DENTS[stage], 'dk');
      const mine = (fi) => (part === 'near') === (Math.cos((fi / HN) * TAU) > 0);
      // a hazard band on each flank
      if (mine(0)) decal(T, T.rings, HN, 5, 0, [0.22, 0.06, 0.36, 0.06, 0.36, 0.94, 0.22, 0.94], 'hazard', 0.3);
      if (mine(5)) decal(T, T.rings, HN, 5, 5, [0.22, 0.06, 0.36, 0.06, 0.36, 0.94, 0.22, 0.94], 'hazard', 0.3);
      for (const d of SCUFFS[stage]) if (mine(d[1])) decal(T, T.rings, HN, d[0], d[1], d[2], d[3]);
      for (const [seg, fi, fi2, cu, ru, seed] of HOLES[stage]) {
        const [e1, e2] = holeSides(fi, fi2);
        if (mine(fi)) holeHalf(T, seg, fi, e1, cu, ru, seed, stage, true);
        if (mine(fi2)) holeHalf(T, seg, fi2, e2, cu, ru, seed + 50, stage, false);
      }
      out[part] = fin(T);
    }
    return out;
  }
  const PAUL = [-4, -23, 6, -31, 21, -29.5, 25, -20, 12, -15, -1, -16];
  function paulT(stage) {                             // shoulder pauldron (near side; +z = out)
    const T = Tpl();
    plate(PAUL, 3, 'lite', 'dk', 'dk', T);
    const face = (pts, m, z) => { const ix = []; for (let i = 0; i < pts.length; i += 2) ix.push(tv(T, pts[i], pts[i + 1], z)); tf(T, ix, MI[m], [0, 0, 1]); };
    face([7, -27.6, 10.4, -27.6, 6, -18, 2.6, -18], 'hazard', 1.62);
    face([13.6, -27.2, 17, -27, 12.6, -17.6, 9.2, -17.6], 'hazard', 1.62);
    if (stage === 0) face([16, -25, 19, -24, 20, -22, 17, -22.6], 'scuff', 1.64);
    if (stage >= 1) {
      face([1, -24, 5, -26, 8, -24.5, 11, -27, 11.4, -26.4, 8.3, -23.6, 5.1, -25.2, 1.3, -23.3], 'black', 1.66);
      face([8, -24.5, 9.5, -21, 13, -19.5, 12.6, -19, 9, -20.4, 7.4, -24.2], 'black', 1.66);
    }
    if (stage >= 2) face([14, -28, 20, -27, 22, -23, 17, -21, 13, -24], 'soot', 1.64);
    return fin(T);
  }
  function finT(stage) {                               // spine fins (lightning rods), body frame
    const T = Tpl(), fins = [[-25, -12.5, 11], [-14, -17.5, 13], [-3, -21.5, 15]];
    fins.forEach(([x, y, hg], k) => {
      if (stage >= 2 && k === 1) {                     // snapped off half way
        plate([x - 3.5, y + 1.5, x + 4, y + 1, x - 0.9, y - hg * 0.42, x - 2.2, y - hg * 0.5, x - 2.6, y - hg * 0.38], 2.4, 'dk', 'deep', null, T);
        return;
      }
      plate([x - 3.5, y + 1.5, x + 4, y + 1, x - 5, y - hg], 2.4, 'dk', 'deep', null, T);
      plate([x - 4.1, y - hg * 0.72, x - 3.2, y - hg * 0.7, x - 5, y - hg], 2.7, 'volt', 'volt', null, T);
    });
    return fin(T);
  }
  function ductT(stage) {                              // turbine housing, near half (z 12..16.6)
    const T = ringT(10, 17, 12.5, 12, 16.6, 'dk', 'black', 'deep', null, Math.PI / 10);
    const T2 = Tpl();
    for (let i = 0; i < T.V.length; i++) T2.v.push(T.V[i]);
    T2.f = T.f.slice();
    const face = (pts, m) => { const ix = []; for (let i = 0; i < pts.length; i += 2) ix.push(tv(T2, pts[i], pts[i + 1], 16.68)); tf(T2, ix, MI[m], [0, 0, 1]); };
    for (let k = 0; k < 8; k++) {                     // housing bolts
      const a = (k / 8) * TAU + 0.2, x = Math.cos(a) * 14.8, y = Math.sin(a) * 14.8;
      face([x - 0.8, y - 0.8, x + 0.8, y - 0.8, x + 0.8, y + 0.8, x - 0.8, y + 0.8], 'lite');
    }
    if (stage >= 2) {
      face([-6, -14.6, -8, -16.5, -7.4, -16.9, -5.4, -15], 'black');
      face([12.8, 4, 14.2, 6.5, 16.2, 6.8, 16.3, 7.4, 13.8, 7.2, 12.3, 4.3], 'black');
    }
    if (stage >= 3) face([-13, 6, -15, 8.5, -14.4, 9, -12.5, 6.4], 'black');
    return fin(T2);
  }
  const COLLAR = [27.5, -15, 37, -14, 42, -7, 40, 1, 31, 0, 27, -7];
  const HEAD_ST = [[-9, -5.5, 4, 5.5], [-3, -11, 5, 8], [8, -12.5, 4.5, 7.6], [20, -9.6, 3.8, 6.2], [31, -5.6, 3, 4.4], [38.5, -1.6, 2.2, 2.2]];
  const JAW_ST = [[-1, -1, 3.5, 4.8], [10, -1, 6.5, 5.2], [22, -1, 5, 4.2], [32.5, -1, 2.4, 2.4]];
  const hwAt = (st, x) => { for (let i = 1; i < st.length; i++) if (x <= st[i][0]) return lerp(st[i - 1][3], st[i][3], (x - st[i - 1][0]) / (st[i][0] - st[i - 1][0])); return st[st.length - 1][3]; };
  function headT() {
    const T = loft(HEAD_ST, 6, (i, fi) => (fi === 1 || fi === 2 ? 'dk' : fi === 4 || fi === 5 ? (i >= 1 && i <= 3 ? 'lite' : 'steel') : 'steel'), 'all', null, 'dk');
    for (const sgn of [1, -1]) for (let x = 16; x <= 31; x += 5) {         // upper teeth
      const z = sgn * (hwAt(HEAD_ST, x) * 0.78);
      tf(T, [tv(T, x, 3.4, z), tv(T, x + 1.8, 6.6, z), tv(T, x + 3.6, 3.2, z)], MI.tooth, null, 1);
    }
    return fin(T);
  }
  function jawT() {
    const T = loft(JAW_ST, 6, (i, fi) => (fi === 4 || fi === 5 ? 'inner' : 'dk'), 'all', null, 'deep');
    for (const sgn of [1, -1]) for (let x = 11; x <= 27; x += 5.2) {
      const z = sgn * (hwAt(JAW_ST, x) * 0.72);
      tf(T, [tv(T, x, -0.8, z), tv(T, x + 1.9, -3.6, z), tv(T, x + 3.8, -0.8, z)], MI.tooth, null, 1);
    }
    return fin(T);
  }
  function eyeT() {                                    // near eye (+z = out of the head)
    const T = Tpl();
    plate([10.5, -7.6, 21, -5.6, 20.4, -3.6, 10.2, -5], 0.6, 'eye', 'eye', null, T);
    const ix = [[13, -6.7], [19.5, -5.4], [19.2, -4.6], [12.8, -5.6]].map((p) => tv(T, p[0], p[1], 0.36));
    tf(T, ix, MI.core, [0, 0, 1]);
    return fin(T);
  }
  let TP = null;
  function lib() {
    if (TP) return TP;
    const L = {};
    L.hull = [0, 1, 2, 3].map(hullT);
    L.holes = [0, 1, 2, 3].map(holeSpots);
    L.paul = [0, 1, 2, 3].map(paulT);
    L.paulF = L.paul.map(mirZ);
    L.fins = [0, 1, 2, 3].map(finT);
    L.duct = [0, 1, 2, 3].map(ductT);
    L.ductF = L.duct.map(mirZ);
    L.collar = plate(COLLAR, 17, 'deep', 'steel');
    L.barrel = tube(6, 2.4, 2.1, 'dk', 'black');
    L.muzzle = tube(6, 3, 3, 'deep', 'black');
    L.bayDoor = plate([0, 0, 18, 0, 18, 5.2, 0, 5.2], 0.9, 'dk', 'deep');
    L.bayHole = plate([0, -5, 18, -5, 18, 5, 0, 5], 0.3, 'black', 'black');
    L.neck = NECKW.slice(0, 4).map((w, i) => tube(8, w, NECKW[i + 1], i % 2 ? 'dk' : 'steel', 'dk'));
    L.spike = plate([0.25, 0, 0.75, 0, 0.12, 5.2], 1.8, 'deep', 'dk');
    L.head = headT();
    L.jaw = jawT();
    L.eye = eyeT(); L.eyeF = mirZ(L.eye);
    L.brow = plate([4, -12.2, 21, -9.4, 19, -6.2, 6, -8], 2.2, 'dk', 'deep');
    L.frill = plate([-6, -6, -21, -4, -16, 1, -6, 1.5], 1.4, 'dk', 'deep');
    L.horn = cone(5, 2.4, 'dk', 'dk');
    L.hornTip = cone(5, 1.05, 'volt', 'volt');
    L.hornStub = merge(tube(5, 2.4, 1.6, 'dk', 'soot', { x0: 0, x1: 1 }));
    L.upper = tube(8, 6.2, 5.2, 'steel', 'dk');
    L.fore = tube(8, 5, 3.4, 'lite', 'dk');
    L.vane = [plate([0, 4, 0.8, 3.1, 0.8, -2.1, 0, -3], 1.8, 'camoB', 'dk'), plate([0, 4, 0.8, 3.1, 0.8, -2.1, 0, -3], 1.8, 'steel', 'dk')];
    L.vaneTip = plate([0.8, 3.1, 1, 0, 0.8, -2.1], 1.9, 'volt', 'dk');
    L.vaneBroke = plate([0.8, 3.1, 0.86, 1.6, 0.83, 0.7, 0.9, -0.2, 0.84, -1.2, 0.8, -2.1], 1.9, 'soot', 'dk');
    L.claw = cone(4, 1.6, 'pale', 'pale');
    L.nacelle = merge(tube(8, 6.8, 6.8, 'steel', 'black', { x0: -12, x1: 9.5, mc1: 'deep' }), tube(8, 5.2, 6.9, 'deep', null, { x0: 9.5, x1: 15.5 }),
      tube(8, 7.05, 7.05, 'hazard', null, { x0: -3.2, x1: -0.8 }), tube(8, 7.05, 7.05, 'dk', null, { x0: -11.6, x1: -10.2 }));
    L.thigh = tube(8, 7.2, 5, 'steel', 'dk');
    L.shin = tube(6, 5, 3.7, 'deep', 'deep');
    L.foot = tube(6, 3.7, 3, 'steel', 'dk');
    L.ram = tube(4, 0.8, 0.8, 'pale', null);
    L.talon = tube(4, 2.3, 1.5, 'steel', 'dk');
    L.tail = TAILW.slice(0, 6).map((w, i) => tube(8, w, TAILW[i + 1], i % 2 ? 'dk' : 'steel', 'dk'));
    L.tailFin = merge(plate([-3, 1, 1, 15, 8, 13.5, 11, 1], 2.2, 'dk', 'deep'), plate([0.4, 12, 1, 15, 8, 13.5, 7, 10.5], 2.5, 'volt', 'volt'),
      plate([-1, -1, 4, -9, 9, -1], 2, 'dk', 'deep'), plate([9, 2, 19, 0, 9, -2], 1.4, 'pale', 'pale'));
    TP = L;
    return L;
  }

  // ======================================================================
  //  STORMWING -- the rig. The pose is worked out in the frame's x-y plane (as the
  //  side-on concept was drawn), then lifted into 3D: the wings stroke out of that
  //  plane round the body's long axis, the neck and head lead a turn, the tail
  //  swings through depth behind.
  // ======================================================================
  const SIZE = { S: 1, M: 1.15, L: 1.3 };
  // REVISION 2 scale: the boss's standing height at size S in tank heights (was 2.6), the fight
  // views' tank height, the factor that keeps an approved boss-attached effect (or a hover
  // height) in proportion to the bigger boss, and the wingling's size factor (on screen it keeps
  // its approved size while the tanks shrink 20%)
  const BOSS_S = 4.0, UB = BOSS_S / 2.6, WING_K = 1.25;
  const tankU = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const NECK = {
    hover: [-1.25, -1.0, -0.7, -0.36], rest: [-1.2, -0.95, -0.62, -0.3], fly: [-0.62, -0.38, -0.18, -0.02],
    attack: [-1.02, -0.74, -0.38, -0.04], special: [-1.5, -1.32, -1.08, -0.84], move: [-1.12, -0.86, -0.56, -0.24],
  };
  const HEADREL = { hover: 0.42, rest: 0.4, fly: 0.12, attack: 0.36, special: 0.04, move: 0.3 };
  const NECKW = [8.4, 7.6, 6.8, 6.1, 5.5];
  const TAILL = [12, 11, 10, 9, 8, 7.5], TAILW = [6.6, 5.8, 5.0, 4.2, 3.4, 2.7, 2.1];
  const VLEN = [50, 52, 46, 38, 30], VAT = [1, 0.8, 0.58, 0.36, 0.14];
  const Y34 = 0.32;                                // the default 3/4 turn toward the viewer
  const yawOf = (s) => (s.yaw != null ? s.yaw : s.face === -1 ? Math.PI - Y34 : Y34);
  const stageOf = (hp) => (hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3);
  // critical (under 10%): the lights dip now and then -- slow smooth dips, at most
  // about one a second, never a strobe; Reduced motion holds them steady and dim
  function lightLevel(stage, t, red) {
    if (stage < 3) return 1;
    if (red) return 0.78;
    const d1 = Math.pow(Math.max(0, Math.sin(t * 2.6 + 0.3)), 6), d2 = Math.pow(Math.max(0, Math.sin(t * 1.7 + 2.0)), 10);
    return 1 - Math.min(0.62, 0.55 * d1 + 0.4 * d2);
  }

  function rig(s) {
    const t = s.t || 0, red = !!s.reduced, act = s.act || 'idle', phase = s.phase || 1;
    const hp = s.hp == null ? 1 : c01(s.hp), stage = stageOf(hp);
    const u = s.u > 0 ? s.u : 40;
    const K = (u * BOSS_S * (s.sizeK || SIZE[s.size] || 1) * (s.scale || 1)) / 106.3;
    const fly = act === 'fly';
    const altU = s.alt != null ? s.alt : (!fly && phase === 3) ? 0 : fly ? 2.1 : 0.85;
    const alt = (altU * u * UB) / K;                 // hover units: the pose keeps its proportions
    let air = fly ? 1 : c01((alt - 3) / 14);
    if (s.legTuck != null) air = Math.max(air, c01(s.legTuck));
    const mo = red ? 0.5 : 1;
    const mode = act === 'special' ? 'special' : fly ? 'fly' : (alt < 2 ? 'rest' : 'hover');
    const nkey = act === 'special' ? 'special' : fly ? 'fly' : act === 'attack' ? 'attack' : act === 'move' ? 'move' : (alt < 2 ? 'rest' : 'hover');
    const freq = (fly ? 1.05 : 1.35) * (red ? 0.6 : 1);
    const ph = s.wing != null ? ((s.wing % 1) + 1) % 1 : (((t * freq) % 1) + 1) % 1;
    const bob = alt > 1 ? Math.sin(TAU * (ph + 0.2)) * (fly ? 2 : 3) * mo * air : 0;
    let pitch = fly ? -0.05 : mode === 'special' ? 0.2 : act === 'attack' ? 0.03 : mode === 'rest' ? 0.06 : 0.09;
    pitch += (s.pitch || 0) + (red ? 0 : 0.025 * Math.sin(t * 1.1));
    const hipY = -(50 + alt) + bob;
    const Mb = mMul(mT(0, hipY), mR(-pitch));
    const B = (x, y) => mAp(Mb, x, y);
    const R = { s, t, red, act, phase, hp, stage, u, ub: u * UB, K, fly, alt, air, mo, mode, ph, pitch, hipY, Mb, B };
    R.yaw = yawOf(s);
    R.Mb3 = mm(mT3(0, hipY, 0), mRz(-pitch));
    R.light = lightLevel(stage, t, red) * (s.light == null ? 1 : s.light);
    const spread = c01(s.spread || 0), beatK = s.beat == null ? 1 : c01(s.beat);

    // wings: the side-on stroke (as drawn in the concept) + phi, the stroke out of the
    // body plane round the long axis (0 = straight up, larger = out to the side)
    const wing = (sh, lag) => {
      const p = (((ph - lag) % 1) + 1) % 1;
      const st0 = p < 0.42 ? sm(p / 0.42) : 1 - sm((p - 0.42) / 0.58), st = 0.5 + (st0 - 0.5) * beatK;
      let a1, b, spr, nac, thrust, phi;
      if (mode === 'special') { a1 = -1.78 + (red ? 0 : 0.03 * Math.sin(t * 29 + lag * 9)); b = -0.38; spr = 1.12; nac = 2.0; thrust = 0.5; phi = 0.52; }
      else if (mode === 'rest') { a1 = -1.95 + 0.04 * Math.sin(t * 1.3 + lag * 5) * mo; b = -1.55; spr = 0.5; nac = 2.2; thrust = 0.14; phi = 0.16; }
      else {
        const amp = (fly ? 1 : 0.82) * (red ? 0.6 : 1), k = 0.5 + (st - 0.5) * amp;
        a1 = fly ? lerp(-1.62, -3.0, k) : lerp(-1.78, -2.88, k);
        b = -0.42 + 0.32 * Math.sin(TAU * p) * amp * beatK;
        spr = lerp(0.6, 1.0, st);
        nac = fly ? 3.02 : 1.72; thrust = fly ? 1 : 0.85;
        phi = fly ? 0.16 + 0.72 * k : 0.36 + 0.34 * k;
      }
      if (spread > 0) { a1 = lerp(a1, -1.66, spread); b = lerp(b, 0.02, spread); spr = lerp(spr, 1.25, spread); phi = lerp(phi, 1.0, spread); }
      a1 -= pitch;
      const a2 = a1 + b, E = pt(sh, a1, 24), Wr = pt(E, a2, 30);
      const vanes = [];
      for (let i = 0; i < 5; i++) vanes.push({ root: mid(E, Wr, VAT[i]), ang: a2 + 0.14 - spr * i * 0.36, len: VLEN[i] });
      return { S: sh, E, Wr, a1, a2, vanes, nacA: nac - (fly ? pitch : 0), thrust, phi };
    };
    R.wingN = wing(B(5, -22), 0);
    R.wingF = wing(B(5, -22), 0.045);

    // legs: hang in the air, IK-planted on the ground, blended in between
    const leg = (hb, side) => {
      const H = B(hb[0], hb[1]);
      const sw = red ? 0 : 0.07 * Math.sin(t * 1.4 + side * 1.7);
      const A = fly || air >= 1 ? [2.25, 2.78, 2.98, 2.5] : [1.0 + sw, 2.15 + sw, 1.3 + sw, 0.75];
      const A2 = [2.25, 2.78, 2.98, 2.5];
      const tk2 = c01(s.legTuck || 0);
      const ap = A.map((a, i) => lerp(a, A2[i], tk2) - pitch * 0.6);
      let Kn = pt(H, ap[0], 20), Hk = pt(Kn, ap[1], 19), Bl = pt(Hk, ap[2], 12), toe = ap[3];
      if (air < 1) {
        const hx = H[0] + (side ? -9 : 1);
        const hockT = [hx - 2, -13], ballT = [hx + 3, -2.4];
        const dx = hockT[0] - H[0], dy = hockT[1] - H[1];
        const d = clamp(Math.hypot(dx, dy), 2, 38.9), a = Math.atan2(dy, dx);
        const ca = clamp((400 + d * d - 361) / (40 * d), -1, 1);
        const knP = pt(H, a - Math.acos(ca), 20);
        const hkP = pt(knP, Math.atan2(hockT[1] - knP[1], hockT[0] - knP[0]), 19);
        Kn = mid(knP, Kn, air); Hk = mid(hkP, Hk, air); Bl = mid(ballT, Bl, air); toe = lerp(0.02, toe, air);
      }
      return { H, Kn, Hk, Bl, toe };
    };
    R.legN = leg([4, 13], 0);
    R.legF = leg([-4, 12], 1);

    // tail: curls (tailCurl), sways through depth, never under the ground
    {
      const base = B(-34, 2);
      let ang = (fly ? 3.04 : mode === 'rest' ? 2.42 : 2.6) - pitch, psi = 0;
      const curl = fly ? [0.01, 0.01, 0, -0.01, -0.02, -0.02] : mode === 'rest' ? [0.1, 0.15, 0.2, 0.25, 0.25, 0.2] : [-0.04, 0.02, 0.1, 0.15, 0.2, 0.2];
      const tc = s.tailCurl || 0, P = [[base[0], base[1], 0]];
      for (let i = 0; i < 6; i++) {
        ang += curl[i] + mo * (fly ? 0.07 : 0.09) * Math.sin(t * (fly ? 3 : 1.6) - i * 0.7) + tc * 0.2;
        psi += (red ? 0.02 : 0.06 * Math.sin(t * 1.25 - i * 0.55)) + (s.tailYaw || 0) / 6;
        const q = P[i], L = TAILL[i];
        const n = [q[0] + Math.cos(ang) * Math.cos(psi) * L, q[1] + Math.sin(ang) * L, q[2] + Math.cos(ang) * Math.sin(psi) * L];
        if (n[1] > -1.6) n[1] = -1.6;
        P.push(n);
      }
      R.tail = P;
    }

    // neck + head (the head leads a turn: headYaw)
    {
      const NA = NECK[nkey].map((a, i) => a - pitch + mo * 0.05 * Math.sin(t * 1.3 + i * 0.5) + (s.neckBend || 0) * ((i + 1) / 4));
      const hy = s.headYaw || 0, b0 = B(30, -18), N = [[b0[0], b0[1], 0]];
      for (let i = 0; i < 4; i++) {
        const ps = (hy * (i + 1)) / 6, q = N[i], a = NA[i];
        N.push([q[0] + Math.cos(a) * Math.cos(ps) * 9.5, q[1] + Math.sin(a) * 9.5, q[2] + Math.cos(a) * Math.sin(ps) * 9.5]);
      }
      R.neck = N; R.neckA = NA;
      const ha = NA[3] + HEADREL[nkey] + (s.headAim || 0);
      R.Mh = mmm(mT3(N[4][0], N[4][1], N[4][2]), mRy(hy), mRz(ha), mS3(0.92, 0.92, 0.92));
      const jaw0 = { special: 0.62, attack: 0.46, fly: 0.12, move: 0.16 }[act] || 0.06;
      R.jaw = s.jaw != null ? s.jaw : jaw0 + (red ? 0 : 0.03 * Math.sin(t * 0.9));
    }

    // collar battery (Broadside): five barrels fanned from the chest, side by side in depth
    {
      const pv = B(36, -6);
      const base = (s.aim != null ? s.aim : act === 'attack' ? 0.42 : 0.28) - pitch;
      R.barrels = [];
      for (let i = 0; i < 5; i++) {
        const a = s.barrels && s.barrels[i] != null ? s.barrels[i] : base + (i - 2) * 0.21;
        const rc = s.recoil ? c01(s.recoil[i] != null ? s.recoil[i] : s.recoil) : 0;
        const p0 = pt(pv, a, 4), p1 = pt(pv, a, 19.5 - rc * 5), z = (i - 2) * 3;
        R.barrels.push({ a, p0: [p0[0], p0[1], z], p1: [p1[0], p1[1], z], rc, d: [Math.cos(a), Math.sin(a), 0] });
      }
    }
    R.bay = c01(s.bay || 0);
    R.charge = c01(s.charge || 0);
    return R;
  }

  // ---- building the parts into a render list --------------------------------------
  function ballIt(C, q, r, m, bias) {
    const P = C.P(q), dimQ = C.dimQ, mi = MI[m || 'deep'];
    const it = {
      z: P.z + (bias || 0),
      fn: (ctx) => {
        const R = r * C.K * P.s;
        if (R < 0.4) return;                                     // the ball cut (never in the fight: wb_render pins it)
        const lx = C.L[0], ly = C.L[1];
        ctx.fillStyle = colOf(mi, 1, 0, 0, dimQ, 0); ctx.beginPath(); ctx.arc(P.x, P.y, R, 0, TAU); ctx.fill();
        ctx.fillStyle = colOf(mi, 3, 0, 0, dimQ, 0); ctx.beginPath(); ctx.arc(P.x + lx * R * 0.2, P.y + ly * R * 0.2, R * 0.74, 0, TAU); ctx.fill();
        ctx.fillStyle = colOf(mi, 5, 0, 0, dimQ, 0); ctx.beginPath(); ctx.arc(P.x + lx * R * 0.4, P.y + ly * R * 0.4, R * 0.3, 0, TAU); ctx.fill();
      },
    };
    if (QB) { it.bone = QB.cur; it.ball = [q, r]; }
    return it;
  }
  // jet plume from frame point q along unit frame direction d (len, half-width in frame units)
  function plumeIt(C, q, d, len, hw, strength, far, t, red, bias) {
    const P0 = C.P(q), P1 = C.P(add3(q, scl3(d, len)));
    return {
      z: P0.z + (bias || 0),
      fn: (ctx) => {
        if (strength <= 0.05) return;
        const dx = P1.x - P0.x, dy = P1.y - P0.y, sl = Math.hypot(dx, dy), full = len * C.K * P0.s;
        const fsh = full > 0 ? sl / full : 0, ang = Math.atan2(dy, dx), W = hw * C.K * P0.s;
        const fl = red ? 0.97 + 0.03 * Math.sin(t * 6) : 0.86 + 0.14 * Math.sin(t * 47 + (far ? 2 : 0));
        const a = (far ? 0.75 : 1) * strength, L = sl * fl;
        lance(ctx, P0.x, P0.y, ang, L * 1.5, W * 1.4, [[0, 'rgba(255,214,90,' + (0.32 * a).toFixed(3) + ')'], [0.5, 'rgba(255,150,50,' + (0.14 * a).toFixed(3) + ')'], [1, 'rgba(255,120,40,0)']]);
        lance(ctx, P0.x, P0.y, ang, L, W, [[0, 'rgba(255,246,214,' + (0.95 * a).toFixed(3) + ')'], [0.3, 'rgba(255,214,70,' + (0.8 * a).toFixed(3) + ')'], [0.7, 'rgba(255,140,40,' + (0.35 * a).toFixed(3) + ')'], [1, 'rgba(255,120,40,0)']]);
        lance(ctx, P0.x, P0.y, ang, L * 0.45, W * 0.5, [[0, 'rgba(255,250,232,' + a.toFixed(3) + ')'], [1, 'rgba(255,236,170,0)']]);
        if (fsh < 0.6) glow(ctx, P0.x, P0.y, W * 1.6 * (1.2 - fsh), '#ffd23f', 0.55 * a * (1 - fsh));   // seen end-on
      },
    };
  }
  // a glowing fan disc in its own plane: frame centre q, in-plane unit axes e1, e2, radius r
  function fanIt(C, q, e1, e2, r, o) {
    const A = discAff(C, q, e1, e2, r);
    if (o.twoSided ? Math.abs(A.facing) < 0.04 : A.facing < 0.04) return null;
    const it = { z: A.z + (o.bias || 0), fn: (ctx) => { ctx.save(); ctx.transform(A.a, A.b, A.c, A.d, A.x, A.y); paintFan(ctx, o); ctx.restore(); } };
    if (QB) { it.bone = QB.cur; it.disc = [q, e1, e2, r]; }
    return it;
  }
  // the turbine face in unit-disc space (the transform makes it an ellipse in 3D)
  function paintFan(ctx, o) {
    const t = o.t, red = o.red, li = o.light == null ? 1 : o.light, spin = o.spin;
    glow(ctx, 0, 0, 2.0 + 0.35 * (o.over || 0), '#ffd23f', (0.4 + 0.25 * (o.over || 0)) * li);
    ctx.fillStyle = '#14171d'; ctx.beginPath(); ctx.arc(0, 0, 1.04, 0, TAU); ctx.fill();
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, mixHex('#fff5d2', '#3a2c1a', 1 - li)); g.addColorStop(0.42, mixHex('#ffeb94', '#3a2c1a', 1 - li));
    g.addColorStop(0.8, mixHex('#ffc928', '#3a2c1a', 1 - li)); g.addColorStop(1, mixHex('#e09a12', '#3a2c1a', 1 - li));
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 0.96, 0, TAU); ctx.fill();
    const nb = o.blades || 7;
    for (let k = 0; k < nb; k++) {
      const a = spin + (k / nb) * TAU, r0 = 0.3, r1 = 0.9;
      poly(ctx, 'rgba(36,41,50,0.86)', [Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a + 0.28) * r1, Math.sin(a + 0.28) * r1,
        Math.cos(a + 0.56) * r1, Math.sin(a + 0.56) * r1, Math.cos(a + 0.3) * r0, Math.sin(a + 0.3) * r0]);
    }
    ctx.fillStyle = '#5f6a79'; ctx.beginPath(); ctx.arc(0, 0, 0.32, 0, TAU); ctx.fill();
    ctx.fillStyle = mixHex('#fff5d2', '#3a2c1a', 1 - li); ctx.beginPath(); ctx.arc(0, 0, 0.15, 0, TAU); ctx.fill();
    if (o.glint !== false) {
      const gp = ((t + (o.seed || 0)) % 2.4) / 2.4;
      if (gp < 0.35) {
        const k = gp / 0.35, x = -1.4 + k * 2.8;
        ctx.save(); ctx.beginPath(); ctx.arc(0, 0, 0.96, 0, TAU); ctx.clip();
        poly(ctx, 'rgba(255,250,228,0.45)', [x - 0.25, -1, x + 0.15, -1, x - 0.25, 1, x - 0.65, 1]);
        ctx.restore();
      }
      const sk = gp < 0.5 ? Math.sin((Math.PI * gp) / 0.5) : 0;
      sparkle(ctx, -0.62, -0.66, 0.35 + 0.55 * sk, red ? 0.6 : 0.25 + 0.7 * sk, '#fff6d8');
    }
  }

  // damage emitters: thin rising smoke, small flickering fires, spitting sparks, leaking arcs
  function smokeIt(C, q, o) {
    const P = C.P(q);
    return {
      z: P.z + (o.bias || 0.2),
      fn: (ctx) => {
        const u = o.u, n = o.n || 5, t = o.t, red = o.red, rate = red ? 0.32 : 0.55;
        const drift = clamp(-(o.vx || 0) * 0.5, -u * 3, u * 3);
        for (let k = 0; k < n; k++) {
          const a = (((t * rate + k / n + (o.seed || 0) * 0.37) % 1) + 1) % 1;
          const fade = (a < 0.12 ? a / 0.12 : 1) * (1 - a);
          const x = P.x + drift * a + Math.sin(a * 5 + k * 1.7 + (o.seed || 0)) * u * 0.12 * a - u * 0.25 * a;
          const y = P.y - u * (o.rise || 1.5) * a;
          const r = u * (0.1 + 0.32 * a) * (o.size || 1);
          blob(ctx, x, y, r, r * 0.86, k * 2.3 + (o.seed || 0), 'rgba(' + (a < 0.3 ? '52,55,62' : '74,78,88') + ',' + ((o.alpha || 0.26) * fade).toFixed(3) + ')');
        }
      },
    };
  }
  function fireIt(C, q, o) {
    const P = C.P(q);
    return {
      z: P.z + (o.bias || 0.4),
      fn: (ctx) => {
        const t = o.t, red = o.red, s = o.seed || 0;
        const env = red ? 0.8 : c01((Math.sin(t * 0.8 + s * 2.1) + 0.3) * 2.2);      // burns now and then
        if (env <= 0.02) return;
        const u = o.u * (o.size || 1) * env, fl = red ? 1 : 0.82 + 0.12 * Math.sin(t * 17 + s) + 0.08 * Math.sin(t * 29 + s * 3);
        glow(ctx, P.x, P.y, u * 0.55, '#ff9a3c', 0.32 * env);
        for (let k = 0; k < 3; k++) {
          const lean = (red ? 0 : 0.18 * Math.sin(t * 3 + k + s)) - Math.PI / 2 + (k - 1) * 0.35;
          const L = u * (0.42 - Math.abs(k - 1) * 0.12) * fl * (1 + (red ? 0 : 0.15 * Math.sin(t * 11 + k * 2 + s)));
          lance(ctx, P.x + (k - 1) * u * 0.08, P.y, lean, L, u * 0.11, [[0, 'rgba(255,120,40,0.9)'], [0.55, 'rgba(255,90,30,0.55)'], [1, 'rgba(200,50,20,0)']]);
          lance(ctx, P.x + (k - 1) * u * 0.06, P.y, lean, L * 0.6, u * 0.06, [[0, 'rgba(255,236,150,0.95)'], [1, 'rgba(255,170,60,0)']]);
        }
      },
    };
  }
  function sparkIt(C, q, o) {
    const P = C.P(q);
    return {
      z: P.z + (o.bias || 0.5),
      fn: (ctx) => {
        const t = o.t, s = o.seed || 0, cyc = 1.1 + (s % 3) * 0.29, a = (((t + s * 0.53) % cyc) + cyc) % cyc;
        if (a > 0.34) return;
        const u = o.u, sc = o.red ? 0.6 : 1;
        for (let k = 0; k < 6; k++) {
          const an = -1.2 - h2(s, k) * 1.6 + (k % 2 ? 0.4 : 0), sp = u * (1.4 + 1.6 * h2(k, s)) * sc;
          const x = P.x + Math.cos(an) * sp * a, y = P.y + Math.sin(an) * sp * a + u * 2.4 * a * a;
          ctx.fillStyle = k % 2 ? '#ffe98a' : '#ffb84d';
          ctx.fillRect(x - 0.7, y - 0.7, Math.max(1.3, u * 0.04), Math.max(2.2, u * 0.07));
        }
      },
    };
  }

  function buildBoss(R, Ls, opt) {
    opt = opt || {};
    const C = Ls.C, Lb = lib(), st = R.stage, t = R.t, red = R.red, Mb3 = R.Mb3, u = R.ub;
    const B3 = (x, y, z) => ap3(Mb3, [x, y, z || 0]);
    const li = R.light, lightQ = clamp(Math.round((1 - li) * 4.4), 0, 4);
    const lit = li < 1 ? { lightQ } : null;
    const towardZ = C.dir(dr3(Mb3, [0, 0, 1]))[2];       // > 0: the +z flank faces us
    // hull, shoulder armour, spine fins, turbine housing
    qaTag('body_hull');
    addP(Ls, Lb.hull[st].near, Mb3, 1.5, lit);
    addP(Ls, Lb.hull[st].far, Mb3, -1.5, lit);
    addP(Ls, Lb.fins[st], Mb3, 12, lit);
    // s.paulLift [near, far] (radians): a shoulder plate swings up and out on its top hinge (the
    // mega fusion lifts them to take the wing-arm armour, then slams them shut on it)
    const PL = R.s.paulLift, lift = (sgn) => (PL ? (sgn > 0 ? PL[0] : PL[1]) || 0 : 0);
    const paulM0 = (sgn) => mmm(Mb3, mT3(10, -23, sgn * 16.8), mRx(sgn * 0.3), mT3(-10, 23, 0));
    const paulM = (sgn) => (lift(sgn) ? mmm(paulM0(sgn), mT3(6, -31, 0), mAxis([1, 0.1, 0], sgn * lift(sgn)), mT3(-6, 31, 0)) : paulM0(sgn));
    if (st >= 3 && !lift(1)) {                                       // the +z plate hangs off its top hinge and swings
      const th = red ? 0.62 : 0.58 + 0.2 * Math.sin(t * 2.3) + 0.06 * Math.sin(t * 5.1);
      const hinge = [6, -31, 0];
      addP(Ls, Lb.paul[st], mmm(paulM(1), mT3(hinge[0], hinge[1], 0), mAxis([1, 0.1, 0], th), mT3(-hinge[0], -hinge[1], 0)), 3, lit);
      Ls.items.push(sparkIt(C, B3(12, -28, 15.5), { t, u: u * 0.8, seed: 7, red }));
    } else addP(Ls, Lb.paul[st], paulM(1), 3, lit);
    addP(Ls, Lb.paulF[st], paulM(-1), -3, lit);
    const Md = mm(Mb3, mT3(15, 1, 0));                    // the housing sits round the chest turbine
    addP(Ls, Lb.duct[st], Md, 2.5, lit);
    addP(Ls, Lb.ductF[st], Md, -2.5, lit);
    // the chest turbine faces (the weak spot): a true disc on each flank
    const low = R.hp < 0.35, sput = st >= 2 && !red ? 0.65 + 0.35 * Math.sin(t * 3.3) * Math.sin(t * 1.3) : 1;
    const fan = { t, red, light: li, spin: t * (red ? 2.2 : (low ? 15 : 10)) * sput, over: R.mode === 'special' ? 1 : R.phase === 3 ? 0.55 : 0, bias: -0.6 };
    for (const sgn of [1, -1]) {
      const it = fanIt(C, B3(15, 1, sgn * 14.2), scl3(dr3(Mb3, [1, 0, 0]), sgn), dr3(Mb3, [0, 1, 0]), 12.2, Object.assign({ seed: sgn > 0 ? 0 : 1.2 }, fan));
      if (it) Ls.items.push(it);
    }
    // bomb bay (Carpet Bomb): doors swing down on hinges either side of the keel
    if (R.bay > 0.01) {
      addP(Ls, Lb.bayHole, mmm(Mb3, mT3(-14, 18.2, 0), mRx(Math.PI / 2)), 0.5);
      for (const sgn of [1, -1]) { qaTag(sgn > 0 ? 'body_bayDoorL' : 'body_bayDoorR'); addP(Ls, Lb.bayDoor, mmm(Mb3, mT3(-14, 17.6, sgn * 5.2), mRx(-sgn * (Math.PI / 2) + sgn * R.bay * 1.25)), sgn * 4); }
      qaTag('body_hull');
      Ls.items.push({ z: C.P(B3(-5, 19, 0)).z + 1, fn: (ctx) => { const P = C.P(B3(-5, 21, 0)); glow(ctx, P.x, P.y, u * 0.6, '#ffd23f', 0.35 * R.bay); } });
    }
    // collar battery + its five barrels
    qaTag('body_hull');
    addP(Ls, Lb.collar, Mb3, 10, lit);
    for (let i = 0; i < 5; i++) {
      const b = R.barrels[i], p0 = ap3(mT3(0, 0, 0), b.p0), p1 = b.p1;
      qaTag('body_barrel' + i);
      addP(Ls, Lb.barrel, mBone(p0, p1, [0, 0, 1]), 10.5);
      addP(Ls, Lb.muzzle, mBone(sub3(p1, scl3(b.d, 2.2)), add3(p1, scl3(b.d, 0.4)), [0, 0, 1]), 10.6);
      if (R.charge > 0.02) {
        const P = C.P(add3(p1, scl3(b.d, 0.6))), ch = R.charge;
        Ls.items.push({ z: P.z + 11, fn: (ctx) => { glow(ctx, P.x, P.y, u * 0.16, '#ffe98a', ch * (0.55 + 0.45 * Math.sin(t * 18 + i))); } });
      }
    }
    {
      // the battery's charge lights (five on each cheek)
      for (const sgn of [1, -1]) {
        if (sgn * towardZ <= 0.05) continue;
        const pts = [];
        for (let k = 0; k < 5; k++) pts.push(C.P(B3(30.2 + k * 1.9, -5.8 + k * 0.9, sgn * 8.7)));
        Ls.items.push({
          z: pts[2].z + 10.2,
          fn: (ctx) => {
            for (let k = 0; k < 5; k++) {
              const on = R.charge > k / 5 + 0.05 || R.act === 'attack';
              const s = Math.max(1.2, 0.75 * C.K * pts[k].s);
              ctx.fillStyle = on ? '#ffd23f' : '#3f4754'; ctx.fillRect(pts[k].x - s, pts[k].y - s, s * 2, s * 2);
            }
          },
        });
      }
    }
    // neck: segments with dorsal spikes, ball joints, the glowing throat conduit
    for (let i = 0; i < 4; i++) {
      const A = R.neck[i], Bp = R.neck[i + 1], M = mBone(A, Bp, [0, 0, 1]);
      qaTag('body_neck' + i);
      addP(Ls, Lb.neck[i], M, 0, lit);
      addP(Ls, Lb.spike, mmm(M, mRx(Math.PI), mT3(0, NECKW[i] * 0.72, 0)), 0.2);
      Ls.items.push(ballIt(C, Bp, NECKW[i + 1] * 0.7, 'deep', -0.3));
    }
    // head
    buildHead(R, Ls, R.Mh, { horns: 1, broken: st >= 2, lit, eyeLight: lightQ });
    // wings
    buildWing(R, Ls, R.wingF, -1, opt.megaWing && opt.megaWing[-1]);
    buildWing(R, Ls, R.wingN, 1, opt.megaWing && opt.megaWing[1]);
    // legs
    buildLeg(R, Ls, R.legF, -1);
    buildLeg(R, Ls, R.legN, 1);
    // tail
    for (let i = 0; i < 6; i++) {
      const M = mBone(R.tail[i], R.tail[i + 1], [0, 0, 1]);
      qaTag('body_tail' + i);
      addP(Ls, Lb.tail[i], M, -0.5, lit);
      addP(Ls, Lb.spike, mmm(M, mT3(0, TAILW[i] * 0.7, 0), mS3(1, 0.85, 1)), -0.3);
      if (i < 5) Ls.items.push(ballIt(C, R.tail[i + 1], TAILW[i + 1] * 0.66, 'deep', -0.7));
    }
    {
      const a = R.tail[5], b = R.tail[6], ux = nrm3(sub3(b, a));
      let ey = nrm3(crs3([0, 0, 1], ux)); const ez = crs3(ux, ey);
      let M = mCols(b, ux, ey, ez);
      if (st >= 2) M = mm(M, mRx(0.55));                // bent stabiliser
      qaTag('body_tailFin');
      addP(Ls, Lb.tailFin, M, -0.4, lit);
    }
    qaTag(null);
    // storm arcs (horn to horn, vane tip to vane tip), the horn charge
    arcsFx(R, Ls);
    // damage emitters
    if (!opt.noDamage) damageFx(R, Ls);
  }

  function buildHead(R, Ls, Mh, o) {
    const C = Ls.C, Lb = lib(), t = R.t, u = R.u, lit = o.lit;
    qaTag('body_head');
    addP(Ls, Lb.head, Mh, 0, lit);
    const Mj = mmm(Mh, mT3(2, 5, 0), mRz(R.jaw));
    qaTag('body_jaw');
    addP(Ls, Lb.jaw, Mj, -0.2, lit);
    qaTag('body_head');
    const eyeL = o.eyeLight ? { lightQ: o.eyeLight } : null;
    addP(Ls, Lb.eye, mm(Mh, mT3(0, 0, 5.95)), 0.6, eyeL);
    addP(Ls, Lb.eyeF, mm(Mh, mT3(0, 0, -5.95)), -0.6, eyeL);
    for (const sgn of [1, -1]) {
      addP(Ls, Lb.brow, mm(Mh, mT3(0, 0, sgn * 5.5)), sgn * 0.8, lit);
      addP(Ls, Lb.frill, mm(Mh, mT3(0, 0, sgn * 4.6)), sgn * 0.5, lit);
      const hn = o.horns;
      const b1 = [-3, -9.5, sgn * 3.4], t1 = [-3 - 19 * hn, -9.5 - 14.5 * hn, sgn * 7.5];
      const b2 = [4.5, -11.8, sgn * 2.6], t2 = [4.5 - 16.5 * hn, -11.8 - 17.2 * hn, sgn * 6.2];
      for (const [bb, tt, k] of [[b1, t1, 0], [b2, t2, 1]]) {
        if (o.broken && sgn > 0 && k === 1) { addP(Ls, Lb.hornStub, mm(Mh, mBone(bb, lerp3(bb, tt, 0.45), [0, 0, 1])), sgn * 0.4); continue; }
        addP(Ls, Lb.horn, mm(Mh, mBone(bb, tt, [0, 0, 1])), sgn * 0.4, lit);
        addP(Ls, Lb.hornTip, mm(Mh, mBone(lerp3(bb, tt, 0.78), tt, [0, 0, 1])), sgn * 0.45);
      }
    }
    // the mouth: dark throat between the snout and the open jaw, glowing as it charges
    const sn0 = C.P(ap3(Mh, [3, 4, 0])), sn1 = C.P(ap3(Mh, [36, 2.6, 0])), j1 = C.P(ap3(Mj, [30, -1, 0])), j0 = C.P(ap3(Mj, [6, 1, 0]));
    const hot = R.mode === 'special' ? 1 : 0.7, jaw = R.jaw;
    if (jaw > 0.05) {
      Ls.items.push({
        z: C.P(ap3(Mh, [15, 2, 0])).z - 0.4,
        fn: (ctx) => {
          poly(ctx, '#1c1418', [sn0.x, sn0.y, sn1.x, sn1.y, j1.x, j1.y, j0.x, j0.y]);
          const ga = c01((jaw - 0.05) * 1.6) * hot, gx = lerp(sn1.x, j1.x, 0.5) * 0.4 + lerp(sn0.x, j0.x, 0.5) * 0.6, gy = lerp(sn1.y, j1.y, 0.5) * 0.4 + lerp(sn0.y, j0.y, 0.5) * 0.6;
          glow(ctx, gx, gy, 12 * C.K * sn0.s, '#ffd23f', 0.7 * ga);
        },
      });
      // the bone pass: the open throat is its own bone (a plate on three of its corners), its four corners in
      // frame space
      if (QB) Object.assign(Ls.items[Ls.items.length - 1], { bone: 'body_throat', quad: [ap3(Mh, [3, 4, 0]), ap3(Mh, [36, 2.6, 0]), ap3(Mj, [30, -1, 0]), ap3(Mj, [6, 1, 0])] });
    }
  }

  // a wing: two bones, five jet vanes (layered like feathers), an elbow nacelle on a gimbal
  function buildWing(R, Ls, W, sgn, mw) {
    const C = Ls.C, Lb = lib(), t = R.t, st = R.stage, red = R.red;
    const pfx = sgn > 0 ? 'wingL' : 'wingR';                // the bone pass's part (qaTag)
    const WP = wingPlane(W, sgn), Mw = WP.Mw, S3 = WP.S3, inP = WP.inP;
    const nOut = dr3(Mw, [0, 0, sgn]);
    const E3 = WP.E3, Wr3 = WP.Wr3;
    const outside = dot3(C.dir(nOut), [0, 0, 1]) > 0;       // we see the wing from its outer side
    const vanes = [];
    for (let i = 4; i >= 0; i--) {
      if (st >= 2 && sgn < 0 && i === 3) continue;          // a vane torn clean off
      const v = W.vanes[i], broke = (st >= 1 && sgn > 0 && i === 2) || (st >= 3 && sgn > 0 && i === 4);
      const L = v.len * (broke ? 0.64 : 1);
      const Mv = mmm(Mw, mT3(v.root[0] - W.S[0], v.root[1] - W.S[1], -sgn * (0.9 + i * 0.85)), mRz(v.ang), mS3(L, 1, 1));
      qaTag(pfx + '_vane' + i);
      vanes.push(proj(C, Lb.vane[i % 2], Mv, 0), proj(C, broke ? Lb.vaneBroke : Lb.vaneTip, Mv, 0));
    }
    const bones = [(qaTag(pfx + '_upper'), proj(C, Lb.upper, mBone(S3, E3, nOut), 0)), (qaTag(pfx + '_fore'), proj(C, Lb.fore, mBone(E3, Wr3, nOut), 0))];
    const cl = inP(pt(W.Wr, W.a2 - 1.2, 7), sgn * 0.5);
    bones.push(proj(C, Lb.claw, mBone(Wr3, cl, nOut), 0));
    bones.push((qaTag(pfx + '_upper'), ballIt(C, S3, 5.4, 'deep')), (qaTag(pfx + '_fore'), ballIt(C, E3, 4.0, 'deep')), ballIt(C, Wr3, 2.9, 'deep'));
    // mega add-ons riding in this wing: the outer section (+ its fan) inside the vane stack,
    // the armour sleeves over the bones
    const ext = [], sleeves = [];
    for (const e of mw || []) { if (e.id === 'wingx' || e.id === 'fan') ext.push(e.item); else sleeves.push(e.item); }
    const Ec = add3(E3, scl3(nOut, 4.2)), dN = [Math.cos(W.nacA), Math.sin(W.nacA), 0];
    const Mn = mm(mT3(Ec[0], Ec[1], Ec[2]), mRz(W.nacA));
    qaTag(pfx + '_nacelle');
    const nac = [proj(C, Lb.nacelle, Mn, 0)];
    qaTag(null);
    let pl = (R.mode === 'fly' ? 38 : R.mode === 'special' ? 14 : R.mode === 'rest' ? 5 : 28) * W.thrust;
    if (st >= 3 && sgn > 0 && !red) pl *= 0.55 + 0.45 * Math.max(0, Math.sin(t * 2.2));   // sputtering
    const plume = plumeIt(C, add3(Ec, scl3(dN, 15.5)), dN, pl, 5.4, W.thrust, sgn < 0, t + (sgn < 0 ? 0.3 : 0), red, 0);
    const inner = ext.concat(vanes), outer = bones.concat(sleeves);
    const order = outside ? inner.concat(outer, [plume], nac) : nac.concat([plume], outer.slice().reverse(), inner.slice().reverse());
    const g = addG(Ls, order, sgn * 4);
    R['wing3' + (sgn > 0 ? 'N' : 'F')] = { S3, E3, Wr3, Ec, Mw, nOut, Mn, inP, vaneTip: (i) => { const v = W.vanes[i]; return inP(pt(v.root, v.ang, v.len * 0.96), -sgn * (0.9 + i * 0.85)); } };
    return g;
  }

  function buildLeg(R, Ls, Lg, sgn) {
    const C = Ls.C, Lb = lib();
    const z0 = sgn * 9, zk = sgn * 10.5;
    const H = [Lg.H[0], Lg.H[1], z0], Kn = [Lg.Kn[0], Lg.Kn[1], zk], Hk = [Lg.Hk[0], Lg.Hk[1], zk], Bl = [Lg.Bl[0], Lg.Bl[1], zk];
    const parts = [], lg = sgn > 0 ? 'body_legL' : 'body_legR';   // the bone pass's ids (qaTag)
    qaTag(lg + 'thigh');
    parts.push(proj(C, Lb.thigh, mBone(H, Kn, [0, 0, 1]), 0));
    qaTag(lg + 'shin');
    parts.push(proj(C, Lb.shin, mBone(Kn, Hk, [0, 0, 1]), 0));
    const ra = Math.atan2(Hk[1] - Kn[1], Hk[0] - Kn[0]) - 1.57;
    parts.push(proj(C, Lb.ram, mBone([Kn[0] + Math.cos(ra) * 3.2, Kn[1] + Math.sin(ra) * 3.2, zk + sgn * 1.5], [Hk[0], Hk[1], zk + sgn * 1.2], [0, 0, 1]), 0));
    qaTag(lg + 'foot');
    parts.push(proj(C, Lb.foot, mBone(Hk, Bl, [0, 0, 1]), 0));
    qaTag(lg + 'toes');
    for (const [da, ln, dz] of [[0.32, 9, -2.6], [-0.02, 11, 0], [-0.36, 9.5, 2.6]]) {
      const a = Lg.toe + da, tip = [Bl[0] + Math.cos(a) * ln, Bl[1] + Math.sin(a) * ln, Bl[2] + dz * 1.2];
      parts.push(proj(C, Lb.talon, mBone(Bl, tip, [0, 0, 1]), 0));
      const cl = [tip[0] + Math.cos(a + 0.9) * 3.2, tip[1] + Math.sin(a + 0.9) * 3.2, tip[2]];
      parts.push(proj(C, Lb.claw, mBone(tip, cl, [0, 0, 1]), 0));
    }
    const sp = [Bl[0] + Math.cos(Lg.toe + Math.PI + 0.5) * 6, Bl[1] + Math.sin(Lg.toe + Math.PI + 0.5) * 6, Bl[2]];
    parts.push(proj(C, Lb.claw, mBone(Bl, sp, [0, 0, 1]), 0));
    parts.push((qaTag(lg + 'shin'), ballIt(C, Kn, 4.2, 'deep')), (qaTag(lg + 'foot'), ballIt(C, Hk, 2.9, 'deep')), (qaTag(lg + 'toes'), ballIt(C, Bl, 2.2, 'deep')));
    qaTag(null);
    addG(Ls, parts, sgn * 2.5);
  }

  function arcsFx(R, Ls) {
    const C = Ls.C, t = R.t, red = R.red, Mh = R.Mh;
    const rate = red ? 2 : 3, bucket = Math.floor(t * rate), env = red ? 0.8 : Math.sin(Math.PI * (t * rate - bucket));
    const chance = R.mode === 'special' ? 0.95 : R.phase === 3 ? 0.55 : R.phase === 2 ? 0.3 : 0.16;
    const hn = [ap3(Mh, [-22, -24, 7.5]), ap3(Mh, [-12, -29, 6.2])];
    const wN = R.wing3N, wF = R.wing3F;
    const pairs = [[hn[0], hn[1]]];
    if (wN) pairs.push([wN.vaneTip(0), wN.vaneTip(1)], [wN.vaneTip(2), wN.vaneTip(3)], [wN.Wr3, wN.vaneTip(0)]);
    if (wF) pairs.push([wF.vaneTip(0), wF.vaneTip(1)]);
    pairs.push([ap3(R.Mb3, [-25, -23.5, 0]), ap3(R.Mb3, [-14, -30.5, 0])]);
    const li = R.light;
    for (let k = 0; k < pairs.length; k++) {
      if (h2(bucket, k + 1) > chance) continue;
      const A = C.P(pairs[k][0]), Bq = C.P(pairs[k][1]);
      Ls.items.push({ z: Math.max(A.z, Bq.z) + 2, fn: (ctx) => zap(ctx, A.x, A.y, Bq.x, Bq.y, bucket * 7 + k, Math.max(0.6, 0.9 * C.K * A.s), (red ? 0.6 : 0.9) * env * li, 0.45) });
    }
    const ch = R.mode === 'special' ? 1 : R.charge > 0.3 ? R.charge : 0;
    if (ch > 0) {
      const A = C.P(hn[0]), Bq = C.P(hn[1]), cx = (A.x + Bq.x) / 2, cy = (A.y + Bq.y) / 2, kk = C.K * A.s;
      Ls.items.push({
        z: Math.max(A.z, Bq.z) + 2.5,
        fn: (ctx) => {
          glow(ctx, cx, cy, 14 * kk * ch, '#ffd23f', 0.55 * ch);
          for (let k = 0; k < 3; k++) {
            const a = (bucket * 1.7 + k * 2.1) % TAU, r = (9 + 5 * h2(bucket, k)) * kk;
            const e = k % 2 ? Bq : A;
            zap(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, e.x, e.y, bucket * 3 + k, Math.max(0.5, 0.7 * kk), 0.8 * ch, 0.5);
          }
        },
      });
    }
  }

  // DAMAGE LOOKS (the moving parts): smoke, fire, sparks, glow and arcs riding on THIS boss's
  // own torn holes, engines and joints -- they follow those parts in 3D
  function damageFx(R, Ls) {
    const C = Ls.C, st = R.stage, t = R.t, red = R.red, vx = R.s.vx || 0;
    const u = R.K * (106.3 / 2.6) * 0.9;            // in proportion to the boss (as approved)
    const B3 = (p) => ap3(R.Mb3, p);
    if (st < 1) return;
    const H = lib().holes[st], sm0 = { t, u, red, vx };
    const at = (i, out) => B3(add3(H[i].p, scl3(H[i].n, out || 0)));
    const wN = R.wing3N, wF = R.wing3F;
    // 66-33: the torn flank panels spit sparks; thin smoke from one on each side
    Ls.items.push(sparkIt(C, at(0, 1), Object.assign({ seed: 1 }, sm0)), sparkIt(C, at(2, 1), Object.assign({ seed: 2 }, sm0)));
    Ls.items.push(smokeIt(C, at(1, 1), Object.assign({ seed: 1, n: 5, alpha: 0.28 }, sm0)), smokeIt(C, at(3, 1), Object.assign({ seed: 2, n: 5, alpha: 0.28 }, sm0)));
    if (st < 2) return;
    // 33-10: exposed internals glow; the back and a wing engine burn; smoke from four places;
    // the cracked turbine housing leaks arcs
    for (let i = 0; i < H.length; i++) {
      const P = C.P(at(i, 0.6)), n = C.dir(dr3(R.Mb3, H[i].n));
      if (n[2] < 0.05) continue;
      const g = 0.32 + 0.14 * (red ? 0 : Math.sin(t * 3 + i * 1.7));
      Ls.items.push({ z: P.z + 0.3, fn: (ctx) => glow(ctx, P.x, P.y, u * 0.42 * P.s, '#ff8a3a', g * R.light) });
    }
    Ls.items.push(fireIt(C, at(5, 1), Object.assign({ seed: 5, size: 1.1 }, sm0)), smokeIt(C, at(5, 1.5), Object.assign({ seed: 5, n: 5, alpha: 0.26, rise: 1.8 }, sm0)));
    Ls.items.push(smokeIt(C, at(4, 1), Object.assign({ seed: 4, n: 4, alpha: 0.22 }, sm0)), smokeIt(C, at(7, 1), Object.assign({ seed: 7, n: 4, alpha: 0.22 }, sm0)));
    if (wN) {
      const q = ap3(wN.Mn, [-8, -6.5, 0]);
      Ls.items.push(fireIt(C, q, Object.assign({ seed: 3, size: 1.1 }, sm0)), smokeIt(C, q, Object.assign({ seed: 3, n: 5, alpha: 0.26 }, sm0)));
    }
    {
      const rate = red ? 1.5 : 3, b = Math.floor(t * rate), env = red ? 0.7 : Math.sin(Math.PI * (t * rate - b));
      for (const sgn of [1, -1]) {
        const a1 = h2(b, sgn + 3) * TAU, a2 = a1 + 0.9 + h2(sgn, b);
        const A = C.P(B3([15 + Math.cos(a1) * 15, 1 + Math.sin(a1) * 15, sgn * 16.8])), Bq = C.P(B3([15 + Math.cos(a2) * 15, 1 + Math.sin(a2) * 15, sgn * 16.8]));
        Ls.items.push({ z: Math.max(A.z, Bq.z) + 0.5, fn: (ctx) => zap(ctx, A.x, A.y, Bq.x, Bq.y, b * 5 + sgn, Math.max(0.6, 0.8 * C.K * A.s), 0.85 * env, 0.6) });
      }
    }
    if (st < 3) return;
    // under 10%: the tail root, the chest and the other engine burn too, the neck spits sparks
    Ls.items.push(fireIt(C, at(10, 1), Object.assign({ seed: 8, size: 0.95 }, sm0)), smokeIt(C, at(10, 1.5), Object.assign({ seed: 8, n: 5, alpha: 0.26 }, sm0)));
    Ls.items.push(fireIt(C, at(6, 1), Object.assign({ seed: 12, size: 0.9 }, sm0)), fireIt(C, at(8, 1), Object.assign({ seed: 13, size: 0.9 }, sm0)));
    if (wF) Ls.items.push(smokeIt(C, ap3(wF.Mn, [-8, -6.5, 0]), Object.assign({ seed: 9, n: 5, alpha: 0.24 }, sm0)));
    Ls.items.push(sparkIt(C, R.neck[1], Object.assign({ seed: 11 }, sm0)), sparkIt(C, at(13, 1), Object.assign({ seed: 14 }, sm0)));
  }

  // grime: the armour darkens stage by stage (as the game's own tank hull scorches darker)
  const REMAP = [null, { lite: 'steel' }, { lite: 'steel', steel: 'camoA', camoB: 'steel', pale: 'lite' },
    { lite: 'camoA', steel: 'camoA', camoB: 'camoA', pale: 'steel', camoA: 'dk' }].map((m) => {
    if (!m) return null;
    const a = MAT.map((_, i) => i);
    for (const k in m) a[MI[k]] = MI[m[k]];
    return a;
  });
  function bossCam(R, s, o) {
    o = o || {};
    const C = cam3({
      ox: s.x || 0, oy: s.groundY || 0, K: R.K, D: s.camD, yaw: R.yaw, roll: s.roll || 0, pivot: [0, R.hipY, 0],
      elev: s.elev, camYaw: s.camYaw || 0, dim: s.dim, light: 1, seam: R.K < 0.7 ? 0.6 : 0.8,
    });
    C.remap = REMAP[R.stage];
    return C;
  }
  function bossInfo(R, C) {
    const P = (q) => { const p = C.P(q); return { x: p.x, y: p.y }; };
    const B3 = (x, y, z) => ap3(R.Mb3, [x, y, z || 0]);
    const zf = C.dir(dr3(R.Mb3, [0, 0, 1]))[2], sgn = zf >= 0 ? 1 : -1, fac = Math.max(0.3, Math.abs(zf));
    const w = C.P(B3(15, 1, sgn * 14.2));
    const muzzles = R.barrels.map((b) => {
      const a = C.P(b.p1), o = C.P(b.p0), L = Math.hypot(a.x - o.x, a.y - o.y) || 1;
      return { x: a.x, y: a.y, dx: (a.x - o.x) / L, dy: (a.y - o.y) / L };
    });
    const Mh = R.Mh;
    return {
      K: R.K, weak: { x: w.x, y: w.y, r: 12.5 * R.K * w.s * Math.sqrt(fac) }, chest: { x: w.x, y: w.y },
      mouth: P(ap3(Mh, [34, 3, 0])), horns: [P(ap3(Mh, [-22, -24, 7.5])), P(ap3(Mh, [-12, -29, 6.2]))], muzzles,
      bay: P(B3(-5, 19)), back: P(B3(-10, -20)), wing: P(R.wing3N ? R.wing3N.E3 : B3(5, -40)), tail: P(R.tail[3]),
      head: P(ap3(Mh, [14, -6, 0])), top: P(ap3(Mh, [4, -12, 0])), ground: { x: R.s.x || 0, y: R.s.groundY || 0 },
    };
  }
  // ======================================================================================
  // THE BONE PASS (Plan C task C10, edit e; rulings C9-F4, C10-N4, C10-N13 1.8, A4, A5, A10, C10-N16). draw and
  // drawMega answer a bone pass instead of drawing the body when s.qaPart or s.qaBone is set (the game's s.game
  // pose, gameS, or a bare s); without them they draw as before.
  //   s.qaPart 'body' | 'wingL' | 'wingR': only that part's bones (the part a bone id starts with:
  //     public/wb/boss-script.js BONES.stormwing) under the inverse of the part's C9-F4 frame (boss-script.js
  //     derive: translate by -joint, rotate by -rot, scale by 1 / scale), or where it stands with s.qaWorld (the
  //     c10 coverage case); answers { qa: the frame {x, y, rot, scale}, near }.
  //   s.qaBone: a bone id, drawn alone on ctx, or {boneId: ctx2d}, each bone named drawn on its own context from
  //     one evaluation of the rig (the others drawn nowhere), in the world; answers { qa: {boneId: {m, w: null,
  //     box}} (one id: its frame, or null when nothing of it is drawn), cam: {ox, oy, D, mn: 0.12, kz: 1 / K},
  //     near (the flank toward the viewer: 1 for +z, the boss's left) }.
  // The rig is built by the approved builders (buildBoss, and addMega for the mega form) with each part, ball,
  // fan face and the open throat tagged with the bone it rides (QB.cur, qaTag; the tags are read only here). A
  // bone's pixels are its pieces' silhouettes, flat and opaque (a hit volume is what a shell can strike): a part
  // its faces as paintPart keeps them (the faces toward the viewer, and the two-sided ones), a ball joint its
  // disc, a turbine face its dark disc (paintFan's radius 1.04), the throat its quad; a jet vane or the tail fin,
  // a plate, its front faces in its own plane (the template's z 0: the 1.8 and 1.9 frame units of a vane's
  // thickness and the fin's 1.4-2.5 are left out). The bones (BONES.stormwing): body_hull (the hull, the shoulder plates, the spine fins, the turbine
  // housing and its two faces, the collar battery's block, the bomb bay's well; the mega form's jet engines,
  // their hatches and intake fans, the core shields and their leaves), body_neck0-3 (each with its spike and
  // the ball at its far end), body_head (the eyes, brows, frills, horns, their tips and the broken horn's stub
  // ride it), body_jaw, body_throat (the open throat, a plate on three of its corners: the snout's two and the
  // jaw's tip, where they stand at the special's jaw, 0.62; null while the mouth is shut, the jaw 0.05 or
  // less; ruling C10-N22 (1)), body_tail0-5 (each with its spike and the ball at its far end; the mega form's
  // stabiliser rides body_tail5), body_tailFin (the tail fin, a plate in its own frame at the tail's tip, bent
  // from stage 2; ruling C10-N22 (1)), body_legL / body_legR (the rig's legN /
  // legF: +z is the boss's left) thigh, shin (the ram and the knee ball ride it), foot (the hock ball) and toes
  // (the talons, their claws, the spur and the ball at the toes), body_barrel0-4 (each with its muzzle),
  // body_bayDoorL / body_bayDoorR (while the bay is open), body_podL / body_podR (the mega form's cannon pods
  // and their hatches); per wing (wingL the rig's wingN, +z; wingR wingF) upper (its ball at the shoulder and
  // the mega form's sleeve ride it), fore (the claw, the balls at the elbow and the wrist and the mega form's
  // sleeve), the mega form's outer section wingx (with its fan), vane0-4 (the plates; the far wing's vane 3 torn
  // off from stage 2) and the nacelle. Never a bone's: the shadow, glows, plumes, storm arcs, smoke, fires,
  // sparks, the damage glows, the battery's charge lights, the bay's glow and the mouth's. Every ball is drawn
  // at every size (the ball's cut, R < 0.4 px, never applies in the fight: wb_render pins it). m is the
  // row-major 3 x 4 matrix from the bone's local frame (world units at w = 1) to the camera's (X, Y, Z), K (C.R
  // Fb): Fb the bone's frame (qaFrames), C.R the camera's turn, K the px a frame unit; w = D / max(0.12 D, D -
  // Z / K) (cam3's p). box [x0, y0, z0, x1, y1, z1] is the bone-local bounds of its parts' template vertices (a
  // plate's front faces'), its balls' centres +- their radius and its discs' rims and the throat's corners,
  // with 2 world units of slack (none across a plate: its z is [0, 0]), and of nothing else (ruling C10-N16
  // (3)).
  // ======================================================================================
  const QA_PARTS = ['body', 'wingL', 'wingR'];
  const qaPlate = (id) => /_vane\d$/.test(id) || id === 'body_tailFin' || id === 'body_throat';
  // The bone frames, public/wb/boss-script.js swFrames's (the same rig, so the same numbers)
  const sc3 = (M, kx, ky, kz) => mm(M, mS3(kx, ky, kz));
  // The open throat's frame (ruling C10-N22 (1)): a plate on three of its corners, the snout's two (head template
  // [3, 4] and [36, 2.6]) and the jaw's tip ([30, -1] on the jaw, which turns by the jaw about [2, 5]), each held
  // where it stands at the special's jaw (THROAT_JAW): A, an affine map of the head's plane with A(r_i) = c_i,
  // then the head's frame Mh, x and y by kh and z by 0. The fourth corner (the jaw's root, [6, 1] on the jaw)
  // moves in it. Its two columns are not orthogonal (qaPose's box solves for its local coordinates)
  const THROAT_JAW = 0.62;
  function throatFrame(Mh, jaw, kh) {
    const tip = (J) => [2 + 30 * Math.cos(J) + Math.sin(J), 5 + 30 * Math.sin(J) - Math.cos(J)];
    const r0 = [3, 4], r1 = [36, 2.6], r2 = tip(THROAT_JAW), c2 = tip(jaw);
    // A's linear part [r1 - r0, c2 - r0] inv([r1 - r0, r2 - r0]); A(r0) = r0
    const ax = r1[0] - r0[0], ay = r1[1] - r0[1], bx = r2[0] - r0[0], by = r2[1] - r0[1], cx = c2[0] - r0[0], cy = c2[1] - r0[1];
    const det = ax * by - bx * ay, i00 = by / det, i01 = -bx / det, i10 = -ay / det, i11 = ax / det;
    const L00 = ax * i00 + cx * i10, L01 = ax * i01 + cx * i11, L10 = ay * i00 + cy * i10, L11 = ay * i01 + cy * i11;
    const A = [L00, L01, 0, r0[0] - L00 * r0[0] - L01 * r0[1], L10, L11, 0, r0[1] - L10 * r0[0] - L11 * r0[1], 0, 0, 1, 0];
    return sc3(mm(Mh, A), kh, kh, 0);
  }
  function qaFrames(R, mega, stage, K0) {
    const k = 1 / K0, F = {}, Mb3 = R.Mb3, kh = k / 0.92;
    const rigid = (M) => sc3(M, k, k, k), str = (M, L0) => sc3(M, k / L0, k, k);
    F.body_hull = rigid(Mb3);
    for (let i = 0; i < 4; i++) F['body_neck' + i] = str(mBone(R.neck[i], R.neck[i + 1], [0, 0, 1]), 9.5);
    F.body_head = sc3(R.Mh, kh, kh, kh);
    F.body_jaw = sc3(mmm(R.Mh, mT3(2, 5, 0), mRz(R.jaw)), kh, kh, kh);
    F.body_throat = R.jaw > 0.05 ? throatFrame(R.Mh, R.jaw, kh) : null;
    for (let i = 0; i < 6; i++) F['body_tail' + i] = str(mBone(R.tail[i], R.tail[i + 1], [0, 0, 1]), TAILL[i]);
    {
      // the tail fin (buildBoss): its plates' frame at the tail's tip, bent from stage 2
      const a = R.tail[5], b = R.tail[6], ux = nrm3(sub3(b, a)), ey = nrm3(crs3([0, 0, 1], ux));
      let M = mCols(b, ux, ey, crs3(ux, ey));
      if (stage >= 2) M = mm(M, mRx(0.55));
      F.body_tailFin = sc3(M, k, k, 0);
    }
    for (const [Lg, sgn, id] of [[R.legN, 1, 'body_legL'], [R.legF, -1, 'body_legR']]) {
      const z0 = sgn * 9, zk = sgn * 10.5;
      const H = [Lg.H[0], Lg.H[1], z0], Kn = [Lg.Kn[0], Lg.Kn[1], zk], Hk = [Lg.Hk[0], Lg.Hk[1], zk], Bl = [Lg.Bl[0], Lg.Bl[1], zk];
      F[id + 'thigh'] = str(mBone(H, Kn, [0, 0, 1]), 20);
      F[id + 'shin'] = str(mBone(Kn, Hk, [0, 0, 1]), 19);
      F[id + 'foot'] = str(mBone(Hk, Bl, [0, 0, 1]), 12);
      F[id + 'toes'] = rigid(mm(mT3(Bl[0], Bl[1], Bl[2]), mRz(Lg.toe)));
    }
    for (let i = 0; i < 5; i++) { const b = R.barrels[i]; F['body_barrel' + i] = str(mBone(b.p0, b.p1, [0, 0, 1]), 15.5); }
    for (const [sgn, id] of [[1, 'body_bayDoorL'], [-1, 'body_bayDoorR']]) F[id] = R.bay > 0.01 ? rigid(mmm(Mb3, mT3(-14, 17.6, sgn * 5.2), mRx(-sgn * (Math.PI / 2) + sgn * R.bay * 1.25))) : null;
    const pa = R.s.podAim == null ? 0.32 : R.s.podAim;
    for (const [sgn, id] of [[1, 'body_podL'], [-1, 'body_podR']]) F[id] = mega ? rigid(mmm(Mb3, mT3(24, 11, sgn * 22.5), mRz(pa))) : null;
    for (const [W, sgn, p] of [[R.wingN, 1, 'wingL'], [R.wingF, -1, 'wingR']]) {
      const P = wingPlane(W, sgn), Mw = P.Mw, nOut = dr3(Mw, [0, 0, sgn]);
      F[p + '_upper'] = str(mBone(P.S3, P.E3, nOut), Math.sqrt(576.25));
      F[p + '_fore'] = str(mBone(P.E3, P.Wr3, nOut), 30);
      F[p + '_wingx'] = mega ? rigid(mmm(Mw, mT3(W.Wr[0] - W.S[0], W.Wr[1] - W.S[1], sgn * 0.5), mRz(W.a2))) : null;
      for (let i = 0; i < 5; i++) {
        const v = W.vanes[i], broke = (stage >= 1 && sgn > 0 && i === 2) || (stage >= 3 && sgn > 0 && i === 4);
        F[p + '_vane' + i] = stage >= 2 && sgn < 0 && i === 3 ? null
          : sc3(mmm(Mw, mT3(v.root[0] - W.S[0], v.root[1] - W.S[1], -sgn * (0.9 + i * 0.85)), mRz(v.ang), mS3(v.len * (broke ? 0.64 : 1), 1, 1)), k / v.len, k, 0);
      }
      const Ec = add3(P.E3, scl3(nOut, 4.2));
      F[p + '_nacelle'] = rigid(mm(mT3(Ec[0], Ec[1], Ec[2]), mRz(W.nacA)));
    }
    return F;
  }
  // a plate's front faces (each face whose vertices all stand at one z above 0: a vane's face 0, and one for each
  // of the tail fin's merged plates), their points in the plate's own plane (template z 0), in frame space
  const qaFaces = (it) => {
    const V = it.T.V, out = [];
    for (const f of it.T.f) {
      const z = V[f.ix[0] * 3 + 2];
      if (z > 0 && f.ix.every((i) => V[i * 3 + 2] === z)) out.push(f.ix.map((i) => ap3(it.M, [V[i * 3], V[i * 3 + 1], 0])));
    }
    return out;
  };
  // a fan face's rim (paintFan's dark disc, radius 1.04 of the fan's), 24 points in frame space
  const qaRim = (d) => { const out = []; for (let q = 0; q < 24; q++) { const an = (q / 24) * TAU; out.push(add3(d[0], add3(scl3(d[1], Math.cos(an) * d[3] * 1.04), scl3(d[2], Math.sin(an) * d[3] * 1.04)))); } return out; };
  function qaPose(ctx, s, mega) {
    const ms = mega ? megaS(s) : s, R = rig(ms);
    if (mega) R.podAim = s.podAim;
    const C = bossCam(R, ms), Ls = List(C), K = R.K, depth = ms.scale || 1;
    QB = { cur: null };
    try {
      if (mega) {
        const wing = {};
        addMega(R, Ls, () => 1, null, { wingSlot: (sgn, id, item) => { (wing[sgn] = wing[sgn] || []).push({ id, item }); }, thrust: 1 });
        buildBoss(R, Ls, { megaWing: wing });
      } else buildBoss(R, Ls);
    } finally { QB = null; }
    const F = qaFrames(R, mega, R.stage, K / depth), items = {};
    const take = (it) => {
      if (it.g) { for (const p of it.g) take(p); return; }
      if (it.bone == null) return;
      if (!F[it.bone]) throw new Error('stormwing qa: a piece of ' + it.bone + ', which has no frame');
      (items[it.bone] = items[it.bone] || []).push(it);
    };
    for (const it of Ls.items) take(it);
    for (const id of Object.keys(F)) if (F[id] && !items[id]) throw new Error('stormwing qa: ' + id + ' has a frame and nothing drawn');
    const near = C.dir(dr3(R.Mb3, [0, 0, 1]))[2] >= 0 ? 1 : -1;
    if (s.qaPart !== undefined) {
      if (QA_PARTS.indexOf(s.qaPart) < 0) throw new RangeError('stormwing qaPart: body, wingL or wingR, not ' + String(s.qaPart));
      let j, b;
      if (s.qaPart === 'body') { j = [0, R.hipY, 0]; b = ap3(R.Mb3, [0, -1, 0]); } else { const g = s.qaPart === 'wingL' ? 1 : -1, P = wingPlane(g > 0 ? R.wingN : R.wingF, g); j = P.S3; b = P.Wr3; }
      const p = C.P(j), q = C.P(b), fr = { x: p.x, y: p.y, rot: Math.atan2(q.y - p.y, q.x - p.x), scale: p.s * depth };
      ctx.save();
      if (!s.qaWorld) { ctx.scale(1 / fr.scale, 1 / fr.scale); ctx.rotate(-fr.rot); ctx.translate(-fr.x, -fr.y); }
      for (const id of Object.keys(items)) if (id.split('_')[0] === s.qaPart) qaPaint(ctx, C, items[id], qaPlate(id));
      ctx.restore();
      return { qa: fr, near };
    }
    const qb = s.qaBone, one = typeof qb === 'string', layers = one ? { [qb]: ctx } : qb;
    if (!layers || typeof layers !== 'object') throw new TypeError('stormwing qaBone: a bone id, or {boneId: ctx2d}');
    const out = {};
    for (const id of Object.keys(F)) {
      const Fb = F[id];
      if (!Fb) continue;
      const cols = [[Fb[0], Fb[4], Fb[8]], [Fb[1], Fb[5], Fb[9]], [Fb[2], Fb[6], Fb[10]]], o = [Fb[3], Fb[7], Fb[11]];
      const l2 = cols.map((c) => dot3(c, c)), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      // the throat's two columns are not orthogonal (throatFrame): its local coordinates solve the plane's 2 x 2
      const skew = id === 'body_throat', g01 = dot3(cols[0], cols[1]), gd = l2[0] * l2[1] - g01 * g01;
      // a frame point, padded by r frame units
      const add = (w, r) => {
        const d = sub3(w, o), p0 = dot3(cols[0], d), p1 = dot3(cols[1], d);
        for (let i = 0; i < 3; i++) {
          if (!(l2[i] > 0)) { box[i] = 0; box[i + 3] = 0; continue; }      // across a plate
          const l = skew ? (i ? (l2[0] * p1 - g01 * p0) / gd : (l2[1] * p0 - g01 * p1) / gd) : dot3(cols[i], d) / l2[i], e = (r || 0) / Math.sqrt(l2[i]) + 2;
          if (l - e < box[i]) box[i] = l - e;
          if (l + e > box[i + 3]) box[i + 3] = l + e;
        }
      };
      const plate = qaPlate(id);
      for (const it of items[id]) {
        if (it.ball) add(it.ball[0], it.ball[1]);
        else if (it.disc) for (const w of qaRim(it.disc)) add(w, 0);
        else if (it.quad) for (const w of it.quad) add(w, 0);
        else if (plate) for (const f of qaFaces(it)) for (const w of f) add(w, 0);
        else { const V = it.T.V; for (let i = 0; i < it.T.nv; i++) add(ap3(it.M, [V[i * 3], V[i * 3 + 1], V[i * 3 + 2]]), 0); }
      }
      const m = mm(C.R, Fb);
      for (let i = 0; i < 12; i++) m[i] *= K;
      out[id] = { m, w: null, box };
      if (layers[id]) qaPaint(layers[id], C, items[id], plate);
    }
    return { qa: one ? out[qb] || null : out, cam: { ox: C.ox, oy: C.oy, D: C.D, mn: 0.12, kz: 1 / K }, near };
  }
  // a bone's pieces, flat and opaque: one filled path each
  function qaPaint(g, C, list, plate) {
    g.save();
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000';
    const poly3 = (ws) => { ws.forEach((w, i) => { const P = C.P(w); if (i) g.lineTo(P.x, P.y); else g.moveTo(P.x, P.y); }); g.closePath(); };
    for (const it of list) {
      g.beginPath();
      if (it.ball) { const P = C.P(it.ball[0]); g.arc(P.x, P.y, it.ball[1] * C.K * P.s, 0, TAU); }
      else if (it.disc) poly3(qaRim(it.disc));
      else if (it.quad) poly3(it.quad);
      else if (plate) qaFaces(it).forEach((f, i) => { if (i) { g.fill(); g.beginPath(); } poly3(f); });
      else {
        // paintPart's faces: those toward the viewer and the two-sided ones (walked backwards from behind)
        const T = it.T, b = it.b, D = C.D;
        for (let fi = 0; fi < T.f.length; fi++) {
          const f = T.f[fi], ix = f.ix, k = ix.length;
          let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
          for (let i = 0; i < k; i++) {
            const p = ix[i] * 5, q = ix[(i + 1) % k] * 5;
            nx += (b[p + 1] - b[q + 1]) * (b[p + 2] + b[q + 2]);
            ny += (b[p + 2] - b[q + 2]) * (b[p] + b[q]);
            nz += (b[p] - b[q]) * (b[p + 1] + b[q + 1]);
            cx += b[p]; cy += b[p + 1]; cz += b[p + 2];
          }
          cx /= k; cy /= k; cz /= k;
          const nl = Math.hypot(nx, ny, nz);
          if (nl < 1e-9) continue;
          const vx = -cx, vy = -cy, vz = D - cz, back = (nx * vx + ny * vy + nz * vz) / nl <= 0;
          if (back && !(f.fl & 1)) continue;
          let p = ix[back ? k - 1 : 0] * 5;
          g.moveTo(b[p + 3], b[p + 4]);
          if (back) for (let i = k - 2; i >= 0; i--) { p = ix[i] * 5; g.lineTo(b[p + 3], b[p + 4]); }
          else for (let i = 1; i < k; i++) { p = ix[i] * 5; g.lineTo(b[p + 3], b[p + 4]); }
          g.closePath();
        }
      }
      g.fill();
    }
    g.restore();
  }
  function drawStormwing(ctx, s, extraBuild) {
    // (Plan C task C10, edit e) the bone pass (qaPose); edit f: the preview's pose probe is gone
    if (s && (s.qaPart !== undefined || s.qaBone !== undefined)) return qaPose(ctx, s, false);
    const R = rig(s), C = bossCam(R, s);
    const Ls = List(C);
    buildBoss(R, Ls);
    if (extraBuild) extraBuild(R, Ls);
    if (!s.noShadow) shadowFx(ctx, C, [6, 0, 0], 46, 20, R.alt + 50 - 50, 1);
    paintList(ctx, Ls);
    return bossInfo(R, C);
  }
  // the anchors without painting (scenes aim at the weak spot, the muzzles...)
  function infoOf(s) {
    const R = rig(s), C = bossCam(R, s), Ls = List(C);
    R.wing3N = { E3: (() => { const W = R.wingN, a = -W.phi, S3 = [W.S[0], W.S[1], 13]; return ap3(mm(mT3(S3[0], S3[1], S3[2]), mRx(a)), [W.E[0] - W.S[0], W.E[1] - W.S[1], 0.5]); })() };
    return bossInfo(R, C, Ls);
  }

  // ======================================================================
  //  WINGLING -- the minion: a pocket STORMWING built from the same 3D kit (the
  //  same horned head, its own glowing turbine core, three-vane jet wings with elbow
  //  nacelles, tucked talons, a chin gun). Local units: nose to tail-fin ~100;
  //  K = 1.25 u / 52 (about 2.4 tank heights long; REVISION 2: WING_K keeps its approved
  //  on-screen size while the tanks shrink 20%).
  // ======================================================================
  const WL_ST = [[-26, -2, 5, 3.5], [-18, -10, 9.5, 7], [-2, -14, 12.5, 9.5], [14, -13, 10.5, 9.5], [24, -7, 7, 6.5], [28, -1, 2.5, 3]];
  let WLT = null;
  function wlib() {
    if (WLT) return WLT;
    const mat = (i, fi) => { const sn = Math.sin((fi / HN) * TAU); if (sn > 0.8) return 'dk'; if (sn < -0.8) return 'lite'; const hs = hash(i * 5.1 + fi * 2.3 + 0.9); return hs < 0.34 ? 'camoA' : hs < 0.6 ? 'camoB' : 'steel'; };
    const W = {};
    for (const part of ['near', 'far']) {
      const T = loft(WL_ST, HN, mat, part, null, 'dk');
      const fi0 = part === 'near' ? 9 : 6;
      decal(T, T.rings, HN, 1, fi0, [0.3, 0.1, 0.42, 0.1, 0.36, 0.9, 0.24, 0.9], 'hazard', 0.3);
      decal(T, T.rings, HN, 2, fi0, [0.05, 0.1, 0.17, 0.1, 0.11, 0.9, -0.01, 0.9].map((v, i) => (i % 2 ? v : c01(v))), 'hazard', 0.3);
      W[part] = fin(T);
    }
    W.duct = ringT(10, 8, 6, 7.4, 10.4, 'dk', 'black', 'deep', null, Math.PI / 10);
    W.ductF = mirZ(W.duct);
    W.neck = tube(8, 6.2, 5, 'dk', 'dk');
    W.gun = tube(6, 2.1, 1.7, 'deep', 'black');
    W.gunRing = tube(6, 2.6, 2.6, 'dk', 'black');
    W.upper = tube(6, 3.8, 3, 'steel', 'dk');
    W.fore = tube(6, 3, 2, 'lite', 'dk');
    W.vane = [plate([0, 3.2, 0.8, 2.5, 0.8, -1.6, 0, -2.4], 1.4, 'camoB', 'dk'), plate([0, 3.2, 0.8, 2.5, 0.8, -1.6, 0, -2.4], 1.4, 'steel', 'dk')];
    W.vaneTip = plate([0.8, 2.5, 1, 0, 0.8, -1.6], 1.5, 'volt', 'dk');
    W.pod = merge(tube(8, 3.6, 3.6, 'steel', 'black', { x0: -7, x1: 5.5, mc1: 'deep' }), tube(8, 3, 4, 'deep', null, { x0: 5.5, x1: 9 }), tube(8, 3.75, 3.75, 'hazard', null, { x0: -1.6, x1: 0.2 }));
    W.tail = [5, 4.1, 3.3, 2.5].map((w, i) => tube(6, w, [4.1, 3.3, 2.5, 1.8][i], i % 2 ? 'dk' : 'steel', 'dk'));
    W.thigh = tube(6, 3.4, 2.6, 'dk', 'dk');
    W.shin = tube(6, 2.4, 1.8, 'steel', 'dk');
    W.toe = tube(4, 1.1, 0.4, 'pale', 'pale');
    WLT = W;
    return W;
  }
  function wingFrame(s) {
    const t = s.t || 0, red = !!s.reduced, u = s.u > 0 ? s.u : 40, seed = s.seed || 0;
    const K = ((u * WING_K) / 52) * (s.scale || 1), face = s.face === -1 ? -1 : 1;
    const y = s.y != null ? s.y : (s.groundY || 0) - (s.alt != null ? s.alt : 1.6) * u * WING_K;
    const mo = red ? 0.4 : 1, fly = s.act === 'fly';
    const bob = Math.sin(t * 3.1 + seed) * 2 * mo;
    const pitch = (fly ? -0.12 : 0.05 * Math.sin(t * 1.7 + seed) * mo) + (s.pitch || 0);
    const sc = s.pop == null ? 1 : c01(s.pop);
    const cy = y + bob * K;
    const yaw = s.yaw != null ? s.yaw : (face > 0 ? Y34 : Math.PI - Y34) + (red ? 0 : 0.12 * Math.sin(t * 0.9 + seed * 1.3));
    const roll = (s.roll || 0) + (red ? 0 : 0.08 * Math.sin(t * 1.4 + seed));
    const ga = s.aim != null ? s.aim : 0.5;
    const C = cam3({ ox: s.x || 0, oy: cy, K: K * sc, yaw, roll, pitch, pivot: [0, 0, 0], elev: s.elev, dim: s.dim, seam: 0.6 });
    const g0 = [24, 8, 0], g1 = [24 + Math.cos(ga + pitch) * 11, 8 + Math.sin(ga + pitch) * 11, 0];
    const Sx = (p) => { const q = C.P(p); return { x: q.x, y: q.y }; };
    const zf = C.dir([0, 0, 1])[2], w = C.P([12, 2, (zf >= 0 ? 1 : -1) * 9.2]);
    return { t, red, u, seed, K, face, y, cy, mo, fly, pitch, sc, C, ga, g0, g1, Sx,
      info: { x: s.x || 0, y: cy, r: 30 * K * sc, weak: { x: w.x, y: w.y, r: 6 * K * sc * Math.sqrt(Math.max(0.3, Math.abs(zf))) }, gun: Sx(g1), head: Sx([40, -12, 0]) } };
  }
  function drawWingling(ctx, s) {
    const F = wingFrame(s), t = F.t, red = F.red, mo = F.mo, seed = F.seed;
    if (F.sc <= 0.01) return F.info;
    const C = F.C, W = wlib(), Lb = lib(), Ls = List(C);
    addP(Ls, W.near, M_ID, 1.2); addP(Ls, W.far, M_ID, -1.2);
    addP(Ls, W.duct, mT3(12, 2, 0), 2); addP(Ls, W.ductF, mT3(12, 2, 0), -2);
    for (const sgn of [1, -1]) {
      const it = fanIt(C, [12, 2, sgn * 8.4], [sgn, 0, 0], [0, 1, 0], 5.9, { t: t + seed, red, light: 1, spin: t * (red ? 2.5 : 12) + seed, blades: 5, bias: -0.5, seed: seed * 0.7 });
      if (it) Ls.items.push(it);
    }
    // neck, head, chin gun
    addP(Ls, W.neck, mBone([19, -4, 0], [30, -10.5, 0], [0, 0, 1]), 0.5);
    const hy = red ? 0 : 0.1 * Math.sin(t * 1.1 + seed);
    const Mh = mmm(mT3(30.5, -11.5, 0), mRy(hy), mRz(0.22 + (red ? 0 : 0.05 * Math.sin(t * 2.3 + seed))), mS3(0.44, 0.44, 0.44));
    buildHead({ t, u: F.u, jaw: s.jaw != null ? s.jaw : 0.12 + (red ? 0 : 0.06 * Math.sin(t * 1.9 + seed)), mode: 'hover' }, Ls, Mh, { horns: 0.7 });
    const gd = nrm3(sub3(F.g1, F.g0));
    addP(Ls, W.gun, mBone(F.g0, F.g1, [0, 0, 1]), 1);
    addP(Ls, W.gunRing, mBone(sub3(F.g1, scl3(gd, 1.6)), add3(F.g1, scl3(gd, 0.6)), [0, 0, 1]), 1.1);
    Ls.items.push(ballIt(C, F.g0, 3, 'dk', 1.2));
    // wings (three vanes each) with elbow nacelle pods
    const freq = red ? 2.0 : 4.6, nacA = F.fly ? 2.55 : 1.8;
    for (const sgn of [-1, 1]) {
      const ph = (((t * freq + seed * 0.37 - (sgn < 0 ? 0.05 : 0)) % 1) + 1) % 1, st = red ? 0.5 : 0.5 - 0.5 * Math.cos(TAU * ph);
      const a1 = lerp(-1.62, -2.72, st), S = [-1, -11], E = pt(S, a1, 16);
      const a2 = a1 - 0.42 + 0.22 * Math.sin(TAU * ph) * mo, Wp = pt(E, a2, 12), phi = 0.22 + 0.42 * st;
      const S3 = [S[0], S[1], sgn * 8], Mw = mm(mT3(S3[0], S3[1], S3[2]), mRx(-sgn * phi));
      const inP = (p, dz) => ap3(Mw, [p[0] - S[0], p[1] - S[1], dz || 0]);
      const nOut = dr3(Mw, [0, 0, sgn]), E3 = inP(E), W3 = inP(Wp);
      const outside = dot3(C.dir(nOut), [0, 0, 1]) > 0;
      const vanes = [];
      for (let i = 2; i >= 0; i--) {
        const r0 = mid(E, Wp, [1, 0.55, 0.12][i]), ang = a2 + 0.12 - i * 0.44 * lerp(0.72, 1, st), L = [34, 29, 22][i];
        const Mv = mmm(Mw, mT3(r0[0] - S[0], r0[1] - S[1], -sgn * (0.7 + i * 0.7)), mRz(ang), mS3(L, 1, 1));
        vanes.push(proj(C, W.vane[i % 2], Mv, 0), proj(C, W.vaneTip, Mv, 0));
      }
      const bones = [proj(C, W.upper, mBone(S3, E3, nOut), 0), proj(C, W.fore, mBone(E3, W3, nOut), 0), ballIt(C, S3, 3.6, 'deep'), ballIt(C, E3, 2.6, 'deep')];
      const Ec = add3(E3, scl3(nOut, 2.6)), dN = [Math.cos(nacA), Math.sin(nacA), 0];
      const pod = [proj(C, W.pod, mm(mT3(Ec[0], Ec[1], Ec[2]), mRz(nacA)), 0)];
      const fl = red ? 1 : 0.84 + 0.16 * Math.sin(t * 43 + seed * 3);
      const plume = plumeIt(C, add3(Ec, scl3(dN, 9)), dN, 18 * fl, 3.4, 1, sgn < 0, t + seed, red, 0);
      addG(Ls, outside ? vanes.concat(bones, [plume], pod) : pod.concat([plume], bones, vanes.slice().reverse()), sgn * 3);
    }
    // tail
    {
      const tw = Math.sin(t * 4 + seed) * 0.12 * mo;
      let p = [-23, 1, 0], a = 3.22 + tw, psi = 0;
      const T = [p];
      for (let i = 0; i < 4; i++) {
        a += 0.05 + tw * 0.4; psi += red ? 0 : 0.05 * Math.sin(t * 2.2 + seed - i);
        const L = [8, 7.5, 7, 6.5][i];
        p = [p[0] + Math.cos(a) * Math.cos(psi) * L, p[1] + Math.sin(a) * L, p[2] + Math.cos(a) * Math.sin(psi) * L]; T.push(p);
      }
      for (let i = 0; i < 4; i++) {
        const M = mBone(T[i], T[i + 1], [0, 0, 1]);
        addP(Ls, W.tail[i], M, -0.4);
        addP(Ls, Lb.spike, mmm(M, mT3(0, [5, 4.1, 3.3, 2.5][i] * 0.7, 0), mS3(1, 0.65, 0.8)), -0.3);
      }
      const ux = nrm3(sub3(T[4], T[3])), ey = nrm3(crs3([0, 0, 1], ux));
      addP(Ls, Lb.tailFin, mm(mCols(T[4], ux, ey, crs3(ux, ey)), mS3(0.68, 0.68, 0.7)), -0.3);
    }
    // talons tucked up in flight
    for (const sgn of [-1, 1]) {
      const off = sgn < 0 ? 3 : 0, hip = [sgn < 0 ? -4 : 1, sgn < 0 ? 8 : 9, sgn * 5.5];
      const kn = [hip[0] - 6 + off, hip[1] + 6, sgn * 6.2], ft = [kn[0] + 6, kn[1] + 5, sgn * 6.2];
      const parts = [proj(C, W.thigh, mBone(hip, kn, [0, 0, 1]), 0), proj(C, W.shin, mBone(kn, ft, [0, 0, 1]), 0), ballIt(C, kn, 2.2, 'deep')];
      for (const da of [-0.5, 0, 0.5]) parts.push(proj(C, W.toe, mBone(ft, [ft[0] + Math.cos(0.6 + da) * 4.2, ft[1] + Math.sin(0.6 + da) * 4.2, ft[2] + da * 2], [0, 0, 1]), 0));
      addG(Ls, parts, sgn * 2);
    }
    paintList(ctx, Ls);
    return F.info;
  }
  const M_ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

  // ======================================================================
  //  TEMPEST STORMWING -- the mega form. Not a new machine: STORMWING itself, suited
  //  up in its own aerial war hardware (the same storm-grey armour, hazard bands and
  //  volt strips it already wears): a second pair of jet engines on hip pylons, outer
  //  turbine wing sections with ducted fans, armoured sleeves round both wing arms,
  //  twin cannon pods under the shoulders (its new weapon, RAILSTORM), a tail
  //  stabiliser, and a storm-core shield round the chest turbine. Core at 2x size S
  //  (5.2 tank heights standing). Every add-on is a rigid 3D part with a socket.
  // ======================================================================
  let MGT = null;
  function shellT(rI, rO) {                            // a C-shaped armour sleeve round a bone, open at -y
    const T = Tpl(), n = 7, a0 = -1.75, a1 = 1.75, x0 = 0.03, x1 = 0.97, O0 = [], O1 = [], I0 = [], I1 = [];
    for (let k = 0; k <= n; k++) {
      const th = a0 + ((a1 - a0) * k) / n, c = Math.cos(th), s = Math.sin(th);
      O0.push(tv(T, x0, c * rO, s * rO)); O1.push(tv(T, x1, c * rO, s * rO)); I0.push(tv(T, x0, c * rI, s * rI)); I1.push(tv(T, x1, c * rI, s * rI));
    }
    for (let k = 0; k < n; k++) {
      const th = a0 + ((a1 - a0) * (k + 0.5)) / n, d = [0, Math.cos(th), Math.sin(th)];
      tf(T, [O0[k], O0[k + 1], O1[k + 1], O1[k]], k % 2 ? MI.armour : MI.armourDk, d);
      tf(T, [I0[k], I0[k + 1], I1[k + 1], I1[k]], MI.deep, scl3(d, -1));
      tf(T, [O0[k], O0[k + 1], I0[k + 1], I0[k]], MI.armourDk, [-1, 0, 0]);
      tf(T, [O1[k], O1[k + 1], I1[k + 1], I1[k]], MI.armourDk, [1, 0, 0]);
    }
    tf(T, [O0[0], O1[0], I1[0], I0[0]], MI.deep, [0, Math.sin(a0), -Math.cos(a0)]);
    tf(T, [O0[n], O1[n], I1[n], I0[n]], MI.deep, [0, -Math.sin(a1), Math.cos(a1)]);
    for (const th of [-0.95, 0.95]) {                  // volt seams along the sleeve
      const c = Math.cos(th), s = Math.sin(th), w = 0.09, r = rO + 0.12;
      const ix = [[0.1, th - w], [0.9, th - w], [0.9, th + w], [0.1, th + w]].map(([x, a]) => tv(T, x, Math.cos(a) * r, Math.sin(a) * r));
      tf(T, ix, MI.volt, [0, c, s]);
    }
    plate([0.14, rO - 0.6, 0.86, rO - 0.6, 0.66, rO + 3.4, 0.3, rO + 3.4], 1.5, 'armour', 'armourDk', null, T);   // ridge
    return fin(T);
  }
  function mlib() {
    if (MGT) return MGT;
    const G = {}, alongX = mRy(-Math.PI / 2);
    // ENGINE: outboard on +z, intake forward, nozzle aft; two pylons reach in to the hull
    G.engine = merge(
      tube(10, 8.5, 8.5, (k) => (k % 2 ? 'armour' : 'armourDk'), 'black', { x0: -24, x1: 15 }),
      moveT(ringT(12, 9.4, 6.4, 15, 19.5, 'armourDk', 'black', 'lite', null), alongX),
      tube(10, 8.5, 6.8, 'deep', null, { x0: -24, x1: -31 }),
      tube(10, 8.8, 8.8, 'hazard', null, { x0: 3, x1: 6 }),
      tube(10, 8.8, 8.8, 'dk', null, { x0: -20, x1: -18 }),
      moveT(tube(4, 3.4, 2.6, 'armourDk', 'deep'), mBone([-12, -6, -2.5], [-12, -13.5, -12], [0, 0, 1])),
      moveT(tube(4, 3.4, 2.6, 'armourDk', 'deep'), mBone([2, -6, -2.5], [1, -13.5, -12], [0, 0, 1])),
      moveT(plate([-22, 0, -8, 0, -25, -10], 1.6, 'armourDk', 'deep'), mT3(0, -7.4, 0)),
      moveT(plate([-14, 0, 8, 0, 8, 1.2, -14, 1.2], 0.6, 'volt', 'volt'), mmm(mT3(0, -2, 8.75))));
    G.engineF = mirZ(G.engine);
    // OUTER WING SECTION (wrist frame: x out along the forearm, -y = the trailing side, +z out)
    {
      const parts = [tube(8, 3.6, 2.4, 'armour', 'armourDk', { x0: -2, x1: 42 }),
        moveT(ringT(14, 12.4, 8.8, -3.6, 3.6, 'armourDk', 'dk', 'armour', 'armour'), mT3(17, -15, -1.5)),
        moveT(tube(4, 1.8, 1.8, 'deep', null), mBone([10, -1, -1.5], [12, -5, -1.5], [0, 0, 1])),
        moveT(tube(4, 1.8, 1.8, 'deep', null), mBone([24, -1, -1.5], [22, -5, -1.5], [0, 0, 1]))];
      const vb = plate([0, 4, 0.8, 3.1, 0.8, -2.1, 0, -3], 2, 'armour', 'dk'), vt = plate([0.8, 3.1, 1, 0, 0.8, -2.1], 2.1, 'volt', 'dk');
      for (const [ang, L, x, k] of [[0.08, 70, 42, 0], [-0.3, 64, 37, 1], [-0.66, 56, 32, 2]]) {
        const Mv = mmm(mT3(x, 0, -(1.2 + k * 0.9)), mRz(ang), mS3(L, 1.1, 1));
        parts.push(moveT(vb, Mv), moveT(vt, Mv));
      }
      G.wingx = merge(...parts); G.wingxF = mirZ(G.wingx);
    }
    G.shU = shellT(7, 9.2); G.shF = shellT(5.8, 7.8);
    // CANNON POD (x = the barrels, +z outboard); a yoke reaches up and in to the hull
    G.pod = merge(
      tube(8, 6.2, 5.2, (k) => (k % 2 ? 'gun' : 'armourDk'), 'armourDk', { x0: -15, x1: 10, ky: 0.85 }),
      moveT(tube(6, 1.9, 1.6, 'dk', 'black', { x0: 8, x1: 36 }), mT3(0, -1.2, 2.7)), moveT(tube(6, 1.9, 1.6, 'dk', 'black', { x0: 8, x1: 36 }), mT3(0, -1.2, -2.7)),
      moveT(tube(6, 2.8, 2.8, 'deep', 'black', { x0: 32, x1: 37.5 }), mT3(0, -1.2, 2.7)), moveT(tube(6, 2.8, 2.8, 'deep', 'black', { x0: 32, x1: 37.5 }), mT3(0, -1.2, -2.7)),
      moveT(tube(10, 4.6, 4.6, 'armourDk', 'hazard', { x0: -2.6, x1: 2.6 }), mmm(mT3(-6, 2.6, 5.4), mRy(Math.PI / 2))),
      moveT(plate([-12, -5, 4, -5, 4, -3.4, -12, -3.4], 0.6, 'volt', 'volt'), mT3(0, 0, 5.15)),
      moveT(tube(4, 2.8, 2.2, 'deep', 'deep'), mBone([-3, -4.4, -2], [-3, -13, -8.5], [0, 0, 1])));
    G.podF = mirZ(G.pod);
    // TAIL STABILISER (tail-tip frame: x along the tail, +y up)
    G.stab = merge(tube(8, 4.6, 3.6, 'armourDk', 'deep', { x0: -9, x1: 5 }),
      plate([-9, 3, -2, 33, 15, 29, 25, 3], 2.6, 'armour', 'armourDk'), plate([-2.7, 28, -2, 33, 15, 29, 13.4, 25], 2.9, 'volt', 'volt'),
      plate([-6, -3, 3, -15, 13, -3], 2.2, 'armourDk', 'deep'),
      moveT(plate([-6, 0, 4, 0, 17, 19, 7, 19], 2, 'armour', 'armourDk'), mRx(1.32)), moveT(plate([-6, 0, 4, 0, 17, 19, 7, 19], 2, 'armour', 'armourDk'), mRx(-1.32)),
      plate([24, 3.8, 42, 0, 24, -3.8], 1.8, 'pale', 'pale'));
    // STORM-CORE SHIELD: a heavy ring (+z = out of the chest) with volt studs; stator leaves
    {
      const parts = [ringT(12, 20, 13.4, 0, 4.4, 'armourDk', 'dk', 'armour', null, 0)];
      for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + Math.PI / 6; parts.push(moveT(plate([-1.2, -1.2, 1.2, -1.2, 1.2, 1.2, -1.2, 1.2], 1.3, 'volt', 'volt'), mT3(Math.cos(a) * 16.7, Math.sin(a) * 16.7, 4.7))); }
      G.shield = merge(...parts);
      G.leaf = plate([0, -3.4, 0, 3.4, -5.4, 2.3, -5.4, -2.3], 1.6, 'armour', 'armourDk');
    }
    // a socket hatch / clamp jaw (unit length along x from its hinge, unit width; +z = out,
    // the hazard-striped inner face shows when it stands open)
    G.hatch = plate([0, -0.5, 1, -0.5, 1, 0.5, 0, 0.5], 0.9, 'armour', 'deep', 'hazard');
    G.bolt = merge(tube(6, 1.2, 1.2, 'pale', 'lite', { x0: 0, x1: 2 }), tube(6, 2.1, 2.1, 'lite', 'pale', { x0: 2, x1: 3 }));
    MGT = G;
    return G;
  }
  // inverse of a rigid 3x4 (rotation + translation)
  function mInv(M) {
    const R = [M[0], M[4], M[8], 0, M[1], M[5], M[9], 0, M[2], M[6], M[10], 0];
    const t = dr3(R, [M[3], M[7], M[11]]);
    R[3] = -t[0]; R[7] = -t[1]; R[11] = -t[2];
    return R;
  }
  const rotOnly = (M) => [M[0], M[1], M[2], 0, M[4], M[5], M[6], 0, M[8], M[9], M[10], 0];
  // the wing-plane frame (shared by buildWing and the mega sockets)
  function wingPlane(W, sgn) {
    const a = -sgn * W.phi, S3 = [W.S[0], W.S[1], sgn * 13];
    const Mw = mm(mT3(S3[0], S3[1], S3[2]), mRx(a));
    const inP = (p, dz) => ap3(Mw, [p[0] - W.S[0], p[1] - W.S[1], dz || 0]);
    return { a, S3, Mw, inP, E3: inP(W.E, sgn * 0.5), Wr3: inP(W.Wr, sgn * 0.5) };
  }
  // ---- sockets: where each part locks on (frame space), its template, its lock point
  //      (template space, where the clamps bite), the way it slides home (template space)
  const MEGA_PARTS = {
    engine: { tpl: (G, s) => (s > 0 ? G.engine : G.engineF), lock: [-5, -13.5, -12], ins: [0, 0.55, 1], dist: 48, axis: [0.35, 1, 0.3], spin: 2.2, hatch: { inset: 3.4, hinge: 14, len: 11.5, w: 10 },
      bolts: [[-12, -13.6, -12], [1, -13.6, -12], [-5.5, -14.2, -11.5]], boltAx: [0, -1, 0] },
    wingx: { tpl: (G, s) => (s > 0 ? G.wingx : G.wingxF), lock: [0, 0, 0], ins: [1, 0.15, 0.25], dist: 52, axis: [1, 0.2, 0.45], spin: 2.0,
      bolts: [[1.5, 3.6, 0], [1.5, -3.6, 0], [4, 0, 3.5]], boltAx: [-1, 0, 0] },
    armU: { tpl: (G) => G.shU, lock: [0.5, 9, 0], ins: [0, 1, 0], dist: 30, axis: [1, 0, 0], spin: 0.5, wrap: 2.7 },
    armF: { tpl: (G) => G.shF, lock: [0.5, 7.6, 0], ins: [0, 1, 0], dist: 30, axis: [1, 0, 0], spin: 0.5, wrap: 2.7 },
    pod: { tpl: (G, s) => (s > 0 ? G.pod : G.podF), lock: [-3, -13, -8.5], ins: [0.2, 1, 0.5], dist: 44, axis: [0.25, 0.35, 1], spin: 3.0, hatch: { inset: 0.4, hinge: 11, len: 9, w: 8 },
      bolts: [[-6, -13, -8.5], [0, -13, -8.5], [-3, -13.8, -6]], boltAx: [0, -1, 0] },
    stab: { tpl: (G) => G.stab, lock: [-8, 0, 0], ins: [1, 0.12, 0], dist: 56, axis: [1, 0, 0], spin: 2.0,
      bolts: [[-7, 4.8, 0], [-7, -4.8, 0], [-7, 0, 4.8]], boltAx: [0, 1, 0] },
    shield: { tpl: (G) => G.shield, lock: [0, 0, 0], ins: [0, 0, 1], dist: 50, axis: [0.55, 0.35, 1], spin: 1.5,
      bolts: [[17, 0, 4.6], [-8.5, 14.7, 4.6], [-8.5, -14.7, 4.6]], boltAx: [0, 0, 1] },
  };
  function megaSocket(R, id, sgn) {
    const Mb3 = R.Mb3;
    if (id === 'engine') return mmm(Mb3, mT3(-12, 19, sgn * 25), mRz(-0.3));
    if (id === 'pod') return mmm(Mb3, mT3(24, 11, sgn * 22.5), mRz(R.podAim == null ? 0.32 : R.podAim));
    if (id === 'shield') return sgn > 0 ? mm(Mb3, mT3(15, 1, 16.4)) : mmm(Mb3, mT3(15, 1, -16.4), mRy(Math.PI));
    if (id === 'stab') { const a = R.tail[5], b = R.tail[6], ux = nrm3(sub3(b, a)), ey = nrm3(crs3([0, 0, 1], ux)); return mCols(b, ux, ey, crs3(ux, ey)); }
    const W = sgn > 0 ? R.wingN : R.wingF, P = wingPlane(W, sgn);
    if (id === 'wingx') return mmm(P.Mw, mT3(W.Wr[0] - W.S[0], W.Wr[1] - W.S[1], sgn * 0.5), mRz(W.a2));
    if (id === 'armU') return mBone(P.S3, P.E3, [0, 0, 1]);
    if (id === 'armF') return mBone(P.E3, P.Wr3, [0, 0, 1]);
    return M_ID;
  }
  // the socket's two hatches (they become the clamp jaws that grip the part): frame-space
  // parts hinged fore and aft of the lock point on the hull, opened by th (0 = flush shut over
  // the socket, ~2 = wide open, ~0.6 = clamped round the part's pylons)
  function hatchItems(C, Ms, id, s, th, bias) {
    const D = MEGA_PARTS[id], H = D.hatch, G = mlib(), out = [];
    if (!H || th == null) return out;
    const ins = nrm3(dr3(Ms, sideV(D.ins, id, s))), lp = add3(ap3(Ms, sideV(D.lock, id, s)), scl3(ins, -H.inset));
    let e1 = crs3(ins, [0, 1, 0]); if (len3(e1) < 0.1) e1 = [1, 0, 0]; e1 = nrm3(e1);
    const e2 = nrm3(crs3(ins, e1));
    for (const side of [1, -1]) {
      const hp = add3(lp, scl3(e1, side * H.hinge));
      const ex = add3(scl3(e1, -side * Math.cos(th)), scl3(ins, Math.sin(th))), ey = scl3(e2, -side), ez = crs3(ex, ey);
      out.push(proj(C, G.hatch, mCols(hp, scl3(ex, H.len), scl3(ey, H.w), ez), bias || 0));
    }
    return out;
  }
  // a template-space vector of a far-side part (its template is mirrored in z)
  const sideV = (v, id, sgn) => (sgn < 0 && id !== 'shield' && id !== 'armU' && id !== 'armF' && id !== 'stab' ? [v[0], v[1], -v[2]] : v);
  // place every add-on. prog(id, sgn) -> 0..1 (1 = locked; < 0 = not launched yet);
  // fly(id, sgn) -> { M (frame) } for a part still in the air (or null)
  function addMega(R, Ls, prog, fly, opt) {
    opt = opt || {};
    const C = Ls.C, G = mlib(), t = R.t, red = R.red, out = opt.out || [];
    const sock = {};
    for (const id of Object.keys(MEGA_PARTS)) for (const sgn of id === 'stab' ? [0] : [1, -1]) {
      const p = prog(id, sgn), D = MEGA_PARTS[id], s = sgn || 1, Ms = megaSocket(R, id, s);
      // the bone pass (qaTag): the pods are their own bones, the stabiliser rides the tail's tip, the outer wing
      // sections and the sleeves their wing's bones, the rest (engines, shields, their hatches and fans) the hull
      qaTag(id === 'pod' ? (s > 0 ? 'body_podL' : 'body_podR') : id === 'stab' ? 'body_tail5'
        : id === 'wingx' || id === 'armU' || id === 'armF' ? (s > 0 ? 'wingL' : 'wingR') + (id === 'wingx' ? '_wingx' : id === 'armU' ? '_upper' : '_fore') : 'body_hull');
      // the socket hatches: they open as the part is called, then clamp shut round it
      if (D.hatch) {
        const th = opt.hatch ? opt.hatch(id, sgn) : 0.62;
        const near = C.dir(dr3(Ms, sideV(D.ins, id, s)))[2] > 0;
        for (const it of hatchItems(C, Ms, id, s, th, near ? (id === 'pod' ? 10.8 : 1.6) : -0.5)) Ls.items.push(it);
      }
      if (p < 0) continue;
      sock[id + s] = Ms;
      let M = Ms, flying = false;
      if (p < 1 && fly) { const f = fly(id, sgn, Ms); if (f) { M = f.M; flying = !f.dock; } }
      const tpl = D.tpl(G, s);
      const item = proj(C, tpl, M, id === 'shield' ? 1.6 * s : id === 'pod' ? 0.5 * s : 0);
      const extras = [];
      if (id === 'shield') {                            // stator leaves: open in flight, fold shut on the core
        const close = flying ? 0 : opt.leaves ? opt.leaves(sgn) : 1, ring = opt.ringSpin ? opt.ringSpin(sgn) : 0;
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * TAU + ring;
          extras.push(proj(C, G.leaf, mmm(M, mRz(a), mT3(13.8, 0, 3.2), mRx(0.55), mRy(lerp(-1.25, -0.22, close))), 2.2 * s));
        }
      }
      if (flying && id === 'wingx') {
        const f = fanIt(C, ap3(M, [17, -15, -1.5 * s]), dr3(M, [s, 0, 0]), dr3(M, [0, 1, 0]), 8.6, { t, red, light: 1, spin: t * 3 * s, blades: 6, bias: 0.3 * s, glint: false, twoSided: true });
        if (f) extras.push(f);
      }
      if (flying) { out.push({ id, sgn: s, fsgn: sgn, item, extras, M, p }); continue; }
      if ((id === 'wingx' || id === 'armU' || id === 'armF') && opt.wingSlot) opt.wingSlot(s, id, item);
      else Ls.items.push(item);
      for (const e of extras) Ls.items.push(e);
      // the moving bits of a locked part: intake fans and nozzle plumes, the outer wing fans
      if (id === 'engine') {
        const fq = ap3(M, [16.2, 0, 0]), e1 = dr3(M, [0, 0, s]), e2 = dr3(M, [0, 1, 0]);
        const f = fanIt(C, fq, e1, e2, 6.6, { t, red, light: R.light, spin: t * (red ? 3 : 14), blades: 9, bias: -0.2, glint: false, twoSided: true });
        if (f) Ls.items.push(f);
        const thr = (opt.thrust == null ? 1 : opt.thrust) * (opt.lit ? opt.lit(id, sgn) : 1);
        if (thr > 0.02) Ls.items.push(plumeIt(C, ap3(M, [-31, 0, 0]), nrm3(dr3(M, [-1, 0.05, 0])), 44 * thr, 6.4, thr, s < 0, t + s, red, -0.5));
      }
      if (id === 'wingx') {
        const fq = ap3(M, [17, -15, -1.5 * s]), e1 = dr3(M, [s, 0, 0]), e2 = dr3(M, [0, 1, 0]);
        const spinUp = opt.lit ? opt.lit(id, sgn) : 1;
        const f = fanIt(C, fq, e1, e2, 8.6, { t, red, light: R.light, spin: t * (red ? 3 : 3 + 13 * spinUp) * s, blades: 6, bias: 0.3 * s, glint: false, twoSided: true });
        if (f) { if (opt.wingSlot) opt.wingSlot(s, 'fan', f); else Ls.items.push(f); }
      }
    }
    qaTag(null);
    return sock;
  }
  // the mega's pose extras (wings a little spread, legs tucked, pods level)
  function megaS(s) {
    return Object.assign({ sizeK: 2, legTuck: 1, spread: 0.32 }, s, { alt: s.alt != null ? s.alt : 0.55 });
  }
  function drawMega(ctx, s) {
    s = Object.assign({}, s || {});
    const u = s.u > 0 ? s.u : 40;
    if (s.y != null && s.groundY == null) s.groundY = s.y + 50 * ((u * BOSS_S * 2) / 106.3) + (s.alt != null ? s.alt : 0.55) * u * UB;
    // (Plan C task C10, edit e) the bone pass (qaPose); edit f: the preview's pose probe is gone
    if (s.qaPart !== undefined || s.qaBone !== undefined) return qaPose(ctx, s, true);
    const ms = megaS(s), R = rig(ms);
    R.podAim = s.podAim;
    const C = bossCam(R, ms), Ls = List(C), wing = {};
    const sock = addMega(R, Ls, () => 1, null, { wingSlot: (sgn, id, item) => { (wing[sgn] = wing[sgn] || []).push({ id, item }); }, thrust: 1 });
    buildBoss(R, Ls, { megaWing: wing });
    if (!s.noShadow) shadowFx(ctx, C, [0, 0, 0], 62, 42, R.alt, 1);
    paintList(ctx, Ls);
    const info = bossInfo(R, C);
    info.pods = [1, -1].map((sg) => {
      const M = sock['pod' + sg], a = C.P(ap3(M, [37.5, -1.2, 0])), o = C.P(ap3(M, [20, -1.2, 0])), L = Math.hypot(a.x - o.x, a.y - o.y) || 1;
      return { x: a.x, y: a.y, dx: (a.x - o.x) / L, dy: (a.y - o.y) / L, z: a.z };
    });
    return info;
  }
  // ======================================================================
  //  FX: markers, ordnance, blasts, crate, pops
  // ======================================================================
  const RED = '#ff3b30';
  const FRAME = { h: 999, minY: 0, kit: false, calls: [] };   // the frame being drawn by scene()
  function markCircle(ctx, x, y, R, k, t, red) {
    const p = red ? 0.75 : 0.65 + 0.35 * Math.sin(t * 15);
    ctx.save();
    ctx.fillStyle = rgba(RED, 0.16 + 0.08 * p); ctx.beginPath(); ctx.ellipse(x, y, R, R * 0.3, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = rgba(RED, 0.3); ctx.beginPath(); ctx.ellipse(x, y, R * k, R * 0.3 * k, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = rgba(RED, 0.75 + 0.25 * p); ctx.lineWidth = Math.max(1.6, R * 0.07);
    ctx.beginPath(); ctx.ellipse(x, y, R, R * 0.3, 0, 0, TAU); ctx.stroke();
    for (let q = 0; q < 4; q++) {
      const a = q * Math.PI / 2 + (red ? 0 : t * 0.8);
      ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * R * 1.12, y + Math.sin(a) * R * 0.34); ctx.lineTo(x + Math.cos(a) * R * 0.84, y + Math.sin(a) * R * 0.25); ctx.stroke();
    }
    const by = y - R * 0.55 - Math.max(8, R * 0.3) - (red ? 0 : Math.abs(Math.sin(t * 6)) * 4), cs = Math.max(5, R * 0.18);
    poly(ctx, rgba(RED, 0.95), [x - cs, by - cs, x + cs, by - cs, x, by + cs * 0.4]);
    ctx.restore();
  }
  // strip marker along the ground from x0 to x1; k = 0..1 fill (the run's progress).
  // The ground is continuous (REVISION 2), so the strip is one unbroken run. capH caps the
  // height of the red curtain that rises off it (px).
  function markStrip(ctx, G, x0, x1, k, t, dir, red, capH) {
    const p = red ? 0.75 : 0.65 + 0.35 * Math.sin(t * 15);
    const run = [];
    for (let x = x0; x <= x1 + 0.1; x += 3) { const xx = Math.min(x, x1); run.push([xx, G(xx)]); }
    const runs = [run];
    const fx = dir > 0 ? x0 + (x1 - x0) * k : x1 - (x1 - x0) * k;
    const hgt = Math.min(Math.max(30, (x1 - x0) * 0.35), capH || 1e9);
    ctx.save();
    const path = (pts, up, down) => {
      ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1] - up) : ctx.moveTo(q[0], q[1] - up)));
      for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0], pts[i][1] + down);
      ctx.closePath();
    };
    for (const r of runs) {
      if (r.length < 2) continue;
      const gy = r.reduce((m, q) => Math.min(m, q[1]), 1e9);
      const cg = ctx.createLinearGradient(0, gy - hgt, 0, gy);              // red curtain rising off it
      cg.addColorStop(0, rgba(RED, 0)); cg.addColorStop(1, rgba(RED, 0.22 * p));
      ctx.fillStyle = cg;
      ctx.beginPath();
      r.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1] - 3 - hgt) : ctx.moveTo(q[0], q[1] - 3 - hgt)));
      for (let i = r.length - 1; i >= 0; i--) ctx.lineTo(r[i][0], r[i][1] - 3);
      ctx.closePath(); ctx.fill();
      path(r, 3, 5); ctx.fillStyle = rgba(RED, 0.3 + 0.15 * p); ctx.fill();
      const done = r.filter((q) => (dir > 0 ? q[0] <= fx : q[0] >= fx));
      if (done.length > 1) { path(done, 3, 5); ctx.fillStyle = rgba(RED, 0.45); ctx.fill(); }
      ctx.strokeStyle = rgba(RED, 0.9); ctx.lineWidth = 2;
      ctx.beginPath(); r.forEach((q, i) => (i ? ctx.lineTo(q[0], q[1] - 3) : ctx.moveTo(q[0], q[1] - 3))); ctx.stroke();
    }
    ctx.strokeStyle = rgba(RED, 0.9); ctx.lineWidth = 2;
    for (const xe of [x0, x1]) {
      const g = G(xe);
      ctx.beginPath(); ctx.moveTo(xe, g - 12); ctx.lineTo(xe, g + 5); ctx.stroke();
    }
    // chevrons marching in the run's direction
    const n = Math.max(2, Math.floor((x1 - x0) / 34)), off = red ? 0 : (t * 1.6) % 1;
    for (let i = 0; i < n; i++) {
      const xx = x0 + ((i + off) / n) * (x1 - x0), g = G(xx), c = 6;
      const yy = g - 16;
      poly(ctx, rgba(RED, 0.9), [xx - dir * c, yy - c, xx + dir * c * 0.2, yy, xx - dir * c, yy + c, xx - dir * c * 0.4, yy]);
    }
    ctx.restore();
  }
  function markLine(ctx, pts, k, t, red, ends) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.setLineDash([9, 7]); ctx.lineDashOffset = red ? 0 : -t * 40;
    for (let i = 0; i < pts.length - 1; i++) {
      const b = pts[i + 1], a = b.from || pts[i], al = b.a == null ? 1 : b.a;
      if (al <= 0.02) continue;
      ctx.strokeStyle = rgba(RED, 0.9 * al); ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (let i = 1; i < pts.length; i++) {
      const q = pts[i], al = q.a == null ? 1 : q.a;
      if (al <= 0.02) continue;
      const rr = (ends || 18) * (red ? 1 : 1 + 0.08 * Math.sin(t * 14));
      ctx.strokeStyle = rgba(RED, 0.95 * al); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.ellipse(q.x, q.y, rr, rr * 0.75, 0, 0, TAU); ctx.stroke();
      ctx.fillStyle = rgba(RED, 0.18 * al * (0.5 + k)); ctx.fill();
    }
    ctx.restore();
  }

  // ordnance, drawn in a local frame (+x along the velocity), R = half-length px
  function ordStorm(ctx, x, y, ang, R, t) {         // Broadside storm shell
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.save(); ctx.rotate(Math.PI);
    lance(ctx, 0.6 * R, 0, 0, 2.6 * R, 0.5 * R, [[0, 'rgba(255,214,63,0.75)'], [0.6, 'rgba(255,170,50,0.25)'], [1, 'rgba(255,150,40,0)']]);
    ctx.restore();
    const og = (x0, x1, x2, hh, f) => {
      ctx.beginPath(); ctx.moveTo(x0, -hh); ctx.lineTo(x1, -hh);
      ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, -hh * 0.66, x2, 0);
      ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, hh * 0.66, x1, hh);
      ctx.lineTo(x0, hh); ctx.closePath(); ctx.fillStyle = f; ctx.fill();
    };
    og(-0.95 * R, 0.25 * R, 1.15 * R, 0.42 * R, '#4a5361');
    ctx.fillStyle = '#7d8896'; ctx.fillRect(-0.95 * R, -0.42 * R, 1.2 * R, 0.18 * R);
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(-0.55 * R, -0.44 * R, 0.3 * R, 0.88 * R);
    poly(ctx, '#ffe98a', [0.7 * R, -0.24 * R, 1.15 * R, 0, 0.7 * R, 0.24 * R]);
    ctx.restore();
    // a crackle trailing the shell
    const b = Math.floor(t * 14);
    zap(ctx, x - Math.cos(ang) * R * 0.9, y - Math.sin(ang) * R * 0.9, x - Math.cos(ang) * R * 2.6, y - Math.sin(ang) * R * 2.6, b + x, Math.max(0.6, R * 0.14), 0.75, 0.6);
  }
  function ordBomb(ctx, x, y, ang, R) {             // Carpet Bomb
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    poly(ctx, '#2f3540', [-1.45 * R, -0.75 * R, -0.75 * R, -0.3 * R, -0.75 * R, 0.3 * R, -1.45 * R, 0.75 * R]);
    ctx.fillStyle = '#232830'; ctx.fillRect(-1.5 * R, -0.8 * R, 0.22 * R, 1.6 * R);
    ctx.beginPath(); ctx.moveTo(-0.8 * R, -0.55 * R); ctx.lineTo(0.2 * R, -0.55 * R);
    ctx.quadraticCurveTo(0.85 * R, -0.42 * R, 1.15 * R, 0); ctx.quadraticCurveTo(0.85 * R, 0.42 * R, 0.2 * R, 0.55 * R);
    ctx.lineTo(-0.8 * R, 0.55 * R); ctx.closePath(); ctx.fillStyle = '#5f6a79'; ctx.fill();
    ctx.fillStyle = '#8390a0'; ctx.fillRect(-0.8 * R, -0.55 * R, R, 0.2 * R);
    ctx.fillStyle = '#f2c230'; ctx.fillRect(0.12 * R, -0.53 * R, 0.16 * R, 1.06 * R); ctx.fillRect(0.42 * R, -0.46 * R, 0.14 * R, 0.92 * R);
    poly(ctx, '#ffd23f', [0.86 * R, -0.22 * R, 1.15 * R, 0, 0.86 * R, 0.22 * R]);
    ctx.restore();
  }
  function ordPlayer(ctx, x, y, ang, R) {           // the game's own cannon round (ORD.cannon)
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.beginPath(); ctx.moveTo(-1.05 * R, -0.4 * R); ctx.lineTo(0.25 * R, -0.4 * R);
    ctx.quadraticCurveTo(0.25 * R + R * 0.62, -0.264 * R, 1.25 * R, 0); ctx.quadraticCurveTo(0.25 * R + R * 0.62, 0.264 * R, 0.25 * R, 0.4 * R);
    ctx.lineTo(-1.05 * R, 0.4 * R); ctx.closePath(); ctx.fillStyle = '#aab4c4'; ctx.fill();
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.4 * R, 1.3 * R, 0.2 * R);
    ctx.fillStyle = '#c98a4b'; ctx.fillRect(-0.88 * R, -0.6 * R, 0.44 * R, 1.2 * R);
    ctx.fillStyle = '#7c8698'; ctx.fillRect(-1.18 * R, -1.05 * R, 0.34 * R, 2.1 * R);
    poly(ctx, '#ff5a52', [0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R]);
    ctx.restore();
  }
  function ordDart(ctx, x, y, ang, R) {             // wingling bolt
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.save(); ctx.rotate(Math.PI); lance(ctx, 0.3 * R, 0, 0, 2.8 * R, 0.5 * R, [[0, 'rgba(255,214,63,0.7)'], [1, 'rgba(255,214,63,0)']]); ctx.restore();
    poly(ctx, 'rgba(255,210,63,0.4)', [-1.3 * R, 0, 0, -0.7 * R, 1.3 * R, 0, 0, 0.7 * R]);
    poly(ctx, '#ffd23f', [-0.9 * R, 0, 0, -0.45 * R, 0.9 * R, 0, 0, 0.45 * R]);
    poly(ctx, '#fff5d2', [-0.4 * R, 0, 0, -0.2 * R, 0.4 * R, 0, 0, 0.2 * R]);
    ctx.restore();
  }

  // RAILSTORM rail-shell: a slim slug in a lightning sheath; it spins as it flies (the hazard
  // band slides round the body), so it reads as a round object, not a flat sprite
  function ordRail(ctx, x, y, ang, R, t) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
    ctx.save(); ctx.rotate(Math.PI); lance(ctx, 0.5 * R, 0, 0, 4.2 * R, 0.55 * R, [[0, 'rgba(255,226,120,0.85)'], [0.5, 'rgba(255,190,60,0.3)'], [1, 'rgba(255,150,40,0)']]); ctx.restore();
    ctx.beginPath(); ctx.moveTo(-1.1 * R, -0.34 * R); ctx.lineTo(0.5 * R, -0.34 * R); ctx.quadraticCurveTo(1.05 * R, -0.25 * R, 1.35 * R, 0);
    ctx.quadraticCurveTo(1.05 * R, 0.25 * R, 0.5 * R, 0.34 * R); ctx.lineTo(-1.1 * R, 0.34 * R); ctx.closePath();
    const g = ctx.createLinearGradient(0, -0.34 * R, 0, 0.34 * R);
    g.addColorStop(0, '#c4ccd8'); g.addColorStop(0.35, '#8892a2'); g.addColorStop(1, '#3f4754');
    ctx.fillStyle = g; ctx.fill();
    const sp = ((t * 9) % 1) * 0.9 * R;                     // the spin band
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(-0.9 * R + sp * 0.3, -0.36 * R, 0.16 * R, 0.72 * R);
    ctx.fillStyle = 'rgba(255,233,138,0.9)'; ctx.fillRect(-0.4 * R, -0.36 * R + ((t * 9) % 1) * 0.6 * R, 0.5 * R, 0.1 * R);
    poly(ctx, '#ffe98a', [0.95 * R, -0.18 * R, 1.35 * R, 0, 0.95 * R, 0.18 * R]);
    ctx.restore();
  }

  // (Plan C task C10, ruling C10-N11) an attack's burst of n particles at the detail level W.q (2 | 1 | 0, the
  // attacks' P.quality; the approved scene's draws pass no W: n) is floor(n x 1 | 0.6 | 0.35 + 1e-9), the finale's
  // rule (spec 6.10; nq). QA tally, inert unless a QA page sets globalThis.WB_ATK_TALLY to an array: each
  // burst's count is pushed. Changes no pixel. opt.W (blast) and W (hitSpark) are the attack's (atkW).
  const QMUL = [0.35, 0.6, 1];
  const nq = (n, q) => Math.floor(n * QMUL[q] + 1e-9);
  const aq = (W, n) => { const r = W && (W.q === 0 || W.q === 1) ? nq(n, W.q) : n; const T = globalThis.WB_ATK_TALLY; if (Array.isArray(T)) T.push(r); return r; };
  // a storm-flavoured detonation; a = seconds since impact
  function blast(ctx, x, y, a, R, seed, red, opt) {
    opt = opt || {};
    if (a < 0 || a > 1.5) return;
    const air = !!opt.air;
    const rk = a / (air ? 0.35 : 0.5);
    if (rk < 1) {
      ctx.strokeStyle = rgba('#ffd9a0', (air ? 0.55 : 0.75) * (1 - rk)); ctx.lineWidth = Math.max(1.5, R * 0.12 * (1 - rk) + 1);
      const rr = R * (0.4 + (air ? 1.0 : 1.9) * eOut(rk));
      ctx.beginPath(); ctx.ellipse(x, y, rr, air ? rr : rr * 0.3, 0, 0, TAU); ctx.stroke();
    }
    const fk = a / 0.16;
    if (fk < 1 && opt.flash !== false) glow(ctx, x, y - R * 0.2, R * (0.8 + 0.6 * fk), '#fff0b0', (red ? 0.3 : 0.7) * (1 - fk));
    const bk = a / 0.6;
    if (bk < 1) {
      for (let i = 0; i < 4; i++) {
        const an = h2(seed, i) * TAU, d = R * 0.35 * h2(i, seed) * eOut(bk);
        const cx = x + Math.cos(an) * d, cy = y - R * 0.3 * eOut(bk) - (air ? 0 : R * 0.15) + Math.sin(an) * d * 0.6;
        const rr = R * (0.32 + 0.38 * eOut(bk)) * (1 - 0.35 * bk);
        const col = bk < 0.3 ? '#ffd27a' : bk < 0.6 ? '#ff9a3d' : '#b5552c';
        ctx.globalAlpha = 1 - bk * bk;
        blob(ctx, cx, cy, rr, rr * 0.9, seed + i, col);
        if (bk < 0.45) blob(ctx, cx - rr * 0.15, cy - rr * 0.2, rr * 0.5, rr * 0.45, seed + i + 9, '#fff0b8');
      }
      ctx.globalAlpha = 1;
    }
    for (let i = 0, n = aq(opt.W, 4); i < n; i++) {
      const sa = a - 0.12 - i * 0.05, k = sa / 1.2;
      if (k <= 0 || k >= 1) continue;
      const sx = x + (h2(seed, i + 20) - 0.5) * R * 1.2, sy = y - R * (0.3 + 1.3 * eOut(k)) - (air ? -R * 0.4 : 0);
      blob(ctx, sx, sy, R * (0.3 + 0.45 * k), R * (0.26 + 0.38 * k), seed + i * 3, 'rgba(58,63,74,' + (0.62 * (1 - k)).toFixed(3) + ')');
      blob(ctx, sx - R * 0.1, sy - R * 0.12, R * (0.16 + 0.24 * k), R * (0.12 + 0.18 * k), seed + i * 5, 'rgba(96,102,116,' + (0.45 * (1 - k)).toFixed(3) + ')');
    }
    const g = R * 9;
    for (let i = 0, n = aq(opt.W, 12); i < n; i++) {
      const an = air ? h2(seed, i + 40) * TAU : -Math.PI * (0.08 + 0.84 * h2(seed, i + 40)), sp = R * (3 + 5 * h2(i, seed + 3));
      const life = 0.45 + 0.35 * h2(seed, i + 70);
      if (a > life) continue;
      const vx = Math.cos(an) * sp, vy = Math.sin(an) * sp;
      const px = x + vx * a, py = y + vy * a + 0.5 * g * a * a, al = 1 - a / life;
      const dvx = vx, dvy = vy + g * a, dl = Math.hypot(dvx, dvy) || 1, len = Math.min(R * 0.5, dl * 0.03);
      ctx.strokeStyle = rgba(i % 3 ? '#ffd23f' : '#fff0b8', al); ctx.lineWidth = Math.max(1, R * 0.06);
      ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px - (dvx / dl) * len, py - (dvy / dl) * len); ctx.stroke();
    }
    if (!air) {
      for (let i = 0, n = aq(opt.W, 9); i < n; i++) {
        const an = -Math.PI * (0.15 + 0.7 * h2(seed, i + 90)), sp = R * (2 + 3.5 * h2(i + 5, seed));
        const life = 0.8; if (a > life) continue;
        const px = x + Math.cos(an) * sp * a, py = y + Math.sin(an) * sp * a + 0.5 * g * 1.4 * a * a, s = Math.max(2, R * 0.13 * (1 - a / life * 0.4));
        if (py > y + 2) continue;
        ctx.fillStyle = i % 2 ? (opt.chip || '#3a4152') : (opt.chip2 || '#596277');
        ctx.fillRect(Math.round(px - s / 2), Math.round(py - s / 2), Math.round(s), Math.round(s));
      }
    }
    if (a < 0.3) {
      const b = Math.floor(a * (red ? 8 : 24));
      for (let i = 0; i < 2; i++) {
        const an = h2(seed + b, i) * TAU, l = R * (0.8 + 0.6 * h2(b, i));
        zap(ctx, x, y - R * 0.2, x + Math.cos(an) * l, y - R * 0.2 + Math.sin(an) * l * 0.7, seed * 3 + b + i, Math.max(0.8, R * 0.05), 1 - a / 0.3, 0.5);
      }
    }
  }
  function scorch(ctx, x, y, a, R) {
    if (a < 0 || a > 3) return;
    const k = 1 - a / 3;
    ctx.fillStyle = 'rgba(8,9,12,' + (0.55 * k).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(x, y + 1, R * 0.9, R * 0.22, 0, 0, TAU); ctx.fill();
    if (a < 1.2) { ctx.fillStyle = rgba('#ff9a3d', 0.4 * (1 - a / 1.2)); ctx.beginPath(); ctx.ellipse(x, y + 1, R * 0.5, R * 0.12, 0, 0, TAU); ctx.fill(); }
  }
  function hitSpark(ctx, x, y, a, s, red, weak, W) {
    if (a < 0 || a > 0.7) return;
    const k = a / 0.7;
    glow(ctx, x, y, s * (1.2 + k), weak ? '#ffe98a' : '#ffd9a0', (red ? 0.4 : 0.85) * (1 - k));
    for (let i = 0, n = aq(W, 8); i < n; i++) {
      const an = (i / 8) * TAU + h2(i, x) * 0.5, l = s * (0.5 + 1.6 * eOut(k));
      ctx.strokeStyle = rgba(i % 2 ? '#ffd23f' : '#fff0b8', 1 - k); ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.beginPath(); ctx.moveTo(x + Math.cos(an) * l * 0.55, y + Math.sin(an) * l * 0.55); ctx.lineTo(x + Math.cos(an) * l, y + Math.sin(an) * l); ctx.stroke();
    }
    if (weak) {
      ctx.strokeStyle = rgba('#ffd23f', 0.9 * (1 - k)); ctx.lineWidth = Math.max(1.5, s * 0.14);
      ctx.beginPath(); ctx.arc(x, y, s * (0.6 + 2.2 * eOut(k)), 0, TAU); ctx.stroke();
    }
  }
  function popX2(ctx, x, y, a, px, red) {
    if (a < 0 || a > 1.4) return;
    const s = a < 0.18 ? eOut(a / 0.18) * 1.3 : a < 0.32 ? lerp(1.3, 1, (a - 0.18) / 0.14) : 1;
    const rise = FRAME.h < 260 ? 0.15 : red ? 0.5 : 1;   // small frames: pop in place, under the callouts
    const al = a > 1.0 ? 1 - (a - 1.0) / 0.4 : 1, yy = y - px * 0.9 - rise * px * 0.9 * eOut(a / 1.4);
    ctx.save(); ctx.translate(x, yy); ctx.scale(s, s);
    sparkle(ctx, 0, 0, px * 1.15, 0.35 * al, '#ffd23f');
    label(ctx, 'x2', 0, 0, px * 1.25, '#ffd23f', 'center', al, 700);
    label(ctx, 'WEAK SPOT', 0, px * 0.95, Math.max(12, px * 0.5), '#fff0c4', 'center', al, 700);
    ctx.restore();
  }
  function popNum(ctx, x, y, a, txt, px, col) {
    if (a < 0 || a > 1.1) return;
    const al = a > 0.75 ? 1 - (a - 0.75) / 0.35 : 1;
    label(ctx, txt, x, y - px * 0.6 - px * 1.2 * eOut(a / 1.1), px, col || '#eaf0ff', 'center', al, 700);
  }
  // Attack names and summons go to the roster's shared top-right callout (drawn after the
  // frame, unshaken); in-world words (WINGLING DOWN, SUPPLY DROP...) stay where they happen.
  const KIT_CALL = {
    BROADSIDE: ['every landing spot is marked first'], 'CARPET BOMB': ['drive out of the red strip'],
    THUNDERCLAP: ['it lands hard on the citadel'], 'CHAIN LIGHTNING': ['spread out to break the chain'],
    RAILSTORM: ['keep driving: the pods lock on to you'], WINGLINGS: ['shoot them for supply crates', 1],
  };
  function callout(ctx, txt, x, y, a, px, red) {
    if (a < 0 || a > 1.5) return;
    if (FRAME.kit && KIT_CALL[txt]) {
      const al = a < 0.15 ? a / 0.15 : a > 1.15 ? 1 - (a - 1.15) / 0.35 : 1;
      FRAME.calls.push({ text: txt, sub: KIT_CALL[txt][0], a: al, kind: KIT_CALL[txt][1] ? 'info' : 'attack' });
      return;
    }
    if (FRAME.h < 260) y -= 16;                      // small frames: clear the hit pops
    y = Math.max(y, FRAME.minY + px * 0.62);         // never under the level tag
    const al = a < 0.15 ? a / 0.15 : a > 1.15 ? 1 - (a - 1.15) / 0.35 : 1;
    const s = red ? 1 : (a < 0.15 ? lerp(0.8, 1.06, a / 0.15) : a < 0.3 ? lerp(1.06, 1, (a - 0.15) / 0.15) : 1);
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    label(ctx, txt, 0, 0, px, '#ffd23f', 'center', al, 700);
    ctx.restore();
  }
  // the game's own supply crate (drawCrates): pine box, straps, brackets, ammo
  // stencil, kind tag; a parachute while it floats down. uc = 261 x zoom.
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
      ctx.beginPath(); ctx.moveTo(x - cw, cy2 + ch); ctx.lineTo(x - uc * 0.8, by - uc);
      ctx.moveTo(x + cw, cy2 + ch); ctx.lineTo(x + uc * 0.8, by - uc); ctx.moveTo(x, cy2 + ch * 0.8); ctx.lineTo(x, by - uc); ctx.stroke();
    }
    ctx.fillStyle = '#c9a468'; ctx.fillRect(bx0, by0, bw, bh);
    ctx.fillStyle = '#b28c50'; ctx.fillRect(bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e'; for (let k = 1; k <= 2; k++) ctx.fillRect(bx0, by0 + (bh / 3) * k, bw, Math.max(1, uc * 0.07));
    ctx.fillStyle = '#4c3b22'; ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, uc * 0.2), bh); ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, uc * 0.2), bh);
    ctx.fillStyle = '#7a828c';
    for (const q of [[0, 0], [1, 0], [0, 1], [1, 1]]) ctx.fillRect(bx0 + q[0] * (bw - uc * 0.34), by0 + q[1] * (bh - uc * 0.34), uc * 0.34, uc * 0.34);
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    const gx = x - bw * 0.06, gy2 = by0 + bh * 0.44, gr = uc * 0.5;
    for (let k = -1; k <= 1; k++) {
      const cx2 = gx + k * gr * 0.6;
      ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr);
      ctx.beginPath(); ctx.moveTo(cx2 - gr * 0.15, gy2 - gr * 0.25); ctx.lineTo(cx2, gy2 - gr * 0.72); ctx.lineTo(cx2 + gr * 0.15, gy2 - gr * 0.25); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(bx0, by0 + bh - Math.max(2, uc * 0.34), bw, Math.max(2, uc * 0.34));
    ctx.restore();
  }
  // summon portal: a ring of lightning that opens and pours out a wingling
  function portal(ctx, x, y, R, k, t, red) {
    if (k <= 0 || k >= 1) return;
    const o = Math.sin(Math.PI * k), rr = R * (0.3 + 0.7 * eOut(k * 1.6));
    glow(ctx, x, y, rr * 1.6, '#ffd23f', 0.4 * o);
    ctx.strokeStyle = rgba('#ffe98a', 0.85 * o); ctx.lineWidth = Math.max(1.5, R * 0.08);
    ctx.beginPath(); ctx.ellipse(x, y, rr * 0.55, rr, 0, 0, TAU); ctx.stroke();
    const b = Math.floor(t * (red ? 3 : 12));
    for (let i = 0; i < 4; i++) {
      const a1 = h2(b, i) * TAU, a2 = a1 + 1 + h2(i, b);
      zap(ctx, x + Math.cos(a1) * rr * 0.55, y + Math.sin(a1) * rr, x + Math.cos(a2) * rr * 0.55, y + Math.sin(a2) * rr, b * 7 + i, Math.max(0.8, R * 0.05), o, 0.5);
    }
  }
  // ======================================================================
  //  SCENES
  // ======================================================================
  const SEAT = ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a'];
  const TI = () => window.WB_TANK_INFO || { heightPerR: 1.59, widthPerR: 2.7 };
  const VIEW_T = { p1: 10, p2: 12, p3: 12, minion: 8, mega: 12, sizes: 6, turn: 7.2, damage: 8, fusion: 7.4 };

  function defaultGround(w, h, view) {
    const base = view === 'minion' || view === 'mega' ? 0.89 : 0.86;
    const mound = view === 'p1' || view === 'p3' ? 0.035 : view === 'p2' ? 0.015 : 0;
    const wav = view === 'sizes' || view === 'minion' ? 0 : 1;
    return (x) => {
      const k = x / w;
      return h * (base - mound * Math.exp(-Math.pow((k - 0.5) / 0.1, 2)) + wav * (0.008 * Math.sin(k * 11 + 0.6) + 0.005 * Math.sin(k * 29 + 2.1)));
    };
  }
  function groundFn(w, h, o, view) {
    const def = defaultGround(w, h, view);
    if (typeof o.ground !== 'function') return def;
    return (x) => {
      let v = +o.ground(clamp(x / w, 0, 1));
      if (!isFinite(v)) return def(x);
      return v > 1.5 ? v : v * h;
    };
  }
  function stage(ctx, w, h) {
    const bands = ['#0a0f1c', '#0c1222', '#0f1629', '#121a30', '#151e37'];
    const bh = h / bands.length;
    for (let i = 0; i < bands.length; i++) { ctx.fillStyle = bands[i]; ctx.fillRect(0, Math.floor(i * bh), w, Math.ceil(bh) + 1); }
  }
  function drawGround(ctx, w, h, G) {
    const layers = [[0, '#323b4f'], [h * 0.012, '#252c3c'], [h * 0.06, '#1b2130'], [h * 0.15, '#141925']];
    for (const [off, col] of layers) {
      ctx.beginPath(); ctx.moveTo(-2, h + 2);
      for (let x = -2; x <= w + 4; x += 4) ctx.lineTo(x, G(x) + off);
      ctx.lineTo(w + 4, h + 2); ctx.closePath(); ctx.fillStyle = col; ctx.fill();
    }
  }

  // ---- tank spacing on the arena's continuous ground (REVISION 2: the Sky Citadel's islands are
  // joined, so there are no gaps and every tank drives and dodges freely). Every tank and every
  // place it drives to stays inside the frame, and parked tanks never overlap (a tank is 2.7 r
  // wide); a move is only clamped at the frame's edges.
  function fitTanks(L) {
    const D = 2.7 * L.r + 4, lo = 1.35 * L.r + 2, hi = L.w - lo;
    const g = L.tanks.slice().sort((a, b) => a.x0 - b.x0);
    const xs = g.map((Tk) => clamp(Tk.x0, lo, hi));
    for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1] + D);
    if (xs.length) xs[xs.length - 1] = Math.min(xs[xs.length - 1], hi);
    for (let i = xs.length - 2; i >= 0; i--) xs[i] = Math.min(xs[i], xs[i + 1] - D);
    g.forEach((Tk, i) => {
      Tk.x0 = Math.max(lo, xs[i]);
      let x = Tk.x0;
      for (const m of Tk.moves) { const dest = clamp(x + m[2], lo, hi); m[2] = dest - x; x = dest; }
    });
  }
  // the arena's standard tank slots (both sides of the boss); flat ground fits them too
  const SLOT = [0.045, 0.125, 0.258, 0.335, 0.665, 0.742, 0.875, 0.955];

  // ---- tanks ------------------------------------------------------------------
  function tk(x01, skin, seat, w, moves, hp) {
    return { x0: x01 * w, skin, accent: SEAT[seat % 4], moves: (moves || []).map((m) => [m[0], m[1], m[2] * w]), hp: hp == null ? 1 : hp };
  }
  function tankX(Tk, lt) { let x = Tk.x0; for (const m of Tk.moves) x += m[2] * sm((lt - m[0]) / (m[1] - m[0])); return x; }
  function tankMoving(Tk, lt) { for (const m of Tk.moves) if (lt > m[0] && lt < m[1]) return Math.sign(m[2]); return 0; }
  function tankFace(L, Tk, x) { return Tk.face || (x < L.bossX ? 1 : -1); }

  function solveShot(L, sh) {
    const Tk = L.tanks[sh.ti], x = tankX(Tk, sh.t0), gy = L.G(x), face = tankFace(L, Tk, x);
    const tilt = window.WB_tankTilt ? window.WB_tankTilt(L.G, x, L.r, 0) : 0;
    const tg = sh.tgt();
    const g = L.grav;
    let aim = 45, mz = { x, y: gy - L.u }, v = [0, 0];
    for (let it = 0; it < 4; it++) {
      if (window.WB_tankMuzzle) mz = window.WB_tankMuzzle(x, gy, L.r, { face, aim, tilt });
      v = [(tg.x - mz.x) / sh.T, (tg.y - mz.y - 0.5 * g * sh.T * sh.T) / sh.T];
      aim = (Math.atan2(-v[1], v[0] * face) * 180) / Math.PI;
    }
    return { p0: [mz.x, mz.y], v, g, aim, tg, face };
  }
  function prepShots(L) {
    L.byTank = {};
    for (const sh of L.shots) {
      sh.sol = solveShot(L, sh);
      (L.byTank[sh.ti] = L.byTank[sh.ti] || []).push(sh);
    }
  }
  function tankAimRecoil(L, ti, lt) {
    const list = L.byTank ? L.byTank[ti] : null, Tk = L.tanks[ti];
    if (!list || !list.length) return { aim: Tk.aim0 || 35, recoil: 0 };
    let next = null, prev = null, dn = 1e9, dp = 1e9;
    for (const sh of list) {
      const until = age(sh.t0, lt, L.T), since = age(lt, sh.t0, L.T);
      if (until < dn) { dn = until; next = sh; }
      if (since < dp) { dp = since; prev = sh; }
    }
    const k = sm(1 - (dn - 0.15) / 1.1);
    return { aim: lerp(prev.sol.aim, next.sol.aim, k), recoil: dp < 0.5 ? 1 - dp / 0.5 : 0, since: dp };
  }
  function drawTanks(ctx, L, lt, extra) {
    const Rr = L.r;
    for (let i = 0; i < L.tanks.length; i++) {
      const Tk = L.tanks[i];
      let x = tankX(Tk, lt);
      const ex = extra ? extra(i, lt) || {} : {};
      x += ex.dx || 0;
      const gy = L.G(x) - (ex.lift || 0);
      const face = tankFace(L, Tk, x);
      const ar = tankAimRecoil(L, i, lt);
      if (ex.aim != null) ar.aim = ex.aim;
      const lean = (ex.lean || 0) + (tankMoving(Tk, lt) ? -0.05 * tankMoving(Tk, lt) * face : 0);
      const tilt = window.WB_tankTilt ? window.WB_tankTilt(L.G, x, Rr, lean) : lean;
      // driving: track dust kicks up behind
      const mv = tankMoving(Tk, lt);
      if (mv) {
        for (let k = 0; k < 3; k++) {
          const c = (lt * 3 + k / 3) % 1;
          blob(ctx, x - mv * Rr * (1.3 + c * 1.6), L.G(x) - Rr * (0.2 + c * 0.6), Rr * (0.25 + 0.4 * c), Rr * (0.2 + 0.3 * c), k + i, 'rgba(140,146,160,' + (0.45 * (1 - c)).toFixed(3) + ')');
        }
      }
      if (window.WB_drawTank) {
        window.WB_drawTank(ctx, x, gy, Rr, { face, skin: Tk.skin, accent: Tk.accent, aim: ar.aim, tilt, hp: ex.hp != null ? ex.hp : Tk.hp, recoil: ar.recoil });
      } else {
        ctx.fillStyle = '#5d7050'; ctx.fillRect(x - Rr * 1.3, gy - Rr * 1.4, Rr * 2.6, Rr * 1.4);
      }
      if (ex.zap) {                                                  // electrified
        const b = Math.floor(lt * (L.red ? 3 : 14));
        for (let k = 0; k < 3; k++) {
          const a1 = h2(b, k + i) * TAU, a2 = a1 + 1.5;
          zap(ctx, x + Math.cos(a1) * Rr * 1.4, gy - Rr * 0.8 + Math.sin(a1) * Rr * 0.7, x + Math.cos(a2) * Rr * 1.4, gy - Rr * 0.8 + Math.sin(a2) * Rr * 0.7, b * 5 + k + i * 13, Math.max(0.8, Rr * 0.07), ex.zap, 0.6);
        }
      }
      if (ar.since != null && ar.since < 0.09 && ex.aim == null) {    // muzzle flash
        const sh = L.byTank[i].reduce((m, s) => (age(lt, s.t0, L.T) < age(lt, m.t0, L.T) ? s : m));
        const p = sh.sol.p0, an = Math.atan2(sh.sol.v[1], sh.sol.v[0]), k = ar.since / 0.09;
        lance(ctx, p[0], p[1], an, Rr * (1.5 - 0.6 * k), Rr * 0.42, [[0, 'rgba(255,240,200,0.95)'], [0.4, 'rgba(255,190,80,0.7)'], [1, 'rgba(255,120,40,0)']]);
      }
    }
  }
  function drawPlayerShells(ctx, L, lt) {
    for (const sh of L.shots) {
      const a = age(lt, sh.t0, L.T), S = sh.sol;
      if (a < sh.T) {
        const pos = (tt) => [S.p0[0] + S.v[0] * tt, S.p0[1] + S.v[1] * tt + 0.5 * S.g * tt * tt];
        for (let k = 5; k >= 1; k--) {                                // fading trail
          const tt = a - k * 0.035; if (tt < 0) continue;
          const p = pos(tt);
          ctx.fillStyle = 'rgba(255,224,170,' + (0.5 * (1 - k / 6)).toFixed(3) + ')';
          const s = Math.max(1.5, L.r * 0.22 * (1 - k / 7));
          ctx.fillRect(p[0] - s / 2, p[1] - s / 2, s, s);
        }
        const p = pos(a), an = Math.atan2(S.v[1] + S.g * a, S.v[0]);
        ordPlayer(ctx, p[0], p[1], an, Math.max(3, L.r * 0.42));
      }
    }
  }
  function drawPlayerHits(ctx, L, lt) {
    for (const sh of L.shots) {
      const a = age(lt, sh.t0, L.T) - sh.T;
      if (a < 0 || a > 1.5 || sh.kind === 'minion') continue;
      // the spark and the pop ride on the (moving) body part that was hit
      const p = L.liveTarget ? L.liveTarget(sh.kind, lt) : sh.sol.tg, weak = sh.kind === 'weak';
      hitSpark(ctx, p.x, p.y, a, Math.max(5, L.u * (weak ? 0.38 : 0.28)), L.red, weak);
      // pops lean out toward the shooter's side, clear of the boss's head and the weapon callouts
      const side = sh.sol.p0[0] < p.x ? -1 : 1, px = Math.max(16, L.u * 0.58);
      if (weak) popX2(ctx, p.x + side * Math.max(L.u * 1.35, px * 2.4), p.y - L.u * 0.2, a, px, L.red);
      else popNum(ctx, p.x + side * L.u * 0.7, p.y - L.u * 0.2, a, '-' + (sh.dmg || 12), Math.max(13, L.u * 0.42), '#eaf0ff');
    }
  }
  function shakeOf(list, lt, T, red) {
    if (red) return 0;
    let s = 0;
    for (const q of list) { const a = age(lt, q[0], T); if (a < q[2]) s = Math.max(s, q[1] * (1 - a / q[2])); }
    return s;
  }

  // ---- HUD (in-frame captions; o.hud === false hides them) ---------------------
  // the level tag's spec for a view (WB_KIT pages)
  function hudSpec(view) {
    const ph = { p1: 1, p2: 2, p3: 3 }[view], B = window.WB_BOSSES.stormwing;
    return ph ? { a: 'PHASE ' + ph, b: B.phases[ph - 1].name.toUpperCase(), sub: B.phases[ph - 1].range + ' health  |  6 players: size M', hp: [0, 0.86, 0.5, 0.22][ph], level: 4 }
      : view === 'minion' ? { a: 'MINION', b: 'WINGLING', sub: 'Phase 2 summon  |  1 hit downs it, drops a supply crate', level: 4 }
      : view === 'turn' ? { a: '3D TURN', b: 'A REAL ROTATION', sub: 'Front 3/4 one way, rear 3/4 back', level: 4 }   // (short: the tag stays clear of the raised wings)
      : view === 'damage' ? { a: 'DAMAGE', b: 'FOUR STAGES', sub: 'Each stage on its own parts; smoke stays thin', level: 4 }
      : { a: 'MEGA FORM', b: 'TEMPEST STORMWING', sub: '15+ players  |  STORMWING suited up in its own hardware', level: 4, mega: true };
  }
  function hudFont(h) { return clamp(h * 0.038, 12, 17); }
  function hudTag(ctx, w, h, mega) {
    const fs = hudFont(h), x = Math.max(10, w * 0.016), y = Math.max(10, h * 0.03);
    ctx.save();
    ctx.font = font(fs * 1.05, 700);
    const name = mega ? 'TEMPEST STORMWING' : 'STORMWING';
    const nw = ctx.measureText(name).width;
    const bw = fs * 3.3, bh = fs * 1.35;
    ctx.fillStyle = 'rgba(10,13,22,0.72)';
    ctx.fillRect(x - 6, y - 4, bw + nw + fs * 0.8 + fs * 6.6 + 12, bh + 8);
    ctx.fillStyle = mega ? '#b06bff' : '#ff3b30';
    ctx.fillRect(x, y, bw, bh);
    label(ctx, mega ? 'MEGA' : 'LVL 4', x + bw / 2, y + bh / 2 + 1, fs, '#f6f2ff', 'center', 1, 700);
    label(ctx, name, x + bw + fs * 0.5, y + bh / 2 + 1, fs * 1.05, '#eaf0ff', 'left', 1, 700);
    const px0 = x + bw + fs * 0.8 + nw + fs * 0.4;
    for (let k = 0; k < 5; k++) {
      const cx = px0 + k * fs * 0.78 + fs * 0.3, cy = y + bh / 2, r = fs * 0.3;
      poly(ctx, k < 4 ? '#ff3b30' : 'rgba(255,255,255,0.18)', [cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy]);
    }
    label(ctx, 'EXTREME', px0 + 5 * fs * 0.78 + fs * 0.5, y + bh / 2 + 1, fs * 0.9, '#ff8a80', 'left', 1, 700);
    ctx.restore();
  }
  function hudCaption(ctx, w, h, variants) {
    const fs = hudFont(h);
    ctx.save(); ctx.font = font(fs, 700);
    let txt = variants[variants.length - 1];
    for (const v of variants) if (ctx.measureText(v).width < w - 40) { txt = v; break; }
    const tw = ctx.measureText(txt).width, x = Math.max(10, w * 0.016), y = h - Math.max(10, h * 0.03) - fs * 1.4;
    ctx.fillStyle = 'rgba(10,13,22,0.72)'; ctx.fillRect(x - 6, y - 3, tw + 12, fs * 1.4 + 6);
    label(ctx, txt, x, y + fs * 0.7 + 1, fs, '#eaf0ff', 'left', 1, 700);
    ctx.restore();
  }


  // ======================================================================
  //  FUSION -- STORMWING suits up into TEMPEST STORMWING. 6.0 s, a PURE FUNCTION OF
  //  TIME (no state, no Math.random), so every player sees the same frame.
  //
  //  STORYBOARD  (beat | time | what moves where, through what depth | why)
  //  1 THE CALL       0.00-0.80  Firing pauses, killcam letterbox bars slide in. STORMWING
  //                   (size L, 15+ players) rears back, throws its wings up and fires a
  //                   lightning beacon from its horns straight up into the storm while it
  //                   turns from its 3/4 fight view to face us. The camera dollies in and
  //                   starts a slow orbit to the right (the arena slides less: parallax).
  //                   WHY: it summons its own war hardware; the beacon is the call.
  //  2 ENGINES        0.78-1.72  Two jet-engine pods drop out of the storm. The far one comes
  //                   from high behind the boss (tiny in the distance, growing as it arcs
  //                   down behind the body); the near one sweeps in low across the
  //                   foreground (huge, in front of the body, its shadow crossing the boss
  //                   and the islands). Both tumble end over end (intake rings, nozzle
  //                   barrels and pylons show their sides), roll level, then slide in from
  //                   outboard-below onto the glowing hip sockets. STORMWING tucks its legs
  //                   up to clear them and dips as each clamps. Its hip SOCKET HATCHES swing open
  //                   0.25 s before each engine launches (hazard-striped insides show), the
  //                   engine slides home between them and they snap shut on its pylons as
  //                   clamp jaws (bolts screw in, sparks, heat glow, steam). Then the engines light.
  //                   WHY: engines first -- they carry the weight of everything after.
  //  3 WING SECTIONS  1.40-2.34  STORMWING throws its wings wide (arms out). The outer
  //                   turbine sections arrive edge-first: the far one from high behind the
  //                   far wing (passing behind the body), the near one from the front-left,
  //                   big and close to us. Each spins to line up with its forearm and slides
  //                   out along it onto the wrist; its ducted fan spins up.
  //                   WHY: the wings must be spread to take the sections on.
  //  4 ARMOUR         2.02-2.90  Four armoured sleeves fall from above in a cascade, far side
  //                   first. The shoulder plates swing up on their hinges to make room; each
  //                   sleeve arrives open, rolls round its wing arm (it wraps the bone) and
  //                   clamps, and the shoulder plate slams down over it. The head turns to
  //                   watch the near wing, then the far wing;
  //                   the wings stay locked out.  WHY: armour for the arms now carrying the
  //                   heavy sections.
  //  5 CANNON PODS    2.68-3.52  Two cannon pods rise from below, tumbling (barrels, drums and
  //                   yokes show their sides): the far one from behind-right, the near one
  //                   low and big in front. Their hardpoint hatches open under the shoulders,
  //                   the pods slide up between them and the hatches clamp shut; the head
  //                   dips to look at them.  WHY: the new weapon (RAILSTORM).
  //  6 STABILISER     3.18-3.92  The tail curls up and back to meet a tri-fin stabiliser that
  //                   arcs in from far behind, rolling; it slides along the tail axis onto
  //                   the tip and locks; the tail whips once.  WHY: balance for the new
  //                   weight up front.
  //  7 CORE SHIELD    3.62-4.40  STORMWING arches back and throws its chest out (roar). Two
  //                   shield rings spin in like saw blades -- the far one from behind, the
  //                   near one straight from the camera, big, shrinking onto the chest -- and
  //                   seat round the turbine on each flank; their stator leaves fold shut
  //                   round it, leaving the core (the weak spot) open.  WHY: the last piece
  //                   guards its heart, so the weak spot is still there to aim at.
  //  8 POWER SURGE    4.40-5.40  Every seam lights, arcs race between the new parts; STORMWING
  //                   grows from size L to the mega form (2x S) while the camera pulls back
  //                   to keep it framed; one soft gold flash (never white) at the peak; a
  //                   shock ring rolls over the islands and the tanks rock back.
  //  9 REVEAL         5.40-6.00  It roars, wings spread full, the cannon pods swing level; the
  //                   name card (MEGA badge + TEMPEST STORMWING) slides up; the letterbox
  //                   slides out and the camera settles back to the fight view.
  //  CAMERA: dollies in on the call with a slow orbit to the right (camYaw, a real turn of the
  //  3D camera; the arena planes parallax by depth through WB_ARENA_CAM); from 1.5 s it lets the
  //  tanks go and pushes in on the boss alone (always keeping its island under it) while the
  //  parts lock on; from 3.6 s it eases back to the framing that will hold the GROWN mega and
  //  holds there, so the growth reads against the islands; it returns to the fight view over
  //  the reveal. Shake overscans so no frame edge ever shows.
  //  Tanks on both sides stop firing at 0.0 (their guns dip at 0.8), rock at the surge and
  //  raise their guns at the reveal. Reduced motion: the same beats and timing, no shake, no
  //  flash, the camera holds the fight view (no dolly or orbit), parts glide in on gentle
  //  curves without tumbling (fading in), and the growth SWITCHES INSTANTLY from size L to the
  //  mega form at its beat (GROW_SNAP, the surge's peak as the shock ring rolls out): never
  //  both sizes on screen at once (owner, 2026-10-16).
  // ======================================================================
  const FUSE_T = 6;
  const GROW_SNAP = 4.9;                      // Reduced motion: the instant size switch
  // flights: world start (frame units round the boss's ground point; +x right, -y up, +z toward
  // us), a swing (the first bezier handle, so each path curves through depth), launch and lock
  // The boss faces left during the fusion, so its -z side is the one toward us: "near" parts
  // (sgn -1) come in from the camera side, "far" parts (sgn +1) from behind.
  const FUSE = [
    { id: 'engine', sgn: 1, t0: 0.78, t1: 1.58, from: [-420, -320, -640], swing: [220, 260, 160] },
    { id: 'engine', sgn: -1, t0: 0.9, t1: 1.72, from: [460, 170, 330], swing: [-140, 60, -70] },
    { id: 'wingx', sgn: 1, t0: 1.4, t1: 2.22, from: [-320, -560, -620], swing: [100, 80, 200] },
    { id: 'wingx', sgn: -1, t0: 1.5, t1: 2.34, from: [500, -380, 320], swing: [-160, -40, -80] },
    { id: 'armU', sgn: 1, t0: 2.02, t1: 2.62, from: [-60, -500, -280], swing: [0, 140, 40] },
    { id: 'armF', sgn: 1, t0: 2.1, t1: 2.72, from: [-170, -540, -240], swing: [0, 140, 40] },
    { id: 'armU', sgn: -1, t0: 2.2, t1: 2.8, from: [80, -520, 240], swing: [0, 140, -40] },
    { id: 'armF', sgn: -1, t0: 2.3, t1: 2.9, from: [-10, -560, 280], swing: [0, 140, -40] },
    { id: 'pod', sgn: 1, t0: 2.68, t1: 3.4, from: [-500, 340, -500], swing: [150, -90, 170] },
    { id: 'pod', sgn: -1, t0: 2.8, t1: 3.52, from: [380, 400, 310], swing: [-120, -210, -60] },
    { id: 'stab', sgn: 0, t0: 3.18, t1: 3.92, from: [640, -380, -440], swing: [-170, 170, 110] },
    { id: 'shield', sgn: 1, t0: 3.62, t1: 4.26, from: [-380, -90, -660], swing: [130, 60, 210] },
    { id: 'shield', sgn: -1, t0: 3.74, t1: 4.4, from: [-150, -190, 340], swing: [60, 80, -80] },
  ];

  const fuseOf = (id, sgn) => FUSE.find((f) => f.id === id && f.sgn === sgn);
  // a socket's hatches: shut and hidden until the socket lights (0.25 s before the part
  // launches), swing wide open, then snap shut round the part as it locks (the clamp), with a
  // small rebound; null = not drawn
  function hatchAt(F, ft, red) {
    const a = ft - (F.t0 - 0.25);
    if (a < 0) return null;
    const open = 2.0 * sm(a / 0.3), b = ft - F.t1;
    if (b < 0) return open;
    const k = sm(b / (red ? 0.2 : 0.09)), reb = red ? 0 : 0.22 * Math.sin(c01((b - 0.09) / 0.3) * Math.PI) * (1 - c01((b - 0.09) / 0.3));
    return lerp(open, 0.62, k) + reb;
  }
  // the shoulder plates lift to take the wing-arm armour, then slam down on it
  function paulLiftAt(F, ft, red) {
    const up = 0.9 * sm((ft - F.t0 + 0.2) / 0.35), b = ft - F.t1;
    if (b < 0) return up;
    return up * (1 - sm(b / (red ? 0.2 : 0.08))) + (red ? 0 : 0.12 * Math.sin(c01((b - 0.08) / 0.28) * Math.PI));
  }
  const fprog = (F, ft) => (ft < F.t0 ? -1 : c01((ft - F.t0) / (F.t1 - F.t0)));
  // the brace kick after each lock (0..1..0 over 0.45 s)
  const kickAt = (ft, t1) => { const a = ft - t1; return a < 0 || a > 0.45 ? 0 : Math.sin((a / 0.45) * Math.PI) * (1 - a / 0.45); };
  // the boss's pose and the camera, as functions of the fusion clock
  function fuseState(ft, red) {
    const S = {};
    // the growth: a smooth 0.85 s swell; Reduced motion switches instantly at GROW_SNAP
    const grow = red ? (ft >= GROW_SNAP ? 1 : 0) : sm((ft - 4.45) / 0.85);
    S.grow = grow;
    const call = sm(ft / 0.35) * (1 - sm((ft - 0.62) / 0.3));
    let pitch = 0.26 * call, alt = 0.72 + 0.25 * sm(ft / 0.8), headAim = -0.32 * call, headYaw = 0, jaw = 0.12 + 0.62 * call, charge = call;
    let act = ft < 0.78 && ft >= 0 ? 'special' : 'idle';
    const legTuck = sm((ft - 0.72) / 0.45);
    let spread = sm((ft - 1.22) / 0.4) * (1 - 0.5 * sm((ft - 3.0) / 0.4));
    let tailCurl = 0, neckBend = 0;
    // armour: the head watches the near wing, then the far wing
    headYaw += 0.55 * sm((ft - 2.12) / 0.3) * (1 - sm((ft - 2.55) / 0.25)) - 0.45 * sm((ft - 2.6) / 0.25) * (1 - sm((ft - 2.95) / 0.25));
    // pods: looks down at them
    headAim += 0.36 * sm((ft - 2.75) / 0.3) * (1 - sm((ft - 3.45) / 0.3));
    // stabiliser: the tail curls up to meet it, then whips
    tailCurl = 1.25 * sm((ft - 3.2) / 0.35) * (1 - sm((ft - 3.95) / 0.3)) - 0.5 * Math.sin(c01((ft - 3.95) / 0.5) * Math.PI);
    // core shield: arches back, chest out, roars
    const arch = sm((ft - 3.62) / 0.3) * (1 - sm((ft - 4.45) / 0.3));
    pitch += 0.3 * arch; neckBend -= 0.3 * arch; jaw = Math.max(jaw, 0.1 + 0.62 * arch);
    // surge
    const surge = sm((ft - 4.4) / 0.2) * (1 - sm((ft - 5.3) / 0.2));
    if (surge > 0.5) act = 'special';
    charge = Math.max(charge, surge);
    spread = Math.max(spread, 0.7 * surge);
    if (!red) pitch += 0.015 * surge * Math.sin(ft * 19);          // the body strains (a slow quiver)
    // reveal: roar, wings full, then settle into the mega's idle
    const rev = sm((ft - 5.35) / 0.3) * (1 - sm((ft - 6.1) / 0.6));
    spread = Math.max(spread, rev);
    jaw = Math.max(jaw, 0.75 * sm((ft - 5.4) / 0.2) * (1 - sm((ft - 5.95) / 0.3)));
    headAim -= 0.12 * rev;
    if (ft > 5.5) spread = lerp(spread, 0.2, sm((ft - 6.0) / 0.6));
    // brace on every lock
    for (const F of FUSE) { const k = kickAt(ft, F.t1) * (red ? 0.4 : 1); pitch += 0.06 * k; alt -= 0.09 * k; }
    const paulLift = [paulLiftAt(fuseOf('armU', 1), ft, red), paulLiftAt(fuseOf('armU', -1), ft, red)];
    S.pose = { paulLift, act, pitch, alt: lerp(alt, lerp(0.55, 0.32, sm((ft - 5.4) / 0.8)), grow), headAim, headYaw, jaw, charge, spread, beat: lerp(1, 0.2, Math.max(spread * (1 - rev), 0)), legTuck, tailCurl, neckBend, sizeK: lerp(1.3, 2, grow) };
    // yaw: from the 3/4 fight view round to face us, held, then back for the fight
    // (it turns to face us so both wings read as it spreads them; pivots back to a deep 3/4
    // for the pods and the core shield on its near flank; back to the fight view at the end)
    const y0 = Math.PI - Y34, y1 = Math.PI / 2 + 0.28, y2 = Math.PI - 0.62;
    let yaw = lerp(y0, y1, sm((ft - 0.05) / 0.85));
    yaw = lerp(yaw, y2, sm((ft - 2.62) / 0.75));
    S.yaw = lerp(yaw, y0, sm((ft - 5.35) / 0.65));
    // camera: dolly in, a slow orbit, pull back for the growth, settle
    const zin = sm(ft / 0.95) * (1 - sm((ft - 4.4) / 0.75));
    // (the target; the framing below only lets it in as close as the figure still fits)
    // (Reduced motion: the camera holds the fight view -- no dolly, no orbit, no shake)
    S.zoom = red ? 1 : 1 + 0.6 * zin + 0.45 * sm((ft - 0.9) / 0.7) * (1 - sm((ft - 3.8) / 0.5)) - 0.06 * sm((ft - 4.5) / 0.6) * (1 - sm((ft - 5.4) / 0.6));
    S.camYaw = red ? 0 : (-0.06 + 0.24 * sm((ft - 0.5) / 4.6)) * (1 - sm((ft - 5.3) / 0.7));
    S.D = red ? D3 : lerp(D3, 430, zin);
    S.elev = red ? ELEV : ELEV + 0.06 * sm((ft - 0.4) / 1.6) * (1 - sm((ft - 5.2) / 0.8));
    S.bars = fuseBarsK(ft);
    S.card = sm((ft - 5.25) / 0.3) * (1 - sm((ft - 6.55) / 0.3));
    return S;
  }
  // flights in world space: a bezier through depth, spinning to line up, docking slowly
  function flyM(C, F, Ms, ft, red) {
    const D = MEGA_PARTS[F.id], u = fprog(F, ft), s = F.sgn || 1;
    const Wsock = mm(C.Rf, Ms), P3 = mPos(Wsock);
    const ins = nrm3(dr3(Wsock, sideV(D.ins, F.id, s)));
    const P2 = add3(P3, scl3(ins, D.dist));
    let P0 = F.from, P1 = add3(F.from, F.swing);
    if (red) { P0 = add3(P2, scl3(sub3(F.from, P2), 0.32)); P1 = lerp3(P0, P2, 0.4); }
    const pos = (uu) => {
      const e = red ? sm(uu) : 1 - Math.pow(1 - c01(uu), 2.3), q = 1 - e;
      return add3(add3(scl3(P0, q * q * q), scl3(P1, 3 * q * q * e)), add3(scl3(P2, 3 * q * e * e), scl3(P3, e * e * e)));
    };
    const th = red ? 0 : D.spin * Math.PI * Math.pow(1 - sm(u), 1.4);
    const Mw = mm(mT3(...pos(u)), mm(rotOnly(Wsock), mAxis(D.axis, th)));
    return { M: mm(mInv(C.Rf), Mw), dock: u >= 0.93, pos, u, Wsock, ins };
  }

  // ---- the stage for the fusion (cached per frame size) ----------------------------------
  const FCACHE = new Map();
  function fuseLayout(w, h, o) {
    const key = Math.round(w) + '|' + Math.round(h) + '|' + (o.ground ? 'g' : '');
    let L = FCACHE.get(key);
    if (L && L._g === o.ground) return L;
    const G = groundFn(w, h, o, 'p1');
    const make = (u) => {
      const L = { w, h, G, u, r: u / TI().heightPerR, bossX: w * 0.5, grav: h * 1.7, _g: o.ground };
      L.tanks = [tk(SLOT[0], 'olive', 0, w, [], 0.8), tk(SLOT[1], 'desert', 1, w, [], 0.7), tk(SLOT[2], 'jungle', 2, w, [], 0.9),
        tk(SLOT[5], 'midnight', 3, w, [], 0.6), tk(SLOT[6], 'arctic', 0, w, [], 0.85), tk(SLOT[7], 'gold', 1, w, [], 0.75)];
      fitTanks(L);
      L.gyB = Math.min(L.G(L.bossX), h * 0.9);
      return L;
    };
    // the scene's scale: at the end the camera is back at the fight view (zoom 1), so the whole
    // mega form -- wings and outer sections included -- must fit the frame then, and during the
    // reveal (5.3-6.0 s, camera already back at the fight view) it must clear the letterbox bars.
    // REVISION 2: the mega is 8.0 tank heights and its beating wings reach about 17 above its
    // ground point, so the camera eases out (a smaller u) until it fits: never cropped. Sampled
    // every 0.05 s through the reveal and the held mega, in both motion modes (Reduced motion
    // beats its wings slower, so its wing tips peak at other moments).
    L = make(tankU(w, h));
    {
      let k = 1;
      const mg = Math.max(4, h * 0.01);
      for (const red of [false, true]) for (let ft = 5.3; ft <= 6.85; ft += 0.05) {
        const box = [1e9, 1e9, -1e9, -1e9], S = fuseState(ft, red);
        figBox(L, S, ft, box, red);
        const top = h * 0.105 * eOut(S.bars) + mg;
        k = Math.min(k, (L.gyB - top) / Math.max(1, L.gyB - box[1]), (L.bossX - mg) / Math.max(1, L.bossX - box[0]), (w - mg - L.bossX) / Math.max(1, box[2] - L.bossX));
      }
      if (k < 1) L = make(L.u * k * 0.995);
    }
    if (FCACHE.size > 12) FCACHE.clear();
    FCACHE.set(key, L);
    return L;
  }
  let LAYER = null;
  function layerFor(ctx) {
    try {
      const cv = ctx.canvas, W = cv.width, H = cv.height;
      if (!LAYER) LAYER = document.createElement('canvas');
      if (LAYER.width !== W || LAYER.height !== H) { LAYER.width = W; LAYER.height = H; }
      const g = LAYER.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H);
      g.setTransform(ctx.getTransform());
      return g;
    } catch (e) { return null; }
  }
  // the fusion frame. ft = fusion clock (s); < 0 = the fight just before, > 6 = the mega after
  function fusionFrame(ctx, w, h, ft, o) {
    o = o || {};
    const red = !!o.reduced, L = fuseLayout(w, h, o), u = L.u, S = fuseState(ft, red);
    // (P9) game mode: the arena's own camera always; drawPlay gets the camera and the base the backdrop was handed
    const game = o.game === true;
    let playBase = null, playCam = null;
    const absT = ft + 40;
    // camera framing: the dolly brings the boss (and the nearest tanks) into the middle of the
    // letterboxed frame; while the parts lock on (1.5-3.9 s) it lets the tanks go and pushes in
    // close on the boss alone, then pulls back to boss + tanks for the growth. It never lets the
    // wings leave the frame (as the boss grows the camera backs off); the arena behind moves
    // less (parallax). The box is sampled at five nearby times so the framing glides instead of
    // following every wing beat.
    const tankW = (fq) => 1 - sm((fq - 0.8) / 0.7) * (1 - sm((fq - 3.6) / 0.6));
    const frameAt = (fq) => {
      const bb = [1e9, 1e9, -1e9, -1e9];
      for (const dt of [-0.6, -0.3, 0, 0.3, 0.6]) figBox(L, fuseState(fq + dt, red), fq + dt, bb, red);
      const xi = [tankX(L.tanks[2], 0), tankX(L.tanks[3], 0)], tw = tankW(fq);
      // (the boss's own island always stays in shot under it: it grounds the close-ups, and over
      // the Sky Citadel it keeps the citadel -- a far parallax plane -- standing on its island)
      const box = [bb[0], lerp(bb[1], Math.min(bb[1], L.G(xi[0]) - u * 1.1), tw), bb[2], Math.max(lerp(bb[3], Math.max(bb[3], L.G(xi[0]) + 4, L.G(xi[1]) + 4), tw), L.gyB + h * 0.05)];
      const bH = h * 0.105 * eOut(fuseState(fq, red).bars), tp = bH + h * 0.03, bt = h - bH - h * 0.02;
      return { box, top: tp, bot: bt, zfit: Math.min((bt - tp) / Math.max(1, box[3] - box[1]), (w * 0.94) / Math.max(1, box[2] - box[0])) };
    };
    const FA = frameAt(ft), box = FA.box, top = FA.top, bot = FA.bot;
    let Z = Math.min(S.zoom, FA.zfit);
    // the growth: hold the pre-surge framing while the mega still fits, so it visibly grows
    // against the islands and the tanks before the camera has to back off
    // (the camera settles, 3.6-4.3 s, on the framing that will still hold the GROWN mega, then
    // stays put while it grows, so the growth reads against the islands and the tanks)
    const p0 = red ? 3.1 : 3.6, pd = red ? 1.2 : 0.7;
    if (ft > p0) {
      const key = 'pre' + (red ? 'r' : '');
      if (!L[key]) { let z = fuseState(4.45, red).zoom; for (const fq of [4.45, 4.8, 5.1, 5.4]) z = Math.min(z, frameAt(fq).zfit); L[key] = z; }
      Z = lerp(Z, Math.min(L[key], FA.zfit), sm((ft - p0) / pd));
    }
    Z = clamp(Z, 0.55, 2.3);
    const cf = sm(ft / 0.9);
    // The camera is the ARENA's own camera (arenas.js WB_ARENA_CAM: zoom >= 1, a frame-fraction
    // centre, clamped so the play plane always covers the frame): the islands, the tanks and the
    // boss share its play-plane transform, while the far planes parallax less. A page that passes
    // o.arenaCam = true forwards info.cam to the arena's draw for that parallax; otherwise the
    // whole backdrop takes the play-plane transform (still aligned, just without the parallax).
    const Fx = (box[0] + box[2]) / 2, Fy = (box[1] + box[3]) / 2;
    // in at the start, back out to the fight view (zoom 1, centred) over the reveal
    const back = sm((ft - 5.35) / 0.75);
    const zc = Math.max(1, lerp(lerp(1, Z, cf), 1, back));
    const Sx = w / 2 - S.camYaw * w * 0.25, Sy = (top + bot) / 2;
    const cam = camClampF({ x: lerp(0.5, (Fx - (Sx - w / 2) / zc) / w, cf * (1 - back)), y: lerp(0.5, (Fy - (Sy - h / 2) / zc) / h, cf * (1 - back)), z: zc });
    const Tc = camXfF(cam, w, h, 1);
    const shake = red ? 0 : FUSE.reduce((m, F) => Math.max(m, kickAt(ft, F.t1) * 1.6), 0) + (ft > 4.9 && ft < 5.4 ? 3 * (1 - (ft - 4.9) / 0.5) : 0);
    const sx = shake * Math.sin(ft * 36), sy = shake * 0.7 * Math.cos(ft * 28);
    // the shake overscans a hair (scaled about the centre) so the frame's edges never show
    const ssc = 1 + (2.4 * shake) / Math.min(w, h);
    const shk = (c) => { if (shake > 0.01) { c.translate(w / 2 + sx, h / 2 + sy); c.scale(ssc, ssc); c.translate(-w / 2, -h / 2); } };
    ctx.save();
    ctx.fillStyle = '#0a0f1c'; ctx.fillRect(0, 0, w, h);
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    // 1. the arena
    {
      ctx.save();
      if (typeof o.backdrop === 'function' && (o.arenaCam || game)) {
        // the shake's overscan goes into the arena camera's zoom (the same scale about the frame's
        // centre), so the arena always paints at the page's own pixel ratio and its layer caches
        // never rebuild mid-shake
        if (shake > 0.01) ctx.translate(sx, sy);
        const bc = shake > 0.01 ? camClampF({ x: cam.x, y: cam.y, z: cam.z * ssc }) : cam;
        if (game) { playBase = ctx.getTransform(); playCam = bc; }
        o.backdrop(ctx, w, h, absT, { cam: bc, view: 'fusion', reduced: red });
      } else {
        shk(ctx); ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]);
        if (typeof o.backdrop === 'function') o.backdrop(ctx, w, h, absT, { view: 'fusion', reduced: red });
        else { stage(ctx, w, h); drawGround(ctx, w, h, L.G); }
      }
      ctx.restore();
    }
    // 2. the play plane (islands, tanks, the boss): the camera's k = 1 transform; the orbit is a
    //    real 3D turn of the 3D camera
    ctx.save();
    shk(ctx); ctx.transform(Tc[0], 0, 0, Tc[0], Tc[1], Tc[2]);
    const baseS = { t: absT, x: L.bossX, groundY: L.gyB, u, size: 'L', phase: 2, hp: 1, reduced: red, yaw: S.yaw, camYaw: S.camYaw, camD: S.D, elev: S.elev };
    const tankAim = (i, tq) => {
      tq = tq == null ? ft : tq;
      const Tk = L.tanks[i], x = tankX(Tk, 0), face = tankFace(L, Tk, x);
      const tgx = L.bossX, tgy = L.gyB - u * BOSS_S * (1 + 0.6 * S.grow);
      const fightAim = (Math.atan2(L.G(x) - u - tgy, (tgx - x) * face) * 180) / Math.PI + 14;
      return lerp(lerp(fightAim, 14 + i * 3, sm((tq - 0.8) / 0.6)), fightAim + 10, sm((tq - 5.4) / 0.5));
    };
    // ground shadows (boss + flying parts) are laid first, then the tanks
    const render = (sizeBlend, alpha, flyDraw) => {
      const pose = Object.assign({}, S.pose);
      if (sizeBlend != null) { pose.sizeK = sizeBlend; }
      const s = Object.assign({}, baseS, pose);
      const R = rig(s);
      const C = bossCam(R, s);
      return { R, C, s };
    };
    // one pass at the pose's own size (Reduced motion switches size in one frame: no crossfade)
    const passes = [[S.pose.sizeK, 1]];
    const fr = [];
    for (const [k, al] of passes) {
      const P = render(k, al);
      const R = P.R, C = P.C, Ls = List(C), wing = {}, out = [];
      R.podAim = 0.32 - 0.3 * sm((ft - 5.4) / 0.5) + 0.3 * sm((ft - 6.2) / 0.5);
      const prog = (id, sgn) => fprog(fuseOf(id, sgn), ft);
      const lit = (id, sgn) => { const F = fuseOf(id, sgn); return sm((ft - F.t1 - 0.12) / 0.35); };
      addMega(R, Ls, prog, (id, sgn, Ms) => flyM(C, fuseOf(id, sgn), Ms, ft, red), {
        wingSlot: (sgn, id, item) => { (wing[sgn] = wing[sgn] || []).push({ id, item }); }, out, lit,
        leaves: (sgn) => sm((ft - fuseOf('shield', sgn).t1) / 0.28), ringSpin: (sgn) => (red ? 0 : 1.6 * Math.pow(1 - sm((ft - fuseOf('shield', sgn).t1) / 0.4), 2)),
        hatch: (id, sgn) => hatchAt(fuseOf(id, sgn), ft, red),
      });
      buildBoss(R, Ls, { megaWing: wing, noDamage: true });
      fuseFx(R, Ls, ft, red);
      fr.push({ R, C, Ls, out, al });
    }
    for (const f of fr) shadowFx(ctx, f.C, [0, 0, 0], 46 + 16 * S.grow, 22 + 20 * S.grow, f.R.alt, f.al);
    // shadows of the parts in flight, on the islands
    const main = fr[fr.length - 1];
    for (const fp of main.out) {
      const fm = flyM(main.C, fuseOf(fp.id, fp.fsgn), megaSocket(main.R, fp.id, fp.sgn), ft, red);
      const p = fm.pos(fm.u), hgt = -p[1];
      const k = c01(1 - hgt / 300) * c01((fm.u - 0.05) / 0.2);
      if (k <= 0.01) continue;
      const P = main.C.Pw([p[0] - LKEY[0] * hgt * 0.3, 0, p[2] - LKEY[2] * hgt * 0.3]);
      const rr = Math.max(0.5, 16 * (1 + Math.max(0, hgt) / 160) * main.C.K * P.s);
      ctx.fillStyle = 'rgba(6,8,12,' + (0.22 * k).toFixed(3) + ')';
      ctx.beginPath(); ctx.ellipse(P.x, P.y, rr, rr * 0.28, 0, 0, TAU); ctx.fill();
    }
    // tanks: they stop firing; guns dip, rock at the surge, rise at the reveal
    if (game) {
      // (P9) game mode: no demo tanks and none of the fight's last shots; the game draws its terrain and tanks
      // here instead, under the arena's play-plane transform for the camera the backdrop was handed (the
      // backdrop's base, then WB_ARENA_CAM.xf: the shake's overscan rides in that camera's zoom)
      if (typeof o.drawPlay === 'function') {
        const A = window.WB_ARENA_CAM;
        ctx.save();
        if (playBase && A && A.xf) { const X = A.xf(playCam, w, h, 1); ctx.setTransform(playBase); ctx.transform(X[0], 0, 0, X[0], X[1], X[2]); }
        try { o.drawPlay(ctx, playCam || cam, { w, h, r: L.r }); } catch (e) { if (!o.playErr) o.playErr = e; }
        finally { ctx.restore(); }
      }
    } else drawTanks(ctx, L, 0, (i) => {
      const al = ft - 4.95, x = tankX(L.tanks[i], 0), side = Math.sign(x - L.bossX);
      const lean = al > 0 && al < 0.7 ? (red ? 0.04 : 0.14) * Math.sin(al * 14) * (1 - al / 0.7) * side : 0;
      return { lean, aim: tankAim(i) };
    });
    // the last shots of the fight land just as it pauses (from t = -0.9 to 0.2)
    if (!game) for (const [ti, t0] of [[1, -0.95], [4, -0.8], [2, -0.6]]) {
      const a = ft - t0, T = 0.75;
      if (a < 0 || a > T + 0.7) continue;
      const Tk = L.tanks[ti], x = tankX(Tk, 0), gy = L.G(x), face = tankFace(L, Tk, x);
      const mz = window.WB_tankMuzzle ? window.WB_tankMuzzle(x, gy, L.r, { face, aim: tankAim(ti, t0), tilt: 0 }) : { x, y: gy - u };
      const info = bossInfo(main.R, main.C), tg = info.weak, g = L.grav;
      const v = [(tg.x - mz.x) / T, (tg.y - mz.y - 0.5 * g * T * T) / T];
      if (a < T) {
        const p = [mz.x + v[0] * a, mz.y + v[1] * a + 0.5 * g * a * a];
        ordPlayer(ctx, p[0], p[1], Math.atan2(v[1] + g * a, v[0]), Math.max(3, L.r * 0.42));
        if (a < 0.09) lance(ctx, mz.x, mz.y, Math.atan2(v[1], v[0]), L.r * 1.4, L.r * 0.4, [[0, 'rgba(255,240,200,0.95)'], [0.4, 'rgba(255,190,80,0.7)'], [1, 'rgba(255,120,40,0)']]);
      } else hitSpark(ctx, tg.x, tg.y, a - T, Math.max(5, u * 0.36), red, true);
    }
    // the beacon
    if (ft > 0.18 && ft < 0.95) {
      const info = bossInfo(main.R, main.C), hx = (info.horns[0].x + info.horns[1].x) / 2, hy = Math.min(info.horns[0].y, info.horns[1].y);
      const a = c01((ft - 0.18) / 0.1) * (1 - c01((ft - 0.75) / 0.2));
      const b = Math.floor(ft * (red ? 3 : 10)), ub = u * UB;     // the boss's own beacon: boss-sized
      glow(ctx, hx, hy, ub * 1.6, '#ffd23f', 0.5 * a);
      glow(ctx, hx, -h * 0.05, ub * 4, '#ffd23f', (red ? 0.12 : 0.28) * a);
      zap(ctx, hx, hy, hx + (h2(b, 2) - 0.5) * ub, -h * 0.2, b * 3 + 1, Math.max(1.5, ub * 0.09), a, 0.12, ub * 0.8);
      if (!red) zap(ctx, hx, hy, hx + (h2(b, 5) - 0.5) * ub * 2, -h * 0.2, b * 3 + 2, Math.max(1, ub * 0.05), 0.6 * a, 0.2, ub);
    }
    // 3. parts behind the boss, the boss (with the shadows of the near parts falling on it), parts in front
    const drawFly = (fp, C, R) => {
      const fm = flyM(C, fuseOf(fp.id, fp.fsgn), megaSocket(R, fp.id, fp.sgn), ft, red);
      const fade = red ? sm(fm.u / 0.3) : 1;
      // the trail: a ribbon along the 3D path, thinning and fading behind the part
      const pts = [];
      for (let k = 0; k <= 12; k++) { const uu = fm.u - k * 0.03; if (uu < 0) break; pts.push(C.Pw(fm.pos(uu))); }
      if (pts.length > 2) {
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (let k = 1; k < pts.length; k++) {
          const a = (1 - k / pts.length) * fade, wpx = Math.max(1.2, 11 * C.K * pts[k].s * (1 - k / (pts.length + 1)));
          ctx.strokeStyle = 'rgba(206,218,238,' + (0.34 * a).toFixed(3) + ')'; ctx.lineWidth = wpx * 1.8;
          ctx.beginPath(); ctx.moveTo(pts[k - 1].x, pts[k - 1].y); ctx.lineTo(pts[k].x, pts[k].y); ctx.stroke();
          ctx.strokeStyle = 'rgba(255,214,90,' + (0.32 * a).toFixed(3) + ')'; ctx.lineWidth = Math.max(0.8, wpx * 0.35);
          ctx.beginPath(); ctx.moveTo(pts[k - 1].x, pts[k - 1].y); ctx.lineTo(pts[k].x, pts[k].y); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.save(); ctx.globalAlpha = fade;
      paintList(ctx, { C, items: [fp.item].concat(fp.extras || []) });
      ctx.restore();
    };
    for (const f of fr) {
      const bodyZ = f.C.P([0, f.R.hipY, 0]).z;
      const behind = f.out.filter((fp) => fp.item.z < bodyZ - 4), front = f.out.filter((fp) => fp.item.z >= bodyZ - 4);
      ctx.save(); ctx.globalAlpha = f.al;
      for (const fp of behind) drawFly(fp, f.C, f.R);
      const g = layerFor(ctx);
      if (g) {
        paintList(g, f.Ls);
        // the near parts' shadows on the boss (only where the boss is)
        g.save(); g.globalCompositeOperation = 'source-atop';
        for (const fp of front) {
          const fm = flyM(f.C, fuseOf(fp.id, fp.fsgn), megaSocket(f.R, fp.id, fp.sgn), ft, red), p = fm.pos(fm.u);
          if (p[2] < 6) continue;
          const sp = sub3(p, scl3(LKEY, p[2] / LKEY[2])), P = f.C.Pw(sp), k = c01(1 - (p[2] - 6) / 170) * c01(fm.u / 0.2);
          const rr = 15 * f.C.K * P.s;
          const gr = g.createRadialGradient(P.x, P.y, 0, P.x, P.y, rr * 1.4);
          gr.addColorStop(0, 'rgba(8,10,16,' + (0.42 * k).toFixed(3) + ')'); gr.addColorStop(1, 'rgba(8,10,16,0)');
          g.fillStyle = gr; g.fillRect(P.x - rr * 1.5, P.y - rr * 1.5, rr * 3, rr * 3);
        }
        g.restore();
        ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = f.al; ctx.drawImage(g.canvas, 0, 0); ctx.restore();
      } else paintList(ctx, f.Ls);
      for (const fp of front) drawFly(fp, f.C, f.R);
      ctx.restore();
    }
    // the surge's shock ring on the ground
    {
      const a = (ft - 4.92) / 0.75;
      if (a > 0 && a < 1) {
        const C = main.C;
        for (const [mul, al] of [[1, 0.8], [0.72, 0.5]]) {
          ctx.beginPath();
          for (let i = 0; i <= 24; i++) { const th = (i / 24) * TAU, rr = (30 + 420 * eOut(a)) * mul, P = C.Pw([Math.cos(th) * rr, 0, Math.sin(th) * rr]); i ? ctx.lineTo(P.x, P.y) : ctx.moveTo(P.x, P.y); }
          ctx.strokeStyle = rgba('#ffe7a0', al * (1 - a)); ctx.lineWidth = Math.max(1.5, u * UB * 0.14 * (1 - a)); ctx.stroke();
        }
      }
    }
    ctx.restore();
    // 4. the flash at the peak of the surge (soft gold, never white; none in Reduced motion)
    if (!red) { const a = (ft - 4.95) / 0.32; if (a > 0 && a < 1) { ctx.fillStyle = rgba('#ffe7a6', 0.2 * (1 - a)); ctx.fillRect(0, 0, w, h); } }
    // 5. letterbox and the name card (P9: none in game mode, the game draws its own bars by fusionLetterbox)
    if (!game && o.bars !== false && S.bars > 0.004) fuseBars(ctx, w, h, S.bars, ft, o.card !== false ? S.card : 0);
    if (!game && o.card !== false && S.card > 0.004) fuseCard(ctx, w, h, S.card, ft, red, o.bars !== false ? Math.round(h * 0.105 * eOut(S.bars)) : 0);
    ctx.restore();
    return { state: S, zoom: Z, zfit: FA.zfit };
  }
  function camClampF(cam) {
    const A = window.WB_ARENA_CAM;
    if (A && A.clamp) return A.clamp(cam);
    const z = Math.max(1, +cam.z || 1), m = 0.5 / z;
    return { x: clamp(cam.x, m, 1 - m), y: clamp(cam.y, m, 1 - m), z };
  }
  function camXfF(cam, w, h, k) {
    const A = window.WB_ARENA_CAM;
    if (A && A.xf) return A.xf(cam, w, h, k);
    const z = 1 + (cam.z - 1) * k, cx = w * (0.5 + (cam.x - 0.5) * k), cy = h * (0.5 + (cam.y - 0.5) * k);
    return [z, w / 2 - cx * z, h / 2 - cy * z];
  }
  // the boss's screen box at fusion time ft (no painting): horns, snout, wing and vane tips,
  // the outer wing sections once they are close, feet, tail tip
  function figBox(L, S, ft, box, red) {
    const s = Object.assign({ t: ft + 40, x: L.bossX, groundY: L.gyB, u: L.u, size: 'L', phase: 2, hp: 1, reduced: !!red, yaw: S.yaw, camYaw: S.camYaw, camD: S.D, elev: S.elev }, S.pose);
    boxOf(s, (sgn) => { const F = fuseOf('wingx', sgn), pr = F ? fprog(F, ft) : -1; return pr > 0.7 || ft > 6; }, ft > 4, box);
  }
  // the screen box of a pose (horns, snout, wing and vane tips, outer wing sections, feet, tail)
  function boxOf(s, wingx, stab, box) {
    for (const P of figPts(s, wingx, stab)) { box[0] = Math.min(box[0], P[0]); box[1] = Math.min(box[1], P[1]); box[2] = Math.max(box[2], P[0]); box[3] = Math.max(box[3], P[1]); }
  }
  // the screen points [x, y] that bound a pose (as boxOf)
  function figPts(s, wingx, stab) {
    const R = rig(s), C = bossCam(R, s), pts = [];
    pts.push(ap3(R.Mh, [-22, -24, 7.5]), ap3(R.Mh, [-12, -29, -6.2]), ap3(R.Mh, [38, 0, 0]), R.tail[6]);
    for (const sgn of [1, -1]) {
      const W = sgn > 0 ? R.wingN : R.wingF, P = wingPlane(W, sgn);
      for (const v of W.vanes) pts.push(P.inP(pt(v.root, v.ang, v.len)));
      pts.push(P.Wr3);
      if (wingx(sgn)) {
        const d = nrm3(sub3(P.Wr3, P.E3));
        pts.push(add3(P.Wr3, scl3(d, 105)));
      }
      const Lg = sgn > 0 ? R.legN : R.legF;
      pts.push([Lg.Bl[0], Lg.Bl[1] + 6, sgn * 10]);
    }
    if (stab) { const a = R.tail[5], b = R.tail[6], d = nrm3(sub3(b, a)); pts.push(add3(b, scl3(d, 40)), add3(b, [0, -34, 0])); }
    const out = pts.map((q) => { const P = C.P(q); return [P.x, P.y]; });
    return out;
  }
  // ---- framing (REVISION 2): the camera eases out (a smaller u for the whole scene) until the
  // figure fits. Every figure point of every sample over the loop, scaled by k about the boss's
  // ground point, must stay inside the frame and clear of the level tag; k never drops under
  // kMin (the fight views keep their tanks >= 81% of the fight scale: 26 px at 874 x 402).
  const KMIN_FIGHT = 0.81;
  const fontsIn = () => { try { return document.fonts && document.fonts.status !== 'loaded' ? 0 : 1; } catch (e) { return 1; } };
  const TAGR = new Map();
  function tagRect(w, h, view, o) {
    if (o && o.hud === false) return { x1: -1e9, y1: -1e9 };
    const KIT = window.WB_KIT, key = view + '|' + Math.round(w) + '|' + Math.round(h) + '|' + (KIT ? 1 : 0) + '|' + fontsIn();
    let r = TAGR.get(key);
    if (r) return r;
    if (KIT) {
      // measured with the page's own kit on a 1 px scratch canvas (nothing reaches the screen)
      try { const c = document.createElement('canvas'); c.width = 1; c.height = 1; r = KIT.tag(c.getContext('2d'), w, h, hudSpec(view)); } catch (e) { r = null; }
    }
    if (!r) r = { x1: w * 0.62, y1: Math.max(10, h * 0.03) + hudFont(h) * 1.35 + 4 };
    if (TAGR.size > 40) TAGR.clear();
    TAGR.set(key, r);
    return r;
  }
  function fitK(samples, w, h, tag, kMin) {
    const m = Math.max(4, h * 0.01);
    const ok = (k) => {
      for (const S of samples) for (const P of S.pts) {
        const x = S.ax + k * (P[0] - S.ax), y = S.ay + k * (P[1] - S.ay);
        if (x < m || x > w - m || y < m || (x < tag.x1 + m && y < tag.y1 + m)) return false;
      }
      return true;
    };
    if (ok(1)) return 1;
    if (!ok(kMin)) return kMin;
    let lo = kMin, hi = 1;
    for (let i = 0; i < 16; i++) { const k = (lo + hi) / 2; if (ok(k)) lo = k; else hi = k; }
    return lo;
  }
  // k for a view: stateAt(lt) -> the boss's draw state (mega: already through megaS), sampled
  // every 0.05 s over the loop T in BOTH motion modes (Reduced motion beats the wings slower), so
  // switching Reduced motion never changes the scene's scale
  function fitView(w, h, view, o, T, stateAt, mega, kMin) {
    const samples = [];
    for (let lt = 0; lt < T; lt += 0.05) {
      const s = stateAt(lt);
      for (const red of [false, true]) {
        const q = Object.assign({}, s, { reduced: red });
        samples.push({ ax: q.x, ay: q.groundY, pts: figPts(q, () => mega, mega) });
      }
    }
    return fitK(samples, w, h, tagRect(w, h, view, o), kMin);
  }
  const scaleL = (L, k) => { L.u *= k; L.r = L.u / TI().heightPerR; return L; };
  // (Plan C task C10, ruling C10-N12) the fusion's detail level (fusion sets it from o.cine / o.quality, qOf, and
  // puts it back): the clamps' sparks and steam are nq(n, FQ) of each burst; 2 (every particle) outside the fusion
  let FQ = 2;
  // lock effects: the socket glow while a part flies in, then clamps (bolts), sparks, heat, steam;
  // the surge lights every seam
  function fuseFx(R, Ls, ft, red) {
    const C = Ls.C, G = mlib(), u = R.ub * (R.s.sizeK || 1.3) * 0.8;
    for (const F of FUSE) {
      const D = MEGA_PARTS[F.id], s = F.sgn || 1, Ms = megaSocket(R, F.id, s);
      const lp = ap3(Ms, sideV(D.lock, F.id, s)), P = C.P(lp), a = ft - F.t1;
      if (ft >= F.t0 - 0.1 && a < 0) {                // the socket lights up: here it goes
        const k = c01((ft - F.t0 + 0.1) / 0.3), ins = nrm3(dr3(Ms, sideV(D.ins, F.id, s)));
        let e1 = nrm3(crs3(ins, [0, 1, 0])); if (len3(e1) < 0.1) e1 = [1, 0, 0];
        const e2 = nrm3(crs3(ins, e1)), pul = red ? 0.8 : 0.65 + 0.35 * Math.sin(ft * 18);
        const ring = []; for (let i = 0; i <= 16; i++) { const th = (i / 16) * TAU; ring.push(C.P(add3(lp, add3(scl3(e1, Math.cos(th) * 7), scl3(e2, Math.sin(th) * 7))))); }
        Ls.items.push({ z: P.z + 6, fn: (ctx) => {
          glow(ctx, P.x, P.y, u * 0.5, '#ffd23f', 0.45 * k * pul);
          ctx.beginPath(); ring.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
          ctx.strokeStyle = rgba('#ffe27a', 0.85 * k * pul); ctx.lineWidth = Math.max(1, u * 0.05); ctx.stroke();
        } });
      }
      if (a >= 0 && a < 1.4) {
        // bolts screw home along their axes
        if (D.bolts) {
          const bx = sideV(D.boltAx, F.id, s), k = sm(a / 0.26);
          D.bolts.forEach((bp, i) => {
            const q = sideV(bp, F.id, s), ax = nrm3(dr3(Ms, bx)), base = ap3(Ms, q);
            const p0 = add3(base, scl3(ax, -2 + (1 - k) * 6)), M = mm(mBone(p0, add3(p0, ax), [0, 0, 1]), mRx(red ? 0 : (1 - k) * 9 + i));
            Ls.items.push(proj(C, G.bolt, mm(M, mS3(1, 1, 1)), 3));
          });
        }
        Ls.items.push({ z: P.z + 8, fn: (ctx) => {
          // heat glow on the seam
          const hk = c01(1 - a / 0.9);
          glow(ctx, P.x, P.y, u * 0.7, '#ff8a3a', 0.6 * hk);
          glow(ctx, P.x, P.y, u * 0.3, '#ffe27a', 0.7 * hk * (a < 0.15 ? 1 : 0.5));
          // sparks off the clamp
          if (a < 0.5) for (let i = 0, n = nq(12, FQ); i < n; i++) {
            const an = h2(F.t1 * 10, i) * TAU, sp = u * (2 + 3 * h2(i, F.t1)) * (red ? 0.5 : 1), life = 0.3 + 0.2 * h2(F.t0, i);
            if (a > life) continue;
            const x = P.x + Math.cos(an) * sp * a, y = P.y + Math.sin(an) * sp * a + u * 3 * a * a, al = 1 - a / life;
            ctx.strokeStyle = rgba(i % 3 ? '#ffd23f' : '#ffb84d', al); ctx.lineWidth = Math.max(1, u * 0.045);
            ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - Math.cos(an) * u * 0.18, y - Math.sin(an) * u * 0.18 - u * 0.1 * a); ctx.stroke();
          }
          // steam vents (thin)
          for (let i = 0, n = nq(3, FQ); i < n; i++) {
            const sa = a - 0.12 - i * 0.08, k2 = sa / 1.0;
            if (k2 <= 0 || k2 >= 1) continue;
            const dx = (h2(i, F.t0) - 0.5) * u * 1.2 * k2, dy = -u * 1.3 * eOut(k2);
            blob(ctx, P.x + dx, P.y + dy, u * (0.18 + 0.4 * k2), u * (0.15 + 0.32 * k2), i + F.t0, 'rgba(214,222,236,' + (0.34 * (1 - k2)).toFixed(3) + ')');
          }
        } });
      }
    }
    // the surge: every seam glows, arcs jump between the new parts
    const surge = sm((ft - 4.4) / 0.25) * (1 - sm((ft - 5.3) / 0.3));
    if (surge > 0.01) {
      const pts = FUSE.map((F) => { const s = F.sgn || 1; return C.P(ap3(megaSocket(R, F.id, s), sideV(MEGA_PARTS[F.id].lock, F.id, s))); });
      const rate = red ? 1.5 : 3, b = Math.floor(ft * rate), env = (red ? 0.6 : 1) * Math.sin(Math.PI * (ft * rate - b));
      Ls.items.push({ z: 400, fn: (ctx) => {
        for (const P of pts) glow(ctx, P.x, P.y, u * 0.55, '#ffd23f', 0.5 * surge);
        for (let k = 0; k < 6; k++) {
          const i = Math.floor(h2(b, k) * pts.length), j = Math.floor(h2(k, b + 3) * pts.length);
          if (i === j) continue;
          zap(ctx, pts[i].x, pts[i].y, pts[j].x, pts[j].y, b * 7 + k, Math.max(0.8, u * 0.035), 0.85 * surge * env, 0.3, u * 1.0);
        }
      } });
    }
  }
  // (P9) the letterbox's slide at fusion time ft (0..1); the bars are round(0.105 h x eOut(this)) px tall and
  // drawn while it is above 0.004
  function fuseBarsK(ft) { return sm(ft / 0.5) * (1 - sm((ft - 5.5) / 0.5)); }
  function fusionLetterbox(t) { const k = fuseBarsK(clamp(+t || 0, 0, FUSE_T)); return k > 0.004 ? 1.05 * eOut(k) : 0; }
  function fuseBars(ctx, w, h, k, ft, card) {
    const bh = Math.round(h * 0.105 * eOut(k));
    ctx.fillStyle = 'rgba(4,5,9,0.94)';
    ctx.fillRect(0, 0, w, bh); ctx.fillRect(0, h - bh, w, bh);
    ctx.fillStyle = 'rgba(201,166,255,0.55)'; ctx.fillRect(0, bh - 1, w, 1); ctx.fillRect(0, h - bh, w, 1);
    const fs = clamp(Math.round(h * 0.036), 12, 16);
    if (bh > fs * 1.5) {
      const a = c01((k - 0.6) / 0.4);
      ctx.save(); ctx.globalAlpha = a; ctx.textBaseline = 'middle';
      ctx.font = '700 ' + fs + 'px Rajdhani, Barlow, system-ui, sans-serif';
      try { ctx.letterSpacing = '2px'; } catch (e) { /* older canvas */ }
      ctx.fillStyle = '#c9a6ff'; ctx.textAlign = 'left'; ctx.fillText('MEGA FUSION', Math.max(16, w * 0.03), bh / 2);
      // the pause chip: two bars + words
      ctx.textAlign = 'right'; ctx.fillStyle = '#eef2ff';
      const tx = w - Math.max(16, w * 0.03); ctx.fillText('FIRING PAUSED', tx, bh / 2);
      const tw = ctx.measureText('FIRING PAUSED').width, ix = tx - tw - fs * 0.9;
      ctx.fillStyle = '#ffd23f'; ctx.fillRect(ix, bh / 2 - fs * 0.38, fs * 0.22, fs * 0.76); ctx.fillRect(ix + fs * 0.36, bh / 2 - fs * 0.38, fs * 0.22, fs * 0.76);
      ctx.textAlign = 'center'; ctx.fillStyle = '#c9d2ee'; ctx.globalAlpha = a * (1 - c01(card * 3));
      if (w > 560) ctx.fillText('15+ PLAYERS: STORMWING SUITS UP', w / 2, h - bh / 2);
      ctx.restore();
    }
  }
  function fuseCard(ctx, w, h, k, ft, red, barH) {
    const fsN = clamp(Math.round(h * 0.062), 18, 34), fsS = clamp(Math.round(h * 0.032), 12, 15), fsB = clamp(Math.round(h * 0.036), 12, 17);
    ctx.save();
    ctx.font = '700 ' + fsN + 'px Rajdhani, Barlow, system-ui, sans-serif';
    const name = 'TEMPEST STORMWING', nw = ctx.measureText(name).width;
    ctx.font = '700 ' + fsB + 'px Rajdhani, Barlow, system-ui, sans-serif';
    const bw = ctx.measureText('MEGA').width + fsB * 1.2, bhh = fsB * 1.5;
    ctx.font = '700 ' + fsS + 'px Rajdhani, Barlow, system-ui, sans-serif';
    const row2 = fsS * 4.6 + ctx.measureText('LVL 4  EXTREME').width + fsS + ctx.measureText('NEW WEAPON: RAILSTORM').width;
    const cw = Math.min(w - 32, Math.max(nw + bw + fsN * 0.85 + 22, row2 + fsN * 0.5 + 18, 260)), ch = fsN * 1.25 + fsS * 1.9 + 12;
    const x0 = Math.max(16, w * 0.03), y0 = h - (barH || 0) - ch - Math.max(12, h * 0.04) + (red ? 0 : (1 - eOut(k)) * h * 0.05);
    ctx.globalAlpha = c01(k);
    ctx.fillStyle = 'rgba(8,9,22,0.84)'; rrect(ctx, x0, y0, cw, ch, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(201,166,255,0.75)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#b46bff'; ctx.fillRect(x0, y0 + 6, 3, ch - 12);
    // MEGA badge + name
    const bx = x0 + fsN * 0.5, by = y0 + 8 + (fsN * 1.25 - bhh) / 2;
    const gB = ctx.createLinearGradient(bx, 0, bx + bw, 0); gB.addColorStop(0, '#b46bff'); gB.addColorStop(1, '#7c3cff');
    ctx.fillStyle = gB; rrect(ctx, bx, by, bw, bhh, 4); ctx.fill();
    ctx.textBaseline = 'middle'; ctx.textAlign = 'center'; ctx.fillStyle = '#f6f2ff';
    ctx.fillText('MEGA', bx + bw / 2, by + bhh / 2 + 1);
    ctx.font = '700 ' + fsN + 'px Rajdhani, Barlow, system-ui, sans-serif'; ctx.textAlign = 'left';
    let nx = bx + bw + fsN * 0.35, nm = name;
    while (nm.length > 4 && nx + ctx.measureText(nm).width > x0 + cw - 10) nm = nm.slice(0, -1);
    ctx.fillStyle = '#eef2ff'; ctx.fillText(nm, nx, y0 + 8 + fsN * 0.66);
    // a light sweep across the name as it lands (not in Reduced motion)
    if (!red && ft > 5.3 && ft < 6.1) {
      const sk = (ft - 5.3) / 0.8, sxp = nx - fsN + sk * (ctx.measureText(nm).width + fsN * 2);
      ctx.save(); ctx.beginPath(); ctx.rect(nx, y0 + 6, ctx.measureText(nm).width, fsN * 1.2); ctx.clip();
      const gs = ctx.createLinearGradient(sxp - fsN, 0, sxp + fsN, 0); gs.addColorStop(0, 'rgba(255,240,200,0)'); gs.addColorStop(0.5, 'rgba(255,240,200,0.55)'); gs.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = gs; ctx.fillRect(sxp - fsN, y0, fsN * 2, fsN * 1.4); ctx.restore();
    }
    // pips + level word + the new weapon
    const ly = y0 + 8 + fsN * 1.25 + fsS * 0.9;
    let px = bx;
    for (let i = 0; i < 5; i++) { const r = fsS * 0.34, cx = px + r + i * fsS * 0.85; poly(ctx, i < 4 ? '#ff4b4b' : 'rgba(255,255,255,0.2)', [cx, ly - r, cx + r, ly, cx, ly + r, cx - r, ly]); }
    px += fsS * 4.6;
    ctx.font = '700 ' + fsS + 'px Rajdhani, Barlow, system-ui, sans-serif'; ctx.fillStyle = '#ff8a80'; ctx.fillText('LVL 4  EXTREME', px, ly + 1);
    px += ctx.measureText('LVL 4  EXTREME').width + fsS;
    ctx.fillStyle = '#c9d2ee';
    const wt = 'NEW WEAPON: RAILSTORM';
    if (px + ctx.measureText(wt).width < x0 + cw - 10) ctx.fillText(wt, px, ly + 1);
    ctx.restore();
  }
  function rrect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  // the exported cinematic: t = 0..6 s (held at the ends outside that range)
  function fusion(ctx, w, h, t, o) {
    if (!(w > 10) || !(h > 10)) return;
    o = o || {};
    const fq0 = FQ;
    FQ = qOf(o);
    try {
      if (o.game !== true) return fusionFrame(ctx, w, h, clamp(+t || 0, 0, FUSE_T), o);
      // (P9) game mode: an error from the game's drawPlay is held until this frame's state is restored, then re-thrown
      const oo = Object.assign({}, o, { playErr: null });
      const r = fusionFrame(ctx, w, h, clamp(+t || 0, 0, FUSE_T), oo);
      if (oo.playErr) throw oo.playErr;
      return r;
    } finally { FQ = fq0; }
  }
  // ---- P1: hovers over the citadel, Broadsides left then right ----------------
  const P1 = {
    T: 10,
    setup(w, h, o, red) {
      const G = groundFn(w, h, o, 'p1');
      const L = { T: 10, w, h, G, u: tankU(w, h), red, grav: h * 1.7, bossX: w * 0.5 };
      // the camera eases out until the hovering boss (raised wings included, its Broadside poses
      // too) fits under the frame's top and clear of the level tag
      {
        const L0 = Object.assign({}, L, { volleys: [{ fire: 2.1 }, { fire: 7.1 }] });
        scaleL(L, fitView(w, h, 'p1', o, 10, (lt) => P1.boss(L0, lt), false, KMIN_FIGHT));
      }
      L.tanks = [
        tk(SLOT[0], 'olive', 0, w, [], 0.8), tk(SLOT[1], 'desert', 1, w, [], 0.6),
        tk(SLOT[2], 'jungle', 2, w, [[0.7, 1.9, SLOT[3] - SLOT[2]], [3.9, 5.0, SLOT[2] - SLOT[3]]]),
        tk(SLOT[5], 'midnight', 3, w, [[5.7, 6.9, SLOT[4] - SLOT[5]], [8.8, 9.9, SLOT[5] - SLOT[4]]]),
        tk(SLOT[6], 'arctic', 0, w, [], 0.7), tk(SLOT[7], 'gold', 1, w, [], 0.9),
      ];
      fitTanks(L);
      L.boss = (lt) => P1.boss(L, lt);
      L.liveTarget = (kind, t2) => { const i = infoOf(L.boss(t2)); return kind === 'weak' ? i.weak : kind === 'wing' ? i.wing : i.back; };
      const at = (lt, kind) => () => L.liveTarget(kind, lt);
      L.shots = [
        { ti: 4, t0: 0.3, T: 1.1, kind: 'armor', dmg: 12 }, { ti: 0, t0: 1.0, T: 1.15, kind: 'weak' },
        { ti: 5, t0: 2.6, T: 1.15, kind: 'wing', dmg: 9 }, { ti: 2, t0: 3.2, T: 1.0, kind: 'weak' },
        { ti: 1, t0: 4.6, T: 1.05, kind: 'armor', dmg: 11 }, { ti: 5, t0: 5.4, T: 1.1, kind: 'weak' },
        { ti: 0, t0: 6.3, T: 1.2, kind: 'armor', dmg: 12 }, { ti: 3, t0: 7.4, T: 1.0, kind: 'weak' },
        { ti: 4, t0: 9.0, T: 1.05, kind: 'wing', dmg: 10 },
      ];
      for (const sh of L.shots) sh.tgt = at(sh.t0 + sh.T, sh.kind);
      prepShots(L);
      // the two Broadside volleys: five storm shells each, from the collar battery
      L.volleys = [
        { fire: 2.1, face: -1, xs: [0.03, 0.085, 0.14, 0.235, 0.29] },
        { fire: 7.1, face: 1, xs: [0.97, 0.915, 0.86, 0.765, 0.71] },
      ];
      for (const V of L.volleys) {
        V.shells = [];
        const s0 = L.boss(V.fire);
        let angs = [0.1, 0.25, 0.4, 0.55, 0.7];
        for (let it = 0; it < 3; it++) {
          const info = infoOf(Object.assign({}, s0, { barrels: angs }));
          V.shells = V.xs.map((x01, i) => {
            const tx = x01 * w, ty = G(tx), T = 0.95 + i * 0.03, m = info.muzzles[i];
            const g = L.grav;
            const v = [(tx - m.x) / T, (ty - m.y - 0.5 * g * T * T) / T];
            return { p0: [m.x, m.y], v, g, T, t0: V.fire + i * 0.07, tx, ty };
          });
          angs = V.shells.map((S) => Math.atan2(S.v[1], S.v[0] * V.face));
        }
        V.angs = angs;
      }
      L.shake = [];
      for (const V of L.volleys) for (const S of V.shells) L.shake.push([S.t0 + S.T, 3, 0.35]);
      return L;
    },
    boss(L, lt) {
      const w = L.w;
      // a real 3D turn: it swings round through its front 3/4 (facing us) to face the other
      // side; the head leads, the tail trails, it banks a touch and hops
      const YL = Math.PI - Y34, YR = Y34;
      // (the wings open out as it swings round, so the front view reads as a broad V)
      let yaw = YL, act = 'idle', hop = 0, headYaw = 0, tailYaw = 0, roll = 0, spread = 0;
      const tr = (a, b, y0, y1) => {
        const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0);
        yaw = lerp(y0, y1, sm(q)); act = 'move'; hop = e * 0.3; headYaw = d * 0.5 * e; tailYaw = -d * 0.6 * e; roll = d * 0.1 * e; spread = 0.45 * e;
      };
      if (lt < 4.0) yaw = YL;
      else if (lt < 5.0) tr(4.0, 5.0, YL, YR);
      else if (lt < 9.0) yaw = YR;
      else tr(9.0, 10.0, YR, YL);
      let charge = 0, aimB = null;
      for (const V of L.volleys || []) {
        const c0 = V.fire - 1.5;
        if (lt >= c0 && lt < V.fire + 0.6) { act = 'attack'; charge = lt < V.fire ? sm((lt - c0) / 1.5) : 1 - (lt - V.fire) / 0.6; aimB = V.angs; }
      }
      let recoil = null;
      for (const V of L.volleys || []) {
        const a = lt - V.fire;
        if (a > -0.01 && a < 0.8) recoil = [0, 1, 2, 3, 4].map((i) => { const q = a - i * 0.07; return q < 0 ? 0 : Math.max(0, 1 - q / 0.35); });
      }
      const x = w * 0.5 + Math.sin((TAU * lt) / 10) * w * 0.025;
      return { t: lt, x, groundY: L.G(x), u: L.u, yaw, headYaw, tailYaw, roll, spread, size: 'M', phase: 1, act, hp: 0.86, reduced: L.red, alt: 0.95 + hop, charge, barrels: aimB, recoil };
    },
    fx(L, lt) { return { shake: shakeOf(L.shake, lt, 10, L.red), tint: 0 }; },
    draw(ctx, L, lt) {
      const red = L.red;
      // warning markers (1.5 s before each shell lands)
      for (const V of L.volleys) for (const S of V.shells) {
        const a = age(lt, S.t0 + S.T - 1.5, 10);
        if (a < 1.5) markCircle(ctx, S.tx, S.ty, L.w * 0.022, a / 1.5, lt, red);
      }
      for (const V of L.volleys) for (const S of V.shells) scorch(ctx, S.tx, S.ty, age(lt, S.t0 + S.T, 10), L.u * 0.9);
      const s = L.boss(lt);
      drawStormwing(ctx, s);
      // tanks (struck tanks jolt)
      drawTanks(ctx, L, lt, (i, t2) => {
        let lean = 0;
        for (const V of L.volleys) for (const S of V.shells) {
          const a = age(t2, S.t0 + S.T, 10), x = tankX(L.tanks[i], t2);
          if (a < 0.5 && Math.abs(x - S.tx) < L.w * 0.04) lean += 0.18 * Math.sin(a * 30) * (1 - a / 0.5) * (red ? 0.3 : 1);
        }
        return { lean };
      });
      // storm shells in flight + their muzzle flashes
      for (const V of L.volleys) for (let i = 0; i < 5; i++) {
        const S = V.shells[i], a = age(lt, S.t0, 10);
        // (the collar battery's flashes and storm shells keep their approved size to the boss)
        if (a < 0.1) { const an = Math.atan2(S.v[1], S.v[0]); lance(ctx, S.p0[0], S.p0[1], an, L.u * UB * (0.9 - a * 5), L.u * UB * 0.32, [[0, 'rgba(255,246,214,0.95)'], [0.4, 'rgba(255,214,63,0.8)'], [1, 'rgba(255,150,40,0)']]); }
        if (a < S.T) {
          const p = [S.p0[0] + S.v[0] * a, S.p0[1] + S.v[1] * a + 0.5 * S.g * a * a], an = Math.atan2(S.v[1] + S.g * a, S.v[0]);
          ordStorm(ctx, p[0], p[1], an, Math.max(4, L.u * UB * 0.2), lt);
        }
        blast(ctx, S.tx, S.ty, age(lt, S.t0 + S.T, 10), L.u * 0.66, i * 7 + V.fire, red, { flash: i === 0 || i === 4 });
      }
      drawPlayerShells(ctx, L, lt);
      drawPlayerHits(ctx, L, lt);
      for (const V of L.volleys) {
        const info = infoOf(L.boss(V.fire));
        callout(ctx, 'BROADSIDE', info.top.x, info.top.y - L.u * 1.0, age(lt, V.fire - 0.3, 10), Math.max(14, L.u * 0.55), red);
      }
    },
    caption: ['PHASE 1  100-66%  HOVERS OVER THE CITADEL  +  BROADSIDE (5-SHELL FAN)', 'PHASE 1  100-66%  HOVER + BROADSIDE', 'P1  BROADSIDE'],
  };

  // ---- P2: true flight round the arena, Carpet Bomb run, Winglings ------------
  const P2 = {
    T: 12,
    setup(w, h, o, red) {
      const G = groundFn(w, h, o, 'p2'), u = tankU(w, h), r = u / TI().heightPerR;
      const L = { T: 12, w, h, G, u, r, red, grav: h * 1.7, bossX: w * 0.5 };
      L.path = (lt) => {
        const ph = (TAU * lt) / 12, sn = Math.sin(ph);
        // size M (six tanks): the circuit sits a little lower so the raised wings stay in frame
        const x = w * 0.5 - w * 0.42 * Math.cos(ph), y = h * (0.38 + 0.08 * sn);
        const vx = w * 0.42 * sn * (TAU / 12), vy = h * 0.08 * Math.cos(ph) * (TAU / 12);
        return { x, y, vx, vy, near: 0.5 + 0.5 * sn };
      };
      L.boss = (lt) => P2.boss(L, lt);
      // bombs: released over the right-hand group on the low pass
      L.bombs = [];
      for (let k = 0; k < 4; k++) {
        const rt = 2.95 + k * 0.25, info = infoOf(L.boss(rt)), pth = L.path(rt);
        const Tf = 0.62, x1 = info.bay.x + pth.vx * Tf, y1 = G(x1);
        const g = (2 * (y1 - info.bay.y - pth.vy * Tf)) / (Tf * Tf);
        // (the ground is continuous: every bomb lands and blasts)
        L.bombs.push({ rt, p0: [info.bay.x, info.bay.y], v: [pth.vx, pth.vy], g, T: Tf, x1, y1 });
      }
      L.stripA = Math.min(...L.bombs.map((b) => b.x1)) - u * 0.8;
      L.stripB = Math.max(...L.bombs.map((b) => b.x1)) + u * 0.8;
      L.stripT = L.bombs[0].rt + L.bombs[0].T;            // first impact
      const dodge = Math.max(0.05, (L.stripB + w * 0.045) / w - SLOT[5]);
      L.tanks = [
        tk(SLOT[0], 'olive', 0, w), tk(SLOT[1], 'desert', 1, w, [], 0.75), tk(SLOT[2], 'jungle', 2, w, [], 0.5),
        tk(SLOT[4], 'midnight', 3, w, [], 0.55), tk(SLOT[5], 'arctic', 0, w, [[L.stripT - 1.3, L.stripT - 0.3, dodge], [8.0, 10.5, -dodge]]), tk(SLOT[7], 'gold', 1, w),
      ];
      fitTanks(L);
      // winglings
      L.wl = [0, 1, 2].map((i) => ({ i, ax: [0.2, 0.31, 0.41][i] * w, ay: [0.5, 0.41, 0.56][i] * h, spawn: 0.35 + i * 0.22, die: null, gone: 11.2 }));
      L.wPos = (W, lt) => ({ x: W.ax + Math.sin(1.3 * lt + W.i * 2) * w * 0.035, y: W.ay + Math.sin(1.9 * lt + W.i) * h * 0.03 });
      const kill = { ti: 1, t0: 5.6, T: 0.95, kind: 'minion' };
      kill.tgt = () => L.wPos(L.wl[1], kill.t0 + kill.T);
      L.wl[1].die = kill.t0 + kill.T;
      L.killAt = L.wPos(L.wl[1], L.wl[1].die);
      L.liveTarget = (kind, t2) => { const i = infoOf(L.boss(t2)); return kind === 'weak' ? i.weak : i.back; };
      const at = (lt, kind) => () => L.liveTarget(kind, lt);
      L.shots = [
        { ti: 0, t0: 1.1, T: 1.0, kind: 'weak' }, { ti: 5, t0: 3.4, T: 1.0, kind: 'weak' }, kill,
        { ti: 2, t0: 7.5, T: 1.0, kind: 'armor', dmg: 9 }, { ti: 3, t0: 9.5, T: 1.25, kind: 'weak' },
      ];
      for (const sh of L.shots) if (!sh.tgt) sh.tgt = at(sh.t0 + sh.T, sh.kind);
      prepShots(L);
      // wingling bolts at the left group
      L.bolts = [];
      for (const W of L.wl) for (const tf of [2.0 + W.i * 0.9, 5.0 + W.i * 0.8, 8.4 + W.i * 0.6]) {
        if (W.die && tf > W.die - 0.1) continue;
        const target = L.tanks[(W.i + 1) % 3], tx = tankX(target, tf + 0.35) + (h2(tf, W.i) - 0.5) * u * 1.2;
        L.bolts.push({ W, tf, tx, ty: G(tx) - u * 0.3 });
      }
      // crate from the downed wingling, collected by the jungle tank
      L.crate = { t0: L.wl[1].die + 0.4, x0: L.killAt.x, y0: L.killAt.y, land: L.wl[1].die + 2.9, take: 10.6 };
      // it lands beside the jungle tank, which rolls over to collect it, then backs up
      {
        const J = L.tanks[2];
        L.crate.x1 = J.x0 + u * 1.75;
        J.moves = [[9.6, 10.5, (L.crate.x1 - J.x0) * 0.8 / w], [10.9, 11.9, -(L.crate.x1 - J.x0) * 0.8 / w]].map((m) => [m[0], m[1], m[2] * w]);
        fitTanks(L);
      }
      L.shake = L.bombs.map((b) => [b.rt + b.T, 2.5, 0.3]);
      return L;
    },
    boss(L, lt) {
      const p = L.path(lt), near = p.near, ph = (TAU * lt) / 12;
      // the circuit is a loop through depth (near pass in front, far pass behind): it faces
      // along its path, so at each end it swings round through 3/4 views -- toward us at the
      // left end, away from us at the right end -- and banks into the turn
      const yawAt = (q) => Math.atan2(0.5 * Math.cos(q), Math.sin(q));
      let dy = yawAt(ph + 0.02) - yawAt(ph - 0.02);
      if (dy > Math.PI) dy -= TAU; if (dy < -Math.PI) dy += TAU;
      const rate = dy / 0.04;
      const yaw = yawAt(ph), roll = clamp(-rate * 0.17, -0.45, 0.45), climb = 0.12 * clamp(Math.abs(rate) - 0.5, 0, 1.5);
      const bay = lt > 2.5 && lt < 4.1 ? sm((lt - 2.5) / 0.3) * (1 - sm((lt - 3.8) / 0.3)) : 0;
      const roar = lt > 0.2 && lt < 1.3;
      const scale = 0.78 + 0.22 * near, gy = L.G(p.x), K = (L.u * BOSS_S * scale) / 100;
      return { t: lt, x: p.x, groundY: gy, u: L.u, yaw, roll, headYaw: clamp(rate * 0.1, -0.45, 0.45), tailYaw: clamp(-rate * 0.15, -0.5, 0.5), size: 'M', phase: 2,
        act: 'fly', hp: 0.5, reduced: L.red, alt: (gy - p.y - 50 * K) / (L.u * UB), scale, dim: 0.55 * (1 - near), bay, vx: p.vx, jaw: roar ? 0.55 : null, charge: roar ? 0.8 : 0, pitch: climb };
    },
    fx(L, lt) { return { shake: shakeOf(L.shake, lt, 12, L.red), tint: 0 }; },
    draw(ctx, L, lt) {
      const red = L.red, w = L.w, h = L.h, u = L.u;
      const s = L.boss(lt), near = L.path(lt).near;
      // vapour trails off the wing turbines (fade fast, widen as they age; boss-sized)
      ctx.save(); ctx.lineCap = 'round';
      const ub = u * UB;
      for (const dy of [0.95, 1.15]) for (let k = 1; k < 13; k++) {
        const a = L.path(lt - k * 0.05), b = L.path(lt - (k - 1) * 0.05), sc = 0.78 + 0.22 * a.near, al = 0.2 * (1 - k / 13) * (0.45 + 0.55 * a.near) * (dy > 1 ? 0.6 : 1);
        ctx.strokeStyle = 'rgba(222,232,250,' + al.toFixed(3) + ')'; ctx.lineWidth = Math.max(1, ub * sc * (0.06 + 0.012 * k));
        ctx.beginPath(); ctx.moveTo(a.x, a.y - ub * dy * sc); ctx.lineTo(b.x, b.y - ub * dy * sc); ctx.stroke();
      }
      ctx.restore();
      if (near < 0.5) drawStormwing(ctx, s);
      // strip marker (1.5 s before the first bomb lands, until the last)
      const ma = age(lt, L.stripT - 1.5, 12), last = L.bombs[L.bombs.length - 1];
      if (ma < 1.5 + (last.rt + last.T - L.stripT)) markStrip(ctx, L.G, L.stripA, L.stripB, c01(ma / 1.5), lt, 1, red, L.h * 0.1326);
      for (const b of L.bombs) scorch(ctx, b.x1, b.y1, age(lt, b.rt + b.T, 12), u * 0.9);
      // crate
      {
        const C = L.crate, a = age(lt, C.t0, 12), uc = (261 / 276) * L.r;
        if (a < C.take - C.t0 + 0.6) {
          const fall = c01(a / (C.land - C.t0)), x = lerp(C.x0, C.x1, eOut(fall)), gy = L.G(x);
          const y = lerp(C.y0 + uc, gy, fall);
          const chute = fall < 1 ? sm(a / 0.4) : 1 - sm((a - (C.land - C.t0)) / 0.3);
          const fade = a > C.take - C.t0 ? 1 - (a - (C.take - C.t0)) / 0.3 : 1;
          crate(ctx, x, y, uc, chute, fade);
          if (fall >= 1 && fade > 0.5) {
            const by = gy - uc * 3.6 - (red ? 0 : Math.abs(Math.sin(lt * 4)) * 3);
            poly(ctx, 'rgba(255,210,63,0.6)', [x, by + uc * 0.9, x + uc * 0.55, by, x - uc * 0.55, by]);
          }
          const ta = a - (C.take - C.t0);
          if (ta >= 0 && ta < 1.4) {
            ctx.strokeStyle = rgba('#ffd23f', 0.8 * (1 - ta / 0.6)); ctx.lineWidth = 2;
            if (ta < 0.6) { ctx.beginPath(); ctx.ellipse(x, gy - uc, uc * (1 + 3 * ta), uc * (1 + 3 * ta) * 0.6, 0, 0, TAU); ctx.stroke(); }
            popNum(ctx, x, gy - uc * 2.4, ta, 'SPECIALS +2', Math.max(13, u * 0.42), '#ffd23f');
          }
          const la = a - (C.land - C.t0) + 0.3;
          if (la > 0) callout(ctx, 'SUPPLY DROP', x, gy - uc * 4.6, la, Math.max(13, u * 0.45), red);
        }
      }
      drawTanks(ctx, L, lt, (i, t2) => {
        let lean = 0;
        const x = tankX(L.tanks[i], t2);
        for (const b of L.bombs) { const a = age(t2, b.rt + b.T, 12); if (a < 0.5 && Math.abs(x - b.x1) < u * 1.3) lean += 0.16 * Math.sin(a * 30) * (1 - a / 0.5) * (red ? 0.3 : 1); }
        return { lean };
      });
      // winglings: summoned through lightning portals, warp out before the loop ends
      for (const W of L.wl) {
        const a = age(lt, W.spawn, 12), life = (W.die || W.gone) - W.spawn;
        if (a < 0.8) portal(ctx, L.wPos(W, lt).x, L.wPos(W, lt).y, u * WING_K * 1.1, a / 0.8, lt, red);
        if (a < 0.8) {
          const bi = infoOf(L.boss(lt));
          if (a < 0.5) zap(ctx, bi.horns[0].x, bi.horns[0].y, L.wPos(W, lt).x, L.wPos(W, lt).y, Math.floor(lt * 12) + W.i, Math.max(1, u * 0.05), 0.8 * (1 - a / 0.5), 0.25);
        }
        if (a > 0.3 && a < life) {
          const p = L.wPos(W, lt);
          const out = !W.die && a > life - 0.5 ? (life - a) / 0.5 : 1;
          if (out < 1) portal(ctx, p.x, p.y, u * WING_K, 1 - out, lt, red);
          drawWingling(ctx, { t: lt, x: p.x, y: p.y, u, face: -1, reduced: red, seed: W.i * 2, pop: Math.min(sm((a - 0.3) / 0.4), out), aim: 0.55 });
        }
      }
      // wingling bolts
      for (const B of L.bolts) {
        const a = age(lt, B.tf, 12);
        if (a < 0.35) {
          const p0 = L.wPos(B.W, B.tf), uw = u * WING_K, sx = p0.x - uw * 0.6, sy = p0.y + uw * 0.25, k = a / 0.35;
          ordDart(ctx, lerp(sx, B.tx, k), lerp(sy, B.ty, k), Math.atan2(B.ty - sy, B.tx - sx), Math.max(3, uw * 0.16));
        } else if (a < 0.9) hitSpark(ctx, B.tx, B.ty, a - 0.35, Math.max(4, u * 0.22), red, false);
      }
      // the downed wingling
      {
        const a = age(lt, L.wl[1].die, 12);
        blast(ctx, L.killAt.x, L.killAt.y, a, u * WING_K * 0.85, 31, red, { air: true });
        if (a < 1.3) callout(ctx, 'WINGLING DOWN', L.killAt.x, L.killAt.y - u * 1.2, a, Math.max(13, u * 0.45), red);
      }
      for (const b of L.bombs) {
        const a = age(lt, b.rt, 12);
        if (a < b.T) {
          const p = [b.p0[0] + b.v[0] * a, b.p0[1] + b.v[1] * a + 0.5 * b.g * a * a];
          ordBomb(ctx, p[0], p[1], Math.atan2(b.v[1] + b.g * a, b.v[0]) + (red ? 0 : 0.15 * Math.sin(a * 20 + b.rt)), Math.max(4, u * UB * 0.24));
        }
        blast(ctx, b.x1, b.y1, age(lt, b.rt + b.T, 12), u * 0.78, b.rt * 10, red);
      }
      if (near >= 0.5) drawStormwing(ctx, s);
      drawPlayerShells(ctx, L, lt);
      drawPlayerHits(ctx, L, lt);
      {
        const info = infoOf(L.boss(2.95));
        callout(ctx, 'CARPET BOMB', clamp(info.top.x, w * 0.15, w * 0.85), info.top.y - u * 1.1, age(lt, 2.65, 12), Math.max(14, u * 0.55), red);
        callout(ctx, 'WINGLINGS', w * 0.3, h * 0.3, age(lt, 0.4, 12), Math.max(14, u * 0.55), red);
      }
    },
    caption: ['PHASE 2  66-33%  TAKES OFF AND CIRCLES  +  CARPET BOMB RUNS  +  WINGLINGS', 'PHASE 2  66-33%  FLIGHT + CARPET BOMB + WINGLINGS', 'P2  CARPET BOMB'],
  };

  // ---- P3: lands on the citadel, storm builds, Chain Lightning ------------------
  const P3 = {
    T: 12,
    setup(w, h, o, red) {
      const G = groundFn(w, h, o, 'p3');
      const L = { T: 12, w, h, G, u: tankU(w, h), red, grav: h * 1.7, bossX: w * 0.5 };
      L.chains = [
        { t: 4.5, order: [1, 0, 2], face: -1 },
        { t: 9.0, order: [3, 4, 5], face: 1 },
      ];
      // the camera eases out until the landing (from its hover) and the Chain Lightning pose (head
      // thrown up) fit the frame
      scaleL(L, fitView(w, h, 'p3', o, 12, (lt) => P3.boss(L, lt), false, KMIN_FIGHT));
      // left: two tanks parked close (the chain will jump between them) and the jungle
      // tank, which drives clear just before the strike; right: three in a row, all chained
      L.tanks = [
        tk(SLOT[0], 'olive', 0, w, [], 0.45), tk(SLOT[1], 'desert', 1, w, [], 0.4),
        tk(SLOT[2], 'jungle', 2, w, [[3.1, 4.2, SLOT[3] - SLOT[2]], [6.6, 8.6, SLOT[2] - SLOT[3]]], 0.7),
        tk(SLOT[4], 'midnight', 3, w, [], 0.5), tk(SLOT[5], 'arctic', 0, w, [], 0.6), tk(SLOT[6], 'gold', 1, w, [], 0.8),
      ];
      fitTanks(L);
      L.boss = (lt) => P3.boss(L, lt);
      L.range = w * 0.145;
      L.liveTarget = (kind, t2) => { const i = infoOf(L.boss(t2)); return kind === 'weak' ? i.weak : kind === 'wing' ? i.wing : i.back; };
      const at = (lt, kind) => () => L.liveTarget(kind, lt);
      L.shots = [
        { ti: 2, t0: 2.0, T: 1.0, kind: 'weak' }, { ti: 3, t0: 2.6, T: 1.0, kind: 'wing', dmg: 8 },
        { ti: 2, t0: 5.4, T: 1.0, kind: 'weak' }, { ti: 0, t0: 6.1, T: 1.05, kind: 'armor', dmg: 10 },
        { ti: 5, t0: 6.8, T: 1.0, kind: 'weak' }, { ti: 4, t0: 10.0, T: 1.0, kind: 'armor', dmg: 11 },
      ];
      for (const sh of L.shots) sh.tgt = at(sh.t0 + sh.T, sh.kind);
      prepShots(L);
      L.shake = [[1.4, 6, 0.6]];
      for (const C of L.chains) L.shake.push([C.t, 2.5, 0.3]);
      return L;
    },
    boss(L, lt) {
      const YL = Math.PI - Y34, YR = Y34;
      let alt = 0, act = 'idle', yaw = YL, charge = 0, headYaw = 0, tailYaw = 0, spread = 0;
      if (lt < 1.4) { alt = 1.5 * (1 - eIn(lt / 1.4)); act = 'move'; }
      else if (lt < 1.75) alt = -0.08 * Math.sin(Math.PI * (lt - 1.4) / 0.35);
      if (lt >= 11) { alt = 1.5 * sm((lt - 11) / 1.0); act = 'move'; }
      // real 3D turns on the citadel: round through its front 3/4, head first, tail last
      const tr = (a, b, y0, y1) => {
        const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0);
        yaw = lerp(y0, y1, sm(q)); act = 'move'; alt = Math.max(alt, 0.12 * e); headYaw = d * 0.5 * e; tailYaw = -d * 0.6 * e; spread = 0.4 * e;
      };
      if (lt < 6.0) yaw = YL; else if (lt < 6.8) tr(6.0, 6.8, YL, YR); else if (lt < 10.2) yaw = YR; else if (lt < 11.0) tr(10.2, 11.0, YR, YL); else yaw = YL;
      for (const C of L.chains || []) {
        if (lt >= C.t - 1.5 && lt < C.t + 0.7) { act = 'special'; charge = lt < C.t ? sm((lt - C.t + 1.5) / 1.5) : 1; }
      }
      const x = L.w * 0.5;
      return { t: lt, x, groundY: L.G(x), u: L.u, yaw, headYaw, tailYaw, spread, size: 'M', phase: 3, act, hp: 0.22, reduced: L.red, alt, charge };
    },
    chainPts(L, C, lt) {
      // markers: horn -> first tank -> each next tank within jump range of a struck one
      const info = infoOf(L.boss(lt)), horn = info.horns[1];
      const pts = [{ x: horn.x, y: horn.y }], hit = [];
      for (const ti of C.order) {
        const x = tankX(L.tanks[ti], lt), y = L.G(x) - L.u * 0.55;
        let a = 1, from = null;
        if (hit.length) {
          from = hit.reduce((m, q) => (Math.abs(q.x - x) < Math.abs(m.x - x) ? q : m));
          a = c01((L.range * 1.15 - Math.abs(x - from.x)) / (L.range * 0.3));
        }
        const q = { x, y, a, ti, from };
        pts.push(q);
        if (a > 0.5) hit.push(q); else break;
      }
      return pts;
    },
    fx(L, lt) {
      let tint = 0;
      if (!L.red) for (const C of L.chains) { const a = age(lt, C.t, 12); if (a < 0.3) tint = Math.max(tint, 0.13 * (1 - a / 0.3)); }
      if (!L.red) { const a = age(lt, 1.4, 12); if (a < 0.3) tint = Math.max(tint, 0.08 * (1 - a / 0.3)); }
      return { shake: shakeOf(L.shake, lt, 12, L.red), tint };
    },
    draw(ctx, L, lt) {
      const red = L.red, w = L.w, h = L.h, u = L.u;
      // the storm builds overhead: the light drops and a slow cloud ceiling with softly lit
      // bellies gathers far above the play (no rain, no wind: owner, round 11)
      const storm = 0.75 + 0.25 * Math.sin((TAU * lt) / 12 - 1);
      {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, rgba('#0c1020', 0.5 * storm)); g.addColorStop(0.6, rgba('#121828', 0.3 * storm)); g.addColorStop(1, rgba('#121828', 0.18 * storm));
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      for (let k = 0; k < 14; k++) {
        const x = ((k / 13) * 1.2 - 0.1) * w + Math.sin(lt * 0.15 + k) * w * 0.01 * (red ? 0.3 : 1), y = h * (0.02 + 0.05 * h2(k, 2));
        blob(ctx, x, y, w * 0.09, h * 0.08, k * 1.9, k % 2 ? '#1e2433' : '#262d3e');
      }
      for (let k = 0; k < 10; k++) {
        const x = (k / 9) * w, y = h * (0.1 + 0.03 * h2(k, 5));
        blob(ctx, x, y, w * 0.07, h * 0.045, k * 2.7, '#2e3648');
      }
      // lightning glowing inside the clouds (slow, soft; never a strobe)
      for (let k = 0; k < 3; k++) {
        const pk = Math.max(0, Math.sin((TAU * lt) / 3 + k * 2.1));
        glow(ctx, w * (0.22 + 0.3 * k), h * 0.07, w * 0.16, '#ffd23f', (red ? 0.06 : 0.16) * storm * pk * pk);
      }
      // landing marker (Thunderclap) and the slam
      const bx = w * 0.5, gyB = L.G(bx);
      { const a = age(lt, 1.4 - 1.5, 12); if (a < 1.5) markCircle(ctx, bx, gyB, w * 0.15, a / 1.5, lt, red); }
      // chain lightning markers
      for (const C of L.chains) {
        const a = age(lt, C.t - 1.5, 12);
        if (a < 1.5) markLine(ctx, P3.chainPts(L, C, lt), a / 1.5, lt, red, L.r * 1.9);
      }
      const s = L.boss(lt);
      drawStormwing(ctx, s);
      {
        const a = age(lt, 1.4, 12), ub = u * UB;           // the landing's dust and arcs: boss-sized
        if (a < 1.4) {
          for (const side of [-1, 1]) for (let k = 0; k < 4; k++) {
            const c = c01((a - k * 0.05) / 1.1);
            if (c <= 0 || c >= 1) continue;
            blob(ctx, bx + side * w * (0.04 + 0.16 * eOut(c)), gyB - ub * (0.2 + 0.4 * c), ub * (0.4 + 0.5 * c), ub * (0.25 + 0.3 * c), k + side * 3, 'rgba(150,158,176,' + (0.5 * (1 - c)).toFixed(3) + ')');
          }
          const rk = a / 0.7;
          if (rk < 1) {
            for (const [mul, col] of [[1, '#ffe98a'], [0.7, '#ffd9a0']]) {
              ctx.strokeStyle = rgba(col, 0.85 * (1 - rk)); ctx.lineWidth = Math.max(2, ub * 0.12 * (1 - rk));
              const rr = w * 0.03 + w * 0.2 * eOut(rk) * mul;
              ctx.beginPath(); ctx.ellipse(bx, gyB, rr, rr * 0.22, 0, 0, TAU); ctx.stroke();
            }
          }
          if (a < 0.4) for (let k = 0; k < 4; k++) {
            const an = Math.PI + (k / 3) * Math.PI;
            zap(ctx, bx, gyB - ub * 0.2, bx + Math.cos(an) * w * 0.12, gyB + Math.sin(an) * ub * 0.6 - ub * 0.1, k + 40 + Math.floor(a * 20), Math.max(1, ub * 0.05), 1 - a / 0.4, 0.4);
          }
          callout(ctx, 'THUNDERCLAP', bx, gyB - ub * 4.0, a, Math.max(14, u * 0.55), red);
        }
      }
      // tanks; struck ones are electrified and jolt
      drawTanks(ctx, L, lt, (i, t2) => {
        const ex = {};
        for (const C of L.chains) {
          const hit = P3.hitList(L, C);
          const k = hit.indexOf(i);
          if (k < 0) continue;
          const a = age(t2, C.t + k * 0.12, 12);
          if (a < 0.9) { ex.zap = 1 - a / 0.9; ex.lean = (red ? 0.03 : 0.12) * Math.sin(a * 40) * (1 - a / 0.9); }
        }
        const al = age(t2, 1.4, 12), x = tankX(L.tanks[i], t2), d = Math.abs(x - w * 0.5) / w;
        if (al < 0.6 && d < 0.3) ex.lean = (ex.lean || 0) + (red ? 0.03 : 0.1) * Math.sin(al * 25) * (1 - al / 0.6) * Math.sign(x - w * 0.5);
        return ex;
      });
      // the bolts: horn -> tank -> jump -> tank
      for (const C of L.chains) {
        const a = age(lt, C.t, 12);
        if (a > 0.75) continue;
        const info = infoOf(L.boss(C.t)), hit = P3.hitList(L, C), struck = [];
        for (let k = 0; k < hit.length; k++) {
          const ak = a - k * 0.12;
          const x = tankX(L.tanks[hit[k]], C.t), y = L.G(x) - u * 0.5;
          // each jump starts from the nearest tank already struck (the first from the horns)
          const from = struck.length ? struck.reduce((m, q) => (Math.abs(q.x - x) < Math.abs(m.x - x) ? q : m)) : info.horns[1];
          if (ak >= 0 && ak < 0.6) {
            const al = ak < 0.45 ? 1 : 1 - (ak - 0.45) / 0.15;
            const seed = red ? k * 5 + C.t : Math.floor(lt * 11) * 3 + k;
            zap(ctx, from.x, from.y, x, y, seed, Math.max(1.6, u * 0.085), al, 0.2, u * 0.9);
            for (let bq = 0; bq < 2; bq++) {
              const m = mid([from.x, from.y], [x, y], 0.3 + 0.3 * bq), an = Math.atan2(y - from.y, x - from.x) + (bq ? 0.7 : -0.7);
              zap(ctx, m[0], m[1], m[0] + Math.cos(an) * u * 1.1, m[1] + Math.sin(an) * u * 1.1, seed + 9 + bq, Math.max(1, u * 0.045), al * 0.75, 0.4);
            }
            if (ak < 0.5) hitSpark(ctx, x, y, ak, Math.max(5, u * 0.35), red, false);
            popNum(ctx, x, y - u * 0.6, ak, '-' + (24 - k * 6), Math.max(13, u * 0.42), '#ff6b6b');
          }
          struck.push({ x, y });
        }
        callout(ctx, 'CHAIN LIGHTNING', info.top.x, info.top.y - u * 1.2, a + 0.2, Math.max(14, u * 0.55), red);
      }
      drawPlayerShells(ctx, L, lt);
      drawPlayerHits(ctx, L, lt);
      for (const C of L.chains) {
        const a = age(lt, C.t - 1.5, 12);
        if (a < 1.4 && P3.chainPts(L, C, lt).some((p) => p.a != null && p.a < 0.5)) {
          const esc = P3.chainPts(L, C, lt).find((p) => p.a != null && p.a < 0.5);
          if (esc) callout(ctx, 'OUT OF RANGE', esc.x, esc.y - u * 1.6, Math.min(a, 1.0), Math.max(12, u * 0.4), red);
        }
      }
    },
    hitList(L, C) {
      const out = [], xs = [];
      for (const ti of C.order) {
        const x = tankX(L.tanks[ti], C.t);
        if (xs.length && Math.min(...xs.map((q) => Math.abs(q - x))) > L.range) break;
        out.push(ti); xs.push(x);
      }
      return out;
    },
    caption: ['PHASE 3  33-0%  LANDS ON THE CITADEL, THE STORM BUILDS  +  CHAIN LIGHTNING', 'PHASE 3  33-0%  STORM + CHAIN LIGHTNING', 'P3  CHAIN LIGHTNING'],
  };

  // ---- the minion up close (plus a to-scale inset) -------------------------------
  const PM = {
    T: 8,
    setup(w, h, o, red) {
      const G = groundFn(w, h, o, 'minion');
      const uw = Math.min(w * 0.17, h * 0.3);
      const L = { T: 8, w, h, G, u: uw, r: uw / TI().heightPerR, red, grav: h * 1.4 };
      L.wp = (lt) => ({ x: w * 0.43 + Math.sin(lt * 1.1) * w * 0.025 * (red ? 0.5 : 1), y: h * 0.45 + Math.sin(lt * 1.7) * h * 0.025 * (red ? 0.5 : 1) });
      L.die = 4.1;
      const tg = L.wp(L.die), p0 = [-w * 0.03, h * 1.02], T = 0.6;
      L.kill = { t0: L.die - T, T, p0, v: [(tg.x - p0[0]) / T, (tg.y - p0[1] - 0.5 * L.grav * T * T) / T] };
      L.bolts = [1.5, 2.3, 3.1].map((tf, k) => ({ tf, tx: w * (0.03 + 0.05 * k), ty: h * (0.97 + 0.02 * k) }));
      return L;
    },
    fx(L, lt) { return { shake: shakeOf([[L.die, 3, 0.35]], lt, 8, L.red), tint: 0 }; },
    draw(ctx, L, lt) {
      const red = L.red, w = L.w, h = L.h, u = L.u;
      const p = L.wp(lt);
      // (the close-up keeps its framing: drawWingling scales a wingling by WING_K, so it gets u / WING_K)
      const ws = { t: lt, x: p.x, y: p.y, u: u / WING_K, face: -1, reduced: red, seed: 1, pop: sm((lt - 0.35) / 0.45), aim: 0.55 };
      const wi = wingFrame(ws).info, gunX = wi.gun.x, gunY = wi.gun.y;
      if (lt < 0.9) portal(ctx, p.x, p.y, u * 0.9, lt / 0.9, lt, red);
      if (lt > 0.35 && lt < L.die) {
        drawWingling(ctx, ws);
        // concept-sheet tags (wide frames only)
        const ta = c01((lt - 0.9) / 0.3) * c01((L.die - 0.2 - lt) / 0.3);
        if (w >= 600 && ta > 0.01) {
          const tag = (txt, ax, ay, tx, ty) => {
            ctx.save(); ctx.globalAlpha = ta;
            ctx.strokeStyle = 'rgba(234,240,255,0.7)'; ctx.lineWidth = 1.2;
            ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(tx, ty); ctx.lineTo(tx + (tx < ax ? -10 : 10), ty); ctx.stroke();
            ctx.fillStyle = '#eaf0ff'; ctx.beginPath(); ctx.arc(ax, ay, 2.4, 0, TAU); ctx.fill();
            ctx.restore();
            label(ctx, txt, tx + (tx < ax ? -14 : 14), ty, Math.max(12, hudFont(h) * 0.82), '#eaf0ff', tx < ax ? 'right' : 'left', ta, 700);
          };
          tag('TURBINE CORE', wi.weak.x, wi.weak.y, wi.weak.x + u * 0.75, wi.weak.y + u * 0.62);
          tag('CHIN GUN', gunX, gunY, gunX - u * 0.35, gunY + u * 0.5);
        }
      }
      for (const B of L.bolts) {
        const a = age(lt, B.tf, 8);
        if (a < 0.4) {
          const k = a / 0.4;
          if (a < 0.06) lance(ctx, gunX, gunY, Math.atan2(B.ty - gunY, B.tx - gunX), u * 0.35, u * 0.12, [[0, 'rgba(255,246,214,0.95)'], [1, 'rgba(255,190,60,0)']]);
          ordDart(ctx, lerp(gunX, B.tx, k), lerp(gunY, B.ty, k), Math.atan2(B.ty - gunY, B.tx - gunX), u * 0.08);
        }
      }
      // the tank's shell comes up from off-frame and downs it
      const K = L.kill, ka = age(lt, K.t0, 8);
      if (ka < K.T) {
        const pos = (tt) => [K.p0[0] + K.v[0] * tt, K.p0[1] + K.v[1] * tt + 0.5 * L.grav * tt * tt];
        for (let k = 5; k >= 1; k--) { const tt = ka - k * 0.03; if (tt < 0) continue; const q = pos(tt); ctx.fillStyle = 'rgba(255,224,170,' + (0.5 * (1 - k / 6)).toFixed(3) + ')'; ctx.fillRect(q[0] - 3, q[1] - 3, 6, 6); }
        const q = pos(ka);
        ordPlayer(ctx, q[0], q[1], Math.atan2(K.v[1] + L.grav * ka, K.v[0]), u * 0.12);
      }
      const da = age(lt, L.die, 8), kp = L.wp(L.die);
      blast(ctx, kp.x, kp.y, da, u * 0.55, 77, red, { air: true });
      callout(ctx, 'WINGLING DOWN', kp.x, kp.y - u * 0.95, da, Math.max(14, h * 0.05), red);
      const ca = lt - (L.die + 0.4);
      if (ca > 0) {
        // (drawn at 0.42 of true scale: at this close-up a true-size crate would fill the frame)
        const uc = (261 / 276) * L.r * 0.42, land = 2.2, fall = c01(ca / land);
        const xl = kp.x + w * 0.04;
        const x = lerp(kp.x, xl, fall), gy = L.G(xl), y = lerp(kp.y + uc, gy, fall);
        const fade = lt > 7.4 ? 1 - (lt - 7.4) / 0.5 : 1;
        crate(ctx, x, y, uc, fall < 1 ? sm(ca / 0.45) : 1 - sm((ca - land) / 0.3), fade);
        if (fall >= 1) callout(ctx, 'SUPPLY CRATE: SPECIALS REFILL', x, gy - uc * 3.0, ca - land, Math.max(13, h * 0.042), red);
      }
      // TO SCALE inset: the wingling beside a tank at true size
      const iw = Math.max(120, w * 0.25), ih = Math.max(70, h * 0.3), ix = w - iw - Math.max(8, w * 0.014), iy = h * 0.06;
      ctx.save();
      ctx.fillStyle = 'rgba(8,11,20,0.82)'; ctx.fillRect(ix, iy, iw, ih);
      ctx.strokeStyle = 'rgba(234,240,255,0.25)'; ctx.lineWidth = 1; ctx.strokeRect(ix + 0.5, iy + 0.5, iw - 1, ih - 1);
      ctx.beginPath(); ctx.rect(ix, iy, iw, ih); ctx.clip();
      const gy = iy + ih * 0.84, ui = ih * 0.22, ri = ui / TI().heightPerR;
      ctx.fillStyle = '#323b4f'; ctx.fillRect(ix, gy, iw, ih);
      if (window.WB_drawTank) window.WB_drawTank(ctx, ix + iw * 0.24, gy, ri, { face: 1, skin: 'olive', aim: 40 });
      drawWingling(ctx, { t: lt, x: ix + iw * 0.68, y: iy + ih * 0.42, u: ui, face: -1, reduced: red, seed: 4, aim: 0.5 });
      ctx.restore();
      label(ctx, 'TO SCALE', ix + 8, iy + Math.max(10, hudFont(h) * 0.7), Math.max(12, hudFont(h) * 0.85), '#c9d3ea', 'left', 1, 700);
    },
    caption: ['WINGLING  minion of STORMWING, summoned in phase 2  (one hit downs it, it drops a supply crate)', 'WINGLING  one hit, drops a supply crate', 'WINGLING'],
  };


  // ---- the MEGA form: TEMPEST STORMWING, its RAILSTORM, a slow 3D turn between the volleys ----
  function megaInfo(s) {
    const ms = megaS(s), R = rig(ms);
    R.podAim = s.podAim;
    const C = bossCam(R, ms), info = bossInfo(R, C);
    info.pods = [1, -1].map((sg) => {
      const M = megaSocket(R, 'pod', sg), a = C.P(ap3(M, [37.5, -1.2, 0])), o = C.P(ap3(M, [20, -1.2, 0])), L = Math.hypot(a.x - o.x, a.y - o.y) || 1;
      return { x: a.x, y: a.y, dx: (a.x - o.x) / L, dy: (a.y - o.y) / L, z: a.z };
    });
    return info;
  }
  const PG = {
    T: 12,
    setup(w, h, o, red) {
      const G = groundFn(w, h, o, 'mega');
      const L = { T: 12, w, h, G, red, bossX: w * 0.5 };
      const gy0 = Math.min(G(w * 0.5), h * 0.92);
      // the mega stands 8.0 tank heights, hovers 0.55 and its beating wings reach about 17 tank
      // heights above its ground point: the camera eases out until the whole mega form (wings,
      // outer sections, stabiliser), sampled over the loop, fits the frame and clears the level
      // tag. Never cropped: at 874 x 402 this costs tank size (see the module's notes)
      let u = tankU(w, h);
      {
        const L0 = Object.assign({}, L, { u, gy0, rails: null });
        u *= fitView(w, h, 'mega', o, 12, (lt) => megaS(PG.mega(L0, lt)), true, 0.2);
      }
      const r = u / TI().heightPerR;
      Object.assign(L, { u, r, grav: h * 1.7, gy0 });
      L.tanks = [tk(SLOT[0], 'olive', 0, w), tk(SLOT[1], 'desert', 1, w), tk(SLOT[2], 'jungle', 2, w, [[1.9, 2.75, SLOT[3] - SLOT[2]], [4.6, 5.6, SLOT[2] - SLOT[3]]]),
        tk(SLOT[5], 'midnight', 3, w, [[7.9, 8.75, SLOT[4] - SLOT[5]], [10.6, 11.6, SLOT[5] - SLOT[4]]]), tk(SLOT[6], 'arctic', 0, w), tk(SLOT[7], 'gold', 1, w)];
      fitTanks(L);
      L.mega = (lt) => PG.mega(L, lt);
      L.liveTarget = (kind, t2) => megaInfo(L.mega(t2)).weak;
      L.shots = [{ ti: 0, t0: 0.3, T: 1.1, kind: 'weak' }, { ti: 4, t0: 4.0, T: 1.05, kind: 'weak' }, { ti: 1, t0: 6.2, T: 1.15, kind: 'weak' }, { ti: 5, t0: 10.0, T: 1.1, kind: 'weak' }];
      for (const sh of L.shots) { const tt = sh.t0 + sh.T; sh.tgt = () => L.liveTarget('weak', tt); }
      prepShots(L);
      // RAILSTORM: the pods lock on to three tanks at once (a red circle under each), then a
      // rail-shell for each; the tank that keeps driving slips its lock
      L.rails = [{ lock: 1.35, fire: 2.85, tg: [0, 1, 2] }, { lock: 7.35, fire: 8.85, tg: [3, 4, 5] }];
      L.shake = [];
      for (const V of L.rails) {
        V.shots = V.tg.map((ti, k) => {
          const x = tankX(L.tanks[ti], V.lock + 0.2), y = L.G(x) - u * 0.25, tf = V.fire + k * 0.16;
          const mi = megaInfo(L.mega(tf)), pd = mi.pods[k % 2], T = 0.3 + 0.03 * k;
          const hit = Math.abs(tankX(L.tanks[ti], tf + T) - x) < L.r * 1.6;
          L.shake.push([tf + T, hit ? 3 : 2, 0.3]);
          return { ti, x, y, tf, T, p0: [pd.x, pd.y], hit };
        });
      }
      return L;
    },
    mega(L, lt) {
      const YL = Math.PI - Y34, YR = Y34;
      let yaw = YL, headYaw = 0, tailYaw = 0, act = 'idle', podAim = 0.3, charge = 0, spread = 0.32;
      const tr = (a, b, y0, y1) => { const q = c01((lt - a) / (b - a)), e = Math.sin(Math.PI * q), d = Math.sign(y1 - y0); yaw = lerp(y0, y1, sm(q)); headYaw = d * 0.45 * e; tailYaw = -d * 0.5 * e; act = 'move'; spread = 0.32 + 0.4 * e; };
      if (lt < 5.4) yaw = YL; else if (lt < 6.9) tr(5.4, 6.9, YL, YR); else if (lt < 10.4) yaw = YR; else tr(10.4, 11.9, YR, YL);
      for (const V of L.rails || [{ lock: 1.35, fire: 2.85 }, { lock: 7.35, fire: 8.85 }]) {
        if (lt > V.lock && lt < V.fire + 0.9) {
          const k = sm((lt - V.lock) / 0.5) * (1 - sm((lt - V.fire - 0.5) / 0.4));
          podAim = lerp(0.3, 0.72, k); charge = lt < V.fire ? sm((lt - V.lock) / 1.5) : 1 - sm((lt - V.fire) / 0.8); act = 'attack';
        }
      }
      return { t: lt, x: L.bossX, groundY: L.gy0, u: L.u, yaw, headYaw, tailYaw, spread, reduced: L.red, hp: 1, phase: 2, podAim, charge, act, alt: 0.55 };
    },
    fx(L, lt) { return { shake: shakeOf(L.shake, lt, 12, L.red), tint: 0 }; },
    draw(ctx, L, lt) {
      const red = L.red, u = L.u;
      for (const V of L.rails) for (const S of V.shots) {
        const a = age(lt, S.tf + S.T - 1.5, 12);
        if (a < 1.5) markCircle(ctx, S.x, L.G(S.x), u * 0.95, a / 1.5, lt, red);
        scorch(ctx, S.x, L.G(S.x), age(lt, S.tf + S.T, 12), u * 0.9);
      }
      const s = L.mega(lt), mi = drawMega(ctx, s), ub = u * UB;
      // the pods' charge glows at the muzzles while they lock on (boss-sized)
      if (s.charge > 0.02) for (const p of mi.pods) glow(ctx, p.x, p.y, ub * 0.35, '#ffe27a', 0.7 * s.charge);
      drawTanks(ctx, L, lt, (i, t2) => {
        let lean = 0;
        for (const V of L.rails) for (const S of V.shots) {
          if (S.ti !== i || !S.hit) continue;
          const a = age(t2, S.tf + S.T, 12);
          if (a < 0.5) lean += 0.2 * Math.sin(a * 30) * (1 - a / 0.5) * (red ? 0.3 : 1);
        }
        return { lean };
      });
      for (const V of L.rails) for (const S of V.shots) {
        const a = age(lt, S.tf, 12);
        if (a < 0.08) lance(ctx, S.p0[0], S.p0[1], Math.atan2(S.y - S.p0[1], S.x - S.p0[0]), ub * (1.2 - a * 8), ub * 0.3, [[0, 'rgba(255,246,214,0.95)'], [0.4, 'rgba(255,214,63,0.8)'], [1, 'rgba(255,150,40,0)']]);
        if (a < S.T) {
          const k = a / S.T, x = lerp(S.p0[0], S.x, k), y = lerp(S.p0[1], S.y, k) - Math.sin(Math.PI * k) * u * 0.3;
          ordRail(ctx, x, y, Math.atan2(S.y - S.p0[1], S.x - S.p0[0]), Math.max(4, ub * 0.24), lt);
        }
        blast(ctx, S.x, S.y, age(lt, S.tf + S.T, 12), u * 0.7, S.tf * 10, red, { flash: S === V.shots[0] });
        if (S.hit) popNum(ctx, S.x, S.y - u * 0.8, age(lt, S.tf + S.T, 12), '-30', Math.max(13, u * 0.42), '#ff6b6b');
        else callout(ctx, 'SLIPPED THE LOCK', S.x, S.y - u * 1.6, age(lt, S.tf + S.T, 12), Math.max(12, u * 0.4), red);
      }
      drawPlayerShells(ctx, L, lt);
      drawPlayerHits(ctx, L, lt);
      for (const V of L.rails) callout(ctx, 'RAILSTORM', mi.top.x, mi.top.y - u, age(lt, V.lock - 0.2, 12), Math.max(15, u * 0.6), red);
    },
    caption: ['MEGA FORM  TEMPEST STORMWING  (15+ players: STORMWING suited up)  +  RAILSTORM', 'MEGA  TEMPEST STORMWING  +  RAILSTORM', 'MEGA  RAILSTORM'],
  };

  // ---- TURN: a slow 3D turn for the owner to judge ---------------------------------------------
  const PT = {
    T: 7.2,
    setup(w, h, o, red) {
      // the camera is closer here than in the fight views (1.4x), so the turn reads at full size;
      // it eases out until the turning boss (wings opening face-on) fits the frame and the tag
      const G = groundFn(w, h, o, 'p1');
      const L = { T: 7.2, w, h, G, u: tankU(w, h) * 1.4, red, bossX: w * 0.5, grav: h * 1.7 };
      scaleL(L, fitView(w, h, 'turn', o, 7.2, (lt) => PT.boss(L, lt), false, 0.4));
      L.tanks = [tk(SLOT[0], 'olive', 0, w), tk(SLOT[7], 'gold', 1, w)];
      fitTanks(L);
      L.shots = []; L.byTank = {};
      L.boss = (lt) => PT.boss(L, lt);
      return L;
    },
    boss(L, lt) {
      // hold left 1.0 s; turn to the right through its FRONT 3/4 (2.6 s); hold 1.0 s; turn back
      // to the left the long way, through its REAR 3/4 (2.6 s). Yaw only ever sweeps: no flip.
      const YL = Math.PI - Y34, YR = Y34;
      let yaw = YL, e = 0;
      if (lt < 1.0) yaw = YL;
      else if (lt < 3.6) { const q = (lt - 1.0) / 2.6; yaw = lerp(YL, YR, sm(q)); e = Math.sin(Math.PI * q); }
      else if (lt < 4.6) yaw = YR;
      else { const q = (lt - 4.6) / 2.6; yaw = lerp(YR, YR - (TAU - (YL - YR)), sm(q)); e = Math.sin(Math.PI * q); }
      const x = L.bossX;
      // the wings open out as it swings round (a broad V face-on), the head leads, the tail trails
      return { t: lt, x, groundY: L.G(x), u: L.u, yaw, headYaw: -0.45 * e, tailYaw: 0.55 * e, roll: -0.08 * e, spread: 0.55 * e, size: 'M', phase: 1, act: e > 0.05 ? 'move' : 'idle', hp: 1, reduced: L.red, alt: 0.55 + 0.15 * e };
    },
    fx() { return { shake: 0, tint: 0 }; },
    draw(ctx, L, lt) {
      drawTanks(ctx, L, lt, () => ({ aim: 38 }));
      drawStormwing(ctx, L.boss(lt));
      const turn = lt >= 1.0 && lt < 3.6 ? 'THROUGH ITS FRONT 3/4' : lt >= 4.6 ? 'THROUGH ITS REAR 3/4' : null;
      if (turn) callout(ctx, turn, L.bossX, L.h - Math.max(18, L.h * 0.07), lt >= 4.6 ? lt - 4.6 : lt - 1.0, Math.max(13, L.u * UB * 0.42), L.red);
    },
    caption: ['TURN  a real 3D rotation: head leads, near and far wings and legs swap in depth, the light slides across the armour', 'TURN  a real 3D rotation', 'TURN'],
  };

  // ---- DAMAGE LOOKS: the four stages side by side ------------------------------------------------
  const PD = {
    T: 8,
    setup(w, h, o, red) {
      const deckY = Math.round(h * (h < 250 ? 0.74 : 0.73));
      // four figures in a row inside 16 px gutters: each spans about 2.15 ue ahead of its hip (the
      // head) and 2.4 ue behind it (the tail); ue = u * UB is the figure's unit (the row is width-
      // bound, so the figures keep their approved on-screen size; u is the tank height it implies)
      const ue = Math.min(h * 0.11, (w - 32) / 4 / 4.7), u = ue / UB, r = u / TI().heightPerR;
      const x0 = 16 + 2.2 * ue, step = (w - 32 - 4.65 * ue) / 3;
      return { T: 8, w, h, G: () => deckY, u, r, red, deckY, xs: [0, 1, 2, 3].map((k) => x0 + k * step) };
    },
    fx() { return { shake: 0, tint: 0 }; },
    draw(ctx, L, lt) {
      const { w, h, u, red } = L;
      ctx.fillStyle = 'rgba(6,8,16,0.86)'; ctx.fillRect(0, L.deckY, w, h - L.deckY);
      ctx.fillStyle = 'rgba(255,75,75,0.75)'; ctx.fillRect(0, L.deckY, w, 2);
      const HP = [1, 0.6, 0.25, 0.08], LAB = ['100%', '60%', '25%', '8%'];
      const SUB = ['light scuffs', 'dents, torn panels, sparks', 'fires, snapped parts', 'critical: lights fail'];
      const SUBS = ['scuffs', 'torn panels', 'fires', 'critical'];
      const fsB = clamp(Math.round(h * 0.06), 14, 26), fsS = clamp(Math.round(h * 0.032), 12, 15);
      for (let k = 0; k < 4; k++) {
        const x = L.xs[k];
        // a deeper 3/4 (its near flank, where most of the damage sits, toward us), slowly rocking
        // round so the damage is seen following the parts in 3D
        const yaw = Math.PI - 0.5 + (red ? 0.08 : 0.18 * Math.sin((TAU * lt) / 8 + k * 0.9));
        drawStormwing(ctx, { t: lt + k * 1.3, x, groundY: L.deckY, u, yaw, size: 'S', phase: k > 1 ? 3 : k + 1, act: 'idle', hp: HP[k], reduced: red, alt: 0.5 });
        ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.font = '700 ' + fsB + 'px Rajdhani, Barlow, system-ui, sans-serif';
        ctx.fillStyle = ['#3ce88f', '#ffd23f', '#ff8a2e', '#ff4b4b'][k];
        const y0 = L.deckY + Math.max(5, h * 0.02);
        ctx.fillText(LAB[k], x, y0);
        ctx.font = '600 ' + fsS + 'px Rajdhani, Barlow, system-ui, sans-serif'; ctx.fillStyle = '#c9d2ee';
        const sub = ctx.measureText(SUB[k]).width < w * 0.235 ? SUB[k] : SUBS[k];
        if (h >= 250 || true) ctx.fillText(sub, x, y0 + fsB * 1.05);
        ctx.restore();
      }
    },
    caption: ['DAMAGE LOOKS  four stages, each on its own parts: 100%  60%  25%  8%', 'DAMAGE  100%  60%  25%  8%', 'DAMAGE'],
  };
  // ---- sizes ------------------------------------------------------------------------
  const PS = {
    T: 6,
    setup(w, h, o, red) {
      // a size chart needs one flat baseline: over an arena backdrop (whose ground rises and
      // falls) it stands on its own measuring deck instead of the arena's ground
      const own = typeof o.backdrop === 'function';
      const base = h * 0.84, G = own ? () => base : groundFn(w, h, o, 'sizes');
      // (REVISION 2 ladder: S = 4.0 tank heights; a column is about 8 boss units wide)
      const u = Math.min(h * 0.135, w / 3 / 8.0) / UB, r = u / TI().heightPerR;
      return { T: 6, w, h, G, u, r, red, own, base };
    },
    fx() { return { shake: 0, tint: 0 }; },
    draw(ctx, L, lt) {
      const { w, h, u, red } = L;
      const fs = hudFont(h);
      if (L.own) {
        ctx.fillStyle = 'rgba(12,16,28,0.84)'; ctx.fillRect(0, L.base, w, h - L.base);
        ctx.fillStyle = '#3a4560'; ctx.fillRect(0, L.base, w, Math.max(2, h * 0.006));
        ctx.fillStyle = 'rgba(234,240,255,0.18)';
        for (let x = (w % 24) / 2; x < w; x += 24) ctx.fillRect(x, L.base + Math.max(2, h * 0.006), 1, h * 0.014);
      }
      const slots = [['S', 1, '1-4 PLAYERS', '4.0 TANKS'], ['M', 1.15, '5-9 PLAYERS', '+15%'], ['L', 1.3, '10-14 PLAYERS', '+30%']];
      const ub = u * UB;
      slots.forEach(([sz, mul, who, tag], k) => {
        const cx = w * (0.17 + k * 0.315), bx = cx + ub * 0.9, tx = cx - ub * 2.3;
        const gy = L.G(bx), top = gy - u * BOSS_S * mul, tgy = L.G(tx), rx = tx - ub * 1.45;
        ctx.save();
        ctx.setLineDash([5, 5]); ctx.strokeStyle = 'rgba(234,240,255,0.4)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(rx, top); ctx.lineTo(bx + u * 0.3, top); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(234,240,255,0.75)';
        ctx.beginPath(); ctx.moveTo(rx, gy); ctx.lineTo(rx, top); ctx.moveTo(rx - 4, top); ctx.lineTo(rx + 4, top); ctx.moveTo(rx - 4, gy); ctx.lineTo(rx + 4, gy); ctx.stroke();
        ctx.strokeStyle = 'rgba(84,200,255,0.85)';
        const bxr = tx - ub * 1.12;
        ctx.beginPath(); ctx.moveTo(bxr, tgy); ctx.lineTo(bxr, tgy - u); ctx.moveTo(bxr - 4, tgy - u); ctx.lineTo(bxr + 4, tgy - u); ctx.stroke();
        ctx.restore();
        drawStormwing(ctx, { t: lt + k * 1.7, x: bx, groundY: gy, u, face: -1, size: sz, phase: 1, act: 'idle', hp: 1, reduced: red, alt: 0 });
        if (window.WB_drawTank) window.WB_drawTank(ctx, tx, tgy, L.r, { face: 1, skin: ['olive', 'desert', 'midnight'][k], accent: SEAT[k], aim: 30, tilt: 0 });
        label(ctx, tag, rx - 2, top - Math.max(9, fs * 0.75), Math.max(12, fs * 0.85), '#eaf0ff', 'left', 1, 700);
        label(ctx, sz, cx, h * 0.12, fs * 2.1, '#ffd23f', 'center', 1, 700);
        label(ctx, who, cx, h * 0.12 + fs * 1.7, fs, '#eaf0ff', 'center', 1, 700);
        if (!k) label(ctx, '1 TANK', bxr + 2, tgy - u - Math.max(9, fs * 0.7), Math.max(12, fs * 0.8), '#9fdcff', 'left', 1, 700);
      });
    },
    caption: ['SIZE WITH THE CROWD  (health scales separately; 15+ players = MEGA, about 2x size S)', 'SIZE WITH THE CROWD  S / M / L', 'SIZES'],
  };


  const VIEWS = { p1: P1, p2: P2, p3: P3, minion: PM, mega: PG, sizes: PS, turn: PT, damage: PD };
  const PORTRAIT = { alt: 0 };                          // extra draw() args for a standing showcase pose
  const CACHE = new Map();
  const FUSION_PRE = 0.6, FUSION_LOOP = 7.4;
  function scene(ctx, w, h, t, view, o) {
    o = o || {};
    const red = !!o.reduced;
    if (!(w > 10) || !(h > 10)) return;
    if (view === 'fusion') {                              // 0.6 s of fight, the 6 s fusion, 0.8 s of the mega
      const lt = ((((t || 0) % FUSION_LOOP) + FUSION_LOOP) % FUSION_LOOP);
      fusionFrame(ctx, w, h, lt - FUSION_PRE, o);
      return;
    }
    const V = VIEWS[view] || P1;
    const KIT = window.WB_KIT;
    if (view === 'sizes' && KIT) { KIT.sizes(ctx, w, h, t || 0, o, { id: 'stormwing', level: 4, name: 'STORMWING', draw: drawStormwing, portrait: PORTRAIT }); return; }
    // (the framing measures the level tag, so the layout is rebuilt once the page's fonts are in,
    // and kept apart for frames drawn without the HUD)
    const key = (VIEWS[view] ? view : 'p1') + '|' + Math.round(w) + '|' + Math.round(h) + '|' + (red ? 1 : 0) + '|' + (o.ground ? 'g' : '') + '|' + (o.backdrop ? 'b' : '') + '|' + (o.hud === false ? 'h' : '') + '|' + fontsIn();
    let L = CACHE.get(key);
    if (!L || (o.ground && L._g !== o.ground)) {
      L = V.setup(w, h, o, red);
      L._g = o.ground;
      if (CACHE.size > 24) CACHE.clear();
      CACHE.set(key, L);
    }
    const lt = (((t || 0) % V.T) + V.T) % V.T;
    FRAME.h = h; FRAME.kit = !!KIT && o.hud !== false; FRAME.calls = [];
    FRAME.minY = o.hud !== false && view !== 'sizes' ? (KIT ? KIT.tagBottom(h, true, view === 'p1' || view === 'p2' || view === 'p3') + 4 : Math.max(10, h * 0.03) + hudFont(h) * 1.35 + 6) : 0;
    const fx = V.fx(L, lt);
    ctx.save();
    ctx.fillStyle = '#0a0f1c'; ctx.fillRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.clip();
    if (fx.shake > 0.05) {
      // a slow, heavy shake (about 5 swings a second, fading fast): never a strobe of edges
      const sx = Math.sin(lt * 34) * fx.shake, sy = Math.cos(lt * 29) * fx.shake * 0.7, sc = 1 + (fx.shake * 2.4) / w;
      ctx.translate(w / 2 + sx, h / 2 + sy); ctx.scale(sc, sc); ctx.translate(-w / 2, -h / 2);
    }
    if (typeof o.backdrop === 'function') o.backdrop(ctx, w, h, t || 0);
    else stage(ctx, w, h);
    if (view !== 'damage' && (typeof o.backdrop !== 'function' || o.drawGround)) drawGround(ctx, w, h, L.G);
    V.draw(ctx, L, lt);
    ctx.restore();
    if (fx.tint > 0.004) { ctx.fillStyle = rgba('#fff1a6', fx.tint); ctx.fillRect(0, 0, w, h); }
    if (o.hud !== false && KIT) {
      const r = KIT.tag(ctx, w, h, hudSpec(view));
      for (const c of FRAME.calls) KIT.callout(ctx, w, h, Object.assign({ level: 4, reduced: red, avoid: r }, c));
    } else if (o.hud !== false) {
      if (view !== 'sizes') hudTag(ctx, w, h, view === 'mega');
      hudCaption(ctx, w, h, V.caption);
    }
    FRAME.calls = [];
    ctx.restore();
  }

  // ======================================================================
  // ======================================================================================
  // THE ENTRANCE, THE VICTORY FINALE AND THE ESCAPE (Plan P task P15; spec 2.11, 2.16, 3.0, 3.4, 6.2, 6.12)
  //   entrance(ctx, s, k)  3.0 s: STORMWING descends out of the clouds to its hover. It drops in from high above the view,
  //                        wings held wide, fogged by the cloud it comes out of (clear of it over 0.2-1.8 s, fading in
  //                        over 0-1.0 s, wisps of cloud left behind it), slows (an ease-out over 0-2.6 s), flares nose-up
  //                        (2.0-2.8 s) and settles into s, the pose it lands on: its own idle motion runs into that
  //                        pose, so at k = 1 the frame is draw(ctx, s) exactly.
  //   finale(ctx, s, k)    4.0 s, the Victory finale from the pose of the final blow (s.mega: TEMPEST STORMWING). 0-1.2 s
  //                        it staggers (head thrown back, jaw open) and freezes in the air; the chest turbine overspins,
  //                        its light rising, and the light runs out from it along the hull's panel seams and into the
  //                        eyes; lightning starts to leak from the seams. 1.2-2.8 s cracks spread over the hull and the
  //                        wing arms with light bursting out of each in shafts, the shoulder plates work loose, and the
  //                        jet vanes shear off the wings one by one (wrist to elbow, the two wings in turn), each with a
  //                        burst of sparks, tumbling away as they fall (the storm arcs and damage smoke, held still by
  //                        the freeze, fade out as it begins). 2.8-3.3 s the turbine bursts in a ring of
  //                        lightning (gold, never white) over a gold and amber bloom, and the dragon comes apart: hull
  //                        halves, shoulder plates, fins, collar, neck sections, head, wing arms, legs and tail sections
  //                        are flung out through depth, tumbling, and fall away into the cloud sea (3.3-4.0 s, fading as
  //                        they sink) while smoke drifts and embers fall. TEMPEST STORMWING first blows its suit off,
  //                        0.3-1.45 s: the cannon pods and the jet engines first (spec 3.4), then the rest in the reverse
  //                        of the fusion order (the core shields, the tail stabiliser, the armour sleeves, the outer wing
  //                        sections); each heats at its socket, bursts off with sparks as its hatches spring open, and
  //                        tumbles away; then the same break-up, a bigger blast and a wider ring. At k = 0 the frame is
  //                        draw(ctx, s) (drawMega for the mega form) exactly.
  //   escape(ctx, s, k)    3.0 s, normal and mega: it climbs into its storm. It throws its head up, spreads its wings and
  //                        tucks its legs (0-0.7 s), beats harder and climbs (from 0.3 s), nose up and away through depth
  //                        toward the storm far overhead (it shrinks), into the storm's murk (fogged from 1.0 s); the storm's lightning
  //                        plays on it (1.6, 2.15 and 2.6 s) and it is gone into the cloud (fading over 2.0-3.0 s). At
  //                        k = 0 the frame is the pose exactly.
  // Each returns { particles } (sparks, chips and embers, smoke and cloud puffs drawn, for the game's budget; the vanes,
  // the suit parts and the body's pieces are parts, not particles). k is clamped to [0, 1] (NaN reads as 0). s.quality
  // 2 | 1 | 0 (default 2) draws 1, 0.6 or 0.35 of each particle system's live particles. s.reduced: the same lengths and
  // beats, calmer: no stagger, nothing travels (the overspin, the seams' light, the cracks and their light stay; the
  // vanes, the suit parts and at 2.8 s the body fade where they are), the blast is a soft bloom with no ring, and the
  // entrance and the escape fade in and out on the spot. A frame is a pure function of (s, k): nothing is kept between
  // calls and s is never written. Every part is drawn by the approved rig and painter (rig, buildBoss, addMega,
  // paintPart); a part that leaves the body is moved as a rigid body in the camera's space (rotated about its centre,
  // then carried), so its facets are lit afresh as it turns. The new code builds no gradient or colour string per frame
  // (unit glows cached per context, constant colours under globalAlpha) and makes no canvas; a fade draws the body once
  // with every alpha it sets scaled by the fade (faded()). The module never flashes or shakes the screen: the page does,
  // from the beats (flash, shake).
  // animBounds(kind, size, mega) -> { l, r, top } in tank heights from the start pose's ground point (s.x, s.groundY):
  //   the reach of everything these renderers draw over the finale's first 2.8 s, the escape's first 1.5 s and the
  //   entrance's last 1.5 s, either facing, from every approved start pose (measured, rounded up).
  // ======================================================================================
  // QA switch (renderers.mjs, Plan P), the WB_POSE_PROBE pattern: off unless a QA page sets globalThis.WB_ANIM_FX, read
  // once at the start of every renderer call.
  //   false     the body alone, in the same poses (the parts that have left it stay gone): no new light, particles,
  //             free parts (the sheared vanes, the blown-off suit parts, the body's pieces after the blast) or blast.
  //             The comfort check's twin frame.
  //   'nofree'  everything but the free parts (the check that they never blink as the body bursts).
  let AFX = true, AFREE = true;
  const afxRead = () => { const m = globalThis.WB_ANIM_FX; AFX = m !== false; AFREE = AFX && m !== 'nofree'; };
  const kOf = (k) => (k > 0 ? (k < 1 ? +k : 1) : 0);
  const AQ = [0.35, 0.6, 1];
  // (Plan C task C10, edit d; ruling C10-N5) s.cine, the cinema's detail level, wins over s.quality: 0.35 or less draws
  // quality 0, 0.6 or less quality 1, more quality 2
  const qOf = (s) => (typeof s.cine === 'number' ? (s.cine <= 0.35 ? 0 : s.cine <= 0.6 ? 1 : 2) : s.quality === 0 || s.quality === 1 ? s.quality : 2);
  // (ruling C10-N5) QA tally, inert unless a QA page sets globalThis.WB_ANIM_TALLY to an array: each burst's drawn
  // count is pushed as [count, 1]. Changes no pixel.
  const tal = (r) => { const T = globalThis.WB_ANIM_TALLY; if (Array.isArray(T)) T.push([r, 1]); return r; };
  const win = (T, a, b) => c01((T - a) / (b - a));                 // 0 before a, 1 after b
  const BLAST = 2.8;                                               // the final explosion, seconds into the finale

  // ---- new light: glows from unit gradients cached per context, lines and fills in constant colours -----------------
  // The glows' blue channel stays low, so screen-blending them never lifts a pixel to near-white (spec 6.2).
  const A_RGB = { gold: [255, 192, 40], amber: [255, 136, 30], hot: [255, 220, 96] };
  const A_GLOWS = new WeakMap();
  function glowU(ctx, x, y, r, key, a) {
    if (!AFX || !(a > 0.003) || !(r > 0.5) || !isFinite(x) || !isFinite(y)) return;
    let m = A_GLOWS.get(ctx);
    if (!m) { m = new Map(); A_GLOWS.set(ctx, m); }
    let g = m.get(key);
    if (!g) {
      const c = A_RGB[key], cs = (al) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + al + ')';
      g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1); g.addColorStop(0, cs(1)); g.addColorStop(0.42, cs(0.42)); g.addColorStop(1, cs(0)); m.set(key, g);
    }
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.translate(x, y); ctx.scale(r, r); ctx.globalAlpha = ga * Math.min(1, a); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = g; ctx.fillRect(-1, -1, 2, 2); ctx.restore();
  }
  const AC = {
    halo: 'rgb(255,168,40)', mid: 'rgb(255,201,40)', core: 'rgb(255,226,122)', crack: 'rgb(24,20,18)', shaft: 'rgb(255,186,40)', shaftIn: 'rgb(255,214,90)',
    smoke: 'rgb(60,64,74)', smoke2: 'rgb(88,94,108)', cloud: 'rgb(126,138,160)', storm: 'rgb(70,78,96)',
  };
  const A_CHIPS = ['#ffd23f', '#ff9a3c', '#ffe98a', '#ffb84d'];
  // a polyline of screen points [x0, y0, x1, y1, ...] lit as electricity: a screen-blended amber halo, then a gold body and
  // a hot core drawn over (source-over, so the core never lifts a pixel past its own colour: never white)
  function lightLine(ctx, p, w, a, closed) {
    if (!AFX || !(a > 0.01) || p.length < 4) return;
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    if (closed) ctx.closePath();
    ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = AC.halo; ctx.globalAlpha = ga * Math.min(1, 0.32 * a); ctx.lineWidth = w * 3.4; ctx.stroke();
    ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = AC.mid; ctx.globalAlpha = ga * Math.min(1, 0.75 * a); ctx.lineWidth = w * 1.5; ctx.stroke();
    ctx.strokeStyle = AC.core; ctx.globalAlpha = ga * Math.min(1, a); ctx.lineWidth = w * 0.6; ctx.stroke();
    ctx.restore();
  }
  // a jagged bolt from (ax, ay) to (bx, by): n points offset across the line (seeded), the ends fixed
  function boltPts(ax, ay, bx, by, seed, n, jag) {
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, p = [ax, ay];
    for (let i = 1; i < n; i++) { const f = i / n, o = (h2(seed, i) - 0.5) * L * jag * Math.sin(Math.PI * f); p.push(ax + dx * f + nx * o, ay + dy * f + ny * o); }
    p.push(bx, by);
    return p;
  }
  // a filled screen polygon at alpha a in a constant colour (screen-blended light, or source-over)
  function fillA(ctx, p, col, a, screen) {
    if (!(a > 0.004)) return;
    const ga = ctx.globalAlpha;
    ctx.save(); if (screen) ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = ga * Math.min(1, a); poly(ctx, col, p); ctx.restore();
  }

  // ---- particles: square chips and spark streaks, smoke and cloud puffs (deterministic, seeded) --------------------------
  // Each system first finds its live particles, then draws the first floor(live x share) of them for s.quality, so a
  // lower quality never draws more than its share of the live count.
  function chips(ctx, x, y, age, n, seed, sp, life, g, sz, q, a0, spread) {
    if (!AFX || !(age >= 0) || age > life || !isFinite(x) || !isFinite(y)) return 0;
    const live = [];
    for (let i = 0; i < n; i++) { const L = life * (0.55 + 0.45 * h2(seed, i + 0.5)); if (age <= L) live.push(i, L); }
    const m = nq(live.length / 2, q), ga = ctx.globalAlpha;
    for (let j = 0; j < m; j++) {
      const i = live[j * 2], L = live[j * 2 + 1];
      const an = a0 + (h2(i, seed) - 0.5) * 2 * spread, v = sp * (0.35 + 0.65 * h2(seed + 3, i));
      const vx = Math.cos(an) * v, vy = Math.sin(an) * v, px = x + vx * age, py = y + vy * age + 0.5 * g * age * age;
      const f = 1 - age / L, s2 = sz * (0.6 + 0.6 * h2(i, seed + 7));
      ctx.globalAlpha = ga * Math.min(1, 1.5 * f);
      if (v > sp * 0.75 && age < L * 0.6) {
        ctx.strokeStyle = A_CHIPS[i % 4]; ctx.lineWidth = Math.max(0.8, s2 * 0.5); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(px - vx * 0.035, py - (vy + g * age) * 0.035); ctx.lineTo(px, py); ctx.stroke();
      } else { ctx.fillStyle = A_CHIPS[i % 4]; ctx.fillRect(px - s2 / 2, py - s2 / 2, s2, s2); }
    }
    ctx.globalAlpha = ga;
    return tal(m);
  }
  // puffs: list of [x, y, r, a, seed] (screen px), drawn as soft lobed blobs in one constant colour
  function puffs(ctx, list, col, q) {
    if (!AFX || !list.length) return 0;
    const live = list.filter((p) => p[3] > 0.004 && isFinite(p[0]) && isFinite(p[1])), m = nq(live.length, q), ga = ctx.globalAlpha;
    for (let j = 0; j < m; j++) {
      const p = live[j];
      ctx.globalAlpha = ga * Math.min(1, p[3]); blob(ctx, p[0], p[1], p[2], p[2] * 0.82, p[4], col);
    }
    ctx.globalAlpha = ga;
    return tal(m);
  }

  // ---- fades: the body drawn once with every alpha it sets scaled (no layer canvas) --------------------------------------
  // While a fading body draws, a temporary own globalAlpha accessor on the context scales every value the approved painter
  // sets (its glints set globalAlpha outright); out-of-range values are ignored as the canvas ignores them, and the
  // caller's alpha is put back in finally. Overlapping parts show through each other a little while they fade. Without
  // a prototype accessor (another context type) the body is drawn unfaded.
  let A_FADE = 1, A_GA = null;
  const A_SHIM = { configurable: true, enumerable: false,
    get() { return A_GA.get.call(this) / A_FADE; },
    set(v) { if (v >= 0 && v <= 1) A_GA.set.call(this, v * A_FADE); } };
  function faded(ctx, a, fn) {
    if (!(a < 1) || Object.prototype.hasOwnProperty.call(ctx, 'globalAlpha')) return fn();
    if (!(a > 0.002)) return null;
    let pr = Object.getPrototypeOf(ctx), d = null;
    while (pr && !(d = Object.getOwnPropertyDescriptor(pr, 'globalAlpha'))) pr = Object.getPrototypeOf(pr);
    if (!d || !d.get || !d.set) return fn();
    const ga = d.get.call(ctx), wasGA = A_GA, wasF = A_FADE;
    A_GA = d; A_FADE = Math.max(1e-4, a);
    Object.defineProperty(ctx, 'globalAlpha', A_SHIM);
    try { d.set.call(ctx, ga * A_FADE); return fn(); } finally { delete ctx.globalAlpha; d.set.call(ctx, ga); A_GA = wasGA; A_FADE = wasF; }
  }

  // ---- the body, exactly as draw (drawStormwing) and drawMega build it, unpainted ------------------------------------------
  // (no pose probe: the probe records the approved draws only). prog / fly / hatch go to addMega as the fusion's do.
  function bodyOf(s, mega, prog, fly, hatch) {
    if (!mega) { const R = rig(s), C = bossCam(R, s), Ls = List(C); buildBoss(R, Ls); return { R, C, Ls, ms: s, mega: false, out: [] }; }
    s = Object.assign({}, s || {});
    const u = s.u > 0 ? s.u : 40;
    if (s.y != null && s.groundY == null) s.groundY = s.y + 50 * ((u * BOSS_S * 2) / 106.3) + (s.alt != null ? s.alt : 0.55) * u * UB;
    const ms = megaS(s), R = rig(ms);
    R.podAim = s.podAim;
    const C = bossCam(R, ms), Ls = List(C), wing = {}, out = [];
    addMega(R, Ls, prog || (() => 1), fly || null, { wingSlot: (sgn, id, item) => { (wing[sgn] = wing[sgn] || []).push({ id, item }); }, thrust: 1, out, hatch });
    buildBoss(R, Ls, { megaWing: wing });
    return { R, C, Ls, ms, mega: true, out };
  }
  // draw's own two steps: the ground shadow (at strength sh), then the list far to near
  function paintBody(ctx, Bd, items, sh) {
    if (sh > 0.004 && !Bd.ms.noShadow) {
      if (Bd.mega) shadowFx(ctx, Bd.C, [0, 0, 0], 62, 42, Bd.R.alt, sh);
      else shadowFx(ctx, Bd.C, [6, 0, 0], 46, 20, Bd.R.alt + 50 - 50, sh);
    }
    paintList(ctx, items ? { C: Bd.C, items } : Bd.Ls);
  }
  // the hover height the rig gives the pose (its own default when s.alt is left out; the mega form's 0.55)
  const altOf = (s, mega) => (s.alt != null ? s.alt : mega ? 0.55 : (s.act !== 'fly' && (s.phase || 1) === 3) ? 0 : s.act === 'fly' ? 2.1 : 0.85);
  const camPt = (C, q) => ap3(C.R, q);                               // a frame point in the camera's space
  const downOf = (C) => nrm3(dr3(C.Rc, [0, 1, 0]));                  // the world's down in the camera's space

  // the piece each item of a body list belongs to. lib() and mlib() build each template once, so a part is known by its
  // template; an effect (a function item) goes with the part pushed just before it (buildBoss and addMega push a part's
  // effects right after it), except the turbine faces ('fan', right after the turbine housing) and the storm arcs and
  // damage emitters ('fx', after the tail fin). Groups are the wings and the legs, far side first.
  function tagsOf(Bd) {
    const Lb = lib(), st = Bd.R.stage, M = new Map(), put = (T, tag) => M.set(T, tag);
    put(Lb.hull[st].near, 'hullN'); put(Lb.hull[st].far, 'hullF'); put(Lb.fins[st], 'fins'); put(Lb.paul[st], 'paulN'); put(Lb.paulF[st], 'paulF');
    put(Lb.duct[st], 'ductN'); put(Lb.ductF[st], 'ductF'); put(Lb.bayHole, 'bay'); put(Lb.bayDoor, 'bay');
    put(Lb.collar, 'collar'); put(Lb.barrel, 'collar'); put(Lb.muzzle, 'collar');
    Lb.neck.forEach((T, i) => put(T, 'neck' + i));
    for (const T of [Lb.head, Lb.jaw, Lb.eye, Lb.eyeF, Lb.brow, Lb.frill, Lb.horn, Lb.hornTip, Lb.hornStub]) put(T, 'head');
    Lb.tail.forEach((T, i) => put(T, i < 3 ? 'tail0' : 'tail1'));
    put(Lb.tailFin, 'tail1');
    if (Bd.mega) put(mlib().hatch, 'hatch');
    let wing = 0, leg = 0, prev = 'hullN', prevT = null, nh = 0;
    return Bd.Ls.items.map((it) => {
      let tag;
      if (it.g) tag = it.g.some((p) => p.T === Lb.upper) ? (wing++ ? 'wingN' : 'wingF') : (leg++ ? 'legN' : 'legF');
      else if (it.T) { tag = M.get(it.T) || prev; if (tag === 'hatch') tag = 'hatch' + nh++; }
      else tag = prevT === Lb.ductF[st] || prev === 'fan' ? 'fan' : prevT === Lb.tailFin || prev === 'fx' ? 'fx' : prev;
      prev = tag; prevT = it.T || null;
      return tag;
    });
  }
  // the camera-space centre of a set of projected parts (the mean of their vertices)
  function centreOf(parts) {
    let x = 0, y = 0, z = 0, n = 0;
    for (const it of parts) { const b = it.b; for (let j = 0; j < b.length; j += 5) { x += b[j]; y += b[j + 1]; z += b[j + 2]; n++; } }
    return n ? [x / n, y / n, z / n] : [0, 0, 0];
  }
  // a rigid move of projected parts in the camera's space: turned by angle a about the unit axis ax through c, then
  // carried by d (frame units). The screen points are projected again and paintPart lights each facet from its new
  // camera-space vertices, so the light slides across a part as it tumbles.
  function moveParts(parts, C, c, ax, a, d) {
    const Rm = mAxis(ax, a), out = [], Dm = C.D * 0.12;
    for (const it of parts) {
      const b0 = it.b, b = new Float32Array(b0.length);
      let z0 = 0, z1 = 0;
      for (let j = 0; j < b0.length; j += 5) {
        const x = b0[j] - c[0], y = b0[j + 1] - c[1], z = b0[j + 2] - c[2];
        const X = Rm[0] * x + Rm[1] * y + Rm[2] * z + c[0] + d[0], Y = Rm[4] * x + Rm[5] * y + Rm[6] * z + c[1] + d[1], Z = Rm[8] * x + Rm[9] * y + Rm[10] * z + c[2] + d[2];
        const p = C.D / Math.max(Dm, C.D - Z);
        b[j] = X; b[j + 1] = Y; b[j + 2] = Z; b[j + 3] = C.ox + X * p * C.K; b[j + 4] = C.oy + Y * p * C.K;
        z0 += b0[j + 2]; z1 += Z;
      }
      const n = b0.length / 5 || 1;
      out.push({ z: it.z + (z1 - z0) / n, T: it.T, b, C: it.C, fx: it.fx });
    }
    return out;
  }
  // a free part's flight: thrown at v (camera space, units / s) from its place, falling (g units / s^2 along down), turning
  // at w rad / s about its own axis; tau seconds after it left. Returns the moved parts.
  function flight(parts, C, c, v, dn, g, ax, w, tau) {
    const d = [v[0] * tau + 0.5 * g * dn[0] * tau * tau, v[1] * tau + 0.5 * g * dn[1] * tau * tau, v[2] * tau + 0.5 * g * dn[2] * tau * tau];
    return moveParts(parts, C, c, ax, w * tau, d);
  }
  // parts painted at alpha a inside the list (each as its own item, so pieces interleave in depth)
  function pushParts(items, parts, a) {
    if (!(a > 0.004)) return;
    for (const p of parts) items.push(a >= 1 ? p : { z: p.z, fn: (ctx) => { const ga = ctx.globalAlpha; ctx.globalAlpha = ga * a; paintPart(ctx, p); ctx.globalAlpha = ga; } });
  }
  // a seeded unit axis and a launch velocity: out from the blast centre bc (camera space) at speed sp, an upward kick and a
  // kick through depth
  const axisOf = (seed) => nrm3([h2(seed, 1) - 0.5, h2(seed, 2) - 0.5, h2(seed, 3) - 0.5]);
  function launch(c, bc, dn, sp, up, deep, seed) {
    let o = sub3(c, bc);
    if (len3(o) < 1e-3) o = [h2(seed, 4) - 0.5, -0.5, h2(seed, 5) - 0.5];
    o = nrm3(o);
    const z = (h2(seed, 6) - 0.5) * 2 * deep;
    return [o[0] * sp - dn[0] * up, o[1] * sp - dn[1] * up, o[2] * sp - dn[2] * up + z];
  }

  // ---- the finale's light on the body ----------------------------------------------------------------------------------
  // The hull's panel seams (body frame): the station rings 2-5 split into the near and far halves (loft ring indices
  // round the near flank and round the far flank), pushed out a touch to sit on the plates, and the turbine housing's rim.
  // t0: when the light reaches it, running out from the turbine (x 15).
  const SEAM_IX = { 1: [7, 8, 9, 0, 1, 2], '-1': [2, 3, 4, 5, 6, 7] };
  const A_SEAMS = [];
  function seamsOf(stage) {
    if (A_SEAMS[stage]) return A_SEAMS[stage];
    const rings = loftRings(HULL_ST, HN, DENTS[stage]), out = [];
    for (const i of [2, 3, 4, 5]) {
      const S = HULL_ST[i], yc = (S[1] + S[2]) / 2;
      for (const side of [1, -1]) out.push({ side, t0: 0.12 + (Math.abs(S[0] - 15) / 45) * 0.7, pts: SEAM_IX[side].map((k) => { const p = rings[i][k]; return [p[0], yc + (p[1] - yc) * 1.04, p[2] * 1.04]; }) });
    }
    for (const side of [1, -1]) { const pts = []; for (let j = 0; j <= 16; j++) { const a = (j / 16) * TAU; pts.push([15 + Math.cos(a) * 17.3, 1 + Math.sin(a) * 17.3, side * 16.9]); } out.push({ side, t0: 0.04, pts, rim: true }); }
    return (A_SEAMS[stage] = out);
  }
  // cracks on the hull: [station ring i, loft vertex k, the vertex it runs to on ring i + 1, side, start s]
  const CRACKS = [[3, 0, 9, 1, 1.24], [2, 9, 8, 1, 1.42], [4, 1, 0, 1, 1.58], [3, 8, 9, 1, 1.86], [3, 5, 4, -1, 1.32], [2, 4, 5, -1, 1.5], [4, 6, 5, -1, 1.7], [3, 3, 4, -1, 2.02]];
  // the light and lightning on the body at finale time T (before the blast): fn items pushed into items at the depth of
  // the part they sit on (the near hull's seams over the near hull, the far ones under it). gl scales all of it.
  function bodyLight(items, Bd, tags, T, gl, red) {
    if (!AFX || !(gl > 0.004)) return;
    const R = Bd.R, C = Bd.C, K = R.K, B3 = (p) => ap3(R.Mb3, p), its = Bd.Ls.items, dimA = 1 - 0.5 * c01(Bd.ms.dim || 0);
    const zOf = (tag, dz) => { const j = tags.indexOf(tag); return j >= 0 ? its[j].z + dz : null; };
    const zN = zOf('hullN', 0.02), zF = zOf('hullF', 0.02), zDN = zOf('ductN', 0.02), zDF = zOf('ductF', 0.02);
    const w = Math.max(0.7, 0.9 * K), A = gl * dimA;
    // the seams: each lights as the light reaches it and stays lit
    const seams = seamsOf(R.stage), lit = [];
    for (const S of seams) {
      const I = sm(win(T, S.t0, S.t0 + 0.45)) * A;
      if (I <= 0.01) continue;
      const pts = [];
      for (const p of S.pts) { const P = C.P(B3(p)); pts.push(P.x, P.y); }
      const z = S.rim ? (S.side > 0 ? zDN : zDF) : (S.side > 0 ? zN : zF);
      if (z == null) continue;
      lit.push({ S, pts, z, I });
      items.push({ z, fn: (ctx) => lightLine(ctx, pts, w * (S.rim ? 1.1 : 0.85), 0.85 * I, false) });
    }
    // light rising inside: a soft glow through the chest, the eyes lighting up from 0.15 s
    {
      const P = C.P(B3([15, 1, 0])), a = 0.32 * sm(win(T, 0, 1.0)) * A;
      if (zN != null) items.push({ z: zN + 0.01, fn: (ctx) => glowU(ctx, P.x, P.y, 34 * K * P.s, 'amber', a) });
      const ea = sm(win(T, 0.15, 1.0)) * A;
      for (const sg of [1, -1]) {
        const E = C.P(ap3(R.Mh, [16, -6, sg * 6.3]));
        items.push({ z: E.z + 0.7, fn: (ctx) => { glowU(ctx, E.x, E.y, 7 * K * E.s, 'hot', 0.75 * ea); } });
      }
    }
    // lightning leaking from the lit seams: short arcs that jump out and back between neighbouring seam points
    if (T > 0.45 && lit.length) {
      const rate = red ? 3 : 8, b = Math.floor(T * rate), env = Math.sin(Math.PI * (T * rate - b)), n = red ? 1 : Math.round(1 + 4 * win(T, 0.45, 2.4));
      for (let j = 0; j < n; j++) {
        const L = lit[Math.floor(h2(b, j + 1) * lit.length) % lit.length], np = L.pts.length / 2;
        if (np < 3) continue;
        const i0 = Math.floor(h2(j + 7, b) * (np - 2)), i1 = i0 + 2, seed = b * 13 + j;
        const pts = boltPts(L.pts[i0 * 2], L.pts[i0 * 2 + 1], L.pts[i1 * 2], L.pts[i1 * 2 + 1], seed, 5, 0.9);
        const a = env * L.I * (red ? 0.6 : 0.95);
        items.push({ z: L.z + 0.03, fn: (ctx) => lightLine(ctx, pts, w * 0.7, a, false) });
      }
    }
    // cracks with light bursting out of each in shafts (1.2-2.8 s), on the hull and the wing arms
    const rings = T > 1.2 ? loftRings(HULL_ST, HN, DENTS[R.stage]) : null;
    for (let j = 0; rings && j < CRACKS.length; j++) {
      const [ri, k0, k1, side, t0] = CRACKS[j], g = sm(win(T, t0, t0 + 0.5));
      if (g <= 0.01) continue;
      const S0 = HULL_ST[ri], S1 = HULL_ST[ri + 1];
      const a0 = rings[ri][k0], a1 = rings[ri + 1][k1], yc0 = (S0[1] + S0[2]) / 2, yc1 = (S1[1] + S1[2]) / 2, z = side > 0 ? zN : zF;
      if (z == null) continue;
      const np = 6, pts = [], fr = 0.15 + 0.85 * g;
      let mid = null, nrm = null;
      for (let i = 0; i <= np; i++) {
        const f = (i / np) * fr, jit = i && i < np ? (h2(j, i) - 0.5) * 3.2 : 0;
        const p = lerp3(a0, a1, f), yc = lerp(yc0, yc1, f), nv = nrm3([0, p[1] - yc, p[2]]), q3 = add3(add3(p, scl3(nv, 0.6)), [0, jit * (1 - Math.abs(nv[1])), jit * nv[1]]);
        const P = C.P(B3(q3)); pts.push(P.x, P.y);
        if (i === np >> 1) { mid = q3; nrm = nv; }
      }
      const I = A * (0.55 + 0.45 * g), along = nrm3(sub3(a1, a0)), Lsh = (red ? 14 : 26) * g, w0 = 2.2, w1 = 8;
      const c0 = C.P(B3(add3(mid, scl3(along, -w0)))), c1 = C.P(B3(add3(mid, scl3(along, w0))));
      const tip = add3(mid, scl3(nrm, Lsh)), c2 = C.P(B3(add3(tip, scl3(along, w1)))), c3 = C.P(B3(add3(tip, scl3(along, -w1))));
      const shaft = [c0.x, c0.y, c1.x, c1.y, c2.x, c2.y, c3.x, c3.y];
      const tipI = C.P(B3(add3(mid, scl3(nrm, Lsh * 0.7)))), inner = [c0.x * 0.7 + c1.x * 0.3, c0.y * 0.7 + c1.y * 0.3, c0.x * 0.3 + c1.x * 0.7, c0.y * 0.3 + c1.y * 0.7, tipI.x, tipI.y];
      items.push({ z: z + 0.04, fn: (ctx) => {
        const ga = ctx.globalAlpha; ctx.save(); ctx.globalAlpha = ga * 0.85; ctx.strokeStyle = AC.crack; ctx.lineWidth = w * 1.6; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke(); ctx.restore();
        lightLine(ctx, pts, w * 0.8, I, false);
        fillA(ctx, shaft, AC.shaft, 0.22 * I, true); fillA(ctx, inner, AC.shaftIn, 0.3 * I, true);
      } });
    }
    for (const [key, tag, t0] of [['wing3N', 'wingN', 1.5], ['wing3F', 'wingF', 1.66]]) {
      const W = R[key], g = sm(win(T, t0, t0 + 0.55)), z = zOf(tag, 0.01);
      if (!W || g <= 0.01 || z == null || dot3(C.dir(W.nOut), [0, 0, 1]) <= 0) continue;
      const pts = [], np = 6;
      let mid = null;
      for (let i = 0; i <= np; i++) {
        const f = 0.12 + (i / np) * 0.76 * (0.2 + 0.8 * g), p = add3(lerp3(W.S3, W.E3, f), scl3(W.nOut, 1.2));
        const q3 = i && i < np ? add3(p, [0, (h2(i, t0) - 0.5) * 3, 0]) : p, P = C.P(q3);
        pts.push(P.x, P.y); if (i === np >> 1) mid = q3;
      }
      const tipP = C.P(add3(mid, scl3(W.nOut, (red ? 10 : 20) * g))), m0 = C.P(add3(mid, [-2, 0, 0])), m1 = C.P(add3(mid, [2, 0, 0]));
      const shaft = [m0.x, m0.y, m1.x, m1.y, tipP.x, tipP.y], I = A * (0.5 + 0.5 * g);
      items.push({ z, fn: (ctx) => { lightLine(ctx, pts, w * 0.8, I, false); fillA(ctx, shaft, AC.shaft, 0.26 * I, true); } });
    }
  }
  // the turbine faces overspinning (the approved fan, run hotter and faster): replaces the 'fan' items. The spin adds an
  // angle that climbs ever faster from 0; 'over' (the approved fan's own glow control) rises with the inner glow.
  function overspin(items, Bd, tags, T, red) {
    const R = Bd.R, C = Bd.C, t = R.t, st = R.stage, li = R.light, low = R.hp < 0.35, Mb3 = R.Mb3;
    const sput = st >= 2 && !red ? 0.65 + 0.35 * Math.sin(t * 3.3) * Math.sin(t * 1.3) : 1;
    const spin = t * (red ? 2.2 : (low ? 15 : 10)) * sput + (red ? 0.35 : 1) * (6 * T + 9 * T * T + 2.4 * T * T * T);
    const over = (R.mode === 'special' ? 1 : R.phase === 3 ? 0.55 : 0) + 1.6 * sm(win(T, 0.05, 1.2)) + 0.6 * win(T, 1.2, BLAST);
    const B3 = (x, y, z) => ap3(Mb3, [x, y, z || 0]);
    const mk = (sg, ov) => fanIt(C, B3(15, 1, sg * 14.2), scl3(dr3(Mb3, [1, 0, 0]), sg), dr3(Mb3, [0, 1, 0]), 12.2, { seed: sg > 0 ? 0 : 1.2, t, red, light: li, spin, over: ov, bias: -0.6 });
    // buildBoss skips a face turned away (fanIt returns null), so the list holds the faces that show: each is matched to
    // its side by its depth (a face's depth does not depend on its options)
    const cand = [1, -1].map((sg) => [sg, mk(sg, 0)]).filter((c) => c[1]);
    for (let j = 0; j < items.length; j++) {
      if (tags[j] !== 'fan') continue;
      const c = cand.find((cc) => cc[1].z === items[j].z);
      if (c) items[j] = mk(c[0], over);
    }
  }

  // ---- the finale ---------------------------------------------------------------------------------------------------------
  // the vanes shear off wrist to elbow, near then far wing in turn (vane i of wing sgn at shearAt)
  const shearAt = (sgn, i) => 1.32 + i * 0.28 + (sgn < 0 ? 0.13 : 0);
  // TEMPEST's suit-off: the cannon pods and the jet engines first, then the rest in the reverse of the fusion order
  const SUIT = [['pod', 1, 0.3], ['pod', -1, 0.4], ['engine', 1, 0.52], ['engine', -1, 0.62], ['shield', 1, 0.76], ['shield', -1, 0.86], ['stab', 0, 0.98],
    ['armF', 1, 1.07], ['armF', -1, 1.13], ['armU', 1, 1.19], ['armU', -1, 1.25], ['wingx', 1, 1.35], ['wingx', -1, 1.44]];
  const suitAt = (id, sgn) => { for (const p of SUIT) if (p[0] === id && p[1] === sgn) return p[2]; return 99; };
  // the pose at finale time T (frozen from the blast on): it staggers (a decaying jolt, the head thrown back, the jaw
  // opening, the nose pitched up) and freezes (its clock stops: the wings hold their stroke); the shoulder plates work
  // loose and a hovering body sags a little in the break-up. Reduced: no stagger and no sag (nothing travels).
  function finPose(s, T, red, mega) {
    T = Math.min(T, BLAST);
    const t = s.t || 0, act = s.act || 'idle', jo = red ? 0 : Math.exp(-4.5 * T) * Math.sin(T * 16), rec = red ? 0 : 1 - Math.exp(-6 * T);
    const jaw0 = s.jaw != null ? s.jaw : ({ special: 0.62, attack: 0.46, fly: 0.12, move: 0.16 }[act] || 0.06) + (red ? 0 : 0.03 * Math.sin(t * 0.9));
    const lo = sm(win(T, 1.55, 2.6)), rat = red ? 0 : 0.05 * Math.sin(T * 9) * lo, pl = s.paulLift || [0, 0];
    return Object.assign({}, s, {
      pitch: (s.pitch || 0) - 0.09 * rec + 0.05 * jo, roll: (s.roll || 0) + 0.05 * jo,
      headAim: (s.headAim || 0) - 0.32 * rec + 0.12 * jo, neckBend: (s.neckBend || 0) - 0.18 * rec, tailCurl: (s.tailCurl || 0) + 0.3 * rec,
      jaw: lerp(jaw0, Math.max(jaw0, 0.5), red ? 0.4 * sm(win(T, 0, 1)) : rec),
      paulLift: [(pl[0] || 0) + (0.42 + rat) * lo, (pl[1] || 0) + (0.32 - rat) * lo],
      alt: red ? altOf(s, mega) : altOf(s, mega) * (1 - 0.12 * sm(win(T, 1.3, BLAST))),
    });
  }
  function finale(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, q = qOf(s), T = k * 4;
    if (!(T > 0)) { paintBody(ctx, bodyOf(s, mega), null, 1); return { particles: 0 }; }
    // the body at T (from the blast on, the pose at the blast), the suit parts that have left routed out of it
    const prog = mega ? (id, sgn) => (T >= suitAt(id, sgn) ? 0.5 : 1) : null;
    const fly = mega ? (id, sgn, Ms) => ({ M: Ms }) : null;
    const hatch = mega && !red ? (id, sgn) => 0.62 + 1.25 * eOut(win(T, suitAt(id, sgn), suitAt(id, sgn) + 0.3)) : null;
    const Bd = bodyOf(finPose(s, T, red, mega), mega, prog, fly, hatch);
    const R = Bd.R, C = Bd.C, K = R.K, tags = tagsOf(Bd), dn = downOf(C), Lb = lib(), st = R.stage, mf = mega ? 1.3 : 1;
    const bc = camPt(C, ap3(R.Mb3, [15, 1, 0])), bcS = C.P(ap3(R.Mb3, [15, 1, 0])), dimA = 1 - 0.5 * c01(Bd.ms.dim || 0);
    let parts = 0;
    const items = [], late = [];
    // the vanes: out of the wing groups as they shear (their parts, and where each was)
    const vanes = [];
    const body = Bd.Ls.items.map((it, j) => {
      const tg = tags[j];
      // the approved storm arcs (horn to horn, vane tip to vane tip) and damage emitters, held still by the frozen clock,
      // fade out as the break-up starts (an arc must not hang where a vane was); a spent one stays in the list as a no-op,
      // so the list keeps lining up with its tags
      if (tg === 'fx' && T > 1.15) { const fa = 1 - win(T, 1.15, 1.45); return { z: it.z, fn: fa > 0.004 ? (cx) => { const ga = cx.globalAlpha; cx.globalAlpha = ga * fa; it.fn(cx); cx.globalAlpha = ga; } : () => {} }; }
      if (!it.g || (tg !== 'wingN' && tg !== 'wingF')) return it;
      // the outside view lists each vane before its tip, wrist vane (i 0) last; the inside view reverses the group (tip
      // first, wrist vane first). A vane torn off by the damage look (the far wing's i 3 from 33%) is not there.
      const sgn = tg === 'wingN' ? 1 : -1, is = [4, 3, 2, 1, 0].filter((i) => !(st >= 2 && sgn < 0 && i === 3));
      const isV = (p) => p.T === Lb.vane[0] || p.T === Lb.vane[1], isTip = (p) => p.T === Lb.vaneTip || p.T === Lb.vaneBroke;
      let tipFirst = false;
      for (const p of it.g) { if (isV(p)) break; if (isTip(p)) { tipFirst = true; break; } }
      const pairs = [];
      it.g.forEach((p, m) => { if (isV(p)) { const tm = tipFirst ? m - 1 : m + 1; pairs.push(it.g[tm] && isTip(it.g[tm]) ? [m, tm] : [m]); } });
      if (tipFirst) is.reverse();
      const gone = new Set();
      pairs.forEach((pr, m) => {
        const i = is[m], ts = shearAt(sgn, i);
        if (i == null || T < ts) return;
        for (const x of pr) gone.add(x);
        vanes.push({ sgn, i, ts, parts: pr.map((x) => it.g[x]) });
      });
      return gone.size ? { z: it.z, g: it.g.filter((_, m) => !gone.has(m)) } : it;
    });
    // the light: inner glow 0-1.2 s, held through the break-up, gone into the blast
    const gl = T < BLAST || red ? 1 : 0;
    if (T < BLAST || red) {
      for (let j = 0; j < body.length; j++) items.push(body[j]);
      if (AFX) { overspin(items, Bd, tags, T, red); bodyLight(items, Bd, tags, T, gl, red); }
      // TEMPEST's suit parts heat at their sockets 0.15 s before they go
      if (mega && AFX) for (const [id, sgn, t0] of SUIT) {
        const h = win(T, t0 - 0.16, t0) * (1 - win(T, t0, t0 + 0.12));
        if (h <= 0.01) continue;
        const sg = sgn || 1, Ms = megaSocket(R, id, sg), P = C.P(ap3(Ms, sideV(MEGA_PARTS[id].lock, id, sg)));
        late.push((cx) => glowU(cx, P.x, P.y, 14 * K * P.s, 'hot', 0.8 * h * dimA));
      }
    }
    // the sheared vanes: flung and falling (reduced: fading where they were)
    if (AFREE) for (const V of vanes) {
      const tau = T - V.ts, c = centreOf(V.parts), seed = V.i * 7 + (V.sgn > 0 ? 1 : 2);
      if (red) { pushParts(items, V.parts, 1 - win(tau, 0, 0.35)); continue; }
      const v = launch(c, camPt(C, ap3(R.Mb3, [0, -20, 0])), dn, 18 + 12 * h2(seed, 9), 16, 25, seed);
      pushParts(items, flight(V.parts, C, c, v, dn, 220, axisOf(seed), (h2(seed, 8) > 0.5 ? 1 : -1) * (4.5 + 3 * h2(seed, 10)), tau), 1 - win(tau, 0.8, 1.3));
    }
    // the vanes' bursts at the root (sparks thrown outward)
    if (!red) for (const V of vanes) {
      const tau = T - V.ts;
      if (tau > 0.6) continue;
      const c = centreOf(V.parts), P = C.pc(c[0], c[1], c[2]);
      late.push((cx) => { parts += chips(cx, P.x, P.y, tau, 9, V.i * 3 + V.sgn, 90 * K, 0.5, 260 * K, Math.max(1.3, 1.2 * K), q, -Math.PI / 2, 1.6); });
    }
    // TEMPEST's blown-off suit parts (reduced: fading where they were)
    if (mega && AFREE) for (const o of Bd.out) {
      const t0 = suitAt(o.id, o.fsgn), tau = T - t0, pp = [o.item].concat(o.extras.filter((e) => e.T));
      if (red) { pushParts(items, pp, 1 - win(tau, 0, 0.4)); continue; }
      const c = centreOf(pp), seed = SUIT.findIndex((p) => p[0] === o.id && p[1] === o.fsgn) * 5 + 3;
      const v = launch(c, camPt(C, ap3(R.Mb3, [0, -16, 0])), dn, 30 + 15 * h2(seed, 9), 22, 30, seed);
      pushParts(items, flight(pp, C, c, v, dn, 230, axisOf(seed), (h2(seed, 8) > 0.5 ? 1 : -1) * (3 + 3 * h2(seed, 10)), tau), 1 - win(tau, 0.7, 1.2));
      if (tau < 0.6) { const P = C.P(ap3(o.M, sideV(MEGA_PARTS[o.id].lock, o.id, o.sgn))); late.push((cx) => { parts += chips(cx, P.x, P.y, tau, 10, seed, 100 * K, 0.5, 260 * K, Math.max(1.4, 1.3 * K), q, -Math.PI / 2, 1.8); }); }
    }
    // the blast: the body comes apart (reduced: it fades where it is)
    const tb = T - BLAST;
    let shadow = 1, bodyA = 1;
    if (tb >= 0) {
      shadow = red ? 1 - win(tb, 0, 0.8) : 1 - win(tb, 0, 0.12);
      if (red) bodyA = 1 - sm(win(tb, 0, 0.8));
      else if (AFREE) {
        const groups = new Map();
        body.forEach((it, j) => {
          const tg = tags[j];
          if (tg === 'fan' || tg === 'fx') return;
          const ps = it.g ? it.g.filter((p) => p.T) : it.T ? [it] : [];
          if (!ps.length) return;
          let G = groups.get(tg); if (!G) groups.set(tg, G = []);
          for (const p of ps) G.push(p);
        });
        let gi = 0;
        for (const [tg, ps] of groups) {
          const c = centreOf(ps), seed = 31 + gi++ * 11, v = launch(c, bc, dn, (70 + 60 * h2(seed, 9)) * mf, 55 * mf, 45, seed);
          const fadeAt = 3.25 + 0.1 * h2(seed, 11) - BLAST;
          pushParts(items, flight(ps, C, c, v, dn, 260, axisOf(seed), (h2(seed, 8) > 0.5 ? 1 : -1) * (2.2 + 3.5 * h2(seed, 10)), tb), 1 - win(tb, fadeAt, fadeAt + 0.55));
        }
      }
    }
    // paint: the shadow, the blast's bloom behind the parts, the parts and the light far to near, then the sparks, the
    // ring of lightning, the smoke and the embers over them
    const blastFx = (cx) => {
      if (!AFX || tb < 0) return;
      if (red) { const a = 0.55 * sm(win(tb, 0, 0.35)) * (1 - sm(win(tb, 0.35, 1.0))) * dimA; glowU(cx, bcS.x, bcS.y, 26 * K * mf, 'amber', a); glowU(cx, bcS.x, bcS.y, 14 * K * mf, 'gold', a); return; }
      const rr = 72 * K * mf * (0.35 + 0.65 * eOut(win(tb, 0, 0.12))), a = (1 - sm(win(tb, 0.1, 0.6))) * dimA;
      glowU(cx, bcS.x, bcS.y, rr, 'amber', 0.85 * a); glowU(cx, bcS.x, bcS.y, rr * 0.62, 'gold', 0.8 * a); glowU(cx, bcS.x, bcS.y, rr * 0.3, 'hot', 0.7 * a);
    };
    ctx.save();
    try {
      if (bodyA < 1) faded(ctx, bodyA, () => paintBody(ctx, Bd, items, shadow));
      else {
        if (shadow > 0.004 && !Bd.ms.noShadow) { if (Bd.mega) shadowFx(ctx, C, [0, 0, 0], 62, 42, R.alt, shadow); else shadowFx(ctx, C, [6, 0, 0], 46, 20, R.alt + 50 - 50, shadow); }
        blastFx(ctx);
        paintList(ctx, { C, items });
      }
      if (red && tb >= 0) blastFx(ctx);
      for (const f of late) f(ctx);
      if (AFX && !red && tb >= 0) {
        // the turbine bursts in a ring of lightning in its own plane (the body's x-y plane through the turbine)
        const ra = 1 - win(tb, 0.25, 0.5);
        if (ra > 0.01) {
          const r = (14 + 110 * (mega ? 1.45 : 1) * eOut(win(tb, 0, 0.45))), b = Math.floor(tb * 20), pts = [];
          for (let i = 0; i <= 48; i++) {
            const a = (i / 48) * TAU, rj = r * (1 + (i % 48 ? (h2(b, i) - 0.5) * 0.14 : 0)), P = C.P(ap3(R.Mb3, [15 + Math.cos(a) * rj, 1 + Math.sin(a) * rj, 0]));
            pts.push(P.x, P.y);
          }
          lightLine(ctx, pts, Math.max(0.9, 1.3 * K * mf), ra * dimA, true);
        }
        // embers and chips, smoke drifting up from where it burst
        parts += chips(ctx, bcS.x, bcS.y, tb, mega ? 50 : 36, 77, 330 * K * mf, 1.15, 300 * K, Math.max(1.5, 1.6 * K), q, -Math.PI / 2, Math.PI);
        const sm0 = [];
        const ns = mega ? 11 : 8;
        for (let i = 0; i < ns; i++) {
          const a = (i / ns) * TAU + h2(i, 5), d = (18 + 34 * eOut(win(tb, 0, 0.9))) * K * mf * (0.7 + 0.5 * h2(i, 6));
          const al = 0.34 * win(tb, 0.08, 0.3) * (1 - win(tb, 0.6, 1.2)) * dimA;
          sm0.push([bcS.x + Math.cos(a) * d, bcS.y + Math.sin(a) * d * 0.6 - 26 * K * tb, (10 + 16 * win(tb, 0, 1.2)) * K * mf * (0.8 + 0.4 * h2(i, 7)), al, i * 1.7]);
        }
        parts += puffs(ctx, sm0, AC.smoke, q);
      }
    } finally { ctx.restore(); }
    return { particles: parts };
  }
  // ---- the entrance ------------------------------------------------------------------------------------------------------
  // the pose at entrance time T (< 3): high above (7 hover units at the start, an ease-out down to the pose's own height by
  // 2.6 s), wings held wide, legs tucked, fogged by the cloud (the rig's own dim) until 1.8 s, a nose-up flare at the end;
  // its clock runs into the pose's own (t - 3 + T)
  function entPose(s, T, mega) {
    const d = 1 - eOut(win(T, 0, 2.6)), alt1 = altOf(s, mega), sp1 = s.spread != null ? s.spread : mega ? 0.32 : 0, dim1 = s.dim || 0;
    return Object.assign({}, s, {
      t: (s.t || 0) - (3 - T), alt: alt1 + 7 * d, spread: lerp(sp1, 0.7, d), legTuck: Math.max(s.legTuck != null ? s.legTuck : mega ? 1 : 0, c01(d * 1.4)),
      pitch: (s.pitch || 0) + 0.1 * d - 0.08 * Math.sin(Math.PI * win(T, 2.0, 2.8)), dim: lerp(dim1, 1, 1 - sm(win(T, 0.2, 1.8))),
    });
  }
  function entrance(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, q = qOf(s), T = k * 3;
    if (!(T < 3)) { paintBody(ctx, bodyOf(s, mega), null, 1); return { particles: 0 }; }
    if (red) { const Bd = bodyOf(s, mega); faded(ctx, sm(T / 3), () => paintBody(ctx, Bd, null, 1)); return { particles: 0 }; }
    const Bd = bodyOf(entPose(s, T, mega), mega), R = Bd.R, K = R.K;
    let parts = 0;
    ctx.save();
    try {
      faded(ctx, sm(win(T, 0, 1.0)), () => paintBody(ctx, Bd, null, 1));
      // wisps of the cloud it came out of, left behind as it drops (each where the body was when it shed it)
      if (AFX && T < 2.4) {
        const list = [], u = R.u, x = s.x || 0, G = s.groundY || 0;
        for (let i = 0; i < 12; i++) {
          const ti = 0.08 + i * 0.11, age = T - ti;
          if (age < 0 || age > 1.0) continue;
          const d = 1 - eOut(win(ti, 0, 2.6)), altPx = (altOf(s, mega) + 7 * d) * u * UB, hip = G - altPx - 50 * K;
          const ox = (h2(i, 1) - 0.5) * 110 * K, oy = (h2(i, 2) - 0.6) * 50 * K - 22 * K * age;
          list.push([x + ox, hip + oy, (8 + 12 * age) * K * (0.8 + 0.4 * h2(i, 3)), 0.3 * (1 - age) * win(age, 0, 0.12) * (1 - win(ti, 1.0, 1.4)), i * 2.1]);
        }
        parts += puffs(ctx, list, AC.cloud, q);
      }
    } finally { ctx.restore(); }
    return { particles: parts };
  }

  // ---- the escape --------------------------------------------------------------------------------------------------------
  // the pose at escape time T: head up, wings spread, legs tucked (0-0.7 s); its clock runs on, 1.8x from 0.3 s (harder
  // beats); it climbs from 0.3 s (4.2 hover units by 3 s) and, above all, away through depth toward the storm far
  // overhead (it shrinks to 0.38 of its size from 0.5 s), nose up, fogged into the storm's murk from 1.0 s: it stays in
  // the framed view while it goes, so its last second (the lightning, the closing cloud) is seen
  function escPose(s, T, mega) {
    const sp0 = s.spread != null ? s.spread : mega ? 0.32 : 0, lt0 = s.legTuck != null ? s.legTuck : mega ? 1 : 0, a = sm(win(T, 0, 0.7));
    return Object.assign({}, s, {
      t: (s.t || 0) + T + 0.8 * Math.max(0, T - 0.3), alt: altOf(s, mega) + 4.2 * sm(win(T, 0.3, 3)), spread: lerp(sp0, 0.85, a), legTuck: lerp(lt0, 1, a),
      pitch: (s.pitch || 0) - 0.3 * sm(win(T, 0.15, 0.9)), headAim: (s.headAim || 0) - 0.35 * a, roll: (s.roll || 0) * (1 - a),
      scale: (s.scale || 1) * (1 - 0.62 * sm(win(T, 0.5, 3))), dim: lerp(s.dim || 0, 0.85, sm(win(T, 1.0, 2.7))),
    });
  }
  function escape(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, q = qOf(s), T = k * 3;
    if (!(T > 0)) { paintBody(ctx, bodyOf(s, mega), null, 1); return { particles: 0 }; }
    if (red) { const Bd = bodyOf(s, mega); faded(ctx, 1 - sm(T / 3), () => paintBody(ctx, Bd, null, 1)); return { particles: 0 }; }
    const Bd = bodyOf(escPose(s, T, mega), mega), R = Bd.R, C = Bd.C, K = R.K, a = 1 - sm(win(T, 2.0, 3.0));
    let parts = 0;
    ctx.save();
    try {
      faded(ctx, a, () => paintBody(ctx, Bd, null, 1));
      if (AFX) {
        // the storm's lightning plays on it: a bolt from the murk above to a wing tip or the horns
        const Wn = R.wing3N;
        for (const [t0, j] of [[1.6, 0], [2.15, 1], [2.6, 2]]) {
          const e = win(T, t0, t0 + 0.2);
          if (e <= 0 || e >= 1) continue;
          const tgt = C.P(j === 1 || !Wn ? ap3(R.Mh, [-17, -27, 0]) : Wn.vaneTip(j ? 3 : 0)), h = 3 * R.u;
          const pts = boltPts(tgt.x + (h2(j, 4) - 0.5) * h * 0.8, tgt.y - h, tgt.x, tgt.y, 40 + j, 9, 0.5), al = Math.sin(Math.PI * e) * (0.5 + 0.5 * a);
          lightLine(ctx, pts, Math.max(0.9, 1.1 * K), al, false);
          glowU(ctx, tgt.x, tgt.y, 16 * K, 'gold', 0.5 * al);
        }
        // the storm's cloud closing round it as it goes
        if (T > 1.9) {
          const P = C.P(ap3(R.Mb3, [5, -10, 0])), list = [];
          for (let i = 0; i < 10; i++) {
            const an = (i / 10) * TAU + T * 0.6 * (i % 2 ? 1 : -1), d = (30 + 30 * h2(i, 2)) * K;
            list.push([P.x + Math.cos(an) * d, P.y + Math.sin(an) * d * 0.5, (16 + 12 * h2(i, 3)) * K, 0.3 * Math.sin(Math.PI * win(T, 1.9, 3.0)), i * 1.3]);
          }
          parts += puffs(ctx, list, AC.storm, q);
        }
      }
    } finally { ctx.restore(); }
    return { particles: parts };
  }

  // ---- beats and bounds -----------------------------------------------------------------------------------------------------
  const F = (a) => Object.freeze(a.map((b) => Object.freeze(b)));
  const entranceBeats = F([
    { t: 0, label: 'Out of the clouds', line: 'High above, Stormwing drops out of the cloud with its wings held wide.' },
    { t: 1.0, label: 'Clear of the cloud', line: 'It comes clear of the murk, the storm-grey armour and the gold turbine showing.' },
    { t: 2.0, label: 'Flare', line: 'It flares nose-up, wings beating, and slows to its hover.' },
    { t: 3.0, label: 'Fight', line: 'The clock starts.' },
  ]);
  const finaleBeats = F([
    { t: 0, label: 'Inner glow', line: 'It staggers and freezes; the chest turbine overspins and light runs out along every seam.' },
    { t: 1.2, label: 'Break-up', line: 'Cracks split the hull with light bursting through, and the jet vanes shear off the wings one by one.' },
    { t: 2.8, label: 'Final explosion', flash: 0.35, shake: 14, line: 'The turbine bursts in a ring of lightning and the dragon comes apart.' },
    { t: 3.3, label: 'Debris settles', line: 'The pieces tumble away into the cloud sea as the smoke drifts off.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ]);
  const finaleBeatsMega = F([
    { t: 0, label: 'Inner glow', line: 'TEMPEST STORMWING staggers and freezes; its turbine overspins and light runs out along every seam.' },
    { t: 0.3, label: 'Suit off', line: 'The cannon pods and the jet engines blow off first, then the shields, stabiliser, sleeves and wing sections.' },
    { t: 1.2, label: 'Break-up', line: 'Cracks split the hull with light bursting through, and the jet vanes shear off the wings one by one.' },
    { t: 2.8, label: 'Final explosion', flash: 0.45, shake: 14, line: 'The turbine bursts in a wide ring of lightning and the dragon comes apart.' },
    { t: 3.3, label: 'Debris settles', line: 'The pieces tumble away into the cloud sea as the smoke drifts off.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ]);
  const escapeBeats = F([
    { t: 0, label: 'Wings up', line: 'Stormwing throws its head up and spreads its wings.' },
    { t: 0.3, label: 'Climb', line: 'It beats hard and climbs, nose up, toward the storm overhead.' },
    { t: 1.6, label: 'Into the storm', line: 'Lightning plays on it as the murk closes round it.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ]);
  const escapeBeatsMega = F([
    { t: 0, label: 'Wings up', line: 'TEMPEST STORMWING throws its head up and spreads its wings, engines roaring.' },
    { t: 0.3, label: 'Climb', line: 'It climbs hard on its jet engines, nose up, toward the storm overhead.' },
    { t: 1.6, label: 'Into the storm', line: 'Lightning plays on it as the murk closes round it.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ]);
  // The reach measured by renderers.mjs (bounds: every approved start pose, either facing, on the magenta key, the union of
  // the pixels that differ from it) plus 0.02, rounded up to 0.1: [l, r, top] in tank heights. The mega entrance (the
  // harness has none: a mega form arrives by its fusion) was measured the same way, landing on every mega pose. The tops
  // are set by the wings raised in a beat (and, in the finale, the head thrown back and the vanes' sparks); the
  // escape's by the P2 flight's own height plus the first 1.5 s of the climb.
  const A_BOUNDS = {
    entrance: { S: [4.1, 4.1, 8.8], M: [4.7, 4.7, 9.8], L: [5.2, 5.3, 10.7], mega: [13, 13, 18.6] },
    finale: { S: [5, 5, 9.3], M: [5.7, 5.8, 10.2], L: [6.4, 6.5, 11.2], mega: [12.9, 13.3, 18.7] },
    escape: { S: [4.3, 4.4, 12.7], M: [5, 5, 13.1], L: [5.6, 5.6, 13.5], mega: [12.9, 12.9, 18.6] },
  };
  function animBounds(kind, size, mega) {
    const row = A_BOUNDS[kind] || A_BOUNDS.finale, b = mega ? row.mega : row[size === 'S' || size === 'L' ? size : 'M'];
    return { l: b[0], r: b[1], top: b[2] };
  }

  // ======================================================================================
  // THE GAME'S POSE (Plan C task C10, edit a; ruling C10-N2). With s.game the boss is drawn from the boss script:
  // s.pose is public/wb/boss-script.js artPoseAt's module-shaped pose (t, x01, groundY01, the view fields yaw,
  // headYaw, tailYaw, roll, spread, act, alt, charge, barrels, recoil, scale, dim, bay, vx, jaw, pitch, podAim,
  // wing where the script sets them, phase, size (none in the mega form, which drawMega draws at twice size S)
  // and mega) and s.P the projection ({x(x01), y(y01), u}). The drawing side adds what the script's header says
  // it adds: x = P.x(x01), groundY = P.y(groundY01), u (s.u, else P.u), vx x u (alt stays in hover units), hp
  // (s.hp, default 1; the damage stage follows from it) and reduced (s.reduced); s.qaPart, s.qaWorld, s.qaBone,
  // s.cine and s.quality pass through. Without s.game, s is drawn exactly as before.
  // ======================================================================================
  function gameS(s) {
    if (!s || !s.game) return s;
    const a = s.pose, P = s.P;
    if (!a || typeof a !== 'object' || typeof a.x01 !== 'number' || typeof a.groundY01 !== 'number') throw new TypeError('stormwing: s.game needs s.pose, the boss script\'s artPoseAt pose (with its x01 and groundY01)');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function') throw new TypeError('stormwing: s.game needs s.P = {x(x01), y(y01), u}');
    const u = s.u > 0 ? s.u : P.u;
    if (!(u > 0)) throw new TypeError('stormwing: s.game needs a tank height in px, s.u or s.P.u');
    const o = {};
    for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01') o[k] = Array.isArray(a[k]) ? a[k].slice() : a[k];
    o.x = P.x(a.x01); o.groundY = P.y(a.groundY01); o.u = u;
    if (a.vx !== undefined) o.vx = a.vx * u;
    o.hp = typeof s.hp === 'number' ? s.hp : 1;
    o.reduced = !!s.reduced;
    for (const k of ['qaPart', 'qaWorld', 'qaBone', 'cine', 'quality']) if (s[k] !== undefined) o[k] = s[k];
    return o;
  }
  // the weak spot's core where draw / drawMega draw it (bossInfo's weak): {x, y, r} in px, r the circle round the
  // chest turbine on the flank toward the viewer
  function coreAt(s, mega) {
    s = Object.assign({}, s || {});
    const ms = mega ? megaS(s) : s, R = rig(ms);
    return bossInfo(R, bossCam(R, ms)).weak;
  }

  // ======================================================================================
  // THE ATTACKS (Plan C task C10, edit c; ruling C10-N1): attacks[weaponId].draw(ctx, a, k, P) draws the AttackRecord
  // a, k seconds after a.t0, through P = { x(x01), y(y01), u, ground(x01) -> y01, from, layer: 'back' | 'front',
  // reduced, quality }: x01 / y01 fractions of the fight's frame (WB_FX .. WB_FX + WB_FW by WB_H world units,
  // public/wb/wb-const.js), u one tank height in px, from the boss's module-shaped pose (artPoseAt) at a.t0 + release
  // x (impactAt - t0) (attacks[id].release), 'back' drawn before the boss (the scorch marks) and 'front' after it.
  // Optional: P.at(kk), the boss's module-shaped pose kk s after t0, for what leaves the boss as it moves (without
  // it, P.from); P.tanks, the living tanks [{h, x01, y01}] (their ground points) at the impact, which Chain
  // Lightning strikes (without them its bolt strikes the ground 3 tank heights ahead of the boss). minion_wingling's
  // P.from is the wingling's {x01, face} (and y01, else it hovers 3 tank heights over the ground). The boss's
  // muzzles, bay, horns and pods are placed as draw / drawMega place the body through the same P (gameS), so
  // what leaves it lines up with the body drawn. Markers, damage numbers, callouts, shake and flash requests are not
  // drawn here: C12 draws its own. P.quality 2 | 1 | 0 (default 2; ruling C10-N11) thins each burst of particles to
  // nq(n, quality) (aq): a blast's sparks, chips and smoke puffs and a hit's spark rays. The shells, bombs, darts,
  // rails, bolts, the blasts' fireballs, rings and arcs are the attacks themselves, never thinned. The approved
  // scene() draws every weapon through these same pieces (lance, ordStorm, ordBomb, ordDart, ordRail, zap,
  // blast, hitSpark, scorch) with its own placements and times, so its frames are the frames it drew before. Here
  // the placements are DERIVED from the record (each rule marked below) and the art's own times are scaled into
  // [t0, impactAt] as the boss script scales the body's (ruling C9-F2): art time T = k off / Tk up to the impact
  // (Tk = (impactAt - t0) / 1000, off the art's impact time from the beat's start), then at the art's own speed.
  // ======================================================================================
  const WFX = 18900, WFW = 12000;                      // public/wb/wb-const.js WB_FX, WB_FW
  const mx01 = (wx) => (wx - WFX) / WFW;
  // a module-shaped pose's anchors drawn through P (infoOf; the mega form's pods, megaInfo)
  const infoAt = (a, P) => { const s = gameS({ game: true, pose: a, P, u: P.u, reduced: !!P.reduced }); return a.mega ? megaInfo(s) : infoOf(s); };
  function atkW(a, k, P, off, boss) {
    if (!a || typeof a !== 'object') throw new TypeError('stormwing attacks: a is an AttackRecord');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || !(P.u > 0) || typeof P.ground !== 'function') throw new TypeError('stormwing attacks: P = {x(x01), y(y01), u, ground(x01), from, layer}');
    if (P.layer !== 'back' && P.layer !== 'front') throw new TypeError('stormwing attacks: P.layer is \'back\' or \'front\', not ' + String(P.layer));
    if (boss && (!P.from || typeof P.from !== 'object' || typeof P.from.x01 !== 'number')) throw new TypeError(`stormwing ${a.weapon}: P.from, the boss's artPoseAt pose at release`);
    const Tk = (a.impactAt - a.t0) / 1000, x0 = P.x(0), fw = P.x(1) - x0;
    const W = { u: P.u, red: !!P.reduced, q: P.quality === 0 || P.quality === 1 ? P.quality : 2, h: P.y(1) - P.y(0) };
    W.tl = !(Tk > 0) ? k : k <= Tk ? (k * off) / Tk : off + (k - Tk);
    const kOf = (tt) => (!(Tk > 0) ? tt : tt <= off ? (tt * Tk) / off : Tk + (tt - off));
    W.at = (tt) => (typeof P.at === 'function' ? P.at(kOf(tt)) : P.from);     // the boss's pose at art time tt
    W.gx = (wx) => P.x(mx01(wx));                                              // a marker's world x in px
    W.gy = (x) => P.y(P.ground((x - x0) / fw));                                // the ground under px x
    return W;
  }
  const markerOf = (a, kind, id) => {
    const m = (a.markers || []).find((q) => q && q.k === kind);
    if (!m) throw new RangeError(`stormwing ${id}: record ${a.id} has no ${kind} marker`);
    return m;
  };
  const circlesOf = (a, id) => {
    const cs = (a.markers || []).filter((m) => m && m.k === 'circle');
    if (!cs.length) throw new RangeError(`stormwing ${id}: record ${a.id} has no circle marker`);
    return cs;
  };
  const FLASH = [[0, 'rgba(255,246,214,0.95)'], [0.4, 'rgba(255,214,63,0.8)'], [1, 'rgba(255,150,40,0)']];
  // ---- broadside (P1): the shells leave the collar battery 1.5 s into the beat (its markers' 1.5 s), 0.07 s
  // apart, each 0.95 + 0.03 i s in flight (the first lands 2.45 s in) ----
  const BROAD = { fire: 1.5, off: 2.45 };
  function drawBroadside(ctx, a, k, P) {
    const W = atkW(a, k, P, BROAD.off, true), cs = circlesOf(a, 'broadside'), u = W.u, ub = u * UB, g = W.h * 1.7, tl = W.tl;
    const info = P.layer === 'front' ? infoAt(P.from, P) : null;
    cs.forEach((c, i) => {
      // DERIVED: shell i from muzzle i mod 5 (at the release pose, the volley's) to circle i's centre on the ground
      const tx = W.gx(c.x), ty = W.gy(tx), T = 0.95 + i * 0.03, t0 = BROAD.fire + i * 0.07;
      if (P.layer === 'back') { scorch(ctx, tx, ty, tl - (t0 + T), u * 0.9); return; }
      const m = info.muzzles[i % 5], v = [(tx - m.x) / T, (ty - m.y - 0.5 * g * T * T) / T], ag = tl - t0;
      if (ag >= 0 && ag < 0.1) lance(ctx, m.x, m.y, Math.atan2(v[1], v[0]), ub * (0.9 - ag * 5), ub * 0.32, FLASH);
      if (ag >= 0 && ag < T) ordStorm(ctx, m.x + v[0] * ag, m.y + v[1] * ag + 0.5 * g * ag * ag, Math.atan2(v[1] + g * ag, v[0]), Math.max(4, ub * 0.2), tl);
      blast(ctx, tx, ty, tl - (t0 + T), u * 0.66, i * 7 + 2.1, W.red, { flash: i === 0 || i === 4, W });
    });
  }
  // ---- carpet_bomb (P2): four bombs from the bay 0.88, 1.13, 1.38 and 1.63 s after the strip shows, each 0.62 s
  // falling (the first lands 1.5 s in) ----
  const BOMB = { drop: [0.88, 1.13, 1.38, 1.63], fall: 0.62, off: 1.5 };
  function drawBombs(ctx, a, k, P) {
    const W = atkW(a, k, P, BOMB.off, true), st = markerOf(a, 'strip', 'carpet_bomb'), u = W.u, tl = W.tl, T = BOMB.fall;
    // DERIVED: they land evenly along the strip, 0.8 tank heights in from its ends (as the approved strip holds
    // them), from the end nearer the boss's bay at the first drop; each from the bay at its own drop's pose
    const lo = W.gx(Math.min(st.x0, st.x1)) + u * 0.8, hi = W.gx(Math.max(st.x0, st.x1)) - u * 0.8;
    const bay0 = P.layer === 'front' ? infoAt(W.at(BOMB.drop[0]), P).bay : null, fwd = !bay0 || Math.abs(bay0.x - lo) <= Math.abs(bay0.x - hi);
    BOMB.drop.forEach((rt, j) => {
      const xl = lerp(fwd ? lo : hi, fwd ? hi : lo, j / 3), yl = W.gy(xl);
      if (P.layer === 'back') { scorch(ctx, xl, yl, tl - (rt + T), u * 0.9); return; }
      const ag = tl - rt;
      if (ag >= 0 && ag < T) {
        const bay = j ? infoAt(W.at(rt), P).bay : bay0, vx = (xl - bay.x) / T, gg = (2 * (yl - bay.y)) / (T * T);
        ordBomb(ctx, bay.x + vx * ag, bay.y + 0.5 * gg * ag * ag, Math.atan2(gg * ag, vx) + (W.red ? 0 : 0.15 * Math.sin(ag * 20 + rt)), Math.max(4, u * UB * 0.24));
      }
      blast(ctx, xl, yl, tl - (rt + T), u * 0.78, (rt + 2.07) * 10, W.red, { W });
    });
  }
  // ---- chain_lightning (P3): the horns charge 1.5 s (the boss's own charge), then the bolt strikes, jumping on
  // 0.12 s a tank ----
  const CHAIN = { off: 1.5, hop: 0.12, reach: 800 };
  function drawChain(ctx, a, k, P) {
    const W = atkW(a, k, P, CHAIN.off, true), mk = markerOf(a, 'chain', 'chain_lightning'), u = W.u, ag0 = W.tl - CHAIN.off;
    if (P.layer !== 'front' || !(ag0 >= 0 && ag0 < 0.75)) return;
    // DERIVED: the struck tanks as the server strikes them (attacks.js land): the marked tank, then every tank
    // within 800 world units of a struck one, each at its middle (half a tank height over its ground point)
    const all = Array.isArray(P.tanks) ? P.tanks.filter((q) => q && typeof q.x01 === 'number' && typeof q.y01 === 'number') : [];
    const first = all.find((q) => q.h === mk.h);
    let pts;
    if (first) {
      const struck = [first], rest = all.filter((q) => q !== first);
      for (let i = 0; i < struck.length; i++) for (let j = rest.length - 1; j >= 0; j--) if (Math.abs(rest[j].x01 - struck[i].x01) * WFW <= CHAIN.reach) struck.push(rest.splice(j, 1)[0]);
      pts = struck.map((q) => ({ x: P.x(q.x01), y: P.y(q.y01) - u * 0.5 }));
    } else {
      const x = P.x(P.from.x01) + (Math.cos(P.from.yaw || 0) >= 0 ? 1 : -1) * 3 * u;
      pts = [{ x, y: W.gy(x) - u * 0.5 }];
    }
    const horn = infoAt(P.from, P).horns[1], hit = [];
    pts.forEach((q, j) => {
      const ak = ag0 - j * CHAIN.hop, from = hit.length ? hit.reduce((m, p) => (Math.abs(p.x - q.x) < Math.abs(m.x - q.x) ? p : m)) : horn;
      if (ak >= 0 && ak < 0.6) {
        const al = ak < 0.45 ? 1 : 1 - (ak - 0.45) / 0.15, seed = W.red ? j * 5 + 4.5 : Math.floor(W.tl * 11) * 3 + j;
        zap(ctx, from.x, from.y, q.x, q.y, seed, Math.max(1.6, u * 0.085), al, 0.2, u * 0.9);
        for (let bq = 0; bq < 2; bq++) {
          const m = mid([from.x, from.y], [q.x, q.y], 0.3 + 0.3 * bq), an = Math.atan2(q.y - from.y, q.x - from.x) + (bq ? 0.7 : -0.7);
          zap(ctx, m[0], m[1], m[0] + Math.cos(an) * u * 1.1, m[1] + Math.sin(an) * u * 1.1, seed + 9 + bq, Math.max(1, u * 0.045), al * 0.75, 0.4);
        }
        if (ak < 0.5) hitSpark(ctx, q.x, q.y, ak, Math.max(5, u * 0.35), W.red, false, W);
      }
      hit.push(q);
    });
  }
  // ---- railstorm (mega): the pods lock on 1.2 s into the beat and fire 1.5 s later, a rail each 0.16 s from pod
  // k mod 2, 0.3 + 0.03 k s in flight (the first lands 3.0 s in: the lock and the first impact fall on the
  // record's lockAt and impactAt) ----
  const RAIL = { fire: 2.7, gap: 0.16, off: 3.0 };
  function drawRail(ctx, a, k, P) {
    const W = atkW(a, k, P, RAIL.off, true), cs = circlesOf(a, 'railstorm'), u = W.u, ub = u * UB, tl = W.tl;
    cs.forEach((c, j) => {
      // DERIVED: rail j at circle j (half a tank height over its ground point's quarter), from the pods at its own
      // firing pose (a base-form pose has no pods: the middle muzzle)
      const tf = RAIL.fire + j * RAIL.gap, T = 0.3 + 0.03 * j, x = W.gx(c.x), y = W.gy(x) - u * 0.25;
      if (P.layer === 'back') { scorch(ctx, x, W.gy(x), tl - (tf + T), u * 0.9); return; }
      const ag = tl - tf;
      if (ag >= 0 && ag < T) {
        const mi = infoAt(W.at(tf), P), pd = mi.pods ? mi.pods[j % 2] : mi.muzzles[2], an = Math.atan2(y - pd.y, x - pd.x);
        if (ag < 0.08) lance(ctx, pd.x, pd.y, an, ub * (1.2 - ag * 8), ub * 0.3, FLASH);
        const kk = ag / T;
        ordRail(ctx, lerp(pd.x, x, kk), lerp(pd.y, y, kk) - Math.sin(Math.PI * kk) * u * 0.3, an, Math.max(4, ub * 0.24), tl);
      }
      blast(ctx, x, y, tl - (tf + T), u * 0.7, tf * 10, W.red, { flash: j === 0, W });
    });
  }
  // ---- minion_wingling (P2): its dart, 0.35 s in flight, then the hit's sparks ----
  const DART = { flight: 0.35, spark: 0.55 };
  function drawDart(ctx, a, k, P) {
    const W = atkW(a, k, P, DART.flight, false), m = P.from;
    if (P.layer !== 'front') return;
    if (!m || typeof m.x01 !== 'number') throw new TypeError('stormwing minion_wingling: P.from is the wingling\'s {x01, face}');
    // DERIVED: the wingling where P.from puts it (y01, else 3 tank heights over the ground), its chin gun 0.6 and
    // 0.25 of its size ahead and below (P2's bolts), at the strip's middle, else 3 tank heights ahead, 0.3 of a
    // tank height over the ground
    const u = W.u, uw = u * WING_K, face = m.face === -1 ? -1 : 1, x = P.x(m.x01), y = typeof m.y01 === 'number' ? P.y(m.y01) : W.gy(x) - 3 * u;
    const st = (a.markers || []).find((q) => q && q.k === 'strip'), tx = st ? W.gx((st.x0 + st.x1) / 2) : x + face * 3 * u, ty = W.gy(tx) - u * 0.3;
    const sx = x + face * uw * 0.6, sy = y + uw * 0.25, ag = W.tl;
    if (ag >= 0 && ag < DART.flight) { const kk = ag / DART.flight; ordDart(ctx, lerp(sx, tx, kk), lerp(sy, ty, kk), Math.atan2(ty - sy, tx - sx), Math.max(3, uw * 0.16)); }
    else if (ag >= DART.flight && ag < DART.flight + DART.spark) hitSpark(ctx, tx, ty, ag - DART.flight, Math.max(4, u * 0.22), W.red, false, W);
  }
  const ATTACKS = {
    broadside: { release: BROAD.fire / BROAD.off, draw: drawBroadside },
    carpet_bomb: { release: BOMB.drop[0] / BOMB.off, draw: drawBombs },
    chain_lightning: { release: 1, draw: drawChain },
    railstorm: { release: RAIL.fire / RAIL.off, draw: drawRail },
    minion_wingling: { release: 0, draw: drawDart },
  };

  (window.WB_BOSSES = window.WB_BOSSES || {}).stormwing = {
    id: 'stormwing',
    name: 'STORMWING',
    level: 4,
    word: 'EXTREME',
    arena: 'citadel',
    weakSpot: 'The chest turbine: a glowing yellow fan that runs right through its chest, so it shows on both flanks. Hits there do double damage (x2).',
    weapons: [
      { name: 'Broadside', desc: 'A collar of five cannons fires a fan of five storm shells that crackle as they fly. Each landing spot is marked first.', marker: 'circle' },
      { name: 'Carpet Bomb', desc: 'Flies low over one side and drops a line of bombs from its belly bay along a red strip.', marker: 'strip' },
      { name: 'Chain Lightning', desc: 'A bolt from its horns hits one tank, then jumps to every tank parked close by. Spread out to break the chain.', marker: 'line' },
    ],
    phases: [
      { name: 'Hover', range: '100-66%', desc: 'Hovers on its wing turbines above the central citadel, turns round (through a real 3/4 view) to face each side and fires Broadsides.' },
      { name: 'Sky Raid', range: '66-33%', desc: 'Takes off and flies a loop round the arena, in front of the islands and behind them, banking through each turn; makes Carpet Bomb runs and summons WINGLINGS.' },
      { name: 'Storm Crown', range: '33-0%', desc: 'Lands hard on the citadel (Thunderclap ring), a storm gathers far overhead and it calls Chain Lightning on clustered tanks.' },
    ],
    // the four damage looks in the shared shape { range, name, desc } (look kept for older pages)
    damage: [
      { range: '100-66%', name: 'Clean', desc: 'Clean storm-grey armour with light scuffs.', look: 'Clean storm-grey armour with light scuffs.' },
      { range: '66-33%', name: 'Dented', desc: 'Dents in the hull, two armour panels torn off (live wires spark inside, a torn flap sticks out), a cracked shoulder plate, the tip of a wing vane snapped off, thin smoke.', look: 'Dents in the hull, two armour panels torn off (live wires spark inside, a torn flap sticks out), a cracked shoulder plate, the tip of a wing vane snapped off, thin smoke.' },
      { range: '33-10%', name: 'Torn open', desc: 'Glowing internals show through the open back, a spine fin and a horn snapped off, a vane missing from the far wing, the tail fin bent, the turbine housing cracked and leaking arcs, small flickering fires on a wing engine and the back.', look: 'Glowing internals show through the open back, a spine fin and a horn snapped off, a vane missing from the far wing, the tail fin bent, the turbine housing cracked and leaking arcs, small flickering fires on a wing engine and the back.' },
      { range: 'under 10%', name: 'Critical', desc: 'Its eyes, core and storm strips dip and flicker, a shoulder plate hangs off one hinge and swings, a wing engine sputters, more small fires and smoke.', look: 'Critical: its eyes, core and storm strips dip and flicker, a shoulder plate hangs off one hinge and swings, a wing engine sputters, more small fires and smoke.' },
    ],
    minion: { name: 'WINGLING', desc: 'A pocket STORMWING (its own kind): the same horned head, its own glowing turbine core and jet-vane wings, summoned through lightning portals in phase 2. It strafes tanks with yellow bolts from a chin gun; one hit downs it and it drops a supply crate that refills specials.' },
    mega: {
      name: 'TEMPEST STORMWING',
      desc: 'At 15+ players STORMWING calls in its own war hardware and suits up mid-air into a storm-dragon gunship twice its size: a second pair of jet engines on its hips, outer turbine wing sections with ducted fans, armoured sleeves round both wing arms, twin cannon pods under its shoulders, a tri-fin tail stabiliser, and a storm-core shield round its chest turbine (the weak spot, still open).',
      weapon: { name: 'Railstorm', desc: 'The two cannon pods lock on to several tanks at once (a red circle under each), then fire a rail-shell at each one. Keep driving to slip the lock.', marker: 'circle' },
      weapons: [
        { name: 'Railstorm', desc: 'The two cannon pods lock on to several tanks at once (a red circle under each), then fire a rail-shell at each one. Keep driving to slip the lock.', marker: 'circle' },
      ],
      parts: ['jet engines', 'outer turbine wing sections', 'wing armour sleeves', 'cannon pods', 'tail stabiliser', 'storm-core shield'],
      fusion: 'It rears and fires a lightning beacon (0-0.8 s); the jet engines, the outer wing sections, the armour sleeves, the cannon pods, the tail stabiliser and the core shield fly in through depth and lock on in that order (0.8-4.4 s); power surges and it grows to twice its size (4.4-5.4 s); it roars, wings spread, as the name card comes up (5.4-6.0 s). Firing pauses for the 6 s; every player sees the same frame.',
    },
    // the fusion storyboard's beats (t = beat start in s, 0..6), for scrubbers and captions
    fusionBeats: [
      { t: 0, label: 'The call', line: 'Stormwing rears, throws its wings up and fires a lightning beacon from its horns into the storm.' },
      { t: 0.78, label: 'Engines', line: 'Two jet engines tumble out of the storm; the hip hatches swing open and snap shut on them as clamp jaws.' },
      { t: 1.4, label: 'Wing sections', line: 'It throws its wings wide; outer turbine sections arrive edge-first and slide out along each forearm.' },
      { t: 2.02, label: 'Armour', line: 'The shoulder plates lift, armoured sleeves roll round the wing arms and the plates slam down over them.' },
      { t: 2.68, label: 'Cannon pods', line: 'Two cannon pods rise from below, tumbling, into hardpoint hatches under the shoulders.' },
      { t: 3.18, label: 'Stabiliser', line: 'The tail curls up to meet a tri-fin stabiliser that slides onto its tip and locks.' },
      { t: 3.62, label: 'Core shield', line: 'It throws its chest out; two shield rings spin in like saw blades and seat round the turbine.' },
      { t: 4.4, label: 'Power surge', line: 'Arcs race between the new parts and it grows from size L to the mega form.' },
      { t: 5.4, label: 'Reveal', line: 'TEMPEST STORMWING roars, wings spread full, as the name card slides up.' },
    ],
    views: ['p1', 'p2', 'p3', 'minion', 'mega', 'sizes', 'turn', 'damage', 'fusion'],
    loops: { p1: 10, p2: 12, p3: 12, minion: 8, mega: 12, sizes: 6, turn: 7.2, damage: 8, fusion: FUSION_LOOP },
    fusionLength: FUSE_T,
    fusionLetterbox,
    portrait: PORTRAIT,
    heights: { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 },     // tank heights (REVISION 2 ladder), the same scale rule for all five bosses
    // (Plan C task C10, edit a) with s.game, s.pose and s.P: the boss script's pose, converted by gameS
    draw: (ctx, s, extraBuild) => drawStormwing(ctx, gameS(s), extraBuild),
    drawMinion: drawWingling,
    drawMega: (ctx, s) => drawMega(ctx, gameS(s)),
    fusion,
    scene,
    coreAt: (s) => coreAt(gameS(s), false), coreAtMega: (s) => coreAt(gameS(s), true),
    // Plan P task P15: the entrance, the Victory finale and the escape (see the block above the registry)
    entrance: (ctx, s, k) => entrance(ctx, gameS(s), k), finale: (ctx, s, k) => finale(ctx, gameS(s), k), escape: (ctx, s, k) => escape(ctx, gameS(s), k), animBounds,
    attacks: ATTACKS, entranceLength: 3, finaleLength: 4, escapeLength: 3,
    entranceBeats, finaleBeats, finaleBeatsMega, escapeBeats, escapeBeatsMega,
  };
})();
