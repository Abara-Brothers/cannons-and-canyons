// The World Boss client's shells (Plan C task C4; spec 6.7, 6.10, 6.13).
// Headless: public/wb/wb-shells.js is pure.
//
// Clients never decide a hit: they fly the server's paths and stop where the
// server says. Every case here flies its shot the way the server does
// (fight.js simulate: game-core's simulateShot with shot-state.js's state, over
// a copy of the fight's ground, against its boss script) and holds what the
// client draws to that flight, point for point, at the server time the frames
// say. The first ten cases are the plan's own; the three after them pin what a
// re-test must keep as the server keeps it (the ground the shot was fired
// over, the answers already shown) and a flight that throws; the two after
// those pin where Low draws a split's bomblets (only from where the server
// opened it); the last two hold the shot test's bound and the boss script's
// one art evaluation a moment to the answers without them (ruling C10-N32 (1)).
import assert from 'node:assert/strict';
import { createShells, arcPath } from '../public/wb/wb-shells.js';
import { createFight, applyFrame, minionsAt } from '../public/wb/wb-state.js';
import { applyCrater, surfaceY } from '../public/wb/wb-world.js';
import { shotState, wellsAt, pointTime, makeIntercept, bossCirclesAt } from '../public/wb/shot-state.js';
import { poseAt, weakSpotAt, createScript, applyRecord, boundKey, stageOf, MOVES } from '../public/wb/boss-script.js';
import { HIT } from '../public/wb/hit-volumes.js';
import { laneX, gravityMul } from '../public/wb/arena-ground.js';
import { MINIONS, PLAYBACK_HZ, WB_W, WB_H, BOSSES, ENTRANCE_MS } from '../public/wb/wb-const.js';
import * as HS from '../tools/worldboss/hitshapes.mjs';
import { isDeepStrictEqual } from 'node:util';
import { simulateShot, WEAPON_BY_ID } from '../public/game-core.js';
import { SERVER0, handle, snapFrame, shotFrame, reendFrame, impactFrame, atkFrame, minionFrame, tickFrame } from './fixtures/wb-frames.mjs';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const YOU = handle(0), P2 = handle(1);
const mk = (o) => createFight(snapFrame(o), null);
// The moment a shell fired at t0 shows its point i.
const tAt = (t0, i) => t0 + (i * 1000) / PLAYBACK_HZ;

// The server's flight of shot o over `ground` (the fight's ground now unless
// given), as fight.js simulate flies it.
function serverFlight(f, o, ground = f.world.h) {
  const st = shotState({
    arenaId: f.arenaId, terrain: ground.slice(), guard: f.world.guard,
    script: { bossId: f.bossId, s: f.boss.script, poseAt, weakSpotAt, HIT }, minions: (tm) => minionsAt(f, tm),
    firer: { x: o.x, y: o.y, facing: o.f }, t0: o.t0, wells: wellsAt(f.boss.script.records.attacks, o.t0),
  });
  return simulateShot(st, { by: 0, weapon: o.w, angle: o.a / 10, power: o.p, dir: o.f }).projectiles;
}
// A shot fired from a lane (your left lane 3 unless told), flown as the
// server flies it, and its shot frame with the server's ends.
function fire(f, o = {}) {
  const x = laneX(f.arenaId, o.side || -1, o.lane || 3);
  const q = {
    id: o.id === undefined ? 1 : o.id, h: o.h || YOU, w: o.w || 'cannon', a: o.a === undefined ? 450 : o.a, p: o.p === undefined ? 80 : o.p,
    f: 1, x, y: surfaceY(f.world, x), t0: o.t0 === undefined ? SERVER0 : o.t0, gen: f.boss.script.records.gen,
  };
  const proj = serverFlight(f, q);
  return { frame: shotFrame({ ...q, ends: proj.map((p) => [p.path[p.endIndex][0], p.path[p.endIndex][1], p.endIndex, p.end]) }), proj };
}
const shellsOf = (f, o = {}) => createShells({ world: f.world, fight: f, sim: o.sim || simulateShot, shotState, youH: YOU, onFault: o.onFault || null });
const find = (list, id, k) => list.find((s) => s.id === id && s.k === k) || null;
const pt = (s) => (s ? [s.x, s.y] : null);
const ptAt = (sh, t0, i, id = 1, k = 0) => pt(find(sh.at(tAt(t0, i)), id, k));

t("the client flies the server's path", () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f, { a: 450, p: 80 });
  const q = proj[0];
  assert.ok(q.endIndex > 200, `a long flight (${q.endIndex} points)`);
  sh.onShot(frame);
  for (let i = 0; i <= q.endIndex; i++) assert.deepEqual(ptAt(sh, SERVER0, i), q.path[i], `point ${i}`);
  assert.equal(ptAt(sh, SERVER0, q.endIndex + 1), null, 'gone past its end');
  const s = find(sh.at(tAt(SERVER0, 10)), 1, 0);
  assert.equal(s.mine, true); assert.equal(s.w, 'cannon');
});

t('server time decides where a shell is', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f);
  const p = proj[0].path;
  sh.onShot(frame);
  assert.deepEqual(pt(find(sh.at(SERVER0 + 1000), 1, 0)), p[115]);
  const mid = pt(find(sh.at(SERVER0 + 500), 1, 0));   // index 57.5
  assert.ok(Math.abs(mid[0] - (p[57][0] + p[58][0]) / 2) < 1e-9 && Math.abs(mid[1] - (p[57][1] + p[58][1]) / 2) < 1e-9, `half way: ${mid}`);
  assert.equal(find(sh.at(SERVER0 - 1), 1, 0), null, 'not before it is fired');
});

t('a reend cuts a path', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f);
  const p = proj[0].path;
  assert.ok(proj[0].endIndex > 250);
  // the server's provisional end is the client's word, however far its own flight goes
  frame.ends[0] = [p[200][0], p[200][1], 200, 'burst'];
  sh.onShot(frame);
  assert.deepEqual(ptAt(sh, SERVER0, 200), p[200]);
  assert.equal(ptAt(sh, SERVER0, 201), null, 'cut at the server\'s end');
  sh.onReend(reendFrame({ id: 1, gen: 1, ends: [[0, p[150][0], p[150][1], 150, 'burst']] }));
  assert.deepEqual(ptAt(sh, SERVER0, 150), p[150]);
  assert.equal(ptAt(sh, SERVER0, 180), null, 'cut at the new end');
  // a reend of a generation the shot was already flown at changes nothing
  sh.onReend(reendFrame({ id: 1, gen: 1, ends: [[0, p[250][0], p[250][1], 250, 'burst']] }));
  assert.equal(ptAt(sh, SERVER0, 180), null, 'a stale reend is not read');
});

