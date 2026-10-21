// game-core.js — authoritative game logic for Cannons & Canyons.
// Runs on the server only. Deterministic given the same inputs so both
// clients, which merely replay the server's resolved shot, stay in sync.

export const WORLD_W = 48000; // battlefield DOUBLED (2026-07-23, Jordan: 'gameplay needs to feel much larger') — the camera fits all tanks, not the whole map
export const WORLD_H = 13500; // tall world → room for huge peaks and deep canyons (no ceiling clipping)

// ---- Callsigns ------------------------------------------------------------------
// Two kinds of name, one boundary.
//
// ROLLED (the default, and all a player ever needs): an adjective/noun pair from
// these two curated lists, rolled on the client. Needs no database, collides with
// nobody, and is what every new player starts with.
//
// CHOSEN (2026-09-18): a player with a LINKED account may instead type their own
// callsign. This REVERSES ISSUE-015 of 2026-08-04, which deleted the free-text
// field on the grounds that user-generated content obliges us, under Apple
// Guideline 1.2, to provide filtering, reporting, blocking and a published
// contact — "an ongoing obligation a two-person studio cannot meet". The
// obligation is now MET rather than dodged, and each half of it has an address in
// the tree:
//   filtering  — server/callsign.js folds the name (NFKD, diacritics stripped,
//                look-alikes mapped, everything but a-z removed) and rejects it
//                when the folded form CONTAINS any term in the server's own term
//                list. That file lives under server/ and its path is deliberately
//                NOT spelled in this file: house rules section 11 fails if
//                anything under public/ names it, because public/ is the one
//                directory the server will serve, and the list is real slurs
//                verbatim. server/callsign.js is where it is loaded.
//                The check runs BEFORE the name is stored, so a rejected name is
//                never seen by anyone.
//   reporting  — every player card carries Report name, including the seat of a
//                stranger in a lobby or a match, and including for a GUEST. The
//                report is written to name_reports with the callsign exactly as
//                it was seen, and the server logs it. The owner reviews the table
//                in the Supabase dashboard (there is no email provider — spec
//                section 10).
//   blocking   — Block writes to blocks, and is likewise open to a guest. A block
//                stops the blocked player finding or contacting you — callsign
//                search, add-by-code, friend requests, presence and the friends
//                panel, in BOTH directions — and the Friends screen lists
//                everyone blocked, with Unblock. It does NOT promise the two are
//                never matched into a battle together (BINDING resolution 25);
//                no document may claim it does.
//   contact    — support@abarabrothers.com, already published in privacy.html,
//                delete-account.html and both store documents.
// store/REVIEW_NOTES.md carries the reviewer-facing version of this paragraph, and
// test/house-rules.mjs sections 15 and 16 fail if either drifts back.
//
// WHAT DID NOT CHANGE, and must not: this module is still the boundary. A modified
// client can send any string it likes, so a name is accepted ONLY when it is a pair
// from these lists, OR when it is the exact name the SERVER itself validated and
// stored for that signed-in account (room-engine's sanitizeName takes that verified
// name as its `allowed` argument, and nothing else can supply it). An unverified
// client still cannot push free text through.
//
// The client owns the same two lists (it is a classic script and cannot import
// this module), and test/house-rules.mjs FAILS if the two copies disagree — the
// same guard already used for the mirrored ballistics constants.
export const NAME_MAX = 14;                // ROLLED pairs only — a chosen callsign is bounded by CALLSIGN_MAX (16) in server/callsign.js
export const CALL_ADJ = [
  'Iron', 'Steel', 'Brass', 'Copper', 'Cobalt', 'Rusty', 'Dusty', 'Ashen',
  'Flint', 'Basalt', 'Granite', 'Jagged', 'Hollow', 'Crimson', 'Amber',
  'Ember', 'Molten', 'Cinder', 'Gravel', 'Scorched', 'Reckless', 'Steady',
  'Silent', 'Sudden', 'Rapid', 'Blunt', 'Grim', 'Bold', 'Lucky', 'Rogue',
  'Feral', 'Salty', 'Storm', 'Frost', 'Dry', 'Mad', 'Sly',
];
export const CALL_NOUN = [
  'Ridge', 'Mesa', 'Gulch', 'Butte', 'Bluff', 'Canyon', 'Crag', 'Spire',
  'Arroyo', 'Rim', 'Wash', 'Anvil', 'Cannon', 'Mortar', 'Howitzer', 'Gunner',
  'Shell', 'Salvo', 'Volley', 'Barrage', 'Fuse', 'Powder', 'Tracer', 'Turret',
  'Breech', 'Recoil', 'Piston', 'Hammer', 'Ranger', 'Rider', 'Scout',
  'Marshal', 'Coyote', 'Buzzard', 'Falcon', 'Hawk', 'Raven', 'Viper',
  'Bronco', 'Mule', 'Bandit',
];

// Exactly "<Adj> <Noun>", both from the lists above, within NAME_MAX.
// Deliberately strict: no trimming, no case-folding, no punctuation tolerance.
// Anything a real client produces passes; anything hand-crafted does not.
export function isGeneratedCallsign(name) {
  if (typeof name !== 'string' || name.length > NAME_MAX) return false;
  const parts = name.split(' ');
  if (parts.length !== 2) return false;
  return CALL_ADJ.includes(parts[0]) && CALL_NOUN.includes(parts[1]);
}

// ---- Profanity ------------------------------------------------------------------
// MOVED HERE FROM room-engine.js, and not copied: this is the filter the engine
// applies to every name a client presents, and server/social.js now applies the
// same pair of tests — isGeneratedCallsign plus this — to decide whether a name
// in a FRIENDS PANEL is one the server can vouch for. Two copies of a profanity
// list drift, and a drift here fails OPEN on the one string every other player
// has to look at. It sits beside the two curated lists because it is the filter
// on those lists' own output. Pure string work: no Node builtins, no DOM, so
// game-core.js stays browser-safe (ADR-001 / house rule 6).
//
// The lists below are NOT the server's own term list under server/ and are not
// meant to be: that one is substring-matched with safe words and deliberately
// leaves out terms whose folded form appears inside innocent names. The two are
// defence in depth for each other, which only works while they stay separate —
// and the server's list must never be named from a file under public/, which is
// all served verbatim (house rule 11).
const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '+': 't' };
const BAD_SUB = ['fuck', 'shit', 'cunt', 'bitch', 'bastard', 'asshole', 'arsehole', 'dick', 'cock', 'pussy',
  'wank', 'twat', 'slut', 'whore', 'nigg', 'negro', 'fagg', 'dyke', 'kike', 'spic', 'chink', 'gook', 'coon',
  'paki', 'retard', 'rape', 'rapist', 'pedo', 'paedo', 'nazi', 'hitler', 'porn', 'penis', 'vagin', 'anus',
  'semen', 'jizz', 'dildo', 'blowjob', 'handjob', 'boner', 'nutsack'];
const BAD_WORD = ['ass', 'arse', 'tit', 'tits', 'cum', 'hoe', 'fag', 'anal', 'kkk', 'fap', 'smd', 'stfu', 'wtf', 'sex'];
const foldLeet = (s) => String(s).toLowerCase().split('').map(c => LEET[c] || c).join('');
const lettersOf = (s) => foldLeet(s).replace(/[^a-z]/g, '');
export function isProfane(raw) {
  const flat = lettersOf(raw);
  if (BAD_SUB.some(w => flat.includes(w))) return true;
  // Short words only count as whole tokens, so "Bass Master" and "Titan" pass.
  return String(raw).toLowerCase().split(/[^a-z0-9@$!+]+/).map(lettersOf).some(t => BAD_WORD.includes(t));
}

// Deterministic callsign for a rejected or missing name. Deterministic on
// purpose: if it were random, a griefer could spam names until one landed that
// they liked, and reconnecting players would change identity mid-match.
export function callsignFromSeed(seed) {
  const s = Math.abs(seed | 0);
  const noun = CALL_NOUN[s % CALL_NOUN.length];
  const fit = CALL_ADJ.filter(a => a.length + 1 + noun.length <= NAME_MAX);
  return `${fit[(s / CALL_NOUN.length | 0) % fit.length]} ${noun}`;
}

// ---- Every default name, in one list (round 3 fix, 2026-10-10) ---------------
// The server hands a player a default name when the one they had cannot be
// theirs (server/reservations.js pickDefault), and the room engine's door
// gives a seat a stand-in when the name it presented cannot be shown
// (room-engine.js nameAtDoor). Both must come from the same names: a stand-in
// drawn only from the 1,454 rolled pairs runs out once a flood has reserved
// them all, and then the door fell back to a name somebody else held. So the
// whole pool lives here, in the one module both sides import, and nowhere
// else: the rolled pairs, then each pair with a digit from 2 to 9, then each
// pair with a number from 10 to 999 that fits in DEFAULT_NAME_MAX characters.
// That is 1,088,136 names, more than ten times the most the server will ever
// reserve, so most of them are always unused. Nothing is listed but the
// pairs: every other name is worked out from its place in the pool, so a page
// that never needs the pool pays nothing for it.
//
// DEFAULT_NAME_MAX is the length a typed name may have (server/callsign.js
// CALLSIGN_MAX, which this browser-safe module cannot import). test/reserve.mjs
// fails if the two disagree, or if this pool and the server's tiers differ by
// one name.
export const DEFAULT_NAME_MAX = 16;
let namePool = null;
function defaultPool() {
  if (namePool) return namePool;
  const pairs = [];
  for (const noun of CALL_NOUN) for (const adj of CALL_ADJ) if (adj.length + 1 + noun.length <= NAME_MAX) pairs.push(`${adj} ${noun}`);
  const two = pairs.filter((p) => p.length + 3 <= DEFAULT_NAME_MAX);
  const three = pairs.filter((p) => p.length + 4 <= DEFAULT_NAME_MAX);
  const P = pairs.length;
  namePool = Object.freeze({ pairs: Object.freeze(pairs), two, three, P, N: P * 8, W2: two.length * 90, size: P * 9 + two.length * 90 + three.length * 900 });
  return namePool;
}
// The rolled pairs, in the pool's order (nouns outer, adjectives inner).
export function defaultPairs() { return defaultPool().pairs; }
export function defaultNameCount() { return defaultPool().size; }
// The name at place `i` of the pool, or null for a place outside it.
export function defaultNameAt(i) {
  const p = defaultPool();
  if (!Number.isInteger(i) || i < 0 || i >= p.size) return null;
  if (i < p.P) return p.pairs[i];
  let j = i - p.P;
  if (j < p.N) return `${p.pairs[j % p.P]} ${2 + Math.floor(j / p.P)}`;
  j -= p.N;
  if (j < p.W2) return `${p.two[Math.floor(j / 90)]} ${10 + (j % 90)}`;
  j -= p.W2;
  return `${p.three[Math.floor(j / 900)]} ${100 + (j % 900)}`;
}

