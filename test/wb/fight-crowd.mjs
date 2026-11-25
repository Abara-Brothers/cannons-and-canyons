// wb_fight section: the crowd, size and the mega merge (Plan S task S8; spec
// 4.2, 4.3, 2.9; the plan's R17, and its Review Focus 1).
//
// The boss is sized for the players actively fighting it: seated, connected
// and with a fire taken in the last minute. Its maximum rises with them at
// once and eases down a minute after they go, never below the floor F times
// the highest it reached, and always keeps the bar's percentage; its size
// follows the most players ever active at once and never steps back down.
// At the first moment fifteen are active, with 3:00 or more on the clock,
// the boss merges: the clock and every fire pause for 6 s, the shells in
// flight fizzle, and the bar refills to M x k times its maximum, k the time
// factor of the clock left at that moment (ruling C10-N35; its own cases are
// wb_fight.mjs's mega-time). These cases hold the fight
// (server/worldboss/fight.js) to that.
//
// A player who only needs to count as active fires a poke: a Cannon shell
// lobbed a short way out behind their own tank, which lands on open ground
// about a thousand units from it, far from the boss, so it neither touches
// nor splashes the boss (the first case checks that). The shells that do
// hit are fight-damage's, from the same lanes onto the same stub boss
// (test/fixtures/wb-script-stub.mjs). Several cases fight with a tuning of
// their own (a small H, so a few shells are a real part of the bar; an M or
// an F other than the starting 1.0 and 0.6; a crowd factor that is not
// flat), so a rule that read the wrong number would show. The cases whose
// numbers were worked out by hand from the starting tuning fight on it,
// pinned byte for byte at test/fixtures/wb-tuning-start.json (kit.mjs
// startTuning; ruling C10-N38): the merge at 15, the bar's refill, the shares
// at a merge and the mega maximum's scaling, with their own H, M and F laid
// over it. The others use server/worldboss/tuning.json itself, so they check
// the tuning that ships.
//
// The case labels and their count (14) are the plan's; later tasks count on
// the running total (72 after this section), so the edges of each rule are
// checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { makeClock, startTuning } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { simulateShot } from '../../public/game-core.js';
import { baseTerrain } from '../../public/wb/arena-ground.js';
import { BOSSES, CLOCK_MS, ENTRANCE_MS, MERGE_MS, TANK_HP } from '../../public/wb/wb-const.js';
import { shotState } from '../../public/wb/shot-state.js';
import { shareOf } from '../../server/worldboss/score.js';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// The starting tuning (kit.mjs startTuning), for the cases whose numbers were
// worked out by hand from it (ruling C10-N38).
const START = startTuning();
const ARENA = 'lunar';
const BOSS = Object.keys(BOSSES).find((b) => BOSSES[b].arena === ARENA);
const LEVEL = BOSSES[BOSS].level;

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

// The shots. Joins fill left lane 1 (22,740), right lane 1 (27,060), left
// lane 2 (21,840), right lane 2 (27,960), and so on, in that order. A poke
// is fired toward the player's own side (f = their side), so it flies away
// from the boss; the others are fight-damage's, timed on the untouched Lunar
// Rim with the stub boss standing still.
const POKE = { w: 'cannon', a: 600, p: 8 };
const CROWN_L = { w: 'cannon', a: 800, p: 30, f: 1 };     // left lane 1: onto the boss's crown, 1,748 ms
const CROWN_R = { w: 'cannon', a: 800, p: 30, f: -1 };    // right lane 1: onto the crown, 1,757 ms
const LOB_R = { w: 'cannon', a: 890, p: 92, f: -1 };      // right lane 1: a high lob onto the boss, 6,504 ms
const OVER_L2 = { w: 'cannon', a: 750, p: 35, f: 1 };     // left lane 2: over the boss onto the ground beyond it

// The tuning (tuning.json, or `from`: the starting tuning for a pinned case)
// with level 1's numbers changed (s a whole row over sNodes), so a case can
// fight a boss whose numbers it chose.
function tune({ H, s, M, F } = {}, from = TUNING) {
  const tu = structuredClone(from);
  const L = LEVEL - 1;
  if (H !== undefined) tu.H[L] = H;
  if (s !== undefined) tu.s[L] = s;
  if (M !== undefined) tu.M[L] = M;
  if (F !== undefined) tu.F[L] = F;
  return tu;
}

// base(n) = H x n x s(n), s a straight line between the nodes (4.2),
// written out here on its own.
function baseOf(tu, n) {
  const L = LEVEL - 1, nodes = tu.sNodes, s = tu.s[L];
  let f;
  if (nodes.includes(n)) f = s[nodes.indexOf(n)];
  else {
    let i = 0;
    while (nodes[i + 1] < n) i++;
    f = s[i] + ((s[i + 1] - s[i]) * (n - nodes[i])) / (nodes[i + 1] - nodes[i]);
  }
  return tu.H[L] * n * f;
}

// One Level 1 arena on the Lunar Rim, past its entrance, with n players
// seated, fighting with `tuning`. Every frame the fight sends is kept in
// order with `at`, the time the clock had been moved to when it was sent.
function arena({ n = 0, tuning = TUNING } = {}) {
  const clock = makeClock();
  const frames = [];
  const fight = createFight({
    level: LEVEL, idx: 1, seed: 1, openAt: clock.now(), tuning, script: STUB, volumes: STUB.HIT,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }),
  });
  // These cases are about the crowd, not the boss's attacks: it holds them,
  // so the only attacks a merge waits for or cancels are the ones a case
  // lays (S9; the attacks' own cases are in fight-attacks.mjs).
  fight.hooks.holdAttacks();
  const seatOf = (k) => fight.seatOf(ID(k)) || fight.left.find((l) => l.id === ID(k));
  const A = {
    fight, clock, frames,
    now: () => clock.now(),
    join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    fire(k, shot) { return fight.fire(ID(k), shot, clock.now()); },
    poke(k) { return fight.fire(ID(k), { ...POKE, f: fight.seatOf(ID(k)).side }, clock.now()); },
    pokeAll(ks) { return ks.map((k) => A.poke(k).ok).every(Boolean); },
    // Moves the clock to T (never back) and brings the fight up to it.
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    h(k) { return seatOf(k).h; },
    totals(k) { return seatOf(k).totals; },
    // Every seated player keeps playing: a drive frame resets the 180 s idle.
    keep() { for (const s of fight.seats()) fight.drive(s.id, 0, clock.now()); },
    // Moves to T with everyone seated kept from idling out on the way.
    hold(T) { while (clock.now() < T - 60000) { A.step(60000); A.keep(); } return A.to(T); },
    base(k) { return baseOf(tuning, k); },
    ratio() { const b = fight.boss; return b.hp / b.max; },
  };
  for (let k = 1; k <= n; k++) A.join(k);
  A.step(ENTRANCE_MS);
  return A;
}

