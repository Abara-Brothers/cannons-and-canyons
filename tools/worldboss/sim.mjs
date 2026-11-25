#!/usr/bin/env node
// tools/worldboss/sim.mjs -- the World Boss tuning harness (Plan S task S24;
// spec 4.4, 4.5; rulings C10-N35, C10-N36).
//
// WHY THIS FILE EXISTS. No number of the World Boss's health, danger, mega
// bar or floor is guessed into the release (spec 4): the starting values in
// server/worldboss/tuning.json are inputs, and the shipped values are what
// this harness solves inside the acceptance bands of spec 4.4, by playing
// the server's own fight (sim-worker.mjs runFight: fight.js, its boss AI,
// the computer tanks, the real boss script and hit volumes) thousands of
// times on a virtual clock, from seeds, across the Mac's cores.
//
// Usage:
//   node tools/worldboss/sim.mjs <bench|danger|health|mega|deaths|crowd|all> [--levels 1-5] [--out <report.json>]
//   node tools/worldboss/sim.mjs --gates [--levels 1-5] [--out <report.json>]
// and, for every command:
//   --tuning <file>  the tuning read and written (default the tracked
//                    server/worldboss/tuning.json). wb_sim's dry run passes a
//                    temporary copy, so the suite never writes the tracked
//                    file (ruling RL-14);
//   --workers <n>    worker threads (default os.availableParallelism() - 1);
//   --only <g1,..>   (--gates) these gates' cells only, and --runs <n> runs
//                    per cell: a partial run for the suite, never a release
//                    check (its passed and failed count only the gates run);
//   --from <pass>    (all) go on from bench, danger, health, mega, deaths,
//                    crowd or gates, with the tuning and the report the
//                    earlier passes left.
//
// What each command does (spec 4.5's order):
//   bench   a one-minute benchmark of the work per shot on one thread. The
//           tuning grid is the spec's nodes 1, 2, 3, 5, 10, 15, 25 and 50 (the
//           rest interpolated); over 1.5 times the spec's 1.2 ms it is cut to
//           the nodes 1, 3, 10, 25 and 50, and the report says so;
//   danger  pass 1: typical crowds at every node of sNodes against a boss
//           that cannot be hurt, for the whole 10:00 (from 15 on the live
//           rule, so against the mega form, as gate 5's cells there are); the
//           crowd factor d[L](n) is set at each node so the deaths a 6:30
//           fight would bring sit inside gate 5 at that crowd, and D[L] takes
//           the level's middle of them, so d's median is 1 (ruling C10-N36:
//           an attack's damage factor is D[L] x d[L](n_scale));
//   health  pass 2: typical crowds at the grid's nodes with the merge held
//           (ruling C10-N35); base(n) = H x n x s(n) is corrected by 6:30 /
//           the median time to kill, at most 6 rounds a cell; then smoothed
//           so base never falls as the crowd grows, and re-checked at every
//           node;
//   mega    pass 3: M[L] for gate 7's two parts at the grid's nodes of 15 or more:
//           the merge held and forced at a seeded minute of 1-7, and the live
//           rule with the whole crowd there from the spawn;
//   deaths  gate 5's own cells at every node (typical; below 15 the held
//           fights, which are the live ones there; from 15 the live mega
//           fights): a node whose deaths sit outside gate 5 has its d set
//           again, and then health and mega run again on it, up to
//           DEATH_CYCLES times (the danger pass's boss stays in phase 1, and
//           a real fight's later phases are more dangerous);
//   crowd   pass 4: F[L], the highest floor under which the shrinking crowd
//           of gate 9 still wins, checked against gate 10;
//   all     bench, the passes in that order, then the gate run;
//   --gates the gate run: gates 1-10 on seeds no pass used, 60 runs a cell and
//           200 for n <= 3. It writes gates {at, sources, passed, failed}
//           into the tuning, sources being the SHA-256 of every file the
//           simulation runs, concatenated in SOURCE_FILES's order (below;
//           final review FR-44) and hashed once as the run starts, before
//           the worker pool (FR-57), and exits 0 only when all 10 gates pass.
// Every pass writes the tuning file when it ends, so a run cut short (the
// Mac asleep, a worker's fault) goes on from the next pass by its command.
// solved is true only in a tuning whose last write was a full gate run (every
// gate, every level, the gate run's own runs) that passed all ten: every
// other write, a pass's or a failing or partial gate run's, sets it false
// (final review FR-58).
// The seeds are fnv1a32(tag) x 4096 + run, the tag naming the pass, round,
// cell and part; the gate run's tags all begin 'gates|', which no pass uses.
import { Worker } from 'node:worker_threads';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { runFight, LANE_GROUPS } from './sim-worker.mjs';
import { MEGA_AT, CLOCK_MS } from '../../public/wb/wb-const.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const TUNING_FILE = path.join(ROOT, 'server/worldboss/tuning.json');
// Every file the simulation runs, in this fixed order (final review FR-44;
// ruling C10-N42 (6)): the eight the ruling names (the fight, the bosses,
// aiming, the attacks, the lanes, the computer tanks, the boss script and
// its hit volumes), then the rest of the import graph of this file and
// sim-worker.mjs (the seeded random numbers, scoring, the protocol the fight
// builds its frames with, game-core's shot physics, the arena ground, the
// shot state and the constants), then the harness's own two files, whose
// bands and fight driver decide a gate as much as the fight does. wb_sim
// checks the list against the import graph read from the files themselves.
export const SOURCE_FILES = [
  'server/worldboss/fight.js', 'server/worldboss/bosses.js', 'server/worldboss/aim.js',
  'server/worldboss/attacks.js', 'server/worldboss/lanes.js', 'server/worldboss/bots.js',
  'public/wb/boss-script.js', 'public/wb/hit-volumes.js',
  'server/worldboss/rng.js', 'server/worldboss/score.js', 'server/worldboss/protocol.js',
  'public/game-core.js', 'public/wb/arena-ground.js', 'public/wb/shot-state.js', 'public/wb/wb-const.js',
  'tools/worldboss/sim-worker.mjs', 'tools/worldboss/sim.mjs',
];

