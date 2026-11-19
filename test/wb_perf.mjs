// The World Boss frame budgets and memory in the real page (Plan C task C23;
// spec 6.13, 12.3). Headless Chrome over CDP against a server of its own on a
// free port, through test/fixtures/wb-page.mjs; exit 3 = SKIP when Chrome is
// absent. The log's first line is `pmset -g batt`: a phone-like 30 fps cap or
// a slow CPU on low battery is then visible to whoever reads the numbers.
//
// WHY THIS EXISTS. Spec 6.13 sets what a frame may cost on this harness (874 x
// 402, DPR 2, High; a mid phone is about 4x slower) and what the art may hold.
// For each of the five arenas, normal and mega, one full fight is scripted
// and timed: 50 players in view firing about 9 Cannons a second (each shot
// flown by the client as it arrives, so the shot simulation is inside the
// frame), the first fight frame among them (the ground's heightmap fill and
// the first bakes, carried from C8); then a reaction every 0.2 s on top (the
// event storm), run three times over (30 s: ruling C10-N30, so what the storm
// digs and the colours it eases are seen to be bounded, not just small); then
// the camera panned at driving speed from the world's left end to its right
// end (the tiles baked ahead of the pan); then the merge and the camera's 0.9 s
// pan back (ruling C10-N27 (9): the fusion drawn twice in its last quarter);
// then the mega fight; then the finale; then the score card's way out. The
// same fight runs at High and at Medium, at 874 x 402 and at the 750 x 238
// dock-open view. The memory is read every 10th frame through each whole fight
// (ruling C10-N30: spec 6.13's budget holds at every sample of a full fight,
// not only on a fresh pan); after leaving, the arena's caches and the tank
// sprites hold nothing. The slowest single frame of the merge, of its pan back
// and of the finale is printed (ruling C10-N30 (b)).
//
// THE MEASURE. Frame time, never frame counts: each frame is timed in the
// page around WB.frame (the camera, the prediction, the HUD and the draw)
// plus the frames the socket delivered that frame (handle(): the shots are
// flown there), and the renderer's own section timers (window.__wbPerf,
// wb-draw.js __wbMs) split the draw. The page's clock is scripted: inside a
// frame performance.now() runs in real time (so every timer measures real
// work), and each frame starts at the fight's next 1/60 s, so the fight, the
// camera's travel per frame and the tile baking per frame are the same on any
// machine. requestAnimationFrame is held (app.js's loop never draws in
// between). Budgets (spec 6.13), every average over the frames of the part:
//   arena (the arena module: its planes and its front) <= 1.1 ms
//   boss <= 1.0 ms (mega 1.5)
//   50 tanks (the others' sprites and your own tank, all 50 drawn) <= 0.8 ms
//   shells and particles (the projectiles, the shells, the effects) <= 0.8 ms
//   edge markers <= 0.1 ms
//   total average <= 4.0 ms, 95th percentile <= 6 ms (the fight at High, at
//     Medium, the pan, the mega fight; at 874 x 402: the 750 x 238 fights
//     print their timing for the record)
//   all five section averages above hold in every part timed at 874 x 402 High: the fight, the pan, the merge (with
//     its pan back), the mega fight, the finale and the escape (C23f; the boss's is 1.5 ms in the parts the mega
//     boss is drawn in: the merge, the mega fight and the finale)
//   merge (with the pan back), finale and escape 95th percentile <= 7 ms
//   the event storm 95th percentile <= 6.5 ms
//   memory: arena bitmaps (A.cacheBytes()) <= 64 MB at 874 x 402 and <= 48 MB
//   at 750 x 238, at every read of every fight, but for one window (ruling
//   C10-N31): on the Eclipse at 874 x 402, from the merge's first frame to 1 s
//   after the pan back ends, the Warden's fusion draws the arena at its mega
//   camera's taller frame, a second cache entry, so that window's peak is
//   printed and held to <= 120 MB (a drift guard), and every read after it is
//   <= 64 MB again (the controller lets the cinema's entry go); boss caches
//   <= 16 MB and tank sprites <= 8 MB at both views (C23f); off the Eclipse no arena-size canvas is made from the
//   merge to the finale's end (the fight's own entry is never let go, C10-N31 (2)); after leaving the arena's cacheBytes() is
//   0 and the sprites' bytes are 0.
// The boss and sprite bytes are the canvases those modules made, read in the
// page (every canvas the page makes is recorded with the module that made it,
// from its stack): the sprite cache's are exactly its stats().bytes (its
// canvases are given back as 0 x 0), which the page does not otherwise expose.
//
// What it must never do: reach any host but this machine (house rule 25's
// resolver flag, set by the harness), use --disable-frame-rate-limit, widen a
// budget, or wait without a deadline. A budget miss is a defect in the task
// that owns that part of the frame. WB_PERF_ONLY=<arena ids> runs some arenas
// (lunar, geode, skyline, citadel, eclipse); WB_PERF_SKIP750=1 leaves out the
// 750 x 238 fights; WB_PERF_BIG=1 adds a fight at a 1194 x 834 view for the
// record (no budget, ruling C10-N30 (2c)).
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';

