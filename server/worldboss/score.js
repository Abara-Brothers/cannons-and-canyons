// World Boss scoring: splash on the boss, bar parts, shares, kill credit,
// rank and volleys (Plan S task S7; spec 4.1, 4.6, 4.7), and what a fight
// leaves behind it: the achievements it earned, its results rows and the
// record they are folded into (task S11; spec 2.13, 2.14, 7.2-7.4).
//
// Everything here is a plain function of what it is given, like the rest of
// the fight code: no clock, no random draw, no state but the volley tracker's
// own, which belongs to one arena. The fight (fight.js) calls these when a
// projectile arrives and when its fire bites; the card, the results rows and
// the tuning harness read the same numbers through the same functions, so a
// share or a rank can never be worked out two ways.
//
//   splashToCircles(x, y, R, dmg, circles)   splash from a blast at (x, y) on
//       the nearest of the boss's circles, R the damage reach (blast.r x 1.56)
//   barPart(dmg, max)        the part of the health bar a hit removed
//   shareOf(parts, xm)       a player's share of the whole fight
//   killCredit(share, defeated)   1% of a defeated boss earns the kill
//   createVolleys()          one arena's volley tracker
//   rankRows(rows)           the card's order
//   shareBp(share), wholeSeconds(s)   a share and a time as the card and the
//       results row both show them
//   heldTheLine({joinedAt, startAt, seatedAtEnd})   the Held the Line rule
//   newAchievements({record, fight, streak})   what one fight earned
//   resultRow({...})         one player's world_boss_results row
//   newRecord(), recordView(record)   a record with nothing in it yet, and
//       the part of one a player is shown
//   foldRecord(record, rows, {eventId, day, playedDays, at, held})   one
//       event folded into a player's record, once
//   mergeRecords(into, from) a guest's record moved into an account's

import { VOLLEY_MUL, VOLLEY_WINDOW_MS, VOLLEY_MIN, CREDIT_SHARE, ACHIEVEMENTS } from '../../public/wb/wb-const.js';

// ---- Splash (4.1) -----------------------------------------------------------------
// The game's own splash rule, the one every mode uses on tanks: full damage
// at the blast, falling off as dmg x (1 - (d / R)^1.5) to nothing at R, where
// d is the distance from the blast to the NEAREST point of the target. The
// boss is its circles (each {x, y, r} in world units), so d is the distance
// to the nearest circle's edge, and 0 for a blast inside a circle. Past R
// there is no damage at all, as in game-core's blastDamage.
//
// A circle of a sinking boss carries clipY, the world y of the line the boss
// is drawn cut at (shot-state.js bossCirclesAt; ruling C10-N13 1.6), and is
// only the part of its disc above that line (y <= clipY): d is the distance to
// the nearest point of that part. The nearest point of the whole disc, when
// it is above the line, is that point; otherwise it is on the line, at the
// blast's x held to the chord the line cuts. A circle with no clipY (null, or
// none at all, as a minion's) is its whole disc.
function toCircle(x, y, c) {
  const dx = x - c.x, dy = y - c.y, l = Math.hypot(dx, dy);
  if (c.clipY == null) return Math.max(0, l - c.r);
  if (!Number.isFinite(c.clipY)) throw new RangeError(`score splashToCircles: a circle's clipY is a number or null, not ${String(c.clipY)}`);
  const qx = l <= c.r ? x : c.x + (c.r * dx) / l, qy = l <= c.r ? y : c.y + (c.r * dy) / l;
  if (qy <= c.clipY) return Math.hypot(x - qx, y - qy);
  const h = Math.sqrt(Math.max(0, c.r * c.r - (c.clipY - c.y) * (c.clipY - c.y)));
  return Math.hypot(x - Math.min(c.x + h, Math.max(c.x - h, x)), y - c.clipY);
}
export function splashToCircles(x, y, R, dmg, circles) {
  if (![x, y, R, dmg].every(Number.isFinite)) throw new RangeError(`score splashToCircles: x, y, R and dmg are numbers, not ${[x, y, R, dmg].map(String).join(', ')}`);
  if (!Array.isArray(circles)) throw new TypeError('score splashToCircles: circles is a list of {x, y, r}');
  if (!(R > 0) || !(dmg > 0) || !circles.length) return 0;
  let d = Infinity;
  for (const c of circles) d = Math.min(d, toCircle(x, y, c));
  if (d > R) return 0;
  return dmg * (1 - Math.pow(d / R, 1.5));
}

