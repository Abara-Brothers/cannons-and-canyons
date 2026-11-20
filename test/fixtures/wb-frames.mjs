// World Boss server frames, built for the client's suites (Plan C task C3).
//
// Why this file exists: the client's fight state (public/wb/wb-state.js), its
// shells, its renderer and its HUD are all driven by the frames the server
// sends (spec 5.9), and every suite that tests them needs those frames with
// the server's exact field names. Each builder here makes one frame as
// server/worldboss/protocol.js and fight.js send it (Plan C's "Consumed"
// list, identical to Plan S's Shared shapes), with defaults a test can
// override field by field, so a suite says only the numbers it is about.
//
// What it must never do: touch the page, read a clock or draw an unseeded
// number. Every builder is pure and deterministic and every frame is JSON-safe
// (plain objects, arrays, strings, numbers, booleans and null), so a frame
// built here can be sent over a real socket or injected into a page as it is.
// It never reaches the network or a database.
//
// Times are server milliseconds around SERVER0. Handles are two characters
// of the server's own alphabet (protocol.js newHandle): player i is handle(i),
// and you are handle(0), 'AA', unless a test says otherwise.

import { laneX, baseTerrain } from '../../public/wb/arena-ground.js';
import { BOSS_X, WB_H, WB_W, PLAYBACK_HZ, CLOCK_MS, ENTRANCE_MS, MERGE_MS, MERGE_FILL_TO_MS, COOLDOWN_MS, FUEL_MAX, TANK_HP, LANES } from '../../public/wb/wb-const.js';

export const SERVER0 = 1700000000000;

// protocol.js's handle alphabet (HANDLE_ABC): two of these make a handle.
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const handle = (i) => ABC[Math.floor(i / ABC.length) % ABC.length] + ABC[i % ABC.length];

// The default fight: the arena opened 123 s before SERVER0, so its 3 s
// entrance is over and the clock has run 2:00 at SERVER0.
export const OPEN0 = SERVER0 - 123000;
export const START0 = OPEN0 + ENTRANCE_MS;

const wb = (op, body) => ({ type: 'wb', op, ...body });

// ---- state {on, next, live, dev?, now} -----------------------------------------------------
export function stateFrame(o = {}) {
  const f = wb('state', { on: o.on === undefined ? true : !!o.on, next: o.next === undefined ? null : o.next, live: o.live === undefined ? null : o.live });
  if (o.dev) f.dev = o.dev;
  f.now = o.now === undefined ? SERVER0 : o.now;
  return f;
}

