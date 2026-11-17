// THE FIGHT'S CINEMA (Plan C task C15; spec 2.11, 6.3, 6.8, 6.9, 6.12).
//
// WHY THIS FILE EXISTS. Five moments of a World Boss fight are not the fight's
// own picture: the boss's 3 s entrance before the clock starts, the 6 s merge
// (the module's fusion), the final-blow replay, the 4 s Victory finale and the
// 3 s escape. Every player must see each of them at the same moment and in the
// same frame, so each is a pure function of the fight's frames and server time,
// never of a client clock or of when a frame happened to be drawn. This module
// is that function (cinemaAt), the replay of the final blow (buildReplay,
// replayAt), the mega fight's approved zoom (megaZoom) and the cinema's boss
// framing with the bottom reach ruling C10-N10 added (cineFraming). wb.js steps
// the camera from it and wb-draw.js draws it; neither works out a cinema's time
// for itself.
//
// The replay. The turn-based killcam (app.js startKillcam, stepKillcam,
// killcamScale) reads the live serial animation (S.anim, A.elapsed) and arms
// only while a shell is still in flight, so it is left unchanged. This adapter
// drives the killcam's look from the fight's own clock instead (spec 6.9): the
// final-blow shell is flown again from the end frame's fb (its inputs and its
// ends, exactly as the server flew it, the interceptor included), rewound to
// KC.lead points before its impact, and played on the replay's own clock with
// the same KC constants: the slow motion (the time scale falls from 1 to KC.min
// as the shell nears the impact, as killcamScale's run phase does), the hold
// over the detonation, the bars in over KC.in and out over KC.out, and the
// camera tightening to KC.zoom. Its camera follows the shell, wherever in the
// widened arena it flies.
//
// What it must never do: read a clock (every time comes in as server ms), read
// or write the page, draw anything, or change the Fight (it only reads it).
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { ENTRANCE_MS, MERGE_MS, FINALE_MS, ESCAPE_MS, PLAYBACK_HZ, WB_FX, WB_FW, WB_H, BOSSES } from './wb-const.js';
import { finaleStart, minionsAt } from './wb-state.js';
import { bossFraming, Z_MIN } from './wb-camera.js';
import { poseAt, weakSpotAt } from './boss-script.js';
import { HIT } from './hit-volumes.js';
import { wellsAt } from './shot-state.js';
import { groundY01 } from './arena-ground.js';

const finite = Number.isFinite;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// app.js's easeOut3, which the killcam's bars and time ramp use
const easeOut3 = (v) => 1 - Math.pow(1 - clamp01(v), 3);

// ---- When each cinema plays -----------------------------------------------------------
// The end: the end frame, or the end record a resume snap in the ending carried
// (wb-state.js endOf, which is not exported).
function endOf(f) {
  if (f.end) return f.end;
  const e = f.boss && f.boss.script && f.boss.script.records.end;
  return e && finite(e.at) ? { kind: e.kind, at: e.at, fb: null } : null;
}
const beat = (kind, at, len, now) => ({ kind, at, len, t: (now - at) / 1000, k: clamp01((now - at) / len), card: false });

// When the score card comes: 4 s after the finale starts (defeat) or 3 s after
// the end (escape), or at a tap that skipped the finale. skip is the taps':
// {finaleAt, cardAt} in server ms, either one absent. null before the end.
export function cardAt(f, reduced, skip = null) {
  const e = endOf(f);
  if (!e) return null;
  if (skip && finite(skip.cardAt)) return skip.cardAt;
  if (e.kind !== 'defeat') return e.at + ESCAPE_MS;
  const fs = finaleStart(f, reduced);
  return (skip && finite(skip.finaleAt) ? Math.min(fs, skip.finaleAt) : fs) + FINALE_MS;
}