// ---- Bar parts and shares (4.6) ------------------------------------------------------
// Shares are counted in parts of the health bar, the thing every player sees:
// a hit's part is its damage over the maximum at that moment. Every change of
// the maximum keeps the bar's percentage, so the parts removed add up to the
// whole bar at a defeat however the boss grew or eased down on the way, and
// the shares of everyone in the arena to 100%. With a merge, the refill gave
// the boss 1 - xm more of a bar to remove (xm the bar left when the merge
// began), so the whole is 2 - xm.
export function barPart(dmg, max) {
  if (!Number.isFinite(dmg) || dmg < 0) throw new RangeError(`score barPart: dmg is a number of 0 or more, not ${String(dmg)}`);
  if (!(Number.isFinite(max) && max > 0)) throw new RangeError(`score barPart: max is a number above 0, not ${String(max)}`);
  return dmg / max;
}

export function shareOf(parts, xm) {
  if (!Number.isFinite(parts) || parts < 0) throw new RangeError(`score shareOf: parts is a number of 0 or more, not ${String(parts)}`);
  if (xm == null) return parts;
  if (!(Number.isFinite(xm) && xm >= 0 && xm <= 1)) throw new RangeError(`score shareOf: xm is the bar left at the merge, 0-1, or null, not ${String(xm)}`);
  return parts / (2 - xm);
}

// ---- Kill credit (4.6, answer 9) -----------------------------------------------------
// The boss defeated and a share of 1% or more. A share is a sum of bar parts
// in floating point, so a player who removed exactly 1% can add up to a hair
// under it (hits of 0.1, 1.3 and 7.6 on a 900 bar, 9 in all, come to
// 0.009999999999999998); a billionth
// of the bar is far below anything a hit can remove (the smallest hit is a
// tenth of a point of health on a bar of thousands), so it absorbs that
// rounding and nothing else.
const SHARE_EPS = 1e-9;
export function killCredit(share, defeated) {
  if (!Number.isFinite(share) || share < 0) throw new RangeError(`score killCredit: share is a number of 0 or more, not ${String(share)}`);
  return defeated === true && share >= CREDIT_SHARE - SHARE_EPS;
}

// ---- Volleys (4.7, answer 42) ----------------------------------------------------------
// One arena's weak-spot hits of the last second, by ARRIVAL time. When a
// weak-spot hit arrives at `at` and the hits in [at - 1 s, at] come from 3 or
// more different players, every one of those hits not already boosted gets
// +25%, and they are a volley. A hit that arrives within 1 s of the open
// volley's last hit joins it, and is boosted too; a later one starts afresh.
// A hit is boosted once, however many volleys it could have been part of, and
// each player counts once per volley.
//
// add({h, at, dmg}) takes one weak-spot direct hit: h its player's handle, at
// its arrival, dmg its damage before the volley (the weak spot's x2 already
// in it). Hits come in arrival order. It answers null when the hit is in no
// volley. Otherwise the hit is in one, and gets its own +25% (the caller's to
// apply, as the hit is the caller's to settle), and the answer is:
//   id       the volley's number in this arena, from 1;
//   bonus    [{h, dmg}]: the earlier hits this one boosted, each with its
//            +25%, in arrival order (empty when the hit joins a volley whose
//            hits are all boosted already);
//   players  every player in the volley, in the order of their first hit;
//   added    the players this hit brought into it, who count it now.
export function createVolleys() {
  let recent = [];             // {h, at, dmg, boosted}: the hits of the last second
  let open = null;             // {id, players: Set, last}: the volley a hit may join
  let count = 0;
  let lastAt = -Infinity;
  const boost = (dmg) => dmg * (VOLLEY_MUL - 1);
  return Object.freeze({
    add({ h, at, dmg } = {}) {
      if (typeof h !== 'string' || !h) throw new TypeError('score volleys.add: h is a player\'s handle');
      if (!Number.isFinite(at)) throw new RangeError(`score volleys.add: at is an arrival time, not ${String(at)}`);
      if (!Number.isFinite(dmg) || dmg < 0) throw new RangeError(`score volleys.add: dmg is a number of 0 or more, not ${String(dmg)}`);
      // The window is by arrival, so hits must come in that order; one that
      // came out of order would be judged against the wrong second.
      if (at < lastAt) throw new RangeError(`score volleys.add: hits come in arrival order (${at} after ${lastAt})`);
      lastAt = at;
      recent = recent.filter((x) => x.at >= at - VOLLEY_WINDOW_MS);
      const hit = { h, at, dmg, boosted: false };
      recent.push(hit);
      if (open && at - open.last <= VOLLEY_WINDOW_MS) {
        hit.boosted = true;
        const added = open.players.has(h) ? [] : [h];
        open.players.add(h);
        open.last = at;
        return { id: open.id, bonus: [], players: [...open.players], added };
      }
      open = null;
      const players = new Set(recent.map((x) => x.h));
      if (players.size < VOLLEY_MIN) return null;
      const bonus = [];
      for (const x of recent) {
        // "Not already boosted" (4.7). A boosted hit belongs to an earlier
        // volley, whose last hit is more than a second back by now, so it is
        // out of this window; the test keeps the rule plain all the same.
        if (x.boosted) continue;
        x.boosted = true;
        if (x !== hit) bonus.push({ h: x.h, dmg: boost(x.dmg) });
      }
      open = { id: ++count, players, last: at };
      return { id: open.id, bonus, players: [...players], added: [...players] };
    },
  });
}

