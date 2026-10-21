// game-core's World Boss options (Plan S task S1; spec 5.7; the plan's
// resolutions R1 and R2). Headless: game-core is a pure module.
//
// The World Boss fight runs on the same simulateShot every mode uses, so the
// server, every client and the tuning harness all fly a shell the same way.
// It needs seven things the other modes never did: the arena's own gravity, the
// Black Sun's gravity wells, a world of its own size, an interceptor that stops
// a shell on the boss, a minion or a roof gap, air bursts that dig nothing, an
// end recorded on each projectile, and the crater function itself, exported so
// craters are dug when a shell arrives rather than when it is fired.
//
// Each option is off unless the state asks for it, and off must mean the
// duel, the free-for-all, Boss Fight, Aliens and Golf are unchanged to the
// byte. The first case holds that against hashes recorded before game-core.js
// was edited (tools/worldboss/core-golden.mjs, run at b7b767c, whose
// game-core.js is ceef0a4's file unchanged). The rest prove each option does
// what the fight relies on, with the numbers the spec gives.
//
// Each case passes or fails as a whole; the summary counts cases.
import { readFileSync } from 'node:fs';
// A namespace import on purpose: before deform was exported a named import
// would stop the whole file at load, and the cases that do not need it would
// never report.
import * as core from '../public/game-core.js';
import { goldenHashes } from '../tools/worldboss/core-golden.mjs';

const { WEAPONS, WORLD_W, WORLD_H, LAVA_Y, simulateShot, aiShot, generateTerrain, spawnTanks } = core;

