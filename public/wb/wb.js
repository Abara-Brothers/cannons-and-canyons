// THE WORLD BOSS CONTROLLER (Plan C task C13; spec 5.6, 5.9, 6.1, 6.3, 6.6,
// 6.7, 6.10, 6.13, 6.14, 2.18).
//
// WHY THIS FILE EXISTS. A fight is its own world: up to 50 players, one boss
// script, a camera that pans a 49,800-unit arena, shells played back against
// the server's clock. app.js's turn-based frame reads and writes `S`
// everywhere; the fight never does, so it needs one owner of its own state,
// camera and replay that app.js can hand frames, a frame tick and the
// player's input to, and that nothing else in the page reaches into. This is
// that owner. app.js loads it on demand (loadWB: import('./wb/wb.js') once,
// API 1, mount(WB_HOST)), replays the frames that arrived while it loaded,
// and from then on calls it through four doors only:
//   handle(m, at)     every fight frame, in arrival order (at: the
//                     performance.now() it arrived at)
//   frame(dt, now)    one animation frame while active() (now: rAF's time)
//   gesture(kind, a)  the player's input: 'aim' {angle, power}, 'pinch'
//                     {scale, cx}, 'pan' {dx}, 'up' {}, 'drive' {d},
//                     'weapon' {id}
//   fire() / leave()  the FIRE button and the Leave button
// and it reaches back only through the frozen bridge it is given
// (window.WB_HOST: the canvas, the locked tank, the effects, the dock, the
// screen, the socket's send, the toast, the canvas cap).
//
// What it owns, and why each lives here:
//   * The clock: ClockSync from a ping on entering and every 10 s; before the
//     first pong, the snap's own `now` stands in. Every time the fight shows
//     is server time, so every player sees the same shell in the same place.
//   * The art: the approved classic scripts under wb/art/, injected once
//     each, in order (wb-geom.js first: the arenas' camera clamp reads
//     WB_GEOM, ruling RL-4), under app.js's own ?v= stamp, so a new build's
//     art is never an old cached copy (rule 7g holds the URL's shape). A
//     snap waits for its arena's art; the frames behind it wait with it and
//     are replayed in order.
//   * Your own tank, predicted: the server moves it 60 units every 45 ms tick,
//     1 fuel a unit, 900 fuel a second back after 0.8 s idle, along the
//     stretch it stands on (fight.js driveTick); a tank that waited for the
//     round trip would feel like driving through mud. The prediction runs the
//     same rule at once and is reconciled to every tick that lists you: under
//     200 units off it eases onto the server's path, over that it snaps.
//   * The input's rate: drive frames on every change, at most 10 a second;
//     aim frames trailing, at most 4 a second (the server drops the rest,
//     server/worldboss/index.js RATES). One FIRE frame per tap; FIRE stays
//     off until the server's you frame says when the reload ends.
//   * The return from the background: the frames kept arriving and were
//     applied, nothing was drawn; the first frame back draws at server now,
//     so shells already landed are gone and effects older than 0.5 s neither
//     flash nor sound (the renderer's rule). It pings at once, and a socket
//     that brings no pong in 2 s is closed so connect() resumes the fight.
//   * The notices of 5.9 (idle, moved, busy, resumeIn, full) and the Leave
//     confirm, in the approved words.
//   * The fight's HUD (wb-hud.js, task C14): mounted with the fight, fed
//     every frame at that frame's server time, handed the pops the frames
//     bring, and asked where it lies so the arena and the markers keep clear.
//   * The Arena detail (task C22, spec 6.10): the level the fight opens at,
//     the frame-rate meter fed every frame, Auto's step down on a slow 3 s
//     (remembered for the next fight), and the canvas resolution held back to
//     the next re-bake point. wb-detail.js decides; this file measures,
//     stores and applies.
//
// What it must never do: read or write `S` or anything else of app.js except
// through the bridge; draw a tank except through the renderer (which uses
// the locked drawTank via the bridge); decide a hit, a death or the boss's
// health (the frames do, wb-state.js); send a frame the server's rate limit
// would drop; or throw out of handle() or frame() (one bad frame must not
// stop a fight, and app.js's loop must keep running).
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { createFight, applyFrame, addHazard } from './wb-state.js';
import { createShells } from './wb-shells.js';
import { shotState } from './shot-state.js';
import { createRenderer } from './wb-draw.js';
import { createSprites } from './wb-sprites.js';
import { createCamera, resize as resizeCamera, stepCamera, framing, pinch, pan, toScreen, bossTrip, K as CAMK } from './wb-camera.js';
import { createHud } from './wb-hud.js';
import { ClockSync, fightClock, cooldownAt } from './wb-clock.js';
import { LEVELS as DETAIL, startLevel, createMeter, afterVerdict } from './wb-detail.js';
import { surfaceY } from './wb-world.js';
import { reach, artPoseAt } from './boss-script.js';
import { band } from './arena-ground.js';
import { cinemaAt, buildReplay, replayAt, replayLabel, megaZoom, cineFraming, frameToWorld } from './wb-cinema.js';
import { showCard } from './wb-card.js';
import { BOSSES, FUEL_MAX, FUEL_REFILL, FUEL_IDLE_MS, DRIVE_TICK_MS, DRIVE_STEP, BOSS_X, WB_H } from './wb-const.js';
import { simulateShot, WEAPON_BY_ID, TANK_R, AIM_MIN, AIM_MAX } from '../game-core.js';

// app.js checks this before it mounts anything (loadWB): a page and a module
// from two different builds must not be wired together.
export const API = 1;

// Every approved art script, in the order they load: wb-geom.js first (RL-4),
// then the kit and the arenas, then the bosses. Rule 7g holds this list equal
// to the listing of public/wb/art/, so a new art file cannot be left out of
// the loader (nor of sw.js's precache, which task R11 fills from these files).
export const ART_FILES = Object.freeze(['wb-geom.js', 'wb-kit.js', 'arenas.js', 'boss-cratermaw.js', 'boss-scorpion.js', 'boss-hydra.js', 'boss-stormwing.js', 'boss-warden.js']);

// THE ARENA ART'S RESOLUTION CAP. The approved arenas bake their planes into
// tiles at the canvas's own device-pixel ratio, and Skyline at 874 x 402 holds
// 63.7 of its 64 MB budget at DPR 2 (task C8). At DPR 3 it does not fit: over
// a pan of the whole arena at 874 x 378 (the dock collapsed), task C13
// measured 56.5 MB at DPR 2 and 99.4 MB at DPR 3 (wb_ui's c13 art memory
// case). The fight's canvas is capped at 2 whatever the detail level's own cap
// (High's is 3), which keeps every arena inside its budget; the turn-based
// game keeps its 3 (app.js wbScreen.leaveFight puts it back).
export const ART_DPR_MAX = 2;

