// The World Boss client's fight state: one reducer for every frame (spec 5.9,
// 6.4, 6.5, 6.14, 4.2-4.7; Plan C, task C3).
//
// Why every visible number is worked out from the frames the server sent: up
// to 50 players share one arena, and the server decides everything in it
// (spec 11, "Desync"): the boss's health, who hit it and for how much, where
// every tank and minion stands, when a phase starts, when the merge pauses
// the clock, when the fight ends. A client that worked any of these out for
// itself would show its player a different fight from everyone else's. So
// the boss bar, your share and kill credit, the clock, the tanks, the
// minions, the crates, the warning markers and everything the arena reacts
// to are read from the frames here, in the order they came, by this one
// reducer; the renderer, the HUD and the cinema only read the Fight it keeps.
// Where a frame carries no time of its own (an impact, a hit, a minion's
// spawn), the time is the latest server time the frames have shown, or the
// moment the server's own rule puts it at (a shell's arrival), never a
// client clock, so two players reading the same frames get the same numbers.
//
// The Fight, made by createFight from a snap and changed only by applyFrame
// (and addHazard, the client's own fires and gas from C4's simulation):
//   ev, arena, arenaId, bossId, lv, seed   the fight (the snap's own)
//   t0         the clock's start (snap.clock.startAt): the arena's t is 0 there
//   clock      {startAt, pausedMs, endsAt, pause: {at, ms} | null} (fightClock's)
//   boss       {max, hp, phase, phaseAt, prevPhase, size, mega, megaAt, xm, gen,
//              script}: script is the boss script (boss-script.js) built from
//              the snap's records and every record frame since
//   you        {h, lane, side}: your handle and your seat's own lane and side
//   me         {ammo, cdUntil, fuel, hp, alive, respawnAt, stun}: your own numbers
//   players    Map h -> {h, name, skin, side, lane, x, facing, aim, hp, alive,
//              squad, samples}: every tank on the field (you included)
//   minions    Map id -> {id, kind, samples}
//   crates     Map id -> {id, x, until}
//   attacks    Map id -> the latest attack record of that id (boss and minion
//              attacks alike: their markers warn), until 8 s after it lands
//   events     [{kind, x, y, at, power?}]: the arena's impact, weak, volley and
//              minion events of the last 8 s, in world units and server ms
//   tally      {volleys, minions, weak}: the arena's own counts from the start
//   end, endYou   the end frame {kind, at, fb, card} and your own endYou, or null
//   myHits     your hits that took health
//   world      the terrain (wb-world.js); a resume snap keeps the same object
// and, read by the functions below and by C4 and C12:
//   hazards    [{type, x, r, ms, at, until}]: players' fires and gas, at most 12
//              (drawn through hazardsAt, which filters by time, not by ticks)
//   craters    the newest 32 craters [x, y, r, mode], for their scorch (6.4)
//   shells     Map id -> {shot, ends: Map k -> endIndex}: shells still to land
//   lands      [{id, at, x, y}]: where and when each boss attack lands
//   lastT      the latest server time the frames have shown
//   myParts    your hits' parts of the bar (dmg / max, each frame's own)
//   volley     {last} | null: the open volley, by its last hit's arrival
//   lastHit    {x, y, at} | null: where and when the last impact landed (its
//              volley frame and minion downs follow it)
//
// What this file must never do: read a clock (no Date.now(), no
// performance.now()), set a timer, draw a random number, touch the page or the
// network, or write to `S` or anything else of app.js. Every time comes in
// with the frames or as the caller's serverNow, so every rule here can be
// tested on fixed numbers. Only applyFrame, createFight and addHazard write a
// Fight; everything else here reads one. A frame it cannot read (a field
// missing or not a number) changes nothing and returns no tags, so one bad
// frame cannot stop a fight on a player's screen.
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import {
  MERGE_MS, MERGE_FILL_FROM_MS, MERGE_FILL_TO_MS, CLOCK_MS, REPLAY_MS, RESPAWN_MS, TANK_HP, HAZARDS_MAX,
  VOLLEY_WINDOW_MS, CREDIT_SHARE, PLAYBACK_HZ, WB_H, LEVELS, MEGA_COLOR, BOSSES, MINIONS,
} from './wb-const.js';
import { fightClock } from './wb-clock.js';
import { createWorld, applyCrater, loadSnapTerrain, surfaceY } from './wb-world.js';
import { createScript, applyRecord, poseAt } from './boss-script.js';
import { x01Of } from './arena-ground.js';

// ---- Fixed rules ----------------------------------------------------------------------
// Other players' tanks and the minions are drawn this far behind server time,
// so there is nearly always a tick on each side of the moment drawn (5 Hz
// ticks are 200 ms apart); past the newest tick they run on at their last
// speed for at most 200 ms, then hold (6.5).
const BEHIND_MS = 250;
const AHEAD_MS = 200;
// A tank or a minion keeps the samples of its last few ticks: enough for any
// moment from 250 ms behind the newest tick back past a skipped tick.
const SAMPLES_KEPT = 6;
// The arena's events are the last 8 s (6.4), at most 128 as the server keeps
// (fight.js RECENT_MS, RECENT_MAX); its craters the newest 32 (CRATERS_KEPT).
const EVENT_MS = 8000;
const EVENTS_MAX = 128;
const CRATERS_KEPT = 32;
// A shell flies at most game-core's MAX_T, 26 s; one whose last impact frame
// never came (a projectile a re-test dropped) is let go after 30.
const SHELL_KEPT_MS = 30000;
// The final-blow replay runs about 3 s through the KC constants, 2 s under
// reduced motion (spec 6.12), and the Victory finale starts when it ends.
const REPLAY_REDUCED_MS = 2000;
// One tank height (1.59 x TANK_R) in world units, as the server's minions
// count it (attacks.js TANK_HEIGHT): a minion's hit circle is half its size
// in tank heights times this.
const TANK_HEIGHT = 439;
// score.js killCredit's allowance: a share is a sum of floating-point bar
// parts, so a player who removed exactly 1% can add up to a hair under it,
// and the server still credits it; the coin follows the server.
const SHARE_EPS = 1e-9;
// A new tank aims at 45 degrees, in tenths (fight.js seat).
const AIM0 = 450;

