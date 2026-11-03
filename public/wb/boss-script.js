// The World Boss boss script (spec 5.8; Plan C task C9, rulings C9-F1..F6,
// RL-6, RL-7, RL-40).
//
// The boss's pose as a pure function of time and the fight's own records:
// where it stands, how high it is, which way it faces, what it is doing,
// its size, whether it is burrowed, and the frame of every part that moves on
// its own. The server tests every shell against these poses and every client
// draws them, so the art and the hit test can never drift (spec 5.8): the
// pose code is MOVED here out of the approved preview modules (Plan P's P2
// checkpoint, .superpowers/sdd3/wb-preview/.qa/p0/ckpt/P2/shared/), every
// number kept as the module has it, never retyped. test/wb_script.mjs holds
// it to the modules' own poses, recorded by tools/worldboss/pose-probe.mjs.
//
// It must never read a clock, draw a random number or touch the DOM: two
// scripts given the same records answer the same pose at the same moment,
// on the server and on every phone. Browser-safe (house rule 6): no Node
// builtins, no bare imports.
//
// ---- The interface (Plan S pins it under "Consumed from Plan C's C9") --------------------------
//   createScript({bossId, seed, openAt}, records = null) -> Script
//       records, a snap's FightRecords, are loaded at once (in time order).
//   applyRecord(script, rec), rec one of {kind: 'phase', phase, at},
//       {kind: 'size', size, at}, {kind: 'atk', a} (an AttackRecord; a second
//       record with the same id replaces the first, R8), {kind: 'mega', at},
//       {kind: 'end', end: {kind, at}}. script.records.gen counts every
//       record that changes where the boss or a part will be: every phase,
//       size, mega and end record and every attack whose weapon is in MOVES
//       (ruling RL-7, the server's own rule).
//   poseAt(script, tMs) -> {x01, y01, r01, facing, act, phase, size, mega,
//       plane, hidden, parts: {[part]: {x01, y01, rot, scale}}, key}
//   weakSpotAt(script, tMs) -> {x01, y01, r01, exposed}
//   artPoseAt(script, tMs) -> the module-shaped pose (ruling C9-F3), below
//   reach(bossId, phase, size, mega) -> {x0, x1}
//   MOVES, PARTS
// Positions are frame fractions of the approved frame: the server converts
// with x = WB_FX + x01 x WB_FW, y = y01 x WB_H, r = r01 x WB_H.
//
// ---- The pose (rulings C9-F1, C9-F4, C9-F5) ---------------------------------------------------
// The boss stands at the WORLD scale, always: one tank height U = min(0.08 h,
// 0.0368 w) of the approved frame (441.6 units), the body 4.0 / 4.6 / 5.2
// tank heights at S / M / L and 8.0 in the mega form. The approved views ease
// their camera out (Cratermaw p2 and p3 EASE_OUT 0.81, the mega view's
// megaFit); that ease belongs to the fight camera (spec 6.3), never to the
// script: a view's heights in pixels are carried in tank heights of that
// view.
//   x01, y01  the body centre: Cratermaw's rig's body point (0, -50, 0) as
//             drawn, the idle and move bob included; the Scorpion's body
//             frame's origin (the chassis centre) as drawn.
//   r01       half the body height over the frame height: heightPx / 2 / h.
//   facing    1 or -1: the side of the boss nearest the viewer (the rig's
//             near flank; the Scorpion's +z, its left, gives 1), which flips
//             as a turn passes the front view.
//   plane     'behind' while the art draws the boss behind the play terrain
//             (the Scorpion on the cave's wall and roof, its s.back), else
//             'play'. Hit where it is drawn: the parts are as projected.
//   hidden    burrowed: fully under the ground (burrow 1), drawn as nothing
//             but the burrowing mound, and never hit. The Scorpion never is.
//   key       the hit volumes' pose key (C10): 'mega-' in the mega form,
//             then 'burrow' while sunk at all, else the act, then '-r' or
//             '-l' for facing; the volumes of each key are fitted in it. The
//             Scorpion's key names its surface before the act: 'wall-'
//             while its root's up is more than 60 degrees from the world's,
//             'roof-' from 120 degrees (pointing down), as it is seen from
//             the side or from its back there; none on the floor or in the
//             air ('fly').
//   parts     one frame per part (PARTS), the C9/C10 contract C10's qaPart
//             inverts: origin = the part's joint projected as drawn (x01,
//             y01); rot = the canvas angle (y down, atan2(dy, dx)) of the
//             part's bone projected as drawn; scale = the perspective factor
//             of the frame the rig draws the part in. The circles C10 fits
//             are in world units in that frame (shot-state.js placeCircles).
//               Cratermaw (p = FOC / max(0.22 FOC, FOC - D)) body: joint
//                 (0, -50, 0), bone to (0, -100, 0) (up the body); armR /
//                 armL (the rig's arm sgn +1 / -1, +z being the flank
//                 toward the viewer when it faces right): joint the
//                 shoulder, bone shoulder -> wrist, the arm frame drawArm
//                 draws the boom and stick in.
//               The Scorpion (its camera's f = D / max(0.6, D - vz) at the
//                 joint) body: joint the body frame's origin, bone along its
//                 forward axis (one unit); tail: joint the tail's root (its
//                 first segment's origin), bone to the stinger's point (the
//                 first tail: the mega form's second has no part of its
//                 own); clawL / clawR (the rig's claw sd 0 / 1, on its +z
//                 left / -z right): joint the shoulder, bone to the fixed
//                 finger's tip.
// artPoseAt gives the pose the module draws, in its own field names.
// Cratermaw: x01 / groundY01 for the ground point (frame fractions) and alt
// in tank heights; the drawing side adds x = x01 w, groundY = groundY01 h,
// u, alt x u, hp (the fight's health) and reduced. The Scorpion: root, its
// root frame {o, F, U} now, and rootAt(t), its root path as a pure function
// of the animation clock (its gait plants the feet from it; it holds still
// after the end; it answers from the records read so far, and the gait
// looks up to about 0.5 s ahead, so a record arriving can re-aim a foot
// already in the air: the legs are drawn only, never a part or hit), in
// boss units (BK = 4.0 / 2.6 tank heights) of the world
// camera, whose origin is the ground at the frame's middle; the mega form is
// drawn at size S twice over (drawMega), so its size is 'S' (poseAt keeps
// the fight's); the drawing side adds cam (its own camera on that origin),
// u, hp and reduced. C10's pixel test draws it.
//
// ---- The choreography (ruling C9-F2) ----------------------------------------------------------
// The approved views are fixed-time demo loops; the fight has records. The
// record wins: each weapon's art beat is time-scaled into [t0, impactAt] (its
// recovery after impactAt plays at the art's own speed); between records the
// view's idle, move and turn beats play on their own time (the view's loop
// with every attack beat held as a stand, so the boss trundles, turns and
// waits as approved); nothing is anticipated, and a pose already shown never
// changes before a record's t0. A record whose beat would start while the
// body is still in another beat or a phase transition starts when that ends,
// so its impact still lands on impactAt. Attacks thrown from where the boss
// stands (Regolith Spit, the Orbital Drill: not in MOVES, RL-40) play their
// arm beat over whatever the body is doing and never move the body; only
// the arms move, and no new pose generation re-tests shells against them. A
// phase change neither waits for nor cuts such a beat: it plays on over the
// transition to its end (the framework's lastOverlay).
// A cancelled attack (R17: the merge cancels every attack landing more than
// 2 s out, the end every attack still to land) does no damage and changes
// no pose: its record carries no moment of its own, so the beat it cancels
// plays on to its end as laid from t0, harmless (an Undermine stays
// burrowed and surfaces where it was going), and a pose already shown is
// never rewritten. The merge's own record still takes the boss whatever it
// is doing, and the end still freezes it (an escape may find it burrowed).
// The cancel still counts a pose generation when its weapon is in MOVES
// (RL-7, the server's own rule); that re-test finds the same poses.
//   Phase change: a 2 s transition move (spec 3.0: "the boss's own
//   transition move") to the new view's starting stance, then its loop.
//   The entrance: the boss stands at phase 1's stance until the clock starts.
//   The merge: the mega form's stance for MERGE_MS (the fusion cinema draws
//   those 6 s itself), then the mega view's loop. The mega form stays on the
//   centre stage and never flies or burrows (spec 3.0): a Moon Slam or an
//   Undermine it draws from its phase's weapons lands with the body standing.
//   The end: the pose freezes at end.at; the finale or escape cinema takes
//   over.
// The animation clock t (the art's s.t) is seconds since the fight's clock
// started (openAt + ENTRANCE_MS).
//
// The Scorpion (C9b): its loops are its views' (phase 1 turning on the home
// spot, phase 2's 18 s wall crawl, the mega form turning), each weapon beat
// held as a stand (its act idle) unless a record comes; phase 3's loop is
// the Ceiling Drop's from a landing: the recovery with the plate open, the
// climb to the crown, then it hangs on until a Ceiling Drop's record lays
// the hang over its circle and the fall. Its Shard Volley, Stinger Laser,
// Twin Stinger Beams and Claw Mortar are thrown from where it is (not in
// MOVES), moving the tail or the claws only. A Ceiling Drop is the one body
// beat: the time-scaling squeezes the way to the hang, never the approved
// fall (0.5 s) unless the whole is under 1.5 s. The art drops once a 12 s
// loop, hanging from 8.6 s; the server's phase 3 starts one every 3.6-5.2 s
// (its attackInterval at HARD) with 1.5 s of warning, so a drop finds it on
// the floor or the climb, and its way to the hang and the hang's last second
// play in 0.8-1.0 s, at about 3 to 9 times the art's speed (the hang itself
// 0.1-0.3 s; test 10's cadence case): the record wins (C9-F2).
//
// What the approved art does not show is derived and marked DERIVED below:
// the mirrored (rightward) Drill Charge, the Crown Grinder (no approved
// choreography: the Drill Charge at mega size, which also serves the mega
// form's own Drill Charges, spec 3.0), and the mega form's walk back to its
// stance after one. The Scorpion's: a Ceiling Drop's circle away from the
// home spot (its hang along the roof, its way there along the cave, the
// landing and the loop after it there), its phase changes off the floor
// (it lets go and falls), and its thrown attacks over a walk, a turn, a
// phase change's transition (a fall from the wall or the roof too) or the
// mega form (a Shard Volley whips the tail whichever way it faces; a
// Stinger Laser aims both of TWINSTING's tails), and phase 3's Stinger
// Laser (the reach rule's, for a far lane: spec 3.0 "from the roof, where
// it hangs"), which aims from wherever the loop has it, on the floor too,
// at its line held to the frame's floor (a far lane's line beyond the
// frame: at the frame's edge), and at nothing while a Ceiling Drop or
// its recovery plays (its own moment's drop for the near lanes, or the
// last one's): a thrown attack never moves the body. These go to the
// owner at G1.
//
// ---- Bosses moved so far ----------------------------------------------------------------------
// Cratermaw (C9a) and the Crystal Scorpion (C9b). The Hydra, Stormwing and
// the Warden are moved by C9c-C9e (ruling C9-F6); until then createScript
// throws for them, so no fight can stand on a boss whose poses are not the
// approved ones.

import { WB_FX, WB_FW, WB_H, ENTRANCE_MS, TRANSITION_MS, MERGE_MS, BOSSES } from './wb-const.js';
import { groundY01 } from './arena-ground.js';

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- MOVES, PARTS, reach --------------------------------------------------------------------
// Every attack that moves the boss or a part of it (spec 5.8; RL-40's
// minimum, the art adding none for Cratermaw: its Regolith Spit and Orbital
// Drill are thrown from where it stands; nor for the Scorpion: its Ceiling
// Drop is in the minimum, and its other weapons are thrown). C9c-C9e add any
// their art shows.
export const MOVES = Object.freeze({
  drill_charge: true, moon_slam: true, undermine: true, crown_grinder: true,
  ceiling_drop: true, emp_pulse: true, carpet_bomb: true,
});

// The parts that move on their own (spec 5.8; ruling C9-F4). Cratermaw's and
// the Scorpion's are placed below; the others are named by the ruling's list
// and placed by C9c-C9e.
export const PARTS = deepFreeze({
  cratermaw: ['body', 'armR', 'armL'],
  scorpion: ['body', 'tail', 'clawL', 'clawR'],
  hydra: ['body', 'headL', 'headM', 'headR'],
  stormwing: ['body', 'wingL', 'wingR'],
  warden: ['body', 'arm1', 'arm2', 'arm3', 'arm4'],
});

