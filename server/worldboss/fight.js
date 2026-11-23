// One World Boss arena's fight (Plan S task S5; spec 2.5, 2.18, 5.4, 5.5,
// 5.6; the plan's R12 and R21).
//
// An arena is one boss and up to 50 tanks on their two bands, on its own
// clock: a 3 s entrance, then 10:00 of fighting, then the end. This file
// keeps everything that happens in it: the states, the clock, the seats and
// their lanes, each player's reload, driving and fuel, a destroyed tank's
// respawn, idling out and the disconnect hold, and every shell from its fire
// to its arrival: where it lands, in what order, its crater or burst, the
// fires it lights, and its re-test when the boss moves (S6); what it does to
// the boss when it lands, the weak spot, volleys, each player's part of the
// bar and the final blow (S7); the crowd the boss is sized for, its health
// and size, and the mega merge (S8); and the boss's phases, with its attacks
// run by its own AI (attacks.js), which this fight owns and steps in time
// with everything else (S9); and its minions (attacks.js createMinions),
// stepped the same way, with the supply crates they leave (S10); and the
// end: the final blow or the escape, the score card, each player's own
// numbers, achievements and record, and the results rows (S11); and the
// restart snapshot, written every 5 s, and the same fight made again from it
// after a restart (S18: snapshot, and createFight's from). The protocol
// (protocol.js, S13) gives this fight its handles, and builds a joining
// player's snap and the ticks from what the fight shows of itself (the reads
// at the end of this file), so it keeps the newest craters and the last 8 s
// of events for them.
//
// Pure, like the rest of the fight code: it never reads a clock and never
// draws an unseeded number. Every call is given `now`, and the fight is a
// function of its seed, its inputs and the times it is given, so the live
// event, the developer test arenas and the tuning harness all run this same
// code, and a suite runs a ten-minute fight on a virtual clock in
// milliseconds. Whatever is due by `now` (a drive tick, a respawn, an idle
// player, an expired disconnect hold, the clock) runs first, in time order,
// before the input given with it; step(now) runs only that.
//
// createFight({ level, idx, seed, openAt, tuning, script, volumes, out, test, ev, from, mergeHold })
//   level    1-5; it names the boss and so the arena (wb-const's BOSSES);
//   idx      this arena's number in its event (1-6);
//   seed     every random draw of this arena comes from it (rng.js);
//   openAt   the moment the arena opens: the entrance runs from here;
//   tuning   server/worldboss/tuning.json, for the crowd and the boss (S8, S9);
//   script   the boss script module (public/wb/boss-script.js: createScript,
//            applyRecord, poseAt, weakSpotAt, stageOf, MOVES), whose pose
//            every shell is tested against;
//   volumes  its hit volumes (public/wb/hit-volumes.js HIT);
//   out(frame, to)    sends a frame, to one identity or (to null) to the arena;
//   test     a developer test arena (S14): it may be merged on request
//            (forceMerge) and writes no results;
//   ev       the event this arena belongs to (S14), or null (the tuning
//            harness, a suite): what the end needs from beyond the arena,
//            read when the fight ends:
//              id          the event's id (the results rows, the fold);
//              day         its Brisbane day, YYYY-MM-DD (the streak, R19);
//              playedDays  a Set of the days that had an ended or finishing
//                          event (R19);
//              recordOf(identity)  the identity's record as the event holds
//                          it, loaded when it first joined the event, or
//                          null (or undefined) when that load failed or has
//                          not come back (R15);
//              nextAt()    optional: the next boss's spawn (server ms) for
//                          the card, or null.
//   from     null for a new arena; after a restart (S18), {arena, at, now}:
//            this arena's entry of the event's snapshot (5.10), the moment
//            that snapshot was taken, and the moment the fight resumes.
//            The fight is then made again as it stood at `at` and goes on
//            from `now` (Restarts, below); seed, idx, the level and openAt
//            are the entry's own.
//   mergeHold  the tuning harness's alone (ruling C10-N35; spec 4.5): true
//            holds the merge, so the crowd never calls it and only
//            forceMerge does, at the harness's moment. Taken only with ev
//            null: an event's arena, a test arena too, throws.
//
// The event (event.js, S14) seats its players here and also tells the fight
// two things only it knows: the reload a player brings from another arena of
// the same event (join's lastFireAt: one reload per person per event, 5.6),
// and the seats it holds for a squad's members on their way (join's hold,
// and hold(); 5.5). It ends a developer's test arena early (end) and calls
// its forced merge (forceMerge), which the tuning harness also calls under
// its merge hold (mergeHold).
//
// Frames are the protocol's own ({type: 'wb', op, ...}, spec 5.9), whole as
// they go on the wire. A player-facing frame never carries an identity, a
// squad key or an account id: players are their two-character handles here,
// and a squad is a small number.

import { surfaceAt, simulateShot, LOADOUT_POOL, AIM_MIN, AIM_MAX, WEAPON_BY_ID, FIRE_TICK } from '../../public/game-core.js';
import { band, baseTerrain, digCrater, laneX, encodeDug, decodeDug } from '../../public/wb/arena-ground.js';
import {
  BOSSES, ENTRANCE_MS, CLOCK_MS, ESCAPE_MS, REPLAY_MS, FINALE_MS, COOLDOWN_MS, COOLDOWN_TOL_MS, ARENA_CAP, ARENAS_MAX,
  FUEL_MAX, FUEL_REFILL, FUEL_IDLE_MS, DRIVE_TICK_MS, DRIVE_STEP, TANK_HP,
  RESPAWN_MS, IDLE_MS, DISCONNECT_HOLD_MS, SPECIALS, SPECIAL_SHOTS, SPECIAL_EXCLUDED, WB_SKINS,
  PLAYBACK_HZ, HAZARDS_MAX, WEAK_MUL, VOLLEY_MUL, WB_FX, WB_FW, WB_H,
  TRANSITION_MS, MERGE_MS, MERGE_FILL_TO_MS, MERGE_MIN_LEFT_MS, MEGA_AT,
  CRATE_MS, CRATES_MAX, CRATE_PICK_R, LANES,
} from '../../public/wb/wb-const.js';
import { shotState, makeIntercept, bossCirclesAt, wellsAt, pointTime } from '../../public/wb/shot-state.js';
import { makeRng } from './rng.js';
import { pickSide, pickLanes, laneSafe } from './lanes.js';
import {
  splashToCircles, barPart, createVolleys, shareOf, killCredit, rankRows, shareBp, wholeSeconds,
  heldTheLine, newAchievements, resultRow, foldRecord, recordView,
} from './score.js';
import { createBossAI, createMinions } from './attacks.js';
import { newHandle } from './protocol.js';

// ---- Fixed rules ----------------------------------------------------------------
// R12: a respawn with no safe lane looks again every 500 ms, and after 5 s
// puts the tank in its own lane anyway, so a run of markers can hold a player
// out for a moment but never for long.
const RESPAWN_RETRY_MS = 500;
const RESPAWN_WAIT_MS = 5000;
// R21: one step runs every timer due by its `now`, in time order, but never
// more than this many. A timer that re-arms itself at the same moment would
// otherwise hang the whole server's event loop; it throws instead, the way
// the solo_hold suite's fake clock does, so the fault is found, not hidden.
const STEP_MAX = 10000;
// 4.2: a player counts as active with an accepted fire in the last 60 s.
const ACTIVE_MS = 60000;
// 4.2: the crowd the health follows comes down only once fewer have been
// fighting for 60 s in a row, and then by at most one step a minute, so a
// crowd cannot shrink the boss in a hurry for the last stretch.
const EASE_MS = 60000;
// 4.2: the boss's size by the most players ever active at once: S for 1-4,
// M from 5, L from 10. MEGA comes only through the merge.
const SIZE_M = 5;
const SIZE_L = 10;
const sizeFor = (n) => (n >= SIZE_L ? 'L' : n >= SIZE_M ? 'M' : 'S');
// R17: the merge waits for the boss's attacks landing within 2 s of the
// moment it is called; those landing later are cancelled.
const MERGE_WAIT_MS = 2000;
// 4.3 (ruling C10-N35): the mega bar is sized by the time left on the clock
// when the merge begins, HP_mega = M x k x HP_max with k = clamp((the clock
// left - 3:30) / 6:30, 0.25, 1), so the fight takes about 6:30 whenever the
// merge comes: a crowd of fifteen at the spawn (9:57 left) gets about 0.99
// of the whole mega bar, a merge with 6:00 left about 0.38, and 5:07.5 or
// less the floor, 0.25. Exported for the tuning harness. They are the server's
// rule alone (the mega frame carries HP_mega itself), so they live here
// rather than in wb-const.js, an input of every boss's hit volumes
// (tools/worldboss/hitshapes.mjs).
export const MEGA_K_LEFT_MS = 210000;
export const MEGA_K_SPAN_MS = 390000;
export const MEGA_K_MIN = 0.25;
const megaK = (left) => Math.min(1, Math.max(MEGA_K_MIN, (left - MEGA_K_LEFT_MS) / MEGA_K_SPAN_MS));
// 2.6: phase 2 once the boss's health is below 66% of its bar, phase 3 below
// 33%. A bar standing exactly on a tick has not crossed it yet.
const PHASE_2_BELOW = 0.66;
const PHASE_3_BELOW = 0.33;
const phaseFor = (ratio) => (ratio < PHASE_3_BELOW ? 3 : ratio < PHASE_2_BELOW ? 2 : 1);
// A snap carries the newest 32 craters dug, for their scorch and embers (5.9,
// 6.4); the ground itself goes as the dug stretches.
const CRATERS_KEPT = 32;
// A snap carries the arena's recent events, the last 8 s, the span the arena
// art draws them over (6.4). PROPOSAL (plan S): the spec names "recent
// events" and not their shape or a cap. Each is [k, x, y, at] in world units
// and server ms, with the damage taken as a fifth entry on an impact (the art's
// power is min(2, damage / 25)); k is 'impact' (a shell that dug a crater or
// burst), 'weak', 'volley' or 'minion' (one downed). The boss's own attacks
// are not repeated: a client has their records in the snap's boss script.
// At most 128 are kept, the newest, so a storm of split shells cannot grow a
// snap past its size.
const RECENT_MS = 8000;
const RECENT_MAX = 128;
// fire's `a` is the angle in tenths of a degree, an integer (5.9), over the
// game's whole aim range.
const AIM_LO = AIM_MIN * 10;
const AIM_HI = AIM_MAX * 10;
// The weapons a World Boss fire may name: the Cannon, unlimited, and the
// Armoury pool without the Earthworks wall and the Teleport (2.5). Anything
// else (the Nuke, the Railgun, a boss's own weapon, a made-up id) is bad
// input, never a weapon with no shots left.
const SPECIAL_IDS = new Set(LOADOUT_POOL.filter((w) => !SPECIAL_EXCLUDED.includes(w)));
const FIRE_WEAPONS = new Set(['cannon', ...SPECIAL_IDS]);
const LEAVE_WHY = new Set(['leave', 'idle', 'gone', 'identity', 'moved']);
// 4.1: the game's splash reaches 1.56 times a weapon's damage radius, as
// game-core's DMG_REACH does for tanks in every mode (it is not exported, so
// it is written here; the spec pins the value).
const SPLASH_REACH = 1.56;
// Damage to the boss is settled to a tenth of a point, as the room engine
// keeps a tank's health: a whole weapon's damage, doubled or with a volley's
// quarter, is already a multiple of a tenth, so only a splash is rounded.
const tenth = (v) => Math.round(v * 10) / 10;

// The boss of a level. A level that names no boss is a bug in the caller.
function bossOf(level) {
  const id = Object.keys(BOSSES).find((b) => BOSSES[b].level === level);
  if (!id) throw new RangeError(`createFight: level is 1-5, not ${String(level)}`);
  return id;
}

// What the crowd rules read from the tuning for one level (4.2, 4.3): H, the
// health per player-equivalent; the crowd factor s at each node of sNodes;
// M, the mega form's bar as a multiple of the normal maximum; and F, the
// floor under it. The nodes start at 1 (the crowd the health follows is
// never below one player) and rise. A tuning without all of these for the
// level is a wiring fault, found when the arena is made rather than at the
// first change of the crowd.
function crowdTuning(tuning, level) {
  const row = (k) => (tuning && Array.isArray(tuning[k]) ? tuning[k][level - 1] : undefined);
  const pos = (v) => Number.isFinite(v) && v > 0;
  const nodes = tuning ? tuning.sNodes : undefined;
  const s = row('s');
  const H = row('H'), M = row('M'), F = row('F');
  const nodesOk = Array.isArray(nodes) && nodes.length > 0 && nodes[0] === 1 && nodes.every((n, i) => Number.isFinite(n) && (i === 0 || n > nodes[i - 1]));
  if (!(pos(H) && pos(M) && pos(F) && nodesOk && Array.isArray(s) && s.length === nodes.length && s.every(pos))) {
    throw new TypeError(`createFight: tuning is server/worldboss/tuning.json, with H, sNodes (from 1, rising), s, M and F for level ${level}`);
  }
  return { H, nodes, s, M, F };
}

// The crowd factor s(n) (4.2): the node's own value at a node, a straight
// line between two nodes, and the last node's value past the last (an arena
// seats 50, the last node, so that is a guard, not a rule).
function crowdFactor(ct, n) {
  const { nodes, s } = ct;
  const last = nodes.length - 1;
  if (n >= nodes[last]) return s[last];
  let i = 0;
  while (nodes[i + 1] <= n) i++;
  if (n === nodes[i]) return s[i];
  return s[i] + ((s[i + 1] - s[i]) * (n - nodes[i])) / (nodes[i + 1] - nodes[i]);
}

// A band's stretches a tank can drive along, [from, to] in world x, ends
// included: the band cut at each of its gaps (Skyline's roof gaps). A tank
// stays on the stretch it stands on; it never crosses a gap (5.4, 5.6).
function stretchesOf(b) {
  const gaps = [...b.gaps].sort((p, q) => p[0] - q[0]);
  const out = [];
  let from = b.x0;
  for (const [g0, g1] of gaps) { out.push([from, g0]); from = g1; }
  out.push([from, b.x1]);
  return out;
}

// A player's specials: the first three eligible weapons of their rack, two
// shots each (2.5). The event checks the rack before it gets here (S14); this
// keeps only weapons the fight knows, so a bad rack can never become a weapon
// with unlimited or negative shots.
function rackAmmo(rack) {
  const ammo = {};
  if (!Array.isArray(rack)) return ammo;
  for (const w of rack) {
    if (Object.keys(ammo).length >= SPECIALS) break;
    if (SPECIAL_IDS.has(w) && !Object.prototype.hasOwnProperty.call(ammo, w)) ammo[w] = SPECIAL_SHOTS;
  }
  return ammo;
}

// Two contacts settle alike when they are the same kind and, on the boss, the
// same part and weak flag, or, on a minion, the same minion. Either may be
// null (no contact).
function sameContact(a, b) {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  return a.kind === 'boss' ? a.part === b.part && a.weak === b.weak : a.id === b.id;
}

// ---- What a restart snapshot holds of a player (5.10; S18) ----------------------
// A player's running totals as a snapshot entry keeps them, checked field by
// field, or null for anything that is not what this file writes: a seat the
// restore cannot trust is left out, rather than the whole arena.
const COUNTS = ['shots', 'hits', 'weak', 'volleys', 'minions', 'deaths'];
function totalsFrom(x) {
  if (!x || typeof x !== 'object') return null;
  const amount = (v) => Number.isFinite(v) && v >= 0;
  if (!amount(x.damage) || !amount(x.parts) || !amount(x.secondsIn) || !Number.isFinite(x.joinedAt)) return null;
  if (!COUNTS.every((k) => Number.isInteger(x[k]) && x[k] >= 0)) return null;
  if (x.firstShotAt !== null && !Number.isFinite(x.firstShotAt)) return null;
  const out = { damage: x.damage, parts: x.parts };
  for (const k of COUNTS) out[k] = x[k];
  out.joinedAt = x.joinedAt;
  out.firstShotAt = x.firstShotAt;
  out.secondsIn = x.secondsIn;
  return out;
}
// A player's specials as a snapshot keeps them: weapons of the pool with 0-2
// shots, at most three; anything else comes back as none, never as a weapon
// with shots it never had.
function ammoFrom(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  const keys = Object.keys(x);
  if (keys.length > SPECIALS) return {};
  const out = {};
  for (const w of keys) {
    if (!SPECIAL_IDS.has(w) || !Number.isInteger(x[w]) || x[w] < 0 || x[w] > SPECIAL_SHOTS) return {};
    out[w] = x[w];
  }
  return out;
}

