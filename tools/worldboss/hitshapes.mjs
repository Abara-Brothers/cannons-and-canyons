// tools/worldboss/hitshapes.mjs
//
// The World Boss hit volumes, generated (Plan C task C10; ruling C10-N13, which supersedes C10-N7 where
// they differ). Every boss with a BONES entry in public/wb/boss-script.js gets, for each form (S, M, L
// and mega, form = pose.mega ? 'mega' : pose.size), each part and each of the part's bones, a list of
// spheres x, y, z, r in whole world units in the bone's own frame, written to public/wb/hit-volumes.js.
// public/wb/shot-state.js placeSpheres projects them through poseAt's bone frames (bones: m, w) and the
// boss's own camera (cam); the server tests every shell against them.
//
// How (ruling C10-N13 section 2 and amendments A1-A8, A13):
//   1. Samples: the probe views' records at S, M and L and a seeded fuzz of server-shaped fights; a
//      hidden pose is left out. Each sample is drawn at every damage stage its form and phase can reach
//      (A1; stagesOf): phase 1 at hp 0.83, phase 2 at 0.5, 0.2 and 0.05 (a hit inside its 2 s
//      transition), phase 3 at 0.2 and 0.05, the mega form at all four (its refill). A group is (form,
//      key, stage). At most 48 of a group's frames carve and at most 12 measure, each evenly spaced in
//      sample order; a reached group with fewer than 6 frames is sampled again around its frames.
//   2. The frame check (A4, A5), on every sample: the module's own bone frames (its s.qaBone pass,
//      one evaluation of the rig per sample) are poseAt's within 1e-9 (relative), a bone is null exactly
//      when the module's is, the module drew the key poseAt names, and weakSpotAt is the module's core.
//      On the measuring frames, at least 99.5% of a bone's solid pixels lie inside the bounds of its box's
//      projection grown by half the widest stroke the module drew it with and 1 px.
//   3. Keep rule, per bone and form: cells of 16 world units over the union of the module's boxes, 2
//      cells out. A group votes on a bone when at least 6 of its carve frames draw it; a cell passes in a
//      voting group when its centre projects onto a solid pixel (alpha >= 128) of the bone's own layer in
//      at least 80% of those frames; kept = the cells that pass in every voting group. A plate bone (its
//      frame's third column 0, its box's z [0, 0]) has one layer of plate cells at z 0, and of its frames
//      only those whose in-plane aspect b / a on screen is at least 0.5 count (PLATE_ASPECT; voters).
//   4. Fit: an exact 3D distance transform of the kept cells (2D for a plate, its balls at z 0); inscribed
//      balls, the widest uncovered centre first while it is at least R_MIN (0.075 U), then the fallback (the first uncovered thick
//      cell, reached by the widest centre whose ball holds it), up to CAND candidates a bone. The balls
//      stay inscribed (no radius margin) and are taken in the order that adds the most projected recall
//      over the bone's measuring frames next; the bone's fit stops when that recall reaches 92% or the
//      best next ball adds under 0.2 points (A3), keeping at most 128 balls a bone and 2,048 a form (A2,
//      raised from 1,024 by ruling C10-N17 (1); ruling C10-N14). A bone with no thick cell gets no sphere and is listed (A8).
//   4b. The floor top-up (ruling C10-N15), only for a boss with a (group, part) under the 85% recall floor
//      after 4 (so a boss with none, Cratermaw, keeps 4's volumes): for the bones of each such part, in
//      rounds until every cell clears, (1) more of the bone's own candidates, best projected gain first,
//      measured only on the measuring frames of the part's failing groups; (2) once no candidate of theirs
//      adds anything there, a denser tier of inscribed balls on the bone's kept cells (a finer grid across
//      the whole cross-section, still at most CAND offered and MAX_BALLS kept a bone); (3) only if a cell
//      still misses, a radius margin on that part's bones in that form, the smallest of 4, 8, 12 or 16 world
//      units that clears it while every (group, part) it touches keeps 95% precision. Every sphere and
//      margin it adds is listed in the report.
//   4c. The per-part top-up (ruling C10-N22 (1)), only for a part still under A13's per-part recall floor
//      (90% over all its groups) after 4b (so a boss whose parts pass, Cratermaw, the Scorpion and the
//      Hydra, keeps its volumes): 4b's steps for that part, the gain measured on its measuring frames over
//      all its groups (each form's best picks, merged by gain across the forms) until the part clears;
//      step 3's margin form by form, the form with the most thick pixels first, only while every (group,
//      part) of the part in that form keeps 95% precision. The caps stand. Listed in the report.
//   5. Measure, per (group, part), on the measuring frames: the circles bossCirclesAt places on a pose
//      view, against the part drawn alone (s.qaPart, in the world), both cut at the clip line (C).
//      Floors (A13): precision >= 95% and recall >= 85% per (group, part) with thick pixels, 90-95%
//      precision allowed on at most 5% of a boss's measured (group, part)s (each listed); per part over
//      its groups >= 95% and >= 90%. A floor missed fails the run, as do more than 8,192 circles in one
//      placement (ruling C10-N19 (1)) and a boss's volumes over 600 KB.
//   6. The reach bounds (ruling C10-N19 (2)): how far any circle reaches from the body point and from each
//      part's joint, over every sample and a wider fuzz, with a margin (REACH_* below; reachOf).
//   6b. The shot test's bound (ruling C10-N32 (1)): a box per group of the boss script's boundKey round every
//      circle and the weak spot of every moment this run draws and of the bound's own fights (thrown attacks at
//      the extension lanes and the body attacks' substitutes among them, ruling C10-N33 (5)), with a margin,
//      proved on every one of those moments (BOUND_* below; boundOf, boundProof): a moment outside it fails the run.
//   7. The cost, a shell point tested from scratch (timing): a near miss over NEAR_US (the Hydra's,
//      Stormwing's and the Warden's over 35; between, nearLine names the fallback) or bossCirclesAt over PLACE_US at the largest placement fails the run: its slowest round mean in
//      this tool, and the p99 of its single calls in a fresh node process (rulings C10-N20 (1), C10-N21 (1);
//      costFails).
// The file's header holds, per boss, the sha1 of its inputs (the boss module, wb-kit, wb-geom, the boss
// script, the shot state, wb-const, the server's bosses, this tool, the pose-probe fixture and the seeds)
// and of its volumes, its reach bounds and its bound as written: --check verifies them and regenerates only a boss whose inputs changed
// (A4). A boss's generation has its own deadline, GEN_MS.
//
// node tools/worldboss/hitshapes.mjs [--check] [--report]
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as SCRIPT from '../../public/wb/boss-script.js';
import { placeSpheres, bossCirclesAt, hitBoss } from '../../public/wb/shot-state.js';
import { BOSS_X, ENTRANCE_MS, MERGE_MS, TRANSITION_MS, WB_FX, WB_FW, WB_H, WB_W } from '../../public/wb/wb-const.js';
import { WEAPONS, BOSSES as SB, SUBSTITUTE } from '../../server/worldboss/bosses.js';
import { ROOT, startServer, openChrome, artHarness } from '../../test/fixtures/wb-page.mjs';

export const BOSS_IDS = Object.keys(SCRIPT.BONES);
export const SCALE = 16;                                    // world units a pixel, and the cell pitch
export const U = Math.min(0.08 * WB_H, 0.0368 * WB_FW);     // one tank height, world units
export const R_MIN = 0.075 * U;                             // the thinnest radius a sphere fits (spec 5.8)
export const KEEP = 0.8, VOTE = 6, CARVE_MAX = 48, GROUP_MIN = 6, EVAL_PER = 12, CONTAIN = 0.995;
// MAX_PLACED: the circles one placement may give, raised from 2,048 for every boss by ruling C10-N19 (1) (the
// Hydra's long thin tubes); its cost is judged instead: bossCirclesAt at the largest placement, at most PLACE_US
export const STOP_REC = 0.92, STOP_GAIN = 0.002, MAX_BALLS = 128, MAX_FORM = 2048, MAX_PLACED = 8192, PLACE_US = 1000;
// a near miss's hitBoss, at most NEAR_US microseconds (A2), the Hydra's, Stormwing's and the Warden's at most 35
// (ruling C10-N19 (2)'s fallback, extended by C10-N22 (3): S23 then proves spec 5.8's re-test times with that
// boss's mega form in the worst case; nearLine says so whenever the band applies)
export const NEAR_US = 25, NEAR_US_FALLBACK = { hydra: 35, stormwing: 35, warden: 35 };
// The reach bounds (ruling C10-N19 (2); hit-volumes.js HIT[boss].reach[form] = {all, [part]}): how far any
// circle reaches from the pose's body point (all) and from each part's joint, measured over every sample at
// every stage it is seen at and REACH_SEEDS more fights sampled every REACH_STEP ms, then widened by
// REACH_GROW of itself and REACH_PAD tank heights and rounded up to whole world units. The margin is several
// times the most a further fuzz of other fights goes past a bound sampled this way (task C10c's report), and
// the render suite (c10) proves on a fuzz of yet other fights that the answers are the full placement's.
export const REACH_SEEDS = Array.from({ length: 24 }, (_, i) => 1001 + i), REACH_STEP = 50, REACH_GROW = 0.15, REACH_PAD = 0.5;
// the candidate balls a bone's fit offers (the greedy and fallback phases run until this many); the
// projected-recall order keeps at most MAX_BALLS of them as the bone's volumes (ruling C10-N14). The floor
// top-up's denser tier stays within it (ruling C10-N15); its last resort is the smallest of MARGINS
export const CAND = 512, MARGINS = [4, 8, 12, 16];
// a plate bone's frames vote only where its plane faces the view this much (ruling C10-N13 3: b / a >= 0.5)
export const PLATE_ASPECT = 0.5;
export const CAP_BYTES = 600000;                            // a boss's volumes in the file, at most
export const FLOOR = { prec: 0.95, rec: 0.85, low: 0.90, share: 0.05 }, FLOOR_PART = { prec: 0.95, rec: 0.90 };
export const FRAME_TOL = 1e-9;
export const GEN_MS = 15 * 60 * 1000;                       // a boss's whole generation, at most (A4)
export const OUT = 'public/wb/hit-volumes.js';
export const SIZES = ['S', 'M', 'L'], FORMS = ['S', 'M', 'L', 'mega'];
// The shot test's bound (ruling C10-N32 (1); hit-volumes.js HIT[boss].bound[key] = [x0, x1, y0, y1]): a box in
// whole world units for each group the boss script's boundKey names (the fight's size and phase, S1 to L3, or the
// mega form), holding every circle the placement gives and the weak spot's circle of every pose the group can be
// in, at every damage stage the boss has (a stage record can come at any moment), so public/wb/shot-state.js
// hitBoss answers a point outside it with no contact before it builds a pose. Measured (boundOf) over every
// sample, REACH_SEEDS more fights sampled every REACH_STEP ms, and the bound fights (boundRecords: each of
// BOUND_SEEDS at each size held through the fight, the merge in each phase, the phases still to come played in the
// mega form) sampled every BOUND_STEP ms, each of these fights three ways (LANES): in the frame, as a lane fight
// (ruling C10-N33 (5); fuzzRecords: BOUND_LANE of its thrown attacks thrown at tanks out in the extension lanes, as
// the server throws them), and as a lane fight whose body attacks, every one, are thrown as the server throws one
// with a tank out there: the body attack at the tanks in the frame and its SUBSTITUTE at the others, or the
// substitute alone (task S23c fix 1). At least BOUND_LANE_MIN of all these fights' thrown attacks lay a marker out
// in the lanes, and BOUND_LANE_MIN of their body attacks come with a substitute (laneShare; the run fails
// otherwise). A phase's group then takes in every earlier phase's (its move starts wherever the last phase left
// the boss, whenever the bar crosses, and a rebuild writes phases 2 and 3 at one moment), and each side is widened
// by BOUND_PAD tank heights, rounded out to whole world units. boundProof holds every sample inside the bound as
// written (the run fails otherwise), and test/wb_shells.mjs proves on yet other fights, the lanes' and the
// substitutes' among them, that the shot test's answers with the bound are its answers without it.
// Why BOUND_PAD is 2 tank heights (883 world units): it holds the most a moment of fights the bound was not
// measured on goes past the box measured this way, many times over (task S23c and its fix 1, on the bound as now
// written, to within the unit the box is rounded out):
// - Other fights (177 a boss: wb_shells' 33 fuzz and merge fights and 144 fresh ones, seeds 7001 on, each every
//   way LANES names, every 50 ms; 419,690 to 447,849 moments a boss): the most past the measured box is
//   Cratermaw 13, the Scorpion 27, the Hydra 16, Stormwing 6 and the Warden 6 world units, so the pad's headroom
//   is 870, 857, 867, 877 and 878 of its 883.
// - A kind of record the box was not measured on at all. The lane fights against task S23b's bound, measured
//   without them: the most past is Cratermaw 62, the Scorpion 216, the Hydra 73, Stormwing 14 and the Warden 5,
//   so the headroom is 821, 667, 810, 869 and 878. The lane fights with the body attacks' substitutes against
//   task S23c's bound, measured without those: Cratermaw 17, the Scorpion 4, the Hydra 0 (it has no body attack),
//   Stormwing under 1 and the Warden 61, so the headroom is 866, 879, 883, 883 and 822.
export const BOUND_KEYS = [...SIZES.flatMap((s) => [s + 1, s + 2, s + 3]), 'mega'];
export const BOUND_SEEDS = Array.from({ length: 24 }, (_, i) => 2001 + i), BOUND_STEP = 100, BOUND_PAD = 2;
export const BOUND_LANE = 3 / 4, BOUND_LANE_MIN = 1 / 4;
// the three ways each of the bound's fights is played (fuzzRecords' lane): in the frame, as a lane fight, and as a
// lane fight whose body attacks are thrown as the server throws them with a tank out in the lanes ('sub')
export const LANES = [false, true, 'sub'];
// the two body attacks that land one area a side (attacks.js EACH_SIDE)
const EACH_SIDE = new Set(['temple_stomp', 'sun_chakrams']);
// the measuring canvas: SC world units a pixel, the pose's ground point at (GX, GY); 1,000 px wide for the
// Hydra's Cable Run, whose body slides along the cable up to 400 px from its ground point at size L (ruling
// C10-N17 (3): an integer shift of every other boss's canvas, so their volumes stay byte for byte)
export const MEASURE = { SC: SCALE, CW: 1000, CH: 1000, GX: 500, GY: 700 };
const ACTS = ['idle', 'move', 'attack', 'fly', 'special', 'burrow'], SIDES = ['-l', '-r'];
// every key a boss's poseAt can name (public/wb/boss-script.js derive): Cratermaw's (mega-)act-side; the
// Scorpion's acts are idle, move, attack and fly (no special, no burrow), its surface the floor (''), a wall or
// the roof from its root's up vector, none in flight; the Hydra's act is always idle, its shape the coil (''),
// the cable run (blend 0.5 or more), the swarm (a head off its neck) or both, or the Overlord's; Stormwing's
// (mega-)act-side, its acts idle, move, attack, fly and special (no burrow); the Warden's the same as Stormwing's
const DOMAIN = {
  cratermaw: () => ['', 'mega-'].flatMap((m) => ACTS.flatMap((a) => SIDES.map((s) => m + a + s))),
  scorpion: () => ['', 'mega-'].flatMap((m) => ['', 'wall-', 'roof-'].flatMap((sf) => ['idle', 'move', 'attack'].map((a) => sf + a)).concat(['fly']).flatMap((a) => SIDES.map((s) => m + a + s))),
  hydra: () => ['', 'cable-', 'swarm-', 'cable-swarm-', 'mega-'].flatMap((m) => SIDES.map((s) => m + 'idle' + s)),
  stormwing: () => ['', 'mega-'].flatMap((m) => ['idle', 'move', 'attack', 'fly', 'special'].flatMap((a) => SIDES.map((s) => m + a + s))),
  warden: () => ['', 'mega-'].flatMap((m) => ['idle', 'move', 'attack', 'fly', 'special'].flatMap((a) => SIDES.map((s) => m + a + s))),
};
export function keyDomain(boss) {
  if (!DOMAIN[boss]) throw new RangeError(`hitshapes: no key domain for ${boss}`);
  return DOMAIN[boss]();
}
// the key the module drew a pose with: the pose's own fields and the facing it drew (near < 0: '-l'), as derive
// names it (the Warden's act from its pose's weights and turn, as derive's actOf reads them)
const KEY_DRAWN = {
  cratermaw: (a, near) => (a.mega ? 'mega-' : '') + ((a.burrow || 0) > 0 ? 'burrow' : a.act || 'idle') + (near < 0 ? '-l' : '-r'),
  scorpion: (a, near) => {
    const U = a.root.U, up = U[1] / (Math.hypot(U[0], U[1], U[2]) || 1);
    return (a.mega ? 'mega-' : '') + (a.act === 'fly' || up >= 0.5 ? '' : up <= -0.5 ? 'roof-' : 'wall-') + (a.act || 'idle') + (near < 0 ? '-l' : '-r');
  },
  hydra: (a, near) => (a.mega ? 'mega-' : (a.pose.blend >= 0.5 ? 'cable-' : '') + (a.pose.heads.some((h) => h.off) ? 'swarm-' : '')) + (a.act || 'idle') + (near < 0 ? '-l' : '-r'),
  stormwing: (a, near) => (a.mega ? 'mega-' : '') + (a.act || 'idle') + (near < 0 ? '-l' : '-r'),
  warden: (a, near) => {
    const w = a.pose || {};
    const act = ['charge', 'orb', 'throw', 'launch', 'stomp', 'slam'].some((k) => w[k] > 0) ? 'attack'
      : ['spread', 'raise', 'reach'].some((k) => w[k] > 0) ? 'special' : w.walk > 0 || a.turnStep !== undefined ? 'move' : w.hover >= 0.5 ? 'fly' : 'idle';
    return (a.mega ? 'mega-' : '') + act + (near < 0 ? '-l' : '-r');
  },
};
// the weak spot's circle against the module's core: the glow the art draws grows with Cratermaw's vents and the
// Scorpion's open plate (derive's weak); the Hydra's core and Stormwing's chest turbine glow as they are; the
// Warden's core blazes as it is exposed (Totality's 1, the Titan's 0.6: its inner glow's 0.16 x expose over
// the glow at the pulse's mean, 0.30 + 0.16 x 0.5)
const WEAK_GROW = {
  cratermaw: (a) => (7.2 + 1.8 * Math.min(1, Math.max(0, a.vent || 0))) / 7.2,
  scorpion: (a) => (2.2 + 1.6 * Math.min(1, Math.max(0, a.plateOpen || 0))) / 2.2,
  hydra: () => 1,
  stormwing: () => 1,
  warden: (a) => 1 + (0.16 * (a.mega ? 0.6 : a.phase === 3 ? 1 : 0)) / (0.30 + 0.16 * 0.5),
};
export const FUZZ_SEEDS = [11, 23, 37, 41];
// the hp each stage is drawn at (A1): a stage's middle, and the critical stage under 10%
export const STAGE_HP = [0.83, 0.5, 0.2, 0.05];
export const formOf = (pose) => (pose.mega ? 'mega' : pose.size);
// the bones of a form, part by part in BONES order: [part, boneId, kind]
export const bonesOf = (boss, form) => Object.entries(SCRIPT.BONES[boss]).flatMap(([part, bs]) => Object.entries(bs)
  .filter(([, b]) => b.forms === 'all' || b.forms === (form === 'mega' ? 'mega' : 'base')).map(([id, b]) => [part, id, b.kind]));

