// wb_fight section: the boss's danger by crowd size (Plan S task S24c; ruling
// C10-N36; spec 4.5's danger pass as amended 2026-11-21).
//
// Spec 4.8's crowd scaling makes each player's danger 2-16 times higher alone
// than in a crowd of 50, so one damage factor per level cannot hold gate 5 in
// every cell. An attack's damage factor is D[L] x d[L](n_scale): D the
// harness's per-level factor, d its crowd factor, set at the nodes of s
// (tuning.sNodes), a straight line between two nodes and the end node's
// value past either end, starting at 1.0 everywhere. It is read at n_scale,
// the crowd the boss's health follows (4.2: it rises at once and falls at
// most one step a minute), so players leaving cannot quickly lower the
// danger, and at the moment the damage is fixed: when a hit lands. The mega
// form's attacks, the flame patches' bites and the minions' take the same
// factor (D covers them all, attacks.js). These cases hold the boss
// (server/worldboss/attacks.js), the fight's view of the crowd (fight.js)
// and the tuning's check to that. d is written out here on its own, so a
// fight that read another node, another level's row or another crowd shows.
//
// It runs after wb_fight.mjs's mega-time, so the earlier sections' cases and
// counts stay as they were.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { createBossAI, createMinions } from '../../server/worldboss/attacks.js';
import { WEAPONS, BOSSES as BOSS_DATA } from '../../server/worldboss/bosses.js';
import { makeRng } from '../../server/worldboss/rng.js';
import { makeClock } from './kit.mjs';
import { lone } from './fight-attacks.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { laneX } from '../../public/wb/arena-ground.js';
import { BOSSES, ENTRANCE_MS } from '../../public/wb/wb-const.js';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
const NODES = TUNING.sNodes;
const ARENA = (boss) => BOSSES[boss].arena;
const LEVEL = (boss) => BOSSES[boss].level;
const tenth = (v) => Math.round(v * 10) / 10;
const sign = (v) => (v < 0 ? `- ${-v}` : `+ ${v}`);

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

// d(n) for one row (ruling C10-N36), written out here on its own: the node's
// own value at a node, a straight line between two nodes, the end node's
// value past either end.
function dOf(row, n) {
  if (n <= NODES[0]) return row[0];
  if (n >= NODES[NODES.length - 1]) return row[NODES.length - 1];
  if (NODES.includes(n)) return row[NODES.indexOf(n)];
  let i = 0;
  while (NODES[i + 1] < n) i++;
  return row[i] + ((row[i + 1] - row[i]) * (n - NODES[i])) / (NODES[i + 1] - NODES[i]);
}
// The damage a weapon's `dmg` comes to: dmg x (D x d(n)), settled to a tenth
// of a point as every point the boss deals is.
const want = (tu, level, dmg, n) => tenth(dmg * (tu.D[level - 1] * dOf(tu.d[level - 1], n)));

// The brief's row: 0.5 at node 1, 2.0 at node 50, and a straight line
// between them at every node in between, so d(25) is 0.5 + 1.5 x 24 / 49.
const LINE = NODES.map((n) => 0.5 + (1.5 * (n - 1)) / 49);
// The starting tuning with every level's D at 0.8 (so the factor is D x d,
// not d alone) and every level's d the line, or `rows` when given.
function tune(rows = null) {
  const tu = structuredClone(TUNING);
  tu.D = [0.8, 0.8, 0.8, 0.8, 0.8];
  tu.d = rows || [1, 2, 3, 4, 5].map(() => [...LINE]);
  return tu;
}

