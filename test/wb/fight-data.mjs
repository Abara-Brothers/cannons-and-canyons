// wb_fight section: boss data, the starting tuning, cadence and the seeded
// streams (Plan S task S3; spec 3.0-3.5, 4.2, 4.5, 4.8).
//
// server/worldboss/bosses.js is the spec's tables turned into data, and every
// later fight task reads it: the attacks (S9) take their markers, areas,
// damage, leads and weights from it, the minions (S10) their speeds and bolts,
// the harness (S24) its cadence. So this section holds the data to the spec
// row by row, written out again here from spec 3.1-3.5 rather than read back
// from the module, so a slip in either place shows up as a difference.
//
// server/worldboss/rng.js gives every fight, the harness and the computer
// tanks their randomness from a seed, so a fight can be run again from its
// seed. The last case keeps the fight code free of anything that would break
// that: a clock, a timer or an unseeded random number.
//
// The case labels and their count (11) are the plan's; later tasks' running
// totals count on them.
import { readFileSync, existsSync } from 'node:fs';
import {
  BOSSES, WEAPONS, SUBSTITUTE, attackInterval, targetsPerAttack, minionWave,
  ATTACK_GAP_MS, MINION_WAVE_MS, MINION_ATTACK_MS, MINION_RANGE, MINION_SPAWN_X, MEGA_DRAW,
} from '../../server/worldboss/bosses.js';
import { makeRng } from '../../server/worldboss/rng.js';
import * as C from '../../public/wb/wb-const.js';

const BOSS_IDS = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
const SRC = (f) => new URL(`../../server/worldboss/${f}`, import.meta.url);

// Spec 3.1-3.5, one row per weapon: marker, area (r for a circle, len for a
// strip or a line, w for the orbital beam), damage, how many markers one
// target gets, and the lead from marker to impact (MARKER_MIN_MS 1,500 unless
// the spec times it: Regolith Spit's ~2.2 s flight, Undermine's 2.5 s track
// then 1.5 s, Railstorm's 1.0 s then 1.5 s, the Black Sun's 3 s pull, the Sun
// Chakrams' 1.6 s arc). maxHits is 1 for every weapon ("max one", 3.0) but
// the Shadow Meteors' "max two". body marks the eight attacks of 3.0 that
// land only inside the approved frame; show: false the two with no marker.
const WANT_WEAPONS = {
  regolith_spit: { boss: 'cratermaw', marker: 'circle', count: [3, 3], r: 450, dmg: 20, maxHits: 1, leadMs: 2200, show: false },
  drill_charge: { boss: 'cratermaw', marker: 'strip', len: 2200, dmg: 35, maxHits: 1, leadMs: 1500, body: true },
  moon_slam: { boss: 'cratermaw', marker: 'circle', r: 1100, dmg: 40, maxHits: 1, leadMs: 1500, landX: [23340, 26460], body: true },
  undermine: { boss: 'cratermaw', marker: 'circle', r: 700, dmg: 45, maxHits: 1, leadMs: 4000, track: { followMs: 2500, lockBeforeMs: 1500 }, body: true },
  orbital_drill: { boss: 'cratermaw', marker: 'beam', w: 600, dmg: 55, maxHits: 1, leadMs: 1500 },
  crown_grinder: { boss: 'cratermaw', marker: 'strip', len: 2600, dmg: 45, maxHits: 1, leadMs: 1500, body: true },

  shard_volley: { boss: 'scorpion', marker: 'strip', len: 2000, dmg: 35, maxHits: 1, leadMs: 1500 },
  stinger_laser: { boss: 'scorpion', marker: 'line', len: 2400, dmg: 40, maxHits: 1, leadMs: 1500 },
  ceiling_drop: { boss: 'scorpion', marker: 'circle', r: 1000, dmg: 50, maxHits: 1, leadMs: 1500, body: true },
  twin_stinger_beams: { boss: 'scorpion', marker: 'line', count: [2, 2], len: 2400, dmg: 45, maxHits: 1, leadMs: 1500 },
  claw_mortar: { boss: 'scorpion', marker: 'circle', count: [2, 3], r: 700, dmg: 40, maxHits: 1, leadMs: 1500 },

  neon_darts: { boss: 'hydra', marker: 'strip', len: 1800, dmg: 40, maxHits: 1, leadMs: 1500 },
  glitch_missiles: { boss: 'hydra', marker: 'circle', count: [2, 3], r: 800, dmg: 45, maxHits: 1, leadMs: 1500 },
  emp_pulse: { boss: 'hydra', marker: 'strip', len: 3000, dmg: 20, maxHits: 1, leadMs: 1500, stunMs: 3000 },
  laser_grid: { boss: 'hydra', marker: 'line', count: [3, 5], len: 2000, dmg: 45, maxHits: 1, leadMs: 1500 },

  broadside: { boss: 'stormwing', marker: 'circle', count: [5, 5], r: 600, dmg: 35, maxHits: 1, leadMs: 1500 },
  carpet_bomb: { boss: 'stormwing', marker: 'strip', len: 3200, dmg: 45, maxHits: 1, leadMs: 1500, body: true },
  chain_lightning: { boss: 'stormwing', marker: 'chain', dmg: 40, maxHits: 1, leadMs: 1500, chain: { first: 40, next: 30, reach: 800 } },
  railstorm: { boss: 'stormwing', marker: 'circle', count: [1, 6], r: 650, dmg: 45, maxHits: 1, leadMs: 2500, track: { followMs: 1000, lockBeforeMs: 1500 } },

  sunfire_orbs: { boss: 'warden', marker: 'circle', count: [2, 3], r: 700, dmg: 40, maxHits: 1, leadMs: 1500, patch: { dmg: 8, everyMs: 2000, forMs: 6000, r: 700 } },
  temple_stomp: { boss: 'warden', marker: 'strip', count: [2, 2], len: 2000, dmg: 40, maxHits: 1, leadMs: 1500, body: true },
  corona_flare: { boss: 'warden', marker: 'strip', count: [2, 2], len: 2400, dmg: 35, maxHits: 1, leadMs: 1500 },
  shadow_meteors: { boss: 'warden', marker: 'circle', count: [4, 6], r: 600, dmg: 45, maxHits: 2, leadMs: 1500, apartMs: 400 },
  black_sun: { boss: 'warden', marker: 'circle', r: 1600, dmg: 60, dmgEdge: 20, maxHits: 1, leadMs: 3000, pull: { r: 2400, speed: 350, shellG: 1800 } },
  sun_chakrams: { boss: 'warden', marker: 'circle', count: [2, 2], r: 500, dmg: 30, maxHits: 1, leadMs: 1600, body: true, show: false },
};

