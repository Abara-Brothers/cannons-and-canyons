// World Boss shared constants (spec 5.1; Plan S, task S2).
//
// The server and every client import this one file, so nothing the fight
// depends on is mirrored by hand: the reload the server enforces is the
// reload the button counts down, the lanes the server seats a tank in are the
// lanes the client draws it at, and a level's word and colour read the same
// on the timer, the fight screen and the score card. Change a value here and
// both sides move together; there is no second copy to forget.
//
// Browser-safe (house rule 6): no Node builtins, no bare imports, nothing but
// values. Every object and array is frozen, because the same instance is
// shared by every arena on the server and every screen on the client, and one
// careless push or sort would change it for all of them.

const deepFreeze = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    for (const k of Object.keys(v)) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
};

// ---- The world (5.4) ----------------------------------------------------------
// 49,800 x 5,520 world units: the approved 874:402 frame, 12,000 wide, from x
// 18,900, with an extension of 18,900 on each side for lanes 5-25 (3.7). The
// boss's centre stage is the middle of the frame.
export const WB_W = 49800;
export const WB_H = 5520;
export const WB_FX = 18900;
export const WB_FW = 12000;
export const BOSS_X = 24900;

// ---- Firing (2.5, 5.6) --------------------------------------------------------
// One reload per identity, 5 s (answer 21), with 300 ms for the network:
// lastFireAt = max(now, lastFireAt + 5000). Clients play a shell's path back
// at 115 points a second, as app.js does for a normal shot (PLAYBACK), and
// the server times each point and each arrival by the same rate (5.7).
export const COOLDOWN_MS = 5000;
export const COOLDOWN_TOL_MS = 300;
export const PLAYBACK_HZ = 115;

// ---- Lanes, seats and arenas (5.4, 5.5) ---------------------------------------
// 25 lanes a side, 900 units apart from lane 4 outward; 50 players an arena,
// 25 a side; up to 6 arenas an event and 2 developer test arenas; at most 6
// seats per internet address per event.
export const LANES = 25;
export const LANE_STEP = 900;
export const ARENA_CAP = 50;
export const SIDE_CAP = 25;
export const ARENAS_MAX = 6;
export const TEST_ARENAS_MAX = 2;
export const ADDR_SEATS_MAX = 6;

// ---- Driving and the tank (2.5, 5.6) ------------------------------------------
// The normal modes' fuel and drive step, refilling while the tank stands
// still: 900 units of fuel a second once it has been idle for 800 ms. The
// drive ticks every 45 ms. A tank has the normal 150 health.
export const FUEL_MAX = 4500;
export const FUEL_REFILL = 900; // a second
export const FUEL_IDLE_MS = 800;
export const DRIVE_TICK_MS = 45;
export const DRIVE_STEP = 60;
export const TANK_HP = 150;

// ---- Leaving and coming back (2.18, 5.6) --------------------------------------
export const RESPAWN_MS = 10000;
export const IDLE_MS = 180000;
export const DISCONNECT_HOLD_MS = 60000;
export const SQUAD_HOLD_MS = 180000;

// ---- The clock, the merge and the end (2.6, 2.9, 2.11) ------------------------
// A 10:00 fight clock, a 3 s entrance and 2 s phase transitions. The merge
// pauses the clock for 6 s while the bar refills over 3.4-4.6 s; it starts
// at 15 or more active players and only while 3:00 or more remain. The final
// blow replays for 3 s, the Victory finale runs 4 s, an escape 3 s. A new
// arena opens only in the event's first 10 minutes.
export const CLOCK_MS = 600000;
export const ENTRANCE_MS = 3000;
export const TRANSITION_MS = 2000;
export const MERGE_MS = 6000;
export const MERGE_FILL_FROM_MS = 3400;
export const MERGE_FILL_TO_MS = 4600;
export const MERGE_MIN_LEFT_MS = 180000;
export const MEGA_AT = 15;
export const REPLAY_MS = 3000;
export const FINALE_MS = 4000;
export const ESCAPE_MS = 3000;
export const NEW_ARENA_WINDOW_MS = 600000;

// ---- Crates, hazards, attacks and minions (2.7, 5.12) -------------------------
// A crate waits 45 s and is picked up within 400 units; the caps of spec 5.12
// bound what one arena holds at once. The server ticks positions 5 times a
// second.
export const CRATE_MS = 45000;
export const CRATES_MAX = 8;
export const CRATE_PICK_R = 400;
export const HAZARDS_MAX = 12;
export const ATTACKS_MAX = 8;
export const MINIONS_MAX = 10;
export const TICK_HZ = 5;

// ---- The rack (answer 21) -----------------------------------------------------
// The Cannon, unlimited, plus 3 specials from the Armoury rack with 2 shots
// each. The Earthworks wall and the Teleport are never on the rack (2.5): a
// wall would put an obstacle in the way of everyone's shots, and a teleport
// would move a tank off its side.
export const SPECIALS = 3;
export const SPECIAL_SHOTS = 2;
export const SPECIAL_EXCLUDED = deepFreeze(['wall', 'teleport']);

