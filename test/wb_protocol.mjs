// wb_protocol: the World Boss protocol, headless (Plan S task S13; spec 5.9,
// 5.12).
//
// server/worldboss/protocol.js builds the frames the fight does not build
// itself (a joining player's snap, the 5 Hz tick, the state), gives out the
// two-character handles, and sends every frame: an arena's frame turned into
// text once for all fifty sockets, each socket's own frames to it alone, and
// the backpressure tiers that keep one slow reader from costing the server
// its memory. These cases hold it to the pinned frame shapes (the plan's
// Shared shapes, which Plan C's client reads field for field), to the spec's
// tiers and budget, and to the privacy rule of 5.9: no frame ever carries an
// identity, an account id or a squad code. The fights are the real one
// (server/worldboss/fight.js) on the stub boss script, through the suites'
// own kit; the sockets are stand-ins with the four things the protocol asks
// of a socket: readyState, bufferedAmount, send and close.
//
// The case labels and their count (10) are the plan's. Each rule's edges are
// checked inside the case the rule belongs to.
//
// Two of the plan's sizes cannot hold for the pinned shapes, and the checks
// below say so where they make the measurement: an impact frame's thirteen
// pinned keys alone come to about 90 bytes before a single value, and a tick
// row [h, x, f, a] with a five-digit x is about 20 bytes, so fifty of them
// are about a kilobyte, not 700 bytes. The shapes are the contract with the
// client and stand; the sizes checked are what those shapes come to.
import { readFileSync } from 'node:fs';
import { makeSuite, makeArena, makeClock, KIT_RACK } from './wb/kit.mjs';
import { createFight } from '../server/worldboss/fight.js';
import { makeRng } from '../server/worldboss/rng.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { baseTerrain, decodeDug, laneX } from '../public/wb/arena-ground.js';
import { COOLDOWN_MS, ENTRANCE_MS, CLOCK_MS, BOSSES } from '../public/wb/wb-const.js';

// The protocol is loaded inside the cases, so that before it exists every case
// fails on its own line rather than the whole suite on the import.
const PROTOCOL = new URL('../server/worldboss/protocol.js', import.meta.url);
let P = null;
async function need() {
  if (!P) P = await import(PROTOCOL);
  return P;
}

const t = makeSuite('wb_protocol');
const { ok, eq } = t;

const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const UUID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ID = (n) => `u:${UUID(n)}`;
const KB = 1024;
const MB = 1024 * 1024;
const bytes = (frame) => Buffer.byteLength(JSON.stringify(frame), 'utf8');
const keysOf = (o) => Object.keys(o).sort();
const HANDLE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const HANDLE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{2}$/;

// A socket as the protocol sees one: open (readyState 1) until it is closed,
// with whatever bufferedAmount a case gives it; every text it was sent and its
// close are kept.
function sock(name, buffered = 0) {
  return {
    name, readyState: 1, bufferedAmount: buffered, sent: [], closed: null,
    send(s) { if (this.readyState !== 1) throw new Error(`${name}: send on a socket that is not open`); this.sent.push(s); },
    close(code, reason) { this.closed = { code, reason }; this.readyState = 2; },
  };
}
const ops = (s) => s.sent.map((x) => JSON.parse(x).op);

// A socket seated in an arena, as the sender learns of one: sent the snap of
// its join, then seen with an empty buffer once that snap has gone (a tick at
// 0 bytes), so a case starts from a seated socket that owes nothing and has
// no snap in flight. Its sent list starts empty, at `buffered` bytes.
function seated(out, name, buffered = 0) {
  const s = sock(name);
  out.one(s, { type: 'wb', op: 'snap' });
  out.arena([s], { type: 'wb', op: 'tick', t: 0, m: [], all: 0, hp: 1, endsAt: 2, mn: [] });
  s.sent = [];
  s.bufferedAmount = buffered;
  return s;
}

// A Cannon shell lobbed a short way out behind the player's own tank (f is
// their side), far from the boss: it lands on open ground and digs a crater.
const POKE = { w: 'cannon', a: 600, p: 8 };
// fight-end's crown shots: a Cannon shell from lane 1 or 2 onto the boss.
const CROWN = {
  '-1:1': { w: 'cannon', a: 800, p: 30, f: 1 },
  '1:1': { w: 'cannon', a: 800, p: 30, f: -1 },
  '-1:2': { w: 'cannon', a: 800, p: 30, f: 1 },
  '1:2': { w: 'cannon', a: 800, p: 30, f: -1 },
};
const crownOf = (A, id) => { const s = A.fight.seatOf(id); return CROWN[`${s.side}:${s.lane}`]; };
// The stub boss with its weak spot over its whole body: every shell that
// bursts on it is a weak hit, and three players' landing within a second make
// a volley.
const EXPOSED = Object.freeze({
  ...STUB,
  weakSpotAt(s, tMs) { const p = STUB.poseAt(s, tMs); return { x01: p.x01, y01: p.y01, r01: p.r01, exposed: true }; },
});

// Brings the fight up to the moment every shell in the air has landed.
function landAll(A) {
  for (let n = 0; n < 1000; n++) {
    const due = A.fight.shells().flatMap((s) => s.proj.filter((q) => !q.arrived && !q.dropped).map((q) => q.at));
    if (!due.length) return;
    A.step(Math.max(0, Math.min(...due) - A.clock.now()));
  }
  throw new Error('landAll: shells still in the air after 1,000 steps');
}

// The crater of every impact frame so far that dug one, in the order they came.
const cratersSent = (A) => A.frames.filter((e) => e.frame.op === 'impact' && e.frame.crater).map((e) => e.frame.crater);

// One arena of `level` with n players seated in the order joins fill it, the
// crowd held at the bar it starts with (so fires never grow it or call the
// merge), the boss's attacks and waves held, and the clock past the entrance.
function held(n, { level = 1, ev = null, script = null } = {}) {
  let A;
  if (ev || script) {
    const clock = makeClock();
    const frames = [];
    const fight = createFight({
      level, idx: 2, seed: 5, openAt: clock.now(), tuning: TUNING, script: script || STUB, volumes: STUB.HIT,
      out: (frame, to) => frames.push({ to, frame }), ...(ev ? { ev } : {}),
    });
    fight.hooks.holdAttacks();
    A = {
      fight, clock, frames,
      join(id, extra = {}) { return fight.join({ id, name: `Tank ${String(id).slice(-2)}`, squad: null, rack: KIT_RACK, skin: 'olive', ...extra }, clock.now()); },
      fire(id, shot) { return fight.fire(id, shot, clock.now()); },
      step(ms) { clock.advance(ms); fight.step(clock.now()); return clock.now(); },
    };
  } else A = makeArena({ level });
  A.fight.hooks.setMax(A.fight.boss.max);
  for (let k = 1; k <= n; k++) A.join(ID(k));
  A.step(ENTRANCE_MS);
  return A;
}

