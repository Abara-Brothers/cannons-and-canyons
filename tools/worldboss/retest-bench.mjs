// tools/worldboss/retest-bench.mjs
//
// The re-test budget (spec 5.8; ruling C10-N32 (1); task S23b), kept so S25 and R13 can measure it again. A
// record that moves the boss starts a new pose generation, and the fight tests every shell in flight again
// before its next frame (server/worldboss/fight.js scriptRecord, retest, stale). This runs S23's scenario:
// one arena of the boss's own level, PLAYERS players in every lane (the far lanes included), each firing
// the cannon once, 20 ms apart, and then the moment the reload lets them, the fight stepped every STEP_MS on
// a virtual clock for SECS seconds. It times every fight step whose pose generation changed: that step holds
// the re-test and everything else the step did, so it is the re-test's time or more, never less.
//
// Each run is a fresh node process (a fresh heap and a cold JIT, as a server meets its first fight) and its
// own fight: run r is seeded 6 + r and its players' aims are turned by r - 1, so run 1 is S23's own fight
// (seed 7). A boss's result is over its runs: the median, p95 and max of each run's worst gen-change step
// (the gate, C10-N32 (1): the median at most GATE_MS for every boss, on mains power), and the median, p95
// and max of every gen-change step of every run.
//
//   --shells 100   the spec's most in flight (5.8, "at most about 100 shells"): the players lob the longest
//                  flights the aim allows (75 to 86.9 degrees, power 86 to 100), so as many shells are up
//                  at once as the reload lets; every gen-change step is timed, with the shells in flight
//                  when it started, and the most in flight is reported (the reload and the flight times
//                  cap it, below 100 in some arenas). No gate (C10-N32 (1)), recorded per boss.
//
// The time is wall time in the child (performance.now), so it is the machine's: record pmset -g batt
// beside it, never trust a run whose window holds a sleep (rulings C10-N20 (7), C10-N21 (5)), and never
// count frames. --root runs the same scenario on another tree (an older commit's files, for a
// before-and-after table); --json writes every run's numbers.
//
// node tools/worldboss/retest-bench.mjs [--runs 10] [--boss cratermaw,scorpion,...] [--shells 50|100]
//   [--secs 60] [--root DIR] [--json FILE]
// Exits 1 when a boss's median is over GATE_MS (the 50-player scenario only), 2 on bad arguments, else 0.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

export const GATE_MS = 40, PLAYERS = 50, STEP_MS = 45, SECS = 60, RUNS = 10, FULL = 100;
const HERE = fileURLToPath(import.meta.url);
const ROOT0 = fileURLToPath(new URL('../..', import.meta.url));
const BOSS_IDS = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
const T_OPEN = 1793577600000;
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;

// The q quantile of a list of numbers (nearest rank), or null for none.
export function quantile(list, q) {
  if (!list.length) return null;
  const v = list.slice().sort((a, b) => a - b);
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil(q * v.length) - 1))];
}