// A STAND-IN NAME, DETERMINISTIC ON ITS SEED (callsignFromSeed's reason: a
// griefer must not be able to reroll one, and a player who reconnects must
// keep theirs). The first STAND_IN_SEEDS tries are the rolled pairs the door
// has always walked, in the same order, so wherever the first of them is
// usable the stand-in is exactly what it always was (offline, every time).
// Then STAND_IN_DRAWS places in the whole pool, in a fixed sequence the seed
// starts. `ok` says whether a name may be used. When nine names in ten of the
// pool may be, as they may however full the server's table is, all 256 draws
// failing is a chance below one in 10^250. null when nothing passed: the
// caller says what stands then.
export const STAND_IN_SEEDS = 64;
export const STAND_IN_DRAWS = 256;
export function standInWalk(seed, ok) {
  for (let k = 0; k < STAND_IN_SEEDS; k++) {
    const c = callsignFromSeed(seed + k * 7919);
    if (ok(c)) return c;
  }
  const n = defaultNameCount();
  let x = Number(seed) >>> 0;
  for (let d = 0; d < STAND_IN_DRAWS; d++) {
    // mulberry32: one step of a small, well-mixed 32-bit sequence.
    x = (x + 0x6D2B79F5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const c = defaultNameAt(((t ^ (t >>> 14)) >>> 0) % n);
    if (ok(c)) return c;
  }
  return null;
}

const GRAVITY = 900;         // world units / s^2  (no wind, per spec)
const SPEED_PER_POWER = 52;   // power 0..100 -> speed 0..5200 u/s. Max 45° range = 5200^2/900 ≈ 30,044 —
                              // ~0.63× the 48,000-wide map: you can NO LONGER snipe border to
                              // border; pickSpawns caps a duel gap at 26,000 so opponents always
                              // start in reach. Trimmed twice (64 → 58 → 52) because shots flew
                              // too far. GOLF DOES NOT share this: the ball's speedMul compensates.
// Where the shell leaves the tank (BARREL_LEN, BARREL_PIVOT_X, TANK_CY) is
// derived from TANK_R in the tank hitbox section below, beside the outline it
// belongs to.
const DT = 1 / 120;           // physics step
const SAMPLE_EVERY = 4;       // record a trajectory point every N steps (~30fps)
const MAX_T = 26;             // safety cap on flight time (s)
const ARM_DIST = 100;         // projectile ignores tank collisions until it has flown this far
const TERRAIN_TOP = 140;      // highest a peak/mound may rise (min y) — headroom for tall peaks
// Earthworks-only ceiling. Natural terrain never gets near TERRAIN_TOP (the
// tallest generated peak lands around y≈2900), but a player CAN ladder into it
// by firing Earthworks at their own feet: the rampart is centred on the impact
// point and settle() re-seats the tank on the new crest. Capping wall crests
// here keeps a laddered tank's turret (TANK_TOP above its ground point) inside
// the world, where cameraTarget() can still frame it.
const WALL_TOP = 1200;
// ---- Fire (real-time hazard) ------------------------------------------------
// Fire is NOT turn-based: it lives FIRE_MS from the instant it is lit and bites
// FIRE_BITES times, FIRE_DMG each. game-core stays clock-free — the server
// stamps the wall-clock deadline when it takes ownership of the hazard.
export const FIRE_MS    = 6000;   // 6 seconds of burning
export const FIRE_TICK  = 2000;   // one bite every 2 seconds
export const FIRE_DMG   = 8;      // 8 damage per bite  → 3 bites, 24 total
export const FIRE_BITES = Math.round(FIRE_MS / FIRE_TICK);   // 3
// A thin INDESTRUCTIBLE lava layer floors the map: terrain can never be dug below
// LAVA_Y, and any tank that ends up sitting in it burns.
export const LAVA_Y = WORLD_H - 300;   // top surface of the lava
export const LAVA_DPS = 9;             // damage per second while a tank touches it
const TERRAIN_FLOOR = LAVA_Y;          // craters bottom out ON the lava, never through it
const CRATER_MUL = 0.8;       // crater/blast visual size; the DAMAGE radius now covers the whole explosion
const DMG_REACH = 1.56;       // tank-damage zone stretch beyond w.radius (2026-07-30, Jordan: bigger
                              // damage zone for every weapon, visuals/craters unchanged; raised
                              // 1.3 -> 1.56 same day: '+20% on top of current'). Applied ONLY
                              // to blastDamage vs tanks — craters, scorch, prop ignition, ruins and
                              // hazard fields keep the visual radius. Mirrored in drawAim's selfBlast.
const SCORCH_MUL = 0.8;       // scorch half-width vs damage radius — same footprint the crater used to have
export const SCORCH_MAX = 40; // hard cap on stored scorch ranges (bounds the wire payload)

// ---- Biomes -----------------------------------------------------------------
// One generator, per-biome constants. `gen` scales the alpine formulas (alpine is
// all 1s so its RNG sequence and output are byte-identical to before); `crater`
// reshapes blast holes (desert digs huge soft bowls, ice shears wide shallow
// sheets); `lavaRaise` lifts the lava floor (volcanic); `ruins` scatters
// indestructible concrete decks that blasts cannot dig through.
export const BIOMES = {
  alpine:   { crater: { wMul: 1.0,  sheet: false }, lavaRaise: 0,
              gen: { base: 0.72, roughMul: 1.0, layerMul: 1.0, ridgeMul: 1.0,
                     pc0: 4, pcR: 4, ph0: 2600, phR: 1500, pwMul: 1.0, sharpP: 0.4,
                     cc0: 3, ccR: 4, dropMul: 1.0 } },
  desert:   { crater: { wMul: 1.45, sheet: false }, lavaRaise: 0,
              gen: { base: 0.74, roughMul: 0.8, layerMul: 1.5, ridgeMul: 0.15,
                     pc0: 2, pcR: 2, ph0: 1300, phR: 900,  pwMul: 1.8, sharpP: 0.0,
                     cc0: 0, ccR: 2, dropMul: 0.5 } },
  ice:      { crater: { wMul: 1.55, sheet: true },  lavaRaise: 0,
              gen: { base: 0.70, roughMul: 0.9, layerMul: 1.1, ridgeMul: 0.5,
                     pc0: 3, pcR: 3, ph0: 2200, phR: 1300, pwMul: 1.2, sharpP: 0.25,
                     cc0: 2, ccR: 3, dropMul: 1.4 } },
  volcanic: { crater: { wMul: 1.0,  sheet: false }, lavaRaise: 2300,
              gen: { base: 0.60, roughMul: 1.15, layerMul: 1.0, ridgeMul: 1.3,
                     pc0: 4, pcR: 4, ph0: 2400, phR: 1600, pwMul: 0.9, sharpP: 0.7,
                     cc0: 4, ccR: 4, dropMul: 1.2 } },
  // The guarded concrete slabs ('indestructible pillars') are RETIRED — Jordan
  // 2026-07-23. The biome keeps its overcast palette; it gets normal bunkers now.
  ruins:    { crater: { wMul: 1.0,  sheet: false }, lavaRaise: 0,
              gen: { base: 0.72, roughMul: 0.7, layerMul: 0.9, ridgeMul: 0.4,
                     pc0: 2, pcR: 3, ph0: 1800, phR: 1100, pwMul: 1.1, sharpP: 0.2,
                     cc0: 1, ccR: 3, dropMul: 0.8 } },
};
export const BIOME_IDS = Object.keys(BIOMES);
export const biomeLavaY = (biome) => LAVA_Y - ((BIOMES[biome] || BIOMES.alpine).lavaRaise || 0);

// ---- Tank hitbox (world units) ---------------------------------------------
// The hitbox is the tank's OUTLINE: a hull/track box topped by a narrower
// turret box, anchored at the tank's ground point (tank.x, tank.y).
// SINGLE SOURCE OF TRUTH for how big a tank is in the world. Derived from the
// client's drawTank() geometry so the hitbox IS the tank you see. drawTank works
// in multiples of `r` screen px; at the game's design zoom band (cam.zoom
// 0.033..0.075) r == TANK_R world units. Body extents in multiples of r, after
// drawTank's LIFT of 0.42r:
//   tracks ±1.33 (up -0.10..0.48) | skirt ±1.26 (..0.60) | hull wedge ±1.35
//   at 0.60 tapering to ±0.99 at 1.00 | turret ±0.76 at 1.00 tapering to
//   ±0.52 at 1.36 | commander hatch ±0.34 up to 1.49
// The tank art is LOCKED. If drawTank's proportions ever change, retune these
// multipliers to match it — never the other way round.
//
// TANK_R is the battle tank's SIZE, and only its size: every number in this
// section, and the muzzle below, is a multiple of it, so changing it scales
// the whole tank uniformly and the art stays locked. It was 240 until update
// 8. The owner asked for battle tanks 15% bigger in every mode (2026-10-07),
// and 240 x 1.15 = 276. One number for every mode on purpose: the WARLORD
// (tank.scale 1.8) and the alien saucers are sized off it too, so they keep
// their proportions to the players' tanks. The client draws its tank at r =
// TANK_R x zoom from its own copy of this number (public/app.js TANK_R, held
// equal to this one by test/house-rules.mjs section 4), and its menu pictures
// of the tank divide by it, so those did not grow. A client built before this
// change (builds 6 and 7) still draws 240 until it updates.
export const TANK_R = 276;
export const TANK_HW  = Math.round(1.35 * TANK_R);   // 373 — widest point: the hull's bottom edge
const TANK_HULL_H     = Math.round(1.00 * TANK_R);   // 276 — hull top above the ground point
const TANK_TUR_HW     = Math.round(0.76 * TANK_R);   // 210 — turret half-width at its base
export const TANK_TOP = Math.round(1.36 * TANK_R);   // 375 — turret roof above the ground point
const TANK_BELOW      = Math.round(0.10 * TANK_R);   //  28 — tracks sit this far below the ground point
const TANK_TRACK_TOP  = Math.round(0.48 * TANK_R);   // 132 — top of the track band
const TANK_TRACK_HW   = Math.round(1.33 * TANK_R);   // 367 — track half-width
const TANK_SKIRT_HW   = Math.round(1.26 * TANK_R);   // 348 — side-skirt half-width
const TANK_HULL_BOT   = Math.round(0.60 * TANK_R);   // 166 — hull wedge bottom edge (widest line)
const TANK_HULL_TOP_HW = Math.round(0.99 * TANK_R);  // 273 — hull half-width at the hull top
const TANK_TUR_TOP_HW = Math.round(0.52 * TANK_R);   // 144 — turret half-width at its roof
const TANK_HAT_HW     = Math.round(0.34 * TANK_R);   //  94 — commander hatch half-width
const TANK_HAT_TOP    = Math.round(1.49 * TANK_R);   // 411 — hatch top above the ground point
// Where the shell leaves the tank. These mirror the CLIENT's drawTank barrel
// geometry (BARREL {ox:0.47, oy:-0.72, len:1.45, brake:0.26} in tank radii, plus
// the 0.42r LIFT) — so the projectile path begins at the DRAWN muzzle tip, not
// the hull centre. Multiplied by tank.scale so an oversized tank's gun reaches
// proportionally further. public/app.js derives the same three numbers the same
// way for its aim line (test/house-rules.mjs section 4 holds them equal).
const BARREL_LEN      = Math.round(1.71 * TANK_R);   // 472 — pivot -> muzzle tip (1.45 r tube + 0.26 r brake)
const BARREL_PIVOT_X  = Math.round(0.47 * TANK_R);   // 130 — pivot sits forward of the hull centre
const TANK_CY         = Math.round(1.14 * TANK_R);   // 315 — turret pivot height above the ground point (0.72 r + 0.42 r LIFT)
// The putter's tee: the ball is struck at turf level this far ahead of the
// tank's ground point, just clear of the hull's widest point (TANK_HW), so it
// grows with the tank. public/app.js's putt pace line starts from the same
// number (house rules section 4).
const PUTT_AHEAD      = Math.round(1.46 * TANK_R);   // 403 — was 350 at the 240 design size
// THE TEE NEVER PASSES THE CUP. When the cup is nearer than PUTT_AHEAD in the
// putt's direction, the ball is struck on the cup itself. The cup catches a
// ball within 190 of it, so a tee more than 190 past the cup starts the ball
// outside the hole, rolling away from it. At the 240 design the tee was 350,
// so it overshot the cup by less than 160 from any lie outside the catch,
// and the ball always started inside it. At 403 a lie 191 to 212 from the cup
// put the tee 191 to 212 past it, and no putt could hole it (update 8 round 2
// review). The cup and its catch stay as they are, because they are the
// course and the scoring, not the tank. Every other putt ends as it did. From
// a lie 213 to 402 from the cup, the 403 tee already started the ball inside
// the catch, where it dropped at once, because the putter's top speed (power
// 100 x 52 x 0.20 = 1,040) is under the cup's 2,200 drop-in speed; struck on
// the cup, it drops the same. A lie at or beyond the tee is struck 403 ahead,
// as before. public/app.js's puttTeeX draws the pace line from the same point.
function puttTeeX(tankX, pdir, cup) {
  const toCup = cup ? (cup.x - tankX) * pdir : -1;
  return toCup >= 0 && toCup < PUTT_AHEAD ? cup.x : tankX + pdir * PUTT_AHEAD;
}

// Silhouette half-width at height `up` above the ground point (world units,
// UNSCALED — callers divide by tank.scale first). -1 = outside vertically.
function tankHalfWidthAt(up) {
  if (up < -TANK_BELOW || up > TANK_HAT_TOP) return -1;
  if (up <= TANK_TRACK_TOP) return TANK_TRACK_HW;                       // tracks + wheels
  if (up < TANK_HULL_BOT) return TANK_SKIRT_HW;                         // side skirts
  if (up <= TANK_HULL_H)                                                // hull wedge taper
    return TANK_HW + (TANK_HULL_TOP_HW - TANK_HW) * (up - TANK_HULL_BOT) / (TANK_HULL_H - TANK_HULL_BOT);
  if (up <= TANK_TOP)                                                   // turret taper
    return TANK_TUR_HW + (TANK_TUR_TOP_HW - TANK_TUR_HW) * (up - TANK_HULL_H) / (TANK_TOP - TANK_HULL_H);
  return TANK_HAT_HW;                                                   // commander hatch cap
}

// tank.scale (default 1) grows the whole outline — the boss mecha is 1.8x.
export function pointHitsTank(x, y, tank) {
  const sc = tank.scale || 1;
  const hw = tankHalfWidthAt((tank.y - y) / sc);   // height above the ground point
  return hw >= 0 && Math.abs(x - tank.x) <= hw * sc;
}

// Distance from a point to the nearest point of the tank outline: clamp the
// height into the silhouette band and the x onto the width at that height.
// The flat segment boundaries are probed too so the convex corners (hull
// bottom edge, hull/turret step, turret/hatch step) are measured exactly.
function distToTank(cx, cy, tank) {
  const sc = tank.scale || 1;
  const dx = Math.abs(cx - tank.x) / sc;
  const up = (tank.y - cy) / sc;
  let best = Infinity;
  const probe = (u) => {
    const hw = tankHalfWidthAt(u);
    if (hw >= 0) best = Math.min(best, Math.hypot(Math.max(0, dx - hw), up - u));
  };
  probe(Math.max(-TANK_BELOW, Math.min(up, TANK_HAT_TOP)));
  probe(TANK_TRACK_TOP); probe(TANK_HULL_BOT); probe(TANK_HULL_H); probe(TANK_TOP);
  return best * sc;
}

export const MOVE_BUDGET = 4500;  // driving distance allowed per turn — generous fuel to reposition
export const MOVE_STEP = 60;      // distance per move tick (fast drive)
export const MAX_HP = 150;        // tanks have health — destroy the enemy to win (no shot limit)
// Placement rules shared by driving (handleMove) and teleporting — one source of
// truth so the two can never drift apart. Tanks are NOT obstacles to each other:
// you may drive or warp clean past an opponent, and may even come to rest on top
// of one. The map edges are the entire rule.
export const EDGE_MARGIN = 200;             // closest a tank may ever sit to either map edge

// ---- Aim range -------------------------------------------------------------
// Degrees, RELATIVE to the tank's facing (dir mirrors x only, so the vertical
// meaning is identical for both seats). 0 = level toward the enemy, 90 = straight
// up, 180 = level backwards, 240 = 60° below backwards, -60 = 60° below forwards.
// [-60, 240] is 300° of travel; the excluded (240, 300) ≡ (-120, -60) is a 60°
// dead cone centred on straight down (270 ≡ -90), so the barrel can never point
// straight at the ground under itself.
export const AIM_MIN = -60;
export const AIM_MAX = 240;

// Fold any number onto [AIM_MIN, AIM_MAX]. Idempotent, NaN-safe, and it splits
// the dead cone at straight-down so each half snaps to the nearer limit.
export function clampAim(a) {
  a = Number(a);
  if (!Number.isFinite(a)) return 45;
  a = (((a + 180) % 360) + 360) % 360 - 180;   // → [-180, 180)
  if (a < AIM_MIN) a += 360;                   // → [-60, 300)
  if (a >= 270) return AIM_MIN;                // past straight-down → forward-down limit
  return Math.max(AIM_MIN, Math.min(AIM_MAX, a));
}

// ---- Weapons ---------------------------------------------------------------
// A modern military arsenal. Each entry is data-driven:
//   shots/spread   — multi-projectile fan
//   split          — bursts at the apex into bomblets
//   airstrike      — the shell is a target beacon; bombers rain a stick of
//                    bombs across where it lands
//   hazard         — every damaging detonation leaves a lingering area effect
//                    (fire / toxic gas) that deals damage over the next turns
//   dig            — detonates deep below the surface (bunker buster)
//   wall           — raises a tall earthwork rampart instead of exploding
//   teleport       — no blast; the firing tank is moved onto the landing point
// `radius` is the DAMAGE radius; craters and blast visuals scale by CRATER_MUL.
export const WEAPONS = [
  { id: 'cannon',   name: 'Cannon',        color: '#ff5a52', ammo: 99,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 25, radius: 750, terrain: 'crater',
    desc: 'Standard HE shell. Reliable, unlimited.' },
  { id: 'mortar',   name: 'Heavy Mortar',  color: '#ffb02e', ammo: 4,   // 4 everywhere: default kit AND draft (see DRAFT_AMMO)
    shots: 1, spread: 0,  speedMul: 1.0, damage: 46, radius: 1300, terrain: 'crater',
    desc: 'Massive HE round. Cracks open the landscape.' },
  { id: 'volley',   name: 'Rocket Volley', color: '#7c6cff', ammo: 3,
    shots: 6, spread: 22, speedMul: 1.0, damage: 9, radius: 450, terrain: 'crater',
    desc: 'Six rockets in a fan. Saturates a whole slope.' },
  { id: 'railgun',  name: 'Railgun',       color: '#3ce88f', ammo: 0,
    shots: 1, spread: 0,  speedMul: 1.7, gravityMul: 0.35, damage: 62, radius: 390, terrain: 'crater',
    pierce: true, proximity: 120,   // flat & fast; punches through terrain and detonates on the ENEMY tank
    desc: 'Supply-drop exclusive. Flat hypervelocity slug that punches through hills.' },
  { id: 'cluster',  name: 'Cluster Bomb',  color: '#ffd23f', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0, radius: 0, terrain: 'none',
    split: { count: 5, spreadSpeed: 450, radius: 570, damage: 14, terrain: 'crater' },
    desc: 'Bursts at the apex into five bomblets.' },
  { id: 'napalm',   name: 'Napalm',        color: '#ff6a3d', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0, radius: 0, terrain: 'none',
    split: { count: 8, spreadSpeed: 760, radius: 630, damage: 7, terrain: 'scorch',
             hazard: { type: 'fire', ms: FIRE_MS, bites: FIRE_BITES, dmg: FIRE_DMG, r: 430 } },
    desc: 'Splashes burning fuel over a wide area — burns the ground black, never moves it.' },
  { id: 'gas',      name: 'Toxic Gas',     color: '#9dde4b', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 5, radius: 660, terrain: 'none',
    hazard: { type: 'gas', ms: 10000, bites: 5, dmg: 6, r: 1400 },  // 6 every 2s for 10s, and it BLANKETS
    // r drives both the damage test (burnTick) and the drawn cloud, so the
    // area you can see is the area that poisons you.
    desc: 'No blast — a lingering cloud that poisons over time.' },
  { id: 'airstrike', name: 'Air Strike',   color: '#54c8ff', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0, radius: 0, terrain: 'none',
    airstrike: { bombs: 5, spacing: 280, damage: 15, radius: 630 },
    desc: 'Fire a beacon — bombers flatten wherever it lands.' },
  { id: 'buster',   name: 'Bunker Buster', color: '#c98a4b', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 30, radius: 1000, terrain: 'crater',
    dig: 0.85,
    desc: 'Burrows before detonating — digs a brutal pit.' },
  { id: 'wall',     name: 'Earthworks',    color: '#8a5a2b', ammo: 3,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0,  radius: 0, terrain: 'wall',
    wall: { h: 2600, w: 560 },
    desc: 'Heaps up a huge mound of dirt. Deals no damage.' },
  { id: 'teleport', name: 'Teleport',      color: '#c86bff', ammo: 2,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0,  radius: 0, terrain: 'none',
    teleport: true,   // on impact the FIRING tank warps to the landing point
    desc: 'Warp to wherever the shell lands. No blast — pick your ground.' },
  { id: 'nuke',     name: 'Tactical Nuke', color: '#b6ff5a', ammo: 1,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 75, radius: 1950, terrain: 'crater',
    hazard: { type: 'gas', ms: 8000, bites: 4, dmg: 5, r: 1000 },
    desc: 'One warhead. Leaves fallout that keeps hurting.' },
  { id: 'minigun',  name: 'Minigun',       color: '#aeb9c9', ammo: 2,
    shots: 14, spread: 7, speedMul: 1.0, damage: 3, radius: 170, terrain: 'crater', burst: true,
    desc: 'Fourteen rounds in one long ripping burst. Death by a thousand cuts.' },
  // ---- WARLORD-7 kit (bossOnly: never in a player's menu or loadout) ---------
  { id: 'b_gatling',   name: 'Shredder Storm',  color: '#ffb84d', ammo: 99, bossOnly: true,
    shots: 10, spread: 9,  speedMul: 1.15, damage: 4, radius: 240, terrain: 'crater', burst: true,
    desc: 'Both arm cannons spin up and hose the slope with tracer.' },
  { id: 'b_hellstorm', name: 'Hellstorm Rack',  color: '#ff9d3d', ammo: 99, bossOnly: true,
    shots: 8, spread: 26, speedMul: 1.0, damage: 8, radius: 500, terrain: 'crater', burst: true,
    desc: 'The back rack empties — finned rockets rain in a rolling chain.' },
  { id: 'b_magma',     name: 'Magma Spew',      color: '#ff6a3d', ammo: 99, bossOnly: true,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0, radius: 0, terrain: 'none',
    split: { count: 5, spreadSpeed: 620, radius: 540, damage: 7, terrain: 'scorch',
             hazard: { type: 'fire', ms: FIRE_MS, bites: FIRE_BITES, dmg: FIRE_DMG, r: 430 } },
    desc: 'Hawks up gobs of reactor slag that burn where they splatter.' },
  { id: 'b_spear',     name: 'Phase Spear',     color: '#8affde', ammo: 99, bossOnly: true,
    shots: 1, spread: 0,  speedMul: 1.8, gravityMul: 0.25, damage: 36, radius: 380, terrain: 'crater',
    pierce: true, proximity: 140, drill: true,
    desc: 'A charged spear that burns a channel through everything it crosses.' },
  { id: 'b_quake',     name: 'Seismic Slam',    color: '#c98a4b', ammo: 99, bossOnly: true,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 26, radius: 1400, terrain: 'crater', dig: 0.5,
    desc: 'A piledriver round that cracks the earth open.' },
  // ---- Horde kit (aiOnly: alien saucers only) --------------------------------
  { id: 'a_plasma', name: 'Plasma Bolt',    color: '#7dff6a', ammo: 99, aiOnly: true,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 14, radius: 620, terrain: 'crater',
    desc: 'Superheated xeno-plasma. Splashes green.' },
  { id: 'a_pods',   name: 'Spore Pods',     color: '#b06bff', ammo: 99, aiOnly: true,
    shots: 1, spread: 0,  speedMul: 1.0, damage: 0, radius: 0, terrain: 'none',
    split: { count: 4, spreadSpeed: 550, radius: 430, damage: 6, terrain: 'crater' },
    desc: 'A pod that bursts into four falling spores.' },
  { id: 'a_lance',  name: 'Phase Lance',    color: '#ff6bf0', ammo: 99, aiOnly: true,
    shots: 1, spread: 0,  speedMul: 1.6, gravityMul: 0.3, damage: 18, radius: 300, terrain: 'crater',
    pierce: true, proximity: 130, drill: true,
    desc: 'A beam that scours a burning trench through the land.' },
  // ---- Artillery Golf (golfOnly: the mode's single weapon) -------------------
  // Golf clubs. Each carries bounce physics: rest = restitution, fric = impact
  // friction, rr = ROLLING-RESISTANCE coefficient (the real-physics roll: the
  // ball keeps rolling, downhill re-accelerates it, and it only rests where
  // friction beats the slope). No caps, no timers — see integrate()'s roll mode.
  { id: 'golfball',  name: 'Iron',            color: '#f4f6f2', ammo: 99, golfOnly: true,
    // speedMul rides the combat power trims in the OPPOSITE direction so golf
    // ballistics never move: 52 × 1.0038 ≈ the original 58 × 0.9 launch speed.
    shots: 1, spread: 0,  speedMul: 1.0038, damage: 0, radius: 0, terrain: 'none',
    // Roll-out retuned again 2026-07-29 pm (Jordan: 'more realistic... roll
    // for longer, the same as a golf ball'). Third notch: fric up, rr down.
    // If you touch rr AGAIN: (1) drawAim's putter pace-line hard-codes the
    // putter rr and must move in lockstep; (2) re-measure the full-send
    // Driver's total sim time against the golf maxT below (100s) — the 8.16
    // tune already reached 49s at rr .085.
    bounce: { rest: 0.45, fric: 0.82, rr: 0.12 },    // bites on the pitch mark, then releases
    desc: 'The honest mid-game club. Flies true, bites on landing.' },
  { id: 'driver',    name: 'Driver',          color: '#ffd23f', ammo: 99, golfOnly: true,
    shots: 1, spread: 0,  speedMul: 1.25, damage: 0, radius: 0, terrain: 'none',
    bounce: { rest: 0.50, fric: 0.88, rr: 0.062 },   // longest carry AND the longest roll-out
    desc: 'Off the tee: maximum carry, and it runs forever on the fairway.' },
  // The Wedge (owner, 2026-10-06: "goes higher, acts like a golf wedge"). Three
  // things make it one, and test/golf_hazards.mjs section 6 pins all three on
  // flat ground at a 45 degree aim and full power:
  //   - BUILT-IN LOFT: the ball leaves on the aim turned toward vertical by
  //     loft.deg (see loftedAngle below), so the same aim flies higher;
  //   - SHORT: speedMul is set so that lofted flight carries about half the
  //     Iron's distance at the same aim;
  //   - BACKSPIN: low restitution, a tangential keep of only fric, and a high
  //     rolling resistance, so it checks up on the pitch mark and stays.
  // rr is NEW here, not a retune of the clubs above: drawAim's putter
  // pace-line does not read it, and the Wedge's full send rests in seconds,
  // far inside the golf maxT (section 6 measures it too).
  { id: 'wedge',     name: 'Wedge',           color: '#e8a467', ammo: 99, golfOnly: true,
    shots: 1, spread: 0,  speedMul: 0.88, damage: 0, radius: 0, terrain: 'none',
    loft: { deg: 25, from: 50 },
    bounce: { rest: 0.12, fric: 0.22, rr: 0.40 },    // stops almost dead where it lands
    desc: 'Launches steeper than you aim: high, short, and it stops almost dead.' },
  { id: 'putter',    name: 'Putter',          color: '#8affde', ammo: 99, golfOnly: true,
    shots: 1, spread: 0,  speedMul: 0.20, damage: 0, radius: 0, terrain: 'none',
    ground: true,                                     // struck along the turf — the ball NEVER lofts
    bounce: { rest: 0.2, fric: 0.9, rr: 0.05 },      // true roll: full power ≈ a 12,000u lag putt
    desc: 'No loft, no drama. Rolls exactly as far as you dare.' },
];

export const WEAPON_BY_ID = Object.fromEntries(WEAPONS.map(w => [w.id, w]));

// THE HEADING A LOFTED CLUB SENDS THE BALL ON, in degrees, from the aim in
// degrees. Only the Wedge carries `loft`; every other weapon gets the aim back
// unchanged, the same number, so its shot does not move by a bit. The ball
// still leaves from the muzzle the barrel is drawn at; only its heading turns.
//
// The aim's ELEVATION (the aim itself, or 180 minus it for an aim past
// straight up) gains loft.deg up to loft.from degrees, and above that the gain
// shrinks in a straight line to nothing at vertical. That taper is the cap:
// the loft alone never takes a ball to or past straight up, so a lofted shot
// always carries forward, and unlike a hard cap it leaves no band of aims that
// all fly the same shot -- every aim still lands somewhere different. Aims
// past 90 are mirrored through the elevation, so a backwards wedge lofts
// toward vertical too. public/app.js's loftedAngleC mirrors this for the aim
// line; test/golf_marker.mjs holds the two to the same answers.
export function loftedAngle(w, angle) {
  const L = w && w.loft;
  if (!L) return angle;
  const back = angle > 90;
  const e = back ? 180 - angle : angle;
  const up = e <= L.from ? e + L.deg : e + (L.deg * (90 - e)) / (90 - L.from);
  return back ? 180 - up : up;
}

// Public weapon info for the client UI (no physics numbers needed there).
// One menu entry — includes the ballistic facts (speed/gravity multipliers,
// pierce, apex-burst) so the client's aim preview can trace the EXACT arc the
// server will integrate.
export function menuEntry(w) {
  return { id: w.id, name: w.name, color: w.color, ammo: w.ammo, desc: w.desc,
           speedMul: w.speedMul, gravityMul: w.gravityMul || 1,
           pierce: !!w.pierce, apex: !!w.split, radius: w.radius || 0,
           ground: !!w.ground,
           // Only a lofted club says so: every combat menu, and so every
           // combat snapshot, stays byte for byte what it was.
           ...(w.loft ? { loft: { deg: w.loft.deg, from: w.loft.from } } : {}) };
}
export function weaponMenu() {
  return WEAPONS.filter(w => !w.bossOnly && !w.golfOnly && !w.aiOnly).map(menuEntry);
}

export function startingAmmo() {
  const a = {};
  for (const w of WEAPONS) if (!w.bossOnly && !w.golfOnly && !w.aiOnly) a[w.id] = w.ammo;
  return a;
}

// Combat-mode loadouts: each player drafts LOADOUT_SIZE weapons from this
// pool, 2 rounds each (see AMMO_BY_ID for the exceptions). STANDARD ISSUE
// regardless of picks: the Cannon (unlimited — every mode except golf) and
// the Tactical Nuke (one). The railgun stays supply-drop exclusive.
export const LOADOUT_SIZE = 5;
export const LOADOUT_POOL = WEAPONS
  .filter(w => !w.bossOnly && !w.golfOnly && !w.aiOnly && w.id !== 'nuke' && w.id !== 'railgun' && w.id !== 'cannon')
  .map(w => w.id);
// Duel / free-for-all run on 5 picks; the long co-op fights — survival waves
// and the WARLORD — hand out 7 (a drawn-out fight needs the deeper bag).
// Golf gets none — the ball is the whole kit. The pool holds 10, so 7 still
// leaves a real choice.
export function loadoutSizeFor(mode) {
  if (mode === 'golf') return 0;
  return (mode === 'aliens' || mode === 'boss') ? 7 : 5;
}
// What golf carries instead: every seat swings the same four clubs, in the
// order a real bag runs by loft. ONE list: the golf snapshot's weapons and
// each golf seat's ammo are both built from it, so a club cannot be in the
// bag on screen and missing from the ammo the dock's chips count.
export const GOLF_BAG = Object.freeze(['driver', 'golfball', 'wedge', 'putter']);
export function validLoadout(picks, n = LOADOUT_SIZE) {
  return Array.isArray(picks) && picks.length === n &&
    new Set(picks).size === n && picks.every(id => LOADOUT_POOL.includes(id));
}
// Rounds a drafted weapon carries. Everything is 2 unless it earns otherwise;
// the Heavy Mortar rides at 4 (Jordan, 8.24) — it is the workhorse arc and two
// shells never covered a ranging shot plus the correction.
export const DRAFT_AMMO_DEFAULT = 2;
export const DRAFT_AMMO = { mortar: 4 };
export const draftAmmoFor = (id) => DRAFT_AMMO[id] ?? DRAFT_AMMO_DEFAULT;

export function loadoutAmmo(picks) {
  const a = {};
  for (const w of WEAPONS) if (!w.bossOnly && !w.golfOnly && !w.aiOnly) a[w.id] = 0;
  for (const id of picks) a[id] = draftAmmoFor(id);
  a.cannon = 99;       // standard issue: the unlimited sidearm, every mode
  a.nuke = 1;          // everyone gets the big one
  a.railgun = 0;       // crate-exclusive, as always
  return a;
}

// ---- Deterministic RNG (for terrain variety) ------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Terrain ---------------------------------------------------------------
// Heightmap: surfaceY[x] for x in 0..WORLD_W. Smaller y = higher ground.
// Colossal alpine maps: rolling octaves + a craggy ridged octave, towering
// Gaussian peaks (some sharp, some broad), and 2..5 true CLIFFS (sigmoid
// elevation steps). Flattened pockets under each tank. Peak height is capped
// so a high-power lob always clears them (verified against SPEED_PER_POWER).
// carveCanyons: combat maps guarantee 1-2 canyons (see the pass near the end).
// Defaults false so golf — and every existing caller and test — is untouched.
export function generateTerrain(seed, n = 2, biome = 'alpine', width = WORLD_W, featMul = 1, carveCanyons = false) {
  // featMul scales FEATURE COUNTS (massifs, canyon steps) with map area — the
  // 48k combat map passes 2 so it reads as more world, not the same world
  // stretched. Golf never passes it, so every hole generates exactly as before.
  const B = (BIOMES[biome] || BIOMES.alpine).gen;
  const floor = biomeLavaY(biome);
  const rng = mulberry32(seed);
  const base = WORLD_H * B.base; // surface baseline; peaks rise into the sky above, valleys drop below
  const terrain = new Array(width + 1);
  const rough = (0.7 + rng() * 0.45) * B.roughMul;  // per-map ruggedness

  // BIG rolling relief — broad, deep valleys and rises (retuned for the 24k map).
  const layers = [
    { a: (230 + rng() * 250) * rough * B.layerMul, f: 0.00020 + rng() * 0.00016, p: rng() * 6.2832 }, // huge broad valleys
    { a: (150 + rng() * 175) * rough * B.layerMul, f: 0.00060 + rng() * 0.00045, p: rng() * 6.2832 }, // medium valleys
    { a: (80  + rng() * 100) * rough, f: 0.00160 + rng() * 0.00120, p: rng() * 6.2832 }, // hills
    { a: (40  + rng() * 55)  * rough, f: 0.00440 + rng() * 0.00320, p: rng() * 6.2832 }, // detail
  ];
  // Craggy ridged octave — sharp crests / canyon edges, like real eroded rock.
  const ridge = { a: (110 + rng() * 140) * rough * B.ridgeMul, f: 0.0011 + rng() * 0.0009, p: rng() * 6.2832 };

  const peakCount = Math.round((B.pc0 + Math.floor(rng() * B.pcR)) * featMul);   // distinct massifs (space between = valleys/canyons)
  const peaks = [];
  for (let i = 0; i < peakCount; i++) {
    peaks.push({
      cx: width * (0.20 + rng() * 0.60),           // central band, well clear of both tanks
      h: B.ph0 + rng() * B.phR,                    // biome-scaled massif height
      w: width * (0.050 + rng() * 0.100) * B.pwMul,
      sharp: rng() < B.sharpP,                     // some peaks are jagged spires
    });
  }

  const cliffCount = Math.round((B.cc0 + Math.floor(rng() * Math.max(1, B.ccR))) * featMul);   // canyon walls (deep elevation steps)
  const cliffs = [];
  for (let i = 0; i < cliffCount; i++) {
    cliffs.push({
      cx: width * (0.16 + rng() * 0.68),
      drop: (400 + rng() * 800) * B.dropMul * (rng() < 0.5 ? 1 : -1),
      w: 70 + rng() * 130,                         // steepness of the step (steeper = more canyon-like)
    });
  }

  for (let x = 0; x <= width; x++) {
    let y = base;
    for (const L of layers) y += Math.sin(x * L.f + L.p) * L.a;
    y -= Math.pow(1 - Math.abs(Math.sin(x * ridge.f + ridge.p)), 3) * ridge.a;
    // Peaks take the TALLEST nearby peak (max), not the sum — otherwise
    // overlapping wide peaks stack and slam into the ceiling as flat mesas.
    let lift = 0;
    for (const pk of peaks) {
      const d = Math.abs(x - pk.cx) / pk.w;
      lift = Math.max(lift, pk.h * (pk.sharp ? Math.exp(-Math.pow(d, 1.35)) : Math.exp(-d * d)));
    }
    y -= lift;
    for (const cl of cliffs) {
      y += cl.drop / (1 + Math.exp(-(x - cl.cx) / cl.w)) - cl.drop / 2;
    }
    terrain[x] = clampY(y, floor);
  }

  // CANYON GUARANTEE (8.41). The layered noise above is unbiased, so a minority
  // of seeds produce a broadly flat map — playable, but a dull, samey duel with
  // no cover to fight around and nothing to shoot over. Combat maps therefore
  // get 1-2 real canyons cut into them, and a map that came out flat gets the
  // deeper end of the range. Golf never asks for this: its holes are authored
  // around a designed lie, and a surprise ravine through the fairway would wreck
  // the par. Carved BEFORE the spawn pockets are flattened, so that pass repairs
  // any rim a canyon left under a tank.
  if (carveCanyons) {
    const spawns = pickSpawns(seed, n, width).slice().sort((a, b) => a - b);
    const first = spawns[0], last = spawns[spawns.length - 1];

    // Canyons go BETWEEN the outermost tanks. That is the only ground the
    // players see at battle zoom and the only ground they fight over, so a
    // ravine carved out at x=40,000 does nothing for a duel happening at
    // 12,000-20,000. Measured before this change: 69% of seeds had no canyon
    // deeper than 1,400u between the tanks, which is the "too flat" complaint.
    const pad = 2600;                              // never cut next to a spawn
    const bandA = first + pad, bandB = last - pad;
    const span = bandB - bandA;

    if (span > 3000) {
      // Two canyons whenever there is room for them to read as separate
      // features rather than one shapeless pit.
      const count = span > width * 0.22 ? 2 : 1;
      const placed = [];
      for (let i = 0; i < count; i++) {
        // Width FIRST, because the clearance a spawn needs depends on it.
        // Guarding only the centre let a rim reach 856u from a tank (measured)
        // against a 2,600 guard. And clearing only the band edges protected
        // nothing in a 4-player free-for-all, where the middle spawns sit
        // inside the band — those tanks could have started in a ravine wall.
        const halfW = Math.min(span * 0.30, width * (0.024 + rng() * 0.020));
        const clear = halfW + 1400;                // rim must miss every spawn
        let cx = null;
        for (let tries = 0; tries < 80 && cx === null; tries++) {
          const c = bandA + rng() * span;
          const okSpawn = spawns.every(sx => Math.abs(sx - c) > clear);
          const okOther = placed.every(px => Math.abs(px - c) > span * 0.34);
          if (okSpawn && okOther) cx = c;
        }
        if (cx === null) continue;                 // crowded map: fewer canyons
        placed.push(cx);

        // Deep enough to be cover and an obstacle, not a dimple: a tank is
        // ~375u tall (TANK_TOP), so 1,600-2,500 is several tank heights of wall.
        const depth = 1600 + rng() * 900;
        const x0 = Math.max(0, Math.floor(cx - halfW));
        const x1 = Math.min(width, Math.ceil(cx + halfW));
        for (let x = x0; x <= x1; x++) {
          const u = Math.abs(x - cx) / halfW;               // 0 centre, 1 rim
          if (u > 1) continue;
          // Cosine bell, squared toward the middle: steeper walls and a
          // flatter floor than a plain bell, which is what reads as a canyon
          // rather than a bowl. No seam at the rim either way.
          const bell = 0.5 * (1 + Math.cos(Math.PI * u));
          terrain[x] = clampY(terrain[x] + depth * Math.pow(bell, 0.72), floor);
        }
      }
    }
  }

  // flatten a pocket wherever each tank will spawn
  for (const sx of pickSpawns(seed, n, width)) flattenZone(terrain, sx, 700);
  smooth(terrain, 1);
  return terrain;
}

// Scatter trees across the slopes — well spaced (min gap), not near the
// tanks, not on sheer walls. Sent to clients once; a tree whose ground gets
// blasted away dies.
export function generateTrees(terrain, seed, n = 2, cap = 240, tries = 11000) {
  const rng = mulberry32((seed ^ 0x5eed) >>> 0);
  const spawns = pickSpawns(seed, n);                             // keep the tank pockets clear of trees
  const CLEAR = n >= 3 ? 1100 : 1400;                             // smaller pockets when the map is busier
  const trees = [];
  const MIN_GAP = 85;                                             // world units between trees
  for (let i = 0; i < tries && trees.length < cap; i++) {
    const x = Math.round(600 + rng() * (terrain.length - 1 - 1200));
    if (spawns.some(sx => Math.abs(x - sx) < CLEAR)) continue;      // keep tank pockets clear
    const slope = Math.abs(surfaceAt(terrain, x + 25) - surfaceAt(terrain, x - 25));
    if (slope > 85) continue;                                     // too steep for trees
    if (trees.some(t => Math.abs(t.x - x) < MIN_GAP)) continue;   // keep them spaced out
    trees.push({ x, y0: Math.round(surfaceAt(terrain, x)), s: 0.7 + rng() * 0.5 });
  }
  trees.sort((a, b) => a.x - b.x);
  return trees;
}

function clampY(y, floor = TERRAIN_FLOOR) { return Math.max(TERRAIN_TOP, Math.min(floor, y)); }

function flattenZone(terrain, cx, half) {
  const x0 = Math.max(0, Math.round(cx - half)), x1 = Math.min(terrain.length - 1, Math.round(cx + half));
  let sum = 0, cnt = 0;
  for (let x = Math.round(cx) - 40; x <= Math.round(cx) + 40; x++) {
    if (x >= 0 && x <= terrain.length - 1) { sum += terrain[x]; cnt++; }
  }
  const level = sum / cnt;
  for (let x = x0; x <= x1; x++) {
    const w = Math.max(0, 1 - Math.abs(x - cx) / half); // 1 at center → 0 at edge
    terrain[x] = terrain[x] * (1 - w) + level * w;
  }
}

function smooth(terrain, passes) {
  for (let p = 0; p < passes; p++) {
    for (let x = 1; x < terrain.length - 1; x++) {
      terrain[x] = (terrain[x - 1] + terrain[x] * 2 + terrain[x + 1]) / 4;
    }
  }
}

export function surfaceAt(terrain, x) {
  if (x <= 0) return terrain[0];
  const xMax = terrain.length - 1;
  if (x >= xMax) return terrain[xMax];
  const i = Math.floor(x), f = x - i;
  return terrain[i] * (1 - f) + terrain[i + 1] * f;
}

// Random spawn positions, deterministic from the seed. Player 0 always lands in
// the LEFT half and player 1 in the RIGHT half (matching the scoreboard sides),
// and they're always at least a quarter of the map apart. Terrain flattening,
// tree placement and the tanks all call this so they agree on the pockets.
export function pickSpawns(seed, n = 2, width = WORLD_W) {
  const rng = mulberry32((seed ^ 0x5adf00d) >>> 0);
  const margin = 1600;                       // keep clear of the map edges
  const slot = (width - 2 * margin) / n;     // one lane per player
  const jitter = slot * 0.22;                // guarantees a slot*0.56 neighbour gap
  const xs = [];
  for (let i = 0; i < n; i++) {
    xs.push(Math.round(margin + slot * (i + 0.5) + (rng() * 2 - 1) * jitter));
  }
  // Duel guarantee: max 45° range at full power is ~30,044. Cap the gap at
  // 20,000 so the opening exchange has real headroom — a 26k cap left only
  // knife-edge p93-100 solutions that the bots' aim jitter dropped into the
  // doubled massifs (24% of seeds), and pinned every human first shot to the
  // top tenth of the power dial. 12.5k-20k keeps the '2x bigger' feel (old map
  // dealt 5.8k-15k) with the whole arena around it to drive and flank in.
  if (n === 2) {
    const over = (xs[1] - xs[0]) - 20000;
    if (over > 0) { xs[0] += Math.round(over / 2); xs[1] -= Math.round(over / 2); }
  }
  return xs;
}

// Tanks carry `alive` so the shot integrator, blast damage and the burn tick can all
// skip destroyed wrecks without a second parallel array.
export function spawnTanks(terrain, seed, n = 2) {
  return pickSpawns(seed, n).map(x => ({ x, y: surfaceAt(terrain, x), alive: true }));
}

function settle(terrain, tanks) {
  for (const t of tanks) t.y = surfaceAt(terrain, t.x);
}

// ---- Teleport ---------------------------------------------------------------
// Move the FIRING tank onto the point its shell landed on. Authoritative: it
// mutates state.tanks, so simulateShot's `tanks` payload (and therefore both
// clients) carries the new position. Obeys exactly the same placement rules as
// driving (handleMove): clamped to the map edges, and nothing else. A warp may
// land PAST an opponent, or on top of one.
//
// LAVA: deliberately NOT special-cased. Terrain floors out ON the lava
// (TERRAIN_FLOOR === LAVA_Y), so a nuke pit really can bottom out there, and
// burnTick already cooks anything sitting at y >= LAVA_Y - 4. Letting the warp
// land you in it keeps the weapon a genuine risk/reward call and needs no new
// state; blocking it would mean inventing a "teleport refused" outcome both
// clients would have to replay.
// How far seat `by` may legally travel, by driving OR teleporting. Tanks are NOT
// obstacles: you may drive or warp straight past an opponent, so the map edges
// are the whole rule. Seats therefore do NOT stay ordered left→right after spawn
// — pickSpawns lays them out L→R and nothing may assume it still holds. Kept as
// a function with the same signature and the same [lo, hi] shape so teleportTank
// here and handleMove in server.js still share one source of truth and can never
// disagree; `tanks`/`by` are deliberately unused, and are the hook if a future
// placement rule ever needs to consult the other tanks again.
export function laneBounds(tanks, by) {
  return [EDGE_MARGIN, WORLD_W - EDGE_MARGIN];
}

export function teleportTank(state, by, landX) {
  const tank = state.tanks[by];
  const fromX = tank.x, fromY = tank.y;
  const [lo, hi] = laneBounds(state.tanks, by);
  const nx = hi < lo ? fromX : Math.max(lo, Math.min(hi, landX));   // guard: no legal ground
  tank.x = nx;
  tank.y = surfaceAt(state.terrain, nx);      // settle() re-derives this anyway
  return {
    seat: by,
    from: [round1(fromX), round1(fromY)],
    to: [round1(tank.x), round1(tank.y)],
    lava: tank.y >= (state.lavaY ?? LAVA_Y) - 4,   // landed in the lava — the burn will bite
    fizzle: Math.abs(nx - fromX) < 1,         // clamped back onto itself — warp in place
  };
}

// Deform terrain. 'crater' removes ground, 'dirt' mounds it, 'wall' raises a
// tall Gaussian rampart (Earthworks).
// opt: { floor  — this match's lava top (volcanic raises it),
//        guard  — per-column y caps digging may never pass (ruins concrete),
//        wMul   — crater width multiplier (desert bowls, ice sheets),
//        sheet  — flat-bottomed shear instead of a hemisphere (ice) }
// Exported for the World Boss (spec 5.7 item 7). There a shell's crater is not
// dug when it is fired: the server and every client dig it, with this same
// function, when the shell arrives, so a shell fired before an earlier one
// lands flies over the ground as it was at its own fire time, everywhere
// alike. Exporting it changes nothing about how it digs.
export function deform(terrain, cx, cy, r, mode, wall, opt = {}) {
  const floor = opt.floor ?? TERRAIN_FLOOR;
  if (mode === 'wall' && wall) {
    const span = Math.ceil(wall.w * 3);
    const x0 = Math.max(0, Math.floor(cx - span)), x1 = Math.min(terrain.length - 1, Math.ceil(cx + span));
    for (let x = x0; x <= x1; x++) {
      const d = (x - cx) / wall.w;
      // Math.max(WALL_TOP, …): a rampart may never crest above WALL_TOP, so the
      // "fire it at your own feet and ride the mound up" ladder tops out with the
      // tank still inside the world. Ground below WALL_TOP is unaffected.
      const target = Math.max(WALL_TOP, cy - wall.h * Math.exp(-d * d));
      terrain[x] = clampY(Math.min(terrain[x], target), floor);
    }
    return;
  }
  const rw = r * (opt.wMul || 1);
  const x0 = Math.max(0, Math.floor(cx - rw));
  const x1 = Math.min(terrain.length - 1, Math.ceil(cx + rw));
  let dug = 0;                                          // deepest cut this blast actually made
  for (let x = x0; x <= x1; x++) {
    const dx = x - cx;
    if (Math.abs(dx) > rw) continue;
    let dy = Math.sqrt(rw * rw - dx * dx) * (r / rw);   // widen without deepening
    if (opt.sheet) dy = Math.min(dy, rw * 0.30);        // ice shears off in a flat sheet
    if (mode === 'crater') {
      const before = terrain[x];
      let v = Math.max(terrain[x], cy + dy);            // can only lower ground
      // Indestructible concrete: digging can never pass the deck. Piling dirt on
      // top ('dirt'/'wall') is unaffected.
      if (opt.guard && opt.guard[x]) v = Math.min(v, opt.guard[x]);
      terrain[x] = clampY(v, floor);
      const cut = terrain[x] - before;                  // >0 = ground removed here
      if (cut > dug) dug = cut;
    } else if (mode === 'dirt') terrain[x] = clampY(Math.min(terrain[x], cy - dy), floor);
  }

  // EJECTA RIM. A bowl alone reads as a scoop taken out of the hill; what makes
  // a hole look like a CRATER is the ring of thrown-up spoil around its lip. The
  // bowl above is left exactly as it was (so digging depth, bunker-busting and
  // every damage number are unchanged) and the rim is purely additive.
  //
  // Gated on `dug > 0`: an airburst that never reached the ground excavates
  // nothing, and must not conjure a mound out of clear air. Height scales with
  // how much was actually excavated, so a graze gets a lip and a nuke gets a
  // ridge. Capped, and clamped to WALL_TOP like the Earthworks rampart, so
  // repeatedly shelling one spot can never be ridden upward as a ladder.
  if (mode === 'crater' && dug > 0) {
    const inner = rw, outer = rw * 1.5;
    const peak = Math.min(r * 0.15, dug * 0.4);
    const rx0 = Math.max(0, Math.floor(cx - outer));
    const rx1 = Math.min(terrain.length - 1, Math.ceil(cx + outer));
    for (let x = rx0; x <= rx1; x++) {
      const ax = Math.abs(x - cx);
      if (ax < inner || ax > outer) continue;
      const u = (ax - inner) / (outer - inner);         // 0 at the lip, 1 at the outer fade
      const lift = peak * 0.5 * (1 + Math.cos(Math.PI * u));   // crest at the lip, smooth to nothing
      terrain[x] = clampY(Math.max(WALL_TOP, terrain[x] - lift), floor);
    }
  }
}

// ---- Lingering hazards (fire / toxic gas) -----------------------------------
// Ticked once after every shot: any tank inside a hazard takes its per-turn
// damage; the hazard's owner scores those points when the victim is the enemy.
// `now` is passed in (never read from the clock here) so this stays pure: fire
// expires on wall-clock, gas expires on turns, and the two never touch.
export function tickHazards(hazards, tanks, now = 0) {
  const n = tanks.length;
  const dmgTaken = new Array(n).fill(0);
  const points = new Array(n).fill(0);
  for (const h of hazards) {
    if (h.until != null) continue;            // real-time (fire) — turns mean nothing to it
    for (let ti = 0; ti < n; ti++) {
      if (tanks[ti].alive === false) continue;
      if (distToTank(h.x, h.y, tanks[ti]) <= h.r) {
        dmgTaken[ti] += h.dpt;
        if (h.owner !== ti) points[h.owner] += h.dpt;
      }
    }
    h.turnsLeft--;
  }
  return {
    dmgTaken, points,
    alive: hazards.filter(h => (h.until != null ? h.until > now : h.turnsLeft > 0)),
  };
}

// Real-time damage-over-time: one tick of the 5-second burn. Every fire/gas
// hazard damages any tank standing inside it by its per-second `dps`.
// GAS clouds damage any tank standing inside them by their per-second `dps`, and
// the lava floor cooks anything sitting in it. FIRE is NOT here — it runs on its
// own 2-second clock in fireDamage() and does not hold the turn open.
export function burnTick(hazards, tanks, lavaY = LAVA_Y) {
  const n = tanks.length;
  const dmg = new Array(n).fill(0);
  for (const h of hazards) {
    if (h.until != null) continue;   // fire — handled by fireDamage()
    if (!h.dps) continue;
    for (let ti = 0; ti < n; ti++) {
      if (tanks[ti].alive === false) continue;
      if (distToTank(h.x, h.y, tanks[ti]) <= h.r) dmg[ti] += h.dps;
    }
  }
  // The lava floor cooks anything standing in it.
  for (let ti = 0; ti < n; ti++) {
    if (tanks[ti].alive === false) continue;
    if (tanks[ti].y >= lavaY - 4) dmg[ti] += LAVA_DPS;
  }
  return dmg;
}

// One 2-second BITE of fire. Every fire hazard spends one of its FIRE_BITES and
// burns anything standing in it for FIRE_DMG. Overlapping patches deliberately
// do NOT stack (`=`, not `+=`): standing in fire is standing in fire, so an
// 8-bomblet napalm still only does 8 per bite, 24 over its 6-second life.
export function fireDamage(hazards, tanks, exempt) {
  const n = tanks.length;
  const dmg = new Array(n).fill(0);
  for (const h of hazards) {
    if (h.until == null || !(h.bites > 0)) continue;
    h.bites--;
    const bite = h.dmg || FIRE_DMG;
    for (let ti = 0; ti < n; ti++) {
      if (tanks[ti].alive === false) continue;
      if (exempt && exempt(h.owner, ti)) continue;   // e.g. no friendly fire in Boss Fight
      // Overlapping clouds take the WORST bite, they don't stack — standing in
      // fire is standing in fire, gas on top doesn't double-cook you.
      if (distToTank(h.x, h.y, tanks[ti]) <= h.r) dmg[ti] = Math.max(dmg[ti], bite);
    }
  }
  return dmg;
}

// ---- Shot simulation -------------------------------------------------------
// state: { terrain, tanks }. shot: { by, weapon, angle (AIM_MIN..AIM_MAX), power (0..100) }
// Returns a fully resolved shot the clients replay verbatim, plus any new
// lingering hazards this shot created. Each projectile carries an optional
// `delay` (playback points to wait) so bomblets/bombs animate in sequence.
export function simulateShot(state, shot) {
  const w = WEAPON_BY_ID[shot.weapon] || WEAPON_BY_ID.cannon;
  const by = shot.by;
  // Facing is server state (room.facing[seat]), not seat parity — in a free-for-all a
  // tank may be turned either way.
  const dir = shot.dir === -1 ? -1 : 1;
  const power = Math.max(1, Math.min(100, Number.isFinite(Number(shot.power)) ? Number(shot.power) : 60));
  const angle = clampAim(shot.angle);
  const speed = power * SPEED_PER_POWER * w.speedMul;
  const gravMul = w.gravityMul || 1;   // railgun ≈ flat; every other weapon shares one trajectory
  const tank = state.tanks[by];
  const damageDealt = new Array(state.tanks.length).fill(0);
  const projectiles = [];
  SIM_SOLIDS = [
    ...(state.props || []).filter(p => p.kind === 'barrel').map(p => ({ kind: 'barrel', x: p.x, y: p.y, ref: p })),
    ...(state.crates || []).map(c => ({ kind: 'crate', x: c.x, y: c.y })),
  ];
  if (!SIM_SOLIDS.length) SIM_SOLIDS = null;
  const newHazards = [];
  const newScorches = [];
  const propEvents = [];
  // Per-match deform flavour: biome crater shape + lava floor + ruins guard.
  const fx = {
    floor: state.lavaY ?? TERRAIN_FLOOR,
    guard: state.guard || null,
    ...((BIOMES[state.biome] || BIOMES.alpine).crater),
  };

  // ---- The World Boss options (spec 5.7) ----
  // The World Boss fight flies its shells through this same function, so the
  // server, every client and the tuning harness agree on every path. It needs
  // four things no other mode does, and each is optional: absent, the value
  // below is exactly what this function did before, so the duel, the
  // free-for-all, Boss Fight, Aliens and Golf are unchanged to the byte.
  // test/game_core_wb.mjs holds every weapon to hashes recorded before these
  // lines were written.
  //   gravityMul  the arena's own gravity (the Lunar Rim flies at 0.42). It
  //               multiplies every projectile's, and a weapon's own
  //               gravityMul (the Railgun's 0.35) still applies on top.
  //               Default 1.
  //   wells       [{x, y, g, r}]: the Black Sun pulls every shell in flight
  //               toward (x, y) at g while the shell is within r. Default none.
  //   bounds      {w, h}, the world's size, read where this function used to
  //               read WORLD_W and WORLD_H: the bottom exit and the Air
  //               Strike's bomber clamp. The World Boss world is 49,800 by
  //               5,520; the left and right exits already use the terrain's
  //               own length. Default {w: WORLD_W, h: WORLD_H}.
  //   intercept   (x, y, i, p) => null | 'burst' | 'vanish', asked at every
  //               sampled point of every projectile (see integrate). The fight
  //               stops a shell on the boss or a minion ('burst', in the air)
  //               or loses it down a roof gap ('vanish'). Default none.
  const wbGrav = Number.isFinite(state.gravityMul) ? state.gravityMul : 1;
  const wbWells = state.wells && state.wells.length ? state.wells : null;
  const wbW = state.bounds && Number.isFinite(state.bounds.w) ? state.bounds.w : WORLD_W;
  const wbH = state.bounds && Number.isFinite(state.bounds.h) ? state.bounds.h : WORLD_H;
  const intercept = typeof state.intercept === 'function' ? state.intercept : null;
  // What every integrate() call of this shot shares: the options above and,
  // for the interceptor, where this projectile starts in the shot's playback
  // (`offset`, its `delay`) and the index it will have in `projectiles` (`p`).
  // Every branch below pushes a projectile straight after its own integrate()
  // returns, so that index is projectiles.length at the call (the plan's R2).
  // A gravity of x1 and the usual floor are what integrate() always used.
  const flight = (opts, offset) => {
    opts.gravMul = (opts.gravMul || 1) * wbGrav;
    opts.worldH = wbH;
    if (wbWells) opts.wells = wbWells;
    if (intercept) { opts.intercept = intercept; opts.offset = offset; opts.p = projectiles.length; }
    return opts;
  };
  // With an interceptor, and only then, each projectile records how its flight
  // ended, the number of its last point in its own path, and the blast it
  // made (the plan's R1: no other mode's JSON grows a key). The World Boss
  // server settles each projectile when it arrives, long after this function
  // has returned (spec 5.7, "At arrival"), and needs all three to do it.
  //   end    'ground'  it hit the ground, or something standing on it
  //          'burst'   it burst in the air: on the interceptor's word, or a
  //                    splitting shell opening at its apex
  //          'vanish'  the interceptor lost it down a roof gap
  //          'exit'    it left the world, or was still in the air when the
  //                    flight cap ran out
  //   blast  {dmg, r, dig}: the damage and the damage radius its detonation
  //          used, and the extra depth a Bunker Buster digs below the point.
  //          All zero for a projectile that made no blast.
  const ended = (proj, fp, blast) => {
    if (!intercept) return proj;
    proj.end = fp.burst || fp.apex ? 'burst' : fp.vanish ? 'vanish' : (fp.hit || fp.rest) ? 'ground' : 'exit';
    proj.endIndex = proj.path.length - 1;
    proj.blast = blast || { dmg: 0, r: 0, dig: 0 };
    return proj;
  };
  // The same depth boom() adds for `dig` below, so blast.dig is the crater it dug.
  const blastOf = (rDmg, dmg, dig) => ({ dmg, r: rDmg, dig: dig ? rDmg * CRATER_MUL * dig : 0 });

  // NOTHING on the field is immortal. Concrete slabs guard against digging only
  // while they stand: enough battering (170 health) crumbles one — its guard
  // columns clear and the deck collapses into a crater.
  const batterRuins = (x, y, rDmg, dmg) => {
    if (!state.ruins || dmg <= 0) return;
    for (const s of state.ruins) {
      if (s.alive === false) continue;
      const cx2 = (s.a + s.b) / 2, hw = (s.b - s.a) / 2;
      const d = Math.max(0, Math.abs(x - cx2) - hw);
      const reach = rDmg + 200;
      if (d > reach) continue;
      s.hp -= Math.max(0, dmg * (1 - d / reach));
      if (s.hp <= 0) {
        s.alive = false;
        if (state.guard) for (let gx = s.a; gx <= s.b; gx++) state.guard[gx] = 0;
        propEvents.push({ kind: 'slab', x: round1(cx2), y: round1(s.top) });
        deform(state.terrain, cx2, s.top + 80, hw * 1.15, 'crater', null, fx);
      }
    }
  };

  // Chain-reaction props. A damaging blast cooks off any fuel barrel it touches
  // (whose own blast can cook the next one — the queue is the recursion, bounded
  // by the prop count because a barrel dies BEFORE its blast) and batters
  // bunkers, whose raised deck collapses into a crater when they give way.
  const igniteProps = (x, y, rDmg, dmg) => {
    if (!state.props || dmg <= 0) return;
    for (const p of state.props) {
      if (!p.alive) continue;
      const d = Math.hypot(x - p.x, y - (p.y - 120));
      if (p.kind === 'barrel') {
        if (d <= rDmg * 0.9 + 180) {
          p.alive = false;
          propEvents.push({ kind: 'barrel', x: round1(p.x), y: round1(p.y) });
          boom(p.x, p.y - 60, BARREL_R, 'crater', BARREL_DMG, {});
        }
      } else if (p.kind === 'bunker') {
        if (d <= rDmg + p.w) {
          p.hp -= Math.max(0, dmg * (1 - Math.min(1, d / Math.max(1, rDmg + p.w))));
          if (p.hp <= 0) {
            p.alive = false;
            propEvents.push({ kind: 'bunker', x: round1(p.x), y: round1(p.deck) });
            deform(state.terrain, p.x, p.deck + 60, p.w * 1.25, 'crater', null, fx);
          }
        }
      }
    }
  };

  // rDmg = damage radius. Craters + blast visuals use rDmg * CRATER_MUL.
  const boom = (x, y, rDmg, kind, dmg, opts = {}) => {
    // noCrater: an air burst (the World Boss interceptor's 'burst', spec 5.7
    // item 5) deals its splash, but it never reached the ground, so it raises
    // no rampart, digs no crater and leaves no scorch. Every other blast does
    // to the ground exactly what its kind says.
    const ground = opts.noCrater ? 'none' : kind;
    if (ground === 'wall') deform(state.terrain, x, surfaceAt(state.terrain, x), 0, 'wall', opts.wall, fx);
    else if (ground === 'scorch') {
      // Fire BURNS the ground — it never moves it. Record a surface scorch range;
      // the terrain heightmap is left completely untouched.
      const sr = Math.max(60, rDmg * SCORCH_MUL);
      newScorches.push({ a: round1(x - sr), b: round1(x + sr) });
    }
    else if (ground !== 'none') {
      const cy = y + (opts.dig ? rDmg * CRATER_MUL * opts.dig : 0);   // bunker buster digs deep
      deform(state.terrain, x, cy, rDmg * CRATER_MUL, kind, null, fx);
    }
    if (dmg > 0) for (let ti = 0; ti < state.tanks.length; ti++) {
      if (state.tanks[ti].alive === false) continue;      // wrecks take no further damage
      damageDealt[ti] += blastDamage(x, y, rDmg * DMG_REACH, dmg, state.tanks[ti]);
    }
    igniteProps(x, y, rDmg, dmg);
    batterRuins(x, y, rDmg, dmg);
    if (opts.hazard) {
      const hz = opts.hazard;
      const rec = { type: hz.type, x: round1(x), y: round1(y), r: hz.r };
      // REAL-TIME hazard (fire): carries a duration + a bite budget. The server
      // stamps `until` from its own clock when it adopts the hazard, so this
      // function stays pure and clock-free.
      if (hz.ms) { rec.ms = hz.ms; rec.bites = hz.bites; rec.dmg = hz.dmg || FIRE_DMG; }
      // TURN-BASED hazard (gas): unchanged.
      else { rec.turnsLeft = hz.turns; rec.dpt = hz.dpt; rec.dps = hz.dps || 0; }
      newHazards.push(rec);
    }
  };
  const det = (x, y, rDmg, kind, hazardType) => ({
    x: round1(x), y: round1(y),
    r: (kind === 'none' || kind === 'wall') ? Math.max(20, rDmg) : Math.round(rDmg * CRATER_MUL),
    kind, color: w.color, hz: hazardType || null,
  });
  // The detonation where projectile fp ended. An air burst keeps its weapon's
  // blast and is marked noCrater, so whatever draws it knows the ground below
  // was not touched; nothing but the World Boss interceptor ever bursts one.
  const detAt = (fp, rDmg, kind, hazardType) => {
    const d = det(fp.x, fp.y, rDmg, kind, hazardType);
    if (fp.burst) d.noCrater = true;
    return d;
  };

  let golfOut;
  const nSub = w.shots;
  for (let i = 0; i < nSub; i++) {
    const off = nSub === 1 ? 0 : (-w.spread / 2 + (w.spread * i) / (nSub - 1));
    const rad = ((angle + off) * Math.PI) / 180;
    // The heading: the aim itself for everything but a lofted club (the
    // Wedge), which turns it toward vertical. The muzzle below stays on `rad`,
    // where the barrel is drawn.
    const lrad = (loftedAngle(w, angle + off) * Math.PI) / 180;
    const vx = Math.cos(lrad) * speed * dir;
    const vy = -Math.sin(lrad) * speed;
    const sc = tank.scale || 1;
    const ox = tank.x + dir * BARREL_PIVOT_X * sc + Math.cos(rad) * dir * BARREL_LEN * sc;
    const oy = (tank.y - TANK_CY * sc) - Math.sin(rad) * BARREL_LEN * sc;

    // A shell the World Boss interceptor lost down a roof gap ('vanish') ends
    // with a 'none' record where it went, and no blast. Only the interceptor
    // makes one, so no other mode ever sees it.
    if (w.split) {
      const fp = integrate(state.terrain, state.tanks, ox, oy, vx, vy, flight({ stopAtApex: true, by }, 0));
      if (fp.apex) {
        projectiles.push(ended({ path: fp.path, det: det(fp.x, fp.y, 20, 'none'), delay: 0 }, fp)); // burst puff
        const parentLen = fp.path.length;
        const s = w.split;
        for (let k = 0; k < s.count; k++) {
          const frac = s.count === 1 ? 0.5 : k / (s.count - 1);
          const cvx = fp.vx * 0.45 + (frac * 2 - 1) * s.spreadSpeed;
          const cf = integrate(state.terrain, state.tanks, fp.x, fp.y, cvx, -40, flight({}, parentLen));
          let cdet = null;
          if (cf.hit) {
            cdet = detAt(cf, s.radius, s.terrain, s.hazard ? s.hazard.type : null);
            boom(cf.x, cf.y, s.radius, s.terrain, s.damage, { hazard: s.hazard, noCrater: cf.burst });
          } else if (cf.vanish) cdet = det(cf.x, cf.y, 0, 'none');
          projectiles.push(ended({ path: cf.path, det: cdet, delay: parentLen }, cf, cf.hit && blastOf(s.radius, s.damage)));
        }
      } else {
        // Burst on contact too — a flat/downhill shot that never reaches apex used
        // to pay out a single bomblet's damage instead of the whole payload.
        // A shell the World Boss interceptor bursts on the boss is a contact
        // too, so its bomblets open there; one that vanished has none.
        projectiles.push(ended({ path: fp.path, det: det(fp.x, fp.y, 20, 'none'), delay: 0 }, fp));
        if (fp.hit) {
          const parentLen = fp.path.length, s = w.split;
          for (let k = 0; k < s.count; k++) {
            const frac = s.count === 1 ? 0.5 : k / (s.count - 1);
            const cvx = fp.vx * 0.25 + (frac * 2 - 1) * s.spreadSpeed;
            const cf = integrate(state.terrain, state.tanks, fp.x, fp.y - 30, cvx, -260, flight({}, parentLen));
            let cdet = null;
            if (cf.hit) {
              cdet = detAt(cf, s.radius, s.terrain, s.hazard ? s.hazard.type : null);
              boom(cf.x, cf.y, s.radius, s.terrain, s.damage, { hazard: s.hazard, noCrater: cf.burst });
            } else if (cf.vanish) cdet = det(cf.x, cf.y, 0, 'none');
            projectiles.push(ended({ path: cf.path, det: cdet, delay: parentLen }, cf, cf.hit && blastOf(s.radius, s.damage)));
          }
        }
      }
    } else if (w.airstrike) {
      // The shell is a target beacon. Where it lands, a stick of bombs sweeps in.
      const fp = integrate(state.terrain, state.tanks, ox, oy, vx, vy, flight({ by }, 0));
      const beaconDet = fp.hit ? det(fp.x, fp.y, 24, 'none') : fp.vanish ? det(fp.x, fp.y, 0, 'none') : null;
      projectiles.push(ended({ path: fp.path, det: beaconDet, delay: 0, beacon: true }, fp));
      if (fp.hit) {
        const a = w.airstrike;
        const parentLen = fp.path.length;
        for (let k = 0; k < a.bombs; k++) {
          const bx = fp.x + (k - (a.bombs - 1) / 2) * a.spacing;
          let sx = bx - dir * 2400;
          // Inside the world this shot is flying in: WORLD_W in every mode,
          // the World Boss world's own width there (bounds.w).
          sx = Math.max(50, Math.min(wbW - 50, sx));
          // Delays are PRESENTATION ONLY (no physics rides on them). The lead-in
          // gives the client's delivery aircraft a run-in before the first bomb
          // leaves the bay; the spacing sets the drop rhythm — and, because the
          // client derives the plane's ground speed from (spacing / delay spacing),
          // it also sets how fast the plane crosses. See armAirstrike() in app.js.
          // The World Boss interceptor reads them for the same reason: they
          // say on which frame every client draws each bomb's points.
          const delay = parentLen + 72 + k * 12;
          const bf = integrate(state.terrain, state.tanks, sx, -400, dir * 650, 120, flight({}, delay));
          let bdet = null;
          if (bf.hit) { bdet = detAt(bf, a.radius, 'crater'); boom(bf.x, bf.y, a.radius, 'crater', a.damage, { noCrater: bf.burst }); }
          else if (bf.vanish) bdet = det(bf.x, bf.y, 0, 'none');
          projectiles.push(ended({ path: bf.path, det: bdet, delay }, bf, bf.hit && blastOf(a.radius, a.damage)));
        }
      }
    } else {
      // The putter never lofts: the ball is struck at turf level just ahead of
      // the tank and enters the roll model immediately (angle is irrelevant).
      let iox = ox, ioy = oy, ivx = vx, ivy = vy;
      if (w.ground) {
        // The stroke direction follows the AIM like every club: an angle past
        // 90° flips the launch vx negative and the putt rolls backwards —
        // without this a ball past the cup could never come back.
        const pdir = Math.sign(vx) || dir;
        iox = puttTeeX(tank.x, pdir, state.cup);
        ioy = surfaceAt(state.terrain, iox) - 4;
        ivx = speed * pdir; ivy = 0;
      }
      const delay = w.burst ? i * 6 : 0;
      const fp = integrate(state.terrain, state.tanks, iox, ioy, ivx, ivy, flight(
        w.pierce ? { pierce: true, pierceBy: by, proximity: w.proximity || 0, gravMul, by }
        : w.bounce ? { bounce: w.bounce, gravMul, by, maxT: 100, ground: !!w.ground, cup: state.cup,
                       hazards: state.golfHazards || null }
        : { gravMul, by }, delay));
      let d = null;
      if (w.bounce) {
        // Golf: no detonation — the ball either comes to rest (a soft dust puff)
        // or leaves the world (out of bounds; the server scores the penalty).
        golfOut = { rest: fp.rest ? [fp.rest.x, fp.rest.y] : null,
                    water: fp.water || null };            // splash ruling: drop-x for the server
        if (fp.rest) d = det(fp.rest.x, fp.rest.y, 22, 'none');
      } else if (fp.hit) {
        d = detAt(fp, w.wall ? 0 : w.radius, w.terrain, w.hazard ? w.hazard.type : null);
        boom(fp.x, fp.y, w.radius, w.terrain, w.damage, { hazard: w.hazard, dig: w.dig, wall: w.wall, noCrater: fp.burst });
        // Teleport rides the detonation record so the client can trigger the warp
        // at the exact frame of impact. Must run AFTER boom() (so the tank settles
        // onto any ground this shot reshaped) and BEFORE settle() below.
        if (w.teleport) d.tp = teleportTank(state, by, fp.x);
      } else if (fp.vanish) d = det(fp.x, fp.y, 0, 'none');
      // DRILL (NPC lances): the beam does not slip cleanly through the world —
      // it scours a channel through any rock it crosses and grazes every tank
      // along the flight line. Tanks the terminal blast already covers are
      // skipped so nobody is billed twice for the same beam.
      if (w.drill) {
        const grazed = new Set();
        for (let pi = 0; pi < fp.path.length; pi += 2) {
          const dpx = fp.path[pi][0], dpy = fp.path[pi][1];
          if (dpy >= surfaceAt(state.terrain, dpx) - 60) {
            deform(state.terrain, dpx, dpy, w.radius * 0.55, 'crater', null, fx);
          }
          for (let ti = 0; ti < state.tanks.length; ti++) {
            if (ti === by || grazed.has(ti) || state.tanks[ti].alive === false) continue;
            if (fp.hit && Math.hypot(fp.x - state.tanks[ti].x, fp.y - state.tanks[ti].y) <= w.radius * 1.2 + 350) continue;
            if (distToTank(dpx, dpy, state.tanks[ti]) <= Math.max(320, w.radius)) {
              grazed.add(ti);
              damageDealt[ti] += Math.round(w.damage * 0.75);
            }
          }
        }
      }
      projectiles.push(ended({ path: fp.path, det: d, delay }, fp, fp.hit && blastOf(w.radius, w.damage, w.dig)));
    }
  }

  // A bunker is only as good as the ground under it: if the deck has been dug
  // through across more than a third of its span, the casemate comes down.
  if (state.props) for (const p of state.props) {
    if (p.kind !== 'bunker' || p.alive === false) continue;
    let breached = 0, span = 0;
    for (let tx = Math.max(0, Math.round(p.x - p.w)); tx <= Math.min(state.terrain.length - 1, Math.round(p.x + p.w)); tx++) {
      span++;
      if (state.terrain[tx] > p.deck + 240) breached++;
    }
    if (span > 0 && breached / span > 0.35) {
      p.alive = false;
      propEvents.push({ kind: 'bunker', x: round1(p.x), y: round1(p.deck) });
    }
  }
  settle(state.terrain, state.tanks);
  SIM_SOLIDS = null;
  return {
    projectiles,
    newHazards,
    newScorches,
    propEvents,
    golf: golfOut,
    ruins: state.ruins ? state.ruins.map(s => ({ a: s.a, b: s.b, top: s.top, hp: Math.max(0, Math.round(s.hp)), alive: s.alive !== false })) : undefined,
    props: state.props ? state.props.map(p => ({ id: p.id, kind: p.kind, x: round1(p.x), y: round1(p.y), w: p.w || 0, deck: p.deck != null ? round1(p.deck) : undefined, hp: Math.max(0, Math.round(p.hp ?? 0)), alive: p.alive !== false })) : undefined,
    tanks: state.tanks.map(t => ({ x: round1(t.x), y: round1(t.y) })),
    // total damage dealt to everyone who isn't you (self-damage excluded)
    scoreDelta: Math.round(damageDealt.reduce((sum, d, i) => (i === by ? sum : sum + d), 0)),
    damage: damageDealt.map(d => Math.round(d)),
    weapon: w.id, by,
  };
}

// ── AI opponent ────────────────────────────────────────────────────────────
// Server-side bot brain. Given the terrain + both tanks, it searches cannon
// firing solutions with a READ-ONLY trajectory integrator (no terrain cloning,
// so it's cheap enough to run inline on a turn) and returns { weapon, angle,
// power }. `difficulty` scales the random aim error added to the best solution:
// easy = wild, medium = loose, hard = crisp.
// `bounds` is the world the shell flies in, for the off-map test below:
// WORLD_W wide in every mode; a caller in the World Boss world (49,800 wide,
// spec 5.7 item 3) passes its own.
export function aiShot(terrain, tanks, by, difficulty, facing, weaponId = 'cannon', bounds = { w: WORLD_W, h: WORLD_H }) {
  const offMapX = bounds && Number.isFinite(bounds.w) ? bounds.w : WORLD_W;
  const me = tanks[by];
  // Nearest LIVING opponent. (Duel: identical to the old tanks[1 - by].)
  let enemy = null, bestD = Infinity;
  for (let i = 0; i < tanks.length; i++) {
    if (i === by || tanks[i].alive === false) continue;
    const d = Math.abs(tanks[i].x - me.x);
    if (d < bestD) { bestD = d; enemy = tanks[i]; }
  }
  if (!enemy) return { weapon: 'cannon', angle: 45, power: 60, dir: facing === -1 ? -1 : 1 };
  const dir = enemy.x >= me.x ? 1 : -1;            // turn the turret toward the target
  const aiW = WEAPON_BY_ID[weaponId] || WEAPON_BY_ID.cannon;
  const speedMul = aiW.speedMul;
  const aiGrav = GRAVITY * (aiW.gravityMul || 1);  // the rail lance flies nearly flat

  // Fly one cannon shell read-only; return |landing.x − enemy.x| (0 = direct hit).
  function miss(angle, power) {
    const rad = (angle * Math.PI) / 180;
    const speed = Math.max(1, Math.min(100, power)) * SPEED_PER_POWER * speedMul;
    const sc = me.scale || 1;
    const ox = me.x + dir * BARREL_PIVOT_X * sc + Math.cos(rad) * dir * BARREL_LEN * sc;
    const oy = (me.y - TANK_CY * sc) - Math.sin(rad) * BARREL_LEN * sc;
    let x = ox, y = oy, vx = Math.cos(rad) * speed * dir, vy = -Math.sin(rad) * speed, t = 0, minClear = Infinity;
    // The muzzle now sits inside the firer's own hitbox, so mirror integrate()'s
    // latch — without it every candidate trajectory is rejected as a self-clip and
    // the bot falls back to a fixed 45/60.
    let leftOwn = !pointHitsTank(ox, oy, me);
    while (t < MAX_T) {
      vy += aiGrav * DT; x += vx * DT; y += vy * DT; t += DT;
      if (x < 0 || x > offMapX) return Math.abs(x - enemy.x) + 1e5;          // flew off the map
      const armed = Math.hypot(x - ox, y - oy) > ARM_DIST;
      // Direct hit — but one that THREADED A NEEDLE over a peak still pays the
      // clearance penalty, or the search always picks arcs that jitter cannot
      // reproduce (they tip into the mountain face). A clean direct hit is 0.
      if (armed && pointHitsTank(x, y, enemy)) return Math.max(0, 320 - minClear) * 6;
      if (armed && leftOwn && pointHitsTank(x, y, me)) return Math.abs(x - me.x) + 1e5; // would clip itself
      if (!leftOwn && !pointHitsTank(x, y, me)) leftOwn = true;
      const gy2 = surfaceAt(terrain, x);
      if (y >= gy2) {
        // Score = landing miss + a penalty for GRAZING terrain mid-flight. On
        // the doubled-massif map a knife-edge arc that clears a peak by a few
        // units lands perfectly in the search but tips into the mountain face
        // under aim jitter — prefer arcs with real clearance instead.
        // The penalty applies even to perfect landings: a wall-hugging arc
        // that scores 0 in the search flips into the rock under aim jitter.
        return Math.abs(x - enemy.x) + Math.max(0, 320 - minClear) * 6;
      }
      if (armed && x > Math.min(ox, enemy.x) + 900 && x < Math.max(ox, enemy.x) - 900) {
        minClear = Math.min(minClear, gy2 - y);
      }
    }
    return Math.abs(x - enemy.x) + 1e5;
  }

  // Coarse sweep for the best neighbourhood, then refine around it.
  let best = { angle: 45, power: 60, m: Infinity };
  for (let a = 18; a <= 86; a += 3) {
    for (let p = 28; p <= 100; p += 3) {
      const m = miss(a, p);
      if (m < best.m) best = { angle: a, power: p, m };
    }
  }
  for (let a = best.angle - 3; a <= best.angle + 3; a += 0.75) {
    for (let p = best.power - 3; p <= best.power + 3; p += 0.75) {
      if (a < 6 || a > 88 || p < 10 || p > 100) continue;
      const m = miss(a, p);
      if (m < best.m) best = { angle: a, power: p, m };
    }
  }

  // Difficulty → aim jitter. Bell-ish noise from two uniforms in [-1,1].
  const errByDiff = { easy: 15, medium: 8, hard: 3.5, boss: 2.2 };   // the WARLORD shoots like it means it
  // RANGE COMPENSATION: landing error grows with distance (dRange/dPower and
  // dRange/dAngle both scale with range), so raw jitter that felt right at the
  // 24k map's ~10k duels scattered shells ~2x as far on the 48k map's ~20k
  // opening exchanges. Shrink the jitter beyond 11k so a bot's LANDING spread
  // — the thing the player experiences — stays constant at every range.
  const rangeK = Math.min(1, 11000 / Math.max(1, bestD));
  const e = (errByDiff[difficulty] || errByDiff.medium) * rangeK;
  const noise = () => Math.random() + Math.random() - 1;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const angle = clamp(best.angle + noise() * e, 8, 88);
  const power = clamp(best.power + noise() * e * 1.4, 12, 100);
  return { weapon: weaponId, angle: round1(angle), power: round1(power), dir };
}

// ---- Solid battlefield objects: shells stop on their DRAWN outline ------------
// Supply crates and fuel barrels are rendered at constant SCREEN size; these are
// their world-unit footprints at battle zoom (they read about half a tank wide).
// A shell that visually touches the box detonates ON it — no more flying clean
// through a care package or an explosive barrel.
const SOLID_BOXES = { crate: { hw: 300, h: 560 }, barrel: { hw: 230, h: 580 } };
export function pointHitsSolid(x, y, s) {
  const b = SOLID_BOXES[s.kind] || SOLID_BOXES.crate;
  return Math.abs(x - s.x) <= b.hw && y >= s.y - b.h && y <= s.y + 40;
}
// Set by simulateShot for the duration of one sim so every nested integrate()
// call (splitter children, air-strike bombs, minigun stream) sees the same
// obstacles. A barrel that cooks off mid-salvo stops blocking via its ref.
let SIM_SOLIDS = null;

function integrate(terrain, tanks, ox, oy, vx, vy, opts) {
  const path = [[round1(ox), round1(oy)]];
  const grav = GRAVITY * (opts.gravMul || 1);
  let x = ox, y = oy, t = 0, step = 0, prevVy = vy, bounces = 0;
  // GOLF ROLL MODE: once true, the ball is CONSTRAINED to the surface and obeys
  // rolling physics — gravity along the slope accelerates it, rolling
  // resistance (bounce.rr) bleeds it, and it rests only where friction beats
  // the grade. A putt (opts.ground) starts here and never lofts at all.
  let rolling = !!opts.ground;
  let s = rolling ? Math.hypot(vx, vy) * Math.sign(vx || 1) : 0;   // signed ground speed
  if (rolling) y = surfaceAt(terrain, x);
  // GOLF HAZARDS (opts.hazards, golf only). Sand is physics: a plugged lie —
  // the bounce dies (rest x0.22, fric x0.55) and the roll drags hard (rr
  // x5.5). Water is a ruling: first ground contact inside the pond ends the
  // shot at the SURFACE (not the basin floor) and reports the bank the ball
  // came from as the drop point; the server takes the +1 from there.
  const sands = opts.hazards ? opts.hazards.filter(h => h.kind === 'sand') : null;
  const waters = opts.hazards ? opts.hazards.filter(h => h.kind === 'water') : null;
  const inSand = (px) => { if (sands) for (const h of sands) { if (px >= h.a && px <= h.b) return true; } return false; };
  const waterAt = (px) => { if (waters) for (const h of waters) { if (px >= h.a && px <= h.b) return h; } return null; };
  const splash = (wz, fromLeft) => {
    const dropX = Math.max(200, Math.min(terrain.length - 200,
      fromLeft ? wz.a - 260 : wz.b + 260));
    path.push([round1(Math.max(wz.a, Math.min(wz.b, x))), round1(wz.y)]);   // ball rests ON the water line
    return { path, hit: false, water: { x: round1(dropX) }, x, y: wz.y, vx: 0, vy: 0 };
  };
  const maxT = opts.maxT || MAX_T;
  // The World Boss options simulateShot passes down (spec 5.7): the world's
  // height, below which a shell has left it; gravity wells; and the
  // interceptor, with this projectile's playback offset and its index in the
  // result. Absent, each is what this loop always did.
  const worldH = opts.worldH ?? WORLD_H;
  const wells = opts.wells || null;
  const intercept = opts.intercept || null;
  const offset = opts.offset || 0;
  // Record a sampled point and, in a World Boss fight, ask the interceptor
  // about it. It is told the point exactly as recorded, so a later re-test of
  // the stored path asks the same question with the same numbers; i, the
  // point's playback index (this projectile's start offset plus the point's
  // number in its own path, the frame on which every client draws it); and
  // p. 'burst' ends the flight on this point as a detonation in the air,
  // 'vanish' ends it here with none. Returns the flight's end, or null to
  // fly on.
  const sample = () => {
    path.push([round1(x), round1(y)]);
    if (!intercept) return null;
    const pt = path[path.length - 1];
    const said = intercept(pt[0], pt[1], offset + path.length - 1, opts.p);
    if (said === 'burst') return { path, hit: true, burst: true, x: pt[0], y: pt[1], vx, vy };
    if (said === 'vanish') return { path, hit: false, vanish: true, x: pt[0], y: pt[1], vx, vy };
    return null;
  };
  // The muzzle now sits INSIDE the firer's own (much larger) hitbox, so the shell
  // must be allowed to leave its own tank before it can collide with it.
  let leftOwn = (opts.by == null) || !pointHitsTank(ox, oy, tanks[opts.by]);
  while (t < maxT) {
    if (rolling) {
      const bz = opts.bounce;
      // Cup capture: a ball crossing the hole slowly enough DROPS IN and stays
      // there (no rolling back out). Too fast and it lips out and rolls on —
      // exactly like a real green.
      if (opts.cup && Math.abs(x - opts.cup.x) <= opts.cup.r && Math.abs(s) <= opts.cup.capV) {
        const cx = opts.cup.x, cy = surfaceAt(terrain, cx);
        path.push([round1(cx), round1(cy)]);
        return { path, hit: false, rest: { x: round1(cx), y: round1(cy) }, x: cx, y: cy, vx: 0, vy: 0 };
      }
      const wz = waterAt(x);
      if (wz && surfaceAt(terrain, x) > wz.y) return splash(wz, s >= 0);
      const k = (surfaceAt(terrain, x + 24) - surfaceAt(terrain, x - 24)) / 48;   // dy/dx, y-down
      const L = Math.hypot(k, 1);
      s += (GRAVITY * k / L) * DT;                       // slope pulls it downhill
      const rrEff = inSand(x) ? bz.rr * 5.5 : bz.rr;     // sand drags the roll hard
      const dec = (rrEff * GRAVITY / L) * DT;            // rolling resistance
      s = Math.abs(s) <= dec ? 0 : s - Math.sign(s) * dec;
      x += (s / L) * DT;
      t += DT;
      // A ROLLING ball stops at the course boundary instead of leaving the
      // world. Without this, a wall shot that bounces back can roll past the
      // tee and off the LEFT edge — scored OOB with the ball unmoved, which
      // repeats identically every swing (observed live: stroke 2/4/6/8 all
      // 'oob' from the tee). A FLOWN ball off the map stays a real penalty.
      if (x < 200 || x > terrain.length - 200) {
        x = Math.max(200, Math.min(terrain.length - 200, x));
        y = surfaceAt(terrain, x);
        path.push([round1(x), round1(y)]);
        return { path, hit: false, rest: { x: round1(x), y: round1(y) }, x, y, vx: 0, vy: 0 };
      }
      y = surfaceAt(terrain, x);
      // At rest only when stationary AND the grade can't restart the ball.
      if (s === 0 && Math.abs(k) <= rrEff * 1.05) {
        path.push([round1(x), round1(y)]);
        return { path, hit: false, rest: { x: round1(x), y: round1(y) }, x, y, vx: 0, vy: 0 };
      }
      if (++step % SAMPLE_EVERY === 0) { const end = sample(); if (end) return end; }
      continue;
    }
    vy += grav * DT;
    // The Black Sun (spec 5.7 item 2): each well pulls the shell toward its
    // centre at g while the shell is within r of it.
    if (wells) for (const wl of wells) {
      const dx = wl.x - x, dy = wl.y - y, d = Math.hypot(dx, dy);
      if (d > 0 && d <= wl.r) { vx += (wl.g * dx / d) * DT; vy += (wl.g * dy / d) * DT; }
    }
    x += vx * DT;
    y += vy * DT;
    t += DT;

    if (opts.stopAtApex && prevVy < 0 && vy >= 0) {   // top of the arc
      path.push([round1(x), round1(y)]);
      return { path, hit: false, apex: true, x, y, vx, vy };
    }
    prevVy = vy;

    if (x < 0 || x > terrain.length - 1 || y > worldH) { path.push([round1(x), round1(y)]); return { path, hit: false, x, y, vx, vy }; }
    const armed = Math.hypot(x - ox, y - oy) > ARM_DIST;
    if (opts.pierce) {
      // Railgun: ignore terrain and the firer entirely — punch straight through
      // everything until the slug reaches the ENEMY tank. Sub-sample the step so
      // the hypervelocity slug can't tunnel past between steps, and detonate when
      // it passes within `proximity` of the tank (a flat slug rarely lands a
      // pixel-perfect hitbox touch), snapping the blast onto the tank for damage.
      if (armed) {
        const prox = opts.proximity || 0;
        const px = x - vx * DT, py = y - vy * DT;
        const n = Math.max(2, Math.ceil(Math.hypot(x - px, y - py) / 8));
        // Sub-steps OUTSIDE the tank loop: whichever living tank the slug reaches
        // first along this segment is the one it detonates on.
        for (let s = 1; s <= n; s++) {
          const f = s / n, ix = px + (x - px) * f, iy = py + (y - py) * f;
          for (let ti = 0; ti < tanks.length; ti++) {
            if (ti === opts.pierceBy) continue;                   // never your own tank
            const tk = tanks[ti];
            if (tk.alive === false) continue;
            const sc2 = tk.scale || 1;
            const ry = Math.max(tk.y - TANK_HAT_TOP * sc2, Math.min(iy, tk.y + TANK_BELOW * sc2));
            const hw2 = tankHalfWidthAt((tk.y - ry) / sc2) * sc2;                 // closest point on the outline
            const rx = Math.max(tk.x - hw2, Math.min(ix, tk.x + hw2));
            if (distToTank(ix, iy, tk) <= prox) {
              path.push([round1(ix), round1(iy)]); return { path, hit: true, x: rx, y: ry, vx, vy };
            }
          }
        }
      }
    } else {
      const gy = surfaceAt(terrain, x);
      if (y >= gy && opts.bounce) {
        // GOLF: the ball bounces and rolls instead of detonating. Reflect the
        // velocity about the local surface normal (heightmap slope over ±24u),
        // damp the normal component by restitution and the tangential one by
        // friction, and come to rest when it's too slow to matter.
        const wz2 = waterAt(x);
        if (wz2 && gy > wz2.y) return splash(wz2, vx >= 0);   // carried into the pond
        const bz = opts.bounce;
        const plug = inSand(x);                          // a bunker kills the bounce
        const rest2 = plug ? bz.rest * 0.22 : bz.rest;
        const fric2 = plug ? bz.fric * 0.55 : bz.fric;
        bounces = (bounces || 0) + 1;
        const k = (surfaceAt(terrain, x + 24) - surfaceAt(terrain, x - 24)) / 48;   // dy/dx, y-down
        const L = Math.hypot(k, 1);
        const nx2 = k / L, ny2 = -1 / L;                 // outward (up) normal
        const vn = vx * nx2 + vy * ny2;
        const tx2 = vx - vn * nx2, ty2 = vy - vn * ny2;  // tangential part
        vx = tx2 * fric2 - vn * nx2 * rest2;
        vy = ty2 * fric2 - vn * ny2 * rest2;
        y = gy - 0.5;
        path.push([round1(x), round1(gy)]);
        // When the rebound has gone flat (barely leaves the turf any more) the
        // ball is no longer bouncing — it is ROLLING. Hand it to the roll model
        // with its tangential speed; from here on real friction decides where
        // it stops. (The old bz.stop / bounce-count / 6.5s caps are gone.)
        if (Math.abs(vn) * rest2 < 130) {
          rolling = true;
          s = (vx + vy * k) / L;                          // project onto the tangent
        }
        continue;
      }
      if (y >= gy) { path.push([round1(x), round1(gy)]); return { path, hit: true, x, y: gy, vx, vy }; }
      // Direct tank hit — tested against the tank OUTLINE (hull + turret boxes).
      // SWEPT: one physics step is up to ~91 world units, so sub-sample the
      // segment or a fast shell tunnels clean through the box. Golf balls are
      // NOT ordnance — they sail past tanks and only ever rest on the ground.
      if (armed && !opts.bounce) {
        const px = x - vx * DT, py = y - vy * DT;
        const n = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / 12));
        for (let s = 1; s <= n; s++) {
          const f = s / n, ix = px + (x - px) * f, iy = py + (y - py) * f;
          for (let ti = 0; ti < tanks.length; ti++) {
            if (ti === opts.by && !leftOwn) continue;   // still inside its own hull
            if (tanks[ti].alive === false) continue;    // shells pass through wrecks
            if (pointHitsTank(ix, iy, tanks[ti])) {
              path.push([round1(ix), round1(iy)]); return { path, hit: true, x: ix, y: iy, vx, vy };
            }
          }
          // Crates and barrels stop shells on their outline too. (The railgun's
          // pierce branch never reaches here — a slug punches through them the
          // same way it punches through a mountain.)
          if (SIM_SOLIDS) for (const s of SIM_SOLIDS) {
            if (s.ref && s.ref.alive === false) continue;
            if (pointHitsSolid(ix, iy, s)) {
              path.push([round1(ix), round1(iy)]); return { path, hit: true, x: ix, y: iy, vx, vy };
            }
          }
        }
      }
      // Latch AFTER the sweep — flipping it first lets the same step self-detonate
      // on the box boundary the shell is in the act of leaving.
      if (!leftOwn && !pointHitsTank(x, y, tanks[opts.by])) leftOwn = true;
    }
    if (++step % SAMPLE_EVERY === 0) { const end = sample(); if (end) return end; }
  }
  path.push([round1(x), round1(y)]);
  return { path, hit: false, x, y, vx, vy };
}