// One arena of `boss` past its entrance, with n players seated (joins fill
// left lane 1, right lane 1, left lane 2, and so on), fighting with `tuning`.
// The crowd is the real one (no setMax), so n_scale follows the players.
// The boss's attacks and its minion waves are held unless `hold` is false;
// a minion a case puts down still attacks. Every frame is kept with `at`,
// the time the clock had been moved to.
const POKE = { w: 'cannon', a: 600, p: 8 };
function arena({ boss, n, tuning, hold = true }) {
  const clock = makeClock();
  const frames = [];
  const fight = createFight({
    level: LEVEL(boss), idx: 1, seed: 1, openAt: clock.now(), tuning, script: STUB, volumes: STUB.HIT,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }),
  });
  if (hold) fight.hooks.holdAttacks();
  const A = {
    fight, clock, frames,
    now: () => clock.now(),
    join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    poke(k) { const s = fight.seatOf(ID(k)); return !!s && fight.fire(ID(k), { ...POKE, f: s.side }, clock.now()).ok; },
    // Moves the clock to T (never back) and brings the fight up to it.
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    // A minion of the boss's kind put down at x now, brought up to now.
    spawn(x) { const id = fight.hooks.spawnMinion(x); fight.step(clock.now()); return id; },
    // The minions' attack records, as their first atk frame sent each.
    matks() {
      const seen = new Set();
      return A.of('atk').map((e) => e.frame.a).filter((a) => a.weapon.startsWith('minion_') && !seen.has(a.id) && seen.add(a.id));
    },
    hits(id) { return A.of('hit').filter((e) => e.frame.id === id).flatMap((e) => e.frame.hits); },
  };
  for (let k = 1; k <= n; k++) A.join(k);
  A.step(ENTRANCE_MS);
  return A;
}

// Every player pokes and the shells land, far from where a case puts a
// minion: the crowd is then n, and so is n_scale.
function gather(A, n) {
  const ks = Array.from({ length: n }, (_, i) => i + 1);
  const fired = ks.map((k) => A.poke(k));
  A.step(8000);
  return fired.every(Boolean);
}

// A boss's AI made against a fight view: lone()'s, cut to what a case needs.
function bareView(extra = {}) {
  return {
    arena: 'lunar', seats: () => [], nAct: () => 0, phase: 1, mega: false, fighting: true, calm: () => null,
    rec: { attacks: [] }, addRecord() {}, damageTank: () => null, stun() {}, pull() {}, out() {}, ...extra,
  };
}