// ---- snap ---------------------------------------------------------------------------------------
// players: n seats, you first at (youSide, youLane); the rest take the
// lanes from 1 up, left then right, skipping yours, each at
// its laneX, facing the boss (-side), aim 450 (45 degrees in tenths), full
// health. phase 2 and 3 snaps carry the phase records that got there. A
// snap with megaAt is one after the merge began (fight.js beginMerge): its
// mega record, the clock's 6 s pause (held while the merge lasts), x_m, and
// the maximum and health the test gives (the old ones before the fill at
// 4.6 s, the mega bar's after it).
export function snapFrame(o = {}) {
  const arenaId = o.arenaId || 'lunar';
  const bossId = o.bossId || 'cratermaw';
  const lv = o.lv === undefined ? 1 : o.lv;
  const n = o.n === undefined ? 8 : o.n;
  const youLane = o.youLane === undefined ? 3 : o.youLane;
  const youSide = o.youSide === undefined ? -1 : o.youSide;
  const youH = o.youH || handle(0);
  const phase = o.phase === undefined ? 1 : o.phase;
  const hpFrac = o.hpFrac === undefined ? 0.85 : o.hpFrac;
  const max = o.max === undefined ? 10000 : o.max;
  const now = o.now === undefined ? SERVER0 : o.now;
  const openAt = o.openAt === undefined ? OPEN0 : o.openAt;
  const startAt = o.startAt === undefined ? openAt + ENTRANCE_MS : o.startAt;
  const seed = o.seed === undefined ? 4242 : o.seed;
  const phases = [];
  if (phase >= 2) phases.push({ phase: 2, at: o.phase2At === undefined ? startAt + 60000 : o.phase2At });
  if (phase >= 3) phases.push({ phase: 3, at: o.phase3At === undefined ? startAt + 100000 : o.phase3At });
  const seats = [{ h: youH, side: youSide, lane: youLane }];
  for (let lane = 1, i = 1; lane <= LANES && seats.length < n; lane++) {
    for (const side of [-1, 1]) {
      if (seats.length >= n || (side === youSide && lane === youLane)) continue;
      seats.push({ h: handle(i++), side, lane });
    }
  }
  const players = seats.map((s) => [s.h, 'Player ' + s.h, 'olive', s.side, s.lane, laneX(arenaId, s.side, s.lane), -s.side, 450, TANK_HP, true, null]);
  const megaAt = o.megaAt === undefined ? null : o.megaAt;
  const pausedMs = megaAt === null ? 0 : MERGE_MS;
  const script = { seed, openAt, startAt, size: [], phases, attacks: o.attacks ? o.attacks.map((a) => ({ ...a })) : [], megaAt, end: null, gen: phases.length + (megaAt === null ? 0 : 1) };
  return wb('snap', {
    ev: o.ev === undefined ? 1 : o.ev, arena: o.arena === undefined ? 1 : o.arena, arenaId, bossId, lv, seed, now,
    clock: { startAt, pausedMs, endsAt: startAt + CLOCK_MS + pausedMs, pause: megaAt !== null && now < megaAt + MERGE_MS ? { at: megaAt, ms: MERGE_MS } : null },
    boss: {
      max, hp: Math.round(hpFrac * max), phase, phaseAt: phases.length ? phases[phases.length - 1].at : null, size: 'S',
      mega: megaAt !== null, megaAt, xm: megaAt === null ? null : o.xm === undefined ? 0.3 : o.xm, gen: script.gen, script,
    },
    you: { h: youH, lane: youLane, side: youSide },
    me: { ammo: o.ammo ? { ...o.ammo } : {}, cdUntil: 0, fuel: FUEL_MAX, hp: TANK_HP, alive: true, respawnAt: null, stun: 0 },
    players,
    minions: o.minions ? o.minions.map((m) => ({ ...m })) : [],
    crates: o.crates ? o.crates.map((c) => ({ ...c })) : [],
    shells: o.shells ? o.shells.map((s) => ({ ...s })) : [],
    terrain: o.terrain ? o.terrain.map((s) => [...s]) : [],
    craters: o.craters ? o.craters.map((c) => [...c]) : [],
    tally: { volleys: 0, minions: 0, weak: 0, ...(o.tally || {}) },
    events: o.events ? o.events.map((e) => [...e]) : [],
  });
}

// ---- tick {t, m: [[h, x, f, a]], all, hp, endsAt, mn: [[id, x, y]]} ------------------------
export function tickFrame(o = {}) {
  return wb('tick', {
    t: o.t === undefined ? SERVER0 : o.t, m: (o.m || []).map((r) => [...r]), all: o.all ? 1 : 0,
    hp: o.hp === undefined ? null : o.hp, endsAt: o.endsAt === undefined ? null : o.endsAt, mn: (o.mn || []).map((r) => [...r]),
  });
}

// ---- shot {id, h, w, a, p, f, x, y, t0, gen, ends: [[endX, endY, endIndex, end]]} ---------
export function shotFrame(o = {}) {
  return wb('shot', {
    id: o.id === undefined ? 1 : o.id, h: o.h || handle(0), w: o.w || 'cannon', a: o.a === undefined ? 450 : o.a, p: o.p === undefined ? 70 : o.p,
    f: o.f === undefined ? 1 : o.f, x: o.x === undefined ? 15000 : o.x, y: o.y === undefined ? 4000 : o.y, t0: o.t0 === undefined ? SERVER0 : o.t0,
    gen: o.gen === undefined ? 0 : o.gen, ends: (o.ends || [[BOSS_X, 3000, 300, 'burst']]).map((e) => [...e]),
  });
}

// ---- impact {id, k, by, dmg, weak, volley, hp, max, crater, burst, minion, fz?} ------------
export function impactFrame(o = {}) {
  const f = wb('impact', {
    id: o.id === undefined ? 1 : o.id, k: o.k === undefined ? 0 : o.k, by: o.by || handle(0), dmg: o.dmg === undefined ? 25 : o.dmg,
    weak: !!o.weak, volley: o.volley ? [...o.volley] : null, hp: o.hp === undefined ? 8000 : o.hp, max: o.max === undefined ? 10000 : o.max,
    crater: o.crater ? [...o.crater] : null, burst: o.burst ? [...o.burst] : null, minion: o.minion === undefined ? null : o.minion,
  });
  if (o.fz) f.fz = 1;
  return f;
}

