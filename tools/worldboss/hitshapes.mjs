// The World Boss hit volumes (Plan C task C10; rulings C10-N3, C10-N4): generates
// public/wb/hit-volumes.js, the circles a shell is tested against (the server
// plan's HIT shape, read by public/wb/shot-state.js placeCircles), from the
// pixels the game's own boss modules draw.
//
//   node tools/worldboss/hitshapes.mjs            writes public/wb/hit-volumes.js
//   node tools/worldboss/hitshapes.mjs --check    exits 0 when the file is what it would write, else 1
//   node tools/worldboss/hitshapes.mjs --report   also prints every key's frames, area and fall-out
//
// WHAT IS DRAWN. Each boss is driven by the boss script (public/wb/boss-script.js)
// over three sets of fights, sampled at 10 Hz (the fuzz at 5 Hz):
//   1. the pose probe's timelines (test/fixtures/wb-pose-probe/<boss>.json, the
//      approved views p1, p2, p3 and mega as records), at sizes S, M and L;
//   2. a seeded fuzz of server-shaped fights: the boss's own weapons by phase
//      and, after the merge, its mega weapons (server/worldboss/bosses.js),
//      markers laid as the server lays them, sizes and phases changing;
//   3. the key domain (ruling C10-N3): every key the boss's poseAt can name
//      ((mega-)act-side, act one of idle, move, attack, fly, special, burrow),
//      at every size. A key neither set reaches is SYNTHESIZED from the same
//      key of the other form (Cratermaw's mega-fly-* and mega-burrow-*: its
//      fly and burrow poses with mega set, the mega form's rig on them), and
//      listed as such; the module's own frame (qaFrame) places it, and the
//      key it draws must be that key.
// Each sample's art pose (artPoseAt) is drawn through the game's module with
// s.game, s.pose, s.P = the world frame (x01 x WB_FW, y01 x WB_H, u = U =
// min(0.08 WB_H, 0.0368 WB_FW)) and s.qaPart (Plan C edit e), one part at a
// time, in that part's own frame (the C9-F4 frame: joint, rot, scale) at
// SCALE world units a pixel. The frame the module draws in must be the one
// poseAt hands placeCircles (checked on every reached sample, to 1e-9).
//
// WHAT IS KEPT. Per boss, size, key and part: the pixels solid (alpha >= 128)
// in at least 80% of that key's frames. What moves inside its own frame (an
// arm's sway seen at a turn, a burrow's clip) falls out (ruling C10-N4); the
// fall-out is counted and --report lists it. The mega form's volumes do not
// depend on the fight's size (its height is LADDER.mega tank heights at every
// size), so its frames from every size are pooled and its circles written
// under S, M and L alike.
//
// THE CIRCLES. Greedy inscribed circles on the kept mask: the uncovered pixel
// farthest from the mask's edge (an exact Euclidean distance transform) is
// the next centre, its distance less half a pixel the radius (so a circle
// never leaves the mask), until 97% of the mask's THICK pixels are covered,
// the next circle would be under R_MIN or a part has MAX_CIRCLES. R_MIN is
// 0.075 tank heights: the spec's thinnest part that must be hit, 0.15 tank
// heights thick, is twice that. A thick pixel is one an inscribed circle of
// radius R_MIN can reach (the mask opened by that disk); thinner slivers (a
// hydraulic line, a kept arm's ragged edge) are left out. Numbers are whole
// world units in the part's frame: cx, cy, r triples.
//
// THE WEAK SPOT is not in HIT (ruling C10-N3): weakSpotAt is checked against
// the module's own coreAt / coreAtMega 30 times over each probe view's
// cycle; a difference fails the run.
//
// Chrome resolves no host but this machine (house rule 25: the harness's
// resolver flag); the page is test/fixtures/wb-page.mjs's art page on a local
// server. Bosses whose modules carry s.qaPart are listed in BOSS_IDS; the
// others are added as their port lands (C10b-e).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as SCRIPT from '../../public/wb/boss-script.js';
import { ENTRANCE_MS, MERGE_MS, TRANSITION_MS, WB_FX, WB_FW, WB_H } from '../../public/wb/wb-const.js';
import { WEAPONS, BOSSES as SB } from '../../server/worldboss/bosses.js';
import { ROOT, startServer, openChrome, artHarness } from '../../test/fixtures/wb-page.mjs';