const finite = Number.isFinite;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (k) => { k = clamp01(k); return k * k * (3 - 2 * k); };
// A minion's own attacks are named minion_<kind> (fight.js minionWeapon): the
// server never gives them to the boss script, and no boss event is one.
const minionWeapon = (w) => typeof w === 'string' && w.startsWith('minion_');
const isRecord = (a) => !!a && a.id != null && typeof a.weapon === 'string' && finite(a.t0) && finite(a.impactAt) && Array.isArray(a.markers);

// ---- The Fight ------------------------------------------------------------------------
// snap is the server's snap frame (protocol.js snapFrame); sync is the host's
// ClockSync (C1), which the host turns its own time into server time with
// before it calls anything here. The reducer reads no time from it: every
// time it needs is in the frames.
export function createFight(snap, sync = null) {
  void sync;
  if (!snapOk(snap)) throw new TypeError('wb-state createFight: snap is the server\'s snap frame {type: \'wb\', op: \'snap\', clock, boss: {script}, you, me, players, ...}');
  return build(snap, null);
}

function snapOk(s) {
  return !!s && s.op === 'snap' && finite(s.now) && !!s.clock && finite(s.clock.startAt) && finite(s.clock.endsAt) &&
    !!s.boss && !!s.boss.script && finite(s.boss.max) && s.boss.max > 0 && finite(s.boss.hp) &&
    !!s.you && typeof s.you.h === 'string' && !!s.me && Array.isArray(s.players) && typeof s.arenaId === 'string' && typeof s.bossId === 'string';
}

// A whole Fight from a snap. `was` is the Fight a resume snap of the same
// fight lands on: what the snap does not carry and the client counted itself
// (your share's parts and hits, the fires and gas it simulated, the open
// volley, the end frames) is kept from it, and its world is reused, so the
// renderer that holds it sees the new ground at once. Built apart and copied
// in only once it is whole, so a snap that cannot be read leaves the Fight as
// it was.
function build(s, was) {
  const R = s.boss.script;
  const now = s.now;
  // The server's records hold its minions' attacks too (fight.js
  // addMinionAttack), but its boss script never reads them (S10), so neither
  // does this one: the boss is posed where the server poses it. Its damage
  // stages are the server's records too, kept as they came (a join, a resume
  // and a reconnect start from them), never worked out from the bar: the hit
  // volumes follow the stage (final review S-1, ruling C10-N42 (1)).
  const records = {
    phases: R.phases || [], size: R.size || [], attacks: (R.attacks || []).filter((a) => !minionWeapon(a.weapon)),
    megaAt: R.megaAt == null ? null : R.megaAt, end: R.end || null, stages: R.stages || [],
  };
  const script = createScript({ bossId: s.bossId, seed: R.seed === undefined ? s.seed : R.seed, openAt: R.openAt }, records);
  const phase = s.boss.phase === 2 || s.boss.phase === 3 ? s.boss.phase : 1;
  const keepPhase = was && was.boss.phase === phase;
  const world = was && was.world.arenaId === s.arenaId ? was.world : createWorld(s.arenaId);
  const f = {
    ev: s.ev, arena: s.arena, arenaId: s.arenaId, bossId: s.bossId, lv: s.lv, seed: s.seed, t0: s.clock.startAt,
    clock: {
      startAt: s.clock.startAt, pausedMs: s.clock.pausedMs || 0, endsAt: s.clock.endsAt,
      pause: s.clock.pause && finite(s.clock.pause.at) && finite(s.clock.pause.ms) ? { at: s.clock.pause.at, ms: s.clock.pause.ms } : null,
    },
    boss: {
      max: s.boss.max, hp: s.boss.hp, phase, phaseAt: finite(s.boss.phaseAt) ? s.boss.phaseAt : null,
      prevPhase: keepPhase ? was.boss.prevPhase : Math.max(1, phase - 1), size: s.boss.size || 'S',
      mega: !!s.boss.mega, megaAt: finite(s.boss.megaAt) ? s.boss.megaAt : null, xm: finite(s.boss.xm) ? s.boss.xm : null,
      gen: finite(s.boss.gen) ? s.boss.gen : script.records.gen, script,
    },
    you: { h: s.you.h, lane: s.you.lane, side: s.you.side },
    me: {
      ammo: { ...(s.me.ammo || {}) }, cdUntil: s.me.cdUntil || 0, fuel: s.me.fuel, hp: s.me.hp, alive: s.me.alive !== false,
      respawnAt: finite(s.me.respawnAt) ? s.me.respawnAt : null, stun: s.me.stun || 0,
    },
    players: new Map(), minions: new Map(), crates: new Map(), attacks: new Map(),
    events: [], tally: { volleys: 0, minions: 0, weak: 0 }, end: was ? was.end : null, endYou: was ? was.endYou : null,
    myHits: was ? was.myHits : 0, world,
    hazards: was ? was.hazards : [], craters: [], shells: new Map(), lands: [],
    lastT: was ? Math.max(was.lastT, now) : now, myParts: was ? was.myParts : 0, volley: was ? was.volley : null,
    lastHit: was ? was.lastHit : null,
  };
  for (const k of ['volleys', 'minions', 'weak']) if (s.tally && Number.isInteger(s.tally[k]) && s.tally[k] >= 0) f.tally[k] = s.tally[k];
  // [h, name, skin, side, lane, x, facing, aim, hp, alive, squad]
  for (const p of s.players) {
    if (!Array.isArray(p) || typeof p[0] !== 'string' || !finite(p[5])) continue;
    const [h, name, skin, side, lane, x, facing, aim, hp, alive, squad] = p;
    const a = finite(aim) ? aim : AIM0;
    f.players.set(h, { h, name, skin, side, lane, x, facing, aim: a, hp: finite(hp) ? hp : TANK_HP, alive: alive !== false, squad: squad === undefined ? null : squad, samples: [[now, x, facing, a]] });
  }
  for (const m of s.minions || []) {
    if (m && m.id != null && finite(m.x) && finite(m.y)) f.minions.set(m.id, { id: m.id, kind: m.kind, samples: [[now, m.x, m.y]] });
  }
  for (const c of s.crates || []) if (c && c.id != null) f.crates.set(c.id, { ...c });
  // The latest record of each attack id (a lock or a cancel replaces the
  // first, R8), those landing in the last 8 s or still to land.
  const latest = new Map();
  for (const a of R.attacks || []) if (isRecord(a)) latest.set(a.id, a);
  for (const a of latest.values()) {
    if (a.cancel || a.impactAt <= now - EVENT_MS) continue;
    f.attacks.set(a.id, a);
    if (!minionWeapon(a.weapon)) addLands(f, a, now - EVENT_MS);
  }
  for (const sh of s.shells || []) if (sh && sh.id != null && finite(sh.t0) && Array.isArray(sh.ends)) f.shells.set(sh.id, shellOf(sh));
  for (const c of s.craters || []) if (Array.isArray(c)) f.craters.push([...c]);
  if (f.craters.length > CRATERS_KEPT) f.craters.splice(0, f.craters.length - CRATERS_KEPT);
  // [k, x, y, at] and an impact's damage (fight.js events)
  for (const e of s.events || []) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !finite(e[1]) || !finite(e[3])) continue;
    const ev = { kind: e[0], x: e[1], y: e[2], at: e[3] };
    if (e[0] === 'impact') ev.power = powerOf(e[4]);
    f.events.push(ev);
  }
  if (f.events.length > EVENTS_MAX) f.events.splice(0, f.events.length - EVENTS_MAX);
  loadSnapTerrain(world, s.terrain || []);
  return f;
}