{
  let b;
  try { b = execSync('pmset -g batt', { encoding: 'utf8', timeout: 5000 }).trim(); } catch { b = '(pmset not available on this machine)'; }
  console.log('pmset -g batt: ' + b.replace(/\s*\n\s*/g, ' | '));
}

const { CHROME, hasChrome, startServer, openChrome, openGame, stubSocket, sleep, RAF_SHIM } = await import('./fixtures/wb-page.mjs');
const { SERVER0, handle: handleOf, storm, megaFrame, endFrame, volleyFrame, hitFrame, minionFrame, atkFrame } = await import('./fixtures/wb-frames.mjs');
const { baseTerrain, laneX, inGap } = await import('../public/wb/arena-ground.js');
const { reach } = await import('../public/wb/boss-script.js');
const { framing } = await import('../public/wb/wb-camera.js');
const { BOSSES, WB_W, MERGE_MS } = await import('../public/wb/wb-const.js');
const { TANK_HW } = await import('../public/game-core.js');

if (!hasChrome()) { console.log(`SKIP  wb_perf tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 1500000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_perf overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
const ARENAS = Object.entries(BOSSES).map(([bossId, b]) => ({ arenaId: b.arena, bossId, lv: b.level })).sort((a, b) => a.lv - b.lv);
const ONLY = (process.env.WB_PERF_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
{
  const bad = ONLY.filter((k) => !ARENAS.some((a) => a.arenaId === k));
  if (bad.length) { console.error(`FAIL WB_PERF_ONLY names no arena: ${bad.join(', ')} (the arenas: ${ARENAS.map((a) => a.arenaId).join(', ')})`); process.exit(1); }
}
const RUNS = ARENAS.filter((a) => !ONLY.length || ONLY.includes(a.arenaId));
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};
const J = (v) => JSON.stringify(v);
const FPS = 60, DT = 1000 / FPS;
const MB = 1024 * 1024;
const V874 = { w: 874, h: 402, win: [874, 545] };
const V750 = { w: 750, h: 238, win: [750, 371] };
// the record's view (ruling C10-N30 (2c)): an 1194 x 834 screen (an 11-inch tablet) with the dock open, its
// view whatever the page lays out there (printed), so `loose`
const VBIG = { w: 1194, h: 834, win: [1194, 834], loose: true };
const DRIVE_UPS = 60 / 0.045;   // driving speed: 60 units a 45 ms tick

// ---- the page ----
// requestAnimationFrame held (test/detail.mjs's shim); High chosen (Auto
// would judge these frames' draw time and could step mid-part); every canvas
// the page makes recorded with the module that made it.
const CANVASES = `(() => {
  // WeakRefs (C23f): the record keeps no canvas alive, so a released bitmap is freed as it would be without
  // this hook and a collected one is skipped; [ref, module, serial]
  const list = [];
  let serial = 0;
  const who = () => { const m = (new Error().stack || '').match(/\\/wb\\/(?:art\\/)?([\\w-]+)\\.js/); return m ? m[1] : 'other'; };
  const add = (el) => { list.push([new WeakRef(el), who(), ++serial]); };
  const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (n, o) { const el = ce.call(this, n, o); if (String(n).toLowerCase() === 'canvas') add(el); return el; };
  if (typeof OffscreenCanvas === 'function') {
    const OC = OffscreenCanvas;
    window.OffscreenCanvas = class extends OC { constructor(w, h) { super(w, h); add(this); } };
  }
  const live = function* () { for (const [r, k, n] of list) { const c = r.deref(); if (c) yield [c, k, n]; } };
  window.__cvBytes = () => { const o = {}; for (const [c, k] of live()) o[k] = (o[k] || 0) + c.width * c.height * 4; return o; };
  // the serial of the newest canvas made so far, and the live canvases of a module made after one
  window.__cvMark = () => serial;
  window.__cvSince = (kind, mark) => { const o = []; for (const [c, k, n] of live()) if (k === kind && n > mark) o.push([c.width, c.height, n]); return o; };
  window.__cvSizes = (kind) => { const o = []; for (const [c, k] of live()) if (k === kind) o.push([c.width, c.height]); return o; };
})();`;
const store = (level) => `try { localStorage.setItem('cc_wb_seen', '1'); localStorage.setItem('cc_wb_detail', '${level}'); } catch {}`;
// A body run on the scripted clock. performance.now() is window.__T plus
// the real time since the frame began (window.__R); at(S) starts a frame at
// server time S. Helpers inside it:
//   frame(S, due)  one fight frame at S: the frames in `due` with at <= S
//                  handled first, then WB.frame; returns its row
//   cam()          the camera: {cx, z, zb, l, r, boss, hold}
//   mem()          {arena, boss, sprites, kit, draw, other} bytes now
const RUN = (body) => `(() => {
  const P = performance, real = Performance.prototype.now.bind(P);
  if (!window.__clk) {
    window.__clk = true; window.__T = real(); window.__R = real();
    P.now = () => window.__T + (real() - window.__R);
  }
  const at = (S) => { window.__T += S - WB.now(); window.__R = real(); return S; };
  const KEYS = ['arena', 'front', 'hazards', 'boss', 'minions', 'tanks', 'you', 'names', 'crates', 'markers', 'projectiles', 'shells', 'fx', 'numbers', 'edges'];
  const frame = (S, due) => {
    at(S);
    const t0 = real();
    while (due && due.length && due[0].at <= S) { const d = due.shift(); handle(d.m); }
    const t1 = real();
    WB.frame(1 / 60, window.__T);
    const t2 = real();
    const ms = window.__wbMs || {}, k = WB.peek().cine;
    const c = WB.peek().cam;
    return [S, t2 - t0, t1 - t0, ...KEYS.map((n) => ms[n] || 0), window.__wbCounts ? window.__wbCounts.tanks : -1, k && k.kind ? k.kind : c.boss ? 'boss' : '', c.cx, c.z / c.zb, WB.peek().f.players.size];
  };
  const cam = () => { const c = WB.peek().cam, hw = c.vw / (2 * c.z); return { cx: c.cx, z: c.z, zb: c.zb, l: c.cx - hw, r: c.cx + hw, boss: !!c.boss, hold: !!c.hold }; };
  const mem = () => {
    const A = WB_ARENAS[WB.peek().f.arenaId], b = window.__cvBytes(), o = { arena: A.cacheBytes(), boss: 0, sprites: b['wb-sprites'] || 0, kit: b['wb-kit'] || 0, draw: b['wb-draw'] || 0, other: 0 };
    for (const k in b) if (k.startsWith('boss-')) o.boss += b[k]; else if (!['wb-sprites', 'wb-kit', 'wb-draw', 'arenas'].includes(k)) o.other += b[k];
    return o;
  };
  ${body}
})()`;
// the row's columns
const COL = { S: 0, total: 1, handle: 2 };
['arena', 'front', 'hazards', 'boss', 'minions', 'tanks', 'you', 'names', 'crates', 'markers', 'projectiles', 'shells', 'fx', 'numbers', 'edges'].forEach((k, i) => { COL[k] = 3 + i; });
COL.n = 18; COL.cine = 19; COL.cx = 20; COL.zr = 21; COL.players = 22;

const srv = await startServer();
const cdp = await openChrome({ gpu: true });
let EV = 0;
const page = async (V, level = 'high') => {
  await openGame(cdp, srv.port, { w: V.win[0], h: V.win[1], dpr: 2, init: RAF_SHIM + '\n' + CANVASES + '\n' + store(level) });
  await stubSocket(cdp);
  await cdp.ev('(__raf.hold(), window.__wbPerf = true, window.__wbOnly = null, true)');
};
const setLevel = (level) => cdp.ev(`(() => { ${store(level)} return true; })()`);

// The fight: 50 players (you at left lane 3) and their storm of shots, the
// others spread evenly across your framing's view so all 50 are drawn, every
// frame moved with them (the shots fired from where they stand).
function fightOf(A, V, o = {}) {
  const S = storm({ n: 50, seconds: o.seconds || 90, seed: 7 + A.lv, arenaId: A.arenaId, bossId: A.bossId, lv: A.lv });
  const snap = S.snap, you = snap.you.h;
  snap.ev = ++EV;
  const R = reach(A.bossId, 1, 'S', false);
  const fr = framing({ tankX: laneX(A.arenaId, -1, 3), side: -1, reach: R, viewW: V.w, viewH: V.h });
  const half = V.w / (2 * fr.z), lo = fr.cx - half + 700, hi = fr.cx + half - 700;
  const others = snap.players.filter((p) => p[0] !== you);
  // (never over one of Skyline Nine's roof gaps, where a tank has no ground)
  const clear = (x) => { while (inGap(A.arenaId, x - TANK_HW) || inGap(A.arenaId, x) || inGap(A.arenaId, x + TANK_HW)) x += 50; return x; };
  const X = new Map(others.map((p, i) => [p[0], clear(Math.round(lo + ((hi - lo) * i) / (others.length - 1)))]));
  const ground = baseTerrain(A.arenaId).terrain;
  for (const p of snap.players) if (X.has(p[0])) p[5] = X.get(p[0]);
  // your own shots left out: the camera would follow them away from the 50 tanks
  // (the others fire 49 in every 5.5 s, about 9 a second)
  const mine = new Set(S.frames.filter((d) => d.m.op === 'shot' && d.m.h === you).map((d) => d.m.id));
  const frames = S.frames.filter(({ m }) => !((m.op === 'shot' || m.op === 'impact') && mine.has(m.id))).map(({ at, m }) => {
    if (m.op === 'shot' && X.has(m.h)) return { at, m: { ...m, x: X.get(m.h), y: ground[X.get(m.h)] } };
    if (m.op === 'tick') return { at, m: { ...m, m: m.m.map((r) => (X.has(r[0]) ? [r[0], X.get(r[0]), r[2], r[3]] : r)) } };
    return { at, m };
  });
  return { snap, frames, xs: [...X.values()], view: { l: fr.cx - half, r: fr.cx + half } };
}

// The reactions of the event storm, one every 0.2 s from a to b: a volley,
// a hit on three tanks (you among them), a minion up, the minion down, and a
// boss attack landing beside you.
const ATTACK = { cratermaw: ['drill_charge', 'strip'], scorpion: ['claw_mortar', 'circle'], hydra: ['glitch_missiles', 'circle'], stormwing: ['broadside', 'circle'], warden: ['shadow_meteors', 'circle'] };
function reactions(A, F, a, b) {
  const out = [], you = F.snap.you.h, ground = baseTerrain(A.arenaId).terrain, kind = BOSSES[A.bossId].minion;
  const yx = laneX(A.arenaId, -1, 3);
  for (let k = 0, at = a; at < b; k++, at += 200) {
    const h = (i) => handleOf(1 + ((k * 3 + i) % 49));
    const mx = F.xs[(k * 7) % F.xs.length] + 250;
    let m;
    switch (k % 5) {
      case 0: m = volleyFrame({ n: 3, hs: [h(0), h(1), h(2)], at }); break;
      case 1: m = hitFrame({ id: 800 + k, hits: [[h(0), 15, 120, false], [h(1), 15, 120, false], [you, 5, 145, false]] }); break;
      case 2: m = minionFrame({ ev: 'spawn', m: { id: 500 + k, kind, x: mx, y: ground[mx] } }); break;
      case 3: { const x = F.xs[((k - 1) * 7) % F.xs.length] + 250; m = minionFrame({ ev: 'down', m: { id: 500 + k - 1, kind, x, y: ground[x] }, by: h(0) }); break; }
      default: {
        const [weapon, mk] = ATTACK[A.bossId];
        const markers = mk === 'strip' ? [{ k: 'strip', x0: yx - 1200, x1: yx + 1200 }] : [{ k: 'circle', x: yx + 400, r: 700 }];
        m = atkFrame({ a: { id: 700 + k, weapon, t0: at - 1500, markerAt: at - 1500, impactAt: at, markers, seed: k, targets: [you], show: true }, gen: 0 });
      }
    }
    out.push({ at, m });
  }
  return out;
}

// Opens the fight (its art fetched the first time) without drawing a frame:
// the first frame drawn is the first frame of the first part, timed.
const open = async (F, V) => {
  await cdp.ev(RUN(`handle(${J(F.snap)}); return true;`));
  if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${F.snap.ev}`, 40000, 100))) throw new Error(`fight ${F.snap.ev} never opened`);
  let ok = 0;
  for (let i = 0; i < 40 && ok < 3; i++) {
    await sleep(200);
    const v = await cdp.ev(`(setDockCollapsed(false, false), (view.dispW !== (canvas.clientWidth || 0) || view.dispH !== (canvas.clientHeight || 0)) && resize(), [view.cssW, view.cssH, canvas.width / view.cssW])`);
    ok = (V.loose ? v[2] === 2 && J(v) === J(V.view) : v[0] === V.w && v[1] === V.h && v[2] === 2) ? ok + 1 : 0;
    V.view = v;
  }
  if (ok < 3) throw new Error(`the fight's view never settled at ${V.w} x ${V.h} at DPR 2: ${J(await cdp.ev('[view.cssW, view.cssH, canvas.width / view.cssW]'))}`);
};

