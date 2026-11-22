// The World Boss art in a real page (spec 3.7, 6.1, 6.3, 6.13; Plan C). Block
// c8 (task C8) holds the game's arenas, ground, camera and edge markers to the
// owner-approved hand-off; the blocks later tasks add (C10, C12, C15) hold
// their art the same way, on the same harness. Block c12 (task C12) holds the
// fight renderer (public/wb/wb-draw.js) and the tank sprite cache
// (wb-sprites.js) to spec 6.5's frame in the game's own page: the draw order,
// the comfort and legibility rules, and what you see is what you hit.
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
// whose names contain them (for a fault injection's quick run). The c10 block runs
// per boss (ruling C10-N20 (6)): c10-<boss> is that boss's cases, c10-file the
// whole tree's (the frozen bosses' bytes, run-all.sh's blocks, hitshapes --check,
// Z_MIN), c10 all of them; test/run-all.sh runs c8 and each c10 block in a
// process of its own, the supported way to run them all: a plain run with
// WB_RENDER_ONLY unset runs every block in one process and will overrun RUN_MS
// (it says so as it starts; ruling C10-N23 (5)). Exit 3 = SKIP
// when Chrome is absent (the node checks have run by then; a failure among
// them still exits 1).
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { CHROME, ROOT, hasChrome, startServer, openChrome, openGame, artHarness, pixelDiff, stubSocket } from './fixtures/wb-page.mjs';
import { SERVER0, handle, snapFrame, tickFrame, impactFrame, atkFrame, hitFrame, growFrame, storm, megaFrame, endFrame } from './fixtures/wb-frames.mjs';
import { baseTerrain, laneX, inGap, groundY01 } from '../public/wb/arena-ground.js';
import * as CAM from '../public/wb/wb-camera.js';
import { chooseMarkers, layoutMarkers } from '../public/wb/wb-markers.js';
import { WB_W, WB_H, WB_FX, WB_FW, BOSS_X, LEVELS, BOSSES, ENTRANCE_MS, MERGE_MS, TRANSITION_MS, WB_SKINS } from '../public/wb/wb-const.js';
import { PARTS as SCRIPT_PARTS, BONES, createScript, applyRecord, artPoseAt, poseOfArt } from '../public/wb/boss-script.js';
import { WEAPONS, BOSSES as SB } from '../server/worldboss/bosses.js';
import { TANK_HW } from '../public/game-core.js';
import { MEGA_ZOOM, MEGA_ZOOM_FH, megaZoom } from '../public/wb/wb-cinema.js';

