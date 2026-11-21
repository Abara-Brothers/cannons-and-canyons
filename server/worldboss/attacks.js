// The World Boss's own attacks (Plan S task S9; spec 3.0-3.5, 4.8, 5.8; the
// plan's R7, R8 and R17).
//
// One arena's boss picks its attacks here: when the next one starts, which
// weapon it throws, at which tanks, where the markers fall, and what happens
// when it lands. The fight (fight.js) owns the tanks, the clock, the phases
// and the merge; this file only asks it what it needs and tells it what an
// attack does, through the small `fight` view it is given. So the live event,
// the developer test arenas and the tuning harness all fight the same boss,
// and a suite can drive the boss on its own with a stand-in fight.
//
// createBossAI({ boss, level, rng, tuning, fight }) -> { due, step, cancelBeyond, clear, force, hold }
//   boss     the boss's id (server/worldboss/bosses.js BOSSES);
//   level    1-5, for the cadence;
//   rng      this arena's attack stream (its rng.fork('atk')): every draw the
//            boss makes comes from it, so a fight is a function of its seed;
//   tuning   server/worldboss/tuning.json: the cadence, and D and d, the
//            harness's factor on every point of damage the boss deals,
//            D[L] x d[L](n_scale) (the danger, below);
//   fight    the fight as the boss sees it:
//              arena        the arena's id (its ground, for a beam's path);
//              seats()      every seat, in the order they sat down: {id, h,
//                           side, x, alive}, read only;
//              nAct(now)    the players actively fighting (4.2);
//              nScale       the crowd the health follows (4.2), 1 or more:
//                           the danger's crowd;
//              phase        1, 2 or 3;
//              mega         true once the boss has merged;
//              fighting     true while the arena is fighting (not in its
//                           entrance, the merge's pause or the end);
//              calm(now)    null when the boss may start an attack now, else
//                           the moment it may (a phase transition's end), or
//                           Infinity until something changes (a merge called
//                           and waiting for its moment);
//              rec          the FightRecords, whose attacks R17 reads;
//              addRecord(a) an attack record: the fight keeps it, gives the
//                           boss script its copy, counts the pose generation
//                           and sends atk {a, gen};
//              damageTank(id, dmg, src) -> {dmg, hp, dead} | null;
//              stun(id, ms) the tank cannot drive for ms (its player is told);
//              pull(id, towardX, dist)  drags the tank up to dist toward x
//                           along its stretch of band, never past x;
//              out(frame)   sends a frame to the arena.
//
//   due(now)            the next moment the boss has something to do, or null;
//   step(now)           does everything due by now, in time order: Black Sun
//                       pull ticks, tracking locks, impacts, flame patches,
//                       then a new attack;
//   cancelBeyond(now, ms)   R17: every attack still to land more than ms
//                       from now is cancelled (a second record with cancel:
//                       1) and does nothing;
//   clear()             puts out the flame patches and lets go of the
//                       Black Sun's pull (the merge, when everything stops);
//   force(w, ids?)      a suite's seam: the next attack throws w (one of
//                       this boss's weapons), at the given identities when
//                       given; it changes no rule but the draw;
//   hold()              a suite's seam: the boss starts no attack from now
//                       on (earlier suites, written before the boss
//                       attacked, use it to keep their tanks out of harm).
//
// Pure, like the rest of the fight: nothing here reads a clock or draws an
// unseeded number. Time comes in as `now`; every draw comes from `rng`, and
// every marker position from the attack record's own seed (makeRng(seed)),
// so the record says everything about where an attack lands.
//
// The boss's minions (Plan S task S10; spec 2.7, 5.8) are its own too, and
// live here beside its attacks: createMinions, at the end of this file. They
// are a second object, not part of the boss's AI, because they keep their
// own beat and their own stream, and because a suite that drives the AI on
// its own through every phase must not find minions it never asked for.

import { TANK_HW } from '../../public/game-core.js';
import { groundY01, x01Of } from '../../public/wb/arena-ground.js';
import { BOSS_X, DRIVE_TICK_MS, LEVELS, MARKER_MIN_MS, MINIONS_MAX, TICK_HZ, WB_FW, WB_FX, WB_H, WB_W } from '../../public/wb/wb-const.js';
import {
  ATTACK_GAP_MS, BOSSES, MEGA_DRAW, SUBSTITUTE, WEAPONS, attackInterval, targetsPerAttack,
  MINION_WAVE_MS, MINION_RANGE, MINION_ATTACK_MS, MINION_SPAWN_X, minionWave,
} from './bosses.js';
import { footprint } from './lanes.js';
import { makeRng } from './rng.js';

// ---- Fixed rules ------------------------------------------------------------------
// The approved frame: a body attack lands only inside it (3.0).
const FRAME_X0 = WB_FX;
const FRAME_X1 = WB_FX + WB_FW;
// Broadside's five circles stand 700 apart, centred on the target (the plan's
// S9; the spec says only "5 circles in a fan").
const FAN_STEP = 700;
// Where the circles of a scattered attack fall (Regolith Spit's three, Glitch
// Missiles, Claw Mortar, Sunfire Orbs, Shadow Meteors): the first within its
// own radius of the target, so the tank it was thrown at is always under
// one, the others within twice the radius. For Regolith Spit (r 450) that is
// the spec's +-900. PROPOSAL (plan S): the same rule for the other four,
// whose spread the spec leaves open.
const SCATTER = 2;
// The lines of an attack with several (Twin Stinger Beams, Laser Grid) are
// centred within a quarter of their length of the target, every other one
// sweeping the other way, so they cross over it as the approved art draws
// them. A single line (Stinger Laser) is centred on the target. A line lies
// on the floor, its footprint its own length (w 0). PROPOSAL (plan S).
const LINE_JITTER = 0.25;
const LINE_W = 0;
// The Black Sun drags tanks on the drive's own 45 ms beat, the last step cut
// to land exactly at the burst, so a tank in its reach the whole time moves
// exactly 350 x 3 = 1,050 units.
const PULL_TICK_MS = DRIVE_TICK_MS;
// Railstorm puts its circle under each of up to 6 tanks (3.4): its own
// count, not the k targets of every other attack.
const RAILSTORM_TANKS = WEAPONS.railstorm.count[1];
// A record's seed: a whole number below 2^31, so it reads the same on every
// client.
const SEED_RANGE = 0x7fffffff;
// R21: a step that ran more than this many of the boss's own timers would be
// one that re-arms itself without moving on; it throws, as the fight does.
const STEP_MAX = 10000;