t('a reend that cancels a hit lets the shell fly on', () => {
  const f = mk({ phase: 2 }), sh = shellsOf(f);
  const { frame, proj } = fire(f, { a: 850, p: 60 });
  const old = proj[0].endIndex;
  assert.equal(proj[0].end, 'burst', 'the lob comes down on the boss');
  sh.onShot(frame);
  assert.equal(ptAt(sh, SERVER0, old + 1), null, 'cut at the hit');
  // Moon Slam (phase 2): the boss crouches and leaps to the left while the shell is up
  const g = f.boss.script.records.gen;
  applyFrame(f, atkFrame({ a: { id: 9, weapon: 'moon_slam', t0: SERVER0 + 500, impactAt: SERVER0 + 4000, markers: [{ k: 'circle', x: 23340, r: 1100 }] }, gen: g + 1 }));
  assert.equal(f.boss.script.records.gen, g + 1, 'a leap moves the boss: gen + 1');
  const now = serverFlight(f, frame)[0];
  assert.ok(now.endIndex > old && now.end === 'ground', `the hit is cancelled: ${now.end} at ${now.endIndex}`);
  sh.onReend(reendFrame({ id: 1, gen: g + 1, ends: [[0, now.path[now.endIndex][0], now.path[now.endIndex][1], now.endIndex, now.end]] }));
  for (let i = old + 1; i <= now.endIndex; i++) assert.deepEqual(ptAt(sh, SERVER0, i), now.path[i], `point ${i}`);
  assert.equal(ptAt(sh, SERVER0, now.endIndex + 1), null);
});

t('split children start at their offset', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f, { w: 'cluster', a: 450, p: 40 });
  assert.equal(proj.length, 1 + WEAPON_BY_ID.cluster.split.count);
  sh.onShot(frame);
  for (let k = 1; k < proj.length; k++) {
    const d = proj[k].delay;
    assert.ok(d > 0, `bomblet ${k} waits`);
    assert.equal(ptAt(sh, SERVER0, d - 1, 1, k), null, `bomblet ${k} not before its offset`);
    assert.equal(ptAt(sh, SERVER0, d - 0.5, 1, k), null);
    assert.deepEqual(ptAt(sh, SERVER0, d, 1, k), proj[k].path[0], `bomblet ${k} starts at its offset`);
    assert.deepEqual(ptAt(sh, SERVER0, d + 5, 1, k), proj[k].path[5]);
  }
  assert.deepEqual(ptAt(sh, SERVER0, proj[0].endIndex), proj[0].path[proj[0].endIndex], 'the shell until it opens');
  assert.equal(ptAt(sh, SERVER0, proj[0].endIndex + 1), null);
});

t('an impact ends the projectile', () => {
  const f = mk(), sh = shellsOf(f);
  const a = fire(f);
  sh.onShot(a.frame);
  assert.ok(find(sh.at(tAt(SERVER0, 50)), 1, 0));
  const r = sh.onImpact(impactFrame({ id: 1, k: 0, burst: [24900, 3000, 750] }));
  assert.equal(find(sh.at(tAt(SERVER0, 50)), 1, 0), null);
  assert.deepEqual(r, { done: true, hz: null });
  assert.equal(sh.inFlight(), 0);
  // one bomblet of a cluster lands; the rest fly on
  const c = fire(f, { id: 2, w: 'cluster', a: 450, p: 40 });
  sh.onShot(c.frame);
  const i = c.proj[1].delay + 3;
  assert.deepEqual(sh.onImpact(impactFrame({ id: 2, k: 1, crater: [...c.proj[1].path[c.proj[1].endIndex], 570, 'crater'] })), { done: false, hz: null });
  const live = sh.at(tAt(SERVER0, i)).filter((s) => s.id === 2).map((s) => s.k);
  assert.deepEqual(live, [2, 3, 4, 5]);
  assert.equal(sh.inFlight(), 1);
  // the bomblets of a shell the server's flight never opened have no impact to wait for
  const d = fire(f, { id: 4, w: 'cluster', a: 450, p: 40 });
  d.frame.ends = d.frame.ends.slice(0, 1);
  sh.onShot(d.frame);
  assert.equal(find(sh.at(tAt(SERVER0, i)), 4, 1), null, 'no end, not drawn');
  assert.deepEqual(sh.onImpact(impactFrame({ id: 4, k: 0, burst: [...d.proj[0].path[d.proj[0].endIndex], 20] })), { done: true, hz: null });
  assert.equal(sh.inFlight(), 1);
  // a shot whose last impact never came is let go 30 s after it was fired; clear forgets all
  sh.at(SERVER0 + 30001);
  assert.equal(sh.inFlight(), 0);
  sh.onShot(a.frame);
  sh.clear();
  assert.equal(sh.inFlight(), 0); assert.equal(sh.ownBox(SERVER0), null);
});

t('at most 64 shells are drawn and your own is always one of them', () => {
  const f = mk(), sh = shellsOf(f);
  sh.onShot(fire(f, { id: 1, h: YOU, t0: SERVER0 - 100 }).frame);
  for (let n = 0; n < 70; n++) sh.onShot(fire(f, { id: 2 + n, h: handle(1 + (n % 30)), t0: SERVER0 + n * 10 }).frame);
  const list = sh.at(SERVER0 + 1000);
  assert.equal(list.length, 64);
  assert.equal(find(list, 1, 0).mine, true, 'your own, the oldest of all, is drawn');
  const ids = new Set(list.map((s) => s.id));
  for (let n = 0; n < 7; n++) assert.ok(!ids.has(2 + n), `the oldest other ${2 + n} is left out`);
  for (let n = 7; n < 70; n++) assert.ok(ids.has(2 + n), `other ${2 + n} is drawn`);
  assert.deepEqual(list.slice(1, 4).map((s) => s.id), [71, 70, 69], 'the others newest first');
});