// ---- Rank (4.6) ---------------------------------------------------------------------------
// Damage dealt, most first; then share; then the earlier join. Rows that tie
// on all three are put in identity order, so the card reads the same however
// the rows were gathered. The rows are not changed; a new list is returned.
export function rankRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError('score rankRows: rows is a list of {id, damage, share, joinedAt}');
  return [...rows].sort((p, q) => q.damage - p.damage || q.share - p.share || p.joinedAt - q.joinedAt || (p.id < q.id ? -1 : p.id > q.id ? 1 : 0));
}

// ---- The card's numbers (2.12, 7.2) ------------------------------------------------------
// The card shows a share to one decimal place, and the results row keeps it
// in hundredths of a percent (share_bp, 0-10,000). Both are this one
// rounding, so the card and the ledger never differ by a point. A share is a
// sum of bar parts in floating point, so the player who removed the whole
// bar can add up to a hair over it; the row's check stops at 10,000.
const BP = 10000;
export function shareBp(share) {
  if (!Number.isFinite(share) || share < 0) throw new RangeError(`score shareBp: share is a number of 0 or more, not ${String(share)}`);
  return Math.min(BP, Math.round(share * BP));
}

// Seconds in the fight, whole, as the card and the results row both keep
// them. The row's column holds 0-1,200 (7.2). A fight is 10:00 with a 3 s
// entrance and at most one 6 s merge, so nothing real comes near it; a value
// past it is kept to it rather than refused, because one row the database
// refuses holds up every row of its arena (7.3).
const SECONDS_MAX = 1200;
export function wholeSeconds(s) {
  if (!Number.isFinite(s)) throw new RangeError(`score wholeSeconds: s is a number of seconds, not ${String(s)}`);
  return Math.min(SECONDS_MAX, Math.max(0, Math.round(s)));
}

// ---- Achievements (2.14; the plan's R15) --------------------------------------------------
// The thirteen are wb-const's ACHIEVEMENTS, and they are always listed in its
// order (the spec's), on the card and in the record alike.
const ACH_IDS = ACHIEVEMENTS.map(([id]) => id);
// Sharpshooter: 10 weak-spot hits in one fight. Volley Crew: in 3 volleys in
// one fight. On a Roll: a streak of 5 days. Held the Line: joined within the
// first minute.
const SHARP_WEAK = 10;
const VOLLEY_CREW = 3;
const STREAK_DAYS = 5;
const HELD_MS = 60000;

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// A record's counters can come back from the database as null (the columns
// have a default of 0 but are not "not null", 7.2); null counts as 0.
const num = (v) => (Number.isFinite(v) ? v : 0);
const achievementsOf = (r) => (isObject(r.achievements) ? r.achievements : {});
const LEVEL_OK = (v) => Number.isInteger(v) && v >= 1 && v <= 5;
const OUTCOMES = new Set(['defeated', 'escaped']);
const COUNT_OK = (v) => Number.isInteger(v) && v >= 0;

