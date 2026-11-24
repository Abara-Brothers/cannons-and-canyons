// The World Boss protocol on the server (Plan S task S13; spec 5.9, 5.12).
//
// Everything a World Boss socket is sent goes through this file. It does four
// jobs, and keeps the rules for each in one place:
//   - the handles: two characters each, random, never an account id (5.9);
//   - the frames the fight does not build itself: a joining player's snap,
//     the 5 Hz tick, and the state (the only place a state frame is built,
//     house rule 28, so the level can only reach a frame through one door);
//   - sending: an arena's frame is turned into text once and that one string
//     goes to every socket of the arena, so fifty sockets cost one
//     JSON.stringify, not fifty (5.9); a player's own frame goes to that
//     socket alone;
//   - backpressure (5.12): a socket that reads slowly is sent less, never
//     wrong. Ticks heal (every tick carries the tanks that moved in the last
//     second, and every 2 s all of them), so a tick is the first thing a slow
//     socket goes without; a volley's pop is cosmetic, and goes next; a frame
//     that changes what the client holds is always sent, so a client is never
//     left with a boss, a tank or a shell the server no longer has. A socket
//     that fell that far behind is sent a fresh snap once it catches up, and
//     one that falls further still is let go from its arena and comes back
//     with a snap. Over all the sockets seated in an arena the process keeps
//     a budget, because the server's memory (512 MB, 5.14) is shared with
//     every room.
//
// Frames are the protocol's own ({type: 'wb', op, ...}), in the shapes the
// plan pins (Shared shapes) and Plan C's client reads field for field. A
// frame never carries an identity, an account id or a squad code: players are
// their handles, and a squad is a small number per arena (the fight's).
//
// What this file must never do: build a frame that differs per recipient for
// a broadcast (a private part goes in its own frame, through one); carry the
// level in a state frame other than through the live info, or anywhere before
// spawn (rule 28, S14); read a clock (every builder is given its `now`).

import { baseTerrain, encodeDug } from '../../public/wb/arena-ground.js';
import { COOLDOWN_MS } from '../../public/wb/wb-const.js';

// ---- Which frames may wait (5.12) ------------------------------------------------
// Every frame that changes what a client holds is sent whatever the socket's
// buffer: skipping one would leave that client with a boss, a tank, a shell
// or a card the server no longer has. The volley's pop is the one frame that
// only decorates (the volley's damage is already in its impact).
export const STATE_CHANGING = new Set(['shot', 'impact', 'reend', 'atk', 'hit', 'phase', 'grow', 'mega', 'join', 'left', 'respawn', 'minion', 'crate', 'end', 'endYou', 'you', 'state', 'stage']);
export const COSMETIC = new Set(['volley']);

// The tiers, in bytes waiting in a socket's buffer (5.12). Each is "more
// than": a socket at exactly a limit is still at it, not past it.
const TICK_SKIP = 32 * 1024;        // a tick waits past this
const COSMETIC_SKIP = 96 * 1024;    // a volley pop waits past this; past it, a snap is owed
const DRAINED_BELOW = 32 * 1024;    // a snap owed is sent once the buffer is below this
const DETACH_PAST = 256 * 1024;     // past this the socket is let go from its arena
const SLOW_CODE = 4031;
const SLOW_WHY = 'slow';

// A tick carries the tanks that moved in the last second (5.9).
const MOVED_MS = 1000;
// A snap's dug stretches are sampled every 4 units (5.9): at most about 33 KB
// of base64 if the whole 49,800-unit world were dug.
const SNAP_STEP = 4;