// Spec 5.9's input limits, a little inside the server's own (index.js RATES:
// drive 10, aim 4 in any rolling second), so network jitter that bunches two
// frames together never pushes one over the server's line and gets it dropped.
const DRIVE_GAP_MS = 110;        // at most 10 drive frames a second
const AIM_GAP_MS = 260;          // at most 4 aim frames a second, trailing
const PING_MS = 10000;           // a ping on entering and every 10 s (ClockSync's window)
const PONG_WAIT_MS = 2000;       // back from the background: no pong in 2 s, a new socket
const FIRE_WAIT_MS = 8000;       // FIRE comes back without a you frame only after this
const SNAP_UNITS = 200;          // a prediction this far off the server snaps; nearer, it eases
const EASE_S = 0.12;             // the ease's time constant
const CATCH_UP_TICKS = 24;       // at most this many predicted ticks in one frame (a long gap)
const LEAN_K = 150, LEAN_DAMP = 9.5, LEAN_TO = 0.11, LEAN_HOLD_MS = 130, RECOIL_DECAY = 3.4;   // app.js's own drive lean and recoil

// The approved words (spec 5.9, 2.18; Plan C's notices).
const TEXT = Object.freeze({
  idle: 'You were moved out of the fight for being idle. Join again any time while it lasts.',
  restart: 'The World Boss fight will resume in about a minute.',
  address: 'Too many players on this connection are already in this World Boss.',
  full: 'All World Boss arenas are full. Try again in a minute.',
  leaveTitle: 'Leave the fight?',
  leaveLine: 'You can come back while it lasts.',
  leaveYes: 'Leave',
  leaveNo: 'Stay',
});

const finite = Number.isFinite;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const G = typeof window !== 'undefined' ? window : {};

// The client's one error channel (public/errors.js, ruling RL-18). A missing
// reporter, or one that throws, is never a second fault.
function report(where, e) {
  try { if (typeof G.reportClientError === 'function') G.reportClientError(where, e); } catch { /* never the second crash */ }
}

// ---- the art -----------------------------------------------------------------------------
// One promise per file, kept for the page's life, so a file is injected once
// however many fights or preloads ask for it. async = false keeps injected
// scripts running in the order they were added (wb-geom.js, the kit and the
// arenas before any boss), whatever order they arrive in. A file that fails
// is forgotten, so the next fight may try it again.
const artLoad = new Map();
const artDone = new Set();
function loadArt(host, file) {
  let p = artLoad.get(file);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'wb/art/' + file + host.assetV;
      s.async = false;
      s.onload = () => { artDone.add(file); resolve(file); };
      s.onerror = () => { artLoad.delete(file); s.remove(); reject(new Error('wb art ' + file + ' did not load')); };
      document.head.appendChild(s);
    });
    artLoad.set(file, p);
  }
  return p;
}
const bossOf = (arenaId) => Object.keys(BOSSES).find((id) => BOSSES[id].arena === arenaId) || null;
function artFiles(arenaId, bossId) {
  const b = bossId || bossOf(arenaId);
  if (!b || !BOSSES[b] || !ART_FILES.includes('boss-' + b + '.js')) return null;
  return ['wb-geom.js', 'wb-kit.js', 'arenas.js', 'boss-' + b + '.js'];
}
function artReady(arenaId, bossId) {
  const files = artFiles(arenaId, bossId);
  return !!files && files.every((x) => artDone.has(x)) && !!(G.WB_GEOM && G.WB_ARENA_CAM && G.WB_ARENAS && G.WB_ARENAS[arenaId] && G.WB_BOSSES && G.WB_BOSSES[bossId]);
}

// ---- the Arena detail (spec 6.10, 2.17; task C22) ------------------------------------------
// cc_wb_detail is the player's choice ('auto', or nothing, is Auto; Bay
// controls writes it); cc_wb_detail_auto is what Auto last settled on,
// {level, p90, R}, which only a fight under Auto writes: a manual fight's
// frame rate says nothing about the level Auto should pick, and Bay controls
// shows that level as "Auto: picked for this phone (now ...)".
const DETAIL_KEY = 'cc_wb_detail', DETAIL_AUTO_KEY = 'cc_wb_detail_auto';
// Once the meter has its 3 s of frames, a verdict at most every 250 ms of
// frames after the first: each one sorts the window (about 180 samples), and
// a step down then comes at most a quarter of a second after its 3 s.
const VERDICT_GAP_MS = 250;
// requestAnimationFrame's time never goes back, and a gap of more than a
// second between two frames is a pause (an alert, a debugger, a web view
// frozen without a visibility change), not a frame rate however slow the
// phone: after either the meter's 3 s start again, as after a return from
// the background. (A phone drawing a fight at 1 to 4 frames a second is still
// measured, and steps down.)
const PAUSE_MS = 1000;
// {level, probing}: a manual level fixed, or Auto (probing) from its history.
function detailStart() {
  let choice = null, auto = null;
  try { choice = localStorage.getItem(DETAIL_KEY); } catch { /* private mode: Auto */ }
  try { auto = JSON.parse(localStorage.getItem(DETAIL_AUTO_KEY) || 'null'); } catch { /* none kept */ }
  return startLevel({ choice, auto });
}
// What Auto settled on, for the next fight's start. A p90 or an R that is
// not a number is kept as null, which never tries one level up.
function keepAuto(level, p90, R) {
  const o = { level, p90: finite(p90) ? p90 : null, R: finite(R) ? R : null };
  try { localStorage.setItem(DETAIL_AUTO_KEY, JSON.stringify(o)); } catch { /* private mode: nothing kept */ }
}
// The canvas cap a level draws at: its own (High 3, Medium 2, Low 1.5), and
// never above the art's (ART_DPR_MAX).
const capOf = (level) => Math.min(DETAIL[level].dprCap, ART_DPR_MAX);