t("Low detail draws others' shells as plain arcs", () => {
  const f = mk();
  let calls = 0;
  const sh = shellsOf(f, { sim: (st, s) => { calls++; return simulateShot(st, s); } });
  sh.setDetail(0);
  // ground hits, so the flown path's last point (on the ground) is not the arc's (in the air)
  const other = fire(f, { id: 2, h: P2, a: 600, p: 60 });
  const mine = fire(f, { id: 1, h: YOU, a: 600, p: 60, t0: SERVER0 + 1 });
  assert.equal(other.proj[0].end, 'ground');
  sh.onShot(other.frame);
  assert.equal(calls, 0, "another player's shell is not flown on Low");
  sh.onShot(mine.frame);
  assert.equal(calls, 1, 'your own is');
  const E = other.proj[0].endIndex;
  const arc = arcPath(other.frame, gravityMul('lunar'), [], E);
  assert.equal(arc.length, E + 1);
  for (let i = 0; i <= E; i++) assert.deepEqual(ptAt(sh, SERVER0, i, 2), arc[i], `arc point ${i}`);
  assert.notDeepEqual(arc[E], other.proj[0].path[E], 'the arc is not the flight');
  const M = mine.proj[0];
  for (let i = 0; i <= M.endIndex; i++) assert.deepEqual(ptAt(sh, SERVER0 + 1, i, 1), M.path[i], `your point ${i}`);
  // trails: none for others on Low, short on Medium, full on High; your own always full
  const trails = () => { const L = sh.at(tAt(SERVER0, 100)); return [find(L, 2, 0).trail.length, find(L, 1, 0).trail.length]; };
  assert.deepEqual(trails(), [0, 20]);
  sh.setDetail(1); assert.deepEqual(trails(), [6, 20]);
  sh.setDetail(2); assert.deepEqual(trails(), [19, 20]);
  assert.throws(() => sh.setDetail(3), RangeError);
  // The arc's top under the Lunar Rim's 0.42 gravity is the analytic apex of
  // game-core's step (v += g dt, then y += v dt, 1/120 s, a point every 4
  // steps): oy - (|vy0| - g dt / 2)^2 / (2 g), from the muzzle (TANK_CY 315
  // and BARREL_LEN 472 above and ahead of the tank) at 52 units/s per power.
  // The continuous parabola's apex is |vy0| dt / 2 higher (12 units here).
  const s = { w: 'cannon', a: 450, p: 80, f: 1, x: 20400, y: 4252 };
  const g = 900 * 0.42, DT = 1 / 120, rad = Math.PI / 4;
  const oy = s.y - 315 - Math.sin(rad) * 472, vy0 = Math.sin(rad) * 80 * 52;
  const apex = oy - (vy0 - (g * DT) / 2) ** 2 / (2 * g);
  const top = Math.min(...arcPath(s, 0.42, [], 3000).map((p) => p[1]));
  assert.ok(Math.abs(top - apex) <= 1, `apex ${top} vs ${apex}`);
  assert.ok(Math.abs(top - (oy - vy0 ** 2 / (2 * g))) <= vy0 * DT / 2 + 1, 'and the parabola\'s');
  // a well pulls the arc toward it
  const free = arcPath(s, 0.42, [], 200), pulled = arcPath(s, 0.42, [{ x: 26000, y: 1000, g: 1800, r: 2400 }], 200);
  const d = (p) => Math.hypot(p[0] - 26000, p[1] - 1000);
  const closest = (P) => Math.min(...P.map(d));
  assert.ok(pulled.length === 201 && closest(pulled) < closest(free) - 100, `pulled ${closest(pulled)} vs ${closest(free)}`);
});

t("ownBox covers the newest own shot's live projectiles and says when it ended", () => {
  const f = mk(), sh = shellsOf(f);
  assert.equal(sh.ownBox(SERVER0), null, 'no shot yet');
  const { frame, proj } = fire(f, { w: 'cluster', a: 450, p: 40 });
  sh.onShot(frame);
  sh.onShot(fire(f, { id: 7, h: P2, t0: SERVER0 + 5 }).frame);   // another player's: never the follow's
  // the shell alone
  const p = proj[0].path;
  let b = sh.ownBox(tAt(SERVER0, 60));
  assert.deepEqual(b, { shot: 1, box: { x0: p[60][0], y0: p[60][1], x1: p[60][0], y1: p[60][1], vx: (p[61][0] - p[60][0]) * PLAYBACK_HZ, vy: (p[61][1] - p[60][1]) * PLAYBACK_HZ }, done: false, end: null });
  // the bomblets: every live one in the box, with their mean velocity
  const i = proj[1].delay + 8;
  const live = proj.slice(1).map((q) => q.path[i - q.delay]);
  const vel = proj.slice(1).map((q) => [q.path[i - q.delay + 1][0] - q.path[i - q.delay][0], q.path[i - q.delay + 1][1] - q.path[i - q.delay][1]]);
  b = sh.ownBox(tAt(SERVER0, i));
  assert.equal(b.done, false); assert.equal(b.end, null);
  assert.deepEqual([b.box.x0, b.box.y0, b.box.x1, b.box.y1], [Math.min(...live.map((q) => q[0])), Math.min(...live.map((q) => q[1])), Math.max(...live.map((q) => q[0])), Math.max(...live.map((q) => q[1]))]);
  assert.ok(Math.abs(b.box.vx - (vel.reduce((s, v) => s + v[0], 0) / 5) * PLAYBACK_HZ) < 1e-6 && Math.abs(b.box.vy - (vel.reduce((s, v) => s + v[1], 0) / 5) * PLAYBACK_HZ) < 1e-6);
  // done once the last one ended, its end where it ended
  let last = 0;
  for (let k = 1; k < proj.length; k++) if (proj[k].delay + proj[k].endIndex >= proj[last].delay + proj[last].endIndex) last = k;
  const n = proj[last].delay + proj[last].endIndex, e = proj[last].path[proj[last].endIndex];
  assert.equal(sh.ownBox(tAt(SERVER0, n)).done, false);
  b = sh.ownBox(tAt(SERVER0, n + 1));
  assert.deepEqual(b, { shot: 1, box: null, done: true, end: { x: e[0], y: e[1] } });
  // landed and forgotten as a shell, it is still the follow's last shot
  for (let k = 0; k < proj.length; k++) sh.onImpact(impactFrame({ id: 1, k, burst: [0, 0, 20] }));
  assert.deepEqual(sh.ownBox(tAt(SERVER0, n + 1)), b);
  // your next shot takes over
  sh.onShot(fire(f, { id: 3, t0: SERVER0 + 3000 }).frame);
  assert.equal(sh.ownBox(SERVER0 + 3500).shot, 3);
});