// ---- reend {id, gen, ends: [[k, endX, endY, endIndex, end]]} --------------------------------
export function reendFrame(o = {}) {
  return wb('reend', { id: o.id === undefined ? 1 : o.id, gen: o.gen === undefined ? 1 : o.gen, ends: (o.ends || []).map((e) => [...e]) });
}

// ---- atk {a: AttackRecord, gen} ----------------------------------------------------------------
// The AttackRecord as attacks.js makes it: markers show at t0 and land at
// impactAt (at least 1.5 s later); a minion's record carries its minion's id
// in m and a weapon minion_<kind>.
export function atkFrame(o = {}) {
  const src = o.a || {};
  const t0 = src.t0 === undefined ? SERVER0 : src.t0;
  const a = {
    id: src.id === undefined ? 1 : src.id, weapon: src.weapon || 'drill_charge', t0, markerAt: src.markerAt === undefined ? t0 : src.markerAt,
    impactAt: src.impactAt === undefined ? t0 + 2000 : src.impactAt,
    markers: (src.markers || [{ k: 'strip', x0: 14000, x1: 16000 }]).map((m) => ({ ...m })),
    seed: src.seed === undefined ? 7 : src.seed, targets: src.targets ? [...src.targets] : [handle(0)], show: src.show === undefined ? true : src.show,
  };
  for (const k of ['track', 'lockAt', 'cancel', 'm']) if (src[k] !== undefined) a[k] = Array.isArray(src[k]) ? src[k].map((x) => ({ ...x })) : src[k];
  return wb('atk', { a, gen: o.gen === undefined ? 0 : o.gen });
}

// ---- hit {id, hits: [[h, dmg, hp, dead]]} ------------------------------------------------------
export function hitFrame(o = {}) {
  return wb('hit', { id: o.id === undefined ? 1 : o.id, hits: (o.hits || []).map((r) => [...r]) });
}

// ---- minion {ev: 'spawn' | 'down', m: {id, kind, x, y}, by?} ---------------------------------
export function minionFrame(o = {}) {
  const f = wb('minion', { ev: o.ev || 'spawn', m: { ...(o.m || {}) } });
  if (o.by !== undefined) f.by = o.by;
  return f;
}

// ---- crate {ev: 'drop' | 'taken' | 'expired', c: {id, x, until}, by?} -----------------------
export function crateFrame(o = {}) {
  const f = wb('crate', { ev: o.ev || 'drop', c: { ...(o.c || {}) } });
  if (o.by !== undefined) f.by = o.by;
  return f;
}

// ---- phase {phase, at}; grow {max, hp, size}; mega {at, endsAt, xm, max} -------------------
export function phaseFrame(o = {}) {
  return wb('phase', { phase: o.phase === undefined ? 2 : o.phase, at: o.at === undefined ? SERVER0 : o.at });
}
export function growFrame(o = {}) {
  return wb('grow', { max: o.max, hp: o.hp, size: o.size || 'S' });
}
export function megaFrame(o = {}) {
  const at = o.at === undefined ? SERVER0 : o.at;
  return wb('mega', { at, endsAt: o.endsAt === undefined ? START0 + CLOCK_MS + 6000 : o.endsAt, xm: o.xm === undefined ? 0.3 : o.xm, max: o.max === undefined ? 30000 : o.max });
}

// ---- volley {n, hs, at} -------------------------------------------------------------------------
export function volleyFrame(o = {}) {
  const hs = (o.hs || [handle(0), handle(1), handle(2)]).slice();
  return wb('volley', { n: o.n === undefined ? hs.length : o.n, hs, at: o.at === undefined ? SERVER0 : o.at });
}