// ---- The bands (spec 4.4), as the spec writes them ------------------------------
const TARGET_MS = 390000;                     // 6:30, the middle of gate 1's band
const G1_BAND = [360000, 420000];             // gate 1: 6:00-7:00
const G7_BAND = [360000, 450000];             // gate 7: 6:00-7:30
const G1_WINS = 0.9, G2_WINS = 0.8, G4_WINS = 0.98, G7_WINS = 0.85, G8_WINS = 0.75, G9_WINS = 0.6;
// Gate 3 as the owner restated it (ruling C10-N36, "Win, but slower"): the
// poor crowd's median time to kill over the typical crowd's on the same rule
// (an escape counted as 10:00), at least 1.10 as the median of a level's
// cells of 5 or more and at least 1.00 in every one of them.
const G3_LEVEL = 1.1, G3_CELL = 1;
const G4_TTK_MS = 240000;                     // gate 4: the skilled median at least 4:00
const G5_BAND = [[0, 1], [0, 1.5], [1, 2], [1.5, 3], [2, 4]]; // gate 5: median deaths, by level
const G6_CREDIT = 0.9;                        // gate 6: 90% of the half-stayers reach 1%
const G10_GAIN_MS = 15000;                    // gate 10: not more than 15 s shorter
const POOR_FROM = 5;                          // gate 3: the poor crowd from 5 players
const RUNS_GATE = (n) => (n <= 3 ? 200 : 60);
// The passes' own runs, fewer than the gate run's: each round only steers the
// next, and the gate run on fresh seeds is what decides.
const RUNS_TUNE = (n) => (n <= 3 ? 60 : 24);
const RUNS_DANGER = (n) => (n <= 3 ? 16 : 6);
const ROUNDS = 6;                             // at most 6 rounds a cell (4.5)
// A cell whose median is this near 6:30, winning this often, needs no more
// rounds: the gate run's 60 or 200 fresh fights then land inside 6:00-7:00.
const NEAR_MS = 12000, NEAR_WINS = 0.95;
// The mega pass aims both parts at the middle of 6:00-7:30 and stops once
// every cell is this far inside it.
const MEGA_TARGET_MS = 405000, MEGA_NEAR = [368000, 442000], MEGA_NEAR_WINS = 0.9;
// The crowd pass's aim for gate 9, above its 60% so fresh seeds keep it.
const F_WINS = 0.75, F_LO = 0.05, F_HI = 1, F_STEPS = 5, RUNS_F = 40;
// Gate 5 is on the median of whole deaths, so the passes aim each cell's mean
// deaths where such a median sits inside the band (for counts spread like a
// Poisson count, the median of mean m is at most k while m <= k + 0.67 and at
// least k while m >= k - 0.33; deaths bunch in the near lanes, so the window
// keeps further in): a cell whose mean is outside D_WINDOW, or whose median
// is outside the band, has its d moved toward D_AIM. The aim sits low in
// levels 4 and 5's bands, since a lone skilled player there must still win
// (gate 4).
const D_AIM = [0.7, 0.9, 1.6, 2.3, 2.9];
const D_WINDOW = [[0, 1.1], [0, 1.25], [1.2, 2.2], [1.9, 3.2], [2.3, 4.0]];
const DANGER_ROUNDS = 4;                      // the danger pass's rounds, at most
const DEATH_CYCLES = 3;                       // deaths, then health and mega again, at most
const BENCH_MS = 60000, BENCH_SPEC_MS = 1.2, BENCH_LIMIT = 1.5;
// The about string `all` writes. Its sources sentence follows SOURCE_FILES
// (final review FR-44), and its last sentence is the load test's (task S30).
export const SOLVED_ABOUT = 'World Boss tuning (spec 4.2, 4.5): boss health per player-equivalent H, the crowd factor s at each crowd size in sNodes (linear between nodes), the mega multiplier M, the floor F, the attack-damage factor D, its crowd factor d at each crowd size in sNodes (linear between nodes, read at n_scale; ruling C10-N36) and the attack cadence. Index 0 of H, s, M, F, D, d and cadence.level is level 1; cadence.base is per phase. These are the values tools/worldboss/sim.mjs solved (Plan S task S24): solved is true only when its gate run passed all ten gates of spec 4.4; seeds names the seeds it used, and gates is its last gate run (at, sources: the SHA-256 of every file the simulation runs, concatenated in this order and hashed as the run starts: server/worldboss/fight.js, bosses.js, aim.js, attacks.js, lanes.js, bots.js, public/wb/boss-script.js, hit-volumes.js, server/worldboss/rng.js, score.js, protocol.js, public/game-core.js, public/wb/arena-ground.js, shot-state.js, wb-const.js, tools/worldboss/sim-worker.mjs and sim.mjs; passed, failed). The load test writes arenaMemMiB and roomMemMiB: an arena\'s and a room\'s live memory after collection, in MiB, from one run (5.12\'s room cap divides the first by the second).';
// The tuning rounds' nodes (4.5: the rest interpolated), and the grid cut to
// when the benchmark is slow. The gate run is at every node of sNodes.
const GRID_TUNE = [1, 2, 3, 5, 10, 15, 25, 50];
const GRID_CUT = [1, 3, 10, 25, 50];
const MIXED_N = [5, 20, 50];