const RUN_MS = 900000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_render overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
const ONLY = (process.env.WB_RENDER_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
if (!ONLY.length) console.log(`  warn -- WB_RENDER_ONLY is unset: every block runs in this one process and will overrun RUN_MS (${RUN_MS / 1000} s); test/run-all.sh's per-block loop is the supported way to run them all (ruling C10-N23 (5))`);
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

// ---- c10: the bosses (task C10) -------------------------------------------------------
// WHY c10 EXISTS. The owner approved the five bosses in Plan P's preview (gate G1); the
// fight draws the game's own copies (public/wb/art/boss-<id>.js: the hand-off's bytes plus
// Plan C's marked edits a-f), fed by the boss script's poses instead of the preview's demo
// loops, and the server tests shells against spheres generated from those same pixels
// (public/wb/hit-volumes.js, one list a bone, ruling C10-N13). c10 holds each copy to the
// frozen hand-off where nothing was meant to change (every approved path, hash for hash),
// holds the edits to what they promise (the script's pose draws the approved body; the
// attacks by the server's weapon ids; no demo tanks, shells or text in the game paths; the
// cinema framed whole; one flash request, none drawn; particles thinned by the detail level,
// burst for burst, in the finale, the fusion and every attack; a sinking boss clipped at the
// script's line), and holds the hit volumes and the cinema floor to the pixels (the module's
// bone frames are poseAt's; the floors of ruling C10-N13; hitshapes --check; zmin).
// Bosses join C10_PORTED as their port lands (C10a Cratermaw; C10b-e the other four); until
// then their game copy must be the hand-off's bytes.
const C10_ALL = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
const C10_PORTED = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
// the bosses this run checks, and whether it runs the c10-file cases (WB_RENDER_ONLY above): one run of every
// c10 case, three bosses, took 629 s of the 900 s watchdog (C10c), over two-thirds, so the block is split per
// boss (ruling C10-N20 (6); the watchdog is never raised)
const C10_RUN = C10_PORTED.filter((id) => want('c10') || want('c10-' + id));
const C10_FILE = want('c10') || want('c10-file');
{
  const blocks = ['c8', 'c10', 'c10-file', ...C10_PORTED.map((id) => 'c10-' + id), 'c12', 'c15'], bad = ONLY.filter((k) => !blocks.includes(k));
  if (bad.length) { console.error(`FAIL WB_RENDER_ONLY names no block: ${bad.join(', ')} (the blocks: ${blocks.join(', ')})`); process.exit(1); }
}
// the bosses the art clips at a ground line while they sink (ruling C10-N13 1.2: Cratermaw's burrow alone)
const SINKS = ['cratermaw'];
// The cinema's bottom (ruling C10-N10): cineFraming (wb-cinema.js) moves the framing's bottom down to each
// boss's bottom reach, CINE_BOTTOM, sized from a full sweep of every fight sample's pose (the finale and the
// escape) and each size's opening (the entrance), the body and its effects; and raises animBounds' top to the
// body's highest point where that sweep found it higher (CINE_TOP), as the eased-out framing leaves only its
// pad above the top. No pin is left: the c10 cinema case asserts the body inside the view to 1 px (the sides'
// tolerance) for every boss, and measures the sweep's lowest and highest start of each cell besides its own.
// C10_REACH_AT: [the sample's src, its clock in ms, the size drawn, the kinds], the starts CINE_BOTTOM's and
// CINE_TOP's cells were measured from, and the two that passed the old framing's bottom the most (C10b2's
// Scorpion fuzz 23 at 1055601, C10c's Hydra fuzz 23 at 1078601).
const C10_REACH_AT = {
  cratermaw: [['probe p2', 1036501, 'S', ['finale', 'escape']], ['probe p3', 1028701, 'S', ['finale', 'escape']], ['fuzz 11', 1041201, 'M', ['finale', 'escape']], ['probe p3', 1028701, 'M', ['finale', 'escape']], ['fuzz 37', 1055601, 'L', ['finale', 'escape']], ['fuzz 23', 1070601, 'L', ['finale', 'escape']], ['fuzz 37', 1136601, 'L', ['finale']], ['probe mega', 1023201, 'L', ['finale']], ['fuzz 37', 1143201, 'L', ['escape']], ['probe mega', 1023501, 'L', ['escape']]],
  scorpion: [['probe p3', 1038101, 'S', ['finale', 'escape']], ['probe p1', 1020801, 'S', ['finale']], ['probe p3', 1038101, 'M', ['finale', 'escape']], ['fuzz 23', 1021001, 'M', ['finale']], ['fuzz 37', 1092801, 'L', ['finale', 'escape']], ['fuzz 37', 1078201, 'L', ['finale']], ['probe mega', 1024101, 'L', ['finale', 'escape']], ['fuzz 37', 1140601, 'L', ['finale']], ['probe p2', 1039001, 'S', ['escape']], ['probe p1', 1024601, 'M', ['escape']], ['probe p1', 1024601, 'L', ['escape']], ['fuzz 23', 1120801, 'L', ['escape']], ['fuzz 23', 1055601, 'L', ['finale', 'escape']]],
  hydra: [['probe p3', 1037901, 'S', ['finale']], ['probe p3', 1038001, 'M', ['finale']], ['probe p3', 1037901, 'M', ['finale']], ['fuzz 23', 1078601, 'L', ['finale']], ['fuzz 23', 1078401, 'L', ['finale']], ['probe mega', 1016801, 'L', ['finale']], ['fuzz 37', 1148601, 'L', ['finale']], ['probe p1', 1013001, 'S', ['escape']], ['probe p3', 1030101, 'S', ['escape']], ['probe p1', 1013001, 'M', ['escape']], ['probe p3', 1029301, 'M', ['escape']], ['probe p1', 1013001, 'L', ['escape']], ['probe p3', 1030101, 'L', ['escape']], ['probe mega', 1015001, 'L', ['escape']], ['fuzz 41', 1109401, 'L', ['escape']]],
  stormwing: [['probe p2', 1027401, 'S', ['finale']], ['probe p2', 1034501, 'S', ['finale']], ['probe p2', 1027401, 'M', ['finale']], ['fuzz 23', 1042201, 'M', ['finale']], ['probe p2', 1027401, 'L', ['finale']], ['fuzz 23', 1066001, 'L', ['finale']], ['probe mega', 1021101, 'L', ['finale', 'escape']], ['fuzz 11', 1116401, 'L', ['finale']], ['fuzz 41', 1014201, 'S', ['escape']], ['probe p2', 1037701, 'S', ['escape']], ['fuzz 41', 1032001, 'M', ['escape']], ['probe p2', 1037701, 'M', ['escape']], ['fuzz 23', 1071801, 'L', ['escape']], ['probe p2', 1037701, 'L', ['escape']], ['probe mega', 1022501, 'L', ['escape']]],
  warden: [['probe p2', 1028301, 'S', ['finale']], ['probe p2', 1029201, 'S', ['finale']], ['fuzz 41', 1039401, 'M', ['finale', 'escape']], ['fuzz 41', 1039801, 'M', ['finale']], ['fuzz 37', 1058601, 'L', ['finale']], ['fuzz 23', 1080201, 'L', ['finale']], ['fuzz 23', 1127401, 'L', ['finale']], ['fuzz 37', 1126001, 'L', ['finale']], ['probe p2', 1028601, 'S', ['escape']], ['probe p2', 1034601, 'S', ['escape']], ['probe p2', 1034501, 'M', ['escape']], ['fuzz 11', 1062201, 'L', ['escape']], ['fuzz 23', 1062401, 'L', ['escape']], ['fuzz 11', 1122201, 'L', ['escape']], ['fuzz 41', 1099801, 'L', ['escape']]],
};
// the hand-off record's sha1s (.superpowers/sdd3/wb-preview/shared/handoff.json, approved
// 2026-11-12): the frozen copies must be exactly these bytes
const C10_SHA1 = {
  cratermaw: '14d7e12f5a020f37ad3ef48c40ad7051bea5a0ab',
  scorpion: '530b11f94f683088492271ced12e66a9c8eef424',
  hydra: 'adce8b9d632dfa7f564fb5ce30aa605102c1eff8',
  stormwing: '701416ba250a42ed8a7ee3588f845491fda25339',
  warden: 'a9e54911bec31ba71cdf703716a2a5bb12d702ce',
};
const sha1 = (rel) => createHash('sha1').update(readFileSync(join(ROOT, rel))).digest('hex');
// every weapon id the server can name for a boss: its phases', its mega form's, its minion's
const weaponIds = (b) => [...new Set([1, 2, 3].flatMap((p) => SB[b].phases[p].map((w) => w.w)).concat(SB[b].mega.map((w) => w.w), ['minion_' + SB[b].minion.id]))];
const C10_OPEN = 1000000, C10_START = C10_OPEN + ENTRANCE_MS;
// One fight that reaches a weapon: size M, the weapon's phase (or the merge, for a mega weapon), one
// attack at x01 0.3 with its markers laid as the server lays them (attacks.js markersFor), and a
// tracked weapon's lock. A minion's attack has no record of the script's: its P.from is the minion. A
// chain's marker names its tank ('aa'), which stands at x01 0.3 on the ground (tanks: P.tanks, ruling C10-N1's
// optional living tanks)
function c10Fight(boss, weapon) {
  const recs = [{ kind: 'size', size: 'M', at: C10_OPEN }];
  let t = C10_START + 1000;
  if (weapon.startsWith('minion_')) return { recs, a: { id: 1, weapon, t0: t, markerAt: t, impactAt: t + 3000, markers: [], seed: 5, targets: [] }, from: { x01: 0.3, face: 1 } };
  const W = WEAPONS[weapon], x = WB_FX + 0.3 * WB_FW, phase = [1, 2, 3].find((p) => SB[boss].phases[p].some((w) => w.w === weapon));
  if (phase > 1) { recs.push({ kind: 'phase', phase, at: t }); t += TRANSITION_MS + 1000; }
  if (!phase) { recs.push({ kind: 'mega', at: t }); t += MERGE_MS + 1500; }
  // a line as markersFor lays it: on the ground at both ends, w 0, the directions alternating (two lines
  // apart by 0.24 of the length, inside its jitter of +-0.25)
  const line = (c, dir) => { const x0 = c - (dir * W.len) / 2, x1 = c + (dir * W.len) / 2; return { k: 'line', x0, y0: groundY01(BOSSES[boss].arena, x01Of(x0)) * WB_H, x1, y1: groundY01(BOSSES[boss].arena, x01Of(x1)) * WB_H, w: 0 }; };
  const markers = W.marker === 'strip' ? [{ k: 'strip', x0: x - W.len / 2, x1: x + W.len / 2 }]
    : W.marker === 'chain' ? [{ k: 'chain', h: 'aa' }]
    : W.marker === 'beam' ? [{ k: 'beam', x, w: W.w }]
      : W.marker === 'line' ? Array.from({ length: W.count ? W.count[0] : 1 }, (_, i) => line(!W.count || W.count[0] === 1 ? x : x + (i % 2 ? -0.12 : 0.12) * W.len, i % 2 ? -1 : 1))
        : W.landX ? [{ k: 'circle', x: W.landX.reduce((p, q) => (Math.abs(q - x) < Math.abs(p - x) ? q : p)), r: W.r }]
          : Array.from({ length: W.count ? W.count[0] : 1 }, (_, i) => ({ k: 'circle', x: x + [0, -1.2, 1.2][i % 3] * W.r, r: W.r }));
  const a = { id: 1, weapon, t0: t, markerAt: t, impactAt: t + W.leadMs, markers, seed: 5, targets: ['aa'] };
  recs.push({ kind: 'atk', a });
  if (W.marker === 'chain') return { recs, a, tanks: [{ h: 'aa', x01: 0.3, y01: groundY01(BOSSES[boss].arena, 0.3) }] };
  if (!W.track) return { recs, a };
  const lockAt = t + W.track.followMs, locked = { ...a, track: [{ h: 'aa', lockAt }], lockAt };
  a.track = locked.track;
  recs.push({ kind: 'atk', a: locked });
  return { recs, a: locked };
}
if (C10_FILE || C10_RUN.length) {
  if (C10_FILE) await t('c10 the frozen bosses are the hand-off\'s bytes', () => {
    for (const id of C10_ALL) {
      assert.equal(sha1(`test/fixtures/wb-approved/boss-${id}.js`), C10_SHA1[id], `test/fixtures/wb-approved/boss-${id}.js is not the approved hand-off's bytes`);
      if (!C10_PORTED.includes(id)) assert.equal(sha1(`public/wb/art/boss-${id}.js`), C10_SHA1[id], `public/wb/art/boss-${id}.js changed before its port (C10b-e)`);
    }
  });

  if (C10_FILE) await t('c10 test/run-all.sh runs every block', () => {
    // ruling C10-N20 (6): c8 and each c10 block in a process of its own; a ported boss's block that
    // run-all.sh does not name would never run in the suite
    const sh = readFileSync(join(ROOT, 'test/run-all.sh'), 'utf8');
    const m = sh.match(/^ *for b in ([\w -]+); do\n *run "wb_render_\$\{b\/\/-\/_\}" env WB_RENDER_ONLY="\$b" node test\/wb_render\.mjs\n *done$/m);
    assert.ok(m, 'test/run-all.sh has no per-block wb_render loop');
    assert.deepEqual(m[1].trim().split(/ +/), ['c8', 'c10-file', ...C10_PORTED.map((id) => 'c10-' + id), 'c12', 'c15'], 'test/run-all.sh: the wb_render blocks');
    assert.equal((sh.match(/test\/wb_render\.mjs/g) || []).length, 1, 'test/run-all.sh runs test/wb_render.mjs outside its per-block loop');
  });

  if (C10_FILE) await t('c10 the near-miss fallback band is named, never silent', async () => {
    // rulings C10-N19 (2) and C10-N22 (3): the Hydra's, Stormwing's and the Warden's near miss may take over 25 us
    // and at most 35; when it does, hitshapes prints a line naming the boss, the number and S23's obligation
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    assert.deepEqual(HS.NEAR_US_FALLBACK, { hydra: 35, stormwing: 35, warden: 35 }, 'the fallback band\'s bosses');
    for (const boss of ['hydra', 'stormwing', 'warden']) {
      const line = HS.nearLine(boss, 26.5);
      assert.ok(line && line.includes(boss) && line.includes('26.50 us') && line.includes('C10-N19 (2) fallback: S23 owes the re-test and p99 proof'), `${boss} at 26.5 us: ${line}`);
      assert.equal(HS.nearLine(boss, 24.9), null, `${boss} at 24.9 us: no fallback`);
      assert.equal(HS.nearLine(boss, 35.1), null, `${boss} at 35.1 us: over the band (costFails fails it)`);
    }
    assert.equal(HS.nearLine('cratermaw', 26.5), null, 'Cratermaw has no fallback band');
    const tm = (near) => ({ near, big: { max: 10, fresh: { p99: 10 } } });
    assert.deepEqual(HS.costFails('stormwing', tm(34)), [], 'Stormwing at 34 us: inside the band');
    assert.equal(HS.costFails('stormwing', tm(35.5)).length, 1, 'Stormwing at 35.5 us fails');
    assert.equal(HS.costFails('cratermaw', tm(25.5)).length, 1, 'Cratermaw at 25.5 us fails');
  });

  if (C10_RUN.length) await t('c10 the ported bosses record no poses (WB_POSE_PROBE removed)', () => {
    for (const id of C10_RUN) {
      // edit f: the preview's pose probe pushed every pose the boss drew; the game copy pushes none
      const n = (readFileSync(join(ROOT, `public/wb/art/boss-${id}.js`), 'utf8').match(/WB_POSE_PROBE\s*\.\s*push|WB_POSE_PROBE\s*\[/g) || []).length;
      assert.equal(n, 0, `public/wb/art/boss-${id}.js still records poses into WB_POSE_PROBE (${n} places; edit f)`);
    }
  });

  if (C10_RUN.length) await t('c10 attacks are keyed by the server\'s weapon ids', () => {
    for (const id of C10_RUN) {
      const B = classic([`public/wb/art/boss-${id}.js`]).WB_BOSSES[id], ids = weaponIds(id);
      assert.deepEqual(Object.keys(B.attacks).sort(), ids.slice().sort(), `${id}: attacks has ${Object.keys(B.attacks).join(', ')}, the server names ${ids.join(', ')}`);
      for (const w of ids) {
        assert.equal(typeof B.attacks[w].draw, 'function', `${id} attacks.${w}.draw`);
        assert.ok(B.attacks[w].release >= 0 && B.attacks[w].release <= 1, `${id} attacks.${w}.release is ${B.attacks[w].release}, a fraction of the lead`);
      }
    }
  });

  if (C10_RUN.includes('warden')) await t('c10 the Warden lets go where its pose does', () => {
    // a weapon the Warden throws at the end of a hold lets go where the script's pose leaves the hold: the Corona
    // Flare as the halo's spread leaves 1, the Black Sun as the charge falls to 0. The module finds that moment in
    // P.at; its release (a fraction of the lead) is the fallback, and must be the same moment in c10Fight's fight
    const B = classic(['public/wb/art/boss-warden.js']).WB_BOSSES.warden;
    const HOLD = { corona_flare: (p) => (p.spread !== undefined ? p.spread : p.reach || 0) >= 1, black_sun: (p) => (p.charge || 0) > 0 };
    for (const [w, held] of Object.entries(HOLD)) {
      const { recs, a } = c10Fight('warden', w), s = createScript({ bossId: 'warden', seed: 7, openAt: C10_OPEN });
      for (const r of recs) applyRecord(s, r);
      const Tk = (a.impactAt - a.t0) / 1000, at = (kk) => held(artPoseAt(s, a.t0 + kk * 1000).pose || {});
      let lo = -1, hi = -1;
      for (let i = 0; i <= 3000; i++) { const kk = (Tk * i) / 3000; if (at(kk)) lo = kk; else if (lo >= 0) { hi = kk; break; } }
      assert.ok(lo >= 0 && hi > lo, `warden ${w}: the pose never leaves its hold in the lead`);
      for (let n = 0; n < 50; n++) { const m = (lo + hi) / 2; if (at(m)) lo = m; else hi = m; }
      assert.ok(Math.abs(hi - B.attacks[w].release * Tk) <= 1e-6 * Tk, `warden ${w}: the pose lets go at ${hi} s, the release ${B.attacks[w].release} x ${Tk} s`);
    }
  });

  if (C10_RUN.length) await t('c10 one flash request, at 2.8 s of the finale', () => {
    for (const id of C10_RUN) {
      const B = classic([`public/wb/art/boss-${id}.js`]).WB_BOSSES[id];
      for (const k of ['finaleBeats', 'finaleBeatsMega']) {
        const fl = B[k].filter((b) => b.flash > 0);
        assert.equal(fl.length, 1, `${id} ${k}: ${fl.length} flash requests`);
        const at = fl[0].t / B.finaleLength;
        assert.ok(at >= 0.69 && at <= 0.71, `${id} ${k}: the flash at k ${at}`);
        assert.ok(B[k].every((b) => !(b.shake > 14)), `${id} ${k}: a shake over 14`);
      }
      for (const k of ['entranceBeats', 'escapeBeats', 'escapeBeatsMega']) assert.ok(B[k].every((b) => !(b.flash > 0)), `${id} ${k} asks for a flash`);
    }
  });

  if (C10_RUN.length) await t('c10 the hit volumes are BONES\'s shape', async () => {
    // ruling C10-N13 section 5: forms, parts and bones as BONES names them (in its order), each bone a list
    // of whole-number spheres x, y, z, r with r > 0 (z 0 on a plate); every part of every form has a bone
    // with spheres (A8); the bosses are the ported ones; a boss's volumes at most CAP_BYTES; the service
    // worker precaches the file once (ruling C10-N39, which supersedes C10-N13's "not precached"). After
    // the forms, the reach bounds (ruling C10-N19 (2)): per form
    // {all, [part]} in PARTS order, each a whole number of world units above 0; then the shot test's bound
    // (ruling C10-N32 (1)): per group of hitshapes.mjs BOUND_KEYS, in that order, a box [x0, x1, y0, y1] of whole
    // world units, x0 < x1 and y0 < y1
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    let HIT;
    try { ({ HIT } = await import('../public/wb/hit-volumes.js')); } catch (e) { throw new Error('public/wb/hit-volumes.js does not load: ' + e.message); }
    assert.deepEqual(HS.BOSS_IDS, C10_PORTED, 'hitshapes.mjs BOSS_IDS (boss-script.js BONES) is not the ported bosses');
    assert.deepEqual(Object.keys(HIT), C10_PORTED, 'hit-volumes.js: its bosses');
    for (const id of C10_RUN) {
      assert.deepEqual(Object.keys(BONES[id]), SCRIPT_PARTS[id], `${id}: BONES's parts are not the script's PARTS`);
      assert.deepEqual(Object.keys(HIT[id]), [...HS.FORMS, 'reach', 'bound'], `${id}: the forms, then the reach bounds, then the bound`);
      assert.deepEqual(Object.keys(HIT[id].bound), HS.BOUND_KEYS, `${id}: the bound's groups`);
      for (const k of HS.BOUND_KEYS) {
        const b = HIT[id].bound[k];
        assert.ok(Array.isArray(b) && b.length === 4 && b.every(Number.isInteger) && b[0] < b[1] && b[2] < b[3], `${id} bound ${k}: ${JSON.stringify(b)} is not a box of whole world units`);
      }
      assert.deepEqual(Object.keys(HIT[id].reach), HS.FORMS, `${id}: the reach bounds' forms`);
      for (const form of HS.FORMS) {
        const R = HIT[id].reach[form];
        assert.deepEqual(Object.keys(R), ['all', ...SCRIPT_PARTS[id]], `${id} ${form}: the reach bounds are all, then the parts`);
        assert.ok(Object.values(R).every((v) => Number.isInteger(v) && v > 0), `${id} ${form}: a reach bound that is not a whole number above 0: ${JSON.stringify(R)}`);
      }
      for (const form of HS.FORMS) {
        assert.deepEqual(Object.keys(HIT[id][form]), SCRIPT_PARTS[id], `${id} ${form}: the parts`);
        let n = 0;
        for (const p of SCRIPT_PARTS[id]) {
          const bones = HS.bonesOf(id, form).filter(([q]) => q === p);
          assert.deepEqual(Object.keys(HIT[id][form][p]), bones.map(([, b]) => b), `${id} ${form} ${p}: the bones`);
          for (const [, b, kind] of bones) {
            const L = HIT[id][form][p][b];
            assert.ok(Array.isArray(L) && L.length % 4 === 0, `${id} ${form} ${b}: not a list of quadruples`);
            for (let i = 0; i < L.length; i += 4) {
              const q = L.slice(i, i + 4);
              assert.ok(q.every(Number.isInteger) && q[3] > 0 && (kind !== 'plate' || q[2] === 0), `${id} ${form} ${b} sphere ${i / 4}: ${JSON.stringify(q)}`);
            }
            n += L.length / 4;
          }
          assert.ok(bones.some(([, b]) => HIT[id][form][p][b].length), `${id} ${form} ${p}: no bone has a sphere`);
        }
        assert.ok(n <= HS.MAX_FORM, `${id} ${form}: ${n} spheres (at most ${HS.MAX_FORM})`);
      }
    }
    const bytes = HS.bossBytes(HIT);
    for (const id of C10_RUN) assert.ok(bytes[id] <= HS.CAP_BYTES, `${id}: ${bytes[id]} bytes of volumes (at most ${HS.CAP_BYTES})`);
    // ruling C10-N39: the client imports hit-volumes.js (wb-shells.js, wb-cinema.js), so the offline shell
    // precaches it as it does every World Boss file (house rule 7f): exactly one SHELL entry, the bare path
    // the module is asked for. SHELL is read by quoted string, as rule 7f reads it.
    const swBlock = readFileSync(join(ROOT, 'public/sw.js'), 'utf8').match(/const SHELL = \[([\s\S]*?)\]/);
    const shell = swBlock ? (swBlock[1].match(/'([^']+)'/g) || []).map((x) => x.slice(1, -1)) : [];
    assert.deepEqual(shell.filter((e) => e.split('?')[0] === 'wb/hit-volumes.js'), ['wb/hit-volumes.js'], 'public/sw.js SHELL holds \'wb/hit-volumes.js\' exactly once, bare (ruling C10-N39; house rule 7f)');
  });

  if (C10_RUN.length) await t('c10 the shot test\'s bound holds every sample', async () => {
    // ruling C10-N32 (1): the bound as written holds every circle, at every damage stage, and the weak spot of
    // every pose hitshapes.mjs samples (the probe views at each size, the fuzz fights and the weak-spot checks),
    // each in the group boss-script.js boundKey names for it (hitshapes.mjs boundCheck, the generator's own proof)
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    const { HIT } = await import('../public/wb/hit-volumes.js');
    for (const id of C10_RUN) {
      const { out, weak } = HS.samples(id), bad = HS.boundCheck(id, HIT, [...out, ...weak]);
      assert.deepEqual(bad, [], `${id}: the bound misses moments:\n  ${bad.join('\n  ')}`);
    }
  });

  if (C10_RUN.length) await t('c10 the reach bounds and the lazy frames change no answer', async () => {
    // ruling C10-N19 (2): on a fuzz of 10^5 points a boss, every form and every damage stage it is seen at,
    // most of them within 1 U of a circle, in fights none of the volumes or the bounds were made from
    // (seeds PROOF_SEEDS), hitBoss's answer on a fresh pose for every point (the reach bounds, the part
    // frames built as needed) is the full placement's on an eagerly built pose: the part and the weak spot,
    // the first circle (part, bone, centre, radius) the point is inside, and the splash circles
    // (bossCirclesAt) the same list. Ruling C10-N20 (5): the whole answer can hide a part bound too small
    // where another part's circle answers first, so for every point and every part, whether the point is
    // inside one of that part's circles through the bounded path is the full placement's, on these fights and
    // on every pose the generator samples; at least half the points are drawn inside a placed circle
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    const SCRIPT = await import('../public/wb/boss-script.js');
    const { hitBoss, bossCirclesAt, placeSpheres } = await import('../public/wb/shot-state.js');
    const { HIT } = await import('../public/wb/hit-volumes.js');
    const PROOF_SEEDS = [3001, 3002, 3003, 3004, 3005, 3006], N = 100000, OPEN0 = 1000000;
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (const id of C10_RUN) {
      seed = 7 + 1000 * C10_PORTED.indexOf(id);   // each boss its own points, alone in its block or not
      // the fights' poses, every stage each is seen at: a time, its art pose, its size and stage
      const poses = [];
      for (const sd of PROOF_SEEDS) {
        const { recs, end } = HS.fuzzRecords(id, sd), s = createScript({ bossId: id, seed: 7, openAt: OPEN0 });
        for (const r of recs) applyRecord(s, r);
        for (let t = OPEN0 + ENTRANCE_MS + 31; t < end; t += 613) {
          const p0 = SCRIPT.poseAt(s, t);
          for (const [stage] of HS.stagesOf(id, p0.mega, p0.phase)) poses.push({ s, t, size: p0.size, stage });
        }
      }
      const per = Math.ceil(N / poses.length), forms = {};
      let n = 0, hits = 0, inside = 0, drawnIn = 0;
      for (const q of poses) {
        // the server's view of this fight at this stage: a fresh pose on every call
        const fresh = (s, t) => SCRIPT.poseOfArt(id, artPoseAt(s, t), q.size, q.stage);
        const view = { bossId: id, s: q.s, poseAt: fresh, weakSpotAt: SCRIPT.weakSpotAt, HIT };
        const E = fresh(q.s, q.t);
        E.bones;                                    // every frame built at once, before any is placed
        const all = [];
        if (!E.hidden) placeSpheres(view, E, 'full', (part, x, y, r, bone) => { all.push({ part, bone, x, y, r }); return false; });
        const clipY = E.clip === null ? null : E.clip * WB_H;
        const splash = E.hidden ? [] : all.filter((c) => clipY === null || c.y - c.r < clipY).map(({ part, x, y, r }) => ({ part, x, y, r, clipY }));
        assert.deepEqual(bossCirclesAt(view, q.t), splash, `${id} t ${q.t} stage ${q.stage}: the splash circles`);
        const ws = SCRIPT.weakSpotAt(q.s, q.t), wx = WB_FX + ws.x01 * WB_FW, wy = ws.y01 * WB_H, wr = ws.r01 * WB_H;
        const form = E.mega ? 'mega' : E.size;
        for (let k = 0; k < per; k++) {
          let x, y;
          if (all.length && k % 10) {
            // a randomly chosen placed circle: seven points in ten inside it (ruling C10-N20 (5): at least half,
            // hidden poses aside), two within 1 U of it; its centre plus up to its radius (and 1 U more)
            const into = k % 10 >= 3;
            const c = all[Math.floor(rnd() * all.length)], a = rnd() * 2 * Math.PI, d = rnd() * (into ? c.r : c.r + HS.U);
            x = c.x + d * Math.cos(a); y = c.y + d * Math.sin(a);
            if (into) drawnIn++;
          } else { x = WB_FX + (rnd() * 1.4 - 0.2) * WB_FW; y = rnd() * WB_H; }
          // the full answer: the first circle, in the volumes' order, the point is inside
          const first = all.find((c) => (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r) || null;
          const weak = (x - wx) * (x - wx) + (y - wy) * (y - wy) <= wr * wr;
          const want = E.hidden || (clipY !== null && y > clipY) ? null : first ? { part: first.part, weak } : weak ? { part: null, weak: true } : null;
          assert.deepEqual(hitBoss(view, x, y, q.t), want, `${id} t ${q.t} stage ${q.stage} (${x}, ${y}): hitBoss`);
          let got = null;
          placeSpheres(view, fresh(q.s, q.t), 'fast', (part, cx, cy, r, bone) => {
            if ((x - cx) * (x - cx) + (y - cy) * (y - cy) > r * r) return false;
            got = { part, bone, x: cx, y: cy, r };
            return true;
          }, { x, y });
          assert.deepEqual(E.hidden ? null : got, first, `${id} t ${q.t} stage ${q.stage} (${x}, ${y}): the first circle`);
          if (!E.hidden) {
            // per part (ruling C10-N20 (5)): through the bounded path (a fresh pose, every circle the bounds leave
            // visited, none answered) the point is inside one of a part's circles just when it is in the full
            // placement, for every part, so a part bound too small fails even where another part overlaps it
            const via = new Set();
            placeSpheres(view, fresh(q.s, q.t), 'part', (part, cx, cy, r) => {
              if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) via.add(part);
              return false;
            }, { x, y });
            for (const part of Object.keys(HIT[id][form])) {
              const inPart = all.some((c) => c.part === part && (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r);
              assert.equal(via.has(part), inPart, `${id} form ${form} t ${q.t} stage ${q.stage} (${x}, ${y}): inside part ${part}'s circles`);
            }
          }
          n++; if (first) hits++; if (want) inside++;
          forms[form] = (forms[form] || 0) + 1;
        }
      }
      assert.ok(n >= N, `${id}: ${n} points`);
      assert.ok(2 * drawnIn >= n, `${id}: only ${drawnIn} of ${n} points drawn inside a placed circle (at least half)`);
      for (const f of HS.FORMS) assert.ok((forms[f] || 0) >= 2000, `${id}: only ${forms[f] || 0} points at form ${f}`);
      console.log(`    c10 ${id}: ${n} points over ${poses.length} poses (${HS.FORMS.map((f) => `${f} ${forms[f]}`).join(', ')}), ${drawnIn} drawn inside a circle, ${hits} inside one, ${inside} hits: the answers, and each part's, are the full placement's`);
      // each part's circles again over every pose the generator samples, at every damage stage it is seen at
      // (ruling C10-N20 (5)): the poses the bounds were measured on, where each part reaches farthest, so a part
      // bound cut below what its circles reach fails here even where no fight above reaches that far. Eight
      // points a pose: six inside a randomly chosen placed circle, one within 1 U of one, one anywhere
      const { out } = HS.samples(id), sv = { bossId: id, HIT };
      let sn = 0, sIn = 0, sPoses = 0;
      for (const sm of out) {
        if (sm.hidden) continue;
        for (const [stage] of HS.stagesOf(id, sm.mega, sm.phase)) {
          const E = SCRIPT.poseOfArt(id, sm.a, sm.size, stage);
          if (E.hidden) continue;
          E.bones;
          const all = [];
          placeSpheres(sv, E, 'full', (part, x, y, r) => { all.push({ part, x, y, r }); return false; });
          if (!all.length) continue;
          const form = E.mega ? 'mega' : E.size, parts = Object.keys(HIT[id][form]);
          sPoses++;
          for (let k = 0; k < 8; k++) {
            let x, y;
            if (k) {
              const c = all[Math.floor(rnd() * all.length)], a = rnd() * 2 * Math.PI, d = rnd() * (k >= 2 ? c.r : c.r + HS.U);
              x = c.x + d * Math.cos(a); y = c.y + d * Math.sin(a);
              if (k >= 2) sIn++;
            } else { x = WB_FX + (rnd() * 1.4 - 0.2) * WB_FW; y = rnd() * WB_H; }
            const via = new Set();
            placeSpheres(sv, SCRIPT.poseOfArt(id, sm.a, sm.size, stage), 'part', (part, cx, cy, r) => {
              if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) via.add(part);
              return false;
            }, { x, y });
            for (const part of parts) {
              const inPart = all.some((c) => c.part === part && (x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) <= c.r * c.r);
              assert.equal(via.has(part), inPart, `${id} ${sm.src} form ${form} stage ${stage} (${x}, ${y}): inside part ${part}'s circles`);
            }
            sn++;
          }
        }
      }
      assert.ok(sPoses >= out.length / 2 && 2 * sIn >= sn, `${id}: ${sn} points over ${sPoses} sampled poses, ${sIn} drawn inside a circle`);
      console.log(`    c10 ${id}: each part's circles, ${sn} points over ${sPoses} sampled poses (${sIn} drawn inside a circle): the bounded path's`);
    }
  });

  if (C10_RUN.includes('hydra')) await t('c10 the Hydra\'s heads keep their jaws, fangs and fins in the fight', async () => {
    // ruling C10-N19 (3): drawHead (boss-hydra.js) drops a head's closed jaw and its fangs when its H.hs is
    // under 1.05, and a side head's crest fins under 0.7, pieces the hit volumes keep. The fight draws the
    // boss script's pose (s.game): drawPose draws it at the world frame's scale and scales the canvas onto
    // the screen, so H.hs is the world frame's whatever the screen. It is measured as the module computes
    // it: the module's own source, run in a vm with the line that reads H.hs also recording it, every
    // sample drawn as the fight draws it (the c10 page's P) at each of the spec's views and at 568 x 320.
    const LOD = 'const small = H.hs < 1.05;';
    const src = read('public/wb/art/boss-hydra.js');
    assert.equal(src.split(LOD).length, 2, `boss-hydra.js reads its level of detail once, as '${LOD}'`);
    const g = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'data' ? new Uint8ClampedArray(4) : g), set: () => true, apply: () => g });
    const ctx = classic(['public/wb/art/wb-kit.js'], { document: { createElement: () => ({ getContext: () => g }) }, __HS: [] });
    vm.runInContext(src.replace(LOD, 'const small = (__HS.push([H.i, H.hd.kind, H.hs]), H.hs < 1.05);'), ctx, { filename: 'boss-hydra.js (H.hs recorded)' });
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    const B = ctx.WB_BOSSES.hydra, { out } = HS.samples('hydra');
    for (const [vw, vh] of [...VIEWS, [568, 320]]) {
      const P = { x: (x01) => x01 * vw, y: (y01) => y01 * vh, u: Math.min(0.08 * vh, 0.0368 * vw), ground: (x01) => groundY01(B.arena, x01) };
      const min = {};
      let n = 0;
      for (const sm of out) {
        if (sm.hidden) continue;
        ctx.__HS.length = 0;
        (sm.mega ? B.drawMega : B.draw)(g, { game: true, pose: sm.a, P });
        assert.equal(ctx.__HS.length, sm.mega ? 9 : 3, `${vw}x${vh} ${sm.src}: ${ctx.__HS.length} heads drawn`);
        for (const [i, kind, hs] of ctx.__HS) {
          const k = `${sm.mega ? 'mega' : sm.size} head ${i} (${kind})`;
          if (!(min[k] <= hs)) min[k] = hs;
        }
        n++;
      }
      assert.equal(Object.keys(min).length, 3 * 3 + 9, `${vw}x${vh}: every head of every form`);
      for (const [k, v] of Object.entries(min)) {
        assert.ok(v > 1.05, `${vw}x${vh} ${k}: H.hs ${v} draws it without its jaw and fangs`);
        if (/side/.test(k)) assert.ok(v > 0.7, `${vw}x${vh} ${k}: H.hs ${v} draws it without its crest fins`);
      }
      const lo = Object.entries(min).sort((p, q) => p[1] - q[1])[0];
      console.log(`    c10 hydra ${vw}x${vh}: ${n} samples, the smallest H.hs ${lo[1].toFixed(3)} (${lo[0]})`);
    }
  });

  if (C10_RUN.includes('stormwing')) await t('c10 a plate is fitted in its plane', async () => {
    // ruling C10-N13 3 and 4 (Stormwing's jet vanes, the first plates): a plate's frames vote only where its plane
    // faces the view at an in-plane aspect b / a of 0.5 or more (plateAspect: face on 1, turned 60 degrees 0.5,
    // edge on 0); its cells are one layer at z 0 (the middle of three, the outer two never kept), fitted by a 2D
    // transform, so its balls lie at z 0 with their radius in the plane; the denser tier's lattice is the plane's
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    const c60 = Math.cos(Math.PI / 3), s60 = Math.sin(Math.PI / 3);
    assert.ok(Math.abs(HS.plateAspect([1, 0, 0, 5, 0, 1, 0, 7, 0, 0, 0, 0]) - 1) < 1e-12, 'a plate face on: aspect 1');
    assert.ok(Math.abs(HS.plateAspect([0.8, 0, 0, 0, 0, 0.8 * c60, 0, 0, 0, 0.8 * s60, 0, 0]) - 0.5) < 1e-12, 'a plate turned 60 degrees: aspect 0.5');
    assert.ok(Math.abs(HS.plateAspect([c60, -s60 * 0.3, 0, 0, s60, c60 * 0.3, 0, 0, 0, 0, 0, 0]) - 0.3) < 1e-12, 'a plate squashed to 0.3 across, turned in the screen: aspect 0.3');
    assert.equal(HS.plateAspect([1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]), 0, 'a plate edge on: aspect 0');
    // a 20 x 12 cell plate (320 x 192 world units) on its grid, 2 cells out, three layers across
    const nx = 24, ny = 16, G = { o: [-32, -32, -24], n: [nx, ny, 3] }, kept = new Uint8Array(nx * ny * 3);
    for (let y = 2; y < 14; y++) for (let x = 2; x < 22; x++) kept[(ny + y) * nx + x] = 1;
    const fit = HS.fitBalls(kept, G, 64, 'plate');
    assert.ok(fit.balls.length >= 8 && fit.kept === 240, `the plate's fit: ${fit.balls.length / 4} balls over ${fit.kept} cells`);
    for (let i = 0; i < fit.balls.length; i += 4) assert.equal(fit.balls[i + 2], 0, `ball ${i / 4} lies at z ${fit.balls[i + 2]}, off the plate's plane`);
    assert.ok(fit.balls[3] >= 80 && fit.balls[3] <= 96, `the widest ball's radius ${fit.balls[3]} is the plane's (6 cells to the short edge)`);
    const dense = HS.denseBalls(kept, G, fit.balls, 64, 'plate');
    assert.ok(dense.length > 0, 'the plate\'s denser tier offers no ball');
    for (let i = 0; i < dense.length; i += 4) assert.equal(dense[i + 2], 0, `dense ball ${i / 4} lies at z ${dense[i + 2]}`);
  });

  if (C10_RUN.includes('stormwing')) await t('c10 Stormwing draws every ball joint in the fight', async () => {
    // ruling C10-N19 (3): ballIt (boss-stormwing.js) skips a ball joint whose radius on screen R is under
    // 0.4 px, and the hit volumes keep every ball at least R_MIN (0.075 tank heights) in radius (the shoulder
    // ball is 0.4 across). The fight draws the boss script's pose (s.game) at the screen's own u, so R is
    // measured as the module computes it: the module's own source, run in a vm with the line that cuts also
    // recording [r C.K, R], every sample drawn as the fight draws it (the c10 page's P) at each of the spec's
    // views and at 568 x 320. Every ball the volumes keep is drawn at 0.4 px or more.
    const LOD = 'if (R < 0.4) return;                                     // the ball cut';
    const src = read('public/wb/art/boss-stormwing.js');
    assert.equal(src.split(LOD).length, 2, `boss-stormwing.js cuts its ball joints once, as '${LOD}'`);
    const g = new Proxy(function () {}, { get: (o, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'data' ? new Uint8ClampedArray(4) : g), set: () => true, apply: () => g });
    const ctx = classic(['public/wb/art/wb-kit.js'], { document: { createElement: () => ({ getContext: () => g }) }, __BR: [] });
    vm.runInContext(src.replace(LOD, 'if ((__BR.push([r * C.K, R]), R < 0.4)) return;   //'), ctx, { filename: 'boss-stormwing.js (R recorded)' });
    const HS = await import('../tools/worldboss/hitshapes.mjs');
    const B = ctx.WB_BOSSES.stormwing, { out } = HS.samples('stormwing');
    for (const [vw, vh] of [...VIEWS, [568, 320]]) {
      const P = { x: (x01) => x01 * vw, y: (y01) => y01 * vh, u: Math.min(0.08 * vh, 0.0368 * vw), ground: (x01) => groundY01(B.arena, x01) };
      let n = 0, kept = 0, lo = null;
      for (const sm of out) {
        if (sm.hidden) continue;
        ctx.__BR.length = 0;
        (sm.mega ? B.drawMega : B.draw)(g, { game: true, pose: sm.a, P });
        // the neck's 4, the tail's 5, each wing's 3 and each leg's 3
        assert.equal(ctx.__BR.length, 21, `${vw}x${vh} ${sm.src} t ${sm.t}: ${ctx.__BR.length} ball joints drawn`);
        for (const [rk, R] of ctx.__BR) {
          if (!((2 * rk) / P.u >= 0.15)) continue;          // thinner than R_MIN: no sphere of the volumes
          kept++;
          if (!lo || R < lo.R) lo = { R, at: `${sm.mega ? 'mega' : sm.size} ${sm.src} t ${sm.t}` };
        }
        n++;
      }
      assert.ok(kept > n, `${vw}x${vh}: ${kept} balls the volumes keep over ${n} samples`);
      assert.ok(lo.R >= 0.4, `${vw}x${vh}: a ball joint the volumes keep draws at radius ${lo.R} px, under the cut's 0.4 (${lo.at})`);
      console.log(`    c10 stormwing ${vw}x${vh}: ${n} samples, ${kept} balls the volumes keep, the smallest R ${lo.R.toFixed(3)} px (${lo.at})`);
    }
  });
}

