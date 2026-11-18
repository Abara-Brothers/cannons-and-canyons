// wb_fight section: damage (Plan S task S7; spec 4.1, 4.6, 4.7, 5.7, 5.8; the
// plan's R16 and R18, and its Review Focus 1 and 2).
//
// When a World Boss shell arrives, the fight settles it: a direct hit on the
// boss does its weapon's damage, twice that on the weak spot, and a further
// +25% in a volley; anything else that lands near the boss splashes it by the
// game's own falloff, never weak; player fire and gas bite it while they
// burn under it. Each hit removes its part of the health bar, credited to
// the player who fired, and the projectile whose arrival takes the last
// health is the final blow; every shell still in flight after that, or after
// the clock runs out, fizzles. These cases hold the fight
// (server/worldboss/fight.js) and server/worldboss/score.js to that.
//
// The boss is the test stub's (test/fixtures/wb-script-stub.mjs): a disc of
// radius 1,000 standing over the middle of the Lunar Rim, with a small weak
// circle deep inside it. A shell that comes down on the disc touches its edge
// long before the weak circle, so where a case needs weak hits it exposes the
// weak spot over the whole body for a while, as Totality or Cratermaw's open
// core do (R16: exposure is the weak circle's radius in the boss script;
// there is no other gate). Every expected end, arrival and contact below is
// worked out by flying the same shot here, through shotState and
// simulateShot with the same boss, as every client does; each case first
// checks the property it relies on (this shot touches the boss, that one
// lands about 300 from its edge), so a shot that stops doing its job fails
// with that message rather than passing for the wrong reason.
//
// The case labels and their count (12) are the plan's; later tasks count on
// the running total (pre-flight W01: 58 after this section), so the edges of
// each rule are checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { makeClock } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { simulateShot, WEAPON_BY_ID, FIRE_TICK } from '../../public/game-core.js';
import { baseTerrain } from '../../public/wb/arena-ground.js';
import { BOSSES, WB_H, WB_FX, WB_FW, TANK_HP, REPLAY_MS, FINALE_MS, ESCAPE_MS, CLOCK_MS } from '../../public/wb/wb-const.js';
import { shotState, hitBoss } from '../../public/wb/shot-state.js';
// The same module as a namespace, for the export a case checks by name
// (bossCirclesAt): without it, that case fails on its own line.
import * as SS from '../../public/wb/shot-state.js';

// score.js is loaded inside the cases, so that before it exists the other
// sections still run and each case here fails on its own line.
const SCORE = new URL('../../server/worldboss/score.js', import.meta.url);
const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));

const ARENA = 'lunar';
const BOSS = Object.keys(BOSSES).find((b) => BOSSES[b].arena === ARENA);
// The bar a Level 1 boss starts with: base(1) = H x 1 x s(1), the crowd it
// follows before anyone has fired being one player (spec 4.2).
const START_MAX = TUNING.H[0] * TUNING.s[0][TUNING.sNodes.indexOf(1)];
const REACH = 1.56;                          // game-core's splash reach, spec 4.1
const tenth = (v) => Math.round(v * 10) / 10;

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

// The shots the cases use, each from the lane its player sits in (joins
// fill left lane 1 (22,740), right lane 1 (27,060), left lane 2 (21,840),
// right lane 2 (27,960), in that order). Times are flight times on the
// untouched Lunar Rim with the stub boss standing still.
const CROWN_L = { w: 'cannon', a: 800, p: 30, f: 1 };     // left lane 1: onto the boss's crown, 1,748 ms
const CROWN_R = { w: 'cannon', a: 800, p: 30, f: -1 };    // right lane 1: onto the crown, 1,757 ms
const CROWN_L2 = { w: 'cannon', a: 800, p: 30, f: 1 };    // left lane 2: onto its left flank, 1,887 ms
const CROWN_R2 = { w: 'cannon', a: 800, p: 30, f: -1 };   // right lane 2: onto its right flank, 1,896 ms
const LOB_L = { w: 'cannon', a: 890, p: 92, f: 1 };       // left lane 1: a high lob onto the boss, 6,504 ms
const LOB_R = { w: 'cannon', a: 890, p: 92, f: -1 };      // right lane 1: the same, 6,504 ms
const FAST_R = { w: 'cannon', a: 190, p: 99, f: -1 };     // right lane 1: flat and fast into its lower body, 52 ms
const NEAR_L = { w: 'cannon', a: 280, p: 12, f: 1 };      // left lane 1: onto the ground about 300 from its edge
const OVER_L2 = { w: 'cannon', a: 750, p: 35, f: 1 };     // left lane 2: over the boss onto the ground beyond it
const ROCKETS = { w: 'volley', a: 110, p: 80, f: 1 };     // left lane 1: a Rocket Volley, four rockets into the boss
const NAPALM_L = { w: 'napalm', a: 100, p: 12, f: 1 };    // left lane 1: bomblets along the ground up to the boss's foot
const GAS_L2 = { w: 'gas', a: 450, p: 14, f: 1 };         // left lane 2: a gas cloud on the ground left of the boss
const GAS_R = { w: 'gas', a: 100, p: 9, f: -1 };          // right lane 1: a gas cloud on the ground right of the boss

// The stub boss script, its weak spot exposed over the whole body while
// exposed(t) holds: the weak circle grows to the disc itself, so every
// direct hit then is a weak hit.
function scriptWith(exposed) {
  return Object.freeze({
    ...STUB,
    weakSpotAt(s, tMs) {
      if (!exposed || !exposed(tMs)) return STUB.weakSpotAt(s, tMs);
      const p = STUB.poseAt(s, tMs);
      return { x01: p.x01, y01: p.y01, r01: p.r01, exposed: true };
    },
  });
}

// One Level 1 arena on the Lunar Rim, past its entrance, with n players
// seated (racks[k] gives player k a rack other than the default), on the
// given boss script and hit volumes. Every frame the fight sends is kept in
// order with `at`, the time the clock had been moved to when the fight sent
// it; a case that reads `at` moves the clock to each moment it looks at.
function arena({ n = 3, racks = {}, exposed = null, script = null, volumes = STUB.HIT } = {}) {
  const clock = makeClock();
  const frames = [];
  const sc = script || scriptWith(exposed);
  const fight = createFight({
    level: BOSSES[BOSS].level, idx: 1, seed: 1, openAt: clock.now(), tuning: TUNING, script: sc, volumes,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }),
  });
  // These cases are about damage, not the crowd: the bar is held at base(1)
  // (setMax with the maximum it has holds the crowd, and sends nothing), so
  // a second player's first fire does not grow the boss under them (S8; the
  // crowd's own cases are in fight-crowd.mjs).
  fight.hooks.setMax(fight.boss.max);
  // Nor about the boss's attacks: it holds them, so no tank is hurt but by
  // what a case does (S9; the attacks' own cases are in fight-attacks.mjs).
  fight.hooks.holdAttacks();
  const A = {
    fight, clock, frames, script: sc, volumes,
    join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: racks[k] || ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    fire(k, shot) { return fight.fire(ID(k), shot, clock.now()); },
    // Moves the clock to T (never back) and brings the fight up to it.
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    h(k) { return (fight.seatOf(ID(k)) || fight.left.find((l) => l.id === ID(k))).h; },
    totals(k) { return (fight.seatOf(ID(k)) || fight.left.find((l) => l.id === ID(k))).totals; },
    // Every player keeps playing: a drive frame resets the 180 s idle.
    keep() { for (let k = 1; k <= n; k++) fight.drive(ID(k), 0, clock.now()); },
  };
  for (let k = 1; k <= n; k++) A.join(k);
  A.step(3000);
  return A;
}

