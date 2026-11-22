// The World Boss tuning harness's fight (Plan S task S24; spec 4.4, 4.5).
//
// runFight plays one arena's whole fight on the server's own code: the fight
// (server/worldboss/fight.js), its boss AI and minions, the computer tanks
// (bots.js createBot, the Developer's test crowd), the real boss script and
// its hit volumes, on a virtual clock and from one seed. Nothing here reads a
// clock or draws an unseeded number, so a seed gives the same fight every
// time, inline or in a worker thread, and sim.mjs can spread thousands of
// fights over the Mac's cores and still repeat any one of them.
//
// runFight({ level, n, profile, seed, invulnerable, megaAtMin, crowd, hold, tuning })
//   level    1-5 (the boss, and so its arena);
//   n        the crowd: how many computer tanks fight;
//   profile  'skilled', 'typical', 'poor' (bots.js PROFILES) or 'mixed', the
//            spec's mixed crowd: 60% typical, 25% poor, 15% skilled, the
//            counts rounded and the rest skilled, handed out by the seed;
//   seed     a safe whole number; the fight's and every bot's draws come
//            from it;
//   invulnerable  the danger pass (4.5 step 1): the boss cannot be hurt for
//            the whole 10:00, so it keeps phase 1. Its health per player H
//            is set so high that no crowd's damage moves the bar, and the
//            crowd is left to work as it does in a real fight: n_scale, which
//            the danger factor d is read at (ruling C10-N36), and the size
//            follow the players, and without the hold a crowd of 15 or more
//            merges at about 0:03 and is measured against the mega form, as
//            gate 5's live cells are. (The fight's suite hook hooks.setMax
//            would hold the crowd, and every crowd would be read at d's
//            first node.);
//   megaAtMin  gate 7's held part (ruling C10-N35): the merge is held and
//            forced at this minute of the clock (1-7), at that exact moment;
//   crowd    null (everyone sits down as the arena opens), 'grow' (gate 8:
//            one at the opening, then the rest one by one, evenly, until 20
//            are in at 5:00 of the clock), 'shrink' (gate 9: 15 of the 20
//            leave at 4:00) or 'leaveReturn' (gate 10: 10 of the 20 leave at
//            3:00 and come back at 5:00); who goes is drawn from the seed;
//   hold     the merge is held (createFight's mergeHold): gates 1 and 2,
//            whose crowds of 15 or more would otherwise merge at 0:03;
//   tuning   the tuning being tried, server/worldboss/tuning.json's shape.
// -> { win, ttkMs, deathsPerPlayer, creditByLaneGroup, creditHalfStayers,
//      halfStayers, mega, mergeAtMs, k, hpLeft, shots }
//   win      the boss was defeated;
//   ttkMs    the clock's time at the end (the entrance and the merge's pause
//            not counted): the time to kill on a win, 600,000 on an escape;
//   deathsPerPlayer  each tank's deaths, in the order they sat down;
//   creditByLaneGroup  {'1-4', '5-12', '13-25'}: for the tanks in the fight
//            for at least half of its length (gate 6), how many were in each
//            group of lanes (n) and how many of them reached 1% (credit);
//   creditHalfStayers  of all those tanks, the share that reached 1% (null
//            when there were none); halfStayers is the same as {n, credit};
//   mega     the boss merged; mergeAtMs the clock's time when it began, and k
//            its time factor (4.3), both null without a merge;
//   hpLeft   the boss's bar at the end, as a fraction of its maximum (0 on
//            a win): how far an escape got, for the passes' corrections;
//   shots    every shell fired, for the benchmark's cost per shot.
// Kill credit is spec 4.6's own (score.js killCredit): a share of 1% or more
// of a boss that was defeated, so nobody earns it in an escape.
//
// As a worker thread (sim.mjs's pool) it takes {id, task} messages and
// answers {id, out} or {id, err}, one fight at a time.
import { parentPort, isMainThread } from 'node:worker_threads';
import { createFight } from '../../server/worldboss/fight.js';
import { createBot } from '../../server/worldboss/bots.js';
import { makeRng } from '../../server/worldboss/rng.js';
import * as SCRIPT from '../../public/wb/boss-script.js';
import { HIT } from '../../public/wb/hit-volumes.js';
import { BOSSES, CLOCK_MS, DRIVE_TICK_MS, ENTRANCE_MS, MERGE_MS } from '../../public/wb/wb-const.js';

