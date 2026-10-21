// wb_fight section: lanes, sides and squad blocks (Plan S task S4; spec 5.4,
// 5.5, 5.6; the plan's R7 and R12).
//
// server/worldboss/lanes.js decides where a tank stands when it joins or
// respawns: which side, which of that side's 25 lanes, where a squad stands
// together, and whether a lane is safe to put a tank in right now. The fight
// (S5) and the event (S14) only ask it; so these cases hold it to spec 5.5's
// placement rules one by one, with the lanes' real positions from
// public/wb/arena-ground.js and the markers in the plan's R7 shapes.
//
// The case labels and their count (8) are the plan's; later tasks' running
// totals count on them, so the checks for the edges of each rule sit inside
// the case the rule belongs to rather than in cases of their own.
import { pickSide, pickLanes, laneSafe } from '../../server/worldboss/lanes.js';
import { laneX } from '../../public/wb/arena-ground.js';
import { BOSS_X, LANES, SIDE_CAP } from '../../public/wb/wb-const.js';

const ARENA_IDS = ['lunar', 'geode', 'skyline', 'citadel', 'eclipse'];
const SIDES = [-1, 1];
const ALL_SAFE = () => true;
const range = (a, b) => { const out = []; for (let n = a; n <= b; n++) out.push(n); return out; };
const lanes = (...ns) => new Set(ns);
const threw = (fn, type) => { try { fn(); } catch (e) { return e instanceof type; } return false; };