// One run, in this process: { boss, run, shells, steps: [[ms, inFlight]], fired, inFlightMax, state }.
async function runOne(root, boss, run, shells, secs) {
  const imp = (f) => import(pathToFileURL(join(root, f)).href);
  const { createFight } = await imp('server/worldboss/fight.js');
  const S = await imp('public/wb/boss-script.js');
  const { HIT } = await imp('public/wb/hit-volumes.js');
  const { BOSSES } = await imp('public/wb/wb-const.js');
  const tuning = JSON.parse(readFileSync(join(root, 'server/worldboss/tuning.json'), 'utf8'));
  let t = T_OPEN;
  const fight = createFight({ level: BOSSES[boss].level, idx: 1, seed: 6 + run, openAt: t, tuning, script: S, volumes: HIT, out: () => {} });
  if (fight.bossId !== boss) throw new Error(`retest-bench: level ${BOSSES[boss].level} fights ${fight.bossId}, not ${boss}`);
  for (let i = 1; i <= PLAYERS; i++) fight.join({ id: ID(i), name: 'T' + i, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, t);
  t += 3100;
  fight.step(t);
  const r0 = run - 1;
  // the aims (tenths of a degree, power): S23's spread, 30-79.9 degrees and power 35-94, turned by the run;
  // at 100 shells, lobs
  const aim = shells >= FULL
    ? (i, k) => ({ a: 750 + ((i * 17 + k * 5 + r0 * 13) % 120), p: 86 + ((i * 7 + k * 3 + r0) % 15) })
    : (i, k) => ({ a: 300 + ((i * 37 + k * 11 + r0 * 53) % 500), p: 35 + ((i * 13 + k * 7 + r0 * 29) % 60) });
  const fire = (i, a, p, f) => fight.fire(ID(i), { w: 'cannon', a, p, f }, t).ok || fight.fire(ID(i), { w: 'cannon', a, p, f: -f }, t).ok;
  let fired = 0;
  // S23's opening: each player fires once, 20 ms apart (at 100 shells, the first lob)
  for (let i = 1; i <= PLAYERS; i++) {
    const o = shells >= FULL ? aim(i, -1) : { a: 450 + ((i * 37 + r0 * 53) % 400), p: 40 + ((i * 13 + r0 * 29) % 50) };
    if (fire(i, o.a, o.p, 1)) fired++;
    t += 20;
    fight.step(t);
  }
  const steps = [];
  let inFlightMax = 0, k = 0;
  const end = t + secs * 1000;
  while (t < end && fight.state !== 'ending' && fight.state !== 'closed') {
    for (let i = 1; i <= PLAYERS; i++) {
      const { a, p } = aim(i, k);
      if (fire(i, a, p, i % 2 ? 1 : -1)) fired++;
    }
    const g0 = fight.rec.gen, n0 = fight.shells().length;
    inFlightMax = Math.max(inFlightMax, n0);
    t += STEP_MS;
    const a0 = performance.now();
    fight.step(t);
    const ms = performance.now() - a0;
    if (fight.rec.gen !== g0) steps.push([+ms.toFixed(3), n0]);
    k++;
  }
  return { boss, run, shells, steps, fired, inFlightMax, state: fight.state };
}

// A boss's runs, each in a fresh process.
function runBoss(root, boss, runs, shells, secs) {
  const out = [];
  for (let r = 1; r <= runs; r++) {
    const c = spawnSync(process.execPath, [HERE, '--child', boss, String(r), String(shells), String(secs), root], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (c.status !== 0) throw new Error(`retest-bench: ${boss} run ${r} exited ${c.status}: ${(c.stderr || '').trim().slice(0, 600)}`);
    out.push(JSON.parse(c.stdout.trim().split('\n').pop()));
  }
  const worst = out.map((o) => (o.steps.length ? Math.max(...o.steps.map((s) => s[0])) : 0));
  const every = out.flatMap((o) => o.steps.map((s) => s[0]));
  return {
    boss, runs: out,
    worst: { median: quantile(worst, 0.5), p95: quantile(worst, 0.95), max: Math.max(...worst) },
    every: { n: every.length, median: quantile(every, 0.5), p95: quantile(every, 0.95), max: every.length ? Math.max(...every) : null },
    inFlightMax: Math.max(...out.map((o) => o.inFlightMax)),
    inFlightAtGen: Math.max(0, ...out.flatMap((o) => o.steps.map((s) => s[1]))),
  };
}

const main = (argv) => {
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const runs = Number(opt('--runs', RUNS)), shells = Number(opt('--shells', PLAYERS)), secs = Number(opt('--secs', SECS));
  const root = opt('--root', ROOT0), json = opt('--json', null);
  const bosses = opt('--boss', BOSS_IDS.join(',')).split(',');
  if (!(Number.isInteger(runs) && runs >= 1) || ![PLAYERS, FULL].includes(shells) || !(secs > 0) || bosses.some((b) => !BOSS_IDS.includes(b))) {
    console.error('retest-bench: --runs N (a whole number, at least 1), --shells 50 or 100, --secs S (above 0), --boss from ' + BOSS_IDS.join(','));
    process.exit(2);
  }
  const f = (v) => (v === null ? '-' : v.toFixed(1));
  console.log(`retest-bench: ${runs} fresh runs a boss, ${PLAYERS} players ${shells >= FULL ? 'lobbing for the most shells in flight' : 'firing on their reload'}, ${secs} s a run, root ${root}`);
  const all = [];
  let over = false;
  for (const boss of bosses) {
    const b = runBoss(root, boss, runs, shells, secs);
    all.push(b);
    const pass = b.worst.median <= GATE_MS;
    if (shells < FULL && !pass) over = true;
    const gate = shells < FULL ? `  (gate ${GATE_MS} ms on the median: ${pass ? 'pass' : 'OVER'})` : '  (no gate)';
    console.log(`  ${boss}: worst gen-change step a run: median ${f(b.worst.median)} ms, p95 ${f(b.worst.p95)}, max ${f(b.worst.max)}; every gen-change step (${b.every.n}): median ${f(b.every.median)}, p95 ${f(b.every.p95)}, max ${f(b.every.max)}; most shells in flight ${b.inFlightMax} (${b.inFlightAtGen} at a gen change)${gate}`);
  }
  if (json) writeFileSync(json, JSON.stringify({ runs, shells, secs, root, bosses: all }, null, 1));
  process.exit(over ? 1 : 0);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  if (argv[0] === '--child') {
    const [, boss, run, shells, secs, root] = argv;
    runOne(root, boss, Number(run), Number(shells), Number(secs)).then((o) => { console.log(JSON.stringify(o)); process.exit(0); }, (e) => { console.error((e && e.stack) || e); process.exit(1); });
  } else main(argv);
}