// An impact's weight for the arena's reactions (6.4): 25 damage, a Cannon's
// direct hit, is 1, and nothing is more than 2.
const powerOf = (dmg) => (finite(dmg) ? Math.min(2, dmg / 25) : 0);

const shellOf = (shot) => ({ shot, ends: new Map(shot.ends.map((e, k) => [k, Array.isArray(e) ? e[2] : NaN])) });

// The latest server time the frames have shown: only ever moves on.
function seen(f, t) { if (finite(t) && t > f.lastT) f.lastT = t; }

function addEvent(f, ev) {
  f.events.push(ev);
  if (f.events.length > EVENTS_MAX) f.events.splice(0, f.events.length - EVENTS_MAX);
}

// Where and when one boss attack lands: each marker at its own moment (the
// Shadow Meteors' circles one after another) or the record's impactAt, over
// the middle of its strip, line or circle, or at the tank a Chain Lightning
// marker names. Only landings after `after` are added.
function addLands(f, a, after) {
  for (const mk of a.markers) {
    if (!mk) continue;
    const at = finite(mk.at) ? mk.at : a.impactAt;
    if (!(at > after)) continue;
    let x = NaN, y = NaN;
    if (mk.k === 'strip' || mk.k === 'line') x = (mk.x0 + mk.x1) / 2;
    else if (mk.k === 'chain') { const p = f.players.get(mk.h); if (p) x = p.x; }
    else x = mk.x;
    if (!finite(x)) continue;
    if (mk.k === 'line' && finite(mk.y0) && finite(mk.y1)) y = (mk.y0 + mk.y1) / 2;
    else { const g = surfaceY(f.world, x); if (finite(g)) y = g; }
    f.lands.push({ id: a.id, at, x, y });
  }
}