// Player k's shot flown now, as the fight flies it: from their tank as it
// stands, over the arena's ground as it is, through the boss as its records
// have it. Each projectile with its end, contact and arrival.
function fly(A, k, shot) {
  const s = A.fight.seatOf(ID(k));
  const t0 = A.now();
  const contacts = [];
  const view = { bossId: BOSS, s: STUB.createScript({ bossId: BOSS, seed: 1, openAt: 0 }, A.fight.rec), poseAt: STUB.poseAt, weakSpotAt: STUB.weakSpotAt, HIT: STUB.HIT };
  const st = shotState({
    arenaId: ARENA, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(ARENA).guard, script: view,
    minions: () => [], firer: { x: s.x, y: s.y, facing: shot.f }, t0, onContact: (p, i, c) => { contacts[p] = c; },
  });
  const res = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f });
  return res.projectiles.map((q, j) => ({
    end: q.end, contact: contacts[j] || null, at: t0 + Math.round((((q.delay || 0) + q.endIndex) * 1000) / 115),
  }));
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const growsAt = (A, T) => A.of('grow').filter((e) => e.at === T).map((e) => e.frame);

export async function run(t) {
  const { ok, eq, near } = t;

  t.case('only firing players count', () => {
    const A = arena({ n: 10 });
    const T = A.now();
    eq([A.fight.nAct(T), A.fight.counts(T)], [0, { seated: 10, active: 0 }], 'ten seated and nobody has fired: none active');
    eq(A.fight.boss, { max: A.base(1), hp: A.base(1) }, `the bar is base(1) = ${A.base(1)}`);
    eq(A.pokeAll([1, 2, 3]), true, 'three of them fire');
    eq([A.fight.nAct(T), A.fight.counts(T).active, A.fight.crowd.nScale], [3, 3, 3], 'three active, and the health follows three');
    eq(A.of('grow').map((e) => [e.at, e.frame.max]), [[T, A.base(2)], [T, A.base(3)]], 'the bar grew with each of them, base(2), then base(3)');
    // A fire refused is no activity; a tank destroyed and waiting to come
    // back is still in the fight; a lost connection is out of it until back.
    eq(A.fire(4, { ...POKE, p: 0, f: -1 }).why, 'input', 'player 4\'s fire is refused');
    eq(A.fight.nAct(T), 3, 'and does not count');
    A.fight.hooks.damageTank(ID(1), TANK_HP, 'test');
    eq([A.fight.seatOf(ID(1)).alive, A.fight.nAct(T)], [false, 3], 'a destroyed tank waiting to respawn still counts');
    A.fight.disconnect(ID(2), T);
    eq(A.fight.nAct(T), 2, 'a lost connection takes its player out');
    A.fight.reconnect(ID(2), T);
    eq(A.fight.nAct(T), 3, 'and back, they count again');
    A.to(T + 2000);
    eq(A.of('impact').map((e) => [e.frame.dmg, e.frame.crater !== null, e.frame.hp === e.frame.max]), [[0, true, true], [0, true, true], [0, true, true]],
      'the pokes land on the ground and do nothing to the boss');
    A.to(T + 59999);
    eq(A.fight.nAct(A.now()), 3, 'a fire counts for 59,999 ms');
    A.to(T + 60000);
    eq(A.fight.nAct(A.now()), 0, 'and not at 60,000');
    // Forty-nine who join and never fire.
    const B = arena({ n: 49 });
    B.step(60000);
    eq([B.fight.nAct(B.now()), B.fight.counts(B.now()).seated], [0, 49], 'forty-nine seated, none active');
    eq([B.fight.boss.max, B.of('grow').length], [B.base(1), 0], 'the bar is as it started, and no grow was sent');
    eq(B.fight.crowd, { nScale: 1, top: B.base(1), nSize: 0, size: 'S' }, 'the crowd is one player and the boss small');
  });

  t.case('max rises at once and keeps the percentage', () => {
    // H 25, and s 1 up to the node 5 and 2 from the node 7: base(n) is 25n
    // up to five, and at six, between those nodes, s is 1.5.
    const tu = tune({ H: 25, s: TUNING.sNodes.map((n) => (n < 7 ? 1 : 2)) });
    const A = arena({ n: 6, tuning: tu });
    const T0 = A.now();
    const hit = fly(A, 1, CROWN_L)[0];
    ok(hit.contact && hit.contact.kind === 'boss' && !hit.contact.weak, 'player 1\'s shell will touch the boss\'s body');
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the boss');
    eq(A.fight.boss, { max: 25, hp: 25 }, 'one active: base(1) = 25');
    eq(A.poke(2).ok, true, 'player 2 fires');
    // Each grow frame carries its moment, `at` (C3, S23).
    eq(growsAt(A, T0), [{ type: 'wb', op: 'grow', max: 50, hp: 50, size: 'S', at: T0 }], 'at once the bar is base(2), and still full');
    A.to(hit.at);
    eq(A.fight.boss, { max: 50, hp: 25 }, 'the hit takes 25: the bar at 50%, with two active');
    const T1 = A.step(500);
    eq(A.poke(3).ok, true, 'a third player fires');
    eq(growsAt(A, T1), [{ type: 'wb', op: 'grow', max: 75, hp: 37.5, size: 'S', at: T1 }], 'at once the bar is base(3), still at 50%');
    eq(A.pokeAll([4, 5, 6]), true, 'three more fire');
    eq(growsAt(A, T1).slice(1).map((f) => [f.max, f.hp, f.size]), [[100, 50, 'S'], [125, 62.5, 'M'], [225, 112.5, 'M']], 'each step keeps the 50%');
    eq(A.fight.boss.max, 25 * 6 * 1.5, 'six active: s(6) is 1.5, halfway from s(5) = 1 to s(7) = 2');
    eq(A.fight.boss.max, A.base(6), 'base(6) as 4.2 writes it');
    A.step(2000);
    eq([A.fight.boss.hp, A.ratio()], [112.5, 0.5], 'the pokes landed and took nothing');
  });

  t.case('60 s step down to the highest of the minute', () => {
    // F 0.1, so the floor stays out of the way and the bar follows the
    // crowd down. Ten fire at T0; players 1-4 then fire every 20 s, and 6-10
    // stop. Player 5 fires once more at T0 + 50 s, so the minute below ten
    // starts at T0 + 60 s with five active and ends with four: its highest
    // is five, its latest four.
    const A = arena({ n: 10, tuning: tune({ F: 0.1 }) });
    const T0 = A.now();
    let slot = 1, fired = true;
    const run = (T) => {
      while (T0 + slot * 20000 <= T) {
        A.to(T0 + slot * 20000);
        fired = A.pokeAll([1, 2, 3, 4]) && fired;
        slot++;
      }
      return A.to(T);
    };
    eq(A.pokeAll(range(1, 10)), true, 'ten fire');
    eq([A.fight.nAct(T0), A.fight.crowd.nScale, A.fight.boss.max], [10, 10, A.base(10)], 'ten active, the bar base(10)');
    run(T0 + 50000);
    eq(A.poke(5).ok, true, 'player 5 fires once more');
    run(T0 + 60000);
    eq(A.fight.nAct(A.now()), 5, 'from T0 + 60 s five are active');
    run(T0 + 110000);
    eq(A.fight.nAct(A.now()), 4, 'from T0 + 110 s four');
    run(T0 + 119999);
    eq([A.fight.crowd.nScale, A.fight.boss.max], [10, A.base(10)], '59,999 ms below ten: unchanged');
    run(T0 + 120000);
    eq(A.fight.crowd.nScale, 5, 'a minute below: down to five in one step, the highest of the minute (not four, the latest)');
    eq(growsAt(A, T0 + 120000), [{ type: 'wb', op: 'grow', max: A.base(5), hp: A.base(5), size: 'L', at: T0 + 120000 }], 'the bar eases down to base(5), still full, the size kept');
    // Four are active, below five: the next step needs a minute of its own.
    run(T0 + 179999);
    eq([A.fight.nAct(A.now()), A.fight.crowd.nScale], [4, 5], 'one step a minute at most: still five at T0 + 179,999');
    run(T0 + 180000);
    eq([A.fight.crowd.nScale, A.fight.boss.max], [4, A.base(4)], 'four after a minute of four');
    ok(fired, 'every keeping fire of players 1-4 was taken');

    // The minute starts the moment a player is out of the fight: leaving,
    // or losing the connection. Three fire at V0; then player 3 is out.
    for (const [how, out] of [['leaves', (C, V) => C.fight.leave(ID(3), V, 'leave')], ['loses the connection', (C, V) => C.fight.disconnect(ID(3), V)]]) {
      const C = arena({ n: 3, tuning: tune({ F: 0.1 }) });
      const V0 = C.now();
      eq(C.pokeAll([1, 2, 3]), true, `${how}: three fire`);
      C.to(V0 + 10000);
      out(C, V0 + 10000);
      C.to(V0 + 30000);
      eq(C.pokeAll([1, 2]), true, `${how}: players 1 and 2 fire again`);
      C.to(V0 + 69999);
      eq(C.fight.crowd.nScale, 3, `${how}: three until a minute after player 3 went`);
      C.to(V0 + 70000);
      eq(C.fight.crowd.nScale, 2, `${how}: two a minute after it`);
    }
    // And a player out for a moment, inside the minute, was never gone:
    // player 4 leaves and comes back, or drops and reconnects, a second
    // later, and nothing else happens until everyone's fire runs out at
    // W0 + 60 s.
    for (const [how, out, back] of [
      ['leaves and comes back', (D, W) => D.fight.leave(ID(4), W, 'leave'), (D) => D.join(4).ok],
      ['drops and reconnects', (D, W) => D.fight.disconnect(ID(4), W), (D) => D.fight.reconnect(ID(4), D.now())],
      ['drops and joins again to the seat held for them', (D, W) => D.fight.disconnect(ID(4), W), (D) => D.join(4).ok],
    ]) {
      const D = arena({ n: 4, tuning: tune({ F: 0.1 }) });
      const W0 = D.now();
      eq(D.pokeAll([1, 2, 3, 4]), true, `${how}: four fire`);
      D.to(W0 + 1000);
      out(D, W0 + 1000);
      D.to(W0 + 2000);
      eq(back(D), true, `${how}: back a second later`);
      eq(D.fight.nAct(W0 + 2000), 4, `${how}: four active again`);
      D.to(W0 + 61000);
      eq(D.fight.crowd.nScale, 4, `${how}: no minute below began while player 4 was out`);
      D.to(W0 + 120000);
      eq(D.fight.crowd.nScale, 1, `${how}: the minute runs from W0 + 60 s, when everyone's fire ran out`);
    }

    // A minute below is a minute in a row: a crowd that comes back breaks it.
    // Players 1-4 fire every 30 s; 5-10 fire at U0 and again at U0 + 90 s.
    const B = arena({ n: 10, tuning: tune({ F: 0.1 }) });
    const U0 = B.now();
    eq(B.pokeAll(range(1, 10)), true, 'ten fire');
    let ok4 = true, k = 1;
    const go = (T) => {
      while (U0 + k * 30000 <= T) {
        B.to(U0 + k * 30000);
        ok4 = B.pokeAll([1, 2, 3, 4]) && ok4;
        if (k === 3) ok4 = B.pokeAll(range(5, 10)) && ok4;
        k++;
      }
      return B.to(T);
    };
    go(U0 + 89999);
    eq(B.fight.nAct(B.now()), 4, 'four active from U0 + 60 s');
    go(U0 + 120000);
    eq([B.fight.nAct(B.now()), B.fight.crowd.nScale], [10, 10], 'ten again at U0 + 90 s: no step at U0 + 120 s');
    go(U0 + 209999);
    eq([B.fight.nAct(B.now()), B.fight.crowd.nScale], [4, 10], 'four again from U0 + 150 s: still ten at U0 + 209,999');
    go(U0 + 210000);
    eq(B.fight.crowd.nScale, 4, 'a whole minute of four from U0 + 150 s: four');
    ok(ok4, 'every keeping fire was taken');
  });

  t.case('never below F * top', () => {
    // Ten fire; then only player 1 keeps firing. After a minute of one the
    // crowd is one, but the bar stays at the floor, F x top.
    for (const F of [TUNING.F[LEVEL - 1], 0.25]) {
      const A = arena({ n: 10, tuning: tune({ F }) });
      const T0 = A.now();
      eq(A.pokeAll(range(1, 10)), true, `F ${F}: ten fire`);
      let kept = true;
      for (let k = 1; k <= 5; k++) { A.to(T0 + k * 20000); kept = A.poke(1).ok && kept; }
      ok(kept, `F ${F}: player 1 fires every 20 s`);
      A.to(T0 + 119999);
      eq([A.fight.nAct(A.now()), A.fight.boss.max], [1, A.base(10)], `F ${F}: one active, the bar still base(10) at T0 + 119,999`);
      A.to(T0 + 120000);
      eq(A.fight.crowd, { nScale: 1, top: A.base(10), nSize: 10, size: 'L' }, `F ${F}: the crowd is one, the top base(10)`);
      eq(A.fight.boss.max, Math.max(A.base(1), F * A.base(10)), `F ${F}: the bar is max(base(1), F x base(10))`);
      ok(A.fight.boss.max > A.base(1), `F ${F}: the floor holds it above base(1)`);
      eq(A.ratio(), 1, `F ${F}: still full`);
    }
  });

  t.case('size steps S->M->L by the most active, never down', () => {
    const A = arena({ n: 10 });
    const T0 = A.now(), g0 = A.fight.rec.gen;
    eq(A.pokeAll([1, 2, 3, 4]), true, 'four fire');
    eq([A.fight.crowd.size, A.fight.rec.size, A.fight.rec.gen], ['S', [], g0], 'four: S, no size record');
    eq(A.poke(5).ok, true, 'a fifth fires');
    eq(growsAt(A, T0).slice(-1), [{ type: 'wb', op: 'grow', max: A.base(5), hp: A.base(5), size: 'M', at: T0 }], 'five: M, in the grow frame, at the size record\'s own moment');
    eq(A.of('grow').map((e) => e.frame.size), ['S', 'S', 'S', 'M'], 'one grow per change, its size S until then');
    eq([A.fight.rec.size, A.fight.rec.gen], [[{ size: 'M', at: T0 }], g0 + 1], 'a size record for the boss script, and a new pose generation (RL-7)');
    // Everyone's minute runs out; then two fire.
    A.to(T0 + 60000);
    eq(A.fight.nAct(A.now()), 0, 'a minute on, nobody is active');
    eq(A.pokeAll([1, 2]), true, 'two fire');
    A.to(T0 + 120000);
    eq([A.fight.crowd.nScale, A.fight.crowd.size, A.fight.crowd.nSize], [2, 'M', 5], 'the crowd eased to two; the size stays M');
    eq(growsAt(A, T0 + 120000).map((f) => f.size), ['M'], 'the bar eased down with the size kept');
    // The most ever active steps it on.
    A.keep();
    eq(A.pokeAll(range(1, 10)), true, 'all ten fire');
    eq([A.fight.crowd.size, A.fight.crowd.nSize, A.fight.rec.size, A.fight.rec.gen], ['L', 10, [{ size: 'M', at: T0 }, { size: 'L', at: T0 + 120000 }], g0 + 2], 'ten: L');
    eq(growsAt(A, T0 + 120000).slice(-1)[0].size, 'L', 'in the grow frame');
    A.hold(T0 + 400000);
    eq([A.fight.nAct(A.now()), A.fight.crowd.size, A.fight.crowd.nSize, A.fight.rec.size.length], [0, 'L', 10, 2], 'nobody active minutes later: still L');
  });

  t.case('49 sockets that join and leave change neither max nor merge', () => {
    const A = arena();
    for (let round = 0; round < 3; round++) {
      for (let k = 1; k <= 49; k++) A.join(k);
      A.step(1000);
      for (let k = 1; k <= 49; k++) A.fight.leave(ID(k), A.now(), 'leave');
      A.step(1000);
    }
    for (let k = 1; k <= 49; k++) A.join(k);
    for (let k = 1; k <= 49; k += 2) A.fight.disconnect(ID(k), A.now());
    A.step(1000);
    for (let k = 1; k <= 49; k += 2) A.fight.reconnect(ID(k), A.now());
    eq(A.fight.counts(A.now()), { seated: 49, active: 0 }, 'forty-nine seated after three rounds of joining and leaving; none active');
    // One more, who fires.
    eq(A.join(50).ok, true, 'a fiftieth joins');
    eq(A.poke(50).ok, true, 'and fires');
    eq(A.fight.nAct(A.now()), 1, 'one active among fifty');
    A.step(61000);
    eq([A.fight.boss.max, A.of('grow').length, A.of('mega').length], [A.base(1), 0, 0], 'the bar never moved and no merge was called');
    eq([A.fight.merge, A.fight.mega, A.fight.state], [null, false, 'fighting'], 'no merge');
    eq(A.fight.crowd, { nScale: 1, top: A.base(1), nSize: 1, size: 'S' }, 'the crowd is one');
  });

  t.case('merge at 15 active, once, with 3:00 left', () => {
    // Pinned to the starting tuning (ruling C10-N38), both arenas: HP_mega is
    // worked out by hand from its M 1, so this checks the mechanism.
    const A = arena({ n: 16, tuning: START });
    const S = A.fight.startAt, T = S + 300000;
    A.hold(T - 1000);
    A.keep();
    eq(A.pokeAll(range(1, 14)), true, 'fourteen fire');
    A.to(T);
    eq([A.of('mega').length, A.fight.merge], [0, null], 'fourteen: no merge');
    eq(A.fight.clockLeft(T), 300000, '5:00 left');
    const g = A.fight.rec.gen;
    eq(A.poke(15).ok, true, 'a fifteenth fires');
    eq(A.fight.merge && A.fight.merge.due, T, 'the merge is called at that moment, with no attack to wait for');
    A.to(T);
    eq(A.of('mega').map((e) => [e.at, e.frame]), [[T, { type: 'wb', op: 'mega', at: T, endsAt: S + CLOCK_MS + MERGE_MS, xm: 1, max: 0.25 * A.base(15) }]],
      'it begins at once: mega with its moment, the clock\'s new end, the bar left (all of it) and HP_mega (M 1, k 0.25 with 5:00 left: 0.25 x base(15))');
    eq([A.fight.state, A.fight.rec.megaAt, A.fight.mega], ['merging', T, true], 'merging, and the boss script has its moment');
    eq(A.fight.rec.gen, g + 1, 'the merge moves the boss: a new pose generation (RL-7)');
    A.to(T + MERGE_MS);
    eq(A.poke(16).ok, true, 'after the pause a sixteenth fires');
    eq(A.fight.nAct(A.now()), 16, 'sixteen active');
    // The fourteen's minute runs out; then they fire again.
    A.to(T - 1000 + 60000);
    eq(A.fight.nAct(A.now()), 2, 'two active');
    A.keep();
    eq(A.pokeAll(range(1, 14)), true, 'the fourteen fire again');
    eq(A.fight.nAct(A.now()), 16, 'sixteen active again');
    A.step(10000);
    eq([A.of('mega').length, A.fight.merge.at], [1, T], 'still one merge: once per fight');

    // Not in a phase transition: the merge waits for the transition to end.
    // Phases are S9's; standing in for it, a phase change at U - 500 is
    // written into the fight's records, as S9 records one, so its 2 s
    // transition runs to U + 1,500.
    const B = arena({ n: 15, tuning: START });
    const U = B.now() + 10000;
    B.to(U - 1000);
    eq(B.pokeAll(range(1, 14)), true, 'fourteen fire');
    B.to(U);
    B.fight.rec.phases.push({ phase: 2, at: U - 500 });
    eq(B.poke(15).ok, true, 'a fifteenth fires in the transition');
    B.to(U + 1499);
    eq([B.fight.merge, B.of('mega').length], [null, 0], 'no merge while the transition runs');
    B.to(U + 1500);
    eq(B.of('mega').map((e) => [e.at, e.frame.at]), [[U + 1500, U + 1500]], 'the merge begins the moment it ends');
  });

  t.case('no merge with under 3:00 left', () => {
    const A = arena({ n: 16 });
    const T = A.fight.startAt + CLOCK_MS - 179999;
    A.hold(T - 1000);
    A.keep();
    eq(A.pokeAll(range(1, 14)), true, 'fourteen fire');
    A.to(T);
    eq(A.fight.clockLeft(T), 179999, '2:59.999 left');
    eq(A.poke(15).ok, true, 'a fifteenth fires');
    A.step(5000);
    eq(A.poke(16).ok, true, 'and a sixteenth');
    A.step(10000);
    eq([A.fight.nAct(A.now()), A.of('mega').length, A.fight.merge, A.fight.state], [16, 0, null, 'fighting'], 'sixteen active and no merge');
    // With exactly 3:00 left it does.
    const B = arena({ n: 15 });
    const U = B.fight.startAt + CLOCK_MS - 180000;
    B.hold(U - 1000);
    B.keep();
    eq(B.pokeAll(range(1, 14)), true, 'fourteen fire');
    B.to(U);
    eq(B.fight.clockLeft(U), 180000, '3:00 left');
    eq(B.poke(15).ok, true, 'a fifteenth fires');
    B.to(U);
    eq(B.of('mega').map((e) => e.frame.at), [U], 'the merge: 3:00 or more');
  });

  t.case('merge pauses the clock 6 s and refuses fires', () => {
    const A = arena({ n: 15 });
    const S = A.fight.startAt, E0 = A.fight.endsAt, T = S + 60000;
    A.to(T - 5000);
    eq(A.pokeAll(range(1, 14)), true, 'fourteen fire');
    A.to(T);
    const left = A.fight.clockLeft(T);
    eq(left, CLOCK_MS - 60000, '9:00 left');
    eq(A.poke(15).ok, true, 'a fifteenth fires');
    A.to(T);
    eq([A.fight.state, A.fight.pausedMs, A.fight.endsAt, A.fight.pause], ['merging', MERGE_MS, E0 + MERGE_MS, { at: T, ms: MERGE_MS }], 'merging: the clock paused 6 s, its end 6 s later');
    eq([0, 1, 3000, 5999, 6000].map((d) => A.fight.clockLeft(T + d)), [left, left, left, left, left], 'the clock holds through the pause');
    eq(A.fight.clockLeft(T + 7000), left - 1000, 'and runs on after it');
    A.to(T + 3000);
    eq(A.poke(1).why, 'paused', 'a fire with its reload done is refused: paused');
    A.to(T + 5999);
    eq([A.fight.state, A.poke(2).why], ['merging', 'paused'], 'and at 5,999 ms');
    eq(A.of('shot').length, 15, 'no shell was fired in the pause');
    A.to(T + 6000);
    eq([A.fight.state, A.fight.pause], ['fighting', null], 'at 6 s the fight is on again');
    eq(A.poke(3).ok, true, 'and fires are taken');
    A.hold(E0);
    eq(A.fight.state, 'fighting', 'the clock does not run out at its old end');
    A.to(E0 + MERGE_MS - 1);
    eq(A.fight.state, 'fighting', 'nor 1 ms before its new one');
    A.to(E0 + MERGE_MS);
    eq([A.fight.state, A.fight.rec.end], ['ending', { kind: 'escape', at: E0 + MERGE_MS }], 'it runs out 6 s late');
  });

  t.case('bar fills to 100% of HP_mega between 3.4 and 4.6 s', () => {
    // H 20 and M 1.5: HP_max at fifteen is 300 and HP_mega 450. Player 16
    // fires first and drops at once; they reconnect in the pause. Pinned to
    // the starting tuning (ruling C10-N38): the 240 and 300 are H x n with
    // its flat s, so this checks the mechanism.
    const A = arena({ n: 16, tuning: tune({ H: 20, M: 1.5 }, START) });
    const T0 = A.now();
    eq(A.poke(16).ok, true, 'player 16 fires');
    A.fight.disconnect(ID(16), T0);
    eq(A.pokeAll(range(3, 13)), true, 'eleven fire');
    const hit = fly(A, 1, CROWN_L)[0];
    ok(hit.contact && hit.contact.kind === 'boss' && !hit.contact.weak, 'player 1\'s shell will touch the boss\'s body');
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the boss');
    A.to(hit.at);
    eq(A.fight.boss, { max: 240, hp: 215 }, 'twelve active: base(12) is 240; the hit takes 25');
    const T = A.to(T0 + 3000);
    eq(A.pokeAll([2, 14, 15]), true, 'three more fire, fifteen in all');
    A.to(T);
    const xm = 215 / 240;
    // The merge 3 s into the clock, 9:57 left: k = (9:57 - 3:30) / 6:30.
    const k = (597000 - 210000) / 390000, hpMega = 1.5 * k * 300;
    eq(A.fight.clockLeft(T), 597000, '9:57 left');
    const mega = A.of('mega').map((e) => e.frame)[0];
    eq(mega && [mega.at, mega.max], [T, hpMega], 'mega: HP_mega = M x k x HP_max = 1.5 x k x 300');
    near(mega && mega.xm, xm, 1e-12, 'xm is the bar left: the 215 of 240, kept as the bar grew to 300');
    for (const d of [0, 3000, 3399, 4599]) {
      A.to(T + d);
      if (d === 3000) eq(A.fight.reconnect(ID(16), A.now()) && A.fight.nAct(A.now()), 16, 'player 16 is back in the pause: sixteen active');
      eq(A.fight.boss.max, 300, `at ${d} ms the maximum is HP_max`);
      near(A.fight.boss.hp, xm * 300, 1e-9, `at ${d} ms the health is xm x HP_max`);
    }
    A.to(T + 4600);
    eq(A.fight.boss, { max: hpMega, hp: hpMega }, 'at 4.6 s the bar is all of HP_mega, as the mega frame said');
    eq(A.fight.merge.filled, true, 'filled');
    A.to(T + MERGE_MS - 1);
    eq([A.fight.state, A.fight.boss], ['merging', { max: hpMega, hp: hpMega }], 'the bar stays the merge\'s own to the end of the pause');
    const iMega = A.frames.findIndex((e) => e.frame.op === 'mega');
    eq(A.frames.slice(iMega + 1).filter((e) => e.frame.op === 'grow').length, 0, 'the mega frame is the only word of the fill');
    A.to(T + MERGE_MS);
    eq(A.fight.state, 'fighting', 'the mega form fights on');
    eq(A.frames.slice(iMega + 1).filter((e) => e.frame.op === 'grow').map((e) => [e.at, e.frame]),
      [[T + MERGE_MS, { type: 'wb', op: 'grow', max: 1.5 * k * A.base(16), hp: 1.5 * k * A.base(16), size: 'L', at: T + MERGE_MS }]],
      'then the crowd that grew in the pause sizes it: M x k x base(16), still full');
  });

  t.case('shells in flight at the merge fizzle', () => {
    const A = arena({ n: 15 });
    const T = A.now() + 10000;
    A.to(T - 5000);
    eq(A.pokeAll(range(4, 14)), true, 'eleven fire');
    A.to(T - 1000);
    const crown = fly(A, 1, CROWN_L)[0];
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the boss');
    A.to(T - 500);
    const over = fly(A, 3, OVER_L2)[0];
    eq(A.fire(3, OVER_L2).ok, true, 'player 3 fires over it');
    A.to(T - 100);
    const lob = fly(A, 2, LOB_R)[0];
    eq(A.fire(2, LOB_R).ok, true, 'player 2 lobs one high');
    ok(crown.contact && crown.at > T && over.end === 'ground' && over.at > T && lob.contact && lob.at > T + MERGE_MS,
      'at T all three are in the air: two would hit the boss, one land beyond it, one after the pause');
    A.to(T);
    eq(A.poke(15).ok, true, 'a fifteenth fires');
    const hp = A.fight.boss.hp, max = A.fight.boss.max, seen = A.frames.length;
    eq(hp, max, 'the pokes did nothing to the boss');
    // In the air now: the three, and the fifteenth's own poke, each due at
    // its arrival; in landing order (R18 on a tie).
    const due = A.fight.shells().flatMap((s) => s.proj.filter((q) => !q.arrived && !q.dropped).map((q) => ({ at: q.at, id: s.frame.id, k: q.k, h: s.frame.h })))
      .sort((p, q) => p.at - q.at || p.id - q.id || p.k - q.k);
    eq(due.map((d) => d.h).sort(), [A.h(1), A.h(2), A.h(3), A.h(15)].sort(), 'four shells in the air, one each');
    ok(due.every((d) => d.at > T), 'every one still to land');
    A.to(T);
    const ground = Int16Array.from(A.fight.terrain);
    const now = A.frames.slice(seen);
    const fz = now.filter((e) => e.frame.op === 'impact');
    eq(fz.map((e) => [e.at, e.frame.id, e.frame.k, e.frame.by]), due.map((d) => [T, d.id, d.k, d.h]), 'every shell in the air comes down at once, in the order they would have landed');
    eq(fz.filter((e) => e.frame.fz === 1 && e.frame.dmg === 0 && e.frame.weak === false && e.frame.volley === null && e.frame.crater === null && e.frame.burst === null && e.frame.minion === null && e.frame.hp === hp && e.frame.max === max).length, 4,
      'each fizzled: no damage, no crater, no burst');
    const iMega = now.findIndex((e) => e.frame.op === 'mega');
    ok(iMega > now.findIndex((e) => e.frame.op === 'impact' && e.frame.by === A.h(2)), 'then the mega frame');
    eq(A.fight.shells(), [], 'nothing is left in flight');
    A.to(T + 10000);
    eq(A.frames.slice(seen).filter((e) => e.frame.op === 'impact').length, 4, 'and none of them lands later');
    let same = true;
    for (let i = 0; same && i < ground.length; i++) same = ground[i] === A.fight.terrain[i];
    ok(same, 'nothing was dug');
    eq([1, 2, 3].map((k) => [A.totals(k).damage, A.totals(k).hits, A.totals(k).parts]), [[0, 0, 0], [0, 0, 0], [0, 0, 0]], 'and nobody is credited');
  });

  t.case('merge waits for an attack landing within 2 s; later ones cancel', () => {
    const A = arena({ n: 16 });
    const T = A.now() + 10000;
    A.to(T - 3000);
    const atk = (id, weapon, t0, impactAt, x) => ({ id, weapon, t0, markerAt: t0, impactAt, markers: [{ k: 'circle', x, r: 500 }], seed: 7, targets: [], show: true });
    const recs = [
      atk('gone', 'regolith_spit', T - 3000, T - 1, 20400),     // landed before
      atk('near', 'regolith_spit', T - 3000, T + 1500, 21840),  // lands within 2 s: waited for
      atk('edge', 'shard_volley', T - 3000, T + 2000, 27960),   // exactly 2 s: waited for
      atk('leap', 'moon_slam', T + 100, T + 2001, 23340),       // 2,001 ms: cancelled (it moves the boss)
      atk('late', 'broadside', T - 3000, T + 5000, 29400),      // cancelled
      atk('void', 'broadside', T - 3000, T + 3000, 30300),      // cancelled already (its second record, below)
    ];
    for (const a of recs) A.fight.hooks.addRecord(a);
    A.fight.hooks.addRecord({ ...recs[5], cancel: 1 });
    A.to(T - 1000);
    eq(A.pokeAll(range(1, 14)), true, 'fourteen fire');
    A.to(T);
    const g0 = A.fight.rec.gen, n0 = A.fight.rec.attacks.length;
    eq(A.poke(15).ok, true, 'a fifteenth fires');
    eq(A.fight.merge && A.fight.merge.due, T + 2000, 'the merge is called, to begin when the last attack within 2 s has landed');
    eq(A.of('atk').map((e) => [e.at, e.frame]), [
      [T, { type: 'wb', op: 'atk', a: { ...recs[3], cancel: 1 }, gen: g0 + 1 }],
      [T, { type: 'wb', op: 'atk', a: { ...recs[4], cancel: 1 }, gen: g0 + 1 }],
    ], 'the two landing later are sent again cancelled (the one cancelled already is not); the leap no longer moves the boss, a new pose generation');
    eq(A.fight.rec.attacks.slice(n0), [{ ...recs[3], cancel: 1 }, { ...recs[4], cancel: 1 }], 'their cancelled records replace them for the boss script');
    eq(A.fight.rec.gen, g0 + 1, 'one new generation');
    // While the merge waits, the fight is on: player 16 fires a shell timed
    // to land in the very millisecond the merge begins. It lands first.
    A.to(T + 1000);
    const pk = { ...POKE, f: A.fight.seatOf(ID(16)).side };
    A.to(T + 2000 - (fly(A, 16, pk)[0].at - A.now()));
    const last = fly(A, 16, pk)[0];
    ok(last.end === 'ground' && last.at === T + 2000, 'player 16\'s shell will land at T + 2,000');
    eq(A.poke(16).ok, true, 'and is fired while the merge waits');
    A.to(T + 1999);
    eq([A.fight.state, A.of('mega').length], ['fighting', 0], 'no merge at 1,999 ms');
    const left = A.fight.clockLeft(T + 2000);
    A.to(T + 2000);
    eq(A.of('mega').map((e) => [e.at, e.frame.at]), [[T + 2000, T + 2000]], 'it begins when the last of them lands');
    const at2000 = A.frames.filter((e) => e.at === T + 2000).map((e) => e.frame);
    eq(at2000.map((f) => (f.op === 'impact' ? [f.op, f.by, f.fz === 1, f.crater !== null] : [f.op])), [['impact', A.h(16), false, true], ['mega']],
      'the shell landing in that millisecond lands, crater and all, before the merge begins');
    eq([A.fight.state, A.fight.clockLeft(T + 5000)], ['merging', left], 'and the clock holds from then');

    // A boss that falls while the merge waits never merges. H 1: player 1's
    // shell, landing in the wait, takes all of base(15) = 15.
    const C = arena({ n: 15, tuning: tune({ H: 1 }) });
    const V = C.now() + 10000;
    C.to(V - 3000);
    C.fight.hooks.addRecord(atk('wait', 'regolith_spit', V - 3000, V + 1500, 20400));
    C.to(V - 1000);
    eq(C.pokeAll(range(3, 15)), true, 'thirteen fire');
    C.to(V - 500);
    const crown = fly(C, 1, CROWN_L)[0];
    eq(C.fire(1, CROWN_L).ok, true, 'player 1 fires at the boss');
    ok(crown.contact && crown.at > V && crown.at < V + 1500, 'the shell lands while the merge waits');
    C.to(V);
    eq(C.poke(2).ok, true, 'a fifteenth fires');
    eq(C.fight.merge && [C.fight.merge.due, C.fight.merge.at], [V + 1500, null], 'the merge waits for the attack');
    C.to(crown.at);
    eq([C.fight.state, C.fight.rec.end, C.fight.merge], ['ending', { kind: 'defeat', at: crown.at }, null], 'the boss falls first: no merge to come');
    C.to(V + 5000);
    eq([C.of('mega').length, C.fight.rec.megaAt, C.fight.mega], [0, null, false], 'and none began');
  });

  t.case('shares with a merge add to 100% at a defeat', () => {
    // H 10 and M 1.5: a Cannon hit is a real part of the bar. Players 1 and
    // 2 hit the boss from the lanes beside it; the rest only poke. Pinned to
    // the starting tuning (ruling C10-N38): the 130 and 150 are H x n with
    // its flat s, so this checks the mechanism.
    const A = arena({ n: 15, tuning: tune({ H: 10, M: 1.5 }, START) });
    const T0 = A.now();
    eq(A.pokeAll(range(3, 13)), true, 'eleven fire');
    eq([A.fire(1, CROWN_L).ok, A.fire(2, CROWN_R).ok], [true, true], 'players 1 and 2 fire at the boss');
    A.to(T0 + 2000);
    eq(A.fight.boss, { max: 130, hp: 80 }, 'both hit: 80 of base(13) = 130 left');
    // 80 of 130 is below 66%: phase 2's 2 s transition plays from the second
    // hit (S9), and the merge never begins inside one, so the fifteenth comes
    // in after it.
    const T = A.to(T0 + 4000);
    eq(A.pokeAll([14, 15]), true, 'two more fire, fifteen in all');
    A.to(T);
    const merge = A.fight.merge;
    near(merge.xm, 80 / 130, 1e-12, 'the merge begins with 80 of 130 of the bar left');
    const players = range(1, 15);
    const parts = () => players.reduce((s, k) => s + A.totals(k).parts, 0);
    near(parts(), 1 - merge.xm, 1e-12, 'what was removed before it is 1 - xm');
    // The merge 4 s into the clock, 9:56 left: k = (9:56 - 3:30) / 6:30.
    eq(merge.max, 1.5 * ((596000 - 210000) / 390000) * 150, 'HP_mega: 1.5 x k x base(15)');
    for (let round = 0; round < 12 && A.fight.state !== 'ending'; round++) {
      A.to(T + MERGE_MS + round * 5000);
      if (A.fight.state === 'fighting') eq([A.fire(1, CROWN_L).ok, A.fire(2, CROWN_R).ok], [true, true], `round ${round}: both fire`);
      A.step(2000);
    }
    eq(A.fight.rec.end && A.fight.rec.end.kind, 'defeat', 'the mega form falls');
    eq(A.fight.boss.hp, 0, 'with nothing left');
    near(parts(), 2 - merge.xm, 1e-9, 'the bar removed in all is 2 - xm: the first bar to xm, then all of HP_mega');
    const shares = players.map((k) => shareOf(A.totals(k).parts, merge.xm));
    near(shares.reduce((s, x) => s + x, 0), 1, 1e-9, `the shares add to 100% (${shares.slice(0, 2).map((s) => (s * 100).toFixed(2)).join(', ')})`);
    ok(shares[0] > 0.3 && shares[1] > 0.3, 'players 1 and 2 hold nearly all of it');
    for (const k of [1, 2]) {
      const mine = A.of('impact').filter((e) => e.frame.by === A.h(k) && !e.frame.fz).map((e) => e.frame);
      near(mine.reduce((s, f) => s + f.dmg / f.max, 0), A.totals(k).parts, 1e-12, `player ${k}: the impact frames add up to the same part`);
    }
  });

  t.case('mega max keeps scaling both ways', () => {
    // H 100, M 1.5 and F 0.5. Players 2-16 fire and the boss merges; after
    // the pause player 1 hits it and player 17 joins the fight, so the bar
    // has something to keep; then the crowd shrinks to players 1-3, who fire
    // every 20 s. The merge comes with all 10:00 left, so k is 1 here
    // (ruling C10-N35; wb_fight.mjs's mega-time scales a k under 1). Pinned
    // to the starting tuning (ruling C10-N38): base(15) 1,500 is H x 15 with
    // its flat s, so this checks the mechanism.
    const tu = tune({ H: 100, M: 1.5, F: 0.5 }, START);
    const A = arena({ n: 17, tuning: tu });
    const T0 = A.now();
    eq(A.pokeAll(range(2, 16)), true, 'fifteen fire');
    A.to(T0);
    eq(A.of('mega').map((e) => e.frame.max), [1.5 * 1500], 'they merge: HP_mega 1.5 x base(15)');
    A.to(T0 + MERGE_MS);
    const hit = fly(A, 1, CROWN_L)[0];
    ok(hit.contact && hit.contact.kind === 'boss' && !hit.contact.weak, 'player 1\'s shell will touch the boss\'s body');
    eq(A.fire(1, CROWN_L).ok, true, 'after the pause player 1 fires at the boss');
    eq(growsAt(A, T0 + MERGE_MS), [{ type: 'wb', op: 'grow', max: 1.5 * A.base(16), hp: 1.5 * A.base(16), size: 'L', at: T0 + MERGE_MS }], 'sixteen: the mega bar is M x base(16) at once');
    A.to(hit.at);
    const r = A.ratio();
    eq(A.fight.boss.hp, 1.5 * A.base(16) - 25, 'the hit takes 25');
    const T1 = A.step(200);
    eq(A.poke(17).ok, true, 'player 17 fires');
    eq(growsAt(A, T1).map((f) => f.max), [1.5 * A.base(17)], 'seventeen: M x base(17)');
    near(A.ratio(), r, 1e-12, 'the bar keeps its percentage going up');
    let kept = true;
    for (let k = 1; k <= 5; k++) { A.to(T0 + k * 20000); kept = A.pokeAll([1, 2, 3]) && kept; }
    ok(kept, 'players 1-3 fire every 20 s');
    A.to(T0 + 119999);
    eq([A.fight.nAct(A.now()), A.fight.boss.max], [3, 1.5 * A.base(17)], 'three active, the bar unchanged at T0 + 119,999');
    A.to(T0 + 120000);
    const want = 1.5 * Math.max(A.base(4), 0.5 * A.base(17));
    eq([A.fight.crowd.nScale, A.fight.boss.max], [4, want], 'a minute below: four (the highest of it), the bar M x max(base(4), F x top)');
    near(A.ratio(), r, 1e-12, 'the bar keeps its percentage going down');
    eq(growsAt(A, T0 + 120000).map((f) => [f.max, f.size]), [[want, 'L']], 'and the grow frame says so');
  });
}