// ---- the fights ---------------------------------------------------------------------------------
const OPEN = 1000000, START = OPEN + ENTRANCE_MS;
const X = (x01) => WB_FX + x01 * WB_FW;
const fixturePath = (b) => join('test', 'fixtures', 'wb-pose-probe', b + '.json');
const fixture = (b) => JSON.parse(readFileSync(join(ROOT, fixturePath(b)), 'utf8'));
// the probe's view as records (test/wb_script.mjs viewRecords: its loop starts at T0 = START + T s)
function viewRecords(view, V, size) {
  const T0 = START + V.T * 1000;
  const recs = [{ kind: 'size', size, at: OPEN }];
  if (view === 'p2' || view === 'p3') recs.push({ kind: 'phase', phase: V.phase, at: T0 - TRANSITION_MS - V.loop * 1000 });
  if (view === 'mega') recs.push({ kind: 'mega', at: T0 - MERGE_MS });
  let id = 0;
  for (const r of V.timeline) {
    const markers = r.markers.map((m) => (m.k === 'strip' ? { k: 'strip', x0: X(m.x01[0]), x1: X(m.x01[1]) }
      : m.k === 'line' ? { k: 'line', x0: X(m.x01[0]), y0: 0, x1: X(m.x01[1]), y1: 0, w: 0 }
        : m.k === 'beam' ? { k: 'beam', x: X(m.x01), w: 600 } : m.k === 'chain' ? { k: 'chain', h: 'aa' } : { k: 'circle', x: X(m.x01), r: 500 }));
    const a = { id: ++id, weapon: r.weapon, t0: T0 + r.a * 1000, markerAt: T0 + r.a * 1000, impactAt: T0 + r.i * 1000, markers, seed: 1, targets: ['aa'] };
    if (r.lock != null) {
      a.track = [{ h: 'aa', lockAt: T0 + r.lock * 1000 }];
      recs.push({ kind: 'atk', a }, { kind: 'atk', a: { ...a, lockAt: T0 + r.lock * 1000 } });
    } else recs.push({ kind: 'atk', a });
  }
  recs.sort((p, q) => (p.kind === 'atk' ? p.a.t0 : p.at) - (q.kind === 'atk' ? q.a.t0 : q.at));
  return { T0, recs };
}
const scriptOf = (boss, recs) => { const s = SCRIPT.createScript({ bossId: boss, seed: 7, openAt: OPEN }); for (const r of recs) SCRIPT.applyRecord(s, r); return s; };
// mulberry32: a seeded stream, so the fuzz is the same fight every run
const rngOf = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// one server-shaped fight: S, then the phases 1-3 with their weapons, M and L on the way, the merge
// and the mega weapons; each attack's markers as attacks.js markersFor lays them. With lane (the bound's lane
// fights), BOUND_LANE of the thrown attacks that lay a marker at a tank's x (every weapon but the body attacks
// and Chain Lightning, whose marker names its tank; three in every four, in turn) are thrown as the server
// throws at tanks out in the extension lanes: attacks.js lays a thrown weapon's markers at each target's own x
// and never keeps them to the frame (only a body attack's, intoFrame), and its tracking lock where each tank
// then stands. Such an attack takes 1 to 5 tanks (targetsPerAttack's most), any of them first: one at least,
// and each other as the stream turns, out in the extensions anywhere a tank can stand (the world, 0 to WB_W:
// the arenas' lanes run 600 to 49,200 and their drivable bands 360 to 49,440), the others in the frame; a
// weapon with no marker of its own (Regolith Spit) lays the tanks in the frame and those out there as a record
// each, as attacks.js thrown does. With lane 'sub', that and every body attack thrown as attacks.js start()
// throws one at such tanks (bodyAtk, below): the body attack's own record at the tanks in the frame, its markers
// kept inside it (Temple Stomp and the Sun Chakrams at their pair only), then its SUBSTITUTE at the others at the
// same t0, or the substitute alone when every tank is out there. With lane true the fight is task S23c's lane
// fight draw for draw, and with no lane the one it always was (the volumes' and the reach bounds' fights).
export function fuzzRecords(boss, seed, lane = false) {
  if (!LANES.includes(lane)) throw new RangeError(`hitshapes fuzzRecords: lane is one of ${LANES.map(String).join(', ')}, not ${String(lane)}`);
  const R = rngOf(seed), B = SB[boss], out = [];
  let t = START + 1500, id = 0, thrown = 0;
  const pick = (list) => { let r = R() * list.reduce((s, w) => s + w.weight, 0); for (const w of list) { r -= w.weight; if (r <= 0) return w.w; } return list[list.length - 1].w; };
  const mark = (w, x01) => markX(w, X(x01));
  const markX = (w, x) => {
    const W = WEAPONS[w];
    if (W.marker === 'strip') return [{ k: 'strip', x0: x - W.len / 2, x1: x + W.len / 2 }];
    if (W.marker === 'beam') return [{ k: 'beam', x, w: W.w }];
    if (W.marker === 'line') {
      // count lines, each within +-0.25 of its length of the target (one alone at it), their directions
      // alternating from a random first (attacks.js markersFor's LINE_JITTER); y on the ground is not read
      const n = W.count ? W.count[0] : 1, first = R() < 0.5 ? 1 : -1;
      return Array.from({ length: n }, (_, i) => {
        const c = n === 1 ? x : x + Math.round((R() * 2 - 1) * 0.25 * W.len), dir = i % 2 ? -first : first;
        return { k: 'line', x0: c - (dir * W.len) / 2, y0: 0, x1: c + (dir * W.len) / 2, y1: 0, w: 0 };
      });
    }
    if (w === 'moon_slam') { const [a, b] = W.landX; return [{ k: 'circle', x: Math.abs(x - a) <= Math.abs(x - b) ? a : b, r: W.r }]; }
    const n = W.count ? W.count[0] : 1;
    return Array.from({ length: n }, (_, i) => ({ k: 'circle', x: x + (i ? Math.round((R() * 2 - 1) * 1.5 * W.r) : 0), r: W.r }));
  };
  // out in an extension: left of the frame or right of it, anywhere in the world
  const laneX = () => (R() < 0.5 ? R() * WB_FX : WB_FX + WB_FW + R() * (WB_W - WB_FX - WB_FW));
  const inFrame = (x) => x >= WB_FX && x <= WB_FX + WB_FW;
  // the tanks an attack out in the lanes takes: 1 to 5 (targetsPerAttack's most), one at least (any of them) out
  // in the extensions, each other out there or in the frame as the stream turns
  const laneTanks = () => {
    const n = 1 + Math.floor(R() * 5), far = Math.floor(R() * n);
    return Array.from({ length: n }, (_, i) => ({ h: 'a' + String.fromCharCode(97 + i), x: i === far || R() < 0.5 ? laneX() : X(0.04 + R() * 0.92) }));
  };
  // attacks.js thrown: a weapon with no marker of its own lays the tanks in the frame and those out there a record each
  const thrownSets = (w, tanks) => (WEAPONS[w].show === false ? [tanks.filter((tk) => inFrame(tk.x)), tanks.filter((tk) => !inFrame(tk.x))].filter((g) => g.length) : [tanks]);
  // a body attack's marker kept inside the frame (attacks.js intoFrame): a circle's centre a radius inside it, a
  // strip slid along the ground until it fits
  const intoFrame = (m) => {
    if (m.k === 'circle') return { ...m, x: Math.min(WB_FX + WB_FW - m.r, Math.max(WB_FX + m.r, m.x)) };
    if (m.k !== 'strip') throw new RangeError(`hitshapes: a body attack's ${m.k} marker cannot be kept inside the frame`);
    const lo = Math.min(m.x0, m.x1), hi = Math.max(m.x0, m.x1), sh = lo < WB_FX ? WB_FX - lo : hi > WB_FX + WB_FW ? WB_FX + WB_FW - hi : 0;
    return { ...m, x0: m.x0 + sh, x1: m.x1 + sh };
  };
  // One record of w at the tanks g at t, as attacks.js record() lays it, and its impact: the markers at each
  // tank's x (Temple Stomp's and the Sun Chakrams' one area over each, and on a side with none the other's
  // mirrored across the boss, attacks.js sides; a body attack's kept inside the frame), and a tracking attack's
  // lock where each tank then stands, a short drive from where it was. subFor names the body attack a
  // substitute is thrown for (the tool's own field, for laneShare; the boss script reads no such field).
  const lay = (w, g, subFor = null) => {
    const W = WEAPONS[w];
    const marks = (xOf) => {
      let ms;
      if (EACH_SIDE.has(w)) {
        const xs = g.map(xOf), one = (x) => (W.marker === 'strip' ? { k: 'strip', x0: x - W.len / 2, x1: x + W.len / 2 } : { k: 'circle', x, r: W.r });
        ms = [...xs, ...(xs.some((x) => x < BOSS_X) ? [] : [2 * BOSS_X - xs[0]]), ...(xs.some((x) => x >= BOSS_X) ? [] : [2 * BOSS_X - xs[0]])].map(one);
      } else ms = g.flatMap((tk) => markX(w, xOf(tk)));
      return W.body ? ms.map(intoFrame) : ms;
    };
    const a = { id: ++id, weapon: w, t0: t, markerAt: t, impactAt: t + W.leadMs, markers: marks((tk) => tk.x), seed: 1 + Math.floor(R() * 1e6), targets: g.map((tk) => tk.h), ...(subFor ? { subFor } : {}) };
    out.push({ kind: 'atk', a });
    if (W.track) {
      const lockAt = t + W.track.followMs;
      a.track = g.map((tk) => ({ h: tk.h, lockAt }));
      out.push({ kind: 'atk', a: { ...a, lockAt, markers: marks((tk) => Math.min(WB_W, Math.max(0, tk.x + (R() - 0.5) * 0.1 * WB_FW))) } });
    }
    return a.impactAt;
  };
  const laneAtk = (w) => {
    let end = t;
    for (const g of thrownSets(w, laneTanks())) end = Math.max(end, lay(w, g));
    t = end + 2500 + Math.floor(R() * 6000);
  };
  // attacks.js start() for a body attack with a tank out in the lanes: the tanks in the frame take the body attack
  // itself (Temple Stomp and the Sun Chakrams only their pair, the first in the frame on each side of the boss,
  // attacks.js pairOf), and every other its SUBSTITUTE, thrown at the same moment, after it; with every tank out
  // there, the substitute alone
  const bodyAtk = (w) => {
    const sw = SUBSTITUTE[w];
    if (!sw) throw new RangeError(`hitshapes: the body attack ${w} has no SUBSTITUTE`);
    const tanks = laneTanks(), near = tanks.filter((tk) => inFrame(tk.x));
    const left = near.find((tk) => tk.x < BOSS_X), right = near.find((tk) => tk.x >= BOSS_X);
    const own = EACH_SIDE.has(w) ? near.filter((tk) => tk === left || tk === right) : near, rest = tanks.filter((tk) => !own.includes(tk));
    let end = t;
    if (own.length) end = Math.max(end, lay(w, own));
    if (rest.length) for (const g of thrownSets(sw, rest)) end = Math.max(end, lay(sw, g, w));
    t = end + 2500 + Math.floor(R() * 6000);
  };
  const atk = (w) => {
    const W = WEAPONS[w];
    if (lane === 'sub' && W.body) { bodyAtk(w); return; }
    if (lane && !W.body && W.marker !== 'chain') {
      const n = thrown++;
      if (Math.floor((n + 1) * BOUND_LANE) > Math.floor(n * BOUND_LANE)) { laneAtk(w); return; }
    }
    const x01 = 0.04 + R() * 0.92, a = { id: ++id, weapon: w, t0: t, markerAt: t, impactAt: t + W.leadMs, markers: mark(w, x01), seed: 1 + Math.floor(R() * 1e6), targets: ['aa'] };
    out.push({ kind: 'atk', a });
    if (W.track) {
      const lockAt = t + W.track.followMs;
      a.track = [{ h: 'aa', lockAt }];
      out.push({ kind: 'atk', a: { ...a, lockAt, markers: mark(w, Math.min(0.96, Math.max(0.04, x01 + (R() - 0.5) * 0.1))) } });
    }
    t = a.impactAt + 2500 + Math.floor(R() * 6000);
  };
  out.push({ kind: 'size', size: 'S', at: OPEN });
  for (const ph of [1, 2, 3]) {
    if (ph > 1) { out.push({ kind: 'phase', phase: ph, at: t }); t += TRANSITION_MS + 1000; }
    for (let i = 0; i < 4; i++) {
      if (ph === 1 && i === 2) out.push({ kind: 'size', size: 'M', at: t - 500 });
      if (ph === 2 && i === 2) out.push({ kind: 'size', size: 'L', at: t - 500 });
      atk(pick(B.phases[ph]));
    }
  }
  out.push({ kind: 'mega', at: t }); t += MERGE_MS + 1500;
  for (let i = 0; i < 6; i++) atk(pick(B.mega));
  const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.at);
  return { recs: out.map((r, i) => [r, i]).sort((p, q) => at(p[0]) - at(q[0]) || p[1] - q[1]).map((p) => p[0]), end: t + 3000 };
}

// one sample of a script at t: { a (artPoseAt), key, size, mega, phase, hidden, src, s (the script), t }
const sampleAt = (s, t, src) => { const p = SCRIPT.poseAt(s, t); return { a: SCRIPT.artPoseAt(s, t), key: p.key, size: p.size, mega: !!p.mega, phase: p.phase, hidden: !!p.hidden, src, s, t }; };

// Every sample, and the weak-spot checks: { a, w (weakSpotAt), where }.
export function samples(boss) {
  const out = [], weak = [];
  const take = (s, t, src) => out.push(sampleAt(s, t, src));
  const F = fixture(boss);
  for (const [view, V] of Object.entries(F.views)) {
    for (const size of SIZES) {
      const { T0, recs } = viewRecords(view, V, size), s = scriptOf(boss, recs);
      for (let i = 0; i < V.loop * 10; i++) take(s, T0 + i * 100 + 1, 'probe ' + view);
      // the weak spot, 30 times over the cycle
      for (let i = 0; i < 30; i++) {
        const t = T0 + Math.round(i * V.loop * 1000 / 30) + 1;
        weak.push({ a: SCRIPT.artPoseAt(s, t), w: SCRIPT.weakSpotAt(s, t), where: `${view} ${size} t ${t - T0} ms`, s, t });
      }
    }
  }
  for (const seed of FUZZ_SEEDS) {
    const { recs, end } = fuzzRecords(boss, seed), s = scriptOf(boss, recs);
    for (let t = START; t < end; t += 200) take(s, t + 1, 'fuzz ' + seed);
  }
  return { out, weak };
}

// The damage stages a pose of this form and phase can be seen at, each with the hp it is drawn at
// (A1): [[stage, hp], ...], in the boss's own numbering (SCRIPT.stageOf).
export function stagesOf(boss, mega, phase) {
  const hps = mega ? STAGE_HP : phase === 1 ? [STAGE_HP[0]] : phase === 2 ? STAGE_HP.slice(1) : STAGE_HP.slice(2);
  const m = new Map();
  for (const hp of hps) { const st = SCRIPT.stageOf(boss, hp); if (!m.has(st)) m.set(st, hp); }
  return [...m];
}
// a frame of a group: a sample at a stage
const frameOf = (sm, stage, hp) => ({ sm, stage, hp });

// The samples grouped as the volumes are measured: 'form|key|stage'. A sample whose key is outside the
// key domain fails the run (ruling C10-N3); a hidden sample is left out (never hit). A reached group with
// fewer than GROUP_MIN frames is sampled again around its frames (densify); a key no sample reaches at a
// form is listed, never synthesized. Answers { groups: Map (sorted), unreached: ['form|key'] }.
export function groupsOf(boss, out) {
  const domain = new Set(keyDomain(boss)), groups = new Map();
  for (const sm of out) {
    if (!domain.has(sm.key)) throw new Error(`${boss}: poseAt named key ${sm.key} (${sm.src}), outside the key domain`);
    if (sm.hidden) continue;
    for (const [stage, hp] of stagesOf(boss, sm.mega, sm.phase)) {
      const gk = `${sm.mega ? 'mega' : sm.size}|${sm.key}|${stage}`;
      if (!groups.has(gk)) groups.set(gk, []);
      groups.get(gk).push(frameOf(sm, stage, hp));
    }
  }
  for (const [gk, list] of groups) densify(boss, gk, list);
  const unreached = [];
  for (const key of keyDomain(boss)) for (const form of key.startsWith('mega-') ? ['mega'] : SIZES) {
    if (![...groups.keys()].some((gk) => gk.startsWith(`${form}|${key}|`))) unreached.push(`${form}|${key}`);
  }
  return { groups: new Map([...groups].sort((p, q) => (p[0] < q[0] ? -1 : 1))), unreached };
}
// A reached group with fewer than GROUP_MIN frames is sampled again around its frames (their script,
// 20 ms steps out to 400 ms, nearest first): a time whose pose is the group's form and key, not hidden,
// at a phase that reaches the group's stage, is added. In place.
function densify(boss, gk, list) {
  if (list.length >= GROUP_MIN) return;
  const [form, key, st] = gk.split('|'), stage = +st, seen = new Map(), seeds = list.slice();
  for (const f of list) { if (!seen.has(f.sm.s)) seen.set(f.sm.s, new Set()); seen.get(f.sm.s).add(f.sm.t); }
  for (let d = 20; d <= 400 && list.length < GROUP_MIN; d += 20) {
    for (const f of seeds) for (const t of [f.sm.t - d, f.sm.t + d]) {
      if (list.length >= GROUP_MIN || seen.get(f.sm.s).has(t)) continue;
      seen.get(f.sm.s).add(t);
      const n = sampleAt(f.sm.s, t, f.sm.src + ' (dense)');
      if (n.hidden || n.key !== key || (n.mega ? 'mega' : n.size) !== form) continue;
      const hit = stagesOf(boss, n.mega, n.phase).find(([s]) => s === stage);
      if (hit) list.push(frameOf(n, stage, hit[1]));
    }
  }
}
// at most n of a list, evenly spaced in its order
const spread = (list, n) => { const k = Math.min(n, list.length); return Array.from({ length: k }, (_, i) => list[Math.floor(i * list.length / k)]); };
export const carveFrames = (list) => spread(list, CARVE_MAX);
export const evalFrames = (list) => spread(list, EVAL_PER);
// the pose a frame is placed with: poseAt's at the frame's stage
export const poseOf = (boss, f) => SCRIPT.poseOfArt(boss, f.sm.a, f.sm.size, f.stage);