export const BOSS_IDS = ['cratermaw'];
export const SCALE = 16;                                    // world units a pixel
export const CW = 640, ORG = 320;                           // the part canvas, the part's origin on it
export const KEEP = 0.8;
const U = Math.min(0.08 * WB_H, 0.0368 * WB_FW);            // one tank height, world units
const R_MIN = 0.075 * U / SCALE, COVER = 0.97, MAX_CIRCLES = 64;
export const OUT = 'public/wb/hit-volumes.js';
const ACTS = ['idle', 'move', 'attack', 'fly', 'special', 'burrow'];
export const SIZES = ['S', 'M', 'L'];
export const keyDomain = () => ['', 'mega-'].flatMap((m) => ACTS.flatMap((a) => ['-l', '-r'].map((s) => m + a + s)));

// ---- the fights ---------------------------------------------------------------------------------
const OPEN = 1000000, START = OPEN + ENTRANCE_MS;
const X = (x01) => WB_FX + x01 * WB_FW;
const fixture = (b) => JSON.parse(readFileSync(join(ROOT, 'test', 'fixtures', 'wb-pose-probe', b + '.json'), 'utf8'));
// the probe's view as records (test/wb_script.mjs viewRecords: its loop starts at T0 = START + T s)
function viewRecords(view, V, size) {
  const T0 = START + V.T * 1000;
  const recs = [{ kind: 'size', size, at: OPEN }];
  if (view === 'p2' || view === 'p3') recs.push({ kind: 'phase', phase: V.phase, at: T0 - TRANSITION_MS - V.loop * 1000 });
  if (view === 'mega') recs.push({ kind: 'mega', at: T0 - MERGE_MS });
  let id = 0;
  for (const r of V.timeline) {
    const markers = r.markers.map((m) => (m.k === 'strip' ? { k: 'strip', x0: X(m.x01[0]), x1: X(m.x01[1]) }
      : m.k === 'line' ? { k: 'line', x0: X(m.x01[0]), y0: 0, x1: X(m.x01[1]), y1: 0, w: 0 }
        : m.k === 'beam' ? { k: 'beam', x: X(m.x01), w: 600 } : m.k === 'chain' ? { k: 'chain', h: 'aa' } : { k: 'circle', x: X(m.x01), r: 500 }));
    const a = { id: ++id, weapon: r.weapon, t0: T0 + r.a * 1000, markerAt: T0 + r.a * 1000, impactAt: T0 + r.i * 1000, markers, seed: 1, targets: ['aa'] };
    if (r.lock != null) {
      a.track = [{ h: 'aa', lockAt: T0 + r.lock * 1000 }];
      recs.push({ kind: 'atk', a }, { kind: 'atk', a: { ...a, lockAt: T0 + r.lock * 1000 } });
    } else recs.push({ kind: 'atk', a });
  }
  recs.sort((p, q) => (p.kind === 'atk' ? p.a.t0 : p.at) - (q.kind === 'atk' ? q.a.t0 : q.at));
  return { T0, recs };
}
const scriptOf = (boss, recs) => { const s = SCRIPT.createScript({ bossId: boss, seed: 7, openAt: OPEN }); for (const r of recs) SCRIPT.applyRecord(s, r); return s; };
// mulberry32: a seeded stream, so the fuzz is the same fight every run
const rngOf = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// one server-shaped fight: S, then the phases 1-3 with their weapons, M and L on the way, the merge
// and the mega weapons; each attack's markers as attacks.js markersFor lays them
function fuzzRecords(boss, seed) {
  const R = rngOf(seed), B = SB[boss], out = [];
  let t = START + 1500, id = 0;
  const pick = (list) => { let r = R() * list.reduce((s, w) => s + w.weight, 0); for (const w of list) { r -= w.weight; if (r <= 0) return w.w; } return list[list.length - 1].w; };
  const mark = (w, x01) => {
    const W = WEAPONS[w], x = X(x01);
    if (W.marker === 'strip') return [{ k: 'strip', x0: x - W.len / 2, x1: x + W.len / 2 }];
    if (W.marker === 'beam') return [{ k: 'beam', x, w: W.w }];
    if (w === 'moon_slam') { const [a, b] = W.landX; return [{ k: 'circle', x: Math.abs(x - a) <= Math.abs(x - b) ? a : b, r: W.r }]; }
    const n = W.count ? W.count[0] : 1;
    return Array.from({ length: n }, (_, i) => ({ k: 'circle', x: x + (i ? Math.round((R() * 2 - 1) * 1.5 * W.r) : 0), r: W.r }));
  };
  const atk = (w) => {
    const W = WEAPONS[w], x01 = 0.04 + R() * 0.92, a = { id: ++id, weapon: w, t0: t, markerAt: t, impactAt: t + W.leadMs, markers: mark(w, x01), seed: 1 + Math.floor(R() * 1e6), targets: ['aa'] };
    out.push({ kind: 'atk', a });
    if (W.track) {
      const lockAt = t + W.track.followMs;
      a.track = [{ h: 'aa', lockAt }];
      out.push({ kind: 'atk', a: { ...a, lockAt, markers: mark(w, Math.min(0.96, Math.max(0.04, x01 + (R() - 0.5) * 0.1))) } });
    }
    t = a.impactAt + 2500 + Math.floor(R() * 6000);
  };
  out.push({ kind: 'size', size: 'S', at: OPEN });
  for (const ph of [1, 2, 3]) {
    if (ph > 1) { out.push({ kind: 'phase', phase: ph, at: t }); t += TRANSITION_MS + 1000; }
    for (let i = 0; i < 4; i++) {
      if (ph === 1 && i === 2) out.push({ kind: 'size', size: 'M', at: t - 500 });
      if (ph === 2 && i === 2) out.push({ kind: 'size', size: 'L', at: t - 500 });
      atk(pick(B.phases[ph]));
    }
  }
  out.push({ kind: 'mega', at: t }); t += MERGE_MS + 1500;
  for (let i = 0; i < 6; i++) atk(pick(B.mega));
  const at = (r) => (r.kind === 'atk' ? r.a.t0 : r.at);
  return { recs: out.map((r, i) => [r, i]).sort((p, q) => at(p[0]) - at(q[0]) || p[1] - q[1]).map((p) => p[0]), end: t + 3000 };
}
const FUZZ_SEEDS = [11, 23, 37, 41];