// ---- c12: the fight renderer and the tank sprites, the node checks (task C12) ----
// The two modules are imported here, not at the top, so that without them
// (the RED run) every c12 case fails on its own and c8 and c10 still run.
const C12M = want('c12') ? await Promise.all([import('../public/wb/wb-sprites.js'), import('../public/wb/wb-draw.js')]).then(([SP, DR]) => ({ SP, DR }), (err) => ({ err })) : null;
const c12mods = () => { if (C12M.err) throw C12M.err; return C12M; };
if (want('c12')) {
  await t('c12 sprite keys', () => {
    const { scorchKey, radiusBucket, spriteKey } = c12mods().SP;
    assert.equal(scorchKey(150), 70); assert.equal(scorchKey(70), 70); assert.equal(scorchKey(64.5), 64.5);
    assert.equal(scorchKey(60), 59); assert.equal(scorchKey(1), 9.5); assert.equal(scorchKey(-5), 9.5);
    assert.equal(radiusBucket(19.04), 75);
    assert.equal(spriteKey({ skin: 'gold', facing: -1, aimDeg: 46.4, hp: 60, r: 19.04 }), 'gold|-1|45|59|75');
    assert.equal(spriteKey({ skin: 'gold', facing: 1, aimDeg: 47.6, hp: 150, r: 19.04 }), 'gold|1|48|70|75');
  });

  await t('c12 the renderer reads no hit volume and makes its canvases and gradients once', () => {
    c12mods();
    const dr = read('public/wb/wb-draw.js'), sp = read('public/wb/wb-sprites.js');
    for (const [n, src] of [['wb-draw.js', dr], ['wb-sprites.js', sp]]) assert.doesNotMatch(src, /hit-volumes|hitVolumes/, `${n} reads the hit volumes`);
    // spec 6.13: wb-draw.js makes a canvas only in bake() and gradients only in baked() (both run once);
    // wb-sprites.js makes a canvas only for a look it does not hold
    const made = (src) => src.split('\n').map((l) => l.trim()).filter((l) => /createElement\(|create(Linear|Radial|Conic)Gradient\(|createPattern\(|new OffscreenCanvas/.test(l));
    const dm = made(dr);
    assert.equal(dm.length, 3, `wb-draw.js makes a canvas or gradient on ${dm.length} lines: ${dm.join(' | ')}`);
    assert.ok(dm[0].startsWith('const c = document.createElement(\'canvas\')') && dm[1].startsWith('const fade = ') && dm[2].startsWith('const glow = '), `wb-draw.js: ${dm.join(' | ')}`);
    const sm = made(sp);
    assert.deepEqual(sm, ['const canvas = document.createElement(\'canvas\');'], 'wb-sprites.js makes a canvas outside a miss');
  });

  await t('c12 the sprite cache never takes back a sprite of the frame being drawn', () => {
    // a frame asks for all its sprites before it draws one (paintTank paints in the main canvas), so a
    // frame whose looks hold more than the budget must keep them all until the next frame(); the looks
    // of earlier frames go least recently used first, on a miss and at trim(). Canvases are stubs here
    // (node has no DOM): every look at r 0.8 (radius step -6) is one 12 x 12 canvas, a budget of 3 looks
    const { createSprites } = c12mods().SP;
    const had = Object.getOwnPropertyDescriptor(globalThis, 'document');
    globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) };
    try {
      const one = 12 * 12 * 4, sp = createSprites({ paintTank() {} }, 3 * one + 1);
      const look = (i) => ({ skin: 'olive', facing: 1, aimDeg: 3 * i, hp: 150, r: 0.8 });
      const per = sp.get(look(99)).canvas;
      assert.equal(per.width * per.height * 4, one, `a look holds ${per.width * per.height * 4} bytes`);
      sp.clear();
      assert.ok(per.width === 0 && per.height === 0 && sp.stats().bytes === 0, 'clear() gives a canvas back');
      // frame 1: six looks, twice the budget: every one handed out stays whole through trim()
      sp.frame();
      const f1 = [0, 1, 2, 3, 4, 5].map((i) => sp.get(look(i)).canvas);
      sp.trim();
      assert.ok(f1.every((c) => c.width > 0 && c.height > 0), `frame 1 lost ${f1.filter((c) => !c.width).length} of its own sprites`);
      assert.equal(sp.stats().bytes, 6 * one, 'frame 1 holds its six looks');
      // frame 2 needs the same six: all hits, nothing painted again, nothing taken back
      sp.frame();
      const m0 = sp.stats().misses, f2 = [0, 1, 2, 3, 4, 5].map((i) => sp.get(look(i)).canvas);
      sp.trim();
      assert.equal(sp.stats().misses, m0, 'frame 2 painted a look frame 1 had');
      assert.ok(f2.every((c, i) => c === f1[i] && c.width > 0), 'frame 2 lost a sprite it draws');
      // frame 3 needs two of them, both hits: nothing is painted, so trim() alone takes the cache back to
      // its budget, the least recently used first (0, 1, 3), and never frame 3's own
      sp.frame();
      const f3 = [5, 2].map((i) => sp.get(look(i)).canvas);
      assert.equal(sp.stats().bytes, 6 * one, 'a hit evicted a look');
      sp.trim();
      assert.equal(sp.stats().bytes, 3 * one, `frame 3 holds ${sp.stats().bytes} bytes after trim() (budget ${3 * one + 1})`);
      assert.ok(f3.every((c) => c.width > 0), 'frame 3 lost a sprite it draws');
      assert.ok([0, 1, 3].every((i) => f1[i].width === 0) && f1[4].width > 0, 'trim() did not evict the least recently used looks first');
      // frame 4: a new look's miss evicts the least recently used look of an earlier frame (4), and the
      // cache stays within its budget
      sp.frame();
      const nw = sp.get(look(7)).canvas, again = sp.get(look(2)).canvas;
      sp.trim();
      assert.ok(f1[4].width === 0 && f1[5].width > 0, 'the miss did not evict the least recently used look');
      assert.ok(nw.width > 0 && again === f1[2] && again.width > 0, 'frame 4 lost a sprite it draws');
      assert.equal(sp.stats().bytes, 3 * one, `${sp.stats().bytes} bytes after frame 4`);
    } finally {
      if (had) Object.defineProperty(globalThis, 'document', had); else delete globalThis.document;
    }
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
  // (task C8f) the release settled before a pan is timed. The release lets go of the arena's caches (tens of MB of
  // canvases at DPR 2) and the pan's first frame makes them again, and the collector that work starts finished its
  // marking inside the bakes of the frames after (V8's GC trace beside the bake timer, 2026-11-21: a 2.4 and a 2.6 ms
  // pause inside 3.1 and 3.4 ms bakes, alone and in a full suite, where a bake takes 0.2 to 0.7 ms). So one draw where
  // the pan starts that bakes no tile (o.qaNoBake: the frame's caches made again, as the pan's first frame would make
  // them), then window.gc() (c8's Chrome is opened with exposeGc). The bakes' own garbage is still collected wherever
  // it falls, and a bake's own work (its canvas's first paint included) is timed as before
  L.panSettle = () => {
    L.draw('game', PAN.id, PAN.vw, PAN.vh, PAN.dpr, 0, L.gameO(PAN.id, PAN.W, { qaNoBake: true }), { x: PAN.x, y: 0.5, z: 1 });
    if (typeof window.gc !== 'function') return false;
    window.gc();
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
      max: b.length ? b[b.length - 1] : 0, worst: s.slice(-3).reverse().map((r) => `${r[1]} ${r[0].toFixed(1)} ms (frame ${r[2]})`).join(', '), odd: PAN.odd, canvases: PAN.canvases, waiting: PAN.sawWaiting, bytes: A.cacheBytes(), span: PAN.x1 - PAN.x0,
      timed: PAN.bakes.map((r) => [r[0], r[1], r[2]]) };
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
  const cdp = await openChrome({ exposeGc: true });   // window.gc for C8.panSettle (task C8f)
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
      const BAKE_PANS = 6;   // the fresh pans the bake budget's percentile is taken over (task C8f)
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
        assert.ok(await ev('C8.panSettle()'), `${at}: the collector did not run before the pan (no window.gc: c8's Chrome is opened with exposeGc)`);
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
        // THE BAKE BUDGET (spec 6.13: a tile baked in at most 2 ms; task C8f, ruling C10-N33 (8)). One pan times 20
        // to 26 bakes and cut steps, so its 95th percentile was its slowest or second-slowest call, and one stall of
        // the machine inside one bake failed it: 2.7, 2.1 and 3.6 ms in three full suites, 3.4 ms alone (a bake with no
        // collection near it, the Mac's memory under pressure), against a median bake of 0.2 ms. The percentile is taken over
        // BAKE_PANS fresh pans instead (memory rule: percentiles over many fresh runs, never one slow call): this
        // one, out and back, and the rest out, each from its own release, settled as above
        const timed = two.timed.map((x) => [x[0], x[1], `pan 1 frame ${x[2]}`]);
        for (let r = 2; r <= BAKE_PANS; r++) {
          await ev(`C8.panBegin(${JSON.stringify(id)}, ${vw}, ${vh}, 2, 1)`);
          assert.ok(await ev('C8.panSettle()'), `${at}: the collector did not run before fresh pan ${r}`);
          while (!(await ev('C8.panRun(600, 1333, {}, false)')).done);
          const p = await ev('C8.panState()');
          assert.ok(p.maxBaked <= 1 && p.odd === 0 && p.bakes > 0, `${at}: fresh pan ${r}: ${p.maxBaked} bakes and cut steps in one frame, ${p.odd} frames where the count and the timer disagree, ${p.bakes} timed`);
          timed.push(...p.timed.map((x) => [x[0], x[1], `pan ${r} frame ${x[2]}`]));
        }
        timed.sort((p, q) => p[0] - q[0]);
        const p95 = timed[Math.min(timed.length - 1, Math.floor(timed.length * 0.95))][0], longest = timed.slice(-3).reverse().map((x) => `${x[1]} ${x[0].toFixed(1)} ms (${x[2]})`).join(', ');
        assert.ok(p95 <= 2, `${at}: p95 bake ${p95.toFixed(2)} ms (at most 2; ${timed.length} bakes and cut steps over ${BAKE_PANS} fresh pans, the longest ${longest})`);
        console.log(`  note -- ${at}: ${(two.bytes / 1048576).toFixed(1)} MB cached, ${two.bakes} bakes and cut steps in the first pan (${two.cuts} cut steps since the release), ${timed.length} over ${BAKE_PANS} fresh pans: p95 ${p95.toFixed(2)} ms, the longest ${longest}`);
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

// The c10 page helpers, installed once per page as window.C10 (sent as source text). 'game'
// draws with the game's copy (this window), 'appr' with the frozen hand-off (the APPROVED
// iframe). Every canvas is made here.
function pageLib10(cfg) {
  const { WFW, WH, OPEN } = cfg;
  const SIDES = { game: window, appr: window.APPROVED };
  const CV = { game: document.createElement('canvas'), appr: window.APPROVED.document.createElement('canvas') };
  const L = { CV, POSES: {} };
  const ctxOf = (side, w, h) => {
    const c = CV[side];
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d', { willReadFrequently: true });
    g.reset();
    return g;
  };
  const data = (side) => { const c = CV[side]; return c.getContext('2d').getImageData(0, 0, c.width, c.height).data; };
  const hash = (side) => { const d = data(side); let h = 0x811c9dc5; for (let i = 0; i < d.length; i++) { h ^= d[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
  const Bof = (side, id) => SIDES[side].WB_BOSSES[id];
  const same = (draw) => { const hs = {}; for (const side of ['game', 'appr']) { draw(side); hs[side] = hash(side); } return hs.game === hs.appr; };
  L.load = async () => {
    L.SCRIPT = await import('/wb/boss-script.js');
    L.GROUND = await import('/wb/arena-ground.js');
    L.CAM = await import('/wb/wb-camera.js');
    L.CINE = await import('/wb/wb-cinema.js');
    return true;
  };
  // the approved frame's projection (874 x 402, U), the script's frame fractions onto it, and the boss's
  // arena's ground (P.ground, the attacks' and the Scorpion's camera's)
  const groundOf = (id) => (x01) => L.GROUND.groundY01(Bof('game', id).arena, x01);
  const PF = (w, h, id) => ({ x: (x01) => x01 * w, y: (y01) => y01 * h, u: Math.min(0.08 * h, 0.0368 * w), ground: groundOf(id) });
  // the script header's drawing-side rule (boss-script.js, ruling C10-N2), read here on its own. A
  // Cratermaw-shaped pose: x = x01 w, groundY = groundY01 h, u, alt x u, hp 1, reduced. The Scorpion's: its
  // root in boss units of the world camera, on the ground at the frame's middle; the camera is the module's
  // own camFor of x = that point's x, groundY = its y, u (the header's cam), hp 1, reduced. The Hydra's: a
  // Cratermaw-shaped pose whose body pose (pose) carries hp 1 and reduced on a copy (drawPose reads them there).
  // Stormwing's: x = x01 w, groundY = groundY01 h, u, vx x u, alt as it is (hover units), hp 1, reduced
  const conv = (id, a, P, red) => {
    const s = {};
    if (id === 'stormwing') {
      for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01') s[k] = a[k];
      s.x = P.x(a.x01); s.groundY = P.y(a.groundY01); s.u = P.u;
      if (a.vx !== undefined) s.vx = a.vx * P.u;
      s.hp = 1; s.reduced = !!red;
      return s;
    }
    if (id === 'hydra') {
      for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01' && k !== 'pose') s[k] = a[k];
      s.x = P.x(a.x01); s.groundY = P.y(a.groundY01); s.u = P.u;
      s.hp = 1; s.reduced = !!red;
      s.pose = Object.assign({}, a.pose, { hp: 1, reduced: !!red });
      return s;
    }
    if (id === 'scorpion') {
      Object.assign(s, a);
      s.x = P.x(0.5); s.groundY = P.y(P.ground(0.5)); s.u = P.u;
      s.hp = 1; s.reduced = !!red;
      return s;
    }
    for (const k of Object.keys(a)) if (k !== 'x01' && k !== 'groundY01') s[k] = a[k];
    s.x = P.x(a.x01); s.groundY = P.y(a.groundY01); s.u = P.u;
    if (a.alt !== undefined) s.alt = a.alt * P.u;
    s.hp = 1; s.reduced = !!red;
    return s;
  };
  // the pose's ground point in P's px: a Cratermaw-shaped pose's x01 / groundY01, else the module's own
  // groundPoint (the Scorpion's poses have none: ledger note on P17/C10/C15)
  const gpOf = (id, a, P) => (a.x01 !== undefined ? { x: P.x(a.x01), y: P.y(a.groundY01) } : Bof('game', id).groundPoint({ game: true, pose: a, P }));

  // ---- the hand-off's paths, unchanged ----
  L.scenes = (id, view, ts, red, ground) => {
    const bad = [];
    for (const t of ts) {
      const ok = same((side) => {
        const g = ctxOf(side, 874, 402), o = { reduced: red };
        if (ground) o.ground = SIDES[side].WB_ARENAS[Bof(side, id).arena].ground;
        Bof(side, id).scene(g, 874, 402, t, view, o);
      });
      if (!ok) bad.push(t);
    }
    return { n: ts.length, bad };
  };
  // the approved scenes' own poses (the frozen copy's WB_POSE_PROBE, which the game's copy no longer has)
  L.probe = (id, view, ts) => {
    const W = window.APPROVED, B = Bof('appr', id), g = ctxOf('appr', 874, 402);
    W.WB_POSE_PROBE = [];
    let got;
    try { for (const t of ts) B.scene(g, 874, 402, t, view, {}); } finally { got = W.WB_POSE_PROBE; delete W.WB_POSE_PROBE; }
    (L.POSES[id] = L.POSES[id] || []).push(...got.filter((e) => e.id === id));
    return got.length;
  };
  L.bodies = (id) => {
    const bad = [];
    let n = 0;
    for (const e of L.POSES[id]) for (const red of [false, true]) {
      const s = Object.assign({}, e.s, { reduced: red });
      n++;
      if (!same((side) => { const B = Bof(side, id); (e.mega ? B.drawMega : B.draw)(ctxOf(side, 874, 402), s); })) bad.push({ mega: e.mega, t: e.s.t, red });
    }
    // the minion, as the approved scenes pose it
    for (const face of [-1, 1]) for (const act of ['move', 'attack']) for (const t of [0, 1.3, 4.7]) for (const red of [false, true]) {
      const s = { t, x: 300 + 200 * face, groundY: 330, u: 32.16, face, act, hp: t > 4 ? 0.4 : 1, phase: 2, reduced: red, pitch: act === 'attack' ? -0.07 : 0 };
      n++;
      if (!same((side) => Bof(side, id).drawMinion(ctxOf(side, 874, 402), s))) bad.push({ minion: true, face, act, t, red });
    }
    return { n, bad };
  };
  L.fusions = (id, ts) => {
    const bad = [];
    for (const t of ts) for (const o of [{}, { game: true }, { reduced: true }, { game: true, reduced: true }]) {
      if (!same((side) => Bof(side, id).fusion(ctxOf(side, 874, 402), 874, 402, t, Object.assign({}, o)))) bad.push({ t, o });
    }
    return { n: ts.length * 4, bad };
  };
  L.cines = (id, step) => {
    const bad = [];
    let n = 0;
    const picks = [], P = L.POSES[id];
    for (const mega of [false, true]) { const l = P.filter((e) => e.mega === mega); for (let i = 0; i < 4; i++) picks.push(l[Math.floor(i * l.length / 4)]); }
    for (const e of picks) for (const kind of ['entrance', 'finale', 'escape']) for (const red of [false, true]) for (let k = 0; k <= 1 + 1e-9; k += step) {
      const s = Object.assign({}, e.s, { reduced: red });
      n++;
      if (!same((side) => Bof(side, id)[kind](ctxOf(side, 874, 402), s, k))) bad.push({ kind, mega: e.mega, red, k });
    }
    return { n, bad };
  };

  // ---- the boss script's pose draws the approved body ----
  L.fromScript = (id, list) => {
    const P = PF(874, 402, id), bad = [];
    for (const a of list) {
      const ok = same((side) => {
        const g = ctxOf(side, 874, 402), B = Bof(side, id);
        if (side === 'game') (a.mega ? B.drawMega : B.draw)(g, { game: true, pose: a, P });
        else (a.mega ? B.drawMega : B.draw)(g, conv(id, a, P, false));
      });
      if (!ok) bad.push({ t: a.t, size: a.size, mega: !!a.mega });
    }
    return { n: list.length, bad };
  };
  // the renderers through s.game: the same pixels as the approved renderer given the converted pose
  L.cinesFromScript = (id, list, step) => {
    const P = PF(874, 402, id), bad = [];
    let n = 0;
    for (const a of list) for (const kind of ['entrance', 'finale', 'escape']) for (let k = 0; k <= 1 + 1e-9; k += step) {
      n++;
      const ok = same((side) => {
        const g = ctxOf(side, 874, 402), B = Bof(side, id);
        if (side === 'game') B[kind](g, { game: true, pose: a, P }, k); else B[kind](g, conv(id, a, P, false), k);
      });
      if (!ok) bad.push({ kind, k, mega: !!a.mega });
    }
    return { n, bad };
  };

  // ---- the attacks, DERIVED from a record the script also reads ----
  L.attack = (id, recs, a, from, arena, tanks) => {
    const w = 874, h = 402, B = Bof('game', id), A = B.attacks[a.weapon];
    const s = L.SCRIPT.createScript({ bossId: id, seed: 7, openAt: OPEN });
    for (const r of recs) L.SCRIPT.applyRecord(s, r);
    const Tk = (a.impactAt - a.t0) / 1000, F = PF(w, h, id);
    const fr = from || L.SCRIPT.artPoseAt(s, a.t0 + A.release * (a.impactAt - a.t0));
    const P = (layer) => ({ x: F.x, y: F.y, u: F.u, ground: (x01) => L.GROUND.groundY01(arena, x01), from: fr, layer, reduced: false, quality: 2, at: (kk) => L.SCRIPT.artPoseAt(s, a.t0 + kk * 1000), ...(tanks ? { tanks } : {}) });
    const cols = new Uint8Array(w);
    let frames = 0;
    for (let i = 0, k = 0; k <= Tk + 2.5; i++, k = i * 0.05) {
      const g = ctxOf('game', w, h);
      for (const layer of ['back', 'front']) A.draw(g, a, k, P(layer));
      const d = data('game');
      let any = 0;
      for (let p = 0, j = 3; p < w * h; p++, j += 4) if (d[j] > 8) { cols[p % w] = 1; any = 1; }
      frames += any;
    }
    const runs = [];
    for (let x = 0; x < w; x++) if (cols[x] && (x === 0 || !cols[x - 1])) { let e = x; while (e + 1 < w && cols[e + 1]) e++; runs.push([x, e + 1]); }
    return { runs, frames, u: F.u };
  };
  // the spy: text and demo tanks drawn by the game's copy (this window) while it is on
  let SPY = null;
  L.spyOn = () => {
    const C2 = CanvasRenderingContext2D.prototype, of = C2.fillText, os = C2.strokeText, ot = window.WB_drawTank;
    const n = { fillText: 0, strokeText: 0, WB_drawTank: 0 };
    C2.fillText = function () { n.fillText++; return of.apply(this, arguments); };
    C2.strokeText = function () { n.strokeText++; return os.apply(this, arguments); };
    window.WB_drawTank = function () { n.WB_drawTank++; return ot.apply(this, arguments); };
    SPY = { n, off: () => { C2.fillText = of; C2.strokeText = os; window.WB_drawTank = ot; } };
    return typeof ot === 'function';
  };
  L.spyOff = () => { const r = SPY.n; SPY.off(); SPY = null; return r; };
  L.gamePaths = (id, list, step) => {
    const P = PF(874, 402, id), B = Bof('game', id);
    for (const a of list) {
      (a.mega ? B.drawMega : B.draw)(ctxOf('game', 874, 402), { game: true, pose: a, P });
      for (const kind of ['entrance', 'finale', 'escape']) for (let k = 0; k <= 1 + 1e-9; k += step) B[kind](ctxOf('game', 874, 402), { game: true, pose: a, P }, k);
    }
    for (const face of [-1, 1]) B.drawMinion(ctxOf('game', 874, 402), { t: 1, x: 400, groundY: 330, u: P.u, face, act: 'attack', hp: 1, phase: 2 });
    for (let t = 0; t <= 6; t += 0.25) B.fusion(ctxOf('game', 874, 402), 874, 402, t, { game: true });
    return true;
  };

  // ---- the cinema under the camera's boss framing ----
  // the bounding box of what is drawn (alpha > 8) on the game canvas: [x0, x1, y0, y1] in canvas px, or null
  const bbox = (w, h) => {
    const d = data('game');
    let x0 = w, x1 = -1, y0 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      let a = -1, b = -1;
      for (let x = 0; x < w; x++) if (d[row + x * 4 + 3] > 8) { a = x; break; }
      if (a < 0) continue;
      for (let x = w - 1; x >= a; x--) if (d[row + x * 4 + 3] > 8) { b = x; break; }
      if (y0 < 0) y0 = y;
      y1 = y; if (a < x0) x0 = a; if (b > x1) x1 = b;
    }
    return y0 < 0 ? null : [x0, x1 + 1, y0, y1 + 1];
  };
  const WIN = { entrance: [0.5, 1], finale: [0, 0.7], escape: [0, 0.5] };   // what animBounds reaches over
  L.cinema = (id, a, vw, vh, size, kinds) => {
    const B = Bof('game', id), F = window.WB_GEOM.fitFrame(vw, vh), mx = Math.round(vw * 0.25), my = Math.round(vh * 0.5), cw = vw + 2 * mx, ch = vh + 2 * my;
    const out = { kinds: {} };
    for (const kind of kinds) {
      // the game's own cinema framing (C15): bossFraming from animBounds, its bottom at the boss's reach
      const b = B.animBounds(kind, size, !!a.mega);
      const c = L.CINE.cineFraming({ B, bossId: id, kind, pose: a, size, F, vw, vh });
      const P = { x: (x01) => F.ox + F.fw / 2 + (x01 - c.x) * F.fw * c.z, y: (y01) => F.oy + F.fh / 2 + (y01 - c.y) * F.fh * c.z, u: F.U * c.z, ground: groundOf(id) };
      const ga = gpOf(id, a, P), ax = ga.x, ay = ga.y, box = [ax - b.l * P.u, ax + b.r * P.u, ay - b.top * P.u];
      const r = { c, F: { fw: F.fw, fh: F.fh, ox: F.ox, oy: F.oy, U: F.U }, body: [], full: [], frames: 0 };
      const [k0, k1] = WIN[kind];
      for (let i = 0, k = k0; k <= k1 + 1e-9; i++, k = k0 + i * 0.1 / B[kind + 'Length']) {
        for (const fx of [false, true]) {
          window.WB_ANIM_FX = fx ? undefined : false;
          try {
            const g = ctxOf('game', cw, ch);
            g.setTransform(1, 0, 0, 1, mx, my);
            B[kind](g, { game: true, pose: a, P }, k);
          } finally { delete window.WB_ANIM_FX; }
          const q = bbox(cw, ch);
          if (!q) continue;
          const v = [q[0] - mx, q[1] - mx, q[2] - my, q[3] - my];
          if (!fx) { r.frames++; if (v[0] < -1 || v[1] > vw + 1 || v[2] < -1 || v[3] > vh + 1) r.body.push({ k: +k.toFixed(4), box: v.map(Math.round) }); }
          else if (v[0] < box[0] - 1 || v[1] > box[1] + 1 || v[2] < box[2] - 1) r.full.push({ k: +k.toFixed(4), box: v.map(Math.round), reach: box.map(Math.round) });
        }
      }
      out.kinds[kind] = r;
    }
    return out;
  };

  // ---- comfort: whites, light and the reduced sequences' changes ----
  const LUT = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const v = i / 255; LUT[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  L.sequence = (id, a, kind, red, fps) => {
    const B = Bof('game', id), w = 874, h = 402, P = PF(w, h, id), len = B[kind + 'Length'], n = Math.round(len * fps);
    const frames = [];
    for (let f = 0; f <= n; f++) {
      const k = f / n, g = ctxOf('game', w, h);
      g.fillStyle = '#05070f'; g.fillRect(0, 0, w, h);
      B[kind](g, { game: true, pose: a, P, reduced: red }, k);
      const d = data('game');
      let whites = 0, lum = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255) whites++;
        lum += 0.2126 * LUT[d[i]] + 0.7152 * LUT[d[i + 1]] + 0.0722 * LUT[d[i + 2]];
      }
      frames.push({ k, whites, lum: lum / (w * h) });
    }
    return frames;
  };
  // Plan P's approved reduced-motion rule (P12 'reduced'): under s.reduced the union box of everything drawn
  // over the animation stays inside the start pose's box (the landing pose's, for an entrance) grown by 0.5 u.
  // Every box is Plan P's key box (renderers.mjs keyBox, the rule the P12 check measured with; ruling C10-N17
  // (4)): drawn over the magenta key #ff00ff, the bounds of the pixels that differ from it by more than 40 in a
  // channel. A glow too faint to tell from the key is not drawn there, as the approved check saw it. (The rule
  // is stated here, not loaded from renderers.mjs: the preview's tree is outside the repository.)
  const keyBox = (w, h) => {
    const d = data('game');
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      let p = y * w * 4;
      for (let x = 0; x < w; x++, p += 4) {
        if (255 - d[p] > 40 || d[p + 1] > 40 || 255 - d[p + 2] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    return x1 < 0 ? null : [x0, x1 + 1, y0, y1 + 1];
  };
  L.reducedBox = (id, a, kind, fps) => {
    const B = Bof('game', id), w = 874, h = 402, P = PF(w, h, id), mx = 437, my = 402, cw = w + 2 * mx, ch = h + 2 * my, n = Math.round(B[kind + 'Length'] * fps);
    const frame = (k) => {
      const g = ctxOf('game', cw, ch);
      g.fillStyle = '#ff00ff'; g.fillRect(0, 0, cw, ch);
      g.setTransform(1, 0, 0, 1, mx, my); B[kind](g, { game: true, pose: a, P, reduced: true }, k);
      return keyBox(cw, ch);
    };
    const b0 = frame(kind === 'entrance' ? 1 : 0);
    let U = null;
    for (let f = 0; f <= n; f++) { const q = frame(f / n); if (q) U = U ? [Math.min(U[0], q[0]), Math.max(U[1], q[1]), Math.min(U[2], q[2]), Math.max(U[3], q[3])] : q; }
    return { b0, U, u: P.u, cw, ch };
  };

  // ---- the finale's particles at each detail level (ruling C10-N5) ----
  L.tally = (id, a, ks, cines) => {
    const B = Bof('game', id), P = PF(874, 402, id), out = [];
    for (const k of ks) {
      const row = { k, by: {} };
      for (const cine of cines) {
        window.WB_ANIM_TALLY = [];
        let r;
        try { r = B.finale(ctxOf('game', 874, 402), { game: true, pose: a, P, cine }, k); } finally { row.by[cine] = { particles: r ? r.particles : null, bursts: window.WB_ANIM_TALLY }; delete window.WB_ANIM_TALLY; }
      }
      out.push(row);
    }
    return out;
  };
  // s.cine 0.35 / 0.6 draw exactly what s.quality 0 / 1 draw
  L.cineIsQuality = (id, a, ks) => {
    const B = Bof('game', id), P = PF(874, 402, id), bad = [];
    for (const k of ks) for (const [cine, q] of [[0.35, 0], [0.6, 1], [1, 2]]) {
      B.finale(ctxOf('game', 874, 402), { game: true, pose: a, P, cine }, k); const h1 = hash('game');
      B.finale(ctxOf('game', 874, 402), { game: true, pose: a, P, quality: q }, k); const h2 = hash('game');
      if (h1 !== h2) bad.push({ k, cine });
    }
    return bad;
  };

  // ---- the attacks' particles at each detail level (ruling C10-N11) ----
  // One weapon's attack, drawn as L.attack draws it, at P.quality 2, 1 and 0 and with no P.quality, frame by
  // frame: each burst's particle count after its thinning (the module's WB_ATK_TALLY, one entry a burst), and
  // the frames where no P.quality draws other pixels than P.quality 2
  L.atkTally = (id, recs, a, from, arena, tanks) => {
    const w = 874, h = 402, B = Bof('game', id), A = B.attacks[a.weapon];
    const s = L.SCRIPT.createScript({ bossId: id, seed: 7, openAt: OPEN });
    for (const r of recs) L.SCRIPT.applyRecord(s, r);
    const Tk = (a.impactAt - a.t0) / 1000, F = PF(w, h, id);
    const fr = from || L.SCRIPT.artPoseAt(s, a.t0 + A.release * (a.impactAt - a.t0));
    const by = { 2: [], 1: [], 0: [], none: [] }, bad = [];
    for (let i = 0, k = 0; k <= Tk + 2.5; i++, k = i * 0.05) {
      const hs = {};
      for (const q of [2, 1, 0, 'none']) {
        const g = ctxOf('game', w, h);
        window.WB_ATK_TALLY = [];
        try {
          for (const layer of ['back', 'front']) {
            const P = { x: F.x, y: F.y, u: F.u, ground: (x01) => L.GROUND.groundY01(arena, x01), from: fr, layer, reduced: false, at: (kk) => L.SCRIPT.artPoseAt(s, a.t0 + kk * 1000), ...(tanks ? { tanks } : {}) };
            if (q !== 'none') P.quality = q;
            A.draw(g, a, k, P);
          }
          by[q].push(window.WB_ATK_TALLY);
        } finally { delete window.WB_ATK_TALLY; }
        hs[q] = hash('game');
      }
      if (hs.none !== hs[2]) bad.push(k);
    }
    return { by, bad };
  };
  // the fusion's thinning (ruling C10-N12): o.cine 1 draws the default frame, o.cine 0.6 / 0.35 draw what
  // o.quality 1 / 0 draw, and some frames thin
  L.fusionDetail = (id, ts) => {
    const B = Bof('game', id), bad = [];
    let thinned = 0;
    for (const t of ts) {
      const h = {};
      for (const [k, o] of [['d', {}], ['c1', { cine: 1 }], ['c06', { cine: 0.6 }], ['q1', { quality: 1 }], ['c035', { cine: 0.35 }], ['q0', { quality: 0 }]]) {
        B.fusion(ctxOf('game', 874, 402), 874, 402, t, Object.assign({ reduced: false }, o));
        h[k] = hash('game');
      }
      if (h.c1 !== h.d || h.c06 !== h.q1 || h.c035 !== h.q0) bad.push(t);
      if (h.c035 !== h.d) thinned++;
    }
    return { bad, thinned };
  };

  // ---- the sinking boss's ground clip (ruling C10-N13 A12) ----
  // The game's draw of pose a in world units (x01 x WB_FW, y01 x WB_H, the frame poseAt's clip is in): the y
  // of every point on the module's clipAboveGround line (the clip path that starts with two points at
  // y -1e5), or null when the draw clips no such path
  const lineOf = (draw) => {
    const C2 = CanvasRenderingContext2D.prototype, keep = { beginPath: C2.beginPath, moveTo: C2.moveTo, lineTo: C2.lineTo, clip: C2.clip };
    let path = [], line = null;
    C2.beginPath = function () { path = []; return keep.beginPath.apply(this, arguments); };
    C2.moveTo = function (x, y) { path.push(y); return keep.moveTo.apply(this, arguments); };
    C2.lineTo = function (x, y) { path.push(y); return keep.lineTo.apply(this, arguments); };
    C2.clip = function () { if (line === null && path.length > 2 && path[0] === -1e5 && path[1] === -1e5) line = path.slice(2); return keep.clip.apply(this, arguments); };
    try { draw(); } finally { Object.assign(C2, keep); }
    return line;
  };
  const worldP = (id) => ({ x: (x01) => x01 * WFW, y: (y01) => y01 * WH, u: cfg.U, ground: groundOf(id) });
  L.clipLine = (id, a) => lineOf(() => {
    const B = Bof('game', id), s = { game: true, pose: a, P: worldP(id) };
    (a.mega ? B.drawMega : B.draw)(ctxOf('game', 874, 402), s);
  });
  // ruling C10-N16 (1): the single-bone pass (s.qaBone a bone id, drawn alone on the canvas it is given) of a
  // Cratermaw-shaped pose in the world, at 16 world units a pixel with its ground point at (400, 700): the
  // module's clip line as clipLine finds it, its solid px, and those of them below world y clipY
  L.boneSink = (id, a, bone, clipY) => {
    const B = Bof('game', id), W = 800, H = 1000, tx = 400 - a.x01 * WFW / 16, ty = 700 - a.groundY01 * WH / 16;
    const g = ctxOf('game', W, H);
    const line = lineOf(() => { g.setTransform(1 / 16, 0, 0, 1 / 16, tx, ty); (a.mega ? B.drawMega : B.draw)(g, { game: true, pose: a, P: worldP(id), qaBone: bone }); });
    const d = data('game'), cut = ty + clipY / 16;
    let solid = 0, below = 0;
    for (let i = 0, j = 3; i < W * H; i++, j += 4) if (d[j] >= 128) { solid++; if (Math.floor(i / W) + 0.5 > cut) below++; }
    return { line, solid, below };
  };
  window.C10 = L;
  return true;
}

if (C10_FILE || C10_RUN.length) {
  const srv = await startServer();
  const cdp = await openChrome();
  const ev = (expr) => cdp.ev(expr);
  const J = JSON.stringify;
  const U = Math.min(0.08 * WB_H, 0.0368 * WB_FW);
  const HS = await import('../tools/worldboss/hitshapes.mjs');
  const fresh = async () => {
    await artHarness(cdp, srv.port, { bosses: C10_RUN, tank: true });
    await ev(`(${pageLib10.toString()})(${J({ WFW: WB_FW, WH: WB_H, OPEN: C10_OPEN, U })})`);
    await ev('C10.load()');
  };
  // the boss script's art poses: the probe views' records at S, M and L (30 of each view's loop) and the mega view's
  const SAMPLES = Object.fromEntries(C10_RUN.map((id) => [id, HS.samples(id)]));
  const probeList = (id, src, size, n) => { const l = SAMPLES[id].out.filter((s) => s.src === src && (size == null || s.size === size)); return Array.from({ length: Math.min(n, l.length) }, (_, i) => l[Math.floor(i * l.length / Math.min(n, l.length))].a); };
  const scriptPoses = (id, n) => ['p1', 'p2', 'p3'].flatMap((v) => HS.SIZES.flatMap((z) => probeList(id, 'probe ' + v, z, n))).concat(HS.SIZES.flatMap((z) => probeList(id, 'probe mega', z, n)));
  try {
    if (C10_RUN.length) await t('c10 the bosses are the hand-off\'s bosses', async () => {
      await fresh();
      const e0 = cdp.errors.length;
      for (const id of C10_RUN) {
        for (const view of ['p1', 'p2', 'p3', 'minion', 'mega']) {
          const ts = Array.from({ length: 240 }, (_, i) => i / 20);
          for (const red of [false, true]) {
            const r = await ev(`C10.scenes(${J(id)}, ${J(view)}, ${J(red ? ts.filter((_, i) => i % 6 === 0) : ts)}, ${red}, false)`);
            assert.deepEqual(r.bad, [], `${id} scene ${view}${red ? ' reduced' : ''}: the game's frames differ from the hand-off's at t`);
          }
          const r = await ev(`C10.scenes(${J(id)}, ${J(view)}, ${J(ts.filter((_, i) => i % 4 === 1))}, false, true)`);
          assert.deepEqual(r.bad, [], `${id} scene ${view} on its arena's ground: the game's frames differ from the hand-off's at t`);
          if (view !== 'minion') await ev(`C10.probe(${J(id)}, ${J(view)}, ${J(ts.filter((_, i) => i % 8 === 3))})`);
        }
        const b = await ev(`C10.bodies(${J(id)})`);
        assert.ok(b.n >= 100, `${id}: only ${b.n} bodies compared`);
        assert.deepEqual(b.bad, [], `${id} draw / drawMega / drawMinion differ from the hand-off's`);
        const f = await ev(`C10.fusions(${J(id)}, ${J(Array.from({ length: 61 }, (_, i) => i / 10))})`);
        assert.deepEqual(f.bad, [], `${id} fusion differs from the hand-off's`);
        const c = await ev(`C10.cines(${J(id)}, ${1 / 24})`);
        assert.deepEqual(c.bad, [], `${id} entrance / finale / escape differ from the hand-off's`);
      }
      assert.deepEqual(cdp.errors.slice(e0), [], 'page errors');
    });

    if (C10_RUN.length) await t('c10 the bosses draw from the boss script', async () => {
      await fresh();
      for (const id of C10_RUN) {
        const list = scriptPoses(id, 30);
        assert.ok(list.length >= 300, `${id}: only ${list.length} script poses`);
        const r = await ev(`C10.fromScript(${J(id)}, ${J(list)})`);
        assert.deepEqual(r.bad.slice(0, 5), [], `${id}: ${r.bad.length} of ${r.n} script poses draw other pixels than the hand-off's draw of the same pose`);
        const c = await ev(`C10.cinesFromScript(${J(id)}, ${J(scriptPoses(id, 2))}, ${1 / 12})`);
        assert.deepEqual(c.bad.slice(0, 5), [], `${id}: ${c.bad.length} of ${c.n} cinema frames through s.game differ from the hand-off's`);
      }
    });

    if (C10_RUN.length) await t('c10 attacks draw by the server\'s weapon ids', async () => {
      await fresh();
      for (const id of C10_RUN) {
        assert.ok(await ev('C10.spyOn()'), 'no WB_drawTank to spy on');
        let spied;
        try {
          for (const w of weaponIds(id)) {
            const f = c10Fight(id, w), r = await ev(`C10.attack(${J(id)}, ${J(f.recs)}, ${J(f.a)}, ${J(f.from || null)}, ${J(BOSSES[id].arena)}, ${J(f.tanks || null)})`);
            assert.ok(r.frames > 0, `${id} ${w}: drew nothing`);
            const px = (wx) => x01Of(wx) * 874;
            // a chain's marker is its tank's: where that tank stands
            const want = f.a.markers.length ? f.a.markers.map((m) => (m.k === 'strip' || m.k === 'line' ? [px(Math.min(m.x0, m.x1)), px(Math.max(m.x0, m.x1))] : m.k === 'beam' ? [px(m.x - m.w / 2), px(m.x + m.w / 2)] : m.k === 'chain' ? ((q) => [q.x01 * 874, q.x01 * 874])(f.tanks.find((q) => q.h === m.h)) : [px(m.x - m.r), px(m.x + m.r)]))
              : [[f.from.x01 * 874 - 3 * r.u, f.from.x01 * 874 + 3 * r.u]];
            for (const [lo, hi] of want) assert.ok(r.runs.some(([a, b]) => b >= lo - r.u && a <= hi + r.u), `${id} ${w}: nothing drawn near its marker (${lo.toFixed(0)}-${hi.toFixed(0)} px; drawn ${J(r.runs)})`);
          }
          await ev(`C10.gamePaths(${J(id)}, ${J(scriptPoses(id, 3))}, ${1 / 8})`);
        } finally { spied = await ev('C10.spyOff()'); }
        assert.deepEqual(spied, { fillText: 0, strokeText: 0, WB_drawTank: 0 }, `${id}: the game paths drew text or demo tanks`);
      }
      assert.deepEqual(cdp.errors, [], 'page errors');
    });

    if (C10_RUN.length) await t('c10 the cinema keeps the boss whole', async () => {
      await fresh();
      // a sample's facing: a Cratermaw-shaped pose's face, else its key's side (the Scorpion's poses have none)
      const faceOf = (s) => (s.a.face !== undefined ? s.a.face : s.key.endsWith('-l') ? -1 : 1);
      for (const id of C10_RUN) {
        const arena = BOSSES[id].arena, lanes = [-1, 1].flatMap((sd) => Array.from({ length: 25 }, (_, i) => x01Of(laneX(arena, sd, i + 1))));
        // the entrance lands on the fight's opening pose (the script's at the clock's start, each size); the
        // finale and the escape start from a fight pose: two of each form, one facing each way, from the probe
        const starts = [];
        for (const z of HS.SIZES) {
          const sc = createScript({ bossId: id, seed: 7, openAt: C10_OPEN });
          applyRecord(sc, { kind: 'size', size: z, at: C10_OPEN });
          const a0 = artPoseAt(sc, C10_START + 1);
          starts.push([a0, z, ['entrance'], a0.face !== undefined ? a0.face : 'as it opens']);
          for (const face of [-1, 1]) { const l = SAMPLES[id].out.filter((s) => s.src === 'probe p1' && s.size === z && faceOf(s) === face && !s.key.startsWith('burrow')); starts.push([l[Math.floor(l.length / 2)].a, z, ['finale', 'escape'], face]); }
        }
        for (const face of [-1, 1]) { const l = SAMPLES[id].out.filter((s) => s.src === 'probe mega' && faceOf(s) === face); if (l.length) starts.push([l[Math.floor(l.length / 2)].a, 'L', ['finale', 'escape'], face]); }
        assert.ok(starts.length >= 10, `${id}: ${starts.length} start poses`);
        // and the full sweep's deepest start of each cell (ruling C10-N10)
        // (a sample's src and clock can name more than one pose, each facing or key: every one is measured)
        for (const [src, at, z, kinds] of C10_REACH_AT[id] || []) {
          const l = SAMPLES[id].out.filter((s) => !s.hidden && s.src === src && s.t === at && (s.mega ? 'L' : s.size) === z);
          assert.ok(l.length, `${id}: no sample ${src} at ${at} of size ${z} (C10_REACH_AT)`);
          for (const sm of l) starts.push([sm.a, z, kinds, faceOf(sm)]);
        }
        let frames = 0;
        const over = {}, below = {}, bottom = {};
        for (const [vw, vh] of [[750, 238], [874, 402], [667, 375]]) for (const [a, z, kinds, face] of starts) {
          const r = await ev(`C10.cinema(${J(id)}, ${J(a)}, ${vw}, ${vh}, ${J(z)}, ${J(kinds)})`);
          for (const [kind, q] of Object.entries(r.kinds)) {
            const at = `${id} ${kind} ${a.mega ? 'mega' : z} facing ${face} at ${vw}x${vh}`;
            frames += q.frames;
            assert.ok(q.frames > 0, `${at}: the body drew nothing`);
            // the boss's sides and top inside the view, as bossFraming frames them from animBounds; its lowest
            // point too, as cineFraming's bottom reach frames it (asserted after the loop, per cell)
            const out = q.body.filter((f) => f.box[0] < -1 || f.box[1] > vw + 1 || f.box[2] < -1);
            assert.deepEqual(out.slice(0, 3), [], `${at}: the body leaves the view at a side or the top (${out.length} frames)`);
            const cell = `${kind} ${a.mega ? 'mega' : z} ${vw}x${vh}`;
            for (const f of q.body) {
              const o = f.box[3] - vh;
              if (o > (bottom[cell] || 1)) bottom[cell] = o;
              if (o > 1) { const b = below[kind] || (below[kind] = { o: 0, n: 0, at: '' }); b.n++; if (o > b.o) { b.o = o; b.at = `${at} k ${f.k}`; } }
            }
            for (const f of q.full) { const o = Math.max(f.reach[0] - f.box[0], f.box[1] - f.reach[1], f.reach[2] - f.box[2]) / (q.F.U * q.c.z); if (!over[kind] || o > over[kind].o) over[kind] = { o, at: `${at} k ${f.k}` }; }
            // every tank at its lane, where the framing shows it, stands whole inside the view
            const X = (x01) => q.F.ox + q.F.fw / 2 + (x01 - q.c.x) * q.F.fw * q.c.z, Y = (y01) => q.F.oy + q.F.fh / 2 + (y01 - q.c.y) * q.F.fh * q.c.z;
            for (const x01 of lanes) {
              const x = X(x01);
              if (x < 0 || x > vw) continue;
              const gy = Y(groundY01(arena, x01));
              assert.ok(gy <= vh + 0.5 && gy - q.F.U * q.c.z >= -0.5, `${at}: the tank at x01 ${x01.toFixed(3)} is cut (ground at ${gy.toFixed(1)} px, height ${(q.F.U * q.c.z).toFixed(1)} px)`);
            }
          }
        }
        assert.ok(frames > 1000, `${id}: only ${frames} cinema frames checked`);
        // what the effects draw past animBounds (the approved reach, measured on the preview's own start poses):
        // for C12's framing, not a failure (the boss itself stays in view above)
        for (const [kind, v] of Object.entries(over)) console.log(`    c10 ${id} ${kind}: the effects reach ${v.o.toFixed(2)} tank heights past animBounds at most (${v.at})`);
        for (const [kind, v] of Object.entries(below)) console.log(`    c10 ${id} ${kind}: the body reaches below the view's bottom in ${v.n} frames, by ${v.o} px at most (${v.at})`);
        // the body's bottom inside the view to 1 px (the sides' tolerance), per kind, form and view: bottom holds
        // each cell that passed it, by its most px
        assert.deepEqual(bottom, {}, `${id}: the body passes the view's bottom in the cinema (ruling C10-N10: no part of the boss is cut)`);
      }
    });

    if (C10_RUN.length) await t('c10 one flash at 2.8 s, only with motion', async () => {
      await fresh();
      // a WCAG-style flash count over the whole frame (c8 comfort's rule): onsets in any 1 s
      const onsets = (lum, fps) => {
        const on = [];
        let dir = 0, ext = lum[0], lo = lum[0], hi = lum[0];
        lum.forEach((v, f) => {
          if (dir === 0) { lo = Math.min(lo, v); hi = Math.max(hi, v); if (hi - lo >= 0.1 && lo < 0.8) { dir = v >= hi ? 1 : -1; ext = v; if (dir > 0) on.push(f / fps); } }
          else if (dir > 0) { if (v > ext) ext = v; else if (ext - v >= 0.1 && v < 0.8) { dir = -1; ext = v; } }
          else if (v < ext) ext = v; else if (v - ext >= 0.1 && ext < 0.8) { dir = 1; ext = v; on.push(f / fps); }
        });
        let worst = 0;
        for (let i = 0; i < on.length; i++) { let n = 0; for (let j = i; j < on.length && on[j] - on[i] < 1; j++) n++; worst = Math.max(worst, n); }
        return worst;
      };
      for (const id of C10_RUN) {
        const M = probeList(id, 'probe p1', 'M', 1)[0], MG = probeList(id, 'probe mega', null, 1)[0];
        for (const [a, form] of [[M, 'M'], [MG, 'mega']]) for (const kind of ['entrance', 'finale', 'escape']) for (const red of [false, true]) {
          const fr = await ev(`C10.sequence(${J(id)}, ${J(a)}, ${J(kind)}, ${red}, 30)`), at = `${id} ${kind} ${form}${red ? ' reduced' : ''}`;
          const wh = fr.filter((f) => f.whites);
          assert.deepEqual(wh.slice(0, 3).map((f) => [f.k, f.whites]), [], `${at}: #FFFFFF pixels`);
          const worst = onsets(fr.map((f) => f.lum), 30);
          if (red) assert.equal(worst, 0, `${at}: the module itself flashes under s.reduced (${worst} onsets in a second)`);
          else assert.ok(worst <= 3, `${at}: ${worst} flash onsets in a second (at most 3)`);
          if (red) {
            // nothing travels: Plan P's approved rule (see L.reducedBox). The plan's wording, the centroid of the
            // changed pixels moving at most 2 px a frame, cannot hold for the approved renderers this copy draws
            // pixel for pixel (c10 the bosses are the hand-off's bosses): a part that starts to fade where it
            // is moves the centroid of what changed without anything travelling (task-C10a-report.md)
            const r = await ev(`C10.reducedBox(${J(id)}, ${J(a)}, ${J(kind)}, 30)`), g = 0.5 * r.u + 0.5;
            assert.ok(r.U && r.b0, `${at}: nothing drawn`);
            assert.ok(r.U[0] > 0 && r.U[1] < r.cw && r.U[2] > 0 && r.U[3] < r.ch, `${at}: drawn to the measuring canvas's edge`);
            assert.ok(r.U[0] >= r.b0[0] - g && r.U[1] <= r.b0[1] + g && r.U[2] >= r.b0[2] - g && r.U[3] <= r.b0[3] + g, `${at}: what is drawn spans ${J(r.U)}, past the ${kind === 'entrance' ? 'landing' : 'start'} pose's box ${J(r.b0)} grown by 0.5 u (${(0.5 * r.u).toFixed(1)} px)`);
          }
        }
      }
    });

    if (C10_RUN.length) await t('c10 detail scales the particles', async () => {
      await fresh();
      // the module's own per-burst rule (ruling C10-N5): QMUL [0.35, 0.6, 1], floor(n x m + 1e-9), no minimum. A
      // burst drawn from what an earlier burst left (the Scorpion's twinkles: the brightest of the shower's
      // glinting shards, at most a cap) is tallied with its basis, [count, times, basis], and its count is the
      // rule on that basis at its own detail level (ruling C10-N8: the basis no more than at detail 1)
      const QRULE = (n, cine) => Math.floor(n * (cine <= 0.35 ? 0.35 : cine <= 0.6 ? 0.6 : 1) + 1e-9);
      const RULE = { cratermaw: QRULE, scorpion: QRULE, hydra: QRULE, stormwing: QRULE, warden: QRULE };
      for (const id of C10_RUN) {
        let checked = 0;
        for (const a of [probeList(id, 'probe p1', 'M', 1)[0], probeList(id, 'probe mega', null, 1)[0]]) {
          const ks = Array.from({ length: 40 }, (_, i) => (i + 1) / 40);
          const rows = await ev(`C10.tally(${J(id)}, ${J(a)}, ${J(ks)}, [1, 0.6, 0.35])`);
          for (const row of rows) {
            const full = row.by[1], at = `${id} ${a.mega ? 'mega' : 'M'} finale k ${row.k}`;
            assert.equal(full.bursts.reduce((s, [n, m]) => s + n * m, 0), full.particles, `${at}: the bursts at detail 1 do not sum to the particles returned`);
            full.bursts.forEach(([n, , b], i) => { if (b !== undefined) assert.equal(n, RULE[id](b, 1), `${at}: burst ${i} at detail 1 is not its basis`); });
            for (const cine of [0.6, 0.35]) {
              const q = row.by[cine];
              assert.equal(q.bursts.length, full.bursts.length, `${at} cine ${cine}: ${q.bursts.length} bursts, ${full.bursts.length} at detail 1`);
              const base = (i) => (full.bursts[i].length > 2 ? q.bursts[i][2] : full.bursts[i][0]);
              const want = full.bursts.reduce((s, [, m], i) => s + RULE[id](base(i), cine) * m, 0);
              assert.equal(q.particles, want, `${at} cine ${cine}: ${q.particles} particles, the per-burst rule gives ${want}`);
              q.bursts.forEach(([n, m, b], i) => {
                assert.deepEqual([n, m], [RULE[id](base(i), cine), full.bursts[i][1]], `${at} cine ${cine}: burst ${i}`);
                assert.equal(b === undefined, full.bursts[i].length < 3, `${at} cine ${cine}: burst ${i} has a basis at one detail level only`);
                if (b !== undefined) assert.ok(b <= full.bursts[i][2], `${at} cine ${cine}: burst ${i}'s basis ${b} is over its ${full.bursts[i][2]} at detail 1`);
              });
              // the share at cine 0.35, each derived burst against its own basis at that level (ruling C10-N8: what
              // the burst is at detail 1 from that basis), every other against its count at detail 1
              const ref = full.bursts.reduce((s, [n, m], i) => s + (full.bursts[i].length > 2 ? RULE[id](base(i), 1) : n) * m, 0);
              if (cine === 0.35 && ref > 0) {
                const slack = full.bursts.reduce((s, [, m]) => s + m, 0) / ref;
                assert.ok(Math.abs(q.particles / ref - 0.35) <= slack, `${at}: ${q.particles} of ${ref} particles at cine 0.35 (${full.particles} at detail 1, a derived burst from its basis at cine 0.35; 0.35 within ${slack.toFixed(3)})`);
                checked++;
              }
            }
          }
          assert.deepEqual(await ev(`C10.cineIsQuality(${J(id)}, ${J(a)}, [0.3, 0.72, 0.8, 0.95])`), [], `${id}: s.cine does not draw what s.quality draws`);
        }
        assert.ok(checked >= 20, `${id}: only ${checked} finale frames had particles`);
      }
    });

    if (C10_RUN.length) await t('c10 detail thins the attacks\' particles, weapon by weapon', async () => {
      await fresh();
      // ruling C10-N11: at P.quality 1 / 0 each burst is floor(n x 0.6 / 0.35 + 1e-9) of its count at 2 (the
      // module's nq, spec 6.10's caps), the same bursts at every level; no P.quality draws P.quality 2. A weapon
      // with no particle at all draws no burst (the Scorpion's twin beams and burns, its scorpling's bolt; the
      // Hydra's spark snake's bolt)
      const MUL = { 1: 0.6, 0: 0.35 }, NONE = { scorpion: ['twin_stinger_beams', 'minion_scorpling'], hydra: ['minion_spark_snake'] };
      for (const id of C10_RUN) {
        for (const w of weaponIds(id)) {
          const f = c10Fight(id, w), r = await ev(`C10.atkTally(${J(id)}, ${J(f.recs)}, ${J(f.a)}, ${J(f.from || null)}, ${J(BOSSES[id].arena)}, ${J(f.tanks || null)})`);
          assert.deepEqual(r.bad.slice(0, 3), [], `${id} ${w}: ${r.bad.length} frames without P.quality differ from P.quality 2's (at k)`);
          let bursts = 0, thin = 0;
          r.by[2].forEach((b2, i) => {
            const at = `${id} ${w} frame ${i}`;
            assert.deepEqual(r.by.none[i], b2, `${at}: the bursts without P.quality are not P.quality 2's`);
            for (const q of [1, 0]) assert.deepEqual(r.by[q][i], b2.map((n) => Math.floor(n * MUL[q] + 1e-9)), `${at} quality ${q}: the bursts are not quality 2's ${J(b2)} thinned`);
            bursts += b2.length;
            if (b2.some((n) => Math.floor(n * MUL[0] + 1e-9) < n)) thin++;
          });
          if ((NONE[id] || []).includes(w)) assert.equal(bursts, 0, `${id} ${w}: ${bursts} particle bursts (it has none)`);
          else assert.ok(bursts > 0 && thin > 0, `${id} ${w}: ${bursts} particle bursts, ${thin} frames thinned at quality 0`);
        }
      }
      assert.deepEqual(cdp.errors, [], 'page errors');
    });

    if (C10_RUN.length) await t('c10 detail thins the fusion\'s particles', async () => {
      await fresh();
      for (const id of C10_RUN) {
        const r = await ev(`C10.fusionDetail(${J(id)}, ${J(Array.from({ length: 31 }, (_, i) => i / 5))})`);
        assert.deepEqual(r.bad, [], `${id}: in the fusion at t, o.cine 1 is not the default frame or o.cine 0.6 / 0.35 is not o.quality 1 / 0`);
        assert.ok(r.thinned >= 3, `${id}: only ${r.thinned} fusion frames thin at cine 0.35`);
      }
    });

    if (C10_RUN.length) await t('c10 the sinking boss is clipped at the script\'s line', async () => {
      await fresh();
      // ruling C10-N13 A12: at burrow 0.25, 0.5 and 0.75 every point of the module's clipAboveGround line is
      // poseAt's clip (y01) within 1e-9; at burrow 0 the module clips nothing and the clip is null. A boss that
      // never sinks (1.2: every boss but Cratermaw) clips nothing and its clip is null on every sample
      for (const id of C10_RUN) {
        if (!SINKS.includes(id)) {
          const { out } = SAMPLES[id], pick = out.filter((_, i) => i % Math.max(1, Math.floor(out.length / 12)) === 0);
          for (const sm of out) { const [[stage]] = HS.stagesOf(id, sm.mega, sm.phase); assert.equal(poseOfArt(id, sm.a, sm.size, stage).clip, null, `${id} ${sm.src} t ${sm.t}: poseAt's clip`); }
          for (const sm of pick) assert.equal(await ev(`C10.clipLine(${J(id)}, ${J(sm.a)})`), null, `${id} ${sm.src} t ${sm.t}: the module clips`);
          continue;
        }
        const l = SAMPLES[id].out.filter((s) => s.key.startsWith('burrow') || s.key.startsWith('mega-burrow')), pick = l.filter((_, i) => i % Math.max(1, Math.floor(l.length / 6)) === 0);
        assert.ok(pick.length >= 4, `${id}: ${pick.length} sinking samples`);
        let n = 0;
        for (const sm of pick) for (const b of [0, 0.25, 0.5, 0.75]) {
          const a = { ...sm.a, burrow: b }, [[stage]] = HS.stagesOf(id, sm.mega, sm.phase), pose = poseOfArt(id, a, sm.size, stage);
          const line = await ev(`C10.clipLine(${J(id)}, ${J(a)})`), at = `${id} ${sm.src} t ${sm.t} at burrow ${b}`;
          if (b === 0) { assert.equal(line, null, `${at}: the module clips`); assert.equal(pose.clip, null, `${at}: poseAt's clip`); continue; }
          assert.ok(line && line.length >= 2 && pose.clip !== null, `${at}: the module's line ${J(line)}, poseAt's clip ${pose.clip}`);
          const off = line.filter((y) => !(Math.abs(y / WB_H - pose.clip) <= 1e-9));
          assert.deepEqual(off.slice(0, 3), [], `${at}: the module clips at y ${J(off.slice(0, 3))}, poseAt at ${pose.clip * WB_H} (y01 ${pose.clip})`);
          n++;
        }
        assert.ok(n >= 12, `${id}: only ${n} clipped draws compared`);
        // ruling C10-N16 (1): the single-bone pass (s.qaBone a bone id) is not clipped either: the body drawn
        // alone at burrow 0.5 clips nothing and has solid pixels below poseAt's line
        for (const sm of pick) {
          const a = { ...sm.a, burrow: 0.5 }, [[stage]] = HS.stagesOf(id, sm.mega, sm.phase), pose = poseOfArt(id, a, sm.size, stage);
          const r = await ev(`C10.boneSink(${J(id)}, ${J(a)}, 'body', ${J(pose.clip * WB_H)})`), at = `${id} ${sm.src} t ${sm.t} at burrow 0.5, the body alone`;
          assert.equal(r.line, null, `${at}: the module clips at y ${J(r.line && r.line.slice(0, 3))}`);
          assert.ok(r.below > 0, `${at}: ${r.below} of its ${r.solid} solid px below poseAt's line (y01 ${pose.clip})`);
        }
      }
    });

    if (C10_RUN.length) await t('c10 the hit volumes hold to the floors', async () => {
      const { HIT } = await import('../public/wb/hit-volumes.js');
      await HS.pageUp(cdp, srv.port, C10_RUN);
      for (const id of C10_RUN) {
        const { out } = SAMPLES[id], { groups, unreached } = HS.groupsOf(id, out);
        // 2.3 and A5: the module's bone frames are poseAt's within 1e-9, and null exactly when the module's
        // are, for every sample at every stage its form reaches and every densified group frame
        const seen = new Map(), list = [];
        const add = (f) => { const k = seen.get(f.sm) || new Set(); seen.set(f.sm, k); if (!k.has(f.stage)) { k.add(f.stage); list.push(f); } };
        for (const sm of out) for (const [stage, hp] of HS.stagesOf(id, sm.mega, sm.phase)) add({ sm, stage, hp });
        for (const g of groups.values()) for (const f of g) add(f);
        const fc = await HS.checkFrames(cdp, id, list);
        assert.equal(fc.n, list.length, `${id}: the frame check's count`);
        assert.deepEqual(fc.bad.slice(0, 5), [], `${id}: the module's bone frames are not poseAt's (${fc.bad.length} of the first 50 shown)`);
        assert.ok(fc.err <= HS.FRAME_TOL, `${id}: frames within ${fc.err}`);
        console.log(`    c10 ${id}: ${fc.n} sample stages, bone frames within ${fc.err.toExponential(2)} of poseAt's; reduced-motion gap ${fc.gap.toFixed(1)} world units (report only); unreached ${unreached.join(', ') || 'none'}`);
        const evs = (gk) => HS.evalFrames(groups.get(gk)).map((f) => { const p = HS.poseOf(id, f); return { a: f.sm.a, hp: f.hp, bones: p.bones, cam: p.cam, key: p.key, clipY: p.clip === null ? null : p.clip * WB_H }; });
        // 2.5: the sinking groups are measured at their clip (each measuring frame has one); a boss that never
        // sinks has none
        const sink = [...groups.keys()].filter((gk) => gk.split('|')[1].includes('burrow'));
        assert.ok(SINKS.includes(id) ? sink.length > 0 : sink.length === 0, `${id}: ${sink.length} sinking groups`);
        for (const gk of sink) assert.deepEqual(evs(gk).filter((f) => f.clipY === null).length, 0, `${id} ${gk}: a measuring frame without its clip`);
        // A5: at least 99.5% of each bone's solid pixels inside its box's projection, on the measuring frames
        const ct = {};
        for (const form of HS.FORMS) {
          const ids = HS.bonesOf(id, form).map(([, b]) => b);
          await ev('HSB.measureBegin()');
          try {
            for (const gk of groups.keys()) if (gk.startsWith(form + '|')) {
              const fr = evs(gk);
              for (let i = 0; i < fr.length; i += 6) for (const row of await ev(`HSB.measureBones(${J(id)}, ${J(fr.slice(i, i + 6))}, ${J(ids)})`)) for (const [b, [solid, inside]] of Object.entries(row)) { const c = ct[b] || (ct[b] = [0, 0]); c[0] += solid; c[1] += inside; }
            }
          } finally { await ev('HSB.measureEnd()'); }
        }
        const loose = Object.entries(ct).filter(([, [s, i]]) => s && i / s < HS.CONTAIN).map(([b, [s, i]]) => `${b} ${(100 * i / s).toFixed(2)}%`);
        assert.deepEqual(loose, [], `${id}: bones with under ${100 * HS.CONTAIN}% of their solid pixels inside their box's projection`);
        // the floors (ruling C10-N13 section 3 and A13) on every group's measuring frames
        const m = await HS.measure(cdp, id, groups, HIT), fl = HS.floors(id, m);
        for (const r of fl.low) console.log(`      ${id} ${r.gk} ${r.part}: ${(100 * r.prec).toFixed(1)}% of the circles on the boss (under the spec's 95%, allowed on at most 5%), ${(100 * r.rec).toFixed(1)}% covered`);
        for (const u of fl.unmeasured) console.log(`      ${id} unmeasured (no thick px, no circle): ${u}`);
        console.log(`    c10 ${id}: ${fl.rows.length} (group, part)s measured, ${fl.low.length} under 95% on the boss; per part ${Object.entries(fl.parts).map(([p, [a, b]]) => `${p} ${(100 * a).toFixed(1)}% on the boss, ${(100 * b).toFixed(1)}% covered`).join('; ')}; circles a placement max ${m.maxPlaced}, mean ${m.meanPlaced.toFixed(1)}`);
        assert.deepEqual(fl.fails, [], `${id}: under the floors`);
        assert.ok(m.maxPlaced <= HS.MAX_PLACED, `${id}: a placement gives ${m.maxPlaced} circles (at most ${HS.MAX_PLACED})`);
      }
      assert.deepEqual(cdp.errors, [], 'page errors');
    });

    if (C10_FILE) await t('c10 hitshapes --check reproduces the file', () => {
      // ruling C10-N13 A4: with every boss's inputs unchanged the check only verifies the stamps (60 s at most)
      const t0 = Date.now(), r = spawnSync(process.execPath, ['tools/worldboss/hitshapes.mjs', '--check'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 });
      assert.equal(r.status, 0, `hitshapes --check exits ${r.status}${r.error ? ` (${r.error.message})` : ''}: ${(r.stderr || '').trim().slice(0, 600)}`);
      assert.match(r.stdout, /^hitshapes: public\/wb\/hit-volumes\.js is current /m, 'hitshapes --check did not report the file current');
      assert.ok(Date.now() - t0 <= 60000, `hitshapes --check took ${Date.now() - t0} ms (at most 60 s)`);
    });

    if (C10_FILE) await t('c10 Z_MIN is reproduced', () => {
      const r = spawnSync(process.execPath, ['tools/worldboss/zmin.mjs'], { cwd: ROOT, encoding: 'utf8', timeout: 600000 });
      const first = (r.stdout || '').split('\n')[0];
      assert.equal(r.status, 0, `zmin exits ${r.status}: ${(r.stderr || '').trim().slice(0, 400)}`);
      assert.match(first, /^Z_MIN [\d.]+ \w+ [\w-]+ \d+x\d+$/, `zmin's first line: ${first}`);
      assert.equal(+first.split(' ')[1], CAM.Z_MIN, `zmin measures ${first}, wb-camera.js Z_MIN is ${CAM.Z_MIN}`);
    });
  } finally { cdp.close(); srv.stop(); }
}

// ---- c12: the fight renderer in the game's own page (task C12) ----------------
// WHY c12 EXISTS. The renderer (public/wb/wb-draw.js) is where the approved
// art, the locked tank, the host's effects and the fight's state meet, and
// every rule of spec 6.5 is kept there or nowhere: the draw order, one
// projection for the boss and its hits, at most one flash a second, names and
// numbers that never overlap, markers that warn without glare. So c12 draws in
// the game's real page (app.js's WB_HOST, the game's copy of the art), from a
// Fight built by wb-state.js out of test/fixtures/wb-frames.mjs's frames (each
// handed to applyFrame and then to the renderer's onFrame, the order C13's
// controller keeps), and reads back the pixels and the renderer's test hooks.
//
// What it must never do: call drawTank any other way than the renderer does,
// read a time from the page's clock for a rule (every time is a fixture's
// server ms), or reach any host but this machine (openChrome's resolver flag).
// app.js keeps drawing its own frame between two evaluates, so every case
// draws and reads its pixels within one evaluate.
const C12_ORDER = ['arena', 'hazards', 'boss', 'minions', 'tanks', 'you', 'names', 'crates', 'markers', 'projectiles', 'shells', 'fx', 'numbers', 'front', 'edges'];
// Each boss's weapons whose body-riding effects (each module's attacks header: what P.at places) show in
// c12's fight frames, measured by the c12 riding case. The others place under 50 px differently with P.at
// than with P.from alone in every frame of these fights: they let go at the release pose itself (the
// Warden's Corona Flare and Black Sun, 16 and 18 px of rounding), they leave from the release pose alone
// (Stormwing's Broadside), the body holds still while they leave it, or nothing leaves the body (Regolith
// Spit, Shard Volley, Ceiling Drop, Broadside, Chain Lightning, Railstorm, Temple Stomp, Shadow Meteors,
// Sun Chakrams: 0 px). Cratermaw's Orbital Drill uplink leaves the mega form's dish above the frame's
// top (about 123 px above it at 874 x 402), so it shows only zoomed out, as the mega form is fought
const C12_RIDES = {
  cratermaw: ['drill_charge', 'moon_slam', 'undermine', 'orbital_drill', 'crown_grinder'],
  scorpion: ['stinger_laser', 'twin_stinger_beams', 'claw_mortar'],
  hydra: ['neon_darts', 'glitch_missiles', 'emp_pulse', 'laser_grid'],
  stormwing: ['carpet_bomb'],
  warden: ['sunfire_orbs'],
};

// The page's own helpers, installed as window.C12 (sent as source text).
function pageLib12() {
  const H = window.WB_HOST, C = H.canvas, X = H.ctx;
  const L = (window.C12 = { F: {}, flashes: [], now: 0, n: 0 });
  // made before any spy is installed: the approved markers' own canvas
  L.cv2 = document.createElement('canvas');
  const tag = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('cannot load ' + src)); document.head.appendChild(s); });
  L.load = async (bosses) => {
    for (const f of ['wb-geom.js', 'wb-kit.js', 'arenas.js', ...bosses.map((b) => `boss-${b}.js`)]) await tag('/wb/art/' + f);
    [L.ST, L.DR, L.SP, L.CAM, L.BS] = await Promise.all(['wb-state', 'wb-draw', 'wb-sprites', 'wb-camera', 'boss-script'].map((m) => import(`/wb/${m}.js`)));
    // detonate's own flash (your blasts) and the renderer's host.flash (heavy landings) both land here
    const det = window.addFlash;
    window.addFlash = (a) => { L.flashes.push({ t: L.now, src: 'det' }); return det(a); };
    H.screen.enterFight();
    // the game screen's canvas takes its box once it shows: app.js's own resize() measures it
    const raf = () => new Promise((ok) => requestAnimationFrame(ok));
    for (let i = 0; i < 60 && !(C.clientWidth > 0 && C.clientHeight > 0); i++) await raf();
    window.dispatchEvent(new Event('resize'));
    await raf();
    return { w: C.width, h: C.height, cssW: H.view.cssW, cssH: H.view.cssH, cw: C.clientWidth, ch: C.clientHeight };
  };
  L.vw = () => H.view.cssW; L.vh = () => H.view.cssH; L.dpr = () => C.width / H.view.cssW;
  L.make = (snap, o = {}) => {
    const f = L.ST.createFight(snap), cam = L.CAM.createCamera(L.vw(), L.vh());
    if (o.cam) for (const [k, v] of Object.entries(o.cam)) cam[k] = k === 'z' ? v * cam.zb : v;
    const host = { ...H, motionOk: () => !o.reduced, flash: (a) => { L.flashes.push({ t: L.now, src: 'land' }); return H.flash(a); } };
    let art = o.art ? o.art(f) : {};
    if (o.spy) {
      const A = window.WB_ARENAS[f.arenaId], B = window.WB_BOSSES[f.bossId], log = (L.log = []);
      const spy = (obj, k, name) => (...a) => { log.push(name); return obj[k](...a); };
      art = { arena: { ...A, draw: (...a) => { log.push('arena.draw'); try { return A.draw(...a); } finally { log.push('arena.end'); } }, drawFront: spy(A, 'drawFront', 'arena.drawFront') }, boss: { ...B, draw: spy(B, 'draw', 'boss.draw'), drawMega: spy(B, 'drawMega', 'boss.drawMega') } };
      host.fx = { ...H.fx, hazards: spy(H.fx, 'hazards', 'fx.hazards'), draw: (cw, back) => { log.push(back ? 'fx.back' : 'fx.front'); return H.fx.draw(cw, back); } };
      host.drawTankLive = spy(H, 'drawTankLive', 'you.drawTankLive');
    }
    const sprites = L.SP.createSprites(host), shells = { at: () => o.shells || [] };
    const r = L.DR.createRenderer({ host, art, fight: f, world: f.world, shells, camera: cam, detail: 2, sprites, hud: o.hud ? () => o.hud : null });
    const id = 'f' + L.n++;
    L.F[id] = { f, r, cam, sprites, q: 0, frames: o.frames || [] };
    return id;
  };
  L.done = (id) => { const F = L.F[id]; if (F) { F.sprites.clear(); delete L.F[id]; } window.__wbPerf = false; return true; };
  L.apply = (id, frames) => { const F = L.F[id]; for (const m of frames) { L.ST.applyFrame(F.f, m); F.r.onFrame(m); } return true; };
  L.draw = (id, now, only) => { L.now = now; window.__wbPerf = true; window.__wbOnly = only || null; try { L.F[id].r.draw(now, 1 / 60); } finally { window.__wbOnly = null; } };
  // the frames queued on the fight up to t, then the frame at t
  L.run = (id, t, only) => { const F = L.F[id]; while (F.q < F.frames.length && F.frames[F.q].at <= t) L.apply(id, [F.frames[F.q++].m]); L.draw(id, t, only); };
  // the game camera's projection (wb-camera.js toScreen), independent of the renderer's
  L.scr = (id, x, y) => L.CAM.toScreen(L.F[id].cam, { w: L.vw(), h: L.vh() }, x, y);
  // the pixels pred picks on the main canvas: count, CSS px bounds and centroid; and #FFFFFF pixels
  L.box = (pred, cv) => {
    const c = cv || C, im = c.getContext('2d').getImageData(0, 0, c.width, c.height), d = im.data, k = L.dpr(), W = im.width;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, n = 0, sx = 0, sy = 0, white = 0, sum = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      if (d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255 && d[i + 3] === 255) white++;
      if (!pred(d[i], d[i + 1], d[i + 2], d[i + 3])) continue;
      const x = p % W, y = (p - x) / W;
      n++; sx += x; sy += y; sum += d[i + 3];
      if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
    }
    return n ? { n, sum, white, l: l / k, t: t / k, r: (r + 1) / k, b: (b + 1) / k, cx: (sx / n + 0.5) / k, cy: (sy / n + 0.5) / k } : { n: 0, sum: 0, white };
  };
  // a hash of the pixels inside CSS px rects
  L.hash = (rects) => {
    const k = L.dpr();
    return rects.map((q) => {
      const x = Math.floor(q.l * k), y = Math.floor(q.t * k), w = Math.max(1, Math.ceil(q.r * k) - x), h = Math.max(1, Math.ceil(q.b * k) - y);
      const d = X.getImageData(x, y, w, h).data;
      let v = 0x811c9dc5;
      for (let i = 0; i < d.length; i++) v = Math.imul(v ^ d[i], 16777619) >>> 0;
      return v;
    });
  };
  // One weapon of a boss drawn by the renderer at k s after its t0, for each k in ks (ruling C10-N11).
  // The weapon's draw and the body's are wrapped (the renderer's own art) to read what the renderer
  // gives them: each layer's P, its P.at and P.from, the transform; the body's pose. Each frame is drawn
  // four times at the same server ms: as the game draws it, with the weapon left out (its pixels), with
  // the weapon drawn from the renderer's P less P.at (what P.at places: what rides on the body), and as
  // the game draws it again (the same pixels, or the differences mean nothing). A landing near your tank
  // shakes the view by a random offset (the renderer's only Math.random), so each draw has it at 0.5: no
  // offset.
  L.ride = (snap, w, ks, cam) => {
    const st = { mode: 'real', calls: [], body: [], seq: 0 };
    const mat = (g) => { const m = g.getTransform(); return [m.a, m.b, m.c, m.d, m.e, m.f]; };
    let def = null;
    const id = L.make(snap, {
      cam,
      art: (f) => {
        const B = window.WB_BOSSES[f.bossId];
        def = B.attacks[w];
        const body = (name) => (g, s, ...more) => { st.body.push({ seq: st.seq++, m: mat(g), pose: s.pose }); return B[name](g, s, ...more); };
        const draw = (g, a, k, P) => {
          st.calls.push({ seq: st.seq++, layer: P.layer, m: mat(g), a, k, at: typeof P.at === 'function' ? P.at : null, from: P.from });
          if (st.mode === 'none') return undefined;
          if (st.mode === 'noat') { const Q = { ...P }; delete Q.at; return def.draw(g, a, k, Q); }
          return def.draw(g, a, k, P);
        };
        return { boss: { ...B, draw: body('draw'), drawMega: body('drawMega'), attacks: { ...B.attacks, [w]: { ...def, draw } } } };
      },
    });
    const F = L.F[id], c = C.getContext('2d'), k0 = L.dpr(), W = C.width;
    // two poses alike: every number within 1e-6 (P.from is the release moment's pose, reached from t0 in s)
    const near = (x, y) => {
      if (typeof x === 'number' && typeof y === 'number') return x === y || Math.abs(x - y) <= 1e-6 * Math.max(1, Math.abs(x));
      if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return x === y || (typeof x === 'function' && typeof y === 'function');
      const kx = Object.keys(x), ky = Object.keys(y);
      return kx.length === ky.length && kx.every((q) => near(x[q], y[q]));
    };
    const img = () => new Uint32Array(c.getImageData(0, 0, C.width, C.height).data.buffer);
    const out = [];
    try {
      const a = [...F.f.attacks.values()].find((x) => x.weapon === w);
      if (!a) throw new Error(w + ': no attack record in the fight');
      const Tk = (a.impactAt - a.t0) / 1000, rel = def.release * Tk;
      for (const k of ks) {
        const now = a.t0 + k * 1000;
        const shot = (mode) => {
          st.mode = mode; st.calls = []; st.body = [];
          const rnd = Math.random;
          Math.random = () => 0.5;
          try { L.draw(id, now, ['boss', 'projectiles']); } finally { Math.random = rnd; }
          return img();
        };
        const A = shot('real'), calls = st.calls, body = st.body, wb = window.__wbBoss ? { ...window.__wbBoss } : null;
        const N = shot('none'), Q = shot('noat'), A2 = shot('real');
        const b0 = body[0];
        const fr = {
          k, n: calls.length, nBody: body.length, layers: calls.map((q) => q.layer), plane: wb && wb.plane,
          at: calls.every((q) => q.at), rec: calls.every((q) => q.a === a && q.k === k),
          atBody: !!b0 && calls.every((q) => q.at && near(q.at(q.k), b0.pose)),
          fromRel: calls.every((q) => q.at && q.from && near(q.from, q.at(rel))),
          sameM: !!b0 && calls.every((q) => q.m.every((v, j) => Math.abs(v - b0.m[j]) <= 1e-9 * Math.max(1, Math.abs(v)))),
          order: !!b0 && calls.length === 2 && calls[0].seq < calls[1].seq && (wb && wb.plane === 'behind' ? b0.seq < calls[0].seq : calls[0].seq < b0.seq && b0.seq < calls[1].seq),
          atk: 0, ride: 0, rideIn: 0, box: null, again: 0,
        };
        // the body as drawn (the frame without the weapon): its box in device px, 4 CSS px wider each way
        let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
        for (let i = 0; i < N.length; i++) {
          if ((N[i] >>> 24) <= 8) continue;
          const x = i % W, y = (i - x) / W;
          if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
        }
        const m = 4 * k0;
        if (r >= l) fr.box = { l: l / k0, t: t / k0, r: (r + 1) / k0, b: (b + 1) / k0 };
        for (let i = 0; i < A.length; i++) {
          if (A[i] !== A2[i]) fr.again++;
          if (A[i] !== N[i]) fr.atk++;
          if (A[i] === Q[i]) continue;
          fr.ride++;
          const x = i % W, y = (i - x) / W;
          if (x >= l - m && x <= r + m && y >= t - m && y <= b + m) fr.rideIn++;
        }
        out.push(fr);
      }
    } finally { st.mode = 'real'; L.done(id); }
    return out;
  };
  return true;
}

if (want('c12')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const J = (v) => JSON.stringify(v);
  let upErr = null;
  const up = async (w, h, dpr = 2) => {
    upErr = null;
    try {
      await openGame(cdp, srv.port, { w, h, dpr });
      await cdp.ev(`(${pageLib12})()`);
      await cdp.ev(`C12.load(${J(C10_PORTED)})`);
    } catch (e) { upErr = e; }
  };
  const tc = (name, fn) => t(name, async () => { if (upErr) throw upErr; await fn(); });
  const disjoint = (list, what) => {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      assert.ok(a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t, `${what} ${i} ${J(a)} overlaps ${j} ${J(b)}`);
    }
  };
  try {
    await up(874, 402);

    await tc('c12 the frame is drawn in the spec\'s order', async () => {
      const r = await cdp.ev(`(() => { const id = C12.make(${J(snapFrame({ n: 12 }))}, { spy: true }); C12.draw(id, ${SERVER0 + 400}); const out = { order: window.__wbOrder, log: C12.log.slice() }; C12.done(id); return out; })()`);
      assert.deepEqual(r.order, C12_ORDER);
      const seq = ['arena.draw', 'fx.hazards', 'boss.draw', 'you.drawTankLive', 'fx.back', 'fx.front', 'arena.drawFront'];
      for (const k of seq) assert.ok(r.log.includes(k), `${k} was never called (${r.log.join(', ')})`);
      for (let i = 1; i < seq.length; i++) assert.ok(r.log.indexOf(seq[i - 1]) < r.log.indexOf(seq[i]), `${seq[i - 1]} after ${seq[i]} (${r.log.join(', ')})`);
      assert.equal(r.log.filter((k) => k.startsWith('boss.')).length, 1, `the boss drawn ${r.log.filter((k) => k.startsWith('boss.')).length} times`);
    });

    await tc('c12 sprites survive a camera ease', async () => {
      const snap = snapFrame({ n: 50 });
      snap.players.forEach((p, i) => { p[2] = WB_SKINS[i % WB_SKINS.length]; });
      // two ticks with the tanks standing, so the others' 250 ms behind do not run on from the seats
      const ticks = [100, 200].map((dt) => tickFrame({ t: SERVER0 + dt, all: true, m: snap.players.map((p, i) => [p[0], WB_FX + 120 + 240 * i, p[6], p[7]]) }));
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}), F = C12.F[id], zb = F.cam.zb; C12.apply(id, ${J(ticks)});
        F.cam.cx = ${BOSS_X};
        const st = [], n = [];
        for (let i = 0; i < 60; i++) { const k = i / 59; F.cam.z = zb * (1 + 0.3 * k * k * (3 - 2 * k)); C12.draw(id, ${SERVER0 + 1000} + i * 1000 / 60, ['tanks']); st.push(F.sprites.stats()); n.push(window.__wbCounts.tanks); }
        C12.done(id); return { st, n };
      })()`);
      const a = r.st[0], b = r.st[59], hits = b.hits - a.hits, miss = b.misses - a.misses, rate = hits / (hits + miss);
      console.log(`    c12 ease: ${r.n[0]} sprites (and your tank live) in view at z_base, ${r.n[59]} at 1.3 z_base; after the first frame ${hits} hits, ${miss} misses (${(100 * rate).toFixed(1)}%); at most ${Math.max(...r.st.map((s) => s.bytes))} bytes`);
      assert.equal(r.n[0], 49, 'every other tank is in view at z_base');
      assert.ok(rate >= 0.95, `hits ${(100 * rate).toFixed(1)}% after the first frame (at least 95%)`);
      for (const s of r.st) assert.ok(s.bytes <= 8388608, `the cache holds ${s.bytes} bytes (at most 8 MB)`);
    });

    await tc('c12 only tanks in view are drawn', async () => {
      const snap = snapFrame({ n: 50 }), x1 = laneX('lunar', -1, 1), x6 = laneX('lunar', -1, 6);
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}), F = C12.F[id], vw = C12.vw(), vh = C12.vh();
        F.cam.cx = ${(x1 + x6) / 2}; F.cam.z = vw / ${Math.abs(x6 - x1) + 1100};
        // the ground a fifth of the view below its centre
        F.cam.cy = F.f.world.h[Math.round(F.cam.cx)] - 0.2 * vh / F.cam.z;
        const X = WB_HOST.ctx, di = X.drawImage, rects = [];
        X.drawImage = function (img, ...a) { if (img !== WB_HOST.canvas && a.length === 4) rects.push(a); return di.call(this, img, ...a); };
        try { C12.draw(id, ${SERVER0 + 400}, ['tanks']); } finally { X.drawImage = di; }
        const cw = window.__wbCam, order = window.__wbTanks.slice(), count = window.__wbCounts.sprites;
        const all = C12.ST.tanksAt(F.f, ${SERVER0 + 400}).filter((k) => !k.you && k.alive).map((k) => ({ h: k.h, x: k.x, sx: (k.x - cw.cx) * cw.zoom + vw / 2, sy: (F.f.world.h[Math.round(k.x)] - cw.cy) * cw.zoom + vh / 2 }));
        C12.done(id); return { rects, order, count, all, vw, vh };
      })()`);
      const byH = new Map(r.all.map((k) => [k.h, k])), inside = r.all.filter((k) => k.sx >= 0 && k.sx <= r.vw && k.sy >= 0 && k.sy <= r.vh);
      console.log(`    c12 in view: ${r.count} of ${r.all.length} other tanks drawn, ${inside.length} with their ground point in view`);
      assert.equal(r.rects.length, r.count, 'sprite drawImage calls');
      assert.ok(r.count < 50 && r.count >= inside.length && inside.length >= 5, `${r.count} drawn, ${inside.length} in view`);
      for (const [x, y, w, h] of r.rects) assert.ok(x < r.vw && x + w > 0 && y < r.vh && y + h > 0, `a sprite drawn out of view at ${x}, ${y}`);
      for (const k of inside) assert.ok(r.order.includes(k.h), `${k.h} is in view and was not drawn`);
      const d = r.order.map((h) => Math.abs(byH.get(h).x - BOSS_X));
      for (let i = 1; i < d.length; i++) assert.ok(d[i] <= d[i - 1], `drawn out of order: ${r.order.join(', ')}`);
    });

    await tc('c12 damage numbers never overlap and stay at 12', async () => {
      const imps = Array.from({ length: 30 }, (_, i) => impactFrame({ id: 100 + i, by: i % 6 === 0 ? handle(0) : handle(1 + (i % 5)), dmg: 25 + i, burst: [BOSS_X - 600 + (i % 6) * 240, Math.round(0.55 * WB_H) - Math.floor(i / 6) * 150, 750], hp: 8000 - 25 * i, max: 10000 }));
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snapFrame({ n: 8 }))}); C12.apply(id, ${J(imps)});
        const out = [];
        for (const dt of [40, 300, 600, 900]) { C12.draw(id, ${SERVER0} + dt); out.push(C12.F[id].r.numbers()); }
        C12.done(id); return out;
      })()`);
      console.log(`    c12 numbers: ${r.map((l) => l.length).join(', ')} drawn at 40, 300, 600, 900 ms`);
      assert.ok(r[0].length >= 6, `only ${r[0].length} numbers drawn`);
      for (const list of r) {
        assert.ok(list.length <= 12, `${list.length} numbers drawn (at most 12)`);
        disjoint(list, 'number');
        for (const n of list) assert.ok(n.px >= 12 && n.b - n.t >= 12, `a number at ${n.px} px`);
      }
      assert.ok(r[0].some((n) => n.own), 'none of your numbers drawn');
    });

    await tc('c12 nothing moves inside the HUD rectangles', async () => {
      const S = storm({ n: 50, seconds: 10 }), T0 = SERVER0 + 5000;
      const pre = S.frames.filter((f) => f.at <= T0).map((f) => f.m), win = S.frames.filter((f) => f.at > T0 && f.at <= T0 + 1000);
      const r = await cdp.ev(`(() => {
        const vw = C12.vw(), vh = C12.vh();
        const hud = [{ l: 0.3 * vw, t: 4, r: 0.7 * vw, b: 36 }, { x0: 4, y0: 4, x1: 120, y1: 40 }, { l: vw - 120, t: 4, r: vw - 4, b: 40 }];
        const id = C12.make(${J(S.snap)}, { hud, frames: ${J(win)} }), F = C12.F[id], A = WB_ARENAS[F.f.arenaId];
        C12.apply(id, ${J(pre)});
        let n = 0; do { F.r.arenaOnly(${T0}); n++; } while (A.tileStats().waiting > 0 && n < 60);
        const rects = F.r.hudRects(), free = [{ l: 0.2 * vw, t: 0.3 * vh, r: 0.8 * vw, b: 0.9 * vh }], hs = [], fs = [];
        for (let i = 0; i < 60; i++) {
          const t = ${T0} + i * 1000 / 60;
          while (F.q < F.frames.length && F.frames[F.q].at <= t) C12.apply(id, [F.frames[F.q++].m]);
          F.r.arenaOnly(t); hs.push(C12.hash(rects).join(',')); fs.push(C12.hash(free)[0]);
        }
        C12.done(id); return { rects, settle: n, hs, fs, applied: F.q, events: F.f.events.length };
      })()`);
      console.log(`    c12 HUD: ${r.rects.length} rects, settled in ${r.settle} draws, ${r.applied} storm frames in the 60, ${new Set(r.fs).size} different frames outside the HUD`);
      assert.equal(r.rects.length, 3, `hudRects ${J(r.rects)}`);
      assert.deepEqual(r.rects[1], { l: 4, t: 4, r: 120, b: 40 }, 'an {x0, y0, x1, y1} rect is read');
      assert.ok(new Set(r.fs).size > 1, 'nothing moved outside the HUD either: the storm drew nothing');
      for (let i = 1; i < r.hs.length; i++) assert.equal(r.hs[i], r.hs[0], `the pixels under the HUD changed at frame ${i}`);
    });

    await tc('c12 at most one flash onset a second in a 50-player storm', async () => {
      const S = storm({ n: 50, seconds: 10 }), you = S.snap.you.h, youX = S.snap.players[0][5];
      const extra = [];
      for (let i = 0; i < 32; i++) extra.push({ at: SERVER0 + 150 + 300 * i, m: impactFrame({ id: 5000 + i, by: you, dmg: 25, burst: [BOSS_X, 3300, 750], hp: 80000, max: 100000 }) });
      for (let i = 0; i < 12; i++) { const t0 = SERVER0 + 100 + 700 * i; extra.push({ at: t0, m: atkFrame({ a: { id: 600 + i, t0, markerAt: t0, impactAt: t0 + 1600, markers: [{ k: 'circle', x: youX + 200, r: 700 }] } }) }); }
      const frames = [...S.frames, ...extra].sort((p, q) => p.at - q.at);
      await cdp.ev(`(() => { C12.flashes = []; C12.cur = C12.make(${J(S.snap)}, { frames: ${J(frames)} }); return true; })()`);
      for (let c = 0; c < 6; c++) await cdp.ev(`(() => { for (let i = 0; i < 100; i++) C12.run(C12.cur, ${SERVER0} + (${c * 100} + i) * 1000 / 60, ['fx']); return true; })()`);
      const fl = await cdp.ev(`(() => { const f = C12.flashes.slice(); C12.done(C12.cur); return f; })()`);
      const gaps = fl.slice(1).map((f, i) => f.t - fl[i].t);
      console.log(`    c12 flashes: ${fl.length} onsets (${fl.filter((f) => f.src === 'det').length} your blasts, ${fl.filter((f) => f.src === 'land').length} landings near you), the closest ${Math.min(...gaps).toFixed(1)} ms apart`);
      assert.ok(fl.filter((f) => f.src === 'det').length >= 2 && fl.filter((f) => f.src === 'land').length >= 2, `flashes ${J(fl)}`);
      for (let i = 0; i < gaps.length; i++) assert.ok(gaps[i] >= 1000 - 1e-6, `two flash onsets ${gaps[i].toFixed(1)} ms apart (${fl[i].src} at ${fl[i].t - SERVER0}, ${fl[i + 1].src} at ${fl[i + 1].t - SERVER0})`);
    });

    await tc('c12 a Chain Lightning on a tank that is gone shows no hit', async () => {
      // ruling C10-N22 (6): the server strikes nobody, so the landing near you neither flashes nor kicks,
      // and its marker is not drawn on the dead tank; a living target's landing does flash
      const snap = snapFrame({ n: 8 }), mate = snap.players.find((p) => p[3] === -1 && p[4] === 2)[0];
      const chain = (id, t0) => atkFrame({ a: { id, weapon: 'chain_lightning', t0, markerAt: t0, impactAt: t0 + 1600, markers: [{ k: 'chain', h: mate }], targets: [mate] } });
      const dead = hitFrame({ id: 999, hits: [[mate, 150, 0, true]] });
      const r = await cdp.ev(`(() => {
        const out = {};
        for (const k of ['alive', 'dead']) {
          C12.flashes = [];
          const id = C12.make(${J(snap)});
          C12.apply(id, [${J(chain(801, SERVER0 + 100))}]);
          if (k === 'dead') C12.apply(id, [${J(dead)}]);
          let marker = 0;
          for (let t = ${SERVER0}; t <= ${SERVER0 + 2200}; t += 50) { C12.draw(id, t, ['markers']); if (t === ${SERVER0 + 1000}) marker = C12.box((r, g, b, a) => a > 0).n; }
          out[k] = { flashes: C12.flashes.length, marker };
          C12.done(id);
        }
        return out;
      })()`);
      console.log(`    c12 chain: alive ${r.alive.flashes} flash, marker ${r.alive.marker} px; dead ${r.dead.flashes} flash, marker ${r.dead.marker} px`);
      assert.equal(r.alive.flashes, 1, 'a chain landing on a living tank by you does not flash');
      assert.ok(r.alive.marker > 0, 'no chain marker on the living tank');
      assert.equal(r.dead.flashes, 0, 'a chain on a dead tank flashes');
      assert.equal(r.dead.marker, 0, 'a chain marker is drawn on a dead tank');
    });

    await tc('c12 warning markers', async () => {
      const snap = snapFrame({ n: 8 }), you = snap.you.h, youX = snap.players[0][5], mx = youX + 2500;
      const A = atkFrame({ a: { id: 701, t0: SERVER0 + 1000, markerAt: SERVER0 + 1000, impactAt: SERVER0 + 4500, markers: [{ k: 'circle', x: mx, r: 600 }] } });
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}, { cam: { cx: ${mx}, z: 1.3 } }); C12.apply(id, [${J(A)}]);
        const red = (r, g, b, a) => a > 0, out = [];
        for (let t = ${SERVER0 + 900}; t <= ${SERVER0 + 4600}; t += 25) { C12.draw(id, t, ['markers']); const q = C12.box(red); out.push({ t, n: q.n, sum: q.sum, white: q.white }); }
        C12.done(id); return out;
      })()`);
      const shown = r.filter((f) => f.n > 0), first = shown[0].t - SERVER0, last = shown[shown.length - 1].t - SERVER0;
      assert.ok(r.every((f) => f.white === 0), 'a marker frame holds #FFFFFF');
      assert.ok(first >= 1000 && first <= 1025 && SERVER0 + 4500 - shown[0].t >= 1500, `the marker first drawn at ${first} ms (markerAt 1000, impactAt 4500)`);
      assert.ok(last < 4500 && r.filter((f) => f.t >= SERVER0 + 4500).every((f) => f.n === 0), `the marker still drawn at ${last} ms (it lands at 4500)`);
      // the pulse's peaks: the drawn alpha, smoothed over 175 ms, at its highest within 300 ms either side
      const on = r.filter((f) => f.n > 0), sm = on.map((f, i) => { const w = on.slice(Math.max(0, i - 3), i + 4); return w.reduce((a, q) => a + q.sum, 0) / w.length; });
      const peaks = [];
      for (let i = 12; i < on.length - 12; i++) if (sm.slice(i - 12, i + 13).every((v, j) => v <= sm[i] || j === 12)) peaks.push(on[i].t - SERVER0);
      const gaps = peaks.slice(1).map((p, i) => p - peaks[i]);
      console.log(`    c12 markers: drawn ${first}-${last} ms, pulse peaks at ${peaks.join(', ')} ms`);
      assert.ok(peaks.length >= 2, `pulse peaks ${peaks.join(', ')}`);
      for (const g of gaps) assert.ok(g >= 800, `the pulse peaks ${g} ms apart (a period of at least 0.8 s)`);
      // a tracking marker follows its tank until lockAt and then stays put while the tank drives on
      const B = atkFrame({ a: { id: 702, t0: SERVER0 + 1000, markerAt: SERVER0 + 1000, impactAt: SERVER0 + 3000, markers: [{ k: 'circle', x: youX, r: 500 }], track: [{ h: you, lockAt: SERVER0 + 2000 }] } });
      const ticks = [];
      for (let t = SERVER0 + 1000; t <= SERVER0 + 3000; t += 100) ticks.push({ at: t, m: tickFrame({ t, m: [[you, youX + 0.4 * (t - SERVER0 - 1000), 1, 450]] }) });
      const k = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}, { cam: { cx: ${youX + 400}, z: 1.3 }, frames: ${J(ticks)} }); C12.apply(id, [${J(B)}]);
        const out = {};
        // the ring's own strokes (alpha over 140), not the pulsing fade's faint edge
        for (const dt of [1100, 1500, 2050, 2500, 2950]) { C12.run(id, ${SERVER0} + dt, ['markers']); const q = C12.box((r, g, b, a) => a > 140); out[dt] = { l: q.l, r: q.r, t: q.t, b: q.b, n: q.n }; }
        C12.done(id); return out;
      })()`);
      assert.ok(k[1500].l - k[1100].l > 8, `before lockAt the marker does not follow its tank (${J(k[1100])} then ${J(k[1500])})`);
      for (const dt of [2500, 2950]) for (const e of ['l', 'r', 't', 'b']) assert.ok(Math.abs(k[dt][e] - k[2050][e]) <= 0.5, `the tracking marker moved after lockAt: ${J(k[2050])} then at ${dt} ${J(k[dt])}`);
    });

    // the times in a phase-2 Geode fight when the Scorpion is on the play plane and on the cave wall
    const geode = snapFrame({ arenaId: 'geode', bossId: 'scorpion', phase: 2, n: 8 });
    const planes = await cdp.ev(`(() => {
      if (!window.C12 || !C12.ST) return null;
      const f = C12.ST.createFight(${J(geode)}); let play = null, behind = null;
      for (let t = ${SERVER0}; t < ${SERVER0 + 60000} && (play === null || behind === null); t += 250) {
        const p = C12.BS.poseAt(f.boss.script, t).plane, q = C12.BS.poseAt(f.boss.script, t + 600).plane;
        if (p === 'play' && q === 'play' && play === null) play = t;
        if (p === 'behind' && q === 'behind' && behind === null) behind = t;
      }
      return { play, behind };
    })()`).catch(() => null);

    await tc('c12 what you see is what you hit', async () => {
      assert.ok(planes && planes.play !== null && planes.behind !== null, `no play or cave-wall time in 60 s of phase 2: ${J(planes)}`);
      const r = await cdp.ev(`(() => {
        const out = [];
        for (const t of [${planes.play}, ${planes.behind}]) for (const cam of [{ cx: ${BOSS_X}, z: 1 }, { cx: ${BOSS_X - 1500}, cy: ${0.55 * WB_H}, z: 1.3 }, { cx: ${BOSS_X + 1000}, cy: ${0.45 * WB_H}, z: 1.8 }]) {
          const id = C12.make(${J(geode)}, { cam }), F = C12.F[id];
          C12.draw(id, t);
          const w = C12.BS.weakSpotAt(F.f.boss.script, t), q = C12.scr(id, ${WB_FX} + w.x01 * ${WB_FW}, w.y01 * ${WB_H});
          out.push({ t, cam, plane: window.__wbBoss.plane, core: window.__wbBoss.core, want: q, order: window.__wbOrder.slice() });
          C12.done(id);
        }
        return out;
      })()`);
      for (const s of r) {
        const d = Math.hypot(s.core.x - s.want.x, s.core.y - s.want.y);
        console.log(`    c12 wysiwyh ${s.plane} t+${s.t - SERVER0} cam ${J(s.cam)}: the drawn weak spot ${d.toFixed(2)} px from toScreen(weakSpotAt)`);
        assert.ok(d <= 1.5, `${s.plane} at ${J(s.cam)}: the drawn weak spot ${J(s.core)} is ${d.toFixed(2)} px from ${J(s.want)}`);
        assert.deepEqual(s.order, C12_ORDER);
      }
      assert.deepEqual(r.map((s) => s.plane), ['play', 'play', 'play', 'behind', 'behind', 'behind']);
    });

    await tc('c12 size steps ease over 1 s', async () => {
      const s = snapFrame({ n: 4 }), m = snapFrame({ n: 4 });
      m.boss.size = 'M'; m.boss.script.size = [{ size: 'M', at: SERVER0 - 50000 }];
      const grow = growFrame({ max: 10000, hp: 8500, size: 'M' });
      const r = await cdp.ev(`(() => {
        const ids = { S: C12.make(${J(s)}), M: C12.make(${J(m)}), G: C12.make(${J(s)}), R: C12.make(${J(s)}, { reduced: true }) };
        C12.apply(ids.G, [${J(grow)}]); C12.apply(ids.R, [${J(grow)}]);
        const h = {};
        for (const [k, id] of Object.entries(ids)) for (const dt of [16, 500, 1000]) { C12.draw(id, ${SERVER0} + dt, ['boss']); const q = C12.box((r, g, b, a) => a > 8); h[k + dt] = q.b - q.t; }
        for (const id of Object.values(ids)) C12.done(id);
        return h;
      })()`);
      console.log(`    c12 size: S ${r.S500.toFixed(1)} px, M ${r.M500.toFixed(1)} px, growing ${r.G16.toFixed(1)} / ${r.G500.toFixed(1)} / ${r.G1000.toFixed(1)} px at 16 / 500 / 1000 ms, reduced ${r.R16.toFixed(1)} px at 16 ms`);
      const step = r.M500 - r.S500, mid = (r.S500 + r.M500) / 2;
      assert.ok(step > 5, `the step S to M is ${step} px`);
      assert.ok(Math.abs(r.G500 - mid) <= Math.max(1.5, 0.1 * step), `at 0.5 s the boss is ${r.G500} px tall, half the step is ${mid} (+-10%)`);
      assert.ok(Math.abs(r.G1000 - r.M1000) <= 1, `at 1 s the boss is ${r.G1000} px, size M ${r.M1000}`);
      assert.ok(Math.abs(r.G16 - r.S16) < Math.abs(r.G16 - r.M16), 'the step was not eased from S');
      assert.ok(Math.abs(r.R16 - r.M16) <= 1, `under reduced motion the boss is ${r.R16} px on the next frame, size M ${r.M16}`);
    });

    await tc('c12 a weak-spot hit sparks gold', async () => {
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snapFrame({ n: 8 }))}), F = C12.F[id], w = C12.BS.weakSpotAt(F.f.boss.script, ${SERVER0});
        const x = ${WB_FX} + w.x01 * ${WB_FW}, y = w.y01 * ${WB_H};
        C12.apply(id, [${J(impactFrame({ id: 900, by: handle(3), weak: true, dmg: 50 }))}].map((m) => ({ ...m, burst: [x, y, 750] })));
        C12.draw(id, ${SERVER0 + 10});
        WB_HOST.fx.clear();
        C12.draw(id, ${SERVER0 + 40}, ['fx']);
        const gold = C12.box((r, g, b, a) => a > 40 && r > 200 && g > 140 && b < 150 && r - b > 90), all = C12.box((r, g, b, a) => a > 40);
        const want = C12.scr(id, x, y), sp = window.__wbSparks.slice();
        C12.done(id); return { gold, all, want, sp };
      })()`);
      const d = Math.hypot(r.gold.cx - r.want.x, r.gold.cy - r.want.y);
      console.log(`    c12 weak spark: ${r.gold.n} gold px of ${r.all.n}, centroid ${d.toFixed(2)} px from the impact`);
      assert.deepEqual(r.sp.map((s) => s.kind), ['gold']);
      assert.ok(r.gold.n >= 20 && r.gold.n >= 0.95 * r.all.n, `${r.gold.n} gold px of the ${r.all.n} drawn`);
      assert.ok(d <= 1.5, `the gold is centred ${d.toFixed(2)} px from the impact point`);
      assert.equal(r.all.white, 0, 'the spark holds #FFFFFF');
    });

    await tc('c12 a hit on a background-plane boss sparks on it', async () => {
      assert.ok(planes && planes.behind !== null, `no cave-wall time: ${J(planes)}`);
      const tb = planes.behind;
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(geode)}, { shells: [] }), F = C12.F[id];
        C12.draw(id, ${tb});
        const p = C12.BS.poseAt(F.f.boss.script, ${tb}), x = ${WB_FX} + p.x01 * ${WB_FW}, y = p.y01 * ${WB_H};
        C12.apply(id, [${J(tickFrame({ t: 0 }))}].map((m) => ({ ...m, t: ${tb} })));
        C12.apply(id, [${J(impactFrame({ id: 901, by: handle(2), dmg: 30 }))}].map((m) => ({ ...m, burst: [x, y, 750] })));
        C12.draw(id, ${tb + 10});
        const order = window.__wbOrder.slice();
        WB_HOST.fx.clear();
        C12.draw(id, ${tb + 40}, ['fx']);
        const amber = C12.box((r, g, b, a) => a > 40 && r > 200 && g > 120 && b < 170 && r - b > 70), drawn = C12.box((r, g, b, a) => a > 40), sp = window.__wbSparks.slice(), want = C12.scr(id, x, y);
        C12.draw(id, ${tb + 40}, ['boss']);
        const k = C12.dpr(), on = WB_HOST.ctx.getImageData(Math.round(want.x * k), Math.round(want.y * k), 1, 1).data[3];
        C12.done(id); return { order, amber, drawn, sp, want, on, plane: window.__wbBoss.plane };
      })()`);
      const d = Math.hypot(r.amber.cx - r.want.x, r.amber.cy - r.want.y);
      console.log(`    c12 cave-wall spark: ${r.amber.n} amber px, centroid ${d.toFixed(2)} px from the impact, boss alpha ${r.on} under it`);
      assert.equal(r.plane, 'behind');
      assert.deepEqual(r.sp.map((s) => s.kind), ['amber']);
      assert.ok(r.amber.n >= 20 && r.amber.n >= 0.95 * r.drawn.n && d <= 1.5, `${r.amber.n} amber px of the ${r.drawn.n} drawn, centred ${d.toFixed(2)} px from the impact`);
      assert.equal(r.drawn.white, 0, 'the spark holds #FFFFFF');
      assert.ok(r.on > 0, 'the spark is not on the drawn boss');
      assert.ok(r.order.indexOf('fx') > r.order.indexOf('shells'), 'the spark is not drawn after the shells');
      // on the cave wall the boss is drawn once a frame, by the arena's o.behind, never again on the play plane
      const log = await cdp.ev(`(() => { const id = C12.make(${J(geode)}, { spy: true }); C12.draw(id, ${tb}); const l = C12.log.slice(); C12.done(id); return l; })()`);
      const bi = log.map((k, i) => (k.startsWith('boss.') ? i : -1)).filter((i) => i >= 0);
      assert.equal(bi.length, 1, `the cave-wall boss drawn ${bi.length} times (${log.join(', ')})`);
      assert.ok(bi[0] > log.indexOf('arena.draw') && bi[0] < log.indexOf('arena.end'), `the cave-wall boss is not drawn inside the arena (${log.join(', ')})`);
    });

    await tc('c12 edge markers are the approved look, the YOU marker red while covered', async () => {
      const snap = snapFrame({ n: 8 }), youX = snap.players[0][5];
      for (const p of snap.players) if (p[3] === -1) p[10] = 3;
      const A = atkFrame({ a: { id: 703, t0: SERVER0, markerAt: SERVER0, impactAt: SERVER0 + 4000, markers: [{ k: 'circle', x: youX, r: 800 }] } });
      await cdp.ev(`window.WB_CAM_DATA = ${read('test/fixtures/wb-approved/wb-cam-data.json')}; ${read('test/fixtures/wb-approved/wb-camera.js')}; true`);
      const r = await cdp.ev(`(() => {
        const out = {};
        for (const reduced of [false, true]) {
          const id = C12.make(${J(snap)}, { cam: { cx: ${BOSS_X + 3000}, z: 1.6 }, reduced }); C12.apply(id, [${J(A)}]);
          const hs = [];
          for (const dt of [500, 750]) { C12.draw(id, ${SERVER0} + dt, ['edges']); hs.push(C12.hash([{ l: 0, t: 0, r: C12.vw(), b: C12.vh() }])[0]); }
          if (!reduced) {
            C12.draw(id, ${SERVER0 + 500}, ['edges']);
            const marks = window.__wbMarks.map((m) => ({ ...m, dot: m.gold })), T = window.__wbMarksT, c2 = C12.cv2, k = C12.dpr();
            c2.width = WB_HOST.canvas.width; c2.height = WB_HOST.canvas.height;
            const g = c2.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); WB_CAMERA.drawMarkers(g, marks, T, false);
            const a = WB_HOST.ctx.getImageData(0, 0, c2.width, c2.height).data, b = g.getImageData(0, 0, c2.width, c2.height).data;
            let diff = 0, ink = 0; for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) diff++; if (i % 4 === 3 && a[i]) ink++; }
            out.marks = window.__wbMarks.map((m) => ({ kind: m.kind, color: m.color, pulse: m.pulse, label: m.label })); out.diff = diff; out.ink = ink;
          }
          out[reduced ? 'reduced' : 'full'] = hs;
          C12.done(id);
        }
        return out;
      })()`);
      console.log(`    c12 edges: ${r.marks.map((m) => m.kind + (m.label ? ' ' + m.label : '')).join(', ')}; ${r.ink} px drawn, ${r.diff} bytes off the approved drawMarkers`);
      const youM = r.marks.find((m) => m.kind === 'you');
      assert.ok(youM && youM.color === '#ff3b30' && youM.pulse, `the YOU marker ${J(youM)}`);
      assert.ok(r.marks.some((m) => m.kind === 'squad' && m.label), `no squad marker: ${J(r.marks)}`);
      assert.ok(r.ink > 100, `${r.ink} marker px`);
      assert.equal(r.diff, 0, 'the edge markers are not the approved drawMarkers\' pixels');
      assert.notEqual(r.full[0], r.full[1], 'the covered YOU marker does not pulse');
      assert.equal(r.reduced[0], r.reduced[1], 'under reduced motion the YOU marker is not steady');
    });

    await tc('c12 each boss\'s body-riding attack effects draw in the game', async () => {
      // ruling C10-N11: every attack draw gets P.at and P.t, and no body-riding effect is dropped. Each boss
      // weapon (its minion's has no boss pose to ride) is laid as c10Fight lays it, in a fight of that
      // boss's own, and drawn by the renderer every 0.25 s from t0 to 1 s past the impact while the body
      // moves through the weapon's beat. In every frame both layers are drawn, the back one before the
      // body (after it on the cave wall) and the front one after, under the body's own transform, with
      // P.at(k) the very pose the body is drawn with and P.from P.at at the release moment. What P.at places
      // (the frame drawn from the renderer's P against the same P less P.at) is each module's body-riding
      // effects (C12_RIDES): at least 50 px of them in some frame, 20 of those on the drawn body's box (the
      // frame drawn without the weapon), and under 50 px in every frame of any other weapon
      for (const boss of C10_PORTED) {
        for (const w of weaponIds(boss).filter((x) => !x.startsWith('minion_'))) {
          const { recs, a } = c10Fight(boss, w);
          const ph = recs.find((q) => q.kind === 'phase'), mg = recs.find((q) => q.kind === 'mega'), p = ph ? ph.phase : 1;
          const o = { bossId: boss, arenaId: BOSSES[boss].arena, n: 8, phase: p, openAt: SERVER0, startAt: SERVER0 + ENTRANCE_MS };
          let t = o.startAt + 1000;
          if (p >= 2) { o.phase2At = t; t += TRANSITION_MS + 1000; }
          if (p === 3) { o.phase3At = t; t += TRANSITION_MS + 1000; }
          if (mg) { o.megaAt = t; t += MERGE_MS + 1500; }
          const d = t - a.t0, sh = { ...a, t0: a.t0 + d, markerAt: a.markerAt + d, impactAt: a.impactAt + d };
          if (a.lockAt !== undefined) { sh.lockAt = a.lockAt + d; sh.track = a.track.map((q) => ({ ...q, lockAt: q.lockAt + d })); }
          o.attacks = [sh]; o.now = sh.t0 - 250;
          const Tk = (sh.impactAt - sh.t0) / 1000, ks = Array.from({ length: Math.floor((Tk + 1) * 4) + 1 }, (_, i) => i / 4);
          // the mega form is fought zoomed out (the fight's own floor, Z_FIGHT_MIN x z_base: about the mega
          // form's fit), which shows the sky above the frame its parts reach into
          const fr = await cdp.ev(`C12.ride(${J(snapFrame(o))}, ${J(w)}, ${J(ks)}, ${J(mg ? { z: CAM.Z_FIGHT_MIN } : null)})`);
          const tag = `${boss} ${w}`;
          for (const q of fr) {
            const at = `${tag} at k ${q.k} s`;
            assert.equal(q.again, 0, `${at}: the same frame drawn again differs in ${q.again} px`);
            assert.equal(q.nBody, 1, `${at}: the body drawn ${q.nBody} times`);
            assert.deepEqual(q.layers, ['back', 'front'], `${at}: the layers drawn`);
            assert.ok(q.rec, `${at}: the draw is not given the record and its k`);
            assert.ok(q.at, `${at}: P.at is not given`);
            assert.ok(q.atBody, `${at}: P.at(k) is not the pose the body is drawn with`);
            assert.ok(q.fromRel, `${at}: P.from is not P.at at the release moment`);
            assert.ok(q.sameM, `${at}: the attack is not drawn under the body's transform`);
            assert.ok(q.order, `${at}: the layers are not drawn around the body (${q.plane})`);
          }
          const atk = Math.max(...fr.map((q) => q.atk)), ride = fr.filter((q) => q.ride >= 50);
          console.log(`    c12 rides ${tag}: ${atk} px drawn at most; P.at places ${Math.max(...fr.map((q) => q.ride))} px at most, at least 50 in ${ride.length} of ${fr.length} frames, ${ride.length ? Math.max(...ride.map((q) => q.rideIn)) : 0} px of them on the drawn body at most`);
          assert.ok(atk > 0, `${tag}: the attack draws nothing in the game`);
          const rides = (C12_RIDES[boss] || []).includes(w);
          assert.equal(ride.length > 0, rides, rides ? `${tag}: no body-riding effect drawn (P.at places nothing)` : `${tag}: P.at places pixels, but the weapon is not in C12_RIDES.${boss}`);
          if (rides) assert.ok(ride.some((q) => q.rideIn >= 20), `${tag}: what P.at places is never on the drawn body (${J(ride.map((q) => [q.k, q.ride, q.rideIn, q.box]))})`);
        }
      }
    });

    await tc('c12 no page errors at 874 x 402', () => { assert.deepEqual(cdp.errors.splice(0), [], 'page errors'); });

    await up(874, 402, 3);
    await tc('c12 a frame whose sprites outgrow the budget draws every one (DPR 3, the closest pinch)', async () => {
      // High detail draws at DPR 3 and a pinch reaches PINCH_MAX x z_base: a sprite is then about 0.8 MB at
      // 874 x 402, so the looks of the tanks in one view hold far more than the cache's 8 MB. A frame asks for all its
      // sprites before it draws one, so the cache must give back none of them in that frame (a canvas of
      // 0 x 0 makes drawImage throw, every frame). Every tank its own look (skin and aim); the same view
      // twice (all hits, nothing painted again), then the same view with all but five of its tanks dead:
      // every sprite a hit, so the frame's trim() alone takes the cache back within its budget
      const snap = snapFrame({ n: 50 });
      snap.players.forEach((p, i) => { p[2] = WB_SKINS[i % WB_SKINS.length]; });
      const ticks = [100, 200].map((dt) => tickFrame({ t: SERVER0 + dt, all: true, m: snap.players.map((p, i) => [p[0], WB_FX + 120 + 240 * i, p[6], 200 + 30 * i]) }));
      const keep = new Set([22, 23, 24, 25, 26]);
      const dead = hitFrame({ hits: snap.players.filter((p, i) => i > 0 && !keep.has(i)).map((p) => [p[0], 0, p[8], true]) });
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}), F = C12.F[id], vh = C12.vh(); C12.apply(id, ${J(ticks)});
        const X = WB_HOST.ctx, di = X.drawImage, out = { dpr: C12.dpr(), frames: [] };
        let got = [];
        X.drawImage = function (img, ...a) { if (img !== WB_HOST.canvas && a.length === 4) got.push(img.width > 0 && img.height > 0); return di.call(this, img, ...a); };
        try {
          F.cam.cx = ${BOSS_X}; F.cam.z = ${CAM.K.PINCH_MAX} * F.cam.zb; F.cam.cy = F.f.world.h[${BOSS_X}] - 0.2 * vh / F.cam.z;
          [0, 1, 2].forEach((i) => {
            if (i === 2) C12.apply(id, [${J(dead)}]);
            got = []; let err = null;
            try { C12.draw(id, ${SERVER0 + 1000} + 16 * i, ['tanks']); } catch (e) { err = String((e && e.message) || e); }
            out.frames.push({ err, drawn: got.length, whole: got.filter(Boolean).length, inView: window.__wbCounts ? window.__wbCounts.tanks : -1, zoom: window.__wbCam ? window.__wbCam.zoom / F.cam.zb : null, ...F.sprites.stats() });
          });
        } finally { X.drawImage = di; C12.done(id); }
        return out;
      })()`);
      const [a, b, c] = r.frames;
      const one = a.bytes / a.misses;
      console.log(`    c12 DPR ${r.dpr} at ${CAM.K.PINCH_MAX} z_base: ${a.drawn} sprites drawn, ${a.bytes} bytes held (${one} a look); the same view again ${b.misses - a.misses} painted, ${b.bytes} bytes; five left: ${c.drawn} drawn, ${c.misses - b.misses} painted, ${c.bytes} bytes`);
      assert.equal(r.dpr, 3, 'the page draws at DPR 3');
      for (const [i, q] of r.frames.entries()) {
        assert.equal(q.err, null, `frame ${i + 1} throws`);
        assert.ok(q.drawn > 0 && q.drawn === q.inView, `frame ${i + 1}: ${q.drawn} sprites drawn, ${q.inView} tanks in view`);
        assert.equal(q.whole, q.drawn, `frame ${i + 1}: ${q.drawn - q.whole} sprites drawn from a canvas the cache took back`);
      }
      assert.ok(a.bytes > 8388608, `the view's looks hold ${a.bytes} bytes: the case never outgrows the 8 MB budget`);
      assert.equal(b.misses, a.misses, 'the same view painted its looks again');
      assert.ok(r.frames.every((q) => q.zoom === CAM.K.PINCH_MAX), `the zoom drawn: ${r.frames.map((q) => q.zoom).join(', ')} z_base`);
      assert.ok(c.drawn === 5 && c.misses === b.misses, `${c.drawn} tanks drawn, ${c.misses - b.misses} painted, with five left (all hits)`);
      assert.ok(c.bytes <= 8388608, `${c.bytes} bytes held after a frame whose five looks fit the budget (at most 8 MB)`);
    });
    await tc('c12 no page errors at 874 x 402, DPR 3', () => { assert.deepEqual(cdp.errors.splice(0), [], 'page errors'); });

    await up(750, 238);
    await tc('c12 squad names never overlap', async () => {
      const snap = snapFrame({ n: 12 });
      for (const p of snap.players) if (p[3] === -1 && [2, 3, 4, 5, 6].includes(p[4])) p[10] = 7;
      const r = await cdp.ev(`(() => {
        const id = C12.make(${J(snap)}, { cam: { cx: ${laneX('lunar', -1, 4)}, z: 1 } });
        C12.draw(id, ${SERVER0 + 400});
        const names = C12.F[id].r.names(), vw = C12.vw(), vh = C12.vh(); C12.done(id); return { names, vw, vh };
      })()`);
      console.log(`    c12 names at 750x238: ${r.names.map((n) => `${n.label} row ${n.row}`).join(', ')}`);
      assert.ok(r.names.length >= 2, `${r.names.length} names drawn`);
      disjoint(r.names, 'name');
      for (const n of r.names) {
        assert.ok(n.px >= 12 && n.b - n.t >= 12, `${n.label} at ${n.px} px`);
        assert.ok(n.row >= 0 && n.row <= 2, `${n.label} on row ${n.row}`);
        assert.ok(n.row === 0 || (n.line && n.line.y1 <= n.line.y0), `${n.label} is lifted to row ${n.row} without a leader line`);
        assert.ok(n.l >= 0 && n.r <= r.vw && n.t >= 0 && n.b <= r.vh, `${n.label} leaves the view`);
      }
      assert.deepEqual(cdp.errors.splice(0), [], 'page errors');
    });
  } finally { cdp.close(); srv.stop(); }
}

