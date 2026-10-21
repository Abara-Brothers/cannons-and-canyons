// The five World Bosses as the server fights them (Plan S task S3; spec
// 3.0-3.5, 4.8, 5.8).
//
// The look, the phases' choreography and the poses are the approved art's
// (public/wb/boss-script.js moves the poses out of it). What the server adds
// is here: each weapon's marker, area, damage and lead, the weights it is
// drawn with in each phase and in the mega form, the minions, the ranged
// attack fired instead of a body attack at a far lane, and the cadence.
// Every fight, the developer test arenas and the tuning harness read this one
// table, so the fight the harness tunes is the fight players get.
//
// Units are the World Boss world's (49,800 x 5,520) and milliseconds. Every
// value is the spec's except those marked PROPOSAL (plan S): values the spec
// leaves to the build, which the plan's R11 has the build choose, mark and
// report to the owner. Nothing here reads a clock or draws a random number;
// the fight passes `now` and draws from server/worldboss/rng.js.
//
// The minions' sizes and flight heights and the Black Sun's pull on shells are
// imported, not copied: the client flies every shell exactly as the server did
// (spec 6.7), the minion test and the Black Sun's well included, so they live
// once in public/wb/wb-const.js for both (pre-flight ruling RL-8).

import { MINIONS, BLACK_SUN } from '../../public/wb/wb-const.js';

// Every arena, the harness and the developer test arenas share these objects,
// so one careless push or sort would change them for every fight at once.
const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- Cadence and waves (3.0, 4.8) ---------------------------------------------
// The boss never starts an attack sooner than 1.6 s after the previous one
// landed; phase 2 brings a minion wave every 18 s; once merged, the mega form
// draws a mega weapon 40% of the time and its phase's weapons otherwise.
export const ATTACK_GAP_MS = 1600;
export const MINION_WAVE_MS = 18000;
export const MEGA_DRAW = 0.4;

// ---- Minions (2.7, 5.8) -------------------------------------------------------
// A minion attacks a tank it touches, or one within 1,500 units (5.8).
// PROPOSAL (plan S): a minion attacks at most once every 3.0 s, and minions
// appear at the boss stage's two edges (x01 0.31 and 0.69 of the approved
// frame), the two sides in turn.
export const MINION_RANGE = 1500;
export const MINION_ATTACK_MS = 3000;
export const MINION_SPAWN_X = deepFreeze([22620, 27180]);