let passed = 0, failed = 0;
function check(name, fn) {
  const bad = [];
  const ok = (cond, label) => { if (!cond) bad.push(label); return !!cond; };
  try { fn(ok); } catch (e) { bad.push(`threw: ${(e && e.stack) || e}`); }
  if (bad.length) {
    failed++;
    const shown = bad.slice(0, 8).join('\n      ');
    console.log(`FAIL ${name}\n      ${shown}${bad.length > 8 ? `\n      ... and ${bad.length - 8} more` : ''}`);
  } else {
    passed++;
    console.log(`ok   ${name}`);
  }
}
const eq = (ok, got, want, label) => ok(Object.is(got, want), `${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const same = (ok, got, want, label) => ok(JSON.stringify(got) === JSON.stringify(want), `${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

// The World Boss world is 49,800 x 5,520 and its terrain an Int16Array of
// 49,801 heights. These cases use that shape, flat at y 4,000.
const FLAT = 4000;
const flat = (n = 49801) => new Int16Array(n).fill(FLAT);
// The firer as the fight gives it to game-core: a wreck, so its own shells
// fly through it and damage nobody (spec 5.7, "The firer's tank").
const wreck = (x, y = FLAT) => ({ x, y, scale: 1, facing: 1, alive: false });
const last = (path) => path[path.length - 1];
const CANNON_45 = { by: 0, weapon: 'cannon', angle: 45, power: 60, dir: 1 };
// The first column where two terrains differ, or -1.
const firstDiff = (a, b) => {
  if (a.length !== b.length) return 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
};
// An interceptor that answers null (fly on) and remembers every question.
const recorder = () => {
  const calls = [];
  return { calls, fn: (x, y, i, p) => { calls.push({ x, y, i, p }); return null; } };
};

// The interceptor's questions against the result (spec 5.7 item 4, R2): p is
// the projectile's index in result.projectiles, and i is its playback index,
// its start offset (its `delay`) plus the point's number in its own path, so
// path[i - delay] is the point asked about, exactly as recorded. It is asked
// at every sampled point; point 0 (where the projectile starts) and the
// point it ends on are not samples, so a projectile that flies to a normal
// end is asked exactly path.length - 2 times, about points 1, 2, 3 and on.
// Golf's bounces add points that are not samples either, so for a bouncing
// club only the order and the points themselves are checked.
function checkCalls(ok, result, calls, label, exact = true) {
  const P = result.projectiles;
  const byP = new Map();
  for (const c of calls) {
    if (!(Number.isInteger(c.p) && c.p >= 0 && c.p < P.length)) { ok(false, `${label}: p ${c.p} is not an index into ${P.length} projectiles`); return; }
    if (!byP.has(c.p)) byP.set(c.p, []);
    byP.get(c.p).push(c);
  }
  P.forEach((q, k) => {
    const mine = byP.get(k) || [];
    const delay = q.delay || 0;
    if (exact) ok(mine.length === q.path.length - 2, `${label}: projectile ${k} was asked ${mine.length} times for a path of ${q.path.length} points (want ${q.path.length - 2})`);
    else ok(mine.length <= q.path.length - 2, `${label}: projectile ${k} was asked ${mine.length} times for a path of ${q.path.length} points`);
    let prev = 0;
    mine.forEach((c, n) => {
      const j = c.i - delay;
      if (exact) ok(j === n + 1, `${label}: projectile ${k}'s question ${n} has i ${c.i}, want delay ${delay} + point ${n + 1}`);
      else ok(j > prev, `${label}: projectile ${k}'s questions are out of order (point ${j} after ${prev})`);
      prev = j;
      const pt = q.path[j];
      ok(pt && pt[0] === c.x && pt[1] === c.y, `${label}: projectile ${k} was asked about (${c.x}, ${c.y}) at i ${c.i}, but its point ${j} is ${JSON.stringify(pt)}`);
    });
  });
}

check('defaults: every weapon output identical to ceef0a4', (ok) => {
  const golden = JSON.parse(readFileSync(new URL('./fixtures/game-core-golden.json', import.meta.url), 'utf8'));
  const keys = Object.keys(golden);
  eq(ok, keys.length, 600, 'keys in the golden record (25 weapons x 24 shots)');
  const now = goldenHashes();
  ok(Object.keys(now).length === keys.length && keys.every((k) => k in now), 'the grid today does not have the golden record\'s keys');
  const moved = keys.filter((k) => now[k] !== golden[k]);
  ok(moved.length === 0, `${moved.length} of ${keys.length} shots no longer match the record made before the edit: ${moved.slice(0, 6).join(', ')}`);
  // Spelled out at their defaults the options are the same as absent, so the
  // fight's state builder may always pass them.
  const spelled = goldenHashes({ gravityMul: 1, wells: [], bounds: { w: WORLD_W, h: WORLD_H } });
  const moved2 = keys.filter((k) => spelled[k] !== golden[k]);
  ok(moved2.length === 0, `with gravityMul 1, no wells and the usual bounds spelled out, ${moved2.length} shots differ: ${moved2.slice(0, 6).join(', ')}`);
});

check('gravityMul 0.42 lengthens a 45-degree cannon shot', (ok) => {
  const X = 2000;
  // The shot's reach from the tank; on flat ground 1 / 0.42 is about 2.38.
  const reach = (extra) => last(simulateShot({ terrain: flat(), tanks: [wreck(X)], ...extra }, CANNON_45).projectiles[0].path)[0] - X;
  const earth = reach({}), lunar = reach({ gravityMul: 0.42 });
  ok(lunar > earth * 2.2, `at gravityMul 0.42 the cannon reaches ${lunar}, under 2.2 x the ${earth} it reaches at 1`);
  // A weapon's own gravityMul still applies on top: the Railgun's 0.35 and the
  // arena's 0.42 multiply, so its apex rises 1 / 0.42 times as high as the
  // Railgun's own, not to where 0.42 alone would put it.
  const rise = (extra) => {
    const path = simulateShot({ terrain: flat(), tanks: [wreck(X)], ...extra }, { by: 0, weapon: 'railgun', angle: 45, power: 30, dir: 1 }).projectiles[0].path;
    return path[0][1] - Math.min(...path.map((q) => q[1]));
  };
  const ratio = rise({ gravityMul: 0.42 }) / rise({});
  ok(Math.abs(ratio - 1 / 0.42) < 0.01 * (1 / 0.42), `the Railgun's apex rises ${ratio.toFixed(4)} times as high at gravityMul 0.42; both multipliers applied gives ${(1 / 0.42).toFixed(4)}`);
});

check('wells bend a shell toward the well', (ok) => {
  const X = 2000;
  const well = { x: X + 6000, y: 2000, g: 1800, r: 2400 };
  const path = (wells) => simulateShot({ terrain: flat(), tanks: [wreck(X)], ...(wells ? { wells } : {}) }, CANNON_45).projectiles[0].path;
  const nearest = (p) => Math.min(...p.map(([x, y]) => Math.hypot(x - well.x, y - well.y)));
  const without = path(null), pulled = path([well]);
  ok(nearest(without) < well.r, `precondition: the shell passes ${nearest(without).toFixed(1)} from the well, outside its reach of ${well.r}`);
  ok(nearest(pulled) < nearest(without), `with the well the shell passes ${nearest(pulled).toFixed(1)} from it, not nearer than ${nearest(without).toFixed(1)} without`);
  // A well acts only within r: one the shell never comes near leaves the
  // flight exactly as it was.
  same(ok, path([{ ...well, r: 100 }]), without, 'a well whose r the shell never enters still moved it');
});

check('bounds: bottom exit uses bounds.h', (ok) => {
  const X = 2000;
  const terrain = flat();
  for (let x = 9000; x < terrain.length; x++) terrain[x] = 9000;   // the far columns drop below the World Boss world's floor
  const run = (extra) => simulateShot({ terrain: terrain.slice(), tanks: [wreck(X)], intercept: () => null, ...extra }, CANNON_45).projectiles[0];
  const wb = run({ bounds: { w: 49800, h: 5520 } });
  const y = last(wb.path)[1];
  ok(wb.end === 'exit' && y > 5520 && y < 5600, `in a world 5,520 high the shell ends '${wb.end}' at y ${y}; want 'exit' just past 5,520`);
  const usual = run({});
  ok(usual.end === 'ground' && last(usual.path)[1] === 9000, `with the usual bounds the shell should land on the ground at 9,000: '${usual.end}' at ${last(usual.path)[1]}`);
});

check('bounds: air strike clamps bombers to bounds.w - 50', (ok) => {
  // Aimed back over the turret (dir -1, 120 degrees) the beacon flies right,
  // and the bombers run in from its right, 2,400 out: past the world's edge,
  // so the clamp decides where they start.
  const X = 46000, bounds = { w: 49800, h: 5520 };
  let r = null;
  for (let power = 20; power <= 70 && !r; power += 0.5) {
    const res = simulateShot({ terrain: flat(), tanks: [wreck(X)], bounds }, { by: 0, weapon: 'airstrike', angle: 120, power, dir: -1 });
    const bx = last(res.projectiles[0].path)[0];
    if (res.projectiles.length === 6 && bx >= 49300 && bx <= 49700) r = res;
  }
  if (!ok(r, 'precondition: no power put the beacon down between x 49,300 and 49,700')) return;
  const starts = r.projectiles.slice(1).map((b) => b.path[0][0]);
  ok(starts.every((x) => x <= 49750), `a bomber started past bounds.w - 50 = 49,750: ${starts.join(', ')}`);
  ok(starts.some((x) => x === 49750), `no bomber started at bounds.w - 50 = 49,750 (starts ${starts.join(', ')}); WORLD_W - 50 is ${WORLD_W - 50}`);
});

check('bounds: aiShot off-map test uses bounds.w', (ok) => {
  const terrain = flat();
  const tanks = [{ x: 4000, y: FLAT, alive: true }, { x: 24000, y: FLAT, alive: true }];
  // aiShot adds aim noise from Math.random; at 0.5 the noise is exactly zero,
  // so it returns its best solution and the result is the same every run.
  const realRandom = Math.random;
  Math.random = () => 0.5;
  try {
    const usual = aiShot(terrain, tanks, 0, 'hard', 1);
    const spelled = aiShot(terrain, tanks, 0, 'hard', 1, 'cannon', { w: WORLD_W, h: WORLD_H });
    const small = aiShot(terrain, tanks, 0, 'hard', 1, 'cannon', { w: 20000, h: 5520 });
    const landX = (s) => last(simulateShot({ terrain: terrain.slice(), tanks: structuredClone(tanks) },
      { by: 0, weapon: s.weapon, angle: s.angle, power: s.power, dir: s.dir }).projectiles[0].path)[0];
    same(ok, spelled, usual, 'aiShot with the default bounds spelled out');
    ok(landX(usual) > 20000, `precondition: with the usual bounds the solution lands at ${landX(usual)}, short of the target at 24,000`);
    ok(landX(small) <= 20000, `with bounds.w 20,000 aiShot returned ${JSON.stringify(small)}, which lands at ${landX(small)}, past 20,000`);
  } finally {
    Math.random = realRandom;
  }
});

check('intercept: playback index of a cluster bomblet', (ok) => {
  const rec = recorder();
  const r = simulateShot({ terrain: flat(), tanks: [wreck(4000)], intercept: rec.fn }, { by: 0, weapon: 'cluster', angle: 60, power: 60, dir: 1 });
  const P = r.projectiles;
  if (!ok(P.length === 6, `want the shell and 5 bomblets, got ${P.length} projectiles`)) return;
  const parentLen = P[0].path.length;
  for (let k = 0; k < 5; k++) {
    const child = P[k + 1];
    eq(ok, child.delay, parentLen, `bomblet ${k}'s delay`);
    same(ok, child.path[0], last(P[0].path), `bomblet ${k} starts where the shell burst`);
    const mine = rec.calls.filter((c) => c.p === k + 1);
    // The bomblet's point 0 plays at index parentLen, one after the shell's
    // last point; its first sampled point, point 1, is asked about at
    // parentLen + 1.
    ok(mine.length > 0 && mine[0].i === parentLen + 1, `bomblet ${k} (p ${k + 1}) was first asked at i ${mine.length ? mine[0].i : 'never'}, want parentLen ${parentLen} + 1`);
    // endIndex counts in the bomblet's own path, not from the shot's start:
    // the server queues its arrival at delay + endIndex (spec 5.7).
    eq(ok, child.endIndex, child.path.length - 1, `bomblet ${k}'s endIndex`);
  }
  ok(rec.calls.some((c) => c.p === 0), 'the shell itself was never asked about');
  checkCalls(ok, r, rec.calls, 'cluster');
});

check('intercept: air strike bomb k starts at parentLen + 72 + 12k', (ok) => {
  const rec = recorder();
  const r = simulateShot({ terrain: flat(), tanks: [wreck(4000)], intercept: rec.fn }, { by: 0, weapon: 'airstrike', angle: 45, power: 60, dir: 1 });
  const P = r.projectiles;
  if (!ok(P.length === 6, `want the beacon and 5 bombs, got ${P.length} projectiles`)) return;
  const parentLen = P[0].path.length;
  for (let k = 0; k < 5; k++) {
    const start = parentLen + 72 + 12 * k;
    eq(ok, P[1 + k].delay, start, `bomb ${k}'s delay`);
    const mine = rec.calls.filter((c) => c.p === 1 + k);
    ok(mine.length > 0 && mine[0].i === start + 1, `bomb ${k} (p ${1 + k}) was first asked at i ${mine.length ? mine[0].i : 'never'}, want ${start} + 1`);
    eq(ok, P[1 + k].endIndex, P[1 + k].path.length - 1, `bomb ${k}'s endIndex (its own last point, not counted from the shot's start)`);
  }
  checkCalls(ok, r, rec.calls, 'air strike');
});

check('intercept burst ends the path at the contact, end "burst", no crater', (ok) => {
  const X = 4000, E = 15000;
  const ground = flat();
  let at = null;
  // Burst at the first sampled point past x 14,700, on the way down toward a
  // live tank at 15,000: in the air, about 1,200 above the ground.
  const intercept = (x, y, i, p) => {
    if (at || x < 14700) return null;
    at = { x, y, i, p };
    return 'burst';
  };
  const state = { terrain: ground.slice(), tanks: [wreck(X), { x: E, y: FLAT, alive: true }], intercept };
  const r = simulateShot(state, CANNON_45);
  const q = r.projectiles[0];
  if (!ok(at, 'the interceptor never saw the shell pass x 14,700')) return;
  eq(ok, q.end, 'burst', 'end');
  eq(ok, q.endIndex, at.i, 'endIndex is the i of the contact (the shell starts at 0)');
  eq(ok, q.endIndex, q.path.length - 1, 'endIndex is the path\'s last point');
  same(ok, last(q.path), [at.x, at.y], 'the path ends at the contact');
  ok(q.det && q.det.x === at.x && q.det.y === at.y && q.det.kind === 'crater' && q.det.noCrater === true,
    `the detonation should be the cannon's, at the contact, marked noCrater: ${JSON.stringify(q.det)}`);
  eq(ok, firstDiff(state.terrain, ground), -1, 'first terrain column the air burst changed');
  ok(r.damage[1] > 0, `an air burst still deals its splash: the tank below took ${r.damage[1]}`);
  same(ok, q.blast, { dmg: 25, r: 750, dig: 0 }, 'blast');
  // Napalm bomblets bursting in the air leave no scorch; on the ground they do.
  const napalm = (extra) => simulateShot({ terrain: ground.slice(), tanks: [wreck(X)], ...extra }, { by: 0, weapon: 'napalm', angle: 45, power: 60, dir: 1 });
  ok(napalm({}).newScorches.length > 0, 'precondition: napalm on the ground scorches it');
  const nb = napalm({ intercept: (x, y, i, p) => (p > 0 ? 'burst' : null) });
  eq(ok, nb.newScorches.length, 0, 'scorch marks left by napalm bomblets that burst in the air');
  ok(nb.projectiles.length === 9 && nb.projectiles.slice(1).every((b) => b.end === 'burst' && b.det && b.det.noCrater === true),
    `every napalm bomblet should end 'burst' with noCrater: ${JSON.stringify(nb.projectiles.slice(1).map((b) => [b.end, b.det && b.det.noCrater]))}`);
});

check('intercept vanish ends with no detonation', (ok) => {
  const X = 4000;
  const ground = flat();
  let at = null;
  const intercept = (x, y, i, p) => {
    if (at || x < 6800) return null;
    at = { x, y, i, p };
    return 'vanish';
  };
  const state = { terrain: ground.slice(), tanks: [wreck(X), { x: 7000, y: FLAT, alive: true }], intercept };
  const r = simulateShot(state, CANNON_45);
  const q = r.projectiles[0];
  if (!ok(at, 'the interceptor never saw the shell pass x 6,800')) return;
  eq(ok, q.end, 'vanish', 'end');
  eq(ok, q.det && q.det.kind, 'none', 'the detonation kind');
  ok(q.det && q.det.x === at.x && q.det.y === at.y, `the 'none' record should sit where the shell vanished: ${JSON.stringify(q.det)}`);
  eq(ok, q.endIndex, at.i, 'endIndex is the i where it vanished');
  same(ok, last(q.path), [at.x, at.y], 'the path ends where it vanished');
  eq(ok, firstDiff(state.terrain, ground), -1, 'first terrain column a vanished shell changed');
  ok(r.damage.every((d) => d === 0), `a vanished shell dealt damage: ${r.damage}`);
  same(ok, q.blast, { dmg: 0, r: 0, dig: 0 }, 'blast of a shell that vanished');
  // A gas shell that vanishes leaves no cloud behind it.
  const gas = (extra) => simulateShot({ terrain: ground.slice(), tanks: [wreck(X)], ...extra }, { ...CANNON_45, weapon: 'gas' });
  ok(gas({}).newHazards.length === 1, 'precondition: a gas shell on the ground leaves a cloud');
  eq(ok, gas({ intercept: (x) => (x >= 6800 ? 'vanish' : null) }).newHazards.length, 0, 'clouds left by a gas shell that vanished');
});

check('end per projectile: ground and exit', (ok) => {
  const g = simulateShot({ terrain: flat(), tanks: [wreck(4000)], intercept: () => null }, CANNON_45).projectiles[0];
  eq(ok, g.end, 'ground', 'a shell that lands');
  eq(ok, g.endIndex, g.path.length - 1, 'its endIndex');
  eq(ok, last(g.path)[1], FLAT, 'where it landed');
  const e = simulateShot({ terrain: flat(), tanks: [wreck(45000)], intercept: () => null }, { ...CANNON_45, power: 80 }).projectiles[0];
  eq(ok, e.end, 'exit', 'a shell off the right edge');
  ok(last(e.path)[0] > 49800, `the exiting shell's last point ${last(e.path)[0]} is not past the right edge`);
  eq(ok, e.endIndex, e.path.length - 1, 'its endIndex');
  // R1: without an interceptor none of the three fields exists.
  const plain = simulateShot({ terrain: flat(), tanks: [wreck(4000)] }, CANNON_45).projectiles[0];
  ok(!('end' in plain) && !('endIndex' in plain) && !('blast' in plain), `without an interceptor a projectile carries ${Object.keys(plain).join(', ')}`);
});

check('blast carries dmg, r and dig', (ok) => {
  const shoot = (weapon) => simulateShot({ terrain: flat(), tanks: [wreck(4000)], intercept: () => null }, { ...CANNON_45, weapon });
  same(ok, shoot('cannon').projectiles[0].blast, { dmg: 25, r: 750, dig: 0 }, 'cannon blast');
  same(ok, shoot('buster').projectiles[0].blast, { dmg: 30, r: 1000, dig: 1000 * 0.8 * 0.85 }, 'Bunker Buster blast');
  const cl = shoot('cluster').projectiles;
  ok(cl.length === 6, `want the shell and 5 bomblets, got ${cl.length}`);
  cl.slice(1).forEach((b, k) => same(ok, b.blast, { dmg: 14, r: 570, dig: 0 }, `cluster bomblet ${k} blast`));
  // The shell itself bursts at its apex into the bomblets and deals nothing.
  eq(ok, cl[0].end, 'burst', 'a cluster shell splitting at its apex');
  same(ok, cl[0].blast, { dmg: 0, r: 0, dig: 0 }, 'cluster shell blast');
  const air = shoot('airstrike').projectiles;
  same(ok, air[0].blast, { dmg: 0, r: 0, dig: 0 }, 'air strike beacon blast');
  air.slice(1).forEach((b, k) => same(ok, b.blast, { dmg: 15, r: 630, dig: 0 }, `air strike bomb ${k} blast`));
});

check('firer as a wreck: shell passes through, no damage', (ok) => {
  const X = 10000;
  // Straight up: the shell falls back down through its own hull.
  const up = { by: 0, weapon: 'cannon', angle: 90, power: 30, dir: 1 };
  const r = simulateShot({ terrain: flat(), tanks: [{ x: X, y: FLAT, scale: 1, facing: 1, alive: false }], intercept: () => null }, up);
  const q = r.projectiles[0];
  eq(ok, r.damage[0], 0, 'damage to the firer');
  eq(ok, q.end, 'ground', 'end');
  const [lx, ly] = last(q.path);
  ok(Math.abs(lx - X) < 373 && ly === FLAT, `the shell should come down through the hull to the ground at ${FLAT}: it ended at (${lx}, ${ly})`);
  // The same shot from a live tank stops on its roof and hurts it.
  const live = simulateShot({ terrain: flat(), tanks: [{ x: X, y: FLAT, scale: 1, facing: 1, alive: true }] }, up);
  ok(live.damage[0] > 0 && last(live.projectiles[0].path)[1] < FLAT - 100, `precondition: from a live tank the shell should stop on its roof (${JSON.stringify(last(live.projectiles[0].path))}, damage ${live.damage[0]})`);
});

check('deform is exported and is the crater function', (ok) => {
  if (!ok(typeof core.deform === 'function', 'game-core does not export deform')) return;
  // Straight up from a wreck at 10,000: the muzzle is 130 ahead of it and the
  // shell's sideways speed is under 1e-13, so it lands at exactly x 10,130,
  // y 4,000, and a cannon crater there is deform(..., 750 x 0.8, 'crater').
  const X = 10000;
  const sim = flat(), mine = flat();
  const r = simulateShot({ terrain: sim, tanks: [wreck(X)] }, { by: 0, weapon: 'cannon', angle: 90, power: 30, dir: 1 });
  const d = r.projectiles[0].det;
  ok(d && d.x === X + 130 && d.y === FLAT && d.kind === 'crater', `precondition: the shell should land at (${X + 130}, ${FLAT}): ${JSON.stringify(d)}`);
  core.deform(mine, X + 130, FLAT, 750 * 0.8, 'crater', null, { floor: LAVA_Y });
  ok(firstDiff(mine, flat()) >= 0, 'deform dug nothing');
  eq(ok, firstDiff(sim, mine), -1, 'first column where simulateShot\'s crater and deform\'s differ');
});

check('p equals the final index for every weapon', (ok) => {
  const terrain = generateTerrain(4242, 2, 'alpine');
  const tanks = spawnTanks(terrain, 4242, 2);
  ok(WEAPONS.length === 25, `precondition: 25 weapons, found ${WEAPONS.length}`);
  for (const w of WEAPONS) for (const angle of [20, 45, 80]) for (const by of [0, 1]) {
    const shot = { by, weapon: w.id, angle, power: 70, dir: by === 0 ? 1 : -1 };
    const label = `${w.id} ${angle} by ${by}`;
    const rec = recorder();
    const asked = simulateShot({ terrain: terrain.slice(), tanks: structuredClone(tanks), lavaY: LAVA_Y, intercept: rec.fn }, shot);
    checkCalls(ok, asked, rec.calls, label, !w.bounce);
    // An interceptor that always answers null changes nothing but the three
    // fields R1 adds.
    const plain = simulateShot({ terrain: terrain.slice(), tanks: structuredClone(tanks), lavaY: LAVA_Y }, shot);
    const stripped = JSON.parse(JSON.stringify(asked));
    for (const q of stripped.projectiles) { delete q.end; delete q.endIndex; delete q.blast; }
    ok(JSON.stringify(stripped) === JSON.stringify(plain), `${label}: a null-answering interceptor changed the result beyond end, endIndex and blast`);
  }
});

console.log(`game_core_wb: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
