// Cannons & Canyons -- World Boss PREVIEW: L5 ECLIPSE WARDEN (boss module), REVISION 2.
//
// A classic script (no modules, no network). It registers
//   (window.WB_BOSSES = window.WB_BOSSES || {}).warden
// with the roster facts and these canvas renderers:
//   draw(ctx, s)        the Warden itself (a rig of layered 3D parts, see "3D ENGINE")
//   drawMinion(ctx, s)  a TEMPLE SENTINEL (its phase-2 minion, also a 3D rig)
//   drawMega(ctx, s)    the ECLIPSE TITAN: the Warden itself ascended, wearing its temple relics
//   scene(ctx, w, h, t, view, o)  a self-contained animated demo
//   fusion(ctx, w, h, t, o)       the 6 s mega fusion, t = 0..6, a PURE function of t
//   (Plan C task C10) draw, drawMega, entrance, finale and escape also take the boss script's pose (s.game, see THE
//   GAME'S POSE above the public API) and answer the hit volumes' bone pass (s.qaPart / s.qaBone, THE BONE PASS);
//   coreAt(s) / coreAtMega(s) place the weak spot's core; attacks[weaponId].draw(ctx, a, k, P) draws the server's
//   attacks (THE ATTACKS)
//
// s = { t        seconds (drives every idle/act animation)
//       x        screen x of the boss's ground point (between its feet)
//       groundY  screen y of the ground under it
//       u        one player tank's on-screen HEIGHT in px (WB_TANK_INFO.heightPerR * r)
//       face     -1..1  facing: -1 left, 1 right, 0 straight at the camera. A continuous value is a
//                real 3D turn (yaw), not a flip: the body swings through its 3/4 views.
//       headFace optional -1..1: the head's own facing (it leads a turn); default = face
//       turnStep optional 0..1: progress through a turn, the feet step round with it
//       size     'S' | 'M' | 'L'  (REVISION 2: S = 4.0 tank heights feet-to-crown, M 4.6, L 5.2;
//                the eclipse halo rises above the crown. drawMega is 8.0 (2x S), drawMinion 1.3u)
//       phase    1 | 2 | 3   (the eclipse on its halo closes: partial, deep, TOTAL)
//       act      'idle' | 'move' | 'attack' | 'fly' | 'special'
//       hp       0..1  DAMAGE LOOKS (stone, unique to this boss): 100-66 hairline scuffs;
//                66-33 cracks, a chipped pauldron, dust trickling; 33-0 broken fin, crest spike and
//                halo segments, fissures glowing, the gold dimming, chunks breaking off and falling;
//                under 10% critical: a lower arm broken off, the halo cracked loose and hanging askew,
//                a mask corner sheared away, dull gold, fissures pulse, eyes and glyphs flicker.
//       reduced  bool  (calmer motion: no flashes, slower loops)
//       alt      optional px the feet hover above groundY (default: 0, or ~0.45 H when flying)
//       pose     optional explicit pose weights (the scenes use this; see makeQ)
//       oz       optional, QA only (Plan P task P2): the p2/p3 figure-eight's depth offset (q.oz3; see sceneS) }
//
// scene(ctx, w, h, t, view, o): t in SECONDS, view in
//   'p1' | 'p2' | 'p3' | 'minion' | 'mega' | 'sizes' | 'turn' | 'damage' | 'fusion'. Each view is a
//   pure function of (t mod its loop length), so it can be paused, scrubbed or screenshotted at any t.
//   Scale (REVISION 2): p1/p2/p3 use the fight camera, one tank = min(0.08 h, 0.0368 w); 'mega' and
//   the fusion ease out (at most 0.8125 of it, further if the Titan needs the room) so the Titan
//   (8 tank heights to the crown) and its relics stay in frame; all five fight views crane up a
//   little (the arena is drawn taller, w x hV, see craneFrame); in p2/p3 the Warden's flying height
//   is fitted under the top of the frame. Nothing is ever cropped. 'minion', 'turn' and 'damage'
//   are close-ups framed to the canvas (no change of scale there). o.backdrop / o.front may be
//   called with a height hV >= h (the crane): draw the arena at the size given.
//   o = { backdrop: function(ctx, w, h, t, info) | null   drawn first instead of the neutral stage.
//                   info = { view, phase, dark: 0..1 (0.62 in Totality), reduced,
//                            lights: [{ x, y, face, r }] tank headlights in Totality, else null }
//         front:    function(ctx, w, h, t, info) | null  drawn over the tanks, under every
//                   marker, projectile, blast and label (an arena's drawFront)
//         darkByBackdrop: bool  Totality: the backdrop/front darken themselves from info.dark
//         ground:   function(x01) | null   the surface: a fraction of h (1.05..1.5 = a gap) or px (> 1.5)
//         reduced:  bool                   prefers-reduced-motion: no shake, no flashes
//         size:     'S' | 'M' | 'L'        boss size in p1/p2/p3 (default 'M': 6 tanks fight)
//         labels:   bool                   in-canvas callouts (default true)
//         arenaCam: bool                   fusion only: the dolly/orbit runs through the arena's own
//                                          camera. During the fusion info.cam = { x, y, z } is set; pass
//                                          it on as the arena's o.cam (WB_ARENAS.eclipse.draw(ctx, w, h, t,
//                                          { cam: info.cam, ... })) so every background plane parallaxes
//                                          by its depth. Without it the backdrop dollies as one picture.
//         cardOut:  0..1                   fusion only: fades the name card out (the looping scene view
//                                          uses it; the exported fusion ends at t = 6 on the card)
//         game:     bool                   (Plan P task P9) fusion only, === true: the game's fusion. No
//                                          demo tanks or shells, no text, captions, letterbox or name card,
//                                          the arena always through its own camera (as arenaCam, and a
//                                          centred camera where the approved fusion hands none), and
//         drawPlay: fn(ctx, cam, info)     called once a frame where the demo tanks were drawn: ctx under the
//                                          play-plane transform, cam = { x, y, z } the camera the backdrop was
//                                          handed, info = { w, h: the frame the backdrop was handed (the temple
//                                          camera's taller w x hV), r: the radius the approved fusion draws its
//                                          demo tanks with }. Without game nothing changes. }
//   fusionLetterbox(t): the approved letterbox bars' height at fusion time t as a fraction of 0.1 h (0 when
//     no bars show; 1.1 at full, the bars being round(0.11 h) px), for the game's own bars in game mode.
//   Player tanks are the game's real tank (window.WB_drawTank from tank.js), never altered.
//
// 3D MOTION RULE (owner, 2026-10-15): nothing here turns by flipping or squashing flat. Every
// figure is a rig of convex stone/gold parts, each with a pivot and a depth, rotated in 3D (yaw,
// pitch, roll) and projected with perspective; parts are depth-sorted every frame, so near and far
// limbs swap draw order as the body turns. Faces are lit by a key light and an eclipse rim light,
// so the shading slides across the stone as it rotates; gold catches moving glints; rings are
// faceted ellipses that change with the viewing angle; contact shadows stretch with height.
//
// House style (public/app.js): flat posterized fills, bold silhouettes, glow done with
// gradients inside rects, angular particles, no emoji, no glyphs. Nothing here flashes more than
// 3 times a second and nothing flashes to pure white (lights blend with 'screen').
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  const FONT = 'Rajdhani, Barlow, system-ui, -apple-system, "Segoe UI", sans-serif';
  const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
  // REVISION 2 SCALE (owner, 2026-10-16): one player tank is u = min(0.08 h, 0.0368 w) px tall in the
  // fight views (20% smaller than before); the boss is BOSS_S tank heights feet-to-crown at size S
  // (M 4.6, L 5.2) and the Titan MEGA_X (2x size S). The mega view and the fusion ease the camera
  // out to at most MEGA_CAM of that, further where the Titan needs the room (see megaFrame); the
  // Temple Sentinel stays MINION_X tank heights.
  const BOSS_S = 4.0, MEGA_X = 8.0, MEGA_CAM = 0.8125, MINION_X = 1.3;
  const battleU = (w, h) => clamp(Math.min(h * 0.08, w * 0.0368), 6, 400);
  const megaU = (w, h) => clamp(Math.min(h * 0.08, w * 0.0368) * MEGA_CAM, 6, 400);
  const VIEWS = ['p1', 'p2', 'p3', 'minion', 'mega', 'sizes', 'turn', 'damage', 'fusion'];
  const FUSION_T = 6;
  const RED_SWAP = 4.875;        // reduced motion: the instant growth swap (see fusion)

  // ---- maths ----------------------------------------------------------------------
  const c01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, k) => a + (b - a) * k;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eo = (k) => { k = c01(k); return 1 - (1 - k) * (1 - k) * (1 - k); };
  const ei = (k) => { k = c01(k); return k * k * k; };
  const eio = (k) => { k = c01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const back = (k, s) => { k = c01(k); s = s == null ? 1.6 : s; const k1 = k - 1; return 1 + (s + 1) * k1 * k1 * k1 + s * k1 * k1; };   // ease-out with overshoot
  const ramp = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : c01((t - a) / (b - a)));
  const bump = (t, a, b, c, d) => sm(ramp(t, a, b)) * (1 - sm(ramp(t, c, d)));
  const hash = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return x - Math.floor(x); };
  const wrapT = (d, T) => ((d % T) + T) % T;
  const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

  // ---- colour ---------------------------------------------------------------------
  const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const rgbHex = (c) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mixHex = (a, b, k) => { const A = hexRgb(a), B = hexRgb(b); return rgbHex([0, 1, 2].map((i) => A[i] + (B[i] - A[i]) * k)); };

  // Weathered jungle-temple stone, gold inlay, eclipse violet; b* = the dark temple basalt the
  // relics (the Titan's suit) are carved from.
  const WARDEN_PAL = {
    hi: '#c3cbbd', lite: '#9ea898', mid: '#7c867b', dk: '#5c665e', deep: '#424a45', sh: '#2c3230',
    moss: '#7d9c3c', mossHi: '#a6c75a', mossDk: '#4e6b28',
    gold: '#efb63c', goldHi: '#ffdc80', goldDk: '#b07d22', goldDeep: '#6c4c15',
    bHi: '#bab4cc', bLite: '#9a94b0', bMid: '#7b7593', bDk: '#5e5a77', bDeep: '#46425c', bSh: '#2f2c40',
    eye: '#ffd56a', moon: '#150f1e', crack: '#1c1820',
    sun: '#ffc24a', sunHi: '#fff0c2', violet: '#9a6bff', violetHi: '#dcc6ff',
  };
  const STONE_KEYS = ['hi', 'lite', 'mid', 'dk', 'deep', 'sh', 'moss', 'mossHi', 'mossDk', 'bHi', 'bLite', 'bMid', 'bDk', 'bDeep', 'bSh'];
  const GOLD_KEYS = ['gold', 'goldHi', 'goldDk', 'goldDeep'];
  const palCache = new Map();
  // night: the totality tint on stone (0..1); hit: warm (never white) hit tint (0..1);
  // dim: damage dims the gold (0..1); rim: 'sun' | 'violet' (the eclipse rim light's colour).
  function palette(night, hit, dim, rim) {
    const nq = Math.round(c01(night) * 4) / 4, hq = Math.round(c01(hit) * 4) / 4, dq = Math.round(c01(dim || 0) * 4) / 4;
    const rk = rim === 'violet' ? 'v' : 's';
    const key = nq + '|' + hq + '|' + dq + '|' + rk;
    let P = palCache.get(key);
    if (P) return P;
    P = {};
    for (const k in WARDEN_PAL) {
      let c = WARDEN_PAL[k];
      if (nq > 0 && STONE_KEYS.indexOf(k) >= 0) c = mixHex(c, '#211a3a', nq * 0.42);
      if (dq > 0 && GOLD_KEYS.indexOf(k) >= 0) c = mixHex(c, '#857659', dq * 0.62);
      if (hq > 0) c = mixHex(c, '#ffe2ac', hq * 0.16);
      P[k] = c;
    }
    P.rimC = rk === 'v' ? mixHex('#b08cff', '#2a2050', nq * 0.2) : '#ffb45e';
    P.dim = dq;
    P._r = {};
    if (palCache.size > 160) palCache.clear();
    palCache.set(key, P);
    return P;
  }

  // ---- 2D drawing helpers (all take ctx; units are whatever the transform says) ---------
  let K = 1;                                       // px per design unit for the figure being drawn
  const lw = (u) => Math.max(u, 0.9 / K);          // never thinner than ~1 CSS px
  function path(ctx, a) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) ctx.lineTo(a[i], a[i + 1]); ctx.closePath(); }
  function fp(ctx, col, a) { path(ctx, a); ctx.fillStyle = col; ctx.fill(); }
  function ngonPath(ctx, cx, cy, r, n, rot, ry) {
    ry = ry == null ? r : ry;
    for (let k = 0; k <= n; k++) {
      const a = rot + (k / n) * TAU, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * ry;
      k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  function ngon(ctx, col, cx, cy, r, n, rot, ry) { ctx.beginPath(); ngonPath(ctx, cx, cy, r, n, rot || 0, ry); ctx.fillStyle = col; ctx.fill(); }
  function ring(ctx, col, cx, cy, r0, r1, n, rot, sy) {
    sy = sy || 1;
    ctx.beginPath(); ngonPath(ctx, cx, cy, r1, n, rot || 0, r1 * sy); ngonPath(ctx, cx, cy, r0, n, rot || 0, r0 * sy);
    ctx.fillStyle = col; ctx.fill('evenodd');
  }
  // Glare: a radial gradient inside a rect, the game's bloom trick, blended with 'screen' so
  // stacked lights can never burn through to pure white.
  function glow(ctx, x, y, r, rgb, a, sy) {
    if (!(a > 0.004) || !(r > 0.3) || !isFinite(x) || !isFinite(y)) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.translate(x, y);
    if (sy && sy !== 1) ctx.scale(1, sy);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, 'rgba(' + rgb + ',' + Math.min(1, a).toFixed(3) + ')');
    g.addColorStop(0.42, 'rgba(' + rgb + ',' + (Math.min(1, a) * 0.42).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(-r, -r, r * 2, r * 2);
    ctx.restore();
  }
  // Glowing gold inlay: wide added halo, solid gold, bright core.
  function inlay(ctx, P, segs, k, rgb) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const strokeAll = () => { ctx.beginPath(); for (const s of segs) { ctx.moveTo(s[0], s[1]); for (let i = 2; i < s.length; i += 2) ctx.lineTo(s[i], s[i + 1]); } ctx.stroke(); };
    ctx.globalCompositeOperation = 'screen';
    ctx.strokeStyle = 'rgba(' + (rgb || '255,186,70') + ',' + (0.30 * c01(k)).toFixed(3) + ')'; ctx.lineWidth = lw(3.2); strokeAll();
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = P.gold; ctx.lineWidth = lw(1.25); strokeAll();
    ctx.strokeStyle = 'rgba(255,236,170,' + (0.25 + 0.6 * c01(k - 0.4)).toFixed(3) + ')'; ctx.lineWidth = lw(0.5); strokeAll();
    ctx.restore();
  }
  function moss(ctx, P, x, y, w, seed) {
    const n = Math.max(3, Math.round(w / 2.2));
    for (let i = 0; i < n; i++) {
      const hh = 1.1 + hash(seed + i * 3.7) * 2.0, cw = w / n;
      ctx.fillStyle = i % 3 === 0 ? P.mossHi : (i % 3 === 1 ? P.moss : P.mossDk);
      ctx.fillRect(x + i * cw, y, cw * 1.05, hh);
    }
  }
  // a crack: dark line, and (k > 0) a thin line of light from inside the stone
  function crack(ctx, pts, glowRgb, k, wd) {
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = '#18141c'; ctx.lineWidth = lw(wd || 1.3);
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke();
    if (k > 0.01) {
      // the fissure light: a soft bloom round the crack and a bright core line inside it (stage 3+
      // only); when critical it breathes slowly with fissK (well under 1 Hz, never a flash)
      const q = CUR && CUR.q, kk = c01(k) * (q && q.stage >= 3 ? fissK(q) / 0.8 : 1);
      if (q && q.stage >= 3) {
        ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = 'rgba(' + glowRgb + ',' + (0.34 * kk).toFixed(3) + ')'; ctx.lineWidth = lw((wd || 1.3) * 3.2); ctx.stroke();
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = 'rgba(' + glowRgb + ',' + Math.min(0.95, 0.95 * kk).toFixed(3) + ')'; ctx.lineWidth = lw((wd || 1.3) * 0.62); ctx.stroke();
        ctx.strokeStyle = 'rgba(' + hotRgb(glowRgb) + ',' + Math.min(0.9, 0.8 * kk).toFixed(3) + ')'; ctx.lineWidth = lw((wd || 1.3) * 0.24); ctx.stroke();
      } else {
        ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = 'rgba(' + glowRgb + ',' + Math.min(0.95, 0.6 * kk).toFixed(3) + ')'; ctx.lineWidth = lw((wd || 1.3) * 0.45); ctx.stroke();
      }
    }
    ctx.restore();
  }
  // the hot core of a fissure: its glow colour pushed 45% toward a warm white (never pure white)
  const HOT = new Map();
  function hotRgb(rgb) {
    let v = HOT.get(rgb);
    if (!v) { v = rgb.split(',').map((c) => Math.round(+c + (250 - +c) * 0.45)).join(','); HOT.set(rgb, v); }
    return v;
  }
  // Lumpy smoke/dust puff, no disc rim (app.js mzPuff).
  function puff(ctx, cx, cy, rad, seed, rgb, a) {
    if (a <= 0.01 || rad <= 0.3 || !isFinite(cx) || !isFinite(cy)) return;
    const N = 8, rAt = (th) => rad * (0.8 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
    ctx.beginPath();
    for (let k = 0; k <= N; k++) {
      const th = (k / N) * TAU, r0 = rAt(th), x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
      if (k === 0) { ctx.moveTo(x, y); continue; }
      const tm = ((k - 0.5) / N) * TAU, rm = rAt(tm) * 1.1;
      ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(cx, cy, rad * 0.1, cx, cy, rad * 1.05);
    g.addColorStop(0, 'rgba(' + rgb + ',' + (0.5 * a).toFixed(3) + ')');
    g.addColorStop(0.6, 'rgba(' + rgb + ',' + (0.3 * a).toFixed(3) + ')');
    g.addColorStop(1, 'rgba(' + rgb + ',0)');
    ctx.fillStyle = g; ctx.fill();
  }
  // A four-point glint. Painted (not added), so it can never saturate to pure white.
  function sparkle(ctx, x, y, L, a, rgb) {
    if (a <= 0.01) return;
    const c = 'rgba(' + (rgb || '255,240,204') + ',' + c01(a).toFixed(3) + ')';
    fp(ctx, c, [x, y - L, x + L * 0.14, y, x, y + L, x - L * 0.14, y]);
    fp(ctx, c, [x - L, y, x, y - L * 0.14, x + L, y, x, y + L * 0.14]);
  }
  // A column of light in three stepped, added layers: bright core, soft edges (no hard box).
  function lightColumn(ctx, x, yTop, yBot, wTop, wBot, rgb, a) {
    if (!(a > 0.004)) return;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (const [f, al] of [[1, 0.3], [0.62, 0.35], [0.3, 0.45]]) {
      const g = ctx.createLinearGradient(0, yTop, 0, yBot);
      g.addColorStop(0, 'rgba(' + rgb + ',0)');
      g.addColorStop(0.35, 'rgba(' + rgb + ',' + (a * al * 0.5).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(' + rgb + ',' + (a * al).toFixed(3) + ')');
      ctx.fillStyle = g; path(ctx, [x - wTop * f, yTop, x + wTop * f, yTop, x + wBot * f, yBot, x - wBot * f, yBot]); ctx.fill();
    }
    ctx.restore();
  }

  // =================================================================================
  // 3D ENGINE -- layered parts with a pivot and a depth, perspective, depth sort, lighting.
  // =================================================================================
  // Space: x right, y DOWN, z toward the viewer; units = design units (a figure's H = 100).
  // The camera sits at z = +F3, pitched down PITCH so the tops of shoulders and feet show and
  // ground rings are ellipses. Perspective is per figure (its own origin), F3 gives gentle
  // foreshortening: a part 30 units nearer is ~7% bigger.
  const F3 = 440, PITCH = 0.16;
  const n3 = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const LIGHT = n3(-0.64, -0.70, 0.30);            // key light: upper left, a little in front
  const RIM = n3(0.55, -0.42, -0.72);              // rim light: the eclipse, behind and above right
  const HALFV = n3(LIGHT[0], LIGHT[1], LIGHT[2] + 1);
  const mI = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mX(a) { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
  function mY(a) { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; }
  function mZ(a) { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
  const mSc = (x, y, z) => [x, 0, 0, 0, y, 0, 0, 0, z];
  function mM(A, B) {
    return [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  }
  const mv = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  // a transform = { m: 3x3, p: [x, y, z] }: local -> parent
  const tf = (x, y, z, m) => ({ m: m || mI(), p: [x, y, z] });
  function tM(A, B) { const q = mv(A.m, B.p[0], B.p[1], B.p[2]); return { m: mM(A.m, B.m), p: [q[0] + A.p[0], q[1] + A.p[1], q[2] + A.p[2]] }; }
  function tP(A, x, y, z) { const q = mv(A.m, x, y, z); return [q[0] + A.p[0], q[1] + A.p[1], q[2] + A.p[2]]; }
  const tRot = (A, m) => tM(A, { m, p: [0, 0, 0] });
  const tMov = (A, x, y, z) => tM(A, tf(x, y, z));
  // rotate about a pivot (px, py, pz) in A's local frame
  const tPiv = (A, px, py, pz, m) => tM(tM(tMov(A, px, py, pz), { m, p: [0, 0, 0] }), tf(-px, -py, -pz));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // rotation taking local +y onto d, local +z as near the hint as possible
  function mAlign(d, hint) {
    const Y = n3(d[0], d[1], d[2]);
    let h = hint || [0, 0, 1], dt = h[0] * Y[0] + h[1] * Y[1] + h[2] * Y[2];
    if (Math.abs(dt) > 0.97) { h = Math.abs(Y[1]) < 0.9 ? [0, -1, 0] : [1, 0, 0]; dt = h[0] * Y[0] + h[1] * Y[1] + h[2] * Y[2]; }
    const Z = n3(h[0] - dt * Y[0], h[1] - dt * Y[1], h[2] - dt * Y[2]), X = cross(Y, Z);
    return [X[0], Y[0], Z[0], X[1], Y[1], Z[1], X[2], Y[2], Z[2]];
  }
  // A segment frame: origin a, local +y along a->b, scaled to the segment's length.
  function tSeg(A, a, b, hint) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1e-6;
    return tM(A, { m: mM(mAlign(d, hint), mSc(1, L, 1)), p: a.slice() });
  }

  // ---- meshes: convex hulls, built once in design units ---------------------------------
  // { v: flat xyz, f: [{ i: [vertex indices], nm: face name, mat }], cen: centroid }
  // Face materials: S stone, G gold, M moss, D dark recess, B relic basalt, E emissive (o.emit).
  function mesh(v, faces) {
    let cx = 0, cy = 0, cz = 0; const n = v.length / 3;
    for (let k = 0; k < v.length; k += 3) { cx += v[k]; cy += v[k + 1]; cz += v[k + 2]; }
    const M = { v, f: faces, cen: [cx / n, cy / n, cz / n] };
    for (const fc of faces) {
      fc.mat = fc.mat || 'S';
      // local plane, for decals: Newell normal (outward), centre, dominant axis
      let nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0; const I = fc.i, m = I.length;
      for (let j = 0; j < m; j++) {
        const a = I[j] * 3, b = I[(j + 1) % m] * 3;
        nx += (v[a + 1] - v[b + 1]) * (v[a + 2] + v[b + 2]); ny += (v[a + 2] - v[b + 2]) * (v[a] + v[b]); nz += (v[a] - v[b]) * (v[a + 1] + v[b + 1]);
        fx += v[a]; fy += v[a + 1]; fz += v[a + 2];
      }
      fx /= m; fy /= m; fz /= m;
      let N = n3(nx, ny, nz);
      if (N[0] * (fx - M.cen[0]) + N[1] * (fy - M.cen[1]) + N[2] * (fz - M.cen[2]) < 0) N = [-N[0], -N[1], -N[2]];
      fc.ln = N; fc.lc = [fx, fy, fz];
      const ax = Math.abs(N[0]), ay = Math.abs(N[1]), az = Math.abs(N[2]);
      fc.ax = az >= ax && az >= ay ? 2 : ax >= ay ? 0 : 1;
      fc.d = N[0] * fx + N[1] * fy + N[2] * fz;
    }
    return M;
  }
  // lofted hull: cross-sections A (top, at y = ya) and B (bottom, at yb), each [x0, z0, x1, z1, ...]
  function loft(ya, A, yb, B, names, mats) {
    const n = A.length / 2, v = [], top = [], bot = [];
    for (let k = 0; k < n; k++) { v.push(A[2 * k], ya, A[2 * k + 1]); top.push(k); }
    for (let k = 0; k < n; k++) { v.push(B[2 * k], yb, B[2 * k + 1]); bot.push(n + k); }
    const faces = [{ i: top, nm: 'T' }, { i: bot, nm: 'D' }];
    for (let k = 0; k < n; k++) { const k1 = (k + 1) % n; faces.push({ i: [k, k1, n + k1, n + k], nm: names ? names[k] : 'S' + k }); }
    if (mats) for (const fc of faces) if (mats[fc.nm]) fc.mat = mats[fc.nm]; else if (mats['*']) fc.mat = mats['*'];
    return mesh(v, faces);
  }
  const rect4 = (hx, hz, ox, oz) => [-hx + (ox || 0), -hz + (oz || 0), hx + (ox || 0), -hz + (oz || 0), hx + (ox || 0), hz + (oz || 0), -hx + (ox || 0), hz + (oz || 0)];
  const NAMES4 = ['B', 'R', 'F', 'L'];
  // a box tapering from half sizes (ax, az) at the top ya to (bx, bz) at the bottom yb
  const hexa = (ya, yb, ax, az, bx, bz, mats, oa, ob) => loft(ya, rect4(ax, az, oa && oa[0], oa && oa[1]), yb, rect4(bx, bz, ob && ob[0], ob && ob[1]), NAMES4, mats);
  // a chest-like hull with a keel down the front: faces B, R, FR, FL, L (+ T, D)
  const pent = (hx, hz, keel) => [-hx, -hz, hx, -hz, hx, hz, 0, hz + keel, -hx, hz];
  const NAMES5 = ['B', 'R', 'FR', 'FL', 'L'];
  // an extruded convex polygon (x, y pairs): F at z1 (front), B at z0, sides E0..
  function prism(pts, z0, z1, mats) {
    const n = pts.length / 2, v = [], fr = [], bk = [];
    for (let k = 0; k < n; k++) { v.push(pts[2 * k], pts[2 * k + 1], z1); fr.push(k); }
    for (let k = 0; k < n; k++) { v.push(pts[2 * k], pts[2 * k + 1], z0); bk.push(n + k); }
    const faces = [{ i: fr, nm: 'F' }, { i: bk, nm: 'B' }];
    for (let k = 0; k < n; k++) { const k1 = (k + 1) % n; faces.push({ i: [k, k1, n + k1, n + k], nm: 'E' + k }); }
    if (mats) for (const fc of faces) if (mats[fc.nm]) fc.mat = mats[fc.nm]; else if (mats['*']) fc.mat = mats['*'];
    return mesh(v, faces);
  }
  const mirrorPts = (pts) => { const o = []; for (let i = 0; i < pts.length; i += 2) o.push(-pts[i], pts[i + 1]); return o; };
  // an annular sector (stone ring piece) in the x-y plane, from angle a0 to a1
  function arcSeg(r0, r1, a0, a1, z0, z1, mats) {
    return prism([Math.cos(a0) * r1, Math.sin(a0) * r1, Math.cos(a1) * r1, Math.sin(a1) * r1, Math.cos(a1) * r0, Math.sin(a1) * r0, Math.cos(a0) * r0, Math.sin(a0) * r0], z0, z1, mats);
  }
  const ngonPts = (r, n, rot, sy) => { const o = []; for (let k = 0; k < n; k++) { const a = (rot || 0) + (k / n) * TAU; o.push(Math.cos(a) * r, Math.sin(a) * r * (sy || 1)); } return o; };

  // ---- shading ------------------------------------------------------------------------------
  // The key light's dot product -> a position on a 6-step ramp (0 = shadow .. 5 = highlight),
  // sampled in quarter steps so a slow turn slides through the bands instead of popping.
  const SH_D = [-1, -0.85, -0.68, -0.2, 0.05, 0.32, 0.5, 0.66, 0.85, 1.01];
  const SH_P = [0, 0.8, 1.5, 2, 2.6, 3, 3.6, 4.2, 5, 5];
  function shadePos(d) { for (let i = 1; i < SH_D.length; i++) if (d <= SH_D[i]) return lerp(SH_P[i - 1], SH_P[i], (d - SH_D[i - 1]) / (SH_D[i] - SH_D[i - 1])); return 5; }
  const RAMP = {
    S: (P) => [P.sh, P.deep, P.dk, P.mid, P.lite, P.hi],
    B: (P) => [P.bSh, P.bDeep, P.bDk, P.bMid, P.bLite, P.bHi],
    G: (P) => [P.goldDeep, P.goldDk, mixHex(P.goldDk, P.gold, 0.5), P.gold, P.goldHi, mixHex(P.goldHi, '#fff4d6', 0.55)],
    M: (P) => [P.mossDk, P.mossDk, P.moss, P.moss, P.mossHi, P.mossHi],
    D: (P) => ['#120f16', P.sh, P.sh, P.deep, P.deep, P.dk],
  };
  const RIM_MIX = [0, 0.16, 0.3, 0.46];
  function rampOf(P, mat) {
    let r = P._r[mat];
    if (r) return r;
    const base = (RAMP[mat] || RAMP.S)(P);
    r = [];
    for (let ri = 0; ri < 4; ri++) {
      const row = [];
      for (let i = 0; i <= 20; i++) { const pos = i / 4, i0 = Math.min(4, Math.floor(pos)), k = pos - i0; row.push(mixHex(mixHex(base[i0], base[i0 + 1], k), P.rimC, RIM_MIX[ri] * (mat === 'D' ? 0.4 : 1))); }
      r.push(row);
    }
    P._r[mat] = r;
    return r;
  }

  // ---- the renderer: collect parts, sort by depth, draw ------------------------------------
  const CAM0 = mX(-PITCH);
  let R = null;
  function rBegin(ctx, ox, oy, k, cam, P) { R = { ctx, ox, oy, K: k, cam: cam || CAM0, P, items: [], shadows: null, glints: 0 }; return R; }
  function scr(c) { const s = F3 / Math.max(F3 * 0.25, F3 - c[2]); return [R.ox + c[0] * s * R.K, R.oy + c[1] * s * R.K]; }
  // world (figure frame) -> camera space
  const camOf = (w) => mv(R.cam, w[0], w[1], w[2]);
  const toScr = (w) => scr(camOf(w));
  // (Plan C task C10, edit e) the bone pass's tags (qaPose): while QB is set, every mesh built is tagged with the bone
  // it rides (QB.cur, set by qaTag; QA_ARM names an arm's bones), and a vine keeps its points; QB is null the rest of
  // the time, when nothing is tagged and no pixel changes
  let QB = null;
  const qaTag = (id) => { if (QB) QB.cur = id; };
  const QA_ARM = { UL: 'arm1_', UR: 'arm2_', LL: 'arm3_', LR: 'arm4_' };
  // o = { pal, mat (all faces), mm {faceName: mat}, emit (colour for E faces), dec {faceName: fn(ctx, P, lit)},
  //       bias (depth nudge), alpha, glint (false = none), clipDec (default true) }
  function rMesh(M, T, o) {
    if (!R) return null;
    o = o || {};
    const m = mM(R.cam, T.m), p = mv(R.cam, T.p[0], T.p[1], T.p[2]);
    const V = M.v, nv = V.length / 3, cv = new Array(nv * 3), sv = new Array(nv * 2);
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let k = 0; k < nv; k++) {
      const x = V[k * 3], y = V[k * 3 + 1], z = V[k * 3 + 2];
      const cx = m[0] * x + m[1] * y + m[2] * z + p[0], cy = m[3] * x + m[4] * y + m[5] * z + p[1], cz = m[6] * x + m[7] * y + m[8] * z + p[2];
      cv[k * 3] = cx; cv[k * 3 + 1] = cy; cv[k * 3 + 2] = cz;
      const s = F3 / Math.max(F3 * 0.25, F3 - cz), X = R.ox + cx * s * R.K, Y = R.oy + cy * s * R.K;
      sv[k * 2] = X; sv[k * 2 + 1] = Y;
      if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y;
    }
    const c = M.cen, cc = [m[0] * c[0] + m[1] * c[1] + m[2] * c[2] + p[0], m[3] * c[0] + m[4] * c[1] + m[5] * c[2] + p[1], m[6] * c[0] + m[7] * c[1] + m[8] * c[2] + p[2]];
    const it = { k: 0, M, m, p, cv, sv, cc, cz: cc[2] + (o.bias || 0), o, box: [x0, y0, x1, y1] };
    if (QB) it.bone = QB.cur;
    R.items.push(it);
    return it;
  }
  function rItem(z, fn) { if (R) R.items.push({ k: 1, cz: z, fn }); }
  // the screen affine of a local plane of transform T: (a, b) -> T * plane(a, b); ax as in mesh()
  function rAffine(T, n, d, ax, ca, cb) {
    const pt = (a, b) => {
      let x, y, z;
      if (ax === 2) { x = a; y = b; z = (d - n[0] * a - n[1] * b) / n[2]; }
      else if (ax === 0) { z = a; y = b; x = (d - n[1] * b - n[2] * a) / n[0]; }
      else { x = a; z = b; y = (d - n[0] * a - n[2] * b) / n[1]; }
      return toScr(tP(T, x, y, z));
    };
    const o = pt(ca, cb), pa = pt(ca + 1, cb), pb = pt(ca, cb + 1);
    const A = pa[0] - o[0], B = pa[1] - o[1], C = pb[0] - o[0], D = pb[1] - o[1];
    return [A, B, C, D, o[0] - A * ca - C * cb, o[1] - B * ca - D * cb];
  }
  // the affine of T's own x-y plane (z = 0), about its origin
  const rPlane = (T) => rAffine(T, [0, 0, 1], 0, 2, 0, 0);
  // the ground plane (y = 0) of the figure frame: (x, z) -> screen
  function rGround() {
    const o = toScr([0, 0, 0]), a = toScr([1, 0, 0]), b = toScr([0, 0, 1]);
    return [a[0] - o[0], a[1] - o[1], b[0] - o[0], b[1] - o[1], o[0], o[1]];
  }
  function rFlush() {
    if (!R) return;
    const ctx = R.ctx, items = R.items;
    items.sort((a, b) => a.cz - b.cz);
    for (const it of items) {
      if (it.k === 1) { ctx.save(); it.fn(ctx); ctx.restore(); }
      else drawMeshItem(ctx, it);
    }
    R = null;
  }
  function drawMeshItem(ctx, it) {
    const { M, cv, sv, cc, o } = it, P = o.pal || R.P;
    const alpha = o.alpha == null ? 1 : o.alpha;
    if (alpha < 0.01) return;
    ctx.save();
    if (alpha < 1) ctx.globalAlpha = alpha;
    if (o.clipY != null) { ctx.beginPath(); ctx.rect(-1e5, -1e5, 2e5, 1e5 + o.clipY); ctx.clip(); }
    const visF = R.shadows ? [] : null;
    for (const fc of M.f) {
      const I = fc.i, m = I.length;
      let nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0;
      for (let j = 0; j < m; j++) {
        const a = I[j] * 3, b = I[(j + 1) % m] * 3;
        nx += (cv[a + 1] - cv[b + 1]) * (cv[a + 2] + cv[b + 2]); ny += (cv[a + 2] - cv[b + 2]) * (cv[a] + cv[b]); nz += (cv[a] - cv[b]) * (cv[a + 1] + cv[b + 1]);
        fx += cv[a]; fy += cv[a + 1]; fz += cv[a + 2];
      }
      fx /= m; fy /= m; fz /= m;
      const nl = Math.hypot(nx, ny, nz); if (nl < 1e-6) continue;
      nx /= nl; ny /= nl; nz /= nl;
      if (nx * (fx - cc[0]) + ny * (fy - cc[1]) + nz * (fz - cc[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      if (nx * -fx + ny * -fy + nz * (F3 - fz) <= 0) continue;          // faces away from the camera
      const mat = (o.mm && o.mm[fc.nm]) || o.mat || fc.mat;
      const dl = nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2], pos = shadePos(dl);
      let col;
      if (mat === 'E') col = o.emit || '#ffd36b';
      else {
        const dr = nx * RIM[0] + ny * RIM[1] + nz * RIM[2], ri = dr > 0.62 ? 3 : dr > 0.4 ? 2 : dr > 0.18 ? 1 : 0;
        col = rampOf(P, mat)[o.noRim ? 0 : ri][Math.round(pos * 4)];
      }
      ctx.beginPath(); ctx.moveTo(sv[I[0] * 2], sv[I[0] * 2 + 1]);
      for (let j = 1; j < m; j++) ctx.lineTo(sv[I[j] * 2], sv[I[j] * 2 + 1]);
      ctx.closePath(); ctx.fillStyle = col; ctx.fill();
      // a seam: faces meeting at a hard stone edge get a 1 px darker outline at low alpha
      if (o.edge !== false && mat !== 'E') { ctx.strokeStyle = 'rgba(16,12,20,0.22)'; ctx.lineWidth = 0.8; ctx.stroke(); }
      if (visF) visF.push(fc);
      const dec = o.dec && o.dec[fc.nm];
      if (dec) {
        ctx.save();
        if (o.clipDec !== false) ctx.clip();
        const T = { m: it.m, p: it.p };                                     // camera-space transform of this part
        const ca = fc.ax === 0 ? fc.lc[2] : fc.lc[0], cb = fc.ax === 1 ? fc.lc[2] : fc.lc[1];
        const pt = (a, b) => {
          let x, y, z; const n = fc.ln, d = fc.d;
          if (fc.ax === 2) { x = a; y = b; z = (d - n[0] * a - n[1] * b) / n[2]; }
          else if (fc.ax === 0) { z = a; y = b; x = (d - n[1] * b - n[2] * a) / n[0]; }
          else { x = a; z = b; y = (d - n[0] * a - n[2] * b) / n[1]; }
          return scr(tP(T, x, y, z));
        };
        const q0 = pt(ca, cb), qa = pt(ca + 1, cb), qb = pt(ca, cb + 1);
        const A = qa[0] - q0[0], B = qa[1] - q0[1], C = qb[0] - q0[0], D = qb[1] - q0[1];
        ctx.transform(A, B, C, D, q0[0] - A * ca - C * cb, q0[1] - B * ca - D * cb);
        dec(ctx, P, pos);
        ctx.restore();
      }
      // gold catches a glint where its normal meets the half vector (it slides as the part turns)
      if (mat === 'G' && o.glint !== false && R.glints < 6) {
        const sp = nx * HALFV[0] + ny * HALFV[1] + nz * HALFV[2];
        if (sp > 0.965) {
          const g = scr([fx, fy, fz]), L = R.K * (2.2 + 30 * (sp - 0.965));
          R.glints++; ctx.save(); ctx.globalAlpha = alpha * c01((sp - 0.965) * 40); sparkle(ctx, g[0], g[1], L, 0.85); ctx.restore();
        }
      }
    }
    // shadows cast by nearer flying parts onto this part's visible faces
    if (visF && visF.length) {
      for (const S of R.shadows) {
        if (!(S.z > it.cz + 4) || S.a < 0.01) continue;
        const b = it.box; if (S.x + S.rx < b[0] || S.x - S.rx > b[2] || S.y + S.ry < b[1] || S.y - S.ry > b[3]) continue;
        ctx.save(); ctx.beginPath();
        for (const fc of visF) { const I = fc.i; ctx.moveTo(sv[I[0] * 2], sv[I[0] * 2 + 1]); for (let j = 1; j < I.length; j++) ctx.lineTo(sv[I[j] * 2], sv[I[j] * 2 + 1]); ctx.closePath(); }
        ctx.clip();
        ctx.translate(S.x, S.y); ctx.scale(1, S.ry / S.rx);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, S.rx);
        g.addColorStop(0, 'rgba(10,6,16,' + (0.5 * S.a).toFixed(3) + ')'); g.addColorStop(0.6, 'rgba(10,6,16,' + (0.32 * S.a).toFixed(3) + ')'); g.addColorStop(1, 'rgba(10,6,16,0)');
        ctx.fillStyle = g; ctx.fillRect(-S.rx, -S.rx, S.rx * 2, S.rx * 2);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // =================================================================================
  // THE ECLIPSE WARDEN -- a rig of 3D stone parts. Design space: feet at y = 0, crown top at
  // y = -100 (= H px), z toward its front. Every part has a pivot (hips, waist, neck, shoulders,
  // elbows, knees, the halo axle) and is rotated in 3D; the renderer depth-sorts the lot.
  // =================================================================================
  const YAW = 0.76;                     // facing a side = a 3/4 view, ~44 degrees round
  // Arm keyframes for a Warden FACING RIGHT (its near, leading side is body -x). [elbow, hand]
  // in the torso frame. Facing left uses the mirror (blended through the turn, never snapped).
  const SHOULDER3 = { UL: [-29, -66, 0], UR: [29, -66, 0], LL: [-24, -53, -5], LR: [24, -53, -5], ML: [-31, -58, -1], MR: [31, -58, -1] };
  const KF3 = {
    idle:   { UL: [[-46, -82, -1], [-34, -99, -11]], LL: [[-35, -43, 3], [-33, -29, 7]] },
    hover:  { UL: [[-44, -77, 4], [-52, -90, 9]], LL: [[-38, -45, 5], [-42, -33, 9]] },
    charge: { UL: [[-31, -90, 8], [-11, -110, 10]], LL: [[-35, -44, 6], [-30, -32, 10]] },
    // the throw: the arm on the facing side swings round in front of the body and out toward the target
    throw:  { UR: [[40, -78, 22], [31, -84, 50]], UL: [[-39, -85, -4], [-35, -101, -10]], LL: [[-39, -46, 8], [-44, -36, 12]], LR: [[36, -44, 0], [38, -31, 2]] },
    spread: { UL: [[-47, -77, 3], [-63, -87, 5]], LL: [[-41, -52, 5], [-57, -50, 7]] },
    raise:  { UL: [[-37, -90, 3], [-41, -115, 5]], LL: [[-39, -58, 7], [-50, -70, 9]] },
    stomp:  { UL: [[-45, -83, 0], [-51, -99, 0]], LL: [[-39, -51, 5], [-48, -59, 7]] },
    call:   { UL: [[-41, -94, 7], [-47, -116, 15]], LL: [[-47, -57, 12], [-62, -64, 22]] },
    catch:  { LL: [[-42, -50, 14], [-40, -44, 30]] },
    brace:  { UL: [[-47, -81, 9], [-52, -97, 15]], LL: [[-45, -49, 11], [-52, -40, 17]] },
    // the Titan (and the fusion): six arms, the middle pair on the new sockets
    tidle:  { UL: [[-49, -91, -2], [-36, -111, -10]], ML: [[-53, -62, 6], [-67, -71, 14]], LL: [[-41, -46, 6], [-36, -32, 12]] },
    treach: { UL: [[-45, -96, 6], [-55, -118, 14]], ML: [[-57, -66, 12], [-78, -72, 22]], LL: [[-50, -52, 12], [-66, -50, 22]] },
    tcharge:{ UL: [[-34, -104, 6], [-12, -128, 8]], ML: [[-57, -71, 8], [-73, -86, 12]], LL: [[-41, -46, 8], [-35, -32, 14]] },
    tlaunch:{ UR: [[46, -90, 22], [34, -96, 54]], UL: [[-41, -101, -4], [-33, -120, -10]], MR: [[52, -66, 12], [62, -76, 26]], ML: [[-53, -62, 6], [-67, -71, 14]] },
  };
  // fill in the mirror arm of symmetric keys
  for (const k in KF3) {
    const F = KF3[k];
    for (const [a, b] of [['UL', 'UR'], ['LL', 'LR'], ['ML', 'MR']]) {
      if (F[a] && !F[b]) F[b] = F[a].map((p) => [-p[0], p[1], p[2]]);
    }
  }
  const ARMS4 = ['UL', 'UR', 'LL', 'LR'], ARMS6 = ['UL', 'UR', 'ML', 'MR', 'LL', 'LR'];
  const MIRROR = { UL: 'UR', UR: 'UL', LL: 'LR', LR: 'LL', ML: 'MR', MR: 'ML' };
  function armSet(keys) { const o = {}; for (const k of keys) o[k] = { e: [0, 0, 0], h: [0, 0, 0] }; return o; }
  // blend keyframe set F (facing right) into A by weight w; mw = 0 facing right .. 1 facing left
  function blendKF(A, F, w, mw) {
    if (!(w > 0.001) || !F) return;
    for (const k in A) {
      const src = F[k], srcM = F[MIRROR[k]];
      if (!src && !srcM) continue;
      for (let j = 0; j < 2; j++) {
        const a = src ? src[j] : srcM[j].map((v, i) => (i ? v : -v));
        const b = srcM ? [-srcM[j][0], srcM[j][1], srcM[j][2]] : a;
        const p = j ? A[k].h : A[k].e;
        for (let i = 0; i < 3; i++) p[i] = lerp(p[i], lerp(a[i], b[i], mw), w);
      }
    }
  }

  // Default pose weights for a bare draw(ctx, s) call, from s.act and s.t.
  function actPose(s) {
    const t = num(s.t, 0), act = s.act || 'idle', ph = s.phase === 2 || s.phase === 3 ? s.phase : 1;
    if (act === 'move') return { walk: 1, phi: t * TAU * 1.1 };
    if (act === 'fly') return { hover: 1 };
    if (act === 'attack') {
      const c = wrapT(t, 2.6);
      return { charge: bump(c, 0, 0.3, 1.3, 1.42), orb: c < 1.4 ? ramp(c, 0.05, 1.3) : 0, throw: bump(c, 1.32, 1.42, 1.75, 2.3), hover: ph >= 2 ? 1 : 0 };
    }
    if (act === 'special') {
      if (ph === 3) return { raise: 1, blaze: 1, hover: 1 };
      const c = wrapT(t, 3.2);
      return { spread: bump(c, 0, 0.6, 2.2, 3.0), blaze: bump(c, 0.2, 1.4, 1.7, 2.6), hover: ph === 2 ? 1 : 0 };
    }
    return { hover: 0 };
  }
  const stageOf = (hp) => (hp > 0.66 ? 1 : hp > 0.33 ? 2 : hp >= 0.1 ? 3 : 4);

  // Everything the figure needs, from s (+ s.pose).
  function makeQ(s, H) {
    const t = num(s.t, 0), reduced = !!s.reduced, mo = reduced ? 0.45 : 1;
    const phase = s.phase === 2 || s.phase === 3 ? s.phase : 1;
    const w = Object.assign({}, s.pose || actPose(s));
    const f = clamp(num(s.face, 1), -1, 1);
    const hf = s.headFace != null ? clamp(num(s.headFace, f), -1, 1) : f;
    const yaw = s.yaw != null ? num(s.yaw, 0) : f * YAW;
    const hp = c01(num(s.hp, 1)), stage = stageOf(hp);
    const titan = !!s.titan;
    const hover = c01(num(w.hover, 0));
    const walk = c01(num(w.walk, 0)), phi = num(w.phi, 0);
    const st = c01(num(w.stomp, 0)), slam = c01(num(w.slam, 0));
    const mw = sm((0.3 - f) / 0.6);                       // 0 facing right .. 1 facing left (smooth through the turn)
    const flick = stage === 4 && !reduced ? 0.55 + 0.45 * Math.sin(t * 4.1) * Math.sin(t * 2.3 + 1) : 1;
    const q = {
      t, mo, reduced, phase, H, hp, stage, titan, mw, flick,
      yaw, yawL: s.hipFace != null ? clamp(num(s.hipFace, f), -1, 1) * YAW : yaw,
      eclipse: num(s.eclipse, phase === 3 ? 1 : phase === 2 ? 0.74 : 0.42),
      blaze: c01(num(w.blaze, 0) + (phase === 3 ? 0.35 : 0)),
      spin: t * 0.18 * mo + num(w.spinAdd, 0),
      hover, walk, phi,
      hit: reduced ? 0 : c01(num(s.hit, 0)),
      orb: c01(num(w.orb, 0)),
      expose: phase === 3 ? 1 : 0,
      breathe: Math.sin(t * 1.7) * 0.8 * mo,
      dim: stage === 3 ? 0.5 : stage === 4 ? 1 : 0,
      haloScale: num(w.haloScale, 1),
      panel: c01(num(w.panel, 0)),                       // the chest side panels slide open (fusion)
      surge: c01(num(w.surge, 0)),                       // the power surge (fusion): every inlay blazes
    };
    // turn: the head leads; the torso twists between head and hips; the feet step round
    q.headTw = (hf - f) * YAW * 0.9;
    q.twist = num(w.twist, 0) + q.headTw * 0.25 + (mw > 0.5 ? 1 : -1) * c01(num(w.throw, 0)) * -0.22;
    q.headTw -= q.twist;
    q.nod = num(w.nod, 0) + 0.08 * c01(num(w.raise, 0) + num(w.call, 0)) - 0.05 * st;
    q.bend = num(w.bend, 0) + 0.06 * st - 0.05 * c01(num(w.call, 0)) + 0.04 * c01(num(w.brace, 0));
    // body offsets: the waddle sways the body over the planted leg; a slam squashes it.
    q.bx = Math.sin(phi) * 1.6 * walk + num(w.bx, 0);
    q.by = -Math.abs(Math.sin(phi)) * 1.3 * walk + 2.6 * slam - 1.2 * st + 2.4 * c01(num(w.brace, 0)) + num(w.by, 0);
    // legs: ankles in the root frame
    const step = num(w.walkDir, f >= 0 ? 1 : -1), sx = Math.cos(yaw) * step, sz = Math.sin(yaw) * step;
    const A = 6 * walk, sL = Math.sin(phi), cL = Math.cos(phi);
    let liftL = Math.max(0, cL) * 7 * walk, liftR = Math.max(0, -cL) * 7 * walk;
    const ts = s.turnStep != null ? c01(num(s.turnStep, 0)) : -1;
    if (ts >= 0) { liftL = Math.max(liftL, 6.5 * bump(ts, 0.06, 0.22, 0.32, 0.48)); liftR = Math.max(liftR, 6.5 * bump(ts, 0.5, 0.66, 0.76, 0.94)); }
    liftL = Math.max(liftL, st * 17 * (1 - mw)); liftR = Math.max(liftR, st * 17 * mw);
    const dang = Math.sin(t * 1.3 * mo) * 1.3;
    q.ankL = [lerp(-15 + sx * A * sL, -11.5 + dang, hover), lerp(-9 - liftL, -7, hover), lerp(sz * A * sL, -2, hover)];
    q.ankR = [lerp(15 - sx * A * sL, 11.5 - dang, hover), lerp(-9 - liftR, -7, hover), lerp(-sz * A * sL, -2, hover)];
    if (ts >= 0) { const tw = Math.sin(ts * Math.PI) * 0.18; q.footTwL = tw; q.footTwR = -tw; } else { q.footTwL = 0; q.footTwR = 0; }
    q.toe = -0.42 * hover;
    // arms
    const keys = titan || s.sixArms ? ARMS6 : ARMS4;
    const tw = titan ? 1 : c01(num(w.titanW, 0)), ww = 1 - tw;
    const AR = armSet(keys);
    blendKF(AR, KF3.tidle, 1, mw);                                       // the six-arm base (the middle pair lives here)
    blendKF(AR, KF3.idle, ww, mw);
    if (ww > 0.001) {
      blendKF(AR, KF3.hover, hover * 0.85 * ww, mw);
      blendKF(AR, KF3.stomp, st * ww, mw);
      blendKF(AR, KF3.spread, c01(num(w.spread, 0)) * ww, mw);
      blendKF(AR, KF3.raise, c01(num(w.raise, 0)) * ww, mw);
      blendKF(AR, KF3.charge, c01(num(w.charge, 0)) * ww, mw);
      blendKF(AR, KF3.throw, c01(num(w.throw, 0)) * ww, mw);
      blendKF(AR, KF3.call, c01(num(w.call, 0)) * ww, mw);
      blendKF(AR, KF3.brace, c01(num(w.brace, 0)) * ww, mw);
      blendKF(AR, KF3.catch, c01(num(w.catch, 0)) * ww, mw);
    }
    if (tw > 0.001) {
      blendKF(AR, KF3.treach, c01(num(w.reach, 0)) * tw, mw);
      blendKF(AR, KF3.tcharge, c01(num(w.charge, 0)) * tw, mw);
      blendKF(AR, KF3.tlaunch, c01(num(w.launch, 0)) * tw, mw);
      blendKF(AR, KF3.brace, c01(num(w.brace, 0)) * 0.6 * tw, mw);
    }
    let i = 0;
    for (const k of keys) {
      const lower = k[0] === 'L', sideL = k[1] === 'L';
      const sw = Math.sin(t * 1.25 * mo + i * 1.7) * 1.1 * mo;
      const swing = lower ? Math.sin(phi + (sideL ? 0 : Math.PI)) * 7 * walk : 0;
      AR[k].h[1] += sw; AR[k].h[0] += sw * 0.6 * (sideL ? -1 : 1); AR[k].e[1] += sw * 0.4;
      AR[k].h[2] += swing; AR[k].e[2] += swing * 0.5;
      i++;
    }
    q.armKeys = keys; q.arms = AR;
    // fists grip the halo in idle and while walking; palms open to levitate, cast and summon
    q.open = c01(hover * 1.2 + num(w.spread, 0) * 1.5 + num(w.raise, 0) * 1.5 + num(w.charge, 0) * 1.5 + num(w.call, 0) * 1.5 + num(w.reach, 0) * 1.5 + (titan ? 0.6 : 0)) * c01(1 - num(w.throw, 0) * 1.4 - num(w.launch, 0) * 1.4);
    q.tabard = Math.sin(phi) * 0.14 * walk + 0.32 * hover + Math.sin(t * 2.1 * mo) * 0.05 * (0.4 + hover);
    q.tabardRoll = -(f >= 0 ? 1 : -1) * 0.16 * hover;
    q.lean = num(s.lean, 0); q.tilt = num(s.tilt, 0);
    q.alt = s.alt != null ? num(s.alt, 0) : hover * (0.45 * H + Math.sin(t * 1.6 * mo) * 0.03 * H);
    q.eyeK = (0.8 + 0.2 * Math.sin(t * 2.3 * mo) + 0.5 * q.blaze + 0.6 * q.surge) * (stage === 4 ? flick : 1);
    q.glyphK = (0.65 + 0.25 * Math.sin(t * 1.9 * mo) + 0.6 * q.blaze + (phase === 3 ? 0.3 : 0)) * (stage === 3 ? 0.62 : stage === 4 ? 0.4 * flick : 1) + 1.2 * q.surge;
    q.scale3 = num(w.scale3, 1);
    q.suit = s.suit || null;                              // relic parts worn (Titan / fusion)
    return q;
  }

  // ---- meshes (built once) ------------------------------------------------------------------
  let WM = null;
  const NHS = 16, NHG = 16, NRAY = 12;
  function wardenMeshes() {
    if (WM) return WM;
    const spikes = [];
    for (let k = -2; k <= 2; k++) { const tip = -104.5 - (2 - Math.abs(k)) * 1.8; spikes.push(prism([k * 2.6 - 1.25, -99.2, k * 4.1, tip, k * 2.6 + 1.25, -99.2], -1.3, 1.3, { '*': 'G' })); }
    const rayPts = [Math.cos(-0.1) * 29, Math.sin(-0.1) * 29, Math.cos(-0.045) * 39.5, Math.sin(-0.045) * 39.5, 40.6, 0, Math.cos(0.045) * 39.5, Math.sin(0.045) * 39.5, Math.cos(0.1) * 29, Math.sin(0.1) * 29];
    const finR = [10, -91, 21.5, -104.5, 19.4, -108.5, 9, -97], finRb = [10, -91, 15.5, -97.5, 14.2, -99.6, 12.4, -98.2, 9, -96.5];
    const pBase = [19.5, -63, 41.5, -63, 39.5, -71, 21.5, -73.6], pBaseChip = [19.5, -63, 35.5, -63, 39.5, -69, 39.5, -71, 21.5, -73.6];
    const pTrim = [19.2, -63.3, 41.8, -63.3, 41.4, -61.4, 19.6, -61.4], pTop = [24, -72.8, 37.5, -70.8, 35.6, -75.6, 26, -77.2];
    const pSpike = [28, -76.8, 33.4, -75.8, 32.4, -80, 29, -80.6], pTip = [29, -80.4, 32.4, -79.8, 31.4, -83.6];
    const side = (pts, z0, z1, mats) => [prism(pts, z0, z1, mats), prism(mirrorPts(pts), z0, z1, mats)];
    WM = {
      kilt: hexa(-42, -29.5, 22, 12, 25.5, 14),
      belt: hexa(-43.8, -39.4, 21.8, 12.7, 21.8, 12.7, { '*': 'G' }),
      buckle: prism(ngonPts(3.8, 8, TAU / 16), 0, 2.2, { '*': 'G' }),
      tabard: prism([-7, 0, 7, 0, 6.2, 21, 0, 24.4, -6.2, 21], 0, 1.6),
      abdomen: loft(-50.8, pent(22.5, 11, 1.5), -43.6, pent(19.5, 10.6, 1), NAMES5),
      chestLo: loft(-64, pent(30, 14, 3), -50.6, pent(22.5, 11.5, 2), NAMES5),
      chestHi: loft(-73.2, pent(22, 10, 2), -64, pent(30, 14, 3), NAMES5),
      sidePanel: hexa(-62, -52, 1.6, 6.2, 1.6, 5.4),
      socket: prism(ngonPts(5.2, 8, TAU / 16), -1, 0.4, { F: 'E', '*': 'G' }),
      housing: prism(ngonPts(11.2, 8, TAU / 16), -1.6, 1.8, { '*': 'G' }),
      neck: hexa(-74.5, -69.5, 6, 5.5, 5.6, 5.4),
      jaw: hexa(-80, -73, 13.5, 9, 11.5, 8),
      mask: hexa(-91.5, -80, 11.5, 9.5, 13.5, 9),
      brow: hexa(-89.4, -85.2, 12.6, 10.5, 13, 10.7),
      ear: hexa(-84.8, -80.4, 1.5, 3.2, 1.5, 3.2, { '*': 'G' }),
      tier1: hexa(-95.8, -91, 12, 9.6, 13.8, 10.6),
      tier1g: hexa(-93, -90.8, 14, 10.8, 14, 10.8, { '*': 'G' }),
      tier2: hexa(-99.8, -95.6, 8.4, 7.8, 10, 8.6),
      jewel: prism([0, -103.2, 1.7, -100.8, 0, -98.6, -1.7, -100.8], 0, 1.6, { F: 'E', '*': 'G' }),
      spikes,
      fin: side(finR, -1.6, 1.6), finBroken: side(finRb, -1.6, 1.6),
      pBase: side(pBase, -11, 11), pBaseChip: side(pBaseChip, -11, 11), pTrim: side(pTrim, -11.4, 11.4, { '*': 'G' }),
      pTop: side(pTop, -8, 8), pSpike: side(pSpike, -3.6, 3.6), pTip: side(pTip, -2, 2, { '*': 'G' }),
      elbow: hexa(-3.8, 3.8, 4.4, 4.4, 4.4, 4.4),
      knee: hexa(-3.8, 3.6, 6.9, 6.5, 6, 6.1),
      kneeG: hexa(-3.9, -2.2, 7, 6.6, 7, 6.6, { '*': 'G' }),
      ankle: hexa(-2.8, 0.6, 6.9, 6.7, 6.9, 6.7, { '*': 'G' }),
      footUp: hexa(0, 4.2, 7.4, 6.4, 8.6, 7.4),
      footBase: hexa(4.2, 9, 10.8, 8.6, 10.8, 9, null, [0, 1.6], [0, 1.9]),
      palm: hexa(0, 6.8, 5.0, 3.1, 5.4, 2.9),
      finger: hexa(0, 5.6, 1.35, 1.35, 1.15, 1.15),
      fist: hexa(5.8, 10.6, 5.6, 3.7, 5.0, 3.5),
      fistG: hexa(7.4, 8.8, 5.75, 3.85, 5.65, 3.8, { '*': 'G' }),
      haloSeg: arcSeg(23.6, 31, 0, TAU / NHS + 0.004, -2.6, 2.6),
      haloGold: arcSeg(21.3, 23.9, 0, TAU / NHG + 0.004, -3.0, 3.5, { '*': 'G' }),
      ray: prism(rayPts, -1.8, 1.8),
      disc: prism(ngonPts(21.6, 32), -1.4, 1.0, { F: 'E' }),
      chunk: [prism([-2, -1.4, 1.6, -2, 2.4, 0.6, 0.4, 2, -2.2, 1.2], -1.4, 1.5), prism([-1.4, -1.8, 1.8, -1.2, 1.4, 1.6, -1.8, 1.2], -1.1, 1.2), prism([0, -2.2, 2, 0.4, -0.6, 1.8, -2, -0.4], -1.6, 1)],
    };
    return WM;
  }

  // ---- the rig: world (figure frame) transforms of every part -------------------------------
  function legIK(hip, ank, out, fwd) {
    const mx = (hip[0] + ank[0]) / 2, my = (hip[1] + ank[1]) / 2, mz = (hip[2] + ank[2]) / 2;
    const d = Math.hypot(ank[0] - hip[0], ank[1] - hip[1], ank[2] - hip[2]), Lb = 16.6;
    const bend = Math.sqrt(Math.max(0, Lb * Lb - (d / 2) * (d / 2)));
    return [mx + fwd[0] * bend + out * 1.6, my + fwd[1] * bend - bend * 0.25, mz + fwd[2] * bend];
  }
  function wardenRig(q) {
    const s3 = q.scale3 || 1;
    let root = tf(q.ox3 || 0, -(q.altU || 0), q.oz3 || 0, mM(mY(q.yawL), mSc(s3, s3, s3)));
    if (q.lean || q.tilt) root = tPiv(root, 0, -50, 0, mM(mZ(q.lean || 0), mX(q.tilt || 0)));
    const hips = tMov(root, q.bx, q.by, 0);
    const torso = tPiv(hips, 0, -43.6, 0, mM(mY(q.twist + (q.yaw - q.yawL)), mX(q.bend)));
    const head = tPiv(torso, 0, -73, 0, mM(mY(q.headTw), mX(q.nod)));
    const hs = q.haloScale || 1;
    let haloM = tMov(head, 0, -88 + q.breathe * 0.5, -14);
    if (q.stage === 4 && !q.titan && !(q.suit && q.suit.arc0)) {
      // CRITICAL: the halo has cracked loose from its mount; it hangs askew (rolled and tipped back,
      // a few units low and to one side) and shudders now and then. A 3D tilt, so it follows the head.
      const jolt = q.reduced ? 0 : 0.035 * Math.sin(q.t * 9.0) * bump(wrapT(q.t, 2.7), 0, 0.05, 0.25, 0.6);
      haloM = tM(haloM, { m: mM(mZ(0.26 + jolt), mX(0.22)), p: [4.5, 5.5, -1.5] });
    }
    const halo = tM(haloM, { m: mSc(hs, hs, hs), p: [0, 0, 0] });
    const fwdT = mv(torso.m, 0, 0, 1), fwdR = mv(root.m, 0, 0, 1);
    const arms = {};
    for (const k of q.armKeys) {
      const a = q.arms[k], sh = SHOULDER3[k];
      arms[k] = { s: tP(torso, sh[0], sh[1], sh[2]), e: tP(torso, a.e[0], a.e[1], a.e[2]), h: tP(torso, a.h[0], a.h[1], a.h[2]) };
    }
    const legs = [];
    for (const sd of [-1, 1]) {
      const an = sd < 0 ? q.ankL : q.ankR;
      const hipW = tP(hips, sd * 12, -40, 0), ankW = tP(root, an[0], an[1], an[2]);
      const kneeW = legIK(hipW, ankW, 0, fwdR);
      const kneeWo = [kneeW[0] + root.m[0] * sd * 1.6 * s3, kneeW[1], kneeW[2] + root.m[6] * sd * 1.6 * s3];
      const foot = tM(tf(ankW[0], ankW[1], ankW[2], root.m), { m: mM(mY(sd < 0 ? q.footTwL : q.footTwR), mX(q.toe)), p: [0, 0, 0] });
      legs.push({ sd, hip: hipW, knee: kneeWo, ank: ankW, foot });
    }
    const b = q.breathe;
    return {
      root, hips, torso, head, halo, arms, legs, fwdT, s3,
      core: tP(torso, 0, -55 + b * 0.5, 16.2),
      coreT: tPiv(tMov(torso, 0, -55 + b * 0.5, 15), 0, 0, 0, mX(-0.25)),
      eyes: [tP(head, -6, -82, 10.2), tP(head, 6, -82, 10.2)],
      haloC: tP(halo, 0, 0, 0),
    };
  }

  // ---- decals: drawn in a face's own plane (they foreshorten and turn with the stone) --------
  let CUR = null;          // { q, P } of the figure being drawn (decals run inside rFlush)
  // the light inside the cracked stone: ember orange (violet in Totality), hotter than the gold inlay
  // so a fissure never reads as decoration
  const GLOW_RGB = () => (CUR.q.phase === 3 ? '206,140,255' : '255,138,48');
  const DEC = {
    jaw(ctx, P) {
      const q = CUR.q;
      fp(ctx, P.sh, [-5.6, -77.4, 5.6, -77.4, 4.6, -74.4, -4.6, -74.4]);
      ctx.fillStyle = P.goldDk; for (let k = -1; k <= 1; k++) ctx.fillRect(k * 2.8 - 0.6, -77.2, 1.2, 2.6);
      inlay(ctx, P, [[-10.5, -80, -9.2, -76.6, -7, -75.4], [10.5, -80, 9.2, -76.6, 7, -75.4]], q.glyphK * 0.8);
      if (q.stage >= 2) crack(ctx, [-8.8, -80, -10.2, -77.6, -8.4, -75.6, -9.8, -73.2], GLOW_RGB(), q.stage >= 3 ? 0.6 : 0);
      if (q.stage >= 3) fp(ctx, '#1a161e', [8.5, -73, 11.5, -73, 12.1, -75.6, 10, -75.2]);
      if (q.stage >= 4) crack(ctx, [3.5, -80, 4.6, -78, 3.2, -76.2], GLOW_RGB(), 0.8);
    },
    mask(ctx, P) {
      const q = CUR.q, eyeCol = q.phase === 3 ? '#e4d2ff' : P.eye;
      ao(ctx, -14, -85.2, 14, -83, 0.38);
      fp(ctx, P.sh, [-10.4, -83.9, -2.3, -82.7, -2.3, -80.3, -9.3, -81.1]);
      fp(ctx, P.sh, [2.3, -82.7, 10.4, -83.9, 9.3, -81.1, 2.3, -80.3]);
      const ek = c01(q.eyeK);
      ctx.save(); ctx.globalAlpha = 0.55 + 0.45 * ek;
      fp(ctx, eyeCol, [-9.5, -83.3, -3, -82.3, -3, -81, -8.6, -81.6]);
      fp(ctx, eyeCol, [3, -82.3, 9.5, -83.3, 8.6, -81.6, 3, -81]);
      ctx.restore();
      fp(ctx, P.gold, [-1, -84.6, 1, -84.6, 1.8, -80, -1.8, -80]);
      if (q.stage >= 1) { ctx.strokeStyle = 'rgba(214,222,206,0.32)'; ctx.lineWidth = lw(0.45); ctx.beginPath(); ctx.moveTo(6.5, -90.6); ctx.lineTo(9.4, -90.1); ctx.stroke(); }
      if (q.stage >= 2) crack(ctx, [-7.2, -91.6, -6.2, -90.2, -7.6, -89.4], GLOW_RGB(), q.stage >= 3 ? 0.5 : 0);
      if (q.stage >= 4) {
        crack(ctx, [7.6, -91.6, 8.8, -90.1, 7.4, -89.3], GLOW_RGB(), 0.8);
        const notch = [7.2, -91.6, 11.6, -91.6, 11.6, -86.2, 10.2, -87.4, 9.4, -89.6];
        fp(ctx, '#1a161e', notch);
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = 'rgba(' + GLOW_RGB() + ',' + (0.6 * fissK(q)).toFixed(3) + ')'; ctx.lineWidth = lw(0.7);
        path(ctx, notch); ctx.stroke(); ctx.restore();
        crack(ctx, [-4.6, -91.4, -3.4, -88.6, -5, -86.6, -3.8, -84.6], GLOW_RGB(), 0.9, 1.1);
      }
    },
    brow(ctx, P) {
      fp(ctx, P.gold, [-13, -86.4, 13, -86.4, 13, -85.2, -13, -85.2]);
      if (CUR.q.stage >= 3) fp(ctx, '#1a161e', [-13.2, -89.6, -9.5, -89.6, -10.8, -87.6, -13.2, -86.8]);
    },
    tier1(ctx, P) { moss(ctx, P, -13.6, -95.8, 7.5, 11); },
    chestLoFL(ctx, P) {
      const q = CUR.q, b = q.breathe;
      inlay(ctx, P, [[-27, -63.6, -19, -61.6, -9, -58.6, -6, -56.6], [-17, -51.4, -8.6, -52.6]], q.glyphK);
      if (!q.reduced) conduitFlow(ctx, [-27, -63.6, -19, -61.6, -9, -58.6, -6, -56.6], q);
      if (q.stage >= 1) { ctx.strokeStyle = 'rgba(214,222,206,0.3)'; ctx.lineWidth = lw(0.45); ctx.beginPath(); ctx.moveTo(-24, -55); ctx.lineTo(-20.5, -54); ctx.moveTo(-23, -53.4); ctx.lineTo(-19.8, -52.6); ctx.stroke(); }
      if (q.stage >= 2) crack(ctx, [-28, -62.6, -23.5, -60, -25, -57.4, -19, -55, -14.5, -56.2], GLOW_RGB(), q.stage >= 3 ? 0.9 : 0.15, q.stage >= 3 ? 2.2 : 1.3);
      if (q.stage >= 3) crack(ctx, [-23.5, -60, -26.5, -54.2, -24.2, -51.4], GLOW_RGB(), 0.8, 1.6);
      void b;
    },
    chestLoFR(ctx, P) {
      const q = CUR.q;
      inlay(ctx, P, [[27, -63.6, 19, -61.6, 9, -58.6, 6, -56.6], [17, -51.4, 8.6, -52.6]], q.glyphK);
      if (!q.reduced) conduitFlow(ctx, [27, -63.6, 19, -61.6, 9, -58.6, 6, -56.6], q);
      if (q.stage >= 2) crack(ctx, [25, -62.6, 19.5, -58.4, 21.5, -55.4, 15.5, -52.6], GLOW_RGB(), q.stage >= 3 ? 0.7 : 0);
      if (q.stage >= 3) {
        fp(ctx, '#1a161e', [19.6, -63.6, 27.8, -63.6, 25.6, -58.6, 21.6, -59.4]);
        ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = 'rgba(' + GLOW_RGB() + ',' + (0.55 * fissK(q)).toFixed(3) + ')'; ctx.lineWidth = lw(0.9);
        path(ctx, [19.6, -63.6, 27.8, -63.6, 25.6, -58.6, 21.6, -59.4]); ctx.stroke(); ctx.restore();
      }
    },
    chestHiFL(ctx, P) {
      const q = CUR.q;
      ao(ctx, -24, -73.2, 1, -69.6, 0.32);
      if (q.stage >= 3) crack(ctx, [-19.5, -72.6, -16.5, -69.2, -18.2, -66.6, -14.6, -64.2], GLOW_RGB(), 0.6);
      void P;
    },
    chestHiFR(ctx, P) {
      const q = CUR.q;
      ao(ctx, -1, -73.2, 24, -69.6, 0.32);
      if (q.stage >= 1) { ctx.strokeStyle = 'rgba(214,222,206,0.3)'; ctx.lineWidth = lw(0.45); ctx.beginPath(); ctx.moveTo(14, -70.5); ctx.lineTo(18.5, -69.4); ctx.stroke(); }
      if (q.stage >= 4) crack(ctx, [8, -72.8, 11.5, -69.6, 9.5, -66.8, 13, -64.6], GLOW_RGB(), 0.9);
      void P;
    },
    abdomen(ctx, P) {
      const q = CUR.q;
      ao(ctx, -24, -50.8, 24, -47.6, 0.35);
      if (q.stage >= 2) crack(ctx, [-12, -46, -7, -48.6, -3, -47], GLOW_RGB(), q.stage >= 3 ? 0.5 : 0, 1.1);
      void P;
    },
    kilt(ctx, P) {
      ao(ctx, -27, -42, 27, -36.5, 0.4);
      ctx.fillStyle = P.sh;
      for (let k = -2; k <= 2; k++) ctx.fillRect(k * 9.6 - 0.5, -40.6, 1, 10.2);
      fp(ctx, P.deep, [-26, -31.4, 26, -31.4, 26, -29.4, -26, -29.4]);
      const q = CUR.q;
      if (q.stage >= 2) crack(ctx, [16, -41, 18.5, -36, 16.4, -31.6], GLOW_RGB(), q.stage >= 3 ? 0.5 : 0);
    },
    kiltSide(ctx, P) { ctx.fillStyle = P.sh; for (let k = -1; k <= 1; k++) ctx.fillRect(k * 8 - 0.5, -40.6, 1, 10.2); },
    tabard(ctx, P) {
      const q = CUR.q;
      fp(ctx, P.gold, [-7, 0, 7, 0, 6.8, 2, -6.8, 2]);
      fp(ctx, P.goldDk, [6.2, 21, 0, 24.4, -6.2, 21, -5.4, 19.6, 0, 22.4, 5.4, 19.6]);
      const gx = 0, gy = 11.5;
      ngon(ctx, P.gold, gx, gy, 2.6, 8, 0);
      ctx.save(); ctx.strokeStyle = P.gold; ctx.lineWidth = lw(1); ctx.beginPath();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; ctx.moveTo(gx + Math.cos(a) * 3.6, gy + Math.sin(a) * 3.6); ctx.lineTo(gx + Math.cos(a) * 5, gy + Math.sin(a) * 5); }
      ctx.stroke(); ctx.restore();
      glow(ctx, gx, gy, 7, '255,190,80', 0.3 * c01(q.glyphK));
    },
    pauldronR(ctx, P) { pauldronDec(ctx, P, 1); },
    pauldronL(ctx, P) { pauldronDec(ctx, P, -1); },
    shin(ctx, P) { const L = CUR.segL || 16; inlay(ctx, P, [[0, 4, 0, L - 3]], CUR.q.glyphK * 0.8); },
    footBase(ctx, P) { fp(ctx, P.gold, [-10.8, 7.6, 10.8, 7.6, 10.8, 9, -10.8, 9]); fp(ctx, P.mossHi, [-9, 4.2, -5, 4.2, -5.6, 5.6, -8.4, 5.4]); },
    ray(ctx, P) { fp(ctx, P.gold, [36.2, -1.5, 40.6, 0, 36.2, 1.5]); fp(ctx, P.goldHi, [37.6, -0.6, 40.2, 0, 37.6, 0.6]); },
    rayCracked(ctx, P) { DEC.ray(ctx, P); crack(ctx, [30, -1.2, 32.5, 0.6, 34.5, -0.4], GLOW_RGB(), 0.4, 1); },
    stud(ctx, P) {
      const a = TAU / NHS / 2, x = Math.cos(a) * 27.3, y = Math.sin(a) * 27.3;
      glow(ctx, x, y, 5, '255,190,80', 0.35 * c01(CUR.q.glyphK));
      fp(ctx, P.goldHi, [x - 1.8, y, x, y - 2.3, x + 1.8, y, x, y + 2.3]);
    },
    housing(ctx, P) { coreArt(ctx, P, CUR.q); },
    disc(ctx, P) { eclipseFace(ctx, P, CUR.q); },
    socket(ctx) { const k = CUR.q.panel; glow(ctx, 0, 0, 9, '255,206,110', 0.6 * k); fp(ctx, 'rgba(255,232,170,' + (0.85 * k).toFixed(3) + ')', ngonPts(3, 8, TAU / 16)); },
  };
  const fissK = (q) => (q.stage === 4 ? 0.65 + 0.35 * Math.sin(q.t * 4.4 * (q.mo || 1)) : q.stage === 3 ? 0.8 : 0.3);
  function ao(ctx, x0, y0, x1, y1, a) {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(12,9,16,' + a + ')'); g.addColorStop(1, 'rgba(12,9,16,0)');
    ctx.fillStyle = g; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  function conduitFlow(ctx, pts, q) {
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    ctx.setLineDash([2.2, 5]); ctx.lineDashOffset = -q.t * 14;
    ctx.strokeStyle = 'rgba(255,240,190,' + (0.55 * c01(q.glyphK)).toFixed(3) + ')'; ctx.lineWidth = lw(0.9); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.stroke();
    ctx.restore();
  }
  function pauldronDec(ctx, P, s) {
    const q = CUR.q, X = (v) => s * v;
    inlay(ctx, P, [[X(23.5), -67.8, X(27), -69.4, X(30.5), -67.6, X(34), -69.4, X(37.5), -67.6]], q.glyphK);
    moss(ctx, P, s > 0 ? 25 : -36, -73.2, 10.5, 3 + s);
    if (q.stage >= 1 && s < 0) { ctx.strokeStyle = 'rgba(214,222,206,0.32)'; ctx.lineWidth = lw(0.45); ctx.beginPath(); ctx.moveTo(X(31), -65.6); ctx.lineTo(X(35), -64.6); ctx.stroke(); }
    if (q.stage >= 2) crack(ctx, [X(26), -71.4, X(29), -68.2, X(27.6), -65.6, X(30), -63.4], GLOW_RGB(), q.stage >= 3 ? 0.6 : 0);
  }
  // the chest core: an annular eclipse in a gold octagon (the WEAK SPOT)
  function coreArt(ctx, P, q) {
    const t = q.t, tot = q.eclipse > 0.985, R0 = 7.2;
    const pulse = 0.5 + 0.5 * Math.sin(t * (q.reduced ? 1.7 : 3.4));
    ring(ctx, P.gold, 0, 0, R0 * 1.2, R0 * 1.42, 8, TAU / 16);
    ring(ctx, P.goldHi, 0, 0, R0 * 1.34, R0 * 1.42, 8, TAU / 16);
    ngon(ctx, P.sh, 0, 0, R0 * 1.12, 24, 0);
    const g = ctx.createRadialGradient(0, 0, R0 * 0.3, 0, 0, R0);
    g.addColorStop(0, '#fff6dc'); g.addColorStop(0.62, tot ? '#ffe6b0' : P.sunHi); g.addColorStop(1, tot ? '#c79bff' : P.sun);
    ctx.beginPath(); ngonPath(ctx, 0, 0, R0, 24, 0); ctx.fillStyle = g; ctx.fill();
    ngon(ctx, P.moon, 0, 0, R0 * 0.5, 24, 0);
    ring(ctx, tot ? 'rgba(200,160,255,0.85)' : 'rgba(255,170,90,0.75)', 0, 0, R0 * 0.5, R0 * 0.6, 24, 0);
    // the glint: a sweep across the lens every 2.4 s
    const gp = wrapT(t, 2.4) / 2.4;
    if (gp < 0.2) {
      const k = gp / 0.2;
      ctx.save(); ctx.beginPath(); ngonPath(ctx, 0, 0, R0, 24, 0); ctx.clip();
      const bx = -R0 * 1.7 + R0 * 3.4 * k;
      fp(ctx, 'rgba(255,246,222,0.5)', [bx - R0 * 0.25, -R0 * 1.2, bx + R0 * 0.25, -R0 * 1.2, bx - R0 * 0.35, R0 * 1.2, bx - R0 * 0.85, R0 * 1.2]);
      ctx.restore();
    }
    void pulse;
  }
  // the eclipse face of the halo (in the halo plane)
  function eclipseFace(ctx, P, q) {
    const t = q.t, ecl = q.eclipse, tot = ecl > 0.985;
    const fl = q.stage === 4 ? 0.7 + 0.3 * q.flick : 1;
    if (tot) {
      ngon(ctx, P.moon, 0, 0, 21.7, 40, 0);
      ring(ctx, 'rgba(255,238,200,' + (0.92 * fl).toFixed(3) + ')', 0, 0, 20.2, 21.7, 40, 0);
      const da = -0.7 + Math.sin(t * 0.4 * q.mo) * 0.25;
      glow(ctx, Math.cos(da) * 21, Math.sin(da) * 21, 9, '255,238,200', 0.55 * fl);
    } else {
      const g = ctx.createRadialGradient(-5, -5, 2, 0, 0, 21.7);
      g.addColorStop(0, P.sunHi); g.addColorStop(0.55, P.sun); g.addColorStop(1, '#f08a2a');
      ctx.beginPath(); ngonPath(ctx, 0, 0, 21.7, 40, 0); ctx.fillStyle = g; ctx.fill();
      const d = (1 - ecl) * 44, am = -0.62;
      ngon(ctx, P.moon, Math.cos(am) * d, Math.sin(am) * d, 21.4, 40, 0);
      ring(ctx, 'rgba(160,120,230,0.5)', Math.cos(am) * d, Math.sin(am) * d, 20.4, 21.4, 40, 0);
      if (fl < 1) { ctx.fillStyle = 'rgba(20,14,30,' + ((1 - fl) * 0.5).toFixed(3) + ')'; ctx.beginPath(); ngonPath(ctx, 0, 0, 21.7, 40, 0); ctx.fill(); }
    }
  }

  // ---- building the figure ---------------------------------------------------------------------
  // a stone limb segment a->b (built at its true length so decals keep their proportions)
  function limbSeg(T0, a, b, wa, wb, da, db, hint, o) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1e-3;
    const M = hexa(0, L, wa / 2, da / 2, wb / 2, db / 2, o && o.mats);
    const T = tM(T0, { m: mAlign(d, hint), p: a.slice() });
    return { M, T, L, it: rMesh(M, T, o) };
  }
  function addArm(arm, w0, w1, hint, open, P, o) {
    o = o || {};
    const hd = n3(arm.h[0] - arm.e[0], arm.h[1] - arm.e[1], arm.h[2] - arm.e[2]);
    const sc = o.sc || 1, mat = o.mat || 'S', b0 = o.bias || 0;
    const op = (x) => Object.assign({ alpha: o.alpha, clipY: o.clipY }, x);
    const qa = o.qa ? (id) => qaTag(o.qa + id) : () => {};             // (C10, edit e) the bone pass's tags
    qa('upper');
    limbSeg(tf(0, 0, 0), arm.s, arm.e, w0 * sc, w1 * sc, w0 * 0.95 * sc, w1 * 0.95 * sc, hint, op({ mat, bias: b0 }));
    qa('elbow');
    rMesh(WM.elbow, tf(arm.e[0], arm.e[1], arm.e[2], mM(mAlign(hd, hint), mSc(sc * w1 / 8.8, sc * w1 / 8.8, sc * w1 / 8.8))), op({ mat: o.jointMat || 'S', bias: b0 + 0.2 }));
    if (o.broken) {
      // broken off below the elbow: a short jagged stump, the fissure glowing inside it
      const Lf = Math.hypot(arm.h[0] - arm.e[0], arm.h[1] - arm.e[1], arm.h[2] - arm.e[2]);
      const end = [arm.e[0] + hd[0] * Lf * 0.42, arm.e[1] + hd[1] * Lf * 0.42, arm.e[2] + hd[2] * Lf * 0.42];
      qa('stump');
      limbSeg(tf(0, 0, 0), arm.e, end, w1 * 0.96 * sc, w1 * 1.0 * sc, w1 * 0.92 * sc, w1 * 0.96 * sc, hint, op({ mat, bias: b0 }));
      rMesh(WM.chunk[1], tf(end[0], end[1], end[2], mM(mAlign(hd, hint), mSc(2.2 * sc, 1.2 * sc, 2.2 * sc))), op({ mat: 'D', bias: b0 + 0.2, edge: false }));
      const c = camOf(end), q = CUR.q;
      rItem(c[2] + 1, (ctx) => { const p = scr(c); glow(ctx, p[0], p[1], 9 * K * sc, q.phase === 3 ? '200,140,255' : '255,120,44', 0.45 * fissK(q)); });
      return;
    }
    qa('fore');
    const fa = limbSeg(tf(0, 0, 0), arm.e, arm.h, w1 * 0.96 * sc, w1 * 1.08 * sc, w1 * 0.92 * sc, w1 * sc, hint, op({ mat, bias: b0 }));
    // gold bracer between 56% and 86% of the forearm
    const L = fa.L, ba = [arm.e[0] + hd[0] * L * 0.56, arm.e[1] + hd[1] * L * 0.56, arm.e[2] + hd[2] * L * 0.56];
    const bb = [arm.e[0] + hd[0] * L * 0.86, arm.e[1] + hd[1] * L * 0.86, arm.e[2] + hd[2] * L * 0.86];
    limbSeg(tf(0, 0, 0), ba, bb, w1 * 1.3 * sc, w1 * 1.32 * sc, w1 * 1.24 * sc, w1 * 1.26 * sc, hint, op({ mat: 'G', bias: b0 + 0.4 }));
    // the hand, along the forearm
    const s = sc * w1 * 1.05 / 9, HT = tf(arm.h[0], arm.h[1], arm.h[2], mM(mAlign(hd, hint), mSc(s, s, s)));
    qa(o.split ? (open > 0.5 ? 'handOpen' : 'handFist') : 'hand');
    rMesh(WM.palm, HT, op({ mat, bias: b0 + 0.3 }));
    if (open > 0.5) { for (const fx0 of [-3.3, 0, 3.3]) rMesh(WM.finger, tMov(HT, fx0, 6.4, 0.4), op({ mat, bias: b0 + 0.35 })); }
    else { rMesh(WM.fist, HT, op({ mat, bias: b0 + 0.35 })); rMesh(WM.fistG, HT, op({ mat: 'G', bias: b0 + 0.4 })); }
  }
  function addWarden(rig, q, P, opts) {
    const M = wardenMeshes();
    opts = opts || {};
    const { root, hips, torso, head, halo } = rig, st = q.stage, suit = q.suit || {};
    const b = q.breathe;
    // ---- legs (in the root frame; feet planted) ----
    for (const L of rig.legs) {
      const hint = mv(root.m, 0, 0, 1);
      const s3 = rig.s3, lx = L.sd < 0 ? 'L' : 'R';
      qaTag('body_thigh' + lx);
      limbSeg(tf(0, 0, 0), L.hip, L.knee, 13.5 * s3, 11.6 * s3, 13 * s3, 11.2 * s3, hint, { bias: -6 });
      qaTag('body_shin' + lx);
      const sh = limbSeg(tf(0, 0, 0), L.knee, L.ank, 11 * s3, 12.6 * s3, 10.8 * s3, 12 * s3, hint, { dec: { F: (ctx, P2) => { CUR.segL = sh.L / s3; ctx.scale(s3, s3); DEC.shin(ctx, P2); } } });
      const kd = n3(L.ank[0] - L.knee[0], L.ank[1] - L.knee[1], L.ank[2] - L.knee[2]);
      const KT = tf(L.knee[0], L.knee[1], L.knee[2], mM(mAlign(kd, hint), mSc(rig.s3, rig.s3, rig.s3)));
      qaTag('body_knee' + lx);
      rMesh(M.knee, KT, { bias: 1 }); rMesh(M.kneeG, KT, { bias: 1.2 });
      qaTag('body_foot' + lx);
      rMesh(M.ankle, tM(L.foot, tf(0, 0, 0)), { bias: 0.6 });
      rMesh(M.footUp, L.foot, { bias: 0.4 });
      rMesh(M.footBase, L.foot, { bias: 0.2, dec: { F: DEC.footBase } });
    }
    // ---- hips: kilt, belt, tabard ----
    qaTag('body_hips');
    rMesh(M.kilt, hips, { dec: { F: DEC.kilt, L: DEC.kiltSide, R: DEC.kiltSide } });
    rMesh(M.belt, hips, { bias: 0.5 });
    rMesh(M.buckle, tMov(hips, 0, -41.6, 12.7), { bias: 1 });
    const tabT = tM(tMov(hips, 0, -37, 14.2), { m: mM(mZ(q.tabardRoll), mX(-q.tabard)), p: [0, 0, 0] });
    qaTag('body_tabard');
    rMesh(M.tabard, tabT, { bias: 2, dec: { F: DEC.tabard } });
    // ---- torso ----
    const chestT = tMov(torso, 0, b * 0.6, 0);
    qaTag('body_torso');
    rMesh(M.abdomen, torso, { dec: { FL: DEC.abdomen } });
    qaTag('body_chest');
    rMesh(M.chestLo, chestT, { dec: { FL: DEC.chestLoFL, FR: DEC.chestLoFR } });
    rMesh(M.chestHi, chestT, { dec: { FL: DEC.chestHiFL, FR: DEC.chestHiFR } });
    rMesh(M.housing, rig.coreT, { bias: 1.5, dec: { F: DEC.housing } });
    // the side panels over the fusion sockets (they slide back and out when the Warden calls its relics)
    for (const sd of [-1, 1]) {
      const pk = q.panel;
      const PT = tPiv(tMov(chestT, sd * (29.2 + pk * 2.6), 0, -pk * 7), sd * 0, -57, 0, mY(sd * pk * 0.7));
      if (pk > 0.02) rMesh(M.socket, tM(tMov(chestT, sd * 29.4, -57, 0), { m: mY(sd * Math.PI / 2), p: [0, 0, 0] }), { emit: '#ffd98a', dec: { F: DEC.socket }, bias: -0.5 });
      rMesh(M.sidePanel, PT, { bias: 0.3 });
    }
    // ---- neck + head ----
    qaTag('body_torso');
    rMesh(M.neck, torso, { bias: -1 });
    for (let s = 0; s < 2; s++) {
      const broken = s === 0 && st >= 3;
      qaTag(s ? 'body_head' : broken ? 'body_fin0broken' : 'body_fin0');
      rMesh((broken ? M.finBroken : M.fin)[s], tPiv(tMov(head, 0, 0, -3), (s ? 1 : -1) * 9.5, -94, 0, mY((s ? -1 : 1) * 0.42)), { bias: -2, dec: broken ? null : { F: s ? DEC.finTipR : DEC.finTipL } });
    }
    qaTag('body_head');
    rMesh(M.jaw, head, { dec: { F: DEC.jaw } });
    rMesh(M.mask, head, { dec: { F: DEC.mask } });
    rMesh(M.brow, head, { bias: 0.8, dec: { F: DEC.brow } });
    for (const sd of [-1, 1]) rMesh(M.ear, tMov(head, sd * 13.4, 0, 0), { bias: 0.2 });
    rMesh(M.tier1, head, { dec: { F: DEC.tier1 } });
    rMesh(M.tier1g, head, { bias: 0.3 });
    if (!suit.crown) rMesh(M.tier2, head, { bias: 0.1 });
    for (let k = 0; k < 5; k++) {
      if (suit.crown) break;                                          // the crown seats over the crest
      if ((k === 4 && st >= 3) || (k === 0 && st >= 4)) continue;   // crest spikes break off
      qaTag(k === 0 ? 'body_spike0' : k === 4 ? 'body_spike4' : 'body_head');
      rMesh(M.spikes[k], tMov(head, 0, 0, 4.8), { bias: 0.4, mat: k === 2 ? 'G' : 'G' });
    }
    qaTag('body_head');
    if (!suit.crown) rMesh(M.jewel, tMov(head, 0, 0, 9), { bias: 1, emit: q.phase === 3 ? '#e4d2ff' : '#ffe6a0' });
    // ---- the eclipse halo: a ring that turns with the head ----
    addHalo(rig, q, P, halo);
    // ---- arms (depth-sorted against the torso every frame) ----
    const hint = rig.fwdT;
    for (const k of q.armKeys) {
      if (k[0] === 'M') continue;                                     // the Titan's middle arms come with the suit
      const upper = k[0] === 'U';
      const broken = st >= 4 && k === (q.mw < 0.5 ? 'LL' : 'LR');
      addArm(rig.arms[k], upper ? 10.5 : 9, upper ? 8.6 : 7.6, hint, upper ? q.open : (q.titan || suit.chakL ? 0 : 0.2), P, { sc: rig.s3, broken, qa: QA_ARM[k], split: upper });
    }
    // ---- pauldrons ----
    for (let s = 0; s < 2; s++) {
      if (s === 0 ? suit.pauldL : suit.pauldR) continue;              // a relic pauldron sits over it
      const sd = s ? 1 : -1, lead = (sd < 0) === (q.mw < 0.5);
      const PT = tPiv(chestT, sd * 30, -66, 0, mZ(sd * 0.08 * c01(q.open))), pid = 'body_pauld' + (s ? 'R' : 'L');
      qaTag(pid + (st >= 2 && lead ? 'chip' : 'base'));
      rMesh(((st >= 2 && lead) ? M.pBaseChip : M.pBase)[s], PT, { bias: 2.5, dec: { F: s ? DEC.pauldronR : DEC.pauldronL } });
      qaTag(pid);
      rMesh(M.pTrim[s], PT, { bias: 2.6 });
      rMesh(M.pTop[s], PT, { bias: 2.8 });
      qaTag(pid + 'spike');
      if (!(st >= 3 && lead)) { rMesh(M.pSpike[s], PT, { bias: 3 }); rMesh(M.pTip[s], PT, { bias: 3.1 }); }
    }
    // ---- lights at their own depths ----
    const coreC = camOf(rig.core), coreN = mv(R.cam, ...mv(rig.coreT.m, 0, 0, 1)), cf = c01(coreN[2] * 1.3 + 0.15);
    rItem(coreC[2] + 2, (ctx) => {
      const p = scr(coreC), tot = q.eclipse > 0.985, pulse = 0.5 + 0.5 * Math.sin(q.t * (q.reduced ? 1.7 : 3.4)), R0 = 7.2 * K * rig.s3;
      glow(ctx, p[0], p[1], R0 * 4.6, tot ? '214,166,255' : '255,190,80', (0.30 + 0.14 * pulse + 0.18 * q.expose + 0.3 * q.surge) * cf);
      glow(ctx, p[0], p[1], R0 * 2.3, '255,226,150', (0.30 + 0.16 * pulse + 0.16 * q.expose) * cf);
      const gp = wrapT(q.t, 2.4) / 2.4, sk = bump(gp, 0.08, 0.16, 0.22, 0.38) * (q.reduced ? 0.7 : 1) * cf;
      sparkle(ctx, p[0] + R0 * 0.62, p[1] - R0 * 0.66, R0 * (1.2 + 0.9 * sk), 0.9 * sk);
    });
    const eyeRgb = q.phase === 3 ? '206,170,255' : '255,206,100';
    const hn = mv(R.cam, ...mv(head.m, 0, 0, 1)), ef = c01(hn[2] * 1.4 + 0.1);
    for (const e of rig.eyes) {
      const c = camOf(e);
      rItem(c[2] + 1.5, (ctx) => { const p = scr(c); glow(ctx, p[0], p[1], 10 * K * rig.s3, eyeRgb, 0.42 * q.eyeK * ef); });
    }
    const jw = camOf(tP(head, 0, -100.8, 11));
    rItem(jw[2] + 1, (ctx) => { const p = scr(jw); glow(ctx, p[0], p[1], 6 * K * rig.s3, '255,200,90', 0.4 * c01(q.glyphK) * ef); });
    // the Sunfire Orb forming between the raised palms
    if (q.orb > 0.02) {
      const a = rig.arms.UL.h, c2 = rig.arms.UR.h, o3 = [(a[0] + c2[0]) / 2, Math.min(a[1], c2[1]) - 5, (a[2] + c2[2]) / 2 + 2], oc = camOf(o3);
      rItem(oc[2] + 3, (ctx) => {
        const p = scr(oc);
        glow(ctx, p[0], p[1], 26 * K * q.orb, '255,170,60', 0.55 * q.orb);
        ctx.translate(p[0], p[1]); sunOrbArt(ctx, 7.5 * K * q.orb, q.t * 3, q.mo);
      });
    }
    // vines hang from the shoulder and the belt (gravity: they hang straight down in the world)
    qaTag('body_chest');
    if (!suit.pauldR) addVine(tP(chestT, 33, -63, 9), 12 * rig.s3, q, 4.1);
    qaTag('body_hips');
    addVine(tP(hips, -19, -41, 12), 17 * rig.s3, q, 1.3);
    addVine(tP(hips, 9, -40, 12.8), 9 * rig.s3, q, 2.2);
    qaTag(null);                                                    // the damage's falling chunks are no bone's
    if (st >= 2) addDamageFx(rig, q, P);
  }
  DEC.finTipL = (ctx, P) => fp(ctx, P.gold, [-19.4, -108.5, -21.5, -104.5, -20.4, -103.6, -18.6, -107]);
  DEC.finTipR = (ctx, P) => fp(ctx, P.gold, [19.4, -108.5, 21.5, -104.5, 20.4, -103.6, 18.6, -107]);

  // a vine's six points (figure frame), hanging from top and swaying
  function vinePts3(top, len, q, seed) {
    const sway = Math.sin(q.t * 1.6 * q.mo + seed) * 1.2 + q.tabard * 6, out = [];
    for (let j = 0; j <= 5; j++) out.push([top[0] + Math.sin(j * 1.1 + seed) * 1.2 + sway * (j / 5) * (j / 5) * 2.4, top[1] + (j * len) / 5, top[2] + 0.4]);
    return out;
  }
  function addVine(top, len, q, seed) {
    const c0 = camOf(top);
    rItem(c0[2] + 2.2, (ctx) => {
      const P = CUR.P, pts = vinePts3(top, len, q, seed).map((w) => scr(camOf(w)));
      ctx.strokeStyle = P.mossDk; ctx.lineWidth = Math.max(0.9, 1.0 * K); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); for (let j = 1; j < pts.length; j++) ctx.lineTo(pts[j][0], pts[j][1]); ctx.stroke();
      for (let j = 1; j <= 5; j++) {
        const lx = pts[j][0], ly = pts[j][1], s = j % 2 ? 1 : -1, L2 = 2.1 * K;
        fp(ctx, j % 2 ? P.moss : P.mossHi, [lx, ly, lx + s * L2, ly - L2 * 0.5, lx + s * L2 * 1.6, ly + L2 * 0.3, lx + s * L2 * 0.5, ly + L2 * 0.6]);
      }
    });
    if (QB && R) { const it = R.items[R.items.length - 1]; it.bone = QB.cur; it.vine = vinePts3(top, len, q, seed); }   // (C10, edit e)
  }

  // the halo: a faceted stone ring (its own shading per facet), gold inner ring, carved rays,
  // the eclipse face; it spins about its own axle and turns with the head, so it is an ellipse
  // that narrows and widens with the head's yaw. Damage knocks segments and rays out of it.
  const HALO_GAPS = { 3: [5, 6], 4: [5, 6, 7, 12, 13] }, RAY_GONE = { 3: [7], 4: [7, 6, 2, 11] };
  function addHalo(rig, q, P, halo) {
    const M = WM, st = q.stage, spinT = tRot(halo, mZ(q.spin));
    const gaps = HALO_GAPS[st] || [], rays = RAY_GONE[st] || [];
    for (let i = 0; i < NHS; i++) {
      if (gaps.indexOf(i) >= 0) continue;
      qaTag(i === 5 || i === 6 ? 'body_haloGap3' : i === 7 || i === 12 || i === 13 ? 'body_haloGap4' : 'body_halo');
      rMesh(M.haloSeg, tRot(spinT, mZ((i / NHS) * TAU)), { bias: -1, dec: i % 4 === 1 ? { F: DEC.stud } : null });
    }
    qaTag('body_haloCore');
    for (let i = 0; i < NHG; i++) rMesh(M.haloGold, tRot(halo, mZ((i / NHG) * TAU)), { bias: -0.6 });
    for (let i = 0; i < NRAY; i++) {
      if (rays.indexOf(i) >= 0) continue;
      qaTag(i === 7 ? 'body_haloGap3' : i === 6 || i === 2 || i === 11 ? 'body_haloGap4' : 'body_halo');
      rMesh(M.ray, tRot(spinT, mZ((i / NRAY) * TAU + 0.13)), { bias: -1.4, dec: { F: st >= 2 && i === 4 ? DEC.rayCracked : DEC.ray } });
    }
    qaTag('body_haloCore');
    rMesh(M.disc, halo, { bias: -0.2, emit: 'rgba(0,0,0,0)', dec: { F: DEC.disc }, clipDec: true });
    // the halo's light and the corona, painted in the halo's own plane (so they turn with it)
    const hc = camOf(rig.haloC), hn = mv(R.cam, ...mv(halo.m, 0, 0, 1)), facing = c01(Math.abs(hn[2]) * 1.2);
    const A = rPlane(halo), tot = q.eclipse > 0.985, bl = q.blaze;
    rItem(hc[2] - 6, (ctx) => {
      ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
      glow(ctx, 0, 0, 74, tot ? '170,120,255' : '255,180,80', ((tot ? 0.36 : 0.22) + 0.26 * bl + 0.3 * q.surge) * (0.5 + 0.5 * facing));
      if (tot) {
        glow(ctx, 0, 0, 46, '255,222,170', 0.22 + 0.2 * bl);
        // Totality back-light: the corona behind the halo rims its stone ring in violet, so the
        // ring keeps its silhouette against the night sky (it sits behind the segments, so only
        // the outer edge shows; it lies in the halo's plane and narrows with the head's turn)
        ctx.globalCompositeOperation = 'screen';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(196,150,255,' + (0.5 * (0.6 + 0.4 * facing)).toFixed(3) + ')'; ctx.lineWidth = 3.4;
        ctx.beginPath(); ngonPath(ctx, 0, 0, 31.4, NHS * 2, 0); ctx.stroke();
        ctx.strokeStyle = 'rgba(236,214,255,' + (0.4 * (0.6 + 0.4 * facing)).toFixed(3) + ')'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ngonPath(ctx, 0, 0, 31.6, NHS * 2, 0); ctx.stroke();
      }
      const cs = tot ? 1 : bl * 0.7;
      if (cs > 0.01) {
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < 22; i++) {
          const a = (i / 22) * TAU + q.t * 0.1 * q.mo + hash(i) * 0.12;
          const fl = 0.55 + 0.45 * Math.sin(q.t * (1.4 + hash(i + 1) * 1.6) * q.mo + i * 2.3);
          const len = (10 + hash(i + 7) * 18) * (0.55 + 0.55 * fl) * cs * (1 + 0.45 * bl), r0 = 30, wd = 0.07 + hash(i + 3) * 0.07;
          const tipA = a + Math.sin(q.t * 0.7 + i) * 0.05;
          fp(ctx, i % 2 ? 'rgba(255,214,150,0.34)' : 'rgba(190,150,255,0.34)', [Math.cos(a - wd) * r0, Math.sin(a - wd) * r0, Math.cos(tipA) * (r0 + len), Math.sin(tipA) * (r0 + len), Math.cos(a + wd) * r0, Math.sin(a + wd) * r0]);
        }
      }
    });
    rItem(hc[2] + 0.6, (ctx) => { ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]); glow(ctx, 0, 0, 30, tot ? '255,232,190' : '255,214,120', (0.16 + 0.2 * bl) * facing); });
  }

  // ---- damage fx: chunks breaking off specific parts and falling (tumbling in 3D), dust ------
  // Emitters live on the parts (so they follow them as the Warden turns, walks or flies):
  // [frame, x, y, z, first stage, period s, phase]
  const CHUNK_EMIT = [
    ['torso', -21, -58, 14, 2, 2.6, 0.3], ['torso', 24, -61, 13, 3, 1.9, 1.1], ['head', -10, -74, 8, 3, 2.3, 0.7],
    ['torso', -33, -67, 6, 2, 3.1, 1.9], ['halo', 25, 19, 0, 3, 1.7, 0.2], ['torso', 15, -46, 12, 4, 1.3, 0.5], ['head', 9, -90, 6, 4, 1.5, 1.2],
  ];
  function addDamageFx(rig, q, P) {
    const st = q.stage, t = q.t, G = 260 / (rig.s3 || 1);
    for (let i = 0; i < CHUNK_EMIT.length; i++) {
      const [fr, ex, ey, ez, s0, per0, ph] = CHUNK_EMIT[i];
      if (st < s0) continue;
      const per = per0 * (st === 4 ? 0.7 : 1), cyc = Math.floor((t - ph) / per), age = t - ph - cyc * per;
      if (age < 0 || age > 1.6) continue;
      const seed = i * 17 + cyc * 3.1, T0 = fr === 'head' ? rig.head : fr === 'halo' ? tRot(rig.halo, mZ(q.spin)) : rig.torso;
      const p0 = tP(T0, ex, ey, ez), vx = (hash(seed) - 0.5) * 26, vz = 6 + hash(seed + 1) * 14, vy = -10 - hash(seed + 2) * 16;
      // fall to the ground (world y = 0), one small bounce, then crumble
      const tHit = (-vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, -p0[1]))) / G;
      let x, y, z, a = age, fade = 1;
      if (a < tHit) { x = p0[0] + vx * a; y = p0[1] + vy * a + 0.5 * G * a * a; z = p0[2] + vz * a; }
      else {
        const b2 = a - tHit, by = -(G * tHit + vy) * 0.28; x = p0[0] + vx * tHit + vx * 0.4 * b2; z = p0[2] + vz * tHit + vz * 0.3 * b2;
        y = Math.min(0, by * b2 + 0.5 * G * b2 * b2); fade = 1 - c01((b2 - 0.25) / 0.35);
        if (b2 < 0.6) { const gp = toScr([x, 0, z]); rItem(z - 30, (ctx) => puff(ctx, gp[0], gp[1] - 2 * K, (2.5 + b2 * 8) * K, seed, '150,138,118', 0.45 * (1 - b2 / 0.6))); }
      }
      if (fade <= 0.02) continue;
      const rot = mM(mX(a * (5 + hash(seed + 3) * 6)), mY(a * (4 + hash(seed + 4) * 5)));
      const sc = (0.7 + hash(seed + 5) * 0.7) * (st >= 3 ? 1.35 : 1) * (rig.s3 || 1);
      rMesh(WM.chunk[i % 3], tf(x, y, z, mM(rot, mSc(sc, sc, sc))), { alpha: fade, edge: false });
    }
    // dust trickling out of the cracks (fine grains, thin)
    const DUST = [['torso', -18, -56, 15], ['torso', 22, -60, 14], ['head', -9, -77, 9], ['torso', -29, -64, 12]];
    const n = st >= 4 ? 4 : st >= 3 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      const [fr, ex, ey, ez] = DUST[i], T0 = fr === 'head' ? rig.head : rig.torso, p0 = tP(T0, ex, ey, ez), c = camOf(p0);
      rItem(c[2] + 3, (ctx) => {
        for (let j = 0; j < 4; j++) {
          const k = wrapT(t * 0.8 + j / 4 + i * 0.37, 1), p = scr(camOf([p0[0] + Math.sin(j * 4 + k * 3 + i) * 1.4, p0[1] + k * 20, p0[2]]));
          ctx.fillStyle = 'rgba(176,164,140,' + (0.75 * (1 - k)).toFixed(3) + ')';
          ctx.fillRect(p[0], p[1], Math.max(1, 1.2 * K), Math.max(1, 1.2 * K));
        }
        if (st >= 3) { const k = wrapT(t * 0.35 + i * 0.29, 1), p = scr(camOf([p0[0] + k * 5, p0[1] - k * 9, p0[2] + 2])); puff(ctx, p[0], p[1], (2.4 + k * 6) * K, i * 2.1, '160,150,130', 0.28 * (1 - k) * c01(k * 5)); }
      });
    }
    // the fissure light: a slow glow on the broken chest (it pulses when critical, never flashes)
    if (st >= 3) {
      const c = camOf(tP(rig.torso, -20, -58, 15));
      rItem(c[2] + 2.5, (ctx) => { const p = scr(c); glow(ctx, p[0], p[1], 15 * K * rig.s3, q.phase === 3 ? '200,140,255' : '255,120,44', 0.34 * fissK(q)); });
    }
  }

  // ---- ground: contact shadows that stretch with height, the gold ground light, levitation ----
  function wardenGround(ctx, rig, q, scale) {
    const sc = scale || 1, altU = q.altU || 0, A = rGround(), af = c01(altU / 120);
    ctx.save();
    ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
    // body shadow: the key light is upper left, so it falls right and stretches as the boss rises
    const off = altU * 0.32 + (q.ox3 || 0), rx = (33 + altU * 0.22) * sc * (rig.s3 || 1), rz = (17 - af * 4) * sc * (rig.s3 || 1);
    ctx.fillStyle = 'rgba(0,0,0,' + (0.36 * (1 - af * 0.6)).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(off, q.oz3 || 0, rx, rz, 0, 0, TAU); ctx.fill();
    // feet: tight dark contact under each planted foot (fades as the foot lifts)
    if (altU < 4) for (const L of rig.legs) {
      const lift = c01(-L.ank[1] / 9 - 1) * 2;
      ctx.fillStyle = 'rgba(0,0,0,' + (0.42 * (1 - c01(lift))).toFixed(3) + ')';
      ctx.beginPath(); ctx.ellipse(L.ank[0] + 0.8, L.ank[2] + 1.5, 12 * (rig.s3 || 1), 10 * (rig.s3 || 1), 0, 0, TAU); ctx.fill();
    }
    ctx.restore();
    glowGround(ctx, A, q.ox3 || 0, q.oz3 || 0, 70 * sc, q.phase === 3 ? '150,110,240' : '255,176,80', 0.16 + 0.1 * q.blaze);
    // levitation: a turning rune circle on the ground + a light column (perspective ellipses)
    const hv = q.hover;
    if (hv > 0.03) {
      const ox = q.ox3 || 0, oz = q.oz3 || 0, rgb = q.phase === 3 ? '196,160,255' : '255,198,96', top = toScr([ox, -altU, oz]), g0 = toScr([ox, 0, oz]);
      if (altU > 4) lightColumn(ctx, g0[0], top[1] + 6 * K, g0[1], 14 * sc * K, 38 * sc * K, rgb, 0.55 * hv);
      glowGround(ctx, A, ox, oz, 52 * sc, rgb, (0.32 + 0.2 * c01(1 - altU / 120)) * hv);
      ctx.save(); ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]); ctx.translate(ox, oz);
      ctx.globalCompositeOperation = 'screen';
      ctx.strokeStyle = 'rgba(' + rgb + ',' + (0.75 * hv).toFixed(3) + ')';
      ctx.lineWidth = 1.3 / Math.max(0.3, Math.abs(A[3]) + Math.abs(A[0]) * 0.2);
      ctx.beginPath(); ngonPath(ctx, 0, 0, 40 * sc, 48, 0); ctx.stroke();
      ctx.beginPath(); ngonPath(ctx, 0, 0, 32 * sc, 48, 0); ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU + q.t * 0.6 * q.mo; ctx.moveTo(Math.cos(a) * 32 * sc, Math.sin(a) * 32 * sc); ctx.lineTo(Math.cos(a) * 40 * sc, Math.sin(a) * 40 * sc); }
      ctx.stroke();
      ctx.restore();
      ctx.save(); ctx.fillStyle = 'rgba(255,226,150,0.85)';
      for (let i = 0; i < 7; i++) {
        const k = wrapT(q.t * 0.45 * q.mo + hash(i), 1), p = toScr([(hash(i + 9) * 2 - 1) * 26 * sc * (1 - k * 0.5), -k * (altU + 4), (hash(i + 3) - 0.5) * 20]);
        ctx.globalAlpha = hv * Math.sin(k * Math.PI);
        ctx.fillRect(p[0], p[1], 1.6 * K, 1.6 * K);
      }
      ctx.restore();
    }
  }
  // a glow lying on the ground plane (an ellipse in perspective)
  function glowGround(ctx, A, x, z, r, rgb, a) {
    if (!(a > 0.004)) return;
    ctx.save(); ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
    glow(ctx, x, z, r, rgb, a);
    ctx.restore();
  }

  function drawWardenFigure(ctx, x, gy, H, q, opt) {
    if (!(H > 2) || !isFinite(x) || !isFinite(gy)) return null;
    opt = opt || {};
    const prevK = K; K = H / 100;
    q.altU = q.alt / K;
    const P = palette(opt.night != null ? opt.night : (q.phase === 3 ? 1 : 0), q.hit, q.dim, q.phase === 3 ? 'violet' : 'sun');
    wardenMeshes();
    const rig = wardenRig(q);
    const prevCur = CUR;
    try {
      rBegin(ctx, x, gy, K, opt.cam, P);
      if (opt.shadows) R.shadows = opt.shadows;
      if (!q.airborne && opt.ground !== false) wardenGround(ctx, rig, q, 1);
      CUR = { q, P };
      addWarden(rig, q, P, opt);
      if (opt.extra) opt.extra(rig, P, q);
      rFlush();
    } finally { R = null; CUR = prevCur; K = prevK; }     // never leave a half-built draw list behind
    return rig;
  }

  // a figure-frame point (design units) of a figure drawn at (x, gy) with k px/unit, on screen
  function figPt(x, gy, k, p) { const c = mv(CAM0, p[0], p[1], p[2]), s = F3 / Math.max(F3 * 0.25, F3 - c[2]); return { x: x + c[0] * s * k, y: gy + c[1] * s * k }; }

  // Screen point of a design-space point on a drawn Warden (for hits and launches): (dx, dy) as
  // seen front-on maps onto the front of the part it belongs to, wherever that part has turned.
  function wardenPoint(x, gy, H, q, dx, dy) {
    const k = H / 100;
    q.altU = q.alt / k;
    const rig = q._rig && q._rigK === k ? q._rig : (q._rig = wardenRig(q), q._rigK = k, q._rig);
    const T = dy < -73 ? rig.head : dy > -42 ? rig.hips : rig.torso;
    const z = dy < -73 ? 10 : dy > -42 ? 13 : dy < -64 ? 12 : 15;
    const c = mv(CAM0, ...tP(T, dx, dy, z)), s = F3 / Math.max(F3 * 0.25, F3 - c[2]);
    return { x: x + c[0] * s * k, y: gy + c[1] * s * k };
  }

  // =================================================================================
  // TEMPLE SENTINEL (minion) -- a small 3D stone guardian. Design: feet 0, crest top -100
  // (= 1.3 tank heights). It faces its target in a 3/4 view; when it is shot down every part
  // flies apart and tumbles in 3D before it crumbles to gold dust.
  // =================================================================================
  let SM = null;
  function sentinelMeshes() {
    if (SM) return SM;
    SM = {
      footUp: hexa(0, 3, 6.4, 5.4, 7.2, 6), footBase: hexa(3, 7, 9.6, 7.4, 9.6, 7.8, null, [0, 1.4], [0, 1.6]),
      skirt: hexa(-26.5, -18, 19.5, 10, 22, 11),
      belt: hexa(-31, -26.2, 20.8, 10.8, 20.8, 10.8, { '*': 'G' }),
      torsoLo: loft(-43, pent(23, 11, 2), -30.5, pent(20, 10, 1.5), NAMES5),
      torsoHi: loft(-55.4, pent(17, 9, 1.5), -43, pent(23, 11, 2), NAMES5),
      headHi: hexa(-80, -66, 11.5, 9, 14.5, 10),
      headLo: hexa(-66, -55, 14.5, 10, 12, 9),
      brow: hexa(-73.8, -69, 13.2, 10.6, 13.4, 10.8),
      spikes: [-1, 0, 1].map((k) => prism([k * 6 - 2.4, -79.6, k * 7.2, -88 - (k === 0 ? 4 : 0), k * 6 + 2.4, -79.6], -1.7, 1.7)),
      disc: prism(ngonPts(16.5, 20), -1.6, 1.6),
      pad: hexa(-60.6, -49, 6.6, 7.8, 7.4, 8.2),
      padG: hexa(-50.6, -48.6, 7.6, 8.4, 7.6, 8.4, { '*': 'G' }),
      elbow: hexa(-3, 3, 3.8, 3.8, 3.8, 3.8),
      hand: hexa(-2, 5, 4, 3.4, 4.4, 3.6),
      shaft: hexa(0, 90, 1.5, 1.5, 1.5, 1.5, { '*': 'G' }),
      blade: prism([-4.2, 0, 0, -14, 4.2, 0, 0, 2.4], -1.3, 1.3, { '*': 'G' }),
    };
    return SM;
  }
  const SDEC = {
    torsoHi(ctx, P) { const q = CUR.q; inlay(ctx, P, [[-12.5, -49, -6.5, -45.5], [12.5, -49, 6.5, -45.5]], q.glow); moss(ctx, P, 6, -55.2, 9, 5); },
    torsoLo(ctx, P) {
      const q = CUR.q;
      inlay(ctx, P, [[-16, -42, -8, -42], [16, -42, 8, -42], [-12.5, -35, -6.5, -38.5], [12.5, -35, 6.5, -38.5]], q.glow);
      glow(ctx, 0, -42, 9, '255,190,80', 0.35 * q.glow);
      fp(ctx, P.gold, [0, -47, 4, -42, 0, -37, -4, -42]); fp(ctx, P.goldHi, [0, -45, 1.8, -42, 0, -39, -1.8, -42]);
    },
    headHi(ctx, P) {
      const q = CUR.q;
      glow(ctx, 0, -66.5, 12, '255,200,96', 0.5 * q.glow);
      fp(ctx, P.sh, [-6, -66.5, 0, -70.4, 6, -66.5, 0, -62.6]);
      fp(ctx, P.eye, [-4.4, -66.5, 0, -69.4, 4.4, -66.5, 0, -63.6]);
      moss(ctx, P, -11.5, -80, 6, 9);
    },
    headLo(ctx, P) { fp(ctx, P.sh, [-4, -60.6, 4, -60.6, 3.4, -58.4, -3.4, -58.4]); },
    brow(ctx, P) { fp(ctx, P.gold, [-13.4, -70.2, 13.4, -70.2, 13.4, -69, -13.4, -69]); },
    spike(ctx, P) { fp(ctx, P.gold, [-1.6, -83, 1.6, -83, 0, -92]); },
    footBase(ctx, P) { fp(ctx, P.gold, [-9.6, 5.8, 9.6, 5.8, 9.6, 7, -9.6, 7]); },
    disc(ctx, P) {
      const q = CUR.q;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + q.t * 0.3 * q.mo, c = Math.cos(a), s = Math.sin(a), nx = -s, ny = c;
        fp(ctx, P.gold, [c * 16 + nx * 1.8, s * 16 + ny * 1.8, c * 23, s * 23, c * 16 - nx * 1.8, s * 16 - ny * 1.8]);
      }
      ring(ctx, P.gold, 0, 0, 11.6, 13.4, 28, 0);
      const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, 11.6);
      g.addColorStop(0, P.sunHi); g.addColorStop(1, P.sun);
      ctx.beginPath(); ngonPath(ctx, 0, 0, 11.6, 28, 0); ctx.fillStyle = g; ctx.fill();
      ctx.save(); ctx.beginPath(); ngonPath(ctx, 0, 0, 11.6, 28, 0); ctx.clip(); ngon(ctx, P.moon, 8.2, -5.8, 11.4, 28, 0); ctx.restore();
    },
  };
  function sentinelQ(s) {
    const t = num(s.t, 0), reduced = !!s.reduced, mo = reduced ? 0.45 : 1, act = s.act || 'idle';
    const f = clamp(num(s.face, 1), -1, 1);
    const q = {
      t, mo, reduced, face: f, yaw: f * YAW,
      walk: act === 'move' ? 1 : 0, phi: t * TAU * 1.5,
      spearUp: 0, spearThrow: 0, crumble: -1, rise: 1, hit: reduced ? 0 : c01(num(s.hit, 0)),
      glow: 0.8 + 0.2 * Math.sin(t * 2.4 * mo), hover: act === 'fly' ? 1 : 0, alt: 0, night: s.phase === 3 ? 1 : 0,
    };
    if (act === 'attack') { const c = wrapT(t, 2.2); q.spearUp = bump(c, 0, 0.7, 1.15, 1.6); q.spearThrow = ramp(c, 0.9, 1.05); }
    if (act === 'fly') q.alt = num(s.alt, 0.5 * 1.3 * num(s.u, 30)) + Math.sin(t * 1.7 * mo) * 2;
    if (s.pose) Object.assign(q, s.pose);
    if (q.face != null) q.yaw = clamp(q.face, -1, 1) * YAW;
    return q;
  }
  // the Sentinel's rig, in its own figure frame (feet at 0)
  function sentinelRig(q) {
    const walk = q.walk, phi = q.phi;
    const bob = -Math.abs(Math.sin(phi)) * 1.6 * walk;
    const root = tf(0, -(q.altU || 0), 0, mY(q.yaw));
    const body = tMov(root, 0, bob, 0);
    const side = q.yaw >= 0 ? 1 : -1;                  // the spear is held on the near side
    const up = q.spearUp, thr = q.spearThrow;
    const shS = [-side * 19, -50, 0], shB = [side * 19, -50, 0];
    // spear arm: idle hand at the hip holding the spear upright; raised it cocks back; the throw snaps forward
    const eS = [-side * lerp(27, 25, up), lerp(-40, -62, up), lerp(4, -6 + 14 * thr, up)];
    const hS = [-side * lerp(28, 20, up), lerp(-31, -76 + 8 * thr, up), lerp(8, -10 + 30 * thr, up)];
    const swing = Math.sin(phi) * 5 * walk;
    const eB = [side * 27, -40, 2 - swing * 0.5], hB = [side * 26, -30, 5 - swing];
    // spear direction in the body frame: upright, cocked back, thrown forward
    const ang = lerp(0, lerp(-0.75, 0.95, thr), up);
    const sd = [0, -Math.cos(ang), Math.sin(ang)];
    const legs = [];
    for (const sdx of [-1, 1]) {
      const lf = Math.max(0, Math.sin(phi + (sdx < 0 ? 0 : Math.PI))) * 6 * walk, st = Math.cos(phi + (sdx < 0 ? 0 : Math.PI)) * 4 * walk;
      legs.push({ sdx, hip: tP(body, sdx * 9, -26, 0), ank: tP(root, sdx * 10.5, -7 - lf, st), foot: tf(...tP(root, sdx * 10.5, -7 - lf, st), root.m) });
    }
    return { root, body, side, legs, shS: tP(body, ...shS), eS: tP(body, ...eS), hS: tP(body, ...hS), shB: tP(body, ...shB), eB: tP(body, ...eB), hB: tP(body, ...hB), sd: mv(body.m, ...sd), fwd: mv(body.m, 0, 0, 1) };
  }
  // the spear's tip in the figure frame (for the sun darts)
  function spearTip(rig) { return [rig.hS[0] + rig.sd[0] * 52, rig.hS[1] + rig.sd[1] * 52, rig.hS[2] + rig.sd[2] * 52]; }
  function addSentinel(rig, q) {
    const M = sentinelMeshes();
    const cr = q.crumble;
    // after the killing shot every part flies off on its own 3D arc and tumbles, then fades
    const part = (i, T, cen) => {
      if (cr < 0) return T;
      const vx = (hash(i * 3.1 + 1) * 2 - 1) * 70, vy = -60 - hash(i * 5.3 + 2) * 90, vz = (hash(i * 7.7 + 3) * 2 - 1) * 60;
      const yOff = Math.min(vy * cr + 260 * cr * cr, -cen[1] + 2);
      const R3 = mM(mX((hash(i + 7) * 2 - 1) * 7 * cr), mZ((hash(i + 9) * 2 - 1) * 6 * cr));
      return tM(tf(cen[0] + vx * cr, cen[1] + yOff, cen[2] + vz * cr), tM({ m: R3, p: [0, 0, 0] }, tM(tf(-cen[0], -cen[1], -cen[2]), T)));
    };
    const al = cr >= 0 ? c01(1.6 - cr * 1.6) : 1;
    const o = (x) => Object.assign({ alpha: al }, x || {});
    const B = rig.body, hint = rig.fwd;
    // legs + feet
    for (const L of rig.legs) {
      const cen = tP(B, L.sdx * 10, -16, 0);
      const T0 = part(1 + (L.sdx > 0 ? 10 : 0), tf(0, 0, 0), cen);
      limbSeg(T0, L.hip, L.ank, 12, 12.6, 11, 11.6, hint, o());
      const F = tM(T0, L.foot);
      rMesh(M.footUp, F, o({ bias: 0.4 })); rMesh(M.footBase, F, o({ bias: 0.2, dec: { F: SDEC.footBase } }));
    }
    // body
    const TB = part(3, B, tP(B, 0, -40, 0));
    rMesh(M.skirt, TB, o()); rMesh(M.belt, TB, o({ bias: 0.4 }));
    rMesh(M.torsoLo, TB, o({ dec: { FL: SDEC.torsoLo, FR: SDEC.torsoLo } })); rMesh(M.torsoHi, TB, o({ dec: { FL: SDEC.torsoHi, FR: SDEC.torsoHi } }));
    // head
    const TH = part(4, B, tP(B, 0, -68, 0));
    rMesh(M.headLo, TH, o({ dec: { F: SDEC.headLo } })); rMesh(M.headHi, TH, o({ dec: { F: SDEC.headHi } })); rMesh(M.brow, TH, o({ bias: 0.6, dec: { F: SDEC.brow } }));
    for (const sp of M.spikes) rMesh(sp, tMov(TH, 0, 0, 2), o({ bias: 0.3, dec: { F: SDEC.spike } }));
    // the back sun disc
    const TD = part(0, tMov(B, 0, -74, -12), tP(B, 0, -74, -12));
    rMesh(M.disc, TD, o({ bias: -1, dec: { F: SDEC.disc }, clipDec: false }));
    // pauldrons
    for (const sdx of [-1, 1]) { const TP = part(6 + (sdx > 0 ? 1 : 0), tMov(B, sdx * 20, 0, 0), tP(B, sdx * 20, -55, 0)); rMesh(M.pad, TP, o({ bias: 1.2 })); rMesh(M.padG, TP, o({ bias: 1.3 })); }
    // the back arm
    const TA = part(2, tf(0, 0, 0), rig.eB);
    const aB = { s: tP(TA, ...rig.shB), e: tP(TA, ...rig.eB), h: tP(TA, ...rig.hB) };
    limbSeg(tf(0, 0, 0), aB.s, aB.e, 9, 8, 8.6, 7.6, hint, o()); limbSeg(tf(0, 0, 0), aB.e, aB.h, 8, 8.6, 7.6, 8, hint, o());
    rMesh(M.elbow, tf(...aB.e), o({ bias: 0.2 }));
    rMesh(M.hand, tf(aB.h[0], aB.h[1], aB.h[2], mAlign([aB.h[0] - aB.e[0], aB.h[1] - aB.e[1], aB.h[2] - aB.e[2]], hint)), o({ bias: 0.3 }));
    // the spear arm + spear (a long gold shaft with a sun blade: it turns in 3D with the throw)
    const TS = part(5, tf(0, 0, 0), rig.hS);
    const aS = { s: tP(TS, ...rig.shS), e: tP(TS, ...rig.eS), h: tP(TS, ...rig.hS) };
    const sdW = mv(TS.m, ...rig.sd);
    const butt = [aS.h[0] - sdW[0] * 38, aS.h[1] - sdW[1] * 38, aS.h[2] - sdW[2] * 38], tip = [aS.h[0] + sdW[0] * 52, aS.h[1] + sdW[1] * 52, aS.h[2] + sdW[2] * 52];
    const spT = tf(butt[0], butt[1], butt[2], mAlign(sdW, hint));
    rMesh(M.shaft, spT, o({ bias: 0.8, mat: 'G' }));
    rMesh(M.blade, tf(tip[0], tip[1], tip[2], mM(mAlign([-sdW[0], -sdW[1], -sdW[2]], hint), mSc(1, 1, 1))), o({ bias: 1 }));
    limbSeg(tf(0, 0, 0), aS.s, aS.e, 9, 8, 8.6, 7.6, hint, o({ bias: 1.2 })); limbSeg(tf(0, 0, 0), aS.e, aS.h, 8, 8.6, 7.6, 8, hint, o({ bias: 1.2 }));
    rMesh(M.elbow, tf(...aS.e), o({ bias: 1.4 }));
    rMesh(M.hand, tf(aS.h[0], aS.h[1], aS.h[2], mAlign([aS.h[0] - aS.e[0], aS.h[1] - aS.e[1], aS.h[2] - aS.e[2]], hint)), o({ bias: 1.5 }));
    // the spear blade's glow
    const tc = camOf(tip);
    rItem(tc[2] + 1, (ctx) => { const p = scr(tc); glow(ctx, p[0], p[1], (14 + 10 * q.spearUp) * K, '255,190,80', (0.35 + 0.4 * q.spearUp) * q.glow * al); });
  }
  function drawSentinelFigure(ctx, x, gy, Hs, q) {
    if (!(Hs > 2) || !isFinite(x) || !isFinite(gy)) return null;
    const prevK = K; K = Hs / 100;
    const P = palette(q.night || 0, q.hit || 0, 0, q.night ? 'violet' : 'sun');
    q.altU = (q.alt || 0) / K;
    const rig = sentinelRig(q);
    ctx.save();
    if (q.crumble < 0 && !q.airborne) {
      // contact shadow (stretches as it lifts), drawn on the ground plane
      rBegin(ctx, x, gy, K, CAM0, P);
      const A = rGround(); R = null;
      ctx.save(); ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
      ctx.fillStyle = 'rgba(0,0,0,' + (0.32 * q.rise).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(q.altU * 0.3, 0, 20 + q.altU * 0.2, 14, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    if (q.hover) {
      rBegin(ctx, x, gy, K, CAM0, P);
      wardenGround(ctx, { legs: [], s3: 0.6 }, { altU: q.altU, hover: q.hover, t: q.t, mo: q.mo, phase: 1, blaze: 0 }, 0.6);
      R = null;
    }
    if (q.rise < 1) {                                     // emerging from the ground: clipped at the ground line
      ctx.beginPath(); ctx.rect(x - Hs * 2, gy - Hs * 3, Hs * 4, Hs * 3 + 0.5); ctx.clip();
      q.altU -= (1 - eo(q.rise)) * 104;
    }
    const rig2 = q.rise < 1 ? sentinelRig(q) : rig;
    const prevCur = CUR;
    try {
      rBegin(ctx, x, gy, K, CAM0, P);
      CUR = { q, P };
      addSentinel(rig2, q);
      rFlush();
    } finally { R = null; CUR = prevCur; K = prevK; ctx.restore(); }
    return rig2;
  }

  // =================================================================================
  // THE RELICS -- the Warden's own temple stonework, worn as the ECLIPSE TITAN's suit:
  // two great carved arms (sockets in its flanks), two relic pauldrons, a breastplate (the core
  // shows through), two sun chakrams for its lower hands, four arcs of the great eclipse ring,
  // and a pagoda crown with a war-mask visor. Basalt (B) and gold (G).
  // =================================================================================
  let RM = null;
  const RING_R0 = 42.5, RING_R1 = 52;
  function relicMeshes() {
    if (RM) return RM;
    const side = (pts, z0, z1, mats) => [prism(mirrorPts(pts), z0, z1, mats), prism(pts, z0, z1, mats)];
    // pauldron profiles about the shoulder pivot (+x side; [0] is the mirror for -x)
    const base = [-12.5, 4.6, 15.2, 4.6, 13.4, -7.6, -10.2, -10.8], trim = [-12.9, 4.4, 15.6, 4.4, 15.2, 6.6, -12.5, 6.6];
    const top = [-6.6, -9.6, 11, -6.8, 8.4, -13.2, -4.6, -15.2], blade = [-1.8, -14.4, 3.6, -13.4, 1.6, -27.5, 0.2, -27.5];
    const flank = (sg) => loft(-63.4, sg > 0 ? [12, 10, 31.6, 10, 31.6, 15.4, 12, 17.8] : [-31.6, 10, -12, 10, -12, 17.8, -31.6, 15.4], -50.8, sg > 0 ? [11.5, 7, 24.4, 7, 24.4, 12.8, 11.5, 14.4] : [-24.4, 7, -11.5, 7, -11.5, 14.4, -24.4, 12.8], sg > 0 ? ['B', 'R', 'F', 'L'] : ['B', 'R', 'F', 'L'], { '*': 'B' });
    const arc = [];
    for (let j = 0; j < 3; j++) { const a0 = (j / 3) * (Math.PI / 2 - 0.06) + 0.03, a1 = ((j + 1) / 3) * (Math.PI / 2 - 0.06) + 0.03; arc.push(arcSeg(RING_R0, RING_R1, a0, a1 + 0.004, -3.6, 3.6, { '*': 'B', E0: 'G', E2: 'G' })); }
    const blades = [];
    for (let k = -3; k <= 3; k++) {
      const an = -Math.PI / 2 + k * 0.3, L1 = 24 + (k % 2 ? 0 : 6) - Math.abs(k) * 1.6, c = Math.cos(an), s = Math.sin(an), nx = -s, ny = c;
      blades.push(prism([c * 7 + nx * 2.2, -106 + s * 7 + ny * 2.2, c * L1, -106 + s * L1, c * 7 - nx * 2.2, -106 + s * 7 - ny * 2.2], -3.2, -1.4, { '*': 'G' }));
    }
    RM = {
      shoulderBall: prism(ngonPts(6.4, 8, TAU / 16), -4.8, 4.8, { '*': 'G' }),
      pBase: side(base, -13.6, 13.6, { '*': 'B' }), pTrim: side(trim, -14, 14, { '*': 'G' }), pTop: side(top, -10, 10, { '*': 'B' }), pBlade: side(blade, -2.6, 2.6, { '*': 'G' }),
      pect: loft(-74.4, [-23.6, 8, 23.6, 8, 23.6, 12.6, 0, 15.2, -23.6, 12.6], -63.2, [-31.8, 11.6, 31.8, 11.6, 31.8, 16.6, 0, 20, -31.8, 16.6], NAMES5, { '*': 'B' }),
      pectTrim: loft(-64.4, [-31.6, 11.2, 31.6, 11.2, 31.6, 16.6, 0, 20, -31.6, 16.6], -62.6, [-32, 11.4, 32, 11.4, 32, 17.2, 0, 20.8, -32, 17.2], NAMES5, { '*': 'G' }),
      flank: [flank(-1), flank(1)],
      clamp: hexa(-3, 3, 2.4, 3.2, 2.4, 3.2, { '*': 'G' }),
      chakram: prism(ngonPts(7.6, 16), -1.3, 1.3, { '*': 'G' }),
      arc,
      arcClamp: hexa(-4.6, 4.6, 3, 4.6, 3, 4.6, { '*': 'G' }),
      cT1: hexa(-104.6, -98.8, 12.4, 10, 14.6, 11.2, { '*': 'B' }),
      cBand: hexa(-101.2, -98.6, 14.9, 11.5, 14.9, 11.5, { '*': 'G' }),
      cT2: hexa(-109.6, -104.6, 9.6, 8, 12.4, 10, { '*': 'G' }),
      cT3: hexa(-114.4, -109.6, 7, 6.2, 9.6, 8, { '*': 'B' }),
      cT4: hexa(-117.6, -114.4, 4.8, 4.4, 7, 6.2, { '*': 'G' }),
      blades,
      finial: prism(ngonPts(3.6, 16), -1.2, 1.2, { F: 'E', B: 'E', '*': 'G' }),
      visor: prism([-12.6, -91.2, 12.6, -91.2, 14.2, -84, 12.2, -75.4, 0, -73.2, -12.2, -75.4, -14.2, -84], 10.9, 12.8, { '*': 'G', F: 'B' }),
      tier: [hexa(-2.8, 2.8, 11, 9, 11.4, 9.4, { '*': 'B' }), hexa(-2.6, 2.6, 9.4, 8.4, 9.8, 8.8, { '*': 'B' }), hexa(-2.4, 2.4, 7.8, 7.6, 8.2, 8, { '*': 'B' })],
    };
    return RM;
  }
  const RDEC = {
    pBase(ctx, P) { inlay(ctx, P, [[-9, 0, -4.5, -2.4, 0, 0, 4.5, -2.4, 9, 0]], CUR.q.glyphK); },
    pect(ctx, P) {
      const q = CUR.q;
      inlay(ctx, P, [[-21, -70, -12, -66, 0, -64.6], [21, -70, 12, -66, 0, -64.6]], q.glyphK);
      glow(ctx, 0, -70.4, 6, '255,200,110', 0.4 * c01(q.glyphK));
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; fp(ctx, P.gold, [Math.cos(a - 0.22) * 2.6, -70.4 + Math.sin(a - 0.22) * 2.6, Math.cos(a) * 5, -70.4 + Math.sin(a) * 5, Math.cos(a + 0.22) * 2.6, -70.4 + Math.sin(a + 0.22) * 2.6]); }
      ngon(ctx, P.goldHi, 0, -70.4, 2.2, 10, 0);
    },
    flankR(ctx, P) { inlay(ctx, P, [[14, -60, 28, -60.5], [14, -55.5, 24, -55.5]], CUR.q.glyphK * 0.9); },
    flankL(ctx, P) { inlay(ctx, P, [[-14, -60, -28, -60.5], [-14, -55.5, -24, -55.5]], CUR.q.glyphK * 0.9); },
    chakram(ctx, P) {
      const t = CUR.q.t;
      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; fp(ctx, P.goldHi, [Math.cos(a - 0.2) * 7.4, Math.sin(a - 0.2) * 7.4, Math.cos(a + 0.08) * 12, Math.sin(a + 0.08) * 12, Math.cos(a + 0.22) * 7.4, Math.sin(a + 0.22) * 7.4]); }
      ring(ctx, P.goldDk, 0, 0, 4.4, 5.6, 16, 0);
      ngon(ctx, P.bDeep, 0, 0, 4.4, 16, 0);
      glow(ctx, 0, 0, 7, '255,200,110', 0.35);
      void t;
    },
    arc(ctx, P) {
      const a0 = 0.05, a1 = Math.PI / 2 - 0.05, r = (RING_R0 + RING_R1) / 2, pts = [];
      for (let k = 0; k <= 8; k++) { const a = lerp(a0, a1, k / 8); pts.push(Math.cos(a) * r, Math.sin(a) * r); }
      inlay(ctx, P, [pts], CUR.q.glyphK);
    },
    visor(ctx, P) {
      // the war-mask: the Warden's own face, recast in relic basalt and gold (brow, slit eyes, nose
      // ridge, cheek glyphs), so the Titan still wears its face
      const q = CUR.q;
      ctx.save(); ctx.lineJoin = 'round';
      ctx.strokeStyle = P.gold; ctx.lineWidth = lw(1.4);
      path(ctx, [-12.6, -91.2, 12.6, -91.2, 14.2, -84, 12.2, -75.4, 0, -73.2, -12.2, -75.4, -14.2, -84]); ctx.stroke();
      fp(ctx, P.gold, [-13.4, -87.2, 13.4, -87.2, 13.2, -85.6, -13.2, -85.6]);
      fp(ctx, P.bSh, [-10.8, -84.4, -2.3, -83.1, -2.3, -80.3, -9.8, -81.1]);
      fp(ctx, P.bSh, [2.3, -83.1, 10.8, -84.4, 9.8, -81.1, 2.3, -80.3]);
      ctx.globalAlpha = c01(0.45 + 0.55 * q.eyeK);
      fp(ctx, '#e4d2ff', [-9.8, -83.8, -3, -82.7, -3, -81.2, -9.0, -81.8]); fp(ctx, '#e4d2ff', [3, -82.7, 9.8, -83.8, 9.0, -81.8, 3, -81.2]);
      ctx.globalAlpha = 1;
      glow(ctx, -6.2, -82.4, 7, '206,170,255', 0.5 * c01(q.eyeK)); glow(ctx, 6.2, -82.4, 7, '206,170,255', 0.5 * c01(q.eyeK));
      fp(ctx, P.gold, [-1.1, -85.6, 1.1, -85.6, 1.9, -79.6, -1.9, -79.6]);
      ctx.fillStyle = P.goldDk; for (let k = -2; k <= 2; k++) ctx.fillRect(k * 2.2 - 0.5, -78.2, 1, 3);
      inlay(ctx, P, [[-11.4, -80, -9.6, -76.8, -6.6, -75.6], [11.4, -80, 9.6, -76.8, 6.6, -75.6]], q.glyphK, '190,150,255');
      glow(ctx, 0, -89.3, 5, '255,200,110', 0.6);
      fp(ctx, P.goldHi, [0, -90.8, 1.3, -89.3, 0, -87.8, -1.3, -89.3]);
      ctx.restore();
    },
    cT1(ctx, P) { inlay(ctx, P, [[-11, -101.8, 11, -101.8]], CUR.q.glyphK * 0.8); },
    finial(ctx, P) { ngon(ctx, P.moon, 0, 0, 3, 16, 0); ring(ctx, 'rgba(255,230,190,0.95)', 0, 0, 2.6, 3.4, 16, 0); },
    tier(ctx, P) { inlay(ctx, P, [[-7, 0, 7, 0]], CUR.q.glyphK * 0.7); },
  };
  // where each relic sits on the rig ('socket' transforms, in the figure frame)
  function relicSockets(rig, q) {
    const chestT = tMov(rig.torso, 0, q.breathe * 0.6, 0);
    return {
      armL: tMov(rig.torso, ...SHOULDER3.ML), armR: tMov(rig.torso, ...SHOULDER3.MR),
      pauldL: tPiv(chestT, -30, -66, 0, mZ(-0.06)), pauldR: tPiv(chestT, 30, -66, 0, mZ(0.06)),
      chest: chestT,
      chakL: rig.arms.LL ? handT(rig.arms.LL, rig.fwdT) : null, chakR: rig.arms.LR ? handT(rig.arms.LR, rig.fwdT) : null,
      ring: tRot(rig.halo, mZ(q.ringSpin || 0)),
      crown: rig.head,
    };
  }
  function handT(arm, hint) { const d = [arm.h[0] - arm.e[0], arm.h[1] - arm.e[1], arm.h[2] - arm.e[2]]; return tM(tf(arm.h[0], arm.h[1], arm.h[2], mAlign(d, hint)), tf(0, 11, 0)); }
  // local pivots of each relic relative to its socket (pauldrons pivot at the shoulder point)
  const PAUL_PIV = (sd) => [sd * 30, -66, 0];
  // draw one relic at transform T (its socket frame, or a flight frame)
  function addRelic(id, T, q, o) {
    const M = relicMeshes(), op = (x) => Object.assign({ alpha: o && o.alpha != null ? o.alpha : 1, clipY: o && o.clipY }, x || {});
    const bias = (o && o.bias) || 0;
    if (id === 'armL' || id === 'armR') {
      const sd = id === 'armL' ? -1 : 1, key = sd < 0 ? 'ML' : 'MR', sh = SHOULDER3[key];
      // the arm: its pose comes from the rig when worn (o.arm), else the pose it flies in with
      const arm = o && o.arm ? o.arm : (() => {
        const K0 = KF3.tidle[key];
        return { s: tP(T, 0, 0, 0), e: tP(T, K0[0][0] - sh[0], K0[0][1] - sh[1], K0[0][2] - sh[2]), h: tP(T, K0[1][0] - sh[0], K0[1][1] - sh[1], K0[1][2] - sh[2]) };
      })();
      qaTag('body_torso');
      rMesh(M.shoulderBall, tM(tf(...arm.s, T.m), { m: mY(Math.PI / 2), p: [0, 0, 0] }), op({ bias: bias + 0.5 }));
      addArm(arm, 11.4, 9.6, mv(T.m, 0, 0, 1), 1, CUR.P, { mat: 'B', jointMat: 'G', bias, alpha: o && o.alpha, sc: (o && o.sc) || 1, qa: 'body_' + key });
      return;
    }
    if (id === 'pauldL' || id === 'pauldR') {
      const s = id === 'pauldL' ? 0 : 1, sd = s ? 1 : -1, PT = tMov(T, ...PAUL_PIV(sd));
      qaTag('body_' + id);
      rMesh(M.pBase[s], PT, op({ bias: bias + 3, dec: { F: RDEC.pBase } })); rMesh(M.pTrim[s], PT, op({ bias: bias + 3.1 }));
      rMesh(M.pTop[s], PT, op({ bias: bias + 3.3 })); rMesh(M.pBlade[s], PT, op({ bias: bias + 3.5 }));
      return;
    }
    if (id === 'chest') {
      qaTag('body_chest');
      rMesh(M.pect, T, op({ bias: bias + 2.2, dec: { FL: RDEC.pect, FR: RDEC.pect } }));
      rMesh(M.pectTrim, T, op({ bias: bias + 2.3 }));
      rMesh(M.flank[0], T, op({ bias: bias + 2.2, dec: { F: RDEC.flankL } })); rMesh(M.flank[1], T, op({ bias: bias + 2.2, dec: { F: RDEC.flankR } }));
      for (const sd of [-1, 1]) for (const y of [-60, -54]) rMesh(M.clamp, tMov(T, sd * 31.6, y, 12.4), op({ bias: bias + 2.4 }));
      return;
    }
    if (id === 'chakL' || id === 'chakR') {
      const spin = (o && o.spin) || 0;
      qaTag(id === 'chakL' ? 'arm3_chakram' : 'arm4_chakram');
      const it = rMesh(M.chakram, tRot(T, mZ(spin)), op({ bias: bias + 1, dec: { F: RDEC.chakram, B: RDEC.chakram }, clipDec: false }));
      if (QB && it) it.chak = true;                                   // (C10, edit e) its blades are painted too
      return;
    }
    if (id.slice(0, 3) === 'arc') {
      const i = +id[3];
      const AT = tRot(T, mZ(i * Math.PI / 2));
      qaTag('body_ring');
      for (let j = 0; j < 3; j++) rMesh(M.arc[j], AT, op({ bias: bias - 2.5, dec: j === 1 ? { F: RDEC.arc } : null }));
      for (const a of [0.03, Math.PI / 2 - 0.03]) rMesh(M.arcClamp, tRot(tMov(tRot(AT, mZ(a)), (RING_R0 + RING_R1) / 2, 0, 0), mI()), op({ bias: bias - 2.3 }));
      return;
    }
    if (id === 'crown') {
      const vis = (o && o.visor != null) ? o.visor : 1;
      qaTag('body_head');
      rMesh(M.cT1, T, op({ bias: bias + 0.6, dec: { F: RDEC.cT1 } })); rMesh(M.cBand, T, op({ bias: bias + 0.7 }));
      rMesh(M.cT2, T, op({ bias: bias + 0.6 })); rMesh(M.cT3, T, op({ bias: bias + 0.6 })); rMesh(M.cT4, T, op({ bias: bias + 0.6 }));
      for (const b of M.blades) rMesh(b, T, op({ bias: bias - 0.5 }));
      rMesh(M.finial, tMov(T, 0, -127.5, -2.3), op({ bias: bias - 0.4, emit: '#140e20', dec: { F: RDEC.finial } }));
      // the war-mask visor: hinged at the brow, it swings down over the face
      const VT = tPiv(T, 0, -91.2, 11.8, mX((1 - vis) * 1.45));
      rMesh(M.visor, VT, op({ bias: bias + 1.4, dec: { F: RDEC.visor } }));
      return;
    }
  }
  const RELIC_IDS = ['armL', 'armR', 'pauldL', 'pauldR', 'chest', 'chakL', 'chakR', 'arc0', 'arc1', 'arc2', 'arc3', 'crown'];
  // the worn suit: every relic on its socket (s = { id: 1 } map of what is worn)
  function addSuit(rig, q, P, worn, extra) {
    const S = relicSockets(rig, q);
    for (const id of RELIC_IDS) {
      if (!worn[id]) continue;
      if (id === 'armL' || id === 'armR') { addRelic(id, S[id], q, { arm: rig.arms[id === 'armL' ? 'ML' : 'MR'], sc: rig.s3 }); continue; }
      if (id === 'chakL' || id === 'chakR') { const T = S[id]; if (T) addRelic(id, T, q, { spin: q.t * 5.5 * q.mo }); continue; }
      if (id.slice(0, 3) === 'arc') { addRelic(id, S.ring, q, {}); continue; }
      if (id === 'crown') { addRelic(id, S.crown, q, { visor: worn.visor != null ? worn.visor : 1 }); continue; }
      addRelic(id, S[id], q, {});
    }
    if (extra) extra(S);
    return S;
  }
  // the great ring's fire: tongues licking outward, painted in the ring's own plane
  function ringFire(rig, q, k) {
    if (k <= 0.01) return;
    const T = tRot(rig.halo, mZ(q.ringSpin || 0)), c = camOf(tP(T, 0, 0, 0)), A = rPlane(T), t = q.t;
    rItem(c[2] - 9, (ctx) => {
      ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
      glow(ctx, 0, 0, 84, '160,110,255', (0.22 + 0.1 * q.blaze) * k);
      glow(ctx, 0, 0, 70, '255,190,100', (0.2 + 0.12 * q.blaze) * k);
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 34; i++) {
        const a = (i / 34) * TAU + t * 0.08 * q.mo, fl = 0.5 + 0.5 * Math.sin(t * (2 + hash(i) * 2.2) * q.mo + i * 1.9);
        const len = (8 + hash(i + 5) * 14) * (0.6 + 0.6 * fl) * (1 + 0.4 * q.blaze) * k, r0 = RING_R1 - 1, wd = 0.075;
        const ta = a + Math.sin(t * 1.3 * q.mo + i) * 0.06;
        fp(ctx, 'rgba(255,128,36,0.5)', [Math.cos(a - wd) * r0, Math.sin(a - wd) * r0, Math.cos(ta) * (r0 + len), Math.sin(ta) * (r0 + len), Math.cos(a + wd) * r0, Math.sin(a + wd) * r0]);
        fp(ctx, i % 3 === 0 ? 'rgba(190,140,255,0.45)' : 'rgba(255,206,110,0.55)', [Math.cos(a - wd * 0.5) * r0, Math.sin(a - wd * 0.5) * r0, Math.cos(ta) * (r0 + len * 0.6), Math.sin(ta) * (r0 + len * 0.6), Math.cos(a + wd * 0.5) * r0, Math.sin(a + wd * 0.5) * r0]);
      }
    });
  }
  // floating temple tiers under the Titan: basalt slabs that bob, each its own 3D block
  function addTiers(rig, q, k, clipY) {
    if (k <= 0.01) return;
    const rows = [[-25, 0, 25], [-13, 13], [0]], t = q.t, s3 = rig.s3 || 1, alt = q.altU || 0;
    for (let j = 0; j < 3; j++) for (let c = 0; c < rows[j].length; c++) {
      const x = rows[j][c] * s3, rise = c01(k * 1.6 - j * 0.25 - c * 0.1), y = lerp(10, -alt + 6 + j * 7 * s3 * 0.9, eo(rise)) + Math.sin(t * 1.3 * q.mo + j * 1.7 + c) * 1.2;
      const T = tf(x, y, (c - (rows[j].length - 1) / 2) * 3 - j * 2, mM(mY(0.12 * Math.sin(j + c)), mSc(s3, s3, s3)));
      qaTag('body_tier' + ([0, 3, 5][j] + c));
      rMesh(relicMeshes().tier[j], T, { bias: -0.5, clipY, dec: { F: RDEC.tier } });
      const gc = camOf([x, y + 3.2, 0]);
      rItem(gc[2] - 1, (ctx) => { const p = scr(gc); glow(ctx, p[0], p[1], 12 * K * s3, '255,196,96', 0.22 * rise); });
    }
  }
  // =================================================================================
  // ORDNANCE + EFFECTS (local frame: +x = direction of travel; R = half-length px)
  // =================================================================================
  function lance(ctx, x0, len, h, stops) {
    ctx.beginPath(); ctx.moveTo(x0, 0);
    ctx.quadraticCurveTo(x0 + len * 0.35, -h, x0 + len, 0);
    ctx.quadraticCurveTo(x0 + len * 0.35, h, x0, 0);
    ctx.closePath();
    const g = ctx.createLinearGradient(x0, 0, x0 + len, 0);
    for (const [s, c] of stops) g.addColorStop(s, c);
    ctx.fillStyle = g; ctx.fill();
  }
  // Sunfire Orb: a faceted sun-stone in a crown of rotating flame petals.
  function sunOrbArt(ctx, rr, ph, mo, gem3) {
    mo = mo == null ? 1 : mo;
    glow(ctx, 0, 0, rr * 3.2, '255,160,50', 0.5);
    ctx.save(); ctx.rotate(ph * 0.9 * mo);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, L = rr * (1.55 + 0.25 * Math.sin(ph * 6 * mo + i * 1.7));
      fp(ctx, i % 2 ? 'rgba(255,128,40,0.85)' : 'rgba(255,190,70,0.9)', [Math.cos(a - 0.3) * rr * 0.8, Math.sin(a - 0.3) * rr * 0.8, Math.cos(a) * L, Math.sin(a) * L, Math.cos(a + 0.3) * rr * 0.8, Math.sin(a + 0.3) * rr * 0.8]);
    }
    ctx.restore();
    if (gem3 && !R) {
      // the sun-stone: an octahedral gem tumbling in 3D, lit facet by facet
      try {
        rBegin(ctx, 0, 0, rr * 0.95, CAM0, palette(0, 0, 0, 'sun'));
        rMesh(gemMesh(), tf(0, 0, 0, mM(mY(ph * 1.6 * mo), mX(0.5 + ph * 0.7 * mo))), { edge: false, glint: false });
        rFlush();
      } finally { R = null; }
      glow(ctx, 0, 0, rr * 1.2, '255,236,170', 0.35);
      return;
    }
    ngon(ctx, '#ff9a2e', 0, 0, rr, 8, ph * 0.3);
    ngon(ctx, '#ffc94a', 0, 0, rr * 0.78, 8, ph * 0.3 + 0.2);
    ngon(ctx, '#fff0bf', 0, 0, rr * 0.45, 8, ph * 0.3 + 0.4);
  }
  function sunOrbFlight(ctx, R, ph, mo, ang) {
    ctx.save(); ctx.rotate(ang || 0);
    lance(ctx, -R * 0.4, -R * 4.2, R * 0.95, [[0, 'rgba(255,214,120,0.9)'], [0.4, 'rgba(255,140,40,0.5)'], [1, 'rgba(200,60,10,0)']]);
    ctx.restore();
    sunOrbArt(ctx, R, ph, mo, true);
  }
  let GEM = null;
  function gemMesh() {
    if (GEM) return GEM;
    const v = [0, -1.25, 0, 1, 0, 0, 0, 0, 1, -1, 0, 0, 0, 0, -1, 0, 1.25, 0];
    const f = [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]].map((i) => ({ i, nm: 'S', mat: 'G' }));
    GEM = mesh(v, f);
    return GEM;
  }
  function flareArt(ctx, R) {
    lance(ctx, -R * 0.3, -R * 4.6, R * 0.5, [[0, 'rgba(255,226,150,0.95)'], [0.45, 'rgba(255,160,60,0.5)'], [1, 'rgba(255,90,40,0)']]);
    fp(ctx, '#ffb43a', [-R * 0.9, 0, 0, -R * 0.42, R * 1.3, 0, 0, R * 0.42]);
    fp(ctx, '#fff0c4', [-R * 0.4, 0, 0, -R * 0.2, R * 0.95, 0, 0, R * 0.2]);
  }
  function sunDartArt(ctx, R) {
    lance(ctx, -R * 0.2, -R * 3.2, R * 0.45, [[0, 'rgba(255,226,150,0.9)'], [1, 'rgba(255,120,40,0)']]);
    fp(ctx, '#efb63c', [-R * 0.8, 0, R * 0.1, -R * 0.5, R * 1.2, 0, R * 0.1, R * 0.5]);
    fp(ctx, '#ffe9b0', [-R * 0.2, 0, R * 0.2, -R * 0.2, R * 0.9, 0, R * 0.2, R * 0.2]);
  }
  // Shadow Meteor: an obsidian rock tumbling in 3D (its facets catch the light as it turns) with
  // violet fire streaming behind it. ang = direction of travel (the trail lies along it).
  function meteorArt(ctx, R, ph, mo, ang) {
    glow(ctx, 0, 0, R * 3.4, '150,90,255', 0.42);
    ctx.save(); ctx.rotate(ang || 0);
    lance(ctx, -R * 0.6, -R * 6.5, R * 1.3, [[0, 'rgba(220,180,255,0.9)'], [0.3, 'rgba(150,90,255,0.55)'], [1, 'rgba(60,20,120,0)']]);
    lance(ctx, -R * 0.4, -R * 3.6, R * 0.6, [[0, 'rgba(255,230,255,0.8)'], [1, 'rgba(170,110,255,0)']]);
    ctx.restore();
    rock3D(ctx, R / 2.2, ph * 2.2 * mo, 'O', METEOR_DEC);
  }
  const METEOR_DEC = (ctx) => { ctx.strokeStyle = '#c48cff'; ctx.lineWidth = 0.7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-1.2, -0.2); ctx.lineTo(0.1, 0.3); ctx.lineTo(1.2, -0.7); ctx.moveTo(0.1, 0.3); ctx.lineTo(-0.2, 1.4); ctx.stroke(); };
  // a small rock (a chunk mesh) tumbling in 3D about two axes, drawn at the current origin
  function rock3D(ctx, k, ph, mat, dec) {
    if (R) { ngon(ctx, '#2a1f42', 0, 0, k * 2.2, 7, ph); return; }       // never nest inside a figure's draw list
    wardenMeshes();
    try {
      rBegin(ctx, 0, 0, k, CAM0, palette(0, 0, 0, 'violet'));
      rMesh(WM.chunk[0], tf(0, 0, 0, mM(mX(ph * 1.3), mY(ph))), { mat, dec: dec ? { F: dec, B: dec } : null, edge: false });
      rFlush();
    } finally { R = null; }
  }
  // Black Sun: a lightless orb, a violet lens, gold streams spiralling in.
  function blackSunArt(ctx, R, t, mo, k) {
    k = k == null ? 1 : k;
    glow(ctx, 0, 0, R * 4.4, '140,90,255', 0.5 * k);
    glow(ctx, 0, 0, R * 2.0, '220,190,255', 0.35 * k);
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 6; i++) {
      const a0 = (i / 6) * TAU - t * 1.6 * mo;
      ctx.strokeStyle = i % 2 ? 'rgba(255,200,120,' + (0.6 * k).toFixed(3) + ')' : 'rgba(190,140,255,' + (0.6 * k).toFixed(3) + ')';
      ctx.lineWidth = Math.max(1, R * 0.12); ctx.lineCap = 'round';
      ctx.beginPath();
      for (let j = 0; j <= 10; j++) { const f = j / 10, rr = R * (2.6 - 1.45 * f), a = a0 + f * 2.2, x = Math.cos(a) * rr, y = Math.sin(a) * rr; j ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
    ctx.restore();
    ring(ctx, 'rgba(206,170,255,0.9)', 0, 0, R * 1.0, R * 1.16, 32, 0);
    ngon(ctx, '#07040d', 0, 0, R, 32, 0);
    ring(ctx, 'rgba(255,226,180,0.8)', 0, 0, R * 0.92, R * 1.0, 32, 0);
  }
  // The player's cannon shell: app.js ORD.cannon, same polygons.
  function shellArt(ctx, R) {
    const ogive = (x0, x1, x2, h, f) => { ctx.beginPath(); ctx.moveTo(x0, -h); ctx.lineTo(x1, -h); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, -h * 0.66, x2, 0); ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, h * 0.66, x1, h); ctx.lineTo(x0, h); ctx.closePath(); ctx.fillStyle = f; ctx.fill(); };
    const oRect = (xa, xb, h, f) => { ctx.fillStyle = f; ctx.fillRect(xa, -h, xb - xa, h * 2); };
    ogive(-1.05 * R, 0.25 * R, 1.25 * R, 0.40 * R, '#aab4c4');
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.40 * R, 1.30 * R, 0.20 * R);
    oRect(-0.88 * R, -0.60 * R, 0.44 * R, '#c98a4b');
    oRect(-1.18 * R, -1.05 * R, 0.34 * R, '#7c8698');
    fp(ctx, '#ff5a52', [0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R]);
  }
  // Supply crate (app.js drawCrates, the 'ammo' kind), standing on (sx, sy).
  function crateArt(ctx, sx, sy, r, chute, a, sc) {
    const u = r * (261 / 276);
    ctx.save(); ctx.globalAlpha = c01(a);
    if (sc != null && sc !== 1) { ctx.translate(sx, sy); ctx.scale(sc, sc); ctx.translate(-sx, -sy); }
    if (chute > 0.01) {
      const cw = u * 3.1 * (0.4 + 0.6 * chute), ch = u * 2.0 * chute, cy2 = sy - u * 2.1 - ch;
      ctx.fillStyle = '#e8e2d2';
      ctx.beginPath(); ctx.moveTo(sx - cw, cy2 + ch); ctx.quadraticCurveTo(sx, cy2 - ch * 0.55, sx + cw, cy2 + ch);
      ctx.lineTo(sx + cw * 0.62, cy2 + ch * 0.72); ctx.quadraticCurveTo(sx, cy2 + ch * 0.1, sx - cw * 0.62, cy2 + ch * 0.72); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(230,225,210,0.9)'; ctx.lineWidth = Math.max(1, u * 0.1);
      ctx.beginPath(); ctx.moveTo(sx - cw, cy2 + ch); ctx.lineTo(sx - u * 0.8, sy - u); ctx.moveTo(sx + cw, cy2 + ch); ctx.lineTo(sx + u * 0.8, sy - u); ctx.moveTo(sx, cy2 + ch * 0.8); ctx.lineTo(sx, sy - u); ctx.stroke();
    }
    const bw = u * 2.3, bh = u * 2.1, bx0 = sx - bw / 2, by0 = sy - bh;
    ctx.fillStyle = '#c9a468'; ctx.fillRect(bx0, by0, bw, bh);
    ctx.fillStyle = '#b28c50'; ctx.fillRect(bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e'; for (let k = 1; k <= 2; k++) ctx.fillRect(bx0, by0 + (bh / 3) * k, bw, Math.max(1, u * 0.07));
    ctx.fillStyle = '#4c3b22'; ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, u * 0.2), bh); ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, u * 0.2), bh);
    ctx.fillStyle = '#7a828c';
    for (const [cxk, cyk] of [[0, 0], [1, 0], [0, 1], [1, 1]]) ctx.fillRect(bx0 + cxk * (bw - u * 0.34), by0 + cyk * (bh - u * 0.34), u * 0.34, u * 0.34);
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    const gx = sx - bw * 0.06, gy2 = by0 + bh * 0.44, gr = u * 0.5;
    for (let k = -1; k <= 1; k++) {
      const cx2 = gx + k * gr * 0.6;
      ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr * 1.0);
      ctx.beginPath(); ctx.moveTo(cx2 - gr * 0.15, gy2 - gr * 0.25); ctx.lineTo(cx2, gy2 - gr * 0.72); ctx.lineTo(cx2 + gr * 0.15, gy2 - gr * 0.25); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = '#ffd23f'; ctx.fillRect(bx0, by0 + bh - Math.max(2, u * 0.34), bw, Math.max(2, u * 0.34));
    ctx.restore();
  }

  // Red warning markers. k = 0 (appears) .. 1 (impact now).
  function pulseOf(S) { return S.reduced ? 0.55 : 0.5 + 0.5 * Math.sin(S.tl * TAU * 2.2); }
  function markerCircle(ctx, S, x, gy, R, k, drop) {
    const ap = sm(k / 0.1), p = pulseOf(S), u = S.L.u;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(x - R, gy); ctx.arc(x, gy, R, Math.PI, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(255,40,40,' + ((0.10 + 0.08 * p) * ap).toFixed(3) + ')'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(x - R * k, gy); ctx.arc(x, gy, Math.max(0.5, R * k), Math.PI, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(255,60,50,' + (0.2 * ap).toFixed(3) + ')'; ctx.fill();
    ctx.setLineDash([Math.max(3, R * 0.16), Math.max(2, R * 0.09)]); ctx.lineDashOffset = -S.tl * R * 0.5;
    ctx.strokeStyle = 'rgba(255,72,64,' + (0.95 * ap).toFixed(3) + ')'; ctx.lineWidth = Math.max(1.6, u * 0.07);
    ctx.beginPath(); ctx.arc(x, gy, R, Math.PI, 0); ctx.stroke(); ctx.setLineDash([]);
    // ground bar + centre tick
    ctx.fillStyle = 'rgba(255,60,50,' + (0.9 * ap).toFixed(3) + ')';
    const th = Math.max(2.5, u * 0.11);
    ctx.fillRect(x - R, gy - th * 0.5, R * 2, th);
    fp(ctx, 'rgba(255,90,80,' + (0.95 * ap).toFixed(3) + ')', [x, gy - th * 0.4, x - u * 0.24, gy - u * 0.62, x + u * 0.24, gy - u * 0.62]);
    if (!drop) { ctx.restore(); return; }
    // sky drop line (only for attacks that fall from above)
    ctx.globalAlpha = 0.55 * ap;
    ctx.setLineDash([Math.max(2, u * 0.16), Math.max(3, u * 0.22)]);
    ctx.strokeStyle = '#ff4a40'; ctx.lineWidth = Math.max(1, u * 0.045);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, gy - R); ctx.stroke(); ctx.setLineDash([]);
    ctx.restore();
  }
  function markerStrip(ctx, S, x0, x1, k, dir) {
    const G = S.L.G, u = S.L.u, ap = sm(k / 0.1), p = pulseOf(S);
    const a = Math.min(x0, x1), b = Math.max(x0, x1), step = Math.max(3, u * 0.12);
    const top = [], bot = [];
    for (let x = a; x <= b + 0.01; x += step) { const xx = Math.min(x, b), gy = G(xx); top.push(xx, gy - u * 0.12); bot.push(xx, gy + u * 0.08); }
    ctx.save();
    // danger glow above the strip
    const gH = u * 0.6;
    ctx.beginPath(); ctx.moveTo(a, G(a)); for (let i = 0; i < top.length; i += 2) ctx.lineTo(top[i], top[i + 1] - gH); ctx.lineTo(b, G(b)); ctx.closePath();
    const gy0 = G((a + b) / 2), g = ctx.createLinearGradient(0, gy0 - gH, 0, gy0);
    g.addColorStop(0, 'rgba(255,40,40,0)'); g.addColorStop(1, 'rgba(255,40,40,' + ((0.12 + 0.08 * p) * ap).toFixed(3) + ')');
    ctx.fillStyle = g; ctx.fill();
    // the strip
    const body = top.slice();
    for (let i = bot.length - 2; i >= 0; i -= 2) body.push(bot[i], bot[i + 1]);
    path(ctx, body); ctx.fillStyle = 'rgba(255,50,46,' + (0.55 * ap).toFixed(3) + ')'; ctx.fill();
    // countdown fill, from the source side outward
    const fx = dir > 0 ? lerp(a, b, k) : lerp(b, a, k);
    ctx.save(); path(ctx, body); ctx.clip();
    ctx.fillStyle = 'rgba(255,110,90,' + (0.75 * ap).toFixed(3) + ')';
    if (dir > 0) ctx.fillRect(a, 0, fx - a, S.L.h); else ctx.fillRect(fx, 0, b - fx, S.L.h);
    // hazard chevrons scrolling outward
    ctx.strokeStyle = 'rgba(40,0,0,' + (0.45 * ap).toFixed(3) + ')'; ctx.lineWidth = Math.max(1.5, u * 0.08);
    const sp = u * 0.5, off = wrapT(S.tl * u * 1.4 * (S.reduced ? 0 : 1), sp) * (dir || 1);
    ctx.beginPath();
    for (let x = a - sp * 2 + off; x < b + sp * 2; x += sp) { const gy = G(clamp(x, a, b)); ctx.moveTo(x, gy + u * 0.12); ctx.lineTo(x + (dir || 1) * u * 0.22, gy - u * 0.16); }
    ctx.stroke(); ctx.restore();
    ctx.restore();
  }

  // (Plan C task C10, ruling C10-N11) an attack's burst of n particles at the detail level S.atkQ (2 | 1 | 0, the
  // attacks' P.quality; the approved scene's draws pass no atkQ: n) is floor(n x 1 | 0.6 | 0.35 + 1e-9), the finale's
  // rule (spec 6.10; nq). QA tally, inert unless a QA page sets globalThis.WB_ATK_TALLY to an array: each burst's
  // count is pushed. Changes no pixel.
  const QMUL = [0.35, 0.6, 1];
  const nq = (n, q) => Math.floor(n * QMUL[q] + 1e-9);
  const aq = (S, n) => { const r = S && (S.atkQ === 0 || S.atkQ === 1) ? nq(n, S.atkQ) : n; const T = globalThis.WB_ATK_TALLY; if (Array.isArray(T)) T.push(r); return r; };
  // Game-style blast for a player shell: two rings, sparks, a little smoke.
  function shellBlast(ctx, S, x, y, age, seed, big) {
    const u = S.L.u, R = u * (big ? 0.9 : 0.62), red = S.reduced;
    const rings = [[0.3, 2.2, 0.5, '255,170,80'], [0.15, 1.4, 0.32, '255,242,192']];
    ctx.save();
    for (const [r0, r1, life, col] of rings) {
      if (age > life) continue;
      const k = age / life;
      ctx.globalAlpha = (1 - k) * 0.7; ctx.strokeStyle = 'rgb(' + col + ')'; ctx.lineWidth = Math.max(1.5, u * 0.08);
      ctx.beginPath(); ctx.arc(x, y, R * lerp(r0, r1, k), 0, TAU); ctx.stroke();
    }
    ctx.globalAlpha = 1; ctx.restore();
    if (age < 0.35) glow(ctx, x, y, R * 2.2, '255,170,70', (red ? 0.2 : 0.45) * (1 - age / 0.35));
    ctx.save();
    for (let i = 0, n = aq(S, 10); i < n; i++) {
      const life = 0.35 + hash(seed + i) * 0.35; if (age > life) continue;
      const a = hash(seed + i * 7) * TAU, sp = u * (3 + hash(seed + i * 3) * 5);
      const px = x + Math.cos(a) * sp * age, py = Math.min(S.L.G(px) - 1, y + Math.sin(a) * sp * age + 0.5 * u * 14 * age * age);
      ctx.globalAlpha = 1 - age / life; ctx.fillStyle = i % 2 ? '#ffd9a0' : '#ff9a3d';
      ctx.fillRect(px, py, Math.max(1.2, u * 0.06), Math.max(1.2, u * 0.06) + Math.min(6, sp * 0.03));
    }
    ctx.restore();
    for (let i = 0, n = aq(S, 3); i < n; i++) {
      const life = 1.0; if (age > life) continue; const k = age / life;
      puff(ctx, x + (hash(seed + i) - 0.5) * u * 0.6, y - k * u * 0.9 - i * u * 0.12, u * (0.22 + k * 0.4), seed + i, '70,70,80', (1 - k) * 0.7);
    }
  }
  function goldBurst(ctx, S, x, y, age, R) {
    if (age > 0.5) return;
    const k = age / 0.5, rad = R * (0.4 + k * 1.8);
    ctx.save(); ctx.globalAlpha = (1 - k) * 0.85;
    ctx.strokeStyle = '#ffd66b'; ctx.lineWidth = Math.max(1.5, R * 0.16 * (1 - k));
    ctx.beginPath(); ctx.moveTo(x, y - rad * 1.2); ctx.lineTo(x + rad, y); ctx.lineTo(x, y + rad * 1.2); ctx.lineTo(x - rad, y); ctx.closePath(); ctx.stroke();
    ctx.restore();
    glow(ctx, x, y, R * 2.6, '255,214,120', (S.reduced ? 0.2 : 0.5) * (1 - k));
  }
  function groundBurst(ctx, S, x, gy, age, R, rgb) {
    if (age > 0.55) return;
    const k = age / 0.55;
    glow(ctx, x, gy - R * 0.25, R * 1.9, rgb, (S.reduced ? 0.18 : 0.36) * (1 - k));
    ctx.save(); ctx.globalAlpha = 1 - k; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgb(' + rgb + ')'; ctx.lineWidth = Math.max(1.5, R * 0.14 * (1 - k));
    ctx.beginPath(); ctx.arc(x, gy, R * (0.3 + 1.5 * eo(k)), Math.PI * 1.04, Math.PI * 1.96); ctx.stroke();
    ctx.lineWidth = Math.max(1.2, R * 0.08);
    ctx.beginPath();
    for (let i = 0, n = aq(S, 7); i < n; i++) { const an = -Math.PI * (0.12 + (i / 6) * 0.76), r1 = R * (0.5 + 1.3 * eo(k)), r2 = r1 + R * 0.55 * (1 - k); ctx.moveTo(x + Math.cos(an) * r1, gy + Math.sin(an) * r1); ctx.lineTo(x + Math.cos(an) * r2, gy + Math.sin(an) * r2); }
    ctx.stroke(); ctx.restore();
  }
  // Fire left by a Sunfire Orb: flame tongues + embers, then it dies down.
  function flamePatch(ctx, S, x, age, life, seed) {
    const G = S.L.G, u = S.L.u, wdt = u * 1.9;
    const env = sm(age / 0.15) * (1 - sm((age - (life - 0.6)) / 0.6));
    if (env <= 0.01) return;
    const gy = G(x);
    glow(ctx, x, gy - u * 0.15, u * 1.8, '255,140,50', 0.5 * env, 0.45);
    ctx.save();
    for (let i = 0; i < 7; i++) {                      // flat flame tongues in three bands (painted, never added)
      const fx = x + (i / 6 - 0.5) * wdt, fl = 0.7 + 0.3 * Math.sin(S.tl * (11 + hash(seed + i) * 6) * (S.reduced ? 0.4 : 1) + i * 2.1);
      const hh = u * (0.45 + 0.5 * hash(seed + i * 5)) * fl * env * (1 - Math.abs(i / 6 - 0.5) * 0.9), bw = wdt * 0.11, by = G(fx) + 1;
      fp(ctx, 'rgba(240,92,34,0.85)', [fx - bw, by, fx + bw * 0.2, by - hh * 1.05, fx + bw, by]);
      fp(ctx, 'rgba(255,164,58,0.92)', [fx - bw * 0.68, by, fx + bw * 0.15, by - hh * 0.78, fx + bw * 0.68, by]);
      fp(ctx, '#ffd98a', [fx - bw * 0.36, by, fx + bw * 0.08, by - hh * 0.45, fx + bw * 0.36, by]);
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(255,200,100,0.9)';
    for (let i = 0, n = aq(S, 6); i < n; i++) {
      const k = wrapT(age * 0.8 + hash(seed + i * 2), 1);
      ctx.globalAlpha = env * (1 - k);
      ctx.fillRect(x + (hash(seed + i * 9) - 0.5) * wdt + Math.sin(k * 6 + i) * u * 0.1, gy - k * u * 1.6, Math.max(1, u * 0.05), Math.max(1.5, u * 0.08));
    }
    ctx.globalAlpha = 1;
    // scorched ground
    ctx.fillStyle = 'rgba(20,12,10,' + (0.45 * env).toFixed(3) + ')';
    ctx.beginPath(); ctx.ellipse(x, gy + 1, wdt * 0.6, u * 0.1, 0, 0, TAU); ctx.fill();
  }
  function meteorBlast(ctx, S, x, gy, age, R, seed) {
    const u = S.L.u, red = S.reduced, G = S.L.G;
    if (age < 0.6) {
      const k = age / 0.6;
      glow(ctx, x, gy - R * 0.3, R * 2.4, '150,90,255', (red ? 0.22 : 0.42) * (1 - k));
      ctx.save(); ctx.globalAlpha = 1 - k;
      ctx.strokeStyle = '#c69bff'; ctx.lineWidth = Math.max(2, u * 0.13 * (1 - k));
      ctx.beginPath(); ctx.ellipse(x, gy, R * (0.4 + 2.2 * k), R * (0.12 + 0.5 * k), 0, Math.PI, TAU); ctx.stroke();
      ctx.strokeStyle = '#ffe2b8'; ctx.lineWidth = Math.max(1.5, u * 0.07 * (1 - k));
      ctx.beginPath(); ctx.arc(x, gy, R * (0.2 + 1.3 * k), Math.PI, TAU); ctx.stroke();
      ctx.restore();
      // violet fire tongues (painted, two bands)
      ctx.save();
      for (let i = 0; i < 7; i++) {
        const fx = x + (i / 6 - 0.5) * R * 1.4, hh = R * (0.9 + hash(seed + i) * 0.9) * (1 - k) * Math.sin(Math.min(1, k * 4) * Math.PI * 0.5 + 0.3);
        fp(ctx, 'rgba(132,78,236,0.78)', [fx - R * 0.14, G(fx), fx, G(fx) - hh, fx + R * 0.14, G(fx)]);
        fp(ctx, 'rgba(206,170,255,0.85)', [fx - R * 0.07, G(fx), fx, G(fx) - hh * 0.55, fx + R * 0.07, G(fx)]);
      }
      ctx.restore();
    }
    // rock chunks
    ctx.save();
    const n = aq(S, red ? 6 : 12);
    for (let i = 0; i < n; i++) {
      const life = 0.6 + hash(seed + i) * 0.6; if (age > life) continue;
      const a = -Math.PI * (0.15 + hash(seed + i * 3) * 0.7), sp = u * (4 + hash(seed + i * 5) * 7);
      const px = x + Math.cos(a) * sp * age, py = Math.min(G(px), gy + Math.sin(a) * sp * age + 0.5 * u * 26 * age * age);
      ctx.globalAlpha = 1 - age / life; ctx.fillStyle = i % 3 ? '#2b2138' : '#5a4380';
      const s = u * (0.06 + hash(seed + i * 11) * 0.08); ctx.fillRect(px - s / 2, py - s / 2, s, s);
    }
    ctx.restore();
    for (let i = 0, n = aq(S, 3); i < n; i++) {
      const k = age / 1.5; if (k > 1) break;
      puff(ctx, x + (i - 1) * R * 0.45, gy - R * 0.3 - k * u * 1.2, R * (0.35 + k * 0.6), seed + i, '46,34,62', (1 - k) * 0.85);
    }
  }
  let PILLAR = null;
  function stoneWave(ctx, S, x0, dir, x1, age, P) {
    const u = S.L.u, G = S.L.G, spd = S.L.w * 0.55, front = x0 + dir * spd * age;
    const step = u * 0.42, n = Math.floor(Math.abs(x1 - x0) / step);
    if (!PILLAR) PILLAR = hexa(-1, 0, 0.36, 0.34, 0.5, 0.46);
    const dust = [];
    rBegin(ctx, x0, G(x0), 1, CAM0, P);
    for (let i = 0; i <= n; i++) {
      const cx = x0 + dir * i * step, behind = (front - cx) * dir;
      if (behind < 0) continue;
      const k = behind / (spd * 0.32); if (k > 1) continue;
      const hgt = Math.sin(k * Math.PI) * u * (0.95 - 0.35 * (i / Math.max(1, n))) * (0.75 + 0.5 * hash(i * 3.3));
      if (hgt < 0.5) continue;
      const gy = G(cx), w2 = step * 0.88;
      // a stone pillar: its own depth, a lit top, a turned edge (each tips a little as it rises)
      rMesh(PILLAR, tf(cx - x0, gy - G(x0) + 1, (hash(i * 5.1) - 0.5) * u * 0.5, mM(mY(hash(i * 2.7) - 0.5), mSc(w2, hgt, w2 * 0.9))), { edge: true });
      dust.push([cx, gy, k, i, hgt]);
    }
    rFlush();
    for (const [cx, gy, k, i, hgt] of dust.slice(0, aq(S, dust.length))) {
      ctx.fillStyle = 'rgba(255,200,90,' + (0.7 * (1 - k)).toFixed(3) + ')'; ctx.fillRect(cx - 0.6, gy - hgt * 0.75, 1.3, hgt * 0.45);
      puff(ctx, cx, gy - u * 0.15, u * (0.25 + 0.3 * k), i, '120,112,96', (1 - k) * 0.55);
    }
  }
  function muzzleFlash(ctx, S, m, age) {
    const u = S.L.u, R = S.L.r;
    if (age < 0.12) {
      const a = 1 - age / 0.12;
      ctx.save(); ctx.translate(m.x, m.y); ctx.rotate(Math.atan2(m.dy, m.dx));
      ctx.globalCompositeOperation = 'screen';
      lance(ctx, 0, R * (1.6 + 1.6 * (1 - a)), R * 0.5, [[0, 'rgba(255,236,190,' + (0.9 * a).toFixed(3) + ')'], [0.3, 'rgba(255,206,92,' + (0.8 * a).toFixed(3) + ')'], [1, 'rgba(190,52,10,0)']]);
      ctx.restore();
    }
    for (let k = 0; k < 3; k++) {
      const st = age / 0.8; if (st > 1) break;
      puff(ctx, m.x + m.dx * u * (0.3 + k * 0.4) * (0.5 + st), m.y + m.dy * u * (0.3 + k * 0.4) * (0.5 + st) - st * u * 0.4, u * (0.2 + st * 0.35 + k * 0.05), k * 2.7, '126,120,116', (1 - st) * 0.8);
    }
  }
  function popText(ctx, S, text, x, y, age, life, size, col, sub) {
    if (age > life) return;
    const k = age / life, pop = age < 0.18 ? 0.6 + 0.7 * eo(age / 0.18) - 0.3 * c01((age - 0.12) / 0.06) : 1;
    const a = sm(age / 0.12) * (1 - sm((k - 0.7) / 0.3));      // eases in (no hard pop of bright text)
    ctx.save();
    ctx.globalAlpha = a;
    ctx.translate(x, y - eo(k) * popRise(S));
    ctx.scale(pop, pop);
    ctx.font = '700 ' + Math.round(size) + 'px ' + FONT;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, size * 0.22); ctx.strokeStyle = 'rgba(14,10,20,0.85)';
    ctx.strokeText(text, 0, 0); ctx.fillStyle = col; ctx.fillText(text, 0, 0);
    if (sub) {
      const fs = Math.max(12, size * 0.42);
      ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT;
      ctx.lineWidth = Math.max(2.5, fs * 0.22);
      ctx.strokeText(sub, 0, size * 0.72); ctx.fillStyle = '#ffe9b8'; ctx.fillText(sub, 0, size * 0.72);
    }
    ctx.restore();
  }
  // A label chip centred on (x, y), kept inside the frame. tagBox gives its rect (no drawing).
  function tagBox(ctx, S, text, x, y) {
    const fs = S.fs;
    ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT;
    const tw = ctx.measureText(text).width, padX = fs * 0.55, hh = fs * 1.5;
    const x0 = clamp(x - tw / 2 - padX, 4, S.L.w - tw - padX * 2 - 4), y0 = clamp(y - hh / 2, 4, S.L.h - hh - 4);
    return { x0, y0, tw, padX, hh, fs };
  }
  function tag(ctx, S, text, x, y, a, col) {
    if (a <= 0.01) return;
    ctx.save(); ctx.globalAlpha = c01(a);
    const { x0, y0, tw, padX, hh, fs } = tagBox(ctx, S, text, x, y);
    fp(ctx, 'rgba(12,10,22,0.82)', [x0 + 4, y0, x0 + tw + padX * 2, y0, x0 + tw + padX * 2 - 4, y0 + hh, x0, y0 + hh]);
    ctx.fillStyle = col || '#ffd36b'; ctx.fillRect(x0, y0 + hh - 2, tw + padX * 2 - 2, 2);
    ctx.fillStyle = col || '#ffd36b'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x0 + padX + 2, y0 + hh / 2 + 1);
    ctx.restore();
  }

  // =================================================================================
  // SCENES
  // =================================================================================
  const TANK_HPR = () => (window.WB_TANK_INFO && window.WB_TANK_INFO.heightPerR) || 1.59;
  function defaultGround(w, h) { return (x) => h * (0.815 + 0.011 * Math.sin((x / w) * 7.3 + 0.6) + 0.006 * Math.sin((x / w) * 19.1 + 2.0)); }
  // o.ground(x01) -> a fraction of h (the arenas' convention; 1.05..1.5 = a gap, e.g. between
  // rooftops) or px (> 1.5). Sampled once per scene into a table; gaps take the nearest solid
  // ground so nothing ever stands in a hole or falls off the frame.
  function groundFn(w, h, o) {
    const d = defaultGround(w, h);
    if (!o || typeof o.ground !== 'function') return d;
    const f = o.ground, N = Math.max(64, Math.ceil(w / 2)), tab = new Array(N + 1);
    let solid = 0;
    for (let i = 0; i <= N; i++) {
      let v; try { v = +f(i / N); } catch (e) { v = NaN; }
      tab[i] = !isFinite(v) || (v > 1.05 && v <= 1.5) ? NaN : (v <= 1.05 ? v * h : v);
      if (tab[i] === tab[i]) solid++;
    }
    if (!solid) return d;
    const raw = tab.slice();                       // scan the raw samples so every gap fills from its NEAREST edge
    for (let i = 0; i <= N; i++) {
      if (raw[i] === raw[i]) continue;
      let a = i, b = i;
      while (a >= 0 && raw[a] !== raw[a]) a--;
      while (b <= N && raw[b] !== raw[b]) b++;
      tab[i] = a < 0 ? raw[b] : b > N ? raw[a] : (i - a <= b - i ? raw[a] : raw[b]);
    }
    return (x) => {
      const f2 = clamp(x / w, 0, 1) * N, i = Math.min(N - 1, Math.floor(f2)), k = f2 - i;
      return tab[i] + (tab[i + 1] - tab[i]) * k;
    };
  }
  function makeLayout(w, h, o, uOverride) {
    const u = uOverride || battleU(w, h);     // the fight camera (REVISION 2): one tank = min(0.08 h, 0.0368 w)
    return { w, h, G: groundFn(w, h, o), u, r: u / TANK_HPR(), cx: w * 0.5 };
  }
  // THE TEMPLE CAMERA (REVISION 2). The bigger Warden flies, and the Titan towers, higher above the
  // temple dais than the arena's own framing has room for. So every fight view of the Warden (p1, p2,
  // p3, mega and the fusion: one camera for all) cranes up a little: the arena is framed TALLER, drawn
  // at w x hV (hV >= h) with its top on the frame's top, so the dais and the tank line sit lower and
  // only the deep temple foundations under the tank line leave the bottom of the frame. It cranes as
  // far as it can (at most 1.2x) while the lowest tank still stands clear above the fusion's bottom
  // letterbox bar (0.89 h). The arenas draw in fractions of their frame, so this is a camera move,
  // not a change to the arena. Returns { hV, G } (G: the surface in px of this frame).
  const TANK_XS = [0.065, 0.145, 0.225, 0.775, 0.855, 0.935];
  function craneFrame(w, h, o) {
    let hV = h, G = groundFn(w, h, o);
    for (let k = 1.01; k <= 1.2001; k += 0.01) {
      const G2 = groundFn(w, h * k, o);
      let tankY = 0;
      for (const x of TANK_XS) tankY = Math.max(tankY, G2(x * w));
      if (tankY > h * 0.89 - 3) break;
      hV = h * k; G = G2;
    }
    return { hV, G };
  }
  function craneLayout(w, h, o) {
    const C = craneFrame(w, h, o), L = makeLayout(w, h, o);
    L.G = C.G; L.hV = C.hV;
    return L;
  }
  const SKINS6 = ['olive', 'desert', 'jungle', 'midnight', 'arctic', 'gold'];
  function seat(i) { const c = (window.WB_TANK_INFO && window.WB_TANK_INFO.seatColors) || ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a']; return c[i % c.length]; }
  function addTanks(S, xs, hps) {
    xs.forEach((x01, i) => S.tanks.push({ x0: x01 * S.L.w, face: x01 < 0.5 ? 1 : -1, skin: SKINS6[i % 6], accent: seat(i), hp: (hps && hps[i]) || 1, drives: [], hops: [], shots: [], rest: 45 }));
  }
  // A drive there and back: go at a (dur d), come back at b. Wrap-aware.
  function drive(S, ti, a, b, dx, d, dOut) { S.tanks[ti].drives.push({ a, b, dx, d: d || 0.55, dOut: dOut || d || 0.55 }); }
  function driveOff(S, tk, tl) {
    let o = 0;
    for (const D of tk.drives) {
      const g = (x) => D.dx * (sm((x - D.a) / D.d) - sm((x - D.b) / D.dOut));
      o += g(tl) + g(tl + S.T) + g(tl - S.T);
    }
    return o;
  }
  function tankX(S, ti, tl) { return S.tanks[ti].x0 + driveOff(S, S.tanks[ti], tl); }
  function tankState(S, ti, tl) {
    const tk = S.tanks[ti], L = S.L, x = tankX(S, ti, tl);
    const v = (tankX(S, ti, tl + 0.03) - tankX(S, ti, tl - 0.03)) / 0.06;
    const lean = clamp(v / (L.u * 3), -1, 1) * 0.07;
    const tilt = window.WB_tankTilt ? window.WB_tankTilt(L.G, x, L.r, lean) : 0;
    let hop = 0;
    for (const hp of tk.hops) { const a = wrapT(tl - hp.t, S.T); if (a < 0.42) hop = Math.max(hop, Math.sin((a / 0.42) * Math.PI) * L.u * (hp.amp || 0.32)); }
    let recoil = 0, aim = tk.rest;
    const sh = tk.shots;
    if (sh.length) {
      for (const s of sh) { const a = wrapT(tl - s.t0, S.T); if (a < 0.3) recoil = Math.max(recoil, 1 - a / 0.3); }
      // aim: hold the last shot's angle, then swing to the next one ahead of firing
      let next = null, prev = null, dn = 1e9, dp = 1e9;
      for (const s of sh) { const fwd = wrapT(s.t0 - tl, S.T), back = wrapT(tl - s.t0, S.T); if (fwd < dn) { dn = fwd; next = s; } if (back < dp) { dp = back; prev = s; } }
      aim = lerp(prev.aim, next.aim, dn < 1.15 ? sm(1 - (dn - 0.15) / 1.0) : 0);
    }
    return { x, gy: L.G(x), tilt, hop, recoil, aim, face: tk.face, skin: tk.skin, accent: tk.accent, hp: tk.hp };
  }
  function muzzleOf(S, ti, tl, aim) {
    const st = tankState(S, ti, tl), L = S.L;
    if (window.WB_tankMuzzle) return window.WB_tankMuzzle(st.x, st.gy, L.r, { face: st.face, aim, tilt: st.tilt });
    const rad = aim * Math.PI / 180; return { x: st.x + st.face * L.r, y: st.gy - L.r * 1.2, dx: Math.cos(rad) * st.face, dy: -Math.sin(rad) };
  }
  // A player shot, aimed (the barrel too) so it lands on target(tImpact).
  function shot(S, ti, t0, target, opts) {
    opts = opts || {};
    const L = S.L, tk = S.tanks[ti];
    const g = L.h * (opts.g || 1.15);
    let E = target(t0 + 1), tf = 1, aim = 45, M = null;
    for (let it = 0; it < 5; it++) {
      M = muzzleOf(S, ti, t0, aim);
      tf = clamp(0.75 + Math.abs(E.x - M.x) / L.w * 1.35, 0.7, 1.8);
      E = target(t0 + tf);
      const vx = (E.x - M.x) / tf, vy = (E.y - M.y - 0.5 * g * tf * tf) / tf;
      aim = Math.atan2(-vy, vx * tk.face) * 180 / Math.PI;
    }
    M = muzzleOf(S, ti, t0, aim);
    const vx = (E.x - M.x) / tf, vy = (E.y - M.y - 0.5 * g * tf * tf) / tf;
    const s = { ti, t0, tf, aim, M, vx, vy, g, E, weak: !!opts.weak, seed: ti * 13 + t0 * 7, bend: opts.bend || null, kind: opts.kind || 'boss' };
    tk.shots.push(s); S.shots.push(s);
    return s;
  }
  function shellPos(s, a) {
    let x = s.M.x + s.vx * a, y = s.M.y + s.vy * a + 0.5 * s.g * a * a;
    if (s.bend) { const p = s.bend(a, x, y); x = p.x; y = p.y; }
    return { x, y };
  }
  function drawShots(ctx, S, tl) {
    for (const s of S.shots) {
      const a = wrapT(tl - s.t0, S.T);
      if (a < 1.0) muzzleFlash(ctx, S, s.M, a);
      if (a >= s.tf) continue;
      ctx.save(); ctx.strokeStyle = 'rgba(255,220,150,0.5)'; ctx.lineWidth = Math.max(1.5, S.L.u * 0.06);
      ctx.beginPath();
      for (let j = 0; j <= 8; j++) { const p = shellPos(s, Math.max(0, a - j * 0.025)); j ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); }
      ctx.stroke(); ctx.restore();
      const p = shellPos(s, a), p2 = shellPos(s, a + 0.01);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p2.y - p.y, p2.x - p.x)); shellArt(ctx, S.L.r * 0.5); ctx.restore();
    }
  }
  function drawShotHits(ctx, S, tl) {
    for (const s of S.shots) {
      if (s.kind === 'swallow') continue;
      const a = wrapT(tl - (s.t0 + s.tf), S.T);
      if (a > 1.4) continue;
      shellBlast(ctx, S, s.E.x, s.E.y, a, s.seed, s.weak);
      if (s.weak) goldBurst(ctx, S, s.E.x, s.E.y, a, S.L.u * 0.5);
    }
  }
  // ---- floating numbers ----------------------------------------------------------------
  // Every pop of the loop (boss hits on the shooter's side, tank damage over the tank) goes in
  // ONE list that is laid out once per scene: each pop tries its own side, the far side, then
  // lanes above, and takes the first spot where it never touches another live pop during
  // either one's rise. So two numbers never sit on top of each other.
  const POP_RISE = 1.1;
  const popRise = (S) => Math.min(S.L.u, S.L.h * 0.1) * POP_RISE;   // px a pop floats up over its life
  function popBox(ctx, S, p) {
    ctx.font = '700 ' + Math.round(p.size) + 'px ' + FONT;
    let bw = ctx.measureText(p.text).width, top = -p.size * 0.55, bot = p.size * 0.55;
    if (p.sub) {
      const fs = Math.max(12, p.size * 0.42);
      ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT;
      bw = Math.max(bw, ctx.measureText(p.sub).width); bot = p.size * 0.72 + fs * 0.62;
    }
    return { hw: bw / 2 + 3, top: top - 2, bot: bot + 2 };
  }
  function layoutPops(ctx, S) {
    const L = S.L, P = [], u = L.u;
    for (const s of S.shots) {
      if (s.kind !== 'boss') continue;
      const dmg = 14 + Math.floor(hash(s.seed) * 12), side = s.vx > 0 ? -1 : 1, dx = S.popDx || u * 2.3 * LABEL_K;
      if (s.weak) P.push({ t: s.t0 + s.tf, life: 1.3, x: s.E.x, y: s.E.y - u * 0.4, side, dx, size: Math.max(16, u * 1.05), text: 'x2', col: '#ffd23f', sub: S.small ? 'WEAK SPOT' : 'WEAK SPOT  -' + dmg * 2 });
      else if (!S.small) P.push({ t: s.t0 + s.tf, life: 1.0, x: s.E.x, y: s.E.y - u * 0.2, side, dx: dx * 0.75, size: Math.max(14, u * 0.55), text: '-' + dmg, col: '#ffe9c4' });
    }
    if (!S.small) for (const d of S.dmg) { const st = tankState(S, d.ti, d.t); P.push({ t: d.t, life: 1.1, x: st.x, y: st.gy - u * 1.6, side: 0, dx: 0, size: Math.max(13, u * 0.5), text: '-' + d.v, col: '#ff8a7a' }); }
    for (const c of S.cratePops) P.push({ t: c.t, life: 0.9, x: c.x, y: c.y, side: 0, dx: 0, size: Math.max(14, Math.min(u, L.h * 0.1) * 0.55), text: '+2 SPECIALS', col: '#ffd23f', sub: 'SUPPLY CRATE' });
    ctx.save();
    for (const p of P) p.box = popBox(ctx, S, p);
    // the labels on screen are fixed obstacles: weapon tags, the weak-spot callout, the title
    const placed = [], pad = 3, rect = (b) => [b.x0 - pad, b.y0 - pad, b.x0 + b.tw + b.padX * 2 + pad, b.y0 + b.hh + pad];
    for (const tg of S.tags) placed.push({ t: tg.t0, life: tg.t1 - tg.t0, boxAt: (age) => { const W = tagPos(S, tg, wrapT(tg.t0 + age, S.T)); return rect(tagBox(ctx, S, tg.text, W.x, W.y)); } });
    if (S.weak) placed.push({ t: S.weak.t0, life: S.weak.t1 - S.weak.t0, boxAt: (age) => { const A = calloutAnchor(S, S.weak.at(wrapT(S.weak.t0 + age, S.T))); return rect(tagBox(ctx, S, WEAK_TEXT, A.lx - L.u * 0.6, A.ly)); } });
    const fsT = S.fs, hhT = fsT * 1.7;
    placed.push({ always: true, t: 0, life: S.T, boxAt: () => [0, 0, L.w * 0.5, Math.max(8, L.h * 0.025) + hhT + 6] });
    // ...and the boss's mask and chest (crown to belt), so the numbers never cover its face or core
    if (S.bossAt) placed.push({ always: true, t: 0, life: S.T, boxAt: (age) => { const Wd = wardenState(S, wrapT(age, S.T)), a = wardenPoint(Wd.x, Wd.gy, Wd.H, Wd.q, -30, -100), b = wardenPoint(Wd.x, Wd.gy, Wd.H, Wd.q, 30, -42); return [Math.min(a.x, b.x), a.y, Math.max(a.x, b.x), b.y]; } });
    if (S.titanAt) placed.push({ always: true, t: 0, life: S.T, boxAt: (age) => { const tl = wrapT(age, S.T), a = titanPt(S, tl, -32, -104), b = titanPt(S, tl, 32, -46); return [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)]; } });
    // boxes are measured inside the save so the fonts above do not leak
    const at = (p, cx, cy, age) => { if (p.boxAt) return p.boxAt(age); const y = cy - eo(age / p.life) * popRise(S); return [cx - p.box.hw, y + p.box.top, cx + p.box.hw, y + p.box.bot]; };
    const fit = (p, cx) => clamp(cx, p.box.hw + 4, L.w - p.box.hw - 4);
    P.sort((a, b) => a.t - b.t);
    const rise = popRise(S);
    for (const p of P) {
      const lane = p.box.bot - p.box.top + 3, cands = [];
      const sides = p.side ? [p.side, -p.side] : [0, -1, 1];
      for (const k of [0, 1, -1, 2]) for (const far of [1, 1.7]) for (const sd of sides) {
        const cy = p.y - k * lane;
        if (cy - rise + p.box.top < 4 || cy + p.box.bot > L.h - 4) continue;      // stays on screen for its whole rise
        if (!sd && far > 1) continue;
        cands.push([fit(p, p.x + sd * far * (p.side ? p.dx : p.box.hw * 2.2)), cy]);
      }
      if (!cands.length) cands.push([fit(p, p.x), clamp(p.y, rise - p.box.top + 4, L.h - p.box.bot - 4)]);
      // first spot that never touches a live label; failing that, the one that touches least
      let best = cands[0], bestScore = Infinity;
      for (const c of cands) {
        let score = 0;
        for (const q of placed) {
          let d = wrapT(p.t - q.t, S.T); if (d > S.T / 2) d -= S.T;    // p's birth relative to q's
          const a0 = q.always ? 0 : Math.max(0, -d), a1 = q.always ? p.life : Math.min(p.life, q.life - d);
          if (a1 <= a0) continue;
          for (let j = 0; j <= 4; j++) {
            const ap = lerp(a0, a1, j / 4), A = at(p, c[0], c[1], ap), B = at(q, q.cx, q.cy, ap + d);
            const ox = Math.min(A[2], B[2]) - Math.max(A[0], B[0]), oy = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
            if (ox > 0 && oy > 0) score += ox * oy;
          }
        }
        if (score < bestScore) { best = c; bestScore = score; }
        if (score === 0) break;
      }
      p.cx = best[0]; p.cy = best[1]; p.clash = bestScore; placed.push(p);
    }
    ctx.restore();
    S.pops = P;
  }
  const fontsReady = () => { try { return !document.fonts || document.fonts.check('700 16px Rajdhani'); } catch (e) { return true; } };
  function drawPops(ctx, S, tl) {
    if (!S.labels) return;
    const fk = fontsReady();                         // re-measure once the webfont arrives
    if (!S.pops || S.popFont !== fk) { layoutPops(ctx, S); S.popFont = fk; }
    for (const p of S.pops) {
      const a = wrapT(tl - p.t, S.T);
      if (a <= p.life) popText(ctx, S, p.text, p.cx, p.cy, a, p.life, p.size, p.col, p.sub);
    }
  }
  function bossHit(S, tl) {
    if (S.reduced) return 0;
    let h = 0;
    for (const s of S.shots) { if (s.kind !== 'boss') continue; const a = wrapT(tl - (s.t0 + s.tf), S.T); if (a < 0.25) h = Math.max(h, Math.exp(-a / 0.06) * (s.weak ? 1 : 0.7)); }
    return h;
  }
  function shakeAmt(S, tl) {
    let a = 0;
    for (const e of S.shakes) { const age = wrapT(tl - e.t, S.T); if (age < 0.5) a += e.amp * Math.exp(-age * 9); }
    return a;
  }
  // Ballistic projectile helper (orbs, darts): start p0 at t0, land on p1 after tf.
  function lob(p0, p1, tf, g) { const vx = (p1.x - p0.x) / tf, vy = (p1.y - p0.y - 0.5 * g * tf * tf) / tf; return (a) => ({ x: p0.x + vx * a, y: p0.y + vy * a + 0.5 * g * a * a, ang: Math.atan2(vy + g * a, vx) }); }
  function fx(S, t0, dur, layer, fn) { S.fx.push({ t0, dur, layer, fn }); }
  function drawLayer(ctx, S, tl, layer) {
    for (const e of S.fx) {
      if (e.layer !== layer) continue;
      const a = wrapT(tl - e.t0, S.T);
      if (a <= e.dur) e.fn(ctx, a, tl);
    }
  }
  function drawTanks(ctx, S, tl) {
    const L = S.L;
    for (let i = 0; i < S.tanks.length; i++) {
      const st = tankState(S, i, tl);
      if (st.hp < 0.45) {                                   // the game's damage smoke (stepEffects)
        for (let j = 0; j < 4; j++) {
          const k = wrapT(tl * 0.8 + j / 4 + i * 0.13, 1);
          puff(ctx, st.x + L.r * 0.3 + k * L.u * 0.3, st.gy - L.r * 1.4 - k * L.u * 1.6, L.u * (0.16 + k * 0.28), j + i, st.hp < 0.2 ? '35,35,42' : '105,105,115', (1 - k) * 0.9);
        }
      }
      if (window.WB_drawTank) {
        window.WB_drawTank(ctx, st.x, st.gy - st.hop, L.r, { face: st.face, skin: st.skin, accent: st.accent, aim: st.aim, tilt: st.tilt, hp: st.hp, recoil: st.recoil, headlight: S.dark > 0, headlightAlpha: 0.72 });
      } else {
        ctx.fillStyle = '#5d7050'; ctx.fillRect(st.x - L.r * 1.3, st.gy - st.hop - L.r * 0.9, L.r * 2.6, L.r * 0.9);
      }
    }
  }
  // The close-up floor: the Eclipse Temple's own paving (moss cap, dressed stone courses with
  // staggered joints, gold sun-disc inlays, a carved key-pattern frieze), at close-up scale.
  function templeDeck(ctx, w, h, y0) {
    const k = h * 0.01;
    ctx.save();
    ctx.fillStyle = '#3a3530'; ctx.fillRect(0, y0, w, h - y0);
    ctx.fillStyle = '#a39b82'; ctx.fillRect(0, y0, w, k * 5.6);
    ctx.fillStyle = '#bdb59a'; ctx.fillRect(0, y0 + k * 1.6, w, Math.max(1, k * 0.35));
    ctx.fillStyle = '#6c6656'; ctx.fillRect(0, y0 + k * 5.6, w, k * 5.4);
    ctx.fillStyle = '#4f8b4c'; ctx.fillRect(0, y0, w, k * 1.6);
    ctx.fillStyle = '#6fae5f'; ctx.fillRect(0, y0, w, Math.max(1, k * 0.4));
    ctx.strokeStyle = '#7c745f'; ctx.lineWidth = Math.max(1, k * 0.25);
    ctx.beginPath();
    for (let x = 0, i = 0; x < w + k * 14; x += k * 13, i++) { ctx.moveTo(x + 0.5, y0 + k * 1.6); ctx.lineTo(x + 0.5, y0 + k * 5.6); ctx.moveTo(x + k * 6.5 + 0.5, y0 + k * 5.6); ctx.lineTo(x + k * 6.5 + 0.5, y0 + k * 11); }
    ctx.moveTo(0, y0 + k * 5.6 + 0.5); ctx.lineTo(w, y0 + k * 5.6 + 0.5);
    ctx.stroke();
    // moss tufts on the cap
    ctx.fillStyle = '#4f8b4c';
    for (let i = 0; i < 26; i++) { const x = (i * 0.0391 + hash(i * 3.7) * 0.03) * w, s = k * (0.8 + hash(i) * 1.2); ctx.beginPath(); ctx.moveTo(x - s, y0 + 1); ctx.lineTo(x, y0 - s * 1.1); ctx.lineTo(x + s * 0.4, y0 - s * 0.3); ctx.lineTo(x + s, y0 + 1); ctx.closePath(); ctx.fill(); }
    // gold sun-disc inlays in every third block
    ctx.strokeStyle = '#d9a53f'; ctx.lineWidth = Math.max(1, k * 0.3);
    for (let x = k * 6.5, i = 0; x < w; x += k * 13, i++) {
      if (i % 3 !== 1) continue;
      const cy = y0 + k * 3.6, q = k * 0.8;
      ctx.beginPath(); ctx.arc(x, cy, q, 0, TAU); ctx.stroke();
      ctx.beginPath(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { ctx.moveTo(x + dx * q * 1.5, cy + dy * q * 1.5); ctx.lineTo(x + dx * q * 2.2, cy + dy * q * 2.2); } ctx.stroke();
    }
    // the carved frieze course below
    for (let x = 0, i = 0; x < w; x += k * 9, i++) {
      const px = x + k * 0.6, py = y0 + k * 12.2, pw = k * 7.8, ph = Math.min(k * 5.5, h - py - k * 0.5);
      if (ph < k) break;
      ctx.fillStyle = '#4a4439'; ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = '#5a5446'; ctx.fillRect(px, py, pw, Math.max(1, ph * 0.12));
      ctx.strokeStyle = i % 4 === 1 ? '#a7802f' : '#2f2b25'; ctx.lineWidth = Math.max(1, k * 0.3);
      const cx = px + pw / 2, cy = py + ph / 2, q = Math.min(pw, ph) * 0.3;
      ctx.beginPath(); ctx.moveTo(cx - q, cy + q); ctx.lineTo(cx - q, cy - q); ctx.lineTo(cx + q, cy - q); ctx.lineTo(cx + q, cy + q * 0.4); ctx.lineTo(cx - q * 0.4, cy + q * 0.4); ctx.lineTo(cx - q * 0.4, cy - q * 0.35); ctx.stroke();
    }
    ctx.restore();
  }
  function stage(ctx, L) {
    const { w, h, G } = L;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#161b2c'); g.addColorStop(0.7, '#0f1320'); g.addColorStop(1, '#0b0e18');
    ctx.fillStyle = g; ctx.fillRect(-40, -40, w + 80, h + 80);
    const bands = [[0, '#2b3348'], [0.022, '#222a3c'], [0.08, '#1a2030'], [0.2, '#141927']];
    for (let x = -40; x < w + 40; x += 3) {
      const gy = G(x);
      for (let i = 0; i < bands.length; i++) {
        const y0 = gy + bands[i][0] * h, y1 = i + 1 < bands.length ? gy + bands[i + 1][0] * h : h + 40;
        ctx.fillStyle = bands[i][1]; ctx.fillRect(x, y0, 3.4, y1 - y0);
      }
    }
    ctx.strokeStyle = '#3d4864'; ctx.lineWidth = 1.5; ctx.beginPath();
    for (let x = -40; x <= w + 40; x += 4) { const y = G(x); x === -40 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
    ctx.stroke();
  }
  function phaseTag(ctx, S, title, sub, col) {
    if (!S.labels) return;
    const KIT = window.WB_KIT;
    if (KIT) {
      const ph = { p1: 1, p2: 2, p3: 3 }[S.view], B = window.WB_BOSSES.warden;
      const spec = ph ? { a: 'PHASE ' + ph, b: B.phases[ph - 1].name.toUpperCase(), sub: B.phases[ph - 1].range + ' health  |  damage stage ' + stageOf(S.hp) + '  |  6 players: size ' + S.size, hp: S.hp, level: 5 }
        : S.view === 'minion' ? { a: 'MINION', b: 'TEMPLE SENTINEL', sub: 'Phase 2 summon  |  1 hit downs it, drops a supply crate', level: 5 }
        : S.view === 'turn' ? { a: '3D TURN', b: 'A REAL ROTATION', sub: 'Left to right and back: head leads, feet step round', level: 5 }
        : S.view === 'damage' ? { a: 'DAMAGE', b: 'FOUR STAGES', sub: 'Stone: cracks, chips, falling chunks, glowing fissures, dimming gold', level: 5 }
        : { a: 'MEGA FORM', b: 'ECLIPSE TITAN', sub: '15+ players  |  the Warden ascended in its temple relics', level: 5, mega: true };
      const r = KIT.tag(ctx, S.L.w, S.L.h, spec);
      for (const c of S.kitCalls || []) KIT.callout(ctx, S.L.w, S.L.h, Object.assign({ level: 5, reduced: S.reduced, avoid: r }, c));
      S.kitCalls = [];
      return;
    }
    const fs = S.fs;
    ctx.save();
    ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT;
    const t1 = ctx.measureText(title).width;
    ctx.font = '600 ' + Math.round(fs * 0.9) + 'px ' + FONT;
    const t2 = sub ? ctx.measureText(sub).width : 0;
    const pad = fs * 0.6, hh = fs * 1.7, wd = t1 + (sub ? t2 + pad * 1.2 : 0) + pad * 2 + fs * 0.9;
    const x0 = Math.max(8, S.L.w * 0.012), y0 = Math.max(8, S.L.h * 0.025);
    fp(ctx, 'rgba(10,8,20,0.78)', [x0, y0, x0 + wd, y0, x0 + wd - 5, y0 + hh, x0, y0 + hh]);
    ctx.fillStyle = col; ctx.fillRect(x0, y0, 3, hh);
    const px0 = x0 + pad, pc = y0 + hh / 2;                 // a diamond bullet in the view colour
    fp(ctx, col, [px0, pc - fs * 0.32, px0 + fs * 0.32, pc, px0, pc + fs * 0.32, px0 - fs * 0.32, pc]);
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT; ctx.fillStyle = '#f4eeff';
    ctx.fillText(title, px0 + fs * 0.6, pc + 1);
    if (sub) { ctx.font = '600 ' + Math.round(fs * 0.9) + 'px ' + FONT; ctx.fillStyle = '#c9b8f0'; ctx.fillText(sub, px0 + fs * 0.6 + t1 + pad * 1.2, pc + 1); }
    ctx.restore();
  }
  const WEAK_TEXT = 'WEAK SPOT  x2';
  // label offsets were tuned in tank heights at the old boss scale (2.6); they grow with the boss
  // (REVISION 2) so a callout or a hit number still clears the bigger body
  const LABEL_K = BOSS_S / 2.6;
  // ...and never rises under the corner tag (the boss now flies higher in the frame)
  const tagFloor = (S) => (window.WB_KIT && window.WB_KIT.tagBottom ? window.WB_KIT.tagBottom(S.L.h, true, true) : Math.max(8, S.L.h * 0.025) + S.fs * 1.7) + 4 + S.fs * 0.75;
  const calloutAnchor = (S, p) => ({ lx: p.x - S.L.u * 2.6 * LABEL_K, ly: Math.max(p.y - S.L.u * 1.9 * LABEL_K, tagFloor(S)) });
  function weakCallout(ctx, S, p, a) {
    if (!S.labels || a <= 0.01) return;
    const u = S.L.u, fs = S.fs;
    const { lx, ly } = calloutAnchor(S, p);
    ctx.save(); ctx.globalAlpha = c01(a);
    ctx.strokeStyle = '#ffd36b'; ctx.lineWidth = Math.max(1.5, u * 0.05);
    ctx.beginPath(); ctx.moveTo(p.x - u * 0.42, p.y - u * 0.3); ctx.lineTo(lx + u * 0.4, ly + fs * 0.6); ctx.lineTo(lx, ly + fs * 0.6); ctx.stroke();
    ctx.restore();
    tag(ctx, S, WEAK_TEXT, lx - u * 0.6, ly, a, '#ffd36b');
  }

  // Common: boss state -> q, and screen points on it.
  function wardenState(S, tl) {
    const b = S.bossAt(tl), H = BOSS_S * S.L.u * SIZE_MUL[S.size];
    const q = makeQ({ t: tl, face: b.face, headFace: b.headFace, turnStep: b.turnStep, phase: S.phase, hp: S.hp, reduced: S.reduced, pose: b.pose, alt: b.alt, lean: b.lean, tilt: b.tilt, hit: 0 }, H);
    q.oz3 = num(b.oz, 0);
    return { x: b.x, gy: S.L.G(b.x), H, q };
  }
  // QA pose probe (Plan P task P2): the scene's Warden at tl as the s a bare draw(ctx, s) takes. draw builds
  // the same q from it as wardenState and drawWarden do: s.hit is the hit flash, and s.oz the depth swing of
  // the p2 and p3 figure-eight, which draw passes on as q.oz3. Only a QA page with the probe on calls it.
  function sceneS(S, tl, hit) {
    const b = S.bossAt(tl);
    return { t: tl, x: b.x, groundY: S.L.G(b.x), u: S.L.u, size: S.size, face: b.face, headFace: b.headFace, turnStep: b.turnStep,
      phase: S.phase, hp: S.hp, reduced: S.reduced, pose: b.pose, alt: b.alt, lean: b.lean, tilt: b.tilt, hit, oz: b.oz };
  }
  function wardenPt(S, tl, dx, dy) { const W = wardenState(S, tl); return wardenPoint(W.x, W.gy, W.H, W.q, dx, dy); }
  const BODY_PTS = [[-15, -64], [4, -84], [31, -71], [-10, -34], [15, -30], [-31, -70], [10, -64], [-4, -48]];
  // a point of the rig itself (figure frame) on screen
  function wardenRigPt(W, pick) { const k = W.H / 100; W.q.altU = W.q.alt / k; const rig = wardenRig(W.q); return figPt(W.x, W.gy, k, pick(rig)); }
  const corePt = (S, tl) => wardenRigPt(wardenState(S, tl), (r) => r.core);
  function bossTarget(S, weak, n) { return (ti) => (weak ? corePt(S, ti) : wardenPt(S, ti, BODY_PTS[n % BODY_PTS.length][0], BODY_PTS[n % BODY_PTS.length][1])); }
  // the throwing hand: the upper hand on the facing side
  function frontHand(S, tl) { const W = wardenState(S, tl); return wardenRigPt(W, (r) => r.arms[W.q.mw < 0.5 ? 'UR' : 'UL'].h); }

  // Sunfire Orbs volley: release at tR from the boss's front hand.
  function orbVolley(S, tR, targets, tf, opts) {
    opts = opts || {};
    const L = S.L, g = L.h * 0.85, p0 = frontHand(S, tR);
    targets.forEach((tx, j) => {
      const p1 = { x: tx, y: L.G(tx) }, path = lob({ x: p0.x, y: p0.y }, p1, tf + j * 0.12, g), T1 = tf + j * 0.12, seed = tR * 10 + j;
      fx(S, tR + T1 - 1.5, 1.5, 'marker', (ctx, a) => markerCircle(ctx, S, tx, L.G(tx), L.u * 1.15, a / 1.5));
      fx(S, tR, T1, 'front', (ctx, a) => { const p = path(a); ctx.save(); ctx.translate(p.x, p.y); sunOrbFlight(ctx, L.u * 0.32, S.tl * 3 + j, S.reduced ? 0.45 : 1, p.ang); ctx.restore(); });
      fx(S, tR + T1, 2.6, 'ground', (ctx, a) => flamePatch(ctx, S, tx, a, 2.6, seed));
      fx(S, tR + T1, 0.6, 'front', (ctx, a) => groundBurst(ctx, S, tx, L.G(tx), a, L.u * 0.95, '255,170,70'));
      S.shakes.push({ t: tR + T1, amp: L.u * 0.05 });
      // a tank standing in the blast takes the hit
      S.tanks.forEach((tk, ti) => { if (Math.abs(tankX(S, ti, tR + T1) - tx) < L.u * 0.75) { tk.hops.push({ t: tR + T1, amp: 0.4 }); S.dmg.push({ t: tR + T1, ti, v: 18 }); } });
    });
    if (opts.tag !== false) S.tags.push({ t0: tR - 1.2, t1: tR + 0.7, text: 'SUNFIRE ORBS' });
  }
  function tagPos(S, tg, tl) {
    if (tg.at) return tg.at(tl);
    if (S.bossAt) { const s2 = wardenState(S, tl); return wardenPoint(s2.x, s2.gy, s2.H, s2.q, 0, -146); }
    return { x: S.L.w / 2, y: S.L.h * 0.15 };
  }
  // Attack names and summons go to the roster's shared top-right callout (drawn with the
  // corner tag in phaseTag); 'PULLS TANKS AND SHELLS IN' stays beside the Black Sun it describes.
  const KIT_CALL = {
    'SUNFIRE ORBS': ['each orb leaves flames burning'], 'TEMPLE STOMP': ['stone columns roll out along the red strips'],
    'CORONA FLARE': ['flares come down on both flanks'], 'TEMPLE SENTINELS': ['shoot them for supply crates', 1],
    'SHADOW METEORS': ['move off the red circles'], 'SUN DART': ['thrown from its spear'],
    'BLACK SUN': ['drags tanks and shells in, then bursts'], 'RISES FROM A GOLD GLYPH': ['a Temple Sentinel arrives', 1],
  };
  function drawTags(ctx, S, tl) {
    if (!S.labels) return;
    S.kitCalls = [];
    for (const tg of S.tags) {
      const a0 = wrapT(tl - tg.t0, S.T), len = tg.t1 - tg.t0; if (a0 > len) continue;
      const a = sm(a0 / 0.2) * (1 - sm((a0 - len + 0.3) / 0.3));
      if (window.WB_KIT && KIT_CALL[tg.text]) { S.kitCalls.push({ text: tg.text, sub: KIT_CALL[tg.text][0], a, kind: KIT_CALL[tg.text][1] ? 'info' : 'attack' }); continue; }
      const W = tagPos(S, tg, tl);
      tag(ctx, S, tg.text, W.x, W.y, a, tg.col);
    }
  }
  function drawWarden(ctx, S, tl) {
    const W = wardenState(S, tl);
    W.q.hit = bossHit(S, tl);
    drawWardenFigure(ctx, W.x, W.gy, W.H, W.q);
    return W;
  }
  // REVISION 2 framing: the bigger Warden never leaves the top of the frame. A flying phase's height
  // (its highest point = top x H) is scaled down only as far as needed for the halo and raised arms
  // (ext x H above the feet: the most measured over every pose of the loop, incl. the near swing of
  // the figure-eight, + ~1%) to clear a small top margin anywhere along its path [x0, x1]. The flight
  // keeps its shape (the same figure-eight, dips and climbs), only lower.
  function altFit(L, H, x0, x1, top, ext) {
    let gy = Infinity;
    for (let i = 0; i <= 12; i++) gy = Math.min(gy, L.G(lerp(x0, x1, i / 12)));
    return clamp((gy - L.h * 0.035 - ext * H) / (top * H), 0, 1);
  }
  // ---------------------------------------------------------------------- P1 AWAKENING
  function buildP1(S) {
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 12; S.phase = 1; S.hp = 0.86;
    addTanks(S, [0.065, 0.145, 0.225, 0.775, 0.855, 0.935]);
    const xL = cx - 0.045 * w, xR = cx + 0.045 * w;
    S.bossAt = (t) => {
      let x = xL;
      if (t < 0.2) x = xL; else if (t < 2.0) x = lerp(xL, xR, sm(ramp(t, 0.2, 2.0))); else if (t < 6.9) x = xR; else if (t < 8.7) x = lerp(xR, xL, sm(ramp(t, 6.9, 8.7))); else x = xL;
      const fAt = (u) => 1 - 2 * (sm(ramp(wrapT(u, 12), 6.2, 7.0)) - sm(ramp(wrapT(u, 12), 11.2, 11.95)));
      const f = fAt(t), ts = t >= 6.2 && t <= 7.0 ? (t - 6.2) / 0.8 : t >= 11.2 && t <= 11.95 ? (t - 11.2) / 0.75 : undefined;
      const walk = bump(t, 0.12, 0.3, 1.85, 2.05) + bump(t, 6.82, 7.0, 8.55, 8.75);
      return {
        x, face: f, headFace: fAt(t + 0.16), turnStep: ts, alt: 0,
        pose: {
          walk, phi: t * TAU * 1.12, walkDir: t < 4 ? 1 : -1,
          charge: bump(t, 1.95, 2.25, 2.92, 3.05) + bump(t, 8.85, 9.15, 9.82, 9.95),
          orb: (t < 3.05 ? ramp(t, 2.0, 2.95) : 0) + (t > 8.8 && t < 9.95 ? ramp(t, 8.9, 9.85) : 0),
          throw: bump(t, 2.98, 3.06, 3.35, 3.8) + bump(t, 9.88, 9.96, 10.25, 10.7),
          stomp: bump(t, 4.4, 5.15, 5.52, 5.6), slam: bump(t, 5.58, 5.62, 5.75, 6.15),
          blaze: bump(t, 2.0, 2.9, 3.05, 3.5) * 0.6 + bump(t, 8.9, 9.8, 9.95, 10.4) * 0.6,
        },
      };
    };
    // the boss's attacks
    drive(S, 3, 3.45, 7.4, -0.046 * w, 0.6);      // dodges its marker (toward the boss), rolls back later
    drive(S, 2, 10.35, 12.9, 0.046 * w, 0.6);
    orbVolley(S, 3.05, [L.w * 0.775, L.w * 0.815, L.w * 0.935], 1.5);
    orbVolley(S, 9.95, [L.w * 0.225, L.w * 0.185, L.w * 0.065], 1.5);
    // Temple Stomp at 5.6 from xR
    const tS = 5.6, zones = [[xR - 0.055 * w, 0.30 * w, -1], [xR + 0.055 * w, 0.70 * w, 1]];
    for (const [a, b, dir] of zones) {
      fx(S, tS - 1.5, 1.5, 'marker', (ctx, k) => markerStrip(ctx, S, a, b, k / 1.5, dir));
      fx(S, tS, 1.1, 'front', (ctx, age) => stoneWave(ctx, S, a, dir, b, age, palette(0, 0, 0, 'sun')));
    }
    fx(S, tS, 0.8, 'front', (ctx, a) => { for (let i = 0; i < 6; i++) puff(ctx, xR + (i - 2.5) * L.u * 0.6, L.G(xR) - L.u * 0.2 - a * L.u * 0.6, L.u * (0.3 + a * 0.5), i, '130,120,104', (1 - a / 0.8) * 0.8); });
    S.shakes.push({ t: tS, amp: L.u * 0.22 });
    S.tags.push({ t0: 4.1, t1: 6.2, text: 'TEMPLE STOMP' });
    // footfall dust while it walks
    for (let k = 0; k < 2; k++) {
      const a0 = k ? 6.9 : 0.2, a1 = k ? 8.7 : 2.0;
      for (let t = a0 + 0.22; t < a1; t += 0.446) fx(S, t, 0.6, 'front', (ctx, a) => { const x = S.bossAt(t).x; for (let i = 0; i < 3; i++) puff(ctx, x + (i - 1) * L.u * 0.8, L.G(x) - L.u * 0.1 - a * L.u * 0.4, L.u * (0.18 + a * 0.3), i + t, '120,112,98', (1 - a / 0.6) * 0.6); });
    }
    // player fire: every tank on its 5 s cooldown (twice a loop, 6 s apart)
    const plan = [[0, 0.4, 0], [3, 0.9, 0], [1, 1.4, 1], [4, 1.9, 0], [2, 2.4, 0], [5, 2.9, 1], [0, 6.4, 0], [3, 6.9, 0], [1, 7.4, 0], [4, 7.9, 1], [2, 8.4, 0], [5, 8.9, 0]];
    plan.forEach(([ti, t0, weak], n) => shot(S, ti, t0, bossTarget(S, weak, n), { weak }));
    S.weak = { t0: 0.0, t1: 2.8, at: (t) => corePt(S, t) };
  }

  // ---------------------------------------------------------------------- P2 ASCENSION
  function sentinelTrack(S, o) {
    // o: { x0, x1, face, tRise, tW0, tW1, tUp, tThrow, tDie }
    return (t) => {
      if (t < o.tRise - 0.6 || t > o.tDie + 1.05) return null;
      const x = lerp(o.x0, o.x1, sm(ramp(t, o.tW0, o.tW1)));
      return {
        x, face: o.face, rise: ramp(t, o.tRise, o.tRise + 1.0),
        walk: bump(t, o.tW0 - 0.1, o.tW0 + 0.1, o.tW1 - 0.1, o.tW1 + 0.1),
        spearUp: bump(t, o.tUp, o.tThrow - 0.12, o.tThrow + 0.05, o.tThrow + 0.5), spearThrow: ramp(t, o.tThrow - 0.12, o.tThrow),
        crumble: t >= o.tDie ? t - o.tDie : -1,
      };
    };
  }
  function drawSentinels(ctx, S, tl) {
    for (const sn of S.sentinels) {
      const st = sn.at(tl); if (!st) continue;
      const Hs = MINION_X * S.L.u * (sn.scale || 1), gy = S.L.G(st.x);
      // summoning glyph circle on the ground
      if (st.rise < 1 && st.crumble < 0) {
        const k = st.rise, a = sm(ramp(tl, sn.o.tRise - 0.6, sn.o.tRise)) * (1 - sm((k - 0.7) / 0.3));
        glow(ctx, st.x, gy, Hs * 1.2, '255,196,90', 0.45 * a, 0.25);
        ctx.save(); ctx.strokeStyle = 'rgba(255,206,104,' + (0.9 * a).toFixed(3) + ')'; ctx.lineWidth = Math.max(1.5, S.L.u * 0.06);
        ctx.beginPath(); ngonPath(ctx, st.x, gy, Hs * 0.62, 32, 0, Hs * 0.12); ctx.stroke();
        ctx.beginPath(); for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU + tl; ctx.moveTo(st.x + Math.cos(an) * Hs * 0.42, gy + Math.sin(an) * Hs * 0.08); ctx.lineTo(st.x + Math.cos(an) * Hs * 0.62, gy + Math.sin(an) * Hs * 0.12); } ctx.stroke();
        ctx.restore();
        lightColumn(ctx, st.x, gy - Hs * 1.5, gy, Hs * 0.16, Hs * 0.5, '255,200,100', 0.55 * a);
        for (let i = 0; i < 6; i++) { const kk = c01(k * 1.3 - i * 0.04); ctx.fillStyle = i % 2 ? '#7c867b' : '#5c665e'; ctx.globalAlpha = 1 - kk; const sz = Hs * (0.05 + hash(i) * 0.04); ctx.fillRect(st.x + (i - 2.5) * Hs * 0.1 + (i - 2.5) * kk * Hs * 0.25 - sz / 2, gy - Math.sin(kk * Math.PI) * Hs * 0.45 - sz, sz, sz); ctx.globalAlpha = 1; }
      }
      const q = sentinelQ({ t: tl, face: st.face, act: 'idle', reduced: S.reduced, phase: S.phase });
      q.walk = st.walk; q.spearUp = st.spearUp; q.spearThrow = st.spearThrow; q.rise = st.rise; q.crumble = st.crumble; q.night = S.phase === 3 ? 1 : 0;
      if (st.crumble >= 0 && st.crumble < 0.6) glow(ctx, st.x, gy - Hs * 0.45, Hs * 0.9, '255,190,80', (S.reduced ? 0.25 : 0.42) * (1 - st.crumble / 0.6));
      drawSentinelFigure(ctx, st.x, gy, Hs, q);
      if (st.crumble >= 0) {                               // gold dust where it fell
        const k = st.crumble;
        for (let i = 0; i < 10; i++) { const kk = c01(k * 1.2); ctx.fillStyle = 'rgba(255,214,120,' + (0.9 * (1 - kk)).toFixed(3) + ')'; ctx.fillRect(st.x + (hash(i) - 0.5) * Hs * 0.9 * (0.4 + kk), gy - Hs * (0.2 + hash(i + 4) * 0.6) - kk * Hs * 0.4, 1.6, 1.6); }
      }
    }
  }
  function sentinelSpear(S, sn, t) {
    const st = sn.at(t), Hs = MINION_X * S.L.u * (sn.scale || 1), k = Hs / 100;
    const q = sentinelQ({ t, face: st.face, act: 'idle', reduced: S.reduced }); q.walk = st.walk; q.spearUp = st.spearUp; q.spearThrow = st.spearThrow; q.altU = 0;
    return figPt(st.x, S.L.G(st.x), k, spearTip(sentinelRig(q)));
  }
  function sentinelBody(S, sn, t) { const st = sn.at(t) || sn.at(sn.o.tDie - 0.01); const Hs = MINION_X * S.L.u * (sn.scale || 1); return { x: st.x, y: S.L.G(st.x) - Hs * 0.42 }; }
  // The crate a fallen Sentinel drops: it pops out, floats down on its chute (when the
  // frame has room for the chute; in a close-up it just hops out), waits, is collected.
  function crateLand(S, x) { const L = S.L, popH = Math.min(L.u * 2.6, L.G(x) - L.h * 0.04 - L.r * 6); return popH > L.r * 2.2 ? 1.85 : 0.9; }
  function crate(S, x, tPop, tPick, from) {
    const L = S.L, gy = L.G(x), dur = tPick - tPop + 0.9;
    const popH = Math.min(L.u * 2.6, gy - L.h * 0.04 - L.r * 6), chuted = popH > L.r * 2.2, hop = chuted ? popH : Math.max(L.r * 0.8, Math.min(L.r * 1.4, gy - from.y));
    S.cratePops.push({ t: tPick, x, y: gy - L.r * 2.1 - Math.min(L.u, L.h * 0.1) * 0.6 });
    fx(S, tPop, dur, 'back', (ctx, a) => {
      const pickA = a - (tPick - tPop);
      let y = gy, chute = 0;
      if (a < 0.35) { y = lerp(from.y, gy - hop, eo(a / 0.35)); }
      else if (chuted && a < 1.85) { const k = (a - 0.35) / 1.5; y = lerp(gy - hop, gy, k); chute = sm(k / 0.15) * (1 - sm((k - 0.92) / 0.08)); }
      else if (!chuted && a < 0.9) { const k = (a - 0.35) / 0.55; y = lerp(gy - hop, gy, k * k); }            // a gentle hop out (close-up)
      else if (!chuted && a < 1.2) { y = gy - Math.sin(((a - 0.9) / 0.3) * Math.PI) * L.r * (S.reduced ? 0 : 0.1); }
      const alpha = pickA > 0 ? 1 - c01(pickA / 0.25) : 1;
      if (a < 0.6) glow(ctx, x, y - L.r, L.u * 1.6, '255,214,120', 0.6 * (1 - a / 0.6));
      crateArt(ctx, x, y, L.r, chute, alpha, 0.3 + 0.7 * eo(a / 0.3));    // grows out of the rubble
      if (pickA > 0) goldBurst(ctx, S, x, gy - L.r * 1.6, pickA, L.u * 0.4);   // its '+2 SPECIALS' pop is in the laid-out list
      else if (a > (chuted ? 1.85 : 1.2) && S.labels) { const ga = sm((a - (chuted ? 1.85 : 1.2)) / 0.3); sparkle(ctx, x + L.r * 0.9, gy - L.r * 2.1, L.u * 0.35 * (0.6 + 0.4 * Math.sin(S.tl * 5)), 0.8 * ga); }
    });
  }
  function buildP2(S) {
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 12; S.phase = 2; S.hp = 0.5;
    addTanks(S, [0.065, 0.145, 0.225, 0.775, 0.855, 0.935], [1, 1, 1, 1, 0.38, 1]);
    const H = BOSS_S * L.u * SIZE_MUL[S.size], om = TAU / S.T;
    const kA = altFit(L, H, cx - 0.13 * w, cx + 0.13 * w, 0.71, 1.47);
    S.altK = kA;
    S.bossAt = (t) => {
      const c = Math.cos(om * t), fAt = (u) => clamp(Math.cos(om * u) * 3.2, -1, 1);
      return {
        x: cx + 0.13 * w * Math.sin(om * t), face: fAt(t), headFace: fAt(t + 0.18), lean: 0.06 * c, tilt: 0.05,
        oz: 56 * Math.sin(2 * om * t),                   // the figure-eight swings toward the camera and away
        alt: kA * H * (0.6 - 0.11 * Math.sin(2 * om * t)),     // (dipping as it comes near, climbing as it goes far)
        pose: {
          hover: 1,
          spread: bump(t, 1.3, 2.0, 2.6, 3.0) + bump(t, 8.3, 9.0, 9.6, 10.0),
          blaze: bump(t, 1.3, 2.4, 2.65, 3.3) + bump(t, 8.3, 9.4, 9.65, 10.3),
          raise: bump(t, 3.7, 4.1, 5.0, 5.4) * 0.8,
        },
      };
    };
    // Corona Flare: a ring of flares from the halo; red strips where each will land.
    const coronaAt = (tR, seed) => {
      const Wst = wardenState(S, tR), c = wardenPoint(Wst.x, Wst.gy, Wst.H, Wst.q, 0, -88);
      const g = L.h * 1.25, v0 = L.h * 0.95;
      for (let j = 0; j < 10; j++) {
        const an = -Math.PI / 2 + (j / 10) * TAU + 0.31;
        let x = c.x, y = c.y, vx = Math.cos(an) * v0, vy = Math.sin(an) * v0, tt = 0;
        const pts = [[x, y]];
        const dt = 1 / 90;
        while (tt < 3) { tt += dt; vy += g * dt; x += vx * dt; y += vy * dt; pts.push([x, y]); if (y >= L.G(x)) break; if (x < -60 || x > w + 60) { tt = 99; break; } }
        if (tt > 3) continue;
        const land = { x, y: L.G(x) }, T1 = pts.length * dt;
        const posAt = (a) => { const f = clamp(a / dt, 0, pts.length - 1), i = Math.floor(f), k = f - i, A = pts[i], B = pts[Math.min(pts.length - 1, i + 1)]; return { x: lerp(A[0], B[0], k), y: lerp(A[1], B[1], k), ang: Math.atan2(B[1] - A[1], B[0] - A[0]) }; };
        fx(S, tR + T1 - 1.5, 1.5, 'marker', (ctx, a) => markerStrip(ctx, S, land.x - L.u * 0.8, land.x + L.u * 0.8, a / 1.5, land.x < cx ? -1 : 1));
        fx(S, tR, T1, 'front', (ctx, a) => { const p = posAt(a); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); flareArt(ctx, L.u * 0.26); ctx.restore(); });
        fx(S, tR + T1, 0.7, 'front', (ctx, a) => groundBurst(ctx, S, land.x, land.y, a, L.u * 0.55, '255,200,110'));
        fx(S, tR + T1, 0.8, 'ground', (ctx, a) => flamePatch(ctx, S, land.x, a * 0.9, 0.8, seed + j * 3));
        S.tanks.forEach((tk, ti) => { if (Math.abs(tankX(S, ti, tR + T1) - land.x) < L.u * 0.7) { tk.hops.push({ t: tR + T1, amp: 0.3 }); S.dmg.push({ t: tR + T1, ti, v: 10 }); } });
      }
      fx(S, tR, 0.5, 'front', (ctx, a) => { glow(ctx, c.x, c.y, L.u * 3.4, '255,200,110', (S.reduced ? 0.2 : 0.38) * (1 - a / 0.5)); });
      S.tags.push({ t0: tR - 1.3, t1: tR + 0.6, text: 'CORONA FLARE' });
    };
    coronaAt(2.6, 31); coronaAt(9.6, 77);
    // Temple Sentinels
    const A = { x0: 0.36 * w, x1: 0.31 * w, face: -1, tRise: 4.4, tW0: 5.4, tW1: 7.0, tUp: 7.05, tThrow: 7.55, tDie: 0 };
    const B = { x0: 0.64 * w, x1: 0.69 * w, face: 1, tRise: 4.4, tW0: 5.4, tW1: 7.0, tUp: 7.5, tThrow: 8.05, tDie: 0 };
    const sA = { o: A, at: null }, sB = { o: B, at: null };
    A.tDie = 99; B.tDie = 99; sA.at = sentinelTrack(S, A); sB.at = sentinelTrack(S, B);
    S.sentinels.push(sA, sB);
    S.tags.push({ t0: 3.9, t1: 5.7, text: 'TEMPLE SENTINELS' });
    // the player shots (two per tank per loop, >= 5 s apart, wrap included)
    const plan = [[0, 0.5, 0], [5, 1.3, 1], [1, 2.0, 0], [2, 3.0, 0], [3, 3.6, 1], [4, 4.1, 0], [0, 6.5, 1], [5, 7.3, 0], [2, 9.6, 0], [3, 10.2, 0]];
    plan.forEach(([ti, t0, weak], n) => shot(S, ti, t0, bossTarget(S, weak, n + 2), { weak }));
    const sh1 = shot(S, 1, 8.0, (t) => sentinelBody(S, sA, t), { kind: 'minion' });
    A.tDie = sh1.t0 + sh1.tf; sA.at = sentinelTrack(S, A);
    const sh4 = shot(S, 4, 9.1, (t) => sentinelBody(S, sB, t), { kind: 'minion' });
    B.tDie = sh4.t0 + sh4.tf; sB.at = sentinelTrack(S, B);
    // sun darts thrown by the sentinels
    for (const [sn, ti] of [[sA, 2], [sB, 3]]) {
      const tT = sn.o.tThrow, p0 = sentinelSpear(S, sn, tT), st = tankState(S, ti, tT + 0.5), p1 = { x: st.x, y: st.gy - S.L.r * 0.8 };
      const path = lob(p0, p1, 0.5, L.h * 0.4);
      fx(S, tT, 0.5, 'front', (ctx, a) => { const p = path(a); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); sunDartArt(ctx, L.u * 0.22); ctx.restore(); });
      fx(S, tT + 0.5, 0.7, 'front', (ctx, a) => shellBlast(ctx, S, p1.x, p1.y, a, ti * 5, false));
      S.tanks[ti].hops.push({ t: tT + 0.5, amp: 0.25 }); S.dmg.push({ t: tT + 0.5, ti, v: 8 });
    }
    // crates: each fallen sentinel drops one; the nearest tank drives over for it
    const crateFor = (sn, ti, tPickIn) => {
      const x = sentinelBody(S, sn, sn.o.tDie - 0.01).x, tPop = sn.o.tDie + 0.15, landT = tPop + crateLand(S, x);
      const tk = S.tanks[ti], reach = L.r * (1.35 + 1.0);
      const need = (x - tk.x0) * (tk.face) - reach;
      const tGo = landT + 0.05, tArr = tGo + 0.55, tPick = Math.max(tPickIn || 0, tArr);
      if (need > 0) drive(S, ti, tGo, tPick + 0.45, need * tk.face, 0.55);
      crate(S, x, tPop, tPick, sentinelBody(S, sn, sn.o.tDie - 0.01));
    };
    crateFor(sA, 2);
    crateFor(sB, 3);
    S.weak = { t0: 0.0, t1: 2.6, at: (t) => corePt(S, t) };
  }

  // ---------------------------------------------------------------------- P3 TOTALITY
  function buildP3(S) {
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 10; S.phase = 3; S.hp = 0.2; S.dark = 0.62;
    addTanks(S, [0.065, 0.145, 0.225, 0.775, 0.855, 0.935], [1, 1, 1, 1, 0.34, 1]);
    const H = BOSS_S * L.u * SIZE_MUL[S.size], om = TAU / S.T;
    const kA = altFit(L, H, cx - 0.05 * w, cx + 0.05 * w, 0.39, 1.58);
    S.altK = kA;
    S.bossAt = (t) => ({
      x: cx + 0.05 * w * Math.sin(om * t), face: clamp(Math.cos(om * t) * 3.2, -1, 1), headFace: clamp(Math.cos(om * (t + 0.18)) * 3.2, -1, 1), lean: 0.03 * Math.cos(om * t),
      oz: 30 * Math.sin(2 * om * t),
      alt: kA * H * (0.34 + 0.05 * Math.sin(2 * om * t)),
      pose: {
        hover: 1, raise: 1 - bump(t, 4.0, 4.3, 5.3, 5.7),
        charge: bump(t, 4.3, 4.5, 4.85, 4.95), orb: t > 4.25 && t < 4.95 ? ramp(t, 4.3, 4.9) : 0,
        throw: bump(t, 4.9, 4.96, 5.25, 5.6), blaze: 0.7,
      },
    });
    // Shadow Meteors: one every 1.1 s, a red circle 1.5 s before each.
    const tg = [[0, 0.03], [5, 0], [1, 0], [4, 0.0], [2, 0.045], [3, 0], [0, 0.05], [5, -0.03], [1, 0.04]];
    drive(S, 1, 1.55, 4.1, 0.04 * w, 0.6);              // dodges meteor #3
    drive(S, 3, 4.85, 8.2, -0.04 * w, 0.6);             // dodges meteor #6
    tg.forEach(([ti, off], k) => {
      const tI = 0.7 + k * 1.1, x = S.tanks[ti].x0 + off * w, gy = L.G(x), R = L.u * 1.35, seed = 50 + k * 9;
      const side = hash(seed) > 0.5 ? 1 : -1, sx = x + side * L.h * 0.32, sy = -L.h * 0.12, fall = 0.8;
      fx(S, tI - 1.5, 1.5, 'marker', (ctx, a) => markerCircle(ctx, S, x, gy, R, a / 1.5, true));
      // each meteor falls out of the eclipse, far behind the arena: it grows with perspective as it nears
      fx(S, tI - fall, fall, 'front', (ctx, a) => { const k2 = Math.pow(a / fall, 1.5); ctx.save(); ctx.translate(lerp(sx, x, k2), lerp(sy, gy, k2)); meteorArt(ctx, L.u * 0.38 * lerp(0.42, 1, k2), S.tl + k, S.reduced ? 0.45 : 1, Math.atan2(gy - sy, x - sx)); ctx.restore(); });
      fx(S, tI, 1.6, 'front', (ctx, a) => meteorBlast(ctx, S, x, gy, a, R, seed));
      fx(S, tI, 2.4, 'ground', (ctx, a) => { const e = 1 - a / 2.4; glow(ctx, x, gy, R * 1.2, '160,100,255', 0.45 * e, 0.3); ctx.fillStyle = 'rgba(14,8,20,' + (0.5 * e).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(x, gy + 1, R * 0.8, L.u * 0.12, 0, 0, TAU); ctx.fill(); });
      S.shakes.push({ t: tI, amp: L.u * 0.14 });
      S.tanks.forEach((tk, j) => { if (Math.abs(tankX(S, j, tI) - x) < L.u * 1.0) { tk.hops.push({ t: tI, amp: 0.5 }); S.dmg.push({ t: tI, ti: j, v: 22 }); } });
    });
    S.tags.push({ t0: 0.2, t1: 2.2, text: 'SHADOW METEORS', col: '#c9a6ff' });
    // quicker Sunfire Orbs (1.2 s flight)
    const tR = 4.95, fside = clamp(Math.cos(om * tR) * 4, -1, 1) >= 0 ? 1 : -1;
    const tgts = fside > 0 ? [tankX(S, 3, tR + 1.2), tankX(S, 4, tR + 1.2)] : [tankX(S, 2, tR + 1.2), tankX(S, 1, tR + 1.2)];
    orbVolley(S, tR, tgts, 1.2);
    const plan = [[0, 0.4, 0], [1, 1.2, 1], [2, 2.0, 0], [3, 2.8, 0], [4, 3.6, 1], [5, 4.4, 0], [0, 5.4, 0], [1, 6.2, 0], [2, 7.0, 1], [3, 7.8, 1], [4, 8.6, 0], [5, 9.4, 1]];
    plan.forEach(([ti, t0, weak], n) => shot(S, ti, t0, bossTarget(S, weak, n + 4), { weak }));
    S.weak = { t0: 0.0, t1: 2.4, at: (t) => corePt(S, t) };
  }

  // ---------------------------------------------------------------------- MINION close-up
  function buildMinion(S) {
    const L = S.L, w = L.w;
    S.T = 10; S.phase = 2;
    addTanks(S, [0.74]);
    const Hs = MINION_X * L.u, sn = { o: { x0: 0.18 * w, x1: 0.36 * w, face: 1, tRise: 0.4, tW0: 1.5, tW1: 3.6, tUp: 3.7, tThrow: 4.3, tDie: 99 }, at: null, scale: 1 };
    sn.at = sentinelTrack(S, sn.o); S.sentinels.push(sn);
    const tk = S.tanks[0];
    // dart at the tank
    const tT = sn.o.tThrow, p0 = sentinelSpear(S, sn, tT), st = tankState(S, 0, tT + 0.55), p1 = { x: st.x - L.r * 0.9, y: st.gy - L.r * 0.8 };
    const path = lob(p0, p1, 0.55, L.h * 0.3);
    fx(S, tT, 0.55, 'front', (ctx, a) => { const p = path(a); ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); sunDartArt(ctx, L.u * 0.22); ctx.restore(); });
    fx(S, tT + 0.55, 0.8, 'front', (ctx, a) => shellBlast(ctx, S, p1.x, p1.y, a, 3, false));
    tk.hops.push({ t: tT + 0.55, amp: 0.18 }); S.dmg.push({ t: tT + 0.55, ti: 0, v: 8 });
    const sh = shot(S, 0, 5.3, (t) => sentinelBody(S, sn, t), { kind: 'minion', g: 0.9 });
    sn.o.tDie = sh.t0 + sh.tf; sn.at = sentinelTrack(S, sn.o);
    const x = sentinelBody(S, sn, sn.o.tDie - 0.01).x, tPop = sn.o.tDie + 0.15, landT = tPop + crateLand(S, x);
    const reach = L.r * 2.35, need = (tk.x0 - x) - reach;
    const tGo = landT + 0.1, tArr = tGo + 1.3;                // an unhurried drive: the close-up tank is big
    if (need > 0) drive(S, 0, tGo, tArr + 0.55, -need, 1.3, 1.3);
    crate(S, x, tPop, tArr, sentinelBody(S, sn, sn.o.tDie - 0.01));
    S.tags.push({ t0: 0.3, t1: 1.9, text: 'RISES FROM A GOLD GLYPH', at: (t) => ({ x: sn.at(Math.max(t, 0.5)).x, y: L.G(sn.o.x0) - Hs * 1.6 }) });
    S.tags.push({ t0: 3.6, t1: 4.9, text: 'SUN DART', at: () => ({ x: sn.o.x1, y: L.G(sn.o.x1) - Hs * 1.55 }) });
  }

  // =================================================================================
  // ECLIPSE TITAN (mega) -- the Warden itself, ascended: the same rig at about 2x size S with six
  // arms, wearing its relics, floating on temple tiers before a burning eclipse ring.
  // =================================================================================
  const TITAN_CROWN = 118;                                           // feet to the crown's top tier, rig units
  const titanRigH = (u) => (MEGA_X * u * 100) / TITAN_CROWN;         // feet-to-crown = 8.0 tank heights (2x size S)
  const L_TO_TITAN = (MEGA_X / BOSS_S) * 100 / TITAN_CROWN / SIZE_MUL.L;   // rig scale from size L to the Titan
  const WORN_ALL = { armL: 1, armR: 1, pauldL: 1, pauldR: 1, chest: 1, chakL: 1, chakR: 1, arc0: 1, arc1: 1, arc2: 1, arc3: 1, crown: 1, visor: 1 };
  function titanQ(s, H) {
    const t = num(s.t, 0), mo = s.reduced ? 0.45 : 1;
    let pose = s.pose;
    if (!pose) {
      if (s.act === 'attack') { const c = wrapT(t, 3.4); pose = { charge: bump(c, 0, 0.4, 1.7, 1.9), orb: c < 1.9 ? ramp(c, 0.1, 1.7) : 0, launch: bump(c, 1.8, 1.95, 2.3, 2.9) }; }
      else pose = {};
    }
    pose = Object.assign({ hover: 1, blaze: 0.4 + 0.6 * c01(num(pose.charge, 0)) }, pose);
    const q = makeQ({ t, face: num(s.face, 0.3), headFace: s.headFace, turnStep: s.turnStep, phase: 3, hp: s.hp, reduced: s.reduced, pose, titan: true, eclipse: 1,
      alt: s.alt != null ? s.alt : 0.16 * H + Math.sin(t * 1.2 * mo) * 0.015 * H, hit: s.hit, lean: s.lean }, H);
    q.suit = s.suit || WORN_ALL;
    q.ringSpin = -t * 0.12 * mo; q.ringFire = s.ringFire != null ? s.ringFire : 1; q.tiers = s.tiers != null ? s.tiers : 1;
    q.expose = 0.6; q.black = c01(num(pose.orb, 0));
    return q;
  }
  // the Black Sun forming over the crown between the top hands
  function blackSunItem(rig, q, k) {
    if (k <= 0.02) return;
    const a = rig.arms.UL.h, b = rig.arms.UR.h, p3 = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 9 * rig.s3, (a[2] + b[2]) / 2 + 4], c = camOf(p3);
    rItem(c[2] + 4, (ctx) => { const p = scr(c); ctx.translate(p[0], p[1]); blackSunArt(ctx, 13 * K * rig.s3 * k, q.t, q.mo, k); });
  }
  function drawTitanFigure(ctx, x, gy, H, q, opt) {
    opt = Object.assign({}, opt);
    const userExtra = opt.extra;
    if (opt.night == null) opt.night = 0.5;
    opt.extra = (rig, P, q2) => {
      addSuit(rig, q, P, q.suit);
      ringFire(rig, q, q.ringFire);
      addTiers(rig, q, q.tiers, opt.tierClip);
      blackSunItem(rig, q, q.black);
      if (userExtra) userExtra(rig, P, q2);
    };
    return drawWardenFigure(ctx, x, gy, H, q, opt);
  }

  // =================================================================================
  // FUSION -- "THE WARDEN ASCENDS": 6.0 s, a PURE function of t (every player sees the same frame)
  // =================================================================================
  // STORYBOARD  (beat | time | what moves where, through what depth | why)
  //  1 THE CALL      | 0.00-0.80 | Letterbox in (0-0.45 s). Firing stops: every tank lowers its barrel.
  //                    The Warden (size L) turns from its 3/4 fighting stance to face the camera (a yaw
  //                    turn, head first, feet stepping round), plants itself and lifts all four arms,
  //                    palms up; its eclipse closes to totality; a column of gold light climbs from its
  //                    core and glyph rings run out across the temple floor. Camera: a dolly in (to
  //                    about 1.3x) and an orbit of about 20 degrees begin. | The boss itself calls; the rings show where relics rise.
  //  2 SOCKETS       | 0.75-1.05 | The stone panels on both flanks slide back and swing out on 3D hinges,
  //                    two gold sockets glow. | The arms need a place; the viewer sees it first.
  //  3 GREAT ARMS    | 0.85-2.20 | Two great carved arms (basalt, gold bracers, open hands) burst up out of
  //                    the floor: the LEFT far behind the Warden (small, rising in the distance), the
  //                    RIGHT in front of it near the camera (big). Each tumbles (side faces, edge
  //                    thickness), swings on a 3D arc round the body (left passes behind it, right in
  //                    front of it), spins to line up and drives shoulder-first into its socket: L locks
  //                    1.95, R 2.20. The Warden spreads its lower arms, jolts toward each lock: clamp ring,
  //                    sparks, heat glow, steam. | Biggest pieces first, from opposite depths.
  //  4 PAULDRONS     | 1.75-2.82 | Two relic pauldrons drop out of the sky (L from high behind, R from high
  //                    in front), tumbling end over end, their shadows growing on the floor and sliding
  //                    over its body; they slam on (L 2.62, R 2.82): the shoulders dip, bolts, dust.
  //  5 BREASTPLATE   | 2.55-3.32 | Rises from below the camera (huge, near) showing its inner face, turns
  //                    180 degrees to face forward as it travels back in depth, clamps over the chest at
  //                    3.32; the Warden arches back to take it; the core flares through the gap.
  //  6 SUN CHAKRAMS  | 2.95-3.62 | The new weapon: two gold chakrams sail in from the far left and right,
  //                    spinning discs (ellipses opening and closing as they tilt); the lower hands catch
  //                    them (L 3.50, R 3.62).
  //  7 ECLIPSE RING  | 2.90-4.12 | Four basalt arcs rise from the floor BEHIND the Warden and spiral round
  //                    it in depth (in front of it, then behind), climbing to its head, and lock one by
  //                    one round the halo (3.76, 3.88, 4.00, 4.12).
  //  8 CROWN + MASK  | 3.70-4.40 | A pagoda crown descends from the eclipse overhead, spinning about its
  //                    vertical axis (front, side, back, side, front) and slowing to line up; the Warden
  //                    looks up; it seats at 4.32, the war-mask visor swings down, the eyes ignite.
  //  9 SURGE + GROW  | 4.40-5.40 | Every gold inlay lights in a wave from the core out, the ring catches
  //                    fire, one soft violet-gold pulse (never white), a shockwave rocks the tanks. It
  //                    grows from size L to the Titan (about 2x S) and lifts off the floor as temple tiers
  //                    rise to float beneath it. Camera: pulls back WITH the growth (REVISION 2), the
//                    orbit unwinds.
  // 10 REVEAL        | 5.40-6.00 | Six arms flare out, the chakrams spin, a Black Sun starts to form over the
  //                    crown; the name card (MEGA badge + ECLIPSE TITAN) slides in; the letterbox slides out.
  // REDUCED MOTION: same beats and timing; no shake, no pulse, no orbit or dolly; parts glide in on
  //   smooth arcs without tumbling; the growth SWITCHES INSTANTLY from the suited Warden to the Titan
//   at 4.875 s (owner, REVISION 2: no crossfade, the two sizes are never on screen together).
  // Every flight: a cubic Bezier from its start through two controls to its socket (tracked live),
  // eased; its spin decays to zero exactly at the lock (spin-to-align); a motion trail follows the 3D
  // path (a tapered ribbon sampled back in time, its width in perspective: it swells where the part
  // swept near the camera and thins behind the Warden); it casts a shadow on the floor and, when
  // close in front, on the Warden itself. The FIRING PAUSED label gives way to the name card.
  const FLY = [
    { id: 'armL', t0: 0.85, t1: 1.95, p0: [-175, 34, -150], c1: [-200, -150, -140], c2: [-120, -120, 10], spin: [1.25, 0.3, 0.5], piv: [-13, -2, 4], ease: 'lock', floor: true },
    { id: 'armR', t0: 1.05, t1: 2.20, p0: [125, 40, 235], c1: [160, -150, 235], c2: [95, -125, 95], spin: [-1.0, -0.4, 0.5], piv: [13, -2, 4], ease: 'lock', floor: true },
    { id: 'pauldL', t0: 1.75, t1: 2.62, p0: [-60, -330, -90], c1: [-80, -260, -70], c2: [-40, -150, -20], spin: [1.25, 0, 0.15], piv: [-30, -68, 0], ease: 'in' },
    { id: 'pauldR', t0: 1.95, t1: 2.82, p0: [70, -330, 80], c1: [90, -260, 70], c2: [40, -150, 20], spin: [-1.25, 0, -0.15], piv: [30, -68, 0], ease: 'in' },
    { id: 'chest', t0: 2.55, t1: 3.32, p0: [10, 95, 300], c1: [0, -30, 290], c2: [0, -85, 110], spin: [0.15, 0.5, 0], piv: [0, -62, 14], ease: 'lock' },
    { id: 'chakL', t0: 2.95, t1: 3.50, p0: [-360, -110, -60], c1: [-240, -150, 60], c2: [-110, -80, 70], spin: [0.2, 0, 5], piv: [0, 0, 0], ease: 'out', tilt: 1.1 },
    { id: 'chakR', t0: 3.05, t1: 3.62, p0: [360, -95, 50], c1: [240, -140, -50], c2: [110, -70, 70], spin: [-0.2, 0, -5], piv: [0, 0, 0], ease: 'out', tilt: -1.1 },
    { id: 'arc0', t0: 2.90, t1: 3.76, orbit: 0, piv: [33.2, 33.2, 0], floor: true },
    { id: 'arc1', t0: 3.02, t1: 3.88, orbit: 1, piv: [-33.2, 33.2, 0], floor: true },
    { id: 'arc2', t0: 3.14, t1: 4.00, orbit: 2, piv: [-33.2, -33.2, 0], floor: true },
    { id: 'arc3', t0: 3.26, t1: 4.12, orbit: 3, piv: [33.2, -33.2, 0], floor: true },
    { id: 'crown', t0: 3.70, t1: 4.32, p0: [0, -360, -20], c1: [0, -300, -10], c2: [0, -190, 0], spin: [0, 1.5, 0], piv: [0, -106, 0], ease: 'out' },
  ];
  const FLY_BY = {}; for (const F of FLY) FLY_BY[F.id] = F;
  const LOCKS = FLY.map((F) => F.t1);
  // 'lock': eased in and out, but still moving when it meets the socket (it drives home, it does not drift in)
  const EASE = { io: eio, in: (k) => k * k * (1.6 - 0.6 * k), out: eo, lock: (k) => lerp(sm(k), k, 0.4) };
  function bez3(p0, c1, c2, p3, u) {
    const a = (1 - u) * (1 - u) * (1 - u), b = 3 * (1 - u) * (1 - u) * u, c = 3 * (1 - u) * u * u, d = u * u * u;
    return [a * p0[0] + b * c1[0] + c * c2[0] + d * p3[0], a * p0[1] + b * c1[1] + c * c2[1] + d * p3[1], a * p0[2] + b * c1[2] + c * c2[2] + d * p3[2]];
  }
  // a flying relic's transform at time t (null = not yet out). sock = its socket transform now.
  function flyT(F, t, sock, red) {
    if (t < F.t0) return null;
    const u = c01((t - F.t0) / (F.t1 - F.t0));
    const dest = tP(sock, F.piv[0], F.piv[1], F.piv[2]);
    let pos, extra;
    if (F.orbit != null) {
      // ring arcs: rise from the floor behind the Warden and spiral round it in depth, climbing
      const e = red ? sm(u) : eio(u), th0 = -Math.PI / 2 + (F.orbit - 1.5) * 0.5, th = th0 + (red ? 0.5 : 1.25) * TAU * e;
      const r = (red ? 90 : 135) * (1 - e) * (1 - e * 0.15), y0 = 26;
      pos = [dest[0] + Math.cos(th) * r, lerp(y0, dest[1], eo(c01(u * 1.25))), dest[2] + Math.sin(th) * r];
      extra = red ? mY((1 - e) * 0.6) : mM(mY((th - th0 - 1.25 * TAU) * (1 - eo(u)) * 0.35 + (1 - eo(u)) * 1.2), mX((1 - eo(u)) * 0.9));
    } else {
      const e = red ? sm(u) : EASE[F.ease || 'io'](u);
      const p0 = F.p0, c1 = red ? [lerp(p0[0], dest[0], 0.33), lerp(p0[1], dest[1], 0.33) - 30, lerp(p0[2], dest[2], 0.33)] : F.c1, c2 = red ? [lerp(p0[0], dest[0], 0.7), lerp(p0[1], dest[1], 0.7) - 20, lerp(p0[2], dest[2], 0.7)] : F.c2;
      pos = bez3(p0, c1, c2, dest, e);
      const k = red ? (1 - sm(u)) * 0.25 : 1 - eo(u);                 // spin decays to zero at the lock
      const sp = F.spin;
      extra = mM(mM(mX(sp[0] * TAU * k), mY(sp[1] * TAU * k + (F.id === 'chest' && !red ? 0 : 0))), mZ(sp[2] * TAU * k));
      if (F.tilt) extra = mM(mX(F.tilt * (1 - eo(u))), extra);
    }
    // T = translate(pos) * R_sock * extra * translate(-piv): exactly the socket at u = 1
    const Rm = mM(sock.m, extra);
    const pv = mv(Rm, F.piv[0], F.piv[1], F.piv[2]);
    return { T: { m: Rm, p: [pos[0] - pv[0], pos[1] - pv[1], pos[2] - pv[2]] }, pos, u };
  }
  // the fusion timeline: pose, growth, suit, camera, tanks
  const pulseAt = (t, t0, d) => (t < t0 ? 0 : Math.exp(-(t - t0) / (d || 0.12)) * c01((t - t0) / 0.03));
  // (P9) the letterbox's slide at fusion time tf (0..1); the bars are round(0.11 h x this) px tall
  const letterAt = (tf) => sm(ramp(tf, 0, 0.45)) * (1 - sm(ramp(tf, 5.62, 6.0)));
  function fusionLetterbox(t) { return 1.1 * letterAt(clamp(num(t, 0), 0, FUSION_T)); }
  function fusionState(t, red) {
    const tf = clamp(t, 0, FUSION_T);
    const lockP = (id, d) => pulseAt(tf, FLY_BY[id].t1, d);
    const call = sm(ramp(tf, 0.12, 0.7)) * (1 - sm(ramp(tf, 4.45, 4.95)));
    const brace = Math.min(1, lockP('armL') + lockP('armR') + lockP('pauldL') * 1.3 + lockP('pauldR') * 1.3 + lockP('chest') + lockP('crown'));
    const catchW = bump(tf, 3.25, 3.48, 3.75, 4.1);
    const grow = red ? 0 : sm(ramp(tf, 4.45, 5.3));
    const growK = red ? 0 : (tf < 4.45 ? 0 : tf < 5.3 ? back(ramp(tf, 4.45, 5.3), 1.2) : 1);
    const face = lerp(0.6, 0, sm(ramp(tf, 0.0, 0.72))), headFace = lerp(0.6, 0, sm(ramp(tf + 0.16, 0.0, 0.72)));
    const titanW = sm(ramp(tf, 4.45, 5.1));
    const scale3 = red ? 1 : lerp(1, L_TO_TITAN, growK);
    const dollyIn = 1 + 0.2 * sm(ramp(tf, 0.15, 2.1)) + 0.1 * sm(ramp(tf, 2.1, 4.3));
    const pose = {
      call: call * (1 - titanW), brace: brace * (1 - titanW * 0.6), catch: catchW,
      blaze: c01(sm(ramp(tf, 0.1, 0.7)) * 0.9 + 0.3 * lockP('crown', 0.3)),
      bx: (-lockP('armL') + lockP('armR')) * 2.6 + (lockP('chakR') - lockP('chakL')) * 1.2,
      by: (lockP('pauldL') + lockP('pauldR')) * 2.4 + lockP('crown') * 1.6,
      bend: -0.11 * bump(tf, 2.85, 3.15, 3.32, 3.5) + 0.06 * lockP('chest'),
      nod: -0.24 * bump(tf, 3.62, 3.95, 4.26, 4.42) + 0.08 * lockP('crown', 0.18),
      panel: sm(ramp(tf, 0.75, 1.05)),
      titanW, reach: bump(tf, 5.1, 5.45, 7.5, 8),
      hover: sm(ramp(tf, 4.5, 5.2)),
      surge: red ? 0.6 * bump(tf, 4.3, 4.7, 4.8, 5.4) : bump(tf, 4.38, 4.48, 4.62, 5.3),
      orb: 0.45 * sm(ramp(tf, 5.45, 6.0)),
      scale3,
    };
    const worn = {};
    for (const F of FLY) worn[F.id] = tf >= F.t1 ? 1 : 0;
    worn.visor = sm(ramp(tf, 4.32, 4.44));
    return {
      tf, face, headFace, turnStep: tf < 0.72 ? tf / 0.72 : undefined, pose, worn, grow, growK,
      sixArms: tf >= FLY_BY.armL.t1,
      eclipse: lerp(0.74, 1, sm(ramp(tf, 0.15, 0.7))),
      ringFire: sm(ramp(tf, 4.1, 4.55)) * (1 + 0.5 * bump(tf, 4.38, 4.5, 4.7, 5.2)),
      tiers: sm(ramp(tf, 4.55, 5.35)),
      alt: lerp(0, 21, sm(ramp(tf, 4.5, 5.3))),
      phase: tf >= 4.4 ? 3 : 2,
      letter: letterAt(tf),
      // the camera: the same treatment as the other four fusions (a dolly in to about 1.3x and a real
      // orbit of about 20 degrees round the Warden, so its stone reads as solid while the relics lock on),
      // easing back to the mega view's framing for the reveal. REVISION 2: the pull-back runs WITH the
      // growth (dolly x growth stays ~1.3), so the bigger Titan never swells past the frame or under the
      // letterbox; the arena and the tanks shrink away round it instead.
      dolly: red ? 1 : Math.max(1, dollyIn / scale3),
      orbit: red ? 0 : -0.36 * sm(ramp(tf, 0.3, 2.6)) + 0.24 * sm(ramp(tf, 2.6, 4.3)) + 0.12 * sm(ramp(tf, 4.4, 5.8)),
      // the name card holds from 5.56 s, so the exported fusion ends (t = 6) on it like the other four;
      // the scene's looping fusion view fades it out over 5.93-6.0 s itself (o.cardOut)
      card: sm(ramp(tf, 5.4, 5.56)),
      pulse: red ? 0 : bump(tf, 4.38, 4.45, 4.5, 4.95),
      // short, low-frequency kicks (a few px, gone in ~0.25 s): weight on impact, no strobing
      shake: red ? 0 : pulseAt(tf, 4.4, 0.12) * 0.16 + pulseAt(tf, 2.62, 0.08) * 0.06 + pulseAt(tf, 2.82, 0.08) * 0.06,
    };
  }

  // THE MEGA CAMERA (REVISION 2), shared by the 'mega' view and the fusion so the reveal matches
  // 'mega'. At 8 tank heights to the crown, the Titan with its six arms raised and the Black Sun
  // over its crown reaches about 13 tank heights above its ground point -- more than the frame holds
  // above the temple dais at the fight scale, even with the temple camera craned up (craneFrame). So
  // the camera also eases out (a smaller tank height, at most MEGA_CAM of the fight scale) until the
  // Titan clears the top of the frame in every pose of the mega loop, and the top letterbox bar at
  // the fusion's reveal. The Titan is never cropped.
  // the Titan's reach above its ground point in rig H: measured 1.95 over the mega loop (the Black
  // Sun over its crown) and 1.78 in the fusion's reveal pose, each with a small margin
  const TITAN_REACH = 1.97, TITAN_REVEAL = 1.84;
  function megaFrame(w, h, o) {
    const C = craneFrame(w, h, o), rigPerU = titanRigH(1);     // the Titan's rig H (100 units) in tank heights
    let dais = Infinity;
    for (let i = 0; i <= 12; i++) dais = Math.min(dais, C.G(w * (0.4 + i * 0.2 / 12)));
    const uTop = (dais - h * 0.03) / (TITAN_REACH * rigPerU);          // clears the frame's top edge
    const uBar = (dais - h * 0.11 - 4) / (TITAN_REVEAL * rigPerU);     // clears the top letterbox bar
    return { hV: C.hV, G: C.G, u: clamp(Math.min(megaU(w, h), uTop, uBar), 6, 400) };
  }
  function megaLayout(w, h, o) {
    const M = megaFrame(w, h, o), L = makeLayout(w, h, o, M.u);
    L.G = M.G; L.hV = M.hV;
    return L;
  }

  // the fusion layout (cached per size): the mega view's camera (so the reveal matches 'mega')
  const FUS = new Map();
  function fusionLayout(w, h, o) {
    const key = Math.round(w) + 'x' + Math.round(h);
    const c = FUS.get(key);
    if (c && c.groundRef === (o.ground || null)) return c;
    if (FUS.size > 8) FUS.clear();
    const L = megaLayout(w, h, o);
    const S = { view: 'fusion', L, T: 7.2, tanks: [], fx: [], shots: [], tags: [], groundRef: o.ground || null };
    addTanks(S, TANK_XS);
    S.aim0 = [44, 38, 31, 33, 40, 46];
    S.tankY = Math.max(...S.tanks.map((tk) => L.G(tk.x0)));     // the lowest tank line (the dolly keeps it above the bottom bar)
    FUS.set(key, S);
    return S;
  }
  let FOFF = null;
  function offscreen(w, h, dpr) {
    const W = Math.max(1, Math.round(w * dpr)), Hh = Math.max(1, Math.round(h * dpr));
    if (!FOFF) { FOFF = document.createElement('canvas'); FOFF.g = FOFF.getContext('2d'); }
    if (FOFF.width !== W || FOFF.height !== Hh) { FOFF.width = W; FOFF.height = Hh; }
    FOFF.g.setTransform(1, 0, 0, 1, 0, 0); FOFF.g.clearRect(0, 0, W, Hh); FOFF.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return FOFF;
  }

  // (Plan C task C10, ruling C10-N12) the fusion's detail level (fusion sets it from o.cine / o.quality, qOf, and
  // puts it back): the clamps' sparks and steam are nq(n, FQ) of each burst; 2 (every particle) outside the fusion
  let FQ = 2;
  // lock effects at a socket: clamp ring closing, sparks, heat glow, steam (pure functions of age)
  function lockFx(ctx, P, T, age, seed, k, red) {
    if (age < 0 || age > 1.2) return;
    const c = scr(camOf(tP(T, 0, 0, 0)));
    const A = rPlane(T);
    // clamp ring: a gold ring closes onto the joint in the socket's own plane
    if (age < 0.35) {
      ctx.save(); ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
      ctx.strokeStyle = 'rgba(255,214,120,' + (0.9 * (1 - age / 0.35)).toFixed(3) + ')'; ctx.lineWidth = 2.2;
      ctx.beginPath(); ngonPath(ctx, 0, 0, lerp(16, 7, eo(age / 0.15)) * k, 8, TAU / 16); ctx.stroke();
      ctx.restore();
    }
    // heat glow (warm, never white)
    glow(ctx, c[0], c[1], 20 * K * k, '255,150,60', (red ? 0.18 : 0.32) * c01(age / 0.06) * (1 - c01(age / 0.6)));
    // sparks: 3D velocities, gravity, projected
    if (!red || age < 0.3) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const n = nq(red ? 5 : 14, FQ), base = tP(T, 0, 0, 0);
      for (let i = 0; i < n; i++) {
        const life = 0.35 + hash(seed + i) * 0.35; if (age > life) continue;
        const v = [(hash(seed + i * 3) - 0.5) * 160, -40 - hash(seed + i * 5) * 120, (hash(seed + i * 7) - 0.3) * 120];
        const p = scr(camOf([base[0] + v[0] * age, base[1] + v[1] * age + 0.5 * 420 * age * age, base[2] + v[2] * age]));
        const p2 = scr(camOf([base[0] + v[0] * (age - 0.03), base[1] + v[1] * (age - 0.03) + 0.5 * 420 * (age - 0.03) * (age - 0.03), base[2] + v[2] * (age - 0.03)]));
        ctx.strokeStyle = 'rgba(255,' + (200 + Math.round(hash(i) * 40)) + ',120,' + (0.95 * (1 - age / life)).toFixed(3) + ')'; ctx.lineWidth = Math.max(1, 1.1 * K);
        ctx.beginPath(); ctx.moveTo(p2[0], p2[1]); ctx.lineTo(p[0], p[1]); ctx.stroke();
      }
      ctx.restore();
    }
    // steam: thin grey-white puffs rising off the hot joint
    for (let i = 0, n2 = nq(3, FQ); i < n2; i++) {
      const a = age - i * 0.08; if (a < 0 || a > 1) continue;
      const p = scr(camOf(tP(T, (hash(seed + i) - 0.5) * 8, -a * 30, 2)));
      puff(ctx, p[0], p[1], (3 + a * 9) * K * k, seed + i, '226,222,236', 0.34 * (1 - a));
    }
  }

  function fusion(ctx, w, h, t, o) {
    const fq0 = FQ;
    FQ = qOf(o || {});
    try { return fusionFrame(ctx, w, h, t, o); } finally { FQ = fq0; }
  }
  function fusionFrame(ctx, w, h, t, o) {
    o = o || {};
    if (!(w > 0 && h > 0) || !ctx) return;
    const tA = num(t, 0), red = !!o.reduced;
    const S = fusionLayout(w, h, o), L = S.L, F = fusionState(tA, red), ft = F.tf;
    const prevK = K;
    S.tl = tA; S.reduced = red;
    const cx = L.cx, gyC = L.G(cx), HL = BOSS_S * L.u * SIZE_MUL.L;
    const dpr = (() => { try { const m = ctx.getTransform(); return Math.hypot(m.a, m.b) || 1; } catch (e) { return 1; } })();
    const info = { view: 'fusion', phase: F.phase, dark: 0, reduced: red, lights: null };
    const game = o.game === true;                      // (P9) the game's fusion (see the header)
    let playErr = null;
    ctx.save();
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    // ---- camera: a dolly in toward the Warden and a slight orbit (the 3D figure and every relic turn
    // with it), a short kick on the big hits (never in reduced motion).
    // With o.arenaCam (the page forwards info.cam to the arena's draw as o.cam), the ARENA's own
    // camera does the dolly: every background plane parallaxes by its depth, the play plane and the
    // battle layer move as one (WB_ARENA_CAM.apply(ctx, cam, w, h, 1)). Without it, the whole arena
    // picture is dollied as one layer (drawn once at the page's resolution, so its caches never thrash).
    const D = F.dolly, fx0 = cx, fy0 = gyC, hV = L.hV || h;     // hV: the mega camera's taller arena frame
    const sh = F.shake * L.u, shX = sh ? Math.sin(tA * 41.3) * sh * 0.5 : 0, shY = sh ? Math.cos(tA * 37.7) * sh : 0;
    const AC = window.WB_ARENA_CAM, useAC = !!((o.arenaCam || game) && AC && typeof AC.apply === 'function');
    // REVISION 2: the dolly's aim never lets the tank line sink under the bottom letterbox bar (with
    // the temple camera craned up the tanks stand low in the frame)
    const lowMax = h * 0.89 - 3;
    const camY = Math.max(lerp(0.5 * hV, gyC - HL * 0.55, c01((D - 1) / 0.2)), S.tankY - (lowMax - hV / 2) / D);
    const camA = { x: 0.5 - F.orbit * 0.12, y: camY / hV, z: D };
    if (useAC && D > 1.0001) info.cam = camA;
    // (P9) game mode always hands a camera: centred at zoom 1 (no transform, as cam() then applies none) when the
    // approved fusion hands none
    else if (useAC && game) info.cam = { x: 0.5, y: 0.5, z: 1 };
    const ty0 = Math.min(fy0 * (1 - D), lowMax - S.tankY * D);
    const cam = useAC ? (g) => { if (D > 1.0001) AC.apply(g, camA, w, hV, 1); }
      : (g) => { g.translate(fx0 * (1 - D), ty0); g.scale(D, D); };
    ctx.translate(shX, shY);                                  // the kick moves arena and battle together
    if (!useAC && D > 1.0001) {
      const off = offscreen(w, h, dpr);
      if (typeof o.backdrop === 'function') { try { o.backdrop(off.g, w, hV, tA, info); } catch (e) { stage(off.g, L); } } else stage(off.g, L);
      if (typeof o.front === 'function') { try { o.front(off.g, w, hV, tA, info); } catch (e) { /* optional */ } }
      ctx.fillStyle = '#05040a'; ctx.fillRect(-20, -20, w + 40, h + 40);
      ctx.save(); cam(ctx); ctx.drawImage(off, 0, 0, w, h); ctx.restore();
    } else {
      if (typeof o.backdrop === 'function') { ctx.save(); try { o.backdrop(ctx, w, hV, tA, info); } catch (e) { stage(ctx, L); } ctx.restore(); } else { ctx.save(); cam(ctx); stage(ctx, L); ctx.restore(); }
      if (typeof o.front === 'function') { ctx.save(); try { o.front(ctx, w, hV, tA, info); } catch (e) { /* optional */ } ctx.restore(); }
    }
    // the far light: eclipse shafts behind the Warden, on a far plane (parallax against the boss)
    const farA = c01(F.letter * 1.2) * (0.5 + 0.5 * F.eclipse) * (red ? 0.6 : 1);
    if (farA > 0.01) {
      ctx.save();
      if (useAC && D > 1.0001) AC.apply(ctx, camA, w, hV, 0.3);
      else { const Db = 1 + (D - 1) * 0.3, ox = -F.orbit * w * 0.22; ctx.translate(fx0 + ox, fy0); ctx.scale(Db, Db); ctx.translate(-fx0, -fy0); }
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 7; i++) {
        const a = -Math.PI / 2 + (i - 3) * 0.2 + Math.sin(tA * 0.3 + i) * 0.02, len = h * (0.9 + hash(i) * 0.3), wd = 0.035 + hash(i + 4) * 0.03;
        const x0 = cx, y0 = gyC - HL * 1.0;
        const g = ctx.createLinearGradient(x0, y0, x0 + Math.cos(a) * len, y0 + Math.sin(a) * len);
        g.addColorStop(0, 'rgba(190,150,255,0)'); g.addColorStop(0.25, 'rgba(190,150,255,' + (0.12 * farA).toFixed(3) + ')'); g.addColorStop(1, 'rgba(255,200,120,0)');
        ctx.fillStyle = g;
        path(ctx, [x0, y0, x0 + Math.cos(a - wd) * len, y0 + Math.sin(a - wd) * len, x0 + Math.cos(a + wd) * len, y0 + Math.sin(a + wd) * len]); ctx.fill();
      }
      ctx.restore();
    }
    // ---- the battle layer (dollied): floor glyphs, tanks, the Warden and its relics
    ctx.save(); cam(ctx);
    const camM = mM(mX(-PITCH), mY(F.orbit));
    // glyph rings running out across the temple floor (perspective ellipses on the ground plane)
    {
      const k = K; K = HL / 100;
      rBegin(ctx, cx, gyC, K, camM, palette(0, 0, 0, 'sun'));
      const A = rGround(); R = null;
      ctx.save(); ctx.transform(A[0], A[1], A[2], A[3], A[4], A[5]); ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 3; i++) {
        const age = ft - 0.25 - i * 0.22; if (age < 0 || age > 3.6) continue;
        const r = 30 + 150 * eo(age / 1.6), a = c01(age / 0.15) * (1 - c01((age - 0.5) / 1.1));
        ctx.strokeStyle = 'rgba(255,206,104,' + (0.75 * a).toFixed(3) + ')'; ctx.lineWidth = 2.4;
        ctx.beginPath(); ngonPath(ctx, 0, 0, r, 64, 0); ctx.stroke();
        ctx.beginPath(); for (let j = 0; j < 24; j++) { const an = (j / 24) * TAU + i; ctx.moveTo(Math.cos(an) * (r - 8), Math.sin(an) * (r - 8)); ctx.lineTo(Math.cos(an) * r, Math.sin(an) * r); } ctx.stroke();
      }
      // the shockwave of the surge: a violet-gold ring racing out over the floor
      const sa = ft - 4.4;
      if (sa > 0 && sa < 1.2) { ctx.strokeStyle = 'rgba(200,160,255,' + (0.8 * (1 - sa / 1.2)).toFixed(3) + ')'; ctx.lineWidth = 5; ctx.beginPath(); ngonPath(ctx, 0, 0, 40 + sa * 520, 72, 0); ctx.stroke(); }
      ctx.restore();
      K = k;
    }
    // the light column from the core (the call)
    const colA = bump(ft, 0.2, 0.5, 0.95, 1.6) * (red ? 0.6 : 1);
    if (colA > 0.01) lightColumn(ctx, cx, -L.h * 0.2, gyC - HL * 0.55, HL * 0.08, HL * 0.14, '255,206,120', 0.7 * colA);
    // tanks: firing has stopped; barrels drop, then follow the Warden up; the shockwave rocks them
    // (P9) game mode: the game draws its terrain and tanks here instead, under this same play-plane transform (the
    // backdrop's base moved by the kick, then WB_ARENA_CAM.xf of the camera the backdrop was handed, w x hV)
    if (game) {
      if (typeof o.drawPlay === 'function') {
        ctx.save();
        try { o.drawPlay(ctx, info.cam || { x: 0.5, y: 0.5, z: 1 }, { w, h: hV, r: L.r }); } catch (e) { if (!playErr) playErr = e; }
        finally { ctx.restore(); }
      }
    } else for (let i = 0; i < S.tanks.length; i++) {
      const tk = S.tanks[i], x = tk.x0, gy = L.G(x), d = Math.abs(x - cx) / (L.w * 0.5);
      const hit = ft - (4.42 + d * 0.55);
      const rock = hit > 0 && hit < 0.6 ? Math.sin(hit / 0.6 * Math.PI) : 0;
      const aimLow = lerp(S.aim0[i], 14, sm(ramp(ft, 0.05, 0.6))), aimUp = lerp(14, 34 + i % 3 * 4, sm(ramp(ft, 3.4, 4.4)));
      const aim = ft < 3.4 ? aimLow : aimUp;
      const tilt = (window.WB_tankTilt ? window.WB_tankTilt(L.G, x, L.r, 0) : 0) - tk.face * 0.12 * rock * (red ? 0.3 : 1);
      const hop = rock * L.u * 0.22 * (red ? 0 : 1);
      if (window.WB_drawTank) window.WB_drawTank(ctx, x - tk.face * rock * L.u * 0.12, gy - hop, L.r, { face: tk.face, skin: tk.skin, accent: tk.accent, aim, tilt, hp: 1, recoil: 0 });
      if (rock > 0.05) puff(ctx, x, gy - L.u * 0.1, L.u * (0.3 + rock * 0.3), i, '150,138,118', 0.4 * rock);
    }
    // ---- the Warden and the relics, in ONE depth-sorted draw list
    const qs = { t: tA, face: F.face, headFace: F.headFace, turnStep: F.turnStep, phase: F.phase, hp: 1, reduced: red, pose: F.pose, eclipse: F.eclipse, sixArms: F.sixArms, alt: F.alt * HL / 100 };
    const drawBoss = (g, assembled, finalForm) => {
      const q = makeQ(Object.assign({}, qs, finalForm ? { pose: Object.assign({}, F.pose, { scale3: L_TO_TITAN, hover: 1, titanW: 1 }), alt: 21 * HL / 100, phase: 3 } : {}), HL);
      q.suit = Object.assign({}, F.worn); q.ringSpin = -tA * 0.12 * (red ? 0.45 : 1);
      q.ringFire = finalForm ? 1 : F.ringFire; q.tiers = finalForm ? 1 : F.tiers;
      if (finalForm) { q.suit = Object.assign({}, WORN_ALL); }
      const opt = {
        cam: camM, night: 0.5 * sm(ramp(ft, 4.4, 4.9)) + (finalForm ? 0.5 : 0),
        extra: (rig, P) => {
          const sock = relicSockets(rig, q);
          addSuit(rig, q, P, q.suit);
          ringFire(rig, q, q.ringFire);
          addTiers(rig, q, q.tiers, scr(camOf([0, 0, 0]))[1] + 1);
          blackSunItem(rig, q, F.pose.orb);
          if (assembled) return;
          // flying relics + trails + shadows + socket beacons + lock fx
          const shadows = [];
          for (const Fd of FLY) {
            const sk = Fd.id.slice(0, 3) === 'arc' ? sock.ring : sock[Fd.id];
            if (!sk) continue;
            if (ft >= Fd.t1) {                                       // locked: the lock fx at the joint
              const age = ft - Fd.t1, JT = tMov(sk, Fd.piv[0], Fd.piv[1], Fd.piv[2]);
              if (age < 1.2) { const c = camOf(tP(JT, 0, 0, 0)); rItem(c[2] + 6, (ctx2) => lockFx(ctx2, P, JT, age, Fd.t1 * 37, Fd.id === 'crown' || Fd.id === 'chest' ? 1.3 : 1, red)); }
              continue;
            }
            const fl = flyT(Fd, ft, sk, red); if (!fl) continue;
            const floorY = scr(camOf([fl.pos[0], 0, fl.pos[2]]))[1];
            const clipY = Fd.floor && fl.pos[1] > -60 ? floorY : null;
            // the socket beacon: it glows as its part draws near
            const bk = sm(ramp(fl.u, 0.45, 0.95));
            if (bk > 0.01) { const sp = camOf(tP(sk, ...Fd.piv)); rItem(sp[2] + 4, (ctx2) => { const p = scr(sp); glow(ctx2, p[0], p[1], 16 * K, '255,206,110', 0.55 * bk); }); }
            // motion trail along the 3D path (sampled back in time): a tapered ribbon whose width
            // follows each sample's perspective, so it swells where the part swept close to the
            // camera and thins where it passed far behind the Warden. Soft outer glow + a bright core.
            const szT = Fd.id.slice(0, 3) === 'arc' ? 15 : Fd.id === 'chest' ? 17 : Fd.id.slice(0, 4) === 'chak' ? 8 : Fd.id === 'crown' ? 11 : 13;
            if (!red && fl.u < 0.97 && ft - Fd.t0 > 0.04) {
              const pts = [];
              for (let j = 0; j <= 10; j++) {
                const tj = ft - j * 0.03; if (tj < Fd.t0) break;
                const f2 = flyT(Fd, tj, sk, red); if (!f2) break;
                const c2 = camOf(f2.pos), p2 = scr(c2), ps = F3 / Math.max(F3 * 0.25, F3 - c2[2]);
                pts.push([p2[0], p2[1], ps]);
              }
              const cz = camOf(fl.pos)[2], fade = 1 - sm(ramp(fl.u, 0.82, 0.97));
              const rgb = Fd.id.slice(0, 4) === 'chak' || Fd.id === 'crown' ? '255,206,120' : '214,186,255';
              rItem(cz - 3, (ctx2) => {
                const n = pts.length; if (n < 3) return;
                ctx2.save(); ctx2.globalCompositeOperation = 'screen';
                for (const [wk, al] of [[1, 0.2], [0.38, 0.42]]) {
                  const Lf = [], Rt = [];
                  for (let j = 0; j < n; j++) {
                    const a0 = pts[Math.max(0, j - 1)], a1 = pts[Math.min(n - 1, j + 1)];
                    let dx = a1[0] - a0[0], dy = a1[1] - a0[1]; const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
                    const wd = szT * K * pts[j][2] * wk * (1 - j / (n - 1)) * 0.5;
                    Lf.push(pts[j][0] - dy * wd, pts[j][1] + dx * wd); Rt.push(pts[j][0] + dy * wd, pts[j][1] - dx * wd);
                  }
                  ctx2.beginPath(); ctx2.moveTo(Lf[0], Lf[1]);
                  for (let j = 1; j < n; j++) ctx2.lineTo(Lf[j * 2], Lf[j * 2 + 1]);
                  for (let j = n - 1; j >= 0; j--) ctx2.lineTo(Rt[j * 2], Rt[j * 2 + 1]);
                  ctx2.closePath();
                  const g = ctx2.createLinearGradient(pts[0][0], pts[0][1], pts[n - 1][0], pts[n - 1][1]);
                  g.addColorStop(0, 'rgba(' + rgb + ',' + (al * fade).toFixed(3) + ')'); g.addColorStop(1, 'rgba(' + rgb + ',0)');
                  ctx2.fillStyle = g; ctx2.fill();
                }
                ctx2.restore();
              });
            }
            // floor shadow (stretches and fades with height) + shadow on the Warden when close in front
            const hgt = Math.max(0, -fl.pos[1]), sz = Fd.id.slice(0, 3) === 'arc' ? 26 : Fd.id === 'chest' ? 30 : Fd.id.slice(0, 4) === 'chak' ? 12 : 22;
            if (fl.pos[1] < 4) {
              const gp = [fl.pos[0] + hgt * 0.45, 0, fl.pos[2]];
              rItem(-1e5 + hgt, (ctx2) => {
                const A = rGround(); ctx2.save(); ctx2.transform(A[0], A[1], A[2], A[3], A[4], A[5]);
                const rr = sz * (1 + hgt / 160);
                ctx2.fillStyle = 'rgba(0,0,0,' + (0.3 * c01(1 - hgt / 320)).toFixed(3) + ')';
                ctx2.beginPath(); ctx2.ellipse(gp[0], gp[2], rr, rr * 0.8, 0, 0, TAU); ctx2.fill(); ctx2.restore();
              });
            }
            const cpos = camOf(fl.pos);
            if (cpos[2] > 14 && cpos[2] < 120) {
              const d = (cpos[2] - 14) / 0.3, sp = scr([cpos[0] - LIGHT[0] * d * 0.6, cpos[1] - LIGHT[1] * d * 0.6, 14]);
              shadows.push({ x: sp[0], y: sp[1], rx: sz * K * (1 + d / 120), ry: sz * K * 0.8 * (1 + d / 120), a: c01(1 - d / 300) * 0.9, z: cpos[2] });
            }
            // a soft aura behind it (it reads against the dark jungle), then the relic itself
            const auraZ = cpos[2] - 6;
            const persp = F3 / Math.max(F3 * 0.25, F3 - cpos[2]), auraA = (red ? 0.16 : 0.26) * c01(fl.u / 0.25) / Math.max(1, persp);
            rItem(auraZ, (ctx2) => { const p = scr(cpos); glow(ctx2, p[0], p[1], sz * K * 1.9 * persp, '255,196,110', auraA); });
            addRelic(Fd.id, fl.T, q, { clipY, spin: Fd.id.slice(0, 4) === 'chak' ? tA * 9 : 0, visor: 0 });
          }
          R.shadows = shadows;
        },
      };
      drawWardenFigure(g, cx, gyC, HL, q, opt);
    };
    // reduced motion (owner, REVISION 2): the growth SWITCHES INSTANTLY at its beat, no crossfade, so
    // the two sizes are never on screen together: the suited Warden until RED_SWAP (the moment the
    // old crossfade was half way), the Titan from then on
    if (red && ft >= 4.45) drawBoss(ctx, true, ft >= RED_SWAP);
    else drawBoss(ctx, ft >= FLY_BY.crown.t1 + 1.2, false);
    ctx.restore();
    ctx.translate(-shX, -shY);
    // ---- the surge pulse: one soft violet-gold bloom (blended 'screen', capped well below white)
    if (F.pulse > 0.01) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const g = ctx.createRadialGradient(cx, gyC - HL * 0.8, 0, cx, gyC - HL * 0.8, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(255,214,150,' + (0.3 * F.pulse).toFixed(3) + ')'); g.addColorStop(0.4, 'rgba(170,120,255,' + (0.16 * F.pulse).toFixed(3) + ')'); g.addColorStop(1, 'rgba(120,80,220,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.restore();
    }
    // ---- the killcam letterbox, captions, name card (screen space; P9: none in game mode, the game draws its own
    // bars by fusionLetterbox)
    const bar = game ? 0 : Math.round(h * 0.11 * F.letter);
    if (bar > 0) {
      ctx.fillStyle = '#05040a'; ctx.fillRect(0, 0, w, bar); ctx.fillRect(0, h - bar, w, bar);
      ctx.fillStyle = 'rgba(201,166,255,0.55)'; ctx.fillRect(0, bar - 1, w, 1); ctx.fillRect(0, h - bar, w, 1);
      if (o.labels !== false && bar > 16) {
        const fs = clamp(Math.round(h * 0.034), 12, 16);
        ctx.save(); ctx.font = '700 ' + fs + 'px ' + FONT; ctx.textBaseline = 'middle';
        const beat = ft < 0.8 ? 'THE WARDEN CALLS ITS RELICS' : ft < 2.25 ? 'GREAT ARMS LOCK IN' : ft < 2.9 ? 'RELIC PAULDRONS' : ft < 3.36 ? 'BREASTPLATE' : ft < 3.7 ? 'SUN CHAKRAMS' : ft < 4.15 ? 'THE ECLIPSE RING' : ft < 4.4 ? 'CROWN AND WAR-MASK' : ft < 5.4 ? 'POWER SURGE' : 'ECLIPSE TITAN';
        ctx.globalAlpha = c01(bar / (h * 0.11));
        ctx.fillStyle = '#c9a6ff'; ctx.textAlign = 'left'; ctx.fillText('MEGA FUSION', 14, bar / 2);
        const mw2 = ctx.measureText('MEGA FUSION  ').width;
        ctx.fillStyle = '#efe6ff'; ctx.fillText(beat, 14 + mw2, bar / 2);
        // pause mark (two bars, a canvas path) + FIRING PAUSED, right; it gives way to the name card
        // (on a narrow frame the card spans the bottom bar)
        ctx.globalAlpha = c01(bar / (h * 0.11)) * (1 - sm(c01(F.card * 2.5)));
        ctx.textAlign = 'right'; ctx.fillStyle = '#efe6ff'; ctx.fillText('FIRING PAUSED', w - 14, h - bar / 2);
        const tw2 = ctx.measureText('FIRING PAUSED').width, px = w - 14 - tw2 - fs * 0.9;
        ctx.fillStyle = '#c9a6ff'; ctx.fillRect(px, h - bar / 2 - fs * 0.35, fs * 0.22, fs * 0.7); ctx.fillRect(px + fs * 0.36, h - bar / 2 - fs * 0.35, fs * 0.22, fs * 0.7);
        ctx.restore();
      }
    }
    const cardA = game ? 0 : F.card * (1 - c01(num(o.cardOut, 0)));
    if (cardA > 0.01) nameCard(ctx, w, h, cardA, ft);
    ctx.restore();
    K = prevK;
    if (playErr) throw playErr;                        // (P9) the game's drawPlay error, now this frame's state is restored
  }
  function nameCard(ctx, w, h, a, tf) {
    const fsN = clamp(Math.round(h * 0.075), 18, 42), fsS = clamp(Math.round(h * 0.032), 12, 16), fsB = clamp(Math.round(h * 0.034), 12, 17);
    ctx.save();
    ctx.globalAlpha = c01(a);
    ctx.font = '700 ' + fsN + 'px ' + FONT;
    const nw = ctx.measureText('ECLIPSE TITAN').width;
    ctx.font = '700 ' + fsB + 'px ' + FONT;
    const bw = ctx.measureText('MEGA').width + fsB * 1.1;
    const W = Math.min(w - 24, Math.max(nw, fsS * 16) + bw + fsN * 1.2), Hc = fsN * 1.25 + fsS * 1.6;
    const x0 = (w - W) / 2, y0 = h * 0.84 - Hc / 2 + (1 - eo(a)) * h * 0.04;
    fp(ctx, 'rgba(10,6,20,0.84)', [x0 + 10, y0, x0 + W, y0, x0 + W - 10, y0 + Hc, x0, y0 + Hc]);
    ctx.fillStyle = '#b46bff'; ctx.fillRect(x0 + 6, y0 + Hc - 3, W - 12, 3);
    // the MEGA badge
    const bx = x0 + fsN * 0.5, by = y0 + Hc * 0.5 - fsB * 0.75;
    if (window.WB_KIT && window.WB_KIT.rrect) { window.WB_KIT.rrect(ctx, bx, by, bw, fsB * 1.5, 4); ctx.fillStyle = '#c9a6ff'; ctx.fill(); }
    else { ctx.fillStyle = '#c9a6ff'; ctx.fillRect(bx, by, bw, fsB * 1.5); }
    ctx.fillStyle = '#1a0f2e'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '700 ' + fsB + 'px ' + FONT;
    ctx.fillText('MEGA', bx + bw / 2, by + fsB * 0.78);
    const tx = bx + bw + fsN * 0.45;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = '700 ' + fsN + 'px ' + FONT; ctx.fillStyle = '#fff1d6'; ctx.fillText('ECLIPSE TITAN', tx, y0 + fsN * 1.02);
    ctx.font = '600 ' + fsS + 'px ' + FONT; ctx.fillStyle = '#d9c8ff'; ctx.fillText('THE WARDEN ASCENDED  |  LEVEL 5 NIGHTMARE', tx, y0 + fsN * 1.02 + fsS * 1.35);
    // five level pips (violet), canvas diamonds
    const px0 = x0 + W - fsN * 0.4 - 5 * fsS * 1.1, py = y0 + fsN * 0.62;
    if (px0 > tx + nw + 8) for (let i = 0; i < 5; i++) { const px = px0 + i * fsS * 1.1; fp(ctx, '#b46bff', [px, py - fsS * 0.4, px + fsS * 0.4, py, px, py + fsS * 0.4, px - fsS * 0.4, py]); }
    ctx.restore();
    void tf;
  }

  // ---------------------------------------------------------------------- MEGA: ECLIPSE TITAN in battle
  function titanState(S, tl) {
    const st = S.titanAt(tl), q = titanQ({ t: tl, face: st.face, headFace: st.headFace, turnStep: st.turnStep, pose: st.pose, reduced: S.reduced }, S.titanH);
    return { x: st.x, gy: S.L.G(st.x), H: S.titanH, q };
  }
  // QA pose probe (Plan P task P2): the scene's Titan at tl as the s a bare drawMega(ctx, s) takes; titanQ
  // builds the same q from it as titanState does (s.hit is the hit flash). Only a QA page with the probe on
  // calls it.
  // The Black Sun's gravity well at P, a s into its dur s (contracting rings, tilted, in perspective, and debris
  // dragged in on spirals round the orb), and its burst a s after it (1.3 s): buildMega's, the attack's too (Plan C task
  // C10: the debris and the burst's rays are bursts of particles, aq)
  function blackSunWell(ctx, S, P, a, dur, R0) {
    const L = S.L, k = a / dur, Rr = R0 * (0.85 + 0.35 * k + 0.04 * Math.sin(S.tl * 9));
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 3; i++) { const f = wrapT(S.tl * (S.reduced ? 0.25 : 0.6) + i / 3, 1), rr = Rr * (5.5 - 4.4 * f); ctx.strokeStyle = 'rgba(180,130,255,' + (0.35 * f).toFixed(3) + ')'; ctx.lineWidth = Math.max(1.5, L.u * 0.06); ctx.beginPath(); ctx.ellipse(P.x, P.y, rr, rr * 0.42, -0.15, 0, TAU); ctx.stroke(); }
    ctx.restore();
    for (let i = 0, n = aq(S, 14); i < n; i++) {
      const f = wrapT(S.tl * 0.55 + hash(i), 1), an = hash(i * 3) * TAU + f * 2.5, rr = Rr * (6 - 5 * f), dz = Math.sin(an);
      ctx.fillStyle = i % 2 ? 'rgba(220,200,255,0.8)' : 'rgba(120,110,96,0.9)';
      const s2 = Math.max(1.2, L.u * 0.07 * (1 + 0.35 * dz));
      ctx.fillRect(P.x + Math.cos(an) * rr, P.y + Math.sin(an) * rr * 0.42, s2, s2);
    }
    ctx.save(); ctx.translate(P.x, P.y); blackSunArt(ctx, Rr, S.tl, S.reduced ? 0.45 : 1, 1); ctx.restore();
  }
  function blackSunBurst(ctx, S, P, a) {
    const L = S.L, k = a / 1.3;
    glow(ctx, P.x, P.y, L.u * 6 * (0.5 + k), '150,90,255', (S.reduced ? 0.2 : 0.4) * (1 - k));
    glow(ctx, P.x, P.y, L.u * 3 * (0.6 + k), '255,214,150', (S.reduced ? 0.12 : 0.28) * (1 - k));
    ctx.save(); ctx.globalAlpha = 1 - k;
    ctx.strokeStyle = '#c9a6ff'; ctx.lineWidth = Math.max(2, L.u * 0.16 * (1 - k));
    ctx.beginPath(); ctx.ellipse(P.x, P.y, L.u * (0.6 + 4.6 * eo(k)), L.u * (0.6 + 4.6 * eo(k)) * 0.5, 0, 0, TAU); ctx.stroke();
    ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = Math.max(1.5, L.u * 0.08 * (1 - k));
    ctx.beginPath(); ctx.ellipse(P.x, P.y, L.u * (0.3 + 3.0 * eo(k)), L.u * (0.3 + 3.0 * eo(k)) * 0.5, 0, 0, TAU); ctx.stroke();
    ctx.restore();
    ctx.save();
    for (let i = 0, n = aq(S, 16); i < n; i++) { const an = (i / 16) * TAU, r1 = L.u * (0.8 + 4.2 * eo(k)), r2 = r1 + L.u * 0.9 * (1 - k); ctx.strokeStyle = i % 2 ? 'rgba(255,206,120,' + (0.85 * (1 - k)).toFixed(3) + ')' : 'rgba(180,128,255,' + (0.85 * (1 - k)).toFixed(3) + ')'; ctx.lineWidth = Math.max(1.2, L.u * 0.06); ctx.beginPath(); ctx.moveTo(P.x + Math.cos(an) * r1, P.y + Math.sin(an) * r1 * 0.55); ctx.lineTo(P.x + Math.cos(an) * r2, P.y + Math.sin(an) * r2 * 0.55); ctx.stroke(); }
    ctx.restore();
  }
  function titanS(S, tl, hit) {
    const st = S.titanAt(tl);
    return { t: tl, x: st.x, groundY: S.L.G(st.x), u: S.L.u, face: st.face, headFace: st.headFace, turnStep: st.turnStep, pose: st.pose, reduced: S.reduced, hit };
  }
  function titanPt(S, tl, dx, dy) { const W = titanState(S, tl); return wardenPoint(W.x, W.gy, W.H, W.q, dx, dy); }
  const titanCore = (S, tl) => wardenRigPt(titanState(S, tl), (r) => r.core);
  const titanOrb = (S, tl) => wardenRigPt(titanState(S, tl), (r) => { const a = r.arms.UL.h, b = r.arms.UR.h; return [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 9 * r.s3, (a[2] + b[2]) / 2 + 4]; });
  function buildMega(S) {
    const L = S.L, w = L.w, cx = L.cx;
    S.T = 10; S.phase = 3;
    addTanks(S, [0.065, 0.145, 0.225, 0.775, 0.855, 0.935]);
    const H = titanRigH(L.u);
    S.titanH = H;
    // it faces a little right; to hurl the Black Sun at the left flank it TURNS (3D yaw, head first)
    const fAt = (t) => lerp(0.3, -1, sm(ramp(wrapT(t, 10), 1.45, 2.15)) - sm(ramp(wrapT(t, 10), 3.3, 4.0)));
    S.titanAt = (t) => ({
      x: cx + Math.sin(t * TAU / 10) * 0.012 * w, face: fAt(t), headFace: fAt(t + 0.18),
      turnStep: t >= 1.45 && t <= 2.15 ? (t - 1.45) / 0.7 : t >= 3.3 && t <= 4.0 ? (t - 3.3) / 0.7 : undefined,
      pose: { charge: bump(t, 0.6, 1.0, 2.05, 2.25), orb: t > 0.6 && t < 2.25 ? ramp(t, 0.7, 2.1) : 0, launch: bump(t, 2.15, 2.3, 2.7, 3.3) },
    });
    // Black Sun: forms above the crown, is hurled at the left flank, pulls, bursts at 6.0
    const P = { x: 0.2 * w, y: L.G(0.2 * w) - L.u * 2.3 };
    const p0 = titanOrb(S, 2.25), tL = 2.25, tA = 3.05, tB = 6.0;
    const flight = lob(p0, P, tA - tL, -L.h * 0.15);
    const R0 = 13 * H / 100 * 0.6;
    fx(S, tL, tA - tL, 'front', (ctx, a) => { const p = flight(a); ctx.save(); ctx.translate(p.x, p.y); blackSunArt(ctx, R0 * (1 - 0.15 * a), S.tl, S.reduced ? 0.45 : 1, 1); ctx.restore(); });
    fx(S, tA, tB - tA, 'front', (ctx, a) => blackSunWell(ctx, S, P, a, tB - tA, R0));
    fx(S, tB - 1.5, 1.5, 'marker', (ctx, a) => markerCircle(ctx, S, P.x, L.G(P.x), L.u * 3.2, a / 1.5));
    fx(S, tB, 1.3, 'front', (ctx, a) => blackSunBurst(ctx, S, P, a));
    S.shakes.push({ t: tB, amp: L.u * 0.3 });
    // the pull: the two left tanks slide toward the orb, the burst throws them back to their spots
    const pullDx = [0.05 * w, 0.03 * w, 0.012 * w];
    for (let ti = 0; ti < 3; ti++) {
      drive(S, ti, tA, tB, pullDx[ti], 2.6, 0.35);
      S.tanks[ti].hops.push({ t: tB, amp: 0.7 - ti * 0.15 });
      S.dmg.push({ t: tB + 0.05, ti, v: 34 - ti * 8 });
    }
    // a left tank's shell is dragged into the Black Sun
    const tS = 3.3;
    const swallow = shot(S, 1, tS, () => ({ x: cx, y: L.G(cx) - H * 0.8 }), { kind: 'swallow' });
    swallow.bend = (a, x, y) => { const k = sm(a / (swallow.tf * 0.75)), sp = (1 - k) * L.u * 1.5, an = a * 9; return { x: lerp(x, P.x + Math.cos(an) * sp, k), y: lerp(y, P.y + Math.sin(an) * sp * 0.5, k) }; };
    fx(S, tS + swallow.tf, 0.5, 'front', (ctx, a) => glow(ctx, P.x, P.y, L.u * 1.4, '220,190,255', 0.6 * (1 - a / 0.5)));
    // right-side fire at the Titan (each tank once a loop, 5 s cooldown kept)
    const hit = (weak, dx, dy) => (t) => (weak ? titanCore(S, t) : titanPt(S, t, dx, dy));
    shot(S, 3, 1.1, hit(0, 20, -66), {}); shot(S, 4, 3.8, hit(1), { weak: 1 }); shot(S, 5, 7.0, hit(1), { weak: 1 }); shot(S, 3, 9.0, hit(0, -18, -30), {});
    shot(S, 0, 8.2, hit(0, -30, -64), {}); shot(S, 2, 8.8, hit(0, 12, -86), {});
    S.tags.push({ t0: 0.6, t1: 3.2, text: 'BLACK SUN', col: '#c9a6ff', at: () => ({ x: cx + H * 0.7, y: L.G(cx) - H * 1.62 }) });
    S.tags.push({ t0: 3.3, t1: 5.8, text: 'PULLS TANKS AND SHELLS IN', col: '#c9a6ff', at: () => ({ x: P.x, y: P.y - L.u * 3.2 }) });
    S.popDx = H * 0.62;
    S.weak = { t0: 7.0, t1: 9.3, at: (t) => titanCore(S, t) };
  }

  // ---------------------------------------------------------------------- TURN (for the owner to judge)
  const turnFace = (t) => -1 + 2 * sm(ramp(t, 1.0, 3.4)) - 2 * sm(ramp(t, 4.4, 6.8));
  function buildTurn(S) { S.T = 8; S.phase = 1; S.hp = 1; }
  function drawTurn(ctx, S, tl) {
    const L = S.L, H = Math.min(L.h * 0.5, L.w * 0.25), x = L.w * 0.5, gy = S.deck || L.G(x);
    const ts = tl >= 1 && tl <= 3.4 ? (tl - 1) / 2.4 : tl >= 4.4 && tl <= 6.8 ? (tl - 4.4) / 2.4 : undefined;
    const f = turnFace(tl);
    const q = makeQ({ t: tl, face: f, headFace: turnFace(tl + 0.22), turnStep: ts, phase: 1, hp: 1, reduced: S.reduced, act: 'idle' }, H);
    drawWardenFigure(ctx, x, gy, H, q);
    if (!S.labels) return;
    // a top-down yaw dial (a ground ring in the same perspective, the facing wedge on it)
    const fs = S.fs, r = Math.max(22, Math.min(L.h * 0.08, L.w * 0.05)), cx = L.w - r * 1.8, cy = L.h - r * 1.25 - fs * 0.6;
    ctx.save();
    ctx.translate(cx, cy); ctx.scale(1, 0.38);
    ctx.strokeStyle = 'rgba(214,198,255,0.75)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
    const yaw = f * YAW, hy = turnFace(tl + 0.22) * YAW;
    const wedge = (a, col, len) => { ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(a - 0.18) * len, Math.cos(a - 0.18) * len); ctx.lineTo(Math.sin(a + 0.18) * len, Math.cos(a + 0.18) * len); ctx.closePath(); ctx.fill(); };
    wedge(yaw, 'rgba(255,211,107,0.95)', r * 0.95); wedge(hy, 'rgba(201,166,255,0.8)', r * 0.6);
    ctx.restore();
    ctx.save(); ctx.font = '700 ' + Math.round(fs) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = '#efe6ff';
    const deg = Math.round(yaw * 180 / Math.PI);
    ctx.fillText(deg === 0 ? 'FACING CAMERA' : 'YAW ' + Math.abs(deg) + (deg < 0 ? ' LEFT' : ' RIGHT'), cx, cy + r * 0.5);
    ctx.restore();
  }

  // ---------------------------------------------------------------------- DAMAGE (four stages)
  const DMG = [[1, '100%', 'LIGHT SCUFFS'], [0.6, '60%', 'CRACKED, CHIPPED'], [0.25, '25%', 'BROKEN, FISSURES GLOW'], [0.08, '8%', 'CRITICAL, HALO HANGS LOOSE']];
  function buildDamage(S) { S.T = 8; S.phase = 1; S.hp = 1; }
  function drawDamage(ctx, S, tl) {
    const L = S.L, gy = S.deck || Math.round(L.h * 0.8), small = L.h < 260;
    const H = Math.min(L.h * (small ? 0.38 : 0.4), L.w * 0.155);
    for (let i = 0; i < 4; i++) {
      const x = L.w * (0.125 + i * 0.25), f = 0.42 * Math.sin(tl * TAU / 8 + i * 1.3);
      const q = makeQ({ t: tl + i * 0.9, face: f, headFace: f * 1.25, phase: 1, hp: DMG[i][0], reduced: S.reduced, act: 'idle' }, H);
      drawWardenFigure(ctx, x, gy, H, q);
      if (!S.labels) continue;
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      const fsB = clamp(Math.round(L.h * 0.055), 13, 26), fsS = clamp(Math.round(L.h * 0.03), 12, 14);
      const ty = Math.min(gy + L.h * 0.025, L.h - fsB - (small ? 2 : fsS * 1.5) - 2);
      ctx.font = '700 ' + fsB + 'px ' + FONT; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(8,6,14,0.85)'; ctx.lineJoin = 'round';
      ctx.strokeText(DMG[i][1], x, ty); ctx.fillStyle = i === 3 ? '#ff9a8a' : '#ffd36b'; ctx.fillText(DMG[i][1], x, ty);
      if (!small) { ctx.font = '600 ' + fsS + 'px ' + FONT; ctx.strokeText(DMG[i][2], x, ty + fsB * 1.05); ctx.fillStyle = '#e6dcff'; ctx.fillText(DMG[i][2], x, ty + fsB * 1.05); }
      ctx.restore();
    }
  }

  // ---------------------------------------------------------------------- SIZES
  function buildSizes(S) { S.T = 8; S.phase = 1; S.hp = 1; }
  function drawSizes(ctx, S, tl) {
    const L = S.L, u = L.u, xs = [0.2, 0.5, 0.8], sizes = ['S', 'M', 'L'], words = ['1-4 players', '5-9 players', '10-14 players'], mults = ['4.0x', '4.6x', '5.2x'];
    for (let i = 0; i < 3; i++) {
      const H = BOSS_S * u * SIZE_MUL[sizes[i]], bx = xs[i] * L.w + u * 0.55, gy = L.G(bx);
      const q = makeQ({ t: tl + i * 0.7, face: -0.4, phase: 1, hp: 1, reduced: S.reduced, act: 'idle' }, H);
      drawWardenFigure(ctx, bx, gy, H, q);
      const tx = bx - H * 0.55 - L.r * 1.6;
      if (window.WB_drawTank) window.WB_drawTank(ctx, tx, L.G(tx), L.r, { face: 1, skin: SKINS6[i], accent: seat(i), aim: 40, tilt: window.WB_tankTilt ? window.WB_tankTilt(L.G, tx, L.r, 0) : 0 });
      ctx.save(); ctx.font = '700 ' + Math.round(S.fs) + 'px ' + FONT; ctx.fillStyle = '#e6dcff'; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      ctx.fillText(sizes[i] + '  ' + words[i] + '  ' + mults[i], xs[i] * L.w, Math.min(L.h - S.fs * 1.4, gy + u * 0.3)); ctx.restore();
    }
  }

  // The shared roster sizes view (WB_KIT.sizes: a flat measuring deck, the tank, S, M, L, height
  // guides and the mega line), drawn here with the REVISION 2 ladder (S 4.0, M 4.6, L 5.2, MEGA 8.0
  // tank heights) so its guide lines and labels match the Warden; WB_KIT's own copy still carries
  // the old 2.6 ladder. Same layout, colours and words as the kit's.
  const LADDER_MULS = [['S', 1, '1-4 players'], ['M', 1.15, '5-9 players'], ['L', 1.3, '10-14 players']];
  function kitSizes(ctx, w, h, t, o) {
    const KIT = window.WB_KIT;
    if (!(w > 10 && h > 10) || !KIT) return;
    const red = !!o.reduced, lc = KIT.color(5), MEGA = KIT.MEGA, F = KIT.FONT, labels = o.labels !== false && o.hud !== false;
    const box = KIT.measure ? KIT.measure('warden', draw, PORTRAIT) : { l: 0.9, r: 0.9, top: 5.4, bot: 0.1 };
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
    const uH = (deckY - topM) / (Math.max(box.top, BOSS_S) * 1.3);
    const uMega = labels ? (deckY - topM * 0.62) / MEGA_X : Infinity;
    const u = Math.max(4, Math.min(uW, uH, uMega, h * 0.16));
    const r = u / TANK_HPR();
    const used = u * (tankW + span * 3.45 + 0.55 * 3);
    let x = (w - used) / 2;
    // ruler ticks along the deck edge, one per tank height
    ctx.fillStyle = 'rgba(234,240,255,0.22)';
    for (let tx = x % u; tx < w; tx += u) ctx.fillRect(Math.round(tx), deckY + 2, 1, 5);
    const tankX = x + tankW * u * 0.5;
    x += tankW * u + 0.55 * u;
    const cols = LADDER_MULS.map((sz) => { const m = sz[1], cx = x + box.r * m * u; x += span * m * u + 0.55 * u; return { s: sz, m, cx }; });
    // height guides (behind the figures)
    const fsN = clamp(Math.round(h * 0.034), 12, 15);
    ctx.save(); ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(159,216,255,0.7)';
    ctx.beginPath(); ctx.moveTo(tankX - u * 1.0, deckY - u + 0.5); ctx.lineTo(tankX + u * 1.0, deckY - u + 0.5); ctx.stroke();
    ctx.strokeStyle = lc; ctx.globalAlpha = 0.75;
    for (const c of cols) {
      const yy = Math.round(deckY - BOSS_S * c.m * u) + 0.5, x0 = c.cx - box.r * c.m * u - u * 0.15, x1 = c.cx + box.l * c.m * u + u * 0.15;
      ctx.beginPath(); ctx.moveTo(x0, yy); ctx.lineTo(x1, yy); ctx.stroke();
    }
    // the mega line: twice size S
    const megaY = Math.round(deckY - MEGA_X * u) + 0.5, megaOn = megaY > topM * 0.55;
    if (megaOn) { ctx.strokeStyle = MEGA; ctx.globalAlpha = 0.7; ctx.setLineDash([8, 6]); ctx.beginPath(); ctx.moveTo(w * 0.02, megaY); ctx.lineTo(w * 0.98, megaY); ctx.stroke(); }
    ctx.restore();
    // the tank and the three sizes
    if (typeof window.WB_drawTank === 'function') {
      try { window.WB_drawTank(ctx, tankX, deckY, r, { face: 1, skin: 'olive', accent: '#54c8ff', aim: 32, tilt: 0, hp: 1 }); } catch (e) { /* tank.js missing */ }
    }
    cols.forEach((c, i) => {
      ctx.save();
      try { draw(ctx, Object.assign({ t: t + i * 0.7, x: c.cx, groundY: deckY, u, face: -1, size: c.s[0], phase: 1, act: 'idle', hp: 1, reduced: red }, PORTRAIT)); } catch (e) { /* skip */ }
      ctx.restore();
    });
    if (labels) {
      const mul = (m) => (BOSS_S * m).toFixed(1) + 'x';
      ctx.save(); ctx.textBaseline = 'bottom'; ctx.textAlign = 'right';
      ctx.font = '700 ' + fsN + 'px ' + F;
      const tagTxt = (txt, x0, y0, c) => {
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = 'rgba(6,8,16,0.72)'; ctx.fillRect(x0 - tw - 6, y0 - fsN - 3, tw + 8, fsN + 4);
        ctx.fillStyle = c; ctx.fillText(txt, x0, y0);
      };
      for (const c of cols) tagTxt(mul(c.m), c.cx + box.l * c.m * u + u * 0.15, Math.round(deckY - BOSS_S * c.m * u) - 2, lc);
      if (megaOn) tagTxt('MEGA FORM 15+  ' + MEGA_X.toFixed(1) + 'x', w * 0.98, megaY - 2, MEGA);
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
      KIT.tag(ctx, w, h, { a: 'SIZE', b: 'GROWS WITH THE CROWD', sub: megaOn ? 'Health scales separately. 15+ players: the mega form, about 2x size S.' : 'Health scales separately. 15+ players: the mega form, about 2x S (' + MEGA_X.toFixed(1) + ' tank heights).', level: 5 });
    }
    ctx.restore();
  }

  // ---------------------------------------------------------------------- scene driver
  const SCN = new Map();
  if (window.__WARDEN_QA) window.__wardenScenes = SCN;      // QA pages only: lets a test read the laid-out scene
  function getScene(view, w, h, o) {
    const size = o.size === 'S' || o.size === 'L' ? o.size : 'M';
    const key = view + '|' + Math.round(w) + '|' + Math.round(h) + '|' + size;
    const cached = SCN.get(key);
    if (cached && cached.groundRef === (o.ground || null)) return cached;
    if (SCN.size > 24) SCN.clear();
    let L;
    // the close-up views (minion, turn, damage) stand on their own close-up temple floor over the
    // arena (the arena's steps are sized for the far camera); the arena still shows behind.
    let deck = 0;
    if (view === 'minion' || view === 'turn' || view === 'damage') {
      deck = typeof o.ground === 'function' ? Math.round(h * (view === 'minion' ? 0.82 : view === 'turn' ? 0.84 : 0.8)) : 0;
      L = makeLayout(w, h, deck ? { ground: () => deck / h } : o, clamp(Math.min(h * 0.29, w * 0.13), 6, 400));
    }
    else if (view === 'mega') L = megaLayout(w, h, o);          // the mega camera (eased out, craned up)
    // the fallback sizes view (without WB_KIT): three Wardens up to size L side by side, each with a tank
    else if (view === 'sizes') L = makeLayout(w, h, o, clamp(Math.min(h * 0.078, w * 0.029), 6, 400));
    else L = craneLayout(w, h, o);                              // p1, p2, p3: the temple camera
    const S = { view, L, size, deck, T: 10, phase: 1, hp: 1, dark: 0, fx: [], tanks: [], shots: [], tags: [], sentinels: [], shakes: [], dmg: [], cratePops: [], groundRef: o.ground || null, bossAt: null };
    ({ p1: buildP1, p2: buildP2, p3: buildP3, minion: buildMinion, mega: buildMega, sizes: buildSizes, turn: buildTurn, damage: buildDamage })[view](S);
    SCN.set(key, S);
    return S;
  }
  const LOOPS = { p1: 12, p2: 12, p3: 10, minion: 10, mega: 10, sizes: 8, turn: 8, damage: 8, fusion: 7.2 };

  function scene(ctx, w, h, t, view, o) {
    o = o || {};
    if (!(w > 0 && h > 0) || !ctx) return;
    view = VIEWS.indexOf(view) >= 0 ? view : 'p1';
    if (view === 'sizes' && window.WB_KIT) { kitSizes(ctx, w, h, num(t, 0), o); return; }
    if (view === 'fusion') {
      const tl = wrapT(num(t, 0), LOOPS.fusion);
      fusion(ctx, w, h, tl, Object.assign({}, o, { cardOut: sm(ramp(tl, 5.93, 6.0)) }));
      if (tl > FUSION_T + 0.15 && o.labels !== false && window.WB_KIT) {
        ctx.save(); ctx.globalAlpha = sm((tl - FUSION_T - 0.15) / 0.3);
        window.WB_KIT.tag(ctx, w, h, { a: 'MEGA FORM', b: 'ECLIPSE TITAN', sub: 'the fight resumes: 6 s fusion, firing paused, every player in sync', level: 5, mega: true });
        ctx.restore();
      }
      return;
    }
    const S = getScene(view, w, h, o);
    const tl = wrapT(num(t, 0), S.T);
    S.reduced = !!o.reduced; S.tl = tl; S.labels = o.labels !== false;
    S.fs = clamp(h * 0.036, 12, 22);
    S.small = h < 260;
    const L = S.L;
    ctx.save();
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    if (!S.reduced) { const a = shakeAmt(S, tl); if (a > 0.05) ctx.translate(Math.sin(tl * 97.3) * a, Math.cos(tl * 83.1) * a * 0.7); }
    const info = { view, phase: S.phase, dark: S.dark, reduced: S.reduced, lights: null };
    if (S.dark > 0 && S.tanks.length) info.lights = S.tanks.map((tk, i) => { const st = tankState(S, i, tl); return { x: st.x, y: st.gy - st.hop, face: st.face, r: L.r }; });
    const hV = L.hV || h;                       // the mega view frames the arena taller (see megaFrame)
    if (typeof o.backdrop === 'function') { ctx.save(); try { o.backdrop(ctx, w, hV, t, info); } catch (e) { stage(ctx, L); } ctx.restore(); }
    else stage(ctx, L);
    if (S.deck) templeDeck(ctx, w, h, S.deck);
    if (S.dark > 0 && !o.darkByBackdrop) { ctx.fillStyle = 'rgba(8,5,22,' + S.dark + ')'; ctx.fillRect(-40, -40, w + 80, h + 80); }
    drawLayer(ctx, S, tl, 'ground');
    if (view === 'p1' || view === 'p2' || view === 'p3') drawWarden(ctx, S, tl);
    if (view === 'mega') {
      const W = titanState(S, tl);
      W.q.hit = bossHit(S, tl);
      drawTitanFigure(ctx, W.x, W.gy, W.H, W.q);
    }
    if (view === 'sizes') drawSizes(ctx, S, tl);
    if (view === 'turn') drawTurn(ctx, S, tl);
    if (view === 'damage') drawDamage(ctx, S, tl);
    drawLayer(ctx, S, tl, 'back');
    drawSentinels(ctx, S, tl);
    if (S.tanks.length) drawTanks(ctx, S, tl);
    if (typeof o.front === 'function') { ctx.save(); try { o.front(ctx, w, hV, t, info); } catch (e) { /* the arena's own foreground is optional */ } ctx.restore(); }
    drawLayer(ctx, S, tl, 'marker');
    drawShots(ctx, S, tl);
    drawLayer(ctx, S, tl, 'front');
    drawShotHits(ctx, S, tl);
    ctx.restore();
    // screen-space text (never shaken)
    ctx.save();
    drawPops(ctx, S, tl);
    drawTags(ctx, S, tl);
    if (S.weak) weakCallout(ctx, S, S.weak.at(tl), bump(tl, S.weak.t0, S.weak.t0 + 0.3, S.weak.t1 - 0.4, S.weak.t1));
    const TITLES = {
      p1: ['PHASE 1  AWAKENING', '100-66%'], p2: ['PHASE 2  ASCENSION', '66-33%'], p3: ['PHASE 3  TOTALITY', '33-0%'],
      minion: ['TEMPLE SENTINEL', 'MINION'], mega: ['ECLIPSE TITAN', 'MEGA FORM'], sizes: ['ECLIPSE WARDEN', 'SIZE WITH CROWD'],
      turn: ['3D TURN', 'A REAL ROTATION'], damage: ['DAMAGE LOOKS', 'FOUR STAGES'],
    };
    phaseTag(ctx, S, TITLES[view][0], TITLES[view][1], view === 'mega' || view === 'p3' ? '#c9a6ff' : '#ffd36b');
    ctx.restore();
  }

  // ======================================================================================
  // THE GAME'S POSE (Plan C task C10, edit a; ruling C10-N2). With s.game the boss is drawn from the boss script:
  // s.pose is public/wb/boss-script.js artPoseAt's module-shaped pose (t, x01, groundY01, face, headFace, turnStep,
  // lean, tilt, oz where the script sets them, pose (the weights makeQ / titanQ read), alt in tank heights, phase,
  // size (none in the mega form, which drawMega draws at its own size) and mega) and s.P the projection ({x(x01),
  // y(y01), u}). The drawing side adds what the script's header says it adds: x = P.x(x01), groundY = P.y(groundY01),
  // u (s.u, else P.u), alt x u, hp (s.hp, default 1; the damage stage follows from it) and reduced (s.reduced);
  // s.qaPart, s.qaWorld, s.qaBone, s.cine and s.quality pass through. Without s.game, s is drawn exactly as before.
  // ======================================================================================
  function gameS(s) {
    if (!s || !s.game) return s;
    const a = s.pose, P = s.P;
    if (!a || typeof a !== 'object' || typeof a.x01 !== 'number' || typeof a.groundY01 !== 'number') throw new TypeError('warden: s.game needs s.pose, the boss script\'s artPoseAt pose (with its x01 and groundY01)');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function') throw new TypeError('warden: s.game needs s.P = {x(x01), y(y01), u}');
    const u = s.u > 0 ? s.u : P.u;
    if (!(u > 0)) throw new TypeError('warden: s.game needs a tank height in px, s.u or s.P.u');
    const o = {};
    for (const k of Object.keys(a)) {
      if (k === 'x01' || k === 'groundY01') continue;
      const v = a[k];
      o[k] = Array.isArray(v) ? v.slice() : v && typeof v === 'object' ? Object.assign({}, v) : v;
    }
    o.x = P.x(a.x01); o.groundY = P.y(a.groundY01); o.u = u;
    if (a.alt !== undefined) o.alt = a.alt * u;
    o.hp = typeof s.hp === 'number' ? s.hp : 1;
    o.reduced = !!s.reduced;
    for (const k of ['qaPart', 'qaWorld', 'qaBone', 'cine', 'quality']) if (s[k] !== undefined) o[k] = s[k];
    return o;
  }
  // the weak spot's core where draw / drawMega draw it: {x, y, r} in px, r the eclipse core's gold ring (coreArt: R0
  // 7.2, the ring's outer edge 1.42 R0) at its drawn scale, narrowed to the ring's equal area as the housing turns
  // from the camera (its normal, as the light reads it). The core's glow grows with q.expose; that growth is the
  // boss script's to add (weakSpotAt), never drawn into this circle
  const QA_CORE_R = 7.2 * 1.42;
  function coreAt(s, mega) {
    s = s || {};
    const { H, q } = qFor(s, mega), k = H / 100;
    q.altU = q.alt / k;
    const rig = wardenRig(q), c = figPt(num(s.x, 0), num(s.groundY, 0), k, rig.core), cz = mv(CAM0, rig.core[0], rig.core[1], rig.core[2])[2];
    const n = mv(CAM0, ...mv(rig.coreT.m, 0, 0, 1));
    return { x: c.x, y: c.y, r: QA_CORE_R * k * rig.s3 * (F3 / Math.max(F3 * 0.25, F3 - cz)) * Math.sqrt(Math.max(0, n[2])) };
  }

  // ======================================================================================
  // THE BONE PASS (Plan C task C10, edit e; rulings C9-F4, C10-N4, C10-N13 1.8, A4, A5, A10, C10-N16). draw and
  // drawMega answer a bone pass instead of drawing the body when s.qaPart or s.qaBone is set (the game's s.game
  // pose, gameS, or a bare s); without them they draw as before.
  //   s.qaPart 'body' | 'arm1' | 'arm2' | 'arm3' | 'arm4': only that part's bones (the part a bone id starts with:
  //     public/wb/boss-script.js BONES.warden) under the inverse of the part's C9-F4 frame (boss-script.js derive:
  //     translate by -joint, rotate by -rot, scale by 1 / scale), or where it stands with s.qaWorld (the c10
  //     coverage case); answers { qa: the frame {x, y, rot, scale}, near }.
  //   s.qaBone: a bone id, drawn alone on ctx, or {boneId: ctx2d}, each bone named drawn on its own context from
  //     one evaluation of the rig (the others drawn nowhere), in the world; answers { qa: {boneId: {m, w: null,
  //     box}} (one id: its frame, or null when nothing of it is drawn), cam: {ox, oy, D: F3, mn: 0.25, kz: 1 / k},
  //     near (the flank toward the viewer: 1 when it faces right, q.mw < 0.5) }.
  // The figure is built by the approved builders (addWarden, and addSuit and addTiers for the mega form, as
  // drawWardenFigure and drawTitanFigure build it at the hp drawn) with each mesh tagged with the bone it rides (QB.cur,
  // qaTag; the tags are read only here). A bone's pixels are its meshes' silhouettes, flat and opaque (a hit volume is
  // what a shell can strike): each mesh its faces as drawMeshItem keeps them (those toward the camera), a Sun
  // Chakram's eight blades too (its decal, drawn past the disc's rim), and the vines as they are drawn. The bones
  // (BONES.warden): body_hips (the kilt, the belt and its buckle, the belt's two vines), body_tabard, body_torso (the
  // abdomen, the neck, a great arm's shoulder ball), body_chest (the chest, the core's housing, the side panels and
  // their sockets, the shoulder vine, the relic breastplate), body_head (the jaw, mask, brow, ears, the headdress
  // tiers, the far fin, the crest's spikes 1-3, the jewel, the relic crown and its visor), body_fin0 / body_fin0broken
  // (the near fin, whole and broken), body_spike0 / body_spike4 (the crest spikes that break off), body_halo (the
  // halo's stone segments and rays that stay), body_haloGap3 / body_haloGap4 (those stage 3 / 4 knocks out),
  // body_haloCore (the gold ring and the eclipse disc), per pauldron its trim and top (body_pauldL / R; a relic
  // pauldron whole) and its base, chipped base and spike, per leg thigh, shin, knee and foot (the ankle rides it), the
  // great arms' body_ML / MR upper, elbow, fore (with its bracer) and hand, body_ring (the four arcs and their
  // clamps), body_tier0-5; arm1-arm4 (the rig's UL, UR, LL, LR) upper, elbow, fore (with its bracer), the upper arms'
  // handFist / handOpen, the lower arms' hand, stump (with its broken end, from stage 4) and the mega form's chakram.
  // Never a bone's: the shadow, the glows, the core's and the eyes' light, the orb forming, the halo's light, the
  // ring's fire, the Black Sun, the damage's falling chunks and dust. m is the row-major 3 x 4 matrix from the bone's
  // local frame (world units at w = 1) to the camera's (X, Y, Z), k (CAM0 Fb): Fb the bone's frame (wdFrames), k the
  // px a design unit; w = D / max(0.25 D, D - Z / k) (figPt's). box [x0, y0, z0, x1, y1, z1] is the bone-local bounds
  // of its meshes' vertices (a chakram's blade tips, a vine's points padded by 5 design units for its leaves and
  // stroke), with 2 world units of slack, and of nothing else (ruling C10-N16 (3)).
  // ======================================================================================
  const QA_PARTS = ['body', 'arm1', 'arm2', 'arm3', 'arm4'];
  // ---- the bone frames (ruling C10-N13): public/wb/boss-script.js and boss-warden.js hold this same code -------------
  // Fb = [T.m diag(kx, ky, kz) | T.p]: the rig's frame T of a piece (design units), its axes scaled to world units
  // (k = 1 / K0, K0 the world units a design unit) and a stretched piece's y (a limb shaft) by its drawn length over
  // its rest length L0 too; a bone's m is K0 (CAM0 Fb)
  const fbOf = (T, kx, ky, kz) => { const m = T.m, p = T.p; return [m[0] * kx, m[1] * ky, m[2] * kz, p[0], m[3] * kx, m[4] * ky, m[5] * kz, p[1], m[6] * kx, m[7] * ky, m[8] * kz, p[2]]; };
  function boneM(Fb, K0) {
    const C = CAM0, m = new Array(12);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i * 4 + j] = K0 * (C[i * 3] * Fb[j] + C[i * 3 + 1] * Fb[4 + j] + C[i * 3 + 2] * Fb[8 + j]);
    return m;
  }
  const WD_ARMS = { arm1: 'UL', arm2: 'UR', arm3: 'LL', arm4: 'LR' }, WD_TIER0 = [0, 3, 5];
  // One part's frames (BONES.warden[part]'s ids; null where the module draws nothing of the bone), from the rig the
  // module draws: addWarden's legs, hips, tabard, torso, chest, head, fins, crest spikes, halo, pauldrons and arms
  // (addArm), the worn relics (relicSockets, addRelic) and the Titan's tiers (addTiers)
  function wdFrames(rig, q, mega, K0, part) {
    const k = 1 / K0, F = {}, st = q.stage, suit = q.suit || {}, s3 = rig.s3;
    const rigid = (T) => fbOf(T, k, k, k);
    const seg = (a, b, hint, L0) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1e-3; return fbOf({ m: mAlign(d, hint), p: a }, k, (L / L0) * k, k); };
    const joint = (p, d, hint) => rigid(tf(p[0], p[1], p[2], mM(mAlign(d, hint), mSc(s3, s3, s3))));
    const hdOf = (A) => n3(A.h[0] - A.e[0], A.h[1] - A.e[1], A.h[2] - A.e[2]);
    if (part === 'body') {
      const { root, hips, torso, head, halo } = rig, chestT = tMov(torso, 0, q.breathe * 0.6, 0), spinT = tRot(halo, mZ(q.spin));
      F.body_hips = rigid(hips);
      F.body_tabard = rigid(tM(tMov(hips, 0, -37, 14.2), { m: mM(mZ(q.tabardRoll), mX(-q.tabard)), p: [0, 0, 0] }));
      F.body_torso = rigid(torso);
      F.body_chest = rigid(chestT);
      F.body_head = rigid(head);
      F.body_fin0 = st >= 3 ? null : rigid(head);
      F.body_fin0broken = st >= 3 ? rigid(head) : null;
      F.body_spike0 = suit.crown || st >= 4 ? null : rigid(head);
      F.body_spike4 = suit.crown || st >= 3 ? null : rigid(head);
      F.body_halo = rigid(spinT);
      F.body_haloCore = rigid(halo);
      F.body_haloGap3 = st >= 3 ? null : rigid(spinT);
      F.body_haloGap4 = st >= 4 ? null : rigid(spinT);
      for (let s = 0; s < 2; s++) {
        const sd = s ? 1 : -1, id = 'body_pauld' + (s ? 'R' : 'L'), lead = (sd < 0) === (q.mw < 0.5);
        if (s === 0 ? suit.pauldL : suit.pauldR) {
          F[id] = rigid(tMov(tPiv(chestT, sd * 30, -66, 0, mZ(sd * 0.06)), sd * 30, -66, 0));
          F[id + 'base'] = null; F[id + 'chip'] = null; F[id + 'spike'] = null;
        } else {
          const PT = rigid(tPiv(chestT, sd * 30, -66, 0, mZ(sd * 0.08 * c01(q.open))));
          F[id] = PT; F[id + 'base'] = st >= 2 && lead ? null : PT; F[id + 'chip'] = st >= 2 && lead ? PT : null; F[id + 'spike'] = st >= 3 && lead ? null : PT;
        }
      }
      const hint = mv(root.m, 0, 0, 1);
      for (const L of rig.legs) {
        const x = L.sd < 0 ? 'L' : 'R';
        F['body_thigh' + x] = seg(L.hip, L.knee, hint, 16.6);
        F['body_shin' + x] = seg(L.knee, L.ank, hint, 16.6);
        F['body_knee' + x] = joint(L.knee, n3(L.ank[0] - L.knee[0], L.ank[1] - L.knee[1], L.ank[2] - L.knee[2]), hint);
        F['body_foot' + x] = rigid(L.foot);
      }
      const hintM = mv(torso.m, 0, 0, 1);
      for (const key of ['ML', 'MR']) {
        const A = (key === 'ML' ? suit.armL : suit.armR) ? rig.arms[key] : null, p = 'body_' + key;
        if (!A) { F[p + 'upper'] = null; F[p + 'elbow'] = null; F[p + 'fore'] = null; F[p + 'hand'] = null; continue; }
        const hd = hdOf(A);
        F[p + 'upper'] = seg(A.s, A.e, hintM, 20); F[p + 'elbow'] = joint(A.e, hd, hintM); F[p + 'fore'] = seg(A.e, A.h, hintM, 20); F[p + 'hand'] = joint(A.h, hd, hintM);
      }
      F.body_ring = suit.arc0 || suit.arc1 || suit.arc2 || suit.arc3 ? rigid(tRot(halo, mZ(q.ringSpin || 0))) : null;
      for (let n = 0; n < 6; n++) F['body_tier' + n] = null;
      if (mega && q.tiers > 0.01) {
        const rows = [[-25, 0, 25], [-13, 13], [0]], t = q.t, alt = q.altU || 0;
        for (let j = 0; j < 3; j++) for (let c = 0; c < rows[j].length; c++) {
          const x = rows[j][c] * s3, rise = c01(q.tiers * 1.6 - j * 0.25 - c * 0.1), y = lerp(10, -alt + 6 + j * 7 * s3 * 0.9, eo(rise)) + Math.sin(t * 1.3 * q.mo + j * 1.7 + c) * 1.2;
          F['body_tier' + (WD_TIER0[j] + c)] = rigid(tf(x, y, (c - (rows[j].length - 1) / 2) * 3 - j * 2, mM(mY(0.12 * Math.sin(j + c)), mSc(s3, s3, s3))));
        }
      }
      return F;
    }
    const key = WD_ARMS[part];
    if (!key) throw new RangeError('warden: no part ' + String(part) + ' (the parts: body, arm1, arm2, arm3, arm4)');
    const A = rig.arms[key], hint = rig.fwdT, hd = hdOf(A), p = part + '_', broken = st >= 4 && key === (q.mw < 0.5 ? 'LL' : 'LR');
    F[p + 'upper'] = seg(A.s, A.e, hint, 20);
    F[p + 'elbow'] = joint(A.e, hd, hint);
    F[p + 'fore'] = broken ? null : seg(A.e, A.h, hint, 20);
    if (key[0] === 'U') {
      const open = q.open > 0.5;
      F[p + 'handFist'] = open ? null : joint(A.h, hd, hint);
      F[p + 'handOpen'] = open ? joint(A.h, hd, hint) : null;
      return F;
    }
    F[p + 'hand'] = broken ? null : joint(A.h, hd, hint);
    const Lf = Math.hypot(A.h[0] - A.e[0], A.h[1] - A.e[1], A.h[2] - A.e[2]);
    F[p + 'stump'] = broken ? seg(A.e, [A.e[0] + hd[0] * Lf * 0.42, A.e[1] + hd[1] * Lf * 0.42, A.e[2] + hd[2] * Lf * 0.42], hint, 8) : null;
    F[p + 'chakram'] = (key === 'LL' ? suit.chakL : suit.chakR) ? rigid(tRot(handT(A, hint), mZ(q.t * 5.5 * q.mo))) : null;
    return F;
  }
  function qaPose(ctx, s, mega) {
    const { H, q } = qFor(s, mega), k = H / 100, x = num(s.x, 0), gy = num(s.groundY, 0);
    if (!(H > 2) || !isFinite(x) || !isFinite(gy)) throw new RangeError('warden qa: no figure to draw (H ' + H + ', x ' + x + ', groundY ' + gy + ')');
    q.altU = q.alt / k;
    const Pal = palette(mega ? 0.5 : q.phase === 3 ? 1 : 0, q.hit, q.dim, q.phase === 3 ? 'violet' : 'sun');
    wardenMeshes();
    const rig = wardenRig(q), prevK = K, prevCur = CUR;
    K = k;
    try {
      rBegin(ctx, x, gy, k, undefined, Pal);
      CUR = { q, P: Pal };
      QB = { cur: null };
      addWarden(rig, q, Pal, {});
      if (mega) { addSuit(rig, q, Pal, q.suit); addTiers(rig, q, q.tiers, undefined); }
      QB = null;
      const F = {}, items = {};
      for (const p of QA_PARTS) Object.assign(F, wdFrames(rig, q, mega, k, p));
      for (const it of R.items) {
        if (it.bone == null) continue;
        if (!F[it.bone]) throw new Error('warden qa: a piece of ' + it.bone + ', which has no frame');
        (items[it.bone] = items[it.bone] || []).push(it);
      }
      for (const id of Object.keys(F)) if (F[id] && !items[id]) throw new Error('warden qa: ' + id + ' has a frame and nothing drawn');
      const near = q.mw < 0.5 ? 1 : -1;
      if (s.qaPart !== undefined) {
        if (QA_PARTS.indexOf(s.qaPart) < 0) throw new RangeError('warden qaPart: body, arm1, arm2, arm3 or arm4, not ' + String(s.qaPart));
        const A = s.qaPart === 'body' ? null : rig.arms[WD_ARMS[s.qaPart]];
        const j = A ? A.s : tP(rig.hips, 0, -50, 0), b = A ? A.h : tP(rig.hips, 0, -100, 0);
        const p = figPt(x, gy, k, j), e = figPt(x, gy, k, b), cz = mv(CAM0, j[0], j[1], j[2])[2];
        const fr = { x: p.x, y: p.y, rot: Math.atan2(e.y - p.y, e.x - p.x), scale: F3 / Math.max(F3 * 0.25, F3 - cz) };
        ctx.save();
        if (!s.qaWorld) { ctx.scale(1 / fr.scale, 1 / fr.scale); ctx.rotate(-fr.rot); ctx.translate(-fr.x, -fr.y); }
        for (const id of Object.keys(items)) if (id.split('_')[0] === s.qaPart) qaPaint(ctx, items[id]);
        ctx.restore();
        return { qa: fr, near };
      }
      const qb = s.qaBone, one = typeof qb === 'string', layers = one ? { [qb]: ctx } : qb;
      if (!layers || typeof layers !== 'object') throw new TypeError('warden qaBone: a bone id, or {boneId: ctx2d}');
      const out = {};
      for (const id of Object.keys(F)) {
        const Fb = F[id];
        if (!Fb) continue;
        const m = boneM(Fb, k), cols = [[m[0], m[4], m[8]], [m[1], m[5], m[9]], [m[2], m[6], m[10]]], o = [m[3], m[7], m[11]];
        const l2 = cols.map((c) => c[0] * c[0] + c[1] * c[1] + c[2] * c[2]), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        // a camera-space point (design units), padded by r world units
        const add = (c, r) => {
          const d = [c[0] * k - o[0], c[1] * k - o[1], c[2] * k - o[2]];
          for (let i = 0; i < 3; i++) {
            const l = (cols[i][0] * d[0] + cols[i][1] * d[1] + cols[i][2] * d[2]) / l2[i], e = r / Math.sqrt(l2[i]) + 2;
            if (l - e < box[i]) box[i] = l - e;
            if (l + e > box[i + 3]) box[i + 3] = l + e;
          }
        };
        for (const it of items[id]) {
          if (it.vine) { for (const w of it.vine) add(mv(CAM0, w[0], w[1], w[2]), 5 * k); continue; }
          const cv = it.cv;
          for (let i = 0; i < cv.length; i += 3) add([cv[i], cv[i + 1], cv[i + 2]], 0);
          if (it.chak) for (let i = 0; i < 16; i++) for (const z of [-1.3, 1.3]) add(qaLocal(it, Math.cos((i / 16) * TAU) * 12, Math.sin((i / 16) * TAU) * 12, z), 0);
        }
        out[id] = { m, w: null, box };
        if (layers[id]) qaPaint(layers[id], items[id]);
      }
      return { qa: one ? out[qb] || null : out, cam: { ox: x, oy: gy, D: F3, mn: 0.25, kz: 1 / k }, near };
    } finally { QB = null; R = null; CUR = prevCur; K = prevK; }
  }
  // a mesh item's local point in camera space (design units)
  const qaLocal = (it, x, y, z) => { const c = mv(it.m, x, y, z); return [c[0] + it.p[0], c[1] + it.p[1], c[2] + it.p[2]]; };
  // a bone's pieces, flat and opaque: a mesh's faces toward the camera (drawMeshItem's), each wound one way so one
  // nonzero fill joins them, and a chakram's blades on its visible face; a vine as it is drawn
  function qaPaint(g, list) {
    g.save();
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000';
    const poly = (pts) => {
      let ar = 0;
      for (let j = 0; j < pts.length; j++) { const a = pts[j], b = pts[(j + 1) % pts.length]; ar += a[0] * b[1] - b[0] * a[1]; }
      const n = pts.length;
      for (let j = 0; j < n; j++) { const p = pts[ar >= 0 ? j : n - 1 - j]; if (j) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); }
      g.closePath();
    };
    for (const it of list) {
      if (it.vine) { g.save(); it.fn(g); g.restore(); continue; }
      const { M, cv, sv, cc, o } = it;
      if ((o.alpha == null ? 1 : o.alpha) < 0.01) continue;
      g.beginPath();
      for (const fc of M.f) {
        const I = fc.i, m = I.length;
        let nx = 0, ny = 0, nz = 0, fx = 0, fy = 0, fz = 0;
        for (let j = 0; j < m; j++) {
          const a = I[j] * 3, b = I[(j + 1) % m] * 3;
          nx += (cv[a + 1] - cv[b + 1]) * (cv[a + 2] + cv[b + 2]); ny += (cv[a + 2] - cv[b + 2]) * (cv[a] + cv[b]); nz += (cv[a] - cv[b]) * (cv[a + 1] + cv[b + 1]);
          fx += cv[a]; fy += cv[a + 1]; fz += cv[a + 2];
        }
        fx /= m; fy /= m; fz /= m;
        const nl = Math.hypot(nx, ny, nz); if (nl < 1e-6) continue;
        nx /= nl; ny /= nl; nz /= nl;
        if (nx * (fx - cc[0]) + ny * (fy - cc[1]) + nz * (fz - cc[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
        if (nx * -fx + ny * -fy + nz * (F3 - fz) <= 0) continue;          // faces away from the camera
        poly(I.map((v) => [sv[v * 2], sv[v * 2 + 1]]));
        if (it.chak && (fc.nm === 'F' || fc.nm === 'B')) {
          const z = M.v[I[0] * 3 + 2];
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * TAU;
            poly([[a - 0.2, 7.4], [a + 0.08, 12], [a + 0.22, 7.4]].map(([an, r]) => scr(qaLocal(it, Math.cos(an) * r, Math.sin(an) * r, z))));
          }
        }
      }
      g.fill();
    }
    g.restore();
  }

  // ======================================================================================
  // THE ATTACKS (Plan C task C10, edit c; ruling C10-N1): attacks[weaponId].draw(ctx, a, k, P) draws the AttackRecord
  // a, k seconds after a.t0, through P = { x(x01), y(y01), u, ground(x01) -> y01, from, layer: 'back' | 'front',
  // reduced, quality }: x01 / y01 fractions of the fight's frame (WB_FX .. WB_FX + WB_FW by WB_H world units,
  // public/wb/wb-const.js), u one tank height in px, from the boss's module-shaped pose (artPoseAt) at a.t0 + release
  // x (impactAt - t0) (attacks[id].release), 'back' drawn before the boss (the fires and scorch marks on the ground)
  // and 'front' after it. Optional: P.at(kk), the boss's module-shaped pose kk s after t0, which places what leaves
  // the boss when it lets go (without it, P.from). minion_sentinel's P.from is the Sentinel's {x01, face} (and y01,
  // its ground, else the ground under x01). The boss's hands and halo are placed as draw / drawMega place the body
  // through the same P (gameS), so what leaves it lines up with the body drawn. Markers, damage numbers, callouts,
  // shake and flash requests are not drawn here: C12 draws its own. P.quality 2 | 1 | 0 (default 2; ruling C10-N11)
  // thins each burst of particles to nq(n, quality) (aq): a blast's sparks and smoke puffs, a burst's rays, a fire's
  // embers, a meteor's rock chips, the stone wave's dust, the stomp's puffs, the Black Sun's debris and rays. The
  // orbs, flares, meteors, the Black Sun, the chakrams, the dart, the stone pillars, fires, rings and glows are the
  // attacks themselves, never thinned. The approved scene() draws its weapons through these same pieces (sunOrbFlight,
  // flamePatch, groundBurst, stoneWave, flareArt, meteorArt, meteorBlast, blackSunArt, blackSunWell, blackSunBurst,
  // sunDartArt, shellBlast) with its own placements and times, so its frames are the frames it drew before. Here the
  // placements are DERIVED from the record (each rule marked below) and the art's own times are scaled into
  // [t0, impactAt] as the boss script scales the body's (ruling C9-F2): Tk = (impactAt - t0) / 1000, the boss lets
  // go kr s after t0 and the art's flight of F s from its release lands at the impact, so the art's time since the
  // release is rel = (k - kr) F / (Tk - kr) up to the impact, then at the art's own speed. kr is where the boss's own
  // pose (P.at, the script's) lets go: its charge falling to 0 (the orbs, the Black Sun), its halo's spread leaving
  // 1 (the Corona Flare) (relK); without P.at, or where the pose never does, release x Tk.
  // ======================================================================================
  const WFX = 18900, WFW = 12000;                      // public/wb/wb-const.js WB_FX, WB_FW
  const mx01 = (wx) => (wx - WFX) / WFW;
  // the effects' stage S for one frame of an attack: L.u, L.G (the ground under a px x), L.w and L.h (the frame's px),
  // reduced, tl (k: the effects' own flicker) and atkQ (P.quality, for aq); gx a world x in px
  function atkS(a, k, P, boss) {
    if (!a || typeof a !== 'object') throw new TypeError('warden attacks: a is an AttackRecord');
    if (!P || typeof P.x !== 'function' || typeof P.y !== 'function' || !(P.u > 0) || typeof P.ground !== 'function') throw new TypeError('warden attacks: P = {x(x01), y(y01), u, ground(x01), from, layer}');
    if (P.layer !== 'back' && P.layer !== 'front') throw new TypeError('warden attacks: P.layer is \'back\' or \'front\', not ' + String(P.layer));
    if (boss && (!P.from || typeof P.from !== 'object' || typeof P.from.x01 !== 'number')) throw new TypeError(`warden ${a.weapon}: P.from, the boss's artPoseAt pose at release`);
    const x0 = P.x(0), fw = P.x(1) - x0;
    return {
      L: { u: P.u, G: (x) => P.y(P.ground((x - x0) / fw)), w: fw, h: P.y(1) - P.y(0) },
      reduced: !!P.reduced, tl: k, atkQ: P.quality === 0 || P.quality === 1 ? P.quality : 2,
      Tk: (a.impactAt - a.t0) / 1000, gx: (wx) => P.x(mx01(wx)),
    };
  }
  const circlesOf = (a, id) => {
    const cs = (a.markers || []).filter((m) => m && m.k === 'circle');
    if (!cs.length) throw new RangeError(`warden ${id}: record ${a.id} has no circle marker`);
    return cs;
  };
  const stripsOf = (a, id) => {
    const ss = (a.markers || []).filter((m) => m && m.k === 'strip');
    if (!ss.length) throw new RangeError(`warden ${id}: record ${a.id} has no strip marker`);
    return ss;
  };
  // the boss's pose kk s after t0 (P.at), else the release pose (P.from)
  const poseAtK = (P, kk) => (typeof P.at === 'function' ? P.at(kk) : P.from);
  // the boss's figure at a module-shaped pose, placed through P as draw / drawMega place it (gameS): its ground point,
  // H, k, q, rig and a figure-frame point's px
  function figOf(pose, P) {
    const s = gameS({ game: true, pose, P, u: P.u, reduced: !!P.reduced }), mega = !!pose.mega, { H, q } = qFor(s, mega), k = H / 100;
    q.altU = q.alt / k;
    return { x: s.x, gy: s.groundY, H, k, q, rig: wardenRig(q), pt: (p) => figPt(s.x, s.groundY, k, p) };
  }
  // where the boss lets go, k s after t0 (the header): the first moment its weight w leaves its hold, read from P.at
  // on 32 steps over [0, Tk] and bisected; once per record (KR)
  const RELW = { sunfire_orbs: 'charge', corona_flare: 'spread', black_sun: 'charge' };
  const KR = new WeakMap();
  function relK(a, P, id, Tk) {
    const w = RELW[id], fb = ATTACKS[id].release * Tk;
    if (!w || typeof P.at !== 'function' || !(Tk > 0)) return fb;
    if (KR.has(a)) return KR.get(a);
    // the hold: the charge above 0, or the halo's spread (the Titan's reach, the spread its arms take) at 1
    const held = (kk) => {
      const p = P.at(kk), q = (p && p.pose) || {};
      return w === 'spread' ? (q.spread !== undefined ? q.spread : q.reach || 0) >= 1 : (q.charge || 0) > 0;
    };
    let lo = -1, hi = -1;
    for (let i = 0; i <= 32; i++) { const kk = (Tk * i) / 32; if (held(kk)) lo = kk; else if (lo >= 0) { hi = kk; break; } }
    let kr = fb;
    if (hi >= 0) { for (let n = 0; n < 30; n++) { const m = (lo + hi) / 2; if (held(m)) lo = m; else hi = m; } kr = hi; }
    KR.set(a, kr);
    return kr;
  }
  // the art's time since the release (the header)
  const relOf = (k, kr, Tk, F) => (k <= Tk && Tk - kr > 1e-6 ? ((k - kr) * F) / (Tk - kr) : F + (k - Tk));

  // ---- sunfire_orbs (viewP1 :orbVolley 3.05, 9.95; viewP3 4.95): the orbs leave the front hand at the release and
  // the first lands 1.5 s later (Totality's 1.2 s), each next one 0.12 s behind; each lights a fire ----
  const ORB = { release: 1.1 / 2.6, F: 1.5, F3: 1.2, burn: 6 };
  function drawOrbs(ctx, a, k, P) {
    const S = atkS(a, k, P, true), cs = circlesOf(a, 'sunfire_orbs'), u = S.L.u, Tk = S.Tk, kr = relK(a, P, 'sunfire_orbs', Tk), fr = poseAtK(P, kr);
    const F = fr.phase === 3 && !fr.mega ? ORB.F3 : ORB.F, rel = relOf(k, kr, Tk, F), g = S.L.h * 0.85;
    let h = null;
    cs.forEach((c, j) => {
      // DERIVED: orb j from the front hand at the release (frontHand: the upper hand on the facing side) to circle j's
      // centre on the ground, j x 0.12 s behind the first (orbVolley); its fire burns the 6 s the server's patch
      // hurts (WEAPONS.sunfire_orbs.patch.forMs; the scene's 2.6 s)
      const tx = S.gx(c.x), ty = S.L.G(tx), T1 = F + j * 0.12, ag = rel - T1;
      if (P.layer === 'back') { if (ag >= 0 && ag <= ORB.burn) flamePatch(ctx, S, tx, ag, ORB.burn, a.seed * 10 + j); return; }
      if (rel >= 0 && rel < T1) {
        if (!h) { const f = figOf(fr, P); h = f.pt(f.rig.arms[f.q.mw < 0.5 ? 'UR' : 'UL'].h); }
        const p = lob(h, { x: tx, y: ty }, T1, g)(rel);
        ctx.save(); ctx.translate(p.x, p.y); sunOrbFlight(ctx, u * 0.32, k * 3 + j, S.reduced ? 0.45 : 1, p.ang); ctx.restore();
      }
      if (ag >= 0 && ag <= 0.6) groundBurst(ctx, S, tx, ty, ag, u * 0.95, '255,170,70');
    });
  }
  // ---- temple_stomp (viewP1 5.6): the slam at the impact; a wave of stone pillars runs along each strip for 1.1 s
  // and dust puffs round the feet for 0.8 s ----
  function drawStomp(ctx, a, k, P) {
    const S = atkS(a, k, P, true), ss = stripsOf(a, 'temple_stomp'), u = S.L.u, ag = k - S.Tk;
    if (P.layer !== 'front' || ag < 0 || ag > 1.1) return;
    // DERIVED: the boss where it stands at the slam; each wave from its strip's end nearer the boss to the far end
    // (the scene's zones run from beside the boss outward)
    const x = P.x(poseAtK(P, S.Tk).x01);
    for (const m of ss) {
      const e0 = S.gx(m.x0), e1 = S.gx(m.x1), near = Math.abs(e0 - x) <= Math.abs(e1 - x) ? e0 : e1, far = near === e0 ? e1 : e0;
      stoneWave(ctx, S, near, far >= near ? 1 : -1, far, ag, palette(0, 0, 0, 'sun'));
    }
    if (ag <= 0.8) for (let i = 0, n = aq(S, 6); i < n; i++) puff(ctx, x + (i - 2.5) * u * 0.6, S.L.G(x) - u * 0.2 - ag * u * 0.6, u * (0.3 + ag * 0.5), i, '130,120,104', (1 - ag / 0.8) * 0.8);
  }
  // ---- corona_flare (viewP2 :coronaAt 2.6, 9.6): the halo blazes and its flares leave it at the release; the first
  // lands 38 / 90 s later (coronaFirst) ----
  const CORONA = { release: 1.3 / (1.3 + 38 / 90), F: 38 / 90, n: 5 };
  function drawCorona(ctx, a, k, P) {
    const S = atkS(a, k, P, true), ss = stripsOf(a, 'corona_flare'), u = S.L.u, Tk = S.Tk, kr = relK(a, P, 'corona_flare', Tk), rel = relOf(k, kr, Tk, CORONA.F);
    let c = null;
    if (P.layer === 'front' && rel >= 0 && rel < Math.max(0.5, CORONA.F)) {
      // DERIVED: the flares leave the halo's centre (wardenPoint 0, -88, coronaAt's) at the release
      const f = figOf(poseAtK(P, kr), P);
      c = wardenPoint(f.x, f.gy, f.H, f.q, 0, -88);
      if (rel <= 0.5) glow(ctx, c.x, c.y, u * 3.4, '255,200,110', (S.reduced ? 0.2 : 0.38) * (1 - rel / 0.5));
    }
    ss.forEach((m, si) => {
      for (let i = 0; i < CORONA.n; i++) {
        // DERIVED: five flares a strip, at its fifths' middles, all landing at the impact on coronaAt's arc (g 1.25 of
        // the frame's height); each lights a short fire (0.8 s) and bursts (0.7 s)
        const lx = S.gx(m.x0 + ((m.x1 - m.x0) * (i + 0.5)) / CORONA.n), ly = S.L.G(lx), ag = rel - CORONA.F;
        if (P.layer === 'back') { if (ag >= 0 && ag <= 0.8) flamePatch(ctx, S, lx, ag * 0.9, 0.8, a.seed + (si * CORONA.n + i) * 3); continue; }
        if (c && rel < CORONA.F) {
          const p = lob(c, { x: lx, y: ly }, CORONA.F, S.L.h * 1.25)(rel);
          ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); flareArt(ctx, u * 0.26); ctx.restore();
        }
        if (ag >= 0 && ag <= 0.7) groundBurst(ctx, S, lx, ly, ag, u * 0.55, '255,200,110');
      }
    });
  }
  // ---- shadow_meteors (viewP3: one every 1.1 s): each meteor falls 0.8 s out of the eclipse onto its circle ----
  function drawMeteors(ctx, a, k, P) {
    const S = atkS(a, k, P, true), cs = circlesOf(a, 'shadow_meteors'), u = S.L.u, top = P.y(0) - S.L.h * 0.12;
    cs.forEach((c, i) => {
      // DERIVED: circle i's meteor lands at its own m.at (the server's, apartMs apart), else at the impact; it falls
      // from 0.32 of the frame's height to one side (hash(seed)) and 0.12 of it above the frame (the scene's), its
      // blast the scene's 1.35 tank heights, its scorch 2.4 s
      const tI = typeof c.at === 'number' ? (c.at - a.t0) / 1000 : S.Tk, x = S.gx(c.x), gy = S.L.G(x), seed = a.seed + i * 9, R = u * 1.35, ag = k - tI;
      if (P.layer === 'back') {
        if (ag >= 0 && ag <= 2.4) {
          const e = 1 - ag / 2.4;
          glow(ctx, x, gy, R * 1.2, '160,100,255', 0.45 * e, 0.3);
          ctx.save(); ctx.fillStyle = 'rgba(14,8,20,' + (0.5 * e).toFixed(3) + ')'; ctx.beginPath(); ctx.ellipse(x, gy + 1, R * 0.8, u * 0.12, 0, 0, TAU); ctx.fill(); ctx.restore();
        }
        return;
      }
      const side = hash(seed) > 0.5 ? 1 : -1, sx = x + side * S.L.h * 0.32, fall = 0.8;
      if (ag >= -fall && ag < 0) {
        const k2 = Math.pow((ag + fall) / fall, 1.5);
        ctx.save(); ctx.translate(lerp(sx, x, k2), lerp(top, gy, k2)); meteorArt(ctx, u * 0.38 * lerp(0.42, 1, k2), k + i, S.reduced ? 0.45 : 1, Math.atan2(gy - top, x - sx)); ctx.restore();
      }
      if (ag >= 0 && ag <= 1.6) meteorBlast(ctx, S, x, gy, ag, R, seed);
    });
  }
  // ---- black_sun (viewMega: the charge from 0.6, the launch at 2.25, the burst at 6.0): it flies 0.8 s, pulls until
  // the impact and bursts there ----
  const BSUN = { release: 1.65 / 5.4, F: 3.75, fly: 0.8 };
  function drawBlackSun(ctx, a, k, P) {
    const S = atkS(a, k, P, true), c = circlesOf(a, 'black_sun')[0], u = S.L.u, Tk = S.Tk, kr = relK(a, P, 'black_sun', Tk), rel = relOf(k, kr, Tk, BSUN.F);
    if (P.layer !== 'front' || rel < 0) return;
    // DERIVED: it leaves the point over the upper hands (titanOrb) at the release and flies on buildMega's lob to 2.3
    // tank heights over the circle's centre, its size the Titan's (R0)
    const tx = S.gx(c.x), Pc = { x: tx, y: S.L.G(tx) - u * 2.3 }, R0 = ((13 * titanRigH(u)) / 100) * 0.6;
    if (rel < BSUN.fly) {
      const f = figOf(poseAtK(P, kr), P), r = f.rig, h1 = r.arms.UL.h, h3 = r.arms.UR.h;
      const p = lob(f.pt([(h1[0] + h3[0]) / 2, Math.min(h1[1], h3[1]) - 9 * r.s3, (h1[2] + h3[2]) / 2 + 4]), Pc, BSUN.fly, -S.L.h * 0.15)(rel);
      ctx.save(); ctx.translate(p.x, p.y); blackSunArt(ctx, R0 * (1 - 0.15 * rel), k, S.reduced ? 0.45 : 1, 1); ctx.restore();
    } else if (rel < BSUN.F) blackSunWell(ctx, S, Pc, rel - BSUN.fly, BSUN.F - BSUN.fly, R0);
    else if (rel - BSUN.F <= 1.3) blackSunBurst(ctx, S, Pc, rel - BSUN.F);
  }
  // a Sun Chakram in flight, R its blades' reach (RDEC.chakram's eight blades, gold ring and dark hub on the relic's
  // gold disc, turned by ph)
  function chakramArt(ctx, x, y, R, ph) {
    const Pl = palette(0.5, 0, 0, 'violet'), s = R / 12;
    glow(ctx, x, y, R * 1.5, '255,200,110', 0.35);
    ctx.save(); ctx.translate(x, y); ctx.rotate(ph); ctx.scale(s, s);
    for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU; fp(ctx, Pl.goldHi, [Math.cos(an - 0.2) * 7.4, Math.sin(an - 0.2) * 7.4, Math.cos(an + 0.08) * 12, Math.sin(an + 0.08) * 12, Math.cos(an + 0.22) * 7.4, Math.sin(an + 0.22) * 7.4]); }
    ngon(ctx, Pl.gold, 0, 0, 7.6, 16, 0);
    ring(ctx, Pl.goldDk, 0, 0, 4.4, 5.6, 16, 0);
    ngon(ctx, Pl.bDeep, 0, 0, 4.4, 16, 0);
    ctx.restore();
  }
  // ---- sun_chakrams (no approved choreography; the script's beat flares the arms over the throw's 1.6 s) ----
  const CHAK = { F: 1.6 };
  function drawChakrams(ctx, a, k, P) {
    const S = atkS(a, k, P, true), cs = circlesOf(a, 'sun_chakrams'), u = S.L.u, rel = relOf(k, 0, S.Tk, CHAK.F);
    if (P.layer !== 'front' || rel < 0) return;
    let f = null, hs = null;
    cs.forEach((c, i) => {
      // DERIVED: each chakram leaves the lower hand nearer its circle (where the worn one spins, handT) at t0, at the
      // worn one's size (12 design units), and arcs over to half a tank height above the circle's centre (a quadratic
      // through a point over the middle, raised by 0.35 of the run), spinning; a gold burst (0.5 s) and a blast (1 s)
      const tx = S.gx(c.x), ty = S.L.G(tx) - u * 0.5, ag = rel - CHAK.F;
      if (rel < CHAK.F) {
        if (!f) { f = figOf(poseAtK(P, 0), P); hs = ['LL', 'LR'].map((key) => f.pt(handT(f.rig.arms[key], f.rig.fwdT).p)); }
        const h = Math.abs(hs[0].x - tx) <= Math.abs(hs[1].x - tx) ? hs[0] : hs[1], e = rel / CHAK.F;
        const mx = (h.x + tx) / 2, my = Math.min(h.y, ty) - Math.abs(tx - h.x) * 0.35;
        const x = (1 - e) * (1 - e) * h.x + 2 * (1 - e) * e * mx + e * e * tx, y = (1 - e) * (1 - e) * h.y + 2 * (1 - e) * e * my + e * e * ty;
        chakramArt(ctx, x, y, 12 * f.k, rel * 14 * (S.reduced ? 0.45 : 1) * (tx < h.x ? -1 : 1));
        return;
      }
      if (ag <= 0.5) goldBurst(ctx, S, tx, ty, ag, u * 0.6);
      if (ag <= 1) shellBlast(ctx, S, tx, ty, ag, a.seed + i * 7, false);
    });
  }
  // ---- minion_sentinel (viewP2's and the minion view's darts): a sun dart off the spear's tip, 0.5 s in flight ----
  const DART = { flight: 0.5, blast: 0.7 };
  function drawDart(ctx, a, k, P) {
    const S = atkS(a, k, P, false), m = P.from, rel = relOf(k, 0, S.Tk, DART.flight);
    if (P.layer !== 'front' || rel < 0) return;
    if (!m || typeof m.x01 !== 'number') throw new TypeError('warden minion_sentinel: P.from is the Sentinel\'s {x01, face}');
    // DERIVED: the Sentinel where P.from puts it (on y01, else on the ground), its spear raised to throw
    // (sentinelSpear's tip with spearUp and spearThrow 1), at the strip's middle, else 3 tank heights ahead, 0.3 of a
    // tank height over the ground, on viewP2's lob (g 0.4 of the frame's height)
    const u = S.L.u, face = m.face === -1 ? -1 : 1, x = P.x(m.x01), gy = typeof m.y01 === 'number' ? P.y(m.y01) : S.L.G(x);
    const q = sentinelQ({ t: a.t0 / 1000, face, act: 'idle', reduced: S.reduced });
    q.spearUp = 1; q.spearThrow = 1; q.altU = 0;
    const p0 = figPt(x, gy, (MINION_X * u) / 100, spearTip(sentinelRig(q)));
    const st = (a.markers || []).find((q2) => q2 && q2.k === 'strip'), tx = st ? S.gx((st.x0 + st.x1) / 2) : x + face * 3 * u, ty = S.L.G(tx) - u * 0.3;
    if (rel < DART.flight) {
      const p = lob(p0, { x: tx, y: ty }, DART.flight, S.L.h * 0.4)(rel);
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.ang); sunDartArt(ctx, u * 0.22); ctx.restore();
    } else if (rel - DART.flight <= DART.blast) shellBlast(ctx, S, tx, ty, rel - DART.flight, 3, false);
  }
  const ATTACKS = {
    sunfire_orbs: { release: ORB.release, draw: drawOrbs },
    temple_stomp: { release: 1, draw: drawStomp },
    corona_flare: { release: CORONA.release, draw: drawCorona },
    shadow_meteors: { release: 0, draw: drawMeteors },
    black_sun: { release: BSUN.release, draw: drawBlackSun },
    sun_chakrams: { release: 0, draw: drawChakrams },
    minion_sentinel: { release: 0, draw: drawDart },
  };

  // ---------------------------------------------------------------------- public API
  const PORTRAIT = { face: 0.42 };
  function draw(ctx, s) {
    s = s || {};
    // (Plan C task C10, edit e) the bone pass (qaPose); edit f: the preview's pose probe is gone
    if (s.qaPart !== undefined || s.qaBone !== undefined) return qaPose(ctx, s, false);
    const u = num(s.u, 30), size = SIZE_MUL[s.size] ? s.size : 'S', H = BOSS_S * u * SIZE_MUL[size];
    const q = makeQ(s, H);
    // QA pass-through (Plan P task P2): s.oz, the depth swing of the scenes' p2/p3 figure-eight, as the
    // scenes set it (wardenState); without s.oz nothing changes (every reader of q.oz3 defaults it to 0).
    if (s.oz != null) q.oz3 = num(s.oz, 0);
    drawWardenFigure(ctx, num(s.x, 0), num(s.groundY, 0), H, q);
  }
  function drawMinion(ctx, s) {
    s = s || {};
    const u = num(s.u, 30), q = sentinelQ(s);
    drawSentinelFigure(ctx, num(s.x, 0), num(s.groundY, 0), MINION_X * u, q);
  }
  function drawMega(ctx, s) {
    s = s || {};
    // (Plan C task C10, edit e) the bone pass (qaPose); edit f: the preview's pose probe is gone
    if (s.qaPart !== undefined || s.qaBone !== undefined) return qaPose(ctx, s, true);
    const u = num(s.u, 30), H = titanRigH(u), q = titanQ(s, H);
    drawTitanFigure(ctx, num(s.x, 0), num(s.groundY, 0), H, q);
  }

  // ======================================================================================
  // THE ENTRANCE, THE VICTORY FINALE AND THE ESCAPE (Plan P task P16; spec 2.11, 2.16, 3.0, 3.5, 6.2, 6.12)
  //   entrance(ctx, s, k)  3.0 s: the ECLIPSE WARDEN wakes on the temple dais. It stands dark and still, head bowed and
  //                        arms low (out of the temple's shadow over 0-0.5 s); a band of gold light runs up its body
  //                        from the feet to the crown (0.6-2.6 s) as its glyphs fill with light and rings of glyph light
  //                        spread across the dais from its feet; its eyes ignite (1.6-2.1 s), it lifts its head and its
  //                        arms rise into s, the pose it wakes into, shaking stone dust off its shoulders. Its own
  //                        clock runs into that pose, so at k = 1 the frame is draw(ctx, s) exactly.
  //   finale(ctx, s, k)    4.0 s, the Victory finale from the pose of the final blow (s.mega: ECLIPSE TITAN). 0-1.2 s it
  //                        staggers (head and chest thrown back) and freezes (its clock stops); light floods its gold
  //                        glyphs and rises in its eyes, its crown jewel and round its eclipse core, while the frozen
  //                        dust and falling chips of its damage fade. 1.2-2.8 s the fissures crack open across the
  //                        chest, the mask, the kilt and the pauldrons with sunlight bursting out of each in shafts;
  //                        stone chunks break away one by one, light pouring from each hole, and tumble down onto the
  //                        dais; the halo slips its mount, drops behind it to the dais and rolls away on its rim. 2.8 s
  //                        the core flares like the diamond ring of an eclipse (a bead of light on a ring of gold, from
  //                        2.5 s; never white) over a gold and amber bloom and a ring of light, and the stone body bursts:
  //                        every part is flung out through depth, tumbling, lit afresh as it turns. 3.3-4.0 s the pieces
  //                        crash down on the dais and lie there, the halo topples flat, the dust drifts, and all of it
  //                        fades by 4.0 s. ECLIPSE TITAN first sheds its relics, 0.3-1.4 s, in the reverse of the fusion
  //                        order: the crown, the four arcs of the eclipse ring (its fire dies with them), the sun
  //                        chakrams, the breastplate, the pauldrons and the great arms; each heats at its socket, bursts
  //                        off with sparks and tumbles away, falling to the dais; then the same break-up, a bigger blast
  //                        (x1.3) and a wider ring (x1.45). At k = 0 the frame is draw(ctx, s) (drawMega) exactly.
  //   escape(ctx, s, k)    3.0 s, normal and mega: it ascends into the eclipse. It lifts its arms to the sky (the Titan
  //                        reaches up) and rises on its rune circle and its column of light (from 0.3 s), climbing ever
  //                        faster and growing smaller as it goes up and away, its glyphs blazing and gold motes rising
  //                        round it, until it fades into the eclipse's light (1.9-3.0 s). At k = 0 the frame is the pose
  //                        exactly.
  // Each returns { particles } (sparks, chips, dust and motes drawn, for the game's budget; the chunks, the halo, the
  // relics and the body's pieces are parts, not particles). k is clamped to [0, 1] (NaN reads as 0). s.quality 2 | 1 | 0
  // (default 2) draws 1, 0.6 or 0.35 of each particle system's live particles. s.reduced: the same lengths and beats,
  // calmer: no stagger, nothing travels (the glyphs' light, the light inside and the light-filled cracks stay; the halo,
  // the relics and at 2.8 s the body fade where they are; no chunks, no shafts), the blast is a soft bloom with no ring,
  // and the entrance and the escape fade in and out on the spot. A frame is a pure function of (s, k): nothing is kept
  // between calls and s is never written. Every part is drawn by the approved rig and painter (makeQ / titanQ,
  // wardenRig, addWarden, addRelic, the 3D renderer): the renderers change the pose (q), the halo's place, which relics
  // are worn and, after the blast, where each part of the list is (a rigid move in the camera's space, its facets lit
  // afresh). The new code builds no gradient or colour string per frame (unit glows cached per context, constant
  // colours under globalAlpha) and makes no canvas; a fade draws the figure once with every alpha it sets scaled by the
  // fade (faded()). The module never flashes or shakes the screen: the page does, from the beats (flash, shake).
  // animBounds(kind, size, mega) -> { l, r, top } in tank heights from the start pose's ground point (s.x, s.groundY):
  //   the reach of everything these renderers draw over the finale's first 2.8 s, the escape's first 1.5 s and the
  //   entrance's last 1.5 s, either facing, from every approved start pose (measured, rounded up).
  // ======================================================================================
  // QA switch (renderers.mjs, Plan P), the WB_POSE_PROBE pattern: off unless a QA page sets globalThis.WB_ANIM_FX, read
  // once at the start of every renderer call.
  //   false     the body alone, in the same poses (the parts that have left it stay gone): no new light, cracks,
  //             particles, free parts (the slipped halo, the chunks, the shed relics, the body's pieces after the blast)
  //             or blast. The comfort check's twin frame.
  //   'nofree'  everything but the free parts (the check that they never blink as the body bursts).
  let AFX = true, AFREE = true;
  const afxRead = () => { const m = globalThis.WB_ANIM_FX; AFX = m !== false; AFREE = AFX && m !== 'nofree'; };
  const kOf = (k) => (k > 0 ? (k < 1 ? +k : 1) : 0);
  // (Plan C task C10, edit d; ruling C10-N5) s.cine, the cinema's detail level, wins over s.quality: 0.35 or less draws
  // quality 0, 0.6 or less quality 1, more quality 2
  const qOf = (s) => (typeof s.cine === 'number' ? (s.cine <= 0.35 ? 0 : s.cine <= 0.6 ? 1 : 2) : s.quality === 0 || s.quality === 1 ? s.quality : 2);
  // (ruling C10-N5) QA tally, inert unless a QA page sets globalThis.WB_ANIM_TALLY to an array: each burst's drawn
  // count is pushed as [count, 1]. Changes no pixel.
  const tal = (r) => { const T = globalThis.WB_ANIM_TALLY; if (Array.isArray(T)) T.push([r, 1]); return r; };
  const win = (T, a, b) => c01((T - a) / (b - a));                 // 0 before a, 1 after b
  const h2 = (a, b) => hash(a * 7.31 + b * 19.17);
  const BLAST = 2.8, HALO_OFF = 1.3;                               // seconds into the finale

  // ---- new light: glows from unit gradients cached per context, lines and fills in constant colours -----------------
  // The glows' blue channel stays low, so screen-blending them never lifts a pixel to near-white (spec 6.2). Over the
  // core's lens (the brightest approved art) only the amber glow is used, and the core's own new light is drawn under
  // its housing, so the lens itself is never brightened.
  const A_RGB = { gold: [255, 196, 70], amber: [255, 140, 40], hot: [255, 220, 128] };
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
  const A_C = {
    gold: 'rgb(255,200,72)', hot: 'rgb(255,222,128)', amber: 'rgb(255,150,44)', crack: '#18141c', shaft: 'rgb(255,190,64)',
    dust: 'rgb(150,140,124)', dustN: 'rgb(112,102,124)', mote: 'rgb(255,214,110)',
  };
  const A_CHIPS = ['#ffd23f', '#ff9a3c', '#ffe08a', '#b8a888'];
  const A_STONE = ['#9a907e', '#b8a888', '#7d7466', '#c8b890'];

  // ---- particles: square chips and spark streaks, dust blobs (deterministic, seeded) ----------------------------------
  // Each system first finds its live particles, then draws the first floor(live x share) of them for s.quality, so a
  // lower quality never draws more than its share of the live count.
  function chips(ctx, x, y, age, n, seed, sp, life, g, sz, ql, a0, spread, cols) {
    if (!AFX || !(age >= 0) || age > life || !isFinite(x) || !isFinite(y)) return 0;
    const live = [];
    for (let i = 0; i < n; i++) { const L = life * (0.55 + 0.45 * h2(seed, i + 0.5)); if (age <= L) live.push(i, L); }
    const m = nq(live.length / 2, ql), ga = ctx.globalAlpha, C = cols || A_CHIPS;
    ctx.save(); ctx.lineCap = 'round';
    for (let j = 0; j < m; j++) {
      const i = live[j * 2], L = live[j * 2 + 1];
      const an = a0 + (h2(i, seed) - 0.5) * 2 * spread, v = sp * (0.35 + 0.65 * h2(seed + 3, i));
      const vx = Math.cos(an) * v, vy = Math.sin(an) * v, px = x + vx * age, py = y + vy * age + 0.5 * g * age * age;
      const f = 1 - age / L, s2 = sz * (0.6 + 0.6 * h2(i, seed + 7));
      ctx.globalAlpha = ga * Math.min(1, 1.5 * f);
      if (v > sp * 0.75 && age < L * 0.6) {
        ctx.strokeStyle = C[i % 4]; ctx.lineWidth = Math.max(0.8, s2 * 0.5);
        ctx.beginPath(); ctx.moveTo(px - vx * 0.035, py - (vy + g * age) * 0.035); ctx.lineTo(px, py); ctx.stroke();
      } else { ctx.fillStyle = C[i % 4]; ctx.fillRect(px - s2 / 2, py - s2 / 2, s2, s2); }
    }
    ctx.restore();
    return tal(m);
  }
  // dust: [x, y, r, a, seed] (screen px), soft lobed blobs in one constant colour
  function dustBlobs(ctx, list, col, ql) {
    if (!AFX || !list.length) return 0;
    const live = list.filter((p) => p[3] > 0.004 && p[2] > 0.3 && isFinite(p[0]) && isFinite(p[1])), m = nq(live.length, ql);
    if (!m) return tal(0);
    const ga = ctx.globalAlpha;
    ctx.save(); ctx.fillStyle = col;
    for (let j = 0; j < m; j++) {
      const p = live[j], r = p[2], sd = p[4];
      ctx.globalAlpha = ga * Math.min(1, p[3]);
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const th = (i / 8) * TAU, rr = r * (0.8 + 0.2 * Math.sin(th * 3 + sd) + 0.12 * Math.sin(th * 5 - sd * 1.7));
        const X = p[0] + Math.cos(th) * rr, Y = p[1] + Math.sin(th) * rr * 0.82;
        if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
      }
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();
    return tal(m);
  }
  // the particles a renderer queued while it built the figure (screen points are known only then), drawn over it:
  // ['chips', x, y, age, n, seed, sp, life, g, sz, a0, spread, cols] and ['dust', x, y, r, a, seed]
  function drawFx(ctx, fxq, ql, dustCol) {
    let n = 0;
    const dl = [];
    for (const e of fxq) {
      if (e[0] === 'chips') n += chips(ctx, e[1], e[2], e[3], e[4], e[5], e[6], e[7], e[8], e[9], ql, e[10], e[11], e[12]);
      else dl.push([e[1], e[2], e[3], e[4], e[5]]);
    }
    return n + dustBlobs(ctx, dl, dustCol, ql);
  }

  // ---- fades: the figure drawn once with every alpha it sets scaled (no layer canvas) ---------------------------------
  // While a fading figure draws, a temporary own globalAlpha accessor on the context scales every value the approved
  // painter sets (its eyes and glints set globalAlpha outright); out-of-range values are ignored as the canvas ignores
  // them, and the caller's alpha is put back in finally. Overlapping parts show through each other a little while they
  // fade. Without a prototype accessor (another context type) the figure is drawn unfaded.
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

  // ---- the figure, as draw and drawMega build it, with the renderers' hooks --------------------------------------------
  const mAx = (ax, a) => {                                         // rotation by a about the unit axis ax (row-major)
    const c = Math.cos(a), s = Math.sin(a), t = 1 - c, x = ax[0], y = ax[1], z = ax[2];
    return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
  };
  const seedAx = (i, sd) => n3(h2(i, sd) - 0.5, h2(i, sd + 1) - 0.5, h2(i, sd + 2) - 0.5);
  // H and q exactly as draw and drawMega build them from s (no pose probe: the probe records the approved draws only)
  function qFor(s, mega) {
    const u = num(s.u, 30);
    if (mega) { const H = titanRigH(u); return { H, q: titanQ(s, H) }; }
    const size = SIZE_MUL[s.size] ? s.size : 'S', H = BOSS_S * u * SIZE_MUL[size], q = makeQ(s, H);
    if (s.oz != null) q.oz3 = num(s.oz, 0);
    return { H, q };
  }
  function plain(ctx, s, mega) {
    const { H, q } = qFor(s, mega);
    (mega ? drawTitanFigure : drawWardenFigure)(ctx, num(s.x, 0), num(s.groundY, 0), H, q);
  }
  // drawTitanFigure's own extra (the worn suit, the ring's fire, the tiers, the Black Sun), for a q the renderers changed
  const titanExtra = (q) => (rig, P) => { addSuit(rig, q, P, q.suit); ringFire(rig, q, q.ringFire); addTiers(rig, q, q.tiers, undefined); blackSunItem(rig, q, q.black); };
  // drawWardenFigure's steps with the renderers' hooks, all optional:
  //   hk.rig(rig)         alters the rig before the parts are built (the slipping halo)
  //   hk.groundA          the ground's strength (the shadow and the rune circle fade once the body has burst)
  //   hk.ground(ctx)      draws on the ground plane over the ground (the entrance's glyph rings)
  //   hk.post(items, ix)  reworks the list before it is painted; ix = { rig, P, q, nW: the items addWarden pushed,
  //                       nd: how many of those, at its end, are its damage effects (counted by a dry run of
  //                       addDamageFx, its last step, whose items are then dropped) }
  function figure(ctx, x, gy, H, q, opt, hk) {
    if (!(H > 2) || !isFinite(x) || !isFinite(gy)) return null;
    opt = opt || {}; hk = hk || {};
    const prevK = K; K = H / 100;
    q.altU = q.alt / K;
    const P = palette(opt.night != null ? opt.night : (q.phase === 3 ? 1 : 0), q.hit, q.dim, q.phase === 3 ? 'violet' : 'sun');
    wardenMeshes();
    const rig = wardenRig(q);
    if (hk.rig) hk.rig(rig);
    const prevCur = CUR;
    try {
      rBegin(ctx, x, gy, K, opt.cam, P);
      if (opt.shadows) R.shadows = opt.shadows;
      if (!q.airborne && opt.ground !== false) {
        const ga = hk.groundA == null ? 1 : hk.groundA;
        if (ga > 0.002) faded(ctx, ga, () => wardenGround(ctx, rig, q, 1));
        if (hk.ground) hk.ground(ctx, rig);
      }
      CUR = { q, P };
      let nd = 0;
      if (hk.post && q.stage >= 2) { const n0 = R.items.length; addDamageFx(rig, q, P); nd = R.items.length - n0; R.items.length = n0; }
      addWarden(rig, q, P, opt);
      const nW = R.items.length;
      if (opt.extra) opt.extra(rig, P, q);
      if (hk.post) hk.post(R.items, { rig, P, q, nW, nd });
      rFlush();
    } finally { R = null; CUR = prevCur; K = prevK; }   // never leave a half-built draw list behind
    return rig;
  }
  // pose weights blended from A to B by a (phi and walkDir, a phase and a direction, are kept from A when it has them)
  const W_DEF = { haloScale: 1, scale3: 1 };
  function blendW(A, B, a) {
    const o = {};
    for (const key of Object.keys(A).concat(Object.keys(B))) {
      if (key in o) continue;
      if (key === 'phi' || key === 'walkDir') { o[key] = A[key] != null ? A[key] : B[key]; continue; }
      const d = W_DEF[key] || 0;
      o[key] = lerp(num(A[key], d), num(B[key], d), a);
    }
    return o;
  }
  // the Titan's pose weights as titanQ takes them from s (its attack cycle when s has no pose)
  function megaPose(s) {
    if (s.pose) return Object.assign({}, s.pose);
    if (s.act === 'attack') { const c = wrapT(num(s.t, 0), 3.4); return { charge: bump(c, 0, 0.4, 1.7, 1.9), orb: c < 1.9 ? ramp(c, 0.1, 1.7) : 0, launch: bump(c, 1.8, 1.95, 2.3, 2.9) }; }
    return {};
  }
  // an item of the list at alpha a (a mesh through its own alpha, a light or effect under globalAlpha); null when gone
  function fadeIt(it, a) {
    if (!(a < 1)) return it;
    if (!(a > 0.002)) return null;
    if (it.k === 1) { const fn = it.fn; return { k: 1, cz: it.cz, fn: (ctx) => { ctx.globalAlpha *= a; fn(ctx); } }; }
    return Object.assign({}, it, { o: Object.assign({}, it.o, { alpha: (it.o.alpha == null ? 1 : it.o.alpha) * a }) });
  }
  // a rigid move of a mesh item in the camera's space: turned by Rm about c, then carried by d (design units); the
  // screen points are projected again and the renderer lights each face from its new camera-space vertices, and its
  // decals follow its new transform
  function moveItem(it, c, Rm, d, a) {
    const v0 = it.cv, n = v0.length / 3, cv = new Array(v0.length), sv = new Array(n * 2), ox = c[0] + d[0], oy = c[1] + d[1], oz = c[2] + d[2];
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let j = 0; j < n; j++) {
      const x = v0[j * 3] - c[0], y = v0[j * 3 + 1] - c[1], z = v0[j * 3 + 2] - c[2];
      const X = Rm[0] * x + Rm[1] * y + Rm[2] * z + ox, Y = Rm[3] * x + Rm[4] * y + Rm[5] * z + oy, Z = Rm[6] * x + Rm[7] * y + Rm[8] * z + oz;
      cv[j * 3] = X; cv[j * 3 + 1] = Y; cv[j * 3 + 2] = Z;
      const s = F3 / Math.max(F3 * 0.25, F3 - Z), sx = R.ox + X * s * R.K, sy = R.oy + Y * s * R.K;
      sv[j * 2] = sx; sv[j * 2 + 1] = sy;
      if (sx < x0) x0 = sx; if (sx > x1) x1 = sx; if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }
    const mvc = (p) => { const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]; return [Rm[0] * x + Rm[1] * y + Rm[2] * z + ox, Rm[3] * x + Rm[4] * y + Rm[5] * z + oy, Rm[6] * x + Rm[7] * y + Rm[8] * z + oz]; };
    const cc = mvc(it.cc), o = a < 1 ? Object.assign({}, it.o, { alpha: (it.o.alpha == null ? 1 : it.o.alpha) * a }) : it.o;
    return { k: 0, M: it.M, m: mM(Rm, it.m), p: mvc(it.p), cv, sv, cc, cz: cc[2] + (o.bias || 0), o, box: [x0, y0, x1, y1] };
  }
  // the stone body bursts: part i of the list flung from the blast centre bc (camera space) through depth, turning about
  // its own centre and falling (dn: the world's down in the camera's space). Every part is thrown out level from the core
  // (never down into the dais, so the legs go too) and up, the parts above the core higher; it lands on the dais (world
  // y = 0) and lies there, still.
  const A_G = 700;                                                 // gravity for every falling part, design units / s^2
  function fling(it, i, bc, dn, tau, thr, a) {
    const c = it.cc, o = [c[0] - bc[0], c[1] - bc[1], c[2] - bc[2]], od = o[0] * dn[0] + o[1] * dn[1] + o[2] * dn[2];
    let hx = o[0] - dn[0] * od, hy = o[1] - dn[1] * od, hz = o[2] - dn[2] * od, hl = Math.hypot(hx, hy, hz);
    if (hl < 2) { const an = h2(i, 13) * TAU; hx = Math.cos(an); hy = 0; hz = Math.sin(an); hl = 1; }
    const sp = (70 + 120 * h2(i, 5)) * thr, up = (90 + 110 * h2(i, 6) + 1.6 * Math.max(0, -od)) * thr;
    const v = [hx / hl * sp - dn[0] * up, hy / hl * sp - dn[1] * up, clamp(hz / hl * sp * 0.7 + (h2(i, 9) - 0.5) * 100 - dn[2] * up, -150, 110)];
    // it comes to rest 3 units above the dais, or at its own height when it started lower (a foot comes back down where it was)
    const G = A_G, yw = dn[0] * c[0] + dn[1] * c[1] + dn[2] * c[2], y0 = yw - Math.max(yw, -3), vy = dn[0] * v[0] + dn[1] * v[1] + dn[2] * v[2];
    const tl = (-vy + Math.sqrt(Math.max(0, vy * vy - 2 * G * y0))) / G, ta = Math.min(tau, tl), g2 = 0.5 * G * ta * ta;
    const d = [v[0] * ta + g2 * dn[0], v[1] * ta + g2 * dn[1], v[2] * ta + g2 * dn[2]];
    const w = (2.5 + 5 * h2(i, 10)) * (h2(i, 11) < 0.5 ? -1 : 1);
    return moveItem(it, c, mAx(seedAx(i, 12), w * ta), d, a);
  }
  // a glow at a figure-frame point, as a list item (cz: its depth, or the point's own camera depth + 1)
  function lightAt(p, cz, r, key, a) {
    if (!AFX || !(a > 0.003)) return;
    const c = camOf(p);
    R.items.push({ k: 1, cz: cz != null ? cz : c[2] + 1, fn: (ctx) => { const sp = scr(c); glowU(ctx, sp[0], sp[1], r, key, a); } });
  }

  // ---- the finale ------------------------------------------------------------------------------------------------------
  // The halo's way off its mount (figure frame), from H0, the halo where the frozen pose holds it; dirS: the side it rolls
  // to (behind the head). It loosens (1.3-1.55 s: a shudder, a small sink), drops behind the body to the dais (1.55-2.05
  // s, spinning as it falls), rolls away on its rim, slowing to a stop (2.05-3.35 s), and topples flat backwards, its face
  // up (3.35-3.75 s). Every turn is a rotation of the whole ring (about its axle, the rolling line or the contact point).
  function haloOff(H0, T, dirS) {
    const sc = Math.hypot(H0.m[0], H0.m[3], H0.m[6]) || 1, c0 = H0.p, Rg = 39 * sc;
    let ax = n3(...mv(H0.m, 0, 0, 1));
    if (ax[2] < 0) ax = [-ax[0], -ax[1], -ax[2]];                    // the face the camera sees
    let r = n3(ax[2], 0, -ax[0]);                                    // level, across the ring's plane: the way it rolls
    if (r[0] * dirS < 0 || (Math.abs(r[0]) < 1e-6 && r[2] > 0)) r = [-r[0], -r[1], -r[2]];
    const rollAx = [-r[2], 0, r[0]];                                 // r x down: a ring rolling along r turns about it
    const e = win(T, 1.55, 2.05), tc = clamp(T - 2.05, 0, 1.3), D = 75 * sc * (tc - 0.5 * tc * tc / 1.3);
    const lo = 1 - win(T, 1.3, 1.55), shud = 0.05 * Math.sin((T - 1.3) * 38) * lo * (T < 1.55 ? 1 : 0);
    const sink = 3 * sc * sm(win(T, 1.3, 1.55)), along = 12 * sc * e + D;
    let c = [c0[0] + r[0] * along, lerp(c0[1] + sink, -Rg, ei(e)), c0[2] + r[2] * along - 10 * sc * e];
    const roll = 0.9 * e + D / Rg, lean = 0.1 * Math.sin(tc * 5) * (1 - tc / 1.3) * e;
    let Rt = mM(mAx(r, lean), mM(mAx(rollAx, roll), mAx(ax, shud)));
    const ph = (Math.PI / 2 - 0.08) * ei(win(T, 3.35, 3.75));
    if (ph > 0) {
      const sg = r[2] * ax[0] - r[0] * ax[2] < 0 ? 1 : -1, Rp = mAx(r, sg * ph), pv = [c[0], c[1] + Rg, c[2]];
      const q = mv(Rp, c[0] - pv[0], c[1] - pv[1], c[2] - pv[2]);
      c = [pv[0] + q[0], pv[1] + q[1], pv[2] + q[2]]; Rt = mM(Rp, Rt);
    }
    return { m: mM(Rt, H0.m), p: c };
  }
  // the fissures that crack open (frame, opening time, points in the frame on its front surfaces), the core's first
  const CRACKS = [
    ['torso', 1.22, [0, -55, 16.6, -7, -58, 16, -12, -56, 15.8, -19, -60, 15, -25, -63, 14.4]],
    ['torso', 1.36, [0, -55, 16.6, 6, -60, 16.4, 9, -65, 15.6, 15, -68, 13.4, 20, -71, 11.8]],
    ['torso', 1.5, [0, -55, 16.6, -4, -50, 14.2, -9, -47, 12.4, -14, -45, 11.6]],
    ['torso', 1.64, [0, -55, 16.6, 7, -51, 14.6, 12, -48, 12.8, 17, -44.5, 11.6]],
    ['head', 1.8, [-2, -91, 10.2, -5, -88, 10.4, -3, -85, 10.2, -6, -82.6, 10.2]],
    ['torso', 1.94, [-20, -60, 15.2, -26, -54, 13, -24, -49, 11.6]],
    ['hips', 2.08, [-12, -41, 13.6, -9, -36, 14.2, -12, -31, 14.6]],
    ['torso', 2.22, [28, -66, 11.8, 33, -69, 11.6, 37, -66, 11.6]],
    ['torso', 2.34, [-28, -66, 11.8, -33, -69, 11.6, -37, -66, 11.6]],
    ['hips', 2.46, [12, -40, 13.6, 15, -35, 14.2, 13, -31, 14.6]],
  ];
  // the stone chunks that break away (frame, x, y, z, time, chunk mesh, scale)
  const CHUNKS = [
    ['torso', -14, -61, 15.5, 1.38, 0, 2.6], ['torso', 18, -66, 13, 1.55, 1, 2.4], ['head', 9, -90, 9.5, 1.66, 2, 2.0],
    ['torso', -31, -70, 10, 1.8, 0, 2.8], ['hips', -18, -36, 13.5, 1.92, 1, 2.6], ['torso', 10, -50, 13, 2.04, 2, 2.4],
    ['torso', 33, -72, 8, 2.16, 0, 2.6], ['head', -11, -95, 9, 2.28, 1, 2.2], ['torso', -22, -48, 11.5, 2.4, 2, 2.6],
    ['hips', 16, -33, 14, 2.5, 0, 2.4], ['torso', 0, -71, 11, 2.6, 1, 2.2],
  ];
  const frameOf = (rig, fr) => (fr === 'head' ? rig.head : fr === 'hips' ? rig.hips : rig.torso);
  // one fissure, drawn as a list item: the open part (the first g of its length) as a dark crack with a line of light
  // inside it and an amber bloom round it, and (normal motion) shafts of sunlight bursting out of it, away from the core
  function crackFx(ctx, cp, g, age, red, i, Kf, core) {
    const n = cp.length, sp = [], cum = [0];
    for (const c of cp) sp.push(scr(c));
    for (let j = 1; j < n; j++) cum.push(cum[j - 1] + Math.hypot(sp[j][0] - sp[j - 1][0], sp[j][1] - sp[j - 1][1]));
    const want = cum[n - 1] * g, pts = [sp[0][0], sp[0][1]];
    for (let j = 1; j < n && cum[j - 1] < want; j++) {
      const f = Math.min(1, (want - cum[j - 1]) / ((cum[j] - cum[j - 1]) || 1));
      pts.push(sp[j - 1][0] + (sp[j][0] - sp[j - 1][0]) * f, sp[j - 1][1] + (sp[j][1] - sp[j - 1][1]) * f);
    }
    if (pts.length < 4) return;
    const ga = ctx.globalAlpha, lit = sm(c01(age / 0.3));
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const line = (col, w, a, screen) => {
      ctx.globalCompositeOperation = screen ? 'screen' : 'source-over'; ctx.strokeStyle = col; ctx.lineWidth = w; ctx.globalAlpha = ga * a;
      ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let j = 2; j < pts.length; j += 2) ctx.lineTo(pts[j], pts[j + 1]); ctx.stroke();
    };
    line(A_C.crack, Math.max(1.2, 1.7 * Kf), 1, false);
    line(A_C.amber, Math.max(2, 3.8 * Kf), 0.42 * lit, true);
    line(A_C.hot, Math.max(0.8, 0.65 * Kf), 0.95 * lit, false);
    ctx.globalAlpha = ga;
    const mid = sp[n >> 1];
    if (cum[n >> 1] <= want) glowU(ctx, mid[0], mid[1], 13 * Kf, 'amber', 0.4 * lit);
    if (red) return;
    for (let j = 1; j < n; j++) {
      if (cum[j] > want) break;
      const a = sp[Math.max(0, j - 1)], b = sp[Math.min(n - 1, j + 1)], tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
      let nx = -ty / tl, ny = tx / tl;
      if (nx * (sp[j][0] - core[0]) + ny * (sp[j][1] - core[1]) < 0) { nx = -nx; ny = -ny; }
      const L = (12 + 18 * h2(i, j + 40)) * Kf * sm(c01((age - 0.06 * j) / 0.5)), w = 2.2 * Kf, px = sp[j][0], py = sp[j][1];
      if (!(L > 0.5)) continue;
      ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = A_C.shaft; ctx.globalAlpha = ga * 0.38 * lit;
      ctx.beginPath(); ctx.moveTo(px - tx / tl * w, py - ty / tl * w); ctx.lineTo(px + tx / tl * w, py + ty / tl * w); ctx.lineTo(px + nx * L, py + ny * L); ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = ga;
  }
  // the body list reworked for finale time T: the halo (on its mount, rolling away, or fading), the frozen damage effects
  // fading, the body's parts flung after the blast, and the new light, fissures and chunks added
  function finPost(items, ix, T, red, mega, fxq) {
    const { rig, q, nW, nd } = ix, s3 = rig.s3 || 1, Kf = K, burst = !red && T >= BLAST;
    let iH0 = -1, iDisc = -1, hz = null;
    for (let i = 0; i < nW; i++) {
      const M = items[i].M;
      if (M === WM.housing && hz == null) hz = items[i].cz;
      if (iH0 < 0 && (M === WM.haloSeg || M === WM.haloGold || M === WM.ray)) iH0 = i;
      if (M === WM.disc && iDisc < 0) iDisc = i;
    }
    // addHalo pushes its rings, rays and disc, then its two lights
    const iH1 = iDisc >= 0 && items[iDisc + 1] && items[iDisc + 1].k === 1 && items[iDisc + 2] && items[iDisc + 2].k === 1 ? iDisc + 2 : iDisc;
    const free = !red && T >= HALO_OFF, hA = red ? 1 - sm(win(T, HALO_OFF, 2.1)) : 1 - win(T, 3.6, 4.0);
    const d0 = nW - nd, fd = 1 - sm(win(T, 0, 0.45)), pa = 1 - win(T, 3.45, 3.95);
    const bc = camOf(rig.core), dn = mv(R.cam, 0, 1, 0), tau = T - BLAST, thr = mega ? 1.3 : 1, out = [];
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let o = it;
      if (iH0 >= 0 && iDisc >= 0 && i >= iH0 && i <= iH1) o = free ? (AFREE ? fadeIt(it, hA) : null) : red ? fadeIt(it, hA) : it;
      else if (i >= d0 && i < nW) o = fadeIt(it, fd);                                    // the frozen damage effects fade
      else if (burst) o = AFREE && it.k === 0 && pa > 0.002 ? fling(it, i, bc, dn, tau, thr, pa) : null;   // its lights go out
      if (o) out.push(o);
    }
    R.items = out;
    const core = scr(bc);
    if (AFX && !burst) {
      // the light rising inside: round the core (under its housing, so the lens is never brightened), in the eyes and the
      // crown jewel (over 0-1.2 s); the core gathers toward the diamond ring at 2.3-2.8 s
      const gI = sm(win(T, 0.05, 1.2)), hn = mv(R.cam, ...mv(rig.head.m, 0, 0, 1)), ef = c01(hn[2] * 1.4 + 0.1);
      const cn = mv(R.cam, ...mv(rig.coreT.m, 0, 0, 1)), cf = c01(cn[2] * 1.3 + 0.15);
      lightAt(rig.core, hz != null ? hz - 0.3 : null, 26 * Kf * s3, 'amber', (0.55 * gI + 0.35 * win(T, 2.3, 2.8)) * cf);
      for (const e of rig.eyes) lightAt(e, null, 8 * Kf * s3, 'hot', 0.45 * gI * ef);
      if (!(q.suit && q.suit.crown)) lightAt(tP(rig.head, 0, -100.8, 11), null, 7 * Kf * s3, 'gold', 0.4 * gI * ef);
      // the fissures crack open (1.2-2.8 s), each where its stone faces the camera
      for (let i = 0; i < CRACKS.length; i++) {
        const [fr, t0, P3] = CRACKS[i];
        if (T < t0) continue;
        const F = frameOf(rig, fr), xm = P3[(P3.length / 3 >> 1) * 3], nC = mv(R.cam, ...mv(F.m, ...n3(xm / 40, 0, 1)));
        if (nC[2] < 0.12) continue;
        const cp = [];
        for (let j = 0; j < P3.length; j += 3) cp.push(camOf(tP(F, P3[j], P3[j + 1], P3[j + 2])));
        const g = sm(c01((T - t0) / 0.35)), age = T - t0;
        R.items.push({ k: 1, cz: cp[cp.length >> 1][2] + 4, fn: (ctx) => crackFx(ctx, cp, g, age, red, i, Kf * s3, core) });
      }
    }
    if (red) return;
    // the stone chunks: each glows at its seam, breaks away with a few sparks, tumbles down onto the dais and lies there
    // (the light pours from its hole until the blast)
    for (let i = 0; i < CHUNKS.length; i++) {
      const [fr, cx, cy, cz, t0, mi, sc0] = CHUNKS[i];
      if (T < t0 - 0.15) continue;
      const p0 = tP(frameOf(rig, fr), cx, cy, cz);
      if (!burst) lightAt(p0, null, 10 * Kf * s3, 'amber', 0.5 * win(T, t0 - 0.15, t0));
      if (T < t0 || !AFREE) continue;
      const a = T - t0, ctr = tP(rig.torso, 0, -58, 0), o = n3(p0[0] - ctr[0], 0, p0[2] - ctr[2] + 4), sp = 30 + 25 * h2(i, 1);
      const v = [o[0] * sp, -(60 + 60 * h2(i, 2)), o[2] * sp + 8], G = A_G, sc = sc0 * s3, y0 = p0[1] + 2.2 * sc;
      const tl = y0 >= 0 ? 0 : (-v[1] + Math.sqrt(v[1] * v[1] - 2 * G * y0)) / G, ta = Math.min(a, tl);
      const P3 = [p0[0] + v[0] * ta, p0[1] + v[1] * ta + 0.5 * G * ta * ta, p0[2] + v[2] * ta];
      const rot = mM(mX(ta * (4 + 5 * h2(i, 3))), mY(ta * (3 + 4 * h2(i, 4))));
      if (pa > 0.002) rMesh(WM.chunk[mi], tf(P3[0], P3[1], P3[2], mM(rot, mSc(sc, sc, sc))), { alpha: pa, edge: false });
      if (a < 0.45) { const p = toScr(p0); fxq.push(['chips', p[0], p[1], a, 7, 11 + i * 5, 120 * Kf, 0.45, 220 * Kf, 1.6 * Kf, -Math.PI / 2, 1.3]); }
      if (a >= tl && a - tl < 0.7) { const g = toScr([P3[0], 0, P3[2]]), b = a - tl; fxq.push(['dust', g[0], g[1] - 2 * Kf, (4 + 12 * b) * Kf * s3, 0.45 * (1 - b / 0.7), i * 1.7]); }
    }
  }
  // ECLIPSE TITAN's relics: when each falls away (the reverse of the fusion order: crown, ring, chakrams, breastplate,
  // pauldrons, arms), its centre in the figure frame, its flight and its draw (addSuit's call, on a moved socket)
  const RELIC_T = { crown: 0.3, arc0: 0.44, arc1: 0.5, arc2: 0.56, arc3: 0.62, chakL: 0.72, chakR: 0.78, chest: 0.88, pauldL: 0.98, pauldR: 1.04, armL: 1.16, armR: 1.26 };
  function relicCentre(id, S, rig) {
    if (id === 'armL' || id === 'armR') { const a = rig.arms[id === 'armL' ? 'ML' : 'MR']; return a ? [(a.s[0] + a.h[0]) / 2, (a.s[1] + a.h[1]) / 2, (a.s[2] + a.h[2]) / 2] : null; }
    if (id === 'chakL' || id === 'chakR') return S[id] ? tP(S[id], 0, 0, 0) : null;
    if (id.slice(0, 3) === 'arc') return tP(tRot(S.ring, mZ(+id[3] * Math.PI / 2 + Math.PI / 4)), (RING_R0 + RING_R1) / 2, 0, 0);
    if (id === 'crown') return tP(S.crown, 0, -108, 0);
    if (id === 'chest') return tP(S.chest, 0, -58, 12);
    if (id === 'pauldL' || id === 'pauldR') return tP(S[id], ...PAUL_PIV(id === 'pauldL' ? -1 : 1));
    return null;
  }
  // the rigid move (figure frame) of relic i a seconds after it left: thrown out from the body (an arc out from the ring),
  // falling, turning about its own centre c; it lands on the dais and lies there
  function relicFlight(id, i, c, a, ctr, ringC) {
    let v;
    if (id.slice(0, 3) === 'arc') { const o = n3(c[0] - ringC[0], c[1] - ringC[1], c[2] - ringC[2]); v = [o[0] * 85, o[1] * 85 - 90, o[2] * 85 + 25]; }
    else { const o = n3(c[0] - ctr[0], 0, c[2] - ctr[2] + 6), sp = 55 + 30 * h2(i, 21); v = [o[0] * sp, -(id === 'crown' ? 170 : 95) - 40 * h2(i, 23), o[2] * sp + 22]; }
    const G = A_G, y0 = c[1] + 8, tl = y0 >= 0 ? 0 : (-v[1] + Math.sqrt(v[1] * v[1] - 2 * G * y0)) / G, ta = Math.min(a, tl);
    const Rm = mAx(seedAx(i, 25), (2.2 + 3 * h2(i, 26)) * ta * (h2(i, 27) < 0.5 ? -1 : 1));
    const d = [v[0] * ta, v[1] * ta + 0.5 * G * ta * ta, v[2] * ta], rc = mv(Rm, c[0], c[1], c[2]);
    return { m: Rm, p: [c[0] + d[0] - rc[0], c[1] + d[1] - rc[1], c[2] + d[2] - rc[2]] };
  }
  function putRelic(id, F, S, rig, q, worn, al, age) {
    const Tm = (T0) => (F ? tM(F, T0) : T0), pm = (p) => (F ? tP(F, p[0], p[1], p[2]) : p);
    if (id === 'armL' || id === 'armR') { const a = rig.arms[id === 'armL' ? 'ML' : 'MR']; addRelic(id, Tm(S[id]), q, { arm: { s: pm(a.s), e: pm(a.e), h: pm(a.h) }, sc: rig.s3, alpha: al }); return; }
    if (id === 'chakL' || id === 'chakR') { if (S[id]) addRelic(id, Tm(S[id]), q, { spin: q.t * 5.5 * q.mo + 7 * age, alpha: al }); return; }
    if (id.slice(0, 3) === 'arc') { addRelic(id, Tm(S.ring), q, { alpha: al }); return; }
    if (id === 'crown') { addRelic(id, Tm(S.crown), q, { visor: worn.visor != null ? worn.visor : 1, alpha: al }); return; }
    addRelic(id, Tm(S[id]), q, { alpha: al });
  }
  // the Titan's extra for finale time T: the relics still worn on their sockets (on the halo's mount, H0, for the ring),
  // the ones that have left flying (or, reduced, fading where they are), each socket's heat and sparks, the ring's fire
  // dying with its arcs, the tiers and the Black Sun
  function suitOff(rig, q, worn, T, red, H0, fxq) {
    const rg = H0 ? Object.assign({}, rig, { halo: H0 }) : rig, S = relicSockets(rg, q), Kf = K;
    const ctr = tP(rig.torso, 0, -60, 0), ringC = tP(S.ring, 0, 0, 0);
    let i = 0;
    for (const id of RELIC_IDS) {
      if (!worn[id]) continue;
      const n = i++, tr = RELIC_T[id], c = relicCentre(id, S, rig);
      if (!c) continue;
      if (T < tr) putRelic(id, null, S, rig, q, worn, 1, 0);
      else if (AFREE) {
        const a = T - tr, al = red ? 1 - sm(win(T, tr, tr + 0.5)) : 1 - win(a, 0.7, 1.1);
        if (al > 0.002) putRelic(id, red ? null : relicFlight(id, n, c, a, ctr, ringC), S, rig, q, worn, al, red ? 0 : a);
      }
      const ht = win(T, tr - 0.2, tr) * (1 - win(T, tr, tr + 0.3));
      if (ht > 0) lightAt(c, camOf(c)[2] + 6, 15 * Kf, 'amber', 0.6 * ht);
      if (AFX && !red && T >= tr && T - tr <= 0.6) { const p = toScr(c); fxq.push(['chips', p[0], p[1], T - tr, 12, 50 + n * 7, 150 * Kf, 0.6, 220 * Kf, 1.8 * Kf, -Math.PI / 2, 1.4]); }
    }
    ringFire(rig, q, q.ringFire * (1 - sm(win(T, RELIC_T.arc0 - 0.02, RELIC_T.arc3 + 0.1))));
    addTiers(rig, q, q.tiers, undefined);
    blackSunItem(rig, q, q.black);
  }
  function finale(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, ql = qOf(s), T = k * 4;
    if (!(T > 0)) { plain(ctx, s, mega); return { particles: 0 }; }
    const { H, q } = qFor(s, mega), x = num(s.x, 0), gy = num(s.groundY, 0), Kf = H / 100, burst = !red && T >= BLAST;
    const side = num(s.face, mega ? 0.3 : 1) >= 0 ? 1 : -1;
    // 0-1.2 s: it staggers (normal motion), freezes (q keeps s.t) and the light rises in its glyphs and eyes
    if (!red) { const sg = sm(win(T, 0, 0.14)) - 0.45 * sm(win(T, 0.14, 0.6)); q.nod += 0.2 * sg; q.bend += 0.08 * sg; q.lean += 0.05 * sg * side; }
    const gI = AFX ? sm(win(T, 0.05, 1.1)) : 0;
    q.glyphK += 1.3 * gI; q.eyeK += 0.6 * gI;
    q.orb *= 1 - sm(win(T, 0, 0.5));
    const worn = q.suit || {};
    if (mega) { q.black *= 1 - sm(win(T, 0, 0.5)); const sn = Object.assign({}, worn); for (const id in RELIC_T) if (T >= RELIC_T[id]) delete sn[id]; q.suit = sn; }
    const fxq = [];
    let H0 = null;
    const hk = {
      rig(rig) { H0 = rig.halo; if (!red && T >= HALO_OFF && AFREE) { rig.halo = haloOff(H0, T, -side); rig.haloC = tP(rig.halo, 0, 0, 0); } },
      groundA: red ? 1 : 1 - win(T, BLAST, BLAST + 0.25),
      post(items, ix) { finPost(items, ix, T, red, mega, fxq); },
    };
    const opt = mega ? { night: 0.5, extra: (rig) => suitOff(rig, q, worn, T, red, H0, fxq) } : null;
    let rig = null, parts = 0;
    ctx.save();
    try {
      if (red && T > BLAST) faded(ctx, 1 - sm(win(T, BLAST, 3.6)), () => { rig = figure(ctx, x, gy, H, q, opt, hk); });
      else rig = figure(ctx, x, gy, H, q, opt, hk);
      // (once the reduced body has faded out, its rig still places the soft bloom)
      if (!rig && red && H > 2 && isFinite(x) && isFinite(gy)) { q.altU = q.alt / Kf; rig = wardenRig(q); }
      if (!rig) return { particles: 0 };
      const pc = figPt(x, gy, Kf, rig.core), BK = mega ? 1.3 : 1;
      parts += drawFx(ctx, fxq, ql, q.phase === 3 ? A_C.dustN : A_C.dust);
      if (AFX) {
        // the diamond ring (2.5-3.15 s): a ring of gold round the dark core and a bead of light on its rim that swells
        const dr = win(T, 2.5, 2.8) * (1 - sm(win(T, 2.85, 3.15))), R0 = 9.5 * Kf * rig.s3;
        if (dr > 0.003) {
          const ga = ctx.globalAlpha, bx = pc.x + Math.cos(-0.7) * R0, by = pc.y + Math.sin(-0.7) * R0;
          ctx.globalAlpha = ga * 0.85 * dr; ctx.strokeStyle = A_C.gold; ctx.lineWidth = Math.max(1, 1.6 * Kf);
          ctx.beginPath(); ctx.arc(pc.x, pc.y, R0, 0, TAU); ctx.stroke();
          glowU(ctx, bx, by, (6 + (red ? 8 : 24) * win(T, 2.6, 2.85)) * Kf, 'amber', 0.9 * dr);
          const L = (5 + (red ? 6 : 22) * win(T, 2.62, 2.85)) * Kf, w = L * 0.16;
          ctx.globalAlpha = ga * 0.95 * dr; ctx.fillStyle = A_C.hot;
          ctx.beginPath(); ctx.moveTo(bx, by - L); ctx.lineTo(bx + w, by); ctx.lineTo(bx, by + L); ctx.lineTo(bx - w, by); ctx.closePath(); ctx.fill();
          ctx.beginPath(); ctx.moveTo(bx - L, by); ctx.lineTo(bx, by - w); ctx.lineTo(bx + L, by); ctx.lineTo(bx, by + w); ctx.closePath(); ctx.fill();
          ctx.globalAlpha = ga;
        }
        if (red) {
          // reduced: a soft bloom on the core as the body fades where it is
          const b = sm(win(T, 2.7, 2.95)) * (1 - sm(win(T, 3.0, 3.9)));
          glowU(ctx, pc.x, pc.y, 30 * Kf * rig.s3, 'gold', 0.55 * b);
        } else if (burst) {
          // the blast: a gold and amber bloom, a ring of light (wider for the Titan), sparks and chips, then the dust
          const tb = T - BLAST, e = eo(win(T, BLAST, 3.2)), ba = 0.8 * (1 - sm(win(T, 2.85, 3.8)));
          glowU(ctx, pc.x, pc.y, (40 + 110 * e) * Kf * BK, 'amber', ba);
          glowU(ctx, pc.x, pc.y, (20 + 50 * e) * Kf * BK, 'gold', ba);
          const e2 = win(T, BLAST, 3.35);
          if (e2 < 1) {
            const rr = (24 + 190 * eo(e2)) * Kf * (mega ? 1.45 : 1), ga = ctx.globalAlpha;
            ctx.globalCompositeOperation = 'screen'; ctx.strokeStyle = A_C.gold; ctx.globalAlpha = ga * 0.8 * (1 - e2); ctx.lineWidth = (1 + 5 * (1 - e2)) * Kf;
            ctx.beginPath(); ctx.ellipse(pc.x, pc.y, rr, rr * 0.5, 0, 0, TAU); ctx.stroke();
            ctx.globalCompositeOperation = 'source-over'; ctx.strokeStyle = A_C.hot; ctx.globalAlpha = ga * 0.6 * (1 - e2); ctx.lineWidth = Math.max(0.8, 1.4 * Kf);
            ctx.beginPath(); ctx.ellipse(pc.x, pc.y, rr * 0.97, rr * 0.485, 0, 0, TAU); ctx.stroke();
            ctx.globalAlpha = ga;
          }
          parts += chips(ctx, pc.x, pc.y, tb, mega ? 64 : 46, 31, 220 * Kf * BK, 1.1, 260 * Kf, 2.4 * Kf, ql, -Math.PI / 2, Math.PI);
          parts += chips(ctx, pc.x, pc.y - 10 * Kf, tb, 18, 77, 90 * Kf * BK, 1.2, 120 * Kf, 3 * Kf, ql, -Math.PI / 2, Math.PI, A_STONE);
          const dl = [], da = 0.34 * win(T, 2.84, 3.0) * (1 - win(T, 3.1, 4.0));
          for (let j = 0; j < 12; j++) {
            const an = (j / 12) * TAU + h2(j, 3), d = (14 + 70 * eo(win(tb, 0, 1.2))) * Kf * BK * (0.7 + 0.5 * h2(j, 4));
            dl.push([pc.x + Math.cos(an) * d, pc.y + Math.sin(an) * d * 0.6 - 18 * Kf * tb, (10 + 20 * tb) * Kf * BK * (0.8 + 0.4 * h2(j, 5)), da, j * 1.9]);
          }
          parts += dustBlobs(ctx, dl, q.phase === 3 ? A_C.dustN : A_C.dust, ql);
        }
      }
    } finally { ctx.restore(); }
    return { particles: parts };
  }

  // ---- the entrance ------------------------------------------------------------------------------------------------------
  // the dormant statue's pose weights (head bowed, shoulders down, sunk a little), blended into the pose it wakes into;
  // and the band of light that runs up it (a figure point and its time)
  const DORM_W = { nod: -0.2, bend: -0.07, by: 1.6 };
  const BAND = [
    [(r) => r.legs[0].ank, 0.6], [(r) => r.legs[1].ank, 0.62], [(r) => r.legs[0].knee, 0.85], [(r) => r.legs[1].knee, 0.87],
    [(r) => tP(r.hips, 0, -42, 13), 1.05], [(r) => tP(r.torso, -14, -60, 15), 1.25], [(r) => tP(r.torso, 14, -60, 15), 1.27],
    [(r) => tP(r.torso, 0, -72, 9), 1.45], [(r) => r.eyes[0], 1.65], [(r) => r.eyes[1], 1.66], [(r) => tP(r.head, 0, -100.8, 11), 1.85],
  ];
  function entrance(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, ql = qOf(s), T = k * 3;
    if (!(T < 3)) { plain(ctx, s, mega); return { particles: 0 }; }
    if (red) { faded(ctx, sm(T / 3), () => plain(ctx, s, mega)); return { particles: 0 }; }
    const a = sm(win(T, 0.7, 2.6)), s2 = Object.assign({}, s, { t: num(s.t, 0) - (3 - T) });
    if (!mega) s2.pose = blendW(DORM_W, Object.assign({}, s.pose || actPose(s)), a);
    const { H, q } = qFor(s2, mega), x = num(s.x, 0), gy = num(s.groundY, 0), Kf = H / 100;
    const lit = sm(win(T, 0.6, 2.2));
    q.glyphK *= lit; q.eyeK *= sm(win(T, 1.6, 2.1));
    if (mega) { q.nod -= 0.2 * (1 - a); q.bend -= 0.07 * (1 - a); q.ringFire *= lit; }
    const fxq = [];
    const hk = {
      // rings of glyph light spreading across the dais from its feet (in the ground plane)
      ground(g) {
        if (!AFX) return;
        const A = rGround(), ga = g.globalAlpha;
        g.save(); g.transform(A[0], A[1], A[2], A[3], A[4], A[5]); g.translate(q.ox3 || 0, q.oz3 || 0);
        g.globalCompositeOperation = 'screen'; g.strokeStyle = A_C.gold; g.lineWidth = 1.5;
        for (let i = 0; i < 3; i++) {
          const e = win(T, 0.55 + i * 0.3, 1.85 + i * 0.3);
          if (!(e > 0 && e < 1)) continue;
          const rr = 16 + 64 * eo(e) * (mega ? 1.4 : 1);
          g.globalAlpha = ga * 0.65 * Math.sin(Math.PI * e);
          g.beginPath(); g.arc(0, 0, rr, 0, TAU); g.stroke();
          g.beginPath();
          for (let j = 0; j < 16; j++) { const an = (j / 16) * TAU + i * 0.2; g.moveTo(Math.cos(an) * (rr - 5), Math.sin(an) * (rr - 5)); g.lineTo(Math.cos(an) * rr, Math.sin(an) * rr); }
          g.stroke();
        }
        g.restore();
      },
      // the band of light running up it, and its eyes igniting
      post(items, ix) {
        const rig = ix.rig, s3 = rig.s3 || 1;
        for (const [pt, ti] of BAND) lightAt(pt(rig), null, 12 * Kf * s3, 'amber', 0.5 * bump(T, ti - 0.12, ti + 0.05, ti + 0.3, ti + 0.75));
        for (const e of rig.eyes) lightAt(e, null, 9 * Kf * s3, 'hot', 0.55 * bump(T, 1.6, 2.0, 2.2, 2.9));
        // stone dust shaken off its shoulders as it straightens and its arms rise, and grit at its feet as it shifts
        for (const sd of [-1, 1]) { const p = toScr(tP(rig.torso, sd * 34, -76, 4)); fxq.push(['chips', p[0], p[1], T - 1.1, 9, sd > 0 ? 5 : 9, 40 * Kf, 1.3, 260 * Kf, 1.6 * Kf, Math.PI / 2, 0.9, A_STONE]); }
        for (let i = 0; i < 4; i++) {
          const b = T - 0.25 - i * 0.18, L = rig.legs[i & 1];
          if (b < 0 || b > 0.9) continue;
          const g = toScr([L.ank[0] + (i - 1.5) * 4, 0, L.ank[2]]);
          fxq.push(['dust', g[0], g[1] - 2 * Kf, (4 + 9 * b) * Kf, 0.4 * (1 - b / 0.9), i * 2.3]);
        }
      },
    };
    const opt = mega ? { night: 0.5, extra: titanExtra(q) } : null;
    let parts = 0;
    ctx.save();
    try {
      faded(ctx, sm(win(T, 0, 0.5)), () => {
        figure(ctx, x, gy, H, q, opt, hk);
        parts += drawFx(ctx, fxq, ql, A_C.dust);
      });
    } finally { ctx.restore(); }
    return { particles: parts };
  }

  // ---- the escape --------------------------------------------------------------------------------------------------------
  const ESC_W = { raise: 1, hover: 1, blaze: 0.6 };
  function escape(ctx, s, k) {
    afxRead();
    s = s || {};
    k = kOf(k);
    const mega = !!s.mega, red = !!s.reduced, ql = qOf(s), T = k * 3;
    if (!(T > 0)) { plain(ctx, s, mega); return { particles: 0 }; }
    if (red) { faded(ctx, 1 - sm(T / 3), () => plain(ctx, s, mega)); return { particles: 0 }; }
    // it lifts its arms (0-0.8 s) and rises (from 0.3 s, ever faster from 1.1 s), its clock running on, and grows smaller
    // as it goes up and away (from 0.6 s)
    const base = qFor(s, mega), H = base.H, a = sm(win(T, 0, 0.8));
    const s2 = Object.assign({}, s, { t: num(s.t, 0) + T, alt: base.q.alt + H * (0.5 * sm(win(T, 0.3, 1.5)) + 1.7 * ei(win(T, 1.1, 3.0))) });
    s2.pose = mega ? blendW(megaPose(s), { reach: 1 }, a) : blendW(Object.assign({}, s.pose || actPose(s)), ESC_W, a);
    const { q } = qFor(s2, mega), x = num(s.x, 0), gy = num(s.groundY, 0), Kf = H / 100;
    q.scale3 = 1 - 0.55 * sm(win(T, 0.6, 3.0));
    const gI = AFX ? sm(win(T, 0.2, 1.4)) : 0;
    q.glyphK += 1.2 * gI; q.eyeK += 0.5 * gI;
    const fa = 1 - sm(win(T, 1.9, 3.0));
    const hk = {
      post(items, ix) {
        const rig = ix.rig;
        let hz = null;
        for (let i = 0; i < ix.nW; i++) if (items[i].M === WM.housing) { hz = items[i].cz; break; }
        lightAt(rig.core, hz != null ? hz - 0.3 : null, (20 + 20 * win(T, 0.5, 2.5)) * Kf * rig.s3, 'amber', 0.5 * gI);
      },
    };
    const opt = mega ? { night: 0.5, extra: titanExtra(q) } : null;
    let parts = 0, rig = null;
    ctx.save();
    try {
      faded(ctx, fa, () => { rig = figure(ctx, x, gy, H, q, opt, hk); });
      // (once the body has faded out, its rig still places the motes and the light, which end with it)
      if (!rig && H > 2 && isFinite(x) && isFinite(gy)) { q.altU = q.alt / Kf; rig = wardenRig(q); }
      if (rig && AFX && T < 3) {
        // gold motes rising round it, and the eclipse's light taking it
        const pc = figPt(x, gy, Kf, rig.core), ft = figPt(x, gy, Kf, [0, -(q.altU || 0), 0]), s3 = rig.s3, live = [];
        for (let i = 0; i < 16; i++) { const b = T - 0.3 - i * 0.13; if (b >= 0 && b <= 1.3) live.push(i, b); }
        const m = nq(live.length / 2, ql), ga = ctx.globalAlpha;
        ctx.fillStyle = A_C.mote;
        for (let j = 0; j < m; j++) {
          const i = live[j * 2], b = live[j * 2 + 1], sz = (1.6 + 1.2 * h2(i, 2)) * Kf;
          ctx.globalAlpha = ga * 0.8 * Math.sin(Math.PI * b / 1.3) * (1 - sm(win(T, 2.5, 3.0)));
          ctx.fillRect(ft.x + (h2(i, 1) - 0.5) * 70 * Kf * s3 - sz / 2, ft.y - b * 90 * Kf * s3 - sz / 2, sz, sz);
        }
        ctx.globalAlpha = ga;
        parts += tal(m);
        glowU(ctx, pc.x, pc.y, (24 + 50 * win(T, 1.6, 3.0)) * Kf, 'gold', 0.45 * sm(win(T, 1.5, 2.3)) * (1 - sm(win(T, 2.4, 3.0))));
      }
    } finally { ctx.restore(); }
    return { particles: parts };
  }

  // ---- beats and bounds -----------------------------------------------------------------------------------------------------
  const FZ = (a) => Object.freeze(a.map((b) => Object.freeze(b)));
  const entranceBeats = FZ([
    { t: 0, label: 'Dormant', line: 'The Warden stands dark and still on the temple dais, its head bowed.' },
    { t: 0.6, label: 'Glyphs wake', line: 'Gold light runs up its glyphs and rings of light spread across the dais.' },
    { t: 1.6, label: 'Eyes ignite', line: 'Its eyes ignite; it lifts its head and its arms rise as the halo turns.' },
    { t: 3.0, label: 'Fight', line: 'The clock starts.' },
  ]);
  const finaleBeats = FZ([
    { t: 0, label: 'Inner glow', line: 'It staggers and freezes; light floods its gold glyphs and rises in its eyes and round its core.' },
    { t: 1.2, label: 'Break-up', line: 'The fissures crack open with sunlight bursting through, stone chunks fall away and the halo slips and rolls.' },
    { t: 2.8, label: 'Final explosion', flash: 0.35, shake: 14, line: 'The core flares like the diamond ring of an eclipse and the stone body bursts apart.' },
    { t: 3.3, label: 'Debris settles', line: 'The stone pieces crash down on the dais, the halo topples flat and the dust drifts away.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ]);
  const finaleBeatsMega = FZ([
    { t: 0, label: 'Inner glow', line: 'ECLIPSE TITAN staggers and freezes; light floods its gold glyphs and rises in its eyes and round its core.' },
    { t: 0.3, label: 'Suit off', line: 'Its relics fall away in reverse order: crown, ring, chakrams, breastplate, pauldrons, then the great arms.' },
    { t: 1.2, label: 'Break-up', line: 'The fissures crack open with sunlight bursting through, stone chunks fall away and the halo slips and rolls.' },
    { t: 2.8, label: 'Final explosion', flash: 0.45, shake: 14, line: 'The core flares like the diamond ring of an eclipse and the stone body bursts in a wider blast.' },
    { t: 3.3, label: 'Debris settles', line: 'The stone pieces crash down on the dais, the halo topples flat and the dust drifts away.' },
    { t: 4.0, label: 'Score card', line: 'The score card slides in.' },
  ]);
  const escapeBeats = FZ([
    { t: 0, label: 'Arms raised', line: 'The Warden lifts its arms to the eclipse and rises on its rune circle.' },
    { t: 0.3, label: 'Ascend', line: 'It climbs on its column of light, faster and faster, growing smaller as it goes.' },
    { t: 2.0, label: 'Into the eclipse', line: 'Gold motes rise round it as it fades into the light of the eclipse.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ]);
  const escapeBeatsMega = FZ([
    { t: 0, label: 'Arms raised', line: 'ECLIPSE TITAN reaches up to the eclipse and rises on its temple tiers.' },
    { t: 0.3, label: 'Ascend', line: 'It climbs on its column of light, faster and faster, growing smaller as it goes.' },
    { t: 2.0, label: 'Into the eclipse', line: 'Gold motes rise round it as it fades into the light of the eclipse.' },
    { t: 3.0, label: 'Gone', line: 'Then the score card.' },
  ]);
  // The reach measured by renderers.mjs (bounds: every approved start pose, either facing, on the magenta key, the union of
  // the pixels that differ from it) plus 0.02, rounded up to 0.1: [l, r, top] in tank heights. The mega entrance (the
  // harness has none: a mega form arrives by its fusion) was measured the same way (out/p16-entmega.mjs), landing on every
  // mega pose. The finale's tops are set by the hovering Totality poses with the raised arms and the halo, the escape's by
  // the first 1.5 s of the climb, the mega finale's sides by the shed relics.
  const A_BOUNDS = {
    entrance: { S: [3.3, 3.3, 5.4], M: [3.8, 3.8, 6.2], L: [4.3, 4.3, 7], mega: [7.3, 7.3, 13.4] },
    finale: { S: [4.9, 4.8, 8.5], M: [5.6, 5.6, 9.5], L: [6.4, 6.3, 10.4], mega: [8.9, 8.2, 13.2] },
    escape: { S: [3.2, 3.7, 10.1], M: [3.7, 4.2, 11.2], L: [4.1, 4.7, 12.4], mega: [6.9, 6.9, 14.5] },
  };
  function animBounds(kind, size, mega) {
    const row = A_BOUNDS[kind] || A_BOUNDS.finale, b = mega ? row.mega : row[size === 'S' || size === 'L' ? size : 'M'];
    return { l: b[0], r: b[1], top: b[2] };
  }

  if (window.__WARDEN_QA) window.__wardenDbg = { fusionState, flyT, FLY, makeQ, palette, wardenRig, relicSockets, titanQ, rampOf, FUS, getScene, wardenState, drawWardenFigure, titanState, drawTitanFigure };
  (window.WB_BOSSES = window.WB_BOSSES || {}).warden = {
    id: 'warden',
    name: 'ECLIPSE WARDEN',
    level: 5,
    word: 'NIGHTMARE',
    arena: 'eclipse',
    weakSpot: 'The eclipse core in its chest: a ring of gold light around a dark moon, glinting every few seconds. Hits there do double damage, and in Totality it blazes brighter.',
    weapons: [
      { name: 'Sunfire Orbs', desc: 'Golden sun-stones lobbed from its raised hands, each a faceted gem tumbling in its own fire. Each bursts into a patch of flame that burns for a few seconds.', marker: 'circle' },
      { name: 'Temple Stomp', desc: 'Lifts a foot and slams the dais: a wave of stone columns rolls out along both sides of the arena.', marker: 'strip' },
      { name: 'Corona Flare', desc: 'The halo blazes, then a ring of flares bursts out in every direction and comes down on both flanks.', marker: 'strip' },
      { name: 'Shadow Meteors', desc: 'In Totality, obsidian meteors tumbling in violet fire fall from the eclipse, one after another.', marker: 'circle' },
    ],
    phases: [
      { name: 'Awakening', range: '100-66%', desc: 'Wakes on the temple dais and walks the centre plateau, turning to face whichever flank it attacks, lobbing Sunfire Orbs and Temple Stomps. The eclipse on its halo is only partly closed.' },
      { name: 'Ascension', range: '66-33%', desc: 'Levitates on a gold rune circle and flies a figure-eight over the arena that swings toward the camera and away again, banking and turning as it goes. Fires Corona Flares and summons Temple Sentinels; each one shot down drops a supply crate.' },
      { name: 'Totality', range: '33-0%', desc: 'The moon covers the sun: the arena drops to near-night and every tank switches on its headlights. Shadow Meteors fall, Sunfire Orbs come quicker, and the chest core blazes (easier to hit).' },
    ],
    // the four damage looks in the shared shape { range, name, desc } (look kept for older pages)
    damage: [
      { range: '100-66%', name: 'Scuffed', desc: 'Hairline scuffs on the chest, mask and leading pauldron; the moss and gold intact.', look: 'Hairline scuffs on the chest, mask and leading pauldron; the moss and gold intact.' },
      { range: '66-33%', name: 'Cracked', desc: 'Cracks across chest, jaw, kilt and halo ray; the leading pauldron loses a corner; dust trickles from the cracks and a chip breaks off now and then.', look: 'Cracks across chest, jaw, kilt and halo ray; the leading pauldron loses a corner; dust trickles from the cracks and a chip breaks off now and then.' },
      { range: '33-10%', name: 'Breaking', desc: 'A headdress fin, a crest spike, a spike off the pauldron and two halo segments are gone; the chest fissures glow from inside; the gold dims; chunks break off and tumble to the floor in dust.', look: 'A headdress fin, a crest spike, a spike off the pauldron and two halo segments are gone; the chest fissures glow from inside; the gold dims; chunks break off and tumble to the floor in dust.' },
      { range: 'under 10%', name: 'Critical', desc: 'A lower arm has broken off at the elbow, the halo has cracked loose and hangs askew with more of it gone, a corner of the mask has sheared away, the gold has gone dull, the fissures pulse, the eyes, glyphs and eclipse flicker and chunks fall faster.', look: 'Critical: a lower arm has broken off at the elbow, the halo has cracked loose and hangs askew with more of it gone, a corner of the mask has sheared away, the gold has gone dull, the fissures pulse, the eyes, glyphs and eclipse flicker and chunks fall faster.' },
    ],
    minion: { name: 'TEMPLE SENTINEL', desc: 'A small stone guardian (about 1.3 tank heights) that rises from a gold glyph, walks toward the nearest tank and throws sun darts from its spear. Shoot it down and it bursts apart, its pieces tumbling, and drops a supply crate (special ammo).' },
    mega: {
      name: 'ECLIPSE TITAN',
      desc: 'At 15+ players the Warden calls up its temple relics and wears them: two great carved arms lock into sockets in its flanks (six arms), relic pauldrons slam onto its shoulders, a breastplate clamps round its core, the four arcs of a great eclipse ring spiral round it and lock behind its head, and a pagoda crown with a war-mask seals its face. It grows to about twice size S and floats on temple tiers before the burning ring. Weak spot: the eclipse core, visible through the breastplate.',
      weapon: { name: 'Black Sun', desc: 'Forms a lightless orb above its crown and hurls it over a flank. For three seconds it drags tanks and shells toward it, then bursts. A big red circle marks the blast 1.5 s before.', marker: 'circle' },
      weapon2: { name: 'Sun Chakrams', desc: 'Two spinning gold chakrams in its lower hands (part of its suit).' },
      weapons: [
        { name: 'Black Sun', desc: 'Forms a lightless orb above its crown and hurls it over a flank. For three seconds it drags tanks and shells toward it, then bursts. A big red circle marks the blast 1.5 s before.', marker: 'circle' },
        { name: 'Sun Chakrams', desc: 'Two spinning gold chakrams in its lower hands, part of its suit.', marker: null },
      ],
      parts: ['two great carved arms', 'relic pauldrons', 'breastplate', 'sun chakrams', 'eclipse ring', 'pagoda crown and war-mask'],
      fusion: 'The Warden calls its relics (0-0.8 s), they fly in and lock on in order: arms, pauldrons, breastplate, chakrams, ring, crown (0.8-4.4 s), the power surge and growth (4.4-5.4 s), the reveal and name card (5.4-6.0 s). Firing pauses for the 6 s; every player sees the same frame.',
    },
    // the fusion storyboard's beats (t = beat start in s, 0..6; the same moments as its own
    // in-frame captions), for scrubbers
    fusionBeats: [
      { t: 0, label: 'The call', line: 'The Warden turns to face you, lifts all four arms and closes its eclipse; gold glyph rings run across the floor.' },
      { t: 0.8, label: 'Great arms', line: 'Its flank panels swing open and two great carved arms burst from the floor, one behind it and one near the camera, and drive into the sockets.' },
      { t: 2.25, label: 'Pauldrons', line: 'Two relic pauldrons drop out of the sky, tumbling, and slam onto its shoulders.' },
      { t: 2.9, label: 'Breastplate', line: 'A breastplate rises past the camera, turns round to face forward and clamps over its core.' },
      { t: 3.36, label: 'Sun chakrams', line: 'Two spinning gold chakrams sail in from both sides and its lower hands catch them.' },
      { t: 3.7, label: 'Eclipse ring', line: 'Four basalt arcs spiral round it, in front and then behind, and lock round its halo.' },
      { t: 4.15, label: 'Crown + mask', line: 'A pagoda crown spins down from the eclipse, the war-mask swings shut and the eyes ignite.' },
      { t: 4.4, label: 'Power surge', line: 'Every gold inlay lights from the core out and it grows into the Titan on rising temple tiers.' },
      { t: 5.4, label: 'Reveal', line: 'ECLIPSE TITAN: six arms flare out as the name card slides in.' },
    ],
    views: VIEWS.slice(),
    sizes: { S: 1, M: 1.15, L: 1.3, mega: 2, tankHeights: BOSS_S },
    loops: Object.assign({}, LOOPS),
    fusionLength: FUSION_T,
    portrait: PORTRAIT,
    heights: { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 },   // tank heights (REVISION 2), the same scale rule for all five bosses
    // (Plan C task C10, edit a) with s.game, s.pose and s.P: the boss script's pose, converted by gameS
    draw: (ctx, s) => draw(ctx, gameS(s)), drawMinion, drawMega: (ctx, s) => drawMega(ctx, gameS(s)), scene, fusion, fusionLetterbox,
    coreAt: (s) => coreAt(gameS(s), false), coreAtMega: (s) => coreAt(gameS(s), true),
    // Plan P task P16: the entrance, the Victory finale and the escape (see the block above the registry)
    entrance: (ctx, s, k) => entrance(ctx, gameS(s), k), finale: (ctx, s, k) => finale(ctx, gameS(s), k), escape: (ctx, s, k) => escape(ctx, gameS(s), k), animBounds,
    attacks: ATTACKS, entranceLength: 3, finaleLength: 4, escapeLength: 3,
    entranceBeats, finaleBeats, finaleBeatsMega, escapeBeats, escapeBeatsMega,
  };
})();
