// World Boss arena ground (spec 3.7, 5.4; Plan S, task S2).
//
// The ground every World Boss fight stands on, shared by the server and every
// client: each arena's walking surface and unbreakable floor across the whole
// 49,800-unit world, its gravity, Skyline Nine's roof gaps, the two player
// bands, the 50 lanes, the untouched heightmap, the one crater call, and the
// snapshot's encoding of dug ground. The server seats tanks, flies shells and
// digs craters on it; the client draws the same ground and digs the same
// craters, so a shell lands in the same place on every screen.
//
// Heights are fractions of the frame's height measured down from its top
// (y01), as the arena art uses them, and world y = y01 x WB_H: a larger y is
// lower on screen. A ground above 1 is no ground at all: a Skyline gap.
//
// Browser-safe (house rule 6): no Node builtins, no bare imports, no Buffer.

import { deform, TANK_HW } from '../game-core.js';
import { WB_W, WB_H, WB_FX, WB_FW, LANES, LANE_STEP } from './wb-const.js';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v) && !ArrayBuffer.isView(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- Frame fractions (5.4) ----------------------------------------------------
// The arena functions take x01, a fraction of the approved frame's width: 0 to
// 1 inside the frame (x 18,900 to 30,900), -1.575 at the world's left end and
// 2.575 at its right.
export function x01Of(x) { return (x - WB_FX) / WB_FW; }
export function xOf(x01) { return WB_FX + x01 * WB_FW; }

// ---- The approved frame: the preview's own functions --------------------------
// Everything from here to the extensions is the owner-approved preview's
// ground and floor (wb-preview/shared/arenas.js, approved set 3, SHA-1
// d90bbba8...), lifted line for line with the helpers they read. The art keeps
// its own copy and stays the one source (spec 3.7; Plan S R3, Plan P R7): the
// art never imports this file. Instead test/wb_ground.mjs holds these
// functions to samples of the preview's (test/fixtures/wb-ground-golden.json),
// and Plan C's C8 checks the two agree at every column, so a change to either
// copy alone turns a suite red. Change the ground in the art, then here, then
// re-sample the fixture with tools/worldboss/ground-golden.mjs; never here
// alone, or tanks would stand and craters dig on ground nobody sees.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const fract = (x) => x - Math.floor(x);
const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
const smooth = (t) => t * t * (3 - 2 * t);
function vnoise(x, seed) { const i = Math.floor(x), f = x - i; const a = hash(i + seed * 1013), b = hash(i + 1 + seed * 1013); return a + (b - a) * f * f * (3 - 2 * f); }
function fbm(x, seed, oct) { let s = 0, amp = 0.5, fr = 1, n = 0; for (let k = 0; k < (oct || 3); k++) { s += amp * vnoise(x * fr, seed + k * 7.3); n += amp; amp *= 0.5; fr *= 2.03; } return s / n; }
// 1 inside |x-c| < hw, easing to 0 over `ramp`.
function plateau(x, c, hw, ramp) { const d = Math.abs(x - c) - hw; return d <= 0 ? 1 : d >= ramp ? 0 : 1 - smooth(d / ramp); }
// a step up of `dy` (negative = higher) centred at x0 over width wd
const step = (x, x0, wd, dy) => dy * smooth(clamp01((x - x0) / wd + 0.5));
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

// 1. LUNAR RIM: the regolith plain, its side bowls and the boss's plateau, over basalt.
const lunar = (() => {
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
  return { ground, floor, floorParams: FLOOR_P, ext: { ground: EXT_GROUND } };
})();

// 2. CRYSTAL GEODE: the clear crystal floor and the scorpion's plateau, over solid quartz.
const geode = (() => {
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
  return { ground, floor, floorParams: FLOOR_P, ext: { ground: EXT_GROUND } };
})();

// 3. SKYLINE NINE: five roofs over steel decks, with four drops between them.
const skyline = (() => {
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
  return { ground, floor, roofs: ROOFS, floorParams: FLOOR_P, ext: { ground: EXT_GROUND } };
})();

// 4. SKY CITADEL: five islands joined by four arch bridges, sealed with foundation stone.
const citadel = (() => {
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
  return { ground, floor, floorParams: FLOOR_P, ext: { ground: EXT_GROUND } };
})();

// 5. ECLIPSE TEMPLE: the temple floor stepping up to the Warden's dais, over its foundations.
const eclipse = (() => {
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
  return { ground, floor, floorParams: FLOOR_P, ext: { ground: EXT_GROUND } };
})();

const APPROVED = { lunar, geode, skyline, citadel, eclipse };
const GRAVITY = { lunar: 0.42, geode: 1, skyline: 1, citadel: 1, eclipse: 1 };

// ---- The extensions (3.7) -----------------------------------------------------
// The owner approved the extensions' art at gate G1 (2026-11-12, Plan P's
// hand-off, wb-preview/shared/handoff.json). Each arena's extension ground and
// its floor rule (floorParams) are lifted above, line for line, from the
// hand-off's wb-ground.js (SHA-1 cd1a1ebf...; frozen as
// test/fixtures/wb-approved/wb-ground.js), which Plan P's tool cut verbatim from
// the approved arenas.js; widenGround below is that file's own, unchanged.
// Inside the frame the approved functions answer; outside, each arena's
// extension ground (level under every lane, spec 3.7) and a floor made by the
// arena's own makeFloor rule over it, eased into the approved floor over the
// 600 units next to each seam. test/wb_ground.mjs holds both, at every 1/1200
// of a frame width across the whole world, to the fixture sampled from the
// approved arenas.js (Plan C's C8), and test/wb_render.mjs holds every world
// column to the art the game draws, so neither copy can change alone.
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
const WIDE = {};
for (const id of Object.keys(APPROVED)) {
  const A = APPROVED[id];
  WIDE[id] = widenGround(A.ground, A.floor, A.ext, A.floorParams);
}

// An unknown arena id is a bug in the caller; it throws rather than standing
// tanks on ground that does not exist.
function arena(id, what) {
  if (!Object.prototype.hasOwnProperty.call(WIDE, id)) throw new RangeError(`arena-ground ${what}: unknown arena id ${String(id)}`);
  return WIDE[id];
}
function sideOf(side, what) {
  if (side !== -1 && side !== 1) throw new RangeError(`arena-ground ${what}: side is -1 (left) or 1 (right), not ${String(side)}`);
  return side;
}

export function groundY01(arenaId, x01) { return arena(arenaId, 'groundY01').ground(x01); }
export function floorY01(arenaId, x01) { return arena(arenaId, 'floorY01').floor(x01); }
export function gravityMul(arenaId) { arena(arenaId, 'gravityMul'); return GRAVITY[arenaId]; }

// ---- Skyline's roof gaps (5.4) ------------------------------------------------
// The approved frame's four drops between roofs, in world units: [the last
// column of the roof before, the first column of the roof after]. A point
// strictly between them has no roof under it. The extensions add none (3.7):
// the outer roofs carry on as one level deck.
const GAPS = { lunar: [], geode: [], skyline: [], citadel: [], eclipse: [] };
GAPS.skyline = skyline.roofs.slice(1).map((R, i) => [Math.round(xOf(skyline.roofs[i].b)), Math.round(xOf(R.a))]);
deepFreeze(GAPS);

export function inGap(arenaId, x) {
  arena(arenaId, 'inGap');
  for (const [a, b] of GAPS[arenaId]) if (x > a && x < b) return true;
  return false;
}

// ---- Lanes (5.4) ---------------------------------------------------------------
// 25 a side, numbered from the boss outward. Lanes 1-4 are the approved
// preview's slots inside the frame, which already miss the Lunar bowls, the
// Skyline gaps and the Citadel's bridge ramps; the Sky Citadel keeps its own,
// so its lanes 1 and 2 stand only 600 apart (the owner rules on that at the
// preview gate, and Plan C's C8 follows him). Lanes 5-25 stand in the
// extensions, every 900 units outward from lane 4, the approved slots' own
// spacing: on the left from 18,600 down to 600, on the right from 31,200 up
// to 49,200.
const STD = { left: [0.32, 0.245, 0.125, 0.05], right: [0.68, 0.755, 0.875, 0.95] };
const SLOTS = { lunar: STD, geode: STD, skyline: STD, citadel: { left: [0.31, 0.26, 0.12, 0.05], right: [0.69, 0.74, 0.88, 0.95] }, eclipse: STD };
const LANE_X = {};
for (const id of Object.keys(SLOTS)) {
  const side = (slots, dir) => {
    const xs = slots.map((s) => Math.round(xOf(s)));
    for (let n = 5; n <= LANES; n++) xs.push(xs[3] + dir * LANE_STEP * (n - 4));
    return xs;
  };
  LANE_X[id] = { [-1]: side(SLOTS[id].left, -1), [1]: side(SLOTS[id].right, 1) };
}
deepFreeze(LANE_X);

export function laneX(arenaId, side, lane) {
  arena(arenaId, 'laneX');
  sideOf(side, 'laneX');
  if (!Number.isInteger(lane) || lane < 1 || lane > LANES) throw new RangeError(`arena-ground laneX: lane is 1-${LANES}, not ${String(lane)}`);
  return LANE_X[arenaId][side][lane - 1];
}

// ---- Player bands (5.4) --------------------------------------------------------
// Where a tank's centre may stand: from 360 inside the world's end (3.7: a
// tank stops 360 units inside it) to the approved band's inner end at x01
// 0.335, so the boss stage between the bands is closed to tanks. On Skyline
// Nine a tank's centre also keeps half a tank's width (TANK_HW) inside every
// roof edge, so no hull ever hangs over a drop: a drop inside a band becomes
// one of its gaps, the open span a centre may not enter, and a drop beside the
// boss stage pulls the band's inner end in to the roof edge less TANK_HW.
const END_PAD = 360;
const INNER = Math.round(xOf(0.335));       // 22,920
const BANDS = {};
for (const id of Object.keys(WIDE)) {
  const keepOut = GAPS[id].map(([a, b]) => [a - TANK_HW, b + TANK_HW]);
  const make = (x0, x1) => {
    const gaps = [];
    for (const [fa, fb] of keepOut) {
      if (fb <= x0 || fa >= x1) continue;      // clear of this band
      if (fa < x0) x0 = fb;                    // over its outer end
      else if (fb > x1) x1 = fa;               // over its inner end
      else gaps.push([fa, fb]);                // inside it
    }
    return { x0, x1, gaps };
  };
  BANDS[id] = { [-1]: make(END_PAD, INNER), [1]: make(WB_W - INNER, WB_W - END_PAD) };
}
deepFreeze(BANDS);

export function band(arenaId, side) {
  arena(arenaId, 'band');
  return BANDS[arenaId][sideOf(side, 'band')];
}

// ---- The untouched heightmap (5.4) ---------------------------------------------
// One column per world unit, as the main game's terrain: terrain[x] is the
// surface's y and guard[x] the unbreakable floor's, the per-column cap
// game-core's deform already honours, so a crater stops at the floor. A
// Skyline gap column is set 2,000 units below the deeper of the two roofs'
// floors beside it, with its guard at the same height: no ground a shell
// could land on, and nothing a crater can dig. The interceptor ends a shell
// the moment it is inside a gap (5.7), so nothing ever lands there.
//
// Built once per arena and cached, because every arena of an event and every
// test arena starts from it. The cache is shared, so callers copy before they
// dig (Int16Array.from(terrain)) and never write to it.
const GAP_DROP = 2000;
const BASE = new Map();

export function baseTerrain(arenaId) {
  const A = arena(arenaId, 'baseTerrain');
  const cached = BASE.get(arenaId);
  if (cached) return cached;
  const terrain = new Int16Array(WB_W + 1), guard = new Int16Array(WB_W + 1);
  for (let x = 0; x <= WB_W; x++) {
    const x01 = x01Of(x);
    terrain[x] = Math.round(A.ground(x01) * WB_H);
    guard[x] = Math.round(A.floor(x01) * WB_H);
  }
  for (const [a, b] of GAPS[arenaId]) {
    const v = Math.round(Math.max(A.floor(x01Of(a)), A.floor(x01Of(b))) * WB_H) + GAP_DROP;
    for (let x = a + 1; x < b; x++) { terrain[x] = v; guard[x] = v; }
  }
  const base = Object.freeze({ terrain, guard });
  BASE.set(arenaId, base);
  return base;
}

// ---- Craters (5.7) -------------------------------------------------------------
// The one crater call. The server digs a shell's crater when it arrives, and
// every client digs the same crater from the impact frame, with this same
// call, so the ground stays identical everywhere. crater is the impact
// frame's [x, y, r, mode], the dig already folded into y. deform's own floor
// is the lava top in the other modes; the World Boss has no lava, and the
// per-column guard is its real floor, so that clamp is set far below anything
// the guard allows.
//
// Returns the span of columns the crater may have changed, the bowl and its
// ejecta rim (half a radius further out) clipped to the world: every column
// outside it is untouched, so a client redraws only that span.
export function digCrater(terrain, guard, crater) {
  const [x, y, r, mode] = crater;
  deform(terrain, x, y, r, mode, null, { floor: WB_H + 10000, guard });
  const reach = mode === 'dirt' ? r : r * 1.5;
  return { x0: Math.max(0, Math.floor(x - reach)), x1: Math.min(terrain.length - 1, Math.ceil(x + reach)) };
}

// ---- Dug ground in a snapshot (5.9, 5.10) ---------------------------------------
// A snap frame and the restart snapshot carry only the stretches of terrain
// that differ from the arena's untouched ground, sampled every `step` units:
// [[x0, base64 of the samples as Int16 little-endian], ...]. x0 is on the
// sample grid and the samples sit at x0, x0 + step, ..., the last one at the
// world's end when the grid runs past it. Each stretch reaches out to the
// samples on either side of the columns that differ, so every dug column lies
// inside one. The decoder draws a straight line between samples and leaves
// every column outside the stretches as the base.
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_AT = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_AT[B64.charCodeAt(i)] = i;

function toBase64(samples) {
  const n = samples.length * 2, bytes = new Uint8Array(n), out = [];
  for (let i = 0; i < samples.length; i++) { const v = samples[i] & 0xffff; bytes[2 * i] = v & 0xff; bytes[2 * i + 1] = v >> 8; }
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i], b1 = i + 1 < n ? bytes[i + 1] : 0, b2 = i + 2 < n ? bytes[i + 2] : 0;
    out.push(B64[b0 >> 2], B64[((b0 & 3) << 4) | (b1 >> 4)], i + 1 < n ? B64[((b1 & 15) << 2) | (b2 >> 6)] : '=', i + 2 < n ? B64[b2 & 63] : '=');
  }
  return out.join('');
}