// ---- Small helpers -----------------------------------------------------------------
const median = (xs) => {
  const a = [...xs].sort((p, q) => p - q);
  const m = a.length;
  if (!m) return null;
  return m % 2 ? a[(m - 1) / 2] : (a[m / 2 - 1] + a[m / 2]) / 2;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const fin = (v) => (Number.isFinite(v) ? v : null);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r3 = (v) => Math.round(v * 1000) / 1000;
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const mmss = (ms) => {
  if (ms === null || !Number.isFinite(ms)) return 'esc';
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const pct = (v) => (v === null ? '-' : `${(100 * v).toFixed(1)}%`);

function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}
export const seedOf = (tag, k) => fnv1a(tag) * 4096 + k;
const seedsOf = (tag, runs) => Array.from({ length: runs }, (_, k) => seedOf(tag, k));
// Gate 7's held part: the minute the merge is forced, uniform in 1-7, from
// the run's own seed (its own stream, so it moves nothing in the fight).
const minuteOf = (seed) => {
  let h = fnv1a(`megaAt|${seed}`);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  return 1 + (6 * h) / 4294967296;
};

export function sourcesHash(root = ROOT) {
  const h = createHash('sha256');
  for (const f of SOURCE_FILES) h.update(readFileSync(path.join(root, f)));
  return h.digest('hex');
}

// ---- The worker pool -----------------------------------------------------------------
// One fight at a time per worker; a fight's answer comes back with its id. A
// worker that dies fails every fight still out, so a pass stops on a fault
// instead of waiting for answers that will never come.
export function makePool(size = Math.max(1, os.availableParallelism() - 1)) {
  const url = new URL('./sim-worker.mjs', import.meta.url);
  const idle = [], queue = [], pending = new Map(), workers = [];
  let seq = 0, broken = null, closing = false;
  const pump = () => {
    while (idle.length && queue.length) {
      const w = idle.pop(), job = queue.shift();
      pending.set(job.id, job);
      w.postMessage({ id: job.id, task: job.task });
    }
  };
  const fail = (e) => {
    if (closing) return;
    broken = broken || e;
    for (const job of pending.values()) job.no(e);
    pending.clear();
    for (const job of queue.splice(0)) job.no(e);
  };
  for (let i = 0; i < size; i++) {
    const w = new Worker(url);
    w.on('message', ({ id, out, err }) => {
      const job = pending.get(id);
      pending.delete(id);
      idle.push(w);
      if (job) { if (err) job.no(new Error(err)); else job.yes(out); }
      pump();
    });
    w.on('error', fail);
    w.on('exit', (code) => fail(new Error(`a sim worker exited (code ${code})`)));
    workers.push(w);
    idle.push(w);
  }
  return {
    size,
    run(tasks) {
      return Promise.all(tasks.map((task) => new Promise((yes, no) => {
        if (broken) { no(broken); return; }
        queue.push({ id: ++seq, task, yes, no });
        pump();
      })));
    },
    async close() { closing = true; await Promise.all(workers.map((w) => w.terminate())); },
  };
}

// ---- Cells ---------------------------------------------------------------------------
// A cell is one level, crowd and profile (and rule), run on its seeds. All of
// a round's cells go to the pool together, the dearest fights first, so the
// last fights of a batch are short ones and no core waits on one long tail.
function cell(key, spec, runs, tag, T) {
  const tasks = seedsOf(tag, runs).map((seed) => ({
    ...spec, seed, tuning: T,
    ...(spec.megaAtMin === 'seeded' ? { megaAtMin: minuteOf(seed) } : {}),
  }));
  return { key, spec, tasks };
}
const costOf = (t) => t.n * (t.profile === 'poor' ? 1.6 : 1) * (t.hold && t.megaAtMin == null ? 1 : 2) * (t.invulnerable ? 1.5 : 1);
async function runCells(ctx, cells) {
  const flat = [];
  for (const c of cells) for (const t of c.tasks) flat.push({ key: c.key, t });
  flat.sort((a, b) => costOf(b.t) - costOf(a.t));
  const out = await ctx.pool.run(flat.map((f) => f.t));
  const by = new Map(cells.map((c) => [c.key, []]));
  out.forEach((r, i) => by.get(flat[i].key).push(r));
  return by;
}

// What a cell's runs say: wins, the median time to kill (an escape counts as
// longer than any win), deaths, gate 6's credit (kill credit exists only for
// a defeated boss, so it is counted over the won fights; creditAll counts the
// escapes' players too, as 0), by lane group as well.
export function statsOf(rs) {
  const runs = rs.length;
  const won = rs.filter((r) => r.win);
  const deaths = rs.flatMap((r) => r.deathsPerPlayer);
  const half = { n: 0, credit: 0 }, all = { n: 0, credit: 0 };
  const groups = Object.fromEntries(LANE_GROUPS.map(([g]) => [g, { n: 0, credit: 0 }]));
  for (const r of rs) {
    all.n += r.halfStayers.n;
    all.credit += r.halfStayers.credit;
    if (!r.win) continue;
    half.n += r.halfStayers.n;
    half.credit += r.halfStayers.credit;
    for (const [g] of LANE_GROUPS) { groups[g].n += r.creditByLaneGroup[g].n; groups[g].credit += r.creditByLaneGroup[g].credit; }
  }
  const merged = rs.filter((r) => r.mergeAtMs !== null);
  return {
    runs, wins: won.length / runs,
    medTtkMs: fin(median(rs.map((r) => (r.win ? r.ttkMs : Infinity)))),
    // Gate 3's median: an escape counted as 10:00 (ruling C10-N36).
    medTtk10: median(rs.map((r) => (r.win ? r.ttkMs : CLOCK_MS))),
    medDeaths: median(deaths), meanDeaths: r3(mean(deaths)),
    credit: half.n ? half.credit / half.n : null, creditAll: all.n ? all.credit / all.n : null,
    groups, megas: merged.length, medMergeAtMs: fin(median(merged.map((r) => r.mergeAtMs))),
  };
}

// An escape's time to kill had the clock run on at the rate the bar was
// falling: for the corrections only, when more than half of a cell escaped
// and its median says only "longer than 10:00".
const reachMs = (r) => (r.win ? r.ttkMs : CLOCK_MS / Math.max(0.02, 1 - r.hpLeft));

// ---- Tuning ----------------------------------------------------------------------------
export function readTuning(file) { return JSON.parse(readFileSync(file, 'utf8')); }
// The file as it has always been laid out: one key a line, s and d one row
// a line.
export function formatTuning(T) {
  const v = (x) => (Array.isArray(x) ? `[${x.map(v).join(', ')}]`
    : x && typeof x === 'object' ? `{ ${Object.entries(x).map(([k, y]) => `${JSON.stringify(k)}: ${v(y)}`).join(', ')} }`
      : JSON.stringify(x));
  const lines = Object.entries(T).map(([k, x]) => (k === 's' || k === 'd'
    ? `  ${JSON.stringify(k)}: [\n${x.map((row) => `    ${v(row)}`).join(',\n')}\n  ]`
    : `  ${JSON.stringify(k)}: ${v(x)}`));
  return `{\n${lines.join(',\n')}\n}\n`;
}
export function writeTuning(file, T) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, formatTuning(T));
  renameSync(tmp, file);
}
const baseAt = (T, L, n) => T.H[L - 1] * n * sAt(T, L, n);
// The crowd factor at any crowd (fight.js's own rule, 4.2): the node's value
// at a node, a straight line between two.
function sAt(T, L, n) {
  const nodes = T.sNodes, s = T.s[L - 1];
  if (n >= nodes[nodes.length - 1]) return s[s.length - 1];
  for (let i = 0; i < nodes.length - 1; i++) {
    if (n >= nodes[i] && n <= nodes[i + 1]) return s[i] + ((s[i + 1] - s[i]) * (n - nodes[i])) / (nodes[i + 1] - nodes[i]);
  }
  return s[0];
}
// Sets base(n) at the grid's nodes: H is the one player's health (s(1) is
// 1), and each node's s is its base over H x n. Nodes off a cut grid follow
// a straight line of base between their tuned neighbours (4.5).
function setBases(T, L, bases, grid) {
  const H = Math.round(bases.get(1));
  T.H[L - 1] = H;
  const nodes = T.sNodes;
  const tuned = nodes.filter((n) => grid.includes(n));
  T.s[L - 1] = nodes.map((n) => {
    let b = bases.get(n);
    if (b === undefined) {
      const lo = [...tuned].reverse().find((m) => m < n), hi = tuned.find((m) => m > n);
      b = hi === undefined ? (bases.get(lo) * n) / lo : bases.get(lo) + ((bases.get(hi) - bases.get(lo)) * (n - lo)) / (hi - lo);
    }
    return Math.round((b / (H * n)) * 1e4) / 1e4;
  });
  T.s[L - 1][0] = 1;
}
// base(n) must never fall as the crowd grows (4.2: a join never lowers the
// maximum), at every crowd of 1-50, the crowds between nodes included. A node
// whose base falls below a smaller crowd's is raised to it, rounded up.
function smooth(T, L) {
  const nodes = T.sNodes;
  let raised = 0;
  for (let pass = 0; pass < 2000; pass++) {
    let bad = null;
    for (let n = 1; n < 50 && bad === null; n++) if (baseAt(T, L, n + 1) < baseAt(T, L, n) - 1e-9) bad = n;
    if (bad === null) return raised;
    const i = nodes.findIndex((m) => m >= bad + 1);
    const want = baseAt(T, L, bad) / baseAt(T, L, bad + 1);
    T.s[L - 1][i] = Math.ceil(T.s[L - 1][i] * Math.max(want, 1 + 1e-4) * 1e4) / 1e4;
    raised++;
  }
  throw new Error(`smooth: level ${L} base(n) could not be made non-decreasing`);
}
const nonDecreasing = (T, L) => { for (let n = 1; n < 50; n++) if (baseAt(T, L, n + 1) < baseAt(T, L, n) - 1e-9) return false; return true; };

