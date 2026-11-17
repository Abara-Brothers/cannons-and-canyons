// World Boss shells: every shell in the arena, played back against server time
// (spec 6.7, 6.10, 6.13; Plan C, task C4).
//
// Why the client never decides a hit: up to 50 players fire into one arena,
// and the server alone settles every shell (spec 5.7, 11 "Desync"). It flies
// each shot the moment it is fired and sends the shot frame with every
// projectile's provisional end, and a reend frame whenever a record that
// moves the boss changes one; each projectile lands, digs and hurts only when
// its impact frame says it arrived. So the clients fly the server's paths and
// stop where the server says. The path is never sent: the client flies the
// shot itself, with game-core's own simulateShot and the state the server
// used (shot-state.js shotState: the ground as it was when the shot was
// fired, the boss script, its hit volumes, the minions, the arena's gravity,
// the Black Sun's wells), so the path it draws is the path the server tested,
// point for point. Where the client's flight and the server's could still
// part (a minion the 5 Hz ticks place a little off), the server's end wins:
// a projectile is drawn only up to the end the frames give it. And server
// time decides where each shell is: its point at index (now - t0) x 115 / s,
// the rate every client plays a normal shot at, so every screen shows the
// same shell in the same place at the same moment.
//
// On Low detail (6.10) other players' shells are not flown at all: each of
// their projectiles is drawn along its plain ballistic arc (game-core's own
// flight with the arena's gravity and the wells, over open sky, with no
// ground and no interceptor in the way), cut at the server's end, which
// saves the interceptor's work on a slow phone. A split shell's bomblets are
// drawn only from where the server opened it (see arcFlight). Your own
// shells are always flown in full: the follow camera and your own
// detonations ride on them.
//
// What this file must never do: decide that a shell hit anything, deal
// damage, or dig the world (wb-world.js digs only from impact frames); write
// to the world, the Fight, `S` or anything of app.js; read a clock (every
// time comes in as the caller's serverNow or from the frames), set a timer,
// draw a random number, or touch the page or the network.
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { PLAYBACK_HZ, WB_W, WB_H } from './wb-const.js';
import { gravityMul } from './arena-ground.js';
import { wellsAt, pointTime } from './shot-state.js';
import { poseAt, weakSpotAt } from './boss-script.js';
import { HIT } from './hit-volumes.js';
import { minionsAt } from './wb-state.js';
import { LEVELS } from './wb-detail.js';
import { simulateShot, WEAPON_BY_ID } from '../game-core.js';

// ---- Fixed rules ----------------------------------------------------------------------
// At most 64 shells drawn at once (6.7): your own always, the others newest
// first, the oldest left out.
const MAX_DRAWN = 64;
// A shell flies at most game-core's MAX_T, 26 s; a shot whose last impact
// frame never came (a projectile a re-test dropped) is let go 30 s after it
// was fired, as the Fight lets go of it (wb-state.js SHELL_KEPT_MS).
const SHELL_KEPT_MS = 30000;
// Trail lengths in path points, by the detail level's shells mode (6.10:
// full trails, short trails, plain arcs with none). PROPOSAL (plan C, C4):
// app.js trails a normal shell through its last 10 drawn positions, about
// 1/6 s at 60 fps, which is 19 points at 115 a second; a short trail is a
// third of that. Your own shells always draw the full trail.
const TRAIL = Object.freeze({ full: 19, short: 6, arcs: 0 });
// Server time is a float of milliseconds near 1.7e12, where a double steps in
// quarters of a microsecond (2^-12 ms), so a moment meant to fall on a point
// (t0 + i / 115 s) can come out about 3e-5 of a point either side of it.
// Within a thousandth of a point (under 9 microseconds) it is that point, so a
// shell asked at its own point's time is drawn exactly there.
const ON_POINT = 1e-3;
const finite = Number.isFinite;

// A shell's playback index at serverNow: points since t0, as a fraction.
function indexAt(t0, serverNow) {
  const v = ((serverNow - t0) * PLAYBACK_HZ) / 1000;
  const r = Math.round(v);
  return Math.abs(v - r) < ON_POINT ? r : v;
}

