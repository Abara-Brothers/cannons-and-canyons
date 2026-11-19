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
//   placeSpheres(script, pose, who, visit, near)   that one placement, for
//       a pose in hand (the hit-shape tool and its suite measure with it);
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

// ---- The boss (5.8, R16; ruling C10-N13 1.5, 1.6) ----------------------------------
// The boss is its hit volumes placed by the bones of the pose it stands in at
// that moment. HIT[bossId][form][part][bone] is a list of spheres
// [x, y, z, r, ...] in whole world units in the bone's own frame, one list per
// bone for each form (form = 'mega' in the mega form, else the pose's size).
// The pose (boss-script.js poseAt) gives each bone's frame, {m, w} or null
// (nothing of the bone drawn now), and the boss's camera cam {ox, oy, D, mn,
// kz}. A sphere's centre (x, y, z) goes to (X, Y, Z) = m (x, y, z, 1), m a
// row-major 3x4 matrix; its perspective is the frame's w, or (w null) the
// camera's w = D / max(mn D, D - kz Z) at that point; and it stands on the
// screen at (WB_FX + ox + X w, oy + Y w). The sphere is drawn as an ellipse:
// J = w [[m0 m1 m2] [m4 m5 m6]], plus (w^2 kz / D) [X; Y] [m8 m9 m10] where
// the camera's w is not at its floor, and the semi-axes a >= b are r times
// the square roots of J J^T's eigenvalues. The ellipse is answered as circles
// inside it: none when b < 1, one of radius b when a <= 1.05 b, else a chain
// along the major axis, n = min(9, 1 + 2 ceil(2L / b)) circles at t from -L
// to L (L = (a^2 - b^2) / a), each the largest circle about its centre that
// the ellipse holds, b sqrt(1 - t^2 / (a^2 - b^2)).
//
// A frame the pose lacks, or one that is not 12 finite numbers with a w that
// is null or a number above 0 (and, for w null, a camera with a finite D > 0,
// 0 < mn < 1 and kz > 0), or a form the volumes lack, is a fault in the
// generated volumes or the script, never a miss: it throws, so it is found
// the first time a suite flies a shell at that pose, instead of leaving a
// boss that nothing can hit.
//
// The boss is asked two questions, and both are answered from this one
// placement (placeSpheres): is a shell's point on it (hitBoss, for a contact
// at fire time and at every re-test), and where are its circles (bossCirclesAt,
// for a splash when a shell lands beside it). A shell must find the boss in
// the same place whether it touches it or lands next to it, so the transform
// is written once, here; the hit-shape tool (tools/worldboss/hitshapes.mjs)
// and its render suite measure the volumes through bossCirclesAt as well.
//
// placeSpheres hands visit(part, x, y, r, bone) each circle of the pose in
// world units, part by part in the volumes' order (a part's bones one after
// another), and stops at the first circle visit answers true for. It answers
// that circle's part, or null when visit never answered true. Given a point
// `near` ({x, y}), visit is only ever asked about circles that could hold it,
// so hitBoss answers what the full placement answers, in less time. First the
// reach bounds (ruling C10-N19 (2)): HIT[bossId].reach[form] = {all, [part]}
// gives, in whole world units, how far any circle of the whole boss reaches
// from the pose's body point (x01, y01), and any circle of each part from
// that part's joint (pose.parts[part]); tools/worldboss/hitshapes.mjs writes
// them with a margin over every pose it samples, and the render suite proves
// on a fuzz of other poses that the answers do not change. A point outside
// the whole bound touches nothing, and a part whose bound the point is
// outside is passed over before any of its bone frames is asked for: the
// boss script builds a pose's frames part by part when they are first asked
// for (pose.boneFrames, boss-script.js), so a far miss builds none. Then,
// inside a part, a bone, and then a sphere, is passed over when the point is
// farther from its centre than any circle of it reaches (ruling C10-N13 A2).
// Volumes with no reach (a suite's own) are placed without the first step.
const SPHERE_EPS = 1e-9;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// is (x, y) more than R (world units) from the frame-fraction point (x01, y01)
function beyond(near, x01, y01, R) {
  const dx = near.x - (WB_FX + x01 * WB_FW), dy = near.y - y01 * WB_H, lim = R * (1 + SPHERE_EPS) + SPHERE_EPS;
  return dx * dx + dy * dy > lim * lim;
}
// a pose's frames for one part: the boss script's lazy ones, else the pose's bones (a stub, a suite's pose)
const framesOf = (pose, part) => (typeof pose.boneFrames === 'function' ? pose.boneFrames(part) : pose.bones || {});
// the perspective factor at depth Z: the frame's own w, else the camera's (one formula for circles and bounds)
const wAt = (fw, D, mn, kz, Z) => (fw !== null ? fw : D / Math.max(mn * D, D - kz * Z));
function finite12(m) {
  if (!Array.isArray(m) || m.length !== 12) return false;
  for (let i = 0; i < 12; i++) if (!Number.isFinite(m[i])) return false;
  return true;
}
const BOUNDS = new WeakMap();      // a bone's spheres -> the sphere round them all [x, y, z, R]
function boundOf(c) {
  let b = BOUNDS.get(c);
  if (b) return b;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let k = 0; k + 3 < c.length; k += 4) {
    x0 = Math.min(x0, c[k]); x1 = Math.max(x1, c[k]);
    y0 = Math.min(y0, c[k + 1]); y1 = Math.max(y1, c[k + 1]);
    z0 = Math.min(z0, c[k + 2]); z1 = Math.max(z1, c[k + 2]);
  }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
  let R = 0;
  for (let k = 0; k + 3 < c.length; k += 4) R = Math.max(R, Math.hypot(c[k] - cx, c[k + 1] - cy, c[k + 2] - cz) + c[k + 3]);
  b = [cx, cy, cz, R];
  BOUNDS.set(c, b);
  return b;
}
export function placeSpheres(script, pose, who, visit, near = null) {
  const id = script.bossId;
  const form = pose.mega ? 'mega' : pose.size;
  const forms = script.HIT[id];
  const table = forms && Object.prototype.hasOwnProperty.call(forms, form) ? forms[form] : null;
  if (!table) throw new RangeError(`shot-state ${who}: no hit volumes for ${id} form ${String(form)} (pose ${pose.key})`);
  const where = (bone) => `${id} form ${form} pose ${pose.key} bone ${bone}`;
  const cam = pose.cam;
  let reach = null;
  if (near && own(forms, 'reach')) {
    reach = own(forms.reach, form) ? forms.reach[form] : null;
    if (!reach) throw new RangeError(`shot-state ${who}: ${id}'s hit volumes have no reach bound for form ${form}`);
    if (!Number.isFinite(pose.x01) || !Number.isFinite(pose.y01)) throw new RangeError(`shot-state ${who}: ${id} pose ${pose.key} has no body point (x01, y01)`);
    if (beyond(near, pose.x01, pose.y01, reach.all)) return null;
  }
  for (const part of Object.keys(table)) {
    if (reach) {
      const j = pose.parts && pose.parts[part];
      if (!j || !Number.isFinite(j.x01) || !Number.isFinite(j.y01) || !Number.isFinite(reach[part])) throw new RangeError(`shot-state ${who}: ${id} form ${form} pose ${pose.key}: part ${part} has no joint or no reach bound`);
      if (beyond(near, j.x01, j.y01, reach[part])) continue;
    }
    const list = table[part];
    const bones = framesOf(pose, part);
    for (const bone of Object.keys(list)) {
      const f = bones[bone];
      if (f === null) continue;
      if (f === undefined || typeof f !== 'object') throw new RangeError(`shot-state ${who}: ${where(bone)} has no frame`);
      const m = f.m;
      if (!finite12(m)) throw new RangeError(`shot-state ${who}: ${where(bone)}'s m is not 12 finite numbers`);
      const fw = f.w;
      if (fw !== null && !(Number.isFinite(fw) && fw > 0)) throw new RangeError(`shot-state ${who}: ${where(bone)}'s w is neither null nor a number above 0`);
      if (!cam || !Number.isFinite(cam.ox) || !Number.isFinite(cam.oy)) throw new RangeError(`shot-state ${who}: ${where(bone)}: the pose has no camera (ox, oy)`);
      const D = cam.D, mn = cam.mn, kz = cam.kz;
      if (fw === null && !(Number.isFinite(D) && D > 0 && Number.isFinite(mn) && mn > 0 && mn < 1 && Number.isFinite(kz) && kz > 0)) {
        throw new RangeError(`shot-state ${who}: ${where(bone)} has w null and the camera has no D > 0, 0 < mn < 1 and kz > 0`);
      }
      const c = list[bone];
      if (!c.length) continue;
      const ox = WB_FX + cam.ox, oy = cam.oy;
      // the frame's scale across the screen and in depth (for the bounds alone, so only with a point)
      let nxy = 0, nz = 0;
      if (near) {
        nxy = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[4] * m[4] + m[5] * m[5] + m[6] * m[6]);
        nz = Math.sqrt(m[8] * m[8] + m[9] * m[9] + m[10] * m[10]);
        // The bone's sphere: no circle of it reaches past `span` from its centre.
        const bd = boundOf(c), bx = bd[0], by = bd[1], bz = bd[2], R = bd[3];
        const X = m[0] * bx + m[1] * by + m[2] * bz + m[3], Y = m[4] * bx + m[5] * by + m[6] * bz + m[7], Z = m[8] * bx + m[9] * by + m[10] * bz + m[11];
        const w = wAt(fw, D, mn, kz, Z);
        let span = R * w * nxy;
        if (fw === null) {
          const rho = Math.sqrt(nxy * nxy + nz * nz) * R, w1 = wAt(fw, D, mn, kz, Z + rho), w0 = wAt(fw, D, mn, kz, Z - rho), xy = Math.sqrt(X * X + Y * Y);
          span = R * w1 * nxy + xy * (w1 - w0) + R * w1 * w1 * (kz / D) * (xy + rho) * nz;
        }
        const dx = near.x - (ox + X * w), dy = near.y - (oy + Y * w);
        const lim = span * (1 + SPHERE_EPS) + SPHERE_EPS;
        if (dx * dx + dy * dy > lim * lim) continue;
      }
      for (let k = 0; k + 3 < c.length; k += 4) {
        const x = c[k], y = c[k + 1], z = c[k + 2], r = c[k + 3];
        const X = m[0] * x + m[1] * y + m[2] * z + m[3], Y = m[4] * x + m[5] * y + m[6] * z + m[7], Z = m[8] * x + m[9] * y + m[10] * z + m[11];
        const persp = fw === null && D - kz * Z > mn * D;
        const w = wAt(fw, D, mn, kz, Z);
        const cx = ox + X * w, cy = oy + Y * w;
        if (near) {
          const lim = r * w * (nxy + (persp ? w * Math.sqrt(X * X + Y * Y) * kz * nz / D : 0)) * (1 + SPHERE_EPS) + SPHERE_EPS;
          const dx = near.x - cx, dy = near.y - cy;
          if (dx * dx + dy * dy > lim * lim) continue;
        }
        // J, the sphere's ellipse on the screen, and J J^T = [[p, q], [q, s]].
        const g = persp ? (w * w * kz) / D : 0;
        const j0 = w * m[0] + g * X * m[8], j1 = w * m[1] + g * X * m[9], j2 = w * m[2] + g * X * m[10];
        const j3 = w * m[4] + g * Y * m[8], j4 = w * m[5] + g * Y * m[9], j5 = w * m[6] + g * Y * m[10];
        const p = j0 * j0 + j1 * j1 + j2 * j2, q = j0 * j3 + j1 * j4 + j2 * j5, s = j3 * j3 + j4 * j4 + j5 * j5;
        const mid = (p + s) / 2, dev = Math.hypot((p - s) / 2, q);
        const a = r * Math.sqrt(mid + dev), b = r * Math.sqrt(Math.max(0, mid - dev));
        if (!(b >= 1)) continue;
        if (a <= 1.05 * b) {
          if (visit(part, cx, cy, b, bone)) return part;
          continue;
        }
        let ux, uy;
        if (q !== 0) { ux = mid + dev - s; uy = q; } else if (p >= s) { ux = 1; uy = 0; } else { ux = 0; uy = 1; }
        const ul = Math.hypot(ux, uy);
        ux /= ul; uy /= ul;
        const e2 = a * a - b * b, L = e2 / a, n = Math.min(9, 1 + 2 * Math.ceil((2 * L) / b));
        for (let i = 0; i < n; i++) {
          const t = -L + (2 * L * i) / (n - 1);
          if (visit(part, cx + t * ux, cy + t * uy, b * Math.sqrt(Math.max(0, 1 - (t * t) / e2)), bone)) return part;
        }
      }
    }
  }
  return null;
}