// The boss as every client builds it: the arena's script with the fight's
// attack records, read through the shot test (shot-state.js).
function viewOf(A) {
  const s = A.script.createScript({ bossId: BOSS, seed: 1, openAt: 0 });
  for (const a of A.fight.rec.attacks) A.script.applyRecord(s, { kind: 'atk', a });
  return { bossId: BOSS, s, poseAt: A.script.poseAt, weakSpotAt: A.script.weakSpotAt, HIT: A.volumes };
}

// Player k's shot flown now, as the fight flies it: from their tank as it
// stands, over the arena's ground as it is, through the boss as its records
// have it. Each projectile with its end, blast, contact and arrival.
function fly(A, k, shot, t0 = A.clock.now()) {
  const s = A.fight.seatOf(ID(k));
  const contacts = [];
  const st = shotState({
    arenaId: ARENA, terrain: Int16Array.from(A.fight.terrain), guard: baseTerrain(ARENA).guard, script: viewOf(A),
    minions: () => [], firer: { x: s.x, y: s.y, facing: shot.f }, t0, onContact: (p, i, c) => { contacts[p] = c; },
  });
  const res = simulateShot(st, { by: 0, weapon: shot.w, angle: shot.a / 10, power: shot.p, dir: shot.f });
  return res.projectiles.map((q, k2) => ({
    k: k2, x: q.path[q.endIndex][0], y: q.path[q.endIndex][1], end: q.end, endIndex: q.endIndex, blast: q.blast, det: q.det,
    contact: contacts[k2] || null, at: t0 + Math.round((((q.delay || 0) + q.endIndex) * 1000) / 115),
  }));
}
const flight = (A, k, shot) => fly(A, k, shot)[0].at - A.clock.now();

// The stub's disc in world units at tMs, worked out here from the pose.
function disc(A, tMs) {
  const p = A.script.poseAt(A.script.createScript({ bossId: BOSS, seed: 1, openAt: 0 }), tMs);
  return { x: WB_FX + p.x01 * WB_FW, y: p.y01 * WB_H, r: p.r01 * WB_H };
}
// The game's splash rule (4.1), written out here on its own: distance to the
// nearest circle's edge, falloff to nothing at the reach.
function splashWant(x, y, blast, circles) {
  const R = blast.r * REACH;
  let d = Infinity;
  for (const c of circles) d = Math.min(d, Math.max(0, Math.hypot(x - c.x, y - c.y) - c.r));
  return { d, dmg: d > R ? 0 : blast.dmg * (1 - Math.pow(d / R, 1.5)) };
}

const impactsOf = (A, id) => A.of('impact').filter((e) => e.frame.id === id).map((e) => e.frame);