// Held the Line (2.14): joined in the fight's first minute, counted from its
// start (joining during the 3 s entrance counts), and still seated when it
// ended, defeat or escape. A seat in its 60 s disconnect hold is a seat: a
// dropped connection is not leaving.
export function heldTheLine({ joinedAt, startAt, seatedAtEnd } = {}) {
  if (!Number.isFinite(joinedAt) || !Number.isFinite(startAt)) throw new RangeError('score heldTheLine: joinedAt and startAt are times in milliseconds');
  if (typeof seatedAtEnd !== 'boolean') throw new TypeError('score heldTheLine: seatedAtEnd is true or false');
  return seatedAtEnd && joinedAt <= startAt + HELD_MS;
}

// What a player earned, by the rules of 2.14: `before` is their record as it
// stood before (First Contact is the first event they ever joined), `fights`
// the fights in question ({level, mega, outcome, credit, finalBlow, weak,
// volleys}, one per arena), `held` whether they held the line in one of them,
// and `streak` their streak after this event. Every slayer achievement needs
// the kill credit, which only a defeat gives. One rule for the card
// (newAchievements) and the record (foldRecord), so the two never disagree.
function earnedIds(before, fights, held, streak) {
  const got = new Set();
  if (num(before.joined) === 0) got.add('wb_first');
  for (const f of fights) {
    const defeated = f.outcome === 'defeated';
    if (defeated && f.credit === true) {
      got.add('wb_credit');
      got.add(`wb_l${f.level}`);
      if (f.mega === true) got.add('wb_mega');
    }
    if (defeated && f.finalBlow === true) got.add('wb_final');
    if (num(f.weak) >= SHARP_WEAK) got.add('wb_sharp');
    if (num(f.volleys) >= VOLLEY_CREW) got.add('wb_volley');
  }
  if (held) got.add('wb_held');
  if (streak >= STREAK_DAYS) got.add('wb_streak');
  return ACH_IDS.filter((id) => got.has(id));
}

// The achievements one fight earned a player, shown on their card: the ids
// the fight earned that their record did not hold already, in the spec's
// order. `record` is their record as it stood before this fight; one that
// could not be loaded is the caller's to show as none at all (R15), never
// a guess, so it is refused here. `streak` is their streak after this event.
export function newAchievements({ record, fight, streak } = {}) {
  if (!isObject(record)) throw new TypeError('score newAchievements: record is the player\'s record as it stood before this fight');
  if (!isObject(fight)) throw new TypeError('score newAchievements: fight is {level, mega, outcome, joinedAt, startAt, seatedAtEnd, credit, finalBlow, weak, volleys}');
  const { level, mega, outcome, joinedAt, startAt, seatedAtEnd, credit, finalBlow, weak, volleys } = fight;
  if (!LEVEL_OK(level)) throw new RangeError(`score newAchievements: level is 1-5, not ${String(level)}`);
  if (!OUTCOMES.has(outcome)) throw new RangeError(`score newAchievements: outcome is 'defeated' or 'escaped', not ${String(outcome)}`);
  if (![mega, credit, finalBlow].every((b) => typeof b === 'boolean')) throw new TypeError('score newAchievements: mega, credit and finalBlow are true or false');
  if (!COUNT_OK(weak) || !COUNT_OK(volleys) || !COUNT_OK(streak)) throw new RangeError('score newAchievements: weak, volleys and streak are whole numbers of 0 or more');
  const held = heldTheLine({ joinedAt, startAt, seatedAtEnd });
  const have = achievementsOf(record);
  return earnedIds(record, [{ level, mega, outcome, credit, finalBlow, weak, volleys }], held, streak).filter((id) => !own(have, id));
}

// ---- Results rows (7.2) -------------------------------------------------------------------
// One player's row of world_boss_results for one arena of one event: every
// column the server writes (id and created_at are the database's), in the
// table's order, each kept to its check, because the arena's rows go in one
// POST and a single row the database refuses would hold up all of them
// (7.3). Damage is whole, as the card shows it; the share is shareBp's.
//
// The holder is exactly one of user_id and reservation_id (the table's
// num_nonnulls check): an account by its user id ('u:'), a player with no
// account yet by their name reservation's id ('r:'). A refusal never prints
// the identity: an account id belongs in no log.
//
// PROPOSAL (plan S): rank and players are kept to the columns' 1-50 too
// (the spec's checks and its card disagree here). The card holds everyone
// who sat in the arena, those who left included (2.12), so over an arena's
// life it can hold more than its 50 seats; such a row is written as 50th of
// 50, which says "at the bottom of a full arena" without being refused.
const DAMAGE_MAX = 100000000;
const COUNT_MAX = 100000;
const ROW_RANK_MAX = 50;
const clampWhole = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));