t('an impact returns the hazard its projectile leaves', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f, { w: 'napalm', a: 450, p: 40 });
  sh.onShot(frame);
  const H = WEAPON_BY_ID.napalm.split.hazard;
  assert.equal(H.type, 'fire');
  const end = (k) => proj[k].path[proj[k].endIndex];
  const crater = (k) => [end(k)[0], end(k)[1], proj[k].det.r, proj[k].det.kind];
  assert.equal(proj[1].end, 'ground');
  assert.deepEqual(sh.onImpact(impactFrame({ id: 1, k: 1, dmg: 0, crater: crater(1) })).hz, { type: 'fire', x: end(1)[0], r: H.r, ms: H.ms });
  assert.equal(sh.onImpact(impactFrame({ id: 1, k: 2, dmg: 0, crater: crater(2), fz: 1 })).hz, null, 'a fizzle lights nothing');
  assert.equal(sh.onImpact(impactFrame({ id: 1, k: 0, dmg: 0, burst: [end(0)[0], end(0)[1], 20] })).hz, null, 'the shell that opened leaves none');
  // Toxic Gas leaves its cloud; a Cannon nothing
  const gas = fire(f, { id: 2, w: 'gas', a: 450, p: 40 });
  sh.onShot(gas.frame);
  const G = WEAPON_BY_ID.gas.hazard, ge = gas.proj[0].path[gas.proj[0].endIndex];
  assert.deepEqual(sh.onImpact(impactFrame({ id: 2, k: 0, crater: [ge[0], ge[1], gas.proj[0].det.r, 'none'] })).hz, { type: 'gas', x: ge[0], r: G.r, ms: G.ms });
  sh.onShot(fire(f, { id: 3 }).frame);
  assert.equal(sh.onImpact(impactFrame({ id: 3, k: 0, burst: [24900, 3000, 750] })).hz, null);
  // on Low another player's Napalm is not flown, and its fires still burn where the server lit them
  sh.setDetail(0);
  sh.onShot(fire(f, { id: 4, h: P2, w: 'napalm', a: 450, p: 40 }).frame);
  assert.deepEqual(sh.onImpact(impactFrame({ id: 4, k: 3, crater: crater(3) })).hz, { type: 'fire', x: end(3)[0], r: H.r, ms: H.ms });
  assert.equal(sh.onImpact(impactFrame({ id: 4, k: 0, burst: [end(0)[0], end(0)[1], 20] })).hz, null);
});

t('a re-flight flies over the ground the shot was fired over', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f, { a: 600, p: 60 });
  const q = proj[0], land = q.path[q.endIndex];
  assert.equal(q.end, 'ground');
  sh.onShot(frame);
  // another shell digs a deep crater where this one comes down, while it is in the air
  applyCrater(f.world, [land[0], land[1], 1500, 'crater']);
  const over = serverFlight(f, frame)[0];
  assert.notDeepEqual(over.path[q.endIndex], land, 'over the ground as it is now, it would end elsewhere');
  sh.onReend(reendFrame({ id: 1, gen: 1, ends: [[0, land[0], land[1], q.endIndex, 'ground']] }));
  for (let i = 0; i <= q.endIndex; i++) assert.deepEqual(ptAt(sh, SERVER0, i), q.path[i], `point ${i}`);
});

t('a re-flight keeps the answers already shown', () => {
  const f = mk(), sh = shellsOf(f);
  const { frame, proj } = fire(f);
  const P = proj[0].path;
  assert.equal(proj[0].end, 'exit');
  sh.onShot(frame);
  // Two Drillers on the shell's path: one where it was half a second in, one
  // where it will be at 1.8 s. The frames have shown 1.0 s when the reend comes.
  const r = 0.5 * MINIONS.driller.size * 439;
  const at = (i) => [P[i][0], P[i][1] + r];
  applyFrame(f, minionFrame({ m: { id: 'm1', kind: 'driller', x: at(57)[0], y: at(57)[1] } }));
  applyFrame(f, minionFrame({ m: { id: 'm2', kind: 'driller', x: at(207)[0], y: at(207)[1] } }));
  applyFrame(f, tickFrame({ t: SERVER0 + 1000, mn: [['m1', ...at(57)], ['m2', ...at(207)]] }));
  const near = (i, c) => Math.hypot(P[i][0] - P[c][0], P[i][1] - P[c][1]) <= r;
  const e1 = P.findIndex((p, i) => i >= 1 && near(i, 57));
  const e2 = P.findIndex((p, i) => pointTime(SERVER0, i) > SERVER0 + 1000 && near(i, 207));
  assert.equal(serverFlight(f, frame)[0].endIndex, e1, 'flown from scratch it would stop on the Driller it has already passed');
  sh.onReend(reendFrame({ id: 1, gen: 1, ends: [[0, P[e2][0], P[e2][1], e2, 'burst']] }));
  for (let i = 0; i <= e2; i++) assert.deepEqual(ptAt(sh, SERVER0, i), P[i], `point ${i}`);
  assert.equal(ptAt(sh, SERVER0, e2 + 1), null);
});

t('a flight that throws is drawn along its plain arc', () => {
  const f = mk(), faults = [];
  const sh = shellsOf(f, { sim: () => { throw new RangeError('shot-state hitBoss: no frame'); }, onFault: (e, m) => faults.push([e.message, m.id]) });
  const { frame, proj } = fire(f);
  assert.doesNotThrow(() => sh.onShot(frame));
  assert.deepEqual(faults, [['shot-state hitBoss: no frame', 1]]);
  const E = proj[0].endIndex, arc = arcPath(frame, gravityMul('lunar'), [], E);
  for (let i = 0; i <= E; i++) assert.deepEqual(ptAt(sh, SERVER0, i), arc[i], `arc point ${i}`);
  // a reend still cuts it, without flying it again
  sh.onReend(reendFrame({ id: 1, gen: 1, ends: [[0, arc[100][0], arc[100][1], 100, 'burst']] }));
  assert.equal(ptAt(sh, SERVER0, 101), null);
  assert.equal(faults.length, 1);
});