// ---- c15: the cinema in the real page (the merge, the trips, the finale's flash) ----
// WHY c15 EXISTS HERE. The cinema is a function of the fight's server time: two
// players whose clocks differ by seconds must see the same merge frame, the
// trips to the boss and back must be the approved ones (a pan within one view
// width, else a crossfade; a cut under reduced motion), the mega fight must sit
// at its approved zoom, the finale must flash once at its beat, and no edge
// marker may be drawn while a cinema has the screen.
if (want('c15')) {
  const srv = await startServer();
  const cdp = await openChrome();
  const J = (v) => JSON.stringify(v);
  let EV = 900;
  const openFight = async (o = {}) => {
    const snap = snapFrame({ hpFrac: 0.4, ...o, ev: ++EV });
    await cdp.ev(`(handle(${J(snap)}), true)`);
    if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev} && WB.peek().drawnAt !== null`, 30000, 150))) throw new Error('fight ' + snap.ev + ' never drew a frame');
    return snap;
  };
  // the clock frozen for body, which runs in one go: at(S) draws a frame at server time S
  const FROZEN = (body) => `(() => {
    let T = performance.now();
    performance.now = () => T;
    const at = (S) => { T += S - WB.now(); WB.frame(1 / 60, T); return T; };
    const span = (a, b, fn) => { const n = Math.round((b - a) * 60 / 1000); for (let i = 0; i <= n; i++) { const S = a + i * 1000 / 60; at(S); fn(S, i); } };
    const cam = () => { const c = WB.peek().cam; return { cx: c.cx, cy: c.cy, z: c.z, zb: c.zb, vw: c.vw, vh: c.vh, frame: c.frame && { cx: c.frame.cx, z: c.frame.z } }; };
    window.__wbPerf = true;
    try { ${body} } finally { delete performance.now; window.__wbPerf = false; }
  })()`;
  const motion = async (reduced) => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
    if (!(await cdp.until(`MOTION_OK === ${!reduced}`, 5000))) throw new Error('MOTION_OK did not follow the media query');
  };
  const page = async () => {
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: `try { localStorage.setItem('cc_wb_seen', '1'); } catch {}` });
    await stubSocket(cdp);
    await motion(false);
  };
  // every arena tile the fight's view needs baked, so a frame drawn now does not depend on how many
  // frames the page happened to draw before it
  const settled = () => cdp.until(`(() => { const A = WB_ARENAS[WB.peek().f.arenaId]; return !A.tileStats || A.tileStats().waiting === 0; })()`, 20000, 100);
  const MEGA_AT = SERVER0 + 4000;
  const mega = megaFrame({ at: MEGA_AT, xm: 0.4, max: 30000 });

  try {
    await t('c15 the mega fight\'s zoom is the approved one', async () => {
      const DATA = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/wb-approved/wb-cam-data.json'), 'utf8'));
      assert.deepEqual(DATA.frames.map((f) => f[1]), [...MEGA_ZOOM_FH], 'the approved frames\' heights');
      for (const id of C10_ALL) {
        assert.deepEqual([...MEGA_ZOOM[id]], [DATA.megaZoom[id]['518x238'], DATA.megaZoom[id]['874x402']], id + ': MEGA_ZOOM is not wb-cam-data.json megaZoom');
        assert.equal(megaZoom(id, 238.3), DATA.megaZoom[id]['518x238'], id + ' at the dock-open frame');
        assert.equal(megaZoom(id, 402), DATA.megaZoom[id]['874x402'], id + ' at 874 x 402');
      }
      await page();
      for (const id of C10_ALL) {
        const B = BOSSES[id];
        await openFight({ bossId: id, arenaId: B.arena, lv: B.level });
        const r = await cdp.ev(FROZEN(`at(${MEGA_AT - 100}); const before = cam();
          handle(${J(mega)}); span(${MEGA_AT}, ${MEGA_AT + 8000}, () => {});
          const F = WB_GEOM.fitFrame(WB.peek().cam.vw, WB.peek().cam.vh);
          return { before, after: cam(), fh: F.fh };`));
        const want = Math.max(megaZoom(id, r.fh), CAM.Z_FIGHT_MIN);
        console.log(`    c15 ${id}: the fight at ${(r.before.frame.z / r.before.zb).toFixed(4)} z_base, after the merge ${(r.after.frame.z / r.after.zb).toFixed(4)} (megaZoom ${megaZoom(id, r.fh).toFixed(4)} at fh ${r.fh.toFixed(1)}; the fight's floor ${CAM.Z_FIGHT_MIN})`);
        assert.ok(Math.abs(r.after.frame.z / r.after.zb - want) < 1e-9, `${id}: the mega fight's framing at ${r.after.frame.z / r.after.zb} z_base, not ${want}`);
        assert.ok(Math.abs(r.after.z - r.after.frame.z) < 1e-3 * r.after.zb, `${id}: the camera at ${r.after.z}, not its framing's ${r.after.frame.z}`);
      }
    });

    await t('c15 trips to the boss', async () => {
      // pinch: your two-finger zoom before the merge (x z_base, held), else the fight's own framing
      const trip = async (lane, reduced, pinch = 0) => {
        await motion(reduced);
        await openFight({ youLane: lane });
        return cdp.ev(FROZEN(`${pinch ? `WB.gesture('pinch', { scale: ${pinch} }); span(${MEGA_AT - 1500}, ${MEGA_AT - 600}, () => {});` : ''}
          at(${MEGA_AT - 100}); const c0 = cam(); handle(${J(mega)});
          const go = [], back = [];
          span(${MEGA_AT}, ${MEGA_AT + 1000}, (S) => { const w = window.__wbCine; go.push({ S, cx: WB.peek().cam.cx, z: WB.peek().cam.z, fade: w.fade && w.fade.a }); });
          const tin = WB.peek().cine.trip;
          span(${MEGA_AT + 1000}, ${MEGA_AT + 5990}, () => {}); const boss = cam();
          span(${MEGA_AT + 6000}, ${MEGA_AT + 7200}, (S) => { const w = window.__wbCine; back.push({ S, cx: WB.peek().cam.cx, fade: w.fade && w.fade.a, back: w.back }); });
          return { c0, go, back, tin, boss, tout: WB.peek().cine.back, end: cam() };`));
      };
      // bossTrip's rule (wb-camera.js): a pan when the boss is within one view width of the camera, else a crossfade
      const near = (c, x) => Math.abs(x - c.cx) <= c.vw / c.z;
      try {
        // lane 3 at 874 x 402: the boss within one view width, a 0.8 s pan there and a 0.9 s pan back
        const a = await trip(3, false);
        assert.ok(near(a.c0, BOSS_X), 'lane 3: the boss more than one view width from the fight camera');
        assert.deepEqual({ kind: a.tin.kind, ms: a.tin.ms, of: a.tin.of }, { kind: 'pan', ms: 800, of: 'merge' }, 'lane 3: the trip there');
        const d0 = Math.abs(a.c0.cx - BOSS_X), at = (list, ms) => list.find((f) => f.S >= list[0].S + ms - 1e-6);
        assert.ok(d0 > 50, 'lane 3: the fight camera already on the boss');
        assert.ok(Math.abs(at(a.go, 100).cx - BOSS_X) > 0.3 * d0, 'lane 3: no pan, the camera was at the boss within 0.1 s');
        assert.ok(Math.abs(at(a.go, 900).cx - BOSS_X) < 0.01 * d0, 'lane 3: the pan had not arrived by 0.9 s: ' + at(a.go, 900).cx);
        for (let i = 1; i < a.go.length; i++) assert.ok(Math.abs(a.go[i].cx - BOSS_X) <= Math.abs(a.go[i - 1].cx - BOSS_X) + 1e-6, 'lane 3: the pan turned back at ' + a.go[i].S);
        assert.ok(a.go.every((f) => f.fade === null), 'lane 3: a crossfade on a pan');
        assert.deepEqual({ kind: a.tout.kind, ms: a.tout.ms, of: a.tout.of }, { kind: 'pan', ms: 900, of: 'merge' }, 'lane 3: the way back');
        assert.ok(Math.abs(at(a.back, 100).cx - a.end.cx) > 0.3 * Math.abs(BOSS_X - a.end.cx), 'lane 3: no pan back');
        assert.ok(a.back.some((f) => f.back !== null && f.back > 0.5), 'lane 3: the fusion was not drawn on the way back');
        assert.ok(Math.abs(a.end.cx - a.end.frame.cx) < 0.01 * Math.abs(BOSS_X - a.end.frame.cx), 'lane 3: not back on the fight framing by 1.2 s');

        // lane 20, zoomed in (the real page's fight view is 874 x 259 under the HUD and the dock: at z_base it
        // spans 18,625 world units, more than the 15,587 the clamp lets the camera stand from the boss, so a
        // crossfade needs your pinch): farther than one view width, a 0.3 s crossfade (the camera cuts under it)
        const b = await trip(20, false, CAM.K.PINCH_MAX);
        assert.ok(b.c0.z / b.c0.zb > 2, 'lane 20: the pinch did not zoom in: ' + b.c0.z / b.c0.zb);
        assert.ok(!near(b.c0, BOSS_X), 'lane 20: the boss within one view width of the pinched camera');
        assert.deepEqual({ kind: b.tin.kind, ms: b.tin.ms }, { kind: 'fade', ms: 300 }, 'lane 20: the trip there');
        assert.ok(Math.abs(b.go[0].cx - BOSS_X) < 1, 'lane 20: the camera did not cut to the boss');
        const fades = b.go.filter((f) => f.fade !== null);
        assert.ok(fades.length >= 15 && fades.length <= 19, `lane 20: the crossfade lasted ${fades.length} frames`);
        for (let i = 1; i < fades.length; i++) assert.ok(fades[i].fade < fades[i - 1].fade, 'lane 20: the old frame did not fade out');
        assert.ok(b.go.filter((f) => f.S >= MEGA_AT + 300).every((f) => f.fade === null), 'lane 20: the crossfade outlasted 0.3 s');
        // the way back by the same rule, from the boss's camera to the fight's framing (the pinch is spent)
        const nb = near(b.boss, b.end.frame.cx);
        assert.deepEqual({ kind: b.tout.kind, ms: b.tout.ms, of: b.tout.of }, { kind: nb ? 'pan' : 'fade', ms: nb ? 900 : 300, of: 'merge' }, 'lane 20: the way back');
        if (nb) assert.ok(Math.abs(at(b.back, 100).cx - b.end.cx) > 0.3 * Math.abs(BOSS_X - b.end.cx), 'lane 20: no pan back');
        else { assert.ok(Math.abs(b.back[0].cx - b.end.frame.cx) < 1, 'lane 20: the camera did not cut back'); assert.ok(b.back.filter((f) => f.fade !== null).length >= 15, 'lane 20: no crossfade back'); }
        console.log(`    c15 trips: lane 3 a ${a.tin.kind} ${a.tin.ms} ms there and a ${a.tout.kind} ${a.tout.ms} ms back; lane 20 pinched to ${(b.c0.z / b.c0.zb).toFixed(2)} z_base a ${b.tin.kind} ${b.tin.ms} ms there and a ${b.tout.kind} ${b.tout.ms} ms back`);

        // reduced motion: cuts both ways, no crossfade
        const c = await trip(3, true);
        assert.deepEqual({ kind: c.tin.kind, ms: c.tin.ms }, { kind: 'cut', ms: 0 }, 'reduced: the trip there');
        assert.ok(Math.abs(c.go[0].cx - BOSS_X) < 1, 'reduced: the camera did not cut to the boss');
        assert.deepEqual({ kind: c.tout.kind, ms: c.tout.ms }, { kind: 'cut', ms: 0 }, 'reduced: the way back');
        assert.ok(Math.abs(c.back[0].cx - c.end.frame.cx) < 1, 'reduced: the camera did not cut back');
        assert.ok([...c.go, ...c.back].every((f) => f.fade === null && !f.back), 'reduced: a crossfade or a pan');
      } finally { await motion(false); }
    });

    await t('c15 every player sees the same merge frame', async () => {
      // the merge late enough that neither clock has passed it after the tiles bake (up to 20 s) and the pong
      const M2 = SERVER0 + 40000, mega2 = megaFrame({ at: M2, xm: 0.4, max: 30000 });
      const looks = [];
      for (const d of [3000, -2000]) {
        await page();
        await openFight({});
        assert.ok(await settled(), 'the arena\'s tiles never finished baking');
        // the server's clock d ms off what the snap set: a pong, round trip 0
        // (the frame hashed in the same frozen evaluation: the page's own next frame would draw at its real time)
        const r = await cdp.ev(FROZEN(`const c = performance.now(), off0 = WB.now() - c; handle({ type: 'wb', op: 'pong', c, now: WB.now() + ${d} });
          const off = WB.now() - c, early = WB.now() < ${M2 - 100}; at(${M2 - 100}); handle(${J(mega2)});
          span(${M2}, ${M2 + 2500}, () => {});
          const cv = WB_HOST.canvas, hashOf = () => { const px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
            let h = 0x811c9dc5; for (let i = 0; i < px.length; i++) { h ^= px[i]; h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16).padStart(8, '0'); };
          const out = { early, moved: off - off0, tf: window.__wbCine.tf, kind: window.__wbCine.kind, order: [...(window.__wbOrder || [])], cam: cam(), hash: hashOf(), w: cv.width, h: cv.height };
          at(${M2 + 2550}); out.next = hashOf();
          return out;`));
        looks.push(r);
      }
      console.log(`    c15 merge frame at +2.5 s: the pongs moved the clocks ${looks.map((l) => Math.round(l.moved)).join(' and ')} ms, hashes ${looks.map((l) => l.hash).join(' and ')} (${looks[0].w} x ${looks[0].h})`);
      assert.ok(looks.every((l) => l.early), 'a clock had passed the merge before it came');
      assert.ok(Math.abs(looks[0].moved - looks[1].moved - 5000) < 1000, 'the two clocks were not set apart');
      for (const l of looks) assert.deepEqual({ kind: l.kind, tf: l.tf, order: l.order }, { kind: 'merge', tf: 2.5, order: ['fusion'] }, 'the merge at +2.5 s');
      assert.ok(looks.every((l) => l.next !== l.hash), 'the fusion did not move in 50 ms (a blank or frozen frame)');
      assert.deepEqual(looks[0].cam, looks[1].cam, 'the two cameras');
      assert.equal(looks[0].hash, looks[1].hash, 'the two frames differ');
    });

    await t('c15 joining mid-merge shows the right second', async () => {
      await page();
      await openFight({});
      const snap = snapFrame({ hpFrac: 0.4, ev: ++EV, megaAt: SERVER0 - 2500, max: 30000, xm: 0.4 });
      const r = await cdp.ev(FROZEN(`at(${SERVER0} - 300); handle(${J(snap)});
        const out = []; span(${SERVER0}, ${SERVER0 + 100}, (S) => out.push({ S, ev: WB.peek().f.ev, kind: window.__wbCine && window.__wbCine.kind, tf: window.__wbCine && window.__wbCine.tf, bar: document.querySelector('#wbHud .bp').textContent }));
        return { out, trip: WB.peek().cine.trip };`));
      const ST = await import('../public/wb/wb-state.js');
      assert.equal(r.out[0].ev, snap.ev, 'the snap did not open at once (its art not loaded?)');
      assert.deepEqual({ kind: r.trip.kind, ms: r.trip.ms }, { kind: 'cut', ms: 0 }, 'the trip for a player who joins mid-merge');
      for (const f of r.out) {
        assert.equal(f.kind, 'merge');
        assert.ok(Math.abs(f.tf - (f.S - (SERVER0 - 2500)) / 1000) <= 1 / 60 + 1e-9, `at ${f.S}: the fusion at ${f.tf} s`);
      }
      assert.ok(Math.abs(r.out[0].tf - 2.5) <= 1 / 60 + 1e-9, 'the first frame at ' + r.out[0].tf + ' s');
      // the bar as bossBar says at that moment
      const f = ST.createFight(snap);
      for (const q of r.out) assert.equal(q.bar, ST.bossBar(f, q.S).pct + '%', `the bar at ${q.S}`);
    });

    await t('c15 one flash in the finale', async () => {
      await page();
      await openFight({});
      const E = SERVER0 + 5000;
      const r = await cdp.ev(FROZEN(`at(${E} - 100); handle(${J(endFrame({ kind: 'defeat', at: E, fb: null }))}); S.flash = 0;
        const on = []; let last = S.flash, fs = null, shake = 0;
        span(${E}, ${E} + 7200, (S0) => { const c = WB.peek().cine, w = window.__wbCine; if (c.kind === 'finale' && fs === null) fs = c.at; if (c.kind === 'finale' && w && w.shake > shake) shake = w.shake; if (S.flash > last + 1e-9) on.push(S0); last = S.flash; });
        return { on, fs, shake, flashAt: window.__wbCine && window.__wbCine.flashAt };`));
      console.log(`    c15 the finale from ${r.fs - E} ms after the end: flash onsets at ${r.on.map((x) => (x - r.fs).toFixed(0)).join(', ')} ms into it, the shake at most ${r.shake}`);
      assert.equal(r.fs, E + 3000, 'the finale\'s start');
      assert.equal(r.on.length, 1, 'flash onsets');
      assert.ok(Math.abs(r.on[0] - r.fs - 2800) <= 50, 'the flash at ' + (r.on[0] - r.fs) + ' ms into the finale');
      assert.ok(r.shake > 0 && r.shake <= 14, 'the finale\'s shake at most ' + r.shake);
      // a finale whose beat is already past when it is first drawn (a page that slept, a late tab): no flash
      await openFight({});
      const late = await cdp.ev(FROZEN(`at(${E} - 100); handle(${J(endFrame({ kind: 'defeat', at: E, fb: null }))}); S.flash = 0;
        span(${E}, ${E + 100}, () => {}); at(${E + 3000 + 2800 + 600}); const a = S.flash, k = WB.peek().cine.kind;
        span(${E + 3000 + 2800 + 617}, ${E + 3000 + 3900}, () => {}); return { a, b: S.flash, k };`));
      assert.deepEqual(late, { a: 0, b: 0, k: 'finale' }, 'a flash for a beat that had already passed');
    });

    await t('c15 no edge markers during the cinema', async () => {
      // the Hydra from lane 20: its mega fight's framing (0.94 z_base) leaves the boss off the view, so markers
      // would show in the last quarter of the pan back, while the fusion still fades out over the fight
      await openFight({ youLane: 20, bossId: 'hydra', arenaId: BOSSES.hydra.arena, lv: BOSSES.hydra.level });
      const marks = `const marks = (from, to) => { const n = []; span(from, to, (S) => n.push(window.__wbMarks.length)); return n; };`;
      const r = await cdp.ev(FROZEN(`${marks}
        const fight = marks(${MEGA_AT - 500}, ${MEGA_AT - 100});
        handle(${J(mega)});
        const merge = marks(${MEGA_AT}, ${MEGA_AT + 5990});
        const back = marks(${MEGA_AT + 6000}, ${MEGA_AT + 6890}), trip = WB.peek().cine.back;
        const after = marks(${MEGA_AT + 6900}, ${MEGA_AT + 7400});
        return { fight, merge, back, trip, after };`));
      assert.ok(r.fight.every((n) => n > 0), 'no edge marker in the fight before the merge (the boss is off the view from lane 20)');
      assert.ok(r.merge.every((n) => n === 0), 'an edge marker during the merge');
      assert.deepEqual({ kind: r.trip.kind, ms: r.trip.ms }, { kind: 'pan', ms: 900 }, 'lane 20: the way back');
      assert.ok(r.back.every((n) => n === 0), 'an edge marker while the camera comes back from the merge (the fusion still over the fight)');
      assert.ok(r.after.every((n) => n > 0), 'the edge markers did not come back after the merge (the boss off the view)');
      // the end's cinema from lane 20 of a fresh fight (one evaluation each: CDP answers within 15 s)
      await openFight({ youLane: 20 });
      const E = SERVER0 + 3000;
      const rE = await cdp.ev(FROZEN(`${marks} const fight = marks(${E - 500}, ${E - 100}); handle(${J(endFrame({ kind: 'defeat', at: E, fb: null }))});
        return { fight, end: marks(${E}, ${E + 7000}) };`));
      assert.ok(rE.fight.every((n) => n > 0), 'no edge marker in the fight before the end (the boss is off the view from lane 20)');
      assert.ok(rE.end.every((n) => n === 0), 'an edge marker during the replay, the finale or the card');
      await openFight({ youLane: 20 });
      const r2 = await cdp.ev(FROZEN(`handle(${J(endFrame({ kind: 'escape', at: SERVER0 + 3000, fb: null }))});
        const n = [], k = []; span(${SERVER0 + 3000}, ${SERVER0 + 6000}, (S) => { n.push(window.__wbMarks.length); const c = WB.peek().cine; k.push([S, c.kind, c.card]); }); return { n, k };`));
      assert.ok(r2.n.every((n) => n === 0), 'an edge marker during the escape');
      // the escape's 3 s, then the score card at end.at + 3000
      for (const [S, kind, card] of r2.k) assert.deepEqual({ kind, card }, S < SERVER0 + 6000 ? { kind: 'escape', card: false } : { kind: null, card: true }, `the escape at ${S - SERVER0 - 3000} ms`);
    });

    await t('c15 no page errors', () => { assert.deepEqual(cdp.errors.splice(0), []); });
  } finally { cdp.close(); srv.stop(); }
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