// The line a sinking boss is clipped at, in world y (ruling C10-N13 1.6), or
// null: the boss script's pose.clip, a frame fraction.
function clipOf(script, pose, who) {
  const c = pose.clip;
  if (c === null) return null;
  if (!Number.isFinite(c)) throw new RangeError(`shot-state ${who}: ${script.bossId} pose ${pose.key} has a clip that is neither null nor a number`);
  return c * WB_H;
}

// Whether (x, y) is on the boss at tMs: null, or {part, weak}.
//
// The weak spot is a circle of its own, weakSpotAt(): a point inside it is a
// weak hit, even off every part's circles (the hit volumes are "the parts'
// circles plus the weak-spot circle", 5.8), and then part is null. Exposure is
// in the circle's radius, which the boss script changes; there is no other
// gate (R16). A burrowed boss (hidden) cannot be hit at all, and a sinking
// one only above the line it is drawn cut at (pose.clip): a point under it
// touches neither a part nor the weak spot.
//
// First the bound (ruling C10-N32 (1)): HIT[bossId].bound[group] is a box
// [x0, x1, y0, y1] in whole world units round every circle and the weak spot
// of every pose the group can be in, the group the script's own boundKey
// (boss-script.js createScript) names from the records alone (the fight's
// size and phase, or the mega form). tools/worldboss/hitshapes.mjs measures
// it with a margin and proves it on every moment it draws, and
// test/wb_shells.mjs proves on a fuzz of other fights that the answers do
// not change. A point outside the box
// touches nothing, so it is answered before any pose is built: the re-test
// of every shell in flight on each new pose generation (5.8) passes over
// most of a far lane's points that way. Volumes with no bound (a suite's
// own), a script createScript did not make (one with no boundKey: a stub),
// and a group the bound lacks are tested in full.
function outsideBound(script, x, y, tMs) {
  const forms = script.HIT && script.HIT[script.bossId], s = script.s;
  if (!forms || !own(forms, 'bound') || !s || typeof s.boundKey !== 'function') return false;
  const key = s.boundKey(tMs);
  if (typeof key !== 'string' || !own(forms.bound, key)) return false;
  const b = forms.bound[key];
  return x < b[0] || x > b[1] || y < b[2] || y > b[3];
}
export function hitBoss(script, x, y, tMs) {
  if (outsideBound(script, x, y, tMs)) return null;
  const pose = script.poseAt(script.s, tMs);
  if (pose.hidden) return null;
  const clipY = clipOf(script, pose, 'hitBoss');
  if (clipY !== null && y > clipY) return null;
  const ws = script.weakSpotAt(script.s, tMs);
  const wx = WB_FX + ws.x01 * WB_FW, wy = ws.y01 * WB_H, wr = ws.r01 * WB_H;
  const weak = (x - wx) * (x - wx) + (y - wy) * (y - wy) <= wr * wr;
  const part = placeSpheres(script, pose, 'hitBoss', (p, cx, cy, r) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r, { x, y });
  if (part !== null) return { part, weak };
  return weak ? { part: null, weak: true } : null;
}

// The boss's hit circles at tMs, in world units: [{part, x, y, r, clipY}],
// every part's circles placed exactly as hitBoss places them, and none while
// the boss is burrowed. While it is sinking, a circle wholly under its clip
// line is left out, and every circle carries the line (clipY, world y, or
// null), for the splash is measured to what of the circle shows above it
// (score.js splashToCircles). The fight measures a splash to these (4.1).
// The weak spot is not among them: a splash is never weak.
export function bossCirclesAt(script, tMs) {
  const pose = script.poseAt(script.s, tMs);
  if (pose.hidden) return [];
  const clipY = clipOf(script, pose, 'bossCirclesAt');
  const circles = [];
  placeSpheres(script, pose, 'bossCirclesAt', (part, x, y, r) => {
    if (clipY === null || y - r < clipY) circles.push({ part, x, y, r, clipY });
    return false;
  });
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