// ---- The reducer ----------------------------------------------------------------------
// Applies one server frame and answers what it changed, among 'boss' (the
// boss script: its pose may differ), 'hp', 'players', 'me', 'shells',
// 'terrain', 'phase', 'mega', 'end', 'card', 'events', 'minions', 'crates',
// 'attacks' and 'volley'. Every op of 5.9 is read, and the damage stage's
// stage frame (ruling C10-N42 (1)), but state, pong, dev, record and carry,
// which belong to the host; those, and anything that is not a wb frame,
// change nothing.
export function applyFrame(f, m) {
  const tags = new Set();
  if (!f || !m || m.type !== 'wb' || typeof m.op !== 'string') return [];
  const b = f.boss;
  switch (m.op) {
    case 'snap': {
      if (!snapOk(m)) return [];
      const same = m.ev === f.ev && m.arena === f.arena && m.arenaId === f.arenaId && m.bossId === f.bossId;
      let next;
      try { next = build(m, same ? f : null); } catch { return []; }
      Object.assign(f, next);
      for (const k of ['boss', 'hp', 'players', 'me', 'shells', 'terrain', 'phase', 'mega', 'events', 'minions', 'crates', 'attacks']) tags.add(k);
      if (endOf(f)) tags.add('end');
      break;
    }

    case 'tick': {
      // {t, m: [[h, x, f, a]], all, hp, endsAt, mn: [[id, x, y]]}
      const t = m.t;
      if (!finite(t)) return [];
      seen(f, t);
      const listed = new Set();
      for (const r of Array.isArray(m.m) ? m.m : []) {
        const p = Array.isArray(r) ? f.players.get(r[0]) : null;
        if (!p || !finite(r[1])) continue;
        listed.add(p.h);
        p.x = r[1];
        if (r[2] === 1 || r[2] === -1) p.facing = r[2];
        if (finite(r[3])) p.aim = r[3];
        sample(p.samples, [t, p.x, p.facing, p.aim]);
        tags.add('players');
      }
      // A tank a tick leaves out has not moved for a whole second (protocol.js
      // tickFrame: it lists every mover until a second after it last changed),
      // so it stood where it was at this tick too. Without this a tank that
      // stood still between two full ticks would seem to start moving long
      // before it did.
      for (const p of f.players.values()) {
        if (listed.has(p.h)) continue;
        const last = p.samples[p.samples.length - 1];
        if (last[0] < t) sample(p.samples, [t, last[1], last[2], last[3]]);
      }
      if (finite(m.hp)) {
        const merging = b.megaAt !== null && t >= b.megaAt && t < b.megaAt + MERGE_MS;
        if (!merging) {
          if (b.hp !== m.hp) { b.hp = m.hp; tags.add('hp'); }
        } else if (t > b.megaAt + MERGE_FILL_TO_MS && m.hp > 0) {
          // After the fill and before the merge ends nothing hurts the boss,
          // so its health is the whole new bar: a player who joined in the
          // merge, before the fill, learns the mega maximum here.
          if (b.hp !== m.hp || b.max !== m.hp) { b.hp = m.hp; b.max = m.hp; tags.add('hp'); }
        }
      }
      if (finite(m.endsAt)) f.clock.endsAt = m.endsAt;
      // Every live minion is in every tick (5.12): one it leaves out is gone.
      const live = new Set();
      for (const r of Array.isArray(m.mn) ? m.mn : []) {
        if (!Array.isArray(r) || r[0] == null || !finite(r[1]) || !finite(r[2])) continue;
        live.add(r[0]);
        let q = f.minions.get(r[0]);
        if (!q) { q = { id: r[0], kind: BOSSES[f.bossId].minion, samples: [] }; f.minions.set(q.id, q); }
        sample(q.samples, [t, r[1], r[2]]);
        tags.add('minions');
      }
      for (const id of [...f.minions.keys()]) if (!live.has(id)) { f.minions.delete(id); tags.add('minions'); }
      prune(f, t, tags);
      break;
    }

    case 'shot': {
      // {id, h, w, a, p, f, x, y, t0, gen, ends: [[endX, endY, endIndex, end]]}
      if (m.id == null || !finite(m.t0) || !Array.isArray(m.ends)) return [];
      seen(f, m.t0);
      f.shells.set(m.id, shellOf(m));
      tags.add('shells');
      break;
    }

    case 'reend': {
      // {id, gen, ends: [[k, endX, endY, endIndex, end]]}
      if (m.id == null || !Array.isArray(m.ends)) return [];
      const sh = f.shells.get(m.id);
      if (sh) for (const e of m.ends) if (Array.isArray(e) && Number.isInteger(e[0]) && finite(e[3])) sh.ends.set(e[0], e[3]);
      if (finite(m.gen) && m.gen > b.gen) b.gen = m.gen;
      tags.add('shells');
      break;
    }

    case 'impact': {
      // {id, k, by, dmg, weak, volley, hp, max, crater, burst, minion, fz?}
      if (m.id == null) return [];
      const sh = f.shells.get(m.id);
      let arrival = -Infinity;
      if (sh) {
        const end = sh.ends.get(m.k);
        if (finite(end)) arrival = sh.shot.t0 + Math.round((end * 1000) / PLAYBACK_HZ);
        sh.ends.delete(m.k);
        if (!sh.ends.size) f.shells.delete(m.id);
      }
      tags.add('shells');
      // A fizzle (the merge, an arena already ending) only ends its projectile.
      if (m.fz) break;
      // The server settles a projectile at its arrival, t0 + (its start offset
      // + endIndex) / 115 s (fight.js), and sends the impact then. The offset
      // of a split child is not in the frames, so this is never later than the
      // arrival, and never before the latest server time already shown.
      const at = Math.max(f.lastT, arrival);
      seen(f, at);
      if (finite(m.hp) && finite(m.max) && m.max > 0 && (b.hp !== m.hp || b.max !== m.max)) { b.hp = m.hp; b.max = m.max; tags.add('hp'); }
      const dmg = finite(m.dmg) && m.dmg > 0 ? m.dmg : 0;
      if (m.by === f.you.h && dmg > 0 && finite(m.max) && m.max > 0) {
        f.myParts += dmg / m.max;
        f.myHits++;
        tags.add('me');
      }
      if (Array.isArray(m.crater) && m.crater.length >= 3) {
        applyCrater(f.world, m.crater);
        f.craters.push([...m.crater]);
        if (f.craters.length > CRATERS_KEPT) f.craters.shift();
        tags.add('terrain');
      }
      const pt = Array.isArray(m.crater) ? m.crater : Array.isArray(m.burst) ? m.burst : null;
      f.lastHit = pt ? { x: pt[0], y: pt[1], at } : null;
      if (pt) {
        addEvent(f, { kind: 'impact', x: pt[0], y: pt[1], at, power: powerOf(dmg) });
        if (m.weak) addEvent(f, { kind: 'weak', x: pt[0], y: pt[1], at });
        tags.add('events');
      }
      if (m.weak) f.tally.weak++;
      // A volley (4.7, score.js createVolleys): a weak hit inside one carries
      // its players. It joins the open volley when it arrives within 1 s of
      // that volley's last hit, whether or not it brings a new player;
      // otherwise it starts the next one.
      if (Array.isArray(m.volley)) {
        if (f.volley && at - f.volley.last <= VOLLEY_WINDOW_MS) f.volley.last = at;
        else { f.tally.volleys++; f.volley = { last: at }; }
      }
      break;
    }

    case 'atk': {
      // {a: AttackRecord, gen}
      const a = m.a;
      if (!isRecord(a)) return [];
      seen(f, a.t0);
      if (finite(a.lockAt)) seen(f, a.lockAt);
      const minion = minionWeapon(a.weapon);
      if (!minion) {
        applyRecord(b.script, { kind: 'atk', a });
        if (finite(m.gen) && m.gen > b.gen) b.gen = m.gen;
        tags.add('boss');
        // A lock or a cancel replaces the record from now on (R8, R17): what
        // has landed stays landed, what is still to come lands as the new
        // record says, or nowhere.
        f.lands = f.lands.filter((l) => l.id !== a.id || l.at <= f.lastT);
        if (!a.cancel) addLands(f, a, f.lastT);
      }
      if (a.cancel) f.attacks.delete(a.id); else f.attacks.set(a.id, a);
      tags.add('attacks');
      break;
    }

    case 'hit': {
      // {id, hits: [[h, dmg, hp, dead]]}
      for (const r of Array.isArray(m.hits) ? m.hits : []) {
        if (!Array.isArray(r) || !finite(r[2])) continue;
        const [h, , hp, dead] = r;
        const p = f.players.get(h);
        if (p) { p.hp = hp; if (dead) p.alive = false; tags.add('players'); }
        if (h === f.you.h) {
          f.me.hp = hp;
          // The you frame that follows a death (fight.js destroy) brings the
          // exact moment; until it comes, 10 s from the latest time shown.
          if (dead && f.me.alive) { f.me.alive = false; f.me.respawnAt = f.lastT + RESPAWN_MS; }
          tags.add('me');
        }
      }
      break;
    }

    case 'minion': {
      // {ev: 'spawn' | 'down', m: {id, kind, x, y}, by?}
      const q = m.m;
      if (!q || q.id == null) return [];
      if (m.ev === 'spawn') {
        if (!finite(q.x) || !finite(q.y)) return [];
        f.minions.set(q.id, { id: q.id, kind: q.kind || BOSSES[f.bossId].minion, samples: [[f.lastT, q.x, q.y]] });
        tags.add('minions');
      } else if (m.ev === 'down') {
        // Downed by a shell, right after its impact (fight.js arrive).
        f.minions.delete(q.id);
        f.tally.minions++;
        if (finite(q.x)) { addEvent(f, { kind: 'minion', x: q.x, y: q.y, at: f.lastT }); tags.add('events'); }
        tags.add('minions');
      } else return [];
      break;
    }

    case 'crate': {
      // {ev: 'drop' | 'taken' | 'expired', c: {id, x, until}, by?}
      const c = m.c;
      if (!c || c.id == null) return [];
      if (m.ev === 'drop') f.crates.set(c.id, { ...c });
      else if (m.ev === 'taken' || m.ev === 'expired') f.crates.delete(c.id);
      else return [];
      tags.add('crates');
      break;
    }

    case 'phase': {
      // {phase, at}
      if (!(m.phase === 1 || m.phase === 2 || m.phase === 3) || !finite(m.at)) return [];
      seen(f, m.at);
      b.prevPhase = b.phase;
      b.phase = m.phase;
      b.phaseAt = m.at;
      applyRecord(b.script, { kind: 'phase', phase: m.phase, at: m.at });
      b.gen++;
      tags.add('phase'); tags.add('boss');
      break;
    }

    case 'grow': {
      // {max, hp, size}: every change of the maximum keeps the bar's
      // percentage (4.2), and a size step is a boss-script record.
      if (!(finite(m.max) && m.max > 0) || !finite(m.hp)) return [];
      b.max = m.max;
      b.hp = m.hp;
      tags.add('hp');
      if ((m.size === 'S' || m.size === 'M' || m.size === 'L') && m.size !== b.size) {
        // The grow frame says no time: the size step is the server's at the
        // moment it sent it, which is the latest moment the frames have shown
        // (it follows the fire or the seat that changed the crowd).
        b.size = m.size;
        applyRecord(b.script, { kind: 'size', size: m.size, at: finite(m.at) ? m.at : f.lastT });
        b.gen++;
        tags.add('boss');
      }
      break;
    }

    case 'stage': {
      // {stage, at}: the boss's damage stage (ruling C10-N13 A1), a
      // boss-script record the server writes the moment the health changes
      // it, applied here as the server applies it: a new pose generation, so
      // the shells it re-tests are flown again against the boss at that stage
      // (final review S-1, ruling C10-N42 (1)). A stage the boss does not
      // have (applyRecord refuses it) changes nothing.
      if (!Number.isInteger(m.stage) || !finite(m.at)) return [];
      try { applyRecord(b.script, { kind: 'stage', stage: m.stage, at: m.at }); } catch { return []; }
      seen(f, m.at);
      b.gen++;
      tags.add('boss');
      break;
    }

    case 'mega': {
      // {at, endsAt, xm, max} (ruling RL-9)
      if (!finite(m.at) || !finite(m.xm)) return [];
      seen(f, m.at);
      b.mega = true;
      b.megaAt = m.at;
      b.xm = m.xm;
      // The bar fills to the mega maximum at 4.6 s (fight.js fillMerge) and
      // nothing hurts the boss in the merge, so after it the boss is whole.
      if (finite(m.max) && m.max > 0) { b.max = m.max; b.hp = m.max; }
      f.clock.pause = { at: m.at, ms: MERGE_MS };
      if (finite(m.endsAt)) f.clock.endsAt = m.endsAt;
      applyRecord(b.script, { kind: 'mega', at: m.at });
      b.gen++;
      // The minions retreat with whatever they had under way (attacks.js
      // minions.clear): no down frame, no crate, no tally, and their bolts
      // never land.
      if (f.minions.size) { f.minions.clear(); tags.add('minions'); }
      for (const [id, a] of [...f.attacks]) if (minionWeapon(a.weapon)) { f.attacks.delete(id); tags.add('attacks'); }
      for (const k of ['mega', 'hp', 'boss', 'me']) tags.add(k);
      break;
    }

    case 'volley': {
      // {n, hs, at}: sent right after the impact that brought new players
      // into a volley, at that impact's own moment, where it landed.
      if (!finite(m.at)) return [];
      seen(f, m.at);
      if (f.volley && m.at > f.volley.last) f.volley.last = m.at;
      const p = f.lastHit;
      if (p && finite(p.x)) addEvent(f, { kind: 'volley', x: p.x, y: p.y, at: m.at });
      tags.add('volley'); tags.add('events');
      break;
    }

    case 'join': {
      // {p: [h, name, skin, side, lane, x, facing, squad]}
      const p = m.p;
      if (!Array.isArray(p) || typeof p[0] !== 'string' || !finite(p[5])) return [];
      const [h, name, skin, side, lane, x, facing, squad] = p;
      f.players.set(h, { h, name, skin, side, lane, x, facing, aim: AIM0, hp: TANK_HP, alive: true, squad: squad === undefined ? null : squad, samples: [[f.lastT, x, facing, AIM0]] });
      tags.add('players');
      break;
    }

    case 'left': {
      // {h, why?}: off the field; the end card still names them (its rows
      // are the server's own).
      if (typeof m.h !== 'string') return [];
      if (f.players.delete(m.h)) tags.add('players');
      break;
    }

    case 'respawn': {
      // {h, x, lane}: back on its own side, facing the boss, whole. The seat
      // keeps its own lane (f.you.lane); x is where it stands now.
      const p = f.players.get(m.h);
      if (!finite(m.x)) return [];
      if (p) {
        p.x = m.x;
        p.facing = -p.side;
        p.hp = TANK_HP;
        p.alive = true;
        p.samples = [[f.lastT, p.x, p.facing, p.aim]];
        tags.add('players');
      }
      if (m.h === f.you.h) {
        f.me.hp = TANK_HP;
        f.me.alive = true;
        f.me.respawnAt = null;
        f.me.stun = 0;
        tags.add('me');
      }
      break;
    }

    case 'you': {
      // {ammo, cdUntil, fuel, stun, hp?, alive?, respawnAt?}
      const me = f.me;
      if (m.ammo && typeof m.ammo === 'object') me.ammo = { ...m.ammo };
      if (finite(m.cdUntil)) me.cdUntil = m.cdUntil;
      if (finite(m.fuel)) me.fuel = m.fuel;
      if (finite(m.stun)) me.stun = m.stun;
      if (finite(m.hp)) me.hp = m.hp;
      if (typeof m.alive === 'boolean') me.alive = m.alive;
      if (m.respawnAt === null || finite(m.respawnAt)) me.respawnAt = m.respawnAt;
      tags.add('me');
      break;
    }

    case 'end': {
      // {kind, at, fb, card}
      if (typeof m.kind !== 'string' || !finite(m.at)) return [];
      seen(f, m.at);
      f.end = { kind: m.kind, at: m.at, fb: m.fb === undefined ? null : m.fb, card: m.card === undefined ? null : m.card };
      // The end is the boss script's last record (ruling RL-7); a resume snap
      // in the ending may have brought it already.
      if (!b.script.records.end) {
        applyRecord(b.script, { kind: 'end', end: { kind: m.kind, at: m.at } });
        b.gen++;
      }
      // The end sends the minions away as the merge does (fight.js finish ->
      // stopAttacks -> minions.clear): no down frame, no tally, and no tick
      // follows (an arena ending gets none), so they go here or never. A
      // player who joins in the ending gets a snap with none, the same field.
      if (f.minions.size) { f.minions.clear(); tags.add('minions'); }
      // The last prune: no tick comes after the end.
      prune(f, m.at, tags);
      tags.add('end'); tags.add('card'); tags.add('boss');
      break;
    }

    case 'endYou': {
      const { type, op, ...rest } = m;
      void type; void op;
      f.endYou = rest;
      tags.add('card');
      break;
    }

    default:
      return [];
  }
  return [...tags];
}

