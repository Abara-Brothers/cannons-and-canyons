// wb_sim: the World Boss tuning harness, headless (Plan S task S24; spec 4.4,
// 4.5; rulings RL-14, C10-N35).
//
// tools/worldboss/sim-worker.mjs plays one arena's whole fight on the
// server's own code with computer tanks, on a virtual clock and from a seed;
// tools/worldboss/sim.mjs spreads such fights over worker threads to solve
// tuning.json and to run gates 1-10. These cases hold the harness to what
// makes its numbers worth shipping: a seed is one fight, wherever it runs;
// the fight is the server's own; a lone player at Level 1 plays a fight to
// its end; gate 6's lane groups are counted; and a gate run stamps the tuning
// with the sources it ran on. The gate run here is a partial one on a
// temporary copy of the tuning (ruling RL-14): the suite never writes the
// tracked server/worldboss/tuning.json, whose gates record is the solve's.
//
// The first five case labels and 'gates field and its sources hash' are the
// plan's; the three after the first five are ruling C10-N36's (run 3): d read
// at n_scale, gate 3 restated as the poor crowd's time over the typical's,
// and d's layout. The last four are the final review's (task S31, ruling
// C10-N42 (6)): the sources are every file the simulation runs (FR-44),
// hashed at start-up (FR-57); solved is never left stale (FR-58); and gate
// 6's table reports creditAll beside credit (FR-59).
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, copyFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { makeSuite } from './wb/kit.mjs';
import { runFight, LANE_GROUPS } from '../tools/worldboss/sim-worker.mjs';
import { makePool, sourcesHash, judge, gateCells, formatTuning } from '../tools/worldboss/sim.mjs';
// The final review's exports are read through the namespace, so a harness
// without one fails the cases that need it and no others.
import * as SIM from '../tools/worldboss/sim.mjs';
import { CLOCK_MS } from '../public/wb/wb-const.js';

const t = makeSuite('wb_sim');
const { ok, eq } = t;
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TRACKED = path.join(ROOT, 'server/worldboss/tuning.json');
const TUNING = JSON.parse(readFileSync(TRACKED, 'utf8'));
// The starting tuning of spec 4.2 and 4.5 (Plan S task S3), whatever the
// solve has since written: short fights, so the suite stays quick.
const START = {
  ...TUNING,
  H: [900, 850, 800, 750, 700],
  s: [1, 2, 3, 4, 5].map(() => TUNING.sNodes.map(() => 1)),
  M: [1, 1, 1, 1, 1], F: [0.6, 0.6, 0.6, 0.6, 0.6], D: [1, 1, 1, 1, 1],
  d: [1, 2, 3, 4, 5].map(() => TUNING.sNodes.map(() => 1)),
  cadence: { base: [6500, 5500, 4500], level: [1.3, 1.15, 1, 0.9, 0.8], crowdMin: 0.7, crowdStep: 0.02 },
};

// Every file the simulation runs, in the order sim.mjs documents and hashes
// them (final review FR-44; ruling C10-N42 (6)).
const SOURCES = [
  'server/worldboss/fight.js', 'server/worldboss/bosses.js', 'server/worldboss/aim.js',
  'server/worldboss/attacks.js', 'server/worldboss/lanes.js', 'server/worldboss/bots.js',
  'public/wb/boss-script.js', 'public/wb/hit-volumes.js',
  'server/worldboss/rng.js', 'server/worldboss/score.js', 'server/worldboss/protocol.js',
  'public/game-core.js', 'public/wb/arena-ground.js', 'public/wb/shot-state.js', 'public/wb/wb-const.js',
  'tools/worldboss/sim-worker.mjs', 'tools/worldboss/sim.mjs',
];
// The files a module runs, itself included: every relative import and
// re-export, static or dynamic, followed to the end. Sorted.
function importGraph(entry) {
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = readFileSync(path.join(ROOT, rel), 'utf8');
    const re = /(?:^|[\n;])\s*(?:import|export)\s[^;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|(?:^|[\n;])\s*import\s*['"]([^'"]+)['"]/g;
    for (const m of src.matchAll(re)) {
      const spec = m[1] || m[2] || m[3];
      if (spec.startsWith('.')) walk(path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec)));
    }
  };
  walk(entry);
  return [...seen].sort();
}