// ---- Handles (5.9) ---------------------------------------------------------------
// Two characters from an alphabet with no 0/O and no 1/I/L, so a handle read
// off a score card can be said and typed back without a mix-up: 31 x 31 = 961
// handles. A handle is drawn from the arena's own seeded stream and is never
// given twice in one arena, even after its player leaves: a report or a block
// names a player by it until 30 minutes after the end (S14), so it must mean
// one person for the arena's whole life. It is random, so it says nothing
// about who holds it or in what order they came.
const HANDLE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const HANDLES = HANDLE_ABC.length * HANDLE_ABC.length;
const handleAt = (k) => HANDLE_ABC[Math.floor(k / HANDLE_ABC.length)] + HANDLE_ABC[k % HANDLE_ABC.length];

// A free handle, added to `taken`, or null when all 961 are taken. One draw
// from rng (rng.js: int(n)), then the next free one along, so the same stream
// gives the same handles in the same order.
export function newHandle(taken, rng) {
  if (!(taken instanceof Set)) throw new TypeError('newHandle: taken is the Set of handles already given in the arena');
  if (!rng || typeof rng.int !== 'function') throw new TypeError('newHandle: rng is a seeded stream (rng.js) with int(n)');
  let k = rng.int(HANDLES);
  for (let n = 0; n < HANDLES; n++, k = (k + 1) % HANDLES) {
    const h = handleAt(k);
    if (!taken.has(h)) {
      taken.add(h);
      return h;
    }
  }
  return null;
}

// ---- The join snapshot (5.9) -----------------------------------------------------
// Everything a client needs to draw the arena as it stands and play on from
// it, for the player `id` (an identity seated in the fight): on a join, on a
// resume, and after a slow socket drains. It is read from the fight as it
// stands, so the caller brings the fight up to `now` first (fight.join and
// the runtime's step do). Positions are whole units: a tank or a minion is
// drawn from it and from the ticks, and a unit is far below a pixel; a
// shell's own numbers (its shot frame) stay exactly as the fight flew them.
//   boss.script  the fight's records (FightRecords), a copy: the client
//                builds its boss script from them and poses the boss where
//                the server does (5.8);
//   shells       the shot frame of every shell with a projectile still to
//                land, as it now stands (its re-tested ends included);
//   terrain      the dug stretches only (arena-ground.js encodeDug), over the
//                arena's untouched ground: an untouched arena sends [];
//   craters      the newest 32, for their scorch and embers (6.4);
//   events       the arena's recent events, the last 8 s (fight.js).
// A snap is never broadcast: it carries one player's own numbers (you, me).
export function snapFrame(fight, id, now) {
  if (!Number.isFinite(now)) throw new RangeError(`snapFrame: now must be a time in milliseconds, not ${String(now)}`);
  const me = fight.seatOf(id);
  // A snap for someone with no seat is the caller's fault; the message never
  // repeats the identity, which may reach a log.
  if (!me) throw new Error(`snapFrame: arena ${fight.idx} has no seat for that identity`);
  const rec = fight.rec;
  const merge = fight.merge;
  return {
    type: 'wb', op: 'snap', ev: fight.evId, arena: fight.idx, arenaId: fight.arena, bossId: fight.bossId, lv: fight.level, seed: rec.seed, now,
    clock: { startAt: fight.startAt, pausedMs: fight.pausedMs, endsAt: fight.endsAt, pause: fight.pause },
    boss: {
      max: fight.boss.max, hp: fight.boss.hp, phase: fight.phase, phaseAt: fight.phaseAt, size: fight.crowd.size,
      mega: fight.mega, megaAt: rec.megaAt, xm: merge ? merge.xm : null, gen: rec.gen, script: structuredClone(rec),
    },
    you: { h: me.h, lane: me.lane, side: me.side },
    // As the fight's own you frame has them: the reload's end (0 before a
    // first shot), the fuel in whole units, a stun only while it lasts.
    me: {
      ammo: { ...me.ammo }, cdUntil: me.lastFireAt === null ? 0 : me.lastFireAt + COOLDOWN_MS, fuel: Math.floor(me.fuel),
      hp: me.hp, alive: me.alive, respawnAt: me.respawnAt, stun: me.stunUntil > now ? me.stunUntil : 0,
    },
    players: fight.seats().map((s) => [s.h, s.name, s.skin, s.side, s.lane, Math.round(s.x), s.facing, s.aim, s.hp, s.alive, s.sq]),
    minions: fight.minions().map((m) => ({ id: m.id, kind: m.kind, x: Math.round(m.x), y: Math.round(m.y) })),
    crates: fight.crates(),
    shells: fight.shells().map((s) => s.frame),
    terrain: encodeDug(fight.terrain, baseTerrain(fight.arena).terrain, SNAP_STEP),
    craters: fight.craters(),
    tally: fight.tally,
    events: fight.events(now),
  };
}

