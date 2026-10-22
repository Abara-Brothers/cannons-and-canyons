// One World Boss arena's fight (Plan S task S5; spec 2.5, 2.18, 5.4, 5.5,
// 5.6; the plan's R12 and R21).
//
// An arena is one boss and up to 50 tanks on their two bands, on its own
// clock: a 3 s entrance, then 10:00 of fighting, then the end. This file
// keeps everything that happens in it: the states, the clock, the seats and
// their lanes, each player's reload, driving and fuel, a destroyed tank's
// respawn, idling out and the disconnect hold. Later tasks add the shots and
// their arrivals (S6), damage and the final blow (S7), the crowd and the merge
// (S8), the boss's attacks (S9), minions and crates (S10), the end card (S11)
// and the restart snapshot (S18), all in this same fight.
//
// Pure, like the rest of the fight code: it never reads a clock and never
// draws an unseeded number. Every call is given `now`, and the fight is a
// function of its seed, its inputs and the times it is given, so the live
// event, the developer test arenas and the tuning harness all run this same
// code, and a suite runs a ten-minute fight on a virtual clock in
// milliseconds. Whatever is due by `now` (a drive tick, a respawn, an idle
// player, an expired disconnect hold, the clock) runs first, in time order,
// before the input given with it; step(now) runs only that.
//
// createFight({ level, idx, seed, openAt, tuning, script, volumes, out, test })
//   level    1-5; it names the boss and so the arena (wb-const's BOSSES);
//   idx      this arena's number in its event (1-6);
//   seed     every random draw of this arena comes from it (rng.js);
//   openAt   the moment the arena opens: the entrance runs from here;
//   tuning   server/worldboss/tuning.json, for the crowd and the boss (S8, S9);
//   script, volumes   the boss script module and its hit volumes (S6);
//   out(frame, to)    sends a frame, to one identity or (to null) to the arena;
//   test     a developer test arena (S14).
//
// Frames are the protocol's own ({type: 'wb', op, ...}, spec 5.9), whole as
// they go on the wire. A player-facing frame never carries an identity, a
// squad key or an account id: players are their two-character handles here,
// and a squad is a small number.

import { surfaceAt, LOADOUT_POOL, AIM_MIN, AIM_MAX } from '../../public/game-core.js';
import { band, baseTerrain, laneX } from '../../public/wb/arena-ground.js';
import {
  BOSSES, ENTRANCE_MS, CLOCK_MS, ESCAPE_MS, COOLDOWN_MS, COOLDOWN_TOL_MS, ARENA_CAP,
  FUEL_MAX, FUEL_REFILL, FUEL_IDLE_MS, DRIVE_TICK_MS, DRIVE_STEP, TANK_HP,
  RESPAWN_MS, IDLE_MS, DISCONNECT_HOLD_MS, SPECIALS, SPECIAL_SHOTS, SPECIAL_EXCLUDED, WB_SKINS,
} from '../../public/wb/wb-const.js';
import { makeRng } from './rng.js';
import { pickSide, pickLanes, laneSafe } from './lanes.js';

// ---- Fixed rules ----------------------------------------------------------------
// R12: a respawn with no safe lane looks again every 500 ms, and after 5 s
// puts the tank in its own lane anyway, so a run of markers can hold a player
// out for a moment but never for long.
const RESPAWN_RETRY_MS = 500;
const RESPAWN_WAIT_MS = 5000;
// R21: one step runs every timer due by its `now`, in time order, but never
// more than this many. A timer that re-arms itself at the same moment would
// otherwise hang the whole server's event loop; it throws instead, the way
// the solo_hold suite's fake clock does, so the fault is found, not hidden.
const STEP_MAX = 10000;
// 4.2: a player counts as active with an accepted fire in the last 60 s.
const ACTIVE_MS = 60000;
// The protocol's handle alphabet (5.9): no 0/O, 1/I/L, so a handle read off a
// card can be said and typed back without a mix-up. 31 x 31 = 961 handles.
const HANDLE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const HANDLES = HANDLE_ABC.length * HANDLE_ABC.length;
// fire's `a` is the angle in tenths of a degree, an integer (5.9), over the
// game's whole aim range.
const AIM_LO = AIM_MIN * 10;
const AIM_HI = AIM_MAX * 10;
// The weapons a World Boss fire may name: the Cannon, unlimited, and the
// Armoury pool without the Earthworks wall and the Teleport (2.5). Anything
// else (the Nuke, the Railgun, a boss's own weapon, a made-up id) is bad
// input, never a weapon with no shots left.
const SPECIAL_IDS = new Set(LOADOUT_POOL.filter((w) => !SPECIAL_EXCLUDED.includes(w)));
const FIRE_WEAPONS = new Set(['cannon', ...SPECIAL_IDS]);
const LEAVE_WHY = new Set(['leave', 'idle', 'gone', 'identity', 'moved']);