t.case('same seed, same fight', () => {
  const a = runFight({ level: 1, n: 3, profile: 'typical', seed: 101, tuning: START });
  const b = runFight({ level: 1, n: 3, profile: 'typical', seed: 101, tuning: START });
  eq(a, b, 'two runs of seed 101 are the same fight');
  const c = runFight({ level: 1, n: 3, profile: 'typical', seed: 102, tuning: START });
  ok(JSON.stringify(c) !== JSON.stringify(a), 'seed 102 is another fight');
  // Below 15 players the merge is never called, so the hold (gates 1 and 2)
  // plays the very fight the live rule does; the gate run reads gates 5 and
  // 6 from gate 1's cells there.
  const held = runFight({ level: 2, n: 4, profile: 'mixed', seed: 7, hold: true, tuning: START });
  eq(held, runFight({ level: 2, n: 4, profile: 'mixed', seed: 7, tuning: START }), 'held and live are one fight below 15 players');
});

t.case('worker pool equals inline', async () => {
  const tasks = [11, 12, 13, 14].map((seed, k) => ({ level: 1 + k, n: 2, profile: 'typical', seed, tuning: START }));
  const pool = makePool(2);
  let viaPool;
  try { viaPool = await pool.run(tasks); } finally { await pool.close(); }
  eq(viaPool, tasks.map((task) => runFight(task)), 'four seeds in worker threads give what they give inline');
});

t.case('one typical player can finish a level 1 fight', () => {
  const r = runFight({ level: 1, n: 1, profile: 'typical', seed: 5, tuning: START });
  ok(typeof r.win === 'boolean', 'the fight ended as a win or an escape');
  if (r.win) ok(r.ttkMs > 0 && r.ttkMs < CLOCK_MS, `a win's time to kill is on the clock (${r.ttkMs} ms)`);
  else eq(r.ttkMs, CLOCK_MS, 'an escape is recorded at 10:00');
  eq(r.deathsPerPlayer.length, 1, 'one player, one count of deaths');
  ok(r.shots > 0, 'the player fired');
  eq(r.mega, false, 'one player never merges the boss');
});

t.case('lane groups reported', () => {
  // Thirty sit down at the opening: fifteen a side, in lanes 1-15, nearest
  // the boss first, and all of them stay to the end.
  const r = runFight({ level: 1, n: 30, profile: 'typical', seed: 21, hold: true, tuning: START });
  eq(Object.keys(r.creditByLaneGroup), LANE_GROUPS.map(([g]) => g), 'the groups are 1-4, 5-12 and 13-25');
  eq(LANE_GROUPS.map(([g]) => r.creditByLaneGroup[g].n), [8, 16, 6], 'lanes 1-4, 5-12 and 13-15 of both sides');
  eq(r.halfStayers.n, 30, 'everyone stayed for at least half of the fight');
  ok(LANE_GROUPS.every(([g]) => r.creditByLaneGroup[g].credit <= r.creditByLaneGroup[g].n), 'credit is counted within each group');
  eq(LANE_GROUPS.reduce((a, [g]) => a + r.creditByLaneGroup[g].credit, 0), r.halfStayers.credit, 'the groups add up to the whole');
  if (r.win) ok(r.halfStayers.credit > 0, 'a won fight credits its players');
  else eq(r.halfStayers.credit, 0, 'an escape credits nobody (kill credit needs a defeat)');
});