// ---- 1 ------------------------------------------------------------------------------
t.case('frame shapes and typical sizes', async () => {
  const { snapFrame, tickFrame, stateFrame } = await need();
  // An event's arena 2, so the snap names its event and its arena.
  const ev = { id: 42, day: '2026-11-02', playedDays: new Set(), recordOf: () => null, nextAt: () => null };
  const A = held(8, { ev });
  const me = A.fight.seatOf(ID(3));

  // shot: the pinned keys, one provisional end per projectile; a Cannon shell's
  // frame is within the spec's 100-250 B.
  eq(A.fire(ID(3), { ...POKE, f: me.side }).ok, true, 'the poke is taken');
  const shot = A.frames.filter((e) => e.frame.op === 'shot').pop().frame;
  eq(keysOf(shot), keysOf({ type: 0, op: 0, id: 0, h: 0, w: 0, a: 0, p: 0, f: 0, x: 0, y: 0, t0: 0, gen: 0, ends: 0 }), 'shot keys (Shared shapes)');
  ok(shot.ends.length === 1 && shot.ends[0].length === 4, `shot ends are [[endX, endY, endIndex, end]] (got ${JSON.stringify(shot.ends)})`);
  ok(bytes(shot) <= 250, `a Cannon shot frame is at most 250 B (got ${bytes(shot)})`);

  // impact: the pinned keys, no fz on a shell that landed while the fight takes
  // damage. Its size: the thirteen pinned keys with their quotes, colons and
  // commas come to 89 B with no value at all, so the spec's 40-90 B cannot hold
  // for this shape; a ground impact with a crater is checked at 200 B.
  const arrival = A.fight.shells().pop().proj[0].at;
  A.step(arrival - A.clock.now());
  const impact = A.frames.filter((e) => e.frame.op === 'impact').pop();
  ok(impact && impact.to === null, 'the impact went to the arena');
  const imp = impact ? impact.frame : {};
  eq(keysOf(imp), keysOf({ type: 0, op: 0, id: 0, k: 0, by: 0, dmg: 0, weak: 0, volley: 0, hp: 0, max: 0, crater: 0, burst: 0, minion: 0 }), 'impact keys (Shared shapes), no fz');
  ok(Array.isArray(imp.crater) && imp.crater.length === 4, `the poke dug a crater [x, y, r, mode] (got ${JSON.stringify(imp.crater)})`);
  const bare = JSON.stringify(Object.fromEntries(Object.keys(imp).map((k) => [k, 0]))).length - Object.keys(imp).length;
  ok(bare >= 85, `the impact's keys alone, with no values, take ${bare} B: the spec's 90 B is the shape's floor, not its size`);
  ok(bytes(imp) <= 200, `a ground impact frame is at most 200 B (got ${bytes(imp)})`);

  // snap: every pinned key and sub-key, and the values the fight holds.
  const snap = snapFrame(A.fight, ID(3), A.clock.now());
  eq(keysOf(snap), keysOf({
    type: 0, op: 0, ev: 0, arena: 0, arenaId: 0, bossId: 0, lv: 0, seed: 0, now: 0, clock: 0, boss: 0, you: 0, me: 0,
    players: 0, minions: 0, crates: 0, shells: 0, terrain: 0, craters: 0, tally: 0, events: 0,
  }), 'snap keys (Shared shapes)');
  eq([snap.type, snap.op, snap.ev, snap.arena, snap.arenaId, snap.bossId, snap.lv, snap.seed, snap.now],
    ['wb', 'snap', 42, 2, 'lunar', 'cratermaw', 1, 5, A.clock.now()], 'snap head: the event, arena 2, the lunar arena, its boss, level, seed and now');
  eq(snap.clock, { startAt: A.fight.startAt, pausedMs: 0, endsAt: A.fight.startAt + CLOCK_MS, pause: null }, 'snap clock');
  eq(keysOf(snap.boss), keysOf({ max: 0, hp: 0, phase: 0, phaseAt: 0, size: 0, mega: 0, megaAt: 0, xm: 0, gen: 0, script: 0 }), 'snap boss keys');
  eq([snap.boss.max, snap.boss.hp, snap.boss.phase, snap.boss.phaseAt, snap.boss.size, snap.boss.mega, snap.boss.megaAt, snap.boss.xm, snap.boss.gen],
    [A.fight.boss.max, A.fight.boss.hp, 1, null, 'S', false, null, null, A.fight.rec.gen], 'snap boss values');
  // The script records are the fight's own, as a copy: a client builds its boss
  // script from them and poses the boss where the server does.
  eq(snap.boss.script, A.fight.rec, 'snap boss.script is the fight records');
  ok(snap.boss.script !== A.fight.rec && snap.boss.script.attacks !== A.fight.rec.attacks, 'snap boss.script is a copy, not the fight\'s own object');
  const bossId = snap.bossId;
  const client = STUB.createScript({ bossId, seed: snap.seed, openAt: snap.boss.script.openAt }, snap.boss.script);
  const server = STUB.createScript({ bossId, seed: snap.seed, openAt: A.fight.rec.openAt }, A.fight.rec);
  eq(STUB.poseAt(client, A.clock.now()), STUB.poseAt(server, A.clock.now()), 'a script built from the snap poses the boss as the server does');
  eq(snap.you, { h: me.h, lane: me.lane, side: me.side }, 'snap you');
  eq(keysOf(snap.me), keysOf({ ammo: 0, cdUntil: 0, fuel: 0, hp: 0, alive: 0, respawnAt: 0, stun: 0 }), 'snap me keys');
  eq(snap.me, { ammo: { ...me.ammo }, cdUntil: me.lastFireAt + COOLDOWN_MS, fuel: Math.floor(me.fuel), hp: me.hp, alive: true, respawnAt: null, stun: 0 },
    'snap me: the player\'s rack, reload, fuel and tank');
  eq(snap.players.length, 8, 'snap players: every seat');
  ok(snap.players.every((r) => r.length === 11), 'each player row is [h, name, skin, side, lane, x, facing, aim, hp, alive, squad]');
  const row = snap.players.find((r) => r[0] === me.h);
  eq(row, [me.h, me.name, me.skin, me.side, me.lane, me.x, me.facing, me.aim, me.hp, true, null], 'the player\'s own row');
  eq([snap.minions, snap.crates, snap.shells], [[], [], []], 'no minions, crates or shells in flight once the poke has landed');
  eq(snap.tally, { volleys: 0, minions: 0, weak: 0 }, 'snap tally');
  // The arena's recent events: the poke's landing, where it dug, within 8 s.
  eq(snap.events.length, 1, 'one recent event, the poke\'s impact');
  const e = snap.events[0] || [];
  eq(e, ['impact', Math.round(shot.ends[0][0]), Math.round(shot.ends[0][1]), arrival, imp.dmg], 'the impact event [k, x, y, at, dmg], where and when the shell landed');
  eq(snapFrame(A.fight, ID(3), arrival + 7999).events.length, 1, 'an event 7.999 s old is still recent');
  eq(snapFrame(A.fight, ID(3), arrival + 8000).events, [], 'an event 8 s old is no longer recent');
  // A volley on an exposed weak spot: players 2 and 4 crown the boss with the
  // Cannon, and 300 ms later player 1's Cluster bursts over it, three of its
  // bomblets landing on the weak spot within the same second. The first of
  // them makes the volley (three players); the next two land inside it and
  // add nobody, so the volley is made once. Each landing is an event where
  // its impact frame put it, when it landed: a volley only where a volley
  // frame was sent.
  const V = held(4, { script: EXPOSED });
  eq(V.fire(ID(2), crownOf(V, ID(2))).ok && V.fire(ID(4), crownOf(V, ID(4))).ok, true, 'the two crowns are taken');
  V.step(300);
  eq(V.fire(ID(1), { w: 'cluster', a: 800, p: 28, f: 1 }).ok, true, 'the Cluster is taken');
  const landsAt = new Map(V.fight.shells().flatMap((s) => s.proj.map((q, k) => [`${s.frame.id}.${k}`, q.at])));
  landAll(V);
  const vEvents = snapFrame(V.fight, ID(1), V.clock.now()).events;
  const want = [];
  V.frames.forEach((f, i) => {
    const fr = f.frame;
    if (fr.op !== 'impact' || fr.fz) return;
    const at = landsAt.get(`${fr.id}.${fr.k}`);
    // Where it burst or dug (a Cannon's and a Cluster's crater fold no extra
    // depth into its y; only the Bunker Buster's does).
    const p = fr.crater || fr.burst;
    if (!p) return;
    const [x, y] = [Math.round(p[0]), Math.round(p[1])];
    want.push(['impact', x, y, at, fr.dmg]);
    if (fr.weak) want.push(['weak', x, y, at]);
    const nx = V.frames[i + 1];
    if (nx && nx.frame.op === 'volley') want.push(['volley', x, y, at]);
  });
  const kinds = vEvents.map((r) => r[0]);
  eq([kinds.filter((k) => k === 'weak').length, kinds.filter((k) => k === 'volley').length], [5, 1], 'five weak hits, one volley made');
  eq(V.frames.filter((f) => f.frame.op === 'impact' && f.frame.volley).length, 3, 'three hits landed inside the volley');
  eq(vEvents, want, 'each landing that burst or dug is an impact, where and when it landed, with the damage it did, then its weak hit and the volley it made');

  // A storm of split shells: fifty Cluster pokes land some 270 bursts and
  // craters within 1.4 s. The snap keeps the newest 128, so it cannot grow
  // past its size however many land.
  const C = held(50);
  for (const s of C.fight.seats()) C.fire(s.id, { w: 'cluster', a: 600, p: 20, f: s.side });
  landAll(C);
  const landed = C.frames.filter((f) => f.frame.op === 'impact' && (f.frame.crater || f.frame.burst)).length;
  ok(landed > 128, `the storm landed more than 128 (${landed})`);
  const storm = snapFrame(C.fight, ID(1), C.clock.now()).events;
  eq(storm.length, 128, 'the snap carries the newest 128 events');
  ok(storm.every((r, i) => i === 0 || r[3] >= storm[i - 1][3]), 'oldest first');
  const lastHit = C.frames.filter((f) => f.frame.op === 'impact' && (f.frame.crater || f.frame.burst)).pop().frame;
  eq(storm[storm.length - 1].slice(0, 2), ['impact', Math.round((lastHit.crater || lastHit.burst)[0])], 'the newest is the last to land');
  ok(bytes(storm) <= 5 * KB, `128 events take at most 5 KB (${bytes(storm)} B)`);

  // A stun is told while it lasts, and not after.
  A.fight.hooks.stun(ID(3), 3000);
  const stunned = A.fight.seatOf(ID(3)).stunUntil;
  eq(snapFrame(A.fight, ID(3), A.clock.now()).me.stun, stunned, 'a stunned player\'s snap carries when the stun ends');
  A.step(3000);
  eq(snapFrame(A.fight, ID(3), A.clock.now()).me.stun, 0, 'once it has ended, 0');
  ok(bytes(snap) < 25 * KB, `an early snap is well inside the spec's 12-25 KB (got ${bytes(snap)} B)`);
  let threw = null;
  try { snapFrame(A.fight, ID(99), A.clock.now()); } catch (err) { threw = err; }
  ok(threw && /no seat/.test(threw.message), `a snap for an identity with no seat in the arena is refused, saying so (${threw && threw.message})`);
  ok(threw && !String(threw.message).includes(UUID(99)), 'and the refusal does not repeat the identity');
  // A fight that belongs to no event (a suite, the harness) names none.
  const B = held(1);
  eq(snapFrame(B.fight, ID(1), B.clock.now()).ev, null, 'a fight with no event: snap ev null');

  // tick: the pinned keys; fifty movers. A row [h, x, f, a] is about 20 B (a
  // two-character handle in quotes, a five-digit x), so fifty rows are about
  // 1 KB: the plan's 700 B cannot hold for this shape. Checked: every row at
  // most 22 B, and the frame at most 1,250 B.
  const F = makeArena({ level: 1 });
  for (let k = 1; k <= 50; k++) eq(F.join(ID(k)).ok, true, `player ${k} seated`);
  F.step(ENTRANCE_MS);
  for (const s of F.fight.seats()) F.fight.aim(s.id, 1745, F.clock.now());   // four-digit aims, the longer case
  const tick = tickFrame(F.fight, F.clock.now(), false);
  eq(keysOf(tick), keysOf({ type: 0, op: 0, t: 0, m: 0, all: 0, hp: 0, endsAt: 0, mn: 0 }), 'tick keys (Shared shapes)');
  eq(tick.m.length, 50, 'every tank is a mover the first time a tick sees it');
  ok(tick.m.every((r) => r.length === 4 && HANDLE_RE.test(r[0]) && Number.isInteger(r[1]) && (r[2] === 1 || r[2] === -1) && Number.isInteger(r[3])),
    'each mover is [h, x, f, a]: a handle, whole units, a facing, tenths of a degree');
  const widest = Math.max(...tick.m.map((r) => JSON.stringify(r).length + 1));
  ok(widest <= 22, `a mover row takes at most 22 B (got ${widest})`);
  ok(bytes(tick) <= 1250, `a tick with 50 movers is at most 1,250 B (got ${bytes(tick)})`);
  const idle = tickFrame(F.fight, F.clock.now() + 1000, false);
  ok(idle.m.length === 0 && bytes(idle) >= 50 && bytes(idle) <= 200, `a tick with nobody moving is 50-200 B (got ${bytes(idle)} B, ${idle.m.length} movers)`);

  // state: about 150 B with a live boss.
  const st = stateFrame({ on: true, next: 1793613600000, live: { lv: 3, boss: 'hydra', arena: 'skyline', mega: false, ends: 1793578203000, players: 137, full: false }, now: 1793577612345 });
  ok(bytes(st) >= 100 && bytes(st) <= 200, `a live state frame is about 150 B (got ${bytes(st)})`);
});

