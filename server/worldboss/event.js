// One World Boss event (Plan S task S14; spec 2.3, 2.18, 5.5, 5.6, 5.9,
// 5.11, 5.12; the plan's R9 and R15, and its Review Focus 3).
//
// An event is one day's boss: the arenas it opens, the players who join it,
// and what it keeps of them across those arenas. One arena's fight is
// fight.js; this file is everything between the players' sockets and those
// fights:
//   - who a socket is (its identity, 5.6), and that one person holds one
//     seat and one reload in the whole event, whichever socket they use: a
//     second socket of the same identity takes the seat over, and a socket
//     whose identity changes leaves the seat to the identity it had;
//   - which arena a join goes to: back to the player's own arena, their
//     squad's, or the lowest-numbered open arena with room, else a fresh one
//     (a full-health boss on its own clock) while the event's first 10
//     minutes last, else none (2.3, 2.18, 5.5);
//   - the seats held for a squad's members on their way (5.5), and the six
//     seats an internet address may hold (5.6, R9);
//   - the frames each arena's fight sends, to the sockets of the players in
//     it, or to one player's socket;
//   - what the state frame says of the live boss (liveInfo, built into the
//     frame only by protocol.js's stateFrame, house rule 28), the players and
//     arenas /health counts, each arena's handles for Report and Block on
//     the score card for 30 minutes after its end (5.9), and the results the
//     runtime writes at the end (7.3);
//   - a developer's test arena (5.11): the same fight, private, never
//     counted or written, with its computer tanks, its forced merge and its
//     15-minute end.
//
// createEvent({ id, day, level, spawnAt, seed, now, mega, deps }) -> Event
//   id       the event's id (world_boss_events.id), a whole number above 0;
//   day      its Brisbane day, YYYY-MM-DD (the streak, R19);
//   level    1-5: the boss, and with it the arena (wb-const's BOSSES);
//   spawnAt  the spawn: arena 1 opens then, and new arenas open until
//            spawnAt + 10 minutes (pushed back by pausedMs, 5.10);
//   seed     arena 1's seed; every other arena's seed, and every computer
//            tank's, is drawn from it (rng.js), so an event repeats from it;
//   now      the moment it is made;
//   mega     a test event only: its fight is merged 20 s after it opens
//            (the developer's Mega form toggle, 2.15);
//   deps     what the event is given:
//     script, volumes, tuning   the boss script module, its hit volumes and
//                 tuning.json, for every fight (fight.js createFight);
//     out         protocol.js's createOut sender: arena(sockets, frame),
//                 one(ws, frame) and forget(ws);
//     identityOf(ws)  'u:<account id>' or 'r:<reservation id>', or null for a
//                 socket with neither (5.6);
//     nameOf(ws)  the name the player is shown under (at most 16, already
//                 filtered);
//     squadOf(ws)  {key, members: [{id, online}]} or null: the opaque squad
//                 key the fight numbers, and each member by identity, as
//                 identityOf gives it, with whether they are online now;
//     blockedBy(identity)  a promise of the Set of identities it has
//                 blocked (an endYou's blocked, 5.9);
//     loadRecord(identity) a promise of its world_boss_records row (R15):
//                 an object, or null when the read failed;
//     test        a developer's test event (5.11);
//     playedDays  the Set of Brisbane days that had an ended or finishing
//                 event (R19), for the card's streak;
//     nextAt()    optional: the next boss's spawn (server ms) or null, for
//                 an escape's card;
//     log(line)   where a refusal is logged (5.6); console.log by default.
//
// Event = {
//   join(ws, {rack, skin}, now)   answers the socket with snap, noid, busy
//                 {why: 'address'|'input'} or full; a socket whose seat a
//                 second socket takes is sent moved;
//   leave(ws, why, now)    why: 'leave', 'room' or 'squad' (the player left,
//                 or went to a room or a squad match: the seat goes), 'close'
//                 (the socket closed or was let go as slow: the seat is held
//                 60 s for a resume), 'identity' (the socket is someone else
//                 now: Review Focus 3);
//   input(ws, msg, now)    fire, drive, aim, ping (answered pong) and resume;
//   step(now)    brings every arena, every computer tank and the held seats
//                 up to now: the runtime calls it on its beat, and every call
//                 above makes it first;
//   liveInfo(now), players(now), over(now), arenas (the fights, arena 1
//   first), windowEndsAt, pausedMs, resolveHandle({arena, h}, now),
//   results(), crowd(n, now) (a test event's computer tanks)
// }
// The restart snapshot (snapshot, restore) is S18's, in this same file.
//
// Like the fight, the event never reads a clock or draws an unseeded number:
// every call is given its `now`, so a suite runs an event, its overflow and
// its squads on a virtual clock. Only two of its inputs come back later, the
// record read and the block read, and neither changes a fight: a record not
// back yet is shown as none on the card (R15), and a block read only fills
// the card's blocked list.