// Every sample: { a (artPoseAt), key, size, parts, src }; and the weak-spot checks: { a, w (weakSpotAt), where }.
export function samples(boss) {
  const out = [], weak = [];
  const take = (s, t, src) => { const p = SCRIPT.poseAt(s, t); out.push({ a: SCRIPT.artPoseAt(s, t), key: p.key, size: p.size, parts: p.parts, src }); };
  const F = fixture(boss);
  for (const [view, V] of Object.entries(F.views)) {
    for (const size of SIZES) {
      const { T0, recs } = viewRecords(view, V, size), s = scriptOf(boss, recs);
      for (let i = 0; i < V.loop * 10; i++) take(s, T0 + i * 100 + 1, 'probe ' + view);
      // the weak spot, 30 times over the cycle
      for (let i = 0; i < 30; i++) {
        const t = T0 + Math.round(i * V.loop * 1000 / 30) + 1;
        weak.push({ a: SCRIPT.artPoseAt(s, t), w: SCRIPT.weakSpotAt(s, t), where: `${view} ${size} t ${t - T0} ms` });
      }
    }
  }
  for (const seed of FUZZ_SEEDS) {
    const { recs, end } = fuzzRecords(boss, seed), s = scriptOf(boss, recs);
    for (let t = START; t < end; t += 200) take(s, t + 1, 'fuzz ' + seed);
  }
  return { out, weak };
}

// The samples grouped as the volumes are: 'size|key', the mega form's pooled over the sizes as
// '*|mega-...'; every key of keyDomain() gets a group, a key no sample reached SYNTHESIZED from the same
// key of the other form (its samples with mega set or cleared; parts null: the module's qaFrame places
// it). A sample whose key is outside the domain fails the run (ruling C10-N3). Answers
// { groups: Map, synthesized: [what was made from what] }.
export function groupsOf(boss, out) {
  const groups = new Map(), synthesized = [], domain = new Set(keyDomain());
  for (const sm of out) {
    if (!domain.has(sm.key)) throw new Error(`${boss}: poseAt named key ${sm.key} (${sm.src}), outside the key domain`);
    const g = sm.key.startsWith('mega-') ? '*|' + sm.key : sm.size + '|' + sm.key;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(sm);
  }
  for (const key of keyDomain()) {
    const g = key.startsWith('mega-') ? '*|' + key : null;
    for (const gk of g ? [g] : SIZES.map((z) => z + '|' + key)) {
      if (groups.has(gk)) continue;
      const other = key.startsWith('mega-') ? key.slice(5) : 'mega-' + key, mega = key.startsWith('mega-');
      const src = out.filter((sm) => sm.key === other && (mega || sm.size === gk.split('|')[0] || other.startsWith('mega-')));
      if (!src.length) throw new Error(`${boss} ${gk}: no sample of ${key} or ${other} to synthesize it from`);
      groups.set(gk, src.map((sm) => ({ a: Object.assign({}, sm.a, { mega, size: mega ? sm.a.size : gk.split('|')[0] }), key, size: mega ? sm.size : gk.split('|')[0], parts: null, src: 'synthesized from ' + other })));
      synthesized.push(`${boss} ${gk} (${src.length} frames of ${other})`);
    }
  }
  return { groups, synthesized };
}

