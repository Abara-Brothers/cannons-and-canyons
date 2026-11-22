// wb_fight section: the end (Plan S task S11; spec 2.11-2.14, 4.6, 5.9, 7.2-7.4;
// the plan's R15 and R19, and its Review Focus 4).
//
// A fight ends one of two ways. The shell (or the fire it lit) that takes the
// boss's last health is the final blow: the arena plays its replay and the
// Victory finale, 7 s, then closes. At 0:00 a boss still alive escapes: 3 s,
// then closed. Either way, at that moment, firing stops, the boss's attacks
// and its minions' still to land are called off, every shell still in the
// air comes down as a fizzle (fz), and the arena is told the end once: the
// final blow's shell, for the replay, and the score card, with every player
// who sat in the arena, gone or not, ranked. Each of those players is told
// their own numbers, the achievements this fight earned them and their
// record as it stands after it; a player whose record could not be loaded
// when they joined is shown no achievements, never a guess (R15). The fight
// also leaves its results rows (7.2), the ledger the record is folded from
// once per event per player (7.3).
//
// The score functions (server/worldboss/score.js) are checked on their own
// first where a rule is plain arithmetic (the rows, the fold, the streak,
// the guest move), and through a real fight wherever the fight is the one
// that gathers what they are given. The fights here use the stub boss
// (test/fixtures/wb-script-stub.mjs) and fight-damage's shots onto it.
//
// The case labels and their count (12) are the plan's; later tasks count on
// the running total (109 after this section), so the edges of each rule are
// checked inside the case the rule belongs to.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import { makeClock, startTuning } from './kit.mjs';
import * as STUB from '../fixtures/wb-script-stub.mjs';
import { laneX } from '../../public/wb/arena-ground.js';
import { ACHIEVEMENTS, BOSSES, CLOCK_MS, ENTRANCE_MS, ESCAPE_MS, FINALE_MS, REPLAY_MS } from '../../public/wb/wb-const.js';
// As a namespace: an export this task adds is then only undefined before it
// exists, and each case fails on its own line instead of the whole suite
// failing to load.
import * as SC from '../../server/worldboss/score.js';

const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));
// The starting tuning (kit.mjs startTuning), for the case whose numbers were
// worked out by hand from it (ruling C10-N38).
const START = startTuning();
const bossOf = (level) => Object.keys(BOSSES).find((b) => BOSSES[b].level === level);

// Identities in the one synthetic shape house rule 27 allows: n is 1-99. A
// player with no account yet is keyed by their name reservation's id.
const UUID = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const ID = (n) => `u:${UUID(n)}`;
const nameOf = (id) => `Tank ${String(id).slice(-2)}`;
const iso = (ms) => new Date(ms).toISOString();

// fight-damage's shots onto the stub boss's crown and flanks, each from the
// lane it is fired from on the untouched Lunar Rim (left and right lane 1 and
// 2, which the first four joins fill in that order), and a high lob that
// stays in the air for about 6.5 s.
const CROWN = {
  '-1:1': { w: 'cannon', a: 800, p: 30, f: 1 },     // 1,748 ms
  '1:1': { w: 'cannon', a: 800, p: 30, f: -1 },     // 1,757 ms
  '-1:2': { w: 'cannon', a: 800, p: 30, f: 1 },     // 1,887 ms, the left flank
  '1:2': { w: 'cannon', a: 800, p: 30, f: -1 },     // 1,896 ms, the right flank
};
const LOB = { w: 'cannon', a: 890, p: 92 };
// fight-crowd's poke: a Cannon shell lobbed a short way out behind the
// player's own tank (f is their side), far from the boss, so they count as
// active (4.2) and the boss, which idles while nobody fights it (4.8), attacks.
const POKE = { w: 'cannon', a: 600, p: 8 };

// The record of a player who has never joined a World Boss, written out here
// on its own (the world_boss_records defaults, 7.2).
const FRESH = {
  joined: 0, kills: 0, kills_l1: 0, kills_l2: 0, kills_l3: 0, kills_l4: 0, kills_l5: 0, mega_kills: 0, final_blows: 0,
  best_damage: 0, weak_hits: 0, volleys: 0, minions: 0, streak: 0, best_streak: 0, last_day: null, best_level: 0,
  achievements: {}, last_event_id: null,
};
// What a player is shown of a record: the columns of the record reply (Shared
// shapes), and never a key, an id or a carry hash.
const VIEW_KEYS = ['joined', 'kills', 'kills_l1', 'kills_l2', 'kills_l3', 'kills_l4', 'kills_l5', 'mega_kills', 'final_blows',
  'best_damage', 'weak_hits', 'volleys', 'minions', 'streak', 'best_streak', 'last_day', 'best_level', 'achievements'];
const view = (r) => Object.fromEntries(VIEW_KEYS.map((k) => [k, k === 'achievements' ? { ...r[k] } : r[k]]));
// The columns of world_boss_results the server writes (7.2): all but id and
// created_at, which the database fills.
const ROW_KEYS = ['event_id', 'arena', 'user_id', 'reservation_id', 'level', 'mega', 'outcome', 'damage', 'share_bp',
  'kill_credit', 'final_blow', 'shots', 'hits', 'weak_hits', 'volleys', 'minions', 'deaths', 'seconds_in', 'rank', 'players'];

// An event as the fight is told of it: its id, its Brisbane day, the days
// that had a fight (R19), each identity's record as loaded when it first
// joined (undefined: none came back), and the next boss's spawn.
function eventOf({ id = 7, day = '2026-11-02', played = [], records = {}, nextAt = null } = {}) {
  return { id, day, playedDays: new Set(played), recordOf: (who) => records[who], nextAt: () => nextAt };
}

// The stub boss script, its weak spot over the whole body while exposed(t)
// holds, and every record the fight hands it kept in `applied`.
function scriptOf(exposed, applied) {
  return Object.freeze({
    ...STUB,
    applyRecord(s, r) { applied.push(r); return STUB.applyRecord(s, r); },
    weakSpotAt(s, tMs) {
      if (!exposed || !exposed(tMs)) return STUB.weakSpotAt(s, tMs);
      const p = STUB.poseAt(s, tMs);
      return { x01: p.x01, y01: p.y01, r01: p.r01, exposed: true };
    },
  });
}