// ---- join {p: [h, name, skin, side, lane, x, facing, squad]}; left {h, why?}; respawn -------
export function joinFrame(o = {}) {
  const side = o.side === undefined ? 1 : o.side;
  const lane = o.lane === undefined ? 20 : o.lane;
  const arenaId = o.arenaId || 'lunar';
  return wb('join', { p: [o.h || handle(60), o.name === undefined ? 'New Player' : o.name, o.skin || 'olive', side, lane, o.x === undefined ? laneX(arenaId, side, lane) : o.x, o.facing === undefined ? -side : o.facing, o.squad === undefined ? null : o.squad] });
}
export function leftFrame(o = {}) {
  const f = wb('left', { h: o.h === undefined ? handle(1) : o.h });
  if (o.why !== undefined) f.why = o.why;
  return f;
}
// x defaults to the lane's own on your default side of the Lunar Rim.
export function respawnFrame(o = {}) {
  const lane = o.lane === undefined ? 3 : o.lane;
  return wb('respawn', { h: o.h || handle(0), x: o.x === undefined ? laneX(o.arenaId || 'lunar', o.side === undefined ? -1 : o.side, lane) : o.x, lane });
}

// ---- you {ammo, cdUntil, fuel, stun, hp?, alive?, respawnAt?} ---------------------------------
export function youFrame(o = {}) {
  const f = wb('you', { ammo: { ...(o.ammo || {}) }, cdUntil: o.cdUntil === undefined ? 0 : o.cdUntil, fuel: o.fuel === undefined ? FUEL_MAX : o.fuel, stun: o.stun === undefined ? 0 : o.stun });
  for (const k of ['hp', 'alive', 'respawnAt']) if (o[k] !== undefined) f[k] = o[k];
  return f;
}

// ---- end and endYou -----------------------------------------------------------------------------
// end {kind, at, fb, card: {rows: [[h, name, dmg, shareBp, rank, noacct]], players, bossPct,
// secs, nextAt}}; endYou {rank, of, dmg, shareBp, credit, secs, shots, hits, weak, volleys,
// minions, deaths, streak, bestStreak, achievements, record, blocked}.
export function endFrame(o = {}) {
  const rows = (o.rows || [[handle(0), 'Player AA', 100, 100, 1, 0]]).map((r) => [...r]);
  return wb('end', {
    kind: o.kind || 'defeat', at: o.at === undefined ? SERVER0 : o.at, fb: o.fb === undefined ? null : o.fb,
    card: { rows, players: o.players === undefined ? rows.length : o.players, bossPct: o.bossPct === undefined ? 0 : o.bossPct, secs: o.secs === undefined ? 120 : o.secs, nextAt: o.nextAt === undefined ? null : o.nextAt },
  });
}
export function endYouFrame(o = {}) {
  return wb('endYou', {
    rank: 1, of: 8, dmg: 100, shareBp: 100, credit: true, secs: 120, shots: 4, hits: 4, weak: 0, volleys: 0, minions: 0, deaths: 0,
    streak: 1, bestStreak: 1, achievements: null, record: null, blocked: [], ...o,
  });
}

// ---- storm --------------------------------------------------------------------------------------
// A busy fight: a snap of n players at SERVER0, then `seconds` of frames in
// arrival order, each {at, m}: a tick every 200 ms (a full one every 2 s), and
// every player firing a Cannon every 5.5 s (the first at a seeded moment of
// the first 5.5 s) with its impact when the shell arrives. Seven shells in
// ten burst on the boss (a burst, 25 damage); the rest dig a crater on the
// ground beside it. The ends are the fixture's own, not a simulation: a suite
// that flies the shells itself must take the frames' ends as the server's.
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

