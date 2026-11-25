// wb_fight section: shots (Plan S task S6; spec 5.4, 5.7, 5.8, 6.7; the plan's
// R1, R2 and R18; pre-flight rulings RL-7 and RL-8).
//
// A World Boss shell is flown once, when it is fired, by game-core's own
// simulateShot with the state public/wb/shot-state.js builds, and nothing
// about it is settled then: each projectile lands at its arrival time, in
// arrival order, and only then digs its crater, bursts or vanishes. When the
// boss's pose generation changes while shells are in flight, the shells are
// tested again over the points they have still to fly. These cases hold the
// fight (server/worldboss/fight.js) to that, and hold the shared module to
// being the one the fight used: every expected path and end below is worked
// out by flying the same shot through shotState and simulateShot here, with
// the stub boss script and the same records, so the fight and every client
// must agree point for point.
//
// The shots named below (an angle in tenths and a power) were found by
// flying them over the approved frame's own ground, which Plan C's C8 does
// not change; each case first checks the property it relies on (this shot
// touches the boss, that one lands within a few hundred units of another),
// so a shot that stops doing its job fails with that message rather than
// passing for the wrong reason.
//
// The case labels and their count (11) are the plan's; later tasks count on
// the running total (pre-flight W01: 46 after this section), so the edges of
// each rule are checked inside the case the rule belongs to.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeArena } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { simulateShot, surfaceAt, pointHitsTank, WEAPON_BY_ID, FIRE_TICK } from '../../public/game-core.js';
import { baseTerrain, digCrater, groundY01, inGap, x01Of } from '../../public/wb/arena-ground.js';
import { BOSSES, BLACK_SUN, WB_W, WB_H, WB_FX, WB_FW, HAZARDS_MAX } from '../../public/wb/wb-const.js';

// The shared module is loaded inside the cases, so that before it exists the
// other sections still run and each case here fails on its own line.
const SHOT_STATE = new URL('../../public/wb/shot-state.js', import.meta.url);
const PUBLIC_DIR = fileURLToPath(new URL('../../public/', import.meta.url));

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const BOSS_OF = Object.fromEntries(Object.entries(BOSSES).map(([b, v]) => [v.arena, b]));
const levelOf = (arena) => BOSSES[BOSS_OF[arena]].level;
const PLAYBACK = 115;                       // points a second (wb-const PLAYBACK_HZ)
const arrivalAt = (t0, offset, endIndex) => t0 + Math.round(((offset + endIndex) * 1000) / PLAYBACK);

// The first column where two heightmaps differ, or -1: a terrain check names
// the column that moved instead of printing 49,801 heights.
function firstDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

// A fight past its entrance, with n players seated in the order joins fill
// an arena (left lane 1, right lane 1, left lane 2, right lane 2, ...);
// racks[n] gives player n a rack other than the kit's.
function fighting(arena, n, racks = {}) {
  const A = makeArena({ level: levelOf(arena) });
  for (let k = 1; k <= n; k++) A.join(ID(k), racks[k] ? { rack: racks[k] } : {});
  A.step(3000);
  return A;
}

// Every frame the fight sends, stamped with the fight time it was sent at:
// the clock walks 1 ms at a time and each new frame takes the time it first
// appeared, so a case can say a frame came at exactly t, not just by t.
function stamped(A) {
  const at = [];
  const sync = () => { while (at.length < A.frames.length) at.push(A.clock.now()); };
  sync();
  return {
    to(until) { sync(); while (A.clock.now() < until) { A.step(1); sync(); } },
    fire(id, shot) { sync(); const r = A.fire(id, shot); sync(); return r; },
    list(op) {
      sync();
      return A.frames.map((e, i) => ({ at: at[i], to: e.to, frame: e.frame })).filter((e) => e.frame.op === op);
    },
  };
}