// One arena of the given level, opened at the clock's start (or t0), with
// `ids` joined in its entrance and the clock moved past it. Unless `attacks`
// is true the boss holds its attacks and its waves, and unless `crowd` is
// true the crowd is held at the bar it starts with (setMax), so a case's
// fires never grow it or call the merge. Every frame is kept with the time
// the clock had reached when it was sent. It fights on tuning.json unless
// `tuning` says otherwise (a pinned case's starting tuning, ruling C10-N38).
function arena({ level = 1, ids = [], ev = null, exposed = null, attacks = false, crowd = false, seed = 1, t0, test = false, tuning = TUNING } = {}) {
  const clock = makeClock(t0);
  const frames = [];
  const applied = [];
  const fight = createFight({
    level, idx: 1, seed, openAt: clock.now(), tuning, script: scriptOf(exposed, applied), volumes: STUB.HIT,
    out: (frame, to) => frames.push({ at: clock.now(), to, frame }), test, ...(ev ? { ev } : {}),
  });
  if (!crowd) fight.hooks.setMax(fight.boss.max);
  if (!attacks) fight.hooks.holdAttacks();
  const seatOf = (id) => fight.seatOf(id) || fight.left.find((l) => l.id === id);
  const A = {
    fight, clock, frames, applied,
    now: () => clock.now(),
    join(id) { return fight.join({ id, name: nameOf(id), squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
    fire(id, shot) { return fight.fire(id, shot, clock.now()); },
    poke(id) { return fight.fire(id, { ...POKE, f: fight.seatOf(id).side }, clock.now()); },
    // A Cannon shell onto the boss from wherever the player sits; answers the
    // shot's id and its arrival.
    crown(id) {
      const s = fight.seatOf(id);
      const res = fight.fire(id, CROWN[`${s.side}:${s.lane}`], clock.now());
      if (!res.ok) return { ok: false, why: res.why };
      const sh = fight.shells().pop();
      return { ok: true, id: sh.frame.id, at: sh.proj[0].at, frame: sh.frame };
    },
    to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
    step(ms) { return A.to(clock.now() + ms); },
    // Every seated player keeps playing: a drive frame resets the 180 s idle.
    keep() { for (const s of fight.seats()) fight.drive(s.id, 0, clock.now()); },
    // Up to T in steps of a minute, every player kept in the fight.
    until(T) { while (clock.now() + 60000 < T) { A.step(60000); A.keep(); } return A.to(T); },
    of(op) { return frames.filter((e) => e.frame.op === op); },
    priv(id, op) { return frames.filter((e) => e.to === id && (!op || e.frame.op === op)).map((e) => e.frame); },
    h(id) { return seatOf(id).h; },
    totals(id) { return seatOf(id).totals; },
  };
  for (const id of ids) A.join(id);
  A.step(ENTRANCE_MS);
  return A;
}

// The end frame and every endYou, in the order sent, from frame `from` on.
const endsOf = (A, from = 0) => A.frames.slice(from).filter((e) => e.frame.op === 'end' || e.frame.op === 'endYou');

export async function run(t) {
  const { ok, eq, near } = t;
  const has = (name) => typeof SC[name] === 'function';
  const need = (...names) => { for (const n of names) if (!has(n)) throw new Error(`score.js has no ${n} yet`); };

  t.case('defeat: end, card rows ranked, then closed after 7 s', () => {
    need('newRecord');
    const P = [ID(1), ID(2), ID(3)];
    const ev = eventOf({ nextAt: 1793664000000, records: Object.fromEntries(P.map((id) => [id, SC.newRecord()])) });
    const A = arena({ ids: P, ev });
    const S = A.fight.startAt, T0 = S - ENTRANCE_MS;
    eq(A.now(), S, 'the entrance is over');
    A.fight.hooks.setMax(70);
    const a1 = A.crown(ID(1)), b1 = A.crown(ID(2));
    ok(a1.ok && b1.ok, 'players 1 and 2 fire onto the boss');
    A.to(S + 2000);
    eq(A.fight.boss, { max: 70, hp: 20 }, 'both hit: 25 each');
    A.fight.leave(ID(3), A.now(), 'leave');
    A.to(S + 5000);
    const a2 = A.crown(ID(1));
    ok(a2.ok, 'player 1 fires again');
    const D = a2.at;
    A.to(D - 1);
    eq([A.fight.state, A.of('end').length, A.of('endYou').length], ['fighting', 0, 0], 'no end before the final blow');
    const seen = A.frames.length;
    A.to(D);
    eq([A.fight.state, A.fight.rec.end], ['ending', { kind: 'defeat', at: D }], 'defeated at that arrival');
    const after = A.frames.slice(seen);
    const ops = after.map((e) => e.frame.op);
    const iEnd = ops.indexOf('end');
    ok(ops.indexOf('impact') >= 0 && ops.indexOf('impact') < iEnd, 'the final blow\'s impact goes out before the end');
    eq(ops.slice(iEnd), ['end', 'endYou', 'endYou', 'endYou'], 'then the end, once, and every player\'s own numbers');
    const end = A.of('end')[0];
    eq([end.at, end.to], [D, null], 'the end goes to the whole arena, at the moment of the final blow');
    const [h1, h2, h3] = P.map((id) => A.h(id));
    eq(end.frame && end.frame.card, {
      rows: [[h1, 'Tank 01', 45, 6429, 1, 0], [h2, 'Tank 02', 25, 3571, 2, 0], [h3, 'Tank 03', 0, 0, 3, 0]],
      players: 3, bossPct: 0, secs: Math.ceil((D - S) / 1000), nextAt: 1793664000000,
    }, 'the card: every player who sat here, the one who left too, ranked by damage; whole damage, share in basis points');
    eq(end.frame && [end.frame.type, end.frame.kind, end.frame.at, end.frame.fb && end.frame.fb.h], ['wb', 'defeat', D, h1], 'a defeat, with player 1\'s final blow');
    ok(!JSON.stringify(after.map((e) => e.frame)).includes('u:'), 'no frame names an identity');
    eq(after.filter((e) => e.frame.op === 'endYou').map((e) => e.to), [ID(1), ID(2), ID(3)], 'each player is told their own, in rank order, the one who left as well');
    const you = (id) => A.priv(id, 'endYou')[0] || {};
    const pick = (y) => [y.rank, y.of, y.dmg, y.shareBp, y.credit, y.secs, y.shots, y.hits, y.weak, y.volleys, y.minions, y.deaths, y.blocked];
    eq(pick(you(ID(1))), [1, 3, 45, 6429, true, Math.round((D - T0) / 1000), 2, 2, 0, 0, 0, 0, []], 'player 1: first of 3, 45 dealt, the kill, time from their join to the end');
    eq(pick(you(ID(2))), [2, 3, 25, 3571, true, Math.round((D - T0) / 1000), 1, 1, 0, 0, 0, 0, []], 'player 2: second, 25, the kill');
    eq(pick(you(ID(3))), [3, 3, 0, 0, false, Math.round((S + 2000 - T0) / 1000), 0, 0, 0, 0, 0, 0, []], 'player 3, gone: no share, no kill, the time they sat in');
    A.to(D + 5000);
    eq(A.crown(ID(2)), { ok: false, why: 'paused' }, 'nobody fires once the boss is down');
    A.to(D + REPLAY_MS + FINALE_MS - 1);
    eq(A.fight.state, 'ending', 'the replay and the finale play for 7 s');
    A.to(D + REPLAY_MS + FINALE_MS);
    eq(A.fight.state, 'closed', 'then the arena closes');
    eq([A.of('end').length, A.of('endYou').length], [1, 3], 'and the end was told once');
  });

  t.case('escape: end kind escape, no credit for anyone', () => {
    need('newRecord');
    const P = [ID(1), ID(2)];
    const ev = eventOf({ nextAt: 1793700000000, records: Object.fromEntries(P.map((id) => [id, SC.newRecord()])) });
    // Pinned to the starting tuning (ruling C10-N38), every arena here: the
    // 900 is its level 1 H at one player, so this checks the mechanism.
    const A = arena({ ids: P, ev, tuning: START });
    const S = A.fight.startAt, E = A.fight.endsAt;
    eq(E, S + CLOCK_MS, 'a 10:00 clock');
    ok(A.crown(ID(1)).ok, 'player 1 fires onto the boss');
    A.to(S + 30000);
    eq(A.fight.boss, { max: 900, hp: 875 }, 'one hit: 25 of 900');
    A.until(E - 1);
    eq(A.fight.state, 'fighting', 'still fighting a millisecond before 0:00');
    A.to(E);
    eq([A.fight.state, A.fight.rec.end], ['ending', { kind: 'escape', at: E }], 'the boss escapes at 0:00');
    const end = A.of('end').map((e) => e.frame)[0] || {};
    eq([end.kind, end.at, end.fb], ['escape', E, null], 'an escape has no final blow');
    eq(end.card, { rows: [[A.h(ID(1)), 'Tank 01', 25, 278, 1, 0], [A.h(ID(2)), 'Tank 02', 0, 0, 2, 0]], players: 2, bossPct: 97, secs: 600, nextAt: 1793700000000 },
      'the card: 97% of its health left (875 of 900), the whole 10:00, the next spawn');
    const y1 = A.priv(ID(1), 'endYou')[0] || {}, y2 = A.priv(ID(2), 'endYou')[0] || {};
    eq([y1.credit, y1.shareBp, y2.credit], [false, 278, false], 'over 1% but no kill: the boss escaped');
    eq([y1.achievements, y2.achievements], [['wb_first', 'wb_held'], ['wb_first', 'wb_held']], 'no kill credit, so none of its achievements; the first join and holding the line still count');
    const rows = A.fight.results() || [];
    eq(rows.map((r) => r.row && [r.row.outcome, r.row.kill_credit, r.row.final_blow]), [['escaped', false, false], ['escaped', false, false]], 'the rows: escaped, nobody credited');
    A.to(E + ESCAPE_MS - 1);
    eq(A.fight.state, 'ending', 'the escape plays for 3 s');
    A.to(E + ESCAPE_MS);
    eq(A.fight.state, 'closed', 'then the arena closes');
    // Whatever a boss had left: never 0% while it has health, never 100% once
    // it has lost any, and 100% when nobody touched it.
    const B = arena({ ids: [ID(1)], ev: eventOf(), tuning: START });
    B.fight.hooks.setMax(100000);
    ok(B.crown(ID(1)).ok, 'a sliver off a big bar');
    B.until(B.fight.endsAt);
    eq((B.of('end')[0] || {}).frame && B.of('end')[0].frame.card.bossPct, 99, '99.975% left reads 99, not 100');
    const C = arena({ ids: [ID(1)], tuning: START });
    C.until(C.fight.endsAt);
    eq((C.of('end')[0] || {}).frame && C.of('end')[0].frame.card.bossPct, 100, 'untouched: 100');
    const Z = arena({ ids: [ID(1)], tuning: START });
    Z.fight.hooks.setMax(25.04);
    ok(Z.crown(ID(1)).ok, 'all but 0.04 of a bar');
    Z.until(Z.fight.endsAt);
    eq([Z.fight.boss.hp > 0, (Z.of('end')[0] || {}).frame && Z.of('end')[0].frame.card.bossPct], [true, 1], 'a boss with 0.16% left escaped with 1%, never 0%');
  });

  t.case('fires refused and attacks cancelled after the end', () => {
    need('newRecord');
    // Level 2: the Crystal Scorpion, whose Scorplings fire bolts. Its own
    // attacks are held, so the only attack records are a case's: one of the
    // boss's laid through the fight's seam, landing a second after 0:00, and
    // a Scorpling's bolt, in the air at 0:00.
    const A = arena({ level: 2, ids: [ID(1), ID(2)], ev: eventOf({ records: { [ID(1)]: SC.newRecord(), [ID(2)]: SC.newRecord() } }) });
    const E = A.fight.endsAt;
    A.until(E - 3500);
    const m = A.fight.hooks.spawnMinion(20000);
    A.fight.step(A.now());
    const late = { id: 'late', weapon: 'shard_volley', t0: E - 500, markerAt: E - 500, impactAt: E + 1000, markers: [{ k: 'strip', x0: 22000, x1: 24000 }], seed: 1, targets: [], show: true };
    A.to(E - 500);
    A.fight.hooks.addRecord(late);
    A.to(E - 1);
    const bolt = A.fight.rec.attacks.find((a) => a.m === m);
    ok(bolt && bolt.impactAt > E && bolt.t0 < E, `the Scorpling's bolt is in the air at 0:00 (${bolt && bolt.t0 - E} to ${bolt && bolt.impactAt - E})`);
    const seen = A.frames.length;
    A.to(E);
    eq(A.fight.state, 'ending', 'the boss escaped');
    const atE = A.frames.slice(seen).filter((e) => e.frame.op === 'atk');
    eq(atE.map((e) => [e.at, e.to, e.frame.a.id, e.frame.a.cancel]).sort(), [[E, null, 'late', 1], [E, null, bolt && bolt.id, 1]].sort(), 'at 0:00 both are called off: an atk with cancel each');
    eq(atE.map((e) => e.frame.a).find((a) => a.id === (bolt && bolt.id)), bolt && { ...bolt, cancel: 1 }, 'the bolt\'s cancel is its own record');
    const ops = A.frames.slice(seen).map((e) => e.frame.op);
    ok(ops.lastIndexOf('atk') < ops.indexOf('end'), 'the cancels go out before the end');
    eq([A.fight.minions(), A.fight.rec.attacks.filter((a) => typeof a.m === 'string')], [[], []], 'the minions leave the field, and the fight keeps none of their records');
    eq(A.applied.filter((r) => r.kind === 'atk' && typeof r.a.m === 'string'), [], 'the boss script was given none of a minion\'s records');
    eq(A.applied.filter((r) => r.kind === 'atk' && r.a.id === 'late').map((r) => r.a.cancel), [undefined, 1], 'it was given the boss\'s attack, then its cancel');
    const quiet = A.frames.length;
    A.to(E + 2500);
    eq(A.frames.slice(quiet).filter((e) => ['hit', 'atk', 'minion'].includes(e.frame.op)), [], 'nothing lands after the end: no hit, no new attack, no minion');
    eq(A.fire(ID(2), { w: 'cannon', a: 800, p: 30, f: -1 }), { ok: false, cdUntil: 0, why: 'paused' }, 'a fire after the end is refused');
    eq(A.priv(ID(2), 'you').length, 1, 'and its player is told so');

    // A shell still in the air when the arena closes: on the Lunar Rim a
    // high lob flies about 6.5 s, so one fired a second before 0:00 is still
    // up when the escape's 3 s are over.
    const L = arena({ ids: [ID(1), ID(2)] });
    const EL = L.fight.endsAt;
    L.until(EL - 1000);
    const lob = L.fire(ID(1), { ...LOB, f: 1 });
    const flying = L.fight.shells().map((s) => s.proj.map((q) => q.at)).flat();
    ok(lob.ok && flying.length > 0 && flying.every((at) => at > EL + ESCAPE_MS), `player 1's lob is in the air past the close (lands ${flying.map((at) => at - EL).join(', ')} ms after 0:00)`);
    L.to(EL + ESCAPE_MS - 1);
    const before = L.frames.length;
    L.to(EL + ESCAPE_MS);
    eq(L.fight.state, 'closed', 'closed 3 s after 0:00');
    eq(L.frames.slice(before).filter((e) => e.frame.op === 'impact').map((e) => [e.at, e.frame.fz, e.frame.dmg, e.frame.crater, e.frame.burst]), flying.map(() => [EL + ESCAPE_MS, 1, 0, null, null]),
      'the lob still in the air comes down as a fizzle when the arena closes');
    eq(L.fight.shells(), [], 'and the closed arena has nothing in flight');
    eq(L.fire(ID(2), { w: 'cannon', a: 800, p: 30, f: -1 }).why, 'paused', 'nor does a closed arena take a fire');
    const shut = L.frames.length;
    L.step(10000);
    eq(L.frames.length, shut, 'and a closed arena sends nothing more of its own');

    // The boss's own attacks, as its AI throws them: the first seed whose
    // fight has one still to land at 0:00 (each fight is a function of its
    // seed, so the same seed finds the same one every run).
    let found = null;
    for (let seed = 1; seed <= 30 && !found; seed++) {
      const B = arena({ ids: [ID(1), ID(2)], attacks: true, seed });
      const EB = B.fight.endsAt;
      // Both keep firing every 20 s, so the boss always has someone to fight.
      while (B.now() + 20000 < EB) { B.step(20000); B.keep(); for (const s of B.fight.seats()) B.poke(s.id); }
      B.to(EB - 1);
      const last = new Map();
      for (const a of B.fight.rec.attacks) last.set(a.id, a);
      const live = [...last.values()].filter((a) => !a.cancel && a.impactAt >= EB);
      if (live.length) found = { B, EB, live };
    }
    ok(found, 'a seed among the first 30 has a boss attack in the air at 0:00');
    if (found) {
      const { B, EB, live } = found;
      const n = B.frames.length;
      B.to(EB);
      B.to(EB + ESCAPE_MS);
      const later = B.frames.slice(n);
      eq(later.filter((e) => e.frame.op === 'atk').map((e) => [e.at, e.frame.a.id, e.frame.a.cancel]), live.map((a) => [EB, a.id, 1]),
        `the AI's attack${live.length > 1 ? 's' : ''} still to land (${live.map((a) => a.weapon).join(', ')}) called off at 0:00, and no new one`);
      eq(later.filter((e) => e.frame.op === 'hit'), [], 'and nothing hits a tank after it');
    }
  });

  t.case('final blow carries the shell inputs for the replay', () => {
    need('newRecord');
    const A = arena({ ids: [ID(1), ID(2)], ev: eventOf({ records: { [ID(1)]: SC.newRecord(), [ID(2)]: SC.newRecord() } }) });
    A.fight.hooks.setMax(20);
    A.to(A.now() + 1234);
    const s = A.fight.seatOf(ID(2));
    const shot = A.crown(ID(2));
    ok(shot.ok, 'player 2 fires the shot that will take the last 20');
    A.to(shot.at);
    const sent = A.of('shot').map((e) => e.frame).find((f) => f.id === shot.id);
    const fb = ((A.of('end')[0] || {}).frame || {}).fb;
    eq(fb, {
      h: A.h(ID(2)), name: 'Tank 02',
      shot: { w: 'cannon', a: 800, p: 30, f: -1, x: s.x, y: s.y, t0: shot.frame.t0 },
      ends: sent && sent.ends,
    }, 'the end\'s final blow: who, the name shown, the shell\'s inputs from where the tank stood, and its ends as the clients had them');
    eq(fb && Object.keys(fb), ['h', 'name', 'shot', 'ends'], 'and nothing else: no identity, no shot id');
    const g = A.fight.finalBlow;
    eq(g && [g.h, g.shot, g.ends], fb && [fb.h, fb.shot, fb.ends], 'the fight\'s own final blow agrees');
    eq(fb && fb.shot && [fb.shot.w, fb.shot.a, fb.shot.p, fb.shot.f], sent && [sent.w, sent.a, sent.p, sent.f], 'the inputs the shot frame carried');
  });

  t.case('card rows flag players with no account', () => {
    need('newRecord');
    const R = 'r:41';
    const ev = eventOf({ records: { [R]: SC.newRecord(), [ID(2)]: SC.newRecord() } });
    const A = arena({ ids: [R, ID(2)], ev });
    A.fight.hooks.setMax(30);
    ok(A.crown(R).ok && A.crown(ID(2)).ok, 'both fire onto the boss');
    A.step(2000);
    const end = (A.of('end')[0] || {}).frame || {};
    eq(end.card && end.card.rows, [[A.h(R), 'Tank 41', 25, 8333, 1, 1], [A.h(ID(2)), 'Tank 02', 5, 1667, 2, 0]],
      'the reservation\'s row ends with noacct 1, the account\'s with 0');
    eq(A.priv(R, 'endYou').length, 1, 'the player with no account is told their own numbers too');
    const rows = (A.fight.results() || []).map((r) => r.row);
    eq(rows.map((r) => r && [r.user_id, r.reservation_id]), [[null, 41], [UUID(2), null]], 'their results rows: one keyed by the reservation, one by the account');
  });

  t.case('achievements of this fight', () => {
    need('newRecord', 'newAchievements', 'foldRecord');
    // The plan's fight, as the rule sees it: the first ever, kill credit at
    // level 2, 12 weak hits, 3 volleys, joined 30 s in and stayed.
    const S = 1793577603000;
    const fight = { level: 2, mega: false, outcome: 'defeated', joinedAt: S + 30000, startAt: S, seatedAtEnd: true, credit: true, finalBlow: false, weak: 12, volleys: 3 };
    eq(SC.newAchievements({ record: SC.newRecord(), fight, streak: 1 }), ['wb_first', 'wb_credit', 'wb_l2', 'wb_sharp', 'wb_volley', 'wb_held'], 'six, in the spec\'s order');
    const ids = (f, rec = SC.newRecord(), streak = 1) => SC.newAchievements({ record: rec, fight: { ...fight, ...f }, streak });
    eq(ids({ weak: 9, volleys: 2 }), ['wb_first', 'wb_credit', 'wb_l2', 'wb_held'], '9 weak hits and 2 volleys are not enough');
    eq([ids({ weak: 10 }).includes('wb_sharp'), ids({ volleys: 3 }).includes('wb_volley')], [true, true], '10 and 3 are');
    eq([ids({ joinedAt: S + 60000 }).includes('wb_held'), ids({ joinedAt: S + 60001 }).includes('wb_held'), ids({ joinedAt: S - 2000 }).includes('wb_held'), ids({ seatedAtEnd: false }).includes('wb_held')],
      [true, false, true, false], 'held the line: joined by 60 s after the start (the entrance counts) and seated at the end');
    eq(ids({ outcome: 'escaped', credit: false }), ['wb_first', 'wb_sharp', 'wb_volley', 'wb_held'], 'an escape: no kill, so no slayer');
    eq(ids({ credit: false }), ['wb_first', 'wb_sharp', 'wb_volley', 'wb_held'], 'a defeat without 1%: the same');
    eq(ids({ outcome: 'escaped', credit: true, mega: true, finalBlow: true }), ['wb_first', 'wb_sharp', 'wb_volley', 'wb_held'], 'credit, mega or a final blow said of an escape earn nothing: every slayer needs a defeat');
    eq(ids({ level: 5, mega: true, finalBlow: true }), ['wb_first', 'wb_credit', 'wb_l5', 'wb_mega', 'wb_final', 'wb_sharp', 'wb_volley', 'wb_held'], 'a mega Level 5 with the final blow');
    const veteran = { ...SC.newRecord(), joined: 4, achievements: { wb_first: '2026-10-29T00:10:00.000Z', wb_credit: '2026-10-29T00:10:00.000Z', wb_sharp: '2026-10-30T00:10:00.000Z' } };
    eq(ids({}, veteran, 5), ['wb_l2', 'wb_volley', 'wb_held', 'wb_streak'], 'a veteran: only what is new, and the 5-day streak');
    eq(ids({}, veteran, 4), ['wb_l2', 'wb_volley', 'wb_held'], 'a 4-day streak is not yet On a Roll');
    eq(SC.newAchievements({ record: { ...SC.newRecord(), achievements: Object.fromEntries(ACHIEVEMENTS.map(([id]) => [id, '2026-10-01T00:00:00.000Z'])) }, fight, streak: 9 }), [], 'every one earned already: nothing new');

    // And through a fight, the weak spot exposed all along so every direct
    // hit is a weak hit. Players 2 and 3 join in the entrance (left and right
    // lane 1), player 1 30 s in (left lane 2), player 4 61 s in and never
    // fires. Eleven times the first three fire together: their shells land
    // within 139 ms of each other, three players, a volley each time. The
    // bar is 2,000, so the eleventh round's third shell, player 1's, takes
    // the last 25.
    const P = [ID(1), ID(2), ID(3), ID(4)];
    const veteran2 = { ...SC.newRecord(), id: 3, user_id: UUID(2), joined: 4, streak: 4, best_streak: 6, last_day: '2026-11-01', last_event_id: 6, achievements: { wb_first: '2026-10-29T00:10:00.000Z', wb_credit: '2026-10-29T00:10:00.000Z' } };
    const records = { [ID(1)]: SC.newRecord(), [ID(2)]: veteran2, [ID(3)]: SC.newRecord(), [ID(4)]: SC.newRecord() };
    const A = arena({ ids: [ID(2), ID(3)], exposed: () => true, ev: eventOf({ records, played: ['2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01'] }) });
    const S2 = A.fight.startAt;
    A.fight.hooks.setMax(2000);
    A.to(S2 + 30000);
    eq(A.join(ID(1)).ok, true, 'player 1 joins 30 s in');
    let D = null;
    for (let r = 0; r < 11; r++) {
      const R0 = S2 + 31000 + 5000 * r;
      A.to(R0);
      if (R0 >= S2 + 61000 && !A.fight.seatOf(ID(4))) eq(A.join(ID(4)).ok, true, 'player 4 joins 61 s in');
      const shots = [ID(2), ID(3), ID(1)].map((id) => A.crown(id));
      ok(shots.every((s) => s.ok), `round ${r + 1}: all three fire`);
      if (r === 10) {
        A.to(shots[1].at + 30);
        A.fight.disconnect(ID(3), A.now());
        D = shots[2].at;
      }
      A.to(shots[2].at);
    }
    eq([A.fight.state, A.fight.finalBlow && A.fight.finalBlow.by], ['ending', ID(1)], 'player 1\'s shell takes the last of the bar');
    eq([ID(1), ID(2), ID(3)].map((id) => [A.totals(id).weak, A.totals(id).volleys]), [[11, 11], [11, 11], [11, 11]], 'eleven weak hits and eleven volleys each');
    eq(P.map((id) => A.totals(id).damage), [650, 675, 675, 0], 'the damage: 62.5 a round with each volley\'s quarter, player 1\'s last 25');
    const got = Object.fromEntries(P.map((id) => [id, (A.priv(id, 'endYou')[0] || {}).achievements]));
    eq(got, {
      [ID(1)]: ['wb_first', 'wb_credit', 'wb_l1', 'wb_final', 'wb_sharp', 'wb_volley', 'wb_held'],
      [ID(2)]: ['wb_l1', 'wb_sharp', 'wb_volley', 'wb_held', 'wb_streak'],
      [ID(3)]: ['wb_first', 'wb_credit', 'wb_l1', 'wb_sharp', 'wb_volley', 'wb_held'],
      [ID(4)]: ['wb_first'],
    }, 'each player\'s card: player 3 is in its disconnect hold and still held the line; player 4 joined too late, never fired');
    const y2 = A.priv(ID(2), 'endYou')[0] || {};
    eq([y2.rank, y2.streak, y2.bestStreak], [1, 5, 6], 'player 2 ranks first (a tie on damage and share goes to the identity) on a 5-day streak, best 6');
    const old = veteran2.achievements.wb_first;
    eq(y2.record, {
      ...view(SC.newRecord()), joined: 5, kills: 1, kills_l1: 1, best_damage: 675, weak_hits: 11, volleys: 11, streak: 5, best_streak: 6,
      last_day: '2026-11-02', best_level: 1,
      achievements: { wb_first: old, wb_credit: old, wb_l1: iso(D), wb_sharp: iso(D), wb_volley: iso(D), wb_held: iso(D), wb_streak: iso(D) },
    }, 'their record after this fight: the fight folded in, the new achievements dated at the end, and no key, id or last event in it');
    eq(Object.keys(y2.record || {}), VIEW_KEYS, 'exactly the record reply\'s columns');
    const res = A.fight.results() || [];
    eq(res.map((r) => [r.id, r.held]), [[ID(2), true], [ID(3), true], [ID(1), true], [ID(4), false]], 'the results say who held the line, for the fold at the event\'s end');
    for (const r of res) {
      const card = got[r.id] || [];
      const fresh = r.record ? Object.keys(r.record.achievements).filter((k) => !(k in records[r.id].achievements)) : null;
      eq(fresh && new Set(fresh), new Set(card), `${nameOf(r.id)}: the card's achievements are the ones its record gained`);
    }
  });

  t.case('achievements null when the record did not load', () => {
    need('newRecord');
    // Player 1's record load failed (null); player 2's never came back
    // (undefined); player 3's did.
    const ev = eventOf({ records: { [ID(1)]: null, [ID(3)]: SC.newRecord() } });
    const A = arena({ ids: [ID(1), ID(2), ID(3)], ev });
    A.fight.hooks.setMax(20);
    ok(A.crown(ID(1)).ok, 'player 1 takes the boss down');
    A.step(2000);
    const y = (id) => A.priv(id, 'endYou')[0] || {};
    const unknown = (yy) => [yy.achievements, yy.record, yy.streak, yy.bestStreak];
    eq(unknown(y(ID(1))), [null, null, null, null], 'no record: no achievements, no record and no streak on the card, never a guess');
    eq(unknown(y(ID(2))), [null, null, null, null], 'a load that never came back is the same');
    eq([y(ID(1)).rank, y(ID(1)).dmg, y(ID(1)).credit], [1, 20, true], 'their numbers are there all the same');
    eq([y(ID(3)).achievements, y(ID(3)).streak, y(ID(3)).record && y(ID(3)).record.joined], [['wb_first', 'wb_held'], 1, 1], 'a player whose record loaded has theirs');
    // A fight told of no event (the tuning harness) knows no records at all,
    // and writes no rows.
    const B = arena({ ids: [ID(1)] });
    B.fight.hooks.setMax(20);
    ok(B.crown(ID(1)).ok, 'fired');
    B.step(2000);
    eq(unknown(B.priv(ID(1), 'endYou')[0] || {}), [null, null, null, null], 'no event: none');
    eq((B.fight.results() || []).map((r) => r.row), [null], 'and no results row');
    // A developer's test arena: test bosses never count (2.13), so a record
    // that loaded stays as it was and the fight earns nothing.
    const rec = { ...SC.newRecord(), joined: 3, streak: 2, best_streak: 2, last_day: '2026-11-01', last_event_id: 6 };
    const T = arena({ ids: [ID(1)], test: true, ev: eventOf({ records: { [ID(1)]: rec } }) });
    T.fight.hooks.setMax(20);
    ok(T.crown(ID(1)).ok, 'fired in a test arena');
    T.step(2000);
    const yt = T.priv(ID(1), 'endYou')[0] || {};
    eq([yt.achievements, yt.record, yt.streak, yt.bestStreak], [[], view(rec), 2, 2], 'a test arena: nothing earned, the record as it was');
    eq((T.fight.results() || []).map((r) => r.row), [null], 'and no results row');
  });

  t.case('result rows match 7.2', () => {
    need('resultRow');
    const totals = { damage: 1234.56, parts: 0.1234, shots: 40, hits: 31, weak: 12, volleys: 3, minions: 2, deaths: 1, joinedAt: 0, firstShotAt: 0, secondsIn: 431.6 };
    const row = SC.resultRow({ eventId: 9, arena: 2, identity: ID(5), level: 3, mega: true, outcome: 'defeated', totals, share: 0.123456, credit: true, finalBlow: false, rank: 4, players: 23 });
    eq(row, {
      event_id: 9, arena: 2, user_id: UUID(5), reservation_id: null, level: 3, mega: true, outcome: 'defeated',
      damage: 1235, share_bp: 1235, kill_credit: true, final_blow: false, shots: 40, hits: 31, weak_hits: 12, volleys: 3, minions: 2, deaths: 1,
      seconds_in: 432, rank: 4, players: 23,
    }, 'an account\'s row: whole damage, share in hundredths of a percent, whole seconds');
    eq(Object.keys(row || {}), ROW_KEYS, 'exactly the columns the server writes');
    const r = (o) => SC.resultRow({ eventId: 9, arena: 2, identity: 'r:57', level: 3, mega: false, outcome: 'escaped', totals, share: 0.5, credit: false, finalBlow: false, rank: 1, players: 1, ...o });
    eq([r().user_id, r().reservation_id], [null, 57], 'a player with no account: the reservation, and only that');
    eq([0.00005, 0.00004999, 1, 1 + 1e-12, 1.0001].map((s) => r({ share: s }).share_bp), [1, 0, 10000, 10000, 10000], 'share_bp rounds, and never passes 10,000');
    eq([1500, -3, 0.4, 1199.6].map((s) => r({ totals: { ...totals, secondsIn: s } }).seconds_in), [1200, 0, 0, 1200], 'seconds_in is whole and kept to 0-1,200');
    eq([r({ rank: 1 }).rank, r({ rank: 50, players: 50 }).rank, r({ rank: 57, players: 60 }).rank, r({ rank: 57, players: 60 }).players], [1, 50, 50, 50],
      'rank and players are kept to the column\'s 1-50, though a card can hold more than 50 over an arena\'s life');
    const bad = [{ identity: 'x:1' }, { identity: 'r:0' }, { identity: 'r:4a' }, { identity: 'u:' }, { identity: 7 }, { level: 6 }, { arena: 7 }, { outcome: 'defeat' }, { eventId: 0 }, { credit: 1 }, { share: NaN },
      { rank: 0 }, { rank: 3, players: 2 }];
    for (const b of bad) {
      let threw = false;
      try { r(b); } catch (e) { threw = true; }
      ok(threw, `refused: ${JSON.stringify(b)}`);
    }
    // A fight's own rows: one per player, in rank order, each the row
    // resultRow makes of that player's numbers.
    const ev = eventOf({ id: 12, records: { [ID(1)]: SC.newRecord(), [ID(2)]: SC.newRecord() } });
    const A = arena({ ids: [ID(1), ID(2)], ev });
    A.fight.hooks.setMax(40);
    ok(A.crown(ID(2)).ok, 'player 2 fires');
    A.step(5000);
    ok(A.crown(ID(2)).ok, 'and again');
    A.step(2000);
    const res = A.fight.results() || [];
    eq(res.map((x) => x.row && [x.row.event_id, x.row.arena, x.row.user_id, x.row.rank, x.row.players, x.row.damage, x.row.share_bp, x.row.kill_credit, x.row.final_blow, x.row.shots, x.row.hits]),
      [[12, 1, UUID(2), 1, 2, 40, 10000, true, true, 2, 2], [12, 1, UUID(1), 2, 2, 0, 0, false, false, 0, 0]], 'the fight\'s rows, ranked');
    for (const x of res) {
      eq(x.row, SC.resultRow({ eventId: 12, arena: 1, identity: x.id, level: 1, mega: false, outcome: 'defeated', totals: x.totals, share: x.share, credit: x.credit, finalBlow: x.finalBlow, rank: x.rank, players: res.length }),
        `${nameOf(x.id)}: the row resultRow makes of the same numbers`);
    }
  });

  t.case('fold counts once per event', () => {
    need('newRecord', 'foldRecord', 'resultRow');
    const AT = Date.UTC(2026, 10, 2, 0, 20);
    const totals = (damage, weak, volleys, minions) => ({ damage, parts: 0, shots: 30, hits: 20, weak, volleys, minions, deaths: 0, joinedAt: 0, firstShotAt: 0, secondsIn: 300 });
    // One player in two arenas of event 9 (a Level 3): a defeat with credit,
    // a final blow and 10 weak hits; then a mega defeat with credit.
    const rows = [
      SC.resultRow({ eventId: 9, arena: 1, identity: ID(1), level: 3, mega: false, outcome: 'defeated', totals: totals(800, 10, 1, 2), share: 0.2, credit: true, finalBlow: true, rank: 1, players: 9 }),
      SC.resultRow({ eventId: 9, arena: 2, identity: ID(1), level: 3, mega: true, outcome: 'defeated', totals: totals(1300, 4, 3, 1), share: 0.1, credit: true, finalBlow: false, rank: 2, players: 30 }),
    ];
    const base = { ...SC.newRecord(), id: 5, user_id: UUID(1), joined: 2, kills: 1, kills_l1: 1, best_damage: 900, weak_hits: 6, volleys: 1, minions: 3, streak: 2, best_streak: 2, last_day: '2026-11-01', best_level: 1, last_event_id: 8, achievements: { wb_first: '2026-10-31T00:30:00.000Z' } };
    const opts = { eventId: 9, day: '2026-11-02', playedDays: new Set(['2026-10-31', '2026-11-01']), at: AT };
    const one = SC.foldRecord(base, rows, opts);
    eq(one, {
      ...base, joined: 3, kills: 3, kills_l3: 2, mega_kills: 1, final_blows: 1, best_damage: 1300, weak_hits: 20, volleys: 5, minions: 6,
      streak: 3, best_streak: 3, last_day: '2026-11-02', best_level: 3, last_event_id: 9,
      achievements: { wb_first: '2026-10-31T00:30:00.000Z', wb_credit: iso(AT), wb_l3: iso(AT), wb_mega: iso(AT), wb_final: iso(AT), wb_sharp: iso(AT), wb_volley: iso(AT) },
    }, 'joined once for the event; kills, kills by level and mega kills per arena with credit; best damage the most; the rest summed; the badge the highest level');
    eq(base.joined, 2, 'the record given is left as it was');
    eq(SC.foldRecord(one, rows, opts), null, 'the same event again: skipped, so a retry never counts it twice');
    eq(SC.foldRecord(one, rows.map((x) => ({ ...x, event_id: 8 })), { ...opts, eventId: 8 }), null, 'an older event: skipped');
    let threw = false;
    try { SC.foldRecord(base, rows, { ...opts, eventId: 10 }); } catch (e) { threw = true; }
    ok(threw, 'another event\'s rows are refused');
    const held = SC.foldRecord(base, rows, { ...opts, held: true });
    eq(held && held.achievements.wb_held, iso(AT), 'holding the line, which no results column shows, comes with the fold');
    const two = SC.foldRecord(one, [], { ...opts, eventId: 10, day: '2026-11-03' });
    eq(two && [two.joined, two.kills, two.streak, two.last_day, two.last_event_id], [4, 3, 4, '2026-11-03', 10], 'a day joined with no row (a fight a developer ended): the day counts, nothing else');
    const first = SC.foldRecord(SC.newRecord(), [rows[1]], opts);
    eq(first && Object.keys(first.achievements), ['wb_first', 'wb_credit', 'wb_l3', 'wb_mega', 'wb_volley'], 'a first event: First Contact too');
  });

  t.case('streak: consecutive days, a no-fight day does not break, a played day does', () => {
    need('newRecord', 'foldRecord');
    const fold = (rec, id, day, played = []) => SC.foldRecord(rec, [], { eventId: id, day, playedDays: new Set(played), at: Date.UTC(2026, 10, 1) });
    const d1 = fold(SC.newRecord(), 1, '2026-11-01', ['2026-11-01']);
    eq(d1 && [d1.streak, d1.best_streak, d1.last_day], [1, 1, '2026-11-01'], 'day 1: a streak of 1');
    const d2 = fold(d1, 2, '2026-11-02', ['2026-11-01', '2026-11-02']);
    eq(d2 && [d2.streak, d2.best_streak], [2, 2], 'days 1 and 2: 2');
    const missed = fold(d2, 4, '2026-11-04', ['2026-11-01', '2026-11-02', '2026-11-04']);
    eq(missed && [missed.streak, missed.best_streak], [3, 3], 'day 3 had no fight (missed or cancelled): 2 then 4 makes 3');
    const played = fold(d2, 4, '2026-11-04', ['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-04']);
    eq(played && [played.streak, played.best_streak], [1, 2], 'day 3 had a fight they missed: back to 1, the best kept');
    const longGap = fold(d2, 9, '2026-11-20', ['2026-11-01', '2026-11-02', '2026-11-20']);
    eq(longGap && longGap.streak, 3, 'no fight on any day between: the streak carries on');
    const edges = fold(d2, 4, '2026-11-04', ['2026-11-02', '2026-11-04', '2026-10-30', '2026-11-05']);
    eq(edges && edges.streak, 3, 'only the days strictly between the last joined and this one count');
    const back = fold({ ...d2, last_day: '2026-11-05', streak: 4, best_streak: 4 }, 3, '2026-11-04', ['2026-11-04', '2026-11-05']);
    eq(back && [back.last_day, back.streak, back.best_streak, back.joined], ['2026-11-05', 4, 4, 3], 'an event on a day before the last joined one: the day is not counted again, and last_day never moves back');
    let threw = false;
    try { SC.foldRecord(d2, [], { eventId: 5, day: '2026-11-4', playedDays: new Set(), at: 0 }); } catch (e) { threw = true; }
    ok(threw, 'a day that is not YYYY-MM-DD is refused');
    threw = false;
    try { SC.foldRecord(d2, [], { eventId: 5, day: '2026-11-04', playedDays: ['2026-11-03'], at: 0 }); } catch (e) { threw = true; }
    ok(threw, 'playedDays is a Set');
  });

  t.case('streak day is the event day', () => {
    need('newRecord', 'foldRecord');
    // Review Focus 4: the event of Brisbane day 2026-11-02 runs past
    // midnight there (14:00 UTC) and ends at 14:05 UTC, 00:05 on 3 November
    // in Brisbane. The day folded is the event's.
    const END = Date.UTC(2026, 10, 2, 14, 5);
    const rec = { ...SC.newRecord(), joined: 1, streak: 1, best_streak: 1, last_day: '2026-11-01', last_event_id: 6 };
    const f = SC.foldRecord(rec, [], { eventId: 7, day: '2026-11-02', playedDays: new Set(['2026-11-01', '2026-11-02']), at: END });
    eq(f && [f.last_day, f.streak], ['2026-11-02', 2], 'last_day is the event\'s day, not the day it ended');
    // And through a fight whose clock runs out at that moment.
    const A = arena({ ids: [ID(1)], t0: END - CLOCK_MS - ENTRANCE_MS, ev: eventOf({ day: '2026-11-02', played: ['2026-11-01', '2026-11-02'], records: { [ID(1)]: rec } }) });
    eq(A.fight.endsAt, END, 'the clock runs out at 14:05 UTC');
    A.until(END);
    const y = A.priv(ID(1), 'endYou')[0] || {};
    eq([y.record && y.record.last_day, y.streak], ['2026-11-02', 2], 'the card\'s record: the event\'s day, the streak carried on');
  });

  t.case('mergeRecords for the guest move', () => {
    need('newRecord', 'mergeRecords');
    // 7.4: a guest's record folded into the account's when it signs in.
    const into = {
      ...SC.newRecord(), id: 3, user_id: UUID(9), joined: 5, kills: 3, kills_l1: 2, kills_l4: 1, mega_kills: 1, final_blows: 1, best_damage: 900,
      weak_hits: 10, volleys: 2, minions: 4, streak: 3, best_streak: 4, last_day: '2026-11-02', best_level: 4, last_event_id: 11,
      achievements: { wb_first: '2026-10-20T00:10:00.000Z', wb_credit: '2026-10-25T00:10:00.000Z', wb_l4: '2026-10-28T00:10:00.000Z' },
    };
    const from = {
      ...SC.newRecord(), id: 8, reservation_id: 41, joined: 2, kills: 1, kills_l2: 1, final_blows: 0, best_damage: 1500,
      weak_hits: 1, volleys: 0, minions: 2, streak: 2, best_streak: 2, last_day: '2026-11-03', best_level: 2, last_event_id: 12,
      achievements: { wb_first: '2026-10-19T23:50:00.000Z', wb_credit: '2026-11-03T00:10:00.000Z', wb_l2: '2026-11-03T00:10:00.000Z' },
    };
    const m = SC.mergeRecords(into, from);
    eq(m, {
      ...into, joined: 7, kills: 4, kills_l1: 2, kills_l2: 1, kills_l4: 1, mega_kills: 1, final_blows: 1, best_damage: 1500,
      weak_hits: 11, volleys: 2, minions: 6, streak: 2, best_streak: 4, last_day: '2026-11-03', best_level: 4, last_event_id: 12,
      achievements: { wb_first: '2026-10-19T23:50:00.000Z', wb_credit: '2026-10-25T00:10:00.000Z', wb_l4: '2026-10-28T00:10:00.000Z', wb_l2: '2026-11-03T00:10:00.000Z' },
    }, 'counters summed; best damage, best streak and the badge the higher; the streak of the later day; achievements united at their earliest date; the account\'s keys kept');
    eq([into.joined, from.joined], [5, 2], 'neither record given is changed');
    const back = SC.mergeRecords(from, into);
    eq(back && [back.streak, back.last_day], [2, '2026-11-03'], 'either way round: the streak of the later day, not the larger one');
    const later = SC.mergeRecords({ ...into, last_day: '2026-11-04' }, from);
    eq(later && [later.streak, later.last_day], [3, '2026-11-04'], 'the account joined later: its own streak');
    const tie = SC.mergeRecords({ ...into, streak: 2 }, { ...from, last_day: '2026-11-02', streak: 3 });
    eq(tie && [tie.streak, tie.last_day], [3, '2026-11-02'], 'the same last day: the larger streak');
    const tie2 = SC.mergeRecords({ ...into, streak: 5 }, { ...from, last_day: '2026-11-02', streak: 3 });
    eq(tie2 && tie2.streak, 5, 'whichever record holds it');
    const none = SC.mergeRecords(into, SC.newRecord());
    eq(none && [none.streak, none.last_day, none.last_event_id, none.joined], [3, '2026-11-02', 11, 5], 'an empty source changes nothing that counts');
    const toEmpty = SC.mergeRecords(SC.newRecord(), from);
    eq(toEmpty && [toEmpty.streak, toEmpty.last_day, toEmpty.last_event_id, toEmpty.best_streak], [2, '2026-11-03', 12, 2], 'into an empty record: the source\'s streak and day');
    near(SC.mergeRecords(from, into).best_damage, 1500, 0, 'the higher best damage either way round');
  });
}
