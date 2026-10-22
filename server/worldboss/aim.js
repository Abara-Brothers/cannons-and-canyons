// The World Boss aim solver (Plan S task S12; spec 4.4, 4.5, 5.11).
//
// A computer tank (bots.js), whether in a developer's test crowd or in the
// tuning harness, aims the way a good player would: it finds the angle and
// the power that put a shell on a chosen point of the boss, then misses by
// its profile's own angle error. Whether that shell hits is never decided
// here. The fight flies every shot through game-core's simulateShot over the
// real ground and the boss's moving hit volumes, so the hit rates the harness
// tunes the bosses with come out of real aim, not out of an assumed number
// (4.4, the measured hit-rate model).
//
// game-core's own aiShot is not used, for the three reasons spec 4.5 gives:
// it draws its error from an unseeded random number, so a harness run could
// not be repeated from its seed; it assumes the normal gravity, so on the
// Lunar Rim (0.42) its shots would sail long and Level 1 would be tuned on
// wrong hit rates; and it costs about 5 ms a call, where this costs a few
// microseconds.
//
//   solveAim({ from, to, facing, gravityMul, weapon }) -> { a, p } | null
//     from        the firing tank's ground point {x, y}: game-core places
//                 the barrel's pivot and the muzzle from it, as it does for
//                 every shot, and so does this;
//     to          the point to put the shell on {x, y}, in world units;
//     facing      -1 or 1, the way the tank faces (the fire frame's f);
//     gravityMul  the arena's gravity (arena-ground.js gravityMul);
//     weapon      the weapon's id: its own speed and gravity are flown.
//   The answer is ready for the fire frame (5.9): a is the angle in tenths
//   of a degree and p the power, both whole numbers. null when none of the
//   four angles can reach the point.
//
//   jitter(sol, errorDeg, rng) -> { a, p }
//     the same shot with an angle error drawn from N(0, errorDeg) degrees
//     on the rng stream, kept inside the game's aim range. The power is left
//     as it is: the spec's error is the angle's (4.4).
//
// Pure, like the rest of the fight code: nothing here reads a clock, waits or
// draws a number of its own, and nothing it is given is changed. The same
// call always answers the same, and jitter's randomness comes only from the
// stream it is handed (rng.js), so a harness run repeats from its seed.

import { TANK_R, AIM_MIN, AIM_MAX, WEAPON_BY_ID, loftedAngle } from '../../public/game-core.js';

// ---- The game's flight, copied ------------------------------------------------------
// game-core keeps its flight constants and the barrel's geometry to itself,
// so they are written here with game-core's own names and derivations, and
// test/wb_aim.mjs holds each one to game-core's source, the way house rule 4
// holds app.js's copies. Changing one there and not here turns that suite red
// before a bot can aim a shell somewhere game-core will not fly it.
const GRAVITY = 900;          // world units a second squared, at gravity 1
const SPEED_PER_POWER = 52;   // power 1-100 times this is the launch speed
const DT = 1 / 120;           // the physics step, in seconds
const MAX_T = 26;             // game-core ends a flight still going after this many seconds
const BARREL_LEN = Math.round(1.71 * TANK_R);       // 472: pivot to muzzle tip
const BARREL_PIVOT_X = Math.round(0.47 * TANK_R);   // 130: the pivot, ahead of the hull's centre
const TANK_CY = Math.round(1.14 * TANK_R);          // 315: the pivot, above the ground point

// ---- How it searches (4.5) ------------------------------------------------------------
// A bisection on the power at each of four angles: an angle that cannot reach
// the point even at full power is passed over, and of those that can, the one
// whose shell gets there soonest wins (a shorter flight gives the boss less
// time to move out from under it). Forty halvings take the power from the
// range 1-100 to well under a millionth, far finer than it is ever sent.
const ANGLES = [35, 45, 55, 65];
const HALVINGS = 40;
// The fire frame carries the power as a whole number and the angle in whole
// tenths of a degree (5.9). Rounding the exact power alone leaves a far
// lane's shell up to about 200 units off the point, so the solution is then
// put back on it by the angle, which is ten times finer: of the two whole
// powers either side of the exact one, and every tenth of a degree within
// this many tenths of the winning angle, the pair whose shell passes nearest
// the point is sent (about 10 units off at worst, from any lane). The winning
// angle with its power rounded is always among the pairs tried, so the trim
// can only bring the shell nearer. PROPOSAL (plan S): the trim and its 5
// degrees; the spec's solver is the bisection alone, and does not say how
// its answer is fitted to the frame's whole numbers.
const TRIM_TENTHS = 50;

const isPoint = (p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);