// ---- the page ------------------------------------------------------------------------------------
// window.HS: draws one part of one pose in its own frame and keeps per-pixel solid counts; reads the
// module's own core for the weak-spot check. Sent as source text.
function pageLib(cfg) {
  const { SCALE, CW, ORG, WFW, WH, U } = cfg;
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = CW;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const PW = { x: (x01) => x01 * WFW, y: (y01) => y01 * WH, u: U };
  let acc = null;
  const HS = {};
  HS.begin = () => { acc = { body: null }; return true; };
  // one sample: every part drawn alone in its own frame; counts solid pixels per part; answers each
  // part's frame (qaFrame's, in frame fractions) and the near side the module drew with
  HS.addMany = (boss, list, parts) => list.map((a) => HS.add(boss, a, parts));
  HS.add = (boss, a, parts) => {
    const B = window.WB_BOSSES[boss], res = { frames: {}, near: null };
    for (const part of parts) {
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, CW, CW);
      g.setTransform(1 / SCALE, 0, 0, 1 / SCALE, ORG, ORG);
      const s = { game: true, pose: a, P: PW, qaPart: part };
      const r = a.mega ? B.drawMega(g, s) : B.draw(g, s);
      if (!r || !r.qa) throw new Error(boss + ' ' + part + ': the module drew no qa frame');
      res.frames[part] = { x01: r.qa.x / WFW, y01: r.qa.y / WH, rot: r.qa.rot, scale: r.qa.scale };
      res.near = r.V.near;
      const d = g.getImageData(0, 0, CW, CW).data;
      let c = acc[part];
      if (!c) c = acc[part] = new Uint16Array(CW * CW);
      for (let i = 0, j = 3; i < c.length; i++, j += 4) if (d[j] >= 128) c[i]++;
    }
    return res;
  };
  // the kept mask (solid in at least keep x n frames) as a bit string, and the fall-out: pixels solid
  // in some frame but under the keep
  HS.mask = (part, n, keep) => {
    const c = acc[part], need = Math.ceil(keep * n - 1e-9), bits = new Uint8Array(Math.ceil(CW * CW / 8));
    let kept = 0, ever = 0;
    if (c) for (let i = 0; i < c.length; i++) { if (c[i]) ever++; if (c[i] >= need && c[i] > 0) { bits[i >> 3] |= 1 << (i & 7); kept++; } }
    let bin = ''; for (let i = 0; i < bits.length; i++) bin += String.fromCharCode(bits[i]);
    return { b64: btoa(bin), kept, ever };
  };
  HS.core = (boss, a) => { const B = window.WB_BOSSES[boss], s = { game: true, pose: a, P: PW }, c = a.mega ? B.coreAtMega(s) : B.coreAt(s); return { x01: c.x / WFW, y01: c.y / WH, r01: c.r / WH }; };
  window.HS = HS;
  return true;
}