// The cinema at serverNow: {kind, k, t, at, len, card}. kind is 'entrance'
// (the 3 s before the clock starts: the snap's startAt is the clock's start,
// the entrance plays in the opening that leads to it), 'merge' [megaAt,
// + 6 s), 'replay' [end.at, finaleStart), 'finale' [finaleStart, + 4 s),
// 'escape' [end.at, + 3 s) or null; t is the seconds since it began, k its
// part done (0-1), at its start (server ms), len its length (ms). card is true
// from the score card's time on (kind null then). skip: the taps, as cardAt
// takes them (a tap in the replay starts the finale, one in the finale brings
// the card).
export function cinemaAt(f, serverNow, reduced, skip = null) {
  const none = { kind: null, k: 0, t: 0, at: null, len: 0, card: false };
  if (!f || !f.boss || !finite(serverNow)) return none;
  const e = endOf(f);
  if (e && serverNow >= e.at) {
    const to = cardAt(f, reduced, skip);
    if (e.kind === 'defeat') {
      const fs0 = finaleStart(f, reduced);
      const fs = skip && finite(skip.finaleAt) ? Math.min(fs0, skip.finaleAt) : fs0;
      if (serverNow < fs) return beat('replay', e.at, fs0 - e.at, serverNow);
      if (serverNow < to) return beat('finale', fs, FINALE_MS, serverNow);
    } else if (serverNow < to) return beat('escape', e.at, ESCAPE_MS, serverNow);
    return { kind: null, k: 1, t: (serverNow - to) / 1000, at: to, len: 0, card: true };
  }
  const b = f.boss;
  if (b.megaAt !== null && finite(b.megaAt) && serverNow >= b.megaAt && serverNow < b.megaAt + MERGE_MS) return beat('merge', b.megaAt, MERGE_MS, serverNow);
  const st = f.clock && f.clock.startAt;
  if (finite(st) && serverNow >= st - ENTRANCE_MS && serverNow < st) return beat('entrance', st - ENTRANCE_MS, ENTRANCE_MS, serverNow);
  return none;
}

// ---- The final-blow replay (spec 6.9) ------------------------------------------------------
// The replay's label: FINAL BLOW and the name the server shows, or Blocked
// player when you have blocked its firer (endYou.blocked holds the handle).
export function replayLabel(fb, blocked) {
  if (!fb) return 'FINAL BLOW';
  if (Array.isArray(blocked) && blocked.includes(fb.h)) return 'FINAL BLOW · Blocked player';
  return typeof fb.name === 'string' && fb.name ? 'FINAL BLOW · ' + fb.name : 'FINAL BLOW';
}

// An end as the frames give it, [endX, endY, endIndex, end], or a reend's
// [k, endX, endY, endIndex, end]: {x, y, i, end}, or null.
function endPt(e) {
  if (!Array.isArray(e)) return null;
  const q = e.length >= 5 ? e.slice(1) : e;
  return finite(q[0]) && finite(q[1]) && Number.isInteger(q[2]) && q[2] >= 0 ? { x: q[0], y: q[1], i: q[2], end: q[3] } : null;
}