// ---- the page ------------------------------------------------------------------------------------
// window.HSB, the bone passes (sent as source text). Every bone of a pass draws on its own layer (a
// CW x CH canvas at SC world units a pixel, the pose's ground point at (GX, GY)) in ONE evaluation of
// the rig (the module's s.qaBone map); a bone not asked for draws on a 1 x 1 sink.
//   frames(boss, [[a, hp, reduced]]): the module's own frames per sample: [{qa, cam, near}].
//   core(boss, a): the module's weak-spot core, in frame fractions.
//   carveBegin(grids), carveGroup(boss, frames, allow), carveEnd(): the keep rule (section 3 above);
//     grids {bone: {o, n}}, frames [{a, hp, bones, cam}], allow {bone: misses allowed} for the voting
//     bones (a call with no frames ends the group); carveEnd answers each bone's kept cells as a base64
//     bit string.
//   measureBegin(), measureBones(boss, frames, ids): the measuring frames, every bone's solid and thick
//     pixels kept for curve; answers per frame {bone: [solid px, of them inside the grown box, thick px]}.
//   curve(boss, form, part, bone, balls): the bone's projected recall over its measuring frames after
//     each of the balls in turn, placed by shot-state.js placeSpheres.
export function boneLib(cfg) {
  const { WFX, WFW, WH, U, SC, CW, CH, GX, GY } = cfg, N = CW * CH;
  // the world frame's projection for a boss, with its arena's ground (P.ground: the Scorpion's camera stands on
  // it at the frame's middle)
  let GROUND = null;
  const PWS = {};
  const PW = (boss) => PWS[boss] || (PWS[boss] = { x: (x01) => x01 * WFW, y: (y01) => y01 * WH, u: U, ground: (x01) => GROUND.groundY01(window.WB_BOSSES[boss].arena, x01) });
  const sinkCv = document.createElement('canvas'); sinkCv.width = 1; sinkCv.height = 1;
  const g0 = sinkCv.getContext('2d');
  const LW = Object.getOwnPropertyDescriptor(CanvasRenderingContext2D.prototype, 'lineWidth');
  const lay = {};
  // a bone's layer; its widest stroke since the last clear is kept in lw (user units: world units)
  const layerOf = (id) => {
    if (lay[id]) return lay[id];
    const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
    const g = cv.getContext('2d', { willReadFrequently: true }), L = { g, lw: 0, dirty: null };
    Object.defineProperty(g, 'lineWidth', { configurable: true, get() { return LW.get.call(g); }, set(v) { if (v > L.lw) L.lw = v; LW.set.call(g, v); } });
    return (lay[id] = L);
  };
  const B = (boss) => window.WB_BOSSES[boss];
  const draw = (boss, a, hp, layers, reduced) => {
    const s = { game: true, pose: a, P: PW(boss), hp, qaBone: layers, reduced: !!reduced };
    const r = a.mega ? B(boss).drawMega(g0, s) : B(boss).draw(g0, s);
    if (!r || !r.cam || !r.qa) throw new Error(`${boss}: the module answered no bone pass (t ${a.t})`);
    return r;
  };
  // the canvas offset that puts the pose's ground point at (GX, GY): a Cratermaw-shaped pose's x01 / groundY01,
  // else the module's own groundPoint (the Scorpion's poses have none)
  const gpOf = (boss, a) => (a.x01 !== undefined ? [a.x01 * WFW, a.groundY01 * WH] : ((g) => [g.x, g.y])(B(boss).groundPoint({ game: true, pose: a, P: PW(boss) })));
  const txOf = (boss, a) => GX - gpOf(boss, a)[0] / SC, tyOf = (boss, a) => GY - gpOf(boss, a)[1] / SC;
  const begin = (L, tx, ty, full) => {
    const g = L.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (full || !L.dirty) g.clearRect(0, 0, CW, CH);
    else g.clearRect(L.dirty[0], L.dirty[1], L.dirty[2], L.dirty[3]);
    g.setTransform(1 / SC, 0, 0, 1 / SC, tx, ty);
    L.lw = 0;
  };
  // a bone-local point's canvas pixel (placeSpheres's centre: m p, w = f.w or D / max(mn D, D - kz Z))
  const proj = (fr, cam, tx, ty, x, y, z, out) => {
    const m = fr.m;
    const Xc = m[0] * x + m[1] * y + m[2] * z + m[3], Yc = m[4] * x + m[5] * y + m[6] * z + m[7], Zc = m[8] * x + m[9] * y + m[10] * z + m[11];
    const w = fr.w !== null ? fr.w : cam.D / Math.max(cam.mn * cam.D, cam.D - cam.kz * Zc);
    out[0] = tx + (cam.ox + Xc * w) / SC; out[1] = ty + (cam.oy + Yc * w) / SC;
  };
  // the canvas bounds [x0, y0, x1, y1] of a bone-local box's projection (its 8 corners)
  const P2 = [0, 0];
  const boxPx = (fr, cam, tx, ty, b) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let c = 0; c < 8; c++) {
      proj(fr, cam, tx, ty, c & 1 ? b[3] : b[0], c & 2 ? b[4] : b[1], c & 4 ? b[5] : b[2], P2);
      if (P2[0] < x0) x0 = P2[0]; if (P2[0] > x1) x1 = P2[0]; if (P2[1] < y0) y0 = P2[1]; if (P2[1] > y1) y1 = P2[1];
    }
    return [x0, y0, x1, y1];
  };
  const HSB = {};
  HSB.init = async () => { HSB.SS = await import('/wb/shot-state.js'); GROUND = await import('/wb/arena-ground.js'); return true; };
  // the facing the module drew: its own answer (near), else Cratermaw's view's near side
  HSB.frames = (boss, list) => list.map(([a, hp, reduced]) => { const r = draw(boss, a, hp, {}, reduced); return { qa: r.qa, cam: r.cam, near: r.near !== undefined ? r.near : r.V ? r.V.near : null }; });
  HSB.core = (boss, a) => { const s = { game: true, pose: a, P: PW(boss) }, c = a.mega ? B(boss).coreAtMega(s) : B(boss).coreAt(s); return { x01: c.x / WFW, y01: c.y / WH, r01: c.r / WH }; };

  // ---- the carve ----
  let CV = null;
  HSB.carveBegin = (grids) => {
    CV = {};
    for (const id of Object.keys(grids)) {
      const G = grids[id], n3 = G.n[0] * G.n[1] * G.n[2], surv = new Int32Array(n3);
      for (let i = 0; i < n3; i++) surv[i] = i;
      CV[id] = { G, surv, nS: n3, miss: new Uint8Array(n3), voted: 0 };
    }
    for (const id of Object.keys(lay)) lay[id].dirty = null;
    return true;
  };
  HSB.carveGroup = (boss, frames, allow) => {
    const ids = Object.keys(allow), layers = {};
    for (const id of ids) layers[id] = layerOf(id).g;
    for (const f of frames) {
      const tx = txOf(boss, f.a), ty = tyOf(boss, f.a);
      for (const id of ids) begin(lay[id], tx, ty, false);
      draw(boss, f.a, f.hp, layers, false);
      for (const id of ids) {
        const fr = f.bones[id];
        if (!fr) continue;
        const C = CV[id], G = C.G, L = lay[id], P = SC, nx = G.n[0], ny = G.n[1];
        const bx = boxPx(fr, f.cam, tx, ty, [G.o[0], G.o[1], G.o[2], G.o[0] + G.n[0] * P, G.o[1] + G.n[1] * P, G.o[2] + G.n[2] * P]);
        const x0 = Math.max(0, Math.floor(bx[0]) - 2), y0 = Math.max(0, Math.floor(bx[1]) - 2), x1 = Math.min(CW, Math.ceil(bx[2]) + 2), y1 = Math.min(CH, Math.ceil(bx[3]) + 2);
        const w = x1 - x0, h = y1 - y0;
        L.dirty = [Math.max(0, x0 - 32), Math.max(0, y0 - 32), Math.min(CW, x1 + 32) - Math.max(0, x0 - 32), Math.min(CH, y1 + 32) - Math.max(0, y0 - 32)];
        const d = w > 0 && h > 0 ? L.g.getImageData(x0, y0, w, h).data : null;
        const max = allow[id], m = fr.m, cam = f.cam;
        let k = 0;
        for (let j = 0; j < C.nS; j++) {
          const c = C.surv[j], ix = c % nx, r = (c - ix) / nx, iy = r % ny, iz = (r - iy) / ny;
          const x = G.o[0] + (ix + 0.5) * P, y = G.o[1] + (iy + 0.5) * P, z = G.o[2] + (iz + 0.5) * P;
          let hit = false;
          if (d) {
            const Xc = m[0] * x + m[1] * y + m[2] * z + m[3], Yc = m[4] * x + m[5] * y + m[6] * z + m[7], Zc = m[8] * x + m[9] * y + m[10] * z + m[11];
            const ww = fr.w !== null ? fr.w : cam.D / Math.max(cam.mn * cam.D, cam.D - cam.kz * Zc);
            const px = Math.floor(tx + (cam.ox + Xc * ww) / SC) - x0, py = Math.floor(ty + (cam.oy + Yc * ww) / SC) - y0;
            hit = px >= 0 && py >= 0 && px < w && py < h && d[(py * w + px) * 4 + 3] >= 128;
          }
          if (!hit && ++C.miss[c] > max) continue;
          C.surv[k++] = c;
        }
        C.nS = k;
      }
    }
    if (!frames.length) for (const id of ids) { const C = CV[id]; for (let j = 0; j < C.nS; j++) C.miss[C.surv[j]] = 0; C.voted++; }
    return Object.fromEntries(ids.map((id) => [id, CV[id].nS]));
  };
  HSB.carveEnd = () => {
    const out = {};
    for (const id of Object.keys(CV)) {
      const C = CV[id], n3 = C.G.n[0] * C.G.n[1] * C.G.n[2], bits = new Uint8Array(Math.ceil(n3 / 8));
      if (C.voted) for (let j = 0; j < C.nS; j++) { const c = C.surv[j]; bits[c >> 3] |= 1 << (c & 7); }
      let bin = '';
      for (let i = 0; i < bits.length; i += 8192) bin += String.fromCharCode.apply(null, bits.subarray(i, i + 8192));
      out[id] = { voted: C.voted, kept: C.voted ? C.nS : 0, b64: btoa(bin) };
    }
    CV = null;
    return out;
  };

  // ---- the measuring frames, per bone ----
  const RM = 0.075 * U / SC, ER = [], DI = [];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const d2 = dx * dx + dy * dy; if (d2 < (RM + 0.5) * (RM + 0.5)) ER.push([dx, dy]); if (d2 <= RM * RM) DI.push([dx, dy]); }
  // a solid mask's thick pixels (within RM of a pixel whose RM + 0.5 disk is all solid) in its box 4 px out:
  // {x0, y0, w, h, t (1 thick), n}
  const thickOf = (m, x0, y0, x1, y1) => {
    x0 = Math.max(0, x0 - 4); y0 = Math.max(0, y0 - 4); x1 = Math.min(CW - 1, x1 + 4); y1 = Math.min(CH - 1, y1 + 4);
    const w = x1 - x0 + 1, h = y1 - y0 + 1, at = (x, y) => (x >= x0 && y >= y0 && x <= x1 && y <= y1 ? m[y * CW + x] : 0);
    const cen = new Uint8Array(w * h), t = new Uint8Array(w * h);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (!m[y * CW + x]) continue; let ok = 1; for (const [dx, dy] of ER) if (!at(x + dx, y + dy)) { ok = 0; break; } cen[(y - y0) * w + x - x0] = ok; }
    let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!m[y * CW + x]) continue;
      for (const [dx, dy] of DI) { const xx = x + dx - x0, yy = y + dy - y0; if (xx >= 0 && yy >= 0 && xx < w && yy < h && cen[yy * w + xx]) { t[(y - y0) * w + x - x0] = 1; n++; break; } }
    }
    return { x0, y0, w, h, t, n };
  };
  let MB = null;
  HSB.measureBegin = () => { MB = {}; return true; };
  HSB.measureBones = (boss, frames, ids) => {
    const layers = {}, out = [], m = new Uint8Array(N);
    for (const id of ids) layers[id] = layerOf(id).g;
    for (const f of frames) {
      const tx = txOf(boss, f.a), ty = tyOf(boss, f.a), clipPx = f.clipY === null ? Infinity : ty + f.clipY / SC;
      for (const id of ids) begin(lay[id], tx, ty, true);
      const r = draw(boss, f.a, f.hp, layers, false), row = {};
      for (const id of ids) {
        const fr = f.bones[id];
        if (!fr) continue;
        const L = lay[id], d = L.g.getImageData(0, 0, CW, CH).data, q = r.qa[id];
        const bx = boxPx(fr, f.cam, tx, ty, q.box), grow = L.lw / SC / 2 + 1;
        let solid = 0, inside = 0, x0 = CW, y0 = CH, x1 = -1, y1 = -1;
        for (let i = 0, j = 3; i < N; i++, j += 4) {
          m[i] = 0;
          if (d[j] < 128) continue;
          const x = i % CW, y = (i - x) / CW;
          if (x === 0 || y === 0 || x === CW - 1 || y === CH - 1) throw new Error(`${boss} ${id}: drawn to the measuring canvas's edge (t ${f.a.t})`);
          solid++;
          if (x + 1 > bx[0] - grow && x < bx[2] + grow && y + 1 > bx[1] - grow && y < bx[3] + grow) inside++;
          if (y + 0.5 > clipPx) continue;
          m[i] = 1;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
        const T = x1 >= 0 ? thickOf(m, x0, y0, x1, y1) : { x0: 0, y0: 0, w: 0, h: 0, t: new Uint8Array(0), n: 0 };
        (MB[id] = MB[id] || []).push(Object.assign(T, { tx, ty, bones: { [id]: fr }, cam: f.cam, key: f.key, gk: f.gk }));
        row[id] = [solid, inside, T.n];
      }
      out.push(row);
    }
    return out;
  };
  // The fit's balls in the order that adds the most projected recall next (a lazy greedy: a ball's gain
  // only falls as others are taken), over the bone's thick pixels on its measuring frames; it stops when
  // the recall reaches opt.rec, when the best next ball adds under opt.gain of the bone's thick pixels
  // (A3), or at opt.max balls. Answers { total (thick px), frames, picked (ball indices, in order),
  // curve (the recall after each) }.
  HSB.pick = (boss, form, part, id, balls, opt) => {
    const list = MB[id] || [], nb = balls.length / 4;
    let total = 0;
    for (const F of list) { total += F.n; for (let i = 0; i < F.t.length; i++) if (F.t[i]) F.t[i] = 1; }
    const gainOf = gainer(boss, form, part, id, balls, list);
    const ub = new Float64Array(nb), used = new Uint8Array(nb), picked = [], curve = [];
    for (let j = 0; j < nb; j++) ub[j] = gainOf(j, false);
    let cov = 0;
    while (picked.length < opt.max && total) {
      let best = -1;
      for (;;) {
        let j = -1;
        for (let q = 0; q < nb; q++) if (!used[q] && (j < 0 || ub[q] > ub[j])) j = q;
        if (j < 0) break;
        ub[j] = gainOf(j, false);
        let top = true;
        for (let q = 0; q < nb; q++) if (!used[q] && q !== j && ub[q] > ub[j]) { top = false; break; }
        if (top) { best = j; break; }
      }
      if (best < 0 || (picked.length && ub[best] / total < opt.gain)) break;
      gainOf(best, true); used[best] = 1; cov += ub[best];
      picked.push(best); curve.push(cov / total);
      if (cov / total >= opt.rec) break;
    }
    return { total, frames: list.length, picked, curve };
  };
  // The floor top-up's pick (ruling C10-N15 steps 1 and 2), for the bones of one part: bones [{id, balls,
  // taken (the indices the bone keeps already, their px counted as covered), room (how many more it may
  // keep)}], measured only on the frames of the groups in only (the part's groups under the floor). A lazy
  // greedy over all their untaken balls at once takes next the ball that adds the most thick px, until the
  // gains add up to need px or the best adds none. Answers [{id, j, gain}] in the order taken.
  HSB.more = (boss, form, part, bones, only, need) => {
    const ws = new Set(only), C = [], out = [];
    for (const b of bones) {
      const list = (MB[b.id] || []).filter((F) => ws.has(F.gk)), nb = b.balls.length / 4;
      for (const F of list) for (let i = 0; i < F.t.length; i++) if (F.t[i]) F.t[i] = 1;
      const gainOf = gainer(boss, form, part, b.id, b.balls, list), used = new Uint8Array(nb), ub = new Float64Array(nb);
      for (const j of b.taken) { gainOf(j, true); used[j] = 1; }
      for (let j = 0; j < nb; j++) ub[j] = used[j] ? -1 : gainOf(j, false);
      C.push({ id: b.id, gainOf, used, ub, room: b.room });
    }
    // the open ball with the highest bound, but for one (skip): [bone, j], or null
    const top = (skip) => {
      let c = null, j = -1;
      for (const q of C) if (q.room > 0) for (let i = 0; i < q.ub.length; i++) if (!q.used[i] && !(skip && q === skip[0] && i === skip[1]) && (c === null || q.ub[i] > c.ub[j])) { c = q; j = i; }
      return c === null ? null : [c, j];
    };
    let sum = 0;
    while (sum < need) {
      let best = null;
      for (let cand = top(null); cand; cand = top(null)) {
        const [c, j] = cand;
        c.ub[j] = c.gainOf(j, false);
        const next = top(cand);
        if (!next || next[0].ub[next[1]] <= c.ub[j]) { best = cand; break; }
      }
      if (!best || best[0].ub[best[1]] <= 0) break;
      const [c, j] = best, g = c.ub[j];
      c.gainOf(j, true); c.used[j] = 1; c.room--; sum += g;
      out.push({ id: c.id, j, gain: g });
    }
    return out;
  };
  // the thick px ball j of a bone would cover on the frames of list that no taken ball covers (F.t 1 -> 3 while
  // counted; 2 once taken)
  function gainer(boss, form, part, id, balls, list) {
    const touched = [];
    return (j, take) => {
      const script = { bossId: boss, HIT: { [boss]: { [form]: { [part]: { [id]: balls.slice(4 * j, 4 * j + 4) } } } } };
      let g = 0;
      for (const F of list) {
        if (!F.n) continue;
        const pose = { mega: form === 'mega', size: form === 'mega' ? 'S' : form, key: F.key, bones: F.bones, cam: F.cam };
        touched.length = 0;
        HSB.SS.placeSpheres(script, pose, 'hitshapes', (p, cx, cy, r) => {
          const ccx = F.tx + (cx - WFX) / SC - F.x0, ccy = F.ty + cy / SC - F.y0, rr = r / SC, R = Math.ceil(rr);
          for (let y = Math.max(0, Math.floor(ccy - R)); y <= Math.min(F.h - 1, Math.ceil(ccy + R)); y++) for (let x = Math.max(0, Math.floor(ccx - R)); x <= Math.min(F.w - 1, Math.ceil(ccx + R)); x++) {
            const i = y * F.w + x;
            if (F.t[i] === 1 && (x + 0.5 - ccx) * (x + 0.5 - ccx) + (y + 0.5 - ccy) * (y + 0.5 - ccy) <= rr * rr) { F.t[i] = 3; touched.push(i); g++; }
          }
          return false;
        });
        for (const i of touched) F.t[i] = take ? 2 : 1;
      }
      return g;
    };
  }
  HSB.measureEnd = () => { MB = null; return true; };
  window.HSB = HSB;
  return true;
}

