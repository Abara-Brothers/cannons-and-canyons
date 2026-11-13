// A stand-in for the boss script, for the World Boss server's suites (Plan S
// task S3).
//
// public/wb/boss-script.js (Plan C's C9) and public/wb/hit-volumes.js (C10)
// give the boss's pose and hit volumes from the approved art. The fight is
// written and tested before they exist, against this stub, which has their
// interface (the plan's Shared shapes) and the simplest boss that exercises
// it: a static disc of radius 1,000 standing 100 units above the middle of the
// approved frame, which moves for one attack (Moon Slam) and hides for one
// (Undermine). That is enough for a leap to turn a hit into a miss, for a
// burrowed boss to be unhittable, and for every number in a test to be worked
// out by hand. C9's own suite checks that this stub returns the same keys as
// the real script, so the fight cannot come to rely on a field the real one
// lacks.
//
//   createScript({bossId, seed, openAt}, records) -> {bossId, recs: []};
//       records (a snapshot's FightRecords) are loaded at once.
//   applyRecord(script, rec) pushes rec onto script.recs, in time order.
//   poseAt(script, tMs) and weakSpotAt(script, tMs): frame fractions.
//   reach() -> {x0: 0.31, x1: 0.69}, the boss stage.
//   stageOf(bossId, hp): each boss's damage stage, as the real script's.
//   MOVES: the stub's two moving attacks. PARTS: one part, 'body'.
//   BONES: one bone, 'body', of the part 'body' (ruling C10-N13 1.7).
//   HIT[bossId][form].body.body = [0, 0, 0, 1000]: the disc, a sphere in its
//   bone's frame, which poseAt's bones.body (w 1, no turn) places exactly
//   where the disc stands, for every form (S, M, L and mega).
//
// Positions are frame fractions, as the real script gives them: the server
// converts with x = WB_FX + x01 * WB_FW, y = y01 * WB_H, r = r01 * WB_H.
import { groundY01, x01Of } from '../../public/wb/arena-ground.js';
import { BOSSES, WB_FW, WB_H } from '../../public/wb/wb-const.js';

const FORMS = ['S', 'M', 'L', 'mega'];
const KINDS = ['phase', 'size', 'atk', 'mega', 'end', 'stage'];

export const MOVES = Object.freeze({ moon_slam: true, undermine: true });
export const PARTS = Object.freeze(Object.fromEntries(Object.keys(BOSSES).map((b) => [b, Object.freeze(['body'])])));
export const BONES = Object.freeze(Object.fromEntries(Object.keys(BOSSES).map((b) => [b, Object.freeze({
  body: Object.freeze({ body: Object.freeze({ kind: 'solid', forms: 'all' }) }),
})])));
export const HIT = Object.freeze(Object.fromEntries(Object.keys(BOSSES).map((b) => [b, Object.freeze(Object.fromEntries(
  FORMS.map((form) => [form, Object.freeze({ body: Object.freeze({ body: Object.freeze([0, 0, 0, 1000]) }) })]),
))])));

// Each boss's damage stage of its health fraction: the real script's
// stageOf (public/wb/boss-script.js, from each boss's art), copied so the
// server's suites need nothing of the real script. wb_script.mjs checks
// the two give the same stage over every boss and the threshold ties.
const STAGE_OF = {
  cratermaw: (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3),
  scorpion: (hp) => { hp = hp == null || !Number.isFinite(+hp) ? 1 : +hp; return hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3; },
  hydra: (hp) => (hp >= 0.66 ? 0 : hp >= 0.33 ? 1 : hp >= 0.1 ? 2 : 3),
  stormwing: (hp) => (hp > 0.66 ? 0 : hp > 0.33 ? 1 : hp > 0.1 ? 2 : 3),
  warden: (hp) => (hp > 0.66 ? 1 : hp > 0.33 ? 2 : hp >= 0.1 ? 3 : 4),
};
export function stageOf(bossId, hp) {
  arenaOf(bossId);
  return STAGE_OF[bossId](hp);
}

const arenaOf = (bossId) => {
  if (!BOSSES[bossId]) throw new RangeError(`wb-script-stub: unknown boss ${bossId}`);
  return BOSSES[bossId].arena;
};

