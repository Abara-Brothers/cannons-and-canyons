// The World Boss's shared constants and its widened ground (Plan S task S2;
// spec 3.7, 5.1, 5.4). Headless: both modules are pure.
//
// public/wb/arena-ground.js is the ground the server simulates on and every
// client draws: each arena's ground and unbreakable floor across the 49,800
// unit world, Skyline's roof gaps, the player bands and the 50 lanes, the base
// heightmap, the crater call and the snapshot's terrain encoding. The approved
// frame's ground has one source, the owner-approved preview, so the first case
// holds the port to samples of the preview's own functions
// (test/fixtures/wb-ground-golden.json, from tools/worldboss/ground-golden.mjs
// run on the approved copy of arenas.js, SHA-1 d90bbba8...). Every fixture
// lookup is written ground[k - k0] (pre-flight ruling RL-2), so Plan C's C8 can
// re-sample the fixture over the whole world without touching this case.
//
// The two cases marked PROVISIONAL hold the extension ground to the plan's R3
// until the owner approves the extensions (gate G1); C8 then replaces them with
// a comparison against the approved fixture.
//
// Each case passes or fails as a whole; the summary counts cases.
import { x01Of, xOf, groundY01, floorY01, gravityMul, inGap, laneX, band, baseTerrain, digCrater, encodeDug, decodeDug } from '../public/wb/arena-ground.js';
import * as C from '../public/wb/wb-const.js';
import { deform, TANK_HW } from '../public/game-core.js';
import { readFileSync } from 'node:fs';

const FX = JSON.parse(readFileSync(new URL('./fixtures/wb-ground-golden.json', import.meta.url), 'utf8'));
const IDS = ['lunar', 'geode', 'skyline', 'citadel', 'eclipse'];
const SIDES = [-1, 1];
const H = 5520, W = 49800, STEPS = 1200;