// ---- Weapons (3.1-3.5) ----------------------------------------------------------
// One row per weapon of the spec's tables:
//   marker   the warning's shape (the plan's R7): 'circle' (r), 'strip' along
//            the ground (len), 'line' a beam's path (len), 'beam' a vertical
//            beam (w wide), 'chain' the first tank struck;
//   count    [min, max] markers for one target, when it is more than one
//            (Railstorm's are one under each of up to 6 tanks);
//   dmg      damage to a tank inside the area at impact (before the harness's
//            per-level factor D); dmgEdge where it falls off to at the edge;
//   maxHits  how many of one attack's markers can hurt one tank: 1 ("max
//            one", 3.0) for all but the Shadow Meteors' "max two";
//   leadMs   from the marker appearing to the impact, never under 1.5 s
//            (MARKER_MIN_MS, answer 11). A tracking marker follows its tank
//            for followMs and locks lockBeforeMs before the impact;
//   body     one of the eight attacks of 3.0 that are the boss's own body or
//            tied to its stage, landing only inside the approved frame; at a
//            far lane (5-25) SUBSTITUTE fires instead;
//   show     false for the two attacks with no marker (Regolith Spit, Sun
//            Chakrams), where the visible projectile is the warning; Regolith
//            Spit thrown at a far lane shows its circles after all (3.0).
// PROPOSAL (plan S): where the spec says only "at least 1.5 s", the marker
// shows exactly 1.5 s before the impact, as the approved art's own markers do
// ("a red strip shows its path 1.5 s ahead", "Red line markers show every
// beam 1.5 s before it fires").
export const WEAPONS = deepFreeze({
  // Cratermaw (3.1). Regolith Spit's boulder is in the air ~2.2 s and splits
  // in three. Moon Slam leaps between x01 0.37 and 0.63 (PROPOSAL (plan S):
  // it lands at x 23,340 or 26,460). Undermine's circle hunts a tank 2.5 s,
  // locks, and the boss erupts 1.5 s later.
  regolith_spit: { boss: 'cratermaw', marker: 'circle', count: [3, 3], r: 450, dmg: 20, maxHits: 1, leadMs: 2200, show: false },
  drill_charge: { boss: 'cratermaw', marker: 'strip', len: 2200, dmg: 35, maxHits: 1, leadMs: 1500, body: true },
  moon_slam: { boss: 'cratermaw', marker: 'circle', r: 1100, dmg: 40, maxHits: 1, leadMs: 1500, landX: [23340, 26460], body: true },
  undermine: { boss: 'cratermaw', marker: 'circle', r: 700, dmg: 45, maxHits: 1, leadMs: 4000, track: { followMs: 2500, lockBeforeMs: 1500 }, body: true },
  orbital_drill: { boss: 'cratermaw', marker: 'beam', w: 600, dmg: 55, maxHits: 1, leadMs: 1500 },
  crown_grinder: { boss: 'cratermaw', marker: 'strip', len: 2600, dmg: 45, maxHits: 1, leadMs: 1500, body: true },

  // Crystal Scorpion (3.2). The Twin Stinger Beams are two crossing lines.
  shard_volley: { boss: 'scorpion', marker: 'strip', len: 2000, dmg: 35, maxHits: 1, leadMs: 1500 },
  stinger_laser: { boss: 'scorpion', marker: 'line', len: 2400, dmg: 40, maxHits: 1, leadMs: 1500 },
  ceiling_drop: { boss: 'scorpion', marker: 'circle', r: 1000, dmg: 50, maxHits: 1, leadMs: 1500, body: true },
  twin_stinger_beams: { boss: 'scorpion', marker: 'line', count: [2, 2], len: 2400, dmg: 45, maxHits: 1, leadMs: 1500 },
  claw_mortar: { boss: 'scorpion', marker: 'circle', count: [2, 3], r: 700, dmg: 40, maxHits: 1, leadMs: 1500 },

  // Neon Hydra (3.3). Neon Darts' 40 is the three darts together; a tank in
  // the EMP Pulse cannot drive for 3 s.
  neon_darts: { boss: 'hydra', marker: 'strip', len: 1800, dmg: 40, maxHits: 1, leadMs: 1500 },
  glitch_missiles: { boss: 'hydra', marker: 'circle', count: [2, 3], r: 800, dmg: 45, maxHits: 1, leadMs: 1500 },
  emp_pulse: { boss: 'hydra', marker: 'strip', len: 3000, dmg: 20, maxHits: 1, leadMs: 1500, stunMs: 3000 },
  laser_grid: { boss: 'hydra', marker: 'line', count: [3, 5], len: 2000, dmg: 45, maxHits: 1, leadMs: 1500 },

  // Stormwing (3.4). Broadside is five circles in a fan. Chain Lightning
  // strikes one tank for 40, then every tank within 800 of a struck tank for
  // 30, chained: 800 is below the 900-unit lane spacing, so tanks at their
  // own lanes break the chain. Railstorm puts a circle under each of up to 6
  // tanks; each follows its tank 1.0 s and locks 1.5 s before it fires.
  broadside: { boss: 'stormwing', marker: 'circle', count: [5, 5], r: 600, dmg: 35, maxHits: 1, leadMs: 1500 },
  carpet_bomb: { boss: 'stormwing', marker: 'strip', len: 3200, dmg: 45, maxHits: 1, leadMs: 1500, body: true },
  chain_lightning: { boss: 'stormwing', marker: 'chain', dmg: 40, maxHits: 1, leadMs: 1500, chain: { first: 40, next: 30, reach: 800 } },
  railstorm: { boss: 'stormwing', marker: 'circle', count: [1, 6], r: 650, dmg: 45, maxHits: 1, leadMs: 2500, track: { followMs: 1000, lockBeforeMs: 1500 } },

  // Eclipse Warden (3.5). Each Sunfire Orb leaves a flame patch that bites 8
  // every 2 s for 6 s (PROPOSAL (plan S): the patch is r 700, the orb's own
  // circle). Temple Stomp puts a strip on each side, Corona Flare one on each
  // flank. The Shadow Meteors fall 0.4 s apart. The Black Sun's circle shows
  // when its pull starts, 3 s before the burst; for those 3 s it drags tanks
  // within 2,400 toward it at 350 units a second and bends player shells
  // (wb-const.js BLACK_SUN, the well the shot simulation adds); its damage
  // falls from 60 at the centre to 20 at the edge. The two Sun Chakrams arc
  // across the near flanks in 1.6 s, each landing in a circle of r 500.
  sunfire_orbs: { boss: 'warden', marker: 'circle', count: [2, 3], r: 700, dmg: 40, maxHits: 1, leadMs: 1500, patch: { dmg: 8, everyMs: 2000, forMs: 6000, r: 700 } },
  temple_stomp: { boss: 'warden', marker: 'strip', count: [2, 2], len: 2000, dmg: 40, maxHits: 1, leadMs: 1500, body: true },
  corona_flare: { boss: 'warden', marker: 'strip', count: [2, 2], len: 2400, dmg: 35, maxHits: 1, leadMs: 1500 },
  shadow_meteors: { boss: 'warden', marker: 'circle', count: [4, 6], r: 600, dmg: 45, maxHits: 2, leadMs: 1500, apartMs: 400 },
  black_sun: { boss: 'warden', marker: 'circle', r: 1600, dmg: 60, dmgEdge: 20, maxHits: 1, leadMs: 3000, pull: { r: BLACK_SUN.r, speed: 350, shellG: BLACK_SUN.g } },
  sun_chakrams: { boss: 'warden', marker: 'circle', count: [2, 2], r: 500, dmg: 30, maxHits: 1, leadMs: 1600, body: true, show: false },
});