import { LOADOUT_POOL } from '../../public/game-core.js';
import {
  BOSSES, ARENA_CAP, ARENAS_MAX, ADDR_SEATS_MAX, NEW_ARENA_WINDOW_MS, SQUAD_HOLD_MS, ENTRANCE_MS, CLOCK_MS,
  SPECIALS, SPECIAL_EXCLUDED, WB_SKINS, COOLDOWN_MS,
} from '../../public/wb/wb-const.js';
import { createFight } from './fight.js';
import { snapFrame } from './protocol.js';
import { createBot } from './bots.js';
import { makeRng } from './rng.js';

// ---- Fixed rules ----------------------------------------------------------------
// A join's rack is 3 distinct specials from the Armoury pool, never the
// Earthworks wall or the Teleport (2.5, 5.9). A rack the game's own client
// cannot send is bad input, refused outright rather than mended: the fight
// would otherwise seat a player with a rack they never chose.
const RACK_IDS = new Set(LOADOUT_POOL.filter((w) => !SPECIAL_EXCLUDED.includes(w)));
// 5.9: an arena's handles still name their players for Report and Block on
// the score card until 30 minutes after its end.
const HANDLES_KEPT_MS = 30 * 60 * 1000;
// 5.11: a test arena ends after 15 minutes at the latest, and its forced
// merge comes 20 s after it opens (the request is made as it opens).
const TEST_MS = 15 * 60 * 1000;
const TEST_MERGE_MS = 20000;
// 5.11: a test crowd is 0-49 computer tanks, so the developer and the crowd
// fill one arena at most.
const CROWD_MAX = ARENA_CAP - 1;
// The computer tanks' rack: the first three specials of the Armoury's
// default rack (app.js ARM_DEFAULT), the rack a new player brings.
const BOT_RACK = Object.freeze(['mortar', 'cluster', 'napalm']);
const LEAVES = new Set(['leave', 'room', 'squad', 'close', 'identity']);
// The arena states a player can be seated into: its entrance, the fight and
// the merge's pause. An arena ending (the finale or the escape) or closed
// takes nobody.
const LIVE = new Set(['open', 'fighting', 'merging']);
// 5.6: an identity is an account ('u:' and its id) or a name reservation
// ('r:' and its id, a whole number), never anything else: the results rows
// keep exactly one of the two (7.2, score.js), and an identity of any other
// shape would throw there, at the end, and cost every player their card.
const isIdentity = (v) => typeof v === 'string' && (/^u:./.test(v) || /^r:[1-9][0-9]*$/.test(v));

function bossOf(level) {
  const id = Object.keys(BOSSES).find((b) => BOSSES[b].level === level);
  if (!id) throw new RangeError(`createEvent: level is 1-5, not ${String(level)}`);
  return id;
}

// A rack as 5.9 has it: exactly SPECIALS (3) weapon ids, all different, all
// in the pool.
function rackOk(rack) {
  return Array.isArray(rack) && rack.length === SPECIALS && new Set(rack).size === SPECIALS
    && rack.every((w) => typeof w === 'string' && RACK_IDS.has(w));
}