function holderOf(identity, fn) {
  if (typeof identity === 'string') {
    if (identity.startsWith('u:') && identity.length > 2) return { user_id: identity.slice(2), reservation_id: null };
    const m = /^r:([1-9][0-9]*)$/.exec(identity);
    if (m && Number.isSafeInteger(Number(m[1]))) return { user_id: null, reservation_id: Number(m[1]) };
  }
  throw new RangeError(`score ${fn}: an identity is 'u:' and an account id, or 'r:' and a reservation id`);
}

export function resultRow({ eventId, arena, identity, level, mega, outcome, totals, share, credit, finalBlow, rank, players } = {}) {
  if (!(Number.isSafeInteger(eventId) && eventId > 0)) throw new RangeError(`score resultRow: eventId is the event's id, a whole number above 0, not ${String(eventId)}`);
  if (!(Number.isInteger(arena) && arena >= 1 && arena <= 6)) throw new RangeError(`score resultRow: arena is 1-6, not ${String(arena)}`);
  const holder = holderOf(identity, 'resultRow');
  if (!LEVEL_OK(level)) throw new RangeError(`score resultRow: level is 1-5, not ${String(level)}`);
  if (!OUTCOMES.has(outcome)) throw new RangeError(`score resultRow: outcome is 'defeated' or 'escaped', not ${String(outcome)}`);
  if (![mega, credit, finalBlow].every((b) => typeof b === 'boolean')) throw new TypeError('score resultRow: mega, credit and finalBlow are true or false');
  if (!isObject(totals)) throw new TypeError('score resultRow: totals are the player\'s numbers in the fight');
  const counts = ['damage', 'shots', 'hits', 'weak', 'volleys', 'minions', 'deaths', 'secondsIn'];
  for (const k of counts) if (!Number.isFinite(totals[k])) throw new RangeError(`score resultRow: totals.${k} is a number, not ${String(totals[k])}`);
  if (!(Number.isInteger(rank) && rank >= 1) || !(Number.isInteger(players) && players >= rank)) throw new RangeError(`score resultRow: rank is 1 or more and players at least the rank, not ${String(rank)} of ${String(players)}`);
  const count = (v) => clampWhole(v, 0, COUNT_MAX);
  return {
    event_id: eventId, arena, user_id: holder.user_id, reservation_id: holder.reservation_id, level, mega, outcome,
    damage: clampWhole(totals.damage, 0, DAMAGE_MAX), share_bp: shareBp(share), kill_credit: credit, final_blow: finalBlow,
    shots: count(totals.shots), hits: count(totals.hits), weak_hits: count(totals.weak), volleys: count(totals.volleys),
    minions: count(totals.minions), deaths: count(totals.deaths), seconds_in: wholeSeconds(totals.secondsIn),
    rank: Math.min(ROW_RANK_MAX, rank), players: Math.min(ROW_RANK_MAX, players),
  };
}

// ---- The record (7.2, 7.3) ----------------------------------------------------------------
// A player's world_boss_records row: the Service record block, the arena
// badge (best_level) and the achievements, {id: ISO time first earned}.
const KILLS_L = [1, 2, 3, 4, 5].map((L) => `kills_l${L}`);
// The counters a guest's record adds to an account's (7.4), every one a sum.
const COUNTERS = ['joined', 'kills', ...KILLS_L, 'mega_kills', 'final_blows', 'weak_hits', 'volleys', 'minions'];
// What a player is shown of their record (the record reply, Shared shapes):
// these columns only, never its key, its id, its carry key or the last event
// folded, because the record goes out in frames.
const VIEW_COUNTS = ['joined', 'kills', ...KILLS_L, 'mega_kills', 'final_blows', 'best_damage', 'weak_hits', 'volleys', 'minions', 'streak', 'best_streak'];

