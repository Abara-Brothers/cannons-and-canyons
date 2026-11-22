// wb_fight section: the boss's attacks, markers, impacts, the reach rule and
// phases (Plan S task S9; spec 3.0-3.5, 4.8, 5.8; the plan's R6, R7, R8 and
// R17).
//
// The boss starts an attack every interval (faster in later phases, at higher
// levels and with a bigger crowd), never sooner than 1.6 s after its last one
// landed, and never with nobody fighting it. Each aims at k tanks spread over
// both sides, never a respawning one, the ones it left alone lately first.
// Every marker shows at least 1.5 s before it lands, and a tank whose centre
// is inside it then is hit, at most once an attack (twice for the Shadow
// Meteors). A body attack lands only inside the approved frame, so a tank
// outside it gets the boss's ranged attack instead. The fight changes phase
// at 66% and 33% with a 2 s transition, never steps back, and every record
// that moves the boss starts a new pose generation. These cases hold the
// boss (server/worldboss/attacks.js) and the fight (fight.js) to that.
//
// Two kinds of case. Those about the boss's own choices (cadence, targets,
// markers, the reach rule) run its AI on its own, against a stand-in fight
// (lone(), below) whose tanks stand where a case puts them and never die,
// so thousands of attacks run in a moment and an edge can be placed to the
// unit. Those about what an attack does in a fight (a stun, a pull, a chain
// that follows tanks as they drive, the frames, the phases) run the real
// fight on the stub boss (test/fixtures/wb-script-stub.mjs), with the
// boss's next attack chosen through the fight's forceAttack seam where a
// case needs one weapon; the seam changes the draw and nothing else.
//
// The case labels and their count (17) are the plan's; later tasks count on
// the running total (89 after this section), so the edges of each rule are
// checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { createBossAI } from '../../server/worldboss/attacks.js';
import { WEAPONS, SUBSTITUTE, BOSSES as BOSS_DATA, attackInterval, targetsPerAttack } from '../../server/worldboss/bosses.js';
import { makeRng } from '../../server/worldboss/rng.js';
import { makeClock, startTuning } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { simulateShot, FIRE_TICK, WEAPON_BY_ID } from '../../public/game-core.js';
import { baseTerrain, laneX } from '../../public/wb/arena-ground.js';
import { BOSSES, BOSS_X, ENTRANCE_MS, MERGE_MS, TANK_HP, WB_FX, WB_FW } from '../../public/wb/wb-const.js';
import { shotState, wellsAt } from '../../public/wb/shot-state.js';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// The starting tuning (kit.mjs startTuning), for the cases whose damages were
// worked out by hand from it, D and d being 1 there (ruling C10-N38).
const START = startTuning();
const BOSS_IDS = Object.keys(BOSSES);
const ARENA = (boss) => BOSSES[boss].arena;
const LEVEL = (boss) => BOSSES[boss].level;
const FRAME_X0 = WB_FX, FRAME_X1 = WB_FX + WB_FW;
const inFrame = (x) => x >= FRAME_X0 && x <= FRAME_X1;
// A Napalm bomblet's fire (game-core): its own time, from which a fire's lit
// moment is read back.
const WEAPON_HAZ = WEAPON_BY_ID.napalm.split.hazard;

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

// A marker's ground footprint, written out here on its own (R7): a tank is
// inside when its centre is, edges included.
function span(m) {
  switch (m.k) {
    case 'circle': return [m.x - m.r, m.x + m.r];
    case 'strip': return [Math.min(m.x0, m.x1), Math.max(m.x0, m.x1)];
    case 'line': return [Math.min(m.x0, m.x1) - m.w / 2, Math.max(m.x0, m.x1) + m.w / 2];
    case 'beam': return [m.x - m.w / 2, m.x + m.w / 2];
    default: return null;
  }
}
const within = (m, x) => { const s = span(m); return !!s && x >= s[0] && x <= s[1]; };
const at = (a, m) => (m.at === undefined ? a.impactAt : m.at);

// ---- The boss on its own ----------------------------------------------------------
// The boss's AI against a stand-in fight: `tanks` ({id, h, side, x}) stand
// where a case puts them and never die (a hit answers the health it would
// leave a whole tank); nAct, nScale (the crowd the health follows, which the
// boss's danger reads: fight-danger.mjs), the phase and the mega form are
// whatever the case sets. Every record the boss lays, every tank it hits,
// stuns or drags and every frame it sends is kept with the moment it
// happened.
export function lone({ boss, tanks, nAct = 1, nScale = 1, phase = 1, mega = false, tuning = TUNING, seed = 7 }) {
  const F = { recs: [], frames: [], hits: [], stuns: [], pulled: [], phase, mega, nAct, nScale, calm: null, fighting: true, now: 1e9 };
  F.seats = tanks.map((tk) => ({ alive: true, ...tk }));
  F.ai = createBossAI({
    boss, level: LEVEL(boss), rng: makeRng(seed).fork('atk'), tuning,
    fight: {
      arena: ARENA(boss),
      seats: () => F.seats,
      nAct: () => F.nAct,
      get nScale() { return F.nScale; },
      get phase() { return F.phase; },
      get mega() { return F.mega; },
      get fighting() { return F.fighting; },
      calm: () => F.calm,
      rec: { attacks: F.recs },
      addRecord(a) { F.recs.push(a); },
      damageTank(id, dmg) {
        const s = F.seats.find((q) => q.id === id);
        if (!s || !s.alive) return null;
        F.hits.push({ at: F.now, id, dmg });
        return { dmg, hp: TANK_HP - dmg, dead: false };
      },
      stun(id, ms) { F.stuns.push({ at: F.now, id, ms }); },
      pull(id, x, d) { F.pulled.push({ at: F.now, id, x, d }); },
      out(f) { F.frames.push({ at: F.now, f }); },
    },
  });
  // The boss brought up to T, each of its timers at its own moment.
  F.to = (T) => {
    for (let n = 0; n < 100000; n++) {
      const due = F.ai.due(F.now);
      if (due === null || due > T) break;
      F.now = due;
      F.ai.step(due);
    }
    if (T > F.now) F.now = T;
  };
  // The next attack the boss starts: its records (one per weapon fired), in
  // the order it laid them.
  F.one = () => {
    const had = F.recs.length;
    for (let n = 0; n < 100000; n++) {
      const due = F.ai.due(F.now);
      if (due === null) return null;
      F.now = due;
      F.ai.step(due);
      const fresh = F.recs.slice(had).filter((a) => a.t0 === due && a.lockAt === undefined && !a.cancel);
      if (fresh.length) return fresh;
    }
    return null;
  };
  F.tank = (id) => F.seats.find((s) => s.id === id);
  return F;
}
// A stand-in tank at lane n of a side of an arena: identity L<n> or R<n>, its
// handle L or R and a letter for the lane, so every lane's handle differs.
const LANE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ23';
const tankAt = (arena, side, n) => ({ id: `${side < 0 ? 'L' : 'R'}${n}`, h: `${side < 0 ? 'L' : 'R'}${LANE_CH[n - 1]}`, side, x: laneX(arena, side, n) });
// The identities an attack aimed at, over all its records.
const aimedAt = (recs, F) => [...new Set(recs.flatMap((a) => a.targets))].map((h) => F.seats.find((s) => s.h === h).id);

// ---- The real fight --------------------------------------------------------------
// A cannon shell lobbed a short way out behind a player's own tank: it makes
// them active without coming near the boss. On the Lunar Rim (0.42 gravity)
// it lands about a thousand units behind; elsewhere a few hundred.
const POKE = { w: 'cannon', a: 600, p: 8 };
// fight-crowd's shots onto the stub boss's crown, on the untouched Lunar Rim
// with the boss standing still: a direct hit on its body (25), never the weak
// spot. fly() checks each before a case relies on it.
const CROWN_L = { w: 'cannon', a: 800, p: 30, f: 1 };     // left lane 1
const CROWN_R = { w: 'cannon', a: 800, p: 30, f: -1 };    // right lane 1

// One arena of `boss` past its entrance, with n players seated (joins fill
// left lane 1, right lane 1, left lane 2, right lane 2, and so on). The boss
// attacks. Unless `crowd` is false the crowd is held (fight.hooks.setMax):
// the boss neither grows nor merges under a case about its attacks.
function arena({ boss, n = 0, tuning = TUNING, crowd = true, max = null }) {
  const clock = makeClock();
  const frames = [];
  const fight = createFight({
    level: LEVEL(boss), idx: 1, seed: 1, openAt: clock.now(), tuning, script: STUB, volumes: STUB.HIT,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }),
  });
  if (crowd) fight.hooks.setMax(max === null ? fight.boss.max : max);
  const A = {
    fight, clock, frames, boss, arenaId: ARENA(boss),
    now: () => clock.now(),
    join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    fire(k, shot) { return fight.fire(ID(k), shot, clock.now()); },
    poke(k) { return fight.fire(ID(k), { ...POKE, f: fight.seatOf(ID(k)).side }, clock.now()); },
    drive(k, d) { fight.drive(ID(k), d, clock.now()); },
    // Moves the clock to T (never back) and brings the fight up to it.
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    seat(k) { return fight.seatOf(ID(k)); },
    h(k) { return fight.seatOf(ID(k)).h; },
    x(k) { return fight.seatOf(ID(k)).x; },
    force(w, ks = null) { fight.hooks.forceAttack(w, ks && ks.map(ID)); },
    // Each attack the boss started, as its first atk frame sent it. Its
    // minions' attacks (minion_<kind>, S10) are theirs, not the boss's, and
    // have their own cases (fight-minions.mjs).
    atks() {
      const seen = new Set();
      return A.of('atk').map((e) => e.frame.a).filter((a) => !a.cancel && !a.weapon.startsWith('minion_') && !seen.has(a.id) && seen.add(a.id));
    },
    // Steps until an attack starts after `after`, and answers its first record.
    next(after, limit = 30000) {
      const end = clock.now() + limit;
      for (;;) {
        const a = A.atks().find((q) => q.t0 > after);
        if (a) return a;
        if (clock.now() >= end) return null;
        A.step(100);
      }
    },
    hits(id) { return A.of('hit').filter((e) => e.frame.id === id).map((e) => e.frame); },
  };
  for (let k = 1; k <= n; k++) A.join(k);
  A.step(ENTRANCE_MS);
  return A;
}

// Player k's shot flown now, as the fight flies it (fight-crowd's fly): from
// their tank as it stands, over the ground as it is, through the boss as its
// records have it, with the Black Sun wells of this moment. Each projectile
// with its end, end point, contact and arrival.
function fly(A, k, shot, wells = wellsAt(A.fight.rec.attacks, A.now())) {
  const s = A.seat(k);
  const t0 = A.now();
  const contacts = [];
  const view = { bossId: A.boss, s: STUB.createScript({ bossId: A.boss, seed: 1, openAt: 0 }, A.fight.rec), poseAt: STUB.poseAt, weakSpotAt: STUB.weakSpotAt, HIT: STUB.HIT };
  const st = shotState({
    arenaId: A.arenaId, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(A.arenaId).guard, script: view,
    minions: () => [], firer: { x: s.x, y: s.y, facing: shot.f }, t0, wells, onContact: (p, i, c) => { contacts[p] = c; },
  });
  const res = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f });
  return res.projectiles.map((q, j) => ({
    end: q.end, x: q.path[q.endIndex][0], y: q.path[q.endIndex][1], contact: contacts[j] || null,
    at: t0 + Math.round((((q.delay || 0) + q.endIndex) * 1000) / 115),
  }));
}