export async function run(t) {
  const { ok, eq, near } = t;
  let SC = null, missing = null;
  try { SC = await import(SCORE.href); } catch (e) { missing = e; }
  const need = () => { if (!SC) throw missing; };

  t.case('weak spot doubles a direct hit', () => {
    // The weak spot is exposed over the whole body until 12 s into the
    // fight, then shrinks back to the stub's small circle.
    const A0 = makeClock().now() + 3000;
    const A = arena({ n: 3, exposed: (tMs) => tMs < A0 + 12000 });
    eq(A.fight.boss, { max: START_MAX, hp: START_MAX }, `the bar starts full at base(1) = ${START_MAX}`);
    const w1 = fly(A, 1, CROWN_L)[0];
    ok(w1.contact && w1.contact.kind === 'boss' && w1.contact.weak === true && w1.at < A0 + 12000, 'the cannon shell touches the boss while the weak spot covers it');
    eq(A.fire(1, CROWN_L).ok, true, 'fired');
    A.to(w1.at - 1);
    eq(A.of('impact').length, 0, 'nothing before it arrives');
    A.to(w1.at);
    eq(impactsOf(A, 1), [{
      type: 'wb', op: 'impact', id: 1, k: 0, by: A.h(1), dmg: 50, weak: true, volley: null,
      hp: START_MAX - 50, max: START_MAX, crater: null, burst: [w1.x, w1.y, w1.det.r], minion: null,
    }], 'a weak direct hit: the Cannon\'s 25, doubled, the bar down by it');
    // The Heavy Mortar's 46 doubles the same way: x2 is of the weapon's own
    // damage, not a fixed amount.
    const w3 = fly(A, 3, { ...CROWN_L2, w: 'mortar' })[0];
    ok(w3.contact && w3.contact.weak === true && w3.at < A0 + 12000, 'the mortar touches the exposed weak spot');
    eq(A.fire(3, { ...CROWN_L2, w: 'mortar' }).ok, true, 'the mortar fired');
    A.to(w3.at);
    eq(impactsOf(A, 2).map((f) => [f.dmg, f.weak, f.hp]), [[92, true, START_MAX - 142]], 'the Heavy Mortar\'s 46, doubled');
    // After the exposure the same Cannon shot from the other side touches
    // the body only.
    A.to(A0 + 12000);
    const b2 = fly(A, 2, CROWN_R)[0];
    ok(b2.contact && b2.contact.kind === 'boss' && b2.contact.weak === false, 'with the weak spot small again, it touches the body');
    eq(A.fire(2, CROWN_R).ok, true, 'fired');
    A.to(b2.at);
    eq(impactsOf(A, 3).map((f) => [f.by, f.dmg, f.weak, f.volley, f.hp, f.max]), [[A.h(2), 25, false, null, START_MAX - 167, START_MAX]], 'a body hit: the Cannon\'s 25');
    const one = A.totals(1), two = A.totals(2), three = A.totals(3);
    eq([one.damage, one.hits, one.weak, two.damage, two.hits, two.weak, three.damage, three.weak], [50, 1, 1, 25, 1, 0, 92, 1], 'each credited to the player who fired, weak hits counted');
    near(one.parts, 50 / START_MAX, 1e-15, 'a hit\'s part of the bar is its damage over the maximum');
    eq(A.fight.tally, { volleys: 0, minions: 0, weak: 2 }, 'the arena counts its weak hits');
  });

  t.case('splash never gets the weak multiplier', () => {
    need();
    // The weak spot is exposed over the whole body all fight, so a splash
    // that took the multiplier would show it.
    const A = arena({ n: 3, exposed: () => true });
    const g = fly(A, 1, NEAR_L)[0];
    const at = g.at;
    const want = splashWant(g.x, g.y, g.blast, [disc(A, at)]);
    ok(g.end === 'ground' && !g.contact && Math.abs(want.d - 300) < 30, `the shell lands on the ground about 300 from the boss's edge (${want.d.toFixed(1)})`);
    eq([g.blast.dmg, g.blast.r * REACH], [25, 1170], 'the Cannon\'s splash: 25, reaching 750 x 1.56');
    near(want.dmg, 25 * (1 - Math.pow(want.d / 1170, 1.5)), 1e-12, 'the rule as the spec writes it');
    eq(A.fire(1, NEAR_L).ok, true, 'fired');
    A.to(at);
    const dmg = tenth(want.dmg);
    ok(dmg > 15 && dmg < 25, `the splash is most of a hit (${dmg})`);
    eq(impactsOf(A, 1).map((f) => [f.dmg, f.weak, f.volley, f.hp, f.burst, f.crater && f.crater[0]]), [[dmg, false, null, START_MAX - dmg, null, g.x]],
      'the splash, rounded to a tenth as settled, never weak, and the shell still digs its crater');
    eq([A.totals(1).damage, A.totals(1).hits, A.totals(1).weak], [dmg, 1, 0], 'a splash hit is a hit, never a weak one');
    // A shell landing beyond the reach does nothing to the boss.
    const far = fly(A, 3, OVER_L2)[0];
    const farWant = splashWant(far.x, far.y, far.blast, [disc(A, far.at)]);
    ok(far.end === 'ground' && !far.contact && farWant.d > 1170, `the far shell lands beyond the reach (${farWant.d.toFixed(1)})`);
    eq(A.fire(3, OVER_L2).ok, true, 'fired');
    A.to(far.at);
    eq(impactsOf(A, 2).map((f) => [f.dmg, f.weak, f.hp]), [[0, false, START_MAX - dmg]], 'nothing past the reach');
    eq([A.totals(3).damage, A.totals(3).hits], [0, 0], 'and no hit');
    // A burrowed boss has no circles to splash: an Undermine hides it, and
    // the same ground shot lands beside where it stood for nothing.
    A.to(A.fight.seatOf(ID(1)).lastFireAt + 5000);
    const U0 = A.clock.now();
    A.fight.hooks.addRecord({ id: 'um1', weapon: 'undermine', t0: U0, markerAt: U0, impactAt: U0 + 4000, markers: [{ k: 'circle', x: 24900, r: 700 }], seed: 1, targets: [], show: true });
    const hid = fly(A, 1, NEAR_L)[0];
    const hidWant = splashWant(hid.x, hid.y, hid.blast, [disc(A, hid.at)]);
    ok(hid.end === 'ground' && hid.at < U0 + 4000 && hidWant.d < 1170, 'it lands within the reach of where the boss stands, while it is below ground');
    eq(A.fire(1, NEAR_L).ok, true, 'fired');
    A.to(hid.at);
    eq(impactsOf(A, 3).map((f) => [f.dmg, f.hp]), [[0, START_MAX - dmg]], 'no splash on a burrowed boss');

    // The splash is measured to the boss's hit circles as the boss script
    // places them at the arrival, each bone's spheres moved by the bone's
    // frame (m turns and moves it, w scales it; ruling C10-N13 1.5), as the
    // shot test (hitBoss) places them. Here the body is three spheres on a
    // bone turned half a radian and grown by a quarter; the nearest to the
    // landing point is a small one off the bone's origin, so a splash
    // measured without the turn, the scale or the offset would miss it.
    const ROT = 0.5, SCALE = 1.25, BODY = [0, 0, 0, 600, -44.2, 753.4, 0, 150, 600, -300, 0, 250];
    const cos = Math.cos(ROT), sin = Math.sin(ROT);
    const tilted = Object.freeze({
      ...STUB,
      poseAt(s, tMs) {
        const p = STUB.poseAt(s, tMs);
        const m = [cos, -sin, 0, (p.x01 * WB_FW) / SCALE, sin, cos, 0, (p.y01 * WB_H) / SCALE, 0, 0, 1, 0];
        return { ...p, key: 'tilt', bones: { body: { m, w: SCALE } } };
      },
    });
    const VOL = { [BOSS]: { S: { body: { body: BODY } } } };
    const T = arena({ n: 1, script: tilted, volumes: VOL });
    const o = disc(T, T.clock.now());
    const circles = [];
    for (let i = 0; i < BODY.length; i += 4) {
      circles.push({ x: o.x + SCALE * (BODY[i] * cos - BODY[i + 1] * sin), y: o.y + SCALE * (BODY[i] * sin + BODY[i + 1] * cos), r: SCALE * BODY[i + 3] });
    }
    const view = viewOf(T);
    ok(circles.every((c) => { const hb = hitBoss(view, c.x, c.y, T.clock.now()); return hb && hb.part === 'body'; }), 'every circle worked out here is on the boss as the shot test sees it');
    ok(!hitBoss(view, circles[1].x, circles[1].y - circles[1].r - 2, T.clock.now()), 'and just past the small circle\'s edge is not');
    // They are the circles the fight splashes: the fight takes the boss's
    // circles from shot-state (bossCirclesAt), which places them with the
    // shot test's own code, and keeps no placement of its own.
    const listed = SS.bossCirclesAt(view, T.clock.now());
    eq(listed.map((c) => c.part), ['body', 'body', 'body'], 'shot-state lists the three circles of the turned body');
    const off = Math.max(...listed.map((c, i) => Math.max(Math.abs(c.x - circles[i].x), Math.abs(c.y - circles[i].y), Math.abs(c.r - circles[i].r))));
    ok(off < 1e-9, `and they are the circles worked out here (off by ${off})`);
    const tg = fly(T, 1, NEAR_L)[0];
    const tw = splashWant(tg.x, tg.y, tg.blast, circles);
    const nearest = circles.map((c) => Math.hypot(tg.x - c.x, tg.y - c.y) - c.r);
    ok(tg.end === 'ground' && !tg.contact && tw.d < 1170 && nearest[1] < nearest[0] - 100 && nearest[1] < nearest[2], `the shell lands nearest the small turned circle (${nearest.map((d) => d.toFixed(0)).join(', ')})`);
    eq(T.fire(1, NEAR_L).ok, true, 'fired at the turned boss');
    T.to(tg.at);
    eq(impactsOf(T, 1).map((f) => [f.dmg, f.weak]), [[tenth(tw.dmg), false]], 'the splash on the nearest turned, scaled circle');
  });

  // A sinking Cratermaw is drawn cut at a flat line (pose.clip), and its
  // circles carry that line (clipY, from shot-state's bossCirclesAt): the
  // splash is measured to what of each disc shows above it (ruling C10-N13
  // 1.6). y grows downward, so "above" is y <= clipY.
  t.case('splash to a sinking boss: what shows above its line', () => {
    need();
    const R = 1000, dmg = 40, rule = (d) => dmg * (1 - Math.pow(d / R, 1.5));
    const c = { x: 0, y: 0, r: 100 }, cut = { ...c, clipY: 40 }, h = Math.sqrt(100 * 100 - 40 * 40);
    near(SC.splashToCircles(300, 0, R, dmg, [{ ...c, clipY: null }]), rule(200), 1e-12, 'clipY null: the whole disc, as before');
    near(SC.splashToCircles(300, 0, R, dmg, [c]), rule(200), 1e-12, 'no clipY (a minion\'s circle): the whole disc');
    eq(SC.splashToCircles(10, -20, R, dmg, [cut]), dmg, 'above the line, inside the disc: the full splash');
    near(SC.splashToCircles(10, 70, R, dmg, [cut]), rule(30), 1e-12, 'under the line, inside the disc: the distance to the chord');
    near(SC.splashToCircles(200, 90, R, dmg, [cut]), rule(Math.hypot(200 - h, 50)), 1e-12, 'under the line, beside the disc: the distance to the chord\'s end');
    near(SC.splashToCircles(0, 400, R, dmg, [cut]), rule(360), 1e-12, 'straight under the disc: the distance up to the chord');
    near(SC.splashToCircles(300, -50, R, dmg, [cut]), rule(Math.hypot(300, -50) - 100), 1e-12, 'beside the disc, above the line: the distance to the disc');
    near(SC.splashToCircles(0, 400, R, dmg, [cut, { x: 0, y: 600, r: 150 }]), rule(50), 1e-12, 'a minion\'s circle beside it is whole');
    let threw = null;
    try { SC.splashToCircles(0, 0, R, dmg, [{ ...c, clipY: NaN }]); } catch (e) { threw = e; }
    ok(threw instanceof RangeError, 'a clipY that is not a number or null throws');
  });

  t.case('volley: 3 distinct within 1 s, +25% each', () => {
    need();
    // The tracker alone: three players' weak hits at 0, 400 and 900 ms.
    const v = SC.createVolleys();
    eq([v.add({ h: 'AA', at: 0, dmg: 50 }), v.add({ h: 'BB', at: 400, dmg: 50 })], [null, null], 'two players are no volley');
    eq(v.add({ h: 'CC', at: 900, dmg: 50 }), { id: 1, bonus: [{ h: 'AA', dmg: 12.5 }, { h: 'BB', dmg: 12.5 }], players: ['AA', 'BB', 'CC'], added: ['AA', 'BB', 'CC'] },
      'the third makes a volley: +25% to each earlier hit, and the third\'s own is the caller\'s');
    // The second is by arrival, both ends included.
    const e = SC.createVolleys();
    e.add({ h: 'AA', at: 0, dmg: 50 }); e.add({ h: 'BB', at: 500, dmg: 50 });
    ok(e.add({ h: 'CC', at: 1000, dmg: 50 }) !== null, 'a hit exactly 1 s before is in the window');
    const x = SC.createVolleys();
    x.add({ h: 'AA', at: 0, dmg: 50 }); x.add({ h: 'BB', at: 500, dmg: 50 });
    eq(x.add({ h: 'CC', at: 1001, dmg: 50 }), null, 'a hit 1,001 ms before is not');

    // In the fight: the weak spot exposed all fight; three players' weak hits
    // arrive at T, T + 400 and T + 900.
    const A = arena({ n: 3, exposed: () => true });
    const plan = [[1, CROWN_L, 0], [2, CROWN_R, 400], [3, CROWN_L2, 900]];
    const T = A.clock.now() + 3000;
    const fires = plan.map(([k, shot, off]) => ({ k, shot, at: T + off, fireAt: T + off - flight(A, k, shot) })).sort((p, q) => p.fireAt - q.fireAt);
    for (const f of fires) {
      A.to(f.fireAt);
      const q = fly(A, f.k, f.shot)[0];
      ok(q.contact && q.contact.weak === true && q.at === f.at, `player ${f.k}'s shell reaches the weak spot at T + ${f.at - T}`);
      eq(A.fire(f.k, f.shot).ok, true, `player ${f.k} fired`);
    }
    const id = (k) => fires.findIndex((f) => f.k === k) + 1;
    A.to(T + 899);
    eq([impactsOf(A, id(1)), impactsOf(A, id(2))].map((l) => l.map((f) => [f.dmg, f.weak, f.volley])), [[[50, true, null]], [[50, true, null]]], 'the first two are plain weak hits');
    eq(A.of('volley').length, 0, 'no volley yet');
    A.to(T + 900);
    const hs = [A.h(1), A.h(2), A.h(3)];
    eq(impactsOf(A, id(3)).map((f) => [f.by, f.dmg, f.weak, f.volley, f.hp]), [[A.h(3), 62.5, true, hs, START_MAX - 50 - 50 - 62.5 - 12.5 - 12.5]],
      'the third: its own 50 + 25%, the volley named, and the earlier two\'s bonus off the bar too');
    eq(A.of('volley').map((e) => [e.at, e.frame]), [[T + 900, { type: 'wb', op: 'volley', n: 3, hs, at: T + 900 }]], 'one volley frame, after the impact that made it');
    const iImpact = A.frames.findIndex((e) => e.frame.op === 'impact' && e.frame.id === id(3)), iVolley = A.frames.findIndex((e) => e.frame.op === 'volley');
    ok(iImpact >= 0 && iVolley === iImpact + 1, 'the volley frame follows its impact');
    for (const k of [1, 2, 3]) {
      const tot = A.totals(k);
      eq([tot.damage, tot.weak, tot.volleys], [62.5, 1, 1], `player ${k}: 50 and the volley's 12.5, one weak hit, one volley`);
      near(tot.parts, 62.5 / START_MAX, 1e-15, `player ${k}'s part of the bar`);
    }
    eq(A.fight.tally, { volleys: 1, minions: 0, weak: 3 }, 'the arena counts one volley');
  });

  t.case('never 2 players, never one player 3 times', () => {
    need();
    const v = SC.createVolleys();
    eq([['AA', 0], ['BB', 300], ['AA', 600], ['BB', 900]].map(([h, at]) => v.add({ h, at, dmg: 50 })), [null, null, null, null], 'A, B, A, B within a second: two players, no volley');
    const w = SC.createVolleys();
    eq([0, 100, 200, 300].map((at) => w.add({ h: 'AA', at, dmg: 18 })), [null, null, null, null], 'A, A, A, A: one player, no volley');
    let threw = null;
    try { w.add({ h: 'BB', at: 299, dmg: 18 }); } catch (e) { threw = e; }
    ok(threw instanceof RangeError, 'a hit out of arrival order is refused');

    // In the fight: one player's Rocket Volley puts four rockets on the
    // exposed weak spot within a tenth of a second, and a second player's
    // weak hit lands among them. Five weak hits from two players: no volley.
    const A = arena({ n: 2, exposed: () => true, racks: { 1: ['volley', 'mortar', 'napalm'] } });
    const T0 = A.clock.now();
    const rockets = fly(A, 1, ROCKETS);
    const onBoss = rockets.filter((q) => q.contact && q.contact.weak);
    ok(onBoss.length >= 3, `three or more rockets reach the weak spot (${onBoss.length})`);
    eq(A.fire(1, ROCKETS).ok, true, 'the Rocket Volley fired');
    const first = Math.min(...onBoss.map((q) => q.at)), last = Math.max(...onBoss.map((q) => q.at));
    A.to(T0 + 40);
    const b = fly(A, 2, FAST_R)[0];
    ok(b.contact && b.contact.weak && b.at > first && b.at < last, 'the second player\'s shell lands among the rockets');
    eq(A.fire(2, FAST_R).ok, true, 'fired');
    A.to(Math.max(last, b.at) + 1);
    eq(A.of('volley').length, 0, 'no volley frame');
    ok(A.of('impact').every((e) => e.frame.volley === null), 'no impact names a volley');
    eq(impactsOf(A, 1).filter((f) => f.weak).map((f) => f.dmg), onBoss.sort((p, q) => p.at - q.at || p.k - q.k).map(() => 18), 'each rocket on the weak spot does its 9, doubled, and no more');
    eq(impactsOf(A, 2).map((f) => f.dmg), [50], 'the other shell its 50');
    eq([A.totals(1).volleys, A.totals(2).volleys, A.fight.tally.volleys], [0, 0, 0], 'nobody is in a volley');
  });

  t.case('a hit joins the open volley within 1 s', () => {
    need();
    const v = SC.createVolleys();
    v.add({ h: 'AA', at: 0, dmg: 50 }); v.add({ h: 'BB', at: 400, dmg: 50 }); v.add({ h: 'CC', at: 900, dmg: 50 });
    eq(v.add({ h: 'DD', at: 1700, dmg: 50 }), { id: 1, bonus: [], players: ['AA', 'BB', 'CC', 'DD'], added: ['DD'] }, 'D, 800 ms after C, joins: boosted, counted');
    eq(v.add({ h: 'AA', at: 2200, dmg: 50 }), { id: 1, bonus: [], players: ['AA', 'BB', 'CC', 'DD'], added: [] }, 'A again, 500 ms after D: boosted, not counted twice');
    eq(v.add({ h: 'BB', at: 3200, dmg: 50 }), { id: 1, bonus: [], players: ['AA', 'BB', 'CC', 'DD'], added: [] }, 'B, exactly 1 s after the last hit: still joins');
    eq(v.add({ h: 'EE', at: 4201, dmg: 50 }), null, 'E, 1,001 ms after the last: the volley is closed, and E alone is none');
    v.add({ h: 'FF', at: 4300, dmg: 50 });
    eq(v.add({ h: 'GG', at: 4400, dmg: 50 }), { id: 2, bonus: [{ h: 'EE', dmg: 12.5 }, { h: 'FF', dmg: 12.5 }], players: ['EE', 'FF', 'GG'], added: ['EE', 'FF', 'GG'] }, 'then E, F, G make a second volley');

    // In the fight: A, B, C at T, T + 400, T + 900; D at T + 1,700; and A's
    // next shell at T + 2,200.
    const A = arena({ n: 4, exposed: () => true });
    const T = A.clock.now() + 7000;
    const plan = [[1, LOB_L, 0], [2, CROWN_R, 400], [3, CROWN_L2, 900], [4, CROWN_R2, 1700], [1, CROWN_L, 2200]];
    const fires = plan.map(([k, shot, off]) => ({ k, shot, at: T + off, fireAt: T + off - flight(A, k, shot) })).sort((p, q) => p.fireAt - q.fireAt);
    for (const f of fires) {
      A.to(f.fireAt);
      const q = fly(A, f.k, f.shot)[0];
      ok(q.contact && q.contact.weak === true && q.at === f.at, `player ${f.k}'s shell reaches the weak spot at T + ${f.at - T}`);
      eq(A.fire(f.k, f.shot).ok, true, `player ${f.k} fired at T + ${f.fireAt - T}`);
    }
    for (const off of [0, 400, 900, 1700, 2200]) A.to(T + off);
    const byAt = (at) => A.of('impact').filter((e) => e.at === at).map((e) => e.frame);
    const hs3 = [A.h(1), A.h(2), A.h(3)], hs4 = [...hs3, A.h(4)];
    eq(byAt(T + 900).map((f) => [f.dmg, f.volley]), [[62.5, hs3]], 'C makes the volley');
    eq(byAt(T + 1700).map((f) => [f.by, f.dmg, f.weak, f.volley]), [[A.h(4), 62.5, true, hs4]], 'D joins it: boosted, four players');
    eq(byAt(T + 2200).map((f) => [f.by, f.dmg, f.volley, f.hp]), [[A.h(1), 62.5, hs4, START_MAX - 187.5 - 62.5 - 62.5]], 'A\'s second hit joins too, boosted');
    eq(A.of('volley').map((e) => [e.at, e.frame.n, e.frame.hs]), [[T + 900, 3, hs3], [T + 1700, 4, hs4]], 'the volley frame for each player it gains, not for a repeat');
    eq([1, 2, 3, 4].map((k) => [A.totals(k).damage, A.totals(k).volleys]), [[125, 1], [62.5, 1], [62.5, 1], [62.5, 1]], 'each player counted once in it');
    eq(A.fight.tally.volleys, 1, 'one volley in the arena');
  });

  t.case('shares in bar units add to 100% at a defeat, no merge', () => {
    need();
    // Three players fire at a 300 bar until it falls; after their second
    // round the boss grows to 450, keeping its percentage. Player 1 mixes in
    // splash hits from the ground near the boss, and player 2 opens with
    // its two Heavy Mortar shells, so the three deal different damage.
    const A = arena({ n: 3 });
    A.fight.hooks.setMax(300);
    // `at` (C3, S23): the moment of the change, the fight's time.
    eq(A.of('grow').map((e) => e.frame), [{ type: 'wb', op: 'grow', max: 300, hp: 300, size: 'S', at: A.clock.now() }], 'a change of the maximum keeps the percentage and is sent, with its moment');
    const shotOf = (k, round) => (k === 1 ? [CROWN_L, NEAR_L][round % 2] : k === 2 ? (round < 2 ? { ...CROWN_R, w: 'mortar' } : CROWN_R) : CROWN_L2);
    let round = 0;
    for (; round < 40 && A.fight.state === 'fighting'; round++) {
      if (round === 2) {
        const was = A.fight.boss;
        A.fight.hooks.setMax(450);
        eq(A.fight.boss, { max: 450, hp: was.hp * 1.5 }, 'grown mid-fight, the same percentage');
      }
      for (const k of [1, 2, 3]) {
        if (A.fight.state === 'fighting') eq(A.fire(k, shotOf(k, round)).ok, true, `round ${round}: player ${k} fired`);
        A.step(100);
      }
      A.step(5000);
    }
    A.step(7000);
    eq(A.fight.rec.end && A.fight.rec.end.kind, 'defeat', `the boss falls (round ${round})`);
    eq(A.fight.boss.hp, 0, 'with nothing left');
    const shares = [1, 2, 3].map((k) => SC.shareOf(A.totals(k).parts, null));
    near(shares.reduce((s, x) => s + x, 0), 1, 1e-9, `the shares add to 100% (${shares.map((s) => (s * 100).toFixed(2)).join(', ')})`);
    ok(shares.every((s) => s > 0.1), 'all three played a real part');
    // Each player's part is what their own impact frames say, dmg over max,
    // the sum the client keeps for the YOU chip.
    for (const k of [1, 2, 3]) {
      const mine = A.of('impact').filter((e) => e.frame.by === A.h(k) && !e.frame.fz).map((e) => e.frame);
      near(mine.reduce((s, f) => s + f.dmg / f.max, 0), A.totals(k).parts, 1e-12, `player ${k}: the impact frames add up to the same part`);
      near(mine.reduce((s, f) => s + f.dmg, 0), A.totals(k).damage, 1e-9, `player ${k}: and to the same damage`);
    }
    ok(A.of('impact').some((e) => e.frame.by === A.h(1) && e.frame.crater && e.frame.dmg > 0), 'splash hits were part of it');
    // The rank: damage, then share, then the earlier join.
    const rows = [1, 2, 3].map((k) => ({ id: ID(k), damage: A.totals(k).damage, share: shares[k - 1], joinedAt: A.totals(k).joinedAt }));
    const want = [...rows].sort((p, q) => q.damage - p.damage);
    ok(new Set(rows.map((r) => r.damage)).size === 3, 'three different damages');
    eq(SC.rankRows(rows).map((r) => r.id), want.map((r) => r.id), 'ranked by damage dealt');
    const ties = [
      { id: 'b', damage: 10, share: 0.2, joinedAt: 5 }, { id: 'a', damage: 10, share: 0.2, joinedAt: 5 },
      { id: 'c', damage: 10, share: 0.3, joinedAt: 9 }, { id: 'd', damage: 10, share: 0.2, joinedAt: 1 }, { id: 'e', damage: 11, share: 0.1, joinedAt: 9 },
    ];
    const before = JSON.stringify(ties);
    eq(SC.rankRows(ties).map((r) => r.id), ['e', 'c', 'd', 'a', 'b'], 'damage, then share, then the earlier join, then the identity');
    eq(JSON.stringify(ties), before, 'the rows given are left as they were');
  });

  t.case('kill credit at 1%', () => {
    need();
    eq([SC.killCredit(0.0099, true), SC.killCredit(0.0100, true), SC.killCredit(0.00999999, true)], [false, true, false], 'a defeat: 1% or more earns it');
    // 0.1 + 1.3 + 7.6 is 9 of a 900 bar, exactly 1%; added up as parts in
    // floating point it comes to a hair under.
    const sum = SC.barPart(0.1, 900) + SC.barPart(1.3, 900) + SC.barPart(7.6, 900);
    ok(sum < 0.01, `three hits that make 1% add to a hair under it in floating point (${sum})`);
    eq(SC.killCredit(SC.shareOf(sum, null), true), true, 'and still earn it');
    eq(SC.killCredit(0.5, false), false, 'an escape earns nobody the kill');
    eq([SC.barPart(9, 900), SC.shareOf(0.6, null), SC.shareOf(0.6, 0.4)], [0.01, 0.6, 0.6 / 1.6], 'parts of the bar; with a merge the whole is 2 - xm');
  });

  t.case('final blow by arrival; overkill not counted', () => {
    need();
    const A = arena({ n: 2 });
    A.fight.hooks.setMax(20);
    eq(A.fight.boss, { max: 20, hp: 20 }, 'a boss with 20 left');
    const T0 = A.clock.now();
    const lob = fly(A, 1, LOB_L)[0];
    eq(A.fire(1, LOB_L).ok, true, 'A fires a high lob first');
    A.to(T0 + 1000);
    const fast = fly(A, 2, FAST_R)[0];
    ok(lob.contact && fast.contact && fast.at < lob.at, 'B fires a flat shot second; it lands first');
    eq(A.fire(2, FAST_R).ok, true, 'B fired');
    A.to(fast.at);
    eq(impactsOf(A, 2).map((f) => [f.by, f.dmg, f.hp, f.max, f.fz]), [[A.h(2), 20, 0, 20, undefined]], 'B\'s arrival takes the last 20, not its 25');
    eq([A.fight.state, A.fight.rec.end], ['ending', { kind: 'defeat', at: fast.at }], 'the boss is defeated at that arrival');
    const fb = A.fight.finalBlow;
    eq(fb && [fb.at, fb.by, fb.h, fb.id, fb.k, fb.hazard], [fast.at, ID(2), A.h(2), 2, 0, null], 'the final blow is B\'s shell');
    eq(fb && fb.shot, { w: FAST_R.w, a: FAST_R.a, p: FAST_R.p, f: FAST_R.f, x: A.fight.seatOf(ID(2)).x, y: A.fight.seatOf(ID(2)).y, t0: T0 + 1000 }, 'with its inputs, for the replay');
    eq(fb && fb.ends, [[fast.x, fast.y, fast.endIndex, 'burst']], 'and its ends');
    eq([A.totals(2).damage, A.totals(2).hits], [20, 1], 'B is credited with the 20 that was left');
    near(A.totals(2).parts, 1, 1e-15, 'the whole bar');
    A.to(lob.at);
    eq(impactsOf(A, 1), [{
      type: 'wb', op: 'impact', id: 1, k: 0, by: A.h(1), dmg: 0, weak: false, volley: null,
      hp: 0, max: 20, crater: null, burst: null, minion: null, fz: 1,
    }], 'A\'s shell, fired first, lands second and fizzles');
    eq([A.totals(1).damage, A.totals(1).hits, A.totals(1).parts], [0, 0, 0], 'no credit for A');
    A.to(T0 + 5000);
    eq(A.fire(1, CROWN_L).why, 'paused', 'nobody fires after the final blow');
    A.to(fast.at + REPLAY_MS + FINALE_MS - 1);
    eq(A.fight.state, 'ending', 'the replay and the finale play');
    A.to(fast.at + REPLAY_MS + FINALE_MS);
    eq([A.fight.state, A.fight.rec.end.kind], ['closed', 'defeat'], 'then the arena closes; it never escapes');
  });

  t.case('same-ms arrivals: one final blow, lower shot id', () => {
    need();
    // Player 2 (right lane 1) fires first, shot 1, a high lob; player 1
    // (left lane 1, the first to sit down) fires later, shot 2, a shell
    // timed to arrive in the very same millisecond. Each could take the 20
    // left.
    const A = arena({ n: 2 });
    A.fight.hooks.setMax(20);
    const T0 = A.clock.now();
    const lob = fly(A, 2, LOB_R)[0];
    eq(A.fire(2, LOB_R).ok, true, 'shot 1 fired');
    const fireAt = lob.at - flight(A, 1, CROWN_L);
    A.to(fireAt);
    const second = fly(A, 1, CROWN_L)[0];
    ok(fireAt > T0 && lob.contact && second.contact && second.at === lob.at, 'shot 2, fired later, arrives in the same millisecond, both on the boss');
    eq(A.fire(1, CROWN_L).ok, true, 'shot 2 fired');
    A.to(lob.at);
    eq(A.of('impact').map((e) => [e.at, e.frame.id, e.frame.by, e.frame.dmg, e.frame.hp, e.frame.fz, e.frame.burst === null]),
      [[lob.at, 1, A.h(2), 20, 0, undefined, false], [lob.at, 2, A.h(1), 0, 0, 1, true]], 'shot 1 settles first and takes the last health; shot 2 fizzles');
    eq(A.fight.finalBlow && [A.fight.finalBlow.id, A.fight.finalBlow.by], [1, ID(2)], 'exactly one final blow: the lower shot id');
    eq([A.totals(2).damage, A.totals(1).damage, A.totals(1).hits], [20, 0, 0], 'only its player is credited');
  });

  t.case('shell in flight at the end fizzles', () => {
    need();
    // The clock runs out with shells in the air and a fire burning under the
    // boss. Player 1's napalm lands 1.5 s before 0:00 and lights its fires
    // under the boss, so their first bite falls after 0:00. Player 4's shell
    // reaches the boss exactly at 0:00 (the clock goes first); player 3's
    // lands on open ground and player 2's napalm comes down, both while the
    // boss escapes.
    const A = arena({ n: 4, racks: { 2: ['napalm', 'mortar', 'cluster'] } });
    const endsAt = A.fight.endsAt;
    eq(endsAt, A.fight.startAt + CLOCK_MS, 'a 10:00 clock');
    // Keep everyone in the fight until the last seconds.
    while (A.clock.now() < endsAt - 60000) { A.step(60000); A.keep(); }
    A.to(endsAt - 7000); A.keep();
    A.to(endsAt - 1900);
    const fire = fly(A, 1, NAPALM_L);
    const litAt = Math.min(...fire.filter((q) => q.det && q.det.hz).map((q) => q.at));
    ok(fire.every((q) => q.at < endsAt) && litAt + FIRE_TICK > endsAt, 'the napalm lands before 0:00, its first bite due after');
    eq(A.fire(1, NAPALM_L).ok, true, 'player 1\'s napalm fired');
    A.to(endsAt - flight(A, 4, CROWN_R2));
    const c = fly(A, 4, CROWN_R2)[0];
    ok(c.contact && c.contact.kind === 'boss' && c.at === endsAt, 'player 4\'s shell reaches the boss exactly at 0:00');
    eq(A.fire(4, CROWN_R2).ok, true, 'fired');
    A.to(endsAt - 1000);
    const g = fly(A, 3, OVER_L2)[0];
    ok(g.end === 'ground' && g.at > endsAt && g.at < endsAt + ESCAPE_MS, 'player 3\'s shell lands on the ground during the escape');
    eq(A.fire(3, OVER_L2).ok, true, 'fired');
    A.to(endsAt - 300);
    const napalm = { w: 'napalm', a: 450, p: 15, f: 1 };
    const n = fly(A, 2, napalm);
    ok(n.slice(1).every((q) => q.det && q.det.hz === 'fire' && q.end === 'ground') && n.every((q) => q.at > endsAt && q.at < endsAt + ESCAPE_MS), 'player 2\'s burning bomblets land during the escape');
    eq(A.fire(2, napalm).ok, true, 'fired');
    A.to(endsAt - 1);
    const p = disc(A, endsAt);
    const fires = A.fight.hazards();
    ok(fires.length === 8 && fires.filter((z) => Math.abs(z.x - p.x) <= z.r + p.r && p.y + p.r >= z.y - z.r).length >= 5, 'player 1\'s fires burn, several under the boss');
    const hp = A.fight.boss.hp, ground = Int16Array.from(A.fight.terrain), seen = A.frames.length;
    ok(hp < START_MAX, 'the bomblets\' splash landed while the fight was on');
    A.to(endsAt);
    eq([A.fight.state, A.fight.rec.end], ['ending', { kind: 'escape', at: endsAt }], 'the boss escaped at 0:00');
    A.to(endsAt + ESCAPE_MS - 1);
    eq(A.fight.state, 'ending', 'and is still leaving');
    const impacts = A.frames.slice(seen).filter((e) => e.frame.op === 'impact');
    eq(impacts.length, 1 + 1 + n.length, 'every projectile in flight at 0:00 came down');
    eq(impacts.filter((e) => e.frame.fz === 1 && e.frame.dmg === 0 && e.frame.weak === false && e.frame.volley === null && e.frame.crater === null && e.frame.burst === null && e.frame.minion === null && e.frame.hp === hp).length, impacts.length,
      'each one fizzled: no damage, no crater, no burst');
    eq([impacts[0].at, impacts[0].frame.by], [endsAt, A.h(4)], 'the one at 0:00 too');
    let same = true;
    for (let i = 0; same && i < ground.length; i++) same = ground[i] === A.fight.terrain[i];
    ok(same, 'nothing was dug after 0:00');
    const beats = [1, 2, 3].filter((b) => litAt + FIRE_TICK * b <= endsAt + ESCAPE_MS - 1).length;
    ok(beats >= 1, `the fires' beat came during the escape (${beats} times)`);
    eq(A.fight.hazards().map((z) => [z.h, z.bites]), fires.map((z) => [A.h(1), z.bites - beats]), 'no fire was lit after 0:00, and the fires burning spent their bites');
    eq(A.fight.boss.hp, hp, 'and those bites did nothing to the boss');
    eq([2, 3, 4].map((k) => [A.totals(k).damage, A.totals(k).hits]), [[0, 0], [0, 0], [0, 0]], 'nobody is credited for a fizzle');
    eq(A.fight.finalBlow, null, 'and there is no final blow');
  });

  t.case('hazard bites the boss, credited, not weak', () => {
    need();
    // Three players' fire and gas burn under the boss together, the weak
    // spot exposed all the while: each bite is the weapon's own 8 (fire) or
    // 6 (gas), never doubled, never a volley, credited to whoever lit it.
    const A = arena({ n: 3, exposed: () => true, racks: { 2: ['gas', 'mortar', 'napalm'], 3: ['gas', 'mortar', 'napalm'] } });
    const T0 = A.clock.now();
    const plan = [[1, NAPALM_L, 0], [3, GAS_L2, 50], [2, GAS_R, 100]];
    const want = {};
    for (const [k, shot, off] of plan) {
      A.to(T0 + off);
      want[k] = fly(A, k, shot);
      ok(want[k].every((q) => !q.contact), `player ${k}'s ${shot.w} touches nothing in the air`);
      eq(A.fire(k, shot).ok, true, `player ${k} fired`);
    }
    const lit = Math.max(...Object.values(want).flat().map((q) => q.at));
    A.to(lit);
    const fireHz = WEAPON_BY_ID.napalm.split.hazard, gasHz = WEAPON_BY_ID.gas.hazard;
    const hz = A.fight.hazards();
    eq(hz.length, Object.values(want).flat().filter((q) => q.det && q.det.hz).length, 'every bomblet and both clouds are burning');
    eq(hz.map((z) => z.type).sort(), [...Array(8).fill('fire'), 'gas', 'gas'], 'eight fires and two clouds');
    const p = disc(A, A.clock.now());
    const under = (z) => Math.abs(z.x - p.x) <= z.r + p.r && p.y + p.r >= z.y - z.r;
    ok(hz.some(under) && hz.some((z) => !under(z)) && hz.filter(under).length >= 5, `some burn under the boss and some do not (${hz.filter(under).length} of ${hz.length})`);
    ok(hz.filter((z) => z.type === 'gas').every(under), 'both gas clouds reach it');
    const firstLit = Math.min(...Object.values(want).flat().filter((q) => q.det && q.det.hz).map((q) => q.at));
    const beats = [1, 2, 3, 4, 5].map((n) => firstLit + FIRE_TICK * n);
    let bites = 0;
    for (const beat of beats) {
      A.to(beat - 1);
      const burning = A.fight.hazards().filter((z) => z.bites > 0 && under(z));
      const hp = A.fight.boss.hp, dmg = [1, 2, 3].map((k) => A.totals(k).damage), framesBefore = A.frames.length;
      A.to(beat);
      const by = (k) => burning.filter((z) => z.h === A.h(k)).reduce((s, z) => s + z.dmg, 0);
      ok(burning.every((z) => z.dmg === (z.type === 'fire' ? fireHz.dmg : gasHz.dmg)) && fireHz.dmg === 8 && gasHz.dmg === 6, 'fire bites 8, gas 6');
      near(hp - A.fight.boss.hp, burning.reduce((s, z) => s + z.dmg, 0), 1e-9, `beat ${beat - firstLit}: the boss loses one bite of each fire and cloud under it`);
      for (const k of [1, 2, 3]) near(A.totals(k).damage - dmg[k - 1], by(k), 1e-9, `beat ${beat - firstLit}: player ${k}'s bites credited to them`);
      eq(A.frames.slice(framesBefore).filter((e) => e.frame.op === 'impact' || e.frame.op === 'volley').length, 0, 'a bite is no impact and no volley');
      bites += burning.length;
    }
    ok(bites > 3 * 3, `the fires and the cloud bit on several beats (${bites} bites)`);
    eq(A.fight.hazards(), [], 'and then every fire and cloud is out');
    eq([1, 2, 3].map((k) => A.totals(k).weak), [0, 0, 0], 'never a weak hit');
    eq([A.of('volley').length, A.fight.tally.volleys, A.fight.tally.weak], [0, 0, 0], 'never a volley');
    ok(A.fight.boss.hp < START_MAX - bites * 6, 'the boss is down by every bite');

    // The same napalm under a boss standing 2,000 higher: the fires are
    // within its reach across, but the bottom of its circle is far above
    // them, and nothing bites.
    const LIFT = 2000 / WB_H;
    const high = Object.freeze({
      ...STUB,
      // the bone's origin lifted in m (its Y row's last entry), as the boss
      // script would place a boss standing higher
      poseAt(sc, tMs) {
        const q = STUB.poseAt(sc, tMs), m = q.bones.body.m.slice();
        m[7] -= 2000;
        return { ...q, y01: q.y01 - LIFT, parts: { body: { ...q.parts.body, y01: q.y01 - LIFT } }, bones: { body: { ...q.bones.body, m } } };
      },
      weakSpotAt(sc, tMs) { const w = STUB.weakSpotAt(sc, tMs); return { ...w, y01: w.y01 - LIFT }; },
    });
    const H = arena({ n: 1, script: high });
    const lifted = SS.bossCirclesAt(viewOf(H), H.clock.now()), level = SS.bossCirclesAt(viewOf(arena({ n: 1 })), H.clock.now());
    eq([lifted.length, level.length, lifted[0].x - level[0].x, level[0].y - lifted[0].y, lifted[0].r], [1, 1, 0, 2000, 1000], 'the bone\'s sphere stands 2,000 higher, as wide as before');
    const hn = fly(H, 1, NAPALM_L);
    ok(hn.every((q) => !q.contact), 'under the high boss the napalm touches nothing in the air');
    eq(H.fire(1, NAPALM_L).ok, true, 'fired under the high boss');
    H.to(Math.max(...hn.map((q) => q.at)));
    const hp2 = disc(H, H.clock.now());
    const across = H.fight.hazards().filter((z) => Math.abs(z.x - hp2.x) <= z.r + hp2.r);
    ok(across.length >= 5 && across.every((z) => hp2.y + hp2.r < z.y - z.r), `${across.length} fires within its reach across, all far below it`);
    H.step(FIRE_TICK * 4);
    eq([H.fight.hazards().length, H.fight.boss.hp, H.totals(1).damage], [0, START_MAX, 0], 'they burn out without a bite on it');

    // A gas cloud beside the boss, level with it but further off than its
    // reach across: it reaches up past the bottom of the boss's circle, and
    // still never bites it.
    const G = arena({ n: 1, racks: { 1: ['gas', 'mortar', 'napalm'] } });
    const awayGas = { w: 'gas', a: 450, p: 14, f: -1 };
    const ga = fly(G, 1, awayGas)[0];
    eq(G.fire(1, awayGas).ok, true, 'a gas shell fired away from the boss');
    G.to(ga.at);
    const gp = disc(G, G.clock.now());
    const cloud = G.fight.hazards()[0];
    ok(cloud && cloud.type === 'gas' && gp.y + gp.r >= cloud.y - cloud.r && Math.abs(cloud.x - gp.x) > cloud.r + gp.r, 'the cloud reaches as high as the boss, but not across to it');
    G.step(FIRE_TICK * 6);
    eq([G.fight.hazards().length, G.fight.boss.hp, G.totals(1).damage], [0, START_MAX, 0], 'it burns out without a bite on it');

    // A burrowed boss is out of reach: an Undermine hides it over the first
    // beat, and only the beats after it bite.
    const U = arena({ n: 1 });
    const U0 = U.clock.now();
    const un = fly(U, 1, NAPALM_L);
    eq(U.fire(1, NAPALM_L).ok, true, 'fired');
    const uLit = Math.min(...un.filter((q) => q.det && q.det.hz).map((q) => q.at));
    U.to(U0 + 1000);
    U.fight.hooks.addRecord({ id: 'um1', weapon: 'undermine', t0: U0 + 1000, markerAt: U0 + 1000, impactAt: uLit + FIRE_TICK + 500, markers: [{ k: 'circle', x: 24900, r: 700 }], seed: 1, targets: [], show: true });
    U.to(uLit + FIRE_TICK - 1);
    const uHp = U.fight.boss.hp, uUnder = U.fight.hazards().filter((z) => Math.abs(z.x - 24900) <= z.r + 1000).length;
    ok(uUnder >= 5, `the fires are under where it stands (${uUnder})`);
    U.to(uLit + FIRE_TICK);
    eq([U.fight.boss.hp, U.fight.hazards().every((z) => z.bites === fireHz.bites - 1)], [uHp, true], 'the first beat spends a bite and does nothing to the burrowed boss');
    U.to(uLit + FIRE_TICK * 2);
    eq(uHp - U.fight.boss.hp, uUnder * 8, 'back up, it is bitten on the next beat');

    // A bite can take the last health: then it is the final blow, credited
    // to whoever lit the fire, with that shell's inputs for the replay.
    const K = arena({ n: 1 });
    const K0 = K.clock.now();
    const kn = fly(K, 1, NAPALM_L);
    eq(K.fire(1, NAPALM_L).ok, true, 'fired');
    const shotFrame = K.of('shot')[0].frame;
    const kLit = Math.min(...kn.filter((q) => q.det && q.det.hz).map((q) => q.at));
    K.to(kLit + FIRE_TICK - 1);
    const kb = K.fight.boss;
    K.fight.hooks.setMax(10 * kb.max / kb.hp);
    near(K.fight.boss.hp, 10, 1e-9, 'a boss with 10 left: one bite and part of the next');
    // The fires bite in the order they were lit, the bomblets' arrival order
    // (ties by projectile); the second of them under the boss takes the rest.
    const order = kn.filter((q) => q.det && q.det.hz && Math.abs(q.x - 24900) <= WEAPON_BY_ID.napalm.split.hazard.r + 1000).sort((p, q) => p.at - q.at || p.k - q.k);
    ok(order.length >= 2 && K.fight.hazards().length === kn.filter((q) => q.det && q.det.hz).length, 'two fires or more under it, and every fire still burning');
    K.to(kLit + FIRE_TICK);
    const kf = K.fight.finalBlow;
    eq([K.fight.state, K.fight.rec.end, K.fight.boss.hp], ['ending', { kind: 'defeat', at: kLit + FIRE_TICK }, 0], 'the second bite takes the rest: defeated at the beat');
    eq(kf && [kf.at, kf.by, kf.h, kf.id, kf.k, kf.hazard], [kLit + FIRE_TICK, ID(1), K.h(1), 1, order[1].k, 'fire'], 'the final blow is that fire, by the player who lit it');
    eq(kf && [kf.shot, kf.ends], [{ w: 'napalm', a: NAPALM_L.a, p: NAPALM_L.p, f: 1, x: shotFrame.x, y: shotFrame.y, t0: K0 }, shotFrame.ends], 'with the shell that lit it, for the replay');
    near(K.totals(1).parts, 1, 1e-9, 'the whole bar is the one player\'s');
  });

  t.case('a player shell never damages any tank', () => {
    // Three players fire 51 shots between them, every weapon in their racks
    // and the Cannon, up onto their own tanks, at each other and at the
    // boss; their fire and gas burn among the tanks. A boss that cannot fall
    // keeps the fight going.
    const racks = { 1: ['volley', 'napalm', 'cluster'], 2: ['mortar', 'airstrike', 'gas'], 3: ['buster', 'minigun', 'napalm'] };
    const A = arena({ n: 3, racks });
    A.fight.hooks.setMax(1e6);
    const plans = {
      1: [{ w: 'volley', a: 450, p: 14, f: -1 }, { w: 'napalm', a: 880, p: 25, f: 1 }, { w: 'cluster', a: 900, p: 25, f: 1 }, { w: 'cannon', a: 900, p: 25, f: 1 }, { w: 'cannon', a: 450, p: 14, f: -1 }, CROWN_L],
      2: [{ w: 'mortar', a: 900, p: 25, f: -1 }, { w: 'airstrike', a: 900, p: 25, f: -1 }, { w: 'gas', a: 900, p: 25, f: -1 }, { w: 'cannon', a: 900, p: 25, f: -1 }, { w: 'cannon', a: 450, p: 14, f: 1 }, CROWN_R],
      3: [{ w: 'buster', a: 450, p: 14, f: 1 }, { w: 'minigun', a: 300, p: 15, f: 1 }, { w: 'napalm', a: 450, p: 14, f: 1 }, { w: 'cannon', a: 450, p: 14, f: 1 }, { w: 'cannon', a: 900, p: 25, f: 1 }, CROWN_L2],
    };
    const used = { 1: {}, 2: {}, 3: {} };
    let fired = 0;
    for (let round = 0; round < 17; round++) {
      for (const k of [1, 2, 3]) {
        // Each special twice, in its turn, then the Cannon.
        const list = plans[k].filter((s) => s.w === 'cannon' || (used[k][s.w] || 0) < 2);
        const shot = list[round % list.length];
        if (A.fire(k, shot).ok) { fired++; if (shot.w !== 'cannon') used[k][shot.w] = (used[k][shot.w] || 0) + 1; }
        A.step(50);
      }
      A.step(5000);
    }
    A.step(30000);
    eq(fired, 51, '51 shots fired');
    ok([1, 2, 3].every((k) => Object.values(used[k]).reduce((s, x) => s + x, 0) === 6), 'every special fired twice');
    const seats = A.fight.seats();
    const lands = A.of('impact').map((e) => e.frame.crater || e.frame.burst).filter(Boolean);
    const close = lands.filter(([x]) => seats.some((s) => Math.abs(x - s.x) < 600)).length;
    ok(close >= 15, `many shells came down on or beside a tank (${close} of ${lands.length})`);
    ok(A.fight.hazards().length === 0 && A.of('impact').length > 51, 'every projectile landed and every fire burned out');
    eq(seats.map((s) => [s.hp, s.alive, s.totals.deaths]), seats.map(() => [TANK_HP, true, 0]), 'every tank whole');
    eq(A.of('hit').length + A.frames.filter((e) => e.frame.op === 'you' && 'hp' in e.frame).length, 0, 'and nobody is told of a hit');
    ok(A.fight.boss.hp < 1e6, 'while the boss was hit');
  });
}