// The shot game-core flies for a shot frame {w, a (tenths of a degree), p, f}.
const shotOf = (m) => ({ by: 0, weapon: m.w, angle: m.a / 10, power: m.p, dir: m.f });
const aimOk = (m) => !!m && typeof m.w === 'string' && finite(m.a) && finite(m.p) && (m.f === 1 || m.f === -1) && finite(m.x) && finite(m.y);
const shotOk = (m) => aimOk(m) && m.id != null && finite(m.t0) && Array.isArray(m.ends);

// ---- Plain arcs (6.7, 6.10 Low) ---------------------------------------------------------
// Open sky: a world-wide column of ground far below the world's floor, so a
// shell over it is never stopped by the ground; it flies until it leaves the
// world (game-core's own exits: below the world's height or past a side).
// Nothing ever writes to it: game-core digs only where a shell lands, and
// over open sky none does.
let OPEN = null;
const openSky = () => OPEN || (OPEN = new Int16Array(WB_W + 1).fill(32767));

// Every projectile of a shot flown over open sky, with the arena's gravity
// and the wells but no interceptor: its start offset (game-core's delay) and
// its path. Up to the end the server gives it, each sub-shot's path is the
// server's own (ground and the interceptor only ever stop a shell, they
// never bend it).
//
// Why a split needs `open`: game-core opens a split shell's bomblets where
// the shell stopped, and makes a different set at its apex than on a contact
// before it (game-core.js simulateShot, w.split). Open sky always reaches the
// apex, so its bomblets are wrong for a shell the server opened on the boss
// or the ground on its way up. `open` is the server's end of projectile 0,
// {endX, endY, endIndex, end}. Where the server burst (or lost) the shell on
// a point, the arc is told the same on that point, and game-core opens the
// server's own bomblets there, point for point. A bomblet is drawn only when
// the shell ended on the server's point number, at the server's point and in
// the server's way, so the bomblet starts on the point after it, where the
// server's does. Otherwise it has no path and is not drawn, but its impact
// and hazard still come. That covers a shell the server opened on the ground
// before its apex, which open sky cannot copy (the ground stops it between
// two points), and a shot with no end for its shell.
// An Air Strike's bombs, which need the beacon to land, are not drawn on Low
// either.
function arcFlight(m, gm, wells, open = null) {
  const W = WEAPON_BY_ID[m.w];
  const split = !!(W && W.split);
  const E0 = open ? open.endIndex : -1;
  const said = open && (open.end === 'burst' || open.end === 'vanish') ? open.end : null;
  const res = simulateShot({
    terrain: openSky(), guard: null, tanks: [{ x: m.x, y: m.y, scale: 1, facing: m.f, alive: false }],
    gravityMul: gm, wells: wells || [], bounds: { w: WB_W, h: WB_H },
    // Only a split's shell is ever told. With an interceptor game-core also
    // writes each projectile's end, read below.
    intercept: split ? (x, y, i, p) => (p === 0 && i === E0 ? said : null) : undefined,
  }, shotOf(m));
  const out = res.projectiles.map((q) => ({ offset: q.delay || 0, path: q.path, det: null, contact: null, simEnd: null }));
  if (split) {
    const q0 = res.projectiles[0], at = q0.path[q0.path.length - 1];
    const same = !!open && at[0] === open.endX && at[1] === open.endY && q0.end === open.end;
    for (let k = 1; k < out.length; k++) {
      if (same && out[k].offset === E0 + 1) continue;
      out[k].offset = null;
      out[k].path = null;
    }
  }
  return out;
}
// The server's end of a shot's projectile 0, from a shot frame's
// [endX, endY, endIndex, end], or null when the frame has none for it.
const openOf = (e) => (Array.isArray(e) && Number.isInteger(e[2]) && e[2] >= 0 ? { endX: e[0], endY: e[1], endIndex: e[2], end: e[3] } : null);

// The plain arc of a shot's first projectile, points 0 to endIndex: game-core's
// flight step with the arena's gravity (gravityMul, the Lunar Rim's 0.42)
// and the Black Sun's wells, no ground, no interceptor.
export function arcPath(shot, gm, wells, endIndex) {
  if (!aimOk(shot)) throw new TypeError('wb-shells arcPath: shot is a shot frame {w, a, p, f, x, y}');
  if (!finite(gm) || !(Number.isInteger(endIndex) && endIndex >= 0)) throw new TypeError(`wb-shells arcPath: gravityMul is a number and endIndex a whole number, not ${String(gm)} and ${String(endIndex)}`);
  return arcFlight(shot, gm, wells)[0].path.slice(0, endIndex + 1);
}