// The time an arena of a snapshot had left on its clock at the snapshot's
// moment (5.10): all 10:00 in its entrance, held still through a merge's
// pause, else to its end. The fight comes back with exactly this much (the
// restore, in createFight), and the runtime tells players the end it will
// have while it waits to resume (S18).
export function snapshotClockLeft(e, at) {
  if (e.state === 'open') return CLOCK_MS;
  const until = e.state === 'merging' && e.boss ? e.boss.megaAt + MERGE_MS : at;
  return Math.max(0, Math.min(CLOCK_MS, e.endsAt - until));
}

export function createFight({ level, idx, seed, openAt, tuning, script, volumes, out, test = false, ev = null, from = null, log = null, mergeHold = false }) {
  const bossId = bossOf(level);
  const arena = BOSSES[bossId].arena;
  if (!Number.isInteger(idx) || idx < 1) throw new RangeError(`createFight: idx is 1 or more, not ${String(idx)}`);
  if (!Number.isFinite(openAt)) throw new RangeError(`createFight: openAt must be a time in milliseconds, not ${String(openAt)}`);
  if (typeof out !== 'function') throw new TypeError('createFight: out(frame, to) is required');
  // The event is checked now, not at the end: a fault found when the last
  // shell lands would leave fifty players without their card.
  if (ev !== null) {
    if (typeof ev !== 'object') throw new TypeError('createFight: ev is the event ({id, day, playedDays, recordOf, nextAt?}) or null');
    if (!(Number.isSafeInteger(ev.id) && ev.id > 0)) throw new RangeError(`createFight: ev.id is the event's id, a whole number above 0, not ${String(ev.id)}`);
    if (typeof ev.day !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(ev.day)) throw new RangeError(`createFight: ev.day is the event's Brisbane day, YYYY-MM-DD, not ${String(ev.day)}`);
    if (!(ev.playedDays instanceof Set)) throw new TypeError('createFight: ev.playedDays is a Set of the days that had an ended or finishing event');
    if (typeof ev.recordOf !== 'function') throw new TypeError('createFight: ev.recordOf(identity) is required');
    if (ev.nextAt != null && typeof ev.nextAt !== 'function') throw new TypeError('createFight: ev.nextAt is a function, or absent');
    // An event's arena writes results rows, whose arena column is 1-6 (7.2).
    if (!test && idx > ARENAS_MAX) throw new RangeError(`createFight: an event's arena is 1-${ARENAS_MAX}, not ${idx}`);
  }
  // The merge hold is the tuning harness's (ruling C10-N35): no arena of an
  // event, a test arena included, may hold its merge.
  if (typeof mergeHold !== 'boolean') throw new TypeError(`createFight: mergeHold is true or false, not ${String(mergeHold)}`);
  if (mergeHold && ev !== null) throw new Error('createFight: mergeHold is the tuning harness\'s alone (ev null); an event\'s arena, a test arena too, merges through its crowd (ruling C10-N35)');
  // A fight with no boss script, or no hit volumes for its boss, could not
  // tell a hit from a miss; that is a wiring fault, not a fight.
  if (!script || !['createScript', 'applyRecord', 'poseAt', 'weakSpotAt', 'stageOf'].every((f) => typeof script[f] === 'function') || !script.MOVES) {
    throw new TypeError('createFight: script is the boss script module (createScript, applyRecord, poseAt, weakSpotAt, stageOf, MOVES)');
  }
  if (!volumes || !volumes[bossId]) throw new TypeError(`createFight: volumes are the hit volumes, with the ${bossId}'s`);
  const rng = makeRng(seed);                 // throws on a seed that is not a safe whole number
  const handleRng = rng.fork('handles');

  // ---- The clock (2.6, 5.5) ------------------------------------------------------
  // The arena opens with its 3 s entrance, then its own 10:00 clock runs.
  // pausedMs is every pause so far: the merge pauses it, for its 6 s, the
  // moment it begins, so endsAt moves out by 6 s then (and the clock shows
  // the same time all through the pause: clockLeftAt); and a restart pauses
  // it for as long as the fight was down (5.10), which downMs keeps apart,
  // since the merge's own pause is read from the merge.
  const startAt = openAt + ENTRANCE_MS;
  let pausedMs = 0;
  let downMs = 0;
  const endsAt = () => startAt + CLOCK_MS + pausedMs;
  let state = 'open';
  let closeAt = null;        // when 'ending' turns 'closed'
  let t = openAt;            // the fight's own time: everything due by it has run

  // What the boss script reads (Shared shapes: FightRecords). Phases, sizes,
  // attacks and the merge are recorded by the tasks that make them (S8, S9).
  // A minion's attack record is among the attacks only while it is under
  // way, and the server's boss script never gets it (S10: the minions'
  // section, below).
  const rec = { seed, openAt, startAt, size: [], phases: [], attacks: [], megaAt: null, end: null, stages: [], gen: 0 };

  // The boss's pose comes from the boss script, a pure function of time and
  // the records the fight gives it (5.8): every client builds its own from the
  // same records and asks it the same questions, so the server and the
  // clients see the boss in the same place at the same moment. `view` is the
  // script as the shot test reads it (shot-state.js).
  const bossScript = script.createScript({ bossId, seed, openAt });
  const view = Object.freeze({ bossId, s: bossScript, poseAt: script.poseAt, weakSpotAt: script.weakSpotAt, HIT: volumes });

  // THE GUARD ON THE BOSS'S GEOMETRY (rulings C10-N3, C10-N13 section 6
  // S23 (2)). The hit volumes cover every pose key the generator reached and
  // enumerated, and the boss script reads each record's own fields, but a
  // pose nobody reached, a bone frame that comes out missing or not finite,
  // or a record the script reads without checking (the Scorpion's laser and
  // beams read their first marker) throws from deep inside one shot's test.
  // Unguarded, that throw leaves the fire, the re-test or the beat it was
  // in, and an arena whose every beat throws is stalled for its fifty
  // players. So each place the fight asks the boss's geometry is guarded:
  // the shot test (simulate and stale) answers a throw as a point that
  // missed the boss, and still asks the minions and the roof's gaps; a
  // splash measured on a throw touches no part; a fire or cloud is not
  // under a boss whose pose throws. The cost when this is wrong is one shot
  // that misses on a pose nobody tested, not a server that falls over. Each
  // distinct fault is logged once per fight (the first 32), so a pose that
  // throws for a whole attack is one line, not one per point.
  const MISS_POSE = Object.freeze({ hidden: true });
  const missView = Object.freeze({ ...view, poseAt: () => MISS_POSE });
  const said = new Set();
  const say = typeof log === 'function' ? log : (line) => console.error(line);
  function geometryFault(where, e) {
    const why = String(e && e.message ? e.message : e).slice(0, 240);
    if (said.has(why) || said.size >= 32) return;
    said.add(why);
    try { say(`[wb] fight ${bossId} ${idx}: ${where} threw (${why}); the boss is missed there`); } catch { /* the log is never the second fault */ }
  }
  // The interceptor `ask`, answering a throw as a point that missed the boss
  // (makeMiss builds the same interceptor over missView, once, on the first
  // throw, so a shot that never throws builds nothing extra).
  function guardAsk(ask, makeMiss) {
    let miss = null;
    return (x, y, i, p) => {
      try { return ask(x, y, i, p); } catch (e) {
        geometryFault('the shot test', e);
        if (!miss) miss = makeMiss();
        return miss(x, y, i, p);
      }
    };
  }

  // ---- The boss's health (4.2, 4.6, 4.7) ------------------------------------------
  // base(n) = H[L] x n x s[L](n) is the bar for a crowd of n. The bar starts
  // full at base(1): before anyone has fired, the crowd the health follows is
  // one player (n_scale is never below 1). The crowd moves the maximum
  // (regather, below), always keeping the bar's percentage. The volley
  // tracker keeps this arena's weak-spot hits of the last second. The tally
  // is the arena's own count of volleys made, weak hits landed and minions
  // downed (S10), for the snapshot and the card. finalBlow is set once, when
  // the health is gone.
  const ct = crowdTuning(tuning, level);
  const base = (n) => ct.H * n * crowdFactor(ct, n);
  const boss = { max: base(1), hp: 0 };
  boss.hp = boss.max;
  // The damage stage the boss is drawn at, from its own stageOf of the bar's
  // percentage (ruling C10-N13 A1): the full bar's until a stage record
  // (checkStage, below) says otherwise.
  let stageNow = script.stageOf(bossId, 1);
  const volleys = createVolleys();
  const tally = { volleys: 0, minions: 0, weak: 0 };
  let finalBlow = null;
  // The boss's phase, 1 to 3 (Phases, below), and when the next one starts
  // while a transition is still playing (null when none waits).
  let phase = 1;
  let phaseDue = null;

  // The ground tanks stand on: this arena's own copy of the untouched
  // heightmap, which arriving shells dig (dig, below). The floor never
  // changes, so the shared one is read as it is.
  const terrain = Int16Array.from(baseTerrain(arena).terrain);
  const guard = baseTerrain(arena).guard;
  const BANDS = { [-1]: band(arena, -1), [1]: band(arena, 1) };
  const STRETCHES = { [-1]: stretchesOf(BANDS[-1]), [1]: stretchesOf(BANDS[1]) };

  const seats = new Map();      // identity -> seat, in the order they sat down
  const left = new Map();       // identity -> what the fight keeps of a player who left
  const handles = new Set();    // every handle given out in this arena, kept or gone
  const squadNos = new Map();   // squad key -> its number in this arena
  const owners = new Map();     // handle -> identity, for whoever a volley's bonus is credited to

  // ---- Handles and squad numbers (5.9) -------------------------------------------
  // A handle is random and never given twice in one arena, even after its
  // player leaves: a report or a block names a player by it until 30 minutes
  // after the end (S14), so it must mean one person for the arena's whole
  // life. The protocol gives them (protocol.js newHandle), from this arena's
  // own handle stream, into `handles`. A player who comes back gets their own
  // handle again.
  //
  // A squad is shown as a small number, in order of first appearance, never
  // its code: a squad code lets anyone join that squad, and a stranger in a
  // public fight must never learn it (5.9).
  function squadNo(key) {
    if (key == null) return null;
    if (!squadNos.has(key)) squadNos.set(key, squadNos.size + 1);
    return squadNos.get(key);
  }

  // ---- Is a lane safe right now (5.5, R7) -----------------------------------------
  // The live markers are those of every attack still to land, shown or not; a
  // second record with the same id replaces the first (R8), and a cancelled
  // attack (R17) lays nothing. The minions are every one out now, where it is
  // (S10). The tanks are the other living tanks on that side, each with its
  // own lane, so lanes.js can tell a tank at home from one that drove there.
  function liveMarkers() {
    const byId = new Map();
    for (const a of rec.attacks) byId.set(a.id, a);
    const marks = [];
    for (const a of byId.values()) if (!a.cancel && a.impactAt > t) marks.push(...a.markers);
    return marks;
  }
  function safeLane(side, n, except) {
    const tanks = [];
    for (const s of seats.values()) if (s !== except && s.alive && s.side === side) tanks.push({ h: s.h, x: s.x, lane: s.lane });
    return laneSafe({ arena, side, n, markers: liveMarkers(), minions: minions.list(t), tanks });
  }
  function seatedLanes(side) {
    const taken = new Set();
    for (const s of seats.values()) if (s.side === side) taken.add(s.lane);
    return taken;
  }
  // The lanes on a side no one may sit down in: every seat's, and every lane
  // kept for a squad (below) but the joining player's own squad's, which are
  // kept for its members. A respawn names no squad, so a tank never comes
  // back in a lane kept for a squad mate on the way.
  function lanesTaken(side, squad = null) {
    const taken = seatedLanes(side);
    for (const [key, k] of kept) if (k.side === side && key !== squad) for (const n of k.lanes) taken.add(n);
    return taken;
  }

  // ---- Held squad seats (5.5; S14) -------------------------------------------------
  // When a squad's first member joins, the event holds a seat in this arena
  // for each other member who is online and not yet in, for at most 3
  // minutes, and lets one go the moment its member goes offline; the event
  // keeps that count and its clock (event.js). Here a held seat is a lane
  // kept beside the squad. The first member takes the lane nearest the boss
  // of a block of neighbouring free lanes, one for each member present or
  // held, and the rest of the block beside them is kept, so a member who
  // comes later stands beside the squad, not wherever a stranger left room.
  // A kept lane is no one else's: it is taken for every other player's seat
  // and for a respawn, and it counts on its squad's side when a joining
  // player's side is chosen (lanes.js pickSide). The squad's own members may
  // sit in one.
  // The event says how many seats it holds for the squad with every join of
  // one of its members (join's hold) and whenever that changes (hold); the
  // lanes kept follow: fewer lets the lane farthest from the squad go first,
  // and more (a member who came without a held seat took a kept lane) keeps
  // a free lane beside the squad again. A side with no free lane left keeps
  // fewer, and the event holds only as many seats as there are lanes kept.
  const kept = new Map();       // squad key -> { side, lanes: [lane numbers, ascending] }

  // The squad's seated members' lanes on its kept side.
  function squadLanes(key, side) {
    const lanes = [];
    for (const s of seats.values()) if (s.squad === key && s.side === side) lanes.push(s.lane);
    return lanes;
  }
  // Keep n lanes for squad `key` (n of 0 lets them all go), on the side of
  // its members here. Answers how many are kept.
  function keep(key, n) {
    let k = kept.get(key);
    if (!k) {
      if (!(n > 0)) return 0;
      let at = null;
      for (const s of seats.values()) if (s.squad === key) { at = s.side; break; }
      if (at === null) return 0;     // nobody of the squad here: no side to keep lanes on
      k = { side: at, lanes: [] };
      kept.set(key, k);
    }
    // A kept lane a member has just sat down in is theirs now.
    const occupied = seatedLanes(k.side);
    k.lanes = k.lanes.filter((m) => !occupied.has(m));
    while (k.lanes.length > n) {
      const mine = squadLanes(key, k.side);
      let worst = 0, far = -1;
      k.lanes.forEach((m, i) => {
        const gap = mine.length ? Math.min(...mine.map((x) => Math.abs(x - m))) : m;
        if (gap > far || (gap === far && m > k.lanes[worst])) { worst = i; far = gap; }
      });
      k.lanes.splice(worst, 1);
    }
    while (k.lanes.length < n) {
      // pickLanes never gives one of `near` itself: the next lane goes beside
      // the squad and the lanes it already keeps, so a first member's lanes
      // are the rest of the block they took the lane nearest the boss of.
      // Nobody stands in a kept lane until a member does, so safety does not
      // come into it.
      const group = [...squadLanes(key, k.side), ...k.lanes];
      const pick = pickLanes({ arena, side: k.side, taken: lanesTaken(k.side, key), count: 1, near: group.length ? group : null, safe: () => true });
      if (!pick) break;
      k.lanes.push(pick[0]);
    }
    k.lanes.sort((a, b) => a - b);
    if (!k.lanes.length) kept.delete(key);
    return k.lanes.length;
  }

  // ---- Fuel (2.5, 5.6) ------------------------------------------------------------
  // A full tank drives 4,500 units, one fuel a unit. Once the drive has been
  // let go for 800 ms, fuel comes back at 900 a second. While the drive is
  // held, fuel only goes down, a tick at a time. The refill is worked out from
  // where it started (fuelBase at releasedAt), never added up step by step, so
  // however often the fight is stepped the tank holds exactly the same fuel.
  function settleFuel(s) {
    if (s.d !== 0) return;
    const since = t - s.releasedAt - FUEL_IDLE_MS;
    s.fuel = since > 0 ? Math.min(FUEL_MAX, s.fuelBase + (since * FUEL_REFILL) / 1000) : s.fuelBase;
  }
  function release(s) {
    s.d = 0;
    s.nextDriveAt = null;
    s.fuelBase = s.fuel;
    s.releasedAt = t;
  }
  function setDrive(s, d) {
    if (d === s.d) return;
    settleFuel(s);
    if (d === 0) { release(s); return; }
    // A tick that is already running keeps its beat when the direction flips;
    // a tank standing still (or stopped at an end, out of fuel) starts again a
    // tick from now.
    if (s.d === 0 || s.nextDriveAt === null) s.nextDriveAt = t + DRIVE_TICK_MS;
    s.d = d;
  }

  // ---- Driving (5.6) ---------------------------------------------------------------
  // The game's own drive: 60 units every 45 ms tick along the tank's stretch
  // of band, on its ground. A tank stops at the end of its stretch (the band's
  // ends, the boss's stage, a roof gap) and when its fuel runs out; then it
  // waits for its player to drive again, rather than ticking on the spot. A
  // stunned tank (EMP Pulse, S9) keeps its drive held but does not move until
  // the stun ends, so letting go during a stun is never lost; its next tick is
  // the first one on its beat after the stun. A tank that comes within reach
  // of a supply crate takes it (S10).
  function stretchOf(side, x) {
    let best = null, gap = Infinity;
    for (const r of STRETCHES[side]) {
      if (x >= r[0] && x <= r[1]) return r;
      const d = Math.min(Math.abs(x - r[0]), Math.abs(x - r[1]));
      if (d < gap) { best = r; gap = d; }
    }
    // Lanes and driving keep every tank on a stretch. Were one ever off them
    // all, it could drive only back toward the nearest one.
    return best;
  }
  function driveTick(s) {
    if (s.d === 0 || !s.alive) { s.nextDriveAt = null; return; }
    if (t < s.stunUntil) { s.nextDriveAt = t + DRIVE_TICK_MS * Math.ceil((s.stunUntil - t) / DRIVE_TICK_MS); return; }
    const [a, b] = stretchOf(s.side, s.x);
    const room = s.d > 0 ? b - s.x : s.x - a;
    const len = Math.min(DRIVE_STEP, Math.floor(s.fuel), room);
    if (!(len > 0)) { s.nextDriveAt = null; return; }
    s.x += s.d * len;
    s.y = surfaceAt(terrain, s.x);
    s.fuel -= len;
    s.nextDriveAt = t + DRIVE_TICK_MS;
    pickUp(s);
  }

  // ---- The reload (5.6, answer 21) --------------------------------------------------
  // cdUntil is when the next fire will be taken, which the client's ring runs
  // to (6.14); 0 before a player's first shot.
  const cdUntil = (s) => (s.lastFireAt === null ? 0 : s.lastFireAt + COOLDOWN_MS);
  // The later of two reloads' last fires, either of which may be none (null).
  const laterOf = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

  // A player's own state, private: their specials, reload, fuel and stun, and
  // their health when it has just changed.
  function you(s, more) {
    settleFuel(s);
    return { type: 'wb', op: 'you', ammo: { ...s.ammo }, cdUntil: cdUntil(s), fuel: Math.floor(s.fuel), stun: s.stunUntil > t ? s.stunUntil : 0, ...more };
  }

  // ---- Seats (5.5, 5.6) --------------------------------------------------------------
  // Where a joining player sits. A player coming back takes their own lane
  // again while it is free (2.18). Otherwise the side is their squad's while
  // it has a free lane, else the side with fewer players (left on a tie); the
  // lane is the free lane nearest the boss, or for a squad mate the free lane
  // beside the squad (lanes.js). A lane under a marker, near a minion or with a
  // tank parked on it is passed over for now.
  //
  // Held squad seats (S14) count on their squad's side, and their kept lanes
  // are no one else's (Held squad seats, above). A squad member with lanes kept for
  // the squad stands on its side, in the kept lane beside the squad (with none
  // of the squad seated here now, the kept lane nearest the boss). The
  // squad's first member, with `hold` seats held for the members on their
  // way, takes the lane nearest the boss of a block of 1 + hold neighbouring
  // free lanes (lanes.js: the free lanes nearest each other when no such
  // block is free), and the lanes beside them are kept (keep); a side with
  // fewer free lanes than that gives a smaller block. Answers {side, lane},
  // or null.
  function placeFor(squad, back, hold) {
    // A player kept from before a restart (restore, below) has no lane of
    // their own to come back to: the snapshot keeps none for them.
    if (back && back.side != null && !lanesTaken(back.side, squad).has(back.lane)) return { side: back.side, lane: back.lane };
    let squadSide = null;
    const mates = [];
    if (squad != null) {
      for (const s of seats.values()) {
        if (s.squad !== squad) continue;
        if (squadSide === null) squadSide = s.side;     // the side its first member sat on
        mates.push(s);
      }
    }
    // With none of the squad seated here, the side its lanes are kept on is
    // the squad's. Its own kept lanes are not counted against it: they are
    // free to this player, so the squad's side always has room for them
    // while one is kept.
    const own = squad != null ? kept.get(squad) || null : null;
    if (squadSide === null && own) squadSide = own.side;
    const count = { [-1]: 0, [1]: 0 };
    for (const s of seats.values()) count[s.side]++;
    const held = { [-1]: 0, [1]: 0 };
    for (const [key, k] of kept) if (key !== squad) held[k.side] += k.lanes.length;
    const side = pickSide({ seated: [count[-1], count[1]], held: [held[-1], held[1]], squadSide });
    const safe = (sd, n) => safeLane(sd, n, null);
    const near = mates.filter((s) => s.side === side).map((s) => s.lane);
    if (near.length) {
      const lanes = pickLanes({ arena, side, taken: lanesTaken(side, squad), count: 1, near, safe });
      return lanes ? { side, lane: lanes[0] } : null;
    }
    if (own && own.side === side) {
      const others = [];
      for (let n = 1; n <= LANES; n++) if (!own.lanes.includes(n)) others.push(n);
      const lanes = pickLanes({ arena, side, taken: others, count: 1, safe });
      return lanes ? { side, lane: lanes[0] } : null;
    }
    const first = squad != null && mates.length === 0 && hold > 0;
    for (let c = first ? 1 + hold : 1; c >= 1; c--) {
      const lanes = pickLanes({ arena, side, taken: lanesTaken(side, squad), count: c, safe });
      if (lanes) return { side, lane: lanes[0] };
    }
    return null;
  }

  // The tank a player sits down in. A new player's is whole. A player coming
  // back finds theirs as they left it, so leaving and joining again is never
  // a way to skip a respawn, mend a tank, fill it up or shake off a stun: a
  // tank still waiting out its 10 s comes back destroyed on the same timer,
  // its 5 s fallback still counted from when it was destroyed (R12); a living
  // one keeps its health and its stun, and its fuel refills from when its
  // drive was let go, as if it had stood parked. Only a tank whose respawn
  // fell due while its player was away comes back whole, as that respawn
  // would have left it.
  function tankFor(back) {
    if (back && (back.alive || back.respawnAt > t)) {
      const { hp, alive, diedAt, respawnAt, fuelBase, releasedAt, stunUntil } = back;
      return { hp, alive, diedAt, respawnAt, fuelBase, releasedAt, stunUntil };
    }
    return { hp: TANK_HP, alive: true, diedAt: null, respawnAt: null, fuelBase: FUEL_MAX, releasedAt: t, stunUntil: 0 };
  }

  function seatUp(p, back, side, lane, h) {
    const x = laneX(arena, side, lane);
    const tank = tankFor(back);
    const s = {
      id: p.id, h, name: p.name == null ? null : p.name, skin: WB_SKINS.includes(p.skin) ? p.skin : 'olive',
      squad: p.squad == null ? null : p.squad, sq: squadNo(p.squad), bot: !!p.bot,
      side, lane, x, y: surfaceAt(terrain, x), facing: -side, aim: 450,
      hp: tank.hp, alive: tank.alive, diedAt: tank.diedAt, respawnAt: tank.respawnAt,
      fuel: tank.fuelBase, fuelBase: tank.fuelBase, releasedAt: tank.releasedAt, d: 0, nextDriveAt: null, stunUntil: tank.stunUntil,
      // A player who left and came back keeps their specials as they were,
      // their reload and their numbers (2.18), so leaving is never a way to
      // refill a rack or skip a reload. The reload is the person's for the
      // whole event (5.6), so a player who comes from another of its arenas
      // brings the reload they had there (join's lastFireAt), and moving
      // arena is not a way to skip one either: the later of the two holds.
      // One who left before a restart, which keeps no specials for them, is
      // given their rack's (restore, below).
      ammo: back && !back.restored ? { ...back.ammo } : rackAmmo(p.rack),
      lastFireAt: laterOf(back ? back.lastFireAt : null, p.lastFireAt == null ? null : p.lastFireAt),
      firedAt: back ? back.firedAt : null,
      lastInputAt: t, connected: true, discAt: null, seatedAt: t,
      totals: back ? back.totals : {
        damage: 0, parts: 0, shots: 0, hits: 0, weak: 0, volleys: 0, minions: 0, deaths: 0,
        joinedAt: t, firstShotAt: null, secondsIn: 0,
      },
    };
    settleFuel(s);
    seats.set(s.id, s);
    left.delete(s.id);
    owners.set(h, s.id);
    return s;
  }

  // A seat goes: its player left, idled out, stayed away past the hold, or
  // their socket changed identity or moved (S14). Their numbers stay in the
  // left list for the card (S11) and for their coming back, and so does their
  // tank as it stands (tankFor): a drive still held is let go here, so its
  // fuel refills from the moment the seat went. The arena is told who went;
  // only the leaver is told why. A seat that goes may take an active player
  // out of the crowd.
  function unseat(s, why) {
    s.totals.secondsIn += (t - s.seatedAt) / 1000;
    seats.delete(s.id);
    const held = s.d !== 0;
    left.set(s.id, {
      id: s.id, h: s.h, name: s.name, skin: s.skin, squad: s.squad, side: s.side, lane: s.lane, bot: s.bot,
      totals: s.totals, lastFireAt: s.lastFireAt, firedAt: s.firedAt, ammo: s.ammo,
      hp: s.hp, alive: s.alive, diedAt: s.diedAt, respawnAt: s.respawnAt, stunUntil: s.stunUntil,
      fuelBase: held ? s.fuel : s.fuelBase, releasedAt: held ? t : s.releasedAt,
    });
    out({ type: 'wb', op: 'left', h: s.h }, null);
    out({ type: 'wb', op: 'left', h: s.h, why }, s.id);
    regather();
  }

  // ---- Destroyed and back (5.5, 5.6, R12) ----------------------------------------------
  function destroy(s) {
    s.hp = 0;
    s.alive = false;
    s.diedAt = t;
    s.respawnAt = t + RESPAWN_MS;
    settleFuel(s);
    release(s);
    s.totals.deaths++;
    out(you(s, { hp: 0, alive: false, respawnAt: s.respawnAt }), s.id);
  }

  // 10 s after it was destroyed, a tank comes back on its own side: in its own
  // lane when that is safe, else in the safe free lane nearest it. pickLanes
  // gives an unsafe lane when no free lane is safe (a join is never refused
  // for a marker), so the lane it gives is tested again here: with none safe
  // the tank waits and looks again every 500 ms, and 5 s on it comes back in
  // its own lane whatever is there. The lane stays the seat's own wherever
  // the tank comes back; the respawn frame names the lane it stands at. A
  // tank that comes back within reach of a supply crate takes it (S10).
  function respawn(s) {
    let lane = null;
    if (safeLane(s.side, s.lane, s)) lane = s.lane;
    else {
      const safe = (sd, n) => safeLane(sd, n, s);
      const pick = pickLanes({ arena, side: s.side, taken: lanesTaken(s.side), count: 1, near: [s.lane], safe });
      if (pick && safe(s.side, pick[0])) lane = pick[0];
      else if (t - s.diedAt - RESPAWN_MS >= RESPAWN_WAIT_MS) lane = s.lane;
    }
    if (lane === null) { s.respawnAt = t + RESPAWN_RETRY_MS; return; }
    s.x = laneX(arena, s.side, lane);
    s.y = surfaceAt(terrain, s.x);
    s.facing = -s.side;
    s.hp = TANK_HP;
    s.alive = true;
    s.diedAt = null;
    s.respawnAt = null;
    s.stunUntil = 0;
    s.fuel = FUEL_MAX;
    release(s);
    out({ type: 'wb', op: 'respawn', h: s.h, x: s.x, lane }, null);
    out(you(s, { hp: s.hp, alive: true }), s.id);
    pickUp(s);
  }

  // ---- Shells (5.7) -------------------------------------------------------------------
  // A shell is flown once, the moment it is fired, by game-core's own
  // simulateShot with the state shot-state.js builds: over a scratch copy of
  // the arena's ground as it is at that moment, through the boss as the
  // script poses it at each point's own time (t0 + i / 115 s), with the
  // arena's gravity and any Black Sun wells. Every client flies it the same
  // way from the shot frame. Nothing is settled then: each projectile is
  // queued to arrive when every client shows its last point, t0 + (its
  // offset + its end index) / 115 s to the millisecond, and only then does it
  // land: its crater dug on the real ground, its burst, its fire, its impact
  // frame. So shells land in the order they arrive, not the order they were
  // fired; a shell fired before another lands flies over the ground without
  // that crater, on every screen alike; and a hit that a re-test cancels
  // never digs or damages anything.
  //
  // A shot in flight is {id, by (the firer's identity), h, w, a, p, f, firer
  // {x, y, facing}, t0, wells, digs (the craters dug before it was fired),
  // gen, proj}, and each of its projectiles {offset, path, end, endIndex,
  // det, blast, contact, at, arrived, dropped}: its path and end as
  // simulateShot gave them, what the interceptor stopped it on (null for
  // nothing), and its arrival time.
  let shotSeq = 0;
  const shots = new Map();      // shot id -> shot, in firing order
  const arrivals = [];          // {at, id, k}: every projectile still to land

  // The minions' hit circles at a moment of a shell's flight, where each
  // will be as it is moving now (attacks.js createMinions, circles).
  const minionsAt = (tMs) => minions.circles(tMs);

  // R18: arrivals in the same millisecond settle in order of shot id, then
  // of projectile index. The queue is kept in that order, so its head is
  // always the next to land, however a re-test moves an arrival.
  function queue(at, id, k) {
    let lo = 0, hi = arrivals.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, e = arrivals[mid];
      if (e.at < at || (e.at === at && (e.id < id || (e.id === id && e.k < k)))) lo = mid + 1;
      else hi = mid;
    }
    arrivals.splice(lo, 0, { at, id, k });
  }
  function unqueue(id, k) {
    const i = arrivals.findIndex((e) => e.id === id && e.k === k);
    if (i >= 0) arrivals.splice(i, 1);
  }

  // ---- The ground a shell was fired over ------------------------------------------------
  // A shell keeps flying over the ground as it was when it was fired, also
  // when a re-test flies it again. Rather than keep a 100 KB copy of the
  // ground for every shell in the air, the fight keeps, for each crater dug,
  // the heights it replaced: undoing the craters dug since a shell was fired,
  // newest first, gives that shell's ground back exactly. A crater dug before
  // the oldest shell still in flight was fired is never needed again and is
  // let go.
  let digs = 0;                 // craters dug so far
  let undo = [];                // {n, x0, prev}: crater n replaced terrain[x0..] with prev

  function groundAt(n) {
    const g = Int16Array.from(terrain);
    for (let j = undo.length - 1; j >= 0 && undo[j].n > n; j--) g.set(undo[j].prev, undo[j].x0);
    return g;
  }
  function prune() {
    let oldest = Infinity;
    for (const sh of shots.values()) if (sh.digs < oldest) oldest = sh.digs;
    let gone = 0;
    while (gone < undo.length && undo[gone].n <= oldest) gone++;
    if (gone) undo = undo.slice(gone);
  }

  // The newest craters dug, oldest first, as their impact frames gave them
  // ([x, y, r, mode]), for a snap (CRATERS_KEPT).
  const craterLog = [];

  // Every change to the arena's ground is a crater dug here, with
  // digCrater (arena-ground.js), the call every client makes from the impact
  // frame, so the ground stays the same everywhere. A crater never reaches
  // further than 1.5 radii from its centre (game-core's bowl and its ejecta
  // rim), so the heights within that, and a little more, are kept first.
  // Tanks standing on the span it changed settle onto the ground as it now
  // is, as game-core settles them after a shot, so the next shell a tank
  // fires leaves its muzzle where every client draws it.
  function dig(crater) {
    const [x, , r] = crater;
    const reach = Math.ceil(r * 1.5) + 2;
    const x0 = Math.max(0, Math.floor(x) - reach), x1 = Math.min(terrain.length - 1, Math.ceil(x) + reach);
    digs++;
    undo.push({ n: digs, x0, prev: terrain.slice(x0, x1 + 1) });
    const span = digCrater(terrain, guard, crater);
    for (const s of seats.values()) if (s.x >= span.x0 && s.x <= span.x1) s.y = surfaceAt(terrain, s.x);
    craterLog.push([...crater]);
    if (craterLog.length > CRATERS_KEPT) craterLog.shift();
  }

  // ---- The arena's recent events (a snap's events; RECENT_MS) -----------------------
  // Kept as the shells land, so a player who joins in the middle of a volley
  // sees its last 8 s drawn as everyone else does. Older ones go as new ones
  // come; the snap reads only those still inside the 8 s.
  const recent = [];
  function noteEvent(e) {
    recent.push(e);
    while (recent.length && (recent.length > RECENT_MAX || recent[0][3] <= t - RECENT_MS)) recent.shift();
  }

  // One shot flown over `ground`, a scratch copy the flight may dig into (its
  // own craters, for its later projectiles, as in every mode). In a re-test,
  // `was` is the shot's projectiles as they stand: for every point the
  // clients have already shown (its time at or before now), and every point
  // of a projectile that has landed, the interceptor gives the answer it
  // gave before, so a re-test changes only what is still to come.
  function simulate(sh, ground, was) {
    const contacts = [];
    let told = null;
    const onContact = (p, i, c) => { told = c; };
    const st = shotState({
      arenaId: arena, terrain: ground, guard, script: view, minions: minionsAt,
      firer: sh.firer, t0: sh.t0, wells: sh.wells, onContact,
    });
    const fresh = guardAsk(st.intercept, () => makeIntercept({ arenaId: arena, script: missView, minions: minionsAt, t0: sh.t0, onContact }));
    st.intercept = (x, y, i, p) => {
      const q = was && was[p];
      if (q && !q.dropped && (q.arrived || pointTime(sh.t0, i) <= t)) {
        const j = i - q.offset, last = q.path.length - 1;
        const pt = j >= 1 && j <= last ? q.path[j] : null;
        if (pt && pt[0] === x && pt[1] === y) {
          if (j < last) return null;
          if (q.contact) { contacts[p] = q.contact; return 'burst'; }
          if (q.end === 'vanish') return 'vanish';
        }
      }
      told = null;
      const said = fresh(x, y, i, p);
      if (said === 'burst') contacts[p] = told;
      return said;
    };
    const res = simulateShot(st, { by: 0, weapon: sh.w, angle: sh.a / 10, power: sh.p, dir: sh.f });
    return res.projectiles.map((q, k) => {
      const offset = q.delay || 0;
      return {
        offset, path: q.path, end: q.end, endIndex: q.endIndex, det: q.det, blast: q.blast, contact: contacts[k] || null,
        at: sh.t0 + Math.round(((offset + q.endIndex) * 1000) / PLAYBACK_HZ), arrived: false, dropped: false,
      };
    });
  }

  // The shot frame (5.9): the inputs, where the firing tank stood (x, y: the
  // tank, from which game-core places the muzzle, so a client flies the shot
  // from the frame alone), t0, the pose generation its ends were tested at,
  // and each projectile's provisional end [endX, endY, endIndex, end]. Built
  // afresh each time, so a frame already handed out never changes.
  function shotFrame(sh) {
    return {
      type: 'wb', op: 'shot', id: sh.id, h: sh.h, w: sh.w, a: sh.a, p: sh.p, f: sh.f, x: sh.firer.x, y: sh.firer.y, t0: sh.t0, gen: sh.gen,
      ends: sh.proj.filter((q) => !q.dropped).map((q) => [q.path[q.endIndex][0], q.path[q.endIndex][1], q.endIndex, q.end]),
    };
  }

  // ---- The re-test (5.8; ruling RL-7) ------------------------------------------------------
  // A record that changes where the boss or a part of it will be starts a new
  // pose generation (rec.gen), and every shell in flight is tested again. The
  // interceptor is asked once more at exactly the points it was asked at when
  // the shell was flown and that the clients have still to show: every point
  // of its path but the first and the last, and the last too when it was the
  // interceptor that ended the flight (a burst on the boss or a minion, or a
  // vanish). A shell whose answers all stand is untouched. One whose answers
  // change is flown again, from its own fire time over its own fire-time
  // ground, with what it has already shown kept as it was; each projectile
  // whose end moved is announced in one reend frame and its arrival moves
  // with it, so the clients cut or extend the paths they draw. A projectile
  // that has landed is final. One whose parent no longer opens (a cluster
  // shell that now vanishes) is dropped with no impact: the clients' own
  // flight of the shot drops it too. A drop is not final: when a later
  // re-test opens the parent again (the boss is back in the beacon's way),
  // the flight has the projectile once more, and so does every client's, so
  // it is back, named in that reend with its end, and lands at its arrival.
  // A dropped projectile's own points are not asked here: it can come back
  // only through its parent, whose points are.
  function stale(sh) {
    let told = null;
    const onContact = (p, i, c) => { told = c; };
    const ask = guardAsk(makeIntercept({ arenaId: arena, script: view, minions: minionsAt, t0: sh.t0, onContact }),
      () => makeIntercept({ arenaId: arena, script: missView, minions: minionsAt, t0: sh.t0, onContact }));
    for (let k = 0; k < sh.proj.length; k++) {
      const q = sh.proj[k];
      if (q.arrived || q.dropped) continue;
      const last = q.path.length - 1;
      const upTo = q.contact || q.end === 'vanish' ? last : last - 1;
      for (let j = 1; j <= upTo; j++) {
        const i = q.offset + j;
        if (pointTime(sh.t0, i) <= t) continue;
        told = null;
        const said = ask(q.path[j][0], q.path[j][1], i, k);
        const before = j < last ? null : q.contact ? 'burst' : 'vanish';
        if (said !== before || (said === 'burst' && !sameContact(told, q.contact))) return true;
      }
    }
    return false;
  }
  function retest() {
    for (const sh of shots.values()) {
      if (stale(sh)) {
        const next = simulate(sh, groundAt(sh.digs), sh.proj);
        const ends = [], proj = [];
        for (let k = 0; k < Math.max(next.length, sh.proj.length); k++) {
          const was = sh.proj[k] || null, now = next[k] || null;
          if (was && was.arrived) { proj.push(was); continue; }
          if (!now) { unqueue(sh.id, k); proj.push({ ...was, dropped: true }); continue; }
          proj.push(now);
          const [x, y] = now.path[now.endIndex];
          // A dropped projectile that the flight has again is back: it is not
          // in the queue, and the clients last had it gone, so it is queued
          // and named whatever its end.
          if (was && !was.dropped) {
            const [wx, wy] = was.path[was.endIndex];
            // The same end: its arrival stands (a changed contact, such as
            // the weak spot now under it, is simply kept for the arrival).
            if (was.offset === now.offset && was.endIndex === now.endIndex && was.end === now.end && wx === x && wy === y) continue;
            unqueue(sh.id, k);
          }
          queue(now.at, sh.id, k);
          ends.push([k, x, y, now.endIndex, now.end]);
        }
        sh.proj = proj;
        if (ends.length) out({ type: 'wb', op: 'reend', id: sh.id, gen: rec.gen, ends }, null);
      }
      sh.gen = rec.gen;
    }
  }

  // A record for the boss script (FightRecords). The script gets its own
  // copy, never the fight's object, so one record is never counted twice
  // (ruling RL-7). A record that moves the boss or a part of it (an attack in
  // the script's MOVES, and every phase, size, merge, end and stage record)
  // starts a new pose generation and the re-test. A record that comes with
  // the frame telling the clients of it (a size step's grow, the merge's
  // mega, a cancelled attack's atk, a damage stage's stage) has that frame
  // sent after the new generation is counted and before the re-test's reend
  // frames: a client then has the record, and the generation it starts,
  // before it is told to fly a shell again against it.
  function scriptRecord(r, moves, frame = null) {
    script.applyRecord(bossScript, structuredClone(r));
    if (moves) rec.gen++;
    if (frame) out(frame(), null);
    if (moves) retest();
  }
  const movesBoss = (weapon) => Object.prototype.hasOwnProperty.call(script.MOVES, weapon) && script.MOVES[weapon] === true;

  // ---- Damage to the boss (4.1, 4.6, 4.7) ------------------------------------------------------
  // Every change of the maximum keeps the bar's percentage (4.2), so the
  // parts of the bar the players remove add up to the whole bar at a defeat
  // however the boss grew or eased down on the way. The new maximum and
  // health go to the arena as grow, with the boss's size.
  function setBar(next) {
    boss.hp = (boss.hp / boss.max) * next;
    boss.max = next;
    checkStage();
  }
  // The damage stage (ruling C10-N13 A1). Each boss draws its damage at a
  // stage of the bar's percentage (its art's stageOf, which the boss script
  // keeps), and its hit volumes follow what is drawn, so the stage is a
  // record for the boss script like the phase: written the moment the health
  // changes it (a hit, a bite, a change of the maximum, the merge's refill,
  // inside a phase's transition or not), and only then. It moves the boss,
  // so it starts a new pose generation and the re-test. Every client is
  // sent the record in a stage frame (final review S-1, ruling C10-N42 (1)),
  // before the re-test's reend frames, and a snap carries every one: a
  // client poses the boss, and flies its shells, at the server's stage, and
  // never works the stage out from the bar.
  function checkStage() {
    const st = script.stageOf(bossId, boss.hp / boss.max);
    if (st === stageNow) return;
    stageNow = st;
    const at = t;
    rec.stages.push({ stage: st, at });
    scriptRecord({ kind: 'stage', stage: st, at }, true, () => ({ type: 'wb', op: 'stage', stage: st, at }));
  }
  // `at` (C3): the moment of the change, which is the size record's own `at`
  // when the crowd stepped the boss's size, so a client applies that record
  // at the server's time rather than at the last moment its frames showed.
  const growFrame = () => ({ type: 'wb', op: 'grow', max: boss.max, hp: boss.hp, size: crowd.size, at: t });
  function changeMax(next) {
    if (!(Number.isFinite(next) && next > 0)) throw new RangeError(`fight ${idx} setMax: the maximum is a number above 0, not ${String(next)}`);
    if (next === boss.max) return;
    setBar(next);
    out(growFrame(), null);
  }

  // A player's numbers, seated or gone: a shell or a fire keeps working for
  // its player after they leave, and what it does is still theirs (the card
  // counts everyone who sat in the arena, S11). Every shell and fire belongs
  // to an identity that sat here, so one with neither is a fault.
  function totalsOf(id) {
    const s = seats.get(id) || left.get(id);
    if (!s) throw new Error(`fight ${idx}: a shell or a fire landed for a player this arena never seated`);
    return s.totals;
  }

  // Damage to the boss from one player: never more than the health left, so
  // the final blow's overkill is neither damage nor share (4.6). What it took
  // is credited to that player, in health and in its part of the bar at this
  // moment's maximum. Answers what it took.
  function hurt(id, dmg) {
    const taken = Math.min(dmg, boss.hp);
    if (!(taken > 0)) return 0;
    const part = barPart(taken, boss.max);
    boss.hp -= taken;
    const tot = totalsOf(id);
    tot.damage += taken;
    tot.parts += part;
    return taken;
  }

  // What one arriving projectile does to the boss (4.1, 4.7, 5.7). A direct
  // hit does its weapon's damage, twice that on the weak spot (R16: whatever
  // the boss script's weak circle covered when it touched), and a further
  // +25% when it is part of a volley. Any other end that made a blast (on the
  // ground, a split shell opening in the air, a burst on a minion) splashes
  // the boss's circles as they stand at the arrival, and a splash is never
  // weak. The circles come from shot-state.js (bossCirclesAt), which places
  // them with the same code the shot test touches the boss with, so a shell
  // finds the boss in the same place whether it hits it or lands beside it;
  // the fight keeps no copy of that placement. A burrowed boss has none.
  // A weak hit that does damage goes to the volley tracker by its arrival
  // time; the +25% a volley gives the earlier hits in it is taken off
  // the bar now, after this hit's own damage, each credited to its own
  // player. Answers what this projectile took, whether it was a weak hit,
  // and the volley it is in, if any.
  // The boss's circles now, for a splash (bossCirclesAt), or none when its
  // geometry throws (the guard above).
  function circlesNow() {
    try { return bossCirclesAt(view, t); } catch (e) { geometryFault('the splash', e); return []; }
  }
  function settle(sh, q, x, y) {
    const c = q.contact;
    const direct = !!c && c.kind === 'boss';
    let raw = 0;
    if (direct) raw = tenth(q.blast.dmg * (c.weak ? WEAK_MUL : 1));
    else if (q.blast.dmg > 0 && q.blast.r > 0) raw = tenth(splashToCircles(x, y, q.blast.r * SPLASH_REACH, q.blast.dmg, circlesNow()));
    // An Air Strike's beacon or a cluster shell touching the weak spot does
    // no damage, so it is no weak hit and no part of a volley.
    const weak = direct && c.weak && raw > 0;
    const volley = weak ? volleys.add({ h: sh.h, at: t, dmg: raw }) : null;
    if (volley) raw = tenth(raw * VOLLEY_MUL);
    const tot = totalsOf(sh.by);
    const dmg = hurt(sh.by, raw);
    if (dmg > 0) tot.hits++;
    if (weak) { tot.weak++; tally.weak++; }
    if (volley) {
      for (const b of volley.bonus) hurt(owners.get(b.h), tenth(b.dmg));
      for (const h of volley.added) totalsOf(owners.get(h)).volleys++;
      // Volleys are numbered from 1 in this arena, so a new one is the first
      // whose number is past the count.
      if (volley.id > tally.volleys) tally.volleys++;
    }
    return { dmg, weak, volley };
  }

  // The final blow (2.11, 5.8): the projectile whose arrival took the last
  // health, or the fire or gas whose bite took it (then the shell that lit
  // it). It keeps that shell's inputs and its ends as the clients had them,
  // for the replay (S11).
  function blow(by, h, id, k, frame, hazard) {
    const { w, a, p, f, x, y, t0, ends } = frame;
    finalBlow = { at: t, by, h, id, k, shot: { w, a, p, f, x, y, t0 }, ends, hazard };
  }

  // ---- Player hazards (4.1, 5.7) --------------------------------------------------------------
  // A Napalm bomblet or a Toxic Gas shell leaves its weapon's own hazard where
  // it detonated, when it lands (never at fire time): fire bites 8, three
  // times, gas 6, five times. They bite on the game's own 2 s beat, as fire
  // does in every mode: the beat starts 2 s after a hazard is lit while none
  // burns, each beat every hazard burning spends a bite, and a hazard with no
  // bite left, or past its time, goes out. An arena keeps at most 12 (5.12);
  // one more puts out the oldest. A hazard under the boss bites it too
  // (underBoss); `from` is the shell that lit it, its id, the projectile and
  // its shot frame then, should a bite be the final blow.
  const hazards = [];           // {type, x, y, r, by, h, dmg, bites, until, from}
  let biteAt = null;            // the next beat, or null while nothing burns

  function light(sh, k, x, y) {
    const w = WEAPON_BY_ID[sh.w];
    const hz = w.hazard || (w.split && w.split.hazard);
    if (!hz) return;
    hazards.push({ type: hz.type, x, y, r: hz.r, by: sh.by, h: sh.h, dmg: hz.dmg, bites: hz.bites, until: t + hz.ms, from: { id: sh.id, k, frame: shotFrame(sh) } });
    if (hazards.length > HAZARDS_MAX) hazards.splice(0, hazards.length - HAZARDS_MAX);
    if (biteAt === null) biteAt = t + FIRE_TICK;
  }

  // Whether a fire or a cloud is under the boss now: its circle overlaps the
  // boss's lower body, within the boss's radius of it across, and reaching up
  // past the bottom of the boss's circle (4.1; the plan's S7). A burrowed
  // boss is out of reach.
  function underBoss(hz) {
    let pose;
    try { pose = script.poseAt(bossScript, t); } catch (e) { geometryFault('the pose under a fire', e); return false; }
    if (pose.hidden) return false;
    const px = WB_FX + pose.x01 * WB_FW, py = pose.y01 * WB_H, pr = pose.r01 * WB_H;
    return Math.abs(hz.x - px) <= hz.r + pr && py + pr >= hz.y - hz.r;
  }

  // While the fight takes damage, each fire or cloud under the boss bites it
  // as it spends a bite: its own damage (8 for fire, 6 for gas), never
  // doubled and never part of a volley, credited to whoever lit it. A bite
  // that takes the last health is the final blow; the fires still to bite in
  // that beat burn on without harming anything; any other bite may take the
  // boss past a phase tick.
  function bite() {
    for (const hz of hazards) {
      if (hz.bites <= 0) continue;
      hz.bites--;
      if (state !== 'fighting' || !underBoss(hz)) continue;
      hurt(hz.by, hz.dmg);
      // While the fight is on the boss has health left, so health gone here
      // was taken by this bite.
      if (boss.hp <= 0) {
        blow(hz.by, hz.h, hz.from.id, hz.from.k, hz.from.frame, hz.type);
        checkStage();
        defeat();
      } else {
        checkStage();
        checkPhase();
      }
    }
    for (let i = hazards.length - 1; i >= 0; i--) if (hazards[i].bites <= 0 || hazards[i].until <= t) hazards.splice(i, 1);
    biteAt = hazards.length ? t + FIRE_TICK : null;
  }

  // ---- Minions downed, and the crates they leave (2.7, 4.1, 5.8, 5.12; S10) ------------------
  // A shell that lands with a blast downs every minion its splash would deal
  // 1 or more (4.1: "a minion is downed by any damage of 1 or more"), by the
  // game's own splash rule: the weapon's damage falling off to the nearest
  // point of the minion's circle, out to 1.56 times its radius, settled to a
  // tenth as all damage is. A shell that bursts on a minion is inside its
  // circle, so it deals it its whole damage. The minions are where they stand
  // as the shell arrives, before its crater moves the ground. Each one downed
  // counts for the shell's player, gone or not, and for the arena, and leaves
  // a supply crate on the ground where it fell. They come out nearest the
  // blast first: the impact frame names that one (5.9: "minion downed"), and
  // each is told in its own minion frame. A shell with no blast (a split
  // shell opening in the air, a vanish into a roof gap) downs nothing.
  function downMinions(sh, q, x, y) {
    const b = q.blast;
    if (!b || !(b.dmg > 0 && b.r > 0)) return [];
    const R = b.r * SPLASH_REACH;
    const reached = [];
    for (const c of minions.circles(t)) {
      if (tenth(splashToCircles(x, y, R, b.dmg, [c])) >= 1) reached.push({ id: c.id, d: Math.hypot(x - c.x, y - c.y) - c.r });
    }
    reached.sort((p1, p2) => p1.d - p2.d);
    const downed = [];
    for (const { id } of reached) {
      downed.push(minions.down(id, t));
      totalsOf(sh.by).minions++;
      tally.minions++;
    }
    return downed;
  }

  // A crate waits 45 s for the first living tank whose centre comes within
  // 400 of it, along the ground as every reach in this fight is (R7): one
  // already that close when it drops (the nearest; of two as near, the one
  // seated first), else the first to drive, be dragged, come back or sit
  // down that close. Taking it fills the tank's specials back to 2 shots each
  // (2.5, 2.7): the arena is told who took it, its player their ammunition.
  // Unclaimed, it goes when its 45 s are up. A crate is taken only while the
  // fight is on (its merge included). At most 8 wait at once (5.12).
  // PROPOSAL (plan S): a minion downed while 8 wait leaves none, so a crate a
  // player is driving to never vanishes under them; the spec sets the cap and
  // not which crate gives way.
  const crates = [];             // {id, x, until}, in the order they dropped, so of until
  let crateSeq = 0;

  function dropCrate(x) {
    if (crates.length >= CRATES_MAX) return;
    const c = { id: `c${++crateSeq}`, x, until: t + CRATE_MS };
    crates.push(c);
    out({ type: 'wb', op: 'crate', ev: 'drop', c: { ...c } }, null);
    let best = null;
    for (const s of seats.values()) {
      if (s.alive && Math.abs(s.x - x) <= CRATE_PICK_R && (!best || Math.abs(s.x - x) < Math.abs(best.x - x))) best = s;
    }
    if (best) take(c, best);
  }
  function take(c, s) {
    crates.splice(crates.indexOf(c), 1);
    for (const w of Object.keys(s.ammo)) s.ammo[w] = SPECIAL_SHOTS;
    out({ type: 'wb', op: 'crate', ev: 'taken', c: { ...c }, by: s.h }, null);
    out(you(s), s.id);
  }
  function pickUp(s) {
    if (!s.alive || (state !== 'fighting' && state !== 'merging')) return;
    for (const c of [...crates]) if (Math.abs(s.x - c.x) <= CRATE_PICK_R) take(c, s);
  }
  function expireCrates() {
    while (crates.length && crates[0].until <= t) out({ type: 'wb', op: 'crate', ev: 'expired', c: { ...crates.shift() } }, null);
  }

  // ---- A shell lands (5.7, "At arrival") ---------------------------------------------------
  // A ground end digs its crater, [x, y, r, mode] with the Bunker Buster's
  // extra depth folded into y; a burst in the air (on the boss or a minion,
  // or a split shell opening at its apex) digs nothing; a vanish or an exit
  // leaves nothing at all. A detonation lights its fire or gas where it went
  // off. Then it is settled against the boss (settle) and the minions it
  // reaches are downed (downMinions, as they stood when it arrived). Every
  // projectile's landing is one impact frame, which the clients play in the
  // order it comes, with what it took, whether it was a weak hit, the volley
  // it is in, the bar after it and the minion it downed; a hit that makes a
  // volley or brings a player into it is followed by the volley frame, and
  // each minion downed by its minion frame and its crate. A hit that takes
  // the last health is the final blow, and the boss is defeated; any other
  // hit may take the boss past a phase tick (Phases, below).
  //
  // Once the fight stops taking damage (the final blow has landed, or the
  // clock has run out), a shell still in flight fizzles when it arrives: no
  // damage, no crater, no burst, no fire and no credit, and its impact frame
  // says so with fz (Review Focus 1). Of two arrivals in the same
  // millisecond the lower shot id settles first (R18), so it is the final
  // blow and the other fizzles (Review Focus 2). The merge fizzles every
  // shell in flight the moment it begins (fizzleAll, below).
  const fizzleFrame = (sh, k) => ({ type: 'wb', op: 'impact', id: sh.id, k, by: sh.h, dmg: 0, weak: false, volley: null, hp: boss.hp, max: boss.max, crater: null, burst: null, minion: null, fz: 1 });
  function arrive({ id, k }) {
    const sh = shots.get(id);
    const q = sh.proj[k];
    q.arrived = true;
    const [x, y] = q.path[q.endIndex];
    if (state !== 'fighting') {
      out(fizzleFrame(sh, k), null);
    } else {
      let crater = null, burst = null;
      if (q.det && q.end === 'ground') crater = [x, y + q.blast.dig, q.det.r, q.det.kind];
      else if (q.det && q.end === 'burst') burst = [x, y, q.det.r];
      const downed = downMinions(sh, q, x, y);
      if (crater) dig(crater);
      if ((crater || burst) && q.det.hz) light(sh, k, x, y);
      const hit = settle(sh, q, x, y);
      const players = hit.volley ? hit.volley.players : null;
      out({ type: 'wb', op: 'impact', id, k, by: sh.h, dmg: hit.dmg, weak: hit.weak, volley: players, hp: boss.hp, max: boss.max, crater, burst, minion: downed.length ? downed[0].id : null }, null);
      if (hit.volley && hit.volley.added.length) out({ type: 'wb', op: 'volley', n: players.length, hs: [...players], at: t }, null);
      for (const m of downed) {
        out({ type: 'wb', op: 'minion', ev: 'down', m, by: sh.h }, null);
        dropCrate(m.x);
      }
      // The same landing as the arena's recent events, each where the frames
      // above put it, for a player who joins in the next 8 s.
      const ex = Math.round(x), ey = Math.round(y);
      if (crater || burst) noteEvent(['impact', ex, ey, t, hit.dmg]);
      if (hit.weak) noteEvent(['weak', ex, ey, t]);
      if (hit.volley && hit.volley.added.length) noteEvent(['volley', ex, ey, t]);
      for (const m of downed) noteEvent(['minion', Math.round(m.x), Math.round(m.y), t]);
      // While the fight is on the boss has health left, so health gone here
      // was taken by this projectile. Its shot frame is read before the
      // defeat's re-test can change the shell's other ends.
      if (boss.hp <= 0) {
        blow(sh.by, sh.h, id, k, shotFrame(sh), null);
        checkStage();
        defeat();
      } else {
        checkStage();
        checkPhase();
      }
    }
    if (sh.proj.every((p) => p.arrived || p.dropped)) shots.delete(id);
    prune();
  }

  // ---- The crowd (4.2) ---------------------------------------------------------------
  // The boss is sized for the players actively fighting it: seated,
  // connected, and with a fire taken in the last 60 s, whether their tank is
  // alive or waiting to come back (computer tanks in a test arena count as
  // anyone does). A seat alone never counts: joining costs nothing, so a
  // script, or a crowd of throwaway callsigns, that joins and leaves or joins
  // and sits can neither raise the boss's health nor call the merge, and a
  // player counts from their first fire, of which the server takes at most
  // one per 5 s.
  //
  //   nScale  the crowd the health follows, never below 1. It rises to the
  //           active count the moment that is higher. Once the active count
  //           has stayed below it for 60 s in a row, it falls to the highest
  //           active count of those 60 s, and the next fall needs another
  //           60 s below: at most one step down a minute.
  //   top     the highest base(nScale) so far in this fight.
  //   max     max(base(nScale), F x top), and M times that once the merge
  //           has refilled the bar. The floor F holds the bar up when a
  //           crowd shrinks, so sending players away for the last stretch
  //           does not pay.
  //   nSize   the most players ever active at once. The boss's size follows
  //           it, S, M or L, and never steps back down: a boss that visibly
  //           shrank as its health eased down would read as a glitch.
  //
  // Each change of the maximum keeps the bar's percentage and is sent as
  // grow {max, hp, size}; so is each size step, which is also a record for
  // the boss script (its hit volumes change with its size, so it starts a
  // new pose generation, ruling RL-7). The crowd is looked at whenever it can
  // change: a fire taken, a seat taken or gone, a connection lost or back;
  // and on its own at crowdAt: an active player's minute running out, a
  // minute below ending, or a phase transition ending while the merge waits
  // on it. In the merge's pause the crowd is still counted, but the bar is
  // the merge's own until the pause ends. Once the fight is over the bar
  // stays as it ended. A suite standing in for the crowd holds it (hooks
  // .setMax), and then none of this runs.
  const crowd = { nScale: 1, top: base(1), nSize: 0, size: 'S', below: null };
  let crowdAt = null;            // the next moment the crowd changes on its own, or null
  let held = false;              // hooks.setMax: a suite stands in for the crowd, which is held

  // The mega merge (4.3): null until it is called; then {due, at, endsAt,
  // xm, k, max, filled} (the merge, below).
  let merge = null;

  function activeAt(now) {
    let n = 0;
    for (const s of seats.values()) if (s.connected && s.firedAt !== null && now - s.firedAt < ACTIVE_MS) n++;
    return n;
  }
  function crowdMax() {
    const normal = Math.max(base(crowd.nScale), ct.F * crowd.top);
    return merge && merge.filled ? ct.M * merge.k * normal : normal;
  }

  function regather() {
    crowdAt = null;
    if (held || (state !== 'fighting' && state !== 'merging')) return;
    const n = activeAt(t);
    let stepped = false;
    if (n > crowd.nSize) {
      crowd.nSize = n;
      if (sizeFor(n) !== crowd.size) {
        crowd.size = sizeFor(n);
        stepped = true;
      }
    }
    const m = Math.max(1, n);
    if (m >= crowd.nScale) {
      crowd.nScale = m;
      crowd.below = null;
    } else {
      // The active count at this moment is part of the minute below; were it
      // above the rest, the fall would land on the rest's highest and rise
      // to it at once, which comes to the same.
      if (!crowd.below) crowd.below = { since: t, high: m };
      else if (m > crowd.below.high) crowd.below.high = m;
      if (t - crowd.below.since >= EASE_MS) {
        crowd.nScale = crowd.below.high;
        crowd.below = m < crowd.nScale ? { since: t, high: m } : null;
      }
    }
    if (base(crowd.nScale) > crowd.top) crowd.top = base(crowd.nScale);
    const was = boss.max;
    if (state === 'fighting') {
      const next = crowdMax();
      if (next !== boss.max) setBar(next);
    }
    if (stepped) {
      rec.size.push({ size: crowd.size, at: t });
      scriptRecord({ kind: 'size', size: crowd.size, at: t }, true, growFrame);
    } else if (boss.max !== was) out(growFrame(), null);

    // The merge is called at the first moment 15 or more are active, while
    // 3:00 or more remain and no phase transition is under way; inside one,
    // the crowd looks again the moment it ends. Under the tuning harness's
    // hold (mergeHold) the crowd never calls it: only forceMerge does.
    let wake = null;
    if (!merge && !mergeHold && state === 'fighting' && n >= MEGA_AT && clockLeftAt(t) >= MERGE_MIN_LEFT_MS) {
      const busy = transitionEnd();
      if (busy === null) callMerge();
      else wake = busy;
    }
    for (const s of seats.values()) {
      if (!s.connected || s.firedAt === null) continue;
      const lapse = s.firedAt + ACTIVE_MS;
      if (lapse > t && (wake === null || lapse < wake)) wake = lapse;
    }
    if (crowd.below && (wake === null || crowd.below.since + EASE_MS < wake)) wake = crowd.below.since + EASE_MS;
    crowdAt = wake;
  }

  // ---- The mega merge (4.3, 2.9; the plan's R17) --------------------------------------
  // Called once per fight (regather), the merge first waits for the boss's
  // attacks landing within 2 s and cancels those landing later: each is
  // sent again as atk with cancel, and does no damage. When the last it
  // waited for has landed (at once if none), and no phase transition is
  // playing (2.9: never mid-transition; a phase that changes while it waits
  // makes it wait for that transition too), it begins: every shell still in
  // flight fizzles, the boss's flame patches go out and its pull lets go,
  // the minions retreat (S10: they leave the field, with no crate and no
  // credit; PROPOSAL (plan S): the crates already waiting stay, the spec
  // sending only the minions away), and for 6 s the clock and every fire
  // pause while all the players see the boss fuse. xm is the bar
  // the boss had left at that moment, and HP_mega is M x k times its maximum
  // then, k being the time factor of the clock left at that moment (4.3,
  // ruling C10-N35: MEGA_K_*), fixed for the rest of the fight, restarts
  // included; the mega frame tells the clients xm, HP_mega and the clock's
  // new end (k is the server's alone: the bar fills to 1.0 of HP_mega). The
  // clients fill the bar from xm to the whole of HP_mega over 3.4-4.6 s, and
  // the server's health is HP_mega from 4.6 s, when the fill is done. At 6 s
  // the mega form fights on, its weapons in the draw (S9), and the crowd
  // goes on scaling its maximum both ways (M x k x the normal maximum). The
  // fusion is the same frame on every screen because the clients play it
  // from the merge's at.
  //
  //   merge = { due /* when it begins */, at, endsAt, xm, k /* the time
  //             factor */, max /* HP_mega */, filled /* the bar is HP_mega */ };
  //   at, endsAt, xm, k and max are null until it begins.

  // A phase change plays a 2 s transition from its record's at (S9), and the
  // merge never begins inside one: when the one under way ends, or null.
  function transitionEnd() {
    let end = null;
    for (const p of rec.phases) {
      const until = p.at + TRANSITION_MS;
      if (p.at <= t && t < until && (end === null || until > end)) end = until;
    }
    return end;
  }

  // The boss's attacks still to land, or landing now: the latest record of
  // each (R8), not cancelled.
  function attacksInFlight() {
    const byId = new Map();
    for (const a of rec.attacks) byId.set(a.id, a);
    return [...byId.values()].filter((a) => !a.cancel && a.impactAt >= t);
  }

  // R17: the boss's AI cancels every attack landing more than 2 s from now
  // (attacks.js cancelBeyond): a second record with its id and cancel: 1,
  // which replaces the first on every client (R8): its markers are gone at
  // once, and it does nothing. It changes no pose: the record carries no
  // moment, so the boss script (its copy too) plays a cancelled attack's
  // beat on to its end, harmless, and a pose already shown is never
  // rewritten (boss-script.js, C9a). A cancel of an attack in MOVES still
  // starts a new pose generation (ruling RL-7, one rule on both sides),
  // whose re-test finds the same poses. The merge then waits for the rest to
  // land; while it waits the boss starts no new attack (the AI's calm).
  function callMerge() {
    merge = { due: t, at: null, endsAt: null, xm: null, k: null, max: null, filled: false };
    ai.cancelBeyond(t, MERGE_WAIT_MS);
    for (const a of attacksInFlight()) merge.due = Math.max(merge.due, a.impactAt);
  }

  // Every projectile still in flight fizzles where it is: one impact frame
  // each, with fz, in the order they would have landed, and nothing else.
  // No shell is left, so none is tested again for the mega form (at the
  // merge), and a closed arena holds none (at the close, S11).
  function fizzleAll() {
    for (const { id, k } of arrivals) {
      const sh = shots.get(id);
      sh.proj[k].arrived = true;
      out(fizzleFrame(sh, k), null);
    }
    arrivals.length = 0;
    shots.clear();
    prune();
  }

  function beginMerge() {
    const at = t;
    // The clock as the players see it at this moment: the entrance and a
    // restart's outage are not counted, and the merge's own pause starts now.
    const k = megaK(clockLeftAt(at));
    fizzleAll();
    ai.clear();
    minions.clear();
    merge.at = at;
    merge.xm = boss.hp / boss.max;
    merge.k = k;
    merge.max = ct.M * merge.k * boss.max;
    pausedMs += MERGE_MS;
    merge.endsAt = endsAt();
    state = 'merging';
    rec.megaAt = at;
    scriptRecord({ kind: 'mega', at }, true, () => ({ type: 'wb', op: 'mega', at, endsAt: merge.endsAt, xm: merge.xm, max: merge.max }));
  }
  function fillMerge() {
    boss.max = merge.max;
    boss.hp = merge.max;
    merge.filled = true;
    checkStage();
  }
  function endMerge() {
    state = 'fighting';
    regather();
  }

  // Time left on the clock at `now`: all 10:00 through the entrance, then
  // counting down, held still through the merge's 6 s pause, and through the
  // time a restart had the fight down (downMs, all of it before the fight
  // resumed).
  function clockLeftAt(now) {
    const paused = merge && merge.at !== null ? Math.min(MERGE_MS, Math.max(0, now - merge.at)) : 0;
    return Math.max(0, CLOCK_MS - (Math.max(0, now - startAt) - paused - downMs));
  }

  // ---- The arena's states (5.5) ------------------------------------------------------
  // open (the 3 s entrance) -> fighting -> ending -> closed. Nobody fires in
  // the entrance, and the boss does nothing in it. At 0:00 a boss still alive
  // escapes: the arena plays the escape for 3 s and closes. A boss whose
  // health is gone is defeated at once: the arena plays the final-blow
  // replay and the finale, 7 s, and closes, so its clock never runs out on a
  // defeated boss. Either way the fight stops taking damage and nobody fires,
  // and the arena is told the end (finish, below). The merge's 6 s are
  // 'merging', between two stretches of fighting: nobody fires, nothing
  // hurts the boss, and the clock does not run.
  function escape() {
    state = 'ending';
    rec.end = { kind: 'escape', at: t };
    closeAt = t + ESCAPE_MS;
    finish();
  }
  function defeat() {
    state = 'ending';
    // A merge called and still waiting for an attack to land never begins:
    // the boss fell first.
    if (merge && merge.at === null) merge = null;
    rec.end = { kind: 'defeat', at: t };
    closeAt = t + REPLAY_MS + FINALE_MS;
    finish();
  }
  // The arena closes once the replay and the finale, or the escape, have
  // played. PROPOSAL (plan S): a shell still in the air then (a high lob
  // fired just before the end flies for 6 s and more) comes down as a
  // fizzle at once, as at the merge, so every shell fired here has had its
  // impact and a closed arena has nothing in flight; the spec says only that
  // such a shell fizzles. From now on the arena does nothing at all.
  function close() {
    state = 'closed';
    fizzleAll();
  }

  // ---- The end (2.11, 2.12, 2.14, 5.9, 7.2; S11) ----------------------------------------
  // The moment the fight ends, everything the boss and its minions had still
  // to land is called off, so nobody is hurt once nobody can fire, and every
  // client's markers go: each attack still to land, the boss's and any a
  // suite laid, is sent again as atk with cancel (attacks.js cancelBeyond,
  // with a reach of -1 ms: everything landing now or later), its flames go
  // out and its pull lets go. PROPOSAL (plan S), the spec saying only that
  // firing stops and the boss leaves or breaks up: the minions leave the
  // field with whatever they had under way, as at the merge, with no crate
  // and no credit; a bolt of
  // theirs still in the air is called off the same way. A minion's record
  // never goes to the boss script (S10), so its cancel is only sent, and the
  // minions are sent away first, so cancelBeyond, which reads the fight's
  // records, finds none of theirs there. The end record is the boss
  // script's last, after the cancels at the same moment.
  function stopAttacks() {
    const bolts = rec.attacks.filter((a) => a.weapon === minionWeapon && !a.cancel && a.impactAt >= t);
    minions.clear();
    for (const a of bolts) out({ type: 'wb', op: 'atk', a: { ...structuredClone(a), cancel: 1 }, gen: rec.gen }, null);
    ai.cancelBeyond(t, -1);
    ai.clear();
  }
  function finish() {
    stopAttacks();
    scriptRecord({ kind: 'end', end: rec.end }, true);   // an end record moves the boss (ruling RL-7)
    tellEnd();
  }

  // What the end left, fixed at its moment: {kind, at, players}, players
  // being everyone who sat in the arena in the card's order, each with the
  // numbers the card, the results row and the record were made from. null
  // until the fight ends.
  let ended = null;

  // A player's record after this fight, and the achievements it earned
  // them, for their card (R15). The record is the one the event loaded when
  // they first joined it; none (a load that failed or never came back, or no
  // event at all) shows no achievements and no record, never a guess, and
  // (PROPOSAL (plan S)) no streak either, which would be a guess as well. A
  // developer's test boss never counts (2.13): the record stays as it was
  // and the fight earns nothing. Otherwise this arena's results row is
  // folded in, as the event's own fold will at its end (7.3), with the
  // event's day for the streak, so the card shows the streak the record
  // will hold. A record the event has already folded this event into (a
  // second arena of the same event) is shown as it stands.
  function recordAfter(p, outcome, mega) {
    if (!ev) return { after: null, achievements: null };
    const got = ev.recordOf(p.id);
    const before = got !== null && typeof got === 'object' ? got : null;
    if (!before) return { after: null, achievements: null };
    if (test) return { after: before, achievements: [] };
    const after = foldRecord(before, [p.row], { eventId: ev.id, day: ev.day, playedDays: ev.playedDays, at: t, held: p.held }) || before;
    const achievements = newAchievements({
      record: before, streak: after.streak,
      fight: {
        level, mega, outcome, joinedAt: p.totals.joinedAt, startAt, seatedAtEnd: p.seated,
        credit: p.credit, finalBlow: p.finalBlow, weak: p.totals.weak, volleys: p.totals.volleys,
      },
    });
    return { after, achievements };
  }

  // The end, told once (5.9). Everyone who sat in the arena, seated or gone,
  // is on the card (2.12), ranked by damage dealt, then share, then the
  // earlier join (rankRows); a seated player's time in the fight runs to
  // this moment. Each row is [handle, name, damage (whole), share (basis
  // points), rank, noacct]: noacct is 1 for a player with no account yet
  // (an 'r:' identity), whom the card offers Report name but not Block. The
  // share is of the whole fight, 2 - xm with a merge (4.6), and earns the
  // kill at 1% of a defeated boss. The shared end frame carries the final
  // blow's shell (who, the name shown, its inputs from where the tank stood
  // and its ends as the clients had them) for the replay, never an
  // identity; then each player is sent their own numbers (endYou), in the
  // card's order. `blocked` is the event's to fill (S14), per recipient.
  //
  // The card's header (PROPOSAL (plan S): the spec names these numbers and
  // not how they are rounded): bossPct is the health the boss kept, a whole
  // percent, 0 for a defeat; rounded, but never 0 while it has health left
  // and never 100 once it has lost any, so "It got away with 0%" can never
  // be shown. secs is the fight's own time, the 10:00 clock's, whole
  // seconds rounded up: the clock counts down in whole seconds shown
  // rounded down, so the card's time and the clock's last reading always
  // add to 10:00. nextAt is the next boss's spawn, for an escape's card.
  function tellEnd() {
    const at = t;
    const { kind } = rec.end;
    const defeated = kind === 'defeat';
    const outcome = defeated ? 'defeated' : 'escaped';
    const mega = rec.megaAt !== null;
    const xm = merge && merge.at !== null ? merge.xm : null;
    const all = [...seats.values(), ...left.values()].map((s) => {
      const seated = seats.has(s.id);
      const totals = { ...s.totals, secondsIn: s.totals.secondsIn + (seated ? (at - s.seatedAt) / 1000 : 0) };
      return { id: s.id, h: s.h, name: s.name, seated, totals, damage: totals.damage, share: shareOf(totals.parts, xm), joinedAt: totals.joinedAt };
    });
    const ranked = rankRows(all);
    const n = ranked.length;
    const players = ranked.map((p, i) => {
      const rank = i + 1;
      const credit = killCredit(p.share, defeated);
      const struck = defeated && finalBlow !== null && finalBlow.by === p.id;
      const held = heldTheLine({ joinedAt: p.totals.joinedAt, startAt, seatedAtEnd: p.seated });
      // A results row for every player of an event's arena (7.2); a test
      // arena writes nothing (7.3), and a fight with no event has nowhere to.
      const row = ev && !test ? resultRow({
        eventId: ev.id, arena: idx, identity: p.id, level, mega, outcome, totals: p.totals, share: p.share, credit, finalBlow: struck, rank, players: n,
      }) : null;
      const q = { id: p.id, h: p.h, name: p.name, seated: p.seated, totals: p.totals, share: p.share, rank, credit, finalBlow: struck, held, row };
      const r = recordAfter(q, outcome, mega);
      q.record = r.after;
      q.achievements = r.achievements;
      return q;
    });
    ended = { kind, at, players };
    const hp = Math.max(0, boss.hp);
    const left01 = hp / boss.max;
    const bossPct = hp <= 0 ? 0 : left01 >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(left01 * 100)));
    let nextAt = ev && ev.nextAt ? ev.nextAt() : null;
    if (!Number.isFinite(nextAt)) nextAt = null;
    const shooter = finalBlow && (seats.get(finalBlow.by) || left.get(finalBlow.by));
    const fb = defeated && finalBlow ? {
      h: finalBlow.h, name: shooter ? shooter.name : null,
      shot: { ...finalBlow.shot }, ends: finalBlow.ends.map((e) => [...e]),
    } : null;
    out({
      type: 'wb', op: 'end', kind, at, fb,
      card: {
        rows: players.map((q) => [q.h, q.name, Math.round(q.totals.damage), shareBp(q.share), q.rank, q.id.startsWith('r:') ? 1 : 0]),
        players: n, bossPct, secs: Math.ceil((CLOCK_MS - clockLeftAt(at)) / 1000), nextAt,
      },
    }, null);
    for (const q of players) {
      const tot = q.totals;
      out({
        type: 'wb', op: 'endYou', rank: q.rank, of: n, dmg: Math.round(tot.damage), shareBp: shareBp(q.share), credit: q.credit,
        secs: wholeSeconds(tot.secondsIn), shots: tot.shots, hits: tot.hits, weak: tot.weak, volleys: tot.volleys,
        minions: tot.minions, deaths: tot.deaths,
        streak: q.record ? q.record.streak : null, bestStreak: q.record ? q.record.best_streak : null,
        achievements: q.achievements, record: q.record ? recordView(q.record) : null, blocked: [],
      }, q.id);
    }
  }

  // ---- Phases (2.6, 3.0; R6) ------------------------------------------------------------
  // The boss fights in three phases: from the start, from below 66% of its
  // bar, and from below 33%. Each change plays a 2 s transition, the boss's
  // own transition move, in which it starts no attack and the merge does not
  // begin; it is a record for the boss script, so it starts a new pose
  // generation (ruling RL-7), and a phase frame tells the arena. Only damage
  // lowers the bar's percentage (a change of the maximum keeps it, 4.2), so
  // the phase is looked at after every hit and every bite that leaves the
  // boss alive. A phase never steps back (R6): the merge's refill fills the
  // bar, and the boss stays in the phase it had reached. One hit that crosses
  // both ticks plays phase 2's transition, then phase 3's the moment it ends,
  // and so does a hit that crosses 33% while phase 2's is still playing.
  function nextPhase() {
    phaseDue = null;
    if (state !== 'fighting' || phaseFor(boss.hp / boss.max) <= phase) return;
    phase++;
    const at = t, reached = phase;
    rec.phases.push({ phase: reached, at });
    scriptRecord({ kind: 'phase', phase: reached, at }, true, () => ({ type: 'wb', op: 'phase', phase: reached, at }));
    if (phaseFor(boss.hp / boss.max) > phase) phaseDue = at + TRANSITION_MS;
  }
  function checkPhase() {
    if (phaseDue !== null || phaseFor(boss.hp / boss.max) <= phase) return;
    const busy = transitionEnd();
    if (busy === null) nextPhase();
    else phaseDue = busy;
  }

  // ---- Bringing the fight up to a moment (R21) ----------------------------------------
  // Everything due by `now` runs in time order. At one moment the arena's
  // clock goes first (a shell landing as the clock reaches 0:00 lands after
  // the end), with the merge's own beats (the bar full at 4.6 s, the fight
  // back at 6 s); then a phase waiting on a transition; then the crowd; then
  // the hazards' beat (a fire lit in that same moment waits for the next
  // one), then the crates whose 45 s are up (a tank reaching one that moment
  // is too late), then the next shell to land, then the boss's own attacks (a
  // shell landing that moment can start a phase or end the fight before the
  // boss starts an attack), then its minions (a shell landing that moment
  // downs a minion before its beat), then each seat in the order it sat
  // down, and within a seat its disconnect hold, its idling out, then its
  // respawn or drive tick (an attack or a bolt landing that moment lands on
  // the tanks where they stood, and a tank comes back clear of a marker laid
  // that moment). A merge begins last of all at its moment, so what it waited
  // for, and a shell landing that same millisecond, has landed first; and
  // never inside a phase transition. An earlier `now` than the fight has
  // reached changes nothing: the fight's time never runs backwards.
  function nextDue() {
    let at = Infinity, run = null;
    const consider = (when, fn) => { if (when !== null && when < at) { at = when; run = fn; } };
    if (state === 'open') consider(startAt, () => { state = 'fighting'; });
    else if (state === 'fighting') consider(endsAt(), escape);
    else if (state === 'merging') {
      if (!merge.filled) consider(merge.at + MERGE_FILL_TO_MS, fillMerge);
      consider(merge.at + MERGE_MS, endMerge);
    } else if (state === 'ending') consider(closeAt, close);
    if (state === 'fighting') consider(phaseDue, nextPhase);
    if (state === 'fighting' || state === 'merging') consider(crowdAt, regather);
    if (state !== 'closed') {
      consider(biteAt, bite);
      if (crates.length) consider(crates[0].until, expireCrates);
      if (arrivals.length) consider(arrivals[0].at, () => arrive(arrivals.shift()));
      if (state === 'fighting') consider(ai.due(t), () => ai.step(t));
      if (state === 'fighting') consider(minions.due(t), () => minions.step(t));
      for (const s of seats.values()) {
        if (!s.connected) consider(s.discAt + DISCONNECT_HOLD_MS, () => unseat(s, 'gone'));
        consider(s.lastInputAt + IDLE_MS, () => {
          out({ type: 'wb', op: 'idle' }, s.id);
          unseat(s, 'idle');
        });
        if (!s.alive) consider(s.respawnAt, () => respawn(s));
        else consider(s.nextDriveAt, () => driveTick(s));
      }
    }
    if (state === 'fighting' && merge && merge.at === null) {
      const busy = transitionEnd();
      consider(busy === null ? merge.due : Math.max(merge.due, busy), beginMerge);
    }
    return run ? { at, run } : null;
  }
  function advance(now) {
    if (!Number.isFinite(now)) throw new RangeError(`fight ${idx}: now must be a time in milliseconds, not ${String(now)}`);
    for (let n = 0; ; n++) {
      const due = nextDue();
      if (!due || due.at > now) break;
      if (n >= STEP_MAX) throw new Error(`fight ${idx}: more than ${STEP_MAX} timers due by ${now}: one of them re-arms itself without moving on`);
      if (due.at > t) t = due.at;
      due.run();
    }
    if (now > t) t = now;
    for (const s of seats.values()) settleFuel(s);
  }

  // ---- What happens to tanks from outside the players' inputs ---------------------------
  // The boss's attacks (attacks.js) hurt, stun and drag tanks and lay their
  // records through these, at the fight's own time:
  //   damageTank(id, dmg, src) -> { dmg /* taken, never past 0 */, hp, dead } | null
  //   stunTank(id, ms, tell)   the tank does not drive until ms from now; with
  //                            tell, its player is sent you with the stun
  //   pullTank(id, towardX, dist)  the Black Sun drags the tank up to dist
  //                            toward x, along its own stretch of band (it
  //                            stops at the stretch's ends, as driving does)
  //                            and never past x; no fuel is spent; a tank
  //                            dragged within reach of a crate takes it
  //   addAttack(a)             an attack record (Shared shapes: AttackRecord);
  //                            its markers are live until impactAt. The boss
  //                            script gets its copy, an attack that moves the
  //                            boss is a new pose generation that re-tests
  //                            every shell in flight, and the arena is sent
  //                            atk {a, gen}: after the generation is counted
  //                            and before the re-test's reend frames, so a
  //                            client has the record before it is told to fly
  //                            a shell again against it.
  function damageTank(id, dmg, src) {
    if (!(Number.isFinite(dmg) && dmg >= 0)) throw new RangeError(`fight ${idx} damageTank: dmg is a number of 0 or more, not ${String(dmg)}`);
    const s = seats.get(id);
    if (!s || !s.alive) return null;
    const taken = Math.min(s.hp, dmg);
    s.hp -= taken;
    if (s.hp <= 0) destroy(s);
    return { dmg: taken, hp: s.hp, dead: !s.alive };
  }
  function stunTank(id, ms, tell) {
    if (!(Number.isFinite(ms) && ms >= 0)) throw new RangeError(`fight ${idx} stun: ms is a number of 0 or more, not ${String(ms)}`);
    const s = seats.get(id);
    if (!s || !s.alive) return;
    s.stunUntil = Math.max(s.stunUntil, t + ms);
    if (tell) out(you(s), s.id);
  }
  function pullTank(id, towardX, dist) {
    const s = seats.get(id);
    if (!s || !s.alive || !(dist > 0) || s.x === towardX) return;
    const [a, b] = stretchOf(s.side, s.x);
    const x = Math.min(b, Math.max(a, s.x + Math.sign(towardX - s.x) * Math.min(dist, Math.abs(towardX - s.x))));
    if (x === s.x) return;
    s.x = x;
    s.y = surfaceAt(terrain, x);
    pickUp(s);
  }
  function addAttack(a) {
    if (!a || !Array.isArray(a.markers) || !Number.isFinite(a.impactAt)) throw new TypeError(`fight ${idx} addRecord: an attack record has markers and an impactAt`);
    rec.attacks.push(a);
    scriptRecord({ kind: 'atk', a }, movesBoss(a.weapon), () => ({ type: 'wb', op: 'atk', a: structuredClone(a), gen: rec.gen }));
  }

  // ---- The boss's AI (attacks.js) ---------------------------------------------------------
  // It draws from this arena's own attack stream (fork('atk')), so its draws
  // never shift the handles' or any other stream's. It sees the fight only
  // through this view. It may start an attack only while the fight is
  // fighting, outside a phase transition, and not while a merge waits for
  // its moment (calm); it is stepped in time with everything else (nextDue).
  // Its damage reads the crowd the health follows (nScale, the crowd's own;
  // ruling C10-N36) when each hit lands. At one moment the crowd's own
  // timer (a minute below ending) runs before the boss's attacks and its
  // minions (nextDue); a fire or a seat changes it when it comes, after
  // everything due by then has run.
  const calm = () => (merge && merge.at === null ? Infinity : transitionEnd());
  const ai = createBossAI({
    boss: bossId, level, rng: rng.fork('atk'), tuning,
    fight: Object.freeze({
      arena,
      seats: () => [...seats.values()],
      nAct: (now) => activeAt(now),
      get nScale() { return crowd.nScale; },
      get phase() { return phase; },
      get mega() { return rec.megaAt !== null; },
      get fighting() { return state === 'fighting'; },
      calm,
      rec,
      addRecord: addAttack,
      damageTank,
      stun: (id, ms) => stunTank(id, ms, true),
      pull: pullTank,
      out: (frame) => out(frame, null),
    }),
  });

  // ---- The boss's minions (attacks.js createMinions; S10) ----------------------------------
  // They draw from this arena's own minion stream (fork('minion')), so the
  // boss's attack stream draws exactly what it would with none about. They
  // attack only when the boss may (calm), and their attacks go through most
  // of the boss's own paths: an attack record, which the arena is sent as atk
  // and which is one of the fight's records while it is under way (so it is
  // among the live markers a lane is kept clear of, and the attacks a merge
  // waits for), damageTank and the hit frame. On the ground a minion keeps
  // to its stretch of band, as a tank does; in the air, to its band.
  //
  // The one path they do not share is the boss script's copy. No minion's
  // attack moves the boss, so the boss is posed the same without them, and
  // every pose the shot test reads (a shell's every point) is worked out
  // from the boss's own records only. And the fight keeps a minion's record
  // only while it is under way: a bolt until it lands, a drilling until it
  // ends (the minions say when, endRecord). Ten minions out through a long
  // phase 2 fire hundreds of bolts; kept for good, their records would
  // outgrow the boss's own several times over, and with them the snapshot a
  // joining player is sent (5.9) and the arena's memory (5.12). A boss
  // script whose MOVES named the arena's minion would pose the boss
  // differently here and on the clients, so it is refused.
  const minionWeapon = `minion_${BOSSES[bossId].minion}`;
  if (movesBoss(minionWeapon)) throw new TypeError(`createFight: the boss script's MOVES names ${minionWeapon}, and no minion's attack moves the boss`);
  function addMinionAttack(a) {
    rec.attacks.push(a);
    out({ type: 'wb', op: 'atk', a: structuredClone(a), gen: rec.gen }, null);
  }
  function endMinionAttack(id) {
    for (let i = rec.attacks.length - 1; i >= 0; i--) if (rec.attacks[i].id === id) rec.attacks.splice(i, 1);
  }
  const minions = createMinions({
    boss: bossId, level, rng: rng.fork('minion'), tuning,
    fight: Object.freeze({
      seats: () => [...seats.values()],
      nAct: (now) => activeAt(now),
      get nScale() { return crowd.nScale; },
      get phase() { return phase; },
      rec,
      get fighting() { return state === 'fighting'; },
      calm,
      surface: (x) => surfaceAt(terrain, x),
      room: (side, x, flies) => (flies ? [BANDS[side].x0, BANDS[side].x1] : stretchOf(side, x)),
      addRecord: addMinionAttack,
      endRecord: endMinionAttack,
      damageTank,
      out: (frame) => out(frame, null),
    }),
  });

  // What a suite may reach into, to stand in for what it is not testing:
  //   damageTank, stun         as the boss's attacks do (stun tells nobody)
  //   addRecord(a)             lays an attack record as the boss would, for
  //                            the boss script and the live markers; it sends
  //                            no atk frame, so a suite's atk frames are the
  //                            boss's own, and nothing lands when it is due.
  //                            The merge cancels it as any other (R17)
  //   forceAttack(w, ids?)     the boss's next attack throws w, at those
  //                            identities when given (attacks.js force)
  //   holdAttacks({waves})     the boss starts no attack from now on, and
  //                            calls no minion wave; the suites written
  //                            before it attacked hold it, so their tanks
  //                            stay whole (attacks.js hold). With waves:
  //                            true its waves still come (a minions case
  //                            that holds only the boss's own attacks)
  //   spawnMinion(x)           a minion of the boss's kind comes out at x now,
  //                            as a wave's would, whatever the phase, so a
  //                            case can put one where it needs it; answers
  //                            its id (attacks.js spawn)
  //   setMax(max)              the boss's maximum health is now max, keeping
  //                            the bar's percentage, and grow is sent; and
  //                            from then on the crowd is held: it no longer
  //                            moves the maximum, steps the size or calls the
  //                            merge. The crowd does all three in every real
  //                            fight (regather); the suites use this to stand
  //                            in for it, so a case about damage or craters
  //                            can have several players fire without the boss
  //                            growing under it or merging (setMax with the
  //                            maximum it has holds the bar as it is).
  const hooks = Object.freeze({
    damageTank,
    stun(id, ms) { stunTank(id, ms, false); },
    addRecord(a) {
      if (!a || !Array.isArray(a.markers) || !Number.isFinite(a.impactAt)) throw new TypeError(`fight ${idx} addRecord: an attack record has markers and an impactAt`);
      rec.attacks.push(a);
      scriptRecord({ kind: 'atk', a }, movesBoss(a.weapon));
    },
    forceAttack(w, ids = null) { ai.force(w, ids); },
    holdAttacks({ waves = false } = {}) {
      ai.hold();
      if (!waves) minions.hold();
    },
    spawnMinion(x) { return minions.spawn(x, t); },
    setMax(max) {
      changeMax(max);
      held = true;
    },
  });

  // ---- The fight ------------------------------------------------------------------------
  const fight = {
    get state() { return state; },
    get idx() { return idx; },
    get level() { return level; },
    get rec() { return rec; },
    get bossId() { return bossId; },
    get arena() { return arena; },
    get test() { return !!test; },
    get startAt() { return startAt; },
    get endsAt() { return endsAt(); },
    get pausedMs() { return pausedMs; },
    // The merge's pause while it runs, {at, ms}, else null (a snap's clock).
    get pause() { return state === 'merging' ? { at: merge.at, ms: MERGE_MS } : null; },
    // The boss's health bar now: {max, hp}.
    get boss() { return { max: boss.max, hp: boss.hp }; },
    // The crowd the boss is sized for (4.2): {nScale, top, nSize, size}.
    get crowd() { return { nScale: crowd.nScale, top: crowd.top, nSize: crowd.nSize, size: crowd.size }; },
    // The mega merge once it is called, else null: {due, at, endsAt, xm,
    // max, filled}, with at, endsAt, xm and max null until it begins.
    get merge() { return merge && { ...merge }; },
    // Whether the boss has merged (from the merge's first moment): its mega
    // weapons join the draw once the pause is over.
    get mega() { return rec.megaAt !== null; },
    // The boss's phase, 1-3, and when it began (null for phase 1).
    get phase() { return phase; },
    get phaseAt() { return phase === 1 ? null : rec.phases.filter((p) => p.phase === phase).pop().at; },
    // The arena's counts: {volleys, minions, weak}.
    get tally() { return { ...tally }; },
    // The final blow once the boss is defeated, else null: {at, by (the
    // identity), h, id, k (the shell and projectile), shot {w, a, p, f, x, y,
    // t0}, ends, hazard ('fire' or 'gas' when a bite took the last health,
    // else null)}.
    get finalBlow() { return finalBlow && { ...finalBlow, shot: { ...finalBlow.shot }, ends: finalBlow.ends.map((e) => [...e]) }; },
    // Everyone who sat in this arena and is not seated now, with their
    // numbers, for the card (S11) and the snapshot (S18).
    get left() { return [...left.values()]; },
    // After the end, everyone who sat in this arena, in the card's order, as
    // the end left them (S11), for the event's results and its fold at the
    // event's end (S14, S18); null before the end. Each is {id, h, name,
    // seated (at the end, a disconnect hold included), totals (secondsIn
    // run to the end), share, rank, credit, finalBlow, held (Held the Line,
    // which the event's fold needs and no results column records), row (the
    // results row, 7.2; null in a test arena or a fight with no event),
    // record (the record after this fight, as the card was given it, or
    // null), achievements (the card's, or null)}. A copy: changing it
    // changes nothing here.
    results() { return ended && structuredClone(ended.players); },
    hooks,

    step(now) { advance(now); },

    // A seat for an identity: { ok: true, h, side, lane }, or { ok: false,
    // why } with why 'closed' (the fight is over), 'full' (50 seated) or
    // 'side' (no lane free on the side it would take). An identity already
    // seated here keeps its seat, and joining again counts as coming back
    // from a disconnect. A seat taken never counts in the crowd by itself; a
    // player coming back who fired in the last minute counts again at once,
    // as they would had they never left. A tank put down within reach of a
    // supply crate takes it (S10).
    //
    // What the event (S14) adds to p, both optional: lastFireAt, the
    // player's last fire taken in another arena of this event (null for
    // none), so the reload follows the person (5.6); and hold, the seats the
    // event holds here for the player's squad once they have sat down (0 for
    // none; held squad seats, above). heldFor(squad) then says how many lanes
    // are kept.
    join(p, now) {
      advance(now);
      if (!p || typeof p.id !== 'string' || !p.id) throw new TypeError(`fight ${idx} join: an identity is required`);
      if (p.lastFireAt != null && !Number.isFinite(p.lastFireAt)) throw new RangeError(`fight ${idx} join: lastFireAt is a time in milliseconds or null, not ${String(p.lastFireAt)}`);
      const hold = p.hold == null ? 0 : p.hold;
      if (!Number.isInteger(hold) || hold < 0) throw new RangeError(`fight ${idx} join: hold is a count of 0 or more, not ${String(p.hold)}`);
      if (state === 'ending' || state === 'closed') return { ok: false, why: 'closed' };
      const had = seats.get(p.id);
      if (had) {
        had.connected = true;
        had.discAt = null;
        regather();
        return { ok: true, h: had.h, side: had.side, lane: had.lane };
      }
      if (seats.size >= ARENA_CAP) return { ok: false, why: 'full' };
      const back = left.get(p.id) || null;
      const spot = placeFor(p.squad, back, hold);
      if (!spot) return { ok: false, why: 'side' };
      const h = back ? back.h : newHandle(handles, handleRng);
      if (h === null) return { ok: false, why: 'full' };
      const s = seatUp(p, back, spot.side, spot.lane, h);
      if (s.squad !== null) keep(s.squad, hold);
      out({ type: 'wb', op: 'join', p: [s.h, s.name, s.skin, s.side, s.lane, s.x, s.facing, s.sq] }, null);
      pickUp(s);
      regather();
      return { ok: true, h: s.h, side: s.side, lane: s.lane };
    },

    leave(id, now, why) {
      if (!LEAVE_WHY.has(why)) throw new RangeError(`fight ${idx} leave: why is one of ${[...LEAVE_WHY].join(', ')}, not ${String(why)}`);
      advance(now);
      const s = seats.get(id);
      if (s) unseat(s, why);
    },

    // A lost connection keeps the seat for 60 s; the tank stays where it is
    // (it can still be destroyed, and it respawns). Its drive is let go: the
    // player cannot let go of it themselves. A disconnected player is not
    // in the crowd until they are back.
    disconnect(id, now) {
      advance(now);
      const s = seats.get(id);
      if (!s || !s.connected) return;
      s.connected = false;
      s.discAt = t;
      setDrive(s, 0);
      regather();
    },
    reconnect(id, now) {
      advance(now);
      const s = seats.get(id);
      if (!s) return false;
      s.connected = true;
      s.discAt = null;
      regather();
      return true;
    },

    // Held squad seats (S14; above): the event now holds n seats here for
    // squad `key` (0 lets them all go). Answers how many lanes are kept for
    // it, at most n: fewer when its side has no free lane left, or when
    // nobody of the squad has sat here to give it a side.
    hold(key, n, now) {
      advance(now);
      if (key == null) throw new TypeError(`fight ${idx} hold: a squad key is required`);
      if (!Number.isInteger(n) || n < 0) throw new RangeError(`fight ${idx} hold: n is a count of 0 or more, not ${String(n)}`);
      return keep(key, n);
    },
    // The lanes kept for one squad now, and for every squad together (an
    // arena is full when its seats and these reach 50, 5.5).
    heldFor(key) { const k = kept.get(key); return k ? k.lanes.length : 0; },
    get held() {
      let n = 0;
      for (const k of kept.values()) n += k.lanes.length;
      return n;
    },

    // A developer's test arena (5.11), or the tuning harness under its merge
    // hold (mergeHold, ruling C10-N35): the merge is called now, whatever
    // the crowd, as the crowd calls it at 15 active players; then it waits,
    // as it always does, for the boss's attacks landing within 2 s and for a
    // phase transition under way (R17, 2.9), and k is read when it begins.
    // Only while the arena is fighting with 3:00 or more left, and once:
    // answers whether it was called. Every other arena merges only through
    // its crowd.
    forceMerge(now) {
      if (!test && !mergeHold) throw new Error(`fight ${idx} forceMerge: only a developer's test arena (5.11) or the tuning harness's held merge (ruling C10-N35) merges on request`);
      advance(now);
      if (merge || state !== 'fighting' || clockLeftAt(t) < MERGE_MIN_LEFT_MS) return false;
      callMerge();
      return true;
    },

    // The fight ends now as an escape, the way it does at 0:00 (5.11): a
    // developer's test arena whose developer has gone or whose 15 minutes
    // are up (S14), or the developers' End the live boss (S22). The escape
    // plays, the card is sent and the arena closes 3 s on. Answers whether
    // it ended here: a fight already over is left as it is.
    end(now) {
      advance(now);
      if (state === 'ending' || state === 'closed') return false;
      // A merge called and still waiting for an attack to land never begins,
      // as at a defeat.
      if (merge && merge.at === null) merge = null;
      escape();
      return true;
    },

    // A fire (5.6): { ok, cdUntil, why? }, and every answer, taken or refused,
    // is also sent to the player as you. The checks, in order: the input
    // itself, then the arena fighting ('paused' in the entrance, in the
    // merge and once it is over), the tank alive, a shot left of a special,
    // and the reload: taken
    // when now >= lastFireAt + 5,000 - 300, then lastFireAt = max(now,
    // lastFireAt + 5,000), so a frame that travelled faster than the last one
    // is not refused and the long-run rate never passes one shot every 5 s.
    // An identity with no seat here is answered 'input' and sent nothing: it
    // has no reload or specials here to tell.
    fire(id, shot, now) {
      advance(now);
      const s = seats.get(id);
      if (!s) return { ok: false, cdUntil: 0, why: 'input' };
      let why = null;
      if (!shot || typeof shot !== 'object') why = 'input';
      else {
        const { w, a, p, f } = shot;
        if (typeof w !== 'string' || !FIRE_WEAPONS.has(w)) why = 'input';
        else if (!Number.isInteger(a) || a < AIM_LO || a > AIM_HI) why = 'input';
        else if (!Number.isInteger(p) || p < 1 || p > 100) why = 'input';
        else if (f !== -1 && f !== 1) why = 'input';
        else if (state !== 'fighting') why = 'paused';
        else if (!s.alive) why = 'dead';
        else if (w !== 'cannon' && !(s.ammo[w] > 0)) why = 'ammo';
        else if (s.lastFireAt !== null && t < s.lastFireAt + COOLDOWN_MS - COOLDOWN_TOL_MS) why = 'reload';
      }
      if (why) {
        out(you(s), id);
        return { ok: false, cdUntil: cdUntil(s), why };
      }
      // The shell is flown before anything is taken from the player, so a
      // fault in its flight leaves the reload and the rack as they were. It
      // leaves from the tank as it stands, with the wells of a Black Sun
      // pulling now (ruling RL-8).
      const sh = {
        id: shotSeq + 1, by: s.id, h: s.h, w: shot.w, a: shot.a, p: shot.p, f: shot.f,
        firer: { x: s.x, y: s.y, facing: shot.f }, t0: t, wells: wellsAt(rec.attacks, t), digs, gen: rec.gen, proj: null,
      };
      sh.proj = simulate(sh, Int16Array.from(terrain), null);
      s.lastFireAt = s.lastFireAt === null ? t : Math.max(t, s.lastFireAt + COOLDOWN_MS);
      s.firedAt = t;
      if (shot.w !== 'cannon') s.ammo[shot.w]--;
      s.facing = shot.f;
      s.aim = shot.a;
      s.lastInputAt = t;
      s.totals.shots++;
      if (s.totals.firstShotAt === null) s.totals.firstShotAt = t;
      shotSeq = sh.id;
      shots.set(sh.id, sh);
      sh.proj.forEach((q, k) => queue(q.at, sh.id, k));
      out(shotFrame(sh), null);
      out(you(s), id);
      // A fire taken makes its player active for the next 60 s: the crowd
      // may grow, the boss with it, and the merge may be called. The shot
      // frame has gone out first, so a size step's re-test of this very
      // shell is a reend of a shot every client already has.
      regather();
      return { ok: true, cdUntil: cdUntil(s) };
    },

    // drive's d is -1, 0 or 1 (5.9); anything else is dropped. Every drive
    // frame counts as activity, the release included, so a player who is
    // driving is never idled out; a destroyed tank's drive moves nothing.
    drive(id, d, now) {
      advance(now);
      const s = seats.get(id);
      if (!s || (d !== -1 && d !== 0 && d !== 1)) return;
      s.lastInputAt = t;
      if (s.alive) setDrive(s, d);
    },

    // aim's a is kept for the ticks (S13); aiming is not activity.
    aim(id, a, now) {
      advance(now);
      const s = seats.get(id);
      if (s && Number.isInteger(a) && a >= AIM_LO && a <= AIM_HI) s.aim = a;
    },

    // Time left on this arena's clock: all 10:00 through the entrance, then
    // counting down to 0, held through the merge's pause.
    clockLeft(now) { return clockLeftAt(now); },

    // The players actively fighting at `now` (4.2): seated, connected and
    // with an accepted fire in the last 60 s, the seats as they stand.
    nAct(now) { return activeAt(now); },

    // seated: every seat, a disconnected one in its hold included. active: of
    // those, connected and with an accepted fire in the last 60 s (4.2).
    counts(now) { return { seated: seats.size, active: activeAt(now) }; },

    // A seat as it stands, for reading only; null when that identity has none.
    seatOf(id) { return seats.get(id) || null; },
    // Every seat, in the order they sat down.
    seats() { return [...seats.values()]; },

    // The event this arena belongs to, its id, or null (a fight with no
    // event: the tuning harness, a suite) (a snap's ev, S13).
    get evId() { return ev ? ev.id : null; },
    // The arena's ground as it now stands, for reading only (a snap's dug
    // stretches, S13).
    get terrain() { return terrain; },
    // The newest 32 craters dug, oldest first, each [x, y, r, mode] as its
    // impact frame gave it (a snap's craters, S13). A copy.
    craters() { return craterLog.map((c) => [...c]); },
    // The arena's events of the 8 s before `now`, oldest first, each
    // [k, x, y, at] and an impact's damage taken (RECENT_MS; a snap's events,
    // S13). A copy.
    events(now) { return recent.filter((e) => e[3] > now - RECENT_MS).map((e) => [...e]); },
    // Every shot with a projectile still to land, in firing order: its shot
    // frame as it now stands (a snap's shells, S13) and its projectiles.
    shells() {
      return [...shots.values()].map((sh) => ({
        frame: shotFrame(sh),
        proj: sh.proj.map((q, k) => ({
          k, offset: q.offset, end: q.end, endIndex: q.endIndex, endX: q.path[q.endIndex][0], endY: q.path[q.endIndex][1],
          at: q.at, arrived: q.arrived, dropped: q.dropped, contact: q.contact ? { ...q.contact } : null,
        })),
      }));
    },
    // The fire and gas burning now, oldest first: {type, x, y, r, by, h, dmg,
    // bites, until}.
    hazards() { return hazards.map(({ from, ...hz }) => hz); },
    // Every minion out now, in the order they came: {id, kind, x, y}, y its
    // own point, on the ground or at its flight height (a snap's minions and
    // a tick's mn, S13).
    minions() { return minions.list(t); },
    // The supply crates waiting, the oldest first: {id, x, until} (a snap's
    // crates, S13).
    crates() { return crates.map((c) => ({ ...c })); },

    // The restart snapshot (5.10; S18): this arena as the event writes it
    // into its row, every 5 s and at every phase change and merge, so that
    // after a restart the fight comes back with its health, phase, mega and
    // time left, the names its players were shown under, their lanes and
    // their numbers, and its ground: the dug stretches, every `step` units
    // (16; 32 when the whole snapshot would pass 64 KB; 0 for none, which
    // event.js chooses). Its keys are the plan's (Shared shapes: Snapshot),
    // with three more a restart needs: each seat's skin and specials, and
    // terrainStep, the step its ground was written at.
    // An arena that is over (ending or closed) is written as its head alone:
    // its results are in the event's pending (7.3), and none of it comes
    // back. A merge under way is written as it will stand once done, the bar
    // full at HP_mega: a restart keeps the fight down for a minute, longer
    // than the merge's 6 s, so it comes back merged; a merged boss carries
    // its k (ruling C10-N35), null before the merge. A seated player's time
    // in the fight runs to `now`. Computer tanks are left out (a test arena
    // is never written, 5.11).
    snapshot(now, step = 16) {
      if (!(Number.isInteger(step) && step >= 0)) throw new RangeError(`fight ${idx} snapshot: step is 16, 32 or 0 (no ground), not ${String(step)}`);
      advance(now);
      const head = { idx, seed, lv: level, startAt, pausedMs, endsAt: endsAt(), state };
      if (state === 'ending' || state === 'closed') return { ...head, boss: null, seats: [], left: [], tally: { ...tally }, terrainStep: 0, terrain: [] };
      const fill = state === 'merging' && !merge.filled;
      return {
        ...head,
        boss: {
          max: fill ? merge.max : boss.max, hp: fill ? merge.max : boss.hp, phase, phaseAt: fight.phaseAt,
          mega: rec.megaAt !== null, megaAt: rec.megaAt, xm: merge && merge.at !== null ? merge.xm : null,
          k: merge && merge.at !== null ? merge.k : null, nScale: crowd.nScale, top: crowd.top, nSize: crowd.nSize, size: crowd.size,
        },
        seats: [...seats.values()].filter((x) => !x.bot).map((x) => ({
          id: x.id, name: x.name, side: x.side, lane: x.lane, squad: x.squad, skin: x.skin, ammo: { ...x.ammo },
          totals: { ...x.totals, secondsIn: x.totals.secondsIn + (t - x.seatedAt) / 1000 }, lastFireAt: x.lastFireAt,
        })),
        left: [...left.values()].filter((x) => !x.bot).map((x) => ({ id: x.id, name: x.name, totals: { ...x.totals } })),
        tally: { ...tally },
        terrainStep: step,
        terrain: step ? encodeDug(terrain, baseTerrain(arena).terrain, step) : [],
      };
    },
  };

  // ---- Restarts (5.10; S18) -------------------------------------------------------
  // After a restart, the process that takes the event over makes each arena
  // again from its snapshot entry at the moment the fight resumes (a minute
  // after the takeover, so that everyone has the same minute to come back):
  //   - the clock: the time it had left at the snapshot, from now. It did
  //     not run while the fight was down, so that time is a pause, as the
  //     merge's is (downMs, in pausedMs), and endsAt moves out by it. An
  //     arena caught in its entrance comes back fighting, with its 10:00;
  //   - the boss: its bar, phase, size and mega form as they were (a
  //     merged boss with the k its merge fixed), and the crowd it was sized
  //     for, so the next fire rescales it from where it was. Its records for
  //     the boss script are the phases, size and merge
  //     it had, at their own moments (the size's moment is the snapshot's,
  //     which is all a pose from now on needs). Attacks under way at the
  //     restart went with it, so it stands at rest;
  //   - the seats: each player in their own lane on their own side, whole
  //     and fuelled (a safe spot: nothing is under way to land on them), with
  //     their skin, specials, reload and numbers, held as a lost connection
  //     is, for 60 s from now, for their resume. Their handles are new: the
  //     snapshot keeps none, and every card from now on uses these;
  //   - who left: their names and numbers, for the card and the results. One
  //     who comes back is given their rack's specials, which the snapshot
  //     does not keep for them (seatUp);
  //   - the ground: the dug stretches, every 16 or 32 units, with the heights
  //     between them filled in (craters a little softer). The newest craters'
  //     scorch, the recent events, minions, crates and fires are not kept and
  //     start again empty.
  // An entry that is not one this file wrote, in what the fight needs to go
  // on (its clock or its boss), throws: the runtime then reports it rather
  // than run a boss it cannot trust. A seat or a gone player it cannot trust
  // is left out on its own.
  function restore(r) {
    const e = r && r.arena;
    const at = r && r.at;
    const now = r && r.now;
    const bad = (what) => new TypeError(`createFight ${idx} from: ${what}`);
    if (!e || typeof e !== 'object') throw bad('arena is a snapshot entry');
    if (!Number.isFinite(at) || !Number.isFinite(now) || now < at) throw bad('at and now are times, now not before at');
    if (e.idx !== idx || e.seed !== seed || e.lv !== level || e.startAt !== startAt) throw bad('the entry is another arena\'s (idx, seed, lv, startAt)');
    if (!['open', 'fighting', 'merging'].includes(e.state)) throw bad('only an arena still fighting comes back');
    if (!Number.isFinite(e.endsAt) || !Number.isFinite(e.pausedMs)) throw bad('the clock');
    const b = e.boss;
    const pos = (v) => Number.isFinite(v) && v > 0;
    const past = (v) => Number.isFinite(v) && v <= at;
    if (!b || typeof b !== 'object' || !pos(b.max) || !(pos(b.hp) && b.hp <= b.max) || ![1, 2, 3].includes(b.phase)
      || !['S', 'M', 'L'].includes(b.size) || typeof b.mega !== 'boolean' || !(Number.isFinite(b.nScale) && b.nScale >= 1) || !pos(b.top)
      || !(Number.isInteger(b.nSize) && b.nSize >= 0) || (b.phase > 1 && !past(b.phaseAt))
      || (b.mega && !(past(b.megaAt) && Number.isFinite(b.xm) && Number.isFinite(b.k) && b.k >= MEGA_K_MIN && b.k <= 1))) throw bad('the boss');
    const left0 = snapshotClockLeft(e, at);
    t = now;

    // The ground, the boss and the crowd it was sized for.
    if (Array.isArray(e.terrain) && e.terrain.length) {
      if (!(Number.isInteger(e.terrainStep) && e.terrainStep > 0)) throw bad('the ground\'s step');
      terrain.set(decodeDug(e.terrain, baseTerrain(arena).terrain, e.terrainStep));
    }
    boss.max = b.max;
    boss.hp = b.hp;
    crowd.nScale = b.nScale;
    crowd.top = b.top;
    crowd.nSize = b.nSize;
    crowd.size = b.size;
    crowd.below = null;
    phase = b.phase;
    // The boss script's records, in time order.
    const recs = [];
    for (let k = 2; k <= b.phase; k++) recs.push({ at: b.phaseAt, order: k, r: { kind: 'phase', phase: k, at: b.phaseAt } });
    if (b.size !== 'S') recs.push({ at, order: 4, r: { kind: 'size', size: b.size, at } });
    if (b.mega) recs.push({ at: b.megaAt, order: 5, r: { kind: 'mega', at: b.megaAt } });
    // The damage stage of the stored health (ruling C10-N13 A1): the entry
    // keeps no stage records, and needs none, since the stage is a function
    // of the health.
    const st = script.stageOf(bossId, b.hp / b.max);
    if (st !== stageNow) recs.push({ at, order: 6, r: { kind: 'stage', stage: st, at } });
    recs.sort((p, q) => p.at - q.at || p.order - q.order);
    for (const { r: x } of recs) {
      if (x.kind === 'phase') rec.phases.push({ phase: x.phase, at: x.at });
      else if (x.kind === 'size') rec.size.push({ size: x.size, at: x.at });
      else if (x.kind === 'stage') { rec.stages.push({ stage: x.stage, at: x.at }); stageNow = x.stage; }
      else rec.megaAt = x.at;
      scriptRecord(x, true);
    }

    // The clock. An entry caught in its entrance whose fight resumes before
    // the entrance would have ended keeps it.
    if (e.state === 'open' && now < startAt) {
      state = 'open';
    } else {
      downMs = now - startAt - (b.mega ? MERGE_MS : 0) - (CLOCK_MS - left0);
      if (downMs < 0) throw bad('the clock left is more than the arena\'s time allows');
      pausedMs = downMs + (b.mega ? MERGE_MS : 0);
      state = 'fighting';
    }
    if (b.mega) merge = { due: b.megaAt, at: b.megaAt, endsAt: endsAt(), xm: b.xm, k: b.k, max: b.max, filled: true };
    for (const k of ['volleys', 'minions', 'weak']) if (e.tally && Number.isInteger(e.tally[k]) && e.tally[k] >= 0) tally[k] = e.tally[k];

    // The seats, in the order they sat down, each in its own lane.
    const lanesUsed = { [-1]: new Set(), [1]: new Set() };
    for (const x of Array.isArray(e.seats) ? e.seats : []) {
      if (!x || typeof x.id !== 'string' || !x.id || seats.has(x.id) || (x.side !== -1 && x.side !== 1)) continue;
      if (!(Number.isInteger(x.lane) && x.lane >= 1 && x.lane <= LANES)) continue;
      const totals = totalsFrom(x.totals);
      if (!totals) continue;
      let lane = x.lane;
      if (lanesUsed[x.side].has(lane)) {
        const pick = pickLanes({ arena, side: x.side, taken: lanesUsed[x.side], count: 1, safe: () => true });
        if (!pick) continue;
        lane = pick[0];
      }
      const h = newHandle(handles, handleRng);
      if (h === null) continue;
      lanesUsed[x.side].add(lane);
      const s = seatUp({
        id: x.id, name: typeof x.name === 'string' ? x.name : null, squad: x.squad == null ? null : x.squad, skin: x.skin,
        rack: null, lastFireAt: Number.isFinite(x.lastFireAt) ? x.lastFireAt : null,
      }, null, x.side, lane, h);
      s.ammo = ammoFrom(x.ammo);
      s.totals = totals;
      s.connected = false;
      s.discAt = t;
    }
    // Who left before the restart.
    for (const x of Array.isArray(e.left) ? e.left : []) {
      if (!x || typeof x.id !== 'string' || !x.id || seats.has(x.id) || left.has(x.id)) continue;
      const totals = totalsFrom(x.totals);
      if (!totals) continue;
      const h = newHandle(handles, handleRng);
      if (h === null) continue;
      left.set(x.id, {
        id: x.id, h, name: typeof x.name === 'string' ? x.name : null, skin: 'olive', squad: null, side: null, lane: null, bot: false,
        totals, lastFireAt: null, firedAt: null, ammo: {}, hp: TANK_HP, alive: true, diedAt: null, respawnAt: null, stunUntil: 0,
        fuelBase: FUEL_MAX, releasedAt: t, restored: true,
      });
      owners.set(h, x.id);
    }
    // A hit that crossed a tick while a transition was playing is owed its
    // phase.
    if (state === 'fighting') checkPhase();
  }
  if (from !== null) restore(from);

  return fight;
}
