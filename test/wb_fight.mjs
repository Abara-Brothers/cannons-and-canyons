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

const t = makeSuite('wb_fight');
for (const section of [fightData, fightLanes, fightCore, fightShots, fightDamage, fightCrowd, fightAttacks, fightMinions, fightEnd, fightEvent]) await section.run(t);
await t.run();