t.case('the fight code the harness runs is the server\'s', () => {
  const src = readFileSync(path.join(ROOT, 'tools/worldboss/sim-worker.mjs'), 'utf8');
  const imports = [...src.matchAll(/^import\s[^;]*?from\s+'(\.[^']+)'/gm)].map((m) => m[1]);
  const at = (spec) => fileURLToPath(new URL(spec, new URL('../tools/worldboss/', import.meta.url)));
  ok(imports.some((s) => at(s) === path.join(ROOT, 'server/worldboss/fight.js')), `sim-worker imports server/worldboss/fight.js (${imports.join(', ')})`);
  ok(imports.some((s) => at(s) === path.join(ROOT, 'server/worldboss/bots.js')), 'and the server\'s computer tanks');
  ok(imports.some((s) => at(s) === path.join(ROOT, 'public/wb/boss-script.js')) && imports.some((s) => at(s) === path.join(ROOT, 'public/wb/hit-volumes.js')),
    'and the real boss script and hit volumes, not the suites\' stub');
  ok(noEvent(src), 'no event: the one createFight call passes ev: null, its only ev, and spreads nothing at its top level');
  ok(!/fixtures\/wb-script-stub/.test(src) && !/room-engine/.test(src), 'no stub and no room engine');
  // The check above can fail (final review R-2): a live event, a second ev,
  // the shorthand, a spread that could carry one, or a second call.
  for (const [what, bad] of [
    ['a live event', src.replace('ev: null', 'ev: { id: 1 }')],
    ['a second ev after the null one', src.replace('ev: null,', 'ev: null, ev: liveEvent,')],
    ['the shorthand ev', src.replace('ev: null', 'ev')],
    ['a top-level spread', src.replace('ev: null,', 'ev: null, ...extra,')],
    ['a second createFight call', `${src}\ncreateFight({ ev: liveEvent });\n`],
  ]) ok(bad !== src && !noEvent(bad), `the no-event check fails on ${what}`);
});

// The tuning harness never hands the fight an event (final review R-2): the
// argument of sim-worker's one createFight call, cut out by its braces, has
// exactly one ev, and it is null; and it spreads nothing at its top level,
// which could carry one in.
function noEvent(src) {
  const calls = [...src.matchAll(/\bcreateFight\s*\(/g)];
  if (calls.length !== 1) return false;
  const open = src.indexOf('{', calls[0].index);
  if (open < 0 || src.slice(calls[0].index + calls[0][0].length, open).trim()) return false;
  let depth = 0, end = -1, spread = false;
  for (let i = open; i < src.length && end < 0; i++) {
    const c = src[i];
    if (c === '{' || c === '(' || c === '[') depth++;
    else if (c === '}' || c === ')' || c === ']') { if (--depth === 0) end = i; }
    else if (depth === 1 && src.startsWith('...', i)) spread = true;
  }
  if (end < 0 || spread) return false;
  const arg = src.slice(open, end + 1);
  return (arg.match(/\bev\b/g) || []).length === 1 && /\bev\s*:\s*null\s*[,}]/.test(arg);
}

// Ruling C10-N36: the danger pass solves d, the boss's danger at each crowd
// size, which fight.js reads at n_scale. A boss that cannot be hurt must
// still let the crowd move n_scale (and its size), or every crowd would be
// measured at d's first node.
t.case('the danger pass reads d at the crowd\'s own n_scale (C10-N36)', () => {
  const row = (lo) => TUNING.sNodes.map((n) => (n === 1 ? 1 : lo));
  const at = (lo) => ({ ...START, D: [1, 1, 1, 1, 3], d: [1, 2, 3, 4, 5].map(() => row(lo)) });
  const go = (T) => runFight({ level: 5, n: 5, profile: 'typical', seed: 31, hold: true, invulnerable: true, tuning: T });
  const full = go(at(1)), faint = go(at(0.01));
  const sum = (r) => r.deathsPerPlayer.reduce((a, b) => a + b, 0);
  eq([full.win, faint.win, full.ttkMs], [false, false, CLOCK_MS], 'the boss cannot be hurt: both run the whole 10:00');
  ok(sum(full) >= 5, `at d 1 five players die (${sum(full)} deaths)`);
  ok(sum(faint) * 10 <= sum(full), `at d 0.01 from two players on, they barely die (${sum(faint)} against ${sum(full)}): d is read at n_scale 5, not 1`);
});