// Splash damage falls off with distance from the blast center to the NEAREST
// POINT of the tank outline (not its center), so the hitbox matches the hull.
function blastDamage(cx, cy, r, dmg, tank) {
  const d = distToTank(cx, cy, tank);
  if (d > r) return 0;
  // Gentler-than-linear falloff so a near miss still hurts properly, tapering
  // to zero at the edge of the blast.
  return dmg * (1 - Math.pow(d / r, 1.5));
}

function round1(n) { return Math.round(n * 10) / 10; }

// Compress a full terrain array into a changed-range diff for the wire.
export function terrainDiff(before, after) {
  let from = -1, to = -1;
  for (let x = 0; x < after.length; x++) {
    if (Math.abs(after[x] - before[x]) > 0.05) {
      if (from === -1) from = x;
      to = x;
    }
  }
  if (from === -1) return null;
  const values = [];
  for (let x = from; x <= to; x++) values.push(round1(after[x]));
  return { from, values };
}

// ---- Artillery Golf -----------------------------------------------------------
// Dress a generated terrain as a golf hole: a flat tee box, a flat green, and a
// crisp cup notch sunk into it. Returns the cup's surface y.
// Returns { cupY, hazards }. Hazards are REAL course furniture, deterministic
// per hole (seeded): 1-3 sand bunkers (dished bowls the ball plugs into) and
// 0-1 water pond (a dug basin filled to a stored waterline — splash = drop at
// the bank, +1). Placement respects the tee platform + ramps and the green +
// fringe; the geometry rides the wire so the client draws exactly what the
// sim penalises.
export function prepareGolfHole(terrain, teeX, cupX, allTees, seed) {
  // A raw battlefield is a wall, not a course: a par-3 dead-ended by a 3000-unit
  // spire just bounces the ball back to the tee (observed). Two wide box-blurs
  // keep the macro elevation — ridges, valleys, doglegs — but knock spires and
  // cliff steps down into fairway rollers a bounced ball can actually take on.
  const nL = terrain.length, R = 340;
  for (let pass = 0; pass < 2; pass++) {
    const pre = new Array(nL + 1); pre[0] = 0;
    for (let x = 0; x < nL; x++) pre[x + 1] = pre[x] + terrain[x];
    for (let x = 0; x < nL; x++) {
      const a = Math.max(0, x - R), b = Math.min(nL - 1, x + R);
      const avg = (pre[b + 1] - pre[a]) / (b - a + 1);
      terrain[x] = terrain[x] * 0.35 + avg * 0.65;
    }
  }
  // The TEEING GROUND: every box — championship back through junior forward —
  // sits on ONE continuous dead-flat platform at a single shared level, fully
  // attached to the terrain (feathered ramps outside its ends only).
  {
    const teeXs = allTees && allTees.length ? allTees : [teeX];
    const lo = Math.max(0, Math.round(Math.min(...teeXs) - 500));
    const hi = Math.min(nL - 1, Math.round(Math.max(...teeXs) + 500));
    let sum = 0;
    for (let px = lo; px <= hi; px++) sum += terrain[px];
    const level = sum / Math.max(1, hi - lo + 1);
    for (let px = lo; px <= hi; px++) terrain[px] = level;
    for (let f = 1; f <= 380; f++) {                     // ramps into the fairway
      const t = 1 - f / 380;
      if (lo - f >= 0) terrain[lo - f] = terrain[lo - f] * (1 - t) + level * t;
      if (hi + f <= nL - 1) terrain[hi + f] = terrain[hi + f] * (1 - t) + level * t;
    }
  }
  // The GREEN: the ENTIRE putting surface is one dead-flat plane — every
  // column inside the green sits at exactly the cup's level. The blend into
  // the fairway happens OUTSIDE the green, in the fringe collar.
  const gHalf = 2200, fringe = 620;
  const gLevel = surfaceAt(terrain, cupX);
  for (let gx = Math.max(0, Math.round(cupX - gHalf - fringe)); gx <= Math.min(nL - 1, Math.round(cupX + gHalf + fringe)); gx++) {
    const dx2 = Math.abs(gx - cupX);
    if (dx2 <= gHalf) terrain[gx] = gLevel;                                    // pure table-top
    else terrain[gx] = terrain[gx] * ((dx2 - gHalf) / fringe) + gLevel * (1 - (dx2 - gHalf) / fringe);
  }
  smooth(terrain, 1);
  // smooth() rounds the fringe shoulders — re-assert the table-top so not one
  // column inside the green deviates from the cup level.
  for (let gx = Math.max(0, Math.round(cupX - gHalf)); gx <= Math.min(nL - 1, Math.round(cupX + gHalf)); gx++) {
    terrain[gx] = gLevel;
  }
  for (let dx = -200; dx <= 200; dx++) {
    const x = Math.round(cupX + dx);
    if (x < 0 || x >= nL) continue;
    terrain[x] = terrain[x] + (1 - Math.pow(Math.abs(dx) / 200, 2)) * 120;
  }
  // ---- HAZARDS -------------------------------------------------------------
  // Placed LAST so the ground they shape survives every smoothing pass above.
  // Keep-out zones: the tee platform plus its 380-column ramps, and the green
  // plus its fringe. Everything between is fairway and fair game.
  //
  // Real-course rule (Jordan, 2026-07-29): a hazard is a DIP in the ground,
  // never a smear across a slope face. So every hazard (1) prefers the
  // FLATTEST candidate site on the fairway, then (2) LEVELS its span to the
  // local grade with feathered aprons, and only then (3) dishes down INTO
  // that levelled ground. Water gets a level bank on BOTH sides and a
  // deliberately shallow basin — a pond in a hollow, not a pit.
  const hazards = [];
  {
    const rng = mulberry32(((seed || 1) ^ 0x5bf03635) >>> 0);   // own stream — never
    const teeXs = allTees && allTees.length ? allTees : [teeX]; // perturbs terrain gen
    const keepLo = Math.max(...teeXs) + 500 + 380 + 320;        // platform + ramp + margin
    const keepHi = cupX - gHalf - fringe - 320;                 // green + fringe + margin
    const placed = [];                                          // [a,b] ranges, all kinds
    const fits = (a, b) => a > keepLo && b < keepHi &&
      placed.every(([pa, pb]) => b < pa - 800 || a > pb + 800);
    // How un-flat is this span? Max deviation from its mean plus half the
    // end-to-end tilt — the score the seat() picker minimises.
    const unflat = (a, b) => {
      let sum = 0, n2 = 0;
      for (let x = a; x <= b; x += 25) { sum += terrain[Math.round(x)]; n2++; }
      const mean = sum / n2;
      let dev = 0;
      for (let x = a; x <= b; x += 25) dev = Math.max(dev, Math.abs(terrain[Math.round(x)] - mean));
      return dev + Math.abs(terrain[Math.round(a)] - terrain[Math.round(b)]) * 0.5;
    };
    // Seat a hazard of width w on the FLATTEST of many random legal throws
    // (a sweep backstop guarantees a legal spot is never missed).
    const seat = (w) => {
      const span = keepHi - keepLo - w;
      if (span <= 0) return null;
      let best = null, bestScore = Infinity;
      for (let t = 0; t < 26; t++) {
        const a = keepLo + rng() * span, b = a + w;
        if (!fits(a, b)) continue;
        const sc = unflat(a, b);
        if (sc < bestScore) { bestScore = sc; best = [Math.round(a), Math.round(b)]; }
      }
      if (!best) {
        for (let a = keepLo + 1; a + w < keepHi; a += 400) {
          if (fits(a, a + w)) { best = [Math.round(a), Math.round(a + w)]; break; }
        }
      }
      return best;
    };
    // Level [a-pad, b+pad] to its own mean grade (feathered 300-column ramps
    // outside), so the dip that follows is cut into LEVEL ground and the
    // hazard reads as a hollow with banks — never a tilt-following smear.
    const levelSpan = (a, b, pad) => {
      const lo = Math.max(1, a - pad), hi = Math.min(nL - 2, b + pad);
      let sum = 0;
      for (let x = lo; x <= hi; x++) sum += terrain[x];
      const grade = sum / (hi - lo + 1);
      for (let x = lo; x <= hi; x++) terrain[x] = grade;
      for (let f = 1; f <= 300; f++) {
        const t2 = 1 - f / 300;
        if (lo - f >= 0) terrain[lo - f] = terrain[lo - f] * (1 - t2) + grade * t2;
        if (hi + f <= nL - 1) terrain[hi + f] = terrain[hi + f] * (1 - t2) + grade * t2;
      }
      return grade;
    };
    // WATER first (it is the widest and the rarest): 0 or 1 per hole.
    if (rng() < 0.55) {
      let got = null;
      for (let w = 1400 + Math.round(rng() * 800); !got && w >= 900; w -= 250) got = seat(w);
      if (got) {
        const [a, b] = got;
        // Level banks either side, then a SHALLOW basin (was a 420u pit) with
        // the waterline just under the bank grade — terrain surrounds the
        // water on every side but the top, like a real pond. The Math.max
        // guard is load-bearing: (PI*n)/n can round to JUST past PI, sin then
        // returns a tiny NEGATIVE, and pow(negative, 1.4) is NaN — one NaN
        // column poisons surfaceAt and every ball that rolls over it.
        const grade = levelSpan(a, b, 380);
        for (let x = a; x <= b; x++) {
          const k = Math.max(0, Math.sin(Math.PI * (x - a) / (b - a)));
          terrain[x] = grade + Math.pow(k, 1.3) * 240;
        }
        hazards.push({ kind: 'water', a, b, y: round1(grade + 45) });
        placed.push([a, b]);                              // sand must keep clear of the pond
      }
    }
    // SAND: at least one bunker ALWAYS, up to three. Shrink until one seats.
    const sandN = 1 + Math.floor(rng() * 3);
    for (let s2 = 0; s2 < sandN; s2++) {
      let got = null;
      for (let w = 900 + Math.round(rng() * 700); !got && w >= 500; w -= 200) got = seat(w);
      if (!got) break;
      const [a, b] = got;
      // Level first, then a gentle bowl sunk into the flat — an actual bunker.
      const grade = levelSpan(a, b, 260);
      for (let x = a; x <= b; x++) {
        const k = Math.max(0, Math.sin(Math.PI * (x - a) / (b - a)));   // see the water dig
        terrain[x] = grade + Math.pow(k, 1.2) * 130;
      }
      hazards.push({ kind: 'sand', a, b });
      placed.push([a, b]);
    }
  }
  return { cupY: round1(surfaceAt(terrain, cupX)), hazards };
}