// Every projectile of shot `id` drawn on every frame exactly where the
// server's flight `proj` has it, and on no other frame.
function drawsAsServer(sh, id, proj, label, from = 0) {
  for (let k = from; k < proj.length; k++) {
    const q = proj[k], d = q.delay || 0;
    for (let i = 0; i <= d + q.endIndex + 3; i++) {
      const j = i - d;
      assert.deepEqual(ptAt(sh, SERVER0, i, id, k), j >= 0 && j <= q.endIndex ? q.path[j] : null, `${label}: projectile ${k} on frame ${i}`);
    }
  }
}
const noneDrawn = (sh, id, ks, label) => {
  for (const k of ks) for (let i = 0; i <= 400; i++) assert.equal(ptAt(sh, SERVER0, i, id, k), null, `${label}: bomblet ${k} on frame ${i}`);
};
// Shot o's apex over open sky in the fight's gravity: the last point of its arc.
const apexOf = (f, o) => arcPath(o, gravityMul(f.arenaId), [], 100000).length - 1;

t("Low: another player's Cluster that bursts on the boss before its apex opens its bomblets where the server's did", () => {
  const f = mk();
  let calls = 0;
  const sh = shellsOf(f, { sim: (st, s) => { calls++; return simulateShot(st, s); } });
  sh.setDetail(0);
  const { frame, proj } = fire(f, { id: 2, h: P2, w: 'cluster', a: 525, p: 30 });
  const E = proj[0].endIndex, P = proj[0].path;
  assert.ok(proj[0].end === 'burst' && E < apexOf(f, frame), `the server bursts it on point ${E}, before its apex on ${apexOf(f, frame)}`);
  assert.equal(proj.length, 1 + WEAPON_BY_ID.cluster.split.count);
  for (let k = 1; k < proj.length; k++) assert.ok(proj[k].delay === E + 1 && proj[k].end === 'burst' && proj[k].endIndex >= 40, `bomblet ${k} opens there and flies ${proj[k].endIndex} points`);
  sh.onShot(frame);
  assert.equal(calls, 0, 'not flown');
  drawsAsServer(sh, 2, proj, 'opened on the boss');
  // The boss moves into its way sooner: the server re-ends the shell on
  // point 60, and its bomblets open there. Game-core opens contact bomblets
  // 30 units above the burst point.
  const sky = simulateShot({
    terrain: new Int16Array(WB_W + 1).fill(32767), guard: null, tanks: [{ x: frame.x, y: frame.y, scale: 1, facing: 1, alive: false }],
    gravityMul: gravityMul(f.arenaId), wells: [], bounds: { w: WB_W, h: WB_H },
    intercept: (x, y, i, p) => (p === 0 && i === 60 ? 'burst' : null),
  }, { by: 0, weapon: 'cluster', angle: frame.a / 10, power: frame.p, dir: 1 }).projectiles;
  assert.equal(sky.length, proj.length);
  const now = [{ delay: 0, path: P, endIndex: 60 }];
  const ends = [[0, P[60][0], P[60][1], 60, 'burst']];
  for (let k = 1; k < sky.length; k++) {
    assert.ok(sky[k].delay === 61 && sky[k].path[0][0] === P[60][0] && sky[k].path[0][1] === Math.round((P[60][1] - 30) * 10) / 10, `new bomblet ${k} starts above point 60`);
    now.push({ delay: 61, path: sky[k].path, endIndex: 20 });
    ends.push([k, sky[k].path[20][0], sky[k].path[20][1], 20, 'burst']);
  }
  sh.onReend(reendFrame({ id: 2, gen: 1, ends }));
  drawsAsServer(sh, 2, now, 'opened sooner');
  // Then lost down a roof gap on point 50: the server drops its bomblets
  // and names only the shell, so the shot is done when the shell lands.
  sh.onReend(reendFrame({ id: 2, gen: 2, ends: [[0, P[50][0], P[50][1], 50, 'vanish']] }));
  drawsAsServer(sh, 2, [{ delay: 0, path: P, endIndex: 50 }], 'lost');
  noneDrawn(sh, 2, [1, 2, 3, 4, 5], 'lost');
  assert.deepEqual(sh.onImpact(impactFrame({ id: 2, k: 0, by: P2 })), { done: true, hz: null });
  assert.equal(calls, 0, 'and never flown');
});