// Two of the body attacks land as a pair, one area on each side at once
// (Temple Stomp's wave from the dais, the Sun Chakrams across the near
// flanks), so their markers come from sides(), below. Every other attack,
// body or thrown, lays one marker set per target (3.0) from markersFor().
const EACH_SIDE = new Set(['temple_stomp', 'sun_chakrams']);

const tenth = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const inFrame = (x) => x >= FRAME_X0 && x <= FRAME_X1;
// The other near flank: a point mirrored across the boss's centre. The
// approved lane slots are mirror images, so a mirrored lane is a lane.
const mirror = (x) => 2 * BOSS_X - x;

// ---- Markers (R7) -----------------------------------------------------------------
// A marker's ground footprint is lanes.js's own (the safe-lane test reads the
// same one), so the lane a respawn passes over and the area an attack hurts
// can never disagree. Records are this file's own, so one it cannot read is a
// fault here, never a miss.
function span(m) {
  const fp = footprint(m);
  if (!fp) throw new RangeError(`attacks: a marker that has no footprint: ${JSON.stringify(m)}`);
  return fp;
}
const covers = (m, x) => {
  const [a, b] = span(m);
  return x >= a && x <= b;
};

// A body attack lands inside the approved frame (3.0): its circle's centre
// is kept a radius inside the frame, and its strip is slid along the ground
// until it fits. Each is at least 1,000 long, so a target inside the frame
// stays under it.
function intoFrame(m) {
  if (m.k === 'circle') return { ...m, x: clamp(m.x, FRAME_X0 + m.r, FRAME_X1 - m.r) };
  if (m.k === 'strip') {
    const lo = Math.min(m.x0, m.x1), hi = Math.max(m.x0, m.x1);
    const shift = lo < FRAME_X0 ? FRAME_X0 - lo : hi > FRAME_X1 ? FRAME_X1 - hi : 0;
    return { ...m, x0: m.x0 + shift, x1: m.x1 + shift };
  }
  throw new RangeError(`attacks: a body attack's ${m.k} marker cannot be kept inside the frame`);
}

const circle = (x, r) => ({ k: 'circle', x, r });
const strip = (x, len) => ({ k: 'strip', x0: x - len / 2, x1: x + len / 2 });
// An offset within +-s, a whole number of units, from the record's own stream.
const off = (mr, s) => Math.round((2 * mr.next() - 1) * s);
const countOf = (W, mr) => (W.count ? W.count[0] + mr.int(W.count[1] - W.count[0] + 1) : 1);

// One target's markers, for every weapon but the two that land on both sides
// at once (sides(), below). `tank` is {h, x}; `mr` the record's own stream;
// `arena` for the ground a line lies on.
function markersFor(w, tank, mr, arena) {
  const W = WEAPONS[w];
  const { x } = tank;
  const ground = (gx) => groundY01(arena, x01Of(clamp(gx, 0, WB_W))) * WB_H;
  switch (w) {
    case 'regolith_spit': case 'glitch_missiles': case 'claw_mortar': case 'sunfire_orbs': case 'shadow_meteors': {
      const n = countOf(W, mr);
      const out = [circle(x + off(mr, W.r), W.r)];
      for (let i = 1; i < n; i++) out.push(circle(x + off(mr, SCATTER * W.r), W.r));
      return out;
    }
    case 'broadside': {
      const n = countOf(W, mr);
      return Array.from({ length: n }, (_, i) => circle(x + (i - (n - 1) / 2) * FAN_STEP, W.r));
    }
    case 'drill_charge': case 'crown_grinder': case 'shard_volley': case 'neon_darts': case 'emp_pulse': case 'carpet_bomb':
      return [strip(x, W.len)];
    case 'corona_flare':
      // A strip on each flank (3.5): over the target, and over the same spot
      // on the other side.
      return [strip(x, W.len), strip(mirror(x), W.len)];
    case 'stinger_laser': case 'twin_stinger_beams': case 'laser_grid': {
      const n = countOf(W, mr);
      const first = mr.next() < 0.5 ? 1 : -1;
      const out = [];
      for (let i = 0; i < n; i++) {
        const c = n === 1 ? x : x + off(mr, LINE_JITTER * W.len);
        const dir = i % 2 ? -first : first;
        const x0 = c - (dir * W.len) / 2, x1 = c + (dir * W.len) / 2;
        out.push({ k: 'line', x0, y0: ground(x0), x1, y1: ground(x1), w: LINE_W });
      }
      return out;
    }
    case 'moon_slam': {
      // It leaps to one of its two landing spots, whichever is nearer.
      const [a, b] = W.landX;
      return [circle(Math.abs(x - a) <= Math.abs(x - b) ? a : b, W.r)];
    }
    case 'undermine': case 'ceiling_drop': case 'railstorm': case 'black_sun':
      return [circle(x, W.r)];
    case 'orbital_drill':
      return [{ k: 'beam', x, w: W.w }];
    case 'chain_lightning':
      return [{ k: 'chain', h: tank.h }];
    default:
      throw new RangeError(`attacks: no markers for weapon ${w}`);
  }
}

// Temple Stomp and the Sun Chakrams lay their pair and nothing more: Temple
// Stomp "a strip on each side", the Titan "two visible chakrams" (3.5), and
// the chakrams have no marker, so their area is only where the two land
// (3.0). A third circle would hit where no chakram is drawn. So they take
// at most one target a side (pairOf(), below): its strip or circle lands
// over it, and on a side with none, over the same spot on the other side,
// mirrored across the boss. PROPOSAL (plan S): where the mirrored one lands.
function sides(w, tanks) {
  const W = WEAPONS[w];
  const make = (x) => (W.marker === 'strip' ? strip(x, W.len) : circle(x, W.r));
  const left = tanks.filter((tk) => tk.x < BOSS_X), right = tanks.filter((tk) => tk.x >= BOSS_X);
  if (left.length > 1 || right.length > 1) throw new RangeError(`attacks: ${w} lands one area a side, so it takes one target a side at most`);
  const out = tanks.map((tk) => make(tk.x));
  if (!left.length) out.push(make(mirror(right[0].x)));
  if (!right.length) out.push(make(mirror(left[0].x)));
  return out;
}

// The pair's targets: of the targets inside the frame, the first on each
// side of the boss, in the order they were chosen. PROPOSAL (plan S): every
// other target inside the frame gets the boss's ranged attack, as one in an
// extension lane does (3.0's reach rule, so the approved pair stays as it
// is and every target still has an attack aimed at it, with its own warning).
function pairOf(tanks) {
  const left = tanks.find((tk) => tk.x < BOSS_X), right = tanks.find((tk) => tk.x >= BOSS_X);
  return tanks.filter((tk) => tk === left || tk === right);
}