// The lane groups gate 6 is reported by (4.4): the lanes are numbered
// outward from the boss, 1 nearest.
export const LANE_GROUPS = [['1-4', 1, 4], ['5-12', 5, 12], ['13-25', 13, 25]];
// The crowds that change (gates 8-10), at the clock's times the spec names.
const GROW_TO = 20, GROW_BY_MS = 300000;
const SHRINK_N = 20, SHRINK_LEAVE = 15, SHRINK_AT_MS = 240000;
const LR_N = 20, LR_LEAVE = 10, LR_OUT_MS = 180000, LR_BACK_MS = 300000;
// Far past any fight's end: the entrance, the 10:00, a merge's pause and a
// minute's margin. A fight still going then is a fault in this harness.
const LAST_MS = ENTRANCE_MS + CLOCK_MS + MERGE_MS + 60000;
// The invulnerable boss's health per player: fifty players deal a few
// hundred thousand in ten minutes, so the bar stays at 100% to many decimal
// places and never leaves phase 1, at every crowd and through a merge.
const UNHURT_H = 1e12;
const RACK = ['mortar', 'cluster', 'napalm'];

const bossOf = (level) => Object.keys(BOSSES).find((b) => BOSSES[b].level === level);
const ID = (k) => `sim:${k}`;

// The mixed crowd's profiles (4.4), one per tank, in a seeded order.
function profilesFor(profile, n, rng) {
  if (profile !== 'mixed') return Array.from({ length: n }, () => profile);
  const typical = Math.round(n * 0.6), poor = Math.round(n * 0.25);
  const list = [];
  for (let k = 0; k < n; k++) list.push(k < typical ? 'typical' : k < typical + poor ? 'poor' : 'skilled');
  return shuffle(list, rng);
}
function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function check(o) {
  const { level, n, profile, seed, megaAtMin, crowd, tuning } = o;
  if (!bossOf(level)) throw new RangeError(`runFight: level is 1-5, not ${String(level)}`);
  if (!(Number.isInteger(n) && n >= 1 && n <= 50)) throw new RangeError(`runFight: n is 1-50, not ${String(n)}`);
  if (!['skilled', 'typical', 'poor', 'mixed'].includes(profile)) throw new RangeError(`runFight: profile is skilled, typical, poor or mixed, not ${String(profile)}`);
  if (!Number.isSafeInteger(seed)) throw new RangeError(`runFight: seed is a safe whole number, not ${String(seed)}`);
  if (megaAtMin != null && !(Number.isFinite(megaAtMin) && megaAtMin >= 1 && megaAtMin <= 7)) throw new RangeError(`runFight: megaAtMin is a minute of 1-7, not ${String(megaAtMin)}`);
  if (crowd != null && !['grow', 'shrink', 'leaveReturn'].includes(crowd)) throw new RangeError(`runFight: crowd is grow, shrink or leaveReturn, not ${String(crowd)}`);
  const want = crowd === 'grow' ? GROW_TO : crowd === 'shrink' ? SHRINK_N : crowd === 'leaveReturn' ? LR_N : n;
  if (n !== want) throw new RangeError(`runFight: the ${crowd} crowd is ${want} players, not ${n}`);
  if (!tuning || typeof tuning !== 'object') throw new TypeError('runFight: tuning is server/worldboss/tuning.json\'s shape');
}