let passed = 0, failed = 0;
function check(name, fn) {
  const bad = [];
  const ok = (cond, label) => { if (!cond) bad.push(label); return !!cond; };
  try { fn(ok); } catch (e) { bad.push(`threw: ${(e && e.stack) || e}`); }
  if (bad.length) {
    failed++;
    const shown = bad.slice(0, 8).join('\n      ');
    console.log(`FAIL ${name}\n      ${shown}${bad.length > 8 ? `\n      ... and ${bad.length - 8} more` : ''}`);
  } else {
    passed++;
    console.log(`ok   ${name}`);
  }
}
const eq = (ok, got, want, label) => ok(Object.is(got, want), `${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const same = (ok, got, want, label) => ok(JSON.stringify(got) === JSON.stringify(want), `${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
// Every extension sample on the fixture's 1/1200 grid: x01 -1.575 to just
// under 0, and just over 1 to 2.575.
const EXT = [];
for (let k = -1890; k <= 3090; k++) if (k < 0 || k > STEPS) EXT.push(k / STEPS);
const lanes = (id, side) => Array.from({ length: 25 }, (_, i) => laneX(id, side, i + 1));
// A small seeded stream for the crater cases (mulberry32), so a failure
// reproduces.
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

check('approved frame matches the preview exactly', (ok) => {
  for (const a of IDS) {
    const fx = FX[a];
    if (!ok(fx && Number.isInteger(fx.k0) && fx.k0 <= 0 && fx.k0 + fx.ground.length - 1 >= STEPS && fx.floor.length === fx.ground.length,
      `${a}: the fixture does not cover x01 0..1`)) continue;
    let worst = 0, n = 0;
    for (let k = 0; k <= STEPS; k++) {
      const dg = Math.abs(groundY01(a, k / STEPS) - fx.ground[k - fx.k0]);
      const df = Math.abs(floorY01(a, k / STEPS) - fx.floor[k - fx.k0]);
      if (!(dg < 1e-12) || !(df < 1e-12)) { n++; worst = Math.max(worst, dg || 0, df || 0); if (n <= 3) ok(false, `${a} k ${k}: ground ${groundY01(a, k / STEPS)} vs ${fx.ground[k - fx.k0]}, floor ${floorY01(a, k / STEPS)} vs ${fx.floor[k - fx.k0]}`); }
    }
    ok(n === 0, `${a}: ${n} of 1,201 samples differ from the preview (worst ${worst})`);
  }
});

check('gravity', (ok) => {
  eq(ok, gravityMul('lunar'), 0.42, 'lunar');
  for (const a of IDS) {
    if (a !== 'lunar') eq(ok, gravityMul(a), 1, a);
    eq(ok, gravityMul(a), FX[a].gravity, `${a} against the preview`);
  }
});

// PROVISIONAL (R3): until gate G1 each extension is level at the approved
// frame's edge value. Plan C's C8 replaces this case.
check('extension ground is level at the edge value', (ok) => {
  const EDGE = { lunar: [0.7839, 0.7668], geode: [0.7712, 0.7716], skyline: [0.756, 0.766], citadel: [0.7438, 0.7447], eclipse: [0.7877, 0.7879] };
  for (const a of IDS) {
    const g0 = groundY01(a, 0), g1 = groundY01(a, 1);
    eq(ok, groundY01(a, -1), g0, `${a} ground(-1) against ground(0)`);
    eq(ok, groundY01(a, 2), g1, `${a} ground(2) against ground(1)`);
    eq(ok, +g0.toFixed(4), EDGE[a][0], `${a} left edge to 4 dp`);
    eq(ok, +g1.toFixed(4), EDGE[a][1], `${a} right edge to 4 dp`);
    const off = EXT.filter((x) => groundY01(a, x) !== (x < 0 ? g0 : g1));
    ok(off.length === 0, `${a}: ${off.length} extension samples are not the edge value (first x01 ${off[0]})`);
  }
});

check('extension ground between 0.70 and 0.79', (ok) => {
  for (const a of IDS) {
    const out = EXT.concat([-1.575, 2.575]).filter((x) => !(groundY01(a, x) >= 0.70 && groundY01(a, x) <= 0.79));
    ok(out.length === 0, `${a}: ${out.length} extension samples outside 0.70-0.79 (first x01 ${out[0]}: ${out.length ? groundY01(a, out[0]) : ''})`);
  }
});

// PROVISIONAL (R3): the extension's floor keeps the depth the floor has below
// the ground at the frame's edge. Plan C's C8 replaces this case.
check('extension floor keeps the edge depth', (ok) => {
  for (const a of IDS) {
    const d0 = floorY01(a, 0) - groundY01(a, 0), d1 = floorY01(a, 1) - groundY01(a, 1);
    eq(ok, floorY01(a, -1) - groundY01(a, -1), d0, `${a} depth at x01 -1`);
    eq(ok, floorY01(a, 2) - groundY01(a, 2), d1, `${a} depth at x01 2`);
    const off = EXT.filter((x) => floorY01(a, x) - groundY01(a, x) !== (x < 0 ? d0 : d1));
    ok(off.length === 0, `${a}: ${off.length} extension samples lose the edge depth (first x01 ${off[0]})`);
  }
});

check('lanes 1-4 are the approved slots', (ok) => {
  const STD = { [-1]: [22740, 21840, 20400, 19500], [1]: [27060, 27960, 29400, 30300] };
  const CIT = { [-1]: [22620, 22020, 20340, 19500], [1]: [27180, 27780, 29460, 30300] };
  for (const a of IDS) for (const s of SIDES) {
    same(ok, lanes(a, s).slice(0, 4), (a === 'citadel' ? CIT : STD)[s], `${a} side ${s}`);
    // and they are the preview's own slots, nearest the boss first
    const slots = FX[a].slots, mine = s < 0 ? slots.slice(0, 4).reverse() : slots.slice(4);
    same(ok, lanes(a, s).slice(0, 4), mine.map((x) => Math.round(xOf(x))), `${a} side ${s} against the preview's slots`);
  }
});

check('lanes 5-25 every 900 outward', (ok) => {
  for (const a of IDS) {
    eq(ok, laneX(a, -1, 5), 18600, `${a} left lane 5`);
    eq(ok, laneX(a, -1, 25), 600, `${a} left lane 25`);
    eq(ok, laneX(a, 1, 5), 31200, `${a} right lane 5`);
    eq(ok, laneX(a, 1, 25), 49200, `${a} right lane 25`);
    for (let n = 5; n <= 25; n++) {
      eq(ok, laneX(a, -1, n), 19500 - 900 * (n - 4), `${a} left lane ${n}`);
      eq(ok, laneX(a, 1, n), 30300 + 900 * (n - 4), `${a} right lane ${n}`);
    }
  }
  eq(ok, C.LANE_STEP, 900, 'LANE_STEP');
  eq(ok, C.LANES, 25, 'LANES');
});

check('lane 1 is 2,160 from the boss (citadel 2,280); lane 25 is 24,300', (ok) => {
  eq(ok, C.BOSS_X, C.WB_FX + C.WB_FW / 2, 'BOSS_X is the frame centre');
  for (const a of IDS) {
    const d1 = a === 'citadel' ? 2280 : 2160;
    eq(ok, C.BOSS_X - laneX(a, -1, 1), d1, `${a} left lane 1`);
    eq(ok, laneX(a, 1, 1) - C.BOSS_X, d1, `${a} right lane 1`);
    eq(ok, C.BOSS_X - laneX(a, -1, 25), 24300, `${a} left lane 25`);
    eq(ok, laneX(a, 1, 25) - C.BOSS_X, 24300, `${a} right lane 25`);
  }
});

// Hulls at neighbouring lanes stand at least 154 apart (5.4). The Sky
// Citadel's approved slots are the exception: its lanes 1 and 2 stand 600
// apart, hulls overlapping by 146 (pre-flight ruling RL-1; the owner rules at
// G1), and its lanes 3 and 4 stand 840 apart, hulls 94 apart, so they still do
// not overlap. Both pairs are pinned at those spacings; Plan C's C8 changes
// this case if the owner moves a Citadel slot.
check('neighbouring lanes do not overlap', (ok) => {
  eq(ok, TANK_HW, 373, 'TANK_HW');
  const PINNED = { citadel: { 1: 600, 3: 840 } };
  for (const a of IDS) for (const s of SIDES) {
    const L = lanes(a, s);
    for (let n = 1; n < 25; n++) {
      const dx = (L[n] - L[n - 1]) * s;              // outward is positive
      const pin = PINNED[a] && PINNED[a][n];
      if (pin) eq(ok, dx, pin, `${a} side ${s} lanes ${n}-${n + 1}`);
      else ok(dx - 2 * TANK_HW >= 154, `${a} side ${s} lanes ${n}-${n + 1}: hulls ${dx - 2 * TANK_HW} apart, want at least 154`);
    }
  }
});

check('every lane stands on level ground', (ok) => {
  for (const a of IDS) {
    const T = baseTerrain(a).terrain;
    for (const s of SIDES) for (let n = 1; n <= 25; n++) {
      const x = laneX(a, s, n);
      let lo = Infinity, hi = -Infinity, gap = false;
      for (let c = x - TANK_HW; c <= x + TANK_HW; c++) { lo = Math.min(lo, T[c]); hi = Math.max(hi, T[c]); gap = gap || inGap(a, c); }
      ok(!gap, `${a} side ${s} lane ${n} (x ${x}) stands over a roof gap`);
      ok(hi - lo <= 0.025 * H, `${a} side ${s} lane ${n} (x ${x}): ground varies ${hi - lo} under the hull, more than ${0.025 * H}`);
    }
  }
});

check('bands', (ok) => {
  const L = { x0: 360, x1: 22920, gaps: [] }, R = { x0: 26880, x1: 49440, gaps: [] };
  for (const a of ['lunar', 'geode', 'citadel', 'eclipse']) { same(ok, band(a, -1), L, `${a} left`); same(ok, band(a, 1), R, `${a} right`); }
  same(ok, band('skyline', -1).gaps, [[20687, 21673]], 'skyline left gaps');
  same(ok, band('skyline', 1).gaps, [[28127, 29113]], 'skyline right gaps');
  // Skyline's inner ends stop half a tank inside the roof edges beside the
  // boss stage (23,280 and 26,520), which lie just inside spec 5.4's 22,920
  // and 26,880.
  same(ok, band('skyline', -1), { x0: 360, x1: 22907, gaps: [[20687, 21673]] }, 'skyline left');
  same(ok, band('skyline', 1), { x0: 26893, x1: 49440, gaps: [[28127, 29113]] }, 'skyline right');
  for (const a of IDS) for (const s of SIDES) {
    const B = band(a, s);
    for (let n = 1; n <= 25; n++) {
      const x = laneX(a, s, n);
      ok(x >= B.x0 && x <= B.x1 && !B.gaps.some(([g0, g1]) => x > g0 && x < g1), `${a} side ${s} lane ${n} (x ${x}) is outside its band`);
    }
  }
});

check('every band column outside its gaps has finite ground', (ok) => {
  for (const a of IDS) {
    // holes[c] counts the columns below c with no ground (ground > 1, or a
    // gap), so a hull's span is checked whole, not at a few points
    const holes = new Int32Array(W + 2);
    for (let c = 0; c <= W; c++) holes[c + 1] = holes[c] + (!(groundY01(a, x01Of(c)) <= 1) || inGap(a, c) ? 1 : 0);
    for (const s of SIDES) {
      const B = band(a, s);
      let bad = 0, first = null;
      for (let x = B.x0; x <= B.x1; x++) {
        if (B.gaps.some(([g0, g1]) => x > g0 && x < g1)) continue;
        // a tank centred here stands with its whole hull on ground
        const lo = Math.max(0, x - TANK_HW), hi = Math.min(W, x + TANK_HW);
        if (holes[hi + 1] - holes[lo] > 0) { bad++; if (first === null) first = x; }
      }
      ok(bad === 0, `${a} side ${s}: ${bad} band columns have no ground under the hull (first x ${first})`);
    }
  }
});

check('skyline gaps vanish columns', (ok) => {
  eq(ok, inGap('skyline', 21100), true, 'x 21,100');
  eq(ok, inGap('skyline', 28600), true, 'x 28,600');
  eq(ok, inGap('skyline', 21000), false, 'x 21,000');
  eq(ok, inGap('skyline', 21400), false, 'x 21,400');
  // open intervals: the roof's own edge column is roof
  eq(ok, inGap('skyline', 21060), false, 'x 21,060 (roof edge)');
  eq(ok, inGap('skyline', 21060.5), true, 'x 21,060.5');
  eq(ok, inGap('skyline', 21300), false, 'x 21,300 (roof edge)');
  const { terrain, guard } = baseTerrain('skyline');
  const runs = [];
  for (let x = 0; x <= W; x++) {
    const g = groundY01('skyline', x01Of(x)) > 1;
    if (inGap('skyline', x) !== g) { ok(false, `x ${x}: inGap ${!g} but the ground says ${g ? 'gap' : 'roof'}`); break; }
    if (g) { if (runs.length && runs[runs.length - 1][1] === x - 1) runs[runs.length - 1][1] = x; else runs.push([x, x]); }
  }
  // exactly the approved frame's four gaps, between roof edges in world units
  same(ok, runs.map(([a, b]) => [a - 1, b + 1]), [[21060, 21300], [23280, 23520], [26280, 26520], [28500, 28740]], 'gap runs');
  for (const [a, b] of runs) {
    const F = Math.max(floorY01('skyline', x01Of(a - 1)), floorY01('skyline', x01Of(b + 1)));
    const want = Math.round(F * H) + 2000;
    let wrong = 0;
    for (let x = a; x <= b; x++) if (terrain[x] !== want || guard[x] !== want) wrong++;
    ok(wrong === 0, `gap ${a - 1}-${b + 1}: ${wrong} columns are not ${want} (terrain ${terrain[a]}, guard ${guard[a]})`);
  }
  eq(ok, terrain[21100], Math.round(0.802 * H) + 2000, 'the first gap sits 2,000 below the outer roof\'s floor');
  for (const a of IDS) if (a !== 'skyline') {
    let n = 0;
    for (let x = 0; x <= W; x += 7) if (inGap(a, x)) n++;
    eq(ok, n, 0, `${a} has no gap`);
  }
});

check('baseTerrain sizes, cached and read-only', (ok) => {
  for (const a of IDS) {
    const B = baseTerrain(a);
    ok(B.terrain instanceof Int16Array && B.guard instanceof Int16Array, `${a}: not Int16Arrays`);
    eq(ok, B.terrain.length, 49801, `${a} terrain length`);
    eq(ok, B.guard.length, 49801, `${a} guard length`);
    ok(baseTerrain(a) === B && baseTerrain(a).terrain === B.terrain, `${a}: a second call built a new object`);
    let t = 0, g = 0, under = 0;
    for (let x = 0; x <= W; x++) {
      if (inGap(a, x)) continue;
      const x01 = x01Of(x);
      if (B.terrain[x] !== Math.round(groundY01(a, x01) * H)) t++;
      if (B.guard[x] !== Math.round(floorY01(a, x01) * H)) g++;
      if (!(B.guard[x] > B.terrain[x])) under++;
    }
    eq(ok, t, 0, `${a} terrain columns off round(groundY01 * 5520)`);
    eq(ok, g, 0, `${a} guard columns off round(floorY01 * 5520)`);
    eq(ok, under, 0, `${a} columns whose floor is not below the ground`);
    // a caller digs a copy; the cached ground stays as it was
    const before = B.terrain[24900], copy = Int16Array.from(B.terrain);
    digCrater(copy, B.guard, [24900, before, 750, 'crater']);
    ok(copy[24900] !== before && B.terrain[24900] === before, `${a}: digging a copy changed the cached terrain`);
  }
  eq(ok, x01Of(18900), 0, 'x01Of(18,900)');
  eq(ok, x01Of(30900), 1, 'x01Of(30,900)');
  eq(ok, x01Of(0), -1.575, 'x01Of(0)');
  eq(ok, x01Of(49800), 2.575, 'x01Of(49,800)');
  eq(ok, xOf(0.5), 24900, 'xOf(0.5)');
  eq(ok, xOf(x01Of(12345)), 12345, 'xOf(x01Of(12,345))');
});

check('digCrater is the arrival crater', (ok) => {
  const cases = [['lunar', 24900, 750, 'crater'], ['lunar', 9000, 1500, 'crater'], ['geode', 30000, 600, 'dirt'],
    ['skyline', 21000, 700, 'crater'], ['citadel', 120, 900, 'crater'], ['eclipse', 49700, 1200, 'crater'], ['eclipse', 20000, 3000, 'crater']];
  for (const [a, x, r, mode] of cases) {
    const { terrain, guard } = baseTerrain(a);
    const y = terrain[x];
    const mine = Int16Array.from(terrain), ref = Int16Array.from(terrain);
    const span = digCrater(mine, guard, [x, y, r, mode]);
    deform(ref, x, y, r, mode, null, { floor: C.WB_H + 10000, guard });
    let diff = 0;
    for (let c = 0; c <= W; c++) if (mine[c] !== ref[c]) diff++;
    eq(ok, diff, 0, `${a} ${mode} at ${x} r ${r}: columns unlike game-core's deform`);
    const reach = mode === 'dirt' ? r : r * 1.5;
    same(ok, span, { x0: Math.max(0, Math.floor(x - reach)), x1: Math.min(W, Math.ceil(x + reach)) }, `${a} ${mode} at ${x} r ${r}: span`);
    let outside = 0, inside = 0;
    for (let c = 0; c <= W; c++) {
      if (mine[c] === terrain[c]) continue;
      if (c < span.x0 || c > span.x1) outside++; else inside++;
    }
    eq(ok, outside, 0, `${a} ${mode} at ${x}: changed columns outside the span`);
    ok(inside > 0, `${a} ${mode} at ${x}: the crater changed nothing`);
    let below = 0;
    for (let c = span.x0; c <= span.x1; c++) if (mine[c] > guard[c] && terrain[c] <= guard[c]) below++;
    eq(ok, below, 0, `${a} ${mode} at ${x}: columns dug past the unbreakable floor`);
  }
  // a deep crater stops on the floor
  const { terrain, guard } = baseTerrain('eclipse'), deep = Int16Array.from(terrain);
  digCrater(deep, guard, [20000, terrain[20000], 3000, 'crater']);
  eq(ok, deep[20000], guard[20000], 'a 3,000 crater bottoms out on the floor');
});

check('dug round trip', (ok) => {
  const { terrain: base, guard } = baseTerrain('lunar');
  same(ok, encodeDug(Int16Array.from(base), base), [], 'untouched');
  const r = rng(20261022), t = Int16Array.from(base);
  const XS = [3, 49797, 24900, 24950];               // both world ends and an overlapping pair
  for (let i = 0; i < 10; i++) {
    const x = i < XS.length ? XS[i] : Math.floor(r() * W);
    digCrater(t, guard, [x, t[x], 200 + Math.floor(r() * 1300), 'crater']);
  }
  for (const step of [4, 16, 32]) {
    const dug = step === 4 ? encodeDug(t, base) : encodeDug(t, base, step);
    const back = step === 4 ? decodeDug(dug, base) : decodeDug(dug, base, step);
    ok(back instanceof Int16Array && back.length === base.length, `step ${step}: decodeDug did not give a 49,801-column Int16Array`);
    ok(Array.isArray(dug) && dug.length > 0 && dug.every((d) => Array.isArray(d) && d.length === 2 && Number.isInteger(d[0]) && typeof d[1] === 'string'), `step ${step}: not [x0, string] pairs`);
    const inStretch = new Uint8Array(base.length);
    let prevEnd = -1, sampleOff = 0, fmt = 0;
    for (const [x0, s] of dug) {
      const bytes = Buffer.from(s, 'base64');
      ok(bytes.toString('base64') === s, `step ${step} stretch ${x0}: not plain base64`);
      ok(x0 % step === 0 && x0 > prevEnd, `step ${step} stretch ${x0}: not on the grid, or not after the last stretch`);
      const n = bytes.length / 2;
      let end = x0;
      for (let k = 0; k < n; k++) {
        const p = Math.min(x0 + k * step, base.length - 1);
        end = p;
        if (bytes.readInt16LE(2 * k) !== Math.round(t[p])) fmt++;
        if (Math.abs(back[p] - t[p]) > 1) sampleOff++;
      }
      for (let c = x0; c <= end; c++) inStretch[c] = 1;
      prevEnd = end;
    }
    eq(ok, fmt, 0, `step ${step}: samples that are not the terrain as Int16 LE`);
    eq(ok, sampleOff, 0, `step ${step}: samples more than 1 unit off`);
    let outside = 0, missed = 0;
    for (let c = 0; c < base.length; c++) {
      if (!inStretch[c] && back[c] !== base[c]) outside++;
      if (t[c] !== base[c] && !inStretch[c]) missed++;
    }
    eq(ok, outside, 0, `step ${step}: columns outside the stretches that differ from base`);
    eq(ok, missed, 0, `step ${step}: dug columns no stretch covers`);
  }
  // two dug runs one column apart share the sample between them: one stretch
  const pair = Int16Array.from(base);
  pair[1000] = base[1000] + 5; pair[1002] = base[1002] + 5;
  const pd = encodeDug(pair, base);
  ok(pd.length === 1 && pd[0][0] === 1000 && Buffer.from(pd[0][1], 'base64').length === 4, `runs sharing a sample: got ${JSON.stringify(pd)}, want one stretch from 1,000 with 2 samples`);
  // the world's last column is a sample even where the grid runs past it
  for (const step of [4, 16, 32]) {
    const end = Int16Array.from(base), last = base.length - 1;
    end[last] = base[last] + 300; end[last - 1] = base[last - 1] - 200;
    const back = decodeDug(encodeDug(end, base, step), base, step);
    ok(Math.abs(back[last] - end[last]) <= 1, `step ${step}: the world's end decodes to ${back[last]}, want ${end[last]}`);
    let diff = 0;
    for (let c = 0; c < last - step; c++) if (back[c] !== base[c]) diff++;
    eq(ok, diff, 0, `step ${step}: columns changed away from the world's end`);
  }
  // between samples the decoder draws a straight line
  const one = Int16Array.from(base);
  one[1000] = base[1000] + 40; one[1004] = base[1004] + 80;
  for (let c = 1001; c < 1004; c++) one[c] = base[c] + 40 + 10 * (c - 1000);
  const line = decodeDug(encodeDug(one, base), base);
  same(ok, Array.from(line.subarray(1000, 1005)), [base[1000] + 40, Math.round(base[1000] + 40 + (base[1004] + 80 - base[1000] - 40) / 4),
    Math.round(base[1000] + 40 + (base[1004] + 80 - base[1000] - 40) / 2), Math.round(base[1000] + 40 + 3 * (base[1004] + 80 - base[1000] - 40) / 4), base[1004] + 80], 'a stretch interpolates linearly');
});

check('skins mirror room-engine', (ok) => {
  const m = readFileSync(new URL('../public/room-engine.js', import.meta.url), 'utf8').match(/const SKINS = \[([^\]]*)\]/);
  if (!ok(m, 'room-engine.js has no `const SKINS = [...]` line')) return;
  same(ok, [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]), C.WB_SKINS, 'WB_SKINS');
});

