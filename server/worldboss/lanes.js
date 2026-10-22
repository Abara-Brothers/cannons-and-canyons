// World Boss lanes: where a tank stands (Plan S task S4; spec 5.4, 5.5, 5.6;
// the plan's R7 and R12).
//
// Each side of an arena has 25 lanes, a tank's home spot for joining and
// respawning, numbered from the boss outward (public/wb/arena-ground.js has
// their positions). This file answers the three questions the fight and the
// event ask when a player joins, a squad arrives or a tank comes back after
// being destroyed:
//   - pickSide: which side a joining player takes;
//   - pickLanes: which free lane (or block of lanes, for a squad) on it;
//   - laneSafe: whether a lane is safe to put a tank in right now.
// The nearest lanes fill first, so a small crowd stands close to the boss and
// sees it together with its own tank (spec 6.3), and a squad stands side by
// side.
//
// Pure, like the rest of the fight: nothing here reads a clock or draws a
// random number, so the live fight, the developer test arenas and the tuning
// harness all seat tanks the same way from the same inputs. The caller owns
// the seats; these functions only read what they are given and never change
// it.

import { TANK_HW } from '../../public/game-core.js';
import { laneX } from '../../public/wb/arena-ground.js';
import { LANES, SIDE_CAP } from '../../public/wb/wb-const.js';
import { WEAPONS } from './bosses.js';

// ---- What makes a lane unsafe (5.5) --------------------------------------------
// A lane is passed over for now when it is under a live marker, within 1,200
// of a minion, or a tank that drove there stands within 746 units of it: a
// hull is 746 wide at its widest (twice TANK_HW, 5.4), so a tank put down
// any closer would overlap the one already there. Chain Lightning's bolt
// jumps to every tank within its reach of a struck tank, so its marker covers
// that reach around every tank the bolt would strike; the reach is read from
// the weapon itself, so the safe-lane test and the attack never disagree.
const MINION_CLEAR = 1200;
const TANK_CLEAR = 2 * TANK_HW;
const CHAIN_REACH = WEAPONS.chain_lightning.chain.reach;

// ---- Checks on the caller ------------------------------------------------------
// These are bugs in the fight's own code, never something a player sends, so
// they throw: a wrong call fails loudly in the suite rather than seating a
// tank on a side or in a lane nobody meant.
function sideOf(side, what) {
  if (side !== -1 && side !== 1) throw new RangeError(`lanes ${what}: side is -1 (left) or 1 (right), not ${String(side)}`);
  return side;
}
function countPair(v, what) {
  if (!Array.isArray(v)) throw new TypeError(`lanes pickSide: ${what} is [left, right], not ${String(v)}`);
  if (v.length !== 2 || !v.every((n) => Number.isInteger(n) && n >= 0)) {
    throw new RangeError(`lanes pickSide: ${what} is two counts of 0 or more, not ${JSON.stringify(v)}`);
  }
  return v;
}
function list(v, what) {
  if (v == null || typeof v[Symbol.iterator] !== 'function') throw new TypeError(`lanes ${what} must be a list, not ${String(v)}`);
  return [...v];
}

// ---- The side (5.5) ------------------------------------------------------------
// The squad's side while it has a free lane, so a squad stays together; else
// the side with fewer players, left on a tie. Held squad seats count on their
// squad's side, because each one is a lane kept for a member on the way, and
// a side holds at most SIDE_CAP (25) seated and held together. `held` must
// not count the joining player's own held seat: that seat is the one they are
// about to take.
//
// With both sides full this still answers a side (left); the arena is full
// then, which the caller checks first, and pickLanes on that side answers
// null.
export function pickSide({ seated, held, squadSide = null }) {
  countPair(seated, 'seated');
  countPair(held, 'held');
  const load = { [-1]: seated[0] + held[0], [1]: seated[1] + held[1] };
  if (squadSide !== null) {
    sideOf(squadSide, 'pickSide');
    if (load[squadSide] < SIDE_CAP) return squadSide;
  }
  return load[1] < load[-1] ? 1 : -1;
}