// ---- The danger (4.5; ruling C10-N36) -------------------------------------------------
// Every point of damage the boss and its minions deal is the weapon's own
// times the danger factor D[L] x d[L](n_scale), settled to a tenth of a
// point. D is the harness's factor for the level; d its factor for the
// crowd, because 4.8's crowd scaling (targets per attack, the cadence) makes
// each player's danger many times higher alone than in a crowd, which one
// factor per level cannot even out. d is set at the nodes of s (sNodes): a
// node's own value at a node, a straight line between two nodes, the end
// node's value past either end; 1.0 everywhere to start with. Its crowd is
// n_scale, the crowd the boss's health follows (4.2: it rises the moment
// more players are active and falls at most one step a minute), so players
// leaving cannot quickly lower the danger. It is read when the damage is
// fixed, the moment a hit lands: an impact (each of the Shadow Meteors' at
// its own moment), a flame patch's bite, a minion's bolt, a Driller's bite;
// never when the attack started. The mega form's attacks take it as every
// other attack does.
//
// What it reads from the tuning is checked when the arena is made, so a
// tuning it cannot use is a wiring fault found then, not at the first hit:
// D for the level, a number above 0; sNodes from 1, rising; and d a row per
// level (wb-const.js LEVELS), each a number above 0 at every node.
function dangerOf(tuning, level, who) {
  const D = tuning && Array.isArray(tuning.D) ? tuning.D[level - 1] : undefined;
  if (!(Number.isFinite(D) && D > 0)) throw new TypeError(`${who}: tuning is server/worldboss/tuning.json, with D for level ${level}`);
  const pos = (v) => Number.isFinite(v) && v > 0;
  const nodes = tuning.sNodes, d = tuning.d;
  const nodesOk = Array.isArray(nodes) && nodes.length > 0 && nodes[0] === 1 && nodes.every((n, i) => Number.isFinite(n) && (i === 0 || n > nodes[i - 1]));
  if (!(nodesOk && Array.isArray(d) && d.length === LEVELS.length - 1 && d.every((r) => Array.isArray(r) && r.length === nodes.length && r.every(pos)))) {
    throw new TypeError(`${who}: tuning is server/worldboss/tuning.json, with d a row per level of a number above 0 at each node of sNodes (from 1, rising)`);
  }
  const row = d[level - 1];
  const last = nodes.length - 1;
  // The factor at a crowd of n: D x d(n).
  return (n) => {
    if (n <= nodes[0]) return D * row[0];
    if (n >= nodes[last]) return D * row[last];
    let i = 0;
    while (nodes[i + 1] <= n) i++;
    if (n === nodes[i]) return D * row[i];
    return D * (row[i] + ((row[i + 1] - row[i]) * (n - nodes[i])) / (nodes[i + 1] - nodes[i]));
  };
}
// The fight view carries the danger's crowd: n_scale, 1 or more.
function checkNScale(fight, who) {
  if (!fight || !(Number.isFinite(fight.nScale) && fight.nScale >= 1)) throw new TypeError(`${who}: the fight view has no nScale (the crowd the health follows, 1 or more)`);
}