// A tick's sample: kept in time order, one per moment (a second sample at
// the same moment replaces the first), the newest few.
function sample(list, s) {
  const last = list[list.length - 1];
  if (last && s[0] < last[0]) return;
  if (last && s[0] === last[0]) list[list.length - 1] = s;
  else list.push(s);
  if (list.length > SAMPLES_KEPT) list.splice(0, list.length - SAMPLES_KEPT);
}

// What the ticks (and, last, the end) let go of: events, landings and attacks
// more than 8 s old, fires and gas past their time, shells that will never land.
function prune(f, t, tags) {
  const lo = t - EVENT_MS;
  const n = f.events.length;
  f.events = f.events.filter((e) => e.at > lo);
  const k = f.lands.length;
  f.lands = f.lands.filter((l) => l.at > lo);
  if (f.events.length !== n || f.lands.length !== k) tags.add('events');
  for (const [id, a] of [...f.attacks]) if (a.impactAt <= lo) { f.attacks.delete(id); tags.add('attacks'); }
  f.hazards = f.hazards.filter((hz) => hz.until > t);
  for (const [id, sh] of [...f.shells]) if (sh.shot.t0 < t - SHELL_KEPT_MS) f.shells.delete(id);
}

// ---- Players' fires and gas -----------------------------------------------------------
// hz = {type: 'fire' | 'gas', x, r, ms}: one of C4's own simulated
// projectiles left its weapon's hazard where it detonated at `at` (server
// ms). Drawn until at + ms; at most 12, the oldest put out first, as the
// server keeps them (5.12).
export function addHazard(f, hz, at) {
  if (!hz || (hz.type !== 'fire' && hz.type !== 'gas') || !finite(hz.x) || !finite(hz.r) || !finite(hz.ms) || !finite(at)) {
    throw new TypeError(`wb-state addHazard: a hazard is {type: 'fire' | 'gas', x, r, ms} lit at a time in ms, not ${JSON.stringify(hz)} at ${String(at)}`);
  }
  f.hazards.push({ type: hz.type, x: hz.x, r: hz.r, ms: hz.ms, at, until: at + hz.ms });
  if (f.hazards.length > HAZARDS_MAX) f.hazards.splice(0, f.hazards.length - HAZARDS_MAX);
}