// ---- Damage (2.8, 2.10, 4.6, 4.7) ---------------------------------------------
// The weak spot doubles a hit; 3 distinct players landing within 1 s make a
// volley worth +25%; 1% of the boss's health earns kill credit. A big attack's
// marker shows at least 1.5 s before it lands.
export const WEAK_MUL = 2;
export const VOLLEY_MUL = 1.25;
export const VOLLEY_WINDOW_MS = 1000;
export const VOLLEY_MIN = 3;
export const CREDIT_SHARE = 0.01;
export const MARKER_MIN_MS = 1500;

// ---- Skins (R20) --------------------------------------------------------------
// The room engine's own list (public/room-engine.js, SKINS). test/wb_ground.mjs
// reads that file as text and holds the two equal, because the room engine is
// never imported by World Boss code (ADR-001). An unknown skin becomes 'olive'.
export const WB_SKINS = deepFreeze(['olive', 'desert', 'jungle', 'midnight', 'arctic', 'gold']);

// ---- Levels, bosses and arenas (3.0-3.6) --------------------------------------
// LEVELS is indexed by level, so LEVELS[3] is BRUTAL; index 0 is no level.
export const LEVELS = deepFreeze([
  null,
  { word: 'NORMAL', color: '#3ce88f' },
  { word: 'HARD', color: '#ffd23f' },
  { word: 'BRUTAL', color: '#ff8a2e' },
  { word: 'EXTREME', color: '#ff4b4b' },
  { word: 'NIGHTMARE', color: '#b46bff' },
]);
export const MEGA_COLOR = '#c9a6ff';

export const BOSSES = deepFreeze({
  cratermaw: { level: 1, name: 'CRATERMAW', mega: 'CRATERMAW PRIME', minion: 'driller', arena: 'lunar' },
  scorpion: { level: 2, name: 'CRYSTAL SCORPION', mega: 'TWINSTING', minion: 'scorpling', arena: 'geode' },
  hydra: { level: 3, name: 'NEON HYDRA', mega: 'HYDRA OVERLORD', minion: 'spark_snake', arena: 'skyline' },
  stormwing: { level: 4, name: 'STORMWING', mega: 'TEMPEST STORMWING', minion: 'wingling', arena: 'citadel' },
  warden: { level: 5, name: 'ECLIPSE WARDEN', mega: 'ECLIPSE TITAN', minion: 'sentinel', arena: 'eclipse' },
});

export const ARENAS = deepFreeze({
  lunar: { name: 'Lunar Rim' },
  geode: { name: 'Crystal Geode' },
  skyline: { name: 'Skyline Nine' },
  citadel: { name: 'Sky Citadel' },
  eclipse: { name: 'Eclipse Temple' },
});

// ---- Minions and the Black Sun (3.0, R11; pre-flight ruling RL-8) -------------
// The client flies every shell exactly as the server did (6.7), the minion
// test included, so both need each minion's size and how high it flies, and
// the Black Sun's pull on shells. They live here, not in the server's
// bosses.js, so there is one copy. size is in tank heights (one tank height
// is 1.59 x TANK_R = 439 units; a minion's hit circle has radius
// 0.5 x size x 439); flyY is how far above the ground it flies.
// The Driller, Scorpling and Sentinel sizes are the approved art's (3.0).
// PROPOSAL (plan S): the Spark Snake's and Wingling's 1.2, the Wingling's
// 1,400, and the Black Sun's pull on shells (g 1,800 units/s^2 within r 2,400).
export const MINIONS = deepFreeze({
  driller: { size: 1.25, flyY: 0 },
  scorpling: { size: 1.37, flyY: 0 },
  spark_snake: { size: 1.2, flyY: 0 },
  wingling: { size: 1.2, flyY: 1400 },
  sentinel: { size: 1.3, flyY: 0 },
});
export const BLACK_SUN = deepFreeze({ g: 1800, r: 2400 });

// ---- Achievements (2.14) ------------------------------------------------------
// [id, name, how], in the spec's order; the server records them and the card
// and the service record show them in this order.
export const ACHIEVEMENTS = deepFreeze([
  ['wb_first', 'First Contact', 'Join your first World Boss'],
  ['wb_credit', 'Kill Credit', 'Earn kill credit on a World Boss'],
  ['wb_l1', 'Cratermaw Slayer', 'Defeat a Level 1 with kill credit'],
  ['wb_l2', 'Scorpion Slayer', 'Defeat a Level 2 with kill credit'],
  ['wb_l3', 'Hydra Slayer', 'Defeat a Level 3 with kill credit'],
  ['wb_l4', 'Stormwing Slayer', 'Defeat a Level 4 with kill credit'],
  ['wb_l5', 'Warden Slayer', 'Defeat a Level 5 with kill credit'],
  ['wb_mega', 'Mega Slayer', 'Defeat a mega form with kill credit'],
  ['wb_final', 'Final Blow', 'Land the shot that defeats a World Boss'],
  ['wb_sharp', 'Sharpshooter', '10 weak-spot hits in one fight'],
  ['wb_volley', 'Volley Crew', 'Be in 3 volleys in one fight'],
  ['wb_held', 'Held the Line', 'Join in the first minute and stay to the end (defeat or escape)'],
  ['wb_streak', 'On a Roll', 'A 5-day streak'],
]);
