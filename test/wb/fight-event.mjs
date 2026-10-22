// wb_fight section: the event (Plan S task S14; spec 2.3, 2.18, 5.5, 5.6,
// 5.9, 5.11; the plan's R9 and R15, and its Review Focus 3).
//
// One day's boss is an event: arena 1 opens at the spawn, and a join that
// finds every open arena full opens a fresh one (a full-health boss on its
// own clock) while the event's first 10 minutes last, up to six. One person
// holds one seat and one reload in the whole event, whichever socket they
// use and whichever arena they move to; a squad stands together, with a
// seat held for each member on the way; an internet address holds six seats
// at most; and a developer's test arena is the same fight that never counts.
// These cases hold server/worldboss/event.js to that, through the calls the
// runtime makes (join, leave, input, step) and the frames its sockets are
// sent, on the virtual clock, with the stub boss
// (test/fixtures/wb-script-stub.mjs) and protocol.js's real sender.
//
// Players with no account are name reservations, 'r:' and a number, so a
// case can seat three hundred of them; accounts are 'u:' and the one
// synthetic id shape house rule 27 allows.
//
// The case labels and their count (16) are the plan's; later tasks count on
// the running total (125 after this section), so the edges of each rule are
// checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createOut, stateFrame } from '../../server/worldboss/protocol.js';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { CLOCK_MS, ENTRANCE_MS, ESCAPE_MS, MERGE_MS, NEW_ARENA_WINDOW_MS, SQUAD_HOLD_MS } from '../../public/wb/wb-const.js';
import { newRecord } from '../../server/worldboss/score.js';
import { makeClock, KIT_RACK } from './kit.mjs';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
const T0 = 1793577600000;          // the kit clock's start: 2026-11-02 10:00 in Brisbane
const UUID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const U = (n) => `u:${UUID(n)}`;
const R = (n) => `r:${n}`;
// fight-crowd's poke: a Cannon shell lobbed a short way out behind the
// player's own tank, far from the boss, so the player counts as active.
const POKE = { w: 'cannon', a: 600, p: 8 };
// Every microtask and the promises behind them (a record read, a block read)
// settled.
const settle = () => new Promise((r) => setImmediate(r));

// One event on the virtual clock, its sockets stand-ins with a readyState, a
// buffer and an inbox of the frames they were sent, and every dependency the
// runtime gives it a table the case controls:
//   who      socket -> identity (W.as changes it, as a sign-in does);
//   squads   identity -> squad key, and key -> its members; online the
//            members online now;
//   blocked  identity -> the identities it has blocked; a function there
//            stands for a block read that fails; asked, every identity
//            whose blocks were read;
//   records  identity -> its record as the read answers it (none: null, as
//            for a read that failed); a function there stands for a read
//            that fails outright; loads, every identity whose record was read;
//   logs     the lines the event logged.
// Its arenas open as players join; W.fight(i) is arena i's fight.
function world({ level = 1, test = false, mega = false, seed = 11, t0 = T0, id = 7 } = {}) {
  const clock = makeClock(t0);
  const who = new Map();
  const W = {
    clock, logs: [], online: new Set(), squadOf: new Map(), squads: new Map(), blocked: new Map(), records: new Map(), loads: [], asked: [],
    sock(ident, addr = null) {
      const ws = { readyState: 1, bufferedAmount: 0, clientAddr: addr, got: [], send(t) { this.got.push(JSON.parse(t)); }, close() { this.readyState = 3; } };
      who.set(ws, ident);
      return ws;
    },
    as(ws, ident) { who.set(ws, ident); },
    join(ws, extra = {}) { return W.ev.join(ws, { rack: [...KIT_RACK], skin: 'olive', ...extra }, clock.now()); },
    input(ws, msg) { return W.ev.input(ws, { type: 'wb', ...msg }, clock.now()); },
    leave(ws, why = 'leave') { return W.ev.leave(ws, why, clock.now()); },
    // The clock moved to t (absolute) and the event stepped to it.
    at(t) { clock.advance(t - clock.now()); W.ev.step(t); return t; },
    fight(i) { return W.ev.arenas[i - 1]; },
    // The last snap a socket was sent: the arena it was last seated in.
    snap(ws) { return [...ws.got].reverse().find((f) => f.op === 'snap'); },
    last(ws, op) { return [...ws.got].reverse().find((f) => f.op === op); },
    ops(ws) { return ws.got.map((f) => f.op); },
    // Every arena's fight's seat for an identity, as [arena number, seat].
    seat(ident) {
      for (const f of W.ev.arenas) { const s = f.seatOf(ident); if (s) return [f.idx, s]; }
      return [null, null];
    },
    // A player's drive input, so nobody idles out of a long case.
    busy(list) { for (const ws of list) W.input(ws, { op: 'drive', d: 0 }); },
  };
  // protocol.js's real sender, so what a socket is sent is what the server
  // would send it, backpressure and all.
  W.out = createOut();
  // 'Tank NN' from the identity's last two characters: never the identity
  // itself, so a frame that leaked one would show.
  const names = (ws) => { const v = who.get(ws); return v ? `Tank ${v.split(':')[1].slice(-2).padStart(2, '0')}` : null; };
  W.ev = EV.createEvent({
    id, day: '2026-11-02', level, spawnAt: clock.now(), seed, now: clock.now(), mega,
    deps: {
      script: STUB, volumes: STUB.HIT, tuning: TUNING, out: W.out, test,
      identityOf: (ws) => (who.has(ws) ? who.get(ws) : null),
      nameOf: names,
      squadOf: (ws) => {
        const key = W.squadOf.get(who.get(ws));
        return key ? { key, members: (W.squads.get(key) || []).map((m) => ({ id: m, online: W.online.has(m) })) } : null;
      },
      blockedBy: (ident) => {
        W.asked.push(ident);
        const b = W.blocked.get(ident);
        if (typeof b === 'function') return b();
        return Promise.resolve(new Set(b || []));
      },
      loadRecord: (ident) => {
        W.loads.push(ident);
        const r = W.records.get(ident);
        return typeof r === 'function' ? r() : Promise.resolve(r === undefined ? null : r);
      },
      log: (line) => W.logs.push(line),
    },
  });
  return W;
}

// The event module, loaded when the section runs: a missing module then
// fails each case on its own line instead of the whole suite failing to load.
let EV = {};