// null for anything that is not whole Int16 samples in plain base64.
function fromBase64(s) {
  if (typeof s !== 'string' || s.length === 0 || s.length % 4 !== 0) return null;
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0, nBytes = (s.length / 4) * 3 - pad;
  if (nBytes % 2 !== 0) return null;
  const at = (i) => { const c = s.charCodeAt(i); return c === 61 && i >= s.length - pad ? 0 : c < 128 ? B64_AT[c] : -1; };
  const bytes = new Uint8Array(nBytes);
  for (let i = 0, j = 0; i < s.length; i += 4) {
    const a = at(i), b = at(i + 1), c = at(i + 2), d = at(i + 3);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const v = (a << 18) | (b << 12) | (c << 6) | d;
    if (j < nBytes) bytes[j++] = (v >> 16) & 0xff;
    if (j < nBytes) bytes[j++] = (v >> 8) & 0xff;
    if (j < nBytes) bytes[j++] = v & 0xff;
  }
  const samples = new Int16Array(nBytes / 2);
  for (let k = 0; k < samples.length; k++) samples[k] = ((bytes[2 * k] | (bytes[2 * k + 1] << 8)) << 16) >> 16;
  return samples;
}

function checkStep(step, what) {
  if (!Number.isInteger(step) || step < 1) throw new RangeError(`arena-ground ${what}: step is a whole number of units, at least 1, not ${String(step)}`);
}