// window.HSC, the measure of the floors, shared with test/wb_render.mjs block c10 so both measure alike.
// prep(boss, a, parts, hp, clipY) draws pose a in the world (s.qaWorld) at hp, each part alone, on a
// CW x CH canvas at SC world units a pixel with the pose's ground point at (GX, GY), cuts every row below
// the clip line (clipY, world y, or null: the game shows nothing of the boss there, ruling C10-N13 2.5),
// and keeps per part its solid and thick pixels (thick: within RM of a pixel whose RM + 0.5 disk is all
// that part) and the union of the parts, in the union's box; it answers the frame's index. cover(i,
// circles) measures circles [{part, x, y, r}] (world units, x from WB_FX) on frame i, cut at the same
// line: per part [its circles' px, of them on a drawn boss px, its drawn px, of them under a circle, its
// thick px, of them under a circle].
export function coverLib(cfg) {
  const { WFW, WH, U, SC, CW, CH, GX, GY } = cfg, N = CW * CH;
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = CH;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const RM = 0.075 * U / SC, ER = [], DI = [];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const d2 = dx * dx + dy * dy; if (d2 < (RM + 0.5) * (RM + 0.5)) ER.push([dx, dy]); if (d2 <= RM * RM) DI.push([dx, dy]); }
  // the world frame's projection for a boss, with its arena's ground (HSC.init loads it)
  let GROUND = null;
  const PWS = {};
  const PW = (boss) => PWS[boss] || (PWS[boss] = { x: (x01) => x01 * WFW, y: (y01) => y01 * WH, u: U, ground: (x01) => GROUND.groundY01(window.WB_BOSSES[boss].arena, x01) });
  let frames = [];
  const HSC = {};
  HSC.init = async () => { GROUND = await import('/wb/arena-ground.js'); return true; };
  HSC.reset = () => { frames = []; return true; };
  HSC.prep = (boss, a, parts, hp, clipY) => {
    // the pose's ground point at (GX, GY): a Cratermaw-shaped pose's x01 / groundY01, else the module's groundPoint
    const B = window.WB_BOSSES[boss], gp = a.x01 !== undefined ? [a.x01 * WFW, a.groundY01 * WH] : ((g) => [g.x, g.y])(B.groundPoint({ game: true, pose: a, P: PW(boss) }));
    const tx = GX - gp[0] / SC, ty = GY - gp[1] / SC, solid = {};
    const clipPx = clipY === null || clipY === undefined ? Infinity : ty + clipY / SC;
    let x0 = CW, x1 = -1, y0 = CH, y1 = -1;
    for (const p of parts) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, CW, CH);
      g.setTransform(1 / SC, 0, 0, 1 / SC, tx, ty);
      const s = { game: true, pose: a, P: PW(boss), qaPart: p, qaWorld: true, hp: hp === undefined ? 1 : hp };
      if (a.mega) B.drawMega(g, s); else B.draw(g, s);
      const d = g.getImageData(0, 0, CW, CH).data, m = new Uint8Array(N);
      for (let i = 0, j = 3; i < N; i++, j += 4) {
        if (d[j] < 128) continue;
        const x = i % CW, y = (i - x) / CW;
        if (x === 0 || y === 0 || x === CW - 1 || y === CH - 1) throw new Error(`${boss} ${p}: drawn to the measuring canvas's edge (t ${a.t})`);
        if (y + 0.5 > clipPx) continue;
        m[i] = 1;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
      solid[p] = m;
    }
    // the union's box, 4 px out (the thick test reaches 3)
    if (x1 < 0) { x0 = 0; x1 = -1; y0 = 0; y1 = -1; } else { x0 = Math.max(0, x0 - 4); x1 = Math.min(CW - 1, x1 + 4); y0 = Math.max(0, y0 - 4); y1 = Math.min(CH - 1, y1 + 4); }
    const bw = Math.max(0, x1 - x0 + 1), bh = Math.max(0, y1 - y0 + 1), all = new Uint8Array(bw * bh), out = { tx, ty, clipPx, x0, y0, bw, bh, all, parts: {} };
    for (const p of parts) {
      const m = new Uint8Array(bw * bh), M = solid[p];
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) if (M[(y + y0) * CW + x + x0]) { m[y * bw + x] = 1; all[y * bw + x] = 1; }
      const cen = new Uint8Array(bw * bh), thick = new Uint8Array(bw * bh);
      const at = (x, y) => (x >= 0 && y >= 0 && x < bw && y < bh ? m[y * bw + x] : 0);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { if (!m[y * bw + x]) continue; let ok = 1; for (const [dx, dy] of ER) if (!at(x + dx, y + dy)) { ok = 0; break; } cen[y * bw + x] = ok; }
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) { if (!m[y * bw + x]) continue; for (const [dx, dy] of DI) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < bw && yy < bh && cen[yy * bw + xx]) { thick[y * bw + x] = 1; break; } } }
      out.parts[p] = { m, thick };
    }
    frames.push(out);
    return frames.length - 1;
  };
  HSC.prepMany = (boss, list, parts) => list.map(([a, hp, clipY]) => HSC.prep(boss, a, parts, hp, clipY));
  HSC.cover = (i, circles) => {
    const F = frames[i], parts = Object.keys(F.parts);
    // the region: the union's box and every circle's, above the clip line
    let rx0 = F.x0, ry0 = F.y0, rx1 = F.x0 + F.bw - 1, ry1 = F.y0 + F.bh - 1;
    const cs = circles.map((c) => ({ part: c.part, cx: F.tx + c.x / SC, cy: F.ty + c.y / SC, r: c.r / SC }));
    for (const c of cs) { rx0 = Math.min(rx0, Math.floor(c.cx - c.r - 1)); ry0 = Math.min(ry0, Math.floor(c.cy - c.r - 1)); rx1 = Math.max(rx1, Math.ceil(c.cx + c.r + 1)); ry1 = Math.max(ry1, Math.ceil(c.cy + c.r + 1)); }
    rx0 = Math.max(0, rx0); ry0 = Math.max(0, ry0); rx1 = Math.min(CW - 1, rx1); ry1 = Math.min(CH - 1, ry1);
    const rw = Math.max(0, rx1 - rx0 + 1), rh = Math.max(0, ry1 - ry0 + 1);
    const rast = (pred) => {
      const arr = new Uint8Array(rw * rh);
      for (const c of cs) if (pred(c)) {
        const R = Math.ceil(c.r);
        for (let y = Math.max(ry0, Math.floor(c.cy - R)); y <= Math.min(ry1, Math.ceil(c.cy + R)); y++) {
          if (y + 0.5 > F.clipPx) continue;
          for (let x = Math.max(rx0, Math.floor(c.cx - R)); x <= Math.min(rx1, Math.ceil(c.cx + R)); x++) {
            if ((x + 0.5 - c.cx) * (x + 0.5 - c.cx) + (y + 0.5 - c.cy) * (y + 0.5 - c.cy) <= c.r * c.r) arr[(y - ry0) * rw + x - rx0] = 1;
          }
        }
      }
      return arr;
    };
    const cir = rast(() => true), inBox = (x, y) => x >= F.x0 && y >= F.y0 && x < F.x0 + F.bw && y < F.y0 + F.bh;
    const out = {};
    for (const p of parts) {
      const cirP = rast((c) => c.part === p), { m, thick } = F.parts[p], v = [0, 0, 0, 0, 0, 0];
      for (let y = ry0; y <= ry1; y++) for (let x = rx0; x <= rx1; x++) {
        const r = (y - ry0) * rw + x - rx0, b = inBox(x, y) ? (y - F.y0) * F.bw + x - F.x0 : -1;
        if (cirP[r]) { v[0]++; if (b >= 0 && F.all[b]) v[1]++; }
        if (b >= 0) {
          if (m[b]) { v[2]++; if (cir[r]) v[3]++; }
          if (thick[b]) { v[4]++; if (cir[r]) v[5]++; }
        }
      }
      out[p] = v;
    }
    return out;
  };
  HSC.coverMany = (list) => list.map(([i, circles]) => HSC.cover(i, circles));
  window.HSC = HSC;
  return true;
}

// [precision, recall] of summed measures, a measure with nothing to measure counting as met
export const rates = (v) => [v[0] ? v[1] / v[0] : 1, v[4] ? v[5] / v[4] : 1];

// Installs both page libraries on a fresh art harness page.
export async function pageUp(cdp, port, bosses) {
  const J = JSON.stringify;
  await artHarness(cdp, port, { bosses });
  await cdp.ev(`(${boneLib.toString()})(${J({ WFX: WB_FX, WFW: WB_FW, WH: WB_H, U, ...MEASURE })})`);
  await cdp.ev('HSB.init()');
  await cdp.ev(`(${coverLib.toString()})(${J({ WFW: WB_FW, WH: WB_H, U, ...MEASURE })})`);
  await cdp.ev('HSC.init()');
}

// ---- the frame check (ruling C10-N13 2.3, A4, A5) --------------------------------------------------
// Every frame given (a sample at a stage): poseAt gives BONES's bones, in order; the module's own bone
// frames against poseAt's, within FRAME_TOL relative per number; null exactly when the module's is; the
// projection centre; the key the module drew. Answers { n, err (the largest relative error), bad: [what differs], boxes: {form: {bone:
// union box}} (not hidden), gap (the largest distance, world units, between a bone origin drawn reduced
// and poseAt's, over every 8th frame: report-only, ruling section 3) }.
const relErr = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(a), Math.abs(b));
const originOf = (f, cam) => { const m = f.m, w = f.w !== null ? f.w : cam.D / Math.max(cam.mn * cam.D, cam.D - cam.kz * m[11]); return [cam.ox + m[3] * w, cam.oy + m[7] * w]; };
export async function checkFrames(cdp, boss, list) {
  const J = JSON.stringify, res = { n: 0, err: 0, bad: [], boxes: {}, gap: 0 };
  const bad = (m) => { if (res.bad.length < 50) res.bad.push(m); };
  const allIds = Object.values(SCRIPT.BONES[boss]).flatMap((bs) => Object.keys(bs));
  for (let i = 0; i < list.length; i += 24) {
    const chunk = list.slice(i, i + 24), every8 = chunk.filter((_, j) => (i + j) % 8 === 0);
    const got = await cdp.ev(`HSB.frames(${J(boss)}, ${J(chunk.map((f) => [f.sm.a, f.hp, false]))})`);
    const red = await cdp.ev(`HSB.frames(${J(boss)}, ${J(every8.map((f) => [f.sm.a, f.hp, true]))})`);
    chunk.forEach((f, j) => {
      const sm = f.sm, pose = poseOf(boss, f), form = formOf(pose), r = got[j], where = `${boss} ${sm.src} t ${sm.t} (${form} ${pose.key} stage ${f.stage})`;
      res.n++;
      const kDrawn = KEY_DRAWN[boss](sm.a, r.near);
      if (kDrawn !== pose.key) bad(`${where}: the module drew key ${kDrawn}`);
      for (const k of ['ox', 'oy']) { const e = relErr(r.cam[k], pose.cam[k]); if (e > res.err) res.err = e; if (!(e <= FRAME_TOL)) bad(`${where}: cam.${k} ${r.cam[k]}, poseAt ${pose.cam[k]}`); }
      const box = res.boxes[form] = res.boxes[form] || {};
      const ids = Object.keys(pose.bones);
      if (ids.join() !== allIds.join()) bad(`${where}: poseAt's bones are not BONES's (it lacks ${allIds.filter((id) => !(id in pose.bones)).join(', ') || 'none'}; BONES lacks ${ids.filter((id) => !allIds.includes(id)).join(', ') || 'none'}; or the order differs)`);
      for (const id of ids) {
        const p = pose.bones[id], q = r.qa[id] || null;
        if ((p === null) !== (q === null)) { bad(`${where} ${id}: poseAt ${p === null ? 'null' : 'a frame'}, the module ${q === null ? 'drew none of it' : 'drew it'}`); continue; }
        if (p === null) continue;
        for (let k = 0; k < 12; k++) { const e = relErr(q.m[k], p.m[k]); if (e > res.err) res.err = e; if (!(e <= FRAME_TOL)) { bad(`${where} ${id}: m[${k}] ${q.m[k]}, poseAt ${p.m[k]}`); break; } }
        if ((p.w === null) !== (q.w === null)) bad(`${where} ${id}: w ${q.w}, poseAt ${p.w}`);
        else if (p.w !== null) { const e = relErr(q.w, p.w); if (e > res.err) res.err = e; if (!(e <= FRAME_TOL)) bad(`${where} ${id}: w ${q.w}, poseAt ${p.w}`); }
        if (!sm.hidden && q.box[0] <= q.box[3]) {
          const b = box[id] = box[id] || [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
          for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], q.box[k]); b[k + 3] = Math.max(b[k + 3], q.box[k + 3]); }
        }
      }
      for (const id of Object.keys(r.qa)) if (!(id in pose.bones)) bad(`${where}: the module drew bone ${id}, which poseAt does not give${allIds.includes(id) ? '' : ' (nor does BONES name it)'}`);
    });
    every8.forEach((f, j) => {
      const pose = poseOf(boss, f), q = red[j];
      for (const id of Object.keys(pose.bones)) {
        const p = pose.bones[id], qq = q.qa[id];
        if (!p || !qq) continue;
        const [x0, y0] = originOf(p, pose.cam), [x1, y1] = originOf(qq, Object.assign({}, pose.cam, q.cam));
        res.gap = Math.max(res.gap, Math.hypot(x1 - x0, y1 - y0));
      }
    });
  }
  return res;
}