// The display data the client draws, and every other value wb-const.js
// exports, exactly as the plan pins them (Plan S S2, pre-flight ruling RL-8).
check('display data', (ok) => {
  eq(ok, C.LEVELS[3].word, 'BRUTAL', 'LEVELS[3].word');
  eq(ok, C.BOSSES.hydra.mega, 'HYDRA OVERLORD', 'BOSSES.hydra.mega');
  same(ok, C.LEVELS, [null, { word: 'NORMAL', color: '#3ce88f' }, { word: 'HARD', color: '#ffd23f' }, { word: 'BRUTAL', color: '#ff8a2e' },
    { word: 'EXTREME', color: '#ff4b4b' }, { word: 'NIGHTMARE', color: '#b46bff' }], 'LEVELS');
  eq(ok, C.MEGA_COLOR, '#c9a6ff', 'MEGA_COLOR');
  same(ok, C.BOSSES, {
    cratermaw: { level: 1, name: 'CRATERMAW', mega: 'CRATERMAW PRIME', minion: 'driller', arena: 'lunar' },
    scorpion: { level: 2, name: 'CRYSTAL SCORPION', mega: 'TWINSTING', minion: 'scorpling', arena: 'geode' },
    hydra: { level: 3, name: 'NEON HYDRA', mega: 'HYDRA OVERLORD', minion: 'spark_snake', arena: 'skyline' },
    stormwing: { level: 4, name: 'STORMWING', mega: 'TEMPEST STORMWING', minion: 'wingling', arena: 'citadel' },
    warden: { level: 5, name: 'ECLIPSE WARDEN', mega: 'ECLIPSE TITAN', minion: 'sentinel', arena: 'eclipse' },
  }, 'BOSSES');
  same(ok, C.ARENAS, { lunar: { name: 'Lunar Rim' }, geode: { name: 'Crystal Geode' }, skyline: { name: 'Skyline Nine' },
    citadel: { name: 'Sky Citadel' }, eclipse: { name: 'Eclipse Temple' } }, 'ARENAS');
  same(ok, Object.keys(C.ARENAS), IDS, 'every arena of arena-ground has a name');
  eq(ok, C.ACHIEVEMENTS.length, 13, 'ACHIEVEMENTS.length');
  same(ok, C.ACHIEVEMENTS.map((r) => r[0]), ['wb_first', 'wb_credit', 'wb_l1', 'wb_l2', 'wb_l3', 'wb_l4', 'wb_l5', 'wb_mega', 'wb_final', 'wb_sharp', 'wb_volley', 'wb_held', 'wb_streak'], 'achievement ids in 2.14 order');
  same(ok, C.ACHIEVEMENTS, [
    ['wb_first', 'First Contact', 'Join your first World Boss'],
    ['wb_credit', 'Kill Credit', 'Earn kill credit on a World Boss'],
    ['wb_l1', 'Cratermaw Slayer', 'Defeat a Level 1 with kill credit'],
    ['wb_l2', 'Scorpion Slayer', 'Defeat a Level 2 with kill credit'],
    ['wb_l3', 'Hydra Slayer', 'Defeat a Level 3 with kill credit'],
    ['wb_l4', 'Stormwing Slayer', 'Defeat a Level 4 with kill credit'],
    ['wb_l5', 'Warden Slayer', 'Defeat a Level 5 with kill credit'],
    ['wb_mega', 'Mega Slayer', 'Defeat a mega form with kill credit'],
    ['wb_final', 'Final Blow', 'Land the shot that defeats a World Boss'],
    ['wb_sharp', 'Sharpshooter', '10 weak-spot hits in one fight'],
    ['wb_volley', 'Volley Crew', 'Be in 3 volleys in one fight'],
    ['wb_held', 'Held the Line', 'Join in the first minute and stay to the end (defeat or escape)'],
    ['wb_streak', 'On a Roll', 'A 5-day streak'],
  ], 'ACHIEVEMENTS (names and How text verbatim)');
  // RL-8: minion sizes (tank heights) and flight heights, and the Black Sun's well
  same(ok, C.MINIONS, { driller: { size: 1.25, flyY: 0 }, scorpling: { size: 1.37, flyY: 0 }, spark_snake: { size: 1.2, flyY: 0 },
    wingling: { size: 1.2, flyY: 1400 }, sentinel: { size: 1.3, flyY: 0 } }, 'MINIONS');
  for (const b of Object.keys(C.BOSSES)) ok(C.MINIONS[C.BOSSES[b].minion] && C.ARENAS[C.BOSSES[b].arena], `${b}: its minion or arena is missing`);
  same(ok, C.BLACK_SUN, { g: 1800, r: 2400 }, 'BLACK_SUN');
  const NUM = { WB_W: 49800, WB_H: 5520, WB_FX: 18900, WB_FW: 12000, BOSS_X: 24900, COOLDOWN_MS: 5000, COOLDOWN_TOL_MS: 300, PLAYBACK_HZ: 115,
    LANES: 25, LANE_STEP: 900, ARENA_CAP: 50, SIDE_CAP: 25, ARENAS_MAX: 6, TEST_ARENAS_MAX: 2, ADDR_SEATS_MAX: 6,
    FUEL_MAX: 4500, FUEL_REFILL: 900, FUEL_IDLE_MS: 800, DRIVE_TICK_MS: 45, DRIVE_STEP: 60, TANK_HP: 150,
    RESPAWN_MS: 10000, IDLE_MS: 180000, DISCONNECT_HOLD_MS: 60000, SQUAD_HOLD_MS: 180000,
    CLOCK_MS: 600000, ENTRANCE_MS: 3000, TRANSITION_MS: 2000, MERGE_MS: 6000, MERGE_FILL_FROM_MS: 3400, MERGE_FILL_TO_MS: 4600,
    MERGE_MIN_LEFT_MS: 180000, MEGA_AT: 15, REPLAY_MS: 3000, FINALE_MS: 4000, ESCAPE_MS: 3000, NEW_ARENA_WINDOW_MS: 600000,
    CRATE_MS: 45000, CRATES_MAX: 8, CRATE_PICK_R: 400, HAZARDS_MAX: 12, ATTACKS_MAX: 8, MINIONS_MAX: 10, TICK_HZ: 5,
    SPECIALS: 3, SPECIAL_SHOTS: 2, WEAK_MUL: 2, VOLLEY_MUL: 1.25, VOLLEY_WINDOW_MS: 1000, VOLLEY_MIN: 3, CREDIT_SHARE: 0.01, MARKER_MIN_MS: 1500 };
  for (const [k, v] of Object.entries(NUM)) eq(ok, C[k], v, k);
  same(ok, C.SPECIAL_EXCLUDED, ['wall', 'teleport'], 'SPECIAL_EXCLUDED');
  const ALL = Object.keys(NUM).concat(['SPECIAL_EXCLUDED', 'WB_SKINS', 'LEVELS', 'MEGA_COLOR', 'BOSSES', 'ARENAS', 'ACHIEVEMENTS', 'MINIONS', 'BLACK_SUN']).sort();
  same(ok, Object.keys(C).sort(), ALL, 'wb-const.js exports exactly these names');
  // shared by every arena and every screen, so nobody can change them in place
  for (const k of ['SPECIAL_EXCLUDED', 'WB_SKINS', 'LEVELS', 'BOSSES', 'ARENAS', 'ACHIEVEMENTS', 'MINIONS', 'BLACK_SUN']) {
    ok(Object.isFrozen(C[k]) && Object.values(C[k]).every((v) => v === null || typeof v !== 'object' || Object.isFrozen(v)), `${k} is not frozen all the way down`);
  }
});

console.log(`wb_ground: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
