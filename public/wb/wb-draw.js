// THE FIGHT RENDERER (Plan C task C12; spec 2.4, 2.7, 2.8, 3.0, 6.3, 6.5, 6.7,
// 6.12, 6.13).
//
// WHY THIS FILE EXISTS. A World Boss frame is drawn from many owners' parts:
// the approved arena and boss modules (public/wb/art/), the locked tank and
// the explosion effects lent by app.js (window.WB_HOST), the fight's state
// (wb-state.js), shells (wb-shells.js), camera (wb-camera.js) and edge
// markers (wb-markers.js). Each part is right only in its place: the spec's
// draw order (6.5), one projection for all of them (what you see is what you
// hit, 3.0), the comfort rules (6.2, 6.7: only your own detonations and
// heavy boss attacks near you flash or shake, at most one flash onset a
// second, booms pooled at 4 a second), the legibility rules (no word under
// 12 px, names and numbers that never overlap) and the budgets of 6.13
// (sprites for the other tanks, nothing built per frame). This file is the one
// place that puts them together, so none of those rules is spread over the
// callers.
//
// What it must never do: draw a tank except through the host (the locked
// drawTank: host.paintTank via the sprite cache, host.drawTankLive for
// yours); change any approved module's pixels (it calls draw, drawMega,
// drawMinion, attacks[w].draw, arena.draw and drawFront as they are, and
// the edge markers' drawMarkers is the approved one, ported unchanged);
// draw a background-plane boss twice (only through o.behind); flash or
// shake for another player's blast; let anything reach #FFFFFF; build a
// canvas, gradient or string per frame once the fight is running (the few
// sprites it needs are built once, the first time); or read the time
// itself (every time comes in serverNow, server ms; only the test hooks'
// section timings read the page's clock).
//
// The frame (6.5): arena (o.behind draws a boss on the cave wall), player
// hazards, the boss (its attacks' back layer first), minions, other tanks
// from sprites (only those in view, each side from its outermost lane
// inward), your tank live with the YOU marker, squad names, crates in gold
// loot beams, warning markers, the attacks' front layer, shells, blast
// effects (back then front) and hit sparks, damage numbers, arena.drawFront,
// then the edge markers (none while suppressed) and C15's letterbox hook.
//
// The cinema (task C15; wb-cinema.js times it, wb.js steps its camera and
// hands its state in as `cinema`): the entrance and the end draw the boss
// with its module's entrance, finale or escape (the same draw rules as the
// fight: no groundAt, the real hp, the cinema scale s.cine of the Arena
// detail level, ruling C10-N5) inside the fight's own frame; the final-blow
// replay draws the shell flown again, on the replay's clock, under the
// killcam's look (host.killcamLook), or under reduced motion a still card;
// the merge draws the module's fusion in game mode (its own arena camera,
// the tanks through drawPlay from the sprite cache, the letterbox bars by
// fusionLetterbox), wrapped in the fight camera so a pan there and back
// travels between the fight and the module's own framing. A crossfade there
// or back is the last frame drawn before it, faded out over the new one.
// During the end cinema no attack, warning or live shell is drawn (firing
// has stopped), and the finale's one flash, its boom and its shake (at most
// 14, motion only) come at its beat (finaleBeats, 2.8 s).
//
// createRenderer({host, art, fight, world, shells, camera, detail, sprites,
// hud, you, letterbox, cinema}):
//   host     window.WB_HOST (app.js)
//   art      {arena, boss, geom, arenaCam}: WB_ARENAS[arenaId],
//            WB_BOSSES[bossId], WB_GEOM, WB_ARENA_CAM; any left out is read
//            from window
//   fight    the Fight (wb-state.js); world its World (wb-world.js)
//   shells   createShells(...) (wb-shells.js); camera the Cam (wb-camera.js),
//            stepped by the caller before each draw
//   detail   the Arena detail level (2 High, 1 Medium, 0 Low), or an object
//            {level}, or a function answering it; read every frame, so a
//            level the fight steps down to (wb.js, task C22) sets the arena's
//            and the boss's quality, the particle cap and the cinema fraction
//            from the next frame drawn (the others' shells follow
//            shells.setDetail, which wb.js calls)
//   sprites  createSprites(host) (wb-sprites.js)
//   hud      optional () -> the HUD's rectangles in canvas CSS px, each
//            {l, t, r, b} or {x0, y0, x1, y1} (C14's hud.rects)
//   you      optional () -> {x, facing, aimDeg, recoil, lean}: your tank as
//            the controller predicts it (C13); else the fight's own
//   letterbox optional (ctx, vw, vh, serverNow): a pass drawn last (the
//            suites' hook; the merge's own bars are the cinema's)
//   cinema   optional: wb.js's D.cine, the cinema at the frame's server time
//            ({kind, k, t, at, len, card, skip, replay, rp, label, trip, back,
//            puffs}); without it nothing of the cinema is drawn
// It answers {draw(serverNow, dt) (dt the frame's seconds), arenaOnly(serverNow), hudRects(),
// names(), numbers(), resize(w, h), release(), onFrame(m)}. onFrame(m) is
// handed every wb frame right after wb-state's applyFrame (and the shells'
// own handlers): the impacts' blasts, sparks and numbers need who fired
// (impact.by) and with what (shot.w), which the Fight does not keep.
//
// Test hooks, read only while window.__wbPerf === true: window.__wbOrder
// (the sections in the order drawn), __wbMs (each section's ms),
// __wbCounts {sprites, tanks}, __wbTanks (the handles in draw order), __wbCam
// (the host camera the frame was drawn at),
// __wbBoss {core, h, k, plane, mega} (or {anim, k} in a cinema), __wbSparks,
// __wbMarks (the edge markers drawn, and __wbMarksT their clock), __wbCine
// (the cinema as drawn: {kind, t, k, tf, still, label, shell, mix, bars,
// fade, back, flashAt, puffs}), __wbDetail (the Arena detail the frame drew
// at: {quality, particles, cine, dpr}), and window.__wbOnly (a list of section
// names: the canvas is cleared and only those are drawn). window.__wbDrawPadMs
// (test/detail.mjs) is read whether or not __wbPerf is on: see draw().
import { WB_H, WB_FX, WB_FW, BOSS_X, MERGE_MS, PLAYBACK_HZ, LEVELS as BOSS_LEVELS, MINIONS } from './wb-const.js';
import { arenaO, arenaT, tanksAt, minionsAt, hazardsAt } from './wb-state.js';
import { toSurface, surfaceY } from './wb-world.js';
import { artCam } from './wb-camera.js';
import { chooseMarkers, layoutMarkers, labelRect } from './wb-markers.js';
import { artPoseAt, poseOfArt, weakSpotAt, stageOf } from './boss-script.js';
import { laneX, x01Of, groundY01 } from './arena-ground.js';
import { LEVELS as DETAIL } from './wb-detail.js';
import { TANK_R, TANK_HW, WEAPON_BY_ID } from '../game-core.js';

export const SECTIONS = Object.freeze(['arena', 'hazards', 'boss', 'minions', 'tanks', 'you', 'names', 'crates', 'markers', 'projectiles', 'shells', 'fx', 'numbers', 'front', 'edges']);

const finite = Number.isFinite;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (k) => { k = clamp01(k); return k * k * (3 - 2 * k); };
const TAU = Math.PI * 2;

// ---- The comfort rules (6.2, 6.7) ----------------------------------------------------
// At most one flash onset a second, whoever's it is; an effect more than
// 0.5 s old when it is first drawn (a frame that came while the app was in
// the background) neither flashes nor sounds nor draws.
const FLASH_GAP_MS = 1000, STALE_MS = 500;
// A heavy boss attack landing this near your tank (world units) may flash
// and shake: every boss attack is heavy (wb-state lands them as o.events'
// 'boss', spec 6.4); its flash and kick, in addFlash's and S.shake's units.
const LAND_NEAR = 1500, LAND_FLASH = 0.12, LAND_SHAKE = 3, LAND_BOOM_R = 900, LAND_BOOM_VOL = 0.8;
// Shake: at most 8 px, decaying as app.js's does (30 px a second). The
// renderer keeps its own (your blasts' kick, r / 130 as detonate's, and the
// heavy landings') rather than reading S.shake: S.shake decays only in
// app.js's turn-based step, so a fight must not depend on it.
const SHAKE_MAX = 8, SHAKE_DECAY = 30;
// The boom pool: at most 4 a second, others' at 0.45 and never the last of
// the 4, which is kept for your own blasts and the landings near you, so
// others' are the ones dropped first.
const BOOMS_PER_S = 4, OTHERS_VOL = 0.45;

// ---- The boss's size steps (6.12): eased over 1 s, instant under reduced motion. Each
// size's height relative to S (heightPx is linear in the size: 4.0 / 4.6 / 5.2 tank heights).
const SIZE_MUL = Object.freeze({ S: 1, M: 1.15, L: 1.3 });
const SIZE_EASE_MS = 1000;

// ---- Damage numbers: the approved layout (wb-preview screens.js layoutNumbers) ---------
const NUM_LIFE = 0.95, NUM_RISE = 16, NUM_MAX = 12, NUM_H = 14;
const NUM_SPOTS = Object.freeze([[0, 0], [-26, 0], [26, 0], [0, 15], [-26, 15], [26, 15], [-13, 30], [13, 30], [-44, 8], [44, 8], [0, 45], [-30, 42], [30, 42],
  [-48, 26], [48, 26], [0, -14], [-30, -12], [30, -12], [0, 60], [-56, -4], [56, -4],
  [-72, 12], [-72, 30], [-60, 46], [-24, 58], [72, 12], [0, -28], [-40, -26], [40, -26], [-78, -10],
  [-60, -20], [60, -20], [0, -40], [-44, -38], [44, -38], [-88, 0], [88, 0], [-96, 24], [96, 24], [-70, 56], [70, 56], [-110, 10], [110, 10]]);
const easeOut = (k) => 1 - (1 - clamp01(k)) * (1 - clamp01(k));
const numRise = (age) => easeOut(age / NUM_LIFE) * NUM_RISE;
const numAlpha = (age) => (age < 0.1 ? age / 0.1 : 1 - clamp01((age - 0.6) / (NUM_LIFE - 0.6)));
// Yours white, others' grey (spec 2.4); neither is #FFFFFF.
const NUM_OWN = '#f2f5ff', NUM_OTHER = '#9aa6bf', NUM_RIM = 'rgba(8,10,18,.92)';
const NUM_FONT = '700 13px Rajdhani, Barlow, system-ui, sans-serif', NUM_FONT_WEAK = '700 15px Rajdhani, Barlow, system-ui, sans-serif';

// ---- Words on the canvas: 12 px, the approved face ---------------------------------------
const LABEL_FONT = '700 12px Rajdhani, Barlow, system-ui, sans-serif';
const NAME_H = 16, NAME_PAD = 8, NAME_GAP = 3, NAME_ROWS = 3;
const SQUAD_COL = '#dfe5f2', RIM = 'rgba(0,0,0,0.6)';

// ---- The approved edge markers' look (test/fixtures/wb-approved/wb-camera.js) -------------
const MARK_COLORS = Object.freeze({ gold: '#ffd23f', rim: 'rgba(0,0,0,0.6)' });

// ---- The warning markers: red, a gentle 1 Hz pulse (2.4) ---------------------------------
const WARN = '#ff3c46', WARN_LINE = '#ff4b55', WARN_PALE = '#ffdcdc';

// ---- Hit sparks (2.8, 3.0): gold on the weak spot, amber on a background-plane boss -------
const SPARK_LIFE = 0.4;
const SPARK_COL = Object.freeze({ gold: '#ffd23f', amber: '#ffb46b' });