// ---- the fit -------------------------------------------------------------------------------------
// The exact squared distance, in cells, from each kept cell to the nearest cell that is not kept
// (Felzenszwalb and Huttenlocher, separable over x, y and z; i = (z ny + y) nx + x).
export function edt3(kept, nx, ny, nz) {
  const n3 = nx * ny * nz, INF = 1e20, D = new Float64Array(n3);
  for (let i = 0; i < n3; i++) D[i] = kept[i] ? INF : 0;
  const n = Math.max(nx, ny, nz), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (len, base, stride) => {
    for (let q = 0; q < len; q++) f[q] = D[base + q * stride];
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let q = 0; q < len; q++) D[base + q * stride] = d[q];
  };
  for (let zz = 0; zz < nz; zz++) for (let y = 0; y < ny; y++) pass(nx, (zz * ny + y) * nx, 1);
  for (let zz = 0; zz < nz; zz++) for (let x = 0; x < nx; x++) pass(ny, zz * ny * nx + x, nx);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) pass(nz, y * nx + x, nx * ny);
  return D;
}
// The inscribed balls of a bone's kept cells, in the order they are taken (section 4 above): balls
// [x, y, z, r, ...] in whole world units of the bone's frame (centre rounded, radius floored), the
// thick cells and the share of them all the balls cover in 3D. The grid's outer layer is never kept;
// the fit runs on the kept cells' box, 2 cells out (the crop: the distances and balls are the same). A plate
// (kind 'plate') is fitted in its one layer of cells, in 2D, its balls at z 0.
export function fitBalls(kept0, G0, cap = MAX_BALLS, kind = 'solid') {
  const C = cropOf(kept0, G0, kind === 'plate');
  if (!C) return { balls: [], thick: 0, kept: 0 };
  const { kept, D, G, nx, ny, nz, n3, nKept } = C, RM = R_MIN / SCALE, R2 = (RM + 0.5) * (RM + 0.5);
  // the thick cells: within R_MIN of a centre whose inscribed ball is at least R_MIN
  const core = new Uint8Array(n3);
  for (let i = 0; i < n3; i++) core[i] = D[i] >= R2 ? 0 : 1;
  const DC = edt3(core, nx, ny, nz), thick = new Uint8Array(n3);
  let total = 0, dmax = 0;
  for (let i = 0; i < n3; i++) { if (kept[i] && DC[i] <= RM * RM) { thick[i] = 1; total++; } if (kept[i] && D[i] > dmax) dmax = D[i]; }
  if (!total) return { balls: [], thick: 0, kept: nKept };
  const cov = new Uint8Array(n3), balls = [];
  let covered = 0;
  const add = (best, bd) => {
    const r = Math.sqrt(bd) - 0.5, ix = best % nx, rr = (best - ix) / nx, iy = rr % ny, iz = (rr - iy) / ny, R = Math.ceil(r);
    for (let z = Math.max(0, iz - R); z <= Math.min(nz - 1, iz + R); z++) for (let y = Math.max(0, iy - R); y <= Math.min(ny - 1, iy + R); y++) for (let x = Math.max(0, ix - R); x <= Math.min(nx - 1, ix + R); x++) {
      const i = (z * ny + y) * nx + x;
      if (!cov[i] && (x - ix) * (x - ix) + (y - iy) * (y - iy) + (z - iz) * (z - iz) <= r * r) { cov[i] = 1; if (thick[i]) covered++; }
    }
    balls.push(Math.round(G.o[0] + (ix + 0.5) * SCALE), Math.round(G.o[1] + (iy + 0.5) * SCALE), Math.round(G.o[2] + (iz + 0.5) * SCALE), Math.floor(r * SCALE));
  };
  // the greedy phase: the widest uncovered centre, while it is at least R_MIN
  while (balls.length < cap * 4 && covered < total) {
    let best = -1, bd = 0;
    for (let i = 0; i < n3; i++) if (kept[i] && !cov[i] && D[i] > bd) { bd = D[i]; best = i; }
    if (best < 0 || Math.sqrt(bd) - 0.5 < RM) break;
    add(best, bd);
  }
  // the fallback (ruling C10-N7 (5), in 3D): the first uncovered thick cell, reached by the widest centre
  // whose ball holds it (one always does: that is what thick means)
  const RR = Math.ceil(Math.sqrt(dmax));
  let from = 0;
  while (balls.length < cap * 4 && covered < total) {
    while (from < n3 && !(thick[from] && !cov[from])) from++;
    if (from >= n3) break;
    const tx = from % nx, tr = (from - tx) / nx, ty = tr % ny, tz = (tr - ty) / ny;
    let best = -1, bd = 0;
    for (let z = Math.max(0, tz - RR); z <= Math.min(nz - 1, tz + RR); z++) for (let y = Math.max(0, ty - RR); y <= Math.min(ny - 1, ty + RR); y++) for (let x = Math.max(0, tx - RR); x <= Math.min(nx - 1, tx + RR); x++) {
      const i = (z * ny + y) * nx + x;
      if (!kept[i] || D[i] < R2 || D[i] <= bd) continue;
      const r = Math.sqrt(D[i]) - 0.5;
      if ((x - tx) * (x - tx) + (y - ty) * (y - ty) + (z - tz) * (z - tz) <= r * r) { bd = D[i]; best = i; }
    }
    if (best < 0) throw new Error(`hitshapes: no centre reaches the thick cell (${tx}, ${ty}, ${tz})`);
    add(best, bd);
  }
  return { balls, thick: total, kept: nKept, cover3: covered / total };
}
// A bone's kept cells cropped to their box 2 cells out (the grid's outer layer is never kept) and their exact
// distance transform: { kept, D, G (the crop's grid), nx, ny, nz, n3, nKept }, or null when none is kept. A
// plate's crop is its one layer of cells (plateGrid's middle one, centred on z 0): no cell out across it, so the
// transform is the plane's.
function cropOf(kept0, G0, plate = false) {
  const [mx, my, mz] = G0.n;
  let x0 = mx, y0 = my, z0 = mz, x1 = -1, y1 = -1, z1 = -1;
  for (let iz = 1; iz < mz - 1; iz++) for (let iy = 1; iy < my - 1; iy++) for (let ix = 1; ix < mx - 1; ix++) {
    if (!kept0[(iz * my + iy) * mx + ix]) continue;
    if (ix < x0) x0 = ix; if (ix > x1) x1 = ix; if (iy < y0) y0 = iy; if (iy > y1) y1 = iy; if (iz < z0) z0 = iz; if (iz > z1) z1 = iz;
  }
  if (x1 < 0) return null;
  x0 -= 2; y0 -= 2; x1 += 2; y1 += 2;
  if (!plate) { z0 -= 2; z1 += 2; } else if (z0 !== 1 || z1 !== 1 || mz !== 3) throw new Error('hitshapes: a plate\'s cells are one layer, the middle of 3');
  const nx = x1 - x0 + 1, ny = y1 - y0 + 1, nz = z1 - z0 + 1, n3 = nx * ny * nz, kept = new Uint8Array(n3);
  const G = { o: [G0.o[0] + x0 * SCALE, G0.o[1] + y0 * SCALE, G0.o[2] + z0 * SCALE], n: [nx, ny, nz] };
  for (let iz = 0; iz < nz; iz++) for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
    const X0 = ix + x0, Y0 = iy + y0, Z0 = iz + z0;
    if (X0 < 1 || Y0 < 1 || Z0 < 1 || X0 > mx - 2 || Y0 > my - 2 || Z0 > mz - 2) continue;
    kept[(iz * ny + iy) * nx + ix] = kept0[(Z0 * my + Y0) * mx + X0];
  }
  let nKept = 0;
  for (let i = 0; i < n3; i++) nKept += kept[i];
  return { kept, D: edt3(kept, nx, ny, nz), G, nx, ny, nz, n3, nKept };
}
// The floor top-up's denser tier for one bone (ruling C10-N15 step 2): an inscribed ball on every kept cell
// whose own ball is at least R_MIN (so rows across a flat face, not only its medial line) that is not one of the
// fit's balls (have), on the finest lattice of the bone's grid (every cell, then every 2nd, 3rd, ... in each
// axis) that gives at most room of them; in the fit's units and rounding (a plate's lattice is its plane's).
// Answers [x, y, z, r, ...].
export function denseBalls(kept0, G0, have, room, kind = 'solid') {
  const plate = kind === 'plate', C = room > 0 ? cropOf(kept0, G0, plate) : null;
  if (!C) return [];
  const { kept, D, G, nx, ny, n3 } = C, RM = R_MIN / SCALE, R2 = (RM + 0.5) * (RM + 0.5), seen = new Set(), cells = [];
  for (let i = 0; i < have.length; i += 4) seen.add(have[i] + ',' + have[i + 1] + ',' + have[i + 2]);
  for (let i = 0; i < n3; i++) {
    if (!kept[i] || D[i] < R2) continue;
    const ix = i % nx, rr = (i - ix) / nx, iy = rr % ny, iz = (rr - iy) / ny;
    const b = [Math.round(G.o[0] + (ix + 0.5) * SCALE), Math.round(G.o[1] + (iy + 0.5) * SCALE), Math.round(G.o[2] + (iz + 0.5) * SCALE), Math.floor((Math.sqrt(D[i]) - 0.5) * SCALE)];
    // the cell's index on the bone's whole grid (whole multiples of the pitch), so the lattice is the grid's
    if (!seen.has(b[0] + ',' + b[1] + ',' + b[2])) cells.push([G.o[0] / SCALE + ix, G.o[1] / SCALE + iy, G.o[2] / SCALE + iz, b]);
  }
  const on = (v, st) => ((v % st) + st) % st === 0;
  for (let st = 1; ; st++) {
    const pick = cells.filter(([a, b, c]) => on(a, st) && on(b, st) && (plate || on(c, st)));
    if (pick.length <= room) return pick.flatMap((c) => c[3]);
  }
}
const unbits = (b64, n3) => { const s = Buffer.from(b64, 'base64'), m = new Uint8Array(n3); for (let i = 0; i < n3; i++) m[i] = (s[i >> 3] >> (i & 7)) & 1; return m; };
// a bone's cell grid over a union box, 2 cells out, on whole multiples of the pitch
const gridOf = (b) => {
  const o = [0, 1, 2].map((k) => (Math.floor(b[k] / SCALE) - 2) * SCALE);
  return { o, n: [0, 1, 2].map((k) => Math.floor(b[k + 3] / SCALE) - o[k] / SCALE + 3) };
};
// a plate's: the same across its plane, and across it three cells centred on z 0 (the outer two never kept, as
// every grid's outer layer; its frame's third column is 0, so a cell's z never moves its projection)
const plateGrid = (b) => {
  if (b[2] !== 0 || b[5] !== 0) throw new Error(`hitshapes: a plate's box spans z ${b[2]} to ${b[5]} (it is 0)`);
  const G = gridOf(b);
  return { o: [G.o[0], G.o[1], -1.5 * SCALE], n: [G.n[0], G.n[1], 3] };
};
// a plate's in-plane aspect b / a on screen: the singular values' ratio of its frame's screen rows on its plane
export function plateAspect(m) {
  const a = m[0], b = m[1], c = m[4], d = m[5], s = a * a + b * b + c * c + d * d, det = Math.abs(a * d - b * c);
  const hi = Math.sqrt((s + Math.sqrt(Math.max(0, s * s - 4 * det * det))) / 2);
  return hi > 0 ? det / hi / hi : 0;
}
// a frame's bones as a carve frame votes with them: a plate seen more edge-on than PLATE_ASPECT draws but does not
// vote (null on the copy); every other bone as it is
const voters = (bones, plates) => {
  if (!plates.length) return bones;
  const out = Object.assign({}, bones);
  for (const id of plates) if (out[id] && plateAspect(out[id].m) < PLATE_ASPECT) out[id] = null;
  return out;
};

// ---- the run -------------------------------------------------------------------------------------
// The measure of a boss's volumes on its groups' measuring frames (section 5 above), through
// bossCirclesAt on a pose view: { agg: Map gk -> {part: [6 sums]}, frames: Map gk -> n, maxPlaced,
// meanPlaced (circles a placement, before the clip drops the sunk ones) }.
export async function measure(cdp, boss, groups, HIT, tick = () => {}) {
  const J = JSON.stringify, PARTS = SCRIPT.PARTS[boss], agg = new Map(), frames = new Map();
  let maxPlaced = 0, sumPlaced = 0, nPlaced = 0;
  for (const [gk, list] of groups) {
    const ev = evalFrames(list), a = Object.fromEntries(PARTS.map((p) => [p, [0, 0, 0, 0, 0, 0]]));
    await cdp.ev('HSC.reset()');
    for (let i = 0; i < ev.length; i += 6) {
      const ch = ev.slice(i, i + 6), poses = ch.map((f) => poseOf(boss, f));
      const idx = await cdp.ev(`HSC.prepMany(${J(boss)}, ${J(ch.map((f, j) => [f.sm.a, f.hp, poses[j].clip === null ? null : poses[j].clip * WB_H]))}, ${J(PARTS)})`);
      const jobs = ch.map((f, j) => {
        const pose = poses[j], view = { bossId: boss, s: null, poseAt: () => pose, HIT };
        let n = 0;
        placeSpheres(view, pose, 'hitshapes', () => { n++; return false; });
        maxPlaced = Math.max(maxPlaced, n); sumPlaced += n; nPlaced++;
        return [idx[j], bossCirclesAt(view, 0).map((c) => ({ part: c.part, x: c.x - WB_FX, y: c.y, r: c.r }))];
      });
      const res = await cdp.ev(`HSC.coverMany(${J(jobs)})`);
      for (const r of res) for (const p of PARTS) for (let q = 0; q < 6; q++) a[p][q] += r[p][q];
    }
    agg.set(gk, a); frames.set(gk, ev.length);
    tick();
  }
  return { agg, frames, maxPlaced, meanPlaced: nPlaced ? sumPlaced / nPlaced : 0 };
}

// The floors (A13) on a measure: { fails: [...], low: [(group, part)s at 90-95% precision], unmeasured,
// parts: {part: [precision, recall]}, rows: [{gk, part, frames, prec, rec, C, T}] }.
export function floors(boss, m) {
  const PARTS = SCRIPT.PARTS[boss], tot = Object.fromEntries(PARTS.map((p) => [p, [0, 0, 0, 0, 0, 0]]));
  const rows = [], fails = [], low = [], unmeasured = [];
  for (const [gk, a] of m.agg) for (const p of PARTS) {
    const v = a[p], [prec, rec] = rates(v);
    for (let q = 0; q < 6; q++) tot[p][q] += v[q];
    if (!v[0] && !v[4]) { unmeasured.push(`${gk} ${p}`); continue; }
    const row = { gk, part: p, frames: m.frames.get(gk), prec, rec, C: v[0], T: v[4] };
    rows.push(row);
    if (v[0] && prec < FLOOR.low) fails.push(`${boss} ${gk} ${p}: ${(100 * prec).toFixed(1)}% of the circles' area on drawn boss pixels (at least ${100 * FLOOR.low}%)`);
    else if (v[0] && prec < FLOOR.prec) low.push(row);
    if (v[4] && rec < FLOOR.rec) fails.push(`${boss} ${gk} ${p}: ${(100 * rec).toFixed(1)}% of the thick drawn pixels covered (at least ${100 * FLOOR.rec}%)`);
  }
  if (low.length > FLOOR.share * rows.length) fails.push(`${boss}: ${low.length} of ${rows.length} measured (group, part)s at 90-95% precision (at most ${100 * FLOOR.share}%)`);
  const parts = {};
  for (const p of PARTS) {
    const [prec, rec] = rates(tot[p]);
    parts[p] = [prec, rec];
    if (prec < FLOOR_PART.prec) fails.push(`${boss} ${p}: ${(100 * prec).toFixed(1)}% on the boss over its groups (at least ${100 * FLOOR_PART.prec}%)`);
    if (rec < FLOOR_PART.rec) fails.push(`${boss} ${p}: ${(100 * rec).toFixed(1)}% covered over its groups (at least ${100 * FLOOR_PART.rec}%)`);
  }
  return { fails, low, unmeasured, parts, rows };
}

// The floor top-up (ruling C10-N15; section 4b above) on the measure m of the fit's volumes: false when no
// (group, part) is under the recall floor (it never runs; the volumes stay the fit's), else true once it has
// run. vols (HIT[boss]) and fits (form -> bone -> {cand, picked, G, b64}) grow in place; info.topup lists every
// sphere, tier and margin added; m.agg follows the groups it measures again.
async function topUp(cdp, boss, groups, vols, fits, m, info, log, deadline) {
  const J = JSON.stringify;
  const under = () => {
    const out = [];
    for (const [gk, a] of m.agg) for (const [part, v] of Object.entries(a)) if (v[4] && rates(v)[1] < FLOOR.rec) out.push({ gk, form: gk.split('|')[0], part, need: Math.ceil(FLOOR.rec * v[4]) - v[5] });
    return out;
  };
  let fail = under();
  if (!fail.length) return false;
  const T = info.topup = { start: fail.map((c) => `${c.gk} ${c.part}`), added: [], tiers: [], margins: [], left: [] };
  const remeasure = async (gks) => {
    const ms = await measure(cdp, boss, new Map(gks.map((gk) => [gk, groups.get(gk)])), { [boss]: vols });
    for (const [gk, a] of ms.agg) m.agg.set(gk, a);
    return ms;
  };
  const count = (form) => Object.values(vols[form]).reduce((s, bs) => s + Object.values(bs).reduce((q, l) => q + l.length / 4, 0), 0);
  const cells = (form) => [...new Set(fail.filter((c) => c.form === form).map((c) => c.part))];
  // steps 1 and 2: rounds of the best projected gain over the failing groups' measuring frames, then a measure
  for (const step of [1, 2]) {
    if (step === 2) {
      // every bone of a part still under the floor has no candidate left that adds anything there (step 1 ran
      // until none did): each with room gets its denser tier
      for (const form of [...new Set(fail.map((c) => c.form))]) for (const [part, id] of bonesOf(boss, form)) {
        const F = fits[form][id];
        if (!F || !cells(form).includes(part) || F.picked.length >= MAX_BALLS) continue;
        const add = denseBalls(unbits(F.b64, F.G.n[0] * F.G.n[1] * F.G.n[2]), F.G, F.cand, CAND - F.cand.length / 4, F.kind);
        T.tiers.push({ form, id, had: F.cand.length / 4, added: add.length / 4 });
        F.cand = F.cand.concat(add); F.dense = true;
      }
    }
    for (let round = 1; fail.length; round++) {
      let added = 0;
      for (const form of [...new Set(fail.map((c) => c.form))]) {
        const mine = fail.filter((c) => c.form === form), parts = cells(form), gks = [...new Set(mine.map((c) => c.gk))];
        const bones = bonesOf(boss, form).filter(([part, id]) => parts.includes(part) && fits[form][id]), ids = bones.map(([, id]) => id);
        await cdp.ev('HSB.measureBegin()');
        try {
          for (const gk of gks) {
            const ev = evalFrames(groups.get(gk)).map((f) => { const p = poseOf(boss, f); return { gk, a: f.sm.a, hp: f.hp, bones: p.bones, cam: p.cam, key: p.key, clipY: p.clip === null ? null : p.clip * WB_H }; });
            for (let i = 0; i < ev.length; i += 6) await cdp.ev(`HSB.measureBones(${J(boss)}, ${J(ev.slice(i, i + 6))}, ${J(ids)})`);
          }
          for (const part of parts) {
            const own = mine.filter((c) => c.part === part), arg = bones.filter(([p]) => p === part).map(([, id]) => ({ id, balls: fits[form][id].cand, taken: fits[form][id].picked, room: MAX_BALLS - fits[form][id].picked.length }));
            const res = await cdp.ev(`HSB.more(${J(boss)}, ${J(form)}, ${J(part)}, ${J(arg)}, ${J(own.map((c) => c.gk))}, ${J(own.reduce((s, c) => s + c.need, 0))})`);
            for (const r of res) {
              const F = fits[form][r.id], ball = F.cand.slice(4 * r.j, 4 * r.j + 4);
              F.picked.push(r.j); vols[form][part][r.id].push(...ball); added++;
              T.added.push({ form, step, round, id: r.id, ball, gain: r.gain, tier: r.j >= F.of });
            }
          }
        } finally { await cdp.ev('HSB.measureEnd()'); }
        info.spheres[form] = count(form);
        if (info.spheres[form] > MAX_FORM) throw new Error(`${boss} form ${form}: ${info.spheres[form]} spheres after the floor top-up (at most ${MAX_FORM}, ruling C10-N13 A2)`);
      }
      if (!added) break;
      await remeasure([...new Set(fail.map((c) => c.gk))]);
      fail = under();
      log(`${boss}: floor top-up step ${step} round ${round}: ${added} spheres, ${fail.length} (group, part)s under the floor`);
      deadline();
    }
    if (!fail.length) return true;
  }
  // step 3: the smallest margin that clears a part's cells in a form while its precision holds at 95% in every
  // group of that form
  for (const [form, part] of [...new Set(fail.map((c) => c.form + '|' + c.part))].map((k) => k.split('|'))) {
    const ids = Object.keys(vols[form][part]).filter((id) => vols[form][part][id].length), keep = Object.fromEntries(ids.map((id) => [id, vols[form][part][id]]));
    const gks = [...groups.keys()].filter((gk) => gk.startsWith(form + '|')), mine = fail.filter((c) => c.form === form && c.part === part);
    let won = null;
    for (const mg of MARGINS) {
      for (const id of ids) vols[form][part][id] = keep[id].map((v, i) => (i % 4 === 3 ? v + mg : v));
      const ms = await remeasure(gks), rate = (gk) => rates(ms.agg.get(gk)[part]);
      const prec = gks.filter((gk) => ms.agg.get(gk)[part][0]).map((gk) => rate(gk)[0]);
      deadline();
      if (mine.every((c) => rate(c.gk)[1] >= FLOOR.rec) && prec.every((p) => p >= FLOOR.prec)) { won = { form, part, bones: ids, margin: mg, cells: mine.map((c) => `${c.gk} ${part} ${pct(rate(c.gk)[1])}% covered, ${pct(rate(c.gk)[0])}% on the boss`), prec: Math.min(...prec) }; break; }
    }
    if (won) { T.margins.push(won); log(`${boss}: floor top-up step 3: ${form} ${part} margin ${won.margin} world units`); continue; }
    for (const id of ids) vols[form][part][id] = keep[id];
    await remeasure(gks);
  }
  fail = under();
  T.left = fail.map((c) => `${c.gk} ${c.part}`);
  return true;
}