// The stretch of the approved frame each boss's body uses in each phase, size
// and the mega form: [x0, x1] moved from Plan P's measured wb-cam-data.json
// (P2, sha1 906bb5832a52138870733770ff8005254b408b29; its committed copy is
// test/fixtures/wb-pose-probe/cam-data.json, ruling RL-6). The camera frames
// it (spec 6.3); a box outside [0, 1] is approved (ruling P2-1).
const REACH = deepFreeze({
  cratermaw: { p1: { S: [0.1361, 0.7644], M: [0.1064, 0.7941], L: [0.0778, 0.8227] }, p2: { S: [0.2185, 0.7861], M: [0.1967, 0.8101], L: [0.1739, 0.833] }, p3: { S: [0.0446, 0.9554], M: [0.0308, 0.9692], L: [0.016, 0.984] }, mega: [0.3203, 0.7506] },
  scorpion: { p1: { S: [0.3466, 0.6534], M: [0.3226, 0.6774], L: [0.2986, 0.7014] }, p2: { S: [0.0171, 0.9497], M: [0.0034, 0.9577], L: [-0.0092, 0.9669] }, p3: { S: [0.0183, 0.7552], M: [0.0045, 0.7918], L: [-0.0092, 0.8296] }, mega: [0.2288, 0.7701] },
  hydra: { p1: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, p2: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, p3: { S: [0.0514, 0.9486], M: [-0.0161, 1.0161], L: [-0.0836, 1.0836] }, mega: [-0.0138, 1.0138] },
  stormwing: { p1: { S: [0.3318, 0.6705], M: [0.31, 0.6911], L: [0.2883, 0.7129] }, p2: { S: [-0.0287, 1.0435], M: [-0.039, 1.0515], L: [-0.0481, 1.0595] }, p3: { S: [0.3741, 0.6351], M: [0.3558, 0.6557], L: [0.3375, 0.6751] }, mega: [0.3146, 0.6854] },
  warden: { p1: { S: [0.3466, 0.6522], M: [0.3306, 0.6682], L: [0.3146, 0.6843] }, p2: { S: [0.2517, 0.738], M: [0.2345, 0.7541], L: [0.2173, 0.7701] }, p3: { S: [0.3455, 0.6545], M: [0.3295, 0.6705], L: [0.3146, 0.6854] }, mega: [0.3512, 0.6625] },
});

const SIZES = ['S', 'M', 'L'];
export function reach(bossId, phase, size, mega) {
  const r = REACH[bossId];
  if (!r) throw new RangeError(`boss-script reach: unknown boss ${String(bossId)}`);
  if (mega) return { x0: r.mega[0], x1: r.mega[1] };
  if (phase !== 1 && phase !== 2 && phase !== 3) throw new RangeError(`boss-script reach: phase is 1, 2 or 3, not ${String(phase)}`);
  if (!SIZES.includes(size)) throw new RangeError(`boss-script reach: size is S, M or L, not ${String(size)}`);
  const b = r['p' + phase][size];
  return { x0: b[0], x1: b[1] };
}

// ---- The world frame ------------------------------------------------------------------------
// The approved frame in world units, and one tank height in it (the modules'
// TANK_U = min(0.08 h, 0.0368 w)). Every module formula is evaluated here, at
// 12,000 x 5,520 "pixels", so its fractions are the 874 x 402 frame's.
const FW = WB_FW, FH = WB_H;
const U = Math.min(FH * 0.08, FW * 0.0368);

// The modules' easing and helpers (boss-cratermaw.js:118-129), as they are.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const c01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
const eOut = (k) => 1 - Math.pow(1 - c01(k), 3);
const eIn = (k) => Math.pow(c01(k), 3);

// ---- The records ----------------------------------------------------------------------------
const KINDS = ['phase', 'size', 'atk', 'mega', 'end'];
const finite = Number.isFinite;
const applied = new WeakMap();   // script -> how many records it has read (the plan's cache key)
const plans = new WeakMap();     // script -> {n, plan}

export function createScript({ bossId, seed, openAt }, records = null) {
  if (!Object.prototype.hasOwnProperty.call(BOSSES, bossId)) throw new RangeError(`boss-script: unknown boss ${String(bossId)}`);
  if (!IMPL[bossId]) throw new RangeError(`boss-script: the ${bossId}'s poses are not moved into the boss script yet (task C9c-C9e, ruling C9-F6)`);
  if (!finite(openAt)) throw new TypeError(`boss-script: openAt is a time in ms, not ${String(openAt)}`);
  const script = {
    bossId, seed, openAt,
    records: { phases: [], size: [], attacks: [], megaAt: null, end: null, gen: 0 },
  };
  applied.set(script, 0);
  if (records) {
    // A snap's FightRecords, applied again as the fight applied them, in time
    // order (a tracking attack's lock after its first record: a stable sort).
    const recs = [
      ...(records.phases || []).map((p) => ({ kind: 'phase', phase: p.phase, at: p.at })),
      ...(records.size || []).map((s) => ({ kind: 'size', size: s.size, at: s.at })),
      ...(records.attacks || []).map((a) => ({ kind: 'atk', a })),
      ...(records.megaAt == null ? [] : [{ kind: 'mega', at: records.megaAt }]),
      ...(records.end ? [{ kind: 'end', end: records.end }] : []),
    ];
    const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.kind === 'end' ? r.end.at : r.at);
    recs.sort((p, q) => at(p) - at(q));
    for (const r of recs) applyRecord(script, r);
  }
  return script;
}

export function applyRecord(script, rec) {
  if (!script || !script.records || !applied.has(script)) throw new TypeError('boss-script applyRecord: not a script made by createScript');
  if (!rec || !KINDS.includes(rec.kind)) throw new RangeError(`boss-script applyRecord: unknown record ${JSON.stringify(rec)}`);
  const R = script.records;
  let moves = true;
  if (rec.kind === 'phase') {
    if (![1, 2, 3].includes(rec.phase) || !finite(rec.at)) throw new RangeError(`boss-script applyRecord: a phase record is {phase: 1-3, at}, not ${JSON.stringify(rec)}`);
    R.phases.push({ phase: rec.phase, at: rec.at });
  } else if (rec.kind === 'size') {
    if (!SIZES.includes(rec.size) || !finite(rec.at)) throw new RangeError(`boss-script applyRecord: a size record is {size: S/M/L, at}, not ${JSON.stringify(rec)}`);
    R.size.push({ size: rec.size, at: rec.at });
  } else if (rec.kind === 'atk') {
    const a = rec.a;
    if (!a || a.id == null || typeof a.weapon !== 'string' || !finite(a.t0) || !finite(a.impactAt) || !Array.isArray(a.markers)) {
      throw new RangeError(`boss-script applyRecord: an attack record has id, weapon, t0, impactAt and markers: ${JSON.stringify(rec)}`);
    }
    R.attacks.push(a);
    moves = Object.prototype.hasOwnProperty.call(MOVES, a.weapon) && MOVES[a.weapon] === true;
  } else if (rec.kind === 'mega') {
    if (!finite(rec.at)) throw new RangeError(`boss-script applyRecord: a mega record is {at}, not ${JSON.stringify(rec)}`);
    R.megaAt = rec.at;
  } else {
    if (!rec.end || !finite(rec.end.at)) throw new RangeError(`boss-script applyRecord: an end record is {end: {kind, at}}, not ${JSON.stringify(rec)}`);
    R.end = rec.end;
  }
  if (moves) R.gen++;
  applied.set(script, applied.get(script) + 1);
}

function planOf(script) {
  const n = applied.get(script);
  if (n === undefined) throw new TypeError('boss-script: not a script made by createScript');
  const hit = plans.get(script);
  if (hit && hit.n === n) return hit.plan;
  const plan = IMPL[script.bossId].plan(script);
  plans.set(script, { n, plan });
  return plan;
}

// The latest record of a list at or before tMs.
function latest(list, tMs) {
  let found = null;
  for (const r of list) if (r.at <= tMs && (!found || r.at >= found.at)) found = r;
  return found;
}
const phaseAt = (script, t) => { const p = latest(script.records.phases, t); return p ? p.phase : 1; };
const sizeAt = (script, t) => { const s = latest(script.records.size, t); return s ? s.size : 'S'; };
const megaAt = (script, t) => script.records.megaAt !== null && script.records.megaAt <= t;

// The time the pose is of: the end freezes it.
const frozen = (script, tMs) => (script.records.end && tMs > script.records.end.at ? script.records.end.at : tMs);

export function artPoseAt(script, tMs) {
  if (!finite(tMs)) throw new TypeError(`boss-script artPoseAt: tMs is a time in ms, not ${String(tMs)}`);
  const t = frozen(script, tMs);
  return IMPL[script.bossId].art(planOf(script), t, phaseAt(script, t), sizeAt(script, t), megaAt(script, t));
}

// size is the fight's (the hit volumes' table, HIT[boss][size]), which the
// module-shaped pose need not carry: the Scorpion's mega form is drawn at
// size S twice over, whatever the fight's size.
export function poseAt(script, tMs) {
  const a = artPoseAt(script, tMs);
  const d = IMPL[script.bossId].derive(a);
  return {
    x01: d.x01, y01: d.y01, r01: d.r01, facing: d.facing, act: a.act, phase: a.phase, size: sizeAt(script, frozen(script, tMs)), mega: a.mega,
    plane: d.plane, hidden: d.hidden, parts: d.parts, key: d.key,
  };
}

export function weakSpotAt(script, tMs) {
  return IMPL[script.bossId].weak(artPoseAt(script, tMs));
}

// ---- the plan's framework, shared by every boss ---------------------------------------------
// Each boss lays its records out as runs, in time order, each until the next
// starts, and its thrown attacks as overlays over them ({g0, gi, kind, gEnd,
// ...}: they move limbs only, never the body).

// The records as the plan's events, in time order; at one moment the merge,
// a phase, then attacks that move the body (MOVES), then the rest, each in
// the order read. An attack is its first record that is not a cancel (R17: a
// cancel has no moment and its beat plays on as laid, ruling C9-F7); an
// attack whose weapon is not in the boss's weapons (a minion's bolt) is left
// out. extra(the records of one attack) adds fields to its event.
function recordEvents(R, weapons, extra) {
  const ev = [];
  let seq = 0;
  for (const p of R.phases) ev.push({ at: p.at, ord: 2, seq: seq++, kind: 'phase', phase: p.phase });
  if (R.megaAt !== null) ev.push({ at: R.megaAt, ord: 1, seq: seq++, kind: 'mega' });
  const byId = new Map();
  for (const a of R.attacks) { if (!byId.has(a.id)) byId.set(a.id, []); byId.get(a.id).push(a); }
  for (const vs of byId.values()) {
    const a = vs.find((v) => !v.cancel) || vs[0];
    if (!weapons[a.weapon]) continue;
    ev.push(Object.assign({ at: a.t0, ord: MOVES[a.weapon] ? 3 : 4, seq: seq++, kind: 'atk', a }, extra ? extra(vs) : null));
  }
  ev.sort((p, q) => p.at - q.at || p.ord - q.ord || p.seq - q.seq);
  return ev;
}
// a new run starts at g0: drop every run that would start at or after it
function cut(runs, g0) { while (runs.length > 1 && runs[runs.length - 1].g0 >= g0) runs.pop(); }
// the run playing at t
function runAt(runs, t) {
  let lo = 0, hi = runs.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].g0 <= t) lo = m; else hi = m - 1; }
  return runs[lo];
}
// The thrown attacks over a run: those laid while it played and, over a
// phase change's move and the run after it, those laid in the run the move
// took over. A phase change neither waits for a thrown attack nor cancels it
// (the server lands it on impactAt whatever the phase), so its beat plays on
// over the move to its end (C9-F2: the beat plays to impactAt and its
// recovery) and the limbs never snap back to rest. A body attack or the merge
// takes the limbs with the body. ovFrom(runs, g0), read before the move's
// cut, is where the move and the run after it take overlays from.
function ovFrom(runs, g0) { const r = runAt(runs, g0); return r.ov0 !== undefined ? r.ov0 : r.g0; }
// the overlay of a kind laid last at or before t over this run, or null
function lastOverlay(overlays, run, t, kind) {
  const from = run.ov0 !== undefined ? run.ov0 : run.g0;
  let found = null;
  for (const o of overlays) if (o.kind === kind && o.g0 >= from && o.g0 <= t) found = o;
  return found;
}

