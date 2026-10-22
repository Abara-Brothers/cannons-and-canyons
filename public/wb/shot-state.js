// World Boss shots: the state every World Boss shell is flown with (spec 5.7,
// 5.8, 6.7; Plan S, task S6; pre-flight ruling RL-8).
//
// A World Boss shell flies through game-core's own simulateShot, with the
// World Boss options game-core gained for it (S1): the arena's gravity, the
// Black Sun's wells, the world's own size, and an interceptor that stops a
// shell on the boss or a minion, or loses it down a roof gap. The server flies
// every shell with the state this file builds, and every client flies the
// same shell with the same state, so a shell's path, and where it ends, is
// the same on every screen without the path ever being sent. That only holds
// while there is one copy of the rules, so neither side may keep its own: the
// server imports this file and so does the client (Plan C's C4 and C15).
//
//   shotState({arenaId, terrain, guard, script, minions, firer, t0, wells, onContact})
//       the state for simulateShot(state, {by: 0, weapon, angle, power, dir});
//   makeIntercept({arenaId, script, minions, t0, onContact})
//       the interceptor alone, which the server also runs again over the
//       points a shell has still to fly when the boss's pose changes (5.8);
//   hitBoss(script, x, y, tMs)   is (x, y) on the boss at tMs, and is it the
//       weak spot;
//   bossCirclesAt(script, tMs)   the boss's hit circles at tMs, placed as
//       hitBoss places them, for the splash of a shell landing beside it;
//   wellsAt(attackRecords, tMs)  the Black Sun wells a shell fired at tMs
//       flies through (ruling RL-8);
//   pointTime(t0, i)   when a shell fired at t0 shows its point i.
//
// `script` is the boss script as the shot test reads it: {bossId, s, poseAt,
// weakSpotAt, HIT}, where s is the fight's Script (public/wb/boss-script.js),
// poseAt and weakSpotAt that file's functions, and HIT the hit volumes
// (public/wb/hit-volumes.js). `minions(tMs)` gives the live minions' hit
// circles, [{id, x, y, r}] in world units.
//
// What this file must never do: read a clock, draw a random number, keep
// state between calls (the gap table below is a pure function of the arena),
// or change anything it is given. It runs on the server and in the page.
//
// Browser-safe (house rule 6): no Node builtins, no bare imports, no Buffer.

import { BOSSES, BLACK_SUN, PLAYBACK_HZ, WB_W, WB_H, WB_FX, WB_FW } from './wb-const.js';
import { gravityMul, groundY01, inGap, x01Of } from './arena-ground.js';

// The World Boss has no lava (answer 23). game-core floors every crater at
// the state's lavaY, so it is set far below the world, where nothing reaches;
// the per-column guard is the arena's real floor. digCrater (arena-ground.js)
// uses the same depth for the craters dug when shells arrive.
const NO_LAVA_Y = WB_H + 10000;

// ---- Time along a shell (5.7) ---------------------------------------------------
// game-core records a point every 4 physics steps of 1/120 s, and every client
// plays a shell back at 115 points a second, as app.js does for a normal shot,
// so point i of a shell fired at t0 is on every screen at t0 + i / 115 s. The
// interceptor tests each point against the boss as it stands at that moment,
// so a hit is a hit where the player sees the shell touch the boss. i counts
// from the shot's start: a projectile's own start offset (game-core's delay)
// plus its point number.
export function pointTime(t0, i) {
  return t0 + (i * 1000) / PLAYBACK_HZ;
}

// ---- Roof gaps (5.4, answer 40) -------------------------------------------------
// A Skyline Nine shell that falls into a gap between two roofs is gone: no
// detonation, no crater, no sound. It is lost the moment it is inside a gap's
// columns and below the roof edge, and the roof edge is the lower of the two
// roofs beside the gap: a shell still above that roof's top is beside the
// taller roof's face, and can strike that face or come down on the lower
// roof, as it would on any ground. The gaps are read from arena-ground.js
// (inGap, open between a roof's last column and the next roof's first), once
// per arena, and kept: each is {a, b, edge}, open between a and b, its edge in
// world y (larger is lower).
const GAPS = new Map();
function gapsOf(arenaId) {
  const known = GAPS.get(arenaId);
  if (known) return known;
  const gaps = [];
  let from = null;
  for (let x = 0; x <= WB_W + 1; x++) {
    const open = x <= WB_W && inGap(arenaId, x);   // inGap throws on an unknown arena
    if (open && from === null) from = x;
    else if (!open && from !== null) {
      const a = from - 1, b = x;
      const edge = Math.max(groundY01(arenaId, x01Of(a)), groundY01(arenaId, x01Of(b))) * WB_H;
      gaps.push(Object.freeze({ a, b, edge }));
      from = null;
    }
  }
  Object.freeze(gaps);
  GAPS.set(arenaId, gaps);
  return gaps;
}