export async function run(t) {
  const { ok, eq } = t;
  let SS = null, missing = null;
  try { SS = await import(SHOT_STATE.href); } catch (e) { missing = e; }
  const need = () => { if (!SS) throw missing; };

  // The boss script as the fight reads it, the stub with these attack
  // records applied in order: what every client builds from the records too.
  const view = (arena, records = []) => {
    const s = STUB.createScript({ bossId: BOSS_OF[arena], seed: 1, openAt: 0 });
    for (const a of records) STUB.applyRecord(s, { kind: 'atk', a });
    return { bossId: BOSS_OF[arena], s, poseAt: STUB.poseAt, weakSpotAt: STUB.weakSpotAt, HIT: STUB.HIT };
  };

  // One shot flown the way every client flies it (spec 6.7): shotState over
  // a scratch copy of `terrain`, the firer a wreck at its tank, timed from t0.
  // Each projectile with its playback offset, end, arrival and contact, and
  // game-core's damage to each tank of the state (the firer's wreck is the
  // only one).
  function fly(arena, terrain, firer, t0, shot, records = [], wells = [], pin = null) {
    const contacts = [];
    const st = SS.shotState({
      arenaId: arena, terrain: Int16Array.from(terrain), guard: baseTerrain(arena).guard, script: view(arena, records),
      minions: () => [], firer, t0, wells, onContact: (p, i, c) => { contacts[p] = c; },
    });
    if (pin) {
      const now = st.intercept;
      const shown = SS.makeIntercept({ arenaId: arena, script: view(arena, pin.before), minions: () => [], t0, onContact: (p, i, c) => { contacts[p] = c; } });
      st.intercept = (x, y, i, p) => (SS.pointTime(t0, i) <= pin.cut ? shown : now)(x, y, i, p);
    }
    const res = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f });
    const proj = res.projectiles.map((q, k) => ({
      k, offset: q.delay, path: q.path, end: q.end, endIndex: q.endIndex, x: q.path[q.endIndex][0], y: q.path[q.endIndex][1],
      det: q.det, blast: q.blast, contact: contacts[k] || null, at: arrivalAt(t0, q.delay, q.endIndex),
    }));
    return { proj, ends: proj.map((q) => [q.x, q.y, q.endIndex, q.end]), damage: res.damage };
  }
  // The same flight as a re-test at `cut` must give it: for every point
  // shown at or before cut, the boss as the records `before` had it (what the
  // clients were shown), and after cut as `after` have it.
  const flyPinned = (arena, terrain, firer, t0, shot, before, after, cut) => fly(arena, terrain, firer, t0, shot, after, [], { before, cut });
  // A seated player's shot as the fight would fly it now, over the fight's
  // ground as it stands and the boss as its records have it.
  const flyFrom = (A, id, shot, records = A.fight.rec.attacks, wells = []) => {
    const s = A.fight.seatOf(id);
    return fly(A.fight.arena, A.fight.terrain, { x: s.x, y: s.y, facing: shot.f }, A.clock.now(), shot, records, wells);
  };
  const craterOf = (q) => [q.x, q.y + q.blast.dig, q.det.r, q.det.kind];
  const atkRec = (id, weapon, at, impactAt, markers) => ({ id, weapon, t0: at, markerAt: at, impactAt, markers, seed: 1, targets: [], show: true });
  const shotFrames = (S) => S.list('shot').map((e) => e.frame);
  const impactsOf = (S, id) => S.list('impact').filter((e) => e.frame.id === id);

  t.case('nothing settles at fire time', () => {
    need();
    const A = fighting('lunar', 3, { 2: ['buster', 'mortar', 'napalm'] });   // left lane 1 (22,740), right lane 1, left lane 2 (21,840)
    const S = stamped(A);
    const base = baseTerrain('lunar');
    const atBoss = { w: 'cannon', a: 800, p: 30, f: 1 };     // left lane 1: onto the boss's crown
    const atGround = { w: 'cannon', a: 800, p: 19, f: -1 };  // left lane 2: onto open ground near x 20,626
    const deep = { w: 'buster', a: 450, p: 50, f: 1 };       // right lane 1: a Bunker Buster into the right-hand ground
    const wantB = flyFrom(A, ID(1), atBoss).proj[0], wantG = flyFrom(A, ID(3), atGround).proj[0], wantD = flyFrom(A, ID(2), deep).proj[0];
    ok(wantB.end === 'burst' && wantB.contact && wantB.contact.kind === 'boss', 'the boss shot touches the boss');
    ok(wantG.end === 'ground' && wantG.at < wantB.at, 'the ground shot lands on the ground, first');
    ok(wantD.end === 'ground' && wantD.blast.dig === 1000 * 0.8 * 0.85, 'the Bunker Buster lands, to dig 680 below where it hits');
    eq(S.fire(ID(1), atBoss).ok, true, 'the boss shot is taken');
    eq(S.fire(ID(3), atGround).ok, true, 'the ground shot is taken');
    eq(S.fire(ID(2), deep).ok, true, 'the Bunker Buster is taken');
    const [fb, fg, fd] = shotFrames(S);
    eq([fb.ends, fg.ends], [[[wantB.x, wantB.y, wantB.endIndex, 'burst']], [[wantG.x, wantG.y, wantG.endIndex, 'ground']]], 'each shot frame carries its provisional end');
    eq(firstDiff(A.fight.terrain, base.terrain), -1, 'firing digs nothing');
    eq(S.list('impact').length, 0, 'and lands nothing');
    S.to(wantG.at - 1);
    eq(firstDiff(A.fight.terrain, base.terrain), -1, 'nothing is dug a millisecond before the shell arrives');
    eq(S.list('impact').length, 0, 'and nothing has landed');
    S.to(wantG.at);
    const dug = Int16Array.from(base.terrain);
    digCrater(dug, base.guard, craterOf(wantG));
    eq(impactsOf(S, fg.id).map((e) => [e.at, e.frame.k, e.frame.by, e.frame.crater, e.frame.burst]),
      [[wantG.at, 0, A.fight.seatOf(ID(3)).h, craterOf(wantG), null]], 'the ground shell lands at its arrival time and digs its crater then');
    eq(firstDiff(A.fight.terrain, dug), -1, 'the crater is dug exactly as the impact frame says');
    S.to(wantB.at - 1);
    eq(impactsOf(S, fb.id).length, 0, 'the boss shell has not landed a millisecond before');
    S.to(wantB.at);
    eq(impactsOf(S, fb.id).map((e) => [e.at, e.frame.k, e.frame.crater, e.frame.burst]),
      [[wantB.at, 0, null, [wantB.x, wantB.y, wantB.det.r]]], 'the boss shell bursts at its arrival time, in the air');
    eq(firstDiff(A.fight.terrain, dug), -1, 'an air burst digs nothing');
    // The Bunker Buster lands last, and its crater is dug its 680 deeper,
    // folded into the crater's y.
    ok(wantD.at > wantB.at, 'the Bunker Buster lands last');
    S.to(wantD.at - 1);
    eq([impactsOf(S, fd.id).length, firstDiff(A.fight.terrain, dug)], [0, -1], 'not a millisecond before');
    S.to(wantD.at);
    eq(impactsOf(S, fd.id).map((e) => [e.at, e.frame.crater]), [[wantD.at, [wantD.x, wantD.y + 680, wantD.det.r, 'crater']]], 'its crater, the dig in its y');
    digCrater(dug, base.guard, craterOf(wantD));
    eq(firstDiff(A.fight.terrain, dug), -1, 'dug that deep');
    eq(A.fight.rec.gen, 0, 'no shot changes the boss\'s pose generation');
  });

  t.case('arrival time from the playback index', () => {
    need();
    const racks = {
      2: ['cluster', 'mortar', 'napalm'], 3: ['airstrike', 'mortar', 'napalm'], 4: ['volley', 'mortar', 'napalm'],
      5: ['minigun', 'mortar', 'napalm'], 6: ['napalm', 'mortar', 'cluster'],
    };
    // Skyline Nine: its extensions are one level deck each side (the approved
    // ground, spec 3.7), so the napalm's eight bomblets, thrown together from one
    // burst, land together (Plan C's C8 replaced the provisional level ground).
    const A = fighting('skyline', 6, racks);            // odd ids on the left, even on the right
    const S = stamped(A);
    const T0 = A.clock.now();
    const shots = [[1, 'cannon'], [2, 'cluster'], [3, 'airstrike'], [4, 'volley'], [5, 'minigun'], [6, 'napalm']]
      .map(([n, w]) => ({ id: ID(n), shot: { w, a: 450, p: 50, f: n % 2 ? -1 : 1 } }));   // away from the boss
    const want = shots.map((s) => flyFrom(A, s.id, s.shot));
    for (const s of shots) eq(S.fire(s.id, s.shot).ok, true, `${s.shot.w} taken`);
    const frames = shotFrames(S);
    eq(frames.map((f) => f.id), [1, 2, 3, 4, 5, 6], 'shot ids in firing order');
    const shells = A.fight.shells();
    eq(shells.map((s) => s.frame.id), [1, 2, 3, 4, 5, 6], 'all six in flight');
    for (let n = 0; n < 6; n++) {
      const w = want[n].proj, got = shells[n].proj, label = shots[n].shot.w;
      eq(frames[n].ends, want[n].ends, `${label}: the ends`);
      eq(got.map((q) => [q.offset, q.endIndex, q.at]), w.map((q) => [q.offset, q.endIndex, q.at]), `${label}: offsets and arrivals`);
      eq(got.map((q) => q.at), got.map((q) => arrivalAt(T0, q.offset, q.endIndex)), `${label}: each arrival is t0 + (offset + endIndex) x 1000 / 115`);
    }
    // The offsets are game-core's delays (spec 5.7 item 4): a split's children
    // start where their parent's path ends, an Air Strike's bombs 72 points
    // after the beacon and 12 apart, a Minigun's rounds 6 apart.
    const [, cl, as, vo, mg, na] = want.map((x) => x.proj);
    eq(cl.slice(1).map((q) => q.offset), cl.slice(1).map(() => cl[0].endIndex + 1), 'cluster bomblets start where the shell burst');
    eq(as.slice(1).map((q) => q.offset), as.slice(1).map((q, k) => as[0].endIndex + 1 + 72 + 12 * k), 'Air Strike bombs at the beacon + 72 + 12k');
    eq(mg.map((q) => q.offset), mg.map((q, k) => 6 * k), 'Minigun rounds 6 apart');
    eq(vo.map((q) => q.offset), vo.map(() => 0), 'the Rocket Volley all at once');
    eq([cl.length, as.length, vo.length, mg.length, na.length], [6, 6, 6, 14, 9], 'every projectile counted');
    // Each projectile lands exactly at its arrival, once, and the impacts come
    // in arrival order, ties by shot id then projectile index (R18): the
    // Napalm's eight bomblets all land in the same millisecond.
    ok(new Set(na.slice(1).map((q) => q.at)).size === 1, 'the napalm bomblets share one arrival (a real tie)');
    const last = Math.max(...want.flatMap((x) => x.proj.map((q) => q.at)));
    S.to(last + 1);
    const impacts = S.list('impact');
    const expect = want.flatMap((x, n) => x.proj.map((q) => [q.at, n + 1, q.k]));
    expect.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    eq(impacts.map((e) => [e.at, e.frame.id, e.frame.k]), expect, 'one impact per projectile, at its arrival, in arrival order');
    eq(A.fight.shells().length, 0, 'nothing left in flight');
  });

  t.case('shell flies through every tank, firer included; no damage to any tank', () => {
    need();
    const A = fighting('lunar', 3);                     // left lane 1 (22,740), right lane 1, left lane 2 (21,840)
    const S = stamped(A);
    const one = A.fight.seatOf(ID(1));
    const tankOne = { x: one.x, y: one.y, scale: 1, facing: one.facing, alive: true };
    // Left lane 2 fires flat and low through the tank in left lane 1; left
    // lane 1 fires straight up, and its shell comes down through its own tank.
    const flat = { w: 'cannon', a: -80, p: 40, f: 1 }, up = { w: 'cannon', a: 900, p: 30, f: 1 };
    const flownUp = flyFrom(A, ID(1), up);
    const wantFlat = flyFrom(A, ID(3), flat).proj[0], wantUp = flownUp.proj[0];
    const through = wantFlat.path.findIndex(([x, y]) => pointHitsTank(x, y, tankOne));
    ok(through > 0 && through < wantFlat.endIndex && wantFlat.end === 'ground' && wantFlat.x > one.x + 373, 'the flat shell passes through the other tank and lands beyond it');
    const own = wantUp.path.slice(10).filter(([x, y]) => pointHitsTank(x, y, tankOne)).length;
    ok(own > 0 && wantUp.end === 'ground' && Math.abs(wantUp.x - one.x) < 373, 'the upward shell comes down through its own tank and lands under it');
    // Not leaning on shotState's tank list (final review FR-66): the shell
    // that falls through its own hull leaves 7 points inside it (a hull it
    // stopped on would hold 1), and game-core deals the firer nothing.
    ok(own >= 5, `the upward shell passes through its own hull, not onto it (${own} points inside it, at least 5)`);
    eq(flownUp.damage, [0], 'game-core deals the firer\'s own tank no damage');
    eq(S.fire(ID(3), flat).ok, true, 'the flat shot is taken');
    eq(S.fire(ID(1), up).ok, true, 'the upward shot is taken');
    eq(shotFrames(S).map((f) => f.ends), [[[wantFlat.x, wantFlat.y, wantFlat.endIndex, 'ground']], [[wantUp.x, wantUp.y, wantUp.endIndex, 'ground']]], 'neither shell stops at a tank');
    S.to(Math.max(wantFlat.at, wantUp.at) + 1);
    eq(S.list('impact').length, 2, 'both land');
    eq(A.fight.seats().map((s) => [s.hp, s.alive, s.totals.deaths]), [[150, true, 0], [150, true, 0], [150, true, 0]], 'every tank whole: no friendly fire, no self-damage');
    eq(S.list('hit').length + A.frames.filter((e) => e.frame.op === 'you' && 'hp' in e.frame).length, 0, 'and nobody is told of a hit');
    const me = A.fight.seatOf(ID(1));
    ok(me.y > tankOne.y, 'the firer\'s own crater opened under it');
    eq(me.y, surfaceAt(A.fight.terrain, me.x), 'and its tank stands on the ground as it now is');
  });

  t.case('two shells landing in reverse order settle in landing order', () => {
    need();
    const A = fighting('lunar', 3);
    const S = stamped(A);
    const base = baseTerrain('lunar');
    const lob = { w: 'cannon', a: 850, p: 39, f: -1 };   // left lane 1: a long lob onto x 20,619
    const wantA = flyFrom(A, ID(1), lob).proj[0];
    eq(S.fire(ID(1), lob).ok, true, 'A, the lob, is fired first');
    A.step(100);
    const flat = { w: 'cannon', a: 100, p: 8, f: -1 };   // left lane 2, 100 ms later: short and flat, onto x 20,576
    const wantB = flyFrom(A, ID(3), flat).proj[0];
    eq(S.fire(ID(3), flat).ok, true, 'B, the flat shot, is fired second');
    ok(wantB.at < wantA.at && Math.abs(wantA.x - wantB.x) < 300, 'B lands first, beside where A will');
    const inLanding = Int16Array.from(base.terrain), inFiring = Int16Array.from(base.terrain);
    digCrater(inLanding, base.guard, craterOf(wantB)); digCrater(inLanding, base.guard, craterOf(wantA));
    digCrater(inFiring, base.guard, craterOf(wantA)); digCrater(inFiring, base.guard, craterOf(wantB));
    ok(firstDiff(inLanding, inFiring) >= 0, 'the two craters overlap, so their order shows in the ground');
    S.to(wantA.at + 1);
    const [fa, fb] = shotFrames(S);
    eq(S.list('impact').map((e) => [e.frame.id, e.at]), [[fb.id, wantB.at], [fa.id, wantA.at]], 'B is settled first, at its arrival, then A at its own');
    eq(firstDiff(A.fight.terrain, inLanding), -1, 'the craters are dug in landing order');
  });

  t.case('later shot flies over terrain as at its fire time', () => {
    need();
    const A = fighting('lunar', 6);                     // left 1 (22,740), right 1, left 2 (21,840), right 2, left 3 (20,400), right 3 (29,400)
    const S = stamped(A);
    const base = baseTerrain('lunar');
    // A lands at x 20,624. B is fired before A lands and lands beside it after:
    // it flies over the ground without A's crater. C is fired after both have
    // landed: it flies over the ground with both craters.
    const shotA = { w: 'cannon', a: 800, p: 27, f: -1 };
    const wantA = flyFrom(A, ID(1), shotA).proj[0];
    eq(S.fire(ID(1), shotA).ok, true, 'A fired');
    A.step(100);
    const shotB = { w: 'cannon', a: 850, p: 28, f: -1 };
    const wantB = flyFrom(A, ID(3), shotB);
    eq(S.fire(ID(3), shotB).ok, true, 'B fired before A lands');
    ok(wantB.proj[0].at > wantA.at && Math.abs(wantB.proj[0].x - wantA.x) < 150, 'B lands after A, inside A\'s crater');
    // D, from the right, is fired before A lands and would burst on the boss
    // after B has landed; with the boss gone below ground it flies on to the
    // ejecta rim the two craters will have thrown up, where both craters
    // changed the ground.
    A.step(1400);
    const shotD = { w: 'cannon', a: 460, p: 31, f: -1 };
    const fireD = A.clock.now();
    const wantD = flyFrom(A, ID(6), shotD).proj[0];
    ok(wantD.end === 'burst' && wantD.at > wantB.proj[0].at + 50 && fireD < wantA.at, 'D, fired before A lands, would burst on the boss after B lands');
    eq(S.fire(ID(6), shotD).ok, true, 'D fired');
    S.to(wantA.at);
    eq(S.list('impact').length, 1, 'A has landed');
    // B, already in the air, flies on as it was simulated: over the ground
    // without A's crater.
    const [fa, fb, fd] = shotFrames(S);
    eq(fb.ends, wantB.ends, 'B keeps the end it was given at its fire time');
    const bNow = fly('lunar', A.fight.terrain, { x: fb.x, y: fb.y, facing: -1 }, fb.t0, shotB).ends;
    ok(JSON.stringify(bNow) !== JSON.stringify(wantB.ends), 'flown over the ground as it is now, B would end elsewhere');
    S.to(wantB.proj[0].at);
    eq(S.list('impact').length, 2, 'B has landed');
    // The boss goes below ground (a move: gen + 1): D is tested again and flown
    // on, still over the ground as it was when D was fired, both craters
    // undone.
    S.to(wantB.proj[0].at + 40);
    const um = atkRec('um1', 'undermine', A.clock.now(), A.clock.now() + 4000, [{ k: 'circle', x: 24900, r: 700 }]);
    A.fight.hooks.addRecord(um);
    eq(A.fight.rec.gen, 1, 'the burrow is a new pose generation');
    const reD = fly('lunar', base.terrain, { x: fd.x, y: fd.y, facing: -1 }, fireD, shotD, [um]).proj[0];
    const reDnow = fly('lunar', A.fight.terrain, { x: fd.x, y: fd.y, facing: -1 }, fireD, shotD, [um]).proj[0];
    const reach = 1.5 * craterOf(wantA)[2];
    ok(reD.end === 'ground' && Math.abs(reD.x - wantA.x) > craterOf(wantA)[2] && Math.abs(reD.x - wantA.x) < reach && Math.abs(reD.x - wantB.proj[0].x) < reach, 'D now flies on to where both craters threw up their rims');
    ok(reD.endIndex !== reDnow.endIndex || reD.y !== reDnow.y, 'and over the ground as it is now it would end elsewhere');
    eq(S.list('reend').map((e) => e.frame), [{ type: 'wb', op: 'reend', id: fd.id, gen: 1, ends: [[0, reD.x, reD.y, reD.endIndex, 'ground']] }], 'D\'s new end, over its own fire-time ground; A and B untouched');
    // C, fired now, flies over the ground as it is: both craters in it.
    A.step(50);
    const shotC = { w: 'cannon', a: 850, p: 5, f: 1 };
    const c = A.fight.seatOf(ID(5));
    eq(c.y, surfaceAt(A.fight.terrain, c.x), 'C stands where the craters left the ground');
    const wantC = flyFrom(A, ID(5), shotC);
    const cThen = fly('lunar', base.terrain, { x: c.x, y: c.y, facing: 1 }, A.clock.now(), shotC).ends;
    ok(JSON.stringify(cThen) !== JSON.stringify(wantC.ends), 'over the untouched ground C would end elsewhere');
    eq(S.fire(ID(5), shotC).ok, true, 'C fired after A and B land');
    eq(shotFrames(S)[3].ends, wantC.ends, 'C flies over the ground with both craters');
    const done = Math.max(reD.at, wantC.proj[0].at);
    S.to(done + 1);
    // Everything lands, each crater from its own end, dug in arrival order.
    const order = [[fa.id, wantA], [fb.id, wantB.proj[0]], [fd.id, reD], [shotFrames(S)[3].id, wantC.proj[0]]]
      .sort((p, q) => p[1].at - q[1].at || p[0] - q[0]);
    eq(S.list('impact').map((e) => [e.frame.id, e.at, e.frame.crater]), order.map(([id, q]) => [id, q.at, craterOf(q)]), 'each shell lands at its own end and time');
    const ground = Int16Array.from(base.terrain);
    for (const [, q] of order) digCrater(ground, base.guard, craterOf(q));
    eq(firstDiff(A.fight.terrain, ground), -1, 'the ground is every crater dug in arrival order');
  });

  t.case('roof gap vanishes: no crater, no detonation', () => {
    need();
    const A = fighting('skyline', 5);                   // left lane 3 (20,400) is player 5, on the first roof
    const S = stamped(A);
    const base = baseTerrain('skyline');
    const intoGap = { w: 'cannon', a: 100, p: 5, f: 1 };     // a short lob into the gap 21,061-21,299
    const want = flyFrom(A, ID(5), intoGap).proj[0];
    const edge = Math.max(groundY01('skyline', x01Of(21060)), groundY01('skyline', x01Of(21300))) * WB_H;
    ok(want.end === 'vanish' && inGap('skyline', want.x) && want.x > 21060 && want.x < 21300, 'the shell ends in the gap');
    ok(want.y > edge && want.path[want.endIndex - 1][1] <= edge, 'the first point it showed below the lower roof\'s edge');
    eq([want.det.kind, want.blast], ['none', { dmg: 0, r: 0, dig: 0 }], 'no detonation, no blast');
    eq(S.fire(ID(5), intoGap).ok, true, 'fired');
    const f = shotFrames(S)[0];
    eq(f.ends, [[want.x, want.y, want.endIndex, 'vanish']], 'its end is a vanish');
    S.to(want.at);
    eq(impactsOf(S, f.id).map((e) => [e.at, e.frame.crater, e.frame.burst]), [[want.at, null, null]], 'it lands at its time with no crater and no burst');
    eq(firstDiff(A.fight.terrain, base.terrain), -1, 'the ground is untouched');
    eq(A.fight.hazards(), [], 'nothing burns');
    // Beside the gap, on the next roof, the same shell lands and digs.
    A.step(5000);
    const onRoof = { w: 'cannon', a: 100, p: 6, f: 1 };
    const roof = flyFrom(A, ID(5), onRoof).proj[0];
    ok(roof.end === 'ground' && roof.x >= 21300, 'a little stronger, it lands on the next roof');
    eq(S.fire(ID(5), onRoof).ok, true, 'fired');
    S.to(roof.at);
    eq(S.list('impact').slice(-1)[0].frame.crater, craterOf(roof), 'and digs its crater');
    ok(firstDiff(A.fight.terrain, base.terrain) >= 0, 'the roof is dug');
  });

  t.case('craters stop at the floor', () => {
    need();
    // Twenty players in one squad stand together on the left; each puts both
    // its Heavy Mortars onto one column, x 21,100, a few at a time as they
    // land. The ground there must reach the arena's floor and never pass it.
    const A = makeArena({ level: levelOf('geode') });
    // The crowd is held (S8): twenty players firing at once would call the
    // merge, whose pause fizzles every mortar in flight.
    A.fight.hooks.setMax(A.fight.boss.max);
    for (let k = 1; k <= 20; k++) A.join(ID(k), { squad: 'MORTARS' });
    A.step(3000);
    ok(A.fight.seats().every((s) => s.side === -1), 'all twenty on the left');
    const X = 21100;
    const { guard } = baseTerrain('geode');
    let passed = 0, landed = 0, far = 0;
    // Each step goes to the next arrival due, so twenty mortars settle in
    // twenty steps or so. The bound is for a fight that does not settle the
    // shell due when its time comes (an arrival queue out of landing order,
    // as the fault-injection sweep makes one): this loop would step 0 ms for
    // ever, and the suite would hang where it should fail.
    const settle = () => {
      for (let steps = 0; ; steps++) {
        const due = A.fight.shells().flatMap((s) => s.proj.filter((q) => !q.arrived).map((q) => q.at));
        if (!due.length) return;
        if (steps >= 200) {
          ok(false, `every mortar lands when it is due: ${due.length} still in flight after ${steps} steps, the earliest due at ${Math.min(...due) - A.clock.now()} ms from now`);
          return;
        }
        A.step(Math.min(...due) - A.clock.now());
        landed = A.frames.filter((e) => e.frame.op === 'impact').length;
        const g = A.fight.terrain;
        for (let x = 0; x < g.length; x++) if (g[x] > guard[x]) { passed++; break; }
      }
    };
    for (let round = 0; round < 2; round++) {
      for (let k = 1; k <= 20; k++) {
        const s = A.fight.seatOf(ID(k));
        const f = s.x > X ? -1 : 1;
        // Aimed over the ground as it stands; when the ejecta rim of the
        // craters already dug buries a 60-degree muzzle, a steeper or flatter
        // barrel is tried.
        let best = null;
        for (const a of [600, 750, 850, 450]) {
          for (let p = 1; p <= 100; p++) {
            const q = flyFrom(A, ID(k), { w: 'mortar', a, p, f }).proj[0];
            if (q.end === 'ground' && (!best || Math.abs(q.x - X) < best.d)) best = { d: Math.abs(q.x - X), a, p };
          }
          if (best && best.d <= 200) break;
        }
        if (!best || best.d > 400) far++;
        eq(A.fire(ID(k), { w: 'mortar', a: best ? best.a : 600, p: best ? best.p : 50, f }).ok, true, `mortar ${round * 20 + k} taken`);
      }
      settle();
      A.step(Math.max(0, A.fight.seatOf(ID(1)).lastFireAt + 5000 - A.clock.now()));
    }
    eq(far, 0, 'every mortar was aimed within 400 of the column');
    eq(landed, 40, 'all forty landed');
    eq(passed, 0, 'no column was ever dug past the floor');
    const g = A.fight.terrain;
    let floor = 0;
    for (let x = X - 600; x <= X + 600; x++) if (g[x] === guard[x]) floor++;
    ok(floor > 0, `the column reached the floor (${floor} columns at it)`);
  });

  t.case('gen change re-tests: a leap turns a hit into a miss and digs nothing', () => {
    need();
    const A = fighting('lunar', 1);
    const S = stamped(A);
    const base = baseTerrain('lunar');
    const T0 = A.clock.now();
    const shot = { w: 'cannon', a: 800, p: 30, f: 1 };        // left lane 1, onto the boss's crown
    const hit = flyFrom(A, ID(1), shot).proj[0];
    ok(hit.end === 'burst' && hit.contact && hit.contact.kind === 'boss' && hit.at - T0 > 1000, 'fired at the boss, it bursts on it well over a second later');
    eq(S.fire(ID(1), shot).ok, true, 'fired');
    const f = shotFrames(S)[0];
    eq([f.gen, f.ends], [0, [[hit.x, hit.y, hit.endIndex, 'burst']]], 'its end, at generation 0');
    // A move that leaves the boss where it is changes nothing: a new
    // generation, the shell tested again, and no reend. (A short hop, over
    // before the leap below starts: the stub plays one move at a time.)
    A.step(300);
    A.fight.hooks.addRecord(atkRec('ms0', 'moon_slam', A.clock.now(), A.clock.now() + 200, [{ k: 'circle', x: 24900, r: 1100 }]));
    eq([A.fight.rec.gen, S.list('reend').length], [1, 0], 'a Moon Slam onto the spot it stands on: gen 1, no reend');
    eq(A.fight.shells()[0].frame.gen, 1, 'the shell is current at generation 1');
    // The leap: from 600 ms the boss moves to x 26,460, and the shell misses.
    A.step(300);
    const leap = atkRec('ms1', 'moon_slam', A.clock.now(), A.clock.now() + 1500, [{ k: 'circle', x: 26460, r: 1100 }]);
    A.fight.hooks.addRecord(leap);
    const miss = fly('lunar', base.terrain, { x: f.x, y: f.y, facing: 1 }, T0, shot, A.fight.rec.attacks).proj[0];
    ok(miss.end === 'ground' && !miss.contact && miss.x > hit.x, 'after the leap the same shell misses and lands on the stage beyond');
    eq(A.fight.rec.gen, 2, 'the leap is generation 2');
    eq(S.list('reend').map((e) => [e.at, e.frame]), [[A.clock.now(), { type: 'wb', op: 'reend', id: f.id, gen: 2, ends: [[0, miss.x, miss.y, miss.endIndex, 'ground']] }]], 'reend at once, with the new end');
    const now = A.fight.shells()[0];
    eq([now.frame.gen, now.frame.ends, now.proj[0].contact, now.proj[0].at], [2, [[miss.x, miss.y, miss.endIndex, 'ground']], null, miss.at], 'the shell now: no contact, a new arrival');
    S.to(hit.at);
    eq(S.list('impact').length, 0, 'nothing lands when the hit would have');
    S.to(miss.at);
    // (What its splash does to the boss beside it is settled as any splash
    // is: test/wb/fight-damage.mjs, S7.)
    eq(S.list('impact').map((e) => [e.at, e.frame.burst, e.frame.crater]), [[miss.at, null, craterOf(miss)]], 'it lands at the new end, no burst');
    const dug = Int16Array.from(base.terrain);
    digCrater(dug, base.guard, craterOf(miss));
    eq(firstDiff(A.fight.terrain, dug), -1, 'the only crater is the one at the new end');
    // An Air Strike beacon that burst on the boss called its bombers there.
    // After the leap it misses, flies on and falls into a Skyline roof gap: no
    // bombs come at all. They are dropped with no impact (the clients' own
    // flight of the shot has none), and the reend names the beacon only.
    const C = fighting('skyline', 2, { 2: ['airstrike', 'mortar', 'napalm'] });
    const SC = stamped(C);
    const C0 = C.clock.now();
    const strike = { w: 'airstrike', a: 700, p: 40, f: -1 };   // right lane 1, at the boss
    const called = flyFrom(C, ID(2), strike).proj;
    ok(called[0].end === 'burst' && called[0].contact && called.length === 6, 'the beacon bursts on the boss and five bombs follow');
    eq(SC.fire(ID(2), strike).ok, true, 'fired');
    const fc = shotFrames(SC)[0];
    C.step(300);
    const away = atkRec('ms1', 'moon_slam', C.clock.now(), C.clock.now() + 1500, [{ k: 'circle', x: 26460, r: 1100 }]);
    C.fight.hooks.addRecord(away);
    const lost = fly('skyline', baseTerrain('skyline').terrain, { x: fc.x, y: fc.y, facing: -1 }, C0, strike, [away]).proj;
    ok(lost.length === 1 && lost[0].end === 'vanish', 'after the leap the beacon falls into a gap and calls nothing');
    eq(SC.list('reend').map((e) => e.frame.ends), [[[0, lost[0].x, lost[0].y, lost[0].endIndex, 'vanish']]], 'the reend names the beacon');
    const left = C.fight.shells()[0];
    eq([left.frame.ends.length, left.proj.map((q) => q.dropped)], [1, [false, true, true, true, true, true]], 'the five bombs are dropped');
    SC.to(Math.max(...called.map((q) => q.at)) + 1);
    eq(SC.list('impact').map((e) => [e.frame.k, e.at, e.frame.crater, e.frame.burst]), [[0, lost[0].at, null, null]], 'one impact, the beacon\'s, and no bomb ever lands');
    eq([C.fight.shells().length, firstDiff(C.fight.terrain, baseTerrain('skyline').terrain)], [0, -1], 'nothing in flight, nothing dug');
    // A dropped bomb is not gone for good. Here the boss leaps away and, 40 ms
    // later, back home, both before the beacon gets there: the first leap
    // drops the bombs, and after the second the beacon bursts on the boss
    // after all and calls them. Every client flying the shot again with both
    // records has all six, so the server has them too: the second reend names
    // the beacon and each bomb that came back with its end, and they land.
    const D = fighting('skyline', 2, { 2: ['airstrike', 'mortar', 'napalm'] });
    const SD = stamped(D);
    const D0 = D.clock.now();
    const sky = baseTerrain('skyline');
    eq(SD.fire(ID(2), strike).ok, true, 'the same Air Strike, in a second arena');
    const fd = shotFrames(SD)[0];
    SD.to(D0 + 300);
    const flee = atkRec('ms1', 'moon_slam', D0 + 300, D0 + 320, [{ k: 'circle', x: 26460, r: 1100 }]);
    D.fight.hooks.addRecord(flee);
    const gone = fly('skyline', sky.terrain, { x: fd.x, y: fd.y, facing: -1 }, D0, strike, [flee]).proj;
    ok(gone.length === 1 && gone[0].end === 'vanish', 'a quick leap away: the beacon falls into a gap and calls nothing');
    eq(SD.list('reend').map((e) => [e.at, e.frame.gen, e.frame.ends]), [[D0 + 300, 1, [[0, gone[0].x, gone[0].y, gone[0].endIndex, 'vanish']]]], 'the first reend names the beacon');
    eq(D.fight.shells()[0].proj.map((q) => q.dropped), [false, true, true, true, true, true], 'and the five bombs are dropped');
    SD.to(D0 + 340);
    const home = atkRec('ms2', 'moon_slam', D0 + 340, D0 + 360, [{ k: 'circle', x: 24900, r: 1100 }]);
    D.fight.hooks.addRecord(home);
    const back = fly('skyline', sky.terrain, { x: fd.x, y: fd.y, facing: -1 }, D0, strike, [flee, home]).proj;
    ok(back.length === 6 && back[0].end === 'burst' && back[0].contact && back[0].contact.kind === 'boss' && back.every((q) => q.at > D0 + 340),
      'a quick leap home: the beacon bursts on the boss again and five bombs follow, none landed yet');
    eq(SD.list('reend').slice(1).map((e) => [e.at, e.frame.gen, e.frame.ends]), [[D0 + 340, 2, back.map((q) => [q.k, q.x, q.y, q.endIndex, q.end])]],
      'the second reend names the beacon and every bomb that came back, with its end');
    const again = D.fight.shells()[0];
    eq([again.frame.gen, again.frame.ends, again.proj.map((q) => [q.dropped, q.at, q.contact])],
      [2, back.map((q) => [q.x, q.y, q.endIndex, q.end]), back.map((q) => [false, q.at, q.contact])], 'the shell carries all six again, each with its arrival');
    // A projectile that has landed is final. The beacon bursts at its time;
    // then, with the bombs still in the air, the boss leaps a little way off.
    // The re-test keeps the beacon as it landed and moves only the bombs whose
    // end moved; the one still bursting where it did keeps the arrival the
    // reend above gave it. Every bomb lands once, at its time.
    SD.to(back[0].at);
    eq(SD.list('impact').map((e) => [e.frame.k, e.at, e.frame.burst]), [[0, back[0].at, [back[0].x, back[0].y, back[0].det.r]]], 'the beacon bursts on the boss at its time');
    const T3 = back[0].at + 100;
    SD.to(T3);
    const off = atkRec('ms3', 'moon_slam', T3, T3 + 20, [{ k: 'circle', x: 26300, r: 1100 }]);
    D.fight.hooks.addRecord(off);
    const late = fly('skyline', sky.terrain, { x: fd.x, y: fd.y, facing: -1 }, D0, strike, [flee, home, off]).proj;
    const endOf = (q) => [q.x, q.y, q.endIndex, q.end];
    const moved = late.filter((q) => JSON.stringify(endOf(q)) !== JSON.stringify(endOf(back[q.k])));
    ok(late.length === 6 && moved.length > 0 && moved.length < 5 && moved.some((q) => q.end === 'ground') && moved.every((q) => q.k > 0 && q.at > T3),
      'a third leap, after the beacon has burst: some bombs still in the air now miss the boss and fall to the ground, one is untouched');
    eq(SD.list('reend').slice(2).map((e) => [e.at, e.frame.gen, e.frame.ends]), [[T3, 3, moved.map((q) => [q.k, ...endOf(q)])]], 'the reend names the bombs whose end moved, and never the beacon');
    eq(D.fight.shells()[0].proj.map((q) => [q.k, q.arrived, q.end, q.at]), late.map((q) => [q.k, q.k === 0, q.end, q.at]), 'the beacon stays landed, and each bomb has its new arrival');
    const landing = [...late].sort((p, q) => p.at - q.at || p.k - q.k);
    SD.to(landing[landing.length - 1].at);
    eq(SD.list('impact').map((e) => [e.frame.k, e.at, e.frame.crater, e.frame.burst]),
      landing.map((q) => [q.k, q.at, q.end === 'ground' ? craterOf(q) : null, q.end === 'burst' ? [q.x, q.y, q.det.r] : null]), 'all six land once, each at its own time');
    const dugD = Int16Array.from(sky.terrain);
    for (const q of landing) if (q.end === 'ground') digCrater(dugD, sky.guard, craterOf(q));
    eq([D.fight.shells().length, firstDiff(D.fight.terrain, dugD)], [0, -1], 'nothing left in flight, and the ground has the bombs\' craters only');
  });

  t.case('gen change re-tests: a miss becomes a hit', () => {
    need();
    const A = fighting('lunar', 1);
    const S = stamped(A);
    const base = baseTerrain('lunar');
    const T0 = A.clock.now();
    const shot = { w: 'cannon', a: 800, p: 40, f: 1 };        // left lane 1, over the boss to x 26,994
    const miss = flyFrom(A, ID(1), shot).proj[0];
    ok(miss.end === 'ground' && !miss.contact, 'fired over the boss, it lands beyond');
    eq(S.fire(ID(1), shot).ok, true, 'fired');
    const f = shotFrames(S)[0];
    A.step(500);
    const leap = atkRec('ms1', 'moon_slam', A.clock.now(), A.clock.now() + 1500, [{ k: 'circle', x: 26460, r: 1100 }]);
    A.fight.hooks.addRecord(leap);
    const hit = fly('lunar', base.terrain, { x: f.x, y: f.y, facing: 1 }, T0, shot, A.fight.rec.attacks).proj[0];
    ok(hit.end === 'burst' && hit.contact && hit.contact.kind === 'boss' && hit.at < miss.at, 'the boss leaps into its path: the shell now bursts on it, sooner');
    eq(S.list('reend').map((e) => e.frame), [{ type: 'wb', op: 'reend', id: f.id, gen: 1, ends: [[0, hit.x, hit.y, hit.endIndex, 'burst']] }], 'reend with the new end');
    eq(A.fight.shells()[0].proj[0].contact, hit.contact, 'the contact is kept for the arrival');
    S.to(hit.at - 1);
    eq(S.list('impact').length, 0, 'not landed a millisecond before');
    S.to(hit.at);
    eq(S.list('impact').map((e) => [e.at, e.frame.burst, e.frame.crater]), [[hit.at, [hit.x, hit.y, hit.det.r], null]], 'it bursts on the boss at its new arrival');
    S.to(miss.at + 1);
    eq(S.list('impact').length, 1, 'and does not land a second time where it would have');
    eq(firstDiff(A.fight.terrain, base.terrain), -1, 'nothing is dug');
    // A re-test changes only what is still to come. Here the same leap is
    // learned late, 2,724 ms after the fire, though it started at 500 ms: had
    // it always been known, the shell would have burst at 2,574 ms, a point
    // every client has already shown passing by. That cannot be undone, so
    // the shell is tested from now on, and bursts on the boss a little
    // further along.
    const B = fighting('lunar', 1);
    const SB = stamped(B);
    const B0 = B.clock.now();
    eq(SB.fire(ID(1), shot).ok, true, 'the same shot, in a second arena');
    const fb = shotFrames(SB)[0];
    SB.to(B0 + 2724);
    const late = atkRec('ms1', 'moon_slam', B0 + 500, B0 + 2000, [{ k: 'circle', x: 26460, r: 1100 }]);
    const known = fly('lunar', base.terrain, { x: fb.x, y: fb.y, facing: 1 }, B0, shot, [late]).proj[0];
    ok(known.end === 'burst' && known.at < B.clock.now(), 'known from the start, the leap would have stopped the shell in the past');
    B.fight.hooks.addRecord(late);
    const kept = flyPinned('lunar', base.terrain, { x: fb.x, y: fb.y, facing: 1 }, B0, shot, [], [late], B.clock.now()).proj[0];
    ok(kept.end === 'burst' && kept.at >= B.clock.now() && kept.endIndex > known.endIndex, 'with what was shown kept, it bursts later on');
    eq(SB.list('reend').map((e) => e.frame.ends), [[[0, kept.x, kept.y, kept.endIndex, 'burst']]], 'the reend names the burst still to come');
    SB.to(kept.at);
    eq(SB.list('impact').map((e) => [e.at, e.frame.burst]), [[kept.at, [kept.x, kept.y, kept.det.r]]], 'and the shell bursts there, never in the past');
    // A re-test can leave a shell's end where it was and still change what
    // it touches there: the boss steps right in the last few milliseconds
    // before this shell reaches its flank, and the same point is now its weak
    // spot. No reend (nothing moved for the clients to redraw); the arrival
    // settles the weak hit.
    const W = fighting('lunar', 1);
    const SW = stamped(W);
    const W0 = W.clock.now();
    const flank = { w: 'cannon', a: 800, p: 35, f: 1 };       // left lane 1, onto the boss's upper right flank
    const body = flyFrom(W, ID(1), flank).proj[0];
    ok(body.end === 'burst' && body.contact && body.contact.weak === false, 'it bursts on the body, off the weak spot');
    eq(SW.fire(ID(1), flank).ok, true, 'fired');
    const fw = shotFrames(SW)[0];
    W.step(500);
    const reach = Math.floor(SS.pointTime(W0, body.endIndex));
    const sidestep = atkRec('ms2', 'moon_slam', reach - 1, reach, [{ k: 'circle', x: Math.round(body.x), r: 1100 }]);
    W.fight.hooks.addRecord(sidestep);
    const weak = fly('lunar', base.terrain, { x: fw.x, y: fw.y, facing: 1 }, W0, flank, [sidestep]).proj[0];
    ok(weak.end === 'burst' && weak.endIndex === body.endIndex && weak.x === body.x && weak.contact && weak.contact.weak === true, 'the same point, now on the weak spot');
    eq([W.fight.rec.gen, SW.list('reend').length], [1, 0], 'a new generation, and no reend');
    eq(W.fight.shells()[0].proj[0].contact, { kind: 'boss', part: 'body', weak: true }, 'the arrival will settle a weak hit');
  });

  t.case('napalm hazards capped at 12 and bite every 2 s', () => {
    need();
    // On Skyline Nine's level outer decks (see the case above) each napalm's
    // eight fires are lit in the same millisecond.
    const A = fighting('skyline', 3, { 3: ['gas', 'mortar', 'cluster'] });
    const S = stamped(A);
    const T0 = A.clock.now();
    const left = { w: 'napalm', a: 450, p: 50, f: -1 }, right = { w: 'napalm', a: 450, p: 50, f: 1 };
    const fire = WEAPON_BY_ID.napalm.split.hazard;
    const [, ...kids1] = flyFrom(A, ID(1), left).proj;
    // How long the right-hand napalm flies; nothing it flies over changes
    // before it is fired.
    const flight2 = flyFrom(A, ID(2), right).proj[1].at - T0;
    eq(S.fire(ID(1), left).ok, true, 'the first napalm');
    const lit1 = kids1[0].at;
    ok(kids1.every((q) => q.end === 'ground' && q.det.hz === 'fire' && q.at === lit1), 'its eight burning bomblets land together');
    // The second napalm is fired so that its bomblets land on the first beat.
    let most = 0;
    const watch = (until) => { while (A.clock.now() < until) { S.to(A.clock.now() + 1); most = Math.max(most, A.fight.hazards().length); } };
    watch(lit1 - 1);
    eq(A.fight.hazards(), [], 'nothing burns before the bomblets land');
    watch(lit1);
    const h1 = A.fight.seatOf(ID(1)).h, h2 = A.fight.seatOf(ID(2)).h;
    eq(A.fight.hazards().map((z) => [z.type, z.x, z.y, z.r, z.dmg, z.bites, z.until, z.h]),
      kids1.map((q) => ['fire', q.x, q.y, fire.r, fire.dmg, fire.bites, lit1 + fire.ms, h1]), 'each bomblet lights its fire where it landed, when it landed');
    watch(lit1 + FIRE_TICK - flight2);
    const [, ...kids2] = flyFrom(A, ID(2), right).proj;
    eq(S.fire(ID(2), right).ok, true, 'the second napalm');
    ok(kids2.every((q) => q.end === 'ground' && q.det.hz === 'fire' && q.at === lit1 + FIRE_TICK), 'its bomblets land on the first beat, 2 s after the first fires');
    const bites = () => A.fight.hazards().map((z) => [z.x, z.h, z.bites]);
    watch(lit1 + 2000 - 1);
    eq(bites(), kids1.map((q) => [q.x, h1, 3]), 'three bites each until the beat');
    // At the beat the fires burning bite first; the new ones are lit after it
    // and wait for the next. Sixteen fires: the oldest four go out.
    watch(lit1 + 2000);
    eq(bites(), [...kids1.slice(4).map((q) => [q.x, h1, 2]), ...kids2.map((q) => [q.x, h2, 3])], `the beat, then the new fires, at most ${HAZARDS_MAX}`);
    watch(lit1 + 4000 - 1);
    eq(bites().map((z) => z[2]), [2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3], 'no bite between beats');
    watch(lit1 + 4000);
    eq(bites().map((z) => z[2]), [1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2], 'every fire bites on the next beat');
    watch(lit1 + 6000);
    eq(bites(), kids2.map((q) => [q.x, h2, 1]), 'the first napalm\'s fires are out after their three bites');
    watch(lit1 + 8000 - 1);
    eq(bites().map((z) => z[2]), kids2.map(() => 1), 'the second\'s last bite still to come');
    watch(lit1 + 8000);
    eq(A.fight.hazards(), [], 'and then every fire is out');
    eq(most, HAZARDS_MAX, `never more than ${HAZARDS_MAX} at once`);
    // A gas cloud later starts the 2 s beat again from when it lands, and
    // bites five times.
    const gasShot = { w: 'gas', a: 450, p: 50, f: -1 };
    const g = flyFrom(A, ID(3), gasShot).proj[0];
    eq(S.fire(ID(3), gasShot).ok, true, 'a gas shell');
    const gas = WEAPON_BY_ID.gas.hazard;
    watch(g.at);
    eq(A.fight.hazards().map((z) => [z.type, z.x, z.r, z.dmg, z.bites, z.until]), [['gas', g.x, gas.r, gas.dmg, gas.bites, g.at + gas.ms]], 'the cloud where it landed');
    for (let k = 1; k <= 5; k++) {
      watch(g.at + 2000 * k - 1);
      eq(bites().map((z) => z[2]), [6 - k], `bite ${k} still to come`);
      watch(g.at + 2000 * k);
      eq(bites().map((z) => z[2]), k < 5 ? [5 - k] : [], `bite ${k} at ${2000 * k} ms`);
    }
    ok(T0 < g.at, 'the clock ran forward');
  });

  t.case('shot-state is browser-safe and shared', () => {
    need();
    // Browser-safe: the module and everything it imports lie under public/,
    // imported by relative paths only, and it loads in a node process that
    // imports nothing else.
    const files = new Set();
    const bad = [];
    const walk = (file) => {
      if (files.has(file)) return;
      files.add(file);
      const src = readFileSync(file, 'utf8');
      if (/\bimport\s*\(/.test(src)) bad.push(`${file}: dynamic import`);
      const specs = [...src.matchAll(/^\s*(?:import|export)\s[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm), ...src.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
      for (const spec of specs) {
        if (!spec.startsWith('./') && !spec.startsWith('../')) { bad.push(`${file}: ${spec}`); continue; }
        const next = resolve(dirname(file), spec);
        if (!next.startsWith(PUBLIC_DIR)) bad.push(`${file}: ${spec} is outside public/`);
        else walk(next);
      }
    };
    walk(fileURLToPath(SHOT_STATE));
    eq(bad, [], 'only relative imports, all inside public/');
    eq([...files].map((f) => f.slice(PUBLIC_DIR.length).split(sep).join('/')).sort(), ['game-core.js', 'wb/arena-ground.js', 'wb/shot-state.js', 'wb/wb-const.js'], 'its whole import graph');
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      `const m = await import(${JSON.stringify(SHOT_STATE.href)}); console.log(Object.keys(m).sort().join(','));`], { encoding: 'utf8' });
    eq([child.status, child.stdout.trim()], [0, 'bossCirclesAt,hitBoss,makeIntercept,placeSpheres,pointTime,shotState,wellsAt'], 'it loads on its own');

    // Shared: the state the fight flew a shot with is shotState's, so the shot
    // frame's ends are what any client gets from the frame alone.
    const A = fighting('lunar', 1);
    const before = Int16Array.from(A.fight.terrain);
    const shot = { w: 'mortar', a: 450, p: 60, f: -1 };
    eq(A.fire(ID(1), shot).ok, true, 'fired');
    const f = A.frames.map((e) => e.frame).find((x) => x.op === 'shot');
    const s = A.fight.seatOf(ID(1));
    eq([f.h, f.w, f.a, f.p, f.f, f.x, f.y, f.t0, f.gen], [s.h, 'mortar', 450, 60, -1, s.x, s.y, A.clock.now(), 0], 'the shot frame: the firer, the inputs, the tank it flew from, t0, gen');
    const { guard } = baseTerrain('lunar');
    const wells = [];
    const st = SS.shotState({ arenaId: 'lunar', terrain: before, guard, script: view('lunar'), minions: () => [], firer: { x: f.x, y: f.y, facing: f.f }, t0: f.t0, wells });
    eq(st.tanks, [{ x: f.x, y: f.y, scale: 1, facing: -1, alive: false }], 'the firer, a wreck, the only tank');
    eq([st.terrain === before, st.guard === guard, st.wells === wells, st.lavaY, st.gravityMul, st.bounds, typeof st.intercept],
      [true, true, true, WB_H + 10000, 0.42, { w: WB_W, h: WB_H }, 'function'], 'the scratch ground, the floor, the wells, no lava, Lunar gravity, the world, the interceptor');
    const res = simulateShot(st, { by: 0, weapon: f.w, angle: f.a / 10, power: f.p, dir: f.f });
    eq(res.projectiles.map((q) => [q.path[q.endIndex][0], q.path[q.endIndex][1], q.endIndex, q.end]), f.ends, 'the frame alone gives every client the server\'s ends');
    eq(res.damage, [0], 'and it damages no tank');

    // hitBoss: each bone's spheres moved by the bone's frame (m turns and
    // moves it, w scales it; ruling C10-N13 1.5), the weak circle on its
    // own, nothing while hidden, and a form with no volumes is a fault.
    const asked = [];
    let hidden = false, weakAt = { x01: 0, y01: 0, r01: 0.01 }, size = 'S', arm = { x01: 0.5, y01: 0.5 };
    const CAM0 = { ox: 0, oy: 0, D: null, mn: null, kz: 1 };
    const fake = {
      bossId: 'cratermaw', s: {},
      poseAt: (sc, tMs) => {
        asked.push(tMs);
        // turned a quarter (as a canvas turns, y down) and doubled (w 2), its
        // origin at the arm's place
        const m = [0, -1, 0, (arm.x01 * WB_FW) / 2, 1, 0, 0, (arm.y01 * WB_H) / 2, 0, 0, 1, 0];
        return { hidden, size, mega: false, key: 'k1', clip: null, cam: CAM0, bones: { arm_x: { m, w: 2 } } };
      },
      weakSpotAt: () => weakAt,
      HIT: { cratermaw: { S: { arm: { arm_x: [100, 0, 0, 50] } } } },
    };
    // The arm's origin is (24,900, 2,760); its sphere (100, 0, 0) r 50, turned
    // a quarter and doubled, is centred at (24,900, 2,960) with r 100.
    eq(SS.hitBoss(fake, 24900, 2960, 0), { part: 'arm', weak: false }, 'the moved circle\'s centre');
    eq([SS.hitBoss(fake, 24900, 3059, 0) !== null, SS.hitBoss(fake, 24900, 3061, 0)], [true, null], 'its radius doubled');
    eq(SS.hitBoss(fake, 25100, 2760, 0), null, 'not where the circle would be unturned');
    eq(SS.hitBoss(fake, 18900, 0, 0), { part: null, weak: true }, 'the weak circle alone is a weak hit');
    eq(SS.hitBoss(fake, 18900, 60, 0), null, 'just outside it, nothing');
    weakAt = { x01: 0.5, y01: 2960 / WB_H, r01: 30 / WB_H };
    eq(SS.hitBoss(fake, 24900, 2960, 0), { part: 'arm', weak: true }, 'on a part and the weak spot: a weak hit on that part');
    hidden = true;
    eq(SS.hitBoss(fake, 24900, 2960, 0), null, 'burrowed: no hit at all');
    hidden = false;
    size = 'M';
    let threw = null;
    try { SS.hitBoss(fake, 24900, 2960, 0); } catch (e) { threw = e; }
    ok(threw instanceof RangeError && /cratermaw/.test(threw.message) && /form M/.test(threw.message), 'a form the volumes do not cover throws, naming it');
    size = 'S';
    weakAt = { x01: 0, y01: 0, r01: 0.01 };

    // bossCirclesAt: the boss's circles as a list, for the splash (S7),
    // placed by the same code as hitBoss: the arm's circle moved, turned and
    // doubled, none while hidden, and the same fault for a form the volumes
    // do not cover.
    eq(SS.bossCirclesAt(fake, 0), [{ part: 'arm', x: 24900, y: 2960, r: 100, clipY: null }], 'the moved circle, listed');
    hidden = true;
    eq(SS.bossCirclesAt(fake, 0), [], 'burrowed: no circles');
    hidden = false;
    size = 'M';
    threw = null;
    try { SS.bossCirclesAt(fake, 0); } catch (e) { threw = e; }
    ok(threw instanceof RangeError && /cratermaw/.test(threw.message) && /form M/.test(threw.message), 'and the same fault for a form the volumes do not cover');
    size = 'S';
    // One placement for both questions: across a boss of two parts and three
    // bones, each turned its own way (one squashed into a chain of circles,
    // one in the camera's own perspective), a point is on the boss for
    // hitBoss exactly when it is inside a circle bossCirclesAt lists, and on
    // that circle's part (the first in the volumes' order).
    const rz = (a, sx = 1, sy = 1) => [Math.cos(a) * sx, -Math.sin(a) * sy, 0, Math.sin(a) * sx, Math.cos(a) * sy, 0, 0, 0, 1];
    const frame = (R, tx, ty, tz) => [R[0], R[1], R[2], tx, R[3], R[4], R[5], ty, R[6], R[7], R[8], tz];
    const two = {
      bossId: 'cratermaw', s: {},
      poseAt: () => ({
        hidden: false, size: 'S', mega: false, key: 'k1', clip: null,
        cam: { ox: 6000, oy: 3300, D: 1100, mn: 0.22, kz: 0.06 },
        bones: {
          body_a: { m: frame(rz(0.3), 0, 0, 0), w: 1.2 },
          body_b: { m: frame(rz(0.3, 1, 0.45), 300, -250, 0), w: 1.2 },
          arm_a: { m: frame([0.5, 0, 0.866, 0, 1, 0, -0.866, 0, 0.5], 600, -800, 2500), w: null },
        },
      }),
      weakSpotAt: () => ({ x01: 0, y01: 0, r01: 0.001 }),
      HIT: { cratermaw: { S: { body: { body_a: [0, 0, 0, 700], body_b: [400, -200, 0, 300] }, arm: { arm_a: [150, 40, 30, 220, -260, 90, 0, 180, 500, 0, -40, 120] } } } },
    };
    const placed = SS.bossCirclesAt(two, 0);
    const order = placed.map((c) => c.part);
    eq([order[0], order[order.length - 1], order.indexOf('arm') === order.lastIndexOf('body') + 1], ['body', 'arm', true], 'every circle of every part, in the volumes\' order');
    ok(order.length > 5, `the squashed bone gives a chain (${order.length} circles)`);
    let points = 0, on = 0;
    const differ = [];
    for (let x = 23000; x <= 27000; x += 37) {
      for (let y = 1500; y <= 4500; y += 37) {
        const inside = placed.find((c) => (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r);
        const hb = SS.hitBoss(two, x, y, 0);
        points++;
        if (hb) on++;
        if ((inside ? inside.part : null) !== (hb ? hb.part : null)) differ.push([x, y]);
      }
    }
    ok(on > 500 && points - on > 500, `the grid crosses the boss (${on} of ${points} points on it)`);
    eq(differ, [], 'hitBoss and bossCirclesAt place the boss the same');
    // The fight measures a splash to the circles shot-state places and never
    // reads the hit volumes itself, so the contact and the splash cannot
    // drift apart when the placement changes (5.8).
    const fightSrc = readFileSync(new URL('../../server/worldboss/fight.js', import.meta.url), 'utf8');
    ok(/import\s*\{[^}]*\bbossCirclesAt\b[^}]*\}\s*from\s*'\.\.\/\.\.\/public\/wb\/shot-state\.js'/.test(fightSrc) && /\bbossCirclesAt\(/.test(fightSrc),
      'the fight splashes the circles shot-state places');
    eq(fightSrc.match(/\bHIT\s*\[|\.HIT\b|\bvolumes\s*\[[^\]]*\]\s*\[/g), null, 'and keeps no placement of its own: it never looks into the hit volumes');

    // makeIntercept: point i is timed t0 + i x 1000 / 115; the boss first,
    // then minions, then the roof gaps, each below its lower roof's edge.
    const contacts = [];
    let minionT = null;
    const ic = SS.makeIntercept({
      arenaId: 'skyline', script: fake, t0: 5000, onContact: (p, i, c) => contacts.push([p, i, c]),
      minions: (tMs) => { minionT = tMs; return [{ id: 'm7', x: 21000, y: 3000, r: 300 }]; },
    });
    asked.length = 0;
    eq(ic(24900, 2960, 230, 3), 'burst', 'the boss: burst');
    eq([asked[0], SS.pointTime(5000, 230), SS.pointTime(5000, 115)], [7000, 7000, 6000], 'asked at t0 + i x 1000 / 115');
    eq(ic(21000, 3290, 10, 0), 'burst', 'a minion: burst');
    eq(minionT, SS.pointTime(5000, 10), 'the minions asked at that point\'s time');
    eq(contacts, [[3, 230, { kind: 'boss', part: 'arm', weak: false }], [0, 10, { kind: 'minion', id: 'm7' }]], 'each contact told, with its projectile and point');
    const gap1 = Math.max(groundY01('skyline', x01Of(21060)), groundY01('skyline', x01Of(21300))) * WB_H;
    const gap2 = Math.max(groundY01('skyline', x01Of(23280)), groundY01('skyline', x01Of(23520))) * WB_H;
    eq([ic(21100, gap1 + 1, 1, 0), ic(21100, gap1, 1, 0), ic(21100, gap1 - 30, 1, 0)], ['vanish', null, null], 'the first gap: gone below the lower roof\'s edge, not at or above it');
    eq([ic(21060, gap1 + 500, 1, 0), ic(21300, gap1 + 500, 1, 0)], [null, null], 'a roof\'s own edge column is no gap');
    eq([ic(23400, gap2 + 1, 1, 0), ic(23400, gap2 - 1, 1, 0)], ['vanish', null], 'the second gap, its own edge');
    eq(contacts.length, 2, 'a vanish touches nothing');
    // The boss reaching down into a gap: a point on it there touched the boss.
    arm = { x01: (21100 - 18900) / WB_FW, y01: 4100 / WB_H };       // its circle now centred at (21,100, 4,300)
    eq(ic(21100, 4300, 1, 0), 'burst', 'on the boss inside a gap: a burst, not a vanish');
    arm = { x01: 0.5, y01: 0.5 };
    const lunarIc = SS.makeIntercept({ arenaId: 'lunar', script: fake, t0: 0, minions: () => [] });
    eq(lunarIc(21100, 5000, 1, 0), null, 'an arena with no gaps loses nothing');

    // wellsAt (ruling RL-8): the Black Sun pulls from its marker to its
    // impact, at the centre of its circle, and nothing else does.
    const bs = atkRec('b1', 'black_sun', 1000, 4000, [{ k: 'circle', x: 20000, r: 1600 }]);
    const well = (x, y) => ({ x, y, g: BLACK_SUN.g, r: BLACK_SUN.r });
    eq([SS.wellsAt([bs], 999), SS.wellsAt([bs], 4000)], [[], []], 'not before its marker, not from its impact');
    eq(SS.wellsAt([bs], 1000), [well(20000, groundY01('eclipse', x01Of(20000)) * WB_H)], 'from its marker: on the ground at its centre');
    eq(SS.wellsAt([bs], 3999).length, 1, 'until its impact');
    eq(SS.wellsAt([{ ...bs, cancel: 1 }], 2000), [], 'a cancelled Black Sun pulls nothing');
    eq(SS.wellsAt([bs, { ...bs, markers: [{ k: 'circle', x: 21000, y: 3000, r: 1600 }] }], 2000), [well(21000, 3000)], 'a second record with the same id replaces the first; a marker\'s own y is kept');
    eq(SS.wellsAt([atkRec('s1', 'sunfire_orbs', 1000, 2500, [{ k: 'circle', x: 20000, r: 700 }])], 2000), [], 'no other attack pulls');
    eq([SS.wellsAt([], 2000), SS.wellsAt(undefined, 2000)], [[], []], 'no records, no wells');
    // A shot fired during the pull flies with the well; one fired after it
    // does not.
    const W = fighting('eclipse', 3);
    const pull = { w: 'cannon', a: 450, p: 60, f: -1 };
    const free = flyFrom(W, ID(1), pull).proj[0];
    const sun = atkRec('bs1', 'black_sun', W.clock.now(), W.clock.now() + 3000, [{ k: 'circle', x: Math.round(free.x) + 1500, r: 1600 }]);
    W.fight.hooks.addRecord(sun);
    W.step(100);
    const bent = flyFrom(W, ID(1), pull, W.fight.rec.attacks, SS.wellsAt(W.fight.rec.attacks, W.clock.now()));
    ok(bent.proj[0].x !== free.x, 'the well bends the shell');
    eq(W.fire(ID(1), pull).ok, true, 'fired during the pull');
    W.step(2900);
    const late = flyFrom(W, ID(3), pull);
    eq(W.fire(ID(3), pull).ok, true, 'fired as the Black Sun bursts');
    eq(W.frames.map((e) => e.frame).filter((x) => x.op === 'shot').map((x) => x.ends), [bent.ends, late.ends], 'the first flew with the well, the second without');
    eq(SS.wellsAt(W.fight.rec.attacks, W.clock.now()), [], 'the pull is over');
  });

  // The placement of ruling C10-N13 1.5 and 1.6, case by case, worked out
  // here by hand: a sphere through its bone's frame, the ellipse it draws and
  // the chain of circles inside it, the visit order, the shortcut, the
  // faults, and the clip line of a sinking boss.
  t.case('placement: spheres through bone frames, the chain, the clip', () => {
    need();
    const CAM0 = { ox: 0, oy: 0, D: null, mn: null, kz: 1 };
    const one = (HIT) => ({ bossId: 'cratermaw', HIT: { cratermaw: HIT } });
    const poseOf = (bones, extra = {}) => ({ size: 'S', mega: false, key: 'k', clip: null, cam: CAM0, bones, ...extra });
    const circlesOf = (script, pose, near = null) => {
      const out = [];
      SS.placeSpheres(script, pose, 'test', (part, x, y, r) => { out.push([part, x, y, r]); return false; }, near);
      return out;
    };
    const rel = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
    const same = (got, want, what) => ok(got.length === want.length && got.every((c, i) => c[0] === want[i][0] && [1, 2, 3].every((j) => rel(c[j], want[i][j]))),
      `${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    const sphereAt = (m, w, sph, cam = CAM0) => circlesOf(one({ S: { body: { body_a: sph } } }), poseOf({ body_a: { m, w } }, { cam }));

    // Identity: the centre moved by m's last column and the camera's centre.
    same(sphereAt([1, 0, 0, 1000, 0, 1, 0, 2000, 0, 0, 1, 0], 1, [10, 20, 30, 50], { ...CAM0, ox: 100, oy: 200 }),
      [['body', WB_FX + 1110, 2220, 50]], 'identity');
    // A turn about y (z comes into X) at w 1.5: a circle, r x 1.5.
    const c4 = Math.cos(0.4), s4 = Math.sin(0.4);
    same(sphereAt([c4, 0, s4, 7, 0, 1, 0, -3, -s4, 0, c4, 0], 1.5, [40, -10, 25, 30]),
      [['body', WB_FX + 1.5 * (40 * c4 + 25 * s4 + 7), 1.5 * (-10 - 3), 45]], 'a rotation');
    // A squash to half height: an ellipse 40 by 20, a chain of 7 along x.
    const chain = (cx, cy, ux, uy) => [-30, -20, -10, 0, 10, 20, 30].map((t) => ['body', cx + t * ux, cy + t * uy, 20 * Math.sqrt(1 - (t * t) / 1200)]);
    same(sphereAt([1, 0, 0, 500, 0, 0.5, 0, 600, 0, 0, 1, 0], 1, [0, 0, 0, 40]), chain(WB_FX + 500, 600, 1, 0), 'a squash');
    // A plate (third column 0) seen at 60 degrees about y: 20 wide, 40 tall,
    // the chain along y.
    same(sphereAt([0.5, 0, 0, 500, 0, 1, 0, 600, -Math.sqrt(3) / 2, 0, 0, 0], 1, [0, 0, 0, 40]), chain(WB_FX + 500, 600, 0, 1), 'a plate at 60 degrees');
    // Off the axis in the camera's own perspective: w = D / (D - kz Z) =
    // 1000 / (1000 - 0.5 x 400) = 1.25, and the depth pulls the ellipse out
    // along (X, Y): J = [w I | v], v = (w^2 kz / D) (X, Y), so J J^T =
    // w^2 I + v v^T, its axes r sqrt(w^2 + |v|^2) along v and r w across it.
    const camP = { ox: 50, oy: -40, D: 1000, mn: 0.2, kz: 0.5 };
    const g = (1.25 * 1.25 * 0.5) / 1000, vx = g * 2000, vy = g * -1500, vl = Math.hypot(vx, vy);
    const pa = 20 * Math.sqrt(1.25 * 1.25 + vl * vl), pb = 20 * 1.25, pe = pa * pa - pb * pb, pL = pe / pa, pn = Math.min(9, 1 + 2 * Math.ceil((2 * pL) / pb));
    ok(pa > 1.05 * pb && pn === 7, `the case: a chain of 7 (aspect ${(pa / pb).toFixed(3)})`);
    const pcx = WB_FX + 50 + 1.25 * 2000, pcy = -40 + 1.25 * -1500;
    same(sphereAt([1, 0, 0, 2000, 0, 1, 0, -1500, 0, 0, 1, 400], null, [0, 0, 0, 20], camP),
      Array.from({ length: pn }, (_, i) => { const t = -pL + (2 * pL * i) / (pn - 1); return ['body', pcx + (t * vx) / vl, pcy + (t * vy) / vl, pb * Math.sqrt(1 - (t * t) / pe)]; }),
      'an off-axis point with per-point perspective');
    // Nearer than the camera's floor: w = 1 / mn = 5, and no depth term.
    same(sphereAt([1, 0, 0, 300, 0, 1, 0, -200, 0, 0, 1, 3000], null, [0, 0, 0, 20], camP), [['body', WB_FX + 50 + 1500, -40 - 1000, 100]], 'at the perspective floor');
    // b under 1: nothing.
    eq(sphereAt([0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, 1, 0], 1, [0, 0, 0, 50]), [], 'a sphere drawn under 1 unit across gives no circle');

    // The chain: every circle inside its ellipse, at each aspect, and the
    // circles cover at least 95% of the ellipse up to aspect 3.
    for (const A of [1, 1.05, 1.06, 1.14, 2, 3, 4, 8]) {
      const cs = sphereAt([A, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], 1, [0, 0, 0, 30]).map(([, x, y, r]) => [x - WB_FX, y, r]);
      const a = 30 * A, b = 30, e2 = a * a - b * b;
      let worst = -Infinity;
      for (const [cx, cy, r] of cs) {
        ok(Math.abs(cy) <= 1e-9 && Math.abs(cx) <= (a > b ? e2 / a : 0) + 1e-9 && r <= (e2 > 0 ? b * Math.sqrt(Math.max(0, 1 - (cx * cx) / e2)) : b) + 1e-9, `aspect ${A}: the circle at ${cx} is the largest the ellipse holds there, no larger`);
        for (let k = 0; k < 3600; k++) {
          const x = cx + r * Math.cos((k * Math.PI) / 1800), y = cy + r * Math.sin((k * Math.PI) / 1800);
          worst = Math.max(worst, (x * x) / (a * a) + (y * y) / (b * b));
        }
      }
      ok(cs.length > 0 && worst <= 1 + 1e-9, `aspect ${A}: every circle inside the ellipse (${cs.length} circles, the farthest point at ${worst})`);
      if (A <= 3) {
        let inE = 0, cov = 0;
        for (let x = -a; x <= a; x += b / 80) {
          for (let y = -b; y <= b; y += b / 80) {
            if ((x * x) / (a * a) + (y * y) / (b * b) > 1) continue;
            inE++;
            if (cs.some(([cx, cy, r]) => (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r)) cov++;
          }
        }
        ok(cov / inE >= 0.95, `aspect ${A}: the circles cover ${(100 * cov / inE).toFixed(2)}% of the ellipse`);
      }
    }

    // The visit order: part by part as the volumes list them, a part's bones
    // one after another, whatever order the pose lists its bones in; and a
    // point on two parts is on the first.
    const vo = one({ S: { body: { body_a: [0, 0, 0, 100], body_b: [1000, 0, 0, 100] }, arm: { arm_a: [2000, 0, 0, 100, 0, 0, 0, 100] } } });
    const id = [1, 0, 0, 0, 0, 1, 0, 3000, 0, 0, 1, 0];
    const voPose = poseOf({ arm_a: { m: id, w: 1 }, body_b: { m: id, w: 1 }, body_a: { m: id, w: 1 } });
    same(circlesOf(vo, voPose), [['body', WB_FX, 3000, 100], ['body', WB_FX + 1000, 3000, 100], ['arm', WB_FX + 2000, 3000, 100], ['arm', WB_FX, 3000, 100]], 'part by part, bones consecutive');
    const voScript = { ...vo, s: {}, poseAt: () => voPose, weakSpotAt: () => ({ x01: 0, y01: 0, r01: 0.001 }) };
    eq(SS.hitBoss(voScript, WB_FX + 10, 3000, 0), { part: 'body', weak: false }, 'on the body and the arm: the body, first in the volumes');

    // The form: 'mega' in the mega form whatever the size, else the size.
    const fo = one({ S: { body: { body_a: [0, 0, 0, 100] } }, mega: { body: { body_a: [500, 0, 0, 200] } } });
    same(circlesOf(fo, poseOf({ body_a: { m: id, w: 1 } }, { mega: true })), [['body', WB_FX + 500, 3000, 200]], 'a mega pose takes the mega form');
    same(circlesOf(fo, poseOf({ body_a: { m: id, w: 1 } })), [['body', WB_FX, 3000, 100]], 'a size S pose takes the S form');

    // Faults: each throws, naming the bone; a null frame is passed over.
    const fz = one({ S: { body: { body_a: [0, 0, 0, 100] }, arm: { arm_a: [0, 0, 0, 50] } } });
    const throws = (bones, cam, what, re) => {
      let e = null;
      try { circlesOf(fz, poseOf(bones, cam ? { cam } : {})); } catch (x) { e = x; }
      ok(e instanceof RangeError && re.test(e.message) && /cratermaw/.test(e.message), `${what} throws a RangeError naming it (${e && e.message})`);
    };
    const good = { m: id, w: 1 };
    throws({ body_a: good }, null, 'a missing frame', /arm_a/);
    throws({ body_a: good, arm_a: { m: id.slice(0, 11), w: 1 } }, null, 'a short m', /arm_a/);
    throws({ body_a: good, arm_a: { m: [NaN, ...id.slice(1)], w: 1 } }, null, 'a NaN in m', /arm_a/);
    throws({ body_a: good, arm_a: { m: id, w: 0 } }, null, 'w 0', /arm_a/);
    throws({ body_a: good, arm_a: { m: id, w: null } }, null, 'w null with no camera depth', /arm_a/);
    throws({ body_a: good, arm_a: { m: id, w: null } }, { ox: 0, oy: 0, D: 1000, mn: 1, kz: 1 }, 'w null with mn 1', /arm_a/);
    same(circlesOf(fz, poseOf({ body_a: good, arm_a: null })), [['body', WB_FX, 3000, 100]], 'a null frame is passed over');
    let missingForm = null;
    try { circlesOf(fz, poseOf({ body_a: good, arm_a: good }, { size: 'L' })); } catch (x) { missingForm = x; }
    ok(missingForm instanceof RangeError && /form L/.test(missingForm.message), 'a missing form throws, naming it');

    // The shortcut (A2): a bone, then a sphere, is passed over only when no
    // circle of it could hold the point, so hitBoss answers as the full
    // placement does, over 100,000 points around a boss of turned, squashed,
    // plate and perspective bones.
    const rnd = (() => { let a = 7; return () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; }; })();
    const turn = (ax, ay, az) => {
      const [ca, sa, cb, sb, cc, sc] = [Math.cos(ax), Math.sin(ax), Math.cos(ay), Math.sin(ay), Math.cos(az), Math.sin(az)];
      return [cb * cc, -cb * sc, sb, ca * sc + sa * sb * cc, ca * cc - sa * sb * sc, -sa * cb, sa * sc - ca * sb * cc, sa * cc + ca * sb * sc, ca * cb];
    };
    const fr = (R, t, sx = 1) => [R[0] * sx, R[1], R[2], t[0], R[3] * sx, R[4], R[5], t[1], R[6] * sx, R[7], R[8], t[2]];
    const spheres = (n, span) => Array.from({ length: n }, () => [Math.round((rnd() - 0.5) * span), Math.round((rnd() - 0.5) * span), Math.round((rnd() - 0.5) * span * 0.6), 20 + Math.floor(rnd() * 160)]).flat();
    const fuzzHIT = { cratermaw: { S: { body: { body_a: spheres(30, 1600), body_b: spheres(12, 900) }, arm: { arm_a: spheres(10, 700), arm_b: spheres(8, 500) } } } };
    const fuzzPose = {
      hidden: false, size: 'S', mega: false, key: 'k', clip: null,
      cam: { ox: 6000, oy: 3300, D: 1100, mn: 0.22, kz: 0.06 },
      bones: {
        body_a: { m: fr(turn(0.3, 0.9, 0.2), [0, 0, 800]), w: null },
        body_b: { m: fr(turn(1.2, 0.1, -0.4), [500, -400, 9000], 0.4), w: null },
        arm_a: { m: fr([0.5, 0, 0, 0, 1, 0, -Math.sqrt(3) / 2, 0, 0], [-700, -300, 0]), w: 1.1 },
        arm_b: { m: fr(turn(-0.5, 2.2, 0.7), [900, 200, -3000]), w: null },
      },
    };
    const fuzz = { bossId: 'cratermaw', s: {}, poseAt: () => fuzzPose, weakSpotAt: () => ({ x01: 0, y01: 0, r01: 0.0001 }), HIT: fuzzHIT };
    const all = SS.bossCirclesAt(fuzz, 0);
    const x0 = Math.min(...all.map((c) => c.x - c.r)), x1 = Math.max(...all.map((c) => c.x + c.r));
    const y0 = Math.min(...all.map((c) => c.y - c.r)), y1 = Math.max(...all.map((c) => c.y + c.r));
    let onIt = 0, wrong = 0;
    for (let k = 0; k < 100000; k++) {
      const x = x0 - 300 + rnd() * (x1 - x0 + 600), y = y0 - 300 + rnd() * (y1 - y0 + 600);
      const inside = all.find((c) => (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r);
      const hb = SS.hitBoss(fuzz, x, y, 0);
      if (hb) onIt++;
      if ((inside ? inside.part : null) !== (hb ? hb.part : null)) wrong++;
    }
    ok(onIt > 10000 && onIt < 90000, `the fuzz crosses the boss (${onIt} of 100,000 points on it, ${all.length} circles)`);
    eq(wrong, 0, 'the shortcut answers as the full placement over 100,000 points');
    let asked = 0;
    SS.placeSpheres(fuzz, fuzzPose, 'test', () => { asked++; return false; }, { x: x1 + 5000, y: y1 + 5000 });
    eq(asked, 0, 'a point far off the boss asks about no circle');

    // The reach bounds (ruling C10-N19 (2)): a point outside the whole bound
    // asks for no frame, a part whose bound the point is outside is passed
    // over before its frames are asked for, the answers do not change, and a
    // missing bound, joint or body point throws. The poses build their frames
    // part by part (pose.boneFrames), here logging each part asked for.
    const lazy = (pose, table, log) => ({ ...pose, boneFrames: (part) => { log.push(part); return Object.fromEntries(Object.keys(table[part]).map((b) => [b, pose.bones[b]])); } });
    const reachTo = (cs, x, y) => Math.ceil(Math.max(...cs.map((c) => Math.sqrt((c.x - x) * (c.x - x) + (c.y - y) * (c.y - y)) + c.r))) + 1;
    const mid = (p) => { const cs = all.filter((c) => c.part === p); return { x: cs.reduce((s, c) => s + c.x, 0) / cs.length, y: cs.reduce((s, c) => s + c.y, 0) / cs.length }; };
    const jB = mid('body'), jA = mid('arm');
    const at01 = (j) => ({ x01: (j.x - WB_FX) / WB_FW, y01: j.y / WB_H });
    const fuzzReach = { S: { all: reachTo(all, jB.x, jB.y), body: reachTo(all.filter((c) => c.part === 'body'), jB.x, jB.y), arm: reachTo(all.filter((c) => c.part === 'arm'), jA.x, jA.y) } };
    let built = [];
    const fuzzR = { ...fuzz, HIT: { cratermaw: { ...fuzzHIT.cratermaw, reach: fuzzReach } }, poseAt: () => lazy({ ...fuzzPose, ...at01(jB), parts: { body: at01(jB), arm: at01(jA) } }, fuzzHIT.cratermaw.S, built) };
    let rWrong = 0, rNone = 0, rOne = 0;
    for (let k = 0; k < 100000; k++) {
      const x = x0 - 300 + rnd() * (x1 - x0 + 600), y = y0 - 300 + rnd() * (y1 - y0 + 600);
      const inside = all.find((c) => (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r);
      built = [];
      const hb = SS.hitBoss(fuzzR, x, y, 0);
      if ((inside ? inside.part : null) !== (hb ? hb.part : null)) rWrong++;
      if (built.length === 0) rNone++;
      else if (!hb && built.length === 1) rOne++;
    }
    ok(rNone > 1000 && rOne > 1000, `the reach bounds pass over the whole boss (${rNone} points) and over a part (${rOne} missing points built one part)`);
    eq(rWrong, 0, 'with the reach bounds, the answers of the full placement over 100,000 points');
    const two = { S: { body: { body_a: [0, 0, 0, 100] }, arm: { arm_a: [5000, 0, 0, 100] } } };
    const twoAt = { x01: 0, y01: 3000 / WB_H }, twoJ = { body: twoAt, arm: { x01: 5000 / WB_FW, y01: 3000 / WB_H } };
    const twoReach = { S: { all: 5101, body: 101, arm: 101 } };
    const twoOf = (reach, extra, log) => ({
      bossId: 'cratermaw', s: {}, weakSpotAt: () => ({ x01: -9, y01: -9, r01: 0.0001 }),
      HIT: { cratermaw: reach ? { ...two, reach } : two },
      poseAt: () => lazy({ ...poseOf({ body_a: { m: id, w: 1 }, arm_a: { m: id, w: 1 } }), ...twoAt, parts: twoJ, ...extra }, two.S, log),
    });
    let log = [];
    eq(SS.hitBoss(twoOf(twoReach, {}, log), WB_FX + 5000, 3000, 0), { part: 'arm', weak: false }, 'a point on the arm alone: the arm');
    eq(log, ['arm'], 'a point outside the body\'s bound builds the arm\'s frames alone');
    log = [];
    eq(SS.hitBoss(twoOf(twoReach, {}, log), WB_FX + 20000, 3000, 0), null, 'a point outside the whole bound: nothing');
    eq(log, [], 'a point outside the whole bound builds no frame');
    log = [];
    eq(SS.hitBoss(twoOf(null, {}, log), WB_FX + 5000, 3000, 0), { part: 'arm', weak: false }, 'volumes with no reach: the same answer');
    eq(log, ['body', 'arm'], 'volumes with no reach build every part they reach the point through');
    log = [];
    eq(SS.bossCirclesAt(twoOf(twoReach, {}, log), 0).map((c) => c.part), ['body', 'arm'], 'the full placement takes every part, the bounds unused');
    const throwsR = (script, re, what) => {
      let e = null;
      try { SS.hitBoss(script, WB_FX + 5000, 3000, 0); } catch (x) { e = x; }
      ok(e instanceof RangeError && re.test(e.message) && /cratermaw/.test(e.message), `${what} throws a RangeError naming it (${e && e.message})`);
    };
    throwsR(twoOf({ mega: twoReach.S }, {}, []), /no reach bound for form S/, 'a reach with no bound for the form');
    throwsR(twoOf({ S: { all: 5101, body: 101 } }, {}, []), /part arm has no joint or no reach bound/, 'a part with no reach bound');
    throwsR(twoOf(twoReach, { parts: { body: twoAt } }, []), /part arm has no joint or no reach bound/, 'a part with no joint');
    throwsR(twoOf(twoReach, { x01: NaN }, []), /no body point/, 'a pose with no body point');

    // The clip (1.6): a sinking boss is hit only above its line, the weak
    // spot included, and its circles wholly under the line are left out, the
    // rest carrying the line.
    const clipY = 0.5 * WB_H;
    const cl = {
      bossId: 'cratermaw', s: {},
      poseAt: () => poseOf({ body_a: { m: [1, 0, 0, 0, 0, 1, 0, clipY, 0, 0, 1, 0], w: 1 } }, { clip: 0.5 }),
      weakSpotAt: () => ({ x01: 0.1, y01: (clipY + 20) / WB_H, r01: 100 / WB_H }),
      HIT: { cratermaw: { S: { body: { body_a: [0, -50, 0, 200, 3000, 300, 0, 300, 4000, 100, 0, 250] } } } },
    };
    eq(SS.hitBoss(cl, WB_FX, clipY - 10, 0), { part: 'body', weak: false }, 'above the line: a hit');
    eq(SS.hitBoss(cl, WB_FX, clipY + 10, 0), null, 'under the line, inside the circle: nothing');
    eq(SS.hitBoss(cl, WB_FX + 1200, clipY + 30, 0), null, 'under the line, inside the weak circle: nothing');
    eq(SS.hitBoss(cl, WB_FX + 1200, clipY - 30, 0), { part: null, weak: true }, 'the weak circle above the line: a weak hit');
    eq(SS.bossCirclesAt(cl, 0), [{ part: 'body', x: WB_FX, y: clipY - 50, r: 200, clipY }, { part: 'body', x: WB_FX + 4000, y: clipY + 100, r: 250, clipY }],
      'the circle sunk wholly under the line (its top on it) is left out; the rest carry the line');
  });
}