// ---- The lanes (5.5) -----------------------------------------------------------
// `count` free lanes on `side`, as lane numbers in ascending order, or null
// when fewer than `count` lanes are free (the side is full).
//   - count 1: the free lane nearest the boss.
//   - count k (a squad's first member, one lane for each member present or
//     held): the block of k neighbouring free lanes nearest the boss; if no
//     block that size is free, the k free lanes nearest each other.
//   - near (the squad's own lanes on this side, for a member who comes
//     later): a free lane beside the squad, else the free lane nearest it,
//     nearer the boss on a tie. With count above 1, each next lane goes
//     beside the squad and the lanes already given. A squad's lanes are never
//     given out, whether or not `taken` lists them.
// Lanes are counted by number throughout. The numbers run outward from the
// boss (5.4), so the lowest free number is the lane nearest the boss, and
// "nearest each other" means spanning the fewest lanes, so the fewest other
// tanks stand between a squad's members. Counted in world units instead, the
// approved slots' uneven spacing (lanes 1-4 stand 600 to 1,680 apart) would
// send a split squad out into the even 900-unit extension, further from the
// boss it came to stand beside.
//
// `safe(side, n)` says whether lane n is safe right now (laneSafe, with the
// fight's live markers, minions and tanks). An unsafe lane is passed over for
// now and the next one out is taken. When fewer than `count` free lanes are
// safe, safety is waived and the lanes are chosen from every free lane: a
// marker lasts a second or two, and a join is never refused because of one.
// A respawn waits for a safe lane instead (R12), so it tests the lane it is
// given with the same `safe` and tries again later when that lane is unsafe.
export function pickLanes({ arena, side, taken, count, near = null, safe }) {
  laneX(arena, sideOf(side, 'pickLanes'), 1);   // an unknown arena throws here
  if (!Number.isInteger(count) || count < 1 || count > LANES) throw new RangeError(`lanes pickLanes: count is 1-${LANES}, not ${String(count)}`);
  if (typeof safe !== 'function') throw new TypeError('lanes pickLanes: safe(side, n) is required; the fight passes laneSafe with its live markers, minions and tanks');
  const busy = new Set(list(taken, 'pickLanes: taken'));
  const squad = near == null ? [] : list(near, 'pickLanes: near');
  for (const n of squad) {
    if (!Number.isInteger(n) || n < 1 || n > LANES) throw new RangeError(`lanes pickLanes: a squad lane is 1-${LANES}, not ${String(n)}`);
    busy.add(n);
  }
  const free = [];
  for (let n = 1; n <= LANES; n++) if (!busy.has(n)) free.push(n);
  if (free.length < count) return null;
  const safeFree = free.filter((n) => safe(side, n));
  const pool = safeFree.length >= count ? safeFree : free;
  return squad.length ? besideSquad(pool, squad, count) : tightest(pool, count);
}

// The `count` lanes of `pool` (ascending) spanning the fewest lane numbers,
// the run nearest the boss on a tie. The tightest choice is always a run of
// neighbours in the sorted pool, so only those runs are compared. A block of
// neighbouring lanes spans count - 1, the least any choice can, so the first
// free block wins whenever one exists; with count 1 every run spans nothing
// and the lane nearest the boss wins.
function tightest(pool, count) {
  let best = 0;
  for (let i = 1; i + count <= pool.length; i++) {
    if (pool[i + count - 1] - pool[i] < pool[best + count - 1] - pool[best]) best = i;
  }
  return pool.slice(best, best + count);
}

// One lane at a time, each the pool's lane nearest the squad (its lanes and
// the ones already given), nearer the boss on a tie. A lane beside the squad
// is one lane away, the nearest any lane can be, so it is taken whenever one
// is free.
function besideSquad(pool, squad, count) {
  const group = [...squad];
  const left = [...pool];
  const given = [];
  while (given.length < count) {
    let best = -1, bestGap = Infinity;
    for (let i = 0; i < left.length; i++) {
      let gap = Infinity;
      for (const m of group) gap = Math.min(gap, Math.abs(left[i] - m));
      if (gap < bestGap) { best = i; bestGap = gap; }   // left is ascending: a tie keeps the lane nearer the boss
    }
    const [n] = left.splice(best, 1);
    given.push(n);
    group.push(n);
  }
  return given.sort((a, b) => a - b);
}