t("Low: a split's bomblets are drawn only from where the server opened its shell", () => {
  const f = mk(), sh = shellsOf(f);
  sh.setDetail(0);
  // Opened on the ground on its way up: open sky cannot copy where the
  // ground stopped it, so its bomblets are not drawn, and still land.
  const g = fire(f, { id: 2, h: P2, w: 'cluster', a: 0, p: 100 });
  assert.ok(g.proj[0].end === 'ground' && g.proj[0].endIndex < apexOf(f, g.frame) && g.proj.length === 6, 'a ground contact before the apex');
  sh.onShot(g.frame);
  noneDrawn(sh, 2, [1, 2, 3, 4, 5], 'ground');
  for (let k = 1; k < 6; k++) assert.equal(sh.onImpact(impactFrame({ id: 2, k, by: P2, crater: [0, 0, 20, 'crater'] })).done, false, `bomblet ${k} lands`);
  assert.equal(sh.onImpact(impactFrame({ id: 2, k: 0, by: P2 })).done, true);
  // Opened at its apex: the arc's own bomblets are the server's.
  const a = fire(f, { id: 3, h: P2, w: 'cluster', a: 50, p: 60 });
  assert.ok(a.proj[0].endIndex === apexOf(f, a.frame) && a.proj.slice(1).every((q) => q.end === 'burst'), 'an apex opening, every bomblet bursting in the air');
  sh.onShot(a.frame);
  drawsAsServer(sh, 3, a.proj, 'apex');
  // A landed shell's end is final: a reend that names it moves no bomblet.
  assert.equal(sh.onImpact(impactFrame({ id: 3, k: 0, by: P2 })).done, false);
  const A = a.proj[0].path;
  sh.onReend(reendFrame({ id: 3, gen: 1, ends: [[0, A[10][0], A[10][1], 10, 'burst']] }));
  drawsAsServer(sh, 3, a.proj, 'landed', 1);
  // The same frame with the shell's end changed one way at a time: no bomblet.
  const e0 = a.frame.ends[0];
  for (const [how, bad] of [['point number', [e0[0], e0[1], e0[2] + 1, e0[3]]], ['point', [e0[0] + 0.1, e0[1], e0[2], e0[3]]], ['way', [e0[0], e0[1], e0[2], 'ground']]]) {
    const s2 = shellsOf(f);
    s2.setDetail(0);
    s2.onShot({ ...a.frame, ends: [bad, ...a.frame.ends.slice(1)] });
    noneDrawn(s2, 3, [1, 2, 3, 4, 5], `another ${how}`);
  }
  // Only a split is told where its shell opened: each Rocket Volley shell is
  // drawn along its own arc, and an Air Strike's bombs (they need the beacon
  // to land) are not drawn on Low, even under a beacon burst on the boss.
  const v = fire(f, { id: 5, h: P2, w: 'volley', a: 450, p: 40 });
  sh.onShot(v.frame);
  for (let k = 0; k < v.proj.length; k++) assert.deepEqual(ptAt(sh, SERVER0, 5, 5, k), v.proj[k].path[5], `volley shell ${k}`);
  const as = fire(f, { id: 6, h: P2, w: 'airstrike', a: 525, p: 30 });
  assert.ok(as.proj[0].end === 'burst' && as.proj.length === 6, 'a beacon burst on the boss, and its five bombs');
  sh.onShot(as.frame);
  noneDrawn(sh, 6, [1, 2, 3, 4, 5], 'air strike');
  // Your own Cluster whose flight threw is drawn as arcs too: its unseen
  // bomblets keep the follow until they land.
  const own = shellsOf(f, { sim: () => { throw new RangeError('shot-state hitBoss: no frame'); } });
  const m = fire(f, { id: 4, w: 'cluster', a: 0, p: 100 });
  own.onShot(m.frame);
  noneDrawn(own, 4, [1, 2, 3, 4, 5], 'yours');
  for (let k = 0; k < m.proj.length; k++) {
    assert.equal(own.ownBox(tAt(SERVER0, 1000)).done, false, `not done before bomblet ${k} lands`);
    own.onImpact(impactFrame({ id: 4, k, crater: [0, 0, 20, 'crater'] }));
  }
  assert.equal(own.ownBox(tAt(SERVER0, 1000)).done, true);
});

// The fuzz fights of the shot test's bound and the shared art evaluation (ruling C10-N32 (1)), fights none of the
// bound was measured on (seeds 4001 on; hitshapes.mjs measures on FUZZ_SEEDS, REACH_SEEDS and BOUND_SEEDS): the fuzz
// fights and each phase's merge at each size, each every way hitshapes LANES names: in the frame, as lane fights
// (ruling C10-N33 (5): BOUND_LANE of their thrown attacks at tanks out in the extension lanes, as the server throws
// them) and as lane fights whose body attacks come with their substitutes (task S23c fix 1); a rebuilt fight's
// phases 2 and 3 at once; and a damage stage record every 7 s. { stages, moments: [{ s, recs, t, form, key,
// stage, fight }], count: moments a form, lanes: hitshapes laneShare of the fights }, made once a boss.
const OPEN_F = 1000000, START_F = OPEN_F + ENTRANCE_MS, FUZZ = new Map();
const atOf = (r) => (r.kind === 'atk' ? r.a.t0 : r.at);
const inOrder = (recs) => recs.map((r, i) => [r, i]).sort((p, q) => atOf(p[0]) - atOf(q[0]) || p[1] - q[1]).map((p) => p[0]);
const scriptFrom = (boss, recs) => { const s = createScript({ bossId: boss, seed: 7, openAt: OPEN_F }); for (const r of recs) applyRecord(s, r); return s; };
function boundFuzz(boss) {
  if (FUZZ.has(boss)) return FUZZ.get(boss);
  const stages = [...new Set([1, ...HS.STAGE_HP].map((hp) => stageOf(boss, hp)))];
  const kind = (lane) => (lane === 'sub' ? 'sub' : lane ? 'lane' : 'bound');
  const fights = [4001, 4002, 4011, 4012, 4021, 4022].map((sd) => {
    const lane = HS.LANES[Math.floor((sd - 4001) / 10)];
    return { ...HS.fuzzRecords(boss, sd, lane), fight: `${lane ? kind(lane) + ' fuzz' : 'fuzz'} ${sd}` };
  });
  for (const lane of HS.LANES) for (const size of HS.SIZES) for (const k of [1, 2, 3]) {
    const sd = 4100 + 100 * HS.LANES.indexOf(lane) + 3 * HS.SIZES.indexOf(size) + k;
    fights.push({ ...HS.boundRecords(boss, sd, size, k, lane), fight: `${kind(lane)} ${sd} ${size}${k}` });
  }
  {
    // a rebuilt fight (fight.js's rebuild): phases 2 and 3 at once, where the fuzz has phase 3, nothing thrown before
    const { recs, end } = HS.fuzzRecords(boss, 4003), p3 = recs.find((r) => r.kind === 'phase' && r.phase === 3).at;
    fights.push({ recs: [{ kind: 'size', size: 'L', at: OPEN_F }, { kind: 'phase', phase: 2, at: p3 }, { kind: 'phase', phase: 3, at: p3 }, ...recs.filter((r) => r.kind !== 'size' && r.kind !== 'phase' && atOf(r) > p3)], end, fight: 'rebuilt 4003' });
  }
  const moments = [], count = { S: 0, M: 0, L: 0, mega: 0 }, lanes = HS.laneShare(fights.map((f) => f.recs));
  for (const [n, f] of fights.entries()) {
    const more = f.recs.slice();
    for (let tm = START_F + 3500 + 1000 * n, j = n; tm < f.end; tm += 7000, j++) more.push({ kind: 'stage', stage: stages[j % stages.length], at: tm });
    const recs = inOrder(more), s = scriptFrom(boss, recs);
    for (let tm = START_F + 41 + 17 * n; tm < f.end; tm += 173) {
      const p = poseAt(s, tm), form = p.mega ? 'mega' : p.size;
      moments.push({ s, recs, t: tm, form, key: boundKey(s, tm), stage: p.stage, fight: f.fight });
      count[form]++;
    }
  }
  const out = { stages, moments, count, lanes };
  FUZZ.set(boss, out);
  return out;
}