export async function run(t) {
  const { ok, eq } = t;
  try { EV = await import('../../server/worldboss/event.js'); } catch (e) { EV = {}; }

  t.case('noid without account or reservation', () => {
    const W = world();
    const ws = W.sock(null);
    W.join(ws);
    eq(W.ops(ws), ['noid'], 'a socket with neither an account nor a reservation: noid');
    eq(W.fight(1).counts(W.clock.now()).seated, 0, 'and no seat');
    W.input(ws, { op: 'resume' });
    eq(W.ops(ws), ['noid', 'noid'], 'a resume from it: noid too');
    W.input(ws, { op: 'fire', ...POKE, f: 1 });
    W.input(ws, { op: 'ping', c: 1234 });
    eq(ws.got.slice(2), [{ type: 'wb', op: 'pong', c: 1234, now: W.clock.now() }], 'a fire from it is dropped; a ping is answered with the server time');
    eq(W.ev.results().joiners, [], 'nobody joined');
    let threw = null;
    try { W.join(W.sock('x:1')); } catch (e) { threw = e; }
    ok(threw instanceof TypeError, 'an identity that is neither u: nor r: is a wiring fault, refused loudly');
    let threw2 = null;
    try { W.join(W.sock('r:abc')); } catch (e) { threw2 = e; }
    ok(threw2 instanceof TypeError, 'a reservation identity is a number');
    const good = W.sock(R(4));
    W.join(good);
    eq(W.snap(good) && W.snap(good).arena, 1, 'a reservation joins');
  });

  t.case('the seventh identity on one address is refused', async () => {
    const W = world();
    const ADDR = '203.0.113.9';
    const six = [1, 2, 3, 4, 5, 6].map((n) => W.sock(R(n), ADDR));
    for (const ws of six) W.join(ws);
    eq(six.filter((ws) => W.snap(ws)).length, 6, 'six identities from one address are seated');
    const seventh = W.sock(R(7), ADDR);
    W.join(seventh);
    eq(W.ops(seventh), ['busy'], 'the seventh is refused');
    eq(W.last(seventh, 'busy'), { type: 'wb', op: 'busy', why: 'address' }, 'busy, why address');
    eq(W.seat(R(7))[1], null, 'and holds no seat');
    eq(W.logs.length, 1, 'the refusal is logged once');
    ok(/event 7\b/.test(W.logs[0]) && /\b6\b/.test(W.logs[0]), `the log names the event and the count: ${W.logs[0]}`);
    ok(!W.logs[0].includes(ADDR) && !W.logs[0].includes(R(7)), 'and never the address or who it was');
    const open = [];
    for (let n = 11; n <= 20; n++) { const ws = W.sock(R(n)); W.join(ws); open.push(ws); }
    eq(open.filter((ws) => W.snap(ws)).length, 10, 'ten identities with no address (no trusted header, R9) are all seated');
    const other = W.sock(R(8), '198.51.100.4');
    W.join(other);
    ok(W.snap(other), 'another address has its own six');
    const again = W.sock(R(1), ADDR);
    W.join(again);
    ok(W.snap(again) && W.last(six[0], 'moved'), 'one of the six on a second socket is not counted twice: it takes its seat over');
    // A seat in its disconnect hold is still held from the address; once the
    // hold runs out, it is not.
    W.leave(six[1], 'close');
    W.join(W.sock(R(9), ADDR));
    eq(W.seat(R(9))[1], null, 'a seat in its 60 s disconnect hold still counts');
    W.at(T0 + 60000);
    const ninth = W.sock(R(9), ADDR);
    W.join(ninth);
    ok(W.snap(ninth), 'once the hold has run out the address has a seat free');
    W.leave(six[2]);
    const tenth = W.sock(R(10), ADDR);
    W.join(tenth);
    ok(W.snap(tenth), 'a player who leaves frees theirs');
    // A closed arena holds no seat: the six stay to its end (driving now and
    // then, so none idles out), and once it has closed a seventh is refused
    // only because no arena is left to join, never for its address.
    const mine = [again, six[3], six[4], six[5], ninth, tenth];
    for (const at of [170000, 340000, 510000]) { W.at(T0 + at); W.busy(mine); }
    eq(W.fight(1).counts(W.clock.now()).seated, 6, 'the six are still seated at 8:30');
    W.at(W.fight(1).endsAt + ESCAPE_MS);
    eq(W.fight(1).state, 'closed', 'arena 1 has closed');
    const after = W.sock(R(30), ADDR);
    W.join(after);
    eq(W.ops(after), ['full'], 'after the close: full, not busy');
    await settle();
  });

  t.case('a second socket takes the seat over', () => {
    const W = world();
    const ws1 = W.sock(U(1));
    const witness = W.sock(R(2));
    W.join(ws1);
    W.join(witness);
    const h = W.snap(ws1).you.h;
    W.at(T0 + ENTRANCE_MS);
    const T = W.clock.now();
    const side = W.snap(ws1).you.side;
    W.input(ws1, { op: 'fire', ...POKE, f: side });
    eq(W.last(ws1, 'you').cdUntil, T + 5000, 'a fire taken: reloaded until T + 5,000');
    W.at(T + 1000);
    const ws2 = W.sock(U(1));
    const seen = witness.got.length;
    W.join(ws2);
    eq(W.last(ws1, 'moved'), { type: 'wb', op: 'moved' }, 'the old socket is told it was moved');
    const s2 = W.snap(ws2);
    ok(s2 && s2.you.h === h, 'the new socket gets the same seat (same handle)');
    eq(s2 && s2.me.cdUntil, T + 5000, 'and the same reload: lastFireAt is the identity\'s, not the socket\'s');
    eq(W.fight(1).counts(W.clock.now()).seated, 2, 'one seat still');
    eq(witness.got.slice(seen).filter((f) => f.op === 'join' || f.op === 'left'), [], 'the others see no one leave or join');
    W.at(T + 2000);
    W.input(ws2, { op: 'fire', ...POKE, f: side });
    eq(W.last(ws2, 'you').cdUntil, T + 5000, 'a fire 2 s on from the new socket is refused: the reload carried over');
    eq(W.seat(U(1))[1].totals.shots, 1, 'one shot fired');
    const before = ws1.got.length;
    W.at(T + 6000);
    W.input(ws1, { op: 'fire', ...POKE, f: side });
    eq(ws1.got.length, before, 'the old socket\'s fire is dropped and it is sent nothing more');
    eq(W.seat(U(1))[1].totals.shots, 1, 'still one shot');
    W.input(ws2, { op: 'fire', ...POKE, f: side });
    eq(W.seat(U(1))[1].totals.shots, 2, 'the new socket fires once reloaded');
    ok(W.last(ws2, 'shot') && !ws1.got.some((f) => f.op === 'shot' && f.t0 === T + 6000), 'the arena\'s frames go to the new socket, not the old');
    // A resume after the new socket drops takes the seat back the same way.
    W.leave(ws2, 'close');
    const ws3 = W.sock(U(1));
    W.input(ws3, { op: 'resume' });
    ok(W.snap(ws3) && W.snap(ws3).you.h === h, 'a resume within the hold gets the seat back');
    const ws4 = W.sock(U(1));
    W.input(ws4, { op: 'resume' });
    eq(W.last(ws3, 'moved'), { type: 'wb', op: 'moved' }, 'a second resume moves the first resumer off it');
    // Past the 60 s hold the seat is gone, and a resume is told so.
    const X = W.clock.now();
    W.leave(ws4, 'close');
    W.at(X + 59999);
    eq(W.fight(1).seatOf(U(1)) !== null, true, 'held 59,999 ms after the drop');
    W.at(X + 60000);
    const ws5 = W.sock(U(1));
    W.input(ws5, { op: 'resume' });
    eq(W.last(ws5, 'left'), { type: 'wb', op: 'left', h, why: 'gone' }, 'a resume at 60,000 ms: the seat is gone');
    eq(W.snap(ws5), undefined, 'and no snap');
    eq(W.loads, [U(1), R(2)], 'each record read once, at the identity\'s first join, whatever its sockets (R15)');
  });

  t.case('identity change leaves the old seat', async () => {
    const W = world();
    const ws = W.sock(R(1));
    const witness = W.sock(U(2));
    W.join(ws);
    W.join(witness);
    const hA = W.snap(ws).you.h;
    W.at(T0 + ENTRANCE_MS);
    const T = W.clock.now();
    W.input(ws, { op: 'fire', ...POKE, f: W.snap(ws).you.side });
    eq(W.seat(R(1))[1].totals.shots, 1, 'the guest fires as their reservation');
    // The guest signs in to a linked account: the same socket is someone else.
    W.as(ws, U(1));
    W.at(T + 1000);
    W.input(ws, { op: 'fire', ...POKE, f: 1 });
    eq(W.last(ws, 'left'), { type: 'wb', op: 'left', h: hA, why: 'identity' }, 'the socket leaves the old seat, told why: identity');
    eq(W.last(witness, 'left'), { type: 'wb', op: 'left', h: hA }, 'the arena sees the seat go, and not why');
    eq(W.seat(R(1))[1], null, 'the reservation\'s seat is gone');
    eq(W.fight(1).left.filter((l) => l.id === R(1)).map((l) => l.totals.shots), [1], 'its numbers stay with it');
    eq(W.seat(U(1))[1], null, 'and the fire it sent as someone else was dropped');
    W.at(T + 1500);
    W.join(ws);
    const s = W.snap(ws);
    ok(s && s.you.h !== hA, 'the next join is the new identity\'s own seat, with its own handle');
    eq(s && [s.you.side, s.you.lane], s && [W.seat(U(1))[1].side, W.seat(U(1))[1].lane], 'and its own lane');
    eq(s && s.me.cdUntil, 0, 'and its own reload: none yet');
    W.at(T + 2000);
    W.input(ws, { op: 'fire', ...POKE, f: s ? s.you.side : 1 });
    eq(W.seat(U(1))[1] && W.seat(U(1))[1].totals.shots, 1, 'it fires 2 s after the old identity did');
    // Signed out with no reservation: the seat goes and the next join is noid.
    const ws5 = W.sock(R(5));
    W.join(ws5);
    W.as(ws5, null);
    W.input(ws5, { op: 'drive', d: 1 });
    eq(W.last(ws5, 'left') && W.last(ws5, 'left').why, 'identity', 'a socket that signed out leaves its seat');
    W.join(ws5);
    eq(W.ops(ws5).at(-1), 'noid', 'and joins as nobody');
    // A join is where most sign-ins show: it leaves the old seat first, then
    // seats the new identity.
    const ws6 = W.sock(R(6));
    W.join(ws6);
    const h6 = W.snap(ws6).you.h;
    W.as(ws6, U(6));
    W.join(ws6);
    eq(ws6.got.filter((f) => f.op === 'left').at(-1), { type: 'wb', op: 'left', h: h6, why: 'identity' }, 'a join as someone else leaves the old seat');
    eq([W.seat(R(6))[1], W.snap(ws6).you.h !== h6, !!W.seat(U(6))[1]], [null, true, true], 'and seats the new identity in its own');
    // The old identity's numbers reach the results at the end.
    W.at(W.fight(1).endsAt);
    const rows = W.ev.results().rows;
    eq(rows.filter((r) => r.reservation_id === 1).map((r) => r.shots), [1], 'the reservation\'s row, its one shot');
    eq(rows.filter((r) => r.user_id === UUID(1)).map((r) => r.shots), [1], 'the account\'s row, its own shot');
    eq(W.ev.results().joiners, [R(1), U(2), U(1), R(5), R(6), U(6)], 'every identity that sat down is a joiner');
    await settle();
  });

  t.case('overflow opens a fresh arena with its own clock', () => {
    const W = world();
    W.squads.set('SQ9K', [R(6), U(20)]);       // R(6)'s squad mate is offline for now
    W.squadOf.set(R(6), 'SQ9K');
    const crowd = [];
    for (let n = 1; n <= 50; n++) { const ws = W.sock(R(n)); W.join(ws); crowd.push(ws); }
    eq(W.ev.arenas.length, 1, '50 joins fill arena 1');
    const t51 = W.at(T0 + 7000);
    const ws51 = W.sock(R(51));
    W.join(ws51);
    eq(W.ev.arenas.length, 2, 'the 51st opens arena 2');
    const f2 = W.fight(2);
    eq([f2.idx, f2.state, f2.level], [2, 'open', 1], 'arena 2: the same level, in its entrance');
    eq(f2.boss.hp, f2.boss.max, 'a full-health boss');
    eq(f2.startAt, t51 + ENTRANCE_MS, 'its own 3 s entrance from when it opened');
    eq(f2.endsAt, t51 + ENTRANCE_MS + CLOCK_MS, 'and its own 10:00 clock');
    eq(W.fight(1).endsAt, T0 + ENTRANCE_MS + CLOCK_MS, 'arena 1 keeps its own');
    const s = W.snap(ws51);
    eq(s && [s.arena, s.clock.startAt, s.clock.endsAt], [2, t51 + ENTRANCE_MS, t51 + ENTRANCE_MS + CLOCK_MS], 'the snap is arena 2\'s');
    ok(s && s.seed !== W.snap(crowd[0]).seed, 'a fresh fight: its own seed, not arena 1\'s');
    W.at(t51 + ENTRANCE_MS - 1);
    eq(f2.state, 'open', 'still in its entrance 1 ms before 3 s');
    W.at(t51 + ENTRANCE_MS);
    eq(f2.state, 'fighting', 'fighting at 3 s');
    const ws52 = W.sock(R(52));
    W.join(ws52);
    eq(W.snap(ws52).arena, 2, 'the 52nd goes to arena 2: arena 1 is full');
    W.leave(crowd[9]);
    const ws53 = W.sock(R(53));
    W.join(ws53);
    eq(W.snap(ws53).arena, 1, 'a seat free in arena 1: the lowest-numbered arena with room comes first');
    eq(W.ev.players(W.clock.now()), 52, 'players counts every arena');
    // An arena whose fight is over (here ended at once, as a boss defeated in
    // its first minutes is) takes nobody: a player of it who joins again goes
    // to an arena still on, and its frames no longer reach them.
    W.fight(1).end(W.clock.now());
    eq(W.fight(1).state, 'ending', 'arena 1 is ending');
    W.join(crowd[1]);
    eq(W.snap(crowd[1]).arena, 2, 'a player seated in it joins again: arena 2');
    const seen = crowd[1].got.length;
    W.leave(crowd[2]);
    eq(crowd[1].got.slice(seen).filter((f) => f.op === 'left'), [], 'arena 1\'s frames no longer reach them');
    eq(W.last(crowd[3], 'left') && W.last(crowd[3], 'left').h, W.snap(crowd[2]).you.h, 'while its own players still see them');
    // The same from a new socket: the old one is no longer the player's, nor
    // one of the sender's arena sockets, so it is never let go as slow.
    const old = crowd[4];
    const fresh = W.sock(R(5));
    old.bufferedAmount = 300 * 1024;
    W.join(fresh);
    eq(W.snap(fresh) && W.snap(fresh).arena, 2, 'R(5) joins again from a new socket: arena 2');
    W.out.sweep();
    eq(old.readyState, 1, 'its old socket, 300 KB behind, is not let go: it is out of every arena');
    // A squad's first member still on an ending arena's card is the first of
    // their squad in the arena they join next, and holds its seats there.
    W.online.add(U(20));
    W.join(crowd[5]);
    eq([W.snap(crowd[5]).arena, W.fight(2).heldFor('SQ9K')], [2, 1], 'R(6) joins arena 2 as its squad\'s first there: a seat held for U(20)');
  });

  t.case('no new arena after the first 10 minutes', () => {
    const fill = (W) => { for (let n = 1; n <= 50; n++) W.join(W.sock(R(n))); };
    const A = world();
    A.at(T0 + 590000);
    fill(A);
    A.at(T0 + NEW_ARENA_WINDOW_MS - 1);
    const last = A.sock(R(51));
    A.join(last);
    eq([A.ev.arenas.length, A.snap(last) && A.snap(last).arena], [2, 2], 'at spawn + 599,999 ms a full arena 1 still opens arena 2');
    const B = world();
    B.at(T0 + 590000);
    fill(B);
    eq(B.ev.windowEndsAt, T0 + NEW_ARENA_WINDOW_MS, 'the window ends 10 minutes after the spawn');
    B.at(T0 + NEW_ARENA_WINDOW_MS);
    const at600000 = B.sock(R(51));
    B.join(at600000);
    eq(B.ops(at600000), ['full'], 'at spawn + 600,000 ms: full');
    B.at(T0 + 600001);
    const late = B.sock(R(52));
    B.join(late);
    eq(B.ops(late), ['full'], 'at spawn + 600,001 ms with arena 1 full: full');
    eq(B.ev.arenas.length, 1, 'no arena 2');
    const info = B.ev.liveInfo(B.clock.now());
    eq(info && [info.full, info.mega, info.ends], [true, false, B.fight(1).endsAt], 'state: full, with arena 1\'s clock');
    const leaver = B.sock(R(1));
    B.leave(leaver);       // a socket the event does not know: nothing happens
    eq(B.fight(1).counts(B.clock.now()).seated, 50, 'a socket that holds no seat leaves nothing');
    const p1 = B.sock(R(2));
    B.join(p1);            // R(2)'s seat taken over by this socket
    B.leave(p1);
    B.at(T0 + 600002);
    const after = B.sock(R(53));
    B.join(after);
    eq(B.snap(after) && B.snap(after).arena, 1, 'after the window a join still takes a free seat in an open arena');
  });

  t.case('at most 6 arenas', () => {
    const W = world();
    for (let n = 1; n <= 300; n++) W.join(W.sock(R(n)));
    eq(W.ev.arenas.map((f) => [f.idx, f.counts(W.clock.now()).seated]), [[1, 50], [2, 50], [3, 50], [4, 50], [5, 50], [6, 50]], '300 joins: six arenas of 50');
    const ws = W.sock(R(301));
    W.join(ws);
    eq(W.ops(ws), ['full'], 'the 301st: full');
    eq(W.ev.arenas.length, 6, 'no seventh arena');
    const info = W.ev.liveInfo(W.clock.now());
    eq(info && [info.full, info.players], [true, 300], 'state: full, 300 players');
  });

  t.case('squads together, same side, neighbouring lanes', () => {
    const W = world();
    const sq = [U(1), U(2), U(3)];
    W.squads.set('SQ1K', sq);
    for (const m of sq) { W.squadOf.set(m, 'SQ1K'); W.online.add(m); }
    const a = W.sock(U(1));
    W.join(a);
    eq(W.fight(1).held, 2, 'the first member: a seat held for each of the other two, online and not yet in');
    // Strangers count the held seats on the squad's side, and never sit in them.
    const strangers = [10, 11, 12, 13].map((n) => W.sock(R(n)));
    for (const ws of strangers) W.join(ws);
    const b = W.sock(U(2));
    const c = W.sock(U(3));
    W.join(b);
    W.join(c);
    const seats = sq.map((m) => W.seat(m)[1]);
    eq(seats.map((s) => s.side), [-1, -1, -1], 'the squad on one side');
    const lanes = seats.map((s) => s.lane).sort((p, q) => p - q);
    eq(lanes.slice(1).map((l, i) => l - lanes[i]), [1, 1], `in neighbouring lanes (${lanes.join(', ')})`);
    eq(lanes, [1, 2, 3], 'the block nearest the boss');
    eq(strangers.map((ws) => W.snap(ws).you.side), [1, 1, 1, -1], 'strangers take the side with fewer, held seats counted');
    ok(strangers.every((ws) => !lanes.includes(W.snap(ws).you.lane) || W.snap(ws).you.side !== -1), 'no stranger sits in a lane kept for the squad');
    eq(W.fight(1).held, 0, 'both held seats taken by their members');
    const joins = a.got.filter((f) => f.op === 'join').map((f) => f.p);
    const sqNo = joins.filter((p) => p[0] === W.snap(b).you.h || p[0] === W.snap(c).you.h).map((p) => p[7]);
    ok(sqNo.length === 2 && sqNo.every((n) => n !== null && n === sqNo[0]), 'squad mates share a squad number');
    // A member who comes without a held seat stands beside the squad, and the
    // seat still held for another member is kept beside them too.
    const sq4 = [U(4), U(5), U(6)];
    W.squads.set('SQ4K', sq4);
    for (const m of sq4) W.squadOf.set(m, 'SQ4K');
    W.online.add(U(4));
    W.online.add(U(5));                          // U(6) is offline as U(4) joins
    const d = W.sock(U(4));
    W.join(d);
    eq([W.seat(U(4))[1].side, W.seat(U(4))[1].lane, W.fight(1).heldFor('SQ4K')], [1, 4, 1], 'a second squad: right lane 4, one seat held (U(5))');
    W.online.add(U(6));
    const f = W.sock(U(6));
    W.join(f);
    eq([W.seat(U(6))[1].side, W.seat(U(6))[1].lane], [1, 5], 'a member with no held seat stands beside the squad');
    eq(W.fight(1).heldFor('SQ4K'), 1, 'and U(5)\'s seat is still held, beside them');
    const e = W.sock(U(5));
    W.join(e);
    eq([W.seat(U(5))[1].side, W.seat(U(5))[1].lane, W.fight(1).heldFor('SQ4K')], [1, 6, 0], 'U(5) takes it: right lanes 4, 5 and 6');
    // A held member whose squad has nobody seated now (its first member
    // left) still takes the lane kept for them.
    W.squads.set('SQ5K', [U(7), U(8)]);
    for (const m of [U(7), U(8)]) { W.squadOf.set(m, 'SQ5K'); W.online.add(m); }
    const g = W.sock(U(7));
    W.join(g);
    eq([W.seat(U(7))[1].side, W.seat(U(7))[1].lane, W.fight(1).heldFor('SQ5K')], [-1, 5, 1], 'a third squad: left lane 5, lane 6 kept');
    W.leave(g);
    const k = W.sock(U(8));
    W.join(k);
    eq([W.seat(U(8))[1].side, W.seat(U(8))[1].lane], [-1, 6], 'its first member gone, the held member takes the kept lane (6), not the freed one');
    eq(W.fight(1).held, 0, 'nothing held now');
    // The first member takes the block nearest the boss that fits the whole
    // squad: on the left, lanes 1-4 and 6 are taken, so not lane 5 alone but
    // lanes 7-9.
    W.squads.set('SQ6K', [U(9), U(10), U(11)]);
    for (const m of [U(9), U(10), U(11)]) { W.squadOf.set(m, 'SQ6K'); W.online.add(m); }
    const six = [U(9), U(10), U(11)].map((m) => W.sock(m));
    W.join(six[0]);
    eq([W.seat(U(9))[1].side, W.seat(U(9))[1].lane, W.fight(1).heldFor('SQ6K')], [-1, 7, 2], 'a fourth squad\'s first member: left lane 7, two kept');
    W.join(six[1]);
    W.join(six[2]);
    eq([U(9), U(10), U(11)].map((m) => W.seat(m)[1].lane), [7, 8, 9], 'the squad stands in lanes 7, 8 and 9');
    // A lane kept for a squad is no one else's: not a returning player's old
    // lane, and not one a tank respawns in.
    W.leave(strangers[1]);                       // R(11), right lane 2
    W.leave(strangers[2]);                       // R(12), right lane 3
    W.squads.set('SQ8K', [U(12), U(13)]);
    for (const m of [U(12), U(13)]) { W.squadOf.set(m, 'SQ8K'); W.online.add(m); }
    const p12 = W.sock(U(12));
    W.join(p12);
    eq([W.seat(U(12))[1].side, W.seat(U(12))[1].lane, W.fight(1).heldFor('SQ8K')], [1, 2, 1], 'a fifth squad: right lane 2, lane 3 kept');
    W.join(strangers[2]);
    eq([W.snap(strangers[2]).you.side, W.snap(strangers[2]).you.lane], [1, 7], 'R(12) comes back: its old lane 3 is kept for the squad, so the nearest free lane, 7');
    const T = W.clock.now();
    W.fight(1).hooks.damageTank(R(10), 150, 'test');
    W.fight(1).hooks.addRecord({ id: 'm1', weapon: 'carpet_bomb', t0: T, markerAt: T, impactAt: T + 60000, markers: [{ k: 'circle', x: 27060, r: 300 }], seed: 1, targets: [], show: true });
    W.at(T + 10000);
    eq(W.last(strangers[0], 'respawn') && W.last(strangers[0], 'respawn').lane, 8, 'R(10), its lane 1 under a marker, respawns in the nearest safe free lane (8), never the kept one (3)');
    const p13 = W.sock(U(13));
    W.join(p13);
    eq(W.seat(U(13))[1].lane, 3, 'U(13) takes the lane kept for them');
    const wire = JSON.stringify([a, b, c, ...strangers, d, e, f, g, k, ...six, p12, p13].flatMap((ws) => ws.got));
    ok(!['SQ1K', 'SQ4K', 'SQ5K', 'SQ6K', 'SQ8K', UUID(1)].some((s) => wire.includes(s)), 'no frame carries a squad key or an account id');
  });

  t.case('held squad seats: online members only, 3 minutes, released on offline', () => {
    const W = world();
    const sq = [U(1), U(2), U(3), U(4), U(5)];
    W.squads.set('SQ2K', sq);
    for (const m of sq) W.squadOf.set(m, 'SQ2K');
    for (const m of [U(1), U(2), U(4), U(5)]) W.online.add(m);        // U(3) is offline
    const t1 = W.at(T0 + 10000);
    const seated = [];
    for (let n = 1; n <= 40; n++) { const ws = W.sock(R(n)); W.join(ws); seated.push(ws); }
    const first = W.sock(U(1));
    W.join(first);
    seated.push(first);
    const f1 = W.fight(1);
    eq(f1.held, 3, 'a seat held for each online member not yet in (not the offline one)');
    eq(f1.heldFor('SQ2K'), 3, 'all three the squad\'s');
    for (let n = 41; n <= 45; n++) { const ws = W.sock(R(n)); W.join(ws); seated.push(ws); }
    eq(f1.counts(t1).seated, 46, '46 seated');
    const r46 = W.sock(R(46));
    W.join(r46);
    seated.push(r46);
    eq(W.snap(r46).arena, 1, 'seated plus held: 49, so the 50th seat is arena 1\'s');
    const r47 = W.sock(R(47));
    W.join(r47);
    eq(W.snap(r47).arena, 2, 'seated 47 plus held 3 is 50: arena 1 is full, arena 2 opens');
    const live = W.ev.liveInfo(W.clock.now());
    eq(live && live.players, 48, 'held seats are not players');
    eq(live && [live.ends, live.full], [W.fight(2).endsAt, false], 'and the arena a join would use is arena 2: held seats fill arena 1');
    W.at(t1 + 1000);
    const m5 = W.sock(U(5));
    W.join(m5);
    seated.push(m5);
    eq(W.snap(m5).arena, 1, 'a held member takes their held seat, though arena 1 counts full');
    eq([W.seat(U(5))[1].side, Math.abs(W.seat(U(5))[1].lane - W.seat(U(1))[1].lane)], [W.seat(U(1))[1].side, 1], 'beside the squad');
    eq(f1.held, 2, 'two seats still held');
    // A held seat goes the moment its member goes offline.
    W.online.delete(U(2));
    W.at(t1 + 2000);
    eq(f1.held, 1, 'U(2) went offline: their seat is let go');
    const r48 = W.sock(R(48));
    W.join(r48);
    seated.push(r48);
    eq(W.snap(r48).arena, 1, 'and arena 1 has that seat for the next join');
    eq([W.snap(r48).you.side, W.snap(r48).you.lane], [-1, 24], 'the lane let go is the one farther from the squad (21, 22; 23 still kept)');
    const r49 = W.sock(R(49));
    W.join(r49);
    eq(W.snap(r49).arena, 2, 'then it is full again: seated 49 plus the one held');
    // At most 3 minutes from the first member's join.
    W.at(t1 + 170000);
    W.busy(seated);
    W.at(t1 + SQUAD_HOLD_MS - 1);
    eq(f1.held, 1, 'still held at 179,999 ms');
    const r50 = W.sock(R(50));
    W.join(r50);
    eq(W.snap(r50).arena, 2, 'so arena 1 is still full');
    W.at(t1 + SQUAD_HOLD_MS);
    eq(f1.held, 0, 'let go at 180,000 ms');
    const r51 = W.sock(R(51));
    W.join(r51);
    eq(W.snap(r51) && W.snap(r51).arena, 1, 'and its seat is the next join\'s');
    eq(f1.counts(W.clock.now()).seated, 50, 'arena 1: 50 seated');
  });

  t.case('late squad member goes to the squad arena when it has room, else the next', () => {
    const W = world();
    const sq = [U(1), U(2), U(3), U(4), U(5)];
    W.squads.set('SQ3K', sq);
    for (const m of sq) W.squadOf.set(m, 'SQ3K');
    W.online.add(U(1));                         // the others are offline: no seat is held
    const a = W.sock(U(1));
    W.join(a);
    eq(W.fight(1).held, 0, 'nobody else online: no seat held');
    const crowd = [];
    const r1 = W.sock(R(1));
    W.join(r1);
    crowd.push(r1);
    W.online.add(U(2));
    const b = W.sock(U(2));
    W.join(b);
    eq(W.snap(b).arena, 1, 'a late member goes to the squad\'s arena while it has room');
    eq([W.seat(U(2))[1].side, Math.abs(W.seat(U(2))[1].lane - W.seat(U(1))[1].lane)], [W.seat(U(1))[1].side, 1], 'beside the squad, on its side, though the other side has fewer');
    for (let n = 2; n <= 48; n++) { const ws = W.sock(R(n)); W.join(ws); crowd.push(ws); }
    eq(W.fight(1).counts(W.clock.now()).seated, 50, 'arena 1 full');
    W.online.add(U(3));
    const c = W.sock(U(3));
    W.join(c);
    eq(W.snap(c).arena, 2, 'the squad\'s arena full: the next arena with room');
    const stranger = W.sock(R(49));
    W.join(stranger);
    W.online.add(U(4));
    const d = W.sock(U(4));
    W.join(d);
    eq(W.snap(d).arena, 2, 'a member who comes with arena 1 full goes to arena 2, where the squad also stands');
    eq([W.seat(U(4))[1].side, Math.abs(W.seat(U(4))[1].lane - W.seat(U(3))[1].lane)], [W.seat(U(3))[1].side, 1], 'beside the squad mate there');
    // Coming back: their own arena when the squad stands there too, before a
    // lower-numbered arena of the squad's with room.
    W.leave(c);
    W.leave(crowd[0]);
    W.join(c);
    eq(W.snap(c).arena, 2, 'U(3) back in arena 2, their own, where U(4) stands');
    // And a member whose squad now stands only in another arena goes to it
    // (PROPOSAL, plan S): U(1) and U(2) leave arena 1, and U(1) comes back.
    W.leave(a);
    W.leave(b);
    W.join(a);
    eq(W.snap(a).arena, 2, 'U(1) goes to the squad in arena 2, not back to arena 1');
    eq(W.fight(1).counts(W.clock.now()).seated < 50, true, 'though arena 1 has room');
  });

  t.case('state.live describes the arena a join would use', () => {
    const W = world();
    const crowd = [];
    for (let n = 1; n <= 50; n++) { const ws = W.sock(R(n)); W.join(ws); crowd.push(ws); }
    W.at(T0 + ENTRANCE_MS);
    for (const ws of crowd.slice(0, 15)) W.input(ws, { op: 'fire', ...POKE, f: W.snap(ws).you.side });
    // The merge waits at most 2 s for the boss's attacks to land (R17).
    W.at(T0 + ENTRANCE_MS + 2001);
    const f1 = W.fight(1);
    eq([f1.mega, f1.state], [true, 'merging'], '15 active: arena 1 merges');
    let info = W.ev.liveInfo(W.clock.now());
    eq(info && Object.keys(info).sort(), ['arena', 'boss', 'ends', 'full', 'lv', 'mega', 'players'], 'exactly the seven live fields');
    eq(info && [info.lv, info.boss, info.arena], [1, 'cratermaw', 'lunar'], 'the level, the boss and its arena');
    eq(info && [info.mega, info.ends, info.full, info.players], [false, W.clock.now() + ENTRANCE_MS + CLOCK_MS, false, 50],
      'arena 1 full: a join would open a new one, not mega, its clock 10:00 after its entrance');
    const ws51 = W.sock(R(51));
    W.join(ws51);
    const f2 = W.fight(2);
    W.ev.step(W.clock.now());
    info = W.ev.liveInfo(W.clock.now());
    eq(info && [info.mega, info.ends, info.full, info.players], [false, f2.endsAt, false, 51], 'arena 2 with room, not mega: its clock; players counts both');
    W.leave(crowd[20]);
    info = W.ev.liveInfo(W.clock.now());
    eq(info && [info.mega, info.ends], [true, T0 + ENTRANCE_MS + CLOCK_MS + MERGE_MS], 'a seat free in arena 1: arena 1, mega, its clock paused by the merge');
    const frame = stateFrame({ on: true, next: null, live: info, now: W.clock.now() });
    eq(frame.live, info, 'the state frame carries it as it is');
    // Once every arena is over and no new one may open, nothing is live.
    W.at(T0 + 700000);
    eq(W.ev.liveInfo(W.clock.now()), null, 'every arena closed and the window gone: live null');
    ok(W.ev.over(W.clock.now()), 'the event is over');
  });

  t.case('resolveHandle kept 30 minutes after the end', async () => {
    const W = world();
    const a = W.sock(U(1)), b = W.sock(R(2)), c = W.sock(U(3));
    W.records.set(U(1), newRecord());
    W.records.set(U(3), () => Promise.reject(new Error('read failed')));
    for (const ws of [a, b, c]) W.join(ws);
    await settle();                             // the record reads come back
    const [hA, hB, hC] = [a, b, c].map((ws) => W.snap(ws).you.h);
    W.blocked.set(U(1), [U(3), U(9)]);
    W.blocked.set(R(2), () => Promise.reject(new Error('read failed')));
    eq(W.ev.resolveHandle({ arena: 1, h: hA }, W.clock.now()), { identity: U(1), shown: 'Tank 01' }, 'a seated player\'s handle: identity and the name shown');
    W.at(T0 + 60000);
    W.leave(c);
    eq(W.ev.resolveHandle({ arena: 1, h: hC }, W.clock.now()), { identity: U(3), shown: 'Tank 03' }, 'a player who left still resolves');
    const f1 = W.fight(1);
    const E = f1.endsAt;
    W.at(E);
    eq(f1.rec.end && f1.rec.end.at, E, 'the boss escapes at 0:00');
    await settle();
    const youA = W.last(a, 'endYou'), youB = W.last(b, 'endYou'), youC = W.last(c, 'endYou');
    eq(youA && youA.blocked, [hC], 'endYou carries the handles on this card of the players its recipient blocked');
    eq(youB && youB.blocked, [], 'a block read that fails sends the card with none');
    eq(youC && youC.blocked, [], 'a player who left before the end is sent theirs too');
    eq(W.loads, [U(1), R(2), U(3)], 'each record read at the first join');
    ok(youA && youA.record !== null && Array.isArray(youA.achievements), 'a record that was read: the card shows it, and the achievements this fight earned');
    eq([youB && youB.record, youB && youB.achievements, youC && youC.record, youC && youC.achievements], [null, null, null, null],
      'a record read that answered none, or failed: no record and no achievements, never a guess (R15)');
    eq(W.ev.resolveHandle({ arena: 1, h: hB }, E + 30 * 60000), { identity: R(2), shown: 'Tank 02' }, 'kept until 30 minutes after the end');
    eq(W.ev.resolveHandle({ arena: 1, h: hB }, E + 30 * 60000 + 1), null, 'and not a moment after');
    eq(W.ev.resolveHandle({ arena: 1, h: 'ZZ' }, E), null, 'a handle the arena never gave: null');
    eq(W.ev.resolveHandle({ arena: 2, h: hA }, E), null, 'an arena that never opened: null');
    eq(W.ev.resolveHandle(null, E), null, 'no target: null');
  });

  t.case('test arenas never count', async () => {
    let threw = null;
    try { world({ mega: true }); } catch (e) { threw = e; }
    ok(threw instanceof TypeError, 'a live event is never merged on request');
    const W = world({ test: true, mega: true, level: 2 });
    const dev = W.sock(U(1));
    W.join(dev);
    eq(W.snap(dev) && W.snap(dev).lv, 2, 'the developer is in their test boss');
    eq(W.ev.crowd(3, W.clock.now()), 3, 'a test crowd of 3');
    eq(dev.got.filter((f) => f.op === 'join').map((f) => f.p[1]), ['CPU 1', 'CPU 2', 'CPU 3'], 'named CPU 1 ... CPU 3');
    eq(W.fight(1).counts(W.clock.now()).seated, 4, 'four seated');
    eq(W.ev.crowd(2, W.clock.now()), 2, 'the crowd can shrink');
    eq(W.ev.liveInfo(W.clock.now()), null, 'live null with only a test arena');
    eq(W.ev.players(W.clock.now()), 0, 'its players are never counted');
    let bad = null;
    try { W.ev.crowd(50, W.clock.now()); } catch (e) { bad = e; }
    ok(bad instanceof RangeError, 'a crowd is 0-49');
    W.at(T0 + 1000);
    eq(W.fight(1).forceMerge(W.clock.now()), false, 'a merge is never forced in the entrance');
    W.at(T0 + 19999);
    eq(W.fight(1).merge, null, 'no merge before 20 s');
    W.at(T0 + 20000);
    ok(W.fight(1).merge !== null, 'the forced merge is called at +20 s');
    W.at(T0 + 22001);
    const megaAt = W.fight(1).rec.megaAt;
    ok(megaAt !== null && megaAt >= T0 + 20000 && megaAt <= T0 + 22000, `and begins within the 2 s it waits for the boss's attacks (at +${megaAt === null ? 'never' : megaAt - T0})`);
    eq(W.ev.resolveHandle({ arena: 1, h: W.snap(dev).you.h }, W.clock.now()), null, 'its handles resolve to nobody');
    W.leave(dev);
    eq(W.fight(1).state, 'ending', 'the developer leaves: it ends');
    eq(W.fight(1).rec.end && W.fight(1).rec.end.kind, 'escape', 'with the escape');
    W.at(W.clock.now() + ESCAPE_MS);
    ok(W.ev.over(W.clock.now()), 'and is over once closed');
    eq(W.ev.results(), { rows: [], joiners: [], cancelled: false }, 'results: none, nobody, not cancelled');
    // A developer who drops keeps the test arena for the 60 s hold.
    const V = world({ test: true, level: 3, t0: T0 });
    const dev2 = V.sock(U(2));
    V.join(dev2);
    V.ev.crowd(2, V.clock.now());
    V.at(T0 + 10000);
    V.leave(dev2, 'close');
    V.at(T0 + 69999);
    eq(V.fight(1).state, 'fighting', 'still fighting 1 ms before the hold runs out');
    V.at(T0 + 70000);
    eq([V.fight(1).state, V.fight(1).rec.end && V.fight(1).rec.end.at], ['ending', T0 + 70000], 'and over when it does');
    // The developer leaves while the forced merge waits for an attack to land:
    // the arena ends, and the merge never begins.
    const Mw = world({ test: true, mega: true, level: 1 });
    const dev4 = Mw.sock(U(4));
    Mw.join(dev4);
    Mw.at(T0 + 19000);
    Mw.fight(1).hooks.addRecord({ id: 'w1', weapon: 'carpet_bomb', t0: T0 + 19000, markerAt: T0 + 19000, impactAt: T0 + 21000, markers: [], seed: 1, targets: [], show: true });
    Mw.at(T0 + 20000);
    ok(Mw.fight(1).merge && Mw.fight(1).merge.at === null, 'the forced merge waits for the attack landing at +21 s');
    Mw.at(T0 + 20500);
    Mw.leave(dev4);
    Mw.at(T0 + 22000);
    eq([Mw.fight(1).state, Mw.fight(1).merge, Mw.fight(1).rec.megaAt], ['ending', null, null], 'the developer left: it ends, and the merge never begins');
    // Left alone with only the developer, a test boss is over by 15 minutes.
    const L = world({ test: true, level: 4 });
    const dev3 = L.sock(U(3));
    L.join(dev3);
    L.at(T0 + 15 * 60000);
    ok(L.ev.over(L.clock.now()), 'over by 15 minutes');
    let notTest = null;
    try { world().ev.crowd(1, T0); } catch (e) { notTest = e; }
    ok(notTest instanceof Error, 'a live event takes no computer tanks');
    await settle();
  });

  t.case('rack validation', () => {
    const W = world();
    const tries = [
      ['wall', 'mortar', 'cluster'], ['teleport', 'mortar', 'cluster'], ['mortar', 'mortar', 'cluster'], ['mortar', 'cluster'],
      ['mortar', 'cluster', 'napalm', 'gas'], ['nuke', 'mortar', 'cluster'], ['cannon', 'mortar', 'cluster'], 'mortar', null,
      ['mortar', 'cluster', 7],
    ];
    tries.forEach((rack, i) => {
      const ws = W.sock(R(i + 1));
      W.join(ws, { rack });
      eq(W.ops(ws), ['busy'], `rack ${JSON.stringify(rack)} refused`);
      eq(W.last(ws, 'busy') && W.last(ws, 'busy').why, 'input', 'busy, why input');
    });
    const none = W.sock(R(20));
    W.ev.join(none, null, W.clock.now());
    eq(W.last(none, 'busy') && W.last(none, 'busy').why, 'input', 'a join with no frame body: busy input');
    eq(W.fight(1).counts(W.clock.now()).seated, 0, 'none of them seated');
    const ws = W.sock(R(21));
    W.join(ws, { rack: ['gas', 'airstrike', 'minigun'], skin: 'hotpink' });
    const s = W.snap(ws);
    eq(s && s.me.ammo, { gas: 2, airstrike: 2, minigun: 2 }, 'three distinct specials from the pool: two shots each');
    eq(s && s.players.find((p) => p[0] === s.you.h)[2], 'olive', 'an unknown skin becomes olive');
    const g = W.sock(R(22));
    W.join(g, { skin: 'gold' });
    eq(W.snap(g).players.find((p) => p[0] === W.snap(g).you.h)[2], 'gold', 'a known skin is kept');
  });

  t.case('moving arena keeps the reload', () => {
    const W = world();
    const crowd = [];
    for (let n = 1; n <= 49; n++) { const ws = W.sock(R(n)); W.join(ws); crowd.push(ws); }
    const me = W.sock(U(1));
    W.join(me);
    W.join(W.sock(R(51)));                      // arena 2 opens
    const T = W.at(T0 + ENTRANCE_MS);
    W.input(me, { op: 'fire', ...POKE, f: W.snap(me).you.side });
    eq(W.last(me, 'you').cdUntil, T + 5000, 'fired in arena 1 at T');
    W.at(T + 100);
    W.leave(me);
    W.join(W.sock(R(52)));                      // arena 1 full again
    W.at(T + 200);
    W.join(me);
    const s = W.snap(me);
    eq(s && s.arena, 2, 'back within 5 s, arena 1 full: arena 2');
    eq(s && s.me.cdUntil, T + 5000, 'the snap shows the reload carried over');
    W.at(T + 1000);
    W.input(me, { op: 'fire', ...POKE, f: s.you.side });
    eq(W.last(me, 'you').cdUntil, T + 5000, 'a fire 1 s after is refused: reload');
    W.at(T + 4699);
    W.input(me, { op: 'fire', ...POKE, f: s.you.side });
    eq(W.seat(U(1))[1].totals.shots, 0, '301 ms early: still refused');
    W.at(T + 4700);
    W.input(me, { op: 'fire', ...POKE, f: s.you.side });
    eq(W.seat(U(1))[1].totals.shots, 1, '300 ms early: taken, in the new arena');
    eq(W.last(me, 'you').cdUntil, T + 10000, 'and the reload runs on from the first: lastFireAt + 5,000');
    W.leave(me);
    W.at(T + 4800);
    W.join(me);
    eq(W.snap(me).me.cdUntil, T + 10000, 'coming back keeps the newest reload');
    // Back to arena 1, whose seat holds the reload from T: the later one,
    // from arena 2, holds there too.
    W.leave(me);
    for (let n = 60; n <= 108; n++) W.join(W.sock(R(n)));     // arena 2 full
    W.leave(crowd[0]);                                          // a seat free in arena 1
    W.join(me);
    const back = W.snap(me);
    eq(back && [back.arena, back.me.cdUntil], [1, T + 10000], 'back in arena 1: the reload carried from arena 2, not its own older one');
    eq(W.seat(U(1))[1].totals.shots, 1, 'on arena 1\'s card again, its one shot');
  });

  t.case('a returning player gets their arena, totals and lane back', async () => {
    const W = world();
    for (let n = 1; n <= 50; n++) W.join(W.sock(R(n)));
    const me = W.sock(U(1));
    W.join(me);
    const others = [52, 53].map((n) => { const ws = W.sock(R(n)); W.join(ws); return ws; });
    const first = W.snap(me);
    eq(first.arena, 2, 'seated in arena 2');
    const f2 = W.fight(2);
    W.at(f2.startAt + 120000);                  // 2:00 into arena 2's fight
    // 300 damage dealt, as the fight counts it: the seat's own numbers, which
    // the card and the results row are made from (fight-damage's shots
    // earn them; here they stand ready).
    f2.seatOf(U(1)).totals.damage = 300;
    W.leave(me);
    eq(f2.seatOf(U(1)), null, 'left');
    W.at(f2.startAt + 180000);                  // 3:00
    eq(W.fight(1).counts(W.clock.now()).seated, 0, 'arena 1 has room (its players idled out)');
    W.join(me);
    const back = W.snap(me);
    eq(back && back.arena, 2, 'back in their own arena, not the lowest-numbered with room');
    eq(f2.seatOf(U(1)) && f2.seatOf(U(1)).totals.damage, 300, 'their numbers carry on');
    eq(back && [back.you.h, back.you.side, back.you.lane], [first.you.h, first.you.side, first.you.lane], 'with their handle, side and lane');
    // Their own arena full: the next open arena with room, on a new card.
    // R(52) idled out of arena 2 at 3:00; the next 99 joins fill arena 1 and
    // then arena 2, and one seat comes free in arena 1.
    const r52 = others[0];
    eq(f2.seatOf(R(52)), null, 'R(52) idled out of arena 2');
    const fillers = [];
    for (let n = 100; n <= 198; n++) { const ws = W.sock(R(n)); W.join(ws); fillers.push(ws); }
    eq([W.fight(1).counts(W.clock.now()).seated, f2.counts(W.clock.now()).seated], [50, 50], 'arenas 1 and 2 full');
    W.leave(fillers[0]);
    W.join(r52);
    const moved = W.snap(r52);
    eq(moved && moved.arena, 1, 'their arena full: the next open arena with room');
    eq(W.fight(1).seatOf(R(52)) && [W.fight(1).seatOf(R(52)).totals.joinedAt, W.fight(1).seatOf(R(52)).totals.damage], [W.clock.now(), 0], 'on a new card there');
    eq(W.ev.arenas.length, 2, 'no arena opened for it');
    // Both arenas end in the same millisecond. R(52) sat in both, and is
    // fighting in arena 1 at the end: they are sent arena 1's card only,
    // which their screen shows, never arena 2's. U(1), in no arena by then
    // (idled out), is still sent arena 2's.
    for (const at of [350000, 520000]) { W.at(T0 + at); W.busy([r52]); }
    eq(W.fight(1).endsAt, f2.endsAt, 'the two clocks end together');
    W.at(f2.endsAt);
    await settle();
    eq(r52.got.filter((f) => f.op === 'endYou').length, 1, 'R(52): one card, arena 1\'s');
    eq(W.last(r52, 'endYou') && W.last(r52, 'endYou').of, W.fight(1).results().length, 'the one for arena 1');
    eq(me.got.filter((f) => f.op === 'endYou').map((f) => f.of), [f2.results().length], 'U(1): arena 2\'s card');
    eq(W.asked.filter((x) => x === R(52)).length, 1, 'and R(52)\'s blocks are read for arena 1\'s card only');
  });
}