// Where the shell is, measured down, when it is level with x: the game's own
// step solved in closed form. integrate() in game-core does, every DT,
//   vy += g DT;  x += vx DT;  y += vy DT,
// so after n steps x is x0 + n vx DT and y is
//   y0 + n vy0 DT + g DT^2 n (n + 1) / 2,
// exactly at every whole step. Between two steps the shell flies a straight
// line, and the curve through them is off that line by under g DT^2 / 8, a
// hundredth of a unit, so one formula answers for any x without stepping the
// whole flight, which is what makes a solve cost microseconds instead of the
// milliseconds aiShot spends.
//
// The muzzle is placed as simulateShot places it (scale 1, the World Boss's
// tanks): from the ground point, the pivot BARREL_PIVOT_X ahead and TANK_CY
// up, the muzzle BARREL_LEN along the barrel at the aim; the shell leaves on
// the weapon's heading (the aim itself for every weapon but a lofted club).
// Returns {y, t} (t the flight time in seconds), or null when x is not ahead
// of the muzzle along the facing.
function levelWith(from, facing, deg, speed, g, w, x) {
  const rad = (deg * Math.PI) / 180;
  const head = (loftedAngle(w, deg) * Math.PI) / 180;
  const ox = from.x + facing * BARREL_PIVOT_X + Math.cos(rad) * facing * BARREL_LEN;
  const oy = from.y - TANK_CY - Math.sin(rad) * BARREL_LEN;
  const vx = Math.cos(head) * speed;          // along the facing
  const vy = -Math.sin(head) * speed;         // world y grows downward
  const ahead = (x - ox) * facing;
  if (!(ahead > 0) || !(vx > 0)) return null;
  const n = ahead / (vx * DT);
  return { y: oy + n * vy * DT + (g * DT * DT * n * (n + 1)) / 2, t: n * DT };
}

export function solveAim({ from, to, facing, gravityMul, weapon } = {}) {
  // A wrong call is a bug in the caller, never a shot that misses: it throws.
  if (!isPoint(from)) throw new TypeError(`solveAim: from is the tank's ground point {x, y}, not ${JSON.stringify(from)}`);
  if (!isPoint(to)) throw new TypeError(`solveAim: to is the point to aim at {x, y}, not ${JSON.stringify(to)}`);
  if (facing !== -1 && facing !== 1) throw new RangeError(`solveAim: facing is -1 or 1, not ${String(facing)}`);
  if (!(Number.isFinite(gravityMul) && gravityMul > 0)) throw new RangeError(`solveAim: gravityMul is the arena's gravity, above 0, not ${String(gravityMul)}`);
  const w = typeof weapon === 'string' && Object.prototype.hasOwnProperty.call(WEAPON_BY_ID, weapon) ? WEAPON_BY_ID[weapon] : null;
  if (!w) throw new RangeError(`solveAim: weapon is a weapon id, not ${String(weapon)}`);
  const g = GRAVITY * gravityMul * (w.gravityMul || 1);
  const perPower = SPEED_PER_POWER * w.speedMul;
  // How far below the point the shell passes at power p: above 0 it falls
  // short of it, below 0 it passes over. More power always lifts the shell
  // at a given x (it gets there sooner, so gravity has had less time), so
  // this only falls as p rises, and one bisection finds where it is 0. A
  // shell that would take longer than game-core lets one fly to get level
  // with the point never gets there: that is short too (Infinity), and it
  // too only gets better with more power. null when the point is not ahead
  // of the muzzle at this angle, which no power changes.
  const below = (deg, p) => {
    const at = levelWith(from, facing, deg, p * perPower, g, w, to.x);
    if (!at) return null;
    return at.t <= MAX_T ? at.y - to.y : Infinity;
  };

  let best = null;
  for (const deg of ANGLES) {
    const full = below(deg, 100), least = below(deg, 1);
    // Out of reach at this angle: behind the muzzle, short even at full
    // power, or already over the point at the least power.
    if (full === null || full > 0 || least < 0) continue;
    let lo = 1, hi = 100;
    for (let i = 0; i < HALVINGS; i++) {
      const mid = (lo + hi) / 2;
      if (below(deg, mid) > 0) lo = mid;
      else hi = mid;
    }
    const p = hi;
    const t = levelWith(from, facing, deg, p * perPower, g, w, to.x).t;
    if (!best || t < best.t) best = { deg, p, t };
  }
  if (!best) return null;

  // Whole power, whole tenths: the pair that passes nearest the point.
  const powers = [...new Set([Math.floor(best.p), Math.ceil(best.p)])].filter((p) => p >= 1 && p <= 100);
  let pick = null;
  for (let k = 0; k <= TRIM_TENTHS; k++) {
    for (const a of k ? [best.deg * 10 + k, best.deg * 10 - k] : [best.deg * 10]) {
      if (a < AIM_MIN * 10 || a > AIM_MAX * 10) continue;
      for (const p of powers) {
        const m = below(a / 10, p);
        if (m === null || m === Infinity) continue;
        if (!pick || Math.abs(m) < pick.miss) pick = { a, p, miss: Math.abs(m) };
      }
    }
  }
  return pick ? { a: pick.a, p: pick.p } : null;
}

export function jitter(sol, errorDeg, rng) {
  if (!sol || !Number.isInteger(sol.a) || sol.a < AIM_MIN * 10 || sol.a > AIM_MAX * 10) {
    throw new RangeError(`jitter: sol.a is a whole number of tenths of a degree in the aim range, not ${sol && sol.a}`);
  }
  if (!(Number.isFinite(errorDeg) && errorDeg >= 0)) throw new RangeError(`jitter: errorDeg is 0 or more, not ${String(errorDeg)}`);
  if (!rng || typeof rng.next !== 'function') throw new TypeError('jitter: rng is a seeded stream (rng.js)');
  // A normal draw by the Box-Muller transform: two numbers from the stream
  // every time, whatever the error, so a profile's stream moves on the same
  // way at every error. 1 - next() is in (0, 1], where the log is finite.
  const u = 1 - rng.next(), v = rng.next();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  const a = Math.round(sol.a + z * errorDeg * 10);
  return { a: Math.min(AIM_MAX * 10, Math.max(AIM_MIN * 10, a)), p: sol.p };
}