t.case('gate 3 is the poor crowd\'s time over the typical crowd\'s (C10-N36)', () => {
  const nodes = TUNING.sNodes;
  const typ = (ms) => ({ medTtk10: ms, wins: 1 });
  // Level 1's cells: the typical crowd on the poor crowd's own rule (gate 1's
  // held cells below 15, which are the live fights there, and gate 7's live
  // cells from 15) and the poor crowd at the given ratio.
  const cells = (ratio, over = {}) => {
    const st = {};
    for (const n of nodes) {
      st[`g1/1/${n}`] = typ(n >= 15 ? 300000 : 400000);
      if (n >= 15) st[`g7b/1/${n}`] = typ(400000);
      if (n >= 5) st[`g3/1/${n}`] = typ(Math.min(CLOCK_MS, Math.round(400000 * (over[n] ?? ratio))));
    }
    return st;
  };
  const g3 = (st) => judge({ sNodes: nodes }, [1], st, ['g3']).g3;
  eq(g3(cells(1.10)).failed, [], 'a median ratio of 1.10 passes');
  ok(g3(cells(1.09)).failed.some((f) => /^L1:/.test(f)), 'a median ratio of 1.09 fails the level');
  const one = g3(cells(1.2, { 7: 0.99 })).failed;
  ok(one.length === 1 && /^L1 n7:/.test(one[0]), `one cell below 1.00 fails that cell, whatever the median (${one.join('; ')})`);
  eq(g3(cells(1.2, { 7: 1.0 })).failed, [], 'a cell at exactly 1.00 passes');
  // From 15 the typical crowd is gate 7's live crowd at the spawn, not the
  // held one: here the held typical is faster, and only the live one fails.
  const st = cells(1.2);
  for (const n of nodes.filter((m) => m >= 15)) st[`g7b/1/${n}`] = typ(500000);
  ok(g3(st).failed.some((f) => /^L1 n15:/.test(f)), 'from 15 the poor crowd is set against the live typical crowd');
  // An escape counts as 10:00 on both sides.
  const esc = cells(1.2);
  for (const n of nodes.filter((m) => m >= 5)) { esc[`g3/1/${n}`] = typ(CLOCK_MS); esc[n >= 15 ? `g7b/1/${n}` : `g1/1/${n}`] = typ(CLOCK_MS); }
  ok(g3(esc).failed.some((f) => /^L1:/.test(f)), 'both crowds escaping is a ratio of 1.00, a failed level');
  // A partial run of gate 3 keeps the typical cells it is set against.
  const keys = gateCells({ ...START, sNodes: nodes }, [1], 1, ['g3']).map((c) => c.key);
  ok(nodes.filter((n) => n >= 5).every((n) => keys.includes(`g3/1/${n}`) && keys.includes(n >= 15 ? `g7b/1/${n}` : `g1/1/${n}`)), 'a gate 3 run runs the typical cells too');
});

t.case('d is written like s, one row a line', () => {
  const T = { ...START, d: START.s.map((r, L) => r.map((v, i) => 1 + L / 10 + i / 1000)) };
  const text = formatTuning(T);
  eq(JSON.parse(text), T, 'the file reads back as written');
  for (const k of ['s', 'd']) {
    const lines = text.split('\n');
    const i = lines.indexOf(`  "${k}": [`);
    ok(i >= 0 && lines.slice(i + 1, i + 6).every((l) => /^ {4}\[[^\]]*\],?$/.test(l)) && /^ {2}\],?$/.test(lines[i + 6]), `${k} is laid out one level a line`);
  }
});