// The record of a player who has never joined a World Boss: the table's
// defaults. A player with no row yet starts from this, never from null.
export function newRecord() {
  const r = {};
  for (const k of VIEW_COUNTS) r[k] = 0;
  r.last_day = null;
  r.best_level = 0;
  r.achievements = {};
  r.last_event_id = null;
  return r;
}

export function recordView(record) {
  if (!isObject(record)) throw new TypeError('score recordView: record is a player\'s record');
  const v = {};
  for (const k of VIEW_COUNTS) v[k] = num(record[k]);
  v.last_day = record.last_day == null ? null : record.last_day;
  v.best_level = num(record.best_level);
  v.achievements = { ...achievementsOf(record) };
  return v;
}

// A Brisbane calendar day as the events table keys it (7.2).
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const checkDay = (d, what) => {
  if (typeof d !== 'string' || !DAY.test(d)) throw new RangeError(`score foldRecord: ${what} is a day, YYYY-MM-DD, not ${String(d)}`);
};

// The streak (2.13, answer 12; the plan's R19): consecutive Brisbane days on
// which the player joined that day's World Boss. A day with no fight to join
// (missed, cancelled, or no row at all) does not break it: only a day
// strictly between their last joined day and this event's day that had an
// ended or finishing event, which they did not join, sets it back to 1. The
// day is always the EVENT's, never the day it happened to end on (Review
// Focus 4: a fight running across Brisbane midnight still counts for the day
// it was spawned on). An event on or before the last joined day leaves the
// streak as it is; the guard on last_event_id keeps that from happening, and
// were it ever to, a day must not be counted twice.
function streakAfter(record, day, playedDays) {
  const last = record.last_day == null ? null : record.last_day;
  if (last === null) return 1;
  if (day <= last) return Math.max(1, num(record.streak));
  for (const d of playedDays) if (d > last && d < day) return 1;
  return num(record.streak) + 1;
}