// ---- 2 ------------------------------------------------------------------------------
t.case('snap carries only the dug stretches', async () => {
  const { snapFrame } = await need();
  const A = held(10);
  const base = baseTerrain('lunar').terrain;
  const terrainOf = (snap) => decodeDug(snap.terrain, base);
  const chars = (snap) => snap.terrain.reduce((n, d) => n + d[1].length, 0);
  const first = snapFrame(A.fight, ID(1), A.clock.now());
  eq(first.terrain, [], 'untouched ground: no dug stretch');
  eq(first.craters, [], 'untouched ground: no crater');

  // Ten pokes, one from each player: ten craters on open ground.
  for (let k = 1; k <= 10; k++) eq(A.fire(ID(k), { ...POKE, f: A.fight.seatOf(ID(k)).side }).ok, true, `poke ${k} taken`);
  landAll(A);
  const ten = cratersSent(A);
  eq(ten.length, 10, 'ten pokes dug ten craters');
  const snap10 = snapFrame(A.fight, ID(1), A.clock.now());
  ok(snap10.terrain.length >= 1, 'the dug stretches are sent');
  ok(chars(snap10) > 0 && chars(snap10) <= 8 * KB, `ten craters come to a few KB of base64 (got ${chars(snap10)} chars in ${snap10.terrain.length} stretches)`);
  // Decoded, the snap's ground is the fight's on every sample, and between two
  // samples it is the straight line joining them (5.9 samples every 4 units).
  // A crater's wall is near vertical, so a column inside a wall, between two
  // samples, can lie far off the server's: 98 units at worst for these ten
  // (a Cannon crater's radius is 600). That is the spec's sampling, and only
  // the ground drawn is that close; every shell still ends where the server
  // says (5.7).
  const g = A.fight.terrain, d = terrainOf(snap10);
  const inStretch = new Uint8Array(g.length);
  for (const [x0, b64] of snap10.terrain) {
    const n = Buffer.from(b64, 'base64').length / 2;
    for (let x = x0; x <= Math.min(x0 + 4 * (n - 1), g.length - 1); x++) inStretch[x] = 1;
  }
  let grid = 0, line = 0, outside = 0, worst = 0;
  for (let x = 0; x < g.length; x++) {
    worst = Math.max(worst, Math.abs(d[x] - g[x]));
    if (!inStretch[x]) { if (d[x] !== g[x] || g[x] !== base[x]) outside++; continue; }
    if (x % 4 === 0 && d[x] !== g[x]) grid++;
    const a = Math.floor(x / 4) * 4, b = Math.min(a + 4, g.length - 1);
    if (x % 4 !== 0 && d[x] !== Math.round(g[a] + ((g[b] - g[a]) * (x - a)) / (b - a))) line++;
  }
  eq(outside, 0, 'outside the stretches the ground is untouched, and the snap leaves it so');
  eq(grid, 0, 'decoded, the snap\'s ground equals the fight\'s on every sample (every 4 units)');
  eq(line, 0, 'and between two samples it is the line joining the fight\'s heights there');
  ok(worst <= 120, `a column inside a crater wall is the furthest off: ${worst} units here`);
  // Every stretch starts on the 4-unit grid and lies around ground that was dug.
  ok(snap10.terrain.every((s) => Number.isInteger(s[0]) && s[0] % 4 === 0), 'each stretch starts on the sample grid');
  const dugCols = [];
  for (let x = 0; x < g.length; x++) if (g[x] !== base[x]) dugCols.push(x);
  const covered = (x) => snap10.terrain.some(([x0, b64]) => x >= x0 && x <= x0 + 4 * (Buffer.from(b64, 'base64').length / 2 - 1));
  ok(dugCols.length > 0 && dugCols.every(covered), 'every dug column lies inside a sent stretch');
  const span = snap10.terrain.reduce((n, [, b64]) => n + Buffer.from(b64, 'base64').length / 2, 0) * 4;
  ok(span < g.length / 4, `only the dug stretches are sent: ${span} of ${g.length} columns`);
  eq(snap10.craters, ten, 'the snap\'s craters are the ten dug, in the order they were dug');

  // Thirty more: the snap keeps the newest 32.
  for (let round = 0; round < 3; round++) {
    A.step(COOLDOWN_MS);
    for (let k = 1; k <= 10; k++) eq(A.fire(ID(k), { ...POKE, f: A.fight.seatOf(ID(k)).side }).ok, true, `poke ${k} of round ${round + 2} taken`);
    landAll(A);
  }
  const forty = cratersSent(A);
  eq(forty.length, 40, 'forty craters dug');
  eq(snapFrame(A.fight, ID(1), A.clock.now()).craters, forty.slice(-32), 'the snap carries the newest 32 craters, oldest first');

  // The whole world dug (every column one unit deeper than the untouched
  // ground): one stretch, within the spec's "at most about 33 KB".
  const W = held(1);
  const T = W.fight.terrain;
  for (let x = 0; x < T.length; x++) T[x] = base[x] + 1;
  const whole = snapFrame(W.fight, ID(1), W.clock.now());
  eq(whole.terrain.length, 1, 'a whole world dug is one stretch');
  ok(chars(whole) <= 34000, `the whole world is at most 34,000 chars of base64 (got ${chars(whole)})`);
  const dw = terrainOf(whole);
  let onGrid = 0, near2 = 0;
  for (let x = 0; x < T.length; x++) {
    if ((x % 4 === 0 || x === T.length - 1) && dw[x] !== T[x]) onGrid++;
    if (Math.abs(dw[x] - T[x]) > 2) near2++;
  }
  eq(onGrid, 0, 'and decodes to the ground exactly on every sample, the world\'s last column included');
  eq(near2, 0, 'and within 2 units at every column');
});