// The per-part top-up (ruling C10-N22 (1); section 4c above) on the measure m after the floor top-up: false when
// no part is under the per-part recall floor (it never runs; the volumes stay as they are), else true once it has
// run. For each such part, in rounds: each form's best picks from the part's bones' candidates for the part's
// whole shortfall (HSB.more over all that form's groups of the part), merged by gain across the forms (each
// form's picks a prefix of its own), until they add up to the shortfall; then the forms touched measured again.
// Step 2 gives each of the part's bones with room its denser tier (once; 4b's step 2 may have given it) and runs
// the rounds again; step 3 the margins, form by form. vols and fits grow in place; info.partTopup lists every
// sphere, tier and margin added; m.agg follows the groups it measures again.
async function partTopUp(cdp, boss, groups, vols, fits, m, info, log, deadline) {
  const J = JSON.stringify, PARTS = SCRIPT.PARTS[boss];
  const total = (part, form = null) => {
    let T = 0, Cv = 0;
    for (const [gk, a] of m.agg) if (form === null || gk.startsWith(form + '|')) { T += a[part][4]; Cv += a[part][5]; }
    return [T, Cv];
  };
  const need = (part) => { const [T, Cv] = total(part); return T ? Math.ceil(FLOOR_PART.rec * T) - Cv : 0; };
  const rec = (part) => { const [T, Cv] = total(part); return T ? Cv / T : 1; };
  const fail = PARTS.filter((p) => need(p) > 0);
  if (!fail.length) return false;
  const P = info.partTopup = { start: fail.map((p) => `${p} ${pct(rec(p))}%`), added: [], tiers: [], margins: [], left: [] };
  const remeasure = async (gks) => {
    const ms = await measure(cdp, boss, new Map(gks.map((gk) => [gk, groups.get(gk)])), { [boss]: vols });
    for (const [gk, a] of ms.agg) m.agg.set(gk, a);
    return ms;
  };
  const count = (form) => Object.values(vols[form]).reduce((s, bs) => s + Object.values(bs).reduce((q, l) => q + l.length / 4, 0), 0);
  const formGks = (form) => [...groups.keys()].filter((gk) => gk.startsWith(form + '|'));
  for (const part of fail) {
    const forms = FORMS.filter((f) => total(part, f)[0] > 0);
    for (const step of [1, 2]) {
      if (need(part) <= 0) break;
      if (step === 2) {
        for (const form of forms) for (const [p, id] of bonesOf(boss, form)) {
          const F = fits[form][id];
          if (p !== part || !F || F.dense || F.picked.length >= MAX_BALLS) continue;
          const add = denseBalls(unbits(F.b64, F.G.n[0] * F.G.n[1] * F.G.n[2]), F.G, F.cand, CAND - F.cand.length / 4, F.kind);
          P.tiers.push({ form, id, had: F.cand.length / 4, added: add.length / 4 });
          F.cand = F.cand.concat(add); F.dense = true;
        }
      }
      for (let round = 1; need(part) > 0; round++) {
        const want = need(part), picks = [];
        for (const form of forms) {
          const bones = bonesOf(boss, form).filter(([p, id]) => p === part && fits[form][id]), ids = bones.map(([, id]) => id);
          const gks = formGks(form).filter((gk) => m.agg.get(gk)[part][4]);
          if (!ids.length || !gks.length) continue;
          await cdp.ev('HSB.measureBegin()');
          try {
            for (const gk of gks) {
              const ev = evalFrames(groups.get(gk)).map((f) => { const p = poseOf(boss, f); return { gk, a: f.sm.a, hp: f.hp, bones: p.bones, cam: p.cam, key: p.key, clipY: p.clip === null ? null : p.clip * WB_H }; });
              for (let i = 0; i < ev.length; i += 6) await cdp.ev(`HSB.measureBones(${J(boss)}, ${J(ev.slice(i, i + 6))}, ${J(ids)})`);
            }
            const arg = bones.map(([, id]) => ({ id, balls: fits[form][id].cand, taken: fits[form][id].picked, room: MAX_BALLS - fits[form][id].picked.length }));
            const res = await cdp.ev(`HSB.more(${J(boss)}, ${J(form)}, ${J(part)}, ${J(arg)}, ${J(gks)}, ${J(want)})`);
            picks.push(res.map((r) => Object.assign(r, { form })));
          } finally { await cdp.ev('HSB.measureEnd()'); }
          deadline();
        }
        // the greedy over all the part's groups: the best next pick of any form, until the shortfall is met
        const at = picks.map(() => 0), take = [];
        for (let sum = 0; sum < want;) {
          let b = -1;
          for (let q = 0; q < picks.length; q++) if (at[q] < picks[q].length && (b < 0 || picks[q][at[q]].gain > picks[b][at[b]].gain)) b = q;
          if (b < 0) break;
          const r = picks[b][at[b]++];
          take.push(r); sum += r.gain;
        }
        if (!take.length) break;
        for (const r of take) {
          const F = fits[r.form][r.id], ball = F.cand.slice(4 * r.j, 4 * r.j + 4);
          F.picked.push(r.j); vols[r.form][part][r.id].push(...ball);
          P.added.push({ form: r.form, step, round, id: r.id, ball, gain: r.gain, tier: r.j >= F.of });
        }
        const touched = [...new Set(take.map((r) => r.form))];
        for (const form of touched) {
          info.spheres[form] = count(form);
          if (info.spheres[form] > MAX_FORM) throw new Error(`${boss} form ${form}: ${info.spheres[form]} spheres after the per-part top-up (at most ${MAX_FORM}, ruling C10-N13 A2)`);
        }
        await remeasure(touched.flatMap(formGks));
        log(`${boss}: per-part top-up ${part} step ${step} round ${round}: ${take.length} spheres (${touched.join(', ')}), ${pct(rec(part))}% covered over its groups`);
        deadline();
      }
    }
    // step 3: form by form, the most thick pixels first, the smallest margin on the part's bones there that clears
    // the part while every (group, part) of it in that form keeps 95% precision; when none clears it, the widest
    // that keeps that precision, and on to the next form
    for (const form of forms.slice().sort((p, q) => total(part, q)[0] - total(part, p)[0])) {
      if (need(part) <= 0) break;
      const ids = Object.keys(vols[form][part]).filter((id) => vols[form][part][id].length), keep = Object.fromEntries(ids.map((id) => [id, vols[form][part][id]]));
      const gks = formGks(form);
      const grow = (mg) => { for (const id of ids) vols[form][part][id] = mg ? keep[id].map((v, i) => (i % 4 === 3 ? v + mg : v)) : keep[id]; };
      let best = null, cur = 0;
      for (const mg of MARGINS) {
        grow(cur = mg);
        const ms = await remeasure(gks), prec = gks.filter((gk) => ms.agg.get(gk)[part][0]).map((gk) => rates(ms.agg.get(gk)[part])[0]);
        deadline();
        if (!prec.every((q) => q >= FLOOR.prec)) continue;
        best = { form, part, bones: ids, margin: mg, prec: Math.min(...prec), rec: rec(part) };
        if (need(part) <= 0) break;
      }
      if (!best) { grow(0); await remeasure(gks); continue; }
      if (cur !== best.margin) { grow(best.margin); await remeasure(gks); best.rec = rec(part); }
      P.margins.push(best);
      log(`${boss}: per-part top-up step 3: ${form} ${part} margin ${best.margin} world units, ${pct(best.rec)}% covered over its groups`);
    }
  }
  P.left = PARTS.filter((p) => need(p) > 0).map((p) => `${p} ${pct(rec(p))}%`);
  return true;
}

// One boss: { vols (HIT[boss]), info }.
export async function generateBoss(cdp, boss, { log = () => {} } = {}) {
  const J = JSON.stringify, t0 = Date.now(), PARTS = SCRIPT.PARTS[boss];
  const deadline = () => { if (Date.now() - t0 > GEN_MS) throw new Error(`${boss}: the generation overran ${GEN_MS / 60000} min (ruling C10-N13 A4)`); };
  const info = { frames: null, weak: { n: 0, bad: [] }, unreached: [], thin: [], bones: [], contain: {}, zeroPx: 0, groups: 0, carve: 0, evals: 0, spheres: {} };
  const { out, weak } = samples(boss);
  for (const q of weak) {
    const c = await cdp.ev(`HSB.core(${J(boss)}, ${J(q.a)})`);
    const grow = WEAK_GROW[boss](q.a);
    info.weak.n++;
    const dx = Math.abs(c.x01 - q.w.x01), dy = Math.abs(c.y01 - q.w.y01), dr = Math.abs(c.r01 * grow - q.w.r01);
    if (!(dx < 1e-9 && dy < 1e-9 && dr < 1e-9)) info.weak.bad.push(`${boss} ${q.where}: weakSpotAt (${q.w.x01}, ${q.w.y01}, ${q.w.r01}), the core (${c.x01}, ${c.y01}, ${c.r01 * grow})`);
  }
  if (info.weak.bad.length) throw new Error(`weakSpotAt is not the module's core:\n  ${info.weak.bad.slice(0, 5).join('\n  ')}`);
  const { groups, unreached } = groupsOf(boss, out);
  info.unreached = unreached; info.groups = groups.size;
  // every sample (each at its first stage) and every densified one: the frame check
  const all = new Map();
  for (const sm of out) { const [st, hp] = stagesOf(boss, sm.mega, sm.phase)[0]; all.set(sm, frameOf(sm, st, hp)); }
  for (const list of groups.values()) for (const f of list) if (!all.has(f.sm)) all.set(f.sm, f);
  const fc = await checkFrames(cdp, boss, [...all.values()]);
  info.frames = { n: fc.n, err: fc.err, gap: fc.gap };
  if (fc.bad.length) throw new Error(`the module's bone frames are not poseAt's:\n  ${fc.bad.slice(0, 8).join('\n  ')}`);
  log(`${boss}: ${fc.n} samples checked, frames within ${fc.err.toExponential(2)}; ${groups.size} groups (${Math.round((Date.now() - t0) / 1000)} s)`);
  // (task C10e) a bone drawn only from a later damage stage (the Warden's stump from stage 4, its mega form's snapped
  // fin from stage 3) is in no sample's first stage, so the check above gives it no box and it would get no volume
  // although it is drawn and the groups at its stage hold it (spec 5.8: a drawn piece is hittable; ruling C10-N22
  // (1)). Such a bone's box comes from the groups' frames at their own stages, checked the same way. A bone the
  // check above boxed keeps that box, so a boss with no such bone is unchanged
  if (FORMS.some((form) => bonesOf(boss, form).some(([, id]) => !(fc.boxes[form] || {})[id]))) {
    const late = [], had = new Map();
    for (const f of all.values()) had.set(f.sm, new Set([f.stage]));
    for (const list of groups.values()) for (const f of list) { const st = had.get(f.sm); if (!st.has(f.stage)) { st.add(f.stage); late.push(f); } }
    const fl = await checkFrames(cdp, boss, late);
    if (fl.bad.length) throw new Error(`the module's bone frames are not poseAt's (at their later stages):\n  ${fl.bad.slice(0, 8).join('\n  ')}`);
    const got = [];
    for (const [form, bx] of Object.entries(fl.boxes)) for (const [id, b] of Object.entries(bx)) {
      const o = fc.boxes[form] = fc.boxes[form] || {};
      if (!o[id]) { o[id] = b; got.push(`${form} ${id}`); }
    }
    info.frames.late = { n: fl.n, err: fl.err, boxed: got };
    log(`${boss}: ${fl.n} frames at their later stages checked, within ${fl.err.toExponential(2)}; boxed from them: ${got.join(', ') || 'none'}`);
  }
  deadline();
  const vols = {}, fits = {};
  for (const form of FORMS) {
    const bones = bonesOf(boss, form), gks = [...groups.keys()].filter((gk) => gk.startsWith(form + '|'));
    vols[form] = Object.fromEntries(PARTS.map((p) => [p, {}]));
    fits[form] = {};
    if (!gks.length) throw new Error(`${boss} form ${form}: no group reached`);
    const grids = {}, plates = bones.filter(([, , kind]) => kind === 'plate').map(([, id]) => id);
    for (const [, id, kind] of bones) {
      const b = (fc.boxes[form] || {})[id];
      if (b) grids[id] = kind === 'plate' ? plateGrid(b) : gridOf(b);
    }
    // the carve, group by group (a group's frames go in chunks; its misses carry over until it ends)
    await cdp.ev(`HSB.carveBegin(${J(grids)})`);
    for (const gk of gks) {
      const fr = carveFrames(groups.get(gk)).map((f) => { const p = poseOf(boss, f); return { a: f.sm.a, hp: f.hp, bones: voters(p.bones, plates), cam: p.cam }; });
      const allow = {};
      for (const id of Object.keys(grids)) {
        const n = fr.filter((f) => f.bones[id]).length;
        if (n >= VOTE) allow[id] = n - Math.ceil(KEEP * n - 1e-9);
      }
      info.carve += fr.length;
      if (!Object.keys(allow).length) continue;
      for (let i = 0; i < fr.length; i += 12) await cdp.ev(`HSB.carveGroup(${J(boss)}, ${J(fr.slice(i, i + 12))}, ${J(allow)})`);
      await cdp.ev(`HSB.carveGroup(${J(boss)}, [], ${J(allow)})`);
      deadline();
    }
    const carved = await cdp.ev('HSB.carveEnd()');
    log(`${boss} form ${form}: carved (${Math.round((Date.now() - t0) / 1000)} s)`);
    // the measuring frames: the per-bone curves and the containment
    await cdp.ev('HSB.measureBegin()');
    const ids = Object.keys(grids);
    for (const gk of gks) {
      const ev = evalFrames(groups.get(gk)).map((f) => { const p = poseOf(boss, f); return { a: f.sm.a, hp: f.hp, bones: p.bones, cam: p.cam, key: p.key, clipY: p.clip === null ? null : p.clip * WB_H }; });
      info.evals += ev.length;
      for (let i = 0; i < ev.length; i += 6) {
        const rows = await cdp.ev(`HSB.measureBones(${J(boss)}, ${J(ev.slice(i, i + 6))}, ${J(ids)})`);
        for (const row of rows) for (const [id, [solid, inside]] of Object.entries(row)) {
          const c = info.contain[id] = info.contain[id] || [0, 0];
          c[0] += solid; c[1] += inside;
          if (!solid) info.zeroPx++;
        }
      }
      deadline();
    }
    let nForm = 0;
    for (const [part, id, kind] of bones) {
      const G = grids[id], c = carved[id];
      let balls = [], fit = null, cv = null, k = 0;
      if (G && c && c.voted) {
        fit = fitBalls(unbits(c.b64, G.n[0] * G.n[1] * G.n[2]), G, CAND, kind);
        if (fit.balls.length) {
          const cand = fit.balls;
          cv = await cdp.ev(`HSB.pick(${J(boss)}, ${J(form)}, ${J(part)}, ${J(id)}, ${J(cand)}, ${J({ rec: STOP_REC, gain: STOP_GAIN, max: MAX_BALLS })})`);
          k = cv.picked.length;
          balls = cv.picked.flatMap((j) => cand.slice(4 * j, 4 * j + 4));
          // what the floor top-up picks on from (section 4b)
          fits[form][id] = { cand, picked: cv.picked.slice(), of: cand.length / 4, G, b64: c.b64, kind };
        }
      }
      if (!balls.length) info.thin.push(`${boss} ${form} ${id}: ${!G ? 'never drawn' : !c || !c.voted ? 'no group votes on it' : !fit.kept ? 'no cell kept' : 'no thick cell'} (no sphere: unhittable, ruling C10-N13 A8)`);
      vols[form][part][id] = balls;
      nForm += k;
      info.bones.push({ form, part, id, groups: c ? c.voted : 0, kept: fit ? fit.kept : 0, thick: fit ? fit.thick : 0, cover3: fit && fit.cover3 !== undefined ? fit.cover3 : null, balls: k, of: fit ? fit.balls.length / 4 : 0, recall: cv && k ? cv.curve[k - 1] : null, px: cv ? cv.total : 0, frames: cv ? cv.frames : 0 });
    }
    await cdp.ev('HSB.measureEnd()');
    info.spheres[form] = nForm;
    if (nForm > MAX_FORM) throw new Error(`${boss} form ${form}: ${nForm} spheres (at most ${MAX_FORM}, ruling C10-N13 A2)`);
    for (const p of PARTS) if (!Object.values(vols[form][p]).some((l) => l.length)) throw new Error(`${boss} form ${form} part ${p}: every bone is thin (ruling C10-N13 A8)`);
    log(`${boss} form ${form}: ${gks.length} groups, ${nForm} spheres (${Math.round((Date.now() - t0) / 1000)} s)`);
    deadline();
  }
  for (const [id, [solid, inside]] of Object.entries(info.contain)) if (solid && inside / solid < CONTAIN) throw new Error(`${boss} ${id}: ${(100 * inside / solid).toFixed(2)}% of its solid pixels inside its box's projection (at least ${100 * CONTAIN}%, ruling C10-N13 A5)`);
  // the floors, after the floor top-up when a (group, part) is under the recall floor and the per-part top-up
  // when a part is under its floor over its groups (each measured again in full)
  const HIT = { [boss]: vols };
  let m = await measure(cdp, boss, groups, HIT, deadline);
  if (await topUp(cdp, boss, groups, vols, fits, m, info, log, deadline)) m = await measure(cdp, boss, groups, HIT, deadline);
  if (await partTopUp(cdp, boss, groups, vols, fits, m, info, log, deadline)) m = await measure(cdp, boss, groups, HIT, deadline);
  info.measure = { maxPlaced: m.maxPlaced, meanPlaced: m.meanPlaced };
  info.floors = floors(boss, m);
  // the reach bounds over the volumes as they stand (ruling C10-N19 (2)); their samples also find the
  // largest placement of all (the measuring frames' is info.measure's)
  const rc = reachOf(boss, vols, out);
  vols.reach = rc.reach;
  info.reach = { raw: rc.raw, poses: rc.poses, largest: rc.largest };
  // the shot test's bound (ruling C10-N32 (1)) over every moment this run drew (its samples, their densified
  // frames and the weak-spot checks) and the bound's own fights, proved on each of them
  const seen = new Set(out), moments = [...out, ...weak];
  for (const list of groups.values()) for (const f of list) if (!seen.has(f.sm)) { seen.add(f.sm); moments.push(f.sm); }
  const bd = boundOf(boss, vols, moments), bp = boundProof(boss, bd.bound, bd.ext);
  if (bp.length) throw new Error(`${boss}: the shot test's bound does not hold every moment (ruling C10-N32 (1)):\n  ${bp.join('\n  ')}`);
  vols.bound = bd.bound;
  info.bound = { raw: bd.raw, poses: bd.poses, share: bd.share };
  const placedMax = Math.max(m.maxPlaced, rc.largest.n);
  if (placedMax > MAX_PLACED) info.floors.fails.push(`${boss}: a placement gives ${placedMax} circles (at most ${MAX_PLACED}, ruling C10-N19 (1))`);
  info.ms = Date.now() - t0;
  return { vols, info };
}

// The reach bounds of a boss's volumes (REACH_* above): { reach: {form: {all, [part]}} (widened, whole world
// units), raw (the same, as measured), poses (how many), largest: the pose of the most circles, {a, size,
// stage, n} }.
export function reachOf(boss, vols, out) {
  const HIT = { [boss]: vols }, keys = ['all', ...SCRIPT.PARTS[boss]];
  const raw = Object.fromEntries(FORMS.map((f) => [f, Object.fromEntries(keys.map((k) => [k, 0]))]));
  let poses = 0, largest = { n: -1 };
  const take = (a, size, stage) => {
    const p = SCRIPT.poseOfArt(boss, a, size, stage);
    if (p.hidden) return;
    const q = raw[formOf(p)], bx = X(p.x01), by = p.y01 * WB_H;
    let n = 0;
    placeSpheres({ bossId: boss, HIT }, p, 'reachOf', (part, x, y, r) => {
      const j = p.parts[part];
      q.all = Math.max(q.all, Math.hypot(x - bx, y - by) + r);
      q[part] = Math.max(q[part], Math.hypot(x - X(j.x01), y - j.y01 * WB_H) + r);
      n++;
      return false;
    });
    poses++;
    if (n > largest.n) largest = { a, size, stage, n };
  };
  for (const sm of out) for (const [stage] of stagesOf(boss, sm.mega, sm.phase)) take(sm.a, sm.size, stage);
  for (const seed of REACH_SEEDS) {
    const { recs, end } = fuzzRecords(boss, seed), s = scriptOf(boss, recs);
    for (let t = START + 7; t < end; t += REACH_STEP) {
      const sm = sampleAt(s, t, 'reach ' + seed);
      if (!sm.hidden) for (const [stage] of stagesOf(boss, sm.mega, sm.phase)) take(sm.a, sm.size, stage);
    }
  }
  const reach = Object.fromEntries(FORMS.map((f) => [f, Object.fromEntries(keys.map((k) => [k, Math.ceil(raw[f][k] * (1 + REACH_GROW) + REACH_PAD * U)]))]));
  return { reach, raw, poses, largest };
}