// ---- Crates (2.7): a crate in a gold loot beam ----------------------------------------
const CRATE_BODY = '#b07a24', CRATE_BAND = '#ffd23f', CRATE_RIM = 'rgba(20,14,4,0.7)';

// ---- The YOU marker: the approved youMark (wb-preview screens.js) ------------------------
const YOU_W = 34;

// ---- The cinema (task C15) ------------------------------------------------------------------
// s.cine is the Arena detail level's cinema fraction (wb-detail.js LEVELS
// .cine, spec 6.10: finale and fusion particles 100% / 60% / 35%), which the
// modules map to their own thinning (C10-N5).
// the finale's blast: its boom at full size and volume, and the shake cap
const FINALE_BOOM_R = 1400, FINALE_SHAKE = 14;
// a fizzle's puff: grey, small, gone in 0.45 s (no blast, no crater, no sound)
const PUFF_LIFE = 0.45, PUFF_COL = 'rgba(150,158,176,1)';
// the merge's bars (the approved MEGA letterbox: dark, a lilac inner edge)
const BAR_COL = '#05070f', MEGA_EDGE = '#c9a6ff';
// the replay's accent on the killcam's bars, and the reduced-motion still card
const KC_ACCENT = '#ffd23f', TRAIL_PTS = 14;
const CARD_FONT = '700 16px Rajdhani, Barlow, system-ui, sans-serif', CARD_TEXT = '#f2f5ff';