export function runFight(o) {
  check(o);
  const { level, n, profile, seed, invulnerable = false, megaAtMin = null, crowd = null, hold = false, tuning } = o;
  const boss = bossOf(level);
  const rng = makeRng(seed);
  // Every draw has its own stream, so a change to one (who leaves, say)
  // moves none of the others.
  const fightSeed = rng.fork('fight').int(2 ** 31);
  const R = { bots: rng.fork('bots'), mix: rng.fork('mix'), crowd: rng.fork('crowd') };
  const fight = createFight({
    level, idx: 1, seed: fightSeed, openAt: 0, script: SCRIPT, volumes: HIT, out: () => {},
    tuning: invulnerable ? { ...tuning, H: tuning.H.map((h, i) => (i === level - 1 ? UNHURT_H : h)) } : tuning,
    test: false, ev: null, from: null, mergeHold: !!hold || megaAtMin != null,
  });
  const profiles = profilesFor(profile, n, R.mix);
  const lanes = new Map();
  const tanks = profiles.map((p, k) => ({ id: ID(k + 1), profile: p, bot: null, seated: false }));
  const sit = (tank, now) => {
    const r = fight.join({ id: tank.id, name: `CPU ${tank.id.slice(4)}`, squad: null, rack: RACK, skin: 'olive', bot: true }, now);
    if (!r.ok) throw new Error(`runFight: ${tank.id} could not sit down (${r.why})`);
    if (!lanes.has(tank.id)) lanes.set(tank.id, r.lane);
    if (!tank.bot) tank.bot = createBot({ id: tank.id, profile: tank.profile, rng: R.bots.fork(tank.id), fight, script: SCRIPT, boss });
    tank.seated = true;
  };
  const stand = (tank, now) => {
    fight.leave(tank.id, now, 'leave');
    tank.seated = false;
  };

  // When the crowd changes, as clock times (the entrance and any pause not
  // counted), each with the tanks it moves.
  const plan = [];
  if (crowd === 'grow') {
    sit(tanks[0], 0);
    for (let k = 1; k < n; k++) plan.push({ at: Math.round((k * GROW_BY_MS) / (n - 1)), go: 'sit', who: [tanks[k]] });
  } else {
    for (const tk of tanks) sit(tk, 0);
    if (crowd === 'shrink') plan.push({ at: SHRINK_AT_MS, go: 'stand', who: shuffle(tanks, R.crowd).slice(0, SHRINK_LEAVE) });
    if (crowd === 'leaveReturn') {
      const away = shuffle(tanks, R.crowd).slice(0, LR_LEAVE);
      plan.push({ at: LR_OUT_MS, go: 'stand', who: away }, { at: LR_BACK_MS, go: 'sit', who: away });
    }
  }
  // The merge forced at its minute, at that very moment of the clock: before
  // any merge the clock runs from the start without a pause.
  const forceAt = megaAtMin == null ? null : fight.startAt + Math.round(megaAtMin * 60000);

  let now = 0;
  let forced = false;
  while (fight.state !== 'ending' && fight.state !== 'closed') {
    now += DRIVE_TICK_MS;
    if (now > LAST_MS) throw new Error(`runFight: the fight (level ${level}, n ${n}, seed ${seed}) did not end by ${LAST_MS} ms`);
    if (forceAt !== null && !forced && now >= forceAt) {
      forced = true;
      fight.forceMerge(forceAt);
    }
    // The clock's time now; a crowd change due by it happens before the bots
    // act on this beat.
    const el = CLOCK_MS - fight.clockLeft(now);
    while (plan.length && el >= plan[0].at && fight.state === 'fighting') {
      const ev = plan.shift();
      for (const tk of ev.who) (ev.go === 'sit' ? sit : stand)(tk, now);
    }
    let stepped = false;
    for (const tk of tanks) if (tk.seated) { tk.bot.step(now); stepped = true; }
    if (!stepped) fight.step(now);
  }

  const end = fight.rec.end;
  const win = end.kind === 'defeat';
  const ttkMs = CLOCK_MS - fight.clockLeft(end.at);
  const results = fight.results();
  const byId = new Map(results.map((p) => [p.id, p]));
  // Gate 6's "in the fight for at least half of its length": the fight from
  // the start to the end (the merge's pause included, as it is in a seat's
  // time); the entrance a tank sat through is not time in the fight.
  const length = end.at - fight.startAt;
  const groups = Object.fromEntries(LANE_GROUPS.map(([g]) => [g, { n: 0, credit: 0 }]));
  const half = { n: 0, credit: 0 };
  const deaths = [];
  for (const tk of tanks) {
    const p = byId.get(tk.id);
    if (!p) continue;
    deaths.push(p.totals.deaths);
    const inFight = p.totals.secondsIn * 1000 - Math.max(0, fight.startAt - p.totals.joinedAt);
    if (inFight * 2 < length) continue;
    const lane = lanes.get(tk.id);
    const g = LANE_GROUPS.find(([, lo, hi]) => lane >= lo && lane <= hi)[0];
    groups[g].n++;
    half.n++;
    if (p.credit) { groups[g].credit++; half.credit++; }
  }
  const merge = fight.merge;
  const begun = merge && merge.at !== null;
  return {
    win, ttkMs, deathsPerPlayer: deaths, creditByLaneGroup: groups,
    creditHalfStayers: half.n ? half.credit / half.n : null, halfStayers: half,
    mega: fight.mega,
    mergeAtMs: begun ? CLOCK_MS - fight.clockLeft(merge.at) : null,
    k: begun ? merge.k : null,
    hpLeft: fight.boss.hp / fight.boss.max,
    shots: fight.seats().concat(fight.left).reduce((a, s) => a + s.totals.shots, 0),
  };
}

if (!isMainThread && parentPort) {
  parentPort.on('message', ({ id, task }) => {
    try { parentPort.postMessage({ id, out: runFight(task) }); }
    catch (e) { parentPort.postMessage({ id, err: String((e && e.stack) || e) }); }
  });
}