// Frames from S0 for ms, in parts of at most 300 (a CDP call each), the
// `due` frames handled as their times come; `per(S)` (page code) runs
// before each frame (a gesture), `until` (page code) ends the part early.
// Every 10th frame the memory is read, outside the timed frame (with its
// server time S).
const run = async (S0, ms, due, o = {}) => {
  const rows = [], mems = [];
  const n = Math.round((ms * FPS) / 1000);
  let i = 0, stop = false;
  const q = due.filter((d) => d.at > S0 - DT && d.at <= S0 + ms);
  let qi = 0;
  while (i < n && !stop) {
    const k = Math.min(300, n - i), S1 = S0 + (i + k - 1) * DT;
    const part = [];
    while (qi < q.length && q[qi].at <= S1) part.push(q[qi++]);
    const r = await cdp.ev(RUN(`const due = ${J(part)}, rows = [], mems = []; let stop = false;
      for (let j = 0; j < ${k} && !stop; j++) {
        const S = ${S0} + (${i} + j) * ${DT};
        ${o.per || ''}
        rows.push(frame(S, due));
        if ((${i} + j) % 10 === 0) mems.push(Object.assign(mem(), { S }));
        ${o.until ? `if (${o.until}) stop = true;` : ''}
      }
      return { rows, mems, stop, left: due.length };`));
    rows.push(...r.rows); mems.push(...r.mems);
    if (r.left && !r.stop) throw new Error(`${r.left} frames were not handled in their part`);
    stop = r.stop; i += r.rows.length;
  }
  return { rows, mems };
};