// ---- your tank, predicted ----------------------------------------------------------------
// The server's drive (fight.js setDrive, driveTick, settleFuel) run at once
// on this side. Each step is kept with the server time it should happen at
// there (the client's time in server time plus half the round trip, when the
// drive frame reaches it), so a tick's x can be checked against where this
// side had the tank at that same moment.
function stretchesOf(b) {
  const gaps = [...b.gaps].sort((p, q) => p[0] - q[0]);
  const out = [];
  let from = b.x0;
  for (const [g0, g1] of gaps) { out.push([from, g0]); from = g1; }
  out.push([from, b.x1]);
  return out;
}
function createPrediction(stretches, toServer, oneWay) {
  const P = {
    x: 0, disp: 0, d: 0, nextAt: null, fuel: FUEL_MAX, fuelBase: FUEL_MAX, fuelAt: 0, releasedAt: -Infinity,
    hist: [], recoil: 0, lean: 0, leanV: 0, leanTo: 0, movedAt: -Infinity, drove: false,
  };
  const stretchOf = (x) => {
    let best = stretches[0], gap = Infinity;
    for (const r of stretches) {
      if (x >= r[0] && x <= r[1]) return r;
      const d = Math.min(Math.abs(x - r[0]), Math.abs(x - r[1]));
      if (d < gap) { best = r; gap = d; }
    }
    return best;
  };
  const keep = (ts) => {
    P.hist.push([ts, P.x]);
    // two seconds of steps is more than any tick can be late by
    while (P.hist.length > 2 && P.hist[1][0] < ts - 2000) P.hist.shift();
  };
  const fuelNow = (c) => {
    if (P.d !== 0) return P.fuel;
    const from = Math.max(P.fuelAt, P.releasedAt + FUEL_IDLE_MS);
    return c > from ? Math.min(FUEL_MAX, P.fuelBase + ((c - from) * FUEL_REFILL) / 1000) : P.fuelBase;
  };
  return Object.assign(P, {
    reset(x, c) {
      P.x = finite(x) ? x : P.x; P.disp = 0; P.hist = []; keep(toServer(c) + oneWay());
      P.nextAt = P.d !== 0 ? c + DRIVE_TICK_MS : null;
    },
    fuelIs(v, c) { if (finite(v)) { P.fuelBase = P.fuel = Math.min(FUEL_MAX, Math.max(0, v)); P.fuelAt = c; } },
    // A press, a flip or a release, as setDrive takes it: a tick already
    // running keeps its beat on a flip; a tank standing still starts a tick
    // from now; a release settles the fuel and starts the idle wait.
    drive(d, c) {
      if (d === P.d) return;
      P.fuel = fuelNow(c);
      if (d === 0) { P.fuelBase = P.fuel; P.fuelAt = c; P.releasedAt = c; P.d = 0; P.nextAt = null; keep(toServer(c) + oneWay()); return; }
      if (P.d === 0 || P.nextAt === null) P.nextAt = c + DRIVE_TICK_MS;
      P.d = d;
    },
    step(c, dt, live, stunUntil) {
      P.drove = false;
      if (P.d !== 0 && P.nextAt !== null) {
        let n = 0;
        while (P.nextAt !== null && P.nextAt <= c) {
          if (++n > CATCH_UP_TICKS) { P.nextAt = c + DRIVE_TICK_MS; break; }
          if (!live) { P.nextAt = null; break; }
          const ts = toServer(P.nextAt) + oneWay();
          if (ts < stunUntil) { P.nextAt += DRIVE_TICK_MS; continue; }
          const [a, b] = stretchOf(P.x);
          const room = P.d > 0 ? b - P.x : P.x - a;
          const len = Math.min(DRIVE_STEP, Math.floor(P.fuel), room);
          if (!(len > 0)) { P.nextAt = null; break; }
          P.x += P.d * len;
          P.fuel -= len;
          P.drove = true; P.leanTo = P.d * LEAN_TO; P.movedAt = c;
          keep(ts);
          P.nextAt += DRIVE_TICK_MS;
        }
      }
      // the drawn tank eases onto the corrected path; the lean and recoil as app.js steps them
      if (P.disp !== 0) { P.disp *= Math.exp(-dt / EASE_S); if (Math.abs(P.disp) < 0.5) P.disp = 0; }
      if (c - P.movedAt > LEAN_HOLD_MS) P.leanTo = 0;
      P.leanV += (P.leanTo - P.lean) * LEAN_K * dt;
      P.leanV -= P.leanV * LEAN_DAMP * dt;
      P.lean += P.leanV * dt;
      if (P.recoil > 0) P.recoil = Math.max(0, P.recoil - dt * RECOIL_DECAY);
    },
    // A tick's x for you at server time t, against this side's x then.
    reconcile(t, xs) {
      if (!finite(t) || !finite(xs) || !P.hist.length) return;
      let xp = P.hist[0][1];
      for (const h of P.hist) { if (h[0] <= t) xp = h[1]; else break; }
      const err = xs - xp;
      if (Math.abs(err) < 0.5) return;
      const was = P.x;
      P.x += err;
      for (const h of P.hist) h[1] += err;
      const [a, b] = stretchOf(xs);
      P.x = clamp(P.x, a, b);
      P.disp = Math.abs(err) > SNAP_UNITS ? 0 : P.disp + was - P.x;
    },
    fuelAtNow(c) { return fuelNow(c); },
  });
}