// ---- The boss's attacks -----------------------------------------------------------
export function createBossAI({ boss, level, rng, tuning, fight }) {
  const data = BOSSES[boss];
  if (!data) throw new RangeError(`createBossAI: unknown boss ${String(boss)}`);
  if (!rng || typeof rng.next !== 'function' || typeof rng.int !== 'function' || typeof rng.pick !== 'function') {
    throw new TypeError('createBossAI: rng is the fight\'s attack stream (rng.js, fork(\'atk\'))');
  }
  const danger = dangerOf(tuning, level, 'createBossAI');
  attackInterval(1, level, 1, tuning);          // throws on a level or a cadence it cannot use
  checkNScale(fight, 'createBossAI');

  let nextId = 0;                // attack record ids, 1 up, in this arena
  let lastStart = null;          // when the last attack started
  let lastImpact = null;         // when its last record lands
  let sideNext = null;           // the side the next attack aims at first
  let recent = [[], []];         // the identities the last two attacks aimed at
  let forced = null;             // force(): {w, ids}
  let held = false;              // hold()
  const live = new Map();        // record id -> {rec, W, hits: Map(identity -> n), steps: [{at, kind}]};
                                 // hits is one Map for every record one attack laid
  let patches = [];              // {id, circles, dmg, every, left, at}
  let pulls = [];                // {id, xs, r, speed, last, until}

  // ---- When the next attack starts (3.0, 4.8) ---------------------------------------
  // An attack interval after the last one started, and never sooner than
  // 1.6 s after it landed. Nothing starts with nobody active, while the
  // fight is not fighting, inside a phase transition or while a merge waits,
  // or with no tank alive to aim at. The interval is the crowd's now, so a
  // crowd that grows quickens the next attack at once, and one that shrinks
  // (a player's minute running out) is read again when the attack falls due:
  // between two of the fight's events the crowd can only shrink, so the
  // start found at its due moment is the true one. The first attack starts
  // the moment the boss may attack and someone is active: the boss idles
  // only while nobody fights it (4.8).
  function startDue(now) {
    if (held || !fight.fighting) return null;
    const n = fight.nAct(now);
    if (n < 1) return null;
    const calm = fight.calm(now);
    if (calm === Infinity) return null;
    if (!fight.seats().some((s) => s.alive)) return null;
    let at = lastStart === null ? now : lastStart + attackInterval(fight.phase, level, n, tuning);
    if (lastImpact !== null) at = Math.max(at, lastImpact + ATTACK_GAP_MS);
    if (calm !== null) at = Math.max(at, calm);
    return Math.max(at, now);
  }

  // ---- The weapon (3.0) ----------------------------------------------------------------
  // From the phase's list with its weights; once merged, the mega form's own
  // weapons 40% of the time.
  function draw() {
    const list = fight.mega && rng.next() < MEGA_DRAW ? data.mega : data.phases[fight.phase];
    return rng.pick(list.map((e) => e.w), list.map((e) => e.weight));
  }

  // ---- The targets (3.0) -----------------------------------------------------------------
  // k of every seated tank that is alive (a respawning tank never), spread
  // over both sides: each next target is taken from the other side while it
  // has one, and each attack starts on the side the last one did not. On a
  // side, a tank the last two attacks did not aim at comes first; the draw
  // among equals is seeded.
  function chooseTargets(k) {
    const pool = { [-1]: [], [1]: [] };
    for (const s of fight.seats()) if (s.alive) pool[s.side].push(s);
    if (sideNext === null) sideNext = rng.next() < 0.5 ? -1 : 1;
    const before = new Set([...recent[0], ...recent[1]]);
    const chosen = [];
    let side = sideNext;
    while (chosen.length < k && (pool[-1].length || pool[1].length)) {
      const from = pool[side].length ? side : -side;
      const fresh = pool[from].filter((s) => !before.has(s.id));
      const among = fresh.length ? fresh : pool[from];
      const s = among[rng.int(among.length)];
      pool[from].splice(pool[from].indexOf(s), 1);
      chosen.push(s);
      side = -side;
    }
    sideNext = -sideNext;
    return chosen;
  }

  // ---- Records (Shared shapes: AttackRecord; R7, R8) ----------------------------------
  // One record per weapon fired. Its markers show at t0 and it lands leadMs
  // later (never under 1.5 s, which is asserted on every record); a tracking
  // marker follows its tank followMs, locks, and lands lockBeforeMs after;
  // the Shadow Meteors land one after another, apartMs apart, each circle
  // with its own `at`, the record's impactAt being the last. `show` is false
  // only for an attack with no marker of its own thrown at the approved frame.
  function record(w, tanks, t0) {
    const W = WEAPONS[w];
    const seed = rng.int(SEED_RANGE);
    const mr = makeRng(seed);
    let markers;
    if (EACH_SIDE.has(w)) markers = sides(w, tanks);
    else {
      markers = [];
      for (const tk of tanks) {
        const set = markersFor(w, tk, mr, fight.arena);
        if (W.apartMs) set.forEach((m, i) => { m.at = t0 + W.leadMs + i * W.apartMs; });
        markers.push(...set);
      }
    }
    if (W.body) markers = markers.map(intoFrame);
    const a = {
      id: ++nextId, weapon: w, t0, markerAt: t0, impactAt: t0 + W.leadMs, markers, seed,
      targets: tanks.map((tk) => tk.h), show: !(W.show === false && tanks.every((tk) => inFrame(tk.x))),
    };
    if (W.apartMs) a.impactAt = Math.max(...markers.map((m) => m.at));
    if (W.track) {
      const lockAt = t0 + W.track.followMs;
      if (lockAt + W.track.lockBeforeMs !== a.impactAt) throw new Error(`attacks: ${w} locks ${W.track.lockBeforeMs} ms before an impact ${a.impactAt - lockAt} ms after its lock`);
      a.track = tanks.map((tk) => ({ h: tk.h, lockAt }));
    }
    // Answer 11: every warning shows at least 1.5 s before what it warns of
    // lands, and a tracking marker locks at least 1.5 s before.
    for (const m of markers) {
      if ((m.at === undefined ? a.impactAt : m.at) - a.markerAt < MARKER_MIN_MS) throw new Error(`attacks: ${w}'s marker shows under ${MARKER_MIN_MS} ms before it lands`);
    }
    if (W.track && W.track.lockBeforeMs < MARKER_MIN_MS) throw new Error(`attacks: ${w} locks under ${MARKER_MIN_MS} ms before it lands`);
    return a;
  }

  // A weapon the boss throws (never a body attack) at some tanks. Regolith
  // Spit has no marker of its own, its boulder in flight being the warning,
  // but thrown at an extension lane, where the throw starts out of that
  // player's view, it shows its landing circles (3.0): the tanks inside the
  // frame and those outside get a record each.
  function thrown(w, tanks, t0) {
    if (WEAPONS[w].show !== false) return [record(w, tanks, t0)];
    const near = tanks.filter((tk) => inFrame(tk.x)), far = tanks.filter((tk) => !inFrame(tk.x));
    return [...(near.length ? [record(w, near, t0)] : []), ...(far.length ? [record(w, far, t0)] : [])];
  }

  // ---- Starting an attack (3.0, 5.8) ---------------------------------------------------
  // The reach rule: a body attack lands only inside the approved frame, so a
  // target outside it (an extension lane, 5-25, or a tank that has driven
  // out there) gets the boss's ranged attack instead (SUBSTITUTE), with that
  // attack's own look, marker, area and damage. Every target inside the
  // frame gets the body attack itself: one record carrying each one's marker
  // set (3.0: "one marker set per target"; the substitute only "for a target
  // in an extension lane"), except that Temple Stomp and the Sun Chakrams
  // land only their pair, at the first target inside the frame on each side
  // (pairOf(), above), and the others get the substitute too. Whether a tank
  // is in the frame is where it stands now. Every record one attack lays
  // shares one count of the tanks it has hit, so a tank under the body
  // attack and its substitute, or under Regolith Spit's two records, is hit
  // once ("max one").
  function start(t0) {
    const w = forced ? forced.w : draw();
    const W = WEAPONS[w];
    let tanks;
    if (forced && forced.ids) {
      tanks = forced.ids.map((id) => fight.seats().find((s) => s.id === id && s.alive)).filter(Boolean);
      if (!tanks.length) throw new RangeError('attacks force: none of the forced targets is a living tank');
    } else {
      const alive = fight.seats().filter((s) => s.alive).length;
      tanks = chooseTargets(w === 'railstorm' ? Math.min(RAILSTORM_TANKS, alive) : Math.min(targetsPerAttack(fight.nAct(t0)), alive));
    }
    forced = null;
    let recs;
    if (!W.body) recs = thrown(w, tanks, t0);
    else {
      const near = tanks.filter((tk) => inFrame(tk.x));
      const own = EACH_SIDE.has(w) ? pairOf(near) : near;
      const rest = tanks.filter((tk) => !own.includes(tk));
      recs = [...(own.length ? [record(w, own, t0)] : []), ...(rest.length ? thrown(SUBSTITUTE[w], rest, t0) : [])];
    }
    const hits = new Map();
    for (const a of recs) {
      fight.addRecord(a);
      const steps = [];
      if (a.track) steps.push({ at: a.track[0].lockAt, kind: 'lock' });
      for (const at of [...new Set(a.markers.map((m) => (m.at === undefined ? a.impactAt : m.at)))].sort((p, q) => p - q)) steps.push({ at, kind: 'impact' });
      live.set(a.id, { rec: a, W: WEAPONS[a.weapon], hits, steps });
      if (WEAPONS[a.weapon].pull) {
        const P = WEAPONS[a.weapon].pull;
        pulls.push({ id: a.id, xs: a.markers.map((m) => m.x), r: P.r, speed: P.speed, last: a.markerAt, until: a.impactAt });
      }
    }
    lastStart = t0;
    lastImpact = Math.max(...recs.map((a) => a.impactAt));
    recent = [tanks.map((tk) => tk.id), recent[0]];
  }

  // ---- A tracking marker locks (R8) ------------------------------------------------------
  // At lockAt the record is sent again with the same id, its lockAt and its
  // markers where the tanks it followed now stand (one circle each, in the
  // order of track); a tank that has gone keeps its marker where it was. The
  // second record replaces the first everywhere.
  function lock(e) {
    const a = e.rec;
    const seats = fight.seats();
    const markers = a.markers.map((m, i) => {
      const s = seats.find((q) => q.h === a.track[i].h);
      const moved = s ? { ...m, x: s.x } : { ...m };
      return e.W.body ? intoFrame(moved) : moved;
    });
    const locked = { ...a, markers, lockAt: a.track[0].lockAt };
    fight.addRecord(locked);
    e.rec = locked;
  }

  // ---- An attack lands (3.0, 5.8) --------------------------------------------------------
  // Every living tank whose centre is inside the area at that moment takes the
  // weapon's damage times the danger factor of that moment (D x d(n_scale),
  // above), at most maxHits times over the whole attack,
  // every record it laid counted together ("max one"; the Shadow Meteors'
  // "max two", whose attack is always one record). The Black Sun's falls from 60
  // at its centre to 20 at its edge. Chain Lightning strikes its tank, then
  // every tank within 800 of a struck tank, on and on. The EMP Pulse stops a
  // tank it hits from driving for 3 s; each Sunfire Orb leaves a flame patch.
  // The arena is told in one hit frame, every tank hit with what it took,
  // its health and whether it was destroyed.
  function land(e, at) {
    const a = e.rec, W = e.W;
    const marks = a.markers.filter((m) => (m.at === undefined ? a.impactAt : m.at) === at);
    const take = new Map();      // seat -> damage before the danger factor
    if (a.weapon === 'chain_lightning') {
      const alive = fight.seats().filter((s) => s.alive);
      for (const m of marks) {
        const first = alive.find((s) => s.h === m.h);
        if (!first) continue;
        const struck = [first];
        const rest = alive.filter((s) => s !== first);
        for (let i = 0; i < struck.length; i++) {
          for (let j = rest.length - 1; j >= 0; j--) if (Math.abs(rest[j].x - struck[i].x) <= W.chain.reach) struck.push(rest.splice(j, 1)[0]);
        }
        struck.forEach((s, i) => take.set(s, Math.max(take.get(s) || 0, i === 0 ? W.chain.first : W.chain.next)));
      }
    } else {
      for (const s of fight.seats()) {
        if (!s.alive) continue;
        const under = marks.filter((m) => covers(m, s.x));
        if (!under.length) continue;
        const n = Math.min(under.length, W.maxHits - (e.hits.get(s.id) || 0));
        if (n <= 0) continue;
        e.hits.set(s.id, (e.hits.get(s.id) || 0) + n);
        const each = W.dmgEdge === undefined ? W.dmg : Math.max(...under.map((m) => W.dmgEdge + (W.dmg - W.dmgEdge) * (1 - Math.abs(s.x - m.x) / m.r)));
        take.set(s, each * n);
      }
    }
    const hits = [];
    const f = danger(fight.nScale);
    for (const [s, dmg] of take) {
      const r = fight.damageTank(s.id, tenth(dmg * f), { weapon: a.weapon, id: a.id });
      if (!r) continue;
      hits.push([s.h, r.dmg, r.hp, r.dead ? 1 : 0]);
      if (W.stunMs && !r.dead) fight.stun(s.id, W.stunMs);
    }
    fight.out({ type: 'wb', op: 'hit', id: a.id, hits });
    if (W.patch && marks.length) {
      patches.push({ id: a.id, circles: marks.map((m) => circle(m.x, W.patch.r)), dmg: W.patch.dmg, every: W.patch.everyMs, left: Math.round(W.patch.forMs / W.patch.everyMs), at: at + W.patch.everyMs });
    }
  }

  // A flame patch bites every tank standing in it, 8 every 2 s for 6 s, three
  // bites; the patches one attack left bite a tank once a beat however many
  // it stands in ("max one"). Each bite takes the danger factor of its own
  // moment.
  function burn(p) {
    const hits = [];
    const f = danger(fight.nScale);
    for (const s of fight.seats()) {
      if (!s.alive || !p.circles.some((m) => covers(m, s.x))) continue;
      const r = fight.damageTank(s.id, tenth(p.dmg * f), { weapon: 'sunfire_orbs', id: p.id });
      if (r) hits.push([s.h, r.dmg, r.hp, r.dead ? 1 : 0]);
    }
    if (hits.length) fight.out({ type: 'wb', op: 'hit', id: p.id, hits });
    p.left--;
    p.at += p.every;
  }

  // The Black Sun drags every living tank within its reach toward its centre
  // (the nearest one, should two be near), on the drive's beat, until it
  // bursts. Driving fights it: the tank's own drive runs on its own beat.
  function drag(p) {
    const next = Math.min(p.last + PULL_TICK_MS, p.until);
    const dist = (p.speed * (next - p.last)) / 1000;
    for (const s of fight.seats()) {
      if (!s.alive) continue;
      let to = null;
      for (const x of p.xs) if (Math.abs(s.x - x) <= p.r && (to === null || Math.abs(s.x - x) < Math.abs(s.x - to))) to = x;
      if (to !== null) fight.pull(s.id, to, dist);
    }
    p.last = next;
  }

  // ---- Running what is due -------------------------------------------------------------
  // Each of the boss's timers in time order; at one moment the Black Sun's
  // pull first (a tank is dragged its last step before the burst), then the
  // locks, then the impacts in record order, then the flame patches, and a
  // new attack last.
  function nextUp(now) {
    let best = null;
    const consider = (at, rank, run) => { if (at !== null && (!best || at < best.at || (at === best.at && rank < best.rank))) best = { at, rank, run }; };
    for (const p of pulls) consider(Math.min(p.last + PULL_TICK_MS, p.until), 0, () => {
      drag(p);
      if (p.last >= p.until) pulls = pulls.filter((q) => q !== p);
    });
    for (const e of live.values()) {
      const s = e.steps[0];
      consider(s.at, s.kind === 'lock' ? 1 : 2, () => {
        e.steps.shift();
        if (s.kind === 'lock') lock(e);
        else land(e, s.at);
        if (!e.steps.length) live.delete(e.rec.id);
      });
    }
    for (const p of patches) consider(p.at, 3, () => {
      burn(p);
      if (p.left <= 0) patches = patches.filter((q) => q !== p);
    });
    const go = startDue(now);
    consider(go, 4, () => start(go));
    return best;
  }

  function due(now) {
    if (!fight.fighting) return null;
    const up = nextUp(now);
    return up ? up.at : null;
  }

  function step(now) {
    for (let n = 0; ; n++) {
      if (!fight.fighting) return;
      const up = nextUp(now);
      if (!up || up.at > now) return;
      if (n >= STEP_MAX) throw new Error(`boss attacks: more than ${STEP_MAX} timers due by ${now}: one of them re-arms itself without moving on`);
      up.run();
    }
  }

  // ---- R17 and the merge ------------------------------------------------------------------
  // Every attack still to land (the latest record of each id, not already
  // cancelled), the boss's own and any a suite laid, landing more than ms
  // from now is cancelled: a second record with cancel: 1, which the fight
  // keeps, gives the boss script and sends as atk. It does nothing more: no
  // lock, no impact, no patch, no pull.
  function cancelBeyond(now, ms) {
    const byId = new Map();
    for (const a of fight.rec.attacks) byId.set(a.id, a);
    for (const a of byId.values()) {
      if (a.cancel || a.impactAt < now || a.impactAt - now <= ms) continue;
      fight.addRecord({ ...structuredClone(a), cancel: 1 });
      live.delete(a.id);
      pulls = pulls.filter((p) => p.id !== a.id);
    }
  }

  // The merge stops everything for its 6 s: the boss's attacks still in the
  // air have landed or been cancelled (R17), and the flames and the pull
  // stop with them, so nobody is hurt while nobody can fire.
  function clear() {
    patches = [];
    pulls = [];
  }

  function force(w, ids = null) {
    if (!WEAPONS[w] || WEAPONS[w].boss !== boss) throw new RangeError(`attacks force: ${String(w)} is not one of the ${boss}'s weapons`);
    if (ids !== null && !(Array.isArray(ids) && ids.length)) throw new TypeError('attacks force: ids is a list of identities, or null');
    forced = { w, ids };
  }
  function hold() { held = true; }

  return Object.freeze({ due, step, cancelBeyond, clear, force, hold });
}

