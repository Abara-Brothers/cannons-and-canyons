// wb_fight section: minions and supply crates (Plan S task S10; spec 2.7,
// 3.0-3.5, 4.1, 5.5, 5.8, 5.12; the plan's R11).
//
// In phase 2 the boss calls a wave of its own minions every 18 s, as many as
// the crowd brings and never more alive than the crowd allows (at most 10).
// They come out at the boss stage's two edges in turn, head for the nearest
// tank on their side at their kind's speed, and attack it: a short bolt with
// its mini-marker, at most once every 3 s, or, for the Driller, 6 a second
// while it touches the tank. Any shell whose splash would deal it 1 or more
// downs a minion, and where it fell a supply crate waits 45 s for the first
// tank to come within 400, whose specials it fills back to 2. At most 8 crates
// wait at once. The merge sends every minion away and leaves no crate. These
// cases hold the minions (server/worldboss/attacks.js createMinions) and the
// crates (fight.js) to that.
//
// Most cases put their minions where they need them with the fight's
// spawnMinion seam (a minion of the boss's own kind appears there, as a
// wave's would), and hold the boss's own attacks, so nothing but the minions
// touches a tank. A minion whose side has no living tank, or that already
// touches its tank, stands still, which is how a case keeps one in place
// while a shell flies at it. The waves' own cases bring the fight into phase
// 2 with a hit on the stub boss's crown (fight-attacks' trick) and let the
// waves come.
//
// The case labels and their count (8) are the plan's; later tasks count on
// the running total (97 after this section), so each rule's edges are
// checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { minionWave } from '../../server/worldboss/bosses.js';
import { makeClock, startTuning } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { simulateShot, surfaceAt } from '../../public/game-core.js';
import { baseTerrain, laneX } from '../../public/wb/arena-ground.js';
import { BOSSES, MINIONS, ENTRANCE_MS, MERGE_MS } from '../../public/wb/wb-const.js';
import { shotState } from '../../public/wb/shot-state.js';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// The starting tuning (kit.mjs startTuning), for the case whose damages were
// worked out by hand from it, D and d being 1 there (ruling C10-N38).
const START = startTuning();
const ARENA = (boss) => BOSSES[boss].arena;
const LEVEL = (boss) => BOSSES[boss].level;
const KIND = (boss) => BOSSES[boss].minion;

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const tenth = (v) => Math.round(v * 10) / 10;

// ---- The rules, written out here on their own --------------------------------------
// A minion's hit circle (the plan's S10): radius half its size in tank
// heights of 439 units, centred that radius above the ground under it, or at
// its flight height for a Wingling. It touches a tank when its circle reaches
// the hull's side (the hull is 746 wide), and stops there.
const radius = (kind) => 0.5 * MINIONS[kind].size * 439;
const reachOf = (kind) => 373 + radius(kind);
const circleOf = (kind, x, terrain) => ({ x, y: surfaceAt(terrain, x) - (MINIONS[kind].flyY || radius(kind)), r: radius(kind) });
// The game's splash (4.1): a Cannon shell's 25 falling off as 1 - (d / R)^1.5
// to the nearest point of the circle, R its radius 750 x 1.56; the fight
// settles it to a tenth, as every damage it deals.
function cannonRaw(c, x, y) {
  const R = 750 * 1.56;
  const d = Math.max(0, Math.hypot(x - c.x, y - c.y) - c.r);
  return d > R ? 0 : 25 * (1 - Math.pow(d / R, 1.5));
}
const cannonSplash = (c, x, y) => tenth(cannonRaw(c, x, y));
const MINION_W = (boss) => `minion_${KIND(boss)}`;
const isMinion = (a) => typeof a.weapon === 'string' && a.weapon.startsWith('minion_');

// A cannon shell lobbed a short way out behind a player's own tank: it makes
// them active without coming near the boss. fight-attacks' shot onto the stub
// boss's crown from left lane 1: a direct hit on its body (25).
const POKE = { w: 'cannon', a: 600, p: 8 };
const CROWN_L = { w: 'cannon', a: 800, p: 30, f: 1 };

// One arena of `boss` past its entrance, with n players seated (joins fill
// left lane 1, right lane 1, left lane 2, and so on). `hold`: 'boss' holds the
// boss's own attacks and lets its waves come (holdAttacks({waves: true}));
// 'all' holds both (holdAttacks()), so the only minions are those a case
// puts down. Unless `crowd` is false the crowd is held at `max` (setMax): the
// boss neither grows nor merges under a case.
// The boss script the fight is given is the stub, watched: every record the
// fight hands it is kept in A.applied.
function arena({ boss = 'cratermaw', n = 0, hold = 'all', crowd = true, max = null, tuning = TUNING } = {}) {
  const clock = makeClock();
  const frames = [];
  const applied = [];
  const script = { ...STUB, applyRecord(s, r) { applied.push(r); return STUB.applyRecord(s, r); } };
  const fight = createFight({
    level: LEVEL(boss), idx: 1, seed: 1, openAt: clock.now(), tuning, script, volumes: STUB.HIT,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }),
  });
  if (crowd) fight.hooks.setMax(max === null ? fight.boss.max : max);
  if (hold === 'boss') fight.hooks.holdAttacks({ waves: true });
  else if (hold === 'all') fight.hooks.holdAttacks();
  const seatOf = (k) => fight.seatOf(ID(k)) || fight.left.find((l) => l.id === ID(k));
  const A = {
    fight, clock, frames, applied, boss, arenaId: ARENA(boss), kind: KIND(boss),
    now: () => clock.now(),
    join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    fire(k, shot) { return fight.fire(ID(k), shot, clock.now()); },
    poke(k) { return fight.fire(ID(k), { ...POKE, f: fight.seatOf(ID(k)).side }, clock.now()); },
    drive(k, d) { fight.drive(ID(k), d, clock.now()); },
    // Moves the clock to T (never back) and brings the fight up to it.
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    ev(op, ev) { return frames.filter((e) => e.frame.op === op && e.frame.ev === ev); },
    seat(k) { return fight.seatOf(ID(k)); },
    h(k) { return seatOf(k).h; },
    x(k) { return fight.seatOf(ID(k)).x; },
    totals(k) { return seatOf(k).totals; },
    // A minion of the boss's kind put down at x now; the fight is brought up
    // to now, so its first beat (aim, and an attack if one is due) has run.
    spawn(x) { const id = fight.hooks.spawnMinion(x); fight.step(clock.now()); return id; },
    m(id) { return fight.minions().find((q) => q.id === id) || null; },
    g(x) { return surfaceAt(fight.terrain, x); },
    // The minions' attack records, as their first atk frame sent each.
    matks() {
      const seen = new Set();
      return A.of('atk').map((e) => e.frame.a).filter((a) => isMinion(a) && !seen.has(a.id) && seen.add(a.id));
    },
    hits(id) { return A.of('hit').filter((e) => e.frame.id === id); },
    // The minions' attack records the fight keeps now (its FightRecords),
    // and those it ever gave the boss script.
    recM() { return fight.rec.attacks.filter(isMinion); },
    scriptM() { return applied.filter((r) => r.kind === 'atk' && isMinion(r.a)); },
  };
  for (let k = 1; k <= n; k++) A.join(k);
  A.step(ENTRANCE_MS);
  return A;
}