export function encodeDug(terrain, base, step = 4) {
  checkStep(step, 'encodeDug');
  const last = terrain.length - 1, out = [];
  let a = -1, b = -1;                          // the open stretch, its first and last sample
  const flush = () => {
    if (a < 0) return;
    const samples = [];
    for (let p = a; ; p += step) { const q = Math.min(p, last); samples.push(Math.round(terrain[q])); if (q >= b) break; }
    out.push([a, toBase64(samples)]);
  };
  for (let x = 0; x <= last; x++) {
    if (terrain[x] === base[x]) continue;
    let y = x;
    while (y < last && terrain[y + 1] !== base[y + 1]) y++;
    const s0 = Math.floor(x / step) * step, s1 = Math.min(Math.ceil(y / step) * step, last);
    if (a >= 0 && s0 <= b) b = Math.max(b, s1);   // shares a sample with the open stretch
    else { flush(); a = s0; b = s1; }
    x = y;
  }
  flush();
  return out;
}

// A stretch that is not [x0 on the terrain, whole Int16 samples in base64] is
// skipped rather than thrown on, so one bad entry cannot stop a client or a
// recovering server from drawing the rest of the ground.
export function decodeDug(dug, base, step = 4) {
  checkStep(step, 'decodeDug');
  const out = Int16Array.from(base), last = out.length - 1;
  if (!Array.isArray(dug)) return out;
  for (const d of dug) {
    if (!Array.isArray(d) || !Number.isInteger(d[0]) || d[0] < 0 || d[0] > last) continue;
    const v = fromBase64(d[1]);
    if (!v || !v.length) continue;
    const x0 = d[0];
    let p0 = x0;
    out[p0] = v[0];
    for (let k = 1; k < v.length && p0 < last; k++) {
      const p1 = Math.min(x0 + k * step, last);
      for (let x = p0 + 1; x < p1; x++) out[x] = Math.round(v[k - 1] + (v[k] - v[k - 1]) * (x - p0) / (p1 - p0));
      out[p1] = v[k];
      p0 = p1;
    }
  }
  return out;
}