// ---- The tick (5 Hz; 5.9) --------------------------------------------------------
// Each arena's tick: its time, the tanks that moved in the last second as
// [h, x, f, a] (every tank when `full`, which the runtime asks for every
// 2 s), the boss's health, the clock's end, and every live minion as
// [id, x, y] (at most 10, 5.12). Minions are the server's own (5.8), and no
// other frame says where one is between its spawn and its downing.
//
// "Moved" is what the ticks themselves have seen: each tick keeps, per arena,
// where each tank stood, faced and aimed, and when that last changed; a tank
// is a mover until a whole second after the tick that saw it change. A tank
// a tick has not seen before (it has just sat down, or come back) is a mover.
// So a socket that skipped a tick (5.12) still has every tank that moved,
// from the next ones, and a full tick heals anything older.
const seen = new WeakMap();         // fight -> Map(h -> {x, f, a, at})

export function tickFrame(fight, now, full) {
  if (!Number.isFinite(now)) throw new RangeError(`tickFrame: now must be a time in milliseconds, not ${String(now)}`);
  const was = seen.get(fight) || new Map();
  const next = new Map();
  const m = [];
  for (const s of fight.seats()) {
    const x = Math.round(s.x), f = s.facing, a = s.aim;
    const p = was.get(s.h);
    const at = p && p.x === x && p.f === f && p.a === a ? p.at : now;
    next.set(s.h, { x, f, a, at });
    if (full || now - at < MOVED_MS) m.push([s.h, x, f, a]);
  }
  seen.set(fight, next);
  return {
    type: 'wb', op: 'tick', t: now, m, all: full ? 1 : 0, hp: fight.boss.hp, endsAt: fight.endsAt,
    mn: fight.minions().map((q) => [q.id, Math.round(q.x), Math.round(q.y)]),
  };
}

// ---- The state (5.9; house rule 28) ----------------------------------------------
// The live boss as a join would meet it: its level, boss and arena, whether
// the arena a join would use has merged and when its clock ends, the players
// in every arena, and whether there is no room anywhere. Exactly these seven,
// whatever else the info holds.
export function liveFields(info) {
  const { lv, boss, arena, mega, ends, players, full } = info;
  return { lv, boss, arena, mega, ends, players, full };
}

// The one state frame. The level, the boss and the arena are in it only
// through `live`, and live is only ever the live event's info: before the
// spawn every player is told the time and nothing else (2.2). A developer is
// told the level of their own test boss, and App Review only its role (5.11);
// a role this file does not know is told nothing. next is the next spawn in
// server ms, or null when none is known.
export function stateFrame({ on, next, live, dev, now }) {
  // Every state carries the server's time, which the clients keep their
  // offset from (6.14); one built without it would go out with no now at all.
  if (!Number.isFinite(now)) throw new RangeError(`stateFrame: now must be a time in milliseconds, not ${String(now)}`);
  return {
    type: 'wb', op: 'state', on: !!on, next: Number.isFinite(next) ? next : null,
    live: live ? liveFields(live) : null,
    ...(dev && dev.role === 'dev' ? { dev: { role: 'dev', lv: dev.lv, boss: dev.boss, arena: dev.arena } } : {}),
    ...(dev && dev.role === 'review' ? { dev: { role: 'review' } } : {}),
    now,
  };
}

