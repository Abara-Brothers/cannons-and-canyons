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
//   --shells 100   the spec's most in flight (5.8, "at most about 100 shells"), counted in projectiles,
//                  since the re-test asks every projectile of every shot again (fight.js stale). The cannon
//                  alone cannot reach it: with the 5 s reload, about one shell a player is up at once. So
//                  the players fire the Cluster Bombs of their racks (two a player, game-core's 'cluster':
//                  one shell that bursts at the apex into five bomblets), in volleys of 25 timed to put
//                  their bomblets in the air at the boss's next moving attack (runOne, below), and the
//                  cannon once their clusters are spent, all lobs (75 to 86.9 degrees, power 86 to 100).
//                  Every gen-change step is timed with the projectiles in flight when it started (out of
//                  the muzzle or the burst, not landed, not dropped); a boss's 100-shell numbers are over
//                  its gen changes with FULL or more in flight, and every gen change is reported beside
//                  them. No gate (C10-N32 (1)), recorded per boss.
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

// One run, in this process: { boss, run, shells, steps: [[ms, inFlight]], fired, clusters, inFlightMax, state },
// inFlight the projectiles in flight when the step started.
async function runOne(root, boss, run, shells, secs) {
  const imp = (f) => import(pathToFileURL(join(root, f)).href);
  const { createFight } = await imp('server/worldboss/fight.js');
  const { pointTime } = await imp('public/wb/shot-state.js');
  const S = await imp('public/wb/boss-script.js');
  const { HIT } = await imp('public/wb/hit-volumes.js');
  const { BOSSES, SPECIAL_SHOTS } = await imp('public/wb/wb-const.js');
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
  // a player's fire facing f, or facing the other way when that is refused: the fight's last answer
  const fire = (i, w, a, p, f) => {
    const r = fight.fire(ID(i), { w, a, p, f }, t);
    return r.ok ? r : fight.fire(ID(i), { w, a, p, f: -f }, t);
  };
  // the projectiles in flight at t: out of the muzzle or the burst, not landed and not dropped
  const inFlight = () => {
    let n = 0;
    for (const sh of fight.shells()) {
      for (const q of sh.proj) if (!q.arrived && !q.dropped && pointTime(sh.frame.t0, q.offset) <= t) n++;
    }
    return n;
  };
  let fired = 0, clusters = 0;
  // S23's opening: each player fires once, 20 ms apart (at 100 shells, the first lob)
  for (let i = 1; i <= PLAYERS; i++) {
    const o = shells >= FULL ? aim(i, -1) : { a: 450 + ((i * 37 + r0 * 53) % 400), p: 40 + ((i * 13 + r0 * 29) % 50) };
    if (fire(i, 'cannon', o.a, o.p, 1).ok) fired++;
    t += 20;
    fight.step(t);
  }
  // At 100 shells: the boss's moving attacks come on the AI's steady beat, each one a gen change. The players
  // keep their Cluster Bombs for the attack the bench expects next (the last one's start plus the gap before
  // it), in two crews (players 1-25 and 26-50) that take turns, and a crew fires its volley LEAD before that
  // moment, so its bomblets are in the air when it comes. LEAD is the time from a fire to the middle of its
  // bomblets' flight: three quarters of the opening's median lob to begin with, then the last volley's own.
  // A player with no cluster left fires the cannon on their reload.
  const moving = () => fight.rec.attacks.filter((x) => S.MOVES[x.weapon] === true).map((x) => x.t0);
  const left = new Array(PLAYERS + 1).fill(SPECIAL_SHOTS);
  const flights = shells >= FULL ? fight.shells().map((sh) => sh.proj[0].at - sh.frame.t0).filter((d) => d > 0) : [];
  let lead = flights.length ? 0.75 * quantile(flights, 0.5) : 2000, volley = 0, aimedAt = null;
  const steps = [];
  let inFlightMax = 0, k = 0;
  const end = t + secs * 1000;
  while (t < end && fight.state !== 'ending' && fight.state !== 'closed') {
    const at = shells >= FULL ? moving() : [];
    const next = at.length >= 2 ? 2 * at[at.length - 1] - at[at.length - 2] : null;
    // an expected attack's volley goes at the first step from LEAD before it, or not at all (a later volley
    // would not be up in time)
    const due = next !== null && next !== aimedAt && t >= next - lead;
    const now = due && t < next - lead + STEP_MS;
    const mids = [];
    for (let i = 1; i <= PLAYERS; i++) {
      const { a, p } = aim(i, k), f = i % 2 ? 1 : -1;
      if (shells >= FULL && left[i] > 0) {
        if (!now || (i <= PLAYERS / 2) !== (volley % 2 === 0)) continue;
        const r = fire(i, 'cluster', a, p, f);
        if (r.why === 'ammo') left[i] = 0;
        if (!r.ok) continue;
        left[i]--;
        fired++;
        clusters++;
        const sh = fight.shells().at(-1);
        for (const q of sh.proj.slice(1)) mids.push((pointTime(sh.frame.t0, q.offset) + q.at) / 2 - sh.frame.t0);
        continue;
      }
      if (fire(i, 'cannon', a, p, f).ok) fired++;
    }
    if (due) aimedAt = next;
    if (now) {
      volley++;
      if (mids.length) lead = quantile(mids, 0.5);
    }
    const g0 = fight.rec.gen, n0 = inFlight();
    inFlightMax = Math.max(inFlightMax, n0);
    t += STEP_MS;
    const a0 = performance.now();
    fight.step(t);
    const ms = performance.now() - a0;
    if (fight.rec.gen !== g0) steps.push([+ms.toFixed(3), n0]);
    k++;
  }
  return { boss, run, shells, steps, fired, clusters, inFlightMax, state: fight.state };
}