// ---- Destructible props -------------------------------------------------------
// Seeded battlefield furniture. Barrels are one-touch bombs; bunkers raise a flat
// concrete deck (cover you can sit behind) that collapses when its HP runs out.
const BARREL_DMG = 26;
const BARREL_R = 800;
export function generateProps(seed, terrain, n = 2, biome = 'alpine') {
  const rng = mulberry32((seed ^ 0x9d2c5680) >>> 0);
  const spawns = pickSpawns(seed, n);
  const props = [];
  const clearOf = (x, gap) => spawns.every(sx => Math.abs(x - sx) > gap) &&
                              props.every(p => Math.abs(x - p.x) > gap);
  let id = 1;
  const barrels = 3 + Math.floor(rng() * 3);         // 3..5 — deliberately sparse; they read as hazards, not scenery
  for (let i = 0; i < barrels * 8 && props.filter(p => p.kind === 'barrel').length < barrels; i++) {
    const x = Math.round(2200 + rng() * (WORLD_W - 4400));
    if (!clearOf(x, 1100)) continue;
    props.push({ id: id++, kind: 'barrel', x, y: round1(surfaceAt(terrain, x)), hp: 1, alive: true });
  }
  const bunkers = 2 + Math.floor(rng() * 2);         // 2..3 on the 48k map (ruins gets them too now)
  for (let i = 0; i < bunkers * 8 && props.filter(p => p.kind === 'bunker').length < bunkers; i++) {
    const x = Math.round(3000 + rng() * (WORLD_W - 6000));
    if (!clearOf(x, 1600)) continue;
    const w = 480 + Math.round(rng() * 160);
    // Raise the casemate deck out of the ground so it reads (and works) as cover.
    const deck = round1(Math.min(surfaceAt(terrain, x - w), surfaceAt(terrain, x + w)) - 430);
    for (let tx = Math.max(0, x - w); tx <= Math.min(WORLD_W, x + w); tx++) {
      terrain[tx] = Math.min(terrain[tx], deck + Math.pow(Math.abs(tx - x) / w, 3) * 90);
    }
    props.push({ id: id++, kind: 'bunker', x, y: round1(surfaceAt(terrain, x)), w, deck, hp: 80, alive: true });
  }
  return props;
}