// ---- d from deaths (gate 5) --------------------------------------------------------------
// The step on a node's d that would bring its mean deaths to D_AIM. Deaths do
// not follow the damage factor exactly (a tank either survives a hit or does
// not), so this is a step, re-measured, and at most 3 times either way.
const dStep = (L, m) => (m > 0 ? clamp(D_AIM[L - 1] / m, 1 / 3, 3) : 3);
// A cell gate 5 would fail, or that sits so near the band's edge that fresh
// seeds might: its median outside the band, or its mean outside the window.
function deathsOut(L, st) {
  const [lo, hi] = G5_BAND[L - 1], [wl, wh] = D_WINDOW[L - 1];
  return st.medDeaths < lo || st.medDeaths > hi || st.meanDeaths < wl || st.meanDeaths > wh;
}
// D[L] is the level's danger and d[L] its shape over the crowd: the median of
// a level's d is kept at 1 and D takes the rest. Only the product D x d is
// what an attack does, so this moves the split, never the danger.
function settleD(T, L) {
  const m = median(T.d[L - 1]);
  const D = r3(T.D[L - 1] * m);
  T.d[L - 1] = T.d[L - 1].map((v) => Math.max(1e-4, r4((T.D[L - 1] * v) / D)));
  T.D[L - 1] = D;
}

// ---- The log ----------------------------------------------------------------------------
function makeLog() {
  const t0 = performance.now();
  return (s) => console.log(`[${((performance.now() - t0) / 1000).toFixed(0).padStart(5)} s] ${s}`);
}

// ---- bench -------------------------------------------------------------------------------
// One thread, about a minute: whole 10:00 fights of ten players against a boss
// that cannot be hurt (the danger pass's work), and fifteen merged at 1:00
// (mega fights' work), at every level in turn.
async function bench(ctx) {
  const { T, log } = ctx;
  const t0 = performance.now();
  let shots = 0, fights = 0;
  for (let k = 0; performance.now() - t0 < BENCH_MS; k++) {
    const level = 1 + (k % 5);
    const mega = Math.floor(k / 5) % 2 === 1;
    const r = runFight({ level, n: mega ? 15 : 10, profile: 'typical', seed: seedOf('bench', k), invulnerable: true, megaAtMin: mega ? 1 : null, tuning: T });
    shots += r.shots;
    fights++;
  }
  const msPerShot = (performance.now() - t0) / shots;
  const cut = msPerShot > BENCH_LIMIT * BENCH_SPEC_MS;
  ctx.grid = (cut ? GRID_CUT : GRID_TUNE).slice();
  log(`bench: ${msPerShot.toFixed(3)} ms/shot (${fights} fights, ${shots} shots, one thread)${cut ? `; over ${BENCH_LIMIT} x ${BENCH_SPEC_MS} ms: the grid is cut to the nodes ${GRID_CUT.join(', ')}` : `; the tuning grid is the nodes ${GRID_TUNE.join(', ')}`}`);
  ctx.report.bench = { msPerShot: r3(msPerShot), fights, shots, cut, grid: ctx.grid, workers: ctx.pool.size };
}

// ---- Pass 1: danger --------------------------------------------------------------------------
// Every node of sNodes, since d is solved at each (4.8's targets per attack
// step at 7, 13, 19 and 25, so the danger is no straight line between the
// tuning grid's nodes). The boss cannot be hurt for the whole 10:00; from 15
// the crowd merges at about 0:03 and meets the mega form, as gate 5's cells
// there do. A level whose deaths per 6:30 are outside the window anywhere
// has every node's d stepped toward the aim, and runs again.
async function danger(ctx) {
  const { T, levels, log } = ctx;
  const nodes = T.sNodes;
  const done = new Set();
  const rounds = [];
  for (let round = 1; round <= DANGER_ROUNDS; round++) {
    const todo = levels.filter((L) => !done.has(L));
    if (!todo.length) break;
    const by = await runCells(ctx, todo.flatMap((L) => nodes.map((n) => cell(`${L}/${n}`, { level: L, n, profile: 'typical', invulnerable: true }, RUNS_DANGER(n), `danger|r${round}|L${L}|n${n}`, T))));
    const rec = { round, levels: {} };
    for (const L of todo) {
      // Deaths a player takes in a 6:30 fight at the rate of these 10:00.
      const per = nodes.map((n) => mean(by.get(`${L}/${n}`).flatMap((r) => r.deathsPerPlayer)) * (TARGET_MS / CLOCK_MS));
      const [wl, wh] = D_WINDOW[L - 1];
      const inside = per.every((m) => m >= wl && m <= wh);
      const before = { D: T.D[L - 1], d: [...T.d[L - 1]] };
      if (inside) done.add(L);
      else {
        T.d[L - 1] = T.d[L - 1].map((v, i) => Math.max(1e-4, r4(v * dStep(L, per[i]))));
        settleD(T, L);
      }
      rec.levels[L] = { ...before, perFight: Object.fromEntries(nodes.map((n, i) => [n, r3(per[i])])), next: { D: T.D[L - 1], d: [...T.d[L - 1]] } };
      log(`danger r${round} L${L}: deaths per 6:30 ${nodes.map((n, i) => `n${n} ${per[i].toFixed(2)}`).join(' ')}${inside ? '; inside the window' : `; D ${before.D} -> ${T.D[L - 1]}, d ${T.d[L - 1].join(' ')}`}`);
    }
    rounds.push(rec);
  }
  ctx.report.danger = { rounds, D: [...T.D], d: T.d.map((r) => [...r]) };
}