// ---- Is a lane safe right now (5.5, R7) ----------------------------------------
// Whether a tank put down at lane n now would be clear of the boss's attacks,
// the minions and the other tanks. The caller passes what is live at this
// moment:
//   - markers: the R7 marker of every attack still to land, shown or not (a
//     Regolith Spit boulder with no marker on the ground still lands);
//   - minions: every live minion, {x};
//   - tanks: the other living tanks, {h, x, lane}: the handle for Chain
//     Lightning's marker, and the tank's own lane on this side, so a tank at
//     home is told from one that drove there. A tank without its lane counts
//     wherever it stands.
// Every test is along the ground, centre x against the lane's x, the way R7
// decides whether a tank is inside an area: a marker's footprint includes its
// edges, and "within" a distance includes the distance itself.
export function laneSafe({ arena, side, n, markers, minions, tanks }) {
  const x = laneX(arena, sideOf(side, 'laneSafe'), n);   // an unknown arena or lane throws here
  const marks = list(markers, 'laneSafe: markers');
  const mobs = list(minions, 'laneSafe: minions');
  const others = list(tanks, 'laneSafe: tanks');

  for (const m of marks) {
    if (m && m.k === 'chain') {
      if (chainReaches(m, others, x)) return false;
      continue;
    }
    const span = footprint(m);
    if (!span || (x >= span[0] && x <= span[1])) return false;
  }
  for (const m of mobs) if (Math.abs(m.x - x) <= MINION_CLEAR) return false;
  for (const t of others) {
    // A tank standing exactly on its own lane did not drive there, and holds
    // no other lane back. Only the Sky Citadel's lanes 1 and 2 stand closer
    // than a hull's width (600 apart, pre-flight ruling RL-1, until the owner
    // rules at the preview gate); this keeps both of them lanes while the
    // other's tank is at home, as 5.5 asks of "a tank that drove there".
    if (Number.isInteger(t.lane) && t.lane >= 1 && t.lane <= LANES && t.x === laneX(arena, side, t.lane)) continue;
    if (Math.abs(t.x - x) <= TANK_CLEAR) return false;
  }
  return true;
}

// A marker's ground footprint, [from, to] in world x (R7), or null when this
// file cannot read it: an unknown shape, or a size that is missing or not a
// number. An unreadable marker counts as covering every lane, so a marker
// shape added later without teaching it here holds tanks back for a moment
// rather than putting one down under an attack. The boss's impacts read the
// same footprint (attacks.js), so the lane a tank is kept out of and the area
// an attack hurts are one and the same.
export function footprint(m) {
  if (!m || typeof m !== 'object') return null;
  let a, b;
  switch (m.k) {
    case 'circle': a = m.x - m.r; b = m.x + m.r; break;
    case 'strip': a = Math.min(m.x0, m.x1); b = Math.max(m.x0, m.x1); break;
    case 'line': a = Math.min(m.x0, m.x1) - m.w / 2; b = Math.max(m.x0, m.x1) + m.w / 2; break;   // a beam's path
    case 'beam': a = m.x - m.w / 2; b = m.x + m.w / 2; break;                                       // a vertical beam
    default: return null;
  }
  return Number.isFinite(a) && Number.isFinite(b) && a <= b ? [a, b] : null;
}

// Chain Lightning's marker is the tank it strikes first. The bolt jumps from
// a struck tank to every tank within its reach, and on from each of those, so
// a tank put down within that reach of any tank the bolt would strike is
// struck too. The tanks are where they stand now; it is decided again on the
// next try. A marker without a tank cannot be read and counts as covering
// every lane; a marker whose tank has gone (left, or destroyed) strikes
// nothing here.
function chainReaches(m, tanks, x) {
  if (m.h == null) return true;
  const first = tanks.find((t) => t.h === m.h);
  if (!first) return false;
  const struck = [first];
  const rest = tanks.filter((t) => t !== first);
  for (let i = 0; i < struck.length; i++) {
    if (Math.abs(struck[i].x - x) <= CHAIN_REACH) return true;
    for (let j = rest.length - 1; j >= 0; j--) {
      if (Math.abs(rest[j].x - struck[i].x) <= CHAIN_REACH) struck.push(rest.splice(j, 1)[0]);
    }
  }
  return false;
}