// ---- Ruins (indestructible concrete decks) ------------------------------------
// Raises 3..5 flat slabs and returns both the drawable ranges and a per-column
// guard: digging may never pass guard[x]. Mutates `terrain` like generateProps.
export function generateRuins(seed, terrain, n = 2) {
  const rng = mulberry32((seed ^ 0x51ab3e7) >>> 0);
  const spawns = pickSpawns(seed, n);
  const ranges = [];
  const guard = new Array(WORLD_W + 1).fill(0);
  const clearOf = (x, gap) => spawns.every(sx => Math.abs(x - sx) > gap) &&
                              ranges.every(rr => Math.abs(x - (rr.a + rr.b) / 2) > gap);
  const slabs = 3 + Math.floor(rng() * 3);           // 3..5
  for (let i = 0; i < slabs * 8 && ranges.length < slabs; i++) {
    const x = Math.round(2600 + rng() * (WORLD_W - 5200));
    if (!clearOf(x, 1700)) continue;
    const hw = 300 + Math.round(rng() * 300);
    const top = round1(Math.min(surfaceAt(terrain, x - hw), surfaceAt(terrain, x + hw)) - (380 + rng() * 320));
    const a = Math.max(0, x - hw), b = Math.min(WORLD_W, x + hw);
    for (let tx = a; tx <= b; tx++) {
      terrain[tx] = Math.min(terrain[tx], top);
      guard[tx] = top;                               // nothing digs below the deck
    }
    ranges.push({ a, b, top, hp: 170, alive: true });   // concrete, not immortal
  }
  return { ranges, guard };
}