// ---- Pass 2: health --------------------------------------------------------------------------
async function health(ctx, label = 'health') {
  const { T, levels, grid, log } = ctx;
  const bases = new Map(levels.map((L) => [L, new Map(grid.map((n) => [n, baseAt(T, L, n)]))]));
  const last = new Map();       // `${L}/${n}` -> its latest stats
  const done = new Set();
  const rounds = [];
  for (let round = 1; round <= ROUNDS; round++) {
    const cells = [];
    for (const L of levels) for (const n of grid) {
      if (!done.has(`${L}/${n}`)) cells.push(cell(`${L}/${n}`, { level: L, n, profile: 'typical', hold: true }, RUNS_TUNE(n), `${label}|r${round}|L${L}|n${n}`, T));
    }
    if (!cells.length) break;
    const by = await runCells(ctx, cells);
    const rec = { round, levels: {} };
    for (const L of levels) {
      const ran = grid.filter((n) => by.has(`${L}/${n}`));
      for (const n of ran) last.set(`${L}/${n}`, { ...statsOf(by.get(`${L}/${n}`)), rs: by.get(`${L}/${n}`) });
      const b = bases.get(L);
      const off = [];
      for (const n of ran) {
        const st = last.get(`${L}/${n}`);
        const near = st.medTtkMs !== null && Math.abs(st.medTtkMs - TARGET_MS) <= NEAR_MS && st.wins >= NEAR_WINS;
        if (near) { done.add(`${L}/${n}`); continue; }
        const med = st.medTtkMs !== null ? st.medTtkMs : median(st.rs.map(reachMs));
        b.set(n, b.get(n) * clamp(TARGET_MS / med, 0.3, 6));
        off.push(`n${n} ${mmss(st.medTtkMs)} ${pct(st.wins)}`);
      }
      setBases(T, L, b, grid);
      rec.levels[L] = { cells: Object.fromEntries(ran.map((n) => [n, slim(last.get(`${L}/${n}`))])) };
      log(`${label} r${round} L${L}: ${ran.length} cells run, ${off.length} corrected${off.length ? `: ${off.join('; ')}` : ''}`);
    }
    rounds.push(rec);
  }
  // Smoothed so base(n) never falls with the crowd, then re-checked at every
  // node of sNodes on seeds of its own. A node the rounds did not tune (its
  // base drawn on a straight line between two that were) and that the
  // re-check finds off 6:30 gets its own one correction here, its first,
  // and the smoothing again; the gate run then holds every node to gate 1.
  const smoothed = {};
  for (const L of levels) smoothed[L] = smooth(T, L);
  const nodes = T.sNodes;
  const check = await runCells(ctx, levels.flatMap((L) => nodes.map((n) => cell(`${L}/${n}`, { level: L, n, profile: 'typical', hold: true }, RUNS_TUNE(n), `${label}|check|L${L}|n${n}`, T))));
  const recheck = {};
  const fixed = {};
  for (const L of levels) {
    recheck[L] = Object.fromEntries(nodes.map((n) => [n, slim(statsOf(check.get(`${L}/${n}`)))]));
    const outs = nodes.filter((n) => { const st = recheck[L][n]; return st.medTtkMs === null || st.medTtkMs < G1_BAND[0] || st.medTtkMs > G1_BAND[1] || st.wins < G1_WINS; });
    log(`${label} check L${L}: H ${T.H[L - 1]}, smoothing raised ${smoothed[L]} node(s); medians ${nodes.map((n) => `n${n} ${mmss(recheck[L][n].medTtkMs)}`).join(' ')}; outside gate 1: ${outs.length ? outs.join(', ') : 'none'}`);
    fixed[L] = [];
    for (const n of nodes.filter((m) => !grid.includes(m))) {
      const st = recheck[L][n];
      if (st.medTtkMs !== null && Math.abs(st.medTtkMs - TARGET_MS) <= NEAR_MS && st.wins >= NEAR_WINS) continue;
      const med = st.medTtkMs !== null ? st.medTtkMs : median(check.get(`${L}/${n}`).map(reachMs));
      const i = nodes.indexOf(n);
      T.s[L - 1][i] = Math.round(T.s[L - 1][i] * clamp(TARGET_MS / med, 0.3, 6) * 1e4) / 1e4;
      fixed[L].push(n);
    }
    if (fixed[L].length) {
      smoothed[L] += smooth(T, L);
      log(`${label} check L${L}: interpolated node(s) ${fixed[L].join(', ')} corrected once`);
    }
    if (!nonDecreasing(T, L)) throw new Error(`health: level ${L} base(n) still falls after smoothing`);
  }
  ctx.report[label] = { rounds, smoothed, recheck, fixed, H: [...T.H], s: T.s.map((r) => [...r]) };
}
const slim = (st) => { const { rs, ...rest } = st; return rest; };

// ---- Pass 3: mega -----------------------------------------------------------------------------
// The factor on M a cell's runs say would put it at a time to kill: the time
// after the merge scales with the mega bar (k and the refill fixed), the time
// before it does not; a run the merge never reached is unchanged.
function predicted(rs, f) {
  return rs.map((r) => {
    if (r.mergeAtMs === null) return r.win ? r.ttkMs : Infinity;
    const post = (r.win ? r.ttkMs : reachMs(r)) - r.mergeAtMs;
    return r.mergeAtMs + post * f;
  });
}
function megaFactor(cellsRs) {
  let best = 1, bestScore = -Infinity;
  for (let i = 0; i <= 120; i++) {
    const f = Math.exp(Math.log(0.5) + (Math.log(4) * i) / 120);
    let score = Infinity;
    for (const rs of cellsRs) {
      const p = predicted(rs, f);
      const med = median(p);
      const wins = p.filter((x) => x <= CLOCK_MS).length / p.length;
      const sec = Number.isFinite(med) ? Math.min(med - G7_BAND[0], G7_BAND[1] - med) / 1000 : -1000;
      score = Math.min(score, sec, (wins - G7_WINS) * 300);
    }
    if (score > bestScore + 1e-9 || (Math.abs(score - bestScore) <= 1e-9 && Math.abs(Math.log(f)) < Math.abs(Math.log(best)))) { best = f; bestScore = score; }
  }
  return best;
}
const megaNodes = (ctx) => ctx.grid.filter((n) => n >= MEGA_AT);
function megaCells(T, L, n, tag) {
  return [
    cell(`${L}/${n}/a`, { level: L, n, profile: 'typical', hold: true, megaAtMin: 'seeded' }, RUNS_TUNE(n), `${tag}|a|L${L}|n${n}`, T),
    cell(`${L}/${n}/b`, { level: L, n, profile: 'typical' }, RUNS_TUNE(n), `${tag}|b|L${L}|n${n}`, T),
  ];
}
async function mega(ctx, label = 'mega') {
  const { T, levels, log } = ctx;
  const nodes = megaNodes(ctx);
  const done = new Set();
  const rounds = [];
  for (let round = 1; round <= ROUNDS; round++) {
    const todo = levels.filter((L) => !done.has(L));
    if (!todo.length) break;
    const by = await runCells(ctx, todo.flatMap((L) => nodes.flatMap((n) => megaCells(T, L, n, `${label}|r${round}`))));
    const rec = { round, levels: {} };
    for (const L of todo) {
      const keys = nodes.flatMap((n) => [`${L}/${n}/a`, `${L}/${n}/b`]);
      const st = Object.fromEntries(keys.map((k) => [k, statsOf(by.get(k))]));
      const inside = keys.every((k) => st[k].medTtkMs !== null && st[k].medTtkMs >= MEGA_NEAR[0] && st[k].medTtkMs <= MEGA_NEAR[1] && st[k].wins >= MEGA_NEAR_WINS);
      const before = T.M[L - 1];
      if (inside) done.add(L);
      else T.M[L - 1] = r3(before * megaFactor(keys.map((k) => by.get(k))));
      rec.levels[L] = { M: before, next: T.M[L - 1], cells: st };
      log(`${label} r${round} L${L}: M ${before}${inside ? ' holds' : ` -> ${T.M[L - 1]}`}; ${nodes.map((n) => `n${n} a ${mmss(st[`${L}/${n}/a`].medTtkMs)} ${pct(st[`${L}/${n}/a`].wins)} b ${mmss(st[`${L}/${n}/b`].medTtkMs)} ${pct(st[`${L}/${n}/b`].wins)}`).join('; ')}`);
    }
    rounds.push(rec);
  }
  ctx.report[label] = { rounds, M: [...T.M] };
}