// ---- Minions (2.7, 5.8; the plan's S10 and R11) -----------------------------------------
// In phase 2 the boss calls a wave of its own minions every 18 s (bosses.js
// MINION_WAVE_MS), the first the moment phase 2 begins: as many as the crowd
// brings, and never more alive than the crowd allows, nor more than 10
// (bosses.js minionWave, wb-const.js MINIONS_MAX). They come out at the boss
// stage's two edges in turn (MINION_SPAWN_X), on the ground there, or flyY
// above it for the Winglings. Minions still out when phase 2 ends fight on
// until a shell downs them or the merge sends them away; phase 3 calls no
// wave.
//
// A minion keeps to its own side, where the tanks are (5.4): on the ground,
// to the stretch of band it stands on, so a roof gap stops it as it stops a
// tank; in the air, to its side's whole band. It heads for the nearest living
// tank on its side at its kind's speed and stops where its circle touches the
// tank's hull, so it never crawls into the tank; with no living tank on its
// side it stands where it is. PROPOSAL (plan S): the spec says only "within
// the bands" and "head for the nearest tank"; keeping each minion to its own
// side's band, and stopping it at the hull, are this file's. It looks again
// on its beat, five times a second (the rate the ticks carry its position to
// the clients), and between two beats it moves in a straight line at its
// speed, so where it is at any moment is worked out from its last beat, never
// added up step by step, and however often the fight is stepped it is in the
// same place.
//
// On its beat it attacks the tank it is heading for, if it may: a bolt at a
// tank within 1,500 along the ground (from any height: a Wingling fires down
// from 1,400 up; PROPOSAL (plan S): the 1,500 is measured along the ground,
// as every reach in the fight is), at most once every 3 s (bosses.js
// MINION_ATTACK_MS), with its
// short mini-marker, a strip over the tank, and its damage when it lands
// (3.1-3.5: 10, shown 0.6-0.8 s ahead; a minion's attacks are the only ones
// warned for less than 1.5 s, 3.0); or, for the Driller, which has no bolt, 6
// a second while it touches the tank. Each bolt is an attack record, weapon
// minion_<kind>, with m naming the minion that fired it (the client draws the
// bolt from it), so it reaches the clients as atk and its landing as hit, as
// the boss's own attacks do, and it lands on every tank inside its strip, as
// the boss's attacks land where their markers are (3.0). A Driller's drilling
// is one record when it starts touching a tank (no marker: its area is the
// contact), then a bite for each whole second it keeps touching it, each sent
// as hit under that record's id, as a flame patch's bites follow its orb
// (PROPOSAL (plan S): "6 per s while drilling" as a bite of 6 a second, and
// one record a touch). The fight keeps a minion's record only while it is
// under way, and the minions tell it when that is over (endRecord): a bolt's
// when it lands, a drilling's when it ends (the Driller lets go, may not
// attack, turns to another tank, is downed or is sent away). Ten minions
// out through a long phase 2 fire hundreds of bolts, and a record kept for
// good would weigh in every snapshot a joining player is sent (5.9) and in
// the arena's memory (5.12).
//
// A minion attacks only when the boss may (calm): not in a phase transition
// ("no attacks", 3.0), and not while a merge waits for the attacks in flight
// to land, so none of a minion's is still in the air when the merge begins
// (PROPOSAL (plan S): the spec's "no attacks" is said of the boss). No wave
// comes while a merge waits either; one that falls due then comes the moment
// the fight carries on.
//
// Its damage is the boss's: the danger factor D x d(n_scale) (above) scales
// it as it does every point of damage the boss deals (tuning.json), settled
// to a tenth of a point, read when a bolt lands or a Driller bites.
// PROPOSAL (plan S): D covers the minions too, so the danger pass (4.5) tunes
// all the harm a level does; d goes with D (ruling C10-N36).
//
// A minion's hit circle, which the shot test touches (shot-state.js
// makeIntercept), has radius 0.5 x size x 439 (size in tank heights; one tank
// height is 1.59 x TANK_R = 439 units, wb-const.js MINIONS), centred that
// radius above the ground under it, or at its flight height. A shell is
// tested against where each minion will be at each point of its path, as the
// minion is moving when the shell is flown (circles): a minion that turns
// later does not move a shell already in flight, but the fight downs whatever
// a shell's splash reaches where it lands, when it lands (fight.js).
//
// createMinions({ boss, level, rng, tuning, fight }) -> { due, step, list, circles, down, clear, hold, spawn }
//   rng      this arena's minion stream (its rng.fork('minion')), for the
//            records' seeds, so the boss's own stream draws exactly what it
//            would with no minion about;
//   fight    the fight as the minions see it:
//              seats()      every seat in the order they sat down: {id, h,
//                           side, x, alive}, read only;
//              nAct(now)    the players actively fighting (4.2);
//              nScale       the crowd the health follows (4.2), 1 or more:
//                           the danger's crowd;
//              phase        1, 2 or 3;
//              rec          the FightRecords, for when phase 2 began;
//              fighting     true while the arena is fighting;
//              calm(now)    as the boss's AI reads it: null when an attack
//                           may start now, Infinity while a merge waits;
//              surface(x)   the ground's height at x as it now is;
//              room(side, x, flies)   [from, to]: where a minion at x may go;
//              addRecord(a) a minion's attack record: the fight keeps it and
//                           sends it as atk (the boss script never gets it:
//                           no minion's attack moves the boss);
//              endRecord(id) that record is no longer under way: the fight
//                           keeps it no longer;
//              damageTank(id, dmg, src), out(frame)   as the boss's AI has
//                           them.
//   due(now), step(now)   as the boss's AI: everything due by now, in time
//                 order; at one moment the bolts landing first, then each
//                 minion's beat in the order they came out, then a wave;
//   list(now)     every minion out, {id, kind, x, y} (y its own point: on
//                 the ground, or its flight height), in the order they came;
//   circles(tMs)  their hit circles at tMs, {id, x, y, r};
//   down(id, now) takes that minion off the field and answers it as list
//                 does, or null when it is not out;
//   clear()       every minion goes, with whatever it had under way (the
//                 merge: they retreat, and leave no crate);
//   hold()        a suite's seam: no wave from now on;
//   spawn(x, now) a suite's seam: a minion of the boss's kind comes out at x
//                 now, as a wave's would, whatever the phase, and its id is
//                 the answer. It never makes more than 10 alive.
//
// Every value the spec leaves to the build is the plan's R11, marked in
// bosses.js; the ones only this code decides are marked PROPOSAL (plan S)
// here.