// ---- The bosses (3.1-3.5) -------------------------------------------------------
// For each boss: its weak spot, each phase's weapons with the weights they
// are drawn with, the mega form's own weapons, and its minion.
//
// weak says when the spec opens or brightens the weak spot. A direct hit
// inside the weak circle always doubles; when it is open, the boss script
// widens the circle (R16), so the server only records the attacks that open
// it. The mega form's weak spot stays open (3.0).
//
// A minion heads for the nearest tank at speed units a second and, within
// MINION_RANGE, fires its bolt: a short mini-marker (k, len, ms) then dmg.
// The Driller has no bolt: it crawls to a tank and drills it, contactDps a
// second while it touches. size (in tank heights) and flyY (how high it
// flies) are wb-const.js's.
const minion = (id, speed, dmg, marker, extra = {}) => ({ id, speed, size: MINIONS[id].size, flyY: MINIONS[id].flyY, dmg, marker, ...extra });

export const BOSSES = deepFreeze({
  cratermaw: {
    weak: { spot: 'reactor core', opensAfter: 'undermine', openMs: 3000 },
    phases: {
      1: [{ w: 'regolith_spit', weight: 0.6 }, { w: 'drill_charge', weight: 0.4 }],
      2: [{ w: 'moon_slam', weight: 1 }],
      3: [{ w: 'undermine', weight: 1 }],
    },
    mega: [{ w: 'orbital_drill', weight: 0.5 }, { w: 'crown_grinder', weight: 0.5 }],
    minion: minion('driller', 300, 0, null, { contactDps: 6 }),
  },
  scorpion: {
    weak: { spot: 'crystal core', opensAfter: 'ceiling_drop' },
    phases: {
      1: [{ w: 'shard_volley', weight: 1 }],
      2: [{ w: 'stinger_laser', weight: 1 }],
      3: [{ w: 'ceiling_drop', weight: 1 }],
    },
    mega: [{ w: 'twin_stinger_beams', weight: 0.5 }, { w: 'claw_mortar', weight: 0.5 }],
    minion: minion('scorpling', 400, 10, { k: 'strip', len: 500, ms: 800 }),
  },
  hydra: {
    weak: { spot: 'middle head core', brighterInPhase: 3 },
    phases: {
      1: [{ w: 'neon_darts', weight: 1 }],
      2: [{ w: 'neon_darts', weight: 1 }],
      3: [{ w: 'glitch_missiles', weight: 0.65 }, { w: 'emp_pulse', weight: 0.35 }],
    },
    mega: [{ w: 'laser_grid', weight: 1 }],
    minion: minion('spark_snake', 450, 10, { k: 'strip', len: 400, ms: 600 }),
  },
  stormwing: {
    weak: { spot: 'chest turbine' },
    phases: {
      1: [{ w: 'broadside', weight: 1 }],
      2: [{ w: 'carpet_bomb', weight: 1 }],
      3: [{ w: 'chain_lightning', weight: 1 }],
    },
    mega: [{ w: 'railstorm', weight: 1 }],
    minion: minion('wingling', 500, 10, { k: 'strip', len: 500, ms: 800 }),
  },
  warden: {
    weak: { spot: 'eclipse core', brighterInPhase: 3 },
    phases: {
      1: [{ w: 'sunfire_orbs', weight: 0.55 }, { w: 'temple_stomp', weight: 0.45 }],
      2: [{ w: 'corona_flare', weight: 1 }],
      3: [{ w: 'sunfire_orbs', weight: 0.4 }, { w: 'shadow_meteors', weight: 0.6 }],
    },
    mega: [{ w: 'black_sun', weight: 0.65 }, { w: 'sun_chakrams', weight: 0.35 }],
    minion: minion('sentinel', 250, 10, { k: 'strip', len: 500, ms: 800 }),
  },
});