// Spec 3.1-3.5's Weight column, per phase and for the mega form.
const WANT_LISTS = {
  cratermaw: { 1: [['regolith_spit', 0.6], ['drill_charge', 0.4]], 2: [['moon_slam', 1]], 3: [['undermine', 1]], mega: [['orbital_drill', 0.5], ['crown_grinder', 0.5]] },
  scorpion: { 1: [['shard_volley', 1]], 2: [['stinger_laser', 1]], 3: [['ceiling_drop', 1]], mega: [['twin_stinger_beams', 0.5], ['claw_mortar', 0.5]] },
  hydra: { 1: [['neon_darts', 1]], 2: [['neon_darts', 1]], 3: [['glitch_missiles', 0.65], ['emp_pulse', 0.35]], mega: [['laser_grid', 1]] },
  stormwing: { 1: [['broadside', 1]], 2: [['carpet_bomb', 1]], 3: [['chain_lightning', 1]], mega: [['railstorm', 1]] },
  warden: { 1: [['sunfire_orbs', 0.55], ['temple_stomp', 0.45]], 2: [['corona_flare', 1]], 3: [['sunfire_orbs', 0.4], ['shadow_meteors', 0.6]], mega: [['black_sun', 0.65], ['sun_chakrams', 0.35]] },
};
const list = (pairs) => pairs.map(([w, weight]) => ({ w, weight }));

// Each boss's weak spot (3.1-3.5). The boss script opens and brightens it
// (R16); this is what the spec says about when.
const WANT_WEAK = {
  cratermaw: { spot: 'reactor core', opensAfter: 'undermine', openMs: 3000 },
  scorpion: { spot: 'crystal core', opensAfter: 'ceiling_drop' },
  hydra: { spot: 'middle head core', brighterInPhase: 3 },
  stormwing: { spot: 'chest turbine' },
  warden: { spot: 'eclipse core', brighterInPhase: 3 },
};

