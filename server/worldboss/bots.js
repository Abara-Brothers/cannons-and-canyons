// World Boss computer tanks (Plan S task S12; spec 4.4, 4.5, 5.11).
//
// One computer tank is a player the server plays itself: the Developer's
// test crowd (CPU 1 ... CPU 49, 5.11) and every player of the tuning harness
// (4.5) are these. It takes part through the fight's own inputs, as a person
// would through their socket: it fires, drives and nothing else, and every
// rule the fight holds a player to (the reload, the specials, the stretch of
// band, the fuel) holds it too. So the harness tunes the bosses on the fight
// players get, and a test crowd shows a developer the boss a real crowd
// would face.
//
// How it plays is its profile (4.4, PROFILES below). The table gives the
// numbers; how a bot acts on them is this file's, and every such choice is
// marked PROPOSAL (plan S) for the owner, as the plan's R11 asks:
//   - it fires once its 5 s reload is over, after a delay of fireAfter
//     [mean, spread] ms. PROPOSAL (plan S): the spec's "0.9 +- 0.4 s" as a
//     delay drawn evenly between mean - spread and mean + spread;
//   - it plays by what a player can see (spec 4.4, ruling C10-N36), two
//     rules:
//     (1) no shot at a hidden body. When its reload and delay are over and
//         the boss's body is hidden (the pose says hidden: Cratermaw
//         burrowed, drawn as nothing), it does not fire: it looks again a
//         retry step (RETRY_MS) later, and again, and fires at the first
//         look that finds the body showing, aimed at the pose of that
//         moment. It never fires sooner than its reload and delay allow,
//         and nothing is drawn while it waits. PROPOSAL (plan S): it looks
//         again RETRY_MS after each look (at its first step from then), not
//         at every step; that is the S24b brief's bound, a shot "no later
//         than its retry step" after the body shows;
//     (2) the weak-spot share counts only exposed moments. It aims at the
//         weak spot weakFrac of the shots it fires while the weak spot is
//         exposed (weakSpotAt says exposed: true), and at the body
//         otherwise. The target stream is drawn once for each shot fired
//         while the weak spot is exposed, and never otherwise; a skilled
//         bot's special fired while it is exposed, which goes to the weak
//         spot (below), draws nothing from it either;
//   - it aims as the boss stands when it fires, with the solver (aim.js),
//     and misses by its angle error, errorDeg (a normal spread, in
//     degrees). PROPOSAL (plan S): "a point on the boss's body" (5.11) is
//     the centre the boss script poses it at, the point a player aims for;
//   - specials: 'weak' (spec 4.4, ruling C10-N37) saves its specials for the
//     moment the weak spot is most open. It fires a special only while the
//     weak spot is exposed, and then at the weak spot; but at a boss whose
//     weak spot is never exposed more (ALWAYS_OPEN below: open all the time,
//     spec 2.8), every shot is that moment, so there it fires a special on
//     every shot while it has one loaded, aimed as its other shots are (at
//     the body: the weak-spot share counts only exposed moments, rule (2)),
//     and draws nothing from the target stream or for the choice to use
//     one. A number is the share of shots fired with a special while it has
//     one left. PROPOSAL (plan S): which special is drawn evenly from those
//     it has shots of;
//   - dodge [chance, reactMs]: when it is inside a shown marker, it decides
//     once, at that chance, whether to dodge it; a dodge starts reactMs after
//     the marker showed (or after it drove into it) and drives out of the
//     marker the nearer way it can go, and it stays out until the attack has
//     landed. PROPOSAL (plan S): one choice an attack; a tracking marker
//     only once it locks; a chain (no area on the ground) is never dodged;
//   - when not dodging, it drives to a supply crate within 2,000 units that
//     its stretch of band reaches, the nearest first; otherwise it keeps to
//     its own lane (4.4: the cautious case, since a player who drives closer
//     only hits more often). PROPOSAL (plan S): the 2,000 is measured from
//     where the tank stands, so one crate can lead it on to the next;
//   - PROPOSAL (plan S): fuel comes back only while the drive is let go
//     (2.5), so it sets off to a crate or back to its lane only with the fuel
//     for the whole way (or a full tank, for a way longer than a tank), and
//     waits for it otherwise; a dodge goes at once on whatever fuel it has.
// It never joins or leaves: the event (S14) or the harness seats it, under
// its identity, and lets it go.
//
// createBot({ id, profile, rng, fight, script, boss }) -> { step(now) }
//   id       the identity it is seated under in this fight;
//   profile  'skilled', 'typical' or 'poor', or a profile of their shape;
//   rng      its own seeded stream (rng.js); it forks one stream for each
//            kind of choice, so a change to how it makes one choice moves
//            none of the others;
//   fight    the fight it sits in (fight.js createFight), as the event holds
//            it: fire, drive, step, seatOf, crates, state, startAt, arena,
//            bossId and rec;
//   script   the boss script module (public/wb/boss-script.js, or the
//            suites' stub), the one the fight was made with;
//   boss     the fight's boss id.
// step(now) brings the fight up to now, looks at the arena as it stands and
// acts. Stepped on the fight's drive beat (every 45 ms, DRIVE_TICK_MS), a bot
// stops a drive within a tick of where it meant to; stepped less often, it
// may overrun its lane by what its tank drives between two steps, and then
// rests where it stopped instead of driving to and fro across it.
//
// Where the boss stands: the bot keeps its own copy of the boss script, made
// from the fight's records exactly as a joining client makes one from its
// snapshot (createScript with the records), so it sees the boss where every
// screen does. A minion's attack records are left out of the copy, as the
// fight leaves them out of its own (they never move the boss). The copy is
// made again only when the records have changed, and one copy serves every
// bot of the same fight.
//
// Pure, like the rest of the fight code: it never reads a clock, waits or
// draws a number of its own. Time comes in as now and every choice is drawn
// from its rng stream, so a harness run, and a test crowd, repeat from their
// seeds.

