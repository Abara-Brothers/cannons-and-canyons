// wb_fight section: the arena itself (Plan S task S5; spec 2.5, 2.18, 5.4,
// 5.5, 5.6; the plan's R12 and R21).
//
// server/worldboss/fight.js is one arena's fight on a virtual clock: its
// states (the entrance, the fight, the end), its 10:00 clock, its 50 seats,
// each player's reload, driving, respawn, idling out and disconnect hold.
// These cases hold it to the spec's numbers one by one, with the lanes' and
// bands' real positions from public/wb/arena-ground.js. Shots, damage, the
// crowd and the boss's attacks come in later tasks (S6-S10); here a tank is
// destroyed and a marker laid through the fight's hooks, the surface the
// boss's attacks will use.
//
// The case labels and their count (16) are the plan's; later tasks' running
// totals count on them (pre-flight W01: 35 after this section), so the checks
// for the edges of each rule sit inside the case the rule belongs to.
import { makeArena, KIT_RACK } from './kit.mjs';
import { makeRng } from '../../server/worldboss/rng.js';
import { band, baseTerrain, laneX } from '../../public/wb/arena-ground.js';
import { BOSSES } from '../../public/wb/wb-const.js';

// Identities in the one synthetic shape house rule 27 allows: n is 1-99.
const ID = (n) => `u:00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const CANNON = Object.freeze({ w: 'cannon', a: 450, p: 60, f: 1 });
const shot = (w, more = {}) => ({ ...CANNON, w, ...more });
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const levelOf = (arena) => Object.values(BOSSES).find((b) => b.arena === arena).level;
const ARENA_IDS = ['lunar', 'geode', 'skyline', 'citadel', 'eclipse'];

// The frames of one op sent to one identity (or to the arena: null).
const sent = (A, to, op) => A.to(to).filter((f) => f.op === op);
const lastOf = (A, to, op) => { const l = sent(A, to, op); return l.length ? l[l.length - 1] : null; };

// A boss attack record (the plan's AttackRecord shape) whose markers stay on
// the ground until impactAt.
const attack = (id, at, impactAt, markers, more = {}) => ({
  id, weapon: 'carpet_bomb', t0: at, markerAt: at, impactAt, markers, seed: 1, targets: [], show: true, ...more,
});

// Seats players until one holds lane n on the given side, the way joins fill
// an arena: left lane 1, right lane 1, left lane 2, ... Answers that id.
function seatAt(A, side, n) {
  for (let k = 1; k <= 50; k++) {
    const r = A.join(ID(k));
    if (r.ok && r.side === side && r.lane === n) return ID(k);
  }
  return null;
}

export async function run(t) {
  const { ok, eq } = t;

  t.case('entrance then 10:00', () => {
    const A = makeArena({ level: 1 });
    const t0 = A.clock.now();
    eq(A.fight.state, 'open', 'a new arena opens with its entrance');
    eq([A.fight.idx, A.fight.level, A.fight.bossId, A.fight.arena], [1, 1, 'cratermaw', 'lunar'], 'idx, level, boss and arena');
    eq(A.fight.startAt, t0 + 3000, 'the clock starts 3 s after the arena opens');
    eq(A.fight.endsAt, t0 + 3000 + 600000, 'and runs 10:00');
    eq(A.fight.rec.openAt, t0, 'rec.openAt');
    eq(A.fight.rec.startAt, t0 + 3000, 'rec.startAt');
    eq(A.join(ID(1)), { ok: true, h: A.fight.seatOf(ID(1)).h, side: -1, lane: 1 }, 'a player can join during the entrance');
    eq(A.fight.clockLeft(t0), 600000, 'the clock does not run in the entrance');
    eq(A.fire(ID(1), CANNON), { ok: false, cdUntil: 0, why: 'paused' }, 'no fire in the entrance');
    eq(A.fight.seatOf(ID(1)).totals.shots, 0, 'the refused fire is not counted');
    eq(A.fight.seatOf(ID(1)).lastFireAt, null, 'and starts no reload');
    A.step(2999);
    eq(A.fight.state, 'open', 'still the entrance at 2,999 ms');
    eq(A.fire(ID(1), CANNON).why, 'paused', 'still no fire at 2,999 ms');
    A.step(1);
    eq(A.fight.state, 'fighting', 'fighting at 3,000 ms');
    eq(A.fight.clockLeft(A.clock.now()), 600000, '10:00 on the clock as the fight starts');
    eq(A.fire(ID(1), CANNON), { ok: true, cdUntil: t0 + 3000 + 5000 }, 'the first fire is taken the moment the fight starts');
    A.step(1000);
    eq(A.fight.clockLeft(A.clock.now()), 599000, 'one second gone');
    A.step(598999);
    eq(A.fight.clockLeft(A.clock.now()), 1, '1 ms left');
    eq(A.fight.state, 'fighting', 'still fighting with 1 ms left');
  });

  t.case('escape at 0:00 with nobody in', () => {
    // One step over the whole fight.
    const A = makeArena({ level: 2 });
    const t0 = A.clock.now();
    A.fight.step(t0 + 3000 + 600000);
    eq(A.fight.state, 'ending', 'the boss escapes at 0:00');
    eq(A.fight.rec.end, { kind: 'escape', at: t0 + 603000 }, 'rec.end is the escape, at 0:00');
    eq(A.fight.clockLeft(t0 + 603000), 0, 'nothing left on the clock');
    // The edges, a millisecond at a time.
    const B = makeArena({ level: 2 });
    const s0 = B.clock.now();
    B.step(602999);
    eq(B.fight.state, 'fighting', 'fighting with 1 ms left');
    eq(B.fight.rec.end, null, 'no end yet');
    eq(B.fight.rec.gen, 0, 'gen 0 before the end');
    B.step(1);
    eq(B.fight.state, 'ending', 'ending at 0:00');
    eq(B.fight.rec.end, { kind: 'escape', at: s0 + 603000 }, 'escape at 0:00');
    eq(B.fight.rec.gen, 1, 'the end record bumps gen (ruling RL-7)');
    eq(B.join(ID(1)), { ok: false, why: 'closed' }, 'no join once the fight is over');
    B.step(2999);
    eq(B.fight.state, 'ending', 'the escape plays for 3 s');
    B.step(1);
    eq(B.fight.state, 'closed', 'closed 3 s after the escape');
    eq(B.join(ID(1)), { ok: false, why: 'closed' }, 'a closed arena takes nobody');
    B.step(600000);
    eq(B.fight.state, 'closed', 'and stays closed');
  });

  t.case('reload 5,000 per identity', () => {
    const A = makeArena();
    for (let n = 1; n <= 4; n++) A.join(ID(n));
    const T = A.step(3000);
    eq(A.fire(ID(1), CANNON), { ok: true, cdUntil: T + 5000 }, 'fire at T: reload to T+5000');
    eq(A.fight.seatOf(ID(1)).lastFireAt, T, 'lastFireAt = max(now, never) = T');
    eq(A.fire(ID(3), CANNON).ok, true, 'a second player fires at T too');
    A.step(4699);
    eq(A.fire(ID(1), CANNON), { ok: false, cdUntil: T + 5000, why: 'reload' }, 'T+4699, 301 ms early: refused');
    eq(A.fire(ID(2), CANNON), { ok: true, cdUntil: T + 4699 + 5000 }, 'another identity is not reloading');
    A.step(1);
    eq(A.fire(ID(3), CANNON), { ok: true, cdUntil: T + 10000 }, 'T+4700, exactly 300 ms early: taken');
    A.step(1);
    eq(A.fire(ID(1), CANNON), { ok: true, cdUntil: T + 10000 }, 'T+4701, 299 ms early: taken, reload to T+10000');
    eq(A.fight.seatOf(ID(1)).lastFireAt, T + 5000, 'lastFireAt = max(now, last + 5000) = T+5000');
    A.step(10000 - 4701 - 301);
    eq(A.fire(ID(1), CANNON).why, 'reload', 'T+9699: 301 ms before the next is due');
    A.step(1);
    eq(A.fire(ID(1), CANNON), { ok: true, cdUntil: T + 15000 }, 'T+9700: taken, lastFireAt T+10000');
    A.step(30000);
    eq(A.fire(ID(1), CANNON), { ok: true, cdUntil: T + 39700 + 5000 }, 'a late fire starts the reload from now');
    eq(A.fight.seatOf(ID(4)).lastFireAt, null, 'a player who never fired has no reload');
  });

  t.case('300 ms tolerance and long-run rate', () => {
    // A client that taps the moment its ring closes, its frames arriving up
    // to 250 ms early or late, for the whole 600 s.
    const rng = makeRng(20261021).fork('jitter');
    const A = makeArena();
    A.join(ID(1));
    // The boss stands for the whole 600 s: since damage is settled (S7), a
    // player putting a shell into it every 5 s would bring its 900 down in
    // three minutes, and a defeated boss takes no more fires.
    A.fight.hooks.setMax(1e9);
    const start = A.step(3000), end = A.fight.endsAt;
    let next = start, accepted = 0, refused = 0, tooClose = 0;
    const fired = [];
    while (next < end) {
      A.step(next - A.clock.now());
      const r = A.fire(ID(1), CANNON);
      if (r.ok) { accepted++; fired.push(r.cdUntil - 5000); } else refused++;
      next = r.cdUntil + Math.round(rng.next() * 500) - 250;
    }
    for (let i = 1; i < fired.length; i++) if (fired[i] - fired[i - 1] < 5000) tooClose++;
    ok(accepted <= 121, `accepted ${accepted}, at most 121 in 600 s`);
    ok(accepted >= 110, `accepted ${accepted}: a client tapping on time keeps near one shot every 5 s`);
    eq(refused, 0, 'no tap made within the tolerance is refused');
    eq(tooClose, 0, 'every pair of consecutive lastFireAt at least 5,000 apart');
    eq(A.fight.seatOf(ID(1)).totals.shots, accepted, 'every accepted fire counted');
    // A client always 250 ms early, and one hammering the button every 100 ms.
    for (const [label, gap] of [['250 ms early every time', -250], ['a tap every 100 ms', null]]) {
      const B = makeArena();
      B.join(ID(1));
      B.fight.hooks.setMax(1e9);
      const s = B.step(3000), e = B.fight.endsAt;
      let at = s, n = 0, refusedEarly = 0, last = null, close = 0;
      while (at < e) {
        B.step(at - B.clock.now());
        const r = B.fire(ID(1), CANNON);
        if (r.ok) {
          n++;
          if (last !== null && r.cdUntil - 5000 - last < 5000) close++;
          last = r.cdUntil - 5000;
        } else if (gap !== null) refusedEarly++;
        at = gap === null ? at + 100 : r.cdUntil + gap;
      }
      ok(n <= 121, `${label}: accepted ${n}, at most 121`);
      eq(close, 0, `${label}: consecutive lastFireAt at least 5,000 apart`);
      if (gap !== null) eq(refusedEarly, 0, `${label}: none refused`);
    }
  });

  t.case('fire answered with you', () => {
    const A = makeArena();
    A.join(ID(1));
    A.join(ID(2));
    eq(A.fire(ID(1), CANNON).why, 'paused', 'refused in the entrance');
    eq(lastOf(A, ID(1), 'you'), { type: 'wb', op: 'you', ammo: { mortar: 2, cluster: 2, napalm: 2 }, cdUntil: 0, fuel: 4500, stun: 0 }, 'a refused fire is answered with you');
    const T = A.step(3000);
    const r = A.fire(ID(1), shot('mortar'));
    eq(lastOf(A, ID(1), 'you'), { type: 'wb', op: 'you', ammo: { mortar: 1, cluster: 2, napalm: 2 }, cdUntil: T + 5000, fuel: 4500, stun: 0 }, 'an accepted fire is answered with you');
    eq(r.cdUntil, T + 5000, 'the answer and the frame agree');
    A.step(1000);
    A.fire(ID(1), CANNON);
    eq(lastOf(A, ID(1), 'you').cdUntil, T + 5000, 'a fire refused for reload is answered with the same cdUntil');
    A.fire(ID(1), shot('cannon', { a: 9999 }));
    eq(lastOf(A, ID(1), 'you').cdUntil, T + 5000, 'a fire refused for its input is answered too');
    eq(sent(A, ID(1), 'you').length, 4, 'one you per fire');
    eq(sent(A, ID(1), 'you')[0].ammo, { mortar: 2, cluster: 2, napalm: 2 }, 'a frame once sent is not changed by what happens after');
    eq(sent(A, null, 'you').length, 0, 'you is never sent to the whole arena');
    eq(sent(A, ID(2), 'you').length, 0, 'nor to another player');
    eq(A.frames.filter((e) => e.frame.type !== 'wb').length, 0, 'every frame is a wb frame');
  });

  t.case('rack and ammo', () => {
    const A = makeArena();
    A.join(ID(1), { rack: ['mortar', 'cluster', 'napalm'] });
    A.join(ID(2), { rack: ['gas', 'buster', 'minigun'] });
    eq(A.fight.seatOf(ID(1)).ammo, { mortar: 2, cluster: 2, napalm: 2 }, 'two shots of each special');
    eq(A.fight.seatOf(ID(2)).ammo, { gas: 2, buster: 2, minigun: 2 }, 'from each player\'s own rack');
    A.step(3000);
    eq(A.fire(ID(1), shot('mortar')).ok, true, 'first mortar');
    eq(A.fight.seatOf(ID(1)).ammo.mortar, 1, 'one left');
    A.step(5000);
    eq(A.fire(ID(1), shot('mortar')).ok, true, 'second mortar');
    A.step(5000);
    const r = A.fire(ID(1), shot('mortar'));
    eq([r.ok, r.why], [false, 'ammo'], 'third mortar refused: ammo');
    eq(A.fight.seatOf(ID(1)).ammo.mortar, 0, 'none left, never below 0');
    eq(A.fire(ID(1), shot('volley')).why, 'ammo', 'a special that is not on the rack has no shots');
    eq(A.fire(ID(1), CANNON).ok, true, 'the Cannon is always there');
    for (let i = 0; i < 5; i++) { A.step(5000); eq(A.fire(ID(1), CANNON).ok, true, `Cannon shot ${i + 2}`); }
    eq(A.fight.seatOf(ID(1)).ammo, { mortar: 0, cluster: 2, napalm: 2 }, 'the Cannon spends nothing');
    eq(A.fight.seatOf(ID(1)).totals.shots, 8, 'every shot counted, Cannon and special');
    eq([...KIT_RACK], ['mortar', 'cluster', 'napalm'], 'the kit rack is the default rack');
  });

  t.case('fire input validation', () => {
    const A = makeArena();
    A.join(ID(1));
    A.step(3000);
    const bad = [
      ['a 2401', shot('cannon', { a: 2401 })], ['a -601', shot('cannon', { a: -601 })], ['a 450.5', shot('cannon', { a: 450.5 })],
      ['a as text', shot('cannon', { a: '450' })], ['a NaN', shot('cannon', { a: NaN })],
      ['p 0', shot('cannon', { p: 0 })], ['p 101', shot('cannon', { p: 101 })], ['p 60.5', shot('cannon', { p: 60.5 })], ['p missing', shot('cannon', { p: undefined })],
      ['f 2', shot('cannon', { f: 2 })], ['f 0', shot('cannon', { f: 0 })], ['f as text', shot('cannon', { f: '1' })],
      ['w nuke', shot('nuke')], ['w wall', shot('wall')], ['w teleport', shot('teleport')], ['w railgun', shot('railgun')],
      ['w unknown', shot('laser')], ['w missing', shot(undefined)], ['w __proto__', shot('__proto__')],
      ['no shot', null], ['a number', 7],
    ];
    for (const [label, s] of bad) eq(A.fire(ID(1), s), { ok: false, cdUntil: 0, why: 'input' }, label);
    eq(A.fight.seatOf(ID(1)).lastFireAt, null, 'no refused input starts a reload');
    eq(A.fight.seatOf(ID(1)).totals.shots, 0, 'nor counts as a shot');
    eq(A.fire(ID(1), { w: 'cannon', a: 2400, p: 100, f: -1 }).ok, true, 'a 2400, p 100, f -1 are in range');
    eq([A.fight.seatOf(ID(1)).facing, A.fight.seatOf(ID(1)).aim], [-1, 2400], 'an accepted fire sets the facing and the aim');
    A.step(5000);
    eq(A.fire(ID(1), { w: 'cannon', a: -600, p: 1, f: 1 }).ok, true, 'a -600 and p 1 are in range');
    eq(A.fire(ID(99), CANNON), { ok: false, cdUntil: 0, why: 'input' }, 'an identity with no seat here cannot fire');
    // Bad input is bad input whatever the arena is doing.
    const B = makeArena();
    B.join(ID(1));
    eq(B.fire(ID(1), shot('nuke')).why, 'input', 'in the entrance, a bad fire is input, not paused');
  });

  t.case('driving: speed, fuel, refill', () => {
    const A = makeArena();
    A.join(ID(1));
    A.join(ID(2));                                   // right lane 1: open ground outward
    A.step(3000);
    const s = A.fight.seatOf(ID(2));
    eq(s.x, 27060, 'right lane 1');
    A.drive(ID(2), 1);
    A.step(44);
    eq(s.x, 27060, 'no move before the first 45 ms tick');
    A.step(1);
    eq(s.x, 27120, '60 units on the first tick');
    A.step(450 - 45);
    eq(s.x, 27060 + 600, '450 ms of driving: 10 ticks, 600 units');
    eq(s.fuel, 3900, '1 fuel per unit');
    A.drive(ID(2), 0);
    A.step(799);
    eq([s.x, s.fuel], [27660, 3900], 'stopped, and no refill in the first 800 ms');
    eq(s.y, baseTerrain('lunar').terrain[27660], 'standing on the ground');
    A.step(1);
    eq(s.fuel, 3900, 'the refill starts 800 ms after the release');
    A.step(500);
    eq(s.fuel, 3900 + 450, '900 a second');
    A.fire(ID(2), shot('cannon', { p: 0 }));
    eq(lastOf(A, ID(2), 'you').fuel, 4350, 'you carries the fuel');
    A.step(500);
    eq(s.fuel, 4500, 'release + 800 + 1000 ms: full, capped at 4,500');
    A.step(5000);
    eq(s.fuel, 4500, 'and never past it');
    // Driving in the other direction, and stun.
    A.drive(ID(2), -1);
    A.step(450);
    eq(s.x, 27660 - 600, 'driving back toward the boss at the same speed');
    A.fight.hooks.stun(ID(2), 3000);
    const x = s.x, f = s.fuel;
    A.step(3014);
    eq([s.x, s.fuel], [x, f], 'stunned: no move and no fuel spent');
    A.step(1);
    eq(s.x, x - 60, 'moves on the first tick after the stun');
    A.drive(ID(2), 0);
    // Bad drive input is dropped.
    for (const d of [2, '1', 0.5, null, NaN]) A.drive(ID(2), d);
    A.step(450);
    eq(s.x, x - 60, 'a drive of anything but -1, 0 or 1 is dropped');
    // A drive of the other player's never moves this one.
    const x1 = A.fight.seatOf(ID(1)).x;
    A.drive(ID(1), -1);
    A.step(450);
    eq(A.fight.seatOf(ID(1)).x, x1 - 600, 'each tank drives on its own');
    eq(s.x, x - 60, 'the other stays put');
  });

  t.case('band ends and gaps stop a tank', () => {
    const A = makeArena({ level: levelOf('skyline') });
    const id3 = seatAt(A, -1, 3);
    A.step(3000);
    const s = A.fight.seatOf(id3);
    eq(s.x, 20400, 'skyline left lane 3');
    A.drive(id3, 1);
    A.step(2000);
    eq(s.x, 20687, 'stops at the roof gap');
    eq(s.fuel, 4500 - 287, 'fuel spent only for the 287 units driven');
    A.step(2000);
    eq(s.x, 20687, 'holding the drive does not cross the gap');
    A.drive(id3, -1);
    A.step(450);
    eq(s.x, 20687 - 600, 'and it can drive away from it');
    // The far side of the same gap, and the inner end by the boss stage.
    const id2 = A.fight.seats().find((p) => p.side === -1 && p.lane === 2).id;
    const id1 = A.fight.seats().find((p) => p.side === -1 && p.lane === 1).id;
    A.drive(id2, -1);
    A.step(2000);
    eq(A.fight.seatOf(id2).x, 21673, 'lane 2 driving out stops at the gap\'s far edge');
    A.drive(id1, 1);
    A.step(2000);
    eq(A.fight.seatOf(id1).x, 22907, 'lane 1 driving in stops at the band\'s inner end');
    // Lunar Rim: the inner ends of both bands.
    const B = makeArena({ level: levelOf('lunar') });
    B.join(ID(1));
    B.join(ID(2));
    B.step(3000);
    B.drive(ID(1), 1);
    B.drive(ID(2), -1);
    B.step(2000);
    eq([B.fight.seatOf(ID(1)).x, B.fight.seatOf(ID(2)).x], [22920, 26880], 'neither side drives onto the boss stage');
  });

  t.case('every band can be driven end to end both ways', () => {
    // Each arena, each side, each stretch of band between gaps: a tank from a
    // lane in it drives to one end, to the other and back, in bursts of a
    // full tank with the fuel refilled between them, and every burst short
    // of an end moves it.
    const BURST = 75 * 45, REFILL = 800 + 5000;
    let legs = 0;
    for (const arena of ARENA_IDS) {
      for (const side of [-1, 1]) {
        const b = band(arena, side);
        const ends = [b.x0, ...b.gaps.flat(), b.x1];
        for (let k = 0; k < ends.length; k += 2) {
          const [a, z] = [ends[k], ends[k + 1]];
          let n = 1;
          while (n <= 25 && !(laneX(arena, side, n) >= a && laneX(arena, side, n) <= z)) n++;
          if (!ok(n <= 25, `${arena} ${side} [${a}, ${z}] has a lane`)) continue;
          const A = makeArena({ level: levelOf(arena) });
          const id = seatAt(A, side, n);
          A.step(3000);
          const s = A.fight.seatOf(id);
          const terrain = baseTerrain(arena).terrain;
          let stuck = 0, offBand = 0, offGround = 0;
          for (const [d, to] of [[-1, a], [1, z], [-1, a]]) {
            for (let burst = 0; burst < 20 && s.x !== to; burst++) {
              const from = s.x;
              A.drive(id, d);
              A.step(BURST);
              A.drive(id, 0);
              A.step(REFILL);
              if (s.x === from) stuck++;
              if (s.x < a || s.x > z) offBand++;
              if (s.y !== terrain[s.x]) offGround++;
            }
            eq(s.x, to, `${arena} side ${side} [${a}, ${z}] from lane ${n}: reaches ${to}`);
            legs++;
          }
          eq([stuck, offBand, offGround], [0, 0, 0], `${arena} side ${side} [${a}, ${z}]: never stuck, never off its stretch or its ground`);
        }
      }
    }
    eq(legs, 3 * (5 * 2 + 2), 'three legs on each of the 12 stretches (Skyline\'s two gaps make two more)');
  });

  t.case('respawn 10 s in own lane, full hp and fuel', () => {
    const A = makeArena();
    A.join(ID(1));
    A.join(ID(2));
    A.step(3000);
    A.fire(ID(1), shot('mortar', { f: -1 }));          // turned away from the boss
    A.drive(ID(1), -1);
    A.step(450);
    const s = A.fight.seatOf(ID(1));
    eq([s.x, s.fuel, s.facing], [22740 - 600, 3900, -1], 'driven away from its lane, fuel spent, facing away');
    const T = A.clock.now();
    eq(A.fight.hooks.damageTank(ID(1), 100, 'test'), { dmg: 100, hp: 50, dead: false }, '100 damage leaves 50');
    eq(A.fight.hooks.damageTank(ID(1), 100, 'test'), { dmg: 50, hp: 0, dead: true }, 'the next 100 destroys it, counted only to 0');
    eq([s.alive, s.hp, s.respawnAt, s.totals.deaths], [false, 0, T + 10000, 1], 'destroyed: back at T+10000');
    eq(lastOf(A, ID(1), 'you'), { type: 'wb', op: 'you', ammo: { mortar: 1, cluster: 2, napalm: 2 }, cdUntil: T - 450 + 5000, fuel: 3900, stun: 0, hp: 0, alive: false, respawnAt: T + 10000 }, 'you tells the player when');
    eq(A.fight.hooks.damageTank(ID(1), 10, 'test'), null, 'a destroyed tank takes no more damage');
    const x = s.x;
    A.step(1000);
    eq(s.x, x, 'a destroyed tank stops driving');
    A.drive(ID(1), 1);
    A.step(1000);
    eq(s.x, x, 'and cannot be driven');
    eq(A.fire(ID(1), CANNON).why, 'dead', 'nor fire');
    A.step(10000 - 2000 - 1);
    eq(s.alive, false, 'not back at T+9999');
    eq(sent(A, null, 'respawn').length, 0, 'no respawn yet');
    A.step(1);
    eq([s.alive, s.hp, s.fuel, s.x, s.side, s.lane], [true, 150, 4500, 22740, -1, 1], 'back at T+10000 in its own lane, full health and fuel');
    eq(s.y, baseTerrain('lunar').terrain[22740], 'standing on the ground');
    eq(s.facing, 1, 'facing the boss');
    eq(s.ammo, { mortar: 1, cluster: 2, napalm: 2 }, 'specials as they were');
    eq(lastOf(A, null, 'respawn'), { type: 'wb', op: 'respawn', h: s.h, x: 22740, lane: 1 }, 'the arena is told');
    eq(lastOf(A, ID(1), 'you'), { type: 'wb', op: 'you', ammo: { mortar: 1, cluster: 2, napalm: 2 }, cdUntil: T - 450 + 5000, fuel: 4500, stun: 0, hp: 150, alive: true }, 'and so is the player');
    A.step(450);
    eq(s.x, 22740, 'it comes back standing still');
    eq(A.fire(ID(1), CANNON).ok, true, 'and can fire');

    // Leaving and joining again is never a way round the 10 s: a tank
    // destroyed at T whose player leaves at T+100 and joins again at once
    // sits down destroyed, on the same timer.
    {
      const B = makeArena();
      B.join(ID(1));
      B.join(ID(2));
      B.step(3000);
      eq(B.fire(ID(1), CANNON).ok, true, 'a shot 5 s before T, so the reload is open by T+100');
      B.step(5000);
      const T = B.clock.now();
      B.fight.hooks.damageTank(ID(1), 150, 'test');
      B.step(100);
      B.fight.leave(ID(1), B.clock.now(), 'leave');
      const was = B.fight.left.find((e) => e.id === ID(1));
      eq(was && [was.alive, was.hp, was.diedAt, was.respawnAt], [false, 0, T, T + 10000], 'the left list keeps the tank destroyed, with its timer');
      const h = was && was.h;
      eq(B.join(ID(1)), { ok: true, h, side: -1, lane: 1 }, 'back at T+100 with its handle, in its own lane');
      const b = B.fight.seatOf(ID(1));
      eq([b.alive, b.hp, b.diedAt, b.respawnAt, b.totals.deaths], [false, 0, T, T + 10000, 1], 'still destroyed, back at T+10000, one death');
      eq(B.fire(ID(1), CANNON).why, 'dead', 'it cannot fire at T+100');
      eq(B.fight.hooks.damageTank(ID(1), 10, 'test'), null, 'nor be hit');
      B.drive(ID(1), -1);
      B.step(9899);
      eq([b.alive, b.x], [false, 22740], 'not back at T+9999, and never driven');
      eq(sent(B, null, 'respawn').length, 0, 'no respawn frame yet');
      B.step(1);
      eq([b.alive, b.hp, b.fuel, b.x, b.lane, b.respawnAt], [true, 150, 4500, 22740, 1, null], 'back at T+10000 in its own lane, whole');
      eq(lastOf(B, null, 'respawn'), { type: 'wb', op: 'respawn', h, x: 22740, lane: 1 }, 'the arena is told');
      eq(B.fire(ID(1), CANNON).ok, true, 'and it fires');
    }
    // Left while it waited for a safe lane (R12): the fallback is still 5 s
    // after the respawn fell due, counted from when the tank was destroyed.
    {
      const B = makeArena();
      B.join(ID(1));
      B.join(ID(2));
      B.step(3000);
      const T = B.clock.now();
      B.fight.hooks.damageTank(ID(1), 150, 'test');
      B.fight.hooks.addRecord(attack('m1', T, T + 60000, [{ k: 'strip', x0: 0, x1: 23000 }]));
      B.step(12200);
      B.fight.leave(ID(1), B.clock.now(), 'leave');
      eq(B.join(ID(1)).ok, true, 'back at T+12200, while it waited');
      const b = B.fight.seatOf(ID(1));
      eq([b.alive, b.diedAt, b.respawnAt], [false, T, T + 12500], 'still destroyed, its next look at T+12500');
      B.step(2799);
      eq(b.alive, false, 'not back at T+14999');
      B.step(1);
      eq([b.alive, b.x, b.side, b.lane], [true, 22740, -1, 1], 'T+15000: its own lane regardless');
    }
    // Away until its respawn fell due: it sits down as that respawn would have
    // left it (at exactly T+10000 included).
    {
      const B = makeArena();
      B.join(ID(1));
      B.join(ID(2));
      B.step(3000);
      B.drive(ID(1), -1);
      B.step(450);
      const T = B.clock.now();
      B.fight.hooks.stun(ID(1), 3000);
      B.fight.hooks.damageTank(ID(1), 150, 'test');
      B.step(100);
      B.fight.leave(ID(1), B.clock.now(), 'leave');
      B.step(9900);
      eq(B.join(ID(1)).ok, true, 'back at T+10000');
      const b = B.fight.seatOf(ID(1));
      eq([b.alive, b.hp, b.fuel, b.stunUntil, b.diedAt, b.respawnAt, b.x], [true, 150, 4500, 0, null, null, 22740], 'whole, unstunned, in its own lane');
      eq(b.totals.deaths, 1, 'one death');
    }
    // A living tank comes back as it left: its health, its stun, and its fuel
    // refilling from when its drive was let go, as if it had stood parked.
    {
      const B = makeArena();
      B.join(ID(1));
      B.join(ID(2));
      B.step(3000);
      B.drive(ID(1), -1);
      B.step(450);                                      // 600 driven, fuel 3900, the drive still held
      const L = B.clock.now();
      B.fight.hooks.damageTank(ID(1), 100, 'test');
      B.fight.hooks.stun(ID(1), 3000);
      B.fight.leave(ID(1), L, 'leave');
      eq(B.fight.left.find((e) => e.id === ID(1)).alive, true, 'it left alive');
      B.step(1300);
      eq(B.join(ID(1)).ok, true, 'back at L+1300');
      const b = B.fight.seatOf(ID(1));
      eq([b.alive, b.hp, b.fuel, b.stunUntil, b.d, b.x], [true, 50, 4350, L + 3000, 0, 22740],
        'its health and stun as they were, its fuel 3900 refilled from the leave (800 ms, then 900 a second), standing still in its own lane');
      B.drive(ID(1), -1);
      B.step(3000 - 1300 - 1);
      eq(b.x, 22740, 'still stunned at L+2999: it does not move');
      B.step(101);
      ok(b.x < 22740, 'it drives once the stun is over');
    }
  });

  t.case('respawn with no safe lane falls back to own lane after 5 s', () => {
    // Own lane under a marker, another lane safe: the nearest safe free lane.
    {
      const A = makeArena();
      for (let n = 1; n <= 3; n++) A.join(ID(n));    // left 1, right 1, left 2
      A.step(3000);
      const T = A.clock.now();
      A.fight.hooks.damageTank(ID(1), 150, 'test');
      A.fight.hooks.addRecord(attack('m1', T, T + 20000, [{ k: 'circle', x: 22740, r: 300 }]));
      A.step(10000);
      const s = A.fight.seatOf(ID(1));
      eq([s.alive, s.x, s.side, s.lane], [true, 20400, -1, 1], 'T+10000: own lane under the marker, lane 2 taken: lane 3, its seat still lane 1');
      eq(lastOf(A, null, 'respawn'), { type: 'wb', op: 'respawn', h: s.h, x: 20400, lane: 3 }, 'the respawn frame names the lane it stands at');
    }
    // Every free lane on its side under live markers.
    {
      const A = makeArena();
      for (let n = 1; n <= 4; n++) A.join(ID(n));
      A.step(3000);
      const T = A.clock.now();
      A.fight.hooks.damageTank(ID(1), 150, 'test');
      A.fight.hooks.addRecord(attack('m1', T, T + 60000, [{ k: 'strip', x0: 0, x1: 23000 }]));
      A.step(14999);
      eq(A.fight.seatOf(ID(1)).alive, false, 'not back at T+14999');
      eq(sent(A, null, 'respawn').length, 0, 'no respawn frame while it waits');
      A.step(1);
      const s = A.fight.seatOf(ID(1));
      eq([s.alive, s.x, s.side, s.lane], [true, 22740, -1, 1], 'T+15000: its own lane regardless, on its own side');
      eq(lastOf(A, null, 'respawn'), { type: 'wb', op: 'respawn', h: s.h, x: 22740, lane: 1 }, 'never the other side\'s safe lanes');
    }
    // The marker lands while it waits: back at the next 500 ms re-check.
    {
      const A = makeArena();
      A.join(ID(1));
      A.join(ID(2));
      A.step(3000);
      const T = A.clock.now();
      A.fight.hooks.damageTank(ID(1), 150, 'test');
      A.fight.hooks.addRecord(attack('m1', T, T + 12100, [{ k: 'strip', x0: 0, x1: 23000 }]));
      A.step(12499);
      eq(A.fight.seatOf(ID(1)).alive, false, 'T+12499: the marker has gone, but the next re-check is at T+12500');
      A.step(1);
      eq([A.fight.seatOf(ID(1)).alive, A.fight.seatOf(ID(1)).x], [true, 22740], 'T+12500: back in its own lane');
    }
    // A marker is live until its attack lands: at impactAt it is gone.
    {
      const A = makeArena();
      A.join(ID(1));
      A.join(ID(2));
      A.step(3000);
      const T = A.clock.now();
      A.fight.hooks.damageTank(ID(1), 150, 'test');
      A.fight.hooks.addRecord(attack('m1', T, T + 11000, [{ k: 'strip', x0: 0, x1: 23000 }]));
      A.step(10999);
      eq(A.fight.seatOf(ID(1)).alive, false, 'T+10999: waiting');
      A.step(1);
      eq(A.fight.seatOf(ID(1)).alive, true, 'T+11000: the attack lands, its marker is gone, the tank is back');
    }
    // A cancelled attack (R17), or one replaced by a cancelling record with
    // the same id (R8), lays no marker.
    {
      const A = makeArena();
      A.join(ID(1));
      A.join(ID(2));
      A.step(3000);
      const T = A.clock.now();
      A.fight.hooks.damageTank(ID(1), 150, 'test');
      A.fight.hooks.addRecord(attack('m1', T, T + 60000, [{ k: 'strip', x0: 0, x1: 23000 }]));
      A.fight.hooks.addRecord(attack('m1', T, T + 60000, [{ k: 'strip', x0: 0, x1: 23000 }], { cancel: 1 }));
      A.fight.hooks.addRecord(attack('m2', T, T + 60000, [{ k: 'circle', x: 22740, r: 400 }], { cancel: 1 }));
      A.step(10000);
      eq([A.fight.seatOf(ID(1)).alive, A.fight.seatOf(ID(1)).x], [true, 22740], 'back on time in its own lane');
      eq(A.fight.rec.attacks.length, 3, 'every record kept in rec.attacks');
    }
  });

  t.case('idle 180 s removes, results kept', () => {
    const A = makeArena();
    const t0 = A.clock.now();
    A.join(ID(1));                                    // left lane 1
    A.join(ID(2));                                    // right lane 1
    A.join(ID(3));                                    // left lane 2
    const T = A.step(3000);
    A.fire(ID(3), shot('mortar'));
    A.fight.aim(ID(2), 300, T);                       // aiming is not activity
    A.step(180000 - 3000 - 1);
    eq(A.fight.seatOf(ID(1)) !== null, true, 'a player who joined and did nothing is seated at 179,999 ms');
    A.step(1);
    eq([A.fight.seatOf(ID(1)), A.fight.seatOf(ID(2))], [null, null], 'and removed at 180 s (aiming does not count)');
    eq(A.fight.seatOf(ID(3)) !== null, true, 'the player who fired stays');
    A.step(3000 - 1);
    eq(A.fight.seatOf(ID(3)) !== null, true, 'until 180 s after the shot');
    const h = A.fight.seatOf(ID(3)).h;
    A.step(1);
    eq(A.fight.seatOf(ID(3)), null, 'removed 180 s after its last shot');
    eq(A.to(ID(3)).slice(-2), [{ type: 'wb', op: 'idle' }, { type: 'wb', op: 'left', h, why: 'idle' }], 'told idle, then left with why');
    eq(lastOf(A, null, 'left'), { type: 'wb', op: 'left', h }, 'the arena is told without the why');
    const was = A.fight.left.find((e) => e.id === ID(3));
    ok(was, 'the left list holds the player');
    if (was) {
      eq([was.h, was.side, was.lane, was.totals.shots, was.totals.firstShotAt, was.totals.joinedAt], [h, -1, 2, 1, T, t0], 'with their handle, lane and totals');
      eq(was.totals.secondsIn, 183, 'seconds seated');
    }
    eq(A.fight.left.map((e) => e.id).sort(), [ID(1), ID(2), ID(3)].sort(), 'everyone who left');
    eq(A.fight.counts(A.clock.now()), { seated: 0, active: 0 }, 'nobody seated');
    // Coming back: their own lane while it is free (a new player would get
    // lane 1, nearest the boss), the same handle, the numbers, the specials
    // as they were and the reload.
    A.step(10000);
    eq(A.join(ID(3)), { ok: true, h, side: -1, lane: 2 }, 'back with the same handle, side and lane');
    const s = A.fight.seatOf(ID(3));
    eq([s.totals.shots, s.totals.joinedAt, s.ammo.mortar, s.lastFireAt], [1, t0, 1, T], 'numbers, specials and reload carried on');
    eq(A.fight.left.some((e) => e.id === ID(3)), false, 'no longer in the left list');
    eq(A.join(ID(4)), { ok: true, h: A.fight.seatOf(ID(4)).h, side: 1, lane: 1 }, 'a new player gets a lane of their own');
    A.step(5000);
    A.fight.leave(ID(3), A.clock.now(), 'leave');
    eq(A.fight.left.find((e) => e.id === ID(3)).totals.secondsIn, 188, 'seconds seated add up across the visits');
    // A returning player whose lane was taken gets a free one.
    eq(A.join(ID(5)).lane, 1, 'left lane 1 taken');
    eq([A.join(ID(6)).side, A.fight.seatOf(ID(6)).lane], [-1, 2], 'left lane 2, the returning player\'s lane, taken');
    eq(A.join(ID(3)), { ok: true, h, side: 1, lane: 2 }, 'their lane taken: placed as anyone is (the side with fewer), with their handle');
  });

  t.case('drive input resets idle', () => {
    const A = makeArena();
    const t0 = A.clock.now();
    A.join(ID(1));
    A.join(ID(2));
    A.join(ID(3));
    A.step(3000);
    A.step(170000 - 3000);
    A.drive(ID(1), -1);                               // pressed at 170 s
    A.fire(ID(3), shot('cannon', { p: 0 }));          // a refused fire is no activity
    A.step(450);
    A.drive(ID(1), 0);                                // released at 170.45 s
    A.step(200000 - 170450);
    eq(A.fight.seatOf(ID(1)) !== null, true, 'still seated at 200 s');
    eq([A.fight.seatOf(ID(2)), A.fight.seatOf(ID(3))], [null, null], 'the others idled out at 180 s');
    A.step(170450 + 180000 - 200000 - 1);
    eq(A.fight.seatOf(ID(1)) !== null, true, 'seated 180 s after the release, less 1 ms');
    A.step(1);
    eq(A.fight.seatOf(ID(1)), null, 'removed 180 s after its last drive input');
    eq(A.clock.now() - t0, 350450, 'at 350.45 s');
  });

  t.case('disconnect 60 s keeps the seat, then goes', () => {
    const A = makeArena();
    for (let n = 1; n <= 3; n++) A.join(ID(n));
    A.step(3000);
    A.fire(ID(1), CANNON);
    A.fire(ID(2), CANNON);
    eq(A.fight.counts(A.clock.now()), { seated: 3, active: 2 }, 'two of three fired');
    const T = A.clock.now();
    A.drive(ID(1), -1);
    A.fight.disconnect(ID(1), T);
    eq(A.fight.counts(T), { seated: 3, active: 1 }, 'a disconnected seat is seated but not active');
    A.step(450);
    eq(A.fight.seatOf(ID(1)).x, 22740, 'a disconnected tank stops');
    A.step(59000 - 450);
    eq(A.fight.reconnect(ID(1), A.clock.now()), true, 'back at T+59000: the seat was kept');
    eq(A.fight.seatOf(ID(1)).connected, true, 'connected again');
    const T2 = A.step(1000);
    A.fight.disconnect(ID(1), T2);
    eq(A.join(ID(4)), { ok: true, h: A.fight.seatOf(ID(4)).h, side: 1, lane: 2 }, 'a held seat keeps its lane and side');
    A.fight.hooks.damageTank(ID(1), 150, 'test');
    A.step(10000);
    eq(A.fight.seatOf(ID(1)).alive, true, 'a held tank can be destroyed and respawns');
    A.step(59999 - 10000);
    eq(A.fight.seatOf(ID(1)) !== null, true, 'seated at T2+59999');
    const h = A.fight.seatOf(ID(1)).h;
    A.step(2);
    eq(A.fight.seatOf(ID(1)), null, 'gone at T2+60001');
    eq(lastOf(A, ID(1), 'left'), { type: 'wb', op: 'left', h, why: 'gone' }, 'left why gone');
    eq(A.fight.reconnect(ID(1), A.clock.now()), false, 'too late to reconnect');
    eq(A.fight.left.some((e) => e.id === ID(1)), true, 'results kept');
    // The boundary: the hold ends at exactly 60,000 ms.
    const B = makeArena();
    B.join(ID(1));
    const D = B.step(3000);
    B.fight.disconnect(ID(1), D);
    B.step(59999);
    eq(B.fight.seatOf(ID(1)) !== null, true, 'held through 59,999 ms');
    B.step(1);
    eq(B.fight.seatOf(ID(1)), null, 'gone at 60,000 ms');
  });

  t.case('cap 50, side 25', () => {
    const A = makeArena({ level: levelOf('citadel') });
    const seen = new Set();
    let oks = 0, badHandle = 0;
    for (let n = 1; n <= 50; n++) {
      const r = A.join(ID(n));
      if (r.ok) oks++;
      if (!(typeof r.h === 'string' && r.h.length === 2 && [...r.h].every((c) => ABC.includes(c))) || seen.has(r.h)) badHandle++;
      seen.add(r.h);
    }
    eq(oks, 50, '50 joins taken');
    eq(badHandle, 0, 'each with its own two-character handle');
    eq(A.join(ID(51)), { ok: false, why: 'full' }, 'the 51st: full');
    const seats = A.fight.seats();
    for (const side of [-1, 1]) {
      const lanes = seats.filter((s) => s.side === side).map((s) => s.lane).sort((p, q) => p - q);
      eq(lanes, Array.from({ length: 25 }, (_, i) => i + 1), `side ${side}: 25 seats, lanes 1-25`);
      ok(seats.filter((s) => s.side === side).every((s) => s.x === laneX('citadel', side, s.lane)), `side ${side}: every tank at its lane`);
    }
    eq(A.fight.counts(A.clock.now()), { seated: 50, active: 0 }, '50 seated, none active');
    const joins = sent(A, null, 'join');
    eq(joins.length, 50, 'the arena told of each join');
    eq(joins[2].p, [seats[2].h, 'Tank 03', 'olive', -1, 2, 22020, 1, null], 'join p: handle, name, skin, side, lane, x, facing, squad');
    eq(joins.filter((f, i) => !(f.p.length === 8 && f.p.every((v, k) => v === [seats[i].h, seats[i].name, seats[i].skin, seats[i].side, seats[i].lane, seats[i].x, seats[i].facing, seats[i].sq][k]))).length, 0,
      'every join frame tells its seat as it stands');
    A.fight.leave(ID(7), A.clock.now(), 'leave');
    eq(A.join(ID(51)).ok, true, 'a seat that frees is taken');
    eq(A.join(ID(52)).why, 'full', 'and the arena is full again');
    // A squad stands together: on its side while that side has a free lane,
    // even the fuller side, and beside its members rather than nearest the
    // boss. Strangers see a number, never the squad key.
    const B = makeArena();
    for (let n = 1; n <= 8; n++) B.join(ID(n));        // left 1-4, right 1-4
    eq(B.join(ID(9), { squad: 'SQ7K' }), { ok: true, h: B.fight.seatOf(ID(9)).h, side: -1, lane: 5 }, 'the squad\'s first member: left lane 5');
    B.fight.leave(ID(1), B.clock.now(), 'leave');       // left lane 1, nearest the boss, frees
    eq(B.join(ID(10), { squad: 'SQ7K' }), { ok: true, h: B.fight.seatOf(ID(10)).h, side: -1, lane: 6 }, 'a squad mate stands beside the squad, not in lane 1');
    eq(B.join(ID(11), { squad: 'SQ7K' }), { ok: true, h: B.fight.seatOf(ID(11)).h, side: -1, lane: 7 }, 'the next on the squad\'s side though it holds more, beside them');
    eq(B.join(ID(12)), { ok: true, h: B.fight.seatOf(ID(12)).h, side: 1, lane: 5 }, 'a stranger goes to the side with fewer');
    eq(B.join(ID(13), { squad: 'ZZ01' }).ok, true, 'a second squad');
    eq(sent(B, null, 'join').map((f) => f.p[7]), [null, null, null, null, null, null, null, null, 1, 1, 1, null, 2], 'squads are numbered in order of arrival');
    const wire = JSON.stringify(B.frames.map((e) => e.frame));
    eq(wire.includes('SQ7K'), false, 'no frame carries a squad key');
    eq(wire.includes('00000000-0000-4000-8000'), false, 'nor an identity');
    eq(B.join(ID(14), { skin: 'hotpink' }) && B.fight.seatOf(ID(14)).skin, 'olive', 'an unknown skin becomes olive');
    eq(B.join(ID(15), { skin: 'gold' }) && B.fight.seatOf(ID(15)).skin, 'gold', 'a known skin is kept');
  });
}