// ---- 3 ------------------------------------------------------------------------------
t.case('handles carry no account ids and are 2 chars', async () => {
  const { newHandle } = await need();
  // The alphabet: 31 characters with no 0/O and no 1/I/L, so a handle read off
  // a card can be said and typed back without a mix-up.
  const taken = new Set();
  const rng = makeRng(11);
  const first = newHandle(taken, rng);
  ok(HANDLE_RE.test(first), `a handle is two characters of the alphabet (got ${JSON.stringify(first)})`);
  ok(taken.has(first), 'the handle given is taken');
  for (let n = 1; n < HANDLE_ABC.length ** 2; n++) newHandle(taken, rng);
  eq(taken.size, 961, 'all 961 handles can be given, each once');
  ok([...taken].every((h) => HANDLE_RE.test(h)), 'every one is two characters of the alphabet');
  eq(newHandle(taken, rng), null, 'with all 961 taken there is none to give');
  // With one left, that one is given, wherever the draw lands.
  const all = new Set(taken);
  all.delete('Q7');
  eq(newHandle(all, makeRng(3)), 'Q7', 'the last free handle is given');
  // The same seed draws the same handles; another seed others.
  const draw = (seed) => { const s = new Set(); const r = makeRng(seed); return Array.from({ length: 8 }, () => newHandle(s, r)); };
  eq(draw(7), draw(7), 'the same stream gives the same handles');
  ok(JSON.stringify(draw(7)) !== JSON.stringify(draw(8)), 'another stream gives others');
  let threw = 0;
  const setLike = { has: () => false, add() {} };    // would take every handle, never keep one
  for (const bad of [[null, makeRng(1)], [[], makeRng(1)], [setLike, makeRng(1)], [new Set(), null], [new Set(), {}]]) {
    try { newHandle(...bad); } catch (err) { threw++; }
  }
  eq(threw, 5, 'a taken Set and a stream with int() are required');

  // An arena's handles: two characters each, every one different, and none
  // with any part of the identity behind it.
  const A = held(50);
  const hs = A.fight.seats().map((s) => s.h);
  eq(new Set(hs).size, 50, 'fifty players, fifty handles');
  ok(hs.every((h) => HANDLE_RE.test(h)), 'every handle is two characters of the alphabet');
  ok(A.frames.every((e) => !JSON.stringify(e.frame).includes('00000000-0000-4000-8000')), 'no frame of the fifty joins carries an account id');
  // A player who leaves and comes back has their own handle again, and a new
  // player never gets a handle that was given before in the arena.
  const was = A.fight.seatOf(ID(7)).h;
  A.fight.leave(ID(7), A.clock.now(), 'leave');
  eq(A.join(ID(7)).h, was, 'a player coming back has their handle again');
  A.fight.leave(ID(8), A.clock.now(), 'leave');
  const fresh = A.join(ID(51));
  ok(fresh.ok && !hs.includes(fresh.h) && HANDLE_RE.test(fresh.h), `a new player gets a handle never given here (got ${fresh.h})`);
});

// ---- 4 ------------------------------------------------------------------------------
t.case('no squad code, squad id or account id in any wb frame', async () => {
  const { snapFrame, tickFrame, stateFrame, createOut } = await need();
  // Twelve players, six of them in squad SQ7K (identity 1 among them), and a
  // boss that attacks: a whole fight run to its end, every frame kept.
  const A = makeArena({ level: 1, attacks: true });
  for (let k = 1; k <= 12; k++) eq(A.join(ID(k), { squad: k <= 6 ? 'SQ7K' : null }).ok, true, `player ${k} seated`);
  const socks = new Map();
  for (let k = 1; k <= 12; k++) socks.set(ID(k), sock(`p${k}`));
  const out = createOut({});
  const texts = [];
  const send = (frame) => texts.push(JSON.stringify(frame));
  let n = 0;
  for (let step = 0; A.fight.state !== 'closed' && step < 4000; step++) {
    A.step(200);
    const now = A.clock.now();
    send(tickFrame(A.fight, now, step % 10 === 0));
    // Every player fires whenever their reload allows: at the boss when their
    // lane has a crown shot, else a poke.
    for (const s of A.fight.seats()) {
      if (!s.alive || (s.lastFireAt !== null && now < s.lastFireAt + COOLDOWN_MS)) continue;
      A.fire(s.id, crownOf(A, s.id) || { ...POKE, f: s.side });
      A.drive(s.id, 0);
    }
    if (step % 150 === 0) for (const id of socks.keys()) if (A.fight.seatOf(id)) { send(snapFrame(A.fight, id, now)); n++; }
  }
  eq(A.fight.state, 'closed', 'the fight ran to its end');
  ok(n >= 12, `snaps were taken through the fight (${n})`);
  send(stateFrame({ on: true, next: null, live: { lv: 1, boss: 'cratermaw', arena: 'lunar', mega: false, ends: A.fight.endsAt, players: 12, full: false, squad: 'SQ7K', who: ID(1) }, now: A.clock.now() }));
  // The fight's own frames, sent as the event sends them: the arena's to every
  // socket, a player's own to that socket.
  for (const e of A.frames) {
    send(e.frame);
    if (e.to === null) out.arena(socks.values(), e.frame);
    else out.one(socks.get(e.to), e.frame);
  }
  const wire = [...socks.values()].flatMap((s) => s.sent);
  const opsSeen = new Set(A.frames.map((e) => e.frame.op));
  ok(['join', 'shot', 'impact', 'atk', 'end', 'endYou', 'you'].every((op) => opsSeen.has(op)), `the fight sent joins, shots, impacts, attacks and its end (${[...opsSeen].join(' ')})`);
  ok(wire.length > 1000, `the sockets were sent the fight (${wire.length} texts)`);
  const leaks = (s) => s.includes('SQ7K') || s.includes('00000000-0000-4000-8000') || /u:[0-9a-f]{8}/.test(s);
  eq(texts.filter(leaks).length, 0, 'no frame built carries the squad code, an account id or an identity');
  eq(wire.filter(leaks).length, 0, 'no text sent carries them either');
  // The squad is a small number: the six of SQ7K share squad 1, the rest none.
  const joins = A.frames.filter((e) => e.frame.op === 'join').map((e) => e.frame.p);
  eq(joins.map((p) => p[7]), [1, 1, 1, 1, 1, 1, null, null, null, null, null, null], 'join frames carry squad number 1 for SQ7K and null for the rest');
  const snapRows = JSON.parse(texts.find((s) => s.includes('"op":"snap"'))).players.map((r) => r[10]);
  eq(snapRows, [1, 1, 1, 1, 1, 1, null, null, null, null, null, null], 'snap rows carry the same squad numbers');
});

