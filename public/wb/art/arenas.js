// PLAN C, TASK C8: THE GAME'S COPY OF THE APPROVED ARENAS. This file is the owner-approved preview's
// shared/arenas.js from Plan P's hand-off (wb-preview/shared/handoff.json, approved 2026-11-12, SHA-1
// 55e3926e416b873a980074cc5bb4a6a7301aa674; the frozen original is test/fixtures/wb-approved/arenas.js),
// with only these edits, each marked "(Plan C, edit ...)" where it is made:
//   a  o.surface = {h, gen, dirty}: in a fight the play terrain is drawn from the game's own heightmap
//      (public/wb/wb-world.js), re-rendering only the columns a change touched (in the frame) and re-baking
//      only the extension tiles it touched; the scorch crust and the embers still come from o.craters.
//      A tile with craters is cut over the frames after its bake, a few columns a frame (spec 6.13's 2 ms),
//      and drawn once it is whole; tileStats() also counts these cut steps (cuts). Once the frame is dug its
//      floor layer is folded into its soil layer (spec 6.13's memory: two frame-sized layers, not three)
//   b  o.lanes (the 50 lanes' x01, from arena-ground.js laneX) replaces the demo slots wherever the art reads
//      them, when o.game is set
//   c  release() is called by the fight's controller when the fight is left (task C13; no change here)
//   d  no extension tile is baked during the merge (o.fusion 0-6 s) or once the fight has ended (o.end),
//      spec 6.13 (task C8's own test asks it of the art)
//   e  release() with no size also lets go of the shared glow sprites, which cacheBytes() counts: spec
//      6.13's "everything released on leaving the fight" (task C23's wb_perf found them still held)
//   f  the shared glow sprites are kept least recently used out first, at most 24 of them (spec 6.13's
//      memory; task C23's wb_perf found a fight's eased colours growing them past 50 MB)
//   g  release(w, h) is called by the fight's controller for the size the Warden's merge drew the arena at
//      (its mega camera's taller frame, a second cache entry), half a second after the fusion last drew it;
//      never for the fight's own size (task C23, ruling C10-N31; public/wb/wb-draw.js; no change here)
// Every other line, and so every other pixel, is the owner's approved art: without o.surface, o.game and a
// held bake, this file draws exactly what the hand-off draws (test/wb_render.mjs c8 holds it to that, hash
// for hash). It needs public/wb/art/wb-geom.js loaded first (WB_GEOM.clampCam, ruling RL-4).
//
// Cannons & Canyons -- WORLD BOSS ARENAS, revision 3: the creative AAA arena pass (preview art, not
// game code). Design: wb-preview/.qa/arena-design-r3.md; owner rules: worldboss-brief.md and the
// design bible's REVISION 2 (bigger arenas for the smaller tanks, joined Sky Citadel islands, one
// signature set-piece per arena, quiet ambient life, subtle reactions to the fight).
//
// window.WB_ARENAS = { lunar, geode, skyline, citadel, eclipse }  (window.WB_ARENA_ORDER lists them)
// window.WB_ARENA_CAM = { clamp, xf, apply, toWorld, Z_MIN }        (the optional camera, see o.cam)
//
// THE WIDENED WORLD (Plan P task P3; spec 3.7, 5.4, 6.3, 6.4, 6.13). The arena is 49,800 world units
// wide: the approved frame is x01 0-1 in the middle and an extension of 1.575 frame widths lies on
// each side (x01 -1.575 to 2.575). Inside the frame everything is the approved set-3 art, unchanged:
// with the camera centred on the frame at z = 1 (or no camera) every pixel is the approved one.
//   ground(x01), floor(x01)   defined over the whole world (clamped past its ends): the approved
//                             functions inside 0-1; outside, def.ext.ground and a floor made by the
//                             arena's own makeFloor rule (def.floorParams), eased into the approved floor
//                             over the 600 units next to each seam (widenGround below)
//   gaps                      [[x01a, x01b], ...] where the ground is a drop (> 1), found at load
//   draw / drawFront also take
//     o.cam = { x, y, z }     x anywhere in the world, y with no top limit (the sky carries on upward,
//                             0.25 frame heights of bedrock lie under the frame), z down to Z_MIN; it is
//                             clamped by WB_GEOM.clampCam for the view (camClamp)
//     o.view = { l, t, r, b } the visible rectangle in frame px (default the frame, 0, 0, w, h); the
//                             arena paints all of it: past the frame the extension, above it the top
//                             band carried upward (def.ext.above), below it the bedrock
//     o.hud = [{ l, t, r, b }] the live HUD's screen-fixed rectangles in frame fractions (the
//                             convention of hudKeepOut); when given they replace hudKeepOut for the
//                             movers and the reaction anchors, tested at their SCREEN positions
//     o.qaPlanes = [i, ...]   QA only: draw only those planes (def.planes order, then the play plane,
//                             planeInfo's last entry); a QA draw never bakes a tile
//     o.qaNoBake              QA only: a whole draw that bakes no tile (the tiles exactly as they stand)
//   cacheBytes()              the bytes of every cached canvas (this arena's caches and the shared glow
//                             sprites), tileStats() -> { pool, live, baked, maxBakeMs, waiting }
//   planeInfo                 [{ index, k, camK, box, play }] the planes, the play plane last
// Each plane is baked for the extension in tiles one view wide, from a fixed pool of at most 4
// canvases per plane (as many as the plane can ever show), at most one bake a frame, the least
// recently used released first; a tile not baked yet draws the plane's fallback colour (the mean of
// its approved bitmap's bottom row), never a hole. Hooks the arena tasks (P4-P8) fill in: plane camK
// (camera depth, default k), extPaint(g, w, h, x01a, x01b, e) (static extension art for a span,
// baked into a tile, g translated so frame px x = x01 * w), extAnim(ctx, w, h, t, o, e, dark, FS,
// x01a, x01b) (animated extension art in the visible span), extAbove (task P5: a css colour the plane fills
// the view with above its band, for a plane drawn in the play-plane camera), extReach (task P6: true tiles the plane
// by its reach, one tile a side as wide as the plane can ever look past the frame), and def.ext = { ground(x01), anchors,
// above: { top, stars 0..1 }, bedrock: [3 css colours], paintPlay(g, w, h, x01a, x01b, e, A) }. Until
// an arena's task: the ground held level at the approved edge values, no anchors, no extPaint (the
// fallback colour), above.top the sky plane's top colour without stars, the bedrock the floor's darkest
// colour. The play plane's extension carries the approved terrain outward by its own strata (the
// colours the approved soil and floor show by depth near each seam, laid under the extension's
// ground), or (task P4) by the arena's own paintPlay: its soil and floor painted into a play tile like
// extPaint (A gives the widened ground and floor), terrain only, never anything above the ground.
//
// THE FIGHT (all optional; without them an arena draws its phase-1 pose at 2:00 of the clock):
//   o.phase 1|2|3 (default 1), o.phaseAt (t the phase began; default -Infinity = mood settled),
//   o.prevPhase (the phase the mood crossfades from; default phase - 1),
//   o.hp 0..1 (default by phase 0.85 / 0.5 / 0.17), o.clock 0..600 s of fight (default by phase
//   120 / 300 / 480, 300 for a mega view), o.mega bool, o.fusion null | s into the 6 s merge (>= 6 =
//   after; it may keep counting so the after-state can ease), o.boss {x01, y01, r01} (body centre as
//   frame fractions, r01 = bounding radius / h; default the centre stage), o.events [{kind: 'impact' |
//   'weak' | 'volley' | 'minion' | 'boss', x01, y01, at, power?}] in the SAME timebase as t (keep the
//   ones younger than 8 s), o.tally {volleys, minions, weak} (counted from the fight's start),
//   o.end null | {kind: 'defeat' | 'escape', at}, o.quality 2|1|0 (2 = everything).
//   Every frame is a pure function of (t, o): the same t and o give the same pixels.
// Each arena also has: U(w, h) (a player tank's height, px), moodAt(t, o) -> {key: {x, y}, keyCol,
//   rimCol, amb} (the light right now), fight(t, o) (the resolved fight state), reactionsAt(t, o) (what
//   the reaction director is drawing), bossZone, hudKeepOut (frame-fraction boxes nothing animates in),
//   and two lines of copy: signature (the set-piece) and reactions (how it answers the fight).
//
// The owner's rules this revision follows (worldboss-brief.md "Owner feedback on preview set 1",
// rounds 11-12 and the 3D MOTION RULE):
//   - nothing obstructs a shot anywhere (the Geode pillars are gone; every prop stands in a
//     background plane, never on the play surface);
//   - no rain, no wind, no streaks, nothing drifting in front of the play area; ambient motion lives
//     in the far background, slow and low contrast;
//   - craters STAY for the whole fight, like a normal match, and stop at an unbreakable floor drawn
//     in each arena's own style (no regeneration);
//   - every background thing that moves or turns does it in 3-D: real meshes rotated in 3-D,
//     depth-sorted, lit by the arena's own sky, perspective-projected, passing in front of and
//     behind the scenery; spheres, dishes and beams are true 3-D forms. No flat flips, ever.
//   - twists kept: low gravity (Lunar Rim), roof gaps (Skyline Nine), totality darkness in the
//     Warden's final phase (Eclipse Temple, o.dark).
//
// Each arena:
//   id, name, level, word, color (level colour), boss, mood, twist, twistTag,
//   floorName, floorText, floorTag              copy for the preview pages
//   slots [x01...], bossX 0.5                   where tanks stand; the boss in the centre
//   gravity                                     shell gravity multiplier (1 = the game's)
//   debris [css colours], dust (css colour)     blast chunks and dust
//   light {x, y}                                unit vector TOWARD the key light (screen space, y down),
//   shadow (css colour)                         for contact shadows under tanks
//   ground(x01) -> y01         the untouched walking surface (fraction of frame height); > 1 = a gap
//                              (only Skyline Nine's roof gaps remain; the Sky Citadel is joined)
//   floor(x01)  -> y01         top of the unbreakable floor; craters never dig below it
//   surface(x01, craters, w, h) -> y01   the surface with the craters cut in (gaps: ground(x01))
//   draw(ctx, w, h, t, o)      sky, parallax background planes, then the play terrain with craters
//   drawFront(ctx, w, h, t, o) the Eclipse totality veil only (headlights cut through it)
//   release(w?, h?)            drop cached bitmaps (all of them, or only that size)
//   behindK                    the plane depth o.behind is drawn at
//   geode.cave                 the cave's wall and roof outline, for the Crystal Scorpion (below)
//   o = { reduced: bool,
//         dark: 0..1                      Eclipse totality (ignored elsewhere)
//         craters: [{ x01, depth01?, r01?, y01?, age? }]
//         lights: [{ x, y, face, r }]     Eclipse headlight cut-outs (play-plane px)
//         cam: { x, y, z }                optional camera: centre in frame fractions, zoom >= Z_MIN (the
//                                         widened world above). Each background plane parallaxes by
//                                         its camera depth (camK, default k); the play plane is k = 1,
//                                         and the page draws tanks, shells and the boss under
//                                         WB_ARENA_CAM.apply(ctx, cam, w, h, 1) with cam PRE-CLAMPED
//                                         first by WB_ARENA_CAM.clamp(cam, vw01, vh01) for the view,
//                                         o.view centred on the frame (ruling P3-M3): apply re-clamps
//                                         for a view of the frame's own size only, so a raw camera
//                                         would put them off the terrain; a pre-clamped one passes
//                                         apply unchanged
//         behind(ctx, w, h, t)            optional: drawn after the background planes and before the
//                                         play terrain, under plane behindK's camera (background
//                                         plane art, e.g. the scorpion on the cave walls) }
// Craters follow the game's deform() (public/game-core.js): a dished bowl, half-width r01*w
// (default 0.068h) and depth depth01*h (default 0.04h; 0.8x, for the smaller tanks), centred on the surface where the shell hit
// (y01, or the surface just before this crater, in array order), so repeat hits dig deeper; an
// ejecta rim rises round the lip; digging stops at floor(), like the ruins biome's concrete guard.
// age only fades the fresh scorch and embers. Nothing regenerates.
//
// geode.cave = { k (its perspective scale, 0.3), camK (task P5: 1, the cave plane is drawn in the play-plane
//   camera, spec 3.0, and so is o.behind: geode.behindK is 1), outline: [[x01, y01] x 121] from the left wall foot, up the wall, across the roof,
//   down to the right wall foot; at(s) -> {x01, y01, nx, ny} (s 0..1 by arc length, n = unit normal
//   into the cave, fraction space); atPx(s, w, h) -> {x, y, ang, nx, ny} (px, ang = tangent angle);
//   roofY(x01) -> y01; wallX(side -1|1, y01) -> x01; foot: y01 where the walls meet the far floor }
//
// Art language from public/app.js: posterized flat bands, terrain strata that follow the surface at
// fixed depths (drawTerrain/TLAYERS), flat cartoon silhouettes, glow from gradients. Static art is
// cached per size in offscreen canvases (cropped to each plane's band); the 3-D props are a handful
// of low-poly meshes; glows are pre-rendered sprites; slow evolutions (the Earth's phase, the
// Geode's fractures, the Citadel's sky) are baked synchronously per quantised step, so they stay pure.
// FOCUS (owner: "i dont want it to be hard for the player to focus on the boss"): everything that
// moves or reacts lives BEHIND the play plane, low in contrast and slow; nothing animates in the HUD
// boxes; ambient movers stay out of the boss column and fade near the boss; reactions only darken or
// brighten a little (<= +0.08), never flash, never use warning-marker red.
(function () {
  'use strict';
  const TAU = Math.PI * 2;
  // QA only: when set to an array, the arenas push [id, [x, y], size px, alpha] for each ambient mover
  let ARENA_PROBE = null;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const clamp01 = (v) => clamp(v, 0, 1);
  const lerp = (a, b, t) => a + (b - a) * t;
  const fract = (x) => x - Math.floor(x);
  const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
  const smooth = (t) => t * t * (3 - 2 * t);
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const rgbHex = (c) => '#' + c.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, t) => { const A = hexRgb(a), B = hexRgb(b); return rgbHex([0, 1, 2].map((k) => A[k] + (B[k] - A[k]) * t)); };
  const rgba = (hex, a) => { const c = hexRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (+a).toFixed(3) + ')'; };
  // quantised rgba / rgb strings, cached (the per-frame paths never build strings); alpha in 1/255 steps
  const QS = new Map();
  function rgbaQ(hex, a) {
    const q = Math.round(clamp01(a) * 255);
    const key = hex + q; let s = QS.get(key);
    if (!s) { s = rgba(hex, q / 255); if (QS.size > 12000) QS.clear(); QS.set(key, s); }
    return s;
  }
  const CS = new Map();
  function rgbStr(r, g, b) {
    r = r < 0 ? 0 : r > 255 ? 255 : Math.round(r); g = g < 0 ? 0 : g > 255 ? 255 : Math.round(g); b = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
    const k = (r << 16) | (g << 8) | b; let s = CS.get(k);
    if (!s) { s = 'rgb(' + r + ',' + g + ',' + b + ')'; if (CS.size > 8000) CS.clear(); CS.set(k, s); }
    return s;
  }
  function vnoise(x, seed) { const i = Math.floor(x), f = x - i; const a = hash(i + seed * 1013), b = hash(i + 1 + seed * 1013); return a + (b - a) * f * f * (3 - 2 * f); }
  function fbm(x, seed, oct) { let s = 0, amp = 0.5, fr = 1, n = 0; for (let k = 0; k < (oct || 3); k++) { s += amp * vnoise(x * fr, seed + k * 7.3); n += amp; amp *= 0.5; fr *= 2.03; } return s / n; }
  // 2-D value noise that wraps every P units in x (a planet map that turns seamlessly)
  function vn2(x, y, P, seed) {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const H = (i, j) => hash(((i % P) + P) % P * 57.13 + j * 131.7 + seed * 17.3);
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return lerp(lerp(H(ix, iy), H(ix + 1, iy), u), lerp(H(ix, iy + 1), H(ix + 1, iy + 1), u), v);
  }
  function fbm2(x, y, P, seed) { let s = 0, a = 0.5, f = 1, n = 0; for (let k = 0; k < 4; k++) { s += a * vn2(x * f, y * f, P * f, seed + k); n += a; a *= 0.5; f *= 2; } return s / n; }
  // 1 inside |x-c| < hw, easing to 0 over `ramp`.
  function plateau(x, c, hw, ramp) { const d = Math.abs(x - c) - hw; return d <= 0 ? 1 : d >= ramp ? 0 : 1 - smooth(d / ramp); }
  // a step up of `dy` (negative = higher) centred at x0 over width wd
  const step = (x, x0, wd, dy) => dy * smooth(clamp01((x - x0) / wd + 0.5));

  function getDpr(ctx) { const m = ctx.getTransform(); return Math.sqrt(m.a * m.a + m.b * m.b) || 1; }
  // (Plan C, edit b) where the tanks stand: the game's lanes once a fight has passed them (A.lanes), else the
  // preview's demo slots
  const standX = (A) => A.lanes || A.slots;
  // (Plan C, edit a) the columns of a play tile one cut step works on, copied aside at once while each is cut and
  // laid again (made once, CUT_SPAN px wide, grown to the tallest tile)
  const CUT_SPAN = 64;
  let COL = null;
  function colScratch(hgt) {
    if (!COL) { const c = document.createElement('canvas'); c.width = CUT_SPAN; c.height = 1; COL = { c, g: c.getContext('2d') }; }
    if (COL.c.height < hgt) COL.c.height = hgt;
    return COL;
  }
  function layer(w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { c, g, dpr };
  }
  // a cache cropped to a horizontal band [y0, y1] of the frame; paint it in frame coordinates
  function bandLayer(w, y0, y1, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round((y1 - y0) * dpr));
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, -y0 * dpr);
    return { c, g, y0, dpr };
  }
  const blit = (ctx, L, w, h) => ctx.drawImage(L.c, 0, 0, w, h);
  const blitBand = (ctx, L, w) => ctx.drawImage(L.c, 0, L.y0, w, L.c.height / L.dpr);
  function disc(g, x, y, r) { g.beginPath(); g.arc(x, y, Math.max(0.1, r), 0, TAU); g.fill(); }
  function poly(g, pts) { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); g.fill(); }
  // a soft radial glow, from one pre-rendered sprite per colour (no gradient is built per call)
  // (Plan C, edit f) the sprites are kept least recently used out first, at most SPR_MAX of them (64 KB each): a
  // fight's reactions ease their colours (a chime, the merge, the finale), so it asks for hundreds of colours and a
  // cache that kept every one grew past spec 6.13's 64 MB (task C23); a frame asks for at most a dozen, and a
  // sprite is made from its key alone, so one let go and made again draws the same pixels
  const SPR = new Map(), SPR_MAX = 24;
  function sprite(key, wd, ht, paint) {
    let c = SPR.get(key);
    if (c) { SPR.delete(key); SPR.set(key, c); return c; }   // (Plan C, edit f) the most recently used last
    c = document.createElement('canvas'); c.width = wd; c.height = ht; paint(c.getContext('2d'), wd, ht); SPR.set(key, c);
    while (SPR.size > SPR_MAX) SPR.delete(SPR.keys().next().value);   // (Plan C, edit f) the least recently used out
    return c;
  }
  const glowSprite = (col) => sprite('g' + col, 128, 128, (g) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.45, rgba(col, 0.35)); gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  });
  function glow(g, x, y, r, col, a) {
    if (!(isFinite(x) && isFinite(y) && r > 0 && isFinite(r)) || !(a > 0.003)) return;
    const ga = g.globalAlpha; g.globalAlpha = ga * Math.min(1, a);
    g.drawImage(glowSprite(col), x - r, y - r, r * 2, r * 2); g.globalAlpha = ga;
  }
  // an elliptical soft pool (a glow squashed into the ground or a wall), rotated by ang
  function pool(g, x, y, rx, ry, ang, col, a) {
    if (!(rx > 0.5 && ry > 0.2) || !(a > 0.003)) return;
    g.save(); g.translate(x, y); if (ang) g.rotate(ang); g.scale(1, ry / rx); glow(g, 0, 0, rx, col, a); g.restore();
  }
  // a beam of light from a point: a tapered cone whose alpha falls along it (pre-rendered, drawn
  // rotated and stretched); a0 at the root, a1 at the far end
  const coneSprite = (col, endA) => sprite('c' + col + (endA || 0.25), 64, 256, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 256), e1 = endA || 0.25;
    gr.addColorStop(0, rgba(col, 1)); gr.addColorStop(0.55, rgba(col, lerp(1, e1, 0.6))); gr.addColorStop(1, rgba(col, e1));
    const sg = g.createLinearGradient(0, 0, 64, 0);
    g.fillStyle = gr; g.beginPath(); g.moveTo(30, 0); g.lineTo(34, 0); g.lineTo(64, 256); g.lineTo(0, 256); g.closePath(); g.fill();
    g.globalCompositeOperation = 'destination-in';            // soft edges across the beam
    sg.addColorStop(0, 'rgba(0,0,0,0)'); sg.addColorStop(0.3, 'rgba(0,0,0,1)'); sg.addColorStop(0.7, 'rgba(0,0,0,1)'); sg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sg; g.fillRect(0, 0, 64, 256);
  });
  function beam(g, x0, y0, x1, y1, width, col, a, endA) {
    const L = Math.hypot(x1 - x0, y1 - y0); if (!(L > 1) || !(a > 0.003)) return;
    const ga = g.globalAlpha; g.save(); g.translate(x0, y0); g.rotate(Math.atan2(y1 - y0, x1 - x0) - Math.PI / 2);
    g.globalAlpha = ga * Math.min(1, a); g.drawImage(coneSprite(col, endA), -width / 2, 0, width, L); g.restore(); g.globalAlpha = ga;
  }
  // move from `a` toward `b` at no more than `rate` per second for `dt` seconds, easing at both ends
  function seek(a, b, dt, rate) {
    const d = b - a, ad = Math.abs(d); if (!(dt > 0) || ad < 1e-9) return dt > 0 ? b : a;
    const T = ad / rate * 1.5; return a + d * smooth(clamp01(dt / T));
  }
  // 4-point star glint (a polygon, never a Unicode glyph)
  function glint(g, x, y, s, col) {
    g.fillStyle = col;
    poly(g, [x, y - s, x + s * 0.18, y - s * 0.18, x + s, y, x + s * 0.18, y + s * 0.18, x, y + s, x - s * 0.18, y + s * 0.18, x - s, y, x - s * 0.18, y - s * 0.18]);
  }
  function skyBands(g, w, h, cols, top, bottom) {
    top = top || 0; bottom = bottom == null ? h : bottom;
    const bh = (bottom - top) / cols.length;
    for (let i = 0; i < cols.length; i++) { g.fillStyle = cols[i]; g.fillRect(0, Math.floor(top + i * bh), w, Math.ceil(bh) + 1); }
    if (bottom < h) { g.fillStyle = cols[cols.length - 1]; g.fillRect(0, Math.floor(bottom), w, h - bottom + 1); }
  }
  // atmospheric perspective: tint only what this layer has painted so far (source-atop)
  function hazeAtop(g, w, y0, y1, col, a0, a1) {
    g.save(); g.globalCompositeOperation = 'source-atop';
    const gr = g.createLinearGradient(0, y0, 0, y1);
    gr.addColorStop(0, rgba(col, a0)); gr.addColorStop(1, rgba(col, a1));
    g.fillStyle = gr; g.fillRect(-4, y0, w + 8, y1 - y0); g.restore();
  }
  // a pool of light (radial), painted only over what the layer already holds
  function lightAtop(g, x, y, rx, ry, col, a) {
    g.save(); g.globalCompositeOperation = 'source-atop'; g.translate(x, y); g.scale(1, ry / rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    gr.addColorStop(0, rgba(col, a)); gr.addColorStop(1, rgba(col, 0));
    g.fillStyle = gr; g.fillRect(-rx, -rx, rx * 2, rx * 2); g.restore();
  }

  // ---- terrain strata: the game's drawTerrain idea (each colour a fixed depth below the
  // surface, so seams follow the slope), drawn as polygons. gy(x) -> surface px or NaN (gap),
  // under(x) -> bottom px of the solid (h for ground that runs off the frame).
  function strata(g, w, h, gy, under, bands, stepPx) {
    const st = stepPx || 1, runs = []; let run = [];
    for (let x = 0; x <= w + st; x += st) {
      const xx = Math.min(x, w), y = gy(xx);
      if (isFinite(y)) run.push(xx); else if (run.length) { runs.push(run); run = []; }
      if (xx === w) break;
    }
    if (run.length) runs.push(run);
    for (const r of runs) {
      let d0 = 0;
      for (const [d, col] of bands) {
        g.beginPath();
        for (let i = 0; i < r.length; i++) { const x = r[i]; const y = Math.min(gy(x) + d0, under(x)); i ? g.lineTo(x, y) : g.moveTo(x, y); }
        for (let i = r.length - 1; i >= 0; i--) { const x = r[i]; const y = d === Infinity ? under(x) : Math.min(gy(x) + d, under(x)); g.lineTo(x, y); }
        g.closePath(); g.fillStyle = col; g.fill();
        if (d === Infinity) break; d0 = d;
      }
    }
    return runs;
  }
  // a stroke that follows the surface at a fixed depth (agate lines, sheen, mortar)
  function contour(g, w, gy, under, depth, col, lw, x0, x1, stepPx) {
    g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
    let pen = false;
    for (let x = x0 || 0; x <= (x1 == null ? w : x1); x += stepPx || 2) {
      const s = gy(x); if (!isFinite(s)) { pen = false; continue; }
      const y = s + depth; if (y > under(x) - 0.5) { pen = false; continue; }
      pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true;
    }
    g.stroke();
  }
  // the band between two profiles (a(x) above, b(x) below), filled; NaN columns break it
  function bandFill(g, w, a, b, col, x0, x1, stepPx) {
    const st = stepPx || 1; let run = [];
    const flush = () => {
      if (run.length > 1) {
        g.beginPath(); for (let i = 0; i < run.length; i++) i ? g.lineTo(run[i], a(run[i])) : g.moveTo(run[i], a(run[i]));
        for (let i = run.length - 1; i >= 0; i--) g.lineTo(run[i], b(run[i]));
        g.closePath(); g.fillStyle = col; g.fill();
      }
      run = [];
    };
    for (let x = x0 || 0; x <= (x1 == null ? w : x1) + st; x += st) {
      const xx = Math.min(x, x1 == null ? w : x1);
      if (isFinite(a(xx)) && isFinite(b(xx)) && b(xx) > a(xx) - 0.01) run.push(xx); else flush();
      if (xx === (x1 == null ? w : x1)) break;
    }
    flush();
  }
  // an unbreakable floor that follows the ground's lie, smoothed, `depth` below it (never closer
  // than `minDepth`), tabulated once
  function makeFloor(ground, depth, minDepth, win) {
    const N = 640, T = new Float32Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const x = i / N; let s = 0, n = 0;
      for (let k = -6; k <= 6; k++) { const v = ground(clamp01(x + (k / 6) * win)); if (v <= 1.05) { s += v; n++; } }
      const g0 = ground(x);
      T[i] = g0 > 1.05 ? 1.3 : Math.max((n ? s / n : g0) + depth, g0 + minDepth);
    }
    return (x01) => { const f = clamp01(x01) * N, i = Math.min(N - 1, Math.floor(f)), q = f - i; return T[i] + (T[i + 1] - T[i]) * q; };
  }
  // ---- THE WIDENED GROUND (task P3; .qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js) ----
  // The world is 49,800 units wide (spec 5.4): the approved frame is x01 0-1 and an extension of 1.575
  // frame widths lies on each side, so x01 runs from WX0 to WX1 (WB_GEOM.X01_MIN and X01_MAX).
  // widenGround(ground, floor, ext, fp) gives an arena's ground and floor over the whole world, held at
  // the world's ends beyond it: inside the frame the approved functions themselves, untouched; outside,
  // ext.ground (an arena's own extension ground) or, until an arena has one, the approved edge values held
  // level. The floor outside follows the arena's own makeFloor rule (fp = { depth, minDepth, win }) over
  // the widened ground, eases into the approved floor over the SEAM (600 units) next to each seam, and is
  // never closer than minDepth to the ground. gaps lists the drops (ground > 1) as spans of whole world
  // columns [x01a, x01b]: every GAP_STEP-th of the 49,801 columns is read, and where two reads disagree
  // every column between them, so each drop's ends are exact; a drop narrower than GAP_STEP columns
  // (0.0007 of the frame) could slip between two reads, and .qa/p0/ground.mjs proves that none does.
  const WX0 = -1.575, WX1 = 2.575, SEAM = 0.05, GAP_STEP = 8;
  function widenGround(ground, floor, ext, fp) {
    const g0 = ground(0), g1 = ground(1);
    const eg = ext && typeof ext.ground === 'function' ? ext.ground : (x) => (x < 0 ? g0 : g1);
    const G = (x01) => { const x = x01 < WX0 ? WX0 : x01 > WX1 ? WX1 : x01; return x >= 0 && x <= 1 ? ground(x) : eg(x); };
    // the extension's floor, tabulated every 1/640 of a frame width as the approved table is; the entries
    // well inside the frame are never read (the approved floor answers there), so they are not computed
    const N = Math.round((WX1 - WX0) * 640), STEP = (WX1 - WX0) / N, T = new Float32Array(N + 1);
    for (let i = 0; i <= N; i++) {
      const x = WX0 + i * STEP; if (x > STEP && x < 1 - STEP) continue;
      let s = 0, n = 0;
      for (let k = -6; k <= 6; k++) { const v = G(x + (k / 6) * fp.win); if (v <= 1.05) { s += v; n++; } }
      const gx = G(x);
      T[i] = gx > 1.05 ? 1.3 : Math.max((n ? s / n : gx) + fp.depth, gx + fp.minDepth);
    }
    const wide = (x) => { const f = (x - WX0) / STEP, i = Math.min(N - 1, Math.max(0, Math.floor(f))), q = f - i; return T[i] + (T[i + 1] - T[i]) * q; };
    const F = (x01) => {
      const x = x01 < WX0 ? WX0 : x01 > WX1 ? WX1 : x01;
      if (x >= 0 && x <= 1) return floor(x);
      const d = x < 0 ? -x : x - 1, v = wide(x);
      return Math.max(d >= SEAM ? v : lerp(floor(x < 0 ? 0 : 1), v, smooth(d / SEAM)), G(x) + fp.minDepth);
    };
    const gaps = [], col = (c) => G((c - 18900) / 12000) > 1;
    let state = col(0), from = 0;
    for (let a = 0; a < 49800; a += GAP_STEP) {
      const b = Math.min(49800, a + GAP_STEP);
      if (col(b) === state) continue;
      for (let c = a + 1; c <= b; c++) {
        const s = col(c); if (s === state) continue;
        if (state) gaps.push(Object.freeze([(from - 18900) / 12000, (c - 1 - 18900) / 12000])); else from = c;
        state = s;
      }
    }
    if (state) gaps.push(Object.freeze([(from - 18900) / 12000, (49800 - 18900) / 12000]));
    return { ground: G, floor: F, gaps: Object.freeze(gaps) };
  }
  // ---- END WIDENED GROUND ----

  // =====================================================================================
  // 3-D KIT for the background props that move or turn (the owner's 3D MOTION RULE).
  // Space: x right, y DOWN, z AWAY from the viewer. A pinhole at the origin with focal length F
  // px: screen = (vx, vy) + F * (x, y) / z. Meshes are low-poly parts with outward face normals;
  // each frame they are rotated in 3-D (yaw about y, pitch, roll), back-face culled, depth-sorted
  // far to near, lit with posterized key + rim light from the arena's own sky, hazed with distance.
  // =====================================================================================
  // R = Ry(yaw) * Rz(pitch) * Rx(roll). A model's nose is +x; yaw +PI/2 turns the nose TOWARD the
  // viewer, pitch > 0 lifts the nose, roll turns about the nose.
  function rot3(yaw, pitch, roll) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
    return [cy * cp, cy * sp * cr + sy * sr, -cy * sp * sr + sy * cr,
      -sp, cp * cr, -cp * sr,
      -sy * cp, -sy * sp * cr + cy * sr, sy * sp * sr + cy * cr];
  }
  const yawOf = (dx, dz) => Math.atan2(-dz, dx);
  const mulv = (m, x, y, z) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
  function norm3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

  function Shape() { this.v = []; this.f = []; this.c = []; this.pc = []; this.e = []; }
  // one convex-ish part: verts [[x,y,z]...], faces [[i...]] (indices into verts), cols (one or per face),
  // emit: faces that glow with their own colour (unlit)
  Shape.prototype.part = function (verts, faces, cols, emit) {
    const b = this.v.length / 3; let cx = 0, cy = 0, cz = 0;
    for (const p of verts) { this.v.push(p[0], p[1], p[2]); cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= verts.length; cy /= verts.length; cz /= verts.length;
    faces.forEach((F, i) => {
      this.f.push(F.map((k) => k + b)); this.pc.push([cx, cy, cz]);
      const c = Array.isArray(cols) ? cols[i % cols.length] : cols; this.c.push(typeof c === 'string' ? hexRgb(c) : c);
      this.e.push(!!(emit && (emit === true || emit[i])));
    });
    return this;
  };
  Shape.prototype.box = function (x0, x1, y0, y1, z0, z1, cols, emit) {
    return this.part([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
      [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2]], cols, emit);
  };
  // a thin plate from a 2-D outline in the (a, b) plane, extruded +-t along the third axis
  Shape.prototype.plate = function (pts, axis, t, cols) {
    const n = pts.length, V = [], F = [];
    const P = (a, b, c) => (axis === 'z' ? [a, b, c] : axis === 'y' ? [a, c, b] : [c, a, b]);
    for (const [a, b] of pts) V.push(P(a, b, -t));
    for (const [a, b] of pts) V.push(P(a, b, t));
    F.push([...Array(n).keys()]); F.push([...Array(n).keys()].map((k) => n + n - 1 - k));
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; F.push([k, k2, n + k2, n + k]); }
    return this.part(V, F, cols);
  };
  // a solid of revolution about the x axis: prof [[x, r]...] nose to tail, `seg` around; colFn(ring, seg)
  Shape.prototype.lathe = function (prof, seg, colFn) {
    const V = [], F = [], C = [];
    for (const [x, r] of prof) for (let j = 0; j < seg; j++) { const a = (j / seg) * TAU; V.push([x, -r * Math.cos(a), r * Math.sin(a)]); }
    for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < seg; j++) {
      const j2 = (j + 1) % seg, a = i * seg + j, b = i * seg + j2, c = (i + 1) * seg + j2, d = (i + 1) * seg + j;
      if (prof[i][1] < 1e-6) F.push([a, c, d]); else if (prof[i + 1][1] < 1e-6) F.push([a, b, d]); else F.push([a, b, c, d]);
      C.push(colFn(i, j));
    }
    return this.part(V, F, C);
  };
  Shape.prototype.build = function () {
    const nf = this.f.length, N = new Float64Array(nf * 3), V = this.v;
    for (let f = 0; f < nf; f++) {
      const F = this.f[f]; let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < F.length; i++) {
        const a = F[i] * 3, b = F[(i + 1) % F.length] * 3;
        nx += (V[a + 1] - V[b + 1]) * (V[a + 2] + V[b + 2]); ny += (V[a + 2] - V[b + 2]) * (V[a] + V[b]); nz += (V[a] - V[b]) * (V[a + 1] + V[b + 1]);
        cx += V[a]; cy += V[a + 1]; cz += V[a + 2];
      }
      cx /= F.length; cy /= F.length; cz /= F.length;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const p = this.pc[f];
      if (nx * (cx - p[0]) + ny * (cy - p[1]) + nz * (cz - p[2]) < 0) { nx = -nx; ny = -ny; nz = -nz; }
      N[f * 3] = nx; N[f * 3 + 1] = ny; N[f * 3 + 2] = nz;
    }
    const nv = V.length / 3;
    return { v: Float64Array.from(V), f: this.f, c: this.c, e: this.e, N, W: new Float64Array(nv * 3), S: new Float64Array(nv * 2),
      Z: new Float64Array(nf), NW: new Float64Array(nf * 3), O: new Int32Array(nf) };
  };
  function icoRock(seed, jit) {
    const p = (1 + Math.sqrt(5)) / 2, r = rng(seed);
    const V = [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]]
      .map((v) => { const l = Math.hypot(v[0], v[1], v[2]), k = (1 - jit / 2 + r() * jit) / l; return [v[0] * k, v[1] * k * 0.8, v[2] * k]; });
    const F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
    return { V, F };
  }
  // L = { k: unit toward the key light, kc: [r,g,b] key strength per channel, a: ambient [r,g,b],
  //       r: unit toward a rim light, rc: rim colour [0..255]x3, steps: posterize levels,
  //       spec: specular strength (glints that slide as faces turn), haze: [r,g,b], z0, z1, hmax }
  // P = { F, vx, vy } perspective, or { ortho: true, cx, cy } (pose.x/y/z then only orient + sort)
  function drawMesh(ctx, M, pose, P, L) {
    const m = pose.m, s = pose.s, V = M.v, nv = V.length / 3, W = M.W, S = M.S;
    for (let i = 0; i < nv; i++) {
      const x = V[i * 3], y = V[i * 3 + 1], z = V[i * 3 + 2];
      const rx = (m[0] * x + m[1] * y + m[2] * z) * s, ry = (m[3] * x + m[4] * y + m[5] * z) * s, rz = (m[6] * x + m[7] * y + m[8] * z) * s;
      const wx = rx + pose.x, wy = ry + pose.y, wz = rz + pose.z;
      W[i * 3] = wx; W[i * 3 + 1] = wy; W[i * 3 + 2] = wz;
      if (P.ortho) { S[i * 2] = P.cx + rx; S[i * 2 + 1] = P.cy + ry; }
      else { const iz = P.F / Math.max(1, wz); S[i * 2] = P.vx + wx * iz; S[i * 2 + 1] = P.vy + wy * iz; }
    }
    const N = M.N, NW = M.NW, Z = M.Z, O = M.O; let k = 0;
    for (let f = 0; f < M.f.length; f++) {
      const a = N[f * 3], b = N[f * 3 + 1], c = N[f * 3 + 2];
      const nx = m[0] * a + m[1] * b + m[2] * c, ny = m[3] * a + m[4] * b + m[5] * c, nz = m[6] * a + m[7] * b + m[8] * c;
      const F = M.f[f]; let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < F.length; i++) { const q = F[i] * 3; cx += W[q]; cy += W[q + 1]; cz += W[q + 2]; }
      cx /= F.length; cy /= F.length; cz /= F.length;
      const vis = P.ortho ? nz < 0 : nx * cx + ny * cy + nz * cz < 0;
      if (!vis) continue;
      Z[f] = cz; NW[f * 3] = nx; NW[f * 3 + 1] = ny; NW[f * 3 + 2] = nz; O[k++] = f;
    }
    for (let i = 1; i < k; i++) { const f = O[i]; let j = i - 1; while (j >= 0 && Z[O[j]] < Z[f]) { O[j + 1] = O[j]; j--; } O[j + 1] = f; }
    const st = L.steps || 3, seam = L.seam == null ? 0.6 : L.seam;
    ctx.lineJoin = 'round';
    for (let q = 0; q < k; q++) {
      const f = O[q], C = M.c[f], nx = NW[f * 3], ny = NW[f * 3 + 1], nz = NW[f * 3 + 2];
      let r, g, b;
      if (M.e[f]) { r = C[0]; g = C[1]; b = C[2]; }
      else {
        let d = nx * L.k[0] + ny * L.k[1] + nz * L.k[2]; d = d > 0 ? Math.round(d * st) / st : 0;
        r = C[0] * (L.a[0] + L.kc[0] * d); g = C[1] * (L.a[1] + L.kc[1] * d); b = C[2] * (L.a[2] + L.kc[2] * d);
        if (L.r) { const e = nx * L.r[0] + ny * L.r[1] + nz * L.r[2]; if (e > 0.3) { const w = e > 0.62 ? 1 : 0.5; r += L.rc[0] * w; g += L.rc[1] * w; b += L.rc[2] * w; } }
        if (L.spec) {
          const h0 = L.k[0], h1 = L.k[1], h2 = L.k[2] - 1, hl = Math.hypot(h0, h1, h2) || 1;
          const sp = (nx * h0 + ny * h1 + nz * h2) / hl;
          if (sp > 0.9) { const w = (sp > 0.975 ? 1 : 0.45) * L.spec; r += 200 * w; g += 190 * w; b += 170 * w; }
        }
      }
      if (L.haze) { const fz = Math.round(clamp01((Z[f] - L.z0) / (L.z1 - L.z0)) * (L.hmax || 0.6) * 8) / 8; r += (L.haze[0] - r) * fz; g += (L.haze[1] - g) * fz; b += (L.haze[2] - b) * fz; }
      const col = rgbStr(Math.min(r, 250), Math.min(g, 250), b), F = M.f[f];   // a glint is near-white, never pure white
      ctx.beginPath(); ctx.moveTo(S[F[0] * 2], S[F[0] * 2 + 1]);
      for (let i = 1; i < F.length; i++) ctx.lineTo(S[F[i] * 2], S[F[i] * 2 + 1]);
      ctx.closePath(); ctx.fillStyle = col; ctx.fill();
      if (seam) { ctx.strokeStyle = col; ctx.lineWidth = seam; ctx.stroke(); }
    }
    return k;
  }
  // a world point that projects to screen (sx, sy) at relative depth zr (z = zr * F)
  const W3 = (P, sx, sy, zr) => [(sx - P.vx) * zr, (sy - P.vy) * zr, zr * P.F];
  const proj = (P, x, y, z) => { const iz = P.F / Math.max(1, z); return [P.vx + x * iz, P.vy + y * iz, iz]; };

  // ---- camera: background planes parallax against an optional camera ----------------------
  // cam = { x, y } frame-fraction centre and z zoom. Plane k (0 = infinitely far, 1 = the play plane)
  // sees the camera scaled by its camera depth k, so far planes barely move and the play plane moves
  // fully. (Task P3) camClamp delegates to WB_GEOM.clampCam: the zoom never drops below Z_MIN, the centre
  // stays inside the world's two ends for the view's width (vw01, vh01: the view's size at zoom 1 in
  // fitted-frame widths and heights) and above the bedrock's foot, and there is no top limit. While the
  // camera stays in the approved camera's range (the frame fills the view: y from m to 1 - m, m = 0.5 / z)
  // every plane parallaxes vertically by k, exactly as approved; beyond that range every plane follows the
  // camera fully, so a camera that climbs after a shell leaves the whole arena below it and sees the sky
  // carried upward, and one that sinks into the bedrock takes every plane with it. The extra rise or fall
  // is the same for every plane, so their layering stays the approved one.
  const Z_MIN = 0.3909;                    // WB_CAM_DATA.zMin (task P2, ruling P2-2): the smallest zoom any module camera reaches
  function camClamp(cam, vw01 = 1, vh01 = 1) {
    const z = cam.z == null || !isFinite(+cam.z) ? 1 : +cam.z;
    return WB_GEOM.clampCam({ x: cam.x == null ? 0.5 : +cam.x, y: cam.y == null ? 0.5 : +cam.y, z }, vw01, vh01, Z_MIN);
  }
  // the transform of a plane at camera depth k for a camera c that is ALREADY clamped, with the view's
  // centre at (vcx, vcy) frame px: [zoom, tx, ty], plane px -> frame px (written into out when given)
  function camXfC(c, w, h, k, vcx, vcy, out) {
    const z = 1 + (c.z - 1) * k, m = 0.5 / c.z, yn = clamp(c.y, Math.min(m, 1 - m), Math.max(m, 1 - m));
    const cx = w * (0.5 + (c.x - 0.5) * k), cy = h * (0.5 + (yn - 0.5) * k + (c.y - yn));
    const T = out || [0, 0, 0];
    T[0] = z; T[1] = vcx - cx * z; T[2] = vcy - cy * z;
    return T;
  }
  function camXf(cam, w, h, k) { return cam ? camXfC(camClamp(cam), w, h, k, w / 2, h / 2) : null; }
  function camApply(ctx, cam, w, h, k) { const T = camXf(cam, w, h, k); if (T) ctx.transform(T[0], 0, 0, T[0], T[1], T[2]); }
  function camToWorld(cam, w, h, sx, sy) { const T = camXf(cam, w, h, 1); return T ? [(sx - T[1]) / T[0], (sy - T[2]) / T[0]] : [sx, sy]; }

  // ---- craters (the game's deform: bowl + ejecta rim + the floor guard) ---------------------
  function surfAt(x, list, base, fl) {
    let y = base(x); if (!isFinite(y)) return y;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]; if (x <= k.x0 || x >= k.x1) continue;
      const dx = x - k.cx, ax = Math.abs(dx);
      if (ax < k.R) {
        const u = dx / k.R, v = k.cy + k.D * Math.pow(1 - u * u, 1.15);
        if (v > y) y = Math.max(y, Math.min(v, fl(x)));
      } else if (k.rim > 0) {
        const u = (ax - k.R) / (0.5 * k.R); y -= k.rim * 0.5 * (1 + Math.cos(Math.PI * u));
      }
    }
    return y;
  }
  function mergeSpans(list, w) {
    const sp = list.map((k) => [Math.max(0, Math.floor(k.x0) - 1), Math.min(w, Math.ceil(k.x1) + 1)]).sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const s of sp) { const L = out[out.length - 1]; if (L && s[0] <= L[1]) L[1] = Math.max(L[1], s[1]); else out.push(s.slice()); }
    return out;
  }

  // ---- the fight: the shared state every arena reads (see THE FIGHT at the top) ----------------------
  const PH_HP = [0.85, 0.5, 0.17], PH_CLOCK = [120, 300, 480];
  // the HUD boxes measured from the fight-screen mock (frame fractions): nothing animates in them
  const HUD = Object.freeze({ you: Object.freeze({ x0: 0, x1: 0.38, y0: 0, y1: 0.18 }), menu: Object.freeze({ x0: 0.92, x1: 1, y0: 0, y1: 0.21 }) });
  // (task P3) o.hud, the live HUD's screen-fixed rectangles in frame fractions, replaces these boxes for the
  // movers and the reaction anchors: while a plane's live layer is drawn with o.hud given, HUDV holds that
  // plane's camera transform and the rectangles, and inHud, hudHit and hudFade test SCREEN positions.
  // Without o.hud, HUDV is null and the approved boxes are tested in the plane's own frame, as approved.
  let HUDV = null;                         // { T: [zoom, tx, ty], w, h, rects: [{ l, t, r, b }] } or null
  const inHud = (x01, y01, pad) => {
    pad = pad || 0;
    if (!HUDV) return (x01 < HUD.you.x1 + pad && y01 < HUD.you.y1 + pad) || (x01 > HUD.menu.x0 - pad && y01 < HUD.menu.y1 + pad);
    const T = HUDV.T, sx = (T[0] * x01 * HUDV.w + T[1]) / HUDV.w, sy = (T[0] * y01 * HUDV.h + T[2]) / HUDV.h;
    for (const R of HUDV.rects) if (sx > R.l - pad && sx < R.r + pad && sy > R.t - pad && sy < R.b + pad) return true;
    return false;
  };
  // the screen gap (frame fractions) between a disc at plane px (x, y) of radius r and the nearest o.hud
  // rectangle: 0 where they touch, Infinity without o.hud
  function hudGap(x, y, r) {
    if (!HUDV) return Infinity;
    const T = HUDV.T, sx = (T[0] * x + T[1]) / HUDV.w, sy = (T[0] * y + T[2]) / HUDV.h, rx = T[0] * r / HUDV.w, ry = T[0] * r / HUDV.h;
    let best = Infinity;
    for (const R of HUDV.rects) {
      const d = Math.hypot(Math.max(R.l - (sx + rx), (sx - rx) - R.r, 0), Math.max(R.t - (sy + ry), (sy - ry) - R.b, 0));
      if (d < best) best = d;
    }
    return best;
  }
  const hudHit = (x, y, r, pad) => hudGap(x, y, r) <= (pad || 0);
  // a mover's alpha factor: 0 where it touches an o.hud rectangle, rising to 1 over 0.03 of the frame; 1 without o.hud
  const hudFade = (x, y, r) => (HUDV ? smooth(clamp01(hudGap(x, y, r) / 0.03)) : 1);
  // how far (plane px) a beam from plane px (x, y) along the unit direction (ux, uy), hw px either side of
  // its line, can reach before it would enter an o.hud rectangle; L itself without o.hud
  function hudRay(x, y, ux, uy, L, hw) {
    if (!HUDV) return L;
    const T = HUDV.T, sx = (T[0] * x + T[1]) / HUDV.w, sy = (T[0] * y + T[2]) / HUDV.h, dx = T[0] * ux / HUDV.w, dy = T[0] * uy / HUDV.h;
    const ex = T[0] * hw / HUDV.w, ey = T[0] * hw / HUDV.h;
    for (const R of HUDV.rects) {
      let t0 = 0, t1 = L, ok = true;
      if (Math.abs(dx) < 1e-12) { if (sx < R.l - ex || sx > R.r + ex) ok = false; }
      else { let a = (R.l - ex - sx) / dx, b = (R.r + ex - sx) / dx; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (Math.abs(dy) < 1e-12) { if (sy < R.t - ey || sy > R.b + ey) ok = false; }
      else { let a = (R.t - ey - sy) / dy, b = (R.b + ey - sy) / dy; if (a > b) { const q = a; a = b; b = q; } t0 = Math.max(t0, a); t1 = Math.min(t1, b); }
      if (ok && t0 <= t1 && t0 < L) L = Math.max(0, t0);
    }
    return L;
  }
  const BOSS_ZONE = Object.freeze({ halfW: 0.19, top: 0.05 });
  // THE REACTION DIRECTOR. Pure: it reads only the events and t, keeps no history, and every
  // decision depends only on events inside its own slots.
  //   1 candidates: events aged 0..8 s with a known kind and a finite x01 (impacts under power 0.5 drop)
  //   2 one per kind per slot (impact 0.75 s, weak 2 s, minion 1 s, volley 5 s, boss 0.5 s): the earliest
  //     (the volley slot is 5 s, not 8: with 8 s a second volley could pop in half-way through once the
  //     first one aged out of the 8 s list)
  //   3 one per global 0.5 s slot, by priority boss > volley > minion > weak > impact; it STARTS at the
  //     slot's end, on a 0.5 s grid, so no 1 s window ever holds more than 2 starts
  //   4 durations <= 3 s, so at most 6 are live
  const REACT = Object.freeze({ impact: { slot: 0.75, dur: 2.4, pri: 1 }, weak: { slot: 2, dur: 1.5, pri: 2 }, minion: { slot: 1, dur: 2.5, pri: 3 }, volley: { slot: 5, dur: 3, pri: 4 }, boss: { slot: 0.5, dur: 3, pri: 5 } });
  function direct(t, evs) {
    const out = []; if (!Array.isArray(evs) || !evs.length) return out;
    const kindWin = new Map(), glob = new Map();
    for (const ev of evs) {
      if (!ev || !REACT[ev.kind] || !isFinite(ev.x01) || !isFinite(ev.at)) continue;
      const age = t - ev.at; if (!(age >= 0 && age <= 8)) continue;
      if (ev.kind === 'impact' && (ev.power == null ? 1 : +ev.power) < 0.5) continue;
      const key = ev.kind + Math.floor(ev.at / REACT[ev.kind].slot), cur = kindWin.get(key);
      if (!cur || ev.at < cur.at || (ev.at === cur.at && ev.x01 < cur.x01)) kindWin.set(key, ev);
    }
    for (const ev of kindWin.values()) {
      const g = Math.floor(ev.at / 0.5), cur = glob.get(g), p = REACT[ev.kind].pri;
      if (!cur || p > REACT[cur.kind].pri || (p === REACT[cur.kind].pri && (ev.at < cur.at || (ev.at === cur.at && ev.x01 < cur.x01)))) glob.set(g, ev);
    }
    for (const [g, ev] of glob) {
      const start = (g + 1) * 0.5, age = t - start, R = REACT[ev.kind];
      if (age >= 0 && age < R.dur) out.push({ kind: ev.kind, ev, x01: clamp(+ev.x01, WX0, WX1), y01: isFinite(ev.y01) ? +ev.y01 : NaN, age, dur: R.dur, start, q: age / R.dur, seed: g });   // (P3) the whole widened world, not 0-1
    }
    out.sort((a, b) => a.start - b.start);
    return out;
  }
  // a reaction's envelope: up over `up` s, held, down over the last `down` s (never faster than 0.4 s
  // in and 1 s out: the design's ramps are >= 0.4 s in and >= 0.8 s out)
  const env = (R, up, down) => clamp01(R.age / Math.max(0.4, up || 0.4)) * clamp01((R.dur - R.age) / Math.max(1, down || 1));
  function fightOf(ground, t, o) {
    const ph = o.phase === 2 || o.phase === 3 ? o.phase : 1, rd = !!o.reduced;
    const pa = isFinite(o.phaseAt) ? +o.phaseAt : -Infinity;
    const mk = clamp01((t - pa) / (rd ? 4 : 2.5));
    const pp = o.prevPhase === 1 || o.prevPhase === 2 || o.prevPhase === 3 ? o.prevPhase : Math.max(1, ph - 1);
    const mega = !!o.mega, fu = o.fusion != null && isFinite(o.fusion) ? Math.max(0, +o.fusion) : null;
    const b = o.boss || {}, g5 = ground(0.5), gy = g5 > 1.05 ? 0.7 : g5;
    const T = o.tally || {}, cnt = (v) => (isFinite(v) && v > 0 ? Math.floor(v) : 0);
    const end = o.end && (o.end.kind === 'defeat' || o.end.kind === 'escape') && isFinite(o.end.at) && t >= o.end.at ? { kind: o.end.kind, at: +o.end.at, age: t - o.end.at } : null;
    const F = {
      phase: ph, prev: mk >= 1 ? ph : pp, moodK: smooth(mk), phaseAt: pa, phaseAge: t - pa, hasPhase: o.phase === 1 || o.phase === 2 || o.phase === 3,
      hp: isFinite(o.hp) ? clamp01(+o.hp) : PH_HP[ph - 1],
      clock: isFinite(o.clock) ? clamp(+o.clock, 0, 600) : mega ? 300 : PH_CLOCK[ph - 1],
      mega, fusion: fu, megaK: mega ? (fu == null ? 1 : smooth(clamp01((fu - 5.4) / 0.6))) : 0,
      boss: { x01: isFinite(b.x01) ? +b.x01 : 0.5, y01: isFinite(b.y01) ? +b.y01 : gy - 0.2, r01: isFinite(b.r01) && b.r01 > 0 ? +b.r01 : 0.22 },
      tally: { volleys: cnt(T.volleys), minions: cnt(T.minions), weak: cnt(T.weak) },
      end, quality: o.quality === 0 || o.quality === 1 ? o.quality : 2, rd, amb: rd ? 0.35 : 1,
      reacts: direct(t, o.events),
    };
    F.s = F.clock / 600;
    // blend a per-phase value list [p1, p2, p3] across the mood crossfade
    F.mood = (L) => lerp(L[F.prev - 1], L[F.phase - 1], F.moodK);
    return F;
  }
  // ambient movers fade to 35% near the boss: 1 beyond 1.6 r, 0.35 inside 1.2 r (px in, any plane)
  function quiet(F, w, h, x, y) {
    const r = F.boss.r01 * h, d = Math.hypot(x - F.boss.x01 * w, y - F.boss.y01 * h);
    return 0.35 + 0.65 * smooth(clamp01((d - 1.2 * r) / (0.4 * r)));
  }
  // true when a reaction anchor at (x, y) px would sit inside 1.4 r of the boss
  const nearBoss = (F, w, h, x, y) => Math.hypot(x - F.boss.x01 * w, y - F.boss.y01 * h) < 1.4 * F.boss.r01 * h;

  // ---- the widened world's drawing machinery (task P3) ----------------------------------------------------
  const OV = 2;                            // frame px an extension fill or tile reaches under the approved art, so no seam column lets the plane behind show
  const EPS = 1e-6;
  const STAR_COL = Object.freeze(['#e9eeff', '#cdd7ff', '#ffe9cc', '#dfe4ff']);   // never pure white
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  // one small read-back canvas for the colours sampled when a cache is built (the fallback colours, the
  // sky's top colour, the terrain's strata by depth): an approved layer is copied into it and read there,
  // never read back itself, and it is shrunk to 1 x 1 px again afterwards
  let RB = null;
  function readBack(W, H) {
    if (!RB) { const c = document.createElement('canvas'); RB = { c, g: c.getContext('2d', { willReadFrequently: true }) }; }
    RB.c.width = Math.max(1, W); RB.c.height = Math.max(1, H);   // reassigned: a cleared canvas and a fresh state
    return RB.g;
  }
  // the alpha-weighted mean colour of RGBA pixels from..to (byte offsets, every step bytes), their mean
  // alpha (0..255) and the share of them that is opaque
  function meanOf(d, from, to, step) {
    let r = 0, g = 0, b = 0, a = 0, n = 0, full = 0;
    for (let i = from; i < to; i += step) { const al = d[i + 3]; r += d[i] * al; g += d[i + 1] * al; b += d[i + 2] * al; a += al; n++; if (al >= 250) full++; }
    return { r: a ? r / a : 0, g: a ? g / a : 0, b: a ? b / a : 0, a: n ? a / n : 0, full: n ? full / n : 0 };
  }
  const isCanvas = (v) => typeof v.getContext === 'function' && typeof v.width === 'number' && typeof v.height === 'number';
  // QA (WB_ARENA_QA.view and .ext): per arena, the last draw's clamped camera and play-plane transform, and
  // the extension defaults its cache resolved
  const QA_VIEW = new Map(), QA_EXT = new Map();

  // ---- the arena factory ---------------------------------------------------------------------------
  // def: { ground, floor, under?, planes: [{ k, box?: [y0, y1], paint?(g, w, h, e), paintNight?,
  //        anim?(ctx, w, h, t, o, e, dark), lit?(...) drawn after the darkness, clipped above ground }],
  //        soil(g, w, h, e, gy, under, fl)  the breakable layers (craters cut and re-band them),
  //        floorArt(g, w, h, e, gy, under, fl)  the unbreakable floor and anything else that never
  //        changes (alleys, chains), mid?(ctx, w, h, t, o, e, dark, gyNow) animated ground props,
  //        front?(...), night?: { col, a } (darkness = this overlay, which equals mixing every colour
  //        toward col by a), behindK, cap (crater lit/shade strip depth, fraction of h),
  //        lightHi, lightLo (crater wall colours toward / away from the key light), scorch, prepare?,
  //        (task P3) floorParams { depth, minDepth, win } (the floor's makeFloor rule, for the extension),
  //        ext? { ground, anchors, above, bedrock } and the planes' camK, extPaint, extAnim (see the top) }
  function makeArena(meta, def) {
    const A = Object.assign({}, meta);
    const caches = new Map();
    // (P3) the widened world's ground and floor. The approved bitmaps are still painted from the approved
    // functions themselves (def.ground, def.floor: baseFn and floorFn below), so they stay byte for byte
    const WG = widenGround(def.ground, def.floor, def.ext, def.floorParams);
    A.ground = WG.ground; A.floor = WG.floor; A.gaps = WG.gaps; A.behindK = def.behindK == null ? 0.5 : def.behindK;
    const EXT = def.ext || {}, N = def.planes.length, PLAY = N, BEHIND = N + 1;
    const KOF = def.planes.map((P) => (P.camK == null ? P.k : P.camK)).concat([1, A.behindK]);   // each plane's camera depth
    A.planeInfo = Object.freeze(def.planes.map((P, i) => Object.freeze({ index: i, k: P.k, camK: KOF[i], box: Object.freeze(P.box ? P.box.slice() : [0, 1]), play: false, ext: !!P.extPaint }))
      .concat([Object.freeze({ index: N, k: 1, camK: 1, box: Object.freeze([0, 1]), play: true, ext: true })]));
    const STATS = { baked: 0, maxBakeMs: 0, waiting: 0, cuts: 0 };   // (Plan C, edit a) cuts: the cut steps (cutStep)
    const QV = { cam: null, T: [1, 0, 0], view: { l: 0, t: 0, r: 0, b: 0 }, vw01: 1, vh01: 1 };
    QA_VIEW.set(meta.id, QV);
    const baseFn = (w, h) => (x) => { const v = def.ground(x / w); return v > 1.05 ? NaN : v * h; };
    const floorFn = (w, h) => (x) => def.floor(x / w) * h;
    const memo = new WeakMap();
    function resolve(craters, w, h) {
      // (P4, ruling P3-M4) a crater whose bowl reaches into the frame is carved there (in the frame only: the
      // extensions' craters come with the game's terrain, o.surface, Plan C), its centre placed on the widened
      // ground and floor; inside the frame these are the approved functions themselves
      const base = (x) => { const v = A.ground(x / w); return v > 1.05 ? NaN : v * h; }, fl = (x) => A.floor(x / w) * h, list = [];
      for (const c of craters) {
        if (!c || !isFinite(c.x01)) continue;
        const R = c.r01 ? c.r01 * w : h * 0.068, D = (c.depth01 == null ? 0.04 : c.depth01) * h;
        const cx = c.x01 * w; if (cx + R <= 0 || cx - R >= w || !isFinite(base(cx))) continue;
        const before = surfAt(cx, list, base, fl);
        const cy = c.y01 != null && isFinite(c.y01) ? c.y01 * h : before;
        if (!isFinite(cy)) continue;
        const dug = Math.max(0, Math.min(cy + D, fl(cx)) - before);
        list.push({ cx, cy, R, D, rim: Math.min(D * 0.15, dug * 0.4), age: c.age || 0, x0: cx - R * 1.5, x1: cx + R * 1.5 });
      }
      let sig = w + 'x' + h;
      for (const k of list) sig += ';' + k.cx.toFixed(1) + ',' + k.cy.toFixed(1) + ',' + k.R.toFixed(1) + ',' + k.D.toFixed(1);
      return { list, sig, base, fl };
    }
    function fieldFor(craters, w, h) {
      if (!craters || !craters.length) return null;
      const last = craters[craters.length - 1], m = memo.get(craters);
      if (m && m.n === craters.length && m.w === w && m.h === h && m.last === last && m.lx === (last && last.x01) && m.ly === (last && last.y01)) return m.F;
      const F = resolve(craters, w, h);
      memo.set(craters, { n: craters.length, w, h, last, lx: last && last.x01, ly: last && last.y01, F });
      return F;
    }
    A.surface = function (x01, craters, w, h) {
      if (!(x01 >= 0 && x01 <= 1)) return A.ground(x01);       // (P3) the extensions: the widened ground
      const g = def.ground(x01); if (g > 1.05 || !craters || !craters.length) return g;
      const F = fieldFor(craters, w, h); if (!F || !F.list.length) return g;
      const y = surfAt(x01 * w, F.list, F.base, F.fl); return isFinite(y) ? y / h : g;
    };
    // ---- (Plan C, edit b) THE GAME'S LANES ----------------------------------------------------------------------
    // A fight passes o.lanes with o.game: the 50 lanes' x01 (arena-ground.js laneX). The art that keeps clear of
    // where tanks stand reads them instead of the demo slots (standX). It is baked per size, so new lanes drop the
    // caches once; the same lanes every frame change nothing. Lanes 1-4 are the approved slots, and lanes 5-25 lie
    // outside the frame, so the approved frame's pixels are the same either way.
    A.lanes = null;
    function useLanes(L) {
      if (!Array.isArray(L) || !L.length || !L.every((v) => typeof v === 'number' && isFinite(v))) return;
      const cur = A.lanes;
      if (cur && cur.length === L.length && cur.every((v, i) => v === L[i])) return;
      A.lanes = Object.freeze(L.slice());
      A.release();
    }
    // ---- (Plan C, edit a) THE GAME'S GROUND, o.surface = { h, gen, dirty } --------------------------------------
    // In a fight the ground is the game's heightmap (public/wb/wb-world.js: one Int16 surface height per world
    // column, 49,801 of them, y down in world units, dug by every client exactly as the server digs it), so a
    // crater is drawn where the shells and the tanks find it. gen counts the changes to h; dirty lists the spans
    // of columns ([x0, x1], both ends included) changed since the previous draw that passed o.surface. The dig
    // drawn at a column is h minus the untouched heightmap, round(ground(x01) x 5,520) (arena-ground.js's
    // baseTerrain of the same ground), added to the approved surface, so a column nobody dug keeps every approved
    // pixel. In the frame the play terrain is a cached layer, repainted only in the columns a change touched; in
    // the extensions a tile a change touched is baked again (it keeps drawing until then, so it never shows a
    // hole) and cut, CUT_COLS columns a frame, before it is drawn. A cache that missed a change (another size drawn in between, a new heightmap, a new key light)
    // repaints all of its columns. Each device column is painted from its own heights alone (its cut, the far
    // wall of the bowl behind it, the light and the fresh-cut shade on its floor), so the columns a change
    // repaints come out exactly as a full repaint paints them. The scorch crust and the embers still come from
    // o.craters (their ages), drawn on this surface.
    const SURF_W = 49800, SURF_H = 5520, SURF_FX = 18900, SURF_FW = 12000, NONE = -32768, DROP = -32767;
    let baseH = null, lastH = null, lastGen = NaN, AO = null;
    const PAL = [null, null];
    const surfOk = (S) => !!S && ArrayBuffer.isView(S.h) && S.h.length > SURF_W && typeof S.gen === 'number' && isFinite(S.gen);
    // the untouched heightmap at world column i, computed once per column (DROP where the ground is a drop)
    function baseAt(i) {
      if (!baseH) baseH = new Int16Array(SURF_W + 1).fill(NONE);
      let v = baseH[i];
      if (v === NONE) { const g = A.ground((i - SURF_FX) / SURF_FW); v = baseH[i] = g > 1 ? DROP : Math.round(g * SURF_H); }
      return v;
    }
    // the dig at frame px x of a w x h frame, px down (up for an ejecta rim): straight between columns, as
    // game-core's surfaceAt reads h; 0 over a drop and past the world's ends
    function digPx(H, x, w, h) {
      const X = SURF_FX + x / w * SURF_FW;
      if (!(X >= 0 && X <= SURF_W)) return 0;
      const i = Math.min(SURF_W - 1, Math.floor(X)), f = X - i, b0 = baseAt(i), b1 = baseAt(i + 1);
      if (b0 === DROP || b1 === DROP) return 0;
      const d0 = H[i] - b0, d1 = H[i + 1] - b1;
      return (d0 + (d1 - d0) * f) * h / SURF_H;
    }
    // the far wall's colours across a bowl (the approved crater wall's gradient, lit side first), 17 steps
    function wallPal(litRight) {
      const i = litRight ? 1 : 0; if (PAL[i]) return PAL[i];
      const W = def.wall, a = litRight ? W[0] : W[1], b = litRight ? W[1] : W[0], m = W[2] || mix(W[0], W[1], 0.5);
      PAL[i] = Object.freeze(Array.from({ length: 17 }, (_, q) => (q <= 8 ? mix(a, m, q / 8) : mix(m, b, (q - 8) / 8))));
      return PAL[i];
    }
    // one device column X of a bowl, after its cut: the far wall behind the cut (coloured by where the column
    // lies across the bowl, read from its slope: the wall's left edge where the ground falls away, its middle at
    // the bottom), darkening toward the bottom, its rim catching a line of light; then the bowl's floor catching
    // the key light or turning from it, fresh-cut ground darker (the approved crater's look, per column). s, n
    // the untouched and the dug surface, n0, n1 the dug surface a frame px either side, fl the floor (frame px);
    // k device px per frame px, oy the frame y of the canvas's top row
    function bowlCol(g, X, s, n, n0, n1, fl, k, oy, h, LT) {
      const ok = isFinite(n0) && isFinite(n1), sl = ok ? (n1 - n0) / 2 : 0;
      if (n - s > 0.02) {
        g.fillStyle = wallPal(LT.x < 0)[Math.round(clamp01(0.5 - Math.atan(sl) / Math.PI) * 16)];
        g.fillRect(X, (s - oy) * k, 1, (n - s) * k);
        if (!AO) { AO = g.createLinearGradient(0, 0, 0, 1); AO.addColorStop(0, 'rgba(0,0,0,0)'); AO.addColorStop(1, 'rgba(0,0,0,0.38)'); }
        g.setTransform(1, 0, 0, (n - s) * k, 0, (s - oy) * k); g.fillStyle = AO; g.fillRect(X, 0, 1, 1); g.setTransform(1, 0, 0, 1, 0, 0);
        if (n - s >= 0.6) { g.fillStyle = rgbaQ(def.lightHi, 0.45); g.fillRect(X, (s - oy) * k, 1, k); }
      }
      if (!ok || !(Math.abs(n - s) >= 0.3)) return;
      const room = fl - n; if (room <= 0.5) return;
      const lit = (sl * LT.x - LT.y) / Math.hypot(sl, 1), dl = lit + LT.y, cap = Math.min(room, h * (def.cap || 0.014));
      if (n > s + 0.5) { g.fillStyle = rgbaQ(def.scorch, Math.min(0.32, (n - s) / h * 5)); g.fillRect(X, (n - oy) * k, 1, Math.min(room, h * 0.03) * k); }
      if (dl > 0.05) { g.fillStyle = rgbaQ(def.lightHi, Math.min(0.7, dl * 1.6)); g.fillRect(X, (n - oy) * k, 1, cap * 0.75 * k); }
      else if (dl < -0.05) { g.fillStyle = rgbaQ(def.lightLo, Math.min(0.7, -dl * 1.6)); g.fillRect(X, (n - oy) * k, 1, cap * k); }
    }
    // the floor folded into the soil the first time the frame is dug: the cut then needs one untouched source
    // (the floor's strata stay where they are below the floor line, as a play tile's do), and the floor's own
    // layer is let go (left 1 x 1 and empty, so every approved line that draws it draws nothing): the frame's
    // play terrain holds two frame-sized layers in a fight, not three (spec 6.13's memory)
    function foldFloor(e) {
      const g = e.soil.g, F = e.floor.c;
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(F, 0, 0); g.restore();
      F.width = 1; F.height = 1;
    }
    // device columns [X0, X1) of the frame's play layer, repainted from the heightmap: the approved soil and
    // floor, each dug column cleared down to the floor line and laid again shifted by its dig (or lifted), the
    // floor's strata below it untouched (as a play tile is cut, cutCols), then its bowl. The layer is made the
    // first time a column of the frame is dug; until then the approved layers are drawn.
    function paintSurf(e, X0, X1) {
      const { w, h, dpr } = e, H = e.sh, S = e.soil.c, W = S.width, HH = S.height;
      X0 = Math.max(0, X0); X1 = Math.min(W, X1); if (!(X1 > X0)) return;
      const gy = (x) => { const v = def.ground(x / w); return v > 1.05 ? NaN : v * h; };
      for (let X = X0; X < X1; X++) {
        const x = (X + 0.5) / dpr, dug = isFinite(gy(x)) && Math.abs(digPx(H, x, w, h)) > 0.02 ? 1 : 0;
        e.slN += dug - e.slDug[X]; e.slDug[X] = dug;
      }
      if (!e.sl) { if (!e.slN) return; e.sl = layer(w, h, dpr); foldFloor(e); X0 = 0; X1 = W; }
      const g = e.sl.g, lift = h * 0.04, LT = e.slt;
      const nAt = (x) => { const s = gy(x); return isFinite(s) ? s + digPx(H, x, w, h) : NaN; };
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(X0, 0, X1 - X0, HH); g.drawImage(S, X0, 0, X1 - X0, HH, X0, 0, X1 - X0, HH);
      for (let X = X0; X < X1; X++) {
        if (!e.slDug[X]) continue;
        const x = (X + 0.5) / dpr, s = gy(x), d = digPx(H, x, w, h), n = s + d, fl = def.floor(x / w) * h;
        if (d > 0) {
          g.clearRect(X, 0, 1, Math.round(fl * dpr));
          const hh = (fl - n) * dpr; if (hh > 0.5) g.drawImage(S, X, s * dpr, 1, hh, X, n * dpr, 1, hh);
        } else {
          const s0 = Math.max(0, s - lift), hh = (fl - s0) * dpr;
          g.clearRect(X, 0, 1, Math.ceil(s * dpr));
          if (hh > 0.5) g.drawImage(S, X, s0 * dpr, 1, hh, X, (s0 + d) * dpr, 1, hh);
        }
        bowlCol(g, X, s, n, nAt(x - 1), nAt(x + 1), fl, dpr, 0, h, LT);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // a play tile's dug columns, cut on its canvas T after its bake (the tile is the extension's untouched
    // terrain then), CUT_COLS of them a frame (within CUT_SPAN px) from device column J.X on (cutStep): the
    // step's columns are copied aside at once (one read of the tile a step, so the tile is not copied whole for
    // each column it is read and written), then each is cleared down to the floor line and laid again shifted by
    // its dig, the floor's own strata below it untouched, and given its bowl. A column is cut from its own pixels
    // and heights alone, so a tile cut over several frames comes out exactly as one cut. true once the tile's last
    // column is done
    const CUT_COLS = 32, CUTS = [];
    function cutCols(e, S, T, xa, w, h, J) {
      const H = e.sh, g = T.g, k = S.dprT, y0 = S.y0, W = T.c.width, HH = T.c.height, LT = e.slt || meta.light, lift = h * 0.04;
      const nAt = (x) => { const v = A.ground(x / w); return v > 1.05 ? NaN : v * h + digPx(H, x, w, h); };
      const L = CUTS; L.length = 0;
      let X = J.X, X0 = -1;
      for (; X < W; X++) {
        const x = xa + (X + 0.5) / k, gv = A.ground(x / w); if (gv > 1.05) continue;
        const d = digPx(H, x, w, h); if (!(Math.abs(d) > 0.02)) continue;
        if (L.length === CUT_COLS * 3 || (X0 >= 0 && X - X0 >= CUT_SPAN)) break;
        if (X0 < 0) X0 = X;
        L.push(X, gv, d);
      }
      J.X = X;
      if (!L.length) return X >= W;
      const col = colScratch(HH), wd = L[L.length - 3] - X0 + 1;
      col.g.clearRect(0, 0, wd, HH); col.g.drawImage(T.c, X0, 0, wd, HH, 0, 0, wd, HH);
      g.setTransform(1, 0, 0, 1, 0, 0);
      for (let q = 0; q < L.length; q += 3) {
        const X = L[q], gv = L[q + 1], d = L[q + 2], x = xa + (X + 0.5) / k, s = gv * h, n = s + d, fl = A.floor(x / w) * h, C = X - X0;
        if (d > 0) {
          g.clearRect(X, 0, 1, Math.round((fl - y0) * k));
          const hh = (fl - n) * k; if (hh > 0.5) g.drawImage(col.c, C, (s - y0) * k, 1, hh, X, (n - y0) * k, 1, hh);
        } else {
          const s0 = Math.max(y0, s - lift), hh = (fl - s0) * k;
          g.clearRect(X, 0, 1, Math.ceil((s - y0) * k));
          if (hh > 0.5) g.drawImage(col.c, C, (s0 - y0) * k, 1, hh, X, (s0 + d - y0) * k, 1, hh);
        }
        bowlCol(g, X, s, n, nAt(x - 1), nAt(x + 1), fl, k, y0, h, LT);
      }
      return X >= W;
    }
    // whether the game's surface differs from the untouched ground anywhere under a play tile W device px wide
    // from frame px xa (a column either side too, as digPx reads two)
    function dugIn(e, S, xa, W, w) {
      const H = e.sh, i0 = Math.max(0, Math.floor(SURF_FX + xa / w * SURF_FW) - 1), i1 = Math.min(SURF_W, Math.ceil(SURF_FX + (xa + W / S.dprT) / w * SURF_FW) + 1);
      for (let i = i0; i <= i1; i++) { const b = baseAt(i); if (b !== DROP && H[i] !== b) return true; }
      return false;
    }
    // one step of the play tile being cut (S.job), timed as a bake is: CUT_COLS columns, and the tile drawn in
    // place of the one it replaces once its last column is done
    function cutStep(e, S, w, h) {
      const J = S.job, t0 = now();
      if (cutCols(e, S, J.T, J.xa, w, h, J)) {
        S.job = null;
        const sl = J.slot;
        if (J.T !== sl) { const c = sl.c, g = sl.g; sl.c = J.T.c; sl.g = J.T.g; J.T.c = c; J.T.g = g; }
        sl.side = J.side; sl.j = J.j; sl.xa = J.xa; sl.live = true; sl.stale = false; sl.used = e.frameNo;
      }
      const ms = now() - t0; STATS.cuts++; if (ms > STATS.maxBakeMs) STATS.maxBakeMs = ms;
    }
    // the live play tiles a frame px span [a, b] touches (all of them when a is null) are baked again, first
    // among the bakes (bakeOne); they keep drawing until then. A tile being cut there is dropped (baked again
    // from the start, a new one as a tile not baked yet)
    function staleTiles(e, a, b) {
      const S = e.tiles[PLAY]; if (!S) return;
      for (const s of S.pool) if (s.live && (a == null || (s.xa < b && s.xa + s.c.width / S.dprT > a))) s.stale = true;
      const J = S.job; if (J && (a == null || (J.xa < b && J.xa + J.T.c.width / S.dprT > a))) S.job = null;
    }
    // this cache brought up to the surface o passes: nothing when it already shows this generation; only the
    // columns of the dirty spans (and a frame px either side, whose slope they change) when it showed the
    // generation the previous o.surface draw passed; otherwise every column and every tile
    function syncSurface(e, S, w, h, LK) {
      const lk = LK ? LK.x.toFixed(3) + ',' + LK.y.toFixed(3) : '';
      const same = e.sh === S.h && e.slk === lk && e.sgen === S.gen;
      const inc = !same && e.sh === S.h && e.slk === lk && lastH === S.h && e.sgen === lastGen && Array.isArray(S.dirty);
      lastH = S.h; lastGen = S.gen;
      if (same) return;
      if (!baseH) for (let i = 0; i <= SURF_W; i++) baseAt(i);   // the untouched heightmap, once, with the caches' first build
      e.sh = S.h; e.sgen = S.gen; e.slk = lk; e.slt = LK || meta.light;
      if (!e.slDug) { e.slDug = new Uint8Array(e.soil.c.width); e.slN = 0; }
      if (!inc) { paintSurf(e, 0, e.soil.c.width); staleTiles(e, null); return; }
      for (const sp of S.dirty) {
        if (!Array.isArray(sp) || !isFinite(sp[0]) || !isFinite(sp[1])) continue;
        const a = (sp[0] - SURF_FX) / SURF_FW * w - 2, b = (sp[1] - SURF_FX) / SURF_FW * w + 2;
        if (b >= 0 && a <= w) paintSurf(e, Math.floor(a * e.dpr), Math.ceil(b * e.dpr));
        staleTiles(e, a - OV, b + OV);
      }
    }
    function build(w, h, dpr) {
      const e = { w, h, dpr, planes: [], liveSig: null, tiles: [], frameNo: 0 };
      // (P3) this cache's per-frame scratch: the view, the clamped camera, and per plane (the play plane and
      // the behind hook last) its transform [zoom, tx, ty], its visible rectangle in plane px [x0, x1, y0, y1]
      // and its HUD context
      e.fX = w * dpr / Math.max(1, Math.round(w * dpr)); e.fY = h * dpr / Math.max(1, Math.round(h * dpr));   // (P4) the approved layers' blit stretch
      e.fs = { w, h, l: 0, t: 0, r: w, b: h, vw01: 1, vh01: 1, cam: null, ext: false, offc: false,
        T: KOF.map(() => [1, 0, 0]), vis: KOF.map(() => [0, w, 0, h]), hv: KOF.map(() => ({ T: null, w, h, rects: null })) };
      const gy = baseFn(w, h), fl = floorFn(w, h), under = def.under ? (x) => def.under(x / w) * h : () => h + 2;
      for (const P of def.planes) {
        const y0 = (P.box ? P.box[0] : 0) * h, y1 = (P.box ? P.box[1] : 1) * h;
        const pe = { y0, y1, day: null, night: null };
        if (P.paint) { pe.day = bandLayer(w, y0, y1, dpr); P.paint(pe.day.g, w, h, e); }
        if (P.paintNight) { pe.night = bandLayer(w, y0, y1, dpr); P.paintNight(pe.night.g, w, h, e); }
        e.planes.push(pe);
      }
      e.soil = layer(w, h, dpr); def.soil(e.soil.g, w, h, e, gy, under, fl);
      e.floor = layer(w, h, dpr); def.floorArt(e.floor.g, w, h, e, gy, under, fl);
      // the open air above the untouched ground, for clipping light drawn after the darkness. (P3) It reaches
      // across the whole widened world and far above the frame (the camera has no top limit); over the frame
      // (x -2 to w + 2) its outline is the approved one, point for point
      const XL = WX0 * w - 2, XR = WX1 * w + 2, UP = -1000 * h, gW = (x) => { const v = A.ground(x / w); return v > 1.05 ? NaN : v * h; };
      const ab = new Path2D(); ab.moveTo(XL, UP); ab.lineTo(XR, UP);
      for (let x = XR; x > w + 3; x -= 4) { const y = gW(x); ab.lineTo(x, isFinite(y) ? y : h + 2); }
      for (let x = w + 2; x >= -2; x -= 2) { const y = gy(clamp(x, 0, w)); ab.lineTo(x, isFinite(y) ? y : h + 2); }
      for (let x = -6; x > XL; x -= 4) { const y = gW(x); ab.lineTo(x, isFinite(y) ? y : h + 2); }
      ab.lineTo(XL, isFinite(gW(XL)) ? gW(XL) : h + 2);
      ab.closePath(); e.above = ab;
      // and the solid ground below it (for a mood grade on the play terrain only), across the widened world too
      const bl = new Path2D(); bl.moveTo(XL, h * 2);
      for (let x = XL; x < -3; x += 4) { const y = gW(x); bl.lineTo(x, isFinite(y) ? y : h * 2); }
      for (let x = -2; x <= w + 2; x += 2) { const y = gy(clamp(x, 0, w)); bl.lineTo(x, isFinite(y) ? y : h * 2); }
      for (let x = w + 6; x < XR; x += 4) { const y = gW(x); bl.lineTo(x, isFinite(y) ? y : h * 2); }
      bl.lineTo(XR, isFinite(gW(XR)) ? gW(XR) : h * 2);
      bl.lineTo(XR, h * 2); bl.closePath(); e.below = bl;
      if (def.prepare) def.prepare(e, w, h, dpr);
      extDefaults(e, w, h);
      return e;
    }
    // (P3) the extension's defaults, read once per cache from the approved bitmaps: each plane's fallback
    // colour (the mean of its bitmap's bottom row, when that row is painted across the whole frame; a plane
    // whose bottom row is not draws nothing past the frame until a tile is baked, so the planes behind it
    // show there, as they do above its silhouette), plane 0's base colour (always opaque: it fills whatever
    // nothing else covers) and top colour, the play plane's strata by depth near each seam, its fallback
    // colour, the band its tiles cover, and def.ext's above and bedrock with their defaults
    function extDefaults(e, w, h) {
      const rowMean = (L, y) => { const g = readBack(L.c.width, 1); g.drawImage(L.c, 0, y, L.c.width, 1, 0, 0, L.c.width, 1); return meanOf(g.getImageData(0, 0, L.c.width, 1).data, 0, L.c.width * 4, 4); };
      e.planes.forEach((pe) => {
        for (const [L, key] of [[pe.day, 'fb'], [pe.night, 'fbNight']]) {
          pe[key] = null; if (!L) continue;
          const m = rowMean(L, L.c.height - 1); pe[key] = m.full >= 0.99 ? rgbStr(m.r, m.g, m.b) : null;
          if (key === 'fb') pe.base = rgbStr(m.r, m.g, m.b); else pe.baseNight = rgbStr(m.r, m.g, m.b);
        }
      });
      const P0 = def.planes[0], pe0 = e.planes[0];
      if (pe0.day) {
        const m = rowMean(pe0.day, 0);
        e.top0 = rgbStr(m.r, m.g, m.b); e.base0 = pe0.base; e.base0Night = pe0.baseNight || null;
        e.box1_0 = Math.max(0, pe0.y0 + pe0.day.c.height / pe0.day.dpr - 1);   // a px under where its bitmap ends, so no sliver opens
      } else {
        // a sky drawn live (the Sky Citadel's): its picture at the fight's start, small, read once
        const W = 96, H = Math.max(8, Math.round(96 * h / w)), g = readBack(W, H), held = ARENA_PROBE, hv = HUDV;
        ARENA_PROBE = null; HUDV = null;
        try { g.setTransform(W / w, 0, 0, H / h, 0, 0); if (P0.anim) P0.anim(g, w, h, 0, {}, e, 0, fightOf(def.ground, 0, {})); } finally { ARENA_PROBE = held; HUDV = hv; }
        const d = g.getImageData(0, 0, W, H).data, top = meanOf(d, 0, W * 4, 4);
        let r = H - 1; while (r > 0 && meanOf(d, r * W * 4, (r + 1) * W * 4, 4).full < 0.99) r--;
        const bot = meanOf(d, r * W * 4, (r + 1) * W * 4, 4);
        // its band's bottom, taken a whole sample row above the lowest row read as opaque: how the small
        // read scales the sky's edge depends on the browser's raster path (a GPU canvas samples, a CPU one
        // averages), and the base laid under the band must never leave a sliver between the two
        e.top0 = rgbStr(top.r, top.g, top.b); e.base0 = rgbStr(bot.r, bot.g, bot.b); e.base0Night = null; e.box1_0 = Math.max(0, r - 1) / H * h;
      }
      const ab = EXT.above || {};
      e.aboveTop = typeof ab.top === 'string' && ab.top ? ab.top : e.top0;
      e.stars = isFinite(ab.stars) ? clamp01(+ab.stars) : 0;
      e.aboveGrad = null;
      e.prof = [profileOf(e, w, h, 0), profileOf(e, w, h, 1)];
      { const g = readBack(e.soil.c.width, 1);
        g.drawImage(e.soil.c, 0, e.soil.c.height - 1, e.soil.c.width, 1, 0, 0, e.soil.c.width, 1); g.drawImage(e.floor.c, 0, e.floor.c.height - 1, e.floor.c.width, 1, 0, 0, e.floor.c.width, 1);
        const m = meanOf(g.getImageData(0, 0, e.soil.c.width, 1).data, 0, e.soil.c.width * 4, 4); e.playFb = rgbStr(m.r, m.g, m.b); }
      let dk = null, dl = Infinity;                            // the floor's darkest colour: its darkest stratum by depth
      for (const P of e.prof) for (const b of P.floor) if (b[2] && b[3][3] >= 250) { const l = 0.299 * b[3][0] + 0.587 * b[3][1] + 0.114 * b[3][2]; if (l < dl) { dl = l; dk = b[2]; } }
      e.bedrock = Array.isArray(EXT.bedrock) && EXT.bedrock.length >= 3 ? EXT.bedrock.slice(0, 3) : [dk || e.playFb, dk || e.playFb, dk || e.playFb];
      let mn = Infinity;
      for (let x = WX0; x <= 0; x += 0.005) mn = Math.min(mn, A.ground(x));
      for (let x = 1; x <= WX1; x += 0.005) mn = Math.min(mn, A.ground(x));
      // (P4) on a whole device row: the play tiles are drawn at playY0 and the approved soil at 0, so both are
      // resampled alike by the camera and a soil band runs on across a seam without a sub-pixel shift
      e.playY0 = Math.max(0, Math.floor((Math.min(mn, 1) - 0.03) * h * e.dpr) / e.dpr);
      if (RB) { RB.c.width = 1; RB.c.height = 1; }
      QA_EXT.set(meta.id, Object.freeze({ above: Object.freeze({ top: e.aboveTop, stars: e.stars }), bedrock: Object.freeze(e.bedrock.slice()), anchors: Array.isArray(EXT.anchors) ? EXT.anchors.length : 0,
        base: e.base0, top: e.top0, box1: e.box1_0 / h, fallback: Object.freeze(e.planes.map((pe) => pe.fb)), playFallback: e.playFb, strata: Object.freeze(e.prof.map((P) => [P.soil.length, P.floor.length])) }));
    }
    // the play plane's strata by depth near one seam (side 0 left, 1 right): sixteen columns of the
    // approved soil and floor, 2 px inside the frame's edge, read once; each depth's colour is the median
    // of the columns, and runs of depths within 6 per channel become one stratum [d0, d1, css, rgba] in
    // frame px, the soil's measured from the surface, the floor's from the floor line (its last stratum,
    // when opaque, runs on to the frame's bottom: d1 = Infinity)
    function profileOf(e, w, h, side) {
      const dpr = e.dpr, S = 16, Wc = e.soil.c.width, H = e.soil.c.height;
      const X0 = side ? Math.max(0, Wc - Math.ceil(OV * dpr) - S) : Math.min(Math.max(0, Wc - S), Math.ceil(OV * dpr));
      const g = readBack(S, H);
      g.drawImage(e.soil.c, X0, 0, S, H, 0, 0, S, H); g.drawImage(e.floor.c, X0, 0, S, H, 0, 0, S, H);
      const d = g.getImageData(0, 0, S, H).data, sy = [], fy = [];
      for (let c = 0; c < S; c++) { const x01 = (X0 + c + 0.5) / dpr / w, g0 = def.ground(x01); sy.push(g0 > 1.05 ? NaN : Math.ceil(g0 * h * dpr)); fy.push(Math.ceil(def.floor(x01) * h * dpr)); }
      const med = (idx) => [0, 1, 2, 3].map((k) => { const v = idx.map((i) => d[i + k]).sort((a, b) => a - b); return v[v.length >> 1]; });
      const take = (top, stop) => { const out = []; for (let dd = 0; dd < H; dd++) { const idx = []; for (let c = 0; c < S; c++) { if (!isFinite(top[c])) continue; const y = top[c] + dd; if (y < stop(c) && y < H) idx.push((y * S + c) * 4); } if (!idx.length) break; out.push(med(idx)); } return out; };
      const strata = (px, open) => {
        const out = [];
        for (let s = 0, k = 1; k <= px.length; k++) {
          if (k < px.length && [0, 1, 2, 3].every((q) => Math.abs(px[k][q] - px[s][q]) <= 6)) continue;
          const run = px.slice(s, k), m = [0, 1, 2, 3].map((q) => Math.round(run.reduce((a, p) => a + p[q], 0) / run.length));
          const css = m[3] < 8 ? null : m[3] >= 250 ? rgbStr(m[0], m[1], m[2]) : 'rgba(' + m[0] + ',' + m[1] + ',' + m[2] + ',' + (m[3] / 255).toFixed(3) + ')';
          out.push([s / dpr, k / dpr, css, m]); s = k;
        }
        if (open && out.length && out[out.length - 1][2] && out[out.length - 1][3][3] >= 250) out[out.length - 1][1] = Infinity;
        return out;
      };
      return { soil: strata(take(sy, (c) => fy[c] - 1), false), floor: strata(take(fy, () => H), true) };
    }
    const sizeKey = (wq, hq) => wq.toFixed(2) + 'x' + hq.toFixed(2) + '@';
    function cache(w, h, dpr) {
      // the key and the bitmaps use the SAME quantised scale, so a cache first built during a camera
      // shake (a scale of 2.004, say) can never stand in for 2.00 later: every frame is a pure
      // function of its own time, whatever was drawn before it
      // (q4) the scale steps by 0.25, so a camera kick of a few % (2.00 to 2.04) keeps one cache instead of
      // rebuilding every frame; the size is quantised to 0.01 px and the bitmaps are built at exactly that
      // size, so a call at 765 x 390.7 never reuses layers laid out for 765 x 390.9
      const dq = dpr < 1 ? Math.max(0.05, Math.round(dpr * 20) / 20) : Math.round(dpr * 4) / 4, wq = Math.round(w * 100) / 100, hq = Math.round(h * 100) / 100;
      const key = sizeKey(wq, hq) + dq.toFixed(2);
      let e = caches.get(key);
      if (!e) { e = build(wq, hq, dq); caches.set(key, e); while (caches.size > 2) caches.delete(caches.keys().next().value); }
      return e;
    }
    A._cache = cache;
    A.release = function (w, h) {
      if (w == null) { caches.clear(); SPR.clear(); STATS.baked = 0; STATS.maxBakeMs = 0; STATS.waiting = 0; STATS.cuts = 0; return; }   // (P3) and the tile counters (Plan C, edit a: and the cut steps; edit e: and the glow sprites)
      const p = sizeKey(Math.round(w * 100) / 100, Math.round(h * 100) / 100);
      for (const k of [...caches.keys()]) if (k.startsWith(p)) caches.delete(k);
    };
    // the play terrain with every crater cut in: rebuilt only when the craters (or the quantised key
    // light their bowls catch) change
    function live(e, F, LK) {
      const sig = F.sig + (LK ? '|' + LK.x.toFixed(3) + ',' + LK.y.toFixed(3) : '');
      if (e.liveSig === sig && e.live) return;
      e.liveSig = sig;
      const { w, h, dpr } = e;
      if (!e.live) e.live = layer(w, h, dpr);
      const g = e.live.g, S = e.soil.c, under = def.under ? (x) => def.under(x / w) * h : () => h + 2;
      const sAt = (x) => surfAt(x, F.list, F.base, F.fl), spans = mergeSpans(F.list, w);
      const lift = h * 0.04;                                   // surface props carried up on a rim
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, e.live.c.width, e.live.c.height);
      g.drawImage(S, 0, 0);
      for (const [a, b] of spans) {
        const X1 = Math.min(S.width, Math.ceil(b * dpr));
        for (let X = Math.max(0, Math.floor(a * dpr)); X < X1; X++) {
          const x = (X + 0.5) / dpr, s = F.base(x); if (!isFinite(s)) continue;
          const n = sAt(x), d = n - s; if (!(Math.abs(d) > 0.02)) continue;
          const u = Math.min(h, under(x));
          if (d > 0) {
            // the column is cut: everything from the sky down goes, then the strata are laid again
            // from the new surface down (the game re-bands a blasted column the same way)
            g.clearRect(X, 0, 1, Math.ceil(u * dpr) + 2);
            const hh = (u - s - d) * dpr; if (hh > 0.5) g.drawImage(S, X, s * dpr, 1, hh, X, (s + d) * dpr, 1, hh);
          } else {
            const s0 = Math.max(0, s - lift), hh = (u - s0) * dpr;
            g.clearRect(X, 0, 1, Math.ceil(s * dpr));
            if (hh > 0.5) g.drawImage(S, X, s0 * dpr, 1, hh, X, (s0 + d) * dpr, 1, hh);
          }
        }
      }
      // the far wall of each bowl: the side of the crater BEHIND the cut. A crater reads as a bowl
      // in the ground, not a window through it; the wall is lit on the side that faces the key
      // light, darkens toward the bottom, and its far rim catches a thin line of light
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const LT = LK || meta.light, WALL = def.wall, litRight = LT.x < 0;
      for (const k of F.list) {
        const x0 = Math.max(0, Math.floor(k.cx - k.R)), x1 = Math.min(w, Math.ceil(k.cx + k.R)), run = [];
        let top = Infinity, bot = -Infinity;
        for (let x = x0; x <= x1; x++) { const s = F.base(x), n = sAt(x); if (!isFinite(s) || !isFinite(n)) continue; run.push(x, s, n); if (s < top) top = s; if (n > bot) bot = n; }
        if (run.length < 6 || bot - top < 1) continue;
        const path = new Path2D(); path.moveTo(run[0], run[1]);
        for (let i = 3; i < run.length; i += 3) path.lineTo(run[i], run[i + 1]);
        for (let i = run.length - 3; i >= 0; i -= 3) path.lineTo(run[i], run[i + 2]);
        path.closePath();
        const gr = g.createLinearGradient(k.cx - k.R, 0, k.cx + k.R, 0);
        gr.addColorStop(0, litRight ? WALL[0] : WALL[1]); gr.addColorStop(0.5, WALL[2] || mix(WALL[0], WALL[1], 0.5)); gr.addColorStop(1, litRight ? WALL[1] : WALL[0]);
        g.fillStyle = gr; g.fill(path);
        const ao = g.createLinearGradient(0, top, 0, bot + 1);
        ao.addColorStop(0, 'rgba(0,0,0,0)'); ao.addColorStop(1, 'rgba(0,0,0,0.38)');
        g.fillStyle = ao; g.fill(path);
        g.strokeStyle = rgbaQ(def.lightHi, 0.45); g.lineWidth = 1; g.beginPath(); let pen = false;
        for (let i = 0; i < run.length; i += 3) { if (run[i + 2] - run[i + 1] < 0.6) { pen = false; continue; } pen ? g.lineTo(run[i], run[i + 1] + 0.5) : g.moveTo(run[i], run[i + 1] + 0.5); pen = true; }
        g.stroke();
      }
      // the bowl's own surface catches this sky's key light or turns from it; fresh-cut ground is darker
      const Lx = LT.x, Ly = LT.y, flat = -Ly, capD = h * (def.cap || 0.014);
      for (const [a, b] of spans) for (let x = Math.floor(a); x <= b; x++) {
        const s = F.base(x); if (!isFinite(s)) continue;
        const n = sAt(x); if (Math.abs(n - s) < 0.3) continue;
        const n0 = sAt(x - 1), n1 = sAt(x + 1); if (!isFinite(n0) || !isFinite(n1)) continue;
        const sl = (n1 - n0) / 2, lit = (sl * Lx - Ly) / Math.hypot(sl, 1), dl = lit - flat;
        const room = F.fl(x) - n; if (room <= 0.5) continue;
        const cap = Math.min(room, capD);
        if (n > s + 0.5) { g.fillStyle = rgbaQ(def.scorch, Math.min(0.32, (n - s) / h * 5)); g.fillRect(x, n, 1, Math.min(room, h * 0.03)); }
        if (dl > 0.05) { g.fillStyle = rgbaQ(def.lightHi, Math.min(0.7, dl * 1.6)); g.fillRect(x, n, 1, cap * 0.75); }
        else if (dl < -0.05) { g.fillStyle = rgbaQ(def.lightLo, Math.min(0.7, -dl * 1.6)); g.fillRect(x, n, 1, cap); }
      }
      g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(e.floor.c, 0, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    const NIGHT = def.night || null;
    A.U = (w, h) => Math.min(0.08 * h, 0.0368 * w);
    A.bossZone = BOSS_ZONE; A.hudKeepOut = HUD;
    A.fight = (t, o) => fightOf(def.ground, t, o || {});
    A.reactionsAt = (t, o) => direct(t, (o && o.events) || null);
    const moodOf = (FS, t) => (def.mood ? def.mood(FS, t) : { key: meta.light, keyCol: def.lightHi, rimCol: def.lightHi, amb: def.lightLo });
    A.moodAt = (t, o) => moodOf(fightOf(def.ground, t, o || {}), t);
    // ---- (P3) the frame's view and camera ---------------------------------------------------------------------
    // the view rectangle (o.view, default the frame), the camera clamped for it, and per plane its transform
    // and its visible rectangle in its own px; ext: whether any of the view lies past what the approved
    // frame paints (an extension, the sky above, the bedrock below); offc: whether the planes parallax at all
    // (any transform not the identity), when the frame's own picture can open between the planes
    function frameOf(e, o, w, h) {
      const fs = e.fs, v = o.view;
      fs.w = w; fs.h = h;
      const ok = !!v && isFinite(v.l) && isFinite(v.t) && isFinite(v.r) && isFinite(v.b) && v.r > v.l && v.b > v.t;
      fs.l = ok ? +v.l : 0; fs.t = ok ? +v.t : 0; fs.r = ok ? +v.r : w; fs.b = ok ? +v.b : h;
      fs.vw01 = (fs.r - fs.l) / w; fs.vh01 = (fs.b - fs.t) / h;
      fs.cam = o.cam ? camClamp(o.cam, fs.vw01, fs.vh01) : null;
      const vcx = (fs.l + fs.r) / 2, vcy = (fs.t + fs.b) / 2;
      let ext = false, offc = false;
      for (let i = 0; i < KOF.length; i++) {
        const T = fs.T[i], V = fs.vis[i];
        if (fs.cam) camXfC(fs.cam, w, h, KOF[i], vcx, vcy, T); else { T[0] = 1; T[1] = 0; T[2] = 0; }
        V[0] = (fs.l - T[1]) / T[0]; V[1] = (fs.r - T[1]) / T[0]; V[2] = (fs.t - T[2]) / T[0]; V[3] = (fs.b - T[2]) / T[0];
        if (i <= PLAY && (V[0] < -EPS || V[1] > w + EPS)) ext = true;
        if (i <= PLAY && (Math.abs(T[0] - 1) > 1e-9 || Math.abs(T[1]) > 1e-6 || Math.abs(T[2]) > 1e-6)) offc = true;
      }
      const V0 = fs.vis[0];
      fs.offc = offc;
      fs.ext = ext || V0[2] < -EPS || V0[3] > h + EPS || fs.vis[PLAY][3] > h + EPS;
      QV.cam = fs.cam; QV.T = fs.T[PLAY]; QV.view.l = fs.l; QV.view.t = fs.t; QV.view.r = fs.r; QV.view.b = fs.b; QV.vw01 = fs.vw01; QV.vh01 = fs.vh01;
      return fs;
    }
    // around a plane's live layers (anim, extAnim, lit, mid, front): its o.hud context, and the QA probe
    // given each mover's SCREEN position (frame px) and the plane's index after the approved four fields
    const probeFor = (list, T, i) => ({ push(p) { const x = p[1][0], y = p[1][1]; return list.push([p[0], p[1], p[2], p[3], [T[0] * x + T[1], T[0] * y + T[2]], i]); } });
    function liveOn(fs, i, hud, probe) {
      if (hud) { const v = fs.hv[i]; v.T = fs.T[i]; v.w = fs.w; v.h = fs.h; v.rects = hud; HUDV = v; } else HUDV = null;
      ARENA_PROBE = probe ? probeFor(probe, fs.T[i], i) : null;
    }
    function liveOff(probe) { HUDV = null; ARENA_PROBE = probe; }

    // ---- (P3) the extension's tiles ------------------------------------------------------------------------
    // Per plane, the extension is baked in tiles one view wide (s01 frame widths: the view's width at zoom
    // 1). Tile j of a side spans [-(j+1) s01, -j s01] on the left or [1 + j s01, 1 + (j+1) s01] on the right,
    // cut at the world's end, plus OV px either side. Each plane gets one pool of as many canvases as tiles it
    // can ever show at once over every zoom and camera the clamp allows, at most 4, all made with the set, so
    // a pan makes no canvas; a plane at k <= 0.1 is baked at DPR <= 1.5, the other background planes <= 2, the
    // play plane at the cache's own DPR.
    const SPAN = [0, 0], SPAN2 = [0, 0];
    const tileSpan = (S, side, j, out) => { if (side) { out[0] = 1 + j * S.s01; out[1] = Math.min(WX1, 1 + (j + 1) * S.s01); } else { out[0] = Math.max(WX0, -(j + 1) * S.s01); out[1] = -j * S.s01; } return out; };
    // how far past the frame plane depth k ever looks (x01), over the zooms Z_MIN to 2.2 and every camera
    // the clamp allows for a view vw01 frame widths wide
    function reachOf(k, vw01) {
      let lo = 0, hi = 1;
      for (let s = 0; s <= 64; s++) {
        const z = Z_MIN + (2.2 - Z_MIN) * s / 64, half = 0.5 * vw01 / z, hk = 0.5 * vw01 / (1 + (z - 1) * k);
        const cl = (x) => Math.min(Math.max(x, WX0 + half), WX1 - half);
        lo = Math.min(lo, 0.5 + (cl(-9) - 0.5) * k - hk); hi = Math.max(hi, 0.5 + (cl(9) - 0.5) * k + hk);
      }
      return [Math.max(WX0, lo - 0.01), Math.min(WX1, hi + 0.01)];
    }
    function tileSetOf(e, i, s01, w, h) {
      let S = e.tiles[i];
      if (S && S.key === s01) return S;
      const play = i === PLAY, P = play ? null : def.planes[i], pe = play ? null : e.planes[i], R = reachOf(KOF[i], s01);
      // (P6) a plane with extReach is tiled by its reach: each side one tile as wide as the plane can ever look past the
      // frame (at most the view's width), so a plane that parallaxes little holds no more canvas than it can show
      const tw = !play && P.extReach ? Math.min(s01, Math.max(-R[0], R[1] - 1, EPS)) : s01;
      const nl = R[0] < -EPS ? Math.min(Math.ceil(-WX0 / tw - 1e-9), Math.ceil(-R[0] / tw - 1e-9)) : 0;
      const nr = R[1] > 1 + EPS ? Math.min(Math.ceil((WX1 - 1) / tw - 1e-9), Math.ceil((R[1] - 1) / tw - 1e-9)) : 0;
      const y0 = play ? e.playY0 : pe.y0, y1 = play ? h : pe.y1, dprT = play ? e.dpr : Math.min(e.dpr, P.k <= 0.1 ? 1.5 : 2);
      const cw = Math.ceil((tw * w + 2 * OV) * dprT) + 1, ch = Math.max(1, Math.ceil((y1 - y0) * dprT)), pool = [];   // (P4) + 1: room for xa's snap
      for (let q = 0; q < Math.min(4, nl + nr); q++) { const c = document.createElement('canvas'); c.width = cw; c.height = ch; pool.push({ c, g: c.getContext('2d'), side: -1, j: -1, xa: 0, live: false, used: 0 }); }
      S = e.tiles[i] = { i, s01: tw, key: s01, y0, y1, dprT, pool, nl, nr };
      // (Plan C, edit a) the play tiles' stage: a tile baked again is cut there while the one it replaces still
      // draws (cutStep); made with the pool, with the cut's scratch column, so no canvas is made once the view
      // has panned
      if (play && pool.length) { const c = document.createElement('canvas'); c.width = cw; c.height = ch; S.st = { c, g: c.getContext('2d') }; S.job = null; colScratch(ch); }
      return S;
    }
    const findSlot = (S, side, j) => { for (const s of S.pool) if (s.live && s.side === side && s.j === j) return s; return null; };
    // a slot to bake into: an empty one, else the least recently drawn tile that is neither in view nor next to it
    function freeSlot(S, fs, w) {
      const V = fs.vis[S.i], a = V[0] / w - S.s01, b = V[1] / w + S.s01;
      let lru = null;
      for (const s of S.pool) {
        if (!s.live) return s;
        tileSpan(S, s.side, s.j, SPAN2); if (SPAN2[1] > a + EPS && SPAN2[0] < b - EPS) continue;
        if (!lru || s.used < lru.used) lru = s;
      }
      return lru;
    }
    function bakeTile(e, S, slot, side, j, w, h) {
      tileSpan(S, side, j, SPAN);
      // (P4) xa on the tile's own device-pixel grid, so a play tile's pixels line up with the approved soil's
      const t0 = now(), xa = Math.floor((SPAN[0] * w - OV) * S.dprT) / S.dprT, xb = SPAN[1] * w + OV;
      // (Plan C, edit a) a play tile the game's craters reach is baked where it does not show yet and cut over
      // the frames after (cutStep): a tile baked again on the stage (the one it replaces draws until then), a new
      // one in its slot, held back from drawing
      const again = slot.live && slot.side === side && slot.j === j, job = S.i === PLAY && !!e.sh && !!S.st && dugIn(e, S, xa, slot.c.width, w);
      const T = job && again ? S.st : slot, g = T.g;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, T.c.width, T.c.height);
      g.setTransform(S.dprT, 0, 0, S.dprT, -xa * S.dprT, -S.y0 * S.dprT);
      g.save();
      try {
        if (S.i !== PLAY) def.planes[S.i].extPaint(g, w, h, xa / w, xb / w, e);
        else if (typeof EXT.paintPlay === 'function') EXT.paintPlay(g, w, h, xa / w, xb / w, e, A);   // (P4) an arena's own play terrain
        else paintPlay(g, w, h, xa, xb, e, side);
      } finally { g.restore(); }
      if (job) { S.job = { slot, T, side, j, xa, X: 0 }; if (!again) slot.live = false; }   // (Plan C, edit a) the game's craters in the extension
      else { slot.side = side; slot.j = j; slot.xa = xa; slot.live = true; slot.stale = false; slot.used = e.frameNo; }
      const ms = now() - t0; STATS.baked++; if (ms > STATS.maxBakeMs) STATS.maxBakeMs = ms;
      // (Plan C, edit a) the browser records a canvas's draws and rasterises them where the canvas is first read: a
      // plain tile's first read is its first draw (drawTiles, this frame for a tile in view); a held tile is read
      // here, so its raster is paid in its bake's frame as a plain tile's is, not in its first cut step
      if (job) colScratch(T.c.height).g.drawImage(T.c, 0, 0, 1, 1, 0, 0, 1, 1);
    }
    // at most one tile baked a frame, before anything is drawn: the missing tile in view nearest the view's
    // centre (the play plane first, then the background planes nearest first), else the one next to the view
    function bakeOne(e, fs, w, h) {
      const s01 = Math.round(fs.vw01 * 1000) / 1000;
      { const S = e.tiles[PLAY]; if (S && S.job && S.key === s01) { cutStep(e, S, w, h); return; } }   // (Plan C, edit a) the tile being cut, first
      { // (Plan C, edit a) a play tile a new crater made stale, in view or next to it, nearest the view's centre first,
        // baked again in its own canvas
        const S = e.tiles[PLAY], V = fs.vis[PLAY];
        if (S && S.key === s01) {
          let best = null, bd = Infinity;
          for (const sl of S.pool) {
            if (!sl.live || !sl.stale) continue;
            const a = sl.xa, b = sl.xa + sl.c.width / S.dprT; if (b < V[0] - S.s01 * w || a > V[1] + S.s01 * w) continue;
            const d = Math.abs((a + b) / 2 - (V[0] + V[1]) / 2); if (d < bd) { bd = d; best = sl; }
          }
          if (best) { bakeTile(e, S, best, best.side, best.j, w, h); return; }
        }
      }
      for (let pass = 0; pass < 2; pass++) for (let q = 0; q <= N; q++) {
        const i = q === 0 ? PLAY : N - q;
        if (i !== PLAY && !def.planes[i].extPaint) continue;
        const V = fs.vis[i], a = V[0] / w - (pass ? s01 : 0), b = V[1] / w + (pass ? s01 : 0);
        if (!(a < -EPS || b > 1 + EPS)) continue;
        const S = tileSetOf(e, i, s01, w, h); if (!S.pool.length) continue;
        const vc = (V[0] + V[1]) / 2 / w;
        let bs = -1, bj = -1, bd = Infinity;
        for (let side = 0; side < 2; side++) for (let j = 0, lim = side ? S.nr : S.nl; j < lim; j++) {
          tileSpan(S, side, j, SPAN); if (!(SPAN[1] > a + EPS && SPAN[0] < b - EPS) || findSlot(S, side, j)) continue;
          const d = Math.abs((SPAN[0] + SPAN[1]) / 2 - vc); if (d < bd) { bd = d; bs = side; bj = j; }
        }
        if (bs < 0) continue;
        const slot = freeSlot(S, fs, w); if (!slot) continue;
        bakeTile(e, S, slot, bs, bj, w, h);
        return;
      }
    }
    // the plane's extension in view: its baked tiles, and the fallback where a tile is not baked yet
    function drawTiles(ctx, e, fs, i, w, h, dark) {
      const S = tileSetOf(e, i, Math.round(fs.vw01 * 1000) / 1000, w, h), V = fs.vis[i];
      const a = Math.max(V[0] / w, WX0), b = Math.min(V[1] / w, WX1);
      for (let side = 0; side < 2; side++) {
        const pa = side ? Math.max(a, 1) : a, pb = side ? b : Math.min(b, 0);
        if (!(pb - pa > EPS)) continue;
        const j0 = Math.max(0, side ? Math.floor((pa - 1) / S.s01 + 1e-9) : Math.floor(-pb / S.s01 + 1e-9));
        const j1 = side ? Math.floor((pb - 1) / S.s01 - 1e-9) : Math.floor(-pa / S.s01 - 1e-9);
        for (let j = j0; j <= j1; j++) {
          const sl = findSlot(S, side, j);
          // (P4) stretched as the approved layers are drawn (a layer of round(w x dpr) px blitted w wide, the play
          // plane's also round(h x dpr) rows blitted h high), so the extension runs on from the approved art without
          // a sub-pixel shift at a fractional view size
          if (sl && sl.stale) STATS.waiting++;   // (Plan C, edit a) a tile a new crater made stale waits for its bake, as an unbaked one does
          if (sl) { const fy = S.i === PLAY ? e.fY : 1; ctx.drawImage(sl.c, sl.xa * e.fX, S.y0 * fy, sl.c.width / S.dprT * e.fX, sl.c.height / S.dprT * fy); sl.used = e.frameNo; continue; }
          STATS.waiting++;
          tileSpan(S, side, j, SPAN);
          fallbackFor(ctx, e, i, Math.max(SPAN[0], pa) * w - OV, Math.min(SPAN[1], pb) * w + OV, w, h, dark);
        }
      }
    }
    // the colour a plane shows past the frame where it has no art yet: a background plane its fallback
    // colour over its band (none when its bottom row is not painted across the frame), the play plane its
    // fallback colour from its ground line down (plane 0's base fill is under everything already)
    function fallbackFor(ctx, e, i, xa, xb, w, h, dark) {
      if (i === PLAY) { playFallback(ctx, e, xa, xb, w, h); return; }
      const pe = e.planes[i]; if (i === 0 || !pe.fb) return;
      ctx.fillStyle = pe.fb; ctx.fillRect(xa, pe.y0, xb - xa, pe.y1 - pe.y0);
      if (pe.fbNight && dark > 0.002) { ctx.globalAlpha = dark; ctx.fillStyle = pe.fbNight; ctx.fillRect(xa, pe.y0, xb - xa, pe.y1 - pe.y0); ctx.globalAlpha = 1; }
    }
    function playFallback(ctx, e, xa, xb, w, h) {
      ctx.fillStyle = e.playFb; ctx.beginPath(); ctx.moveTo(xa, h + 1);
      for (let x = xa; x < xb; x += 4) ctx.lineTo(x, A.ground(x / w) * h);
      ctx.lineTo(xb, A.ground(xb / w) * h); ctx.lineTo(xb, h + 1); ctx.closePath(); ctx.fill();
    }
    // a play-plane tile: the approved terrain carried outward by its own strata (profileOf), the soil's
    // from the extension's ground down to its floor, the floor's from there to the frame's bottom, every
    // 4 frame px (the extension's ground is level under the lanes and gentle between them)
    function paintPlay(g, w, h, xa, xb, e, side) {
      const P = e.prof[side], n = Math.max(1, Math.ceil((xb - xa) / 4)), X = new Float64Array(n + 1), Gy = new Float64Array(n + 1), Fy = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) { const x = Math.min(xb, xa + k * 4); X[k] = x; Gy[k] = A.ground(x / w) * h; Fy[k] = A.floor(x / w) * h; }
      const band = (col, top, bot) => {
        g.fillStyle = col; g.beginPath();
        for (let k = 0; k <= n; k++) { const y = top(k); k ? g.lineTo(X[k], y) : g.moveTo(X[k], y); }
        for (let k = n; k >= 0; k--) g.lineTo(X[k], bot(k));
        g.closePath(); g.fill();
      };
      P.soil.forEach(([d0, d1, col], q) => { if (col) band(col, (k) => Math.min(Gy[k] + d0, Fy[k]), q === P.soil.length - 1 ? (k) => Fy[k] : (k) => Math.min(Gy[k] + d1, Fy[k])); });
      for (const [d0, d1, col] of P.floor) if (col) band(col, (k) => Fy[k] + d0, d1 === Infinity ? () => h + 2 : (k) => Fy[k] + d1);
    }
    // plane 0 (the farthest) lays the base under everything the approved frame does not paint: above the
    // frame its top band carried upward (def.ext.above: from its top colour to above.top over one frame
    // height, with far stars), beside and below the frame its base colour, and, while the planes parallax
    // (offc), under its own band too, where the shifted planes in front can open onto it (a Skyline gap,
    // the Sky Citadel's cloud sea)
    function baseFill(ctx, e, fs, w, h, dark) {
      const V = fs.vis[0], x0 = V[0], x1 = V[1], y0 = V[2], y1 = V[3];
      if (y0 < -EPS) {
        if (e.top0 !== e.aboveTop && !e.aboveGrad) { const gr = ctx.createLinearGradient(0, -h, 0, 0); gr.addColorStop(0, e.aboveTop); gr.addColorStop(1, e.top0); e.aboveGrad = gr; }
        ctx.fillStyle = e.top0 === e.aboveTop ? e.aboveTop : e.aboveGrad;
        ctx.fillRect(x0 - 1, y0 - 1, x1 - x0 + 2, Math.min(y1, 0) - y0 + 3);   // 2 px under the band, so its antialiased top row has nothing but this behind it
        if (e.stars > 0) stars(ctx, x0, x1, y0, Math.min(y1, 0), e.stars, h);
      }
      // every edge reaches 2 px under the art beside it, so an antialiased edge row or column of the frame's
      // own picture has this base behind it and never the page
      const below = y1 > h + EPS, yb = (fs.offc ? Math.min(h, e.box1_0) : h) - (below ? 2 : 0), ya = Math.max(y0, 0) - 2;
      const fill = (col) => {
        ctx.fillStyle = col;
        if (x0 < -EPS) ctx.fillRect(x0 - 1, ya, Math.min(x1, 0) + OV - x0 + 1, y1 - ya + 1);
        if (x1 > w + EPS) { const a = Math.max(x0, w) - OV; ctx.fillRect(a, ya, x1 + 1 - a, y1 - ya + 1); }
        if ((fs.offc || below) && y1 > yb + EPS) ctx.fillRect(Math.max(x0, 0) - OV, yb, Math.min(x1, w) - Math.max(x0, 0) + 2 * OV, y1 - yb + 1);
      };
      fill(e.base0);
      if (e.base0Night && dark > 0.002) { ctx.globalAlpha = dark; fill(e.base0Night); ctx.globalAlpha = 1; }
    }
    // far stars above the frame, each from a hash of its cell (never a repeated picture): about 0.2 x stars
    // of the cells of 0.05 frame heights hold one, placed and lit by further hashes of the cell's own, 1 px
    // (a few 1.6), softly lit, never pure white; sparse enough that every row of sky stays one colour but
    // for its stars (widen.mjs's sky-above check)
    function stars(ctx, x0, x1, y0, y1, dens, h) {
      const G = h * 0.05, i0 = Math.floor(x0 / G), i1 = Math.ceil(x1 / G), j0 = Math.floor(y0 / G), j1 = Math.min(-1, Math.ceil(y1 / G));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const r = hash(i * 12.9898 + j * 78.233); if (r >= dens * 0.2) continue;
        const u = hash(r * 7919.1 + 3.7), v = hash(r * 6133.3 + 11.1), x = (i + u) * G, y = (j + v) * G; if (y > -2) continue;
        ctx.globalAlpha = 0.3 + 0.5 * hash(r * 4211.7 + 5.3); ctx.fillStyle = STAR_COL[(u * 997) & 3];
        const s = r < dens * 0.015 ? 1.6 : 1; ctx.fillRect(x, y, s, s);
      }
      ctx.globalAlpha = 1;
    }
    // a background plane's extension in view: its tiles (extPaint) or, until an arena has art, its fallback
    function planeExt(ctx, e, fs, i, w, h, dark) {
      const P = def.planes[i], V = fs.vis[i];
      if (!(V[0] < -EPS || V[1] > w + EPS)) return;
      if (P.extPaint) { drawTiles(ctx, e, fs, i, w, h, dark); return; }
      const a = Math.max(V[0], WX0 * w), b = Math.min(V[1], WX1 * w);
      if (a < -EPS) fallbackFor(ctx, e, i, a - 1, Math.min(b, 0) + OV, w, h, dark);
      if (b > w + EPS) fallbackFor(ctx, e, i, Math.max(a, w) - OV, b + 1, w, h, dark);
    }
    // (P5) a plane with extAbove (a css colour) covers the whole view above its band with it, reaching 2 px under its
    // top row: the Geode's cave plane, drawn in the play-plane camera (spec 3.0), is the rock in front of every plane
    // behind it, so a camera that zooms out or climbs sees its rock carried upward, never the far planes' own frame
    function aboveFill(ctx, fs, i, col) {
      const V = fs.vis[i]; if (!(V[2] < -EPS)) return;
      ctx.fillStyle = col; ctx.fillRect(V[0] - 1, V[2] - 1, V[1] - V[0] + 2, -V[2] + 1 + OV);
    }
    function extAnim(ctx, e, fs, i, w, h, t, o, dark, FS) {
      const V = fs.vis[i], a = Math.max(V[0] / w, WX0), b = Math.min(V[1] / w, WX1);
      if (a < -EPS) def.planes[i].extAnim(ctx, w, h, t, o, e, dark, FS, a, Math.min(b, 0));
      if (b > 1 + EPS) def.planes[i].extAnim(ctx, w, h, t, o, e, dark, FS, Math.max(a, 1), b);
    }
    // the bedrock: from the frame's bottom down to 1.25 frame heights, three courses, across the view; drawn
    // first in the play plane, its top course starting 2 px under the terrain's bottom edge
    function bedrock(ctx, e, fs, w, h) {
      const V = fs.vis[PLAY]; if (!(V[3] > h + EPS)) return;
      const a = Math.max(V[0], WX0 * w) - 1, b = Math.min(V[1], WX1 * w) + 1, bh = h * 0.25 / 3;
      for (let k = 0; k < 3; k++) { ctx.fillStyle = e.bedrock[k]; const y = k ? h + k * bh : h - 2; ctx.fillRect(a, y, b - a, h + (k + 1) * bh - y + (k < 2 ? 0.5 : 0)); }
    }

    A.draw = function (ctx, w, h, t, o) {
      o = o || {};
      if (o.game) useLanes(o.lanes);   // (Plan C, edit b) before the cache: new lanes rebake it
      const dpr = getDpr(ctx), e = cache(w, h, dpr), FS = fightOf(def.ground, t, o);
      const SF = surfOk(o.surface) ? o.surface : null;   // (Plan C, edit a)
      if (SF) syncSurface(e, SF, w, h, def.craterLight ? def.craterLight(FS) : null);
      const dark = NIGHT ? clamp01(o.dark || 0) : 0, fs = frameOf(e, o, w, h), cam = fs.cam;
      const only = Array.isArray(o.qaPlanes) ? o.qaPlanes : null, shown = (i) => !only || only.indexOf(i) >= 0;
      const hud = Array.isArray(o.hud) && o.hud.length ? o.hud : null, probe = ARENA_PROBE;
      const base = ctx.getTransform();
      e.frameNo++; STATS.waiting = 0;
      // (Plan C, edit d; spec 6.13) no tile is baked during the merge (o.fusion 0-6 s) or once the fight has ended
      // (o.end), so the cinema's frames keep their budget; a tile not baked yet draws its fallback, never a hole
      const hold = (typeof o.fusion === 'number' && o.fusion >= 0 && o.fusion < 6) || !!o.end;
      if (fs.ext && !only && !o.qaNoBake && !hold) bakeOne(e, fs, w, h);   // a QA draw never bakes
      try {
        for (let i = 0; i < N; i++) {
          const P = def.planes[i], pe = e.planes[i], T = fs.T[i];
          if (!shown(i) || (!pe.day && !P.anim && !(fs.ext && (i === 0 || P.extPaint || P.extAnim || pe.fb)))) continue;
          ctx.save(); if (cam) ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          if (fs.ext) { if (i === 0) baseFill(ctx, e, fs, w, h, dark); if (P.extAbove) aboveFill(ctx, fs, i, P.extAbove); planeExt(ctx, e, fs, i, w, h, dark); }
          if (pe.day) blitBand(ctx, pe.day, w);
          if (pe.night && dark > 0.002) { ctx.globalAlpha = dark; blitBand(ctx, pe.night, w); ctx.globalAlpha = 1; }
          if (P.anim || (P.extAnim && fs.ext)) {
            liveOn(fs, i, hud, probe);
            if (P.anim) P.anim(ctx, w, h, t, o, e, dark, FS);
            if (P.extAnim && fs.ext) extAnim(ctx, e, fs, i, w, h, t, o, dark, FS);
            liveOff(probe);
          }
          ctx.restore();
        }
        if (typeof o.behind === 'function' && !only) { const T = fs.T[BEHIND]; ctx.save(); if (cam) ctx.transform(T[0], 0, 0, T[0], T[1], T[2]); o.behind(ctx, w, h, t); ctx.restore(); }
        // the play plane
        if (shown(PLAY)) {
          const T = fs.T[PLAY];
          ctx.save(); if (cam) ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          if (fs.ext) { bedrock(ctx, e, fs, w, h); if (fs.vis[PLAY][0] < -EPS || fs.vis[PLAY][1] > w + EPS) drawTiles(ctx, e, fs, PLAY, w, h, dark); }
          const F = fieldFor(o.craters, w, h);
          if (SF) { if (e.slN) blit(ctx, e.sl, w, h); else { blit(ctx, e.soil, w, h); blit(ctx, e.floor, w, h); } }   // (Plan C, edit a)
          else if (F && F.list.length) { live(e, F, def.craterLight ? def.craterLight(FS) : null); blit(ctx, e.live, w, h); }
          else { blit(ctx, e.soil, w, h); blit(ctx, e.floor, w, h); }
          if (def.grade) def.grade(ctx, w, h, t, o, e, FS);
          // (Plan C, edit a) the surface the fight's crust and embers sit on: the game's heightmap when o.surface is set
          const gyNow = SF ? (x) => { const v = def.ground(x / w); return v > 1.05 ? NaN : v * h + digPx(SF.h, x, w, h); }
            : F && F.list.length ? (x) => surfAt(x, F.list, F.base, F.fl) : baseFn(w, h);
          if (F) for (const k of F.list) {
            if (k.age >= 6) continue;
            // fresh scorch crust, cooling over 6 s, and embers glowing in the first moments
            // (P4) drawn over the frame only (OV px past its edges): a crater crossing a seam is carved inside it alone
            const q = 1 - k.age / 6, x0 = Math.floor(k.cx - k.R), x1 = Math.ceil(k.cx + k.R), xl = Math.max(x0, -OV), xr = Math.min(x1, Math.ceil(w) + OV);
            ctx.beginPath(); let st = false;
            for (let x = xl; x <= xr; x++) { const s = gyNow(x); if (!isFinite(s)) continue; st ? ctx.lineTo(x, s) : ctx.moveTo(x, s); st = true; }
            for (let x = xr; x >= xl; x--) { const s = gyNow(x); if (!isFinite(s)) continue; ctx.lineTo(x, s + h * 0.012 * Math.sin(Math.PI * clamp01((x - x0) / (x1 - x0)))); }
            ctx.closePath(); ctx.fillStyle = rgbaQ(def.scorch, 0.6 * q); ctx.fill();
            if (k.age < 1.8) {
              const a = (1 - k.age / 1.8) * (o.reduced ? 0.35 : 0.6);
              ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = Math.max(1, h * 0.004); ctx.strokeStyle = rgbaQ('#ff7a2e', a);
              ctx.beginPath(); st = false;
              for (let x = Math.floor(k.cx - k.R * 0.75); x <= k.cx + k.R * 0.75; x += 2) { const s = x < -OV - 2 || x > w + OV + 2 ? NaN : gyNow(x); if (!isFinite(s)) { st = false; continue; } st ? ctx.lineTo(x, s + 1) : ctx.moveTo(x, s + 1); st = true; }
              ctx.stroke(); ctx.restore();
            }
          }
          if (def.mid) { liveOn(fs, PLAY, hud, probe); def.mid(ctx, w, h, t, o, e, dark, gyNow, FS); liveOff(probe); }
          ctx.restore();
        }
        if (dark > 0.002 && !only) {
          ctx.save(); ctx.setTransform(base); ctx.fillStyle = rgbaQ(NIGHT.col, NIGHT.a * dark); ctx.fillRect(fs.l - 2, fs.t - 2, fs.r - fs.l + 4, fs.b - fs.t + 4); ctx.restore();
        }
        // light that shines through the dark (eclipse corona, glyphs, eyes), kept off the ground
        let clipped = false;
        if (!only) for (let i = 0; i < N; i++) {
          const P = def.planes[i]; if (!P.lit) continue;
          if (!clipped) { ctx.save(); if (cam) { const T = fs.T[PLAY]; ctx.transform(T[0], 0, 0, T[0], T[1], T[2]); } ctx.clip(e.above); clipped = true; }
          ctx.save(); ctx.setTransform(base); if (cam) { const T = fs.T[i]; ctx.transform(T[0], 0, 0, T[0], T[1], T[2]); }
          liveOn(fs, i, hud, probe); P.lit(ctx, w, h, t, o, e, dark, FS); liveOff(probe);
          ctx.restore();
        }
        if (clipped) ctx.restore();
      } finally { HUDV = null; ARENA_PROBE = probe; }
    };
    A.drawFront = function (ctx, w, h, t, o) {
      o = o || {};
      if (!def.front || (Array.isArray(o.qaPlanes) && o.qaPlanes.indexOf(PLAY) < 0)) return;
      const dpr = getDpr(ctx), e = cache(w, h, dpr), fs = frameOf(e, o, w, h), T = fs.T[PLAY], probe = ARENA_PROBE;
      ctx.save(); if (fs.cam) ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
      try {
        liveOn(fs, PLAY, Array.isArray(o.hud) && o.hud.length ? o.hud : null, probe);
        def.front(ctx, w, h, t, o, e, NIGHT ? clamp01(o.dark || 0) : 0, fightOf(def.ground, t, o));
      } finally { liveOff(probe); ctx.restore(); }
    };
    // (P3) the bytes of every cached canvas (this arena's caches, its tiles, and the shared glow sprites)
    A.cacheBytes = function () {
      const seen = new Set(); let n = 0;
      const walk = (v, d) => {
        if (!v || typeof v !== 'object' || d > 6 || seen.has(v)) return;
        seen.add(v);
        if (isCanvas(v)) { n += v.width * v.height * 4; return; }
        if (Array.isArray(v)) { for (const x of v) walk(x, d + 1); return; }
        const pr = Object.getPrototypeOf(v);
        if (pr === Object.prototype || pr === null) for (const k in v) walk(v[k], d + 1);
      };
      for (const e of caches.values()) walk(e, 0);
      for (const c of SPR.values()) walk(c, 0);
      return n;
    };
    // (P3) pool: tile canvases made, live: tiles baked and held, baked: bakes since load or release(),
    // maxBakeMs: the longest bake, waiting: the tiles in view that the last draw showed as a fallback
    // (Plan C, edit a) cuts: the cut steps since load or release(), one a frame at most and none in a frame
    // that bakes; maxBakeMs counts them too
    A.tileStats = function () {
      let pool = 0, live = 0;
      for (const e of caches.values()) for (const S of e.tiles) if (S) for (const s of S.pool) { pool++; if (s.live) live++; }
      return { pool, live, baked: STATS.baked, maxBakeMs: STATS.maxBakeMs, waiting: STATS.waiting, cuts: STATS.cuts };   // (Plan C, edit a) and the cut steps
    };
    if (def.extra) def.extra(A);
    return A;
  }

  // ---- shared painters -------------------------------------------------------------------------------
  // a hexagonal crystal prism standing at (x,y), leaning `ang`, three faces + facet tip
  function prism(g, x, y, wd, len, ang, P, tipK) {
    const hw = wd / 2, tip = wd * (tipK || 0.95), xs = [-hw, -hw * 0.34, hw * 0.34, hw];
    g.save(); g.translate(x, y); g.rotate(ang);
    const cols = [P.dark, P.mid, P.light];
    for (let i = 0; i < 3; i++) {
      g.fillStyle = cols[i];
      poly(g, [xs[i], 0, xs[i + 1], 0, xs[i + 1], -len, 0, -len - tip, xs[i], -len]);
    }
    g.strokeStyle = P.edge; g.lineWidth = Math.max(0.6, wd * 0.05);
    g.beginPath(); g.moveTo(xs[2], -2); g.lineTo(xs[2], -len); g.lineTo(0, -len - tip); g.stroke();
    if (P.core) {
      g.strokeStyle = P.core; g.lineWidth = Math.max(0.6, wd * 0.08);
      g.beginPath(); g.moveTo(0, -len * 0.08); g.lineTo(0, -len * 0.9); g.stroke();
    }
    g.restore();
  }
  function rock(g, x, y, s, seed, cTop, cBody, cDark) {
    const r = rng(seed), n = 6, pts = [];
    for (let k = 0; k < n; k++) { const a = Math.PI + (k / (n - 1)) * Math.PI; const rr = s * (0.7 + r() * 0.5); pts.push(x + Math.cos(a) * rr * 1.25, y + Math.sin(a) * rr * 0.9); }
    pts.push(x + s * 1.2, y + s * 0.15, x - s * 1.2, y + s * 0.15);
    g.fillStyle = cBody; poly(g, pts);
    g.fillStyle = cDark; poly(g, [x + s * 0.15, y - s * 0.5, x + s * 1.2, y + s * 0.15, x + s * 0.05, y + s * 0.15]);
    g.fillStyle = cTop; poly(g, [x - s * 0.8, y - s * 0.55, x - s * 0.1, y - s * 0.85, x + s * 0.35, y - s * 0.6, x - s * 0.2, y - s * 0.42]);
  }
  // A disc (dish rim, propeller blur, beam cross-section) seen in 3-D: its normal n = (nx, ny, nz)
  // (z away from the viewer) turns it into an ellipse whose minor axis shrinks to an edge-on line.
  function discEllipse(ctx, x, y, R, n) {
    const ang = Math.atan2(n[1], n[0]) + Math.PI / 2, minor = Math.max(R * 0.04, R * Math.abs(n[2]));
    ctx.beginPath(); ctx.ellipse(x, y, R, minor, ang, 0, TAU);
  }

  // =====================================================================================
  // 1. LUNAR RIM  (L1 NORMAL, CRATERMAW)
  // Planes: black sky with the Earth turning as a real sphere (k 0); far crater-rim mesas (0.08);
  // near mesas and the abandoned moonbase with its dish sweeping in 3-D (0.2); a low crater rim of
  // boulders throwing long shadows (0.45); the play regolith over a basalt floor (1). Light: a low
  // sun from the left, hard and white, with blue earthshine filling the shadows. No air, so no haze:
  // distance reads by value and scale.
  // =====================================================================================
  const lunar = (() => {
    const SKY = ['#020309', '#04050d', '#060813', '#090b1a', '#0c0f22', '#10142b'];
    // ---- GROUND lunar (.qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js: everything the
    // ground and the floor read lives in it or among the shared helpers that tool lifts; task P3) ----
    const GRAVITY = 0.42;
    const bowl = (x, c, R, d) => { const u = (x - c) / R; let y = 0; if (Math.abs(u) < 1) y += d * (1 - u * u); const q = (Math.abs(u) - 1) / 0.3; return y - d * 0.42 * Math.exp(-q * q); };
    // REVISION 2 scale: the plain sits 0.02 h lower, the boss's plateau is 1.25x wider, the side bowls
    // sit between the tank pairs
    function ground(x) {
      let y = 0.772 + (fbm(x * 5.1 + 2, 3) - 0.5) * 0.03;
      y += bowl(x, 0.185, 0.019, 0.024) + bowl(x, 0.815, 0.019, 0.022) + bowl(x, 0.0, 0.03, 0.02) * 0.6;
      const m = plateau(x, 0.5, 0.085, 0.05);
      return lerp(y, 0.69 + (fbm(x * 40, 9) - 0.5) * 0.004, m);
    }
    const FLOOR_P = Object.freeze({ depth: 0.132, minDepth: 0.09, win: 0.05 });
    const floor = makeFloor(ground, FLOOR_P.depth, FLOOR_P.minDepth, FLOOR_P.win);
    // the extension's ground (x01 outside 0-1; task P4): the regolith plain carried on with the approved
    // plain's own noise, eased in from the approved edge value over the first 1,200 units past each seam (the
    // half bowl at x01 0 is not carried on: no bowl within 600 units of a lane, spec 3.7), then rising
    // gently, by at most 0.024 of the frame, over the outer half of each extension toward the crater's rim
    const G_SEAM = [ground(0), ground(1)];
    const EXT_GROUND = (x) => {
      const d = x < 0 ? -x : x - 1, plain = 0.772 + (fbm(x * 5.1 + 2, 3) - 0.5) * 0.03;
      return lerp(G_SEAM[x < 0 ? 0 : 1], plain, smooth(clamp01(d / 0.1))) - 0.024 * smooth(clamp01((d - 0.7) / 0.85));
    };
    // ---- END GROUND lunar ----
    const peaks = (seed, n, hMin, hMax, wMin, wMax) => { const r = rng(seed), a = []; for (let i = 0; i < n; i++) a.push([-0.06 + (i + r() * 0.8) * (1.12 / n), hMin + r() * (hMax - hMin), wMin + r() * (wMax - wMin)]); return a; };
    // far crater-rim mesas: six, hazier and bluer, with a broad one at x 0.86 that the Earth rises behind
    const FAR = [[0.04, 0.062, 0.085], [0.2, 0.095, 0.11], [0.37, 0.058, 0.08], [0.56, 0.08, 0.1], [0.7, 0.05, 0.07], [0.86, 0.115, 0.14]];
    const NEAR = peaks(505, 11, 0.022, 0.06, 0.04, 0.08);
    function massif(x, pk, base) {
      let y = base;
      for (const [c, hg, wd] of pk) { const d = Math.abs(x - c) / wd; if (d < 1) { const k = d < 0.3 ? 1 - 0.14 * (1 - d / 0.3) : 1 - smooth((d - 0.3) / 0.7); y = Math.min(y, base - hg * k); } }
      return y;
    }
    const ridgeNear = (x) => massif(x, NEAR, 0.662) + (fbm(x * 30, 31) - 0.5) * 0.005;
    const ridgeMid = (x) => 0.7 + (fbm(x * 6.5 + 4, 81) - 0.5) * 0.034 + (fbm(x * 31, 83) - 0.5) * 0.006;
    const LIGHT = { x: -0.866, y: -0.5 };
    const HAZE = '#46507a';
    const FARP = { body: mix('#20263a', HAZE, 0.12), lit: mix('#30384f', HAZE, 0.12), shade: mix('#181d2d', HAZE, 0.12), rim: mix('#444e6e', HAZE, 0.12) };
    // the flanks of the far mesas where a moonquake sheds dust: [x01, top y01, side] (side -1 = the
    // lit left flank, 1 = the shaded right flank)
    const FLANKS = [];
    for (const [c, hg, wd] of FAR) { FLANKS.push([c - wd * 0.42, 0.615 - hg * 0.8, -1], [c + wd * 0.42, 0.615 - hg * 0.8, 1]); }

    // flat-topped crater-rim mesas: sunlit left flank, shaded right flank, a dished summit crater.
    // M (optional): a mask layer that receives the shade faces, for the earthshine fill
    function mesas(g, w, h, pk, base, noise, nSeed, P, M) {
      const order = pk.slice().sort((a, b) => b[1] - a[1]);
      for (const [c, hg, wd] of order) {
        const x0 = (c - wd) * w, x1 = (c + wd) * w, yb = base * h + 2;
        const prof = (x) => { const d = Math.abs(x / w - c) / wd; const k = d < 0.3 ? 1 - 0.14 * (1 - d / 0.3) : 1 - smooth((d - 0.3) / 0.7); return (base - hg * k + (fbm(x / w * noise, nSeed) - 0.5) * 0.006 * k) * h; };
        const rimL = (c - 0.3 * wd) * w, rimR = (c + 0.3 * wd) * w, topY = prof(rimL);
        g.fillStyle = P.body; g.beginPath(); g.moveTo(x0, yb);
        for (let x = x0; x <= x1; x += 2) g.lineTo(x, prof(x));
        g.lineTo(x1, yb); g.closePath(); g.fill();
        if (M) { M.globalCompositeOperation = 'destination-out'; M.beginPath(); M.moveTo(x0, yb); for (let x = x0; x <= x1; x += 2) M.lineTo(x, prof(x)); M.lineTo(x1, yb); M.closePath(); M.fillStyle = '#000'; M.fill(); M.globalCompositeOperation = 'source-over'; }
        const jag = rng(Math.round(c * 1e4));
        const ridge = []; for (let q = 0; q <= 4; q++) ridge.push(lerp(rimL, rimL + wd * w * 0.18, q / 4) + (q && q < 4 ? (jag() - 0.5) * wd * w * 0.08 : 0), lerp(topY, yb, q / 4));
        g.fillStyle = P.lit; g.beginPath(); g.moveTo(x0, yb);
        for (let x = x0; x <= rimL; x += 2) g.lineTo(x, prof(x));
        for (let i = 0; i < ridge.length; i += 2) g.lineTo(ridge[i], ridge[i + 1]);
        g.closePath(); g.fill();
        const sr = []; for (let q = 0; q <= 4; q++) sr.push(lerp(rimR, rimR + wd * w * 0.3, q / 4) + (q && q < 4 ? (jag() - 0.5) * wd * w * 0.08 : 0), lerp(prof(rimR), yb, q / 4));
        const shadeFace = (G) => { G.beginPath(); for (let i = 0; i < sr.length; i += 2) i ? G.lineTo(sr[i], sr[i + 1]) : G.moveTo(sr[i], sr[i + 1]); for (let x = x1; x >= rimR; x -= 2) G.lineTo(x, prof(x)); G.closePath(); G.fill(); };
        g.fillStyle = P.shade; shadeFace(g);
        if (M) { M.fillStyle = '#3c64b4'; shadeFace(M); }
        const cw = (rimR - rimL) * 0.5, dip = hg * h * 0.14;
        g.fillStyle = P.shade; g.beginPath(); g.ellipse((rimL + rimR) / 2, topY + dip * 0.35, cw * 0.92, Math.max(1, dip * 0.9), 0, 0, TAU); g.fill();
        if (M) { M.fillStyle = '#3c64b4'; M.beginPath(); M.ellipse((rimL + rimR) / 2, topY + dip * 0.35, cw * 0.92, Math.max(1, dip * 0.9), 0, 0, TAU); M.fill(); }
        g.fillStyle = P.lit; g.beginPath(); g.ellipse((rimL + rimR) / 2 + cw * 0.35, topY + dip * 0.4, cw * 0.45, Math.max(0.8, dip * 0.5), 0, 0, TAU); g.fill();
        if (M) { M.globalCompositeOperation = 'destination-out'; M.beginPath(); M.ellipse((rimL + rimR) / 2 + cw * 0.35, topY + dip * 0.4, cw * 0.45, Math.max(0.8, dip * 0.5), 0, 0, TAU); M.fill(); M.globalCompositeOperation = 'source-over'; }
        g.strokeStyle = P.rim; g.lineWidth = Math.max(1, h * 0.0025); g.beginPath();
        for (let x = x0 + wd * w * 0.25; x <= rimR; x += 2) x > x0 + wd * w * 0.25 ? g.lineTo(x, prof(x) + 0.5) : g.moveTo(x, prof(x) + 0.5);
        g.stroke();
      }
    }

    function paintSky(g, w, h) {
      skyBands(g, w, h, SKY, 0, h * 0.7);
      g.save(); g.translate(w * 0.36, h * 0.26); g.rotate(-0.42); g.scale(1, 0.16);
      const mw = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.5);
      mw.addColorStop(0, 'rgba(150,140,210,0.16)'); mw.addColorStop(0.5, 'rgba(110,105,190,0.07)'); mw.addColorStop(1, 'rgba(90,90,170,0)');
      g.fillStyle = mw; g.fillRect(-w * 0.5, -w * 0.5, w, w); g.restore();
      const r = rng(101), nStars = Math.min(520, Math.round(w * h / 1500));
      for (let i = 0; i < nStars; i++) {
        let x = r() * w, y = r() * h * 0.62;
        if (i % 3 === 0) { const u = (r() - 0.5) * w * 0.9, vv = (r() - 0.5) * h * 0.09; x = w * 0.36 + Math.cos(-0.42) * u - Math.sin(-0.42) * vv; y = h * 0.26 + Math.sin(-0.42) * u + Math.cos(-0.42) * vv; }
        const s = r() < 0.06 ? 2 : r() < 0.3 ? 1.4 : 1;
        g.fillStyle = ['#e9eeff', '#cdd7ff', '#ffe9cc', '#dfe4ff'][(r() * 4) | 0];
        g.globalAlpha = 0.35 + r() * 0.65; g.fillRect(Math.round(x), Math.round(y), s, s);
      }
      g.globalAlpha = 1;
    }
    // the very far plane: the opposite wall of the 90 km crater, a pale thin arc on the horizon (a
    // static scale cue; it shows between the far mesas)
    function paintVeryFar(g, w, h) {
      const top = (x) => (0.594 - 0.012 * Math.sin(Math.PI * x / w) + (fbm(x / w * 18, 91) - 0.5) * 0.004) * h;
      g.fillStyle = '#1b2035'; g.beginPath(); g.moveTo(0, h * 0.68);
      for (let x = 0; x <= w; x += 3) g.lineTo(x, top(x));
      g.lineTo(w, h * 0.68); g.closePath(); g.fill();
      g.strokeStyle = '#2c3452'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = 0; x <= w; x += 3) x ? g.lineTo(x, top(x) + 0.5) : g.moveTo(x, top(x) + 0.5);
      g.stroke();
    }
    function paintFar(g, w, h, e) {
      const hg = g.createLinearGradient(0, h * 0.42, 0, h * 0.62);
      hg.addColorStop(0, 'rgba(70,80,120,0)'); hg.addColorStop(1, 'rgba(70,80,120,0.2)');
      g.fillStyle = hg; g.fillRect(0, h * 0.42, w, h * 0.2);
      e.maskFar = bandLayer(w, h * 0.38, h, e.dpr);
      mesas(g, w, h, FAR, 0.615, 24, 21, FARP, e.maskFar.g);
      g.fillStyle = FARP.body; g.fillRect(0, 0.615 * h, w, h * 0.4);
      // the steady part of the lunar horizon glow (sunlit levitated dust); the breathing part is live
      const hz = g.createLinearGradient(0, h * 0.56, 0, h * 0.66);
      hz.addColorStop(0, 'rgba(60,70,105,0)'); hz.addColorStop(1, 'rgba(60,70,105,0.22)');
      g.fillStyle = hz; g.fillRect(0, h * 0.56, w, h * 0.1);
    }
    // the near ridge: the moonbase (five domes on a tube corridor, a habitat ring and a garage, with
    // nine windows), the dish mast, an old lander, three floodlight masts and four solar-array posts
    // (the panels themselves turn in 3-D, so they are drawn live)
    function paintNear(g, w, h, e) {
      e.maskNear = bandLayer(w, h * 0.4, h, e.dpr);
      mesas(g, w, h, NEAR.map(([c, hg, wd]) => [c, hg, wd]), 0.662, 30, 31, { body: '#2d344a', lit: '#4a5474', shade: '#222838', rim: '#6c78a0' }, e.maskNear.g);
      g.fillStyle = '#2d344a'; g.fillRect(0, 0.662 * h, w, h * 0.36);
      const bu = h * 0.011, du = h * 0.0088, by = (x01) => ridgeNear(x01) * h + bu * 0.6;
      e.arrays = [];
      for (let k = 0; k < 4; k++) {                                          // the array posts
        const x01 = 0.697 + k * 0.018, px = w * x01, py = by(x01) - bu * 3.0;
        g.strokeStyle = '#4a5064'; g.lineWidth = Math.max(1, du * 0.3); g.beginPath(); g.moveTo(px, py); g.lineTo(px, py + bu * 3.2); g.stroke();
        g.fillStyle = 'rgba(10,12,22,0.45)'; poly(g, [px, py + bu * 3.2, px + bu * 6, py + bu * 3.4, px + bu * 6.4, py + bu * 3.7, px, py + bu * 3.6]);
        e.arrays.push([px, py, bu, k === 2]);
      }
      // a levelled regolith pad, then the tube corridor the domes sit on
      const padY = Math.min(by(0.79), by(0.85), by(0.91)), c0 = 0.762, c1 = 0.935, cy = padY - bu * 1.1;
      g.fillStyle = '#353c53'; g.beginPath(); g.moveTo(w * 0.748, padY + bu * 0.2);
      for (let x = 0.752; x <= 0.952; x += 0.004) g.lineTo(w * x, padY);
      for (let x = 0.956; x >= 0.744; x -= 0.004) g.lineTo(w * x, Math.max(padY, by(x)) + bu * 2.2);
      g.closePath(); g.fill();
      g.fillStyle = '#56607e'; g.fillRect(w * 0.752, padY - 1, w * 0.2, Math.max(1, bu * 0.18));
      g.fillStyle = '#4c5366'; g.fillRect(w * c0, cy - bu * 0.55, w * (c1 - c0), bu * 1.1);
      g.fillStyle = '#7a8296'; g.fillRect(w * c0, cy - bu * 0.55, w * (c1 - c0), bu * 0.3);
      g.fillStyle = '#353b4c'; for (let x = c0 + 0.012; x < c1; x += 0.016) g.fillRect(w * x, cy - bu * 0.55, Math.max(1, du * 0.25), bu * 1.1);
      e.lunarWin = [];
      const winAt = (x, y) => e.lunarWin.push([x - du * 0.32, y, du * 0.64, du * 0.42]);
      const domes = [[0.775, 3.4, 2], [0.805, 2.4, 1], [0.838, 3.0, 2], [0.868, 2.2, 1]];
      for (const [dx, dr, nw] of domes) {
        const cx = w * dx, cy0 = padY, R = bu * dr;
        g.fillStyle = 'rgba(10,12,22,0.4)'; g.beginPath(); g.ellipse(cx + R * 1.3, cy0 + bu * 0.1, R * 1.7, bu * 0.5, 0, 0, TAU); g.fill();
        const dg = g.createRadialGradient(cx - R * 0.45, cy0 - R * 0.55, R * 0.05, cx, cy0, R * 1.05);
        dg.addColorStop(0, '#c6ccdb'); dg.addColorStop(0.45, '#8a92a8'); dg.addColorStop(1, '#4f566a');
        g.fillStyle = dg; g.beginPath(); g.arc(cx, cy0, R, Math.PI, TAU); g.closePath(); g.fill();
        g.strokeStyle = '#4c5366'; g.lineWidth = Math.max(0.7, du * 0.16);
        for (const k of [0.35, 0.7]) { g.beginPath(); g.ellipse(cx, cy0, R * k, R, 0, Math.PI, TAU); g.stroke(); }
        g.beginPath(); g.moveTo(cx - R, cy0 - R * 0.45); g.quadraticCurveTo(cx, cy0 - R * 0.62, cx + R, cy0 - R * 0.45); g.stroke();
        g.fillStyle = '#3d4354'; g.fillRect(cx - R * 1.05, cy0 - du * 0.5, R * 2.1, du * 0.5);
        for (let q = 0; q < nw; q++) winAt(cx + (nw === 1 ? 0 : (q - 0.5) * R * 0.7), cy0 - R * 0.34);
      }
      // the habitat ring, seen at a low angle: a torus whose back half passes behind its hub
      { const cx = w * 0.9, cy0 = padY - bu * 2.2, rx = bu * 2.6, ry = bu * 0.9, th = bu * 0.5;
        g.strokeStyle = '#59607a'; g.lineWidth = th; g.beginPath(); g.ellipse(cx, cy0, rx, ry, 0, Math.PI, TAU); g.stroke();
        g.fillStyle = '#6a7186'; g.fillRect(cx - bu * 0.5, cy0 - bu * 0.2, bu, padY - cy0 + bu * 0.2);
        g.fillStyle = '#9aa2b6'; g.fillRect(cx - bu * 0.5, cy0 - bu * 0.2, bu * 0.3, padY - cy0 + bu * 0.2);
        g.strokeStyle = '#9aa2b6'; g.lineWidth = th; g.beginPath(); g.ellipse(cx, cy0, rx, ry, 0, 0, Math.PI); g.stroke();
        g.strokeStyle = '#c3c9d6'; g.lineWidth = Math.max(0.6, th * 0.3); g.beginPath(); g.ellipse(cx, cy0 - th * 0.3, rx, ry, 0, Math.PI * 0.15, Math.PI * 0.85); g.stroke();
        winAt(cx - rx * 0.55, cy0 + ry * 0.55); winAt(cx + rx * 0.55, cy0 + ry * 0.55); }
      // the garage: a low box with a rolling door
      { const x0 = w * 0.925, yb = padY, gw = bu * 3.4, gh = bu * 1.9;
        g.fillStyle = '#5b6276'; g.fillRect(x0, yb - gh, gw, gh); g.fillStyle = '#7d8599'; g.fillRect(x0, yb - gh, gw, bu * 0.3);
        g.fillStyle = '#2c303d'; g.fillRect(x0 + gw * 0.15, yb - gh * 0.72, gw * 0.5, gh * 0.72);
        g.fillStyle = '#3a3f4e'; for (let k = 1; k < 5; k++) g.fillRect(x0 + gw * 0.15, yb - gh * 0.72 + k * gh * 0.14, gw * 0.5, 1);
        winAt(x0 + gw * 0.82, yb - gh * 0.62); }
      // the dish mast (the dish turns in 3-D)
      const mx = w * 0.962, myb = by(0.962), mH = bu * 9;
      g.strokeStyle = '#7a8195'; g.lineWidth = Math.max(0.8, du * 0.26);
      g.beginPath(); g.moveTo(mx - bu * 0.9, myb); g.lineTo(mx - bu * 0.15, myb - mH); g.moveTo(mx + bu * 0.9, myb); g.lineTo(mx + bu * 0.15, myb - mH); g.stroke();
      g.lineWidth = Math.max(0.6, du * 0.14);
      for (let k = 1; k < 7; k++) { const yy = myb - mH * k / 7, sp = bu * 0.9 * (1 - k / 7) + bu * 0.15; g.beginPath(); g.moveTo(mx - sp, yy); g.lineTo(mx + sp, yy - mH / 7); g.stroke(); }
      e.mast = [mx, myb - mH, bu];
      // three floodlight masts on the ridge (their 3-D cones swing onto the boss for a volley)
      e.flood = [];
      for (const x01 of [0.16, 0.27, 0.82]) {
        const fx = w * x01, fb = by(x01), fh = bu * (x01 > 0.5 ? 6.5 : 5.5);
        g.strokeStyle = '#5c6274'; g.lineWidth = Math.max(0.8, du * 0.3);
        g.beginPath(); g.moveTo(fx - bu * 0.5, fb); g.lineTo(fx, fb - fh); g.lineTo(fx + bu * 0.5, fb); g.stroke();
        g.lineWidth = Math.max(0.5, du * 0.12); for (let k = 1; k < 4; k++) { const yy = fb - fh * k / 4, sp = bu * 0.5 * (1 - k / 4); g.beginPath(); g.moveTo(fx - sp, yy); g.lineTo(fx + sp, yy); g.stroke(); }
        g.fillStyle = '#8d93a4'; g.fillRect(fx - bu * 0.7, fb - fh - bu * 0.5, bu * 1.4, bu * 0.5);
        g.fillStyle = '#c9cdd8'; g.fillRect(fx - bu * 0.6, fb - fh - bu * 0.15, bu * 1.2, Math.max(1, bu * 0.15));
        e.flood.push([fx, fb - fh - bu * 0.2]);
      }
      const lx = w * 0.06, ly = by(0.06), u = bu;                           // an old lander's descent stage
      g.fillStyle = 'rgba(10,12,22,0.45)'; poly(g, [lx - u * 3.5, ly, lx + u * 12, ly + u * 0.2, lx + u * 12, ly + u * 0.6, lx - u * 3.5, ly + u * 0.45]);
      g.strokeStyle = '#8c8f9c'; g.lineWidth = Math.max(0.8, u * 0.25);
      g.beginPath(); g.moveTo(lx - u * 1.6, ly - u * 2.2); g.lineTo(lx - u * 3, ly); g.moveTo(lx + u * 1.6, ly - u * 2.2); g.lineTo(lx + u * 3, ly); g.stroke();
      g.fillStyle = '#8c8f9c'; g.fillRect(lx - u * 3.5, ly - u * 0.25, u, u * 0.3); g.fillRect(lx + u * 2.5, ly - u * 0.25, u, u * 0.3);
      g.fillStyle = '#b8902f'; g.fillRect(lx - u * 2, ly - u * 3.6, u * 4, u * 1.8);
      g.fillStyle = '#e1bb4d'; g.fillRect(lx - u * 2, ly - u * 3.6, u * 4, u * 0.45);
      g.fillStyle = '#7a5d1d'; g.fillRect(lx + u * 0.7, ly - u * 3.6, u * 1.3, u * 1.8);
      g.fillStyle = '#5b5f6d'; poly(g, [lx - u * 0.9, ly - u * 1.8, lx + u * 0.9, ly - u * 1.8, lx + u * 0.5, ly - u * 1.1, lx - u * 0.5, ly - u * 1.1]);
      e.road = (x01) => by(x01) + bu * 0.15;                                 // the track the ore crawler drives
    }
    // a low crater rim between the base and the play plain: boulders with long hard shadows
    function paintMid(g, w, h) {
      const top = (x) => ridgeMid(x / w) * h;
      g.fillStyle = '#3d4252'; g.beginPath(); g.moveTo(0, h + 2);
      for (let x = 0; x <= w; x += 2) g.lineTo(x, top(x));
      g.lineTo(w, h + 2); g.closePath(); g.fill();
      for (let x = 0; x < w; x += 1) {
        const s = top(x + 1.5) - top(x - 1.5);
        g.fillStyle = s < -0.15 ? '#7d8395' : s > 0.25 ? '#343847' : '#5c6273';
        g.fillRect(x, top(x), 1, h * 0.012);
      }
      const r = rng(611);
      for (let i = 0; i < 46; i++) {
        const x = r() * w, s = h * (0.004 + r() * 0.011), y = top(x) + s * 0.3;
        g.fillStyle = 'rgba(14,16,26,0.55)';
        poly(g, [x, y - s * 0.2, x + s * 7, y + s * 0.15, x + s * 7.5, y + s * 0.45, x, y + s * 0.5]);
        rock(g, x, y, s, 700 + i, '#a9aebb', '#6c7181', '#40444f');
      }
      const hz = g.createLinearGradient(0, h * 0.66, 0, h * 0.8);
      hz.addColorStop(0, 'rgba(16,20,36,0.18)'); hz.addColorStop(1, 'rgba(16,20,36,0)');
      g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = hz; g.fillRect(0, h * 0.66, w, h * 0.14); g.restore();
    }

    function soil(g, w, h, e, gy, under, fl) {
      strata(g, w, h, gy, under, [[h * 0.007, '#c9ccd4'], [h * 0.034, '#9da1ac'], [h * 0.11, '#6f737e'], [Infinity, '#45484f']], 1);
      for (let x = 0; x < w; x += 1) {                                     // posterized sun on the dust cap
        const s = gy(x + 1.5) - gy(x - 1.5);
        if (s > 0.25) { g.fillStyle = '#a3a7b2'; g.fillRect(x, gy(x), 1, h * 0.03); }
        else if (s < -0.35) { g.fillStyle = '#e2e4ea'; g.fillRect(x, gy(x), 1, h * 0.008); }
      }
      const r = rng(77);
      for (let i = 0; i < 110; i++) {                                      // rocks set in the regolith (0.8x)
        const x = r() * w, d = h * (0.045 + r() * 0.2), s = h * (0.0016 + r() * 0.004);
        if (gy(x) + d + s > fl(x) - h * 0.01) continue;
        g.fillStyle = r() < 0.5 ? '#5f636d' : '#787c87';
        g.beginPath(); g.ellipse(x, gy(x) + d, s * 1.5, s, r() * 0.6 - 0.3, 0, TAU); g.fill();
      }
      g.fillStyle = 'rgba(120,124,136,0.65)';                               // rover tracks, the new narrower gauge
      for (let x = w * 0.27; x < w * 0.41; x += h * 0.0056) g.fillRect(x, gy(x) + h * 0.002, h * 0.0036, Math.max(1, h * 0.0016));
      for (let x = w * 0.6; x < w * 0.73; x += h * 0.0056) g.fillRect(x, gy(x) + h * 0.002, h * 0.0036, Math.max(1, h * 0.0016));
      for (let x = 0; x < w; x += 2) { const f = fl(x); g.fillStyle = 'rgba(20,22,30,0.32)'; g.fillRect(x, f - h * 0.014, 2, h * 0.014); g.fillStyle = 'rgba(20,22,30,0.25)'; g.fillRect(x, f - h * 0.006, 2, h * 0.006); }
    }
    // the unbreakable floor: dark basalt in hexagonal columns (0.8x), a hard lit edge on top
    function floorArt(g, w, h, e, gy, under, fl) {
      bandFill(g, w, fl, () => h + 2, '#2a2d38');
      g.save();
      g.beginPath(); g.moveTo(0, h + 2); for (let x = 0; x <= w; x += 2) g.lineTo(x, fl(x)); g.lineTo(w, h + 2); g.closePath(); g.clip();
      const cw = h * 0.029, r = rng(919);
      for (let x = -cw, k = 0; x < w + cw; x += cw * (0.8 + r() * 0.4), k++) {
        const lean = (r() - 0.5) * cw * 0.5, top = fl(clamp(x, 0, w));
        g.fillStyle = k % 2 ? '#2e3241' : '#262935';
        poly(g, [x, top - 2, x + cw, top - 2, x + cw + lean, h + 2, x + lean, h + 2]);
        g.fillStyle = '#33374a'; poly(g, [x, top - 2, x + cw * 0.22, top - 2, x + cw * 0.22 + lean, h + 2, x + lean, h + 2]);
        g.strokeStyle = '#1b1e27'; g.lineWidth = Math.max(1, h * 0.0016); g.beginPath(); g.moveTo(x, top); g.lineTo(x + lean, h + 2); g.stroke();
        for (let yy = top + cw * (0.9 + r() * 0.6); yy < h; yy += cw * (1.1 + r() * 0.8)) {
          g.beginPath(); g.moveTo(x + lean * (yy - top) / h, yy); g.lineTo(x + cw + lean * (yy - top) / h, yy + (r() - 0.5) * cw * 0.3); g.stroke();
        }
        if (r() < 0.5) { g.fillStyle = '#8fb06a'; g.fillRect(x + cw * (0.3 + r() * 0.4), top + h * (0.02 + r() * 0.06), 1.5, 1.5); }
      }
      g.restore();
      g.strokeStyle = '#7a8197'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + 0.5) : g.moveTo(x, fl(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(8,9,14,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + h * 0.004) : g.moveTo(x, fl(x) + h * 0.004);
      g.stroke();
    }

    // ---- EARTHRISE, the fight clock. The Earth is a real sphere: every pixel of the disc has a fixed
    // normal; the planet map (oceans, land, ice, cloud, city lights) turns under it, lit by the sun with
    // a posterized terminator, the night side lit by its cities, a sun glint on the sea and a blue
    // atmosphere at the lit limb. Over the 10 minutes it climbs out from behind the broad far mesa and
    // waxes from a 15% crescent to a half disc: the sun's angle is re-baked per whole degree (pure).
    function earthBuild(R, dpr) {
      const Rd = Math.max(10, Math.round(R * dpr)), S = Rd * 2 + 4, C = S / 2;
      const W = Math.max(96, Rd * 4), H = W >> 1, P = 6;
      const land = new Uint8ClampedArray(W * H * 3), cloud = new Uint8ClampedArray(W * H), city = new Uint8ClampedArray(W * H);
      for (let y = 0; y < H; y++) {
        const lat = (y + 0.5) / H * 2 - 1;
        for (let x = 0; x < W; x++) {
          const u = (x / W) * P, v = (y / H) * 3, n = fbm2(u, v, P, 3), m = fbm2(u * 2, v * 2, P * 2, 9);
          let r = 40, g = 98, b = 200, isLand = false;
          if (n > 0.53) { isLand = true; if (m > 0.55 && Math.abs(lat) < 0.55) { r = 200; g = 176; b = 110; } else if (n > 0.6) { r = 62; g = 128; b = 64; } else { r = 78; g = 146; b = 74; } }
          else if (n > 0.49) { r = 58; g = 128; b = 214; }
          if (Math.abs(lat) > 0.82 + (m - 0.5) * 0.12) { r = 232; g = 240; b = 252; isLand = false; }
          const i = y * W + x; land[i * 3] = r; land[i * 3 + 1] = g; land[i * 3 + 2] = b;
          const c = fbm2(u * 1.3 + Math.sin(v * 2.4) * 0.35, v * 2.6, Math.round(P * 1.3), 21);
          cloud[i] = c > 0.56 ? 235 : c > 0.52 ? 120 : 0;
          if (isLand && Math.abs(lat) < 0.7 && m > 0.45 && hash(x * 0.37 + y * 1.91) > 0.955) city[i] = 110 + hash(x + y * 3.1) * 90;
        }
      }
      const N = S * S, U = new Float32Array(N), V = new Int32Array(N), LAM = new Float32Array(N), RIM = new Float32Array(N), COV = new Float32Array(N), SPEC = new Float32Array(N);
      const DX = new Float32Array(N), DY = new Float32Array(N), NZ = new Float32Array(N);
      const tz = -0.41, tx = 0.3, ctz = Math.cos(tz), stz = Math.sin(tz), ctx_ = Math.cos(tx), stx = Math.sin(tx);
      for (let py = 0; py < S; py++) for (let px = 0; px < S; px++) {
        const i = py * S + px, dx = (px + 0.5 - C) / Rd, dy = (py + 0.5 - C) / Rd, r2 = dx * dx + dy * dy;
        const cov = clamp01(Rd + 0.5 - Math.sqrt(r2) * Rd); COV[i] = cov; if (cov <= 0) continue;
        const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, r2))), nzw = -nz;
        DX[i] = dx; DY[i] = dy; NZ[i] = nzw; RIM[i] = 1 - nz;
        const x1 = dx * ctz + dy * stz, y1 = -dx * stz + dy * ctz;           // undo the axial tilt...
        const y2 = y1 * ctx_ - nzw * stx, z2 = y1 * stx + nzw * ctx_;          // ...and the view from above
        const lat = Math.asin(clamp(-y2, -1, 1)), lon = Math.atan2(x1, -z2);
        U[i] = (lon / TAU + 0.5) * W; V[i] = clamp(Math.floor((0.5 - lat / Math.PI) * H), 0, H - 1);
      }
      const can = document.createElement('canvas'); can.width = S; can.height = S;
      const cg = can.getContext('2d'), img = cg.createImageData(S, S);
      return { R, dpr, Rd, S, W, H, land, cloud, city, U, V, LAM, RIM, COV, SPEC, DX, DY, NZ, can, cg, img, off: NaN, off2: NaN, aDeg: NaN, bri: NaN };
    }
    // the sun's direction for a phase angle of aDeg (180 = new, 90 = half, 0 = full), from the left
    function earthLight(E, aDeg) {
      const a = aDeg * Math.PI / 180, L = norm3([-Math.sin(a), -0.2, -Math.cos(a)]), Hv = norm3([L[0], L[1], L[2] - 1]);
      for (let i = 0, N = E.S * E.S; i < N; i++) {
        if (E.COV[i] <= 0) continue;
        const dx = E.DX[i], dy = E.DY[i], nz = E.NZ[i];
        E.LAM[i] = dx * L[0] + dy * L[1] + nz * L[2];
        E.SPEC[i] = Math.pow(Math.max(0, dx * Hv[0] + dy * Hv[1] + nz * Hv[2]), 40);
      }
      E.aDeg = aDeg;
    }
    function earthShade(E, off, off2, bri) {
      const d = E.img.data, W = E.W, N = E.S * E.S, land = E.land, cloud = E.cloud, city = E.city;
      for (let i = 0; i < N; i++) {
        const j = i * 4, cov = E.COV[i]; if (cov <= 0) { d[j + 3] = 0; continue; }
        const row = E.V[i] * W;
        let u = E.U[i] + off; u -= Math.floor(u / W) * W; const u0 = u | 0, fu = u - u0, u1 = u0 + 1 === W ? 0 : u0 + 1;
        const a = (row + u0) * 3, b = (row + u1) * 3;
        let r = land[a] + (land[b] - land[a]) * fu, g = land[a + 1] + (land[b + 1] - land[a + 1]) * fu, bl = land[a + 2] + (land[b + 2] - land[a + 2]) * fu;
        const sea = bl > r + 60;
        let uc = E.U[i] + off2; uc -= Math.floor(uc / W) * W; const c0 = uc | 0, fc = uc - c0, c1 = c0 + 1 === W ? 0 : c0 + 1;
        const ca = (cloud[row + c0] + (cloud[row + c1] - cloud[row + c0]) * fc) / 255 * 0.92;
        r += (246 - r) * ca; g += (249 - g) * ca; bl += (255 - bl) * ca;
        const lam = E.LAM[i];
        const k = lam > 0.3 ? 1 : lam > 0.13 ? 0.78 : lam > 0.02 ? 0.5 : 0.13;
        r *= k * bri; g *= k * bri; bl *= k * bri;
        if (k === 0.5) { r += 16 * bri; g += 3 * bri; }
        if (k < 0.2) { const c = city[row + u0] * (1 - ca); if (c) { r += c * 0.95; g += c * 0.66; bl += c * 0.28; } }
        if (sea && k > 0.7 && ca < 0.4) { const s = E.SPEC[i]; if (s > 0.35) { const q = (26 + 40 * s) * bri; r += q; g += q; bl += q * 0.8; } }
        const rim = E.RIM[i], at = rim * rim * rim * Math.max(0, lam + 0.3) * 1.5 * bri;
        r += 80 * at; g += 140 * at; bl += 240 * at;
        d[j] = Math.min(r, 248); d[j + 1] = Math.min(g, 250); d[j + 2] = Math.min(bl, 252); d[j + 3] = 255 * cov;   // never pure white
      }
      E.cg.putImageData(E.img, 0, 0);
    }
    // where the clock puts the Earth: half-sunk behind the broad far mesa at 0:00, up to (0.79, 0.17)
    // at 10:00 on an ease-out arc (<= 0.35 px/s at 874x402); a 15% crescent waxing to a half disc
    function earthAt(F) {
      const s = F.s;
      return { x: 0.86 - 0.07 * s, y: 0.5 - 0.33 * (1 - Math.pow(1 - s, 1.5)), aDeg: Math.round(134 - 44 * s), lit: 0.15 + 0.35 * s, bri: Math.round((0.62 + 0.38 * smooth(s)) * 50) / 50 };
    }
    function drawEarth(ctx, cx, cy, R, t, rd, e, E0) {
      const halo = 0.35 + 0.65 * (E0.lit - 0.15) / 0.35;
      ctx.fillStyle = rgbaQ('#508cff', 0.05 * halo); disc(ctx, cx, cy, R * 1.8);
      ctx.fillStyle = rgbaQ('#64a0ff', 0.07 * halo); disc(ctx, cx, cy, R * 1.42);
      ctx.fillStyle = rgbaQ('#82b9ff', 0.1 * halo); disc(ctx, cx, cy, R * 1.15);
      if (!e.earth || e.earth.R !== R || e.earth.dpr !== e.dpr) e.earth = earthBuild(R, e.dpr);
      const E = e.earth, sp = rd ? 0.4 : 1;
      if (E.aDeg !== E0.aDeg) { earthLight(E, E0.aDeg); E.off = NaN; }
      // the map turns in quarter-texel steps: the same t always shades the same Earth, whatever frame
      // was drawn before it (a pure function of time), and it is re-shaded only when a step changes
      const q4 = (v) => (Math.round(v * 4) / 4) % E.W;
      const off = q4(fract(t * sp / 150) * E.W), off2 = q4(fract(t * sp / 110) * E.W);
      if (off !== E.off || off2 !== E.off2 || E0.bri !== E.bri) { earthShade(E, off, off2, E0.bri); E.off = off; E.off2 = off2; E.bri = E0.bri; }
      const s = E.S / E.dpr;
      ctx.drawImage(E.can, cx - s / 2, cy - s / 2, s, s);
      // the lit limb's thin atmosphere, round the sun side only
      const a = E0.aDeg * Math.PI / 180, span = Math.PI * 0.5 * (0.6 + 0.4 * Math.cos(a - Math.PI / 2));
      ctx.strokeStyle = rgbaQ('#96cdff', 0.7 * E0.bri); ctx.lineWidth = Math.max(1, R * 0.03);
      ctx.beginPath(); ctx.arc(cx, cy, R * 1.015, Math.PI * 1.04 - span, Math.PI * 1.04 + span); ctx.stroke();
    }

    // ---- the orbiter: every 90 s it crosses the left sky BELOW the HUD chip, coming toward us on a
    // 3-D line (growing with perspective) while it turns on its boom, and fades out before the boss
    // column. Retired once the mega's relay satellites own that sky.
    const ORBITER = (() => {
      const S = new Shape();
      S.box(-0.32, 0.32, -0.26, 0.26, -0.26, 0.26, ['#d9b25a', '#b8923c', '#c9a24a', '#8a6a28', '#c9a24a', '#a8842f']);
      S.box(-0.05, 0.05, -0.045, 0.045, -1.5, 1.5, '#8a8f9c');
      S.box(-0.42, 0.42, -0.025, 0.025, 0.42, 1.5, '#2b4c9e');
      S.box(-0.42, 0.42, -0.025, 0.025, -1.5, -0.42, '#2b4c9e');
      S.box(0.32, 0.52, -0.09, 0.09, -0.09, 0.09, '#c3c7d2');
      return S.build();
    })();
    const SAT = (() => {
      const S = new Shape();
      S.box(-0.3, 0.3, -0.3, 0.3, -0.3, 0.3, ['#c9a24a', '#a8842f', '#d9b25a', '#8a6a28', '#b8923c', '#c9a24a']);
      S.box(-0.05, 0.05, -0.05, 0.05, -1.25, 1.25, '#8a8f9c');
      S.box(-0.38, 0.38, -0.025, 0.025, 0.38, 1.25, '#2b4c9e');
      S.box(-0.38, 0.38, -0.025, 0.025, -1.25, -0.38, '#2b4c9e');
      return S.build();
    })();
    const CRAWLER = (() => {
      const S = new Shape();
      S.box(-0.6, 0.6, 0.02, 0.22, -0.36, 0.36, '#2c2f3a');                                  // tracks
      S.box(-0.55, 0.5, -0.34, 0.04, -0.3, 0.3, ['#8b8f9c', '#5d6170', '#a3a8b5', '#4a4e5c', '#7b8090', '#6a6e7c']);   // ore bin
      S.box(0.18, 0.56, -0.62, -0.32, -0.22, 0.22, ['#c9a24a', '#a8842f', '#e1bb4d', '#7a5d1d', '#b8923c', '#c9a24a']); // cab
      return S.build();
    })();
    const PANEL = (() => {
      const cols = ['#3159b4', '#4a505e', '#9db4ea', '#20283c', '#3e5088', '#3e5088'];
      const S = new Shape(); S.box(-1, -0.05, -0.36, 0.36, -0.035, 0.035, cols); S.box(0.05, 1, -0.36, 0.36, -0.035, 0.035, cols);
      return S.build();
    })();
    const PROPLIGHT = { k: norm3([-0.8, -0.35, -0.35]), kc: [1.05, 1.02, 0.96], a: [0.16, 0.18, 0.27], steps: 3, spec: 0.85, seam: 0.5 };
    const DIMLIGHT = { k: norm3([-0.8, -0.35, -0.35]), kc: [0.8, 0.8, 0.78], a: [0.14, 0.16, 0.24], steps: 3, seam: 0.4 };
    function drawOrbiter(ctx, w, h, t, F) {
      const keep = 1 - (F.mega ? (F.fusion == null ? 1 : clamp01((F.fusion - 0.25) / 0.6)) : 0); if (keep <= 0) return;
      const per = 90, cross = 24, ph = ((t % per) + per) % per; if (ph > cross) return;
      const q0 = ph / cross, q = F.rd ? 0.4 + (q0 - 0.5) * 0.1 : q0;      // reduced motion: it fades in place
      const P = { F: h * 1.6, vx: w * 0.5, vy: h * 0.62 };
      const a = W3(P, -0.05 * w, 0.34 * h, 11), b = W3(P, 0.3 * w, 0.22 * h, 7.5);
      const pose = { x: lerp(a[0], b[0], q), y: lerp(a[1], b[1], q), z: lerp(a[2], b[2], q), s: h * 0.06, m: rot3(0.7 + t * 0.04, t * 0.3 * F.amb, 0.35) };
      const al = clamp01(q0 / 0.1) * clamp01((1 - q0) / 0.2) * 0.5 * keep; if (al <= 0.01) return;
      ctx.globalAlpha = al; drawMesh(ctx, ORBITER, pose, P, DIMLIGHT); ctx.globalAlpha = 1;
      if (ARENA_PROBE) ARENA_PROBE.push(['orbiter', proj(P, pose.x, pose.y, pose.z), pose.s * P.F / pose.z, al]);
    }
    // MEGA: six dormant relay satellites wake in a chain across the left sky (0.25 - 0.8 s), then stay
    // as a faint, steady constellation: the uplink the Orbital Drill comes from
    function satellites(ctx, w, h, t, F) {
      if (!F.mega) return;
      const fu = F.fusion == null ? 99 : F.fusion;
      for (let i = 0; i < 6; i++) {
        const q = i / 5, x = lerp(0.06, 0.3, q) * w, y = (lerp(0.36, 0.22, q) - 0.03 * Math.sin(q * Math.PI)) * h;
        const k = clamp01((fu - 0.25 - i * 0.1) / (F.rd ? 1.5 : 0.45)); if (k <= 0) continue;   // reduced: a slow fade, no swell
        const swell = k < 1 && !F.rd ? Math.sin(k * Math.PI) : 0;
        ctx.globalAlpha = 0.7 * k;
        drawMesh(ctx, SAT, { x: 0, y: 0, z: 0, s: h * 0.011, m: rot3(0.6 + i * 0.9, 0.3, 0.4 + t * 0.03 * F.amb + i) }, { ortho: true, cx: x, cy: y }, DIMLIGHT);
        ctx.globalAlpha = 1;
        glow(ctx, x, y, h * 0.014, '#a9c4ff', 0.16 + 0.22 * swell);
      }
    }
    // the ore crawler: a box-bodied hauler with two headlamps driving the ridge track between the
    // arrays and the garage, one way every 3 minutes, turning through 3/4 views on its bends
    function crawler(ctx, w, h, t, F, e) {
      if (F.quality < 2 || !e.road) return;
      const per = 180, dur = 72, n = Math.floor((t + 40) / per), ph = (t + 40) - n * per; if (ph > dur) return;
      const q0 = ph / dur, q = F.rd ? 0.5 + (q0 - 0.5) * 0.08 : q0, dir = n % 2 ? 1 : -1;
      const x01 = dir < 0 ? lerp(0.93, 0.705, q) : lerp(0.705, 0.93, q), wob = Math.sin(q * TAU * 1.5);
      const x = x01 * w, y = e.road(x01) - h * 0.0035 - wob * h * 0.002;
      const yaw = yawOf(dir, 0.45 * Math.cos(q * TAU * 1.5)), m = rot3(yaw, 0, 0);
      const al = clamp01(q0 / 0.06) * clamp01((1 - q0) / 0.06) * 0.95 * quiet(F, w, h, x, y);
      ctx.globalAlpha = al;
      drawMesh(ctx, CRAWLER, { x: 0, y: 0, z: 0, s: h * 0.009, m }, { ortho: true, cx: x, cy: y }, DIMLIGHT);
      const nose = mulv(m, 1, 0, 0);
      if (nose[2] < 0.3) for (const sd of [-1, 1]) { const p = mulv(m, 0.57, -0.45, sd * 0.15); ctx.fillStyle = '#ffe2a8'; ctx.fillRect(x + p[0] * h * 0.009 - 0.6, y + p[1] * h * 0.009 - 0.6, 1.4, 1.4); }
      ctx.globalAlpha = 1;
      if (ARENA_PROBE) ARENA_PROBE.push(['crawler', [x, y], h * 0.011, al]);
    }
    // the base dish: a paraboloid that pans in 3-D. Facing us we see its lit concave bowl and the feed
    // in front of it; turned away we see the convex back and the feed passes behind.
    function dish(ctx, mx, my, u, yaw, pitch, glintK) {
      const n = [Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];
      const R = u * 2.4, pv = [mx, my - u * 1.1], depth = R * 0.42;
      const rc = [pv[0] + n[0] * R * 0.2, pv[1] + n[1] * R * 0.2], vtx = [rc[0] - n[0] * depth, rc[1] - n[1] * depth];
      const feed = [rc[0] + n[0] * R * 0.8, rc[1] + n[1] * R * 0.8];
      const ang = Math.atan2(n[1], n[0]) + Math.PI / 2, mxv = [Math.cos(ang) * R, Math.sin(ang) * R];
      const facing = n[2] < 0, lw = Math.max(0.7, u * 0.14);
      ctx.strokeStyle = '#8a90a0'; ctx.lineWidth = Math.max(0.8, u * 0.22);
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(pv[0], pv[1]); ctx.stroke();
      const feedArt = () => {
        ctx.strokeStyle = '#a9afbd'; ctx.lineWidth = lw;
        ctx.beginPath(); for (const s of [-0.75, 0.75]) { ctx.moveTo(rc[0] + mxv[0] * s, rc[1] + mxv[1] * s); ctx.lineTo(feed[0], feed[1]); } ctx.stroke();
        ctx.fillStyle = '#d9dde6'; disc(ctx, feed[0], feed[1], u * 0.3);
        if (glintK > 0.01) glow(ctx, feed[0], feed[1], u * 1.4, '#e8eeff', 0.14 * glintK);
      };
      if (!facing) feedArt();
      const e1 = [rc[0] + mxv[0], rc[1] + mxv[1]], e2 = [rc[0] - mxv[0], rc[1] - mxv[1]];
      ctx.fillStyle = '#8f95a6'; ctx.beginPath(); ctx.moveTo(e1[0], e1[1]);
      ctx.quadraticCurveTo(e1[0] - n[0] * depth * 1.15, e1[1] - n[1] * depth * 1.15, vtx[0], vtx[1]);
      ctx.quadraticCurveTo(e2[0] - n[0] * depth * 1.15, e2[1] - n[1] * depth * 1.15, e2[0], e2[1]);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(40,44,58,0.45)'; ctx.beginPath(); ctx.moveTo(vtx[0], vtx[1]); ctx.quadraticCurveTo(e2[0] - n[0] * depth * 1.15, e2[1] - n[1] * depth * 1.15, e2[0], e2[1]); ctx.lineTo(rc[0], rc[1]); ctx.closePath(); ctx.fill();
      discEllipse(ctx, rc[0], rc[1], R, n);
      if (facing) {
        ctx.fillStyle = '#a3aab9'; ctx.fill();
        ctx.save(); ctx.clip(); ctx.fillStyle = '#d6dbe5'; ctx.fillRect(rc[0], rc[1] - R, R, R * 2); ctx.fillStyle = '#6a7182'; ctx.fillRect(rc[0] - R, rc[1] - R, R * 0.45, R * 2); ctx.restore();
        discEllipse(ctx, rc[0], rc[1], R, n); ctx.strokeStyle = '#4c5366'; ctx.lineWidth = lw; ctx.stroke();
        feedArt();
      } else { ctx.fillStyle = '#7d8394'; ctx.fill(); ctx.strokeStyle = '#c5cad6'; ctx.lineWidth = lw; ctx.stroke(); }
    }
    // the screen direction (dx, dy) as a dish normal, pointed a little toward us
    function aim(dx, dy) { const n = norm3([dx, dy, -0.5 * Math.hypot(dx, dy)]); return { yaw: Math.atan2(n[0], -n[2]), pitch: Math.asin(-n[1]) }; }
    const idleYaw = (t, F) => -0.4 + 1.9 * Math.sin(t * 0.09 * F.amb), idlePitch = (t, F) => 0.6 + 0.12 * Math.sin(t * 0.06 * F.amb + 1);
    function dishPose(t, F, mx, my, w, h) {
      let yaw = idleYaw(t, F), pitch = idlePitch(t, F);
      const B = aim(F.boss.x01 * w - mx, F.boss.y01 * h - my);
      // P2 and P3: the base is watching it, tracking the boss at <= 10 deg/s from where it was
      const track = (from) => { const dt = t - from; yaw = isFinite(from) ? seek(idleYaw(from, F), B.yaw, dt, 0.17) : B.yaw; pitch = isFinite(from) ? seek(idlePitch(from, F), B.pitch, dt, 0.17) : B.pitch; };
      if (F.phase >= 2) track(F.prev >= 2 ? -Infinity : F.phaseAt);
      if (F.mega && !F.rd) {                                   // the surge: it swings onto the boss with the arrays
        const k = F.fusion == null || F.fusion >= 6 ? 1 : smooth(clamp01((F.fusion - 4.4) / 1));
        yaw = lerp(yaw, B.yaw, k); pitch = lerp(pitch, B.pitch, k);
      }
      if (F.end && F.end.kind === 'defeat') {                    // the win: it turns to the Earth
        const E0 = earthAt(F), T = aim(E0.x * w - mx, E0.y * h - my), k = smooth(clamp01(F.end.age / 3));
        yaw = lerp(yaw, T.yaw, k); pitch = lerp(pitch, T.pitch, k);
      }
      return { yaw, pitch };
    }
    // the base's windows: one left on in P1; in P2 emergency power switches them on dim amber in a
    // cascade; every Driller downed turns one to full warm light for good (o.tally.minions, up to 9);
    // the win lights them all in a cascade, the escape puts them out one by one
    function windows(ctx, w, h, t, F, e) {
      const Wn = e.lunarWin; if (!Wn) return;
      const n = Math.min(9, F.tally.minions);
      let newest = null; for (const R of F.reacts) if (R.kind === 'minion') newest = R;
      for (let i = 0; i < Wn.length; i++) {
        const [x, y, ww, hh] = Wn[i];
        let warm = i === 4 ? 1 : 0, amber;
        if (F.phase >= 2) amber = F.prev >= 2 ? 1 : clamp01((t - F.phaseAt - 0.3 * i) / 0.4);
        else amber = F.prev >= 2 ? 1 - F.moodK : 0;
        if (i < n) warm = i === n - 1 && newest ? clamp01(newest.age / 0.8) : 1;
        if (F.end) {
          if (F.end.kind === 'defeat') { const k = clamp01((F.end.age - 0.15 * i) / 0.3); warm = Math.max(warm, k); }
          else { const k = 1 - clamp01((F.end.age - 0.4 * i) / 0.5); warm *= k; amber *= k; }
        }
        ctx.fillStyle = '#2a2f3c'; ctx.fillRect(x, y, ww, hh);
        if (amber > 0.01) { ctx.fillStyle = rgbaQ('#ff9f3a', 0.5 * amber); ctx.fillRect(x, y, ww, hh); }
        if (warm > 0.01) { ctx.fillStyle = rgbaQ('#ffc56a', warm); ctx.fillRect(x, y, ww, hh); glow(ctx, x + ww / 2, y + hh / 2, ww * 2.4, '#ffb84d', 0.12 * warm); }
      }
    }
    // the four solar arrays turn in 3-D: idle toward the low sun, stowed face-down in P3 (once, over
    // 3 s), swung round in unison to face the boss at the mega's surge (4.4 - 5.4 s)
    function arrays(ctx, w, h, t, F, e) {
      if (!e.arrays) return;
      let stow = F.phase === 3 ? (F.prev === 3 ? 1 : smooth(clamp01((t - F.phaseAt) / 3))) : F.prev === 3 ? 1 - F.moodK : 0;
      const sw = F.mega && !F.rd ? (F.fusion == null || F.fusion >= 6 ? 1 : smooth(clamp01((F.fusion - 4.4) / 1))) : 0;   // reduced: they stay put
      stow *= 1 - sw;
      for (const [px, py, bu, broken] of e.arrays) {
        const m = rot3(-0.9 * sw * (broken ? 0.3 : 1), broken ? 0.55 : -0.25 * (1 - stow), (broken ? 0.2 : 1.25 * stow));
        drawMesh(ctx, PANEL, { x: 0, y: 0, z: 0, s: bu * 1.8, m }, { ortho: true, cx: px, cy: py }, PROPLIGHT);
      }
    }
    // P2's amber beacon on the dish mast: a reflector turning at 0.2 rev/s; its cone sweeps round and
    // glows softly each time it faces us (0.2 Hz, never a blink)
    function beacon(ctx, w, h, t, F, e) {
      const k = F.mood([0, 1, 1]) * (F.end && F.end.kind === 'defeat' ? 1 - clamp01(F.end.age / 2) : 1); if (k < 0.01 || !e.mast) return;
      const [mx, my, u] = e.mast, ly = my - u * 0.4, th = TAU * 0.2 * t * F.amb;
      const sx = Math.cos(th), tz = Math.sin(th), L = h * 0.09 * Math.abs(sx) + u;
      beam(ctx, mx, ly, mx + sx * L, ly + h * 0.012, h * 0.03 * (1 - 0.6 * Math.abs(sx)) + 2, '#ffb050', 0.08 * k);
      ctx.fillStyle = '#ffb44a'; disc(ctx, mx, ly, u * 0.28);
      glow(ctx, mx, ly, u * 2.4, '#ffa040', k * (0.06 + 0.18 * Math.pow(Math.max(0, -tz), 3)));
    }
    // VOLLEY: three floodlights on the ridge swing their cones onto the boss (a backlight that lifts its
    // silhouette; alpha <= 0.08 at the root, ~0.02 at the boss); the WIN swings them up to the Earth
    function floods(ctx, w, h, t, F, e) {
      if (!e.flood) return;
      let V = null; for (const R of F.reacts) if (R.kind === 'volley' && R.x01 >= 0 && R.x01 <= 1) V = R;   // (P4) an extension's volley: extFloods
      const D = F.end && F.end.kind === 'defeat' ? F.end : null;
      if (!V && !D) return;
      const E0 = earthAt(F), bx = F.boss.x01 * w, by = F.boss.y01 * h, br = F.boss.r01 * h;
      for (const [fx, fy] of e.flood) {
        let a = 0, tx = bx, ty = by, sw = 1;
        if (V) { a = env(V, 0.4, 1.3); sw = F.rd ? 1 : smooth(clamp01(V.age / 0.6)); }
        if (D) { const k = smooth(clamp01((D.age - 0.3) / 1.4)); a = Math.max(a, k); tx = lerp(tx, E0.x * w, k); ty = lerp(ty, E0.y * h, k); sw = F.rd ? 1 : Math.max(sw, k); }
        if (a < 0.01) continue;
        // the cone swings from straight up (rest) onto its target through 3-D: mid-swing it points
        // toward us, so it shortens and its lamp glows
        const d0 = norm3([0, -1, 0.35]), d1 = norm3([tx - fx, ty - fy, -0.25 * Math.hypot(tx - fx, ty - fy)]);
        const d = norm3([lerp(d0[0], d1[0], sw), lerp(d0[1], d1[1], sw), lerp(d0[2], d1[2], sw) - 0.5 * Math.sin(sw * Math.PI)]);
        let L = Math.hypot(tx - fx, ty - fy) * Math.hypot(d[0], d[1]); const ux = d[0] / (Math.hypot(d[0], d[1]) || 1), uy = d[1] / (Math.hypot(d[0], d[1]) || 1);
        if (uy < -0.01 && fx + ux * L < w * 0.42) L = Math.min(L, (fy - h * 0.21) / -uy);      // never up into the HUD chip's box
        L = hudRay(fx, fy, ux, uy, L, (br * 0.55 + h * 0.02) / 2 + h * 0.01);                   // (P3) nor into the live HUD's (o.hud), wherever the camera is
        const ex = fx + ux * L, ey = fy + uy * L;
        a *= 0.25 + 0.75 * sw;                                                  // faint while it swings up and over
        beam(ctx, fx, fy, ex, ey, br * 0.55 + h * 0.02, '#dfe8ff', 0.065 * a, 0.55);
        glow(ctx, fx, fy, h * 0.016, '#e4ecff', a * (0.12 + 0.18 * Math.max(0, -d[2])));
      }
    }
    // dust: a moonquake sheds a thin curtain of grains off a far mesa flank on true low-gravity
    // parabolas (impact: the nearest flank outside the quiet zone, after a seismic delay; boss: one
    // flank each side); P3 slides slow veils off two flanks; the escape slumps dust off both
    function flankFor(F, w, h, x01, side) {
      let best = null, bd = 9;
      for (const f of FLANKS) {
        if (side && Math.sign(f[0] - F.boss.x01) !== side) continue;
        if (nearBoss(F, w, h, f[0] * w, f[1] * h) || inHud(f[0], f[1], 0.02)) continue;
        const d = Math.abs(f[0] - x01); if (d < bd) { bd = d; best = f; }
      }
      return best;
    }
    function curtain(ctx, w, h, f, age, seed, F) {
      if (age < 0 || age > 1.75) return;
      const fx = f[0] * w, fy = f[1] * h, span = h * 0.05, g = h * 0.06;
      if (F.rd || F.quality < 2) { glow(ctx, fx, fy + h * 0.012, h * 0.04, '#b8b0a0', 0.09 * clamp01(age / 0.4) * clamp01((1.75 - age) / 1.3)); return; }   // a flank brightening
      const fade = clamp01(age / 0.3) * clamp01((1.75 - age) / 0.8);
      ctx.fillStyle = '#c4bcac';
      for (let j = 0; j < 40; j++) {
        const h1 = hash(seed * 7.13 + j), h2 = hash(seed * 3.71 + j * 1.9), h3 = hash(seed + j * 5.3);
        const t0 = h3 * 0.5, a = age - t0; if (a < 0) continue;
        const x = fx + (h1 - 0.5) * span + f[2] * (2 + 7 * h2) * a, y = fy + h2 * h * 0.01 + (-(1 + 3 * h1)) * a + 0.5 * g * a * a;
        ctx.globalAlpha = 0.09 * fade * (1 - a / 1.75); ctx.fillRect(x, y, 1.2, 1.2);
      }
      ctx.globalAlpha = 1;
    }
    function veil(ctx, w, h, f, q, a) {
      if (!f || q < 0 || q > 1) return;
      const fx = f[0] * w, fy = f[1] * h;
      pool(ctx, fx + f[2] * h * 0.012 * q, fy + h * 0.05 * q, h * 0.035, h * 0.012, f[2] * 0.9, '#b8b0a0', a * Math.sin(Math.PI * q));
    }
    function dust(ctx, w, h, t, F) {
      let n = 0;
      if (F.phase === 3 || F.end) {
        const L = flankFor(F, w, h, 0.2, -1), Rt = flankFor(F, w, h, 0.86, 1);
        if (F.end && F.end.kind === 'escape') { const q = F.end.age / 6; veil(ctx, w, h, L, q, 0.1); veil(ctx, w, h, Rt, q, 0.1); n = 2; }
        else if (F.phase === 3) {
          const p = ((t - (isFinite(F.phaseAt) ? F.phaseAt : 0)) / 12) % 2, k = F.prev === 3 ? 1 : F.moodK;
          if (p < 0.667) { veil(ctx, w, h, L, p / 0.667, 0.08 * k); n = 1; } else if (p > 1 && p < 1.667) { veil(ctx, w, h, Rt, (p - 1) / 0.667, 0.08 * k); n = 1; }
        }
      }
      for (let i = F.reacts.length - 1; i >= 0 && n < 2; i--) {
        const R = F.reacts[i];
        if (R.kind === 'impact') {
          if (!(R.x01 >= 0 && R.x01 <= 1)) { n++; continue; }   // (P4) an extension's impact: the boulder rim answers it (rimDust), in this budget
          const f = flankFor(F, w, h, R.x01, 0); if (!f) continue;
          curtain(ctx, w, h, f, R.age - (0.15 + 0.5 * Math.abs(f[0] - R.x01)), R.seed, F); n++;
        } else if (R.kind === 'boss') {
          for (const sd of [-1, 1]) { const f = flankFor(F, w, h, F.boss.x01 + sd * 0.3, sd); if (f && n < 2) { curtain(ctx, w, h, f, R.age - 0.2, R.seed + sd, F); n++; } }
        }
      }
    }
    // how much blue earthshine fills the shadows: with the Earth's lit fraction, more in P3
    const earthshine = (F) => (0.05 + 0.2 * clamp01((earthAt(F).lit - 0.15) / 0.35)) * F.mood([1, 1, 1.3]);
    const BIG = (() => { const out = []; for (let i = 0; out.length < 9 && i < 400; i++) { const x = hash(i + 0.31), y = hash(i + 7.7) * 0.5; if (inHud(x, y, 0.03) || (x > 0.68 && y < 0.6)) continue; out.push([x, y, 0.0028 + hash(i + 3) * 0.0018, i]); } return out; })();   // point lights (<= 4 px)

    function animSky(ctx, w, h, t, o, e, dark, F) {
      // the mega exposes for the boss: the star field dims 15%
      if (F.megaK > 0) { ctx.fillStyle = rgbaQ('#020309', 0.15 * F.megaK); ctx.fillRect(0, 0, w, h * 0.7); }
      for (const [x, y, s, i] of BIG) {                                 // big stars breathe (<= 0.2 Hz), never flash
        if (HUDV && inHud(x, y, 0.03)) continue;                        // (P3) none under the live HUD (o.hud), wherever the camera is
        ctx.globalAlpha = (0.45 + 0.4 * Math.sin(t * 1.1 * F.amb + i * 2.1)) * (1 - 0.15 * F.megaK);
        glint(ctx, x * w, y * h, h * s, '#dfe6ff');
      }
      ctx.globalAlpha = 1;
      const E0 = earthAt(F);
      drawEarth(ctx, E0.x * w, E0.y * h, h * 0.13, t, F.rd, e, E0);
      if (ARENA_PROBE) ARENA_PROBE.push(['sig:earth', [E0.x * w, E0.y * h], h * 0.13 * 1.05, 1]);
      drawOrbiter(ctx, w, h, t, F);
      satellites(ctx, w, h, t, F);
    }
    function animFar(ctx, w, h, t, o, e, dark, F) {
      if (e.maskFar) { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = earthshine(F); blitBand(ctx, e.maskFar, w); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
      // the breathing lunar horizon glow (23 s and 37 s), thicker and warmer in P3
      if (!e.hzLive) { const g = ctx.createLinearGradient(0, h * 0.55, 0, h * 0.67); g.addColorStop(0, 'rgba(96,104,140,0)'); g.addColorStop(0.7, 'rgba(110,116,150,1)'); g.addColorStop(1, 'rgba(96,104,140,0.6)'); e.hzLive = g; }
      const br = (Math.sin(TAU * t * F.amb / 23) + Math.sin(TAU * t * F.amb / 37) + 2) / 4;
      ctx.fillStyle = e.hzLive; ctx.globalAlpha = (0.04 + 0.05 * br) * F.mood([1, 1, 1.15]); ctx.fillRect(0, h * 0.55, w, h * 0.12); ctx.globalAlpha = 1;
      dust(ctx, w, h, t, F);
    }
    function animNear(ctx, w, h, t, o, e, dark, F) {
      if (e.maskNear) { ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = earthshine(F) * 0.8; blitBand(ctx, e.maskNear, w); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; }
      windows(ctx, w, h, t, F, e);
      arrays(ctx, w, h, t, F, e);
      crawler(ctx, w, h, t, F, e);
      if (e.mast) {
        const [mx, my, u] = e.mast, P = dishPose(t, F, mx, my, w, h);
        let W = null; for (const R of F.reacts) if (R.kind === 'weak') W = R;
        const gk = W ? env(W, 0.3, 0.8) : 0, nod = W && !F.rd ? 0.2 * gk : 0;
        dish(ctx, mx, my, u, P.yaw - nod, P.pitch - nod * 0.5, gk);
        const b = 0.5 + 0.5 * Math.sin(t * 1.25);                   // the red mast light (0.2 Hz), unchanged
        ctx.fillStyle = '#ff5348'; disc(ctx, mx, my + u * 2.6, u * 0.24);
        glow(ctx, mx, my + u * 2.6, u * 2, '#ff4a3d', 0.08 + 0.2 * b * b);
        beacon(ctx, w, h, t, F, e);
      }
      floods(ctx, w, h, t, F, e);
      extFloods(ctx, w, h, t, F, e);                                   // (P4) the extensions' volleys
      // P3: the key light drops ~10% over the far scene, so the orange boss stands out
      const p3 = F.mood([0, 0, 1]); if (p3 > 0.01) { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = rgbaQ('#c8ccdc', 0.55 * p3); ctx.fillRect(0, h * 0.38, w, h * 0.62); ctx.globalCompositeOperation = 'source-over'; }
    }

    // ---- THE EXTENSION (task P4; spec 3.7, arena-design-r3 section 1). Past each seam the regolith plain
    // carries on toward the crater's rim: the black sky and its stars, the very far crater wall, more far mesas,
    // the near ridge with more of the moonbase (habitat domes, a landing pad, solar arrays, floodlight masts),
    // the boulder rim, and the play plane's regolith over its basalt floor. Each world end closes with the
    // crater-rim cliff: the near ridge rises into the rim's wall and the boulder rim climbs toward it. The art
    // is baked into tiles; what the approved planes animate carries on live over the extension (the
    // earthshine in the shadows, the horizon glow, the P3 key-light drop, the base's windows and arrays). An
    // event in an extension is answered behind the lane it happened on (laneK): an impact sheds a dust
    // curtain off the boulder rim (the far mesas there all stand in the boss column of the frame's view), a
    // Driller downed warms the extension base's window nearest it, a volley swings the floodlight masts
    // nearest it toward the boss; in the frame the approved anchors answer, unchanged.
    //
    // where on a plane of camera depth k an event at play x01 q is seen from its own lane: from the camera
    // centred on it at z 1, held inside the world for a frame-wide view (WB_GEOM.clampCam's rule)
    const laneK = (q, k) => q - (clamp(q, WX0 + 0.5, WX1 - 0.5) - 0.5) * (1 - k);
    const NEARP = Object.freeze({ body: '#2d344a', lit: '#4a5474', shade: '#222838', rim: '#6c78a0' });   // paintNear's mesa colours
    // the mesas of the extensions: the approved ones that cross a seam (drawn whole) and the new far ones
    const FAR_X = [FAR[0], FAR[5], [-0.15, 0.075, 0.09], [-0.355, 0.1, 0.11], [1.135, 0.085, 0.1], [1.34, 0.07, 0.09]];
    const NEAR_X = [NEAR[0], NEAR[1], NEAR[NEAR.length - 1]];
    const overlaps = (pk, a, b) => pk.filter(([c, , wd]) => c + wd > a && c - wd < b);
    // the crater-rim cliff: the near ridge rises 0.22 frame heights over 0.07 of the frame past x01 -0.2 (and
    // 1.25, so the wall never stands in front of the rising Earth from a right-hand lane) to the rim's rough
    // crest, which runs on to the world's end; the boulder rim climbs 0.075 toward it over the outer part of
    // each extension
    const CLIFF_AT = [-0.2, 1.25];
    function cliffLift(x) {
      const d = x < 0.5 ? CLIFF_AT[0] - x : x - CLIFF_AT[1]; if (d <= 0) return 0;
      return 0.22 * smooth(clamp01(d / 0.07)) + (0.03 * (fbm(x * 9, 62) - 0.5) + 0.012 * (fbm(x * 38, 61) - 0.5)) * smooth(clamp01(d / 0.05));
    }
    const ridgeNearX = (x) => ridgeNear(x) - cliffLift(x);
    const midTop = (x) => (x >= 0 && x <= 1 ? ridgeMid(x) : ridgeMid(x) - 0.075 * smooth(clamp01(((x < 0 ? -x : x - 1) - 0.45) / 0.17)));
    // the extension's base (x01): floodlight masts, levelled pads, habitat domes [x01, radius in bu, windows],
    // a garage, solar-array posts and the landing pad with its lander
    const EXT_MASTS = [-0.035, -0.108, 1.025, 1.14];
    const EXT_PADS = [[-0.097, -0.047], [1.031, 1.137]];
    const EXT_DOMES = [[-0.062, 2.6, 2], [-0.084, 2.0, 1], [1.045, 3.0, 2], [1.075, 2.4, 1], [1.103, 2.8, 2]];
    const EXT_GARAGE = 1.117, EXT_LANDER = -0.135;
    const EXT_ARRAYS = [-0.166, -0.179, -0.192, 1.152, 1.165, 1.178, 1.2, 1.213, 1.226];
    const EXT_ANCHORS = Object.freeze(EXT_MASTS.map((x) => Object.freeze(['volley', x])).concat(EXT_DOMES.map((d) => Object.freeze(['minion', d[0]])), [Object.freeze(['minion', EXT_GARAGE]), Object.freeze(['impact', 'the boulder rim behind each lane'])]));
    // a mesa's earthshine mask (mesas' M: its shade flank and its summit crater less the crater's lit side),
    // added to a Path2D filled even-odd; the extensions' mesas never overlap one another
    function shadeOf(S, c, hg, wd, base, noise, nSeed, w, h) {
      const x1 = (c + wd) * w, yb = base * h + 2;
      const prof = (x) => { const d = Math.abs(x / w - c) / wd; const k = d < 0.3 ? 1 - 0.14 * (1 - d / 0.3) : 1 - smooth((d - 0.3) / 0.7); return (base - hg * k + (fbm(x / w * noise, nSeed) - 0.5) * 0.006 * k) * h; };
      const rimL = (c - 0.3 * wd) * w, rimR = (c + 0.3 * wd) * w, topY = prof(rimL), jag = rng(Math.round(c * 1e4));
      jag(); jag(); jag();                                     // the lit flank's three, as mesas() draws them first
      const sr = []; for (let q = 0; q <= 4; q++) sr.push(lerp(rimR, rimR + wd * w * 0.3, q / 4) + (q && q < 4 ? (jag() - 0.5) * wd * w * 0.08 : 0), lerp(prof(rimR), yb, q / 4));
      S.moveTo(sr[0], sr[1]); for (let i = 2; i < sr.length; i += 2) S.lineTo(sr[i], sr[i + 1]);
      for (let x = x1; x >= rimR; x -= 2) S.lineTo(x, prof(x));
      S.closePath();
      const cw = (rimR - rimL) * 0.5, dip = hg * h * 0.14, cx = (rimL + rimR) / 2;
      S.moveTo(cx + cw * 0.92, topY + dip * 0.35); S.ellipse(cx, topY + dip * 0.35, cw * 0.92, Math.max(1, dip * 0.9), 0, 0, TAU); S.closePath();
      S.moveTo(cx + cw * 0.8, topY + dip * 0.4); S.ellipse(cx + cw * 0.35, topY + dip * 0.4, cw * 0.45, Math.max(0.8, dip * 0.5), 0, 0, TAU); S.closePath();
    }
    // a cliff's face (side -1: the left world end, its wall turned from the low sun, in shade; 1: the right
    // end, lit), drawn as a mesa's flank: from the crest corner a ragged line runs down to the ridge's foot
    // level, toward the foot on the shaded wall (as a shade flank) and into the rock on the lit one (as a lit
    // flank), and the wall's own profile closes it
    function cliffFace(S, w, h, side) {
      const xf = CLIFF_AT[side < 0 ? 0 : 1] * w, xc = xf + side * 0.07 * w, yb = 0.662 * h + 2, top = (x) => ridgeNearX(x / w) * h, jag = rng(side < 0 ? 4711 : 4712);
      const reach = (side < 0 ? 0.43 : 0.26) * 0.07 * w, yc = top(xc);
      S.moveTo(xc, yc);
      for (let q = 1; q <= 4; q++) S.lineTo(xc + reach * q / 4 + (q < 4 ? (jag() - 0.5) * 0.006 * w : 0), lerp(yc, yb, q / 4));
      S.lineTo(xf, yb);
      for (let x = xf; side < 0 ? x >= xc : x <= xc; x += side * 2) S.lineTo(x, top(x));
      S.closePath();
    }
    // the extension's geometry for one cache (frame px): the masts (the approved three and the new four), the
    // windows, the array posts, the pads, the earthshine masks
    function lunarExt(e, w, h) {
      if (e.lunarX) return e.lunarX;
      const bu = h * 0.011, du = h * 0.0088, by = (x01) => ridgeNearX(x01) * h + bu * 0.6;
      const X = { bu, du, by, padAt: null, masts: [], win: [], arrays: [], pads: [], farShade: new Path2D(), nearShade: new Path2D() };
      for (const [fx, fy] of e.flood || []) X.masts.push({ x: fx, y: fy, x01: fx / w, ext: false });
      for (const x01 of EXT_MASTS) { const fb = by(x01), fh = bu * (x01 > 0.5 ? 6.5 : 5.5); X.masts.push({ x: w * x01, y: fb - fh - bu * 0.2, x01, ext: true, fb, fh }); }
      for (const [a, b] of EXT_PADS) X.pads.push([a, b, Math.min(by(a + 0.004), by((a + b) / 2), by(b - 0.004))]);
      const padAt = X.padAt = (x01) => { for (const P of X.pads) if (x01 >= P[0] && x01 <= P[1]) return P[2]; return by(x01); };   // where a building stands
      const winAt = (x, y) => X.win.push([x - du * 0.32, y, du * 0.64, du * 0.42, x / w]);
      for (const [dx, dr, nw] of EXT_DOMES) { const cx = w * dx, R = bu * dr, cy0 = padAt(dx); for (let q = 0; q < nw; q++) winAt(cx + (nw === 1 ? 0 : (q - 0.5) * R * 0.7), cy0 - R * 0.34); }
      { const x0 = w * EXT_GARAGE, gw = bu * 3.4, gh = bu * 1.9, yb = padAt(EXT_GARAGE); winAt(x0 + gw * 0.82, yb - gh * 0.62); }
      for (const x01 of EXT_ARRAYS) X.arrays.push([w * x01, by(x01) - bu * 3.0, bu]);
      for (const [c, hg, wd] of FAR_X) shadeOf(X.farShade, c, hg, wd, 0.615, 24, 21, w, h);
      for (const [c, hg, wd] of NEAR_X) shadeOf(X.nearShade, c, hg, wd, 0.662, 30, 31, w, h);
      cliffFace(X.nearShade, w, h, -1);                        // the left end's face is in shade: earthshine fills it
      e.lunarX = X;
      return X;
    }
    // the approved dome (paintNear), on its pad
    function domeArt(g, cx, cy0, R, bu, du) {
      g.fillStyle = 'rgba(10,12,22,0.4)'; g.beginPath(); g.ellipse(cx + R * 1.3, cy0 + bu * 0.1, R * 1.7, bu * 0.5, 0, 0, TAU); g.fill();
      const dg = g.createRadialGradient(cx - R * 0.45, cy0 - R * 0.55, R * 0.05, cx, cy0, R * 1.05);
      dg.addColorStop(0, '#c6ccdb'); dg.addColorStop(0.45, '#8a92a8'); dg.addColorStop(1, '#4f566a');
      g.fillStyle = dg; g.beginPath(); g.arc(cx, cy0, R, Math.PI, TAU); g.closePath(); g.fill();
      g.strokeStyle = '#4c5366'; g.lineWidth = Math.max(0.7, du * 0.16);
      for (const k of [0.35, 0.7]) { g.beginPath(); g.ellipse(cx, cy0, R * k, R, 0, Math.PI, TAU); g.stroke(); }
      g.beginPath(); g.moveTo(cx - R, cy0 - R * 0.45); g.quadraticCurveTo(cx, cy0 - R * 0.62, cx + R, cy0 - R * 0.45); g.stroke();
      g.fillStyle = '#3d4354'; g.fillRect(cx - R * 1.05, cy0 - du * 0.5, R * 2.1, du * 0.5);
    }
    // the approved floodlight mast (paintNear)
    function mastArt(g, fx, fb, fh, bu, du) {
      g.strokeStyle = '#5c6274'; g.lineWidth = Math.max(0.8, du * 0.3);
      g.beginPath(); g.moveTo(fx - bu * 0.5, fb); g.lineTo(fx, fb - fh); g.lineTo(fx + bu * 0.5, fb); g.stroke();
      g.lineWidth = Math.max(0.5, du * 0.12); for (let k = 1; k < 4; k++) { const yy = fb - fh * k / 4, sp = bu * 0.5 * (1 - k / 4); g.beginPath(); g.moveTo(fx - sp, yy); g.lineTo(fx + sp, yy); g.stroke(); }
      g.fillStyle = '#8d93a4'; g.fillRect(fx - bu * 0.7, fb - fh - bu * 0.5, bu * 1.4, bu * 0.5);
      g.fillStyle = '#c9cdd8'; g.fillRect(fx - bu * 0.6, fb - fh - bu * 0.15, bu * 1.2, Math.max(1, bu * 0.15));
    }

    // the tiles. The sky: the approved bands, the Milky Way's band where it runs past the frame, and stars
    // placed by a hash of their cell (never a repeated picture), about as dense as the frame's
    function extSky(g, w, h, a, b) {
      const xa = a * w, xb = b * w, bh = h * 0.7 / SKY.length;
      for (let i = 0; i < SKY.length; i++) { g.fillStyle = SKY[i]; g.fillRect(xa, Math.floor(i * bh), xb - xa, Math.ceil(bh) + 1); }
      g.save(); g.translate(w * 0.36, h * 0.26); g.rotate(-0.42); g.scale(1, 0.16);
      const mw = g.createRadialGradient(0, 0, 0, 0, 0, w * 0.5);
      mw.addColorStop(0, 'rgba(150,140,210,0.16)'); mw.addColorStop(0.5, 'rgba(110,105,190,0.07)'); mw.addColorStop(1, 'rgba(90,90,170,0)');
      g.fillStyle = mw; g.fillRect(-w * 0.5, -w * 0.5, w, w); g.restore();
      const G = h * 0.05, i0 = Math.floor(xa / G) - 1, i1 = Math.ceil(xb / G), j1 = Math.floor(h * 0.62 / G);
      for (let j = 0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const r = hash(i * 12.9898 + j * 78.233 + 0.61); if (r >= 0.4) continue;
        const u = hash(r * 7919.1 + 3.7), v = hash(r * 6133.3 + 11.1), x = Math.round((i + u) * G), y = Math.round((j + v) * G);
        if (y > h * 0.62 || (x >= 0 && x < w)) continue;   // the frame keeps its own stars
        const z = hash(r * 4211.7 + 5.3);
        g.fillStyle = STAR_COL[(u * 997) & 3]; g.globalAlpha = 0.35 + 0.65 * hash(r * 3301.9 + 2.9);
        const s = z < 0.06 ? 2 : z < 0.3 ? 1.4 : 1; g.fillRect(x, y, s, s);
      }
      g.globalAlpha = 1;
    }
    // the very far crater wall's thin pale arc, carried on (paintVeryFar's own profile, on its 3 px grid)
    function extVeryFar(g, w, h, a, b) {
      const xa = Math.floor(a * w / 3) * 3 - 3, xb = b * w + 3;
      const top = (x) => (0.594 - 0.012 * Math.sin(Math.PI * x / w) + (fbm(x / w * 18, 91) - 0.5) * 0.004) * h;
      g.fillStyle = '#1b2035'; g.beginPath(); g.moveTo(xa, h * 0.68);
      for (let x = xa; x <= xb; x += 3) g.lineTo(x, top(x));
      g.lineTo(xb, h * 0.68); g.closePath(); g.fill();
      g.strokeStyle = '#2c3452'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = xa; x <= xb; x += 3) x > xa ? g.lineTo(x, top(x) + 0.5) : g.moveTo(x, top(x) + 0.5);
      g.stroke();
    }
    // the far crater-rim mesas carried on (paintFar's layers in its order; their earthshine is live)
    function extFar(g, w, h, a, b) {
      const xa = a * w, xb = b * w;
      // the translucent hazes stop at the seam (fa..fb): under the frame's own translucent haze the tile's
      // overlap would lay them twice, a faint line
      const fa = xb < w * 0.5 ? xa : Math.max(xa, w), fb = xb < w * 0.5 ? Math.min(xb, 0) : xb;
      const hg = g.createLinearGradient(0, h * 0.42, 0, h * 0.62);
      hg.addColorStop(0, 'rgba(70,80,120,0)'); hg.addColorStop(1, 'rgba(70,80,120,0.2)');
      g.fillStyle = hg; g.fillRect(fa, h * 0.42, fb - fa, h * 0.2);
      mesas(g, w, h, overlaps(FAR_X, a, b), 0.615, 24, 21, FARP, null);
      g.fillStyle = FARP.body; g.fillRect(xa, 0.615 * h, xb - xa, h * 0.4);
      const hz = g.createLinearGradient(0, h * 0.56, 0, h * 0.66);
      hz.addColorStop(0, 'rgba(60,70,105,0)'); hz.addColorStop(1, 'rgba(60,70,105,0.22)');
      g.fillStyle = hz; g.fillRect(fa, h * 0.56, fb - fa, h * 0.1);
    }
    // the near ridge: the mesas that cross a seam, the crater-rim cliff at each end, and more of the moonbase
    // (on the left a small habitat, a floodlight mast each side of it, the landing pad with a parked lander, a
    // row of arrays at the cliff's foot; on the right a second pad with three domes, a garage, two masts and
    // the arrays). The array panels and the windows are live (extAnimNear)
    function extNear(g, w, h, a, b, e) {
      const X = lunarExt(e, w, h), xa = a * w, xb = b * w, bu = X.bu, du = X.du, by = X.by;
      mesas(g, w, h, overlaps(NEAR_X, a, b), 0.662, 30, 31, NEARP, null);
      g.fillStyle = NEARP.body; g.fillRect(xa, 0.662 * h, xb - xa, h * 0.36);
      for (const side of [-1, 1]) {
        const xf = CLIFF_AT[side < 0 ? 0 : 1] * w, xc = xf + side * 0.07 * w, end = side < 0 ? xa - 2 : xb + 2;
        if (side < 0 ? xa > xf : xb < xf) continue;
        const top = (x) => ridgeNearX(x / w) * h, x0 = Math.round(xf), sgn = side, path = new Path2D();
        path.moveTo(x0, 0.662 * h + 2);
        for (let x = x0; sgn < 0 ? x >= end : x <= end; x += sgn * 2) path.lineTo(x, top(x));
        path.lineTo(end, h + 2); path.lineTo(x0, h + 2); path.closePath();
        g.fillStyle = NEARP.body; g.fill(path);
        g.beginPath(); cliffFace(g, w, h, side); g.fillStyle = side < 0 ? NEARP.shade : NEARP.lit; g.fill();
        // ledges across the rim's wall, every 0.03 of the frame down from the crest: a lit lip over a shadow line,
        // wavering and broken into lengths
        g.save(); g.clip(path);
        const cy = top(xc), lw = Math.max(1, h * 0.0022), x0l = Math.min(xf, end), x1l = Math.max(xf, end);
        g.lineWidth = lw;
        for (let k = 1; k <= 8; k++) {
          const yk = cy + k * h * 0.03; if (yk > 0.655 * h) break;
          const lit = new Path2D(), dk = new Path2D(); let pen = false;
          for (let x = x0l; x <= x1l; x += 4) {
            if (fbm(x / w * 11 + k * 7.7, 90 + k) < 0.42) { pen = false; continue; }
            const y = yk + (fbm(x / w * 26 + k * 3.1, 70 + k) - 0.5) * h * 0.018;
            if (pen) { lit.lineTo(x, y); dk.lineTo(x, y + lw * 1.4); } else { lit.moveTo(x, y); dk.moveTo(x, y + lw * 1.4); } pen = true;
          }
          g.strokeStyle = 'rgba(12,14,22,0.42)'; g.stroke(dk);
          g.strokeStyle = 'rgba(108,120,160,0.4)'; g.stroke(lit);
        }
        g.restore();
        g.strokeStyle = NEARP.rim; g.lineWidth = Math.max(1, h * 0.0025); g.beginPath();
        for (let x = Math.round(xc), f = true; sgn < 0 ? x >= end : x <= end; x += sgn * 2, f = false) f ? g.moveTo(x, top(x) + 0.5) : g.lineTo(x, top(x) + 0.5);
        g.stroke();
        for (let q = 0; q < 6; q++) {                                        // talus at the wall's foot
          const x01 = CLIFF_AT[side < 0 ? 0 : 1] - side * (0.004 + q * 0.006 + hash(q * 5.7 + side) * 0.004), s = h * (0.005 + hash(q * 2.3 + side) * 0.007);
          rock(g, x01 * w, by(x01) - bu * 0.4 + s * 0.3, s, 4800 + q + (side > 0 ? 10 : 0), '#a9aebb', '#6c7181', '#40444f');
        }
      }
      for (const [px, py] of X.arrays) {                                     // the array posts (the approved ones' art)
        g.strokeStyle = '#4a5064'; g.lineWidth = Math.max(1, du * 0.3); g.beginPath(); g.moveTo(px, py); g.lineTo(px, py + bu * 3.2); g.stroke();
        g.fillStyle = 'rgba(10,12,22,0.45)'; poly(g, [px, py + bu * 3.2, px + bu * 6, py + bu * 3.4, px + bu * 6.4, py + bu * 3.7, px, py + bu * 3.6]);
      }
      for (const [p0, p1, padY] of X.pads) {                                 // the levelled pads and the tube corridor on the right one
        g.fillStyle = '#353c53'; g.beginPath(); g.moveTo(w * (p0 - 0.004), padY + bu * 0.2);
        for (let x = p0; x <= p1; x += 0.004) g.lineTo(w * x, padY);
        for (let x = p1 + 0.004; x >= p0 - 0.008; x -= 0.004) g.lineTo(w * x, Math.max(padY, by(x)) + bu * 2.2);
        g.closePath(); g.fill();
        g.fillStyle = '#56607e'; g.fillRect(w * p0, padY - 1, w * (p1 - p0), Math.max(1, bu * 0.18));
        if (p0 > 0.5) {
          const c0 = p0 + 0.006, c1 = p1 - 0.022, cy = padY - bu * 1.1;
          g.fillStyle = '#4c5366'; g.fillRect(w * c0, cy - bu * 0.55, w * (c1 - c0), bu * 1.1);
          g.fillStyle = '#7a8296'; g.fillRect(w * c0, cy - bu * 0.55, w * (c1 - c0), bu * 0.3);
          g.fillStyle = '#353b4c'; for (let x = c0 + 0.012; x < c1; x += 0.016) g.fillRect(w * x, cy - bu * 0.55, Math.max(1, du * 0.25), bu * 1.1);
        }
      }
      const padAt = X.padAt;
      for (const [dx, dr] of EXT_DOMES) domeArt(g, w * dx, padAt(dx), bu * dr, bu, du);
      { const x0 = w * EXT_GARAGE, yb = padAt(EXT_GARAGE), gw = bu * 3.4, gh = bu * 1.9;   // the garage (the approved one's art)
        g.fillStyle = '#5b6276'; g.fillRect(x0, yb - gh, gw, gh); g.fillStyle = '#7d8599'; g.fillRect(x0, yb - gh, gw, bu * 0.3);
        g.fillStyle = '#2c303d'; g.fillRect(x0 + gw * 0.15, yb - gh * 0.72, gw * 0.5, gh * 0.72);
        g.fillStyle = '#3a3f4e'; for (let k = 1; k < 5; k++) g.fillRect(x0 + gw * 0.15, yb - gh * 0.72 + k * gh * 0.14, gw * 0.5, 1); }
      { const lx = w * EXT_LANDER, ly = by(EXT_LANDER), u = bu;               // the landing pad, its ring and lamps, and a lander on it
        g.fillStyle = '#353c53'; g.beginPath(); g.ellipse(lx, ly + u * 0.3, w * 0.024, u * 0.7, 0, 0, TAU); g.fill();
        g.strokeStyle = '#56607e'; g.lineWidth = Math.max(0.8, u * 0.16); g.beginPath(); g.ellipse(lx, ly + u * 0.3, w * 0.016, u * 0.45, 0, 0, TAU); g.stroke();
        g.fillStyle = '#9c8a5e'; for (const q of [-1, -0.45, 0.45, 1]) g.fillRect(lx + q * w * 0.022 - 0.6, ly + u * 0.3 + Math.sqrt(1 - Math.min(1, q * q * 0.83)) * u * 0.55 - 0.6, 1.4, 1.4);
        g.fillStyle = 'rgba(10,12,22,0.45)'; poly(g, [lx - u * 2.6, ly + u * 0.1, lx + u * 9, ly + u * 0.3, lx + u * 9, ly + u * 0.6, lx - u * 2.6, ly + u * 0.5]);
        g.strokeStyle = '#8c8f9c'; g.lineWidth = Math.max(0.8, u * 0.25);
        g.beginPath(); g.moveTo(lx - u * 1.6, ly - u * 2.2); g.lineTo(lx - u * 3, ly); g.moveTo(lx + u * 1.6, ly - u * 2.2); g.lineTo(lx + u * 3, ly); g.stroke();
        g.fillStyle = '#8c8f9c'; g.fillRect(lx - u * 3.5, ly - u * 0.25, u, u * 0.3); g.fillRect(lx + u * 2.5, ly - u * 0.25, u, u * 0.3);
        g.fillStyle = '#b8902f'; g.fillRect(lx - u * 2, ly - u * 3.6, u * 4, u * 1.8);
        g.fillStyle = '#e1bb4d'; g.fillRect(lx - u * 2, ly - u * 3.6, u * 4, u * 0.45);
        g.fillStyle = '#7a5d1d'; g.fillRect(lx + u * 0.7, ly - u * 3.6, u * 1.3, u * 1.8);
        g.fillStyle = '#8f96a8'; poly(g, [lx - u * 1.5, ly - u * 3.6, lx + u * 1.5, ly - u * 3.6, lx + u * 1.1, ly - u * 5.4, lx - u * 1.1, ly - u * 5.4]);   // the ascent stage
        g.fillStyle = '#5b6276'; poly(g, [lx + u * 0.3, ly - u * 3.6, lx + u * 1.5, ly - u * 3.6, lx + u * 1.1, ly - u * 5.4, lx + u * 0.2, ly - u * 5.4]);
        g.fillStyle = '#2a2f3c'; g.fillRect(lx - u * 0.8, ly - u * 4.9, u * 0.8, u * 0.6); }
      for (const M of X.masts) if (M.ext) mastArt(g, M.x, M.fb, M.fh, bu, du);
    }
    // the boulder rim carried on (paintMid's layers on its grids), climbing toward the cliff at each end; the
    // approved boulders that cross a seam drawn whole, then one of the extension's own per cell of their density
    function extMid(g, w, h, a, b) {
      const xa = Math.floor(a * w / 2) * 2 - 2, xb = b * w + 2, top = tab((x) => midTop(x / w) * h, xa - 64, xb + 64);
      g.fillStyle = '#3d4252'; g.beginPath(); g.moveTo(xa, h + 2);
      for (let x = xa; x <= xb; x += 2) g.lineTo(x, top(x));
      g.lineTo(xb, h + 2); g.closePath(); g.fill();
      for (let x = xa; x < xb; x += 1) {
        const s = top(x + 1.5) - top(x - 1.5);
        g.fillStyle = s < -0.15 ? '#7d8395' : s > 0.25 ? '#343847' : '#5c6273';
        g.fillRect(x, top(x), 1, h * 0.012);
      }
      const boulder = (x, s, seed) => {
        const y = top(x) + s * 0.3;
        g.fillStyle = 'rgba(14,16,26,0.55)'; poly(g, [x, y - s * 0.2, x + s * 7, y + s * 0.15, x + s * 7.5, y + s * 0.45, x, y + s * 0.5]);
        rock(g, x, y, s, seed, '#a9aebb', '#6c7181', '#40444f');
      };
      { const r = rng(611); for (let i = 0; i < 46; i++) { const x = r() * w, s = h * (0.004 + r() * 0.011); if (x + s * 7.5 >= xa && x - s * 1.5 <= xb && (x - s * 1.5 < 0 || x + s * 7.5 > w)) boulder(x, s, 700 + i); } }
      const cs = w / 46;
      for (let j = Math.floor(xa / cs) - 1; j <= Math.ceil(xb / cs); j++) {
        const x = (j + hash(j * 3.17 + 0.5)) * cs, s = h * (0.004 + hash(j * 7.31 + 1.7) * 0.011);
        if ((x + s * 1.5 >= 0 && x - s * 1.5 <= w) || x + s * 7.5 < xa || x - s * 1.5 > xb) continue;
        boulder(x, s, 9000 + j);
      }
      const hz = g.createLinearGradient(0, h * 0.66, 0, h * 0.8);
      hz.addColorStop(0, 'rgba(16,20,36,0.18)'); hz.addColorStop(1, 'rgba(16,20,36,0)');
      g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = hz; g.fillRect(xa, h * 0.66, xb - xa, h * 0.14); g.restore();
    }
    // the play plane past the frame: soil() and floorArt() carried over the widened ground, the approved
    // rocks and basalt columns that reach past a seam drawn whole (their own sequences, replayed), the
    // columns carried on past the right seam by the same sequence and past the left by hashes, the
    // extension's rocks by a hash of their cell, and two runs of rover tracks each side
    // a function of frame px x tabulated every px over [x0 - 8, x1 + 8] and read linearly (a tile's bake reads
    // the ground thousands of times; held at the table's ends beyond it)
    function tab(fn, x0, x1) {
      const s = Math.floor(x0) - 8, n = Math.ceil(x1) + 8 - s, T = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) T[k] = fn(s + k);
      return (x) => { const f = x - s, i = f <= 0 ? 0 : f >= n ? n - 1 : Math.floor(f), q = Math.min(1, Math.max(0, f - i)); return T[i] + (T[i + 1] - T[i]) * q; };
    }
    function extPlay(g, w, h, a, b, e, A) {
      const xa = Math.floor(a * w / 2) * 2 - 2, xb = b * w + 2, G = tab((x) => A.ground(x / w) * h, xa - 16, xb + 16), FL = tab((x) => A.floor(x / w) * h, xa - 16, xb + 16);
      const gyA = (x) => ground(x / w) * h, flA = (x) => floor(x / w) * h;   // the approved functions (where the approved sequences place things)
      g.save(); g.translate(xa, 0);
      strata(g, xb - xa, h, (x) => G(x + xa), () => h + 2, [[h * 0.007, '#c9ccd4'], [h * 0.034, '#9da1ac'], [h * 0.11, '#6f737e'], [Infinity, '#45484f']], 2);
      g.restore();
      for (let x = xa; x < xb; x += 1) {
        const s = G(x + 1.5) - G(x - 1.5);
        if (s > 0.25) { g.fillStyle = '#a3a7b2'; g.fillRect(x, G(x), 1, h * 0.03); }
        else if (s < -0.35) { g.fillStyle = '#e2e4ea'; g.fillRect(x, G(x), 1, h * 0.008); }
      }
      { const r = rng(77);
        for (let i = 0; i < 110; i++) {
          const x = r() * w, d = h * (0.045 + r() * 0.2), s = h * (0.0016 + r() * 0.004);
          if (gyA(x) + d + s > flA(x) - h * 0.01) continue;
          const col = r() < 0.5 ? '#5f636d' : '#787c87', rot = r() * 0.6 - 0.3;
          if (x + s * 1.5 < xa || x - s * 1.5 > xb) continue;
          g.fillStyle = col; g.beginPath(); g.ellipse(x, gyA(x) + d, s * 1.5, s, rot, 0, TAU); g.fill();
        } }
      const rc = w / 110;
      for (let j = Math.floor(xa / rc) - 1; j <= Math.ceil(xb / rc) + 1; j++) {
        const x = (j + hash(j * 1.731 + 0.2)) * rc, d = h * (0.045 + hash(j * 2.917 + 1.1) * 0.2), s = h * (0.0016 + hash(j * 3.413 + 2.3) * 0.004);
        if ((x >= -2 && x <= w + 2) || G(x) + d + s > FL(x) - h * 0.01) continue;
        g.fillStyle = hash(j * 5.21 + 3.9) < 0.5 ? '#5f636d' : '#787c87';
        g.beginPath(); g.ellipse(x, G(x) + d, s * 1.5, s, hash(j * 6.7 + 4.4) * 0.6 - 0.3, 0, TAU); g.fill();
      }
      g.fillStyle = 'rgba(120,124,136,0.65)';
      const st = h * 0.0056;
      for (const [r0, r1] of [[-0.95, -0.66], [-0.42, -0.17], [1.17, 1.43], [1.71, 2.02]]) {
        const x0 = Math.max(xa, r0 * w), x1 = Math.min(xb, r1 * w);
        for (let x = Math.ceil(x0 / st) * st; x < x1; x += st) g.fillRect(x, G(x) + h * 0.002, h * 0.0036, Math.max(1, h * 0.0016));
      }
      for (let x = xa; x < xb; x += 2) { const f = FL(x); g.fillStyle = 'rgba(20,22,30,0.32)'; g.fillRect(x, f - h * 0.014, 2, h * 0.014); g.fillStyle = 'rgba(20,22,30,0.25)'; g.fillRect(x, f - h * 0.006, 2, h * 0.006); }
      // floorArt: the basalt, its hexagonal columns, the hard lit edge on top
      bandFill(g, w, FL, () => h + 2, '#2a2d38', xa, xb, 2);
      g.save();
      g.beginPath(); g.moveTo(xa, h + 2); for (let x = xa; x <= xb; x += 2) g.lineTo(x, FL(x)); g.lineTo(xb, h + 2); g.closePath(); g.clip();
      const cw = h * 0.029;
      const column = (x, k, top, r) => {
        const lean = (r() - 0.5) * cw * 0.5, vis = x + cw + Math.abs(lean) + 2 >= xa && x - Math.abs(lean) - 2 <= xb;
        if (vis) {
          g.fillStyle = k % 2 ? '#2e3241' : '#262935';
          poly(g, [x, top - 2, x + cw, top - 2, x + cw + lean, h + 2, x + lean, h + 2]);
          g.fillStyle = '#33374a'; poly(g, [x, top - 2, x + cw * 0.22, top - 2, x + cw * 0.22 + lean, h + 2, x + lean, h + 2]);
          g.strokeStyle = '#1b1e27'; g.lineWidth = Math.max(1, h * 0.0016); g.beginPath(); g.moveTo(x, top); g.lineTo(x + lean, h + 2); g.stroke();
        }
        for (let yy = top + cw * (0.9 + r() * 0.6); yy < h; yy += cw * (1.1 + r() * 0.8)) {
          const dy = (r() - 0.5) * cw * 0.3;
          if (vis) { g.beginPath(); g.moveTo(x + lean * (yy - top) / h, yy); g.lineTo(x + cw + lean * (yy - top) / h, yy + dy); g.stroke(); }
        }
        if (r() < 0.5) { const sx = x + cw * (0.3 + r() * 0.4), sy = top + h * (0.02 + r() * 0.06); if (vis) { g.fillStyle = '#8fb06a'; g.fillRect(sx, sy, 1.5, 1.5); } }
      };
      if (xa < 0) {                                                          // past the left seam, by hashes, drawn left to right
        const L = []; let x = -cw;
        for (let j = 1; x > xa - cw * 1.5; j++) { x -= cw * (0.8 + hash(j * 4.13 + 0.7) * 0.4); L.push(x); }
        for (let q = L.length - 1; q >= 0; q--) column(L[q], -(q + 1), FL(L[q]), rng(9100 + q));
      }
      { const r = rng(919); let x = -cw, k = 0;
        for (; x < w + cw; x += cw * (0.8 + r() * 0.4), k++) column(x, k, flA(clamp(x, 0, w)), r);
        if (xb > w) for (; x < xb + cw; x += cw * (0.8 + r() * 0.4), k++) column(x, k, FL(x), r); }
      g.restore();
      g.strokeStyle = '#7a8197'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + 0.5) : g.moveTo(x, FL(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(8,9,14,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + h * 0.004) : g.moveTo(x, FL(x) + h * 0.004);
      g.stroke();
    }

    // the live parts over the extension's visible span [a, b] (x01, past one seam)
    function extAnimSky(ctx, w, h, t, o, e, dark, F, a, b) {
      if (F.megaK > 0) { ctx.fillStyle = rgbaQ('#020309', 0.15 * F.megaK); ctx.fillRect(a * w, 0, (b - a) * w, h * 0.7); }   // the mega's 15% dimmer stars
    }
    function extAnimFar(ctx, w, h, t, o, e, dark, F, a, b) {
      const X = lunarExt(e, w, h), xa = a * w, xb = b * w;
      ctx.save(); ctx.beginPath(); ctx.rect(xa, h * 0.38, xb - xa, h * 0.62); ctx.clip();
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = earthshine(F); ctx.fillStyle = '#3c64b4'; ctx.fill(X.farShade, 'evenodd');
      ctx.restore();
      if (e.hzLive) {
        const br = (Math.sin(TAU * t * F.amb / 23) + Math.sin(TAU * t * F.amb / 37) + 2) / 4;
        ctx.fillStyle = e.hzLive; ctx.globalAlpha = (0.04 + 0.05 * br) * F.mood([1, 1, 1.15]); ctx.fillRect(xa, h * 0.55, xb - xa, h * 0.12); ctx.globalAlpha = 1;
      }
    }
    function extAnimNear(ctx, w, h, t, o, e, dark, F, a, b) {
      const X = lunarExt(e, w, h), xa = a * w, xb = b * w;
      ctx.save(); ctx.beginPath(); ctx.rect(xa, h * 0.38, xb - xa, h * 0.64); ctx.clip();
      ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = earthshine(F) * 0.8; ctx.fillStyle = '#3c64b4'; ctx.fill(X.nearShade, 'evenodd');
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      extWindows(ctx, w, h, t, F, X, xa, xb);
      extArrays(ctx, w, h, t, F, X, xa, xb);
      const p3 = F.mood([0, 0, 1]); if (p3 > 0.01) { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = rgbaQ('#c8ccdc', 0.55 * p3); ctx.fillRect(xa, h * 0.38, xb - xa, h * 0.62); }
      ctx.restore();
    }
    // the extension base's window nearest the ridge spot behind an event at q
    function winFor(X, q) {
      const p = laneK(q, 0.2); let best = -1, bd = Infinity;
      for (let j = 0; j < X.win.length; j++) { const d = Math.abs(X.win[j][4] - p); if (d < bd) { bd = d; best = j; } }
      return best;
    }
    // the extension base's windows, as the approved ones (windows) after them in every cascade: dark in P1,
    // dim amber on emergency power in P2 and P3; a Driller downed in an extension warms the window nearest it
    // for its reaction; the win lights them, the escape puts them out
    function extWindows(ctx, w, h, t, F, X, xa, xb) {
      const Wn = X.win;
      for (let j = 0; j < Wn.length; j++) {
        const [x, y, ww, hh] = Wn[j]; if (x + ww * 3 < xa || x - ww * 2 > xb) continue;
        const i = 9 + j;
        let warm = 0, amber;
        if (F.phase >= 2) amber = F.prev >= 2 ? 1 : clamp01((t - F.phaseAt - 0.3 * i) / 0.4);
        else amber = F.prev >= 2 ? 1 - F.moodK : 0;
        for (const R of F.reacts) if (R.kind === 'minion' && !(R.x01 >= 0 && R.x01 <= 1) && winFor(X, R.x01) === j) warm = Math.max(warm, env(R, 0.4, 1));
        if (warm > 0 && hudHit(x + ww / 2, y + hh / 2, ww * 2.4, 0.01)) warm = 0;   // never under the live HUD (o.hud)
        if (F.end) {
          if (F.end.kind === 'defeat') { const k = clamp01((F.end.age - 0.15 * i) / 0.3); warm = Math.max(warm, k); }
          else { const k = 1 - clamp01((F.end.age - 0.4 * i) / 0.5); warm *= k; amber *= k; }
        }
        ctx.fillStyle = '#2a2f3c'; ctx.fillRect(x, y, ww, hh);
        if (amber > 0.01) { ctx.fillStyle = rgbaQ('#ff9f3a', 0.5 * amber); ctx.fillRect(x, y, ww, hh); }
        if (warm > 0.01) { ctx.fillStyle = rgbaQ('#ffc56a', warm); ctx.fillRect(x, y, ww, hh); glow(ctx, x + ww / 2, y + hh / 2, ww * 2.4, '#ffb84d', 0.12 * warm); }
      }
    }
    // the extension's array panels, turning in 3-D with the approved ones (arrays): stowed in P3, swung round
    // in unison at the mega's surge
    function extArrays(ctx, w, h, t, F, X, xa, xb) {
      let stow = F.phase === 3 ? (F.prev === 3 ? 1 : smooth(clamp01((t - F.phaseAt) / 3))) : F.prev === 3 ? 1 - F.moodK : 0;
      const sw = F.mega && !F.rd ? (F.fusion == null || F.fusion >= 6 ? 1 : smooth(clamp01((F.fusion - 4.4) / 1))) : 0;
      stow *= 1 - sw;
      const m = rot3(-0.9 * sw, -0.25 * (1 - stow), 1.25 * stow);
      for (const [px, py, bu] of X.arrays) { if (px + bu * 4 < xa || px - bu * 4 > xb) continue; drawMesh(ctx, PANEL, { x: 0, y: 0, z: 0, s: bu * 1.8, m }, { ortho: true, cx: px, cy: py }, PROPLIGHT); }
    }
    // an extension's volley: the floodlight masts nearest the ridge spot behind its lane (up to three within
    // 0.45 of it, the approved three among them) swing their cones toward the boss as the approved ones do,
    // reaching 0.3 of the frame and fading out. The win is the approved three's alone (floods: "the three
    // floodlights swing up to the Earth"), so the extension's masts never light the frame's own finale
    function extFloods(ctx, w, h, t, F, e) {
      if (!e.flood) return;
      let V = null; for (const R of F.reacts) if (R.kind === 'volley' && !(R.x01 >= 0 && R.x01 <= 1)) V = R;
      if (!V) return;
      const X = lunarExt(e, w, h), bx = F.boss.x01 * w, by = F.boss.y01 * h, br = F.boss.r01 * h, win = !!(F.end && F.end.kind === 'defeat');
      const p = laneK(V.x01, 0.2), pick = X.masts.filter((M) => Math.abs(M.x01 - p) <= 0.45).sort((P, Q) => Math.abs(P.x01 - p) - Math.abs(Q.x01 - p)).slice(0, 3);
      for (const M of pick) {
        if (win && !M.ext) continue;                             // the approved three are the win's (floods)
        const sw = F.rd ? 1 : smooth(clamp01(V.age / 0.6)), a = env(V, 0.4, 1.3) * (0.25 + 0.75 * sw), tx = bx, ty = by, fx = M.x, fy = M.y;   // faint while it swings up and over
        if (a < 0.01) continue;
        const d0 = norm3([0, -1, 0.35]), d1 = norm3([tx - fx, ty - fy, -0.25 * Math.hypot(tx - fx, ty - fy)]);
        const d = norm3([lerp(d0[0], d1[0], sw), lerp(d0[1], d1[1], sw), lerp(d0[2], d1[2], sw) - 0.5 * Math.sin(sw * Math.PI)]);
        let L = Math.hypot(tx - fx, ty - fy) * Math.hypot(d[0], d[1]); const ux = d[0] / (Math.hypot(d[0], d[1]) || 1), uy = d[1] / (Math.hypot(d[0], d[1]) || 1);
        L = Math.min(L, 0.3 * w);
        if (uy < -0.01 && fx + ux * L < w * 0.42) L = Math.min(L, (fy - h * 0.21) / -uy);      // never up into the HUD chip's box
        L = hudRay(fx, fy, ux, uy, L, (br * 0.55 + h * 0.02) / 2 + h * 0.01);                   // nor into the live HUD's (o.hud)
        beam(ctx, fx, fy, fx + ux * L, fy + uy * L, br * 0.55 + h * 0.02, '#dfe8ff', 0.065 * a, 0.05);
        glow(ctx, fx, fy, h * 0.016, '#e4ecff', a * (0.12 + 0.18 * Math.max(0, -d[2])));
      }
    }
    // an extension's impact sheds its curtain off the boulder rim behind its lane, on the side away from the
    // boss; null where that spot is in the quiet zone or under the HUD
    function rimFlank(F, w, h, q) {
      const p = laneK(q, 0.45), y = midTop(p);
      if (nearBoss(F, w, h, p * w, y * h) || inHud(p, y, 0.02)) return null;
      return [p, y, q < 0.5 ? -1 : 1];
    }
    // how many of the 2 curtains dust() gives the P3 and escape veils this frame (its own rule, read again)
    function veilsN(F, t) {
      if (F.end && F.end.kind === 'escape') return 2;
      if (F.phase !== 3) return 0;
      const p = ((t - (isFinite(F.phaseAt) ? F.phaseAt : 0)) / 12) % 2;
      return p < 0.667 || (p > 1 && p < 1.667) ? 1 : 0;
    }
    // the boulder rim's live layer: the extensions' impacts, newest first, inside dust()'s budget of 2 curtains
    // (every impact and both sides of a Moon Slam count, as dust() counts them)
    function animMid(ctx, w, h, t, o, e, dark, F) {
      let n = veilsN(F, t);
      for (let i = F.reacts.length - 1; i >= 0 && n < 2; i--) {
        const R = F.reacts[i];
        if (R.kind === 'boss') { n += 2; continue; }
        if (R.kind !== 'impact') continue;
        n++;
        if (R.x01 >= 0 && R.x01 <= 1) continue;
        const f = rimFlank(F, w, h, R.x01); if (f) curtain(ctx, w, h, f, R.age - 0.15, R.seed, F);
      }
    }

    return makeArena({
      id: 'lunar', name: 'Lunar Rim', level: 1, word: 'NORMAL', color: '#3ce88f', boss: 'CRATERMAW',
      mood: 'A dead grey plain under a black sky, with the Earth rising over the far crater wall and a small moonbase watching from the ridge.',
      twist: 'Low gravity. Shells fly on long, slow arcs at 42% of normal gravity, and blast debris hangs in the air before it drifts down.',
      twistTag: 'Low gravity',
      floorName: 'Basalt bedrock', floorTag: 'Basalt bedrock',
      floorText: 'Craters dig through the grey moon dust and stop at a layer of dark basalt columns that no shell can break.',
      signature: 'Earthrise. The Earth is the fight clock: it starts as a thin crescent half-hidden behind the far crater wall and climbs and waxes to a half Earth over the 10 minutes, too slowly to see move. Its blue earthshine fills the shadows more and more.',
      reactions: 'Phase 2 puts the base on emergency power (amber windows, a turning beacon) and its dish tracks the boss; every Driller downed brings one window back to full light. Phase 3 is a moonquake: the arrays stow and dust slides off the far mesas. Big impacts shake a thin dust curtain off a far mesa; a weak-spot volley swings three floodlights onto the boss. The mega wakes six relay satellites across the sky.',
      slots: [0.05, 0.125, 0.245, 0.32, 0.68, 0.755, 0.875, 0.95], bossX: 0.5, gravity: GRAVITY,
      debris: ['#d4d7de', '#9da1ac', '#6f737e', '#45484f'], dust: 'rgba(205,209,220,0.32)',
      light: LIGHT, shadow: 'rgba(6,8,16,0.62)', demo: [0.185, 0.815, 0.41],
    }, {
      ground, floor, floorParams: FLOOR_P,
      ext: { ground: EXT_GROUND, anchors: EXT_ANCHORS, above: { top: '#010207', stars: 1 }, bedrock: ['#2a2d38', '#262935', '#202330'], paintPlay: extPlay },
      planes: [
        { k: 0, box: [0, 0.7], paint: paintSky, anim: animSky, extPaint: extSky, extAnim: extAnimSky },
        { k: 0.03, box: [0.55, 0.7], paint: paintVeryFar, extPaint: extVeryFar },
        { k: 0.08, box: [0.38, 1], paint: paintFar, anim: animFar, extPaint: extFar, extAnim: extAnimFar },
        { k: 0.2, box: [0.4, 1], paint: paintNear, anim: animNear, extPaint: extNear, extAnim: extAnimNear },
        { k: 0.45, box: [0.6, 1], paint: paintMid, anim: animMid, extPaint: extMid },
      ],
      soil, floorArt, wall: ['#55596a', '#b4b8c4', '#80848f'], cap: 0.012, lightHi: '#eef0f6', lightLo: '#4a4e5e', scorch: '#1a1b20', behindK: 0.45,
      mood: (F) => { const es = earthshine(F); return { key: LIGHT, keyCol: mix('#f4f6ff', '#dcdfe8', F.mood([0, 0, 1])), rimCol: '#7e9ee0', amb: mix('#0c1020', '#22346a', clamp01(es / 0.3)) }; },
    });
  })();

  // =====================================================================================
  // 2. CRYSTAL GEODE  (L2 HARD, CRYSTAL SCORPION)
  // Inside a colossal geode. Nothing stands on the play floor or in the air over it: every crystal
  // grows from the cave's upper walls and roof, which are BACKGROUND (shells pass in front), and
  // none reaches down to the tank rows or behind the boss's plateau. Planes: the far back wall of
  // the cavity (k 0); the cave's rock shell, its walls and roof lined with glowing crystal, a crack
  // of daylight at the crown whose crystal lip splits a faint refraction fan (0.3; the Crystal
  // Scorpion climbs this outline, A.cave); the bare, glossy far floor of the cavity (0.55); the
  // clear crystal play floor over solid quartz (1). Light: the daylight shaft from the crown, cool
  // lilac, with violet and teal bounce from the crystal walls.
  // =====================================================================================
  const geode = (() => {
    const CAV = ['#0d0619', '#130922', '#1a0c2e', '#22103b', '#2b1548', '#341a55', '#3c1f5e'];
    const AME = { dark: '#4a2a8c', mid: '#7b4fd0', light: '#b58cff', edge: '#ead8ff', core: 'rgba(240,220,255,0.55)' };
    const TEA = { dark: '#18606e', mid: '#2aa9a6', light: '#7cefe0', edge: '#dcfffa', core: 'rgba(220,255,250,0.6)' };
    const ROS = { dark: '#6e2766', mid: '#b54b9f', light: '#ff9ade', edge: '#ffe0f4', core: 'rgba(255,225,245,0.55)' };
    const FAM = { ame: AME, tea: TEA, ros: ROS };
    const GLOWC = { ame: '#a46bff', tea: '#3ff0e0', ros: '#ff7ad8' };
    const far = (P, k, to) => { to = to || '#1c0d33'; return { dark: mix(P.dark, to, k), mid: mix(P.mid, to, k), light: mix(P.light, to, k), edge: mix(P.edge, to, k) }; };
    // ---- GROUND geode (.qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js: everything the
    // ground and the floor read lives in it or among the shared helpers that tool lifts; task P3) ----
    const GRAVITY = 1;
    // REVISION 2 scale: the crystal floor sits 0.02 h lower and the scorpion's plateau is 1.25x wider
    function ground(x) {
      const y = 0.77 + (fbm(x * 4.3 + 11, 41) - 0.5) * 0.04;
      return lerp(y, 0.695 + (fbm(x * 30, 4) - 0.5) * 0.006, plateau(x, 0.5, 0.078, 0.035));
    }
    const FLOOR_P = Object.freeze({ depth: 0.12, minDepth: 0.085, win: 0.05 });
    const floor = makeFloor(ground, FLOOR_P.depth, FLOOR_P.minDepth, FLOOR_P.win);
    // the extension's ground (x01 outside 0-1; task P5): the clear crystal floor carried on by the approved floor's
    // own noise (at both seams the approved ground is exactly that noise: the plateau's weight is 0 there). Over the
    // first 600 units past each seam it mirrors the approved floor's last 600 units, easing into the noise, so the
    // frame's edge and the extension's first pixels are mirror images and their thin agate lines rasterise alike on
    // both sides (carried on with the same slope instead, the GPU raster's quarter-row coverage steps fell on the
    // seam column; a crease of about 1 px over 0.05 of the frame, unseen). It has no bowl, step or ramp, so it is
    // level under every lane (spec 3.7); the galleries' crystal grows from their upper walls and roofs, never from it
    const EXT_NOISE = (x) => 0.77 + (fbm(x * 4.3 + 11, 41) - 0.5) * 0.04;
    const EXT_GROUND = (x) => { const d = x < 0 ? -x : x - 1; return lerp(EXT_NOISE(x < 0 ? d : 1 - d), EXT_NOISE(x), smooth(clamp01(d / 0.05))); };
    // ---- END GROUND geode ----
    const LIGHT = { x: -0.3, y: -0.954 };

    // ---- the cave outline: left wall foot -> up the wall -> across the roof -> down the right wall.
    // A squared arch (superellipse) with a little rock in it; resampled by arc length in the game's
    // 2.162:1 frame so s moves at an even pace along the rock.
    const AR = 2.162, FOOT = 0.665;
    const caveRaw = (s) => {
      const ph = Math.PI * (1 - s), c = Math.cos(ph), sn = Math.sin(ph);
      const j = (fbm(s * 23 + 3, 57) - 0.5) * 0.014 * Math.min(1, s * 12, (1 - s) * 12);
      return [0.5 + 0.415 * Math.sign(c) * Math.pow(Math.abs(c), 0.62) + j * Math.sign(c) * Math.abs(c) * 0.5,
        FOOT - 0.59 * Math.pow(Math.abs(sn), 0.62) - j * Math.abs(sn)];
    };
    const CAVE = (() => {
      const M = 1200, raw = [], cum = [0];
      for (let i = 0; i <= M; i++) raw.push(caveRaw(i / M));
      for (let i = 1; i <= M; i++) cum.push(cum[i - 1] + Math.hypot((raw[i][0] - raw[i - 1][0]) * AR, raw[i][1] - raw[i - 1][1]));
      const tot = cum[M], out = [];
      for (let j = 0, i = 0; j <= 120; j++) {
        const L = (j / 120) * tot; while (i < M - 1 && cum[i + 1] < L) i++;
        const q = clamp01((L - cum[i]) / (cum[i + 1] - cum[i] || 1));
        out.push([lerp(raw[i][0], raw[i + 1][0], q), lerp(raw[i][1], raw[i + 1][1], q)]);
      }
      const pt = (s) => { const f = clamp01(s) * 120, i = Math.min(119, Math.floor(f)), q = f - i; return [lerp(out[i][0], out[i + 1][0], q), lerp(out[i][1], out[i + 1][1], q)]; };
      const tan = (s, sx, sy) => { const a = pt(s - 0.006), b = pt(s + 0.006); const tx = (b[0] - a[0]) * sx, ty = (b[1] - a[1]) * sy, l = Math.hypot(tx, ty) || 1; return [tx / l, ty / l]; };
      // (P5) k is the cave's perspective depth; camK 1: its plane is drawn in the play-plane camera (spec 3.0), so
      // the dome and its galleries slide with the play floor and a boss on the walls never slides off them
      const cave = {
        k: 0.3, camK: 1, foot: FOOT, outline: out.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]),
        at(s) { const p = pt(s), t = tan(s, AR, 1); return { x01: p[0], y01: p[1], nx: -t[1], ny: t[0] }; },
        atPx(s, w, h) { const p = pt(s), t = tan(s, w, h); return { x: p[0] * w, y: p[1] * h, ang: Math.atan2(t[1], t[0]), nx: -t[1], ny: t[0] }; },
        roofY(x01) {
          if (x01 <= out[0][0]) return out[0][1]; if (x01 >= out[120][0]) return out[120][1];
          let lo = 0, hi = 120; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (out[m][0] <= x01) lo = m; else hi = m; }
          return lerp(out[lo][1], out[hi][1], clamp01((x01 - out[lo][0]) / (out[hi][0] - out[lo][0] || 1)));
        },
        wallX(side, y01) {
          const a = side < 0 ? 0 : 60, b = side < 0 ? 60 : 120;
          for (let i = a; i < b; i++) {
            const p = out[i], q = out[i + 1];
            if ((p[1] - y01) * (q[1] - y01) <= 0) return lerp(p[0], q[0], clamp01((y01 - p[1]) / (q[1] - p[1] || 1)));
          }
          return side < 0 ? out[0][0] : out[120][0];
        },
      };
      return Object.freeze(cave);
    })();
    // the outline in px for painting, and the rock shell around it (frame minus the arch)
    function outlinePath(g, w, h, inset) {
      g.beginPath();
      for (let i = 0; i <= 120; i++) {
        const p = CAVE.at(i / 120), x = p.x01 * w - p.nx * inset, y = p.y01 * h - p.ny * inset;
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
    }
    function cluster(g, x, y, s, P, seed, n, spread) {
      const r = rng(seed), items = [];
      for (let k = 0; k < n; k++) items.push({ a: (r() - 0.5) * (spread || 0.9), l: s * (0.45 + r() * 0.6), wd: s * (0.13 + r() * 0.1), dx: (r() - 0.5) * s * 0.35 });
      items.sort((A, B) => B.l - A.l);
      for (const it of items) prism(g, x + it.dx, y, it.wd, it.l, it.a, P);
    }

    // the far wall is the inside of a dome: posterized rings, brightest low in the middle where the
    // daylight lands, deepening toward the rim of the arch (the curve reads as depth, not stripes)
    function paintBack(g, w, h, e) {
      g.fillStyle = '#12081f'; g.fillRect(0, 0, w, h);
      const cx = w * 0.5, cy = h * 0.67, rings = ['#170a29', '#1d0d33', '#24103e', '#2c1449', '#351954', '#3e1e60', '#47236b'];
      for (let i = 0; i < rings.length; i++) {
        const k = 1 - i / rings.length;
        g.fillStyle = rings[i]; g.beginPath(); g.ellipse(cx, cy, w * 0.47 * k + w * 0.04, h * 0.66 * k + h * 0.05, 0, 0, TAU); g.fill();
      }
      // druzy quartz lining the dome: fine sparkle (0.8x), densest near the rim where the shell is thickest
      const r = rng(41);
      for (let i = 0; i < Math.round(w * h / 560); i++) {
        const a = r() * TAU, q = Math.sqrt(r()), x = cx + Math.cos(a) * w * 0.47 * q, y = cy - Math.abs(Math.sin(a)) * h * 0.62 * q;
        g.fillStyle = r() < 0.6 ? '#b58cff' : '#7cefe0'; g.globalAlpha = 0.08 + 0.2 * q * r(); g.fillRect(x, y, 0.8, 0.8);
      }
      g.globalAlpha = 1;
      e.glints = [];
      const rg = rng(57); for (let i = 0; i < 12; i++) e.glints.push([w * (0.2 + rg() * 0.6), h * (0.2 + rg() * 0.42)]);
    }
    // the far side of the chamber (k 0.12): a deeper second arch with small hazed crystal ribs (scale)
    function paintArch(g, w, h) {
      const sc = 0.84, pts = CAVE.outline.map(([x, y]) => [(0.5 + (x - 0.5) * sc) * w, (FOOT + (y - FOOT) * sc * 0.93) * h]);
      g.lineJoin = 'round';
      for (const [lw, col] of [[h * 0.05, 'rgba(22,9,40,0.5)'], [h * 0.02, 'rgba(44,21,80,0.5)'], [h * 0.005, 'rgba(96,60,160,0.4)']]) {
        g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke();
      }
      const r = rng(77);
      for (let i = 5; i < 116; i += 3 + Math.floor(r() * 4)) {
        const [x, y] = pts[i]; if (Math.abs(i - 60) < 7 || y > h * 0.4) continue;
        const p = CAVE.at(i / 120);
        prism(g, x, y, h * (0.005 + r() * 0.007), h * (0.012 + r() * 0.026), Math.atan2(p.nx, -p.ny) + (r() - 0.5) * 0.4, far(r() < 0.55 ? AME : r() < 0.5 ? TEA : ROS, 0.58 + r() * 0.2));
      }
    }
    // the crystal beds: nine (1.25x longer, set back), on the upper walls and the roof only; the ones
    // under the HUD chip stay static. [s on the outline, family, size]
    const BEDS = [[0.13, 'ros', 0.7], [0.19, 'ame', 1], [0.28, 'ame', 1], [0.355, 'tea', 1], [0.43, 'ros', 0.9], [0.57, 'ame', 0.9], [0.66, 'ros', 1], [0.78, 'tea', 1], [0.87, 'tea', 0.72]];
    // the rock shell and the crystal that lines it (walls and roof only)
    function paintCave(g, w, h, e) {
      g.save();
      g.beginPath(); g.rect(-w * 0.2, -h * 0.2, w * 1.4, h * 1.4);
      for (let i = 0; i <= 120; i++) { const p = CAVE.outline[i]; i ? g.lineTo(p[0] * w, p[1] * h) : g.moveTo(p[0] * w, p[1] * h); }
      g.lineTo(CAVE.outline[120][0] * w, h * 1.2); g.lineTo(CAVE.outline[0][0] * w, h * 1.2); g.closePath();
      g.fillStyle = '#12081f'; g.fill('evenodd'); g.clip('evenodd');
      for (const [ins, col, lw] of [[-h * 0.05, 'rgba(70,36,120,0.35)', h * 0.1], [-h * 0.022, 'rgba(96,52,160,0.5)', h * 0.044], [-h * 0.008, 'rgba(150,100,220,0.6)', h * 0.016]]) {
        outlinePath(g, w, h, ins); g.strokeStyle = col; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke();
      }
      for (const [ins, col] of [[-h * 0.075, 'rgba(40,20,70,0.6)'], [-h * 0.12, 'rgba(30,14,55,0.6)'], [-h * 0.17, 'rgba(24,10,44,0.7)']]) {
        outlinePath(g, w, h, ins); g.strokeStyle = col; g.lineWidth = Math.max(1, h * 0.006); g.stroke();
      }
      g.restore();
      e.beds = [];
      BEDS.forEach(([s, fam, k], i) => {
        const p = CAVE.atPx(s, w, h), base = Math.atan2(p.nx, -p.ny), sz = h * (0.07 + hash(i * 3.1 + 0.7) * 0.06) * 1.25 * k * k;
        const x = p.x - p.nx * h * 0.006, y = p.y - p.ny * h * 0.006, P = far(FAM[fam], 0.28 + (1 - k) * 0.8);
        g.save(); g.translate(x, y); g.rotate(base); cluster(g, 0, 0, sz, P, 900 + i, 6, k < 1 ? 0.75 : 1.1); g.restore();
        const gx = x + p.nx * sz * 0.5, gy = y + p.ny * sz * 0.5;
        const R = sz * 1.5, hud = (gx - R) / w < HUD.you.x1 + 0.01 && (gy - R) / h < HUD.you.y1 + 0.01 || (gx + R) / w > HUD.menu.x0 - 0.01 && (gy - R) / h < HUD.menu.y1 + 0.01;
        e.beds.push({ s, fam, x: gx, y: gy, r: R, hud, ang: Math.atan2(gy - CRACK_Y * h, gx - 0.49 * w) });   // a bed whose glow reaches a HUD box holds still
      });
      const r = rng(31);
      for (let s = 0.2; s < 0.8; s += 0.012 + r() * 0.018) {                // small stalactites between the beds
        if (Math.abs(s - 0.5) < 0.05) continue;
        const p = CAVE.atPx(s, w, h), P = far(r() < 0.6 ? AME : r() < 0.5 ? TEA : ROS, 0.35 + r() * 0.3);
        prism(g, p.x - p.nx * 2, p.y - p.ny * 2, h * (0.008 + r() * 0.013), h * (0.016 + r() * 0.04), Math.atan2(p.nx, -p.ny) + (r() - 0.5) * 0.3, P);
      }
      // the crack in the roof where daylight leaks in (1.2x wider), two hairline branches
      const top = CAVE.roofY(0.5) * h;
      glow(g, w * 0.49, top, h * 0.13, '#e8d2ff', 0.42);
      const fissure = (x0, y0, x1, y1, n, wMax, seed, zig) => {
        const q0 = rng(seed), A = [], B = [];
        for (let k = 0; k <= n; k++) {
          const q = k / n, x = lerp(x0, x1, q) + (k && k < n ? (q0() - 0.5) * (x1 - x0) * 0.06 : 0);
          const y = lerp(y0, y1, q) + (k && k < n ? (k % 2 ? 1 : -1) * zig * (0.6 + 0.4 * q0()) : 0);
          const wd = wMax * Math.pow(Math.sin(q * Math.PI), 0.7) * (0.55 + 0.45 * q0());
          A.push(x, y - wd * 0.5); B.push(x, y + wd * 0.5);
        }
        const pts = A.slice(); for (let k = B.length - 2; k >= 0; k -= 2) pts.push(B[k], B[k + 1]);
        return pts;
      };
      const cracks = [fissure(w * 0.437, top - h * 0.004, w * 0.545, top - h * 0.01, 8, h * 0.026, 61, h * 0.0035),
        fissure(w * 0.47, top - h * 0.008, w * 0.458, top - h * 0.044, 3, h * 0.008, 62, h * 0.002),
        fissure(w * 0.512, top - h * 0.009, w * 0.534, top - h * 0.04, 3, h * 0.007, 63, h * 0.002)];
      g.lineJoin = 'round';
      for (const C of cracks) { g.fillStyle = '#9a6ae0'; g.strokeStyle = '#9a6ae0'; g.lineWidth = Math.max(1.5, h * 0.007); poly(g, C); g.stroke(); }
      for (const C of cracks) { g.fillStyle = '#f2e2ff'; poly(g, C); }
      e.crack = [w * 0.49, top]; e.cracks = cracks;
    }
    // the far floor of the cavity: bare and glossy, hazier; the glowing walls reflect in it
    function paintFormations(g, w, h) {
      const fy = FOOT * h, xl = CAVE.outline[0][0] * w, xr = CAVE.outline[120][0] * w;
      const fl = g.createLinearGradient(0, fy - h * 0.03, 0, h);
      fl.addColorStop(0, 'rgba(58,28,104,0)'); fl.addColorStop(0.12, '#3a1c68'); fl.addColorStop(0.5, '#331860'); fl.addColorStop(1, '#2a1450');
      g.fillStyle = fl; g.fillRect(xl, fy - h * 0.03, xr - xl, h - fy + h * 0.03);
      const ao = g.createLinearGradient(xl, 0, xr, 0);
      ao.addColorStop(0, 'rgba(14,6,26,0.7)'); ao.addColorStop(0.12, 'rgba(14,6,26,0)'); ao.addColorStop(0.88, 'rgba(14,6,26,0)'); ao.addColorStop(1, 'rgba(14,6,26,0.7)');
      g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = ao; g.fillRect(xl, fy - h * 0.03, xr - xl, h); g.restore();
      for (const [x, c, a] of [[0.12, '#3ff0e0', 0.3], [0.3, '#ff7ad8', 0.26], [0.5, '#c9a2ff', 0.24], [0.7, '#ff7ad8', 0.26], [0.88, '#3ff0e0', 0.34]]) {
        g.save(); g.translate(x * w, fy + h * 0.035); g.scale(1, 0.32);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, h * 0.09); gr.addColorStop(0, rgba(c, a)); gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr; g.fillRect(-h * 0.09, -h * 0.09, h * 0.18, h * 0.18); g.restore();
      }
      hazeAtop(g, w, h * 0.25, h * 0.8, '#2a1448', 0.34, 0.12);
    }

    function soil(g, w, h, e, gy, under, fl) {
      strata(g, w, h, gy, under, [[h * 0.006, '#e9d6ff'], [h * 0.03, '#a77be6'], [h * 0.105, '#6a3daf'], [Infinity, '#2a1446']], 1);
      contour(g, w, gy, under, h * 0.036, '#7fe7dc', Math.max(1, h * 0.0026));
      contour(g, w, gy, under, h * 0.046, '#dcc8ff', Math.max(1, h * 0.0018));
      contour(g, w, gy, under, h * 0.059, '#49b9bd', Math.max(1, h * 0.0032));
      contour(g, w, gy, under, h * 0.072, '#8a5fd0', Math.max(1, h * 0.0018));
      contour(g, w, gy, under, h * 0.088, '#5fd0c8', Math.max(1, h * 0.0014));
      const r = rng(5);   // floor sparkles (0.8x): off-white, nothing in an arena reaches pure white
      for (let i = 0; i < 330; i++) { const x = r() * w; g.fillStyle = r() < 0.5 ? '#f4f6ff' : '#bff9f1'; g.globalAlpha = 0.5 + r() * 0.5; g.fillRect(x, gy(x) + r() * h * 0.01, 0.8, 0.8); }
      g.globalAlpha = 1;
      lightAtop(g, w * 0.5, h * 0.71, w * 0.3, h * 0.1, '#f2e6ff', 0.2);
      lightAtop(g, w * 0.1, h * 0.78, w * 0.12, h * 0.06, '#5ff3e6', 0.18);
      lightAtop(g, w * 0.9, h * 0.78, w * 0.12, h * 0.06, '#5ff3e6', 0.18);
      g.strokeStyle = 'rgba(250,246,255,0.55)'; g.lineWidth = 1; g.beginPath();
      for (let x = 0, pen = false; x <= w; x += 2) { const y = gy(x) + 0.6; if (Math.abs(x / w - 0.5) > 0.42) { pen = false; continue; } pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; }
      g.stroke();
      for (let x = 0; x < w; x += 2) { const f = fl(x); g.fillStyle = 'rgba(16,6,32,0.35)'; g.fillRect(x, f - h * 0.014, 2, h * 0.014); }
    }
    // the unbreakable floor: solid quartz, faceted (0.8x), lit from inside
    function floorArt(g, w, h, e, gy, under, fl) {
      bandFill(g, w, fl, () => h + 2, '#24164a');
      g.save();
      g.beginPath(); g.moveTo(0, h + 2); for (let x = 0; x <= w; x += 2) g.lineTo(x, fl(x)); g.lineTo(w, h + 2); g.closePath(); g.clip();
      const r = rng(333), cs = h * 0.068, cols = ['#2a1a55', '#24164a', '#2e1d5c', '#211f52', '#262a5c', '#1f1848'];
      for (let x = -cs; x < w + cs; x += cs * 0.9) for (let y = h * 0.62; y < h + cs; y += cs * 0.7) {
        const jx = (r() - 0.5) * cs * 0.5, jy = (r() - 0.5) * cs * 0.4;
        g.fillStyle = cols[(r() * cols.length) | 0];
        poly(g, [x + jx, y + jy, x + cs + jx * 0.5, y - cs * 0.3, x + cs * 1.3, y + cs * 0.5 + jy, x + cs * 0.4, y + cs * 0.9]);
      }
      const ig = g.createLinearGradient(0, h * 0.7, 0, h);
      ig.addColorStop(0, 'rgba(120,240,230,0.12)'); ig.addColorStop(1, 'rgba(40,20,90,0.3)');
      g.fillStyle = ig; g.fillRect(0, h * 0.6, w, h * 0.4);
      g.strokeStyle = 'rgba(160,240,235,0.22)'; g.lineWidth = 1;
      for (let i = 0; i < 50; i++) { const x = r() * w, y = fl(x) + h * (0.01 + r() * 0.08); g.beginPath(); g.moveTo(x, y); g.lineTo(x + h * (0.012 + r() * 0.024), y + h * (r() - 0.5) * 0.024); g.stroke(); }
      g.restore();
      g.strokeStyle = '#9fe9e0'; g.lineWidth = Math.max(1, h * 0.0024); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + 0.5) : g.moveTo(x, fl(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(10,30,40,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + h * 0.004) : g.moveTo(x, fl(x) + h * 0.004);
      g.stroke();
    }

    // ---- THE SUNWELL: a sundial on the fight clock. The crack is the gnomon: a real cone of daylight
    // falls from it onto the far side of the dome, and as the sun crosses the sky outside the pool
    // walks from the left wall's crystal (0:00) along the back of the chamber (noon, 5:00, a cool lilac
    // backlight behind the scorpion) to the teal crystal of the right wall (10:00). <= 0.25 deg/s, the
    // pool <= 1.5 px/s at 874x402. Rose-violet at dawn, lilac at noon (never gold behind the gold boss),
    // amber-rose at dusk; in the last minute the shaft thins to a thread.
    const CRACK_Y = CAVE.roofY(0.5);
    const PATH = [[0, 0.1, 0.43], [0.12, 0.14, 0.52], [0.3, 0.3, 0.6], [0.5, 0.5, 0.63], [0.7, 0.7, 0.6], [0.88, 0.86, 0.52], [1, 0.9, 0.43]];
    function sunAt(s) {
      s = clamp01(s); let i = 0; while (i < PATH.length - 2 && s > PATH[i + 1][0]) i++;
      const A = PATH[i], B = PATH[i + 1], q = clamp01((s - A[0]) / (B[0] - A[0]));
      const wall = 1 - smooth(clamp01((0.5 - Math.abs(s - 0.5) - 0.06) / 0.2));     // 1 on the walls, 0 on the back
      return { x: lerp(A[1], B[1], q), y: lerp(A[2], B[2], q), rootX: 0.49 + 0.09 * (0.5 - s), wall,
        col: s < 0.5 ? mix('#f0a6dc', '#c8b4ff', smooth(s / 0.5)) : mix('#c8b4ff', '#ffb894', smooth((s - 0.5) / 0.5)) };
    }
    // the sun the arena shows right now: the clock's, swung to the zenith for the mega's crowning and
    // eased back after it
    function sunState(F) {
      let s = F.s, k = 1, gold = 0, thread = 1 - 0.85 * smooth(clamp01((F.s - 0.9) / 0.1));
      if (F.mega && F.fusion != null) {
        const fu = F.fusion;
        if (fu < 6) {
          if (!F.rd) s = lerp(s, 0.5, smooth(clamp01(fu / 1.6)));          // reduced: no swing, only the light's colour and strength shift
          const plug = smooth(clamp01((fu - 2.8) / (F.rd ? 1.5 : 0.65))) * (1 - smooth(clamp01((fu - 4.4) / (F.rd ? 1.5 : 0.6))));
          thread *= F.rd ? 1 : 1 - 0.85 * plug; k *= 1 - 0.7 * plug;
          gold = smooth(clamp01((fu - 4.4) / (F.rd ? 1.5 : 0.6))) * (1 - smooth(clamp01((fu - 5.4) / 0.6)) * 0.6);
          if (fu >= 4.4) k *= 1.15;
        } else { if (!F.rd) s = lerp(0.5, s, smooth(clamp01((fu - 6) / 8))); gold = 0.4 * (1 - smooth(clamp01((fu - 6) / 3))); }
      }
      if (F.end && F.end.kind === 'escape') { const q = clamp01(F.end.age / 3); thread *= 1 - q; k *= 1 - q; }
      k *= F.mood([1, 0.45, 1]);                              // P2: a cloud passes over the crack outside
      const S = sunAt(s);
      S.k = k; S.thread = thread; S.gold = gold;
      S.col = mix(S.col, '#ffb27a', F.mood([0, 0, 0.35]));     // P3: the shaft returns warmer
      if (gold > 0) S.col = mix(S.col, '#ffd890', gold);
      if (F.end && F.end.kind === 'defeat') { const b = Math.sin(Math.PI * clamp01(F.end.age / 3)); S.col = mix(S.col, '#ffd890', b); S.k *= 1 + 0.3 * b; }
      return S;
    }
    const shaftAngle = (S, w, h) => Math.atan2((S.x - S.rootX) * w, (S.y - CRACK_Y) * h);
    function sunwell(ctx, w, h, t, F, e) {
      const S = sunState(F), rx = lerp(0.09, 0.04, S.wall) * w, ry = lerp(0.036, 0.075, S.wall) * h;
      const x0 = S.rootX * w, y0 = CRACK_Y * h + h * 0.004, x1 = S.x * w, y1 = S.y * h;
      const ang = S.wall > 0.5 ? Math.atan2(y1 - y0, x1 - x0) * 0.15 : 0;
      const a = 0.12 * Math.min(1, S.k), wd = 2 * rx * 0.9 * S.thread + h * 0.006;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      beam(ctx, x0, y0, x1, y1, wd, S.col, a * 0.6, 0.55);
      beam(ctx, x0, y0, x1, y1, wd * 0.4, S.col, a * 0.4, 0.55);
      pool(ctx, x1, y1, rx * (0.4 + 0.6 * S.thread), ry * (0.4 + 0.6 * S.thread), ang, S.col, a);
      if (F.quality >= 2 && S.thread > 0.3) {                       // caustic cells drifting in the pool (~2 px/s)
        for (let i = 0; i < 6; i++) {
          const u = fract(hash(i * 3.3) + t * F.amb * 0.012 * (0.6 + hash(i))), v = hash(i * 7.1) - 0.5;
          const cx = x1 + (u - 0.5) * rx * 1.4, cy = y1 + v * ry * 1.1 + Math.sin(t * 0.3 + i) * 1.5;
          glow(ctx, cx, cy, Math.min(rx, ry) * 0.35, S.col, 0.045 * S.k * Math.sin(Math.PI * u));
        }
      }
      // motes turning slowly inside the shaft only (none in reduced motion, none at quality 0)
      if (!F.rd && F.quality >= 1) {
        for (let i = 0; i < 10; i++) {
          const q = fract(hash(i * 2.3) + t * (0.01 + hash(i) * 0.008)), side = (hash(i * 1.9) - 0.5) * 0.8;
          const x = lerp(x0, x1, q) + side * wd * q + Math.sin(t * 0.4 + i) * 1.5, y = lerp(y0, y1, q);
          ctx.fillStyle = rgbaQ('#f4eaff', Math.sin(q * Math.PI) * 0.4 * S.k * S.thread * quiet(F, w, h, x, y)); ctx.fillRect(x, y, 1.3, 1.3);
        }
      }
      ctx.restore();
      return S;
    }
    // the fractures of P3 (gold hairlines growing from the crack across the dome, length by the boss's
    // health, baked per 5% step) and the stress glow
    function fractureTree() {
      const r = rng(2024), segs = [], tips = [[0.44, CRACK_Y, Math.PI * 0.95, 0], [0.545, CRACK_Y, 0.05, 0], [0.47, CRACK_Y - 0.04, -Math.PI * 0.6, 0], [0.53, CRACK_Y - 0.035, -Math.PI * 0.4, 0], [0.445, CRACK_Y + 0.01, Math.PI * 0.62, 0], [0.43, CRACK_Y + 0.02, Math.PI * 0.75, 0]];
      while (segs.length < 120 && tips.length) {
        const T = tips.shift(); let [x, y, a, d] = T;
        const L = 0.012 + r() * 0.012, na = a + (r() - 0.5) * 0.7, nx = x + Math.cos(na) * L / 2.162, ny = y + Math.sin(na) * L * 0.55 + 0.004;
        if (ny > CAVE.roofY(nx) + 0.16 || ny < CAVE.roofY(nx) + 0.004 || inHud(nx, ny, 0.02) || nx < 0.15 || nx > 0.85) continue;
        segs.push([x, y, nx, ny, d]); tips.push([nx, ny, na, d + 1]);
        if (r() < 0.32) tips.push([nx, ny, na + (r() < 0.5 ? 0.8 : -0.8), d + 1]);
      }
      return segs;
    }
    const FRACT = fractureTree();
    function fractures(ctx, w, h, F, e) {
      const L = Math.round(clamp01((0.33 - F.hp) / 0.33) * 20) / 20; if (L <= 0 || F.phase < 3) return;
      const key = w + 'x' + h + '@' + L;
      if (e.fracKey !== key) {
        if (!e.frac) e.frac = bandLayer(w, 0, h * 0.5, Math.min(2, e.dpr));
        const g = e.frac.g; g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, e.frac.c.width, e.frac.c.height); g.restore();
        g.strokeStyle = 'rgba(255,214,120,0.9)'; g.lineWidth = Math.max(0.7, h * 0.0016); g.lineCap = 'round'; g.beginPath();
        const n = Math.round(L * FRACT.length);
        for (let i = 0; i < n; i++) { const s = FRACT[i]; g.moveTo(s[0] * w, s[1] * h); g.lineTo(s[2] * w, s[3] * h); }
        g.stroke(); e.fracKey = key;
      }
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.55 * F.mood([0, 0, 1]); blitBand(ctx, e.frac, w); ctx.restore();
    }
    // the prism on the crack's lip: a hex crystal hanging on a thread, turning with the sun (180 deg
    // over the fight), so its refraction fan sweeps the dome like a slow lighthouse
    const PRISM = (() => {
      const S = new Shape(), V = [], F6 = [];
      for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; V.push([Math.cos(a) * 0.35, -0.5, Math.sin(a) * 0.35]); }
      for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; V.push([Math.cos(a) * 0.35, 0.45, Math.sin(a) * 0.35]); }
      V.push([0, 1.05, 0]);
      F6.push([5, 4, 3, 2, 1, 0]);
      for (let k = 0; k < 6; k++) { const k2 = (k + 1) % 6; F6.push([k, k2, 6 + k2, 6 + k]); F6.push([6 + k, 6 + k2, 12]); }
      S.part(V, F6, ['#cdb2ff', '#b58cff', '#9a6ae0', '#d9c4ff', '#8a5fd0', '#c9a2ff', '#a77be6', '#e2d2ff', '#7b4fd0', '#b58cff', '#cdb2ff', '#9a6ae0', '#d9c4ff']);
      return S.build();
    })();
    const PRISML = { k: norm3([-0.3, -0.9, -0.3]), kc: [0.62, 0.55, 0.7], a: [0.42, 0.36, 0.5], r: norm3([0.6, 0.2, -0.6]), rc: [50, 60, 80], steps: 3, spec: 0.6, seam: 0.4 };
    const FANC = ['#ff6b8a', '#ffb84d', '#ffe66b', '#6bffb0', '#6bd6ff', '#9a7bff'];
    function prismFan(ctx, w, h, t, F, e, S) {
      const px = 0.527 * w, py = CRACK_Y * h + h * 0.012;
      // (P5) a volley in a gallery (x01 outside 0-1) is answered by the gallery's own beds, not by the prism
      let W = null, V = null; for (const R of F.reacts) { if (R.kind === 'weak') W = R; if (R.kind === 'volley' && R.x01 >= 0 && R.x01 <= 1) V = R; }
      // (P3) hk: 1 without o.hud; under the live HUD (o.hud) the prism neither turns nor lights its fan for a
      // reaction, and its fan fades as it nears the HUD
      const hk = hudFade(px, py + h * 0.014, h * 0.03);
      const wk = (W ? env(W, 0.4, 1) : 0) * hk, vk = (V ? env(V, 0.4, 1) : 0) * hk;
      const turn = V && !F.rd ? Math.PI / 2 * smooth(clamp01(V.age / 1.2)) * hk : 0;
      const yaw = Math.PI * F.s + turn;
      ctx.strokeStyle = 'rgba(200,170,255,0.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, py - h * 0.012); ctx.lineTo(px, py - h * 0.004); ctx.stroke();
      drawMesh(ctx, PRISM, { x: 0, y: 0, z: 0, s: h * 0.016, m: rot3(yaw, 0, 0.18) }, { ortho: true, cx: px, cy: py }, PRISML);
      // the fan: from 155 deg (down-left) at dawn to 25 deg (down-right) at dusk; never into the HUD box
      const th = lerp(155, 25, F.s) * Math.PI / 180 + (turn ? 0.5 * Math.sin(turn) : 0), spread = 0.035 * (1 + (F.rd ? 0 : 1.2 * vk));
      const a = ((0.075 + 0.04 * Math.sin(t * 0.6 * F.amb)) * S.k + 0.045 * wk + (V ? 0.05 * vk * (1 - 0.5 * V.q) : 0)) * hk;
      const tx = px, ty = py + h * 0.028;
      if (hk <= 0.001) return;
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineWidth = Math.max(1, h * 0.006);
      for (let i = 0; i < FANC.length; i++) {
        const ai = Math.min(2.8, th + (i - 2.5) * spread), ca = Math.cos(ai), sa = Math.sin(ai);   // <= 160 deg: clear of the HUD chip
        let L = 0.15 * w; if (sa > 0.05) L = Math.min(L, (0.245 * h - ty) / sa);
        L = hudRay(tx, ty, ca, sa, L, h * 0.006);                       // (P3) nor into the live HUD (o.hud)
        const ex = tx + ca * L, ey = ty + sa * L;
        if (inHud(ex / w, ey / h, 0.005)) continue;
        ctx.strokeStyle = rgbaQ(FANC[i], Math.min(0.12, a)); ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(ex, ey); ctx.stroke();
      }
      ctx.restore();
    }
    // the beds glow from inside: their own breath (a wave round the outline every 40 s), the Sunwell
    // igniting the ones near its beam, the scorpion's footfall in P2, golden stress in P3, the mega's
    // re-ignition, and the reactions. Beds under the HUD chip hold still.
    const CIT = '#ffcf5a';
    function beds(ctx, w, h, t, F, e, S) {
      if (!e.beds) return;
      const beamA = Math.atan2((S.y - CRACK_Y) * h, (S.x - 0.49) * w), p2 = F.mood([0, 1, 0]), p3 = F.mood([0, 0, 1]);
      // the boss on the walls (P2): its nearest point on the outline
      let bs = -1;
      if (p2 > 0.01) { let bd = 1e9; const bx = F.boss.x01, by = F.boss.y01; for (let i = 0; i <= 120; i++) { const p = CAVE.outline[i], d = Math.hypot((p[0] - bx) * 2.162, p[1] - by); if (d < bd) { bd = d; bs = i / 120; } } if (bd > 0.25) bs = -1; }
      // reactions
      // (P5) the dome's beds answer the frame's events; an event in a gallery (x01 outside 0-1) is the gallery's (galBeds)
      let piezo = null, chord = null, mega = 0; const chimes = [];
      for (const R of F.reacts) { if (!(R.x01 >= 0 && R.x01 <= 1)) continue; if (R.kind === 'boss') piezo = R; else if (R.kind === 'volley') chord = R; else if (R.kind === 'impact' || R.kind === 'minion') chimes.push(R); }
      if (F.mega && F.fusion != null && F.fusion < 6) mega = F.fusion;
      for (const b of e.beds) b.hudNow = HUDV ? hudHit(b.x, b.y, b.r, 0.01) : b.hud;   // (P3) with o.hud, at its screen position this frame
      const chordBeds = chord ? e.beds.filter((b) => !b.hudNow && b.s > 0.36 && b.s < 0.8 && !nearBoss(F, w, h, b.x, b.y)).sort((a, b) => Math.abs(a.x / w - chord.x01) - Math.abs(b.x / w - chord.x01)).slice(0, 3) : [];
      const chimeBed = (R) => { let best = null, bd = 9; for (const b of e.beds) { if (b.hudNow || nearBoss(F, w, h, b.x, b.y)) continue; if (R.kind === 'minion' && b.s > 0.3 && b.s < 0.7) continue; const d = Math.abs(b.x / w - R.x01); if (d < bd) { bd = d; best = b; } } return best; };
      const chimed = new Map(); for (const R of chimes) { const b = chimeBed(R); if (b) chimed.set(b, R); }
      const outLen = 2.9 * h, v = 0.8 * w / outLen;                    // the piezo ring's speed in s per second
      const s0 = piezo ? (() => { let best = 0, bd = 9; for (let i = 0; i <= 120; i++) { const d = Math.abs(CAVE.outline[i][0] - piezo.x01) + (i > 20 && i < 100 ? 0.5 : 0); if (d < bd) { bd = d; best = i / 120; } } return best; })() : 0;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const b of e.beds) {
        let col = GLOWC[b.fam], a = 0.1;
        if (!b.hudNow) {
          a *= 1 + 0.06 * Math.sin(TAU * (b.s - t * F.amb / 40));
          let d = Math.abs(b.ang - beamA); if (d > Math.PI) d = TAU - d;
          a += 0.14 * smooth(clamp01(1 - d / 0.32)) * S.k;               // the Sunwell ignites the beds it crosses
          a *= 1 + 0.2 * p2; if (b.fam !== 'tea') col = mix(col, '#3ff0e0', 0.2 * p2);
          if (bs >= 0) { const fd = Math.abs(b.s - bs); if (fd < 0.08) { col = mix(col, CIT, (1 - fd / 0.08) * p2); a = Math.max(a, 0.15 * (1 - fd / 0.08) * p2); } }
          if (p3 > 0.01 && b.s > 0.25 && b.s < 0.75) { col = mix(col, CIT, 0.6 * p3); a = Math.max(a, 0.16 * p3); }
          if (F.megaK > 0) col = mix(col, CIT, 0.15 * F.megaK);
          if (mega > 4.4) { const dl = (0.5 - Math.abs(b.s - 0.5)) * 2 * 1.0, k = clamp01((mega - 4.4 - dl) / 0.5) * (1 - smooth(clamp01((mega - 5.6) / 0.4)) * 0.5); col = mix(col, CIT, k); a = Math.max(a, 0.22 * k); }
          if (F.end && F.end.kind === 'defeat') { const dl = (0.5 - Math.abs(b.s - 0.5)) * 2 * 1.2, k = clamp01((F.end.age - dl) / 0.6); a = Math.max(a, 0.24 * k); }
          if (F.end && F.end.kind === 'escape') a *= 1 - 0.5 * clamp01(F.end.age / 4);
          const C = chimed.get(b); if (C) { const k = env(C, 0.4, 1); a += 0.06 * k; if (C.kind === 'minion') col = mix(col, CIT, k); }
          if (piezo && !nearBoss(F, w, h, b.x, b.y)) {
            if (F.rd) a += 0.05 * env(piezo, 0.5, 1);
            else { const tp = Math.abs(b.s - s0) / v, q = piezo.age - tp; if (q >= 0) a += 0.06 * clamp01(q / 0.4) * clamp01(1 - (q - 0.4) / 1); }
          }
        }
        glow(ctx, b.x, b.y, b.r, col, Math.min(0.25, a));
        if (chord && chordBeds.includes(b)) glow(ctx, b.x, b.y, b.r * 0.55, col, 0.065 * env(chord, 0.4, 1));   // the chord: a tighter bloom in the bed's heart
      }
      // the piezo ring itself: a band of light running both ways along the outline
      if (piezo && !F.rd) {
        for (const dir of [-1, 1]) {
          const sf = s0 + dir * piezo.age * v; if (sf < 0 || sf > 1) continue;
          const p = CAVE.atPx(sf, w, h); if (nearBoss(F, w, h, p.x, p.y) || inHud(p.x / w, p.y / h, 0.03)) continue;
          glow(ctx, p.x, p.y, h * 0.024, '#e8d2ff', 0.06 * clamp01(piezo.age / 0.4) * clamp01(1 - piezo.age / piezo.dur));
        }
      }
      // the chord's light pools softly on the far floor below its beds
      for (const b of chordBeds) pool(ctx, b.x, FOOT * h + h * 0.025, h * 0.05, h * 0.014, 0, GLOWC[b.fam], 0.05 * env(chord, 0.4, 1));
      // P3: the crack widens and glows with a steady golden stress
      if (p3 > 0.01 && e.crack) glow(ctx, e.crack[0], e.crack[1], h * 0.07, '#ffd890', 0.12 * p3);
      ctx.restore();
    }
    // facet glints on the far dome: one at a time, never near the boss
    function animBack(ctx, w, h, t, o, e, dark, F) {
      if (!e.glints || F.quality < 1) return;
      const slot = Math.floor(t * F.amb / 3), i = Math.floor(hash(slot * 1.7) * e.glints.length), ph = (t * F.amb / 3) - slot;
      const [x, y] = e.glints[i]; if (ph > 0.45 || nearBoss(F, w, h, x, y)) return;
      const k = Math.sin(ph / 0.45 * Math.PI);
      ctx.globalAlpha = 0.7 * k * quiet(F, w, h, x, y); glint(ctx, x, y, Math.min(1.9, h * 0.005) * k, '#efe2ff'); ctx.globalAlpha = 1;   // a point light
    }
    function animCave(ctx, w, h, t, o, e, dark, F) {
      const S = sunwell(ctx, w, h, t, F, e);
      beds(ctx, w, h, t, F, e, S);
      fractures(ctx, w, h, F, e);
      prismFan(ctx, w, h, t, F, e, S);
    }
    // the glossy crystal floor's highlight follows the pool (a soft screen pool on the play terrain)
    function grade(ctx, w, h, t, o, e, F) {
      const S = sunState(F);
      ctx.save(); ctx.clip(e.below); ctx.globalCompositeOperation = 'screen';
      pool(ctx, S.x * w, ground(clamp(S.x, 0.05, 0.95)) * h + h * 0.012, w * 0.16, h * 0.035, 0, S.col, 0.12 * S.k * S.thread);
      ctx.restore();
    }

    // ---- THE GALLERIES (task P5; spec 3.0, 3.7). Past each seam the geode opens into a long side gallery of the
    // same rock. The cave plane is drawn in the play-plane camera (cave.camK 1), so the dome and its galleries slide
    // with the play floor. Past the frame that plane is opaque everywhere (the rock, and inside each gallery its own
    // far wall and floor) and its rock carries on upward above its band (extAbove: dark rock above, no stars), so the
    // far planes behind it only ever show through the dome's arch. A gallery: a rock pier 0.185 frame widths thick
    // beside the dome's wall, its mouth rounding into a low vault (the roof at about 0.31-0.36 of the frame, in
    // shallow bays), crystal only on the mouth's upper corner, the roof and the end's upper corner (every tip above
    // 0.56 of the frame, clear of the tank rows, F1), its far wall in dark posterized bands under the vault (no
    // daylight here: the Sunwell stays in the dome), the glossy far floor carried on (as the far-floor plane runs on
    // in front of it), and at its end the vault coming down and the rock closing in. The rock's edge is sharp, as the
    // dome's reads. d is the distance past the seam (x01 - 1 on the right, -x01 on the left); every shape is in frame
    // fractions, so each size and DPR draws the same galleries.
    const GAL = [{ side: -1, mouth: 0.1, end: 1.44, seed: 11, ph: 2.1 }, { side: 1, mouth: 0.1, end: 1.42, seed: 23, ph: 0 }];
    const GAL_RX = 0.05, GAL_RY = 0.11, GAL_END_RX = 0.06, GAL_END_RY = 0.12, GAL_YB = 1.02, GAL_TIP = 0.56;
    const galX = (G, d) => (G.side < 0 ? -d : 1 + d);
    // the vault's roof (y01) at d: shallow bays every 0.38 of the frame with a little rock in it, coming down by 0.17
    // over the last 0.42, where the rock closes in
    function galRoof(G, d) {
      const bay = 0.5 - 0.5 * Math.cos(TAU * (d - G.mouth) / 0.38 + G.ph), close = smooth(clamp01((d - (G.end - 0.42)) / 0.42));
      return 0.345 - 0.035 * bay * (1 - close) + (fbm(d * 17 + G.seed, G.seed) - 0.5) * 0.014 + 0.17 * close;
    }
    // the opening's outline [d, y01]: up the pier's face from below the frame, round the mouth, along the vault, round
    // the end and down the end wall (the opening lies under it, toward increasing d)
    const GAL_OUT = GAL.map((G) => {
      const P = [], y0 = galRoof(G, G.mouth + GAL_RX), d1 = G.end - GAL_END_RX, y1 = galRoof(G, d1);
      for (let k = 0; k <= 6; k++) P.push([G.mouth, lerp(GAL_YB, y0 + GAL_RY, k / 6)]);
      for (let k = 1; k <= 12; k++) { const f = k / 12 * Math.PI / 2; P.push([G.mouth + GAL_RX * (1 - Math.cos(f)), y0 + GAL_RY * (1 - Math.sin(f))]); }
      for (let d = G.mouth + GAL_RX + 0.004; d < d1; d += 0.004) P.push([d, galRoof(G, d)]);
      for (let k = 0; k <= 12; k++) { const f = k / 12 * Math.PI / 2; P.push([d1 + GAL_END_RX * Math.sin(f), y1 + GAL_END_RY * (1 - Math.cos(f))]); }
      for (let k = 1; k <= 6; k++) P.push([G.end, lerp(y1 + GAL_END_RY, GAL_YB, k / 6)]);
      return P;
    });
    // the galleries' crystal beds [d, family, size k], as dense as the dome's nine (spec 3.7 "reactions everywhere"):
    // one on the mouth's upper corner, then along the vault about every 0.115 of the frame, one on the end's upper corner
    const GAL_FAMS = ['ame', 'tea', 'ros'];
    const GAL_BEDS = GAL.map((G) => {
      const L = [[G.mouth + GAL_RX * 0.3, 'tea', 0.62]];
      for (let j = 0, d = G.mouth + GAL_RX + 0.07; d < G.end - GAL_END_RX - 0.06; j++, d += 0.1 + 0.03 * hash(G.seed + j * 3.7)) L.push([d, GAL_FAMS[(j + (hash(G.seed * 1.3 + j * 5.1) < 0.3 ? 2 : 0)) % 3], 0.72 + 0.28 * hash(G.seed * 2.7 + j * 1.9)]);
      L.push([G.end - GAL_END_RX * 0.45, 'ame', 0.6]);
      return L;
    });
    const GAL_ANCHORS = Object.freeze(GAL_BEDS.flatMap((L, gi) => L.map(([d]) => Object.freeze(['bed', +galX(GAL[gi], d).toFixed(4)]))));
    // the galleries in frame px for one cache: the outline and its unit normals into the opening, the beds (the
    // dome's sizes and glow, the tips held above GAL_TIP) and the small stalactites between them
    function galOf(e, w, h) {
      if (e.gal) return e.gal;
      e.gal = GAL.map((G, gi) => {
        const P = GAL_OUT[gi], n = P.length, xy = new Float64Array(n * 2), nm = new Float64Array(n * 2);
        for (let i = 0; i < n; i++) { xy[2 * i] = galX(G, P[i][0]) * w; xy[2 * i + 1] = P[i][1] * h; }
        for (let i = 0; i < n; i++) {
          const i0 = Math.max(0, i - 1), i1 = Math.min(n - 1, i + 1), tx = xy[2 * i1] - xy[2 * i0], ty = xy[2 * i1 + 1] - xy[2 * i0 + 1], l = Math.hypot(tx, ty) || 1;
          nm[2 * i] = -G.side * ty / l; nm[2 * i + 1] = G.side * tx / l;
        }
        const at = (d, from) => { let i = from || 0; while (i < n - 1 && P[i][0] < d) i++; return i; };
        const beds = GAL_BEDS[gi].map(([d, fam, k], j) => {
          const i = at(d), nx = nm[2 * i], ny = nm[2 * i + 1], x = xy[2 * i] - nx * h * 0.006, y = xy[2 * i + 1] - ny * h * 0.006;
          const sz = Math.min(h * (0.07 + hash(G.seed * 3.1 + j * 1.7) * 0.06) * 1.25 * k * k, (GAL_TIP * h - y) / 1.15);
          const gx = x + nx * sz * 0.5, gy = y + ny * sz * 0.5;
          return { d, fam, k, x, y, base: Math.atan2(nx, -ny), sz, P: far(FAM[fam], 0.3 + (1 - k) * 0.6), seed: 1900 + gi * 100 + j, gx, gy, r: sz * 1.5, s: G.side < 0 ? -0.75 * d : 1 + 0.75 * d, hudNow: false };
        });
        const st = [], r = rng(G.seed * 7 + 5);
        for (let d = G.mouth + GAL_RX + 0.01, i = 0; d < G.end - GAL_END_RX - 0.01; d += 0.014 + r() * 0.02) {
          i = at(d, i);
          const nx = nm[2 * i], ny = nm[2 * i + 1], f0 = r(), f1 = r(), wd = h * (0.008 + r() * 0.013), len = h * (0.016 + r() * 0.04), tilt = (r() - 0.5) * 0.3, kk = 0.38 + r() * 0.3;
          st.push([xy[2 * i] - nx * 2, xy[2 * i + 1] - ny * 2, wd, len, Math.atan2(nx, -ny) + tilt, far(f0 < 0.6 ? AME : f1 < 0.5 ? TEA : ROS, kk)]);
        }
        return { G, P, n, xy, nm, beds, st };
      });
      return e.gal;
    }
    const GAL_WALL = [[0, '#140925'], [0.14, '#180b2c'], [0.32, '#1c0d33'], [0.5, '#21103b'], [0.68, '#261243'], [0.86, '#2b154b']];
    // the galleries' glossy floor: the far floor's gradient in the shade the dome's floor reaches at its ends (its
    // ambient occlusion, about 0.55 of rgb(14,6,26) over it), so the approved floor's darkened ends, which the far-floor
    // plane's parallax carries into the galleries, run into it without an edge
    const GAL_FLOOR = [[0, 'rgba(34,16,61,0)'], [0.12, '#22103d'], [0.5, '#1f0e3a'], [1, '#1b0c32']];
    // a cave-plane tile: the rock, and inside the gallery its far wall, its floor and its crystal
    function extCave(g, w, h, a, b, e) {
      const Q = galOf(e, w, h)[a < 0 ? 0 : 1], G = Q.G, xa = a * w, xb = b * w, xy = Q.xy, n = Q.n, fy = FOOT * h;
      const opening = () => { for (let i = 0; i < n; i++) i ? g.lineTo(xy[2 * i], xy[2 * i + 1]) : g.moveTo(xy[0], xy[1]); g.closePath(); };
      const dOf = (x) => (G.side < 0 ? -x / w : x / w - 1), roofAt = (x) => galRoof(G, clamp(dOf(x), G.mouth, G.end)) * h;
      // everything stays inside the span: a tile cut at the world's end is wider than its span, and what it held past
      // the span would be drawn over the next tile
      g.beginPath(); g.rect(xa, -2, xb - xa, h + 4); g.clip();
      g.fillStyle = '#12081f'; g.beginPath(); g.rect(xa - 1, -1, xb - xa + 2, h + 2); opening(); g.fill('evenodd');
      const ga = Math.min(xy[0], xy[2 * n - 2]), gb = Math.max(xy[0], xy[2 * n - 2]);
      if (gb > xa && ga < xb) {
        const x0 = Math.max(xa, ga) - 2, x1 = Math.min(xb, gb) + 2, step = 4;
        g.save(); g.beginPath(); opening(); g.clip();
        for (const [f, col] of GAL_WALL) {
          g.fillStyle = col; g.beginPath(); g.moveTo(x0, GAL_YB * h);
          for (let x = x0; x <= x1 + step; x += step) { const xx = Math.min(x, x1), r0 = roofAt(xx); g.lineTo(xx, r0 + f * (fy - r0)); }
          g.lineTo(x1, GAL_YB * h); g.closePath(); g.fill();
        }
        // the beds' light on the far wall under them
        g.globalCompositeOperation = 'screen';
        for (const bd of Q.beds) if (bd.gx + bd.sz * 2.4 > x0 && bd.gx - bd.sz * 2.4 < x1) glow(g, bd.gx, bd.gy + bd.sz * 0.6, bd.sz * 2.4, GLOWC[bd.fam], 0.07);
        g.globalCompositeOperation = 'source-over';
        // druzy quartz on the far wall: a fine sparkle, placed by a hash of its cell (never a repeated picture)
        const cs = h * 0.02;
        for (let i = Math.floor(x0 / cs); i <= Math.ceil(x1 / cs); i++) for (let j = Math.floor(0.28 / 0.02); j < Math.ceil(FOOT / 0.02); j++) {
          const q = hash(i * 12.9898 + j * 78.233 + G.seed); if (q > 0.12) continue;
          const x = (i + hash(q * 7919.1 + 3.7)) * cs, y = (j + hash(q * 6133.3 + 11.1)) * cs;
          if (y < roofAt(x) + h * 0.02 || y > fy - h * 0.01) continue;
          g.fillStyle = hash(q * 4211.7 + 5.3) < 0.6 ? '#b58cff' : '#7cefe0'; g.globalAlpha = 0.06 + 0.16 * hash(q * 977.3 + 1.9); g.fillRect(x, y, 0.8, 0.8);
        }
        g.globalAlpha = 1;
        // its floor: the galleries' gloss (GAL_FLOOR), as the far-floor plane in front of it carries it on
        const fl = g.createLinearGradient(0, fy - h * 0.03, 0, h);
        for (const [q, c] of GAL_FLOOR) fl.addColorStop(q, c);
        g.fillStyle = fl; g.fillRect(x0, fy - h * 0.03, x1 - x0, h - fy + h * 0.05);
        const hz = g.createLinearGradient(0, h * 0.25, 0, h * 0.8);
        hz.addColorStop(0, rgba('#2a1448', 0.34)); hz.addColorStop(1, rgba('#2a1448', 0.12));
        g.fillStyle = hz; g.fillRect(x0, fy + h * 0.014, x1 - x0, h * 0.8 - fy - h * 0.014);
        g.restore();
      }
      for (const bd of Q.beds) {
        if (bd.x + bd.sz * 1.5 < xa || bd.x - bd.sz * 1.5 > xb) continue;
        g.save(); g.translate(bd.x, bd.y); g.rotate(bd.base); cluster(g, 0, 0, bd.sz, bd.P, bd.seed, 6, bd.k < 0.95 ? 0.75 : 1.1); g.restore();
      }
      for (const [x, y, wd, len, ang, P] of Q.st) if (x + len > xa && x - len < xb) prism(g, x, y, wd, len, ang, P);
    }
    // the galleries' beds glow from inside as the dome's do (their breath, the phase-2 teal, the mega's citrine and its
    // re-ignition running out from the dome, the win lighting them outward, the escape dimming them) and answer the
    // fight in their own gallery: an impact or a minion chimes the bed nearest it (a minion in citrine), a volley lights a
    // chord of the three nearest, the Ceiling Drop runs a ring of light along the vault both ways. A bed under the live
    // HUD (o.hud) holds still. Nothing here travels but the ring, and nothing in reduced motion.
    function extAnimCave(ctx, w, h, t, o, e, dark, F, a, b) {
      const side = a < 0 ? -1 : 1, Q = galOf(e, w, h)[side < 0 ? 0 : 1], B = Q.beds, G = Q.G, xa = a * w, xb = b * w, p2 = F.mood([0, 1, 0]), v = 0.8;
      let piezo = null, chord = null, chimed = null;
      for (const R of F.reacts) {
        if (!(side < 0 ? R.x01 < 0 : R.x01 > 1)) continue;
        if (R.kind === 'boss') piezo = R; else if (R.kind === 'volley') chord = R; else if (R.kind === 'impact' || R.kind === 'minion') (chimed || (chimed = [])).push(R);
      }
      for (const bd of B) bd.hudNow = HUDV ? hudHit(bd.gx, bd.gy, bd.r, 0.01) : false;
      const nearest = (x01) => { let best = null, bd0 = Infinity; for (const q of B) { if (q.hudNow) continue; const d = Math.abs(q.gx / w - x01); if (d < bd0) { bd0 = d; best = q; } } return best; };
      const chordBeds = chord ? B.filter((q) => !q.hudNow).sort((p, q) => Math.abs(p.gx / w - chord.x01) - Math.abs(q.gx / w - chord.x01)).slice(0, 3) : null;
      const chimeOf = chimed ? new Map(chimed.map((R) => [nearest(R.x01), R])) : null;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const bd of B) {
        if (bd.gx + bd.r < xa || bd.gx - bd.r > xb) continue;
        let col = GLOWC[bd.fam], al = 0.1;
        if (!bd.hudNow) {
          al *= 1 + 0.06 * Math.sin(TAU * (bd.s - t * F.amb / 40));
          al *= 1 + 0.2 * p2; if (p2 > 0 && bd.fam !== 'tea') col = mix(col, '#3ff0e0', 0.2 * p2);
          if (F.megaK > 0) col = mix(col, CIT, 0.15 * F.megaK);
          if (F.mega && F.fusion != null && F.fusion > 4.4 && F.fusion < 6) { const k = clamp01((F.fusion - 4.4 - 0.5 * bd.d) / 0.5) * (1 - smooth(clamp01((F.fusion - 5.6) / 0.4)) * 0.5); col = mix(col, CIT, k); al = Math.max(al, 0.22 * k); }
          if (F.end && F.end.kind === 'defeat') al = Math.max(al, 0.24 * clamp01((F.end.age - 0.6 * bd.d) / 0.6));
          if (F.end && F.end.kind === 'escape') al *= 1 - 0.5 * clamp01(F.end.age / 4);
          const C = chimeOf && chimeOf.get(bd); if (C) { const k = env(C, 0.4, 1); al += 0.06 * k; if (C.kind === 'minion') col = mix(col, CIT, k); }
          if (piezo) {
            if (F.rd) al += 0.05 * env(piezo, 0.5, 1);
            else { const q = piezo.age - Math.abs(bd.gx / w - piezo.x01) / v; if (q >= 0) al += 0.06 * clamp01(q / 0.4) * clamp01(1 - (q - 0.4) / 1); }
          }
        }
        glow(ctx, bd.gx, bd.gy, bd.r, col, Math.min(0.25, al));
        if (chordBeds && chordBeds.indexOf(bd) >= 0) glow(ctx, bd.gx, bd.gy, bd.r * 0.55, col, 0.065 * env(chord, 0.4, 1));
      }
      if (piezo && !F.rd) for (let dir = -1; dir <= 1; dir += 2) {
        const x01 = piezo.x01 + dir * piezo.age * v, d = side < 0 ? -x01 : x01 - 1;
        if (d < G.mouth + GAL_RX || d > G.end - GAL_END_RX) continue;
        const px = x01 * w, py = galRoof(G, d) * h + h * 0.012;
        if (hudHit(px, py, h * 0.024, 0.01)) continue;
        glow(ctx, px, py, h * 0.024, '#e8d2ff', 0.06 * clamp01(piezo.age / 0.4) * clamp01(1 - piezo.age / piezo.dur));
      }
      ctx.restore();
    }
    // the far wall (k 0) past the frame, seen only through the dome's arch in a view wider than the frame: its base and
    // the outermost of paintBack's rings, the one that reaches past the seam. Painted live (a fill and one ellipse over
    // the visible span): k 0 reaches at most 0.22 of the frame past each seam, too little to be worth a tile's memory
    function extBackLive(ctx, w, h, t, o, e, dark, F, a, b) {
      const xa = a * w, xb = b * w;
      ctx.save(); ctx.beginPath(); ctx.rect(xa, -1, xb - xa, h + 2); ctx.clip();
      ctx.fillStyle = '#12081f'; ctx.fillRect(xa, 0, xb - xa, h);
      // 2 px wider than paintBack's: its edge crosses the seam nearly upright (its widest point is 0.01 of the frame
      // past it), so the edge is set just past the seam column rather than on it
      ctx.fillStyle = '#170a29'; ctx.beginPath(); ctx.ellipse(w * 0.5, h * 0.67, w * 0.51 + 2, h * 0.71, 0, 0, TAU); ctx.fill();
      ctx.restore();
    }
    // the far floor (k 0.55) carried on: its gloss in the galleries' shade (GAL_FLOOR), their crystal reflected in it as soft pools (teal, rose,
    // lilac in turn, about every 0.22 of its plane), its haze; it runs in from under the dome's wall, faded in over 0.03
    // to 0.1 past the seam (the approved floor stops at the wall's foot)
    function extFloor(g, w, h, a, b) {
      const fy = FOOT * h, xa = a * w, xb = b * w, y0 = fy - h * 0.03;
      g.beginPath(); g.rect(xa, -2, xb - xa, h + 4); g.clip();      // inside the span (see extCave)
      const fl = g.createLinearGradient(0, y0, 0, h);
      for (const [q, c] of GAL_FLOOR) fl.addColorStop(q, c);
      g.fillStyle = fl; g.fillRect(xa, y0, xb - xa, h - y0 + 2);
      for (let j = Math.floor(a / 0.22) - 1; j <= Math.ceil(b / 0.22); j++) {
        const x01 = (j + 0.5) * 0.22 + (hash(j * 2.71 + 0.4) - 0.5) * 0.08; if (x01 > -0.12 && x01 < 1.12) continue;
        const c = ['#3ff0e0', '#ff7ad8', '#c9a2ff'][((j % 3) + 3) % 3], al = 0.14 + 0.08 * hash(j * 5.3 + 1.1);
        g.save(); g.translate(x01 * w, fy + h * 0.035); g.scale(1, 0.32);
        const gr = g.createRadialGradient(0, 0, 0, 0, 0, h * 0.09); gr.addColorStop(0, rgba(c, al)); gr.addColorStop(1, rgba(c, 0));
        g.fillStyle = gr; g.fillRect(-h * 0.09, -h * 0.09, h * 0.18, h * 0.18); g.restore();
      }
      g.save(); g.globalCompositeOperation = 'source-atop';
      const hz = g.createLinearGradient(0, h * 0.25, 0, h * 0.8); hz.addColorStop(0, rgba('#2a1448', 0.34)); hz.addColorStop(1, rgba('#2a1448', 0.12));
      g.fillStyle = hz; g.fillRect(xa, h * 0.25, xb - xa, h * 0.55); g.restore();
      const s = a < 0 ? -1 : 1;
      if ((s > 0 ? a - 1 : -b) < 0.1) {
        g.save(); g.globalCompositeOperation = 'destination-in';
        const gr = g.createLinearGradient((s > 0 ? 1.03 : -0.03) * w, 0, (s > 0 ? 1.1 : -0.1) * w, 0); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,1)');
        g.fillStyle = gr; g.fillRect(xa - 2, h * 0.6 - 2, xb - xa + 4, h * 0.4 + 4); g.restore();
      }
    }
    // the play plane past the frame: soil() and floorArt() carried over the widened ground. The approved facets of the
    // quartz floor and its cracks that reach past a seam are drawn whole (their own sequence, rng(333), replayed); the
    // extension's facets, cracks and floor sparkles are placed by a hash of their cell; the walls' teal pools reach on
    // past each seam, and each gallery bed casts a faint pool of its light on the floor below it; the top glint runs on
    // from 0.08 past the seam, as it stops 0.08 inside it
    function extPlay(g, w, h, a, b, e, A) {
      const xa = Math.floor(a * w / 2) * 2 - 2, xb = b * w + 2, G = tab((x) => A.ground(x / w) * h, xa - 16, xb + 16), FL = tab((x) => A.floor(x / w) * h, xa - 16, xb + 16);
      const flA = (x) => floor(x / w) * h, under = () => h + 2, out = (x) => x < -1 || x > w + 1;
      g.beginPath(); g.rect(a * w, -2, (b - a) * w, h + 4); g.clip();   // inside the span (see extCave)
      g.save(); g.translate(xa, 0);
      strata(g, xb - xa, h, (x) => G(x + xa), under, [[h * 0.006, '#e9d6ff'], [h * 0.03, '#a77be6'], [h * 0.105, '#6a3daf'], [Infinity, '#2a1446']], 2);
      g.restore();
      for (const [d, col, lw] of [[0.036, '#7fe7dc', 0.0026], [0.046, '#dcc8ff', 0.0018], [0.059, '#49b9bd', 0.0032], [0.072, '#8a5fd0', 0.0018], [0.088, '#5fd0c8', 0.0014]]) contour(g, w, G, under, h * d, col, Math.max(1, h * lw), xa, xb);
      const sc = w / 330;
      for (let j = Math.floor(xa / sc) - 1; j <= Math.ceil(xb / sc); j++) {
        const x = (j + hash(j * 1.37 + 0.31)) * sc; if (!out(x) || x < xa || x > xb) continue;
        g.fillStyle = hash(j * 2.91 + 0.7) < 0.5 ? '#f4f6ff' : '#bff9f1'; g.globalAlpha = 0.5 + 0.5 * hash(j * 3.77 + 1.3); g.fillRect(x, G(x) + hash(j * 4.91 + 2.2) * h * 0.01, 0.8, 0.8);
      }
      g.globalAlpha = 1;
      lightAtop(g, w * 0.1, h * 0.78, w * 0.12, h * 0.06, '#5ff3e6', 0.18);
      lightAtop(g, w * 0.9, h * 0.78, w * 0.12, h * 0.06, '#5ff3e6', 0.18);
      for (const Q of galOf(e, w, h)) for (const bd of Q.beds) if (bd.gx + w * 0.07 > xa && bd.gx - w * 0.07 < xb) lightAtop(g, bd.gx, G(bd.gx) + h * 0.012, w * 0.06, h * 0.03, GLOWC[bd.fam], 0.1);
      g.strokeStyle = 'rgba(250,246,255,0.55)'; g.lineWidth = 1; g.beginPath();
      for (let x = xa, pen = false; x <= xb; x += 2) { const x01 = x / w; if (!((x01 < 0 ? -x01 : x01 - 1) >= 0.08)) { pen = false; continue; } const y = G(x) + 0.6; pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; }
      g.stroke();
      for (let x = xa; x < xb; x += 2) { const f = FL(x); g.fillStyle = 'rgba(16,6,32,0.35)'; g.fillRect(x, f - h * 0.014, 2, h * 0.014); }
      // floorArt: the solid quartz
      bandFill(g, w, FL, () => h + 2, '#24164a', xa, xb, 2);
      g.save();
      g.beginPath(); g.moveTo(xa, h + 2); for (let x = xa; x <= xb; x += 2) g.lineTo(x, FL(x)); g.lineTo(xb, h + 2); g.closePath(); g.clip();
      const cs = h * 0.068, cols = ['#2a1a55', '#24164a', '#2e1d5c', '#211f52', '#262a5c', '#1f1848'];
      const facet = (x, y, jx, jy, col) => { if (x + cs * 1.3 < xa || x - cs * 0.25 > xb) return; g.fillStyle = col; poly(g, [x + jx, y + jy, x + cs + jx * 0.5, y - cs * 0.3, x + cs * 1.3, y + cs * 0.5 + jy, x + cs * 0.4, y + cs * 0.9]); };
      const hashCol = (x, ci) => { for (let y = h * 0.62, ri = 0; y < h + cs; y += cs * 0.7, ri++) { const s = ci * 7.31 + ri * 1.93; facet(x, y, (hash(s + 0.5) - 0.5) * cs * 0.5, (hash(s + 1.7) - 0.5) * cs * 0.4, cols[Math.floor(hash(s + 2.9) * cols.length)]); } };
      for (let ci = 1; -cs - ci * cs * 0.9 + cs * 1.3 > xa; ci++) hashCol(-cs - ci * cs * 0.9, -ci);   // past the left seam (they never reach it)
      const r = rng(333); let x = -cs;
      for (; x < w + cs; x += cs * 0.9) for (let y = h * 0.62; y < h + cs; y += cs * 0.7) { const jx = (r() - 0.5) * cs * 0.5, jy = (r() - 0.5) * cs * 0.4; facet(x, y, jx, jy, cols[(r() * cols.length) | 0]); }
      for (let ci = 1000; x - cs * 0.25 <= xb; x += cs * 0.9, ci++) hashCol(x, ci);                     // past the right seam
      const ig = g.createLinearGradient(0, h * 0.7, 0, h);
      ig.addColorStop(0, 'rgba(120,240,230,0.12)'); ig.addColorStop(1, 'rgba(40,20,90,0.3)');
      g.fillStyle = ig; g.fillRect(xa, h * 0.6, xb - xa, h * 0.4);
      g.strokeStyle = 'rgba(160,240,235,0.22)'; g.lineWidth = 1;
      const crack = (x0, y0, x1, y1) => { if (Math.max(x0, x1) < xa || Math.min(x0, x1) > xb) return; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
      for (let i = 0; i < 50; i++) { const cx = r() * w, cy = flA(cx) + h * (0.01 + r() * 0.08); crack(cx, cy, cx + h * (0.012 + r() * 0.024), cy + h * (r() - 0.5) * 0.024); }
      const cw = w / 50;
      for (let j = Math.floor(xa / cw) - 1; j <= Math.ceil(xb / cw); j++) {
        const cx = (j + hash(j * 2.13 + 0.9)) * cw; if (!out(cx)) continue;
        const cy = FL(cx) + h * (0.01 + hash(j * 3.31 + 1.4) * 0.08);
        crack(cx, cy, cx + h * (0.012 + hash(j * 4.07 + 2.6) * 0.024), cy + h * (hash(j * 5.53 + 3.1) - 0.5) * 0.024);
      }
      g.restore();
      g.strokeStyle = '#9fe9e0'; g.lineWidth = Math.max(1, h * 0.0024); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + 0.5) : g.moveTo(x, FL(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(10,30,40,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + h * 0.004) : g.moveTo(x, FL(x) + h * 0.004);
      g.stroke();
    }
    // a function of frame px x tabulated every px over [x0 - 8, x1 + 8] and read linearly (a tile's bake reads the
    // ground thousands of times; held at the table's ends beyond it)
    function tab(fn, x0, x1) {
      const s = Math.floor(x0) - 8, n = Math.ceil(x1) + 8 - s, T = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) T[k] = fn(s + k);
      return (x) => { const f = x - s, i = f <= 0 ? 0 : f >= n ? n - 1 : Math.floor(f), q = Math.min(1, Math.max(0, f - i)); return T[i] + (T[i + 1] - T[i]) * q; };
    }

    return makeArena({
      id: 'geode', name: 'Crystal Geode', level: 2, word: 'HARD', color: '#ffd23f', boss: 'CRYSTAL SCORPION',
      mood: 'Deep inside a giant geode: violet and teal crystal glowing in the walls and roof, a crack of daylight at the crown, and a clear crystal floor.',
      twist: 'None. Nothing blocks a shot: every crystal grows from the walls and roof behind the play space. The Crystal Scorpion climbs those walls in the background, where shells pass in front of it.',
      twistTag: 'Clear crystal floor',
      floorName: 'Solid quartz', floorTag: 'Solid quartz',
      floorText: 'Craters chip through the agate bands and stop at a mass of solid quartz that no shell can crack.',
      signature: 'The Sunwell. The crack in the roof is a sundial on the fight clock: a cone of daylight walks from the left wall\'s crystal, along the back of the chamber (a cool lilac backlight behind the boss at the halfway mark), to the teal crystal of the right wall, igniting the beds it crosses, while the prism on the crack turns and swings its rainbow across the dome.',
      reactions: 'Phase 2 clouds the sun and the crystal glows teal on its own, with a golden glow following the scorpion along the walls; phase 3 grows gold fractures across the dome. Impacts make the nearest crystal chime with light, the Ceiling Drop runs a ring of light round the cave, a weak-spot volley lights a chord of three roof beds and turns the prism. The mega swings the sun to the zenith, lets the second tail plug the crack, then floods the cave with gold.',
      slots: [0.05, 0.125, 0.245, 0.32, 0.68, 0.755, 0.875, 0.95], bossX: 0.5, gravity: GRAVITY,
      debris: ['#e9d6ff', '#a77be6', '#7cefe0', '#6a3daf'], dust: 'rgba(190,150,255,0.30)',
      light: LIGHT, shadow: 'rgba(14,4,30,0.55)', demo: [0.185, 0.815, 0.4], cave: CAVE,
    }, {
      ground, floor, floorParams: FLOOR_P,
      ext: { ground: EXT_GROUND, anchors: GAL_ANCHORS, above: { top: '#12081f', stars: 0 }, bedrock: ['#24164a', '#20133f', '#1b1036'], paintPlay: extPlay },
      planes: [
        { k: 0, paint: paintBack, anim: animBack, extAnim: extBackLive },
        { k: 0.12, box: [0, 0.7], paint: paintArch },
        { k: 0.3, camK: CAVE.camK, paint: paintCave, anim: animCave, extPaint: extCave, extAnim: extAnimCave, extAbove: '#12081f' },
        { k: 0.55, box: [0.6, 1], paint: paintFormations, extPaint: extFloor },
      ],
      soil, floorArt, grade, wall: ['#3e2470', '#c09cff', '#7a52c4'], cap: 0.012, lightHi: '#f4e8ff', lightLo: '#3a1f66', scorch: '#1a0a26', behindK: CAVE.camK,
      prepare: (e, w, h) => { galOf(e, w, h); },   // (P5) the galleries' geometry with the cache, never inside a tile's timed bake
      craterLight: (F) => { const S = sunState(F), q = Math.round(shaftAngle(S, 874, 402) / (Math.PI / 18)) * (Math.PI / 18); return { x: -Math.sin(q), y: -Math.cos(q) }; },
      mood: (F) => { const S = sunState(F), a = shaftAngle(S, 874, 402); return { key: { x: -Math.sin(a), y: -Math.cos(a) }, keyCol: S.col, rimCol: '#c9a2ff', amb: '#2a1448' }; },
    });
  })();

  // =====================================================================================
  // 3. SKYLINE NINE  (L3 BRUTAL, NEON HYDRA)
  // Rooftops at night above a neon city. Planes: sky with a cold moon and searchlight beams that
  // turn in 3-D (k 0); far towers in violet haze with tiny traffic far away (0.08); mid towers with
  // glyph signs and a 3-D wireframe hologram, a traffic lane crossing toward us (0.2); near towers
  // with a billboard and a lane of cars that swing round a tower, turning through 3/4 views
  // (0.38); the play roofs over a steel deck (1). Light: cold moonlight from the upper right, magenta
  // street glow from below, neon rims on the roof edges. No rain, no lightning.
  // =====================================================================================
  const skyline = (() => {
    const SKY = ['#04051a', '#070922', '#0b0c2a', '#121233', '#1b153e', '#271848', '#381c52', '#4a1e58'];
    // ---- GROUND skyline (.qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js: everything the
    // ground and the floor read lives in it or among the shared helpers that tool lifts; task P3) ----
    const GRAVITY = 1;
    // REVISION 2 scale: every roof 0.018 h lower, the Hydra's centre roof wider, the drops narrower
    // (0.02 w) but kept: a shell that falls into a gap is still gone
    const ROOFS = [
      { a: -0.01, b: 0.18, y: 0.756, face: '#1b1a3a' },
      { a: 0.2, b: 0.365, y: 0.722, face: '#1e1c40' },
      { a: 0.385, b: 0.615, y: 0.686, face: '#221f48' },
      { a: 0.635, b: 0.8, y: 0.73, face: '#1e1c40' },
      { a: 0.82, b: 1.01, y: 0.766, face: '#1b1a3a' },
    ];
    const roofAt = (x) => ROOFS.find((R) => x >= R.a && x <= R.b);
    function ground(x) { const R = roofAt(x); return R ? R.y : 1.3; }
    function floor(x) { const R = roofAt(x); return R ? R.y + 0.046 : 1.3; }
    // the floor's rule as makeFloor's parameters, for the extension: the steel deck 0.046 h under the roof,
    // unsmoothed (win 0), exactly the approved roofs' rule
    const FLOOR_P = Object.freeze({ depth: 0.046, minDepth: 0.046, win: 0 });
    // the extension's ground (x01 outside 0-1, task P6, spec 3.7): the outer roofs carried on as one long level deck,
    // each side at its own roof's height (0.756 on the left, 0.766 on the right), with no gap and no step
    const EXT_GROUND = (x) => (x < 0 ? ROOFS[0].y : ROOFS[ROOFS.length - 1].y);
    // ---- END GROUND skyline ----
    const NEON = ['#ff3fb4', '#3fe8ff', '#ffb547', '#9d6bff'];
    const LIGHT = { x: 0.5, y: -0.866 };
    const VP = (w, h) => ({ F: h * 1.6, vx: w * 0.5, vy: h * 0.5 });
    // THE NINE CROWNS: nine colossal needles on a new very-far plane, clear of the boss column, their
    // tops below the HUD chip and the moon. [x01, top y01]
    const SPIRES = [[0.05, 0.255], [0.12, 0.245], [0.19, 0.24], [0.25, 0.25], [0.3, 0.27], [0.71, 0.25], [0.78, 0.205], [0.86, 0.22], [0.94, 0.25]];
    const DEATH = [0, 8, 1, 7, 2, 6, 3, 5, 4];                      // spire index by death order: outside-in, alternating
    const EDGES = [0, 0.085, 0.155, 0.22, 0.275, 0.5, 0.745, 0.82, 0.9, 1];   // each spire's district (x band)
    const FLIP = [2.58, 2.94, 3.3, 3.66, 4.02, 4.38];               // the Overlord's neck locks (boss-hydra FU_PAIRS t0 + 1.8 s)
    const SWING = { cx: 0.8, cy: 0.43, cz: 4.8, rad: 0.5, n: 3, per: 21 };
    // the tower planes' towers() options and hazes, shared by the approved paint and the extension (task P6)
    const FAR_T = Object.freeze({ col: '#120f30', lit: '#1d1945', side: '#0d0b26', minW: 0.02, maxW: 0.05, minT: 0.3, maxT: 0.5, win: 0.0028, winP: 0.17, wc: Object.freeze(['#4a3f8a', '#3a5c8a', '#6a3a7a']), gap: 0.004 });
    const MID_T = Object.freeze({ col: '#191645', lit: '#2a2463', side: '#120f34', minW: 0.035, maxW: 0.08, minT: 0.3, maxT: 0.5, win: 0.0036, winP: 0.22, winA: 0.85, wc: Object.freeze(['#ffb85c', '#7fdcff', '#ff6ad5']), neon: 0.4, gap: 0.01 });
    const NEAR_T = Object.freeze({ col: '#1f1a4c', lit: '#302870', side: '#151239', minW: 0.06, maxW: 0.11, minT: 0.4, maxT: 0.575, win: 0.0048, winP: 0.24, winA: 0.8, wc: Object.freeze(['#ffb85c', '#7fdcff', '#ff6ad5']), neon: 0.35, gap: 0.02 });
    // per tower plane (by its index in the planes list): its options, its seed, whether towers() records the window
    // life (rec: that changes its random sequence), the haze over its bodies (y0 h to h) and over its window layer, and
    // its band's top; MID_K and NEAR_K are the mid and near planes' depths
    const TP = Object.freeze({
      2: Object.freeze({ T: FAR_T, seed: 11, rec: true, y0: 0.2, haze: Object.freeze(['#5a2370', 0.18, 0.42]), winHaze: Object.freeze(['#5a2370', 0.1, 0.3]), box: 0.2 }),
      3: Object.freeze({ T: MID_T, seed: 23, rec: false, y0: 0.3, haze: Object.freeze(['#6a2478', 0.08, 0.3]), winHaze: Object.freeze(['#6a2478', 0.04, 0.2]), box: 0.15 }),
      4: Object.freeze({ T: NEAR_T, seed: 37, rec: false, y0: 0.4, haze: Object.freeze(['#7a2a80', 0.04, 0.2]), winHaze: null, box: 0.3 }),
    });
    const MID_K = 0.2, NEAR_K = 0.32;

    function towers(g, w, h, seed, opt) {
      const r = rng(seed), out = [], wg = opt.wg || g;
      let x = -w * 0.03;
      while (x < w * 1.03) {
        const bw = w * (opt.minW + r() * (opt.maxW - opt.minW)), top = h * (opt.minT + r() * (opt.maxT - opt.minT));
        const T = { x, bw, top }; out.push(T);
        g.fillStyle = opt.col; g.fillRect(x, top, bw, h - top);
        if (r() < 0.45) {
          const iw = bw * (0.45 + r() * 0.3), ih = h * (0.03 + r() * 0.05);
          g.fillRect(x + (bw - iw) / 2, top - ih, iw, ih + 1);
          if (r() < 0.6) { g.fillRect(x + bw / 2 - 1, top - ih - h * (0.03 + r() * 0.05), 2, h * 0.09); T.spire = [x + bw / 2, top - ih - h * 0.03]; }
        }
        const side = Math.max(1, bw * 0.1 * Math.abs(x + bw / 2 - w / 2) / (w / 2));
        g.fillStyle = opt.side; if (x + bw / 2 < w / 2) g.fillRect(x + bw, top + 1, side, h - top); else g.fillRect(x - side, top + 1, side, h - top);
        g.fillStyle = opt.lit; g.fillRect(x + bw - Math.max(1, bw * 0.08), top, Math.max(1, bw * 0.08), h - top);
        if (opt.win) {
          const cw = Math.max(1.6, h * opt.win), chh = cw * 1.5;
          for (let yy = top + chh; yy < h; yy += chh * 1.6) for (let xx = x + cw; xx < x + bw - cw; xx += cw * 1.7) {
            const q = r(); if (q > opt.winP) continue;
            wg.fillStyle = q < opt.winP * 0.45 ? opt.wc[0] : q < opt.winP * 0.8 ? opt.wc[1] : opt.wc[2];
            wg.globalAlpha = (0.45 + r() * 0.55) * (opt.winA || 1); wg.fillRect(xx, yy, cw, chh * 0.62);
            if (opt.rec && yy < h * 0.7 && r() < 0.3) opt.rec.push([xx, yy, cw, chh * 0.62]);
          }
          wg.globalAlpha = 1;
        }
        if (opt.neon && r() < opt.neon) {
          const c = NEON[(r() * NEON.length) | 0], ex = r() < 0.5 ? x + 1 : x + bw - 2;
          g.fillStyle = rgba(c, 0.25); g.fillRect(ex - 2, top, 5, h - top);
          g.fillStyle = c; g.fillRect(ex, top, Math.max(1, h * 0.003), h - top);
          if (r() < 0.5) { g.fillStyle = c; g.fillRect(x, top, bw, Math.max(1, h * 0.003)); }
          if (opt.strips) opt.strips.push([ex, top, c]);
        }
        x += bw + w * (opt.gap || 0) * r();
      }
      return out;
    }
    function glyphSign(g, x, y, sw, sh, col, seed) {
      const r = rng(seed);
      g.fillStyle = '#0b0920'; g.fillRect(x, y, sw, sh);
      g.fillStyle = rgba(col, 0.18); g.fillRect(x - sw * 0.4, y - sw * 0.4, sw * 1.8, sh + sw * 0.8);
      g.strokeStyle = col; g.lineWidth = Math.max(1, sw * 0.08); g.strokeRect(x + 1, y + 1, sw - 2, sh - 2);
      const n = Math.max(2, Math.round(sh / (sw * 1.05)));
      for (let k = 0; k < n; k++) {
        const cy = y + sh * (k + 0.5) / n, s = sw * 0.32, q = r(), c = x + sw / 2;
        g.lineWidth = Math.max(1, sw * 0.1); g.beginPath();
        if (q < 0.25) { g.moveTo(c, cy - s); g.lineTo(c + s, cy); g.lineTo(c, cy + s); g.lineTo(c - s, cy); g.closePath(); }
        else if (q < 0.5) { g.arc(c, cy, s * 0.75, 0, TAU); g.moveTo(c + s * 0.18, cy); g.arc(c, cy, s * 0.18, 0, TAU); }
        else if (q < 0.75) { g.moveTo(c - s, cy); g.quadraticCurveTo(c - s / 2, cy - s, c, cy); g.quadraticCurveTo(c + s / 2, cy + s, c + s, cy); }
        else { g.moveTo(c - s, cy - s * 0.6); g.lineTo(c - s * 0.2, cy); g.lineTo(c - s, cy + s * 0.6); g.moveTo(c, cy - s * 0.6); g.lineTo(c + s * 0.8, cy); g.lineTo(c, cy + s * 0.6); }
        g.stroke();
      }
    }

    function paintSky(g, w, h) {
      skyBands(g, w, h, SKY, 0, h * 0.72);
      const hz = g.createRadialGradient(w * 0.5, h * 0.74, 0, w * 0.5, h * 0.74, w * 0.62);
      hz.addColorStop(0, 'rgba(255,60,170,0.24)'); hz.addColorStop(0.6, 'rgba(120,40,160,0.08)'); hz.addColorStop(1, 'rgba(60,20,120,0)');
      g.fillStyle = hz; g.fillRect(0, 0, w, h);
      const r = rng(17);
      for (let i = 0; i < 70; i++) { g.fillStyle = '#d8dcff'; g.globalAlpha = 0.2 + r() * 0.4; g.fillRect(r() * w, r() * h * 0.4, 1, 1); }
      g.globalAlpha = 1;
      const mx = w * 0.84, my = h * 0.14, mr = h * 0.052;
      glow(g, mx, my, mr * 3.2, '#b9c6ff', 0.14);
      const mg = g.createRadialGradient(mx + mr * 0.35, my - mr * 0.35, mr * 0.1, mx, my, mr);
      mg.addColorStop(0, '#f2f4ff'); mg.addColorStop(0.7, '#c9cfe8'); mg.addColorStop(1, '#8e95bd');
      g.fillStyle = mg; disc(g, mx, my, mr);
      g.fillStyle = 'rgba(120,128,170,0.45)';
      for (const [dx, dy, s] of [[-0.3, -0.1, 0.28], [0.1, 0.25, 0.22], [0.32, -0.3, 0.14], [-0.05, -0.42, 0.12]]) { g.beginPath(); g.ellipse(mx + dx * mr, my + dy * mr, s * mr, s * mr * 0.8, 0.3, 0, TAU); g.fill(); }
      g.fillStyle = 'rgba(20,18,50,0.35)'; g.beginPath(); g.arc(mx, my, mr, Math.PI * 0.62, Math.PI * 1.38); g.ellipse(mx, my, mr * 0.45, mr, 0, Math.PI * 1.5, Math.PI * 0.5, true); g.fill();
    }
    // the nine megaspires in violet haze (k 0.04): needles with ribbed shafts; their windows sit on a
    // separate layer so a dying crown's spire can go dark floor by floor
    function paintSpires(g, w, h, e) {
      e.spireWin = bandLayer(w, h * 0.12, h * 0.8, Math.min(2, e.dpr));
      const W = e.spireWin.g; e.spireRect = [];
      SPIRES.forEach(([x01, t01], i) => {
        const x = x01 * w, top = t01 * h, base = h * 0.8, bw = w * 0.011 + h * 0.004 * (i % 3), r = rng(300 + i);
        const shaft = (k) => bw * (0.18 + 0.82 * Math.pow(k, 0.6));      // the needle widens toward its foot
        g.fillStyle = '#251c4a'; g.beginPath(); g.moveTo(x, top - h * 0.03);
        for (let k = 0; k <= 1.0001; k += 0.05) g.lineTo(x + shaft(k) / 2, lerp(top, base, k));
        for (let k = 1; k >= -0.0001; k -= 0.05) g.lineTo(x - shaft(k) / 2, lerp(top, base, k));
        g.closePath(); g.fill();
        g.fillStyle = '#382c66'; g.beginPath(); g.moveTo(x, top - h * 0.03);
        for (let k = 0; k <= 1.0001; k += 0.05) g.lineTo(x + shaft(k) / 2, lerp(top, base, k));
        for (let k = 1; k >= -0.0001; k -= 0.05) g.lineTo(x + shaft(k) * 0.2, lerp(top, base, k));
        g.closePath(); g.fill();
        g.fillStyle = 'rgba(70,56,120,0.8)'; for (let k = 0.08; k < 1; k += 0.07) { const y = lerp(top, base, k); g.fillRect(x - shaft(k) / 2, y, shaft(k), Math.max(1, h * 0.0016)); }
        for (let k = 0.06; k < 1; k += 0.022) {                                    // window dots up the needle
          const y = lerp(top, base, k), sw = shaft(k);
          for (let q = -1; q <= 1; q += 2) if (r() < 0.55) { W.fillStyle = r() < 0.6 ? '#7fdcff' : '#ffcf7a'; W.globalAlpha = 0.5 + r() * 0.4; W.fillRect(x + q * sw * 0.22 - 0.6, y, 1.2, 1.2); }
        }
        W.globalAlpha = 1;
        e.spireRect.push([x - bw, top - h * 0.035, bw * 2, base - top + h * 0.035]);
      });
      hazeAtop(g, w, h * 0.15, h * 0.8, '#3a2160', 0.25, 0.45);
    }
    function paintFar(g, w, h, e) {
      e.farWin = bandLayer(w, h * 0.2, h, Math.min(2, e.dpr)); e.lifeWin = [];
      // the far skyline is lowered (tops >= 0.3 h) so the megaspires rise clearly above it
      const Q = TP[2];
      towers(g, w, h, Q.seed, Object.assign({ wg: e.farWin.g, rec: e.lifeWin }, Q.T));
      hazeAtop(g, w, h * Q.y0, h, Q.haze[0], Q.haze[1], Q.haze[2]);
      hazeAtop(e.farWin.g, w, h * Q.y0, h, Q.winHaze[0], Q.winHaze[1], Q.winHaze[2]);
    }
    function paintMid(g, w, h, e) {
      e.midWin = bandLayer(w, h * 0.15, h, Math.min(2, e.dpr)); e.strips = [];
      // 12% taller, finer windows; no tower top above 0.3 h, so no nearer tower covers a crown
      const Q = TP[3], T = towers(g, w, h, Q.seed, Object.assign({ wg: e.midWin.g, strips: e.strips }, Q.T));
      e.midTowers = T;
      e.spiresMid = T.filter((q) => q.spire && Math.abs(q.spire[0] / w - 0.5) > 0.2).map((q) => q.spire);
      const r = rng(71); e.signs = [];
      for (const b of T) {
        if (r() > 0.42 || b.bw < w * 0.04) continue;
        const sw = Math.max(6, b.bw * 0.26), sh = h * (0.07 + r() * 0.07), sx = b.x + (r() < 0.5 ? b.bw * 0.08 : b.bw * 0.66), sy = b.top + h * (0.03 + r() * 0.05);
        const col = NEON[(r() * NEON.length) | 0];
        glyphSign(g, sx, sy, sw, sh, col, 500 + e.signs.length); e.signs.push([sx, sy, sw, sh, col]);
      }
      // the hologram projector tower (1.1x)
      g.fillStyle = '#16133c'; g.fillRect(w * 0.255, h * 0.41, w * 0.02, h * 0.6);
      g.fillStyle = '#211c52'; g.fillRect(w * 0.275, h * 0.41, w * 0.004, h * 0.6);
      g.fillStyle = '#3fe8ff'; g.fillRect(w * 0.262, h * 0.4, w * 0.006, h * 0.012);
      e.holo = [w * 0.265, h * 0.3, h * 0.0825];
      hazeAtop(g, w, h * Q.y0, h, Q.haze[0], Q.haze[1], Q.haze[2]);
      hazeAtop(e.midWin.g, w, h * Q.y0, h, Q.winHaze[0], Q.winHaze[1], Q.winHaze[2]);
    }
    function paintNear(g, w, h, e) {
      e.nearWin = bandLayer(w, h * 0.35, h, Math.min(2, e.dpr));
      const Q = TP[4];
      towers(g, w, h, Q.seed, Object.assign({ wg: e.nearWin.g }, Q.T));
      const u = h * 0.01;
      // a billboard (1.1x): an abstract neon sunset over waves (no words, no brands)
      { const x0 = w * 0.129, x1 = w * 0.261, bt = h * 0.4235, bb = h * 0.5065, bw = x1 - x0, bh = bb - bt;
        g.strokeStyle = '#25284a'; g.lineWidth = Math.max(1, u * 0.35);
        for (const x of [x0 + u * 2, x1 - u * 2]) { g.beginPath(); g.moveTo(x, bb); g.lineTo(x, bb + h * 0.06); g.stroke(); }
        g.fillStyle = '#0c0a22'; g.fillRect(x0, bt, bw, bh);
        g.fillStyle = '#16123a'; g.fillRect(x1, bt + 2, u * 0.8, bh);
        g.strokeStyle = '#ff3fb4'; g.lineWidth = Math.max(1, u * 0.3); g.strokeRect(x0 + u * 0.5, bt + u * 0.5, bw - u, bh - u);
        const scx = x0 + bw * 0.36, scy = bt + bh * 0.66, sr = bh * 0.36;
        g.save(); g.beginPath(); g.rect(x0 + u, bt + u, bw - 2 * u, bh - 2 * u); g.clip();
        const sg = g.createLinearGradient(0, scy - sr, 0, scy); sg.addColorStop(0, '#ffb547'); sg.addColorStop(1, '#ff3fb4');
        g.fillStyle = sg; g.beginPath(); g.arc(scx, scy, sr, Math.PI, TAU); g.closePath(); g.fill();
        g.fillStyle = '#0c0a22'; for (let k = 0; k < 3; k++) { const yy = scy - sr * (0.18 + k * 0.24), th = sr * (0.07 + k * 0.025); g.fillRect(scx - sr, yy - th, sr * 2, th); }
        g.strokeStyle = '#3fe8ff'; g.lineWidth = Math.max(1, u * 0.35); g.lineCap = 'round';
        for (let k = 0; k < 2; k++) { const wy = scy + bh * (0.04 + k * 0.13), amp = bh * 0.05; g.beginPath(); for (let i = 0; i <= 24; i++) { const xx = x0 + bw * (0.1 + 0.8 * i / 24), yy = wy + Math.sin(i / 24 * TAU * 2.5 + k) * amp; i ? g.lineTo(xx, yy) : g.moveTo(xx, yy); } g.stroke(); }
        g.restore(); g.lineCap = 'butt';
        e.board = [x0, bt, bw, bh, u]; }
      { const x = w * 0.9, y = h * 0.53; g.strokeStyle = '#2c3052'; g.lineWidth = Math.max(1, u * 0.3);
        g.beginPath(); g.moveTo(x - u * 1.6, y + u * 4); g.lineTo(x - u * 1.2, y); g.moveTo(x + u * 1.6, y + u * 4); g.lineTo(x + u * 1.2, y); g.stroke();
        const tg = g.createLinearGradient(x - u * 1.9, 0, x + u * 1.9, 0); tg.addColorStop(0, '#2a2548'); tg.addColorStop(0.7, '#4a4378'); tg.addColorStop(1, '#5e57a0');
        g.fillStyle = tg; g.fillRect(x - u * 1.9, y - u * 4.5, u * 3.8, u * 4.5);
        g.fillStyle = '#2a2548'; poly(g, [x - u * 2.2, y - u * 4.5, x, y - u * 6, x + u * 2.2, y - u * 4.5]); }
      { const x = w * 0.735, y = h * 0.62; g.strokeStyle = '#2a2d55'; g.lineWidth = Math.max(1, u * 0.4);   // a beacon mast, clear of the boss column
        g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h * 0.22); g.stroke(); g.lineWidth = Math.max(1, u * 0.2);
        for (let k = 0; k < 7; k++) { g.beginPath(); g.moveTo(x - u * 0.7, y - k * h * 0.031); g.lineTo(x + u * 0.7, y - (k + 1) * h * 0.031); g.stroke(); }
        e.beacon = [x, y - h * 0.22]; }
      hazeAtop(g, w, h * Q.y0, h, Q.haze[0], Q.haze[1], Q.haze[2]);
    }

    function soil(g, w, h, e, gy, under, fl) {
      const solid = (x) => (isFinite(gy(x)) ? Math.min(fl(x) + h * 0.004, h + 2) : NaN);
      strata(g, w, h, gy, solid, [[h * 0.008, '#565d86'], [h * 0.03, '#2e3052'], [Infinity, '#1f1e40']], 1);
      for (const R of ROOFS) {
        const a = Math.max(0, R.a * w), b = Math.min(w, R.b * w), top = R.y * h, r = rng(Math.round(R.a * 999) + 3);
        g.fillStyle = 'rgba(200,214,255,0.55)'; g.fillRect(a, top, b - a, Math.max(1, h * 0.0022));
        for (let k = 0; k < 9; k++) {
          const x = a + r() * (b - a), wd = h * (0.016 + r() * 0.032), c = NEON[(r() * 4) | 0];
          const gr = g.createLinearGradient(0, top, 0, top + h * 0.026); gr.addColorStop(0, rgba(c, 0.5)); gr.addColorStop(1, rgba(c, 0));
          g.fillStyle = gr; g.fillRect(x, top + 1, wd, h * 0.026);
        }
        g.fillStyle = 'rgba(10,8,24,0.35)'; g.fillRect(a, R.y * h + h * 0.034, b - a, h * 0.012);
      }
    }
    function floorArt(g, w, h, e, gy, under, fl) {
      const VPX = w * 0.5;
      for (let i = 0; i < ROOFS.length - 1; i++) {
        const L = ROOFS[i], Rr = ROOFS[i + 1], a = L.b * w, b = Rr.a * w, top = Math.min(L.y, Rr.y) * h;
        const gr = g.createLinearGradient(0, top, 0, h);
        gr.addColorStop(0, '#07071a'); gr.addColorStop(0.6, '#0c0a24'); gr.addColorStop(1, '#4a1660');
        g.fillStyle = gr; g.fillRect(a, top, b - a, h - top);
        const leftSide = (a + b) / 2 < VPX, B = leftSide ? L : Rr, ex = leftSide ? a : b, ty = (B.y + 0.046) * h;
        const back = VPX + (ex - VPX) / 1.14, by = (yy) => ty + (yy - ty) / 1.14;
        const sideG = g.createLinearGradient(ex, 0, back, 0); sideG.addColorStop(0, '#141333'); sideG.addColorStop(1, '#0a0a20');
        g.fillStyle = sideG; poly(g, [ex, B.y * h, back, B.y * h + (ty - B.y * h) / 1.14, back, by(h), ex, h]);
        const rr = rng(i * 13 + 7);
        for (let yy = ty + h * 0.026; yy < h; yy += h * 0.026) for (let q = 0; q < 3; q++) {
          const f0 = 0.15 + q * 0.28, x0 = lerp(ex, back, f0), x1 = lerp(ex, back, f0 + 0.14), y0 = lerp(yy, by(yy), f0), y1 = lerp(yy, by(yy), f0 + 0.14);
          const v = rr(); if (v > 0.32) continue;
          g.fillStyle = v < 0.1 ? 'rgba(232,164,83,0.7)' : v < 0.17 ? 'rgba(111,196,230,0.6)' : 'rgba(35,34,70,0.9)';
          poly(g, [x0, y0, x1, y1, x1, y1 + h * 0.012, x0, y0 + h * 0.012]);
        }
        g.strokeStyle = '#0d0d24'; g.lineWidth = Math.max(1, h * 0.003);
        for (let k = 0; k < 3; k++) {
          const y0 = top + h * (0.05 + k * 0.06);
          g.beginPath(); g.moveTo(a - 2, y0); g.quadraticCurveTo((a + b) / 2, y0 + h * 0.025, b + 2, y0 + h * 0.008); g.stroke();
          const c = NEON[(i + k) % 4]; g.fillStyle = c; disc(g, (a + b) / 2, y0 + h * 0.016, Math.max(1.2, h * 0.0035)); glow(g, (a + b) / 2, y0 + h * 0.016, h * 0.018, c, 0.4);
        }
      }
      for (const R of ROOFS) {
        const a = Math.max(0, R.a * w), b = Math.min(w, R.b * w), top = (R.y + 0.046) * h, r = rng(Math.round(R.a * 999) + 5);
        g.fillStyle = R.face; g.fillRect(a, top, b - a, h - top);
        g.fillStyle = '#4b5378'; g.fillRect(a, top, b - a, h * 0.012);
        g.fillStyle = '#8e98c4'; g.fillRect(a, top, b - a, Math.max(1, h * 0.0025));
        g.fillStyle = '#2a2f4e'; g.fillRect(a, top + h * 0.012, b - a, Math.max(1, h * 0.003));
        g.fillStyle = '#9aa4d0'; for (let x = a + h * 0.01; x < b - 2; x += h * 0.02) g.fillRect(x, top + h * 0.006, 1.3, 1.3);
        const cw = h * 0.0095, ch = h * 0.0145;                                // window cells at 0.8x
        for (let yy = top + h * 0.028; yy < h; yy += ch * 1.75) for (let xx = a + cw; xx < b - cw * 1.5; xx += cw * 1.9) {
          const q = r();
          g.fillStyle = q < 0.12 ? '#e8a453' : q < 0.19 ? '#6fc4e6' : q < 0.22 ? '#e05cbd' : '#232246';
          g.fillRect(xx, yy, cw, ch);
          if (q < 0.22 && r() < 0.35) { g.fillStyle = 'rgba(20,18,44,0.75)'; g.fillRect(xx, yy, cw, ch * 0.5); }
        }
        g.fillStyle = '#2c2a55'; for (let yy = top + h * 0.02; yy < h; yy += h * 0.09) g.fillRect(a, yy, b - a, Math.max(1, h * 0.0035));
        const up = g.createLinearGradient(0, top, 0, h); up.addColorStop(0, 'rgba(6,5,18,0.1)'); up.addColorStop(0.7, 'rgba(6,5,18,0.5)'); up.addColorStop(1, 'rgba(120,30,130,0.35)');
        g.fillStyle = up; g.fillRect(a, top + h * 0.014, b - a, h - top);
        const c1 = NEON[Math.floor(r() * 4)];
        g.fillStyle = rgba(c1, 0.3); g.fillRect(a, top + h * 0.02, Math.max(3, h * 0.008), h);
        g.fillStyle = c1; g.fillRect(a + 1, top + h * 0.02, Math.max(1, h * 0.003), h);
        g.fillStyle = '#5a618a'; g.fillRect(a, R.y * h - h * 0.005, h * 0.008, h * 0.005); g.fillRect(b - h * 0.008, R.y * h - h * 0.005, h * 0.008, h * 0.005);
      }
      { const a = 0.385 * w, b = 0.615 * w, y = 0.686 * h, u = h * 0.008;      // the central roof's landing deck stripes
        for (let x = a + u; x < b - u; x += u * 2) { g.fillStyle = (Math.round((x - a) / (u * 2)) % 2) ? '#ffb547' : '#2a2a40'; g.fillRect(x, y - 1, u * 2, Math.max(1.5, h * 0.0035)); } }
    }

    // ---- 3-D props --------------------------------------------------------------------------------
    function carShape(neon) {
      const S = new Shape();
      S.part([[-0.5, 0.05, -0.2], [0.42, 0.05, -0.17], [0.42, 0.05, 0.17], [-0.5, 0.05, 0.2], [-0.48, -0.08, -0.19], [0.3, -0.07, -0.16], [0.3, -0.07, 0.16], [-0.48, -0.08, 0.19], [0.55, -0.005, -0.12], [0.55, -0.005, 0.12]],
        [[0, 1, 2, 3], [4, 7, 6, 5], [5, 6, 9, 8], [1, 8, 9, 2], [0, 4, 5, 8, 1], [3, 2, 9, 6, 7], [0, 3, 7, 4]], ['#24253f', '#6a6fa8', '#5c62a0', '#2c2e52', '#4a4c7e', '#4a4c7e', '#3e4070']);
      S.part([[-0.25, -0.08, -0.12], [0.18, -0.07, -0.11], [0.18, -0.07, 0.11], [-0.25, -0.08, 0.12], [-0.12, -0.19, -0.08], [0.05, -0.18, -0.07], [0.05, -0.18, 0.07], [-0.12, -0.19, 0.08]],
        [[1, 5, 6, 2], [0, 3, 7, 4], [0, 4, 5, 1], [3, 2, 6, 7], [4, 7, 6, 5]], '#5fb8d8');
      S.box(-0.44, 0.36, 0.0, 0.03, -0.205, -0.19, neon, true);
      S.box(-0.44, 0.36, 0.0, 0.03, 0.19, 0.205, neon, true);
      S.box(-0.5, -0.3, -0.03, 0.07, -0.29, -0.2, '#202138');
      S.box(-0.5, -0.3, -0.03, 0.07, 0.2, 0.29, '#202138');
      return S.build();
    }
    const CARS = NEON.map((c) => carShape(c));
    const CARLIGHT = { k: norm3([0.45, -0.75, 0.35]), kc: [0.6, 0.66, 0.85], a: [0.36, 0.34, 0.48], r: norm3([0, 0.9, -0.2]), rc: [55, 10, 50], steps: 3, seam: 0.5,
      haze: hexRgb('#1e1640'), z0: 0, z1: 1, hmax: 0.85 };
    function car(ctx, P, x, y, z, dx, dz, bank, s, i, alpha, haz) {
      const yaw = yawOf(dx, dz), m = rot3(yaw, 0, bank), M = CARS[i % CARS.length];
      CARLIGHT.z0 = P.F * 2.5; CARLIGHT.z1 = P.F * 9;
      ctx.globalAlpha = alpha * 0.55;
      const [ux, uy, iz] = proj(P, x, y + s * 0.16, z);
      glow(ctx, ux, uy, s * iz * 0.5, NEON[i % 4], 0.12);
      drawMesh(ctx, M, { x, y, z, s, m }, P, CARLIGHT);
      const nose = mulv(m, 1, 0, 0), toward = -nose[2];
      for (const sd of [-1, 1]) {
        const hp = mulv(m, 0.56, 0, sd * 0.08), tp = mulv(m, -0.51, -0.02, sd * 0.15);
        const H = proj(P, x + hp[0] * s, y + hp[1] * s, z + hp[2] * s), Tq = proj(P, x + tp[0] * s, y + tp[1] * s, z + tp[2] * s);
        if (toward > -0.2) { ctx.fillStyle = rgbaQ('#fff1c4', 0.55 + 0.3 * Math.max(0, toward)); ctx.fillRect(H[0] - 0.8, H[1] - 0.8, 1.6, 1.6); }   // point lights
        if (toward < 0.2) { ctx.fillStyle = rgbaQ('#ff6a5c', 0.6); ctx.fillRect(Tq[0] - 0.7, Tq[1] - 0.7, 1.4, 1.4); }
        if (haz > 0.02) { const sp = mulv(m, 0, -0.05, sd * 0.21), Sp = proj(P, x + sp[0] * s, y + sp[1] * s, z + sp[2] * s); ctx.fillStyle = rgbaQ('#ffb547', haz); ctx.fillRect(Sp[0] - 0.8, Sp[1] - 0.8, 1.6, 1.6); }
      }
      ctx.globalAlpha = 1;
      if (ARENA_PROBE) ARENA_PROBE.push(['car:' + i + ':' + Math.round(s), proj(P, x, y, z).slice(0, 2), s * iz, alpha]);
    }
    // the far wire lanes: tiny cars on two lanes that run into depth on each side, ending before the
    // boss column; two speeds crossfade (P2 slows the city's traffic to half)
    const WIRE = [{ n: 5, per: 30, a: [-0.06, 0.335, 8], b: [0.29, 0.305, 15] }, { n: 5, per: 33, a: [1.06, 0.325, 8], b: [0.72, 0.3, 15] }];
    function wire(ctx, w, h, t, F, sp, al) {
      const P = VP(w, h);
      for (const L of WIRE) {
        const A = W3(P, L.a[0] * w, L.a[1] * h, L.a[2]), B = W3(P, L.b[0] * w, L.b[1] * h, L.b[2]);
        for (let i = 0; i < L.n; i++) {
          let q = fract(i / L.n + hash(i * 7.3 + L.n) * 0.1 + t * sp * F.amb / L.per); if (F.rd) q = 0.3 + q * 0.4;
          const [sx, sy] = proj(P, lerp(A[0], B[0], q), lerp(A[1], B[1], q), lerp(A[2], B[2], q));
          const a = clamp01(q / 0.08) * clamp01((1 - q) / 0.15) * al, toward = L.a[0] < 0.5 ? 1 : -1;
          if (a < 0.02) continue;
          ctx.globalAlpha = a; ctx.fillStyle = '#fff1c4'; ctx.fillRect(sx + toward, sy, 1.8, 1.2); ctx.fillStyle = '#ff6a5c'; ctx.fillRect(sx - toward * 2.5, sy, 1.6, 1.2); ctx.globalAlpha = 1;
          if (ARENA_PROBE) ARENA_PROBE.push(['wire:' + L.a[0] + ':' + i, [sx, sy], 2, a]);
        }
      }
    }
    function swingCars(ctx, w, h, t, F, near, sp, al, haz) {
      const P = VP(w, h), C = W3(P, SWING.cx * w, SWING.cy * h, SWING.cz), R = SWING.rad * P.F, s = h * 0.18;
      for (let i = 0; i < SWING.n; i++) {
        let q = fract(i / SWING.n + t * sp * F.amb / SWING.per); if (F.rd) q = 0.45 + (q - 0.5) * 0.15;
        const th = Math.PI * (0.55 + 1.45 * q);
        const x = C[0] + R * Math.cos(th), z = C[2] + R * Math.sin(th), y = C[1] + Math.sin(t * 1.1 + i) * s * 0.03;
        if ((z < C[2]) !== near) continue;
        const a = clamp01(q / 0.07) * clamp01((1 - q) / 0.07) * al; if (a < 0.02) continue;
        car(ctx, P, x, y, z, -Math.sin(th), Math.cos(th), -0.32, s, i, a, haz);
      }
    }
    // the maglev: six linked cars glide along a curved elevated track in the left third once every
    // 50 s, banking through the bend, behind one tower and in front of the next, into depth by x 0.30
    const MAG = (() => { const S = new Shape(); S.part([[-0.5, -0.12, -0.14], [0.5, -0.12, -0.14], [0.5, -0.12, 0.14], [-0.5, -0.12, 0.14], [-0.5, 0.1, -0.16], [0.5, 0.1, -0.16], [0.5, 0.1, 0.16], [-0.5, 0.1, 0.16]],
      [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2]], ['#7b84b8', '#2a2d50', '#4c5288', '#4c5288', '#3a3f70', '#3a3f70']);
      S.box(-0.46, 0.46, -0.02, 0.03, -0.165, -0.155, '#3fe8ff', true); S.box(-0.46, 0.46, -0.02, 0.03, 0.155, 0.165, '#3fe8ff', true); return S.build(); })();
    function maglev(ctx, w, h, t, F, e) {
      if (F.quality < 2) return;
      const per = 50, dur = 26, ph = ((t + 12) % per + per) % per; if (ph > dur) return;
      const q0 = ph / dur, qh = F.rd ? 0.45 + (q0 - 0.5) * 0.1 : q0;
      const P = VP(w, h), A = W3(P, -0.1 * w, 0.475 * h, 3.4), Bc = W3(P, 0.13 * w, 0.47 * h, 3.9), C = W3(P, 0.29 * w, 0.42 * h, 8);
      const at = (q) => { q = clamp01(q); const a = (1 - q) * (1 - q), b = 2 * q * (1 - q), c = q * q; return [a * A[0] + b * Bc[0] + c * C[0], a * A[1] + b * Bc[1] + c * C[1], a * A[2] + b * Bc[2] + c * C[2]]; };
      const fade = clamp01(q0 / 0.06) * clamp01((1 - q0) / 0.18) * 0.95;
      const occ = e.magOcc, cars = [];
      for (let i = 0; i < 6; i++) {
        const q = qh * 1.25 - i * 0.045; if (q < 0 || q > 1) continue;
        const p = at(q), p2 = at(q + 0.01), s = h * 0.075;
        cars.push({ p, d: [p2[0] - p[0], p2[2] - p[2]], s, bank: -0.25 * Math.sin(Math.PI * clamp01(q)), z: p[2] });
      }
      cars.sort((a, b) => b.z - a.z);
      const zOcc = occ ? occ.z : -1, draw = (c) => { const m = rot3(yawOf(c.d[0], c.d[1]), 0, c.bank); ctx.globalAlpha = fade * clamp01((0.31 * w - proj(P, c.p[0], c.p[1], c.p[2])[0]) / (0.03 * w)); drawMesh(ctx, MAG, { x: c.p[0], y: c.p[1], z: c.p[2], s: c.s, m }, P, CARLIGHT); ctx.globalAlpha = 1; };
      for (const c of cars) if (c.z > zOcc) draw(c);
      if (occ && cars.some((c) => c.z > zOcc)) {                  // the tower it passes behind is laid back over it
        const [x0, y0, ww, hh] = occ.r, pe = e.planes[3].day, wl = e.midWin;
        ctx.drawImage(pe.c, x0 * pe.dpr, (y0 - pe.y0) * pe.dpr, ww * pe.dpr, hh * pe.dpr, x0, y0, ww, hh);
        ctx.drawImage(wl.c, x0 * wl.dpr, (y0 - wl.y0) * wl.dpr, ww * wl.dpr, hh * wl.dpr, x0, y0, ww, hh);
      }
      for (const c of cars) if (c.z <= zOcc) draw(c);
      if (ARENA_PROBE) { const p = at(qh * 1.25 - 0.1); ARENA_PROBE.push(['maglev', proj(P, p[0], p[1], p[2]).slice(0, 2), h * 0.075 * P.F / p[2], fade]); }
    }
    // searchlights: two, on the outer spires; real 3-D beams that shorten and open into a pool as they
    // swing toward us. Their far ends stay out of the boss column and the HUD boxes.
    function searchlights(ctx, w, h, t, F) {
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const dim = F.cityK;
      for (let i = 0; i < 2; i++) {
        const bx = w * [0.14, 0.87][i], by = h * 0.44, sp = F.amb;
        const lean = i ? -0.06 - 0.14 * (0.5 + 0.5 * Math.sin(t * 0.07 * sp + 1.7)) : -0.04 + 0.34 * (0.5 + 0.5 * Math.sin(t * 0.06 * sp)), tw = 0.6 * Math.sin(t * 0.05 * sp + i * 2);
        const d = norm3([Math.sin(lean), -Math.cos(lean) * Math.cos(tw * 0.5), Math.sin(tw)]);
        const L = h * 0.25 * Math.hypot(d[0], d[1]), ex = bx + d[0] / Math.hypot(d[0], d[1]) * L, ey = by + d[1] / Math.hypot(d[0], d[1]) * L, toward = Math.max(0, -d[2]);
        const a = (0.1 + 0.08 * toward) * dim;
        beam(ctx, bx, by, ex, ey, L * 0.22, '#c8d2ff', a, 0.08);
        if (toward > 0.3) glow(ctx, bx, by, h * 0.025 * toward, '#dfe6ff', 0.25 * toward * dim);
        if (ARENA_PROBE) ARENA_PROBE.push(['search', [ex, ey], 0, a]);
      }
      ctx.restore();
    }
    // the hologram: a wireframe icosahedron with an orbit ring, turning in 3-D (1.1x)
    const ICO = (() => { const R = icoRock(1, 0); const E = new Set(), out = []; for (const f of R.F) for (let i = 0; i < 3; i++) { const a = f[i], b = f[(i + 1) % 3], k = Math.min(a, b) * 32 + Math.max(a, b); if (!E.has(k)) { E.add(k); out.push([a, b]); } } return { V: R.V, E: out }; })();
    const ICOV = ICO.V.map(() => [0, 0, 0]), ICOE = ICO.E.map(() => [0, 0, 0]);
    function hologram(ctx, w, h, t, F, e) {
      if (!e.holo) return;
      const [hx, hy0, s] = e.holo, hy = hy0 + Math.sin(t * 0.5 * F.amb) * s * 0.03, m = rot3(t * 0.08 * F.amb, 0.35, 0.2 + 0.1 * Math.sin(t * 0.05 * F.amb)), k0 = F.cityK;   // one slow turn every 80 s
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = 0.55 * k0;     // dimmed: it turns behind the fight
      const beamG = e.holoBeam || (e.holoBeam = (() => { const g = ctx.createLinearGradient(0, h * 0.4, 0, hy0); g.addColorStop(0, 'rgba(63,232,255,0.2)'); g.addColorStop(1, 'rgba(63,232,255,0.02)'); return g; })());
      ctx.fillStyle = beamG; poly(ctx, [hx - s * 0.1, h * 0.4, hx + s * 0.1, h * 0.4, hx + s * 1.1, hy + s * 0.5, hx - s * 1.1, hy + s * 0.5]);
      for (let i = 0; i < ICO.V.length; i++) { const v = ICO.V[i]; ICOV[i][0] = m[0] * v[0] + m[1] * v[1] + m[2] * v[2]; ICOV[i][1] = m[3] * v[0] + m[4] * v[1] + m[5] * v[2]; ICOV[i][2] = m[6] * v[0] + m[7] * v[1] + m[8] * v[2]; }
      for (let i = 0; i < ICO.E.length; i++) { const [a, b] = ICO.E[i]; ICOE[i][0] = a; ICOE[i][1] = b; ICOE[i][2] = (ICOV[a][2] + ICOV[b][2]) / 2; }
      ICOE.sort((p, q) => q[2] - p[2]);
      for (const [a, b, z] of ICOE) {
        const k = clamp01(0.5 - z * 0.5);
        ctx.strokeStyle = rgbaQ('#3fe8ff', 0.16 + 0.44 * k); ctx.lineWidth = Math.max(0.8, s * (0.012 + 0.022 * k));
        ctx.beginPath(); ctx.moveTo(hx + ICOV[a][0] * s * 0.62, hy + ICOV[a][1] * s * 0.62); ctx.lineTo(hx + ICOV[b][0] * s * 0.62, hy + ICOV[b][1] * s * 0.62); ctx.stroke();
      }
      const rn = mulv(m, 0, 1, 0.25);
      ctx.globalCompositeOperation = 'source-over';
      discEllipse(ctx, hx, hy, s * 0.95, norm3(rn)); ctx.strokeStyle = 'rgba(255,63,180,0.5)'; ctx.lineWidth = Math.max(1, s * 0.03); ctx.stroke();
      ctx.fillStyle = 'rgba(255,63,180,0.45)'; disc(ctx, hx, hy, Math.min(1.6, s * 0.09));
      ctx.restore();
    }

    // ---- THE NINE CROWNS: the city is the fight clock. Every 66.7 s one crown dies (outside-in,
    // alternating sides): its halo slows and dims over 2 s, then its needle's windows go out top-down
    // over 3 s and its district browns out. The ninth dies at 10:00: blackout, and the Hydra escapes.
    // Each volley relights one dead district for good (innermost first); the crowns stay dead.
    function cityState(F, t) {
      const c = F.clock, S = { crown: new Array(9), spireWin: new Array(9), dist: new Array(9), mag: new Array(9), dead: 0, deadList: [] };
      for (let k = 0; k < 9; k++) {
        const si = DEATH[k], tEnd = (600 / 9) * (k + 1), t0 = tEnd - 5;
        S.crown[si] = 1 - smooth(clamp01((c - t0) / 2));
        S.spireWin[si] = 1 - clamp01((c - t0 - 2) / 3);
        S.dist[si] = 1 - 0.8 * smooth(clamp01((c - t0 - 2) / 3));
        S.mag[si] = 0;
        if (c >= tEnd - 0.001) { S.dead++; S.deadList.push(si); }
      }
      // volleys push the blackout back: innermost dead districts relight first
      const relit = Math.min(F.tally.volleys, S.dead);
      if (relit > 0) {
        const order = S.deadList.slice().sort((a, b) => Math.abs(SPIRES[a][0] - 0.5) - Math.abs(SPIRES[b][0] - 0.5));
        let V = null; for (const R of F.reacts) if (R.kind === 'volley') V = R;
        for (let j = 0; j < relit; j++) S.dist[order[j]] = j === relit - 1 && V ? Math.max(S.dist[order[j]], clamp01((V.age - 0.2) / 1.5)) : 1;
      }
      // P3 rolling brownouts: one district band dims to 55% every 8 s (dimming only)
      const p3 = F.mood([0, 0, 1]);
      if (p3 > 0.01) { const ref = isFinite(F.phaseAt) ? F.phaseAt : 0, u = (t - ref) / 8, d = ((Math.floor(u) % 9) + 9) % 9; S.dist[d] *= 1 - 0.45 * p3 * Math.sin(Math.PI * (u - Math.floor(u))); }
      // the mega: the city's power is pulled in (edges to centre, 0 - 0.8 s); each living crown flips
      // magenta as a neck locks; the city relights magenta and cyan at 4.4 - 5.4 s and keeps it at 60%
      S.grade = 0;
      if (F.mega) {
        const fu = F.fusion == null ? 99 : F.fusion;
        const live = []; for (let i = 0; i < 9; i++) if (S.crown[i] > 0.5) live.push(i);
        live.sort((a, b) => Math.abs(SPIRES[a][0] - 0.5) - Math.abs(SPIRES[b][0] - 0.5));
        live.forEach((si, j) => { const at = j < FLIP.length ? FLIP[j] : 4.4; S.mag[si] = F.rd ? smooth(clamp01((fu - at) / 1.5)) : smooth(clamp01((fu - at) / 0.4)); });
        for (let i = 0; i < 9; i++) {
          const cx = (EDGES[i] + EDGES[i + 1]) / 2, delay = F.rd ? 0 : 0.8 * (1 - Math.abs(cx - 0.5) / 0.5) * 0.8;   // reduced: one slow dim, no waves
          const off = fu < 6 ? clamp01((fu - delay) / (F.rd ? 1.5 : 0.25)) * (1 - smooth(clamp01((fu - 4.4) / (F.rd ? 1.5 : 0.6)))) : 0;
          S.dist[i] *= 1 - off * 0.85;
        }
        S.grade = fu < 6 ? smooth(clamp01((fu - 4.4) / 0.6)) : 0.6 + 0.4 * (1 - smooth(clamp01((fu - 6) / 2)));
      }
      // the win: power returns in a warm wave from the arena outward; every crown relights centre-out
      S.warm = 0;
      if (F.end && F.end.kind === 'defeat') {
        const a = F.end.age;
        for (let i = 0; i < 9; i++) { const d = Math.abs(SPIRES[i][0] - 0.5), k = smooth(clamp01((a - d * 4) / 0.8)); S.crown[i] = Math.max(S.crown[i], k); S.spireWin[i] = Math.max(S.spireWin[i], k); S.dist[i] = Math.max(S.dist[i], k); S.mag[i] *= 1 - k; }
        S.warm = Math.sin(Math.PI * clamp01(a / 4));
      }
      if (F.end && F.end.kind === 'escape') { const k = smooth(clamp01(F.end.age / 2)); for (let i = 0; i < 9; i++) { S.crown[i] *= 1 - k; S.dist[i] *= 1 - 0.8 * k; } }
      let sum = 0; for (let i = 0; i < 9; i++) sum += S.dist[i]; S.lit = sum / 9;
      return S;
    }
    const cityOf = (F, t) => F.city || (F.city = cityState(F, t));
    // a crown: a segmented holographic halo ring turning about its needle's tip (0.05 rev/s), its back
    // half behind the needle and its front half in front; the near arc brighter
    function crownArc(ctx, x, y, R, ry, tilt, ph, alpha, col, front) {
      for (let k = 0; k < 6; k++) {
        const a0 = ph + k / 6 * TAU, a1 = a0 + 0.62;
        const mid = (a0 + a1) / 2, isFront = Math.sin(mid) > 0; if (isFront !== front) continue;
        ctx.strokeStyle = rgbaQ(col, alpha * (front ? 1 : 0.5)); ctx.lineWidth = front ? 1.6 : 1.1;
        ctx.beginPath(); ctx.ellipse(x, y, R, ry, tilt, a0, a1); ctx.stroke();
      }
    }
    function animSpires(ctx, w, h, t, o, e, dark, F) {
      const S = cityOf(F, t);
      if (!e.spireWin) return;
      const L = e.spireWin, pe = e.planes[1].day;
      const C = [];
      for (let i = 0; i < 9; i++) {                                           // the back halves, behind the needles
        const a = S.crown[i] * 0.35; C.push(null); if (a < 0.01) continue;
        const x = SPIRES[i][0] * w, y = SPIRES[i][1] * h - h * 0.012, R = w * 0.017, ry = R * (0.26 + 0.04 * Math.sin(t * 0.21 + i)), tilt = 0.06 * Math.sin(t * 0.13 + i * 1.7);
        const c = C[i] = [x, y, R, ry, tilt, TAU * 0.05 * F.amb * t + i * 0.7, a, mix(i % 2 ? '#7ff0ff' : '#ffe08a', '#ff3fb4', S.mag[i])];
        crownArc(ctx, c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], false);
        const [rx, ry0, rw] = e.spireRect[i];                                  // the needle's tip laid back over the back arc
        ctx.drawImage(pe.c, rx * pe.dpr, (ry0 - pe.y0) * pe.dpr, rw * pe.dpr, h * 0.05 * pe.dpr, rx, ry0, rw, h * 0.05);
      }
      for (let i = 0; i < 9; i++) {
        const [rx, ry, rw, rh] = e.spireRect[i], k = S.spireWin[i]; if (k <= 0.01) continue;
        const cut = (1 - k) * rh, y0 = ry + cut, hh = rh - cut;                // the windows go out from the top down
        ctx.drawImage(L.c, rx * L.dpr, (y0 - L.y0) * L.dpr, rw * L.dpr, hh * L.dpr, rx, y0, rw, hh);
      }
      for (let i = 0; i < 9; i++) {                                           // the front halves, in front
        const c = C[i]; if (!c) continue;
        crownArc(ctx, c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], true);
        glow(ctx, c[0], c[1], c[2] * 0.8, c[7], 0.08 * S.crown[i]);
      }
    }
    // the windows of a plane, district by district (brownouts, relights, the mega's waves)
    function districtWindows(ctx, w, h, L, S, k) {
      for (let i = 0; i < 9; i++) {
        const a = clamp01(S.dist[i]) * k; if (a < 0.01) continue;
        const x0 = EDGES[i] * w, x1 = EDGES[i + 1] * w;
        ctx.globalAlpha = a; ctx.drawImage(L.c, x0 * L.dpr, 0, (x1 - x0) * L.dpr, L.c.height, x0, L.y0, x1 - x0, L.c.height / L.dpr);
      }
      ctx.globalAlpha = 1;
    }
    // the EMP pulse (boss): a ring of darkness spreads through the far city's windows in perspective;
    // windows relight behind it
    function farWindows(ctx, w, h, t, F, e, S) {
      const L = e.farWin; if (!L) return;
      let emp = null; for (const R of F.reacts) if (R.kind === 'boss') emp = R;
      if (!emp) { districtWindows(ctx, w, h, L, S, 1); return; }
      if (F.rd) { districtWindows(ctx, w, h, L, S, 1 - 0.5 * env(emp, 0.5, 1)); return; }   // reduced: an in-place dim
      const cx = F.boss.x01 * w, cy = h * 0.5, q = clamp01(emp.age / 1.5), R1 = Math.max(2, w * 0.75 * q), R0 = Math.max(1, R1 - w * 0.16), ry = 0.22;
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.ellipse(cx, cy, R1, R1 * ry, 0, 0, TAU); ctx.clip('evenodd');
      districtWindows(ctx, w, h, L, S, 1); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, R1, R1 * ry, 0, 0, TAU); ctx.moveTo(cx + R0, cy); ctx.ellipse(cx, cy, R0, R0 * ry, 0, 0, TAU); ctx.clip('evenodd');
      districtWindows(ctx, w, h, L, S, 0.15); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, R0, R0 * ry, 0, 0, TAU); ctx.clip();
      districtWindows(ctx, w, h, L, S, 0.15 + 0.85 * clamp01((emp.age - 0.5) / 1.5)); ctx.restore();
    }
    // impact: a shock ripple, the near windows within a small ellipse dip dark and come back (1.5 s)
    function nearWindows(ctx, w, h, t, F, e, S) {
      const L = e.nearWin; if (!L) return;
      const rip = []; for (const R of F.reacts) if (R.kind === 'impact' && R.age < 1.6) rip.push(R);
      const blit = () => districtWindows(ctx, w, h, L, S, 1);
      if (!rip.length) { blit(); return; }
      const el = (R) => ripEl(R, w, h);                                  // (P6) an extension's impact: behind its lane
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, w, h); for (const R of rip) { const [x, y, a, b] = el(R); ctx.moveTo(x + a, y); ctx.ellipse(x, y, a, b, 0, 0, TAU); } ctx.clip('evenodd'); blit(); ctx.restore();
      for (const R of rip) {
        const [x, y, a, b] = el(R), dip = clamp01(R.age / 0.4) * clamp01((1.6 - R.age) / 1.1);
        ctx.save(); ctx.beginPath(); ctx.ellipse(x, y, a, b, 0, 0, TAU); ctx.clip(); districtWindows(ctx, w, h, L, S, 1 - 0.75 * dip); ctx.restore();
      }
    }
    // window life: about six far windows a minute fade on or off (2 s fades)
    function windowLife(ctx, w, h, t, F, e) {
      if (F.quality < 2 || !e.lifeWin || !e.lifeWin.length) return;
      for (let j = 0; j < 2; j++) {
        const slot = Math.floor(t / 10 + j * 0.5), ph = t / 10 + j * 0.5 - slot, Wn = e.lifeWin[Math.floor(hash(slot * 3.1 + j) * e.lifeWin.length)];
        const on = hash(slot * 1.7 + j) < 0.5, k = smooth(clamp01(ph * 10 / 2)) * (1 - smooth(clamp01((ph * 10 - 8) / 2)));
        const [x, y, ww, hh] = Wn; if (inHud(x / w, y / h, 0.02)) continue;
        ctx.fillStyle = on ? rgbaQ('#6a5a9a', 0.7 * k) : rgbaQ('#120f30', 0.85 * k); ctx.fillRect(x, y, ww, hh);
      }
    }
    // a pulse of light up (or a spark down) one neon strip
    function stripPulse(ctx, h, s, q, col, a, up, rd) {
      const [x, top] = s, y = up ? lerp(h * 0.78, top, q) : lerp(top, h * 0.78, q);
      if (rd) { ctx.fillStyle = rgbaQ(col, 0.22 * a); ctx.fillRect(x - 1, top, 3, h * 0.78 - top); return; }
      glow(ctx, x + 1, y, h * 0.03, col, 0.09 * a); ctx.fillStyle = rgbaQ(col, 0.16 * a); ctx.fillRect(x - 0.5, y - h * 0.012, 2, h * 0.024);
    }
    function nearStrips(F, w, h, e, R, n) {
      // (P6) an event in an extension is answered by the neon behind its lane (laneK), the extension's own strips among
      // them; an event in the frame exactly as approved
      const inF = R.x01 >= 0 && R.x01 <= 1, x01 = inF ? R.x01 : laneK(R.x01, MID_K), list = inF ? e.strips : skyExt(e, w, h).strips;
      return list.filter((s) => !nearBoss(F, w, h, s[0], (s[1] + h * 0.7) / 2) && Math.abs(s[0] / w - F.boss.x01) > 0.12).sort((a, b) => Math.abs(a[0] / w - x01) - Math.abs(b[0] / w - x01)).slice(0, n);
    }
    // the billboard is hijacked in P2: its sunset crossfades into a magenta wireframe three-headed
    // emblem (no text)
    function billboard(ctx, w, h, t, F, e) {
      if (!e.board) return;
      const [x0, bt, bw, bh, u] = e.board, k = F.mood([0, 1, 1]) * (F.end && F.end.kind === 'defeat' ? 1 - clamp01(F.end.age / 2) : 1);
      glow(ctx, x0 + bw / 2, bt + bh / 2, bw * 0.7, '#ff3fb4', 0.1 * F.cityK);
      if (k < 0.01) return;
      ctx.save(); ctx.globalAlpha = k; ctx.fillStyle = '#0c0a22'; ctx.fillRect(x0 + u, bt + u, bw - 2 * u, bh - 2 * u);
      ctx.strokeStyle = '#ff3fb4'; ctx.lineWidth = Math.max(1, u * 0.28); ctx.lineJoin = 'round';
      const cx = x0 + bw / 2, cy = bt + bh * 0.62, s = bh * 0.22;
      for (const [dx, dy] of [[-1.15, -0.25], [0, -0.75], [1.15, -0.25]]) {        // three heads on three necks
        const hx = cx + dx * s * 1.4, hy = cy + dy * s * 1.3;
        ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.9); ctx.quadraticCurveTo(cx + dx * s * 0.4, cy, hx, hy + s * 0.3); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(hx - s * 0.45, hy + s * 0.2); ctx.lineTo(hx, hy - s * 0.35); ctx.lineTo(hx + s * 0.45, hy + s * 0.2); ctx.lineTo(hx, hy + s * 0.05); ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
    }
    // city grades: P2's magenta, the mega's magenta and cyan, the win's warm wave; the dimming haze
    // (P6) over x0..x1 (default the frame; the extension carries it on over its span)
    function cityGrade(ctx, w, h, F, S, e, x0, x1) {
      if (x0 == null) { x0 = 0; x1 = w; }
      if (!e.gradeM) { const g = ctx.createLinearGradient(0, h * 0.15, 0, h * 0.8); g.addColorStop(0, 'rgba(255,63,180,0)'); g.addColorStop(0.6, 'rgba(255,63,180,1)'); g.addColorStop(1, 'rgba(255,63,180,0.6)'); e.gradeM = g;
        const c = ctx.createLinearGradient(0, h * 0.15, 0, h * 0.8); c.addColorStop(0, 'rgba(63,232,255,0.8)'); c.addColorStop(0.5, 'rgba(63,232,255,0)'); c.addColorStop(1, 'rgba(255,63,180,0.9)'); e.gradeC = c;
        const wv = ctx.createLinearGradient(0, h * 0.2, 0, h * 0.8); wv.addColorStop(0, 'rgba(255,190,110,0)'); wv.addColorStop(1, 'rgba(255,190,110,1)'); e.gradeW = wv; }
      const dead = Math.max(0, 1 - S.lit);                                  // the haze glow drops a notch per dead district
      if (dead > 0.01) { ctx.fillStyle = rgbaQ('#07051a', 0.3 * dead); ctx.fillRect(x0, h * 0.15, x1 - x0, h * 0.65); }
      ctx.save(); ctx.globalCompositeOperation = 'screen';
      const p2 = F.mood([0, 1, 1]) * (1 - S.grade);
      if (p2 > 0.01) { ctx.globalAlpha = 0.09 * p2; ctx.fillStyle = e.gradeM; ctx.fillRect(x0, h * 0.15, x1 - x0, h * 0.65); }
      if (S.grade > 0.01) { ctx.globalAlpha = 0.11 * S.grade; ctx.fillStyle = e.gradeC; ctx.fillRect(x0, h * 0.15, x1 - x0, h * 0.65); }
      if (S.warm > 0.01) { ctx.globalAlpha = 0.08 * S.warm; ctx.fillStyle = e.gradeW; ctx.fillRect(x0, h * 0.2, x1 - x0, h * 0.6); }
      ctx.restore();
    }

    function animSky(ctx, w, h, t, o, e, dark, F) {
      const S = cityOf(F, t); F.cityK = 0.35 + 0.65 * S.lit;
      const p3 = F.mood([0, 0, 1]) + 0.6 * (1 - S.lit);                      // the moon brightens as the city dies
      if (p3 > 0.01) glow(ctx, w * 0.84, h * 0.14, h * 0.17, '#b9c6ff', Math.min(0.14, 0.09 * p3));
      searchlights(ctx, w, h, t, F);
    }
    function animFar(ctx, w, h, t, o, e, dark, F) {
      const S = cityOf(F, t), p2 = F.mood([0, 1, 1]), go = F.cityK;
      farWindows(ctx, w, h, t, F, e, S);
      windowLife(ctx, w, h, t, F, e);
      if (1 - p2 > 0.02) wire(ctx, w, h, t, F, 1, (1 - p2) * go);
      if (p2 > 0.02) wire(ctx, w, h, t, F, 0.5, p2 * go);
    }
    function animMid(ctx, w, h, t, o, e, dark, F) {
      const S = cityOf(F, t), p2 = F.mood([0, 1, 1]), go = F.cityK;
      if (e.midWin) districtWindows(ctx, w, h, e.midWin, S, 1);
      if (e.signs) for (let i = 0; i < e.signs.length; i++) { const [sx, sy, sw, sh, col] = e.signs[i]; if (Math.abs((sx + sw / 2) / w - 0.5) < 0.19) continue; glow(ctx, sx + sw / 2, sy + sh / 2, sh * 0.8, col, (0.1 + 0.05 * Math.sin(t * 0.9 * F.amb + i)) * go); }
      if (e.spiresMid) for (let i = 0; i < e.spiresMid.length; i++) {
        const b = 0.5 + 0.5 * Math.sin(t * 1.1 + i * 1.7);
        ctx.fillStyle = '#ff3b4a'; ctx.fillRect(e.spiresMid[i][0] - 1, e.spiresMid[i][1] - 1, 2, 2);
        glow(ctx, e.spiresMid[i][0], e.spiresMid[i][1], h * 0.012, '#ff3b4a', 0.1 + 0.25 * b * b);
      }
      hologram(ctx, w, h, t, F, e);
      maglev(ctx, w, h, t, F, e);
      if (1 - p2 > 0.02) swingCars(ctx, w, h, t, F, false, 1, (1 - p2) * go, 0);
      if (p2 > 0.02) swingCars(ctx, w, h, t, F, false, 0.5, p2 * go, p2);
      // reactions on the mid-plane neon: a volley's cyan surge, a weak spot's pulse, a minion's spark
      if (e.strips) for (const R of F.reacts) {
        if (R.kind === 'volley') for (const s of nearStrips(F, w, h, e, R, 2)) stripPulse(ctx, h, s, clamp01(R.age / 1.2), '#3fe8ff', env(R, 0.4, 0.8), true, F.rd);
        else if (R.kind === 'weak') for (const s of nearStrips(F, w, h, e, R, 1)) stripPulse(ctx, h, s, clamp01(R.age / 0.6), '#bff6ff', env(R, 0.4, 0.8), true, F.rd);
        else if (R.kind === 'minion') for (const s of nearStrips(F, w, h, e, R, 1)) stripPulse(ctx, h, s, clamp01(R.age / 1.4), '#ff6ad5', env(R, 0.4, 1), true, F.rd);
      }
    }
    function animNear(ctx, w, h, t, o, e, dark, F) {
      const S = cityOf(F, t), p2 = F.mood([0, 1, 1]), go = F.cityK;
      nearWindows(ctx, w, h, t, F, e, S);
      billboard(ctx, w, h, t, F, e);
      if (e.beacon) { const b = 0.5 + 0.5 * Math.sin(t * 1.1); ctx.fillStyle = '#ff3b4a'; disc(ctx, e.beacon[0], e.beacon[1], Math.max(1.2, h * 0.004)); glow(ctx, e.beacon[0], e.beacon[1], h * 0.028, '#ff3b4a', 0.1 + 0.3 * b * b); }
      if (1 - p2 > 0.02) swingCars(ctx, w, h, t, F, true, 1, (1 - p2) * go, 0);
      if (p2 > 0.02) swingCars(ctx, w, h, t, F, true, 0.5, p2 * go, p2);
      cityGrade(ctx, w, h, F, S, e);
    }
    // landing lights on the central deck breathe in a slow wave (no blinking)
    function mid(ctx, w, h, t, o, e, dark, gyNow, F) {
      for (let k = 0; k < 8; k++) {
        const x = w * (0.405 + k * 0.027), y = 0.686 * h - h * 0.0035, v = 0.5 + 0.5 * Math.sin(t * 1.4 * F.amb - k * 0.7);
        ctx.fillStyle = rgbaQ('#ffd27a', 0.3 + 0.6 * v); ctx.fillRect(x - 1, y - 1, 2.2, 2.2);
        if (v > 0.6) glow(ctx, x, y, h * 0.012, '#ffb547', 0.3 * (v - 0.6) / 0.4);
      }
    }
    // the neon pools on the roofs dim with the city; cold moonlight on the roof edges grows late
    function grade(ctx, w, h, t, o, e, F) {
      const S = cityOf(F, t), dead = 1 - S.lit; if (dead < 0.01) return;
      ctx.save(); ctx.clip(e.below);
      for (const R of ROOFS) {
        const a = Math.max(0, R.a * w), b = Math.min(w, R.b * w), y = R.y * h;
        ctx.fillStyle = rgbaQ('#0a0820', 0.45 * dead); ctx.fillRect(a, y + 1, b - a, h * 0.03);
        ctx.fillStyle = rgbaQ('#b8c6ff', 0.3 * dead); ctx.fillRect(a, y, b - a, Math.max(1, h * 0.002));
      }
      // (P6) the extension's deck carries the outer roofs on at their heights, so it dims and catches the moon with them
      deckGrade(ctx, h, WX0 * w - 2, 0, ROOFS[0].y * h, dead);
      deckGrade(ctx, h, w, WX1 * w + 2, ROOFS[ROOFS.length - 1].y * h, dead);
      ctx.restore();
    }
    function deckGrade(ctx, h, a, b, y, dead) {
      ctx.fillStyle = rgbaQ('#0a0820', 0.45 * dead); ctx.fillRect(a, y + 1, b - a, h * 0.03);
      ctx.fillStyle = rgbaQ('#b8c6ff', 0.3 * dead); ctx.fillRect(a, y, b - a, Math.max(1, h * 0.002));
    }

    // ---- THE WIDENED WORLD (task P6; spec 3.7) ---------------------------------------------------------------
    // Past each seam the outer roofs carry on as one long level deck at their own heights (EXT_GROUND: no gap, the
    // four approved drops stay in the frame), more towers and neon stand behind it on the far, mid and near planes
    // (towers without crowns: the nine crowns stay the signature), and each world end closes with a sheer tower wall
    // on the near plane. The approved towers that cross a seam are replayed (towers() run again with a recording
    // context, so its own random sequence places them as the approved bitmaps and window layers hold them); the
    // extension's own towers stand behind them. The extension's windows are baked lit with its towers, and the city's
    // clock reaches them through a window veil: the plane's own body colour (and its lit strip's) laid over their
    // window areas at alpha a fades a window exactly as the approved window layer does at 1 - a, and leaves the body
    // as it is. Each side follows its outermost district (0 on the left, 8 on the right), so the brownouts, relights,
    // the mega's waves, the win and the escape run on across the seam, and so do the EMP ring (far) and the impact
    // ripples (near). An event in an extension is answered behind the lane it happened on (laneK, as on the Lunar
    // Rim): its ripple in the near windows, its pulse up the nearest mid-plane neon (the extension's strips among
    // them); in the frame the approved anchors answer, unchanged. Nothing new moves. The tower planes are tiled by
    // their reach (extReach), which keeps the arena inside its 64 MB.
    //
    // where on a plane of camera depth k an event at play x01 q is seen from its own lane: from the camera centred on
    // it at z 1, held inside the world for a frame-wide view (WB_GEOM.clampCam's rule)
    const laneK = (q, k) => q - (clamp(q, WX0 + 0.5, WX1 - 0.5) - 0.5) * (1 - k);
    // an impact's ripple in the near windows, [x, y, rx, ry] (px): in the frame the approved ellipse; in an extension
    // behind its lane, narrower and taller (the same area of windows, their centre held closer to the lane's)
    const ripEl = (R, w, h) => (R.x01 >= 0 && R.x01 <= 1 ? [R.x01 * w, h * 0.56, w * 0.07, h * 0.1] : [laneK(R.x01, NEAR_K) * w, h * 0.56, w * 0.05, h * 0.14]);
    // the seam band: the first MB frame px past each seam mirror the frame's own last MB px (the approved bitmap and
    // its window layer flipped about the seam), so the seam column has the frame's own texture on both sides (a
    // window or a tower edge that happens to end at the seam would otherwise leave a step there)
    const MB = 6;
    // how far past a seam each tower plane is built (x01): beyond what any view up to 2.2 frame widths wide shows
    const EXT_LIM = Object.freeze({ 2: 0.75, 3: 0.85, 4: 1.0 });
    const WALL_AT = 0.32, WALL_WIN = 0.44;   // the sheer wall's face, this far past each seam (near plane); its windows below 0.44 h
    // the extension's own towers per tower plane and side, in frame fractions (x and bw of its width; top, block and
    // spire of its height), from just past the seam outward, drawn by the plane's own towers() options; made once,
    // so they stand in the same place at every size. They start 0.012 past the seam, so nothing new reaches the seam
    // column (the approved tower crossing it is replayed in front of them). The near chain ends before the wall.
    function chainOf(i, side) {
      const T = TP[i].T, r = rng(6100 + i * 31 + side * 7), out = [], sg = side ? 1 : -1;
      const stop = i === 4 ? (side ? 1 + WALL_AT - 0.012 : -WALL_AT + 0.012) : side ? 1 + EXT_LIM[i] : -EXT_LIM[i];
      let x = side ? 1.012 : -0.012;
      while (side ? x < stop : x > stop) {
        const bw = T.minW + r() * (T.maxW - T.minW), top = T.minT + r() * (T.maxT - T.minT);
        if (i === 4 && (side ? x + bw > stop : x - bw < stop)) break;
        const q = { x: side ? x : x - bw, bw, top, block: null, spire: 0, neon: null, sign: null, seed: 7000 + i * 1000 + side * 500 + out.length };
        if (r() < 0.45) { q.block = Object.freeze([0.45 + r() * 0.3, 0.03 + r() * 0.05]); if (r() < 0.6) q.spire = 0.03 + r() * 0.05; }
        if (T.neon && r() < T.neon) q.neon = Object.freeze({ c: NEON[(r() * NEON.length) | 0], left: r() < 0.5, roof: r() < 0.5 });
        if (i === 3 && bw >= 0.04 && r() < 0.42) q.sign = Object.freeze({ fx: r() < 0.5 ? 0.08 : 0.66, sh: 0.07 + r() * 0.07, sy: 0.03 + r() * 0.05, col: NEON[(r() * NEON.length) | 0], seed: 9000 + side * 500 + out.length });
        out.push(Object.freeze(q));
        x += sg * (bw + (T.gap || 0) * r());
      }
      return Object.freeze(out);
    }
    const CHAIN = Object.freeze({ 2: [chainOf(2, 0), chainOf(2, 1)], 3: [chainOf(3, 0), chainOf(3, 1)], 4: [chainOf(4, 0), chainOf(4, 1)] });
    // the deck's building joints (x01), each a pilaster with a neon strip, so the long deck reads as buildings of one
    // height joined end to end
    const JOINTS = Object.freeze([0, 1].map((side) => {
      const r = rng(6400 + side), out = []; let x = side ? 1.2 + r() * 0.08 : -0.2 - r() * 0.08;
      while (side ? x < WX1 : x > WX0) { out.push(x); x += (side ? 1 : -1) * (0.24 + r() * 0.12); }
      return Object.freeze(out);
    }));
    const EXT_ANCHORS = Object.freeze([Object.freeze(['impact', 'the near towers\' windows behind each lane']), Object.freeze(['boss', 'the far city\'s windows: the EMP ring runs on through them'])]
      .concat([0, 1].flatMap((side) => CHAIN[3][side].filter((q) => q.neon).map((q) => Object.freeze(['strip', +(q.neon.left ? q.x : q.x + q.bw).toFixed(4)])))));

    // a context that records towers()'s fills ([x, y, w, h, style, alpha]) instead of drawing them
    function recorder() { return { ops: [], fillStyle: '#000000', globalAlpha: 1, fillRect(x, y, rw, rh) { this.ops.push([x, y, rw, rh, this.fillStyle, this.globalAlpha]); } }; }
    // the extension's geometry for one cache (frame px), per tower plane and side: the approved fills and windows that
    // cross the seam (replayed), the extension's own towers, the near wall, the neon strips and signs, the columns
    // that hold neon (no window veil and no window there: neon is never dimmed), and the window areas the veil covers
    // (body and lit strip apart, each veiled in its own colour); and the deck's replayed details (the left roof's edge
    // neon, the right roof's reflection pools that cross the seam)
    function skyExt(e, w, h) {
      if (e.skyX) return e.skyX;
      const X = { 2: [null, null], 3: [null, null], 4: [null, null], strips: null, deck: null };
      for (const i of [2, 3, 4]) {
        const P = TP[i], T = P.T, cw = Math.max(1.6, h * T.win), chh = cw * 1.5;
        const rg = recorder(), rw = recorder(), crossStrips = [];
        const AT = towers(rg, w, h, P.seed, Object.assign({ wg: rw, strips: crossStrips }, P.rec ? { rec: [] } : null, T));   // the approved call's own options (rec changes its sequence)
        for (let side = 0; side < 2; side++) {
          const cross = side ? (x, ww) => x + ww > w : (x) => x < 0;
          const S = { cw, chh, ops: [], win: [], own: [], wall: null, strips: [], signs: [], crossSigns: [], neonCols: [], body: new Path2D(), lit: new Path2D(), y0: h, vb: null, vl: null };
          for (const op of rg.ops) if (cross(op[0], op[2])) S.ops.push(op);
          for (const s of crossStrips) if (side ? s[0] + 3 > w : s[0] - 2 < 0) S.neonCols.push(s[0] - 2, s[0] + 3);
          for (const c of CHAIN[i][side]) {
            const q = { x: c.x * w, bw: c.bw * w, top: c.top * h, c }; S.own.push(q);
            if (c.neon) { const ex = c.neon.left ? q.x + 1 : q.x + q.bw - 2; S.strips.push([ex, q.top, c.neon.c]); S.neonCols.push(ex - 2, ex + 3); }
            if (c.sign) S.signs.push([q.x + q.bw * c.sign.fx, q.top + h * c.sign.sy, Math.max(6, q.bw * 0.26), h * c.sign.sh, c.sign.col, c.sign.seed]);
          }
          if (i === 4) {
            const f = (side ? 1 + WALL_AT : -WALL_AT) * w, far = (side ? 1 + EXT_LIM[4] + 0.05 : -EXT_LIM[4] - 0.05) * w;
            S.wall = { x0: side ? f : far, x1: side ? far : f, edge: f, sideW: w * 0.012 };
            S.neonCols.push(f - 2 - (side ? 0 : 3), f + 3 + (side ? 3 : 0));
          }
          if (i === 3) for (let k = 0; k < (e.signs || []).length; k++) { const s = e.signs[k]; if (side ? s[0] + s[2] * 1.4 > w : s[0] - s[2] * 0.4 < 0) S.crossSigns.push(k); }
          const NC = S.neonCols, clear = (x0, x1) => { for (let k = 0; k < NC.length; k += 2) if (x1 > NC[k] && x0 < NC[k + 1]) return false; return true; };
          S.clear = clear;
          // the window areas, less the neon columns and the seam band
          const NB = NC.concat(side ? [w - OV, w + MB] : [-MB, OV]);
          const area = (P2, x0, x1, y, yb) => {
            let segs = [[x0, x1]];
            for (let k = 0; k < NB.length; k += 2) {
              const n0 = NB[k], n1 = NB[k + 1], nx = [];
              for (const [s0, s1] of segs) { if (n1 <= s0 || n0 >= s1) nx.push([s0, s1]); else { if (n0 > s0) nx.push([s0, n0]); if (n1 < s1) nx.push([n1, s1]); } }
              segs = nx;
            }
            const b = yb == null ? h + 1 : yb;
            for (const [s0, s1] of segs) if (s1 - s0 > 0.01 && b > y) P2.rect(s0, y, s1 - s0, b - y);
            if (y < S.y0) S.y0 = y;
          };
          // the approved towers past the seam stand in front of the extension's own: [x0, x1, top] each (its side face
          // either way), so an own window behind one is never laid over it, and the veil there is the front tower's
          S.occ = [];
          for (const q of AT) if (cross(q.x, q.bw)) { const sd = Math.max(1, q.bw * 0.1 * Math.abs(q.x + q.bw / 2 - w / 2) / (w / 2)); S.occ.push(q.x - sd, q.x + q.bw + sd, q.top); }
          // an own tower's area, down only to the top of any approved tower in front of it
          const ownArea = (P2, x0, x1, y) => {
            let sp = [[x0, x1, h + 1]];
            for (let k = 0; k < S.occ.length; k += 3) {
              const o0 = S.occ[k], o1 = S.occ[k + 1], ot = S.occ[k + 2], nx = [];
              for (const [a0, a1, bt] of sp) { if (o1 <= a0 || o0 >= a1) { nx.push([a0, a1, bt]); continue; } if (o0 > a0) nx.push([a0, o0, bt]); nx.push([Math.max(a0, o0), Math.min(a1, o1), Math.min(bt, ot)]); if (o1 < a1) nx.push([o1, a1, bt]); }
              sp = nx;
            }
            for (const [a0, a1, bt] of sp) area(P2, a0, a1, y, bt);
          };
          const tower = (x, bw, top, own) => { const lw = Math.max(1, bw * 0.08), y = top + chh - 1, A2 = own ? ownArea : area; A2(S.body, x + cw, x + bw - lw, y); A2(S.lit, x + bw - lw, x + bw, y); };
          for (const q of AT) if (cross(q.x, q.bw)) tower(q.x, q.bw, q.top, false);
          for (const q of S.own) tower(q.x, q.bw, q.top, true);
          if (S.wall) area(S.body, S.wall.x0 + cw, S.wall.x1 - cw, WALL_WIN * h - 1);
          for (const op of rw.ops) if (cross(op[0], op[2]) && clear(op[0], op[0] + op[2])) S.win.push([op[0], op[1], op[2], op[3], T.wc.indexOf(op[4]), op[5]]);
          // the seam band's windows (the frame's last ones, mirrored) join the body's veil, each grown to whole px and 1 px
          // more (a window's antialiased edge and the tile's resampling reach past its rect; the veil leaves body unchanged)
          for (const op of rw.ops) {
            const m0 = side ? 2 * w - op[0] - op[2] : -op[0] - op[2], a0 = Math.max(Math.floor(m0) - 1, side ? w : -MB), a1 = Math.min(Math.ceil(m0 + op[2]) + 1, side ? w + MB : 0);
            const y0 = Math.floor(op[1]) - 1, y1 = Math.ceil(op[1] + op[3]) + 1;
            if (a1 - a0 > 0.01 && m0 + op[2] > (side ? w : -MB) && m0 < (side ? w + MB : 0)) { S.body.rect(a0, y0, a1 - a0, y1 - y0); if (y0 < S.y0) S.y0 = y0; }
          }
          X[i][side] = S;
        }
      }
      X.strips = e.strips.concat(X[3][0].strips, X[3][1].strips);
      // the deck: the left roof's edge neon (floorArt's own sequence run again up to it) and the right roof's
      // reflection pools that cross the seam (soil's own sequence)
      { const R = ROOFS[0], a = Math.max(0, R.a * w), b = Math.min(w, R.b * w), top = (R.y + 0.046) * h, r = rng(Math.round(R.a * 999) + 5);
        const cw = h * 0.0095, ch = h * 0.0145;
        for (let yy = top + h * 0.028; yy < h; yy += ch * 1.75) for (let xx = a + cw; xx < b - cw * 1.5; xx += cw * 1.9) { const q = r(); if (q < 0.22) r(); }
        X.deck = { c1: NEON[Math.floor(r() * 4)], pools: [] }; }
      { const R = ROOFS[ROOFS.length - 1], a = Math.max(0, R.a * w), b = Math.min(w, R.b * w), r = rng(Math.round(R.a * 999) + 3);
        for (let k = 0; k < 9; k++) { const x = a + r() * (b - a), wd = h * (0.016 + r() * 0.032), c = NEON[(r() * 4) | 0]; if (x + wd > w) X.deck.pools.push([x, wd, c]); } }
      e.skyX = X;
      return X;
    }

    // an extension tower of the plane's own kind (towers()'s drawing: body, roof block and mast, side face toward
    // the city's centre (its width held at twice the frame's edge one, far out), lit strip, neon)
    function ownTower(g, w, h, T, q) {
      const { x, bw, top, c } = q;
      g.fillStyle = T.col; g.fillRect(x, top, bw, h - top);
      if (c.block) { const iw = bw * c.block[0], ih = h * c.block[1]; g.fillRect(x + (bw - iw) / 2, top - ih, iw, ih + 1); if (c.spire) g.fillRect(x + bw / 2 - 1, top - ih - h * c.spire, 2, h * 0.09); }
      const side = Math.max(1, bw * 0.1 * Math.min(2, Math.abs(x + bw / 2 - w / 2) / (w / 2)));
      g.fillStyle = T.side; if (x + bw / 2 < w / 2) g.fillRect(x + bw, top + 1, side, h - top); else g.fillRect(x - side, top + 1, side, h - top);
      g.fillStyle = T.lit; g.fillRect(x + bw - Math.max(1, bw * 0.08), top, Math.max(1, bw * 0.08), h - top);
      if (c.neon) {
        const ex = c.neon.left ? x + 1 : x + bw - 2;
        g.fillStyle = rgbaQ(c.neon.c, 0.25); g.fillRect(ex - 2, top, 5, h - top);
        g.fillStyle = c.neon.c; g.fillRect(ex, top, Math.max(1, h * 0.003), h - top);
        if (c.neon.roof) g.fillRect(x, top, bw, Math.max(1, h * 0.003));
      }
    }
    // whether x0..x1 down from y lies behind an approved tower (S.occ)
    function behind(S, x0, x1, y) { const O = S.occ; for (let k = 0; k < O.length; k += 3) if (x1 > O[k] && x0 < O[k + 1] && y > O[k + 2]) return true; return false; }
    // an extension tower's windows, as towers() lays them (its own sequence per tower), none under its neon and none
    // where an approved tower stands in front
    function ownWindows(list, S, T, h, q) {
      const r = rng(q.c.seed), cw = S.cw, chh = S.chh, x = q.x, bw = q.bw;
      for (let yy = q.top + chh; yy < h; yy += chh * 1.6) for (let xx = x + cw; xx < x + bw - cw; xx += cw * 1.7) {
        const v = r(); if (v > T.winP) continue;
        const ci = v < T.winP * 0.45 ? 0 : v < T.winP * 0.8 ? 1 : 2, al = (0.45 + r() * 0.55) * (T.winA || 1);
        if (S.clear(xx, xx + cw) && !behind(S, xx, xx + cw, yy + chh * 0.62)) list.push([xx, yy, cw, chh * 0.62, ci, al]);
      }
    }
    // the sheer wall at a world end (near plane): a colossal face of the near towers' colour, its side face turned to
    // the city, a neon line down its corner; plain ribs and floor lines above WALL_WIN h, windows below it. y0..y1 is
    // the part drawn (the tile holds the plane's band; the live layer the rest above it)
    function wallArt(g, w, h, T, W, x0, x1, y0, y1) {
      const a = Math.max(x0, W.x0), b = Math.min(x1, W.x1), right = W.edge > w * 0.5; if (!(b > a) || !(y1 > y0)) return;
      g.fillStyle = T.col; g.fillRect(a, y0, b - a, y1 - y0);
      const sa = right ? W.edge - W.sideW : W.edge, sb = right ? W.edge : W.edge + W.sideW;
      if (sb > x0 && sa < x1) { g.fillStyle = T.side; g.fillRect(Math.max(sa, x0), y0, Math.min(sb, x1) - Math.max(sa, x0), y1 - y0); }
      const yr = Math.min(y1, WALL_WIN * h);
      if (yr > y0) {
        g.fillStyle = '#1a1642';                                             // the ribs, every 0.018 of the frame from its corner
        const st = w * 0.018, k0 = Math.ceil((right ? a - W.edge : W.edge - b) / st);
        for (let k = Math.max(1, k0); ; k++) { const x = right ? W.edge + k * st : W.edge - k * st; if (right ? x > b : x < a) break; g.fillRect(x, y0, 1, yr - y0); }
        g.fillStyle = '#2a2463';                                             // its floors, every 0.045 of the frame up from WALL_WIN (plain above -h)
        const fs = h * 0.045, k0f = Math.max(1, Math.floor((WALL_WIN * h - yr) / fs)), k1f = Math.floor((WALL_WIN * h - Math.max(y0, -h) + 1) / fs);
        for (let k = k0f; k <= k1f; k++) { const y = WALL_WIN * h - k * fs; if (y < yr && y >= y0 - 1) g.fillRect(a, y, b - a, 1); }
      }
      const ex = right ? W.edge + 1 : W.edge - 1 - Math.max(1, h * 0.003);   // the corner's neon (cyan), never dimmed
      if (ex + 3 > x0 && ex - 2 < x1) { g.fillStyle = rgbaQ('#3fe8ff', 0.25); g.fillRect(ex - 2, y0, 5, y1 - y0); g.fillStyle = '#3fe8ff'; g.fillRect(ex, y0, Math.max(1, h * 0.003), y1 - y0); }
    }
    // the wall's windows (its own grid, by a hash of each cell, so any span of it is the same)
    function wallWindows(list, S, T, w, h, x0, x1) {
      const W = S.wall, cw = S.cw, chh = S.chh, px = cw * 1.7, a = Math.max(x0, W.x0 + cw), b = Math.min(x1, W.x1 - cw);
      for (let row = 0, yy = WALL_WIN * h + chh; yy < h; row++, yy += chh * 1.6) for (let j = Math.floor(a / px); j * px < b; j++) {
        const xx = j * px; if (xx < a || xx + cw > b) continue;
        const v = hash(j * 7.13 + row * 131.7 + (W.edge > 0 ? 3.3 : 9.1)); if (v > 0.2) continue;
        if (S.clear(xx, xx + cw)) list.push([xx, yy, cw, chh * 0.62, v < 0.09 ? 0 : v < 0.16 ? 1 : 2, (0.45 + 0.55 * hash(v * 977.1 + row)) * (T.winA || 1)]);
      }
    }
    // the windows of a tile, batched by colour and by alpha (in eighths), each colour as the approved window layer
    // shows it (its haze mixed in from the haze's top to its bottom, as hazeAtop lays it over that layer)
    function paintWin(g, h, P, list) {
      const T = P.T, hz = P.winHaze;
      for (let c = 0; c < 3; c++) {
        let st = T.wc[c];
        if (hz) { const gr = g.createLinearGradient(0, P.y0 * h, 0, h); gr.addColorStop(0, mix(T.wc[c], hz[0], hz[1])); gr.addColorStop(1, mix(T.wc[c], hz[0], hz[2])); st = gr; }
        g.fillStyle = st;
        for (let q = 1; q <= 8; q++) {
          let n = 0; g.beginPath();
          for (const W of list) if (W[4] === c && Math.max(1, Math.min(8, Math.round(W[5] * 8))) === q) { g.rect(W[0], W[1], W[2], W[3]); n++; }
          if (n) { g.globalAlpha = q / 8; g.fill(); }
        }
      }
      g.globalAlpha = 1;
    }
    // hazeAtop over a span only
    function hazeSpan(g, x0, x1, y0, y1, col, a0, a1) {
      g.save(); g.globalCompositeOperation = 'source-atop';
      const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, rgba(col, a0)); gr.addColorStop(1, rgba(col, a1));
      g.fillStyle = gr; g.fillRect(x0, y0, x1 - x0, y1 - y0); g.restore();
    }
    // a tower plane's tile: the extension's own towers (and the near wall) behind, the approved fills crossing the
    // seam in front, the signs, the plane's haze, then the windows
    function extTowers(g, w, h, a, b, e, i) {
      const X = skyExt(e, w, h), P = TP[i], T = P.T, xa = a * w, xb = b * w, S = X[i][xb <= w * 0.5 ? 0 : 1], win = [];
      g.save(); g.beginPath(); g.rect(xa, 0, xb - xa, h + 2); g.clip();                 // inside the span
      if (S.wall) { wallArt(g, w, h, T, S.wall, xa, xb, P.box * h - 1, h + 1); wallWindows(win, S, T, w, h, xa, xb); }
      for (const q of S.own) {
        if (q.x + q.bw + q.bw * 0.2 < xa || q.x - q.bw * 0.2 > xb) continue;
        ownTower(g, w, h, T, q); ownWindows(win, S, T, h, q);
      }
      for (const s of S.signs) if (s[0] + s[2] * 1.4 > xa && s[0] - s[2] * 0.4 < xb) glyphSign(g, s[0], s[1], s[2], s[3], s[4], s[5]);
      for (const op of S.ops) { g.fillStyle = op[4]; g.fillRect(op[0], op[1], op[2], op[3]); }
      for (const k of S.crossSigns) { const s = e.signs[k]; glyphSign(g, s[0], s[1], s[2], s[3], s[4], 500 + k); }
      hazeSpan(g, xa, xb, P.y0 * h, h, P.haze[0], P.haze[1], P.haze[2]);
      for (const W of S.win) win.push(W);
      paintWin(g, h, P, win);
      // the seam band: the approved bitmap and its window layer, flipped about the seam
      const side = xb <= w * 0.5 ? 0 : 1, b0 = side ? w : -MB, pe = e.planes[i].day, WL = i === 2 ? e.farWin : i === 3 ? e.midWin : e.nearWin;
      if (b0 + MB > xa && b0 < xb) {
        g.save(); g.beginPath(); g.rect(b0, 0, MB, h + 2); g.clip(); g.clearRect(b0, 0, MB, h + 2);
        g.translate(side ? 2 * w : 0, 0); g.scale(-1, 1);
        g.drawImage(pe.c, 0, pe.y0, w, pe.c.height / pe.dpr); g.drawImage(WL.c, 0, WL.y0, w, WL.c.height / WL.dpr);
        g.restore();
      }
      g.restore();
    }
    const extFar = (g, w, h, a, b, e) => extTowers(g, w, h, a, b, e, 2);
    const extMid = (g, w, h, a, b, e) => extTowers(g, w, h, a, b, e, 3);
    const extNear = (g, w, h, a, b, e) => extTowers(g, w, h, a, b, e, 4);

    // the window veil over [xa, xb] at alpha a (see the top of this block); clipped further by the caller's clip
    function veil(ctx, h, P, S, xa, xb, a) {
      if (!(a > 0.002) || !(xb > xa)) return;
      if (!S.vb) {
        const hz = P.haze, mk = (col) => { const gr = ctx.createLinearGradient(0, P.y0 * h, 0, h); gr.addColorStop(0, mix(col, hz[0], hz[1])); gr.addColorStop(1, mix(col, hz[0], hz[2])); return gr; };
        S.vb = mk(P.T.col); S.vl = mk(P.T.lit);
      }
      const ga = ctx.globalAlpha; ctx.globalAlpha = ga * Math.min(1, a);
      ctx.save(); ctx.clip(S.body); ctx.fillStyle = S.vb; ctx.fillRect(xa, S.y0, xb - xa, h - S.y0 + 1); ctx.restore();
      ctx.save(); ctx.clip(S.lit); ctx.fillStyle = S.vl; ctx.fillRect(xa, S.y0, xb - xa, h - S.y0 + 1); ctx.restore();
      ctx.globalAlpha = ga;
    }
    // the far plane's extension, live: its windows on the outermost district's power, the EMP ring running on through them
    function extAnimFar(ctx, w, h, t, o, e, dark, F, a, b) {
      const side = a >= 1 - 1e-9 ? 1 : 0, S = skyExt(e, w, h)[2][side], P = TP[2], xa = a * w, xb = b * w, C = cityOf(F, t);
      veil(ctx, h, P, S, xa, xb, 1 - clamp01(C.dist[side ? 8 : 0]));
      let emp = null; for (const R of F.reacts) if (R.kind === 'boss') emp = R;
      if (!emp) return;
      if (F.rd) { veil(ctx, h, P, S, xa, xb, 0.5 * env(emp, 0.5, 1)); return; }    // reduced: an in-place dim
      const cx = F.boss.x01 * w, cy = h * 0.5, q = clamp01(emp.age / 1.5), R1 = Math.max(2, w * 0.75 * q), R0 = Math.max(1, R1 - w * 0.16), ry = 0.22;
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, R1, R1 * ry, 0, 0, TAU); ctx.moveTo(cx + R0, cy); ctx.ellipse(cx, cy, R0, R0 * ry, 0, 0, TAU); ctx.clip('evenodd');
      veil(ctx, h, P, S, xa, xb, 0.85); ctx.restore();
      ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, R0, R0 * ry, 0, 0, TAU); ctx.clip();
      veil(ctx, h, P, S, xa, xb, 0.85 * (1 - clamp01((emp.age - 0.5) / 1.5))); ctx.restore();
    }
    // the mid plane's extension, live: its windows, and its signs breathing as the approved ones do
    function extAnimMid(ctx, w, h, t, o, e, dark, F, a, b) {
      const side = a >= 1 - 1e-9 ? 1 : 0, S = skyExt(e, w, h)[3][side], xa = a * w, xb = b * w, C = cityOf(F, t), go = 0.35 + 0.65 * C.lit;
      veil(ctx, h, TP[3], S, xa, xb, 1 - clamp01(C.dist[side ? 8 : 0]));
      for (let i = 0; i < S.signs.length; i++) {
        const [sx, sy, sw, sh, col] = S.signs[i]; if (sx + sw * 1.4 < xa || sx - sw * 0.4 > xb) continue;
        glow(ctx, sx + sw / 2, sy + sh / 2, sh * 0.8, col, (0.1 + 0.05 * Math.sin(t * 0.9 * F.amb + i + side * 5)) * go);
      }
    }
    // the near plane's extension, live: the wall above the band, its windows (the impact ripples behind their lanes
    // dipping them), and the city's grades carried on over the span
    function extAnimNear(ctx, w, h, t, o, e, dark, F, a, b) {
      const side = a >= 1 - 1e-9 ? 1 : 0, X = skyExt(e, w, h), S = X[4][side], P = TP[4], xa = a * w, xb = b * w, C = cityOf(F, t);
      const top = e.fs.vis[4][2];                                               // the view's top on this plane
      if (S.wall && top < P.box * h) wallArt(ctx, w, h, P.T, S.wall, xa, xb, top - 1, P.box * h + 0.5);
      veil(ctx, h, P, S, xa, xb, 1 - clamp01(C.dist[side ? 8 : 0]));
      for (const R of F.reacts) {
        if (R.kind !== 'impact' || !(R.age < 1.6)) continue;
        const E = ripEl(R, w, h); if (E[0] + E[2] < xa || E[0] - E[2] > xb) continue;
        const dip = clamp01(R.age / 0.4) * clamp01((1.6 - R.age) / 1.1);
        ctx.save(); ctx.beginPath(); ctx.ellipse(E[0], E[1], E[2], E[3], 0, 0, TAU); ctx.clip(); veil(ctx, h, P, S, xa, xb, 0.75 * dip); ctx.restore();
      }
      cityGrade(ctx, w, h, F, C, e, xa, xb);
    }
    // the sky past the frame (seen only from a view wider than the frame), live: paintSky's bands and horizon glow
    // carried on, and its faint stars placed by a hash of their cell (never a repeated picture)
    function extAnimSky(ctx, w, h, t, o, e, dark, F, a, b) {
      const xa = a * w, xb = b * w, bh = h * 0.72 / SKY.length, X = skyExt(e, w, h);
      for (let i = 0; i < SKY.length; i++) { ctx.fillStyle = SKY[i]; ctx.fillRect(xa, Math.floor(i * bh), xb - xa, Math.ceil(bh) + 1); }
      ctx.fillStyle = SKY[SKY.length - 1]; ctx.fillRect(xa, Math.floor(h * 0.72), xb - xa, h * 0.75 - Math.floor(h * 0.72));
      if (!X.skyHz) { const hz = ctx.createRadialGradient(w * 0.5, h * 0.74, 0, w * 0.5, h * 0.74, w * 0.62); hz.addColorStop(0, 'rgba(255,60,170,0.24)'); hz.addColorStop(0.6, 'rgba(120,40,160,0.08)'); hz.addColorStop(1, 'rgba(60,20,120,0)'); X.skyHz = hz; }
      ctx.fillStyle = X.skyHz; ctx.fillRect(xa, 0, xb - xa, h * 0.75);
      const G = h * 0.05, i0 = Math.floor(xa / G) - 1, i1 = Math.ceil(xb / G);
      ctx.fillStyle = '#d8dcff';
      for (let j = 0; j < 8; j++) for (let i = i0; i <= i1; i++) {
        const r = hash(i * 12.9898 + j * 78.233 + 0.37); if (r >= 0.2) continue;
        const x = (i + hash(r * 7919.1 + 3.7)) * G, y = (j + hash(r * 6133.3 + 11.1)) * G;
        if (x < xa || x > xb || (x >= 0 && x < w) || y > h * 0.4) continue;
        ctx.globalAlpha = 0.2 + 0.4 * hash(r * 4211.7 + 5.3); ctx.fillRect(x, y, 1, 1);
      }
      ctx.globalAlpha = 1;
    }
    // the play plane past the frame: soil() and floorArt() carried along the deck at each outer roof's height (the
    // membrane's strata, light line, neon pools and shadow band; the steel deck and the building face with its rivets,
    // windows, floor lines and shade), its joints, and at each seam the approved roof's edge mirrored (the left roof's
    // neon, both roofs' parapet blocks), so the frame's outer buildings meet the deck at a joint
    function extPlay(g, w, h, a, b, e) {
      const X = skyExt(e, w, h), xa = a * w, xb = b * w;
      g.save(); g.beginPath(); g.rect(xa, 0, xb - xa, h + 2); g.clip();          // inside the span
      if (xa < OV) deckArt(g, w, h, X, 0, xa, Math.min(xb, OV));
      if (xb > w - OV) deckArt(g, w, h, X, 1, Math.max(xa, w - OV), xb);
      g.restore();
    }
    function deckArt(g, w, h, X, side, x0, x1) {
      const R = side ? ROOFS[ROOFS.length - 1] : ROOFS[0], gy = R.y * h, top = (R.y + 0.046) * h, ww = x1 - x0, J = JOINTS[side];
      // soil: the strata (soil()'s depths), the light line, the reflection pools, the shadow band
      g.fillStyle = '#565d86'; g.fillRect(x0, gy, ww, h * 0.008);
      g.fillStyle = '#2e3052'; g.fillRect(x0, gy + h * 0.008, ww, h * 0.022);
      g.fillStyle = '#1f1e40'; g.fillRect(x0, gy + h * 0.03, ww, top + h * 0.004 - (gy + h * 0.03));
      g.fillStyle = 'rgba(200,214,255,0.55)'; g.fillRect(x0, gy, ww, Math.max(1, h * 0.0022));
      const pool = (x, wd, c) => { const gr = g.createLinearGradient(0, gy, 0, gy + h * 0.026); gr.addColorStop(0, rgba(c, 0.5)); gr.addColorStop(1, rgba(c, 0)); g.fillStyle = gr; g.fillRect(x, gy + 1, wd, h * 0.026); };
      if (side) for (const [x, wd, c] of X.deck.pools) if (x + wd > x0 && x < x1) pool(x, wd, c);
      const cs = w / 47;                                                       // the roofs' density, 9 to a roof
      for (let j = Math.floor(x0 / cs) - 2; j <= Math.ceil(x1 / cs); j++) {
        const x = (j + hash(j * 3.71 + 0.3)) * cs, wd = h * (0.016 + hash(j * 5.13 + 1.9) * 0.032);
        if (side ? x < w + 1 : x + wd > -1) continue;
        if (x + wd > x0 && x < x1) pool(x, wd, NEON[(hash(j * 7.77 + 2.1) * 4) | 0]);
      }
      g.fillStyle = 'rgba(10,8,24,0.35)'; g.fillRect(x0, gy + h * 0.034, ww, h * 0.012);
      // floorArt: the face, its bands and rivets (the roof's own grid carried on)
      g.fillStyle = R.face; g.fillRect(x0, top, ww, h - top);
      g.fillStyle = '#4b5378'; g.fillRect(x0, top, ww, h * 0.012);
      g.fillStyle = '#8e98c4'; g.fillRect(x0, top, ww, Math.max(1, h * 0.0025));
      g.fillStyle = '#2a2f4e'; g.fillRect(x0, top + h * 0.012, ww, Math.max(1, h * 0.003));
      { const ax = (side ? Math.max(0, R.a * w) : 0) + h * 0.01, st = h * 0.02; g.fillStyle = '#9aa4d0';
        for (let k = Math.floor((x0 - ax) / st) - 1; ; k++) { const x = ax + k * st; if (x >= x1) break; if (side ? x < w - 2 : x + 1.3 > 0) continue; if (x + 1.3 > x0) g.fillRect(x, top + h * 0.006, 1.3, 1.3); } }
      // the window cells (0.8x), on the roof's own rows, mirrored about the seam, by a hash of each cell; each
      // building between two joints a little more or less lit; none on a joint
      const cw = h * 0.0095, ch = h * 0.0145, px = cw * 1.9, COL = ['#e8a453', '#6fc4e6', '#e05cbd', '#232246'], B = [[], [], [], []], half = [];
      const jAt = (x) => { for (const j of J) if (Math.abs(x - j * w) < cw * 2.5) return true; return false; };
      const segOf = (x) => { let n = 0; for (const j of J) if (side ? x > j * w : x < j * w) n++; return n; };
      for (let row = 0, yy = top + h * 0.028; yy < h; yy += ch * 1.75, row++) {
        for (let k = side ? Math.max(0, Math.floor((x0 - w - cw) / px) - 1) : Math.max(0, Math.floor((-cw * 2 - x1) / px) - 1); ; k++) {
          const xx = side ? w + cw + k * px : -cw * 2 - k * px;
          if (side ? xx > x1 : xx + cw < x0) break;
          if (side ? xx + cw < x0 : xx > x1) continue;
          if (jAt(xx + cw / 2)) continue;
          const sg = segOf(xx), f = 0.75 + 0.5 * hash(sg * 3.3 + side * 17.1), q = hash(k * 1.913 + row * 37.17 + side * 71.3);
          const ci = q < 0.12 * f ? 0 : q < 0.19 * f ? 1 : q < 0.22 * f ? 2 : 3;
          B[ci].push(xx, yy);
          if (ci < 3 && hash(q * 811.7 + 5.1) < 0.35) half.push(xx, yy);
        }
      }
      for (let c = 0; c < 4; c++) { if (!B[c].length) continue; g.fillStyle = COL[c]; g.beginPath(); for (let k = 0; k < B[c].length; k += 2) g.rect(B[c][k], B[c][k + 1], cw, ch); g.fill(); }
      if (half.length) { g.fillStyle = 'rgba(20,18,44,0.75)'; g.beginPath(); for (let k = 0; k < half.length; k += 2) g.rect(half[k], half[k + 1], cw, ch * 0.5); g.fill(); }
      g.fillStyle = '#2c2a55'; for (let yy = top + h * 0.02; yy < h; yy += h * 0.09) g.fillRect(x0, yy, ww, Math.max(1, h * 0.0035));
      const up = g.createLinearGradient(0, top, 0, h); up.addColorStop(0, 'rgba(6,5,18,0.1)'); up.addColorStop(0.7, 'rgba(6,5,18,0.5)'); up.addColorStop(1, 'rgba(120,30,130,0.35)');
      g.fillStyle = up; g.fillRect(x0, top + h * 0.014, ww, h - top);
      // the joints: a pilaster and its neon strip
      const nw = Math.max(3, h * 0.008), lw = Math.max(1, h * 0.003);
      for (const j of J) {
        const x = j * w; if (x + nw * 2 < x0 || x - nw * 2 > x1) continue;
        const c = NEON[(hash(j * 97.3 + 1.7) * 4) | 0];
        g.fillStyle = 'rgba(10,8,24,0.4)'; g.fillRect(x - nw * 1.5, top + h * 0.012, nw * 3, h - top);
        g.fillStyle = rgbaQ(c, 0.3); g.fillRect(x - nw / 2, top + h * 0.02, nw, h);
        g.fillStyle = c; g.fillRect(x - lw / 2, top + h * 0.02, lw, h);
      }
      // the seam: the approved roof's edge mirrored (floorArt draws its neon at the face's left edge and a parapet
      // block at each end of a roof)
      if (!side) { g.fillStyle = rgbaQ(X.deck.c1, 0.3); g.fillRect(-nw, top + h * 0.02, nw, h); g.fillStyle = X.deck.c1; g.fillRect(-1 - lw, top + h * 0.02, lw, h); }
      g.fillStyle = '#5a618a'; g.fillRect(side ? w : -h * 0.008, gy - h * 0.005, h * 0.008, h * 0.005);
    }

    return makeArena({
      id: 'skyline', name: 'Skyline Nine', level: 3, word: 'BRUTAL', color: '#ff8a2e', boss: 'NEON HYDRA',
      mood: 'Rooftops at night high over a neon city, with nine crowned megaspires on the horizon, searchlights, flying traffic and a maglev weaving between the towers.',
      twist: 'Roof gaps. The roofs sit at different heights across open drops, and a shell that falls into a gap is gone.',
      twistTag: 'Rooftops across open gaps',
      floorName: 'Steel roof deck', floorTag: 'Steel roof deck',
      floorText: 'Shells tear up the roof membrane and gravel, then stop at the steel deck of each building.',
      signature: 'The Nine Crowns. Nine colossal spires wear turning holographic crowns, and the city is the fight clock: every 66 seconds the Hydra drains one, outside-in. Its crown slows and dims, its spire goes dark floor by floor and its district browns out, until the ninth dies at 10:00 and the Hydra escapes into the blackout.',
      reactions: 'Every weak-spot volley relights one dark district for good. Phase 2 floods the city with magenta, hijacks the billboard and slows the traffic; phase 3 rolls brownouts across the districts and the moon brightens. Impacts make the near windows dip dark, the EMP Pulse sends a ring of darkness through the far city, weak spots and minions run light along the neon. In the mega every living crown flips magenta as a neck locks.',
      slots: [0.05, 0.125, 0.245, 0.32, 0.68, 0.755, 0.875, 0.95], bossX: 0.5, gravity: GRAVITY,
      debris: ['#565d86', '#2e3052', '#7fdcff', '#ff6ad5'], dust: 'rgba(120,110,170,0.32)',
      light: LIGHT, shadow: 'rgba(4,2,14,0.5)', demo: [0.43, 0.57, 0.186], roofs: ROOFS,
    }, {
      ground, floor, floorParams: FLOOR_P,
      ext: { ground: EXT_GROUND, anchors: EXT_ANCHORS, above: { top: '#03040f', stars: 1 }, bedrock: ['#1b1a3a', '#171633', '#13122b'], paintPlay: extPlay },
      planes: [
        { k: 0, box: [0, 0.75], paint: paintSky, anim: animSky, extAnim: extAnimSky },
        { k: 0.04, box: [0.12, 0.8], paint: paintSpires, anim: animSpires },
        { k: 0.08, box: [0.2, 1], paint: paintFar, anim: animFar, extPaint: extFar, extAnim: extAnimFar, extReach: true },
        { k: 0.2, box: [0.15, 1], paint: paintMid, anim: animMid, extPaint: extMid, extAnim: extAnimMid, extReach: true },
        { k: 0.32, box: [0.3, 1], paint: paintNear, anim: animNear, extPaint: extNear, extAnim: extAnimNear, extReach: true },
      ],
      soil, floorArt, mid, grade, wall: ['#1a1a38', '#5a6290', '#2f3258'], cap: 0.01, lightHi: '#c9d3ff', lightLo: '#120f2c', scorch: '#08060f', behindK: 0.32,
      prepare(e, w, h) {
        // the mid tower the maglev passes behind (the one across x ~0.17 w)
        const T = e.midTowers && e.midTowers.find((q) => q.x < w * 0.17 && q.x + q.bw > w * 0.17);
        if (T) { const P = VP(w, h); e.magOcc = { r: [Math.max(0, T.x - 2), T.top - h * 0.1, T.bw + 4, h - T.top + h * 0.1], z: 4.1 * P.F }; }
        skyExt(e, w, h);                                                   // (P6) the extension's geometry, with the cache, never in a timed bake
      },
      mood: (F) => ({ key: LIGHT, keyCol: '#c9d3ff', rimCol: F.mega ? '#ff3fb4' : '#3fe8ff', amb: '#120f2c' }),
    });
  })();

  // =====================================================================================
  // 4. SKY CITADEL  (L4 EXTREME, STORMWING)
  // Floating stone islands chained above a sea of clouds at sunset. Planes: sky, the low sun and
  // birds wheeling far off in 3-D (k 0); far islands with waterfalls and the far cloud sea (0.06);
  // the mid cloud sea, where the circling airship passes BEHIND the citadel (0.15); the citadel
  // itself, which the airship then passes in FRONT of as its loop comes round (0.3); the low clouds
  // and slowly tumbling rubble under the islands (0.5); the play islands over sealed foundation
  // stone (1). Light: a low sun from the left and behind, warm rims, violet shadows. No wind. Past the frame
  // (task P7): THE EXTENSION, below.
  // =====================================================================================
  const citadel = (() => {
    // the sky across the fight: six keyframes (golden hour, amber, rose, violet, indigo, night), two
    // crossfaded at a time
    const SKYS = [
      ['#211d4c', '#2f2660', '#463072', '#653a7c', '#8c4679', '#b65873', '#da7368', '#f19866', '#ffbf7e'],
      ['#1d1846', '#2a2058', '#40296a', '#5e3174', '#843b70', '#ad4c66', '#d0605a', '#ec8456', '#fca66a'],
      ['#19143e', '#241b50', '#352260', '#4f2868', '#702f66', '#943a60', '#b84a58', '#d86656', '#ec8a62'],
      ['#141238', '#1c1748', '#281c56', '#38205c', '#4d245e', '#66295c', '#7f325a', '#98425c', '#ae5866'],
      ['#0e0f30', '#13143c', '#1a1846', '#211c4e', '#2b2054', '#352558', '#40295a', '#4c2f5e', '#583664'],
      ['#090b26', '#0c0e2e', '#101236', '#14153c', '#181842', '#1c1b48', '#211e4e', '#262254', '#2b265a'],
    ];
    // ---- GROUND citadel (.qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js: everything the
    // ground and the floor read lives in it or among the shared helpers that tool lifts; task P3) ----
    const GRAVITY = 1;
    // REVISION 2: the five islands are JOINED into one sky-bastion by four stone arch bridges; their
    // decks are re-levelled so no step is more than 0.025 h, and each bridge deck ramps between its
    // islands over +-0.032 w (smoothstep: about 15 degrees at 874x402). No gaps: a shell never falls away.
    const BR = [0.196, 0.372, 0.628, 0.804], IY = [0.745, 0.72, 0.695, 0.72, 0.745];
    const ISLES = [
      { a: -0.03, b: 0.196, y: 0.745, tip: 1.045, tx: 0.07 },
      { a: 0.196, b: 0.372, y: 0.72, tip: 1.01, tx: 0.285 },
      { a: 0.372, b: 0.628, y: 0.695, tip: 1.33, tx: 0.5 },
      { a: 0.628, b: 0.804, y: 0.72, tip: 1.01, tx: 0.715 },
      { a: 0.804, b: 1.03, y: 0.745, tip: 1.045, tx: 0.93 },
    ];
    const AW = 0.034, RISE = 0.075;                                   // each arch: half-width (w) and rise (h)
    const calm = (x) => { let k = 1; for (const b of BR) k = Math.min(k, smooth(clamp01((Math.abs(x - b) - 0.03) / 0.03))); return k; };
    function ground(x) {
      let y = IY[0];
      for (let i = 0; i < 4; i++) y += step(x, BR[i], 0.064, IY[i + 1] - IY[i]);
      return y + (fbm(x * 14 + 3, 61) - 0.5) * 0.01 * calm(x);
    }
    function under(x) {
      const g = ground(x); let u = g + 0.05;
      for (const I of ISLES) if (x >= I.a - 0.05 && x <= I.b + 0.05) {
        const half = Math.max(I.tx - I.a, I.b - I.tx), d = Math.abs(x - I.tx) / half, k = Math.pow(clamp01(1 - d), 1.5);
        u = Math.max(u, I.y + 0.035 + (I.tip - I.y - 0.035) * k + (fbm(x * 30, 62) - 0.5) * 0.03 * k);
      }
      for (const b of BR) { const q = (x - b) / AW; if (Math.abs(q) < 1) u = Math.min(u, g + 0.05 + RISE * (1 - Math.sqrt(1 - q * q))); }
      return u;
    }
    // the unbreakable layer: dressed foundation stone 0.074 h down on the islands; on a bridge, the
    // keystone course 0.04 h below the deck (the deck is 0.05 h thick), so craters stop in the deck
    function floor(x) { const g = ground(x); return Math.max(g + 0.008, Math.min(g + 0.074, under(x) - 0.01)); }
    // the floor's rule as makeFloor's parameters, for the extension: the islands' dressed stone 0.074 h
    // down, never closer than 0.008 h, unsmoothed (win 0)
    const FLOOR_P = Object.freeze({ depth: 0.074, minDepth: 0.008, win: 0 });
    // the extension's ground (x01 outside 0-1; task P7): more islands joined by level arch bridges. Every deck
    // stands at the outer islands' own height (IY's ends, 0.745) under the approved turf's own fine roughness
    // (the same noise term), held perfectly level over each extension bridge (BRX: the arch centres; calm
    // 0.045 of the frame either side, easing back over 0.03) as the approved decks are over their bridges. No
    // bridge lies within 0.36 of a seam, so at both seams the ground runs on from the approved one exactly
    const BRX = [-1.2625, -0.9625, -0.6625, -0.3625, 1.3625, 1.6625, 1.9625, 2.2625];
    const calmX = (x) => { let k = 1; for (const b of BRX) k = Math.min(k, smooth(clamp01((Math.abs(x - b) - 0.045) / 0.03))); return k; };
    const EXT_GROUND = (x) => IY[x < 0 ? 0 : 4] + (fbm(x * 14 + 3, 61) - 0.5) * 0.01 * calmX(x);
    // ---- END GROUND citadel ----
    const LIGHT = { x: -0.9, y: -0.436 };
    const VP = (w, h) => ({ F: h * 1.6, vx: w * 0.5, vy: h * 0.53 });
    const SUNL = { k: norm3([-0.62, -0.18, 0.76]), kc: [0.95, 0.68, 0.45], a: [0.58, 0.47, 0.62], r: norm3([-0.92, -0.25, 0.3]), rc: [95, 58, 26], steps: 3, seam: 0.5,
      haze: hexRgb('#d58291'), hmax: 0.55 };

    // ---- NIGHTFALL OVER THE CLOUD SEA: one sunset across the fight clock. The sun stays left of the
    // citadel (x 0.30 -> 0.25), never behind the boss, and sinks <= 0.25 px/s: golden hour at 0:00, it
    // touches the cloud tops at 4:00, half-sunk at 7:00, the lamplighters light the lanterns 7:00-9:00,
    // the evening star at 8:00, the last sliver drowns at 9:30, blue hour and a rising moon at 10:00.
    const SUNY = [[0, 0.38], [0.4, 0.445], [0.7, 0.53], [0.95, 0.64], [1, 0.66]];
    function dayOf(F) {
      let s = F.s; if (F.end && F.end.kind === 'escape') s = 1;
      let i = 0; while (i < SUNY.length - 2 && s > SUNY[i + 1][0]) i++;
      const A = SUNY[i], B = SUNY[i + 1], sy = lerp(A[1], B[1], clamp01((s - A[0]) / (B[0] - A[0])));
      const night = smooth(clamp01((s - 0.62) / 0.33));                // 0 golden .. 1 blue hour
      const lamp = clamp01((s - 0.7) / 0.2);                            // the lamplighters' wave front, 7:00 - 9:00
      return { s, sx: 0.3 - 0.05 * s, sy, night, lamp, kf: Math.min(4.999, s * 5), star: smooth(clamp01((s - 0.8) / 0.05)), moon: smooth(clamp01((s - 0.88) / 0.12)) };
    }
    function cloudBank(w, h, y0, puff, seed, lit, body, shade, dpr) {
      const top = y0 - puff * 1.4, L = bandLayer(w, top, h, dpr), g = L.g, r = rng(seed), puffs = [];
      for (let x = 0; x < w; x += puff * (0.55 + r() * 0.35)) puffs.push([x, y0 + (r() - 0.5) * puff * 0.7, puff * (0.6 + r() * 0.6)]);
      const each = (fn) => { for (const p of puffs) for (const off of [-w, 0, w]) fn(p[0] + off, p[1], p[2]); };
      g.fillStyle = lit; each((x, y, r0) => disc(g, x, y, r0));
      g.fillStyle = body; each((x, y, r0) => disc(g, x + r0 * 0.12, y + r0 * 0.26, r0 * 0.94));
      g.fillRect(0, y0 + puff * 0.3, w, h);
      g.fillStyle = shade; each((x, y, r0) => disc(g, x + r0 * 0.3, y + puff * 1.25 + r0 * 0.2, r0 * 0.9));
      g.fillRect(0, y0 + puff * 1.6, w, h);
      return L;
    }
    const bankAt = (ctx, L, w, off, dy) => { const hh = L.c.height / L.dpr; ctx.drawImage(L.c, -off, L.y0 + (dy || 0), w, hh); ctx.drawImage(L.c, w - off, L.y0 + (dy || 0), w, hh); };
    // the three cloud banks, each baked golden and at dusk; drawn as a crossfade quantised to 32 steps
    const BANKS = [[0.6, 0.05, 3, ['#f7b38f', '#d58291', '#b06a8c'], ['#9a7aa8', '#6e5488', '#4e3c70']], [0.7, 0.065, 5, ['#efa088', '#b9708e', '#8d5684'], ['#8a6c9c', '#5c4680', '#40306a']], [0.92, 0.07, 7, ['#d98c88', '#93608a', '#6b4878'], ['#6a5488', '#463870', '#30265a']]];
    function bank(ctx, w, h, e, i, off, dy, night) {
      if (!e.banks) e.banks = BANKS.map(([y, p, sd, c0, c1]) => [cloudBank(w, h, h * y, h * p, sd, c0[0], c0[1], c0[2], Math.min(1.5, e.dpr)), cloudBank(w, h, h * y, h * p, sd, c1[0], c1[1], c1[2], Math.min(1.5, e.dpr))]);
      const b = Math.round(night * 32) / 32;
      if (b < 1) bankAt(ctx, e.banks[i][0], w, off, dy);
      if (b > 0) { ctx.globalAlpha = b; bankAt(ctx, e.banks[i][1], w, off, dy); ctx.globalAlpha = 1; }
      if (e.fs.ext) bankX(ctx, w, e, i, off, dy, b);   // (P7) the cloud sea past the frame
    }
    function skyKey(e, w, h, i) {
      e.skyK = e.skyK || {}; let L = e.skyK[i];
      if (!L) {
        L = bandLayer(w, 0, h * 0.72, Math.min(1.5, e.dpr)); skyBands(L.g, w, h, SKYS[i], 0, h * 0.7);
        const r = rng(13), g = L.g, warm = 1 - i / 5;
        const capsule = (x, y, Ln, th) => { const r0 = th / 2; g.beginPath(); g.moveTo(x + r0, y); g.lineTo(x + Ln - r0, y); g.arc(x + Ln - r0, y + r0, r0, -Math.PI / 2, Math.PI / 2); g.lineTo(x + r0, y + th); g.arc(x + r0, y + r0, r0, Math.PI / 2, Math.PI * 1.5); g.fill(); };
        for (let k = 0; k < 10; k++) {
          const x = r() * w, y = h * (0.07 + r() * 0.32), Ln = w * (0.08 + r() * 0.16), th = h * (0.006 + r() * 0.008);
          g.fillStyle = rgba(mix('#ffaaaa', '#6a5a9a', 1 - warm), 0.2); capsule(x - Ln * 0.1, y - th * 0.8, Ln * 0.7, th * 0.9);
          g.fillStyle = rgba(mix('#ffc4b0', '#7a6aa8', 1 - warm), 0.3); capsule(x, y, Ln, th);
          g.fillStyle = rgba(mix('#ffe2aa', '#8a7ab4', 1 - warm), 0.4 * (0.4 + 0.6 * warm)); capsule(x + Ln * 0.15, y + th * 0.75, Ln * 0.6, th * 0.6);
        }
        if (i >= 4) { const rs = rng(77); for (let k = 0; k < 90; k++) { g.fillStyle = '#e8ecff'; g.globalAlpha = (i === 5 ? 0.6 : 0.3) * (0.4 + rs() * 0.6); g.fillRect(rs() * w, rs() * h * 0.45, 1.2, 1.2); } g.globalAlpha = 1; }
        e.skyK[i] = L;
        const keys = Object.keys(e.skyK); if (keys.length > 3) for (const k of keys) if (Math.abs(+k - i) > 1) delete e.skyK[k];
      }
      return L;
    }
    function drawSky(ctx, w, h, t, F, e, D) {
      const i0 = Math.floor(D.kf), fr = Math.round((D.kf - i0) * 32) / 32;
      if (e.fs.ext) skyX(ctx, w, h, e, i0, fr);   // (P7) the sky past the frame and above it, laid under the frame's own
      blitBand(ctx, skyKey(e, w, h, i0), w);
      if (fr > 0) { ctx.globalAlpha = fr; blitBand(ctx, skyKey(e, w, h, i0 + 1), w); ctx.globalAlpha = 1; }
      // the sun: a soft halo, then the disc, flattened as it nears the horizon (real refraction)
      const sx = D.sx * w, sy = D.sy * h, R = h * 0.085, sink = clamp01((D.sy - 0.42) / 0.2), col = mix('#ffe1a0', '#ff8a5a', sink), core = mix('#fff0c4', '#ffb080', sink);
      const halo = Math.pow(1 - D.night, 1.5);
      for (const [rr, a] of [[3.2, 0.08], [2.3, 0.12], [1.6, 0.18], [1.25, 0.3]]) { ctx.fillStyle = rgbaQ(mix('#ffd696', '#ff9a6a', sink), a * halo); disc(ctx, sx, sy, R * rr); }
      ctx.save(); ctx.translate(sx, sy); ctx.scale(1, 1 - 0.15 * sink);
      ctx.fillStyle = col; disc(ctx, 0, 0, R); ctx.fillStyle = core; disc(ctx, 0, 0, R * 0.75); ctx.restore();
      if (ARENA_PROBE) ARENA_PROBE.push(['sig:sun', [sx, sy], R * 1.15, 1]);
      // god rays: lengthening as the sun sinks; never into the HUD chip's box
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const p3 = F.mood([0, 0, 1]), rayA = 0.03 * (1 - D.night) * (1 + 0.3 * p3);
      if (rayA > 0.002) for (let k = 0; k < 14; k++) {
        const a = k / 14 * TAU + t * 0.012 * F.amb, ca = Math.cos(a), sa = Math.sin(a);
        let L = h * (0.4 + 0.15 * hash(k)) * (1 + 0.35 * sink) * (1 - 0.35 * p3);
        if (sa < -0.01) { const Ly = (sy - 0.215 * h) / -sa; if (sx + ca * Ly < 0.4 * w) L = Math.min(L, Ly); }
        const r0 = R * 1.5; if (L < r0 + 2) continue;                       // from outside the sun's bright disc
        ctx.fillStyle = rgbaQ('#ffdcaa', rayA);
        poly(ctx, [sx + Math.cos(a - 0.03) * r0, sy + Math.sin(a - 0.03) * r0, sx + Math.cos(a - 0.03) * L, sy + Math.sin(a - 0.03) * L, sx + Math.cos(a + 0.03) * L, sy + Math.sin(a + 0.03) * L, sx + Math.cos(a + 0.03) * r0, sy + Math.sin(a + 0.03) * r0]);
      }
      ctx.restore();
      if (D.star > 0.01) { ctx.globalAlpha = D.star * (0.7 + 0.15 * Math.sin(t * 0.9)); glint(ctx, w * 0.2, h * 0.245, h * 0.012, '#fff2d6'); ctx.globalAlpha = 1; glow(ctx, w * 0.2, h * 0.245, h * 0.02, '#ffe6c0', 0.15 * D.star); }
      if (D.moon > 0.01) {                                               // a moon rising on the right at blue hour
        const mx = w * 0.86, my = lerp(0.6, 0.44, D.moon) * h, mr = h * 0.034;
        glow(ctx, mx, my, mr * 3, '#b9c6ff', 0.12 * D.moon);
        ctx.globalAlpha = D.moon; ctx.fillStyle = '#d6dcf4'; disc(ctx, mx, my, mr); ctx.fillStyle = 'rgba(120,128,170,0.4)'; disc(ctx, mx - mr * 0.3, my - mr * 0.1, mr * 0.3); disc(ctx, mx + mr * 0.2, my + mr * 0.3, mr * 0.2); ctx.globalAlpha = 1;
      }
    }
    // the far islands: seven, smaller, in haze; little towers whose beacon fires light in P2
    const FARI = [[0.06, 0.43, 0.55], [0.17, 0.33, 0.4], [0.36, 0.3, 0.35], [0.62, 0.34, 0.45], [0.72, 0.45, 0.7], [0.83, 0.38, 0.5], [0.95, 0.4, 0.5]];
    function paintFar(g, w, h, e) {
      e.falls = []; e.fires = [];
      for (const [x, y, s] of FARI) {
        const X = x * w, Y = y * h, S = h * 0.05 * s;
        farIsle(g, X, Y, S);
        e.falls.push([X + S * 1.6, Y + S * 0.2, S]); e.fires.push([X - S * 0.675, Y - S * 1.95]);
      }
      hazeAtop(g, w, h * 0.25, h * 0.6, '#e08a8c', 0.38, 0.48);
    }
    // one far island with its little tower (X, Y its deck's centre in px, S its size); the extension's far
    // islands are drawn by it too (task P7)
    function farIsle(g, X, Y, S) {
      g.fillStyle = '#7a4c7a'; poly(g, [X - S * 2.2, Y, X + S * 2.2, Y, X + S * 1.7, Y + S * 0.5, X + S * 1.25, Y + S * 0.7, X + S * 0.8, Y + S * 1.5, X + S * 0.35, Y + S * 1.7, X + S * 0.1, Y + S * 2.6, X - S * 0.3, Y + S * 1.6, X - S * 0.9, Y + S * 1.2, X - S * 1.4, Y + S * 0.9, X - S * 1.8, Y + S * 0.45]);
      g.fillStyle = '#5c3a6a'; poly(g, [X + S * 2.2, Y, X + S * 1.7, Y + S * 0.5, X + S * 1.25, Y + S * 0.7, X + S * 0.8, Y + S * 1.5, X + S * 0.35, Y + S * 1.7, X + S * 0.1, Y + S * 2.6, X + S * 0.4, Y + S * 0.4]);
      g.fillStyle = '#d9808e'; poly(g, [X - S * 2.2, Y, X - S * 1.4, Y + S * 0.9, X - S * 1.8, Y + S * 0.45]);
      g.fillStyle = '#c96f86'; g.fillRect(X - S * 2.2, Y - S * 0.25, S * 4.4, S * 0.3);
      g.fillStyle = '#8f5a80'; for (const q of [-1.6, -1.1, 1.3, 1.8]) disc(g, X + S * q, Y - S * 0.35, S * 0.32);
      g.fillStyle = '#6d4570'; g.fillRect(X - S * 0.9, Y - S * 1.3, S * 0.45, S * 1.1); poly(g, [X - S * 1.0, Y - S * 1.3, X - S * 0.675, Y - S * 1.9, X - S * 0.35, Y - S * 1.3]);
      g.fillStyle = '#9a6a86'; g.fillRect(X - S * 0.9, Y - S * 1.3, S * 0.16, S * 1.1);
    }
    // the citadel (k 0.25, pushed back and hazier): the same screen height, finer stone and more,
    // smaller windows that warm at dusk
    function paintCitadel(g, w, h, e) {
      const u = h * 0.008, base = 0.695 * h + u, foot = base + h * 0.05; e.castleWin = [];
      const tower = (cx, top, tw, roofH, pennant) => {
        const tg = g.createLinearGradient(cx - tw / 2, 0, cx + tw / 2, 0);
        tg.addColorStop(0, '#f0cfa8'); tg.addColorStop(0.3, '#c9a88f'); tg.addColorStop(0.7, '#9c8079'); tg.addColorStop(1, '#6f5865');
        g.fillStyle = tg; g.fillRect(cx - tw / 2, top, tw, foot - top);
        g.fillStyle = 'rgba(110,80,84,0.35)'; for (let yy = top + h * 0.02; yy < foot; yy += h * 0.016) g.fillRect(cx - tw / 2, yy, tw, 1);
        for (let k = 0; k < 5; k++) { g.fillStyle = k % 2 ? '#b39888' : '#9a7f74'; g.fillRect(cx - tw / 2 + k * tw / 5, top - u * 0.9, tw / 5 - 1, u * 0.9); }
        const rg = g.createLinearGradient(cx - tw * 0.62, 0, cx + tw * 0.62, 0);
        rg.addColorStop(0, '#8a6aa8'); rg.addColorStop(0.45, '#5a4580'); rg.addColorStop(1, '#3a2c58');
        g.fillStyle = rg; poly(g, [cx - tw * 0.62, top - u * 0.9, cx, top - u * 0.9 - roofH, cx + tw * 0.62, top - u * 0.9]);
        g.fillStyle = '#ffd36b'; disc(g, cx, top - u * 0.9 - roofH, u * 0.45);
        for (let k = 0; k < 5; k++) { const wy = top + (base - top) * (0.14 + k * 0.16); g.fillStyle = '#3a2840'; g.fillRect(cx - u * 0.42, wy, u * 0.84, u * 1.3); e.castleWin.push([cx - u * 0.3, wy + u * 0.22, u * 0.6, u * 1.0]); }
        if (pennant) {
          const px = cx, py = top - u * 0.9 - roofH;
          g.strokeStyle = '#4a3a3a'; g.lineWidth = Math.max(1, u * 0.2); g.beginPath(); g.moveTo(px, py); g.lineTo(px, py - u * 3); g.stroke();
          g.fillStyle = '#c63a46'; poly(g, [px, py - u * 3, px + u * 0.9, py - u * 2.6, px + u * 0.3, py - u * 0.9, px, py - u * 1.2]);
        }
      };
      const wg = g.createLinearGradient(w * 0.425, 0, w * 0.575, 0);
      wg.addColorStop(0, '#d0ae94'); wg.addColorStop(1, '#8e7272');
      g.fillStyle = wg; g.fillRect(w * 0.425, base - h * 0.14, w * 0.15, h * 0.14 + h * 0.05);
      g.fillStyle = '#e4c3a0'; g.fillRect(w * 0.425, base - h * 0.14, w * 0.15, u * 0.6);
      g.fillStyle = 'rgba(110,80,84,0.5)'; for (let yy = base - h * 0.125; yy < foot; yy += h * 0.022) g.fillRect(w * 0.425, yy, w * 0.15, 1);
      for (let k = 0; k < 11; k++) { g.fillStyle = '#a58a7c'; g.fillRect(w * 0.425 + k * w * 0.0145, base - h * 0.14 - u * 1.1, w * 0.0075, u * 1.1); }
      g.fillStyle = '#3a2840'; g.beginPath(); g.moveTo(w * 0.49, foot); g.lineTo(w * 0.49, base - h * 0.05); g.arc(w * 0.5, base - h * 0.05, w * 0.01, Math.PI, TAU); g.lineTo(w * 0.51, foot); g.closePath(); g.fill();
      tower(w * 0.437, base - h * 0.22, w * 0.03, h * 0.075, true);
      tower(w * 0.563, base - h * 0.22, w * 0.03, h * 0.075, true);
      tower(w * 0.462, base - h * 0.29, w * 0.03, h * 0.09, false);
      tower(w * 0.538, base - h * 0.29, w * 0.03, h * 0.09, false);
      tower(w * 0.5, base - h * 0.38, w * 0.05, h * 0.13, true);
      for (const bx of [0.45, 0.55]) {
        const X = w * bx, Y = base - h * 0.115;
        g.fillStyle = '#b8323f'; poly(g, [X - u * 1.2, Y, X + u * 1.2, Y, X + u * 1.2, Y + h * 0.05, X, Y + h * 0.043, X - u * 1.2, Y + h * 0.05]);
        g.fillStyle = '#d4505a'; poly(g, [X - u * 1.2, Y, X - u * 0.5, Y, X - u * 0.5, Y + h * 0.047, X - u * 1.2, Y + h * 0.05]);
        g.fillStyle = '#f2c14e'; g.fillRect(X - u * 1.2, Y, u * 2.4, u * 0.5); disc(g, X, Y + h * 0.021, u * 0.6);
      }
      hazeAtop(g, w, h * 0.15, h * 0.75, '#e2909a', 0.2, 0.26);
    }
    // the flank watchtowers (k 0.3): stone towers with an open belfry for a 3-D bell, a brazier on top,
    // and a long banner furled under the belfry (it drops open at the mega's surge)
    const TOWERS = [0.2, 0.8];
    function paintTowers(g, w, h, e) {
      e.belfry = [];
      for (const x01 of TOWERS) {
        const cx = x01 * w, top = h * 0.565, tw = h * 0.048, foot = h * 0.76, u = h * 0.008;
        const tg = g.createLinearGradient(cx - tw / 2, 0, cx + tw / 2, 0); tg.addColorStop(0, '#d8b49a'); tg.addColorStop(0.45, '#a8887e'); tg.addColorStop(1, '#6a5466');
        g.fillStyle = tg; g.fillRect(cx - tw / 2, top, tw, foot - top);
        g.fillStyle = 'rgba(100,70,80,0.4)'; for (let yy = top + h * 0.012; yy < foot; yy += h * 0.014) g.fillRect(cx - tw / 2, yy, tw, 1);
        // the open belfry: two posts, a roof, the dark opening the bell hangs in
        const bt = top - h * 0.06;
        g.fillStyle = '#2e2236'; g.fillRect(cx - tw * 0.42, bt, tw * 0.84, h * 0.06);
        g.fillStyle = '#b8968a'; g.fillRect(cx - tw / 2, bt, tw * 0.14, h * 0.06); g.fillRect(cx + tw * 0.36, bt, tw * 0.14, h * 0.06);
        g.fillStyle = '#c4a490'; g.fillRect(cx - tw * 0.6, bt - u * 0.8, tw * 1.2, u * 0.8);
        const rg = g.createLinearGradient(cx - tw * 0.7, 0, cx + tw * 0.7, 0); rg.addColorStop(0, '#8a6aa8'); rg.addColorStop(1, '#3a2c58');
        g.fillStyle = rg; poly(g, [cx - tw * 0.7, bt - u * 0.8, cx, bt - u * 0.8 - h * 0.05, cx + tw * 0.7, bt - u * 0.8]);
        g.fillStyle = '#4a3a3a'; g.fillRect(cx - tw * 0.18, bt - u * 0.8 - h * 0.062, tw * 0.36, h * 0.012);   // the brazier's bowl on the spire
        e.belfry.push({ x: cx, y: bt + h * 0.006, s: h * 0.022, top, tw, brazier: [cx, bt - u * 0.8 - h * 0.064] });
      }
      hazeAtop(g, w, h * 0.3, h * 0.8, '#e2909a', 0.14, 0.2);
    }

    function soil(g, w, h, e, gy, und, fl) {
      const solid = (x) => (isFinite(gy(x)) ? Math.min(fl(x) + h * 0.004, und(x)) : NaN);
      strata(g, w, h, gy, solid, [[h * 0.007, '#f0d9ae'], [h * 0.028, '#c8a283'], [Infinity, '#9a7470']], 1);
      contour(g, w, gy, solid, h * 0.017, 'rgba(120,84,84,0.3)', 1);
      const r = rng(19);
      g.strokeStyle = 'rgba(120,84,84,0.32)'; g.lineWidth = 1;
      for (let x = 0; x < w; x += h * 0.04) {
        const s = gy(x); if (!isFinite(s)) continue;
        for (let k = 0; k < 2; k++) { const y = s + h * (0.01 + k * 0.01), xx = x + (k % 2) * h * 0.02; if (y > fl(xx) - 2) continue; g.beginPath(); g.moveTo(xx, y); g.lineTo(xx, y + h * 0.009); g.stroke(); }
      }
      for (let x = 2; x < w - 2; x += h * 0.01) { const s = gy(x); if (r() < 0.55) { g.fillStyle = r() < 0.5 ? '#7fa060' : '#93b56c'; g.fillRect(x, s - h * 0.0035, h * 0.005, h * 0.005); } }
      for (const I of ISLES) { const a = Math.max(0, I.a * w), b = Math.min(w, I.b * w); lightAtop(g, a + (b - a) * 0.15, I.y * h, (b - a) * 0.55, h * 0.05, '#ffd79a', 0.32); }
      for (let x = 0; x < w; x += 2) { const f = fl(x); g.fillStyle = 'rgba(50,30,50,0.3)'; g.fillRect(x, f - h * 0.012, 2, h * 0.012); }
    }
    // sealed foundation stone (dressed blocks, rune seams), the islands' rock undersides, and the four
    // arch bridges that join them: voussoirs round each arch, a rune keystone, chains hanging slack
    // between the piers as drapes, a small lantern hanging still under each arch
    function floorArt(g, w, h, e, gy, und, fl) {
      const r = rng(23), a = 0, b = w;
      const ug = g.createLinearGradient(0, h * 0.68, 0, h * 1.1);
      ug.addColorStop(0, '#6a5068'); ug.addColorStop(0.5, '#4e3a58'); ug.addColorStop(1, '#3a2c48');
      bandFill(g, w, fl, und, ug, a, b);
      const course = (x) => Math.min(fl(x) + h * 0.026, und(x));
      bandFill(g, w, fl, course, '#7c6170', a, b);
      g.save(); g.beginPath(); g.moveTo(a, fl(a)); for (let x = a; x <= b; x += 2) g.lineTo(x, fl(x)); for (let x = b; x >= a; x -= 2) g.lineTo(x, course(x)); g.closePath(); g.clip();
      for (let x = a - h * 0.016, k = 0; x < b; x += h * 0.032, k++) {
        const y0 = fl(clamp(x, a, b));
        g.fillStyle = k % 2 ? '#86697a' : '#735869'; g.fillRect(x, y0, h * 0.032 - 1, h * 0.012);
        g.fillStyle = k % 2 ? '#6c5264' : '#7c6172'; g.fillRect(x + h * 0.016, y0 + h * 0.013, h * 0.032 - 1, h * 0.012);
      }
      g.strokeStyle = 'rgba(255,200,110,0.55)'; g.lineWidth = Math.max(1, h * 0.002);
      for (let x = a + h * 0.03; x < b - h * 0.02; x += h * 0.06) { const y = fl(x) + h * 0.007; g.beginPath(); g.moveTo(x, y); g.lineTo(x + h * 0.007, y + h * 0.005); g.lineTo(x + h * 0.014, y); g.moveTo(x + h * 0.007, y + h * 0.005); g.lineTo(x + h * 0.007, y + h * 0.012); g.stroke(); }
      g.restore();
      g.strokeStyle = '#d6a088'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = a; x <= b; x += 2) x > a ? g.lineTo(x, fl(x) + 0.5) : g.moveTo(x, fl(x) + 0.5);
      g.stroke();
      // the arches: voussoirs fanned round each intrados, the keystone with its rune, slack chains, a lantern
      e.keys = []; e.lanterns = [];
      for (const bx of BR) {
        const X = bx * w, deck = gy(X), crown = deck + h * 0.05, sp = AW * w;
        g.strokeStyle = '#5a4258'; g.lineWidth = Math.max(1, h * 0.003);
        for (let k = 1; k < 12; k++) {
          const q = -1 + k / 6, x = X + q * sp * 0.98, y = gy(x) + h * 0.05 + RISE * h * (1 - Math.sqrt(Math.max(0, 1 - q * q)));
          const nx = -q * h * 0.03, ny = -Math.sqrt(Math.max(0, 1 - q * q)) * h * 0.03 - h * 0.004;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + nx * 0.6, y + ny * 0.8); g.stroke();
        }
        g.strokeStyle = '#d9a08a'; g.lineWidth = Math.max(1, h * 0.0028); g.beginPath();
        for (let k = 0; k <= 24; k++) { const q = -1 + k / 12, x = X + q * sp * 0.995, y = gy(x) + h * 0.05 + RISE * h * (1 - Math.sqrt(Math.max(0, 1 - q * q))); k ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
        g.fillStyle = '#8c6c7c'; poly(g, [X - h * 0.009, crown - h * 0.012, X + h * 0.009, crown - h * 0.012, X + h * 0.006, crown + h * 0.004, X - h * 0.006, crown + h * 0.004]);
        g.strokeStyle = 'rgba(255,200,110,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X - h * 0.003, crown - h * 0.008); g.lineTo(X, crown - h * 0.002); g.lineTo(X + h * 0.003, crown - h * 0.008); g.stroke();
        e.keys.push([X, crown - h * 0.004]);
        for (const dy of [0.03, 0.055]) {                                     // chains hanging slack between the piers
          const x0 = X - sp * 0.95, x1 = X + sp * 0.95, y0 = gy(x0) + h * (0.05 + dy + 0.05), y1 = gy(x1) + h * (0.05 + dy + 0.05), sag = h * 0.03, n = Math.max(4, Math.round((x1 - x0) / (h * 0.006)));
          for (let k = 0; k <= n; k++) {
            const q = k / n, x = lerp(x0, x1, q), y = lerp(y0, y1, q) + sag * 4 * q * (1 - q);
            if (y < und(x)) continue;
            g.strokeStyle = k % 2 ? '#4a3e52' : '#3a3044'; g.lineWidth = Math.max(1, h * 0.002);
            g.beginPath(); if (k % 2) g.ellipse(x, y, h * 0.0038, h * 0.0019, 0, 0, TAU); else g.ellipse(x, y, h * 0.0013, h * 0.003, 0, 0, TAU); g.stroke();
          }
        }
        const lx = X, ly = crown + h * 0.03;                                   // a lantern hanging still under the arch
        g.strokeStyle = '#3a3044'; g.lineWidth = 1; g.beginPath(); g.moveTo(lx, crown + 1); g.lineTo(lx, ly - h * 0.006); g.stroke();
        g.fillStyle = '#4a3a3a'; g.fillRect(lx - h * 0.005, ly - h * 0.006, h * 0.01, h * 0.012); g.fillStyle = '#6a4a3a'; g.fillRect(lx - h * 0.006, ly - h * 0.008, h * 0.012, h * 0.003);
        g.fillStyle = '#7a5a40'; g.fillRect(lx - h * 0.0035, ly - h * 0.003, h * 0.007, h * 0.007);
        e.lanterns.push([lx, ly]);
      }
      // sun-side rim light on the undersides, roots hanging below
      g.strokeStyle = '#d98a86'; g.lineWidth = Math.max(1, h * 0.004);
      for (const I of ISLES) {
        g.beginPath(); let pen = false;
        for (let x = Math.max(0, I.a * w + AW * w); x <= I.tx * w; x += 2) { const y = und(x), s = gy(x); if (!isFinite(y) || y <= s + h * 0.06) { pen = false; continue; } pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; }
        g.stroke();
      }
      for (let k = 0; k < 28; k++) {
        const x = r() * w, y = und(x), L = h * (0.02 + r() * 0.05);
        if (y < gy(x) + h * 0.07) continue;
        g.strokeStyle = '#3c4a3a'; g.lineWidth = Math.max(1, h * 0.0026);
        g.beginPath(); g.moveTo(x, y - 2); g.quadraticCurveTo(x + h * 0.01, y + L * 0.5, x - h * 0.004, y + L); g.stroke();
        g.fillStyle = '#56704a'; disc(g, x - h * 0.004, y + L, h * 0.0035);
      }
    }

    // ---- 3-D props --------------------------------------------------------------------------------
    const AIRSHIP = (() => {
      const S = new Shape();
      const prof = [[1, 0], [0.93, 0.11], [0.8, 0.19], [0.55, 0.245], [0.42, 0.256], [0.36, 0.26], [0.05, 0.268], [-0.05, 0.268], [-0.32, 0.258], [-0.38, 0.255], [-0.6, 0.22], [-0.82, 0.15], [-0.95, 0.07], [-1, 0]];
      S.lathe(prof, 12, (i) => (i === 4 || i === 8 ? '#b8323f' : i === 6 ? '#e8b85a' : '#8a6490'));
      S.plate([[-0.6, -0.16], [-0.95, -0.06], [-1.06, -0.42], [-0.86, -0.42]], 'z', 0.018, '#a82e3a');
      S.plate([[-0.6, 0.16], [-0.95, 0.06], [-1.06, 0.4], [-0.86, 0.4]], 'z', 0.018, '#a82e3a');
      S.plate([[-0.6, 0.16], [-0.95, 0.06], [-1.06, 0.42], [-0.86, 0.42]], 'y', 0.018, '#a82e3a');
      S.plate([[-0.6, -0.16], [-0.95, -0.06], [-1.06, -0.42], [-0.86, -0.42]], 'y', 0.018, '#a82e3a');
      S.box(-0.3, 0.22, 0.25, 0.36, -0.075, 0.075, '#3e2c46');
      S.box(-0.24, 0.16, 0.28, 0.31, -0.079, 0.079, '#ffcf7a', [false, false, false, false, true, true]);
      S.box(-0.21, -0.18, 0.2, 0.26, -0.012, 0.012, '#3a2840');
      S.box(0.1, 0.13, 0.2, 0.26, -0.012, 0.012, '#3a2840');
      S.box(-0.4, -0.26, 0.27, 0.33, 0.1, 0.17, '#4e3c56');
      S.box(-0.4, -0.26, 0.27, 0.33, -0.17, -0.1, '#4e3c56');
      return S.build();
    })();
    const SHIPL = Object.assign({}, SUNL);
    // the sky's own colour at a screen height (the keyframes crossfaded, as drawSky does)
    function skyAt(D, y01) {
      const b = clamp(Math.floor(y01 / 0.7 * 9), 0, 8), i0 = Math.floor(D.kf), fr = Math.round((D.kf - i0) * 32) / 32;
      return mix(SKYS[i0][b], SKYS[Math.min(5, i0 + 1)][b], fr);
    }
    function airship(ctx, P, x, y, z, dx, dz, s, t, F, alpha, bank, night, haze, D) {
      const m = rot3(yawOf(dx, dz), 0.04 * Math.sin(t * 0.5), bank || 0), L = SHIPL;
      L.z0 = -1e9; L.z1 = 0;                                                  // an even haze toward the sky behind it
      L.hmax = haze || 0.6; L.haze = hexRgb(skyAt(D, proj(P, x, y, z)[1] / (P.vy / 0.53))); L.kc = night > 0 ? [0.95 - 0.5 * night, 0.68 - 0.3 * night, 0.45 - 0.1 * night] : SUNL.kc;
      ctx.globalAlpha = alpha;
      drawMesh(ctx, AIRSHIP, { x, y, z, s, m }, P, L);
      const nose = mulv(m, 1, 0, 0);
      for (const sd of [-1, 1]) {
        const pp = mulv(m, -0.42, 0.3, sd * 0.135), [px, py, iz] = proj(P, x + pp[0] * s, y + pp[1] * s, z + pp[2] * s);
        discEllipse(ctx, px, py, s * iz * 0.075, nose); ctx.fillStyle = 'rgba(230,205,215,0.22)'; ctx.fill();
      }
      if (night > 0.05) for (const sd of [-1, 1]) {                       // running lights after sunset: steady, no strobes
        const lp = mulv(m, 0.1, 0.31, sd * 0.09), [lx, ly] = proj(P, x + lp[0] * s, y + lp[1] * s, z + lp[2] * s);
        ctx.fillStyle = sd < 0 ? '#ff7a6a' : '#8affb0'; ctx.fillRect(lx - 0.8, ly - 0.8, 1.6, 1.6);
      }
      ctx.globalAlpha = 1;
      if (ARENA_PROBE) ARENA_PROBE.push(['airship:' + (s > 0.3 * P.F / 1.6 ? 'big' : 'small'), proj(P, x, y, z).slice(0, 2), s * P.F / z, alpha]);
    }
    // the big airship's loop: right of x 0.68, behind the citadel; its far half behind the far islands.
    // P2: it breaks the loop, banks away in a 3-D turn and sinks into the cloud sea; the win brings it back
    const LOOP = { xc: 0.82, ax: 0.1, yc: 0.36, zc: 8, za: 2.2, per: 84 };
    function loopAt(w, h, tt) {
      const P = VP(w, h), th = TAU * fract(tt / LOOP.per + 0.12), c = W3(P, LOOP.xc * w, LOOP.yc * h, LOOP.zc);
      return { P, th, x: c[0] + LOOP.ax * w * LOOP.zc * Math.sin(th), y: c[1] + Math.sin(tt * 0.5) * h * 0.03 * LOOP.zc, z: (LOOP.zc + LOOP.za * Math.cos(th)) * P.F,
        dx: LOOP.ax * w * LOOP.zc * Math.cos(th), dz: -LOOP.za * P.F * Math.sin(th) };
    }
    function bigShip(ctx, w, h, t, F, D, wantFar) {
      const tt = t * (F.rd ? 0.3 : 1);
      let S = loopAt(w, h, tt), al = 0.94, sink = 0;
      const gone = F.phase >= 2 ? (F.prev >= 2 ? 1 : clamp01((t - F.phaseAt) / 8)) : F.prev >= 2 ? 1 - F.moodK : 0;
      const back = F.end && F.end.kind === 'defeat' ? smooth(clamp01(F.end.age / 3)) : 0;
      if (gone > 0 && back < 1) {
        if (F.phase >= 2 && F.prev < 2) {                                  // the break-away: from where it was at phaseAt
          const S0 = loopAt(w, h, F.phaseAt * (F.rd ? 0.3 : 1)), q = gone;
          S = { P: S0.P, th: S0.th, x: S0.x + q * w * 0.25, y: S0.y + q * q * h * 0.9, z: S0.z + q * S0.P.F * 1.5, dx: 1, dz: 0.4 };
          sink = q; al *= 1 - smooth(clamp01((q - 0.55) / 0.45));
        } else al *= 1 - gone;
      }
      if (back > 0 && gone > 0) al = Math.max(al * (1 - back), 0.94 * back);
      if (al < 0.01) return;
      const far = Math.cos(S.th) > 0; if (far !== wantFar) return;
      const [sx, sy] = proj(S.P, S.x, S.y, S.z);
      al *= quiet(F, w, h, sx, sy);
      airship(ctx, S.P, S.x, S.y, S.z, S.dx, S.dz, h * 0.33, t, F, al * 0.75, -0.35 * sink, D.night, 0.88, D);
    }
    function smallShip(ctx, w, h, t, F, D) {
      const k = F.mood([1, 0, 0]); if (k < 0.01) return;
      // the small far airship comes in from the left edge and draws away into the distance, past the
      // sun, fading out before the boss column (P1 only)
      const P = VP(w, h), per = 120, q0 = fract(t / per + 0.55); if (q0 > 0.5) return;
      const qq = q0 / 0.5, q = F.rd ? 0.45 + (qq - 0.5) * 0.12 : qq;
      const A = W3(P, -w * 0.1, h * 0.43, 12), B = W3(P, w * 0.27, h * 0.395, 18);
      const x = lerp(A[0], B[0], q), y = lerp(A[1], B[1], q), z = lerp(A[2], B[2], q);
      airship(ctx, P, x, y, z, B[0] - A[0], B[2] - A[2], h * 0.29, t, F, clamp01(qq / 0.08) * clamp01((1 - qq) / 0.25) * 0.75 * k, 0, D.night, 0.7, D);
    }
    // birds: a loose flock wheeling far right (centred on 0.80 w); they roost at sunset, scatter in P2
    function birds(ctx, w, h, t, F, D) {
      const n = Math.round(6 * (1 - smooth(clamp01((D.s - 0.6) / 0.25)))) , k = (1 - F.mood([0, 1, 1])) * (F.end && F.end.kind === 'defeat' ? 1 : 1);
      if (n < 1 || k < 0.02) return;
      const P = VP(w, h), C = W3(P, w * 0.8, h * 0.27, 12), R = P.F * 0.55, sp = F.amb, b = h * 0.1;
      ctx.strokeStyle = rgbaQ('#462448', 0.8 * k); ctx.lineWidth = Math.max(1, h * 0.0022); ctx.lineJoin = 'round';
      for (let i = 0; i < n; i++) {
        const th = t * sp * 0.09 + i * 0.16, x = C[0] + R * Math.cos(th) + Math.sin(i * 2.3) * b * 1.5, z = C[2] + R * Math.sin(th) + Math.cos(i * 1.7) * b * 1.5, y = C[1] + Math.sin(t * 0.4 + i) * b * 0.5 + (i % 3) * b * 0.5;
        const hx = -Math.sin(th), hz = Math.cos(th), rx = hz, rz = -hx, f = Math.sin(t * (F.rd ? 3 : 7) + i * 1.9) * 0.75;
        const B0 = proj(P, x, y, z), el = [], tp = [];
        for (const sd of [-1, 1]) {
          const ca = Math.cos(f * 0.6), sa = Math.sin(f * 0.6), E = [sd * rx * b * 0.5 * ca, -b * 0.5 * sa, sd * rz * b * 0.5 * ca];
          const T2 = [E[0] + sd * rx * b * 0.5 * Math.cos(f), E[1] - b * 0.5 * Math.sin(f), E[2] + sd * rz * b * 0.5 * Math.cos(f)];
          el.push(proj(P, x + E[0], y + E[1], z + E[2])); tp.push(proj(P, x + T2[0], y + T2[1], z + T2[2]));
        }
        ctx.beginPath(); ctx.moveTo(tp[0][0], tp[0][1]); ctx.lineTo(el[0][0], el[0][1]); ctx.lineTo(B0[0], B0[1]); ctx.lineTo(el[1][0], el[1][1]); ctx.lineTo(tp[1][0], tp[1][1]); ctx.stroke();
        if (ARENA_PROBE) ARENA_PROBE.push(['bird', [B0[0], B0[1]], b * B0[2], k]);
      }
    }
    // rubble under the islands: low-poly rocks turning slowly; an impact breaks 1-3 more off the
    // underside, which tumble away into the cloud sea in true 3-D (shrinking with depth) and leave a
    // soft ring dimple in the cloud tops; always below the floor line, moving away from play
    const RUBBLE = [0, 1, 2, 3, 4, 5, 6].map((i) => { const R = icoRock(80 + i, 0.55), S = new Shape(); S.part(R.V, R.F, ['#c8a283', '#a88068', '#d8b48f', '#8f6d6a']); return S.build(); });
    const RUBL = { k: norm3([-0.8, -0.35, 0.3]), kc: [0.4, 0.28, 0.22], a: [0.5, 0.42, 0.58], r: norm3([-0.95, 0, 0.3]), rc: [30, 18, 10], steps: 3, seam: 0.5, haze: hexRgb('#8a6a8c'), z0: -1, z1: 1, hmax: 0.4 };
    function rubble(ctx, w, h, t, F) {
      for (let i = 0; i < RUBBLE.length; i++) {
        const I = ISLES[i % ISLES.length], x = lerp(Math.max(0.02, I.a + 0.04), Math.min(0.98, I.b - 0.04), 0.2 + hash(i * 3.3) * 0.6) * w;
        const y = under(x / w) * h + h * (0.035 + hash(i * 5.1) * 0.05) + Math.sin(t * 0.6 * F.amb + i) * h * 0.006, s = h * (0.007 + hash(i) * 0.008);
        if (y > h + s * 2) continue;
        drawMesh(ctx, RUBBLE[i], { x: 0, y: 0, z: 0, s, m: rot3(t * 0.21 * F.amb + i, t * 0.13 * F.amb + i * 2, t * 0.17 * F.amb) }, { ortho: true, cx: x, cy: y }, RUBL);
      }
    }
    function dimple(ctx, w, h, x, y, q, a) { if (q <= 0 || q >= 1) return; const rx = h * (0.02 + 0.06 * q); ctx.strokeStyle = rgbaQ('#4a3060', a * (1 - q)); ctx.lineWidth = Math.max(1, h * 0.004 * (1 - q)); ctx.beginPath(); ctx.ellipse(x, y, rx, rx * 0.16, 0, 0, TAU); ctx.stroke(); }
    function stones(ctx, w, h, t, F) {
      for (const R of F.reacts) {
        if (R.kind !== 'impact' && R.kind !== 'boss' && R.kind !== 'minion') continue;
        if (R.x01 < 0 || R.x01 > 1) continue;                            // (P7) an extension's event: reactX
        const xs = R.kind === 'boss' ? [R.x01 - 0.08, R.x01, R.x01 + 0.08] : [R.x01];
        for (let j = 0; j < xs.length; j++) {
          const x01 = clamp(xs[j], 0.03, 0.97), x = x01 * w, yu = under(x01) * h, cloudY = h * 0.94;
          if (R.kind === 'minion') { if (F.rd) pool(ctx, x, cloudY, h * 0.05, h * 0.009, 0, '#3a2450', 0.2 * env(R, 0.4, 1)); else dimple(ctx, w, h, x, cloudY, R.age / 2, 0.5); continue; }
          if (F.rd || F.quality < 2) { pool(ctx, x, yu + h * 0.01, h * 0.03, h * 0.01, 0, '#2a1830', 0.25 * env(R, 0.4, 0.8)); continue; }   // reduced: a soft dust darkening
          const n = 1 + Math.floor(hash(R.seed * 1.3 + j) * 3);
          for (let k = 0; k < n; k++) {
            const a = R.age - k * 0.12; if (a < 0) continue;
            const q = clamp01(a / 1.9), dz = 1 + q * 1.6, y = yu + h * 0.01 + 0.5 * h * 0.5 * a * a / dz, xx = x + (hash(R.seed + k * 3.1 + j) - 0.5) * h * 0.04 / dz;
            if (y > cloudY + h * 0.02) continue;
            ctx.globalAlpha = (1 - q) * 0.95 * clamp01(a / 0.4);
            drawMesh(ctx, RUBBLE[(R.seed + k + j) % 7], { x: 0, y: 0, z: 0, s: h * 0.008 / dz, m: rot3(a * 2.1 + k, a * 1.3, a * 1.7 + j) }, { ortho: true, cx: xx, cy: y }, RUBL);
            ctx.globalAlpha = 1;
          }
          dimple(ctx, w, h, x, cloudY, (R.age - 1.1) / 1.3, 0.55);
        }
      }
    }
    // the bells: lathed bronze, hung in the open belfries; a volley swings the one on its side once in
    // 3-D (its mouth tips toward us, its bronze catching the light), the mega's shock rings both, the win
    // swings both twice. Reduced motion: a glow instead of a swing.
    const BELL = (() => { const S = new Shape(); S.lathe([[0, 0.02], [0.08, 0.2], [0.3, 0.28], [0.62, 0.36], [0.85, 0.48], [0.95, 0.56], [1, 0.58]], 12, (i, j) => (i === 5 ? '#e0b058' : j % 3 === 0 ? '#c8923c' : '#b07c30')); return S.build(); })();
    const BELLL = { k: norm3([-0.7, -0.4, -0.5]), kc: [0.95, 0.75, 0.5], a: [0.42, 0.34, 0.36], r: norm3([0.8, -0.2, -0.3]), rc: [60, 40, 30], steps: 3, spec: 0.7, seam: 0.4 };
    const mm = (A, B) => [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
    const DOWN = rot3(0, Math.PI / 2, 0);                                // the lathe's axis turned to hang down
    // (P7) j: an extension watchtower's index in TWX (its bell answers the volleys bellOf gives it); without j a
    // flank tower's bell, which answers its side's volleys in the frame and the extension's nearest it
    function swingOf(F, side, j) {
      let a = 0, gl = 0;
      for (const R of F.reacts) if (R.kind === 'volley' && (j == null ? (R.x01 < 0.5 ? 0 : 1) === side && bellOf(R) < 0 : bellOf(R) === j)) { const q = R.age; a += 0.55 * Math.sin(TAU * q / 1.2) * Math.exp(-q / 1.1); gl = Math.max(gl, env(R, 0.4, 0.8)); }
      if (F.mega && F.fusion != null && F.fusion < 7 && F.fusion > 4.4) { const q = F.fusion - 4.4; a += 0.5 * Math.sin(TAU * q / 1.2) * Math.exp(-q / 1.2); gl = Math.max(gl, clamp01(1 - q / 2.5)); }
      if (F.end && F.end.kind === 'defeat' && F.end.age < 5) { const q = F.end.age; a += 0.6 * Math.sin(TAU * q / 1.25) * Math.exp(-q / 2.2); gl = Math.max(gl, clamp01(1 - q / 5)); }
      return F.rd ? { a: 0, gl } : { a, gl };
    }
    function bell(ctx, B, F, side, D, t, j) {
      const S = swingOf(F, side, j), psi = side ? 2.6 : 0.55;          // swings about a yoke turned ~30 deg from the screen
      const m = mm(rot3(psi, 0, S.a), mm(rot3(-psi, 0, 0), DOWN));
      drawMesh(ctx, BELL, { x: 0, y: 0, z: 0, s: B.s, m }, { ortho: true, cx: B.x, cy: B.y }, BELLL);
      if (S.gl > 0.01) glow(ctx, B.x, B.y + B.s * 0.5, B.s * 1.5, '#ffd68a', (F.rd ? 0.14 : 0.08) * S.gl);
    }
    // the side-tower banners: furled until the mega's surge drops them open under gravity
    function banner(ctx, B, F, h) {
      let k = F.mega ? (F.fusion == null || F.fusion >= 6 ? 1 : F.fusion < 4.4 ? 0 : 1 - Math.pow(1 - clamp01((F.fusion - 4.4) / 0.7), 2) * Math.cos((F.fusion - 4.4) * 9)) : 0, fade = 1;
      if (F.rd && F.mega) { k = 1; fade = F.fusion == null ? 1 : clamp01((F.fusion - 4.4) / 1.5); }   // reduced: the open banner fades in, no drop
      const L = h * (0.012 + 0.11 * clamp01(k)), x0 = B.x - B.tw * 0.42, x1 = B.x + B.tw * 0.42, y0 = B.top + h * 0.004;
      if (fade < 1) { ctx.fillStyle = '#9a2a36'; ctx.fillRect(x0, y0, x1 - x0, h * 0.012); if (fade <= 0) return; ctx.globalAlpha = fade; }
      ctx.fillStyle = '#9a2a36'; ctx.fillRect(x0, y0, x1 - x0, L);
      ctx.fillStyle = '#c63a46'; ctx.fillRect(x0, y0, (x1 - x0) * 0.4, L);
      ctx.fillStyle = '#f2c14e'; ctx.fillRect(x0, y0, x1 - x0, Math.max(1, h * 0.003));
      if (k > 0.3) { ctx.fillStyle = '#f2c14e'; disc(ctx, B.x, y0 + L * 0.45, B.tw * 0.16); poly(ctx, [x0, y0 + L, B.x, y0 + L - h * 0.008, x1, y0 + L, x1, y0 + L + 0.5, x0, y0 + L + 0.5]); }
      ctx.globalAlpha = 1;
    }

    // a far island's beacon fire (the i-th to light) and its waterfall, live; the extension's far islands
    // have them too (task P7)
    function fire(ctx, x, y, i, h, t, F, p2) {
      const k = F.prev >= 2 ? 1 : clamp01((t - F.phaseAt - 0.8 * i) / 1); if (k <= 0) return;
      ctx.fillStyle = rgbaQ('#ffcf6a', 0.9 * k * p2); ctx.fillRect(x - 0.8, y - 0.8, 1.6, 1.6); glow(ctx, x, y, h * 0.012, '#ffb04a', (0.18 + 0.04 * Math.sin(t * 1.2 + i)) * k * p2);
    }
    function fall(ctx, x, y, S, h, t, sp, D) {
      const L = h * 0.3;
      ctx.fillStyle = 'rgba(220,215,250,0.28)'; ctx.fillRect(x - S * 0.12, y, S * 0.24, L);
      ctx.fillStyle = 'rgba(245,240,255,0.4)';
      for (let k = 0; k < 6; k++) { const q = fract(k / 6 + t * 0.245 * sp / 0.7); ctx.fillRect(x - S * 0.08, y + q * L, S * 0.16, S * 0.35); }
      if (D.night > 0.3) glow(ctx, x, y + L * 0.6, S * 1.4, '#ffc46a', 0.1 * (D.night - 0.3) * D.lamp);   // lantern light in the spray after dark
    }
    // ---- the planes ----------------------------------------------------------------------------
    function animSky(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F));
      drawSky(ctx, w, h, t, F, e, D);
      bigShip(ctx, w, h, t, F, D, true);
      birds(ctx, w, h, t, F, D);
    }
    function animFar(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F)), sp = F.amb * 0.7;
      // P2: beacon fires on the far islands light one by one, the citadel calling its allies
      const p2 = F.mood([0, 1, 1]);
      if (e.fires && p2 > 0.01) e.fires.forEach(([x, y], i) => fire(ctx, x, y, i, h, t, F, p2));
      if (e.falls) for (const [x, y, S] of e.falls) fall(ctx, x, y, S, h, t, sp, D);
      if (e.fs.ext) farX(ctx, w, h, t, F, D, e, p2, sp);   // (P7) the extension's far islands: their fires and falls
      bank(ctx, w, h, e, 0, fract(t * F.amb * 0.0018) * w, -h * 0.025 * D.s, D.night);
      smallShip(ctx, w, h, t, F, D);
    }
    function animMid(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F));
      bigShip(ctx, w, h, t, F, D, false);
      bank(ctx, w, h, e, 1, fract(t * F.amb * 0.0036) * w, 0, D.night);
      // MEGA: a pressure ring spreads over the cloud tops from beneath the citadel; the assembling
      // Tempest's soft shadow grows on the cloud sea, then follows it
      if (F.mega) {
        const fu = F.fusion == null ? 99 : F.fusion, cy = h * 0.655;
        if (fu < 2.4) {
          const q = clamp01(fu / 2);
          if (F.rd) pool(ctx, w * 0.5, cy, w * 0.3, h * 0.03, 0, '#2a1838', 0.15 * Math.sin(Math.PI * q));
          else for (const k of [1, 0.82]) { const rx = w * 0.48 * q * k; ctx.strokeStyle = rgbaQ('#fff0e0', 0.15 * (1 - q)); ctx.lineWidth = Math.max(1, h * 0.004); ctx.beginPath(); ctx.ellipse(w * 0.5, cy, Math.max(1, rx), Math.max(0.5, rx * 0.11), 0, 0, TAU); ctx.stroke(); }
        }
        const grow = fu < 6 ? smooth(clamp01((fu - 0.8) / 3.6)) : 1, sx = (F.boss.x01 + 0.04 * (1 - D.night)) * w;
        if (grow > 0.01) pool(ctx, sx, cy + h * 0.01, w * 0.13 * (F.rd ? 1 : 0.4 + 0.6 * grow), h * 0.025, 0, '#1a0e24', 0.18 * grow);
      }
    }
    function animCastle(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F));
      // the castle's windows warm at dusk: the lamplighters start at the castle and walk outward
      if (e.castleWin) {
        const win = F.end && F.end.kind === 'defeat' ? 1 : smooth(clamp01((D.s - 0.66) / 0.06));
        if (win > 0.01) for (const [x, y, ww, hh] of e.castleWin) { ctx.fillStyle = rgbaQ('#ffc56a', 0.85 * win); ctx.fillRect(x, y, ww, hh); glow(ctx, x + ww / 2, y + hh / 2, ww * 2.2, '#ffb04a', 0.12 * win); }
      }
    }
    function animTowers(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F)), p3 = F.mood([0, 0, 1]);
      if (e.belfry) e.belfry.forEach((B, side) => {
        bell(ctx, B, F, side, D, t);
        banner(ctx, B, F, h);
        if (p3 > 0.01) { const [bx, by] = B.brazier, f = 0.8 + 0.2 * Math.sin(t * 1.4 + side * 2); glow(ctx, bx, by, h * 0.03, '#ff9a3a', 0.22 * p3 * f); ctx.fillStyle = rgbaQ('#ffcf6a', p3); ctx.fillRect(bx - 1.5, by - 1.5, 3, 2.5); }
      });
      if (e.fs.ext) towersX(ctx, w, h, t, F, D, e, p3);   // (P7) the extension's watchtowers: bells, banners, braziers
      // P3 storm crown: violet everywhere but the trapped last light; the far scene darkens toward night
      const v = 0.45 * p3 + 0.35 * D.night;
      if (v > 0.01) {
        ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = rgbaQ(mix('#d8c4ec', '#b4a8dc', D.night), v); ctx.fillRect(-2, -2, w + 4, h * 0.8);
        if (e.fs.ext) fillOutside(ctx, e.fs.vis[P_TOW], w, h * 0.8);   // (P7) and over the rest of the view: the extension, the sky above
        ctx.restore();
      }
      if (p3 > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'screen'; pool(ctx, w * 0.5, h * 0.64, w * 0.6, h * 0.03, 0, '#ffb04a', 0.12 * p3); ctx.restore(); }
    }
    function animLow(ctx, w, h, t, o, e, dark, F) {
      const D = F.day || (F.day = dayOf(F));
      bank(ctx, w, h, e, 2, fract(t * F.amb * 0.0054) * w, 0, D.night);
      rubble(ctx, w, h, t, F);
      if (e.fs.ext) rubbleX(ctx, w, h, t, F, e);   // (P7) rubble turning under the extension's islands
      stones(ctx, w, h, t, F);
      reactX(ctx, w, h, F);                         // (P7) the extension's events, answered behind their lanes
      // WEAK: the nearest bridge's keystone rune glows gold (behind the bridge: seen round the keystone
      // through the arch, never drawn over the play terrain)
      for (const R of F.reacts) {
        if (R.kind !== 'weak' || R.x01 < 0 || R.x01 > 1) continue;   // (P7) an extension's weak spot: reactX
        let best = null, bd = 9; for (const b of BR) { const X = b * w, Y = (ground(b) + 0.05) * h; const d = Math.abs(b - R.x01); if (d < bd && !nearBoss(F, w, h, X, Y)) { bd = d; best = [X, Y]; } }
        if (best) { const k = env(R, 0.4, 1); ctx.save(); ctx.globalCompositeOperation = 'lighter'; glow(ctx, best[0], best[1] + h * 0.004, h * 0.03, '#ffc860', 0.11 * k); ctx.restore(); }
      }
    }
    // the play plane at nightfall: the turf keeps its exposure (>= 0.85x of 0:00) under a cool multiply,
    // with lantern fill; P3 traps a hot gold rim on the island lips
    function grade(ctx, w, h, t, o, e, F) {
      const D = F.day || (F.day = dayOf(F)), p3 = F.mood([0, 0, 1]);
      if (D.night < 0.01 && p3 < 0.01) return;
      ctx.save(); ctx.clip(e.below);
      // (P7) gradeX: the same grade carried over the extension's terrain in view
      if (D.night > 0.01) { ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = rgbaQ('#cfc4ec', 0.55 * D.night); ctx.fillRect(0, h * 0.6, w, h * 0.4); if (e.fs.ext) gradeX(ctx, w, h, e, false); }
      ctx.globalCompositeOperation = 'screen';
      if (p3 > 0.01) { ctx.strokeStyle = rgbaQ('#ffc060', 0.35 * p3); ctx.lineWidth = Math.max(1, h * 0.0025); ctx.beginPath(); for (let x = 0; x <= w; x += 3) { const y = ground(x / w) * h + 1; x ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke(); if (e.fs.ext) gradeX(ctx, w, h, e, true); }
      ctx.restore();
    }
    // the lanterns under the arches: lit by the lamplighters (7:00 - 9:00, outward from the castle),
    // all at once on the win; WEAK: the nearest bridge's keystone rune glows gold
    function mid(ctx, w, h, t, o, e, dark, gyNow, F) {
      const D = F.day || (F.day = dayOf(F));
      if (e.lanterns) e.lanterns.forEach(([x, y]) => {
        const rank = Math.abs(x / w - 0.5) / 0.32, at = 0.7 + 0.2 * rank;
        let k = smooth(clamp01((D.s - at) / 0.012));
        if (F.end && F.end.kind === 'defeat') k = Math.max(k, smooth(clamp01((F.end.age - rank * 0.6) / 0.5)));
        if (k <= 0.01) return;
        lamp(ctx, x, y, h, k);
      });
      if (e.fs.ext) lanternsX(ctx, w, h, F, D, e);   // (P7) the lanterns under the extension's arches
    }
    function lamp(ctx, x, y, h, k) {
      ctx.fillStyle = rgbaQ('#ffd27a', 0.9 * k); ctx.fillRect(x - h * 0.0035, y - h * 0.003, h * 0.007, h * 0.007);
      glow(ctx, x, y, h * 0.03, '#ffb04a', 0.2 * k);
    }

    // ---- THE EXTENSION (Plan P task P7; spec 3.7): more islands joined by level arch bridges, outer watchtowers,
    // the cloud sea below; each end the outermost island's tip and its watchtower --------------------------------
    // Per plane: the sky's bands, streaks and dusk stars carried on beside the frame and above it (k 0, live, from
    // one cached strip per keyframe and side); far islands with their falls and beacon fires (k 0.05, tiles); the
    // three cloud banks carried on as the periodic pictures they are (k 0.05, 0.15, 0.5); outer watchtowers on rock
    // outcrops, their bells, banners and braziers live as the flank towers' (k 0.3, tiles); rubble turning under the
    // new islands (k 0.5); and the play islands (def.ext.paintPlay): five more a side joined by arch bridges, the
    // approved turf and foundation stone carried on, the outermost running to the world's end over the deepest tip.
    // Everything live past the frame is drawn from the approved live layers only while the view reaches past the
    // frame (e.fs.ext, the framework's per-frame view) and only where nothing in the frame's own view can be, so the
    // approved frame draws exactly as approved. Nothing moves there that has no moving counterpart in the frame
    // (rubble, falls, fires, bells, banners).
    // Reactions to the extension's events are drawn where the event's own lane camera sees its lane (laneK, the
    // Lunar Rim's rule): an impact knocks stones off the underside under the lane, a Driller dimples the cloud sea
    // under it, a weak spot lights the nearest bridge's keystone, a volley swings the bell of the watchtower nearest
    // it (the flank towers' bells answer the lanes nearest them).
    const P_FAR = 1, P_MID = 2, P_TOW = 4, P_LOW = 5, P_PLAY = 6;   // the planes' indices in the planes list below
    const laneK = (q, k) => q - (clamp(q, WX0 + 0.5, WX1 - 0.5) - 0.5) * (1 - k);
    const GX = (x) => (x >= 0 && x <= 1 ? ground(x) : EXT_GROUND(clamp(x, WX0, WX1)));   // the widened ground
    // the extension's islands [a, b, tx, half, tip] (x01; y the deck): a, b its span between the bridges (the
    // first a side carries the approved outer island on to the first bridge); its rock underside tapers to a tip as
    // the approved islands' do (tx, over half either side, to tip), each tip midway between two lanes, so under
    // every lane the rock stays above 0.92 of the frame, where an impact's stones are still seen falling; the
    // outermost a side runs on to the world's end, its tip the world's last
    const ISLX = [
      [-0.3625, 0, -0.2125, 0.14, 0.98], [-0.6625, -0.3625, -0.5125, 0.15, 0.965], [-0.9625, -0.6625, -0.8125, 0.13, 0.975], [-1.2625, -0.9625, -1.1125, 0.15, 0.97], [WX0, -1.2625, -1.4125, 0.15, 0.98],
      [1, 1.3625, 1.2125, 0.15, 0.97], [1.3625, 1.6625, 1.5125, 0.13, 0.98], [1.6625, 1.9625, 1.8125, 0.15, 0.965], [1.9625, 2.2625, 2.1125, 0.14, 0.975], [2.2625, WX1, 2.4125, 0.15, 0.98],
    ].map(([a, b, tx, half, tip]) => Object.freeze({ a, b, tx, half, tip, y: IY[0] }));
    // the decks past the frame are 0.1 thick (the extension's floor lies 0.074 under every deck, FLOOR_P, so the
    // foundation stone holds it); each arch's crown 0.092 under its deck, its intrados rising 0.075 to the piers
    // over 0.045 of the frame either side (the approved arches' rise)
    const DECK = 0.1, CROWN = 0.092, AWX = 0.045, RISEX = 0.075;
    // an island's underside at x (under()'s rule; half from the island's span when it gives none)
    const lobe = (x, I, rough) => { const half = I.half || Math.max(I.tx - I.a, I.b - I.tx), d = Math.abs(x - I.tx) / half, k = Math.pow(clamp01(1 - d), 1.5); return I.y + 0.035 + (I.tip - I.y - 0.035) * k + (fbm(x * 30, 62) - 0.5) * rough * k; };
    // the rock's underside over the whole world (x01): the approved one in the frame; past it the approved outer
    // island's own lobe (so it runs on at the seam), the extension's islands' and the deck, its 0.05 at the seam
    // thickening to 0.1 over 0.015, the arches cut under it
    function underX(x) { return x >= 0 && x <= 1 ? under(x) : underG(clamp(x, WX0, WX1), GX(x)); }
    function underG(x, g) {                                                // past the frame, the ground g there given
      const I0 = ISLES[x < 0 ? 0 : 4];
      let u = g + lerp(0.05, DECK, smooth(clamp01((x < 0 ? -x : x - 1) / 0.015)));
      if (x >= I0.a - 0.05 && x <= I0.b + 0.05) u = Math.max(u, lobe(x, I0, 0.03));
      for (const I of ISLX) if (Math.abs(x - I.tx) <= I.half + 0.05) u = Math.max(u, lobe(x, I, 0.03));
      for (const b of BRX) { const q = (x - b) / AWX; if (Math.abs(q) < 1) u = Math.min(u, g + CROWN + RISEX * (1 - Math.sqrt(1 - q * q))); }
      return u;
    }
    // the outer watchtowers [x01 of their plane (k 0.3), scale]: two a side and, at each end, the outermost
    // island's watchtower, the tallest. From every lane's own camera the nearest of them or of the two flank
    // towers stands within 0.15 of it, so a bell answers that lane's volley close by
    const TWX = [[-0.06, 0.92], [-0.25, 1.05], [-0.4, 1.35], [1.06, 0.95], [1.25, 1.02], [1.4, 1.35]];
    const TOWER_K = 0.3;
    // the far islands past the frame [x01 of their plane (k 0.05), y, size], as FARI
    const FARX = [[-0.13, 0.4, 0.55], [-0.27, 0.33, 0.42], [1.12, 0.42, 0.6], [1.26, 0.35, 0.45]];
    const EXT_ANCHORS = Object.freeze(TWX.map((T) => Object.freeze(['volley', T[0]])).concat(BRX.map((b) => Object.freeze(['weak', b])),
      [Object.freeze(['impact', 'the island undersides under each lane']), Object.freeze(['minion', 'the cloud sea under each lane'])]));
    // which watchtower's bell answers a volley: -1 a flank tower's (every event in the frame; past it, when a flank
    // tower is the nearest to the lane's point on the towers' plane), else the index of the extension's in TWX
    function bellOf(R) {
      if (R.x01 >= 0 && R.x01 <= 1) return -1;
      const p = laneK(R.x01, TOWER_K); let best = -1, bd = Math.abs(p - TOWERS[R.x01 < 0.5 ? 0 : 1]);
      for (let j = 0; j < TWX.length; j++) { const d = Math.abs(TWX[j][0] - p); if (d < bd) { bd = d; best = j; } }
      return best;
    }
    // the extension's geometry for one cache (px): the towers (each a bell's B as the flank towers' belfry gives it),
    // the far islands' falls and fires, the lanterns under the arches
    function citX(e, w, h) {
      if (e.citX) return e.citX;
      const X = { towers: [], falls: [], fires: [], lanterns: [] }, u = h * 0.008;
      for (const [x01, sc] of TWX) {
        const x = x01 * w, tw = h * 0.048 * (0.8 + 0.2 * sc), foot = h * 0.76, top = foot - h * 0.195 * sc, bt = top - h * 0.06 * sc, apex = bt - u * 0.8 - h * 0.05 * sc;
        X.towers.push(Object.freeze({ x01, sc, x, tw, foot, top, bt, apex, y: bt + h * 0.006 * sc, s: h * 0.022 * (0.75 + 0.25 * sc), side: x01 < 0.5 ? 0 : 1, brazier: Object.freeze([x, apex - h * 0.014]) }));
      }
      for (const [x, y, s] of FARX) { const Xp = x * w, Yp = y * h, S = h * 0.05 * s; X.falls.push([Xp + S * 1.6, Yp + S * 0.2, S]); X.fires.push([Xp - S * 0.675, Yp - S * 1.95]); }
      for (const b of BRX) X.lanterns.push([b * w, (GX(b) + CROWN) * h + h * 0.03, b]);
      e.citX = X;
      return X;
    }
    // the widened ground, floor and underside (frame px) tabulated every 2 px (the tile's drawing step) over [x0, x1]
    // from an even x, read linearly (a tile's bake reads them thousands of times; held at the table's ends beyond)
    function tabX(A, w, h, x0, x1) {
      const s = Math.floor(x0 / 2) * 2, n = Math.ceil((x1 - s) / 2), TG = new Float64Array(n + 1), TF = new Float64Array(n + 1), TU = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) { const x = (s + 2 * k) / w, g = A.ground(x); TG[k] = g * h; TF[k] = A.floor(x) * h; TU[k] = (x >= 0 && x <= 1 ? under(x) : underG(clamp(x, WX0, WX1), g)) * h; }
      const rd = (T) => (x) => { const f = (x - s) / 2, i = f <= 0 ? 0 : f >= n ? n - 1 : Math.floor(f), q = Math.min(1, Math.max(0, f - i)); return T[i] + (T[i + 1] - T[i]) * q; };
      return [rd(TG), rd(TF), rd(TU)];
    }
    // the same tables over the whole world, made once per cache as it is built (def.prepare), so that a tile's bake
    // only reads them (the arena's own object, A, is WB_ARENAS.citadel by then)
    function prepare(e, w, h) { const A = window.WB_ARENAS && window.WB_ARENAS.citadel; if (A) e.citT = tabX(A, w, h, WX0 * w - 48, WX1 * w + 48); }
    // hazeAtop over a tile's span [xa, xb] (frame px) instead of the frame's
    function hazeSpan(g, xa, xb, y0, y1, col, a0, a1) {
      g.save(); g.globalCompositeOperation = 'source-atop';
      const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, rgba(col, a0)); gr.addColorStop(1, rgba(col, a1));
      g.fillStyle = gr; g.fillRect(xa - 4, y0, xb - xa + 8, y1 - y0); g.restore();
    }

    // -- the tiles: the far islands (k 0.05) and the watchtowers (k 0.3), each hazed as its plane's bitmap is
    function extFar(g, w, h, a, b) {
      const xa = a * w, xb = b * w;
      for (const [x, y, s] of FARX) { const X = x * w, S = h * 0.05 * s; if (X + S * 2.3 > xa && X - S * 2.3 < xb) farIsle(g, X, y * h, S); }
      hazeSpan(g, xa, xb, h * 0.25, h * 0.6, '#e08a8c', 0.38, 0.48);
    }
    // a flank tower as paintTowers draws it, at its scale (s 1 the flank towers' size), on an outcrop of the
    // islands' stone that the play islands hide from every lane's camera
    function towerX(g, T, h) {
      const { x, tw, foot, top, bt, apex } = T, u = h * 0.008;
      g.fillStyle = '#6a5068'; poly(g, [x - tw * 1.7, foot - h * 0.006, x + tw * 1.7, foot - h * 0.006, x + tw * 1.1, foot + h * 0.01, x + tw * 0.4, foot + h * 0.026, x - tw * 0.15, foot + h * 0.034, x - tw * 0.85, foot + h * 0.016]);
      g.fillStyle = '#b97c80'; poly(g, [x - tw * 1.7, foot - h * 0.006, x - tw * 0.85, foot + h * 0.016, x - tw * 1.15, foot + h * 0.002]);
      g.fillStyle = '#93b56c'; g.fillRect(x - tw * 1.7, foot - h * 0.008, tw * 3.4, h * 0.0035);
      const tg = g.createLinearGradient(x - tw / 2, 0, x + tw / 2, 0); tg.addColorStop(0, '#d8b49a'); tg.addColorStop(0.45, '#a8887e'); tg.addColorStop(1, '#6a5466');
      g.fillStyle = tg; g.fillRect(x - tw / 2, top, tw, foot - top);
      g.fillStyle = 'rgba(100,70,80,0.4)'; for (let yy = top + h * 0.012; yy < foot; yy += h * 0.014) g.fillRect(x - tw / 2, yy, tw, 1);
      g.fillStyle = '#2e2236'; g.fillRect(x - tw * 0.42, bt, tw * 0.84, top - bt);
      g.fillStyle = '#b8968a'; g.fillRect(x - tw / 2, bt, tw * 0.14, top - bt); g.fillRect(x + tw * 0.36, bt, tw * 0.14, top - bt);
      g.fillStyle = '#c4a490'; g.fillRect(x - tw * 0.6, bt - u * 0.8, tw * 1.2, u * 0.8);
      const rg = g.createLinearGradient(x - tw * 0.7, 0, x + tw * 0.7, 0); rg.addColorStop(0, '#8a6aa8'); rg.addColorStop(1, '#3a2c58');
      g.fillStyle = rg; poly(g, [x - tw * 0.7, bt - u * 0.8, x, apex, x + tw * 0.7, bt - u * 0.8]);
      g.fillStyle = '#4a3a3a'; g.fillRect(x - tw * 0.18, apex - h * 0.012, tw * 0.36, h * 0.012);   // the brazier's bowl on the spire
    }
    function extTowers(g, w, h, a, b, e) {
      const X = citX(e, w, h), xa = a * w, xb = b * w;
      for (const T of X.towers) if (T.x + T.tw * 1.8 > xa && T.x - T.tw * 1.8 < xb) towerX(g, T, h);
      hazeSpan(g, xa, xb, h * 0.3, h * 0.8, '#e2909a', 0.14, 0.2);
    }
    // -- the play terrain past the frame (def.ext.paintPlay): soil() and floorArt() carried over the widened ground,
    // floor and underside. Everything the frame's own sequences place is the frame's; past it the grass, ticks,
    // roots and runes keep the frame's own grids and spacing, each placed by a hash of its cell; the frame's light
    // pool, stone courses and runes that run past a seam run on in the tile
    function extPlay(g, w, h, a, b, e, A) {
      const xa = Math.floor(a * w / 2) * 2 - 2, xb = b * w + 2, out = (x) => x < 0 || x > w;
      const [G, FL, UN] = e.citT || tabX(A, w, h, xa - 24, xb + 24);
      // soil(): the turf strata down to just under the floor (or the underside), its contour, ticks and grass
      const solid = (x) => Math.min(FL(x) + h * 0.004, UN(x));
      g.save(); g.translate(xa, 0);
      strata(g, xb - xa, h, (x) => G(x + xa), (x) => solid(x + xa), [[h * 0.007, '#f0d9ae'], [h * 0.028, '#c8a283'], [Infinity, '#9a7470']], 2);
      contour(g, xb - xa, (x) => G(x + xa), (x) => solid(x + xa), h * 0.017, 'rgba(120,84,84,0.3)', 1);
      g.restore();
      // (each kind of small mark batched into one path per colour: the bake stays well inside its 2 ms)
      g.strokeStyle = 'rgba(120,84,84,0.32)'; g.lineWidth = 1; g.beginPath();
      for (let j = Math.floor(xa / (h * 0.04)) - 1; j <= Math.ceil(xb / (h * 0.04)); j++) {
        const x = j * h * 0.04, s = G(x);
        for (let k = 0; k < 2; k++) { const y = s + h * (0.01 + k * 0.01), xx = x + (k % 2) * h * 0.02; if (!out(xx) || y > FL(xx) - 2) continue; g.moveTo(xx, y); g.lineTo(xx, y + h * 0.009); }
      }
      g.stroke();
      for (const [col, lo, hi] of [['#7fa060', 0, 0.5], ['#93b56c', 0.5, 1]]) {
        g.fillStyle = col; g.beginPath();
        for (let j = Math.floor((xa - 2) / (h * 0.01)) - 1; j <= Math.ceil((xb - 2) / (h * 0.01)); j++) {
          const x = 2 + j * h * 0.01, c = hash(j * 2.71 + 0.53); if ((x >= 2 && x < w - 2) || hash(j * 1.37 + 0.11) >= 0.55 || c < lo || c >= hi) continue;
          g.rect(x, G(x) - h * 0.0035, h * 0.005, h * 0.005);
        }
        g.fill();
      }
      for (const [I, a0, b0] of [[ISLES[0], Math.max(0, ISLES[0].a * w), Math.min(w, ISLES[0].b * w)]].concat(ISLX.map((I) => [I, I.a * w, I.b * w]))) {
        const cx = a0 + (b0 - a0) * 0.15, rx = (b0 - a0) * 0.55;
        if (I !== ISLES[0] && cx - rx < w + 2 && cx + rx > -2) continue;   // a new island's pool never reaches into the frame's turf
        if (cx + rx > xa && cx - rx < xb) lightAtop(g, cx, I.y * h, rx, h * 0.05, '#ffd79a', 0.32);
      }
      g.fillStyle = 'rgba(50,30,50,0.3)'; g.beginPath(); for (let x = xa; x < xb; x += 2) g.rect(x, FL(x) - h * 0.012, 2, h * 0.012); g.fill();
      // floorArt(): the dressed foundation stone, its course of blocks with the rune seams, the floor's lit edge
      const ug = g.createLinearGradient(0, h * 0.68, 0, h * 1.1);
      ug.addColorStop(0, '#6a5068'); ug.addColorStop(0.5, '#4e3a58'); ug.addColorStop(1, '#3a2c48');
      bandFill(g, w, FL, UN, ug, xa, xb, 2);
      const course = (x) => Math.min(FL(x) + h * 0.026, UN(x));
      bandFill(g, w, FL, course, '#7c6170', xa, xb, 2);
      g.save(); g.beginPath(); g.moveTo(xa, FL(xa)); for (let x = xa; x <= xb; x += 2) g.lineTo(x, FL(x)); for (let x = xb; x >= xa; x -= 2) g.lineTo(x, course(x)); g.closePath(); g.clip();
      const bw = h * 0.032;
      for (let k = Math.floor(xa / bw) - 1; k <= Math.ceil(xb / bw) + 1; k++) {
        const x = -h * 0.016 + k * bw, y0 = FL(x < 0 && x + bw > 0 ? 0 : x);   // the frame's first block reads the floor at its edge
        g.fillStyle = k % 2 ? '#86697a' : '#735869'; g.fillRect(x, y0, bw - 1, h * 0.012);
        g.fillStyle = k % 2 ? '#6c5264' : '#7c6172'; g.fillRect(x + h * 0.016, y0 + h * 0.013, bw - 1, h * 0.012);
      }
      g.strokeStyle = 'rgba(255,200,110,0.55)'; g.lineWidth = Math.max(1, h * 0.002);
      for (let j = Math.floor((xa - h * 0.05) / (h * 0.06)); j <= Math.ceil(xb / (h * 0.06)); j++) {
        const x = h * 0.03 + j * h * 0.06; if (!(x + h * 0.014 < 0 || x >= w)) continue;   // the frame's own runes stop short of its edges
        const y = FL(x) + h * 0.007; g.beginPath(); g.moveTo(x, y); g.lineTo(x + h * 0.007, y + h * 0.005); g.lineTo(x + h * 0.014, y); g.moveTo(x + h * 0.007, y + h * 0.005); g.lineTo(x + h * 0.007, y + h * 0.012); g.stroke();
      }
      g.restore();
      g.strokeStyle = '#d6a088'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + 0.5) : g.moveTo(x, FL(x) + 0.5);
      g.stroke();
      // the arches: voussoirs fanned round each intrados, the keystone with its rune, slack chains, a lantern
      for (const bx of BRX) {
        const X = bx * w, sp = AWX * w; if (X + sp * 1.1 < xa || X - sp * 1.1 > xb) continue;
        const crown = G(X) + h * CROWN, arc = (x, q) => G(x) + h * CROWN + RISEX * h * (1 - Math.sqrt(Math.max(0, 1 - q * q)));
        g.strokeStyle = '#5a4258'; g.lineWidth = Math.max(1, h * 0.003);
        for (let k = 1; k < 12; k++) {
          const q = -1 + k / 6, x = X + q * sp * 0.98, y = arc(x, q), nx = -q * h * 0.03, ny = -Math.sqrt(Math.max(0, 1 - q * q)) * h * 0.03 - h * 0.004;
          g.beginPath(); g.moveTo(x, y); g.lineTo(x + nx * 0.6, y + ny * 0.8); g.stroke();
        }
        g.strokeStyle = '#d9a08a'; g.lineWidth = Math.max(1, h * 0.0028); g.beginPath();
        for (let k = 0; k <= 24; k++) { const q = -1 + k / 12, x = X + q * sp * 0.995, y = arc(x, q); k ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
        g.fillStyle = '#8c6c7c'; poly(g, [X - h * 0.009, crown - h * 0.012, X + h * 0.009, crown - h * 0.012, X + h * 0.006, crown + h * 0.004, X - h * 0.006, crown + h * 0.004]);
        g.strokeStyle = 'rgba(255,200,110,0.6)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X - h * 0.003, crown - h * 0.008); g.lineTo(X, crown - h * 0.002); g.lineTo(X + h * 0.003, crown - h * 0.008); g.stroke();
        for (const dy of [0.03, 0.055]) {                                     // chains hanging slack between the piers, under the arch as the frame's
          const x0 = X - sp * 0.95, x1 = X + sp * 0.95, y0 = G(x0) + h * (CROWN + dy + 0.05), y1 = G(x1) + h * (CROWN + dy + 0.05), sag = h * 0.03, n = Math.max(4, Math.round((x1 - x0) / (h * 0.006)));
          g.lineWidth = Math.max(1, h * 0.002);
          for (const odd of [0, 1]) {
            g.strokeStyle = odd ? '#4a3e52' : '#3a3044'; g.beginPath();
            for (let k = odd; k <= n; k += 2) {
              const q = k / n, x = lerp(x0, x1, q), y = lerp(y0, y1, q) + sag * 4 * q * (1 - q);
              if (y < UN(x)) continue;
              const rx = odd ? h * 0.0038 : h * 0.0013; g.moveTo(x + rx, y); g.ellipse(x, y, rx, odd ? h * 0.0019 : h * 0.003, 0, 0, TAU);
            }
            g.stroke();
          }
        }
        const ly = crown + h * 0.03;                                            // the lantern hanging still under the arch (lit by lanternsX)
        g.strokeStyle = '#3a3044'; g.lineWidth = 1; g.beginPath(); g.moveTo(X, crown + 1); g.lineTo(X, ly - h * 0.006); g.stroke();
        g.fillStyle = '#4a3a3a'; g.fillRect(X - h * 0.005, ly - h * 0.006, h * 0.01, h * 0.012); g.fillStyle = '#6a4a3a'; g.fillRect(X - h * 0.006, ly - h * 0.008, h * 0.012, h * 0.003);
        g.fillStyle = '#7a5a40'; g.fillRect(X - h * 0.0035, ly - h * 0.003, h * 0.007, h * 0.007);
      }
      // the sun-side rim light on each island's hanging rock, roots hanging below it (never off the decks, which the
      // frame's thinner decks never root from either)
      g.strokeStyle = '#d98a86'; g.lineWidth = Math.max(1, h * 0.004);
      for (const I of ISLX) {
        const s0 = Math.max(xa, (I.a + AWX) * w), s1 = Math.min(xb, I.tx * w); if (s1 <= s0) continue;
        g.beginPath(); let pen = false;
        for (let x = s0; x <= s1; x += 2) { const y = UN(x); if (y <= G(x) + h * (DECK + 0.01)) { pen = false; continue; } pen ? g.lineTo(x, y) : g.moveTo(x, y); pen = true; }
        g.stroke();
      }
      for (let j = Math.floor(xa / (w / 28)) - 1; j <= Math.ceil(xb / (w / 28)); j++) {
        const x = (j + hash(j * 2.31 + 0.7)) * w / 28; if (!out(x)) continue;
        const y = UN(x), L = h * (0.02 + hash(j * 4.07 + 1.3) * 0.05);
        if (y < G(x) + h * (DECK + 0.01)) continue;
        g.strokeStyle = '#3c4a3a'; g.lineWidth = Math.max(1, h * 0.0026);
        g.beginPath(); g.moveTo(x, y - 2); g.quadraticCurveTo(x + h * 0.01, y + L * 0.5, x - h * 0.004, y + L); g.stroke();
        g.fillStyle = '#56704a'; disc(g, x - h * 0.004, y + L, h * 0.0035);
      }
    }

    // -- the sky past the frame: per keyframe two strips, [-sw, OV] and [w - OV, w + sw] (frame px), laid under the
    // frame's own sky: its bands on the same rows at the same layer resolution (so every row runs on unbroken), its
    // streaks of cloud (the frame's own that cross a seam, from their sequence, and new ones by a hash of their cell,
    // never reaching into the frame) and, from violet dusk on, its stars, as dense as the frame's
    const UPC = SKYS.map((c) => mix(c[0], '#04051a', 0.55));                 // each keyframe's sky one frame height above the frame
    function capsule(g, x, y, Ln, th) { const r0 = th / 2; g.beginPath(); g.moveTo(x + r0, y); g.lineTo(x + Ln - r0, y); g.arc(x + Ln - r0, y + r0, r0, -Math.PI / 2, Math.PI / 2); g.lineTo(x + r0, y + th); g.arc(x + r0, y + r0, r0, Math.PI / 2, Math.PI * 1.5); g.fill(); }
    function streak(g, x, y, Ln, th, warm) {
      g.fillStyle = rgba(mix('#ffaaaa', '#6a5a9a', 1 - warm), 0.2); capsule(g, x - Ln * 0.1, y - th * 0.8, Ln * 0.7, th * 0.9);
      g.fillStyle = rgba(mix('#ffc4b0', '#7a6aa8', 1 - warm), 0.3); capsule(g, x, y, Ln, th);
      g.fillStyle = rgba(mix('#ffe2aa', '#8a7ab4', 1 - warm), 0.4 * (0.4 + 0.6 * warm)); capsule(g, x + Ln * 0.15, y + th * 0.75, Ln * 0.6, th * 0.6);
    }
    function skyStrip(w, h, i, x0, x1, dpr) {
      const L = bandLayer(x1 - x0, 0, h * 0.72, dpr), g = L.g, cols = SKYS[i], bh = (h * 0.7 - 0) / cols.length;
      g.translate(-x0, 0);
      for (let k = 0; k < cols.length; k++) { g.fillStyle = cols[k]; g.fillRect(x0, Math.floor(0 + k * bh), x1 - x0, Math.ceil(bh) + 1); }
      g.fillStyle = cols[cols.length - 1]; g.fillRect(x0, Math.floor(h * 0.7), x1 - x0, h - h * 0.7 + 1);
      const warm = 1 - i / 5, r = rng(13), C = w * 0.12;
      for (let k = 0; k < 10; k++) { const x = r() * w, y = h * (0.07 + r() * 0.32), Ln = w * (0.08 + r() * 0.16), th = h * (0.006 + r() * 0.008); if (x - Ln * 0.1 < x1 && x + Ln > x0) streak(g, x, y, Ln, th, warm); }
      for (let j = Math.floor(x0 / C) - 3; j <= Math.ceil(x1 / C); j++) {
        if (hash(j * 7.13 + 0.5) > 0.75) continue;
        const x = (j + hash(j * 3.71 + 1.2)) * C, y = h * (0.07 + hash(j * 5.33 + 2.1) * 0.32), Ln = w * (0.08 + hash(j * 9.17 + 3.3) * 0.16), th = h * (0.006 + hash(j * 2.93 + 4.4) * 0.008);
        if ((x + Ln > -2 && x - Ln * 0.1 < w + 2) || !(x - Ln * 0.1 < x1 && x + Ln > x0)) continue;
        streak(g, x, y, Ln, th, warm);
      }
      if (i >= 4) {
        const S = h * 0.05, p = 90 * S * S / (w * h * 0.45);
        g.fillStyle = '#e8ecff';
        for (let jy = 0; jy < 9; jy++) for (let jx = Math.floor(x0 / S); jx <= Math.ceil(x1 / S); jx++) {
          const r0 = hash(jx * 12.9898 + jy * 78.233 + 0.37); if (r0 >= p) continue;
          const x = (jx + hash(r0 * 7919.1 + 3.7)) * S, y = (jy + hash(r0 * 6133.3 + 11.1)) * S; if ((x > -2 && x < w + 2) || y > h * 0.45) continue;
          g.globalAlpha = (i === 5 ? 0.6 : 0.3) * (0.4 + hash(r0 * 4211.7 + 5.3) * 0.6); g.fillRect(x, y, 1.2, 1.2);
        }
        g.globalAlpha = 1;
      }
      return L;
    }
    // the strips for keyframe i at strip width sw (rebuilt only when the view's reach past the frame grows a step;
    // at most three keyframes kept, as skyKey keeps them)
    function skyStrips(e, w, h, i, sw) {
      let C = e.skyS; if (!C || C.sw !== sw) C = e.skyS = { sw, L: {} };
      let S = C.L[i];
      if (!S) {
        const dpr = Math.min(1.5, e.dpr);
        S = C.L[i] = [skyStrip(w, h, i, -sw, OV, dpr), skyStrip(w, h, i, w - OV, w + sw, dpr)];
        const keys = Object.keys(C.L); if (keys.length > 3) for (const k of keys) if (Math.abs(+k - i) > 1) delete C.L[k];
      }
      return S;
    }
    function skyUp(e, ctx, h, i) {
      const U = e.skyU || (e.skyU = []);
      if (!U[i]) { const gr = ctx.createLinearGradient(0, -h, 0, 0); gr.addColorStop(0, UPC[i]); gr.addColorStop(1, SKYS[i][0]); U[i] = gr; }
      return U[i];
    }
    // above the frame (from violet dusk on): stars by a hash of their cell, as dense and as lit as the frame's
    function upStars(ctx, w, h, V, i, a) {
      const S = h * 0.05, p = 90 * S * S / (w * h * 0.45), j1 = Math.min(-1, Math.ceil(V[3] / S));
      ctx.fillStyle = '#e8ecff';
      for (let jy = Math.floor(V[2] / S); jy <= j1; jy++) for (let jx = Math.floor(V[0] / S); jx <= Math.ceil(V[1] / S); jx++) {
        const r0 = hash(jx * 12.9898 + jy * 78.233 + 0.91); if (r0 >= p) continue;
        const x = (jx + hash(r0 * 7919.1 + 3.7)) * S, y = (jy + hash(r0 * 6133.3 + 11.1)) * S; if (y > -2) continue;
        ctx.globalAlpha = a * (i === 5 ? 0.6 : 0.3) * (0.4 + 0.6 * hash(r0 * 4211.7 + 5.3)); ctx.fillRect(x, y, 1.2, 1.2);
      }
      ctx.globalAlpha = 1;
    }
    // the sky plane's view past the frame: above it the keyframes' top colours carried up one frame height,
    // darkening (over the framework's fill, which knows only the first keyframe), beside it the strips; both laid
    // before the frame's own bands, crossfaded as they are
    function skyX(ctx, w, h, e, i0, fr) {
      const V = e.fs.vis[0], need = Math.max(-V[0], V[1] - w), keys = fr > 0 ? [[i0, 1], [i0 + 1, fr]] : [[i0, 1]];
      if (V[2] < -EPS) {
        for (const [i, a] of keys) {
          ctx.globalAlpha = a; ctx.fillStyle = skyUp(e, ctx, h, i); ctx.fillRect(V[0] - 1, V[2] - 1, V[1] - V[0] + 2, -V[2] + 3);
          if (i >= 4) upStars(ctx, w, h, V, i, a);
        }
        ctx.globalAlpha = 1;
      }
      if (need > EPS) {
        const sw = Math.ceil((need + 1) / (w * 0.05)) * w * 0.05;
        for (const [i, a] of keys) {
          const S = skyStrips(e, w, h, i, sw); ctx.globalAlpha = a;
          if (V[0] < -EPS) ctx.drawImage(S[0].c, -sw, 0, sw + OV, S[0].c.height / S[0].dpr);
          if (V[1] > w + EPS) ctx.drawImage(S[1].c, w - OV, 0, sw + OV, S[1].c.height / S[1].dpr);
        }
        ctx.globalAlpha = 1;
      }
    }

    // -- the live parts past the frame (each called by the approved live layer it belongs to, only while e.fs.ext)
    // the cloud banks: each bank's picture repeats every frame width (cloudBank lays every puff a frame width either
    // side too), so the cloud sea past the frame is more copies of it, abutting the frame's two (m 0 and 1) as those
    // abut one another
    const BANK_PLANE = [P_FAR, P_MID, P_LOW];
    function bankX(ctx, w, e, i, off, dy, b) {
      const V = e.fs.vis[BANK_PLANE[i]], x0 = Math.max(V[0], WX0 * w), x1 = Math.min(V[1], WX1 * w);
      if (!(x0 < -EPS || x1 > w + EPS)) return;
      const B = e.banks[i];
      for (let m = Math.floor((x0 + off) / w); m <= Math.floor((x1 + off) / w); m++) {
        if (m === 0 || m === 1) continue;
        const x = m * w - off;
        if (b < 1) ctx.drawImage(B[0].c, x, B[0].y0 + (dy || 0), w, B[0].c.height / B[0].dpr);
        if (b > 0) { ctx.globalAlpha = b; ctx.drawImage(B[1].c, x, B[1].y0 + (dy || 0), w, B[1].c.height / B[1].dpr); ctx.globalAlpha = 1; }
      }
    }
    // the far islands' fires (lit after the frame's seven, one by one) and falls
    function farX(ctx, w, h, t, F, D, e, p2, sp) {
      const X = citX(e, w, h), V = e.fs.vis[P_FAR], m = h * 0.03;
      if (p2 > 0.01) X.fires.forEach(([x, y], j) => { if (x > V[0] - m && x < V[1] + m) fire(ctx, x, y, FARI.length + j, h, t, F, p2); });
      for (const [x, y, S] of X.falls) if (x > V[0] - S && x < V[1] + S) fall(ctx, x, y, S, h, t, sp, D);
    }
    // the watchtowers' bells (each swings for the volleys bellOf gives it, rings at the mega's shock and the win),
    // banners and P3 braziers, as the flank towers'
    function towersX(ctx, w, h, t, F, D, e, p3) {
      const X = citX(e, w, h), V = e.fs.vis[P_TOW];
      X.towers.forEach((T, j) => {
        if (T.x + T.tw * 2 < V[0] || T.x - T.tw * 2 > V[1]) return;
        bell(ctx, T, F, T.side, D, t, j);
        banner(ctx, T, F, h);
        if (p3 > 0.01) { const [bx, by] = T.brazier, f = 0.8 + 0.2 * Math.sin(t * 1.4 + j * 1.3 + 0.7); glow(ctx, bx, by, h * 0.03, '#ff9a3a', 0.22 * p3 * f); ctx.fillStyle = rgbaQ('#ffcf6a', p3); ctx.fillRect(bx - 1.5, by - 1.5, 3, 2.5); }
      });
    }
    // the visible rectangle V (plane px) less the approved fill's [-2, w + 2] x [-2, yb], down to yb, in the current
    // style: the night's and the storm's multiply carried over the extension and the sky above
    function fillOutside(ctx, V, w, yb) {
      const x0 = V[0] - 1, x1 = V[1] + 1, y0 = Math.min(V[2] - 1, -2);
      if (x0 < -2) ctx.fillRect(x0, y0, -2 - x0, yb - y0);
      if (x1 > w + 2) ctx.fillRect(w + 2, y0, x1 - w - 2, yb - y0);
      if (y0 < -2) ctx.fillRect(-2, y0, w + 4, -2 - y0);
    }
    // rubble turning under the new islands (each at its island's own plane x, as the frame's)
    function rubbleX(ctx, w, h, t, F, e) {
      const V = e.fs.vis[P_LOW];
      ISLX.forEach((I, i) => {
        const x01 = lerp(I.a + 0.04, I.b - 0.04, 0.2 + hash(i * 3.3 + 17) * 0.6), x = x01 * w, s = h * (0.007 + hash(i + 17) * 0.008);
        if (x < V[0] - s * 3 || x > V[1] + s * 3) return;
        const y = underX(x01) * h + h * (0.035 + hash(i * 5.1 + 17) * 0.05) + Math.sin(t * 0.6 * F.amb + i + 7) * h * 0.006;
        if (y > h + s * 2) return;
        drawMesh(ctx, RUBBLE[(i + 3) % RUBBLE.length], { x: 0, y: 0, z: 0, s, m: rot3(t * 0.21 * F.amb + i, t * 0.13 * F.amb + i * 2, t * 0.17 * F.amb) }, { ortho: true, cx: x, cy: y }, RUBL);
      });
    }
    // the extension's impacts, boss blows, Drillers and weak spots, answered behind their lanes (stones() for the
    // frame's): the stones scatter 0.6 as wide as the frame's, so they keep over the lane
    function reactX(ctx, w, h, F) {
      for (const R of F.reacts) {
        if (R.x01 >= 0 && R.x01 <= 1) continue;
        const c = clamp(R.x01, WX0 + 0.5, WX1 - 0.5), at = (q, k) => q - (c - 0.5) * (1 - k);   // laneK, from the event's lane camera
        if (R.kind === 'weak') {                                          // the nearest keystone, the frame's bridges' too
          let b = BRX[0]; for (const x of BRX.concat(BR)) if (Math.abs(x - R.x01) < Math.abs(b - R.x01)) b = x;
          const ky = b >= 0 && b <= 1 ? ground(b) + 0.05 : GX(b) + CROWN;
          ctx.save(); ctx.globalCompositeOperation = 'lighter'; glow(ctx, at(b, 0.5) * w, ky * h + h * 0.004, h * 0.03, '#ffc860', 0.11 * env(R, 0.4, 1)); ctx.restore();
          continue;
        }
        if (R.kind !== 'impact' && R.kind !== 'boss' && R.kind !== 'minion') continue;
        const xs = R.kind === 'boss' ? [R.x01 - 0.08, R.x01, R.x01 + 0.08] : [R.x01];
        for (let j = 0; j < xs.length; j++) {
          const q = clamp(xs[j], WX0 + 0.03, WX1 - 0.03), x = at(q, 0.5) * w, yu = underX(q) * h, cloudY = h * 0.94;
          if (R.kind === 'minion') { if (F.rd) pool(ctx, x, cloudY, h * 0.05, h * 0.009, 0, '#3a2450', 0.2 * env(R, 0.4, 1)); else dimple(ctx, w, h, x, cloudY, R.age / 2, 0.5); continue; }
          if (F.rd || F.quality < 2) { pool(ctx, x, yu + h * 0.01, h * 0.03, h * 0.01, 0, '#2a1830', 0.25 * env(R, 0.4, 0.8)); continue; }
          const n = 1 + Math.floor(hash(R.seed * 1.3 + j) * 3);
          for (let k = 0; k < n; k++) {
            const a = R.age - k * 0.12; if (a < 0) continue;
            const qq = clamp01(a / 1.9), dz = 1 + qq * 1.6, y = yu + h * 0.01 + 0.5 * h * 0.5 * a * a / dz, xx = x + (hash(R.seed + k * 3.1 + j) - 0.5) * h * 0.024 / dz;
            if (y > cloudY + h * 0.02) continue;
            ctx.globalAlpha = (1 - qq) * 0.95 * clamp01(a / 0.4);
            drawMesh(ctx, RUBBLE[(R.seed + k + j) % 7], { x: 0, y: 0, z: 0, s: h * 0.008 / dz, m: rot3(a * 2.1 + k, a * 1.3, a * 1.7 + j) }, { ortho: true, cx: xx, cy: y }, RUBL);
            ctx.globalAlpha = 1;
          }
          dimple(ctx, w, h, x, cloudY, (R.age - 1.1) / 1.3, 0.55);
        }
      }
    }
    // grade() over the extension's terrain in view: the night's multiply, or (rim) the P3 gold rim on the island lips
    function gradeX(ctx, w, h, e, rim) {
      const V = e.fs.vis[P_PLAY], x0 = Math.max(V[0], WX0 * w) - 1, x1 = Math.min(V[1], WX1 * w) + 1;
      if (!rim) { if (x0 < 0) ctx.fillRect(x0, h * 0.6, -x0, h * 0.4); if (x1 > w) ctx.fillRect(w, h * 0.6, x1 - w, h * 0.4); return; }
      for (const [a, b] of [[x0, 0], [w, x1]]) {
        if (!(b - a > 1)) continue;
        ctx.beginPath(); for (let x = a; ; x += 3) { const xx = Math.min(x, b), y = GX(xx / w) * h + 1; xx > a ? ctx.lineTo(xx, y) : ctx.moveTo(xx, y); if (xx >= b) break; } ctx.stroke();
      }
    }
    // the lanterns under the extension's arches: the lamplighters' wave runs on outward, the last lit by 9:30; on the
    // win all of them, outward from the castle within 1.5 s
    function lanternsX(ctx, w, h, F, D, e) {
      const X = citX(e, w, h), V = e.fs.vis[P_PLAY], m = h * 0.04;
      for (const [x, y, b] of X.lanterns) {
        if (x < V[0] - m || x > V[1] + m) continue;
        const r = clamp01((Math.abs(b - 0.5) - 0.304) / 1.771), at = 0.89 + 0.06 * r;
        let k = smooth(clamp01((D.s - at) / 0.012));
        if (F.end && F.end.kind === 'defeat') k = Math.max(k, smooth(clamp01((F.end.age - (0.95 + 1.55 * r) * 0.6) / 0.5)));
        if (k > 0.01) lamp(ctx, x, y, h, k);
      }
    }

    return makeArena({
      id: 'citadel', name: 'Sky Citadel', level: 4, word: 'EXTREME', color: '#ff4b4b', boss: 'STORMWING',
      mood: 'Floating stone islands joined by arch bridges into one sky-bastion above a sea of clouds, with the sun going down over the fight.',
      twist: 'None. The wind is gone, so shells fly true, and the islands are joined by stone bridges, so nothing falls away.',
      twistTag: 'No wind, shells fly true',
      floorName: 'Foundation stone', floorTag: 'Foundation stone',
      floorText: 'Under the turf, every island and every bridge deck is sealed with dressed foundation stone and glowing runes, so craters stop there and never break through.',
      signature: 'Nightfall over the cloud sea. One sunset takes the whole fight: golden hour at the start, the sun touching the clouds at 4:00 and half-sunk at 7:00, then the lamplighters light the lanterns under the bridges and the castle windows in a wave outward, the evening star appears, and blue hour falls at 10:00 with a moon rising. The play area stays bright enough to read all the way.',
      reactions: 'In phase 2 the big airship breaks its loop and sinks into the clouds, the birds scatter and beacon fires light on the far islands; phase 3 traps a hot gold rim under the storm. Impacts knock stones off the island undersides into the cloud sea, a weak spot lights a bridge keystone rune, a weak-spot volley swings the watchtower bell on its side. The mega sends a pressure ring over the clouds and lays the Tempest\'s shadow on them.',
      slots: [0.05, 0.12, 0.26, 0.31, 0.69, 0.74, 0.88, 0.95], bossX: 0.5, gravity: GRAVITY,
      debris: ['#f0d9ae', '#c8a283', '#9a7470', '#93b56c'], dust: 'rgba(240,200,180,0.32)',
      light: LIGHT, shadow: 'rgba(60,24,60,0.42)', demo: [0.196, 0.804, 0.45], isles: ISLES, bridges: BR,
    }, {
      ground, floor, under, floorParams: FLOOR_P,
      ext: { ground: EXT_GROUND, anchors: EXT_ANCHORS, above: { top: UPC[0], stars: 0 }, bedrock: ['#6c4c7d', '#5c4270', '#4c3862'], paintPlay: extPlay },
      planes: [                                                         // (P7) their indices: P_FAR, P_MID, P_TOW, P_LOW, P_PLAY (6, the play plane)
        { k: 0, anim: animSky },
        { k: 0.05, box: [0.2, 1], paint: paintFar, anim: animFar, extPaint: extFar, extReach: true },
        { k: 0.15, anim: animMid },
        { k: 0.25, box: [0.1, 0.8], paint: paintCitadel, anim: animCastle },
        { k: 0.3, box: [0.3, 0.8], paint: paintTowers, anim: animTowers, extPaint: extTowers, extReach: true },
        { k: 0.5, anim: animLow },
      ],
      soil, floorArt, grade, mid, prepare, wall: ['#7a5a62', '#f2cfa2', '#b08a7a'], cap: 0.012, lightHi: '#ffe2b8', lightLo: '#6a4a68', scorch: '#2a1a1e', behindK: 0.5,
      craterLight: (F) => { const D = dayOf(F), a = Math.round(Math.atan2(-lerp(0.44, 0.12, D.night), -0.9) / (Math.PI / 36)) * (Math.PI / 36); return { x: Math.cos(a), y: Math.sin(a) }; },
      mood: (F) => { const D = dayOf(F), k = norm3([-0.9, -lerp(0.44, 0.12, D.night), 0]); return { key: { x: k[0], y: k[1] }, keyCol: mix('#ffd79a', '#b4c0ff', D.night), rimCol: mix('#ff9a6a', '#ffc060', F.mood([0, 0, 1])), amb: mix('#6a4a68', '#2a2448', D.night) }; },
    });
  })();

  // =====================================================================================
  // 5. ECLIPSE TEMPLE  (L5 NIGHTMARE, ECLIPSE WARDEN)
  // Jungle temple ruins under a solar eclipse. Planes: sky (k 0); the far step pyramid and far
  // canopy in warm haze (0.1); the near canopy with hanging lianas and a mist band (0.28); a back
  // colonnade and the two seated guardians (0.6); the temple floor over its foundations (1).
  // Light: the corona from above; at totality (o.dark) every colour sinks toward night by one
  // overlay (the same as mixing each toward #05060d by 0.55), and only the corona, the gold glyphs,
  // the guardians' eyes and a few fireflies shine through.
  // =====================================================================================
  const eclipse = (() => {
    const SKY_D = ['#070a18', '#0c1124', '#141a33', '#211f43', '#36294d', '#553651', '#7e4b4f', '#a86744', '#c88a4a'];
    const SKY_N = ['#020309', '#03050d', '#050812', '#080b19', '#0d0f21', '#151328', '#21182c', '#2e1d2b', '#3a2428'];
    const NIGHT = { col: '#05060d', a: 0.55 };
    const preNight = (c) => { const T = hexRgb(c), O = hexRgb(NIGHT.col); return rgbHex(T.map((v, i) => (v - NIGHT.a * O[i]) / (1 - NIGHT.a))); };
    // ---- GROUND eclipse (.qa/p0/ground-build.mjs lifts this block verbatim into shared/wb-ground.js: everything the
    // ground and the floor read lives in it or among the shared helpers that tool lifts; task P3) ----
    const GRAVITY = 1;
    // REVISION 2 scale: the temple floor 0.018 h lower, the Warden's dais 1.25x wider (+-0.12 w)
    function ground(x) {
      const s = (x < 0.5 ? x : 1 - x);
      let y = 0.786;
      y += step(s, 0.19, 0.006, -0.034);
      y += step(s, 0.36, 0.006, -0.032);
      y += step(s, 0.38, 0.006, -0.032);
      y += (fbm(x * 22 + 5, 71) - 0.5) * 0.006;
      return y;
    }
    const FLOOR_P = Object.freeze({ depth: 0.12, minDepth: 0.09, win: 0.03 });
    const floor = makeFloor(ground, FLOOR_P.depth, FLOOR_P.minDepth, FLOOR_P.win);
    // the extension's ground (x01 outside 0-1; task P8): the lower temple courts, paved at the approved flanks'
    // own level (0.786) with the approved paving's own unevenness, so the courts run on from both seams exactly
    // (outside 0-1 the approved rule above gives the same value: its steps are all past 0.19 from an edge)
    const EXT_GROUND = (x) => 0.786 + (fbm(x * 22 + 5, 71) - 0.5) * 0.006;
    // ---- END GROUND eclipse ----
    const LIGHT = { x: -0.2, y: -0.98 };
    const STATUES = [0.1, 0.9], SUN = [0.5, 0.17], SR = 0.08;
    const GX = (x) => (x >= 0 && x <= 1 ? ground(x) : EXT_GROUND(x));   // (P8) the widened ground (the approved one inside 0-1)

    // (P8) the crowns and the trunks a canopy paints, in its own order and from its own rng (the extension replays
    // the ones that cross a seam); r is left where the crowns leave it, for the lianas
    function canopyPlan(w, yBase, amp, rad, seed, step0) {
      const r = rng(seed), crowns = [], trunks = [];
      for (let x = -rad; x < w + rad; x += rad * (step0 || 0.7) * (0.6 + r() * 0.6)) {
        const rr = rad * (0.6 + r() * 0.7), y = yBase - amp * r();
        crowns.push([x, y, rr]);
        if (r() < 0.14) {
          const th = rad * (1.6 + r() * 1.4), tx = x + (r() - 0.5) * rad;
          trunks.push([tx - rad * 0.07, y - th, rad * 0.14, th]);
          for (const [dx, dy, k] of [[-0.55, 0.15, 0.62], [0.55, 0.1, 0.66], [0, -0.25, 0.8]]) crowns.push([tx + dx * rad, y - th + dy * rad, rad * k]);
        }
      }
      return { r, crowns, trunks };
    }
    // the three canopies (far, ravine, near): base line, crown lift and radius (of h), colours, seed, step; the extension
    // carries each on with these same values (canopyX)
    const CAN = [
      { y: 0.6, amp: 0.08, rad: 0.05, col: '#10232c', lit: '#173341', seed: 3, step: 0.6 },
      { y: 0.635, amp: 0.05, rad: 0.042, col: '#112a2a', lit: '#1a3d38', seed: 6, step: 0.6 },
      { y: 0.68, amp: 0.06, rad: 0.048, col: '#13302d', lit: '#1f4a3b', seed: 4, step: 0.55 },
    ];
    const canopyOf = (g, w, h, C) => canopy(g, w, h, h * C.y, h * C.amp, h * C.rad, C.col, C.lit, C.seed, C.step);
    function canopy(g, w, h, yBase, amp, rad, col, lit, seed, step0) {
      const { r, crowns, trunks } = canopyPlan(w, yBase, amp, rad, seed, step0);
      g.fillStyle = col; g.fillRect(0, yBase, w, h - yBase);
      for (const T of trunks) g.fillRect(T[0], T[1], T[2], T[3]);
      for (const [x, y, rr] of crowns) disc(g, x, y, rr);
      if (lit) { g.fillStyle = lit; for (const [x, y, rr] of crowns) { g.beginPath(); g.arc(x, y, rr, Math.PI * 1.08, Math.PI * 1.62); g.arc(x + rr * 0.12, y + rr * 0.1, rr * 0.92, Math.PI * 1.62, Math.PI * 1.08, true); g.fill(); } }
      g.strokeStyle = col; g.lineWidth = Math.max(1, rad * 0.04);
      for (let i = 0; i < Math.round(w / (rad * 2.4)); i++) { const x = r() * w, y = yBase + rad * 0.2, L = rad * (0.6 + r() * 1.4); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + rad * 0.2, y + L * 0.6, x - rad * 0.05, y + L); g.stroke(); }
    }
    // a seated stone guardian, front view; local +x faces the arena's centre (its lit side). Its head
    // and rayed halo are NOT painted here: they are live 3-D meshes, still at rest until they turn.
    function statue(g, cx, by, H, mirror, e) {
      const lit = '#8d8796', mid = '#67626f', dk = '#44404c', deep = '#2f2c36', moss = '#3f6b45', moss2 = '#55874f', gold = '#d9a53f';
      const u = H / 100, L = mirror ? -1 : 1;
      const X = (v) => cx + v * u * L, Y = (v) => by - v * u;
      const R = (x0, y0, x1, y1, col) => { g.fillStyle = col; const a = X(x0), b = X(x1); g.fillRect(Math.min(a, b), Y(y1), Math.abs(b - a), (y1 - y0) * u); };
      const P = (pts, col) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < pts.length; i += 2) i ? g.lineTo(X(pts[i]), Y(pts[i + 1])) : g.moveTo(X(pts[i]), Y(pts[i + 1])); g.closePath(); g.fill(); };
      R(-34, -12, 34, 0, deep);
      R(-34, 0, 34, 6, dk); R(-31, 6, 31, 15, mid); R(14, 6, 31, 15, lit); R(-31, 13.5, 31, 15, lit); R(-34, 5, 34, 6, mid);
      R(-24, 15, -5, 20, mid); R(5, 15, 24, 20, mid); R(13, 15, 24, 20, lit);
      R(-21, 20, -7, 44, mid); R(7, 20, 21, 44, mid); R(-21, 20, -17, 44, dk); R(16, 20, 21, 44, lit);
      R(-23, 42, -5, 49, lit); R(5, 42, 23, 49, lit);
      P([-17, 48, 17, 48, 22, 79, -22, 79], mid); P([6, 48, 17, 48, 22, 79, 9, 79], lit); P([-17, 48, -10, 48, -14, 79, -22, 79], dk);
      R(-18, 48, 18, 53, deep); g.fillStyle = gold; g.beginPath(); g.arc(X(0), Y(50.5), 2.6 * u, 0, TAU); g.fill();
      R(-31, 50, -21, 80, dk); R(21, 50, 31, 80, lit); R(-30, 42, -13, 51, mid); R(13, 42, 30, 51, lit);
      R(-30, 42, -13, 44, dk); R(13, 42, 30, 44, mid);
      P([-32, 76, -14, 79, -16, 86, -30, 84], mid); P([32, 76, 14, 79, 16, 86, 30, 84], lit);
      R(-14, 78, 14, 84, dk);
      g.strokeStyle = gold; g.lineWidth = Math.max(1, u * 0.9);
      g.beginPath(); g.arc(X(0), Y(65), 5.5 * u, 0, TAU); g.stroke();
      g.beginPath(); for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) { g.moveTo(X(dx * 7.5), Y(65 + dy * 7.5)); g.lineTo(X(dx * 10), Y(65 + dy * 10)); } g.stroke();
      g.fillStyle = gold; g.beginPath(); g.arc(X(0), Y(65), 1.8 * u, 0, TAU); g.fill();
      for (let q = -24; q <= 24; q += 8) { g.beginPath(); g.arc(X(q), Y(10.5), 2 * u, 0, TAU); g.stroke(); }
      g.strokeStyle = deep; g.lineWidth = Math.max(1, u * 0.6);
      g.beginPath(); g.moveTo(X(-12), Y(78)); g.lineTo(X(-8), Y(70)); g.lineTo(X(-11), Y(62)); g.moveTo(X(15), Y(30)); g.lineTo(X(11), Y(24)); g.stroke();
      for (const [x, y, s, c] of [[-24, 84, 6, moss], [22, 83, 4.5, moss2], [-13, 47, 4.5, moss], [12, 20, 5, moss2], [27, 14, 5, moss], [-30, 7, 5, moss2]]) { g.fillStyle = c; g.beginPath(); g.ellipse(X(x), Y(y), s * u * 1.4, s * u * 0.7, 0, 0, TAU); g.fill(); }
      g.strokeStyle = '#2f5a36'; g.lineWidth = Math.max(1, u * 0.8);
      for (const [x0, y0, x1, y1] of [[-27, 84, -33, 30], [25, 82, 31, 40], [-6, 82, -12, 60]]) { g.beginPath(); g.moveTo(X(x0), Y(y0)); g.quadraticCurveTo(X((x0 + x1) / 2 + 4), Y((y0 + y1) / 2), X(x1), Y(y1)); g.stroke(); }
      for (const [x0, x1, y] of [[-32, -14, 86], [14, 32, 86], [-23, -5, 49], [5, 23, 49]]) R(x0, y - 1.4, x1, y, 'rgba(255,214,150,0.35)');
      statueMeta(cx, by, H, mirror, e);
    }
    // (P8) where a guardian's live parts are: its glyphs, its head (a live mesh) and the dapples on its plinth and lap
    function statueMeta(cx, by, H, mirror, e) {
      const u = H / 100, L = mirror ? -1 : 1;
      const X = (v) => cx + v * u * L, Y = (v) => by - v * u;
      e.glyphs.push([X(0), Y(65), 11 * u], [X(0), Y(10.5), 20 * u]);
      e.heads.push({ x: X(0), y: Y(84), u, side: mirror ? 1 : -1, chest: [X(0), Y(65), 11 * u] });
      e.dapples.push([X(-14), Y(49.5), u], [X(14), Y(49.5), u], [X(-20), Y(15.5), u], [X(20), Y(15.5), u], [X(0), Y(15.5), u]);
    }

    function paintSky(g, w, h) {
      skyBands(g, w, h, SKY_D, 0, h * 0.7);
      const r = rng(9);
      for (let i = 0; i < 40; i++) { g.fillStyle = ['#f0eaff', '#ffe6c8', '#d8e0ff'][(r() * 3) | 0]; g.globalAlpha = 0.15 + r() * 0.5; g.fillRect(r() * w, r() * h * 0.55, 1, 1); }
      g.globalAlpha = 1;
    }
    function paintSkyNight(g, w, h) {
      skyBands(g, w, h, SKY_N.map(preNight), 0, h * 0.7);
      const r = rng(9), nS = Math.min(420, Math.round(w * h / 1700));
      for (let i = 0; i < nS; i++) { g.fillStyle = ['#f6f8ff', '#fff3e0', '#eef2ff'][(r() * 3) | 0]; g.globalAlpha = 0.6 + r() * 0.4; const s = r() < 0.08 ? 2 : 1.4; g.fillRect(r() * w, r() * h * 0.55, s, s); }
      g.globalAlpha = 1;
    }
    // the far step pyramid (1.25x, more and thinner steps, further back and hazier) and the far canopy
    function paintFar(g, w, h, e) {
      const px = w * 0.5, pb = h * 0.66;
      for (let k = 0; k < 10; k++) {                                       // its shrine stays below the sky eclipse
        const tw = h * (0.78 - k * 0.064), th = h * 0.03, y = pb - (k + 1) * th;
        g.fillStyle = '#2a2a42'; g.fillRect(px - tw / 2, y, tw, th);
        g.fillStyle = '#4a4260'; g.fillRect(px - tw / 2, y, tw, Math.max(1, th * 0.16));
        g.fillStyle = '#232339'; g.fillRect(px + tw / 2 - h * 0.01, y, h * 0.01, th);
      }
      g.fillStyle = '#232339'; g.fillRect(px - h * 0.03, pb - h * 0.31, h * 0.06, h * 0.31);
      for (let y = pb - h * 0.31; y < pb; y += h * 0.01) { g.fillStyle = '#34324d'; g.fillRect(px - h * 0.03, y, h * 0.06, 1); }
      g.fillStyle = '#2a2a42'; g.fillRect(px - h * 0.045, pb - h * 0.362, h * 0.09, h * 0.054);
      g.fillStyle = '#4a4260'; poly(g, [px - h * 0.055, pb - h * 0.362, px, pb - h * 0.382, px + h * 0.055, pb - h * 0.362]);
      g.fillStyle = '#e7b04a'; g.fillRect(px - h * 0.01, pb - h * 0.35, h * 0.02, h * 0.04);
      e.shrine = [px, pb - h * 0.33];
      canopyOf(g, w, h, CAN[0]);
      g.fillStyle = '#2a2a42'; g.fillRect(px - h * 0.2, h * 0.6, h * 0.4, h * 0.06);
      g.fillStyle = '#4a4260'; g.fillRect(px - h * 0.2, h * 0.6, h * 0.4, Math.max(1, h * 0.006));
      hazeAtop(g, w, h * 0.22, h * 0.66, '#7e4b4f', 0.38, 0.26);
    }
    // a new mid "ravine" canopy plane, for depth between the far and near canopies
    function paintRavine(g, w, h) {
      canopyOf(g, w, h, CAN[1]);
      hazeAtop(g, w, h * 0.5, h * 0.75, '#5a4048', 0.3, 0.16);
    }
    function paintNear(g, w, h) {
      canopyOf(g, w, h, CAN[2]);
      const r = rng(44);
      g.strokeStyle = '#0f2620'; g.lineWidth = Math.max(1, h * 0.0035);
      for (let i = 0; i < 18; i++) {
        const x = r() * w, y0 = h * (0.58 + r() * 0.06), L = h * (0.04 + r() * 0.07);
        g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(x + h * 0.01, y0 + L * 0.6, x - h * 0.004, y0 + L); g.stroke();
      }
      const m = g.createLinearGradient(0, h * 0.62, 0, h * 0.74);
      m.addColorStop(0, 'rgba(126,90,80,0)'); m.addColorStop(1, 'rgba(126,90,80,0.28)');
      g.save(); g.globalCompositeOperation = 'source-atop'; g.fillStyle = m; g.fillRect(0, h * 0.62, w, h * 0.12); g.restore();
      hazeAtop(g, w, h * 0.3, h * 0.72, '#6a4a48', 0.18, 0.08);
    }
    // the colonnade (k 0.5, deeper and hazier, finer carving): taller columns of more drums with a band
    // of gold glyphs, a low frieze wall along the back of the arena (its gold inlay carries the impact
    // pulses), and the two seated guardians (<= 0.85x the L Warden, heads below 0.36 h)
    function paintColonnade(g, w, h, e) {
      e.glyphs = []; e.heads = []; e.dapples = []; e.cols = [];
      // the frieze wall: low, behind the play area's back edge, only on the flanks (never behind the Warden)
      e.frieze = [];
      for (const [x0, x1] of [[0.0, 0.3], [0.7, 1.0]]) {
        const X0 = x0 * w, X1 = x1 * w, top = (x) => ground(x / w) * h - h * 0.034;
        g.fillStyle = '#5a5548'; g.beginPath(); g.moveTo(X0, h); for (let x = X0; x <= X1; x += 3) g.lineTo(x, top(x)); g.lineTo(X1, h); g.closePath(); g.fill();
        g.fillStyle = '#857e6c'; for (let x = X0; x < X1; x += 3) g.fillRect(x, top(x), 3, Math.max(1, h * 0.004));
        g.strokeStyle = '#3e3a30'; g.lineWidth = 1;
        for (let x = X0 + h * 0.02; x < X1; x += h * 0.034) { const y = top(x); g.beginPath(); g.moveTo(x, y + h * 0.008); g.lineTo(x, y + h * 0.026); g.stroke(); }
        g.strokeStyle = '#b4893a'; g.lineWidth = Math.max(1, h * 0.0024); g.beginPath();
        for (let x = X0; x <= X1; x += 3) { const y = top(x) + h * 0.015; x > X0 ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
        e.frieze.push([x0, x1]);
      }
      for (const [x01, hh, broken] of [[0.195, 0.15, 1], [0.405, 0.2, 0], [0.595, 0.2, 0], [0.805, 0.125, 1]]) column(g, w, h, x01, hh, broken, e);
      hazeAtop(g, w, h * 0.45, h * 0.8, '#6a4a48', 0.28, 0.12);
      for (let i = 0; i < 2; i++) statue(g, STATUES[i] * w, ground(STATUES[i]) * h + h * 0.012, h * 0.35, i === 1, e);
    }
    // a column of the colonnade (x01 on its plane, height hh of the frame above the ground; broken: its top sheared)
    function column(g, w, h, x01, hh, broken, e) {
      {
        const x = x01 * w, b = GX(x01) * h + h * 0.05, cw = h * 0.024, top = GX(x01) * h - hh * h;
        const cg = g.createLinearGradient(x - cw / 2, 0, x + cw / 2, 0);
        cg.addColorStop(0, '#a59f8c'); cg.addColorStop(0.4, '#8a8474'); cg.addColorStop(1, '#5a5548');
        g.fillStyle = cg; g.fillRect(x - cw / 2, top, cw, b - top);
        g.fillStyle = 'rgba(40,36,30,0.3)'; for (let yy = top + h * 0.02; yy < b; yy += h * 0.022) g.fillRect(x - cw / 2, yy, cw, 1);   // drums
        g.fillStyle = 'rgba(40,36,30,0.22)'; for (let k = 1; k < 4; k++) g.fillRect(x - cw / 2 + k * cw / 4, top, 1, b - top);
        g.strokeStyle = '#a07a30'; g.lineWidth = 1;                                                                     // the glyph band
        for (let yy = top + h * 0.03; yy < b - h * 0.06; yy += h * 0.016) { g.beginPath(); g.moveTo(x - cw * 0.18, yy); g.lineTo(x + cw * 0.18, yy); g.moveTo(x, yy - h * 0.004); g.lineTo(x, yy + h * 0.004); g.stroke(); }
        if (broken) { g.fillStyle = '#5a5548'; poly(g, [x - cw / 2, top, x + cw / 2, top + h * 0.016, x + cw * 0.1, top + h * 0.006, x - cw * 0.2, top + h * 0.014]); }
        else { g.fillStyle = '#b5ae98'; g.fillRect(x - cw * 0.75, top - h * 0.012, cw * 1.5, h * 0.012); g.fillStyle = '#625d50'; g.fillRect(x - cw * 0.75, top - h * 0.003, cw * 1.5, h * 0.003); }
        g.strokeStyle = '#2f5a36'; g.lineWidth = Math.max(1, h * 0.0035);
        g.beginPath(); for (let q = 0; q <= 8; q++) { const yy = top + (b - top) * q / 8; g.lineTo(x + Math.sin(q * 1.4) * cw * 0.55, yy); } g.stroke();
      }
      colMeta(w, h, x01, hh, broken, e);
    }
    function colMeta(w, h, x01, hh, broken, e) {
      const x = x01 * w, b = GX(x01) * h + h * 0.05, top = GX(x01) * h - hh * h;
      e.cols.push([x, top + h * 0.03, b - h * 0.06]);
      if (!broken) e.dapples.push([x, top - h * 0.01, h * 0.0035]);
    }

    function soil(g, w, h, e, gy, under, fl) {
      const solid = (x) => fl(x) + h * 0.004;
      strata(g, w, h, gy, solid, [[h * 0.007, '#4f8b4c'], [h * 0.03, '#a39b82'], [h * 0.1, '#6c6656'], [Infinity, '#4a443b']], 1);
      g.strokeStyle = '#7c745f'; g.lineWidth = 1;
      contour(g, w, gy, solid, h * 0.018, '#7c745f', 1);
      for (let x = 0; x < w; x += h * 0.036) { const s = gy(x); g.beginPath(); g.moveTo(x, s + h * 0.007); g.lineTo(x, s + h * 0.018); g.moveTo(x + h * 0.018, s + h * 0.018); g.lineTo(x + h * 0.018, s + h * 0.029); g.stroke(); }
      g.strokeStyle = '#55503f'; contour(g, w, gy, solid, h * 0.06, '#55503f', 1);
      for (let x = 0; x < w; x += h * 0.056) { const s = gy(x); g.beginPath(); g.moveTo(x, s + h * 0.029); g.lineTo(x, s + h * 0.06); g.moveTo(x + h * 0.028, s + h * 0.06); g.lineTo(x + h * 0.028, s + h * 0.09); g.stroke(); }
      const r = rng(23);
      g.strokeStyle = '#d9a53f'; g.lineWidth = Math.max(1, h * 0.002);
      for (let i = 0; i < 20; i++) {
        const x = r() * w, s = gy(x) + h * 0.018, q = h * 0.0036;
        g.beginPath(); g.arc(x, s, q, 0, TAU); g.stroke();
        g.beginPath(); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + dx * q * 1.5, s + dy * q * 1.5); g.lineTo(x + dx * q * 2.2, s + dy * q * 2.2); } g.stroke();
      }
      g.strokeStyle = '#2a2420'; g.lineWidth = Math.max(1, h * 0.0035);
      for (let i = 0; i < 16; i++) { const x = r() * w, s = gy(x) + h * 0.065; g.beginPath(); g.moveTo(x, s); g.quadraticCurveTo(x + h * 0.016, s + h * 0.016, x + h * (0.008 + r() * 0.024), s + h * 0.032); g.stroke(); }
      for (let i = 0; i < 70; i++) {                                        // low ferns (0.8x), ankle-high
        const x01 = r(); if (standX(eclipse).some((s) => Math.abs(s - x01) < 0.025) || Math.abs(x01 - 0.5) < 0.13) continue;   // (Plan C, edit b)
        const x = x01 * w, s = gy(x), f = h * (0.005 + r() * 0.006);
        g.strokeStyle = r() < 0.5 ? '#5e9e4f' : '#3f7a44'; g.lineWidth = Math.max(1, h * 0.0025);
        g.beginPath(); for (const a of [-0.9, -0.4, 0, 0.4, 0.9]) { g.moveTo(x, s); g.quadraticCurveTo(x + Math.sin(a) * f * 0.6, s - f * 0.8, x + Math.sin(a) * f, s - f * Math.cos(a) * 0.7); } g.stroke();
      }
      lightAtop(g, w * 0.5, h * 0.68, w * 0.4, h * 0.05, '#ffd79a', 0.22);
      for (let x = 0; x < w; x += 2) { const f = fl(x); g.fillStyle = 'rgba(20,16,12,0.35)'; g.fillRect(x, f - h * 0.012, 2, h * 0.012); }
    }
    function floorArt(g, w, h, e, gy, under, fl) {
      bandFill(g, w, fl, () => h + 2, '#34303a');
      g.save();
      g.beginPath(); g.moveTo(0, h + 2); for (let x = 0; x <= w; x += 2) g.lineTo(x, fl(x)); g.lineTo(w, h + 2); g.closePath(); g.clip();
      const bw = h * 0.056, bh = h * 0.036;
      for (let row = 0; row < 9; row++) for (let x = -(row % 2) * bw * 0.5, k = 0; x < w; x += bw, k++) {
        const y0 = fl(clamp(x + bw / 2, 0, w)) + row * bh;
        g.fillStyle = (k + row) % 3 === 0 ? '#3b3642' : (k + row) % 3 === 1 ? '#312d38' : '#36323e';
        g.fillRect(x + 1, y0 + 1, bw - 2, bh - 2);
        g.fillStyle = 'rgba(255,230,180,0.08)'; g.fillRect(x + 1, y0 + 1, bw - 2, Math.max(1, bh * 0.12));
        if (row === 0) {
          const cx = x + bw / 2, cy = y0 + bh / 2, q = bh * 0.3;
          g.strokeStyle = k % 3 === 1 ? '#c9973a' : '#24212a'; g.lineWidth = Math.max(1, h * 0.0022);
          g.beginPath(); g.moveTo(cx - q, cy + q); g.lineTo(cx - q, cy - q); g.lineTo(cx + q, cy - q); g.lineTo(cx + q, cy + q * 0.4); g.lineTo(cx - q * 0.4, cy + q * 0.4); g.lineTo(cx - q * 0.4, cy - q * 0.35); g.lineTo(cx + q * 0.35, cy - q * 0.35); g.stroke();
        }
      }
      g.restore();
      g.strokeStyle = '#d9a53f'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + 0.5) : g.moveTo(x, fl(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(10,8,6,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = 0; x <= w; x += 2) x ? g.lineTo(x, fl(x) + h * 0.004) : g.moveTo(x, fl(x) + h * 0.004);
      g.stroke();
    }

    // ---- THE LIVING ECLIPSE: the sky mirrors the Warden's own halo. Coverage follows the boss's health
    // (P1 80 -> 90%, P2 90 -> 97%, P3 total): it starts deep, so there is no glare behind the boss, and
    // the Moon slides far too slowly to see. TOTALITY is keyed to the start of P3: Baily's beads and the
    // diamond ring once, the umbra racing in from the right horizon, then the 3-D corona unfurling.
    const coverOf = (hp) => (hp >= 0.66 ? lerp(0.8, 0.9, (1 - hp) / 0.34) : hp >= 0.33 ? lerp(0.9, 0.97, (0.66 - hp) / 0.33) : 1);
    const DOFF = new Map();
    function offsetFor(c) {                                                  // the Moon's centre offset (in sun radii) for an area coverage c
      const key = Math.round(c * 200); let d = DOFF.get(key); if (d != null) return d;
      const R = 1, r = 1.03, area = (dd) => { if (dd >= R + r) return 0; if (dd <= r - R) return Math.PI * R * R; const a = Math.acos((dd * dd + R * R - r * r) / (2 * dd * R)), b = Math.acos((dd * dd + r * r - R * R) / (2 * dd * r)); return R * R * a + r * r * b - 0.5 * Math.sqrt(Math.max(0, (-dd + R + r) * (dd + R - r) * (dd - R + r) * (dd + R + r))); };
      let lo = 0, hi = R + r; const T = (key / 200) * Math.PI * R * R;
      for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (area(m) > T) lo = m; else hi = m; }
      d = (lo + hi) / 2; DOFF.set(key, d); return d;
    }
    function skyState(F, o) {
      const dk = clamp01(o.dark || 0);
      let tau = 0;
      if (F.phase === 3) tau = F.prev === 3 || !isFinite(F.phaseAt) ? 1 : clamp01((F.phaseAge) / 6);
      else if (!F.hasPhase && dk > 0) tau = clamp01(dk / 0.6);              // old callers: o.dark alone
      let c = F.phase === 3 || tau > 0 ? lerp(0.97, 1, clamp01(tau / 0.33)) : coverOf(F.hp);
      let wind = 0, mega = 0;
      if (F.mega) {                                                        // the mega: the eclipse closes to totality with the
        const fu = F.fusion == null ? 99 : F.fusion;                       // Warden's (0 - 0.8 s), then returns to the phase's
        mega = fu < 6 ? smooth(clamp01(fu / 0.8)) : 1;                     // coverage; the corona stays wound and enlarged
        const dim = fu < 6.8 ? smooth(clamp01(fu / 0.8)) * (1 - smooth(clamp01((fu - 6) / 0.8))) : 0;
        c = fu < 6 ? lerp(c, 1, smooth(clamp01(fu / 0.8))) : lerp(1, c, smooth(clamp01((fu - 6) / 3)));
        tau = Math.max(tau, dim);
        wind = F.rd ? 0 : fu < 6 ? smooth(clamp01((fu - 0.8) / 3.6)) : 1;   // reduced: no spiral
      }
      let third = 0;
      if (F.end && F.end.kind === 'defeat') { third = clamp01(F.end.age / 4); c = Math.min(c, lerp(1, 0.9, third)); tau *= 1 - smooth(clamp01((F.end.age - 0.5) / 3)); }
      const el = smooth(clamp01((c - 0.88) / 0.1));                         // eclipse light
      return { c, tau, el, wind, mega, third, beads: tau > 0 && tau < 0.36 && !F.mega && !F.end ? tau : -1 };   // second contact only
    }
    // the corona: 24 field lines on a slowly turning 3-D shell, stroked into a small layer cached by
    // the quantised turn (0.25 deg) and wind; the front strands brighter, the back ones fainter
    const FIELD = (() => { const r = rng(808), L = []; for (let i = 0; i < 26; i++) { const a = r() * TAU, el = (r() - 0.5) * 2.6 * (0.55 + 0.45 * r()), len = 0.7 + r() * 1.5 * (1 - 0.4 * Math.abs(el)), curl = (r() - 0.5) * 0.5; const P = []; for (let k = 0; k <= 10; k++) { const q = k / 10, rr = 1.02 + len * q, aa = a + curl * q * q, ee = el * (1 + 0.15 * q); P.push([Math.cos(aa) * Math.cos(ee) * rr, Math.sin(ee) * rr, Math.sin(aa) * Math.cos(ee) * rr]); } L.push(P); } return L; })();
    function corona(ctx, w, h, t, F, e, S, a, comp) {
      if (a < 0.01) return;
      const R = SR * h, spin = (0.6 * t * F.amb + 6 * 4 * S.wind) * Math.PI / 180, key = Math.round(spin * 180 / Math.PI * 4) + ':' + Math.round(S.wind * 20) + ':' + w + 'x' + h;
      if (!e.cor || e.corKey !== key) {
        const sz = Math.ceil(R * 7.2);
        if (!e.cor) e.cor = layer(sz, sz, Math.min(2, e.dpr));
        const g = e.cor.g, c = sz / 2; g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, e.cor.c.width, e.cor.c.height); g.restore();
        const spinQ = Math.round(spin * 180 / Math.PI * 4) / 4 * Math.PI / 180;    // (q4) bake = key
        const cs = Math.cos(spinQ), sn = Math.sin(spinQ), tw = Math.round(S.wind * 20) / 20;
        g.lineCap = 'round';
        for (let i = 0; i < FIELD.length; i++) {
          const P = FIELD[i]; let zf = 0;
          g.beginPath();
          for (let k = 0; k < P.length; k++) {
            let [x, y, z] = P[k]; const q = k / 10, wa = tw * q * 2.2;               // the mega winds them into a spiral
            const xw = x * Math.cos(wa) - y * Math.sin(wa), yw = x * Math.sin(wa) + y * Math.cos(wa); x = xw; y = yw;
            const X = x * cs + z * sn, Z = -x * sn + z * cs; zf += Z;
            k ? g.lineTo(c + X * R * (1 + 0.3 * tw), c + y * R * (1 + 0.3 * tw)) : g.moveTo(c + X * R, c + y * R);
          }
          const front = zf < 0;
          g.strokeStyle = front ? 'rgba(255,236,190,0.6)' : 'rgba(255,214,160,0.26)'; g.lineWidth = front ? 1.2 : 0.9; g.stroke();
          g.beginPath();                                                     // a thicker root: the streamer tapers outward
          for (let k = 0; k < 5; k++) { let [x, y, z] = P[k]; const wa = tw * (k / 10) * 2.2, xw = x * Math.cos(wa) - y * Math.sin(wa), yw = x * Math.sin(wa) + y * Math.cos(wa); const X = xw * cs + z * sn; k ? g.lineTo(c + X * R * (1 + 0.3 * tw), c + yw * R * (1 + 0.3 * tw)) : g.moveTo(c + X * R, c + yw * R); }
          g.lineWidth = front ? 2.6 : 1.8; g.stroke();
        }
        e.corKey = key;
      }
      const cx = SUN[0] * w, cy = SUN[1] * h, sz = e.cor.c.width / e.cor.dpr;
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.globalAlpha = Math.min(1, Math.min(0.22, a) * comp);
      ctx.drawImage(e.cor.c, cx - sz / 2, cy - sz / 2, sz, sz); ctx.restore();
    }
    // drawn in the sky plane, behind the pyramid and the canopy; the totality darkness that follows is
    // compensated in its alphas (comp), so the corona keeps its strength through the night overlay
    function drawEclipse(ctx, w, h, t, F, o, e, comp) {
      const S = F.sky, R = SR * h, cx = SUN[0] * w, cy = SUN[1] * h, d = offsetFor(S.c) * R, ang = -0.42;
      const dir = S.third > 0 ? -1 : 1, mx = cx + Math.cos(ang) * d * dir, my = cy + Math.sin(ang) * d * dir;
      const tot = S.tau, glowA = Math.min(0.35, 0.18 + 0.12 * (1 - S.c) / 0.2);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      // the sun's glow: pale gold, capped; it shrinks as the crescent thins, the corona takes over at totality
      glow(ctx, cx, cy, R * (3.2 + 0.6 * tot), '#ffd890', (glowA * (1 - 0.5 * tot) + 0.12 * tot) * comp);
      const ca = (0.22 * smooth(clamp01((tot - 0.8) / 0.2)) + 0.22 * S.mega) * (1 - 0.6 * S.third);
      if (ca > 0.01) glow(ctx, cx, cy, R * 1.9, '#ffe2a8', Math.min(0.22, ca) * comp);      // the inner corona's soft crown
      corona(ctx, w, h, t, F, e, S, ca, comp);
      ctx.restore();
      // the sun's disc, then the Moon over it: a dark sphere with faint earthshine and a notched limb
      ctx.fillStyle = '#ffe9b4'; disc(ctx, cx, cy, R);
      if (!e.moon || e.moon.R !== R) {
        const sz = Math.ceil(R * 2.2), L = layer(sz, sz, Math.min(2, e.dpr)), g = L.g, c = sz / 2, rm = R * 1.03, rr = rng(31);
        g.beginPath(); for (let k = 0; k <= 72; k++) { const a = k / 72 * TAU, n = 1 - 0.012 * (rr() < 0.3 ? rr() : 0); k ? g.lineTo(c + Math.cos(a) * rm * n, c + Math.sin(a) * rm * n) : g.moveTo(c + Math.cos(a) * rm * n, c + Math.sin(a) * rm * n); }
        g.closePath(); g.fillStyle = '#07060b'; g.fill();
        const eg = g.createRadialGradient(c - rm * 0.3, c - rm * 0.2, 0, c, c, rm); eg.addColorStop(0, 'rgba(70,84,120,0.22)'); eg.addColorStop(1, 'rgba(70,84,120,0)');
        g.fillStyle = eg; g.fill();
        e.moon = { R, L };
      }
      const sz = e.moon.L.c.width / e.moon.L.dpr;
      ctx.drawImage(e.moon.L.c, mx - sz / 2, my - sz / 2, sz, sz);
      // the pink prominences show on the limb at totality
      if (tot > 0.5) { ctx.fillStyle = rgbaQ('#ff7a9a', 0.5 * (tot - 0.5) * 2); for (const a of [-0.4, 2.2, 3.9]) { const x = cx + Math.cos(a) * R * 1.02, y = cy + Math.sin(a) * R * 1.02, s = R * 0.1; ctx.beginPath(); ctx.ellipse(x + Math.cos(a) * s * 0.5, y + Math.sin(a) * s * 0.5, s, s * 0.55, a, 0, TAU); ctx.fill(); } }
      // Baily's beads and the diamond ring (once, at second contact), or the third contact's ring (the win)
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      if (S.beads >= 0) {
        const q = S.beads / 0.33, base = ang + Math.PI;
        for (let k = 0; k < 4; k++) { const a = base + (k - 1.5) * 0.22, life = clamp01((q * 1.2 - k * 0.12)), v = Math.sin(Math.PI * clamp01(life)); if (v <= 0.01) continue; glow(ctx, cx + Math.cos(a) * R, cy + Math.sin(a) * R, R * 0.35, '#ffe7a8', 0.5 * v * (1 - q) * comp); }
        const ring = Math.sin(Math.PI * clamp01((q - 0.45) / 0.55));
        if (ring > 0.01) { const x = cx + Math.cos(base) * R, y = cy + Math.sin(base) * R; glow(ctx, x, y, R * 1.1, '#ffe7a8', 0.55 * ring * comp); ctx.globalAlpha = Math.min(1, ring * comp); glint(ctx, x, y, R * 0.4, '#ffeec0'); ctx.globalAlpha = 1; }
      }
      if (S.third > 0) { const ring = Math.sin(Math.PI * clamp01(S.third / 0.4)), x = cx + Math.cos(ang) * R, y = cy + Math.sin(ang) * R; if (ring > 0.01) { glow(ctx, x, y, R * 1.1, '#ffe7a8', 0.55 * ring); ctx.globalAlpha = ring; glint(ctx, x, y, R * 0.4, '#ffeec0'); ctx.globalAlpha = 1; } }
      ctx.restore();
      // the multiply cap: the corona's additive layers never sum past pale gold (nothing reaches white)
      ctx.save(); ctx.globalCompositeOperation = 'multiply';
      if (!e.capG || e.capR !== R) { const mg = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 4); mg.addColorStop(0, 'rgb(255,250,230)'); mg.addColorStop(0.5, 'rgb(255,250,230)'); mg.addColorStop(1, 'rgb(255,255,255)'); e.capG = mg; e.capR = R; }
      ctx.fillStyle = e.capG; ctx.fillRect(cx - R * 4, cy - R * 4, R * 8, R * 8);
      ctx.restore();
    }
    // the guardians' heads and rayed halos: live 3-D meshes from the start, still at rest. The mega
    // turns them (<= 20 deg) and bows them (0.35 rad) toward the Warden, their eyes lit; afterwards they
    // stay bowed and follow the Titan (<= 15 deg/s). A volley turns both halos a quarter revolution.
    const HEAD = (() => {
      const S = new Shape(), st = '#7a7482', gold = '#d9a53f';
      S.box(-9, 9, -16, 0, -8, 8, [st, '#5a5562', '#8d8796', '#4a4652', '#5f5a68', '#6f6a78']);
      S.box(-10.5, 10.5, -24, -16, -9, 9, ['#6f6a78', '#55505e', '#8d8796', '#4a4652', '#5f5a68', '#77727f']);
      S.box(-11, 11, -20.6, -19, -9.6, 9.6, gold);
      S.box(-10, 10, -12.6, -10.6, -9, -7.6, '#5a5562');
      S.box(-0.9, 0.9, -11, -5.4, -9.6, -7.8, '#8d8796');
      S.box(-6.5, -2, -10.4, -9.2, -8.3, -7.9, '#0b0910'); S.box(2, 6.5, -10.4, -9.2, -8.3, -7.9, '#0b0910');
      S.box(-4, 4, -4.2, -3.2, -8.3, -7.9, '#2f2c36');
      return S.build();
    })();
    const HEADL = { k: norm3([-0.25, -0.95, -0.2]), kc: [0.72, 0.66, 0.6], a: [0.5, 0.48, 0.52], r: norm3([0.7, -0.3, -0.5]), rc: [40, 30, 20], steps: 3, seam: 0.4 };
    function headPose(F, w, h, H, t) {
      let yaw = 0, bow = 0, eyes = 0;
      if (F.mega) {
        const fu = F.fusion == null ? 99 : F.fusion, k = fu < 6 ? smooth(clamp01((fu - 0.8) / 3.6)) : 1;
        const bx = F.boss.x01 * w, tgt = clamp(Math.atan2(bx - H.x, h * 0.8) * 0.35, -0.35, 0.35);
        yaw = F.rd ? 0 : -tgt * k; bow = F.rd ? 0 : 0.35 * k; eyes = F.rd ? smooth(clamp01((fu - 0.8) / 1.5)) : k;   // reduced: only the eyes light
      }
      return { yaw, bow, eyes };
    }
    function halo3d(ctx, cx, cy, R, m, a) {
      ctx.strokeStyle = rgbaQ('#d9a53f', a); ctx.lineWidth = Math.max(1, R * 0.08);
      ctx.beginPath();
      for (let k = 0; k <= 36; k++) { const th = k / 36 * TAU, v = mulv(m, Math.cos(th) * R, Math.sin(th) * R, 0); k ? ctx.lineTo(cx + v[0], cy + v[1]) : ctx.moveTo(cx + v[0], cy + v[1]); }
      for (let q = 0; q < 12; q++) { const th = q / 12 * TAU, v0 = mulv(m, Math.cos(th) * R * 1.03, Math.sin(th) * R * 1.03, 0), v1 = mulv(m, Math.cos(th) * R * 1.27, Math.sin(th) * R * 1.27, 0); ctx.moveTo(cx + v0[0], cy + v0[1]); ctx.lineTo(cx + v1[0], cy + v1[1]); }
      ctx.stroke();
    }
    function guardians(ctx, w, h, t, F, e) {
      if (!e.heads) return;
      let V = null; for (const R of F.reacts) if (R.kind === 'volley' && !xOut(R)) V = R;   // (P8) an extension's volley turns the guardian nearest it (volleyFor)
      F.eyes = [];
      for (const H of e.heads) head(ctx, w, h, t, F, H, e.gx ? volleyFor(F, e, H, V, w) : V);
    }
    // one guardian's head and halo (the volley V its halo answers)
    function head(ctx, w, h, t, F, H, V) {
      const turn = V ? (F.rd ? 0 : (Math.PI / 2) * smooth(clamp01(V.age / 1.6))) : 0, rock = V && !F.rd ? 0.35 * Math.sin(Math.PI * clamp01(V.age / 1.6)) : 0;
      {
        const P = headPose(F, w, h, H, t), m = rot3(P.yaw, 0, P.bow), u = H.u;
        // the halo behind the head: spun a quarter turn about its own axis while it rocks toward us
        const hc = mulv(m, 0, -17 * u, 9 * u), hm = mm(m, mm(rot3(0, 0, rock), rot3(0, turn, 0)));
        ctx.fillStyle = '#44404c'; ctx.beginPath(); { const q = mulv(m, 0, -17 * u, 9 * u); ctx.arc(H.x + q[0], H.y + q[1], 16 * u, 0, TAU); } ctx.fill();
        halo3d(ctx, H.x + hc[0], H.y + hc[1], 15 * u, hm, 0.95);
        drawMesh(ctx, HEAD, { x: 0, y: 0, z: 0, s: u, m }, { ortho: true, cx: H.x, cy: H.y }, HEADL);
        for (const sd of [-1, 1]) { const q = mulv(m, sd * 4.2 * u, -9.8 * u, -8.4 * u); F.eyes.push([H.x + q[0], H.y + q[1], u, P.eyes]); }
        H.haloNow = [H.x + hc[0], H.y + hc[1], 16 * u];
        if (V && F.rd) glow(ctx, H.haloNow[0], H.haloNow[1], 18 * u, '#ffc45a', 0.08 * env(V, 0.4, 1));   // reduced: a glow, no turn
      }
    }
    const mm = (A, B) => [A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
    // flyers: a pair of hornbills crossing far behind the canopy (P1, one side at a time, never across
    // the boss column), flying home into the canopy in P2; up to four bats circling slowly in P3
    function flyer(ctx, P, x, y, z, hx, hz, b, f, col, a) {
      const rx = hz, rz = -hx, B0 = proj(P, x, y, z), el = [], tp = [];
      for (const sd of [-1, 1]) {
        const ca = Math.cos(f * 0.6), sa = Math.sin(f * 0.6), E = [sd * rx * b * 0.5 * ca, -b * 0.5 * sa, sd * rz * b * 0.5 * ca];
        const T2 = [E[0] + sd * rx * b * 0.5 * Math.cos(f), E[1] - b * 0.5 * Math.sin(f), E[2] + sd * rz * b * 0.5 * Math.cos(f)];
        el.push(proj(P, x + E[0], y + E[1], z + E[2])); tp.push(proj(P, x + T2[0], y + T2[1], z + T2[2]));
      }
      ctx.strokeStyle = rgbaQ(col, a); ctx.beginPath(); ctx.moveTo(tp[0][0], tp[0][1]); ctx.lineTo(el[0][0], el[0][1]); ctx.lineTo(B0[0], B0[1]); ctx.lineTo(el[1][0], el[1][1]); ctx.lineTo(tp[1][0], tp[1][1]); ctx.stroke();
      if (ARENA_PROBE) ARENA_PROBE.push(['flyer', [B0[0], B0[1]], b * B0[2], a]);
    }
    function flyers(ctx, w, h, t, F) {
      const P = { F: h * 1.6, vx: w * 0.5, vy: h * 0.55 }, sp = F.amb;
      ctx.lineWidth = Math.max(1, h * 0.0024); ctx.lineJoin = 'round';
      const p1 = F.mood([1, 0, 0]), home = F.mood([0, 1, 0]), bats = F.mood([0, 0, 1]);
      if (p1 > 0.01 && F.quality >= 1) {
        const per = 60, n = Math.floor(t / per), ph = t - n * per, dur = 14; if (ph < dur) {
          const q0 = ph / dur, q = F.rd ? 0.5 + (q0 - 0.5) * 0.1 : q0, left = n % 2 === 0;
          for (let i = 0; i < 2; i++) {
            const x01 = left ? lerp(-0.04, 0.27, q) : lerp(1.04, 0.73, q), y01 = 0.4 - 0.05 * Math.sin(Math.PI * q) + i * 0.018;
            const A = W3(P, (x01 - i * 0.012 * (left ? 1 : -1)) * w, y01 * h, 9), f = Math.sin(t * 6 * sp + i * 2) * 0.7;
            flyer(ctx, P, A[0], A[1], A[2], left ? 1 : -1, 0.3, h * 0.14, f, '#2a2024', 0.85 * p1 * clamp01(q0 / 0.08) * clamp01((1 - q0) / 0.12));
          }
        }
      }
      if (home > 0.01 && F.quality >= 1) {                                // P2: they fly home and drop into the canopy
        const q = F.prev >= 2 ? 1 : clamp01((t - F.phaseAt) / 7); if (q < 1) for (let i = 0; i < 2; i++) {
          const x01 = lerp(0.84, 0.76, q) + i * 0.015, y01 = lerp(0.36, 0.6, q * q) + i * 0.012, A = W3(P, x01 * w, y01 * h, 9), f = Math.sin(t * 6 * sp + i * 2) * 0.7 * (1 - q * 0.6);
          flyer(ctx, P, A[0], A[1], A[2], -1, 0.6, h * 0.14, f, '#2a2024', 0.85 * home * (1 - smooth(clamp01((q - 0.75) / 0.25))));
        }
      }
      if (bats > 0.01 && F.quality >= 1) for (let i = 0; i < 4; i++) {   // P3: bats circling slowly (<= 15 px/s), off the boss column
        const cx = i < 2 ? 0.16 : 0.84, th = t * 0.12 * sp + i * 2.4, A = W3(P, (cx + 0.06 * Math.cos(th)) * w, (0.36 + 0.035 * Math.sin(th * 1.3) + (i % 2) * 0.05) * h, 10);
        flyer(ctx, P, A[0], A[1], A[2], -Math.sin(th), Math.cos(th), h * 0.1, Math.sin(t * 9 * sp + i) * 0.9, '#1a1420', 0.8 * bats);
      }
    }

    function animSky(ctx, w, h, t, o, e, dark, F) {
      if (e.fs.ext && dark > 0.002) skyNightX(ctx, w, h, e, dark);   // (P8) the night sky past the frame, under the glow as the frame's
      F.sky = F.sky || skyState(F, o);
      const comp = 1 / (1 - NIGHT.a * dark);
      // the 360-degree sunset glow round both ends of the horizon, rising with the eclipse
      const hz = Math.max(F.sky.el * 0.5, F.sky.tau);
      if (hz > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; pool(ctx, 0, h * 0.62, w * 0.3, h * 0.06, 0, '#ff9a5a', 0.22 * hz * comp); pool(ctx, w, h * 0.62, w * 0.3, h * 0.06, 0, '#ff9a5a', 0.22 * hz * comp); ctx.restore(); }
      drawEclipse(ctx, w, h, t, F, o, e, comp);
    }
    // MEGA 3.7 - 4.4 s: the corona parts in a soft gold channel from the disc toward the boss's crown
    function litSky(ctx, w, h, t, o, e, dark, F) {
      if (!(F.mega && F.fusion != null && F.fusion > 3.4 && F.fusion < 6.5)) return;
      const R = SR * h, cx = SUN[0] * w, cy = SUN[1] * h, k = smooth(clamp01((F.fusion - 3.7) / 0.7)) * (1 - smooth(clamp01((F.fusion - 5.2) / 1.3))), bx = F.boss.x01 * w, by = (F.boss.y01 - F.boss.r01 * 0.9) * h;
      if (k > 0.01 && by > cy + R) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; beam(ctx, cx, cy + R, bx, by, R * 1.2, '#ffd890', 0.18 * k, 0.4); ctx.restore(); }
    }
    function litFar(ctx, w, h, t, o, e, dark, F) {
      if (!e.shrine) return;
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      glow(ctx, e.shrine[0], e.shrine[1], h * 0.045, '#ffc45a', (0.22 + 0.12 * Math.sin(t * 0.9)) * (0.7 + 0.6 * dark));
      ctx.restore();
    }
    function animFar(ctx, w, h, t, o, e, dark, F) { F.sky = F.sky || skyState(F, o); flyers(ctx, w, h, t, F); }
    // fireflies deep in the far canopy, more of them as the light falls
    function animNear(ctx, w, h, t, o, e, dark, F) {
      const sp = F.amb, S = F.sky || (F.sky = skyState(F, o)), n = 6 + Math.round(6 * Math.max(S.el, S.tau));
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const x = (0.05 + hash(i * 1.3) * 0.9 + 0.02 * Math.sin(t * sp * (0.2 + hash(i) * 0.2) + i)) * w;
        if (Math.abs(x / w - 0.5) < 0.2) continue;
        const y = h * (0.5 + hash(i * 2.9) * 0.12) + Math.sin(t * sp * (0.3 + hash(i * 3)) + i) * h * 0.012;
        const a = Math.min(1, (0.1 + 0.5 * dark) / (1 - NIGHT.a * dark)) * (0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * (F.rd ? 0.6 : 1.4) + i * 2.7)));
        glow(ctx, x, y, h * 0.009, '#c8ff6a', a * 0.3); ctx.fillStyle = rgbaQ('#e6ffa0', a); ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
      }
      ctx.restore();
      // the mist in the near canopy thickens as the air cools (P2 - P3); it does not drift
      const mist = Math.max(F.mood([0, 1, 1]), S.el * 0.6);
      if (mist > 0.01) { if (!e.mistG) { const g = ctx.createLinearGradient(0, h * 0.58, 0, h * 0.74); g.addColorStop(0, 'rgba(150,130,150,0)'); g.addColorStop(1, 'rgba(150,130,150,1)'); e.mistG = g; } ctx.globalAlpha = 0.16 * mist; ctx.fillStyle = e.mistG; if (e.fs.ext) { const Vn = e.fs.vis[3]; ctx.fillRect(Vn[0] - 1, h * 0.58, Vn[1] - Vn[0] + 2, h * 0.16); } else ctx.fillRect(0, h * 0.58, w, h * 0.16); ctx.globalAlpha = 1; }   // (P8) past the frame: over the whole view
    }
    function animColonnade(ctx, w, h, t, o, e, dark, F) {
      const S = F.sky || (F.sky = skyState(F, o));
      guardians(ctx, w, h, t, F, e);
      if (e.gx) guardiansX(ctx, w, h, t, F, e);                            // (P8) the extension's guardians
      // eclipse light: pinhole crescents dappled on the plinths and the guardians' laps (their horns
      // thin as coverage grows; gone at totality)
      const dap = clamp01((S.c - 0.78) / 0.04) * (1 - S.tau);
      if (dap > 0.01 && e.dapples) {
        const thin = clamp01((1 - S.c) / 0.2), ang = -0.42 + Math.PI;
        ctx.fillStyle = rgbaQ('#ffd99a', 0.3 * dap);
        for (const [x, y, u] of e.dapples) for (let k = -1; k <= 1; k++) {
          const cx = x + k * u * 5, r = u * 2.2, o2 = r * (1 - 0.7 * thin);
          ctx.beginPath(); ctx.ellipse(cx, y, r, r * 0.45, 0, 0, TAU); ctx.ellipse(cx + Math.cos(ang) * o2, y + Math.sin(ang) * o2 * 0.45, r, r * 0.45, 0, 0, TAU, true); ctx.fill('evenodd');
        }
        if (e.fs.ext && e.gx) { const Vc = e.fs.vis[P_COL]; for (const [x, y, u] of e.gx.dapples) { if (x + u * 8 < Vc[0] || x - u * 8 > Vc[1]) continue; for (let k = -1; k <= 1; k++) {   // (P8) the extension's
          const cx = x + k * u * 5, r = u * 2.2, o2 = r * (1 - 0.7 * thin);
          ctx.beginPath(); ctx.ellipse(cx, y, r, r * 0.45, 0, 0, TAU); ctx.ellipse(cx + Math.cos(ang) * o2, y + Math.sin(ang) * o2 * 0.45, r, r * 0.45, 0, 0, TAU, true); ctx.fill('evenodd');
        } } }
      }
      // the grades over everything behind the play plane: indigo deepening above in P2, the steel of
      // eclipse light, and the umbra racing in from the right horizon at totality
      const p2 = F.mood([0, 1, 1]);
      // (P8) past the frame each grade covers the whole view (from its top), its bottom where the frame's is
      const Vc = e.fs.vis[P_COL], gX0 = Math.min(-2, Vc[0] - 1), gY0 = Math.min(-2, Vc[2] - 1), gW = Math.max(w + 2, Vc[1] + 1) - gX0;
      const grade = (y1) => (e.fs.ext ? ctx.fillRect(gX0, gY0, gW, y1 - 2 - gY0) : ctx.fillRect(-2, -2, w + 4, y1));
      ctx.save(); ctx.globalCompositeOperation = 'multiply';
      if (S.el > 0.01) { ctx.fillStyle = rgbaQ('#a8aec4', 0.45 * S.el); grade(h * 0.85); }
      if (p2 > 0.01) { if (!e.indG) { const g = ctx.createLinearGradient(0, 0, 0, h * 0.5); g.addColorStop(0, 'rgba(70,64,140,1)'); g.addColorStop(1, 'rgba(255,255,255,0)'); e.indG = g; } ctx.globalAlpha = 0.5 * p2; ctx.fillStyle = e.indG; grade(h * 0.5); ctx.globalAlpha = 1; }
      ctx.restore();
      const um = F.rd ? smooth(clamp01((S.tau - 0.33) / 0.67)) : clamp01((S.tau - 0.33) / 0.67);
      if (e.fs.ext) umbraX(ctx, w, h, F, S, e);                             // (P8) the umbra over the whole view
      else if (um > 0.001 || S.third > 0) {
        const back = S.third > 0 ? smooth(clamp01((F.end.age - 0.5) / 4)) : 0;
        if (!e.umG) { const g = ctx.createLinearGradient(0, 0, w * 0.35, 0); g.addColorStop(0, 'rgba(8,8,22,0)'); g.addColorStop(1, 'rgba(8,8,22,1)'); e.umG = g; }
        ctx.save(); ctx.globalAlpha = 0.28;
        if (F.rd) { ctx.globalAlpha = 0.28 * um * (1 - back); ctx.fillStyle = 'rgb(8,8,22)'; ctx.fillRect(-2, -2, w + 4, h * 0.85); }
        else {                                                                // the wall of shadow sweeps right to left (and back off it on the win)
          const edge = back > 0 ? lerp(-0.35 * w, w * 1.05, back) : lerp(w * 1.05, -0.35 * w, um);
          ctx.translate(edge, 0); ctx.fillStyle = e.umG; ctx.fillRect(0, -2, w * 0.35, h * 0.85); ctx.fillStyle = 'rgb(8,8,22)'; ctx.fillRect(w * 0.35 - 1, -2, w * 1.4, h * 0.85);
        }
        ctx.restore();
      }
      // reactions on the colonnade: frieze pulses (impact: outward from the nearest point; boss: both
      // sides), a column's glyph band (minion); never on the pyramid or the shrine
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const R of F.reacts) {
        if (xOut(R)) continue;                                               // (P8) an extension's event: reactX
        if (R.kind === 'impact' || R.kind === 'boss') {
          for (const [x0, x1] of e.frieze) {
            if (R.kind === 'impact' && (R.x01 < x0 - 0.05 || R.x01 > x1 + 0.05)) continue;
            const o0 = R.kind === 'boss' ? (x0 < 0.5 ? x1 : x0) : clamp(R.x01, x0, x1), k = env(R, 0.4, 1);
            if (F.rd) { for (let x = x0 + 0.02; x < x1; x += 0.04) glow(ctx, x * w, ground(x) * h - h * 0.019, h * 0.02, '#ffc45a', 0.06 * k); continue; }
            // the pulse runs outward from its start (the boss's: from each side's inner end), fading out at the frieze's ends
            for (const dir of R.kind === 'boss' ? [x0 < 0.5 ? -1 : 1] : [-1, 1]) { const x = o0 + dir * R.age * 0.1, edge = clamp01(Math.min(x - x0, x1 - x) / 0.03); if (edge <= 0) continue; glow(ctx, x * w, ground(x) * h - h * 0.019, h * 0.028, '#ffc45a', 0.075 * k * edge); }
          }
        } else if (R.kind === 'minion' && e.cols) {
          let best = e.cols[0], bd = 9; for (const c of e.cols) { const d = Math.abs(c[0] / w - R.x01); if (d < bd && Math.abs(c[0] / w - 0.5) > 0.15) { bd = d; best = c; } }
          const k = env(R, 0.4, 1), [x, top, bot] = best;
          if (F.rd) glow(ctx, x, (top + bot) / 2, (bot - top) * 0.5, '#ffc45a', 0.06 * k);
          else glow(ctx, x, lerp(bot, top, clamp01(R.age / 1.4)), h * 0.022, '#ffc45a', 0.09 * k);
        }
      }
      if (e.gx) reactX(ctx, w, h, F, e);
      ctx.restore();
    }
    // light that shines through the dark: the glyphs, the guardians' halos and eyes, the weak spot's
    // heartbeat in the nearest guardian's chest
    function litColonnade(ctx, w, h, t, o, e, dark, F) {
      const S = F.sky || (F.sky = skyState(F, o)), k = 0.7 + 0.6 * dark, glyphOn = F.mood([0, 1, 1]);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      if (e.glyphs) for (let i = 0; i < e.glyphs.length; i++) { const [x, y, s] = e.glyphs[i]; const one = glyphOn > 0 ? clamp01((F.prev >= 2 ? 1 : (t - F.phaseAt - i * 0.6) / 1)) * glyphOn : 0; glow(ctx, x, y, s * 2.2, '#ffc45a', Math.min(0.25, (0.12 + 0.07 * one + 0.05 * Math.sin(t * 1.2 * F.amb + i)) * k)); }
      if (e.heads) for (const H of e.heads) if (H.haloNow) glow(ctx, H.haloNow[0], H.haloNow[1], H.haloNow[2] * 2.2, '#ffc45a', Math.min(0.25, (0.15 + 0.05 * Math.sin(t * 1.1 + H.x)) * k));
      if (e.fs.ext && e.gx) {                                                 // (P8) the extension's glyphs (lit in turn after the frame's) and halos
        const Vc = e.fs.vis[P_COL], n0 = e.glyphs ? e.glyphs.length : 0;
        for (let i = 0; i < e.gx.glyphs.length; i++) { const [x, y, s] = e.gx.glyphs[i]; if (x + s * 2.2 < Vc[0] || x - s * 2.2 > Vc[1]) continue; const j = n0 + i, one = glyphOn > 0 ? clamp01((F.prev >= 2 ? 1 : (t - F.phaseAt - j * 0.6) / 1)) * glyphOn : 0; glow(ctx, x, y, s * 2.2, '#ffc45a', Math.min(0.25, (0.12 + 0.07 * one + 0.05 * Math.sin(t * 1.2 * F.amb + j)) * k)); }
        for (const H of e.gx.heads) if (H.haloNow) glow(ctx, H.haloNow[0], H.haloNow[1], H.haloNow[2] * 2.2, '#ffc45a', Math.min(0.25, (0.15 + 0.05 * Math.sin(t * 1.1 + H.x)) * k));
      }
      const closed = F.end && F.end.kind === 'escape' ? smooth(clamp01(F.end.age / 2)) : 0;
      if (F.eyes) for (const [x, y, s, lit] of F.eyes) {
        const a = Math.max(lit, dark, S.tau) * (1 - closed); if (a < 0.01) continue;
        ctx.fillStyle = rgbaQ('#ffaa50', 0.25 + 0.75 * a); ctx.fillRect(x - s * 2, y - s * 0.6, s * 4, s * 1.4); glow(ctx, x, y, s * 6, '#ff9a40', 0.12 + 0.4 * a);
      }
      for (const R of F.reacts) {
        if (R.kind !== 'weak' || !e.heads || xOut(R)) continue;
        const H = e.heads.slice().sort((a, b) => Math.abs(a.x / w - R.x01) - Math.abs(b.x / w - R.x01))[0], [x, y, s] = H.chest;
        const beat = clamp01(R.age / 0.4) * clamp01(1 - (R.age - 0.4) / 1);
        glow(ctx, x, y, s * 2.2, '#ffc45a', 0.06 * beat);
      }
      if (e.gx) for (const R of F.reacts) {                                  // (P8) an extension's weak spot: the guardian nearest it
        if (R.kind !== 'weak' || !xOut(R)) continue;
        const H = nearestHead(e, laneK(R.x01, COL_K) * w); if (!H) continue;
        const [x, y, s] = H.chest, beat = clamp01(R.age / 0.4) * clamp01(1 - (R.age - 0.4) / 1);
        glow(ctx, x, y, s * 2.2, '#ffc45a', 0.06 * beat);
      }
      ctx.restore();
    }
    function front(ctx, w, h, t, o, e, dark) {
      if (dark <= 0.002) return;
      { const V = e.fs.vis[P_PLAY]; if (V[0] < -EPS || V[1] > w + EPS || V[3] > h + EPS) { frontX(ctx, w, h, o, e, dark, V); return; } }   // (P8) a view past the frame
      if (!e.veil) e.veil = layer(w, h, e.dpr);
      const V = e.veil.g;
      V.setTransform(1, 0, 0, 1, 0, 0); V.clearRect(0, 0, e.veil.c.width, e.veil.c.height); V.setTransform(e.dpr, 0, 0, e.dpr, 0, 0);
      const vg = V.createLinearGradient(0, h * 0.3, 0, h * 0.62);
      vg.addColorStop(0, 'rgba(3,4,14,0)'); vg.addColorStop(1, 'rgba(3,4,14,' + (0.62 * dark).toFixed(3) + ')');
      V.fillStyle = vg; V.fillRect(0, 0, w, h);
      V.globalCompositeOperation = 'destination-out';
      if (o.lights) for (const L of o.lights) {
        const bx = L.x + L.face * L.r * 3.1, by = L.y + L.r * 0.35;
        V.save(); V.translate(bx, by); V.scale(1, 0.42);
        const gr = V.createRadialGradient(0, 0, 0, 0, 0, L.r * 3.6);
        gr.addColorStop(0, 'rgba(0,0,0,0.9)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
        V.fillStyle = gr; V.fillRect(-L.r * 3.6, -L.r * 3.6, L.r * 7.2, L.r * 7.2); V.restore();
      }
      V.globalCompositeOperation = 'source-over';
      ctx.drawImage(e.veil.c, 0, 0, w, h);
    }

    // ---- THE EXTENSION (task P8; spec 3.7, arena-design-r3 section 1). Past each seam the temple's lower courts run on
    // to its outer gate in the jungle: the play plane's paving and foundation blocks on the approved grids; the
    // colonnade plane (k 0.5) carries the frieze wall on behind the play area, more columns (some broken) and, near each
    // world end, the temple's outer gate standing among jungle trees with a seated guardian either side of it (their
    // heads and halos live 3-D meshes, as the frame's); the far planes carry the canopies on (the approved crowns that
    // cross a seam replayed, new ones by a hash of their cell), the near one with its lianas and mist; the sky carries
    // its bands and stars on, its night drawn live. Live grades that cover the frame (the steel of eclipse light, the
    // indigo above, the umbra, the mist) cover the whole view; the umbra comes in from the world's right end before it
    // reaches the frame and runs on to the left end after it, and goes back off the same way. The Totality veil covers
    // the whole view, and a headlight cuts it wherever its tank stands (frontX). An event in an extension is answered
    // on the colonnade plane behind its lane (laneK): an impact sends the frieze's gold pulse out from the lane, a
    // downed Sentinel lights the nearest column's glyphs, a volley turns the halo of the guardian nearest it and a weak
    // spot beats in that guardian's chest; in the frame the approved anchors answer, unchanged.
    const P_COL = 4, P_PLAY = 5, COL_K = 0.5, XG_H = 0.3;
    // where on a plane of camera depth k an event at play x01 q is seen from its own lane: from the camera centred on it
    // at z 1, held inside the world for a frame-wide view (WB_GEOM.clampCam's rule)
    const laneK = (q, k) => q - (clamp(q, WX0 + 0.5, WX1 - 0.5) - 0.5) * (1 - k);
    const xOut = (R) => R.x01 < 0 || R.x01 > 1;                           // an event in an extension
    // the colonnade plane's extension (plane x01, the left side; the right mirrors it about 0.5): columns [x01, height,
    // broken], the two guardians flanking the gate, the gate and the jungle trees round it; the frieze runs along both
    // whole extensions
    const XCOLS = [[-0.015, 0.14, 1], [-0.13, 0.2, 0], [-0.24, 0.1, 1], [-0.35, 0.2, 0], [-0.765, 0.12, 1]];
    const XGUARD = [-0.435, -0.685], GATE = -0.56, XTREES = [-0.63, -0.75, -0.87];   // a guardian either side of the gate
    const G_OW = 0.055, G_PW = 0.07, G_TOP = 0.34;                       // the gate: half its passage, a pylon's width, its height (of h)
    const FZ = [[WX0, 0.3], [0.7, WX1]];
    const mir = (x, side) => (side < 0 ? x : 1 - x);
    const SKY_NP = SKY_N.map(preNight);
    const EXT_ANCHORS = Object.freeze([Object.freeze(['impact', 'the frieze behind each lane: its gold pulse runs out from the lane'])].concat(
      [-1, 1].flatMap((sd) => XCOLS.map(([x]) => Object.freeze(['minion', mir(x, sd)]))), [Object.freeze(['minion', 'the gate pylons\' glyph bands'])],
      [-1, 1].flatMap((sd) => XGUARD.map((x) => Object.freeze(['volley', mir(x, sd)]))),
      [-1, 1].flatMap((sd) => XGUARD.map((x) => Object.freeze(['weak', mir(x, sd)])))));
    // the widened ground and floor (frame px) tabulated every 2 px over [x0, x1] from an even x, read linearly (a tile's
    // bake reads them thousands of times; held at the table's ends beyond)
    function tabX(A, w, h, x0, x1) {
      const s = Math.floor(x0 / 2) * 2, n = Math.ceil((x1 - s) / 2), TG = new Float64Array(n + 1), TF = new Float64Array(n + 1);
      for (let k = 0; k <= n; k++) { const x = (s + 2 * k) / w; TG[k] = A.ground(x) * h; TF[k] = A.floor(x) * h; }
      const rd = (T) => (x) => { const f = (x - s) / 2, i = f <= 0 ? 0 : f >= n ? n - 1 : Math.floor(f), q = Math.min(1, Math.max(0, f - i)); return T[i] + (T[i + 1] - T[i]) * q; };
      return [rd(TG), rd(TF)];
    }
    // hazeAtop over a tile's span [xa, xb] (frame px) instead of the frame's
    function hazeSpan(g, xa, xb, y0, y1, col, a0, a1) {
      g.save(); g.globalCompositeOperation = 'source-atop';
      const gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, rgba(col, a0)); gr.addColorStop(1, rgba(col, a1));
      g.fillStyle = gr; g.fillRect(xa - 4, y0, xb - xa + 8, y1 - y0); g.restore();
    }
    // made once per cache as it is built (def.prepare): the extension's live anchors on the colonnade plane (plane px:
    // the guardians' glyphs, heads and dapples, the columns' glyph bands and dapples, the gate's sun emblem), the
    // approved canopies' crowns and the near canopy's lianas that cross a seam, the approved soil's marks that cross
    // one, and the widened ground and floor tables (the arena's own object, A, is WB_ARENAS.eclipse by then)
    function prepare(e, w, h) {
      const gx = e.gx = { glyphs: [], heads: [], dapples: [], cols: [] };
      for (const sd of [-1, 1]) {
        for (const [x, hh, broken] of XCOLS) colMeta(w, h, mir(x, sd), hh, broken, gx);
        for (const x of XGUARD) { const c = mir(x, sd); statueMeta(c * w, GX(c) * h + h * 0.012, h * XG_H, sd > 0, gx); }
        { const c = mir(GATE, sd), gy = GX(c) * h, top = gy - G_TOP * h;
          gx.glyphs.push([c * w, top - h * 0.025, h * 0.02]);
          for (const p of [-1, 1]) gx.cols.push([c * w + p * (G_OW + G_PW / 2) * h, top + h * 0.05, gy - h * 0.06]); }   // the pylons' glyph bands answer as the columns' do
      }
      const cross = (x0, x1) => x0 < 0 || x1 > w;
      e.canX = CAN.map((C) => { const P = canopyPlan(w, h * C.y, h * C.amp, h * C.rad, C.seed, C.step); return { crowns: P.crowns.filter((c) => cross(c[0] - c[2], c[0] + c[2])), trunks: P.trunks.filter((T) => cross(T[0], T[0] + T[2])) }; });
      { const r = rng(44); e.lianX = []; for (let i = 0; i < 18; i++) { const L = [r() * w, h * (0.58 + r() * 0.06), 0]; L[2] = h * (0.04 + r() * 0.07); if (cross(L[0] - h * 0.006, L[0] + h * 0.012)) e.lianX.push(L); } }
      { // soil()'s own sequence: 20 sigils, 16 roots, 70 ferns (the slots and the centre skipped)
        const r = rng(23), sig = [], roots = [], ferns = [];
        for (let i = 0; i < 20; i++) { const x = r() * w; if (cross(x - h * 0.009, x + h * 0.009)) sig.push(x); }
        for (let i = 0; i < 16; i++) { const x = r() * w, x1 = x + h * (0.008 + r() * 0.024); if (cross(x - 1, Math.max(x1, x + h * 0.016) + 1)) roots.push([x, x1]); }
        for (let i = 0; i < 70; i++) {
          const x01 = r(); if (standX(eclipse).some((s) => Math.abs(s - x01) < 0.025) || Math.abs(x01 - 0.5) < 0.13) continue;   // (Plan C, edit b)
          const x = x01 * w, f = h * (0.005 + r() * 0.006), col = r() < 0.5 ? '#5e9e4f' : '#3f7a44'; if (cross(x - f, x + f)) ferns.push([x, f, col]);
        }
        e.soilX = { sig, roots, ferns };
      }
      const A = window.WB_ARENAS && window.WB_ARENAS.eclipse; if (A) e.eclT = tabX(A, w, h, WX0 * w - 48, WX1 * w + 48);
    }

    // -- the tiles. The sky: the approved bands, and stars by a hash of their cell as dense as the frame's 40 (its night,
    // which changes with o.dark, is drawn live: skyNightX)
    const DAY_STAR = ['#f0eaff', '#ffe6c8', '#d8e0ff'], NIGHT_STAR = ['#f6f8ff', '#fff3e0', '#eef2ff'];
    function starsX(g, w, h, xa, xb, p, cols, a0, a1, big) {
      const G = h * 0.05, i0 = Math.floor(xa / G) - 1, i1 = Math.ceil(xb / G), j1 = Math.floor(h * 0.55 / G);
      for (let j = 0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const r = hash(i * 17.137 + j * 91.73 + 0.5); if (r >= p) continue;
        const x = (i + hash(r * 811.3 + 1.7)) * G, y = (j + hash(r * 613.9 + 4.1)) * G;
        if (y >= h * 0.55 || (x >= -2 && x <= w + 2) || x < xa || x > xb) continue;
        g.globalAlpha = a0 + a1 * hash(r * 421.7 + 9.3); g.fillStyle = cols[Math.floor(hash(r * 97.1 + 2.2) * 3) % 3];
        const s = big && hash(r * 53.3 + 7.7) < 0.08 ? 2 : big ? 1.4 : 1; g.fillRect(x, y, s, s);
      }
      g.globalAlpha = 1;
    }
    function extSky(g, w, h, a, b) {
      const xa = a * w, xb = b * w, bh = h * 0.7 / SKY_D.length;
      for (let i = 0; i < SKY_D.length; i++) { g.fillStyle = SKY_D[i]; g.fillRect(xa, Math.floor(i * bh), xb - xa, Math.ceil(bh) + 1); }
      g.fillStyle = SKY_D[SKY_D.length - 1]; g.fillRect(xa, Math.floor(h * 0.7), xb - xa, h * 0.3 + 1);
      starsX(g, w, h, xa, xb, 40 * 0.0025 * h / (w * 0.55), DAY_STAR, 0.15, 0.5, false);
    }
    // the night sky past the frame, live (drawn first in the sky's live layer, so the horizon glow lies over it as over the
    // frame's night bitmap): the approved night bands and as many stars as the frame's, at the night's own alpha
    function skyNightX(ctx, w, h, e, dark) {
      const V = e.fs.vis[0], bh = h * 0.7 / SKY_NP.length, p = Math.min(420, Math.round(w * h / 1700)) * 0.0025 * h / (w * 0.55);
      for (const [xa, xb] of [[Math.max(V[0], WX0 * w) - 1, 0], [w, Math.min(V[1], WX1 * w) + 1]]) {
        if (!(xb - xa > 1)) continue;
        ctx.globalAlpha = dark;
        for (let i = 0; i < SKY_NP.length; i++) { ctx.fillStyle = SKY_NP[i]; ctx.fillRect(xa, Math.floor(i * bh), xb - xa, Math.ceil(bh) + 1); }
        ctx.fillStyle = SKY_NP[SKY_NP.length - 1]; ctx.fillRect(xa, Math.floor(h * 0.7), xb - xa, h * 0.72 - Math.floor(h * 0.7));
        ctx.globalAlpha = 1;
        starsX(ctx, w, h, xa, xb, p, NIGHT_STAR, 0.6 * dark, 0.4 * dark, true);
      }
    }
    // a canopy carried on: its base, the approved crowns and trunks that cross a seam (P: e.canX), and past them one
    // crown per cell of the canopy's mean step, placed and sized by hashes of the cell, a tree standing above the rest as
    // often as the approved rule makes one (0.14), never reaching into the frame
    const TREE3 = [[-0.55, 0.15, 0.62], [0.55, 0.1, 0.66], [0, -0.25, 0.8]];
    function canopyX(g, w, h, xa, xb, C, P) {
      const yB = h * C.y, amp = h * C.amp, rad = h * C.rad, st = rad * C.step * 0.9, s0 = C.seed * 13.7, list = [];
      g.fillStyle = C.col; g.fillRect(xa, yB, xb - xa, h + 2 - yB);        // 2 px past the band: its bottom row opaque at any size
      for (const T of P.trunks) if (T[0] + T[2] > xa && T[0] < xb) g.fillRect(T[0], T[1], T[2], T[3]);
      for (const c of P.crowns) if (c[0] + c[2] > xa - 1 && c[0] - c[2] < xb + 1) list.push(c);
      const out = (x0, x1) => x1 < -0.5 || x0 > w + 0.5;
      for (let j = Math.floor((xa - 3 * rad) / st); j <= Math.ceil((xb + 3 * rad) / st); j++) {
        const x = (j + 0.25 + 0.5 * hash(j * 1.731 + s0)) * st, rr = rad * (0.6 + 0.7 * hash(j * 2.917 + s0)), y = yB - amp * hash(j * 4.13 + s0);
        if (!out(x - rr, x + rr)) continue;
        if (hash(j * 6.37 + s0) < 0.14) {
          const th = rad * (1.6 + 1.4 * hash(j * 8.11 + s0)), tx = x + (hash(j * 9.73 + s0) - 0.5) * rad;
          if (!out(tx - rad * 0.55 - rad * 0.66, tx + rad * 0.55 + rad * 0.66)) { list.push([x, y, rr]); continue; }
          g.fillRect(tx - rad * 0.07, y - th, rad * 0.14, th);
          list.push([x, y, rr]); for (const [dx, dy, k] of TREE3) list.push([tx + dx * rad, y - th + dy * rad, rad * k]);
        } else list.push([x, y, rr]);
      }
      for (const [x, y, rr] of list) disc(g, x, y, rr);
      g.fillStyle = C.lit; for (const [x, y, rr] of list) { g.beginPath(); g.arc(x, y, rr, Math.PI * 1.08, Math.PI * 1.62); g.arc(x + rr * 0.12, y + rr * 0.1, rr * 0.92, Math.PI * 1.62, Math.PI * 1.08, true); g.fill(); }
    }
    function extFar(g, w, h, a, b, e) { const xa = a * w, xb = b * w; canopyX(g, w, h, xa, xb, CAN[0], e.canX[0]); hazeSpan(g, xa, xb, h * 0.22, h * 0.66, '#7e4b4f', 0.38, 0.26); }
    function extRavine(g, w, h, a, b, e) { const xa = a * w, xb = b * w; canopyX(g, w, h, xa, xb, CAN[1], e.canX[1]); hazeSpan(g, xa, xb, h * 0.5, h * 0.75, '#5a4048', 0.3, 0.16); }
    function extNear(g, w, h, a, b, e) {
      const xa = a * w, xb = b * w;
      canopyX(g, w, h, xa, xb, CAN[2], e.canX[2]);
      // the lianas, as many as the frame's 18 (the approved ones that cross a seam, then one a cell past them)
      const L = e.lianX.slice(), cl = w / 18;
      for (let j = Math.floor(xa / cl) - 1; j <= Math.ceil(xb / cl); j++) { const x = (j + hash(j * 3.37 + 0.71)) * cl; if (x + h * 0.012 < -0.5 || x - h * 0.006 > w + 0.5) L.push([x, h * (0.58 + 0.06 * hash(j * 5.11 + 0.3)), h * (0.04 + 0.07 * hash(j * 7.43 + 0.9))]); }
      g.strokeStyle = '#0f2620'; g.lineWidth = Math.max(1, h * 0.0035);
      for (const [x, y0, Ln] of L) { if (x + h * 0.012 < xa || x - h * 0.006 > xb) continue; g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(x + h * 0.01, y0 + Ln * 0.6, x - h * 0.004, y0 + Ln); g.stroke(); }
      hazeSpan(g, xa, xb, h * 0.62, h * 0.74, '#7e5a50', 0, 0.28);
      hazeSpan(g, xa, xb, h * 0.3, h * 0.72, '#6a4a48', 0.18, 0.08);
    }
    // the colonnade carried on: jungle trees behind the wall near the gate, the frieze wall on the approved grids,
    // the columns, the gate, the plane's haze, then the guardians (unhazed, as the frame's)
    function extColonnade(g, w, h, a, b) {
      const xa = a * w, xb = b * w, S = { glyphs: [], heads: [], dapples: [], cols: [] }, near = (c, r) => c + r > xa && c - r < xb;
      for (const sd of [-1, 1]) XTREES.forEach((x, i) => { const c = mir(x, sd) * w; if (near(c, h * 0.2)) treeArt(g, w, h, c, sd, i); });
      friezeX(g, w, h, xa, xb);
      for (const sd of [-1, 1]) for (const [x, hh, broken] of XCOLS) { const c = mir(x, sd); if (near(c * w, h * 0.03)) column(g, w, h, c, hh, broken, S); }
      for (const sd of [-1, 1]) { const c = mir(GATE, sd) * w; if (near(c, h * 0.16)) gateArt(g, w, h, c); }
      hazeSpan(g, xa, xb, h * 0.45, h * 0.8, '#6a4a48', 0.28, 0.12);
      for (const sd of [-1, 1]) for (const x of XGUARD) { const c = mir(x, sd); if (near(c * w, h * 0.16)) statue(g, c * w, GX(c) * h + h * 0.012, h * XG_H, sd > 0, S); }
    }
    // the frieze wall past the frame, on the approved 3 px grid of its segment (from x01 0 on the left, 0.7 on the
    // right), its joints on their 0.034 h grid: the wall, its cap, the joints and the gold inlay
    function friezeX(g, w, h, xa, xb) {
      const top = (x) => GX(x / w) * h - h * 0.034;
      for (const [X0, lo, hi] of [[0, xa, Math.min(xb, 2)], [0.7 * w, Math.max(xa, w - 2), xb]]) {
        if (!(hi > lo)) continue;
        const a = X0 + Math.floor((lo - X0) / 3) * 3, n = Math.ceil((hi - a) / 3);
        g.fillStyle = '#5a5548'; g.beginPath(); g.moveTo(a, h); for (let k = 0; k <= n; k++) g.lineTo(a + 3 * k, top(a + 3 * k)); g.lineTo(a + 3 * n, h); g.closePath(); g.fill();
        g.fillStyle = '#857e6c'; for (let k = 0; k < n; k++) { const x = a + 3 * k; g.fillRect(x, top(x), 3, Math.max(1, h * 0.004)); }
        g.strokeStyle = '#3e3a30'; g.lineWidth = 1; g.beginPath();
        const J = h * 0.034, j0 = X0 + h * 0.02; for (let k = Math.floor((lo - j0) / J) - 1; j0 + k * J <= hi; k++) { const x = j0 + k * J; if (x < lo - 1) continue; const y = top(x); g.moveTo(x, y + h * 0.008); g.lineTo(x, y + h * 0.026); }
        g.stroke();
        g.strokeStyle = '#b4893a'; g.lineWidth = Math.max(1, h * 0.0024); g.beginPath();
        for (let k = 0; k <= n; k++) { const x = a + 3 * k, y = top(x) + h * 0.015; k ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
    }
    // the temple's outer gate: two battered pylons of the colonnade's stone with gold glyph bands, a lintel with the
    // sun's emblem (its glow is live: gx.glyphs), corbelled steps over a dark passage that opens down to the frieze
    // wall's top, moss and lianas; the light from the upper left
    function gateArt(g, w, h, cx) {
      const gy = GX(cx / w) * h, base = gy + h * 0.05, top = gy - h * G_TOP, ow = h * G_OW, pw = h * G_PW, bat = h * 0.01, wall = gy - h * 0.034;
      const rg = g.createLinearGradient(0, top, 0, wall); rg.addColorStop(0, '#16141c'); rg.addColorStop(1, '#2a2630');
      g.fillStyle = rg; g.fillRect(cx - ow, top, ow * 2, wall - top);
      for (const sd of [-1, 1]) {
        const xi = cx + sd * ow, xo = cx + sd * (ow + pw);
        const pg = g.createLinearGradient(Math.min(xi, xo), 0, Math.max(xi, xo), 0);
        pg.addColorStop(0, '#a59f8c'); pg.addColorStop(0.4, '#8a8474'); pg.addColorStop(1, '#5a5548');
        g.fillStyle = pg; poly(g, [xi, top, xo - sd * bat, top, xo, base, xi, base]);
        g.fillStyle = 'rgba(40,36,30,0.3)'; for (let y = top + h * 0.022, k = 0; y < base; y += h * 0.022, k++) {
          g.fillRect(Math.min(xi, xo), y, pw, 1);
          const jx = xi + sd * pw * (k % 2 ? 0.35 : 0.7); g.fillRect(jx, y - h * 0.022, 1, h * 0.022);
        }
        g.strokeStyle = '#a07a30'; g.lineWidth = 1; g.beginPath();
        const gxp = xi + sd * pw * 0.5; for (let y = top + h * 0.05; y < gy - h * 0.06; y += h * 0.016) { g.moveTo(gxp - h * 0.006, y); g.lineTo(gxp + h * 0.006, y); g.moveTo(gxp, y - h * 0.004); g.lineTo(gxp, y + h * 0.004); }
        g.stroke();
        g.fillStyle = sd < 0 ? '#3f6b45' : '#55874f'; g.beginPath(); g.ellipse(xo - sd * pw * 0.3, top + h * 0.012, pw * 0.35, h * 0.008, 0, 0, TAU); g.fill();
      }
      const lx = ow + pw + h * 0.012;
      g.fillStyle = '#8a8474'; g.fillRect(cx - lx, top - h * 0.05, lx * 2, h * 0.05);
      g.fillStyle = '#a59f8c'; g.fillRect(cx - lx, top - h * 0.05, lx * 2, h * 0.012);
      g.fillStyle = '#b5ae98'; g.fillRect(cx - lx - h * 0.006, top - h * 0.062, lx * 2 + h * 0.012, h * 0.012);
      g.fillStyle = '#625d50'; g.fillRect(cx - lx, top - h * 0.004, lx * 2, h * 0.004);
      g.fillStyle = '#4a463c'; g.fillRect(cx - ow, top, ow * 2, h * 0.012); g.fillRect(cx - ow * 0.78, top + h * 0.012, ow * 1.56, h * 0.01);
      const ey = top - h * 0.025, q = h * 0.011;                            // the emblem: the eclipsed sun, rayed
      g.strokeStyle = '#d9a53f'; g.lineWidth = Math.max(1, h * 0.0022);
      g.beginPath(); g.arc(cx, ey, q, 0, TAU); g.stroke();
      g.beginPath(); for (let k = 0; k < 8; k++) { const an = k / 8 * TAU; g.moveTo(cx + Math.cos(an) * q * 1.35, ey + Math.sin(an) * q * 1.35); g.lineTo(cx + Math.cos(an) * q * 1.75, ey + Math.sin(an) * q * 1.75); } g.stroke();
      g.fillStyle = '#2f2c36'; disc(g, cx + q * 0.25, ey - q * 0.1, q * 0.78);
      g.strokeStyle = '#b4893a'; g.lineWidth = Math.max(1, h * 0.0024); g.beginPath(); g.moveTo(cx - lx + h * 0.01, top - h * 0.034); g.lineTo(cx - q * 2.2, top - h * 0.034); g.moveTo(cx + q * 2.2, top - h * 0.034); g.lineTo(cx + lx - h * 0.01, top - h * 0.034); g.stroke();
      g.fillStyle = '#3f6b45'; g.beginPath(); g.ellipse(cx - lx * 0.6, top - h * 0.062, lx * 0.3, h * 0.009, 0, 0, TAU); g.fill();
      g.fillStyle = '#55874f'; g.beginPath(); g.ellipse(cx + lx * 0.55, top - h * 0.061, lx * 0.22, h * 0.007, 0, 0, TAU); g.fill();
      g.strokeStyle = '#2f5a36'; g.lineWidth = Math.max(1, h * 0.003);
      for (const [dx, L] of [[-0.8, 0.09], [-0.35, 0.05], [0.45, 0.12], [0.85, 0.07]]) { const x = cx + dx * lx, y = top - h * 0.004; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + h * 0.012, y + h * L * 0.6, x - h * 0.004, y + h * L); g.stroke(); }
    }
    // a jungle tree on the colonnade plane, behind the wall near the gate: buttress roots, a strangler fig's roots round
    // its trunk, a crown of leaf masses lit from the upper left, lianas; shaped by its own rng (side and index)
    function treeArt(g, w, h, cx, sd, i) {
      const r = rng(5101 + i * 17 + (sd > 0 ? 7 : 0)), gy = GX(cx / w) * h, base = gy + h * 0.05, th = h * (0.36 + 0.08 * r()), tw = h * (0.022 + 0.01 * r()), top = gy - th;
      g.fillStyle = '#2e2c26';
      poly(g, [cx - tw * 2.4, base, cx - tw * 0.5, gy - h * 0.07, cx + tw * 0.5, gy - h * 0.07, cx + tw * 2.4, base]);
      poly(g, [cx - tw * 0.5, base, cx - tw * 0.3, top, cx + tw * 0.3, top, cx + tw * 0.5, base]);
      g.fillStyle = '#4a473b'; poly(g, [cx - tw * 0.5, base, cx - tw * 0.3, top, cx - tw * 0.08, top, cx - tw * 0.18, base]);
      g.strokeStyle = '#3c3a30'; g.lineWidth = Math.max(1, h * 0.003); g.beginPath();
      for (let k = 0; k < 3; k++) { const y0 = top + th * (0.15 + 0.25 * k + 0.1 * r()); g.moveTo(cx - tw * 0.5, y0); g.quadraticCurveTo(cx, y0 + th * 0.05, cx + tw * 0.5, y0 - th * 0.06); }
      g.stroke();
      const crowns = []; for (let k = 0; k < 9; k++) crowns.push([cx + (r() - 0.5) * h * 0.22, top + (r() - 0.65) * h * 0.08, h * (0.035 + r() * 0.03)]);
      g.fillStyle = '#15332b'; for (const [x, y, rr] of crowns) disc(g, x, y, rr);
      g.fillStyle = '#20493a'; for (const [x, y, rr] of crowns) { g.beginPath(); g.arc(x, y, rr, Math.PI * 1.08, Math.PI * 1.62); g.arc(x + rr * 0.12, y + rr * 0.1, rr * 0.92, Math.PI * 1.62, Math.PI * 1.08, true); g.fill(); }
      g.strokeStyle = '#183428'; g.lineWidth = Math.max(1, h * 0.003);
      for (let k = 0; k < 4; k++) { const x = cx + (r() - 0.5) * h * 0.18, y = top + h * 0.02, L = h * (0.08 + r() * 0.12); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + h * 0.012, y + L * 0.6, x - h * 0.005, y + L); g.stroke(); }
    }
    // -- the play terrain past the frame (def.ext.paintPlay): soil() and floorArt() carried over the widened ground and
    // floor. The approved marks that cross a seam (e.soilX) are replayed; past them the sigils and roots keep the frame's
    // density (20 and 16 a frame width), one a cell, placed by hashes of the cell; the ticks and the foundation blocks keep
    // the frame's own grids and colour cycles
    function extPlay(g, w, h, a, b, e, A) {
      const xa = Math.floor(a * w / 2) * 2 - 2, xb = b * w + 2, out = (x0, x1) => x1 < 0 || x0 > w;
      const [G, FL] = e.eclT || tabX(A, w, h, xa - 24, xb + 24), solid = (x) => FL(x) + h * 0.004;
      g.save(); g.translate(xa, 0);
      strata(g, xb - xa, h, (x) => G(x + xa), (x) => solid(x + xa), [[h * 0.007, '#4f8b4c'], [h * 0.03, '#a39b82'], [h * 0.1, '#6c6656'], [Infinity, '#4a443b']], 2);
      g.restore();
      contour(g, w, G, solid, h * 0.018, '#7c745f', 1, xa, xb);
      for (const [sp, d0, d1, d2] of [[0.036, 0.007, 0.018, 0.029], [0.056, 0.029, 0.06, 0.09]]) {
        if (sp === 0.056) contour(g, w, G, solid, h * 0.06, '#55503f', 1, xa, xb);
        g.beginPath(); const S = h * sp;
        for (let k = Math.floor((xa - S) / S); k * S <= xb; k++) { const x = k * S; if (!out(x, x + S * 0.5)) continue; const s = G(x); g.moveTo(x, s + h * d0); g.lineTo(x, s + h * d1); g.moveTo(x + S * 0.5, s + h * d1); g.lineTo(x + S * 0.5, s + h * d2); }
        g.stroke();
      }
      const X = e.soilX, q = h * 0.0036;
      g.strokeStyle = '#d9a53f'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      const sig = (x) => { const s = G(x) + h * 0.018; g.moveTo(x + q, s); g.arc(x, s, q, 0, TAU); for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { g.moveTo(x + dx * q * 1.5, s + dy * q * 1.5); g.lineTo(x + dx * q * 2.2, s + dy * q * 2.2); } };
      for (const x of X.sig) if (x + h * 0.01 > xa && x - h * 0.01 < xb) sig(x);
      for (let j = Math.floor(xa / (w / 20)) - 1, cs = w / 20; j * cs <= xb; j++) { const x = (j + 0.1 + 0.8 * hash(j * 2.13 + 0.37)) * cs; if (out(x - h * 0.009, x + h * 0.009) && x > xa - h * 0.01 && x < xb + h * 0.01) sig(x); }
      g.stroke();
      g.strokeStyle = '#2a2420'; g.lineWidth = Math.max(1, h * 0.0035); g.beginPath();
      const root = (x, x1) => { const s = G(x) + h * 0.065; g.moveTo(x, s); g.quadraticCurveTo(x + h * 0.016, s + h * 0.016, x1, s + h * 0.032); };
      for (const [x, x1] of X.roots) if (x + h * 0.04 > xa && x - 2 < xb) root(x, x1);
      for (let j = Math.floor(xa / (w / 16)) - 1, cs = w / 16; j * cs <= xb; j++) { const x = (j + hash(j * 3.71 + 0.53)) * cs, x1 = x + h * (0.008 + 0.024 * hash(j * 5.93 + 0.17)); if (out(x - 1, Math.max(x1, x + h * 0.016) + 1) && x + h * 0.04 > xa && x - 2 < xb) root(x, x1); }
      g.stroke();
      // the ferns stand above the ground, which past the frame is the play plane's no-art zone (terrain only, task P3):
      // only the frame's own that cross a seam run on, so none is cut there
      const F = X.ferns.filter((f) => f[0] + f[1] > xa && f[0] - f[1] < xb);
      g.lineWidth = Math.max(1, h * 0.0025);
      for (const col of ['#5e9e4f', '#3f7a44']) {
        g.strokeStyle = col; g.beginPath();
        for (const [x, f, c] of F) { if (c !== col) continue; const s = G(x); for (const an of [-0.9, -0.4, 0, 0.4, 0.9]) { g.moveTo(x, s); g.quadraticCurveTo(x + Math.sin(an) * f * 0.6, s - f * 0.8, x + Math.sin(an) * f, s - f * Math.cos(an) * 0.7); } }
        g.stroke();
      }
      g.fillStyle = 'rgba(20,16,12,0.35)'; g.beginPath(); for (let x = xa; x < xb; x += 2) g.rect(x, FL(x) - h * 0.012, 2, h * 0.012); g.fill();
      // floorArt(): the temple's foundation blocks, row by row on the approved grid and colour cycle, the gold key glyph
      // on every third block of the top row, the floor's gold edge and its dark line
      bandFill(g, w, FL, () => h + 2, '#34303a', xa, xb, 2);
      g.save(); g.beginPath(); g.moveTo(xa, h + 2); for (let x = xa; x <= xb; x += 2) g.lineTo(x, FL(x)); g.lineTo(xb, h + 2); g.closePath(); g.clip();
      const bw = h * 0.056, bh = h * 0.036, md = (n) => ((n % 3) + 3) % 3, keys = [];
      for (let row = 0; row < 9; row++) {
        const off = -(row % 2) * bw * 0.5;
        for (let k = Math.floor((xa - off) / bw) - 1; off + k * bw < xb; k++) {
          const x = off + k * bw; if (x + bw < xa || (x >= 0 && x + bw <= w)) continue;
          const y0 = FL(x < w && x + bw > 0 ? clamp(x + bw / 2, 0, w) : x + bw / 2) + row * bh, m = md(k + row);
          g.fillStyle = m === 0 ? '#3b3642' : m === 1 ? '#312d38' : '#36323e'; g.fillRect(x + 1, y0 + 1, bw - 2, bh - 2);
          g.fillStyle = 'rgba(255,230,180,0.08)'; g.fillRect(x + 1, y0 + 1, bw - 2, Math.max(1, bh * 0.12));
          if (row === 0) keys.push(x + bw / 2, y0 + bh / 2, md(k) === 1 ? 1 : 0);
        }
      }
      g.lineWidth = Math.max(1, h * 0.0022);
      for (const gold of [1, 0]) {
        g.strokeStyle = gold ? '#c9973a' : '#24212a'; g.beginPath(); const qq = bh * 0.3;
        for (let i = 0; i < keys.length; i += 3) { if (keys[i + 2] !== gold) continue; const cx = keys[i], cy = keys[i + 1]; g.moveTo(cx - qq, cy + qq); g.lineTo(cx - qq, cy - qq); g.lineTo(cx + qq, cy - qq); g.lineTo(cx + qq, cy + qq * 0.4); g.lineTo(cx - qq * 0.4, cy + qq * 0.4); g.lineTo(cx - qq * 0.4, cy - qq * 0.35); g.lineTo(cx + qq * 0.35, cy - qq * 0.35); }
        g.stroke();
      }
      g.restore();
      g.strokeStyle = '#d9a53f'; g.lineWidth = Math.max(1.2, h * 0.003); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + 0.5) : g.moveTo(x, FL(x) + 0.5);
      g.stroke();
      g.strokeStyle = 'rgba(10,8,6,0.6)'; g.lineWidth = Math.max(1, h * 0.002); g.beginPath();
      for (let x = xa; x <= xb; x += 2) x > xa ? g.lineTo(x, FL(x) + h * 0.004) : g.moveTo(x, FL(x) + h * 0.004);
      g.stroke();
    }

    // -- the live parts past the frame
    // the guardian (the frame's two and the extension's four) nearest a point of the colonnade plane (px)
    function nearestHead(e, px) {
      let best = null, bd = Infinity;
      for (const L of [e.heads, e.gx.heads]) if (L) for (const H of L) { const d = Math.abs(H.x - px); if (d < bd) { bd = d; best = H; } }
      return best;
    }
    // the volley a guardian's halo answers: the frame's (V, both frame guardians) or the newest extension volley it is
    // the nearest guardian to
    function volleyFor(F, e, H, V, w) {
      let X = null;
      for (const R of F.reacts) if (R.kind === 'volley' && xOut(R) && nearestHead(e, laneK(R.x01, COL_K) * w) === H) X = R;
      return !X ? V : !V ? X : X.start >= V.start ? X : V;
    }
    // the extension's guardians' heads and halos, those in view (their eyes join F.eyes, their halos glow in the lit layer)
    function guardiansX(ctx, w, h, t, F, e) {
      const V = e.fs.vis[P_COL];
      for (const H of e.gx.heads) {
        H.haloNow = null;
        if (!e.fs.ext || H.x + 40 * H.u < V[0] || H.x - 40 * H.u > V[1]) continue;
        head(ctx, w, h, t, F, H, volleyFor(F, e, H, null, w));
      }
    }
    // the umbra over the whole view: the approved wall (gradient over 0.35 of the frame, then solid) at the approved edge
    // while that edge crosses the frame; before, the wall comes in from the world's right end (tau 0 to 0.33), after (at
    // totality, tau 1: the approved sweep is over once the phase-3 mood settles) it stands past the left end, the whole
    // view in shadow; the win takes it back off the same way (from the left end to the approved start in the first 0.5 s,
    // the approved sweep, then on past the right end). Reduced motion: the approved even shade, everywhere. The branch
    // tests tau itself: um, (tau - 0.33) / 0.67, is 0.9999999999999999 at tau 1 in floating point, never 1
    const U_FAR = (WX0 - 0.35 - 0.02), U_MAX = (1.05 - U_FAR) / 1.4;
    function umbraX(ctx, w, h, F, S, e) {
      const V = e.fs.vis[P_COL], X0 = V[0] - 1, X1 = V[1] + 1, Y0 = Math.min(-2, V[2] - 1), YH = h * 0.85 - 2 - Y0;
      const um = F.rd ? smooth(clamp01((S.tau - 0.33) / 0.67)) : clamp01((S.tau - 0.33) / 0.67);
      let edge = null, a = 0;
      if (S.third > 0) {
        const back = smooth(clamp01((F.end.age - 0.5) / 4));
        if (F.rd) a = 0.28 * um * (1 - back);
        else if (F.end.age < 0.5) edge = lerp(U_FAR * w, -0.35 * w, smooth(clamp01(F.end.age / 0.5)));
        else if (F.end.age <= 4.5) edge = lerp(-0.35 * w, w * 1.05, back);
        else edge = lerp(w * 1.05, (WX1 + 0.02) * w, smooth(clamp01((F.end.age - 4.5) / 4)));
      } else if (F.rd) a = um > 0.001 ? 0.28 * um : 0;
      else if (S.tau > 0) {
        const u = um <= 0 ? -(1 - clamp01(S.tau / 0.33)) : S.tau < 1 ? um : F.phase === 3 ? U_MAX : 1;
        edge = u < 0 ? lerp(w * 1.05, (WX1 + 0.02) * w, -u) : lerp(w * 1.05, -0.35 * w, u);
      }
      if (a > 0.001) { ctx.save(); ctx.globalAlpha = a; ctx.fillStyle = 'rgb(8,8,22)'; ctx.fillRect(X0, Y0, X1 - X0, YH); ctx.restore(); return; }
      if (edge == null) return;
      if (!e.umG) { const g = ctx.createLinearGradient(0, 0, w * 0.35, 0); g.addColorStop(0, 'rgba(8,8,22,0)'); g.addColorStop(1, 'rgba(8,8,22,1)'); e.umG = g; }
      ctx.save(); ctx.globalAlpha = 0.28;
      if (edge + w * 0.35 > X0 && edge < X1) { ctx.translate(edge, 0); ctx.fillStyle = e.umG; ctx.fillRect(0, Y0, w * 0.35, YH); ctx.translate(-edge, 0); }
      const s0 = Math.max(X0, edge + w * 0.35 - 1); if (X1 > s0) { ctx.fillStyle = 'rgb(8,8,22)'; ctx.fillRect(s0, Y0, X1 - s0, YH); }
      ctx.restore();
    }
    // the extension's events, answered on the colonnade plane behind their lanes (see the section's head)
    function reactX(ctx, w, h, F, e) {
      for (const R of F.reacts) {
        if (!xOut(R)) continue;
        const p = laneK(R.x01, COL_K), k = env(R, 0.4, 1);
        if (R.kind === 'impact') {
          const [x0, x1] = FZ[R.x01 < 0 ? 0 : 1], o0 = clamp(p, x0, x1);
          if (F.rd) { for (let x = x0 + 0.02 + Math.ceil((o0 - 0.15 - x0 - 0.02) / 0.04) * 0.04; x <= Math.min(x1 - 0.02, o0 + 0.15); x += 0.04) glow(ctx, x * w, GX(x) * h - h * 0.019, h * 0.02, '#ffc45a', 0.06 * k); continue; }
          for (const dir of [-1, 1]) { const x = o0 + dir * R.age * 0.1, edge = clamp01(Math.min(x - x0, x1 - x) / 0.03); if (edge <= 0) continue; glow(ctx, x * w, GX(x) * h - h * 0.019, h * 0.028, '#ffc45a', 0.075 * k * edge); }
        } else if (R.kind === 'minion') {
          let best = null, bd = Infinity;
          for (const L of [e.cols, e.gx.cols]) if (L) for (const c of L) { if (L === e.cols && !(Math.abs(c[0] / w - 0.5) > 0.15)) continue; const d = Math.abs(c[0] / w - p); if (d < bd) { bd = d; best = c; } }
          if (!best) continue;
          const [x, top, bot] = best;
          if (F.rd) glow(ctx, x, (top + bot) / 2, (bot - top) * 0.5, '#ffc45a', 0.06 * k);
          else glow(ctx, x, lerp(bot, top, clamp01(R.age / 1.4)), h * 0.022, '#ffc45a', 0.09 * k);
        }
      }
    }
    // the Totality veil over a view past the frame: the approved veil's gradient (by the play plane's row) over the whole
    // view, the headlights cut through it wherever their tanks stand, in one layer the size of the view (made when the
    // view's size changes, never per frame), drawn in the play plane's camera over exactly the view
    function frontX(ctx, w, h, o, e, dark, V) {
      const fs = e.fs, T = fs.T[P_PLAY], d = e.dpr, cw = Math.max(1, Math.ceil((fs.r - fs.l) * d)), ch = Math.max(1, Math.ceil((fs.b - fs.t) * d));
      // a view the frame's own size shares the frame's veil layer (both redraw all of it every frame), so a fight that
      // turns its camera holds one veil, not two
      let Lv;
      if (e.veil ? e.veil.c.width === cw && e.veil.c.height === ch : Math.round(w * d) === cw && Math.round(h * d) === ch) { if (!e.veil) e.veil = layer(w, h, d); Lv = e.veil; }
      else {
        if (!e.veilX || e.veilX.c.width !== cw || e.veilX.c.height !== ch) { const c = e.veilX ? e.veilX.c : document.createElement('canvas'); c.width = cw; c.height = ch; e.veilX = { c, g: c.getContext('2d') }; }
        Lv = e.veilX;
      }
      const G = Lv.g;
      if (!e.veilG) { const vg = G.createLinearGradient(0, h * 0.3, 0, h * 0.62); vg.addColorStop(0, 'rgba(3,4,14,0)'); vg.addColorStop(1, 'rgba(3,4,14,1)'); e.veilG = vg; }
      G.setTransform(1, 0, 0, 1, 0, 0); G.clearRect(0, 0, cw, ch);
      G.setTransform(d * T[0], 0, 0, d * T[0], d * (T[1] - fs.l), d * (T[2] - fs.t));
      G.globalAlpha = 0.62 * dark; G.fillStyle = e.veilG; G.fillRect(V[0] - 2, V[2] - 2, V[1] - V[0] + 4, V[3] - V[2] + 4); G.globalAlpha = 1;
      if (o.lights) {
        G.globalCompositeOperation = 'destination-out';
        const cut = sprite('veilcut', 128, 128, (g) => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(0,0,0,0.9)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
        for (const L of o.lights) {
          if (!L || !(isFinite(L.x) && isFinite(L.y) && L.r > 0)) continue;
          const bx = L.x + L.face * L.r * 3.1, by = L.y + L.r * 0.35, rx = L.r * 3.6, ry = rx * 0.42;
          if (bx + rx < V[0] || bx - rx > V[1] || by + ry < V[2] || by - ry > V[3]) continue;
          G.drawImage(cut, bx - rx, by - ry, rx * 2, ry * 2);
        }
        G.globalCompositeOperation = 'source-over';
      }
      ctx.drawImage(Lv.c, V[0], V[2], cw / d / T[0], ch / d / T[0]);
    }

    return makeArena({
      id: 'eclipse', name: 'Eclipse Temple', level: 5, word: 'NIGHTMARE', color: '#b46bff', boss: 'ECLIPSE WARDEN',
      mood: 'Jungle temple ruins under a deepening solar eclipse: seated stone guardians, a far step pyramid and gold glyphs in the stone.',
      twist: 'Totality. In the boss\'s final phase the sun goes out, the arena drops to near-night and tanks switch their headlights on.',
      twistTag: 'Totality darkness',
      floorName: 'Temple foundations', floorTag: 'Temple foundations',
      floorText: 'Craters break the moss, paving and earth, then stop at the great foundation blocks of the temple, sealed with gold.',
      signature: 'The living eclipse. The sky mirrors the Warden: the Moon covers more of the sun as the boss loses health (80% to 97% across phases 1 and 2), the light turns steely and pinhole crescents dapple the stone. Phase 3 is totality: Baily\'s beads and the diamond ring, the Moon\'s shadow racing in from the horizon, and the 3D corona unfurling.',
      reactions: 'Phase 2 brings the hornbills home, lights the guardians\' glyphs one by one and thickens the mist; bats circle at totality. Impacts send a gold pulse along the frieze, a weak spot makes the nearest guardian\'s chest glyph beat like a heart, a weak-spot volley turns both guardians\' halos a quarter turn, a downed Sentinel lights a column\'s glyphs. In the mega the guardians turn and bow to the Titan, eyes lit, as a gold channel opens from the eclipse.',
      slots: [0.05, 0.125, 0.245, 0.32, 0.68, 0.755, 0.875, 0.95], bossX: 0.5, gravity: GRAVITY,
      debris: ['#a39b82', '#6c6656', '#4f8b4c', '#d9a53f'], dust: 'rgba(140,130,110,0.32)',
      light: LIGHT, shadow: 'rgba(14,10,8,0.5)', demo: [0.185, 0.815, 0.4],
    }, {
      ground, floor, floorParams: FLOOR_P, night: NIGHT,
      ext: { ground: EXT_GROUND, anchors: EXT_ANCHORS, above: { top: '#03050d', stars: 0.8 }, bedrock: ['#2e2a34', '#28252e', '#221f28'], paintPlay: extPlay },
      planes: [
        { k: 0, box: [0, 0.72], paint: paintSky, paintNight: paintSkyNight, anim: animSky, lit: litSky, extPaint: extSky, extReach: true },
        { k: 0.07, box: [0.2, 1], paint: paintFar, anim: animFar, lit: litFar, extPaint: extFar, extReach: true },
        { k: 0.18, box: [0.4, 1], paint: paintRavine, extPaint: extRavine, extReach: true },
        { k: 0.28, box: [0.3, 1], paint: paintNear, anim: animNear, extPaint: extNear, extReach: true },
        { k: 0.5, box: [0.12, 1], paint: paintColonnade, anim: animColonnade, lit: litColonnade, extPaint: extColonnade, extReach: true },
      ],
      prepare, soil, floorArt, front, wall: ['#4a4436', '#a8a088', '#6c6656'], cap: 0.012, lightHi: '#ffe7b8', lightLo: '#2a2620', scorch: '#151210', behindK: 0.5,
      mood: (F) => { const c = F.phase === 3 ? 1 : coverOf(F.hp), el = smooth(clamp01((c - 0.88) / 0.1)); return { key: LIGHT, keyCol: mix('#ffd79a', '#b8c0d8', el), rimCol: '#ffc45a', amb: mix('#2a2620', '#141828', el) }; },
    });
  })();

  window.WB_ARENAS = Object.freeze({ lunar, geode, skyline, citadel, eclipse });
  window.WB_ARENA_ORDER = Object.freeze(['lunar', 'geode', 'skyline', 'citadel', 'eclipse']);
  window.WB_ARENA_CAM = Object.freeze({ clamp: camClamp, xf: camXf, apply: camApply, toWorld: camToWorld, Z_MIN });
  // QA only: the probe, the director and the approved HUD boxes; (P3) view(id), the last draw's clamped
  // camera and play-plane transform, and ext(id), the extension defaults its cache resolved (copies)
  Object.defineProperty(window, 'WB_ARENA_QA', { value: Object.freeze({ probe(list) { ARENA_PROBE = Array.isArray(list) ? list : null; }, direct, HUD,
    view: (id) => (QA_VIEW.has(id) ? JSON.parse(JSON.stringify(QA_VIEW.get(id))) : null), ext: (id) => (QA_EXT.has(id) ? JSON.parse(JSON.stringify(QA_EXT.get(id))) : null) }), enumerable: false });
})();