// One event folded into a player's record (7.3), once: `rows` are the
// player's results rows of this event, one per arena they sat in (none at
// all for a fight a developer ended, which still gives its joiners the day,
// Q12). Answers the record after it, or null when the record has folded this
// event or a later one already (last_event_id), so a retry or a restart in
// the middle of the writes never counts a fight twice. The record given is
// not changed; its key and every other column are carried over.
//
//   joined        +1 for the event, however many arenas;
//   kills         +1 per arena with kill credit; kills_l<L>, mega_kills and
//                 final_blows likewise;
//   best_damage   the most dealt in one arena, ever;
//   weak_hits, volleys, minions   summed;
//   best_level    the arena badge: the highest level defeated with credit;
//   streak        by R19, from the event's day; best_streak the most;
//   last_day      the event's day; last_event_id the event's id;
//   achievements  united with what the event earned (earnedIds), each new
//                 one dated `at`.
// PROPOSAL (plan S): two inputs beyond the plan's {eventId, day,
// playedDays}, because the results columns cannot carry them:
// `at` (milliseconds), the time new achievements are dated with, since this
// code reads no clock and the column stores the time each was first earned;
// and `held`, whether the player held the line in one of the event's arenas
// (the fight's results say so), which no column records.
export function foldRecord(record, rows, { eventId, day, playedDays, at, held = false } = {}) {
  if (!isObject(record)) throw new TypeError('score foldRecord: record is a player\'s record (newRecord() for one with no row yet)');
  if (!Array.isArray(rows)) throw new TypeError('score foldRecord: rows are the player\'s results rows of this event');
  if (!(Number.isSafeInteger(eventId) && eventId > 0)) throw new RangeError(`score foldRecord: eventId is the event's id, a whole number above 0, not ${String(eventId)}`);
  checkDay(day, 'day');
  if (!(playedDays instanceof Set)) throw new TypeError('score foldRecord: playedDays is a Set of the days that had an ended or finishing event');
  for (const d of playedDays) checkDay(d, 'every one of playedDays');
  if (!Number.isFinite(at)) throw new RangeError(`score foldRecord: at is the time in milliseconds the achievements are dated with, not ${String(at)}`);
  if (typeof held !== 'boolean') throw new TypeError('score foldRecord: held is true or false');
  for (const r of rows) {
    if (!isObject(r) || r.event_id !== eventId) throw new RangeError('score foldRecord: every row is one of this event\'s results rows');
    if (!LEVEL_OK(r.level) || !OUTCOMES.has(r.outcome)) throw new RangeError('score foldRecord: a row has its level (1-5) and its outcome');
  }
  if (record.last_day != null) checkDay(record.last_day, 'the record\'s last_day');
  if (record.last_event_id != null) {
    const last = Number(record.last_event_id);
    if (!Number.isSafeInteger(last)) throw new RangeError('score foldRecord: the record\'s last_event_id is an event id or null');
    if (last >= eventId) return null;
  }
  const streak = streakAfter(record, day, playedDays);
  const kills = rows.filter((r) => r.outcome === 'defeated' && r.kill_credit === true);
  const sum = (k) => rows.reduce((s, r) => s + num(r[k]), 0);
  const out = { ...record };
  out.joined = num(record.joined) + 1;
  out.kills = num(record.kills) + kills.length;
  for (let L = 1; L <= 5; L++) out[`kills_l${L}`] = num(record[`kills_l${L}`]) + kills.filter((r) => r.level === L).length;
  out.mega_kills = num(record.mega_kills) + kills.filter((r) => r.mega === true).length;
  out.final_blows = num(record.final_blows) + rows.filter((r) => r.outcome === 'defeated' && r.final_blow === true).length;
  out.best_damage = Math.max(num(record.best_damage), ...rows.map((r) => num(r.damage)));
  out.weak_hits = num(record.weak_hits) + sum('weak_hits');
  out.volleys = num(record.volleys) + sum('volleys');
  out.minions = num(record.minions) + sum('minions');
  out.best_level = Math.max(num(record.best_level), ...kills.map((r) => r.level));
  out.streak = streak;
  out.best_streak = Math.max(num(record.best_streak), streak);
  out.last_day = record.last_day != null && record.last_day > day ? record.last_day : day;
  out.last_event_id = eventId;
  const ach = { ...achievementsOf(record) };
  const fights = rows.map((r) => ({ level: r.level, mega: r.mega, outcome: r.outcome, credit: r.kill_credit, finalBlow: r.final_blow, weak: r.weak_hits, volleys: r.volleys }));
  const when = new Date(at).toISOString();
  for (const id of earnedIds(record, fights, held, streak)) if (!own(ach, id)) ach[id] = when;
  out.achievements = ach;
  return out;
}

// ---- The guest move (7.4, answer 20) -----------------------------------------------------
// A guest's record folded into the account's, when the device's World Boss
// rows move to it: counters summed; best damage, best streak and the badge
// the higher; the streak of whichever record joined later (its last_day),
// the larger on the same day, since the two are one player whose days in a
// row are the later run; achievements united, each keeping its earliest
// date; last_event_id the larger, so neither record's events fold again.
// `into` keeps its key and its other columns; neither record is changed.
const earlier = (a, b) => {
  const ta = Date.parse(a), tb = Date.parse(b);
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta < tb : String(a) < String(b);
};
export function mergeRecords(into, from) {
  if (!isObject(into) || !isObject(from)) throw new TypeError('score mergeRecords: into and from are two players\' records');
  const out = { ...into };
  for (const k of COUNTERS) out[k] = num(into[k]) + num(from[k]);
  out.best_damage = Math.max(num(into.best_damage), num(from.best_damage));
  out.best_level = Math.max(num(into.best_level), num(from.best_level));
  const a = into.last_day == null ? null : into.last_day;
  const b = from.last_day == null ? null : from.last_day;
  if (a === b) out.streak = Math.max(num(into.streak), num(from.streak));
  else if (b === null || (a !== null && a > b)) out.streak = num(into.streak);
  else out.streak = num(from.streak);
  out.last_day = a === null ? b : b === null || a >= b ? a : b;
  out.best_streak = Math.max(num(into.best_streak), num(from.best_streak), out.streak);
  const ach = { ...achievementsOf(into) };
  for (const [id, when] of Object.entries(achievementsOf(from))) if (!own(ach, id) || earlier(when, ach[id])) ach[id] = when;
  out.achievements = ach;
  const ids = [into.last_event_id, from.last_event_id].filter((v) => v != null).map(Number);
  out.last_event_id = ids.length ? Math.max(...ids) : null;
  return out;
}
