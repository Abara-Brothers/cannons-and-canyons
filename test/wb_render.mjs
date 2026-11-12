// The World Boss art in a real page (spec 3.7, 6.1, 6.3, 6.13; Plan C). Block
// c8 (task C8) holds the game's arenas, ground, camera and edge markers to the
// owner-approved hand-off; the blocks later tasks add (C10, C12, C15) hold
// their art the same way, on the same harness.
//
// WHY c8 EXISTS. The owner approved the arenas, the camera and the edge
// markers in Plan P's private preview (gate G1, 2026-11-12), and the fight
// must show exactly what he approved. The game draws its own copy of the
// approved art (public/wb/art/arenas.js: the hand-off's bytes plus Plan C's
// marked edits) and carries its own ground (public/wb/arena-ground.js) and
// camera (public/wb/wb-camera.js, wb-markers.js). Any of those copies could
// drift from the approved one without anybody seeing it on a phone, so c8
// holds each to the frozen hand-off (test/fixtures/wb-approved/, the bytes
// handoff.json names): the art pixel for pixel, the ground column for column,
// the camera and the markers number for number. It also holds the art to the
// limits the spec sets (no holes, nothing in front of the tanks, the memory
// and bake budgets of 6.13, the comfort rule), and the edits to what they
// promise (a crater drawn where the game dug it, a tile with craters cut a
// few columns a frame and shown only once whole, the lanes where the art reads
// them, no bake during the merge or after the end).
//
// What this suite must never do: change or regenerate the frozen files (they
// are the oracle; a new hand-off is a new commit of them, by hand); reach any
// host but this machine (the harness launches Chrome with house rule 25's
// resolver flag); or wait without a deadline (every CDP call has one, and so
// does the whole run).
//
// The pure checks (the ground, the lanes, the camera and markers) run in node,
// the approved modules in a node:vm sandbox. The pixel checks run in headless
// Chrome through test/fixtures/wb-page.mjs's art harness (software raster, the
// same pixels for the same drawing on every run). A frame is compared only once
// it is settled (ruling P3-M1: drawn again until tileStats().waiting is 0).
// WB_RENDER_ONLY=c8 runs one block, and WB_RENDER_CASE=<words> only the cases
// whose names contain them (for a fault injection's quick run). Exit 3 = SKIP
// when Chrome is absent (the node checks have run by then; a failure among
// them still exits 1).
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHROME, ROOT, hasChrome, startServer, openChrome, artHarness, pixelDiff } from './fixtures/wb-page.mjs';
import { baseTerrain, laneX, inGap, groundY01 } from '../public/wb/arena-ground.js';
import * as CAM from '../public/wb/wb-camera.js';
import { chooseMarkers, layoutMarkers } from '../public/wb/wb-markers.js';
import { WB_W, WB_H, WB_FX, WB_FW, BOSS_X, LEVELS, BOSSES } from '../public/wb/wb-const.js';
import { TANK_HW } from '../public/game-core.js';