export function createEvent({ id, day, level, spawnAt, seed, now, mega = false, deps } = {}) {
  const evId = id;
  if (!(Number.isSafeInteger(evId) && evId > 0)) throw new RangeError(`createEvent: id is the event's id, a whole number above 0, not ${String(evId)}`);
  if (typeof day !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day)) throw new RangeError(`createEvent: day is the event's Brisbane day, YYYY-MM-DD, not ${String(day)}`);
  const bossId = bossOf(level);
  const arenaId = BOSSES[bossId].arena;
  if (!Number.isFinite(spawnAt)) throw new RangeError(`createEvent: spawnAt is a time in milliseconds, not ${String(spawnAt)}`);
  if (!Number.isFinite(now)) throw new RangeError(`createEvent: now is a time in milliseconds, not ${String(now)}`);
  if (!deps || typeof deps !== 'object') throw new TypeError('createEvent: deps are required');
  const {
    script, volumes, tuning, out, squadOf, identityOf, nameOf, blockedBy, loadRecord,
    test = false, playedDays = new Set(), nextAt = null, log = (line) => console.log(line),
  } = deps;
  if (!out || !['arena', 'one', 'forget'].every((f) => typeof out[f] === 'function')) {
    throw new TypeError('createEvent: deps.out is the protocol sender (createOut: arena, one, forget)');
  }
  for (const [name, f] of Object.entries({ squadOf, identityOf, nameOf, blockedBy, loadRecord, log })) {
    if (typeof f !== 'function') throw new TypeError(`createEvent: deps.${name} is required, a function`);
  }
  if (nextAt !== null && typeof nextAt !== 'function') throw new TypeError('createEvent: deps.nextAt is a function, or absent');
  if (!(playedDays instanceof Set)) throw new TypeError('createEvent: deps.playedDays is a Set of Brisbane days');
  // The Mega form toggle belongs to the Developer's test boss; a live boss
  // merges only through its crowd (4.3).
  if (mega && !test) throw new TypeError('createEvent: only a test event is merged on request');
  const rng = makeRng(seed);                 // throws on a seed that is not a safe whole number

  // ---- What the event keeps -------------------------------------------------------
  // arenas   in the order they opened, which is their number's: each
  //          {idx, fight, openAt, socks (the sockets of the players seated
  //          in it now), bots (a test arena's computer tanks, by identity),
  //          rng, forced, closed, hadHuman, card};
  // people   every identity that has sat in the event, its P (below), in the
  //          order they first sat down: the event's joiners (7.3, Q12);
  // sockets  every socket the event knows, by the identity it last joined or
  //          resumed as: a player's socket stays theirs after they leave an
  //          arena, so their card still reaches them at its end;
  // holds    the seats held for each squad's members (Held squad seats).
  // A person P is {id, ws (the socket that holds their seat, or that last
  // did), A (the arena they are seated in now, a disconnect hold included,
  // else null), last (the arena they last sat in), addr (the internet
  // address their seat is held from), lastFireAt (their reload, for the
  // whole event), squad (their squad's key when they last joined), h (their
  // last handle), record (their world_boss_records row once read: undefined
  // until it comes back, null when the read failed, R15)}.
  const arenas = [];
  const people = new Map();
  const sockets = new Map();
  const holds = new Map();
  // The restart pauses so far (5.10), which push back the event's window for
  // new arenas as they push back every arena's clock. The restart is S18's.
  let pausedMs = 0;

  // What a fight is told of its event (fight.js ev): a test arena's fight is
  // told too, and its card shows the developer's record as it stands.
  const ev = Object.freeze({
    id: evId, day, playedDays,
    recordOf: (who) => { const P = people.get(who); return P ? P.record : undefined; },
    ...(nextAt ? { nextAt } : {}),
  });

  const notice = (ws, frame) => out.one(ws, { type: 'wb', ...frame });
  const windowEndsAt = () => spawnAt + NEW_ARENA_WINDOW_MS + pausedMs;
  // A new arena opens while the event's first 10 minutes last, up to six in
  // all: an arena's number, 1-6, is a column of its results rows (7.2), so a
  // closed arena still counts toward the six. A test event never opens a
  // second: the developer and their crowd fit in one.
  const mayOpen = (now2) => !test && arenas.length < ARENAS_MAX && now2 < windowEndsAt();

  // ---- Arenas (5.5) ---------------------------------------------------------------
  // Every arena is a fresh fight: a full-health boss of the event's level, its
  // own 3 s entrance and its own 10:00 clock from the moment it opens (answer
  // 59). Arena 1 fights with the event's own seed, so the snap's seed is the
  // event's; each later arena with a seed drawn from it, so an overflow
  // arena's boss does not repeat arena 1's every move.
  function openArena(at) {
    const idx = arenas.length + 1;
    const aSeed = idx === 1 ? seed : rng.fork(`arena ${idx}`).int(2147483647);
    const A = { idx, fight: null, openAt: at, socks: new Set(), bots: new Map(), rng: makeRng(aSeed).fork('crowd'), forced: false, closed: false, hadHuman: false, card: null };
    A.fight = createFight({ level, idx, seed: aSeed, openAt: at, tuning, script, volumes, out: (frame, to) => route(A, frame, to), test, ev });
    arenas.push(A);
    return A;
  }
  // Whether arena A has a seat for a joining player: it is still taking
  // players, and its seats and its held squad seats come to under 50 (5.5).
  // A player's own held seat (myHold) is theirs to take.
  function roomFor(A, myHold, now2) {
    if (!LIVE.has(A.fight.state)) return false;
    let taken = A.fight.counts(now2).seated + A.fight.held;
    if (myHold && myHold.A === A) taken--;
    return taken < ARENA_CAP;
  }

  // ---- Sockets and seats ----------------------------------------------------------
  // P's seat is in A now, and ws is their socket: the one their own frames go
  // to and the one in A's frames. A player still in an arena that is ending
  // (its card) who joins another is out of the first arena's frames from now.
  function bind(ws, P, A) {
    if (P.A && P.ws) P.A.socks.delete(P.ws);
    sockets.set(ws, P.id);
    P.ws = ws;
    P.A = A;
    P.last = A;
    A.socks.add(ws);
  }
  // P's seat in A went (they left, idled out, stayed away past the hold, or
  // the arena closed): their socket is out of A's frames and out of the
  // sender's backpressure (protocol.js forget), but still theirs.
  function unbind(P, A) {
    P.A = null;
    if (P.ws) {
      A.socks.delete(P.ws);
      out.forget(P.ws);
    }
  }
  // A socket that held a seat and holds it no more because another socket of
  // the same identity took it (5.6): it is told it was moved, and it is
  // nobody's socket in the event from now on.
  function moveOff(old, A) {
    notice(old, { op: 'moved' });
    sockets.delete(old);
    if (A) A.socks.delete(old);
    out.forget(old);
  }
  // The identity's seat, now this socket's: a second socket takes it over
  // the way a resume does, keeping the tank, the reload and the numbers.
  function takeOver(ws, P, now2) {
    const A = P.A;
    if (P.ws && P.ws !== ws) moveOff(P.ws, A);
    bind(ws, P, A);
    P.addr = addrOf(ws);
    A.fight.reconnect(P.id, now2);
    out.one(ws, snapFrame(A.fight, P.id, now2));
  }
  // R9: the address a seat is held from; a socket with no trusted address
  // (no proxy header, as in every local run) has none, and is not capped.
  const addrOf = (ws) => (typeof ws.clientAddr === 'string' && ws.clientAddr ? ws.clientAddr : null);

  // ---- Frames from the fights -------------------------------------------------------
  // An arena's frame goes to the sockets of the players seated in it. A
  // player's own frame goes to their socket while they are in that arena or
  // in none: after leaving an arena they are still sent its end card
  // (endYou, S11), but a player already fighting in another arena of the
  // event is never sent this one's, which their screen would take for their
  // own fight's. The private left frame is the fight saying that player's
  // seat has gone, whyever it went, so their socket leaves the arena then.
  function route(A, frame, to) {
    if (to === null) {
      out.arena(A.socks, frame);
      return;
    }
    const P = people.get(to);
    if (!P) return;             // a computer tank
    const here = P.A === A || P.A === null;
    if (frame.op === 'endYou') {
      if (here) tellEndYou(A, P, frame);
      return;
    }
    if (here && P.ws) out.one(P.ws, frame);
    if (frame.op === 'left' && P.A === A) unbind(P, A);
  }

  // An endYou carries the handles on this card of the players its recipient
  // has blocked, so the card and the final-blow banner show `Blocked player`
  // (5.9). The block list is read when the card is sent, so a block made on
  // an earlier card of the event counts. A read that fails leaves the list
  // empty: it never keeps a player's own numbers from them. A test arena's
  // card names only the developer and their computer tanks, so no read is
  // made for it.
  function tellEndYou(A, P, frame) {
    const send = (blocked) => {
      if (P.ws && (P.A === A || P.A === null)) out.one(P.ws, { ...frame, blocked });
    };
    if (test) { send([]); return; }
    let ask;
    try { ask = Promise.resolve(blockedBy(P.id)); } catch (e) { ask = Promise.reject(e); }
    ask.then((ids) => handlesIn(A, ids, P.id), () => [])
      .then(send)
      .catch((e) => log(`[wb] event ${evId}: an end card could not be sent (${(e && e.message) || e})`));
  }
  function handlesIn(A, ids, self) {
    const blocked = ids instanceof Set ? ids : new Set(Array.isArray(ids) ? ids : []);
    if (!A.card) A.card = A.fight.results() || [];
    return A.card.filter((p) => p.id !== self && blocked.has(p.id)).map((p) => p.h);
  }

  // ---- Records (R15) ----------------------------------------------------------------
  // A player's record is read once, when they first sit down in the event,
  // and shown on each of their cards as it was then with that card's fight
  // folded in. PROPOSAL (plan S): a player who fights in two arenas of one
  // event sees on each card their record with that arena's fight, the event's
  // own fold at its end counting both (7.3).
  function readRecord(P) {
    let ask;
    try { ask = Promise.resolve(loadRecord(P.id)); } catch (e) { ask = Promise.reject(e); }
    ask.then((r) => { P.record = r !== null && typeof r === 'object' ? r : null; }, () => { P.record = null; });
  }

  // ---- Held squad seats (5.5) --------------------------------------------------------
  // When a squad's first member sits down in the event, their arena holds a
  // seat for each other member who is online and not in the event yet, for at
  // most 3 minutes, so the squad stands together before the crowd fills the
  // arena. A held seat counts toward the arena's 50 and on its squad's side,
  // and is a lane kept beside the squad (fight.js, held squad seats). It goes
  // the moment its member sits down, goes offline or leaves the squad, or
  // when the 3 minutes are up, or when the arena stops taking players. A
  // held member who comes is seated in it; a member who comes without one
  // still goes to the squad's arena while it has room, else to the next.
  //   holds: squad key -> {A, until, members: Set of the identities held for}
  // The fight keeps the lanes and answers how many it could keep; the event
  // holds seats for as many members as it has lanes kept, the first asked
  // first.
  function syncHold(key, h, now2) {
    const kept = h.A.fight.hold(key, h.members.size, now2);
    for (const m of [...h.members].slice(kept)) h.members.delete(m);
    if (!h.members.size) holds.delete(key);
  }
  function release(key, now2) {
    const h = holds.get(key);
    holds.delete(key);
    h.A.fight.hold(key, 0, now2);
  }
  // Whether a member is still online, asked of the squad through the socket
  // of one of its members in the event (squadOf takes a socket). With none of
  // them connected now, there is nobody to ask, and the hold runs out on its
  // clock.
  function refreshHold(key, h, now2) {
    let sq = null;
    for (const Q of people.values()) {
      if (Q.squad !== key || !Q.ws) continue;
      const got = squadOf(Q.ws);
      if (got && got.key === key) { sq = got; break; }
    }
    if (!sq) return;
    const online = new Set();
    for (const m of Array.isArray(sq.members) ? sq.members : []) if (m && m.online) online.add(m.id);
    let gone = false;
    for (const m of [...h.members]) if (!online.has(m)) { h.members.delete(m); gone = true; }
    if (gone) syncHold(key, h, now2);
  }
  // Whether anyone of the squad but `ident` holds a seat in the event now.
  function squadIn(key, ident) {
    for (const Q of people.values()) if (Q.id !== ident && Q.squad === key && Q.A) return true;
    return false;
  }

  // ---- A developer's test arena (5.11) -------------------------------------------------
  // It ends when the developer leaves it: once no person is seated in it (a
  // disconnect hold still counts, so a dropped connection has its 60 s), only
  // computer tanks are left, and nobody is watching them.
  function endIfAlone(A, now2) {
    if (!test || !A.hadHuman || !LIVE.has(A.fight.state)) return;
    for (const P of people.values()) if (P.A === A) return;
    A.fight.end(now2);
  }
  function closeArena(A) {
    A.closed = true;
    A.bots.clear();
    for (const P of people.values()) if (P.A === A) unbind(P, A);
  }

  // ---- Joining (2.3, 2.18, 5.5, 5.6, 5.9) ------------------------------------------
  // The arenas a join tries, in order: the held seat's arena, for a member
  // held for; the squad's arenas (the one holding its seats and any its
  // members sit in), the player's own last arena first when the squad also
  // stands there; then the player's own last arena (2.18: their numbers
  // carry on there, and their lane while it is free); then every arena,
  // lowest number first. PROPOSAL (plan S): a player coming back whose squad
  // now stands only in another arena goes to the squad, because a squad
  // stands together (answer 1); their numbers in the arena they left are
  // kept for its card either way.
  function candidates(P, key, hold, heldMe) {
    const list = [];
    if (heldMe) list.push(hold.A);
    if (key !== null) {
      const theirs = new Set(hold ? [hold.A] : []);
      for (const Q of people.values()) if (Q !== P && Q.squad === key && Q.A) theirs.add(Q.A);
      if (P && P.last && theirs.has(P.last)) list.push(P.last);
      list.push(...[...theirs].sort((a, b) => a.idx - b.idx));
    }
    if (P && P.last) list.push(P.last);
    list.push(...arenas);
    return [...new Set(list)];
  }

  // Seats the player in A: the fight places them (a squad mate beside the
  // squad), the event's held seats for their squad follow, and their socket
  // is sent the snap. Answers whether the fight took them.
  function seatIn(A, ws, P, ident, sq, rack, skin, now2) {
    const key = sq ? sq.key : null;
    const hold = key !== null ? holds.get(key) || null : null;
    const heldMe = !!hold && hold.members.has(ident);
    let first = null;
    let n = 0;
    if (key !== null) {
      if (hold && hold.A === A) n = hold.members.size - (heldMe ? 1 : 0);
      else if (!hold && !squadIn(key, ident)) {
        // The squad's first member: a seat for each other member online and
        // not in the event. The fight keeps a lane for as many as it can,
        // which is never more than the arena's room, because its lanes are
        // its seats (25 a side), and the seats held are as many as the lanes
        // kept.
        first = [];
        for (const m of Array.isArray(sq.members) ? sq.members : []) {
          if (!m || !m.online || m.id === ident || !isIdentity(m.id) || first.includes(m.id)) continue;
          const Q = people.get(m.id);
          if (!(Q && Q.A)) first.push(m.id);
        }
        n = first.length;
      }
    }
    const name = nameOf(ws);
    const r = A.fight.join({
      id: ident, name: name == null ? null : name, squad: key, rack, skin, lastFireAt: P ? P.lastFireAt : null, hold: n,
    }, now2);
    if (!r.ok) return false;

    let Q = P;
    if (!Q) {
      Q = { id: ident, ws: null, A: null, last: null, addr: null, lastFireAt: null, squad: null, h: null, record: undefined };
      people.set(ident, Q);
      readRecord(Q);
    }
    // Another socket of theirs that held no seat in a fight still on (they
    // were between arenas, or on an ending arena's card) is simply theirs no
    // longer: its seat was not taken over, so it is not told it was moved.
    if (Q.ws && Q.ws !== ws) {
      const old = Q.ws;
      sockets.delete(old);
      if (Q.A) Q.A.socks.delete(old);
      out.forget(old);
      Q.ws = null;
    }
    bind(ws, Q, A);
    Q.addr = addrOf(ws);
    Q.squad = key;
    Q.h = r.h;
    if (test) A.hadHuman = true;

    if (key !== null) {
      if (first) {
        const kept = A.fight.heldFor(key);
        if (kept > 0) holds.set(key, { A, until: now2 + SQUAD_HOLD_MS, members: new Set(first.slice(0, kept)) });
      } else if (hold) {
        if (heldMe) hold.members.delete(ident);
        if (hold.A === A) {
          const kept = A.fight.heldFor(key);
          for (const m of [...hold.members].slice(kept)) hold.members.delete(m);
          if (!hold.members.size) holds.delete(key);
        } else if (heldMe) syncHold(key, hold, now2);
      }
    }
    out.one(ws, snapFrame(A.fight, ident, now2));
    return true;
  }

  // ---- The event ------------------------------------------------------------------------
  const event = {
    get arenas() { return arenas.map((A) => A.fight); },
    get windowEndsAt() { return windowEndsAt(); },
    get pausedMs() { return pausedMs; },

    step(now2) {
      if (!Number.isFinite(now2)) throw new RangeError(`event ${evId}: now must be a time in milliseconds, not ${String(now2)}`);
      for (const A of arenas) {
        if (A.closed) continue;
        const f = A.fight;
        // A test arena's forced merge and its 15-minute end come at their
        // own moments, whenever the event is next stepped.
        if (test && mega && !A.forced && now2 >= A.openAt + TEST_MERGE_MS) {
          A.forced = true;
          f.forceMerge(A.openAt + TEST_MERGE_MS);
        }
        if (test && now2 >= A.openAt + TEST_MS) f.end(A.openAt + TEST_MS);
        f.step(now2);
        if (LIVE.has(f.state)) for (const bot of A.bots.values()) bot.step(now2);
        endIfAlone(A, now2);
        if (f.state === 'closed') closeArena(A);
      }
      for (const [key, h] of [...holds]) {
        if (now2 >= h.until || !LIVE.has(h.A.fight.state)) release(key, now2);
        else refreshHold(key, h, now2);
      }
    },

    join(ws, msg, now2) {
      event.step(now2);
      const ident = identityOf(ws);
      // Review Focus 3: a socket that joined as someone else leaves that
      // seat to them first.
      if (sockets.has(ws) && sockets.get(ws) !== ident) event.leave(ws, 'identity', now2);
      if (ident == null) { notice(ws, { op: 'noid' }); return; }
      if (!isIdentity(ident)) throw new TypeError('createEvent join: identityOf answered an identity that is neither an account (u:) nor a name reservation (r:)');
      const P = people.get(ident) || null;

      // R9: at most 6 identities hold a seat from one internet address in the
      // event; a seventh is refused, and the refusal is logged with the event
      // and the count, never the address.
      const addr = addrOf(ws);
      if (addr !== null) {
        let n = 0;
        for (const Q of people.values()) if (Q !== P && Q.A && Q.addr === addr) n++;
        if (n >= ADDR_SEATS_MAX) {
          log(`[wb] event ${evId}: a join was refused, ${n} players already hold a seat from one address`);
          notice(ws, { op: 'busy', why: 'address' });
          return;
        }
      }
      const rack = msg ? msg.rack : undefined;
      if (!rackOk(rack)) { notice(ws, { op: 'busy', why: 'input' }); return; }
      const skin = msg && WB_SKINS.includes(msg.skin) ? msg.skin : 'olive';

      // Seated already, in an arena still taking players: this socket takes
      // the seat (the same socket joining again is sent the snap again).
      if (P && P.A && LIVE.has(P.A.fight.state) && P.A.fight.seatOf(ident)) {
        takeOver(ws, P, now2);
        return;
      }

      const got = test ? null : squadOf(ws);
      const sq = got && got.key != null ? got : null;
      const key = sq ? sq.key : null;
      const hold = key !== null ? holds.get(key) || null : null;
      const heldMe = !!hold && hold.members.has(ident);
      for (const A of candidates(P, key, hold, heldMe)) {
        if (roomFor(A, heldMe ? hold : null, now2) && seatIn(A, ws, P, ident, sq, [...rack], skin, now2)) return;
      }
      if (mayOpen(now2) && seatIn(openArena(now2), ws, P, ident, sq, [...rack], skin, now2)) return;
      notice(ws, { op: 'full' });
    },

    leave(ws, why, now2) {
      if (!LEAVES.has(why)) throw new RangeError(`event ${evId} leave: why is one of ${[...LEAVES].join(', ')}, not ${String(why)}`);
      event.step(now2);
      const ident = sockets.get(ws);
      if (ident === undefined) return;
      const P = people.get(ident);
      if (why === 'close') {
        // The seat is held for 60 s; a resume from a new socket takes it
        // back (2.18, 5.6). The fight lets it go after that.
        sockets.delete(ws);
        out.forget(ws);
        if (P.ws === ws) {
          P.ws = null;
          if (P.A) {
            P.A.socks.delete(ws);
            P.A.fight.disconnect(ident, now2);
          }
        }
        return;
      }
      if (P.ws !== ws) { sockets.delete(ws); return; }    // its seat went to another socket
      if (P.A) {
        const A = P.A;
        A.fight.leave(ident, now2, why === 'identity' ? 'identity' : 'leave');
        if (P.A === A) unbind(P, A);   // the fight had no seat left to tell of
        endIfAlone(A, now2);
      }
      if (why === 'identity') {
        sockets.delete(ws);
        P.ws = null;
      }
    },

    input(ws, msg, now2) {
      event.step(now2);
      const op = msg && msg.op;
      if (op === 'ping') {
        notice(ws, { op: 'pong', c: Number.isFinite(msg.c) ? msg.c : null, now: now2 });
        return;
      }
      const ident = identityOf(ws);
      if (sockets.has(ws) && sockets.get(ws) !== ident) event.leave(ws, 'identity', now2);
      if (op === 'resume') {
        if (ident == null) { notice(ws, { op: 'noid' }); return; }
        const P = people.get(ident);
        if (P && P.A && P.A.fight.seatOf(ident)) { takeOver(ws, P, now2); return; }
        // The hold ran out (or there never was a seat): the seat is gone.
        notice(ws, { op: 'left', h: P ? P.h : null, why: 'gone' });
        return;
      }
      if (ident == null || sockets.get(ws) !== ident) return;
      const P = people.get(ident);
      if (!P || !P.A || P.ws !== ws) return;
      const f = P.A.fight;
      if (op === 'fire') {
        const r = f.fire(ident, { w: msg.w, a: msg.a, p: msg.p, f: msg.f }, now2);
        // The reload is the person's for the whole event (5.6): kept here so
        // it goes with them to another arena.
        if (r.ok) P.lastFireAt = r.cdUntil - COOLDOWN_MS;
      } else if (op === 'drive') f.drive(ident, msg.d, now2);
      else if (op === 'aim') f.aim(ident, msg.a, now2);
    },

    // The live boss as a join would meet it (5.9; consumed by protocol.js's
    // stateFrame, S23): the level, boss and arena; mega and ends of the arena
    // a join would use now (the lowest-numbered open arena with room; a new
    // one: not mega, its clock ending 10:00 after its entrance); the players
    // in every arena; and full when no open arena has room and no new one
    // may open (then mega and ends are the lowest open arena's). null when
    // nothing is live: a test event (never counted, 5.11), or every arena
    // over with no new one to open. It reads the event as last stepped.
    liveInfo(now2) {
      if (test) return null;
      const open = arenas.filter((A) => LIVE.has(A.fight.state));
      const canOpen = mayOpen(now2);
      if (!open.length && !canOpen) return null;
      const into = open.find((A) => roomFor(A, null, now2));
      let mega2, ends, full = false;
      if (into) { mega2 = into.fight.mega; ends = into.fight.endsAt; }
      else if (canOpen) { mega2 = false; ends = now2 + ENTRANCE_MS + CLOCK_MS; }
      else { full = true; mega2 = open[0].fight.mega; ends = open[0].fight.endsAt; }
      return { lv: level, boss: bossId, arena: arenaId, mega: mega2, ends, players: event.players(now2), full };
    },

    // The players seated in every arena still on (a disconnect hold
    // included); 0 for a test event, which /health never counts (5.11).
    players(now2) {
      if (test) return 0;
      let n = 0;
      for (const A of arenas) if (A.fight.state !== 'closed') n += A.fight.counts(now2).seated;
      return n;
    },

    // Whether the event is over: every arena closed and no new one may open.
    over(now2) { return arenas.every((A) => A.fight.state === 'closed') && !mayOpen(now2); },

    // A handle on an arena's score card, as Report and Block name a player
    // there (5.9): the identity behind it and the name it was shown under,
    // until 30 minutes after that arena's end; null once that has passed, for
    // a handle the arena never gave, and in a test arena (computer tanks and
    // the developer, nobody to report).
    resolveHandle(q, now2) {
      if (test || !q || typeof q.h !== 'string') return null;
      const A = arenas.find((x) => x.idx === q.arena);
      if (!A) return null;
      const end = A.fight.rec.end;
      if (end && now2 > end.at + HANDLES_KEPT_MS) return null;
      for (const s of A.fight.seats()) if (s.h === q.h) return { identity: s.id, shown: s.name };
      for (const l of A.fight.left) if (l.h === q.h) return { identity: l.id, shown: l.name };
      return null;
    },

    // What the runtime writes at the end (5.10, 7.3; the event row's pending):
    // every results row of every arena that has ended, and every identity
    // that sat down in the event (the streak day of a cancelled event, Q12).
    // A test event writes nothing.
    results() {
      if (test) return { rows: [], joiners: [], cancelled: false };
      const rows = [];
      for (const A of arenas) {
        const ended = A.fight.results();
        if (ended) for (const p of ended) if (p.row) rows.push(p.row);
      }
      return { rows, joiners: [...people.keys()], cancelled: false };
    },

    // A test event's computer tanks (5.11): CPU 1 ... CPU n with the harness's
    // typical profile, joined (or let go, the highest numbers first) now.
    // Answers how many are in. They fire, so they count toward the boss's
    // health, its size and the merge as anyone does.
    crowd(n, now2) {
      if (!test) throw new Error(`event ${evId} crowd: computer tanks join only a developer's test arena (5.11)`);
      if (!Number.isInteger(n) || n < 0 || n > CROWD_MAX) throw new RangeError(`event ${evId} crowd: n is 0-${CROWD_MAX}, not ${String(n)}`);
      event.step(now2);
      const A = arenas[0];
      if (!A || !LIVE.has(A.fight.state)) return 0;
      for (let k = A.bots.size; k > n; k--) {
        const bot = `cpu:${k}`;
        A.fight.leave(bot, now2, 'leave');
        A.bots.delete(bot);
      }
      for (let k = A.bots.size + 1; k <= n; k++) {
        const bot = `cpu:${k}`;
        const r = A.fight.join({ id: bot, name: `CPU ${k}`, squad: null, rack: [...BOT_RACK], skin: 'olive', bot: true }, now2);
        if (!r.ok) break;
        A.bots.set(bot, createBot({ id: bot, profile: 'typical', rng: A.rng.fork(`cpu ${k}`), fight: A.fight, script, boss: bossId }));
      }
      return A.bots.size;
    },
  };

  openArena(spawnAt);
  return event;
}