// ---- 5 ------------------------------------------------------------------------------
t.case('stringify once for an arena broadcast', async () => {
  const { createOut } = await need();
  const out = createOut({});
  const socks = Array.from({ length: 50 }, (_, i) => sock(`s${i}`));
  const frame = { type: 'wb', op: 'impact', id: 9, k: 0, by: 'AB', dmg: 25, weak: false, volley: null, hp: 900, max: 1000, crater: [20000, 4300, 60, 'crater'], burst: null, minion: null };
  const real = JSON.stringify;
  let calls = 0;
  JSON.stringify = function spy(...args) { calls++; return real.apply(this, args); };
  try {
    out.arena(socks, frame);
  } finally {
    JSON.stringify = real;
  }
  eq(calls, 1, 'one JSON.stringify for 50 sockets');
  eq(socks.map((s) => s.sent.length), Array(50).fill(1), 'each socket was sent the frame once');
  ok(socks.every((s) => s.sent[0] === socks[0].sent[0]) && socks[0].sent[0] === real(frame), 'the very same text, the frame as JSON');
  // A tick no socket takes is never turned into text at all.
  const slow = Array.from({ length: 5 }, (_, i) => sock(`slow${i}`, 40 * KB));
  calls = 0;
  JSON.stringify = function spy(...args) { calls++; return real.apply(this, args); };
  try {
    out.arena(slow, { type: 'wb', op: 'tick', t: 1, m: [], all: 0, hp: 1, endsAt: 2, mn: [] });
  } finally {
    JSON.stringify = real;
  }
  eq(calls, 0, 'a tick skipped by every socket is not stringified');
  // Sockets that are not open are passed over, and the rest still served.
  const mixed = [sock('a'), { ...sock('closing'), readyState: 2 }, sock('b'), { ...sock('closed'), readyState: 3 }];
  out.arena(mixed, frame);
  eq(mixed.map((s) => s.sent.length), [1, 0, 1, 0], 'only the open sockets are sent the frame');
  // A socket whose send throws costs only itself the frame.
  const bad = sock('bad');
  bad.send = () => { throw new Error('boom'); };
  const after = sock('after');
  out.arena([bad, after], frame);
  eq(after.sent.length, 1, 'a send that throws does not stop the broadcast');
  // A frame that is not an object is a fault, never the text "null" on the wire.
  let refused = 0;
  for (const f of [null, undefined, 'impact', 5]) {
    try { out.arena([after], f); } catch (err) { refused++; }
    try { out.one(after, f); } catch (err) { refused++; }
  }
  eq(refused, 8, 'arena and one refuse a frame that is not an object');
  eq(after.sent.length, 1, 'and send nothing for it');
});

// ---- 6 ------------------------------------------------------------------------------
t.case('end shared, endYou private', async () => {
  const { createOut } = await need();
  // Four players, the boss on a small bar: the first crown shot ends it.
  const A = makeArena({ level: 1 });
  for (let k = 1; k <= 4; k++) A.join(ID(k));
  A.fight.hooks.setMax(10);
  A.step(ENTRANCE_MS);
  eq(A.fire(ID(1), crownOf(A, ID(1))).ok, true, 'the crown shot is taken');
  landAll(A);
  eq(A.fight.state, 'ending', 'the shot ended the fight');
  const socks = new Map([1, 2, 3, 4].map((k) => [ID(k), sock(`p${k}`)]));
  const other = sock('watcher');          // a socket in the arena with no seat of its own
  const out = createOut({});
  for (const e of A.frames) {
    if (e.to === null) out.arena([...socks.values(), other], e.frame);
    else out.one(socks.get(e.to), e.frame);
  }
  const ends = A.frames.filter((e) => e.frame.op === 'end');
  eq(ends.length, 1, 'one end frame');
  eq(ends[0] && ends[0].to, null, 'the end frame goes to the arena');
  const yous = A.frames.filter((e) => e.frame.op === 'endYou');
  eq(yous.map((e) => e.to).sort(), [ID(1), ID(2), ID(3), ID(4)].sort(), 'one endYou for each player, to that player alone');
  const endText = [...socks.values(), other].map((s) => s.sent.filter((x) => JSON.parse(x).op === 'end'));
  ok(endText.every((l) => l.length === 1 && l[0] === endText[0][0]), 'every socket, the watcher too, got the same end text once');
  const card = JSON.parse(endText[0][0]).card.rows;
  for (const [id, s] of socks) {
    const mine = s.sent.map((x) => JSON.parse(x)).filter((f) => f.op === 'endYou');
    eq(mine.length, 1, `${s.name} got exactly one endYou`);
    const h = A.fight.seatOf(id).h;
    const r = card.find((c) => c[0] === h);
    ok(mine[0] && r && mine[0].rank === r[4] && mine[0].dmg === r[2] && mine[0].shareBp === r[3], `${s.name}'s endYou is its own card row`);
  }
  eq(ops(other).filter((op) => op === 'endYou').length, 0, 'the watcher got no endYou');
  // The shared frame carries none of a player's own numbers.
  const end = JSON.parse(endText[0][0]);
  ok(['achievements', 'blocked', 'streak', 'bestStreak', 'record', 'credit', 'rank'].every((k) => !(k in end)), 'the end frame has no private field');
});