import { band, gravityMul, laneX } from '../../public/wb/arena-ground.js';
import { BOSSES, WB_FX, WB_FW, WB_H, COOLDOWN_MS, DRIVE_STEP, FUEL_MAX, CRATE_PICK_R } from '../../public/wb/wb-const.js';
import { footprint } from './lanes.js';
import { solveAim, jitter } from './aim.js';

// Every bot of every fight shares these objects, so one careless change would
// change them all.
const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- The profiles (4.4) -------------------------------------------------------------
// The spec's table, as it stands: the aim error in degrees; the delay after
// the reload as [mean, spread] ms; the share of shots at the weak spot; the
// chance of dodging a marker it is in and the time it takes to react, in ms;
// and when it fires its specials.
export const PROFILES = deepFreeze({
  skilled: { errorDeg: 3.5, fireAfter: [500, 200], weakFrac: 0.6, dodge: [0.9, 350], specials: 'weak' },
  typical: { errorDeg: 8, fireAfter: [900, 400], weakFrac: 0.35, dodge: [0.7, 500], specials: 0.3 },
  poor: { errorDeg: 15, fireAfter: [1600, 700], weakFrac: 0.15, dodge: [0.4, 800], specials: 0.3 },
});

// 4.4: every bot drives to a crate within 2,000 units when not dodging.
const CRATE_REACH = 2000;
// A shot it could not aim (no angle reaches) or the fight refused is tried
// again this long after, rather than at every step. PROPOSAL (plan S). A
// hidden body is looked at again this long after too (the header's rule (1)).
const RETRY_MS = 500;
// A tank drives a whole step (60) a tick, so it can only stop within half a
// step of a point that is not a whole number of steps away.
const HOME_SLACK = DRIVE_STEP / 2;