// ---- Gate 5's cells: d again ------------------------------------------------------------------
// The danger pass's boss stays in phase 1, and a real fight's later phases and
// its mega form's attacks are not phase 1's, so d is set again from the cells
// gate 5 reads: below 15 the held fights (the hold changes nothing there),
// from 15 the live mega fights, on seeds of their own. Answers whether any
// node's d moved, after which health and mega run again on it.
async function deaths(ctx, cycle) {
  const { T, levels, log } = ctx;
  const nodes = T.sNodes;
  const by = await runCells(ctx, levels.flatMap((L) => nodes.map((n) => cell(`${L}/${n}`, { level: L, n, profile: 'typical', hold: n < MEGA_AT }, RUNS_TUNE(n), `deaths|c${cycle}|L${L}|n${n}`, T))));
  const out = {};
  let moved = false;
  for (const L of levels) {
    const st = nodes.map((n) => statsOf(by.get(`${L}/${n}`)));
    const off = nodes.filter((n, i) => deathsOut(L, st[i]));
    const before = { D: T.D[L - 1], d: [...T.d[L - 1]] };
    if (off.length) {
      for (const n of off) {
        const i = nodes.indexOf(n);
        T.d[L - 1][i] = Math.max(1e-4, r4(T.d[L - 1][i] * dStep(L, st[i].meanDeaths)));
      }
      settleD(T, L);
      moved = true;
    }
    out[L] = { ...before, off, next: { D: T.D[L - 1], d: [...T.d[L - 1]] }, cells: Object.fromEntries(nodes.map((n, i) => [n, st[i]])) };
    log(`deaths c${cycle} L${L}: median (mean) ${nodes.map((n, i) => `n${n} ${st[i].medDeaths} (${st[i].meanDeaths})`).join(' ')}; ${off.length ? `outside at n ${off.join(', ')}: D ${T.D[L - 1]}, d ${T.d[L - 1].join(' ')}` : 'inside gate 5 at every node'}`);
  }
  (ctx.report.deaths ||= []).push({ cycle, levels: out });
  return moved;
}

// ---- Pass 4: crowd ------------------------------------------------------------------------------
async function crowd(ctx) {
  const { T, levels, log } = ctx;
  const lo = Object.fromEntries(levels.map((L) => [L, F_LO]));
  const hi = Object.fromEntries(levels.map((L) => [L, F_HI]));
  const probes = Object.fromEntries(levels.map((L) => [L, []]));
  const probe = async (F, step) => {
    const cells = levels.map((L) => {
      const TT = structuredClone(T);
      TT.F[L - 1] = F[L];
      return cell(`${L}`, { level: L, n: 20, profile: 'typical', crowd: 'shrink' }, RUNS_F, `crowd|s${step}|L${L}`, TT);
    });
    const by = await runCells(ctx, cells);
    return Object.fromEntries(levels.map((L) => [L, statsOf(by.get(`${L}`))]));
  };
  // The current F first, then halving the interval that holds the highest
  // floor gate 9 still passes with room.
  let F = Object.fromEntries(levels.map((L) => [L, T.F[L - 1]]));
  for (let step = 0; step <= F_STEPS; step++) {
    const st = await probe(F, step);
    for (const L of levels) {
      probes[L].push({ F: F[L], wins: st[L].wins, medTtkMs: st[L].medTtkMs });
      if (st[L].wins >= F_WINS) lo[L] = Math.max(lo[L], F[L]); else hi[L] = Math.min(hi[L], F[L]);
    }
    log(`crowd step ${step}: ${levels.map((L) => `L${L} F ${F[L]} wins ${pct(st[L].wins)}`).join('; ')}`);
    F = Object.fromEntries(levels.map((L) => [L, Math.round(((lo[L] + hi[L]) / 2) * 100) / 100]));
  }
  for (const L of levels) T.F[L - 1] = Math.floor(lo[L] * 100) / 100;
  // Gate 10 at the floor chosen, against the same twenty staying, seed for seed.
  const by = await runCells(ctx, levels.flatMap((L) => [
    cell(`${L}/lr`, { level: L, n: 20, profile: 'typical', crowd: 'leaveReturn' }, RUNS_F, `crowd|g10|L${L}`, T),
    cell(`${L}/stay`, { level: L, n: 20, profile: 'typical' }, RUNS_F, `crowd|g10|L${L}`, T),
  ]));
  const g10 = {};
  for (const L of levels) {
    const a = statsOf(by.get(`${L}/lr`)), b = statsOf(by.get(`${L}/stay`));
    g10[L] = { leaveReturn: a.medTtkMs, stay: b.medTtkMs };
    log(`crowd L${L}: F ${T.F[L - 1]}; gate 10 at it: leave and return ${mmss(a.medTtkMs)}, all stay ${mmss(b.medTtkMs)}`);
  }
  ctx.report.crowd = { probes, F: [...T.F], g10 };
}

// ---- The gate run ------------------------------------------------------------------------------
// Every cell of gates 1-10 on fresh seeds. Gate 2 is gate 1's level-1 solo
// cell; gates 3, 5 and 6 read gate 1's cells below 15 players (the hold
// changes nothing there) and gate 7's live cells from 15, gate 3 as the
// typical crowd on the poor crowd's own rule; gate 10's twenty who stay are
// gate 7's live twenty, on the same seeds as its leavers.
export function gateCells(T, levels, runs, only) {
  const R = (n) => (runs ? runs : RUNS_GATE(n));
  const all = [];
  const nodes = T.sNodes;
  for (const L of levels) {
    for (const n of nodes) all.push(cell(`g1/${L}/${n}`, { level: L, n, profile: 'typical', hold: true }, R(n), `gates|g1|L${L}|n${n}`, T));
    for (const n of nodes.filter((m) => m >= MEGA_AT)) {
      all.push(cell(`g7a/${L}/${n}`, { level: L, n, profile: 'typical', hold: true, megaAtMin: 'seeded' }, R(n), `gates|g7a|L${L}|n${n}`, T));
      all.push(cell(`g7b/${L}/${n}`, { level: L, n, profile: 'typical' }, R(n), `gates|g7b|L${L}|n${n}`, T));
    }
    for (const n of nodes.filter((m) => m >= POOR_FROM)) all.push(cell(`g3/${L}/${n}`, { level: L, n, profile: 'poor' }, R(n), `gates|g3|L${L}|n${n}`, T));
    for (const n of nodes) all.push(cell(`g4/${L}/${n}`, { level: L, n, profile: 'skilled' }, R(n), `gates|g4|L${L}|n${n}`, T));
    all.push(cell(`g8/${L}`, { level: L, n: 20, profile: 'typical', crowd: 'grow' }, R(20), `gates|g8|L${L}`, T));
    all.push(cell(`g9/${L}`, { level: L, n: 20, profile: 'typical', crowd: 'shrink' }, R(20), `gates|g9|L${L}`, T));
    all.push(cell(`g10/${L}`, { level: L, n: 20, profile: 'typical', crowd: 'leaveReturn' }, R(20), `gates|g7b|L${L}|n20`, T));
    for (const n of MIXED_N) all.push(cell(`mixed/${L}/${n}`, { level: L, n, profile: 'mixed' }, R(n), `gates|mixed|L${L}|n${n}`, T));
  }
  if (!only) return all;
  // A partial run keeps the cells its gates read, and no others.
  const needs = (key) => {
    const [kind, L, n] = key.split('/');
    const N = Number(n);
    return only.some((g) => (g === 'g1' && kind === 'g1')
      || (g === 'g2' && kind === 'g1' && L === '1' && N === 1)
      || (g === 'g3' && (kind === 'g3' || (kind === 'g1' && N >= POOR_FROM && N < MEGA_AT) || kind === 'g7b'))
      || (g === 'g4' && kind === 'g4')
      || ((g === 'g5' || g === 'g6') && ((kind === 'g1' && N < MEGA_AT) || kind === 'g7b'))
      || (g === 'g7' && (kind === 'g7a' || kind === 'g7b'))
      || (g === 'g8' && kind === 'g8') || (g === 'g9' && kind === 'g9')
      || (g === 'g10' && (kind === 'g10' || (kind === 'g7b' && N === 20))));
  };
  return all.filter((c) => needs(c.key));
}

