// wb_aim: the World Boss aim solver and computer tanks, headless (Plan S task
// S12; spec 4.4, 4.5, 5.11).
//
// server/worldboss/aim.js finds the angle and power that put a shell on a
// chosen point of the boss under the arena's gravity, with the game's own
// flight step and no terrain, and adds a profile's angle error from a seeded
// stream. server/worldboss/bots.js is the computer tank built on it: the
// Developer test crowd and the tuning harness's players. Whether a shot hits
// is never the solver's to say; the real simulation decides that, so these
// cases hold the solver to game-core's own simulateShot, and the bot to the
// real fight (server/worldboss/fight.js) on the stub boss script.
//
// The case labels and their count (6) are the plan's. Each rule's edges are
// checked inside the case the rule belongs to. Later rulings add their own
// cases beside them: the damage stage in the bot's copy of the boss, and
// what a player can see (ruling C10-N36, task S24b: no shot at a hidden
// body, and the weak-spot share counts only the shots fired while the weak
// spot is exposed), and a weak spot open all the time (ruling C10-N37, task
// S24d: the skilled bot uses its specials on every shot at the Neon Hydra
// and Stormwing, and the typical and poor bots shoot there as they did).
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { makeSuite, makeClock } from './wb/kit.mjs';
import { createFight } from '../server/worldboss/fight.js';
import { makeRng } from '../server/worldboss/rng.js';
import { solveAim, jitter } from '../server/worldboss/aim.js';
import { PROFILES, createBot } from '../server/worldboss/bots.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { simulateShot, surfaceAt, AIM_MIN, AIM_MAX } from '../public/game-core.js';
import { baseTerrain, laneX, gravityMul } from '../public/wb/arena-ground.js';
import { BOSSES, WB_W, WB_H, WB_FX, WB_FW, ENTRANCE_MS, COOLDOWN_MS, DRIVE_TICK_MS, DRIVE_STEP, CRATE_PICK_R, SPECIAL_SHOTS } from '../public/wb/wb-const.js';

const t = makeSuite('wb_aim');
const { ok, eq, near } = t;

const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
const SRC = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ARENA = (boss) => BOSSES[boss].arena;
const ARENAS = ['lunar', 'geode', 'skyline', 'citadel', 'eclipse'];
const BOSS_OF = Object.fromEntries(Object.keys(BOSSES).map((b) => [BOSSES[b].arena, b]));

// ---- The stub boss's two aim points -------------------------------------------------
// The stub (test/fixtures/wb-script-stub.mjs) is a disc of radius 1,000 over the
// middle of the approved frame, its weak circle 500 above the disc's centre.
// Both in world units, as the server converts frame fractions.
const toWorld = (p) => ({ x: WB_FX + p.x01 * WB_FW, y: p.y01 * WB_H });
function stubPoints(arenaId, t0 = 0) {
  const s = STUB.createScript({ bossId: BOSS_OF[arenaId], seed: 1, openAt: 0 });
  return { body: toWorld(STUB.poseAt(s, t0)), weak: toWorld(STUB.weakSpotAt(s, t0)) };
}
// A tank's ground point in its lane, on the arena's untouched ground.
function lanePoint(arenaId, side, lane) {
  const x = laneX(arenaId, side, lane);
  return { x, y: surfaceAt(baseTerrain(arenaId).terrain, x) };
}

// ---- Flying a solution through game-core ----------------------------------------------
// simulateShot with no terrain in the way: the ground is the world's bottom
// edge all across, the firer a wreck the shell passes through, as the World
// Boss flies every shell (shot-state.js), with the arena's gravity.
const FLAT = new Int16Array(WB_W + 1).fill(WB_H);
function flyFlat(from, sol, facing, gm, weapon = 'cannon') {
  const state = {
    terrain: Int16Array.from(FLAT), tanks: [{ x: from.x, y: from.y, scale: 1, alive: false }],
    lavaY: WB_H + 10000, gravityMul: gm, bounds: { w: WB_W, h: WB_H },
  };
  return simulateShot(state, { by: 0, weapon, angle: sol.a / 10, power: sol.p, dir: facing }).projectiles[0].path;
}
// How close a path (a polyline of recorded points) comes to a point.
function closest(path, pt) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [x1, y1] = path[i - 1], [x2, y2] = path[i];
    const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
    const u = L ? Math.max(0, Math.min(1, ((pt.x - x1) * dx + (pt.y - y1) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(x1 + u * dx - pt.x, y1 + u * dy - pt.y));
  }
  return best;
}
// A solution the fire frame takes as it is: a in tenths of a degree, an
// integer over the game's aim range; p a whole power, 1-100 (5.9).
const fireReady = (sol) => !!sol && Number.isInteger(sol.a) && sol.a >= AIM_MIN * 10 && sol.a <= AIM_MAX * 10
  && Number.isInteger(sol.p) && sol.p >= 1 && sol.p <= 100;