export async function run(t) {
  const { ok, eq, near } = t;

  t.case('no attacks with nobody active', () => {
    const A = arena({ boss: 'cratermaw', n: 1 });
    const T0 = A.now();
    A.to(T0 + 60000);
    eq([A.of('atk').length, A.of('hit').length], [0, 0], 'one seated, never fired: no attack and no hit in 60 s');
    eq(A.fight.nAct(A.now()), 0, 'nobody active');
    // The moment one fires, the boss attacks; once a minute has passed
    // without a fire, it idles again.
    const F = A.now();
    eq(A.poke(1).ok, true, 'the player fires');
    A.to(F);
    eq(A.atks().map((a) => a.t0), [F], 'the boss attacks at once');
    A.to(F + 90000);
    const starts = A.atks().map((a) => a.t0);
    ok(starts.length >= 3, `it went on attacking while they were active (${starts.length})`);
    ok(starts.every((s) => s < F + 60000), `none starts once nobody has fired for a minute: ${starts.map((s) => s - F).join(', ')}`);
    eq(A.fight.nAct(A.now()), 0, 'nobody active again');
    // In the entrance nobody can fire, so nobody is active and the boss does
    // nothing there either.
    const B = arena({ boss: 'cratermaw', n: 1 });
    eq(B.of('atk').length, 0, 'nothing in the entrance');
  });

  t.case('cadence and the 1.6 s gap', () => {
    // The boss alone. L3 P1 with one player: an attack every 6,500 ms.
    const sky = (n) => tankAt('skyline', -1, n);
    eq(attackInterval(1, 3, 1, TUNING), 6500, 'L3 P1 n 1 is 6,500 ms');
    const H = lone({ boss: 'hydra', tanks: [sky(1)] });
    const starts = range(1, 10).map(() => H.one()[0].t0);
    eq(starts.slice(1).map((s, i) => s - starts[i]), Array(9).fill(6500), 'starts 6,500 apart');
    // A cadence quicker than the attacks land: the next never starts sooner
    // than 1,600 ms after the last landed (Neon Darts land 1,500 after they
    // start: 3,100).
    const quick = structuredClone(TUNING);
    quick.cadence.base = [1000, 1000, 1000];
    const G = lone({ boss: 'hydra', tanks: [sky(1)], tuning: quick });
    const recs = range(1, 8).map(() => G.one()[0]);
    eq(recs.slice(1).map((a, i) => a.t0 - recs[i].impactAt), Array(7).fill(1600), 'each starts 1,600 after the last landed');
    // With the real cadence a slow impact holds the next one back: L5 P3
    // with one player has an interval of 3,600, and the Shadow Meteors land
    // up to 3,500 after they start.
    const W = lone({ boss: 'warden', phase: 3, tanks: [tankAt('eclipse', -1, 1), tankAt('eclipse', 1, 1)] });
    let held = 0, timed = 0, rule = true;
    let last = W.one();
    for (let i = 0; i < 200; i++) {
      const nx = W.one();
      const start = last[0].t0, landed = Math.max(...last.map((a) => a.impactAt));
      const want = Math.max(start + attackInterval(3, 5, 1, TUNING), landed + 1600);
      if (nx[0].t0 !== want) rule = false;
      if (landed + 1600 > start + 3600) held++; else timed++;
      last = nx;
    }
    ok(rule, 'every start is max(last start + interval, last impact + 1,600)');
    ok(held > 20 && timed > 20, `both bind: the gap ${held} times, the interval ${timed} times`);
    // The crowd's interval is read when the attack falls due: a crowd that
    // grows quickens the next attack at once, one that shrinks slows it.
    const C = lone({ boss: 'hydra', tanks: [sky(1), sky(2)] });
    const s0 = C.one()[0].t0;
    C.to(s0 + 1000);
    C.nAct = 31;
    eq(C.one()[0].t0 - s0, Math.round(6500 * 0.7), 'thirty-one active: 6,500 x 0.70');
    const s1 = C.recs[C.recs.length - 1].t0;
    C.to(s1 + 1000);
    C.nAct = 1;
    eq(C.one()[0].t0 - s1, 6500, 'back to one: 6,500 again');

    // In the fight: one player on Skyline Nine (L3) fires at F; the boss
    // starts at F, then every 6,500 ms.
    const A = arena({ boss: 'hydra', n: 1 });
    const F = A.now();
    eq(A.poke(1).ok, true, 'the player fires');
    A.to(F + 13100);
    eq(A.atks().map((a) => a.t0 - F), [0, 6500, 13000], 'starts at F, F + 6,500, F + 13,000');
    // A quicker cadence in the fight: each starts 1,600 after the last landed.
    const Q = arena({ boss: 'hydra', n: 1, tuning: quick });
    const Fq = Q.now();
    Q.poke(1);
    Q.to(Fq + 9400);
    eq(Q.atks().map((a) => a.t0 - Fq), [0, 3100, 6200, 9300], 'starts 3,100 apart: 1,500 to land, then 1,600');
    // At 0:00 the boss escapes and attacks no more, and nothing in flight
    // lands on anyone.
    const E = arena({ boss: 'hydra', n: 3 });
    while (E.now() < E.fight.endsAt - 1000) {
      for (const p of [1, 2, 3]) if (E.seat(p).alive) E.poke(p);
      for (const p of [1, 2, 3]) E.drive(p, 0);
      E.to(Math.min(E.now() + 20000, E.fight.endsAt - 1000));
    }
    E.to(E.fight.endsAt);
    eq(E.fight.state, 'ending', 'the boss escapes at 0:00');
    const nAtk = E.of('atk').length, nHit = E.of('hit').length;
    ok(nAtk > 50, `it attacked all fight long (${nAtk})`);
    E.to(E.now() + 10000);
    eq([E.of('atk').length, E.of('hit').length], [nAtk, nHit], 'after the end: no attack starts and nothing lands');
    // The boss alone, its fight no longer fighting: nothing is due.
    C.fighting = false;
    eq(C.ai.due(C.now), null, 'not fighting: nothing due');
    // While a merge waits for an attack to land, no new attack starts.
    // Fourteen fire (the next start falls due at F + 6,253: 8,450 x 0.74); at
    // F + 5,000 the fifteenth calls the merge, which waits for an attack a
    // suite laid, landing at F + 7,000.
    const M = arena({ boss: 'cratermaw', n: 15, crowd: false });
    const F0 = M.now();
    M.poke(1);
    M.to(F0 + 100);
    for (const k of range(2, 14)) M.poke(k);
    M.to(F0 + 5000);
    M.fight.hooks.addRecord({ id: 'late', weapon: 'regolith_spit', t0: F0 + 4900, markerAt: F0 + 4900, impactAt: F0 + 7000, markers: [{ k: 'circle', x: 40000, r: 450 }], seed: 1, targets: [], show: false });
    M.poke(15);
    eq(M.fight.merge && M.fight.merge.due, F0 + 7000, 'fifteen: the merge waits for it');
    M.to(F0 + 20000);
    eq(M.atks().filter((a) => a.t0 > F0 && a.t0 < F0 + 7000 + MERGE_MS).map((a) => a.t0 - F0), [], 'no attack while it waits (the one due at F + 6,253 included), nor in its 6 s');
    eq(M.of('mega').map((e) => e.frame.at), [F0 + 7000], 'it begins when that attack lands');
    ok(M.atks().some((a) => a.t0 >= F0 + 7000 + MERGE_MS), 'after it the boss attacks again');
    // An attack of the boss's own landing more than 2 s after the merge is
    // called is cancelled (R17), and lands on nobody.
    const R = arena({ boss: 'cratermaw', n: 15, crowd: false });
    R.force('regolith_spit', [1]);
    R.poke(2);
    const sp = R.next(-Infinity);
    eq(sp.impactAt - sp.t0, 2200, 'Regolith Spit at player 1, landing 2,200 after it starts');
    R.to(sp.t0 + 100);
    for (const k of [1, ...range(3, 15)]) R.poke(k);
    eq(R.of('atk').filter((e) => e.frame.a.id === sp.id).map((e) => e.frame.a.cancel), [undefined, 1], 'fifteen: it is 2,100 away, and sent again cancelled');
    R.to(sp.t0 + 20000);
    eq(R.hits(sp.id), [], 'it never lands');
    eq(R.atks().filter((a) => a.t0 > sp.t0 && a.t0 < sp.t0 + 100 + MERGE_MS).length, 0, 'and nothing starts in the merge');
  });

  t.case('targets per attack and spread over sides', () => {
    // Thirteen tanks, seven on the left and six on the right, all active:
    // every attack aims at three, on both sides, for every boss, phase and
    // form (the body attacks and their substitutes counted together).
    const mk = (arena) => [...range(1, 7).map((n) => tankAt(arena, -1, n)), ...range(1, 6).map((n) => tankAt(arena, 1, n))];
    for (const boss of BOSS_IDS) {
      const F = lone({ boss, tanks: mk(ARENA(boss)), nAct: 13 });
      let three = true, both = true, attacks = 0;
      for (let i = 0; i < 60; i++) {
        F.phase = 1 + (i % 3);
        F.mega = i % 4 === 3;
        const recs = F.one();
        if (recs[0].weapon === 'railstorm') continue;
        attacks++;
        const ids = aimedAt(recs, F);
        if (ids.length !== 3) three = false;
        if (new Set(ids.map((id) => F.tank(id).side)).size !== 2) both = false;
      }
      ok(attacks > 40, `${boss}: ${attacks} attacks`);
      ok(three, `${boss}: thirteen active -> three targets every time`);
      ok(both, `${boss}: both sides every time`);
    }
    // k by the crowd: one more for every six more players, at most five.
    const fifty = [...range(1, 25).map((n) => tankAt('skyline', -1, n)), ...range(1, 25).map((n) => tankAt('skyline', 1, n))];
    for (const [n, k] of [[1, 1], [6, 1], [7, 2], [12, 2], [13, 3], [31, 5], [50, 5]]) {
      const F = lone({ boss: 'hydra', tanks: fifty, nAct: n });
      eq([targetsPerAttack(n), aimedAt(F.one(), F).length], [k, k], `${n} active -> ${k}`);
    }
    // One target at a time: the sides take turns.
    const S = lone({ boss: 'hydra', tanks: [tankAt('skyline', -1, 1), tankAt('skyline', -1, 2), tankAt('skyline', 1, 1)] });
    const sides = range(1, 20).map(() => S.tank(aimedAt(S.one(), S)[0]).side);
    ok(sides.every((s, i) => i === 0 || s !== sides[i - 1]), `one target: the sides alternate (${sides.join(' ')})`);
    // Fewer tanks than k: all of them.
    const few = lone({ boss: 'hydra', tanks: [tankAt('skyline', -1, 1), tankAt('skyline', -1, 2), tankAt('skyline', 1, 1)], nAct: 31 });
    eq(aimedAt(few.one(), few).length, 3, 'k 5 with three tanks: the three');
    // Railstorm locks on to each of up to six tanks.
    const eight = [...range(1, 4).map((n) => tankAt('citadel', -1, n)), ...range(1, 4).map((n) => tankAt('citadel', 1, n))];
    const R8 = lone({ boss: 'stormwing', tanks: eight, mega: true });
    R8.ai.force('railstorm');
    const rs = R8.one();
    eq([rs.length, rs[0].targets.length, rs[0].markers.length, new Set(rs[0].targets).size], [1, 6, 6, 6], 'Railstorm: six of eight tanks, a circle under each');
    const R4 = lone({ boss: 'stormwing', tanks: eight.slice(0, 2).concat(eight.slice(4, 6)), mega: true });
    R4.ai.force('railstorm');
    eq(R4.one()[0].targets.length, 4, 'Railstorm with four tanks: all four');
  });

  t.case('never a respawning tank; prefers untargeted', () => {
    // Three tanks a side, one target an attack: a tank is never aimed at
    // again while one the last two attacks left alone is on its side.
    const tanks = [1, 2, 3].flatMap((n) => [tankAt('skyline', -1, n), tankAt('skyline', 1, n)]);
    const F = lone({ boss: 'hydra', tanks });
    const seq = range(1, 60).map(() => aimedAt(F.one(), F)[0]);
    ok(seq.every((id, i) => i < 2 || (id !== seq[i - 1] && id !== seq[i - 2])), `never one of the last two: ${seq.slice(0, 12).join(' ')}`);
    eq(new Set(seq).size, 6, 'every tank is aimed at in turn');
    // A destroyed tank, waiting to respawn, is never aimed at, even when it
    // is the only one its side has not been hit by lately.
    F.tank('L2').alive = false;
    const later = range(1, 40).map(() => aimedAt(F.one(), F)[0]);
    ok(!later.includes('L2'), 'L2 respawning: never aimed at');
    ok(later.includes('L1') && later.includes('L3'), 'the left side still is, through L1 and L3');
    F.tank('L1').alive = false;
    F.tank('L3').alive = false;
    const right = range(1, 12).map(() => aimedAt(F.one(), F)[0]);
    ok(right.every((id) => id[0] === 'R'), `the whole left side respawning: every attack goes right (${right.join(' ')})`);
    for (const s of F.seats) s.alive = false;
    F.to(F.now + 10000);
    eq(F.ai.due(F.now), null, 'every tank respawning: once the last attack has landed, nothing is due');
    F.tank('R2').alive = true;
    eq(aimedAt(F.one(), F), ['R2'], 'one back: it is aimed at');
    // In the fight: player 2's tank is destroyed; until it respawns 10 s
    // later the boss aims only at player 1.
    const A = arena({ boss: 'cratermaw', n: 2 });
    A.poke(1);
    A.to(A.now() + 20000);
    const T = A.now();
    A.fight.hooks.damageTank(ID(2), TANK_HP, 'test');
    A.to(T + 9999);
    const during = A.atks().filter((a) => a.t0 >= T);
    ok(during.length >= 1, `the boss attacked while it waited (${during.length})`);
    ok(during.every((a) => !a.targets.includes(A.h(2))), 'never at the destroyed tank');
    eq(A.seat(2).alive, false, 'still waiting to respawn');
    // A tank that comes back the moment an attack starts comes back clear of
    // it: the boss's attacks are laid before the seats' timers in that
    // millisecond. Player 1 (left lane 1) is destroyed at K; player 2 starts
    // the boss at K + 1,550, so its second attack, a Drill Charge over
    // player 3 (left lane 2) that covers lane 1 too, starts at K + 10,000,
    // the moment player 1 comes back.
    const B = arena({ boss: 'cratermaw', n: 3 });
    const K = B.now();
    B.fight.hooks.damageTank(ID(1), TANK_HP, 'test');
    B.to(K + 1550);
    B.poke(2);
    const first = B.next(-Infinity);
    B.force('drill_charge', [3]);
    const drill = B.next(first.t0);
    eq([drill.t0, drill.markers], [K + 10000, [{ k: 'strip', x0: 21840 - 1100, x1: 21840 + 1100 }]], 'the Drill Charge starts at K + 10,000, over lanes 1 and 2');
    B.to(K + 10000);
    eq([B.seat(1).alive, B.x(1)], [true, 20400], 'player 1 comes back at that moment, in lane 3, clear of it');
    B.to(drill.impactAt);
    eq(B.hits(drill.id)[0].hits.map(([h]) => h).includes(B.h(1)), false, 'and is not hit');
  });

  t.case('every marker at least 1.5 s before impact', () => {
    // Every boss, every phase, normal and mega, at k 5, with tanks inside the
    // frame and out in both extensions (so body attacks, their substitutes
    // and Regolith Spit's shown and unshown records all come up).
    const all = [];
    let attacks = 0;
    for (const boss of BOSS_IDS) {
      const a = ARENA(boss);
      const tanks = [-1, 1].flatMap((side) => [1, 2, 3, 4, 6, 9, 14, 20, 25].map((n) => tankAt(a, side, n)));
      for (const mega of [false, true]) {
        for (const phase of [1, 2, 3]) {
          const F = lone({ boss, tanks, nAct: 31, phase, mega, seed: 11 + phase });
          for (let i = 0; i < 20; i++) if (F.one()) attacks++;
          F.to(F.now + 10000);
          all.push(...F.recs);
        }
      }
    }
    ok(attacks >= 500, `${attacks} attacks, ${all.length} records`);
    const short = all.filter((a) => a.markers.some((m) => at(a, m) - a.markerAt < 1500));
    eq(short.length, 0, 'every marker shows at least 1,500 ms before it lands');
    ok(all.every((a) => a.markerAt >= a.t0), 'no marker before its attack starts');
    const locks = all.filter((a) => a.lockAt !== undefined);
    ok(locks.length > 20, `tracking markers locked (${locks.length})`);
    eq(locks.filter((a) => a.impactAt - a.lockAt < 1500).length, 0, 'every tracking marker locks at least 1,500 ms before it lands');
    ok(locks.every((a) => a.track.every((tr) => tr.lockAt === a.lockAt)), 'and locks when its track said');
    const seen = new Set(all.map((a) => a.weapon));
    eq(Object.keys(WEAPONS).filter((w) => !seen.has(w)), [], 'every weapon came up');
    // Each weapon's markers for one tank: its own count, or one (Railstorm
    // one a tank; Temple Stomp, the Sun Chakrams and Corona Flare two, one
    // a side), every count of a range coming up in 40 throws.
    const counts = {};
    const sameWay = [];
    for (const w of Object.keys(WEAPONS)) {
      const boss = WEAPONS[w].boss;
      const F = lone({ boss, tanks: [tankAt(ARENA(boss), -1, 2)], mega: true, seed: 5 });
      counts[w] = new Set();
      for (let i = 0; i < 40; i++) {
        F.ai.force(w);
        const [a] = F.one();
        counts[w].add(a.markers.length);
        // Crossing beams: each sweeps the other way from the one before.
        const dir = a.markers.map((m) => Math.sign(m.x1 - m.x0));
        if (a.markers[0].k === 'line' && dir.some((d, j) => j > 0 && d === dir[j - 1])) sameWay.push(`${w} ${a.id}`);
      }
    }
    const want = (w) => {
      const W = WEAPONS[w];
      if (['temple_stomp', 'sun_chakrams', 'corona_flare'].includes(w)) return [2];
      if (w === 'railstorm' || !W.count) return [1];
      return range(W.count[0], W.count[1]);
    };
    eq(Object.keys(WEAPONS).filter((w) => [...counts[w]].sort().join() !== want(w).join()).map((w) => `${w}: ${[...counts[w]].sort().join()}`), [], 'each weapon lays its own count of markers, every count of its range seen');
    eq(sameWay, [], 'crossing beams sweep in turn opposite ways');
    // With a crowd too, Temple Stomp and the Sun Chakrams lay their pair and
    // nothing more: one strip or circle a side (3.5). The mega form's k 5
    // among eight tanks inside the frame and two outside: the pair at two
    // targets, the ranged attack at the other three, every target in one
    // record and under one of its areas.
    const mid = (m) => (m.k === 'strip' ? (m.x0 + m.x1) / 2 : m.x);
    for (const w of ['temple_stomp', 'sun_chakrams']) {
      const a = ARENA(WEAPONS[w].boss);
      const crowd = [-1, 1].flatMap((side) => [1, 2, 3, 4, 9].map((n) => tankAt(a, side, n)));
      const F = lone({ boss: WEAPONS[w].boss, tanks: crowd, nAct: 25, mega: true, seed: 9 });
      const wrong = [];
      let extra = 0;
      for (let i = 0; i < 200; i++) {
        F.ai.force(w);
        const recs = F.one();
        const own = recs.filter((r) => r.weapon === w), rest = recs.filter((r) => r.weapon !== w);
        const hs = recs.flatMap((r) => r.targets);
        const xOf = (h) => F.seats.find((s) => s.h === h).x;
        if (hs.filter((h) => inFrame(xOf(h))).length > 2) extra++;
        const pairOk = own.length === 1 && own[0].markers.length === 2 && own[0].markers.filter((m) => mid(m) < BOSS_X).length === 1;
        const restOk = rest.length <= 1 && rest.every((r) => r.weapon === SUBSTITUTE[w]);
        const eachOk = hs.length === 5 && new Set(hs).size === 5 && recs.every((r) => r.targets.every((h) => r.markers.some((m) => within(m, xOf(h)))));
        if (!pairOk || !restOk || !eachOk) wrong.push(recs.map((r) => `${r.weapon} ${r.targets.join('')} ${r.markers.length}`).join(' + '));
      }
      ok(extra >= 150, `${w}: more than two targets inside the frame in ${extra} of 200 attacks`);
      eq(wrong.slice(0, 3), [], `${w}: its two areas, one a side, every time; every other target the ranged attack`);
    }
    // The draw: the phase's weapons by their weights, and once merged the
    // mega form's 40% of the time. One tank inside the frame, so every
    // attack is the weapon drawn; 1,000 attacks a phase and form.
    const off = [];
    for (const boss of BOSS_IDS) {
      for (const mega of [false, true]) {
        for (const phase of [1, 2, 3]) {
          const F = lone({ boss, tanks: [tankAt(ARENA(boss), -1, 1)], phase, mega, seed: 100 + phase });
          const n = {};
          for (let i = 0; i < 1000; i++) { const w = F.one()[0].weapon; n[w] = (n[w] || 0) + 1; }
          const expect = {};
          for (const { w, weight } of BOSS_DATA[boss].phases[phase]) expect[w] = (expect[w] || 0) + (mega ? 0.6 : 1) * weight;
          if (mega) for (const { w, weight } of BOSS_DATA[boss].mega) expect[w] = (expect[w] || 0) + 0.4 * weight;
          for (const w of new Set([...Object.keys(n), ...Object.keys(expect)])) {
            const got = (n[w] || 0) / 1000;
            if (Math.abs(got - (expect[w] || 0)) > 0.05) off.push(`${boss} P${phase}${mega ? ' mega' : ''} ${w}: ${got} against ${(expect[w] || 0).toFixed(2)}`);
          }
        }
      }
    }
    eq(off, [], 'every boss, phase and form draws within 0.05 of its weights');
  });

  t.case('inside the marker hit, outside not', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the damages are the weapons' own (D and d 1), so this checks the mechanism.
    // One weapon of each marker shape, fired at one tank at X; six more
    // tanks put down after it starts, at the area's edges: one unit inside,
    // on the edge (inside: edges count), one unit outside.
    const shapes = [
      ['stormwing', 'railstorm', 650],          // circle r 650 (it tracks, but its tank stands still)
      ['hydra', 'neon_darts', 900],             // strip 1,800
      ['scorpion', 'stinger_laser', 1200],      // line 2,400 on the floor
      ['cratermaw', 'orbital_drill', 300],      // beam 600 wide
    ];
    for (const [boss, w, half] of shapes) {
      const ar = ARENA(boss), X = laneX(ar, -1, 3);
      const probes = { a: -half - 1, b: -half, c: -half + 1, d: half - 1, e: half, f: half + 1 };
      const tanks = [{ id: 'T', h: 'TT', side: -1, x: X }, ...Object.keys(probes).map((k, i) => ({ id: k, h: `P${k}`, side: -1, x: 600 + i }))];
      const F = lone({ boss, tuning: START, tanks, mega: true });
      F.ai.force(w, ['T']);
      const [a] = F.one();
      const ends = a.markers.map(span);
      eq(ends, [[X - half, X + half]], `${w}: one area, centred on the tank`);
      for (const [k, d] of Object.entries(probes)) F.tank(k).x = X + d;
      F.to(a.impactAt);
      const hit = F.hits.filter((h) => h.at === a.impactAt).map((h) => h.id).sort();
      eq(hit, ['T', 'b', 'c', 'd', 'e'], `${w}: inside and on the edges hit, one unit out not`);
      ok(F.hits.every((h) => h.dmg === WEAPONS[w].dmg), `${w}: ${WEAPONS[w].dmg} each`);
      const frame = F.frames.filter((e) => e.f.op === 'hit').pop().f;
      eq([frame.type, frame.id, frame.hits.length, frame.hits[0]], ['wb', a.id, 5, ['TT', WEAPONS[w].dmg, TANK_HP - WEAPONS[w].dmg, 0]], `${w}: hit {id, hits: [[h, dmg, hp, dead]]}`);
    }
    // Where a tank is when it lands is what counts, not where it was when
    // the marker went down: one drives out, one drives in.
    const X = laneX('skyline', -1, 3);
    const D = lone({ boss: 'hydra', tuning: START, tanks: [{ id: 'T', h: 'TT', side: -1, x: X }, { id: 'o', h: 'Po', side: -1, x: X + 500 }, { id: 'i', h: 'Pi', side: -1, x: X - 2000 }] });
    D.ai.force('neon_darts', ['T']);
    const [d] = D.one();
    D.to(d.impactAt - 1);
    D.tank('o').x = X + 901;
    D.tank('i').x = X - 900;
    D.to(d.impactAt);
    eq(D.hits.map((h) => h.id).sort(), ['T', 'i'], 'the one that drove out is not hit; the one that drove in is');
    // The harness's factor D scales every point of it.
    const half = structuredClone(START);
    half.D[LEVEL('hydra') - 1] = 0.5;
    const H = lone({ boss: 'hydra', tanks: [{ id: 'T', h: 'TT', side: -1, x: X }], tuning: half });
    H.ai.force('neon_darts');
    const [h] = H.one();
    H.to(h.impactAt);
    eq(H.hits.map((q) => q.dmg), [20], 'D 0.5: Neon Darts do 20');
  });

  t.case('max one / max two', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the damages are the weapons' own (D and d 1), so this checks the mechanism.
    // Three tanks a hundred apart, one Broadside at each: their fans
    // overlap, and a tank under three of the circles takes 35 once.
    const X = laneX('citadel', -1, 4);
    const tanks = [0, 100, 200].map((d, i) => ({ id: `T${i}`, h: `T${i}`, side: -1, x: X + d }));
    const B = lone({ boss: 'stormwing', tuning: START, tanks: [...tanks, { id: 'p', h: 'PP', side: -1, x: 600 }] });
    B.ai.force('broadside', ['T0', 'T1', 'T2']);
    const [b] = B.one();
    eq(b.markers.map((m) => m.x - X), [-1400, -700, 0, 700, 1400, -1300, -600, 100, 800, 1500, -1200, -500, 200, 900, 1600], 'three fans of five, 700 apart, each centred on its tank');
    B.tank('p').x = X + 100;
    eq(b.markers.filter((m) => within(m, X + 100)).length >= 3, true, 'the probe stands under three circles or more');
    B.to(b.impactAt);
    eq(B.hits.filter((h) => h.id === 'p').map((h) => h.dmg), [35], 'and takes 35, once');
    eq(B.hits.filter((h) => h.id !== 'p').map((h) => h.dmg), [35, 35, 35], 'so does each of the three');
    // The Shadow Meteors fall one after another, 400 ms apart; a tank under
    // three of them takes 45 twice ("max two"), one under one 45 once.
    const E = laneX('eclipse', -1, 3);
    let found = null;
    for (let seed = 1; seed < 60 && !found; seed++) {
      const M = lone({ boss: 'warden', tuning: START, phase: 3, seed, tanks: [{ id: 'T', h: 'TT', side: -1, x: E }, { id: 'p', h: 'PP', side: -1, x: 600 }, { id: 'q', h: 'QQ', side: -1, x: 700 }] });
      M.ai.force('shadow_meteors', ['T']);
      const [m] = M.one();
      M.ai.hold();
      const under = (x) => m.markers.filter((c) => within(c, x)).length;
      let x3 = null, x1 = null;
      for (let x = E - 2000; x <= E + 2000; x++) {
        if (x3 === null && under(x) >= 3) x3 = x;
        if (x1 === null && under(x) === 1 && Math.abs(x - E) > 50) x1 = x;
      }
      if (x3 !== null && x1 !== null) found = { M, m, x3, x1 };
    }
    ok(found, 'a meteor shower with a spot under three of them');
    if (found) {
      const { M, m, x3, x1 } = found;
      eq(m.markers.map((c) => c.at - m.markerAt), m.markers.map((c, i) => 1500 + 400 * i), 'each meteor lands 400 ms after the last, the first 1,500 after its marker');
      eq(m.impactAt, m.markers[m.markers.length - 1].at, 'the record lands with its last meteor');
      M.tank('p').x = x3;
      M.tank('q').x = x1;
      M.to(m.impactAt);
      const p = M.hits.filter((h) => h.id === 'p');
      eq(p.map((h) => h.dmg), [45, 45], 'under three: 45 twice');
      eq(p.map((h) => h.at), m.markers.filter((c) => within(c, x3)).map((c) => c.at).slice(0, 2), 'from the first two that fall on it');
      eq(M.hits.filter((h) => h.id === 'q').map((h) => h.dmg), [45], 'under one: 45 once');
    }
    // The Sunfire Orbs' flame patches: 8 every 2 s for 6 s, and a tank in
    // two patches of one attack is bitten once a beat.
    let fire = null;
    for (let seed = 1; seed < 60 && !fire; seed++) {
      const S = lone({ boss: 'warden', tuning: START, seed, tanks: [{ id: 'T', h: 'TT', side: -1, x: E }, { id: 'p', h: 'PP', side: -1, x: 600 }] });
      S.ai.force('sunfire_orbs', ['T']);
      const [s] = S.one();
      S.ai.hold();     // nothing else lands on the probe while the patches burn
      let x2 = null;
      for (let x = E - 2200; x <= E + 2200 && x2 === null; x++) if (s.markers.filter((c) => within(c, x)).length >= 2) x2 = x;
      if (x2 !== null) fire = { S, s, x2 };
    }
    ok(fire, 'an orb shower with a spot under two orbs');
    if (fire) {
      const { S, s, x2 } = fire;
      S.tank('p').x = x2;
      S.to(s.impactAt + 10000);
      const p = S.hits.filter((h) => h.id === 'p');
      eq(p.map((h) => [h.at - s.impactAt, h.dmg]), [[0, 40], [2000, 8], [4000, 8], [6000, 8]], 'the orbs 40 once, then three bites of 8, one a beat');
    }
    // "Max one" is per attack, however many records it lays. A body attack at
    // a tank inside the frame (left lane 4) and its substitute at one outside
    // (left lane 5) overlap; a tank under both takes the one that lands
    // first, once. Landing together: the Ceiling Drop (50; its circle a
    // radius inside the frame, 18,900-20,900) and the Stinger Laser (40;
    // 17,400-19,800 on the floor) both at 1,500.
    const G4 = tankAt('geode', -1, 4), G5 = tankAt('geode', -1, 5);
    const CD = lone({ boss: 'scorpion', tuning: START, tanks: [G4, G5, { id: 'p', h: 'PP', side: -1, x: 19200 }] });
    CD.ai.force('ceiling_drop', [G4.id, G5.id]);
    const cd = CD.one();
    CD.ai.hold();
    eq(cd.map((a) => [a.weapon, a.targets, a.impactAt - a.t0, a.markers.map(span)]), [['ceiling_drop', [G4.h], 1500, [[18900, 20900]]], ['stinger_laser', [G5.h], 1500, [[17400, 19800]]]], 'Ceiling Drop at lane 4, Stinger Laser at lane 5, landing together');
    CD.to(CD.now + 5000);
    eq(['p', G4.id, G5.id].map((id) => CD.hits.filter((h) => h.id === id).map((h) => h.dmg)), [[50], [50], [40]], 'under both: 50 once (lane 4 and the probe); under the laser only: 40');
    // Landing apart: the Eclipse Titan's Sun Chakrams (30 at 1,600, a circle
    // of 500 over lane 4 and its mirror) and the Black Sun (60 falling to 20,
    // r 1,600 over lane 5, at 3,000). The chakram's tank and the probe are
    // under the Black Sun too, and it passes them by.
    const E4 = tankAt('eclipse', -1, 4), E5 = tankAt('eclipse', -1, 5);
    const SC = lone({ boss: 'warden', tuning: START, mega: true, tanks: [E4, E5, { id: 'p', h: 'PP', side: -1, x: 19600 }] });
    SC.ai.force('sun_chakrams', [E4.id, E5.id]);
    const sc = SC.one();
    SC.ai.hold();
    eq(sc.map((a) => [a.weapon, a.targets, a.impactAt - a.t0, a.markers.map(span)]), [['sun_chakrams', [E4.h], 1600, [[19000, 20000], [29800, 30800]]], ['black_sun', [E5.h], 3000, [[17000, 20200]]]], 'Sun Chakrams at lane 4, the Black Sun at lane 5, landing 1.4 s apart');
    SC.to(SC.now + 5000);
    eq(['p', E4.id, E5.id].map((id) => SC.hits.filter((h) => h.id === id).map((h) => [h.at - sc[0].t0, h.dmg])), [[[1600, 30]], [[1600, 30]], [[3000, 60]]], 'under both: 30 from the chakram, nothing from the Black Sun; under the Black Sun only: 60');
    // Regolith Spit's two records (unshown at lane 4, shown at lane 5): a
    // tank under a circle of each takes 20 once.
    const C4 = tankAt('lunar', -1, 4), C5 = tankAt('lunar', -1, 5);
    let spat = null;
    for (let seed = 1; seed < 60 && !spat; seed++) {
      const RS = lone({ boss: 'cratermaw', tuning: START, seed, tanks: [C4, C5, { id: 'p', h: 'PP', side: -1, x: 600 }] });
      RS.ai.force('regolith_spit', [C4.id, C5.id]);
      const rs = RS.one();
      RS.ai.hold();
      let x2 = null;
      for (let x = C5.x - 1500; x <= C4.x + 1500 && x2 === null; x++) if (rs.every((a) => a.markers.some((c) => within(c, x)))) x2 = x;
      if (x2 !== null) spat = { RS, rs, x2 };
    }
    ok(spat, 'a spit at lanes 4 and 5 with a spot under a circle of each record');
    if (spat) {
      const { RS, rs, x2 } = spat;
      eq(rs.map((a) => [a.weapon, a.targets, a.show]), [['regolith_spit', [C4.h], false], ['regolith_spit', [C5.h], true]], 'two records of one Regolith Spit');
      RS.tank('p').x = x2;
      RS.to(RS.now + 5000);
      eq(RS.hits.filter((h) => h.id === 'p').map((h) => h.dmg), [20], 'under both: 20 once');
    }
  });

  t.case('reach rule: body attacks never drawn at extension lanes', () => {
    // Cratermaw, its one tank in left lane 9: 2,000 attacks over its three
    // phases (and 300 more of its mega form). No body attack is ever aimed
    // at it; it gets Regolith Spit, shown (the throw starts out of its view).
    const lane9 = tankAt('lunar', -1, 9);
    const F = lone({ boss: 'cratermaw', tanks: [lane9] });
    for (let i = 0; i < 2000; i++) { F.phase = 1 + (i % 3); F.one(); }
    F.mega = true;
    for (let i = 0; i < 300; i++) { F.phase = 1 + (i % 3); F.one(); }
    const bodyAt = F.recs.filter((a) => WEAPONS[a.weapon].body && a.targets.includes(lane9.h));
    eq(bodyAt.length, 0, 'no Drill Charge, Moon Slam, Undermine or Crown Grinder at lane 9');
    const spit = F.recs.filter((a) => a.weapon === 'regolith_spit');
    ok(spit.length >= 2000, `Regolith Spit instead (${spit.length})`);
    ok(spit.every((a) => a.show === true && a.targets.includes(lane9.h)), 'every one at it, shown');
    eq([...new Set(F.recs.map((a) => a.weapon))].sort(), ['orbital_drill', 'regolith_spit'], 'nothing else: the mega form\'s Orbital Drill is thrown');
    // Inside the frame (lane 4) the same boss uses its body.
    const in4 = lone({ boss: 'cratermaw', tanks: [tankAt('lunar', -1, 4)] });
    for (let i = 0; i < 300; i++) { in4.phase = 1 + (i % 3); in4.one(); }
    const used = new Set(in4.recs.map((a) => a.weapon));
    ok(['drill_charge', 'moon_slam', 'undermine'].every((w) => used.has(w)), `lane 4 gets the body attacks (${[...used].join(', ')})`);
    ok(in4.recs.filter((a) => a.weapon === 'regolith_spit').every((a) => a.show === false), 'and its Regolith Spit unshown');
    // It is where the tank stands that counts: a lane-4 tank that has driven
    // out past the frame's edge gets the ranged attack.
    const out = lone({ boss: 'cratermaw', tanks: [{ ...tankAt('lunar', -1, 4), x: FRAME_X0 - 1 }] });
    for (let i = 0; i < 100; i++) { out.phase = 1 + (i % 3); out.one(); }
    eq([...new Set(out.recs.map((a) => a.weapon))], ['regolith_spit'], 'driven out of the frame: Regolith Spit only');
    // One Regolith Spit at a tank inside the frame and one outside: unshown
    // for the first (its throw is in view), shown for the second, so a
    // record each.
    const L2 = tankAt('lunar', -1, 2);
    const mix = lone({ boss: 'cratermaw', tanks: [L2, lane9] });
    mix.ai.force('regolith_spit', [L2.id, lane9.id]);
    eq(mix.one().map((a) => [a.weapon, a.targets, a.show, a.markers.length]), [['regolith_spit', [L2.h], false, 3], ['regolith_spit', [lane9.h], true, 3]], 'two records: unshown at lane 2, shown at lane 9');
  });

  t.case('reach rule: every substitute', () => {
    // Each body attack forced at a tank in lane 5 (each side in turn): the
    // record is its substitute's, with that weapon's own markers.
    for (const [w, sub] of Object.entries(SUBSTITUTE)) {
      const boss = WEAPONS[w].boss;
      for (const side of [-1, 1]) {
        const tk = tankAt(ARENA(boss), side, 5);
        const F = lone({ boss, tanks: [tk], mega: true });
        F.ai.force(w);
        const recs = F.one();
        eq(recs.map((a) => [a.weapon, a.targets, a.show]), [[sub, [tk.h], true]], `${w} at ${side < 0 ? 'left' : 'right'} lane 5 -> ${sub}`);
        ok(recs[0].markers.some((m) => (m.k === 'chain' ? m.h === tk.h : within(m, tk.x))), `${sub} lands on it`);
      }
    }
    // Every target inside the frame gets the body attack itself, one record
    // with a marker set for each (3.0: "one marker set per target"); only a
    // target outside the frame gets the ranged attack.
    const L1 = tankAt('lunar', -1, 1), L2 = tankAt('lunar', -1, 2), L5 = tankAt('lunar', -1, 5);
    const D = lone({ boss: 'cratermaw', tanks: [L1, L2, L5] });
    D.ai.force('drill_charge', [L1.id, L2.id]);
    eq(D.one().map((a) => [a.weapon, a.targets, a.show, a.markers]), [['drill_charge', [L1.h, L2.h], true, [{ k: 'strip', x0: L1.x - 1100, x1: L1.x + 1100 }, { k: 'strip', x0: L2.x - 1100, x1: L2.x + 1100 }]]], 'two targets inside the frame: one Drill Charge, a strip over each');
    D.ai.force('drill_charge', [L1.id, L5.id]);
    eq(D.one().map((a) => [a.weapon, a.targets, a.show]), [['drill_charge', [L1.h], true], ['regolith_spit', [L5.h], true]], 'one inside, one outside: the Drill Charge at the first, Regolith Spit (shown) at the other');
    const R1 = tankAt('lunar', 1, 1);
    const MS = lone({ boss: 'cratermaw', tanks: [L1, R1] });
    MS.ai.force('moon_slam', [L1.id, R1.id]);
    eq(MS.one().map((a) => [a.weapon, a.targets, a.markers]), [['moon_slam', [L1.h, R1.h], [{ k: 'circle', x: 23340, r: 1100 }, { k: 'circle', x: 26460, r: 1100 }]]], 'Moon Slam at a tank on each side: a circle at the spot nearer each');
    // Temple Stomp lands on both sides at once, its pair of strips (3.5: "a
    // strip on each side"): over the first target on each side, and, on a
    // side with none, over the same spot on the other side, mirrored across
    // the boss. A second target on one side gets the ranged attack.
    const wl = tankAt('eclipse', -1, 2), wr = tankAt('eclipse', 1, 1), wl3 = tankAt('eclipse', -1, 3);
    const T = lone({ boss: 'warden', tanks: [wl, wr, wl3] });
    T.ai.force('temple_stomp', [wl.id, wr.id]);
    const [ts] = T.one();
    eq([ts.weapon, ts.targets, ts.markers], ['temple_stomp', [wl.h, wr.h], [{ k: 'strip', x0: wl.x - 1000, x1: wl.x + 1000 }, { k: 'strip', x0: wr.x - 1000, x1: wr.x + 1000 }]], 'two targets: a strip over each');
    T.ai.force('temple_stomp', [wl.id]);
    const [t1] = T.one();
    eq(t1.markers, [{ k: 'strip', x0: wl.x - 1000, x1: wl.x + 1000 }, { k: 'strip', x0: 2 * BOSS_X - wl.x - 1000, x1: 2 * BOSS_X - wl.x + 1000 }], 'one: its own, and the same spot on the other side');
    T.ai.force('temple_stomp', [wr.id]);
    eq(T.one()[0].markers, [{ k: 'strip', x0: wr.x - 1000, x1: wr.x + 1000 }, { k: 'strip', x0: 2 * BOSS_X - wr.x - 1000, x1: 2 * BOSS_X - wr.x + 1000 }], 'one on the right: the same, the other way');
    T.ai.force('temple_stomp', [wl.id, wl3.id]);
    const t2 = T.one();
    eq(t2.map((a) => [a.weapon, a.targets, a.show]), [['temple_stomp', [wl.h], true], ['sunfire_orbs', [wl3.h], true]], 'two on one side: Temple Stomp at the first, Sunfire Orbs at the second');
    eq(t2[0].markers, [{ k: 'strip', x0: wl.x - 1000, x1: wl.x + 1000 }, { k: 'strip', x0: 2 * BOSS_X - wl.x - 1000, x1: 2 * BOSS_X - wl.x + 1000 }], 'still its pair: the first one\'s strip and the same spot on the other side');
    ok(t2.length === 2 && t2[1].markers.some((m) => within(m, wl3.x)), 'and the Sunfire Orbs land on the second');
    // The Eclipse Titan's two chakrams the same way: two circles, never a
    // third that no chakram draws (the Sun Chakrams have no marker, so their
    // area is where the chakrams land, 3.0). Three targets inside the frame,
    // two on the left: the chakrams at the first on each side, the Black Sun
    // at the other.
    const el1 = tankAt('eclipse', -1, 1), el2 = tankAt('eclipse', -1, 2), er1 = tankAt('eclipse', 1, 1), er2 = tankAt('eclipse', 1, 2);
    const SC3 = lone({ boss: 'warden', tanks: [el1, el2, er1, er2], mega: true });
    SC3.ai.force('sun_chakrams', [el1.id, el2.id, er1.id]);
    eq(SC3.one().map((a) => [a.weapon, a.targets, a.show, a.markers]), [['sun_chakrams', [el1.h, er1.h], false, [{ k: 'circle', x: el1.x, r: 500 }, { k: 'circle', x: er1.x, r: 500 }]], ['black_sun', [el2.h], true, [{ k: 'circle', x: el2.x, r: 1600 }]]], 'three inside the frame: two chakrams, one a side, and the Black Sun at the other');
    SC3.ai.force('sun_chakrams', [er1.id, er2.id]);
    eq(SC3.one().map((a) => [a.weapon, a.targets, a.markers]), [['sun_chakrams', [er1.h], [{ k: 'circle', x: er1.x, r: 500 }, { k: 'circle', x: 2 * BOSS_X - er1.x, r: 500 }]], ['black_sun', [er2.h], [{ k: 'circle', x: er2.x, r: 1600 }]]], 'two on the right: the chakrams at the first and its mirror, the Black Sun at the second');
    // A body attack's area stays inside the approved frame, sliding inward
    // and still covering its tank.
    const L4 = tankAt('lunar', -1, 4);
    const E = lone({ boss: 'cratermaw', tanks: [L4] });
    E.ai.force('drill_charge');
    eq(E.one()[0].markers, [{ k: 'strip', x0: FRAME_X0, x1: FRAME_X0 + 2200 }], 'Drill Charge at lane 4: the strip slides inside the frame');
    E.ai.force('undermine');
    eq(E.one()[0].markers, [{ k: 'circle', x: FRAME_X0 + 700, r: 700 }], 'Undermine at lane 4: its circle a radius inside the frame');
    E.ai.force('moon_slam');
    eq(E.one()[0].markers, [{ k: 'circle', x: 23340, r: 1100 }], 'Moon Slam lands at 23,340, the nearer of its two spots');
    ok(FRAME_X0 <= 23340 - 1100 && 26460 + 1100 <= FRAME_X1, 'both of its spots inside the frame');
  });

  t.case('thrown attacks land in every lane', () => {
    // Every weapon the boss throws (the substitutes among them), at a tank in
    // every lane of both sides: its area covers that tank.
    let tried = 0;
    const missed = [];
    for (const boss of BOSS_IDS) {
      const thrown = Object.keys(WEAPONS).filter((w) => WEAPONS[w].boss === boss && !WEAPONS[w].body);
      for (const side of [-1, 1]) {
        for (const n of range(1, 25)) {
          const tk = tankAt(ARENA(boss), side, n);
          const F = lone({ boss, tanks: [tk], mega: true, seed: n });
          for (const w of thrown) {
            F.ai.force(w);
            const recs = F.one();
            tried++;
            const covered = recs.every((a) => a.weapon === w) && recs.some((a) => a.markers.some((m) => (m.k === 'chain' ? m.h === tk.h : within(m, tk.x))));
            if (!covered) missed.push(`${w}@${side}:${n}`);
          }
        }
      }
    }
    ok(tried >= 800, `${tried} thrown attacks`);
    eq(missed, [], 'every one lands on its tank, lane 25 included');
    eq(laneX('lunar', -1, 25), 600, 'lane 25 is 600 from the world\'s end');
    // Corona Flare comes down on both flanks: over its tank, and over the same
    // spot on the other side, whatever the lane.
    const cl = tankAt('eclipse', -1, 25);
    const CF = lone({ boss: 'warden', tanks: [cl] });
    CF.ai.force('corona_flare');
    eq(CF.one()[0].markers, [{ k: 'strip', x0: cl.x - 1200, x1: cl.x + 1200 }, { k: 'strip', x0: 2 * BOSS_X - cl.x - 1200, x1: 2 * BOSS_X - cl.x + 1200 }], 'two strips of 2,400: lane 25 left and lane 25 right');
  });

  t.case('chain lightning: neighbours at 900 break it; 800 chains', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the 40 and 30 are the bolt's own (D and d 1), so this checks the mechanism.
    // Stormwing on the Sky Citadel. Eleven players fill the lanes; player 2
    // (right lane 1) keeps the boss awake. Left lanes 4, 5 and 6 (players 7,
    // 9 and 11) stand 900 apart, past the bolt's 800.
    const A = arena({ boss: 'stormwing', n: 11, tuning: START });
    eq([7, 9, 11].map((k) => A.x(k)), [19500, 18600, 17700], 'left lanes 4-6: 900 apart');
    const chain = (target) => {
      A.force('chain_lightning', [target]);
      const a = A.next(A.atks().reduce((m, q) => Math.max(m, q.t0), -Infinity));
      A.to(a.impactAt);
      const [f] = A.hits(a.id);
      return [a, f.hits.map(([h, dmg]) => [h, dmg]).sort()];
    };
    const named = (pairs) => pairs.map(([k, dmg]) => [A.h(k), dmg]).sort();
    eq(A.poke(2).ok, true, 'player 2 fires');
    const [a1, h1] = chain(9);
    eq([a1.weapon, a1.markers], ['chain_lightning', [{ k: 'chain', h: A.h(9) }]], 'the marker is the tank it strikes first');
    eq(h1, named([[9, 40]]), 'neighbours 900 away: only the first, 40');
    // Player 11 drives two ticks toward player 9: 780 apart.
    A.drive(11, 1); A.step(90); A.drive(11, 0);
    eq(A.x(9) - A.x(11), 780, '780 apart');
    eq(chain(9)[1], named([[9, 40], [11, 30]]), 'within 800 it jumps: 40, then 30');
    // Player 7 drives two ticks the other way: the bolt goes from 11 to 9 and
    // on to 7 (1,560 from 11), a chain.
    A.drive(7, -1); A.step(90); A.drive(7, 0);
    eq(A.x(7) - A.x(9), 780, 'player 7 780 from player 9');
    eq(chain(11)[1], named([[11, 40], [9, 30], [7, 30]]), 'struck through a struck tank: 11, 9, then 7');
    // Player 11 backs off one tick: 840 from player 9, out of the chain.
    A.drive(11, -1); A.step(45); A.drive(11, 0);
    eq(A.x(9) - A.x(11), 840, '840 apart');
    eq(chain(7)[1], named([[7, 40], [9, 30]]), 'past 800 it stops: 7, 9, and not 11');
    // Pre-flight ruling RL-1: the Citadel's lanes 1 and 2 stand 600 apart
    // until the owner rules at the preview gate, so the bolt jumps between
    // them. Pinned here so a change at G1 shows.
    eq(A.x(1) - A.x(3), 600, 'Citadel lanes 1 and 2: 600 apart');
    eq(chain(1)[1], named([[1, 40], [3, 30]]), 'and the bolt jumps between them');
    // Its reach to the unit: 800 is within it, 801 is not.
    const X = laneX('citadel', -1, 5);
    const L = lone({ boss: 'stormwing', tuning: START, tanks: [{ id: 'f', h: 'FF', side: -1, x: X }, { id: 'a', h: 'AA', side: -1, x: X + 800 }, { id: 'b', h: 'BB', side: -1, x: X - 801 }, { id: 'c', h: 'CC', side: -1, x: X + 1600 }] });
    L.ai.force('chain_lightning', ['f']);
    const [c] = L.one();
    L.to(c.impactAt);
    eq(L.hits.map((q) => [q.id, q.dmg]).sort(), [['a', 30], ['c', 30], ['f', 40]], 'at 800 it jumps, and on 800 more; at 801 it does not');
  });

  t.case('EMP stuns driving 3 s', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the 20 is the pulse's own (D and d 1), so this checks the mechanism.
    // The Neon Hydra on Skyline Nine. Players 1, 3 and 5 at left lanes 1-3
    // (22,740, 21,840, 20,400); player 2 keeps the boss awake.
    const A = arena({ boss: 'hydra', n: 5, tuning: START });
    A.force('emp_pulse', [1]);
    eq(A.poke(2).ok, true, 'player 2 fires');
    const a = A.next(-Infinity);
    eq([a.weapon, a.markers], ['emp_pulse', [{ k: 'strip', x0: 22740 - 1500, x1: 22740 + 1500 }]], 'a 3,000 strip over player 1');
    A.to(a.impactAt);
    const I = a.impactAt;
    eq(A.hits(a.id).map((f) => f.hits.map(([h, dmg]) => [h, dmg]).sort()), [[[A.h(1), 20], [A.h(3), 20]].sort()], '20 to the two inside (player 5 at 20,400 is not)');
    eq([1, 3, 5].map((k) => A.seat(k).stunUntil), [I + 3000, I + 3000, 0], 'the two stunned for 3 s from the impact');
    const told = A.frames.filter((e) => e.to === ID(1) && e.frame.op === 'you').pop().frame;
    eq(told.stun, I + 3000, 'player 1 is told: you with stun');
    const x1 = A.x(1), x5 = A.x(5), fuel = A.seat(1).fuel;
    A.drive(1, -1);
    A.drive(5, -1);
    A.to(I + 2999);
    eq(A.x(1), x1, 'player 1 holds the drive: it does not move until the stun ends');
    eq(A.seat(1).fuel, fuel, 'nor spend fuel');
    ok(A.x(5) < x5, 'player 5, not stunned, drives away');
    A.to(I + 3000 + 45);
    ok(A.x(1) < x1, 'after the stun player 1 moves');
  });

  t.case('Black Sun pulls 350 u/s and bends shells', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the 60 to 20 fall-off is the weapon's own (D and d 1), so this checks the mechanism.
    // The Eclipse Warden on the Eclipse Temple, its Black Sun over player 9
    // (left lane 5, 18,600). Thirteen players: left lanes 1-7 are players 1,
    // 3, 5, 7, 9, 11, 13.
    const A = arena({ boss: 'warden', n: 13, tuning: START });
    const C = 18600;
    eq(A.x(9), C, 'player 9 at 18,600');
    // Player 3 drives to 21,000 (exactly 2,400 from the centre), player 1 to
    // 21,060 (2,460: out of reach).
    A.drive(3, -1); A.step(14 * 45); A.drive(3, 0);
    A.drive(1, -1); A.step(28 * 45); A.drive(1, 0);
    eq([A.x(3), A.x(1)], [21000, 21060], 'at 2,400 and 2,460 from the centre');
    A.step(2000);
    A.force('black_sun', [9]);
    const before = Object.fromEntries([1, 3, 5, 7, 9, 11, 13].map((k) => [k, A.x(k)]));
    eq(A.poke(2).ok, true, 'player 2 fires: the boss attacks at once');
    A.drive(11, -1);   // player 11 (17,700) drives away from the moment it starts: driving fights it
    const a = A.next(-Infinity);
    const T = a.t0;
    eq([a.weapon, a.markerAt, a.impactAt - T, a.markers], ['black_sun', T, 3000, [{ k: 'circle', x: C, r: 1600 }]], 'its circle shows when the pull starts, 3 s before the burst');
    // A shell fired during the pull bends toward it: player 1 (out of the
    // pull's reach) fires toward it, a shot that falls short of the centre
    // without the well.
    A.to(T + 1000);
    const wells = wellsAt(A.fight.rec.attacks, A.now());
    eq(wells.length === 1 && [wells[0].x, wells[0].g, wells[0].r], [C, 1800, 2400], 'the well of this moment: at the centre, g 1,800, r 2,400');
    let shot = null, bent = null, plain = null;
    for (let p = 10; p <= 60 && !shot; p++) {
      const s = { w: 'cannon', a: 450, p, f: -1 };
      const without = fly(A, 1, s, [])[0];
      if (without.end === 'ground' && without.x > C + 900 && without.x < C + 1900) { shot = s; plain = without; bent = fly(A, 1, s)[0]; }
    }
    ok(shot, 'a shot that falls 900-1,900 short of the centre without the well');
    if (shot) {
      eq(A.fire(1, shot).ok, true, 'player 1 fires it');
      const frame = A.of('shot').pop().frame;
      eq(frame.ends[0].slice(0, 2), [bent.x, bent.y], 'the fight flies it through the well');
      ok(Math.abs(bent.x - C) < Math.abs(plain.x - C), `it ends nearer the centre than without it (${Math.round(bent.x)} against ${Math.round(plain.x)})`);
    }
    A.to(a.impactAt);
    A.drive(11, 0);
    const moved = (k) => A.x(k) - before[k];
    eq([moved(5), moved(13)], [-1050, 1050], 'players 5 and 13, 1,800 out: dragged 350 x 3 = 1,050 toward it');
    eq([A.x(7), moved(3), moved(1)], [C, -1050, 0], 'player 7 (900 out) reaches the centre and stays; 2,400 is in reach, 2,460 not');
    ok(A.x(11) < before[11], 'player 11, driving away, still gets away');
    eq(A.x(9), C, 'the tank under it is not moved');
    // Its damage falls from 60 at the centre to 20 at its edge.
    const [f] = A.hits(a.id);
    const got = Object.fromEntries(f.hits.map(([h, dmg]) => [h, dmg]));
    eq([9, 7, 5, 13, 3].map((k) => got[A.h(k)]), [60, 60, 41.3, 41.3, 26.3], '60 at the centre, 41.3 at 750, 26.3 at 1,350');
    ok(!(A.h(1) in got) && !(A.h(11) in got), 'nothing beyond 1,600');
  });

  t.case('tracking markers lock 1.5 s before impact and are re-sent at lock', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the 45 is the weapon's own (D and d 1), so this checks the mechanism.
    // Cratermaw's Undermine on the Lunar Rim, at player 3 (left lane 2,
    // 21,840); player 2 keeps the boss awake.
    const A = arena({ boss: 'cratermaw', n: 7, tuning: START });
    A.force('undermine', [3]);
    const g0 = A.fight.rec.gen;
    eq(A.poke(2).ok, true, 'player 2 fires');
    const a = A.next(-Infinity);
    const T = a.t0;
    const first = A.of('atk').filter((e) => e.frame.a.id === a.id);
    eq(first.map((e) => e.frame), [{ type: 'wb', op: 'atk', a: { ...a }, gen: g0 + 1 }], 'one atk at t0, a new pose generation');
    eq([a.markerAt, a.impactAt, a.track, a.lockAt, a.markers], [T, T + 4000, [{ h: A.h(3), lockAt: T + 2500 }], undefined, [{ k: 'circle', x: 21840, r: 700 }]], 'it follows player 3 2,500 ms, from where it stands');
    // Player 3 drives out for a second: 22 ticks, 1,320 units.
    A.to(T + 100); A.drive(3, -1);
    A.to(T + 1090); A.drive(3, 0);
    eq(A.x(3), 21840 - 1320, 'player 3 at 20,520');
    A.to(T + 2499);
    eq(A.of('atk').filter((e) => e.frame.a.id === a.id).length, 1, 'nothing more before the lock');
    A.to(T + 2500);
    const both = A.of('atk').filter((e) => e.frame.a.id === a.id).map((e) => e.frame);
    eq(both.length, 2, 'at the lock the record is sent again');
    eq(both[1], { type: 'wb', op: 'atk', a: { ...a, markers: [{ k: 'circle', x: 20520, r: 700 }], lockAt: T + 2500 }, gen: g0 + 2 }, 'same id, its lockAt, the circle where player 3 now stands');
    eq(a.impactAt - (T + 2500), 1500, 'locked 1.5 s before it lands');
    // After the lock the marker stays put; player 3 stays and is hit, and so
    // is player 5 (left lane 3, 20,400), inside it though not its target.
    A.to(a.impactAt);
    eq(A.hits(a.id).map((f) => f.hits.map(([h, dmg]) => [h, dmg]).sort()), [[[A.h(3), 45], [A.h(5), 45]].sort()], 'both inside it hit, 45');
    // Driving out after the lock dodges it.
    A.force('undermine', [1]);
    const b = A.next(T);
    A.to(b.track[0].lockAt);
    A.drive(1, -1);
    A.to(b.track[0].lockAt + 990);
    A.drive(1, 0);
    eq(A.of('atk').filter((e) => e.frame.a.id === b.id).pop().frame.a.markers[0].x, 22740, 'locked over player 1');
    A.to(b.impactAt);
    eq(A.hits(b.id)[0].hits.map(([h]) => h).includes(A.h(1)), false, 'player 1 drove 1,320 out after the lock: missed');
    // A body attack's marker stays inside the frame: at lane 4 (19,500) it
    // follows from a radius inside the frame's edge.
    A.force('undermine', [7]);
    const c = A.next(b.t0);
    eq(c.markers, [{ k: 'circle', x: FRAME_X0 + 700, r: 700 }], 'player 7 at lane 4: the circle at 19,600');
    // Player 7 drives out of the frame before the lock: the circle locks at
    // the frame's edge, a radius in, and player 7 is out of it.
    A.drive(7, -1);
    A.to(c.track[0].lockAt);
    A.drive(7, 0);
    ok(A.x(7) < FRAME_X0 - 700, `player 7 is out in the extension (${A.x(7)})`);
    eq(A.of('atk').filter((e) => e.frame.a.id === c.id).pop().frame.a.markers, [{ k: 'circle', x: FRAME_X0 + 700, r: 700 }], 'locked inside the frame all the same');
    A.to(c.impactAt);
    eq(A.hits(c.id)[0].hits.map(([h]) => h).includes(A.h(7)), false, 'player 7 is not hit');
    // Railstorm: a circle under each tank, following 1 s, locking 1.5 s
    // before it fires.
    const S = arena({ boss: 'stormwing', n: 3, tuning: START });
    S.force('railstorm', [1, 3]);
    S.poke(2);
    const r = S.next(-Infinity);
    eq([r.impactAt - r.t0, r.track.map((q) => [q.h, q.lockAt - r.t0])], [2500, [[S.h(1), 1000], [S.h(3), 1000]]], 'two tanks followed 1,000 ms, landing 2,500 after');
    S.to(r.t0 + 100); S.drive(1, -1);
    S.to(r.t0 + 550); S.drive(1, 0);
    S.to(r.t0 + 1000);
    const locked = S.of('atk').filter((e) => e.frame.a.id === r.id).pop().frame.a;
    eq([locked.lockAt, locked.markers.map((m) => m.x)], [r.t0 + 1000, [S.x(1), S.x(3)]], 'locked at 1,000 ms where each now stands');
    ok(S.x(1) < 22620, 'player 1 had moved');
    eq(r.impactAt - locked.lockAt, 1500, '1.5 s before it fires');
  });

  t.case('phases at 66% and 33% with a 2 s transition; never back', () => {
    // Cratermaw, two players at left and right lane 1, the bar held at a
    // maximum chosen so one Cannon hit on its crown (25) leaves 65.9%.
    const A = arena({ boss: 'cratermaw', n: 2, max: 25 / 0.341 });
    const F = A.now();
    eq(A.poke(1).ok, true, 'player 1 fires: the boss attacks at once');
    A.to(F + 5000);
    const hit = fly(A, 1, CROWN_L)[0];
    ok(hit.contact && hit.contact.kind === 'boss' && !hit.contact.weak, 'the crown shot will hit the body');
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the crown');
    const X = hit.at;
    A.to(X - 1);
    eq(A.fight.phase, 1, 'phase 1 until it lands');
    const g = A.fight.rec.gen;
    A.to(X);
    near(A.fight.boss.hp / A.fight.boss.max, 0.659, 1e-9, '65.9% left');
    eq([A.fight.phase, A.fight.phaseAt, A.fight.rec.phases, A.fight.rec.gen], [2, X, [{ phase: 2, at: X }], g + 2], 'phase 2 at once, recorded, a new pose generation (after the damage stage\'s, ruling C10-N13 A1)');
    eq(A.fight.rec.stages, [{ stage: 1, at: X }], 'the damage stage, recorded at the hit');
    eq(A.of('phase').map((e) => e.frame), [{ type: 'wb', op: 'phase', phase: 2, at: X }], 'phase {phase, at}');
    const order = A.frames.filter((e) => ['impact', 'phase'].includes(e.frame.op) && e.at === X).map((e) => e.frame.op);
    eq(order.slice(-2), ['impact', 'phase'], 'after the hit\'s impact');
    // The next attack was due at F + 8,450 (L1 P1), inside the transition: it
    // starts the moment the transition ends, as phase 2's.
    A.to(X + 3000);
    eq(A.atks().map((a) => a.t0), [F, X + 2000], 'no attack in the 2,000 ms; the next at its end');
    eq(A.atks()[1].weapon, 'moon_slam', 'phase 2\'s weapon');
    // A hit landing in the very millisecond the next attack falls due settles
    // first: the boss is in its transition by the time it would attack.
    const G = arena({ boss: 'cratermaw', n: 2, max: 25 / 0.341 });
    const Fg = G.now();
    G.poke(1);
    const due = Fg + attackInterval(1, 1, 1, TUNING);
    const flight = fly(G, 1, CROWN_L)[0].at - G.now();
    G.to(due - flight);
    const hg = fly(G, 1, CROWN_L)[0];
    eq(G.fire(1, CROWN_L).ok, true, 'player 1 fires so the crown hit lands as the next attack falls due');
    eq(hg.at, due, `it lands at F + 8,450`);
    G.to(due + 3000);
    eq([G.fight.phaseAt, G.atks().map((a) => a.t0 - Fg)], [due, [0, 8450 + 2000]], 'phase 2 at that moment, and the attack waits out its transition');
    // 66.1% stays phase 1; exactly 66% too (the tick is crossed below it).
    const B = arena({ boss: 'cratermaw', n: 2, max: 25 / 0.339 });
    B.fight.hooks.holdAttacks();
    const hb = fly(B, 1, CROWN_L)[0];
    B.fire(1, CROWN_L);
    B.to(hb.at + 100);
    eq([B.fight.phase, B.of('phase').length], [1, 0], '66.1%: still phase 1');
    const E = arena({ boss: 'cratermaw', n: 2, max: 1250 });
    E.fight.hooks.holdAttacks();
    const T0 = E.now();
    let lastL = null, lastR = null;
    for (let round = 0; round < 9; round++) {
      E.to(T0 + round * 5000);
      lastL = fly(E, 1, CROWN_L)[0];
      lastR = fly(E, 2, CROWN_R)[0];
      E.fire(1, CROWN_L);
      E.fire(2, CROWN_R);
    }
    ok(lastL.at < lastR.at, 'in the last round the left shell lands first');
    E.to(lastL.at);
    eq([E.fight.boss.hp, E.fight.phase], [825, 1], '17 hits: 825 of 1,250 is exactly 66%: phase 1');
    eq(E.fight.rec.stages, [], 'and still the full bar\'s damage stage: the Cratermaw draws stage 0 down to exactly 66% (its art\'s hp >= 0.66; ruling C10-N13 A1)');
    E.to(lastR.at);
    eq([E.fight.boss.hp, E.fight.phase, E.fight.phaseAt], [800, 2, lastR.at], 'the 18th takes it below: phase 2');
    eq(E.fight.rec.stages, [{ stage: 1, at: lastR.at }], 'and stage 1, recorded with it');
    // The merge refills the bar and the boss stays in phase 2. H 60: one
    // player (60); the crown hit leaves 35 of 60 (58%); then fourteen more
    // fire and the boss merges.
    const tu = structuredClone(TUNING);
    tu.H[0] = 60;
    const M = arena({ boss: 'cratermaw', n: 15, tuning: tu, crowd: false });
    const Fm = M.now();
    M.poke(1);
    M.to(Fm + 5000);
    const hm = fly(M, 1, CROWN_L)[0];
    M.fire(1, CROWN_L);
    M.to(hm.at);
    eq([M.fight.boss.max, M.fight.boss.hp, M.fight.phase], [60, 35, 2], '35 of 60: phase 2');
    M.to(hm.at + 2500);
    for (const k of range(2, 15)) M.poke(k);
    const merge = M.fight.merge;
    ok(merge, 'fifteen active: the merge is called');
    M.to(merge.due + MERGE_MS + 15000);
    const m = M.fight.merge;
    ok(m.at !== null && m.filled, 'it ran');
    eq([M.fight.phase, M.fight.rec.phases.length, M.of('phase').length], [2, 1, 1], 'the bar full again, the boss still in phase 2: never back');
    const ms = M.fight.rec.stages;
    ok(ms.length === 2 && ms[0].stage === 1 && ms[0].at === hm.at && ms[1].stage === 0 && ms[1].at > m.at && ms[1].at < m.at + MERGE_MS,
      `the damage stage: 1 at the hit, then 0 again when the merge refills the bar (${JSON.stringify(ms)})`);
    eq(M.atks().filter((a) => a.t0 >= m.at && a.t0 < m.at + MERGE_MS).length, 0, 'no attack in the merge\'s 6 s');
    ok(M.atks().some((a) => a.t0 >= m.at + MERGE_MS), 'they start again after it');
    // A fire under the boss takes it past a tick as a hit does. fight-damage's
    // Napalm from left lane 1 burns along the ground to the boss's foot; a dry
    // run finds what its bomblets take and when the first beat bites, then
    // the bar is set so that the first bite crosses 66%.
    const NAPALM_L = { w: 'napalm', a: 100, p: 12, f: 1 };
    const dry = arena({ boss: 'cratermaw', n: 2, max: 1e6 });
    dry.fight.hooks.holdAttacks();
    const lit = Math.max(...fly(dry, 1, NAPALM_L).map((q) => q.at));
    dry.fire(1, NAPALM_L);
    dry.to(lit);
    const took = 1e6 - dry.fight.boss.hp;
    const firstBeat = Math.min(...dry.fight.hazards().map((z) => z.until - WEAPON_HAZ.ms)) + FIRE_TICK;
    ok(firstBeat > lit, 'every bomblet has landed before the first beat');
    dry.to(firstBeat);
    const bite = 1e6 - took - dry.fight.boss.hp;
    ok(bite >= 8, `its fires bite the boss on the first beat (${bite})`);
    const N = arena({ boss: 'cratermaw', n: 2, max: (took + 4) / 0.34 });
    N.fight.hooks.holdAttacks();
    N.fire(1, NAPALM_L);
    N.to(firstBeat - 1);
    ok(N.fight.boss.hp / N.fight.boss.max > 0.66 && N.fight.phase === 1, 'above 66% until the first beat');
    N.to(firstBeat);
    eq(N.fight.rec.phases[0], { phase: 2, at: firstBeat }, 'the bite takes it past 66%: phase 2 at that beat');
    // The merge puts out the boss's flame patches: nothing burns in its
    // pause, or after. The Warden's Sunfire Orbs land on player 1; the next
    // moment fourteen more fire and the boss merges at once.
    const W = arena({ boss: 'warden', n: 16, crowd: false });
    W.force('sunfire_orbs', [1]);
    W.poke(2);
    const orbs = W.next(-Infinity);
    W.to(orbs.impactAt);
    eq(W.hits(orbs.id).length, 1, 'the orbs land');
    W.to(orbs.impactAt + 100);
    for (const k of [1, ...range(3, 15)]) W.poke(k);
    W.to(W.now());
    eq(W.of('mega').map((e) => e.frame.at), [orbs.impactAt + 100], 'fifteen: the merge begins at once');
    W.to(orbs.impactAt + 10000);
    eq(W.hits(orbs.id).length, 1, 'no flame bites in the pause or after it');
  });

  t.case('a hit crossing both ticks plays P2 then P3', () => {
    // Pinned to the starting tuning (ruling C10-N38), every fight and boss here:
    // the merge's 30-health boss is H 2 x 15 with its flat s, so this checks the mechanism.
    // The bar held at 30: one crown hit (25) leaves 16.7%, past both ticks.
    const A = arena({ boss: 'cratermaw', n: 2, max: 30, tuning: START });
    const F = A.now();
    A.poke(1);
    A.to(F + 5000);
    const hit = fly(A, 1, CROWN_L)[0];
    A.fire(1, CROWN_L);
    const X = hit.at;
    const g = A.fight.rec.gen;
    A.to(X);
    eq([A.fight.phase, A.fight.rec.gen], [2, g + 2], 'phase 2 first (after the damage stage\'s generation, ruling C10-N13 A1)');
    eq(A.fight.rec.stages, [{ stage: STUB.stageOf('cratermaw', A.fight.boss.hp / A.fight.boss.max), at: X }], 'the damage stage at once, its transition or not');
    ok(A.fight.rec.stages[0].stage >= 2, 'past both ticks');
    A.to(X + 1999);
    eq(A.fight.phase, 2, 'for its whole transition');
    A.to(X + 2000);
    eq([A.fight.phase, A.fight.rec.gen], [3, g + 3], 'then phase 3 the moment it ends, another generation');
    eq(A.of('phase').map((e) => e.frame), [{ type: 'wb', op: 'phase', phase: 2, at: X }, { type: 'wb', op: 'phase', phase: 3, at: X + 2000 }], 'two phase frames');
    eq(A.fight.rec.phases, [{ phase: 2, at: X }, { phase: 3, at: X + 2000 }], 'two records');
    A.to(X + 5000);
    eq(A.atks().map((a) => a.t0), [F, X + 4000], 'no attack through either transition; the next at the end of the second');
    eq(A.atks()[1].weapon, 'undermine', 'phase 3\'s weapon');
    // A hit that crosses 33% while phase 2's transition plays: phase 3
    // waits for it to end.
    const B = arena({ boss: 'cratermaw', n: 2, max: 60, tuning: START });
    const l = fly(B, 1, CROWN_L)[0], r = fly(B, 2, CROWN_R)[0];
    B.fire(1, CROWN_L);
    B.fire(2, CROWN_R);
    B.to(Math.max(l.at, r.at) + 3000);
    const X1 = Math.min(l.at, r.at);
    eq(B.fight.rec.phases, [{ phase: 2, at: X1 }, { phase: 3, at: X1 + 2000 }], '58% then 17%: phase 3 at the end of phase 2\'s transition');
    // The 33% tick to a tenth of a percent: one hit leaving 32.9% plays both
    // phases, one leaving 33.1% only phase 2.
    for (const [left, phases] of [[0.329, [2, 3]], [0.331, [2]]]) {
      const P = arena({ boss: 'cratermaw', n: 2, max: 25 / (1 - left), tuning: START });
      P.fight.hooks.holdAttacks();
      const q = fly(P, 1, CROWN_L)[0];
      P.fire(1, CROWN_L);
      P.to(q.at + 5000);
      near(P.fight.boss.hp / P.fight.boss.max, left, 1e-9, `${(left * 100).toFixed(1)}% left`);
      eq(P.fight.rec.phases.map((p) => p.phase), phases, `${(left * 100).toFixed(1)}%: phases ${phases.join(' then ')}`);
    }
    // A merge called before the hit waits for both transitions. H 2: fourteen
    // fire (28); player 1's crown shot makes fifteen and calls the merge,
    // which waits for an attack landing in 1.9 s; the shell lands first,
    // taking 25 of 30.
    const tu = structuredClone(START);
    tu.H[0] = 2;
    const C = arena({ boss: 'cratermaw', n: 15, tuning: tu, crowd: false });
    C.fight.hooks.holdAttacks();
    for (const k of range(2, 15)) C.poke(k);
    C.step(1000);
    const Fc = C.now();
    C.fight.hooks.addRecord({ id: 'wait', weapon: 'regolith_spit', t0: Fc - 100, markerAt: Fc - 100, impactAt: Fc + 1900, markers: [{ k: 'circle', x: 40000, r: 450 }], seed: 1, targets: [], show: false });
    const hc = fly(C, 1, CROWN_L)[0];
    C.fire(1, CROWN_L);
    eq(C.fight.merge && C.fight.merge.due, Fc + 1900, 'fifteen: the merge waits for the attack');
    ok(hc.at < Fc + 1900, 'the shell lands first');
    C.to(hc.at + 6000);
    eq(C.fight.rec.phases, [{ phase: 2, at: hc.at }, { phase: 3, at: hc.at + 2000 }], '5 of 30 left: both phases');
    eq(C.of('mega').map((e) => e.frame.at), [hc.at + 4000], 'the merge begins when the second transition ends');
  });

  t.case('gen bumps on MOVES records and phase changes', () => {
    // The stub's MOVES are moon_slam and undermine. Player 1 keeps the boss
    // awake; the attacks are at player 2 (right lane 1).
    const A = arena({ boss: 'cratermaw', n: 2 });
    const g0 = A.fight.rec.gen;
    A.force('regolith_spit', [2]);
    A.poke(1);
    const a = A.next(-Infinity);
    const gen = (q) => A.of('atk').filter((e) => e.frame.a.id === q.id).map((e) => e.frame.gen);
    eq([gen(a), A.fight.rec.gen], [[g0], g0], 'Regolith Spit does not move the boss: no new generation; its atk carries the current one');
    // Player 1 fires at the boss's crown just before a Moon Slam carries it
    // away: the leap is a new generation, and the shell in flight is tested
    // again and told in a reend.
    A.force('moon_slam', [2]);
    const due = a.t0 + attackInterval(1, 1, 1, TUNING);
    A.to(due - 300);
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the crown');
    const sid = A.of('shot').pop().frame.id;
    const b = A.next(a.t0);
    eq([b.weapon, b.t0, b.markers[0].x], ['moon_slam', due, 26460], 'the Moon Slam at player 2\'s side');
    eq([gen(b), A.fight.rec.gen], [[g0 + 1], g0 + 1], 'a new generation, carried by its atk');
    const re = A.of('reend').filter((e) => e.frame.id === sid).map((e) => e.frame);
    eq(re.length === 1 && re[0].gen, g0 + 1, 'the shell in flight is re-tested against the leap: reend at that generation');
    // Undermine: one at its start, one at its lock.
    A.force('undermine', [2]);
    const c = A.next(b.t0);
    A.to(c.track[0].lockAt);
    eq([gen(c), A.fight.rec.gen], [[g0 + 2, g0 + 3], g0 + 3], 'Undermine: a generation at its start and another at its lock');
    // A phase change is a generation, and the next atk carries it.
    const P = arena({ boss: 'cratermaw', n: 2, max: 60 });
    P.poke(1);
    const F = P.now();
    P.to(F + 5000);
    const hit = fly(P, 1, CROWN_L)[0];
    P.fire(1, CROWN_L);
    const gp = P.fight.rec.gen;
    P.to(hit.at);
    eq([P.fight.phase, P.fight.rec.gen, P.fight.rec.stages], [2, gp + 2, [{ stage: 1, at: hit.at }]], 'the damage stage and phase 2: a new generation each');
    const next = P.next(F);
    eq([next.weapon, next.t0, P.of('atk').filter((e) => e.frame.a.id === next.id)[0].frame.gen], ['moon_slam', hit.at + 2000, gp + 3],
      'the next attack, phase 2\'s Moon Slam after the transition, is one generation on from the phase change and carries it');
  });

  // The damage stage (ruling C10-N13 A1): each boss draws its damage at a
  // stage of its bar (its art's stageOf, which the boss script keeps), and
  // its hit volumes follow it, so the fight records the stage whenever the
  // health changes it, and only then: at once, inside a phase's transition
  // or not, each record a new pose generation; and a fight brought back
  // from its snapshot has the stage of the health it kept.
  t.case('the damage stage is a record at every change', () => {
    const A = arena({ boss: 'cratermaw', n: 2, max: 25 / 0.341 });
    A.fight.hooks.holdAttacks();
    const h1 = fly(A, 1, CROWN_L)[0];
    A.fire(1, CROWN_L);
    const g = A.fight.rec.gen;
    A.to(h1.at - 1);
    eq(A.fight.rec.stages, [], 'no record while the bar is above 66%');
    A.to(h1.at);
    eq([A.fight.rec.stages, A.fight.phase, A.fight.rec.gen], [[{ stage: 1, at: h1.at }], 2, g + 2], 'crossing 66%: stage 1 at the hit, and phase 2, a generation each');
    // A second hit inside phase 2's transition takes it past 33%: the stage
    // is recorded at that hit, while phase 3 waits for the transition's end.
    A.to(h1.at + 1);
    const h2 = fly(A, 2, CROWN_R)[0];
    A.fire(2, CROWN_R);
    ok(h2.at < h1.at + 2000, 'the second lands inside the transition');
    A.to(h2.at);
    eq([A.fight.rec.stages, A.fight.phase, A.fight.rec.gen], [[{ stage: 1, at: h1.at }, { stage: 2, at: h2.at }], 2, g + 3], 'inside the transition: stage 2 at once, phase 3 not yet');
    A.to(h1.at + 2000);
    eq([A.fight.phase, A.fight.rec.gen, A.fight.rec.stages.length], [3, g + 4, 2], 'phase 3 at the transition\'s end, no stage record with it');
    // Every record reaches the boss script the fight's shells are tested
    // against, and the snapshot's script records carry them.
    const snap = A.fight.snapshot(A.now());
    const back = createFight({ level: LEVEL('cratermaw'), idx: 1, seed: 1, openAt: A.fight.rec.openAt, tuning: TUNING, script: STUB, volumes: STUB.HIT, out: () => {}, from: { arena: snap, at: A.now(), now: A.now() + 30000 } });
    eq([back.boss.hp / back.boss.max, back.rec.stages], [A.fight.boss.hp / A.fight.boss.max, [{ stage: 2, at: A.now() }]], 'brought back: the stage of the health it kept, one record at the snapshot');
    const full = arena({ boss: 'cratermaw', n: 1 });
    const fullBack = createFight({ level: LEVEL('cratermaw'), idx: 1, seed: 1, openAt: full.fight.rec.openAt, tuning: TUNING, script: STUB, volumes: STUB.HIT, out: () => {}, from: { arena: full.fight.snapshot(full.now()), at: full.now(), now: full.now() + 30000 } });
    eq(fullBack.rec.stages, [], 'a full bar brought back needs no stage record');
  });
}