// ---- Scorch marks (persistent burn scars) -----------------------------------
// Fire leaves 1-D world-x ranges [a,b] on the surface, not height changes.
// Overlapping ranges merge, so a napalm run leaves ONE continuous burnt strip.
// Pure and deterministic; the server owns the list and snapshots it, so both
// clients (and a resumed client) render an identical battlefield.
export function mergeScorch(list, marks) {
  const all = [];
  for (const s of (list || [])) all.push({ a: s.a, b: s.b });
  for (const m of (marks || [])) all.push({ a: Math.max(0, m.a), b: Math.min(WORLD_W, m.b) });
  all.sort((p, q) => p.a - q.a);
  const merged = [];
  for (const s of all) {
    if (!(s.b > s.a)) continue;
    const last = merged[merged.length - 1];
    if (last && s.a <= last.b) last.b = Math.max(last.b, s.b);
    else merged.push({ a: s.a, b: s.b });
  }
  while (merged.length > SCORCH_MAX) {          // shouldn't happen; drop the narrowest scar
    let wi = 0;
    for (let i = 1; i < merged.length; i++) {
      if (merged[i].b - merged[i].a < merged[wi].b - merged[wi].a) wi = i;
    }
    merged.splice(wi, 1);
  }
  return merged.map(s => ({ a: round1(s.a), b: round1(s.b) }));
}