export function storm({ n = 50, seconds = 10, seed = 1, arenaId = 'lunar', bossId = 'cratermaw', lv = 1, max = 100000 } = {}) {
  const snap = snapFrame({ n, arenaId, bossId, lv, max, hpFrac: 0.85 });
  const r = rng(seed);
  const ground = baseTerrain(arenaId).terrain;
  const span = seconds * 1000;
  const shots = [];
  let id = 0;
  for (const row of snap.players) {
    const [h, , , side, , x] = row;
    for (let t0 = SERVER0 + Math.floor(r() * 5500); t0 < SERVER0 + span; t0 += 5500) {
      const hit = r() < 0.7;
      const endIndex = 230 + Math.floor(r() * 231);
      const endX = hit ? BOSS_X - 600 + Math.floor(r() * 1201) : BOSS_X - side * (1500 + Math.floor(r() * 2500));
      const endY = hit ? Math.round(0.6 * WB_H) : ground[Math.min(WB_W, Math.max(0, endX))];
      shots.push({ id: ++id, h, side, x, t0, endIndex, endX, endY, hit, arrive: t0 + Math.round((endIndex * 1000) / PLAYBACK_HZ) });
    }
  }
  const frames = [];
  let seq = 0;
  const add = (at, m) => frames.push({ at, m, seq: seq++ });
  for (const s of shots) {
    add(s.t0, shotFrame({ id: s.id, h: s.h, a: 450, p: 70, f: -s.side, x: s.x, y: ground[Math.round(s.x)], t0: s.t0, gen: 0, ends: [[s.endX, s.endY, s.endIndex, s.hit ? 'burst' : 'ground']] }));
  }
  const arrivals = shots.filter((s) => s.arrive < SERVER0 + span).sort((p, q) => p.arrive - q.arrive || p.id - q.id);
  let hp = snap.boss.hp;
  const hpAt = [];
  for (const s of arrivals) {
    const dmg = s.hit ? 25 : 0;
    hp = Math.max(0, hp - dmg);
    hpAt.push([s.arrive, hp]);
    add(s.arrive, impactFrame({ id: s.id, k: 0, by: s.h, dmg, hp, max, burst: s.hit ? [s.endX, s.endY, 750] : null, crater: s.hit ? null : [s.endX, s.endY, 750, 'crater'] }));
  }
  let hpNow = snap.boss.hp;
  let i = 0;
  for (let t = SERVER0 + 200; t <= SERVER0 + span; t += 200) {
    while (i < hpAt.length && hpAt[i][0] <= t) hpNow = hpAt[i++][1];
    const all = (t - SERVER0) % 2000 === 0;
    add(t, tickFrame({ t, m: all ? snap.players.map((p) => [p[0], p[5], p[6], p[7]]) : [], all, hp: hpNow, endsAt: snap.clock.endsAt }));
  }
  frames.sort((p, q) => p.at - q.at || p.seq - q.seq);
  return { snap, frames: frames.map(({ at, m }) => ({ at, m })) };
}

// ---- fullFight: one whole fight, JOIN to the card (task C24) ---------------------------
// The scripted fight tools/worldboss/stand.mjs --script answers a join with,
// for the simulator run of spec 12.5 and for any page that must be shown a
// fight from the JOIN to the score card without the real server: a snap of
// n players at SERVER0 (the moment of the join), every player firing a Cannon
// every 5.5 s as storm() fires them, a merge at FULL.MERGE_AT (the mega frame,
// RL-9), and the boss defeated at FULL.END_AT by your own shot, with the end
// frame (kind 'defeat', its card) and endYou at that moment. What the server
// does around the merge and the end is kept (fight.js): nothing is fired
// while the merge lasts and no shell is in flight across it, the bar is the
// old one until the fill at 4.6 s and the mega maximum after it, the ticks
// stop at the end, and nothing lands after it. As in storm(), the ends are
// the fixture's own, not a simulation. Seeded: one seed, the same frames.
// finalShort is for test/wb_frames.mjs alone: the final blow falls that much
// short, so the guard that refuses a fight whose boss outlives its final
// blow can be shown to throw.
// -> {snap, frames: [{at, m}]} in arrival order, times around SERVER0.
export const FULL = Object.freeze({ N: 20, MERGE_AT: 20000, END_AT: 60000, MAX: 10000, MEGA_MAX: 30000, LAST_MS: 3000 });