const avg = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
const p95 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.max(0, Math.ceil(0.95 * s.length) - 1)] : 0; };
const col = (rows, k) => rows.map((r) => r[COL[k]]);
const sum = (rows, ...ks) => rows.map((r) => ks.reduce((s, k) => s + r[COL[k]], 0));
const f2 = (x) => x.toFixed(2);
const report = [];
const line = (s) => { console.log('    ' + s); report.push(s); };
const within = (what, v, max) => assert.ok(v <= max, `${what} ${f2(v)} ms, over its ${max} ms`);
const memMax = (mems) => mems.reduce((m, x) => { for (const k in x) if (k !== 'S') m[k] = Math.max(m[k] || 0, x[k]); return m; }, {});

// All five section averages of a part's rows (spec 6.13): the arena, the boss (boss: its budget, 1.0 ms, and 1.5 ms
// once the boss is the mega one), the 50 tanks, the shells and particles, the edge markers; printed, then held.
const sections = (what, rows, boss = 1.0) => {
  const v = { arena: avg(sum(rows, 'arena', 'front')), boss: avg(col(rows, 'boss')), tanks: avg(sum(rows, 'tanks', 'you')), shells: avg(sum(rows, 'projectiles', 'shells', 'fx')), edges: avg(col(rows, 'edges')) };
  line(`${what} sections (${rows.length} frames): arena ${f2(v.arena)}, boss ${f2(v.boss)}, tanks ${f2(v.tanks)}, shells+particles ${f2(v.shells)}, edges ${f2(v.edges)} avg`);
  within(`${what} arena average`, v.arena, 1.1);
  within(`${what} boss average`, v.boss, boss);
  within(`${what} 50 tanks average`, v.tanks, 0.8);
  within(`${what} shells and particles average`, v.shells, 0.8);
  within(`${what} edge markers average`, v.edges, 0.1);
};

