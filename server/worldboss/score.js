// World Boss scoring: splash on the boss, bar parts, shares, kill credit,
// rank and volleys (Plan S task S7; spec 4.1, 4.6, 4.7). S11 adds the card
// rows, achievements, results rows and the record fold to this same file.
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

import { VOLLEY_MUL, VOLLEY_WINDOW_MS, VOLLEY_MIN, CREDIT_SHARE } from '../../public/wb/wb-const.js';

// ---- Splash (4.1) -----------------------------------------------------------------
// The game's own splash rule, the one every mode uses on tanks: full damage
// at the blast, falling off as dmg x (1 - (d / R)^1.5) to nothing at R, where
// d is the distance from the blast to the NEAREST point of the target. The
// boss is its circles (each {x, y, r} in world units), so d is the distance
// to the nearest circle's edge, and 0 for a blast inside a circle. Past R
// there is no damage at all, as in game-core's blastDamage.
export function splashToCircles(x, y, R, dmg, circles) {
  if (![x, y, R, dmg].every(Number.isFinite)) throw new RangeError(`score splashToCircles: x, y, R and dmg are numbers, not ${[x, y, R, dmg].map(String).join(', ')}`);
  if (!Array.isArray(circles)) throw new TypeError('score splashToCircles: circles is a list of {x, y, r}');
  if (!(R > 0) || !(dmg > 0) || !circles.length) return 0;
  let d = Infinity;
  for (const c of circles) d = Math.min(d, Math.max(0, Math.hypot(x - c.x, y - c.y) - c.r));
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
