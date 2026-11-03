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
//   x01, y01  the body centre: the rig's body point (0, -50, 0) as drawn,
//             the idle and move bob included.
//   r01       half the body height over the frame height: heightPx / 2 / h.
//   facing    1 or -1: the side of the boss nearest the viewer (the rig's
//             near flank), which flips as a turn passes the front view.
//   hidden    burrowed: fully under the ground (burrow 1), drawn as nothing
//             but the burrowing mound, and never hit.
//   key       the hit volumes' pose key (C10): 'mega-' in the mega form,
//             then 'burrow' while sunk at all, else the act, then '-r' or
//             '-l' for facing; the volumes of each key are fitted in it.
//   parts     one frame per part (PARTS), the C9/C10 contract C10's qaPart
//             inverts: origin = the part's joint projected as drawn (x01,
//             y01); rot = the canvas angle (y down, atan2(dy, dx)) of the
//             part's bone projected as drawn; scale = the perspective factor
//             p = FOC / max(0.22 FOC, FOC - D) of the frame the rig draws
//             the part in. The circles C10 fits are in world units in that
//             frame (shot-state.js placeCircles).
//               Cratermaw body: joint (0, -50, 0), bone to (0, -100, 0) (up
//                 the body); armR / armL (the rig's arm sgn +1 / -1, +z
//                 being the flank toward the viewer when it faces right):
//                 joint the shoulder, bone shoulder -> wrist, the arm frame
//                 drawArm draws the boom and stick in.
// artPoseAt gives the pose the module draws, in its own field names, with
// x01 / groundY01 for the ground point (frame fractions) and alt in tank
// heights; the drawing side adds x = x01 w, groundY = groundY01 h, u, alt x
// u, hp (the fight's health) and reduced. C10's pixel test draws it.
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
// the arms move, and no new pose generation re-tests shells against them.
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
// What the approved art does not show is derived and marked DERIVED below:
// the mirrored (rightward) Drill Charge, the Crown Grinder (no approved
// choreography: the Drill Charge at mega size, which also serves the mega
// form's own Drill Charges, spec 3.0), and the mega form's walk back to its
// stance after one. These go to the owner at G1.
//
// ---- Bosses moved so far ----------------------------------------------------------------------
// Cratermaw (C9a). The Scorpion, the Hydra, Stormwing and the Warden are moved
// by C9b-C9e (ruling C9-F6); until then createScript throws for them, so no
// fight can stand on a boss whose poses are not the approved ones.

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
// Drill are thrown from where it stands). C9b-C9e add any their art shows.
export const MOVES = Object.freeze({
  drill_charge: true, moon_slam: true, undermine: true, crown_grinder: true,
  ceiling_drop: true, emp_pulse: true, carpet_bomb: true,
});

// The parts that move on their own (spec 5.8; ruling C9-F4). Cratermaw's are
// placed below; the others are named by the ruling's list and placed by
// C9b-C9e.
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
  if (!IMPL[bossId]) throw new RangeError(`boss-script: the ${bossId}'s poses are not moved into the boss script yet (task C9b-C9e, ruling C9-F6)`);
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

export function poseAt(script, tMs) {
  const a = artPoseAt(script, tMs);
  const d = IMPL[script.bossId].derive(a);
  return {
    x01: d.x01, y01: d.y01, r01: d.r01, facing: d.facing, act: a.act, phase: a.phase, size: a.size, mega: a.mega,
    plane: d.plane, hidden: d.hidden, parts: d.parts, key: d.key,
  };
}

export function weakSpotAt(script, tMs) {
  return IMPL[script.bossId].weak(artPoseAt(script, tMs));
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
  // over a loop or a stand that was already running when they began. Every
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
    // The events in time order; at one moment the end, the merge, a phase,
    // then attacks that move the body, then the rest, each in the order read.
    const ev = [];
    let seq = 0;
    for (const p of R.phases) ev.push({ at: p.at, ord: 2, seq: seq++, kind: 'phase', phase: p.phase });
    if (R.megaAt !== null) ev.push({ at: R.megaAt, ord: 1, seq: seq++, kind: 'mega' });
    const byId = new Map();
    for (const a of R.attacks) { if (!byId.has(a.id)) byId.set(a.id, []); byId.get(a.id).push(a); }
    for (const vs of byId.values()) {
      // a cancel (R17) has no moment: its beat plays on as laid (the header)
      const a = vs.find((v) => !v.cancel) || vs[0];
      if (!WEAPONS[a.weapon]) continue;                    // not Cratermaw's (a minion's bolt)
      ev.push({ at: a.t0, ord: MOVES[a.weapon] ? 3 : 4, seq: seq++, kind: 'atk', a, lock: vs.find((v) => !v.cancel && finite(v.lockAt)) || null });
    }
    ev.sort((p, q) => p.at - q.at || p.ord - q.ord || p.seq - q.seq);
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
        const to = ENTRY[next];
        cut(runs, g0);
        runs.push({ type: 'move', g0, g1, view: next, mega, x0: st.x, x1: to.x, f0: st.face, f1: to.face, prev: st.prev });
        const prev = { act: to.x !== st.x ? 'move' : 'idle' };
        runs.push(LOOPS[next]
          ? { type: 'loop', g0: g1, view: next, mega, x: to.x, face: to.face, i: LOOPS[next].start, prev }
          : { type: 'stand', g0: g1, view: next, mega, x: to.x, face: to.face, prev });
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
  // a new run starts at g0: drop every run that would start at or after it
  function cut(runs, g0) { while (runs.length > 1 && runs[runs.length - 1].g0 >= g0) runs.pop(); }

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
  const runAt = (runs, t) => {
    let lo = 0, hi = runs.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (runs[m].g0 <= t) lo = m; else hi = m - 1; }
    return runs[lo];
  };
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
    let found = null;
    for (const o of ctx.overlays) if (o.kind === kind && o.g0 >= run.g0 && o.g0 <= t) found = o;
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
    if (run.type === 'move') {
      // a phase change: one eased move and turn to the next view's stance
      const el = (t - run.g0) / 1000, k = c01((t - run.g0) / (run.g1 - run.g0));
      const s = fromSeg({ act: run.x1 !== run.x0 ? 'move' : 'idle', x0: run.x0, x1: run.x1, f0: run.f0, f1: run.f1 }, k, el);
      blend(s, el, run.prev);
      return { s };
    }
    // a loop or a stand, with the thrown attacks' arms over it
    let seg, prev;
    if (run.type === 'loop') ({ seg, prev } = loopAt(run, t));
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
