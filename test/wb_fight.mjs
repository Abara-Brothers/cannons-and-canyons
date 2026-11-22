// wb_fight: the World Boss fight, headless (Plan S, R13; spec 12.1).
//
// One arena's fight is pure code on a virtual clock (server/worldboss/), so
// this suite needs no server, no socket and no browser. It is a thin runner:
// each section under test/wb/ registers its cases on one suite, in the order
// below, and the suite runs them all and prints one summary line, so run-all
// still sees one suite named wb_fight however many sections it grows.
//
// Sections, in order (later Plan S tasks append theirs):
//   fight-data   boss data, the starting tuning, cadence and the seeded streams (S3)
//   fight-lanes  sides, lanes, squad blocks and the safe-lane test (S4)
//   fight-core   the arena: states, clock, seats, reload, driving, respawn,
//                idle and disconnect (S5)
//   fight-shots  the fire path, arrivals in landing order, craters, roof gaps,
//                hazards and the re-test when the boss moves (S6)
//   fight-damage damage, the weak spot, volleys, shares, kill credit and the
//                final blow (S7)
//   fight-crowd  the active crowd, the boss's health and size, and the mega
//                merge (S8)
//   fight-attacks the boss's attacks, markers, impacts, the reach rule and
//                phases (S9)
//   fight-minions minions and supply crates (S10)
//   fight-end    the end: the card, achievements, results rows and the
//                record fold (S11)
//   fight-event  the event: its arenas and overflow, squads and their held
//                seats, identities, seats per address, the live state, the
//                score card's handles and the test arenas (S14)
//   mega-time    the mega bar sized by the time left on the clock, and the
//                tuning harness's merge hold (S24a, ruling C10-N35): written
//                in this file, below, as S24a's brief names it, and run last,
//                so the earlier sections' cases and counts stay as they were
//   fight-danger the boss's danger by crowd size, D[L] x d[L](n_scale) (S24c,
//                ruling C10-N36): run after mega-time, so the earlier
//                sections' cases and counts stay as they were
import { makeSuite } from './wb/kit.mjs';
import * as fightData from './wb/fight-data.mjs';
import * as fightLanes from './wb/fight-lanes.mjs';
import * as fightCore from './wb/fight-core.mjs';
import * as fightShots from './wb/fight-shots.mjs';
import * as fightDamage from './wb/fight-damage.mjs';
import * as fightCrowd from './wb/fight-crowd.mjs';
import * as fightAttacks from './wb/fight-attacks.mjs';
import * as fightMinions from './wb/fight-minions.mjs';
import * as fightEnd from './wb/fight-end.mjs';
import * as fightEvent from './wb/fight-event.mjs';
import * as fightDanger from './wb/fight-danger.mjs';
import { readFileSync } from 'node:fs';
import { createFight } from '../server/worldboss/fight.js';
import { makeClock, startTuning } from './wb/kit.mjs';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { BOSSES, CLOCK_MS, ENTRANCE_MS, MERGE_MS } from '../public/wb/wb-const.js';
import { shareOf } from '../server/worldboss/score.js';

const t = makeSuite('wb_fight');
for (const section of [fightData, fightLanes, fightCore, fightShots, fightDamage, fightCrowd, fightAttacks, fightMinions, fightEnd, fightEvent]) await section.run(t);
await megaTime(t);
await fightDanger.run(t);
await t.run();