// ======================================================================================
// CRATERMAW (C9a): moved from boss-cratermaw.js (P2 checkpoint, sha1
// 2086084f71ee4d93191ddddde671ca2e298fe113). Line numbers are that file's.
// ======================================================================================
const IMPL = {};
IMPL.cratermaw = (() => {
  const ARENA = BOSSES.cratermaw.arena;

  // ---- the 3D core (:225-283) ----
  const TH0 = 0.56;
  const ELEV = 0.17;
  const FOC = 1100;
  const CE = Math.cos(ELEV), SE = Math.sin(ELEV);
  const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  function mul3(A, B) {
    return [
      A[0] * B[0] + A[1] * B[3] + A[2] * B[6], A[0] * B[1] + A[1] * B[4] + A[2] * B[7], A[0] * B[2] + A[1] * B[5] + A[2] * B[8],
      A[3] * B[0] + A[4] * B[3] + A[5] * B[6], A[3] * B[1] + A[4] * B[4] + A[5] * B[7], A[3] * B[2] + A[4] * B[5] + A[5] * B[8],
      A[6] * B[0] + A[7] * B[3] + A[8] * B[6], A[6] * B[1] + A[7] * B[4] + A[8] * B[7], A[6] * B[2] + A[7] * B[5] + A[8] * B[8]];
  }
  const ap3 = (M, x, y, z) => [M[0] * x + M[1] * y + M[2] * z, M[3] * x + M[4] * y + M[5] * z, M[6] * x + M[7] * y + M[8] * z];
  const rx3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
  const ry3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  const rz3 = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
  const ELM = [1, 0, 0, 0, CE, SE, 0, -SE, CE];
  const pose = (R, T) => ({ R: R || I3, T: T || [0, 0, 0] });
  function mkView(cx, cy, k, yaw, pitch, bank, sq, off) {
    const R = mul3(ELM, mul3(ry3(yaw), mul3(rz3(pitch || 0), rx3(bank || 0))));
    const s = sq == null ? 1 : sq;
    const M = [R[0], R[1] * s, R[2], R[3], R[4] * s, R[5], R[6], R[7] * s, R[8]];
    const rp = ap3(R, 0, -50, 0), o = off || [0, 0, 0];
    return { R, M, N: R, c0: [-rp[0] + o[0], -50 * CE - rp[1] + o[1], 50 * SE - rp[2] + o[2]], cx, cy, k, foc: FOC, yaw, near: Math.cos(yaw) >= 0 ? 1 : -1 };
  }
  function frm(V, P, lc) {
    const A = P ? mul3(V.M, P.R) : V.M, N = P ? mul3(V.N, P.R) : V.N;
    const t = P ? ap3(V.M, P.T[0], P.T[1], P.T[2]) : null;
    const a0 = t ? [t[0] + V.c0[0], t[1] + V.c0[1], t[2] + V.c0[2]] : V.c0;
    const D = lc ? A[6] * lc[0] + A[7] * lc[1] + A[8] * lc[2] + a0[2] : a0[2];
    const p = V.foc / Math.max(V.foc * 0.22, V.foc - D);
    return { A, N, a0, kp: V.k * p, p, cx: V.cx, cy: V.cy, D, V };
  }
  const PX = (F, x, y, z) => F.cx + (F.A[0] * x + F.A[1] * y + F.A[2] * z + F.a0[0]) * F.kp;
  const PY = (F, x, y, z) => F.cy + (F.A[3] * x + F.A[4] * y + F.A[5] * z + F.a0[1]) * F.kp;
  const facing = (F, nx, ny, nz) => F.N[6] * nx + F.N[7] * ny + F.N[8] * nz;
  // two-bone IK (:207-217)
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

  // ---- the rig: arms, poses, heights (:572, 591-623, 1089-1101, 1214-1235) ----
  const HULL_Z = 30;
  const SHOULDER = [27, -74], ARM_Z = 36, ARM_L1 = 54, ARM_L2 = 82;
  const VENT = { x: 13, y: -60 };
  const POSE = {
    rest: [94, -24, 0.35],
    move: [92, -40, 0.0],
    raise: [62, -138, -0.9],
    strike: [108, -2, 0.8],
    scoop: [108, -6, 1.1],
    feed: [88, -66, -1.9],
    tuck: [60, -132, -0.6],
    roar: [86, -134, -0.2],
    spread: [74, -118, -0.4],
  };
  const mixPose = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const frac = (v) => v - Math.floor(v);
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
  function armFrame(sgn, spread) {
    const R = mul3(ry3(sgn * 0.5 * spread), rx3(sgn * 0.42 * spread));
    return pose(R, [SHOULDER[0], SHOULDER[1], sgn * ARM_Z]);
  }
  function armJoints(pz) {
    return ik(0, 0, pz[0] - SHOULDER[0], pz[1] - SHOULDER[1], ARM_L1, ARM_L2);
  }
  const LADDER = { S: 4.0, M: 4.6, L: 5.2, mega: 8.0 };
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);
  function heightPx(s) { return LADDER.S * (s.u || 30) * sizeMul(s.size) * (s.scale || 1); }
  function yawOf(s) {
    if (typeof s.yaw === 'number' && isFinite(s.yaw)) return s.yaw + (s.orbit || 0);
    let f = s.face == null ? 1 : +s.face;
    if (!isFinite(f)) f = 1;
    f = clamp(f, -1, 1);
    return lerp(Math.PI - TH0, TH0, (f + 1) / 2) + (s.orbit || 0);
  }
  function viewOf(s, H) {
    const k = H / 100, burrow = c01(s.burrow || 0), squash = c01(s.squash || 0);
    const yaw = yawOf(s);
    const dz = s.depth || 0;
    return mkView(s.x, s.groundY - (s.alt || 0) + burrow * H * 1.55, k, yaw, s.pitch || 0, s.bank || 0, 1 - 0.16 * squash, [0, SE * dz, CE * dz]);
  }
  // the bob drawBoss adds (:1437-1440): the view rides it, every part with it
  const bobOf = (s) => (s.act === 'move' && !s.reduced ? Math.sin((s.t || 0) * 15) * 0.6 : s.act === 'idle' && !s.reduced ? Math.sin((s.t || 0) * 2) * 0.4 : 0);
  // the weak spot on the flank that faces the viewer (:1472-1479)
  function coreAt(s) {
    const H = heightPx(s), V = viewOf(s, H);
    V.cy += bobOf(s) * V.k;
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }
  // the mega form (:2062-2069, 2089-2095): only what places it (the rest of
  // primeState is the drawing's)
  function megaH(s) { return LADDER.mega * (s.u || 30) * (s.scale || 1); }
  const MEGA_ARMS = [84, -126, -0.45], MEGA_SPREAD = 0.85;
  const MEGA_ROAR = [60, -134, -0.65];
  function primeState(s) {
    return Object.assign({ spread: MEGA_SPREAD, mega: true }, s, { arms: s.arms || MEGA_ARMS.slice() });
  }
  function coreAtMega(s) {
    const sp = primeState(s);
    const H = megaH(s), V = viewOf(sp, H);
    const F = frm(V, pose(), [VENT.x, VENT.y, V.near * HULL_Z]);
    const fz = Math.abs(facing(F, 0, 0, 1));
    return { x: PX(F, VENT.x, VENT.y, V.near * HULL_Z), y: PY(F, VENT.x, VENT.y, V.near * HULL_Z), r: 12 * F.kp * (0.45 + 0.55 * fz) };
  }

  // ---- the views' ground and choreography constants ----
  // groundFn (:2290-2299) with the arena's ground as the view's o.ground
  const G = (x) => { const v = +groundY01(ARENA, clamp(x / FW, 0, 1)); return v <= 1.5 ? v * FH : v; };
  const TANK_U = (w, h) => Math.min(h * 0.08, w * 0.0368);
  const EASE_OUT = 0.81;
  // viewP2's leap height (:3021-3028), in tank heights of that view (ruling C9-F1)
  const JUMP_TH = (() => {
    const w = FW, h = FH;
    const u = Math.min(TANK_U(w, h) * EASE_OUT, (G(0.5 * w) - Math.max(6, h * 0.015)) / (1.81 * LADDER.M));
    const Hm = heightPx({ u, size: 'M' }), mTop = Math.max(6, h * 0.015);
    const jumpH = Math.max(0, Math.min(clamp(Math.min(G(0.37 * w), G(0.5 * w), G(0.565 * w), G(0.63 * w)) - h * 0.59, h * 0.09, h * 0.235),
      (G(0.5 * w) - mTop - 1.81 * Hm) / 0.42, Math.min(G(0.435 * w), G(0.5 * w), G(0.565 * w)) - mTop - 1.74 * Hm));
    return jumpH / u;
  })();
  // viewP3's eruption hop (:3203-3205), in tank heights of that view
  const HOP_U = TANK_U(FW, FH) * EASE_OUT;
  const hopTH = (lockX, land) => {
    const w = FW, h = FH, Hm = heightPx({ u: HOP_U, size: 'M' });
    const hopH = Math.max(0, Math.min(h * 0.2, Math.min(G(lockX * w), G(land * w), G((lockX * w + land * w) / 2)) - Math.max(6, h * 0.015) - 1.84 * Hm));
    return hopH / HOP_U;
  };
  const LAND = [0.37, 0.63];                   // viewP2's and viewP3's plateau spots (:3036-3040, 3189-3190)
  const ENTRY = { p1: { x: 0.5, face: -1 }, p2: { x: 0.5, face: 1 }, p3: { x: 0.63, face: -1 }, mega: { x: 0.5, face: 1 } };

  // ---- the loops and the beats ------------------------------------------------------------------
  // A segment as viewP1/P2's bossFrom (:2857-2876) reads it: d seconds, its
  // act, x1 (a frame fraction) or none, f1 (a facing) or none, lin, extra.
  // x0 and f0 are wherever the boss is when it starts (on the art's own
  // timeline exactly the art's). A loop's attack beats are held as stands
  // (stand) when no record comes; a spit's arms play over its stand when
  // one does.
  const P1_LOOP = [
    { d: 1.6, act: 'move', x1: 0.43 },              // 0.0-1.6 trundle 0.5 -> 0.43
    { d: 1.6, act: 'idle', stand: true },            // 1.6-3.2 Regolith Spit (left)
    { d: 0.7, act: 'idle', f1: 1 },                  // 3.2-3.9 turn
    { d: 1.5, act: 'move', x1: 0.57 },               // 3.9-5.4 trundle 0.43 -> 0.57
    { d: 1.6, act: 'idle', stand: true },            // 5.4-7.0 Regolith Spit (right)
    { d: 0.7, act: 'idle', f1: -1 },                 // 7.0-7.7 turn
    { d: 2.15, act: 'idle', stand: true },           // 7.7-9.85 Drill Charge
    { d: 0.45, act: 'idle' },                        // 9.85-10.3 (its landing crouch)
    { d: 1.7, act: 'move', x1: 0.5 },                // 10.3-12.0 back to 0.5
  ];
  const P2_LOOP = [
    { d: 0.375, act: 'idle' },                       // 0.0-0.375 (the first half of 0.0-0.75)
    { d: 3.825, act: 'idle', stand: true },          // 0.375-4.2 Moon Slam to 0.63 and the slam
    { d: 0.8, act: 'special', roar: true },          // 4.2-5.0 the roar (the Drillers burst out)
    { d: 0.6, act: 'idle', f1: -1 },                 // 5.0-5.6 turn
    { d: 3.85, act: 'idle', stand: true },           // 5.6-9.45 Moon Slam to 0.37 and the slam
    { d: 0.6, act: 'idle', f1: 1 },                  // 9.45-10.05 turn
    { d: 1.55, act: 'move', x1: 0.5 },               // 10.05-11.6 back to 0.5
    { d: 0.4, act: 'idle' },                         // 11.6-12.0
  ];
  // viewMega (:3408-3420) stands; DERIVED: the walk back to its stance after a
  // body attack moved it (viewP1's walk back, 10.3-12.0).
  const MEGA_LOOP = [
    { d: 1.7, act: 'move', x1: 0.5 },
    { d: Infinity, act: 'idle' },
  ];
  // Each view's loop, the segment it starts at, and where it picks up after
  // a beat (the segment after that beat in the art). viewP3 only burrows and
  // erupts: between, it stands.
  const LOOPS = {
    p1: { segs: P1_LOOP, start: 0, after: { drill: 8 }, otherwise: 0 },
    p2: { segs: P2_LOOP, start: 0, after: { leapR: 2, leapL: 5 }, otherwise: 0 },
    p3: null,
    mega: { segs: MEGA_LOOP, start: 1, after: {}, otherwise: 0 },
  };
  for (const L of Object.values(LOOPS)) if (L) L.len = L.segs.reduce((q, s) => q + s.d, 0);

  // The body attacks' beats: art segments from the art second a0, the art
  // moment of the impact.
  //   Drill Charge (viewP1 :2911-2918; its strip from 7.7, the hit at 9.75):
  //   rev up, ram to 0.33 (DERIVED: to its mirror 0.67 when the strip is on
  //   the right), the landing crouch. DERIVED: the Crown Grinder, which has
  //   no approved choreography, is this beat at mega size.
  const drillBeat = (side) => ({
    key: 'drill', a0: 7.7, ai: 9.75, face: side, turn: 0.7,
    segs: [
      { d: 1.5, act: 'special' },
      { d: 0.65, act: 'special', x1: side < 0 ? 0.33 : 1 - 0.33, ram: true },
      { d: 0.45, act: 'idle', land: true },
    ],
  });
  //   Moon Slam (viewP2 :3031-3052): the crouch (the second half of 0.0-0.75
  //   before the leap to 0.63, 5.6-6.0 before the one to 0.37), the 2.75 s
  //   leap to the record's landing circle, the slam.
  const leapBeat = (land) => (land >= 0.5
    ? { key: 'leapR', a0: 0.375, ai: 3.5, face: 1, turn: 0.6, segs: [{ d: 0.375, act: 'idle', crouch: true }, { d: 2.75, act: 'fly', x1: land, fly: true }, { d: 0.7, act: 'attack', slamEnd: 1, slam: true }] }
    : { key: 'leapL', a0: 5.6, ai: 8.75, face: -1, turn: 0.6, segs: [{ d: 0.4, act: 'idle', crouch: true }, { d: 2.75, act: 'fly', x1: land, fly: true }, { d: 0.7, act: 'attack', slamEnd: 1, slam: true }] });

  // Thrown attacks: Regolith Spit's scoop, feed and spit (viewP1 :2948: atk
  // over the 1.6 s attack; the first rock lands 1.6 x 0.72 + 0.62 + 0.55 s
  // after it starts) and the Orbital Drill's charge (viewMega :3412-3413: from
  // c0, the hit 2.3 s later, easing off for 0.6 s after it).
  const SPIT_D = 1.6, SPIT_IMPACT = 1.6 * 0.72 + 0.62 + 0.55;
  const ORB_IMPACT = 2.3, ORB_AFTER = 0.6;

  const WEAPONS = {
    drill_charge: 'drill', crown_grinder: 'drill', moon_slam: 'leap', undermine: 'under',
    regolith_spit: 'spit', orbital_drill: 'orbital',
  };
  const x01Of = (x) => (x - WB_FX) / FW;
  // which side of the frame's middle a body attack's marker lies on
  const sideOf = (m) => (x01Of(m.k === 'strip' ? (m.x0 + m.x1) / 2 : m.x) < 0.5 ? -1 : 1);

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts
  // (times in ms):
  //   loop   {g0, view, x, face, i}            the view's loop from segment i
  //   stand  {g0, view, x, face, s0}           the entrance, viewP3's waits, the merge
  //   move   {g0, g1, x0, x1, f0, f1}          a phase change's transition
  //   beat   {g0, gi, a0, ai, segs, gEnd}      a Drill Charge or a Moon Slam
  //   under  {g0, gi, ..., gEnd}               an Undermine
  // and the thrown attacks' arm beats, {g0, gi, kind, sigma, gEnd}, which play
  // over a loop or a stand that was already running when they began, and on
  // over a phase change's move and the run after it (lastOverlay). Every
  // run keeps prev, the act (and slamEnd) it took over from, for bossFrom's
  // blend of the arms.
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const ctx = { runs, overlays, startAt };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1', mega: false, x: ENTRY.p1.x, face: ENTRY.p1.face, prev: { act: 'idle' } });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', mega: false, x: ENTRY.p1.x, face: ENTRY.p1.face, i: LOOPS.p1.start, prev: { act: 'idle' } });
    const endAt = R.end ? R.end.at : Infinity;
    // the events (the framework's recordEvents), an Undermine with its lock
    const ev = recordEvents(R, WEAPONS, (vs) => ({ lock: vs.find((v) => !v.cancel && finite(v.lockAt)) || null }));
    let busy = -Infinity, view = 'p1', mega = false, megaT0 = null;
    const lastEnd = { spit: -Infinity, orbital: -Infinity };
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema
        // draws those 6 s, and the mega form then stands where it ends
        const prev = stateAt(ctx, e.at).prev;
        cut(runs, e.at);
        megaT0 = e.at + MERGE_MS;
        runs.push({ type: 'stand', g0: e.at, view: 'mega', mega: true, x: ENTRY.mega.x, face: ENTRY.mega.face, merge: true, megaT0, prev });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', mega: true, x: ENTRY.mega.x, face: ENTRY.mega.face, i: LOOPS.mega.start, megaT0, prev: { act: 'idle' } });
        busy = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;               // the mega form keeps its own loop
        const g0 = Math.max(e.at, busy), st = stateAt(ctx, g0), g1 = g0 + TRANSITION_MS;
        const to = ENTRY[next], ov0 = ovFrom(runs, g0);    // a spit laid before it plays on over it
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, mega, x0: st.x, x1: to.x, f0: st.face, f1: to.face, prev: st.prev, ov0 });
        const prev = { act: to.x !== st.x ? 'move' : 'idle' };
        runs.push(LOOPS[next]
          ? { type: 'loop', g0: g1, view: next, mega, x: to.x, face: to.face, i: LOOPS[next].start, prev, ov0 }
          : { type: 'stand', g0: g1, view: next, mega, x: to.x, face: to.face, prev, ov0 });
        busy = g1; view = next;
        continue;
      }
      const a = e.a, kind = WEAPONS[a.weapon];
      if (mega && (kind === 'leap' || kind === 'under')) continue;   // spec 3.0: no flying or burrowing
      if (kind === 'spit' || kind === 'orbital') {
        // thrown from where it stands: the arms only, while the body is free,
        // one at a time (the first wins)
        if (a.t0 < busy || !(a.impactAt > a.t0) || a.t0 < lastEnd[kind]) continue;
        const art = kind === 'spit' ? SPIT_IMPACT : ORB_IMPACT;
        const sigma = art / ((a.impactAt - a.t0) / 1000);
        const gEnd = kind === 'spit' ? a.t0 + (SPIT_D / sigma) * 1000 : a.impactAt + ORB_AFTER * 1000;
        overlays.push({ g0: a.t0, gi: a.impactAt, kind, sigma, gEnd });
        lastEnd[kind] = gEnd;
        continue;
      }
      // a body attack: from when the body is free, landing on impactAt
      const g0 = Math.max(a.t0, busy);
      if (!(a.impactAt > g0)) continue;                    // no time left: it lands without the body
      const st = stateAt(ctx, g0);
      cut(runs, g0);
      const run = kind === 'under' ? underRun(a, e.lock, g0, st)
        : beatRun(kind === 'leap' ? leapBeat(x01Of(a.markers[0].x)) : drillBeat(sideOf(a.markers[0])), g0, a.impactAt, st);
      Object.assign(run, { view, mega, megaT0 });
      runs.push(run);
      const end = evalRun(ctx, run, run.gEnd);
      const L = LOOPS[view];
      const prev = { act: end.s.act, slamEnd: end.slamEnd };
      runs.push(L
        ? { type: 'loop', g0: run.gEnd, view, mega, megaT0, x: end.s.x01, face: end.s.face, i: L.after[run.key] !== undefined ? L.after[run.key] : L.otherwise, prev }
        : { type: 'stand', g0: run.gEnd, view, mega, megaT0, x: end.s.x01, face: end.s.face, s0: run.after || null, prev });
      busy = run.gEnd;
    }
    return ctx;
  }

  // A body beat: its segments laid in art time from a0, after a turn when the
  // boss does not face where it goes (the views' own turns, 0.7 s in p1 and
  // 0.6 s in p2; from mid-turn too), the part before the impact time-scaled
  // into [g0, gi].
  function beatRun(B, g0, gi, st) {
    const segs = [];
    if (st.face !== B.face) segs.push({ d: B.turn, act: 'idle', f1: B.face });
    for (const s of B.segs) segs.push(Object.assign({}, s));
    let x = st.x, f = st.face, a = B.a0 - (segs.length - B.segs.length) * B.turn;
    const a0 = a;
    for (const s of segs) {
      Object.assign(s, { a, b: a + s.d, x0: x, f0: f });
      a = s.b;
      if (s.x1 !== undefined) x = s.x1;
      if (s.f1 !== undefined) f = s.f1;
    }
    const sigma = (B.ai - a0) / ((gi - g0) / 1000);
    return { type: 'beat', key: B.key, g0, gi, a0, ai: B.ai, sigma, gEnd: gi + (a - B.ai) * 1000, segs, prev: st.prev };
  }

  // An Undermine (viewP3 :3188-3225): the dive where it stands (k 5.2-6.0 of
  // the cycle before: art -0.8..0), the tunnel (0-1.5) toward the circle,
  // first where the record put it and, from its lock on, the locked one (the
  // path bends, it never jumps: a pose shown never changes), the eruption at
  // 1.5 under the locked circle and the hop to the nearer plateau spot,
  // surfaced with the louvres open (2.0-5.2). The part before the eruption
  // is time-scaled into [g0, impactAt].
  function underRun(a, lock, g0, st) {
    const first = x01Of(a.markers[0].x);
    const lockX = lock ? x01Of(lock.markers[0].x) : first;
    // where it surfaces from a circle at x: the nearer plateau spot, facing the way it hops
    const landOf = (x) => (Math.abs(x - LAND[0]) <= Math.abs(x - LAND[1]) ? LAND[0] : LAND[1]);
    const faceOf = (x) => (landOf(x) > x ? 1 : landOf(x) < x ? -1 : (st.face < 0 ? -1 : 1));
    const land = landOf(lockX), face = faceOf(lockX);
    const a0 = -0.8, ai = 1.5, aEnd = 5.2, gi = a.impactAt;
    const sigma = (ai - a0) / ((gi - g0) / 1000);
    const kLock = lock ? clamp(a0 + sigma * (lock.lockAt - g0) / 1000, 0, ai) : ai;
    return {
      type: 'under', key: 'under', g0, gi, a0, ai, sigma, gEnd: gi + (aEnd - ai) * 1000,
      from: st.x, diveFace: st.face < 0 ? -1 : 1, first, firstFace: faceOf(first), lockX, kLock, land, face, hop: hopTH(lockX, land),
      after: { squash: 0, vent: 0 }, prev: st.prev,
    };
  }

  // ---- evaluation -----------------------------------------------------------------------------
  // where a new run starts from: the pose at g0 of the run it cuts
  function stateAt(ctx, g0) {
    const e = evalRun(ctx, runAt(ctx.runs, g0), g0);
    return { x: e.s.x01, face: e.s.face, prev: { act: e.s.act, slamEnd: e.slamEnd } };
  }

  // bossFrom (:2857-2876) on one laid segment at k, el art seconds into it
  function fromSeg(seg, k, el) {
    const kk = seg.lin ? k : ease(k);
    const x1 = seg.x1 === undefined ? seg.x0 : seg.x1;
    const s = { x01: lerp(seg.x0, x1, kk), face: lerp(seg.f0, seg.f1 === undefined ? seg.f0 : seg.f1, ease(k)), act: seg.act };
    if (seg.act === 'move') s.roll = el * 34 * (((x1 - seg.x0) * s.face) < 0 ? -1 : 1);
    return s;
  }
  // bossFrom's blend of the arms across an act change (:2870-2874)
  function blend(s, el, prev) {
    if (!Array.isArray(s.arms) && prev && prev.act !== s.act && el < 0.35) {
      const ps = Object.assign({}, s, { act: prev.act, atk: 1, slam: prev.slamEnd || 0 });
      s.arms = mixPose(actPose(ps), actPose(s), ease(el / 0.35));
    }
  }

  // A loop at t: walk its segments from the run's start, each starting where
  // the one before left the boss. After one whole loop the states repeat, so
  // whole loops beyond it are stepped over.
  function loopAt(run, t) {
    const L = LOOPS[run.view], segs = L.segs, n = segs.length;
    let x = run.x, f = run.face, i = run.i, a = run.g0, prev = run.prev, walked = 0;
    for (;;) {
      const S = segs[i], b = a + S.d * 1000;
      if (t < b) return { seg: Object.assign({}, S, { a, b, x0: x, f0: f }), prev };
      prev = { act: S.act };
      if (S.x1 !== undefined) x = S.x1;
      if (S.f1 !== undefined) f = S.f1;
      a = b; i = (i + 1) % n; walked++;
      if (walked === n && t - a > L.len * 1000) a += Math.floor((t - a) / (L.len * 1000)) * L.len * 1000;
    }
  }

  // The thrown attack of a kind playing at t over this run, or the last one
  // that ended in it: {o, el (art seconds in), on}.
  function overlayAt(ctx, run, t, kind) {
    const found = lastOverlay(ctx.overlays, run, t, kind);
    if (!found) return null;
    const art = kind === 'spit' ? SPIT_IMPACT : ORB_IMPACT;
    const el = t <= found.gi ? found.sigma * (t - found.g0) / 1000 : art + (t - found.gi) / 1000;
    return { o: found, el, on: t < found.gEnd };
  }

  // the mega form's stance at its loop time tau, charged ch (viewMega :3413-3418)
  function megaStance(tau, ch) {
    const P = 12, TAU = Math.PI * 2;
    const arms = mixPose(mixPose(MEGA_ARMS, [76, -130, -0.5], 0.5 + 0.5 * Math.sin(TAU * tau / P * 2 + 1)), MEGA_ROAR, ch * 0.85);
    return { orbit: 0.22 * Math.sin(TAU * tau / P), arms, spread: lerp(MEGA_SPREAD, 1, ch), charge: ch };
  }

  // The module-shaped pose of a run at t (without the clock, the ground's
  // height, the phase or the size): {s, slamEnd}.
  function evalRun(ctx, run, t) {
    if (run.type === 'beat') return beatAt(run, t);
    if (run.type === 'under') return { s: underAt(run, t) };
    // a loop, a stand or a phase change's move (one eased move and turn to the
    // next view's stance, one segment), with the thrown attacks' arms over it
    let seg, prev;
    if (run.type === 'loop') ({ seg, prev } = loopAt(run, t));
    else if (run.type === 'move') { seg = { act: run.x1 !== run.x0 ? 'move' : 'idle', x0: run.x0, x1: run.x1, f0: run.f0, f1: run.f1, a: run.g0, b: run.g1 }; prev = run.prev; }
    else { seg = { act: 'idle', x0: run.x, f0: run.face, a: run.g0, b: Infinity }; prev = run.prev; }
    const el = (t - seg.a) / 1000, k = isFinite(seg.b) ? c01((t - seg.a) / (seg.b - seg.a)) : 0;
    const s = Object.assign(fromSeg(seg, k, el), run.s0 || {});
    if (seg.roar) s.arms = mixPose(POSE.rest, POSE.roar, Math.sin(Math.PI * k));   // viewP2 :3059
    if (run.mega) {
      const tau = run.merge ? 0 : (t - run.megaT0) / 1000;
      let ch = 0;
      const orb = run.merge ? null : overlayAt(ctx, run, t, 'orbital');
      if (orb && orb.el < ORB_IMPACT + ORB_AFTER) ch = Math.min(1, orb.el / 0.6, (ORB_IMPACT + ORB_AFTER - orb.el) / 0.5);
      Object.assign(s, megaStance(tau, ch));
    }
    const sp = run.merge ? null : overlayAt(ctx, run, t, 'spit');
    if (sp && sp.on) { s.act = 'attack'; s.atk = c01(sp.el / SPIT_D); }
    // bossFrom's blend from the act that was showing when this piece began:
    // the segment's start, or a spit's start or end within it
    let p0 = seg.a, from = prev.act, slamEnd = prev.slamEnd;
    const spanned = sp && sp.o.g0 < seg.a && sp.o.gEnd >= seg.a;     // a spit was on when the segment began
    if (spanned) { from = 'attack'; slamEnd = 0; }
    if (sp && sp.on && sp.o.g0 > seg.a) { p0 = sp.o.g0; from = seg.act; slamEnd = 0; }
    if (sp && !sp.on && sp.o.gEnd > seg.a) { p0 = sp.o.gEnd; from = 'attack'; slamEnd = 0; }
    if (!run.mega) blend(s, (t - p0) / 1000, { act: from, slamEnd });
    return { s };
  }

  // A beat at t: its art time, then the segment (viewP1/P2's extras).
  function beatAt(run, t) {
    const tau = t <= run.gi ? run.a0 + run.sigma * (t - run.g0) / 1000 : run.ai + (t - run.gi) / 1000;
    let i = 0;
    while (i < run.segs.length - 1 && tau >= run.segs[i].b) i++;
    const seg = run.segs[i];
    const prev = i ? { act: run.segs[i - 1].act, slamEnd: run.segs[i - 1].slamEnd } : run.prev;
    const el = tau - seg.a, k = c01(el / seg.d);
    const s = fromSeg(seg, k, el);
    if (seg.ram) {
      // viewP1 :2914
      s.x01 = lerp(seg.x0, seg.x1, Math.pow(k, 1.7)); s.roll = -k * 240; s.arms = POSE.tuck.slice(); s.pitch = 0.06 * Math.sin(Math.PI * k);
    }
    if (seg.land) s.squash = (1 - k) * 0.6;                         // viewP1 :2915
    if (seg.fly) {
      // viewP2 :3045-3058
      const lift = Math.pow(Math.sin(Math.PI * k), 0.75), sg = seg.f0 > 0 ? 1 : -1;
      s.alt = JUMP_TH * lift;
      s.x01 = lerp(seg.x0, seg.x1, ease(k));
      s.jets = k < 0.22 ? 1 - (k / 0.22) * 0.38 : k > 0.78 ? 0.62 + 0.38 * (k - 0.78) / 0.22 : 0.62 + 0.06 * Math.sin(tau * 11);
      s.slam = k > 0.8 ? (k - 0.8) / 0.2 : 0;
      s.spin = 0.6;
      const arc = Math.sin(Math.PI * k);
      s.depth = 42 * arc;
      s.yaw = (sg > 0 ? TH0 : Math.PI - TH0) + sg * 0.42 * arc;
      s.bank = -0.1 * arc * sg;
      s.pitch = lerp(-0.12, 0.16, ease(k));
    }
    if (seg.slam) { s.slam = 1; s.atk = 0; s.arms = mixPose(POSE.strike, POSE.rest, ease(k)); s.squash = Math.max(0, 1 - k * 2.2); }   // :3060
    if (seg.crouch) { s.squash = k; s.arms = mixPose(POSE.rest, POSE.raise, ease(k)); }                                              // :3061
    if (!run.mega) blend(s, el, prev);
    return { s, slamEnd: seg.slamEnd };
  }

  // An Undermine at t (viewP3's st(), :3197-3221), k the cycle's art time.
  function underAt(run, t) {
    const k = t <= run.gi ? run.a0 + run.sigma * (t - run.g0) / 1000 : run.ai + (t - run.gi) / 1000;
    if (k < 0) {
      // the dive, where it stood, facing as it did (the cycle before's)
      const q = (k + 0.8) / 0.8, sg = run.diveFace, base = sg > 0 ? TH0 : Math.PI - TH0;
      return { face: sg, x01: run.from, act: 'special', pitch: lerp(0, 0.95, ease(q * 1.6)), burrow: eIn(q), arms: POSE.tuck.slice(), yaw: base + sg * 0.5 * ease(q) };
    }
    // tunnelling, it faces the way it will hop out: from the first circle until the lock
    const sg = k < run.kLock ? run.firstFace : run.face, base = sg > 0 ? TH0 : Math.PI - TH0;
    const s = { face: sg };
    if (k < 1.5) {
      const e = (kk) => ease(kk / 1.5);
      let x;
      if (k < run.kLock) x = lerp(run.from, run.first, e(k));
      else {
        const eL = e(run.kLock), xL = lerp(run.from, run.first, eL);
        x = eL >= 1 ? run.lockX : xL + (run.lockX - xL) * (e(k) - eL) / (1 - eL);
      }
      Object.assign(s, { burrow: 1, x01: x, act: 'special' });
    } else if (k < 2.0) {
      const q = (k - 1.5) / 0.5;
      Object.assign(s, {
        x01: lerp(run.lockX, run.land, ease(q)), burrow: Math.max(0, 1 - q * 3), alt: Math.sin(Math.PI * q) * run.hop, pitch: lerp(-0.7, 0.1, q),
        act: 'fly', jets: 0.6 * (1 - q), arms: POSE.tuck.slice(), yaw: base - sg * (1 - eOut(q)) * 1.5, depth: 30 * Math.sin(Math.PI * q),
      });
    } else {
      Object.assign(s, { x01: run.land, act: 'idle', squash: Math.max(0, 1 - (k - 2.0) / 0.3) * 0.8 });
      s.vent = k < 2.2 ? (k - 2.0) / 0.2 : k > 5.05 ? Math.max(0, 1 - (k - 5.05) / 0.15) : 1;
      if (k > 2.2 && k < 5.0) s.arms = mixPose(POSE.rest, [74, -30, 0.5], 0.5 + 0.5 * Math.sin((k - 2.2) * 3));
    }
    return s;
  }

  // ---- the boss's answers -----------------------------------------------------------------------
  function art(ctx, t, phase, size, mega) {
    const run = runAt(ctx.runs, t);
    const { s } = evalRun(ctx, run, t);
    // a ram in the mega form (DERIVED): it keeps its stance's slow turn and,
    // where the beat does not move them, its guard
    if (run.mega && run.type === 'beat') {
      const m = megaStance((t - run.megaT0) / 1000, 0);
      s.orbit = m.orbit; s.spread = m.spread; s.charge = 0;
      if (!Array.isArray(s.arms)) s.arms = m.arms;
    }
    const out = { t: (t - ctx.startAt) / 1000, x01: s.x01, groundY01: G(s.x01 * FW) / FH };
    for (const k of Object.keys(s)) if (k !== 'x01' && s[k] !== undefined) out[k] = s[k];
    out.phase = phase; out.size = size; out.mega = mega;
    return out;
  }
  // the pose a at the world frame, as the drawing places it
  function worldS(a) {
    const s = Object.assign({}, a, { x: a.x01 * FW, groundY: a.groundY01 * FH, u: U, reduced: false });
    delete s.x01; delete s.groundY01;
    if (a.alt !== undefined) s.alt = a.alt * U;
    return s;
  }
  // drawBoss (:1418-1460) and rigList's arms (:1252-1262, 1290-1296), placed
  function derive(a) {
    const s = worldS(a), mega = !!a.mega;
    const sp = mega ? primeState(s) : s;
    const H = mega ? megaH(s) : heightPx(s);
    const V = viewOf(sp, H);
    if (sp.bob !== false) V.cy += bobOf(sp) * V.k;
    const F0 = frm(V, pose(), [0, -50, 0]);
    const bx = PX(F0, 0, -50, 0), by = PY(F0, 0, -50, 0);
    const body = { x01: bx / FW, y01: by / FH, rot: Math.atan2(PY(F0, 0, -100, 0) - by, PX(F0, 0, -100, 0) - bx), scale: F0.p };
    const pz = Array.isArray(sp.arms) ? sp.arms : actPose(sp);
    const swayPh = (sp.t || 0) * 1.7;
    const armP = (sgn) => {
      const d = sgn === V.near ? 0 : 1.3;
      return [pz[0] + Math.sin(swayPh + d) * 2.2, pz[1] + Math.cos(swayPh * 0.8 + d * 0.85) * 2, pz[2]];
    };
    const spread = c01(sp.spread || 0);
    const arm = (sgn) => {
      const J = armJoints(armP(sgn));
      const F = frm(V, armFrame(sgn, spread), [J.ex * 0.6, J.ey * 0.6, 0]);
      const ox = PX(F, 0, 0, 0), oy = PY(F, 0, 0, 0);
      return { x01: ox / FW, y01: oy / FH, rot: Math.atan2(PY(F, J.wx, J.wy, 0) - oy, PX(F, J.wx, J.wy, 0) - ox), scale: F.p };
    };
    const burrow = c01(sp.burrow || 0);
    return {
      x01: body.x01, y01: body.y01, r01: H / 2 / FH, facing: V.near, plane: 'play', hidden: burrow >= 1,
      parts: { body, armR: arm(1), armL: arm(-1) },
      key: (mega ? 'mega-' : '') + (burrow > 0 ? 'burrow' : a.act || 'idle') + (V.near < 0 ? '-l' : '-r'),
    };
  }
  // The weak spot: the module's own core (coreAt / coreAtMega). Exposure
  // (R16): the louvres open as the eruption's art opens them (vent), and the
  // core the art draws grows with them, 7.2 + 1.8 vent (drawVentCore :746),
  // so the circle grows by that ratio; exposed while the art's ring round the
  // open core shows (vent > 0.4, :773). The mega form's louvres stay as the
  // approved mega view draws them, shut.
  function weak(a) {
    const s = worldS(a);
    const c = a.mega ? coreAtMega(s) : coreAt(s);
    const vent = c01(s.vent || 0);
    return { x01: c.x / FW, y01: c.y / FH, r01: (c.r / FH) * (7.2 + 1.8 * vent) / 7.2, exposed: vent > 0.4 };
  }
  return { plan, art, derive, weak };
})();