// ---- The reach rule (3.0) ---------------------------------------------------------
// A body attack drawn for a target in a far lane is fired at that tank as the
// boss's ranged attack instead, with that attack's own look, marker, area and
// damage, so no lane is ever out of the boss's reach and the approved
// choreography stays as it is. The Neon Hydra throws everything and needs no
// row.
export const SUBSTITUTE = deepFreeze({
  drill_charge: 'regolith_spit', moon_slam: 'regolith_spit', undermine: 'regolith_spit', crown_grinder: 'orbital_drill',
  ceiling_drop: 'stinger_laser', carpet_bomb: 'broadside', temple_stomp: 'sunfire_orbs', sun_chakrams: 'black_sun',
});

// ---- Cadence with the crowd (3.0, 4.8) ------------------------------------------
const crowdOf = (n, what) => {
  if (!(Number.isSafeInteger(n) && n >= 0)) throw new RangeError(`${what}: nAct must be a whole number of 0 or more, got ${n}`);
  return n;
};

// The time from one attack's start to the next, in whole milliseconds:
// base[phase] x level[level] x max(crowdMin, 1 - crowdStep x (nAct - 1)),
// from the cadence the harness solved (tuning.json; spec 3.0's values to
// start with). The tuning is passed in, never defaulted, so a fight can never
// quietly run on a cadence other than the file's. With nobody active the
// boss does not attack at all (4.8); asked anyway, it answers one player's
// interval, so a crowd only ever makes the boss quicker.
export function attackInterval(phase, level, nAct, tuning) {
  const c = tuning && tuning.cadence;
  if (!c) throw new TypeError('attackInterval: pass the tuning (server/worldboss/tuning.json), whose cadence it reads');
  if (phase !== 1 && phase !== 2 && phase !== 3) throw new RangeError(`attackInterval: phase must be 1, 2 or 3, got ${phase}`);
  if (!(Number.isInteger(level) && level >= 1 && level <= 5)) throw new RangeError(`attackInterval: level must be 1 to 5, got ${level}`);
  const n = Math.max(1, crowdOf(nAct, 'attackInterval'));
  return Math.round(c.base[phase - 1] * c.level[level - 1] * Math.max(c.crowdMin, 1 - c.crowdStep * (n - 1)));
}

// How many tanks one attack aims at (one marker set each): one more for every
// six more players, at most five, and none with nobody active.
export function targetsPerAttack(nAct) {
  return Math.min(5, 1 + Math.floor((crowdOf(nAct, 'targetsPerAttack') - 1) / 6));
}

// Phase 2's minion waves, every MINION_WAVE_MS: how many a wave brings, and
// how many may be alive at once (never more than wb-const.js MINIONS_MAX, 10).
export function minionWave(nAct) {
  const n = crowdOf(nAct, 'minionWave');
  return { count: Math.min(6, 1 + Math.floor(n / 4)), maxAlive: Math.min(10, 2 + Math.floor(n / 3)) };
}