// A minion looks again five times a second. PROPOSAL (plan S): the beat.
const MINION_BEAT_MS = 1000 / TICK_HZ;
// One tank height in world units: 1.59 x TANK_R (wb-const.js MINIONS).
const TANK_HEIGHT = 439;
// The Driller drills a bite for each second it keeps touching a tank.
const DRILL_MS = 1000;
// A minion that stopped where it touches a tank's hull is touching it,
// whatever the last bit of a floating-point subtraction says. With today's
// Driller (size 1.25: it touches at 647.375, a binary fraction) the sum is
// exact and this never matters; a size whose reach is not a binary fraction
// (1.3, say) would leave three Drillers in four stopped a hair short of the
// hull, never drilling.
const TOUCH_SLACK = 1e-6;

export function createMinions({ boss, level, rng, tuning, fight }) {
  const data = BOSSES[boss];
  if (!data) throw new RangeError(`createMinions: unknown boss ${String(boss)}`);
  if (!rng || typeof rng.int !== 'function') throw new TypeError('createMinions: rng is the fight\'s minion stream (rng.js, fork(\'minion\'))');
  const danger = dangerOf(tuning, level, 'createMinions');
  for (const f of ['seats', 'nAct', 'calm', 'surface', 'room', 'addRecord', 'endRecord', 'damageTank', 'out']) {
    if (!fight || typeof fight[f] !== 'function') throw new TypeError(`createMinions: the fight view has no ${f}()`);
  }
  checkNScale(fight, 'createMinions');
  const kind = data.minion;
  const firesBolts = !kind.contactDps;
  if (firesBolts && !(kind.marker && kind.marker.k === 'strip' && kind.marker.len > 0 && kind.marker.ms > 0 && kind.dmg > 0)) {
    throw new TypeError(`createMinions: the ${kind.id} has neither a bolt (a strip, its lead and its damage) nor contactDps`);
  }
  const flies = kind.flyY > 0;
  const r = 0.5 * kind.size * TANK_HEIGHT;
  // It touches a tank when its circle reaches the side of the hull, half the
  // hull's 746 from the tank's centre (5.4).
  const touch = TANK_HW + r;
  const weapon = `minion_${kind.id}`;

  let out = [];             // every minion out, in the order they came:
                            // {id, side, leg: {x, at, goal}, beatAt, readyAt, n, drill}
  let air = [];             // bolt records in the air, in the order they were fired
  let seq = 0;              // minion ids m1, m2, ... in this arena
  let turn = 0;             // which stage edge the next wave's minion comes out at
  let lastWave = null;      // when the last wave came
  let held = false;         // hold()

  // ---- Where a minion is ------------------------------------------------------------
  // From where its last beat left it (leg.x at leg.at), toward its goal at its
  // speed. Before that beat (a point a shell showed earlier) it is where the
  // beat found it.
  function xAt(m, T) {
    const { x, at, goal } = m.leg;
    if (!(T > at) || goal === x) return x;
    const go = (kind.speed * (T - at)) / 1000;
    return goal > x ? Math.min(goal, x + go) : Math.max(goal, x - go);
  }
  const shown = (m, T) => {
    const x = xAt(m, T);
    return { id: m.id, kind: kind.id, x, y: fight.surface(x) - kind.flyY };
  };
  // The nearest living tank on its side; of two as near, the one seated
  // first.
  function targetOf(m, x) {
    let best = null;
    for (const s of fight.seats()) {
      if (s.alive && s.side === m.side && (!best || Math.abs(s.x - x) < Math.abs(best.x - x))) best = s;
    }
    return best;
  }

  // ---- Coming out -------------------------------------------------------------------
  function come(x, t) {
    const side = x < BOSS_X ? -1 : 1;
    const [a, b] = fight.room(side, x, flies);
    if (!(Number.isFinite(x) && x >= a && x <= b)) throw new RangeError(`minions: ${String(x)} is not on a stretch of band a ${kind.id} can stand on`);
    const m = { id: `m${++seq}`, side, leg: { x, at: t, goal: x }, beatAt: t, readyAt: t, n: 0, drill: null };
    out.push(m);
    fight.out({ type: 'wb', op: 'minion', ev: 'spawn', m: shown(m, t) });
    return m;
  }

  // A wave: as many as the crowd brings now, up to what it allows alive.
  function waveDue(now) {
    if (held || fight.phase !== 2 || fight.calm(now) === Infinity) return null;
    const p2 = fight.rec.phases.find((p) => p.phase === 2);
    if (!p2) return null;
    return Math.max(lastWave === null ? p2.at : lastWave + MINION_WAVE_MS, now);
  }
  function wave(t) {
    const { count, maxAlive } = minionWave(fight.nAct(t));
    const n = Math.max(0, Math.min(count, maxAlive - out.length, MINIONS_MAX - out.length));
    for (let i = 0; i < n; i++) come(MINION_SPAWN_X[turn++ % MINION_SPAWN_X.length], t);
    lastWave = t;
  }

  // ---- Its beat ---------------------------------------------------------------------
  // Where it is now, the tank it heads for, its next goal (where it touches
  // that tank's hull, kept to where it may go), and its attack.
  function beat(m, t) {
    const x = xAt(m, t);
    const tk = targetOf(m, x);
    let goal = x;
    if (tk && Math.abs(tk.x - x) > touch + TOUCH_SLACK) goal = tk.x - Math.sign(tk.x - x) * touch;
    const [a, b] = fight.room(m.side, x, flies);
    m.leg = { x, at: t, goal: clamp(goal, a, b) };
    m.beatAt = t + MINION_BEAT_MS;
    if (!tk || fight.calm(t) !== null) { stopDrill(m); return; }
    const dx = Math.abs(tk.x - x);
    if (firesBolts) {
      if (dx <= MINION_RANGE && t >= m.readyAt) bolt(m, tk, t);
    } else drill(m, tk, dx, t);
  }

  // One of a minion's attack records: shown at t0 and landing at impactAt,
  // aimed at its tank, carrying the minion's id.
  function record(m, tk, t, impactAt, markers) {
    const a = {
      id: `${m.id}.${++m.n}`, weapon, t0: t, markerAt: t, impactAt, markers,
      seed: rng.int(SEED_RANGE), targets: [tk.h], show: markers.length > 0, m: m.id,
    };
    fight.addRecord(a);
    return a;
  }

  // A bolt: the kind's strip over the tank, landing ms later.
  function bolt(m, tk, t) {
    const M = kind.marker;
    air.push(record(m, tk, t, t + M.ms, [strip(tk.x, M.len)]));
    m.readyAt = t + MINION_ATTACK_MS;
  }
  function land(a) {
    const hits = [];
    const f = danger(fight.nScale);
    for (const s of fight.seats()) {
      if (!s.alive || !a.markers.some((mk) => covers(mk, s.x))) continue;
      const res = fight.damageTank(s.id, tenth(kind.dmg * f), { weapon: a.weapon, id: a.id });
      if (res) hits.push([s.h, res.dmg, res.hp, res.dead ? 1 : 0]);
    }
    fight.out({ type: 'wb', op: 'hit', id: a.id, hits });
  }

  // The Driller: a record when it starts touching a tank, a bite each
  // second it keeps touching that tank. Letting go, or a moment it may not
  // attack, ends the drilling; touching again starts a new record.
  function drill(m, tk, dx, t) {
    if (dx > touch + TOUCH_SLACK) { stopDrill(m); return; }
    if (!m.drill || m.drill.id !== tk.id) {
      stopDrill(m);
      m.drill = { id: tk.id, rec: record(m, tk, t, t, []).id, since: t };
      return;
    }
    if (t - m.drill.since < DRILL_MS) return;
    m.drill.since += DRILL_MS;
    const res = fight.damageTank(tk.id, tenth(kind.contactDps * danger(fight.nScale)), { weapon, id: m.drill.rec });
    if (res) fight.out({ type: 'wb', op: 'hit', id: m.drill.rec, hits: [[tk.h, res.dmg, res.hp, res.dead ? 1 : 0]] });
  }
  // A drilling is over: the fight keeps its record no longer.
  function stopDrill(m) {
    if (!m.drill) return;
    fight.endRecord(m.drill.rec);
    m.drill = null;
  }

  // ---- Running what is due ----------------------------------------------------------
  function nextUp(now) {
    let best = null;
    const consider = (at, rank, run) => { if (at !== null && (!best || at < best.at || (at === best.at && rank < best.rank))) best = { at, rank, run }; };
    for (const a of air) consider(a.impactAt, 0, () => {
      air = air.filter((q) => q !== a);
      land(a);
      fight.endRecord(a.id);
    });
    for (const m of out) consider(m.beatAt, 1, () => beat(m, m.beatAt));
    const w = waveDue(now);
    consider(w, 2, () => wave(w));
    return best;
  }
  function due(now) {
    if (!fight.fighting) return null;
    const up = nextUp(now);
    return up ? up.at : null;
  }
  function step(now) {
    for (let n = 0; ; n++) {
      if (!fight.fighting) return;
      const up = nextUp(now);
      if (!up || up.at > now) return;
      if (n >= STEP_MAX) throw new Error(`minions: more than ${STEP_MAX} timers due by ${now}: one of them re-arms itself without moving on`);
      up.run();
    }
  }

  // ---- What the fight asks ----------------------------------------------------------
  const list = (now) => out.map((m) => shown(m, now));
  function circles(tMs) {
    return out.map((m) => {
      const x = xAt(m, tMs);
      return { id: m.id, x, y: fight.surface(x) - (flies ? kind.flyY : r), r };
    });
  }
  function down(id, now) {
    const i = out.findIndex((m) => m.id === id);
    if (i < 0) return null;
    const was = shown(out[i], now);
    stopDrill(out[i]);
    out.splice(i, 1);
    return was;
  }
  // The merge waits for every attack in flight to land and lets no minion
  // attack while it waits, so no bolt is in the air when it clears them; a
  // Driller may still be drilling (a merge with nothing to wait for begins
  // the moment it is called, between two beats), and its drilling ends here.
  // Were a bolt still in the air it would never land, so its record would go
  // too; the merge's wait makes that unreachable today.
  function clear() {
    for (const m of out) stopDrill(m);
    for (const a of air) fight.endRecord(a.id);
    out = [];
    air = [];
  }
  function hold() { held = true; }
  function spawn(x, now) {
    if (out.length >= MINIONS_MAX) throw new RangeError(`minions spawn: ${MINIONS_MAX} are out already`);
    return come(x, now).id;
  }

  return Object.freeze({ due, step, list, circles, down, clear, hold, spawn });
}