export async function run(t) {
  const { ok, eq } = t;

  // A safe-lane callback built on laneSafe, the way the fight passes one.
  const safeWith = (arena, field) => (side, n) => laneSafe({ arena, side, n, markers: [], minions: [], tanks: [], ...field });

  t.case('first player: left lane 1', () => {
    eq(pickSide({ seated: [0, 0], held: [0, 0], squadSide: null }), -1, 'an empty arena seats on the left');
    eq(pickSide({ seated: [0, 0], held: [0, 0] }), -1, 'no squad side given is the same as null');
    for (const arena of ARENA_IDS) {
      for (const side of SIDES) {
        eq(pickLanes({ arena, side, taken: new Set(), count: 1, safe: ALL_SAFE }), [1], `${arena} side ${side}: the first tank takes lane 1`);
      }
    }
  });

  t.case('fewer side, held seats counted', () => {
    eq(pickSide({ seated: [3, 4], held: [2, 0], squadSide: null }), 1, 'left 3 seated + 2 held is more than right 4');
    eq(pickSide({ seated: [4, 3], held: [0, 2], squadSide: null }), -1, 'the mirror: right 3 seated + 2 held is more than left 4');
    eq(pickSide({ seated: [3, 4], held: [0, 0], squadSide: null }), -1, 'with nothing held, the side with fewer seated');
    eq(pickSide({ seated: [4, 4], held: [1, 1], squadSide: null }), -1, 'a tie goes left');
    eq(pickSide({ seated: [10, 3], held: [2, 0], squadSide: -1 }), -1, 'a squad keeps its side while it has a free lane, even the fuller side');
    eq(pickSide({ seated: [3, 10], held: [0, 2], squadSide: 1 }), 1, 'the same on the right');
    eq(pickSide({ seated: [24, 0], held: [0, 0], squadSide: -1 }), -1, '24 seated leaves one free lane for the squad');
    eq(pickSide({ seated: [23, 0], held: [2, 0], squadSide: -1 }), 1, 'held seats count toward the squad side\'s 25: 23 + 2 is full');
    // A wrong call fails loudly here rather than seating a tank on a side no
    // lane belongs to.
    ok(threw(() => pickSide({ seated: [0, 0], held: [0, 0], squadSide: 0 }), RangeError), 'squadSide 0 is refused');
    ok(threw(() => pickSide({ seated: [0], held: [0, 0] }), RangeError), 'seated must be a pair');
    ok(threw(() => pickSide({ seated: [0, 0] }), TypeError), 'held is required');
    ok(threw(() => pickSide({ seated: [0, -1], held: [0, 0] }), RangeError), 'a negative count is refused');
  });

  t.case('nearest free lane first', () => {
    eq(pickLanes({ arena: 'lunar', side: -1, taken: lanes(1, 2, 4), count: 1, safe: ALL_SAFE }), [3], 'lanes 1, 2 and 4 taken: lane 3');
    eq(pickLanes({ arena: 'citadel', side: 1, taken: lanes(25, 3, 1), count: 1, safe: ALL_SAFE }), [2], 'taken in any order: lane 2');
    const taken = lanes(1, 2, 4);
    pickLanes({ arena: 'lunar', side: -1, taken, count: 1, safe: ALL_SAFE });
    eq([...taken], [1, 2, 4], 'the taken set is not changed');
    // "Nearest the boss" is read as the lowest free lane number, because the
    // lanes are numbered from the boss outward (5.4): every arena, both
    // sides, each lane stands further from the boss's centre than the last.
    for (const arena of ARENA_IDS) {
      for (const side of SIDES) {
        const d = range(1, LANES).map((n) => Math.abs(laneX(arena, side, n) - BOSS_X));
        ok(d.every((v, i) => i === 0 || v > d[i - 1]), `${arena} side ${side}: lane distances from the boss rise with the number (${d.slice(0, 5).join(', ')}, ...)`);
      }
    }
    ok(threw(() => pickLanes({ arena: 'lunar', side: -1, taken: new Set(), count: 1 }), TypeError), 'a call without safe is refused');
    ok(threw(() => pickLanes({ arena: 'lunar', side: -1, taken: new Set(), count: 0, safe: ALL_SAFE }), RangeError), 'count 0 is refused');
    ok(threw(() => pickLanes({ arena: 'lunar', side: -1, taken: new Set(), count: 1.5, safe: ALL_SAFE }), RangeError), 'a fractional count is refused');
    ok(threw(() => pickLanes({ arena: 'moon', side: -1, taken: new Set(), count: 1, safe: ALL_SAFE }), RangeError), 'an unknown arena is refused');
    ok(threw(() => pickLanes({ arena: 'lunar', side: 0, taken: new Set(), count: 1, safe: ALL_SAFE }), RangeError), 'side 0 is refused');
  });

  t.case('side never past 25', () => {
    for (const arena of ARENA_IDS) {
      for (const side of SIDES) {
        eq(pickLanes({ arena, side, taken: new Set(range(1, 25)), count: 1, safe: ALL_SAFE }), null, `${arena} side ${side}: lanes 1-25 taken -> null`);
      }
    }
    eq(pickLanes({ arena: 'lunar', side: -1, taken: new Set(range(1, 24)), count: 1, safe: ALL_SAFE }), [25], 'lanes 1-24 taken: lane 25');
    eq(pickLanes({ arena: 'lunar', side: -1, taken: new Set(range(1, 24)), count: 2, safe: ALL_SAFE }), null, 'two wanted, one free: null');
    eq(pickSide({ seated: [25, 0], held: [0, 0], squadSide: null }), 1, 'a full left sends the next tank right');
    eq(pickSide({ seated: [20, 0], held: [5, 0], squadSide: null }), 1, 'held seats fill a side too');
    // Fifty players join one at a time, each placed by the two calls the
    // fight makes: 25 a side, lanes 1-25 each, and the 51st finds no lane.
    const seats = { [-1]: new Set(), [1]: new Set() };
    for (let i = 0; i < 50; i++) {
      const side = pickSide({ seated: [seats[-1].size, seats[1].size], held: [0, 0], squadSide: null });
      const got = pickLanes({ arena: 'skyline', side, taken: seats[side], count: 1, safe: ALL_SAFE });
      if (!ok(Array.isArray(got) && got.length === 1, `join ${i + 1} gets one lane (got ${JSON.stringify(got)})`)) break;
      seats[side].add(got[0]);
      ok(seats[side].size <= SIDE_CAP, `join ${i + 1}: side ${side} holds ${seats[side].size}`);
    }
    eq([...seats[-1]].sort((a, b) => a - b), range(1, 25), 'left holds lanes 1-25');
    eq([...seats[1]].sort((a, b) => a - b), range(1, 25), 'right holds lanes 1-25');
    const side51 = pickSide({ seated: [25, 25], held: [0, 0], squadSide: null });
    eq(pickLanes({ arena: 'skyline', side: side51, taken: seats[side51], count: 1, safe: ALL_SAFE }), null, 'the 51st join finds no lane');
  });

  t.case('squad block of 3 nearest the boss', () => {
    const pick = (taken, safe = ALL_SAFE, count = 3) => pickLanes({ arena: 'geode', side: -1, taken: new Set(taken), count, safe });
    eq(pick([1, 2]), [3, 4, 5], 'lanes 1 and 2 taken: the block 3-5');
    eq(pick(range(1, 25).filter((n) => n % 2)), [2, 4, 6], 'every odd lane taken: the 3 free lanes nearest each other, nearest the boss');
    eq(pick([]), [1, 2, 3], 'an empty side: the block 1-3');
    eq(pick([4]), [1, 2, 3], 'a taken lane further out does not move the block');
    eq(pick([3]), [4, 5, 6], 'lane 3 taken: 1-2 is too short, so 4-6');
    eq(pick(range(1, 25).filter((n) => ![5, 9, 10, 20].includes(n))), [5, 9, 10], 'free 5, 9, 10, 20: the three spanning fewest lanes');
    eq(pick([], (s, n) => n !== 2), [3, 4, 5], 'lane 2 unsafe: the block moves out past it');
    eq(pick(range(4, 25), (s, n) => n !== 2), [1, 2, 3], 'only 1-3 free and lane 2 unsafe: safety is waived rather than no block');
    eq(pick(range(3, 25)), null, 'two free lanes for a squad of three: null');
    eq(pick([], ALL_SAFE, 2), [1, 2], 'a squad of two: 1-2');
  });

  t.case('late member beside the squad', () => {
    const pick = (near, taken, safe = ALL_SAFE, count = 1) => pickLanes({ arena: 'eclipse', side: 1, taken: new Set(taken), count, near, safe });
    eq(pick([5, 6], range(1, 6)), [7], 'squad in 5-6, lanes 1-6 taken: lane 7 beside it');
    eq(pick([5, 6], range(1, 7)), [8], 'lanes 1-7 taken: no free neighbour, so the free lane nearest the squad');
    eq(pick([5, 6], [5, 6]), [4], 'both neighbours free: the one nearer the boss');
    eq(pick([3], [2, 3, 4]), [1], 'free lanes 1 and 5 equally near the squad: the one nearer the boss');
    eq(pick([5, 6], []), [4], 'a squad lane missing from taken is still never given out');
    const taken = new Set([1]);
    pickLanes({ arena: 'eclipse', side: 1, taken, count: 1, near: [5, 6], safe: ALL_SAFE });
    eq([...taken], [1], 'and the taken set is not changed by it');
    eq(pick([5, 6], [5, 6], (s, n) => n !== 4), [7], 'the neighbour nearer the boss unsafe: the other neighbour');
    eq(pick([5, 6], range(1, 6), ALL_SAFE, 2), [7, 8], 'two late members: 7, then 8 beside 7');
    eq(pick([5, 6], range(1, 25)), null, 'the squad side full: null');
    ok(threw(() => pick([0], []), RangeError), 'a squad lane outside 1-25 is refused');
  });

  t.case('squad side full -> other side nearest the boss', () => {
    const side = pickSide({ seated: [25, 0], held: [0, 0], squadSide: -1 });
    eq(side, 1, 'the squad\'s left side is full: right');
    eq(pickLanes({ arena: 'lunar', side, taken: new Set(), count: 1, safe: ALL_SAFE }), [1], 'and lane 1 there, nearest the boss');
    eq(pickLanes({ arena: 'lunar', side, taken: lanes(1), count: 1, safe: ALL_SAFE }), [2], 'or the next free one');
    eq(pickSide({ seated: [0, 25], held: [0, 0], squadSide: 1 }), -1, 'the mirror: a full right sends the member left');
    eq(pickSide({ seated: [20, 3], held: [5, 0], squadSide: -1 }), 1, 'a side filled by held seats is full for the squad too');
  });

  t.case('unsafe lane passed over for now', () => {
    const L1 = laneX('lunar', -1, 1);
    const circle = (x, r = 450) => ({ k: 'circle', x, r });
    const lunarLeft = (field) => ({ arena: 'lunar', side: -1, ...field });

    // A marker circle over lane 1: lane 2 is taken instead.
    const overL1 = { markers: [circle(L1)] };
    eq(laneSafe({ ...lunarLeft(overL1), n: 1, minions: [], tanks: [] }), false, 'lane 1 under the circle is unsafe');
    eq(laneSafe({ ...lunarLeft(overL1), n: 2, minions: [], tanks: [] }), true, 'lane 2 beside it is safe');
    eq(pickLanes(lunarLeft({ taken: new Set(), count: 1, safe: safeWith('lunar', overL1) })), [2], 'marker over lane 1 -> lane 2');
    eq(laneSafe({ ...lunarLeft({ markers: [circle(L1 - 450)] }), n: 1, minions: [], tanks: [] }), false, 'a circle whose edge is exactly on the lane covers it');
    eq(laneSafe({ ...lunarLeft({ markers: [circle(L1 - 451)] }), n: 1, minions: [], tanks: [] }), true, 'one unit further it does not');

    // Every R7 shape's ground footprint.
    const at = (m, n = 1) => laneSafe({ ...lunarLeft({ markers: [m] }), n, minions: [], tanks: [] });
    eq(at({ k: 'strip', x0: L1 + 500, x1: L1 }), false, 'a strip covers its ends, given in either order');
    eq(at({ k: 'strip', x0: L1 + 500, x1: L1 + 1 }), true, 'a strip ending one unit short does not');
    eq(at({ k: 'line', x0: L1 - 1000, y0: 0, x1: L1 - 300, y1: 3000, w: 600 }), false, 'a beam path covers half its width past its end');
    eq(at({ k: 'line', x0: L1 - 1000, y0: 0, x1: L1 - 301, y1: 3000, w: 600 }), true, 'one unit further it does not');
    eq(at({ k: 'beam', x: L1 + 300, w: 600 }), false, 'a vertical beam covers half its width either side');
    eq(at({ k: 'beam', x: L1 + 301, w: 600 }), true, 'one unit further it does not');
    // A marker this file cannot read holds tanks back rather than seating
    // one under an attack nobody can see the edges of.
    eq(at({ k: 'blob', x: 0 }, 25), false, 'an unknown marker kind counts as covering every lane');
    eq(at({ k: 'circle', x: L1 }, 25), false, 'a circle with no radius counts as covering every lane');

    // A minion within 1,200 of the lane.
    const minionAt = (x, n = 1) => laneSafe({ ...lunarLeft({ minions: [{ x }] }), n, markers: [], tanks: [] });
    eq(minionAt(L1 + 1100), false, 'minion at laneX + 1100 -> passed over');
    eq(pickLanes(lunarLeft({ taken: new Set(), count: 1, safe: safeWith('lunar', { minions: [{ x: L1 + 1100 }] }) })), [2], 'and lane 2 is taken instead');
    eq(minionAt(L1 + 1200), false, 'exactly 1,200 away is within 1,200');
    eq(minionAt(L1 + 1201), true, '1,201 away is not');

    // A tank parked within 746 (a hull's width) of the lane. Right lane 1,
    // where +700 and +800 run outward along the band.
    const R1 = laneX('lunar', 1, 1);
    const tankAt = (x, n = 1, extra = {}) => laneSafe({ arena: 'lunar', side: 1, n, markers: [], minions: [], tanks: [{ h: 'AB', x, lane: 9, ...extra }] });
    eq(tankAt(R1 + 700), false, 'tank parked at laneX + 700 -> passed over');
    eq(tankAt(R1 + 800), true, 'tank parked at laneX + 800 -> not');
    eq(tankAt(R1 + 746), false, 'exactly 746 away is within 746');
    eq(tankAt(R1 + 747), true, '747 away is not');
    eq(pickLanes({ arena: 'lunar', side: 1, taken: lanes(9), count: 1, safe: safeWith('lunar', { tanks: [{ h: 'AB', x: R1 + 700, lane: 9 }] }) }), [3],
      'a tank parked between lanes 1 and 2 passes both over: lane 3');
    // A tank standing on its own lane did not drive there, so it holds no
    // other lane back: on the Sky Citadel lanes 1 and 2 stand only 600 apart
    // (pre-flight ruling RL-1), and lane 2 stays a lane while lane 1's tank
    // is at home. Moved one unit, it has driven, and lane 2 is passed over.
    const C1 = laneX('citadel', -1, 1);
    const citadelL2 = (x) => laneSafe({ arena: 'citadel', side: -1, n: 2, markers: [], minions: [], tanks: [{ h: 'CD', x, lane: 1 }] });
    eq(citadelL2(C1), true, 'Sky Citadel: lane 1\'s tank at home leaves lane 2 safe');
    eq(citadelL2(C1 - 1), false, 'one unit off its lane it has driven there: lane 2 unsafe');
    eq(pickLanes({ arena: 'citadel', side: -1, taken: lanes(1), count: 1, safe: (s, n) => laneSafe({ arena: 'citadel', side: s, n, markers: [], minions: [], tanks: [{ h: 'CD', x: C1, lane: 1 }] }) }), [2],
      'so the second tank on the Citadel takes lane 2');
    eq(laneSafe({ arena: 'citadel', side: -1, n: 2, markers: [], minions: [], tanks: [{ h: 'CD', x: C1 }] }), false,
      'a tank whose own lane is not given counts wherever it stands, its lane\'s spot included');

    // Chain Lightning's marker is the first tank it strikes; the bolt then
    // jumps to every tank within 800 of a struck tank. A lane within 800 of
    // a struck tank is under it, though no hull is within 746.
    const R4 = laneX('lunar', 1, 4);
    const chain = (h, tanks, n = 4) => laneSafe({ arena: 'lunar', side: 1, n, markers: h === undefined ? [{ k: 'chain' }] : [{ k: 'chain', h }], minions: [], tanks });
    const first = { h: 'EF', x: R4 - 780, lane: 3 };
    eq(chain('ZZ', [first]), true, 'a tank 780 from lane 4 holds no lane back by itself');
    eq(chain('EF', [first]), false, 'the same tank struck by Chain Lightning: lane 4 is within the bolt\'s 800');
    eq(chain('EF', [{ ...first, x: R4 - 801 }]), true, 'struck, 801 away: lane 4 is out of its reach');
    const R6 = laneX('lunar', 1, 6);
    const hop = [{ h: 'GH', x: R6 - 1580, lane: 4 }, { h: 'JK', x: R6 - 790, lane: 5 }];
    eq(chain('GH', hop, 6), false, 'the bolt jumps on through a second tank to reach lane 6');
    eq(chain('JK', [hop[1]], 6), false, 'the second tank alone, struck, reaches lane 6');
    eq(chain('GH', [hop[0]], 6), true, 'without the second tank the bolt stops short of lane 6');
    eq(chain(undefined, [first]), false, 'a chain marker with no tank counts as covering every lane');

    // No safe lane at all: safety is waived and the nearest free lane is
    // given, so a join is never refused for a marker; the answer is not safe,
    // which is how the respawn (R12) knows to wait and try again.
    const everywhere = { markers: [{ k: 'strip', x0: 0, x1: 24000 }] };
    const waived = pickLanes(lunarLeft({ taken: lanes(1), count: 1, safe: safeWith('lunar', everywhere) }));
    eq(waived, [2], 'every free lane under a marker: the nearest free lane all the same');
    eq(waived && laneSafe({ ...lunarLeft(everywhere), n: waived[0], minions: [], tanks: [] }), false, 'and laneSafe says it is not safe');

    ok(threw(() => laneSafe({ arena: 'lunar', side: -1, n: 1, markers: null, minions: [], tanks: [] }), TypeError), 'markers must be a list');
    ok(threw(() => laneSafe({ arena: 'lunar', side: -1, n: 26, markers: [], minions: [], tanks: [] }), RangeError), 'lane 26 is refused');
  });
}