// The boss of a level. A level that names no boss is a bug in the caller.
function bossOf(level) {
  const id = Object.keys(BOSSES).find((b) => BOSSES[b].level === level);
  if (!id) throw new RangeError(`createFight: level is 1-5, not ${String(level)}`);
  return id;
}

// A band's stretches a tank can drive along, [from, to] in world x, ends
// included: the band cut at each of its gaps (Skyline's roof gaps). A tank
// stays on the stretch it stands on; it never crosses a gap (5.4, 5.6).
function stretchesOf(b) {
  const gaps = [...b.gaps].sort((p, q) => p[0] - q[0]);
  const out = [];
  let from = b.x0;
  for (const [g0, g1] of gaps) { out.push([from, g0]); from = g1; }
  out.push([from, b.x1]);
  return out;
}

// A player's specials: the first three eligible weapons of their rack, two
// shots each (2.5). The event checks the rack before it gets here (S14); this
// keeps only weapons the fight knows, so a bad rack can never become a weapon
// with unlimited or negative shots.
function rackAmmo(rack) {
  const ammo = {};
  if (!Array.isArray(rack)) return ammo;
  for (const w of rack) {
    if (Object.keys(ammo).length >= SPECIALS) break;
    if (SPECIAL_IDS.has(w) && !Object.prototype.hasOwnProperty.call(ammo, w)) ammo[w] = SPECIAL_SHOTS;
  }
  return ammo;
}