const RUN_MS = 900000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_render overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
const ONLY = (process.env.WB_RENDER_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
const CASE = process.env.WB_RENDER_CASE || '';
let failed = 0;
const t = async (name, fn) => {
  if (CASE && !name.includes(CASE)) return;
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const ARENA_IDS = ['lunar', 'geode', 'skyline', 'citadel', 'eclipse'];
const BOSS_OF = Object.fromEntries(Object.entries(BOSSES).map(([b, v]) => [v.arena, b]));
const x01Of = (x) => (x - WB_FX) / WB_FW;
// The 50 lanes as the game hands them to the art (o.lanes): left 1-25, then right 1-25.
const lanesOf = (id) => [-1, 1].flatMap((s) => Array.from({ length: 25 }, (_, i) => x01Of(laneX(id, s, i + 1))));
const VIEWS = [[874, 402], [750, 238], [667, 375]];
const CAMS = [0.5, -1.0, 2.0];

// Classic browser scripts run in one node:vm context with a bare window, as
// a page runs its script tags (Plan P's loadClassic): what one script puts on
// window the next one sees.
function classic(files, extra = {}) {
  const ctx = vm.createContext({});
  ctx.window = vm.runInContext('globalThis', ctx);
  for (const [k, v] of Object.entries(extra)) ctx[k] = v;
  for (const f of files) vm.runInContext(read(f), ctx, { filename: f });
  return ctx;
}

// ---- c8: the arenas, their ground, the camera and the markers (task C8) ------
if (want('c8')) {
  const APPROVED = 'test/fixtures/wb-approved/';
  const DATA = JSON.parse(read(APPROVED + 'wb-cam-data.json'));
  const ART = classic(['public/wb/art/wb-geom.js', 'public/wb/art/arenas.js']);
  const AP = classic([APPROVED + 'wb-geom.js', APPROVED + 'wb-camera.js'], { WB_CAM_DATA: DATA });

  await t('c8 the art\'s ground is arena-ground\'s ground', () => {
    for (const id of ARENA_IDS) {
      const A = ART.WB_ARENAS[id], T = baseTerrain(id).terrain;
      let bad = null, gaps = 0;
      for (let x = 0; x <= WB_W && !bad; x++) {
        const g = A.ground(x01Of(x)), gap = inGap(id, x);
        if (gap !== g > 1) bad = `column ${x}: arena-ground ${gap ? 'has' : 'has no'} gap, the art's ground is ${g}`;
        else if (gap) gaps++;
        else if (Math.abs(T[x] - Math.round(g * WB_H)) > 0.5) bad = `column ${x}: arena-ground ${T[x]}, the art ${Math.round(g * WB_H)}`;
      }
      assert.equal(bad, null, `${id}: ${bad}`);
      if (id === 'skyline') assert.ok(gaps > 0, 'skyline: no gap column was compared');
    }
  });

  await t('c8 every lane stands on level ground', () => {
    for (const id of ARENA_IDS) {
      const T = baseTerrain(id).terrain;
      for (const side of [-1, 1]) for (let lane = 1; lane <= 25; lane++) {
        const x = laneX(id, side, lane);
        let lo = Infinity, hi = -Infinity;
        for (let c = x - TANK_HW; c <= x + TANK_HW; c++) {
          assert.ok(!inGap(id, c), `${id} ${side < 0 ? 'left' : 'right'} lane ${lane}: column ${c} is in a gap`);
          lo = Math.min(lo, T[c]); hi = Math.max(hi, T[c]);
        }
        assert.ok(hi - lo <= 0.025 * WB_H, `${id} ${side < 0 ? 'left' : 'right'} lane ${lane} at ${x}: the ground under the hull spans ${hi - lo} units (at most 138)`);
      }
    }
  });

  await t('c8 the game\'s camera is the approved camera', () => {
    const AC = AP.WB_CAMERA, AG = AP.WB_GEOM;
    // the zoom floors are the approved data, in the game and in the art
    assert.equal(CAM.Z_MIN, DATA.zMin, 'wb-camera.js Z_MIN is not wb-cam-data.json zMin');
    assert.equal(CAM.Z_FIGHT_MIN, DATA.zFightMin, 'wb-camera.js Z_FIGHT_MIN is not wb-cam-data.json zFightMin');
    assert.equal(ART.WB_ARENA_CAM.Z_MIN, DATA.zMin, 'the art\'s WB_ARENA_CAM.Z_MIN is not wb-cam-data.json zMin');
    assert.equal(typeof CAM.bossFraming, 'function', 'wb-camera.js exports no bossFraming');
    const HUD = (vw, vh) => [{ l: 0, t: 0, r: 0.28 * vw, b: 34 }, { l: 0.72 * vw, t: 0, r: vw, b: 34 }, { l: vw - 84, t: vh - 84, r: vw - 8, b: vh - 8 }];
    let frames = 0, trips = 0, marks = 0, fr = 0;
    for (const id of ARENA_IDS) {
      const boss = BOSS_OF[id], lv = BOSSES[boss].level, gy = (x) => groundY01(id, x01Of(x)) * WB_H;
      for (const [vw, vh] of [[750, 238], [874, 402]]) {
        const F = AG.fitFrame(vw, vh), vw01 = vw / F.fw, vh01 = vh / F.fh, zb = CAM.zBase(vw, vh);
        const key = vh < 300 ? '518x238' : '874x402';
        // the boss framing the trips go to: the boss's ground point in the frame's middle
        const bf = AC.bossFraming({ anchor: { x01: 0.5, y01: groundY01(id, 0.5) }, bounds: { top: 9, l: 5, r: 4 }, fw: F.fw, fh: F.fh, U: F.U, vw, vh, zBase: 1 });
        for (const side of [-1, 1]) for (let lane = 1; lane <= 25; lane++) {
          const x = laneX(id, side, lane), where = `${id} ${vw}x${vh} ${side < 0 ? 'left' : 'right'} lane ${lane}`;
          for (const p of ['p1', 'p2', 'p3', 'mega']) for (const size of p === 'mega' ? ['-'] : ['S', 'M', 'L']) {
            const reach = p === 'mega' ? DATA.reach[boss].mega : DATA.reach[boss][p][size], zr = p === 'mega' ? DATA.megaZoom[boss][key] : 1;
            const a = AC.frame({ tankX: x, reach, vw01, vh01, z: zr });
            const g = CAM.framing({ tankX: x, side, reach, viewW: vw, viewH: vh, z: zr * zb });
            const at = `${where} ${p}${size}`;
            assert.ok(Math.abs(g.cx - (WB_FX + a.x * WB_FW)) <= 1, `${at}: framing cx ${g.cx}, approved ${WB_FX + a.x * WB_FW}`);
            assert.ok(Math.abs(g.cy - a.y * WB_H) <= 1, `${at}: framing cy ${g.cy}, approved ${a.y * WB_H}`);
            assert.ok(Math.abs(g.z / zb - a.z) <= 1e-9, `${at}: framing zoom ${g.z / zb}, approved ${a.z}`);
            assert.equal(g.fits, a.fits, `${at}: fits`);
            frames++;
            if (size !== 'M' && size !== '-') continue;
            // the trips to the boss framing and back
            const gc = { cx: g.cx, cy: g.cy, z: g.z, vw, vh }, ac = { x: (g.cx - WB_FX) / WB_FW, y: g.cy / WB_H, z: g.z / zb };
            const bc = { cx: WB_FX + bf.x * WB_FW, cy: bf.y * WB_H, z: bf.z * zb, vw, vh };
            for (const reduced of [false, true]) {
              const ta = AC.trip({ from: ac, to: bf, vw01, reduced, back: false }), tg = CAM.bossTrip(gc, bc, reduced, false);
              assert.deepEqual([tg.kind, tg.ms], [ta.kind, Math.round(ta.dur * 1000)], `${at}: the trip to the boss`);
              const tb = AC.trip({ from: bf, to: ac, vw01, reduced, back: true }), tgb = CAM.bossTrip(bc, gc, reduced, true);
              assert.deepEqual([tgb.kind, tgb.ms], [tb.kind, Math.round(tb.dur * 1000)], `${at}: the trip back`);
              trips += 2;
            }
            // the edge markers, from the same camera
            const U = F.U * ac.z, ph = p === 'mega' ? 3 : +p[1];
            const you = { x, y: gy(x), covered: lane % 7 === 0 };
            const wk = { x: BOSS_X + 600 * (ph - 2), y: 0.4 * WB_H };
            const squad = [[-side, lane, 'ACE'], [side, Math.min(25, lane + 6), 'BOLT-7'], [side, Math.max(1, lane - 9), 'K9']]
              .map(([s, l, name]) => ({ x: laneX(id, s, l), y: gy(laneX(id, s, l)), name }));
            // (none past the world's ends: a minion on the view's very edge is in view for one rounding and out for the other)
            const minions = [BOSS_X - 9000, BOSS_X - 4000, BOSS_X + 3000, BOSS_X + 11000, 3000, 46000, x + 2500, x - 2500, x + 7000]
              .filter((mx) => mx >= 360 && mx <= WB_W - 360)
              .map((mx, i) => ({ x: mx, y: gy(mx) - 700, color: i % 2 ? '#9ad0ff' : '#ffb36b' }));
            const gm = layoutMarkers(chooseMarkers({
              you, boss: { x: BOSS_X, y: 0.45 * WB_H, weakX: wk.x, weakY: wk.y, exposed: ph === 3, lv, mega: p === 'mega' },
              squad, minions, cam: gc, view: { w: vw, h: vh },
            }), { viewW: vw, viewH: vh, U, hud: HUD(vw, vh) });
            const am = AC.markers({
              vw, vh, fw: F.fw, fh: F.fh, U, cam: ac, phase: 'fight', reduced: false, hud: HUD(vw, vh),
              you: { x01: x01Of(you.x), y01: you.y / WB_H, covered: you.covered },
              boss: { x01: x01Of(wk.x), y01: wk.y / WB_H, color: p === 'mega' ? '#c9a6ff' : LEVELS[lv].color, open: ph === 3 },
              minions: minions.map((m) => ({ x01: x01Of(m.x), y01: m.y / WB_H, color: m.color })),
              squad: squad.map((s) => ({ x01: x01Of(s.x), y01: s.y / WB_H, name: s.name })),
            });
            const gk = gm.map((m) => m.kind + (m.label ? ':' + m.label : '')).join(' '), ak = am.map((m) => m.kind + (m.label ? ':' + m.label : '')).join(' ');
            assert.equal(gk, ak, `${at}: the game shows the markers [${gk}], the approved camera [${ak}]`);
            gm.forEach((m, i) => {
              const o = am[i];
              assert.ok(Math.abs(m.x - o.x) <= 0.5 && Math.abs(m.y - o.y) <= 0.5, `${at}: the ${m.kind} marker at (${m.x}, ${m.y}), approved (${o.x}, ${o.y})`);
              assert.ok(Math.abs(m.size - o.size) <= 0.5 && Math.abs(m.ang - o.ang) <= 0.02, `${at}: the ${m.kind} marker's size or direction`);
              assert.equal(m.color, o.color, `${at}: the ${m.kind} marker's colour`);
              marks++;
            });
          }
        }
        // none during the merge, the replay, the finale and the escape, in both
        for (const phase of ['merge', 'replay', 'finale', 'escape'])
          assert.equal(AC.markers({ vw, vh, fw: F.fw, fh: F.fh, U: F.U, cam: { x: -1, y: 0.5, z: 1 }, phase, you: { x01: 2, y01: 0.6 } }).length, 0, `approved markers during ${phase}`);
        assert.equal(chooseMarkers({ you: { x: 48000, y: 3000 }, cam: { cx: 6000, cy: 2760, z: zb, vw, vh }, view: { w: vw, h: vh }, suppressed: true }).length, 0, 'game markers while suppressed');
        // the boss framings: the hand-off's rule, the same answers for the same arguments
        for (const anchor of [{ x01: 0.5, y01: groundY01(id, 0.5) }, { x01: 0.3, y01: 0.62 }, { x01: 0.5, y01: 0.9 }])
          for (const top of [2, 6, 10, 14, 18, 26]) for (const [l, r] of [[2, 2], [5, 3], [9, 9], [14, 12], [22, 20]])
            for (const zBase of [1, 0.8]) for (const zMin of [undefined, 0.5]) for (const bottom of [undefined, 0.9]) {
              const o = { anchor, bounds: { top, l, r }, fw: F.fw, fh: F.fh, U: F.U, vw, vh, zBase, zMin, bottom };
              assert.deepEqual({ ...CAM.bossFraming(o) }, { ...AC.bossFraming(o) }, `${id} ${vw}x${vh} bossFraming ${JSON.stringify(o)}`);
              fr++;
            }
      }
    }
    assert.ok(frames === 5000 && trips === 8000 && marks >= 5000 && fr === 7200, `the cases: ${frames} framings, ${trips} trips, ${marks} markers, ${fr} boss framings`);
  });
}

// ---- The pixel checks ---------------------------------------------------------
if (!hasChrome()) {
  clearTimeout(watchdog);
  console.log(`SKIP  wb_render pixel checks -- no Chrome at ${CHROME}`);
  process.exit(failed ? 1 : 3);
}

// The page's own helpers, installed once per page as window.C8 (this function
// is sent as its source text and run in the page). draw() is one frame the way
// the fight draws it (Plan P's RIG.arenaDraw): the approved frame fitted in
// the view, o.view centred on it, the camera pre-clamped for the view (ruling
// P3-M3), draw then drawFront. 'game' draws with the game's copy of the art
// (this window), 'appr' with the frozen hand-off (the APPROVED iframe). Every
// canvas the helpers use is made here, before any spy is installed.
function pageLib(lanes) {
  const SIDES = { game: window, appr: window.APPROVED };
  const CV = { game: document.createElement('canvas'), appr: window.APPROVED.document.createElement('canvas') };
  const LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const v = i / 255; LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  const PLAY = (A) => A.planeInfo[A.planeInfo.length - 1].index;
  const L = { lanes, WORLD: null, CV };
  L.load = async () => { L.WORLD = await import('/wb/wb-world.js'); return true; };
  L.draw = function (side, id, vw, vh, dpr, t, o, cam, opt) {
    opt = opt || {};
    const win = SIDES[side], cv = CV[side], A = win.WB_ARENAS[id];
    const W = Math.round(vw * dpr), H = Math.round(vh * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.reset(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (opt.bg) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = opt.bg; g.fillRect(0, 0, W, H); g.restore(); }
    const F = win.WB_GEOM.fitFrame(vw, vh), oo = Object.assign({}, o || {});
    oo.view = { l: -F.ox, t: -F.oy, r: vw - F.ox, b: vh - F.oy };
    const c = cam ? win.WB_ARENA_CAM.clamp(cam, vw / F.fw, vh / F.fh) : null;
    if (c) oo.cam = c;
    g.save(); g.translate(F.ox, F.oy);
    try { A.draw(g, F.fw, F.fh, t, oo); if (opt.front !== false && A.drawFront) A.drawFront(g, F.fw, F.fh, t, oo); } finally { g.restore(); }
    return { F, c, g, oo, A };
  };
  L.settle = function (side, id, vw, vh, dpr, t, o, cam, opt) {
    const A = SIDES[side].WB_ARENAS[id];
    let n = 0, r;
    do { r = L.draw(side, id, vw, vh, dpr, t, o, cam, opt); n++; } while (A.tileStats().waiting > 0 && n < 60);
    if (A.tileStats().waiting > 0) throw new Error(`${side} ${id} ${vw}x${vh} never settled (${A.tileStats().waiting} tiles waiting)`);
    return r;
  };
  const data = (side) => { const cv = CV[side]; return cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; };
  L.hash = (side) => {
    const d = data(side);
    let h = 0x811c9dc5;
    for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
  };
  L.diff = () => {
    const p = data('game'), q = data('appr'), w = CV.game.width;
    let count = 0, maxDelta = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity;
    for (let i = 0; i < p.length; i += 4) {
      let px = 0;
      for (let k = 0; k < 4; k++) { const d = Math.abs(p[i + k] - q[i + k]); if (d) { px = 1; if (d > maxDelta) maxDelta = d; } }
      if (px) { count++; const x = (i / 4) % w, y = Math.floor(i / 4 / w); if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; }
    }
    return { count, maxDelta, x0, x1, y0, of: p.length / 4 };
  };
  L.holes = (side) => { const d = data(side); let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== 255) n++; return n; };
  L.whites = (side) => { const d = data(side); let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255) n++; return n; };
  L.lum = (side) => {
    const d = data(side); let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * LUT[d[i]] + 0.7152 * LUT[d[i + 1]] + 0.0722 * LUT[d[i + 2]];
    return s / (d.length / 4);
  };
  // a play-plane point on screen (css px) under the clamped camera c
  L.toView = (F, c, x01, y01) => ({ X: F.ox + F.fw / 2 + (x01 - c.x) * F.fw * c.z, Y: F.oy + F.fh / 2 + (y01 - c.y) * F.fh * c.z });
  L.world = (id, craters) => {
    const W = L.WORLD.createWorld(id);
    for (const x of craters || []) L.WORLD.applyCrater(W, [x, W.h[x], 420, 'crater']);
    return W;
  };
  L.gameO = (id, W, extra) => Object.assign({ phase: 1, game: true, lanes: L.lanes[id], surface: L.WORLD.toSurface(W) }, extra || {});

  // c8 the arenas are the hand-off's arenas: one view, one camera, one arena, every phase, form and time
  L.handoff = (id, vw, vh, dpr, camX) => {
    const bad = [], cam = { x: camX, y: 0.5, z: 1 };
    let n = 0;
    for (const ph of [1, 2, 3]) for (const mega of [false, true]) for (const t of [0, 61.3, 300.5]) {
      const o = mega ? { phase: ph, mega: true, fusion: 7 } : { phase: ph };
      L.settle('game', id, vw, vh, dpr, t, o, cam); const a = L.hash('game');
      L.settle('appr', id, vw, vh, dpr, t, o, cam); const b = L.hash('appr');
      n++;
      if (a !== b) { const d = L.diff(); bad.push({ ph, mega, t, game: a, approved: b, px: d.count, maxDelta: d.maxDelta }); }
    }
    return { n, bad };
  };
  // c8 the game's inputs keep the approved look: the game's frame (its lanes and its untouched heightmap) and
  // the hand-off's, left on the two canvases for the harness's pixelDiff
  L.inputs = (id, vw, vh, dpr, camX, ph) => {
    const cam = { x: camX, y: 0.5, z: 1 };
    L.settle('game', id, vw, vh, dpr, 61.3, L.gameO(id, L.world(id), { phase: ph }), cam);
    L.settle('appr', id, vw, vh, dpr, 61.3, { phase: ph }, cam);
    return true;
  };
  // c8 a crater comes from o.surface. The play plane alone (o.qaPlanes), settled, before and after the dig at
  // column x. A dug column shows the bowl's far wall from the untouched surface down to the dug one (the
  // approved crater's look), so the dug surface is read where the art itself marks it: the fresh scorch crust
  // of an o.craters crater (age 2 s: the crust, no embers) is laid along the surface the art draws, and drawn
  // over the frame only, so in the extensions the cut is read from the column's change instead.
  L.crater = (id, x, camX, dpr) => {
    const vw = 874, vh = 402, t = 61.3, cam = { x: camX, y: 0.5, z: 1 }, A = window.WB_ARENAS[id], qa = [PLAY(A)];
    const W = L.world(id), x01 = (x - 18900) / 12000, before = W.h[x], cv = CV.game;
    const shot = (S, craters) => {
      const o = { phase: 1, game: true, lanes: L.lanes[id], surface: S, craters };
      L.settle('game', id, vw, vh, dpr, t, o, cam);
      const r = L.draw('game', id, vw, vh, dpr, t, Object.assign({ qaPlanes: qa }, o), cam, { front: false });
      return { r, d: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data.slice() };
    };
    const U = shot(L.WORLD.toSurface(W));
    L.WORLD.applyCrater(W, [x, before, 420, 'crater']);
    const S = L.WORLD.toSurface(W), D = shot(S), Cr = shot(S, [{ x01, r01: 0.035, age: 2 }]);
    const { F, c } = D.r, cw = cv.width, ch = cv.height;
    const X = Math.floor(L.toView(F, c, x01, 0).X * dpr), at = (d, row, col) => (row * cw + col) * 4;
    const same = (p, q, i) => p[i] === q[i] && p[i + 1] === q[i + 1] && p[i + 2] === q[i + 2] && p[i + 3] === q[i + 3];
    let firstCut = -1, crust = -1, c0 = Infinity, c1 = -Infinity;
    for (let y = 0; y < ch && (firstCut < 0 || crust < 0); y++) {
      if (firstCut < 0 && !same(U.d, D.d, at(null, y, X))) firstCut = y;
      if (crust < 0 && !same(D.d, Cr.d, at(null, y, X))) crust = y;
    }
    for (let i = 0; i < U.d.length; i += 4) if (!same(U.d, D.d, i)) { const col = (i / 4) % cw; if (col < c0) c0 = col; if (col > c1) c1 = col; }
    const Y = (h) => L.toView(F, c, x01, h / 5520).Y * dpr, Xs = (xx) => L.toView(F, c, (xx - 18900) / 12000, 0).X * dpr;
    return { before, after: W.h[x], dpr, inFrame: x01 >= 0 && x01 <= 1, sY: Y(before), nY: Y(W.h[x]), firstCut: firstCut + 0.5, crust: crust + 0.5,
      cols: [c0, c1], span: [Xs(x - 630), Xs(x + 630)] };
  };
  // c8 o.lanes replaces the demo slots (the Eclipse soil keeps its ferns off every lane the game passes)
  L.lanesCheck = (extra) => {
    const A = window.WB_ARENAS.eclipse, cam = { x: 0.5, y: 0.5, z: 1 }, W = L.world('eclipse'), ls = L.lanes.eclipse.concat(extra);
    L.settle('game', 'eclipse', 874, 402, 1, 61.3, { phase: 1, game: true, lanes: ls, surface: L.WORLD.toSurface(W) }, cam);
    L.settle('appr', 'eclipse', 874, 402, 1, 61.3, { phase: 1 }, cam);
    const d = L.diff();
    let top = Infinity;
    for (let X = 0; X < 874; X++) top = Math.min(top, A.ground((X + 0.5) / 874) * 402);
    return { held: Array.isArray(A.lanes) ? A.lanes.slice() : A.lanes, diff: d, top };
  };
  // c8 no holes anywhere: one unsettled draw per camera (an unbaked tile must show its fallback, never a hole)
  L.holesSweep = (id, vw, vh, z, W) => {
    const F = window.WB_GEOM.fitFrame(vw, vh), step = vw / F.fw / z / 2, bad = [];
    let n = 0;
    for (let x = window.WB_GEOM.X01_MIN; x <= window.WB_GEOM.X01_MAX + step; x += step) {
      for (const ph of [1, 3]) {
        L.draw('game', id, vw, vh, 1, 61.3, L.gameO(id, W, { phase: ph }), { x, y: 0.5, z });
        const k = L.holes('game'); n++;
        if (k) bad.push({ x: +x.toFixed(4), z, ph, holes: k });
      }
    }
    return { n, bad };
  };
  L.holesPan = (id, vw, vh, speed, W) => {
    const bad = [];
    let n = 0;
    for (let x = window.WB_GEOM.X01_MIN, f = 0; x <= window.WB_GEOM.X01_MAX; x += speed / 60 / 12000, f++) {
      L.draw('game', id, vw, vh, 1, 61.3 + f / 60, L.gameO(id, W), { x, y: 0.5, z: 1 });
      const k = L.holes('game'); n++;
      if (k) bad.push({ x: +x.toFixed(4), holes: k });
    }
    return { n, bad };
  };
  L.holesUpDown = (id, vw, vh, W) => {
    const bad = [];
    for (const x of [0.5, -1.0, 2.0]) for (const y of [0.5 - 1.5, 50]) {
      const r = L.settle('game', id, vw, vh, 1, 61.3, L.gameO(id, W), { x, y, z: 1 });
      const k = L.holes('game');
      if (k) bad.push({ x, y: r.c.y, holes: k });
      if (y > 1 && !(r.c.y > 0.5)) bad.push({ x, y: r.c.y, why: 'the lowest camera is not below the frame' });
      if (y > 1) { const b = L.bedrockRow(id); if (b < 0.9) bad.push({ x, y: r.c.y, why: `the bottom row is ${(b * 100).toFixed(0)}% bedrock` }); }
    }
    return bad;
  };
  // the share of the view's bottom row painted in one of the arena's three bedrock colours
  L.bedrockRow = (id) => {
    const q = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = window.WB_ARENA_QA.ext(id).bedrock.map((c) => { q.clearRect(0, 0, 1, 1); q.fillStyle = c; q.fillRect(0, 0, 1, 1); return Array.from(q.getImageData(0, 0, 1, 1).data.slice(0, 3)).join(); });
    const cv = CV.game, d = cv.getContext('2d').getImageData(0, cv.height - 1, cv.width, 1).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (rgb.includes(d[i] + ',' + d[i + 1] + ',' + d[i + 2])) n++;
    return n / cv.width;
  };
  // c8 nothing in front of the tanks: a magenta band from 3 U above the ground to the ground, then drawFront
  L.front = (id, ph, camX) => {
    const vw = 874, vh = 402, dpr = 1, t = 61.3, A = window.WB_ARENAS[id];
    const o = ph === 'mega' ? { phase: 3, mega: true, fusion: 7 } : { phase: ph };
    if (id === 'eclipse' && (ph === 3 || ph === 'mega')) o.dark = 1;
    const r = L.settle('game', id, vw, vh, dpr, t, o, { x: camX, y: 0.5, z: 1 }, { front: false });
    const { F, c, g, oo } = r, U = F.U * c.z, cv = CV.game;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#ff00ff';
    for (let X = 0; X < vw; X++) {
      const x01 = c.x + (X + 0.5 - F.ox - F.fw / 2) / (F.fw * c.z), y01 = A.ground(x01);
      if (!(y01 <= 1)) continue;
      const Y = F.oy + F.fh / 2 + (y01 - c.y) * F.fh * c.z;
      g.fillRect(X, Math.round(Y - 3 * U), 1, Math.round(3 * U));
    }
    g.restore();
    const before = g.getImageData(0, 0, cv.width, cv.height).data;
    g.save(); g.translate(F.ox, F.oy);
    try { A.drawFront(g, F.fw, F.fh, t, oo); } finally { g.restore(); }
    const after = g.getImageData(0, 0, cv.width, cv.height).data;
    let band = 0, changed = 0;
    for (let i = 0; i < before.length; i += 4) {
      if (!(before[i] === 255 && before[i + 1] === 0 && before[i + 2] === 255)) continue;
      band++;
      if (after[i] !== 255 || after[i + 1] !== 0 || after[i + 2] !== 255 || after[i + 3] !== before[i + 3]) changed++;
    }
    return { band, changed };
  };
  // c8 memory follows the view: a pan across the whole world, one draw a frame at 60 fps, the arena's own
  // bake timer (its only performance.now calls, two a bake or a cut step) read through a wrapper for the length
  // of a chunk. A frame's work is its bakes and cut steps (tileStats baked + cuts), one at most. Each place is
  // drawn at the moment the first pan reached it (t from the camera's x), so the pan back draws the first pan's
  // frames in reverse: the approved art makes a shared glow sprite the first time a light of a new colour shows
  // (Skyline's searchlights first show at 33.9 s, the hand-off's exactly as the game's), and the spy is there
  // for what panning makes, while cacheBytes still counts the sprites
  const PAN = {};
  L.panBegin = (id, vw, vh, dpr, dir) => {
    const A = window.WB_ARENAS[id];
    A.release();
    const F = window.WB_GEOM.fitFrame(vw, vh), half = vw / F.fw / 2;
    Object.assign(PAN, { id, vw, vh, dpr, W: L.world(id, [24900, 6000, 43800]), x0: window.WB_GEOM.X01_MIN + half, x1: window.WB_GEOM.X01_MAX - half,
      frames: 0, maxBaked: 0, bakes: [], odd: 0, canvases: 0, sawWaiting: 0 });
    PAN.x = dir > 0 ? PAN.x0 : PAN.x1; PAN.dir = dir;
    return true;
  };
  L.panTurn = () => { PAN.x -= PAN.dir * PAN.dx; PAN.dir = -PAN.dir; return true; };
  L.panRun = (maxFrames, speed, extra, spy) => {
    const A = window.WB_ARENAS[PAN.id], perf = window.performance, real = perf.now.bind(perf), calls = [];
    const mk = document.createElement;
    perf.now = () => { const v = real(); calls.push(v); return v; };
    if (spy) document.createElement = function (tag, o) { if (String(tag).toLowerCase() === 'canvas') PAN.canvases++; return mk.call(document, tag, o); };
    try {
      for (let n = 0; n < maxFrames; n++) {
        if (PAN.dir > 0 ? PAN.x > PAN.x1 : PAN.x < PAN.x0) return { done: true };
        const s0 = A.tileStats(), b0 = s0.baked + s0.cuts, c0 = calls.length;
        PAN.dx = speed / 60 / 12000;
        L.draw('game', PAN.id, PAN.vw, PAN.vh, PAN.dpr, (PAN.x - PAN.x0) / PAN.dx / 60, L.gameO(PAN.id, PAN.W, extra), { x: PAN.x, y: 0.5, z: 1 });
        const st = A.tileStats(), db = st.baked + st.cuts - b0, dc = calls.length - c0;
        if (st.waiting > 0) PAN.sawWaiting++;
        if (db > PAN.maxBaked) PAN.maxBaked = db;
        if (db === 1 && dc === 2) PAN.bakes.push([calls[c0 + 1] - calls[c0], st.cuts > s0.cuts ? 'cut' : 'bake', PAN.frames]); else if (db || dc) PAN.odd++;
        PAN.frames++; PAN.x += PAN.dir * PAN.dx;
      }
      return { done: false };
    } finally { delete perf.now; if (spy) document.createElement = mk; }
  };
  L.panState = () => {
    const A = window.WB_ARENAS[PAN.id], s = PAN.bakes.slice().sort((p, q) => p[0] - q[0]), b = s.map((r) => r[0]);
    return { frames: PAN.frames, baked: A.tileStats().baked, cuts: A.tileStats().cuts, maxBaked: PAN.maxBaked, bakes: b.length, p95: b.length ? b[Math.min(b.length - 1, Math.floor(b.length * 0.95))] : 0,
      max: b.length ? b[b.length - 1] : 0, worst: s.slice(-3).reverse().map((r) => `${r[1]} ${r[0].toFixed(1)} ms (frame ${r[2]})`).join(', '), odd: PAN.odd, canvases: PAN.canvases, waiting: PAN.sawWaiting, bytes: A.cacheBytes(), span: PAN.x1 - PAN.x0 };
  };
  // c8 reactions answer in the extensions
  L.react = (id) => {
    const A = window.WB_ARENAS[id], cam = { x: -1.0, y: 0.5, z: 1 };
    const o = { phase: 1, events: [{ kind: 'impact', x01: -1.0, y01: A.ground(-1.0), at: 10, power: 1 }] };
    const R = A.reactionsAt(11, o) || [];
    L.settle('game', id, 874, 402, 1, 11, o, cam); const a = L.hash('game');
    L.settle('game', id, 874, 402, 1, 11, { phase: 1 }, cam); const b = L.hash('game');
    return { anchored: R.filter((q) => q.kind === 'impact').map((q) => q.x01), drawn: a !== b };
  };
  // c8 comfort: the fight's clock 0..600 s, the phase by the clock (phase 2 from 200 s, 3 from 400 s)
  const oAt = (c) => { const ph = c < 200 ? 1 : c < 400 ? 2 : 3; return { phase: ph, phaseAt: ph === 1 ? -Infinity : ph === 2 ? 200 : 400, clock: c }; };
  L.whiteSweep = (id) => {
    const bad = [];
    for (let c = 0; c <= 600; c += 2) {
      L.settle('game', id, 750, 238, 1, c, oAt(c), { x: 0.5, y: 0.5, z: 1 });
      const n = L.whites('game'); if (n) bad.push({ clock: c, px: n });
    }
    return bad;
  };
  // A WCAG-style flash count over the whole frame: a transition is a swing of at least 0.1 in relative
  // luminance from the last extreme while the darker side is below 0.8, and a flash onset a transition
  // upward; the worst count in any 1 s.
  L.flashWindow = (id, c0, mega) => {
    const lum = [];
    L.settle('game', id, 750, 238, 1, c0, Object.assign(oAt(c0), mega ? { mega: true, fusion: 7 } : {}), { x: 0.5, y: 0.5, z: 1 });
    for (let f = 0; f <= 120; f++) {
      const c = c0 + f / 30;
      L.draw('game', id, 750, 238, 1, c, Object.assign(oAt(c), mega ? { mega: true, fusion: 7 + f / 30 } : {}), { x: 0.5, y: 0.5, z: 1 });
      lum.push(L.lum('game'));
    }
    const on = [];
    let dir = 0, ext = lum[0], lo = lum[0], hi = lum[0];
    lum.forEach((v, f) => {
      if (dir === 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); if (hi - lo >= 0.1 && lo < 0.8) { dir = v >= hi ? 1 : -1; ext = v; if (dir > 0) on.push(f / 30); } }
      else if (dir > 0) { if (v > ext) ext = v; else if (ext - v >= 0.1 && v < 0.8) { dir = -1; ext = v; } }
      else if (v < ext) ext = v; else if (v - ext >= 0.1 && ext < 0.8) { dir = 1; ext = v; on.push(f / 30); }
    });
    let worst = 0;
    for (let i = 0; i < on.length; i++) { let n = 0; for (let j = i; j < on.length && on[j] - on[i] < 1; j++) n++; worst = Math.max(worst, n); }
    return { onsets: on.length, worst, span: [Math.min(...lum), Math.max(...lum)] };
  };
  // c8 the same t and o give the same pixels
  // The page's first frame of an arena is drawn once first: the approved art makes a few shared glow sprites
  // during it (Skyline's first frame differs from its second in 64 px, the hand-off's exactly as the game's),
  // and release() keeps those sprites, so every later frame, released or not, is the same for the same t and o.
  L.purity = (id) => {
    const A = window.WB_ARENAS[id], t = 61.3, o = { phase: 2 }, out = {};
    L.settle('game', id, 874, 402, 2, t, o, { x: 0.5, y: 0.5, z: 1 });
    for (const x of [0.5, -1.0]) {
      const cam = { x, y: 0.5, z: 1 };
      L.settle('game', id, 874, 402, 2, t, o, cam); const h1 = L.hash('game');
      L.draw('game', id, 874, 402, 2, t, o, cam); const h2 = L.hash('game');
      A.release(); L.settle('game', id, 874, 402, 2, t, o, cam); const h3 = L.hash('game');
      out['plain ' + x] = [h1, h2, h3];
    }
    // the same craters dug one by one between frames, or all at once before a fresh cache's first frame
    const DIGS = [6900, 24900, 7400, 43000, 25100];
    A.release();
    const W1 = L.world(id), inc = {};
    L.settle('game', id, 874, 402, 2, t, L.gameO(id, W1, o), { x: -1.0, y: 0.5, z: 1 });
    for (const x of DIGS) {
      L.WORLD.applyCrater(W1, [x, W1.h[x], 420, 'crater']);
      L.settle('game', id, 874, 402, 2, t, L.gameO(id, W1, o), { x: x < 18900 ? -1.0 : x > 30900 ? 2.0 : 0.5, y: 0.5, z: 1 });
    }
    // and one dug again where a tile is being cut (its bake and its first cut step drawn), which starts it again
    const camL = { x: -1.0, y: 0.5, z: 1 };
    L.WORLD.applyCrater(W1, [7000, W1.h[7000], 420, 'crater']);
    const cuts0 = A.tileStats().cuts;
    L.draw('game', id, 874, 402, 2, t, L.gameO(id, W1, o), camL); L.draw('game', id, 874, 402, 2, t, L.gameO(id, W1, o), camL);
    out.midCut = [A.tileStats().cuts - cuts0, A.tileStats().waiting];
    L.WORLD.applyCrater(W1, [7000, W1.h[7000], 420, 'crater']);
    L.settle('game', id, 874, 402, 2, t, L.gameO(id, W1, o), camL);
    for (const x of [-1.0, 0.5, 2.0]) { L.settle('game', id, 874, 402, 2, t, L.gameO(id, W1, o), { x, y: 0.5, z: 1 }); inc[x] = L.hash('game'); }
    A.release();
    const W2 = L.world(id);
    for (const x of DIGS.concat([7000, 7000])) L.WORLD.applyCrater(W2, [x, W2.h[x], 420, 'crater']);
    // a tile with craters is held back until its last cut step: the frame that bakes it shows it as a tile not
    // baked yet (the play tile at x01 -1.0, the first the cache bakes, holds the craters at 6900 to 7400)
    L.draw('game', id, 874, 402, 2, t, L.gameO(id, W2, o), { x: -1.0, y: 0.5, z: 1 });
    { const st = A.tileStats(); out.held = [st.baked, st.live, st.cuts]; }
    const full = {};
    for (const x of [-1.0, 0.5, 2.0]) { L.settle('game', id, 874, 402, 2, t, L.gameO(id, W2, o), { x, y: 0.5, z: 1 }); full[x] = L.hash('game'); }
    out.inc = inc; out.full = full;
    return out;
  };
  window.C8 = L;
  return true;
}