// ---- mega-time: the mega bar sized by the time left, and the merge hold (S24a) ----------
// Ruling C10-N35 (spec 4.2, 4.3, 4.5): HP_mega = M x k x HP_max, with
// k = clamp((the clock left when the merge begins - 3:30) / 6:30, 0.25, 1),
// fixed at that moment and kept for the rest of the fight, restarts
// included, so a fight takes about 6:30 whenever the merge comes. The bar
// still fills to 1.0 of HP_mega, the crowd (n_scale) still rescales the mega
// maximum both ways, and shares are still bar fractions (score.js shareOf).
// The tuning harness alone (createFight's mergeHold, with ev null) can hold
// the merge: the crowd never calls it, and forceMerge calls it at the
// harness's moment. k is written out here on its own, from the spec's
// numbers, so a fight that read another clock or another constant shows.
// The arena is fight-crowd's: Level 1 on the Lunar Rim, the stub boss, its
// attacks held, and pokes (Cannon shells lobbed away from the boss) for a
// player who only needs to count as active.
// Ruling C10-N38: the cases whose numbers were worked out by hand (base(n) =
// H x n with a flat s, M and F as each case sets them) check the mechanism,
// so they fight on the starting tuning (kit.mjs startTuning), through tune()
// or by name; the others keep tuning.json itself.
async function megaTime(t) {
  const { ok, eq, near } = t;
  const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
  const START = startTuning();
  const BOSS = Object.keys(BOSSES).find((b) => BOSSES[b].arena === 'lunar');
  const LEVEL = BOSSES[BOSS].level;
  // Identities in the one synthetic shape house rule 27 allows: n is 1-99.
  const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
  const POKE = { w: 'cannon', a: 600, p: 8 };
  const CROWN_L = { w: 'cannon', a: 800, p: 30, f: 1 };     // left lane 1: onto the boss's crown, 1,748 ms
  const CROWN_R = { w: 'cannon', a: 800, p: 30, f: -1 };    // right lane 1: onto the crown, 1,757 ms
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  const kOf = (left) => Math.min(1, Math.max(0.25, (left - 210000) / 390000));
  // The starting tuning with level 1's H, M and F as a case sets them
  // (ruling C10-N38: every case that calls it is pinned).
  function tune({ H, M, F } = {}) {
    const tu = structuredClone(START);
    if (H !== undefined) tu.H[LEVEL - 1] = H;
    if (M !== undefined) tu.M[LEVEL - 1] = M;
    if (F !== undefined) tu.F[LEVEL - 1] = F;
    return tu;
  }
  // base(n) = H x n x s(n), the starting s being 1.0 at every node.
  const baseOf = (tu, n) => {
    if (!tu.s[LEVEL - 1].every((x) => x === 1)) throw new Error('mega-time: the cases assume a flat s');
    return tu.H[LEVEL - 1] * n * 1;
  };
  // One arena, past its entrance with n players seated; or (from) made again
  // from a snapshot entry on the same clock, its openAt the first's.
  function arena({ n = 0, tuning = TUNING, mergeHold, test, clock = makeClock(), openAt, from = null } = {}) {
    const frames = [];
    const t0 = openAt === undefined ? clock.now() : openAt;
    const fight = createFight({
      level: LEVEL, idx: 1, seed: 1, openAt: t0, tuning, script: STUB, volumes: STUB.HIT,
      out: (frame, to) => frames.push({ at: clock.now(), to, frame }), from,
      ...(mergeHold === undefined ? {} : { mergeHold }), ...(test === undefined ? {} : { test }),
    });
    fight.hooks.holdAttacks();
    const seatOf = (k) => fight.seatOf(ID(k)) || fight.left.find((l) => l.id === ID(k));
    const A = {
      fight, clock, frames, openAt: t0,
      now: () => clock.now(),
      join(k) { return fight.join({ id: ID(k), name: `Tank ${k}`, squad: null, rack: ['mortar', 'cluster', 'napalm'], skin: 'olive' }, clock.now()); },
      fire(k, shot) { return fight.fire(ID(k), shot, clock.now()); },
      poke(k) { return fight.fire(ID(k), { ...POKE, f: fight.seatOf(ID(k)).side }, clock.now()); },
      pokeAll(ks) { return ks.map((k) => A.poke(k).ok).every(Boolean); },
      to(T) { if (T > clock.now()) clock.advance(T - clock.now()); fight.step(clock.now()); return clock.now(); },
      step(ms) { return A.to(clock.now() + ms); },
      of(op) { return frames.filter((e) => e.frame.op === op); },
      totals(k) { return seatOf(k).totals; },
      keep() { for (const s of fight.seats()) fight.drive(s.id, 0, clock.now()); },
      hold(T) { while (clock.now() < T - 60000) { A.step(60000); A.keep(); } return A.to(T); },
      base(k) { return baseOf(tuning, k); },
      ratio() { const b = fight.boss; return b.hp / b.max; },
    };
    if (!from) {
      for (let k = 1; k <= n; k++) A.join(k);
      A.step(ENTRANCE_MS);
    }
    return A;
  }
  // Fourteen fire a second before T and a fifteenth at T, the clock showing
  // `left` then: the merge begins at T.
  function mergeWith(A, left) {
    const T = A.fight.startAt + CLOCK_MS - left;
    if (T - 1000 > A.now()) A.hold(T - 1000);
    A.keep();
    const fired = A.pokeAll(range(1, 14));
    A.to(T);
    const shown = A.fight.clockLeft(T);
    const fifteenth = A.poke(15).ok;
    A.to(T);
    return { T, fired: fired && fifteenth, shown };
  }

  t.case('mega-time: k at merges with 9:57, 6:00, 5:00 and 3:00 left', () => {
    // Pinned to the starting tuning (ruling C10-N38): HP_mega's M x k x
    // base(15) is worked out by hand from it, so this checks k's mechanism.
    // 9:57 left is a crowd of fifteen at the spawn, 3 s into the clock (the
    // entrance not counted); 6:00 is 4:00 in; 5:00 is under the floor; 3:00
    // (7:00 in) is the last moment a merge is called at all.
    const want = { 597000: 0.9923, 360000: 0.3846, 300000: 0.25, 180000: 0.25 };
    for (const left of [597000, 360000, 300000, 180000]) {
      const A = arena({ n: 15, tuning: tune({ M: 1.5 }) });
      const { T, fired, shown } = mergeWith(A, left);
      eq([fired, shown], [true, left], `${left / 1000} s left: fifteen fire, the clock showing it`);
      const m = A.fight.merge;
      eq(m && m.at, T, `${left / 1000} s left: the merge begins at once`);
      near(m && m.k, want[left], 5e-5, `${left / 1000} s left: k about ${want[left]}`);
      eq(m && m.k, kOf(left), `${left / 1000} s left: k is clamp((left - 3:30) / 6:30, 0.25, 1)`);
      eq(A.of('mega').map((e) => e.frame.max), [1.5 * kOf(left) * A.base(15)], `${left / 1000} s left: the mega frame's HP_mega is M x k x HP_max`);
    }
    // The clock as the players see it: a restart's outage is not counted. A
    // fight written at 9:00 left and down for 2:00 comes back with 9:00; its
    // crowd of fifteen merges 1 s later, with 8:59 left.
    const A = arena({ n: 15, tuning: tune({ M: 1.5 }) });
    const at = A.fight.startAt + 60000;
    A.to(at);
    const e = A.fight.snapshot(at, 16);
    const now = at + 120000;
    A.clock.advance(now - A.now());
    const B = arena({ clock: A.clock, openAt: A.openAt, tuning: tune({ M: 1.5 }), from: { arena: e, at, now } });
    eq(B.fight.clockLeft(now), CLOCK_MS - 60000, 'restored after a 2:00 outage: 9:00 left');
    B.to(now + 1000);
    for (let k = 16; k <= 30; k++) B.join(k);
    eq(B.pokeAll(range(16, 30)), true, 'fifteen new players fire');
    B.to(now + 1000);
    const m = B.fight.merge;
    eq([m && m.at, B.fight.clockLeft(now + 1000)], [now + 1000, CLOCK_MS - 61000], 'the merge begins with 8:59 left');
    eq(m && m.k, kOf(CLOCK_MS - 61000), 'k is read from the 8:59 the players see, not from the time since the start');
  });

  t.case('mega-time: HP_mega = M x k x HP_max, and the bar fills to 1.0 of it', () => {
    // Pinned to the starting tuning (ruling C10-N38): the 240 and 300 are
    // H x n with its flat s, so this checks the mechanism.
    // H 20 and M 1.5, the merge with 7:00 left (k = 210 / 390). Player 1's
    // shell takes 25 of base(12) = 240 first, so the bar left is not all of it.
    const A = arena({ n: 15, tuning: tune({ H: 20, M: 1.5 }) });
    const T = A.fight.startAt + 180000, k = kOf(420000);
    A.hold(T - 3000);
    A.keep();
    eq(A.pokeAll(range(3, 13)), true, 'eleven fire');
    eq(A.fire(1, CROWN_L).ok, true, 'player 1 fires at the boss');
    A.to(T - 1000);
    eq(A.fight.boss, { max: 240, hp: 215 }, 'twelve active: base(12) is 240; the hit takes 25');
    A.to(T);
    eq(A.pokeAll([2, 14, 15]), true, 'three more fire, fifteen in all');
    A.to(T);
    const xm = 215 / 240, mega = A.of('mega').map((e) => e.frame)[0];
    near(k, 0.538462, 1e-6, 'k with 7:00 left');
    eq(mega && [mega.at, mega.max], [T, 1.5 * k * 300], 'mega: HP_mega = M x k x HP_max = 1.5 x k x 300');
    eq(A.fight.merge && A.fight.merge.max, 1.5 * k * 300, 'and the merge keeps it');
    near(mega && mega.xm, xm, 1e-12, 'xm is the bar left, unchanged by k');
    for (const d of [0, 3399, 4599]) {
      A.to(T + d);
      eq(A.fight.boss.max, 300, `at ${d} ms the maximum is HP_max`);
      near(A.fight.boss.hp, xm * 300, 1e-9, `at ${d} ms the health is xm x HP_max`);
    }
    A.to(T + 4600);
    eq([A.fight.boss, A.fight.merge.filled], [{ max: 1.5 * k * 300, hp: 1.5 * k * 300 }, true], 'at 4.6 s the bar is all of HP_mega');
    eq(A.ratio(), 1, 'the bar is full: 1.0 of HP_mega');
    A.to(T + MERGE_MS);
    eq([A.fight.state, A.ratio()], ['fighting', 1], 'the mega form fights on with a full bar');
  });

  t.case('mega-time: an n_scale change after the merge keeps k and the percentage', () => {
    // Pinned to the starting tuning (ruling C10-N38): base(n) is H x n with
    // its flat s, so this checks the mechanism.
    // H 100, M 1.5 and F 0.5; players 2-16 merge the boss with 7:00 left.
    // After the pause player 1 hits it and player 17 joins the fight; then
    // the crowd shrinks to players 1-3, who fire every 20 s.
    const tu = tune({ H: 100, M: 1.5, F: 0.5 });
    const A = arena({ n: 17, tuning: tu });
    const T = A.fight.startAt + 180000, k = kOf(420000);
    A.hold(T);
    A.keep();
    eq(A.pokeAll(range(2, 16)), true, 'fifteen fire');
    A.to(T);
    eq([A.of('mega').map((e) => e.frame.max), A.fight.merge.k], [[1.5 * k * A.base(15)], k], 'they merge: HP_mega 1.5 x k x base(15)');
    A.to(T + MERGE_MS);
    eq(A.fire(1, CROWN_L).ok, true, 'after the pause player 1 fires at the boss');
    eq(A.fight.boss.max, 1.5 * k * A.base(16), 'sixteen: the mega bar is M x k x base(16) at once');
    A.step(2000);
    eq(A.fight.boss.hp, 1.5 * k * A.base(16) - 25, 'the hit takes 25');
    const r = A.ratio();
    eq(A.poke(17).ok, true, 'player 17 fires');
    eq(A.fight.boss.max, 1.5 * k * A.base(17), 'seventeen: M x k x base(17)');
    near(A.ratio(), r, 1e-12, 'the bar keeps its percentage going up');
    let kept = true;
    for (let j = 1; j <= 5; j++) { A.to(T + j * 20000); kept = A.pokeAll([1, 2, 3]) && kept; }
    ok(kept, 'players 1-3 fire every 20 s');
    A.to(T + 120000);
    const want = 1.5 * k * Math.max(A.base(4), 0.5 * A.base(17));
    eq([A.fight.crowd.nScale, A.fight.boss.max], [4, want], 'a minute below: four, the bar M x k x max(base(4), F x top)');
    near(A.ratio(), r, 1e-12, 'the bar keeps its percentage going down');
    eq(A.fight.merge.k, k, 'k is the merge\'s own all through');
  });

  t.case('mega-time: a restart keeps k (the snapshot round trip)', () => {
    // Pinned to the starting tuning (ruling C10-N38): base(n) is H x n with
    // its flat s, so this checks the mechanism.
    // H 100 and M 1.5: the boss merges with 7:00 left and is written 7 s on;
    // a second fight is made from that entry after a minute's outage. Then
    // twenty new players fire in each, a moment after each resumes (the
    // first one's fifteen have gone quiet by then): both rescale to
    // M x k x base(20).
    const tu = tune({ H: 100, M: 1.5 });
    const A = arena({ n: 15, tuning: tu });
    const T = A.fight.startAt + 180000, k = kOf(420000);
    A.hold(T);
    A.keep();
    eq(A.pokeAll(range(1, 15)), true, 'fifteen fire: the merge');
    const at = A.to(T + MERGE_MS + 1000);
    const e = A.fight.snapshot(at, 16);
    eq([e.boss.mega, e.boss.k, e.boss.max], [true, k, 1.5 * k * A.base(15)], 'the snapshot carries k with the mega bar');
    const now = at + 60000;
    A.clock.advance(now - A.now());
    const mk = (entry) => arena({ clock: A.clock, openAt: A.openAt, tuning: tu, from: { arena: entry, at, now } });
    const B = mk(e);
    eq([B.fight.mega, B.fight.merge && B.fight.merge.k, B.fight.boss.max], [true, k, 1.5 * k * A.base(15)], 'the restored fight is merged with the same k');
    A.to(now + 1000);
    for (let j = 21; j <= 40; j++) A.join(j);
    eq(A.pokeAll(range(21, 40)), true, 'twenty new players fire in the fight that never restarted');
    B.to(now + 1000);
    for (let j = 21; j <= 40; j++) B.join(j);
    eq(B.pokeAll(range(21, 40)), true, 'and in the restored one');
    eq([A.fight.crowd.nScale, B.fight.crowd.nScale], [20, 20], 'both are sized for twenty');
    eq(B.fight.boss.max, A.fight.boss.max, 'the same maximum as the fight that never restarted');
    eq(B.fight.boss.max, 1.5 * k * A.base(20), 'M x k x base(20)');
    eq(B.ratio(), A.ratio(), 'and the same percentage');
    // An entry whose k is missing or out of range is not one this file wrote.
    const refused = (patch) => {
      const x = structuredClone(e);
      Object.assign(x.boss, patch);
      try { mk(x); return 'taken'; } catch (err) { return err instanceof TypeError && /the boss/.test(err.message) ? 'refused' : String(err); }
    };
    eq([{ k: undefined }, { k: null }, { k: NaN }, { k: 0.2499 }, { k: 1.0001 }, { k: '0.5' }].map(refused), Array(6).fill('refused'),
      'a merged entry with no k, or one not a number 0.25-1, is refused');
    eq([{ k: 0.25 }, { k: 1 }].map(refused), ['taken', 'taken'], 'k 0.25 and 1 are taken');
  });

  t.case('mega-time: mergeHold with an event throws', () => {
    const ev = { id: 1, day: '2026-11-02', playedDays: new Set(), recordOf: () => null };
    const make = (extra) => {
      try { createFight({ level: LEVEL, idx: 1, seed: 1, openAt: 0, tuning: TUNING, script: STUB, volumes: STUB.HIT, out: () => {}, ...extra }); return 'made'; }
      catch (err) { return /mergeHold/.test(err.message) ? 'mergeHold refused' : String(err); }
    };
    eq([make({ ev, mergeHold: true }), make({ ev, test: true, mergeHold: true })], ['mergeHold refused', 'mergeHold refused'],
      'an event\'s arena, a test arena too, cannot hold the merge');
    eq([make({ ev }), make({ ev, test: true }), make({ ev, mergeHold: false })], ['made', 'made', 'made'], 'the same arenas without it are made');
    eq([make({ mergeHold: true }), make({ mergeHold: true, test: true }), make({ ev: null, mergeHold: true })], ['made', 'made', 'made'], 'with ev null (the tuning harness) it is taken');
    eq([make({ mergeHold: 'yes' }), make({ mergeHold: 1 })], ['mergeHold refused', 'mergeHold refused'], 'mergeHold is true or false');
  });

  t.case('mega-time: 20 players under the hold never merge in 10:00', () => {
    // Twenty fire every 50 s, so all twenty are active from the first round
    // to the end of the clock.
    const A = arena({ n: 20, mergeHold: true });
    const S = A.fight.startAt;
    let fired = true, top = 0;
    for (let T = S; T < S + CLOCK_MS; T += 50000) {
      A.to(T);
      A.keep();
      fired = A.pokeAll(range(1, 20)) && fired;
      top = Math.max(top, A.fight.nAct(A.now()));
      if (A.fight.merge) break;
    }
    eq([fired, top], [true, 20], 'twenty fire every round, twenty active');
    A.to(S + CLOCK_MS);
    eq([A.of('mega').length, A.fight.merge, A.fight.mega, A.fight.rec.megaAt, A.fight.pausedMs], [0, null, false, null, 0], 'no merge, and the clock never paused');
    eq(A.fight.rec.end, { kind: 'escape', at: S + CLOCK_MS }, 'the boss escapes at 0:00, 10:00 on');
  });

  t.case('mega-time: forceMerge under the hold merges at the forced moment', () => {
    // Pinned to the starting tuning (ruling C10-N38), every arena here: base(20)
    // is H x 20 with its flat s, so this checks the mechanism.
    const A = arena({ n: 20, mergeHold: true, tuning: tune({ M: 1.5 }) });
    const T = A.fight.startAt + 240000, k = kOf(360000);
    A.hold(T - 1000);
    A.keep();
    eq(A.pokeAll(range(1, 20)), true, 'twenty fire');
    A.to(T);
    eq([A.of('mega').length, A.fight.merge], [0, null], 'twenty active under the hold: no merge');
    eq(A.fight.forceMerge(T), true, 'the harness forces it with 6:00 left');
    A.to(T);
    eq(A.of('mega').map((e) => [e.at, e.frame.at, e.frame.max]), [[T, T, 1.5 * k * A.base(20)]], 'it begins then: HP_mega = M x k x base(20), k from that moment');
    near(A.fight.merge.k, 0.3846, 5e-5, 'k about 0.3846');
    A.to(T + MERGE_MS + 1000);
    eq(A.fight.forceMerge(A.now()), false, 'once per fight');
    // Under 3:00 the hold refuses it as a test arena does.
    const B = arena({ n: 15, mergeHold: true, tuning: START });
    const U = B.fight.startAt + CLOCK_MS - 179999;
    B.hold(U);
    eq(B.fight.forceMerge(U), false, 'with 2:59.999 left it is not called');
    // Every other arena still merges only through its crowd.
    const C = arena({ n: 15, tuning: START });
    let threw = '';
    try { C.fight.forceMerge(C.now()); } catch (err) { threw = err.message; }
    ok(/forceMerge/.test(threw), `an arena neither a test arena nor held throws (${threw})`);
  });

  t.case('mega-time: shares still add to 100% after a k < 1 merge', () => {
    // Pinned to the starting tuning (ruling C10-N38): the 130 and 150 are
    // H x n with its flat s, so this checks the mechanism.
    // H 10 and M 1.5: players 1 and 2 hit the boss from the lanes beside it;
    // the rest only poke. The merge comes with 7:00 left, so k is about 0.54.
    const A = arena({ n: 15, tuning: tune({ H: 10, M: 1.5 }) });
    const T = A.fight.startAt + 180000, k = kOf(420000);
    A.hold(T - 4000);
    A.keep();
    eq(A.pokeAll(range(3, 13)), true, 'eleven fire');
    eq([A.fire(1, CROWN_L).ok, A.fire(2, CROWN_R).ok], [true, true], 'players 1 and 2 fire at the boss');
    A.to(T - 2000);
    eq(A.fight.boss, { max: 130, hp: 80 }, 'both hit: 80 of base(13) = 130 left');
    A.to(T);
    eq(A.pokeAll([14, 15]), true, 'two more fire, fifteen in all');
    A.to(T);
    const merge = A.fight.merge;
    eq([merge && merge.at, merge && merge.max], [T, 1.5 * k * 150], 'the merge begins: HP_mega 1.5 x k x base(15)');
    ok(k < 1, `k is under 1 (${k})`);
    near(merge.xm, 80 / 130, 1e-12, 'with 80 of 130 of the bar left');
    const players = range(1, 15);
    const parts = () => players.reduce((s, j) => s + A.totals(j).parts, 0);
    near(parts(), 1 - merge.xm, 1e-12, 'what was removed before it is 1 - xm');
    for (let round = 0; round < 12 && A.fight.state !== 'ending'; round++) {
      A.to(T + MERGE_MS + round * 5000);
      if (A.fight.state === 'fighting') eq([A.fire(1, CROWN_L).ok, A.fire(2, CROWN_R).ok], [true, true], `round ${round}: both fire`);
      A.step(2000);
    }
    eq([A.fight.rec.end && A.fight.rec.end.kind, A.fight.boss.hp], ['defeat', 0], 'the mega form falls, with nothing left');
    near(parts(), 2 - merge.xm, 1e-9, 'the bar removed in all is 2 - xm: the first bar to xm, then all of the smaller mega bar');
    const shares = players.map((j) => shareOf(A.totals(j).parts, merge.xm));
    near(shares.reduce((s, x) => s + x, 0), 1, 1e-9, `the shares add to 100% (${shares.slice(0, 2).map((s) => (s * 100).toFixed(2)).join(', ')})`);
  });
}