export function fullFight({ seed = 1, n = FULL.N, arenaId = 'lunar', bossId = 'cratermaw', lv = 1, finalShort = 0 } = {}) {
  const { MERGE_AT, END_AT, MAX, MEGA_MAX, LAST_MS } = FULL;
  const snap = snapFrame({ n, arenaId, bossId, lv, max: MAX, hpFrac: 0.85 });
  const r = rng(seed);
  const ground = baseTerrain(arenaId).terrain;
  const you = snap.you.h;
  const flightMax = Math.ceil((460 * 1000) / PLAYBACK_HZ);    // the longest flight storm() draws
  const mergeEnd = SERVER0 + MERGE_AT + MERGE_MS;
  const shots = [];
  let id = 0;
  for (const row of snap.players) {
    const [h, , , side, , x] = row;
    for (let t0 = SERVER0 + Math.floor(r() * 5500); t0 < SERVER0 + END_AT; t0 += 5500) {
      // Three draws a shot, whether or not it is kept, so a skipped shot
      // never moves the next one's ends.
      const hitR = r(), idxR = r(), xR = r();
      const rel = t0 - SERVER0;
      if (rel >= MERGE_AT - flightMax && rel < MERGE_AT + MERGE_MS) continue;
      // Your last regular shot leaves the reload free for the final blow.
      if (h === you && t0 > SERVER0 + END_AT - LAST_MS - COOLDOWN_MS) continue;
      const hit = hitR < 0.7;
      const endIndex = 230 + Math.floor(idxR * 231);
      const arrive = t0 + Math.round((endIndex * 1000) / PLAYBACK_HZ);
      if (arrive >= SERVER0 + END_AT) continue;
      const endX = hit ? BOSS_X - 600 + Math.floor(xR * 1201) : BOSS_X - side * (1500 + Math.floor(xR * 2500));
      const endY = hit ? Math.round(0.6 * WB_H) : ground[Math.min(WB_W, Math.max(0, endX))];
      shots.push({ id: ++id, h, side, x, t0, endIndex, endX, endY, hit, arrive });
    }
  }
  // The final blow: yours, landing on the boss at END_AT exactly.
  {
    const row = snap.players[0];
    const endIndex = Math.round((LAST_MS * PLAYBACK_HZ) / 1000);
    const t0 = SERVER0 + END_AT - Math.round((endIndex * 1000) / PLAYBACK_HZ);
    shots.push({ id: ++id, h: you, side: row[3], x: row[5], t0, endIndex, endX: BOSS_X, endY: Math.round(0.6 * WB_H), hit: true, arrive: SERVER0 + END_AT, last: true });
  }
  const frames = [];
  let seq = 0;
  const add = (at, m) => frames.push({ at, m, seq: seq++ });
  for (const s of shots) {
    add(s.t0, shotFrame({ id: s.id, h: s.h, a: 450, p: 70, f: -s.side, x: s.x, y: ground[Math.round(s.x)], t0: s.t0, gen: 0, ends: [[s.endX, s.endY, s.endIndex, s.hit ? 'burst' : 'ground']] }));
  }
  // The damage: 25 a hit on the normal bar; after the merge, the mega bar
  // shared out so that the final blow takes what is left, to 0.
  const arrivals = shots.slice().sort((p, q) => p.arrive - q.arrive || p.id - q.id);
  const megaHits = arrivals.filter((s) => s.hit && !s.last && s.arrive >= mergeEnd).length;
  const megaDmg = Math.floor(MEGA_MAX / (megaHits + 1));
  let hp = snap.boss.hp, filled = false;
  const hpAt = [];
  for (const s of arrivals) {
    const mega = s.arrive >= mergeEnd;
    // The bar filled to the mega maximum at 4.6 s into the merge (fight.js
    // fillMerge): every hp from then on is the mega bar's.
    if (mega && !filled) { filled = true; hp = MEGA_MAX; }
    const max = mega ? MEGA_MAX : MAX;
    const dmg = !s.hit ? 0 : s.last ? hp - finalShort : mega ? megaDmg : 25;
    hp = Math.max(0, hp - dmg);
    if (s.last && hp !== 0) throw new Error('fullFight: the final blow left the boss ' + hp);
    hpAt.push([s.arrive, hp]);
    add(s.arrive, impactFrame({ id: s.id, k: 0, by: s.h, dmg, hp, max, burst: s.hit ? [s.endX, s.endY, 750] : null, crater: s.hit ? null : [s.endX, s.endY, 750, 'crater'] }));
  }
  add(SERVER0 + MERGE_AT, megaFrame({ at: SERVER0 + MERGE_AT, endsAt: snap.clock.endsAt + MERGE_MS, xm: 0.3, max: MEGA_MAX }));
  // The ticks: one every 200 ms (a full one every 2 s) until the end, with
  // the boss's health as the server holds it and the clock's end, 6 s later
  // from the merge on.
  let hpNow = snap.boss.hp, full = false;
  let i = 0;
  const fillAt = SERVER0 + MERGE_AT + MERGE_FILL_TO_MS;
  for (let t = SERVER0 + 200; t < SERVER0 + END_AT; t += 200) {
    if (t >= fillAt && !full) { full = true; hpNow = MEGA_MAX; }
    while (i < hpAt.length && hpAt[i][0] <= t) hpNow = hpAt[i++][1];
    const all = (t - SERVER0) % 2000 === 0;
    const endsAt = t >= SERVER0 + MERGE_AT ? snap.clock.endsAt + MERGE_MS : snap.clock.endsAt;
    add(t, tickFrame({ t, m: all ? snap.players.map((p) => [p[0], p[5], p[6], p[7]]) : [], all, hp: hpNow, endsAt }));
  }
  // The end: the card ranks everyone by damage (the fixture's own numbers).
  const dealt = new Map(snap.players.map((p) => [p[0], 0]));
  for (const s of arrivals) if (s.hit) dealt.set(s.h, dealt.get(s.h) + 1);
  const total = [...dealt.values()].reduce((a, b) => a + b, 0) || 1;
  const order = snap.players.slice().sort((p, q) => dealt.get(q[0]) - dealt.get(p[0]) || (p[0] < q[0] ? -1 : 1));
  const rows = order.map((p, k) => [p[0], p[1], dealt.get(p[0]) * 25, Math.round((dealt.get(p[0]) / total) * 10000), k + 1, 0]);
  const rank = rows.findIndex((row) => row[0] === you) + 1;
  const endAt = SERVER0 + END_AT;
  add(endAt, endFrame({ kind: 'defeat', at: endAt, rows, players: rows.length, bossPct: 0, secs: Math.round((endAt - snap.clock.startAt - MERGE_MS) / 1000), nextAt: null }));
  const mine = rows[rank - 1];
  add(endAt, endYouFrame({ rank, of: rows.length, dmg: mine[2], shareBp: mine[3], secs: Math.round((endAt - snap.clock.startAt - MERGE_MS) / 1000), shots: shots.filter((s) => s.h === you).length, hits: dealt.get(you) }));
  frames.sort((p, q) => p.at - q.at || p.seq - q.seq);
  return { snap, frames: frames.map(({ at, m }) => ({ at, m })) };
}