// The shot test's bound (ruling C10-N32 (1); shot-state.js outsideBound, hit-volumes.js HIT[boss].bound): on the
// fuzz fights the interceptor's answer with the bound is its answer without it, point for point, the contact it
// reports too. At least 10^5 points a boss form, every bound group and damage stage among them, one in ten or more
// within 1 U of the group's box edge, some inside the boss, and a quarter or more of the fights' thrown attacks out in
// the extension lanes and of their body attacks with a substitute. The test is skipped exactly for the points
// outside the box (no pose is asked for), and for a good share of them; a minion and the roof gaps answer the same
// either way.
t('the shot test\'s bound changes no interceptor answer', () => {
  const U = HS.U, N = 100000;
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (const boss of HS.BOSS_IDS) {
    seed = 11 + 997 * HS.BOSS_IDS.indexOf(boss);
    const forms = HIT[boss], bound = forms.bound;
    assert.ok(bound && HS.BOUND_KEYS.every((k) => Array.isArray(bound[k])), `${boss}: hit-volumes.js has no bound for every group`);
    const { stages, moments, count, lanes } = boundFuzz(boss);
    assert.ok(lanes.lane >= HS.BOUND_LANE_MIN * lanes.thrown, `${boss}: the fuzz fights throw ${lanes.lane} of their ${lanes.thrown} thrown attacks at the extension lanes (at least ${HS.BOUND_LANE_MIN})`);
    assert.ok(lanes.sub >= HS.BOUND_LANE_MIN * lanes.body, `${boss}: the fuzz fights throw ${lanes.sub} of their ${lanes.body} body attacks with a substitute (at least ${HS.BOUND_LANE_MIN})`);
    // the interceptor two ways: the server's view, and the same view with the volumes' bound taken out
    const noBound = { [boss]: Object.fromEntries(Object.entries(forms).filter(([k]) => k !== 'bound')) };
    const arenaId = BOSSES[boss].arena;
    let asked = 0;
    const viewOf = (s, H, counted) => ({ bossId: boss, s, poseAt: counted ? (sc, tm) => { asked++; return poseAt(sc, tm); } : poseAt, weakSpotAt, HIT: H });
    const per = Object.fromEntries(HS.FORMS.map((f) => [f, Math.ceil((N * 1.02) / Math.max(1, count[f]))]));
    const tally = Object.fromEntries(HS.FORMS.map((f) => [f, { n: 0, edge: 0, skipped: 0, hits: 0 }]));
    const seen = { key: new Set(), stage: new Set() };
    for (const m of moments) {
      const b = bound[m.key], q = tally[m.form];
      assert.ok(b, `${boss} ${m.t}: boundKey ${m.key} names no group of the bound`);
      seen.key.add(m.key); seen.stage.add(m.stage);
      const circles = bossCirclesAt(viewOf(m.s, noBound, false), m.t);
      const minion = { id: 'm1', x: (b[0] + b[1]) / 2 + 9 * U * (rnd() - 0.5), y: b[3] - U, r: 0.4 * U };
      const minions = () => [minion];
      const contacts = [[], []];
      const withB = makeIntercept({ arenaId, script: viewOf(m.s, HIT, true), minions, t0: m.t, onContact: (p, i, c) => contacts[0].push(c) });
      const without = makeIntercept({ arenaId, script: viewOf(m.s, noBound, false), minions, t0: m.t, onContact: (p, i, c) => contacts[1].push(c) });
      for (let k = 0; k < per[m.form]; k++) {
        let x, y;
        const r = rnd();
        if (r < 0.35) { x = rnd() * WB_W; y = -0.6 * WB_H + rnd() * 1.6 * WB_H; }
        else if (r < 0.7) {
          // within 1 U of the box's edge, on either side of it
          const side = Math.floor(rnd() * 4), d = (rnd() * 2 - 1) * U;
          if (side < 2) { x = b[side] + d; y = b[2] - U + rnd() * (b[3] - b[2] + 2 * U); }
          else { y = b[side] + d; x = b[0] - U + rnd() * (b[1] - b[0] + 2 * U); }
        } else if (circles.length) {
          const c = circles[Math.floor(rnd() * circles.length)], a = rnd() * 2 * Math.PI, d = rnd() * (c.r + U);
          x = c.x + d * Math.cos(a); y = c.y + d * Math.sin(a);
        } else { x = b[0] + rnd() * (b[1] - b[0]); y = b[2] + rnd() * (b[3] - b[2]); }
        const out = x < b[0] || x > b[1] || y < b[2] || y > b[3];
        const edge = Math.min(Math.abs(x - b[0]), Math.abs(x - b[1]), Math.abs(y - b[2]), Math.abs(y - b[3])) <= U;
        const before = asked, got = withB(x, y, 0, null), skipped = asked === before, want = without(x, y, 0, null);
        assert.equal(got, want, `${boss} ${m.key} t ${m.t} (${x}, ${y}): the interceptor's answer with the bound`);
        assert.deepEqual(contacts[0], contacts[1], `${boss} ${m.key} t ${m.t} (${x}, ${y}): the contact with the bound`);
        assert.equal(skipped, out, `${boss} ${m.key} t ${m.t} (${x}, ${y}): the test ${skipped ? 'skipped' : 'made'} for a point ${out ? 'outside' : 'inside'} the box ${JSON.stringify(b)}`);
        if (contacts[1].length && contacts[1][0].kind === 'boss') q.hits++;
        contacts[0].length = 0; contacts[1].length = 0;
        q.n++; if (edge) q.edge++; if (skipped) q.skipped++;
      }
    }
    for (const f of HS.FORMS) {
      const q = tally[f];
      assert.ok(q.n >= N, `${boss} ${f}: ${q.n} points (at least ${N})`);
      assert.ok(q.edge >= 0.1 * q.n, `${boss} ${f}: ${q.edge} of ${q.n} points within 1 U of the box edge (at least one in ten)`);
      assert.ok(q.skipped >= 0.2 * q.n, `${boss} ${f}: the bound skips ${q.skipped} of ${q.n} points (at least one in five)`);
      assert.ok(q.hits >= 0.02 * q.n, `${boss} ${f}: ${q.hits} of ${q.n} points touch the boss (at least one in fifty)`);
    }
    assert.deepEqual([...seen.key].sort(), [...HS.BOUND_KEYS].sort(), `${boss}: the bound groups the fuzz reaches`);
    assert.deepEqual([...seen.stage].sort(), [...stages].sort(), `${boss}: the damage stages the fuzz reaches`);
    console.log(`  note -- ${boss}: ${lanes.lane} of ${lanes.thrown} thrown attacks out in the lanes, ${lanes.sub} of ${lanes.body} body attacks with a substitute; ${HS.FORMS.map((f) => `${f} ${tally[f].n} points, ${(100 * tally[f].edge / tally[f].n).toFixed(0)}% within 1 U of the edge, ${(100 * tally[f].skipped / tally[f].n).toFixed(0)}% skipped, ${tally[f].hits} hits`).join('; ')}`);
  }
});