export async function run(t) {
  const { ok, eq } = t;

  t.case('danger: an attack does D x d(n_scale), d read at the nodes of s and between them', () => {
    // The Neon Hydra (Level 3) throws Neon Darts, a 40 strip centred on its
    // tank. D is 0.8 and d the line from 0.5 at node 1 to 2.0 at node 50.
    // nAct stays 1 throughout: the factor follows n_scale, never n_act.
    const L = LEVEL('hydra');
    const X = laneX(ARENA('hydra'), -1, 3);
    const tu = tune();
    const dart = (n, tuning = tu) => {
      const F = lone({ boss: 'hydra', tanks: [{ id: 'T', h: 'TT', side: -1, x: X }], nAct: 1, nScale: n, tuning });
      F.ai.force('neon_darts', ['T']);
      const [a] = F.one();
      F.to(a.impactAt);
      return F.hits.filter((h) => h.at === a.impactAt).map((h) => h.dmg);
    };
    eq(WEAPONS.neon_darts.dmg, 40, 'Neon Darts do 40 before the factor');
    eq(dart(1), [16], 'n_scale 1: 40 x 0.8 x 0.5 = 16');
    eq(dart(25), [39.5], 'n_scale 25: 40 x 0.8 x (0.5 + 1.5 x 24 / 49) = 39.51, 39.5');
    eq(dart(50), [64], 'n_scale 50: 40 x 0.8 x 2.0 = 64');
    eq([dart(1), dart(25), dart(50)], [[want(tu, L, 40, 1)], [want(tu, L, 40, 25)], [want(tu, L, 40, 50)]], 'each is D x d(n_scale) exactly');
    eq(dart(60), [64], 'past the last node, the last node\'s value (a guard: an arena seats 50)');
    // Between two nodes, the straight line between them: d(30) raised to
    // 3.0, so d(27) is d(25) + (3.0 - d(25)) x 2 / 5.
    const kink = tune([1, 2, 3, 4, 5].map(() => LINE.map((v, i) => (NODES[i] === 30 ? 3 : v))));
    eq(dart(27, kink), [62.1], 'n_scale 27, between nodes 25 and 30: 40 x 0.8 x 1.9408 = 62.1');
    eq(dart(27, kink), [want(kink, L, 40, 27)], 'the straight line between the nodes, exactly');
    eq(dart(30, kink), [96], 'n_scale 30, at the node: 40 x 0.8 x 3.0 = 96');
    // Only the level's own row is read: every other level's d at 9.
    const own = tune([1, 2, 3, 4, 5].map((lv) => (lv === L ? [...LINE] : NODES.map(() => 9))));
    eq(dart(25, own), [39.5], 'the other levels\' rows are never read');
    // With d at 1.0 everywhere (the starting tuning) the factor is D alone.
    const flat = structuredClone(TUNING);
    flat.D[L - 1] = 0.5;
    flat.d = [1, 2, 3, 4, 5].map(() => NODES.map(() => 1));
    eq([dart(1, flat), dart(50, flat)], [[20], [20]], 'd 1.0: D 0.5 alone, 20 at any crowd');
    // The factor is read when the damage is fixed, when the hit lands: a
    // crowd that grows while the darts are in the air is the one they hit.
    const F = lone({ boss: 'hydra', tanks: [{ id: 'T', h: 'TT', side: -1, x: X }], nAct: 1, nScale: 1, tuning: tu });
    F.ai.force('neon_darts', ['T']);
    const [a] = F.one();
    F.to(a.impactAt - 1);
    F.nScale = 50;
    F.to(a.impactAt);
    eq(F.hits.map((h) => [h.at - a.impactAt, h.dmg]), [[0, 64]], 'started at n_scale 1, landed at 50: 64');
  });

  t.case('danger: the mega form, the flame patches and the minions take the same factor', () => {
    const tu = tune();
    // The mega form's own weapon: Cratermaw's Orbital Drill, a 55 beam on
    // its tank, at n_scale 25.
    const C = LEVEL('cratermaw');
    ok(BOSS_DATA.cratermaw.mega.some((e) => e.w === 'orbital_drill'), 'the Orbital Drill is one of the mega form\'s weapons');
    const XC = laneX(ARENA('cratermaw'), -1, 3);
    const M = lone({ boss: 'cratermaw', tanks: [{ id: 'T', h: 'TT', side: -1, x: XC }], mega: true, nScale: 25, tuning: tu });
    M.ai.force('orbital_drill', ['T']);
    const [m] = M.one();
    M.to(m.impactAt);
    eq(M.hits.filter((h) => h.at === m.impactAt).map((h) => h.dmg), [want(tu, C, 55, 25)], 'mega: 55 x 0.8 x d(25) = 54.3');
    eq(want(tu, C, 55, 25), 54.3, '(54.3 written out)');
    // The Eclipse Warden's Sunfire Orbs at n_scale 25: 40 when they land,
    // then the patch bites 8 every 2 s, three times, each times the factor,
    // read at each bite: the crowd shrinks to 1 before the last.
    const W = LEVEL('warden');
    const XW = laneX(ARENA('warden'), -1, 3);
    const S = lone({ boss: 'warden', tanks: [{ id: 'T', h: 'TT', side: -1, x: XW }], nScale: 25, tuning: tu });
    S.ai.force('sunfire_orbs', ['T']);
    const [s] = S.one();
    S.ai.hold();
    S.to(s.impactAt + 4000);
    S.nScale = 1;
    S.to(s.impactAt + 6000);
    eq(S.hits.map((h) => [h.at - s.impactAt, h.dmg]), [[0, want(tu, W, 40, 25)], [2000, want(tu, W, 8, 25)], [4000, want(tu, W, 8, 25)], [6000, want(tu, W, 8, 1)]],
      'orbs 39.5, then bites 7.9, 7.9, and 3.2 once n_scale is 1');
    // A Scorpling's bolt (10, Level 2) in a real fight whose crowd is two
    // players: n_scale 2, d(2) = 0.5 + 1.5 / 49.
    const P = arena({ boss: 'scorpion', n: 2, tuning: tu });
    ok(gather(P, 2), 'two players fire');
    eq(P.fight.crowd.nScale, 2, 'n_scale 2');
    P.spawn(22000);
    const [pa] = P.matks();
    ok(pa && pa.weapon === 'minion_scorpling', 'a Scorpling fires');
    if (pa) {
      P.to(pa.impactAt);
      const hit = P.hits(pa.id);
      ok(hit.length > 0, 'its bolt hits');
      eq(hit.map((q) => q[1]), hit.map(() => want(tu, LEVEL('scorpion'), 10, 2)), 'Scorpling: 10 x 0.8 x d(2) = 4.2');
    }
    // A Driller's bite (6 a second, Level 1) in a real fight of two: the
    // same factor, read at each bite.
    const Q = arena({ boss: 'cratermaw', n: 2, tuning: tu });
    ok(gather(Q, 2), 'two players fire');
    eq(Q.fight.crowd.nScale, 2, 'n_scale 2');
    const Sc = Q.now();
    Q.spawn(22200);
    const [qa] = Q.matks();
    ok(qa && qa.weapon === 'minion_driller', 'a Driller drills');
    if (qa) {
      Q.to(Sc + 2000);
      const bites = Q.hits(qa.id);
      ok(bites.length === 2, `two bites in 2 s (${bites.length})`);
      eq(bites.map((q) => q[1]), bites.map(() => want(tu, C, 6, 2)), 'Driller: 6 x 0.8 x d(2) = 2.5 a bite');
    }
  });

  t.case('danger: players leave, and the danger falls only as n_scale does', () => {
    // The Neon Hydra in a real fight (it throws only Neon Darts in phase 1,
    // and no shell here touches it), its d 0.1, 0.2 and 0.3 at crowds of
    // 1, 2 and 3. Three players fire; player 3 leaves at T0 and player 2
    // 30 s later; player 1 keeps firing. The players active fall at once,
    // n_scale a minute later, one step at a time (4.2): 3 until T0 + 60 s,
    // 2 until T0 + 120 s, then 1. Every dart that lands does 40 x d(n_scale)
    // of its moment.
    const L = LEVEL('hydra');
    const tu = structuredClone(TUNING);
    tu.d = [1, 2, 3, 4, 5].map(() => NODES.map(() => 1));
    tu.d[L - 1] = NODES.map((n) => (n === 1 ? 0.1 : n === 2 ? 0.2 : n === 3 ? 0.3 : 1));
    const A = arena({ boss: 'hydra', n: 3, tuning: tu, hold: false });
    ok([1, 2, 3].map((k) => A.poke(k)).every(Boolean), 'three players fire');
    const P0 = A.now();
    const T0 = P0 + 20000;
    const nScale = (at) => (at < T0 + 60000 ? 3 : at < T0 + 120000 ? 2 : 1);
    const nAct = (at) => (at < T0 ? 3 : at < T0 + 30000 ? 2 : 1);
    let off = 0, first = null;
    let left3 = false, left2 = false;
    while (A.now() < T0 + 150000) {
      const now = A.now();
      if (!left3 && now >= T0) { A.fight.leave(ID(3), now, 'leave'); left3 = true; }
      if (!left2 && now >= T0 + 30000) { A.fight.leave(ID(2), now, 'leave'); left2 = true; }
      if ((now - P0) % 10000 === 0) {
        A.poke(1);
        A.fight.drive(ID(1), 0, now);
      }
      if (A.fight.crowd.nScale !== nScale(now) || A.fight.nAct(now) !== nAct(now)) {
        off++;
        if (first === null) first = `at T0 ${sign(now - T0)} ms: n_scale ${A.fight.crowd.nScale} (want ${nScale(now)}), n_act ${A.fight.nAct(now)} (want ${nAct(now)})`;
      }
      A.step(100);
    }
    ok(!off, `n_act and n_scale follow the spec's rule at every step; ${off} off, first ${first}`);
    // Each dart's hits, at its own landing, on a tank it did not destroy (a
    // destroyed tank takes only what it had left).
    const darts = new Map();
    for (const e of A.of('atk')) if (e.frame.a.weapon === 'neon_darts' && !e.frame.a.cancel) darts.set(e.frame.a.id, e.frame.a.impactAt);
    const landed = A.of('hit').filter((e) => darts.has(e.frame.id)).flatMap((e) => e.frame.hits.filter((q) => q[3] === 0).map((q) => ({ at: darts.get(e.frame.id), dmg: q[1] })));
    const bad = landed.filter((q) => q.dmg !== tenth(40 * (tu.D[L - 1] * dOf(tu.d[L - 1], nScale(q.at)))));
    ok(!bad.length, `${bad.length} of ${landed.length} darts off 40 x D x d(n_scale); first ${bad[0] ? `at T0 ${sign(bad[0].at - T0)} ms: ${bad[0].dmg}` : '-'}`);
    const count = (a, b) => landed.filter((q) => q.at >= a && q.at < b).length;
    const windows = [[P0, T0], [T0, T0 + 30000], [T0 + 30000, T0 + 60000], [T0 + 60000, T0 + 120000], [T0 + 120000, T0 + 150000]];
    ok(windows.every(([a, b]) => count(a, b) > 0), `darts landed in every stretch: ${windows.map(([a, b]) => count(a, b)).join(', ')}`);
    eq([T0 + 1000, T0 + 31000, T0 + 61000, T0 + 121000].map((at) => [nAct(at), nScale(at), tenth(40 * dOf(tu.d[L - 1], nScale(at)))]),
      [[2, 3, 12], [1, 3, 12], [1, 2, 8], [1, 1, 4]], 'a player gone, the danger stays at 12 a dart for a minute; then 8, then 4');
  });

  t.case('danger: a d of any other shape, or a factor not above 0, is refused', () => {
    const make = (tuning) => createFight({ level: 3, idx: 1, seed: 1, openAt: 0, tuning, script: STUB, volumes: STUB.HIT, out: () => {} });
    const refused = (fn, re) => {
      try { fn(); return false; } catch (e) { return e instanceof TypeError && re.test(e.message); }
    };
    let made = null;
    try { made = make(TUNING); } catch (e) { made = e; }
    ok(made && !(made instanceof Error), `the file's own tuning makes a fight${made instanceof Error ? `: ${made.message}` : ''}`);
    const ones = () => [1, 2, 3, 4, 5].map(() => NODES.map(() => 1));
    const bad = {
      'no d': (tu) => { delete tu.d; },
      'd null': (tu) => { tu.d = null; },
      'd a number': (tu) => { tu.d = 1; },
      'd one flat row': (tu) => { tu.d = NODES.map(() => 1); },
      'four rows': (tu) => { tu.d = ones().slice(0, 4); },
      'six rows': (tu) => { tu.d = [...ones(), NODES.map(() => 1)]; },
      'the level\'s row a value short': (tu) => { tu.d[2].pop(); },
      'the level\'s row a value long': (tu) => { tu.d[2].push(1); },
      'another level\'s row a value short': (tu) => { tu.d[4].pop(); },
      'a row not a list': (tu) => { tu.d[0] = 1; },
      'a 0': (tu) => { tu.d[2][7] = 0; },
      'a negative': (tu) => { tu.d[2][0] = -1; },
      'a NaN': (tu) => { tu.d[2][14] = Number.NaN; },
      'an Infinity': (tu) => { tu.d[2][3] = Number.POSITIVE_INFINITY; },
      'a string': (tu) => { tu.d[2][1] = '1'; },
      'a null': (tu) => { tu.d[1][5] = null; },
      'another level\'s 0': (tu) => { tu.d[0][0] = 0; },
    };
    const minions = (tuning) => createMinions({ boss: 'hydra', level: 3, rng: makeRng(1).fork('minion'), tuning, fight: {} });
    const missed = [];
    for (const [what, spoil] of Object.entries(bad)) {
      const tu = structuredClone(TUNING);
      tu.d = ones();
      spoil(tu);
      if (!refused(() => make(tu), /\bd\b/)) missed.push(`${what}: the fight`);
      if (!refused(() => minions(tu), /\bd\b/)) missed.push(`${what}: the minions`);
    }
    eq(missed, [], 'every spoiled d is refused, by the boss and by its minions');
    // The fight view carries n_scale, a number of 1 or more.
    const good = structuredClone(TUNING);
    good.d = ones();
    const ai = (extra) => createBossAI({ boss: 'cratermaw', level: 1, rng: makeRng(1).fork('atk'), tuning: good, fight: bareView(extra) });
    ok(refused(() => ai({}), /nScale/), 'a fight view with no nScale is refused');
    ok(refused(() => ai({ nScale: 0 }), /nScale/), 'nor nScale 0');
    let fine = null;
    try { fine = ai({ nScale: 1 }); } catch (e) { fine = e; }
    ok(fine && typeof fine.due === 'function', `a fight view with nScale 1 makes the boss${fine instanceof Error ? `: ${fine.message}` : ''}`);
  });
}