// ---- Sending, backpressure and the process budget (5.9, 5.12) ------------------------
// createOut({ budget: {hi, lo}, onDetach }) is the one sender for every World
// Boss socket of the process:
//   arena(sockets, frame)  a frame for everyone in an arena, turned into text
//                          once (and not at all when no socket takes it);
//   one(ws, frame)         a player's own frame (you, endYou, snap, a notice);
//   drained(ws)            true once, when a seated socket that went past
//                          96 KB is below 32 KB again: the caller sends it a
//                          fresh snap (through one; any snap sent pays what
//                          is owed);
//   forget(ws)             the socket no longer has a seat in an arena;
//   sweep()                lets go every seated socket past 256 KB, then
//                          keeps the budget: when the seated sockets hold
//                          more than `hi` bytes between them, the largest are
//                          let go first until they hold under `lo`;
//   stats()                {framesSkipped, socketsDetached, outboundMB} for
//                          /health (5.13) and the developers' status (5.11).
// A socket is let go with close 4031 'slow', and onDetach(ws) is told, after
// the sweep, so the event can take it out of its arena (it keeps its seat for
// the disconnect hold, and a reconnect resumes with a snap). The runtime calls
// sweep often (S18); a socket past 256 KB is still sent every frame that
// changes state until then, as 5.12 says.
//
// The sweep, the budget and the snap owed are only ever about sockets seated
// in an arena. 5.12 lets a slow socket go "from its arena", and 5.14 has the
// server close no other socket. Every wb1 socket is sent the state, on its
// hello and at each broadcast, and a ping or a record is answered with no
// seat at all; that same connection may be in a normal match, whose room
// frames fill its buffer, and a 4031 there would end the match. A socket is
// seated by the snap that seats it: a snap is built only for an identity with
// a seat (snapFrame), and every join and every resume sends one. It stays
// seated until it is let go, it is found closed, or the caller forgets it.
// The event and the runtime call forget(ws) wherever a socket stops having a
// seat in an arena: it left, for whatever reason (a leave, a room, a squad,
// an identity change, idle removal), a second socket took its seat over, its
// arena closed, or it closed. A forgotten socket is still sent what it is
// sent; it is only out of the sweep, the budget and the snap owed.
//
// A socket is anything with ws's readyState (1 is open), bufferedAmount,
// send(text) and close(code, reason). Only an open socket is sent anything,
// and one let go is never sent anything again, whatever its readyState says.
export function createOut({ budget = { hi: 32 << 20, lo: 24 << 20 }, onDetach = null } = {}) {
  const hi = budget && budget.hi, lo = budget && budget.lo;
  if (!(Number.isFinite(hi) && Number.isFinite(lo) && lo > 0 && hi > lo)) {
    throw new RangeError('createOut: budget is {hi, lo} in bytes, with hi above lo above 0');
  }
  if (onDetach !== null && typeof onDetach !== 'function') throw new TypeError('createOut: onDetach is a function, or absent');

  const seated = new Set();         // open sockets seated in an arena: the sweep's, the budget's and the stats'
  const needsSnap = new WeakSet();  // seated, went past 96 KB: a fresh snap is owed once it drains
  const snapping = new WeakSet();   // a fresh snap is still in its buffer
  const gone = new WeakSet();       // let go: never sent anything again
  let framesSkipped = 0;
  let socketsDetached = 0;

  const buffered = (ws) => Number(ws.bufferedAmount) || 0;
  // Open and not let go; a socket that is neither is forgotten here.
  function reachable(ws) {
    if (ws && ws.readyState === 1 && !gone.has(ws)) return true;
    if (ws) seated.delete(ws);
    return false;
  }
  // A socket's buffer, read whenever it is sent to or asked after. Past
  // 96 KB a seated socket is owed a fresh snap (one with no seat has no
  // arena to be shown afresh), except while the last snap sent is still in
  // the buffer (until the buffer is next seen under 32 KB): that snap is the
  // fresh state, every frame that changes state follows it, and only ticks
  // and pops wait behind it. A snap late in a fight is larger than 64 KB, so
  // a socket just under 32 KB is past 96 KB with the snap alone; owing a new
  // one for that would send it snap after snap, one each time it drained.
  function look(ws) {
    const b = buffered(ws);
    if (b < DRAINED_BELOW) snapping.delete(ws);
    else if (b > COSMETIC_SKIP && seated.has(ws) && !snapping.has(ws)) needsSnap.add(ws);
    return b;
  }
  // Whether this socket takes a frame of this op now.
  function takes(ws, op) {
    const b = look(ws);
    if (op === 'tick') return b <= TICK_SKIP;
    if (COSMETIC.has(op)) return b <= COSMETIC_SKIP;
    return true;
  }
  // ws only throws from send while it is still connecting, which reachable()
  // already rules out; were one to throw, it costs that socket the frame and
  // never the rest of a broadcast.
  function put(ws, text) {
    try { ws.send(text); } catch {}
  }
  // A frame is an object with its op; anything else is a fault in the
  // caller, and would reach the clients as the text "null" or a bare number.
  function checked(frame, what) {
    if (!frame || typeof frame !== 'object') throw new TypeError(`createOut ${what}: a frame is an object, not ${String(frame)}`);
    return frame.op;
  }
  function detach(ws, list) {
    gone.add(ws);
    seated.delete(ws);
    needsSnap.delete(ws);
    socketsDetached++;
    try { ws.close(SLOW_CODE, SLOW_WHY); } catch {}
    list.push(ws);
  }

  return {
    arena(sockets, frame) {
      const op = checked(frame, 'arena');
      let text = null;
      for (const ws of sockets) {
        if (!reachable(ws)) continue;
        if (!takes(ws, op)) { framesSkipped++; continue; }
        if (text === null) text = JSON.stringify(frame);
        put(ws, text);
      }
    },
    one(ws, frame) {
      const op = checked(frame, 'one');
      if (!reachable(ws)) return;
      if (!takes(ws, op)) { framesSkipped++; return; }
      put(ws, JSON.stringify(frame));
      // A snap sent for any reason (a join, a resume, a drain) seats the
      // socket, pays the snap owed, and its own bytes owe none (look).
      if (op === 'snap') {
        seated.add(ws);
        needsSnap.delete(ws);
        snapping.add(ws);
      }
    },
    drained(ws) {
      if (!reachable(ws)) return false;
      const b = look(ws);
      if (!needsSnap.has(ws) || b >= DRAINED_BELOW) return false;
      needsSnap.delete(ws);
      return true;
    },
    // Idempotent, and harmless for a socket never seated: the caller calls it
    // wherever a seat ends, without asking whether the sender knew of one.
    forget(ws) {
      seated.delete(ws);
      needsSnap.delete(ws);
    },
    sweep() {
      const letGo = [];
      for (const ws of [...seated]) if (reachable(ws) && buffered(ws) > DETACH_PAST) detach(ws, letGo);
      let total = 0;
      for (const ws of seated) total += buffered(ws);
      if (total > hi) {
        const largest = [...seated].sort((p, q) => buffered(q) - buffered(p));
        for (const ws of largest) {
          if (total < lo) break;
          total -= buffered(ws);
          detach(ws, letGo);
        }
      }
      if (onDetach) for (const ws of letGo) onDetach(ws);
    },
    stats() {
      let total = 0;
      for (const ws of [...seated]) if (reachable(ws)) total += buffered(ws);
      return { framesSkipped, socketsDetached, outboundMB: Math.round((total / 1048576) * 100) / 100 };
    },
  };
}