// ---- the controller ------------------------------------------------------------------------
export function mount(host) {
  if (!host || host.api !== API || !host.canvas || !host.ctx || !host.view || !host.dock || !host.screen || typeof host.send !== 'function') {
    throw new TypeError('wb mount: host is window.WB_HOST (api 1)');
  }
  const sync = new ClockSync();
  let seed = null;              // server - client from the last snap, until the first pong
  let F = null;                 // the open fight's parts, or null
  let waiting = null;           // [[m, at]] behind a snap whose art is loading
  let lastPongAt = -Infinity, backTimer = null;
  let pingTimer = null;
  // The cinema's hooks: boss(serverNow) -> {target, trip} | null in place of
  // the cinema's own boss framing; zoom(zBase) -> the form's fight zoom in
  // place of the mega form's approved one; letterbox(ctx, vw, vh, serverNow)
  // drawn last; card(f) called once when the score card is due, in place of
  // the score card itself (task C16, wb-card.js).
  // The cinema itself (task C15, wb-cinema.js) runs whenever a hook is empty;
  // the suites fill boss and zoom to drive the camera directly.
  const cinema = { boss: null, zoom: null, letterbox: null, card: null };

  const clientNow = () => performance.now();
  const b01 = (p) => (p === 2 || p === 3 ? p : 1);
  const toServer = (c) => (sync.rtt() < Infinity ? sync.now(c) : c + (seed === null ? 0 : seed));
  const oneWay = () => (sync.rtt() < Infinity ? sync.rtt() / 2 : 0);

  function ping() { host.send({ type: 'wb', op: 'ping', c: clientNow() }); }
  // A ping now and every 10 s from now: each snap (entering, or a resume on
  // a new socket) starts the beat again.
  function pingBeat() {
    ping();
    clearInterval(pingTimer);
    pingTimer = setInterval(() => { if (F) ping(); }, PING_MS);
  }

  // ---- the input's rate -----------------------------------------------------------------
  const drive = { want: 0, sent: 0, at: -Infinity, timer: null };
  function flushDrive() {
    if (!F || drive.want === drive.sent) return;
    const c = clientNow(), wait = drive.at + DRIVE_GAP_MS - c;
    if (wait > 0) {
      if (!drive.timer) drive.timer = setTimeout(() => { drive.timer = null; flushDrive(); }, Math.ceil(wait));
      return;
    }
    drive.at = c; drive.sent = drive.want;
    host.send({ type: 'wb', op: 'drive', d: drive.sent });
  }
  const aimOut = { a: null, sent: null, timer: null };
  function aimLater() {
    if (aimOut.timer) return;
    aimOut.timer = setTimeout(() => {
      aimOut.timer = null;
      if (!F || aimOut.a === null || aimOut.a === aimOut.sent) return;
      aimOut.sent = aimOut.a;
      host.send({ type: 'wb', op: 'aim', a: aimOut.sent });
    }, AIM_GAP_MS);
  }
  const tenths = (angle) => clamp(Math.round(angle * 10), AIM_MIN * 10, AIM_MAX * 10);

  // ---- FIRE -------------------------------------------------------------------------------
  function fireLook(c, sNow) {
    const f = F.f, me = f.me;
    if (F.fireWait !== null && c - F.fireWait >= FIRE_WAIT_MS) F.fireWait = null;
    const cd = cooldownAt(me.cdUntil, sNow);
    const paused = fightClock(f.clock, sNow).paused;
    let disabled = F.fireWait !== null || !cd.ready;
    if (!me.alive || f.end || sNow < f.clock.startAt || paused) disabled = true;
    // the merge holds firing with the clock: the cap reads PAUSED (spec 6.8)
    return { label: paused ? 'PAUSED' : cd.ready ? 'FIRE' : String(cd.secs), disabled, frac: cd.frac };
  }
  function showFire(c, sNow) {
    const L = fireLook(c, sNow);
    F.fire = L;
    if (L.label === F.fireShown.label && L.disabled === F.fireShown.disabled) return;
    F.fireShown = { label: L.label, disabled: L.disabled };
    host.dock.fire(L);
  }

  // ---- opening, resuming and leaving --------------------------------------------------------
  function teardown() {
    if (!F) return;
    const D = F;
    F = null;
    // What Auto settled on, with this fight's 90th percentile interval at that
    // level (read once, here): the next fight tries one level up when it was
    // within 1.1 R.
    if (D.det.auto) keepAuto(D.level, D.det.meter.p90(), D.det.R);
    for (const fn of [() => { if (D.card) D.card.close(); }, () => D.renderer.release(), () => D.shells.clear(), () => D.hud.unmount(), () => host.dock.leave()]) {
      try { fn(); } catch (e) { report('wb teardown', e); }
    }
    clearTimeout(drive.timer); drive.timer = null; drive.want = drive.sent = 0; drive.at = -Infinity;
    clearTimeout(aimOut.timer); aimOut.timer = null; aimOut.a = aimOut.sent = null;
    clearTimeout(backTimer); backTimer = null;
  }
  function leaveFight(why) {
    teardown();
    clearInterval(pingTimer); pingTimer = null;
    host.screen.leaveFight(why);
  }

  function weaponsOf(f) {
    const ids = Object.keys(f.me.ammo || {}).filter((id) => WEAPON_BY_ID[id] && id !== 'cannon');
    const rack = ids.length ? ids : (typeof host.rack === 'function' ? host.rack() : []).filter((id) => WEAPON_BY_ID[id]);
    return ['cannon', ...rack.slice(0, 3)].map((id) => WEAPON_BY_ID[id]);
  }

  function open(f, m, at) {
    teardown();
    host.screen.enterFight();
    // The next fight is a re-bake point: it opens at its level's canvas cap.
    const start = detailStart(), level = start.level, cap = capOf(level);
    const R = typeof host.refreshMs === 'function' ? Number(host.refreshMs()) : NaN;
    // sizes the canvas too (app.js resize), so the camera below is made for the view it draws in
    host.setDprCap(cap);
    const view = host.view;
    const cam = createCamera(view.cssW, view.cssH);
    const shells = createShells({ world: f.world, fight: f, sim: simulateShot, shotState, youH: f.you.h, onFault: (e) => report('wb shell flight', e) });
    shells.setDetail(level);
    for (const sh of Array.isArray(m.shells) ? m.shells : []) shells.onShot(sh);
    const sprites = createSprites(host);
    const hud = createHud(host, { onLeave: () => ctl.leave() });
    hud.mount();
    const stretches = stretchesOf(band(f.arenaId, f.you.side));
    const pred = createPrediction(stretches, toServer, oneWay);
    const me0 = f.players.get(f.you.h);
    const aim = { angle: 45, power: 60 };
    const D = {
      f, cam, shells, sprites, hud, pred, aim, level, renderer: null,
      facing: me0 && (me0.facing === 1 || me0.facing === -1) ? me0.facing : -f.you.side,
      weapon: 'cannon', weapons: weaponsOf(f), ammoKey: JSON.stringify(f.me.ammo || {}),
      fireWait: null, fire: null, fireShown: { label: null, disabled: null },
      first: true, reframe: null, notice: null, resumeAt: null, drawnAt: null, cine: newCine(),
      card: null, moved: false, endSeen: false,
      // the Arena detail's meter: auto (the level may step down), R, the
      // last frame's rAF time, when the next verdict may be asked, the cap
      // the canvas has, and whether it takes a new one on the next frame
      det: { auto: start.probing, R, meter: createMeter(R), lastAt: null, askAt: -Infinity, cap, rebake: false },
    };
    D.renderer = createRenderer({
      host, fight: f, world: f.world, shells, camera: cam, detail: () => D.level, sprites,
      hud: () => hud.rects(),
      you: () => ({ x: pred.x + pred.disp, facing: D.facing, aimDeg: aim.angle, recoil: pred.recoil, lean: pred.lean }),
      letterbox: (ctx, vw, vh, now) => { if (typeof cinema.letterbox === 'function') cinema.letterbox(ctx, vw, vh, now); },
      cinema: D.cine,
    });
    F = D;
    pred.reset(me0 ? me0.x : NaN, at);
    pred.fuelIs(f.me.fuel, at);
    host.dock.enter({ facing: D.facing, weapons: D.weapons, ammo: f.me.ammo });
    showFire(at, toServer(at));
    // the first fight only: how it works (cc_wb_seen)
    hud.firstTime();
  }

  // A snap of the fight already open (a resume after a dropped socket, or the
  // server's own resend): the same Fight takes it (wb-state keeps the world
  // and what the client counted), every shell is the snap's, and your tank
  // starts again from where the server has it.
  function resumeSnap(m, at) {
    const D = F, f = D.f;
    const tags = applyFrame(f, m);
    if (!tags.length) return;
    D.shells.clear();
    for (const sh of Array.isArray(m.shells) ? m.shells : []) D.shells.onShot(sh);
    D.renderer.onFrame(m);
    const me = f.players.get(f.you.h);
    D.pred.reset(me ? me.x : NaN, at);
    D.pred.fuelIs(f.me.fuel, at);
    D.fireWait = null;
    D.notice = null; D.resumeAt = null;
    D.reframe = 'respawn';
    ammoChanged(D);
    endedNow(D);
  }

  // The end has the screen (Review Focus 5): the Leave question closes the
  // moment the end is known (its frame, or a resume snap in the ending), and
  // sends nothing. The destroyed countdown, the first-time card and the menu
  // are the HUD's, and go with its stage when the cinema starts.
  function endedNow(D) {
    if (D.endSeen || !endKind(D.f)) return;
    D.endSeen = true;
    try { host.screen.closeAsk(); } catch (e) { report('wb end', e); }
  }

  function snapIn(m, at) {
    if (finite(m.now)) seed = m.now - at;
    pingBeat();
    if (F && m.ev === F.f.ev && m.arena === F.f.arena && m.arenaId === F.f.arenaId && m.bossId === F.f.bossId) { resumeSnap(m, at); return; }
    let f;
    try { f = createFight(m, sync); } catch (e) { report('wb snap', e); return; }
    if (artReady(f.arenaId, f.bossId)) { open(f, m, at); return; }
    const files = artFiles(f.arenaId, f.bossId);
    if (!files) { report('wb snap', new Error('no art for ' + f.arenaId + ' / ' + f.bossId)); return; }
    // The snap and every frame behind it wait for the art, in order.
    const q = waiting = [];
    Promise.all(files.map((x) => loadArt(host, x))).then(() => {
      if (waiting !== q) return;
      waiting = null;
      if (!artReady(f.arenaId, f.bossId)) throw new Error('the art for ' + f.arenaId + ' / ' + f.bossId + ' loaded but registered nothing');
      open(f, m, at);
      for (const [mm, tt] of q) route(mm, tt);
    }).catch((e) => {
      if (waiting === q) waiting = null;
      report('wb art', e);
    });
  }

  // ---- the notices --------------------------------------------------------------------------
  function goneFor(why) {
    if (why === 'idle') { host.toast(TEXT.idle, true); leaveFight('idle'); return; }
    leaveFight(why);
  }
  function restartNotice(ms, at) {
    if (!F) { host.toast(TEXT.restart, true); return; }
    F.notice = TEXT.restart;
    F.resumeAt = finite(ms) ? at + ms : null;
  }

  // ---- the frames -----------------------------------------------------------------------------
  function ammoChanged(D) {
    const key = JSON.stringify(D.f.me.ammo || {});
    if (key === D.ammoKey) return;
    D.ammoKey = key;
    host.dock.ammo(D.f.me.ammo);
    // a special used up leaves the Cannon in hand, so FIRE never sits on an empty rack slot
    if (D.weapon !== 'cannon' && !(D.f.me.ammo[D.weapon] > 0)) { D.weapon = 'cannon'; host.dock.select('cannon'); }
  }

  function fightFrame(m, at) {
    const D = F, f = D.f, b = f.boss;
    const was = { phase: b.phase, size: b.size, mega: b.mega };
    applyFrame(f, m);
    switch (m.op) {
      case 'shot':
        D.shells.onShot(m);
        // your own shell leaves the barrel when the server has fired it, as
        // a match's does (app.js muzzleBlast, Audio.fire on the shot frame)
        if (m.h === f.you.h) {
          D.pred.recoil = 1;
          if (host.audio && typeof host.audio.fire === 'function') host.audio.fire();
        }
        break;
      case 'reend': D.shells.onReend(m); break;
      case 'impact': {
        // a fizzle (the merge, or a shell still flying at the end) goes out in a puff where it is
        if (m.fz) puffAt(D, toServer(at), m.id, m.k);
        const r = D.shells.onImpact(m);
        if (r && r.hz) addHazard(f, r.hz, f.lastHit ? f.lastHit.at : f.lastT);
        // your own hit on the weak spot pops WEAK SPOT; fifty players' would never stop
        if (m.weak && !m.fz && m.by === f.you.h) D.hud.pop('weak');
        break;
      }
      case 'volley': D.hud.pop('volley', { n: m.n }); break;
      case 'mega':
        // The server fizzles every shell in flight before it sends the merge
        // (fight.js fizzleAll); any the client still flies goes out the same
        // way, so none is left to land on the mega form.
        if (finite(m.at)) { for (const s of D.shells.at(m.at, { max: 256 })) puff(D, s.x, s.y, m.at); D.shells.clear(); }
        break;
      case 'minion':
        if (m.ev === 'down') D.hud.pop('minion', { kind: m.m && m.m.kind, boss: f.bossId });
        break;
      case 'tick':
        if (Array.isArray(m.m)) for (const row of m.m) if (Array.isArray(row) && row[0] === f.you.h) D.pred.reconcile(m.t, row[1]);
        break;
      case 'respawn':
        if (m.h === f.you.h) { D.pred.reset(m.x, at); D.reframe = 'respawn'; rebakePoint(D); }
        break;
      case 'you':
        D.fireWait = null;
        D.pred.fuelIs(m.fuel, at);
        ammoChanged(D);
        break;
      case 'end': endedNow(D); break;
      default: break;
    }
    D.renderer.onFrame(m);
    // the card already up takes an end or your numbers that came after it
    if (D.card && (m.op === 'end' || m.op === 'endYou')) {
      try { D.card.update(m.op === 'end' ? { end: f.end } : { endYou: f.endYou }); } catch (e) { report('wb card', e); }
    }
    if (b.mega !== was.mega) D.reframe = 'form';
    else if (b.phase !== was.phase) D.reframe = 'phase';
    else if (b.size !== was.size) D.reframe = 'size';
    if (b.mega !== was.mega || b.phase !== was.phase) rebakePoint(D);
  }

  // ---- the Arena detail in the fight (task C22; spec 6.10) ---------------------------------------
  // One frame for the meter (wb-detail.js createMeter): its interval since the
  // last frame (none for the fight's first, nor for the first after a return
  // from the background, nor across a pause or a clock that went back), its
  // draw time and its rAF time. Under Auto a 'slow' verdict steps the level
  // down one for the rest of the fight; 'capped' (Low Power Mode or a thermal
  // cap: a steady 30 fps with a light draw) and 'ok' keep it. A manual level
  // is never measured, so never moved.
  function judge(D, c, drawMs) {
    const M = D.det;
    if (!M.auto) return;
    const iv = M.lastAt === null ? NaN : c - M.lastAt;
    M.lastAt = c;
    if (iv <= 0 || iv > PAUSE_MS) { M.meter.reset(); M.askAt = -Infinity; return; }
    M.meter.push(iv, drawMs, c);
    if (D.level === 0 || c < M.askAt) return;
    const v = M.meter.verdict(c);
    if (v === 'filling') return;
    M.askAt = c + VERDICT_GAP_MS;
    const to = afterVerdict(D.level, v);
    if (to !== D.level) stepTo(D, to);
  }
  // A step down: the arena's and the boss's quality, the particle cap and the
  // cinema fraction follow from the next frame drawn (the renderer reads
  // D.level every frame) and the others' shells from now (setDetail); the
  // canvas cap waits for the next re-bake point. The meter starts its 3 s
  // again, because the frames before were drawn at the old level, and the
  // level is kept at once, so a fight cut short still teaches the next one.
  function stepTo(D, to) {
    D.level = to;
    try { D.shells.setDetail(to); } catch (e) { report('wb detail', e); }
    D.det.meter.reset();
    D.det.askAt = -Infinity;
    keepAuto(to, NaN, D.det.R);
  }
  // A re-bake point (a phase, the merge, your own respawn; the next fight is
  // open's): the canvas takes the level's cap, if it changed, at the start of
  // the next animation frame, before anything is drawn at it, so the canvas is
  // reallocated and the arena re-baked between two frames, never in the middle
  // of the action, and never shown cleared (spec 6.10).
  function rebakePoint(D) {
    const cap = capOf(D.level);
    if (cap !== D.det.cap) { D.det.cap = cap; D.det.rebake = true; }
  }

  function route(m, at) {
    switch (m.op) {
      case 'pong':
        if (finite(m.c) && finite(m.now)) { sync.sample(m.c, m.now, at); lastPongAt = at; }
        return;
      case 'snap': snapIn(m, at); return;
      case 'idle': if (F) goneFor('idle'); return;
      case 'moved': if (F) goneFor('moved'); return;
      case 'resumeIn': restartNotice(m.ms, at); return;
      case 'full': host.toast(TEXT.full, true); return;
      case 'busy':
        if (m.why === 'recovering') restartNotice(null, at);
        else if (m.why === 'address') host.toast(TEXT.address, true);
        else if (m.why === 'input') report('wb busy input', new Error('the server refused a World Boss frame as bad input'));
        return;
      case 'left':
        // your own seat gone from the field (idle, moved, a resume that came
        // too late) closes the fight; anyone else's is the reducer's
        if (F && (m.h === F.f.you.h || (m.h === null && m.why === 'gone'))) { goneFor(typeof m.why === 'string' ? m.why : 'left'); return; }
        break;
      default: break;
    }
    if (F) fightFrame(m, at);
  }

  // ---- the cinema (task C15; wb-cinema.js) -------------------------------------------------------
  // D.cine is the cinema as wb-draw.js draws it and peek shows it: the beat at
  // server now (cinemaAt), the final blow's replay, the trip into the boss
  // framing and the way back, and the fizzles' puffs, every time in server ms.
  // skip holds your own taps (a tap skips the replay to the finale and the
  // finale to the score card); nobody else's view changes with them.
  function newCine() {
    return {
      kind: null, k: 0, t: 0, at: null, len: 0, card: false, carded: false, reduced: false,
      skip: { finaleAt: null, cardAt: null }, built: false, replay: null, rp: null, label: 'FINAL BLOW', labelFb: null, labelBl: null, labelN: 0,
      seg: null, trip: null, back: null, aim: null, puffs: [],
    };
  }
  const PUFF_MAX = 64;
  function puff(D, x, y, at) {
    if (!finite(x) || !finite(y)) return;
    const P = D.cine.puffs;
    P.push({ x, y, at });
    if (P.length > PUFF_MAX) P.splice(0, P.length - PUFF_MAX);
  }
  // the projectile k of shot id where the client flies it at server time s
  function puffAt(D, s, id, k) {
    for (const q of D.shells.at(s, { max: 256 })) if (q.id === id && q.k === k) { puff(D, q.x, q.y, s); return; }
  }
  const blockedOf = (f) => (f.endYou && Array.isArray(f.endYou.blocked) ? f.endYou.blocked : null);
  const endKind = (f) => { const e = f.end || f.boss.script.records.end; return e ? e.kind : null; };

  // The beat at sNow, the replay built once (the first replay frame) and played
  // on the replay's own clock, and the score card's hook called once.
  function cineStep(D, sNow, rd) {
    const f = D.f, ci = D.cine;
    const C = cinemaAt(f, sNow, rd, ci.skip);
    ci.kind = C.kind; ci.k = C.k; ci.t = C.t; ci.at = C.at; ci.len = C.len; ci.card = C.card; ci.reduced = rd;
    if (C.kind === 'replay' && !ci.built && f.end) {
      ci.built = true;
      try { ci.replay = buildReplay(f.end, f.world, simulateShot, shotState, host.KC, { fight: f, blocked: blockedOf(f) }); } catch (e) { ci.replay = null; report('wb replay', e); }
    }
    // the label follows your block list (endYou may come after the end frame); made again only when either changes
    const bl = blockedOf(f), fb = f.end && f.end.fb;
    if (ci.labelFb !== fb || ci.labelBl !== bl || (bl && ci.labelN !== bl.length)) {
      ci.labelFb = fb; ci.labelBl = bl; ci.labelN = bl ? bl.length : 0;
      ci.label = replayLabel(fb, bl);
    }
    ci.rp = C.kind === 'replay' && ci.replay && !rd ? replayAt(ci.replay, C.t, host.KC, C.len / 1000) : null;
    if (C.card && !ci.carded) {
      ci.carded = true;
      if (typeof cinema.card === 'function') { try { cinema.card(f); } catch (e) { report('wb card', e); } }
      else openCard(D, sNow);
    }
    return C;
  }

  // ---- the score card (task C16, wb-card.js) ---------------------------------------------------
  // Up when the cinema says it is due, over the boss's last framing, with the
  // end frames that have come (endYou may follow it; fightFrame hands it on).
  // Its one button leaves the fight, with no leave frame (the fight is over):
  // home, or back to a match held for you, which app.js's leaveFight resumes
  // from cc_resume; the button's words read the same record. A card that
  // cannot be built leaves at once rather than strand you in the cinema's
  // last frame with no way out.
  function heldMatch() {
    try { const r = JSON.parse(localStorage.getItem('cc_resume') || 'null'); return !!(r && r.code && r.token); } catch { return false; }
  }
  function openCard(D, sNow) {
    const f = D.f, e = f.end || f.boss.script.records.end;
    if (D.card || !e) return;
    try {
      D.card = showCard(host, {
        fight: f, end: f.end || { kind: e.kind, at: e.at, fb: null, card: null }, endYou: f.endYou, held: heldMatch(), serverNow: sNow,
        onDone: () => { if (F === D) leaveFight('card'); },
      });
    } catch (err) {
      D.card = null;
      report('wb card', err);
      setTimeout(() => { if (F === D) leaveFight('card'); }, 0);
    }
  }

  // The finale's or the escape's framing of the boss (C8's bossFraming with
  // the bottom reach, wb-cinema.js cineFraming) from its pose at the end, as a
  // world target; worked out once per view, size and end.
  function endFraming(D, kind) {
    const f = D.f, cam = D.cam, ci = D.cine, sc = f.boss.script, e = f.end || sc.records.end;
    if (!e || !finite(e.at) || !G.WB_GEOM || !G.WB_BOSSES || !G.WB_BOSSES[f.bossId]) return null;
    const key = kind + ' ' + cam.vw + 'x' + cam.vh + ' ' + e.at + ' ' + f.boss.size;
    if (ci.aim && ci.aim.key === key) return ci.aim.target;
    const F = G.WB_GEOM.fitFrame(cam.vw, cam.vh);
    const c = cineFraming({ B: G.WB_BOSSES[f.bossId], bossId: f.bossId, kind, pose: artPoseAt(sc, e.at), size: f.boss.size, F, vw: cam.vw, vh: cam.vh });
    const target = frameToWorld(c, cam.zb);
    ci.aim = { key, target, fits: c.fits };
    return target;
  }

  // The boss framing the camera takes for the beat ({target, trip}), or null.
  // The merge frames the module's own fusion (the approved frame, centred on
  // the boss at z_base); the replay follows the shell (the killcam's camera,
  // tightening to KC.zoom), or under reduced motion holds the finale's framing
  // behind the still card; the finale, the escape and the score card after
  // them frame the boss as C8's bossFraming does. A trip is given only on the
  // beat's first frame: bossTrip's (a pan within one view width, else a 0.3 s
  // crossfade), the replay's a crossfade (no pan keeps up with a shell), a cut
  // under reduced motion or for a player who joins in the middle of it.
  const REPLAY_LIFT = 0.08;   // the shell sits this part of the view below the centre, clear of the top bar's label
  function cineBoss(D, C, sNow, rd) {
    const f = D.f, cam = D.cam, ci = D.cine;
    const seg = C.card ? (endKind(f) === 'escape' ? 'escape' : 'finale') : C.kind === 'entrance' ? null : C.kind;
    if (!seg) return null;
    let target = null;
    if (seg === 'merge') target = { cx: BOSS_X, cy: WB_H / 2, z: cam.zb };
    else if (seg === 'replay' && ci.rp) { const z = cam.zb * ci.rp.cam.zoom; target = { cx: ci.rp.x, cy: ci.rp.y - (REPLAY_LIFT * cam.vh) / z, z }; }
    else target = endFraming(D, seg === 'escape' ? 'escape' : 'finale');
    if (!target) return null;
    let trip = null;
    if (seg !== ci.seg) {
      ci.seg = seg; ci.back = null;
      trip = D.first || rd ? { kind: 'cut', ms: 0 } : seg === 'replay' && ci.rp ? { kind: 'fade', ms: CAMK.FADE_MS } : bossTrip(cam, target, rd);
      ci.trip = { kind: trip.kind, ms: trip.ms, at: sNow, of: seg };
    }
    return { target, trip };
  }

  // ---- one animation frame ---------------------------------------------------------------------
  function frame(dt, now) {
    const D = F;
    if (!D) return;
    const c = finite(now) ? now : clientNow();
    const h = finite(dt) && dt > 0 ? dt : 0;
    const sNow = toServer(c);
    const f = D.f, cam = D.cam, view = host.view;
    // a level's canvas cap held back to this re-bake point (rebakePoint), before anything is drawn
    if (D.det.rebake) { D.det.rebake = false; host.setDprCap(D.det.cap); }
    // the view follows the canvas (a dock toggled, a rotation, the safe areas) on this frame
    if (view.cssW !== cam.vw || view.cssH !== cam.vh) { resizeCamera(cam, view.cssW, view.cssH); D.renderer.resize(view.cssW, view.cssH); }
    D.pred.step(c, h, f.me.alive !== false && !f.end, finite(f.me.stun) ? f.me.stun : 0);
    let R = null;
    try { R = reach(f.bossId, b01(f.boss.phase), f.boss.size, f.boss.mega); } catch { R = null; }
    const rd = !host.motionOk();
    const C = cineStep(D, sNow, rd);
    if (D.card) D.card.tick(sNow);
    // After the merge the fight is framed at the mega form's approved zoom
    // (wb-cinema.js megaZoom x z_base; framing keeps it above Z_FIGHT_MIN).
    const b = f.boss, megaOn = b.megaAt !== null && finite(b.megaAt) && sNow >= b.megaAt;
    const z = typeof cinema.zoom === 'function' ? cinema.zoom(cam.zb) : megaOn && G.WB_GEOM ? megaZoom(f.bossId, G.WB_GEOM.fitFrame(cam.vw, cam.vh).fh) * cam.zb : undefined;
    const target = framing({ tankX: D.pred.x, side: f.you.side, reach: R, viewW: cam.vw, viewH: cam.vh, z });
    let boss = typeof cinema.boss === 'function' ? cinema.boss(sNow) : cineBoss(D, C, sNow, rd);
    // A player who joins in a boss framing (the merge, the replay, the
    // finale) meets it at once: the trip there is a cut, not a pan from
    // wherever the new camera happened to start.
    if (boss && D.first) boss = { target: boss.target, trip: { kind: 'cut', ms: 0 } };
    D.first = false;
    const had = !!cam.boss, from = { cx: cam.cx, z: cam.z, vw: cam.vw };
    stepCamera(cam, {
      target, reduced: rd, follow: D.shells.ownBox(sNow),
      followStep: G.CameraFollow && typeof G.CameraFollow.followStep === 'function' ? G.CameraFollow.followStep : null,
      boss, tankMoved: D.pred.drove, reframe: D.reframe,
    }, h);
    D.reframe = null;
    // back from the boss (after the merge): the way stepCamera came back, a
    // 0.9 s pan within one view width, else a cut that wb-draw.js crossfades
    if (had && !cam.boss) {
      const bk = bossTrip(from, cam.frame, rd, true);
      D.cine.back = { kind: bk.kind, ms: bk.ms, at: sNow, of: D.cine.seg };
      D.cine.seg = null;
    }
    showFire(c, sNow);
    const yx = D.pred.x + D.pred.disp, gy = surfaceY(f.world, yx);
    D.hud.update({ f, fuel: D.pred.fuelAtNow(c), you: finite(gy) ? toScreen(cam, null, yx, gy - TANK_R * 0.6) : null, cine: C.card ? 'card' : C.kind }, sNow);
    D.hud.notice(D.notice ? 'restart' : null, { text: D.notice, secs: D.resumeAt === null ? null : Math.max(0, (D.resumeAt - c) / 1000) });
    const d0 = clientNow();
    D.renderer.draw(sNow, h);
    const drawMs = clientNow() - d0;
    D.drawnAt = sNow;
    judge(D, c, drawMs);
  }

  // ---- back from the background -----------------------------------------------------------------
  // rAF stopped while the page was hidden and the frames went on arriving
  // (handle applied them, nothing was drawn); the first frame back draws at
  // server now. The socket may have died under a suspended app with its
  // readyState still open, so a ping goes at once, and no pong within 2 s
  // closes it: connect() then resumes the fight (wb resume).
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || !F) return;
    // the time away was a pause, not a frame rate: the meter's 3 s start again
    // from the first frame back, with no interval across the gap
    F.det.meter.reset(); F.det.lastAt = null; F.det.askAt = -Infinity;
    const sent = clientNow();
    ping();
    clearTimeout(backTimer);
    backTimer = setTimeout(() => {
      backTimer = null;
      if (F && lastPongAt < sent && typeof host.reconnect === 'function') host.reconnect();
    }, PONG_WAIT_MS);
  });

  const ctl = {
    active() { return !!F; },
    handle(m, at) {
      if (!m || m.type !== 'wb' || typeof m.op !== 'string') return;
      const t = finite(at) ? at : clientNow();
      try {
        // the clock is never held back behind a loading snap
        if (waiting && m.op !== 'pong') { waiting.push([m, t]); return; }
        route(m, t);
      } catch (e) { report('wb frame ' + m.op, e); }
    },
    frame(dt, now) {
      try { frame(dt, now); } catch (e) { report('wb draw', e); }
    },
    gesture(kind, a) {
      const D = F;
      if (!D || !a) return;
      const c = clientNow();
      try {
        switch (kind) {
          case 'aim':
            if (finite(a.angle)) D.aim.angle = a.angle;
            if (finite(a.power)) D.aim.power = a.power;
            aimOut.a = tenths(D.aim.angle);
            aimLater();
            break;
          case 'pinch': {
            D.moved = true;
            const x = D.pred.x, g = surfaceY(D.f.world, x);
            pinch(D.cam, a.scale, x, finite(g) ? g - TANK_R : D.cam.cy);
            break;
          }
          case 'pan': D.moved = true; if (finite(a.dx) && a.dx !== 0) pan(D.cam, a.dx); break;
          // all fingers up: the view stays where you left it (wb-camera's
          // hold); your driving or the end of your next follow lets it go.
          // In the cinema a tap skips the replay to the finale and the
          // finale to the score card, for you alone; fingers lifted from a
          // pinch or a pan (one held when the end came) were not a tap.
          case 'up': {
            const moved = D.moved;
            D.moved = false;
            if (moved) break;
            const s = toServer(c), C = cinemaAt(D.f, s, !host.motionOk(), D.cine.skip);
            if (C.kind === 'replay') D.cine.skip.finaleAt = s;
            else if (C.kind === 'finale') D.cine.skip.cardAt = s;
            break;
          }
          case 'drive': {
            const d = a.d > 0 ? 1 : a.d < 0 ? -1 : 0;
            D.pred.drive(d, c);
            drive.want = d;
            flushDrive();
            break;
          }
          case 'weapon':
            if (D.weapons.some((w) => w.id === a.id)) D.weapon = a.id;
            break;
          default: break;
        }
      } catch (e) { report('wb gesture ' + kind, e); }
    },
    fire() {
      const D = F;
      if (!D) return false;
      try {
        const c = clientNow(), sNow = toServer(c);
        if (fireLook(c, sNow).disabled) return false;
        if (D.weapon !== 'cannon' && !(D.f.me.ammo[D.weapon] > 0)) return false;
        const a = (typeof host.dock.aim === 'function' && host.dock.aim()) || D.aim;
        const t = tenths(a.angle);
        host.send({ type: 'wb', op: 'fire', w: D.weapon, a: t, p: clamp(Math.round(a.power), 1, 100), f: D.facing });
        // the server keeps the shot's aim for the ticks (fight.js fire), so no aim frame repeats it
        aimOut.a = aimOut.sent = t;
        D.fireWait = c;
        showFire(c, sNow);
        return true;
      } catch (e) { report('wb fire', e); return false; }
    },
    // Leave asks first, and only while the fight lasts: after the end the
    // score card's button is the way out, and no leave frame is sent.
    leave() {
      if (!F || endKind(F.f)) return;
      host.screen.askLeave({ title: TEXT.leaveTitle, line: TEXT.leaveLine, yes: TEXT.leaveYes, no: TEXT.leaveNo }, () => {
        if (!F || endKind(F.f)) return;
        host.send({ type: 'wb', op: 'leave' });
        leaveFight('leave');
      });
    },
    // The day's art, ahead of a JOIN (task C17): wb-geom.js, the kit, the
    // arenas and the boss of that arena (or the one named).
    preload(arenaId, bossId) {
      const files = artFiles(arenaId, bossId);
      if (!files) return Promise.resolve(false);
      return Promise.all(files.map((x) => loadArt(host, x))).then(() => true, (e) => { report('wb art', e); return false; });
    },
    now() { return toServer(clientNow()); },
    sync,
    cinema,
    // Read-only view for the suites (wb_ui c13, c15): the open fight's parts and the cinema.
    peek() {
      if (!F) return null;
      const c = clientNow();
      const ci = F.cine, R = ci.replay;
      const cine = {
        kind: ci.kind, k: ci.k, t: ci.t, at: ci.at, len: ci.len, card: ci.card, carded: ci.carded, label: ci.label,
        skip: { ...ci.skip }, trip: ci.trip && { ...ci.trip }, back: ci.back && { ...ci.back }, seg: ci.seg, puffs: ci.puffs.map((p) => ({ ...p })),
        replay: R ? { impactIndex: R.impactIndex, startIndex: R.startIndex, label: R.label, h: R.h, w: R.w, at: R.at, impact: { ...R.impact }, n: R.samples.length } : null,
        rp: ci.rp && { index: ci.rp.index, scale: ci.rp.scale, mix: ci.rp.mix, phase: ci.rp.phase, x: ci.rp.x, y: ci.rp.y, zoom: ci.rp.cam.zoom },
        aim: ci.aim && { key: ci.aim.key, fits: ci.aim.fits, target: { ...ci.aim.target } },
      };
      return { f: F.f, cam: F.cam, shells: F.shells, pred: F.pred, fuel: F.pred.fuelAtNow(c), aim: { ...F.aim }, weapon: F.weapon, fire: F.fire, notice: F.notice, level: F.level, serverNow: toServer(c), drawnAt: F.drawnAt, cine };
    },
  };
  return ctl;
}