// ---- 7 ------------------------------------------------------------------------------
t.case('backpressure tiers', async () => {
  const { createOut, stateFrame, STATE_CHANGING, COSMETIC } = await need();
  eq([...STATE_CHANGING].sort(), ['shot', 'impact', 'reend', 'atk', 'hit', 'phase', 'grow', 'mega', 'join', 'left', 'respawn', 'minion', 'crate', 'end', 'endYou', 'you', 'state', 'stage'].sort(),
    'the state-changing frames are the spec\'s eighteen (5.12; stage, ruling C10-N43)');
  eq([...COSMETIC], ['volley'], 'the cosmetic frame is volley');
  const detached = [];
  const out = createOut({ onDetach: (ws) => detached.push(ws.name) });
  const tick = { type: 'wb', op: 'tick', t: 1, m: [], all: 0, hp: 1, endsAt: 2, mn: [] };
  const impact = { type: 'wb', op: 'impact', id: 1, k: 0, by: 'AB', dmg: 0, weak: false, volley: null, hp: 1, max: 1, crater: null, burst: null, minion: null, fz: 1 };
  const volley = { type: 'wb', op: 'volley', n: 3, hs: ['AB', 'CD', 'EF'], at: 1 };
  const s = seated(out, 's');

  // 40 KB: the tick is skipped, the impact and the volley sent.
  s.bufferedAmount = 40 * KB;
  out.arena([s], tick); out.arena([s], impact); out.arena([s], volley);
  eq(ops(s), ['impact', 'volley'], '40 KB: tick skipped, impact and volley sent');
  eq(out.drained(s), false, 'below 96 KB nothing is owed a snap');
  eq(out.stats().framesSkipped, 1, 'one frame skipped so far');

  // 100 KB: the volley skipped too, every state-changing frame still sent, and
  // the socket owed a fresh snap.
  s.sent = [];
  s.bufferedAmount = 100 * KB;
  out.arena([s], tick); out.arena([s], volley); out.arena([s], impact);
  eq(ops(s), ['impact'], '100 KB: tick and volley skipped, impact sent');
  for (const op of STATE_CHANGING) out.arena([s], { type: 'wb', op });
  eq(ops(s).length, 1 + STATE_CHANGING.size, '100 KB: every state-changing frame is sent');
  out.one(s, { type: 'wb', op: 'pong', c: 1, now: 2 });
  eq(ops(s).pop(), 'pong', 'a private frame is sent whatever the buffer');
  eq(out.drained(s), false, 'not drained while still above 32 KB');
  eq(out.stats().framesSkipped, 3, 'three frames skipped so far');

  // Drained to 20 KB: owed its snap, once.
  s.bufferedAmount = 20 * KB;
  eq(out.drained(s), true, 'drained below 32 KB: the snap is owed');
  eq(out.drained(s), false, 'and only once');
  out.arena([s], tick);
  eq(ops(s).pop(), 'tick', 'at 20 KB the tick is sent again');

  // The edges: skipped only past each limit; drained only below 32 KB.
  const e = seated(out, 'edge');
  e.bufferedAmount = 32 * KB; out.arena([e], tick);
  e.bufferedAmount = 32 * KB + 1; out.arena([e], tick);
  e.bufferedAmount = 96 * KB; out.arena([e], volley);
  e.bufferedAmount = 0;
  eq(out.drained(e), false, 'exactly 96 KB owes no snap');
  e.bufferedAmount = 96 * KB + 1; out.arena([e], volley);
  eq(ops(e), ['tick', 'volley'], 'a tick is skipped only past 32 KB and a volley only past 96 KB');
  e.bufferedAmount = 32 * KB;
  eq(out.drained(e), false, 'exactly 32 KB is not below 32 KB');
  e.bufferedAmount = 32 * KB - 1;
  eq(out.drained(e), true, 'one byte below 32 KB is drained');
  // A private frame past 96 KB also owes a snap.
  const p = seated(out, 'private', 97 * KB);
  out.one(p, { type: 'wb', op: 'you', ammo: {}, cdUntil: 0, fuel: 4500, stun: 0 });
  p.bufferedAmount = 0;
  eq(out.drained(p), true, 'a socket that went past 96 KB with a private frame is owed a snap too');

  // A fresh snap pays what is owed, and its own bytes never owe another. A
  // late snap is larger than 64 KB (the boss's attack records alone reach
  // 40 KB four minutes into a mega fight), so a socket just under 32 KB is past
  // 96 KB with the snap alone, and would otherwise be sent snap after snap,
  // one each time it drained.
  const z = seated(out, 'snapped', 120 * KB);
  out.arena([z], tick);
  z.bufferedAmount = 20 * KB;
  eq(out.drained(z), true, 'past 96 KB, then drained: a snap is owed');
  out.one(z, { type: 'wb', op: 'snap' });
  z.bufferedAmount = 20 * KB + 90 * KB;          // the snap itself took it past 96 KB
  out.arena([z], tick); out.arena([z], volley); out.arena([z], impact);
  eq(ops(z), ['snap', 'impact'], 'behind the snap the tick and the volley wait, the impact is sent');
  z.bufferedAmount = 31 * KB;
  eq(out.drained(z), false, 'the snap\'s own bytes owe no second snap');
  z.bufferedAmount = 100 * KB;                   // once the snap has drained, judged afresh
  out.arena([z], tick);
  z.bufferedAmount = 10 * KB;
  eq(out.drained(z), true, 'past 96 KB again after the snap drained: a new one is owed');
  const y = seated(out, 'paid', 100 * KB);
  out.arena([y], tick);
  out.one(y, { type: 'wb', op: 'snap' });         // a resume's snap, say
  y.bufferedAmount = 0;
  eq(out.drained(y), false, 'a snap sent for any reason pays the snap owed');

  // 300 KB: the sweep detaches it with 4031 slow, and it is sent nothing more.
  s.bufferedAmount = 256 * KB;
  out.sweep();
  eq(s.closed, null, 'exactly 256 KB stays');
  s.bufferedAmount = 300 * KB;
  out.sweep();
  eq(s.closed, { code: 4031, reason: 'slow' }, '300 KB: closed 4031 slow');
  eq(detached, ['s'], 'onDetach is told, once');
  eq(out.stats().socketsDetached, 1, 'stats count the detach');
  s.readyState = 1;           // were the close slow to take, it is still never sent to
  const before = s.sent.length;
  out.arena([s], impact); out.one(s, impact);
  eq(s.sent.length, before, 'a detached socket is sent nothing');
  eq(out.drained(s), false, 'and is never owed a snap');
  out.sweep();
  eq(detached, ['s'], 'and is not detached twice');

  // Only a socket seated in an arena is the sweep's to let go: 5.12 detaches
  // a socket "from its arena", and 5.14 has the server close no other. Every
  // wb1 socket is sent the state, on its hello and at each broadcast, and a
  // ping or a record is answered with no seat at all; the same connection may
  // be in a normal match, whose room frames (a room's join is about 345 KB)
  // fill its buffer, and a 4031 there would end that match.
  const st = stateFrame({ on: true, next: null, live: null, now: 1 });
  const home = sock('home');
  out.one(home, st);
  out.arena([home], st);
  out.one(home, { type: 'wb', op: 'pong', c: 1, now: 2 });
  out.one(home, { type: 'wb', op: 'record', rec: null });
  home.bufferedAmount = 345 * KB;
  out.arena([home], st);
  eq(ops(home), ['state', 'state', 'pong', 'record', 'state'], 'a socket with no seat is sent the state, its pong and its record');
  out.sweep();
  eq(home.closed, null, 'at 345 KB, a socket only ever sent state, pong and record is not detached');
  home.bufferedAmount = 0;
  eq(out.drained(home), false, 'nor owed a snap');
  // A fighter who left is forgotten by the caller: its buffer is no longer
  // the sweep's, and the snap it owed goes with its seat.
  const leaver = seated(out, 'left');
  leaver.bufferedAmount = 100 * KB;
  out.arena([leaver], tick);
  out.forget(leaver);
  leaver.bufferedAmount = 345 * KB;
  out.sweep();
  eq(leaver.closed, null, 'a socket forgotten when it left is not detached at 345 KB');
  leaver.bufferedAmount = 0;
  eq(out.drained(leaver), false, 'and the snap it owed is forgotten with its seat');
  out.one(leaver, st);
  eq(ops(leaver), ['state'], 'a forgotten socket is still sent its frames');
  // Seated again by its next join's snap, it is the sweep's once more.
  out.one(leaver, { type: 'wb', op: 'snap' });
  leaver.bufferedAmount = 300 * KB;
  out.sweep();
  eq(leaver.closed, { code: 4031, reason: 'slow' }, 'seated again by a snap, it is let go past 256 KB');
  eq(detached, ['s', 'left'], 'onDetach is told of seated sockets only');
  out.forget(null);
  out.forget(sock('never'));
  eq(out.stats().socketsDetached, 2, 'forgetting a socket never seated, or none, changes nothing');
});