// ---- The boss (5.8, R16) ----------------------------------------------------------
// The boss is the hit volumes of the pose it stands in at that moment
// (HIT[bossId][size][pose key]): for each part, circles in the part's own
// frame, [cx, cy, r, cx, cy, r, ...] in world units, moved by that part's
// transform. A part's transform {x01, y01, rot, scale} places the part's
// origin at (WB_FX + x01 x WB_FW, y01 x WB_H) and turns its frame by rot
// radians (as a canvas turns, y down: x' = x cos - y sin, y' = x sin + y cos)
// and scales it, so a circle's centre is the origin plus scale x the turned
// (cx, cy), and its radius scale x r. Facing is not applied here: the pose
// key and the part transforms the boss script gives already say how the boss
// stands.
//
// A pose the hit volumes do not cover, or a part with no transform, is a
// fault in the generated volumes or the script, never a miss: it throws, so
// it is found the first time a suite flies a shell at that pose, instead of
// leaving a boss that nothing can hit.
//
// The boss is asked two questions, and both are answered from this one
// placement (placeCircles): is a shell's point on it (hitBoss, for a contact
// at fire time and at every re-test), and where are its circles (bossCirclesAt,
// for a splash when a shell lands beside it). A shell must find the boss in
// the same place whether it touches it or lands next to it, so the transform
// is written once, here. When the background-plane projection (5.8) or the
// approved hit volumes change how a part is placed, they change it in
// placeCircles, and the contact and the splash move together.
//
// placeCircles hands visit(part, x, y, r) each circle of the pose in world
// units, part by part in the volumes' order, and stops at the first circle
// visit answers true for. It answers that circle's part, or null when visit
// never answered true.
function placeCircles(script, pose, who, visit) {
  const sizes = script.HIT[script.bossId];
  const table = sizes && sizes[pose.size] && sizes[pose.size][pose.key];
  if (!table) throw new RangeError(`shot-state ${who}: no hit volumes for ${script.bossId} size ${pose.size} pose ${pose.key}`);
  for (const part of Object.keys(table)) {
    const tr = pose.parts && pose.parts[part];
    if (!tr || ![tr.x01, tr.y01, tr.rot, tr.scale].every(Number.isFinite)) {
      throw new RangeError(`shot-state ${who}: ${script.bossId} pose ${pose.key} has no transform for part ${part}`);
    }
    const ox = WB_FX + tr.x01 * WB_FW, oy = tr.y01 * WB_H;
    const cos = Math.cos(tr.rot), sin = Math.sin(tr.rot), sc = tr.scale;
    const c = table[part];
    for (let k = 0; k + 2 < c.length; k += 3) {
      const cx = ox + sc * (c[k] * cos - c[k + 1] * sin);
      const cy = oy + sc * (c[k] * sin + c[k + 1] * cos);
      if (visit(part, cx, cy, sc * c[k + 2])) return part;
    }
  }
  return null;
}

// Whether (x, y) is on the boss at tMs: null, or {part, weak}.
//
// The weak spot is a circle of its own, weakSpotAt(): a point inside it is a
// weak hit, even off every part's circles (the hit volumes are "the parts'
// circles plus the weak-spot circle", 5.8), and then part is null. Exposure is
// in the circle's radius, which the boss script changes; there is no other
// gate (R16). A burrowed boss (hidden) cannot be hit at all.
export function hitBoss(script, x, y, tMs) {
  const pose = script.poseAt(script.s, tMs);
  if (pose.hidden) return null;
  const ws = script.weakSpotAt(script.s, tMs);
  const wx = WB_FX + ws.x01 * WB_FW, wy = ws.y01 * WB_H, wr = ws.r01 * WB_H;
  const weak = (x - wx) * (x - wx) + (y - wy) * (y - wy) <= wr * wr;
  const part = placeCircles(script, pose, 'hitBoss', (p, cx, cy, r) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r);
  if (part !== null) return { part, weak };
  return weak ? { part: null, weak: true } : null;
}