// The final blow's replay: the shell of end.fb flown again over the arena's
// ground as it stands (sim: game-core's simulateShot; shotState: shot-state.js's,
// with the boss script, the minions and the wells as wb-shells.js flies a
// shell), cut at the server's own end and put on the server's own end point
// there. Which projectile: the one whose arrival (t0 + (its start offset + its
// end index) / 115 s) is the latest at or before the end (the blow took the
// last health when it arrived; a fire or gas that took it was lit by an earlier
// arrival), a burst before any other end at the same moment. x: {fight,
// blocked}: the Fight, and endYou.blocked for the label.
//   {samples: [[x, y]], impactIndex, startIndex, label, h, w, offset, t0, impact: {x, y, end}, at}
// samples are the projectile's own points from its start (point i is drawn at
// t0 + (offset + i) / 115 s); impactIndex its last, where it detonated;
// startIndex KC.lead points before it (or its start). null when the end has no
// final blow (an escape) or its shell cannot be flown.
export function buildReplay(end, world, sim, shotState, KC, x = {}) {
  const fb = end && end.fb;
  const m = fb && fb.shot;
  const fight = x.fight;
  if (!m || !fight || !world || typeof sim !== 'function' || typeof shotState !== 'function') return null;
  if (typeof m.w !== 'string' || !finite(m.a) || !finite(m.p) || !(m.f === 1 || m.f === -1) || !finite(m.x) || !finite(m.y) || !finite(m.t0)) return null;
  const ends = (Array.isArray(fb.ends) ? fb.ends : []).map(endPt);
  if (!ends.some(Boolean)) return null;
  const sc = fight.boss.script;
  const st = shotState({
    arenaId: world.arenaId, terrain: world.h.slice(), guard: world.guard,
    script: { bossId: fight.bossId, s: sc, poseAt, weakSpotAt, HIT },
    minions: (t) => minionsAt(fight, t), firer: { x: m.x, y: m.y, facing: m.f }, t0: m.t0,
    wells: wellsAt(sc.records.attacks, m.t0),
  });
  const res = sim(st, { by: 0, weapon: m.w, angle: m.a / 10, power: m.p, dir: m.f });
  const flights = res && Array.isArray(res.projectiles) ? res.projectiles : [];
  const at = finite(end.at) ? end.at : Infinity;
  let best = -1, bestT = -Infinity;
  for (let k = 0; k < ends.length; k++) {
    const e = ends[k], q = flights[k];
    if (!e || !q || !Array.isArray(q.path) || !q.path.length) continue;
    const arr = m.t0 + (((q.delay || 0) + e.i) * 1000) / PLAYBACK_HZ;
    const ok = arr <= at + 1;
    const score = ok ? arr : -1e15 - arr;
    if (best < 0 || score > bestT || (score === bestT && e.end === 'burst' && ends[best].end !== 'burst')) { best = k; bestT = score; }
  }
  if (best < 0) return null;
  const e = ends[best], q = flights[best];
  const samples = q.path.slice(0, Math.min(e.i, q.path.length - 1) + 1).map((p) => [p[0], p[1]]);
  while (samples.length < e.i + 1) samples.push([e.x, e.y]);
  samples[e.i] = [e.x, e.y];
  const lead = Number.isInteger(KC && KC.lead) && KC.lead > 0 ? KC.lead : 46;
  return {
    samples, impactIndex: e.i, startIndex: Math.max(0, e.i - lead), label: replayLabel(fb, x.blocked),
    h: fb.h, w: m.w, offset: q.delay || 0, t0: m.t0, impact: { x: e.x, y: e.y, end: e.end },
    at: m.t0 + (((q.delay || 0) + e.i) * 1000) / PLAYBACK_HZ,
  };
}

// The replay at realElapsed seconds since it began, on its own clock, for a
// replay lasting total seconds (REPLAY_MS): {index, scale, mix, phase, x, y,
// cam: {x, y, zoom}}. index is the shell's point (a fraction), scale the
// battlefield's time scale, mix how far in the killcam's look is (0-1), x, y
// the shell's world point and cam where the camera centres on it and how far
// it has tightened (a multiple of z_base). The run phase is killcamScale's,
// solved: the shell moves 115 points a second times the scale, and the scale
// is KC.min + (1 - KC.min) u^2 for the part u of the lead still to go, so
// u(t) = tan(atan(a) - b t) / a with a = sqrt((1 - min) / min) and
// b = (115 / lead) sqrt(min (1 - min)), and the run lasts atan(a) / b (1.31 s
// over the 46 points). Then the hold over the detonation at KC.min, as long as
// the replay leaves after the run and the bars' KC.out (KC.hold at most), and
// the way out, the time ramping back to 1 as the bars retract.
export function replayAt(R, realElapsed, KC, total = 3) {
  const m = KC.min, L = Math.max(1, R.impactIndex - R.startIndex);
  const a = Math.sqrt((1 - m) / m), b = (PLAYBACK_HZ / L) * Math.sqrt(m * (1 - m)), run = Math.atan(a) / b;
  const out = KC.out, hold = Math.max(0, Math.min(KC.hold, total - run - out));
  const t = finite(realElapsed) && realElapsed > 0 ? realElapsed : 0;
  let index, scale, mix, phase;
  if (t < run) {
    const u = Math.min(1, Math.max(0, Math.tan(Math.atan(a) - b * t) / a));
    index = R.impactIndex - u * L; scale = m + (1 - m) * u * u; mix = easeOut3(t / KC.in); phase = 'run';
  } else if (t < run + hold) {
    index = R.impactIndex; scale = m; mix = 1; phase = 'hold';
  } else {
    const p = clamp01((t - run - hold) / out);
    index = R.impactIndex; scale = m + (1 - m) * easeOut3(p); mix = 1 - easeOut3(p); phase = p >= 1 ? 'done' : 'out';
  }
  const S = R.samples, j = Math.min(S.length - 1, Math.max(0, Math.floor(index))), fr = index - j;
  const p0 = S[j], p1 = S[Math.min(S.length - 1, j + 1)];
  const x = p0[0] + (p1[0] - p0[0]) * fr, y = p0[1] + (p1[1] - p0[1]) * fr;
  return { index, scale, mix, phase, run, hold, x, y, cam: { x, y, zoom: 1 + (KC.zoom - 1) * mix } };
}