// ---- 8 ------------------------------------------------------------------------------
t.case('process budget detaches the largest first', async () => {
  const { createOut, stateFrame } = await need();
  const st = stateFrame({ on: true, next: null, live: null, now: 1 });

  // The plan's twelve sockets at 3 MB, 36 MB against 32 MB. A socket past
  // 256 KB is detached on its own (5.12), so at 3 MB each all twelve go; the
  // budget is then shown with the same twelve at a sixteenth of the size
  // (192 KB, under the per-socket limit) against a budget of a sixteenth
  // (2 MB, down to 1.5 MB), and with the real 32 MB budget over 160 sockets.
  {
    const gone = [];
    const out = createOut({ onDetach: (ws) => gone.push(ws.name) });
    const socks = Array.from({ length: 12 }, (_, i) => seated(out, `big${i}`, 3 * MB));
    out.arena(socks, st);
    out.sweep();
    eq(gone.length, 12, 'twelve sockets at 3 MB: each past 256 KB, all twelve detached');
  }
  {
    // Sizes 192 KB less 0..11 bytes, in shuffled order, so the four largest
    // are four particular sockets wherever they sit.
    const gone = [];
    const out = createOut({ budget: { hi: 2 * MB, lo: 1.5 * MB }, onDetach: (ws) => gone.push(ws.name) });
    const order = [7, 2, 11, 0, 5, 9, 3, 1, 10, 6, 4, 8];
    const socks = order.map((k) => seated(out, `k${k}`, 192 * KB - k));
    out.arena(socks, st);
    out.sweep();
    eq(gone, ['k0', 'k1', 'k2', 'k3'], 'over budget: the 4 largest detached, the largest first');
    const left = socks.filter((s) => !s.closed).reduce((n, s) => n + s.bufferedAmount, 0);
    ok(left < 1.5 * MB, `until the total is under the low mark (${left} < ${1.5 * MB})`);
    ok(socks.filter((s) => s.closed).every((s) => s.closed.code === 4031 && s.closed.reason === 'slow'), 'each closed 4031 slow');
    eq(out.stats().socketsDetached, 4, 'stats count four');
    out.sweep();
    eq(gone.length, 4, 'under the budget, the next sweep detaches nobody');
  }
  {
    // A total landing exactly on the low mark is not under it: one more goes.
    const gone = [];
    const out = createOut({ budget: { hi: 2 * MB, lo: 1.5 * MB }, onDetach: (ws) => gone.push(ws.name) });
    const socks = Array.from({ length: 12 }, (_, i) => seated(out, `e${i}`, 192 * KB));
    out.arena(socks, st);
    out.sweep();
    eq(gone.length, 5, '12 x 192 KB: four leave exactly 1.5 MB, which is not under it, so five go');
  }
  {
    // At exactly the high mark nothing goes: the budget acts above it.
    const gone = [];
    const out = createOut({ budget: { hi: 2 * MB, lo: 1.5 * MB }, onDetach: (ws) => gone.push(ws.name) });
    const socks = Array.from({ length: 8 }, (_, i) => seated(out, `h${i}`, 256 * KB));
    out.arena(socks, st);
    out.sweep();
    eq(gone.length, 0, 'eight sockets at 256 KB add to exactly 2 MB: nobody detached');
  }
  {
    // The real budget: 160 sockets, 230 KB less 0..159 bytes each, 35.9 MB.
    const gone = [];
    const out = createOut({ onDetach: (ws) => gone.push(ws) });
    const socks = Array.from({ length: 160 }, (_, i) => seated(out, `r${i}`, 230 * KB - i));
    out.arena(socks, st);
    const was = out.stats().outboundMB;
    ok(was > 32, `the World Boss sockets hold more than 32 MB (${was} MB)`);
    out.sweep();
    const kept = socks.filter((s) => !s.closed);
    const left = kept.reduce((n, s) => n + s.bufferedAmount, 0);
    ok(left < 24 * MB, `detached until under 24 MB (${(left / MB).toFixed(2)} MB left)`);
    ok(left + gone[gone.length - 1].bufferedAmount >= 24 * MB, 'and not one socket more than that took');
    ok(gone.every((g) => kept.every((k) => g.bufferedAmount > k.bufferedAmount)), 'every socket detached held more than every socket kept');
    eq(gone.map((g) => g.name), socks.slice(0, gone.length).map((s) => s.name), 'the largest first');
    ok(Math.abs(out.stats().outboundMB - left / MB) < 0.01, `stats show what is left (${out.stats().outboundMB} MB)`);
  }
  {
    // Closed sockets are not counted and are forgotten.
    const gone = [];
    const out = createOut({ budget: { hi: 2 * MB, lo: 1.5 * MB }, onDetach: (ws) => gone.push(ws.name) });
    const socks = Array.from({ length: 12 }, (_, i) => seated(out, `c${i}`, 192 * KB));
    out.arena(socks, st);
    for (const s of socks.slice(0, 6)) s.readyState = 3;
    ok(Math.abs(out.stats().outboundMB - (6 * 192 * KB) / MB) < 0.01, `before any sweep, stats count only the open six (${out.stats().outboundMB} MB)`);
    out.sweep();
    eq(gone, [], 'six closed sockets are not part of the budget: 1.1 MB is under it');
    ok(Math.abs(out.stats().outboundMB - (6 * 192 * KB) / MB) < 0.01, 'and stats count only the open six');
  }
  {
    // The budget is the seated sockets' alone. 160 sockets with no seat (sent
    // the state and a pong, as on the home screen) hold 35.9 MB between them,
    // as players busy in normal matches could: none is detached or counted.
    // The ten seated sockets' 2.25 MB is all the budget sees.
    const gone = [];
    const out = createOut({ onDetach: (ws) => gone.push(ws.name) });
    const home = Array.from({ length: 160 }, (_, i) => sock(`home${i}`, 230 * KB - i));
    const fighters = Array.from({ length: 10 }, (_, i) => seated(out, `f${i}`, 230 * KB));
    out.arena([...home, ...fighters], st);
    for (const s of home) out.one(s, { type: 'wb', op: 'pong', c: 1, now: 2 });
    ok(Math.abs(out.stats().outboundMB - (10 * 230 * KB) / MB) < 0.01, `stats count the seated sockets only (${out.stats().outboundMB} MB)`);
    out.sweep();
    eq(gone, [], 'nobody detached: the sockets with no seat are not the budget\'s');
    ok(home.every((s) => s.closed === null), 'no socket with no seat is closed');
  }
  {
    // Seated sockets over the budget beside a larger socket with no seat and
    // a larger one forgotten when it left: the four largest seated go, as
    // above, and the other two are neither counted nor touched.
    const gone = [];
    const out = createOut({ budget: { hi: 2 * MB, lo: 1.5 * MB }, onDetach: (ws) => gone.push(ws.name) });
    const home = sock('home', 250 * KB);
    out.one(home, st);
    const left = seated(out, 'left');
    out.forget(left);
    left.bufferedAmount = 250 * KB;
    const order = [7, 2, 11, 0, 5, 9, 3, 1, 10, 6, 4, 8];
    order.map((k) => seated(out, `k${k}`, 192 * KB - k));
    out.arena([home, left], st);
    out.sweep();
    eq(gone, ['k0', 'k1', 'k2', 'k3'], 'the 4 largest seated sockets go, not the larger one with no seat or forgotten');
    eq([home.closed, left.closed], [null, null], 'those two stay open');
  }
  let threw = 0;
  for (const budget of [{ hi: 1, lo: 2 }, { hi: 0, lo: 0 }, { hi: NaN, lo: 1 }, { hi: 10 }]) {
    try { createOut({ budget }); } catch (err) { threw++; }
  }
  eq(threw, 4, 'a budget needs a high mark above a low mark above 0');
});