// ---- One arena with a computer tank ---------------------------------------------------------
// One arena of `boss` on the stub boss script, its own attacks and waves held
// (the cases lay the markers and put down the minions they need) and its bar
// held at a million, so it neither grows, changes phase nor falls under a
// case. Every frame is kept with the moment it was sent. The bot is player 1,
// given `script` as its boss script (the stub, or the stub watched);
// players are seated in the order given (joins fill left lane 1, right lane
// 1, left lane 2, ...). The fight the bot is given is the real one, watched:
// every fire the bot makes is kept with its answer, and when `crates` is
// given the bot sees the crates it answers instead of the fight's (crates the
// fight never dropped, so a case can put one anywhere).
function botArena({ boss = 'cratermaw', botSeed = 11, profile = 'typical', players = 1, script = STUB, crates = null, rng = null } = {}) {
  const clock = makeClock();
  const frames = [];
  const fight = createFight({
    level: BOSSES[boss].level, idx: 1, seed: 1, openAt: clock.now(), tuning: TUNING,
    script: STUB, volumes: STUB.HIT, out: (frame, to) => frames.push({ at: clock.now(), to, frame }), test: true,
  });
  fight.hooks.holdAttacks();
  fight.hooks.setMax(1e6);
  const fires = [];
  const watched = new Proxy(fight, {
    get(target, k) {
      if (k === 'fire') return (id, shot, now) => { const r = target.fire(id, shot, now); fires.push({ at: now, id, shot: { ...shot }, r }); return r; };
      if (k === 'crates' && crates) return () => crates(target.seatOf(ID(1)));
      const v = Reflect.get(target, k);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  for (let k = 1; k <= players; k++) {
    fight.join({ id: ID(k), name: k === 1 ? 'CPU 1' : `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive', bot: k === 1 }, clock.now());
  }
  const bot = createBot({ id: ID(1), profile, rng: rng || makeRng(botSeed), fight: watched, script, boss });
  const xs = [];          // the bot's tank after every step: [at, x, fuel, drive]
  const A = {
    fight, clock, frames, fires, bot, xs,
    now: () => clock.now(),
    seat: (k) => fight.seatOf(ID(k)),
    // The clock moves on a drive tick at a time (or `every` ms); at each
    // step the fight is brought up to it (unless `botOnly`: then only the
    // bot steps) and the bot looks and acts, as the event steps it.
    run(until, { botOnly = false, every = DRIVE_TICK_MS } = {}) {
      while (clock.now() < until) {
        clock.advance(Math.min(every, until - clock.now()));
        if (!botOnly) fight.step(clock.now());
        bot.step(clock.now());
        const s = fight.seatOf(ID(1));
        xs.push(s ? [clock.now(), s.x, Math.floor(s.fuel), s.d] : [clock.now(), null, null, null]);
      }
      return clock.now();
    },
    ev: (op, ev) => frames.filter((e) => e.frame.op === op && (ev === undefined || e.frame.ev === ev)),
  };
  return A;
}

// ---- 1. Solves a reachable point under normal and lunar gravity -----------------------
t.case('solves a reachable point under normal and lunar gravity', () => {
  // The solver flies the game's own step with its own copies of game-core's
  // flight constants (game-core keeps them to itself), so the copies are
  // held to game-core's source, the way house rule 4 holds app.js's.
  const core = SRC('../public/game-core.js'), aim = SRC('../server/worldboss/aim.js');
  const grab = (src, re) => { const m = src.match(re); return m ? m[1] : null; };
  const mult = (n) => new RegExp(`const ${n}\\s*=\\s*Math\\.round\\(([0-9.]+)\\s*\\*\\s*TANK_R\\)`);
  for (const [name, re] of [
    ['GRAVITY', /const GRAVITY\s*=\s*(\d+)/], ['SPEED_PER_POWER', /const SPEED_PER_POWER\s*=\s*(\d+)/],
    ['DT', /const DT\s*=\s*1\s*\/\s*(\d+)/], ['MAX_T', /const MAX_T\s*=\s*(\d+)/],
    ['BARREL_LEN', mult('BARREL_LEN')], ['BARREL_PIVOT_X', mult('BARREL_PIVOT_X')], ['TANK_CY', mult('TANK_CY')],
  ]) {
    const c = grab(core, re), a = grab(aim, re);
    ok(c !== null && c === a, `aim.js's ${name} is game-core's (game-core ${c}, aim.js ${a})`);
  }
  // The two gravities: the Lunar Rim's 0.42 and every other arena's 1.
  eq([gravityMul('lunar'), gravityMul('geode')], [0.42, 1], 'lunar 0.42, normal 1');
  for (const arenaId of ['lunar', 'geode']) {
    const gm = gravityMul(arenaId);
    const { weak } = stubPoints(arenaId);
    for (const side of [-1, 1]) {
      const from = lanePoint(arenaId, side, 1);
      const sol = solveAim({ from, to: weak, facing: -side, gravityMul: gm, weapon: 'cannon' });
      if (!ok(fireReady(sol), `${arenaId} side ${side} lane 1: a fire-ready solution (${JSON.stringify(sol)})`)) continue;
      const d = closest(flyFlat(from, sol, -side, gm), weak);
      ok(d <= 60, `${arenaId} side ${side} lane 1 -> the weak spot (${weak.x}, ${weak.y.toFixed(1)}): game-core flies it within ${d.toFixed(1)} of it, want 60 or less`);
      // The same solution flown at the other gravity misses: the arena's
      // gravity is in the answer (the fault the spec finds in aiShot).
      const off = closest(flyFlat(from, sol, -side, gm === 1 ? 0.42 : 1), weak);
      ok(off > 60, `${arenaId} side ${side}: flown at the other gravity it misses by ${off.toFixed(0)}`);
    }
  }
  // The solver serves every arena, both sides and every lane, the weak spot
  // and the body: each one game-core flies within 60.
  let worst = 0, n = 0;
  for (const arenaId of ARENAS) {
    const gm = gravityMul(arenaId);
    const pts = stubPoints(arenaId);
    for (const side of [-1, 1]) for (let lane = 1; lane <= 25; lane++) for (const to of [pts.weak, pts.body]) {
      const from = lanePoint(arenaId, side, lane);
      const sol = solveAim({ from, to, facing: -side, gravityMul: gm, weapon: 'cannon' });
      if (!ok(fireReady(sol), `${arenaId} side ${side} lane ${lane}: a fire-ready solution`)) continue;
      worst = Math.max(worst, closest(flyFlat(from, sol, -side, gm), to));
      n++;
    }
  }
  ok(n === 500 && worst <= 60, `all 500 (5 arenas x 2 sides x 25 lanes x 2 points) within 60: worst ${worst.toFixed(1)}`);
  // And the game's step is flown exactly: what is left is the whole-number
  // power and tenth-degree angle the fire frame carries, a few units.
  ok(worst <= 15, `the whole-number rounding costs at most 15: worst ${worst.toFixed(1)}`);
  // A special flies the same arc as the Cannon (none in the World Boss rack
  // has a speed or gravity of its own), and a weapon that has one is solved
  // with it: the Railgun's 1.7 speed and 0.35 gravity.
  const from = lanePoint('geode', -1, 5), { body } = stubPoints('geode');
  const mortar = solveAim({ from, to: body, facing: 1, gravityMul: 1, weapon: 'mortar' });
  eq(mortar, solveAim({ from, to: body, facing: 1, gravityMul: 1, weapon: 'cannon' }), 'the Mortar is solved as the Cannon');
  for (const w of ['railgun', 'wedge']) {
    // The Railgun's 1.7 speed and 0.35 gravity; the Wedge's loft, which
    // turns its heading from the barrel's (game-core loftedAngle).
    const sol = solveAim({ from, to: body, facing: 1, gravityMul: 1, weapon: w });
    if (ok(fireReady(sol), `the ${w} is solved (${JSON.stringify(sol)})`)) {
      const d = closest(flyFlat(from, sol, 1, 1, w), body);
      ok(d <= 60, `and game-core flies the ${w}'s within ${d.toFixed(1)}`);
    }
  }
  // Out of reach: no angle of the four reaches a point 40,000 away, and a
  // point behind the muzzle is not in front of the tank at all.
  eq(solveAim({ from: { x: 400, y: 4300 }, to: { x: 40400, y: 4300 }, facing: 1, gravityMul: 1, weapon: 'cannon' }), null, 'out of reach: null');
  eq(solveAim({ from: { x: 24000, y: 4300 }, to: { x: 23000, y: 3000 }, facing: 1, gravityMul: 1, weapon: 'cannon' }), null, 'behind the tank: null');
  // A wrong call is a bug in the caller, never a miss.
  for (const [what, bad] of [
    ['no from', { to: body, facing: 1, gravityMul: 1, weapon: 'cannon' }],
    ['facing 0', { from, to: body, facing: 0, gravityMul: 1, weapon: 'cannon' }],
    ['gravity 0', { from, to: body, facing: 1, gravityMul: 0, weapon: 'cannon' }],
    ['an unknown weapon', { from, to: body, facing: 1, gravityMul: 1, weapon: 'laser' }],
    ['a target that is not a number', { from, to: { x: NaN, y: 1 }, facing: 1, gravityMul: 1, weapon: 'cannon' }],
  ]) {
    let threw = false;
    try { solveAim(bad); } catch (e) { threw = true; }
    ok(threw, `${what}: throws`);
  }
});

// ---- 2. Lane 25 reaches the boss ---------------------------------------------------------
t.case('lane 25 reaches the boss', () => {
  // Left lane 25 stands at 600, the world's far left; the stub's body is at
  // 24,900, 24,300 away, the farthest any lane is from the boss.
  eq([laneX('geode', -1, 25), stubPoints('geode').body.x], [600, 24900], 'from 600 to 24,900');
  for (const arenaId of ['geode', 'lunar', 'eclipse']) {
    const gm = gravityMul(arenaId);
    const { body } = stubPoints(arenaId);
    for (const side of [-1, 1]) {
      const from = lanePoint(arenaId, side, 25);
      const sol = solveAim({ from, to: body, facing: -side, gravityMul: gm, weapon: 'cannon' });
      if (!ok(fireReady(sol), `${arenaId} side ${side} lane 25 -> the body: ${JSON.stringify(sol)}, not null`)) continue;
      const d = closest(flyFlat(from, sol, -side, gm), body);
      ok(d <= 60, `${arenaId} side ${side} lane 25: game-core flies it within ${d.toFixed(1)} of the body's centre`);
    }
  }
});

// ---- 3. Seeded jitter repeats from its seed ---------------------------------------------------
t.case('seeded jitter repeats from its seed', () => {
  const sol = { a: 450, p: 60 };
  const run = (seed, n, deg = 8) => { const r = makeRng(seed); return Array.from({ length: n }, () => jitter(sol, deg, r)); };
  const a = run(7, 300), b = run(7, 300), c = run(8, 300);
  eq(a, b, 'the same seed gives the same 300 aims');
  ok(a.some((x, i) => x.a !== c[i].a), 'another seed gives other aims');
  ok(a.every((x) => Number.isInteger(x.a) && x.p === 60), 'every aim is whole tenths, and the power is left as it was');
  ok(a.some((x) => x.a !== 450), 'and the angle does move');
  // The error is normal, N(0, errorDeg), in degrees: over 4,000 aims its
  // mean is about 0 and its spread about errorDeg, for each profile's.
  for (const [deg, seed] of [[3.5, 21], [8, 22], [15, 23]]) {
    const errs = run(seed, 4000, deg).map((x) => (x.a - 450) / 10);
    const mean = errs.reduce((s, e) => s + e, 0) / errs.length;
    const sd = Math.sqrt(errs.reduce((s, e) => s + (e - mean) * (e - mean), 0) / errs.length);
    near(mean, 0, 0.06 * deg, `error ${deg}: mean`);
    near(sd, deg, 0.06 * deg, `error ${deg}: spread`);
    const within = errs.filter((e) => Math.abs(e) <= deg).length / errs.length;
    near(within, 0.6827, 0.03, `error ${deg}: share within one spread (a normal's 68%)`);
  }
  // No error, no change; and it still draws its two numbers, so a profile's
  // stream moves on the same way whatever its error.
  const r0 = makeRng(5), r1 = makeRng(5);
  eq(jitter(sol, 0, r0), sol, 'no error: the solution as it was');
  r1.next(); r1.next();
  eq(r0.next(), r1.next(), 'two numbers drawn either way');
  // Kept inside the aim range: near either end a wide error stops at it.
  const hi = Array.from({ length: 400 }, ((r) => () => jitter({ a: AIM_MAX * 10 - 10, p: 5 }, 40, r))(makeRng(3)));
  const lo = Array.from({ length: 400 }, ((r) => () => jitter({ a: AIM_MIN * 10 + 10, p: 5 }, 40, r))(makeRng(4)));
  ok(hi.every((x) => x.a <= AIM_MAX * 10) && hi.some((x) => x.a === AIM_MAX * 10), `never past ${AIM_MAX * 10}, and stopped at it`);
  ok(lo.every((x) => x.a >= AIM_MIN * 10) && lo.some((x) => x.a === AIM_MIN * 10), `never under ${AIM_MIN * 10}, and stopped at it`);
  for (const [what, f] of [['no stream', () => jitter(sol, 8, null)], ['a negative error', () => jitter(sol, -1, makeRng(1))], ['a fractional angle', () => jitter({ a: 450.5, p: 60 }, 8, makeRng(1))]]) {
    let threw = false;
    try { f(); } catch (e) { threw = true; }
    ok(threw, `${what}: throws`);
  }
});

// ---- 4. About 0.1 ms a solve ----------------------------------------------------------------
t.case('about 0.1 ms a solve', () => {
  // 2,000 solves over every arena, both sides, every lane and both aim
  // points, each timed on its own; the median is logged and gated at 0.3 ms
  // (spec 4.5's budget is about 0.1 ms). The first round warms the code up.
  const jobs = [];
  for (const arenaId of ARENAS) {
    const pts = stubPoints(arenaId), gm = gravityMul(arenaId);
    for (const side of [-1, 1]) for (let lane = 1; lane <= 25; lane++) {
      for (const to of [pts.weak, pts.body]) jobs.push({ from: lanePoint(arenaId, side, lane), to, facing: -side, gravityMul: gm, weapon: 'cannon' });
    }
  }
  for (const j of jobs) solveAim(j);
  const times = [];
  let solved = 0;
  for (let i = 0; i < 2000; i++) {
    const j = jobs[i % jobs.length];
    const t0 = performance.now();
    const sol = solveAim(j);
    times.push(performance.now() - t0);
    if (sol) solved++;
  }
  times.sort((p, q) => p - q);
  const median = (times[999] + times[1000]) / 2;
  console.log(`      2,000 solves: median ${median.toFixed(4)} ms, slowest ${times[1999].toFixed(4)} ms (gate: median under 0.3 ms)`);
  eq(solved, 2000, 'every one solved');
  ok(median < 0.3, `median ${median.toFixed(4)} ms a solve, want under 0.3`);
});

// ---- 5. The typical bot: fires on reload, keeps its lane, takes a crate within 2,000 --------
t.case('typical bot fires on reload, keeps its lane, takes a crate within 2,000', () => {
  eq(PROFILES, {
    skilled: { errorDeg: 3.5, fireAfter: [500, 200], weakFrac: 0.6, dodge: [0.9, 350], specials: 'weak' },
    typical: { errorDeg: 8, fireAfter: [900, 400], weakFrac: 0.35, dodge: [0.7, 500], specials: 0.3 },
    poor: { errorDeg: 15, fireAfter: [1600, 700], weakFrac: 0.15, dodge: [0.4, 800], specials: 0.3 },
  }, 'the three profiles of spec 4.4');
  ok(Object.isFrozen(PROFILES) && Object.isFrozen(PROFILES.typical) && Object.isFrozen(PROFILES.typical.fireAfter), 'shared, so frozen');

  // The bot (left lane 1, 22,740), player 2 (right lane 1) and player 3
  // (left lane 2, 21,840) in a Lunar Rim arena.
  const A = botArena({ players: 3 });
  const home = laneX('lunar', -1, 1);
  eq([home, A.seat(1).x, A.seat(3).x], [22740, 22740, 21840], 'the bot in left lane 1, player 3 in left lane 2');
  const startAt = A.fight.startAt;
  eq(startAt, A.now() + ENTRANCE_MS, 'the fight starts after the entrance');

  // Player 3 drives out to 21,360 (8 ticks): more than 400 from both crates
  // below, so neither is its at once.
  A.run(startAt);
  A.fight.drive(ID(3), -1, A.now());
  A.run(A.now() + 8 * DRIVE_TICK_MS);
  A.fight.drive(ID(3), 0, A.now());
  eq(A.seat(3).x, 21360, 'player 3 at 21,360');
  // Player 3's solved Cannon shot at a Driller's hit circle (radius 0.5 x
  // 1.25 x 439, that far above the ground under it).
  const shootDriller = (x, f) => {
    const s3 = A.seat(3);
    const circle = { x, y: surfaceAt(A.fight.terrain, x) - 0.5 * 1.25 * 439 };
    const sol = solveAim({ from: { x: s3.x, y: s3.y }, to: circle, facing: f, gravityMul: gravityMul('lunar'), weapon: 'cannon' });
    if (!ok(fireReady(sol), `player 3 has a solved shot at the Driller at ${x}`)) return;
    eq(A.fight.fire(ID(3), { w: 'cannon', ...sol, f }, A.now()).ok, true, `player 3 fires at the Driller at ${x}`);
  };

  // A Driller put down at 20,739 touches player 3 (621 away) and stays;
  // player 3 shoots it, and its crate waits 2,001 from the bot's lane: one
  // unit too far, so the bot stays home.
  const farId = A.fight.hooks.spawnMinion(20739);
  A.fight.step(A.now());
  eq(A.fight.minions().map((m) => [m.id, m.x]), [[farId, 20739]], 'the far Driller stands at 20,739');
  shootDriller(20739, -1);
  A.run(A.now() + 4000);
  ok(!A.fight.minions().some((m) => m.id === farId), 'the far Driller is down');
  const farDrop = A.ev('crate', 'drop');
  eq(farDrop.map((e) => e.frame.c.x), [20739], 'its crate drops where it stood, 2,001 from the bot\'s lane');
  const farAt = farDrop.length ? farDrop[0].at : A.now();
  A.run(A.now() + 3000);
  ok(A.xs.filter(([at]) => at >= farAt).every(([, x]) => x === home), 'the bot does not go for a crate 2,001 away');
  eq(A.ev('crate', 'taken').length, 0, 'nobody takes it');

  // A Driller put down at 22,100 touches the bot (640 away; player 3 is 740
  // away) and stays; player 3 shoots it, and its crate drops 640 from the
  // bot: within 2,000, so the bot drives to it at once and takes it once 400
  // from it (four ticks, at 22,500). From there the first crate is 1,761
  // away, within 2,000 of where the bot now stands: it drives on and takes
  // that one too, from 381 away (27 ticks out from its lane), then drives
  // back to its lane and stops there.
  const nearId = A.fight.hooks.spawnMinion(22100);
  A.fight.step(A.now());
  eq(A.fight.minions().map((m) => m.x), [22100], 'the near Driller stands at 22,100');
  shootDriller(22100, 1);
  const before = A.xs.length;
  A.run(A.now() + 8000);
  const drops = A.ev('crate', 'drop').map((e) => e.frame.c);
  const nearCrate = drops.find((c) => c.x === 22100);
  ok(!A.fight.minions().some((m) => m.id === nearId), 'the near Driller is down');
  if (ok(nearCrate && farDrop.length, `its crate drops at 22,100 (drops ${JSON.stringify(drops)})`)) {
    const farCrate = farDrop[0].frame.c;
    const dropAt = A.ev('crate', 'drop').find((e) => e.frame.c.id === nearCrate.id).at;
    const taken = A.ev('crate', 'taken').map((e) => [e.at - dropAt, e.frame.c.id, e.frame.by]);
    const out = 27 * DRIVE_TICK_MS;
    eq(taken, [[4 * DRIVE_TICK_MS, nearCrate.id, A.seat(1).h], [out, farCrate.id, A.seat(1).h]],
      'the bot takes the near crate four ticks after it drops, then the far one, 27 ticks out');
    const xAt = (w) => { const e = A.xs.find(([at]) => at === w); return e ? e[1] : null; };
    eq([xAt(dropAt + 4 * DRIVE_TICK_MS), xAt(dropAt + out)], [22100 + CRATE_PICK_R, home - 27 * DRIVE_STEP],
      'from 400 from the first (22,500), and 381 from the second (21,120)');
    const trip = A.xs.slice(before).filter(([w]) => w > dropAt);
    ok(trip.every(([, x]) => x >= home - 27 * DRIVE_STEP && x <= home), 'never further than it had to go');
    const back = trip.find(([w, x]) => w > dropAt + out && x === home);
    ok(back && back[0] === dropAt + out + 27 * DRIVE_TICK_MS, `back in its lane 27 ticks later (at ${back && back[0] - dropAt - out} ms)`);
    ok(!!back && trip.filter(([w]) => w >= back[0]).every(([, x]) => x === home), 'and there it stays');
  }
  A.run(startAt + 40000);
  ok(A.xs.slice(-300).every(([, x]) => x === home) && A.seat(1).d === 0, 'and it stays there, the drive let go');
  ok(A.xs.filter(([at]) => at < farAt).every(([, x]) => x === home), 'before any crate it never left its lane');

  // Every fire the bot made was taken: the first 0.5-1.3 s after the fight
  // started, each next one 0.5-1.3 s after its reload (5 s), to a drive tick.
  const fires = A.fires.filter((f) => f.id === ID(1));
  ok(fires.length >= 4, `it fired ${fires.length} times`);
  ok(fires.every((f) => f.r.ok), `every fire taken (${JSON.stringify(fires.filter((f) => !f.r.ok).map((f) => f.r))})`);
  const lo = PROFILES.typical.fireAfter[0] - PROFILES.typical.fireAfter[1], hi = PROFILES.typical.fireAfter[0] + PROFILES.typical.fireAfter[1];
  if (fires.length) {
    const d0 = fires[0].at - startAt;
    ok(d0 >= lo && d0 < hi + DRIVE_TICK_MS, `the first ${d0} ms after the start, want ${lo}-${hi} (+ a tick)`);
  }
  const gaps = fires.slice(1).map((f, i) => f.at - fires[i].at);
  ok(gaps.every((g) => g >= COOLDOWN_MS + lo && g < COOLDOWN_MS + hi + DRIVE_TICK_MS), `each next one 5.5-6.3 s after the last (+ a tick): ${gaps.join(', ')}`);
  ok(new Set(gaps).size > 1, 'and not always at the same delay');
  ok(fires.every((f) => f.shot.f === 1 && ['cannon', 'mortar', 'cluster', 'napalm'].includes(f.shot.w)), 'toward the boss, with the Cannon or its own specials');
  const shotFrames = A.frames.filter((e) => e.frame.op === 'shot' && e.frame.h === A.seat(1).h);
  eq(shotFrames.length, fires.length, 'a shot frame for each');

  // It aims where the boss's records put it. A bot with no aim error that
  // always aims at the body: its shot is the solver's for the body as the
  // stub stands; after a Moon Slam carries the stub to 26,460 its next shot
  // is the solver's for the body there. Its copy of the boss is made from
  // the boss's own records only: a minion's record laid with the slam is
  // never given to it, as the fight never gives one to its own.
  const given = [];
  const watchedStub = { ...STUB, createScript(p, records) { if (records) given.push(...records.attacks.map((a) => a.weapon)); return STUB.createScript(p, records); } };
  const B = botArena({ profile: { ...PROFILES.typical, errorDeg: 0, weakFrac: 0, specials: 0 }, script: watchedStub });
  B.run(B.fight.startAt + 2000);
  const lunar = gravityMul('lunar');
  const from = { x: home, y: B.seat(1).y };
  const at0 = B.fires[0];
  if (ok(at0, 'the exact bot fired')) {
    const want = solveAim({ from, to: stubPoints('lunar').body, facing: 1, gravityMul: lunar, weapon: 'cannon' });
    eq([at0.shot.a, at0.shot.p], [want.a, want.p], 'at the body where the stub stands');
  }
  const slamAt = B.now();
  B.fight.hooks.addRecord({ id: 'drill1', weapon: 'minion_driller', t0: slamAt, markerAt: slamAt, impactAt: slamAt + 9000, markers: [], seed: 1, targets: [], show: false });
  B.fight.hooks.addRecord({ id: 'slam1', weapon: 'moon_slam', t0: slamAt, markerAt: slamAt, impactAt: slamAt + 1500, markers: [{ k: 'circle', x: 26460, r: 900 }], seed: 1, targets: [], show: true });
  B.run(slamAt + 8000);
  ok(given.includes('moon_slam') && !given.includes('minion_driller'), `its copy got the slam and not the minion's record (${given.join(', ')})`);
  const after = B.fires.filter((f) => f.at > slamAt + 1500);
  if (ok(after.length, 'it fired after the slam landed')) {
    const s = STUB.createScript({ bossId: 'cratermaw', seed: 1, openAt: 0 });
    STUB.applyRecord(s, { kind: 'atk', a: { id: 'slam1', weapon: 'moon_slam', t0: slamAt, impactAt: slamAt + 1500, markers: [{ k: 'circle', x: 26460, r: 900 }] } });
    const moved = toWorld(STUB.poseAt(s, after[0].at));
    eq(Math.round(moved.x), 26460, 'the stub stands at 26,460 then');
    const want = solveAim({ from, to: moved, facing: 1, gravityMul: lunar, weapon: 'cannon' });
    eq([after[0].shot.a, after[0].shot.p], [want.a, want.p], 'and the bot aims at it there');
  }

  // Leaving its lane only to dodge: a circle of 500 laid on its lane, shown
  // 2 s before it lands, 40 times, 5 s apart (time for its fuel to come
  // back). The typical bot dodges 70% of the markers it is in, 0.5 s after
  // each shows: it drives out of the circle the near way (the boss's stage
  // is the other way) and is out of it when it lands, then comes back. The
  // rest of the time it stays where it is.
  const C = botArena({ botSeed: 31 });
  C.run(C.fight.startAt);
  const react = PROFILES.typical.dodge[1];
  let dodged = 0, stayed = 0, bad = 0;
  for (let k = 0; k < 40; k++) {
    const T = C.now();
    C.fight.hooks.addRecord({ id: `mk${k}`, weapon: 'regolith_spit', t0: T, markerAt: T, impactAt: T + 2000, markers: [{ k: 'circle', x: home, r: 500 }], seed: 1, targets: [], show: true });
    C.run(T + 4995);
    const seen = C.xs.filter(([at]) => at > T && at <= T + 4995);
    const before = seen.filter(([at]) => at < T + react);
    const atImpact = seen.filter(([at]) => at < T + 2000).pop();
    const moved = seen.some(([, x]) => x !== home);
    if (!before.every(([, x]) => x === home)) bad++;
    else if (!moved) stayed++;
    else {
      const first = seen.find(([, x]) => x !== home);
      const okMove = first[0] === T + Math.ceil(react / DRIVE_TICK_MS) * DRIVE_TICK_MS + DRIVE_TICK_MS && first[1] === home - DRIVE_STEP;
      const out = atImpact[1] < home - 500;
      const backHome = seen[seen.length - 1][1] === home;
      if (okMove && out && backHome) dodged++;
      else bad++;
    }
  }
  eq(bad, 0, 'every marker: stayed home, or left 0.5 s after it showed, was out of it when it landed and came back');
  ok(dodged >= 20 && dodged <= 36 && dodged + stayed === 40, `dodged ${dodged} of 40 (about 70%), stayed under ${stayed}`);
  const neverDodge = botArena({ profile: { ...PROFILES.typical, dodge: [0, 500] } });
  neverDodge.run(neverDodge.fight.startAt);
  for (let k = 0; k < 5; k++) {
    const T = neverDodge.now();
    neverDodge.fight.hooks.addRecord({ id: `nd${k}`, weapon: 'regolith_spit', t0: T, markerAt: T, impactAt: T + 2000, markers: [{ k: 'circle', x: home, r: 500 }], seed: 1, targets: [], show: true });
    neverDodge.run(T + 3000);
  }
  ok(neverDodge.xs.every(([, x]) => x === home), 'a bot that never dodges never leaves its lane');

  // A bot that always dodges, 0.5 s after it sees itself inside: a marker
  // that shows 990 ms after its attack starts, from when it shows; a
  // tracking marker (R8) only from its lock, never while it follows; an
  // attack called off (R17) no longer, so it goes home at once; and a marker
  // never shown (a thrown boulder's) not at all. 5 s apart, for its fuel.
  const F = botArena({ profile: { ...PROFILES.typical, dodge: [1, 500] } });
  F.run(F.fight.startAt);
  const circle = [{ k: 'circle', x: home, r: 500 }];
  const lay = (a) => F.fight.hooks.addRecord({ weapon: 'regolith_spit', seed: 1, targets: [], show: true, markers: circle, ...a });
  const seenAfter = (T) => F.xs.filter(([at]) => at > T && at <= T + 4995);
  const firstMove = (T) => { const e = seenAfter(T).find(([, x]) => x !== home); return e ? e[0] - T : null; };
  const xAt = (w) => { const e = F.xs.find(([at]) => at === w); return e ? e[1] : null; };
  const tick = DRIVE_TICK_MS, reactTicks = Math.ceil(500 / tick) * tick;
  let T = F.now();
  lay({ id: 'late', t0: T, markerAt: T + 990, impactAt: T + 2990 });
  F.run(T + 4995);
  eq([firstMove(T), xAt(T + 2970) < home - 500, xAt(T + 4995)], [990 + reactTicks + tick, true, home], 'shown late: it reacts from when it shows, is out when it lands, and comes back');
  T = F.now();
  const track = { id: 'trk', weapon: 'undermine', t0: T, markerAt: T, impactAt: T + 2985, track: [{ h: F.seat(1).h, lockAt: T + 1485 }] };
  lay(track);
  F.run(T + 1485);
  lay({ ...track, lockAt: T + 1485 });
  F.run(T + 4995);
  eq([firstMove(T), xAt(T + 2970) < home - 500, xAt(T + 4995)], [1485 + reactTicks + tick, true, home], 'a tracking marker: from its lock, never while it follows');
  T = F.now();
  const called = { id: 'off', t0: T, markerAt: T, impactAt: T + 2000 };
  lay(called);
  F.run(T + 720);
  lay({ ...called, cancel: 1 });
  F.run(T + 4995);
  eq([firstMove(T), xAt(T + 1980)], [reactTicks + tick, home], 'called off: home again before it would have landed');
  T = F.now();
  lay({ id: 'unseen', t0: T, markerAt: T, impactAt: T + 2000, show: false });
  F.run(T + 4995);
  eq(firstMove(T), null, 'a marker never shown: it does not move');

  // The profile's other choices, with no aim error, so each shot tells what
  // it was aimed at: the weak spot's solution or the body's (every special
  // in the rack flies the Cannon's arc). The typical bot aims at the weak
  // spot about 35% of the shots it fires while the weak spot is exposed
  // (ruling C10-N36; here the stub's is shown exposed throughout), and fires
  // a special about 30% of its shots while it has one: its three specials'
  // two shots each, then the Cannon.
  const sols = (A) => {
    const from = { x: home, y: A.seat(1).y }, pts = stubPoints('lunar');
    const one = (to) => { const q = solveAim({ from, to, facing: 1, gravityMul: lunar, weapon: 'cannon' }); return `${q.a}/${q.p}`; };
    return { weak: one(pts.weak), body: one(pts.body) };
  };
  const exposed = { ...STUB, weakSpotAt: (s, t) => ({ ...STUB.weakSpotAt(s, t), exposed: true }) };
  const D = botArena({ profile: { ...PROFILES.typical, errorDeg: 0 }, botSeed: 41, script: exposed });
  D.run(D.fight.startAt + 300000);
  const S = sols(D);
  const shots = D.fires.map((f) => ({ w: f.shot.w, at: `${f.shot.a}/${f.shot.p}` }));
  ok(shots.length >= 45 && shots.every((q) => q.at === S.weak || q.at === S.body), `${shots.length} shots, each at the weak spot or the body`);
  const weakShare = shots.filter((q) => q.at === S.weak).length / shots.length;
  ok(weakShare >= 0.2 && weakShare <= 0.5, `at the weak spot ${(100 * weakShare).toFixed(0)}% (about 35%)`);
  // Its delay after each reload: 0.5-1.3 s, drawn afresh each time (on the
  // drive ticks it is stepped at): spread across the range, about 0.9 s.
  const dg = D.fires.slice(1).map((f, i) => f.at - D.fires[i].at - COOLDOWN_MS);
  const dMean = dg.reduce((a, b) => a + b, 0) / dg.length;
  ok(Math.min(...dg) >= 500 && Math.max(...dg) < 1300 + DRIVE_TICK_MS && Math.max(...dg) - Math.min(...dg) >= 500 && new Set(dg).size >= 8,
    `delays ${Math.min(...dg)}-${Math.max(...dg)} ms, ${new Set(dg).size} different`);
  near(dMean, 900 + DRIVE_TICK_MS / 2, 120, 'their mean');
  const specials = shots.map((q, i) => [i, q.w]).filter(([, w]) => w !== 'cannon');
  const count = (w) => specials.filter(([, x]) => x === w).length;
  eq([specials.length, count('mortar'), count('cluster'), count('napalm')], [6, 2, 2, 2], 'every special shot used, two of each');
  ok(specials.length === 6 && specials[5][0] >= 8 && specials[5][0] <= 40, `spread over the shots, not all at once (the sixth is shot ${specials.length && specials[5][0] + 1})`);
  // The skilled bot fires its specials only while the weak spot is exposed,
  // and then at the weak spot; with it hidden, never.
  const E = botArena({ profile: { ...PROFILES.skilled, errorDeg: 0 }, script: exposed });
  E.run(E.fight.startAt + 60000);
  const eShots = E.fires.map((f) => ({ w: f.shot.w, at: `${f.shot.a}/${f.shot.p}` }));
  ok(eShots.length >= 9 && eShots.slice(0, 6).every((q) => q.w !== 'cannon' && q.at === S.weak) && eShots.slice(6).every((q) => q.w === 'cannon'),
    `exposed: its six specials first, at the weak spot, then the Cannon (${eShots.map((q) => q.w).join(', ')})`);
  const Hd = botArena({ profile: { ...PROFILES.skilled, errorDeg: 0 } });
  Hd.run(Hd.fight.startAt + 60000);
  ok(Hd.fires.length >= 9 && Hd.fires.every((f) => f.shot.w === 'cannon'), 'hidden: the Cannon only');

  // A crate it cannot drive to is not one it goes for. On Skyline Nine the
  // bot's roof (left lane 1, 22,740) ends at 21,673: a crate at 20,750, on
  // the next roof across the gap, is 1,990 away but 923 from the nearest
  // point it can stand on, so it stays home; one on its own roof, 840 away,
  // it drives to.
  let shown = [{ id: 'g1', x: 20750, until: Infinity }];
  const G = botArena({ boss: 'hydra', crates: () => shown });
  eq([laneX('skyline', -1, 1), G.seat(1).x], [22740, 22740], 'Skyline: the bot in left lane 1');
  G.run(G.fight.startAt + 5000);
  ok(G.xs.every(([, x]) => x === 22740), 'a crate across the gap: it stays home');
  shown = [{ id: 'g2', x: 21900, until: Infinity }];
  G.run(G.now() + 3000);
  eq(G.seat(1).x, 21900, 'a crate on its own roof, 840 away: it drives there');

  // Fuel. Crates one after another along the band (each is taken once the
  // bot is within 400 of it, and the next then shows), each 2,000 beyond
  // where the last was taken. Fuel comes back only while the drive is let
  // go, and the bot sets off on a new way only with the fuel for all of it
  // (or a full tank, when the way is longer than a tank): it drives to the
  // first two in one go (3,240 of its 4,500), waits at 19,500 until it has
  // the 2,000 for the third, takes it at 17,880, waits there for a full tank
  // for the 4,860 home, drives 4,500 of it, waits for the last 360, and is
  // home.
  const chain = [20740, 19120, 17500];
  let got = 0;
  const H = botArena({ crates: (s) => {
    if (got < chain.length && Math.abs(s.x - chain[got]) <= CRATE_PICK_R) got++;
    return got < chain.length ? [{ id: `f${got}`, x: chain[got], until: Infinity }] : [];
  } });
  H.run(H.fight.startAt + 60000);
  eq(got, 3, 'it reached all three');
  const legs = [];
  const seq = [[H.fight.rec.openAt, home, 4500, 0], ...H.xs];   // standing in its lane, full, at the start
  for (let i = 1; i < seq.length; i++) {
    const [, x0, , d0] = seq[i - 1], [at, x1, f1, d1] = seq[i];
    if (d0 === 0 && d1 !== 0) legs.push({ at, from: x0, fuel: f1 });   // the fuel it set off with
    if (d0 !== 0 && d1 === 0 && legs.length) { legs[legs.length - 1].to = x1; legs[legs.length - 1].stopAt = at; }
  }
  eq(legs.map((l) => [l.from, l.to]), [[22740, 19500], [19500, 17880], [17880, 22380], [22380, 22740]], 'four drives, each in one go');
  if (legs.length === 4) {
    eq([legs[0].fuel, legs[2].fuel], [4500, 4500], 'the first and the long one home on a full tank');
    ok(legs[1].fuel >= 2000 && legs[3].fuel >= 360, `the others with the fuel for the way (${legs[1].fuel} for 2,000; ${legs[3].fuel} for 360)`);
    ok(legs.slice(1).every((l, i) => l.at - legs[i].stopAt > 800), 'each after a wait for its fuel to come back');
  }
  eq(H.seat(1).x, home, 'and it got home in the end');

  // A dodge goes on whatever fuel it has. The same chain, for a bot that
  // always dodges: the moment it takes the third crate (about 400 fuel
  // left, less than the 541 out of a circle of 500), a marker shows on it.
  // 0.5 s on it sets off out of it anyway, and gets as far as its fuel goes.
  got = 0;
  const H2 = botArena({ profile: { ...PROFILES.typical, dodge: [1, 500] }, crates: (s) => {
    if (got < chain.length && Math.abs(s.x - chain[got]) <= CRATE_PICK_R) got++;
    return got < chain.length ? [{ id: `f${got}`, x: chain[got], until: Infinity }] : [];
  } });
  while (got < 3 && H2.now() < H2.fight.startAt + 30000) H2.run(H2.now() + DRIVE_TICK_MS);
  const s2 = H2.seat(1);
  const laid = { at: H2.now(), x: s2.x, fuel: Math.floor(s2.fuel) };
  H2.fight.hooks.addRecord({ id: 'low', weapon: 'regolith_spit', t0: laid.at, markerAt: laid.at, impactAt: laid.at + 2000, markers: [{ k: 'circle', x: laid.x, r: 500 }], seed: 1, targets: [], show: true });
  H2.run(laid.at + 1000);
  const moveAt = H2.xs.find(([at, x]) => at > laid.at && x !== laid.x);
  ok(laid.fuel >= DRIVE_STEP && laid.fuel < 541 && moveAt && moveAt[0] === laid.at + Math.ceil(500 / DRIVE_TICK_MS) * DRIVE_TICK_MS + DRIVE_TICK_MS,
    `with ${laid.fuel} fuel it set off ${moveAt && moveAt[0] - laid.at} ms after the marker showed`);
  ok(H2.seat(1).x <= laid.x - Math.floor(laid.fuel / DRIVE_STEP) * DRIVE_STEP, `and went as far as its fuel took it (${laid.x - H2.seat(1).x})`);

  // Stepped less often than the drive's beat (every 200 ms, four or five
  // ticks), it overruns its lane on the way back from a crate, comes to rest
  // there, and stays: it never drives to and fro across its lane.
  let pick = { id: 'k1', x: 21900, until: Infinity };
  const K = botArena({ crates: (s) => { if (pick && Math.abs(s.x - pick.x) <= CRATE_PICK_R) pick = null; return pick ? [pick] : []; } });
  K.run(K.fight.startAt + 20000, { every: 200 });
  const kd = K.xs.map(([, , , d]) => d).filter((d, i, all) => i === 0 || d !== all[i - 1]);
  ok(pick === null && kd.join(',') === '-1,1,0', `out to the crate, back, and at rest (drives ${kd.join(',')})`);
  const restX = K.xs[K.xs.length - 1][1];
  ok(Math.abs(restX - home) <= 5 * DRIVE_STEP && K.xs.slice(-50).every(([, x, , d]) => x === restX && d === 0), `at rest ${restX - home} from its lane, within what it drives between two looks`);
});

// ---- The boss the bots see keeps its damage stage --------------------------------------------
// The damage stage is a record (ruling C10-N13 A1) and the Scorpion is the first boss whose hit
// volumes change with it (ruling C10-N16 (2)): the bot's own copy of the boss script must carry the
// fight's stage records, so the pose it aims at is the one the fight tests its shells against. The
// script is the stub, watched: every copy the bot makes is kept with the records it was given.
t.case('the bot\'s copy of the boss carries the damage stages', () => {
  const made = [];
  const watched = { ...STUB, createScript: (info, records) => { const s = STUB.createScript(info, records); made.push({ records: structuredClone(records), s }); return s; } };
  const A = botArena({ script: watched });
  // a hit that takes the bar under 66%: the fight writes the stage as it does (fight.js checkStage), a
  // record and a new pose generation
  const at = A.now();
  A.fight.rec.stages.push({ stage: 1, at });
  A.fight.rec.gen++;
  A.run(at + 12000);
  ok(A.fires.length > 0 && made.length > 0, `the bot fired ${A.fires.length} times from ${made.length} copies of the boss`);
  const last = made[made.length - 1];
  eq(last.records.stages, [{ stage: 1, at }], 'its copy has the fight\'s stage records');
  eq(STUB.poseAt(last.s, A.now()).stage, 1, 'and its pose is at the fight\'s stage');
});

// ---- What a player can see (spec 4.4, ruling C10-N36) -----------------------------------------
// No bot fires at a body that is hidden (the stub burrows for an Undermine, from the record's t0
// until it erupts at impactAt, drawn as nothing, as Cratermaw does), and the weak-spot share is a
// share of the shots fired while the weak spot is exposed. The burrows laid here have no marker,
// so there is nothing to dodge, and the crates are kept away, so every shot is fired from the
// bot's own lane and its aim (with no aim error) tells what it was aimed at.
const RETRY = 500;   // bots.js RETRY_MS, its retry step (the first case checks it)
const NO_CRATES = () => [];
const burrow = (id, t0, len) => ({ id, weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + len, markers: [], seed: 1, targets: [], show: false });
// The stub as the bot's copy of it stands at `at`, made from the fight's records as bots.js makes
// its copy (no minion's record is laid in these cases).
function stubAt(A, at) {
  const r = A.fight.rec;
  const s = STUB.createScript({ bossId: A.fight.bossId, seed: r.seed, openAt: r.openAt }, structuredClone({
    seed: r.seed, openAt: r.openAt, startAt: r.startAt, size: r.size, phases: r.phases, stages: r.stages,
    attacks: r.attacks, megaAt: r.megaAt, end: r.end, gen: r.gen,
  }));
  return { body: STUB.poseAt(s, at), weak: STUB.weakSpotAt(s, at) };
}
// The solver's Cannon shot from the bot's seat at a point of the boss, as 'a/p'.
function solFrom(A, pt) {
  const s = A.seat(1), to = toWorld(pt);
  const q = solveAim({ from: { x: s.x, y: s.y }, to, facing: to.x >= s.x ? 1 : -1, gravityMul: gravityMul(A.fight.arena), weapon: 'cannon' });
  return q ? `${q.a}/${q.p}` : null;
}
const shotOf = (f) => `${f.shot.a}/${f.shot.p}`;

t.case('a bot holds its fire at a hidden body and fires within one retry step of it showing (C10-N36)', () => {
  ok(/^const RETRY_MS = 500;/m.test(SRC('../server/worldboss/bots.js')), 'the retry step is 500 ms (bots.js RETRY_MS)');
  // A typical bot with no aim error that always aims at the body (its delay after the reload is
  // 0.5-1.3 s). Each time its reload ends, the stub burrows from that moment for 1.5 s, 1.75 s,
  // ... 3.25 s: longer than the delay, so every shot it would have fired falls while the body is
  // hidden. In the third burrow a Moon Slam carries the stub to 26,460, so the body shows
  // somewhere else than where it went down.
  const A = botArena({ profile: { ...PROFILES.typical, errorDeg: 0, weakFrac: 0, specials: 0 }, botSeed: 23, crates: NO_CRATES });
  A.run(A.fight.startAt);
  let readyAt = A.fight.startAt;   // its first reload ends as the fight starts
  const rows = [];
  for (let k = 0; k < 8; k++) {
    const b = burrow(`und${k}`, readyAt, 1500 + 250 * k);
    A.fight.hooks.addRecord(b);
    if (k === 2) A.fight.hooks.addRecord({ id: 'slam', weapon: 'moon_slam', t0: readyAt + 200, markerAt: readyAt + 200, impactAt: readyAt + 1200, markers: [{ k: 'circle', x: 26460, r: 900 }], seed: 1, targets: [], show: true });
    const n = A.fires.length;
    while (A.fires.length === n && A.now() < b.impactAt + 3000) A.run(A.now() + DRIVE_TICK_MS);
    const f = A.fires[n];
    if (!ok(f && f.r && f.r.ok, `burrow ${k + 1}: it fired, and the fight took the shot`)) return;
    rows.push({ k, b, f });
    readyAt = f.at + COOLDOWN_MS;
  }
  const when = rows.map(({ b, f }) => f.at - b.impactAt);
  ok(when.every((d) => d >= 0 && d < RETRY + DRIVE_TICK_MS), `each shot after the body showed, within one retry step (+ a tick): ${when.join(', ')} ms`);
  ok(A.fires.every((f) => !stubAt(A, f.at).body.hidden), 'no shot at a moment the body was hidden');
  const right = rows.filter(({ f }) => shotOf(f) === solFrom(A, stubAt(A, f.at).body));
  eq(right.length, rows.length, 'each aimed at the body as it stood at that moment');
  eq(Math.round(toWorld(stubAt(A, rows[2].f.at).body).x), 26460, 'the third at 26,460, where the slam carried it while it was down');
  // The reload and the delay still bind. After a wait for the body, the next shot still waits a
  // whole reload and at least the profile's least delay; and a burrow over before the delay is
  // (0.3 s from the reload's end) changes nothing: it fires 0.5-1.3 s after its reload, as ever.
  const gaps = A.fires.slice(1).map((f, i) => f.at - A.fires[i].at);
  ok(gaps.every((g) => g >= COOLDOWN_MS + 500), `each shot at least 5.5 s after the last: ${gaps.join(', ')}`);
  A.fight.hooks.addRecord(burrow('short', readyAt, 300));
  const n = A.fires.length;
  A.run(readyAt + 1300 + 2 * DRIVE_TICK_MS);
  const f = A.fires[n];
  ok(f && f.at >= readyAt + 500 && f.at < readyAt + 1300 + DRIVE_TICK_MS, `a burrow over before its delay: it fired ${f ? f.at - readyAt : 'nothing'} ms after its reload (0.5-1.3 s, + a tick)`);
});

t.case('the weak-spot share counts only the shots fired while it is exposed (C10-N36)', () => {
  // 200 seeded decisions for each profile, with no aim error and no specials, so every shot is the
  // Cannon and its aim is the solver's for the weak spot or for the body. With the weak spot never
  // exposed (the stub's own), none is at the weak spot; with it exposed throughout, the share is
  // the profile's weakFrac within 0.1 (about 3 standard deviations of 200 draws at 0.35).
  const exposed = { ...STUB, weakSpotAt: (s, at) => ({ ...STUB.weakSpotAt(s, at), exposed: true }) };
  const decide = (name, script) => {
    const out = [];
    for (let seed = 61; out.length < 200 && seed < 71; seed++) {
      const A = botArena({ profile: { ...PROFILES[name], errorDeg: 0, specials: 0 }, botSeed: seed, script, crates: NO_CRATES });
      A.run(A.fight.startAt + 590000);
      for (const f of A.fires) {
        const P = stubAt(A, f.at);
        out.push(shotOf(f) === solFrom(A, P.weak) ? 'weak' : shotOf(f) === solFrom(A, P.body) ? 'body' : 'other');
      }
    }
    return out.slice(0, 200);
  };
  for (const name of ['skilled', 'typical', 'poor']) {
    const shut = decide(name, STUB), open = decide(name, exposed);
    eq([shut.length, open.length], [200, 200], `${name}: 200 decisions each way`);
    eq(shut.filter((d) => d !== 'body').length, 0, `${name}, the weak spot not exposed: all 200 at the body (${shut.filter((d) => d === 'weak').length} at the weak spot)`);
    ok(open.every((d) => d !== 'other'), `${name}, exposed: each at the weak spot or the body`);
    near(open.filter((d) => d === 'weak').length / 200, PROFILES[name].weakFrac, 0.1, `${name}, exposed: the weak-spot share against weakFrac ${PROFILES[name].weakFrac}`);
  }
  // The target stream is drawn only for a shot fired while the weak spot is exposed. A bot whose
  // weak spot opens only at 2:00 makes, from then on, the very choices a bot of its seed makes
  // from its first shot with the weak spot open throughout: nothing was drawn for those before.
  let openFrom = Infinity;
  const later = { ...STUB, weakSpotAt: (s, at) => ({ ...STUB.weakSpotAt(s, at), exposed: at >= openFrom }) };
  const prof = { ...PROFILES.typical, errorDeg: 0, specials: 0 };
  const L = botArena({ profile: prof, botSeed: 77, script: later, crates: NO_CRATES });
  openFrom = L.fight.startAt + 120000;
  L.run(L.fight.startAt + 300000);
  const Y = botArena({ profile: prof, botSeed: 77, script: exposed, crates: NO_CRATES });
  Y.run(Y.fight.startAt + 300000);
  const kind = (A, f) => (shotOf(f) === solFrom(A, stubAt(A, f.at).weak) ? 'weak' : 'body');
  const shutL = L.fires.filter((f) => f.at < openFrom).map((f) => kind(L, f));
  const openL = L.fires.filter((f) => f.at >= openFrom).map((f) => kind(L, f));
  ok(shutL.length >= 15 && shutL.every((k) => k === 'body'), `before 2:00, ${shutL.length} shots, all at the body`);
  ok(openL.length >= 20 && openL.includes('weak'), `from 2:00, ${openL.length} shots, ${openL.filter((k) => k === 'weak').length} at the weak spot`);
  eq(openL, Y.fires.map((f) => kind(Y, f)).slice(0, openL.length), 'the same choices as the bot of its seed with the weak spot open from its first shot');
});

t.case('with the body hidden and the weak spot exposed by turns, the same seed gives the same shots twice (C10-N36)', () => {
  // The stub burrows for 2 s in every 7 and shows its weak spot for 3 s in every 6. Played twice
  // from one seed, with the clock and the unseeded random number booby-trapped as in 'bots are
  // pure', the bot sends the same frames and makes the same shots; another seed makes others.
  // Every shot is at a moment the body shows, and every one at the weak spot at a moment it was
  // exposed.
  const opens = (at) => Math.floor(at / 3000) % 2 === 0;
  const turns = { ...STUB, weakSpotAt: (s, at) => ({ ...STUB.weakSpotAt(s, at), exposed: opens(at) }) };
  const play = (botSeed) => {
    const A = botArena({ botSeed, players: 2, profile: { ...PROFILES.typical, errorDeg: 0 }, script: turns, crates: NO_CRATES });
    for (let k = 0; k < 18; k++) A.fight.hooks.addRecord(burrow(`b${k}`, A.fight.startAt + 7000 * k + 2500, 2000));
    A.run(A.fight.startAt + 120000);
    return { A, frames: JSON.stringify(A.frames), shots: A.fires.map((f) => [f.at, f.shot.w, f.shot.a, f.shot.p]) };
  };
  const trap = () => { throw new Error('a clock or an unseeded random number was read'); };
  const keep = { random: Math.random, now: Date.now, perf: performance.now };
  let one, two, other;
  try {
    Math.random = trap; Date.now = trap; performance.now = trap;
    one = play(13); two = play(13); other = play(14);
  } finally {
    Math.random = keep.random; Date.now = keep.now; performance.now = keep.perf;
  }
  ok(one.shots.length >= 15, `the bot fired ${one.shots.length} times in 2:00`);
  ok(one.frames === two.frames, 'the same seed: the same frames, to the byte');
  eq(one.shots, two.shots, 'and the same shots');
  ok(JSON.stringify(one.shots) !== JSON.stringify(other.shots), 'another seed: other shots');
  const A = one.A;
  const seen = A.fires.map((f) => ({ f, P: stubAt(A, f.at) }));
  ok(seen.every(({ P }) => !P.body.hidden), 'no shot while the body was hidden');
  const atWeak = seen.filter(({ f, P }) => shotOf(f) === solFrom(A, P.weak));
  ok(atWeak.length >= 1 && atWeak.every(({ f }) => opens(f.at)), `${atWeak.length} at the weak spot, each while it was exposed (${atWeak.map(({ f }) => f.at - A.fight.startAt).join(', ')} ms in)`);
});

// ---- A weak spot open all the time (spec 4.4, ruling C10-N37) ---------------------------------
// The Neon Hydra's and Stormwing's weak spots are never exposed more (open all the time, spec 2.8),
// so there a skilled bot fires a special on every shot while it has one loaded, aimed as its other
// shots are: at the body, since the weak-spot share counts only exposed moments (C10-N36). At the
// other three bosses it keeps its specials for the moments the weak spot is exposed. The stub stands
// in for each boss (its weak spot is never exposed unless a case shows it so) and the bot is told the
// boss, as in a real arena; with no aim error each shot's aim tells what it was aimed at.
const SKILLED0 = { ...PROFILES.skilled, errorDeg: 0 };
const EXPOSED = { ...STUB, weakSpotAt: (s, at) => ({ ...STUB.weakSpotAt(s, at), exposed: true }) };
// A bot's seeded stream with every draw counted: which fork, which call.
function countedRng(seed) {
  const base = makeRng(seed), calls = [];
  const rng = {
    fork(tag) {
      const s = base.fork(tag);
      const counted = (k) => (...args) => { calls.push(`${tag}.${k}`); return s[k](...args); };
      return { next: counted('next'), int: counted('int'), pick: counted('pick'), fork: s.fork };
    },
  };
  return { rng, calls };
}
const specialOrTarget = (C) => C.calls.filter((c) => /^(special|target)\./.test(c));

t.case('a skilled bot at the Hydra or Stormwing fires a special on every shot while loaded, at the body (C10-N37)', () => {
  for (const boss of ['stormwing', 'hydra']) {
    const C = countedRng(19);
    const A = botArena({ boss, profile: SKILLED0, rng: C.rng, crates: NO_CRATES });
    A.run(A.fight.startAt + 60000);
    const rows = A.fires.map((f) => ({ f, P: stubAt(A, f.at) }));
    ok(rows.length >= 9 && rows.every(({ f }) => f.r && f.r.ok), `${boss}: ${rows.length} shots in 1:00, each taken`);
    ok(rows.every(({ P }) => P.weak.exposed === false), `${boss}: its weak spot never exposed`);
    // Its rack's three specials, SPECIAL_SHOTS each, picked evenly from those still loaded with
    // nothing else drawn for the choice: the special stream's picks alone, replayed, give them.
    const kinds = Object.keys(A.seat(1).ammo);
    const left = Object.fromEntries(kinds.map((w) => [w, SPECIAL_SHOTS]));
    const R = makeRng(19).fork('special'), want = [];
    while (kinds.some((w) => left[w] > 0)) { const w = R.pick(kinds.filter((k) => left[k] > 0)); left[w]--; want.push(w); }
    eq([kinds.length, want.length], [3, 3 * SPECIAL_SHOTS], `${boss}: three specials loaded, ${3 * SPECIAL_SHOTS} shots`);
    const ws = rows.map(({ f }) => f.shot.w);
    eq(ws.slice(0, want.length), want, `${boss}: every shot while loaded a special, each picked from those loaded (${ws.join(', ')})`);
    ok(ws.length > want.length && ws.slice(want.length).every((w) => w === 'cannon'), `${boss}: then, out of specials, the Cannon`);
    eq(rows.filter(({ f, P }) => shotOf(f) !== solFrom(A, P.body)).length, 0, `${boss}: every shot aimed at the body`);
    eq(specialOrTarget(C), want.map(() => 'special.pick'), `${boss}: one pick for each special; nothing drawn for the choice to use one, or for the target`);
  }
});

t.case('a skilled bot at the other three bosses fires a special only while the weak spot is exposed, at it (C10-N37: unchanged)', () => {
  for (const boss of ['cratermaw', 'scorpion', 'warden']) {
    const C = countedRng(19);
    const A = botArena({ boss, profile: SKILLED0, rng: C.rng, crates: NO_CRATES });
    A.run(A.fight.startAt + 60000);
    ok(A.fires.length >= 9 && A.fires.every((f) => f.r && f.r.ok && f.shot.w === 'cannon' && shotOf(f) === solFrom(A, stubAt(A, f.at).body)),
      `${boss}, not exposed: ${A.fires.length} shots, each the Cannon at the body`);
    eq(specialOrTarget(C), [], `${boss}, not exposed: nothing drawn for a special or the target`);
    const E = botArena({ boss, profile: SKILLED0, botSeed: 19, script: EXPOSED, crates: NO_CRATES });
    E.run(E.fight.startAt + 60000);
    const rows = E.fires.map((f) => ({ f, P: stubAt(E, f.at) })), n = 3 * SPECIAL_SHOTS;
    ok(rows.length > n && rows.slice(0, n).every(({ f, P }) => f.shot.w !== 'cannon' && shotOf(f) === solFrom(E, P.weak))
      && rows.slice(n).every(({ f, P }) => f.shot.w === 'cannon' && [solFrom(E, P.weak), solFrom(E, P.body)].includes(shotOf(f))),
    `${boss}, exposed: its ${n} specials first, at the weak spot, then the Cannon (${rows.map(({ f }) => f.shot.w).join(', ')})`);
  }
});

// The typical and poor bots at Stormwing, unchanged by C10-N37: the shots below were recorded from
// bots.js as it stood before the ruling (79c03ac) by this very case, each [ms after the start,
// weapon, angle in tenths of a degree, power, facing, taken].
const STORMWING_BEFORE = {
  typical: [
    [1320, "cannon", 425, 35, 1, true], [7620, "cannon", 329, 35, 1, true], [13920, "napalm", 293, 35, 1, true], [19455, "cannon", 437, 35, 1, true],
    [25035, "cannon", 423, 35, 1, true], [31335, "cannon", 471, 35, 1, true], [37005, "cannon", 304, 35, 1, true], [42810, "cannon", 268, 35, 1, true],
    [49020, "cannon", 492, 35, 1, true], [54690, "cannon", 469, 35, 1, true], [60945, "mortar", 473, 35, 1, true], [66705, "cannon", 448, 35, 1, true],
    [72510, "cannon", 414, 35, 1, true], [78405, "cannon", 372, 35, 1, true], [84615, "cannon", 340, 35, 1, true], [90150, "cannon", 420, 35, 1, true],
    [95730, "cannon", 272, 35, 1, true], [101760, "cannon", 406, 35, 1, true], [107610, "cannon", 355, 35, 1, true], [113550, "cluster", 430, 35, 1, true],
    [119175, "cannon", 362, 35, 1, true],
  ],
  poor: [
    [2265, "cannon", 484, 35, 1, true], [9555, "cannon", 305, 35, 1, true], [16845, "napalm", 237, 35, 1, true], [22830, "cannon", 507, 35, 1, true],
    [28905, "cannon", 480, 35, 1, true], [36195, "cannon", 571, 35, 1, true], [42360, "cannon", 258, 35, 1, true], [48795, "cannon", 190, 35, 1, true],
    [55905, "cannon", 609, 35, 1, true], [62070, "cannon", 567, 35, 1, true], [69270, "mortar", 574, 35, 1, true], [75660, "cannon", 527, 35, 1, true],
    [82050, "cannon", 464, 35, 1, true], [88665, "cannon", 384, 35, 1, true], [95775, "cannon", 325, 35, 1, true], [101715, "cannon", 474, 35, 1, true],
    [107700, "cannon", 198, 35, 1, true], [114450, "cannon", 449, 35, 1, true],
  ],
};
t.case('typical and poor bots at Stormwing fire the same shots as before C10-N37, to the byte', () => {
  for (const name of ['typical', 'poor']) {
    const A = botArena({ boss: 'stormwing', profile: name, botSeed: 37, players: 2 });
    A.run(A.fight.startAt + 120000);
    const shots = A.fires.map((f) => [f.at - A.fight.startAt, f.shot.w, f.shot.a, f.shot.p, f.shot.f, !!(f.r && f.r.ok)]);
    ok(shots.length >= 12 && shots.some((q) => q[1] !== 'cannon'), `${name}: ${shots.length} shots, ${shots.filter((q) => q[1] !== 'cannon').length} with a special`);
    // Exact, to the byte; on a failure the message also names the first shot
    // that differs and both of its forms, since the kit clips a long value
    // (final review FR-54).
    const want = STORMWING_BEFORE[name];
    const at = Array.from({ length: Math.max(shots.length, want.length) }, (_, k) => k).find((k) => JSON.stringify(shots[k]) !== JSON.stringify(want[k]));
    const where = at === undefined ? '' : `; first differing shot ${at} of ${shots.length} (want ${want.length}): got ${JSON.stringify(shots[at])}, want ${JSON.stringify(want[at])}`;
    eq(JSON.stringify(shots), JSON.stringify(want), `${name}: the same shots as before, to the byte${where}`);
  }
});

t.case('a skilled bot at Stormwing: the same seed gives the same shots twice (C10-N37)', () => {
  // Played twice from one seed with the clock and the unseeded random number booby-trapped, as in
  // 'bots are pure': the same frames and the same shots, its specials first; another seed, others.
  const play = (botSeed) => {
    const A = botArena({ boss: 'stormwing', profile: 'skilled', botSeed, players: 2 });
    A.run(A.fight.startAt + 120000);
    return { frames: JSON.stringify(A.frames), shots: A.fires.map((f) => [f.at, f.shot.w, f.shot.a, f.shot.p, f.shot.f]) };
  };
  const trap = () => { throw new Error('a clock or an unseeded random number was read'); };
  const keep = { random: Math.random, now: Date.now, perf: performance.now };
  let one, two, other;
  try {
    Math.random = trap; Date.now = trap; performance.now = trap;
    one = play(13); two = play(13); other = play(14);
  } finally {
    Math.random = keep.random; Date.now = keep.now; performance.now = keep.perf;
  }
  const n = 3 * SPECIAL_SHOTS;
  ok(one.shots.length >= 15 && one.shots.slice(0, n).every((q) => q[1] !== 'cannon'), `${one.shots.length} shots in 2:00, its ${n} specials first (${one.shots.map((q) => q[1]).join(', ')})`);
  ok(one.frames === two.frames, 'the same seed: the same frames, to the byte');
  eq(one.shots, two.shots, 'and the same shots');
  ok(JSON.stringify(one.shots) !== JSON.stringify(other.shots), 'another seed: other shots');
});

// ---- 6. Bots are pure ------------------------------------------------------------------------
t.case('bots are pure', () => {
  // The whole text is read, comments included, as wb_fight's purity case
  // reads the fight's files.
  const BAN = /Date\.now|setTimeout|setInterval|Math\.random|crypto|performance\.now|process\.|from\s+'node:/;
  for (const f of ['aim.js', 'bots.js']) {
    SRC(`../server/worldboss/${f}`).split('\n').forEach((line, i) => {
      const m = line.match(BAN);
      ok(!m, `server/worldboss/${f}:${i + 1} uses ${m && m[0]}; time comes in as now and randomness from rng.js streams`);
    });
  }
  // A bot's fight is a function of its seeds and the times it is given:
  // the same fight twice, step for step, sends the same frames; another
  // bot seed aims other shots. While it runs, the clock and the unseeded
  // random number are booby-trapped, so a hidden read of either throws.
  const trap = () => { throw new Error('a clock or an unseeded random number was read'); };
  const keep = { random: Math.random, now: Date.now, perf: performance.now };
  const play = (botSeed) => {
    const A = botArena({ botSeed, players: 2 });
    A.fight.hooks.addRecord({ id: 'mk', weapon: 'regolith_spit', t0: 5000 + A.now(), markerAt: 5000 + A.now(), impactAt: 7000 + A.now(), markers: [{ k: 'circle', x: 22740, r: 500 }], seed: 1, targets: [], show: true });
    A.run(A.now() + 40000);
    return { frames: JSON.stringify(A.frames), fires: A.fires.map((f) => [f.at, f.shot.w, f.shot.a, f.shot.p]) };
  };
  let one, two, other;
  try {
    Math.random = trap; Date.now = trap; performance.now = trap;
    one = play(11); two = play(11); other = play(12);
  } finally {
    Math.random = keep.random; Date.now = keep.now; performance.now = keep.perf;
  }
  ok(one.fires.length >= 5, `the bot fired ${one.fires.length} times in 40 s`);
  ok(one.frames === two.frames, 'the same seeds: the same frames, to the byte');
  // It brings the fight up to the time it is given itself: stepped alone,
  // with nothing else stepping the fight, it plays exactly the same.
  const alone = (() => {
    const A = botArena({ botSeed: 11, players: 2 });
    A.fight.hooks.addRecord({ id: 'mk', weapon: 'regolith_spit', t0: 5000 + A.now(), markerAt: 5000 + A.now(), impactAt: 7000 + A.now(), markers: [{ k: 'circle', x: 22740, r: 500 }], seed: 1, targets: [], show: true });
    A.run(A.now() + 40000, { botOnly: true });
    return JSON.stringify(A.frames);
  })();
  ok(alone === one.frames, 'stepped on its own: the same frames');
  ok(JSON.stringify(one.fires) !== JSON.stringify(other.fires), 'another bot seed: other shots');
  // A wrong call is a bug in the caller: it throws when the bot is made,
  // never at its first step.
  const A = botArena();
  const good = { id: ID(1), profile: 'typical', rng: makeRng(1), fight: A.fight, script: STUB, boss: 'cratermaw' };
  eq(typeof createBot(good).step, 'function', 'a good call makes a bot with step(now)');
  for (const [what, bad] of [
    ['an unknown profile', { ...good, profile: 'expert' }],
    ['a profile with a bad field', { ...good, profile: { ...PROFILES.typical, weakFrac: 2 } }],
    ['no stream', { ...good, rng: null }],
    ['no fight', { ...good, fight: null }],
    ['no boss script', { ...good, script: {} }],
    ['another boss than the fight\'s', { ...good, boss: 'hydra' }],
    ['no identity', { ...good, id: '' }],
  ]) {
    let threw = false;
    try { createBot(bad); } catch (e) { threw = true; }
    ok(threw, `${what}: throws`);
  }
  // Not seated (yet, or any more), it does nothing.
  const lone = createBot({ ...good, id: ID(9) });
  lone.step(A.fight.startAt + 5000);
  eq(A.frames.filter((e) => ['shot', 'you'].includes(e.frame.op)).length, 0, 'a bot with no seat fires nothing and is told nothing');
});

await t.run();