// ---- Bosses whose weak spot is open all the time (spec 2.8, 4.4; ruling C10-N37) ----
// DERIVED from public/wb/boss-script.js weakSpotAt: the Neon Hydra's
// (:3096) and Stormwing's (:3889) answer exposed: false always, since a hit
// there does double damage always and nothing in the art opens it more.
// Cratermaw, the Crystal Scorpion and the Eclipse Warden have moments it is
// exposed more. A skilled bot at a boss in this set uses its specials on
// every shot (the header's specials). Read-only: every bot of every fight
// shares it, so adding to it throws. wb_wire drives all five bosses' real
// scripts through every phase and the mega form to hold this set to the
// script.
const readOnlySet = (items) => {
  const s = new Set(items);
  const no = () => { throw new TypeError('ALWAYS_OPEN is read-only'); };
  s.add = no; s.delete = no; s.clear = no;
  return Object.freeze(s);
};
export const ALWAYS_OPEN = readOnlySet(['hydra', 'stormwing']);

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const within = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A profile by name, or one of the same shape (the harness's own, a suite's).
// A profile that is not one is a wiring fault, found when the bot is made.
function profileOf(profile) {
  const p = typeof profile === 'string' ? (has(PROFILES, profile) ? PROFILES[profile] : null) : profile;
  const pair = (v) => Array.isArray(v) && v.length === 2;
  const good = !!p && typeof p === 'object'
    && within(p.errorDeg, 0, 180)
    && pair(p.fireAfter) && within(p.fireAfter[1], 0, Infinity) && within(p.fireAfter[0], p.fireAfter[1], Infinity)
    && within(p.weakFrac, 0, 1)
    && pair(p.dodge) && within(p.dodge[0], 0, 1) && within(p.dodge[1], 0, Infinity)
    && (p.specials === 'weak' || within(p.specials, 0, 1));
  if (!good) throw new RangeError(`createBot: profile is one of ${Object.keys(PROFILES).join(', ')}, or a profile of their shape, not ${JSON.stringify(profile)}`);
  return p;
}

// ---- The boss as the bots see it ----------------------------------------------------
// One copy of the boss script for each fight's records, made again when they
// change. What can change them: a record appended to phases, size, attacks or
// stages (a tracking marker's lock and a cancel are new records, never an
// edit; the damage stage, ruling C10-N13 A1, moves the boss's hit volumes),
// the merge's and the end's moments set once, and the pose generation. A
// minion's records come and go, but they are never in the copy. Keyed on the
// records object, so a fight that is let go takes its copy with it.
const COPIES = new WeakMap();
function bossCopy(fight, script, boss, minionWeapon) {
  const r = fight.rec;
  let n = 0;
  for (const a of r.attacks) if (a.weapon !== minionWeapon) n++;
  const key = `${r.gen}|${n}|${r.phases.length}|${r.size.length}|${r.stages.length}|${r.megaAt}|${r.end ? r.end.at : ''}`;
  const had = COPIES.get(r);
  if (had && had.key === key && had.script === script) return had.s;
  // Its own copy of the records: the script may keep what it is given, and
  // the fight goes on appending to its own.
  const records = structuredClone({
    seed: r.seed, openAt: r.openAt, startAt: r.startAt, size: r.size, phases: r.phases, stages: r.stages,
    attacks: r.attacks.filter((a) => a.weapon !== minionWeapon), megaAt: r.megaAt, end: r.end, gen: r.gen,
  });
  const s = script.createScript({ bossId: boss, seed: r.seed, openAt: r.openAt }, records);
  COPIES.set(r, { key, script, s });
  return s;
}

// ---- Stretches of band (5.4, 5.6) ----------------------------------------------------
// A tank drives only along the stretch of its band it stands on: the band cut
// at each of its gaps (Skyline's roof gaps), ends included, as the fight cuts
// it. The one holding x, or, were a tank ever off them all, the nearest.
function stretchesOf(b) {
  const gaps = [...b.gaps].sort((p, q) => p[0] - q[0]);
  const out = [];
  let from = b.x0;
  for (const [g0, g1] of gaps) { out.push([from, g0]); from = g1; }
  out.push([from, b.x1]);
  return out;
}
function stretchAt(list, x) {
  let best = null, gap = Infinity;
  for (const r of list) {
    if (x >= r[0] && x <= r[1]) return r;
    const d = Math.min(Math.abs(x - r[0]), Math.abs(x - r[1]));
    if (d < gap) { best = r; gap = d; }
  }
  return best;
}