// ---- 9 ------------------------------------------------------------------------------
t.case('state: live only for a live event', async () => {
  const { stateFrame, liveFields } = await need();
  const off = stateFrame({ on: true, next: 1793613600000, live: null, now: 1793577600000 });
  eq(off, { type: 'wb', op: 'state', on: true, next: 1793613600000, live: null, now: 1793577600000 }, 'no live event: live null, nothing else');
  const keys = (o, found = new Set()) => {
    if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { found.add(k); keys(v, found); }
    return found;
  };
  ok(!['lv', 'boss', 'arena'].some((k) => keys(off).has(k)), 'and no lv, boss or arena anywhere in it');
  ok(!/"lv"|"boss"|"arena"|cratermaw|lunar/.test(JSON.stringify(off)), 'nor in its text');
  eq(stateFrame({ on: false, next: null, live: null, now: 5 }), { type: 'wb', op: 'state', on: false, next: null, live: null, now: 5 }, 'off: on false, no next');
  eq(stateFrame({ on: true, live: null, now: 5 }).next, null, 'no next spawn known: next null');

  // A live event: exactly the seven live fields, whatever else the info holds.
  const info = { lv: 4, boss: 'stormwing', arena: 'citadel', mega: true, ends: 1793578203000, players: 61, full: false, seed: 99, idx: 2, ids: [ID(1)] };
  const live = stateFrame({ on: true, next: null, live: info, now: 7 });
  eq(live.live, { lv: 4, boss: 'stormwing', arena: 'citadel', mega: true, ends: 1793578203000, players: 61, full: false }, 'live: lv, boss, arena, mega, ends, players, full');
  eq(liveFields(info), live.live, 'the live fields are liveFields of the info');
  ok(!JSON.stringify(live).includes('00000000') && !('seed' in live.live), 'nothing else of the info reaches the frame');
  eq(keysOf(live), keysOf({ type: 0, op: 0, on: 0, next: 0, live: 0, now: 0 }), 'no dev key unless a developer is told');

  // A developer is told the level of their own test boss; App Review is told
  // only its role; any other role is told nothing.
  const dev = stateFrame({ on: true, next: null, live: null, dev: { role: 'dev', lv: 5, boss: 'warden', arena: 'eclipse', seed: 3 }, now: 7 });
  eq(dev.dev, { role: 'dev', lv: 5, boss: 'warden', arena: 'eclipse' }, 'dev: role, lv, boss, arena');
  eq(Object.keys(dev), ['type', 'op', 'on', 'next', 'live', 'dev', 'now'], 'in the pinned order');
  eq(stateFrame({ on: true, next: null, live: null, dev: { role: 'review', lv: 5, boss: 'warden' }, now: 7 }).dev, { role: 'review' }, 'review: the role only');
  ok(!('dev' in stateFrame({ on: true, next: null, live: null, dev: { role: 'guest', lv: 5 }, now: 7 })), 'an unknown role: no dev key');
  // Every state carries the server's time (the clients' offset, 6.14): a
  // frame built without one would go out with no now at all.
  let threw = 0;
  for (const now of [undefined, NaN, '7']) { try { stateFrame({ on: true, next: null, live: null, now }); } catch (err) { threw++; } }
  eq(threw, 3, 'a state needs a time');
});

// ---- 10 -----------------------------------------------------------------------------
t.case('tick carries the clock and the minions', async () => {
  const { tickFrame } = await need();
  const A = held(4);
  const now = () => A.clock.now();
  const none = tickFrame(A.fight, now(), true);
  eq(none.mn, [], 'no minions out: mn []');
  eq([none.type, none.op, none.t, none.all, none.hp, none.endsAt], ['wb', 'tick', now(), 1, A.fight.boss.hp, A.fight.endsAt], 'the tick\'s time, a full tick, the boss\'s health and the clock\'s end');
  eq(none.m.length, 4, 'a full tick carries every tank');

  // Three minions out: three rows [id, x, y], where the fight has them.
  const xs = [laneX('lunar', -1, 6) + 450, laneX('lunar', -1, 9) + 450, laneX('lunar', 1, 7) + 450];
  for (const x of xs) A.fight.hooks.spawnMinion(x);
  A.step(1000);
  const tick = tickFrame(A.fight, now(), false);
  eq(tick.mn.length, 3, 'three minions: three rows');
  eq(tick.mn, A.fight.minions().map((m) => [m.id, Math.round(m.x), Math.round(m.y)]), 'each row is [id, x, y] in whole units');
  eq(tick.endsAt, A.fight.endsAt, 'tick.endsAt is the fight\'s endsAt');
  eq(tick.t, now(), 'tick.t is the time it was built for');
  eq(tick.all, 0, 'not a full tick');
  // The snap's minions are the same three, in the same units.
  const { snapFrame } = await need();
  eq(snapFrame(A.fight, ID(1), now()).minions.map((m) => [m.id, m.x, m.y]), tick.mn, 'a snap\'s minions agree with the tick');
  ok(snapFrame(A.fight, ID(1), now()).minions.every((m) => m.kind === BOSSES.cratermaw.minion), 'and name their kind');

  // Movers: a tank that drove, turned or aimed in the last second; every tank
  // in a full tick.
  eq(tick.m, [], 'a second with nobody moving: no movers');
  const mover = A.fight.seatOf(ID(2));
  A.drive(ID(2), mover.side === -1 ? -1 : 1);
  A.step(200);
  const moving = tickFrame(A.fight, now(), false);
  eq(moving.m.map((r) => r[0]), [mover.h], 'the driving tank is the one mover');
  eq(moving.m[0], [mover.h, mover.x, mover.facing, mover.aim], 'its row is where it now is');
  // It stopped by the tick that saw it move: a mover until a whole second
  // after that tick, and then no longer.
  const sawAt = now();
  A.drive(ID(2), 0);
  A.step(200);
  eq(tickFrame(A.fight, now(), false).m.map((r) => r[0]), [mover.h], 'stopped, it stays a mover for the rest of the second');
  A.step(sawAt + 999 - now());
  eq(tickFrame(A.fight, now(), false).m.map((r) => r[0]), [mover.h], '999 ms after the tick that saw it move, it is still one');
  A.step(1);
  eq(tickFrame(A.fight, now(), false).m, [], 'a second after it, it is not');
  A.fight.aim(ID(3), 777, now());
  A.step(200);
  eq(tickFrame(A.fight, now(), false).m.map((r) => r[0]), [A.fight.seatOf(ID(3)).h], 'a tank that aimed is a mover');
  const full = tickFrame(A.fight, now(), true);
  eq([full.all, full.m.length], [1, 4], 'a full tick carries all four with all 1');
  // A minion downed by a shell is a recent event, where it fell, when the
  // shell landed: a Driller put where player 1's poke lands (21,734).
  const M = held(1);
  M.fight.hooks.spawnMinion(21734);
  eq(M.fire(ID(1), { ...POKE, f: M.fight.seatOf(ID(1)).side }).ok, true, 'the poke is taken');
  const pokeAt = M.fight.shells()[0].proj[0].at;
  landAll(M);
  const down = M.frames.filter((f) => f.frame.op === 'minion' && f.frame.ev === 'down').map((f) => f.frame.m);
  eq(down.length, 1, 'the poke downed the Driller');
  const mEvents = snapFrame(M.fight, ID(1), M.clock.now()).events.filter((r) => r[0] === 'minion');
  eq(mEvents, down.map((m) => ['minion', Math.round(m.x), Math.round(m.y), pokeAt]), 'a minion event where it fell, when the shell landed');
  // The tenth minion is the last: mn never carries more than ten.
  for (let k = 0; k < 7; k++) A.fight.hooks.spawnMinion(laneX('lunar', 1, 10 + k) + 450);
  eq(tickFrame(A.fight, now(), false).mn.length, 10, 'ten minions out: ten rows');
  let threw = 0;
  for (const bad of [NaN, undefined, '5']) { try { tickFrame(A.fight, bad, false); } catch (err) { threw++; } }
  eq(threw, 3, 'a tick needs a time');
});

await t.run();