// ---- the circles -----------------------------------------------------------------------------------
// exact squared Euclidean distance to the nearest pixel outside the mask (Felzenszwalb-Huttenlocher)
function edt(mask, w, h) {
  const INF = 1e20, f = new Float64Array(Math.max(w, h)), d = new Float64Array(Math.max(w, h)), v = new Int32Array(Math.max(w, h)), z = new Float64Array(Math.max(w, h) + 1);
  const D = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) D[i] = mask[i] ? INF : 0;
  const pass = (n, get, set) => {
    for (let q = 0; q < n; q++) f[q] = get(q);
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let q = 0; q < n; q++) set(q, d[q]);
  };
  for (let x = 0; x < w; x++) pass(h, (y) => D[y * w + x], (y, val) => { D[y * w + x] = val; });
  for (let y = 0; y < h; y++) pass(w, (x) => D[y * w + x], (x, val) => { D[y * w + x] = val; });
  return D;
}
export function fitCircles(mask, w, h) {
  const D = edt(mask, w, h), R2 = (R_MIN + 0.5) * (R_MIN + 0.5);
  // the thick pixels: within R_MIN of a centre whose inscribed circle is at least R_MIN
  const core = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) core[i] = D[i] >= R2 ? 0 : 1;           // 0 = a centre (edt measures to the nearest 0)
  const DC = edt(core, w, h), thick = new Uint8Array(w * h);
  let total = 0, kept = 0;
  for (let i = 0; i < w * h; i++) { kept += mask[i]; if (mask[i] && DC[i] <= R_MIN * R_MIN) { thick[i] = 1; total++; } }
  if (!total) return { circles: [], cover: 1, total, kept };
  const cov = new Uint8Array(w * h), out = [];
  let covered = 0;
  while (out.length < MAX_CIRCLES * 3 && covered < COVER * total) {
    let best = -1, bd = 0;
    for (let i = 0; i < w * h; i++) if (mask[i] && !cov[i] && D[i] > bd) { bd = D[i]; best = i; }
    if (best < 0) break;
    const r = Math.sqrt(bd) - 0.5;
    if (r < R_MIN) break;
    const cx = best % w, cy = (best - cx) / w, R = Math.ceil(r);
    for (let y = Math.max(0, cy - R); y <= Math.min(h - 1, cy + R); y++) for (let x = Math.max(0, cx - R); x <= Math.min(w - 1, cx + R); x++) {
      const i = y * w + x;
      if (!cov[i] && (x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) { cov[i] = 1; if (thick[i]) covered++; }
    }
    out.push(Math.round((cx - ORG) * SCALE), Math.round((cy - ORG) * SCALE), Math.floor(r * SCALE));
  }
  return { circles: out, cover: covered / total, total, kept };
}
const unbits = (b64) => { const s = Buffer.from(b64, 'base64'), m = new Uint8Array(CW * CW); for (let i = 0; i < m.length; i++) m[i] = (s[i >> 3] >> (i & 7)) & 1; return m; };

// ---- the run -------------------------------------------------------------------------------------------
export async function generate({ log = () => {} } = {}) {
  const srv = await startServer(), cdp = await openChrome();
  const HIT = {}, info = { keys: {}, synthesized: [], frameErr: 0, weak: { n: 0, bad: [] }, fallout: [] };
  try {
    await artHarness(cdp, srv.port, { bosses: BOSS_IDS });
    await cdp.ev(`(${pageLib.toString()})(${JSON.stringify({ SCALE, CW, ORG, WFW: WB_FW, WH: WB_H, U })})`);
    for (const boss of BOSS_IDS) {
      const PARTS = SCRIPT.PARTS[boss];
      const { out, weak } = samples(boss);
      // the weak spot against the module's core
      for (const q of weak) {
        const c = await cdp.ev(`HS.core(${JSON.stringify(boss)}, ${JSON.stringify(q.a)})`);
        const grow = boss === 'cratermaw' ? (7.2 + 1.8 * Math.min(1, Math.max(0, q.a.vent || 0))) / 7.2 : 1;
        info.weak.n++;
        const dx = Math.abs(c.x01 - q.w.x01), dy = Math.abs(c.y01 - q.w.y01), dr = Math.abs(c.r01 * grow - q.w.r01);
        if (!(dx < 1e-9 && dy < 1e-9 && dr < 1e-9)) info.weak.bad.push(`${boss} ${q.where}: weakSpotAt (${q.w.x01}, ${q.w.y01}, ${q.w.r01}), the core (${c.x01}, ${c.y01}, ${c.r01 * grow})`);
      }
      const { groups, synthesized } = groupsOf(boss, out);
      info.synthesized.push(...synthesized);
      const table = { S: {}, M: {}, L: {} };
      for (const gk of [...groups.keys()].sort()) {
        const list = groups.get(gk), [zk, key] = gk.split('|');
        await cdp.ev('HS.begin()');
        const drawn = [];
        for (let i = 0; i < list.length; i += 16) drawn.push(...await cdp.ev(`HS.addMany(${JSON.stringify(boss)}, ${JSON.stringify(list.slice(i, i + 16).map((sm) => sm.a))}, ${JSON.stringify(PARTS)})`));
        for (const [i, sm] of list.entries()) {
          const r = drawn[i];
          const kDrawn = (sm.a.mega ? 'mega-' : '') + ((sm.a.burrow || 0) > 0 ? 'burrow' : sm.a.act || 'idle') + (r.near < 0 ? '-l' : '-r');
          if (kDrawn !== key) throw new Error(`${boss} ${gk} (${sm.src}): the module drew key ${kDrawn}`);
          if (sm.parts) for (const p of PARTS) for (const f of ['x01', 'y01', 'rot', 'scale']) info.frameErr = Math.max(info.frameErr, Math.abs(r.frames[p][f] - sm.parts[p][f]));
        }
        const vol = {};
        for (const p of PARTS) {
          const m = await cdp.ev(`HS.mask(${JSON.stringify(p)}, ${list.length}, ${KEEP})`);
          const fit = fitCircles(unbits(m.b64), CW, CW);
          vol[p] = fit.circles;
          info.fallout.push({ boss, group: gk, part: p, frames: list.length, kept: m.kept, ever: m.ever, thick: fit.total, circles: fit.circles.length / 3, cover: fit.cover });
        }
        for (const z of zk === '*' ? SIZES : [zk]) table[z][key] = vol;
        info.keys[boss + ' ' + gk] = list.length;
        log(`${boss} ${gk}: ${list.length} frames`);
      }
      HIT[boss] = table;
    }
    if (cdp.errors.length) throw new Error('page errors: ' + cdp.errors.slice(0, 3).join(' | '));
  } finally { cdp.close(); srv.stop(); }
  if (info.frameErr > 1e-9) throw new Error(`the module's part frames differ from poseAt's by ${info.frameErr}`);
  if (info.weak.bad.length) throw new Error(`weakSpotAt is not the module's core:\n  ${info.weak.bad.slice(0, 5).join('\n  ')}`);
  return { HIT, info };
}