// One art evaluation for poseAt and weakSpotAt (ruling C10-N32 (1); boss-script.js artAt, and the rig the Scorpion,
// the Hydra and Stormwing place once an art pose): on one in four of the fuzz fights' moments, in time order on each
// fight's one script, the pose (its bones read whole) and the weak spot, asked in either order and the pose again,
// are those of separate evaluations, each on a script of its own made from the same records, nothing kept between
// them. And on one in sixteen, after a record at or before the moment (a size step, an attack that moves the boss,
// a phase, the merge, a damage stage: each a new pose generation), the same script's answers at the same moment are
// a fresh script's with that record too, and most such records change them.
t('poseAt and weakSpotAt share one art evaluation and answer as separate ones', () => {
  const whole = (p) => ({ ...p, bones: p.bones });
  const KINDS = ['size', 'atk', 'phase', 'mega', 'stage'];
  for (const boss of HS.BOSS_IDS) {
    const { stages, moments } = boundFuzz(boss);
    const made = Object.fromEntries(KINDS.map((k) => [k, 0])), changed = { ...made };
    let n = 0;
    for (const [i, m] of moments.entries()) {
      if (i % 4) continue;
      const order = (i / 4) % 3, at = `${boss} t ${m.t} (${m.key}, stage ${m.stage})`;
      let p, w;
      if (order === 1) { w = weakSpotAt(m.s, m.t); p = whole(poseAt(m.s, m.t)); }
      else { p = whole(poseAt(m.s, m.t)); w = weakSpotAt(m.s, m.t); }
      if (order === 2) assert.deepEqual(whole(poseAt(m.s, m.t)), p, `${at}: the pose asked again`);
      assert.deepEqual(p, whole(poseAt(scriptFrom(boss, m.recs), m.t)), `${at}: the pose, against a separate evaluation`);
      assert.deepEqual(w, weakSpotAt(scriptFrom(boss, m.recs), m.t), `${at}: the weak spot, against a separate evaluation`);
      n++;
      if (i % 16) continue;
      // a record at or before the moment, on a script that has just answered at it
      const kind = KINDS[(i / 16) % KINDS.length], p0 = p.mega ? 'mega' : p.phase;
      let rec = null;
      if (kind === 'size') rec = { kind: 'size', size: p.size === 'L' ? 'M' : p.size === 'M' ? 'L' : 'M', at: m.t - 1 };
      else if (kind === 'phase' && p0 !== 'mega' && p0 < 3) rec = { kind: 'phase', phase: p0 + 1, at: m.t - 9 };
      else if (kind === 'mega' && p0 !== 'mega') rec = { kind: 'mega', at: m.t - 9 };
      else if (kind === 'stage') rec = { kind: 'stage', stage: stages[(stages.indexOf(m.stage) + 1) % stages.length], at: m.t - 1 };
      else if (kind === 'atk') {
        // the fight's own attack nearest the moment that moves the boss, thrown again 0.4 s before it
        let near = null;
        for (const r of m.recs) if (r.kind === 'atk' && MOVES[r.a.weapon] === true && (!near || Math.abs(r.a.t0 - m.t) < Math.abs(near.t0 - m.t))) near = r.a;
        assert.ok(near, `${at}, fight ${m.fight}: no attack of the fight moves the boss, so there is no attack record to throw at the moment`);
        const d = m.t - 400 - near.t0;
        rec = { kind: 'atk', a: { ...near, id: 90000 + i, t0: near.t0 + d, markerAt: near.markerAt + d, impactAt: near.impactAt + d } };
        delete rec.a.track; delete rec.a.lockAt;
      }
      if (!rec) continue;
      const s2 = scriptFrom(boss, m.recs), q0 = whole(poseAt(s2, m.t)), v0 = weakSpotAt(s2, m.t), g0 = s2.records.gen;
      applyRecord(s2, rec);
      assert.equal(s2.records.gen, g0 + 1, `${at}: a ${kind} record's pose generation`);
      let q1, v1;
      if (i % 32) { q1 = whole(poseAt(s2, m.t)); v1 = weakSpotAt(s2, m.t); } else { v1 = weakSpotAt(s2, m.t); q1 = whole(poseAt(s2, m.t)); }
      const recs = m.recs.concat([rec]);
      assert.deepEqual(q1, whole(poseAt(scriptFrom(boss, recs), m.t)), `${at}: the pose after a ${kind} record, against a separate evaluation`);
      assert.deepEqual(v1, weakSpotAt(scriptFrom(boss, recs), m.t), `${at}: the weak spot after a ${kind} record, against a separate evaluation`);
      made[kind]++;
      if (!isDeepStrictEqual(q0, q1) || !isDeepStrictEqual(v0, v1)) changed[kind]++;
    }
    for (const k of KINDS) assert.ok(made[k] >= 20 && changed[k] >= 0.5 * made[k], `${boss}: ${changed[k]} of ${made[k]} ${k} records change the answers at their moment (at least 20 records, half of them changing it)`);
    console.log(`  note -- ${boss}: ${n} moments asked both ways; records at the moment ${KINDS.map((k) => `${k} ${changed[k]} of ${made[k]} changing it`).join(', ')}`);
  }
});

if (failed) { console.error(`${failed} FAILED`); process.exit(1); }
console.log('all wb_shells checks passed');