// A canvas with a picture drawn once: the few gradients the renderer needs
// are baked into these on the first frame and only ever drawn with drawImage.
function bake(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  return c;
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
const overlaps = (a, b, gap) => a.l < b.r + gap && b.l < a.r + gap && a.t < b.b + gap && b.t < a.b + gap;

export function createRenderer({ host, art = {}, fight, world, shells, camera, detail = 2, sprites, hud = null, you = null, letterbox = null, cinema = null } = {}) {
  if (!host || !host.ctx || !host.canvas || typeof host.drawTankLive !== 'function' || !host.fx) throw new TypeError('wb-draw createRenderer: host is window.WB_HOST');
  if (!fight || !fight.boss || !fight.players) throw new TypeError('wb-draw createRenderer: fight is the Fight (wb-state.js createFight)');
  if (!world || !world.h) throw new TypeError('wb-draw createRenderer: world is the fight\'s World (wb-world.js)');
  if (!shells || typeof shells.at !== 'function') throw new TypeError('wb-draw createRenderer: shells is createShells(...) (wb-shells.js)');
  if (!camera || !finite(camera.cx) || !(camera.z > 0)) throw new TypeError('wb-draw createRenderer: camera is the fight camera (wb-camera.js createCamera)');
  if (!sprites || typeof sprites.get !== 'function' || typeof sprites.frame !== 'function' || typeof sprites.trim !== 'function') throw new TypeError('wb-draw createRenderer: sprites is createSprites(host) (wb-sprites.js)');
  const f = fight;
  const G = typeof window !== 'undefined' ? window : {};
  const arenaId = f.arenaId, bossId = f.bossId;
  const A = art.arena || (G.WB_ARENAS && G.WB_ARENAS[arenaId]);
  const B = art.boss || (G.WB_BOSSES && G.WB_BOSSES[bossId]);
  const GEOM = art.geom || G.WB_GEOM, ACAM = art.arenaCam || G.WB_ARENA_CAM;
  if (!A || !B || !GEOM || !ACAM) throw new TypeError(`wb-draw createRenderer: the art for ${arenaId} / ${bossId} is not loaded (WB_ARENAS, WB_BOSSES, WB_GEOM, WB_ARENA_CAM)`);
  const ctx = host.ctx, canvas = host.canvas;
  const lanes = Object.freeze([-1, 1].flatMap((side) => Array.from({ length: 25 }, (_, i) => x01Of(laneX(arenaId, side, i + 1)))));
  const eclipse = arenaId === 'eclipse';

  // ---- the view, fitted once per size ----
  let vw = 0, vh = 0, F = null, viewO = null;
  // the boss's and the attacks' projection (ruling C10-N1): frame fractions onto the fitted frame
  const PX = { x: (x01) => x01 * F.fw, y: (y01) => y01 * F.fh, u: 0, ground: (x01) => groundY01(arenaId, x01) };
  function fit(w, h) {
    const W = Math.max(1, w), H = Math.max(1, h);
    if (F && W === vw && H === vh) return;
    if (F && typeof A.release === 'function') A.release(F.fw, F.fh);
    vw = W; vh = H;
    F = GEOM.fitFrame(vw, vh);
    viewO = Object.freeze({ l: -F.ox, t: -F.oy, r: vw - F.ox, b: vh - F.oy });
    PX.u = F.U;
    hudAt = -Infinity;
  }

  // ---- the HUD's rectangles: canvas px for the markers, frame fractions for the arena ----
  // Asked for again at most every 0.5 s of server time (the HUD moves only on a resize, which
  // asks at once), so a frame builds no rectangles.
  let hudPx = [], hudFrac = [], hudAt = -Infinity;
  function refreshHud(force, now) {
    if (!force && finite(now) && now - hudAt >= 0 && now - hudAt < 500) return;
    hudAt = finite(now) ? now : -Infinity;
    const got = typeof hud === 'function' ? hud() : null;
    const px = [], fr = [];
    for (const r of Array.isArray(got) ? got : []) {
      if (!r) continue;
      const l = finite(r.l) ? r.l : r.x0, tt = finite(r.t) ? r.t : r.y0, rr = finite(r.r) ? r.r : r.x1, b = finite(r.b) ? r.b : r.y1;
      if (!(finite(l) && finite(tt) && finite(rr) && finite(b)) || rr <= l || b <= tt) continue;
      px.push({ l, t: tt, r: rr, b });
      fr.push({ l: (l - F.ox) / F.fw, t: (tt - F.oy) / F.fh, r: (rr - F.ox) / F.fw, b: (b - F.oy) / F.fh });
    }
    hudPx = px; hudFrac = fr;
  }

  // ---- what is baked once ----
  let SPR = null;
  function baked() {
    if (SPR) return SPR;
    const fade = (rgb) => bake(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, `rgba(${rgb},0)`); gr.addColorStop(1, `rgba(${rgb},1)`); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
    const glow = (rgb) => bake(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, `rgba(${rgb},0.9)`); gr.addColorStop(0.45, `rgba(${rgb},0.35)`); gr.addColorStop(1, `rgba(${rgb},0)`); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
    SPR = { red: fade('255,60,70'), gold: fade('255,210,63'), glowGold: glow('255,210,63'), glowAmber: glow('255,180,107') };
    return SPR;
  }

  // ---- the frame's numbers, kept in place between frames ----
  const camW = { zoom: 1, cx: 0, cy: 0 };     // the host's camera: CSS px per world unit and the view's centre
  const camM = { cx: 0, cy: 0, z: 1 };        // the same for the edge markers' projection
  const viewWH = { w: 0, h: 0 };
  let c = null, zpx = 1, uz = 1, R = 1, dpr = 1, T = null;
  let level = 2, reduced = false, motion = true, tArt = 0;
  // the boss as drawn this frame
  const bs = { game: true, pose: null, P: PX, t: 0, u: 0, hp: 1, quality: 2, reduced: false };
  let pose = null, plane = 'play', mega = false, easeK = 1, curPlane = 'play';
  const sx = (x) => (x - camW.cx) * camW.zoom + vw / 2;
  const sy = (y) => (y - camW.cy) * camW.zoom + vh / 2;
  const groundW = (x) => { const g = surfaceY(world, x); return finite(g) ? g : Math.min(WB_H, groundY01(arenaId, x01Of(x)) * WB_H); };

  // ---- the craters as the arena reads them, rebuilt only when the list changes ----
  const craterBorn = new WeakMap();
  let craterList = [], craterSrc = null, craterN = -1;
  function craters(now) {
    const src = f.craters;
    if (src !== craterSrc || src.length !== craterN || (src.length && !craterList.length)) {
      craterSrc = src; craterN = src.length;
      craterList = src.map((k) => ({ x01: x01Of(k[0]), y01: k[1] / WB_H, r01: k[2] / WB_FW, age: 99, src: k }));
    }
    for (const e of craterList) { const at = craterBorn.get(e.src); e.age = at === undefined ? 99 : Math.max(0, (now - at) / 1000); }
    return craterList;
  }

  // ---- the tanks this frame (pooled slots) ----
  const slots = [];
  let nIn = 0;
  const spec = { skin: 'olive', facing: 1, aimDeg: 45, hp: 150, r: 1 };
  const byDist = (p, q) => q.d - p.d;
  const inView = [];
  const youT = { on: false, inView: false, x: 0, gy: 0, alive: false, facing: 1, aimDeg: 45, hp: 150, skin: 'olive', recoil: 0, lean: 0, box: { l: 0, t: 0, r: 0, b: 0 }, rect: { l: 0, t: 0, r: 0, b: 0 } };
  const tankX = new Map();   // h -> x this frame, for the tracking markers and the chain
  let mySquad = null;

  // ---- what the frames bring (onFrame) ----
  const shotW = new Map();   // shot id -> {w, at}
  const blasts = [];         // {at, own, det}
  const nums = [];           // the damage numbers on screen or waiting for their first frame
  const sparks = [];         // {at, x, y, kind}
  const numText = new Map(), textW = new Map();
  let lastFlashAt = -Infinity, myShake = 0, prevNow = null;
  const booms = [-Infinity, -Infinity, -Infinity, -Infinity];
  let boomI = 0;
  function boomOk(now, other) {
    let n = 0;
    for (const b of booms) if (now - b < 1000) n++;
    if (n >= (other ? BOOMS_PER_S - 1 : BOOMS_PER_S)) return false;
    booms[boomI] = now; boomI = (boomI + 1) % booms.length;
    return true;
  }

  // ---- the attacks' P, kept per record ----
  const atkP = new Map();    // id -> {rec, P}
  const tanksP = [];         // P.tanks: the living tanks {h, x01, y01}
  let tanksPAt = NaN;
  const frozenX = new Map(); // id -> [x per marker] fixed at its lock
  const minionSeen = new Map();   // id -> {x, face, seed}
  let lastNames = [], lastNums = [];

  function levelNow() {
    const v = typeof detail === 'function' ? detail() : typeof detail === 'number' ? detail : detail && detail.level;
    return v === 0 || v === 1 || v === 2 ? v : 2;
  }

  // ---- one frame's camera, view and settings ----
  function setup(now) {
    fit(camera.vw, camera.vh);
    refreshHud(false, now);
    dpr = canvas.width / vw;
    level = levelNow();
    if (G.__wbPerf === true) G.__wbDetail = { quality: level, particles: DETAIL[level].particles, cine: DETAIL[level].cine, dpr };
    motion = typeof host.motionOk === 'function' ? !!host.motionOk() : true;
    reduced = !motion;
    // the camera pre-clamped for the view (ruling P3-M3): the arena, the boss and the tanks are all drawn from it
    c = ACAM.clamp(artCam(camera, vw, vh), vw / F.fw, vh / F.fh);
    T = ACAM.xf(c, F.fw, F.fh, 1);
    zpx = (c.z * F.fw) / WB_FW;
    camW.zoom = zpx; camW.cx = WB_FX + c.x * WB_FW; camW.cy = c.y * WB_H;
    camM.cx = camW.cx; camM.cy = camW.cy; camM.z = zpx;
    viewWH.w = vw; viewWH.h = vh;
    uz = F.U * c.z;
    R = TANK_R * zpx;
    tArt = arenaT(f, now);
  }

  // ---- the boss this frame: its pose, plane, size ease and s ----
  function bossState(now) {
    const sc = f.boss.script, rec = sc.records;
    const tt = rec.end && now > rec.end.at ? rec.end.at : now;
    const a = artPoseAt(sc, now);
    let cur = null, prev = null;
    for (const r of rec.size) if (r.at <= tt && (!cur || r.at >= cur.at)) cur = r;
    if (cur) for (const r of rec.size) if (r !== cur && r.at < cur.at && (!prev || r.at >= prev.at)) prev = r;
    let st = null;
    for (const r of rec.stages || []) if (r.at <= tt && (!st || r.at >= st.at)) st = r;
    pose = poseOfArt(bossId, a, cur ? cur.size : 'S', st ? st.stage : stageOf(bossId, 1));
    plane = pose.plane === 'behind' ? 'behind' : 'play';
    curPlane = plane;
    mega = !!a.mega;
    easeK = 1;
    if (!mega && !reduced && cur && now - cur.at < SIZE_EASE_MS) {
      const r0 = (SIZE_MUL[prev ? prev.size : 'S'] || 1) / (SIZE_MUL[cur.size] || 1);
      easeK = r0 + (1 - r0) * smooth((now - cur.at) / SIZE_EASE_MS);
    }
    bs.pose = a; bs.t = a.t; bs.u = F.U; bs.quality = level; bs.reduced = reduced;
  }

  // the boss's body: under the play plane's transform (or, on the cave wall, the arena's behind
  // plane, the same camera: geode.behindK is 1), scaled about its ground point while a size step eases
  function drawBody(g, perf) {
    g.save();
    if (easeK !== 1) {
      // about the pose's ground point, else the foot of its body circle
      const a = bs.pose, gx = finite(a.x01) && finite(a.groundY01);
      const px = gx ? PX.x(a.x01) : PX.x(pose.x01), py = gx ? PX.y(a.groundY01) : PX.y(pose.y01 + pose.r01);
      g.translate(px, py); g.scale(easeK, easeK); g.translate(-px, -py);
    }
    try {
      if (anim) {
        // the cinema: the module's entrance, finale or escape, drawn by the same rules as the fight
        B[anim.fn](g, anim.s, anim.k);
        if (perf) G.__wbBoss = { anim: anim.fn, k: anim.k, plane, mega };
        return;
      }
      (mega ? B.drawMega : B.draw)(g, bs);
      if (perf) {
        // (for the tests only) the core and the height as drawn, in canvas CSS px
        const m = g.getTransform(), cf = mega ? B.coreAtMega : B.coreAt, hf = mega ? B.megaHeightPx : B.heightPx;
        const core = typeof cf === 'function' ? cf(bs) : null, hPx = typeof hf === 'function' ? hf(bs) : NaN;
        G.__wbBoss = {
          core: core ? { x: (m.a * core.x + m.c * core.y + m.e) / dpr, y: (m.b * core.x + m.d * core.y + m.f) / dpr } : null,
          h: finite(hPx) ? (hPx * Math.hypot(m.a, m.b)) / dpr : null, k: easeK, plane, mega,
        };
      }
    } finally { g.restore(); }
  }
  let behindPerf = false;
  const behind = (g) => { if (plane === 'behind') drawBody(g, behindPerf); };

  // ---- the cinema (task C15) ----
  const CI = cinema && typeof cinema === 'object' ? cinema : null;
  // the boss's animation this frame: {fn: 'entrance' | 'finale' | 'escape', s, k}, or null
  let anim = null;
  const animS = { game: true, pose: null, P: PX, u: 0, hp: 1, reduced: false, cine: 1 };
  const animO = { fn: 'finale', s: animS, k: 0 };
  let beatFor = null, kcFor = null, blastFor = null, flashAt = null;
  // the last frame before a crossfade, and a layer for the fusion fading out over the fight (each
  // made once by bake, spec 6.13, and kept at the canvas's size)
  let snapC = null, snapAt = NaN, snapOf = null, layerC = null;
  // the size the fusion last drew the arena at, and when (server ms). The Warden's merge draws the
  // arena at its mega camera's taller frame (874 x 450.24 for a 874 x 402 frame), a second cache
  // entry of about 61 MB that the fight never draws again once the pan back is over; it is let go
  // half a second after the fusion last drew it (task C23, ruling C10-N31; arenas.js edit g). The
  // fight's own entry is never let go during a fight, so nothing is rebuilt.
  let cineW = 0, cineH = 0, cineAt = NaN;
  const sizeTo = (cv) => { if (cv.width !== canvas.width || cv.height !== canvas.height) { cv.width = canvas.width; cv.height = canvas.height; } return cv; };

  // The end of the fight's beat as the boss draws it: the end record, and
  // the kind the score card follows ('finale' after a defeat, else 'escape').
  const endRec = () => f.end || f.boss.script.records.end || null;
  const endFn = () => { const e = endRec(); return e && e.kind === 'escape' ? 'escape' : 'finale'; };

  // The boss's animation for the beat mk (k its progress), from its pose at
  // the end (or, for the entrance, the pose it lands in when the clock starts).
  function setAnim(mk) {
    anim = null;
    if (!CI || !mk || mk === 'merge' || mk === 'replay') return;
    const sc = f.boss.script;
    let a;
    if (mk === 'entrance') {
      const st = f.clock && f.clock.startAt;
      if (!finite(st) || typeof B.entrance !== 'function') return;
      a = artPoseAt(sc, st + 1);
      animO.fn = 'entrance';
    } else {
      const e = endRec();
      if (!e || !finite(e.at)) return;
      a = artPoseAt(sc, e.at);
      animO.fn = mk === 'card' ? endFn() : mk;
      if (typeof B[animO.fn] !== 'function') return;
    }
    animS.pose = a; animS.u = F.U; animS.reduced = reduced; animS.cine = DETAIL[level].cine;
    animS.hp = animO.fn === 'finale' ? 0 : bs.hp;
    animO.k = mk === 'card' ? 1 : clamp01(CI.k);
    // the module keeps its own size and form: no size ease in a cinema
    mega = !!a.mega; easeK = 1;
    anim = animO;
  }

  // The finale's beat (its one flash, its boom, its shake) and the replay's
  // killcam sound, each once, and only when the frame is not late for it (a
  // player back from the background never gets a stale flash).
  function cineSounds(now, mk) {
    if (mk === 'replay' && CI.at !== kcFor) {
      kcFor = CI.at;
      if (now - CI.at <= STALE_MS && host.audio && typeof host.audio.killcam === 'function') host.audio.killcam();
    }
    if (mk !== 'finale' || CI.at === beatFor) return;
    const list = (anim && anim.s.pose && anim.s.pose.mega ? B.finaleBeatsMega : B.finaleBeats) || [];
    let bt = null;
    for (const q of list) if (q && finite(q.flash) && q.flash > 0) { bt = q; break; }
    const at = CI.at + (bt && finite(bt.t) ? bt.t : 2.8) * 1000;
    if (now < at) return;
    beatFor = CI.at;
    if (now - at > STALE_MS) return;
    if (host.audio && typeof host.audio.boom === 'function') host.audio.boom(FINALE_BOOM_R, 1);
    if (!motion) return;
    lastFlashAt = now; flashAt = now;
    host.flash(bt ? bt.flash : 0.35);
    myShake = Math.min(FINALE_SHAKE, myShake + (bt && finite(bt.shake) ? bt.shake : FINALE_SHAKE));
  }

  // The fizzles' puffs at frame time now, in the frame's world-to-screen map
  // (sx, sy and px per world unit), or in drawPlay's frame px (mapX, mapY, k).
  function drawPuffs(g, now, mapX, mapY, k) {
    if (!CI || !CI.puffs.length) return;
    g.fillStyle = PUFF_COL;
    for (const p of CI.puffs) {
      const age = (now - p.at) / 1000;
      if (!(age >= 0 && age < PUFF_LIFE)) continue;
      const q = age / PUFF_LIFE, r = (reduced ? 0.5 : 0.3 + 0.5 * q) * TANK_R * k;
      g.globalAlpha = 0.5 * (1 - q);
      g.beginPath(); g.arc(mapX(p.x), mapY(p.y), Math.max(1, r), 0, TAU); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---- the merge: the module's fusion in game mode ----
  const mPool = [], mList = [];
  let mA = NaN, mR = NaN, mReq = 1, mTf = 0, mNow = 0;
  const mergeRamp = (tf) => smooth(tf / 0.5) * (1 - smooth((tf - 5.5) / 0.5));
  // every tank's sprite for the fusion's frame, asked for before anything is drawn (the sprite
  // cache paints in the canvas's corner): at the radius the last drawPlay drew at
  function mergePrep(now, tf) {
    const rf = (TANK_R * F.fw) / WB_FW;
    const r = finite(mR) ? rf + (mR - rf) * mergeRamp(tf) : rf;
    mReq = Math.max(1, r * (finite(mA) ? mA : dpr * T[0]));
    mTf = tf; mNow = now;
    const y = typeof you === 'function' ? you() : null;
    let n = 0;
    for (const tk of tanksAt(f, now)) {
      const mine = tk.you || tk.h === f.you.h;
      if (mine ? f.me.alive === false : !tk.alive) continue;
      const x = mine && y && finite(y.x) ? y.x : tk.x;
      if (!finite(x)) continue;
      const p = f.players.get(tk.h);
      spec.skin = p && typeof p.skin === 'string' ? p.skin : 'olive';
      spec.facing = mine && y && (y.facing === 1 || y.facing === -1) ? y.facing : tk.facing;
      spec.aimDeg = mine && y && finite(y.aimDeg) ? y.aimDeg : tk.aim / 10;
      spec.hp = mine ? f.me.hp : tk.hp; spec.r = mReq;
      const s = mPool[n] || (mPool[n] = { x: 0, d: 0, sp: null });
      s.x = x; s.d = mine ? -1 : Math.abs(x - BOSS_X); s.sp = sprites.get(spec);
      mList[n] = s; n++;
    }
    mList.length = n;
    // the farthest from the boss first, yours last (on top)
    mList.sort(byDist);
  }
  const playX = (x) => x01Of(x) * mW, playY = (y) => (y / WB_H) * mH;
  let mW = 1, mH = 1;
  function drawPlay(g, cam, info) {
    const m = g.getTransform();
    mA = Math.hypot(m.a, m.b); mR = info.r; mW = info.w; mH = info.h;
    const rf = (TANK_R * F.fw) / WB_FW, r = rf + (info.r - rf) * mergeRamp(mTf);
    for (const s of mList) {
      const sp = s.sp, k = (sp.scale * r) / mReq;
      const px = x01Of(s.x) * info.w, gy = (groundW(s.x) / WB_H) * info.h;
      g.drawImage(sp.canvas, px - sp.ox * k, gy - sp.oy * k, sp.canvas.width * k, sp.canvas.height * k);
    }
    drawPuffs(g, mNow, playX, playY, r / TANK_R);
  }
  // the fusion's frame under the fight camera's map Tm (the identity at the
  // merge's own framing), the arena through the module's own camera
  function drawFusion(g, now, tf, Tm) {
    const base = arenaOf(now, false);
    delete base.hud;
    const view = { l: (-F.ox - Tm[1]) / Tm[0], t: (-F.oy - Tm[2]) / Tm[0], r: (vw - F.ox - Tm[1]) / Tm[0], b: (vh - F.oy - Tm[2]) / Tm[0] };
    const t0 = arenaT(f, f.boss.megaAt);
    const oA = (info) => Object.assign({}, base, {
      phase: 1, mega: true, fusion: tf, view,
      cam: (info && info.cam) || null, dark: (info && info.dark) || 0, lights: (info && info.lights) || null, behind: (info && info.behind) || null,
    });
    const o = {
      game: true, reduced, cine: DETAIL[level].cine, ground: A.ground, darkByBackdrop: true, arenaCam: true,
      backdrop: (c2, w, h, t, info) => { cineW = w; cineH = h; cineAt = now; return A.draw(c2, w, h, t0 + t, oA(info)); },
      front: typeof A.drawFront === 'function' ? (c2, w, h, t, info) => A.drawFront(c2, w, h, t0 + t, oA(info)) : null,
      drawPlay,
    };
    g.save(); g.translate(F.ox, F.oy); g.transform(Tm[0], 0, 0, Tm[0], Tm[1], Tm[2]);
    try { B.fusion(g, F.fw, F.fh, tf, o); } finally { g.restore(); }
  }
  // the merge's letterbox (fusionLetterbox: a part of a tenth of the frame's height)
  function mergeBars(g, tf) {
    const lb = typeof B.fusionLetterbox === 'function' ? B.fusionLetterbox(tf) : 0;
    const h = finite(lb) && lb > 0 ? Math.round(lb * 0.1 * F.fh) : 0;
    if (h < 1) return 0;
    g.fillStyle = BAR_COL; g.fillRect(0, 0, vw, h); g.fillRect(0, vh - h, vw, h);
    g.globalAlpha = Math.min(1, 0.85 * lb); g.fillStyle = MEGA_EDGE;
    g.fillRect(0, h - 2, vw, 2); g.fillRect(0, vh - h, vw, 2);
    g.globalAlpha = 1;
    return h;
  }

  // ---- the final blow's replay ----
  function drawReplayShell(g, R, rp) {
    if (rp.index >= R.impactIndex) return null;
    const S = R.samples, j = Math.min(S.length - 1, Math.max(0, Math.floor(rp.index)));
    const col = colorOf(R.w), lw = Math.max(1.2, 0.05 * uz), hr = Math.max(1.8, 0.075 * uz);
    const X = sx(rp.x), Y = sy(rp.y);
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(sx(S[Math.max(R.startIndex, j - TRAIL_PTS)][0]), sy(S[Math.max(R.startIndex, j - TRAIL_PTS)][1]));
    for (let i = Math.max(R.startIndex, j - TRAIL_PTS) + 1; i <= j; i++) g.lineTo(sx(S[i][0]), sy(S[i][1]));
    g.lineTo(X, Y);
    g.globalAlpha = 0.45; g.strokeStyle = col; g.lineWidth = lw; g.stroke();
    g.globalAlpha = 1;
    g.beginPath(); g.arc(X, Y, hr, 0, TAU); g.fillStyle = col; g.fill();
    g.lineWidth = 1; g.strokeStyle = 'rgba(8,10,18,0.7)'; g.stroke();
    g.lineCap = 'butt'; g.lineJoin = 'miter';
    return { x: X, y: Y };
  }
  // the replay's detonation, once: the blast's fire without debris or a crater, quiet and without a flash
  function replayBlast(R) {
    if (blastFor === R) return;
    blastFor = R;
    const W0 = WEAPON_BY_ID[R.w] || WEAPON_BY_ID.cannon, W = W0.split || W0;
    const r = finite(W.radius) && W.radius > 0 ? W.radius : 750;
    host.fx.blast({ x: R.impact.x, y: R.impact.y, r, kind: 'none', color: W0.color || '#ff5a52', hz: null }, { own: false, vol: 0, cap: DETAIL[level].particles, terrain: world.h });
  }
  // under reduced motion (or with no shell to fly again) the replay is a still card
  const cardW = new Map();
  function stillCard(g, text) {
    g.save();
    g.fillStyle = 'rgba(4,6,14,0.45)'; g.fillRect(0, 0, vw, vh);
    g.font = CARD_FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
    let tw = cardW.get(text);
    if (tw === undefined) { tw = g.measureText(text).width; cardW.set(text, tw); }
    const w = tw + 40, h = 42, x = (vw - w) / 2, y = (vh - h) / 2;
    g.fillStyle = 'rgba(5,7,15,0.9)'; roundRect(g, x, y, w, h, 8); g.fill();
    g.strokeStyle = KC_ACCENT; g.lineWidth = 1.5; roundRect(g, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 7.5); g.stroke();
    g.fillStyle = CARD_TEXT; g.fillText(text, vw / 2, vh / 2 + 1);
    g.restore();
  }

  // ---- the arena's o ----
  const lightPool = [];
  function arenaOf(now, withBoss) {
    let dark = 0, lights = undefined;
    if (eclipse && f.boss.phase === 3) {
      const at = f.boss.phaseAt;
      dark = 0.62 * clamp01(finite(at) ? (now - at) / 2200 : 1);
      // every tank's headlight (2.6): play-plane px at the frame's own scale
      lights = [];
      const k = F.fw / WB_FW;
      let i = 0;
      for (const p of f.players.values()) {
        if (!p.alive) continue;
        const x = p.h === f.you.h && youT.on ? youT.x : tankX.has(p.h) ? tankX.get(p.h) : p.x;
        const L = lightPool[i] || (lightPool[i] = { x: 0, y: 0, face: 1, r: 1 });
        i++;
        L.x = x01Of(x) * F.fw; L.y = (groundW(x) / WB_H) * F.fh; L.face = p.facing === -1 ? -1 : 1; L.r = TANK_R * k;
        lights.push(L);
      }
    }
    const extra = {
      cam: c, view: viewO, surface: toSurface(world), lanes, quality: level, reduced, dark, craters: craters(now),
    };
    if (lights) extra.lights = lights;
    if (hudFrac.length) extra.hud = hudFrac;
    if (withBoss && plane === 'behind') extra.behind = behind;
    return arenaO(f, now, extra);
  }

  // ---- the tanks: positions, sprites (painted before anything else is drawn) ----
  function tanks(now) {
    const list = tanksAt(f, now);
    tankX.clear();
    nIn = 0;
    inView.length = 0;
    youT.on = false;
    const me = f.players.get(f.you.h);
    mySquad = me && me.squad != null ? me.squad : null;
    let mine = null;
    for (const tk of list) {
      tankX.set(tk.h, tk.x);
      if (tk.you) { mine = tk; continue; }
      if (!tk.alive) continue;
      const gyW = surfaceY(world, tk.x);
      if (!finite(gyW)) continue;
      const x = sx(tk.x), gy = sy(gyW);
      if (x + 2.6 * R < 0 || x - 2.6 * R > vw || gy + R < 0 || gy - 3.3 * R > vh) continue;
      const s = slots[nIn] || (slots[nIn] = { tk: null, p: null, x: 0, gy: 0, d: 0, sp: null, rect: { l: 0, t: 0, r: 0, b: 0 } });
      nIn++;
      s.tk = tk; s.p = f.players.get(tk.h); s.x = x; s.gy = gy; s.d = Math.abs(tk.x - BOSS_X);
      s.rect.l = x - 1.4 * R; s.rect.r = x + 1.4 * R; s.rect.t = gy - 3.1 * R; s.rect.b = gy + 0.35 * R;
      inView.push(s);
    }
    // each side from its outermost lane inward (5.4): the farthest from the boss first
    inView.sort(byDist);
    for (const s of inView) {
      spec.skin = s.p && typeof s.p.skin === 'string' ? s.p.skin : 'olive';
      spec.facing = s.tk.facing; spec.aimDeg = s.tk.aim / 10; spec.hp = s.tk.hp; spec.r = R * dpr;
      s.sp = sprites.get(spec);
    }
    // every sprite of the frame is in hand: the cache back within its budget, never giving up one of these
    sprites.trim();
    // yours: the controller's prediction when it gives one
    const y = typeof you === 'function' ? you() : null;
    if (mine || y) {
      const x = y && finite(y.x) ? y.x : mine.x;
      youT.x = x;
      youT.facing = y && (y.facing === 1 || y.facing === -1) ? y.facing : mine ? mine.facing : -f.you.side;
      youT.aimDeg = y && finite(y.aimDeg) ? y.aimDeg : mine ? mine.aim / 10 : 45;
      youT.recoil = y && finite(y.recoil) ? y.recoil : 0;
      youT.lean = y && finite(y.lean) ? y.lean : 0;
      youT.hp = f.me.hp; youT.alive = f.me.alive !== false;
      youT.skin = me && typeof me.skin === 'string' ? me.skin : 'olive';
      tankX.set(f.you.h, x);
      const gyW = surfaceY(world, x);
      youT.on = youT.alive && finite(gyW);
      if (youT.on) {
        youT.gy = sy(gyW);
        const X = sx(x);
        const bob = reduced ? 0 : Math.sin(tArt * 3.4) * 1.6, yy = youT.gy - (R * 2.85 + 7) + bob;
        youT.box.l = X - YOU_W / 2; youT.box.r = X + YOU_W / 2; youT.box.t = yy - 20; youT.box.b = yy + 2.4;
        youT.rect.l = X - 1.4 * R; youT.rect.r = X + 1.4 * R; youT.rect.t = youT.gy - 3.1 * R; youT.rect.b = youT.gy + 0.35 * R;
        youT.inView = X + 2.6 * R >= 0 && X - 2.6 * R <= vw && youT.gy + R >= 0 && youT.gy - 3.3 * R <= vh;
      }
    }
  }

  // ---- the effects the frames brought: blasts, heavy landings, numbers, sparks ----
  function effects(now, dtS) {
    // dt in seconds, as app.js steps its effects; a long gap (the app in the
    // background) steps them a tenth of a second, so nothing jumps
    const dt = finite(dtS) ? Math.min(0.1, Math.max(0, dtS)) : 0;
    host.fx.step(dt);
    myShake = Math.max(0, myShake - SHAKE_DECAY * dt);
    const cap = DETAIL[level].particles;
    // your own first, so the boom pool and the flash go to them
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < blasts.length; i++) {
        const b = blasts[i];
        if (!b || b.at > now || b.own !== (pass === 0)) continue;
        blasts[i] = null;
        if (now - b.at > STALE_MS) continue;
        if (b.own) {
          const loud = boomOk(now) ? 1 : 0;
          if (now - lastFlashAt >= FLASH_GAP_MS) {
            lastFlashAt = now;
            host.fx.blast(b.det, { own: true, vol: loud, cap, terrain: world.h });
          } else {
            // within a second of the last flash: the blast in full, but quiet (no flash)
            host.fx.blast(b.det, { own: false, vol: loud, cap, terrain: world.h });
          }
          if (motion) myShake = Math.min(SHAKE_MAX, myShake + b.det.r / 130);
        } else {
          host.fx.blast(b.det, { own: false, vol: boomOk(now, true) ? OTHERS_VOL : 0, cap, terrain: world.h });
        }
      }
    }
    let k = 0;
    for (const b of blasts) if (b) blasts[k++] = b;
    blasts.length = k;
    // heavy boss attacks landing near your tank since the last frame
    if (prevNow !== null && youT.on) {
      for (const l of f.lands) {
        if (!(l.at > prevNow && l.at <= now) || now - l.at > STALE_MS) continue;
        // a Chain Lightning whose marked tank is gone strikes nobody (ruling C10-N22 (6)): the art
        // draws its ground strike, and nothing here may make it look like a hit
        if (chainGone(f.attacks.get(l.id))) continue;
        const d = finite(l.y) ? Math.hypot(l.x - youT.x, l.y - groundW(youT.x)) : Math.abs(l.x - youT.x);
        if (d > LAND_NEAR) continue;
        // the boom always; the flash and the kick only when motion is allowed
        if (host.audio && typeof host.audio.boom === 'function' && boomOk(now)) host.audio.boom(LAND_BOOM_R, LAND_BOOM_VOL);
        if (!motion) continue;
        if (now - lastFlashAt >= FLASH_GAP_MS) { lastFlashAt = now; host.flash(LAND_FLASH); }
        myShake = Math.min(SHAKE_MAX, myShake + LAND_SHAKE);
      }
    }
    prevNow = now;
    // sparks and numbers past their time go
    k = 0;
    for (const s of sparks) if (now - s.at < SPARK_LIFE * 1000) sparks[k++] = s;
    sparks.length = k;
    k = 0;
    for (const n of nums) if (now - n.at < NUM_LIFE * 1000 && !n.dead) nums[k++] = n;
    nums.length = k;
  }

  // A Chain Lightning record whose marked tank has left or is dead.
  function chainGone(a) {
    if (!a || !Array.isArray(a.markers)) return false;
    for (const mk of a.markers) if (mk && mk.k === 'chain') { const p = f.players.get(mk.h); if (!p || !p.alive) return true; }
    return false;
  }

  // ---- damage numbers: placed once, where they never overlap ----
  function textOf(dmg, weak) {
    const key = Math.round(dmg) * 2 + (weak ? 1 : 0);
    let s = numText.get(key);
    if (!s) { s = (weak ? 'x2 -' : '-') + Math.round(dmg); numText.set(key, s); }
    return s;
  }
  function widthOf(text, font) {
    let w = textW.get(text);
    if (w === undefined) { ctx.save(); ctx.font = font; w = ctx.measureText(text).width; ctx.restore(); textW.set(text, w); }
    return w;
  }
  const blockers = [];
  function blocked(rect, self) {
    for (const s of inView) if (overlaps(rect, s.rect, 1)) return true;
    if (youT.on && (overlaps(rect, youT.rect, 1) || overlaps(rect, youT.box, 1))) return true;
    for (const h of hudPx) if (overlaps(rect, h, 1)) return true;
    for (const b of blockers) if (b !== self && overlaps(rect, b, 1)) return true;
    return false;
  }
  function placeNumbers(now) {
    blockers.length = 0;
    for (const n of nums) if (n.placed) { n.box.l = sx(n.x) + n.dx - n.w / 2; n.box.r = n.box.l + n.w; n.box.b = sy(n.y) - 12 - n.lift + NUM_H / 2; n.box.t = n.box.b - NUM_H - NUM_RISE; blockers.push(n.box); }
    for (const n of nums) {
      if (n.placed || n.at > now) continue;
      const ax = sx(n.x), ay = sy(n.y);
      let ok = false;
      for (const sp of NUM_SPOTS) {
        const cx = ax + sp[0], cy = ay - 12 - sp[1];
        n.box.l = cx - n.w / 2; n.box.r = cx + n.w / 2; n.box.t = cy - NUM_RISE - NUM_H / 2; n.box.b = cy + NUM_H / 2;
        if (n.box.l < 0 || n.box.r > vw || n.box.t < 0 || n.box.b > vh) continue;
        if (blocked(n.box, n.box)) continue;
        n.dx = sp[0]; n.lift = sp[1]; ok = true;
        break;
      }
      if (!ok) { n.dead = true; continue; }
      n.placed = true;
      blockers.push(n.box);
    }
  }

  // ---- the warning markers: where each is now ----
  // A tracking marker (Undermine, Railstorm) follows its tank until its lock and
  // from then on stays where the lock put it: the lock record's own place, or,
  // until that record comes, where its tank was at the lock.
  function markerX(a, i, mk, now) {
    const tr = Array.isArray(a.track) && a.markers.length === a.track.length ? a.track[i] : null;
    if (!tr || !finite(tr.lockAt)) return mk.x;
    if (now < tr.lockAt) return tankX.has(tr.h) ? tankX.get(tr.h) : mk.x;
    if (finite(a.lockAt)) { const fz = frozenX.get(a.id); if (fz) fz.length = 0; return mk.x; }
    let fz = frozenX.get(a.id);
    if (!fz) { fz = []; frozenX.set(a.id, fz); }
    if (!finite(fz[i])) fz[i] = tankX.has(tr.h) ? tankX.get(tr.h) : mk.x;
    return fz[i];
  }
  // the world x stretch each marker covers, for the YOU marker's red pulse
  function covers(a, i, mk, now) {
    if (!youT.on) return false;
    const lo = youT.x - TANK_HW, hi = youT.x + TANK_HW;
    if (mk.k === 'chain') return mk.h === f.you.h;
    let x0, x1;
    if (mk.k === 'strip') { x0 = Math.min(mk.x0, mk.x1); x1 = Math.max(mk.x0, mk.x1); }
    else if (mk.k === 'line') { const w = finite(mk.w) ? mk.w / 2 : 0; x0 = Math.min(mk.x0, mk.x1) - w; x1 = Math.max(mk.x0, mk.x1) + w; }
    else if (mk.k === 'beam') { const x = mk.x, w = (mk.w || 0) / 2; x0 = x - w; x1 = x + w; }
    else { const x = markerX(a, i, mk, now), r = mk.r || 0; x0 = x - r; x1 = x + r; }
    return x0 <= hi && x1 >= lo;
  }
  function markersCover(now) {
    for (const a of f.attacks.values()) {
      if (a.cancel || a.show === false || !Array.isArray(a.markers) || now < a.markerAt) continue;
      for (let i = 0; i < a.markers.length; i++) {
        const mk = a.markers[i];
        if (!mk) continue;
        const land = finite(mk.at) ? mk.at : a.impactAt;
        if (now < land && covers(a, i, mk, now)) return true;
      }
    }
    return false;
  }
  function drawWarnings(now) {
    const g = ctx;
    for (const a of f.attacks.values()) {
      if (a.cancel || a.show === false || !Array.isArray(a.markers) || now < a.markerAt) continue;
      const s = (now - a.markerAt) / 1000;
      // the gentle 1 Hz pulse; steady under reduced motion
      const p = reduced ? 0.75 : 0.75 + 0.25 * Math.cos(TAU * s);
      for (let i = 0; i < a.markers.length; i++) {
        const mk = a.markers[i];
        if (!mk) continue;
        const land = finite(mk.at) ? mk.at : a.impactAt;
        if (now >= land) continue;
        const fill = clamp01((now - a.markerAt) / Math.max(1, land - a.markerAt));
        if (mk.k === 'strip') warnStrip(g, Math.min(mk.x0, mk.x1), Math.max(mk.x0, mk.x1), fill, p);
        else if (mk.k === 'line') warnLine(g, mk, fill, p);
        else if (mk.k === 'beam') warnBeam(g, mk.x, mk.w || 0, fill, p);
        else if (mk.k === 'chain') { const q = f.players.get(mk.h); if (q && q.alive && tankX.has(mk.h)) warnCircle(g, tankX.get(mk.h), TANK_HW * 1.2, fill, p); }
        else warnCircle(g, markerX(a, i, mk, now), mk.r || 0, fill, p);
      }
    }
    g.globalAlpha = 1;
  }
  function warnStrip(g, x0, x1, fill, p) {
    const X0 = sx(x0), X1 = sx(x1);
    if (X1 < 0 || X0 > vw) return;
    const gy = sy(groundW((x0 + x1) / 2)), hB = 1.43 * uz, w = X1 - X0;
    g.globalAlpha = 0.16 + 0.1 * fill; g.fillStyle = WARN; g.fillRect(X0, gy - hB, w, hB);
    g.globalAlpha = 0.35 * p; g.drawImage(baked().red, X0, gy - hB, w, hB);
    g.globalAlpha = 0.85 * p + 0.1; g.fillStyle = WARN_LINE;
    g.fillRect(X0, gy - 1.5, w, 3); g.fillRect(X0, gy - hB, 2, hB); g.fillRect(X1 - 2, gy - hB, 2, hB);
    g.globalAlpha = 0.85; g.fillStyle = WARN_PALE; g.fillRect(X0, gy + 2.5, w * fill, 2);
  }
  function warnCircle(g, x, r, fill, p) {
    const X = sx(x), rx = Math.max(4, r * zpx), ry = rx * 0.34;
    if (X + rx < 0 || X - rx > vw) return;
    const gy = sy(groundW(x)), hC = 1.6 * uz;
    g.globalAlpha = 0.32 * p + 0.08; g.drawImage(baked().red, X - rx, gy - hC, rx * 2, hC);
    g.beginPath(); g.ellipse(X, gy, rx, ry, 0, 0, TAU);
    g.globalAlpha = 0.22 + 0.14 * fill; g.fillStyle = WARN; g.fill();
    g.globalAlpha = 0.6 + 0.4 * p; g.lineWidth = 2.2; g.strokeStyle = WARN_LINE; g.stroke();
    g.beginPath(); g.ellipse(X, gy, rx * (1 - fill) + 2, ry * (1 - fill) + 1, 0, 0, TAU);
    g.globalAlpha = 0.8; g.lineWidth = 1.4; g.strokeStyle = WARN_PALE; g.stroke();
    g.beginPath(); g.moveTo(X - 6, gy); g.lineTo(X + 6, gy); g.moveTo(X, gy - 3); g.lineTo(X, gy + 3);
    g.globalAlpha = 0.95; g.strokeStyle = WARN_LINE; g.lineWidth = 1.6; g.stroke();
  }
  function warnLine(g, mk, fill, p) {
    const X0 = sx(mk.x0), Y0 = sy(finite(mk.y0) ? mk.y0 : groundW(mk.x0)), X1 = sx(mk.x1), Y1 = sy(finite(mk.y1) ? mk.y1 : groundW(mk.x1));
    if (Math.max(X0, X1) < 0 || Math.min(X0, X1) > vw) return;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X1, Y1);
    g.globalAlpha = 0.3 + 0.1 * fill; g.strokeStyle = WARN; g.lineWidth = Math.max(4, (mk.w || 0) * zpx, 0.3 * uz); g.stroke();
    g.globalAlpha = 0.6 + 0.4 * p; g.strokeStyle = WARN_LINE; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X0 + (X1 - X0) * fill, Y0 + (Y1 - Y0) * fill);
    g.globalAlpha = 0.85; g.strokeStyle = WARN_PALE; g.lineWidth = 1.4; g.stroke();
    g.lineCap = 'butt';
  }
  function warnBeam(g, x, w, fill, p) {
    const X = sx(x), hw = Math.max(3, (w * zpx) / 2);
    if (X + hw < 0 || X - hw > vw) return;
    const gy = sy(groundW(x));
    if (gy <= 0) return;
    g.globalAlpha = 0.3 * p + 0.1; g.drawImage(baked().red, X - hw, 0, hw * 2, gy);
    g.globalAlpha = 0.6 + 0.4 * p; g.fillStyle = WARN_LINE; g.fillRect(X - hw, 0, 1.5, gy); g.fillRect(X + hw - 1.5, 0, 1.5, gy);
    g.beginPath(); g.ellipse(X, gy, hw * 1.3, hw * 0.44, 0, 0, TAU);
    g.globalAlpha = 0.22 + 0.14 * fill; g.fillStyle = WARN; g.fill();
    g.globalAlpha = 0.85; g.fillStyle = WARN_PALE; g.fillRect(X - hw, gy + 3, hw * 2 * fill, 2);
  }

  // ---- the boss's attacks (ruling C10-N1, C10-N11): back before the body, front after ----
  function attackP(a, def, now) {
    let e = atkP.get(a.id);
    if (!e || e.rec !== a) {
      const sc = f.boss.script;
      const minion = typeof a.weapon === 'string' && a.weapon.startsWith('minion_');
      const t0 = a.t0, span = a.impactAt - a.t0;
      const P = { x: PX.x, y: PX.y, u: F.U, ground: PX.ground, from: null, layer: 'back', reduced, quality: level, t: 0, at: (kk) => artPoseAt(sc, t0 + kk * 1000), tanks: tanksP };
      P.from = minion ? { x01: 0.5, face: 1 } : artPoseAt(sc, t0 + (finite(def.release) ? def.release : 0) * span);
      e = { rec: a, P, minion };
      atkP.set(a.id, e);
    }
    const P = e.P;
    P.u = F.U; P.reduced = reduced; P.quality = level; P.t = tArt;
    if (e.minion) {
      const m = minionSeen.get(a.m);
      if (m) { P.from.x01 = x01Of(m.x); P.from.face = m.face; }
    }
    if (tanksPAt !== now) {
      tanksPAt = now;
      let i = 0;
      for (const p of f.players.values()) {
        if (!p.alive) continue;
        const x = tankX.has(p.h) ? tankX.get(p.h) : p.x;
        const q = tanksP[i] || (tanksP[i] = { h: '', x01: 0, y01: 0 });
        q.h = p.h; q.x01 = x01Of(x); q.y01 = groundW(x) / WB_H;
        i++;
      }
      tanksP.length = i;
    }
    return P;
  }
  function drawAttacks(g, layer, now) {
    const list = B.attacks;
    if (!list) return;
    for (const a of f.attacks.values()) {
      if (a.cancel || now < a.t0 || now > a.impactAt + 2500) continue;
      const def = list[a.weapon];
      if (!def || typeof def.draw !== 'function') continue;
      const P = attackP(a, def, now);
      P.layer = layer;
      def.draw(g, a, (now - a.t0) / 1000, P);
    }
  }
  function pruneAttacks() {
    for (const id of atkP.keys()) if (!f.attacks.has(id)) atkP.delete(id);
    for (const id of frozenX.keys()) if (!f.attacks.has(id)) frozenX.delete(id);
  }

  // ---- minions, from the server's minion state ----
  function drawMinions(g, now) {
    if (typeof B.drawMinion !== 'function') return;
    const list = minionsAt(f, now);
    const live = new Set();
    for (const m of list) {
      live.add(m.id);
      let e = minionSeen.get(m.id);
      if (!e) {
        let seed = 0;
        const id = String(m.id);
        for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) % 997;
        const M = MINIONS[m.kind];
        // a flyer is drawn at its own height (s.y); a walker has no s.y, so its module stands it on groundY
        const s = { t: 0, x: 0, groundY: 0, u: 0, face: 1, act: 'move', hp: 1, phase: 1, reduced: false, pitch: 0, seed: 0 };
        if (M && M.flyY > 0) s.y = 0;
        e = { x: m.x, face: m.x < BOSS_X ? -1 : 1, seed: seed / 97, fly: !!(M && M.flyY > 0), s };
        minionSeen.set(m.id, e);
      }
      if (Math.abs(m.x - e.x) > 1) e.face = m.x > e.x ? 1 : -1;
      e.x = m.x;
      let act = 'move';
      for (const a of f.attacks.values()) if (a.m === m.id && !a.cancel && now >= a.t0 && now <= a.impactAt) { act = 'attack'; break; }
      const s = e.s, x01 = x01Of(m.x);
      s.t = tArt; s.x = x01 * F.fw; s.groundY = (groundW(m.x) / WB_H) * F.fh; s.u = F.U; s.face = e.face; s.act = act;
      s.phase = f.boss.phase; s.reduced = reduced; s.seed = e.seed;
      if (e.fly) s.y = (m.py / WB_H) * F.fh;
      B.drawMinion(g, s);
    }
    for (const id of minionSeen.keys()) if (!live.has(id) && !f.minions.has(id)) minionSeen.delete(id);
  }

  // ---- squad names: up to three rows, never overlapping, a leader line to a lifted one ----
  const namePool = [];
  function layoutNames() {
    const out = [];
    if (mySquad === null) return out;
    const placed = [];
    if (youT.on) placed.push(youT.box);
    let n = 0;
    const mates = [];
    for (const s of inView) if (s.p && s.p.squad != null && s.p.squad === mySquad) mates.push(s);
    mates.sort((p, q) => p.x - q.x);
    for (const s of mates) {
      const label = typeof s.p.name === 'string' && s.p.name ? s.p.name : null;
      if (!label) continue;
      const w = widthOf(label, LABEL_FONT) + NAME_PAD;
      const base = s.gy - (R * 2.85 + 7) - 13;
      for (let row = 0; row < NAME_ROWS; row++) {
        const cy = base - row * (NAME_H + NAME_GAP);
        const r = namePool[n] || (namePool[n] = { h: '', label: '', l: 0, t: 0, r: 0, b: 0, row: 0, px: 12, line: null, lineXY: { x0: 0, y0: 0, x1: 0, y1: 0 } });
        r.l = s.x - w / 2; r.r = s.x + w / 2; r.t = cy - NAME_H / 2; r.b = cy + NAME_H / 2;
        if (r.l < 0 || r.r > vw || r.t < 0) break;
        let free = true;
        for (const q of placed) if (overlaps(r, q, 2)) { free = false; break; }
        if (!free) continue;
        r.h = s.tk.h; r.label = label; r.row = row;
        if (row > 0) { r.lineXY.x0 = s.x; r.lineXY.y0 = s.gy - R * 3.2; r.lineXY.x1 = s.x; r.lineXY.y1 = r.b; r.line = r.lineXY; } else r.line = null;
        placed.push(r); out.push(r); n++;
        break;
      }
    }
    return out;
  }
  function drawNames(g, list) {
    if (!list.length) return;
    g.save();
    g.font = LABEL_FONT; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    for (const r of list) {
      if (r.line) {
        g.globalAlpha = 0.7; g.strokeStyle = SQUAD_COL; g.lineWidth = 1;
        g.beginPath(); g.moveTo(r.line.x0, r.line.y0); g.lineTo(r.line.x1, r.line.y1); g.stroke();
      }
      g.globalAlpha = 0.95; g.lineWidth = 3; g.strokeStyle = RIM;
      const x = (r.l + r.r) / 2, y = (r.t + r.b) / 2;
      g.strokeText(r.label, x, y);
      g.fillStyle = SQUAD_COL; g.fillText(r.label, x, y);
    }
    g.restore();
  }

  // ---- the YOU marker over your tank (the approved youMark) ----
  let youTw = -1;
  function drawYouMark(g) {
    const b = youT.box, x = (b.l + b.r) / 2, y = b.b - 2.4;
    g.save();
    g.beginPath(); g.moveTo(x - 5.5, y - 4); g.lineTo(x + 5.5, y - 4); g.lineTo(x, y + 2.4); g.closePath();
    g.fillStyle = 'rgba(255,255,255,.92)'; g.fill(); g.lineWidth = 1; g.strokeStyle = 'rgba(10,14,30,.55)'; g.stroke();
    g.font = LABEL_FONT; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (youTw < 0) youTw = Math.min(YOU_W, g.measureText('YOU').width + 10);
    const tw = youTw;
    g.fillStyle = 'rgba(8,12,26,.88)'; roundRect(g, x - tw / 2, y - 20, tw, 14, 4); g.fill();
    g.strokeStyle = 'rgba(84,200,255,.75)'; g.lineWidth = 1; roundRect(g, x - tw / 2 + 0.5, y - 19.5, tw - 1, 13, 4); g.stroke();
    g.fillStyle = '#8fe0ff'; g.fillText('YOU', x, y - 12.6);
    g.restore();
  }

  // ---- crates in gold loot beams ----
  function drawCrates(g, now) {
    if (!f.crates.size) return;
    const S = baked();
    for (const k of f.crates.values()) {
      if (!finite(k.x) || (finite(k.until) && now >= k.until)) continue;
      const X = sx(k.x), bw = 0.9 * uz, bh = 5 * uz;
      if (X + bw < 0 || X - bw > vw) continue;
      const gy = sy(groundW(k.x));
      g.globalCompositeOperation = 'screen';
      g.globalAlpha = reduced ? 0.6 : 0.55 + 0.15 * Math.sin(TAU * tArt / 2);
      g.drawImage(S.gold, X - bw / 2, gy - bh, bw, bh);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1;
      const s = Math.max(6, 0.62 * uz);
      g.fillStyle = CRATE_BODY; g.fillRect(X - s / 2, gy - s, s, s);
      g.fillStyle = CRATE_BAND; g.fillRect(X - s / 2, gy - s * 0.62, s, s * 0.2); g.fillRect(X - s * 0.1, gy - s, s * 0.2, s);
      g.lineWidth = 1; g.strokeStyle = CRATE_RIM; g.strokeRect(X - s / 2, gy - s, s, s);
    }
  }

  // ---- shells: the others first, yours on top ----
  const colorOf = (w) => (WEAPON_BY_ID[w] && WEAPON_BY_ID[w].color) || '#ff5a52';
  function drawShells(g, now) {
    const list = shells.at(now, { max: 64 });
    if (!list.length) return;
    const lw = Math.max(1.2, 0.05 * uz), hr = Math.max(1.8, 0.075 * uz), m = 24;
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i], X = sx(s.x), Y = sy(s.y);
      if (X < -m || X > vw + m || Y < -m || Y > vh + m) continue;
      const col = colorOf(s.w);
      if (s.trail && s.trail.length > 1) {
        g.beginPath(); g.moveTo(sx(s.trail[0][0]), sy(s.trail[0][1]));
        for (let j = 1; j < s.trail.length; j++) g.lineTo(sx(s.trail[j][0]), sy(s.trail[j][1]));
        g.globalAlpha = 0.45; g.strokeStyle = col; g.lineWidth = lw; g.stroke();
      }
      g.globalAlpha = 1;
      g.beginPath(); g.arc(X, Y, hr, 0, TAU); g.fillStyle = col; g.fill();
      g.lineWidth = 1; g.strokeStyle = 'rgba(8,10,18,0.7)'; g.stroke();
    }
    g.lineCap = 'butt'; g.lineJoin = 'miter';
  }

  // ---- hit sparks: rays and a glow, blended with screen ----
  function drawSparks(g, now, perf) {
    if (perf) G.__wbSparks = [];
    if (!sparks.length) return;
    const S = baked();
    for (const s of sparks) {
      // a spark waits for its impact's arrival, as the blast does
      if (now < s.at) continue;
      const k = clamp01((now - s.at) / (SPARK_LIFE * 1000));
      const X = sx(s.x), Y = sy(s.y), size = Math.max(10, 0.8 * uz);
      if (perf) G.__wbSparks.push({ x: X, y: Y, kind: s.kind, k });
      g.globalCompositeOperation = 'screen';
      g.globalAlpha = 0.8 * (1 - k);
      const gr = size * (0.6 + 0.4 * k);
      g.drawImage(s.kind === 'gold' ? S.glowGold : S.glowAmber, X - gr, Y - gr, gr * 2, gr * 2);
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = 1 - k;
      g.strokeStyle = SPARK_COL[s.kind]; g.lineWidth = 2; g.lineCap = 'round';
      const r0 = 0.15 * size, r1 = (reduced ? 0.4 : 0.35 + 0.5 * k) * size;
      g.beginPath();
      for (let i = 0; i < 8; i++) { const a = (i * TAU) / 8 + 0.2; g.moveTo(X + Math.cos(a) * r0, Y + Math.sin(a) * r0); g.lineTo(X + Math.cos(a) * r1, Y + Math.sin(a) * r1); }
      g.stroke();
      g.lineCap = 'butt';
    }
    g.globalAlpha = 1;
  }

  // ---- damage numbers ----
  const numRects = [], numDrawn = [];
  function drawNumbers(g, now) {
    numRects.length = 0;
    numDrawn.length = 0;
    for (const n of nums) {
      if (!n.placed || n.at > now) continue;
      const age = (now - n.at) / 1000;
      if (age >= NUM_LIFE) continue;
      const cx = sx(n.x) + n.dx, cy = sy(n.y) - 12 - n.lift - numRise(age);
      const r = n.cur;
      r.l = cx - n.w / 2; r.r = cx + n.w / 2; r.t = cy - NUM_H / 2; r.b = cy + NUM_H / 2;
      // a camera move can bring two together: the older one stays, the newer waits
      let clear = true;
      for (const q of numRects) if (overlaps(r, q, 0)) { clear = false; break; }
      if (clear) for (const s of inView) if (overlaps(r, s.rect, 0)) { clear = false; break; }
      if (clear && youT.on && overlaps(r, youT.rect, 0)) clear = false;
      if (!clear) continue;
      numRects.push(r);
      const a = numAlpha(age);
      if (a <= 0.01) continue;
      g.save(); g.globalAlpha = a;
      g.font = n.font; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 3.2; g.strokeStyle = NUM_RIM; g.lineJoin = 'round'; g.strokeText(n.text, cx, cy);
      g.fillStyle = n.col; g.fillText(n.text, cx, cy); g.restore();
      numDrawn.push(n);
    }
    lastNums = numDrawn;
  }

  // ---- the edge markers: the approved drawMarkers, ported unchanged in its pixels ----
  function drawMarkers(g, list, t, red) {
    for (const m of list) {
      const s = m.size, a = m.alpha * (m.pulse && !red ? 0.8 + 0.2 * Math.cos(2 * Math.PI * t) : 1);
      g.save();
      g.globalAlpha = a;
      g.translate(m.x, m.y); g.rotate(m.ang);
      g.beginPath(); g.moveTo(0, 0); g.lineTo(-s, -s / 2); g.lineTo(-0.6 * s, 0); g.lineTo(-s, s / 2); g.closePath();
      g.fillStyle = m.color; g.fill();
      g.lineJoin = 'round'; g.lineWidth = 2; g.strokeStyle = MARK_COLORS.rim; g.stroke();
      if (m.gold) {
        g.beginPath(); g.arc(-0.33 * s, 0, 0.12 * s, 0, 2 * Math.PI);
        g.fillStyle = MARK_COLORS.gold; g.fill(); g.lineWidth = 1.5; g.strokeStyle = MARK_COLORS.rim; g.stroke();
      }
      g.restore();
      if (m.label) {
        const r = labelRect(m);
        g.save();
        g.globalAlpha = a; g.font = LABEL_FONT; g.textAlign = r.align; g.textBaseline = 'middle';
        const x = r.align === 'right' ? r.r - 1 : r.align === 'left' ? r.l + 1 : (r.l + r.r) / 2, y = (r.t + r.b) / 2;
        g.lineJoin = 'round'; g.lineWidth = 3; g.strokeStyle = MARK_COLORS.rim; g.strokeText(m.label, x, y);
        g.fillStyle = m.color; g.fillText(m.label, x, y);
        g.restore();
      }
    }
  }
  function edges(g, now, perf, hold) {
    const b = f.boss, rec = b.script.records;
    const merging = b.megaAt !== null && now >= b.megaAt && now < b.megaAt + MERGE_MS;
    // (and while the camera comes back from the merge: the fusion still covers the fight)
    const suppressed = merging || !!hold || !!f.end || !!(rec.end && now >= rec.end.at);
    if (perf) { G.__wbMarks = []; G.__wbMarksT = tArt; }
    if (suppressed) return;
    const youI = youT.on ? { x: youT.x, y: groundW(youT.x) - 0.8 * TANK_R, covered: markersCover(now) } : null;
    const bx = WB_FX + pose.x01 * WB_FW, by = pose.y01 * WB_H, br = pose.r01 * WB_H;
    const X = sx(bx), Y = sy(by), Rr = br * zpx;
    const bossI = { x: bx, y: by, lv: f.lv, mega: b.megaAt !== null && now >= b.megaAt };
    // the weak spot is what players aim at: asked for only when the body's circle is not wholly in view
    if (X - Rr < 0 || X + Rr > vw || Y - Rr < 0 || Y + Rr > vh) {
      const w = weakSpotAt(b.script, now);
      bossI.weakX = WB_FX + w.x01 * WB_FW; bossI.weakY = w.y01 * WB_H; bossI.exposed = !!w.exposed;
    }
    const squad = [];
    if (mySquad !== null) for (const p of f.players.values()) {
      if (p.h === f.you.h || !p.alive || p.squad == null || p.squad !== mySquad) continue;
      const x = tankX.has(p.h) ? tankX.get(p.h) : p.x;
      squad.push({ x, y: groundW(x) - 0.8 * TANK_R, name: p.name });
    }
    const L = BOSS_LEVELS[f.lv], col = L && typeof L === 'object' ? L.color : '#ff4b4b';
    const minions = [];
    for (const m of minionSeen.values()) minions.push({ x: m.x, y: groundW(m.x) - 0.5 * TANK_R, color: col });
    const items = chooseMarkers({ you: youI, boss: bossI, squad, minions, cam: camM, view: viewWH, suppressed: false });
    const list = layoutMarkers(items, { viewW: vw, viewH: vh, U: F.U, hud: hudPx });
    drawMarkers(g, list, tArt, reduced);
    if (perf) G.__wbMarks = list;
  }

  // ---- the frame ----
  // ---- the cinema's crossfades and the way back from the merge ----
  // the crossfade in force: the trip's or the way back's, the newer
  function fadeOf(now) {
    let q = null;
    const a = CI.trip, b = CI.back;
    if (a && a.kind === 'fade' && a.ms > 0 && now >= a.at && now - a.at < a.ms) q = a;
    if (b && b.kind === 'fade' && b.ms > 0 && now >= b.at && now - b.at < b.ms && (!q || b.at > q.at)) q = b;
    return q;
  }
  // the way back from the merge as a pan: its part done (0-1), or null
  function backOf(now) {
    const b = CI.back;
    return b && b.of === 'merge' && b.kind === 'pan' && b.ms > 0 && now >= b.at && now - b.at < b.ms ? (now - b.at) / b.ms : null;
  }
  // the canvas as the last frame left it (app.js never clears it between frames), before
  // anything of this frame is drawn (the sprite cache paints in its corner)
  function snapshot(q) {
    snapC = sizeTo(snapC || bake(1, 1, () => {}));
    const g = snapC.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, snapC.width, snapC.height);
    g.drawImage(canvas, 0, 0);
    snapAt = q.at; snapOf = q.of;
  }
  function fadeOver(now, q) {
    if (!q || !snapC || snapAt !== q.at || snapOf !== q.of) return null;
    const a = Math.min(1, 1 - (now - q.at) / q.ms);
    if (!(a > 0)) return null;
    ctx.save();
    try { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = a; ctx.drawImage(snapC, 0, 0, canvas.width, canvas.height); } finally { ctx.restore(); }
    return a;
  }
  // the fusion's last frame over the fight, fading out (the pan back's last quarter)
  function fusionOver(now, a) {
    if (!(a > 0)) return;
    layerC = sizeTo(layerC || bake(1, 1, () => {}));
    const g = layerC.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, layerC.width, layerC.height);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFusion(g, now, 6, T);
    ctx.save();
    try { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = Math.min(1, a); ctx.drawImage(layerC, 0, 0); } finally { ctx.restore(); }
  }
  // the arena's o through the end: no health after a defeat, the finale's start where your
  // tap put it, and the full clock for an escape
  function endO(o) {
    const e = endRec();
    if (!e) return;
    if (e.kind === 'defeat') {
      o.hp = 0;
      const sk = CI.skip && finite(CI.skip.finaleAt) ? arenaT(f, CI.skip.finaleAt) : null;
      if (sk !== null && o.end && sk < o.end.at) o.end = { kind: o.end.kind, at: sk };
    } else o.clock = 600;
  }

  // The merge's frame: the module's fusion and its bars, nothing of the fight's.
  function mergeFrame(now, dt, tf, mk, fade, perf) {
    sprites.frame();
    mergePrep(now, tf);
    sprites.trim();
    effects(now, dt);
    let bars = 0, fa = null;
    ctx.save();
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      drawFusion(ctx, now, tf, T);
      if (mk === 'merge') bars = mergeBars(ctx, tf);
      fa = fadeOver(now, fade);
      if (typeof letterbox === 'function') letterbox(ctx, vw, vh, now);
    } finally { ctx.restore(); }
    if (perf) {
      G.__wbOrder = ['fusion']; G.__wbMarks = []; G.__wbMarksT = tArt;
      G.__wbCine = { kind: mk, t: CI.t, k: CI.k, tf, bars, fade: fade ? { kind: 'fade', at: fade.at, ms: fade.ms, a: fa } : null, back: backOf(now), puffs: CI.puffs.length, tanks: mList.length, flashAt };
    }
  }

  // ---- the frame ----
  function draw(serverNow, dt) {
    const now = serverNow;
    if (!finite(now)) throw new TypeError(`wb-draw draw: serverNow is server time in ms, not ${String(serverNow)}`);
    // a canvas with no size yet (the screen not laid out) has nothing to draw into
    if (!(canvas.width > 0 && canvas.height > 0 && camera.vw > 0 && camera.vh > 0)) return;
    const perf = G.__wbPerf === true;
    // TEST ONLY (test/detail.mjs): window.__wbDrawPadMs, read once a frame,
    // busy-waits that many ms (at most 100) inside the draw, so a suite can
    // give the Arena detail meter (wb.js) a heavy draw on any machine. The
    // game never sets it, and unset it does nothing.
    const pad = G.__wbDrawPadMs;
    if (typeof pad === 'number' && pad > 0) { const until = performance.now() + Math.min(pad, 100); while (performance.now() < until) { /* the suite's draw time */ } }
    const only = perf && Array.isArray(G.__wbOnly) ? G.__wbOnly : null;
    const order = perf ? (G.__wbOrder = []) : null;
    const ms = perf ? (G.__wbMs = {}) : null;
    let secName = null, secT0 = 0;
    const sec = (name) => {
      if (perf) {
        const t = performance.now();
        if (secName) ms[secName] = t - secT0;
        secName = name; secT0 = t;
        if (name) order.push(name);
      }
      return !only || only.includes(name);
    };

    setup(now);
    // the cinema's beat at this server time (wb.js stepped it for this frame)
    const mk = CI ? (CI.card ? 'card' : CI.kind) : null;
    const endK = mk === 'replay' || mk === 'finale' || mk === 'escape' || mk === 'card';
    const R = mk === 'replay' ? CI.replay : null, rp = R ? CI.rp : null;
    const bk = CI ? backOf(now) : null;
    const fade = CI ? fadeOf(now) : null;
    if (fade && (fade.at !== snapAt || fade.of !== snapOf)) snapshot(fade);
    if (mk === 'merge' || (bk !== null && bk < 0.75)) { mergeFrame(now, dt, mk === 'merge' ? CI.t : 6, mk, fade, perf); return; }
    // the cinema's arena entry, once the fusion has not drawn it for 0.5 s (never the fight's own size)
    if (now - cineAt >= 500) {
      if (Math.round(cineW * 100) !== Math.round(F.fw * 100) || Math.round(cineH * 100) !== Math.round(F.fh * 100)) { if (typeof A.release === 'function') A.release(cineW, cineH); }
      cineAt = NaN;
    }
    // the replay shows the boss as it stood when the shell flew
    const e = endK ? endRec() : null;
    bossState(rp && e ? Math.min(e.at, R.t0 + ((R.offset + rp.index) * 1000) / PLAYBACK_HZ) : now);
    // the sprites of earlier frames may be evicted from here on, never this frame's (wb-sprites.js)
    sprites.frame();
    tanks(now);
    if (bk !== null) { mergePrep(now, 6); sprites.trim(); }
    const o = arenaOf(now, true);
    if (endK) endO(o);
    bs.hp = o.hp;
    setAnim(mk);
    // the replay's battlefield runs on the replay's time scale
    effects(now, rp ? dt * rp.scale : dt);
    if (CI) cineSounds(now, mk);
    if (rp && rp.phase !== 'run') replayBlast(R);
    placeNumbers(now);
    pruneAttacks();
    const names = layoutNames();
    lastNames = names;
    if (perf) {
      G.__wbCounts = { sprites: only && !only.includes('tanks') ? 0 : inView.length, tanks: inView.length };
      G.__wbTanks = inView.map((s) => s.tk.h);
      G.__wbCam = { zoom: camW.zoom, cx: camW.cx, cy: camW.cy };
    }

    let shellPt = null, fa = null, shakeNow = 0;
    ctx.save();
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      if (only) ctx.clearRect(0, 0, vw, vh);
      const shake = motion ? Math.min(mk === 'finale' ? FINALE_SHAKE : SHAKE_MAX, myShake) : 0;
      shakeNow = shake > 0.15 ? shake : 0;
      ctx.save();
      if (shake > 0.15) {
        if (!only) { ctx.fillStyle = '#05060a'; ctx.fillRect(0, 0, vw, vh); }
        ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      }
      try {
        behindPerf = perf;
        if (sec('arena')) {
          ctx.save(); ctx.translate(F.ox, F.oy);
          try { A.draw(ctx, F.fw, F.fh, tArt, o); } finally { ctx.restore(); }
        } else if (plane === 'behind') {
          // the cave wall's boss is the arena's, drawn through o.behind: on its own, under the same camera
          ctx.save(); ctx.translate(F.ox, F.oy); ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          try { if (only.includes('boss')) drawBody(ctx, perf); } finally { ctx.restore(); }
        }
        if (sec('hazards')) host.fx.hazards(hazardsAt(f, now), camW, world.h);
        if (sec('boss')) {
          ctx.save(); ctx.translate(F.ox, F.oy); ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          // firing has stopped at the end: no attack is drawn there
          try { if (!endK) drawAttacks(ctx, 'back', now); if (plane !== 'behind') drawBody(ctx, perf); } finally { ctx.restore(); }
        }
        if (sec('minions')) {
          ctx.save(); ctx.translate(F.ox, F.oy); ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          try { drawMinions(ctx, now); } finally { ctx.restore(); }
        } else for (const m of minionsAt(f, now)) { const e2 = minionSeen.get(m.id); if (e2) e2.x = m.x; }
        if (sec('tanks')) {
          for (const s of inView) {
            const sp = s.sp, k = sp.scale / dpr;
            ctx.drawImage(sp.canvas, s.x - sp.ox * k, s.gy - sp.oy * k, sp.canvas.width * k, sp.canvas.height * k);
          }
        }
        if (sec('you') && youT.on) {
          host.drawTankLive({ x: youT.x, y: groundW(youT.x), skin: youT.skin, facing: youT.facing, aimDeg: youT.aimDeg, hp: youT.hp, recoil: youT.recoil, lean: youT.lean }, camW, world.h);
          if (youT.inView) drawYouMark(ctx);
        }
        if (sec('names')) drawNames(ctx, names);
        if (sec('crates')) drawCrates(ctx, now);
        if (sec('markers') && !endK) drawWarnings(now);
        if (sec('projectiles') && !endK) {
          ctx.save(); ctx.translate(F.ox, F.oy); ctx.transform(T[0], 0, 0, T[0], T[1], T[2]);
          try { drawAttacks(ctx, 'front', now); } finally { ctx.restore(); }
        }
        if (sec('shells')) {
          // the end: the live shells are gone (they fizzled); the replay flies the final blow again
          if (!endK) drawShells(ctx, now);
          else if (rp) shellPt = drawReplayShell(ctx, R, rp);
          drawPuffs(ctx, now, sx, sy, zpx);
        }
        if (sec('fx')) { host.fx.draw(camW, true); host.fx.draw(camW, false); drawSparks(ctx, now, perf); }
        if (sec('numbers')) drawNumbers(ctx, now); else { numDrawn.length = 0; lastNums = numDrawn; }
        if (sec('front') && typeof A.drawFront === 'function') {
          ctx.save(); ctx.translate(F.ox, F.oy);
          try { A.drawFront(ctx, F.fw, F.fh, tArt, o); } finally { ctx.restore(); }
        }
      } finally { ctx.restore(); }
      // the replay's look, held still by the shake: the killcam's (host.killcamLook), or the
      // still card under reduced motion or with no shell to fly again
      if (mk === 'replay') {
        if (rp) host.killcamLook({ mix: rp.mix, x: R.impact.x, y: R.impact.y, accent: KC_ACCENT, cam: camW }, vw, vh, { left: CI.label, right: '' });
        else stillCard(ctx, CI.label);
      }
      if (sec('edges')) edges(ctx, now, perf, bk !== null);
      sec(null);
      if (bk !== null) fusionOver(now, 1 - (bk - 0.75) / 0.25);
      fa = fadeOver(now, fade);
      if (typeof letterbox === 'function') letterbox(ctx, vw, vh, now);
    } finally { ctx.restore(); }
    if (perf && CI) {
      G.__wbCine = {
        kind: mk, t: CI.t, k: CI.k, anim: anim ? anim.fn : null, animK: anim ? anim.k : null, still: mk === 'replay' && !rp, label: mk === 'replay' ? CI.label : null,
        shell: shellPt, mix: rp ? rp.mix : 0, scale: rp ? rp.scale : 1, shake: shakeNow, fade: fade ? { kind: 'fade', at: fade.at, ms: fade.ms, a: fa } : null, back: bk, flashAt, puffs: CI.puffs.length,
      };
    }
  }

  // The arena alone, as the frame draws it (the cinema's backdrop, and the
  // check that nothing moves under the HUD): no boss, no tanks, no effects,
  // and nothing of the frames' effects is used up.
  function arenaOnly(serverNow) {
    const now = serverNow;
    if (!finite(now)) throw new TypeError(`wb-draw arenaOnly: serverNow is server time in ms, not ${String(serverNow)}`);
    if (!(canvas.width > 0 && canvas.height > 0 && camera.vw > 0 && camera.vh > 0)) return;
    setup(now);
    bossState(now);
    const o = arenaOf(now, false);
    ctx.save();
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.translate(F.ox, F.oy);
      A.draw(ctx, F.fw, F.fh, tArt, o);
      if (typeof A.drawFront === 'function') A.drawFront(ctx, F.fw, F.fh, tArt, o);
    } finally { ctx.restore(); }
  }

  // ---- the frames' effects (called after applyFrame) ----
  function onFrame(m) {
    if (!m || m.type !== 'wb') return;
    if (m.op === 'snap') {
      blasts.length = 0; nums.length = 0; sparks.length = 0; shotW.clear(); atkP.clear(); frozenX.clear(); minionSeen.clear();
      prevNow = null; craterSrc = null;
      return;
    }
    if (m.op === 'shot' && m.id != null) {
      shotW.set(m.id, { w: typeof m.w === 'string' ? m.w : 'cannon', at: finite(m.t0) ? m.t0 : f.lastT });
      if (shotW.size > 256) for (const [id, s] of shotW) if (s.at < f.lastT - 30000) shotW.delete(id);
      return;
    }
    if (m.op !== 'impact' || m.fz) return;
    const pt = Array.isArray(m.crater) ? m.crater : Array.isArray(m.burst) ? m.burst : null;
    if (!pt || !finite(pt[0]) || !finite(pt[1])) return;
    const at = f.lastHit && f.lastHit.x === pt[0] && f.lastHit.y === pt[1] ? f.lastHit.at : f.lastT;
    const own = m.by === f.you.h;
    // a split shell's impacts are its children's: their terrain and hazard
    const sw = shotW.get(m.id), W0 = WEAPON_BY_ID[sw ? sw.w : 'cannon'] || WEAPON_BY_ID.cannon, W = W0.split || W0;
    const hz = W.hazard || W0.hazard;
    // a hit in the air (on the boss or a minion) throws no soil: kind 'none' at a full radius is
    // detonate's fireball without the debris
    const det = { x: pt[0], y: pt[1], r: finite(pt[2]) && pt[2] > 0 ? pt[2] : 750, kind: Array.isArray(m.crater) ? W.terrain || 'crater' : 'none', color: W0.color || '#ff5a52', hz: hz ? hz.type : null };
    if (det.kind === 'none' && det.r < 30) det.r = 30;
    blasts.push({ at, own, det });
    if (Array.isArray(m.crater) && f.craters.length) craterBorn.set(f.craters[f.craters.length - 1], at);
    // a hit on the boss: its number and, on the weak spot or a boss on the cave wall, its spark
    if (Array.isArray(m.burst) && m.minion == null) {
      if (m.weak) sparks.push({ at, x: pt[0], y: pt[1], kind: 'gold' });
      else if (curPlane === 'behind') sparks.push({ at, x: pt[0], y: pt[1], kind: 'amber' });
      const dmg = finite(m.dmg) ? m.dmg : 0;
      if (dmg > 0) {
        let live = 0, oldest = -1;
        for (let i = 0; i < nums.length; i++) { if (!nums[i].dead) { live++; if (oldest < 0 && !nums[i].own) oldest = i; } }
        if (live >= NUM_MAX) {
          if (!own || oldest < 0) return;
          nums[oldest].dead = true;
        }
        const text = textOf(dmg, !!m.weak), font = m.weak ? NUM_FONT_WEAK : NUM_FONT;
        nums.push({ at, x: pt[0], y: pt[1], text, font, px: m.weak ? 15 : 13, col: own ? NUM_OWN : NUM_OTHER, own, w: widthOf(text, font) + 4, dx: 0, lift: 0, placed: false, dead: false, box: { l: 0, t: 0, r: 0, b: 0 }, cur: { l: 0, t: 0, r: 0, b: 0 } });
      }
    }
  }

  return {
    draw, arenaOnly, onFrame,
    hudRects() { if (!F) fit(camera.vw, camera.vh); if (hudAt === -Infinity) refreshHud(true); return hudPx.map((r) => ({ l: r.l, t: r.t, r: r.r, b: r.b })); },
    // the squad names and the damage numbers as the last frame drew them, in canvas CSS px (copies)
    names() { return lastNames.map((r) => ({ h: r.h, label: r.label, l: r.l, t: r.t, r: r.r, b: r.b, row: r.row, px: r.px, line: r.line ? { x0: r.line.x0, y0: r.line.y0, x1: r.line.x1, y1: r.line.y1 } : null })); },
    numbers() { return lastNums.map((n) => ({ l: n.cur.l, t: n.cur.t, r: n.cur.r, b: n.cur.b, text: n.text, own: n.own, px: n.px })); },
    resize(w, h) { fit(w, h); refreshHud(true); },
    release() {
      sprites.clear();
      if (typeof A.release === 'function') A.release();
      blasts.length = 0; nums.length = 0; sparks.length = 0; atkP.clear(); frozenX.clear(); minionSeen.clear(); shotW.clear();
      // the cinema's scratch canvases give their memory back
      for (const cv of [snapC, layerC]) if (cv) { cv.width = 0; cv.height = 0; }
      snapC = null; layerC = null; snapAt = NaN; snapOf = null; cineAt = NaN; mList.length = 0; mPool.length = 0; anim = null;
      SPR = null; F = null; vw = 0; vh = 0;
    },
  };
}