export function createBot({ id, profile, rng, fight, script, boss } = {}) {
  if (typeof id !== 'string' || !id) throw new TypeError('createBot: id is the identity the bot is seated under');
  const prof = profileOf(profile);
  if (!rng || typeof rng.fork !== 'function') throw new TypeError('createBot: rng is a seeded stream (rng.js), which the bot forks');
  if (!fight || !['fire', 'drive', 'step', 'seatOf', 'crates'].every((f) => typeof fight[f] === 'function')
    || !fight.rec || !Array.isArray(fight.rec.attacks)) {
    throw new TypeError('createBot: fight is the fight the bot sits in (fight.js createFight)');
  }
  if (!script || !['createScript', 'poseAt', 'weakSpotAt'].every((f) => typeof script[f] === 'function')) {
    throw new TypeError('createBot: script is the boss script module (createScript, poseAt, weakSpotAt)');
  }
  if (typeof boss !== 'string' || !has(BOSSES, boss)) throw new RangeError(`createBot: boss is a boss id, not ${String(boss)}`);
  if (fight.bossId !== boss) throw new RangeError(`createBot: the fight's boss is ${fight.bossId}, not ${boss}`);

  const arenaId = fight.arena;
  const gm = gravityMul(arenaId);
  const minionWeapon = `minion_${BOSSES[boss].minion}`;
  const STRETCHES = { [-1]: stretchesOf(band(arenaId, -1)), [1]: stretchesOf(band(arenaId, 1)) };
  const R = {
    fire: rng.fork('fire'), target: rng.fork('target'), special: rng.fork('special'),
    aim: rng.fork('aim'), dodge: rng.fork('dodge'),
  };

  let readyFor = null;      // the reload's end the current delay was drawn for
  let fireAt = null;        // when it fires next
  let retryAt = null;       // when it tries again after a shot it could not make
  const decided = new Map(); // attack id -> {dodge, reactAt, until}: one choice an attack
  let lastStepAt = -Infinity;
  let driveGoal = null;     // where the drive held now is for (null: none held)
  let homeBound = false;    // the drive held now is the drive back to its lane
  let rest = null;          // how far from its lane it overran and came to rest (step())

  // ---- Firing -------------------------------------------------------------------------
  // The reload ends 5 s after the last fire taken; before its first shot, when
  // the fight starts (or when it sat down, after that). One delay is drawn
  // for each reload, so stepping it more or less often does not change when
  // it fires (to a step).
  function shoot(now, s) {
    const readyAt = s.lastFireAt === null ? Math.max(fight.startAt, s.seatedAt) : s.lastFireAt + COOLDOWN_MS;
    if (readyAt !== readyFor) {
      readyFor = readyAt;
      const [mean, spread] = prof.fireAfter;
      fireAt = readyAt + mean + (2 * R.fire.next() - 1) * spread;
      retryAt = null;
    }
    if (now < fireAt || (retryAt !== null && now < retryAt)) return;

    // THE AIM ASKS THE BOSS'S GEOMETRY, which can throw on a pose nobody
    // tested (rulings C10-N3, C10-N13 section 6 S23 (2); fight.js's guard on
    // the shot test has the reasons). A bot is seated in a real arena, and a
    // throw here would leave the beat it was stepped in, so a pose that throws
    // is a shot it cannot make now: it tries again after RETRY_MS, as it does
    // for a shot it cannot reach. The fight's own guard logs the fault.
    let bs, body, weak;
    try { bs = bossCopy(fight, script, boss, minionWeapon); body = script.poseAt(bs, now); weak = script.weakSpotAt(bs, now); } catch { retryAt = now + RETRY_MS; return; }
    // NO SHOT AT A HIDDEN BODY (spec 4.4, ruling C10-N36): no player can
    // aim at a boss drawn as nothing. It looks again a retry step later,
    // before any draw, so the wait moves none of its streams.
    if (body.hidden === true) { retryAt = now + RETRY_MS; return; }
    const loaded = Object.keys(s.ammo).filter((w) => s.ammo[w] > 0);
    let w = 'cannon';
    let atWeak = null;
    if (prof.specials === 'weak') {
      if (weak.exposed === true && loaded.length) { w = R.special.pick(loaded); atWeak = true; }
      // A WEAK SPOT OPEN ALL THE TIME (spec 4.4, ruling C10-N37): every shot
      // is the moment to use a special. Aimed as any other shot (atWeak is
      // left to the rule below, which draws nothing while not exposed).
      else if (loaded.length && ALWAYS_OPEN.has(boss)) w = R.special.pick(loaded);
    } else if (loaded.length && R.special.next() < prof.specials) {
      w = R.special.pick(loaded);
    }
    // THE WEAK-SPOT SHARE COUNTS ONLY EXPOSED MOMENTS (spec 4.4, ruling
    // C10-N36): the target stream is drawn only while the weak spot is
    // exposed; otherwise it aims at the body and draws nothing.
    if (atWeak === null) atWeak = weak.exposed === true && R.target.next() < prof.weakFrac;
    const pose = atWeak ? weak : body;
    const to = { x: WB_FX + pose.x01 * WB_FW, y: pose.y01 * WB_H };
    const f = to.x >= s.x ? 1 : -1;
    const from = { x: s.x, y: s.y };
    let sol = solveAim({ from, to, facing: f, gravityMul: gm, weapon: w });
    // No special in the World Boss rack flies differently from the Cannon
    // today; one that did and could not reach is not wasted.
    if (!sol && w !== 'cannon') { w = 'cannon'; sol = solveAim({ from, to, facing: f, gravityMul: gm, weapon: w }); }
    if (!sol) { retryAt = now + RETRY_MS; return; }
    const { a, p } = jitter(sol, prof.errorDeg, R.aim);
    const res = fight.fire(id, { w, a, p, f }, now);
    retryAt = res && res.ok ? null : now + RETRY_MS;
  }

  // ---- Markers (R7, R8) ------------------------------------------------------------------
  // The areas it is keeping out of now: those of every live marker it chose
  // to dodge, from the moment it reacts until the attack lands; null when
  // there are none. A marker counts once it shows (a tracking marker once it
  // locks: before that it follows its tank, and no drive gets out from under
  // it); a cancelled attack, one with no marker shown, and a chain (no area
  // on the ground) count for nothing. The choice is made the first time it
  // is inside one of an attack's markers, at the profile's chance, and kept.
  function keepOut(now, x) {
    const byId = new Map();
    for (const a of fight.rec.attacks) byId.set(a.id, a);
    const spans = [];
    for (const a of byId.values()) {
      if (a.cancel || !(a.impactAt > now) || a.show === false || !Array.isArray(a.markers)) continue;
      const shownAt = a.track ? a.lockAt : (Number.isFinite(a.markerAt) ? a.markerAt : a.t0);
      if (!Number.isFinite(shownAt) || now < shownAt) continue;
      const own = a.markers.map(footprint).filter(Boolean);
      if (!own.length) continue;
      let choice = decided.get(a.id);
      if (!choice) {
        if (!own.some(([lo, hi]) => x >= lo && x <= hi)) continue;
        // It reacts from the moment it could first have seen itself inside:
        // when the marker showed, or its last look before it found itself
        // inside, whichever was later.
        choice = { dodge: R.dodge.next() < prof.dodge[0], reactAt: Math.max(shownAt, lastStepAt) + prof.dodge[1], until: a.impactAt };
        decided.set(a.id, choice);
      }
      if (choice.dodge && now >= choice.reactAt) spans.push(...own);
    }
    for (const [k, c] of decided) if (c.until <= now) decided.delete(k);
    return spans.length ? spans : null;
  }

  // The nearest point just outside every one of the areas, on the stretch;
  // null when the stretch has none (the way out runs off it).
  function wayOut(x, spans, lo, hi) {
    let best = null;
    for (const [a, b] of spans) {
      for (const c of [a - 1, b + 1]) {
        if (c < lo || c > hi || spans.some(([p, q]) => c >= p && c <= q)) continue;
        if (best === null || Math.abs(c - x) < Math.abs(best - x)) best = c;
      }
    }
    return best;
  }

  // ---- Driving (5.6) ------------------------------------------------------------------------
  // Dodging first; then the nearest crate within 2,000 that its stretch
  // reaches (within 400 of it, where the fight hands it over); then its own
  // lane. Only a change of drive is sent, as a person's thumb would.
  function move(now, s) {
    const [lo, hi] = stretchAt(STRETCHES[s.side], s.x);
    let d = 0;
    let goal = null;          // where this drive is for
    let urgent = false;       // a dodge
    let home = false;
    const spans = keepOut(now, s.x);
    if (spans) {
      // Inside one: out the nearer way. Outside them all: stay put until they
      // have landed, rather than drive back in.
      urgent = true;
      if (spans.some(([a, b]) => s.x >= a && s.x <= b)) {
        goal = wayOut(s.x, spans, lo, hi);
        if (goal !== null) d = Math.sign(goal - s.x);
      }
      rest = null;
    } else {
      for (const c of fight.crates()) {
        if (Math.abs(c.x - s.x) > CRATE_REACH) continue;
        const g = clamp(c.x, lo, hi);
        if (Math.abs(g - c.x) > CRATE_PICK_R) continue;   // across a gap or the boss's stage
        if (goal === null || Math.abs(g - s.x) < Math.abs(goal - s.x)) goal = g;
      }
      if (goal !== null) {
        d = Math.sign(goal - s.x);
        rest = null;
      } else {
        // Its lane. Driving back, it lets go once within half a step, or once
        // it has gone past (stepped less often than the drive's beat): then
        // it rests where it stopped, and only drives again if it is pushed
        // further from its lane than that.
        home = true;
        const lane = clamp(laneX(fight.arena, s.side, s.lane), lo, hi);
        const dx = lane - s.x;
        if (homeBound && s.d !== 0) {
          if (Math.sign(dx) === s.d && Math.abs(dx) > HOME_SLACK) { d = s.d; goal = lane; }
          else rest = Math.sign(dx) === -s.d ? Math.abs(dx) : null;
        } else if (Math.abs(dx) > Math.max(HOME_SLACK, rest === null ? 0 : rest)) {
          d = Math.sign(dx);
          goal = lane;
        }
      }
    }
    // Fuel (2.5): it comes back only while the drive is let go. A drive that
    // has stopped short with its tank empty is let go, so it can. A new drive
    // (from standing, turning round, or off to somewhere else) that is not a
    // dodge starts only with the fuel for the whole way there, or a full tank
    // when the way is longer, so the bot never creeps a step at a time and
    // never sets off on a way it cannot finish when it could have waited; a
    // dodge goes on whatever fuel it has.
    if (d !== 0) {
      const stalled = s.d !== 0 && s.nextDriveAt === null;
      const fresh = d !== s.d || goal !== driveGoal;
      const need = urgent ? DRIVE_STEP : Math.min(FUEL_MAX, Math.max(DRIVE_STEP, Math.abs(goal - s.x)));
      if (stalled || (fresh && s.fuel < need)) d = 0;
    }
    driveGoal = d !== 0 ? goal : null;
    homeBound = home && d !== 0;
    if (d !== s.d) fight.drive(id, d, now);
  }

  return Object.freeze({
    step(now) {
      if (!Number.isFinite(now)) throw new RangeError(`bot step: now must be a time in milliseconds, not ${String(now)}`);
      fight.step(now);
      const s = fight.seatOf(id);
      if (s) {
        const state = fight.state;
        if (state === 'ending' || state === 'closed') {
          if (s.d !== 0) fight.drive(id, 0, now);
        } else if (s.alive) {
          if (state === 'fighting') shoot(now, s);
          move(now, s);
        }
      }
      lastStepAt = now;
    },
  });
}