export function judge(T, levels, st, only) {
  const want = (g) => !only || only.includes(g);
  const nodes = T.sNodes;
  const gates = {};
  const put = (g, key, ok, what) => { (gates[g] ||= { cells: 0, failed: [] }).cells++; if (!ok) gates[g].failed.push(`${key}: ${what}`); };
  const has = (k) => st[k] !== undefined;
  const g5cell = (L, n) => (n >= MEGA_AT ? st[`g7b/${L}/${n}`] : st[`g1/${L}/${n}`]);
  for (const L of levels) {
    for (const n of nodes) {
      const a = st[`g1/${L}/${n}`];
      if (want('g1') && a) put('g1', `L${L} n${n}`, a.medTtkMs !== null && a.medTtkMs >= G1_BAND[0] && a.medTtkMs <= G1_BAND[1] && a.wins >= G1_WINS, `median ${mmss(a.medTtkMs)}, wins ${pct(a.wins)}`);
      const sk = st[`g4/${L}/${n}`];
      if (want('g4') && sk) put('g4', `L${L} n${n}`, sk.wins >= G4_WINS && sk.medTtkMs !== null && sk.medTtkMs >= G4_TTK_MS, `wins ${pct(sk.wins)}, median ${mmss(sk.medTtkMs)}`);
      const d = g5cell(L, n);
      const [lo, hi] = G5_BAND[L - 1];
      if (want('g5') && d) put('g5', `L${L} n${n}`, d.medDeaths >= lo && d.medDeaths <= hi, `median deaths ${d.medDeaths} (band ${lo}-${hi}; mean ${d.meanDeaths})`);
      if (want('g6') && d) put('g6', `L${L} n${n}`, d.credit !== null && d.credit >= G6_CREDIT, `credit ${pct(d.credit)} (creditAll ${pct(d.creditAll)})`);
      if (want('g7') && n >= MEGA_AT) {
        for (const part of ['a', 'b']) {
          const m = st[`g7${part}/${L}/${n}`];
          if (m) put('g7', `L${L} n${n} ${part === 'a' ? 'held' : 'spawn'}`, m.medTtkMs !== null && m.medTtkMs >= G7_BAND[0] && m.medTtkMs <= G7_BAND[1] && m.wins >= G7_WINS, `median ${mmss(m.medTtkMs)}, wins ${pct(m.wins)}`);
        }
      }
    }
    // Gate 3 (ruling C10-N36): each cell's ratio, then the level's median.
    if (want('g3')) {
      const ratios = [];
      for (const n of nodes.filter((m) => m >= POOR_FROM)) {
        const p = st[`g3/${L}/${n}`], ty = g5cell(L, n);
        if (!p || !ty) continue;
        const r = p.medTtk10 / ty.medTtk10;
        ratios.push(r);
        put('g3', `L${L} n${n}`, r >= G3_CELL, `poor ${mmss(p.medTtk10)} / typical ${mmss(ty.medTtk10)} = ${r.toFixed(3)} (at least ${G3_CELL.toFixed(2)})`);
      }
      if (ratios.length) {
        const m = median(ratios);
        put('g3', `L${L}`, m >= G3_LEVEL, `median ratio ${m.toFixed(3)} over ${ratios.length} cells (at least ${G3_LEVEL.toFixed(2)})`);
      }
    }
    if (want('g2') && L === 1 && has('g1/1/1')) put('g2', 'L1 n1', st['g1/1/1'].wins >= G2_WINS, `wins ${pct(st['g1/1/1'].wins)}`);
    if (want('g8') && has(`g8/${L}`)) put('g8', `L${L}`, st[`g8/${L}`].wins >= G8_WINS, `wins ${pct(st[`g8/${L}`].wins)}`);
    if (want('g9') && has(`g9/${L}`)) put('g9', `L${L}`, st[`g9/${L}`].wins >= G9_WINS, `wins ${pct(st[`g9/${L}`].wins)}`);
    if (want('g10') && has(`g10/${L}`)) {
      const lr = st[`g10/${L}`].medTtkMs, stay = st[`g7b/${L}/20`].medTtkMs;
      const a = lr === null ? Infinity : lr, b = stay === null ? Infinity : stay;
      put('g10', `L${L}`, a === Infinity || a >= b - G10_GAIN_MS, `leave and return ${mmss(lr)}, all stay ${mmss(stay)}`);
    }
  }
  return gates;
}

async function gateRun(ctx, { only = null, runs = null } = {}) {
  const { T, levels, log } = ctx;
  const cells = gateCells(T, levels, runs, only);
  log(`gates: ${cells.length} cells, ${cells.reduce((a, c) => a + c.tasks.length, 0)} fights${only ? ` (only ${only.join(', ')}; a partial run, not a release check)` : ''}`);
  const by = await runCells(ctx, cells);
  const st = Object.fromEntries([...by].map(([k, rs]) => [k, statsOf(rs)]));
  const gates = judge(T, levels, st, only);
  const names = Object.keys(gates).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  const passed = names.filter((g) => !gates[g].failed.length).length;
  const failed = names.length - passed;
  for (const g of names) log(`gate ${g.slice(1)}: ${gates[g].failed.length ? `FAIL ${gates[g].failed.length} of ${gates[g].cells} cells: ${gates[g].failed.join('; ')}` : `PASS (${gates[g].cells} cells)`}`);
  log(`gates: ${passed}/${names.length} ${failed ? 'FAIL' : 'PASS'}${!failed && names.length === 10 ? ' (every cell)' : ''}`);
  // The hash main took as the run started (FR-57), not one taken now: a file
  // changed during the run would otherwise be stamped as the one it ran.
  if (!/^[0-9a-f]{64}$/.test(ctx.sources || '')) throw new Error('gateRun: ctx.sources is the start-up hash');
  T.gates = { at: new Date().toISOString(), sources: ctx.sources, passed, failed };
  ctx.report.gates = { passed, failed, gates, cells: st, tables: tablesOf(T, levels, st), tuning: { H: [...T.H], s: T.s.map((r) => [...r]), M: [...T.M], F: [...T.F], D: [...T.D], d: T.d.map((r) => [...r]) } };
  return { passed, failed };
}