// The fires and gas still burning at serverNow: those before their until.
// The ticks prune f.hazards, but none come after the end (or while a socket
// waits for one), so what is drawn is filtered by time here, never by ticks.
export function hazardsAt(f, serverNow) {
  return f.hazards.filter((hz) => hz.until > serverNow);
}

// ---- What the screen reads ------------------------------------------------------------
// The arena's t: seconds from the clock's start, the same for every player.
export function arenaT(f, serverNow) {
  return (serverNow - f.t0) / 1000;
}

// The fight's end: the end frame, or the end record a resume snap in the
// ending carried.
function endOf(f) {
  if (f.end) return f.end;
  const e = f.boss.script.records.end;
  return e && finite(e.at) ? { kind: e.kind, at: e.at } : null;
}

// The Victory finale starts when the final-blow replay ends (2.11): 3 s
// after the end, 2 s under reduced motion. An escape has no replay: its
// cinema starts at the end itself. null before the end.
export function finaleStart(f, reduced) {
  const e = endOf(f);
  if (!e) return null;
  if (e.kind !== 'defeat') return e.at;
  return e.at + (reduced ? REPLAY_REDUCED_MS : REPLAY_MS);
}

// The boss bar, 0-1. In the merge (4.3) the bar is the merge's own: x_m, the
// part left when it began, filling to the whole mega bar from 3.4 s to 4.6 s
// (the approved screen's ease), and full to the end of the merge.
function barAt(f, serverNow) {
  const b = f.boss;
  if (b.megaAt !== null && b.xm !== null && serverNow < b.megaAt + MERGE_MS) {
    return b.xm + (1 - b.xm) * smoothstep((serverNow - b.megaAt - MERGE_FILL_FROM_MS) / (MERGE_FILL_TO_MS - MERGE_FILL_FROM_MS));
  }
  return b.max > 0 ? clamp01(b.hp / b.max) : 0;
}