// ---- the shot test's bound (BOUND_* above) --------------------------------------------------------------------
// One bound fight: fuzzRecords(boss, seed) at one size from start to end (its size records taken out), with the
// merge in phase k: for k 1 or 2, 1.5 s before phase k + 1's record, the mega weapons moved with it and the phases
// still to come played in the mega form (9 s apart, from 9 s after the merge, turned by the seed); for k 3, where
// the fuzz has it. With lane, the fight is fuzzRecords' lane fight of that kind (LANES).
// { recs, end }, as fuzzRecords answers.
export function boundRecords(boss, seed, size, k, lane = false) {
  if (!SIZES.includes(size) || ![1, 2, 3].includes(k)) throw new RangeError(`hitshapes boundRecords: a size S, M or L and a phase 1-3, not ${size}, ${k}`);
  const { recs, end } = fuzzRecords(boss, seed, lane);
  const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.at);
  const iM = recs.findIndex((r) => r.kind === 'mega'), m0 = recs[iM].at;
  const M = k === 3 ? m0 : recs.find((r) => r.kind === 'phase' && r.phase === k + 1).at - 1500, sh = M - m0;
  const moved = (a) => ({
    ...a, t0: a.t0 + sh, markerAt: a.markerAt + sh, impactAt: a.impactAt + sh,
    ...(a.lockAt != null ? { lockAt: a.lockAt + sh } : {}), ...(a.track ? { track: a.track.map((q) => ({ ...q, lockAt: q.lockAt + sh })) } : {}),
  });
  const head = [{ kind: 'size', size, at: OPEN }, ...recs.slice(0, iM).filter((r) => r.kind !== 'size' && at(r) < M), { kind: 'mega', at: M }];
  const tail = recs.slice(iM + 1).map((r) => ({ kind: 'atk', a: moved(r.a) }));
  for (let p = k + 1; p <= 3; p++) tail.push({ kind: 'phase', phase: p, at: M + 9000 * (p - k) + (seed % 7) * 300 });
  tail.sort((p, q) => at(p) - at(q));      // stable: a tracking attack's lock stays after its first record
  return { recs: head.concat(tail), end: end + sh };
}
// The box [x0, x1, y0, y1] round every circle of the pose at t, at every stage of the boss, and its weak spot's
// circle, with the group boundKey names: [key, box], or null when the pose is hidden at every stage. The key is
// held to the pose: its form the volumes' (mega, else the fight's size), its phase the pose's.
const stagesAll = (boss) => stagesOf(boss, true, 1).map(([st]) => st);
function extentOf(boss, HIT, s, t, stages) {
  const key = SCRIPT.boundKey(s, t), p0 = SCRIPT.poseAt(s, t), want = p0.mega ? 'mega' : p0.size + p0.phase;
  if (key !== want) throw new Error(`hitshapes ${boss}: boundKey names ${key} at ${t}, its pose ${want}`);
  const a = SCRIPT.artPoseAt(s, t);
  let e = null;
  for (const stage of stages) {
    const p = SCRIPT.poseOfArt(boss, a, p0.size, stage);
    if (p.hidden) continue;
    if (!e) { const w = SCRIPT.weakSpotAt(s, t), wx = X(w.x01), wy = w.y01 * WB_H, wr = w.r01 * WB_H; e = [wx - wr, wx + wr, wy - wr, wy + wr]; }
    placeSpheres({ bossId: boss, HIT }, p, 'boundOf', (part, x, y, r) => {
      if (x - r < e[0]) e[0] = x - r;
      if (x + r > e[1]) e[1] = x + r;
      if (y - r < e[2]) e[2] = y - r;
      if (y + r > e[3]) e[3] = y + r;
      return false;
    });
  }
  return e ? [key, e] : null;
}
// The thrown attacks of some fights' records that lay a marker at a tank's x (lane-able: neither a body attack
// nor Chain Lightning; a body attack's substitutes among them), each once (a tracking lock is the same attack), and
// those of them with a marker out in an extension (a circle's or a beam's x, or a strip's or a line's middle,
// outside the frame); and the body attacks, each once (the records an attack lays share its t0: its own record,
// its substitutes, or both), and those of them thrown with a substitute: { thrown, lane, body, sub }.
export function laneShare(fights) {
  const q = { thrown: 0, lane: 0, body: 0, sub: 0 };
  for (const recs of fights) {
    const seen = new Set(), bodyAt = new Map();   // a body attack's t0 -> whether a substitute came with it
    for (const r of recs) {
      if (r.kind !== 'atk') continue;
      const W = WEAPONS[r.a.weapon];
      if (W.body || r.a.subFor) bodyAt.set(r.a.t0, bodyAt.get(r.a.t0) || !!r.a.subFor);
      if (W.body || W.marker === 'chain' || seen.has(r.a.id)) continue;
      seen.add(r.a.id);
      q.thrown++;
      if (r.a.markers.some((m) => { const x = m.x !== undefined ? m.x : (m.x0 + m.x1) / 2; return x < WB_FX || x > WB_FX + WB_FW; })) q.lane++;
    }
    q.body += bodyAt.size;
    for (const v of bodyAt.values()) if (v) q.sub++;
  }
  return q;
}
// Every moment's box, packed five numbers a moment (the key's index in BOUND_KEYS, x0, x1, y0, y1): over the
// moments given ({s, t}: the run's samples, densified frames and weak-spot checks) and, with fights, the
// REACH_SEEDS fights and the bound fights, each of them every way LANES names, too; their laneShare into share,
// when given.
function extents(boss, HIT, moments, fights, share = null) {
  const stages = stagesAll(boss), ext = [], all = [];
  const take = (s, t) => { const r = extentOf(boss, HIT, s, t, stages); if (r) ext.push(BOUND_KEYS.indexOf(r[0]), ...r[1]); };
  for (const m of moments) take(m.s, m.t);
  if (fights) {
    for (const lane of LANES) for (const seed of REACH_SEEDS) { const { recs, end } = fuzzRecords(boss, seed, lane), s = scriptOf(boss, recs); all.push(recs); for (let t = START + 7; t < end; t += REACH_STEP) take(s, t); }
    for (const lane of LANES) for (const seed of BOUND_SEEDS) for (const size of SIZES) for (const k of [1, 2, 3]) {
      const { recs, end } = boundRecords(boss, seed, size, k, lane), s = scriptOf(boss, recs);
      all.push(recs);
      for (let t = START + 3; t < end; t += BOUND_STEP) take(s, t);
    }
  }
  if (share) Object.assign(share, laneShare(all));
  return ext;
}
// The bound of a boss's volumes: { bound: {key: [x0, x1, y0, y1]} (as written), raw: {key: box} (each group's
// own, as measured), poses (the moments measured), ext (extents' packing, for boundProof), share (laneShare of
// its fights) }. Fewer than BOUND_LANE_MIN of the fights' thrown attacks out in the lanes, or of their body attacks
// with a substitute, fails the run.
export function boundOf(boss, vols, moments) {
  const share = {}, ext = extents(boss, { [boss]: vols }, moments, true, share);
  if (!(share.lane >= BOUND_LANE_MIN * share.thrown)) throw new Error(`hitshapes ${boss}: the bound's fights throw ${share.lane} of their ${share.thrown} thrown attacks at the extension lanes (at least ${BOUND_LANE_MIN}, ruling C10-N33 (5))`);
  if (!(share.sub >= BOUND_LANE_MIN * share.body)) throw new Error(`hitshapes ${boss}: the bound's fights throw ${share.sub} of their ${share.body} body attacks with a substitute at a tank out in the lanes (at least ${BOUND_LANE_MIN}, task S23c fix 1)`);
  const raw = Object.fromEntries(BOUND_KEYS.map((k) => [k, [Infinity, -Infinity, Infinity, -Infinity]]));
  const into = (b, o) => { b[0] = Math.min(b[0], o[0]); b[1] = Math.max(b[1], o[1]); b[2] = Math.min(b[2], o[2]); b[3] = Math.max(b[3], o[3]); };
  for (let i = 0; i < ext.length; i += 5) into(raw[BOUND_KEYS[ext[i]]], ext.slice(i + 1, i + 5));
  const pad = BOUND_PAD * U, bound = {};
  for (const key of BOUND_KEYS) {
    if (!raw[key].every(Number.isFinite)) throw new Error(`hitshapes ${boss}: no sample reaches the bound's group ${key}`);
    const b = raw[key].slice();
    if (key !== 'mega') for (let q = 1; q < Number(key[1]); q++) into(b, raw[key[0] + q]);   // every earlier phase's
    bound[key] = [Math.floor(b[0] - pad), Math.ceil(b[1] + pad), Math.floor(b[2] - pad), Math.ceil(b[3] + pad)];
  }
  return { bound, raw, poses: ext.length / 5, ext, share };
}
// The proof: the bound is a box of whole world units for each of BOUND_KEYS, and every moment of ext lies inside
// its group's. [] when it holds, else what does not (at most 8 lines).
export function boundProof(boss, bound, ext) {
  if (!bound || JSON.stringify(Object.keys(bound)) !== JSON.stringify(BOUND_KEYS)) return [`${boss}: the bound's groups are ${bound ? Object.keys(bound).join(', ') : 'none'}, not ${BOUND_KEYS.join(', ')}`];
  const bad = [];
  for (const key of BOUND_KEYS) {
    const b = bound[key];
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isInteger) || !(b[0] < b[1] && b[2] < b[3])) bad.push(`${boss} ${key}: ${JSON.stringify(b)} is not a box x0 < x1, y0 < y1 in whole world units`);
  }
  if (bad.length) return bad;
  let n = 0;
  for (let i = 0; i < ext.length; i += 5) {
    const key = BOUND_KEYS[ext[i]], b = bound[key];
    if (ext[i + 1] >= b[0] && ext[i + 2] <= b[1] && ext[i + 3] >= b[2] && ext[i + 4] <= b[3]) continue;
    if (++n <= 8) bad.push(`${boss} ${key}: a moment's circles span [${ext.slice(i + 1, i + 5).map((v) => v.toFixed(1)).join(', ')}], outside the bound [${b.join(', ')}]`);
  }
  if (n > 8) bad.push(`${boss}: ${n} moments outside the bound in all`);
  return bad;
}
// The proof again on the volumes and bound as written (HIT[boss]) over moments, for the render suite.
export const boundCheck = (boss, HIT, moments) => boundProof(boss, HIT[boss].bound, extents(boss, HIT, moments, false));

// The cost of a shell point, tested from scratch as the server tests it (ruling C10-N19 (2)): a fresh pose
// and the hit test on it, nothing kept from one point to the next. The median microseconds of poseAt and
// of hitBoss for a far miss, a near miss and a hit at the boss's largest form, the mega form, over a fuzz
// fight's mega poses; and of bossCirclesAt (a fresh pose and its whole placement) over those poses (median
// and the slowest pose's) and at the largest placement of the samples (A2, C10-N17 (1), C10-N19 (1): a near
// miss over NEAR_US, or a placement over PLACE_US, fails the run). largest is reachOf's.
export function timing(boss, HIT, largest = null) {
  const { recs, end } = fuzzRecords(boss, FUZZ_SEEDS[0]), s = scriptOf(boss, recs);
  const script = { bossId: boss, s, poseAt: SCRIPT.poseAt, weakSpotAt: SCRIPT.weakSpotAt, HIT };
  const pts = { far: [], near: [], hit: [], out: [], room: [] }, ts = [];
  for (let t = START; t < end && ts.length < 60; t += 397) {
    const pose = SCRIPT.poseAt(s, t);
    if (!pose.mega || pose.hidden) continue;
    const cs = bossCirclesAt(script, t);
    if (!cs.length) continue;
    ts.push(t);
    const c = cs[Math.floor(cs.length / 2)];
    pts.hit.push([t, c.x, c.y]);
    // a far miss: a point inside the shot test's bound (ruling C10-N32 (1)), so it is tested in full as C10-N13 A2
    // times it, as far from every circle and the weak spot's as a 9 x 9 grid of the group's box finds; with no
    // bound, the far side of the frame
    const bd = HIT[boss].bound && HIT[boss].bound[SCRIPT.boundKey(s, t)];
    if (bd) {
      const w = SCRIPT.weakSpotAt(s, t), round = cs.concat([{ x: X(w.x01), y: w.y01 * WB_H, r: w.r01 * WB_H }]);
      let best = null, gap = -Infinity;
      for (let i = 0; i < 9; i++) for (let j = 0; j < 9; j++) {
        const x = bd[0] + ((i + 0.5) * (bd[1] - bd[0])) / 9, y = bd[2] + ((j + 0.5) * (bd[3] - bd[2])) / 9;
        let d = Infinity;
        for (const q of round) d = Math.min(d, Math.hypot(x - q.x, y - q.y) - q.r);
        if (d > gap) { gap = d; best = [t, x, y]; }
      }
      if (!(gap > 0) || hitBoss(script, best[1], best[2], t)) throw new Error(`hitshapes ${boss} timing: no far miss inside the bound at ${t} (the most room ${gap.toFixed(0)} world units)`);
      pts.far.push(best);
      pts.room.push(gap);
    } else pts.far.push([t, WB_FX + (c.x - WB_FX < WB_FW / 2 ? WB_FW - 200 : 200), 200]);
    // just outside the boss: out from the body's first circle through c, until a miss
    let ux = c.x - cs[0].x, uy = c.y - cs[0].y, d = c.r + 20;
    const L = Math.hypot(ux, uy) || 1;
    ux /= L; uy /= L;
    if (L === 1 && ux === 0 && uy === 0) ux = 1;
    while (hitBoss(script, c.x + ux * d, c.y + uy * d, t) && d < 8000) d += 20;
    pts.near.push([t, c.x + ux * d, c.y + uy * d]);
    // a point the shot test's bound answers (ruling C10-N32 (1)): left of the group's box, at its top; the bound's
    // own cost is this field's alone
    if (bd) pts.out.push([t, bd[0] - 100, bd[2] + 100]);
  }
  // each point's mean over 200 calls after 50 to warm up: [median, slowest] over the points. Each call is from
  // scratch, as the server makes it: poseAt and weakSpotAt share one art evaluation a moment (boss-script.js
  // artAt), so before each call one at another moment (untimed) takes that evaluation, and no call finds its own
  const per = (fn, list) => {
    const us = [];
    for (const args of list) {
      const away = () => SCRIPT.artAt(s, args[0] + 0.5);
      for (let w = 0; w < 50; w++) { away(); fn(...args); }
      let ns = 0;
      for (let r = 0; r < 200; r++) { away(); const t1 = process.hrtime.bigint(); fn(...args); ns += Number(process.hrtime.bigint() - t1); }
      us.push(ns / 200 / 1000);
    }
    us.sort((p, q) => p - q);
    return us.length ? [us[Math.floor(us.length / 2)], us[us.length - 1]] : [NaN, NaN];
  };
  const med = (fn, list) => per(fn, list)[0];
  const [circles, circlesMax] = per((t) => bossCirclesAt(script, t), ts.map((t) => [t]));
  let big = null;
  if (largest) {
    // 20 rounds of 50 calls after 50 to warm up, each round's mean a call: the median round and the slowest.
    // A round's mean, as every number here is a mean over calls, so a collection pause of this tool's own large
    // heap is spread over its round, not taken for one call's cost; the slowest single call is reported only.
    const view = { bossId: boss, s: null, poseAt: () => SCRIPT.poseOfArt(boss, largest.a, largest.size, largest.stage), HIT }, rounds = [];
    let one = 0;
    for (let w = 0; w < 50; w++) bossCirclesAt(view, 0);
    for (let r = 0; r < 20; r++) {
      const t0 = process.hrtime.bigint();
      for (let i = 0; i < 50; i++) { const t1 = process.hrtime.bigint(); bossCirclesAt(view, 0); one = Math.max(one, Number(process.hrtime.bigint() - t1) / 1000); }
      rounds.push(Number(process.hrtime.bigint() - t0) / 50 / 1000);
    }
    rounds.sort((p, q) => p - q);
    big = { n: largest.n, us: rounds[10], max: rounds[19], one, fresh: freshCalls(boss, largest, HIT[boss], bossCirclesAt(view, 0)) };
  }
  return {
    poses: ts.length,
    poseAt: med((t) => SCRIPT.poseAt(s, t), ts.map((t) => [t])),
    far: med((t, x, y) => hitBoss(script, x, y, t), pts.far), near: med((t, x, y) => hitBoss(script, x, y, t), pts.near), hit: med((t, x, y) => hitBoss(script, x, y, t), pts.hit),
    outside: med((t, x, y) => hitBoss(script, x, y, t), pts.out),
    farRoom: pts.room.length ? Math.min(...pts.room) : NaN,
    circles, circlesMax, big,
  };
}

// The second placement gate (rulings C10-N20 (1), C10-N21 (1)): FRESH_CALLS single calls of bossCirclesAt at
// the largest placement, each timed alone after 50 to warm up, in a fresh node process, so none of this tool's
// large heap is in them. The child places the same pose from the same volumes (its circles' sha1 must be this
// tool's) and answers the median, the p99, the p99.9 and the slowest call, in microseconds. The p99 is gated;
// the slowest call measures collection pauses and the machine, not the code, and is reported only.
export const FRESH_CALLS = 2000;
const FRESH_CHILD = `import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const q = JSON.parse(readFileSync(0, 'utf8'));
const SCRIPT = await import(q.script), SS = await import(q.shot);
const view = { bossId: q.boss, s: null, poseAt: () => SCRIPT.poseOfArt(q.boss, q.a, q.size, q.stage), HIT: { [q.boss]: q.vols } };
const cs = SS.bossCirclesAt(view, 0), sig = createHash('sha1').update(JSON.stringify(cs)).digest('hex');
for (let w = 0; w < 50; w++) SS.bossCirclesAt(view, 0);
const us = [];
for (let i = 0; i < q.calls; i++) { const t1 = process.hrtime.bigint(); SS.bossCirclesAt(view, 0); us.push(Number(process.hrtime.bigint() - t1) / 1000); }
us.sort((p, r) => p - r);
const at = (f) => us[Math.min(us.length - 1, Math.ceil(f * us.length) - 1)];
process.stdout.write(JSON.stringify({ n: cs.length, sig, us: us[us.length >> 1], p99: at(0.99), p999: at(0.999), one: us[us.length - 1] }));
`;
function freshCalls(boss, largest, vols, circles) {
  const input = JSON.stringify({
    boss, a: largest.a, size: largest.size, stage: largest.stage, vols, calls: FRESH_CALLS,
    script: pathToFileURL(join(ROOT, 'public/wb/boss-script.js')).href, shot: pathToFileURL(join(ROOT, 'public/wb/shot-state.js')).href,
  });
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', FRESH_CHILD], { input, encoding: 'utf8', maxBuffer: 1 << 24 });
  if (r.status !== 0) throw new Error(`hitshapes ${boss}: the fresh-process timing failed (${r.status}): ${(r.stderr || '').slice(0, 400)}`);
  const f = JSON.parse(r.stdout), sig = sha1(JSON.stringify(circles));
  if (f.n !== circles.length || f.sig !== sig) throw new Error(`hitshapes ${boss}: the fresh process placed ${f.n} circles (sha1 ${f.sig}), not the tool's ${circles.length} (${sig})`);
  return { us: f.us, p99: f.p99, p999: f.p999, one: f.one };
}
// the line hitshapes prints when a boss's near miss is in the fallback band (over NEAR_US, at most its
// NEAR_US_FALLBACK; ruling C10-N22 (3)), else null
export function nearLine(boss, near) {
  const cap = NEAR_US_FALLBACK[boss];
  return cap && near > NEAR_US && near <= cap ? `hitshapes: ${boss}: a near miss takes ${near.toFixed(2)} us, over ${NEAR_US} and at most ${cap}: C10-N19 (2) fallback: S23 owes the re-test and p99 proof` : null;
}
// the cost gates on timing's numbers (A2, C10-N19 (1) and (2), C10-N20 (1), C10-N21 (1)): what fails the run
export function costFails(boss, tm) {
  const fails = [], nearCap = NEAR_US_FALLBACK[boss] || NEAR_US;
  if (tm.near > nearCap) fails.push(`${boss}: hitBoss takes ${tm.near.toFixed(1)} us for a near miss (at most ${nearCap}, ruling C10-N13 A2${NEAR_US_FALLBACK[boss] ? ', C10-N19 (2)' : ''})`);
  if (tm.big.max > PLACE_US) fails.push(`${boss}: bossCirclesAt takes up to ${tm.big.max.toFixed(0)} us a call (its slowest round) at its largest placement (at most ${PLACE_US}, ruling C10-N19 (1))`);
  if (!(tm.big.fresh.p99 <= PLACE_US)) fails.push(`${boss}: bossCirclesAt's p99 over ${FRESH_CALLS} single calls in a fresh process at its largest placement is ${tm.big.fresh.p99.toFixed(0)} us (at most ${PLACE_US}, ruling C10-N21 (1))`);
  return fails;
}