t.case('gates field and its sources hash', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wb_sim-'));
  try {
    const tmp = path.join(dir, 'tuning.json'), out = path.join(dir, 'report.json');
    // A copy whose solved says true, as a solved tuning's does.
    writeFileSync(tmp, formatTuning({ ...TUNING, solved: true }));
    const before = readFileSync(TRACKED);
    const run = spawnSync(process.execPath, [path.join(ROOT, 'tools/worldboss/sim.mjs'), '--gates', '--tuning', tmp, '--only', 'g2', '--runs', '2', '--workers', '1', '--out', out], { encoding: 'utf8', timeout: 120000 });
    eq(run.status, 1, `a partial gate run never answers 0, the release's all-ten pass (stderr: ${run.stderr.trim().slice(0, 300)})`);
    ok(/gate 2: (PASS|FAIL)/.test(run.stdout), 'it ran gate 2');
    const written = JSON.parse(readFileSync(tmp, 'utf8'));
    const g = written.gates;
    eq(g && Object.keys(g), ['at', 'sources', 'passed', 'failed'], 'gates {at, sources, passed, failed}');
    if (g) {
      // Every file the simulation runs, in the order the harness documents
      // (final review FR-44): the eight the ruling names, then the rest of
      // the import graph of sim.mjs and sim-worker.mjs, then the two
      // themselves.
      eq(SIM.SOURCE_FILES, SOURCES, 'the hashed files are every file the simulation runs, in the documented order');
      eq([...SOURCES].sort(), importGraph('tools/worldboss/sim.mjs'), 'and they are exactly the import graph of sim.mjs, read from the files themselves');
      const h = createHash('sha256');
      for (const f of SOURCES) h.update(readFileSync(path.join(ROOT, f)));
      eq(g.sources, h.digest('hex'), 'sources is the SHA-256 of those files, concatenated in that order');
      eq(g.sources, sourcesHash(), 'and sim.mjs computes the same');
      let from = 0;
      const unnamed = SOURCES.filter((f) => { const at = String(SIM.SOLVED_ABOUT).indexOf(path.posix.basename(f), from); if (at < 0) return true; from = at; return false; });
      eq(unnamed, [], 'the about string sim.mjs writes names every one of them, in that order');
      eq(g.passed + g.failed, 1, 'one gate run');
      ok(Number.isFinite(Date.parse(g.at)) && Math.abs(Date.parse(g.at) - Date.now()) < 300000, `at is the run's time (${g.at})`);
    }
    // A partial gate run is no release check, so it leaves solved false
    // whatever the file said (final review FR-58).
    eq(written.solved, false, 'a partial gate run writes solved false over a solved true');
    // Gate 6's table: credit over the won fights and creditAll over all of
    // them, an escape's players counted as 0 (final review FR-59).
    let row = null;
    try { row = JSON.parse(readFileSync(out, 'utf8')).gates.tables[1].rows[0]; } catch {}
    ok(row && row.n === 1 && /%$/.test(row.credit || '') && /%$/.test(row.creditAll || ''), `the report's L1 n1 row has credit and creditAll (${JSON.stringify(row && { credit: row.credit, creditAll: row.creditAll })})`);
    ok(readFileSync(TRACKED).equals(before), 'the tracked tuning.json is untouched (ruling RL-14)');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The stamp is the hash taken when the run starts (final review FR-57). In a
// scratch copy of every file the simulation runs, sim-worker.mjs gains a line
// that, in a worker thread only, adds a comment to rng.js as the worker loads:
// after the start, before the end. The record must hold the start's hash.
t.case('the gates are stamped with the hash taken at start-up (FR-57)', () => {
  // The real path: sim.mjs runs its command line only when argv[1] is the
  // module's own file, and macOS's temporary directory is a symbolic link.
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'wb_sim-fr57-')));
  try {
    for (const f of SOURCES) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); copyFileSync(path.join(ROOT, f), path.join(dir, f)); }
    writeFileSync(path.join(dir, 'package.json'), '{ "type": "module" }\n');
    const worker = path.join(dir, 'tools/worldboss/sim-worker.mjs');
    writeFileSync(worker, `${readFileSync(worker, 'utf8')}\nimport { appendFileSync as touchForTest } from 'node:fs';\nif (!isMainThread) touchForTest(new URL('../../server/worldboss/rng.js', import.meta.url), '\\n// touched by a worker\\n');\n`);
    const atStart = sourcesHash(dir);
    const tmp = path.join(dir, 'tuning.json');
    writeFileSync(tmp, readFileSync(TRACKED));
    const run = spawnSync(process.execPath, [path.join(dir, 'tools/worldboss/sim.mjs'), '--gates', '--tuning', tmp, '--only', 'g2', '--runs', '1', '--workers', '1'], { encoding: 'utf8', timeout: 120000 });
    ok(/gate 2: (PASS|FAIL)/.test(run.stdout), `the scratch copy ran gate 2 (exit ${run.status}; stderr: ${run.stderr.trim().slice(0, 300)})`);
    ok(sourcesHash(dir) !== atStart, 'the worker changed a hashed file during the run (the case can fail)');
    const g = JSON.parse(readFileSync(tmp, 'utf8')).gates;
    eq(g && g.sources, atStart, 'the gates record holds the hash of the files as the run started');
    ok(run.stdout.includes(`sources ${atStart.slice(0, 12)}`), 'and the start line names that hash');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// solved is true only after a full gate run passed all ten (final review