// The minion rows of 3.1-3.5 and the speeds of 5.8. size and flyY are
// wb-const.js's MINIONS (one copy, ruling RL-8).
const WANT_MINION = {
  cratermaw: { id: 'driller', speed: 300, dmg: 0, marker: null, contactDps: 6 },
  scorpion: { id: 'scorpling', speed: 400, dmg: 10, marker: { k: 'strip', len: 500, ms: 800 } },
  hydra: { id: 'spark_snake', speed: 450, dmg: 10, marker: { k: 'strip', len: 400, ms: 600 } },
  stormwing: { id: 'wingling', speed: 500, dmg: 10, marker: { k: 'strip', len: 500, ms: 800 } },
  warden: { id: 'sentinel', speed: 250, dmg: 10, marker: { k: 'strip', len: 500, ms: 800 } },
};

// Spec 3.0's starting cadence, which tuning.json starts from (4.4, 4.5).
const START_CADENCE = { base: [6500, 5500, 4500], level: [1.3, 1.15, 1, 0.9, 0.8], crowdMin: 0.7, crowdStep: 0.02 };
const S_NODES = [1, 2, 3, 4, 5, 7, 10, 12, 14, 15, 20, 25, 30, 40, 50];

const frozenAllTheWay = (v) => !v || typeof v !== 'object' || (Object.isFrozen(v) && Object.values(v).every(frozenAllTheWay));
const isMega = (w) => BOSS_IDS.some((b) => BOSSES[b].mega.some((e) => e.w === w));
const draws = (rng, n) => Array.from({ length: n }, () => rng.next());
const sameAt = (a, b) => a.filter((x, i) => x === b[i]).length;