// The report's tables, one per level: gate 1 and gate 7's two parts side by
// side at each node, the poor crowd (wins, median, its ratio to the typical
// crowd on its rule, and its deaths) and the skilled crowd, the typical
// deaths and credit by lane group, and the mixed crowd's row (not gated).
export function tablesOf(T, levels, st) {
  const out = {};
  for (const L of levels) {
    const rows = T.sNodes.map((n) => {
      const c = (k) => st[k] || null;
      const g1 = c(`g1/${L}/${n}`), a = c(`g7a/${L}/${n}`), b = c(`g7b/${L}/${n}`), p = c(`g3/${L}/${n}`), sk = c(`g4/${L}/${n}`);
      const d = n >= MEGA_AT ? b : g1;
      return {
        n,
        g1: g1 && `${mmss(g1.medTtkMs)} ${pct(g1.wins)}`,
        g7held: a && `${mmss(a.medTtkMs)} ${pct(a.wins)}`,
        g7spawn: b && `${mmss(b.medTtkMs)} ${pct(b.wins)}`,
        poor: p && `${pct(p.wins)} ${mmss(p.medTtk10)}`,
        ratio: p && d ? r3(p.medTtk10 / d.medTtk10) : null,
        poorDeaths: p && `${p.medDeaths} (mean ${p.meanDeaths})`,
        skilled: sk && `${mmss(sk.medTtkMs)} ${pct(sk.wins)}`,
        deaths: d && `${d.medDeaths} (mean ${d.meanDeaths})`,
        credit: d && pct(d.credit),
        // Over every fight, an escape's players as 0 (final review FR-59):
        // reported beside gate 6's credit, which counts the won fights only.
        creditAll: d && pct(d.creditAll),
        lanes: d && Object.fromEntries(LANE_GROUPS.map(([g]) => [g, d.groups[g].n ? pct(d.groups[g].credit / d.groups[g].n) : '-'])),
      };
    });
    const mixed = MIXED_N.map((n) => { const m = st[`mixed/${L}/${n}`]; return m ? { n, median: mmss(m.medTtkMs), wins: pct(m.wins), deaths: m.medDeaths } : null; }).filter(Boolean);
    const one = (k) => (st[k] ? `${mmss(st[k].medTtkMs)} ${pct(st[k].wins)}` : null);
    out[L] = { rows, mixed, grow: one(`g8/${L}`), shrink: one(`g9/${L}`), leaveReturn: one(`g10/${L}`) };
  }
  return out;
}

// ---- The command line ----------------------------------------------------------------------------
export function parse(argv) {
  const o = { cmd: null, gates: false, levels: [1, 2, 3, 4, 5], out: null, tuning: TUNING_FILE, workers: null, only: null, runs: null, from: 'bench' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--gates') o.gates = true;
    else if (a === '--levels') {
      const v = next(), m = /^(\d)-(\d)$/.exec(v);
      o.levels = m ? Array.from({ length: Number(m[2]) - Number(m[1]) + 1 }, (_, k) => Number(m[1]) + k) : v.split(',').map(Number);
      if (!o.levels.length || !o.levels.every((L) => Number.isInteger(L) && L >= 1 && L <= 5)) throw new Error(`--levels is 1-5, a range or a list, not ${v}`);
    } else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--tuning') o.tuning = path.resolve(next());
    else if (a === '--workers') { o.workers = Number(next()); if (!(Number.isInteger(o.workers) && o.workers >= 1)) throw new Error('--workers is a whole number of 1 or more'); }
    else if (a === '--only') o.only = next().split(',');
    else if (a === '--from') { o.from = next(); if (!PASSES.includes(o.from)) throw new Error(`--from is one of ${PASSES.join(', ')}`); }
    else if (a === '--runs') { o.runs = Number(next()); if (!(Number.isInteger(o.runs) && o.runs >= 1)) throw new Error('--runs is a whole number of 1 or more'); }
    else if (!o.cmd && ['bench', 'danger', 'health', 'mega', 'deaths', 'crowd', 'all'].includes(a)) o.cmd = a;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.cmd && !o.gates) throw new Error('usage: sim.mjs <bench|danger|health|mega|deaths|crowd|all> [--levels 1-5] [--out <report.json>] [--tuning <file>]; sim.mjs --gates');
  if (o.only && !o.only.every((g) => /^g(10|[1-9])$/.test(g))) throw new Error('--only lists gates g1-g10');
  return o;
}

// all's passes in order; all --from <pass> goes on from that pass with the
// tuning and the report as the passes before it left them (a run the Mac's
// sleep or a fault cut short).
const PASSES = ['bench', 'danger', 'health', 'mega', 'deaths', 'crowd', 'gates'];

// A gate run that can say the tuning is solved: every gate, every level and
// the gate run's own runs a cell (final review FR-58). --only, --runs or a
// --levels short of 1-5 is a partial run.
export const fullGateRun = (o) => !o.only && !o.runs && [1, 2, 3, 4, 5].every((L) => o.levels.includes(L));

// The one way the tuning (and the report) is written. solved is written on
// every save: false unless the caller is a full gate run that passed all ten
// (final review FR-58), so no pass or partial run leaves a stale true.
export function saverFor(o, T, report) {
  return (solved = false) => {
    T.solved = solved === true;
    writeTuning(o.tuning, T);
    if (o.out) writeFileSync(o.out, JSON.stringify(report, null, 1));
  };
}

async function main(argv) {
  const o = parse(argv);
  const log = makeLog();
  const T = readTuning(o.tuning);
  // Hashed once, before the worker pool and any fight (FR-57).
  const sources = sourcesHash();
  const resumed = o.cmd !== 'all' || o.from !== 'bench';
  const report = o.out && existsSync(o.out) && !o.gates && resumed ? JSON.parse(readFileSync(o.out, 'utf8')) : {};
  const pool = makePool(o.workers || undefined);
  const ctx = { T, levels: o.levels, grid: (report.bench && report.bench.cut ? GRID_CUT : GRID_TUNE).slice(), report, log, pool, sources };
  // all runs the passes from --from on; a single command runs its own.
  const does = (pass) => o.cmd === pass || (o.cmd === 'all' && PASSES.indexOf(pass) >= PASSES.indexOf(o.from));
  const save = saverFor(o, T, report);
  log(`sim ${o.gates ? '--gates' : o.cmd}: levels ${o.levels.join(',')}, ${pool.size} workers, tuning ${o.tuning}, sources ${sources}`);
  let code = 0;
  try {
    if (o.gates) {
      const { passed, failed } = await gateRun(ctx, { only: o.only, runs: o.runs });
      save(fullGateRun(o) && passed === 10 && failed === 0);
      code = passed === 10 ? 0 : 1;
    } else {
      const c = o.cmd;
      if (does('bench')) { await bench(ctx); if (o.out) writeFileSync(o.out, JSON.stringify(report, null, 1)); }
      if (does('danger')) { await danger(ctx); save(); }
      if (does('health')) { await health(ctx); save(); }
      if (does('mega')) { await mega(ctx); save(); }
      // Gate 5's own cells; when d moves, health and mega again on it. The
      // command deaths alone runs one check.
      if (does('deaths')) {
        for (let cycle = 1; cycle <= DEATH_CYCLES; cycle++) {
          const moved = await deaths(ctx, cycle);
          save();
          if (!moved || c !== 'all') break;
          await health(ctx, `health${cycle + 1}`);
          save();
          await mega(ctx, `mega${cycle + 1}`);
          save();
        }
      }
      if (does('crowd')) { await crowd(ctx); save(); }
      if (c === 'all') {
        const { passed, failed } = await gateRun(ctx);
        T.about = SOLVED_ABOUT;
        const { gates } = T;
        delete T.gates;
        T.seeds = { scheme: 'fnv1a32(tag) x 4096 + run', solve: 'danger|, health|, mega|, deaths|, crowd| (health2-4|, mega2-4| after d moved)', gates: 'gates|' };
        T.gates = gates;
        save(fullGateRun(o) && passed === 10 && failed === 0);
        code = T.solved ? 0 : 1;
      }
    }
  } finally {
    await pool.close();
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(`sim: ${(e && e.stack) || e}`); process.exitCode = 2; });
}