// A boss's runs, each in a fresh process.
function runBoss(root, boss, runs, shells, secs) {
  const out = [];
  for (let r = 1; r <= runs; r++) {
    const c = spawnSync(process.execPath, [HERE, '--child', boss, String(r), String(shells), String(secs), root], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (c.status !== 0) throw new Error(`retest-bench: ${boss} run ${r} exited ${c.status}: ${(c.stderr || '').trim().slice(0, 600)}`);
    out.push(JSON.parse(c.stdout.trim().split('\n').pop()));
  }
  // the median, p95 and max of each run's worst step and of every step, over the gen-change steps that keep(s)
  const over = (keep) => {
    const kept = out.map((o) => o.steps.filter(keep).map((s) => s[0]));
    const worst = kept.filter((v) => v.length).map((v) => Math.max(...v));
    const every = kept.flat();
    return {
      runs: worst.length,
      worst: { median: quantile(worst, 0.5), p95: quantile(worst, 0.95), max: worst.length ? Math.max(...worst) : null },
      every: { n: every.length, median: quantile(every, 0.5), p95: quantile(every, 0.95), max: every.length ? Math.max(...every) : null },
    };
  };
  const all = over(() => true);
  // a run with no gen change counts as 0 ms in the gate's list, as before
  const worst = out.map((o) => (o.steps.length ? Math.max(...o.steps.map((s) => s[0])) : 0));
  const atGen = out.flatMap((o) => o.steps.map((s) => s[1]));
  return {
    boss, runs: out,
    worst: { median: quantile(worst, 0.5), p95: quantile(worst, 0.95), max: Math.max(...worst) },
    every: all.every,
    full: shells >= FULL ? over((s) => s[1] >= FULL) : null,
    inFlightMax: Math.max(...out.map((o) => o.inFlightMax)),
    inFlightAtGen: { min: atGen.length ? Math.min(...atGen) : null, median: quantile(atGen, 0.5), max: atGen.length ? Math.max(...atGen) : null },
    // the slowest gen-change step of every run, [ms, in flight]
    slowest: out.flatMap((o) => o.steps).reduce((m, s) => (!m || s[0] > m[0] ? s : m), null),
    clusters: out.reduce((n, o) => n + o.clusters, 0),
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
  console.log(`retest-bench: ${runs} fresh runs a boss, ${PLAYERS} players ${shells >= FULL ? `lobbing, with the clusters of their racks, for ${FULL} or more projectiles in flight` : 'firing on their reload'}, ${secs} s a run, root ${root}`);
  const all = [];
  let over = false;
  for (const boss of bosses) {
    const b = runBoss(root, boss, runs, shells, secs);
    all.push(b);
    const pass = b.worst.median <= GATE_MS;
    if (shells < FULL && !pass) over = true;
    const gate = shells < FULL ? `  (gate ${GATE_MS} ms on the median: ${pass ? 'pass' : 'OVER'})` : '  (no gate)';
    const g = b.inFlightAtGen;
    console.log(`  ${boss}: worst gen-change step a run: median ${f(b.worst.median)} ms, p95 ${f(b.worst.p95)}, max ${f(b.worst.max)}; every gen-change step (${b.every.n}): median ${f(b.every.median)}, p95 ${f(b.every.p95)}, max ${f(b.every.max)}; projectiles in flight at a gen change ${g.min}-${g.max} (median ${g.median}), most ${b.inFlightMax}; slowest ${b.slowest ? `${f(b.slowest[0])} ms with ${b.slowest[1]} in flight` : '-'}${gate}`);
    if (b.full) console.log(`    with ${FULL} or more in flight (${b.full.every.n} gen changes, in ${b.full.runs} of ${runs} runs; ${b.clusters} clusters fired in all): worst a run: median ${f(b.full.worst.median)} ms, p95 ${f(b.full.worst.p95)}, max ${f(b.full.worst.max)}; every: median ${f(b.full.every.median)}, p95 ${f(b.full.every.p95)}, max ${f(b.full.every.max)}`);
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