export async function run(t) {
  const { ok, eq, near } = t;
  const throws = (fn, Err, m) => {
    try { fn(); } catch (e) { return ok(e instanceof Err, `${m}: threw ${e && e.name}, want ${Err.name}`); }
    return ok(false, `${m}: did not throw`);
  };

  t.case('every weapon of 3.1-3.5 with its marker, area, damage and weight', () => {
    eq(Object.keys(WEAPONS).sort(), Object.keys(WANT_WEAPONS).sort(), 'the weapon ids');
    for (const [id, want] of Object.entries(WANT_WEAPONS)) eq(WEAPONS[id], want, `WEAPONS.${id}`);
    // The bosses are wb-const.js's five, each with its weak spot, three
    // phases, a mega list and its minion, and nothing else.
    eq(Object.keys(BOSSES).sort(), Object.keys(C.BOSSES).sort(), 'the boss ids are wb-const.js BOSSES');
    for (const b of BOSS_IDS) {
      eq(Object.keys(BOSSES[b] || {}).sort(), ['mega', 'minion', 'phases', 'weak'], `BOSSES.${b} keys`);
      eq(BOSSES[b] && BOSSES[b].weak, WANT_WEAK[b], `BOSSES.${b}.weak`);
    }
    // Every weapon is drawn by its own boss, in a phase or in the mega form,
    // with a weight above 0, and by no other boss.
    for (const [id, w] of Object.entries(WEAPONS)) {
      const by = BOSS_IDS.filter((b) => [...Object.values(BOSSES[b].phases), BOSSES[b].mega].some((l) => l.some((e) => e.w === id && e.weight > 0)));
      eq(by, [w.boss], `${id} is drawn by`);
    }
    ok(frozenAllTheWay(WEAPONS) && frozenAllTheWay(BOSSES), 'WEAPONS and BOSSES are frozen all the way down (every arena shares them)');
  });

  t.case('phase weights', () => {
    for (const b of BOSS_IDS) {
      const want = WANT_LISTS[b];
      eq(BOSSES[b].phases, { 1: list(want[1]), 2: list(want[2]), 3: list(want[3]) }, `BOSSES.${b}.phases`);
      eq(BOSSES[b].mega, list(want.mega), `BOSSES.${b}.mega`);
      for (const [k, l] of [...Object.entries(BOSSES[b].phases), ['mega', BOSSES[b].mega]]) {
        near(l.reduce((s, e) => s + e.weight, 0), 1, 1e-9, `${b} ${k} weights sum to 1`);
      }
    }
    // The mega form draws its mega weapons 40% of the time (3.0).
    eq(MEGA_DRAW, 0.4, 'MEGA_DRAW');
  });

  t.case('every leadMs >= 1500', () => {
    eq(C.MARKER_MIN_MS, 1500, 'MARKER_MIN_MS');
    for (const [id, w] of Object.entries(WEAPONS)) {
      ok(Number.isInteger(w.leadMs) && w.leadMs >= C.MARKER_MIN_MS, `${id}: leadMs ${w.leadMs} is under ${C.MARKER_MIN_MS}`);
      // A tracking marker locks at least 1.5 s before the impact, so its final
      // warning is never shorter (3.0), and the lead is the follow plus that.
      if (w.track) {
        ok(w.track.lockBeforeMs >= C.MARKER_MIN_MS, `${id}: locks ${w.track.lockBeforeMs} ms before impact`);
        eq(w.track.followMs + w.track.lockBeforeMs, w.leadMs, `${id}: follow + lock is the lead`);
      }
    }
    // Only a minion's bolt (10 damage or less, 3.0) may warn for less, with
    // its 0.6-0.8 s mini-marker.
    for (const b of BOSS_IDS) {
      const m = BOSSES[b].minion;
      if (!m.marker) continue;
      ok(m.dmg <= 10, `${m.id}: a mini-marker on ${m.dmg} damage`);
      ok(m.marker.ms >= 600 && m.marker.ms <= 800, `${m.id}: mini-marker ${m.marker.ms} ms`);
    }
  });

  t.case('substitutes', () => {
    eq(SUBSTITUTE, {
      drill_charge: 'regolith_spit', moon_slam: 'regolith_spit', undermine: 'regolith_spit', crown_grinder: 'orbital_drill',
      ceiling_drop: 'stinger_laser', carpet_bomb: 'broadside', temple_stomp: 'sunfire_orbs', sun_chakrams: 'black_sun',
    }, 'SUBSTITUTE');
    for (const [from, to] of Object.entries(SUBSTITUTE)) {
      ok(WEAPONS[from] && WEAPONS[from].body === true, `${from} is a body attack`);
      ok(WEAPONS[to] && !WEAPONS[to].body, `${to} (fired instead) is thrown, not a body attack`);
      ok(WEAPONS[from] && WEAPONS[to] && WEAPONS[from].boss === WEAPONS[to].boss, `${from} -> ${to}: the same boss`);
      eq(isMega(to), isMega(from), `${from} -> ${to}: a mega weapon is replaced by a mega weapon`);
    }
    // Every body attack has its substitute, so no lane is out of reach, and the
    // Neon Hydra throws everything (3.0: it needs no row).
    eq(Object.keys(WEAPONS).filter((w) => WEAPONS[w].body).sort(), Object.keys(SUBSTITUTE).sort(), 'the body attacks are the substituted ones');
    eq(Object.keys(SUBSTITUTE).filter((w) => WEAPONS[w] && WEAPONS[w].boss === 'hydra'), [], 'the hydra has no substitute');
    ok(Object.isFrozen(SUBSTITUTE), 'SUBSTITUTE is frozen');
  });

  t.case('chain lightning reach 800', () => {
    const w = WEAPONS.chain_lightning;
    eq(w.marker, 'chain', 'marker');
    eq(w.chain, { first: 40, next: 30, reach: 800 }, 'chain');
    eq(w.dmg, w.chain.first, 'dmg is the first strike');
    // Below the 900-unit lane spacing (5.4), so tanks at their own lanes break
    // the chain and only tanks that bunch up are punished (3.4).
    ok(w.chain.reach < C.LANE_STEP, `reach ${w.chain.reach} is not below the lane step ${C.LANE_STEP}`);
  });

  t.case('minions', () => {
    for (const b of BOSS_IDS) {
      const id = C.BOSSES[b].minion;
      eq(BOSSES[b].minion, { ...WANT_MINION[b], size: C.MINIONS[id].size, flyY: C.MINIONS[id].flyY }, `BOSSES.${b}.minion`);
      eq(BOSSES[b].minion.id, id, `${b}'s minion is wb-const.js's`);
    }
    eq(BOSSES.cratermaw.minion.size, 1.25, 'driller size');
    eq(BOSSES.scorpion.minion.size, 1.37, 'scorpling size');
    eq(BOSSES.warden.minion.size, 1.3, 'sentinel size');
    eq(BOSSES.stormwing.minion.flyY, 1400, 'winglings fly 1,400 above the ground');
    // RL-8: the sizes, the flight height and the Black Sun's pull on shells
    // are read from wb-const.js, never copied into bosses.js.
    const src = readFileSync(SRC('bosses.js'), 'utf8');
    ok(/import\s*\{[^}]*\bMINIONS\b[^}]*\}\s*from\s*'\.\.\/\.\.\/public\/wb\/wb-const\.js'/.test(src), 'bosses.js imports MINIONS from wb-const.js');
    ok(/import\s*\{[^}]*\bBLACK_SUN\b[^}]*\}\s*from\s*'\.\.\/\.\.\/public\/wb\/wb-const\.js'/.test(src), 'bosses.js imports BLACK_SUN from wb-const.js');
    eq({ r: WEAPONS.black_sun.pull.r, shellG: WEAPONS.black_sun.pull.shellG }, { r: C.BLACK_SUN.r, shellG: C.BLACK_SUN.g }, 'the Black Sun pulls shells as wb-const.js says');
    // Waves every 18 s (4.8), a bolt every 3 s at most (R11), within 1,500 of
    // a tank (5.8), from the boss stage's two edges (R11).
    eq(MINION_WAVE_MS, 18000, 'MINION_WAVE_MS');
    eq(MINION_ATTACK_MS, 3000, 'MINION_ATTACK_MS');
    eq(MINION_RANGE, 1500, 'MINION_RANGE');
    eq(MINION_SPAWN_X, [22620, 27180], 'MINION_SPAWN_X');
    eq(MINION_SPAWN_X, [Math.round(C.WB_FX + 0.31 * C.WB_FW), Math.round(C.WB_FX + 0.69 * C.WB_FW)], 'the stage edges, x01 0.31 and 0.69');
  });

  t.case('attackInterval', () => {
    const T = { cadence: START_CADENCE };
    eq(attackInterval(1, 3, 1, T), 6500, 'L3 P1 n=1');
    eq(attackInterval(1, 1, 1, T), 8450, 'L1 P1 n=1');
    eq(attackInterval(2, 2, 1, T), 6325, 'L2 P2 n=1');
    eq(attackInterval(3, 5, 16, T), 2520, 'L5 P3 n=16: 4500 x 0.8 x 0.70');
    eq(attackInterval(1, 3, 15, T), 4680, 'L3 P1 n=15: 0.72, above the floor');
    eq(attackInterval(1, 3, 50, T), 4550, 'L3 P1 n=50: the 0.70 floor');
    eq(attackInterval(1, 3, 0, T), attackInterval(1, 3, 1, T), 'nobody active is never slower than one player');
    let bad = 0, first = '';
    for (let p = 1; p <= 3; p++) for (let L = 1; L <= 5; L++) {
      let last = Infinity;
      for (let n = 0; n <= 50; n++) {
        const got = attackInterval(p, L, n, T);
        const want = Math.round(START_CADENCE.base[p - 1] * START_CADENCE.level[L - 1] * Math.max(0.7, 1 - 0.02 * (Math.max(1, n) - 1)));
        if (got !== want || got > last) { bad++; first = first || `P${p} L${L} n=${n}: ${got}, want ${want} and no more than ${last}`; }
        last = got;
      }
    }
    ok(!bad, `${bad} of 765 intervals off the formula or rising with the crowd; first ${first}`);
    eq(ATTACK_GAP_MS, 1600, 'ATTACK_GAP_MS');
    // It reads the cadence it is given, so a solved tuning.json changes it.
    const other = { cadence: { base: [1000, 2000, 3000], level: [1, 1, 1, 1, 2], crowdMin: 0.5, crowdStep: 0.1 } };
    eq(attackInterval(3, 5, 3, other), 4800, 'another cadence: 3000 x 2 x 0.8');
    eq(attackInterval(1, 1, 20, other), 500, 'another cadence: its own floor');
    throws(() => attackInterval(1, 3, 1), TypeError, 'no tuning');
    throws(() => attackInterval(4, 3, 1, T), RangeError, 'phase 4');
    throws(() => attackInterval(1, 0, 1, T), RangeError, 'level 0');
    throws(() => attackInterval(1, 6, 1, T), RangeError, 'level 6');
    throws(() => attackInterval(1, 3, -1, T), RangeError, 'nAct -1');
    throws(() => attackInterval(1, 3, 1.5, T), RangeError, 'nAct 1.5');

    // The tuning it is given: server/worldboss/tuning.json (4.2, 4.5), checked
    // here with the cadence it carries. Its shape always; its values are the
    // starting ones of 4.2 and 4.5 until the harness solves them (S24 sets
    // solved: true and writes its own).
    const tuning = JSON.parse(readFileSync(SRC('tuning.json'), 'utf8'));
    const five = (a) => Array.isArray(a) && a.length === 5 && a.every((x) => Number.isFinite(x) && x > 0);
    ok(typeof tuning.solved === 'boolean', 'tuning.solved is true or false');
    ok(five(tuning.H) && five(tuning.M) && five(tuning.F) && five(tuning.D), 'H, M, F and D hold one positive number per level');
    eq(tuning.sNodes, S_NODES, 'tuning.sNodes are the crowd nodes of 4.2');
    ok(Array.isArray(tuning.s) && tuning.s.length === 5 && tuning.s.every((row) => Array.isArray(row) && row.length === S_NODES.length && row.every((x) => Number.isFinite(x) && x > 0)),
      'tuning.s holds one positive factor per level and node');
    ok(Array.isArray(tuning.d) && tuning.d.length === 5 && tuning.d.every((row) => Array.isArray(row) && row.length === S_NODES.length && row.every((x) => Number.isFinite(x) && x > 0)),
      'tuning.d holds one positive danger factor per level and node of sNodes (ruling C10-N36)');
    const c = tuning.cadence || {};
    ok(Array.isArray(c.base) && c.base.length === 3 && Array.isArray(c.level) && c.level.length === 5 && c.crowdMin > 0 && c.crowdMin <= 1 && c.crowdStep >= 0,
      'tuning.cadence has base per phase, level per level, crowdMin and crowdStep');
    ok(tuning.arenaMemMiB === null || (Number.isFinite(tuning.arenaMemMiB) && tuning.arenaMemMiB > 0), 'arenaMemMiB is null until the load test measures it');
    if (tuning.solved === false) {
      eq(tuning.H, [900, 850, 800, 750, 700], 'starting H');
      eq(tuning.s, [1, 2, 3, 4, 5].map(() => S_NODES.map(() => 1)), 'starting s: 1.0 everywhere');
      eq(tuning.M, [1, 1, 1, 1, 1], 'starting M');
      eq(tuning.F, [0.6, 0.6, 0.6, 0.6, 0.6], 'starting F');
      eq(tuning.D, [1, 1, 1, 1, 1], 'starting D');
      eq(tuning.d, [1, 2, 3, 4, 5].map(() => S_NODES.map(() => 1)), 'starting d: 1.0 everywhere');
      eq(tuning.cadence, START_CADENCE, 'starting cadence: spec 3.0');
      eq(tuning.arenaMemMiB, null, 'arenaMemMiB before the load test');
      eq(attackInterval(3, 5, 16, tuning), 2520, 'the file\'s own cadence gives the spec\'s interval');
    }
  });

  t.case('targetsPerAttack', () => {
    for (const [n, k] of [[1, 1], [6, 1], [7, 2], [13, 3], [19, 4], [25, 5], [31, 5], [50, 5], [0, 0]]) eq(targetsPerAttack(n), k, `n ${n}`);
    let bad = 0;
    for (let n = 0; n <= 50; n++) if (targetsPerAttack(n) !== Math.min(5, 1 + Math.floor((n - 1) / 6))) bad++;
    ok(!bad, `${bad} crowd sizes off min(5, 1 + floor((n - 1) / 6))`);
    throws(() => targetsPerAttack(-1), RangeError, 'n -1');
    throws(() => targetsPerAttack(2.5), RangeError, 'n 2.5');
  });

  t.case('minionWave', () => {
    eq(minionWave(1), { count: 1, maxAlive: 2 }, 'n 1');
    eq(minionWave(12), { count: 4, maxAlive: 6 }, 'n 12');
    eq(minionWave(50), { count: 6, maxAlive: 10 }, 'n 50');
    let bad = 0;
    for (let n = 0; n <= 50; n++) {
      const w = minionWave(n);
      if (w.count !== Math.min(6, 1 + Math.floor(n / 4)) || w.maxAlive !== Math.min(10, 2 + Math.floor(n / 3)) || w.maxAlive > C.MINIONS_MAX) bad++;
    }
    ok(!bad, `${bad} crowd sizes off min(6, 1 + floor(n / 4)) and min(10, 2 + floor(n / 3)), within MINIONS_MAX`);
    throws(() => minionWave(-1), RangeError, 'n -1');
    throws(() => minionWave(Number.NaN), RangeError, 'n NaN');
  });

  t.case('rng is seeded and forks are independent', () => {
    // The same seed gives the same stream, in [0, 1).
    const a = draws(makeRng(7), 1000);
    eq(a, draws(makeRng(7), 1000), 'two makeRng(7) give the same 1,000 draws');
    ok(a.every((x) => x >= 0 && x < 1), 'every draw is in [0, 1)');
    ok(sameAt(a, draws(makeRng(8), 1000)) < 5, 'seed 8 is another stream');
    // Every bit of the seed counts: a fight seeded from a timestamp is not the
    // stream of the timestamp's low 32 bits, nor of its negative.
    const big = 1793577600000;
    ok(sameAt(draws(makeRng(big), 1000), draws(makeRng(big % 4294967296), 1000)) < 5, 'a seed above 2^32 keeps its high bits');
    ok(sameAt(draws(makeRng(-7), 1000), a) < 5, 'seed -7 is another stream');

    // mulberry32 seeded through splitmix32 (the plan's interface), held to an
    // independent copy of both published algorithms: the seed's low and high
    // 32-bit words are folded through splitmix32's mixer into mulberry32's
    // starting state.
    const mix = (x) => {
      x = (x + 0x9e3779b9) | 0;
      let z = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
      z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
      return (z ^ (z >>> 15)) >>> 0;
    };
    const mulberry = (s) => () => {
      s = (s + 0x6d2b79f5) | 0;
      let z = Math.imul(s ^ (s >>> 15), s | 1);
      z = (z + Math.imul(z ^ (z >>> 7), z | 61)) ^ z;
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
    const ref = (seed) => { const r = mulberry(mix((seed >>> 0) ^ mix(Math.floor(seed / 4294967296) >>> 0))); return Array.from({ length: 1000 }, r); };
    eq(a, ref(7), 'makeRng(7) is mulberry32 from splitmix32');
    eq(draws(makeRng(big), 1000), ref(big), 'makeRng(1793577600000) is mulberry32 from splitmix32');

    // A fork is its own stream, named by its tag: the same tag always gives
    // the same stream, whatever the parent has drawn, and forking draws
    // nothing from the parent.
    const p = makeRng(7);
    const fa = draws(p.fork('a'), 1000), fb = draws(p.fork('b'), 1000);
    ok(sameAt(fa, fb) < 5, "fork('a') and fork('b') are different streams");
    ok(sameAt(fa, a) < 5, "fork('a') is not the parent's stream");
    eq(draws(p, 1000), a, 'forking drew nothing from the parent');
    eq(draws(p.fork('a'), 1000), fa, "fork('a') after 1,000 parent draws is the same stream");
    eq(draws(makeRng(7).fork('a'), 1000), fa, "fork('a') of another makeRng(7) is the same stream");
    ok(sameAt(draws(makeRng(8).fork('a'), 1000), fa) < 5, "seed 8's fork('a') is another stream");
    const ab = draws(makeRng(7).fork('a').fork('b'), 1000);
    ok(sameAt(ab, draws(makeRng(7).fork('b').fork('a'), 1000)) < 5 && sameAt(ab, draws(makeRng(7).fork('ab'), 1000)) < 5 && sameAt(ab, fa) < 5,
      "fork('a').fork('b') is not fork('b').fork('a'), fork('ab') or fork('a')");

    // int, pick and their spread; each takes exactly one number from the
    // stream, so adding a draw in one place moves nothing but its own stream.
    const r = makeRng(11), faces = [0, 0, 0, 0, 0, 0];
    let notInt = 0;
    for (let i = 0; i < 12000; i++) { const k = r.int(6); if (Number.isInteger(k) && k >= 0 && k < 6) faces[k]++; else notInt++; }
    ok(!notInt && faces.every((f) => Math.abs(f - 2000) < 200), `int(6) over 12,000 draws: ${faces.join(' ')}${notInt ? `, ${notInt} out of range` : ''}`);
    const r2 = makeRng(12), N = 20000;
    let x = 0, zero = 0;
    for (let i = 0; i < N; i++) { const v = r2.pick(['x', 'y', 'z'], [0.6, 0.4, 0]); if (v === 'x') x++; else if (v === 'z') zero++; }
    near(x / N, 0.6, 0.015, 'pick with weights 0.6 / 0.4 / 0: share of the first');
    eq(zero, 0, 'an item of weight 0 is never picked');
    const seen = new Set();
    const r3 = makeRng(13);
    for (let i = 0; i < 200; i++) seen.add(r3.pick(['p', 'q', 'r', 's']));
    eq(seen.size, 4, 'pick without weights reaches every item');
    const r4 = makeRng(14), r5 = makeRng(14);
    r4.int(10); r4.pick(['a', 'b'], [1, 3]); r4.pick(['a', 'b']);
    r5.next(); r5.next(); r5.next();
    eq(r4.next(), r5.next(), 'int and pick take one number each');
    let mean = 0;
    const r6 = makeRng(15);
    for (let i = 0; i < 100000; i++) mean += r6.next() / 100000;
    near(mean, 0.5, 0.005, 'the mean of 100,000 draws');

    throws(() => makeRng(1.5), RangeError, 'a fractional seed');
    throws(() => makeRng(Number.NaN), RangeError, 'a NaN seed');
    throws(() => makeRng('7'), TypeError, 'a string seed');
    throws(() => makeRng(7).int(0), RangeError, 'int(0)');
    throws(() => makeRng(7).int(2.5), RangeError, 'int(2.5)');
    throws(() => makeRng(7).pick([]), RangeError, 'pick from nothing');
    throws(() => makeRng(7).pick(['a', 'b'], [1]), RangeError, 'pick with too few weights');
    throws(() => makeRng(7).pick(['a'], [0]), RangeError, 'pick with every weight 0');
    throws(() => makeRng(7).pick(['a', 'b'], [1, -1]), RangeError, 'pick with a negative weight');
    throws(() => makeRng(7).fork(''), TypeError, 'fork with no tag');
    ok(Object.isFrozen(makeRng(7)), 'a stream object is frozen');
  });

  t.case('fight code is pure', () => {
    // The plan's list of fight files, and bosses.js (the harness hashes it
    // with fight.js and aim.js as the fight's sources). A file a later task
    // has not written yet is skipped; the two this task writes must be there.
    // The whole text is read, comments included: a comment-stripping regex
    // can be fooled by a string holding "//", the whole text cannot.
    const BAN = /Date\.now|setTimeout|setInterval|Math\.random|crypto/;
    ok(['Date.now()', 'setTimeout(f)', 'setInterval(f)', 'Math.random()', "import('node:crypto')"].every((s) => BAN.test(s)) && !BAN.test('Date.UTC(2026, 9, 21) now'),
      'the ban matches what it must and nothing else');
    const FILES = ['fight.js', 'attacks.js', 'score.js', 'lanes.js', 'aim.js', 'bots.js', 'rng.js', 'bosses.js'];
    const read = FILES.filter((f) => existsSync(SRC(f)));
    ok(read.includes('rng.js') && read.includes('bosses.js'), `rng.js and bosses.js exist (read: ${read.join(', ')})`);
    for (const f of read) {
      readFileSync(SRC(f), 'utf8').split('\n').forEach((line, i) => {
        const m = line.match(BAN);
        ok(!m, `server/worldboss/${f}:${i + 1} uses ${m && m[0]}; fight code takes its time as now and its randomness from rng.js`);
      });
    }
  });
}