// Slowest single frame of rows in [a, b): [ms, server time in s from the fight's start]
const slowest = (rows, a, b) => {
  let w = null;
  for (const r of rows) if (r[COL.S] >= a && r[COL.S] < b && (!w || r[COL.total] > w[COL.total])) w = r;
  return w ? `${f2(w[COL.total])} ms at +${((w[COL.S] - SERVER0) / 1000).toFixed(2)} s` : 'none';
};
const mb = (x) => (x / MB).toFixed(1);

// One full fight of arena A at view V and detail level: the fight (the first
// frame among it), the event storm three times over (ruling C10-N30: the
// ground it digs and the colours it eases must be bounded, not just small),
// the pan end to end, the merge with the pan back, the mega fight, the finale,
// then the score card's way out. The memory is read every 10th frame through
// all of it. Timing budgets are asserted at 874 x 402 (all of them at High,
// the fight's total at Medium); the 750 x 238 fights assert the memory and
// print their timing for the record. cap: the arena bitmaps' budget in MB
// (null: the record only).
const STORM_MS = 30000;
async function fullFight(A, V, level, cap) {
  const name = `${A.arenaId} (${A.bossId})`, at = `${V.w} x ${V.h} ${level === 'high' ? 'High' : 'Medium'}`;
  const timed = V === V874, high = level === 'high', all3 = timed && high;
  const F = fightOf(A, V, { seconds: 140 });
  const S0 = SERVER0, B0 = S0 + 10000, C0 = B0 + STORM_MS;
  const ev = reactions(A, F, B0, C0);
  const all = [...F.frames, ...ev].sort((p, q) => p.at - q.at);
  const mems = [], partMem = {}, parts = {};
  let mega = null, M0 = null, win = null, entry = null;
  const take = (k, r) => { parts[k] = r.rows; mems.push(...r.mems); partMem[k] = memMax(r.mems).arena; };
  await setLevel(level);
  await t(`wb_perf ${name} ${at}: the fight (the first frame, 50 tanks, 9 shots a second)`, async () => {
    await open(F, V);
    assert.equal(await cdp.ev(`WB.peek().level`), high ? 2 : 1, `the fight is not at ${high ? 'High (wb-detail.js level 2)' : 'Medium (wb-detail.js level 1)'}`);
    const r = await run(S0, 10000, all);
    take('fight', r);
    const rows = r.rows, first = rows[0], T = col(rows, 'total');
    const shots = all.filter((d) => d.at >= S0 && d.at < B0 && d.m.op === 'shot').length;
    line(`${name} ${at} fight (${rows.length} frames, ${shots} shots in 10 s): first frame ${f2(first[COL.total])} ms (handle ${f2(first[COL.handle])}); arena ${f2(avg(sum(rows, 'arena', 'front')))}, boss ${f2(avg(col(rows, 'boss')))}, tanks ${f2(avg(sum(rows, 'tanks', 'you')))}, shells+particles ${f2(avg(sum(rows, 'projectiles', 'shells', 'fx')))}, edges ${f2(avg(col(rows, 'edges')))}, handle ${f2(avg(col(rows, 'handle')))} avg; total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max`);
    if (all3) {
      const nt = col(rows, 'n');
      const short = nt.map((x, i) => [i, x]).filter((p) => p[1] !== 49);
      assert.ok(!short.length, `the others in view in ${short.length} frames short of 49 (your own tank the 50th): ${J(short.slice(0, 8).map(([i, x]) => [i, x, rows[i][COL.cx], rows[i][COL.zr], rows[i][COL.players]]))}`);
      const yx = laneX(A.arenaId, -1, 3), c = await cdp.ev(RUN(`return cam();`));
      assert.ok(c.l <= yx - TANK_HW && yx + TANK_HW <= c.r, 'your own tank out of the view');
      sections('fight', rows);
    }
    if (timed) {
      within(`${high ? '' : 'Medium '}total average`, avg(T), 4.0);
      within(`${high ? '' : 'Medium '}total 95th percentile`, p95(T), 6);
    }
  });
  await t(`wb_perf ${name} ${at}: the event storm three times over (a reaction every 0.2 s for 30 s)`, async () => {
    const r = await run(B0, STORM_MS, all);
    take('storm', r);
    const T = col(r.rows, 'total');
    line(`${name} ${at} event storm (${ev.length} reactions over the shots, ${r.rows.length} frames): total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max`);
    if (all3) within('event storm 95th percentile', p95(T), 6.5);
  });
  await t(`wb_perf ${name} ${at}: panned end to end at driving speed`, async () => {
    // two fingers pan the view at driving speed: to the world's left end, then to its right end
    await cdp.ev(RUN(`window.__dir = -1; return true;`));
    const per = `{ const c = cam(); if (window.__dir < 0 && c.l <= 0.5) window.__dir = 1; WB.gesture('pan', { dx: window.__dir * ${DRIVE_UPS / FPS} * c.z }); }`;
    const r = await run(C0, 80000, all, { per, until: `window.__dir > 0 && cam().r >= ${WB_W} - 0.5` });
    take('pan', r);
    const c = await cdp.ev(RUN(`return cam();`));
    assert.ok(c.r >= WB_W - 0.5, `the pan stopped at ${c.r}, short of the world's right end`);
    const rows = r.rows, T = col(rows, 'total');
    const st = await cdp.ev(RUN(`return WB_ARENAS[WB.peek().f.arenaId].tileStats();`));
    line(`${name} ${at} pan (${rows.length} frames, ${(rows.length / FPS).toFixed(1)} s): arena ${f2(avg(sum(rows, 'arena', 'front')))} avg, ${f2(p95(sum(rows, 'arena', 'front')))} p95; total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max; tiles: pool ${st.pool}, ${st.baked} bakes, ${st.cuts} cut steps, the longest ${f2(st.maxBakeMs)} ms`);
    if (all3) {
      sections('pan', rows);
      within('pan total average', avg(T), 4.0);
      within('pan total 95th percentile', p95(T), 6);
    }
  });
  M0 = C0 + Math.ceil((parts.pan ? parts.pan.length : 0) / 60) * 1000 + 1000;
  // after the merge the server's gen moves on: the storm's shots stop (its ticks go on)
  const later = all.filter((d) => d.at >= M0 && d.m.op === 'tick');
  await t(`wb_perf ${name} ${at}: the merge and the pan back`, async () => {
    const m = megaFrame({ at: M0, xm: 0.4, max: 30000 });
    // (C23f, ruling C10-N31 (2)) the arena canvases there are before the merge, for the check after the finale
    entry = { mark: await cdp.ev('__cvMark()'), sizes: await cdp.ev(`__cvSizes('arenas')`) };
    const r = await run(M0, MERGE_MS + 2500, [{ at: M0, m }, ...later], { until: `S > ${M0 + MERGE_MS} && !WB.peek().cam.boss && !!WB.peek().cine.back && S >= WB.peek().cine.back.at + WB.peek().cine.back.ms + 100` });
    take('merge', r);
    const back = await cdp.ev(RUN(`return WB.peek().cine.back;`));
    const rows = r.rows, T = col(rows, 'total');
    mega = rows[rows.length - 1][COL.S];
    assert.ok(back && back.kind === 'pan', `the camera did not pan back from the merge (${J(back)})`);
    // ruling C10-N31 (3): the Eclipse's window at 874 x 402, the merge's first frame to 1 s after the pan back ends
    if (A.arenaId === 'eclipse' && V === V874) win = [M0, back.at + back.ms + 1000];
    // ruling C10-N30 (b): the slowest single frame in the merge (o.fusion 0-6 s) and in the pan back
    line(`${name} ${at} merge + ${back.kind} back (${rows.length} frames, ${f2((mega - M0) / 1000)} s): total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max; slowest frame in the merge ${slowest(rows, M0, M0 + MERGE_MS)}, in the pan back ${slowest(rows, M0 + MERGE_MS, Infinity)}`);
    if (all3) { sections('merge', rows, 1.5); within('merge 95th percentile', p95(T), 7); }
  });
  const E0 = (mega || M0 + MERGE_MS + 1000) + DT;
  await t(`wb_perf ${name} ${at}: the mega fight`, async () => {
    const r = await run(E0, 5000, later);
    take('mega', r);
    const rows = r.rows, T = col(rows, 'total');
    line(`${name} ${at} mega fight (${rows.length} frames): arena ${f2(avg(sum(rows, 'arena', 'front')))}, boss ${f2(avg(col(rows, 'boss')))}, tanks ${f2(avg(sum(rows, 'tanks', 'you')))}, edges ${f2(avg(col(rows, 'edges')))} avg; total ${f2(avg(T))} avg, ${f2(p95(T))} p95`);
    if (all3) {
      sections('mega', rows, 1.5);
      within('mega total average', avg(T), 4.0);
      within('mega total 95th percentile', p95(T), 6);
    }
  });
  const N0 = E0 + 5000;
  await t(`wb_perf ${name} ${at}: the finale`, async () => {
    const r = await run(N0, 4000, [{ at: N0, m: endFrame({ kind: 'defeat', at: N0 }) }, ...later.filter((d) => d.at < N0 + 4000)]);
    take('finale', r);
    const rows = r.rows, T = col(rows, 'total');
    assert.ok(rows.some((x) => x[COL.cine] === 'finale'), 'no finale was drawn');
    line(`${name} ${at} finale (${rows.length} frames): total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max; slowest frame ${slowest(rows, -Infinity, Infinity)}`);
    if (all3) { sections('finale', rows, 1.5); within('finale 95th percentile', p95(T), 7); }
  });
  // ruling C10-N31 (2), C10-N32 (4): the controller lets go of the cinema's arena entry, never of the fight's own. Off the
  // Eclipse the merge draws the arena at the fight's own size, so no arena-size canvas may be made from just before the
  // merge to the finale's end (a let-go entry would be rebuilt at the next frame, its layers the same size).
  if (A.arenaId !== 'eclipse') await t(`wb_perf ${name} ${at}: the fight's own arena entry is never let go (no arena-size canvas made from the merge to the finale's end)`, async () => {
    const big = Math.max(...entry.sizes.map(([w, h]) => w * h));
    const made = (await cdp.ev(`__cvSince('arenas', ${entry.mark})`)).filter(([w, h]) => w * h >= big / 4);
    line(`${name} ${at} arena canvases before the merge ${entry.sizes.length} (the largest ${big} px), arena-size canvases made from the merge to the finale's end: ${made.length}${made.length ? ' ' + J(made) : ''}`);
    assert.ok(entry.sizes.length > 0 && big > 0, 'no arena canvas was recorded before the merge');
    assert.equal(made.length, 0, `${made.length} arena-size canvases were made from the merge to the finale's end (the fight's own entry was let go and rebuilt): ${J(made)}`);
  });
  await t(`wb_perf ${name} ${at}: the memory through the fight`, async () => {
    const inW = (x) => !!win && x.S >= win[0] && x.S <= win[1], s = (S) => ((S - SERVER0) / 1000).toFixed(2);
    const mAll = memMax(mems), m = memMax(mems.filter((x) => !inW(x)));
    if (win) {
      const inR = mems.filter(inW), afterR = mems.filter((x) => x.S > win[1]), mw = memMax(inR), ma = memMax(afterR);
      line(`${name} ${at} the Eclipse window (the merge's first frame +${s(win[0])} s to 1 s after the pan back ends +${s(win[1])} s, ${inR.length} reads): arena ${mb(mw.arena)} MB at most; after it (${afterR.length} reads) ${mb(ma.arena)} MB at most`);
      assert.ok(inR.length >= 10 && afterR.length >= 10, `too few memory reads in the Eclipse window (${inR.length}) or after it (${afterR.length})`);
      if (cap != null) assert.ok(mw.arena <= 120 * MB, `arena bitmaps ${(mw.arena / MB).toFixed(2)} MB in the Eclipse window, over 120 MB`);
    }
    line(`${name} ${at}${V.loose ? ` (the view ${V.view[0]} x ${V.view[1]})` : ''} memory (most at once, ${mems.length} reads${win ? ', the arena outside the Eclipse window' : ''}): arena ${mb(m.arena)} MB, boss ${mb(mAll.boss)} MB, sprites ${mb(mAll.sprites)} MB (kit ${mb(mAll.kit)}, renderer ${mb(mAll.draw)}, other ${mb(mAll.other)}); the arena's most per part: ${Object.entries(partMem).map(([k, v]) => `${k} ${mb(v)}`).join(', ')} MB`);
    assert.ok(mems.length > 100, `only ${mems.length} memory reads`);
    if (cap != null) assert.ok(m.arena <= cap * MB, `arena bitmaps ${(m.arena / MB).toFixed(2)} MB${win ? ' outside the Eclipse window' : ''}, over ${cap} MB (the most per part: ${Object.entries(partMem).map(([k, v]) => `${k} ${mb(v)}`).join(', ')})`);
    if (cap != null) {
      assert.ok(mAll.boss <= 16 * MB, `boss caches ${(mAll.boss / MB).toFixed(2)} MB, over 16 MB`);
      assert.ok(mAll.sprites <= 8 * MB, `tank sprites ${(mAll.sprites / MB).toFixed(2)} MB, over 8 MB`);
    }
  });
  await t(`wb_perf ${name} ${at}: nothing kept after leaving`, async () => {
    // the score card's button leaves the fight
    await run(N0 + 4000, 4000, [], { until: `!!document.querySelector('.wbc .go')` });
    assert.ok(await cdp.until(`!!document.querySelector('.wbc .go')`, 2000, 50), 'the score card never showed its way out');
    await cdp.ev(`(document.querySelector('.wbc .go').click(), true)`);
    if (!(await cdp.until(`!wbActive()`, 5000, 50))) throw new Error('the card did not leave the fight');
    const after = await cdp.ev(`({ arena: WB_ARENAS[${J(A.arenaId)}].cacheBytes(), sprites: window.__cvBytes()['wb-sprites'] || 0 })`);
    line(`${name} ${at} after leaving: arena cacheBytes() ${after.arena}, sprite bytes ${after.sprites}`);
    assert.equal(after.arena, 0, "the arena's cacheBytes() after leaving");
    assert.equal(after.sprites, 0, "the tank sprites' bytes after leaving");
  });
}