// Player k's shot flown now, as the fight flies it: from their tank as it
// stands, over the ground as it is, through the boss as its records have it,
// and through the minions where they stand (each case keeps the minions it
// shoots at standing still, so where they stand now is where the shell
// meets them). Each projectile with its end, end point, contact and arrival.
function fly(A, k, shot, minions = A.fight.minions()) {
  const s = A.seat(k);
  const t0 = A.now();
  const contacts = [];
  const view = { bossId: A.boss, s: STUB.createScript({ bossId: A.boss, seed: 1, openAt: 0 }, A.fight.rec), poseAt: STUB.poseAt, weakSpotAt: STUB.weakSpotAt, HIT: STUB.HIT };
  const circles = minions.map((m) => ({ id: m.id, ...circleOf(A.kind, m.x, A.fight.terrain) }));
  const st = shotState({
    arenaId: A.arenaId, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(A.arenaId).guard, script: view,
    minions: () => circles, firer: { x: s.x, y: s.y, facing: shot.f }, t0, onContact: (p, i, c) => { contacts[p] = c; },
  });
  const res = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f });
  return res.projectiles.map((q, j) => ({
    end: q.end, x: q.path[q.endIndex][0], y: q.path[q.endIndex][1], contact: contacts[j] || null,
    at: t0 + Math.round((((q.delay || 0) + q.endIndex) * 1000) / 115),
  }));
}

// A lob from player k's tank (left lane 1) over the boss that lands on the
// right band, found by flying candidates with no minion about: the shot and
// its first projectile's end.
function lobRight(A, k) {
  for (let a = 650; a <= 800; a += 10) {
    for (let p = 20; p <= 70; p++) {
      const q = fly(A, k, { w: 'cannon', a, p, f: 1 }, [])[0];
      if (q.end === 'ground' && q.x > 29000 && q.x < 33000) return { shot: { w: 'cannon', a, p, f: 1 }, land: q };
    }
  }
  return { shot: null, land: null };
}
// The points of player k's shot as it flies now with no minion about.
function pathOf(A, k, shot) {
  const s = A.seat(k);
  const view = { bossId: A.boss, s: STUB.createScript({ bossId: A.boss, seed: 1, openAt: 0 }, A.fight.rec), poseAt: STUB.poseAt, weakSpotAt: STUB.weakSpotAt, HIT: STUB.HIT };
  const st = shotState({
    arenaId: A.arenaId, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(A.arenaId).guard, script: view,
    minions: () => [], firer: { x: s.x, y: s.y, facing: shot.f }, t0: A.now(),
  });
  return simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f }).projectiles[0].path;
}
const throws = (fn, Err) => { try { fn(); } catch (e) { return e instanceof Err; } return false; };

// Brings the boss into phase 2 with player k's crown hit (the bar held so it
// leaves 65.9%, unless `max` says otherwise) and answers the moment it
// landed.
function intoPhase2(A, k = 1) {
  const hit = fly(A, k, CROWN_L)[0];
  A.fire(k, CROWN_L);
  A.to(hit.at);
  return hit.at;
}