// seed and openAt are the real script's inputs; the stub's disc needs neither.
export function createScript({ bossId, seed, openAt }, records = null) {
  arenaOf(bossId);
  const script = { bossId, recs: [] };
  if (records) {
    // A snapshot's FightRecords, turned back into the records the fight
    // applied, in time order.
    const recs = [
      ...(records.phases || []).map((p) => ({ kind: 'phase', phase: p.phase, at: p.at })),
      ...(records.size || []).map((s) => ({ kind: 'size', size: s.size, at: s.at })),
      ...(records.attacks || []).map((a) => ({ kind: 'atk', a })),
      ...(records.megaAt == null ? [] : [{ kind: 'mega', at: records.megaAt }]),
      ...(records.end ? [{ kind: 'end', end: records.end }] : []),
      ...(records.stages || []).map((s) => ({ kind: 'stage', stage: s.stage, at: s.at })),
    ];
    const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.kind === 'end' ? r.end.at : r.at);
    recs.sort((p, q) => at(p) - at(q));
    for (const r of recs) applyRecord(script, r);
  }
  return script;
}

export function applyRecord(script, rec) {
  if (!rec || !KINDS.includes(rec.kind)) throw new RangeError(`wb-script-stub: unknown record ${JSON.stringify(rec)}`);
  script.recs.push(rec);
}

// The latest record of a kind at or before tMs.
function latest(script, kind, tMs) {
  let found = null;
  for (const r of script.recs) if (r.kind === kind && r.at <= tMs && (!found || r.at >= found.at)) found = r;
  return found;
}

// The attack records in force: a second record with the same id replaces the
// first (a tracking marker's lock, R8), and a cancelled attack (R17) moves and
// hides nothing.
function attacks(script, weapon) {
  const byId = new Map();
  for (const r of script.recs) if (r.kind === 'atk') byId.set(r.a.id, r.a);
  return [...byId.values()].filter((a) => a.weapon === weapon && !a.cancel).sort((p, q) => p.t0 - q.t0);
}

// Where the disc's centre is along the frame: x01 0.5, until a Moon Slam
// carries it in a straight line from where it stood at the record's t0 to its
// landing circle at impactAt, where it stays.
function bodyX01(script, tMs) {
  let x = 0.5;
  for (const a of attacks(script, 'moon_slam')) {
    if (tMs <= a.t0) break;
    const to = x01Of(a.markers[0].x);
    if (tMs >= a.impactAt) { x = to; continue; }
    x += (to - x) * (tMs - a.t0) / (a.impactAt - a.t0);
    break;
  }
  return x;
}

export function poseAt(script, tMs) {
  const arena = arenaOf(script.bossId);
  const x01 = bodyX01(script, tMs);
  const y01 = groundY01(arena, 0.5) - 1100 / WB_H;
  const phase = latest(script, 'phase', tMs);
  const size = latest(script, 'size', tMs);
  const mega = !!latest(script, 'mega', tMs);
  const stage = latest(script, 'stage', tMs);
  // Burrowed (Undermine) from the record's t0 until it erupts at impactAt.
  const hidden = attacks(script, 'undermine').some((a) => a.t0 <= tMs && tMs < a.impactAt);
  return {
    x01, y01, r01: 1000 / WB_H, facing: 1, act: 'idle',
    phase: phase ? phase.phase : 1, size: size ? size.size : 'S', mega,
    plane: 'play', hidden, key: 'idle',
    stage: stage ? stage.stage : stageOf(script.bossId, 1),
    parts: { body: { x01, y01, rot: 0, scale: 1 } },
    // The disc's one bone, unturned at w 1, its origin at the disc's centre
    // (x from WB_FX, as cam's ox is): no perspective and no clip.
    bones: { body: { m: [1, 0, 0, x01 * WB_FW, 0, 1, 0, y01 * WB_H, 0, 0, 1, 0], w: 1 } },
    cam: { ox: 0, oy: 0, D: null, mn: null, kz: 1 },
    clip: null,
  };
}

// The weak circle sits 500 units above the disc's centre and rides on it, so
// after a Moon Slam it is where the body is.
export function weakSpotAt(script, tMs) {
  const p = poseAt(script, tMs);
  return { x01: p.x01, y01: p.y01 - 500 / WB_H, r01: 220 / WB_H, exposed: false };
}

export function reach(bossId, phase, size, mega) {
  arenaOf(bossId);
  return { x0: 0.31, x1: 0.69 };
}