// The fight's camera, boss bar and HUD read this: the level's word and
// colour, the boss's name, the bar's percentage, whether the merge has begun
// and whether the parts have fused (the MEGA badge, its lilac and the mega
// name from 4.6 s into the merge). The percentage is the end card's rounding
// (fight.js bossPct): 0 only when the boss has no health left and 100 only
// when the bar is whole.
export function bossBar(f, serverNow) {
  const b = f.boss;
  const L = LEVELS[f.lv] || LEVELS[1];
  const B = BOSSES[f.bossId];
  const v = barAt(f, serverNow);
  const pct = v <= 0 ? 0 : v >= 1 ? 100 : Math.min(99, Math.max(1, Math.round(v * 100)));
  const mega = b.megaAt !== null && serverNow >= b.megaAt;
  const fused = b.megaAt !== null && serverNow >= b.megaAt + MERGE_FILL_TO_MS;
  return { lv: f.lv, word: L.word, color: fused ? MEGA_COLOR : L.color, name: fused ? B.mega : B.name, pct, mega, fused };
}

// Your own numbers. share is your hits' parts of the bar (each impact frame's
// dmg / max), over the whole fight's bar: 1 before a merge, 2 - x_m after it
// (score.js shareOf), so the coin can turn back at the merge; credit is a
// share of 1% or more, as the server rounds it.
export function youView(f, serverNow) {
  const me = f.me, b = f.boss;
  const share = f.myParts / (b.megaAt !== null && b.xm !== null ? 2 - b.xm : 1);
  return {
    hp: me.hp, alive: me.alive,
    respawnIn: me.alive || !finite(me.respawnAt) ? 0 : Math.max(0, (me.respawnAt - serverNow) / 1000),
    share, credit: share >= CREDIT_SHARE - SHARE_EPS,
    ammo: { ...me.ammo }, cdUntil: me.cdUntil, fuel: me.fuel, stun: me.stun > serverNow ? me.stun : 0,
    lane: f.you.lane, side: f.you.side,
  };
}