// FR-58): every pass's save writes false, and so does a failing or partial
// gate run.
t.case('solved is never left stale (FR-58)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wb_sim-fr58-'));
  try {
    const tmp = path.join(dir, 'tuning.json');
    const T = { ...TUNING, solved: true };
    const save = SIM.saverFor({ tuning: tmp, out: null }, T, {});
    save();
    eq(JSON.parse(readFileSync(tmp, 'utf8')).solved, false, "a pass's save writes solved false over a solved true");
    save(true);
    eq(JSON.parse(readFileSync(tmp, 'utf8')).solved, true, 'the full passing gate run alone writes true');
    eq(Object.keys(JSON.parse(readFileSync(tmp, 'utf8'))), Object.keys(TUNING), 'the keys keep their order');
    const full = (argv) => SIM.fullGateRun(SIM.parse(argv));
    eq([full(['--gates']), full(['all']), full(['all', '--from', 'gates']), full(['--gates', '--levels', '1-5'])], [true, true, true, true], 'every gate, every level and the gate run\'s own runs: a full gate run');
    eq([full(['--gates', '--only', 'g2']), full(['--gates', '--runs', '2']), full(['--gates', '--levels', '1']), full(['all', '--levels', '2-5'])], [false, false, false, false], 'some gates, other runs or some levels: not a full one');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Gate 6 is spec 4.4's own: credit over the won fights. Beside it the tables
// report creditAll, where an escape's players count as 0 (final review
// FR-59); the gate does not read it.
t.case('gate 6 reports creditAll beside credit (FR-59)', () => {
  const lanes = (n, credit) => Object.fromEntries(LANE_GROUPS.map(([g], k) => [g, k === 0 ? { n, credit } : { n: 0, credit: 0 }]));
  const fight = (win, credit) => ({ win, ttkMs: win ? 380000 : CLOCK_MS, deathsPerPlayer: [0, 0, 0, 0], halfStayers: { n: 4, credit }, creditByLaneGroup: lanes(4, credit), mergeAtMs: null, hpLeft: win ? 0 : 0.2 });
  const st = SIM.statsOf([fight(true, 4), fight(true, 3), fight(false, 0), fight(false, 0)]);
  eq([st.credit, st.creditAll], [7 / 8, 7 / 16], 'credit counts the won fights; creditAll counts every fight, an escape as 0');
  const row = SIM.tablesOf({ sNodes: [4] }, [1], { 'g1/1/4': st })[1].rows[0];
  eq([row.credit, row.creditAll], ['87.5%', '43.8%'], 'the table shows both');
  const g6 = judge({ sNodes: [4] }, [1], { 'g1/1/4': st }, ['g6']).g6;
  eq(g6.failed, ['L1 n4: credit 87.5% (creditAll 43.8%)'], 'gate 6 fails on credit as before, and its line names creditAll too');
});

await t.run();