export function createFight({ level, idx, seed, openAt, tuning, script, volumes, out, test = false }) {
  const bossId = bossOf(level);
  const arena = BOSSES[bossId].arena;
  if (!Number.isInteger(idx) || idx < 1) throw new RangeError(`createFight: idx is 1 or more, not ${String(idx)}`);
  if (!Number.isFinite(openAt)) throw new RangeError(`createFight: openAt must be a time in milliseconds, not ${String(openAt)}`);
  if (typeof out !== 'function') throw new TypeError('createFight: out(frame, to) is required');
  const rng = makeRng(seed);                 // throws on a seed that is not a safe whole number
  const handleRng = rng.fork('handles');

  // ---- The clock (2.6, 5.5) ------------------------------------------------------
  // The arena opens with its 3 s entrance, then its own 10:00 clock runs.
  // pausedMs is every pause so far; only the merge pauses it (S8), so it is 0
  // until then, and endsAt moves with it.
  const startAt = openAt + ENTRANCE_MS;
  const pausedMs = 0;
  const endsAt = () => startAt + CLOCK_MS + pausedMs;
  let state = 'open';
  let closeAt = null;        // when 'ending' turns 'closed'
  let t = openAt;            // the fight's own time: everything due by it has run

  // What the boss script reads (Shared shapes: FightRecords). Phases, sizes,
  // attacks and the merge are recorded by the tasks that make them (S8, S9).
  const rec = { seed, openAt, startAt, size: [], phases: [], attacks: [], megaAt: null, end: null, gen: 0 };

  // The ground tanks stand on: this arena's own copy of the untouched
  // heightmap, which the shots will dig (S6). The floor never changes, so the
  // shared one is read as it is.
  const terrain = Int16Array.from(baseTerrain(arena).terrain);
  const STRETCHES = { [-1]: stretchesOf(band(arena, -1)), [1]: stretchesOf(band(arena, 1)) };

  const seats = new Map();      // identity -> seat, in the order they sat down
  const left = new Map();       // identity -> what the fight keeps of a player who left
  const handles = new Set();    // every handle given out in this arena, kept or gone
  const squadNos = new Map();   // squad key -> its number in this arena

  // ---- Handles and squad numbers (5.9) -------------------------------------------
  // A handle is random and never given twice in one arena, even after its
  // player leaves: a report or a block names a player by it until 30 minutes
  // after the end (S14), so it must mean one person for the arena's whole
  // life. A player who comes back gets their own handle again.
  const handleAt = (k) => HANDLE_ABC[Math.floor(k / HANDLE_ABC.length)] + HANDLE_ABC[k % HANDLE_ABC.length];
  function newHandle() {
    if (handles.size >= HANDLES) return null;
    let k = handleRng.int(HANDLES);
    while (handles.has(handleAt(k))) k = (k + 1) % HANDLES;   // ends: a handle is free
    const h = handleAt(k);
    handles.add(h);
    return h;
  }
  // A squad is shown as a small number, in order of first appearance, never
  // its code: a squad code lets anyone join that squad, and a stranger in a
  // public fight must never learn it (5.9).
  function squadNo(key) {
    if (key == null) return null;
    if (!squadNos.has(key)) squadNos.set(key, squadNos.size + 1);
    return squadNos.get(key);
  }

  // ---- Is a lane safe right now (5.5, R7) -----------------------------------------
  // The live markers are those of every attack still to land, shown or not; a
  // second record with the same id replaces the first (R8), and a cancelled
  // attack (R17) lays nothing. The tanks are the other living tanks on that
  // side, each with its own lane, so lanes.js can tell a tank at home from one
  // that drove there.
  function liveMarkers() {
    const byId = new Map();
    for (const a of rec.attacks) byId.set(a.id, a);
    const marks = [];
    for (const a of byId.values()) if (!a.cancel && a.impactAt > t) marks.push(...a.markers);
    return marks;
  }
  function safeLane(side, n, except) {
    const tanks = [];
    for (const s of seats.values()) if (s !== except && s.alive && s.side === side) tanks.push({ h: s.h, x: s.x, lane: s.lane });
    return laneSafe({ arena, side, n, markers: liveMarkers(), minions: [], tanks });
  }
  function lanesTaken(side) {
    const taken = new Set();
    for (const s of seats.values()) if (s.side === side) taken.add(s.lane);
    return taken;
  }

  // ---- Fuel (2.5, 5.6) ------------------------------------------------------------
  // A full tank drives 4,500 units, one fuel a unit. Once the drive has been
  // let go for 800 ms, fuel comes back at 900 a second. While the drive is
  // held, fuel only goes down, a tick at a time. The refill is worked out from
  // where it started (fuelBase at releasedAt), never added up step by step, so
  // however often the fight is stepped the tank holds exactly the same fuel.
  function settleFuel(s) {
    if (s.d !== 0) return;
    const since = t - s.releasedAt - FUEL_IDLE_MS;
    s.fuel = since > 0 ? Math.min(FUEL_MAX, s.fuelBase + (since * FUEL_REFILL) / 1000) : s.fuelBase;
  }
  function release(s) {
    s.d = 0;
    s.nextDriveAt = null;
    s.fuelBase = s.fuel;
    s.releasedAt = t;
  }
  function setDrive(s, d) {
    if (d === s.d) return;
    settleFuel(s);
    if (d === 0) { release(s); return; }
    // A tick that is already running keeps its beat when the direction flips;
    // a tank standing still (or stopped at an end, out of fuel) starts again a
    // tick from now.
    if (s.d === 0 || s.nextDriveAt === null) s.nextDriveAt = t + DRIVE_TICK_MS;
    s.d = d;
  }

  // ---- Driving (5.6) ---------------------------------------------------------------
  // The game's own drive: 60 units every 45 ms tick along the tank's stretch
  // of band, on its ground. A tank stops at the end of its stretch (the band's
  // ends, the boss's stage, a roof gap) and when its fuel runs out; then it
  // waits for its player to drive again, rather than ticking on the spot. A
  // stunned tank (EMP Pulse, S9) keeps its drive held but does not move until
  // the stun ends, so letting go during a stun is never lost; its next tick is
  // the first one on its beat after the stun.
  function stretchOf(side, x) {
    let best = null, gap = Infinity;
    for (const r of STRETCHES[side]) {
      if (x >= r[0] && x <= r[1]) return r;
      const d = Math.min(Math.abs(x - r[0]), Math.abs(x - r[1]));
      if (d < gap) { best = r; gap = d; }
    }
    // Lanes and driving keep every tank on a stretch. Were one ever off them
    // all, it could drive only back toward the nearest one.
    return best;
  }
  function driveTick(s) {
    if (s.d === 0 || !s.alive) { s.nextDriveAt = null; return; }
    if (t < s.stunUntil) { s.nextDriveAt = t + DRIVE_TICK_MS * Math.ceil((s.stunUntil - t) / DRIVE_TICK_MS); return; }
    const [a, b] = stretchOf(s.side, s.x);
    const room = s.d > 0 ? b - s.x : s.x - a;
    const len = Math.min(DRIVE_STEP, Math.floor(s.fuel), room);
    if (!(len > 0)) { s.nextDriveAt = null; return; }
    s.x += s.d * len;
    s.y = surfaceAt(terrain, s.x);
    s.fuel -= len;
    s.nextDriveAt = t + DRIVE_TICK_MS;
  }

  // ---- The reload (5.6, answer 21) --------------------------------------------------
  // cdUntil is when the next fire will be taken, which the client's ring runs
  // to (6.14); 0 before a player's first shot.
  const cdUntil = (s) => (s.lastFireAt === null ? 0 : s.lastFireAt + COOLDOWN_MS);

  // A player's own state, private: their specials, reload, fuel and stun, and
  // their health when it has just changed.
  function you(s, more) {
    settleFuel(s);
    return { type: 'wb', op: 'you', ammo: { ...s.ammo }, cdUntil: cdUntil(s), fuel: Math.floor(s.fuel), stun: s.stunUntil > t ? s.stunUntil : 0, ...more };
  }

  // ---- Seats (5.5, 5.6) --------------------------------------------------------------
  // Where a joining player sits. A player coming back takes their own lane
  // again while it is free (2.18). Otherwise the side is their squad's while
  // it has a free lane, else the side with fewer players (left on a tie); the
  // lane is the free lane nearest the boss, or for a squad mate the free lane
  // beside the squad (lanes.js). A lane under a marker, near a minion or with a
  // tank parked on it is passed over for now.
  function placeFor(squad, back) {
    if (back && !lanesTaken(back.side).has(back.lane)) return { side: back.side, lane: back.lane };
    let squadSide = null;
    const mates = [];
    if (squad != null) {
      for (const s of seats.values()) {
        if (s.squad !== squad) continue;
        if (squadSide === null) squadSide = s.side;     // the side its first member sat on
        mates.push(s);
      }
    }
    const count = { [-1]: 0, [1]: 0 };
    for (const s of seats.values()) count[s.side]++;
    const side = pickSide({ seated: [count[-1], count[1]], held: [0, 0], squadSide });
    const near = mates.filter((s) => s.side === side).map((s) => s.lane);
    const lanes = pickLanes({ arena, side, taken: lanesTaken(side), count: 1, near: near.length ? near : null, safe: (sd, n) => safeLane(sd, n, null) });
    return lanes ? { side, lane: lanes[0] } : null;
  }

  // The tank a player sits down in. A new player's is whole. A player coming
  // back finds theirs as they left it, so leaving and joining again is never
  // a way to skip a respawn, mend a tank, fill it up or shake off a stun: a
  // tank still waiting out its 10 s comes back destroyed on the same timer,
  // its 5 s fallback still counted from when it was destroyed (R12); a living
  // one keeps its health and its stun, and its fuel refills from when its
  // drive was let go, as if it had stood parked. Only a tank whose respawn
  // fell due while its player was away comes back whole, as that respawn
  // would have left it.
  function tankFor(back) {
    if (back && (back.alive || back.respawnAt > t)) {
      const { hp, alive, diedAt, respawnAt, fuelBase, releasedAt, stunUntil } = back;
      return { hp, alive, diedAt, respawnAt, fuelBase, releasedAt, stunUntil };
    }
    return { hp: TANK_HP, alive: true, diedAt: null, respawnAt: null, fuelBase: FUEL_MAX, releasedAt: t, stunUntil: 0 };
  }

  function seatUp(p, back, side, lane, h) {
    const x = laneX(arena, side, lane);
    const tank = tankFor(back);
    const s = {
      id: p.id, h, name: p.name == null ? null : p.name, skin: WB_SKINS.includes(p.skin) ? p.skin : 'olive',
      squad: p.squad == null ? null : p.squad, sq: squadNo(p.squad), bot: !!p.bot,
      side, lane, x, y: surfaceAt(terrain, x), facing: -side, aim: 450,
      hp: tank.hp, alive: tank.alive, diedAt: tank.diedAt, respawnAt: tank.respawnAt,
      fuel: tank.fuelBase, fuelBase: tank.fuelBase, releasedAt: tank.releasedAt, d: 0, nextDriveAt: null, stunUntil: tank.stunUntil,
      // A player who left and came back keeps their specials as they were,
      // their reload and their numbers (2.18), so leaving is never a way to
      // refill a rack or skip a reload.
      ammo: back ? { ...back.ammo } : rackAmmo(p.rack),
      lastFireAt: back ? back.lastFireAt : null,
      firedAt: back ? back.firedAt : null,
      lastInputAt: t, connected: true, discAt: null, seatedAt: t,
      totals: back ? back.totals : {
        damage: 0, parts: 0, shots: 0, hits: 0, weak: 0, volleys: 0, minions: 0, deaths: 0,
        joinedAt: t, firstShotAt: null, secondsIn: 0,
      },
    };
    settleFuel(s);
    seats.set(s.id, s);
    left.delete(s.id);
    return s;
  }

  // A seat goes: its player left, idled out, stayed away past the hold, or
  // their socket changed identity or moved (S14). Their numbers stay in the
  // left list for the card (S11) and for their coming back, and so does their
  // tank as it stands (tankFor): a drive still held is let go here, so its
  // fuel refills from the moment the seat went. The arena is told who went;
  // only the leaver is told why.
  function unseat(s, why) {
    s.totals.secondsIn += (t - s.seatedAt) / 1000;
    seats.delete(s.id);
    const held = s.d !== 0;
    left.set(s.id, {
      id: s.id, h: s.h, name: s.name, skin: s.skin, squad: s.squad, side: s.side, lane: s.lane,
      totals: s.totals, lastFireAt: s.lastFireAt, firedAt: s.firedAt, ammo: s.ammo,
      hp: s.hp, alive: s.alive, diedAt: s.diedAt, respawnAt: s.respawnAt, stunUntil: s.stunUntil,
      fuelBase: held ? s.fuel : s.fuelBase, releasedAt: held ? t : s.releasedAt,
    });
    out({ type: 'wb', op: 'left', h: s.h }, null);
    out({ type: 'wb', op: 'left', h: s.h, why }, s.id);
  }

  // ---- Destroyed and back (5.5, 5.6, R12) ----------------------------------------------
  function destroy(s) {
    s.hp = 0;
    s.alive = false;
    s.diedAt = t;
    s.respawnAt = t + RESPAWN_MS;
    settleFuel(s);
    release(s);
    s.totals.deaths++;
    out(you(s, { hp: 0, alive: false, respawnAt: s.respawnAt }), s.id);
  }

  // 10 s after it was destroyed, a tank comes back on its own side: in its own
  // lane when that is safe, else in the safe free lane nearest it. pickLanes
  // gives an unsafe lane when no free lane is safe (a join is never refused
  // for a marker), so the lane it gives is tested again here: with none safe
  // the tank waits and looks again every 500 ms, and 5 s on it comes back in
  // its own lane whatever is there. The lane stays the seat's own wherever
  // the tank comes back; the respawn frame names the lane it stands at.
  function respawn(s) {
    let lane = null;
    if (safeLane(s.side, s.lane, s)) lane = s.lane;
    else {
      const safe = (sd, n) => safeLane(sd, n, s);
      const pick = pickLanes({ arena, side: s.side, taken: lanesTaken(s.side), count: 1, near: [s.lane], safe });
      if (pick && safe(s.side, pick[0])) lane = pick[0];
      else if (t - s.diedAt - RESPAWN_MS >= RESPAWN_WAIT_MS) lane = s.lane;
    }
    if (lane === null) { s.respawnAt = t + RESPAWN_RETRY_MS; return; }
    s.x = laneX(arena, s.side, lane);
    s.y = surfaceAt(terrain, s.x);
    s.facing = -s.side;
    s.hp = TANK_HP;
    s.alive = true;
    s.diedAt = null;
    s.respawnAt = null;
    s.stunUntil = 0;
    s.fuel = FUEL_MAX;
    release(s);
    out({ type: 'wb', op: 'respawn', h: s.h, x: s.x, lane }, null);
    out(you(s, { hp: s.hp, alive: true }), s.id);
  }

  // ---- The arena's states (5.5) ------------------------------------------------------
  // open (the 3 s entrance) -> fighting -> ending -> closed. Nobody fires in
  // the entrance, and the boss does nothing in it. At 0:00 a boss still alive
  // escapes: the arena plays the escape for 3 s and closes. The defeat, the
  // card and the end frames are S11's.
  function escape() {
    state = 'ending';
    rec.end = { kind: 'escape', at: t };
    rec.gen++;               // an end record moves the boss (ruling RL-7)
    closeAt = t + ESCAPE_MS;
  }

  // ---- Bringing the fight up to a moment (R21) ----------------------------------------
  // Everything due by `now` runs in time order: the arena's clock first, then
  // each seat in the order it sat down, and within a seat its disconnect hold,
  // its idling out, then its respawn or drive tick. An earlier `now` than the
  // fight has reached changes nothing: the fight's time never runs backwards.
  function nextDue() {
    let at = Infinity, run = null;
    const consider = (when, fn) => { if (when !== null && when < at) { at = when; run = fn; } };
    if (state === 'open') consider(startAt, () => { state = 'fighting'; });
    else if (state === 'fighting') consider(endsAt(), escape);
    else if (state === 'ending') consider(closeAt, () => { state = 'closed'; });
    if (state !== 'closed') {
      for (const s of seats.values()) {
        if (!s.connected) consider(s.discAt + DISCONNECT_HOLD_MS, () => unseat(s, 'gone'));
        consider(s.lastInputAt + IDLE_MS, () => {
          out({ type: 'wb', op: 'idle' }, s.id);
          unseat(s, 'idle');
        });
        if (!s.alive) consider(s.respawnAt, () => respawn(s));
        else consider(s.nextDriveAt, () => driveTick(s));
      }
    }
    return run ? { at, run } : null;
  }
  function advance(now) {
    if (!Number.isFinite(now)) throw new RangeError(`fight ${idx}: now must be a time in milliseconds, not ${String(now)}`);
    for (let n = 0; ; n++) {
      const due = nextDue();
      if (!due || due.at > now) break;
      if (n >= STEP_MAX) throw new Error(`fight ${idx}: more than ${STEP_MAX} timers due by ${now}: one of them re-arms itself without moving on`);
      if (due.at > t) t = due.at;
      due.run();
    }
    if (now > t) t = now;
    for (const s of seats.values()) settleFuel(s);
  }

  // ---- What happens to tanks from outside the players' inputs ---------------------------
  // The boss's attacks (S9) destroy and stun tanks and lay markers through
  // these, at the fight's own time; until S9 the suites use them to stand in
  // for the boss.
  //   damageTank(id, dmg, src) -> { dmg /* taken, never past 0 */, hp, dead } | null
  //   stun(id, ms)             the tank does not drive until ms from now
  //   addRecord(a)             an attack record (Shared shapes: AttackRecord);
  //                            its markers are live until impactAt. S9 adds the
  //                            boss script, gen and the atk frame.
  const hooks = Object.freeze({
    damageTank(id, dmg, src) {
      if (!(Number.isFinite(dmg) && dmg >= 0)) throw new RangeError(`fight ${idx} damageTank: dmg is a number of 0 or more, not ${String(dmg)}`);
      const s = seats.get(id);
      if (!s || !s.alive) return null;
      const taken = Math.min(s.hp, dmg);
      s.hp -= taken;
      if (s.hp <= 0) destroy(s);
      return { dmg: taken, hp: s.hp, dead: !s.alive };
    },
    stun(id, ms) {
      if (!(Number.isFinite(ms) && ms >= 0)) throw new RangeError(`fight ${idx} stun: ms is a number of 0 or more, not ${String(ms)}`);
      const s = seats.get(id);
      if (s && s.alive) s.stunUntil = Math.max(s.stunUntil, t + ms);
    },
    addRecord(a) {
      if (!a || !Array.isArray(a.markers) || !Number.isFinite(a.impactAt)) throw new TypeError(`fight ${idx} addRecord: an attack record has markers and an impactAt`);
      rec.attacks.push(a);
    },
  });

  // ---- The fight ------------------------------------------------------------------------
  const fight = {
    get state() { return state; },
    get idx() { return idx; },
    get level() { return level; },
    get rec() { return rec; },
    get bossId() { return bossId; },
    get arena() { return arena; },
    get test() { return !!test; },
    get startAt() { return startAt; },
    get endsAt() { return endsAt(); },
    get pausedMs() { return pausedMs; },
    // Everyone who sat in this arena and is not seated now, with their
    // numbers, for the card (S11) and the snapshot (S18).
    get left() { return [...left.values()]; },
    hooks,

    step(now) { advance(now); },

    // A seat for an identity: { ok: true, h, side, lane }, or { ok: false,
    // why } with why 'closed' (the fight is over), 'full' (50 seated) or
    // 'side' (no lane free on the side it would take). An identity already
    // seated here keeps its seat, and joining again counts as coming back
    // from a disconnect.
    join(p, now) {
      advance(now);
      if (!p || typeof p.id !== 'string' || !p.id) throw new TypeError(`fight ${idx} join: an identity is required`);
      if (state === 'ending' || state === 'closed') return { ok: false, why: 'closed' };
      const had = seats.get(p.id);
      if (had) {
        had.connected = true;
        had.discAt = null;
        return { ok: true, h: had.h, side: had.side, lane: had.lane };
      }
      if (seats.size >= ARENA_CAP) return { ok: false, why: 'full' };
      const back = left.get(p.id) || null;
      const spot = placeFor(p.squad, back);
      if (!spot) return { ok: false, why: 'side' };
      const h = back ? back.h : newHandle();
      if (h === null) return { ok: false, why: 'full' };
      const s = seatUp(p, back, spot.side, spot.lane, h);
      out({ type: 'wb', op: 'join', p: [s.h, s.name, s.skin, s.side, s.lane, s.x, s.facing, s.sq] }, null);
      return { ok: true, h: s.h, side: s.side, lane: s.lane };
    },

    leave(id, now, why) {
      if (!LEAVE_WHY.has(why)) throw new RangeError(`fight ${idx} leave: why is one of ${[...LEAVE_WHY].join(', ')}, not ${String(why)}`);
      advance(now);
      const s = seats.get(id);
      if (s) unseat(s, why);
    },

    // A lost connection keeps the seat for 60 s; the tank stays where it is
    // (it can still be destroyed, and it respawns). Its drive is let go: the
    // player cannot let go of it themselves.
    disconnect(id, now) {
      advance(now);
      const s = seats.get(id);
      if (!s || !s.connected) return;
      s.connected = false;
      s.discAt = t;
      setDrive(s, 0);
    },
    reconnect(id, now) {
      advance(now);
      const s = seats.get(id);
      if (!s) return false;
      s.connected = true;
      s.discAt = null;
      return true;
    },

    // A fire (5.6): { ok, cdUntil, why? }, and every answer, taken or refused,
    // is also sent to the player as you. The checks, in order: the input
    // itself, then the arena fighting ('paused' in the entrance and once it is
    // over), the tank alive, a shot left of a special, and the reload: taken
    // when now >= lastFireAt + 5,000 - 300, then lastFireAt = max(now,
    // lastFireAt + 5,000), so a frame that travelled faster than the last one
    // is not refused and the long-run rate never passes one shot every 5 s.
    // An identity with no seat here is answered 'input' and sent nothing: it
    // has no reload or specials here to tell.
    fire(id, shot, now) {
      advance(now);
      const s = seats.get(id);
      if (!s) return { ok: false, cdUntil: 0, why: 'input' };
      let why = null;
      if (!shot || typeof shot !== 'object') why = 'input';
      else {
        const { w, a, p, f } = shot;
        if (typeof w !== 'string' || !FIRE_WEAPONS.has(w)) why = 'input';
        else if (!Number.isInteger(a) || a < AIM_LO || a > AIM_HI) why = 'input';
        else if (!Number.isInteger(p) || p < 1 || p > 100) why = 'input';
        else if (f !== -1 && f !== 1) why = 'input';
        else if (state !== 'fighting') why = 'paused';
        else if (!s.alive) why = 'dead';
        else if (w !== 'cannon' && !(s.ammo[w] > 0)) why = 'ammo';
        else if (s.lastFireAt !== null && t < s.lastFireAt + COOLDOWN_MS - COOLDOWN_TOL_MS) why = 'reload';
      }
      if (why) {
        out(you(s), id);
        return { ok: false, cdUntil: cdUntil(s), why };
      }
      s.lastFireAt = s.lastFireAt === null ? t : Math.max(t, s.lastFireAt + COOLDOWN_MS);
      s.firedAt = t;
      if (shot.w !== 'cannon') s.ammo[shot.w]--;
      s.facing = shot.f;
      s.aim = shot.a;
      s.lastInputAt = t;
      s.totals.shots++;
      if (s.totals.firstShotAt === null) s.totals.firstShotAt = t;
      // The shell itself flies from here (S6).
      out(you(s), id);
      return { ok: true, cdUntil: cdUntil(s) };
    },

    // drive's d is -1, 0 or 1 (5.9); anything else is dropped. Every drive
    // frame counts as activity, the release included, so a player who is
    // driving is never idled out; a destroyed tank's drive moves nothing.
    drive(id, d, now) {
      advance(now);
      const s = seats.get(id);
      if (!s || (d !== -1 && d !== 0 && d !== 1)) return;
      s.lastInputAt = t;
      if (s.alive) setDrive(s, d);
    },

    // aim's a is kept for the ticks (S13); aiming is not activity.
    aim(id, a, now) {
      advance(now);
      const s = seats.get(id);
      if (s && Number.isInteger(a) && a >= AIM_LO && a <= AIM_HI) s.aim = a;
    },

    // Time left on this arena's clock: all 10:00 through the entrance, then
    // counting down to 0.
    clockLeft(now) { return Math.max(0, endsAt() - Math.max(now, startAt)); },

    // seated: every seat, a disconnected one in its hold included. active: of
    // those, connected and with an accepted fire in the last 60 s (4.2).
    counts(now) {
      let active = 0;
      for (const s of seats.values()) if (s.connected && s.firedAt !== null && now - s.firedAt < ACTIVE_MS) active++;
      return { seated: seats.size, active };
    },

    // A seat as it stands, for reading only; null when that identity has none.
    seatOf(id) { return seats.get(id) || null; },
    // Every seat, in the order they sat down.
    seats() { return [...seats.values()]; },
  };
  return fight;
}