export async function run(t) {
  const { ok, eq, near } = t;

  t.case('phase 2 only, waves every 18 s', () => {
    // Cratermaw and twelve players, all active; the boss's own attacks held,
    // its waves let come.
    const A = arena({ n: 12, hold: 'boss', max: 25 / 0.341 });
    const F = A.now();
    for (const T of [F, F + 45000]) {
      A.to(T);
      eq(range(1, 12).map((k) => A.poke(k).ok), Array(12).fill(true), `all twelve fire at F + ${T - F}`);
    }
    A.to(F + 60000);
    eq([A.fight.phase, A.fight.nAct(A.now())], [1, 12], 'a minute in: phase 1, twelve active');
    eq(A.of('minion').length, 0, 'a minute of phase 1: no minion');
    const hit = fly(A, 1, CROWN_L)[0];
    ok(hit.contact && hit.contact.kind === 'boss', 'the crown shot will hit the boss');
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the crown');
    const X = hit.at;
    A.to(X - 1);
    eq([A.fight.phase, A.of('minion').length], [1, 0], 'phase 1 until it lands, and no minion');
    A.to(X);
    eq([A.fight.phase, A.fight.phaseAt], [2, X], 'phase 2 at X');
    // Twelve active: a wave of min(6, 1 + 12 / 4) = 4, at the stage's two
    // edges in turn, on the ground there.
    eq(minionWave(12), { count: 4, maxAlive: 6 }, 'twelve: waves of 4, at most 6 alive');
    const wave = (T) => A.ev('minion', 'spawn').filter((e) => e.at === T).map((e) => e.frame);
    const spawn = (id, x) => ({ type: 'wb', op: 'minion', ev: 'spawn', m: { id, kind: 'driller', x, y: A.g(x) } });
    eq(wave(X), [spawn('m1', 22620), spawn('m2', 27180), spawn('m3', 22620), spawn('m4', 27180)], 'a wave of 4 at entry, sent as spawn frames');
    eq(A.fight.minions(), wave(X).map((f) => f.m), 'and those four are the arena\'s minions');
    // They come out inside phase 2's 2 s transition: they do not attack
    // until it ends (each Driller already touches a lane-1 tank).
    A.to(X + 1999);
    eq(A.matks().length, 0, 'no minion attack in the transition');
    A.to(X + 2000);
    eq(A.matks().map((a) => [a.m, a.t0]), [['m1', X + 2000], ['m2', X + 2000], ['m3', X + 2000], ['m4', X + 2000]], 'they start drilling the moment it ends');
    // The next wave 18 s after the first: four more would be eight, so only
    // the two that make six come.
    A.to(X + 17999);
    eq(A.ev('minion', 'spawn').length, 4, 'nothing between the waves');
    A.to(X + 18000);
    eq(wave(X + 18000), [spawn('m5', 22620), spawn('m6', 27180)], 'the next wave at X + 18,000: two, up to six alive');
    A.to(X + 36000);
    eq([A.fight.nAct(A.now()), wave(X + 36000), A.fight.minions().length], [12, [], 6], 'six alive at X + 36,000: none more');

    // Phase 3 calls no wave, and the minions already out stay. One player:
    // the first crown hit leaves 65.9%, the second 31.8%.
    const B = arena({ n: 1, hold: 'boss', max: 25 / 0.341 });
    const Y = intoPhase2(B);
    eq(B.ev('minion', 'spawn').map((e) => [e.at, e.frame.m.id, e.frame.m.x]), [[Y, 'm1', 22620]], 'one player: a wave of one at entry');
    B.to(Y + 5000);
    eq(B.recM().map((a) => [a.m, a.id]), [['m1', 'm1.1']], 'm1 drills lane 1\'s tank: its record is kept');
    const second = fly(B, 1, CROWN_L)[0];
    eq(B.fire(1, CROWN_L).ok, true, 'player 1 fires at the crown again');
    B.to(second.at);
    eq(B.fight.phase, 3, 'the second hit takes it into phase 3');
    // Phase 3's transition stops the drilling, and the fight keeps its
    // record no longer; when it is over, m1 drills again.
    B.to(second.at + 200);
    eq(B.recM(), [], 'phase 3\'s transition: no drilling, no record kept');
    B.to(second.at + 2200);
    eq(B.recM().map((a) => [a.m, a.id]), [['m1', 'm1.2']], 'after it, a new drilling and its record');
    B.to(Y + 60000);
    eq([B.ev('minion', 'spawn').length, B.fight.minions().map((m) => m.id)], [1, ['m1']], 'phase 3: no wave in 60 s, and m1 is still there');
    // A suite that holds the boss's attacks (holdAttacks()) holds its waves
    // too, so the cases written before minions came keep their tanks whole.
    const C = arena({ n: 1, hold: 'all', max: 25 / 0.341 });
    const Yc = intoPhase2(C);
    C.to(Yc + 40000);
    eq([C.fight.phase, C.of('minion').length], [2, 0], 'held: phase 2 and no wave');
  });

  t.case('alive cap min(10, 2 + floor(n/3))', () => {
    // One player: waves of one, at most two alive. Sampled every 200 ms for
    // a minute after phase 2 began.
    eq(minionWave(1), { count: 1, maxAlive: 2 }, 'one player: waves of 1, at most 2 alive');
    const A = arena({ n: 1, hold: 'boss', max: 25 / 0.341 });
    const X = intoPhase2(A);
    let most = 0;
    while (A.now() < X + 60000) {
      A.step(200);
      most = Math.max(most, A.fight.minions().length);
    }
    const per = (B, Z) => [0, 1, 2, 3].map((i) => B.ev('minion', 'spawn').filter((e) => e.at === Z + i * 18000).length);
    eq(per(A, X), [1, 1, 0, 0], 'waves at X, + 18 s, + 36 s and + 54 s bring 1, 1, 0 and 0');
    eq(most, 2, 'never more than two alive');
    eq(A.ev('minion', 'spawn').length, 2, 'and only those two came');
    // Thirty players: waves of 6, at most 10 alive (wb-const's MINIONS_MAX).
    eq(minionWave(30), { count: 6, maxAlive: 10 }, 'thirty: waves of 6, at most 10 alive');
    const B = arena({ n: 30, hold: 'boss', max: 25 / 0.341 });
    eq(range(1, 30).map((k) => B.poke(k).ok), Array(30).fill(true), 'all thirty fire');
    B.step(5000);
    const Z = intoPhase2(B);
    for (const T of [Z + 18000, Z + 36000, Z + 40000]) B.to(T);
    eq(per(B, Z), [6, 4, 0, 0], 'waves of 6, then 4 to make 10, then none');
    eq(B.fight.minions().length, 10, 'ten alive');
    eq(B.ev('minion', 'spawn').map((e) => e.frame.m.x), [22620, 27180, 22620, 27180, 22620, 27180, 22620, 27180, 22620, 27180],
      'each wave carries on the turn of the stage edges');
    ok(throws(() => B.fight.hooks.spawnMinion(20000), RangeError), 'and not even the seam puts down an eleventh');
  });

  t.case('head for the nearest tank at their speed', () => {
    // A Driller put down at 18,000 on the left; the left tanks are at lane 1
    // (22,740) and lane 2 (21,840). It heads for lane 2, the nearest, at 300
    // units a second, and stops where it touches the hull: 21,840 - 647.375.
    const A = arena({ n: 3 });
    eq([A.x(1), A.x(3)], [22740, 21840], 'players 1 and 3 at left lanes 1 and 2');
    const S = A.now();
    const id = A.spawn(18000);
    eq(A.ev('minion', 'spawn').map((e) => e.frame.m), [{ id, kind: 'driller', x: 18000, y: A.g(18000) }], 'it comes out where it was put');
    const stop = 21840 - reachOf('driller');
    near(stop, 21192.625, 1e-9, 'it stops 647.375 short of lane 2');
    for (const [dt, x] of [[1000, 18300], [5000, 19500], [10000, 21000], [10642, 21192.6], [11000, stop], [20000, stop]]) {
      A.to(S + dt);
      const m = A.m(id);
      near(m.x, x, 0.001, `at + ${dt} ms`);
      near(m.y, A.g(m.x), 1e-9, `on the ground at + ${dt} ms`);
    }
    // Lane 2's tank goes: the nearest is now lane 1's, and it carries on at
    // the same speed to 22,740 - 647.375, re-aiming on its next 200 ms beat.
    A.fight.leave(ID(3), A.now(), 'leave');
    A.to(S + 20200);
    near(A.m(id).x, stop, 1e-9, 'it re-aims on its beat');
    A.to(S + 21200);
    near(A.m(id).x, stop + 300, 1e-9, 'then 300 units a second toward lane 1');
    A.to(S + 25000);
    near(A.m(id).x, 22740 - reachOf('driller'), 1e-9, 'and stops where it touches lane 1\'s hull');
    // A minion on a side with no living tank stands where it is.
    A.fight.leave(ID(2), A.now(), 'leave');
    const lone = A.spawn(30000);
    A.step(5000);
    eq(A.m(lone).x, 30000, 'the right side has no tank: it stands still');
    // Nor does one come out where a minion cannot be: on the boss's stage.
    ok(throws(() => A.fight.hooks.spawnMinion(24900), RangeError), 'none comes out on the boss\'s stage');

    // A lane within 1,200 of a minion is passed over for now (5.5): a
    // Driller crawling from 20,000 toward lane 1 is at 21,020 3.4 s on, within
    // 1,200 of left lanes 2 and 3; the next player to sit on the left takes
    // lane 4.
    const L = arena({ n: 2 });
    const T0 = L.now();
    L.spawn(20000);
    L.to(T0 + 3400);
    near(L.fight.minions()[0].x, 21020, 1e-9, 'the Driller at 21,020');
    const j = L.join(3);
    eq([j.ok, j.side, j.lane], [true, -1, 4], 'player 3 sits at left lane 4, passing over lanes 2 and 3');

    // A Wingling flies 1,400 above the ground at 500 a second.
    const W = arena({ boss: 'stormwing', n: 2 });
    const Sw = W.now();
    const wid = W.spawn(18000);
    W.to(Sw + 1000);
    const w = W.m(wid);
    eq([w.x, w.y], [18500, W.g(18500) - 1400], 'Wingling: 500 a second, 1,400 up');
    W.to(Sw + 20000);
    near(W.m(wid).x, laneX('citadel', -1, 1) - reachOf('wingling'), 1e-9, 'it stops over lane 1\'s hull');
    // A minion on the ground does not cross a roof gap (5.4): a Spark Snake
    // put down at 19,000 on Skyline Nine, its tank beyond the gap at
    // 20,687-21,673, goes to the gap's edge and waits there.
    const K = arena({ boss: 'hydra', n: 1 });
    const Sk = K.now();
    const kid = K.spawn(19000);
    K.to(Sk + 2000);
    eq(K.m(kid).x, 19900, 'Spark Snake: 450 a second');
    K.to(Sk + 10000);
    eq(K.m(kid).x, 20687, 'it waits at the edge of the gap');
    ok(throws(() => K.fight.hooks.spawnMinion(21000), RangeError), 'and none comes out in the gap itself');
  });

  t.case('mini-marker and 10 damage, every 3 s at most', () => {
    // A Scorpling put down at 20,000 heads for left lane 1 (22,740) at 400 a
    // second; on the beat it comes within 1,500 (x 21,280, 3.2 s on) it
    // fires: a 500-long strip over the tank, landing 800 ms later for 10.
    // Pinned to the starting tuning (ruling C10-N38), every fight here: the
    // 10 and the Driller's 6 are the minions' own (D and d 1), so this checks
    // the mechanism.
    const A = arena({ boss: 'scorpion', n: 2, tuning: START });
    const S = A.now();
    const id = A.spawn(20000);
    A.to(S + 3199);
    eq(A.matks().length, 0, 'out of range: no bolt');
    A.to(S + 3200);
    const [a] = A.matks();
    ok(a && Number.isInteger(a.seed) && a.seed >= 0 && a.seed < 0x7fffffff, 'the bolt has a seed of its own');
    eq(a && { ...a, seed: 0 }, {
      id: `${id}.1`, weapon: 'minion_scorpling', t0: S + 3200, markerAt: S + 3200, impactAt: S + 4000,
      markers: [{ k: 'strip', x0: 22490, x1: 22990 }], seed: 0, targets: [A.h(1)], show: true, m: id,
    }, 'its record: a 500-long strip over lane 1, 800 ms of warning');
    eq(A.of('atk').filter((e) => e.frame.a.id === a.id).map((e) => [e.at, e.frame.gen]), [[S + 3200, A.fight.rec.gen]], 'sent as atk once, with the pose generation it leaves as it is');
    // The fight keeps a minion's record only while it is under way: a bolt
    // until it lands. No minion's attack moves the boss, so the boss script
    // never gets one.
    eq(A.recM(), [a], 'in the air: one of the fight\'s records');
    A.to(S + 4000);
    eq(A.hits(a.id).map((e) => [e.at, e.frame.hits]), [[S + 4000, [[A.h(1), 10, 140, 0]]]], '10 to the tank inside it');
    eq(A.recM(), [], 'landed: the fight keeps it no longer');
    // In range all the while, it fires every 3,000 ms, never sooner.
    A.to(S + 9300);
    eq(A.matks().map((q) => q.t0 - S), [3200, 6200, 9200], 'every 3 s');
    eq(A.recM().map((q) => q.t0 - S), [9200], 'of the three, only the one in the air is kept');
    // The tank drives out of the third strip before it lands: nothing.
    const third = A.matks()[2];
    A.drive(1, -1);
    A.to(S + 9600);
    A.drive(1, 0);
    ok(A.x(1) < third.markers[0].x0, `the tank is out of the strip (${A.x(1)})`);
    A.to(third.impactAt);
    eq(A.hits(third.id).map((e) => e.frame.hits), [[]], 'outside it, none');
    eq(A.seat(1).hp, 130, 'two bolts landed: 130 left');
    eq([A.recM(), A.scriptM()], [[], []], 'all three landed: none kept, and the boss script was given none');
    // The Spark Snake's is 400 long and lands 600 ms after it shows; a
    // Wingling's is the Scorpling's, fired from 1,400 up at a tank within
    // 1,500 along the ground.
    const K = arena({ boss: 'hydra', n: 1, tuning: START });
    const kid = K.spawn(21700);
    const [ka] = K.matks();
    eq(ka && [ka.weapon, ka.m, ka.markers, ka.impactAt - ka.markerAt], ['minion_spark_snake', kid, [{ k: 'strip', x0: 22540, x1: 22940 }], 600], 'Spark Snake: 400 long, 600 ms');
    const W = arena({ boss: 'stormwing', n: 1, tuning: START });
    W.spawn(laneX('citadel', -1, 1) - 1500);
    eq(W.matks().map((q) => [q.weapon, q.markers[0].x1 - q.markers[0].x0, q.impactAt - q.markerAt]), [['minion_wingling', 500, 800]], 'Wingling: at 1,500 along the ground it fires');
    const W2 = arena({ boss: 'stormwing', n: 1, tuning: START });
    W2.spawn(laneX('citadel', -1, 1) - 1501);
    eq(W2.matks().length, 0, 'at 1,501 it does not');
    // The harness's damage factor D scales a minion's damage as it does the
    // boss's: 1.5 at level 2 makes a Scorpling's bolt 15.
    const tu = structuredClone(START);
    tu.D[1] = 1.5;
    const Dd = arena({ boss: 'scorpion', n: 1, tuning: tu });
    Dd.spawn(22000);
    const [da] = Dd.matks();
    Dd.to(da.impactAt);
    eq(Dd.hits(da.id).map((e) => e.frame.hits), [[[Dd.h(1), 15, 135, 0]]], 'D 1.5: 15');

    // The Driller drills 6 a second while it touches the tank: one record
    // when it starts (no marker), then a hit under it each second.
    const C = arena({ n: 2, tuning: START });
    const Sc = C.now();
    const did = C.spawn(22200);
    const [d1] = C.matks();
    eq(d1 && { ...d1, seed: 0 }, {
      id: `${did}.1`, weapon: 'minion_driller', t0: Sc, markerAt: Sc, impactAt: Sc, markers: [], seed: 0, targets: [C.h(1)], show: false, m: did,
    }, 'a Driller touching lane 1\'s hull starts drilling at once');
    for (const T of [Sc + 999, Sc + 1000, Sc + 2000, Sc + 3000]) C.to(T);
    eq(C.hits(d1.id).map((e) => [e.at - Sc, e.frame.hits]), [[1000, [[C.h(1), 6, 144, 0]]], [2000, [[C.h(1), 6, 138, 0]]], [3000, [[C.h(1), 6, 132, 0]]]], '6 each second');
    eq(C.recM(), [d1], 'still drilling: its record is kept');
    // The tank drives off toward the boss: the Driller follows at 300 a
    // second, the tank at 60 every 45 ms, and the drilling stops.
    C.drive(1, 1);
    C.to(Sc + 3400);
    eq(C.recM(), [], 'the drilling over, the fight keeps its record no longer');
    C.drive(1, 0);
    C.to(Sc + 3900);
    eq(C.hits(d1.id).length, 3, 'out of reach: no bite');
    while (C.now() < Sc + 8000) C.step(100);
    const [, d2] = C.matks();
    ok(d2 && d2.t0 > Sc + 3400 && d2.weapon === 'minion_driller' && d2.id === `${did}.2`, 'it catches up and starts again: a new record');
    eq(C.hits(d2.id).map((e) => e.at - d2.t0), [1000, 2000, 3000, 4000].filter((ms) => d2.t0 + ms <= Sc + 8000), 'its bites a second apart');
    eq(C.seat(1).hp, 150 - 6 * (3 + C.hits(d2.id).length), 'every bite took 6');
    eq([C.recM(), C.scriptM()], [[d2], []], 'the new drilling\'s record is kept; the boss script was given neither');
    // A Driller touching two tanks drills the nearer (of two as near, the one
    // seated first). When that one goes it turns to the other, and the
    // drilling it turned from ends with its record, and only that one: a
    // Driller on the right drills on throughout.
    const Tw = arena({ n: 3, tuning: START });
    const keep = Tw.spawn(27500);
    const tw = Tw.spawn(22290);
    eq(Tw.recM().map((q) => [q.id, q.targets]), [[`${keep}.1`, [Tw.h(2)]], [`${tw}.1`, [Tw.h(1)]]], 'one drills right lane 1\'s tank; the other, 450 from left lanes 1 and 2, drills lane 1\'s');
    Tw.fight.leave(ID(1), Tw.now(), 'leave');
    Tw.step(200);
    eq(Tw.recM().map((q) => [q.id, q.targets]), [[`${keep}.1`, [Tw.h(2)]], [`${tw}.2`, [Tw.h(3)]]], 'lane 1\'s tank gone: it drills lane 2\'s under a new record, and only its old one goes');
    // That holds only while no minion's attack moves the boss: a boss script
    // whose MOVES named the arena's minion would pose the boss differently
    // on the server, and the fight refuses it.
    const moving = (w) => ({ ...STUB, MOVES: { ...STUB.MOVES, [w]: true } });
    const make = (w) => () => createFight({ level: 1, idx: 1, seed: 1, openAt: 0, tuning: START, script: moving(w), volumes: STUB.HIT, out: () => {} });
    ok(throws(make('minion_driller'), TypeError), 'a script whose MOVES names the Driller is refused');
    ok(!throws(make('minion_scorpling'), Error), 'one naming another boss\'s minion is not');
  });

  t.case('one hit downs a minion and drops a crate', () => {
    // One player on the left; the right side has no tank, so a minion put
    // down there stands still. A lob from left lane 1 over the boss lands on
    // the right band.
    const A = arena({ n: 1 });
    const { shot, land } = lobRight(A, 1);
    ok(shot, `a lob from left lane 1 lands on the right band (${shot && JSON.stringify(shot)} at ${land && land.x})`);
    // Minion P is put where the shell's splash deals it 1.2; minion R, beyond
    // it, at the farthest spot where it deals 1.0 (settled from a little under
    // 1, so a splash is counted as the fight counts all damage); minion Q, on
    // the other side, where it deals 0.9.
    const splashAt = (x) => cannonSplash(circleOf('driller', x, A.fight.terrain), land.x, land.y);
    const at = (want, dir, last = false) => {
      let found = null;
      for (let d = 0; d < 3000; d++) {
        const x = Math.round(land.x) + dir * d;
        if (splashAt(x) === want) { found = x; if (!last) return x; }
      }
      return found;
    };
    const xP = at(1.2, 1), xR = at(1, 1, true), xQ = at(0.9, -1);
    ok(xP !== null && xR !== null && xQ !== null && xR > xP, `the three spots (${xP}, ${xR}, ${xQ})`);
    const rawR = cannonRaw(circleOf('driller', xR, A.fight.terrain), land.x, land.y);
    ok(rawR >= 0.95 && rawR < 1, `R's splash is ${rawR}, which the fight settles to 1.0`);
    const P = A.spawn(xP), R = A.spawn(xR), Q = A.spawn(xQ);
    const q = fly(A, 1, shot)[0];
    eq([q.end, q.x, q.y], ['ground', land.x, land.y], 'the shell passes all three and lands where it would have');
    eq(A.fire(1, shot).ok, true, 'player 1 fires');
    A.to(q.at);
    const X = q.at;
    const impact = A.of('impact').pop().frame;
    eq([impact.minion, impact.crater && impact.crater[0]], [P, land.x], 'the impact names the minion it downed');
    const after = A.frames.filter((e) => e.at === X && ['impact', 'minion', 'crate'].includes(e.frame.op)).map((e) => e.frame);
    eq(after, [
      impact,
      { type: 'wb', op: 'minion', ev: 'down', m: { id: P, kind: 'driller', x: xP, y: A.g(xP) }, by: A.h(1) },
      { type: 'wb', op: 'crate', ev: 'drop', c: { id: 'c1', x: xP, until: X + 45000 } },
      { type: 'wb', op: 'minion', ev: 'down', m: { id: R, kind: 'driller', x: xR, y: A.g(xR) }, by: A.h(1) },
      { type: 'wb', op: 'crate', ev: 'drop', c: { id: 'c2', x: xR, until: X + 45000 } },
    ], 'then each minion down, the nearest first, each with its crate where it fell, for 45 s');
    eq(A.fight.minions().map((m) => m.id), [Q], '1.2 and 1.0 down P and R; 0.9 leaves Q');
    eq(A.fight.crates(), [{ id: 'c1', x: xP, until: X + 45000 }, { id: 'c2', x: xR, until: X + 45000 }], 'the crates wait');
    eq([A.totals(1).minions, A.fight.tally.minions], [2, 2], 'the downer\'s count and the arena\'s rise');

    // A minion is downed where it stood as the shell arrived, before the
    // crater moves the ground under it: one 500 past where the lob lands.
    const Dg = arena({ n: 1 });
    const xD = Math.round(land.x) + 500;
    const g0 = Dg.g(xD);
    const did = Dg.spawn(xD);
    const dq = fly(Dg, 1, shot)[0];
    eq([dq.end, dq.x], ['ground', land.x], 'the lob passes it and lands');
    Dg.fire(1, shot);
    Dg.to(dq.at);
    ok(Dg.g(xD) > g0 + 50, `the crater lowered the ground under it (${g0} -> ${Dg.g(xD)})`);
    eq(Dg.ev('minion', 'down').map((e) => e.frame.m), [{ id: did, kind: 'driller', x: xD, y: g0 }], 'downed at the height it stood');

    // A shell that meets a minion bursts on it (5.7) and downs it.
    const B = arena({ n: 1 });
    const C = B.spawn(Math.round(land.x));
    const b = fly(B, 1, shot)[0];
    ok(b.end === 'burst' && b.contact && b.contact.kind === 'minion' && b.contact.id === C, `the same lob meets a minion standing where it lands (${JSON.stringify(b.contact)})`);
    B.fire(1, shot);
    B.to(b.at);
    const bi = B.of('impact').pop().frame;
    eq([bi.crater, bi.burst && bi.burst.slice(0, 2), bi.minion], [null, [b.x, b.y], C], 'it bursts in the air on it and downs it');
    eq(B.fight.crates().map((c) => c.x), [Math.round(land.x)], 'its crate where it stood');

    // A Wingling's circle is at its flight height: a lob coming down through
    // the air 1,400 above the ground where one hovers bursts on it there, and
    // its crate drops on the ground under it.
    const W = arena({ boss: 'stormwing', n: 1 });
    const lw = lobRight(W, 1);
    ok(lw.shot, `a lob from Sky Citadel's left lane 1 lands on the right band (${JSON.stringify(lw.shot)})`);
    const pts = lw.shot ? pathOf(W, 1, lw.shot) : [];
    let best = null;
    for (let i = 1; i < pts.length; i++) {
      const [px, py] = pts[i];
      if (px < 27500 || pts[i][1] < pts[i - 1][1]) continue;
      const up = W.g(px) - py;
      if (!best || Math.abs(up - 1400) < Math.abs(best.up - 1400)) best = { x: Math.round(px), up };
    }
    ok(best && Math.abs(best.up - 1400) < 60, `the lob comes down through 1,400 up over the right band (${JSON.stringify(best)})`);
    const wid = W.spawn(best.x);
    eq(W.m(wid), { id: wid, kind: 'wingling', x: best.x, y: W.g(best.x) - 1400 }, 'the Wingling hovers 1,400 up');
    const wf = fly(W, 1, lw.shot)[0];
    ok(wf.end === 'burst' && wf.contact && wf.contact.id === wid && W.g(wf.x) - wf.y > 1000, `the lob bursts on it, high in the air (${JSON.stringify(wf)})`);
    W.fire(1, lw.shot);
    W.to(wf.at);
    eq(W.ev('minion', 'down').map((e) => e.frame.m), [{ id: wid, kind: 'wingling', x: best.x, y: W.g(best.x) - 1400 }], 'downed where it hovered');
    eq(W.fight.crates().map((c) => c.x), [best.x], 'its crate on the ground under it');
  });

  t.case('crate refills specials to 2; first tank only; 45 s', () => {
    // Left lane 1 (22,740), right lane 1 (27,060), left lane 2 (21,840).
    // Player 3 drives out to 20,460 and spends a Cluster there; player 1
    // spends both its Mortars.
    const A = arena({ n: 3 });
    A.drive(3, -1);
    A.step(1035);
    A.drive(3, 0);
    eq(A.x(3), 21840 - 23 * 60, 'player 3 at 20,460');
    eq(A.fire(3, { w: 'cluster', a: 600, p: 20, f: -1 }).ok, true, 'player 3 spends a Cluster');
    eq(A.fire(1, { w: 'mortar', a: 600, p: 20, f: -1 }).ok, true, 'player 1 spends a Mortar');
    A.step(5000);
    eq(A.fire(1, { w: 'mortar', a: 600, p: 20, f: -1 }).ok, true, 'and the other');
    A.step(5000);
    eq([A.seat(1).ammo, A.seat(3).ammo], [{ mortar: 0, cluster: 2, napalm: 2 }, { mortar: 2, cluster: 1, napalm: 2 }], 'specials short: two of player 1\'s, one of player 3\'s');
    // A Driller put down 640 from lane 1 touches its hull and stays; player
    // 1's poke downs it, and its crate is 640 from player 1 and 1,640 from
    // player 3: nobody takes it yet.
    A.spawn(22100);
    const pk = fly(A, 1, { ...POKE, f: -1 })[0];
    eq(A.poke(1).ok, true, 'player 1 pokes');
    A.to(pk.at);
    const D = pk.at;
    eq(A.ev('crate', 'drop').map((e) => e.frame.c), [{ id: 'c1', x: 22100, until: D + 45000 }], 'the crate drops where the Driller stood');
    eq(A.ev('crate', 'taken').length, 0, 'nobody is within 400');
    // Both drive at it at once: player 1's 4th tick brings it exactly 400
    // from the crate.
    A.step(100);
    A.drive(1, -1);
    A.drive(3, 1);
    const G = A.now();
    A.to(G + 135);
    eq(A.ev('crate', 'taken').length, 0, 'three ticks: 460 away, not yet');
    A.to(G + 180);
    eq(A.ev('crate', 'taken').map((e) => [e.at, e.frame]), [[G + 180, { type: 'wb', op: 'crate', ev: 'taken', c: { id: 'c1', x: 22100, until: D + 45000 }, by: A.h(1) }]], 'the fourth, 400 away: player 1 takes it');
    eq(A.seat(1).ammo, { mortar: 2, cluster: 2, napalm: 2 }, 'its three specials back to 2');
    const you = A.frames.filter((e) => e.at === G + 180 && e.to === ID(1) && e.frame.op === 'you').map((e) => e.frame.ammo);
    eq(you, [{ mortar: 2, cluster: 2, napalm: 2 }], 'and it is told in you');
    A.drive(1, 0);
    A.to(G + 1035);
    A.drive(3, 0);
    eq(A.x(3), 21840, 'player 3 got there too, 260 from where the crate was');
    eq([A.ev('crate', 'taken').length, A.seat(3).ammo, A.fight.crates()], [1, { mortar: 2, cluster: 1, napalm: 2 }, []], 'the other gets nothing');
    // A crate dropped where a tank already stands within 400 is its at once:
    // a Driller put down exactly 400 toward the boss from player 1 (22,500),
    // downed by player 1's short lob that way.
    eq(A.x(1), 22500, 'player 1 at 22,500');
    const nx = 22900;
    A.spawn(nx);
    A.to(Math.max(A.now(), A.seat(1).lastFireAt + 5000));
    const pk2 = fly(A, 1, { ...POKE, f: 1 })[0];
    eq(A.fire(1, { ...POKE, f: 1 }).ok, true, 'player 1 lobs toward it');
    A.to(pk2.at);
    eq(A.ev('crate', 'drop').filter((e) => e.at === pk2.at).map((e) => e.frame.c.x), [nx], 'its crate drops 400 from player 1');
    eq(A.ev('crate', 'taken').filter((e) => e.at === pk2.at).map((e) => [e.frame.c.x, e.frame.by]), [[nx, A.h(1)]], 'and is taken at once: 400 is within 400');
    // Unclaimed, a crate goes 45 s after it dropped. A Driller put down 401
    // right of right lane 1; player 2's poke downs it, and its crate is just
    // out of player 2's reach.
    A.spawn(27461);
    const pk3 = fly(A, 2, { ...POKE, f: 1 })[0];
    eq(A.poke(2).ok, true, 'player 2 pokes');
    A.to(pk3.at);
    const [c3] = A.fight.crates();
    eq(c3, { id: 'c3', x: 27461, until: pk3.at + 45000 }, 'its crate waits on the right, 401 from player 2: not taken');
    A.to(pk3.at + 44999);
    eq([A.ev('crate', 'expired').length, A.fight.crates().length], [0, 1], 'still there a millisecond before 45 s');
    A.to(pk3.at + 45000);
    eq(A.ev('crate', 'expired').map((e) => [e.at, e.frame]), [[pk3.at + 45000, { type: 'wb', op: 'crate', ev: 'expired', c: c3 }]], 'gone at 45 s, unclaimed');
    eq(A.fight.crates(), [], 'none left');
  });

  t.case('at most 8 crates', () => {
    // Nine Drillers put down 500-620 right of right lane 1 (27,060): each
    // touches its hull and stays. One poke from right lane 1 downs all nine.
    const A = arena({ n: 2 });
    const ids = range(0, 8).map((k) => A.spawn(27560 + 15 * k));
    eq(A.recM().map((a) => a.m), ids, 'each drills: nine drilling records kept');
    const pk = fly(A, 2, { ...POKE, f: 1 })[0];
    eq(A.poke(2).ok, true, 'player 2 pokes');
    A.to(pk.at);
    const downs = A.ev('minion', 'down').map((e) => e.frame.m.id);
    eq([...downs].sort(), [...ids].sort(), 'all nine are downed');
    eq(A.recM(), [], 'their drilling ends with them: none kept');
    const drops = A.ev('crate', 'drop').map((e) => e.frame.c);
    eq(drops.length, 8, 'eight crates drop');
    eq(drops.map((c) => c.x), downs.slice(0, 8).map((id) => 27560 + 15 * ids.indexOf(id)), 'one where each of the first eight fell');
    eq([A.fight.crates().length, A.fight.tally.minions, A.totals(2).minions], [8, 9, 9], 'the ninth drops none; all nine count');
    // Player 2 drives two ticks right: the two crates within 400 are its,
    // and the next minion downed drops a crate again.
    A.drive(2, 1);
    A.step(90);
    A.drive(2, 0);
    const near400 = drops.filter((c) => Math.abs(c.x - A.x(2)) <= 400).map((c) => c.x);
    ok(A.x(2) === 27180 && near400.length >= 1, `player 2 at 27,180 has crates within 400 (${near400.join(', ')})`);
    eq(A.ev('crate', 'taken').map((e) => e.frame.c.x), near400, 'player 2 takes each crate within 400');
    eq(A.fight.crates().length, 8 - near400.length, 'the rest wait');
    A.spawn(27650);
    A.to(A.seat(2).lastFireAt + 5000);
    const pk2 = fly(A, 2, { ...POKE, f: 1 })[0];
    A.poke(2);
    A.to(pk2.at);
    eq(A.ev('crate', 'drop').length, 9, 'below eight, a downed minion drops one again');
    eq(A.fight.crates().length, 9 - near400.length, 'and it waits with the rest');
  });

  t.case('the merge removes minions without crates', () => {
    // The Crystal Scorpion, fifteen players, the crowd free to merge.
    // Fourteen fire first (their shells land well before anything else);
    // then three Scorplings come out within reach of tanks and fire at once,
    // their bolts landing 800 ms later.
    const A = arena({ boss: 'scorpion', n: 15, crowd: false });
    for (const k of range(1, 14)) A.poke(k);
    A.step(4000);
    const S = A.now();
    const ids = [A.spawn(22000), A.spawn(27800), A.spawn(19900)];
    const bolts = A.matks();
    eq(bolts.map((a) => [a.m, a.t0, a.impactAt]), ids.map((id) => [id, S, S + 800]), 'three bolts in the air');
    // The fifteenth fires: the merge is called and waits for the bolts.
    A.to(S + 100);
    eq(A.poke(15).ok, true, 'the fifteenth fires');
    eq(A.fight.merge && A.fight.merge.due, S + 800, 'the merge waits for the bolts in flight');
    // A Scorpling coming out while it waits does not fire.
    A.to(S + 300);
    A.spawn(21500);
    A.to(S + 799);
    eq(A.matks().length, 3, 'no minion attack while the merge waits');
    A.to(S + 800);
    eq(bolts.map((a) => A.hits(a.id).length), [1, 1, 1], 'the bolts land');
    const mega = A.of('mega');
    eq(mega.map((e) => e.at), [S + 800], 'then the merge begins');
    const at = A.frames.findIndex((e) => e.frame.op === 'mega');
    eq(A.frames.slice(at).filter((e) => ['minion', 'crate'].includes(e.frame.op)).length, 0, 'no minion down and no crate');
    eq([A.fight.minions(), A.fight.crates(), A.fight.tally.minions], [[], [], 0], 'every minion gone, no crate, none counted');
    eq([A.recM(), A.scriptM(), A.applied.filter((r) => r.kind === 'mega').map((r) => r.at)], [[], [], [S + 800]], 'the bolts landed and are not kept; the boss script was given the merge and none of them');
    // After the merge the minions do not come back, and nothing of theirs
    // lands or starts.
    A.to(S + 800 + MERGE_MS + 10000);
    eq([A.fight.state, A.fight.minions().length, A.matks().length, A.of('minion').length], ['fighting', 0, 3, 4], 'none after the merge (the four spawn frames are all)');

    // A merge with nothing in the air begins the moment it is called: a
    // Driller drilling then is sent away with the rest, and its drilling's
    // record goes with it.
    const Dm = arena({ n: 15, crowd: false });
    for (const k of range(1, 14)) Dm.poke(k);
    Dm.step(4000);
    const Sd = Dm.now();
    const dm = Dm.spawn(22200);
    eq(Dm.recM().map((a) => [a.m, a.t0]), [[dm, Sd]], 'a Driller touching lane 1\'s hull drills');
    Dm.to(Sd + 100);
    eq(Dm.poke(15).ok, true, 'the fifteenth fires');
    eq(Dm.fight.merge && Dm.fight.merge.due, Sd + 100, 'nothing in the air: the merge is due at once');
    Dm.to(Sd + 100);
    eq([Dm.of('mega').map((e) => e.at), Dm.fight.minions(), Dm.recM()], [[Sd + 100], [], []], 'it begins, and neither the Driller nor its record is left');

    // A wave that falls due while the merge waits comes when the fight
    // carries on. Cratermaw at H 60: one crown hit leaves 58%, phase 2 and
    // its first wave at Y. At Y + 17,700 an attack landing at Y + 18,400 is
    // laid and fourteen more fire: the merge waits for it, across the wave
    // due at Y + 18,000, and then runs its 6 s.
    const tu = structuredClone(TUNING);
    tu.H[0] = 60;
    const M = arena({ n: 15, hold: 'boss', crowd: false, tuning: tu });
    const Y = intoPhase2(M);
    eq([M.fight.phase, M.ev('minion', 'spawn').map((e) => e.at)], [2, [Y]], 'phase 2 and its first wave at Y');
    M.to(Y + 17700);
    M.fight.hooks.addRecord({ id: 'late', weapon: 'regolith_spit', t0: Y + 17600, markerAt: Y + 17600, impactAt: Y + 18400, markers: [{ k: 'circle', x: 40000, r: 450 }], seed: 1, targets: [], show: false });
    for (const k of range(2, 15)) M.poke(k);
    eq(M.fight.merge && M.fight.merge.due, Y + 18400, 'fifteen: the merge waits for it');
    for (const T of [Y + 18000, Y + 18400, Y + 24399]) M.to(T);
    eq(M.ev('minion', 'spawn').map((e) => e.at), [Y], 'no wave while it waits, nor in its 6 s');
    M.to(Y + 24400);
    eq([M.fight.state, M.fight.phase], ['fighting', 2], 'the fight carries on, in phase 2');
    eq(M.ev('minion', 'spawn').filter((e) => e.at === Y + 24400).length, minionWave(15).count, 'the wave comes the moment it does');
  });
}