// ---- The mega fight's zoom (spec 6.3; the hand-off's wb-cam-data.json megaZoom) -------------
// After the merge the fight's framing zooms out to the mega form's approved
// zoom, a multiple of z_base. The hand-off measured it at the two approved
// frames (the fitted frame 518.095 x 238.3, the dock open, and 874 x 402); a
// frame between is interpolated by its height, one outside takes the nearer.
// test/wb_render.mjs (c15) holds these equal to the frozen JSON. The fight's
// own floor (wb-camera.js Z_FIGHT_MIN, ruling P2-2) still applies to the
// framing: a zoom below it stops there.
export const MEGA_ZOOM = Object.freeze({
  cratermaw: Object.freeze([0.5894, 0.5972]),
  scorpion: Object.freeze([0.8232, 0.8232]),
  hydra: Object.freeze([0.942, 0.9493]),
  stormwing: Object.freeze([0.404, 0.3909]),
  warden: Object.freeze([0.636, 0.6497]),
});
export const MEGA_ZOOM_FH = Object.freeze([238.3, 402]);
export function megaZoom(bossId, fh) {
  const z = MEGA_ZOOM[bossId];
  if (!z) return 1;
  const k = clamp01((fh - MEGA_ZOOM_FH[0]) / (MEGA_ZOOM_FH[1] - MEGA_ZOOM_FH[0]));
  return Math.max(Z_MIN, z[0] + (z[1] - z[0]) * (finite(k) ? k : 1));
}

// ---- The cinema's boss framing, with the bottom reach (ruling C10-N10) -----------------------
// No part of the boss may be cut in a cinema. bossFraming (wb-camera.js, the
// approved rule) keeps the ground to 0.80 of the frame, and the approved
// animBounds have no reach below the ground point, so in some finales and
// escapes a near-side arm or tail passed the view's bottom. CINE_BOTTOM is how
// far each boss reaches below its start pose's ground point, its body or its
// effects (ruling C10-N10), whichever goes lower, in tank heights rounded up to
// a hundredth, per renderer and form ('<kind> <S|M|L|mega>'), measured over a
// full sweep (task C15): the finale and the escape from every fight pose the
// hit-volume samples hold (tools/worldboss/hitshapes.mjs, every one), the
// entrance from each size's opening pose, every frame of the windows
// animBounds covers, at the approved frame (the reach in tank heights is the
// same at every view). The framing's bottom is moved down to the lower of 0.80
// and that reach, and bossFraming eases out as far as it needs.
export const CINE_BOTTOM = Object.freeze({
  cratermaw: Object.freeze({
    'entrance S': 1.06, 'entrance M': 1.22, 'entrance L': 1.37,
    'finale S': 1.77, 'finale M': 2.48, 'finale L': 2.71, 'finale mega': 9.36,
    'escape S': 1.77, 'escape M': 2.48, 'escape L': 2.71, 'escape mega': 3.27,
  }),
  scorpion: Object.freeze({
    'entrance S': 2.00, 'entrance M': 2.44, 'entrance L': 2.97,
    'finale S': 6.01, 'finale M': 6.04, 'finale L': 6.64, 'finale mega': 5.33,
    'escape S': 5.98, 'escape M': 6.04, 'escape L': 6.64, 'escape mega': 1.38,
  }),
  hydra: Object.freeze({
    'entrance S': 0.48, 'entrance M': 0.54, 'entrance L': 0.60,
    'finale S': 2.06, 'finale M': 2.38, 'finale L': 2.87, 'finale mega': 1.82,
    'escape S': 0.45, 'escape M': 0.51, 'escape L': 0.57, 'escape mega': 0.60,
  }),
  stormwing: Object.freeze({
    'entrance S': 0.24, 'entrance M': 0.27, 'entrance L': 0.30,
    'finale S': 3.13, 'finale M': 3.63, 'finale L': 4.35, 'finale mega': 12.00,
    'escape S': 0.67, 'escape M': 0.73, 'escape L': 0.80, 'escape mega': 1.27,
  }),
  warden: Object.freeze({
    'entrance S': 5.47, 'entrance M': 6.28, 'entrance L': 7.09,
    'finale S': 1.74, 'finale M': 2.09, 'finale L': 2.33, 'finale mega': 3.50,
    'escape S': 0.72, 'escape M': 0.84, 'escape L': 0.94, 'escape mega': 1.23,
  }),
});
// The top's counterpart (task C15): once the bottom reach makes bossFraming
// ease out, only its 4% pad is left above animBounds' top, and in some cells
// the body rises past that top (the Warden's entrance by up to 0.78 tank
// heights). CINE_TOP is the body's highest point above the ground point, over
// the same sweep, for the cells where it passes animBounds' top (rounded up to
// a hundredth); the framing takes the higher of the two.
export const CINE_TOP = Object.freeze({
  scorpion: Object.freeze({
    'finale S': 4.69, 'finale M': 5.50, 'finale L': 6.12, 'finale mega': 11.10,
  }),
  hydra: Object.freeze({
    'entrance S': 6.09, 'entrance M': 6.99, 'entrance L': 7.90,
    'finale mega': 8.86,
    'escape mega': 11.41,
  }),
  stormwing: Object.freeze({
    'finale S': 9.86, 'finale M': 10.72, 'finale L': 11.61, 'finale mega': 18.77,
    'escape S': 12.75, 'escape M': 13.19, 'escape L': 13.62,
  }),
  warden: Object.freeze({
    'entrance S': 5.98, 'entrance M': 6.88, 'entrance L': 7.78,
    'finale S': 8.72, 'finale M': 9.84, 'finale L': 10.83, 'finale mega': 14.49,
    'escape S': 10.18, 'escape M': 11.39, 'escape L': 12.73, 'escape mega': 15.28,
  }),
});