// The boss's hit circles at tMs, in world units: [{part, x, y, r}], every
// part's circles placed exactly as hitBoss places them, and none while the
// boss is burrowed. The fight measures a splash to these (4.1). The weak
// spot is not among them: a splash is never weak.
export function bossCirclesAt(script, tMs) {
  const pose = script.poseAt(script.s, tMs);
  if (pose.hidden) return [];
  const circles = [];
  placeCircles(script, pose, 'bossCirclesAt', (part, x, y, r) => { circles.push({ part, x, y, r }); return false; });
  return circles;
}

// ---- The interceptor (5.7) ----------------------------------------------------------
// game-core asks it at every recorded point of every projectile: (x, y) the
// point as recorded, i its playback index, p the projectile's index in the
// result. It answers 'burst' when the point touches the boss or a minion (the
// shell detonates there, in the air, and onContact(p, i, contact) is told
// what it touched: {kind: 'boss', part, weak} or {kind: 'minion', id}),
// 'vanish' when it has fallen into a roof gap, and null to fly on. The boss is
// asked first, then the minions, then the gaps: a point that is on the boss
// and in a gap at once touched the boss on its way down.
export function makeIntercept({ arenaId, script, minions, t0, onContact = null }) {
  const gaps = gapsOf(arenaId);
  return (x, y, i, p) => {
    const t = pointTime(t0, i);
    const hit = hitBoss(script, x, y, t);
    if (hit) {
      if (onContact) onContact(p, i, { kind: 'boss', part: hit.part, weak: hit.weak });
      return 'burst';
    }
    if (minions) {
      for (const m of minions(t)) {
        if ((x - m.x) * (x - m.x) + (y - m.y) * (y - m.y) <= m.r * m.r) {
          if (onContact) onContact(p, i, { kind: 'minion', id: m.id });
          return 'burst';
        }
      }
    }
    for (const g of gaps) if (x > g.a && x < g.b) return y > g.edge ? 'vanish' : null;
    return null;
  };
}

// ---- The state (5.7) -----------------------------------------------------------------
// What simulateShot is given for one World Boss shot, with shot.by 0:
//   - the terrain to fly over, a scratch copy the simulation may dig into
//     (its own craters, for the later projectiles of the same shot), and the
//     arena's floor (guard), which no crater passes;
//   - one tank, the firer's, as a wreck: game-core lets a shell pass through
//     a wreck and never damages one, and reads the firer's scale for its
//     muzzle, so a player's shell flies through every tank, the firer's
//     included, and hurts none (5.7, "The firer's tank"). Other players' tanks
//     are not in the list at all;
//   - no lava, the arena's gravity (the Lunar Rim's 0.42), the Black Sun's
//     wells if the shot was fired during its pull, and the world's own size;
//   - the interceptor, timed from t0.
export function shotState({ arenaId, terrain, guard, script, minions, firer, t0, wells = [], onContact = null }) {
  return {
    terrain,
    guard,
    tanks: [{ x: firer.x, y: firer.y, scale: 1, facing: firer.facing, alive: false }],
    lavaY: NO_LAVA_Y,
    gravityMul: gravityMul(arenaId),
    wells,
    bounds: { w: WB_W, h: WB_H },
    intercept: makeIntercept({ arenaId, script, minions, t0, onContact }),
  };
}

// ---- The Black Sun's wells (3.5; ruling RL-8) -------------------------------------
// For the 3 s before it bursts (from its marker to its impact), the Black Sun
// pulls every player shell within 2,400 toward its centre at 1,800 units/s^2
// (wb-const.js BLACK_SUN): a shell fired in that window flies with a gravity
// well there, all the way to its end. The records are the fight's attack
// records (Shared shapes: AttackRecord); a second record with the same id
// replaces the first (R8), and a cancelled one (R17) pulls nothing. The well
// sits at the centre of the Black Sun's circle marker: its own y when the
// marker carries one, else the Eclipse Temple's untouched ground at its x.
// PROPOSAL (plan S): the well on the ground at the circle's centre; the spec
// says only that shells bend toward it.
const BLACK_SUN_ARENA = BOSSES.warden.arena;
export function wellsAt(attackRecords, tMs) {
  const byId = new Map();
  for (const a of attackRecords || []) byId.set(a.id, a);
  const wells = [];
  for (const a of byId.values()) {
    if (a.weapon !== 'black_sun' || a.cancel) continue;
    if (!(tMs >= a.markerAt && tMs < a.impactAt)) continue;
    for (const m of a.markers) {
      if (m.k !== 'circle') continue;
      const y = Number.isFinite(m.y) ? m.y : groundY01(BLACK_SUN_ARENA, x01Of(m.x)) * WB_H;
      wells.push({ x: m.x, y, g: BLACK_SUN.g, r: BLACK_SUN.r });
    }
  }
  return wells;
}