// ---- the file ------------------------------------------------------------------------------------
const INPUTS = (boss) => [`public/wb/art/boss-${boss}.js`, 'public/wb/art/wb-kit.js', 'public/wb/art/wb-geom.js', 'public/wb/boss-script.js', 'public/wb/shot-state.js', 'public/wb/wb-const.js', 'server/worldboss/bosses.js', 'tools/worldboss/hitshapes.mjs', fixturePath(boss)];
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
export const inputsHash = (boss) => sha1(INPUTS(boss).map((f) => f + '\n' + readFileSync(join(ROOT, f), 'utf8')).join('\n') + '\nseeds ' + FUZZ_SEEDS.join(','));
// a boss's volumes as written, its forms only (their sha1 is the header's volumes stamp)
const bossBlock = (boss, vols) => {
  const lines = [`  ${boss}: {`];
  for (const form of FORMS) {
    lines.push(`    ${form}: {`);
    for (const part of Object.keys(vols[form])) {
      lines.push(`      ${part}: {`);
      for (const [id, c] of Object.entries(vols[form][part])) lines.push(`        ${id}: [${c.join(', ')}],`);
      lines.push('      },');
    }
    lines.push('    },');
  }
  lines.push('  },');
  return lines.join('\n');
};
export const outputHash = (boss, vols) => sha1(bossBlock(boss, vols));
// its reach bounds as written, inside its block after the forms (their sha1 is the header's reach stamp)
const reachBlock = (reach) => ['    reach: {', ...FORMS.map((f) => `      ${f}: { ${Object.entries(reach[f]).map(([k, v]) => `${k}: ${v}`).join(', ')} },`), '    },'].join('\n');
const hasReach = (vols) => !!vols.reach && FORMS.every((f) => vols.reach[f] && typeof vols.reach[f] === 'object');
export const reachHash = (vols) => sha1(reachBlock(vols.reach));
// its bound as written, after the reach bounds (its sha1 is the header's bound stamp)
const boundBlock = (bound) => ['    bound: {', ...BOUND_KEYS.map((k) => `      ${k}: [${bound[k].join(', ')}],`), '    },'].join('\n');
const hasBound = (vols) => !!vols.bound && BOUND_KEYS.every((k) => Array.isArray(vols.bound[k]));
export const boundHash = (vols) => sha1(boundBlock(vols.bound));
export function render(HIT, stamps) {
  const lines = [
    '// GENERATED by tools/worldboss/hitshapes.mjs -- do not hand-edit',
    '//',
    '// The World Boss hit volumes (Plan C task C10; ruling C10-N13): HIT[bossId][form][part][boneId]',
    '// is a list of spheres, x, y, z, r in whole world units in the bone\'s own frame (form = S, M, L,',
    '// or mega for the mega form; public/wb/boss-script.js BONES names the bones, poseAt().bones gives',
    '// their frames and poseAt().cam the camera; public/wb/shot-state.js placeSpheres projects them).',
    '// Each bone\'s spheres are inscribed in the cells that project onto what the game\'s boss module',
    '// draws of that bone in at least 80% of the frames of every pose group (form, key, damage stage).',
    '// Regenerate with the tool, never by hand: its --check (test/wb_render.mjs block c10) fails the',
    '// day this file is stale or edited. HIT[bossId].reach[form] = {all, [part]}: how far, in whole world',
    '// units, any circle of the whole boss reaches from the pose\'s body point and any circle of each part',
    '// from that part\'s joint (pose.parts), with a margin (ruling C10-N19 (2)): placeSpheres passes over',
    '// what a point is outside of. HIT[bossId].bound[group] = [x0, x1, y0, y1]: a box in whole world',
    '// units round every circle and the weak spot of every pose the group can be in (boss-script.js',
    '// boundKey: the fight\'s size and phase, or mega), with a margin (ruling C10-N32 (1)): hitBoss',
    '// answers a point outside it before it builds a pose. Per boss: the sha1 of the tool\'s inputs, of',
    '// its volumes, of its reach and of its bound.',
  ];
  for (const boss of Object.keys(HIT)) lines.push(`// ${boss} inputs ${stamps[boss].inputs} volumes ${outputHash(boss, HIT[boss])} reach ${reachHash(HIT[boss])} bound ${boundHash(HIT[boss])}`);
  lines.push('export const HIT = {');
  for (const boss of Object.keys(HIT)) {
    const b = bossBlock(boss, HIT[boss]).split('\n');
    b.splice(b.length - 1, 0, reachBlock(HIT[boss].reach), boundBlock(HIT[boss].bound));
    lines.push(b.join('\n'));
  }
  lines.push('};', '');
  return lines.join('\n');
}
// the bytes each boss takes in the file (at most CAP_BYTES)
export const bossBytes = (HIT) => Object.fromEntries(Object.keys(HIT).map((b) => [b, Buffer.byteLength(bossBlock(b, HIT[b]))]));
// the stamps in a file's header: {boss: {inputs, volumes, reach, bound}}
export const stampsOf = (text) => Object.fromEntries([...text.matchAll(/^\/\/ (\w+) inputs ([0-9a-f]{40}) volumes ([0-9a-f]{40}) reach ([0-9a-f]{40}) bound ([0-9a-f]{40})$/gm)].map((m) => [m[1], { inputs: m[2], volumes: m[3], reach: m[4], bound: m[5] }]));

const pct = (x) => (100 * x).toFixed(1);
function reportBoss(boss, vols, info, tm, bytes) {
  const L = (s) => console.log('  ' + s);
  L(`${boss}: generated in ${(info.ms / 1000).toFixed(1)} s; ${info.groups} groups, ${info.carve} carve frames, ${info.evals} measuring frames`);
  L(`${boss}: frame check on ${info.frames.n} samples, within ${info.frames.err.toExponential(2)} of poseAt's; weak spot: ${info.weak.n} checks`);
  if (info.frames.late) L(`${boss}: frame check on ${info.frames.late.n} frames at their later stages, within ${info.frames.late.err.toExponential(2)}; boxed from them: ${info.frames.late.boxed.join(', ') || 'none'}`);
  for (const u of info.unreached) L(`${boss} unreached: ${u}`);
  for (const b of info.bones) L(`${boss} ${b.form} ${b.id}: ${b.groups} voting groups; ${b.kept} cells kept, ${b.thick} thick; ${b.balls} of ${b.of} balls${b.recall === null ? '' : `, projected recall ${pct(b.recall)}% over ${b.frames} frames`}${b.cover3 === null ? '' : ` (all ${b.of} cover ${pct(b.cover3)}% of the thick cells)`}`);
  for (const t of info.thin) L('thin: ' + t);
  const T = info.topup;
  if (!T) L(`${boss}: no (group, part) under the recall floor after the fit: no floor top-up (ruling C10-N15)`);
  else {
    L(`${boss}: floor top-up (ruling C10-N15) for ${T.start.length} (group, part)s under the recall floor: ${T.start.join(', ')}`);
    for (const r of T.tiers) L(`${boss} ${r.form} ${r.id}: denser tier, ${r.added} candidates added to its ${r.had}`);
    for (const s of T.added) L(`${boss} ${s.form} ${s.id}: top-up step ${s.step} round ${s.round}${s.tier ? ' (denser tier)' : ''} sphere ${s.ball.join(', ')}, +${s.gain} thick px projected`);
    for (const g of T.margins) L(`${boss} ${g.form} ${g.part}: margin ${g.margin} world units on ${g.bones.join(', ')}; cleared ${g.cells.join('; ')}; lowest precision in the form ${pct(g.prec)}%`);
    for (const c of T.left) L(`${boss} still under the recall floor after the top-up: ${c}`);
  }
  const PT = info.partTopup;
  if (!PT) L(`${boss}: no part under the per-part recall floor after the floor top-up: no per-part top-up (ruling C10-N22 (1))`);
  else {
    L(`${boss}: per-part top-up (ruling C10-N22 (1)) for ${PT.start.length} part(s) under ${100 * FLOOR_PART.rec}% over their groups: ${PT.start.join(', ')}`);
    for (const r of PT.tiers) L(`${boss} ${r.form} ${r.id}: per-part denser tier, ${r.added} candidates added to its ${r.had}`);
    for (const s of PT.added) L(`${boss} ${s.form} ${s.id}: per-part top-up step ${s.step} round ${s.round}${s.tier ? ' (denser tier)' : ''} sphere ${s.ball.join(', ')}, +${s.gain} thick px projected`);
    for (const g of PT.margins) L(`${boss} ${g.form} ${g.part}: per-part margin ${g.margin} world units on ${g.bones.join(', ')}; the part ${pct(g.rec)}% covered over its groups after it; lowest precision in the form ${pct(g.prec)}%`);
    for (const c of PT.left) L(`${boss} still under the per-part recall floor after the per-part top-up: ${c}`);
  }
  for (const [id, [solid, inside]] of Object.entries(info.contain)) L(`${boss} ${id}: ${pct(solid ? inside / solid : 1)}% of ${solid} solid px inside its box's projection`);
  L(`${boss}: ${info.zeroPx} bone-frames drew no solid pixel (allowed, ruling C10-N13 A5)`);
  for (const r of info.floors.rows) L(`${boss} ${r.gk} ${r.part}: ${r.frames} frames; ${pct(r.prec)}% on the boss, ${pct(r.rec)}% covered (thick ${r.T} px)`);
  for (const u of info.floors.unmeasured) L(`${boss} unmeasured (no thick px, no circle): ${u}`);
  for (const r of info.floors.low) L(`${boss} under 95% on the boss (allowed on at most 5%): ${r.gk} ${r.part} ${pct(r.prec)}%`);
  for (const [p, [pr, rc]] of Object.entries(info.floors.parts)) L(`${boss} part ${p}: ${pct(pr)}% on the boss, ${pct(rc)}% covered over its groups`);
  for (const f of info.floors.fails) L(`${boss} UNDER THE FLOORS: ${f}`);
  L(`${boss}: spheres ${Object.entries(info.spheres).map(([f, n]) => `${f} ${n}`).join(', ')}; circles a placement max ${info.measure.maxPlaced}, mean ${info.measure.meanPlaced.toFixed(1)} (the measuring frames); the most over all ${info.reach.poses} reach poses ${info.reach.largest.n}`);
  for (const f of FORMS) L(`${boss} reach ${f}: ${Object.entries(info.reach.raw[f]).map(([k, v]) => `${k} ${(v / U).toFixed(2)} U measured, ${(vols.reach[f][k] / U).toFixed(2)} U bound`).join('; ')}`);
  for (const k of BOUND_KEYS) L(`${boss} bound ${k}: measured [${info.bound.raw[k].map((v) => v.toFixed(0)).join(', ')}], written [${vols.bound[k].join(', ')}] (world units)`);
  L(`${boss}: the bound's fights throw ${info.bound.share.lane} of their ${info.bound.share.thrown} thrown attacks at the extension lanes (${pct(info.bound.share.lane / info.bound.share.thrown)}%), and ${info.bound.share.sub} of their ${info.bound.share.body} body attacks with a substitute`);
  L(`${boss}: the bound over ${info.bound.poses} moments, every one inside it; hitBoss on a point the bound answers ${tm.outside.toFixed(2)} us (poseAt ${tm.poseAt.toFixed(2)} us)`);
  L(`${boss}: ${bytes} bytes; reduced-motion gap ${info.frames.gap.toFixed(1)} world units (report only)`);
  L(`${boss}: median us over ${tm.poses} mega poses, each point from scratch (a fresh pose): poseAt ${tm.poseAt.toFixed(2)}, hitBoss far miss ${tm.far.toFixed(2)} (inside the bound, at least ${tm.farRoom.toFixed(0)} world units from every circle), near miss ${tm.near.toFixed(2)}, hit ${tm.hit.toFixed(2)}; bossCirclesAt ${tm.circles.toFixed(2)} (the slowest pose ${tm.circlesMax.toFixed(2)})`);
  L(`${boss}: bossCirclesAt at the largest placement (${tm.big.n} circles): median ${tm.big.us.toFixed(1)} us a call, the slowest round ${tm.big.max.toFixed(1)} us (20 rounds of 50 calls; the slowest single call ${tm.big.one.toFixed(1)} us); in a fresh process, ${FRESH_CALLS} single calls: median ${tm.big.fresh.us.toFixed(1)} us, p99 ${tm.big.fresh.p99.toFixed(1)} us (gated), p99.9 ${tm.big.fresh.p999.toFixed(1)} us, the slowest ${tm.big.fresh.one.toFixed(1)} us (report only)`);
}

const main = async (argv) => {
  const check = argv.includes('--check'), report = argv.includes('--report');
  const path = join(ROOT, OUT), cur = existsSync(path) ? readFileSync(path, 'utf8') : null;
  const stamps = cur ? stampsOf(cur) : {};
  let have = {};
  if (cur) { try { have = (await import(pathToFileURL(path).href + '?t=' + Date.now())).HIT || {}; } catch (e) { if (check) throw new Error(`${OUT} does not load: ${e.message}`); } }
  if (check) {
    // the volumes as written, and the inputs they were made from
    const bad = [], stale = [];
    if (JSON.stringify(Object.keys(have)) !== JSON.stringify(BOSS_IDS)) bad.push(`its bosses are ${Object.keys(have).join(', ') || 'none'}, the tool's ${BOSS_IDS.join(', ')}`);
    for (const boss of BOSS_IDS) {
      if (!have[boss] || !stamps[boss]) { bad.push(`no ${boss} volumes or stamp`); continue; }
      if (outputHash(boss, have[boss]) !== stamps[boss].volumes) bad.push(`${boss}'s volumes are not the ones the tool wrote (edited by hand?)`);
      if (!hasReach(have[boss]) || reachHash(have[boss]) !== stamps[boss].reach) bad.push(`${boss}'s reach bounds are not the ones the tool wrote (edited by hand?)`);
      if (!hasBound(have[boss]) || boundHash(have[boss]) !== stamps[boss].bound) bad.push(`${boss}'s bound is not the one the tool wrote (edited by hand?)`);
      if (inputsHash(boss) !== stamps[boss].inputs) stale.push(boss);
    }
    if (!bad.length && cur !== render(have, stamps)) bad.push('the file is not laid out as the tool writes it');
    if (bad.length) { console.error(`hitshapes: ${OUT}: ${bad.join('; ')}`); process.exit(1); }
    if (stale.length) {
      // an input changed: regenerate those bosses and compare
      const srv = await startServer(), cdp = await openChrome();
      try {
        await pageUp(cdp, srv.port, stale);
        for (const boss of stale) {
          const { vols, info } = await generateBoss(cdp, boss, {});
          if (outputHash(boss, vols) !== stamps[boss].volumes || reachHash(vols) !== stamps[boss].reach || boundHash(vols) !== stamps[boss].bound) { console.error(`hitshapes: ${OUT} is stale for ${boss} (its inputs changed and the volumes, the reach bounds or the bound differ; run node tools/worldboss/hitshapes.mjs)`); process.exit(1); }
          if (info.floors.fails.length) { console.error(`hitshapes: ${boss} under the floors:\n  ${info.floors.fails.join('\n  ')}`); process.exit(1); }
        }
      } finally { cdp.close(); srv.stop(); }
      console.error(`hitshapes: ${OUT}: the inputs of ${stale.join(', ')} changed but the volumes are the same; run node tools/worldboss/hitshapes.mjs to restamp`);
      process.exit(1);
    }
    console.log(`hitshapes: ${OUT} is current (${BOSS_IDS.map((b) => `${b} inputs ${stamps[b].inputs.slice(0, 10)}`).join(', ')})`);
    return;
  }
  const HIT = {}, st = {};
  const srv = await startServer(), cdp = await openChrome();
  try {
    await pageUp(cdp, srv.port, BOSS_IDS);
    for (const boss of BOSS_IDS) {
      const dog = setTimeout(() => { console.error(`hitshapes: ${boss} overran ${GEN_MS / 60000} min (ruling C10-N13 A4)`); process.exit(1); }, GEN_MS + 60000);
      const { vols, info } = await generateBoss(cdp, boss, { log: report ? (m) => console.log('  ' + m) : () => {} });
      clearTimeout(dog);
      HIT[boss] = vols; st[boss] = { inputs: inputsHash(boss) };
      const bytes = bossBytes(HIT)[boss], tm = timing(boss, HIT, info.reach.largest);
      if (report) reportBoss(boss, vols, info, tm, bytes);
      const fails = info.floors.fails.slice();
      if (bytes > CAP_BYTES) fails.push(`${boss}: ${bytes} bytes of volumes (at most ${CAP_BYTES})`);
      fails.push(...costFails(boss, tm));
      const nl = nearLine(boss, tm.near);
      if (nl) console.log(nl);
      if (fails.length) throw new Error(`${boss} BLOCKED (ruling C10-N13 section 3):\n  ${fails.join('\n  ')}`);
    }
    if (cdp.errors.length) throw new Error('page errors: ' + cdp.errors.slice(0, 3).join(' | '));
  } finally { cdp.close(); srv.stop(); }
  writeFileSync(path, render(HIT, st));
  console.log(`hitshapes: wrote ${OUT} (${Object.keys(HIT).join(', ')})`);
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => { console.error('hitshapes: ' + (e && e.message || e)); process.exit(1); });
}