// The cinema's framing of the boss for kind ('entrance' | 'finale' |
// 'escape') from art pose a (the module-shaped pose: the landing pose for an
// entrance, the pose at the end for the others) at size: bossFraming's {x, y,
// z, fits} in the approved frame's fractions (z relative to z_base). B is the
// boss's art (WB_BOSSES[bossId]); F the view's fitted frame (WB_GEOM.fitFrame:
// fw, fh, U); vw x vh the view. The anchor is the pose's ground point: x01 and
// groundY01, or, for a pose that has none (the Scorpion's, ledger), the
// module's own groundPoint.
export function cineFraming({ B, bossId, kind, pose: a, size, F, vw, vh }) {
  const arenaId = BOSSES[bossId] ? BOSSES[bossId].arena : null;
  const P = { x: (x01) => x01 * F.fw, y: (y01) => y01 * F.fh, u: F.U, ground: (x01) => groundY01(arenaId, x01) };
  let anchor;
  if (a.x01 !== undefined) anchor = { x01: a.x01, y01: a.groundY01 };
  else { const g = B.groundPoint({ game: true, pose: a, P }); anchor = { x01: g.x / F.fw, y01: g.y / F.fh }; }
  const form = a.mega ? 'mega' : size, cell = kind + ' ' + form;
  const reach = (CINE_BOTTOM[bossId] && CINE_BOTTOM[bossId][cell]) || 0;
  const bottom = Math.max(0.80, anchor.y01 + (reach * F.U) / F.fh);
  const b = B.animBounds(kind, size, !!a.mega), top = (CINE_TOP[bossId] && CINE_TOP[bossId][cell]) || 0;
  const bounds = top > b.top ? { top, l: b.l, r: b.r } : b;
  return bossFraming({ anchor, bounds, fw: F.fw, fh: F.fh, U: F.U, vw, vh, zBase: 1, bottom });
}
// That framing as a fight camera target: world {cx, cy, z} for z_base zb.
export const frameToWorld = (c, zb) => ({ cx: WB_FX + c.x * WB_FW, cy: c.y * WB_H, z: c.z * zb });