// ---- rebase(frame, ms): the same frame, every time in it moved by ms ------------------------
// For a fixture's frames sent as if they were happening now (stand.mjs
// --script moves a whole fight to the moment of the join). Every time field
// of the frames this file builds is named here, frame by frame; a frame of
// any other kind is refused rather than half moved, so a new time field can
// never be sent unmoved by mistake. Returns a new frame; the one given is
// left as it was. REBASE_OK is exported for test/wb_frames.mjs, which holds
// every frame a scripted fight sends to it.
export const REBASE_OK = new Set(['state', 'snap', 'tick', 'shot', 'impact', 'mega', 'phase', 'volley', 'end', 'endYou', 'reend', 'hit', 'left', 'join', 'respawn', 'grow']);
export function rebase(frame, ms) {
  if (!frame || frame.type !== 'wb' || !REBASE_OK.has(frame.op)) throw new TypeError('rebase: no time fields are known for ' + JSON.stringify(frame && [frame.type, frame.op]));
  if (!Number.isFinite(ms)) throw new RangeError('rebase: ms is a number, not ' + String(ms));
  const m = JSON.parse(JSON.stringify(frame));
  const mv = (o, k) => { if (o && Number.isFinite(o[k])) o[k] += ms; };
  switch (m.op) {
    case 'state':
      mv(m, 'now'); mv(m, 'next');
      if (m.live) mv(m.live, 'ends');
      break;
    case 'snap': {
      mv(m, 'now');
      mv(m.clock, 'startAt'); mv(m.clock, 'endsAt');
      if (m.clock.pause) mv(m.clock.pause, 'at');
      mv(m.boss, 'phaseAt'); mv(m.boss, 'megaAt');
      const sc = m.boss.script;
      mv(sc, 'openAt'); mv(sc, 'startAt'); mv(sc, 'megaAt');
      for (const p of sc.phases) mv(p, 'at');
      for (const z of sc.size) mv(z, 'at');
      if (sc.end) mv(sc.end, 'at');
      if (sc.attacks.length || m.shells.length || m.events.length || m.crates.length) throw new TypeError('rebase: a snap with attacks, shells, events or crates is not moved here');
      if (m.me.cdUntil > 0) mv(m.me, 'cdUntil');
      mv(m.me, 'respawnAt');
      break;
    }
    case 'tick': mv(m, 't'); mv(m, 'endsAt'); break;
    case 'shot': mv(m, 't0'); break;
    case 'mega': mv(m, 'at'); mv(m, 'endsAt'); break;
    case 'phase': case 'volley': mv(m, 'at'); break;
    case 'end': mv(m, 'at'); if (m.card) mv(m.card, 'nextAt'); break;
    default: break;   // impact, endYou, reend, hit, left, join, respawn, grow: no times
  }
  return m;
}