// One track of samples [[t, a, b, ...]] at time d: straight between the two
// samples around d; past the newest, on at the last two samples' speed for at
// most AHEAD_MS, then held; before the oldest, held. `lin` names the fields
// that move in a straight line between samples (the rest step) and `run` the
// ones that run on past the newest.
function along(list, d, lin, run) {
  const n = list.length;
  const last = list[n - 1];
  if (d >= last[0]) {
    const out = last.slice();
    if (n >= 2 && d > last[0]) {
      const prev = list[n - 2];
      const dt = Math.min(d - last[0], AHEAD_MS) / (last[0] - prev[0]);
      for (const i of run) out[i] = last[i] + (last[i] - prev[i]) * dt;
    }
    return out;
  }
  if (d <= list[0][0]) return list[0].slice();
  let i = n - 2;
  while (i > 0 && list[i][0] > d) i--;
  const p = list[i], q = list[i + 1];
  const k = (d - p[0]) / (q[0] - p[0]);
  const out = p.slice();
  for (const j of lin) out[j] = p[j] + (q[j] - p[j]) * k;
  return out;
}

// Every tank on the field: yours where the server last put it, the others
// 250 ms behind server time. aim moves between samples but never runs on;
// facing turns at the sample that turned it.
export function tanksAt(f, serverNow) {
  const d = serverNow - BEHIND_MS;
  const out = [];
  for (const p of f.players.values()) {
    const you = p.h === f.you.h;
    const s = you ? p.samples[p.samples.length - 1] : along(p.samples, d, [1, 3], [1]);
    out.push({ h: p.h, x: s[1], facing: s[2], aim: s[3], hp: p.hp, alive: p.alive, squad: p.squad, name: p.name, you });
  }
  return out;
}

// Every minion on the field, 250 ms behind as the tanks, from its spawn frame
// to its down. x, y and r are its hit circle as the server's minions test it
// (attacks.js circles: r = 0.5 x size x 439, a walker's circle sitting on the
// ground, a flyer's centred at its flight height), the circles shotState's
// minions callback returns; py is its own point as the frames give it (on the
// ground, or at its flight height), where it is drawn.
export function minionsAt(f, serverNow) {
  const d = serverNow - BEHIND_MS;
  const out = [];
  for (const q of f.minions.values()) {
    if (!q.samples.length) continue;
    const s = along(q.samples, d, [1, 2], [1, 2]);
    const M = MINIONS[q.kind];
    const r = M ? 0.5 * M.size * TANK_HEIGHT : 0;
    out.push({ id: q.id, kind: q.kind, x: s[1], y: M && M.flyY > 0 ? s[2] : s[2] - r, r, py: s[2] });
  }
  return out;
}

// The arena's `o` (6.4): every field from the frames, in the arena's own
// time (arenaT), plus the caller's extra ({quality, reduced, cam, hud, view,
// surface, dark, lights}); game is always true. The frames' fields win over
// anything extra names.
export function arenaO(f, serverNow, extra = {}) {
  const b = f.boss;
  const reduced = !!(extra && extra.reduced);
  const mega = b.megaAt !== null && serverNow >= b.megaAt;
  const pose = poseAt(b.script, serverNow);
  const e = endOf(f);
  let end = null;
  if (e) end = { kind: e.kind, at: arenaT(f, e.kind === 'defeat' ? finaleStart(f, reduced) : e.at) };
  const lo = serverNow - EVENT_MS;
  const events = [];
  const wx = (x, y) => ({ x01: x01Of(x), y01: finite(y) ? y / WB_H : NaN });
  for (const ev of f.events) {
    if (!(ev.at > lo && ev.at <= serverNow)) continue;
    const o = { kind: ev.kind, ...wx(ev.x, ev.y), at: arenaT(f, ev.at) };
    if (ev.kind === 'impact') o.power = ev.power;
    events.push(o);
  }
  for (const l of f.lands) if (l.at > lo && l.at <= serverNow) events.push({ kind: 'boss', ...wx(l.x, l.y), at: arenaT(f, l.at) });
  events.sort((p, q) => p.at - q.at);
  const elapsed = CLOCK_MS / 1000 - fightClock(f.clock, serverNow).left;
  return {
    ...extra,
    phase: b.phase, phaseAt: b.phaseAt === null ? -Infinity : arenaT(f, b.phaseAt), prevPhase: b.prevPhase,
    hp: barAt(f, serverNow),
    clock: Math.min(CLOCK_MS / 1000, Math.max(0, elapsed)),
    mega, fusion: mega ? (serverNow - b.megaAt) / 1000 : null,
    boss: { x01: pose.x01, y01: pose.y01, r01: pose.r01 },
    events, tally: { ...f.tally }, end,
    game: true,
  };
}