// The escape (C23f): the fight's other way out, timed like the finale (874 x 402 High, the same budgets). A second,
// shorter fight of the same arena: 10 s of the storm's shots with the 50 tanks, then the end frame 'escape'.
async function escapePart(A, V, level) {
  const name = `${A.arenaId} (${A.bossId})`, at = `${V.w} x ${V.h} ${level === 'high' ? 'High' : 'Medium'}`;
  const F = fightOf(A, V, { seconds: 40 });
  const S0 = SERVER0, E0 = S0 + 10000;
  const all = F.frames;
  await t(`wb_perf ${name} ${at}: the escape`, async () => {
    await open(F, V);
    await run(S0, 10000, all);
    const ticks = all.filter((d) => d.at >= E0 && d.at < E0 + 3500 && d.m.op === 'tick');
    const r = await run(E0, 3500, [{ at: E0, m: endFrame({ kind: 'escape', at: E0 }) }, ...ticks]);
    const rows = r.rows, T = col(rows, 'total');
    assert.ok(rows.some((x) => x[COL.cine] === 'escape'), 'no escape was drawn');
    line(`${name} ${at} escape (${rows.length} frames): total ${f2(avg(T))} avg, ${f2(p95(T))} p95, ${f2(Math.max(...T))} max; slowest frame ${slowest(rows, -Infinity, Infinity)}`);
    sections('escape', rows);
    within('escape 95th percentile', p95(T), 7);
  });
  // leave it (the score card's button), so the next fight opens on a clean page
  await run(E0 + 3500, 4000, [], { until: `!!document.querySelector('.wbc .go')` });
  if (await cdp.until(`!!document.querySelector('.wbc .go')`, 2000, 50)) { await cdp.ev(`(document.querySelector('.wbc .go').click(), true)`); await cdp.until(`!wbActive()`, 5000, 50); }
}

try {
  // ======== 874 x 402, DPR 2: each arena's whole fight at High and at Medium ========
  await page(V874, 'high');
  for (const A of RUNS) {
    for (const level of ['high', 'medium']) await fullFight(A, V874, level, 64);
    await setLevel('high');
    await escapePart(A, V874, 'high');
  }
  // ======== 750 x 238 (the dock open): the same fights, the memory within 48 MB ========
  if (process.env.WB_PERF_SKIP750 !== '1') {
    await page(V750, 'high');
    for (const A of RUNS) for (const level of ['high', 'medium']) await fullFight(A, V750, level, 48);
  }
  // ======== for the record (WB_PERF_BIG=1, ruling C10-N30 (2c)): the peak at a large view, no budget ========
  if (process.env.WB_PERF_BIG === '1') {
    await page(VBIG, 'high');
    for (const A of RUNS) await fullFight(A, VBIG, 'high', null);
  }
} finally {
  cdp.close(); srv.stop();
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