export function render(HIT) {
  const lines = [
    '// GENERATED by tools/worldboss/hitshapes.mjs -- do not hand-edit',
    '//',
    '// The World Boss hit volumes (Plan C task C10): HIT[bossId][size][poseKey][part] is',
    '// a list of circles, cx, cy, r triples in whole world units in the part\'s own frame',
    '// (public/wb/boss-script.js poseAt().parts; public/wb/shot-state.js placeCircles',
    '// places them). Each is fitted to the pixels the game\'s boss module draws solid in',
    '// at least 80% of the key\'s frames. Regenerate with the tool, never by hand; the',
    '// tool\'s --check (test/wb_render.mjs block c10) fails the day this file is stale.',
    'export const HIT = {',
  ];
  for (const boss of Object.keys(HIT)) {
    lines.push(`  ${boss}: {`);
    for (const z of SIZES) {
      lines.push(`    ${z}: {`);
      for (const key of Object.keys(HIT[boss][z]).sort()) {
        lines.push(`      '${key}': {`);
        for (const [p, c] of Object.entries(HIT[boss][z][key])) lines.push(`        ${p}: [${c.join(', ')}],`);
        lines.push('      },');
      }
      lines.push('    },');
    }
    lines.push('  },');
  }
  lines.push('};', '');
  return lines.join('\n');
}

const main = async (argv) => {
  const check = argv.includes('--check'), report = argv.includes('--report');
  const { HIT, info } = await generate({ log: report ? (m) => console.log('  ' + m) : () => {} });
  const text = render(HIT), path = join(ROOT, OUT);
  if (report) {
    for (const f of info.fallout) console.log(`  ${f.boss} ${f.group} ${f.part}: ${f.frames} frames; px solid in some frame ${f.ever}, kept (80%) ${f.kept}, fall-out ${f.ever - f.kept} (${(100 * (f.ever - f.kept) / Math.max(1, f.ever)).toFixed(1)}%); thick ${f.thick}; ${f.circles} circles cover ${(100 * f.cover).toFixed(1)}% of the thick`);
    for (const s of info.synthesized) console.log('  synthesized: ' + s);
    console.log(`  weak spot: ${info.weak.n} checks; part frames within ${info.frameErr.toExponential(2)} of poseAt's`);
  }
  if (check) {
    const cur = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (cur !== text) { console.error(`hitshapes: ${OUT} is not what the tool writes (run node tools/worldboss/hitshapes.mjs)`); process.exit(1); }
    console.log(`hitshapes: ${OUT} is current`);
    return;
  }
  writeFileSync(path, text);
  console.log(`hitshapes: wrote ${OUT} (${Object.keys(HIT).join(', ')}; ${info.synthesized.length} keys synthesized)`);
};
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => { console.error('hitshapes: ' + (e && e.message || e)); process.exit(1); });
}