// ---- Player hazards (5.12) ---------------------------------------------------------------
// The hazard a weapon's detonation leaves (the spec the server lights:
// fight.js light), and which of its projectiles leave it: a split weapon's
// bomblets (never the shell that opened), no Air Strike bomb, and every
// other weapon's own shells. That is the rule game-core's simulateShot
// writes into each detonation's hz, read here for a shot that was not flown
// (Low), so a fire still burns on every screen where the server lit it.
function hazardSpec(w) {
  const W = WEAPON_BY_ID[w];
  return W ? W.hazard || (W.split && W.split.hazard) || null : null;
}
function hazardByRole(w, k) {
  const W = WEAPON_BY_ID[w];
  if (!W) return null;
  if (W.split) return k >= 1 && W.split.hazard ? W.split.hazard.type : null;
  if (W.airstrike) return null;
  return W.hazard ? W.hazard.type : null;
}

// ---- The shells ----------------------------------------------------------------------------
// Shells = {onShot, onReend, onImpact, at, ownBox, setDetail, inFlight, clear}.
//   world      the fight's World (wb-world.js): the ground shells are flown over
//   fight      the Fight (wb-state.js): its boss script, minions, attack
//              records and lastT (the latest server time the frames showed)
//   sim        game-core's simulateShot, the flight the server runs
//   shotState  shot-state.js shotState, the state it runs it with
//   youH       your handle: your own shells are always flown and drawn
//   onFault    optional (err, frame): told when a flight throws (a fault in
//              the boss script or the hit volumes for some pose); that shell
//              is then drawn along its plain arc, cut at the server's ends,
//              so one bad pose cannot stop a fight on a player's screen.
//
// A shot is {id, h, w, mine, frame, t0, gen, flown, ground, wells, seq, proj},
// each projectile k {offset, path, det, contact, simEnd, endIndex, endX,
// endY, end, impacted, dropped}: its start offset, path, detonation and what
// the interceptor stopped it on in the client's own flight (offset and path
// null when the client's flight lacks a projectile the server has, or when
// a plain-arc bomblet's shell did not open where the server's did), the
// server's end (endIndex null and dropped when the server's flight lacks one
// the client's has), and whether it has landed or been dropped by a re-test.
export function createShells({ world, fight, sim, shotState, youH, onFault = null } = {}) {
  if (!world || !world.h || !world.guard || typeof world.arenaId !== 'string') throw new TypeError('wb-shells createShells: world is the fight\'s World (wb-world.js createWorld)');
  if (!fight || !fight.boss || !fight.boss.script) throw new TypeError('wb-shells createShells: fight is the Fight (wb-state.js createFight)');
  if (typeof sim !== 'function' || typeof shotState !== 'function') throw new TypeError('wb-shells createShells: sim is game-core\'s simulateShot and shotState shot-state.js\'s shotState');
  if (typeof youH !== 'string') throw new TypeError('wb-shells createShells: youH is your handle');

  const shots = new Map();    // id -> shot, in the order the frames came
  let seq = 0;
  let newestOwn = null;       // your newest shot, kept after it lands, for the follow
  let mode = LEVELS[2].shells;
  // The ground as it is now, copied once per world generation and shared by
  // every shot fired over it: a re-test flies a shell again over the ground
  // it was fired over (fight.js groundAt), not over the craters dug since.
  let snap = null;
  function groundNow() {
    if (!snap || snap.gen !== world.gen || snap.n !== world.h.length) snap = { gen: world.gen, n: world.h.length, h: world.h.slice() };
    return snap.h;
  }

  // One flight of shot frame m over `ground`, exactly as the server flies it
  // (fight.js simulate): a scratch copy of the ground the flight may dig into,
  // the boss as the script poses it at each point's own time, the minions,
  // the wells. In a re-flight `old` is the shot's projectiles as they stand:
  // a point already shown (at or before the latest server time the frames
  // have shown) or of a projectile that has landed gets the answer it got
  // before, as the server's re-test keeps it, so a re-test changes only what
  // is still to come.
  function fly(m, ground, wells, old) {
    const contacts = [];
    let told = null;
    const st = shotState({
      arenaId: world.arenaId, terrain: ground.slice(), guard: world.guard,
      script: { bossId: fight.bossId, s: fight.boss.script, poseAt, weakSpotAt, HIT },
      minions: (t) => minionsAt(fight, t), firer: { x: m.x, y: m.y, facing: m.f }, t0: m.t0, wells,
      onContact: (p, i, c) => { told = c; },
    });
    const fresh = st.intercept;
    const shown = old ? fight.lastT : -Infinity;
    st.intercept = (x, y, i, p) => {
      const q = old && old[p];
      if (q && q.path && !q.dropped && (q.impacted || pointTime(m.t0, i) <= shown)) {
        const j = i - q.offset, last = q.path.length - 1;
        const pt = j >= 1 && j <= last ? q.path[j] : null;
        if (pt && pt[0] === x && pt[1] === y) {
          if (j < last) return null;
          if (q.contact) { contacts[p] = q.contact; return 'burst'; }
          if (q.simEnd === 'vanish') return 'vanish';
        }
      }
      told = null;
      const said = fresh(x, y, i, p);
      if (said === 'burst') contacts[p] = told;
      return said;
    };
    const res = sim(st, shotOf(m));
    return res.projectiles.map((q, k) => ({ offset: q.delay || 0, path: q.path, det: q.det || null, contact: contacts[k] || null, simEnd: q.end || null }));
  }
  function fault(e, m) {
    if (typeof onFault === 'function') onFault(e, m);
  }

  const blank = (s) => ({
    offset: s ? s.offset : null, path: s ? s.path : null, det: s ? s.det : null, contact: s ? s.contact : null, simEnd: s ? s.simEnd : null,
    endIndex: null, endX: null, endY: null, end: null, impacted: false, dropped: false,
  });
  function setEnd(P, endX, endY, endIndex, end) {
    P.endX = endX; P.endY = endY; P.endIndex = endIndex; P.end = end; P.dropped = false;
  }

  // Where projectile P is at playback index idx: {x, y, j, f} on its path
  // (point j, f of the way to point j + 1), or null while it is not shown:
  // before its start, past the server's end or the end of its own path,
  // landed, dropped, or with no path the client could fly.
  function place(P, idx) {
    if (P.impacted || P.dropped || P.endIndex === null || !P.path || !P.path.length) return null;
    const i = idx - P.offset;
    const last = Math.min(P.endIndex, P.path.length - 1);
    if (!(i >= 0) || i > last) return null;
    const j = Math.floor(i), f = i - j, a = P.path[j];
    if (f === 0) return { x: a[0], y: a[1], j, f };
    const b = P.path[j + 1];
    return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, j, f };
  }
  // Has projectile P finished at idx: landed, dropped, or past its last shown point.
  function finished(P, idx) {
    if (P.impacted || P.dropped) return true;
    if (!P.path || P.offset === null || P.endIndex === null) return false;   // waits for its impact
    return idx - P.offset > Math.min(P.endIndex, P.path.length - 1);
  }

  function prune(serverNow) {
    for (const [id, sh] of shots) if (sh.t0 < serverNow - SHELL_KEPT_MS) shots.delete(id);
  }

  return {
    // A shot frame {id, h, w, a, p, f, x, y, t0, gen, ends: [[endX, endY, endIndex, end]]}.
    // A frame it cannot read changes nothing; one with a known id replaces it.
    onShot(m) {
      if (!shotOk(m)) return;
      const mine = m.h === youH;
      const wells = wellsAt(fight.boss.script.records.attacks, m.t0);
      let flown = mine || mode !== 'arcs', ground = null, flight = null;
      if (flown) {
        ground = groundNow();
        try { flight = fly(m, ground, wells, null); } catch (e) { fault(e, m); }
      }
      if (!flight) { flown = false; ground = null; flight = arcFlight(m, gravityMul(world.arenaId), wells, openOf(m.ends[0])); }
      const proj = [];
      for (let k = 0; k < Math.max(flight.length, m.ends.length); k++) {
        const P = blank(flight[k]);
        const e = m.ends[k];
        if (Array.isArray(e) && Number.isInteger(e[2]) && e[2] >= 0) setEnd(P, e[0], e[1], e[2], e[3]);
        else P.dropped = true;
        proj.push(P);
      }
      const sh = { id: m.id, h: m.h, w: m.w, mine, frame: m, t0: m.t0, gen: finite(m.gen) ? m.gen : 0, flown, ground, wells, seq: ++seq, proj };
      shots.set(m.id, sh);
      if (mine && (!newestOwn || m.t0 >= newestOwn.t0)) newestOwn = sh;
    },

    // A reend frame {id, gen, ends: [[k, endX, endY, endIndex, end]]}. Only a
    // newer generation than the shot's own is read (the shot was flown or
    // re-flown at that one already): the shot is flown again against the
    // boss script as it now stands, over its own fire-time ground, and each
    // named projectile's end moves to the new one. A projectile that has
    // landed is final. One the new flight no longer has, and the frame does
    // not name, is dropped (its parent no longer opens), with no impact to
    // come; one it has again comes back only when the frame names it.
    onReend(m) {
      if (!m || m.id == null || !Array.isArray(m.ends)) return;
      const sh = shots.get(m.id);
      if (!sh || !(finite(m.gen) && m.gen > sh.gen)) return;
      sh.gen = m.gen;
      const named = new Map();
      for (const e of m.ends) if (Array.isArray(e) && Number.isInteger(e[0]) && e[0] >= 0 && Number.isInteger(e[3]) && e[3] >= 0) named.set(e[0], e);
      let next = null;
      if (sh.flown) {
        try { next = fly(sh.frame, sh.ground, sh.wells, sh.proj); } catch (e) { fault(e, m); }
      } else if (WEAPON_BY_ID[sh.w] && WEAPON_BY_ID[sh.w].split) {
        // A split drawn as plain arcs: its bomblets follow from where its
        // shell now ends (a landed shell's end is final), so the arcs are
        // built again from that end, and its bomblets re-checked against it.
        const P0 = sh.proj[0], e0 = named.get(0);
        const open = e0 && !P0.impacted ? openOf([e0[1], e0[2], e0[3], e0[4]]) : openOf([P0.endX, P0.endY, P0.endIndex, P0.end]);
        next = arcFlight(sh.frame, gravityMul(world.arenaId), sh.wells, open);
      }
      let n = sh.proj.length;
      if (next) n = Math.max(n, next.length);
      for (const k of named.keys()) n = Math.max(n, k + 1);
      for (let k = 0; k < n; k++) {
        let P = sh.proj[k];
        if (!P) { P = blank(null); P.dropped = true; sh.proj[k] = P; }
        if (P.impacted) continue;
        if (next) {
          const s = next[k];
          if (s) {
            P.offset = s.offset; P.path = s.path; P.det = s.det; P.contact = s.contact; P.simEnd = s.simEnd;
          } else if (!named.has(k)) {
            P.dropped = true;
          } else {
            P.offset = null; P.path = null; P.det = null; P.contact = null; P.simEnd = null;
          }
        }
        const e = named.get(k);
        if (e) setEnd(P, e[1], e[2], e[3], e[4]);
      }
    },

    // An impact frame {id, k, crater, burst, fz?, ...}: projectile k has landed.
    // Answers {done, hz}: done when the shot has nothing left to land (it is
    // then forgotten), and hz = {type, x, r, ms} when this projectile's
    // detonation leaves its weapon's fire or gas, where the server lit it
    // (the impact's own point), or null: a fizzle (fz), a projectile that
    // made no blast, or a weapon with no hazard.
    onImpact(m) {
      if (!m || m.id == null) return { done: true, hz: null };
      const sh = shots.get(m.id);
      if (!sh) return { done: true, hz: null };
      const k = Number.isInteger(m.k) && m.k >= 0 ? m.k : -1;
      const P = k >= 0 ? sh.proj[k] : null;
      let hz = null;
      const pt = Array.isArray(m.crater) ? m.crater : Array.isArray(m.burst) ? m.burst : null;
      if (!m.fz && pt && finite(pt[0]) && k >= 0) {
        // The client's own flight says whether this detonation left one;
        // a shot that was not flown, or a projectile only the server's
        // flight has, goes by its weapon's rule.
        const type = sh.flown && P && P.path ? (P.det && P.det.hz) || null : hazardByRole(sh.w, k);
        const spec = type ? hazardSpec(sh.w) : null;
        if (spec) hz = { type: spec.type, x: pt[0], r: spec.r, ms: spec.ms };
      }
      if (P) P.impacted = true;
      const done = sh.proj.every((q) => q.impacted || q.dropped);
      if (done) shots.delete(sh.id);
      return { done, hz };
    },

    // The shells to draw at serverNow: [{id, k, x, y, trail, mine, w}], your
    // own first, then the others newest first, at most `max` in all (your
    // own are always there). trail is the path's last points up to where the
    // shell is now, oldest first and ending on it ([] for none); w is the
    // weapon. Shots fired more than 30 s ago are let go here.
    at(serverNow, { max = MAX_DRAWN } = {}) {
      prune(serverNow);
      const own = [], others = [];
      for (const sh of shots.values()) {
        const idx = indexAt(sh.t0, serverNow);
        const n = sh.mine ? TRAIL.full : TRAIL[mode];
        for (let k = 0; k < sh.proj.length; k++) {
          const P = sh.proj[k];
          const q = place(P, idx);
          if (!q) continue;
          const trail = [];
          if (n > 0) {
            for (let j = Math.max(0, q.j - n + 1); j <= q.j; j++) trail.push(P.path[j]);
            if (q.f > 0) trail.push([q.x, q.y]);
          }
          const s = { id: sh.id, k, x: q.x, y: q.y, trail, mine: sh.mine, w: sh.w };
          if (sh.mine) own.push(s); else others.push({ s, t0: sh.t0, seq: sh.seq });
        }
      }
      others.sort((a, b) => b.t0 - a.t0 || b.seq - a.seq || a.s.k - b.s.k);
      const room = Math.max(0, max - own.length);
      for (let i = 0; i < others.length && i < room; i++) own.push(others[i].s);
      return own;
    },

    // What the follow camera watches (camera-follow.js FollowInput) for your
    // newest shot: {shot (its id), box, done, end}, or null before your first.
    // box is the world box round its live projectiles with their mean
    // velocity in world units per real second, or null when none is in the
    // air; done once every projectile has finished; end, once done, the end
    // of the one that finishes last in playback time (the later on a tie),
    // where the server ended it. As app.js followWatch answers for a normal shot.
    ownBox(serverNow) {
      const sh = newestOwn;
      if (!sh) return null;
      const idx = indexAt(sh.t0, serverNow);
      let box = null, live = 0, vx = 0, vy = 0, done = true, last = -Infinity, endP = null;
      for (const P of sh.proj) {
        if (P.dropped) continue;
        if (!finished(P, idx)) done = false;
        const at = (P.offset || 0) + P.endIndex;
        if (at >= last) { last = at; endP = P; }
        const q = place(P, idx);
        if (!q) continue;
        if (box) { box.x0 = Math.min(box.x0, q.x); box.y0 = Math.min(box.y0, q.y); box.x1 = Math.max(box.x1, q.x); box.y1 = Math.max(box.y1, q.y); }
        else box = { x0: q.x, y0: q.y, x1: q.x, y1: q.y, vx: 0, vy: 0 };
        // A one-point path has no segment, so it adds no speed to the mean.
        if (P.path.length > 1) {
          const j = Math.min(q.j, P.path.length - 2);
          vx += (P.path[j + 1][0] - P.path[j][0]) * PLAYBACK_HZ;
          vy += (P.path[j + 1][1] - P.path[j][1]) * PLAYBACK_HZ;
        }
        live++;
      }
      if (box) { box.vx = vx / live; box.vy = vy / live; }
      const end = done && endP ? { x: endP.endX, y: endP.endY } : null;
      return { shot: sh.id, box, done, end };
    },

    // The detail level (wb-detail.js LEVELS: 2 High, 1 Medium, 0 Low): the
    // others' trails from now on, and, on Low, their shells fired from now
    // on drawn as plain arcs.
    setDetail(level) {
      const L = LEVELS[level];
      if (!L) throw new RangeError(`wb-shells setDetail: level is 0, 1 or 2, not ${String(level)}`);
      mode = L.shells;
    },

    // How many shots still have a projectile to land.
    inFlight() { return shots.size; },

    // Forget every shell (leaving the fight, or before a snap's shells).
    clear() { shots.clear(); snap = null; newestOwn = null; },
  };
}