// ======================================================================================
// THE CRYSTAL SCORPION (C9b): moved from boss-scorpion.js (P2 checkpoint, sha1
// 328ba935e9c9fd8d0eba3dc73592fdedee6b6a0a; line numbers are that file's), and
// the cave it climbs from arenas.js (Plan P's P10 checkpoint, sha1
// 55e3926e416b873a980074cc5bb4a6a7301aa674: the Geode's cave outline, the same
// in every checkpoint of that file and in the arena the approved views were
// drawn on; its line numbers are marked arenas.js). The rig is posed in the
// views' world space: one camera for the whole frame and a root {o, F, U} in
// boss units (BK tank heights each) that walks the floor, climbs the cave's
// wall and roof (at depth ZW, behind the play plane) and falls.
// ======================================================================================
IMPL.scorpion = (() => {
  const ARENA = BOSSES.scorpion.arena;

  // ---- the module's helpers (:84-107), as they are ----
  const TAU = Math.PI * 2, DEG = Math.PI / 180;
  const sm = (k) => { k = c01(k); return k * k * (3 - 2 * k); };
  const eIn = (k) => { k = c01(k); return k * k * k; };
  const eIO = (k) => { k = c01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
  const frac = (v) => v - Math.floor(v);
  const bump = (t, a, b) => (t <= a || t >= b ? 0 : Math.sin((Math.PI * (t - a)) / (b - a)));
  const wrap = (t, P) => ((t % P) + P) % P;
  const sizeMul = (z) => (z === 'L' ? 1.3 : z === 'M' ? 1.15 : 1);
  const BK = 4.0 / 2.6;

  // ---- 3D math (:157-241): world x right, y up, z toward the viewer ----
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vmad = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const vlen = (a) => Math.hypot(a[0], a[1], a[2]);
  const vnorm = (a) => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  function vortho(v, n) {
    let r = vsub(v, vmul(n, vdot(v, n)));
    if (vlen(r) < 1e-4) r = vsub([0, 0, 1], vmul(n, n[2]));
    if (vlen(r) < 1e-4) r = vsub([1, 0, 0], vmul(n, n[0]));
    return vnorm(r);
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
  function fInv(F, p) {
    const d = vsub(p, F.o), m2 = (F.m || 1) * (F.m || 1);
    return [vdot(d, F.a) / m2, vdot(d, F.b) / m2, vdot(d, F.c) / m2];
  }
  function fAxis(o, dir, up, m) {
    const a = vnorm(dir), b = vortho(up, a), c = vcross(a, b);
    return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m };
  }
  const fT = (x, y, z) => ({ o: [x, y, z], a: [1, 0, 0], b: [0, 1, 0], c: [0, 0, 1], m: 1 });
  function fRZ(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [c, s, 0], b: [-s, c, 0], c: [0, 0, 1], m: 1 }; }
  function fRX(x, y, z, an) { const c = Math.cos(an), s = Math.sin(an); return { o: [x, y, z], a: [1, 0, 0], b: [0, c, s], c: [0, -s, c], m: 1 }; }
  function frameFU(o, F, U, m) { const b = vnorm(U), a = vortho(F, b), c = vcross(a, b); return { o, a: vmul(a, m), b: vmul(b, m), c: vmul(c, m), m }; }
  function ik3(S, T, L1, L2, pole) {
    let d = vsub(T, S), dist = vlen(d) || 1e-3;
    const dn = vmul(d, 1 / dist);
    dist = clamp(dist, Math.abs(L1 - L2) + 1e-3, L1 + L2 - 1e-3);
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist), hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const p = vortho(pole, dn);
    return { knee: vmad(vmad(S, dn, a), p, hh), end: vmad(S, dn, dist) };
  }

  // ---- the camera (:247-278): its views' defaults (its light vectors, for shading only, left out) ----
  const ELEV = 0.17, CAMD = 16;
  function makeCam(ox, oy, k) {
    const e = ELEV, yaw = 0;
    const cam = { ox, oy, k, e, ce: Math.cos(e), se: Math.sin(e), D: CAMD, yaw, cw: Math.cos(yaw), sw: Math.sin(yaw) };
    cam.V = [-cam.sw * cam.ce, cam.se, cam.cw * cam.ce];      // unit vector toward the camera (world)
    return cam;
  }
  function proj(cam, x, y, z, out, i) {
    const X = x * cam.cw + z * cam.sw, Z = -x * cam.sw + z * cam.cw;
    const vy = y * cam.ce - Z * cam.se, vz = y * cam.se + Z * cam.ce, f = cam.D / Math.max(0.6, cam.D - vz);
    out[i] = cam.ox + X * f * cam.k; out[i + 1] = cam.oy - vy * f * cam.k;
    return vz;
  }
  function P2(cam, p) { const o = [0, 0]; proj(cam, p[0], p[1], p[2], o, 0); return o; }
  function vzOf(cam, p) { const Z = -p[0] * cam.sw + p[2] * cam.cw; return p[1] * cam.se + Z * cam.ce; }
  function fOf(cam, p) { return cam.D / Math.max(0.6, cam.D - vzOf(cam, p)); }
  function unproject(cam, sx, sy, z) {
    let y = (cam.oy - sy) / cam.k, x = (sx - cam.ox) / cam.k;
    for (let i = 0; i < 8; i++) {
      const f = cam.D / (cam.D - (y * cam.se + z * cam.ce));
      y = ((cam.oy - sy) / (cam.k * f) + z * cam.se) / cam.ce; x = (sx - cam.ox) / (cam.k * f);
    }
    return [x, y, z];
  }

  // ---- the rig: the pose's numbers and the anchors of its parts (:613-733, 741-918, 936-981) ----
  // Only what places the body, the claws, the first tail and the core: the
  // legs, the plates, the damage and the paint are the drawing's. Nothing
  // here reads the damage stage (hp): the parts and the core stand where
  // they stand at every stage.
  const TAILL = [0.4, 0.41, 0.42, 0.44, 0.46];
  const BOSS = { bodyY: 0.6, tailN: 5, tailL: TAILL, tailBase: [-1.08, 0.08], coreP: [-0.92, 0.2], coreR: 0.17 };   // SPEC.boss (:672-678)
  const TAIL = { rest: [120, 104, -26], cock: [126, 134, -34], whip: [104, 80, -20], high: [100, 32, -12], fall: [128, 120, -30] };
  const CLAW = {
    rest: { h: [1.44, -0.04, 0.62], d: [1, -0.06, -0.28], roll: 0 },
    guard: { h: [1.32, 0.42, 0.68], d: [0.85, 0.42, -0.25], roll: 0.15 },
    spread: { h: [1.2, 0.8, 1.06], d: [0.42, 0.62, 0.72], roll: 0.6 },
    thrust: { h: [1.86, 0.02, 0.48], d: [1, -0.02, -0.04], roll: 0 },
    present: { h: [1.56, 0.44, 1.0], d: [0.86, 0.16, 0.5], roll: 0.25 },
  };
  const mixT = (A, B, k) => [lerp(A[0], B[0], k), lerp(A[1], B[1], k), lerp(A[2], B[2], k)];
  const vlerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  function mixClaw(P, k, w) {
    if (w <= 0) return P;
    const Q = CLAW[k];
    return { h: vlerp(P.h, Q.h, w), d: vlerp(P.d, Q.d, w), roll: lerp(P.roll, Q.roll, w) };
  }
  // poseOf (:694-731): act + extras -> numbers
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
  // addTail (:936-981) without its meshes: the tail's root and the stinger's point
  function tailOf(B, P, zoff, lam, m, which, t, roll) {
    const n = BOSS.tailN, TL = BOSS.tailL;
    const cr = Math.cos(roll || 0), sr = Math.sin(roll || 0);
    const rx = (v) => [v[0], v[1] * cr - v[2] * sr, v[1] * sr + v[2] * cr];
    let a0 = P.tail[0], C = P.tail[1], d = P.tail[2];
    let lamA = lam;
    const aimP = P.aim2 ? P.aim2[which] || P.aim2[0] : P.aim;
    if (aimP && P.aimK > 0) {
      const base = fPt(B, BOSS.tailBase[0], BOSS.tailBase[1] + 0.9, zoff);
      const loc = fInv(B, aimP), b0 = fInv(B, base);
      const dx = loc[0] - b0[0], dy = loc[1] - b0[1], dz = loc[2] - b0[2];
      const la = clamp(Math.atan2(-dz, Math.abs(dx) + 0.6), -0.7, 0.7);
      const phi = clamp(Math.atan2(dy, dx * Math.cos(la) - dz * Math.sin(la)) / DEG, -50, 115);
      const aimT = [112, 112 - (phi + 85), -20];
      a0 = lerp(a0, aimT[0], P.aimK); C = lerp(C, aimT[1], P.aimK); d = lerp(d, aimT[2], P.aimK); lamA = lerp(lam, la, P.aimK);
    }
    let p = [BOSS.tailBase[0], BOSS.tailBase[1], zoff], root = null, tip = null;
    for (let i = 0; i <= n; i++) {
      const th = (i < n ? a0 - (C * i) / (n - 1) : a0 - C + d) * DEG;
      // the module's sway factor (1 - 0.6 * (st === 0 ? 0 : 0)) is 1 at every damage stage
      const la = lamA * (0.4 + (0.6 * i) / n) + 0.05 * Math.sin(t * 1.7 - i * 0.6);
      const ct = Math.cos(th), sn = Math.sin(th), cl = Math.cos(la), sl = Math.sin(la);
      const dirL = rx([ct * cl, sn, -ct * sl]), upL = rx([-sn * cl, ct, sn * sl]);
      const pw = fPt(B, p[0], p[1], p[2]), F = fAxis(pw, fVec(B, dirL[0], dirL[1], dirL[2]), fVec(B, upL[0], upL[1], upL[2]), m);
      if (i === 0) root = F.o;
      if (i < n) p = vadd(p, vmul(dirL, TL[i]));
      else {
        const thb = th - 65 * DEG, cb = Math.cos(thb), sb = Math.sin(thb);
        const bd = rx([cb * cl, sb, -cb * sl]), bu = rx([-sb * cl, cb, sb * sl]);
        const bF = fAxis(fPt(F, 0.4, -0.05, 0), fVec(B, bd[0], bd[1], bd[2]), fVec(B, bu[0], bu[1], bu[2]), m);
        tip = fPt(bF, 0.3, -0.05, 0);
      }
    }
    return { root, tip };
  }
  // buildRig (:741-918): the root frame, the body frame, each claw's shoulder
  // and fixed finger tip, each tail's root and stinger, the core on screen.
  function rig(s, cam) {
    const t = isFinite(s.t) ? +s.t : 0;
    const m = sizeMul(s.size) * (s.megaScale > 0 ? +s.megaScale : 1);   // SPEC.boss.scale 1, no s.scale
    const root = frameFU(s.root.o, s.root.F, s.root.U, m);
    const P = poseOf(s, t, false);
    const mega = !!s.mega;
    let B = fMul(root, fT(-0.45, BOSS.bodyY + P.dy, 0));
    B = fMul(B, fRZ(0, 0, 0, P.pitch)); B = fMul(B, fT(0.45, 0, 0)); B = fMul(B, fRX(0, 0, 0, P.roll));
    const claws = [];
    for (let sd = 0; sd < 2; sd++) {
      const sg = sd ? -1 : 1;
      let C = CLAW.rest;
      C = mixClaw(C, 'guard', P.guard); C = mixClaw(C, 'thrust', P.thrust); C = mixClaw(C, 'spread', P.spread); C = mixClaw(C, 'present', P.present);
      const sh = fPt(B, 0.95, -0.03, sg * 0.3), hand = fPt(B, C.h[0], C.h[1], sg * C.h[2]);
      const pole = vnorm(fVec(B, -0.3, 0.75, sg * 0.75));
      const K = ik3(sh, hand, 0.55 * m, 0.5 * m, pole);
      const dW = vnorm(fVec(B, C.d[0], C.d[1], sg * C.d[2]));
      const bu = vnorm(fVec(B, 0, 1, 0)), bc = vnorm(fVec(B, 0, 0, 1));
      const upH = vnorm(vadd(vmul(bu, Math.cos(C.roll)), vmul(bc, sg * Math.sin(C.roll))));
      const H = fAxis(K.end, dW, upH, m);
      const fFx = fMul(H, fRZ(0.57, 0.09, 0, 0.05 - 0.08 * P.open[sd]));
      claws.push({ sh, tip: fPt(fFx, 0.55, -0.1, 0) });
    }
    const tails = [];
    const nT = mega || P.split > 0 ? 2 : 1;
    for (let k = 0; k < nT; k++) {
      const spl = mega ? 1 : P.split, zoff = (k ? -0.2 : 0.2) * spl, lamOff = (k ? -0.22 : 0.22) * spl, roll = (k ? -0.42 : 0.42) * spl;
      const lamK = k ? -P.lam * 0.8 + 0.05 * Math.sin(t * 1.1) : P.lam;
      tails.push(tailOf(B, P, zoff, lamOff + lamK, m, k, t, roll));
    }
    const coreW = fMul(B, fT(BOSS.coreP[0], BOSS.coreP[1], 0)).o, cS = P2(cam, coreW);
    return { root, B, claws, tails, core: { x: cS[0], y: cS[1], r: BOSS.coreR * m * cam.k * fOf(cam, coreW) * 1.15 } };
  }

  // ---- the world frame: the views' camera and floor (makeW :2700-2708) at 12,000 x 5,520 ----
  const G = (x) => { const v = +groundY01(ARENA, clamp(x / FW, 0, 1)); return v <= 1.5 ? v * FH : v; };
  const CAM = makeCam(FW * 0.5, G(FW * 0.5), U * BK);
  const fl = (x01, z) => { const sx = clamp(x01, 0, 1) * FW; const p = unproject(CAM, sx, G(sx), 0); return [p[0], p[1], z || 0]; };
  const x01Of = (x) => (x - WB_FX) / FW;

  // ---- the cave: the Geode's outline (arenas.js :141-146, 171-172, 2571-2613) ----
  const CAVE = (() => {
    const clamp01 = c01;
    const fract = (x) => x - Math.floor(x);
    const hash = (n) => fract(Math.sin(n * 127.1 + 311.7) * 43758.5453123);
    function vnoise(x, seed) { const i = Math.floor(x), f = x - i; const a = hash(i + seed * 1013), b = hash(i + 1 + seed * 1013); return a + (b - a) * f * f * (3 - 2 * f); }
    function fbm(x, seed, oct) { let s = 0, amp = 0.5, fr = 1, n = 0; for (let k = 0; k < (oct || 3); k++) { s += amp * vnoise(x * fr, seed + k * 7.3); n += amp; amp *= 0.5; fr *= 2.03; } return s / n; }
    const AR = 2.162, FOOT = 0.665;
    const caveRaw = (s) => {
      const ph = Math.PI * (1 - s), c = Math.cos(ph), sn = Math.sin(ph);
      const j = (fbm(s * 23 + 3, 57) - 0.5) * 0.014 * Math.min(1, s * 12, (1 - s) * 12);
      return [0.5 + 0.415 * Math.sign(c) * Math.pow(Math.abs(c), 0.62) + j * Math.sign(c) * Math.abs(c) * 0.5,
        FOOT - 0.59 * Math.pow(Math.abs(sn), 0.62) - j * Math.abs(sn)];
    };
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
    return { atPx(s, w, h) { const p = pt(s), t = tan(s, w, h); return { x: p[0] * w, y: p[1] * h, ang: Math.atan2(t[1], t[0]), nx: -t[1], ny: t[0] }; } };
  })();
  // caveOf (:1676-1702): root keys on the rock, at depth ZW behind the play plane
  const ZW = -7;
  const UP = [0, 1, 0];
  const cv = (() => {
    const atPx = (s) => CAVE.atPx(clamp(s, 0, 1), FW, FH);
    const roofS = (x01) => { let lo = 0.2, hi = 0.8; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (atPx(m).x / FW < x01) lo = m; else hi = m; } return (lo + hi) / 2; };
    const inset = FH * 0.05;
    const key = (t, s, dir, extra, ins) => {
      const a = atPx(s), b = atPx(s + 0.01 * dir), c = atPx(s - 0.01 * dir), d = inset * (ins > 0 ? ins : 1);
      const p = unproject(CAM, a.x + a.nx * d, a.y + a.ny * d, ZW);
      const F = [b.x - c.x, -(b.y - c.y), 0];
      return Object.assign({ t, p, F, U: vnorm([a.nx, -a.ny, 0.65]) }, extra || {});
    };
    const foot = (t, side, extra) => {
      const a = atPx(side < 0 ? 0.004 : 0.996);
      return Object.assign({ t, p: unproject(CAM, a.x - side * FW * 0.03, a.y, ZW), U: UP }, extra || {});
    };
    return { roofS, key, foot };
  })();
  const zBack = (p) => p[2] < -0.8;
  const hazeAt = (p) => clamp(-p[2] / -ZW, 0, 1) * 0.16;

  // makePath (:1241-1272): keyframed root paths {t, p, F, U, stop, ease, fall}, periodic in P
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
        o = [lerp(A.p[0], Bk.p[0], k), lerp(A.p[1], Bk.p[1], eIn(k * 0.9 + 0.1 * k * k)), lerp(A.p[2], Bk.p[2], k)];
      } else {
        const h00 = 2 * k * k * k - 3 * k * k + 1, h10 = k * k * k - 2 * k * k + k, h01 = -2 * k * k * k + 3 * k * k, h11 = k * k * k - k * k;
        const va = A.fall ? [0, 0, 0] : V[i], vb = V[j2];
        o = [0, 1, 2].map((c) => h00 * A.p[c] + h10 * dt * va[c] + h01 * Bk.p[c] + h11 * dt * vb[c]);
      }
      const q = qSlerp(A.q, Bk.q, Bk.ease ? sm(k) : k);
      return { o, F: qRot(q, [1, 0, 0]), U: qRot(q, [0, 1, 0]) };
    };
  }

  // ---- the views ----
  const YL = Math.PI - 0.3, YR = 0.3;
  const yawF = (y) => [Math.cos(y), 0, Math.sin(y)];
  const HOME = fl(0.5, 0);
  // viewP1 (:1625-1652): the floor fight, turning to face each side
  const p1Yaw = (t) => { t = wrap(t, 12); return t < 3.6 ? YL : t < 5.4 ? lerp(YL, YR, eIO((t - 3.6) / 1.8)) : t < 8.6 ? YR : t < 10.4 ? lerp(YR, YL - TAU, eIO((t - 8.6) / 1.8)) : YL; };
  // viewP1's state without its Shard Volleys (held as stands): the claw snap
  function p1Idle(lt) {
    const s = { act: 'idle' };
    const sn = lt - 5.4;
    if (sn > 0 && sn < 0.9) { s.rear = 0.3 * bump(sn, 0, 0.9); const o2 = 0.15 + 0.8 * Math.abs(Math.sin(sn * Math.PI * 2.2)); s.open = [o2, o2]; }
    return s;
  }
  // viewP2 (:1707-1765): the 18 s wall crawl, up the left wall, across the roof, down the right wall
  const sL = cv.roofS(0.4), sM = 0.5, sR = cv.roofS(0.61);
  const P2_PATH = makePath([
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
  const P2_LAS = [{ m0: 5.95, b0: 7.45, x0: 0.04, x1: 0.34 }, { m0: 10.55, b0: 12.05, x0: 0.96, x1: 0.66 }];
  // viewP2's state without its Stinger Lasers (held as stands): the walk and the claw spread as it
  // lowers its Scorplings (not a weapon of the boss's: the fight's minions come on their own)
  function p2Idle(lt, r) {
    const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o) };
    for (const L of P2_LAS) { const a = lt - L.m0; if (a > -0.1 && a < 2.4) s.act = 'idle'; }
    if (lt > 8.7 && lt < 9.9) { s.act = 'idle'; s.spread = 0.5 * bump(lt, 8.7, 9.9); }
    return s;
  }
  // viewP3 (:1852-1905): the Ceiling Drop. Its loop, from a landing at L
  // (the home spot in the art): the recovery (0-1.6, the plate open), the
  // turn, the walk to the left wall, the climb, a stand at sV (6.3-7.7: the
  // art's Shard Volley from the roof, held), the walk to the crown, the hang
  // (8.6-11.0), the fall (11.0-11.5). With no record it hangs on (it never
  // drops on its own); a Ceiling Drop's record lays the hang and the fall.
  const sT = 0.5, sV = cv.roofS(0.4), FR = [1, 0, 0.3];
  const topK = cv.key(8.6, sT, 1, { stop: true, ease: true }, 1.6);
  const arcK = (k, arc) => Object.assign(k, { arc });
  function p3Seq(cache, L) {
    const id = L.join(',');
    let S = cache.get(id);
    if (S) return S;
    const top = topK.p, mid = [lerp(top[0], L[0], 0.5), lerp(top[1], L[1], 0.4), lerp(top[2], L[2], 0.5)];
    const keys = [
      arcK({ t: 0, p: L, F: FR, U: UP, stop: true }, -1),
      arcK({ t: 1.6, p: L, F: FR, U: UP, stop: true }, -1),
      arcK({ t: 1.9, p: L, F: [0.2, 0, 1], U: UP, stop: true, ease: true }, -1),
      arcK({ t: 2.2, p: L, F: [-1, 0, -0.35], U: UP, stop: true, ease: true }, -1),
      arcK({ t: 3.3, p: fl(0.3, -3.2), F: [-1, 0, -0.6], U: UP }, -1),
      arcK(cv.foot(4.4, -1, { F: [-1, 0, -0.25] }), 0),
      arcK(cv.key(4.8, 0.05, 1, { ease: true }), 0.05),
      arcK(cv.key(5.5, 0.2, 1), 0.2),
      arcK(cv.key(6.0, 0.29, 1), 0.29),
      arcK(cv.key(6.3, sV, 1, { stop: true, ease: true }), sV),
      arcK(cv.key(7.7, sV, 1, { stop: true }), sV),
      arcK(Object.assign({}, topK), sT),
      arcK(Object.assign({}, topK, { t: 11.0 }), sT),
      { t: 11.25, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true },
      { t: 11.5, p: L, F: FR, U: UP, fall: true, stop: true },
    ];
    S = { keys, path: makePath(keys, 12) };
    cache.set(id, S);
    return S;
  }
  const P3_START = 2.2;     // the phase's own start: the turn done, facing the left wall (the plate shut)
  const P3_AFTER = 1.9;     // after a landing, the plate shut again: the drop's own recovery ends here
  const seqRoot = (S, tau) => S.path(Math.min(tau, 8.6));
  // viewP3's state (tau from -0.5, a landing at 11.5 of the loop before); from 8.6 it hangs on
  function p3Idle(tau, r) {
    const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o) };
    if (tau >= 8.6) return Object.assign(s, { act: 'idle', plateOpen: 0, open: [0.3 + 0.5 * Math.abs(Math.sin(tau * 9)), 0.3 + 0.5 * Math.abs(Math.cos(tau * 8))], spread: 0.3 });
    const lt = tau < 0 ? tau + 12 : tau;
    s.back = zBack(r.o) && !(lt >= 11.0 && lt < 11.5);
    s.plateOpen = lt < 1.6 ? 1 : lt < 1.9 ? 1 - sm((lt - 1.6) / 0.3) : lt > 11.7 ? sm((lt - 11.7) / 0.3) : 0;
    if (lt < 1.6 || lt > 11.5) { s.act = 'idle'; s.crouch = lt > 11.5 ? 0.9 * bump(lt, 11.45, 12.4) : 0.5 * Math.max(0, 1 - lt / 1.2); }
    const a = (lt - 6.3) / 1.4;
    if (a >= 0 && a <= 1) s.act = 'idle';
    return s;
  }
  // viewMega (:2021-2051): TWINSTING on the home spot, turning to face each side
  const ML = Math.PI - 0.55, MR = 0.55;
  const megaYaw = (t) => { t = wrap(t, 12); return t < 3.6 ? ML : t < 5.4 ? lerp(ML, MR, eIO((t - 3.6) / 1.8)) : t < 8.2 ? MR : t < 10 ? lerp(MR, ML - TAU, eIO((t - 8.2) / 1.8)) : ML; };
  const VIEW = {
    p1: { P: 12, gaitHz: 2.5, root: (lt) => ({ o: HOME, F: yawF(p1Yaw(lt)), U: UP }), idle: (lt) => p1Idle(lt) },
    p2: { P: 18, gaitHz: 5, root: (lt) => P2_PATH(lt), idle: (lt, r) => p2Idle(lt, r) },
    p3: { gaitHz: 5 },
    mega: { P: 12, gaitHz: 2.5, root: (lt) => ({ o: HOME, F: yawF(megaYaw(lt)), U: UP }), idle: () => ({ act: 'idle' }) },
  };
  const HOME_SEQ = p3Seq(new Map(), HOME);
  const STANCE = { p1: () => VIEW.p1.root(0), p2: () => P2_PATH(0), p3: () => seqRoot(HOME_SEQ, P3_START), mega: () => VIEW.mega.root(0) };

  // ---- the attacks ------------------------------------------------------------------------------
  const WEAPONS = { shard_volley: 'volley', stinger_laser: 'laser', ceiling_drop: 'drop', twin_stinger_beams: 'beams', claw_mortar: 'mortar' };
  // The thrown attacks move the tail or the claws only (not in MOVES). Each
  // beat in art seconds from its start: span to the impact, len its own
  // length, on(el) while it shows, fields(el, o) what it sets.
  const BEATS = {
    // Shard Volley (viewP1 :1648-1649 from 1.6, its strip from 2.05, :1659): the tail cocks and whips
    volley: { span: 1.95, len: 1.8, on: (el) => el >= 0 && el <= 1.8, fields: (el) => ({ act: 'attack', atk: el / 1.8 }) },
    // and from the roof in phase 3, quicker (viewP3 :1896-1897 from 6.3, its strip from 6.5, :1913)
    volleyP3: { span: 1.7, len: 1.4, on: (el) => el >= 0 && el <= 1.4, fields: (el) => ({ act: 'attack', atk: el / 1.4 }) },
    // Stinger Laser (viewP2 :1752-1761): from 0.1 s before its red line (m0) to the beam 1.5 s after
    // it (b0), sweeping the line from x0 to x1 in 0.5 s
    laser: {
      span: 1.6, len: 2.5, on: (el) => el > 0 && el < 2.5,
      fields: (el, o) => {
        const k = c01((el - 1.6) / 0.5);
        return { act: 'idle', aim: fl(lerp(o.x0, o.x1, k), 0), aimK: sm((el - 0.1) / 0.45) * (1 - sm((el - 2.1) / 0.4)), charge: c01((el - 1.0) / 0.6) * (el < 2.1 ? 1 : 0), open: [0.6, 0.6] };
      },
    },
    // Twin Stinger Beams (viewMega :2044-2049): both stingers, the two lines swept in 0.8 s
    beams: {
      span: 1.6, len: 2.7, on: (el) => el > 0 && el < 2.7,
      fields: (el, o) => {
        const k = c01((el - 1.6) / 0.8);
        return { aim2: o.lines.map((L) => fl(lerp(L[0], L[1], k), 0)), aimK: sm((el - 0.1) / 0.45) * (1 - sm((el - 2.4) / 0.3)), charge: c01((el - 1.0) / 0.6) * (el < 2.4 ? 1 : 0) };
      },
    },
    // Claw Mortar (viewMega :2050-2051, the first shell landing at 7.35, :2059): the claw cannons rise
    mortar: { span: 1.95, len: 1.4, on: (el) => el > 0 && el < 1.4, fields: (el) => ({ guard: 0.6 * bump(el, 0, 1.4) }) },
  };
  const THROWN = ['volley', 'laser', 'beams', 'mortar'];

  // The Ceiling Drop's hang, over the record's circle (DERIVED: the art hangs
  // at the crown, arc 0.5, over its circle at the home spot): the crown moved
  // along the roof by the circle's offset, so a circle at 0.5 hangs it at
  // the crown exactly; a circle beyond the roof's reach (x under 0.16 or over
  // 0.84) hangs it at the roof's end, and it falls on a slant.
  const R05 = cv.roofS(0.5);
  const hangArc = (x01) => sT + cv.roofS(x01) - R05;
  // the climb's own pace up the wall (viewP3 :1868-1869), in arc per art second
  const PACE = (0.2 - 0.05) / (5.5 - 4.8);
  // where along the cave the loop is at tau (-1 on the floor)
  function arcOf(S, tau) {
    if (tau >= 8.6) return sT;
    const K = S.keys;
    if (tau < K[5].t) return -1;
    for (let i = 5; i < 11; i++) if (tau < K[i + 1].t) return lerp(K[i].arc, K[i + 1].arc, (tau - K[i].t) / (K[i + 1].t - K[i].t));
    return sT;
  }

  // ---- the plan -------------------------------------------------------------------------------
  // The records laid out as runs, in time order, each until the next starts:
  //   stand  {g0, view, root}                the entrance, the merge
  //   loop   {g0, view, tau0, seq?}          the view's loop from art time tau0 (phase 3: from a landing)
  //   move   {g0, g1, view, path, fall}      a phase change's transition
  //   drop   {g0, gi, a0, sigma, path, ...}  a Ceiling Drop: the way to the hang, the hang, the fall
  // and the thrown attacks' beats over a loop that was already running when they began, and on
  // over a phase change's move and the loop after it (lastOverlay).
  function plan(script) {
    const R = script.records;
    const startAt = script.openAt + ENTRANCE_MS;
    const runs = [], overlays = [];
    const endAt = R.end ? R.end.at : Infinity;
    const ctx = { runs, overlays, startAt, endAt, seqs: new Map([[HOME.join(','), HOME_SEQ]]) };
    runs.push({ type: 'stand', g0: -Infinity, view: 'p1', root: STANCE.p1() });
    runs.push({ type: 'loop', g0: startAt, view: 'p1', tau0: 0 });
    // the events (the framework's recordEvents; a Scorpling's bolt is left out)
    const ev = recordEvents(R, WEAPONS);
    let busy = -Infinity, view = 'p1', mega = false;
    const lastEnd = { volley: -Infinity, laser: -Infinity, beams: -Infinity, mortar: -Infinity };
    for (const e of ev) {
      if (e.at > endAt) break;
      if (e.kind === 'mega') {
        // the merge takes the boss whatever it is doing: the fusion cinema
        // draws those 6 s, and the mega form then stands on the home spot
        const megaT0 = e.at + MERGE_MS;
        cut(runs, e.at);
        runs.push({ type: 'stand', g0: e.at, view: 'mega', root: STANCE.mega(), merge: true });
        runs.push({ type: 'loop', g0: megaT0, view: 'mega', tau0: 0 });
        busy = megaT0; view = 'mega'; mega = true;
        continue;
      }
      if (e.kind === 'phase') {
        const next = 'p' + e.phase;
        if (mega || next === view) continue;               // the mega form keeps its own loop
        const g0 = Math.max(e.at, busy), g1 = g0 + TRANSITION_MS;
        const st = stateAt(ctx, g0), ov0 = ovFrom(runs, g0);   // a thrown beat laid before it plays on over it
        cut(runs, g0);
        runs.push(Object.assign(moveRun(st, next, g0, g1), { ov0 }));
        runs.push(next === 'p3' ? { type: 'loop', g0: g1, view: 'p3', tau0: P3_START, seq: HOME_SEQ, ov0 } : { type: 'loop', g0: g1, view: next, tau0: 0, ov0 });
        busy = g1; view = next;
        continue;
      }
      const a = e.a, kind = WEAPONS[a.weapon];
      if (kind === 'drop') {
        // spec 3.0: the mega form never climbs, and a drop belongs to the cave
        // of phase 3; from when the body is free, landing on impactAt
        if (mega || view !== 'p3') continue;
        const g0 = Math.max(a.t0, busy);
        if (!(a.impactAt > g0)) continue;                  // no time left: it lands without the body
        const st = stateAt(ctx, g0);
        if (!st.seq) continue;                             // never: phase 3's body is always in its loop when free
        cut(runs, g0);
        const run = dropRun(ctx, a, g0, st);
        runs.push(run);
        runs.push({ type: 'loop', g0: run.gEnd, view: 'p3', tau0: P3_AFTER, seq: run.seq });
        busy = run.gEnd;
        continue;
      }
      // thrown from where it is: the tail or the claws only, while the body
      // is free, one at a time (the first wins)
      if (a.t0 < busy || !(a.impactAt > a.t0) || a.t0 < lastEnd[kind]) continue;
      const B = kind === 'volley' && view === 'p3' ? BEATS.volleyP3 : BEATS[kind];
      const sigma = B.span / ((a.impactAt - a.t0) / 1000);
      const gEnd = B.len <= B.span ? a.t0 + (B.len / sigma) * 1000 : a.impactAt + (B.len - B.span) * 1000;
      const o = { g0: a.t0, gi: a.impactAt, kind, B, sigma, gEnd };
      if (kind === 'laser') { o.x0 = x01Of(a.markers[0].x0); o.x1 = x01Of(a.markers[0].x1); }
      if (kind === 'beams') o.lines = [0, 1].map((i) => { const m = a.markers[Math.min(i, a.markers.length - 1)]; return [x01Of(m.x0), x01Of(m.x1)]; });
      overlays.push(o);
      lastEnd[kind] = gEnd;
    }
    return ctx;
  }
  // where a new run starts from: the root at g0 of the run it cuts, and in
  // phase 3's loop how far along it is
  function stateAt(ctx, g0) {
    const run = runAt(ctx.runs, g0);
    const st = { root: evalRun(ctx, run, g0).r };
    if (run.type === 'loop' && run.view === 'p3') { st.seq = run.seq; st.tau = run.tau0 + (g0 - run.g0) / 1000; }
    return st;
  }

  // A phase change (spec 3.0: 2 s, the boss's own transition move) to the
  // next view's stance: on the floor, one eased walk and turn; on the wall
  // or the roof (DERIVED: the art never leaves the cave but by a Ceiling
  // Drop), it holds 1.5 s, lets go and falls to it as the drop falls.
  function moveRun(st, next, g0, g1) {
    const to = STANCE[next](), R0 = st.root;
    const k0 = { t: 0, p: R0.o, F: R0.F, U: R0.U, stop: true };
    const run = { type: 'move', g0, g1, view: next, land: to.o };
    if (R0.U[1] >= 0.9) {
      run.fall = false;
      run.moving = vlen(vsub(to.o, R0.o)) > 1e-9;
      run.path = makePath([k0, { t: 2, p: to.o, F: to.F, U: to.U, stop: true, ease: true }], 3);
    } else {
      const mid = [lerp(R0.o[0], to.o[0], 0.5), lerp(R0.o[1], to.o[1], 0.4), lerp(R0.o[2], to.o[2], 0.5)];
      run.fall = true;
      run.path = makePath([Object.assign({}, k0, { ease: true }), Object.assign({}, k0, { t: 1.5, ease: true }),
        { t: 1.75, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true }, { t: 2, p: to.o, F: to.F, U: to.U, fall: true, stop: true }], 3);
    }
    return run;
  }

  // A Ceiling Drop (viewP3 :1865-1905, its circle :1913): from where phase
  // 3's loop has it, the way to the hang over the record's circle (DERIVED
  // where the art's route does not lead there: along the route the loop is
  // on, as far as the circle, then along the cave at the climb's pace), the
  // hang's last second (10.0-11.0), the half-roll fall onto the circle
  // (11.0-11.5), all time-scaled into [g0, impactAt]: the fall at its own
  // speed, 0.5 s, and the way and the hang into the time before it (when the
  // whole is under 1.5 s, the fall takes the last third of it), so a long way never
  // squeezes the approved fall into a blink; then its recovery as the
  // loop's own (the crouch, the plate swinging open, 11.5 -> 1.9 of the
  // next loop) at the art's speed, from where it landed. A circle away from
  // the home spot (DERIVED) moves the hang, the landing and the loop after
  // it there.
  function dropRun(ctx, a, g0, st) {
    const x = x01Of(a.markers[0].x), L = fl(x, 0), sh = hangArc(x);
    const S = st.seq, tau = st.tau, R0 = st.root;
    const keys = [{ t: 0, p: R0.o, F: R0.F, U: R0.U, stop: true }];
    let tH = 0, hk = keys[0], hang0 = 10.0;
    if (tau >= 8.6 && Math.abs(sh - sT) < 1e-12) hang0 = tau;     // hanging over the circle already: its claws snap on
    else {
      let last = { t: 0, arc: arcOf(S, tau) };
      if (sh > last.arc) {
        for (let i = 3; i <= 9; i++) {
          const k = S.keys[i];
          if (k.t > tau && k.arc < sh) { keys.push(Object.assign({}, k, { t: k.t - tau })); last = { t: k.t - tau, arc: k.arc }; }
        }
      }
      const dir = sh >= last.arc ? 1 : -1, dist = Math.abs(sh - last.arc), n = Math.max(1, Math.ceil(dist / 0.1 - 1e-9));
      for (let j = 1; j < n; j++) keys.push(cv.key(last.t + (dist * j) / n / PACE, last.arc + ((sh - last.arc) * j) / n, dir));
      tH = last.t + Math.max(dist / PACE, 0.05);
      hk = cv.key(tH, sh, dir, { stop: true, ease: true }, 1.6);
      keys.push(hk);
    }
    const top = hk.p, mid = [lerp(top[0], L[0], 0.5), lerp(top[1], L[1], 0.4), lerp(top[2], L[2], 0.5)];
    keys.push(Object.assign({}, hk, { t: tH + 1.0, stop: true, ease: true }));
    keys.push({ t: tH + 1.25, p: mid, F: [1, 0, 0.15], U: [0, 0.15, 1], fall: true });
    keys.push({ t: tH + 1.5, p: L, F: FR, U: UP, fall: true, stop: true });
    const a0 = 10.0 - tH, gi = a.impactAt, gf = gi - Math.min(500, (gi - g0) / 3);
    return {
      type: 'drop', g0, gf, gi, a0, sigma: (11.0 - a0) / ((gf - g0) / 1000), sigmaF: 0.5 / ((gi - gf) / 1000), path: makePath(keys, tH + 3), hang0, land: L,
      gEnd: gi + (P3_AFTER + 0.5) * 1000, seq: p3Seq(ctx.seqs, L),
    };
  }

  // ---- evaluation: {r: the root, s: the pose's own fields, gaitHz} --------------------------------
  function overlayAt(ctx, run, t, kind) {
    const found = lastOverlay(ctx.overlays, run, t, kind);
    if (!found) return null;
    const el = t <= found.gi ? found.sigma * (t - found.g0) / 1000 : found.B.span + (t - found.gi) / 1000;
    return found.B.on(el) ? found.B.fields(el, found) : null;
  }
  // the thrown attacks' fields over a loop's or a move's own; a body falling
  // from the wall or the roof stays in the air (its act, and so its key)
  function thrownOver(ctx, run, t, s) {
    const fly = s.act === 'fly';
    for (const kind of THROWN) { const f = overlayAt(ctx, run, t, kind); if (f) Object.assign(s, f); }
    if (fly) s.act = 'fly';
    return s;
  }
  function evalRun(ctx, run, t) {
    if (run.type === 'stand') return { r: run.root, s: { act: 'idle' }, gaitHz: VIEW[run.view].gaitHz };
    if (run.type === 'move') {
      const k = 2 * c01((t - run.g0) / (run.g1 - run.g0)), r = run.path(k);
      const s = { act: run.fall ? (k < 1.5 ? 'idle' : 'fly') : run.moving ? 'move' : 'idle', haze: hazeAt(r.o), back: zBack(r.o) };
      if (run.fall && k >= 1.5) Object.assign(s, { back: false, shadowAt: [r.o[0], run.land[1], r.o[2]], shadowH: Math.max(0, r.o[1] - run.land[1]) });
      return { r, s: thrownOver(ctx, run, t, s), gaitHz: VIEW[run.view].gaitHz };
    }
    if (run.type === 'drop') {
      if (t >= run.gi) {
        const tau = -0.5 + (t - run.gi) / 1000, r = seqRoot(run.seq, tau);
        return { r, s: p3Idle(tau, r), gaitHz: VIEW.p3.gaitHz };
      }
      const lt = t < run.gf ? run.a0 + run.sigma * (t - run.g0) / 1000 : 11.0 + run.sigmaF * (t - run.gf) / 1000;
      const r = run.path(lt - run.a0);
      const s = { act: 'move', haze: hazeAt(r.o), back: zBack(r.o), plateOpen: 0 };
      if (lt >= 11.0) Object.assign(s, { act: 'fly', back: false, shadowAt: [r.o[0], run.land[1], r.o[2]], shadowH: Math.max(0, r.o[1] - run.land[1]) });
      else if (lt >= 10.0) {
        const h = lt - 10.0 + run.hang0;
        Object.assign(s, { act: 'idle', open: [0.3 + 0.5 * Math.abs(Math.sin(h * 9)), 0.3 + 0.5 * Math.abs(Math.cos(h * 8))], spread: 0.3 });
      }
      return { r, s, gaitHz: VIEW.p3.gaitHz };
    }
    // a loop, with the thrown attacks over it
    let r, s;
    if (run.view === 'p3') {
      const tau = run.tau0 + (t - run.g0) / 1000;
      r = seqRoot(run.seq, tau); s = p3Idle(tau, r);
    } else {
      const V = VIEW[run.view], lt = wrap(run.tau0 + (t - run.g0) / 1000, V.P);
      r = V.root(lt); s = V.idle(lt, r);
    }
    return { r, s: thrownOver(ctx, run, t, s), gaitHz: VIEW[run.view].gaitHz };
  }

  // ---- the boss's answers -----------------------------------------------------------------------
  const copyRoot = (r) => ({ o: r.o.slice(), F: r.F.slice(), U: r.U.slice() });
  // The module-shaped pose: root, the root frame at this moment, and rootAt,
  // the root path as a pure function of the animation clock (the module's
  // gait plants the feet from it; it holds still after the end), in boss
  // units of the world camera, whose origin is the ground at the frame's
  // middle. The drawing side adds cam (its own view of that point), u, hp
  // and reduced; the mega form is drawn at size S twice over (drawMega).
  function art(ctx, t, phase, size, mega) {
    const e = evalRun(ctx, runAt(ctx.runs, t), t);
    const out = { t: (t - ctx.startAt) / 1000, root: copyRoot(e.r), gaitHz: e.gaitHz };
    for (const k of Object.keys(e.s)) if (e.s[k] !== undefined) out[k] = e.s[k];
    out.phase = phase; out.size = mega ? 'S' : size; out.mega = mega;
    out.rootAt = (tt) => { const g = Math.min(ctx.startAt + tt * 1000, ctx.endAt); return copyRoot(evalRun(ctx, runAt(ctx.runs, g), g).r); };
    return out;
  }
  const rigOf = (a) => rig(a.mega ? Object.assign({}, a, { megaScale: 2, split: 1 }) : a, CAM);
  // the pose at the world frame, its parts in the C9/C10 frames (the header)
  function derive(a) {
    const mega = !!a.mega, info = rigOf(a);
    const part = (j, b) => {
      const o = P2(CAM, j), e = P2(CAM, b);
      return { x01: o[0] / FW, y01: o[1] / FH, rot: Math.atan2(e[1] - o[1], e[0] - o[0]), scale: fOf(CAM, j) };
    };
    const body = part(info.B.o, fPt(info.B, 1, 0, 0));
    const claw = (sd) => part(info.claws[sd].sh, info.claws[sd].tip);
    const facing = vdot(vnorm(info.root.c), CAM.V) >= 0 ? 1 : -1;
    const up = vnorm(a.root.U);
    const surface = a.act === 'fly' || up[1] >= 0.5 ? '' : up[1] <= -0.5 ? 'roof-' : 'wall-';
    return {
      x01: body.x01, y01: body.y01, r01: (2.6 * BK * U * sizeMul(a.size) * (mega ? 2 : 1)) / 2 / FH, facing,
      plane: a.back ? 'behind' : 'play', hidden: false,
      parts: { body, tail: part(info.tails[0].root, info.tails[0].tip), clawL: claw(0), clawR: claw(1) },
      key: (mega ? 'mega-' : '') + surface + (a.act || 'idle') + (facing < 0 ? '-l' : '-r'),
    };
  }
  // The weak spot: the module's own core (coreAt / coreAtMega). Exposure
  // (R16): "double damage while the plate is open" (its CORE EXPOSED call,
  // :1568), so exposed while plateOpen > 0; the core's glow the art draws
  // grows with the plate, 2.2 + 1.6 plateOpen core radii (paintFx :1068),
  // and the circle grows by that ratio. The mega form's plate stays shut, as
  // the approved mega view draws it.
  function weak(a) {
    const c = rigOf(a).core, po = c01(a.plateOpen || 0);
    return { x01: c.x / FW, y01: c.y / FH, r01: (c.r / FH) * (2.2 + 1.6 * po) / 2.2, exposed: po > 0 };
  }
  return { plan, art, derive, weak };
})();