if (want('c8')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const LANES = Object.fromEntries(ARENA_IDS.map((id) => [id, lanesOf(id)]));
  // a fresh page for each block, so nothing one block leaves in the art (the lanes, the caches) reaches the next
  const fresh = async () => {
    await artHarness(cdp, srv.port);
    await cdp.ev(`(${pageLib.toString()})(${JSON.stringify(LANES)})`);
    await cdp.ev('C8.load()');
  };
  const ev = (expr) => cdp.ev(expr);
  const errorsBefore = () => cdp.errors.length;
  try {
    await t('c8 the arenas are the hand-off\'s arenas', async () => {
      await fresh();
      const e0 = errorsBefore();
      let n = 0;
      for (const [vw, vh] of VIEWS) for (const camX of CAMS) for (const id of ARENA_IDS) {
        const r = await ev(`C8.handoff(${JSON.stringify(id)}, ${vw}, ${vh}, 2, ${camX})`);
        n += r.n;
        assert.deepEqual(r.bad, [], `${id} ${vw}x${vh} camera x01 ${camX}: the game's art differs from the hand-off`);
      }
      assert.equal(n, 810);
      assert.deepEqual(cdp.errors.slice(e0), [], 'page errors');
    });

    await t('c8 the game\'s inputs keep the approved look', async () => {
      await fresh();
      for (const [vw, vh] of VIEWS) for (const camX of CAMS) for (const id of ARENA_IDS) for (const ph of [1, 3]) {
        await ev(`C8.inputs(${JSON.stringify(id)}, ${vw}, ${vh}, 2, ${camX}, ${ph})`);
        const d = await pixelDiff(cdp, 'C8.CV.game', 'C8.CV.appr'), of = vw * vh * 4;
        const at = `${id} ${vw}x${vh} camera ${camX} phase ${ph}`;
        assert.ok(d.count <= 0.005 * of, `${at}: ${d.count} of ${of} px differ (at most 0.5%)`);
        assert.ok(d.maxDelta <= 2, `${at}: a channel differs by ${d.maxDelta} (at most 2)`);
      }
    });

    await t('c8 a crater comes from o.surface', async () => {
      await fresh();
      for (const id of ARENA_IDS) for (const dpr of [1, 2]) for (const [x, camX] of [[24900, 0.5], [19000, 0.0], [6000, -1.0], [43800, 2.0], [18600, 0.0]]) {
        const r = await ev(`C8.crater(${JSON.stringify(id)}, ${x}, ${camX}, ${dpr})`);
        const at = `${id} DPR ${dpr} column ${x}`;
        assert.ok(r.after - r.before >= 60, `${at}: the crater dug only ${r.after - r.before} units`);
        // the cut starts at the untouched surface (or just above it, where the soil's art stands above its
        // ground line: the cut takes that too), and nothing changes outside the crater's columns
        assert.ok(r.firstCut <= r.sY + dpr && r.firstCut >= r.sY - 0.02 * 402 * dpr - dpr, `${at}: the column changes from row ${r.firstCut}, the untouched surface is at ${r.sY.toFixed(2)}`);
        assert.ok(r.cols[0] >= r.span[0] - 3 * dpr && r.cols[1] <= r.span[1] + 3 * dpr, `${at}: columns ${r.cols.join('-')} changed, the crater spans ${r.span.map((v) => v.toFixed(1)).join('-')}`);
        // in the frame the drawn surface lies at h[x], within 1 px
        if (r.inFrame) assert.ok(Math.abs(r.crust - r.nY) <= dpr, `${at}: the drawn surface is at row ${r.crust}, h[x] at ${r.nY.toFixed(2)} (the untouched ground at ${r.sY.toFixed(2)})`);
      }
    });

    await t('c8 o.lanes replaces the demo slots', async () => {
      await fresh();
      const r = await ev('C8.lanesCheck([])');
      assert.deepEqual(r.held, LANES.eclipse, 'the art does not hold the game\'s 50 lanes');
      assert.equal(r.diff.count, 0, 'the game\'s lanes (lanes 1-4 are the approved slots) changed the approved frame');
      // a lane where the approved soil has a fern: the soil's ferns change (each skipped fern draws fewer of the
      // soil's random numbers, so every later fern moves too), and nothing above the ground does
      let moved = 0;
      for (const x01 of [0.2, 0.15, 0.8, 0.85]) {
        const q = await ev(`C8.lanesCheck([${x01}])`);
        if (!q.diff.count) continue;
        moved++;
        assert.ok(q.diff.y0 >= q.top - 12, `a lane at x01 ${x01} changed rows from ${q.diff.y0}, above the ground's highest row ${q.top.toFixed(1)}`);
      }
      assert.ok(moved > 0, 'no extra lane moved a fern: the art does not read the lanes');
    });

    await t('c8 no holes anywhere', async () => {
      await fresh();
      for (const [vw, vh] of VIEWS) for (const id of ARENA_IDS) {
        await ev(`(C8.W = C8.world(${JSON.stringify(id)}, [24900, 6000, 43800, 600, 49200]), true)`);
        for (const z of [1, CAM.Z_MIN]) {
          const s = await ev(`C8.holesSweep(${JSON.stringify(id)}, ${vw}, ${vh}, ${z}, C8.W)`);
          assert.deepEqual(s.bad, [], `${id} ${vw}x${vh} half-view steps at zoom ${z}`);
          assert.ok(s.n >= 6, `${id}: only ${s.n} draws`);
        }
        const p = await ev(`C8.holesPan(${JSON.stringify(id)}, ${vw}, ${vh}, ${4 * 1333}, C8.W)`);
        assert.deepEqual(p.bad, [], `${id} ${vw}x${vh} at four times driving speed`);
        assert.deepEqual(await ev(`C8.holesUpDown(${JSON.stringify(id)}, ${vw}, ${vh}, C8.W)`), [], `${id} ${vw}x${vh} raised 1.5 frame heights and at the lowest camera`);
      }
    });

    await t('c8 nothing in front of the tanks', async () => {
      await fresh();
      for (const id of ARENA_IDS) for (const ph of [1, 2, 3, 'mega']) for (const camX of CAMS) {
        const r = await ev(`C8.front(${JSON.stringify(id)}, ${JSON.stringify(ph)}, ${camX})`);
        const at = `${id} phase ${ph} camera ${camX}`;
        assert.ok(r.band > 874 * 20, `${at}: the band covers only ${r.band} px`);
        if (id === 'eclipse' && (ph === 3 || ph === 'mega')) assert.ok(r.changed > 0, `${at}: the totality veil drew nothing over the band`);
        else assert.equal(r.changed, 0, `${at}: drawFront drew over ${r.changed} px of the band`);
      }
    });

    await t('c8 memory follows the view', async () => {
      await fresh();
      for (const id of ARENA_IDS) for (const [vw, vh, cap] of [[750, 238, 48], [874, 402, 64]]) {
        const at = `${id} ${vw}x${vh} DPR 2`;
        // no bake during the merge or after the end (spec 6.13), with tiles waiting all the while
        await ev(`C8.panBegin(${JSON.stringify(id)}, ${vw}, ${vh}, 2, 1)`);
        await ev(`C8.panRun(240, 1333, { phase: 3, fusion: 3 }, false)`);
        await ev(`C8.panRun(240, 1333, { end: { kind: 'defeat', at: 0 } }, false)`);
        const held = await ev('C8.panState()');
        assert.ok(held.waiting > 0, `${at}: no tile was waiting, so the hold was not tried`);
        assert.equal(held.baked + held.cuts, 0, `${at}: ${held.baked} tiles baked and ${held.cuts} cut steps during the merge or after the end`);
        await ev(`C8.panRun(30, 1333, {}, false)`);
        assert.ok((await ev('C8.panState()')).baked > 0, `${at}: nothing baked once the hold was lifted`);
        // the first full pan, end to end at driving speed, then back with a spy on canvas creation
        await ev(`C8.panBegin(${JSON.stringify(id)}, ${vw}, ${vh}, 2, 1)`);
        while (!(await ev('C8.panRun(600, 1333, {}, false)')).done);
        const one = await ev('C8.panState()');
        await ev('C8.panTurn()');
        while (!(await ev('C8.panRun(600, 1333, {}, true)')).done);
        const two = await ev('C8.panState()');
        assert.ok(one.frames >= Math.floor(one.span * 12000 / (1333 / 60)), `${at}: the pan drew only ${one.frames} frames`);
        assert.ok(one.bytes <= cap * 1048576 && two.bytes <= cap * 1048576, `${at}: the caches hold ${(Math.max(one.bytes, two.bytes) / 1048576).toFixed(1)} MB (at most ${cap})`);
        assert.equal(two.canvases, 0, `${at}: ${two.canvases} canvases made after the first full pan`);
        assert.ok(two.maxBaked <= 1, `${at}: ${two.maxBaked} bakes and cut steps in one frame`);
        assert.equal(two.odd, 0, `${at}: a frame's bake count and the bake timer disagree`);
        assert.ok(two.bakes > 0, `${at}: no bake was timed`);
        assert.ok(two.cuts > 0, `${at}: no tile was cut, so no cut step was timed`);
        assert.ok(two.p95 <= 2, `${at}: p95 bake ${two.p95.toFixed(2)} ms (at most 2; ${two.bakes} bakes and cut steps, the longest ${two.worst})`);
        console.log(`  note -- ${at}: ${(two.bytes / 1048576).toFixed(1)} MB cached, ${two.bakes} bakes and cut steps (${two.cuts} cut steps since the release), p95 ${two.p95.toFixed(2)} ms, longest ${two.max.toFixed(2)} ms`);
      }
    });

    await t('c8 reactions answer in the extensions', async () => {
      await fresh();
      for (const id of ARENA_IDS) {
        const r = await ev(`C8.react(${JSON.stringify(id)})`);
        assert.ok(r.anchored.length > 0 && r.anchored.every((x) => x < 0), `${id}: the impact at x01 -1.0 is anchored at ${JSON.stringify(r.anchored)}`);
        assert.ok(r.drawn, `${id}: the reaction in the extension changed no pixel`);
      }
    });

    await t('c8 comfort', async () => {
      await fresh();
      for (const id of ARENA_IDS) {
        assert.deepEqual(await ev(`C8.whiteSweep(${JSON.stringify(id)})`), [], `${id}: #FFFFFF pixels`);
        for (const [c0, mega] of [[0, false], [198, false], [398, false], [596, false], [500, true]]) {
          const f = await ev(`C8.flashWindow(${JSON.stringify(id)}, ${c0}, ${mega})`);
          assert.ok(f.worst <= 3, `${id} clock ${c0}${mega ? ' mega' : ''}: ${f.worst} flash onsets in a second (at most 3)`);
        }
      }
    });

    await t('c8 the same t and o give the same pixels', async () => {
      await fresh();
      for (const id of ARENA_IDS) {
        const r = await ev(`C8.purity(${JSON.stringify(id)})`);
        for (const k of ['plain 0.5', 'plain -1']) assert.ok(r[k][0] === r[k][1] && r[k][1] === r[k][2], `${id} ${k}: ${r[k].join(' ')}`);
        assert.deepEqual(r.held, [1, 0, 0], `${id}: after the frame that baked the first tile with craters, [baked, live, cut steps] are ${r.held.join(', ')} (the tile drawn before it was cut)`);
        assert.ok(r.midCut[0] === 1 && r.midCut[1] > 0, `${id}: the second dig at 7000 did not land while a tile was being cut (${r.midCut.join(' cut steps, waiting ')})`);
        for (const x of ['-1', '0.5', '2']) assert.equal(r.inc[x], r.full[x], `${id} camera ${x}: craters dug one by one draw ${r.inc[x]}, all at once ${r.full[x]}`);
      }
      assert.deepEqual(cdp.errors, [], 'page errors');
    });
  } finally { cdp.close(); srv.stop(); }
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
