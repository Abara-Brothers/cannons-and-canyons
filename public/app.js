'use strict';
// Cannons & Canyons — client. Renders the shared board, handles input, and
// replays the server's authoritative shots so both screens stay identical.
// HD pixel-art presentation: full-resolution canvas with chunky block terrain,
// posterized sky. The camera NEVER moves or zooms during a shot — it stays on
// your tank; you control zoom with buttons / wheel / pinch (out to the whole
// map). Accidental disconnects can resume the same match.

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const S = {
  ws: null, connected: false,
  local: false,        // match is running against the IN-PAGE engine (offline play)
  world: { w: 48000, h: 13500 },
  you: 0, n: 2, mode: 'duel',
  names: ['Player 1', 'Player 2'],
  skins: ['olive', 'desert'],
  facing: [1, -1], alive: [true, true],
  weapons: [], weaponById: {},
  terrain: null, minY: 0,
  trees: [],
  hazards: [],
  scorch: [],                          // permanent burn scars from fire: [{a,b}] world-x ranges
  biome: 'alpine', ruins: [],          // battlefield flavour (server-picked)
  boss: -1, scales: [],                // boss seat + per-tank scale (mech is 1.8x)
  kinds: [], horde: null,              // per-seat renderer + wave progress
  golf: null,                          // Artillery Golf scorecard state
  props: [], crates: [], shield: [],   // barrels/bunkers, supply drops, crate shields
  chainQueue: [],                      // staggered prop chain explosions
  tanks: [{ x: 900, y: 9720 }, { x: 47100, y: 9720 }],
  hp: [150, 150], maxHp: 150, hpMax: [150, 150],
  ammo: {},
  turn: 0, fuel: 4500, moveBudget: 4500,
  selected: 'cannon',
  aim: [{ angle: 45, power: 60 }, { angle: 45, power: 60 }],   // persists between turns
  aimMin: -60, aimMax: 240,            // overwritten by the server snapshot (aimRange)
  code: null, quick: false,
  playing: false,
  wbPeople: false,                     // this match has other people in it, for the World Boss (wbMatchKind)
  anim: null, queue: [], pendingOver: null, terrainAnim: null,
  killcam: null,                       // final-blow slow-motion (see stepKillcam)
  follow: null, followTo: null,        // the shot-follow camera's state and its last target (see stepFollow)
  deferred: [],                        // HP/elimination work held until the shell in flight lands
  warp: null,                          // active Teleport warp (see startWarp)
  mush: null,                          // active Tactical Nuke mushroom cloud (see startMushroom)
  particles: [], floaters: [], rings: [], quakes: [], flash: 0, shake: 0,
  bossCharge: null,                    // WARLORD wind-up between its aim and its shot
  muzzle: [],                          // directional HD muzzle blasts (own render pass)
  plane: null,                         // Air Strike delivery aircraft (cosmetic, own render pass)
  charging: false, pullPointer: null, pullAnchor: null,
  shotSent: false,                     // one shot per turn: latched on fire, cleared on the next turn
  userZoom: 1, panY: 0, panX: 0,
  recoil: [0, 0],                      // barrel kick when firing (1 → 0)
  lean: [0, 0], leanV: [0, 0], leanTarget: [0, 0], moveAt: [0, 0],  // drive lean + settle rock
};
const WW = () => S.world.w, WH = () => S.world.h;
const MOVE_MIN = 60;

// ---- Reduced motion + flash safety ------------------------------------------
// The stylesheet honours `prefers-reduced-motion` in five places, but every
// CANVAS effect ignored it: whole-world shake, the full-screen blast wash, the
// nuke glare. None of that is CSS, so none of it was ever gated. This flag is
// the JS half. (It goes here, AFTER the `S` object literal closes — inside it a
// `let` is a syntax error, which is where an earlier draft of this fix put it.)
//
// Both effects are gated at their single DRAW site rather than at their six
// writers, so nothing can be added later that quietly escapes the gate.
let MOTION_OK = true;
try {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const inApp = () => { try { return localStorage.getItem('cc_motion') === '1'; } catch { return false; } };
  MOTION_OK = !mq.matches && !inApp();
  mq.addEventListener('change', (e) => { MOTION_OK = !e.matches && !inApp(); });
} catch {}

// WCAG 2.3.1 general flash threshold: more than three flashes a second, above
// ~10% relative-luminance delta. An Air Strike lands five bombs roughly 286 ms
// apart (~3.5/sec), each a discrete full-canvas wash — measured at 12.1–12.7%
// over the volcanic biome, so genuinely over the line there. Rate-limiting the
// ONSETS keeps the effect while capping it under 3/sec; amplitude is left alone
// so the game still reads the way it was designed to.
const FLASH_MIN_GAP_MS = 340;
let lastFlashAt = 0;
function addFlash(amount) {
  const now = performance.now();
  if (now - lastFlashAt < FLASH_MIN_GAP_MS) return;
  lastFlashAt = now;
  S.flash = Math.min(0.5, S.flash + amount);
}
// Seat identity: colour + fallback paint. Must stay in sync with --p0..--p3 in
// styles.css and SEAT_SKIN in server.js.
const SEAT_COLORS = ['#54c8ff', '#ff6b6b', '#ffd23f', '#b6ff5a'];
const seatColor = (i) => SEAT_COLORS[i % SEAT_COLORS.length];
const SEAT_SKIN = ['olive', 'desert', 'jungle', 'midnight'];
const facingOf = (i) => (S.facing && S.facing[i] === -1 ? -1 : 1);

// ---------------------------------------------------------------------------
// Tank paints (cosmetics). Every locked paint is EARNED IN THE GAME — nothing
// here is for sale and there is no shop. Midnight drops from the WARLORD; the
// other two ride on achievements (see ACHS), so `how` doubles as the tooltip
// and the toast: a player should never see a lock without being told the job.
// ---------------------------------------------------------------------------
const SKINS = {
  olive:    { name: 'Olive',    lite: '#8a9a6d', mid: '#5d7050', dark: '#38452f' },
  desert:   { name: 'Desert',   lite: '#c2ad85', mid: '#94805d', dark: '#5c4f39' },
  jungle:   { name: 'Jungle',   lite: '#7fae62', mid: '#4e7a40', dark: '#2f4d28' },
  midnight: { name: 'Midnight', lite: '#7d8bb0', mid: '#4a5a86', dark: '#2c3a5e', locked: true,
              how: 'Defeat the WARLORD in a Boss Fight' },
  arctic:   { name: 'Arctic',   lite: '#dfe8ee', mid: '#a9bcc9', dark: '#7c93a3', locked: true,
              ach: 'untouchable', how: 'Win a battle without taking any damage' },
  gold:     { name: 'Gold',     lite: '#e8cf7a', mid: '#c0a23f', dark: '#8a7020', locked: true,
              ach: 'underpar', how: 'Finish the 9 golf holes under par' },
};
// Reverse index: which paint (if any) an achievement hands over. The Career
// screen reads this so the reward is visible BEFORE you earn it.
const SKIN_FOR_ACH = Object.fromEntries(
  Object.entries(SKINS).filter(([, sk]) => sk.ach).map(([id, sk]) => [sk.ach, sk.name]));
function skinUnlocked(id) {
  const sk = SKINS[id];
  if (!sk) return false;
  if (!sk.locked) return true;
  try {
    if (id === 'midnight') return localStorage.getItem('cc_loot_midnight') === '1';
    if (sk.ach) return !!PROF.ach[sk.ach];
  } catch {}
  return false;
}
function mySkin() {
  const s = localStorage.getItem('cc_skin');
  return skinUnlocked(s) ? s : 'olive';
}
function buildSkinRow() {
  const row = $('skinRow'); if (!row) return;
  row.innerHTML = '';
  for (const [id, sk] of Object.entries(SKINS)) {
    const b = document.createElement('button');
    b.className = 'swatch' + (mySkin() === id ? ' sel' : '');
    b.style.background = `linear-gradient(180deg, ${sk.lite}, ${sk.dark})`;
    const open = skinUnlocked(id);
    b.title = sk.name + (open ? '' : ` — ${sk.how} to unlock`);
    if (!open) b.innerHTML = `<span class="lock">${UI_IC.lock}</span>`;
    b.onclick = () => {
      if (!open) { showToast(`LOCKED — ${sk.how} to unlock this paint.`); return; }
      localStorage.setItem('cc_skin', id);
      sqSkinSync();
      buildSkinRow();
    };
    row.appendChild(b);
  }
}

// ---------------------------------------------------------------------------
// Custom weapon icons + trajectory badges (inline SVG, one per weapon)
// ---------------------------------------------------------------------------
// Small hand-drawn UI glyphs. Emojis are banned from this game's UI outright —
// anything pictorial is our own SVG.
const UI_IC = {
  speakerOn: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 9v6h4l5 4.4V4.6L8 9z"/><path d="M15.8 8.6a4.8 4.8 0 0 1 0 6.8M18.3 6.1a8.2 8.2 0 0 1 0 11.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  speakerOff: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M4 9v6h4l5 4.4V4.6L8 9z"/><path d="M16 9.4l5.2 5.2M21.2 9.4L16 14.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="5.4" y="10.6" width="13.2" height="9.8" rx="2.4"/><path d="M8.2 10.6V8.2a3.8 3.8 0 0 1 7.6 0v2.4" fill="none" stroke="currentColor" stroke-width="2.3"/></svg>',
  crown: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 18h18l-1.2-9-4.6 3.4L12 5.6 8.8 12.4 4.2 9z"/><rect x="4.4" y="19.2" width="15.2" height="2" rx="1"/></svg>',
  sword: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M19.8 2.6l1.6 1.6-9.4 11.2-2-2-1.4-.6z"/><path d="M7.6 14.2l2.2 2.2-2 2-1.3 3-3-1.3 2-2-1.1-2.7 2.5-2.5z"/></svg>',
  shieldIc: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.4l8 3v6.2c0 5-3.4 8.4-8 10-4.6-1.6-8-5-8-10V5.4z"/></svg>',
  coin: '<svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="10" cy="16.6" rx="7.6" ry="3.6"/><ellipse cx="10" cy="12.8" rx="7.6" ry="3.6"/><ellipse cx="14" cy="8" rx="7.6" ry="3.6"/><ellipse cx="14" cy="7" rx="7.6" ry="3.4" fill="#ffd97a"/></svg>',
  // The menu handle on an in-match player card. Three drawn dots, never a
  // horizontal ellipsis character: test/house-rules.mjs reads this file and
  // rejects seven glyph ranges in it.
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.2" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.8" cy="12" r="1.9"/></svg>',
  // A destroyed seat's score. A drawn mark in place of a glyph, for the same
  // reason as the handle above: the skull character it replaces sat in that
  // score as a four-digit escape, which the house rules did not decode until
  // build 10. Rounded cranium, eye sockets cut out by the even-odd rule, a
  // jaw with three tooth notches; the walls beside and between the sockets
  // are 2.3 wide, the lock's stroke weight.
  wreck: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2.2c4.9 0 8.6 3.5 8.6 8.2 0 2.8-1.2 4.9-3.05 6.1v4.7c0 .35-.25.6-.6.6H15.9v-3.2h-1.5v3.2h-1.65v-3.2h-1.5v3.2H9.6v-3.2H8.1v3.2H7.05c-.35 0-.6-.25-.6-.6v-4.7C4.6 15.3 3.4 13.2 3.4 10.4c0-4.7 3.7-8.2 8.6-8.2zM5.75 11.3a2.55 2.9 0 1 0 5.1 0 2.55 2.9 0 1 0-5.1 0zm7.4 0a2.55 2.9 0 1 0 5.1 0 2.55 2.9 0 1 0-5.1 0z"/></svg>',
};

const ICONS = {
  cannon: `<svg viewBox="0 0 24 24"><path d="M3.4 8.6h8.2l4.1 1.9a2.6 2.6 0 010 3l-4.1 1.9H3.4z" fill="#b8c2d2"/><path d="M3.4 8.6h8.2l3.4 1.6H3.4z" fill="#dde4ee"/><rect x="4.6" y="8.1" width="2.1" height="7.8" rx=".5" fill="#c98a4b"/><path d="M15.7 9.6l4.9 1.6a1 1 0 010 1.6l-4.9 1.6a2.6 2.6 0 000-4.8z" fill="#ff5a52"/><path d="M1.6 8.1h1.9v7.8H1.6z" fill="#7c8698"/></svg>`,
  mortar: `<svg viewBox="0 0 24 24"><path d="M12 1.6c2.5 3 3.9 5.6 3.9 8.6v6.3H8.1V10.2c0-3 1.4-5.6 3.9-8.6z" fill="#4d5a44"/><path d="M12 1.6c1.2 1.5 2.1 2.8 2.7 4.1l-1 1.8H8.9C9.7 5.5 10.7 3.7 12 1.6z" fill="#ffb02e"/><rect x="7.8" y="11.4" width="8.4" height="1.9" fill="#2f3a2b"/><path d="M9.2 16.5h5.6l1.9 5.9-2.5-1.7-2.2 1.9-2.2-1.9-2.5 1.7z" fill="#3a4436"/></svg>`,
  volley: `<svg viewBox="0 0 24 24"><path d="M4.6 3.6c1.3 1.3 2 2.7 2 4.3v6.4H2.6V7.9c0-1.6.7-3 2-4.3z" fill="#7c6cff"/><path d="M2.6 14.3h4L4.6 18z" fill="#4a3fb0"/><path d="M12 1.6c1.4 1.5 2.1 3 2.1 4.7v7.6h-4.2V6.3c0-1.7.7-3.2 2.1-4.7z" fill="#a99cff"/><path d="M9.9 13.9h4.2L12 18z" fill="#4a3fb0"/><path d="M19.4 3.6c1.3 1.3 2 2.7 2 4.3v6.4h-4V7.9c0-1.6.7-3 2-4.3z" fill="#7c6cff"/><path d="M17.4 14.3h4L19.4 18z" fill="#4a3fb0"/><g fill="#ffd23f" opacity=".9"><path d="M4.6 22l-1.3-3.2h2.6z"/><path d="M12 22.4l-1.5-3.6h3z"/><path d="M19.4 22l-1.3-3.2h2.6z"/></g></svg>`,
  railgun: `<svg viewBox="0 0 24 24"><rect x="1.4" y="6" width="12" height="2.4" rx="1.2" fill="#2f6b4e"/><rect x="1.4" y="15.6" width="12" height="2.4" rx="1.2" fill="#2f6b4e"/><g stroke="#3ce88f" stroke-width="1.6" stroke-linecap="round" opacity=".95" fill="none"><path d="M4 8.6v6.8"/><path d="M8.4 8.6v6.8"/><path d="M12.4 8.6v6.8"/></g><path d="M3.4 10.4h9.8l9.4 1.4a.2.2 0 010 .4l-9.4 1.4H3.4z" fill="#d6ffe9"/><path d="M3.4 10.4h4.2v3.2H3.4z" fill="#3ce88f"/></svg>`,
  cluster: `<svg viewBox="0 0 24 24"><path d="M12 1.3c1.7 1.7 2.6 3.3 2.6 4.9v.9H9.4v-.9c0-1.6.9-3.2 2.6-4.9z" fill="#e0e6f0"/><path d="M8.7 7.1h6.6v6.1H8.7z" fill="#ffd23f"/><path d="M8.7 7.1h6.6v1.5H8.7z" fill="#fff0a8"/><g fill="#b8890f"><rect x="10.6" y="7.1" width=".9" height="6.1"/><rect x="12.6" y="7.1" width=".9" height="6.1"/></g><path d="M8.7 13.2h6.6l-1 2-1.3-1.2-1.3 1.4-1.3-1.4-1.7 1.2z" fill="#8a6c14"/><g fill="#ff9d3d"><rect x="2.6" y="16.4" width="3.2" height="4.2" rx="1" transform="rotate(-20 4.2 18.5)"/><rect x="10.4" y="17.8" width="3.2" height="4.2" rx="1"/><rect x="18.2" y="16.4" width="3.2" height="4.2" rx="1" transform="rotate(20 19.8 18.5)"/></g><g stroke="#ffd23f" stroke-width="1" fill="none" opacity=".6"><path d="M10 15.4L5.2 16.6"/><path d="M12 15.6v1.9"/><path d="M14 15.4l4.8 1.2"/></g></svg>`,
  napalm: `<svg viewBox="0 0 24 24"><path d="M12 22c-4 0-7-2.6-7-6.5C5 10 9 8.5 9 4c2.5 1.5 3.6 4 3.2 6.2C14 9 15 7.5 15 5.5c3 2.3 4 5.5 4 8 0 5-3 8.5-7 8.5z" fill="#ff6a3d"/><path d="M12 22c-2 0-3.5-1.6-3.5-3.7 0-2.4 2-3.5 3.2-5.8 1.6 1.8 3.8 3.2 3.8 5.7S14 22 12 22z" fill="#ffd23f"/></svg>`,
  gas: `<svg viewBox="0 0 24 24"><g fill="#9dde4b"><circle cx="8" cy="10" r="4"/><circle cx="14" cy="8" r="4.6"/><circle cx="17" cy="12" r="3.4"/><circle cx="11" cy="12.5" r="4"/></g><g fill="#6fae2b"><circle cx="8" cy="18" r="1.2"/><circle cx="13" cy="19.5" r="1.4"/><circle cx="17" cy="17.5" r="1.1"/></g></svg>`,
  airstrike: `<svg viewBox="0 0 24 24"><path d="M1.4 6.9l7.6 1.2 3.1-3.4 1.9.5-1.2 3.4 6.4 1-.4-2.1 1.7.3.9 3.2-19.2 1.1z" fill="#54c8ff"/><g fill="#9fdcff"><path d="M6.6 14.2l-1.2 3.9-1.2-3.9z"/><path d="M12 15.6l-1.3 4.3-1.3-4.3z"/><path d="M17.4 14.2l-1.2 3.9-1.2-3.9z"/></g><path d="M2.6 21.8h18.8" stroke="#54c8ff" stroke-width="1.4" stroke-linecap="round" opacity=".55" fill="none"/></svg>`,
  buster: `<svg viewBox="0 0 24 24"><path d="M10.4 1.6h3.2v3.2h-3.2z" fill="#c98a4b"/><path d="M8.9 1.6h1.5v3.6L8 6.6zM15.1 1.6h-1.5v3.6L16 6.6z" fill="#7a5a30"/><rect x="10.2" y="4.6" width="3.6" height="6.2" fill="#c98a4b"/><rect x="10.2" y="4.6" width="1.3" height="6.2" fill="#e0a668"/><path d="M10.2 10.6h3.6L12 15.4z" fill="#8e969f"/><path d="M2.6 12.4h6.5l2.4 4.6-1.6 4.9H2.6z" fill="#6b5a34"/><path d="M21.4 12.4h-6.5l-2.4 4.6 1.6 4.9h7.3z" fill="#6b5a34"/><path d="M2.6 12.4h6.5l1 1.9H2.6zM21.4 12.4h-6.5l-1 1.9h7.5z" fill="#a6d878"/></svg>`,
  wall: `<svg viewBox="0 0 24 24"><path d="M1.4 20.4c1.9 0 3.1-2.6 4.6-5.6C7.9 10.9 9.6 6.6 12 6.6s4.1 4.3 6 8.2c1.5 3 2.7 5.6 4.6 5.6z" fill="#8a5a2b"/><path d="M1.4 20.4c1.9 0 3.1-2.6 4.6-5.6C7.9 10.9 9.6 6.6 12 6.6v13.8z" fill="#a06b35"/><path d="M12 6.6c-1.2 0-2.2 1.1-3.1 2.6h6.2C14.2 7.7 13.2 6.6 12 6.6z" fill="#6fb04a"/><g stroke="#6b451f" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".65"><path d="M6.9 16.4h3.4"/><path d="M13.7 16.4h3.4"/><path d="M9.6 12.6h4.8"/></g><path d="M1.4 20.4h21.2v1.9H1.4z" fill="#5d3c1c"/></svg>`,
  minigun: `<svg viewBox="0 0 24 24"><g fill="#aeb9c9"><rect x="6" y="8.2" width="13" height="1.9" rx=".9"/><rect x="6" y="11" width="15" height="1.9" rx=".9"/><rect x="6" y="13.8" width="13" height="1.9" rx=".9"/></g><rect x="3.4" y="7.4" width="4.4" height="9.2" rx="1.6" fill="#5b6572"/><rect x="1.6" y="10.4" width="2.4" height="3.2" rx=".8" fill="#39424e"/><g fill="#ffd9a0"><rect x="20" y="8.4" width="2.4" height="1.4" rx=".7"/><rect x="21.4" y="11.2" width="2.4" height="1.4" rx=".7"/><rect x="20" y="14" width="2.4" height="1.4" rx=".7"/></g></svg>`,
  // The four clubs read as the REAL club heads (Jordan, 8.22): iron = angled
  // grooved blade on a hosel, driver = big round-crowned wood, putter = flat
  // mallet with an alignment stripe, and the wedge (owner, 2026-10-06) = a
  // taller, open-faced copper blade with a wide sole and three grooves, so it
  // reads as the lofted club beside the steel iron. Shared anatomy: dark grip
  // cap top-right, steel shaft running down-left into the head.
  golfball: `<svg viewBox="0 0 24 24"><path d="M20.2 1.6 18.4 4" stroke="#7c8698" stroke-width="2.8" stroke-linecap="round"/><path d="M18.7 3.6 10.2 14.8" stroke="#c9cfd8" stroke-width="1.6" stroke-linecap="round"/><path d="M10.6 14.2c-.7 0-1.3.4-1.7 1l-2.6 3.9c2.2 1.6 5.6 1.9 8.2.7 1.5-.7 2.4-1.9 2.3-3.1-.1-1.3-1.3-2.2-3-2.4z" fill="#c9cfd8" stroke="#7c8698" stroke-width=".9"/><path d="M8.6 17.4l6.2.7M7.8 18.7l6.4.7" stroke="#7c8698" stroke-width=".8" stroke-linecap="round"/></svg>`,
  driver: `<svg viewBox="0 0 24 24"><path d="M20.2 1.6 18.4 4" stroke="#7c8698" stroke-width="2.8" stroke-linecap="round"/><path d="M18.7 3.6 10.9 13.6" stroke="#c9cfd8" stroke-width="1.6" stroke-linecap="round"/><path d="M4.4 17.1c0-2.6 2.5-4.6 5.7-4.6 3.6 0 6.3 2.1 6.3 4.7 0 2.6-2.7 4.2-6 4.2-3.4 0-6-1.7-6-4.3z" fill="#3d4550" stroke="#20262e" stroke-width=".9"/><path d="M5.3 15.5c.8-1.2 2.6-2 4.8-2" stroke="#e8ecf2" stroke-width=".9" fill="none" stroke-linecap="round"/><path d="M4.5 16.4c-.3.5-.4 1.1-.3 1.7" stroke="#e8ecf2" stroke-width="1.1" fill="none" stroke-linecap="round"/></svg>`,
  wedge: `<svg viewBox="0 0 24 24"><path d="M20.2 1.6 18.4 4" stroke="#7c8698" stroke-width="2.8" stroke-linecap="round"/><path d="M18.7 3.6 11.4 12.6" stroke="#c9cfd8" stroke-width="1.6" stroke-linecap="round"/><path d="M11.8 12.2c-.8.1-1.5.6-1.9 1.3L5.8 19.4c2.4 1.9 6.3 2.3 9.1 1.1 1.6-.7 2.5-2 2.4-3.4-.2-2.3-1.9-4.6-5.5-4.9z" fill="#e8a467" stroke="#9a6534" stroke-width=".9"/><path d="M9.2 15.6l5.8.3M8.1 17.2l6.8.4M7.1 18.8l6.9.4" stroke="#9a6534" stroke-width=".8" stroke-linecap="round"/><path d="M7.6 20.4c2 .8 4.5.9 6.5.3" stroke="#ffe0bd" stroke-width=".8" fill="none" stroke-linecap="round"/></svg>`,
  putter: `<svg viewBox="0 0 24 24"><path d="M18.6 1.6 17 4.1" stroke="#7c8698" stroke-width="2.8" stroke-linecap="round"/><path d="M17.4 3.7 12.4 15.6" stroke="#c9cfd8" stroke-width="1.6" stroke-linecap="round"/><rect x="5.4" y="15.8" width="12.4" height="4.2" rx="1.5" fill="#8affde" stroke="#3f9a7c" stroke-width=".9"/><path d="M5.6 16.6c-.2.3-.2 2.4 0 2.7" stroke="#e8fffa" stroke-width="1" stroke-linecap="round"/><path d="M11.6 15.9v1.8" stroke="#0a1020" stroke-width="1.3" stroke-linecap="round"/></svg>`,
  teleport: `<svg viewBox="0 0 24 24"><path d="M2.6 12l3.3-5.4L9.2 12l-3.3 5.4z" fill="none" stroke="#c86bff" stroke-width="1.7" stroke-linejoin="round" opacity=".8"/><path d="M14.8 12l3.3-5.4L21.4 12l-3.3 5.4z" fill="#c86bff"/><path d="M10.6 8.7L13.9 12l-3.3 3.3" fill="none" stroke="#6be7ff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20.6h16" stroke="#8a93a8" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  nuke: `<svg viewBox="0 0 24 24"><path d="M8.4 18.1L5.2 22.5h3.2zM15.6 18.1l3.2 4.4h-3.2z" fill="#2b323c"/><path d="M8.7 17.4h6.6l1.6 5.1H7.1z" fill="#3d4652"/><path d="M12 1.5c3.4 3.4 5.3 7.1 5.3 10.4 0 2.4-.8 4.4-1.9 5.9H8.6c-1.1-1.5-1.9-3.5-1.9-5.9C6.7 8.6 8.6 4.9 12 1.5z" fill="#aeb9c9"/><path d="M12 1.5C8.6 4.9 6.7 8.6 6.7 11.9c0 1.6.4 3.1 1 4.3V5.4z" fill="#d7e0ec"/><path d="M6.9 8.5h10.2v6.6H6.9z" fill="#26350f"/><g fill="#b6ff5a"><path d="M12 11.8l-1.6-3.1a3.6 3.6 0 013.2 0z"/><path d="M12 11.8l-1.6-3.1a3.6 3.6 0 013.2 0z" transform="rotate(120 12 11.8)"/><path d="M12 11.8l-1.6-3.1a3.6 3.6 0 013.2 0z" transform="rotate(240 12 11.8)"/><circle cx="12" cy="11.8" r=".9"/></g></svg>`,
};
const TRAJ = {
  cannon: `<svg viewBox="0 0 24 14"><path d="M2 12 Q12 1 22 12" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><circle cx="22" cy="12" r="1.9" fill="#ff5a52"/></svg>`,
  mortar: `<svg viewBox="0 0 24 14"><path d="M5 13 Q12 -6 19 13" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><circle cx="19" cy="13" r="2.2" fill="#ffb02e"/></svg>`,
  volley: `<svg viewBox="0 0 24 14"><g stroke="#aeb9d6" stroke-width="1.2" fill="none"><path d="M2 13 Q8 4 14 13"/><path d="M2 13 Q10 1 18 13"/><path d="M2 13 Q12 0 21 12"/></g></svg>`,
  railgun: `<svg viewBox="0 0 24 14"><path d="M2 8h16" stroke="#3ce88f" stroke-width="1.8"/><path d="M17 4.6l6 3.4-6 3.4z" fill="#3ce88f"/></svg>`,
  cluster: `<svg viewBox="0 0 24 14"><path d="M2 12 Q8 1 13 4" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><g stroke="#ffd23f" stroke-width="1.3" fill="none"><path d="M13 4L9 12"/><path d="M13 4L14 12"/><path d="M13 4L19 12"/></g></svg>`,
  napalm: `<svg viewBox="0 0 24 14"><path d="M2 11 Q8 0 13 3" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><g stroke="#ff6a3d" stroke-width="1.2" fill="none"><path d="M13 3L9 10"/><path d="M13 3L14 10"/><path d="M13 3L19 10"/></g><g fill="#ff6a3d"><circle cx="9" cy="12" r="1.4"/><circle cx="14" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/></g></svg>`,
  gas: `<svg viewBox="0 0 24 14"><path d="M2 12 Q9 1 15 8" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><g fill="#9dde4b" opacity=".9"><circle cx="17" cy="9" r="2.7"/><circle cx="20.5" cy="8" r="2"/><circle cx="15.5" cy="11" r="2"/></g></svg>`,
  airstrike: `<svg viewBox="0 0 24 14"><path d="M2 11 Q6 3 10 5" stroke="#aeb9d6" stroke-width="1.3" fill="none"/><g stroke="#54c8ff" stroke-width="1.3" fill="none"><path d="M14 1v6"/><path d="M18 0v6"/><path d="M22 1v6"/></g><g fill="#54c8ff"><path d="M14 11l-2-3.4h4z"/><path d="M18 10l-2-3.4h4z"/><path d="M22 11l-2-3.4h4z"/></g></svg>`,
  buster: `<svg viewBox="0 0 24 14"><path d="M2 9 Q9 0 16 6" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><path d="M14 9h8" stroke="#7a5a30" stroke-width="1.3"/><path d="M18 6v4" stroke="#c98a4b" stroke-width="1.8"/><path d="M18 14l-2.4-3.4h4.8z" fill="#c98a4b"/></svg>`,
  wall: `<svg viewBox="0 0 24 14"><path d="M2 12 Q9 2 15 8" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><rect x="16.5" y="3.5" width="5" height="9.5" rx="1" fill="#8a5a2b"/></svg>`,
  minigun: `<svg viewBox="0 0 24 14"><g stroke="#ffd9a0" stroke-width="1.3" fill="none"><path d="M2 11 Q9 4 16 7.5"/><path d="M2 12.5 Q10 6.5 17.5 9.5"/><path d="M3 13.5 Q11 9 19 11.5"/></g></svg>`,
  golfball: `<svg viewBox="0 0 24 14"><path d="M2 12 Q7 3 11 8 Q13 10.5 15 9.5 Q18 8 21 11.5" stroke="#aeb9d6" stroke-width="1.5" fill="none"/><circle cx="21.2" cy="11.6" r="1.6" fill="#f4f6f2"/></svg>`,
  driver: `<svg viewBox="0 0 24 14"><path d="M2 12 Q8 1 14 6 Q18 9.4 22 11.6" stroke="#aeb9d6" stroke-width="1.5" fill="none"/><circle cx="22" cy="11.6" r="1.6" fill="#f4f6f2"/></svg>`,
  // The Wedge: a tall arc that comes down steeply and short, then a backspin
  // curl beside the ball where it checks up.
  wedge: `<svg viewBox="0 0 24 14"><path d="M2 12.6 Q8 -9 14 11.6" stroke="#aeb9d6" stroke-width="1.5" fill="none"/><circle cx="14.6" cy="11.6" r="1.6" fill="#f4f6f2"/><path d="M19.6 10.2a2.3 2.3 0 1 0-1.2 3" stroke="#e8a467" stroke-width="1.2" fill="none" stroke-linecap="round"/><path d="M19.6 8.4v2.1h-2" stroke="#e8a467" stroke-width="1.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  putter: `<svg viewBox="0 0 24 14"><path d="M2 11.6h17" stroke="#aeb9d6" stroke-width="1.5" stroke-dasharray="3 2.4" fill="none"/><circle cx="21" cy="11.6" r="1.6" fill="#f4f6f2"/></svg>`,
  teleport: `<svg viewBox="0 0 24 14"><path d="M3 12 Q11 0 18 9.5" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><path d="M3 12l2.1-3 2.1 3-2.1 3z" fill="none" stroke="#c86bff" stroke-width="1.2" stroke-linejoin="round"/><path d="M18 9.5l2.1-3 2.1 3-2.1 3z" fill="#c86bff"/><path d="M9.4 3.4l2.2 2.2-2.2 2.2" fill="none" stroke="#6be7ff" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  nuke: `<svg viewBox="0 0 24 14"><path d="M2 12 Q10 0 17 8" stroke="#aeb9d6" stroke-width="1.6" fill="none"/><circle cx="18" cy="9" r="4" fill="#b6ff5a" opacity=".4"/><circle cx="18" cy="9" r="1.8" fill="#b6ff5a"/></svg>`,
};

// ---------------------------------------------------------------------------
// Audio (synthesized, no assets — works offline)
// ---------------------------------------------------------------------------
const Audio = {
  ctx: null, muted: localStorage.getItem('pt_mute') === '1',
  ensure() {
    if (this.muted) return null;
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; } }
    // 'suspended' (Chrome autoplay policy) and 'interrupted' (iOS call /
    // backgrounding) both need a resume; it only sticks when this runs inside
    // a user gesture — the global pointerdown unlock guarantees one.
    if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    return this.ctx;
  },
  fire() {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(680, t); o.frequency.exponentialRampToValueAtTime(180, t + 0.18);
    g.gain.setValueAtTime(0.18, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.22);
  },
  // `vol` scales both gains: a World Boss fight plays other players' blasts
  // quieter than your own (spec 6.7). The default leaves every turn-based
  // boom exactly as loud as it was.
  boom(r, vol = 1) {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime, dur = Math.min(1.1, 0.35 + r / 900);
    const n = c.createBufferSource(), buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * dur)), c.sampleRate);
    const d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    n.buffer = buf; const lp = c.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(120, t + dur);
    const ng = c.createGain(); ng.gain.setValueAtTime(Math.min(0.5, 0.25 + r / 1400) * vol, t); ng.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(lp).connect(ng).connect(c.destination); n.start(t); n.stop(t + dur);
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + dur);
    g.gain.setValueAtTime(0.3 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur);
  },
  warp() {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(1800, t + 0.30);   // spin-up
    o.frequency.exponentialRampToValueAtTime(95, t + 0.75);     // fall away
    f.type = 'bandpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.34);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.28);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    o.connect(f).connect(g).connect(c.destination); o.start(t); o.stop(t + 0.82);
    const s = c.createOscillator(), sg = c.createGain();   // hard snap on transit
    s.type = 'square';
    s.frequency.setValueAtTime(880, t + 0.30); s.frequency.exponentialRampToValueAtTime(180, t + 0.44);
    sg.gain.setValueAtTime(0.0001, t + 0.29); sg.gain.linearRampToValueAtTime(0.14, t + 0.31);
    sg.gain.exponentialRampToValueAtTime(0.001, t + 0.50);
    s.connect(sg).connect(c.destination); s.start(t + 0.29); s.stop(t + 0.52);
  },
  // Air Strike delivery — a turbine drone that swells as the bomber runs in and
  // falls away behind it. `dur` is the aircraft's wall-clock life, in seconds.
  plane(dur) {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime, d = Math.max(1.2, Math.min(9, dur || 4));
    const n = c.createBufferSource();
    const buf = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * d)), c.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
    n.buffer = buf;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(240, t);
    bp.frequency.linearRampToValueAtTime(760, t + d * 0.55);      // closing
    bp.frequency.linearRampToValueAtTime(190, t + d);             // and away
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.linearRampToValueAtTime(0.085, t + d * 0.35);
    ng.gain.setValueAtTime(0.085, t + d * 0.62);
    ng.gain.exponentialRampToValueAtTime(0.0005, t + d);
    n.connect(bp).connect(ng).connect(c.destination); n.start(t); n.stop(t + d);
    const o = c.createOscillator(), g = c.createGain();          // low turbine beat
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(74, t);
    o.frequency.linearRampToValueAtTime(96, t + d * 0.55);
    o.frequency.linearRampToValueAtTime(62, t + d);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 340;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.07, t + d * 0.35);
    g.gain.exponentialRampToValueAtTime(0.0005, t + d);
    o.connect(lp).connect(g).connect(c.destination); o.start(t); o.stop(t + d);
  },
  // One bomb leaving the bay — a short descending whistle. Deliberately quiet:
  // five of these overlap during a stick.
  whistle() {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(1500, t + 0.05);
    o.frequency.exponentialRampToValueAtTime(420, t + 0.72);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.78);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.8);
  },
  // Time-stretch cue: a long descending filtered sweep + a sub thump, so the
  // slow-motion is audible even with the phone speaker at arm's length.
  killcam() {
    const c = this.ensure(); if (!c) return;
    const t = c.currentTime;
    const o = c.createOscillator(), g = c.createGain(), f = c.createBiquadFilter();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(520, t); o.frequency.exponentialRampToValueAtTime(58, t + 1.15);
    f.type = 'lowpass'; f.Q.value = 3;
    f.frequency.setValueAtTime(2400, t); f.frequency.exponentialRampToValueAtTime(240, t + 1.10);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.13, t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.001, t + 1.25);
    o.connect(f).connect(g).connect(c.destination); o.start(t); o.stop(t + 1.3);
    const s = c.createOscillator(), sg = c.createGain();
    s.type = 'sine'; s.frequency.setValueAtTime(150, t); s.frequency.exponentialRampToValueAtTime(42, t + 0.7);
    sg.gain.setValueAtTime(0.22, t); sg.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    s.connect(sg).connect(c.destination); s.start(t); s.stop(t + 0.85);
  },
  chime(win) {
    const c = this.ensure(); if (!c) return;
    const notes = win ? [523, 659, 784, 1046] : [392, 330, 262];
    notes.forEach((f, i) => {
      const t = c.currentTime + i * 0.12, o = c.createOscillator(), g = c.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.2, t + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.32);
    });
  },
};
// Autoplay unlock: EVERY pointer/key gesture (re)arms the context. This covers
// entry paths that never click a home button — deep-link ?room= auto-join and
// resume-on-reload — and re-resumes after iOS 'interrupted'. Kept attached for
// life: once running, ensure() is two cheap property checks per tap.
window.addEventListener('pointerdown', () => { Audio.ensure(); }, { capture: true, passive: true });
window.addEventListener('keydown', () => { Audio.ensure(); }, { capture: true });

$('muteBtn').onclick = () => {
  Audio.muted = !Audio.muted; localStorage.setItem('pt_mute', Audio.muted ? '1' : '0');
  $('muteBtn').innerHTML = Audio.muted ? UI_IC.speakerOff : UI_IC.speakerOn;
  if (!Audio.muted) Audio.ensure();
};

// ---------------------------------------------------------------------------
// Canvas + camera (full-resolution crisp rendering)
// ---------------------------------------------------------------------------
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
// Crisp, HD rendering: the battlefield draws at FULL device resolution (backing
// store = CSS size × devicePixelRatio) with smoothing on, so edges are sharp on
// retina screens. All draw code works in CSS pixels (view.cssW/cssH).
let view = { cssW: 0, cssH: 0, dispW: 0, dispH: 0, pix: 1 };
const cam = { zoom: 0.05, cx: 9000, cy: 6000 };
// True from the moment resize() clears the canvas until draw() next paints it
// (draw() reads it at the screen shake). Kept apart from `view`, whose fields
// are the canvas's size and nothing else.
let canvasBlank = true;

// The canvas's resolution cap, in device pixels per CSS pixel. 3 everywhere
// but a World Boss fight, whose Arena detail (spec 6.10) lowers it to 2 or 1.5
// on a phone that cannot keep up (WB_HOST.setDprCap); leaving the fight puts
// it back to 3.
let dprCap = 3;
function setDprCap(c) {
  dprCap = Math.max(1, Math.min(3, Number(c) || 3));
  resize();
}

function resize() {
  // Size to the CANVAS's own box, not the stage — the canvas is inset from the
  // notch/speaker on iPhones (CSS safe-area), so this keeps the world un-squished.
  const dw = canvas.clientWidth || $('stage').clientWidth;
  const dh = canvas.clientHeight || $('stage').clientHeight;
  const dpr = Math.max(1, Math.min(3, dprCap, window.devicePixelRatio || 1));
  view.cssW = Math.max(2, dw);
  view.cssH = Math.max(2, dh);
  view.dispW = dw; view.dispH = dh;
  canvas.width = Math.round(dw * dpr);    // a new size clears every pixel to transparent
  canvas.height = Math.round(dh * dpr);
  canvasBlank = true;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
}
window.addEventListener('resize', resize);

// Is the rotation shim live? CSS owns the answer (--rotated, set by the gated
// shim block in styles.css), so the 500px threshold and the .cc-free latch are
// defined in exactly one place instead of being re-derived here and drifting.
// Read on resize only: the drum drag below is the aim control's hot path and a
// getComputedStyle call there is a synchronous style flush on every pointermove.
let ccRotated = false;
function syncRotated() {
  ccRotated = getComputedStyle(document.documentElement)
    .getPropertyValue('--rotated').trim() === '1';
}
syncRotated();
window.addEventListener('resize', syncRotated);
window.addEventListener('orientationchange', syncRotated);

// A window can now be RESIZED under a running match (iPadOS 26 Split View,
// Slide Over, Stage Manager, or just a drag of the divider). dockSlidePx()
// refuses to measure while collapsed — correctly, since the negative margin
// would lie — and caches dockFullH, so a resize while the dock is shut leaves
// --dock-slide describing the OLD height and the visible sliver drifts off the
// bottom edge. This is the same correction land() already performs after a
// collapse, applied to the other way the height can change.
window.addEventListener('resize', () => {
  const d = $('dock');
  if (!d || !d.classList.contains('collapsed')) return;
  const h = d.getBoundingClientRect().height;
  if (h > DOCK_SLIVER) d.style.setProperty('--dock-slide', Math.round(h - DOCK_SLIVER) + 'px');
});

const wx2s = (x) => (x - cam.cx) * cam.zoom + view.cssW / 2;
const wy2s = (y) => (y - cam.cy) * cam.zoom + view.cssH / 2;
const s2wx = (sx) => (sx - view.cssW / 2) / cam.zoom + cam.cx;

function fullZoom() { return view.cssW / WW(); }
// Most zoomed-out = fill the screen WIDTH exactly, so the map's side edges (and the
// void beyond them) never come into view. Sky fills any vertical overflow, so there's
// no top/bottom edge either. Both tanks (near x=900 / WW-900) stay on screen.
// ...but width-only degenerates in a TALL window. iPadOS 26 makes every window
// resizable, so the canvas can be near-square or taller than wide, and against a
// 48000x13500 world (3.56:1) filling the width alone framed roughly 52,000 world
// units of HEIGHT at 834 wide — the terrain became a sliver under a wall of sky.
// So also refuse to frame more than TALL_CAP worlds of height.
//
// The cap, not the naive max(cssW/WW(), cssH/WH()): that version raises the
// pinch-out floor on EVERY phone (a 932x390 canvas goes 0.0194 -> 0.0289) and
// costs about a third of the survey range, which is a real regression to the
// camera doctrine above. TALL_CAP 2.0 only binds above a canvas aspect of
// 0.5625 (= 13500*2/48000). The tallest canvas a phone can produce is an
// iPhone SE in landscape with the dock COLLAPSED to its sliver, about 667x321,
// ratio 0.481 — so on a phone the width term always wins and nothing changes.
const TALL_CAP = 2.0;
// GOLF IS THE ONE EXCEPTION to "the void beyond the edges never comes into
// view", because in golf the edges are a rule: a ball that flies past either
// end of the course is out of bounds (owner, 2026-10-07: "make it obvious that
// either side of the end of the screen is out of bounds"). With the camera held
// inside the map, a short hole's two ends sat exactly on the screen's own edges
// with nothing beyond them to show. So in golf the camera may look
// GOLF_OB_PX screen pixels past each end, which is where drawGolfBounds()
// paints the out-of-bounds strip. Screen pixels, not world units, so the strip
// and its label are the same size at every zoom.
//
// THE GOLF FLOOR FOLLOWS THE PLAYER'S ZOOM. A hole opens at START_ZOOM, and
// from there in, the floor is the whole-course fit every mode uses, so a short
// hole opens at exactly the zoom it had before update 8 round 2 and its tanks
// read the full 15% bigger the owner asked for. A fixed floor with room for
// both strips (80 px of the width) framed that opening about 9% smaller at 874
// wide and 12% at 667, which cancelled most of the bigger tank (round 2
// review). At that opening the course fills the width, so cameraTarget() shows
// the end nearer the ball with its strip whole and keeps the far end off the
// screen. Pinching out below START_ZOOM lowers the floor smoothly to the
// two-strip fit, where the whole course sits between both strips.
// The user zoom is a parameter so the shot follow can ask for the floor of
// the view at user zoom 1 (followBase) without touching the player's own.
const GOLF_OB_PX = 40;
function minMapZoom(uz = S.userZoom) {
  const fit = Math.max(view.cssW / WW(), view.cssH / (WH() * TALL_CAP));
  if (S.mode !== 'golf') return fit;
  const strips = Math.max(Math.max(2, view.cssW - 2 * GOLF_OB_PX) / WW(), view.cssH / (WH() * TALL_CAP));
  return Math.max(strips, fit * Math.min(1, uz / START_ZOOM));
}
const clampUserZoom = (z) => Math.max(0.25, Math.min(6, Number.isFinite(z) ? z : 1));
// A fresh match opens WIDER than the fit-all baseline (userZoom 1) — you read
// the whole battlefield first and pinch in when you want the detail.
const START_ZOOM = 0.62;
const finite = (v, fb) => (Number.isFinite(v) ? v : fb);

// Aim zoom baseline. COMBAT: fit every tank still fighting (plus margin) — on
// the 48k map neither the whole-map view (tanks become specks) nor the old
// own-tank band (enemy off-screen) works; 'see all player tanks' is the rule.
// GOLF keeps its terrain-band framing: the course is far wider than any screen
// and the cup is flagged, so framing 'all tanks' would mean nothing there.
function aimZoom() {
  const fzW = fullZoom();
  const band = WH() - S.minY;
  if (S.mode === 'golf') {
    if (band * fzW >= view.cssH * 0.42) return fzW;
    return Math.min(0.14, Math.max(fzW, view.cssH / (band + 1400)));
  }
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < S.n; i++) {
    if (S.alive[i] === false || !S.tanks[i]) continue;
    xmin = Math.min(xmin, S.tanks[i].x); xmax = Math.max(xmax, S.tanks[i].x);
    ymin = Math.min(ymin, S.tanks[i].y); ymax = Math.max(ymax, S.tanks[i].y);
  }
  if (!Number.isFinite(xmin)) return Math.max(minMapZoom(), Math.min(0.14, fzW));
  const spanX = Math.max(9000, (xmax - xmin) + 7000);   // breathing room both sides
  const spanY = Math.max(6500, (ymax - ymin) + 5200);   // arc headroom + ground
  const zFit = Math.min(view.cssW / spanX, view.cssH / spanY);
  return Math.max(minMapZoom(), Math.min(0.14, zFit));
}

// AIM FOCUS: while it is your turn to aim, ease the camera in a little so
// your tank reads bigger. This scales the zoom target only. The existing
// survey blend in cameraTarget() then shifts the frame toward your tank in
// proportion, and that is what keeps the opponent on screen. Keep it mild:
// Jordan rejected 2.4x as far too much.
const AIM_FOCUS_ZOOM = 1.35;
function aimFocusActive() {
  return MOTION_OK && S.playing && !S.anim && S.turn === S.you
    && S.mode !== 'golf' && S.alive[S.you] !== false && !!S.tanks[S.you]
    && !(S.warp && S.warp.seat === S.you && S.warp.t < S.warp.dur);
}

// The camera frames YOUR tank, and you control the zoom. The owner's rule for
// shots (answer 50) is the one exception besides the killcam: a shot that
// flies off the screen is followed. The camera zooms out; if the shot leaves
// that view too, the camera follows it (the shot has priority); it holds on
// the impact, then flies back to your tank at your zoom. The killcam still
// wins over the follow, and a pinch, pan or zoom hands the camera straight
// back to you. public/camera-follow.js holds that rule, stepFollow() below
// runs it every frame, and cameraTarget() blends its answer over your framing
// the way the killcam blends.
// Every output is finite-guarded — a zero-sized stage (hidden screen) or any
// transient NaN can never poison the camera.
//
// framingTarget() is your framing for a given user zoom, pans, aim focus and
// killcam: cameraTarget() asks it for the player's own, and followBase() for
// the whole-battle survey at user zoom 1 that the follow zooms out to.
function framingTarget(uz, panX, panY, aimFocus, K) {
  let tz = aimZoom() * uz;
  if (aimFocus) tz *= AIM_FOCUS_ZOOM;
  tz = Math.min(0.32, Math.max(minMapZoom(uz), tz));
  const focus = S.tanks[S.you] || S.tanks[0];
  const vw = view.cssW / tz, vh = view.cssH / tz;
  // Survey framing: at the default (fit-all) zoom the camera centres on the
  // WHOLE battle — bounds midpoint of everyone still fighting, both axes — and
  // eases back onto your own tank as you pinch in. Blend runs off the fit
  // baseline (not min-map zoom), so 'default view = every tank on screen'
  // holds on the 48k map. Golf skips the survey: it stays on your ball.
  const base = aimZoom();
  const surveyMix = S.mode === 'golf' ? 0
    : Math.max(0, Math.min(1, (base * 1.6 - tz) / (base * 0.6)));
  let xmin = Infinity, xmax = -Infinity, ysum = 0, ycnt = 0;
  for (let i = 0; i < S.n; i++) {
    if (S.alive[i] === false || !S.tanks[i]) continue;
    xmin = Math.min(xmin, S.tanks[i].x); xmax = Math.max(xmax, S.tanks[i].x);
    ysum += S.tanks[i].y; ycnt++;
  }
  const surveyX = Number.isFinite(xmin) ? (xmin + xmax) / 2 : focus.x;
  let tx = focus.x + (surveyX - focus.x) * surveyMix + panX;
  // BOSS FIGHT sits everything much lower in the frame: the WARLORD trades in
  // huge lobbed arcs, and Jordan's read was 'too much ground/lava, can't see
  // the sky to judge the trajectory'. The world clamp below caps the bias at
  // the world's top edge, so a big value is safe. Golf ignores both knobs
  // (surveyMix 0 + its own aimZoom branch); the killcam blends over them.
  const framedY = focus.y - vh * (S.mode === 'boss' ? 0.30 : 0.18);
  // On landscape, sit the tanks lower in the frame by default so you see more sky
  // (and less of the terrain wall). Then apply the user's vertical pan (S.panY).
  const skyBias = S.mode === 'boss' ? vh * 0.26 : (view.cssW > view.cssH ? vh * 0.13 : 0);
  const surveyY = (ycnt ? ysum / ycnt : focus.y) - skyBias;
  let ty = framedY + (surveyY - framedY) * surveyMix + panY;
  // KILLCAM takes the camera off your tank for a final blow: blend the whole
  // target toward a tight frame on the impact point, then unwind on the way
  // out. Ignores S.userZoom on purpose — it must tighten even from a full survey.
  if (K && K.mix > 0) {
    const kz = Math.min(0.30, Math.max(minMapZoom(uz), aimZoom() * KC.zoom));
    tz = tz + (kz - tz) * K.mix;
    tx = tx + (K.x - tx) * K.mix;
    ty = ty + ((K.y - (view.cssH / tz) * 0.08) - ty) * K.mix;
  }
  const ch = view.cssH / tz;
  tx = frameX(tx, tz);
  ty = ch >= WH() ? WH() - ch / 2 : Math.min(WH() - ch / 2, Math.max(ch / 2, ty));
  return { tz: finite(tz, 0.05), tx: finite(tx, WW() / 2), ty: finite(ty, WH() * 0.72) };
}
// The horizontal world clamp for a camera centred at tx at zoom tz. It is
// never lifted, not even while a shot is followed, so both your framing and
// the follow's blend pass through this one rule.
// Golf may frame its out-of-bounds strip past each end (see GOLF_OB_PX);
// every other mode stops at the map's edges, exactly as before (ob = 0).
// When the whole course is on screen but both strips are not (a short
// hole's opening zoom), the camera takes the end nearer the ball, or nearer
// where the player has panned, with its strip whole. Following the ball
// there instead put both ends at the screen's own edges for a ball near the
// middle, with a sliver of strip or none: the picture the owner asked to be
// rid of.
function frameX(tx, tz) {
  const cw = view.cssW / tz;
  const ob = S.mode === 'golf' ? GOLF_OB_PX / tz : 0;
  if (cw >= WW() + 2 * ob) return WW() / 2;
  if (ob && WW() * tz <= view.cssW + 0.5) return tx <= WW() / 2 ? cw / 2 - ob : WW() + ob - cw / 2;
  return Math.min(WW() + ob - cw / 2, Math.max(cw / 2 - ob, tx));
}
function cameraTarget() {
  if (!view.cssW || !view.cssH) {
    return { tz: finite(cam.zoom, 0.05), tx: finite(cam.cx, WW() / 2), ty: finite(cam.cy, WH() * 0.72) };
  }
  const n = framingTarget(S.userZoom, S.panX || 0, S.panY || 0, aimFocusActive(), S.killcam);
  const F = S.followTo;
  if (!F) return n;
  // The shot follow blends over your framing the way the killcam does: at
  // mix 1 the camera is the follow's own, and as the mix falls on the flight
  // back your framing takes over. The sides of the world and the ground still
  // hold, but the top is left open while the follow holds the camera: the
  // owner wants the shell followed to its apex however high it goes.
  const tz = n.tz + (F.z - n.tz) * F.mix;
  const tx = frameX(n.tx + (F.x - n.tx) * F.mix, tz);
  const ty = Math.min(WH() - view.cssH / tz / 2, n.ty + (F.y - n.ty) * F.mix);
  return { tz: finite(tz, 0.05), tx: finite(tx, WW() / 2), ty: finite(ty, WH() * 0.72) };
}

function updateCamera(dt) {
  stepFollow(dt);
  const { tz, tx, ty } = cameraTarget();
  if (!Number.isFinite(cam.zoom) || !Number.isFinite(cam.cx) || !Number.isFinite(cam.cy)) {
    cam.zoom = tz; cam.cx = tx; cam.cy = ty;      // self-heal from any bad state
    return;
  }
  // At full mix the follow's camera is drawn exactly: the helper already
  // eased it, continuous with the camera it was handed, and easing it again
  // here would leave the camera trailing the shell it is following. A cut is
  // drawn exactly too: under reduced motion every step of the follow is a
  // cut, the cut back to your tank (mix 0) included, and easing toward it
  // would turn that cut back into the travel reduced motion asks to avoid.
  if (S.followTo && (S.followTo.mix === 1 || S.followTo.cut)) { cam.zoom = tz; cam.cx = tx; cam.cy = ty; return; }
  const k = 1 - Math.exp(-dt * 4);
  cam.zoom += (tz - cam.zoom) * k;
  cam.cx += (tx - cam.cx) * k;
  cam.cy += (ty - cam.cy) * k;
}
function snapCamera() {
  const { tz, tx, ty } = cameraTarget();
  cam.zoom = tz; cam.cx = tx; cam.cy = ty;
}

// ---- The shot follow (public/camera-follow.js; spec 6.6, 6.12) ----
// The view the follow zooms out to: the whole-battle survey, your framing at
// user zoom 1 with no pan, focus or killcam. A player already zoomed out
// further is never zoomed in, so the user zoom is capped at 1, not set to it.
function followBase() {
  const t = framingTarget(Math.min(1, S.userZoom), 0, 0, false, null);
  return { x: t.tx, y: t.ty, z: t.tz };
}
// The world the followed camera keeps inside: its sides (golf's
// out-of-bounds strips included) and the ground. Its top limits only the
// zoomed-out view; the follow itself has no ceiling.
function followBounds() {
  return { x0: 0, x1: WW(), y0: 0, y1: WH(), padPx: S.mode === 'golf' ? GOLF_OB_PX : 0 };
}
// What the follow watches this frame: the shot playing (in the normal modes
// every shot, anyone's), the box round its live projectiles (every fragment
// of a split that is past its visible start and not done) with their mean
// velocity in world units per real second, whether every projectile is done,
// and where the shot ended. It only reads the playback: shell physics and
// playback never see the follow.
function followWatch() {
  const A = S.anim;
  if (!A || !Array.isArray(A.projectiles)) return { shot: null, box: null, done: false, end: null };
  const rate = playbackRate(A);
  let box = null, live = 0, vx = 0, vy = 0;
  for (const p of A.projectiles) {
    if (p.done || A.elapsed - p.delay < p.from) continue;
    const q = projPos(p);
    if (!q) continue;
    if (box) { box.x0 = Math.min(box.x0, q.x); box.y0 = Math.min(box.y0, q.y); box.x1 = Math.max(box.x1, q.x); box.y1 = Math.max(box.y1, q.y); }
    else box = { x0: q.x, y0: q.y, x1: q.x, y1: q.y, vx: 0, vy: 0 };
    // A one-point path has no segment, so it adds no speed to the mean.
    if (p.path.length > 1) {
      const j = Math.min(Math.floor(p.pos), p.path.length - 2);
      vx += (p.path[j + 1][0] - p.path[j][0]) * rate;
      vy += (p.path[j + 1][1] - p.path[j][1]) * rate;
    }
    live++;
  }
  if (box) { box.vx = vx / live; box.vy = vy / live; }
  const done = A.projectiles.every((p) => p.done);
  // The end is where the projectile that finishes last in playback time
  // stopped (the later one on a tie): it detonated there, vanished, or left
  // the world past a side.
  let end = null;
  if (done) {
    let last = -Infinity;
    for (const p of A.projectiles) {
      if (!p.path.length) continue;
      const k = p.delay + p.path.length - 1;
      if (k >= last) { last = k; const e = p.path[p.path.length - 1]; end = { x: e[0], y: e[1] }; }
    }
  }
  return { shot: A, box, done, end };
}
// One step of the follow, in real time, before the camera moves each frame.
// S.follow is the state the next step starts from; S.followTo is the target
// cameraTarget() blends in, null whenever the follow does not hold the camera.
// A hidden stage has nothing to frame, and a page that could not load the
// helper keeps the camera it always had instead of throwing every frame.
function stepFollow(dt) {
  // The owner's precedence is killcam > follow > aim focus > normal. An armed
  // killcam waits in 'idle' while the shell flies, so the follow runs until
  // it wakes; from then on the killcam frames the kill, exactly as it always
  // has, and the follow stays off for the rest of that shot.
  if (S.killcam && S.killcam.phase !== 'idle' && S.killcam.phase !== 'done') { cancelFollow(); return; }
  // Fingers still down on the battlefield are the player steering: a pinch
  // held from before the shot keeps the camera theirs, so the follow never
  // starts for that shot.
  if (pinchStart) cancelFollow();
  const w = followWatch();
  // A shot the player took back stays theirs through a frame the follow
  // cannot read (a hidden stage here, a camera that is not a number in the
  // helper), which answers with no state: forgetting the cancel would let
  // the next readable frame start the follow again on that same shot.
  const kept = S.follow && S.follow.phase === 'off' && S.follow.shot === w.shot ? S.follow : null;
  if (!view.cssW || !view.cssH || typeof CameraFollow === 'undefined') { S.follow = kept; S.followTo = null; return; }
  const r = CameraFollow.followStep(S.follow, {
    ...w,
    cam: { x: cam.cx, y: cam.cy, z: cam.zoom }, base: followBase(),
    view: { w: view.cssW, h: view.cssH }, bounds: followBounds(), dt, reduced: !MOTION_OK,
  });
  S.follow = r.next || kept; S.followTo = r.target;
}
// The player takes the camera back: the follow lets go at once and stays off
// for the rest of that shot. Every zoom, pan and pinch input calls it first,
// and so does a killcam that wakes.
function cancelFollow() {
  S.follow = typeof CameraFollow === 'undefined' ? null : CameraFollow.followCancel(followWatch().shot);
  S.followTo = null;
}
function followEngaged() { return !!S.followTo; }

function surfaceAt(x) {
  const t = S.terrain; if (!t) return WH() * 0.72;
  if (x <= 0) return t[0];
  if (x >= WW()) return t[WW()];
  const i = Math.floor(x), f = x - i;
  return t[i] * (1 - f) + t[i + 1] * f;
}

function computeMinY() {
  let m = Infinity;
  for (let i = 0; i < S.terrain.length; i++) if (S.terrain[i] < m) m = S.terrain[i];
  S.minY = m;
}

// ---------------------------------------------------------------------------
// User zoom: buttons, mouse wheel, pinch
// ---------------------------------------------------------------------------
// Any zoom, pan or pinch is the player taking the camera back (answer 50):
// it cancels a shot follow at once, for the rest of that shot, so the camera
// eases to the player's own framing instead of fighting the input.
$('zoomIn').onclick = () => { cancelFollow(); S.userZoom = clampUserZoom(S.userZoom * 1.35); };
$('zoomOut').onclick = () => { cancelFollow(); S.userZoom = clampUserZoom(S.userZoom / 1.35); };
// Pan the camera up/down (dir -1 = up/more sky). Hold to keep panning. Also works
// via two-finger vertical drag on the battlefield.
function holdPan(btn, dir) {
  let iv = null;
  const step = () => {
    cancelFollow();   // a pan takes the camera back, every step it is held
    const amt = (view.cssH / Math.max(cam.zoom, 1e-4)) * 0.05 * dir;
    S.panY = Math.max(-WH() * 0.7, Math.min(WH() * 0.7, (S.panY || 0) + amt));
  };
  const start = (e) => { e.preventDefault(); step(); iv = setInterval(step, 55); };
  const stop = () => { clearInterval(iv); iv = null; };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
}
holdPan($('panUp'), -1);
holdPan($('panDown'), 1);
// Horizontal pan — scouting long golf holes (and any wide map) left/right.
function holdPanX(btn, dir) {
  let iv = null;
  const step = () => {
    cancelFollow();   // a pan takes the camera back, every step it is held
    const amt = (view.cssW / Math.max(cam.zoom, 1e-4)) * 0.06 * dir;
    S.panX = Math.max(-WW(), Math.min(WW(), (S.panX || 0) + amt));
  };
  const start = (e) => { e.preventDefault(); step(); iv = setInterval(step, 55); };
  const stop = () => { clearInterval(iv); iv = null; };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
}
holdPanX($('panLeft'), -1);
holdPanX($('panRight'), 1);

// ---- Stage chrome: two collapsed groups instead of a 7-button rail ----------
// The camera button fans out the six zoom/pan controls; the "..." button opens
// sound / help / leave (golf's scorecard is its own button since 8.22). Both
// start collapsed EVERY match (nothing
// is persisted) and both shut on an outside tap or Escape. Pinch-zoom and
// two-finger pan are untouched — these buttons are only the fallback.
function setStageMenu(which, open) {
  const stage = $('stage');
  stage.classList.toggle('cam-open', which === 'cam' ? open : false);
  stage.classList.toggle('meta-open', which === 'meta' ? open : false);
  const camOn = stage.classList.contains('cam-open');
  const metaOn = stage.classList.contains('meta-open');
  $('camBtn').classList.toggle('on', camOn);
  $('camBtn').setAttribute('aria-expanded', String(camOn));
  $('metaBtn').classList.toggle('on', metaOn);
  $('metaBtn').setAttribute('aria-expanded', String(metaOn));
}
const closeStageMenus = () => setStageMenu(null, false);
$('camBtn').onclick = (e) => {
  e.stopPropagation();
  setStageMenu('cam', !$('stage').classList.contains('cam-open'));
};
$('metaBtn').onclick = (e) => {
  e.stopPropagation();
  setStageMenu('meta', !$('stage').classList.contains('meta-open'));
};
// Outside tap closes. Capture phase so it still fires when the target stops
// propagation, and the canvas (aiming) counts as outside.
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest && e.target.closest('.zoomctl, .metamenu, #camBtn, #metaBtn')) return;
  closeStageMenus();
}, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeStageMenus(); });

// ---- Dock collapse ---------------------------------------------------------
// Shut, the dock is a 28px sliver holding only FIRE and a live aim readout.
// The SLIDE animates on transform (cheap); the moment it lands the same offset
// moves to a negative margin so the layout genuinely gives the space back and
// the battlefield grows into it (the draw loop notices the canvas box and
// re-sizes itself). Both states leave the dock in the same place on screen, so
// the hand-off is invisible.
const DOCK_SLIVER = 28;
let dockFullH = 0, dockTimer = null, dockSeq = 0;
function dockSlidePx() {
  const d = $('dock');
  // Measure only while open — collapsed, the negative margin would lie.
  if (!d.classList.contains('collapsed')) {
    const h = d.getBoundingClientRect().height;
    if (h > DOCK_SLIVER) dockFullH = h;
  }
  return Math.max(0, Math.round(dockFullH - DOCK_SLIVER));
}
// The REQUESTED dock state. The 'collapsed' class only lands at the end of an
// animated slide, so anything that wants to toggle (the tab) must read the
// request, not the DOM — or a tap during the first-shot tuck-away would try to
// 're-collapse' the already-collapsing dock and get swallowed.
let dockShutReq = false;
function setDockCollapsed(on, animate) {
  const d = $('dock');
  if (dockShutReq === !!on && d.classList.contains('collapsed') === !!on) { paintDockTab(); return; }
  dockShutReq = !!on;
  const slide = dockSlidePx();
  d.style.setProperty('--dock-slide', slide + 'px');
  clearTimeout(dockTimer);
  // A token so a timeout left over from an earlier toggle can never land the
  // wrong state on top of a newer one.
  const seq = ++dockSeq;
  const land = () => {
    if (seq !== dockSeq) return;
    d.classList.remove('dock-anim');
    d.style.transform = '';                     // margin alone holds the position
    d.classList.toggle('collapsed', !!on);
    // Collapsing lifts FIRE out of the flow, so the dock's own height is not
    // quite what it was when the slide was measured. Re-measure and correct, or
    // the visible band drifts off the sliver by that difference.
    if (on) {
      const h = d.getBoundingClientRect().height;
      if (h > DOCK_SLIVER) d.style.setProperty('--dock-slide', Math.round(h - DOCK_SLIVER) + 'px');
    }
    paintDockTab();
  };
  if (!animate || !slide) { d.classList.remove('dock-anim'); d.style.transform = ''; land(); return; }
  // NO rAF here: a late callback could re-apply the transform after landing and
  // double the offset. Force the start value, then set the target synchronously.
  if (on) {
    d.classList.add('dock-anim');
    void d.offsetHeight;                        // commit transform:none as the start
    d.style.transform = `translateY(${slide}px)`;
  } else {
    // Give the margin back first, then hold the dock where it looks with a
    // transform and let it slide up from there.
    d.classList.remove('collapsed');
    d.style.transform = `translateY(${slide}px)`;
    void d.offsetHeight;
    d.classList.add('dock-anim');
    d.style.transform = '';
  }
  d.addEventListener('transitionend', function once(e) {
    if (e.propertyName !== 'transform') return;
    d.removeEventListener('transitionend', once);
    land();
  });
  dockTimer = setTimeout(land, 260);            // fallback: never stick mid-slide
}
function paintDockTab() {
  const shut = $('dock').classList.contains('collapsed');
  const tab = $('dockTab');
  tab.setAttribute('aria-expanded', String(!shut));
  tab.setAttribute('aria-label', shut ? 'Show controls' : 'Collapse controls');
  $('dockMini').setAttribute('aria-hidden', String(!shut));
  updateDockMini();          // populate the sliver the moment it appears
}
// ---- Dock tab: prompt hard, then stop (8.40) --------------------------------
// The tab glows and its chevron beckons toward wherever a tap takes you — up to
// bring the controls out, down to put them away. That is right for a player who
// has not found the controls yet and wrong for one who has.
//
// "Learned" deliberately means opened AND closed again, not merely tapped once:
// a stray tap proves nothing, whereas opening and closing proves they know what
// the tab does in both directions. Persisted, because re-teaching it at the
// start of every match is the same nag wearing a different hat.
const DOCK_LEARNED = 'cc_dock_learned';
let dockOpenedByTap = false;
const dockLearned = () => { try { return localStorage.getItem(DOCK_LEARNED) === '1'; } catch { return false; } };
function applyDockLearned() { document.body.classList.toggle('dock-learned', dockLearned()); }
applyDockLearned();

// ---- Dock: up or down, the way the player last left it ----------------------
// Per device, like the learned flag above: it is about this screen and this
// hand, not the account. Only the CONTROLS tab writes it. A collapse the game
// makes for itself (a resync putting back what the player had, a match start
// applying this very choice) never does, so what is stored is always something
// the player chose, never something the game decided for them.
const DOCK_SHUT = 'cc_dock_shut';
const dockShutChosen = () => { try { return localStorage.getItem(DOCK_SHUT) === '1'; } catch { return false; } };

$('dockTab').onclick = () => {
  const opening = dockShutReq;                 // shut right now, so this tap opens it
  setDockCollapsed(!dockShutReq, true);
  // Remembered BEFORE the learned bookkeeping below, which returns early on an
  // open: both directions are the player's choice for the next match.
  try { localStorage.setItem(DOCK_SHUT, opening ? '0' : '1'); } catch {}
  if (opening) { dockOpenedByTap = true; return; }
  if (dockOpenedByTap && !dockLearned()) {
    try { localStorage.setItem(DOCK_LEARNED, '1'); } catch {}
    applyDockLearned();
  }
};
// EVERY new battle, new golf round and cold resume opens the controls the way
// the player last left them with the CONTROLS tab, and UP when they never have
// (owner, 2026-10-06 — this replaces 8.24's every-match-starts-tucked-away): a
// new player sees the controls the moment he loads in, and a player who tucks
// them away is not made to do it again at the start of every game. Storage that
// cannot be read also means UP, because showing the controls is the safe way to
// be wrong and hiding them is not. A shut start is measured off the OPEN dock,
// so it waits for a laid-out one before shutting it.
function startDockAsLeft() {
  if (!dockShutChosen()) { setDockCollapsed(false, false); return; }
  if (!dockSlidePx()) { requestAnimationFrame(startDockAsLeft); return; }
  setDockCollapsed(true, false);
}
// A re-measure while open keeps the slide honest after any layout change.
window.addEventListener('resize', () => {
  const d = $('dock');
  if (d.classList.contains('collapsed')) return;
  dockSlidePx();
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  // in a fight the wheel is the fight camera's pinch (task C13)
  if (wbActive()) { WB.gesture('pinch', { scale: e.deltaY > 0 ? 0.9 : 1.111, cx: e.offsetX }); return; }
  cancelFollow();   // the wheel is a zoom: it takes the camera back too
  S.userZoom = clampUserZoom(S.userZoom * (e.deltaY > 0 ? 0.9 : 1.111));
}, { passive: false });

const pointers = new Map();
let pinchStart = null;
// A fight's two-finger gesture, as the last move left it: the fingers'
// spread and centre, so each move hands the fight camera its own step.
let wbPinch = null;

// ---------------------------------------------------------------------------
// Resume support — an accidental disconnect keeps your seat for 2 minutes, and
// a match with no other human in it waits a day (room-engine.js holdSolo).
// ---------------------------------------------------------------------------
function saveResume(code, token) {
  // A LOCAL match must never touch this record. Its room lives in this page's
  // own engine instance, so the code/token mean nothing to the server — and
  // overwriting would destroy the player's ability to resume a real online
  // match whose seat may still be held for them.
  if (S.local) return;
  try { localStorage.setItem('cc_resume', JSON.stringify({ code, token })); } catch {}
}
function loadResume() {
  try { return JSON.parse(localStorage.getItem('cc_resume') || 'null'); } catch { return null; }
}
function clearResume() {
  // Same boundary as saveResume, in the other direction: while a LOCAL match
  // is running, the stored record can only describe a REAL online match (the
  // save path above never writes during one), and finishing an offline
  // vs-CPU game must not cost the player the online seat a server is still
  // holding for them — an async duel holds it for a full day.
  if (S.local) return;
  try { localStorage.removeItem('cc_resume'); } catch {}
}
// A NEW MATCH LETS GO OF THE ONE THE SERVER IS HOLDING (2026-10-07). The server
// keeps a match with no other human in it for a day after its player goes, and
// keeps one such match per player (room-engine.js holdSolo and releaseHeld).
// This device's record names the match it holds for us, and a create or a
// vs-Computer start is about to replace that record on 'start', after which
// nothing could ever resume the old match. So the frame carries the record's
// token as `held`, the server ends that match at once, and the record goes now,
// because it names a match that is ending. Not during a match (the record is
// that match's own), not offline (the local engine holds nothing for anybody),
// and only these two frames: a join or a quick match takes a seat in somebody
// else's room. A copy, so the caller's frame object is never changed:
// pendingIntent is compared by identity.
function withHeld(m) {
  if (S.local || S.playing || !m || (m.type !== 'create' && m.type !== 'ai')) return m;
  const r = loadResume();
  if (!r || typeof r.token !== 'string' || !r.token) return m;
  clearResume();
  return { ...m, held: r.token };
}
// A MATCH THAT ENDED WHILE THE PLAYER WAS AWAY IS SAID SO ON THE MENU (owner,
// 2026-10-07: "a clear 'that match ended while you were away' message instead
// of a silent kick"). A resume the server refused means the room is gone: a
// server update or restart, the day it was held for has passed, or it was ended
// to make room (room-engine.js MAX_HELD_ROOMS). bay.js owns the notice and reads
// CC_MATCH_GONE when it loads, so a notice raised before the bay exists (boot)
// is not lost; the event is for one raised after.
const MATCH_GONE = 'That match ended while you were away.';
window.CC_MATCH_GONE = false;
function matchGone() {
  window.CC_MATCH_GONE = true;
  document.dispatchEvent(new Event('cc:matchgone'));
}
// A refusal that lands MID-MATCH goes home the way every exit from a match
// does, on a fresh page, so the notice has to cross that reload: a session
// flag, read once by boot. sessionStorage, not localStorage: it belongs to this
// reload and must never greet a launch days later.
const MATCH_GONE_KEY = 'cc_match_gone';
function carryMatchGone() {
  try { sessionStorage.setItem(MATCH_GONE_KEY, '1'); return true; } catch { return false; }
}

// ---------------------------------------------------------------------------
// Career profile + achievements (local, per device). Every hook feeds PROF and
// runs the achievement checks; the Career screen renders it.
// ---------------------------------------------------------------------------
const ACHS = [
  ['first_blood', 'First Blood', 'Win your first match'],
  ['thread', 'By a Thread', 'Win a battle with 5 Health or less remaining'],
  ['untouchable', 'Untouchable', 'Win a battle without taking any damage'],
  ['horizon', 'Over the Horizon', 'Damage an enemy from 20,000+ range'],
  ['tunnel', 'Tunnel Rat', 'Take a kill with the Railgun — straight through the mountain'],
  ['nuclear', 'Nuclear Option', 'Finish an enemy with the Tactical Nuke'],
  ['melt', 'Into the Melt', 'See an enemy die in the lava on a volcanic map'],
  ['robber', 'Crate Robber', 'Shoot a supply crate open from range'],
  ['warlord', 'Warlord Slayer', 'Win a Boss Fight'],
  ['exterminator', 'Exterminator', 'Repel the Alien Invasion'],
  ['ace', 'Hole in One', 'Sink the ball in a single stroke'],
  ['underpar', 'Under Par', 'Finish the 9 holes under par'],
];
// Rebuilt onto a complete default rather than returned as-is. The old loader
// checked `p.v === 1` and then trusted the whole object, so a partially-written
// profile — `{"v":1}` with no sub-objects, or with them set to null — passed the
// version check and came back missing `ach`. `cloudBoot()` then died on
// `Object.keys(PROF.ach).length`, which meant no cloud sync and no account-chip
// refresh: the game played fine and sign-in silently half-completed, exactly the
// failure the jsonb merge had. Storage is not a trusted input either: a quota
// error mid-write, a future schema change, or another tab can all leave a
// partial value behind. Take the VALUES, never the shape.
const PROF = (() => {
  const prof = { v: 1, modes: {}, weapons: {}, shots: 0, hits: 0, maxDmg: 0, longest: 0,
                 kills: 0, aces: 0, golfBest: null, hordeBest: { aliens: 0 }, ach: {},
                 streak: 0, bestStreak: 0 };          // Launch Bay: current + best win streak
  try {
    const p = JSON.parse(localStorage.getItem('cc_career') || 'null');
    if (p && typeof p === 'object' && !Array.isArray(p) && p.v === 1) {
      for (const k of ['shots', 'hits', 'maxDmg', 'longest', 'kills', 'aces', 'streak', 'bestStreak']) {
        if (typeof p[k] === 'number' && Number.isFinite(p[k])) prof[k] = p[k];
      }
      if (typeof p.golfBest === 'number' && Number.isFinite(p.golfBest)) prof.golfBest = p.golfBest;
      for (const k of ['modes', 'weapons', 'ach', 'hordeBest']) {
        if (p[k] && typeof p[k] === 'object' && !Array.isArray(p[k])) prof[k] = p[k];
      }
    }
  } catch {}
  return prof;
})();
function saveProf() {
  try { localStorage.setItem('cc_career', JSON.stringify(PROF)); } catch {}
  cloudQueue();          // debounced, fire-and-forget; a no-op when cloud is off
}
function modeStat(mode) { return PROF.modes[mode] || (PROF.modes[mode] = { w: 0, l: 0 }); }
function award(id) {
  if (PROF.ach[id]) return;
  PROF.ach[id] = Date.now();
  saveProf();
  const a = ACHS.find(x => x[0] === id);
  if (a) showToast(`ACHIEVEMENT — ${a[1]}`);
}
// One shot of mine just resolved: log usage, damage, range, and eliminations.
function trackMyShot(m) {
  if (m.by !== S.you) return;
  PROF.shots++;
  PROF.weapons[m.weapon] = (PROF.weapons[m.weapon] || 0) + 1;
  let dealt = 0;
  for (let i = 0; i < (m.damage || []).length; i++) if (i !== S.you) dealt += m.damage[i] || 0;
  if (dealt > 0) {
    PROF.hits++;
    if (dealt > PROF.maxDmg) PROF.maxDmg = Math.round(dealt);
    // range = my tank to the farthest detonation of this shot
    const myX = S.tanks[S.you] ? S.tanks[S.you].x : 0;
    for (const pr of (m.projectiles || [])) {
      if (!pr.det) continue;
      const dist = Math.abs(pr.det.x - myX);
      if (dist > PROF.longest) PROF.longest = Math.round(dist);
      if (dist >= 20000) award('horizon');
    }
  }
  saveProf();
}
// An enemy went down during MY replay — credit the kill to my current weapon.
function trackMyKill(seat) {
  PROF.kills++;
  const w = S.anim && S.anim.m ? S.anim.m.weapon : null;
  if (w === 'railgun') award('tunnel');
  if (w === 'nuke') award('nuclear');
  const t = S.tanks[seat];
  if (S.biome === 'volcanic' && t && S.lavaY && t.y >= S.lavaY - 320) award('melt');
  saveProf();
}
function trackGameOver(m) {
  const mode = S.mode || 'duel';
  const ms = modeStat(mode);
  let won = false;
  if (m.golf) {
    const mine = m.golf.totals[S.you] ?? m.golf.totals[0];
    won = m.golf.totals.length < 2 || m.winner === S.you;
    if (PROF.golfBest == null || mine < PROF.golfBest) PROF.golfBest = mine;
    if (won && mine < m.golf.parTotal) award('underpar');
  } else if (m.team) {
    won = m.team === 'players';
    if (won && mode === 'boss') award('warlord');
    if (won && mode === 'aliens') award('exterminator');
    if (S.horde) PROF.hordeBest[mode] = Math.max(PROF.hordeBest[mode] || 0, S.horde.kills || 0);
  } else {
    won = m.winner === S.you;
  }
  ms[won ? 'w' : 'l']++;
  PROF.streak = won ? (PROF.streak || 0) + 1 : 0;
  if (PROF.streak > (PROF.bestStreak || 0)) PROF.bestStreak = PROF.streak;
  saveProf();
  refreshCareerChip();
  if (won) {
    award('first_blood');
    if (!m.golf) {
      const hp = S.hp[S.you] ?? 0, cap = (S.hpMax && S.hpMax[S.you]) || 150;
      if (hp > 0 && hp <= 5) award('thread');
      if (hp >= cap) award('untouchable');
    }
  }
  saveProf();
}

// ---------------------------------------------------------------------------
// Cloud saves (ADR-003/007). cloud.js owns the transport; THIS code owns the
// meaning: what progression is, and how a cloud copy merges with the local
// one. Merge is field-wise and lossless-biased — counters take the larger
// side, bests take the better side, achievements union keeping the earlier
// date. With a single device the cloud copy is always a past snapshot of
// local, so merge equals local; across linked devices (8.47+) max/union can
// under-count a counter but can never invent or destroy progress.
// ---------------------------------------------------------------------------
function lootMidnight() { try { return localStorage.getItem('cc_loot_midnight') === '1'; } catch { return false; } }
function progressionSnapshot() { return { career: PROF, loot: { midnight: lootMidnight() } }; }

// The cloud row is `jsonb` — nothing between Postgres and here guarantees its
// shape, and the client is the only writer, so a bad client (or a hand-edited
// row) poisons it for every other device on that account. Two real defects, both
// found by test/merge.mjs, the first client-side test this project ever had:
//
//   1. A non-numeric value NaN'd a real counter. `Math.max(42, 'x')` is NaN,
//      which `JSON.stringify` writes as null — so the local career was
//      overwritten AND the corruption synced straight back up.
//   2. A null inside `modes` threw outright. cloudBoot() does not catch, so the
//      throw skipped cloudQueue() and refreshAccountChip(): sign-in half-
//      completed and the player was left looking signed out.
//
// Hence: coerce every number, treat every container as untrusted, and never let
// a malformed row take anything away. A merge can only ever move a counter UP.
function mergeCloudProgression(cloud) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const obj = (v) => (v && typeof v === 'object' ? v : {});

  const c = obj(obj(cloud).career);
  // PROF's own containers are the app's invariant, but this is exactly where a
  // previously-corrupted profile would surface, so re-establish them cheaply.
  if (!PROF.weapons) PROF.weapons = {};
  if (!PROF.ach) PROF.ach = {};
  if (!PROF.hordeBest) PROF.hordeBest = {};

  // `streak` is deliberately absent: a max-merge would resurrect a streak that a
  // loss on this device already ended. bestStreak is a high-water mark, so it merges.
  for (const k of ['shots', 'hits', 'maxDmg', 'longest', 'kills', 'aces', 'bestStreak']) {
    PROF[k] = Math.max(num(PROF[k]), num(c[k]));
  }
  const cModes = obj(c.modes);
  for (const m in cModes) {
    const src = obj(cModes[m]);                 // `modes: { duel: null }` used to throw here
    const s = modeStat(m);
    s.w = Math.max(num(s.w), num(src.w));
    s.l = Math.max(num(s.l), num(src.l));
  }
  const cWeapons = obj(c.weapons);
  for (const w in cWeapons) PROF.weapons[w] = Math.max(num(PROF.weapons[w]), num(cWeapons[w]));
  // Achievements are timestamps (`Date.now()` at award — see grantAch), and an
  // achievement is earned ONCE. So when both sides hold one, the truthful record
  // is the FIRST time it happened: keep the earlier value. This used to keep
  // whatever the local device had, which meant re-earning something on a second
  // device could overwrite the original date with a later one — and the stored
  // timestamp goes into the player's data export, so it is a record about them,
  // not just a display detail.
  //
  // It is also the consistent rule: every other field takes the player's BEST
  // value — counters the max, golfBest the min because lower is better — and for
  // a first-earned date, best is earliest.
  const cAch = obj(c.ach);
  for (const a in cAch) {
    const mine = PROF.ach[a], theirs = cAch[a];
    if (!mine) { PROF.ach[a] = theirs; continue; }        // not earned here: adopt the cloud's record
    // Guarded so a malformed cloud value cannot overwrite a real local one.
    if (typeof mine === 'number' && typeof theirs === 'number'
        && Number.isFinite(theirs) && theirs > 0 && theirs < mine) PROF.ach[a] = theirs;
  }
  // Golf is the one field where lower is better, so it takes the MIN — and only
  // from a real finite number, or a string would win the `<` comparison.
  if (typeof c.golfBest === 'number' && Number.isFinite(c.golfBest)
      && (PROF.golfBest == null || c.golfBest < PROF.golfBest)) PROF.golfBest = c.golfBest;
  const cHorde = obj(c.hordeBest);
  for (const k in cHorde) PROF.hordeBest[k] = Math.max(num(PROF.hordeBest[k]), num(cHorde[k]));
  if (obj(obj(cloud).loot).midnight && !lootMidnight()) {
    try { localStorage.setItem('cc_loot_midnight', '1'); } catch {}
  }
  saveProf();
  refreshCareerChip();
}

// Debounced push. Fire-and-forget by design: a failed push leaves cloudDirty
// set, and the next save, the next 'online' event, or simply the next boot
// (which always pushes after merging) heals it. No push ever blocks play.
//
// The worth-it gate is what keeps sign-in genuinely lazy: boot() rolls a
// callsign for every first-time visitor, and setLocalName queues a push — so
// without this gate every drive-by page load would mint an anonymous auth
// user four seconds in. An existing session, or any real progress, opens it.
function cloudWorthIt() {
  return !!(Cloud.userId() || PROF.shots || PROF.kills
    || Object.keys(PROF.modes).length || Object.keys(PROF.ach).length);
}
let cloudTimer = null, cloudDirty = false;
function cloudQueue() {
  if (!window.Cloud || !Cloud.enabled() || !cloudWorthIt()) return;
  cloudDirty = true;
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(async () => {
    const had = Cloud.userId();
    const ok = await Cloud.save(savedName() || null, progressionSnapshot());
    if (ok) cloudDirty = false;
    // THE FIRST SAVE MINTS THE GUEST'S ACCOUNT (Cloud.save -> ensureSession),
    // and the server is told (final audit, 2026-10-09). This socket said hello
    // when it opened, with no account to name, and nothing introduced the new
    // one, so until the app reconnected the server knew this player as nobody:
    // their Report and Block were refused as sign_in, and their squad row
    // offered nobody a Block. A fresh hello is how every other new identity
    // reaches the socket (a sign-in, the native Apple sheet, the OAuth
    // return). Asked whether or not the save itself landed: the account
    // exists once ensureSession has made it, whatever became of the upsert.
    // Caught: errors.js reports an unhandled rejection as a crash, and a hello
    // that could not go out is retried by the next connect, as ever.
    if (!had && Cloud.userId()) socialReHello().catch(() => {});
  }, 4000);
}
window.addEventListener('online', () => { if (cloudDirty) cloudQueue(); });

// `returnUrl` is the NATIVE carrier: a packaged app has no address bar, so the
// provider's reply arrives as a Universal Link that reopens the app and is
// handed here by the appUrlOpen listener below. Everything after the consume is
// shared with the web path deliberately — the merge, the push and the chip
// refresh are the part most worth NOT having two copies of.
async function cloudBoot(returnUrl) {
  if (!window.Cloud || !Cloud.enabled()) return;
  // An OAuth return (sign-in, or linking a provider to a guest) lands here with
  // tokens in the fragment. Consume BEFORE restore, so the merge below runs
  // against the account the player just became.
  const arrived = Cloud.consumeRedirect(returnUrl);
  if (arrived === 'ok') showToast('Signed in — your progress follows you now');
  else if (arrived === 'error') showToast('Sign-in was cancelled');
  const row = await Cloud.restore();          // null when signed out / offline
  if (row && row.progression) mergeCloudProgression(row.progression);
  // Push the merged (or plain local) state so the row always reflects the
  // latest device — but only if there is something worth an account for.
  // A brand-new visitor with zero shots creates no auth row (lazy sign-in).
  if (row || PROF.shots > 0 || Object.keys(PROF.ach).length) cloudQueue();
  refreshAccountChip();
}

// ---- Account strip ----------------------------------------------------------
// Sign-in was HIDDEN on native from 2026-08-18 until now, and the reason is
// worth keeping: `redirect_to` was location.origin + '/', which is
// capacitor://localhost or https://localhost in a packaged build, and neither
// project could receive it — so the authorize page left the WebView with no
// route back. That is fixed, but NOT with the obvious fix. A private-use scheme
// would have been cheapest and is the wrong answer here: this client uses the
// IMPLICIT flow, so the reply carries a live ACCESS TOKEN, and any app on the
// device can register a scheme. The return is a domain-bound Universal Link /
// App Link instead — see redirectTarget() in cloud.js.
//
// On iOS the provider leg now runs in an IN-APP sheet (ASWebAuthenticationSession,
// via the CCWebAuth plugin the shell registers) and its reply never leaves the
// app — see goSignIn(). Everywhere else the leg runs in the REAL browser, not
// in this WebView: Capacitor's WebViewDelegationHandler cancels any top-level
// navigation outside the app's own server and hands the URL to
// UIApplication.open, so `location.href = url` already does the right thing.
// The Universal Link return below stays as the route for that case.
const IS_NATIVE = !!(window.Capacitor && window.Capacitor.getPlatform
  && window.Capacitor.getPlatform() !== 'web');
const IS_IOS = !!(window.Capacitor && window.Capacitor.getPlatform
  && window.Capacitor.getPlatform() === 'ios');

// Sign in with Apple is MANDATORY wherever a third-party login is offered on
// iOS (App Store Guideline 4.8) and must ship in the SAME build as that login,
// never as a follow-up. It is deliberately iOS-only for 1.0: 4.8 does not reach
// web or Android, and each extra platform multiplies the linking matrix that
// has to be tested — guest→Apple, guest→Google, and an account holding both.
// Apple is FIRST because 4.8 requires it to be presented as an equivalent
// option, not as an afterthought below the alternative.
const PROVIDERS = IS_IOS ? ['apple', 'google'] : ['google'];
const PROVIDER_NAME = { apple: 'Apple', google: 'Google' };

// Can this platform actually COMPLETE a sign-in? The answer is no longer "is it
// native": iOS can — the provider leg runs in an in-app sheet whose reply comes
// straight back to goSignIn(), and its Universal Link return is claimed by an
// `applinks:` entitlement as the fallback route.
//
// ANDROID CANNOT YET. AndroidManifest has no App Links intent-filter for
// /auth/callback, and adding one would not be enough on its own — Android only
// hands a verified link to the app, and verification reads assetlinks.json for
// the PLAY APP SIGNING certificate, which does not exist until the first upload
// to Play. Until then the callback opens in Chrome and stays there.
//
// This gate exists because lifting the old blanket IS_NATIVE check re-created on
// Android precisely the dead end that check had been added for: a visible button
// that leaves for a browser the player never comes back from. Add 'android' here
// in the SAME change that lands the intent-filter and ANDROID_CERT_SHA256 —
// house rule 8c fails the build if this list claims android before the manifest
// can back it up.
const SIGNIN_PLATFORMS = ['web', 'ios'];
const PLATFORM = IS_NATIVE ? window.Capacitor.getPlatform() : 'web';
const CAN_SIGN_IN = SIGNIN_PLATFORMS.indexOf(PLATFORM) !== -1;

// Three states, one small chip in the home footer:
//   out    - no session at all: offer sign-in (their local progress will merge
//            into whichever Google account they pick)
//   guest  - anonymous session: offer to LINK Google, keeping the same account
//   in     - Google linked: show who, tap to sign out
async function refreshAccountChip() {
  const btn = $('accountBtn');
  if (!btn || !window.Cloud || !Cloud.enabled()) return;
  const who = await Cloud.whoami();
  // The Launch Bay draws the account chip and the Bay controls row from this,
  // and redraws on the event at the end: the chip must change the moment a
  // sign-in or sign-out lands, not on the next screen change.
  window.CC_ACCOUNT = who || null;
  btn.classList.remove('hidden');
  if (who && !who.anonymous) {
    btn.dataset.state = 'in';
    $('accountLabel').textContent = who.email ? `Signed in · ${who.email}` : 'Signed in';
  } else if (who) {
    btn.dataset.state = 'guest';
    // "keep my progress" is a promise about signing in. Do not make it where
    // signing in cannot finish.
    $('accountLabel').textContent = CAN_SIGN_IN ? 'Guest — keep my progress' : 'Account';
  } else {
    btn.dataset.state = 'out';
    // No session AND no way to start one: the chip has nothing to offer.
    if (!CAN_SIGN_IN) btn.classList.add('hidden');
    else $('accountLabel').textContent = 'Sign in — save your progress';
  }
  document.dispatchEvent(new CustomEvent('cc:account'));
}
$('accountBtn').onclick = () => {
  Audio.ensure();
  const state = $('accountBtn').dataset.state;
  // Nothing to manage yet: straight to sign-in.
  if (state === 'out') {
    if (!CAN_SIGN_IN) return;                    // chip is hidden in this state
    chooseProvider('signin'); return;
  }
  // guest / in: the account panel — where deletion and export live, because
  // both stores require them reachable IN-APP (ADR-003).
  // Signed in: one line per linked provider with the address it carries, so a
  // player with Apple AND Google linked sees both. Text nodes, never markup:
  // an address is provider-supplied input.
  const who = $('accWho'); who.textContent = '';
  const linked = (state === 'in' && window.CC_ACCOUNT && window.CC_ACCOUNT.accounts) || [];
  if (state === 'in' && !linked.length) {
    who.textContent = $('accountLabel').textContent.replace('Signed in · ', 'Signed in as ');
  } else if (state === 'in') {
    linked.forEach((a, i) => {
      if (i) who.appendChild(document.createElement('br'));
      who.appendChild(document.createTextNode('Signed in with ' + (a.provider === 'apple' ? 'Apple' : 'Google') + ' · ' + (a.email || 'connected')));
    });
  } else {
    who.textContent = CAN_SIGN_IN
      ? 'Playing as a guest. Sign in and your progress survives losing this device.'
      : 'Playing as a guest. Your progress is saved on this device.';
  }
  $('accLinkBtn').textContent = PROVIDERS.length === 1
    ? 'Keep my progress — sign in with Google'
    : 'Keep my progress — sign in';
  // The account panel itself must stay reachable even with no sign-in: deletion
  // and export live in here and both stores require them in-app (ADR-003).
  $('accLinkBtn').classList.toggle('hidden', state !== 'guest' || !CAN_SIGN_IN);
  $('accSignOutBtn').classList.toggle('hidden', state !== 'in');
  $('accountModal').classList.remove('hidden');
};
$('accCloseBtn').onclick = () => $('accountModal').classList.add('hidden');
$('accLinkBtn').onclick = () => chooseProvider('link');

// Sign in with Apple, NATIVELY, on iOS: the system sheet (Face ID) instead of
// any web flow, through the AppleSignIn plugin the shell registers. Apple
// returns a signed identity token whose audience is this bundle id, and
// Cloud.signInWithApple() posts it to GoTrue's id_token grant -- no redirect,
// no fragment, no pending flag. Shaped as a url-thunk that resolves null so it
// slots into the SAME age gate and goSignIn() as the web providers: goSignIn
// only navigates on a URL. Everything after the token is the cloudBoot() every
// carrier shares, plus the re-hello the in-app paths need.
const NATIVE_APPLE = () => !!(IS_IOS && window.Capacitor.Plugins && window.Capacitor.Plugins.AppleSignIn);
const appleNativeFn = (kind) => async () => {
  let res;
  try { res = await window.Capacitor.Plugins.AppleSignIn.start({}); }
  catch (e) {
    if (!(e && e.message === 'busy')) showToast('Could not open Sign in with Apple — try again');
    return null;
  }
  if (!res || !res.idToken || !res.nonce) {
    showToast(res && res.cancelled ? 'Sign-in was cancelled' : 'Could not open Sign in with Apple — try again');
    return null;
  }
  const r = await Cloud.signInWithApple(res.idToken, res.nonce, kind === 'link');
  if (!r.ok) {
    // A link that fails is NEVER retried as a fresh sign-in -- see linkFn.
    showToast(r.code === 'identity_already_exists'
      ? 'That Apple ID is already linked to another account — sign out first, then sign in with it'
      : 'Sign in with Apple did not complete — check your connection and try again');
    return null;
  }
  showToast('Signed in — your progress follows you now');
  await cloudBoot();
  if (S.ws) sendHello(S.ws);
  return null;
};

// A fresh sign-in mints whatever account the provider says; a LINK keeps the
// guest's existing account and row.
const signInFn = (prov) => (prov === 'apple' && NATIVE_APPLE()
  ? appleNativeFn('signin') : () => Cloud.signInUrl(prov));
const linkFn = (prov) => (prov === 'apple' && NATIVE_APPLE() ? appleNativeFn('link') : async () => {
  const url = await Cloud.linkUrl(prov);         // keeps the account + row
  if (url) return url;
  // Do NOT fall back to a plain sign-in. This button is labelled "Keep my
  // progress", and `signInUrl()` mints a DIFFERENT account: the guest's cloud
  // row — and anything earned on another device under it — is orphaned where
  // the player can never reach it again, while the UI reports success. The
  // button is only shown to an existing guest, so a link failure is always a
  // transient one worth retrying, never a reason to start over.
  showToast('Could not link your account right now — check your connection and try again');
  return null;                                   // goSignIn() only navigates on a URL
});

// With ONE provider there is nothing to choose, so web and Android go straight
// through exactly as they always have — a chooser over a single option is a tap
// for nothing, and this path is the one that already works.
function chooseProvider(kind) {
  const go = (prov) => startSignIn((kind === 'link' ? linkFn : signInFn)(prov), prov);
  if (PROVIDERS.length === 1) { go(PROVIDERS[0]); return; }
  $('accountModal').classList.add('hidden');
  $('provTitle').textContent = kind === 'link' ? 'Keep your progress' : 'Sign in';
  $('provAppleBtn').onclick = () => { $('providerModal').classList.add('hidden'); go('apple'); };
  $('provGoogleBtn').onclick = () => { $('providerModal').classList.add('hidden'); go('google'); };
  $('providerModal').classList.remove('hidden');
}
$('provCancelBtn').onclick = () => $('providerModal').classList.add('hidden');

// ---- OAuth return on native (the Universal Link route) ----------------------
// When the provider leg runs in the real browser — Android, or an iOS shell
// without the in-app sheet — the reply cannot land in this WebView's address
// bar. It arrives as a Universal Link that reopens the app, and @capacitor/app
// turns that into an appUrlOpen event carrying the whole URL, fragment
// included. The in-app sheet never comes through here: its reply is the
// resolved promise in goSignIn().
//
// Registered unconditionally, NOT only while a sign-in is pending: iOS may have
// discarded the WebView entirely while Safari was in front, in which case this
// line is running in a FRESH page load with no memory of having started
// anything. What authorises the tokens is the cc_oauth_pending flag, and on
// native that flag lives in localStorage for exactly this reason.
if (IS_NATIVE) {
  const capApp = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
  if (capApp && capApp.addListener) {
    capApp.addListener('appUrlOpen', (ev) => {
      const url = ev && ev.url;
      // A SQUAD LINK (owner, 2026-10-10: "Tapping the link opens the app
      // straight into the squad if your friend has it"). iOS opens the app
      // with the https://<host>/squad/CODE link the AASA in server.js claims,
      // on a cold launch as on a warm one: @capacitor/app holds the event
      // until this listener exists. It joins as a squad invite's notification
      // tap does, through onPushTap, so the same rules decide: a match in
      // progress says so, a held seat's resume wins, and a launch waits for
      // the socket's hello. Read before the OAuth check, so a squad link is
      // never taken for a sign-in reply, whatever it carries.
      const squad = squadLinkCode(url);
      if (squad) { onPushTap('/?squad=' + squad); return; }
      // Only an OAuth reply carries a fragment. A link that reopens the app for
      // any other reason is not ours to consume.
      if (!url || url.indexOf('#') === -1) return;
      // Same function the web path uses. The consume differs; the merge, the
      // cloud push and the chip refresh after it are the part most worth NOT
      // having a second copy of.
      // AND THE HELLO AFTER IT (fix wave A8), as goSignIn() and the native
      // Apple sheet send theirs. The reply is consumed IN this page, so no page
      // load is coming to introduce the new identity: without it the server
      // goes on treating this socket as the guest -- or nobody -- it was, and
      // the Squad box, which asks nothing until the socket's hello has marked
      // it (socialIntro), waits for a hello that never comes.
      cloudBoot(url).then(() => { if (S.ws) sendHello(S.ws); });
    });
  }
}

// ---- Age gate before Google sign-in -----------------------------------------
// A guest account holds nothing personal. Linking Google does: Google returns
// the account email, name and profile picture, and we cannot narrow that scope
// (verified — GoTrue appends to `email profile`). The game is rated 9+, so
// children plainly play it, and handing a child's details to a database with
// no check at all is the one children's-privacy exposure this project can
// remove cheaply (docs/LEGAL_POSITION.md §3).
//
// Deliberately a NEUTRAL screen — it asks for a birth year rather than
// announcing a threshold, so it cannot teach a player which answer unlocks the
// button. It is a speed bump, not identity verification; nothing here is
// stored or sent anywhere, and declining costs the player nothing but the
// cross-device sync.
const AGE_OK_KEY = 'cc_age_ok';
let pendingSignIn = null;
function startSignIn(urlFn, provider) {
  let ok = false;
  try { ok = localStorage.getItem(AGE_OK_KEY) === '1'; } catch {}
  if (ok) { goSignIn(urlFn); return; }
  pendingSignIn = urlFn;
  // The gate is asked for Apple too, not only Google: the reason it exists is
  // that signing in attaches a real identity to a database, and that is equally
  // true of an Apple account. What each provider actually hands over differs,
  // though, and the copy must not claim more than is true — Apple returns an
  // email (possibly a private relay) and no profile picture.
  $('ageWhy').textContent = provider === 'apple'
    ? 'Signing in links an Apple account, which shares your email address with us — '
      + 'Apple can hide it behind a private relay if you prefer. '
      + 'Before that, what year were you born?'
    : 'Signing in links a Google account, which shares your email address and '
      + 'profile with us. Before that, what year were you born?';
  $('ageYear').value = '';
  $('ageError').textContent = '';
  // Restore Continue. The under-13 branch hides it, and 8.55 never brought it
  // back — so one under-13 answer locked sign-in and account linking out of
  // the WHOLE page session, including for a parent who then wanted to link
  // their own account. Re-opening the gate is a fresh question, not a verdict.
  $('ageOkBtn').classList.remove('hidden');
  $('accountModal').classList.add('hidden');
  $('ageModal').classList.remove('hidden');
}
// Where the sign-in actually goes. WEB, and any native shell without the
// in-app sheet: navigate, and the reply comes back as a page load or a
// Universal Link. iOS WITH the sheet: the provider page opens in
// ASWebAuthenticationSession over this WebView and the reply is the resolved
// promise — no Safari, no relaunch, no Universal Link. From there it is the
// same cloudBoot() every carrier uses, so the merge, the push and the chip
// refresh stay single-copy. One thing the web path never needs: the socket is
// still up and still introduced as the OLD identity (guest or nobody), so it
// is re-introduced here — a page reload gives web that for free.
async function goSignIn(urlFn) {
  const url = await urlFn();
  if (!url) return;
  if (!Cloud.inAppAuth()) { location.href = url; return; }
  const scheme = String(window.CC_IOS_CALLBACK).split('://')[0];
  let res;
  try {
    res = await window.Capacitor.Plugins.CCWebAuth.start({ url, scheme });
  } catch (e) {
    // 'busy': the FIRST sheet is still up and its reply is still expected, so
    // the flag it armed must stay armed. Anything else (bad_url, bad_scheme,
    // no_window, failed, start_failed) means no reply is coming.
    if (e && e.message === 'busy') return;
    Cloud.cancelPending();
    showToast('Could not open sign-in — try again');
    return;
  }
  if (!res || !res.url) {
    Cloud.cancelPending();
    showToast(res && res.cancelled ? 'Sign-in was cancelled' : 'Could not open sign-in — try again');
    return;
  }
  await cloudBoot(res.url);
  if (S.ws) sendHello(S.ws);
}
$('ageCancelBtn').onclick = () => { pendingSignIn = null; $('ageModal').classList.add('hidden'); };
$('ageOkBtn').onclick = () => {
  const year = parseInt($('ageYear').value, 10);
  const now = new Date().getFullYear();
  if (!Number.isFinite(year) || year < 1900 || year > now) {
    $('ageError').textContent = 'Please enter the year you were born.';
    return;
  }
  // Youngest possible age for that birth year, so a birthday later in the year
  // can never let an under-13 through.
  if (now - year < 13) {
    $('ageError').textContent = 'Signing in needs a grown-up. Your progress still saves on this '
      + 'device — you can keep playing as a guest.';
    $('ageOkBtn').classList.add('hidden');
    return;
  }
  try { localStorage.setItem(AGE_OK_KEY, '1'); } catch {}
  $('ageModal').classList.add('hidden');
  const fn = pendingSignIn; pendingSignIn = null;
  if (fn) goSignIn(fn);
};
$('accSignOutBtn').onclick = async () => {
  // confirm() over a bespoke modal on purpose: matches the prompt() fallback
  // precedent in copyLinkBtn, and a sign-out deserves a beat.
  if (!confirm('Sign out? Progress saved to this account stays with it; this device starts a fresh guest.')) return;
  // The name the account was shown under, read before anything hands it back.
  const accountName = ($('nameInput').value || '').trim();
  // A GUEST ACCOUNT ABOUT TO BE ABANDONED asks the server for its World Boss
  // carry key first (spec 7.4 step 4): once the sign-out below has made this
  // socket nobody, the server can no longer say which account the rows belong
  // to. Only a guest's; a linked account keeps its own record.
  if (window.CC_ACCOUNT && window.CC_ACCOUNT.anonymous === true) await wbCarryAsk();
  await Cloud.signOut();
  // The Service record's offline copy belonged to the account just left.
  try { localStorage.removeItem(WB_RECORD_KEY); } catch {}
  // Tell the server this socket is nobody now, or it keeps the old identity
  // and this device carries on getting that account's turn nudges.
  sendMsg({ type: 'hello', token: null });
  if (S.ws) S.ws.ccHello = true;
  // And this device is a guest again, under its own name (round 3).
  //
  // THE ACCOUNT'S NAME STAYS WITH THE ACCOUNT (round 3 fix, 2026-10-10). When
  // this device's own name went to the account (the device's row moved to it
  // at sign-in), the server gives the device a new unused default of its own
  // now, and the player has just been told this device starts a fresh guest,
  // so that is no news: the claim is marked fresh and nothing is said. A
  // device whose own name was a different one (kept for it while the account
  // was signed in) gets it back when nobody holds it, and is told if somebody
  // took it meanwhile.
  if (ownName() && ownName() === accountName) nameFresh = true;
  if (S.ws) sendClaim(S.ws, false);
  $('accountModal').classList.add('hidden');
  refreshAccountChip();
  showToast('Signed out');
};
$('accExportBtn').onclick = () => exportMyData();
$('accDeleteBtn').onclick = () => deleteMyAccount();

// Everything the game holds about the player, as one JSON download (on screen
// in the iOS and Android apps, which cannot save a file; see below). The cloud
// row comes through the player's own RLS-scoped read; the local half works
// even offline. GDPR calls this data portability; the stores call it table
// stakes.
async function exportMyData() {
  const row = await Cloud.restore();
  // whoami() carries the sign-in identity — without it the file omitted the very
  // thing a linked player most expects to see, while the policy called the export
  // complete. Anything still outside the file (push subscriptions, which the
  // client cannot read by design) is named here AND in the policy, with the
  // support route for getting it.
  const who = await Cloud.whoami();
  // Friends data is already in memory: the last snapshot the server sent, parked
  // on window.CC_SOCIAL exactly as whoami() is parked on window.CC_ACCOUNT. No
  // extra read — and null until the first snapshot arrives, so the three fields
  // exist for every player and simply read null for one who has never opened
  // Friends, is offline, or is a guest (a guest is refused the friends frame
  // altogether, so their snapshot never arrives and their counts stay null).
  const social = window.CC_SOCIAL || null;
  // The World Boss part of the Service record (spec 7.7), asked of the server
  // now: null when it could not be fetched (no socket, an older server, the
  // event switched off, the migration not applied), and the file then says so
  // instead of passing a guess off as the record. A failure here must never
  // refuse the export, so nothing it throws gets out.
  let wb = null;
  try { wb = await wbRecord(); } catch { wb = null; }
  const data = {
    exported_at: new Date().toISOString(),
    account_id: Cloud.userId(),
    account_type: who ? (who.anonymous ? 'guest' : 'linked') : 'unknown',
    sign_in: who ? { google_linked: who.google, apple_linked: who.apple, email: who.email || null } : null,
    callsign: savedName() || null,
    friend_code: social && social.friendCode ? 'FR-' + social.friendCode : null,
    friends_count: social && Array.isArray(social.friends) ? social.friends.length : null,
    // A guest never gets `social`, so their count comes from the one read they
    // DO get. Still null when nothing has loaded, for either kind of account.
    blocked_count: social && Array.isArray(social.blocked) ? social.blocked.length
      : typeof window.CC_SOCIAL_BLOCKED === 'number' ? window.CC_SOCIAL_BLOCKED : null,
    cloud_profile: row,
    local_progression: progressionSnapshot(),
    world_boss: wb,
    not_included: {
      push_subscriptions: 'Stored against your account but not readable by the app; '
        + 'request them via https://abarabrothers.com/support',
      crash_reports: 'Anonymous and not linked to your account; deleted after 30 days',
      friends_list: 'The counts above are in this file, but not who your friends are; '
        + 'request that via https://abarabrothers.com/support',
      world_boss_results: 'one row per World Boss fight (on request)',
      ...(wb ? {} : { world_boss: 'Not loaded on this device when you exported; request it via https://abarabrothers.com/support' }),
      // AND WHAT A GUEST'S NULL ACTUALLY MEANS. The old sentence explained every
      // null as "had not loaded", which is false for a guest: they are refused
      // the friends frame outright, so friends_count and friend_code can never
      // arrive however long they wait. Their BLOCKED list is a different read
      // and is now counted, so the "had not loaded" half is true again wherever
      // it is still said.
      null_counts: 'A friends_count or blocked_count of null means this device had not '
        + 'loaded that list when you exported. It does NOT mean zero. Friends and a friend '
        + 'code need a signed-in account and a guest has neither, so those stay null until '
        + 'you sign in: sign in, open Friends, then export again.',
    },
  };
  const text = JSON.stringify(data, null, 2);
  // IN THE APP THERE IS NOTHING TO DOWNLOAD TO. The link below is how a browser
  // saves a file, but the iOS app is one WKWebView: Capacitor hands a
  // navigation it does not serve to the system, nothing there opens a blob:
  // address, and the Android shell registers no download handler either. So
  // the app saved nothing while this toast said "Data downloaded". In the app
  // the same text opens on screen instead, in the privacy policy's panel, with
  // Copy (and Share where the phone's share sheet takes text): bay.js
  // showData. Nothing here claims a download, and the web is unchanged.
  if (IS_NATIVE) {
    if (window.Bay && typeof window.Bay.showData === 'function') window.Bay.showData(text);
    else showToast('Your data could not be shown. Try again.');
    return;
  }
  const blob = new Blob([text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'cannons-and-canyons-data.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  showToast('Data downloaded');
}

// Account deletion. The game server brokers it (POST /account/delete with the
// player's own token) because GoTrue has no self-serve delete; the FK cascade
// erases the profile row and every push subscription with the auth user.
// Local progression goes too — recreating the data from this device on the
// next save would make the deletion a lie.
async function deleteMyAccount() {
  if (!confirm('Delete your account? This erases your cloud save, push subscriptions, and this device\'s local progress. It cannot be undone.')) return;
  if (!confirm('Last chance — permanently delete everything?')) return;
  const token = await Cloud.token(false);
  if (!token) { showToast('Not signed in'); return; }
  try {
    const res = await fetch(apiUrl('/account/delete'), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!res.ok) { showToast('Could not delete right now — try again later'); return; }
  } catch { showToast('Could not delete right now — try again later'); return; }
  await Cloud.signOut();                     // local clear; revocation is moot
  // Both confirms promise "this device's local progress" and the privacy policy
  // promises everything — but this cleared only two keys, leaving the callsign,
  // chosen paint, saved loadout, tee and difficulty preferences, the resume
  // token and the age-gate flag behind. Sweep by PREFIX rather than by a list,
  // so a key added later cannot quietly survive deletion the way these did.
  // Supabase's own `sb-*` keys are already gone via signOut() above.
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('cc_') || k.startsWith('pt_'))
      .forEach((k) => localStorage.removeItem(k));
  } catch {}
  showToast('Account deleted');
  // In-memory PROF still holds the old numbers; a reload is the clean slate.
  setTimeout(() => location.reload(), 1200);
}

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------
// Resolve a server path against CC_SERVER, so HTTP calls follow the same rule
// as the WebSocket. Same-origin on the web; the deployed host in a packaged
// build, where the bundle's own origin is the device.
function apiUrl(path) {
  const remote = window.CC_SERVER;
  return remote ? `https://${remote}${path}` : path;
}

function connect() {
  // Never stack sockets: boot, the retry loop and resyncOnReturn can all land
  // here — if a live or connecting socket exists, it wins.
  if (S.ws && (S.ws.readyState === 0 || S.ws.readyState === 1)) return;
  const remote = window.CC_SERVER;                   // set in config.js for packaged app builds
  const host = remote || location.host;
  const proto = remote ? 'wss' : (location.protocol === 'https:' ? 'wss' : 'ws');
  const ws = new WebSocket(`${proto}://${host}/ws`);
  S.ws = ws;
  ws.onopen = () => {
    S.connected = true; $('connErr').classList.add('hidden');
    wsOpened = true;
    // Clear any "cannot reach the server" line from a tap made while down —
    // otherwise it outlives the problem it described (ISSUE-017).
    const he = $('homeError');
    if (he && /offline|reach the server/i.test(he.textContent)) he.textContent = '';
    // IN A FIGHT THE SOCKET RESUMES THE FIGHT, NOT THE HELD MATCH (task C13).
    // A player who joined from a vs-computer match still has its cc_resume;
    // sending it here would drag them out of the fight into the match. So a
    // fight sends `wb resume` only and keeps cc_resume for when they leave
    // (wbScreen.leaveFight resumes the match then). It goes once this
    // socket's hello is out: the server reads a wb frame only from a socket
    // whose hello said wb1, and seats it by the identity the hello brings.
    const inFight = wbActive();
    const r = loadResume();
    if (!inFight && r && (S.playing || !S.code)) sendMsg({ type: 'resume', code: r.code, token: r.token });
    // A TAP THAT WAITED FOR THIS SOCKET GOES AFTER ITS HELLO, not here: see
    // sendHello, which sends it the moment the hello is out. The wait has a
    // limit (HELLO_WAIT_MS): the hello waits on the session's token, which a
    // refresh over a bad network can hold for twelve seconds, and a tap that
    // does nothing for that long is a broken button. Past the limit the tap
    // goes without it, and a name the server then cannot use is replaced and
    // the player told (applySnapshot).
    ws.openedAt = Date.now();
    setTimeout(() => { if (S.ws === ws && ws.readyState === 1) flushIntent(); }, HELLO_WAIT_MS);
    // THE SCREENS THAT GREY THEMSELVES OUT WHILE THE SOCKET IS DOWN HAVE TO
    // LEARN THAT IT CAME BACK. bay.js's Friends screen captures wsReady() once
    // per render and threads it into every control's `disabled` attribute, and
    // the only repaint it has is `cc:social` -- so a screen opened in a tunnel
    // stayed entirely grey after the signal returned, Retry included, with
    // nothing on the page saying that leaving and coming back was the one thing
    // that worked. CC_SOCIAL is untouched here; this is a repaint, not a read.
    document.dispatchEvent(new Event('cc:social'));
    // THE HELLO FIRST, THEN THE READ MODEL. The server answers `friends` on
    // ws.userId, which only the hello sets; sendHello resolves after its frame
    // is queued and a socket keeps order, so the server sees the hello first and
    // holds this one on its own authPending while the token is verified. Both
    // settlements ask: a hello that failed is answered `sign_in`, which is a
    // refusal this client can see rather than a frame it never sent.
    // AND THE PARKED ?squad= LINK LAST, for the same reason the read model comes
    // after the hello: a squad join that arrives before the token is verified is
    // answered for a guest. Both settlements flush, because a hello that FAILED
    // still leaves a socket a guest may legitimately join a squad down (D5).
    // ON THIS SOCKET ONLY: a hello that settles after its socket has been
    // replaced leaves the link parked for the new socket's own hello.
    // A NOTIFICATION TAP that landed before this boot's first socket opened
    // waits here too (pendingPushTap), and goes after the link, the newer claim.
    const flush = () => { flushSquadJoin(ws); flushPushTap(ws); };
    const hello = sendHello(ws);
    if (inFight) {
      const back = () => { if (S.ws === ws && ws.readyState === 1 && wbActive()) sendMsg({ type: 'wb', op: 'resume' }); };
      hello.then(back, back);
    }
    hello.then(socialBoot, socialBoot).then(flush, flush);
  };
  ws.onclose = () => {
    const wasUp = S.connected;
    S.connected = false; if (S.playing) $('connErr').classList.remove('hidden');
    // Only on a real transition. ws.onclose also fires on every failed attempt
    // of the 1.5s retry loop below, and repainting the Friends screen every
    // 1.5s would rebuild the search field under a player typing into it.
    if (wasUp) document.dispatchEvent(new Event('cc:social'));
    // The socket opened, flushIntent sent and nulled the create, and the socket
    // died before 'created': without this the pending lobby's spinner (or its
    // Play solo button, with nothing left to start) sits there for good. While
    // the socket has never opened, pendingIntent is still set and this is inert.
    if (lobbyWait && !pendingIntent) { showToast('Connection dropped — try again'); $('cancelBtn').onclick(); }
    setTimeout(connect, 1500);
  };
  ws.onerror = () => {};
  ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } S.msgCount = (S.msgCount || 0) + 1; handle(m); };
}
// EVERY HELLO SAYS THIS CLIENT KNOWS THE WORLD BOSS (spec 5.2). The server
// sends `wb` frames only to a socket whose hello carried `caps: ['wb1']`, so
// an older build that cannot draw a fight is never sent one. It is added here,
// once, so the four places that say hello (the guest's, the token's, the
// retried one and the sign-out's) cannot drift apart; a copy, because a
// caller's frame object is never changed (withHeld, above).
function sendMsg(m) {
  if (m && m.type === 'hello') m = { ...m, caps: ['wb1'] };
  if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(withHeld(m)));
}

// ---------------------------------------------------------------------------
// Social: friends, blocks, reports and CHOSEN callsigns
// ---------------------------------------------------------------------------
// Every social message rides the game socket (design 6.1: no client ever reads
// or writes the new tables; the server executes every social action). One
// outbox, one inbox: the server echoes the request's `id` on every reply, so an
// answer is matched to the tap that asked for it and a late answer to a try the
// player has already abandoned can never overwrite a newer one.
window.CC_SOCIAL = null;                 // the last snapshot; bay.js reads, never writes
// AND WHY IT IS STILL NULL. A snapshot that never arrived and one the server
// REFUSED look identical from CC_SOCIAL alone, and the Friends screen rendered
// them identically: "Not loaded yet." for ever, with a Retry that changed
// nothing on any tap. These two fields are the other half of the third state —
// the last refusal's code ('' when there is none) and whether a read is out
// right now. Both are written here, read by bay.js, and every write is followed
// by a `cc:social` event so the screen repaints. This is Task 7's callsign
// lesson one screen along: not knowing yet is not the same as being refused.
window.CC_SOCIAL_ERR = '';               // the last friends-frame refusal code, or ''
window.CC_SOCIAL_ASKING = false;         // a friends read is in flight right now
// A GUEST'S BLOCKED LIST HAS NO SNAPSHOT BEHIND IT, and the export needs one
// number out of it. `friends` is refused to a guest for ever (requireLinked), so
// CC_SOCIAL stays null for them and exportMyData() reported blocked_count: null
// under a sentence in the same file saying the device had not loaded the list --
// while the Friends screen was showing it. bay.js owns that read (`block
// op:'list'`) and is the one writer of this slot; it is declared here so the
// export has a stable place to look. null still means NOT LOADED.
window.CC_SOCIAL_BLOCKED = null;         // how many that read found, or null
// THE SQUAD THIS SOCKET IS IN (plan X7): the last `{type:'squad', op:'state'}`
// frame whose row IS ON THIS SOCKET (not `held: false`, D-UI-1), or null. ONE
// SLOT, written only by socialSquad() below (and emptied
// when its account leaves), and every client squad view reads it -- the Squad
// box through bay.js's `sq.snap` -- because the server PUSHES the roster with
// no request id whenever somebody else acts (a friend joins, the leader
// changes mode, a member drops), and a copy kept anywhere else would never see
// those. `cc:squad` follows every write, and every new introduction of the
// socket (socialIntro, below). null alone does not mean "no squad": bay.js's
// `sq.known` says whether this socket has been answered yet.
window.CC_SQUAD = null;
// WHY THE LAST SQUAD ENDED FOR THIS TAB, '' when nothing has since the last
// roster: 'kicked', 'left', 'elsewhere' or 'no_leader' from the server's
// `{op:'ended'}` push, 'left' from this client's own leave, 'open' when the
// server showed this socket the account's squad without putting its row here
// (a state frame with `held: false`, D-UI-1), and 'ended' for a reason this
// build does not know. Closed, so the server's word is never looked up
// unchecked -- and 'open' is this client's word, never a server reason.
window.CC_SQUAD_END = '';
// WHEN THE SQUAD STARTS, ON THIS PAGE'S OWN CLOCK (U3): performance.now() plus
// the `startsIn` of the roster in the slot, stamped as that frame ARRIVES, or 0
// when no countdown runs. The server says how long is left, never a time of
// day, so a phone whose clock is wrong still counts three, two, one; and
// performance.now() does not jump when the device's clock is set. Written only
// beside CC_SQUAD, by socialSquad().
window.CC_SQUAD_STARTS = 0;
// THE SQUAD INVITE THIS PLAYER JUST RECEIVED (task 9): `{ code, from:{ callsign },
// size, max }`, or null. An invite is a PUSH, not a reply: the server sends it
// unsolicited down every socket the invited player holds (design 4.3), with no
// request id, so left to fall through socialReply it reaches
// `if (m.id == null) return;` and vanishes -- and the only invite a CONNECTED
// player would ever get is the push notification design 4.4 declines to send
// to somebody who is online. Written only by socialInvite() below, and by
// socialInviteRestore() for one a reload carried (both through squadInviteSet);
// bay.js reads it. null MEANS NOTHING PENDING, never "not known yet": there is no
// read behind this slot, only pushes, so there is no third state to tell.
window.CC_SQUAD_INVITE = null;
let socialId = 0;
let socialSeq = 0;                       // the waiter key, minted here and never sent
// token -> { match, cb, t }. KEYED ON THE TOKEN, NOT ON THE FRAME'S id. BINDING
// resolution 3 puts a TARGET uuid in `id` on block, report and friend remove,
// and a target is not unique per request: two operations on the same player --
// block add then block remove, which is Task 8's first use of this helper --
// would collide in this map, and the first callback would be orphaned and never
// run on any path. One entry per request, keyed by a number nobody else can
// choose; `match` is the echo the server will answer with.
const socialWait = new Map();
const SOCIAL_TIMEOUT_MS = 12000;         // a socket that dies mid-flight must not leave a spinner up for ever
let callsignPending = 0;                 // callsign frames in flight — see socialSnapshot
let socialAsking = false;                // a read-model request is out
function socialSignedIn() { return !!(window.CC_ACCOUNT && window.CC_ACCOUNT.anonymous === false); }

function socialSend(frame, cb) {
  // No socket, no frame. sendMsg() drops silently when the socket is down, and a
  // caller left waiting on a reply that can never arrive is a dead button —
  // exactly the failure ISSUE-031 was about.
  if (!S.ws || S.ws.readyState !== 1) { if (cb) cb({ error: 'offline' }); return 0; }
  // BINDING resolution 3: `block`, `report` and `friend op:'remove'` spell their
  // TARGET in `id` and the server echoes that uuid back, so a frame that already
  // carries an id must KEEP it — minting one over the top would address the
  // operation at nobody. The echo is then the only correlation there is, which
  // is why resolution 3 also tells a client to match those replies on type plus
  // op rather than trusting `id` to be unique per request. Task 8: send a lobby
  // card's `handle` and leave `id` alone, and this is a pure correlation again.
  const own = frame.id === undefined;
  const id = own ? ++socialId : frame.id;
  let tok = 0;
  if (cb) {
    tok = ++socialSeq;
    // 'offline' MEANS THIS CLIENT'S SOCKET IS DOWN, AND NOTHING ELSE. bay.js
    // maps every *.offline code to "Not connected. Try again in a moment.",
    // so a reply that never arrived sent the player to check their wifi for a
    // fault on the server -- and the server can outlast this timer with the
    // socket perfectly healthy: social frames are serialised per socket and a
    // block performs up to five store calls, each bounded by its own 8s abort.
    // A live socket means the fault is the server's and it is reported as the
    // server's. No new copy: every kind's `_` fallback is already written in
    // server-side words, and the write may well have landed, which is what
    // those sentences leave room for and 'Not connected' did not.
    // `timedOut` MARKS THE SHAPE, NOT THE COPY. The code above is what the
    // player is shown; this flag is what sendCallsign needs to tell a reply that
    // NEVER CAME from one the server sent -- a lost answer may sit on top of a
    // write that landed, a server-sent 'unavailable' is a failure it reported
    // for itself. Nothing renders it: bay.js reads `error` alone.
    const t = setTimeout(() => {
      if (socialWait.delete(tok)) cb({ error: S.ws && S.ws.readyState === 1 ? 'unavailable' : 'offline', timedOut: true });
    }, SOCIAL_TIMEOUT_MS);
    socialWait.set(tok, { match: String(id), cb, t });
  }
  // THE WAITER IS PARKED BEFORE THE FRAME GOES OUT, so a send that throws has to
  // take it back out again: whatever catches the throw answers the caller, and
  // this waiter's own timeout would otherwise answer them a SECOND time twelve
  // seconds later. The callback runs exactly once on every path, including this
  // one.
  try { sendMsg(own ? { ...frame, id } : frame); }
  catch (e) { const w = socialWait.get(tok); if (w) { socialWait.delete(tok); clearTimeout(w.t); } throw e; }
  return id;
}
// Every social reply and every server push lands here. A frame with no `id`, or
// with an `id` nobody is waiting on, is a push (or a stale answer): it updates
// the snapshot if it is one, and runs no callback at all.
function socialReply(m) {
  // AND NOT AN ERROR. `{type:'friends', error:'slow_down'|'unavailable'}` is a
  // refusal, not an empty panel — the server's own comment on friendsSnapshot
  // says a panel that renders "no friends yet" because PostgREST was down is
  // worse than one that says it could not load. Read as a snapshot it would
  // also tell a player who HAS a chosen callsign that they hold none.
  if (m.type === 'friends' && !m.error) socialSnapshot(m);
  // AND EVERY SQUAD FRAME THAT SAYS WHICH SQUAD THIS SOCKET IS IN, reply or
  // push alike, BEFORE the id match below drops the pushes. The caller of a
  // squad op gets its roster first and its answer last, so a callback always
  // finds the slot already current.
  if (m.type === 'squad' && !m.error) socialSquad(m);
  // THE NAME THE SERVER HOLDS FOR THIS PLAYER (round 3), the answer to the
  // claim sendHello sends; no request waits on it.
  if (m.type === 'name') { nameClaimed(m); return; }
  // AN INVITE IS ALWAYS A PUSH (task 9): no request is waiting on it.
  if (m.type === 'squad' && m.op === 'invited') { socialInvite(m); return; }
  // A REFUSED SQUAD START, the leader's answer or a member's push alike, may
  // have left this client in a lobby whose room is gone (squadLobbyCheck).
  // Not returned from: the leader's answer still has its waiter to settle.
  if (m.type === 'squad' && m.op === 'start' && m.error) squadLobbyCheck();
  // AND A PUSHED ONE IS NEWS FOR EVERY MEMBER (U3): a countdown that ended in a
  // refusal is told to the whole squad, and so is a leader's Start the seating
  // refused (R6). No request waits on it, so bay.js is handed it by event, to
  // say why where the player is looking.
  if (m.type === 'squad' && m.op === 'start' && m.error && m.id == null) document.dispatchEvent(new CustomEvent('cc:squadrefused', { detail: m }));
  // PRESENCE IS ALWAYS A PUSH, NEVER A REPLY, and it must not be matched like
  // one: `id` on this frame is the FRIEND's uuid (server/social.js's presence
  // fan-out), which is the very value BINDING resolution 3 puts in `id` on
  // block, report and friend remove. Left to fall through, a friend coming
  // online while a block on that same player was in flight would consume that
  // block's waiter, and the real answer would then find nobody waiting.
  if (m.type === 'presence') { socialPresence(m); return; }
  if (m.id == null) return;
  // OLDEST FIRST. A Map iterates in insertion order, so when two requests share
  // an echo -- two ops on the same target uuid -- the first asked is the first
  // answered and each waiter still runs exactly once.
  const key = String(m.id);
  for (const [tok, w] of socialWait) {
    if (w.match !== key) continue;
    socialWait.delete(tok); clearTimeout(w.t);
    w.cb(m);
    return;
  }
}
// The one writer of window.CC_SQUAD and CC_SQUAD_END (plan X7).
const SQUAD_ENDS = ['kicked', 'left', 'elsewhere', 'no_leader'];
function socialSquad(m) {
  if (m.op === 'state') {
    // NOT OUR ROW, NOT OUR SQUAD. `you` is -1 on a roster this socket is not
    // in -- a join answered after its player was kicked sends `ended` and THEN
    // such a frame -- and a row naming another account belongs to whoever this
    // client was signed in as before. Neither is written. A guest's row, and a
    // signed-in player's row while the server checks their blocks, carry id
    // null and are ours by `you` alone.
    const me = Array.isArray(m.members) && Number.isInteger(m.you) ? m.members[m.you] : null;
    const acct = window.CC_ACCOUNT && window.CC_ACCOUNT.id;
    if (!me || (me.id && me.id !== acct)) return;
    // A ROSTER THIS SOCKET ONLY LOOKED AT IS NOT THIS TAB'S SQUAD (D-UI-1).
    // `held: false` is the server saying no row is on this socket: a bare
    // resume while a live socket elsewhere holds the account's row is answered
    // the roster, `you` naming that row, but the row stays where it is and no
    // push will ever reach this socket -- written here it would freeze on
    // screen as if it were live. The slot is emptied and the end says where
    // the squad is. Only an explicit false: a frame without the field is from
    // a server that cannot tell, and is read as it always was.
    if (m.held === false) {
      window.CC_SQUAD = null;
      window.CC_SQUAD_END = 'open';
    } else {
      window.CC_SQUAD = m;
      window.CC_SQUAD_END = '';
    }
    // A number the server could have sent, or none: a countdown is seconds,
    // never minutes, so anything else is not one.
    const left = m.held !== false && typeof m.startsIn === 'number' && m.startsIn >= 0 && m.startsIn <= 60000 ? m.startsIn : -1;
    window.CC_SQUAD_STARTS = left >= 0 ? performance.now() + left : 0;
    sqSkinSync();
  } else if (m.op === 'ended' || m.op === 'left') {
    window.CC_SQUAD = null;
    window.CC_SQUAD_END = m.op === 'left' ? 'left' : SQUAD_ENDS.includes(m.reason) ? m.reason : 'ended';
    window.CC_SQUAD_STARTS = 0;
  } else if (m.op === 'gone') {
    window.CC_SQUAD = null;
    window.CC_SQUAD_END = '';
    window.CC_SQUAD_STARTS = 0;
  } else return;
  // NO SQUAD IN THE SLOT, NOTHING TO REMEMBER: whichever branch emptied it, the
  // paint asked for in that squad is not this tab's business any more, and the
  // same code can come round again.
  if (!window.CC_SQUAD) sqSkinSent = '';
  document.dispatchEvent(new Event('cc:squad'));
}
// KEEPING THE SQUAD'S ROW IN STEP WITH THE PAINT CHOSEN HERE (build 10, World
// Boss spec 9.2). The roster shows every member's paint beside their name, and
// the server holds this tab's row only as it was last told, so a paint chosen
// in the Paint shop, or a row that joined with another one, would show the old
// colour on every mate's home screen until the next match. This asks the
// server for the change, and asks ONCE: `code:skin` of the last frame sent is
// kept, so the roster pushes that arrive before the server has answered (every
// push shows the old paint until it has) cannot send the same frame again.
// All of these must hold before a frame goes out:
//   * a squad is in the slot (a roster this socket only looked at is not);
//   * this tab's row HAS ITS OWN `skin` property. A server from before the
//     field (a rollback, or the old process during a deploy) sends rows
//     without it, and answers an unknown op with a refusal every time, so a
//     client that sent anyway would pile up refusals and spend the squad
//     bucket's twenty frames a window that Ready and Start need;
//   * the row's paint is not already this one;
//   * this paint was not already asked for in this squad.
// The key is set BEFORE the frame goes out, because socialSend answers a down
// socket by running the callback before it returns, and the refusal that
// callback clears it for must find the key already there. A refusal (any reply
// carrying `error`, a twelve second timeout included) clears it, so the next
// roster or paint change asks again; nothing here retries by itself, so it
// cannot loop. The reply is never shown: a paint that did not reach the squad
// is still the paint this player sees on their own tank.
let sqSkinSent = '';
function sqSkinSync() {
  try {
    const sq = window.CC_SQUAD;
    if (!sq) { sqSkinSent = ''; return; }
    const me = Array.isArray(sq.members) && Number.isInteger(sq.you) ? sq.members[sq.you] : null;
    if (!me || !Object.prototype.hasOwnProperty.call(me, 'skin')) return;
    const skin = mySkin();
    if (me.skin === skin) return;
    const key = sq.code + ':' + skin;
    if (key === sqSkinSent) return;
    sqSkinSent = key;
    socialSend({ type: 'squad', op: 'skin', skin }, (r) => { if (r && r.error && sqSkinSent === key) sqSkinSent = ''; });
  } catch { sqSkinSent = ''; }
}
// THE LAST INVITE WINS AND NOTHING IS MERGED: two friends inviting you is two
// routes to one decision, and the newer squad is the one still filling. The
// frame is read field by field rather than kept. The code must look like one
// (the server's own bound, server/social.js codeOf: at most 8, upper case), so
// nothing else can ride into a data attribute or a join frame. A callsign the
// server could not vouch for arrives null and stays null, so the box renders
// its no-name wording instead of the string "null".
const SQUAD_INVITE_CODE = /^[A-Z0-9]{1,8}$/;
// A RECEIVED INVITE LASTS TEN MINUTES (D-UI-4, review T9-R1-4). Squad codes are
// four characters and are minted again once free (server/squads.js mintCode),
// so an invite kept for the life of the page could put a player into a
// stranger's squad under a friend's name, hours after that friend's squad
// ended. It is stamped on arrival, `at`, and a timer empties the slot when its
// time is up; bay.js also reads the age itself (socialInviteFresh) before it
// shows the row, lights the tab or sends a Join, because a timer in a
// background tab can fire late. The clock is the wall clock, which counts a
// phone's sleep, and an age below zero -- the clock set back -- is NOT fresh:
// an invite whose age cannot be told is not offered.
const SQUAD_INVITE_MS = 10 * 60 * 1000;
function socialInviteFresh(inv) {
  const age = inv && Number.isFinite(inv.at) ? Date.now() - inv.at : NaN;
  return age >= 0 && age < SQUAD_INVITE_MS;
}
function socialInvite(m) {
  if (!m || typeof m.code !== 'string' || !SQUAD_INVITE_CODE.test(m.code)) return;
  // NOT FOR A PAGE WITH NO LINKED ACCOUNT ON IT (review T9-R1-5). The server
  // goes on treating this socket as the old account until the sign-out's
  // `hello` reaches it, so an invite sent to that account can land AFTER the
  // account event below has emptied the slot, and be offered to whoever uses
  // the device next. A guest can be neither invited nor the one an invite
  // was for (the server's invite needs a friend or a chosen callsign, and only
  // a linked account has either), so an invite reaching a page that is not
  // signed in is always the old account's. At boot, before the page has read its own
  // account, one is dropped here too -- which is what the boot's first
  // account event would do to it anyway.
  if (!socialSignedIn()) return;
  squadInviteSet(m, Date.now(), SQUAD_INVITE_MS + 50);
}
// THE SLOT'S ONE WRITER OF AN INVITE, for a fresh one (above) and a carried one
// (below): the frame read field by field, stamped `at`, and a timer that
// empties the slot of THIS invite when its time is up.
// A STRANGER'S INVITE NAMES ITS SENDER'S ACCOUNT (round 2, 2026-10-08):
// server/social.js puts `from.id` on an invite from a player who is not a
// friend, so the card can offer Report and Block like every other place a
// player is shown. It is kept only in the one shape an account id has, and
// only when it is there: a friend's invite is read exactly as it always was.
const INVITER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function squadInviteSet(m, at, ms) {
  const f = m.from && typeof m.from === 'object' ? m.from : {};
  const n = (v, d) => (Number.isInteger(v) && v >= 1 && v <= 4 ? v : d);
  const from = { callsign: typeof f.callsign === 'string' && f.callsign ? f.callsign : null };
  if (typeof f.id === 'string' && INVITER_ID.test(f.id)) from.id = f.id;
  const inv = window.CC_SQUAD_INVITE = {
    code: m.code,
    from,
    size: n(m.size, 1),
    max: n(m.max, 4),
    at,
  };
  // Only THIS invite is taken: a newer one, a Join or an account change may
  // have replaced it by then.
  setTimeout(() => {
    if (window.CC_SQUAD_INVITE !== inv) return;
    window.CC_SQUAD_INVITE = null;
    document.dispatchEvent(new Event('cc:social'));
  }, ms);
  document.dispatchEvent(new Event('cc:social'));
}
// AN INVITE THE RELOAD CARRIED (fix wave E2). Every way out of a match reloads
// the page, which emptied this slot: an invite that reached a player mid-match
// -- shown nowhere off home (D-UI-4) -- was lost, while the inviter had been
// told it went. bay.js carries the one its Squad pane would show across the
// reload (per tab, in sessionStorage) and hands it back here once the page
// knows its account, having checked the carry was made for THIS account. It
// goes back exactly as it arrived: the same fields, read the same way, and its
// OWN `at`, so its ten minutes still run from when it came -- a carry older
// than that is refused, and the timer takes the rest of its time.
function socialInviteRestore(c) {
  if (!c || typeof c.code !== 'string' || !SQUAD_INVITE_CODE.test(c.code) || !socialSignedIn()) return false;
  if (!socialInviteFresh({ at: c.at })) return false;
  squadInviteSet(c, c.at, Math.max(0, SQUAD_INVITE_MS + 50 - (Date.now() - c.at)));
  return true;
}
// A SQUAD START REFUSED AFTER THE ENGINE HAD ALREADY SHOWN THIS CLIENT A LOBBY
// (task 4's client obligation, R6). The seating builds the room seat by seat
// through the engine's own create and join, and when it fails part-way it tears
// that room down QUIETLY (abandonRoom): the seats it had filled are sent
// nothing, so the leader and every member seated so far are left on a lobby for
// a room that no longer exists, and the squad's refusal is the only word they
// get. So a client standing in an online room lobby asks the server whether
// that room still exists -- the code frame, answered from memory with no
// sign-in -- and leaves only a lobby the server says is gone, by the lobby's
// own Cancel. A lobby that is still real -- a member's own room the seating
// never reached, a busy member's game -- is left exactly as it is, and a
// quick-match search or an offline room is never asked about.
function squadLobbyCheck() {
  const code = S.code, bay = $('bay');
  const inLobby = () => !!(bay && bay.classList.contains('active') && bay.dataset.scr === 'lobby'
    && $('lobbyCode').style.display !== 'none' && !S.local && S.code === code);
  if (!code || !inLobby()) return;
  socialSend({ type: 'code', code }, (r) => {
    if (!r || r.type !== 'code' || r.kind !== 'none' || !inLobby()) return;
    $('cancelBtn').onclick();
  });
}
// A friend came online or went. The server sends this INSTEAD of a whole
// snapshot (one frame per friend per change rather than eight round trips), so
// it is patched into the list in place. No snapshot, nothing to patch: null
// still means NOT KNOWN YET, and inventing one here would be the same lie
// socialCallsign refuses to tell.
function socialPresence(m) {
  const s = window.CC_SOCIAL;
  if (!s || !Array.isArray(s.friends) || m.id == null) return;
  let hit = false;
  for (const f of s.friends) if (f && f.id === m.id) { f.online = !!m.online; hit = true; }
  if (hit) document.dispatchEvent(new Event('cc:social'));
}
// WHAT THIS CLIENT HAS BEEN TOLD, kept apart from the read model. CC_SOCIAL is
// a snapshot that may not have arrived, may have been refused, and may be built
// from a read the server began before this player's write landed. csHeld is the
// narrower fact: the last chosen name this client saw the server CONFIRM.
const CALLSIGN_HOLD_MS = 10000;          // how long a confirmed name outranks a null snapshot
let csHeld = null;                       // that name, or null
let csHeldAt = 0;                        // when it was confirmed -- the window runs from here
function csHold(name) { csHeld = name; csHeldAt = Date.now(); }
// THE DAY BETWEEN NAME CHANGES (owner, 2026-10-07), read by sendCallsign and
// sendGuestName below and by nameWait() in the callsign section. Declared here,
// ahead of every function that reads them.
const NAME_DAY_MS = 86400000;
const NAME_AT_KEY = 'cc_name_at';        // when a GUEST last kept a name on this device (ms)
function csFresh() { return !!csHeld && Date.now() - csHeldAt < CALLSIGN_HOLD_MS; }
// The ONE place window.CC_SOCIAL is written wholesale.
function socialSnapshot(m) {
  const cur = window.CC_SOCIAL;
  // BINDING resolution 13: the friends frame carries THIS account's own chosen
  // callsign, or null when it holds only a rolled one. The server is the
  // authority — that is what makes the row honest on a second device, and it is
  // why nothing here reads local storage.
  //
  // The one exception is a callsign frame still in flight. A push is built from
  // a read the server may have begun BEFORE the write this player is waiting on
  // landed, and it can arrive after the answer to it; the answer is newer, so
  // while one is outstanding this field is left alone.
  const fresh = typeof m.callsign === 'string' && m.callsign ? m.callsign : null;
  // A NULL IS THE WEAKEST CLAIM ON THIS FIELD, and it is believed only when
  // nothing this client knows is newer. Three things outrank it: a name the
  // server states (which ends the window outright), a callsign frame still in
  // flight, and a name confirmed within CALLSIGN_HOLD_MS -- a push built from a
  // read that began before the write cannot be ordered by any frame, but it can
  // be outlived. BOUNDED so the cross-device case still works: set on one
  // device, roll on another (an OLD build — builds 6 and 7 still offer Roll
  // until they update), and the null push is believed once the ten seconds are
  // out. It also ends early, the moment a snapshot carries a name.
  let held;
  if (fresh) { held = fresh; csHold(fresh); }
  else if (callsignPending > 0) held = cur ? cur.callsign : csHeld;
  else if (csFresh()) held = csHeld;
  else { held = null; csHeld = null; }
  window.CC_SOCIAL = {
    friends: Array.isArray(m.friends) ? m.friends : [],
    requests: (m.requests && typeof m.requests === 'object') ? m.requests : { in: [], out: [] },
    blocked: Array.isArray(m.blocked) ? m.blocked : [],
    friendCode: m.friendCode || null,
    callsign: held,
  };
  socialAccount = accountKey();
  // A SNAPSHOT ENDS THE REFUSAL THAT CAME BEFORE IT, or a sentence about a read
  // that failed outlives the read that succeeded. Cleared here as well as in
  // socialResync's callback, because a snapshot can also arrive as a server
  // PUSH with no waiter behind it.
  window.CC_SOCIAL_ERR = '';
  document.dispatchEvent(new Event('cc:social'));
  // A CHOSEN callsign IS the player's name — that is the whole point of paying a
  // day's quota for one — so a device that is showing something else adopts it.
  // Without this, choosing a name on one phone and playing on another shows the
  // rolled pair, and room-engine.js's exemption only accepts a chosen name the
  // client actually presents. setLocalName, not setOwnName: the name belongs to
  // the ACCOUNT, and the device's own is what it goes back to on sign-out.
  if (held && ($('nameInput').value || '').trim() !== held) setLocalName(held);
}
// Whether THIS account holds a chosen callsign, and which. Written on every
// accepted Set, so the Bay is right between snapshots. (A Roll used to write
// null here; there is no Roll any more — owner, 2026-10-07.)
function socialCallsign(v) {
  // The memory is kept whether or not there is a snapshot to put it in: it is
  // what the server has told THIS client, and the bounded window above reads it.
  csHold(String(v));
  // AND NOTHING IS FABRICATED. `CC_SOCIAL === null` means NOT KNOWN YET, never
  // "empty" -- inventing a snapshot here would tell the rest of the session that
  // this account has no friends, no blocks and no friend code, and socialNeed()
  // would never ask again because a snapshot exists. That is the contract this
  // task hands Task 8; it has to hold here first.
  const s = window.CC_SOCIAL;
  if (!s) return;
  s.callsign = csHeld;
  window.CC_SOCIAL = s;
  document.dispatchEvent(new Event('cc:social'));
}
// Ask for the read model, once, when a screen that shows it is opened and this
// account's snapshot is not in hand. It is EIGHT PostgREST round trips on the
// server, so it is not spent at sign-in on the chance a player opens Bay
// controls; and it is not spent at all by a guest, who is refused it.
function socialNeed() {
  if (window.CC_SOCIAL) return;
  socialResync();
}
// THE ACCOUNT'S OWN NAME, ASKED FOR ONCE PER CONNECTION AND ONCE PER SIGN-IN,
// rather than only from the two screens that draw it.
//
// A CHOSEN CALLSIGN BELONGS TO THE ACCOUNT, NOT TO THE DEVICE, and the friends
// frame is the only channel that carries it (BINDING resolution 13). Until this
// existed the only callers of socialNeed() were entering Bay controls and
// entering Friends, so a second device -- or a reinstall, or cleared site data --
// booted to the home screen and played its whole session under its own rolled
// pair while the account held a name the player had paid a day's quota for.
// socialSnapshot() is what adopts it; this is what makes the snapshot arrive.
//
// It is the eight round trips the comment above socialNeed() declines to spend
// speculatively, now spent once, for a LINKED account only, because the feature
// this project exists for does not work without them. Idempotent twice over: a
// snapshot already in hand returns at once, and socialResync refuses a second
// request while one is out.
function socialBoot() {
  if (!socialSignedIn()) return;    // a guest is refused the frame; a signed-out socket has no account
  socialNeed();
}
// Ask AGAIN, snapshot or no snapshot. One caller: a Set whose answer never
// arrived. A lost REPLY looks exactly like a lost request, so the write may well
// have landed -- and without this nothing in the session would ever ask a second
// time, leaving a player told to try again in a moment about a name they hold.
function socialResync() {
  if (!socialSignedIn() || socialAsking) return;
  socialAsking = true;
  // THE REFUSAL IS RECORDED AND THE PAGE IS TOLD, both here and on the way out.
  // Without the callback's argument the error was discarded and no `cc:social`
  // was dispatched, so nothing repainted: a player whose read was refused --
  // which is EVERY linked player on EVERY visit until the phase 6 migration is
  // applied, because the live server answers 'unavailable' today -- saw "Not
  // loaded yet." and a Retry button that did nothing visible, for ever.
  //
  // Clearing before the send is what makes the tap itself visible: the old
  // sentence goes, the button says Loading, and the answer writes the new one.
  window.CC_SOCIAL_ERR = '';
  window.CC_SOCIAL_ASKING = true;
  document.dispatchEvent(new Event('cc:social'));
  // A refusal leaves CC_SOCIAL null on purpose, so the next visit asks again.
  socialSend({ type: 'friends' }, (m) => {
    socialAsking = false;
    window.CC_SOCIAL_ASKING = false;
    window.CC_SOCIAL_ERR = (m && m.error) || '';
    document.dispatchEvent(new Event('cc:social'));
  });
}
// Signing out — or into a DIFFERENT account — makes this device's copy of that
// account's social state meaningless. Drop ALL of it, not just the callsign: a
// friends list and a blocked list belong to the account that left, and the Bay
// must not go on drawing them. Whatever is signed in now can ask for its own.
//
// Keyed rather than unconditional, because refreshAccountChip() fires this event
// every time it runs — on boot, on a resume, on a link — and throwing the
// snapshot away each time would cost eight round trips to rebuild something that
// never changed. A guest and a signed-out session both key to '', which is never
// equal to a linked account's key, so both still drop it.
let socialAccount = '';                  // whose account CC_SOCIAL belongs to
function accountKey() {
  const a = window.CC_ACCOUNT;
  if (!a || a.anonymous !== false) return '';
  return (a.email || '') + '|' + ((a.accounts || []).map((x) => x && x.provider).sort().join(','));
}
document.addEventListener('cc:account', () => {
  const key = accountKey();
  if (key && key === socialAccount) return;
  socialAccount = key;
  // AN INVITE BELONGS TO THE ACCOUNT IT WAS SENT TO (task 9). Left standing
  // across a sign-out or a switch it would offer the next player on this
  // device a squad whose member invited somebody else. The box repaints from
  // bay.js's own cc:account listener, which runs after this one.
  window.CC_SQUAD_INVITE = null;
  // GIVE THE NAME UP -- the symmetric act to adopting it. socialSnapshot() makes
  // a chosen callsign this device's name because the name belongs to the
  // ACCOUNT; when the account goes, the name has to go with it, or the device
  // goes on wearing a unique callsign the account it belongs to has left.
  //
  // BACK TO THE DEVICE'S OWN NAME, NOT A FRESH ROLL (owner, 2026-10-07: names
  // are permanent, "disable the ability to cycle through new names"). That is
  // the default this device was given once, or the name a guest set on it
  // (ownName). Only a device that never kept one of its own — one that came up
  // from a build before 8 with the account's name in pt_name and nothing else
  // — is given its one default here, and it is kept from then on.
  const gone = (window.CC_SOCIAL && window.CC_SOCIAL.callsign) || csHeld;
  csHeld = null; csHeldAt = 0;
  if (gone && ($('nameInput').value || '').trim() === gone) setOwnName(ownName() || rollCallsign(gone));
  // A REFUSAL BELONGS TO THE ACCOUNT THAT ASKED FOR IT, and it is cleared here
  // BEFORE the early return below -- a refusal is precisely the case where
  // CC_SOCIAL is still null, so returning first would step over the sentence
  // and tell whoever signs in next that THEIR read had failed.
  const hadErr = !!window.CC_SOCIAL_ERR;
  window.CC_SOCIAL_ERR = '';
  if (window.CC_SOCIAL) { window.CC_SOCIAL = null; document.dispatchEvent(new Event('cc:social')); }
  else if (hadErr) document.dispatchEvent(new Event('cc:social'));
  // AND THE OTHER MOMENT THE ACCOUNT'S NAME BECOMES KNOWABLE: a sign-in on a
  // socket that is already open, where no ws.onopen is coming. Asked only with
  // a live socket, so a boot that resolves the account before the first connect
  // does not spend a refusal -- ws.onopen asks for it a moment later.
  if (S.ws && S.ws.readyState === 1) socialBoot();
});
// A SQUAD BELONGS TO THE ACCOUNT THAT JOINED IT, and goes when that account
// does. Keyed on the account ID, not on accountKey() above: a guest can hold a
// squad too, and accountKey() is '' for every guest alike. Only LEAVING an
// account drops it: a socket with no account joined as itself, and the
// anonymous account a first save mints mid-squad takes nothing from it (the
// server keys that row to the socket). The boot's first event leaves nobody.
let squadAccount = '';                   // the account CC_SQUAD belongs to, '' for none
document.addEventListener('cc:account', () => {
  const a = window.CC_ACCOUNT, id = (a && a.id) || '';
  if (id === squadAccount) return;
  const leaving = squadAccount;
  squadAccount = id;
  if (!leaving || (!window.CC_SQUAD && !window.CC_SQUAD_END)) return;
  window.CC_SQUAD = null;
  window.CC_SQUAD_END = '';
  window.CC_SQUAD_STARTS = 0;
  sqSkinSent = '';
  document.dispatchEvent(new Event('cc:squad'));
});
// SET (design 5.6). The client validates nothing about the NAME:
// server/callsign.js is the single source (design 4.5), so the typed string goes
// up as typed and the code that comes back is what the player is shown.
function sendCallsign(name, cb) {
  const frame = { type: 'callsign', name: String(name == null ? '' : name) };
  const settle = (m, retried) => {
    callsignPending--;
    // An ok reply with NO name -- the server's answer to an old build's roll,
    // {ok:true, callsign:null} -- must never reach setLocalName(): writing null
    // into #nameInput renames the player "null" and cloudQueue() pushes that to
    // the profile row.
    if (m && m.ok && typeof m.callsign === 'string') {
      socialCallsign(m.callsign);   // BEFORE the name lands: the Bay repaints from cc:social
      setLocalName(m.callsign);
      cb({ ok: true, callsign: m.callsign });
      return;
    }
    // The hello budget can answer sign_in BEFORE this socket's account has
    // resolved (Task 4's report, concern 1), so to a client that believes it is
    // signed in the refusal is retryable, not final. Re-introduce the socket and
    // ask once more: the server holds the second frame on its own authPending,
    // which is a real wait rather than a guessed delay.
    if (m && m.error === 'sign_in' && !retried && socialSignedIn()) {
      // THE ONE PATH WITH NO CATCH was here. socialReHello() adopts sendHello's
      // promise, which awaits a token and can reject; the retry itself can throw
      // synchronously out of the socket's send. Either one used to strand the
      // player on a disabled Save with Cancel as the only escape. The retry is
      // guarded and is used for BOTH settlements -- a hello that failed is no
      // reason to abandon the frame, because the server then answers sign_in
      // again and that is remapped to something a signed-in player can act on.
      const retry = () => {
        callsignPending++;
        try { socialSend(frame, (m2) => settle(m2, true)); }
        catch { callsignPending--; cb({ ok: false, error: 'offline' }); }
      };
      socialReHello().then(retry, retry);
      return;
    }
    let err = (m && m.error) || 'offline';
    // Telling a signed-in player to sign in is a lie, and the one they can do
    // nothing about. Say what is actually true of them.
    if (err === 'sign_in' && socialSignedIn()) err = 'checking';
    // A LOST ANSWER IS NOT A LOST WRITE. 'offline' means this client stopped
    // waiting (SOCIAL_TIMEOUT_MS) or never got to send; the server may have
    // taken the name and be holding it. Re-read, so a SUCCESSFUL save reported
    // as a failure repairs itself on the next snapshot instead of leaving the
    // row wrong -- and the roll guard disarmed -- for the rest of the session.
    //
    // MATCHED ON THE TIMEOUT, NOT ON THE CODE, since that timeout now answers
    // 'unavailable' whenever the socket is still up. A reply that never came is
    // the case this re-read exists for; a server that SAID 'unavailable' said so
    // about a write of its own and is not re-read, or every refusal in the
    // window before the migration would spend a friends frame for nothing.
    if (err === 'offline' || (m && m.timedOut === true)) socialResync();
    // WHEN, AS WELL AS NO (owner, 2026-10-07: "You can change your name again
    // in 7 hours"). server/social.js puts what is left of the account's day on
    // a too_soon refusal, in milliseconds, so the editor can say when without
    // this device having seen the set that started it -- the account's day is
    // the SERVER's, which is why nothing here gates a signed-in Save before
    // asking. Bounded by a day, so a malformed number cannot claim more than
    // the rule.
    const wait = err === 'too_soon' && m && Number.isFinite(m.wait) && m.wait > 0 ? Math.min(m.wait, NAME_DAY_MS) : 0;
    cb(wait ? { ok: false, error: err, wait } : { ok: false, error: err });
  };
  callsignPending++;
  socialSend(frame, (m) => settle(m, false));
}
function socialReHello() {
  try {
    if (typeof sendHello === 'function' && S.ws && S.ws.readyState === 1) return Promise.resolve(sendHello(S.ws));
  } catch {}
  return Promise.resolve();
}
// A GUEST'S NAME (owner, 2026-10-07: "the player is given a default name and
// then they can change it to whatever they like, as long as it stays within
// the guidelines"). A guest has no account a chosen callsign could live on, so
// their name lives on THIS device — and the server is asked FIRST, with
// {type:'callsign', op:'check'} (server/social.js checkName), which is the very
// test the room engine applies at the door. So a name kept here is a name a
// lobby will show, and one the guidelines refuse is never kept. Nothing is
// stored on the server. What is kept is the reply's NORMALISED name, never the
// typed copy, for the reason the engine shows the server's string.
//
// ONCE A DAY, COUNTED ON THIS DEVICE (the controller's stated default): a guest
// has nothing the server could count by, so the device stamps the moment a
// name is kept and sends nothing until the day is out.
function sendGuestName(name, cb) {
  const wait = nameWait();
  if (wait > 0) { cb({ ok: false, error: 'too_soon', wait }); return; }
  // The in-page offline stand-in carries no social code (room-engine.js is the
  // module the offline page runs), so a frame sent into it is never answered.
  if (S.local) { cb({ ok: false, error: 'offline' }); return; }
  socialSend({ type: 'callsign', op: 'check', name: String(name == null ? '' : name) }, (m) => {
    if (m && m.ok && typeof m.name === 'string' && m.name) {
      try { localStorage.setItem(NAME_AT_KEY, String(Date.now())); } catch {}
      setOwnName(m.name);
      cb({ ok: true, callsign: m.name });
      return;
    }
    cb({ ok: false, error: (m && m.error) || 'offline' });
  });
}

// THE SOCKET'S INTRODUCTION. A social frame is answered for whoever the server
// thinks the socket is when the frame arrives, and that is settled only once
// the socket's hello has gone out AHEAD of it (the server holds later frames
// on that hello's verification). socialBoot() already waits for it. A squad
// resume sent any earlier -- ws.onopen dispatches `cc:social` before the
// hello's token has even been read -- is answered for NOBODY, and its `gone`
// then reads "no squad" to a player the server is holding a place for. So
// every hello marks its socket, and bay.js asks only on a marked socket, once
// per mark: a new socket, or a new hello on this one (a sign-in), is a new one.
let helloWs = null, helloN = 0;
function socialIntro() { return helloWs && helloWs === S.ws && S.ws.readyState === 1 ? helloN : 0; }
// How long a tap waits for its socket's hello before it goes anyway (see
// connect()'s onopen), and whether this socket has been open that long.
const HELLO_WAIT_MS = 2500;
function helloLate() { return !!(S.ws && S.ws.openedAt && Date.now() - S.ws.openedAt >= HELLO_WAIT_MS); }
// Introduce this socket's account to the server (8.48): with an identity on
// the socket, turn nudges reach every device the player ever subscribed, not
// just one browser's in-memory copy. create:false — merely CONNECTING must
// never mint an account (that is enabling-nudges' job). The token resolves
// async, so re-check that THIS socket is still the live transport before
// sending; a swap to offline play or a reconnect may have happened meanwhile.
async function sendHello(ws) {
  let introduced = false, late = false;
  try {
    if (!window.Cloud || !Cloud.enabled()) return;
    const token = await Cloud.token(false);
    if (token && S.ws === ws && ws.readyState === 1 && !S.local) {
      sendMsg(helloFor(token));
      ws.ccHello = true;
      introduced = true;
    } else if (!token && typeof Cloud.hasSession === 'function' && Cloud.hasSession()) late = true;
  } finally {
    // The mark goes on whether or not a hello was sent: a socket with no
    // session to introduce, or whose token read failed, gets no better hello
    // by waiting.
    //
    // AND THE TAP THAT WAITED FOR IT GOES NOW (owner, 2026-10-10: the right
    // name in every mode). A create or a join names the player, and the server
    // gives a seat the account's chosen name only once it knows whose socket
    // it is: a frame ahead of the hello was seated under a rolled pair. The
    // server holds such a frame while the hello is being verified (server.js
    // SEATS_BY_NAME); this makes sure the hello is ahead of it to be waited
    // for. A tap made while the socket was down, or in the moment between its
    // opening and its hello going out, is parked in pendingIntent (intent)
    // and sent here, on this socket only.
    //
    // AND THE NAME CLAIM GOES FIRST (round 3, 2026-10-10: no two players with
    // one name). After every hello this socket tells the server the name this
    // player has, and the server answers with the name it holds for them
    // (sendClaim, below). It is sent BEFORE the parked tap, so the server,
    // which holds a seat's frame while a claim is out, seats the reserved name.
    //
    // UNLESS THE PLAYER IS SIGNED IN AND THEIR TOKEN IS LATE (round 3 fix,
    // 2026-10-10). A session kept on this device whose refresh could not reach
    // the server gives no token, and a claim sent now would be the device's
    // guest claim: the account's own name, which the account holds, would be
    // refused as the device's ('taken'), and the player told so. So no claim
    // goes; the hello and its claim are tried again on this socket, backing
    // off (claimLater), the way a claim that failed is.
    if (S.ws === ws && ws.readyState === 1) {
      if (late) claimLater(ws, null); else sendClaim(ws, introduced);
      helloWs = ws; helloN++; flushIntent(); document.dispatchEvent(new Event('cc:squad'));
    }
  }
}

// ---- the player's one name, held by the server (round 3, 2026-10-10) -------
// THE OWNER'S RULE: names are unique, ignoring capitals and look-alike
// letters, for every player, guests included; the first to reserve a name
// keeps it, and anyone else is given a new unused default and told once. The
// server holds every player's name (server/reservations.js), and this is the
// device's half of that:
//   * a SECRET the server issued to this device, kept here and nowhere else in
//     the page (the server holds only its hash). It is how the server knows
//     this device's name when nobody is signed in, without the anonymous
//     sign-in a busy mobile carrier can be refused. Account deletion clears it
//     with every other cc_ key.
//   * the CLAIM, sent after every hello: the name this player has (the
//     device's own for a guest, the one on show for an account) and the
//     secret. The answer is the player's name from then on, and the page shows
//     it: a guest's as the device's own name, an account's as the name on show,
//     handed back on sign-out exactly as a chosen callsign is.
// A refused or unanswered claim changes nothing (a server whose table is not
// there yet answers 'unavailable'), and the name stays what it was; it is
// asked again (claimLater, below).
const NAME_SECRET_KEY = 'cc_name_secret';
const NAME_SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
// THIS LOAD ROLLED THE DEVICE'S FIRST NAME (boot), and no claim has been
// answered: a default nobody has seen yet, so if the server swaps it for an
// unused one there is nothing to tell the player. A sign-out that leaves the
// account's name with the account sets it too (accSignOutBtn).
let nameFresh = false;
function nameSecret() {
  let v = '';
  try { v = localStorage.getItem(NAME_SECRET_KEY) || ''; } catch {}
  return NAME_SECRET_RE.test(v) ? v : '';
}
// A PLAIN FRAME, NOT A REQUEST: nothing waits on its answer (socialSend would
// park a waiter and a twelve-second timer for every claim), and the answer is
// handled where it lands, in socialReply, like a push. It is CAUGHT, because
// it is sent from sendHello's finally, whose bookkeeping (the hello mark and
// the parked tap) must run whatever this does.
//
// `account` MARKS A CLAIM MADE FOR THE SIGNED-IN ACCOUNT (round 3 fix,
// 2026-10-10): the server answers it only once the hello ahead of it has made
// the socket that account, and never as this device's guest claim.
function sendClaim(ws, account) {
  try {
    if (S.local || !ws || S.ws !== ws || ws.readyState !== 1) return;
    // A claim sent now stands in for any retry still waiting, and a new
    // socket starts its waits from the beginning.
    clearTimeout(claimTimer);
    if (ws !== claimWs) claimTries = 0;
    claimWs = ws; claimAccount = !!account;
    // A GUEST SAYS HELLO TOO (round 3 fix, 2026-10-10). The server reserves
    // a new name only for a socket that has said hello (server/reservations.js),
    // and a player with no account had nothing to say it with. This hello
    // carries no token, introduces nobody and needs no account; it is sent
    // once a socket, ahead of its first claim, unless the socket has already
    // said one.
    if (!account && ws.ccHello !== true) { sendMsg({ type: 'hello' }); ws.ccHello = true; }
    const secret = nameSecret();
    const frame = { type: 'name', name: account ? myName() : (ownName() || myName()) };
    if (account) frame.account = true;
    if (secret) frame.secret = secret;
    if (nameFresh) frame.fresh = true;
    sendMsg(frame);
  } catch { /* the next hello claims again */ }
}
// A CLAIM THAT FAILED IS ASKED AGAIN (round 3 fix, 2026-10-10). A store fault,
// a server that has just started and not read its table yet, or a bound on new
// names answers 'unavailable' or 'slow_down', and the player's name is not
// reserved until a claim is answered. So it is asked again on the same
// socket, after CLAIM_RETRY_MS doubling to CLAIM_RETRY_MAX_MS, each wait
// varied by a quarter either way so the players a deploy reconnected at once
// do not all ask at once again; and a new socket's hello claims afresh, with
// the waits from the start. A server with no table yet answers at once from
// memory, so a page left open costs it one frame a minute. `account` is how
// to claim: true or false as sendClaim takes it, or null to try the hello
// first (a signed-in player whose token was late).
const CLAIM_RETRY_MS = 2000, CLAIM_RETRY_MAX_MS = 60000;
let claimWs = null, claimAccount = false, claimTries = 0, claimTimer = null;
function claimLater(ws, account = claimAccount) {
  clearTimeout(claimTimer);
  if (ws !== claimWs) { claimWs = ws; claimTries = 0; }
  if (S.local || !ws || S.ws !== ws || ws.readyState !== 1) return;
  const wait = Math.min(CLAIM_RETRY_MAX_MS, CLAIM_RETRY_MS * 2 ** Math.min(claimTries, 5)) * (0.75 + Math.random() * 0.5);
  claimTries++;
  claimTimer = setTimeout(async () => {
    if (S.ws !== ws || ws.readyState !== 1) return;
    if (account !== null) { sendClaim(ws, account); return; }
    try {
      const token = window.Cloud && Cloud.enabled() ? await Cloud.token(false) : null;
      if (S.ws !== ws || ws.readyState !== 1 || S.local) return;
      if (token) { sendMsg(helloFor(token)); ws.ccHello = true; sendClaim(ws, true); }
      else if (window.Cloud && typeof Cloud.hasSession === 'function' && Cloud.hasSession()) claimLater(ws, null);
      else sendClaim(ws, false);
    } catch { claimLater(ws, null); }
  }, wait);
}
function nameClaimed(m) {
  // A World Boss JOIN waiting on this claim (task C17; wbFrame's noid): the
  // join goes again once it is answered, and a refusal ends it with a toast.
  if (wbJoining && wbJoining.claim === 'sent' && m && m.type === 'name') {
    if (m.ok === true) { wbJoining.claim = 'done'; wbJoinSend(); }
    else if (m.error) { wbJoinEnd(); showToast(WB_JOIN_CANT, true); }
  }
  if (m && m.type === 'name' && m.ok !== true && m.error) { if (claimWs && claimWs === S.ws) claimLater(claimWs); return; }
  if (!m || m.type !== 'name' || m.ok !== true || typeof m.name !== 'string' || !m.name) return;
  clearTimeout(claimTimer); claimTries = 0;
  nameFresh = false;
  if (typeof m.secret === 'string' && NAME_SECRET_RE.test(m.secret)) { try { localStorage.setItem(NAME_SECRET_KEY, m.secret); } catch {} }
  const shown = ($('nameInput').value || '').trim();
  if (m.chosen === true || m.linked === true) { if (shown !== m.name) setLocalName(m.name); }
  else if (shown !== m.name || ownName() !== m.name) setOwnName(m.name);
  // A MOVE IS NOT THE PLAYER'S CHANGE (round 3 fix, 2026-10-10). The notice
  // promises "You can change it in Bay controls", and a guest who had changed
  // their name in the day before the server moved them found Save held for the
  // rest of that day, as if the server's choice had been theirs. So a guest's
  // move clears this device's day, and their next change is theirs to make at
  // once. A signed-in account's day is the server's (callsign_set_at), which a
  // move never writes.
  if ((m.moved === 'taken' || m.moved === 'refused') && m.chosen !== true && m.linked !== true) { try { localStorage.removeItem(NAME_AT_KEY); } catch {} }
  if (m.moved === 'taken' || m.moved === 'refused') tellNameMoved(m.moved, m.name);
  // The screens that show the name repaint in place (bay.js render morphs the
  // DOM, so an open Callsign field keeps what the player has typed).
  document.dispatchEvent(new Event('cc:social'));
}
// TOLD ONCE (owner, 2026-10-10: "Your name was taken, so you're now X. You
// can change it in Bay controls."). The server marks only the claim that moved
// the player, and this says it once for a name, however many answers carry
// it. A name the guidelines now refuse (one typed before a term was added) is
// said in the same shape, without blaming another player for it. A long
// toast.
// HELD UNTIL THE DOORS HAVE GONE, THE FULL INTRO'S AS WELL AS THE QUICK ONES
// (round 3 fix, 2026-10-10). The claim that moves a player is answered on the
// first connect after an update, which is usually a cold start more than ten
// minutes after the last, so the full intro is playing. showToast holds a
// toast only behind the quick doors (a boot message is meant to show over the
// full intro), and this notice, said once and never again, was drawn over the
// intro and gone before the menu came up. So it waits for cc:doorsgone
// whichever doors are up, and is then shown on whatever they opened onto.
// intro.js ends the doors on every path, its 30 s watchdog included, so the
// notice cannot wait for ever. The newest name is the one said.
let nameMovedTold = '', nameMovedHeld = null;
function tellNameMoved(why, name) {
  if (nameMovedTold === name) return;
  nameMovedTold = name;
  const text = why === 'taken'
    ? `Your name was taken, so you're now ${name}. You can change it in Bay controls.`
    : `Your name could not be used, so you're now ${name}. You can change it in Bay controls.`;
  if (window.CC_DOORS_UP === true) {
    if (nameMovedHeld === null) document.addEventListener('cc:doorsgone', () => { const t = nameMovedHeld; nameMovedHeld = null; if (t) showToast(t, true); }, { once: true });
    nameMovedHeld = text;
    return;
  }
  showToast(text, true);
}

// Coming back from the background (app switch, phone lock, tab switch) is the
// classic dead-buttons moment: the socket may have died silently, a replay may
// be frozen mid-flight holding the deferHp gate shut, or we may simply have
// missed broadcasts. One rule un-sticks everything: on return, reconnect if the
// socket is gone, otherwise ask the server for a fresh restore snapshot —
// applySnapshot rebuilds turn/hp/ammo state and clears any stuck animation.
let syncWatchdog = null;
function resyncOnReturn() {
  if (!S.playing) return;
  const st = S.ws ? S.ws.readyState : 3;
  if (st === 1) {
    sendMsg({ type: 'sync' });
    // A mobile suspend can leave a ZOMBIE socket: readyState still says OPEN,
    // but the connection under it is gone — the sync sails into the void and
    // connect() refuses to act while the socket 'looks' alive. If nothing at
    // all arrives shortly after the sync, stop believing the socket: close it
    // and reconnect — the resume token then takes the seat over server-side.
    clearTimeout(syncWatchdog);
    const seen = S.msgCount || 0;
    syncWatchdog = setTimeout(() => {
      if (!S.playing || (S.msgCount || 0) !== seen) return;
      try { S.ws.close(); } catch { /* already dying */ }
      connect();                         // close() puts readyState past the guard
    }, 3000);
  } else if (st !== 0) {
    connect();                           // 0 = already reconnecting, leave it be
  }
}
window.addEventListener('visibilitychange', () => { if (!document.hidden) resyncOnReturn(); });
window.addEventListener('pageshow', () => resyncOnReturn());
window.addEventListener('focus', () => resyncOnReturn());

// ---- Turn nudges (Web Push) -----------------------------------------------------
// Async duels: take your turn whenever — the opponent gets a system notification
// when it's theirs. Requires the service worker; on iOS the game must be added
// to the Home Screen first (that's an Apple rule, not ours).
try { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js'); } catch {}
function urlB64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)));
}
async function enableTurnPings() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      showToast('Notifications need the installed app on this device'); return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { showToast('Notifications blocked'); return; }
    const reg = await navigator.serviceWorker.ready;
    // Must go through apiUrl: a bare '/push/key' resolves against the app
    // BUNDLE in a packaged build, not the game server, so the whole feature
    // died silently there while the WebSocket (which does honour CC_SERVER)
    // worked fine.
    const res = await fetch(apiUrl('/push/key'));
    const { key } = await res.json();
    if (!key) { showToast('Nudges are not enabled on this server'); return; }
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToU8(key) });
    // create:true — turning nudges on is an explicit act worth an account:
    // it is what lets this subscription outlive the room and the deploy, and
    // follow the player to their next match (ISSUE-003). Without cloud the
    // token is null and the sub still works the old in-memory way.
    const token = window.Cloud && Cloud.enabled() ? await Cloud.token(true) : null;
    // Nudges on; World Boss alerts stay as the row has them (task C19; the
    // server merges, final review X-1).
    pushKeyHeld = { endpoint: sub.endpoint };
    nudgesAsking = true;
    sendMsg({ type: 'pushSub', sub: sub.toJSON(), token, ...pushFields('nudges') });
  } catch {
    showToast('Could not enable nudges here');
  }
}
$('notifyBtn').onclick = () => { Audio.ensure(); (window.Capacitor ? enableNativePings() : enableTurnPings()); };
// 8.51 hid this button inside Capacitor shells because a WKWebView has no
// serviceWorker and no PushManager, so the web path could only ever error
// (ISSUE-020). Since 8.57 the shells have a REAL push path, so the button
// comes back — pointed at the native plugin instead. (The markup no longer
// carries `hidden`, so nothing here has to unhide it.)
//
// APNs is live on /health since build 8, so iOS offers both switches from build 10 (house rule 24d keeps the store documents in step with this).

// ---- Native turn nudges (FCM / APNs) ----------------------------------------
// The Capacitor plugin hands back a registration token; the server stores it
// exactly like a web subscription (same table, platform column) and delivers
// through FCM. Everything here is best-effort and never blocks play.
//
// Reached through the Capacitor BRIDGE (`Capacitor.Plugins.PushNotifications`),
// never by importing the npm package: this file is a classic script with no
// bundler (DEBT-001/ADR-007), so a bare specifier like
// `import('@capacitor/push-notifications')` cannot resolve — not in a browser,
// and not in the shell either, because Capacitor copies public/ verbatim and
// never ships node_modules. The bridge is the supported path for an
// unbundled web layer.
async function enableNativePings() {
  try {
    const cap = window.Capacitor;
    const Push = cap && cap.Plugins && cap.Plugins.PushNotifications;
    if (!Push) { showToast('Notifications are not available in this build'); return; }

    let perm = await Push.checkPermissions();
    if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
      perm = await Push.requestPermissions();
    }
    if (perm.receive !== 'granted') { showToast('Notifications blocked'); return; }

    // The token comes from the app's ONE registration (nativeReg, below),
    // which the launch read-back and World Boss alerts share: this opt-in can
    // no longer clear their listeners, nor they its (final review X-2). No
    // token, for ANY reason (an error, or none within the registration's 15 s),
    // says so: the player tapped and must not be left with a dead button. The
    // registration is over then, so the next tap asks again (S29 review).
    nativeReg(Push).then(async (r) => {
      if (!r.token) { showToast('Could not enable nudges here'); return; }
      const auth = window.Cloud && Cloud.enabled() ? await Cloud.token(true) : null;
      pushKeyHeld = { token: r.token };
      nudgesAsking = true;
      sendMsg({
        type: 'pushSub',
        sub: { platform: cap.getPlatform && cap.getPlatform() === 'ios' ? 'ios' : 'android', token: r.token },
        token: auth,
        ...pushFields('nudges'),
      });
    }).catch(() => showToast('Could not enable nudges here'));
  } catch {
    showToast('Could not enable nudges here');
  }
}

// THE NOTIFICATION TAP'S LISTENER, and the only place it is added. Tapping a
// notification deep-links into whatever it names: the room of a turn nudge, or
// the squad of an invite. onPushTap is top level so test/deeplink.mjs can drive
// it; this is the whole registration.
//
// BOOT ADDS IT on every native launch, not only the Nudges button. Android's
// PushNotificationsPlugin fires pushNotificationActionPerformed with
// retainUntilConsumed=true, and BridgeActivity.onCreate replays the launch
// intent through it, so the tap that started or resumed the app is HELD until
// the first listener for that event is added, and delivered then. While the
// only addListener lived inside enableNativePings, a tap reached the game only
// in a session where the player had pressed Nudges first; every other tap
// opened the app and went nowhere. Every page load also clears the plugin's
// listeners (BridgeWebViewClient.onPageStarted resets the bridge), so even that
// session lost it at the next "Leave game".
//
// Adding a listener asks for nothing: no permission prompt and no register().
// Those stay behind the Nudges button, where the player asked for them.
function listenForPushTaps(Push) {
  Push.addListener('pushNotificationActionPerformed', (a) => onPushTap(a && a.notification && a.notification.data && a.notification.data.url));
}

// ---- The two switches: Nudges and World Boss alerts (World Boss spec 8; task C19) ----
// WHY THIS EXISTS. From build 10 one device can hold two kinds of push on its
// one push_subscriptions row: Nudges (your turn, and squad invites from
// friends) and World Boss alerts, with Quiet at night and the phone's time zone
// beside them. The browser's notification permission cannot say which kinds a
// device has, so the switches in Bay controls and the bell on home's timer
// show what the SERVER has stored for this device, read back with pushPrefs
// (server/push-prefs.js), and change it with pushPrefs too. window.CC_PUSH is
// that read: no row, both off and Quiet at night on (what a new subscription
// starts with) until the first answer. bay.js draws from it and repaints on
// cc:push.
//
// WHAT IT MUST NEVER DO. A World Boss opt-in must never start turn nudges, and
// a Nudges opt-in must never start World Boss alerts, nor turn the other kind
// off: a pushSub names ONLY the kind the player is turning on, and the server
// keeps the other as the stored row has it (final review X-1; server.js's
// push sink reads the row and merges). Offs are pushPrefs' alone. And the
// device's key (its push endpoint, or its native token) is held in memory
// only, never stored on the device.
//
// BEFORE THE MIGRATION (spec 7.6) the server answers every pushPrefs with
// 'unavailable' and stores per-kind nothing; every push read and write is as
// today. The World Boss controls are hidden then (wb state says on: false),
// and the Nudges row goes back to today's reading, the browser's permission
// (CC_PUSH.legacy), and today's tap, which asks again: there is no way to turn
// nudges off before the columns exist.
window.CC_PUSH = { row: false, nudges: false, wb: false, quiet: true, tz: null };
let pushKeyHeld = null;       // {endpoint} on the web, {token} in the app
let pushTzSent = null;        // the last zone sent, so a zone the server would not store goes once
const pushAsked = [];         // pushPrefs frames in flight, oldest first: {ws, before}
let pushReadSent = false;     // the launch read-back, once a page (again when it was lost)
let pushReadWs = null;        // the socket the launch read-back went out on, until it is answered
let wbAsking = false;         // the World Boss path is waiting for its wbPushOk
let wbAskTimer = 0;           // ... for at most WB_ASK_MS
let nudgesAsking = false;     // a Nudges pushSub is waiting for its pushOk
// Quiet at night as the SERVER answered it for this device's row, on this
// page (ruling C10-N44): set by pushPrefsAnswer alone (the launch read-back,
// opening Bay controls, the answer to a switch), never by an ack. pushOk and
// wbPushOk say the server took a kind, not what the row's Quiet at night is,
// so CC_PUSH.row after one still holds the unread default (on), and a pushSub
// that sent it would turn a stored Quiet at night off back on (S29 review).
let pushQuietKnown = false;
const WB_ASK_MS = 15000;
const phoneTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };
const pushRepaint = () => document.dispatchEvent(new Event('cc:push'));
const nativePush = () => (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications) || null;
const WB_ALERTS_NEED = 'Alerts need the app or the installed web app on this device';
const WB_ALERTS_REFUSED = 'Notifications are off for this app. You can allow them in your phone\'s Settings.';
const WB_ALERTS_FAILED = 'Could not turn on World Boss alerts here.';

// What a pushSub says (spec 8.2; final review X-1, R-1): ONLY the kind the
// path taken turns on, never the other, which the server keeps as the stored
// row has it (it reads the row first, so an answer that has not come back yet
// cannot turn a kind off). The phone's zone goes only with World Boss alerts,
// the one kind Quiet at night is for. Quiet at night goes only once the
// server has answered its value on this page (pushQuietKnown; an ack is no
// answer): otherwise the server keeps the stored value, and a new row starts
// with it on. Known, it goes with every opt-in, so a new endpoint or token
// (a subscription the browser or the phone replaced) keeps a Quiet at night
// the player turned off.
function pushFields(kind) {
  const P = window.CC_PUSH;
  const f = { kinds: { [kind]: true } };
  if (kind === 'wb') f.tz = phoneTz();
  if (pushQuietKnown) f.quiet = P.quiet !== false;
  return f;
}

// The app's push token, from the app's ONE registration. register() hands it
// back on an event, so the listener goes on first; removeAllListeners() takes
// boot's tap listener with it, so it goes back on through the one function
// that adds it (listenForPushTaps). EVERY CALLER SHARES THE REGISTRATION IN
// FLIGHT (final review X-2): the read-back's pushKey, the Nudges opt-in and
// World Boss alerts each used to clear every listener and add their own, so
// two that overlapped dropped one: a lost opt-in, or a read that waited 15 s
// for nothing. Now only the first clears and registers; the others wait on
// its answer. Resolves {token}, or token null with failed true on an error
// (registrationError, or a register() that throws) and false when no token
// comes within 15 s.
let nativeRegP = null;
function nativeReg(Push) {
  if (nativeRegP) return nativeRegP;
  const p = new Promise((done) => {
    let over = false;
    const end = (token, failed) => { if (!over) { over = true; clearTimeout(tm); done({ token, failed }); } };
    const tm = setTimeout(() => end(null, false), 15000);
    try {
      Promise.resolve(Push.removeAllListeners()).then(() => {
        Push.addListener('registration', (t) => end(t && typeof t.value === 'string' && t.value ? t.value : null, false));
        Push.addListener('registrationError', () => end(null, true));
        listenForPushTaps(Push);
        return Push.register();
      }).catch(() => end(null, true));
    } catch { end(null, true); }
  });
  nativeRegP = p;
  p.then(() => { if (nativeRegP === p) nativeRegP = null; });
  return p;
}
// The token alone, or null.
function nativeToken(Push) { return nativeReg(Push).then((r) => r.token); }

// This device's key for pushPrefs, or null when it has none: the web's
// current subscription endpoint, or (in the app, only when permission is
// already granted: never a prompt) the token register() hands back.
async function pushKey() {
  if (pushKeyHeld) return pushKeyHeld;
  try {
    if (IS_NATIVE) {
      const Push = nativePush();
      if (!Push) return null;
      const perm = await Push.checkPermissions();
      if (!perm || perm.receive !== 'granted') return null;
      const token = await nativeToken(Push);
      if (token) pushKeyHeld = { token };
      return pushKeyHeld;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
    if (sub && sub.endpoint) pushKeyHeld = { endpoint: sub.endpoint };
    return pushKeyHeld;
  } catch {
    return null;
  }
}

// One pushPrefs frame: a read (no change) or a change. `before` is what a
// change replaced on CC_PUSH, put back if the server refuses it. -> sent?
async function pushPrefsSend(change, before, launch) {
  const key = await pushKey();
  if (!key || !S.ws || S.ws.readyState !== 1) return false;
  pushAsked.push({ ws: S.ws, before: before || null, launch: launch === true });
  if (launch === true) pushReadWs = S.ws;
  sendMsg({ type: 'pushPrefs', ...key, ...change });
  return true;
}
// Read the row back (opening Bay controls; at launch while the World Boss is on).
function pushRead() { return pushPrefsSend({}); }
// A switch: shown at once, sent, and put back if it could not be sent.
async function pushSwitch(change) {
  const before = {};
  for (const k of Object.keys(change)) before[k] = window.CC_PUSH[k];
  window.CC_PUSH = { ...window.CC_PUSH, ...change };
  pushRepaint();
  const sent = await pushPrefsSend(change, before);
  if (!sent) { window.CC_PUSH = { ...window.CC_PUSH, ...before }; pushRepaint(); }
  return sent;
}
function wbAlertsOff() { return pushSwitch({ wb: false }); }
function wbQuietSet(on) { return pushSwitch({ quiet: on === true }); }
function nudgesOff() { return pushSwitch({ nudges: false }); }

// The server's answer. The server answers one socket's frames one at a time,
// in order, so the oldest frame this socket has in flight is the one answered
// (frames from a socket that has since closed are never answered: dropped).
function pushPrefsAnswer(m) {
  while (pushAsked.length && pushAsked[0].ws !== S.ws) pushAsked.shift();
  const ask = pushAsked.shift() || null;
  if (ask && ask.launch) pushReadWs = null;
  if (m.error) {
    if (ask && ask.before) window.CC_PUSH = { ...window.CC_PUSH, ...ask.before };
    else if (m.error === 'unavailable' && !window.CC_PUSH.row) {
      let granted = false;
      try { granted = !IS_NATIVE && 'Notification' in window && Notification.permission === 'granted'; } catch {}
      window.CC_PUSH = { ...window.CC_PUSH, nudges: granted, legacy: true };
    }
    pushRepaint();
    return;
  }
  window.CC_PUSH = { row: m.row === true, nudges: m.nudges === true, wb: m.wb === true, quiet: m.quiet !== false, tz: typeof m.tz === 'string' ? m.tz : null };
  // The row's own value, answered; with no row there is none to keep.
  pushQuietKnown = m.row === true;
  pushRepaint();
  pushTzCheck();
}

// QUIET HOURS FOLLOW A PLAYER WHO TRAVELS (spec 8.2, 8.5): when the phone's
// zone is not the one the row holds, the row is told, at launch (the read-back
// answer) and whenever the page or the app comes back to the front. Once per
// zone: a zone the server will not store (it keeps null) is not sent again.
// Only while the row has World Boss alerts (final review R-1): the zone is
// kept with them alone, so a nudges-only device never sends it.
function pushTzCheck() {
  const P = window.CC_PUSH, tz = phoneTz();
  if (!P.row || !P.wb || !tz || tz === P.tz || tz === pushTzSent) return;
  const was = pushTzSent;
  pushTzSent = tz;
  pushPrefsSend({ tz }).then((sent) => { if (!sent && pushTzSent === tz) pushTzSent = was; });
}
// The app's web view fires visibilitychange when the app comes back to the
// front (as resyncOnReturn relies on), and the shell's document 'resume'. No
// plugin listener: boot asks the App plugin for appUrlOpen alone.
document.addEventListener('visibilitychange', () => { if (!document.hidden) pushTzCheck(); });
document.addEventListener('resume', () => pushTzCheck());

// The launch read-back: the first state frame that says the World Boss is on.
// Asked again (final review X-1) when it could not be sent (no key yet, no
// open socket), or when the socket it went out on closed before the answer:
// the server sends a state frame on every new socket's hello, so the next one
// asks on the new socket.
function pushReadAtLaunch() {
  if (pushReadSent && !(pushReadWs && pushReadWs !== S.ws)) return;
  pushReadSent = true;
  pushReadWs = null;
  pushPrefsSend({}, null, true).then((sent) => { if (!sent) pushReadSent = false; });
}

// TURNING WORLD BOSS ALERTS ON (spec 8.3 steps 3-5), from the sheet's Turn on
// only (bay.js), never on its own: the system prompt, then the subscription,
// then pushSub; wbPushOk turns the switch on and says so. -> started?
async function wbAlertsOn() {
  wbAsking = false;
  clearTimeout(wbAskTimer);
  // The subscription goes over the socket: with none, say so before the
  // system prompt rather than after it.
  if (!S.ws || S.ws.readyState !== 1) { showToast(WB_ALERTS_FAILED, true); return false; }
  try {
    if (IS_NATIVE) return await wbAlertsOnNative();
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { showToast(WB_ALERTS_NEED, true); return false; }
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { showToast(WB_ALERTS_REFUSED, true); return false; }
    // `ready` never settles on a page whose worker did not register.
    const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(() => r(null), 10000))]);
    if (!reg || !reg.pushManager) { showToast(WB_ALERTS_NEED, true); return false; }
    const res = await fetch(apiUrl('/push/key'));
    const { key } = await res.json();
    if (!key) { showToast(WB_ALERTS_FAILED, true); return false; }
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToU8(key) });
    pushKeyHeld = { endpoint: sub.endpoint };
    // As the Nudges path does: an account (a guest's, made here if needed) is
    // what lets the row outlive the room and the deploy.
    const token = window.Cloud && Cloud.enabled() ? await Cloud.token(true) : null;
    wbAskStart();
    sendMsg({ type: 'pushSub', sub: sub.toJSON(), token, ...pushFields('wb') });
    return true;
  } catch {
    showToast(WB_ALERTS_FAILED, true);
    return false;
  }
}
async function wbAlertsOnNative() {
  const cap = window.Capacitor, Push = nativePush();
  if (!Push) { showToast(WB_ALERTS_NEED, true); return false; }
  let perm = await Push.checkPermissions();
  if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') perm = await Push.requestPermissions();
  if (perm.receive !== 'granted') { showToast(WB_ALERTS_REFUSED, true); return false; }
  const token = await nativeToken(Push);
  if (!token) { showToast(WB_ALERTS_FAILED, true); return false; }
  pushKeyHeld = { token };
  const auth = window.Cloud && Cloud.enabled() ? await Cloud.token(true) : null;
  wbAskStart();
  sendMsg({ type: 'pushSub', sub: { platform: cap.getPlatform && cap.getPlatform() === 'ios' ? 'ios' : 'android', token }, token: auth, ...pushFields('wb') });
  return true;
}
// The World Boss Turn on waits for its wbPushOk, and NOT FOREVER (final review
// C-2): the server answers nothing when it cannot identify the player (no
// account, as with a cloud client that failed to load) or the socket has used
// its subscriptions. After WB_ASK_MS it says so with the path's own failure
// line, stops waiting, and tells the sheet (bay.js cc:wbaskfailed) not to ring
// the bell when a later read-back finds alerts on.
function wbAskStart() {
  wbAsking = true;
  clearTimeout(wbAskTimer);
  wbAskTimer = setTimeout(() => {
    if (!wbAsking) return;
    wbAsking = false;
    showToast(WB_ALERTS_FAILED, true);
    document.dispatchEvent(new Event('cc:wbaskfailed'));
  }, WB_ASK_MS);
}
// wbPushOk: the server stored World Boss alerts for this device. The switch
// and the bell turn on; the toast (spec 8.3) is for the player who asked
// through the World Boss path, not for a Nudges opt-in that kept them on.
function wbPushOk() {
  window.CC_PUSH = { ...window.CC_PUSH, row: true, wb: true };
  pushRepaint();
  const asked = wbAsking;
  wbAsking = false;
  clearTimeout(wbAskTimer);
  return asked;
}
// pushOk: the server took this device's nudges.
function pushOkSeen() {
  nudgesAsking = false;
  window.CC_PUSH = { ...window.CC_PUSH, row: true, nudges: true };
  pushRepaint();
}

let pendingIntent = null;
function flushIntent() { if (pendingIntent) { sendMsg(pendingIntent); pendingIntent = null; } }

// ---------------------------------------------------------------------------
// Deep links
// ---------------------------------------------------------------------------
// Three doors lead in with a code on them, and they are NOT the same door:
//   * boot's own URL;
//   * sw.js's notificationclick, which calls c.navigate(url) on an existing
//     window -- a full page load, so the code arrives through boot's own read
//     of the URL and this file needs nothing extra for it;
//   * Capacitor's pushNotificationActionPerformed, which does NOT navigate. It
//     hands the url to the LIVE page: one that booted hours ago, or, for the
//     tap that launched the app, one that booted a moment ago and is still
//     acting on its own claim.
// One parser serves all three; only the third needs an arbiter of its own, and
// that is onPushTap below.
//
// A URL PARSER, NEVER A REGEX OVER THE WHOLE STRING. The native handler used
// url.match(/room=([A-Z0-9]{4})/i). It cannot see `squad=` at all; it DOES match
// `?xroom=ABCD` and `?notaroom=ABCD`, joining a room the link never named; and
// [A-Z0-9]{4} accepts I, L, O, 0 and 1, which the code alphabet does not have.
// searchParams also decodes for us, which a regex over the raw string does not.
//
// MIRRORED, NOT IMPORTED: this is `const CODE_CHARS` from public/room-engine.js
// (house rule 4's subject). app.js is a classic script and cannot import an ES
// module. Squad codes and room codes share the one alphabet by design, so one
// validator serves both.
const LINK_CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/;
function deepLinkCode(v) {
  const c = (typeof v === 'string' ? v : '').trim().toUpperCase();
  return LINK_CODE.test(c) ? c : '';
}
// ROOM BEFORE SQUAD within one URL, for the same reason a held seat beats both
// in boot(): THE MOST PERISHABLE CLAIM WINS. A room is joinable only while it is
// waiting; a squad is still there in a minute. Nothing the server sends carries
// both -- server.js emits `/?room=CODE` for a turn nudge and `/?squad=CODE` for
// an invite -- so this only decides a hand-made link, and it decides it the same
// way every time.
//
// RESOLVED AGAINST A FIXED BASE, NEVER AGAINST THIS PAGE. The server's links are
// relative (`/?squad=CODE`), so they need a base; but `new URL('', location.href)`
// IS the page's own URL, query and all, and so is `#top`. With the page as the
// base, a notification whose url was empty would re-follow whatever link the
// page was booted from. A constant base resolves the path and the query of the
// string it is given and nothing else, and boot hands in an absolute URL, which
// ignores the base entirely.
const LINK_BASE = 'https://link.invalid/';
function deepLink(u) {
  if (typeof u !== 'string' || !u) return null;
  let p;
  try { p = new URL(u, LINK_BASE).searchParams; } catch { return null; }
  const room = deepLinkCode(p.get('room'));
  if (room) return { kind: 'room', code: room };
  const squad = deepLinkCode(p.get('squad'));
  if (squad) return { kind: 'squad', code: squad };
  // A World Boss alert's link (task C18; spec 8.2, 8.6): it names no room and
  // no squad, so it is read last, and only as the server writes it.
  if (p.get('wb') === '1') return { kind: 'wb' };
  return null;
}
// THE SQUAD LINK A PLAYER SHARES, and the one function that builds it (owner,
// 2026-10-10: "The share button doesn't work when you share in the squad
// menu"). Share and Copy built location.origin + '/?squad=CODE', and in the
// app location.origin is capacitor://localhost: a link to the sender's own
// phone, which no friend could open. The link
// is now https://<CC_NATIVE_HOST>/squad/CODE on the web and in the app alike:
// config.js's public host, the one host the app's Universal Links belong to,
// and never this page's origin, so never capacitor: and never a localhost. On
// an iPhone with the game, iOS opens it in the app (squadLinkCode below, read
// by the appUrlOpen listener); anywhere else server.js answers it with the
// download page, never the game. '' for a code that is not one.
function squadLink(code) {
  const c = deepLinkCode(code);
  return c ? 'https://' + (window.CC_NATIVE_HOST || 'tanks.abarabrothers.com') + '/squad/' + c : '';
}
// -> the code of a squad link the app was opened with, '' for any other URL.
// Only the shape squadLink builds is read: https, the public host, and
// /squad/CODE with nothing after the code. Its query and fragment are never
// read, so a squad link carries nothing else in with it.
function squadLinkCode(u) {
  if (typeof u !== 'string' || !u) return '';
  let p;
  try { p = new URL(u); } catch { return ''; }
  if (p.protocol !== 'https:' || p.host !== (window.CC_NATIVE_HOST || 'tanks.abarabrothers.com')) return '';
  const m = /^\/squad\/([^/]*)$/.exec(p.pathname);
  return m ? deepLinkCode(m[1]) : '';
}

// A ?squad= link CANNOT ride intent(). Squad frames are intercepted in server.js
// before handleClientMessage (ADR-001: the offline page imports the engine and
// must gain no social protocol), so they go through socialSend -- and socialSend
// has NO queue of its own: with the socket down it calls back { error: 'offline' }
// and returns 0. intent() survives a cold socket because it parks the frame in
// pendingIntent and connect()'s onopen flushes it; socialSend has no equivalent,
// so boot's old 300 ms setTimeout would have thrown a squad link away on most
// cold starts. Worse, on the starts where it DID land, sendHello had not
// resolved, so the server would have answered for a GUEST -- and a guest row in
// someone's squad is not something the account can take back afterwards.
// Park it, and let the socket's own hello hook flush it. server.js closes the
// last millisecond on its side: it holds every social frame on the socket's
// authPending while a hello is being verified.
// NOR DOWN THE OFFLINE STAND-IN. While S.local is set, S.ws is the in-page face
// of room-engine.js (startLocal), which has no social code: a squad frame sent
// there vanishes, and the reply's waiter would blame the account service twelve
// seconds later. The code parks instead, and goes when the real socket is back.
// AND NOT DOWN AN OPEN SOCKET WHOSE HELLO HAS NOT SETTLED. onopen sends the
// resume and the parked intent at once, but sendHello awaits the session's
// token before its frame goes, so for that moment the socket is open and is
// still nobody. Boot's own call never meets that window (it runs while the
// socket is still CONNECTING); the notification tap that launched the app can,
// because the plugin hands it over on its own schedule. socialIntro() is
// non-zero only once THIS socket's hello has settled, so that is the gate, not
// readyState: a code that arrives in the window parks, and the same hook sends
// it.
//
// The one code a player will enter through a link at a time, '' for none. The
// Squad box is not handed the answer: app.js's socialReply puts the roster a
// join is answered with into window.CC_SQUAD before this callback runs (plan
// X7), and bay.js's cc:squad listener records the code and a guest row's
// secret from it. The callback only tells the bay that a join landed, so the
// player is shown the squad they joined (Bay.landSquad).
let pendingSquadJoin = '';
// The box's own words for the same refusals (bay.js SOC_ERR, 'squad.join.*'),
// so a join by link and a join by the code field read alike, with one sentence
// of this path's own for `unavailable`: the server's answer when the social
// layer is off (R14) or could not read the joiner's blocks. A refused join
// NEVER names a block: the server refuses a join a block forbids as
// `no_such_squad`, and that reads exactly as an unknown code does (D-BLOCK-2 A).
const SQUAD_LINK_ERR = {
  no_such_squad: 'No squad with that code.',
  full: 'That squad is full.',
  already_in: 'You are already in that squad on another device.',
  slow_down: 'Too many tries. Wait a moment.',
  offline: 'Not connected. Try again in a moment.',
  unavailable: 'Squads need the account service, which is not answering.',
};
function joinSquadByCode(code) {
  const c = deepLinkCode(code);
  if (!c) return;
  if (S.local || !socialIntro()) { pendingSquadJoin = c; connect(); return; }
  pendingSquadJoin = '';
  socialSend({ type: 'squad', op: 'join', code: c, name: myName(), skin: mySkin() }, (r) => {
    if (r && r.error) showToast(SQUAD_LINK_ERR[r.error] || 'That squad could not be joined right now. Try again later.');
    // A JOIN THAT LANDED IS SHOWN (U4): the bay goes home, where the box draws
    // the squad and the ribbon is its Ready. bay.js decides whether to move
    // (Bay.landSquad): not from the window or a lobby, and never over a match.
    else if (r && r.op === 'state' && window.Bay && typeof window.Bay.landSquad === 'function') window.Bay.landSquad();
  });
}
function flushSquadJoin(ws) { if (pendingSquadJoin && ws === S.ws) joinSquadByCode(pendingSquadJoin); }

// A NOTIFICATION TAP THAT HAS TO WAIT: the url of the newest one, '' for none.
// One slot, because two taps waiting are one too many to act on: the newest is
// where the player last asked to go. Two things make a tap wait, and neither
// may lose it:
//   * A HELD SEAT'S RESUME IS IN FLIGHT (onPushTap below). If the seat is
//     restored it wins, and 'restore' empties the slot. If it is REFUSED (the
//     seat is gone), 'resumeError' replays the tap once the record is
//     cleared: nothing is left for it to lose to, and dropping it there
//     lost the tap in silence.
//   * THIS BOOT'S SOCKET HAS NOT OPENED YET. intent() parks a room join in
//     pendingIntent as well, but it says so on the way: a 'Reconnecting'
//     toast over the intro and 'Cannot reach the server' in #homeError, on a
//     launch that was never connected and is not reconnecting. So the tap
//     waits for the socket's own hello hook, where flushSquadJoin runs, and
//     a launch tap is quiet. A tap later in the session, on a socket that
//     has dropped, still goes to intent() and is told about it.
// A REPLAY GOES BACK THROUGH onPushTap, so it is arbitrated against the state
// it lands in, exactly as a fresh tap would be: a resume still unanswered at
// the hello hook parks it again, for 'resumeError' to replay.
let pendingPushTap = '';
// Whether a real socket has opened on this boot. Only connect()'s onopen sets it.
let wsOpened = false;
function replayPushTap() { const u = pendingPushTap; pendingPushTap = ''; if (u) onPushTap(u); }
function flushPushTap(ws) { if (pendingPushTap && ws === S.ws) replayPushTap(); }

// The body of the native notification tap, named so a suite can drive the real
// thing; listenForPushTaps is the one line that hands it the url.
//
// THIS PATH DOES NOT NAVIGATE. sw.js's notificationclick calls c.navigate(url)
// and the page boots again, so the web tap is arbitrated by boot's precedence;
// Capacitor hands the data to this live page instead. That page did not always
// boot hours ago: the tap that LAUNCHED the app is held by the plugin until
// boot adds the listener, so it lands a moment after boot(), while boot's own
// claim is still being acted on. So it is arbitrated against live state, in
// boot's order:
//   * a match in progress outranks a notification, and says so;
//   * A HELD SEAT BEATS IT, as it beats ?room= and ?squad= in boot. A resume
//     record with no room open is exactly when connect()'s onopen sends a
//     resume (its own predicate, less the S.playing already ruled out), and
//     the record lives until that resume is answered: 'restore' makes
//     S.playing true, 'resumeError' clears it. A join for another room sent
//     behind that resume would cost the player the held seat, and a squad join
//     would land on top of the match it restores. So the tap WAITS in
//     pendingPushTap: a restore drops it (the seat wins, as in boot), a
//     refusal replays it. Unlike boot's loser, it has no address bar to come
//     back from. When the held seat IS the tap's room (an async duel's turn
//     nudge), the resume takes the player there;
//   * before this boot's first socket opens, it waits for that socket's hello
//     hook, quietly (pendingPushTap says why).
function onPushTap(url) {
  const link = deepLink(url);
  if (!link) return;
  pendingPushTap = '';                           // the newest tap wins: one parked before it is spent
  // A WORLD BOSS LINK CARRIES NO CODE, so it must be decided before the code
  // comparison below, and before 'Finish this match first': in a match it is
  // the banner or a toast, not a refusal (task C18; spec 8.6). wbTap holds the
  // whole of its arbitration, in the same order as this function's.
  if (link.kind === 'wb') { wbTapWait = 0; wbTap(url); return; }
  if (link.code === S.code) return;              // already where the tap points
  if (S.playing) { showToast('Finish this match first'); return; }
  if (!S.code && loadResume()) { pendingPushTap = url; return; }   // a held seat's resume is in flight, and it wins if it lands
  if (!wsOpened) { pendingPushTap = url; connect(); return; }       // a launch tap waits for the first socket's hello
  if (link.kind === 'room') {
    $('codeInput').value = link.code;
    intent({ type: 'join', code: link.code, name: myName(), skin: mySkin() });
    return;
  }
  joinSquadByCode(link.code);
}

// ---- Offline play (BQ-007 / ADR-001) ----------------------------------------
// vs-CPU duels and solo golf never needed a server: room-engine.js — the same
// module server.js runs — is precached by the service worker and runs right
// here in the page. Going offline is a TRANSPORT swap and nothing else: a
// stand-in "socket" is installed as S.ws, so sendMsg's readyState gate,
// connect()'s no-stacking guard, the 1.5s retry loop and the resync watchdog
// all keep behaving correctly without knowing anything changed. The stand-in
// delivers the engine's messages through the same handle() the real socket
// feeds, and bumps S.msgCount exactly as ws.onmessage does — that counter is
// the resync watchdog's liveness signal, and skipping it would close the link
// three seconds after every tab-return during an offline match.
let engineMod = null;      // cached dynamic import of room-engine.js
let localFallback = null;  // pending server-unreachable fallback timer
// Which taps may run on this device with no server. Two predicates, because
// the one they replace was consulted at two sites with two meanings and
// widening it for one site widened it for both.
//   soloByConstruction: an 'ai' frame (Duel or Free-for-all vs Computer). No
//   code, no invite, no lobby — nothing exists that going local could
//   convert, so it starts at once when the device KNOWS it is offline, and
//   after a short grace when the server merely cannot be raised (deploy
//   restart, cold start, captive portal).
//   soloOfferable: a 'create' for an invite room one player can still play
//   (Duel, Boss, Aliens, Golf, Free-for-all). These NEVER go local by
//   themselves: the lobby shows where things stand and OFFERS Play solo (Play
//   vs Computer for Duel and Free-for-all). Golf is an invite room too (two
//   seats, a code, copy buttons), so the old automatic solo round is replaced
//   by the same offer — one rule for every invite room. Duel joined on
//   2026-09-18 (owner): with Friend selected and no connection it used to be a
//   dead end ("You are offline"); now it offers the CPU duel like the others.
const SOLO_MODES = ['duel', 'boss', 'aliens', 'golf', 'ffa'];
const soloByConstruction = (m) => m.type === 'ai';
const soloOfferable = (m) => m.type === 'create' && SOLO_MODES.includes(m.mode);
// THE FRAME PLAY SOLO SENDS. Boss/Aliens/Golf: the queued create, verbatim —
// the engine seats their NPCs itself and accepts one commander. Free-for-all:
// the engine seats CPUs ONLY through the 'ai' case (a one-seat ffa create is
// refused at startMatch), so the invite room is exchanged for the exact
// vs-Computer frame Setup sends when 'Computer' is picked. One engine path,
// one message shape, online and offline.
const soloFrameFor = (m) => (m.mode === 'ffa'
  ? { type: 'ai', mode: 'ffa', max: m.max, difficulty: cpuDifficulty, name: m.name, skin: m.skin }
  // Duel's Play vs Computer sends the HISTORICAL ai frame, key for key (no
  // mode, no max): the very message the Computer choice in Match setup sends.
  : m.mode === 'duel'
    ? { type: 'ai', difficulty: cpuDifficulty, name: m.name, skin: m.skin }
    : m);
// What a mode offers with no server, for the bay's boards. DERIVED from the
// two predicates above, never listed separately, so a badge can never promise
// what intent() will not deliver.
//   'cpu'    a vs-Computer form starts locally (Duel, Free-for-all)
//   'solo'   Play solo is offered for the invite room (Boss, Aliens, Golf)
//   'online' nothing runs without the server
function offlineKind(modeId) {
  if ((modeId === 'duel' || modeId === 'ffa') && soloByConstruction({ type: 'ai', mode: modeId })) return 'cpu';
  if (soloOfferable({ type: 'create', mode: modeId })) return 'solo';
  return 'online';
}
let soloAutoStart = false;   // a Play solo on a lobby-mode frame: start the round as soon as the local room exists
// A ROOM FOR ONE (owner, 2026-10-06: friend games are squads only, so every
// create Match setup sends is a Solo one). Golf's one seat is started by the
// server the moment it is created, but a raid is always seated at two
// (MODE_SEATS), so its room would wait on the host's startMatch with a seat
// open -- the waiting room the owner removed. So this client sends that
// startMatch itself, the moment the room's first lobby frame arrives: the same
// frame Play solo sends offline (soloAutoStart). True from the Solo create's
// tap until its match starts, or it is cancelled or refused; bay.js reads it
// to draw the room as a run for one, never as a lobby with an open seat.
let soloRoom = false;
let lobbyWait = null;        // 'offline' | 'connecting' | 'unreachable' while a queued create is shown on the lobby screen

let localStarting = false;
async function startLocal(m) {
  // Single-flight: the first offline start awaits a module import, and a
  // double-tap in that window would boot two engine matches feeding one
  // handle(). One tap, one match; a failed import unlatches for a retry.
  if (localStarting || S.local) return;
  localStarting = true;
  if (!engineMod) {
    try { engineMod = await import('./room-engine.js'); }
    catch {
      // Precache incomplete — the first ever visit went offline mid-install.
      localStarting = false;
      soloAutoStart = false;
      const el = $('homeError');
      if (el) el.textContent = 'Offline play could not load — connect once and it will be ready.';
      // #homeError lives inside the hidden legacy rack; say it where it shows.
      showToast('Offline play could not load — connect once and it will be ready.');
      return;
    }
  }
  localStarting = false;
  // The world may have changed across that await: if the real connection came
  // back while the module loaded, honour the tap ONLINE instead of hijacking
  // a healthy socket to play the server's own engine locally. A Play solo
  // that lands here is honoured ONLINE — the lobby flips from an offer to a
  // share-this-code screen — so say why.
  if (S.connected) {
    const wasSolo = soloAutoStart; soloAutoStart = false;
    if (wasSolo) showToast('Connection is back — your room is live');
    sendMsg(m); return;
  }
  // Silence any real socket first, half-open or dying: a later onopen would
  // set S.connected and push a stale resume into the LOCAL engine, and a
  // later onclose would keep scheduling reconnects underneath the stand-in.
  if (S.ws) {
    S.ws.onopen = S.ws.onclose = S.ws.onerror = S.ws.onmessage = null;
    try { S.ws.close(); } catch { /* never opened */ }
  }
  S.local = true;
  lobbyWait = null;                    // from here the lobby's fate is the local engine's, not the socket's
  // The stand-in socket has TWO faces, one per direction — conflating them
  // routes the client's own messages straight back into handle():
  //   engineLink is what the ENGINE holds. Its send() is the engine talking
  //   to "the player", so it delivers into handle(), exactly where
  //   ws.onmessage delivers. The engine also hangs roomCode/seat off it.
  //   S.ws is what APP CODE holds. Its send() is the player talking to "the
  //   server", so it feeds the engine's message router.
  const engineLink = {
    readyState: 1,                     // the engine's own send() gate
    // THIS PLAYER'S OWN NAME, admitted by the engine's `allowed` door. Offline
    // there is no server, so no name check is installed (room-engine.js
    // setNameCheck) and a name the player SET -- a guest's, or a signed-in
    // account's chosen one -- would otherwise be swapped for a rolled pair in
    // their own match. Nobody else is in an offline match to be shown it, and
    // the engine still holds it to isProfane.
    chosenName: myName(),
    send: (str) => {
      const msg = JSON.parse(str);
      // Async on purpose: the engine finishes its whole broadcast before any
      // handler runs — the same ordering a real network delivery gives. The
      // ownership gate below matters just as much: teardown echoes the leaver
      // an 'opponentLeft', and on the cancel path that echo is still QUEUED
      // when endLocal() has already handed the transport back — delivered
      // late, it would wipe a real online match's resume record and paint
      // 'Opponent left' over the home screen. A session that no longer owns
      // the transport has nothing left to say.
      queueMicrotask(() => {
        if (!S.local || S.ws !== face) return;
        S.msgCount = (S.msgCount || 0) + 1; handle(msg);
      });
    },
  };
  const face = {
    readyState: 1,                     // satisfies sendMsg's gate and connect()'s guard
    send: (str) => { engineMod.handleClientMessage(engineLink, JSON.parse(str)); },
    close: () => {},                   // the resync watchdog may call this
  };
  S.ws = face;
  S.connected = true;
  pendingIntent = null;                // never replay this tap into a real socket too
  clearTimeout(localFallback);
  showToast('Playing offline');
  sendMsg(m);
}

// The lobby's Cancel is the one exit that stays on this page (both in-match
// leave paths navigate away, discarding the engine instance wholesale). Put
// the transport back so the next tap reaches the real server again.
function endLocal() {
  if (!S.local) return;
  // INVARIANT: S.local and S.ws must flip together, synchronously — here and
  // in startLocal. The engine face's delivery gate reads both; an await or a
  // call site that changes one without the other reopens the very
  // straggler-delivery hole the gate exists to close.
  S.local = false;
  S.ws = null; S.connected = false;
  connect();
}

// Queue-and-tell (ISSUE-017). Queueing alone is right — a reconnect a moment
// later still honours the tap — but doing it SILENTLY is what made the home
// screen feel broken with no network: every button appeared dead.
//
// This became reachable in ordinary use with 8.36. Before the service worker
// cached the shell, no network meant no page at all; now the app loads fine
// offline, so a player really can sit on a working home screen tapping a mode
// that will never start. Say so plainly rather than leaving them guessing.
//
// A vs-Computer frame starts locally on its own (at once when offline, after
// four seconds when the server cannot be raised); an invite-room mode shows
// the lobby in a pending state and OFFERS Play solo. Nothing that carries a
// code or an invite is ever converted into a solo game by a timer.
function intent(m) {
  // A new match of this player's own making has nobody in it yet as far as
  // the World Boss is concerned (wbMatchKind; task C18).
  if (m && (m.type === 'create' || m.type === 'ai')) S.wbPeople = false;
  // A connected client never reaches the rest. The one wait: a real socket
  // whose hello has not gone out yet parks the frame for sendHello to send
  // behind it, so the server knows whose seat it is (see sendHello). The
  // offline stand-in has no hello and needs none.
  if (S.connected) { if (S.local || socialIntro() || helloLate()) sendMsg(m); else pendingIntent = m; return; }
  const offline = navigator.onLine === false;
  if (offline && soloByConstruction(m)) { startLocal(m); return; }
  // A ROOM FOR ONE, WITH THE DEVICE KNOWN TO BE OFFLINE: Match setup's Start
  // Game for Boss Fight, Alien Invasion or golf alone (soloRoom, which only
  // createBtn's Solo create sets). Nobody is invited into it and nothing
  // about it can be converted, so the pending lobby's question -- wait for
  // the server, or Play solo? -- has one answer, and it reached the player as
  // a second tap behind a screen saying OFFLINE. Played here at once, through
  // Play solo's own door (house rule 7d). A server that merely cannot be
  // raised still shows the pending lobby and its offer: only a device that
  // KNOWS it is offline skips it.
  if (offline && soloRoom && soloOfferable(m)) { pendingIntent = m; playSolo(); return; }
  pendingIntent = m;
  connect();          // don't sit out the 1.5s retry loop after a deliberate tap
  clearTimeout(localFallback); localFallback = null;
  if (soloOfferable(m)) {
    // An invite room never goes solo by itself. Show where things stand and,
    // once the server is clearly not coming, OFFER solo. The queued create
    // still flushes into a real room if the socket opens meanwhile (ISSUE-017).
    if (offline) { showLobby('offline'); return; }
    showLobby('connecting');
    localFallback = setTimeout(() => {
      if (S.connected || pendingIntent !== m) return;
      showLobby('unreachable');                         // an offer, never a start
    }, 4000);
    return;
  }
  const el = $('homeError');
  if (el) el.textContent = offline ? 'You are offline. This needs a connection.' : 'Cannot reach the server — retrying.';
  showToast(offline ? 'No connection' : 'Reconnecting');
  // Only a vs-Computer frame may start locally on its own: nothing about it
  // can be converted. Self-guarding — if the socket opened in time, flushIntent
  // already sent it online and cleared it.
  if (soloByConstruction(m)) {
    localFallback = setTimeout(() => {
      if (S.connected || pendingIntent !== m) return;
      pendingIntent = null;
      startLocal(m);
    }, 4000);
  }
}

// The only door into a solo invite room. Takes the queued create, nulls it
// FIRST (a socket opening during startLocal's import await must not
// double-send it via flushIntent — the same order the 4 s timer uses), and
// boots the in-page engine with the frame the online path would have sent.
// A top-level declaration on purpose: bay.js reaches it as fn('playSolo').
function playSolo() {
  const m = pendingIntent;
  if (!m || !soloOfferable(m) || S.connected) return;   // flushIntent already nulls it once the socket opens
  pendingIntent = null;
  clearTimeout(localFallback); localFallback = null;
  lobbyWait = null;
  const frame = soloFrameFor(m);
  soloAutoStart = !soloByConstruction(frame);   // an 'ai' frame (Duel, FFA) starts the match itself; the others answer with a lobby first
  startLocal(frame);
}

// ---- World Boss frames (spec 5.9; Plan C, task C11) ---------------------------
// Every `wb` frame comes through here, in arrival order, and goes one of three
// ways:
//   * `state` (whether a World Boss is on, the next spawn, the live fight, and
//     the developer's role) is for home's timer and Bay controls, which run
//     whether or not a fight was ever opened: it is kept on window.CC_WB with
//     the server's clock offset and the moment it arrived, and `cc:wb` tells
//     whoever is drawing it (bay.js repaints in place, as it does on
//     cc:social).
//   * `dev`, `record` and `carry` are REPLIES to something this page asked
//     (the Developer sheet, the Service record, a guest's sign-out carry key):
//     they go to the handler that asked (wbReplyTo, filled by tasks C20 and
//     C21), never to the fight; a reply nobody is waiting for is dropped.
//   * every other op belongs to the fight, whose modules are loaded on demand
//     (spec 6.1). A frame that arrives while they are still loading (a snap
//     right after a JOIN on a slow phone) waits in wbQueue, in arrival order,
//     and the loader (task C13) replays the queue, so no frame is ever
//     dropped and the fight opens in the right state.
window.CC_WB = null;
const wbQueue = [];
const wbQueueAt = [];           // each queued frame's arrival (performance.now), beside it
const wbReplyTo = {};
function wbFrame(m) {
  switch (m.op) {
    case 'state':
      window.CC_WB = { on: m.on, next: m.next, live: m.live, dev: m.dev, offset: m.now - Date.now(), at: Date.now() };
      document.dispatchEvent(new Event('cc:wb'));
      // The bell and the World Boss rows show this device's row (task C19):
      // read back once a launch, the first time the World Boss is on.
      if (m.on === true) pushReadAtLaunch();
      wbPreload();
      // In a match: the banner, once a live event (task C18). On the game-over
      // overlay: its Join button. An alert's tap that waited for this frame
      // goes now, after cc:wb has drawn home's timer for its pulse.
      wbBannerCheck();
      wbOverBtn();
      wbTapAgain();
      break;
    case 'dev': case 'record': case 'carry':
      if (typeof wbReplyTo[m.op] === 'function') wbReplyTo[m.op](m);
      break;
    case 'noid':
      // A JOIN FROM A SOCKET WITH NO NAME YET (task C17): the server wants the
      // name claimed first. It is claimed once, as a guest's (an account's
      // socket has said its hello), and the join goes again on the answer
      // (nameClaimed); a second noid for the same join is a refusal.
      if (!wbJoining) break;
      if (!wbJoining.claim) { wbJoining.claim = 'sent'; sendClaim(S.ws, false); }
      else { wbJoinEnd(); showToast(WB_JOIN_CANT, true); }
      break;
    default:
      // A join the server turned away (full, or busy) ends Loading; the fight's
      // router says why, as it always has.
      if (wbJoining && (m.op === 'full' || m.op === 'busy')) wbJoinEnd();
      // ...except a match with people in it (spec 9.6), which is this page's
      // to word, in the match (wbBusyMatch; task C18). wb.js passes it by.
      if (m.op === 'busy' && m.why === 'match') wbBusyMatch();
      if (WB) { WB.handle(m, performance.now()); break; }
      wbQueuePush(m);
      loadWB();
  }
}

// THE FIGHT'S MODULES, LOADED ON DEMAND (task C13; spec 6.1). The fight is an
// ES-module world under public/wb/ that a player who never joins a World
// Boss never downloads. loadWB() imports public/wb/wb.js once (with no ?v=:
// a module's own imports carry no stamp, so the entry must not either, or the
// page would hold two copies of every shared module; rule 7g), checks it is
// the API this page speaks, mounts it on the bridge and replays every frame
// that arrived while it loaded, in arrival order with the time each arrived,
// so a snap that beat the import still opens the fight in the right state.
// It answers the controller, or null when the import failed (reported once;
// the queue is kept and the next fight frame tries again, after a pause, so
// a page whose module cannot load does not retry on every tick).
// wbActive() is the one test every seam below asks: the module is mounted
// and a fight is open.
let WB = null, wbLoading = null, wbLoadFailedAt = -Infinity;
const WB_RETRY_MS = 10000;
const WB_QUEUE_MAX = 4096;
function wbActive() { return !!WB && WB.active(); }
// A queue that cannot drain (the module failed to load) is capped: a snap
// carries the whole fight, so what came before the newest snap is dropped
// first; with no snap in it, the oldest frame goes.
function wbQueuePush(m) {
  if (wbQueue.length >= WB_QUEUE_MAX) {
    let cut = -1;
    for (let i = wbQueue.length - 1; i > 0; i--) if (wbQueue[i].op === 'snap') { cut = i; break; }
    const n = cut > 0 ? cut : 1;
    wbQueue.splice(0, n); wbQueueAt.splice(0, n);
  }
  wbQueue.push(m); wbQueueAt.push(performance.now());
}
function loadWB() {
  if (WB) return Promise.resolve(WB);
  if (wbLoading) return wbLoading;
  if (performance.now() - wbLoadFailedAt < WB_RETRY_MS) return Promise.resolve(null);
  wbLoading = import('./wb/wb.js').then((mod) => {
    if (!mod || mod.API !== 1 || typeof mod.mount !== 'function') throw new Error('wb.js speaks API ' + (mod && mod.API) + ', this page speaks 1');
    WB = mod.mount(WB_HOST);
    wbLoading = null;
    const q = wbQueue.splice(0), at = wbQueueAt.splice(0);
    for (let i = 0; i < q.length; i++) WB.handle(q[i], at[i]);
    return WB;
  }).catch((e) => {
    wbLoading = null; wbLoadFailedAt = performance.now();
    if (typeof window.reportClientError === 'function') window.reportClientError('wb load', e);
    return null;
  });
  return wbLoading;
}

// JOINING FROM HOME (task C17). The home timer while a boss is up, and the
// Join sheet, call wbJoin(from): the fight's modules (loadWB) and the day's
// art (preload) come down first, then {type: 'wb', op: 'join', rack, skin}
// goes. From the tap until the fight opens (wbScreen.enterFight) the timer
// reads Loading, and a second tap joins nothing. A socket with no name yet is
// answered noid: the name is claimed (wbFrame) and the join goes once more on
// the claim's answer (nameClaimed); a refused claim, or a socket that is down,
// says WB_JOIN_CANT. Full and busy end Loading and wb.js words them. With no
// answer at all in WB_JOIN_WAIT_MS, Loading ends and says the same.
const WB_JOIN_WAIT_MS = 15000;
const WB_JOIN_CANT = "Can't join right now. Try again in a few minutes.";
let wbJoining = null;              // { from, claim: '' | 'sent' | 'done', timer }
function wbJoinLoading() { return !!wbJoining; }
function wbJoinEnd() {
  if (!wbJoining) return;
  clearTimeout(wbJoining.timer);
  wbJoining = null;
  document.dispatchEvent(new Event('cc:wb'));
}
function wbJoin(from) {
  const w = window.CC_WB, L = w && w.on === true ? w.live : null;
  if (!L || typeof L !== 'object' || wbJoining || wbActive()) return false;
  const j = { from: String(from || ''), claim: '', timer: 0 };
  wbJoining = j;
  j.timer = setTimeout(() => { if (wbJoining !== j) return; wbJoinEnd(); showToast(WB_JOIN_CANT, true); }, WB_JOIN_WAIT_MS);
  document.dispatchEvent(new Event('cc:wb'));
  loadWB().then((ctl) => {
    if (wbJoining !== j) return null;
    if (!ctl) { wbJoinEnd(); showToast(WB_JOIN_CANT, true); return null; }
    return Promise.resolve(ctl.preload(L.arena)).catch(() => false).then(() => { if (wbJoining === j) wbJoinSend(); });
  });
  return true;
}
function wbJoinSend() {
  if (!(S.ws && S.ws.readyState === 1)) { wbJoinEnd(); showToast(WB_JOIN_CANT, true); return; }
  sendMsg({ type: 'wb', op: 'join', rack: WB_HOST.rack(), skin: mySkin() });
}
// THE FIGHT'S FILES COME DOWN BEFORE THEY ARE ASKED FOR (task C17): the modules
// once the countdown is in its final five minutes, and the day's arena as soon
// as its boss is up (once an arena), so a JOIN waits on the server and not on
// the files.
let wbPreloadTimer = 0, wbPreloaded = '';
function wbPreload() {
  clearTimeout(wbPreloadTimer); wbPreloadTimer = 0;
  const w = window.CC_WB;
  if (!w || w.on !== true) return;
  if (w.live && typeof w.live === 'object' && typeof w.live.arena === 'string') {
    const a = w.live.arena;
    if (wbPreloaded === a) return;
    wbPreloaded = a;
    loadWB().then((ctl) => { if (!ctl) { if (wbPreloaded === a) wbPreloaded = ''; return; } ctl.preload(a); });
    return;
  }
  wbPreloaded = '';
  if (!Number.isFinite(w.next)) return;
  const ms = w.next - (Date.now() + w.offset) - 300000;
  if (ms <= 0) loadWB();
  else if (ms < 2147483647) wbPreloadTimer = setTimeout(() => { wbPreloadTimer = 0; loadWB(); }, ms);
}

// ---- IN A MATCH WHEN IT GOES LIVE, AND AN ALERT'S TAP (task C18; spec 2.2,
// 8.6, 9.6) ---------------------------------------------------------------
// What the player is in, as the World Boss sees it:
//   'fight'   the fight is open;
//   'offline' a match on the in-page engine (startLocal), which no server can
//             hold, so it has to be finished first;
//   'people'  a match with other people in it, which the server will not hold
//             (9.6): a squad's (S.wbPeople, set by its start), or one the
//             server turned a join away from (busy {why: 'match'});
//   'solo'    any other match: online, against the computer or played alone,
//             which the server holds for the fight (holdForWorldBoss);
//   'none'    no match.
function wbMatchKind() {
  if (wbActive()) return 'fight';
  if (!S.playing) return 'none';
  if (S.local) return 'offline';
  if (S.wbPeople) return 'people';
  return 'solo';
}
// TWINS of public/wb/wb-const.js BOSSES (name, mega name, level), as bay.js's
// WBT_BOSS is: a classic script cannot import the module, and test/wb_ui.mjs
// c18 holds every row equal to the module's.
const WB_BANNER_BOSS = {
  cratermaw: ['CRATERMAW', 'CRATERMAW PRIME', 1],
  scorpion: ['CRYSTAL SCORPION', 'TWINSTING', 2],
  hydra: ['NEON HYDRA', 'HYDRA OVERLORD', 3],
  stormwing: ['STORMWING', 'TEMPEST STORMWING', 4],
  warden: ['ECLIPSE WARDEN', 'ECLIPSE TITAN', 5],
};
// The live fight the last state frame described, or null: a World Boss that is
// on, with a boss this build knows.
function wbLiveNow() {
  const w = window.CC_WB, L = w && w.on === true ? w.live : null;
  return L && typeof L === 'object' && Object.prototype.hasOwnProperty.call(WB_BANNER_BOSS, L.boss) ? L : null;
}

// THE BANNER, under the top HUD for 8 s, ONCE PER LIVE EVENT PER MATCH. A
// state frame carries no event id, and the server sends one at the spawn, at a
// fusion, at the end and as the player count moves, so an event is counted
// here: wbLiveSeq goes up each time a state frame is live after one that was
// not. A fusion is the same event, and so is every player count. The key is
// that count, the boss and the match (S.code), so the next match in the same
// event shows it again, and so does the next event in the same match. Only the
// solo wording is a button; the others take no tap, so the battlefield under
// them still does.
const WB_BANNER_MS = 8000, WB_BANNER_FADE_MS = 250;
let wbLiveSeq = 0, wbLiveWas = false, wbBannerKey = '', wbBannerTimer = 0;
function wbBannerCheck() {
  const L = wbLiveNow();
  if (L && !wbLiveWas) wbLiveSeq++;
  wbLiveWas = !!L;
  if (!L) { wbBannerHide(false); return; }   // a boss that has gone is not offered
  wbBanner(false);
}
// `again`: an alert's tap shows it for this match once more (onPushTap).
function wbBanner(again) {
  const L = wbLiveNow(), kind = wbMatchKind();
  if (!L || (kind !== 'solo' && kind !== 'people' && kind !== 'offline')) return false;
  const key = wbLiveSeq + '|' + L.boss + '|' + S.code;
  if (!again && key === wbBannerKey) return false;
  wbBannerKey = key;
  wbBannerShow(kind, L);
  return true;
}
function wbBannerShow(kind, L) {
  const el = $('wbBanner');
  if (!el) return;
  clearTimeout(wbBannerTimer);
  const head = document.createElement('span');
  head.className = 'wbn-h'; head.textContent = 'WORLD BOSS LIVE';
  let row;
  if (kind === 'solo') {
    const B = WB_BANNER_BOSS[L.boss];
    row = document.createElement('button');
    row.type = 'button';
    row.append(head, ' · ' + (L.mega === true ? B[1] : B[0]) + ' LVL ' + B[2] + ' · Join now');
    row.onclick = wbJoinFromMatch;
  } else {
    row = document.createElement('span');
    row.append(head, kind === 'people' ? ' · Join when this match ends' : ' · Finish this match to join');
  }
  row.className = 'wbn';
  el.textContent = ''; el.appendChild(row);
  // Reduced motion keeps the beat and fades it in place (spec 2.2).
  el.classList.toggle('calm', !MOTION_OK);
  if (el.classList.contains('hidden')) { el.classList.remove('hidden'); void el.offsetWidth; }   // the fade starts from the hidden look
  el.classList.add('show');
  wbBannerTimer = setTimeout(() => wbBannerHide(false), WB_BANNER_MS);
}
// `now`: gone at once (the match ended, the fight opened); else it fades out.
function wbBannerHide(now) {
  const el = $('wbBanner');
  if (!el) return;
  clearTimeout(wbBannerTimer); wbBannerTimer = 0;
  const gone = () => { el.classList.add('hidden'); el.textContent = ''; };
  if (now === true || el.classList.contains('hidden') || !el.classList.contains('show')) { el.classList.remove('show'); gone(); return; }
  el.classList.remove('show');
  wbBannerTimer = setTimeout(() => { wbBannerTimer = 0; gone(); }, WB_BANNER_FADE_MS);
}

// JOIN NOW, FROM A MATCH (spec 2.2). The match is not left: no leave goes and
// cc_resume is kept, because the server holds an online match with no other
// human in it the moment this join reaches it (holdForWorldBoss), for 24 hours
// as a match a player leaves is held, and Leave fight takes the player back to
// it through that record (wbScreen.leaveFight). THE PAGE'S MATCH STATE IS
// CLEARED WHEN THE FIGHT OPENS (wbScreen.enterFight: S.playing, S.anim,
// S.terrain, the killcam), NOT HERE. Until the server answers, the match is
// still being played: a refused join (busy, there are people in it; full; no
// answer at all) leaves the player in a match that is still running, a frame
// of it already on the way (the computer's shot) still lands on a live
// terrain, and a socket that drops while the fight loads still resumes it.
function wbJoinFromMatch() {
  if (wbMatchKind() !== 'solo') return false;
  wbBannerHide(false);
  return wbJoin('banner');
}
// A JOIN THE SERVER WOULD NOT TAKE FROM THIS MATCH (busy {why: 'match'}; spec
// 9.6): there are other people in it, which the page cannot always know (a
// room joined by code). From then on it is a match with people: the banner
// says to join when it ends, and its game-over overlay offers the fight
// (wbOverBtn). Out of a match there is no banner to turn, so it is said.
const WB_TAP_PEOPLE = 'World Boss: join when this match ends';
function wbBusyMatch() {
  if (S.playing && !S.local) {
    S.wbPeople = true;
    const L = wbLiveNow();
    if (L) { wbBannerKey = wbLiveSeq + '|' + L.boss + '|' + S.code; wbBannerShow('people', L); }
    return;
  }
  showToast(WB_TAP_PEOPLE, true);
}
// THE GAME-OVER OVERLAY'S `Join the World Boss`, while a boss is live (spec
// 2.2, 9.6). Not after an offline match: the in-page engine is not a server,
// and a join sent into it would go nowhere.
function wbOverBtn() {
  const b = $('wbJoinBtn');
  if (!b) return;
  const over = !$('overlay').classList.contains('hidden');
  b.classList.toggle('hidden', !(over && !S.local && !!wbLiveNow() && !wbActive()));
}

// A WORLD BOSS ALERT'S TAP (spec 8.6), onPushTap's wb branch, in its order: in
// a fight, nothing; in a match, the banner (with people: a toast, as there is
// no button to give); a held seat's resume in flight, parked as any tap is
// (pendingPushTap); before the first socket opens, parked for its hello;
// otherwise home (wbTapHome).
function wbTap(url) {
  const kind = wbMatchKind();
  if (kind === 'fight') { wbTapWait = 0; return; }
  if (kind === 'people') { wbTapWait = 0; showToast(WB_TAP_PEOPLE); return; }
  if (kind === 'solo' || kind === 'offline') { wbTapWait = 0; wbBanner(true); return; }
  if (!S.code && loadResume()) { wbTapWait = 0; pendingPushTap = url; return; }
  if (!wsOpened) { wbTapWait = 0; pendingPushTap = url; connect(); return; }
  wbTapHome();
}
// HOME, THE TIMER PULSING ONCE, AND THE JOIN SHEET IF A BOSS IS LIVE (no
// automatic join). Both need the server's state, and both must be seen, so a
// tap that comes before the first state frame, or while the intro's doors are
// still up, waits for whichever is last (wbTapAgain), for WB_TAP_WAIT_MS at
// most: a tap that old is no longer the thing the player just did. Home is
// Bay.landSquad's: home with Back's path cleared, and only while the bay is on
// stage, so never out of a room's lobby or over a match. The sheet is not
// offered with a room open (a lobby, or a game-over overlay with its own
// button): joining from there would leave a seat in a room that can still
// start.
const WB_TAP_WAIT_MS = 15000, WB_TAP_URL = '/?wb=1';
let wbTapWait = 0, wbTapDoors = false;
function wbTapHome() {
  if (!window.CC_WB || window.CC_DOORS_UP === true) {
    if (!wbTapWait) wbTapWait = performance.now();
    wbTapDoorsHook();
    return;
  }
  wbTapWait = 0;
  const B = window.Bay;
  if (!B) return;
  if (typeof B.landSquad === 'function') B.landSquad();
  if (typeof B.wbPulse === 'function') B.wbPulse();
  if (wbLiveNow() && !S.code && typeof B.wbJoinSheet === 'function') B.wbJoinSheet();
}
function wbTapDoorsHook() {
  if (window.CC_DOORS_UP !== true || wbTapDoors) return;
  wbTapDoors = true;
  document.addEventListener('cc:doorsgone', () => { wbTapDoors = false; wbTapAgain(); }, { once: true });
}
// A waiting tap, again, on each state frame and when the doors go. Through
// wbTap, not onPushTap: it is arbitrated against what the page is now (a match
// may have started meanwhile), and a newer tap parked since is not wiped.
function wbTapAgain() {
  if (!wbTapWait) return;
  if (performance.now() - wbTapWait > WB_TAP_WAIT_MS) { wbTapWait = 0; return; }
  if (window.CC_DOORS_UP === true) { wbTapDoorsHook(); return; }
  wbTap(WB_TAP_URL);
}

// THE DEVELOPER MENU'S ASK (task C20; spec 5.11). bay.js's Developer sheet
// sends one command and waits for its reply, so this is a promise: wbDev(cmd,
// args) sends {type: 'wb', op: 'dev', cmd, ...args} and resolves with the
// server's {cmd, ok, error?, data?, warn?} reply, matched by cmd (the server
// answers every command, in order, so the oldest waiter for a cmd is the
// asker). It never rejects: a socket that is down, or a reply that never comes
// (10 s), resolves as {ok: false, error: 'offline' | 'timeout'}, which the
// sheet words as a sentence, so a developer is never left looking at a button
// that did nothing. The frame's own type, op and cmd are set last, so no arg
// can change what is asked. The server decides who may; this only carries it.
const WB_DEV_WAIT_MS = 10000;
const wbDevWait = [];
function wbDev(cmd, args) {
  return new Promise((done) => {
    if (!(S.ws && S.ws.readyState === 1)) { done({ cmd, ok: false, error: 'offline' }); return; }
    const w = { cmd, done, timer: 0 };
    w.timer = setTimeout(() => {
      const i = wbDevWait.indexOf(w);
      if (i >= 0) wbDevWait.splice(i, 1);
      done({ cmd, ok: false, error: 'timeout' });
    }, WB_DEV_WAIT_MS);
    wbDevWait.push(w);
    sendMsg({ ...(args || {}), type: 'wb', op: 'dev', cmd });
  });
}
wbReplyTo.dev = (m) => {
  const i = wbDevWait.findIndex((w) => w.cmd === m.cmd);
  if (i < 0) return;                       // nobody is waiting: a late reply to a timed-out ask
  const [w] = wbDevWait.splice(i, 1);
  clearTimeout(w.timer);
  w.done(m);
};

// THE SERVICE RECORD'S WORLD BOSS NUMBERS (task C21; spec 2.13, 5.9, 7.7).
// wbRecord() asks the server for the player's record and resolves with it, or
// null when it could not be had (no socket, no answer in timeoutMs, an older
// server that never answers, an identity-less socket the server answers null).
// The answer is kept in localStorage (cc_wb_record) so the Service record can
// show the last copy offline, and `cc:wbrecord` tells bay.js to repaint, even
// for an answer that arrived after the asker gave up: it is the newer truth.
// Callers that arrive while one ask is out share its answer, so opening the
// screen twice in a breath sends one frame. It never rejects.
const WB_RECORD_KEY = 'cc_wb_record';
const WB_CARRY_KEY = 'cc_wb_carry';
const WB_CARRY_TTL_MS = 600000;            // 7.4: the server keeps the key ten minutes
const WB_CARRY_WAIT_MS = 1500;
const WB_CARRY_MAX_LEN = 64;               // the hello's wbCarry bound (5.2)
const wbRecWait = [];
function wbCachedRecord() {
  try { const r = JSON.parse(localStorage.getItem(WB_RECORD_KEY)); return r && typeof r === 'object' && !Array.isArray(r) ? r : null; } catch { return null; }
}
function wbRecord(timeoutMs = 2000) {
  return new Promise((done) => {
    if (!(S.ws && S.ws.readyState === 1)) { done(null); return; }
    const w = { done, timer: 0 };
    w.timer = setTimeout(() => {
      const i = wbRecWait.indexOf(w);
      if (i >= 0) wbRecWait.splice(i, 1);
      done(null);
    }, timeoutMs);
    const first = !wbRecWait.length;
    wbRecWait.push(w);
    if (first) sendMsg({ type: 'wb', op: 'record' });
  });
}
wbReplyTo.record = (m) => {
  const rec = m && m.rec && typeof m.rec === 'object' && !Array.isArray(m.rec) ? m.rec : null;
  if (rec) {
    try { localStorage.setItem(WB_RECORD_KEY, JSON.stringify(rec)); } catch {}
    document.dispatchEvent(new Event('cc:wbrecord'));
  }
  for (const w of wbRecWait.splice(0)) { clearTimeout(w.timer); w.done(rec); }
};
// A GUEST ACCOUNT'S WAY ACROSS A SIGN-OUT (spec 7.4 step 4). wbCarryAsk() sends
// `carry` and waits at most 1.5 s for the key; the key is kept ten minutes
// (it must survive the sign-in redirect, which reloads the page) and helloFor()
// puts it on the next verified hello of a LINKED account, once. An expired key
// is deleted unsent, a guest's own hello never carries it (the server would
// refuse it, and the key is still wanted by the account it was made for), and
// an unreadable token carries nothing. The server decides whether the key
// works; this only carries it.
const wbCarryWait = [];
function wbCarryAsk() {
  return new Promise((done) => {
    if (!(S.ws && S.ws.readyState === 1)) { done(false); return; }
    const w = { done, timer: 0 };
    w.timer = setTimeout(() => {
      const i = wbCarryWait.indexOf(w);
      if (i >= 0) wbCarryWait.splice(i, 1);
      done(false);
    }, WB_CARRY_WAIT_MS);
    wbCarryWait.push(w);
    sendMsg({ type: 'wb', op: 'carry' });
  });
}
wbReplyTo.carry = (m) => {
  const key = m && typeof m.key === 'string' && m.key && m.key.length <= WB_CARRY_MAX_LEN ? m.key : null;
  if (key) { try { localStorage.setItem(WB_CARRY_KEY, JSON.stringify({ key, until: Date.now() + WB_CARRY_TTL_MS })); } catch {} }
  for (const w of wbCarryWait.splice(0)) { clearTimeout(w.timer); w.done(!!key); }
};
function tokenIsGuest(token) {
  // The access token is a JWT whose payload says whether the account is a
  // guest's (is_anonymous). null = cannot tell.
  try {
    const p = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const j = JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4)));
    return typeof j === 'object' && j ? j.is_anonymous === true : null;
  } catch { return null; }
}
function helloFor(token) {
  const hello = { type: 'hello', token };
  let c = null;
  try { c = JSON.parse(localStorage.getItem(WB_CARRY_KEY)); } catch {}
  if (!c || typeof c !== 'object') return hello;
  const drop = () => { try { localStorage.removeItem(WB_CARRY_KEY); } catch {} };
  if (typeof c.key !== 'string' || !c.key || c.key.length > WB_CARRY_MAX_LEN || !(c.until > Date.now())) { drop(); return hello; }
  if (tokenIsGuest(token) !== false) return hello;
  drop();
  hello.wbCarry = c.key;
  return hello;
}

function handle(m) {
  // NO 'Nudges on' FOR A WORLD BOSS TURN ON (final review C-2). A pushOk that
  // comes while the World Boss path waits for its wbPushOk, with no Nudges
  // opt-in of this page's waiting, is not the player turning nudges on, so
  // its consent line is not shown. The switch still follows what the server
  // took. (This build's World Boss pushSub names only its own kind, so the
  // engine answers it wbPushOk alone; this keeps that true whatever answers.)
  if (m.type === 'pushOk' && wbAsking && !nudgesAsking) { pushOkSeen(); return; }
  switch (m.type) {
    case 'wb': wbFrame(m); break;
    case 'created': S.code = m.code; $('lobbyCode').textContent = m.code; showLobby('host'); break;
    case 'lobby':
      renderLobby(m);
      // Play solo is one tap for every mode: Boss/Aliens/Golf send startMatch
      // the moment the local room exists (the engine accepts one commander for
      // them); a free-for-all's 'ai' frame needs nothing. created -> lobby ->
      // startMatch -> start are all delivered from queued microtasks, so the
      // solo lobby is written to the DOM but never painted.
      if (S.local && soloAutoStart) { soloAutoStart = false; sendMsg({ type: 'startMatch' }); }
      // A Solo create's room: the host's own start, sent once the room exists.
      // Only a room this socket hosts with seats past its own -- a one-seat
      // golf room is already being started by the server, and a room somebody
      // else hosts is never ours to start.
      else if (soloRoom && m.you === m.host && m.max > 1) sendMsg({ type: 'startMatch' });
      break;
    case 'queued': showLobby('search'); break;
    case 'joinError':
      soloRoom = false;
      $('homeError').textContent = m.reason;
      // #homeError is inside the hidden legacy rack. A refusal (capacity) after
      // a queued create flushed would otherwise leave 'Reaching the server' up
      // for good: the grace timer exits early because the socket is connected.
      if (lobbyWait) { showToast(m.reason); $('cancelBtn').onclick(); }
      break;
    // ISSUE-031: the server used to refuse a rematch in silence, leaving a dead
    // button. Say why, and drop the button so the player is pointed at the only
    // thing that WILL work.
    case 'rematchDenied':
      showToast(m.reason || 'That rematch is no longer available');
      { const rb = $('rematchBtn'); if (rb) rb.style.display = 'none'; }
      break;
    case 'start': soloRoom = false; applySnapshot(m); saveResume(m.code, m.token); break;
    case 'hole':
      applySnapshot(m); saveResume(m.code, m.token);
      // The between-holes banner carries the finished hole's card AND the
      // next hole's number/par — it replaces the old next-hole toast.
      if (m.golf) showHoleScore(m.golf);
      break;
    case 'restore':
      applySnapshot(m); saveResume(m.code, m.token);
      showToast('Reconnected — battle on!');
      // The held seat won: a notification tap that waited on its resume is
      // dropped, as boot drops a link that loses to a held seat.
      pendingPushTap = '';
      break;
    // The server is going down for a deploy or restart. It arrives just before
    // the socket closes; onclose already schedules a reconnect, so all this
    // needs to do is replace the bare 'Reconnecting…' banner with the reason.
    // Match state lives in server memory, so a match in progress is genuinely
    // lost — resume will report that honestly a moment later.
    case 'serverRestart':
      showToast(S.playing ? 'Server is updating — reconnecting…' : 'Server is updating…');
      break;
    case 'resumeError':
      clearResume();
      // The room is gone (ended, or reclaimed after a very long absence).
      // Leaving the player staring at a frozen battlefield with dead buttons
      // was the worst outcome of all — go home cleanly, and SAY SO ON THE MENU
      // (matchGone): a toast that flashed for a second and a half over
      // "Reconnecting…" before the page reloaded read as being thrown out.
      if (S.playing) {
        // Home is a fresh page, as every exit from a match is; the notice
        // crosses the reload in a session flag (carryMatchGone). Without
        // session storage it cannot, so the old toast says it instead.
        if (carryMatchGone()) location.reload();
        else { showToast(MATCH_GONE); setTimeout(() => location.reload(), 1600); }
      } else {
        matchGone();
        // The seat a notification tap waited on is gone, so the tap goes now,
        // once, with the record already cleared (pendingPushTap).
        replayPushTap();
      }
      break;
    case 'oppConn': {
      // NEVER ABOUT THIS PLAYER (round 2 fix, 2026-10-08). The frame says
      // another seat dropped or came back. A server from before the fix also
      // sent it to the seat that had just resumed, which then read "<its own
      // name> reconnected" beside the restore's own "Reconnected"; a frame
      // about this player's own seat is news to nobody here.
      if (m.seat === S.you) break;
      const who = S.names[m.seat] || 'Opponent';
      showToast(m.connected ? `${who} reconnected` : `${who} lost connection — holding their seat…`);
      break;
    }
    case 'turn': onTurn(m); break;
    case 'face': if (m.seat !== S.you) S.facing[m.seat] = m.dir; break;
    case 'crate':
      S.crates.push({ ...m.crate, dropT: 0 });   // parachute in from the sky
      showToast('SUPPLY DROP INBOUND');
      break;
    case 'pickDone':
      S.picking = false;
      S.loadout = (m.loadouts && m.loadouts[S.you]) || S.loadout;
      if (m.ammoSeat === S.you && m.ammo) S.ammo = m.ammo;
      $('armouryModal').classList.add('hidden');
      S.selected = firstAvailableWeapon();
      buildWeaponStrip(); updateDock();
      showToast('LOADOUTS LOCKED — BATTLE ON');
      break;
    case 'pushOk': showToast('Nudges on: your turn, and squad invites from friends.'); pushOkSeen(); break;
    case 'wbPushOk': if (wbPushOk()) showToast('World Boss alerts on: 5 minutes before each World Boss, and when one turns MEGA.', true); break;
    case 'pushPrefs': pushPrefsAnswer(m); break;
    case 'crateTaken': deferHp(() => applyCrateTaken(m)); break;
    case 'crates':      // post-shot re-settle: survivors follow the new ground
      deferHp(() => {
        for (const cu of m.crates) {
          const c = S.crates.find(k => k.id === cu.id);
          if (c) { c.x = cu.x; c.y = cu.y; }
        }
      });
      break;
    case 'respawn':
      deferHp(() => {
        if (S.tanks[m.seat]) { S.tanks[m.seat].x = m.x; S.tanks[m.seat].y = m.y; }
        if (m.hp) S.hp = m.hp.slice();
        if (m.hpMax) S.hpMax = m.hpMax.slice();
        if (m.alive) S.alive = m.alive.slice();
        S.horde = { kills: m.kills, target: m.target, wave: m.wave };
        S.floaters.push({ x: m.x, y: m.y - 500, text: `WAVE ${m.wave} INBOUND`, age: 0, life: 1.9, color: '#b6ff5a' });
        updateHud();
      });
      break;
    case 'wave':
      deferHp(() => {
        S.horde = { kills: m.kills, target: m.target, wave: m.wave };
        showToast(`${m.kills}/${m.target} DOWN`);
        updateDock();
      });
      break;
    case 'forfeit':
      deferHp(() => {
        if (m.hp) S.hp = m.hp.map((h, i) => Math.min(S.hp[i] ?? h, h));
        if (m.alive) S.alive = m.alive.slice();
        updateHud();
      });
      showToast(S.mode === 'golf'
        ? `${S.names[m.seat] || 'A player'} left — out for the rest of the round`
        : `${S.names[m.seat] || 'A player'} left — tank scuttled`);
      break;
    case 'aim':
      if (m.seat !== S.you) { S.aim[m.seat] = { angle: clampAimC(m.angle), power: Number(m.power) || 60 }; }
      // The WARLORD telegraphs: from its aim to its shot it visibly charges.
      if (m.seat === S.boss && m.weapon) S.bossCharge = { weapon: m.weapon, t0: performance.now() };
      break;
    case 'move': {
      // Your own drive echoes back instantly; anyone ELSE's movement holds
      // behind the replay gate — an NPC must never scoot around the field
      // while your shell is still in the air on this screen.
      if (m.seat === S.you) applyMove(m); else deferHp(() => applyMove(m));
      break;
    }
    case 'shot': if (m.by === S.boss) S.bossCharge = null; enqueueShot(m); break;
    case 'dot': applyDot(m); break;
    case 'gameover':
      clearResume();
      if (S.anim || S.queue.length) S.pendingOver = m;
      else onGameOver(m);
      break;
    case 'opponentLeft':
      clearKillcam();
      // The engine notifies EVERYONE on teardown — the leaver included. The
      // leaver (cancelBtn nulls S.code before this lands) needs neither the
      // dialog nor a resume wipe: cc_resume may describe a DIFFERENT match
      // whose seat a server still holds. A lobby member losing their host
      // keeps their record too — it can only describe an older abandoned
      // match, which this lobby's death says nothing about. Only a mid-match
      // victim's record describes THIS room; clear exactly that one.
      if (S.playing) clearResume();
      if (S.playing || S.code) { S.playing = false; showOverlay('Opponent left', null, 'draw', true); noteLastView(true); }
      break;
    // SOCIAL (design 4.2). One arm for every social type: socialReply() owns the
    // id matching and the snapshot, so nothing social reaches the engine's state
    // and a type this build does not use yet simply finds no waiter. 'social' is
    // the shared gate's refusal (`{type:'social', error:'sign_in'}`), not a type
    // the client ever sends — and it is the one answer to a callsign frame that
    // does not carry type 'callsign', so it has to be routed here by name.
    case 'friends': case 'friend': case 'block': case 'callsign': case 'report':
    case 'squad': case 'code': case 'name':
    case 'presence': case 'social':
      socialReply(m);
      // A squad's match has other people in it, for the World Boss (task C18;
      // spec 9.6): its start comes right after the engine's own. After the
      // reply, so the case labels still end in socialReply (test/squad.mjs's
      // mirror reads them there).
      if (m.type === 'squad' && m.op === 'start' && !m.error) S.wbPeople = true;
      break;
  }
}

// ---------------------------------------------------------------------------
// Home / lobby
// ---------------------------------------------------------------------------
// Callsigns. Nobody wants to fill in a form before they can play, so the first
// launch hands out an artillery/canyon-flavoured name -- ONCE, and it is kept
// (owner, 2026-10-07: "the player ID names need to be permanent, disable the
// ability to cycle through new names"). There is no Roll any more. A player
// who wants another name sets one in the callsign editor (bay.js), within the
// guidelines, once a day: a signed-in account through the server's chosen
// callsign (sendCallsign), a guest on this device (sendGuestName).
// The NOUN is drawn first and only adjectives that still fit are eligible, so a
// roll can never exceed the input's maxlength and be silently truncated.
// 37 × 41 words → 1454 valid pairs, all 9–14 chars.
// MIRRORED: game-core.js owns the authoritative copy of CALL_ADJ/CALL_NOUN and
// the server accepts ONLY pairs from it. This file is a classic script and
// cannot import that module, so the lists are duplicated — test/house-rules.mjs
// FAILS if they drift. Adding a word here alone means the server silently
// renames anyone who rolls it.
const NAME_MAX = 14;                       // ROLLED names: the word lists are built around it
// CHOSEN callsigns (design 4.5). MIRRORED: server/callsign.js owns CALLSIGN_MAX
// and is the only validator — this copy exists so the Bay's field can carry the
// right maxlength, and #nameInput in index.html carries it too. The client never
// decides whether a callsign is acceptable; it only refuses to hand the server a
// string the field could not hold.
//
// #nameInput's maxlength is therefore 16, NOT NAME_MAX: it holds whichever kind
// of name the player currently has. game-core.js:22 still says "must match
// #nameInput maxlength" beside its own NAME_MAX — that comment predates chosen
// callsigns and is stale; the number is right, the reason is not.
const CALLSIGN_MAX = 16;
const CALL_ADJ = [
  'Iron', 'Steel', 'Brass', 'Copper', 'Cobalt', 'Rusty', 'Dusty', 'Ashen',
  'Flint', 'Basalt', 'Granite', 'Jagged', 'Hollow', 'Crimson', 'Amber',
  'Ember', 'Molten', 'Cinder', 'Gravel', 'Scorched', 'Reckless', 'Steady',
  'Silent', 'Sudden', 'Rapid', 'Blunt', 'Grim', 'Bold', 'Lucky', 'Rogue',
  'Feral', 'Salty', 'Storm', 'Frost', 'Dry', 'Mad', 'Sly',
];
const CALL_NOUN = [
  'Ridge', 'Mesa', 'Gulch', 'Butte', 'Bluff', 'Canyon', 'Crag', 'Spire',
  'Arroyo', 'Rim', 'Wash', 'Anvil', 'Cannon', 'Mortar', 'Howitzer', 'Gunner',
  'Shell', 'Salvo', 'Volley', 'Barrage', 'Fuse', 'Powder', 'Tracer', 'Turret',
  'Breech', 'Recoil', 'Piston', 'Hammer', 'Ranger', 'Rider', 'Scout',
  'Marshal', 'Coyote', 'Buzzard', 'Falcon', 'Hawk', 'Raven', 'Viper',
  'Bronco', 'Mule', 'Bandit',
];
function rollCallsign(prev) {
  for (let i = 0; i < 24; i++) {
    const n = CALL_NOUN[(Math.random() * CALL_NOUN.length) | 0];
    const fit = CALL_ADJ.filter(a => a.length + 1 + n.length <= NAME_MAX);
    if (!fit.length) continue;
    const name = fit[(Math.random() * fit.length) | 0] + ' ' + n;
    if (name !== prev) return name;        // a re-roll always visibly changes
  }
  return 'Iron Ridge';
}
// THE NAME ON SHOW, wherever it came from: this device's own (below), or a
// signed-in account's chosen callsign adopted from the server. It sends no
// frame of any kind -- a current client never gives a key back, because there
// is no Roll to give it back for.
function setLocalName(name) {
  $('nameInput').value = name;
  try { localStorage.setItem('pt_name', name); } catch {}
  cloudQueue();          // the profile row carries the callsign too
}
// THE DEVICE'S OWN NAME, kept apart from the one on show. A signed-in account's
// chosen callsign is ADOPTED as this device's name and handed back when the
// account goes; what the device goes back to then is this -- the default it was
// given once at its first launch, or the name a guest set on it -- and never a
// fresh roll, because a name is permanent. pt_name alone could not say which
// of the two it was holding.
const OWN_NAME_KEY = 'cc_name_own';
function ownName() { try { return localStorage.getItem(OWN_NAME_KEY) || ''; } catch { return ''; } }
function setOwnName(name) {
  try { localStorage.setItem(OWN_NAME_KEY, name); } catch {}
  setLocalName(name);
}
// A pair from the two lists above, exactly as rollCallsign spells one. bay.js
// asks it so the editor opens on a name the player CHOSE and never on the
// default nobody picked (pre-filling that would invite spending the day's one
// change to freeze it), and boot() asks it to know a pre-build-8 device's own
// name when it sees one.
function rolledPair(name) {
  const p = String(name == null ? '' : name).split(' ');
  return p.length === 2 && CALL_ADJ.includes(p[0]) && CALL_NOUN.includes(p[1]);
}
// ONE CHANGE A DAY (owner, 2026-10-07: "player can change their name once a
// day"). How long before THIS device's guest may change their name, in ms, 0
// when they may now. A GUEST's day is this device's (NAME_AT_KEY, stamped by
// sendGuestName), so the device holds the editor's Save until it is out. A
// signed-in account's day is the SERVER's (callsign_set_at): this answers 0 for
// one, its Save always asks, and a too_soon refusal says how long is left
// (sendCallsign). NAME_DAY_MS and NAME_AT_KEY are declared with csHeld.
function nameWait() {
  if (socialSignedIn()) return 0;
  let at = NaN;
  try { at = Number(localStorage.getItem(NAME_AT_KEY)); } catch {}
  if (!Number.isFinite(at) || at <= 0) return 0;
  const left = at + NAME_DAY_MS - Date.now();
  // A stamp from the FUTURE -- the device clock was set back -- opens the gate
  // rather than holding it shut for longer than a day. Failing OPEN, for the
  // server's own reason: a bad timestamp must never lock a player out of their
  // own name.
  return left > 0 && left <= NAME_DAY_MS ? left : 0;
}
function savedName() { return localStorage.getItem('pt_name') || ''; }
function myName() {
  const n = ($('nameInput').value || '').trim() || savedName() || rollCallsign(null);
  localStorage.setItem('pt_name', n);
  return n;
}

// ---- Armoury -----------------------------------------------------------------
// Duel and free-for-all run on a 5-weapon loadout: pick five from the pool,
// two rounds each; the nuke is issued regardless and the railgun stays
// supply-drop-only. The pick lives in localStorage and rides along on every
// create / join / quick / vs-CPU intent — so it applies even to instant
// matches that never sit in a lobby.
// The weapon draft happens AT MATCH START, not on the dashboard: when the
// snapshot arrives with `pick`, this screen opens over the battlefield and the
// first turn only begins once everyone has locked five (or seven) in.
const ARM_POOL = ['mortar', 'volley', 'cluster', 'napalm', 'gas', 'airstrike', 'buster', 'wall', 'teleport', 'minigun'];
const ARM_DEFAULT = ['mortar', 'cluster', 'napalm', 'airstrike', 'volley'];
let armNeed = 5;
let armPicks = [];
function armPrefill() {
  try {
    const p = JSON.parse(localStorage.getItem('cc_loadout') || 'null');
    if (Array.isArray(p)) return p.filter(id => ARM_POOL.includes(id)).slice(0, armNeed);
  } catch {}
  return ARM_DEFAULT.slice(0, armNeed);
}
function openDraft(n) {
  armNeed = n;
  armPicks = armPrefill();
  document.querySelector('#armouryModal .arm-sub').innerHTML =
    `Pick <b>${armNeed}</b> weapons for this battle — <b>2 rounds</b> each, <b>4</b> for the Heavy Mortar. ` +
    'The <b>Cannon</b> (unlimited) and the <b>Tactical Nuke</b> are standard issue; the <b>Railgun</b> only drops in supply crates.';
  buildArmoury();
  $('armouryModal').classList.remove('hidden');
}
function buildArmoury() {
  const grid = $('armouryGrid'); grid.innerHTML = '';
  for (const id of ARM_POOL) {
    const w = HELP_WEAPONS.find(h => h.id === id) || { name: id, desc: '' };
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.dataset.wid = id;
    cell.innerHTML = `${ICONS[id] || ''}<span>${w.name}<i>${w.desc}</i></span>`;
    cell.onclick = () => {
      const at = armPicks.indexOf(id);
      if (at >= 0) armPicks.splice(at, 1);
      else if (armPicks.length < armNeed) armPicks.push(id);
      paintArmoury();
    };
    grid.appendChild(cell);
  }
  paintArmoury();
}
function paintArmoury() {
  const full = armPicks.length === armNeed;
  for (const cell of $('armouryGrid').children) {
    const picked = armPicks.includes(cell.dataset.wid);
    cell.className = 'arm-cell' + (picked ? ' picked' : full ? ' dim' : '');
  }
  // The slot row IS the instruction (Jordan, 8.22): one box per pick, filling
  // left to right — an empty numbered box reads as 'this still needs a weapon'.
  const slots = $('armSlots'); slots.innerHTML = '';
  for (let i = 0; i < armNeed; i++) {
    const id = armPicks[i];
    const s = document.createElement('span');
    s.className = 'arm-slot' + (id ? ' filled' : '');
    s.innerHTML = id ? (ICONS[id] || '') : `<i>${i + 1}</i>`;
    slots.appendChild(s);
  }
  const st = $('armouryStatus');
  st.textContent = full ? `${armNeed} of ${armNeed} picked — locked and loaded` : `${armPicks.length} of ${armNeed} picked`;
  st.classList.toggle('ready', full);
  const btn = $('armouryCloseBtn');
  btn.disabled = !full;
  const left = armNeed - armPicks.length;
  btn.textContent = full ? 'Save loadout' : `Pick ${left} more weapon${left === 1 ? '' : 's'}`;
}
$('armouryCloseBtn').onclick = () => {
  try { localStorage.setItem('cc_loadout', JSON.stringify(armPicks)); } catch {}
  sendMsg({ type: 'loadout', picks: armPicks.slice() });
  $('armouryModal').classList.add('hidden');
  showToast('Locked in — waiting for the others…');
};

// The armed mode, and the free-for-all's seats: the player plus ccMax - 1
// CPU commanders. There is no opponent choice to remember any more, and no
// golf seat count (owner, 2026-10-06): friend games are squads only, so a
// match this page creates is always for one player -- against the computer in
// Duel and Free-for-all, alone in the rest -- and a squad's room is sized to
// the squad by the server. Who to play with is Match setup's choice, made
// again on every visit (bay.js, setupWith).
let ccMode = 'duel', ccMax = 4;
(function initMode() {
  const mr = $('modeRow');
  mr.addEventListener('click', (e) => {
    const b = e.target.closest('.mode'); if (!b) return;
    ccMode = b.dataset.mode;
    for (const el of mr.querySelectorAll('.mode')) el.classList.toggle('active', el === b);
    // Only the options that matter for the chosen mode are visible.
    syncCreateRow();
  });
  syncCreateRow();
})();
$('countSel').onchange = () => { ccMax = +$('countSel').value; };
let ccTees = localStorage.getItem('cc_tees') || 'mens';
$('teeSel').value = ccTees;
$('teeSel').onchange = () => { ccTees = $('teeSel').value; try { localStorage.setItem('cc_tees', ccTees); } catch {} };
$('createBtn').onclick = () => {
  Audio.ensure(); $('homeError').textContent = '';
  // A vs-Computer game is an 'ai' frame: Duel exactly as it always was
  // (no mode, no max — key for key the frame every shipped client sends), and
  // since item A a Free-for-all too, carrying its mode and seat count. BOTH
  // launch paths reach this onclick: Match setup's Start Game and the legacy
  // button. There were three; the recent-match chip was removed with its
  // panel on 2026-09-30.
  if (ccMode === 'duel' || ccMode === 'ffa') {
    intent({ type: 'ai', difficulty: cpuDifficulty, name: myName(), skin: mySkin(),
      ...(ccMode === 'ffa' ? { mode: 'ffa', max: ccMax } : {}) });
    return;
  }
  // Boss Fight, Alien Invasion and golf alone: a room for ONE, asked for as
  // one seat. The server seats golf at exactly that and starts it; a raid is
  // always seated at two, so this client starts it once it exists (soloRoom).
  // Nobody is ever invited into it: friend rooms are gone (owner, 2026-10-06).
  soloRoom = true;
  intent({ type: 'create', name: myName(), skin: mySkin(), mode: ccMode, max: 1, tees: ccTees });
};

// Single-player vs CPU, with a difficulty selector.
let cpuDifficulty = localStorage.getItem('pt_diff') || 'medium';
$('diffSel').value = cpuDifficulty;
$('diffSel').onchange = () => { cpuDifficulty = $('diffSel').value; localStorage.setItem('pt_diff', cpuDifficulty); };
// The legacy rack's options, kept in step with what the create above sends:
// Duel and Free-for-all are always against the computer now.
function syncCreateRow() {
  const cpuMode = ccMode === 'duel' || ccMode === 'ffa';
  $('diffWrap').classList.toggle('hidden', !cpuMode);
  $('countWrap').classList.toggle('hidden', ccMode !== 'ffa');
  $('teeWrap').classList.toggle('hidden', ccMode !== 'golf');
  $('createBtn').textContent = cpuMode ? 'START VS COMPUTER' : 'START SOLO';
}

// Custom in-game dropdowns: a game-styled menu driving each hidden native
// <select>, so every existing `.value` read and `.onchange` handler is untouched.
function closeAllGsel() {
  for (const g of document.querySelectorAll('.gsel.open')) {
    g.classList.remove('open');
    const b = g.querySelector('.gsel-btn'); if (b) b.setAttribute('aria-expanded', 'false');
  }
  document.body.classList.remove('dd-open');
}
function buildGameSelect(sel) {
  const wrap = document.createElement('div');
  wrap.className = 'gsel';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'gsel-btn'; btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');   // a listbox trigger must say whether it is open
  btn.innerHTML = '<span class="gsel-cur"></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  const cur = btn.querySelector('.gsel-cur');
  const list = document.createElement('div'); list.className = 'gsel-list'; list.setAttribute('role', 'listbox');
  const paint = () => {
    const o = sel.options[sel.selectedIndex];
    cur.textContent = o ? o.textContent : '';
    for (const el of list.children) {
      const on = el.dataset.val === sel.value;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');   // role="option" without this is incomplete
    }
  };
  for (const o of sel.options) {
    const item = document.createElement('button');
    item.type = 'button'; item.className = 'gsel-opt'; item.dataset.val = o.value;
    item.textContent = o.textContent; item.setAttribute('role', 'option');
    item.tabIndex = -1;                          // roving: reached with arrows, not Tab
    item.onclick = () => {
      sel.value = o.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      paint(); closeAllGsel();
    };
    list.appendChild(item);
  }
  btn.onclick = (e) => {
    e.stopPropagation();
    const willOpen = !wrap.classList.contains('open');
    closeAllGsel();
    wrap.classList.toggle('open', willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    document.body.classList.toggle('dd-open', willOpen);
    // Opening with the keyboard has to land somewhere, or the list is unreachable.
    if (willOpen) (list.querySelector('.gsel-opt.sel') || list.firstElementChild)?.focus();
  };
  // Arrow keys walk the options, Escape closes and hands focus back to the
  // trigger. Without this the list was mouse-only: it had role="listbox" and
  // role="option" but none of the keyboard behaviour those roles promise.
  const shut = () => { closeAllGsel(); btn.focus(); };
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (wrap.classList.contains('open')) { e.preventDefault(); shut(); } return; }
    if (!wrap.classList.contains('open')) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); btn.click(); }
      return;
    }
    const opts = [...list.children];
    const at = opts.indexOf(document.activeElement);
    let to = -1;
    if (e.key === 'ArrowDown') to = Math.min(opts.length - 1, at + 1);
    else if (e.key === 'ArrowUp') to = Math.max(0, at - 1);
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = opts.length - 1;
    if (to >= 0) { e.preventDefault(); opts[to]?.focus(); }
  });
  sel.addEventListener('change', paint);
  sel.classList.add('gsel-native');
  wrap.appendChild(btn); wrap.appendChild(list);
  sel.parentNode.insertBefore(wrap, sel.nextSibling);
  paint();
}
function initGameSelects() {
  for (const sel of document.querySelectorAll('select.hs-select')) buildGameSelect(sel);
  document.addEventListener('click', (e) => { if (!e.target.closest('.gsel')) closeAllGsel(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAllGsel(); });
}
initGameSelects();

// Landscape is the ONLY supported orientation. There is no preference and no
// opt-out: body never gets .portrait-ok, so the CSS rotate prompt covers the
// game screen whenever a phone is held upright.
// Landscape is ABSOLUTE: in portrait the whole app renders rotated 90° (CSS
// shim in styles.css), so there is no rotate prompt any more — the game simply
// cannot be viewed in portrait.
$('joinBtn').onclick = () => {
  Audio.ensure();
  const code = ($('codeInput').value || '').toUpperCase().trim();
  if (code.length < 3) { $('homeError').textContent = 'Enter the 4-letter code.'; return; }
  $('homeError').textContent = '';
  intent({ type: 'join', code, name: myName(), skin: mySkin() });
};
$('codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase(); });
// Cancel also drops a queued create and its grace timer, so a later reconnect
// cannot flush a room the player walked away from. Online, pendingIntent is
// already null and no timer is armed: a no-op there.
$('cancelBtn').onclick = () => {
  sendMsg({ type: 'leave' }); sendMsg({ type: 'cancelQuick' });
  pendingIntent = null; clearTimeout(localFallback); localFallback = null;
  soloAutoStart = false; soloRoom = false; lobbyWait = null;
  S.code = null; S.quick = false; endLocal(); showScreen('home');
};

$('copyLinkBtn').onclick = async () => {
  const link = `${location.origin}/?room=${S.code}`;
  try { await navigator.clipboard.writeText(link); flashBtn($('copyLinkBtn'), 'Link copied!'); }
  catch { prompt('Copy this invite link:', link); }
};
$('copyCodeBtn').onclick = async () => {
  try { await navigator.clipboard.writeText(S.code); flashBtn($('copyCodeBtn'), 'Code copied!'); }
  catch { prompt('Game code:', S.code); }
};
function flashBtn(btn, txt) { const o = btn.textContent; btn.textContent = txt; setTimeout(() => (btn.textContent = o), 1300); }

function showScreen(name) {
  // The Launch Bay IS the menu: home and the lobby render inside #bay. bay.js
  // reads the same state the old menu wired (ccMode, mySkin, PROF, the rack) and
  // drives the same handlers, so every intent below is unchanged.
  if ((name === 'home' || name === 'lobby') && window.Bay) { window.Bay.show(name); name = 'bay'; }
  for (const s of ['game', 'bay']) $(s).classList.toggle('active', s === name);
  // body.in-game drives one pure-CSS behaviour: the rotate prompt is only ever
  // eligible on the game screen — the menu is fine in portrait.
  document.body.classList.toggle('in-game', name === 'game');
  // Every switch between the bay and a match, a match's start among them, is
  // a change of view, kept at once and with its time (noteLastView).
  noteLastView(true);
}
function showLobby(mode) {
  const searching = mode === 'search';
  const pending = mode === 'offline' || mode === 'connecting' || mode === 'unreachable';
  lobbyWait = pending ? mode : null;              // 'host' (a real room, local or online) and 'search' clear it
  $('lobbyHeading').textContent = searching ? 'Searching for an opponent…' : pending ? 'Waiting for a connection…' : 'Waiting for your opponent…';
  $('lobbyHint').textContent = searching ? "We'll drop you into a battle the moment someone else is looking too." : pending ? 'Nothing has been created yet.' : 'Send this link or code. The battle starts the moment they join.';
  const bare = searching || pending;
  $('lobbyCode').style.display = bare ? 'none' : '';
  $('copyLinkBtn').style.display = bare ? 'none' : '';
  $('copyCodeBtn').style.display = bare ? 'none' : '';
  if (bare) { $('roster').innerHTML = ''; $('startMatchBtn').classList.add('hidden'); }
  showScreen('lobby');
}

// FFA lobby: live roster + host-only "Start battle". A duel still auto-starts the
// moment the second player joins, so this mostly matters for free-for-all.
function renderLobby(m) {
  S.code = m.code; $('lobbyCode').textContent = m.code;
  const isHost = m.you === m.host;
  const filled = m.players.filter(Boolean).length;
  $('lobbyHeading').textContent =
    m.mode === 'ffa'  ? `Free-for-all — ${filled}/${m.max} commanders` :
    m.mode === 'boss' ? `Boss Fight — ${filled}/${m.max} vs WARLORD-7` :
    m.mode === 'golf' ? `Artillery Golf — ${filled}/${m.max} on the tee` :
    m.mode === 'aliens' ? `Alien Invasion — ${filled}/${m.max} defenders` :
    'Waiting for your opponent…';
  $('lobbyHint').textContent = m.mode === 'ffa'
    ? (isHost ? "Send the link. Start whenever you have enough players — you don't have to wait for a full lobby."
              : 'Waiting for the host to start the battle…')
    : 'Send this link or code. The battle starts the moment they join.';
  const r = $('roster'); r.innerHTML = '';
  for (let i = 0; i < m.max; i++) {
    const p = m.players[i];
    const el = document.createElement('div');
    el.className = 'rp' + (p ? '' : ' empty');
    el.style.setProperty('--seat', seatColor(i));
    if (p) {
      const tag = (i === m.host ? 'HOST' : '') + (i === m.you ? (i === m.host ? ' · YOU' : 'YOU') : '');
      el.innerHTML = '<span class="dot"></span><span class="rn"></span><span class="tag"></span>';
      el.querySelector('.rn').textContent = p.name;
      el.querySelector('.tag').textContent = tag;
    } else {
      el.innerHTML = '<span class="dot"></span><span>Open slot</span>';
    }
    r.appendChild(el);
  }
  const btn = $('startMatchBtn');
  const hostStarts = m.mode !== 'duel';
  const minSeats = (m.mode === 'ffa') ? 2 : 1;
  btn.classList.toggle('hidden', !(isHost && hostStarts));
  btn.disabled = filled < minSeats;
  btn.textContent = filled < minSeats ? `Start (need ${minSeats})`
    : m.mode === 'boss' ? `Engage the WARLORD (${filled})`
    : m.mode === 'golf' ? `Tee off (${filled})`
    : `Start battle (${filled})`;
  // An offline lobby has nobody to invite: its code means nothing outside this
  // page, so showing it (or the copy buttons) would be a lie. Setting display
  // BOTH ways also heals a pre-existing asymmetry — showLobby('search') hides
  // these three and nothing ever un-hid them on this path.
  const solo = !!S.local;
  if (solo) {
    // The heading above is already mode-aware; this rack is hidden, but it
    // must never say 'Artillery Golf' over a Boss room again.
    $('lobbyHeading').textContent += ' — solo, on this device';
    $('lobbyHint').textContent = 'Nobody can join this room.';
  }
  $('lobbyCode').style.display = solo ? 'none' : '';
  $('copyLinkBtn').style.display = solo ? 'none' : '';
  $('copyCodeBtn').style.display = solo ? 'none' : '';
  showScreen('lobby');
}
$('startMatchBtn').onclick = () => { Audio.ensure(); sendMsg({ type: 'startMatch' }); };

// A NAME THE SERVER COULD NOT USE, SAID PLAINLY (owner, 2026-10-10: the
// player is told and sees what they are called). The room engine replaces a
// name it cannot show (the guidelines, a name an account has since taken, a
// check that could not run) with a default, and marks that seat's own match
// frames `renamed`. Said once a match, on the first frame that carries it,
// with the name the match shows, which is also on the player's own card
// ("... (you)"). A lobby says nothing: none is painted any more (every room
// this page asks for starts at once, and a squad's room starts as it fills),
// and the match a moment later says it.
// The device's own name is left as it is: why the server refused it is the
// server's to say, and a refusal that was only a moment's (the check not yet
// able to run) is gone by the next match.
let renamedTold = '';
function tellRenamed(renamed, code, name) {
  if (renamed !== true || code === renamedTold) return;
  renamedTold = code;
  showToast(`Your name could not be used, so you are ${name} in this match.`, true);
}

// ---------------------------------------------------------------------------
// Game setup (also used to restore a resumed match)
// ---------------------------------------------------------------------------
function applySnapshot(m) {
  // WARM restore = this same session was already in this battle and is just
  // resyncing after a background/return. 'Resumes exactly as you left it'
  // means exactly that: your dialled aim, chosen weapon, camera zoom/pan and
  // dock state all survive the resync. A COLD path (fresh boot, new match,
  // next golf hole) still resets everything.
  const warm = S.playing && m.type === 'restore';
  const keep = warm ? {
    aim: S.aim && S.aim[S.you] ? { ...S.aim[S.you] } : null,
    selected: S.selected,
    zoom: S.userZoom, panX: S.panX, panY: S.panY,
    // The REQUESTED dock state, not the class: 'collapsed' lands only at the
    // end of a slide, and a restore can arrive during one. A tap on the
    // CONTROLS tab that focuses the window is enough, because focus asks the
    // server for a sync (resyncOnReturn), and reading the class then put the
    // dock straight back the way it was before the player's tap.
    dockShut: dockShutReq,
  } : null;
  S.world = m.world || S.world;
  S.lavaY = m.lavaY ?? (S.world.h - 300);
  S.you = m.you; S.names = m.names; S.weapons = m.weapons;
  tellRenamed(m.renamed, m.code, m.names && m.names[m.you]);
  // THE SEAT HANDLES, positional — index IS the seat, parallel to names and
  // skins (task 6b, F2/F6). null at an index means that seat has no account, so
  // there is no report row to file against it and its card carries no menu. The
  // key is absent entirely when no seat has one, which is every offline match,
  // so the fallback is the empty list rather than the previous match's.
  S.handles = Array.isArray(m.handles) ? m.handles : [];
  S.n = m.n || (m.names ? m.names.length : 2);
  S.mode = m.mode || 'duel';
  S.skins = m.skins || S.skins;
  S.facing = (m.facing || []).slice();
  while (S.facing.length < S.n) S.facing.push(S.facing.length < S.n / 2 ? 1 : -1);
  S.alive = (m.alive || new Array(S.n).fill(true)).slice();
  S.weaponById = Object.fromEntries(m.weapons.map(w => [w.id, w]));
  S.terrain = m.terrain.slice();
  S.trees = (m.trees || []).map(t => ({ ...t }));
  S.hazards = m.hazards || [];
  S.scorch = m.scorch || [];
  S.biome = m.biome || 'alpine';
  setBiomeTheme(S.biome);
  S.boss = (m.boss != null) ? m.boss : -1;
  S.scales = (m.scales || []).slice();
  S.kinds = (m.kinds || []).slice();
  S.loadout = (m.loadouts && m.loadouts[m.you]) || null;
  S.picking = !!m.pick;
  if (m.pick && !S.loadout) {
    // The rack is drafted in the bay before the doors open, so a full saved
    // loadout is submitted straight away instead of raising the draft modal.
    let pre = null;
    try {
      const p = JSON.parse(localStorage.getItem('cc_loadout') || 'null');
      if (Array.isArray(p)) pre = p.filter((id) => ARM_POOL.includes(id)).slice(0, m.pick.n);
    } catch {}
    if (pre && pre.length === m.pick.n) {
      armNeed = m.pick.n; armPicks = pre;
      sendMsg({ type: 'loadout', picks: pre.slice() });
      showToast('Rack loaded — waiting for the others…');
    } else setTimeout(() => openDraft(m.pick.n), 60);
  }
  else $('armouryModal').classList.add('hidden');
  if (S.loadout && !S.loadout.includes(S.selected) && S.selected !== 'railgun') S.selected = null;
  S.horde = m.horde || null;
  S.golf = m.golf || null;
  document.body.classList.toggle('golf', S.mode === 'golf');
  if (S.mode === 'golf' && !(S.weapons || []).some((w) => w.id === S.selected)) S.selected = 'golfball';
  S.ruins = m.ruins || [];
  S.props = m.props || [];
  S.crates = (m.crates || []).map(c => ({ ...c, dropT: 1 }));   // already landed on resume
  S.shield = (m.shield || []).slice();
  S.tanks = m.tanks.map(t => ({ x: t.x, y: t.y }));
  S.hp = (m.hp || new Array(S.n).fill(150)).slice(); S.maxHp = m.maxHp || 150;
  S.hpMax = (m.hpMax || new Array(S.n).fill(S.maxHp)).slice();
  S.ammo = m.ammo; S.moveBudget = m.moveBudget;
  if (Array.isArray(m.aimRange) && m.aimRange.length === 2) { S.aimMin = m.aimRange[0]; S.aimMax = m.aimRange[1]; }
  S.turn = m.turn; S.fuel = m.fuel ?? m.moveBudget;
  S.code = m.code || S.code;
  S.aim = Array.from({ length: S.n }, () => ({ angle: 45, power: 60 }));
  S.recoil = new Array(S.n).fill(0);
  S.lean = new Array(S.n).fill(0); S.leanV = new Array(S.n).fill(0);
  S.leanTarget = new Array(S.n).fill(0); S.moveAt = new Array(S.n).fill(0);
  // Golf pins the default to the Iron: the strip is bag-ordered with the
  // Driver first (8.22), and a driver default off every tee is exactly the
  // overshoot problem Jordan reported. Warm-restore keep{} still wins below.
  S.selected = S.mode === 'golf' ? 'golfball' : firstAvailableWeapon();
  S.playing = true; S.quick = false; S.anim = null; S.queue = []; S.pendingOver = null; S.warp = null;
  // A terrain-collapse animation from the PREVIOUS field must never survive a
  // snapshot: its column indices/heights belong to the old terrain (a golf
  // hole can even change the world's width), and killing S.anim above means
  // applyResolve will never release its pending columns.
  S.terrainAnim = null;
  clearKillcam();
  // A shot follow belongs to the field it started on, and a snapshot replaces
  // that field (a resync, the next golf hole): the follow ends in this same
  // call, so no old camera bleeds into the new field.
  S.follow = null; S.followTo = null;
  S.deferred = [];                     // start/restore hp+alive win outright — discard held work
  S.particles = []; S.floaters = []; S.rings = []; S.quakes = []; S.muzzle = []; S.flash = 0; S.shake = 0;
  S.bossCharge = null;
  S.plane = null;
  S.mush = null;                       // a nuke cloud must never survive into the next match
  S.chainQueue = [];
  S.recoil = [0, 0];
  S.charging = false; S.pullPointer = null; S.pullAnchor = null; S.userZoom = START_ZOOM; S.panY = 0; S.panX = 0;
  S.shotSent = false;               // fresh match / hole / resync: shot re-armed
  if (keep) {
    // Same-session resync: put back what the player had in hand. The weapon
    // only returns if the restored ammo still allows it (99 = unlimited).
    if (keep.aim) S.aim[S.you] = keep.aim;
    if (keep.selected && (S.ammo[keep.selected] ?? 0) > 0 &&
        (S.weapons || []).some(w => w.id === keep.selected)) S.selected = keep.selected;
    S.userZoom = clampUserZoom(keep.zoom); S.panX = keep.panX; S.panY = keep.panY;
  }
  computeMinY();
  $('overlay').classList.add('hidden');
  showScreen('game');
  resize();
  snapCamera();
  buildWeaponStrip();
  buildScoreboard();
  updateHud(); updateAimUI(); updateFuel(); updateDock();
  closeStageMenus();      // camera + meta always start collapsed
  $('holeScore').classList.remove('show');   // a stale hole card never survives a snapshot
  $('obBanner').classList.remove('show');    // nor a stale out-of-bounds banner (a new hole's card takes its slot)
  if (keep) setDockCollapsed(keep.dockShut, false);   // resync: dock stays as you left it
  else if (m.type === 'hole') {
    // Next golf hole: not a new game — leave the dock as the player has it.
  } else startDockAsLeft();   // new battle, new golf round or cold resume: the player's own up or down
}

// The server hands the turn over on ITS clock — usually while this client is
// still replaying the shot (or watching the golf ball roll out). The entire
// visible handover (banner, dock, FIRE button) waits behind the same gate as
// HP, so a turn never ends on screen before the shell lands / the ball rests.
function onTurn(m) { deferHp(() => applyTurn(m)); }

function applyTurn(m) {
  S.turn = m.turn; S.fuel = m.fuel;
  S.shotSent = false;               // a new turn re-arms the one allowed shot
  if (m.ammoSeat === S.you && m.ammo) {
    // The emergency shell: if we were completely dry and the server just slid
    // one cannon round across the table, say so — otherwise it reads as a bug.
    const wasDry = S.loadout && Object.values(S.ammo || {}).every(v => !v);
    S.ammo = m.ammo;
    if (wasDry && m.turn === S.you && (m.ammo.cannon || 0) > 0) showToast('RESERVE SHELL LOADED');
  }
  // 'turn' arrives ~300ms after the server resolved the shot, long before the
  // client finishes replaying the flight. In FFA these flags carry the kill —
  // applied here they grey the scoreboard card AND delete the tank from the
  // canvas (the draw loop skips S.alive[i] === false) while the shell is still
  // in the air. Elimination belongs to the blast; hold it behind the same gate.
  if (m.alive) deferHp(() => { S.alive = m.alive.slice(); updateHud(); });
  if (m.turn === S.you && (!S.selected || (S.ammo[S.selected] ?? 99) <= 0)) S.selected = firstAvailableWeapon();
  // GOLF: reaching the green hands you the putter (Jordan, 8.22). 2200 is the
  // flat table around the cup — the same span the lawn stripes paint.
  if (S.mode === 'golf' && m.turn === S.you && S.golf && S.golf.cup && !golfHoledMe()
      && S.tanks[S.you] && Math.abs(S.tanks[S.you].x - S.golf.cup.x) <= 2200) {
    S.selected = 'putter';
  }
  updateFuel(); updateDock(); buildWeaponStrip();
  if (m.turn === S.you) coachMaybeStart();   // combat: after the draft. Golf: straight away.
}

function applyMove(m) {
  const prev = S.tanks[m.seat] ? S.tanks[m.seat].x : m.x;
  S.tanks[m.seat] = { x: m.x, y: m.y };
  // Lean into the direction of travel; stopping springs it back with a rock.
  const d = Math.sign(m.x - prev);
  if (d) { S.leanTarget[m.seat] = d * 0.11; S.moveAt[m.seat] = performance.now(); }
  if (m.seat === S.you) { S.fuel = m.fuel; updateFuel(); }
}

function firstAvailableWeapon() {
  for (const w of S.weapons) {
    // mirror the dock: anything you hold ammo for is selectable
    if (S.loadout && w.id !== 'cannon' && w.id !== 'nuke' && w.id !== 'railgun' &&
        !S.loadout.includes(w.id) && (S.ammo[w.id] ?? 0) <= 0) continue;
    if ((S.ammo[w.id] ?? w.ammo) > 0) return w.id;
  }
  return 'cannon';
}

// ---------------------------------------------------------------------------
// HUD (health bars — destroy the enemy tank to win)
// ---------------------------------------------------------------------------
function hpColor(pct) { return pct > 0.6 ? '#3ce88f' : pct > 0.3 ? '#ffd23f' : '#ff5a52'; }
// Build one scoreboard card per seat. Called on every snapshot, since n can change
// between matches (duel -> FFA rematch).
function buildScoreboard() {
  const row = $('scoreRow');
  row.className = 'score-row n' + S.n;
  row.style.setProperty('--n', S.n);
  row.innerHTML = '';
  for (let i = 0; i < S.n; i++) {
    const el = document.createElement('div');
    el.className = 'pscore';
    el.id = 'p' + i;
    el.style.setProperty('--seat', seatColor(i));
    el.innerHTML =
      '<div class="pname"><span class="pnm"></span></div>' +
      '<div class="pval"><span class="score">100</span><span class="shots">HP</span></div>' +
      '<div class="hpbar"><i></i></div>';
    el.querySelector('.pnm').textContent =
      (S.names[i] || `Player ${i + 1}`) + (i === S.you ? ' (you)' : '');
    // REPORT AND BLOCK ON THE CARD THAT CARRIES THE NAME FOR THE WHOLE MATCH.
    // The lobby is where a stranger's name is first read; this is where it is
    // read for the next twenty minutes. The target is the seat HANDLE the
    // snapshot carries — opaque, per room, meaningless outside it and never an
    // account id (BINDING resolution 24) — and bay.js's one player menu opens
    // from it. Built with the DOM rather than markup so a name can never be
    // anything but text, and only where there IS a handle: a bot and a player
    // with no account both hold null, and a control that can only fail teaches
    // players the feature is broken.
    const seatHandle = (S.handles || [])[i];
    if (seatHandle && i !== S.you) {
      const mb = document.createElement('button');
      mb.className = 'pmb';
      mb.dataset.pmenu = seatHandle;
      mb.dataset.pmkind = 'handle';
      mb.dataset.pmname = S.names[i] || '';
      mb.setAttribute('aria-label', `More for ${S.names[i] || 'this player'}`);
      mb.innerHTML = UI_IC.more;
      const nameEl = el.querySelector('.pname');
      // .rep hands the name row the button's width back on a phone, where the
      // name is capped — see styles.css. Only the cards that carry one.
      nameEl.classList.add('rep');
      nameEl.appendChild(mb);
    }
    if (i === S.boss) el.classList.add('bossrow');
    row.appendChild(el);
  }
}

// A raid boss deserves a raid-boss bar: full-width, segmented, under the cards.
function updateBossBar() {
  let bar = $('bossbar');
  if (S.boss < 0 || !S.playing && !bar) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'bossbar';
    bar.innerHTML = '<span class="bb-name"></span><div class="bb-track"><i></i></div><span class="bb-num"></span>';
    $('hud-top').appendChild(bar);
  }
  const hp = Math.max(0, Math.round(S.hp[S.boss] ?? 0));
  const cap = (S.hpMax && S.hpMax[S.boss]) || 400;
  const nameEl = bar.querySelector('.bb-name');
  nameEl.innerHTML = UI_IC.crown + ' ';
  nameEl.append(S.names[S.boss] || 'BOSS');
  bar.querySelector('.bb-num').textContent = `${hp} / ${cap}`;
  bar.querySelector('.bb-track i').style.width = `${Math.max(0, Math.min(100, (hp / cap) * 100))}%`;
  bar.classList.toggle('dead', S.alive[S.boss] === false);
}

function updateHud() {
  updateBossBar();
  for (let i = 0; i < S.n; i++) {
    const el = $('p' + i); if (!el) continue;
    const hp = Math.max(0, Math.round(S.hp[i] ?? 0));
    const dead = S.alive[i] === false || hp <= 0;
    el.classList.toggle('dead', dead);
    el.classList.toggle('acting', !!S.playing && S.turn === i && !dead);
    if (S.golf) {                          // golf cards show STROKES, not health
      const done = S.golf.done && S.golf.done[i];
      const out = S.alive[i] === false;      // scuttled by a forfeit: out for the rest of the round
      el.querySelector('.score').textContent = `${(S.golf.strokes && S.golf.strokes[i]) || 0}`;
      el.querySelector('.shots').textContent = out ? 'OUT' : done ? 'IN' : `STR · tot ${(S.golf.totals && S.golf.totals[i]) || 0}`;
      el.querySelector('.hpbar').style.display = 'none';
      el.classList.toggle('acting', !!S.playing && S.turn === i && !out);
      el.classList.toggle('dead', out);
      continue;
    }
    el.querySelector('.hpbar').style.display = '';
    // A destroyed seat's score is the drawn skull, never a character: the
    // glyph that stood here was an emoji, which this UI does not use. The
    // span names it for a screen reader, since the drawing itself is hidden
    // from one.
    el.querySelector('.score').innerHTML = dead ? '<span class="wreck-ic" role="img" aria-label="Destroyed">' + UI_IC.wreck + '</span>' : String(hp);
    el.querySelector('.shots').textContent = 'HEALTH';
    const bar = el.querySelector('.hpbar i');
    const cap = (S.hpMax && S.hpMax[i]) || S.maxHp;
    const pct = Math.max(0, Math.min(1, hp / cap));
    bar.style.width = (pct * 100) + '%';
    bar.style.background = hpColor(pct);
  }
}
function updateFuel() {
  const pct = Math.max(0, Math.min(100, (S.fuel / S.moveBudget) * 100));
  $('fuelBar').style.width = pct + '%';
}
// Holed out this hole? Your round is over until the next tee — no aiming, no
// arc, no FIRE. (The server refuses the swing anyway; this kills the illusion
// that one is available.) Resets itself: the next 'hole' snapshot arrives with
// done[] refilled false.
function golfHoledMe() { return !!(S.golf && S.golf.done && S.golf.done[S.you]); }
function myTurn() { return S.turn === S.you && S.playing && !S.anim && !S.shotSent && !golfHoledMe(); }
// You may line up your NEXT shot (aim + weapon) at any time — even while the
// opponent is shooting. Only moving and firing wait for your turn.
// In a World Boss fight there are no turns: you may always aim (the fight
// decides when FIRE is on, task C13).
function canAim() { return wbActive() || (S.playing && !golfHoledMe()); }

function updateDock() {
  // A fight sets FIRE and the drive buttons itself (WB_HOST.dock); a turn
  // check here would switch them off.
  if (wbActive()) { updateDockMini(); return; }
  const active = myTurn();
  const pin = S.golf && S.golf.cup && S.tanks[S.you]
    ? ` · ${Math.max(0, Math.round(Math.abs(S.golf.cup.x - S.tanks[S.you].x))).toLocaleString()} to the pin`
    : '';
  $('turnLabel').textContent = S.golf
    ? `Hole ${S.golf.hole}/9 · Par ${S.golf.par}${pin}` + (active ? ' — your shot' : (S.playing ? ` — ${S.names[S.turn]}` : ''))
    : S.horde
    ? `${S.horde.kills}/${S.horde.target} down · Wave ${S.horde.wave}` + (active ? ' — YOUR TURN' : (S.playing ? ` — ${S.names[S.turn]}` : ''))
    : active ? 'YOUR TURN' : (S.playing ? `${S.names[S.turn]}'s turn — line up your shot` : '');
  $('fireBtn').disabled = !active || !!S.picking;
  $('moveLeft').disabled = !active || S.fuel < MOVE_MIN;
  $('moveRight').disabled = !active || S.fuel < MOVE_MIN;
  updateDockMini();
  updateWatching();
}

// The collapsed sliver still has to answer "what am I firing, and how?".
function updateDockMini() {
  if (!$('dock').classList.contains('collapsed')) return;
  const aim = myAim() || { angle: 45, power: 60 };
  const w = (S.weapons || []).find(x => x.id === S.selected);
  // Icon + name + ammo pinned bottom-left: the tucked dock must never hide
  // what's loaded (Jordan, 8.22).
  $('dmIcon').innerHTML = (w && ICONS[w.id]) || '';
  $('dmWeapon').textContent = w ? w.name : '';
  const left = w ? (S.ammo[w.id] ?? 99) : 99;
  $('dmAmmo').textContent = left === 99 ? '' : `×${left}`;
  $('dmAngle').textContent = Math.round(aim.angle);
  $('dmPower').textContent = Math.round(aim.power);
}

// ---- Watching: dim the HUD while the shell flies or it is someone else's
// turn. Visual ONLY — every control keeps its pointer-events so you can still
// zoom and pan to follow the shot, and any touch or hover wakes it instantly.
const HUD_OVERLAYS = ['armouryModal', 'overlay', 'helpModal', 'golfCard', 'confirmLeave'];
let hudWakeUntil = 0;
function updateWatching() {
  const g = $('game');
  const overlayOpen = HUD_OVERLAYS.some(id => {
    const el = $(id); return el && !el.classList.contains('hidden');
  });
  // The killcam has its own, stronger rule — never fight it.
  const watching = S.playing && !overlayOpen && !S.killcam && (!!S.anim || S.turn !== S.you);
  g.classList.toggle('watching', !!watching);
  g.classList.toggle('hud-wake', performance.now() < hudWakeUntil);
}
function wakeHud() { hudWakeUntil = performance.now() + 2200; updateWatching(); }
for (const ev of ['pointerdown', 'pointermove', 'focusin']) {
  for (const id of ['hud-top', 'dock']) {
    const el = $(id);
    if (el) el.addEventListener(ev, wakeHud, { passive: true });
  }
}
$('stage').addEventListener('pointerdown', (e) => {
  if (e.target.closest && e.target.closest('#camBtn, #metaBtn, .zoomctl, .metamenu')) wakeHud();
}, { passive: true, capture: true });

function buildWeaponStrip() {
  const strip = $('weaponStrip'); strip.innerHTML = '';
  for (const w of S.weapons) {
    // Loadout matches: your five picks, the everyone-nuke and the supply-drop
    // railgun always get chips — and so does ANY weapon you actually hold ammo
    // for (a crate prize, the emergency reserve shell). Only never-owned
    // off-loadout weapons stay out of the dock.
    if (S.loadout && w.id !== 'cannon' && w.id !== 'nuke' && w.id !== 'railgun' &&
        !S.loadout.includes(w.id) && (S.ammo[w.id] ?? 0) <= 0) continue;
    const left = S.ammo[w.id] ?? w.ammo;
    const chip = document.createElement('button');
    chip.dataset.wid = w.id;
    chip.className = 'wchip' + (w.id === S.selected ? ' sel' : '') + (left <= 0 ? ' empty' : '');
    const ammoTxt = w.ammo >= 99 ? '∞' : `×${left}`;
    chip.innerHTML = `<span class="wrow"><span class="wi">${ICONS[w.id] || ''}</span><span class="wt">${TRAJ[w.id] || ''}</span></span><span class="wn">${w.name}</span><span class="wa">${ammoTxt}</span>`;
    chip.title = w.desc;
    // `.wn` (the weapon's name) is display:none on phone-width layouts, so the
    // accessible name computed to the ammo string alone — every chip announced
    // as "×3" or "∞". Say the name and the rounds explicitly; `title` is only a
    // fallback for an EMPTY name, so w.desc never surfaced either.
    chip.setAttribute('aria-label',
      `${w.name}, ${w.ammo >= 99 ? 'unlimited rounds' : `${left} ${left === 1 ? 'round' : 'rounds'} left`}`);
    chip.onclick = () => {
      if (!(left > 0 && canAim())) return;
      // `left` is 99 for every club because room-engine seeds per-seat golf ammo
      // as 99 of each club in game-core's GOLF_BAG and it is copied into S.ammo — not
      // because of the `?? w.ammo` fallthrough above. Capture BEFORE assigning:
      // re-tapping the club already in hand is not "picking a club", and the
      // golf lesson must not clear on it. Own-turn gate: in online golf canAim()
      // has no turn check, and a chip tap on the opponent's turn would tick the
      // step while the card is hidden — and, as the last step, persist cc_coach.
      // The auto-putter hand-off near the cup writes S.selected directly and
      // correctly does not come through here.
      const changed = w.id !== S.selected;
      S.selected = w.id; buildWeaponStrip(); flashWeaponName(w.id);
      if (wbActive()) WB.gesture('weapon', { id: w.id });
      else if (changed && S.turn === S.you) coachPass('club');
    };
    strip.appendChild(chip);
  }
}

// Briefly show the weapon's name above the chip that was just selected.
// buildWeaponStrip() rebuilds every chip, so this MUST run after the rebuild and
// read the fresh node's viewport rect (innerHTML='' also resets the strip's
// scrollLeft, so a stale rect would point at the wrong place). The popup is a
// fixed-position sibling of the dock — the strip would clip it.
let wpopTimer = null;
function flashWeaponName(id) {
  const pop = $('weaponPop');
  const chip = $('weaponStrip').querySelector(`.wchip[data-wid="${id}"]`);
  const w = S.weaponById[id];
  if (!pop || !chip || !w) return;

  pop.textContent = w.name;
  clearTimeout(wpopTimer);
  pop.classList.remove('show');
  void pop.offsetWidth;              // force reflow so the animation replays on re-tap

  const r = chip.getBoundingClientRect();
  const half = pop.offsetWidth / 2;  // measured while visibility:hidden — still laid out
  const pad = 8;
  const cx = Math.max(pad + half, Math.min(window.innerWidth - pad - half, r.left + r.width / 2));
  pop.style.left = Math.round(cx) + 'px';
  pop.style.top = Math.round(r.top - 6) + 'px';   // translate(-50%,-100%) lifts it clear
  pop.classList.add('show');
  wpopTimer = setTimeout(() => pop.classList.remove('show'), 1250);
}

function hideWeaponName() {
  const pop = $('weaponPop');
  if (!pop) return;
  clearTimeout(wpopTimer);
  pop.classList.remove('show');
}
// A stale fixed position after a rotate/resize would float in mid-air — just drop it.
window.addEventListener('resize', hideWeaponName);
window.addEventListener('orientationchange', hideWeaponName);

// ---------------------------------------------------------------------------
// Aim controls (available even while waiting for your turn)
// ---------------------------------------------------------------------------
function myAim() { return S.aim[S.you]; }
// The ANGLE / POWER readouts are DRUM SLIDERS: the current value sits in the
// middle with three neighbours ghosted either side; drag left/right to roll
// through values (tap a neighbour to jump), and the ‹ › buttons still step.
function drumRange(kind) {
  return kind === 'angle'
    ? [S.aimMin ?? -60, S.aimMax ?? 240]
    : [1, 100];
}
function renderDrum(kind) {
  const el = kind === 'angle' ? $('angleDrum') : $('powerDrum');
  if (!el) return;
  const a = myAim();
  const val = Math.round(kind === 'angle' ? a.angle : a.power);
  const [lo, hi] = drumRange(kind);
  const suffix = kind === 'angle' ? '°' : '';
  let html = '';
  for (let off = -3; off <= 3; off++) {
    const v = val + off;
    const ok = v >= lo && v <= hi;
    html += `<span class="dc${off === 0 ? ' cur' : ''}" data-v="${ok ? v : ''}" style="opacity:${off === 0 ? 1 : (0.62 - Math.abs(off) * 0.14).toFixed(2)}">${ok ? v + (off === 0 ? suffix : '') : ''}</span>`;
  }
  el.innerHTML = html;
}
function updateAimUI() {
  renderDrum('angle');
  renderDrum('power');
  updateDockMini();          // the collapsed sliver mirrors the same numbers
}
// drag-to-roll + tap-to-jump
for (const kind of ['angle', 'power']) {
  const el = kind === 'angle' ? $('angleDrum') : $('powerDrum');
  if (!el) continue;
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (!canAim()) return;
    e.preventDefault();
    const a = myAim();
    drag = { x0: e.clientX, y0: e.clientY, v0: Math.round(kind === 'angle' ? a.angle : a.power), moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // Under the rotation shim, "left/right" for the player runs along the
    // device's vertical axis — read the drag on the effective axis. NOT
    // matchMedia('(orientation: portrait)') any more: since ISSUE-039 a portrait
    // window is only rotated when it is also narrow and not latched .cc-free, so
    // orientation alone would invert the drag on every upright iPad in portrait.
    const dx = ccRotated ? (e.clientY - drag.y0) : (e.clientX - drag.x0);
    if (Math.abs(dx) > 4) drag.moved = true;
    const [lo, hi] = drumRange(kind);
    const v = Math.max(lo, Math.min(hi, drag.v0 - Math.round(dx / 13)));   // reel: strip follows the finger
    const a = myAim();
    if (kind === 'angle') setAim(v, a.power); else setAim(a.angle, v);
  });
  const done = (e) => {
    if (drag && !drag.moved && e.target.classList && e.target.classList.contains('dc') && e.target.dataset.v !== '') {
      const v = +e.target.dataset.v;                    // tap a neighbour: jump to it
      const a = myAim();
      if (canAim()) { if (kind === 'angle') setAim(v, a.power); else setAim(a.angle, v); }
    }
    drag = null;
  };
  el.addEventListener('pointerup', done);
  el.addEventListener('pointercancel', () => { drag = null; });
}
let lastAimSent = 0;
function relayAim() {
  const now = performance.now();
  if (now - lastAimSent < 55) return;
  lastAimSent = now;
  const a = myAim();
  sendMsg({ type: 'aim', angle: a.angle, power: a.power, weapon: S.selected });
}
// Mirror of loftedAngle() in game-core.js, fed the `loft` a club's menu entry
// carries (only the Wedge has one; anything else gets its aim back unchanged).
// drawAim draws the ball's REAL heading with it, so the aim line shows the
// lofted launch the server will fly. test/golf_marker.mjs holds the two to the
// same answers across the whole aim range.
function loftedAngleC(angle, L) {
  if (!L) return angle;
  const back = angle > 90;
  const e = back ? 180 - angle : angle;
  const up = e <= L.from ? e + L.deg : e + (L.deg * (90 - e)) / (90 - L.from);
  return back ? 180 - up : up;
}
// Mirror of clampAim() in game-core.js. UX only — the server re-clamps every
// shot in simulateShot(), so a drift here can never desync the physics.
function clampAimC(a) {
  a = Number(a);
  if (!Number.isFinite(a)) return 45;
  a = (((a + 180) % 360) + 360) % 360 - 180;
  if (a < S.aimMin) a += 360;
  if (a >= 270) return S.aimMin;
  return Math.max(S.aimMin, Math.min(S.aimMax, a));
}
function setAim(angle, power) {
  const a = myAim();
  a.angle = clampAimC(angle);
  a.power = Math.max(5, Math.min(100, power));
  updateAimUI();
  // a fight's aim goes to its controller, which sends at most 4 a second
  if (wbActive()) WB.gesture('aim', { angle: a.angle, power: a.power }); else relayAim();
}

document.querySelectorAll('.mini').forEach(btn => {
  let iv = null;
  const step = () => {
    if (!canAim()) return;
    const a = myAim(); const dir = +btn.dataset.dir;
    if (btn.dataset.adj === 'angle') setAim(a.angle + dir, a.power);
    else setAim(a.angle, a.power + dir);
  };
  // 300° of travel at 1°/110ms would be a 33-second sweep — ramp up while held.
  const start = (e) => {
    e.preventDefault(); step(); let held = 0;
    iv = setInterval(() => { held++; const n = held > 24 ? 5 : held > 10 ? 2 : 1; for (let k = 0; k < n; k++) step(); }, 110);
  };
  const stop = () => { clearInterval(iv); iv = null; };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
});

// Drag-to-charge aiming (single pointer). Two pointers = pinch zoom.
// The drag is RELATIVE: wherever the finger lands is the anchor, and the pull
// away from it sets angle + power — your hand never has to cover your own tank
// (Jordan: 'when aiming my finger is in the way... power/angle anywhere on the
// screen'). maxPull was 0.55 of the short side; 0.85 asks ~55% more finger
// travel for the same power ('the power on the finger control is too
// sensitive'), and the anchor-anywhere gesture is what makes the longer pull
// practical — you pick a corner with room.
function maxPull() { return Math.min(view.cssW, view.cssH) * 0.85; }
const AIM_DEADZONE = 6;              // px of travel before a touch counts as a drag
function aimFromVector(dx, dy) {
  // SLINGSHOT (2026-07-30, Jordan): the shot flies OPPOSITE the pull — drag
  // back and down to lob up and forward, like drawing a catapult. Power is
  // still pull distance. (The old scheme fired along the pull direction.)
  const dir = facingOf(S.you);
  const raw = Math.atan2(dy, -dx * dir) * 180 / Math.PI;
  const power = (Math.hypot(dx, dy) / maxPull()) * 100;
  setAim(raw, power);
}
// Pointer offset → draw-space coords. Draw space is CSS pixels (view.cssW ==
// display width), so this is an identity, kept for clarity/robustness.
const evX = (e) => e.offsetX * view.cssW / (view.dispW || 1);
const evY = (e) => e.offsetY * view.cssH / (view.dispH || 1);
canvas.addEventListener('pointerdown', (e) => {
  // A tap during the killcam skips it, and is consumed: without the early
  // return the same press would anchor an aim drag as the bars retract.
  if (skipKillcam()) return;
  // GOLF: a tap on the off-screen flag marker pans the view to the cup and is
  // consumed here — it must never anchor an aim drag.
  // Only a FIRST finger: a second one landing on the marker mid-aim is a pinch
  // and must reach the two-pointer branch below, never pan the view.
  if (pointers.size === 0 && !wbActive() && cupMarkerHit(evX(e), evY(e))) { panToCup(); return; }
  pointers.set(e.pointerId, { x: evX(e), y: evY(e) });
  guideHoldOff = performance.now() + 2600;   // the aim guide yields to a real finger
  // Capture is a nicety (keeps the drag alive off-canvas), never a dependency —
  // if it throws (synthetic pointers, exotic browsers) aiming must still work.
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  if (pointers.size === 2) {
    S.charging = false; S.pullPointer = null; S.pullAnchor = null;
    const [a, b] = [...pointers.values()];
    if (wbActive()) { wbPinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, seen: new Set() }; return; }
    cancelFollow();   // a pinch takes the camera back from a shot follow
    pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: S.userZoom, cy: (a.y + b.y) / 2, panY: S.panY || 0, cx: (a.x + b.x) / 2, panX: S.panX || 0 };
    return;
  }
  if (!canAim()) return;
  // Anchor only — the aim does not move until the finger does, so a plain tap
  // can never wipe a dialled-in angle/power.
  S.charging = true;
  S.pullAnchor = { x: evX(e), y: evY(e) };
  S.pullPointer = { sx: evX(e), sy: evY(e) };
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: evX(e), y: evY(e) });
  // A fight's two fingers: the spread's change is a pinch, the centre's
  // travel a pan the other way (the view follows the fingers), each from
  // the last move (task C13; wb-camera.js pinch and pan). The browser sends
  // each finger's move as its own event, so the pair is read once both have
  // reported (or one has moved twice: the other is still): read between
  // them, fingers moving together would look like a spread that grows and
  // shrinks, a pinch that pulls the view toward your tank (task C23).
  if (pointers.size === 2 && wbPinch && wbActive()) {
    const again = wbPinch.seen.has(e.pointerId);
    wbPinch.seen.add(e.pointerId);
    if (again || wbPinch.seen.size === 2) wbTwoFingers();
    return;
  }
  if (pointers.size === 2 && pinchStart) {
    cancelFollow();   // and keeps it for as long as the pinch moves
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchStart.d > 0) S.userZoom = clampUserZoom(pinchStart.zoom * (d / pinchStart.d));
    // Two-finger vertical drag pans the camera up/down (see more sky / terrain).
    const dcy = (a.y + b.y) / 2 - pinchStart.cy;
    if (cam.zoom > 0) S.panY = Math.max(-WH() * 0.7, Math.min(WH() * 0.7, pinchStart.panY - dcy / cam.zoom));
    const dcx = ((a.x + b.x) / 2) - pinchStart.cx;
    if (cam.zoom > 0) S.panX = Math.max(-WW(), Math.min(WW(), pinchStart.panX - dcx / cam.zoom));
    return;
  }
  if (S.charging && S.pullAnchor && canAim()) {
    const x = evX(e), y = evY(e);
    S.pullPointer = { sx: x, sy: y };
    const dx = x - S.pullAnchor.x, dy = y - S.pullAnchor.y;
    const pull = Math.hypot(dx, dy);
    if (pull > AIM_DEADZONE) aimFromVector(dx, dy);
    if (pull > 48) { markAimGuideDone(); if (!wbActive()) coachPass('pull'); }   // a real pull — the gesture is learned
  }
});
// The two fingers' pinch and pan since the last reading (the pointermove
// handler above), from where both are now.
function wbTwoFingers() {
  const [a, b] = [...pointers.values()];
  const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2;
  if (wbPinch.d > 0 && d > 0 && d !== wbPinch.d) WB.gesture('pinch', { scale: d / wbPinch.d, cx });
  if (cx !== wbPinch.cx) WB.gesture('pan', { dx: wbPinch.cx - cx });
  wbPinch = { d, cx, seen: new Set() };
}
const endPointer = (e) => {
  // a finger lifting reads the pair's last moves first (one finger's alone may be waiting)
  if (pointers.size === 2 && wbPinch && wbPinch.seen.size && pointers.has(e.pointerId) && wbActive()) wbTwoFingers();
  const had = pointers.delete(e.pointerId);
  if (pointers.size < 2) { pinchStart = null; wbPinch = null; }
  if (pointers.size === 0) {
    S.charging = false; S.pullPointer = null; S.pullAnchor = null;
    if (had && wbActive()) WB.gesture('up', {});   // the pan stays held (wb-camera.js hold)
  }
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);

// ---------------------------------------------------------------------------
// First-play aim guide — a translucent hand demonstrates the drag-anywhere
// gesture on a player's first turns: press an empty spot, pull BACK like a
// slingshot (the shot flies the other way), longer pull = more power. Pure
// overlay — it never writes
// S.aim and never sends a message (relayAim broadcasts REAL aim live, so a
// demo that drove setAim would spray phantom aim at the opponent). It hides
// the instant any finger is down and comes back after a short idle, until the
// player performs one real pull (or fires) — then never again on this device
// (cc_aim_guide, the same one-shot pattern as the other cc_ flags).
// ---------------------------------------------------------------------------
let aimGuideDone = false;
try {
  aimGuideDone = localStorage.getItem('cc_aim_guide') === '1'
    || PROF.shots > 0;   // veterans are grandfathered out — this is for battle one
} catch {}
let guideHoldOff = 0;    // quiet spell after any touch before the demo returns
let guideT0 = 0;         // wall-clock start of the current demo loop
let guideWasOn = false;
let guideForced = false; // replayed on demand from Help > Basics — ignores the done flag
function markAimGuideDone() {
  guideForced = false;   // a real pull or a shot always ends a forced replay
  if (aimGuideDone) return;
  aimGuideDone = true;
  try { localStorage.setItem('cc_aim_guide', '1'); } catch {}
}
function aimGuideOn() {
  if ((aimGuideDone && !guideForced) || !myTurn()) return false;   // my go, live, no replay, not holed
  // S.picking: locked in early, waiting for the others — FIRE is disabled then
  // (see updateDock) and a pull now would consume the one-shot demo pre-battle.
  if (S.killcam || S.charging || S.picking || pointers.size > 0) return false;
  if (performance.now() < guideHoldOff) return false;
  return !HUD_OVERLAYS.some(id => { const el = $(id); return el && !el.classList.contains('hidden'); });
}
// Which way the demo pulls: toward the nearest living ENEMY (the cup in golf),
// so the gesture always demonstrates a shot that makes sense on THIS field.
// Enemy, not neighbour: in co-op Boss Fight the only target is the boss seat,
// and in Alien Invasion only the horde seats — the nearest tank is usually a
// TEAMMATE there, and a first-timer will copy the demo literally.
function guideDir() {
  const me = S.tanks[S.you]; if (!me) return 1;
  if (S.golf && S.golf.cup) return S.golf.cup.x >= me.x ? 1 : -1;
  const kindOf = (i) => (S.kinds && S.kinds[i]) || (i === S.boss ? 'mech' : 'tank');
  const horde = Array.from({ length: S.n }, (_, i) => kindOf(i)).some(k => k !== 'tank' && k !== 'mech');
  let dx = 1, bd = Infinity;
  for (let i = 0; i < S.n; i++) {
    if (i === S.you || S.alive[i] === false || !S.tanks[i]) continue;
    if (S.boss >= 0 && i !== S.boss) continue;            // Boss Fight: humans are allies
    if (horde && kindOf(i) === 'tank') continue;          // Alien Invasion: tanks are allies
    const d = Math.abs(S.tanks[i].x - me.x);
    if (d < bd) { bd = d; dx = S.tanks[i].x - me.x; }
  }
  return dx < 0 ? -1 : 1;
}

// ---- FIRST BATTLE: THREE COACH MARKS ----------------------------------------
// The canvas demo above teaches the GESTURE. This teaches the TURN: pull, fire,
// drive — the three things a first-timer must do and, without being told, does
// not. It rides on top of the demo rather than replacing it (Jordan): the ring
// and the pull arrowhead are drawn inside drawAimGuide, and the arc's cyan
// arrowhead inside drawAim, so there is one hand, one lifecycle, one flag per
// lesson and the Help replay button keeps working.
//
// THREE THINGS THAT LOOK LIKE BUGS AND ARE NOT:
//  1. #coach is deliberately NOT in HUD_OVERLAYS. That array is what
//     aimGuideOn() checks to switch the demo OFF, and this card exists to
//     point AT the demo — listing it here would extinguish the hand it rings.
//  2. The card is pointer-events:none (CSS). The lesson is a gesture on the
//     battlefield underneath; a card that ate the tap would block the very
//     thing it asks for. Only Skip is clickable.
//  3. Steps are a SET, not a queue. A player who drives before firing ticks
//     that step off early and is never told to do something they cannot —
//     after firing, the turn is over and driving has to wait for the next one.
// Grandfathered on PROF.shots the same way the demo is: this is for battle one.
const COACH_KEY = 'cc_coach';
// Two copy sets, ONE id contract. 'pull' and 'fire' are shared so the existing
// coachPass call sites and the canvas tests (coachCurrent() === 'pull') are
// untouched; only the third step differs. Golf has no free driving at all —
// room-engine rejects moves in golf and the drive row is display:none there —
// so the combat set's 'drive' step could never be passed on a golf hole: a
// first-timer sat on "Step 3 of 3 · You can move, too." for the whole round.
// Golf's third lesson is the bag instead. Both sets are EXACTLY three long
// because index.html hard-codes three dots and renderCoach lights only those.
// The 'fire' step names FIRE and nothing else: FIRE is on screen whether the
// controls are up or tucked away, and a first battle now opens with them UP
// (startDockAsLeft), so 'tap the CONTROLS tab to bring the panel up' would send
// a first-timer looking for a panel that is already there.
const COACH_COMBAT = [
  { id: 'pull', title: 'Touch anywhere. Pull back.',
    body: 'The shell flies the opposite way — like a slingshot. Pull further for more power.' },
  { id: 'fire', title: 'Now fire.',
    body: 'Hit FIRE. One shot each turn — no clock, take your time.' },
  { id: 'drive', title: 'You can move, too.',
    body: 'Drive left or right on your turn. It spends fuel, and the fuel bar refills every turn.' },
];
// Copy checked against game-core.js: the Driver carries furthest and rolls
// longest; the Iron bites on landing; the Wedge lofts the aim (loftedAngle),
// carries about half the Iron at the same aim and checks up on landing; the
// Putter is ground:true and never lofts.
// No Iron number is stated on purpose — its speedMul is a 1.0038 trim, not 1.0.
const COACH_GOLF = [
  { id: 'pull', title: 'Touch anywhere. Pull back.',
    body: 'The ball flies the opposite way — like a slingshot. Pull further for more power.' },
  { id: 'fire', title: 'Now fire.',
    body: 'Hit FIRE. One stroke each turn — no clock, take your time.' },
  { id: 'club', title: 'Pick your club.',
    body: 'Driver for maximum carry off the tee. Iron for a shot that bites on landing. Wedge flies high and short and stops dead. Putter never leaves the turf — it only rolls, exactly as far as you dare.' },
];
// A function, not a constant: S.mode is assigned long after this script loads.
const coachSteps = () => (S.mode === 'golf' ? COACH_GOLF : COACH_COMBAT);
let coachDone = false;
try {
  coachDone = localStorage.getItem(COACH_KEY) === '1' || PROF.shots > 0;
} catch {}
// ONE ledger for the page session (declared here, written only in coachPass):
// a player who did pull+fire in a duel and then starts golf without a reload
// lands straight on step 3. Accepted — those two lessons were genuinely learned.
const coachMet = { pull: false, fire: false, drive: false, club: false };
let coachLive = false;      // the sequence is running right now
let coachShown = null;      // step currently painted — the DOM is touched only on change
let coachVis = null;        // last visibility written, same reason

function coachCurrent() {
  if (!coachLive) return null;
  const st = coachSteps().find(s => !coachMet[s.id]);
  return st ? st.id : null;
}
// Visible only when the player could actually act on it. Mirrors aimGuideOn()'s
// overlay test so the card and the hand appear and vanish together.
function coachShowable() {
  if (!coachLive || !S.playing || S.picking || S.killcam) return false;
  if (S.turn !== S.you || S.anim) return false;
  return !HUD_OVERLAYS.some(id => { const el = $(id); return el && !el.classList.contains('hidden'); });
}
// Launch Bay's "Aim guide" toggle: show the first-battle coaching again, once.
// The pref is consumed when the sequence completes, so it is a request, not a
// permanent mode -- "again" means again.
const coachAgain = () => { try { return localStorage.getItem('cc_aimguide') === '1'; } catch { return false; } };
function coachMaybeStart() {
  if ((coachDone && !coachAgain()) || coachLive) return;
  if (!S.playing || S.picking || S.turn !== S.you) return;   // combat drafts first; golf lands straight here
  coachLive = true;
  renderCoach();
}
function coachPass(id) {
  if (!coachLive || coachMet[id]) return;
  if (!coachSteps().some(s => s.id === id)) return;   // not a lesson in THIS mode's set
  coachMet[id] = true;
  if (!coachCurrent()) coachEnd(true);   // all three of this set done — never again on this device
  else renderCoach();
}
function coachEnd(persist) {
  coachLive = false;
  if (persist) {
    coachDone = true;
    try { localStorage.removeItem('cc_aimguide'); } catch {}   // the request has been honoured
    try { localStorage.setItem(COACH_KEY, '1'); } catch {}
  }
  renderCoach();
}
function renderCoach() {
  const el = $('coach'); if (!el) return;
  const id = coachCurrent();
  const show = !!id && coachShowable();
  if (show !== coachVis) { el.classList.toggle('hidden', !show); coachVis = show; }
  const steps = coachSteps();
  const step = steps.find(s => s.id === id) || null;
  if (!show || step === coachShown) return;
  coachShown = step;
  const i = steps.indexOf(step);
  $('coachStep').textContent = `Step ${i + 1} of ${steps.length}`;
  $('coachTitle').textContent = step.title;
  $('coachBody').textContent = step.body;
  const dots = $('coachDots').children;
  for (let k = 0; k < dots.length; k++) dots[k].classList.toggle('on', k === i);
}
// Skipping ends the demo too. Leaving the hand looping with no card explaining
// it would be the worst of both.
$('coachSkip').onclick = () => { markAimGuideDone(); coachEnd(true); };

// The demo itself. Screen-space, drawn above the world (outside the shake
// transform), under the flash/killcam chrome. Everything it shows is the SAME
// visual the real gesture produces — the anchor cross, the dashed tether, the
// power colour ramp — so what the player copies is exactly what they'll see,
// and the % readout is computed through the real maxPull() so it never lies.
function drawAimGuide() {
  if (!aimGuideOn()) { guideWasOn = false; return; }
  const now = performance.now();
  if (!guideWasOn) { guideWasOn = true; guideT0 = now; }   // always open on the fade-in
  const t = ((now - guideT0) / 1000) % 3.8;
  const IN = 0.45, PRESS = 0.65, DRAG = 2.0, HOLD = 2.6, OUT = 3.0;
  let env = 1;                                             // whole-demo envelope
  if (t < IN) env = t / IN;
  else if (t >= OUT) env = 0;
  else if (t >= HOLD) env = 1 - (t - HOLD) / (OUT - HOLD);
  if (env <= 0.01) return;

  const { cssW, cssH } = view;
  const msz = Math.min(cssW, cssH);
  const dir = guideDir();
  const ANG = 30 * Math.PI / 180;                          // fire angle of the demo lob
  const L = msz * 0.36;
  // SLINGSHOT demo: the hand pulls DOWN AND BACK, the shot flies the other
  // way. Anchor sits toward the target side and high enough that the hand,
  // pulling down from it, stays clear of the dock even when the player has
  // raised it.
  // The coach card sits across the top while a step is showing, so the demo
  // drops a little to keep its live % readout (drawn at ay - 24) clear of it.
  const coachUp = !!coachCurrent();
  const ax = cssW * 0.5 + dir * msz * 0.16, ay = cssH * (coachUp ? 0.52 : 0.40);
  const fxv = dir * Math.cos(ANG), fyv = -Math.sin(ANG);   // FIRE direction: toward the enemy, up
  const ux = -fxv, uy = -fyv;                              // pull direction: opposite (slingshot)
  const ss = (x) => x * x * (3 - 2 * x);

  let k = 0;                                               // pull progress 0..1
  if (t >= DRAG) k = 1;
  else if (t >= PRESS) k = ss((t - PRESS) / (DRAG - PRESS));
  let fx = ax + ux * L * k, fy = ay + uy * L * k;
  if (t < IN) {                                            // drift in from below
    const q = ss(t / IN);
    fx = ax - ux * msz * 0.05 * (1 - q);
    fy = ay + msz * 0.12 * (1 - q);
  } else if (t >= DRAG && t < HOLD) {
    fy += Math.sin((t - DRAG) * 9) * 1.5;                  // held finger breathes
  }
  const pressed = t >= IN && t < HOLD;
  const pct = Math.min(100, (L * k / maxPull()) * 100);    // honest readout

  ctx.save();
  try {
    ctx.globalAlpha = env;

    // Touch ripples on press and on lift-off.
    const ripple = (q, x, y) => {
      ctx.globalAlpha = env * (1 - q) * 0.8;
      ctx.strokeStyle = 'rgba(159,216,255,.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(x, y, 6 + 26 * q, 0, Math.PI * 2); ctx.stroke();
      ctx.globalAlpha = env;
    };
    if (t >= IN && t < IN + 0.4) ripple((t - IN) / 0.4, ax, ay);
    if (t >= HOLD) ripple((t - HOLD) / (OUT - HOLD), fx, fy);

    // Anchor cross + dashed tether — the real gesture's style (the S.charging
    // block at the end of drawAim), printed a touch bolder here because the
    // pull line IS the lesson and must not be missable over a bright sky.
    if (pressed && k > 0.02) {
      ctx.strokeStyle = 'rgba(159,216,255,.62)'; ctx.lineWidth = 2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(fx, fy); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (pressed) {
      ctx.strokeStyle = 'rgba(159,216,255,.75)'; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ax - 7, ay); ctx.lineTo(ax + 7, ay);
      ctx.moveTo(ax, ay - 7); ctx.lineTo(ax, ay + 7);
      ctx.stroke();
    }

    // Direction chevrons on the far side of the ANCHOR, along the FIRE
    // direction — the pull draws back, the shot releases THAT way. Arc-dot
    // colours: dark under, hot yellow over.
    if (k > 0.55) {
      const ca = Math.min(1, (k - 0.55) / 0.35) * env;
      const px2 = -fyv, py2 = fxv;                         // perpendicular
      for (let j = 0; j < 3; j++) {
        const d0 = 26 + j * 17;
        const cx2 = ax + fxv * d0, cy2 = ay + fyv * d0;
        const pulse = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(now / 160 - j * 1.1));
        ctx.globalAlpha = ca * pulse;
        for (const [w2, st] of [[5, 'rgba(10,12,16,.6)'], [2.5, 'rgba(255,214,70,.95)']]) {
          ctx.strokeStyle = st; ctx.lineWidth = w2; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx2 - fxv * 7 + px2 * 7, cy2 - fyv * 7 + py2 * 7);
          ctx.lineTo(cx2 + fxv * 4, cy2 + fyv * 4);
          ctx.lineTo(cx2 - fxv * 7 - px2 * 7, cy2 - fyv * 7 - py2 * 7);
          ctx.stroke();
        }
        ctx.lineCap = 'butt';
      }
      ctx.globalAlpha = env;
    }

    // Live % beside the anchor cross (offset off the chevron lane), on the
    // real gesture's colour ramp.
    if (pressed && k > 0.05) {
      const pr = pct / 100;
      const col = pr < 0.5 ? lerpColor([76, 232, 143], [255, 210, 63], pr / 0.5)
        : lerpColor([255, 210, 63], [255, 90, 82], (pr - 0.5) / 0.5);
      ctx.font = '900 15px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(10,14,18,.7)';
      ctx.fillText(`${Math.round(pct)}%`, ax - dir * 30 + 1, ay - 23);
      ctx.fillStyle = col;
      ctx.fillText(`${Math.round(pct)}%`, ax - dir * 30, ay - 24);
    }

    // The hand — leaning INTO the pull, so the lean is negated vs the old
    // forward-drag demo.
    const hs = Math.max(52, Math.min(96, msz * 0.17));
    const squash = pressed ? 0.94 : t >= HOLD ? 1.05 : 1.0;
    drawGuideHand(fx, fy, hs * squash, -(0.10 + 0.12 * k), dir, pressed);

    // FIRST BATTLE ONLY: ring the hand and point the pull, so the card's
    // "touch anywhere and pull back" has something on screen to refer to.
    // Geometry mirrors drawGuideHand's own: the fingertip is the origin, the
    // fist trails to y ~1.04H and to the dir side, so the ring centre leads
    // right and down from (fx, fy). Everything else here is unchanged for
    // every player past their first match.
    if (pressed && coachCurrent() === 'pull') {
      const pulse = MOTION_OK ? 0.62 + 0.38 * (0.5 + 0.5 * Math.sin(now / 250)) : 1;
      ctx.globalAlpha = env * pulse;
      ctx.strokeStyle = 'rgba(84,200,255,.95)'; ctx.lineWidth = 2.5;
      ctx.setLineDash([9, 8]);
      ctx.beginPath();
      ctx.arc(fx + dir * hs * 0.13, fy + hs * 0.48, hs * 0.66, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      // Arrowhead at the hand end of the tether, pointing the way to drag —
      // the same ux/uy the demo itself pulls along, so it can never disagree.
      // Set clear of the fingertip, not on it: overlapping the hand it is
      // meant to annotate turned the arrow into a smudge. Dark under-stroke
      // for the same reason the tracer dots have one — it has to read over a
      // bright sky and over snow.
      if (k > 0.25) {
        const px4 = -uy, py4 = ux;
        // Proportional to the hand: a fixed pixel size read as a smudge beside
        // a 52px hand on a small phone and as a pinprick beside a 96px one on
        // a tablet.
        const tipX = fx + ux * hs * 0.52, tipY = fy + uy * hs * 0.52;
        const baX = fx + ux * hs * 0.24, baY = fy + uy * hs * 0.24;
        const aw = hs * 0.13;
        ctx.globalAlpha = env;
        for (const [w5, st] of [[6, 'rgba(10,12,16,.55)'], [0, '#ff7a2e']]) {
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(baX + px4 * aw, baY + py4 * aw);
          ctx.lineTo(baX - px4 * aw, baY - py4 * aw);
          ctx.closePath();
          if (w5) { ctx.strokeStyle = st; ctx.lineWidth = w5; ctx.lineJoin = 'round'; ctx.stroke(); }
          else { ctx.fillStyle = st; ctx.fill(); }
        }
      }
      ctx.globalAlpha = env;
    }

    // Caption — plain-text house voice, dark under-print for legibility.
    // Suppressed under the coach card: it occupies this exact band, and two
    // phrasings of one instruction is worse than either alone.
    if (coachUp) return;
    const line = t < DRAG ? 'PULL BACK LIKE A SLINGSHOT' : 'LONGER PULL = MORE POWER';
    const cy3 = Math.max(cssH * 0.16, ay - msz * 0.42);   // proportional floor clears the scoreboard
    ctx.font = '900 14px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.globalAlpha = env * 0.92;
    ctx.fillStyle = 'rgba(10,14,18,.7)'; ctx.fillText(line, cssW / 2 + 1, cy3 + 1);
    ctx.fillStyle = '#eaf4ff'; ctx.fillText(line, cssW / 2, cy3);
  } catch {} finally {
    ctx.restore();
    ctx.globalAlpha = 1; ctx.textAlign = 'left';
  }
}
// A translucent pointing hand, drawn from scratch (custom canvas art — house
// rule, no emoji). Fingertip at (x, y), fist and wrist trailing below; dir
// mirrors the whole hand so the wrist always trails away from the pull. lean
// tilts it into the motion; the mirror flips the rotation sense on its own.
function drawGuideHand(x, y, H, lean, dir, pressed) {
  const w = H * 0.16;                                      // index-finger width
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir < 0 ? -1 : 1, 1);
  ctx.rotate(lean);
  if (pressed) {                                           // contact glow at the tip
    ctx.fillStyle = 'rgba(159,216,255,.30)';
    ctx.beginPath(); ctx.arc(0, 0, w * 0.85, 0, Math.PI * 2); ctx.fill();
  }
  ctx.beginPath();
  // Index finger: rounded tip at the origin, edges running down to the fist.
  ctx.moveTo(-w * 0.5, w * 0.7);
  ctx.quadraticCurveTo(-w * 0.56, -w * 0.1, 0, -w * 0.12);
  ctx.quadraticCurveTo(w * 0.56, -w * 0.1, w * 0.5, w * 0.7);
  ctx.lineTo(w * 0.52, H * 0.34);
  // Three curled knuckles marching to the outside of the fist.
  ctx.quadraticCurveTo(w * 0.95, H * 0.27, w * 1.28, H * 0.33);
  ctx.quadraticCurveTo(w * 1.65, H * 0.30, w * 1.94, H * 0.40);
  ctx.quadraticCurveTo(w * 2.32, H * 0.38, w * 2.52, H * 0.52);
  // Outside of the palm down to the wrist, then across the base.
  ctx.quadraticCurveTo(w * 2.72, H * 0.68, w * 2.5, H * 0.86);
  ctx.quadraticCurveTo(w * 2.2, H * 1.02, w * 1.5, H * 1.02);
  ctx.lineTo(w * 0.1, H * 1.04);
  // Heel of the hand and the thumb bulge back up to the index.
  ctx.quadraticCurveTo(-w * 0.72, H * 1.02, -w * 0.86, H * 0.76);
  ctx.quadraticCurveTo(-w * 1.12, H * 0.56, -w * 0.72, H * 0.46);
  ctx.quadraticCurveTo(-w * 0.6, H * 0.42, -w * 0.52, H * 0.36);
  ctx.closePath();
  ctx.fillStyle = 'rgba(238,244,250,.42)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,22,30,.60)';
  ctx.lineWidth = 2; ctx.lineJoin = 'round';
  ctx.stroke();
  // The thumb's crease, so the silhouette reads as a hand and not a mitten.
  ctx.strokeStyle = 'rgba(15,22,30,.35)'; ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-w * 0.62, H * 0.52);
  ctx.quadraticCurveTo(-w * 0.2, H * 0.60, w * 0.05, H * 0.56);
  ctx.stroke();
  ctx.restore();
}

function holdMove(btn, dir) {
  let iv = null, wbHeld = false;
  const tick = () => {
    if (!myTurn() || S.fuel < MOVE_MIN) return;
    sendMsg({ type: 'move', dir });
    coachPass('drive');                        // a move actually sent, not just a press
  };
  // In a fight a press and a release are each one frame: the server drives
  // the tank on its own 45 ms tick while it is held (fight.js driveTick).
  const start = (e) => {
    e.preventDefault();
    if (wbActive()) { wbHeld = true; WB.gesture('drive', { d: dir }); return; }
    tick(); iv = setInterval(tick, 45);
  };
  const stop = () => {
    clearInterval(iv); iv = null;
    if (wbHeld) { wbHeld = false; if (wbActive()) WB.gesture('drive', { d: 0 }); }
  };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointerleave', stop);
  btn.addEventListener('pointercancel', stop);
}
holdMove($('moveLeft'), -1);
holdMove($('moveRight'), 1);
// No turret-flip control by design. Your hull facing is fixed for the match
// (server state, room.facing); the 300° aim range covers backwards on its own —
// pull TOWARD the enemy (slingshot: the shot flies opposite the pull), or step
// the ANGLE readout past 90°.

$('fireBtn').onclick = () => {
  Audio.ensure();
  if (wbActive()) { WB.fire(); return; }       // the fight's own FIRE (task C13)
  if (!myTurn()) return;
  const left = S.ammo[S.selected] ?? 99;
  if (left <= 0) { showToast('Out of ammo — pick another weapon'); return; }
  const a = myAim();
  // One shot per turn. The server is the authority (room.shotPending), but the
  // round trip means S.anim — which myTurn() keys off — is not set until the
  // shot broadcast returns. Without this latch a double-tap, or one tap on a
  // slow connection, sent a second `fire` inside that window. Cleared by
  // applyTurn / applySnapshot when the next turn is genuinely granted.
  S.shotSent = true;
  sendMsg({ type: 'fire', weapon: S.selected, angle: a.angle, power: a.power });
  if (navigator.vibrate) navigator.vibrate(30);
  markAimGuideDone();                        // they can shoot — no more demo, ever
  coachPass('fire');
  S.charging = false; S.pullPointer = null; S.pullAnchor = null;
  updateDock();
};
// The cap's drop-and-settle has to outlive the pointer, so it cannot ride
// :active. Driven from pointerdown so it bites the instant you touch, and
// cleared on animationend so a rapid second tap restarts it.
{
  const fireBtn = $('fireBtn');
  const firePress = () => {
    fireBtn.classList.remove('is-pressed');
    void fireBtn.offsetWidth;                   // reflow, or a re-tap won't restart
    fireBtn.classList.add('is-pressed');
  };
  fireBtn.addEventListener('pointerdown', () => { if (!fireBtn.disabled) firePress(); });
  fireBtn.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !fireBtn.disabled) firePress();
  });
  fireBtn.addEventListener('animationend', (e) => {
    if (e.animationName === 'fbDrop') fireBtn.classList.remove('is-pressed');
  });
}

// ---------------------------------------------------------------------------
// Terrain collapse — destroyed ground crumbles instead of popping to its new
// shape. Columns fall with gravity easing, radiating out from the blast;
// raised earthworks pile up with a soft settle instead.
// ---------------------------------------------------------------------------
// The shot's terrain change is QUEUED up front and released in pieces: every
// detonation frees the columns around its own impact, so an airstrike carves
// crater after crater under each falling bomb instead of one big reveal at
// the end. applyResolve releases anything left over as a safety net.
function queueTerrainDiff(diff) {
  finishTerrainAnim();                       // snap any still-running collapse
  if (!diff) return;
  const { from, values } = diff;
  const old = new Array(values.length);
  for (let i = 0; i < values.length; i++) old[i] = S.terrain[from + i];
  S.terrainAnim = { from, old, target: values.slice(), delays: new Array(values.length).fill(Infinity), t: 0, dur: 0.55 };
}
function releaseTerrainCols(x0, x1) {
  const A = S.terrainAnim; if (!A) return;
  const i0 = Math.max(0, Math.floor(x0 - A.from));
  const i1 = Math.min(A.target.length - 1, Math.ceil(x1 - A.from));
  if (i1 < i0) return;
  const mid = (i0 + i1) / 2;
  for (let i = i0; i <= i1; i++) {
    if (A.delays[i] !== Infinity) continue;
    A.delays[i] = A.t + (Math.abs(i - mid) / Math.max(1, (i1 - i0) / 2)) * 0.12 + Math.random() * 0.06;
  }
}
function releaseAllTerrain() {
  const A = S.terrainAnim; if (!A) return;
  for (let i = 0; i < A.delays.length; i++) {
    if (A.delays[i] === Infinity) A.delays[i] = A.t + Math.random() * 0.08;
  }
}
function startTerrainCollapse(diff) { queueTerrainDiff(diff); releaseAllTerrain(); }
function finishTerrainAnim() {
  const A = S.terrainAnim; if (!A) return;
  for (let i = 0; i < A.target.length; i++) S.terrain[A.from + i] = A.target[i];
  S.terrainAnim = null;
  computeMinY();
}
function stepTerrainAnim(dt) {
  const A = S.terrainAnim; if (!A) return;
  A.t += dt;
  let allDone = true;
  for (let i = 0; i < A.target.length; i++) {
    const lt = (A.t - A.delays[i]) / A.dur;
    if (lt <= 0) { allDone = false; continue; }
    if (lt >= 1) { S.terrain[A.from + i] = A.target[i]; continue; }
    allDone = false;
    const o = A.old[i], tg = A.target[i];
    // dropping ground accelerates like a fall; rising earth eases into place
    const e = tg > o ? lt * lt : 1 - Math.pow(1 - lt, 3);
    S.terrain[A.from + i] = o + (tg - o) * e;
  }
  if (allDone) { S.terrainAnim = null; computeMinY(); }
}

// ---------------------------------------------------------------------------
// Shot animation queue (the camera does NOT follow — it stays on your tank)
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// HP gate. The server resolves a shot instantly and then sends 'turn' 300ms and
// 'dot' 1300ms later on a wall clock — but the client is still replaying the
// flight (playback runs ~3.8x real time; napalm/airstrike take 1s+). Anything
// that lowers a health bar, prints a damage floater or marks a tank destroyed
// must land ON the blast, so it is held here while a shot is in the air and
// flushed the instant that shot detonates.
// ---------------------------------------------------------------------------
function deferHp(fn) {
  if (S.anim && !S.anim.resolved) { S.deferred.push(fn); return; }
  fn();
}
function flushDeferred() {
  if (!S.deferred.length) return;
  const q = S.deferred; S.deferred = [];
  for (const fn of q) fn();
}

function enqueueShot(m) {
  if (m.killcam) startClipRecording();          // the fatal shot gets taped
  S.queue.push(m);
  if (!S.anim) startNextShot();
}

// ---------------------------------------------------------------------------
// Sharing: a painted result card (always available) and a recording of the
// killcam replay (where MediaRecorder + canvas.captureStream exist). The card
// is the growth loop: one tap -> a branded image in the group chat.
// ---------------------------------------------------------------------------
let clipRec = null, clipChunks = [], lastClip = null;
function clipMime() {
  if (!window.MediaRecorder) return null;
  for (const m of ['video/mp4', 'video/webm;codecs=vp9', 'video/webm']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch {}
  }
  return null;
}
function startClipRecording() {
  const mime = clipMime();
  if (!mime || clipRec || typeof canvas.captureStream !== 'function') return;
  try {
    const stream = canvas.captureStream(30);
    clipChunks = []; lastClip = null;
    clipRec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2500000 });
    clipRec.ondataavailable = (e) => { if (e.data && e.data.size) clipChunks.push(e.data); };
    clipRec.onstop = () => {
      if (clipChunks.length) lastClip = new Blob(clipChunks, { type: mime.split(';')[0] });
      clipRec = null;
      const b = $('shareClipBtn'); if (b && lastClip) b.classList.remove('hidden');
    };
    clipRec.start(250);
    setTimeout(stopClipRecording, 12000);       // hard cap — a clip, not a broadcast
  } catch { clipRec = null; }
}
function stopClipRecording() { try { if (clipRec && clipRec.state !== 'inactive') clipRec.stop(); } catch { clipRec = null; } }

async function shareBlob(blob, filename, fallbackName) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Cannons & Canyons', text: 'Cannons & Canyons — play me: https://tanks.abarabrothers.com' }); return; } catch (e) {
      // IN THE APP A SHEET THAT DID NOT SHARE IS THE END OF IT: the download
      // below saves nothing there (exportMyData says why). A sheet the player
      // dismissed is not an error, and any other failure is said plainly.
      if (IS_NATIVE) { if (!e || e.name !== 'AbortError') showToast('That could not be shared.'); return; }
    }
  }
  // And with no share sheet that takes a file, the app says so, rather than
  // clicking a link that saves nothing and calling it saved.
  if (IS_NATIVE) { showToast('Sharing is not available on this device.'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fallbackName || filename;
  document.body.appendChild(a); a.click(); a.remove();
  showToast('Saved — share it anywhere');
}

// Paint the 1200x630 result card: verdict, the standings, and the pitch.
function buildResultCard() {
  const R = S.lastResult || {};
  const c = document.createElement('canvas'); c.width = 1200; c.height = 630;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 630);
  g.addColorStop(0, '#0b1020'); g.addColorStop(0.62, '#182246'); g.addColorStop(1, '#3a2a48');
  x.fillStyle = g; x.fillRect(0, 0, 1200, 630);
  x.fillStyle = '#ffb45a';                                     // low sun
  x.fillRect(920, 340, 150, 8); x.fillRect(940, 358, 110, 6); x.fillRect(958, 372, 74, 5);
  x.fillStyle = '#131c38';                                     // far mesas
  x.beginPath(); x.moveTo(0, 630); x.lineTo(0, 470); x.lineTo(170, 470); x.lineTo(230, 380); x.lineTo(330, 380); x.lineTo(390, 470); x.lineTo(560, 470); x.lineTo(640, 350); x.lineTo(760, 350); x.lineTo(830, 470); x.lineTo(1040, 470); x.lineTo(1100, 410); x.lineTo(1200, 410); x.lineTo(1200, 630); x.closePath(); x.fill();
  x.fillStyle = '#0d1329';                                     // near rim
  x.beginPath(); x.moveTo(0, 630); x.lineTo(0, 560); x.lineTo(300, 560); x.lineTo(360, 510); x.lineTo(520, 510); x.lineTo(580, 560); x.lineTo(1200, 560); x.lineTo(1200, 630); x.closePath(); x.fill();
  x.textAlign = 'left';
  x.fillStyle = '#ff9d3d';
  x.font = '900 34px system-ui, sans-serif';
  x.fillText('CANYONS & CANNONS', 64, 88);
  x.fillStyle = R.win ? '#3ce88f' : '#ff6b6b';
  x.font = '900 92px system-ui, sans-serif';
  x.fillText(R.title || 'BATTLE COMPLETE', 60, 200);
  x.fillStyle = '#aeb9d6';
  x.font = '600 30px system-ui, sans-serif';
  x.fillText(R.subtitle || '', 64, 250);
  // standings
  x.font = '700 34px system-ui, sans-serif';
  let yy = 330;
  for (const line of (R.lines || []).slice(0, 4)) {
    x.fillStyle = line.me ? '#54c8ff' : '#e8ecf5';
    x.fillText(line.text, 64, yy);
    yy += 52;
  }
  x.fillStyle = '#ffd23f';
  x.font = '700 26px system-ui, sans-serif';
  if (R.statLine) x.fillText(R.statLine, 64, 560);
  x.fillStyle = '#8a93a8';
  x.textAlign = 'right';
  x.font = '700 28px system-ui, sans-serif';
  x.fillText('play me — tanks.abarabrothers.com', 1140, 600);
  return c;
}

// ---------------------------------------------------------------------------
// KILLCAM. The server flags the fatal shot (`m.killcam`); the last stretch of
// that projectile's flight plays in slow motion, the camera tightens onto the
// impact, letterbox bars close in, and only when the bars retract does the
// game-over overlay get released. Both players receive the same flag, so both
// watch the same killcam — it is broadcast state, not a local guess.
// The time scale multiplies the BATTLEFIELD dt only; the bars, the camera ease
// and the phase machine all run on real dt so they can never stall.
// ---------------------------------------------------------------------------
const KC = {
  lead: 46,     // path samples of run-in before impact (~1.5s real once ramped)
  min: 0.15,    // slowest time scale
  in: 0.30,     // bars slide in            (real seconds)
  hold: 2.30,   // crawl over the detonation (real seconds) — savour the kill
  out: 0.65,    // bars retract + time ramps back to 1 (real seconds)
  zoom: 2.6,    // camera tightening vs the aim baseline
};

function startKillcam(kc) {
  if (!kc || S.killcam) return;
  // Reduced motion: skip it entirely. This is a ~3.25 s camera move that zooms
  // 2.6x, slows time, slides letterbox bars in and refuses input throughout —
  // the single largest piece of involuntary motion in the game.
  //
  // Safe to skip because it is NOT load-bearing for the game-over overlay,
  // despite `stepKillcam` containing a release for `pendingOver`. That release
  // is the edge case (DoT kills, where no shot animation is left to hand off);
  // the normal path is `startNextShot()`, which releases the overlay when the
  // shot queue drains. With `S.killcam` null the frame is never held
  // (`if (S.killcam && …) return`), so the queue drains as usual and the
  // overlay arrives — just without the slow-motion. Verified, not assumed.
  if (!MOTION_OK) return;
  S.killcam = { seat: kc.seat, pi: kc.proj, x: kc.x, y: kc.y, phase: 'idle', t: 0, pt: 0, mix: 0 };
}
function clearKillcam() {
  S.killcam = null;
  const g = $('game'); if (g) g.classList.remove('killcam', 'killcam-hold');
}

// Tap to skip. Returns true if a killcam was running, so the caller can swallow
// the tap instead of letting it start an aim drag on the way out.
//
// It does NOT tear the killcam down: it fast-forwards to the end of the 'out'
// phase and lets the phase machine finish normally on the next tick. That keeps
// a single completion path — including the `pendingOver` release that a DoT kill
// depends on, and the `$('game').classList.remove('killcam')` that restores the
// HUD. Calling clearKillcam() here instead would skip both and could strand the
// game-over overlay on exactly the kind of kill that ends a match.
function skipKillcam() {
  const K = S.killcam;
  if (!K || K.phase === 'done') return false;
  K.phase = 'out';
  K.pt = KC.out;          // the next stepKillcam() tick runs the real ending
  return true;
}

// Battlefield time scale. 1 everywhere except inside a killcam.
function killcamScale() {
  const K = S.killcam; if (!K) return 1;
  if (K.phase === 'idle' || K.phase === 'done') return 1;
  if (K.phase === 'hold') return KC.min;
  if (K.phase === 'out') return KC.min + (1 - KC.min) * easeOut3(K.pt / KC.out);
  const A = S.anim, pr = A && A.projectiles[K.pi];
  if (!pr) return KC.min;
  const lead = Math.min(KC.lead, Math.max(6, pr.path.length - 1));
  const togo = (pr.path.length - 1) - (A.elapsed - pr.delay);   // samples left to impact
  const f = clamp01(togo / lead);                                // 1 far → 0 at impact
  return KC.min + (1 - KC.min) * f * f;                          // ease 1.00 → 0.15
}

// Real-time phase machine + bar/camera mix. Called with UNSCALED dt.
function stepKillcam(dt) {
  const K = S.killcam; if (!K || K.phase === 'done') return;
  const A = S.anim;
  if (K.phase === 'idle') {
    const pr = A && A.projectiles[K.pi];
    if (!pr) return;
    const lead = Math.min(KC.lead, Math.max(6, pr.path.length - 1));
    if ((pr.path.length - 1) - (A.elapsed - pr.delay) > lead && !pr.done) return;
    K.phase = 'run'; K.t = 0;
    $('game').classList.add('killcam');
    addFlash(0.18);                                // a beat of white as time bends
    Audio.killcam();
    if (navigator.vibrate) navigator.vibrate([12, 60, 12]);
  }
  K.t += dt;
  if (K.phase === 'run') {
    K.mix = easeOut3(K.t / KC.in);
    const pr = A && A.projectiles[K.pi];
    if (!A || !pr || pr.exploded || pr.done) { K.phase = 'hold'; K.pt = 0; }
  } else if (K.phase === 'hold') {
    // 'hold' is the beat after the detonation — the right moment to offer the
    // skip, and the reason the hint is phase-driven rather than time-delayed.
    K.mix = 1; K.pt += dt;
    $('game').classList.add('killcam-hold');
    const settled = !S.anim || S.anim.projectiles.every(p => p.done);
    if (K.pt >= KC.hold && (settled || K.pt > KC.hold + 2)) { K.phase = 'out'; K.pt = 0; }
  } else if (K.phase === 'out') {
    K.pt += dt;
    K.mix = 1 - easeOut3(K.pt / KC.out);
    if (K.pt >= KC.out) {
      K.phase = 'done'; K.mix = 0;
      $('game').classList.remove('killcam', 'killcam-hold');
      // No shot animation left to hand off through startNextShot (DoT/edge cases):
      // release the overlay here instead. The shell path releases in startNextShot.
      if (!S.anim && !S.queue.length && S.pendingOver) {
        const o = S.pendingOver; S.pendingOver = null; onGameOver(o);
      }
    }
  }
}

function startNextShot() {
  const m = S.queue.shift();
  if (!m) {
    flushDeferred();          // nothing left in the air — never strand held HP
    updateDock();
    if (S.pendingOver) { const o = S.pendingOver; S.pendingOver = null; onGameOver(o); }
    return;
  }
  S.plane = null;             // any previous delivery run is over
  // `from` is the path index a projectile becomes VISIBLE at. 0 for everything
  // except Air Strike bombs, whose long fall starts far above the frame.
  const projectiles = m.projectiles.map(p => ({ path: p.path, det: p.det, delay: p.delay || 0, from: 0, beacon: !!p.beacon, pos: 0, done: false, exploded: false, trail: [] }));
  // Which impact owns the damage. `hp`, `damage`, `terrainDiff` and `tanks` are
  // ONE aggregate for the whole salvo (game-core sums every sub-blast into
  // damageDealt and settles the terrain once), so there is no per-bomblet split
  // on the wire and the client must never invent one. The payload therefore
  // lands on the LAST projectile that actually detonates — a shell that flew off
  // the map owns nothing.
  let lastDet = -1, lastEnd = -Infinity;
  for (let i = 0; i < projectiles.length; i++) {
    const pr = projectiles[i];
    if (!pr.det) continue;
    const end = pr.delay + Math.max(0, pr.path.length - 1);
    if (end >= lastEnd) { lastEnd = end; lastDet = i; }
  }
  S.anim = { m, elapsed: 0, projectiles, lastDet, settleTimer: 0, resolved: false, strike: null };
  queueTerrainDiff(m.terrainDiff);   // craters release under each detonation
  armAirstrike(S.anim, m);    // slow-motion window + the delivery aircraft
  muzzleBlast(m.by);          // barrel recoil + flash out of the cannon
  Audio.fire();
  // Server-flagged final blow. Armed now, but it stays dormant (phase 'idle',
  // scale 1) until the shell is KC.lead samples from impact.
  if (m.killcam && m.projectiles[m.killcam.proj]) startKillcam(m.killcam);
  updateDock();
}

// One path point = 1/30 s of simulated flight (game-core: DT 1/120, SAMPLE_EVERY 4),
// so 115 points/s replays the world at ~3.8x real time.
const PLAYBACK = 115;      // path points per second — normal shots
const STRIKE_RATE = 42;    // ...during an Air Strike bomb run (~1.4x real time)
const STRIKE_RAMP = 16;    // points over which playback eases down into it

// Playback speed for THIS frame. Only the Air Strike bends it: the beacon shell
// arcs at full speed, then the shot tucks into slow motion as the beacon lands so
// the bomber and the falling stick are actually readable. Everything keyed off
// A.elapsed (delays, projectile positions) stays consistent automatically.
function playbackRate(A) {
  const st = A.strike; if (!st) return PLAYBACK;
  const k = clamp01((A.elapsed - (st.slowAt - STRIKE_RAMP)) / STRIKE_RAMP);
  return PLAYBACK + (STRIKE_RATE - PLAYBACK) * (k * k * (3 - 2 * k));   // smoothstep
}

function advanceAnim(dt) {
  const A = S.anim; if (!A) return;
  A.elapsed += playbackRate(A) * dt;
  let allDone = true, resolveNow = false;
  for (let i = 0; i < A.projectiles.length; i++) {
    const pr = A.projectiles[i];
    if (pr.done) continue;
    const local = A.elapsed - pr.delay;
    if (local < pr.from) { allDone = false; continue; }
    if (local >= pr.path.length - 1) {
      pr.pos = pr.path.length - 1; pr.done = true;
      if (pr.det && !pr.exploded) {
        detonate(pr.det, pr.beacon); pr.exploded = true;
        if (i === A.lastDet) resolveNow = true;
      }
    } else { pr.pos = local; allDone = false; }
  }
  // Damage lands ON the last blast, not on a timer. Run it after the loop so
  // every detonation in this frame still reads the pre-collapse terrain, then
  // release anything ('dot' / 'turn' / 'forfeit') that arrived mid-flight.
  if (resolveNow && !A.resolved) { applyResolve(A.m); A.resolved = true; flushDeferred(); }
  if (allDone) {
    A.settleTimer += dt;
    // Fallback: a shot where NOTHING detonated (every shell left the map) still
    // has to apply its payload, and held HP must never be stranded. During a
    // killcam, resolve on the impact frame so the kill registers DURING the slow
    // motion — settleTimer runs on scaled dt and would otherwise crawl.
    if (!A.resolved && (S.killcam || A.settleTimer > 0.22)) { applyResolve(A.m); A.resolved = true; flushDeferred(); }
    if (S.killcam && S.killcam.phase !== 'done') return;   // the killcam holds the frame
    if (A.settleTimer > 0.6) { S.anim = null; startNextShot(); }
  }
}

// How a blast detonate() draws is felt and heard, for the length of one
// WB_HOST.fx.blast call; null everywhere else, which is every turn-based blast
// exactly as it always was. {quiet} keeps another player's blast in a World
// Boss fight from flashing, shaking or buzzing; {vol} is its boom's volume
// (0 plays none: the fight pools its booms, spec 6.7).
let blastOpts = null;
function boomFor(r) {
  if (!blastOpts) Audio.boom(r);
  else if (blastOpts.vol > 0) Audio.boom(r, blastOpts.vol);
}

function detonate(det, beacon) {
  // The Air Strike's target beacon is a SMOKE SIGNAL, not a warhead: it marks
  // the spot for the plane and does nothing else. It must return BEFORE the
  // terrain release below — the bombs land within ~560 units of it and the
  // release radius is 700, so freeing terrain here collapsed the whole target
  // area the moment the marker landed, long before a single bomb arrived.
  if (beacon) { if (det && Number.isFinite(det.x)) markerSmoke(det); return; }
  // This blast frees its own patch of the queued terrain change — the ground
  // breaks where and WHEN each bomb lands.
  if (det && Number.isFinite(det.x)) {
    const relR = Math.max(700, (det.r || 0) * 1.3 + 200);
    releaseTerrainCols(det.x - relR, det.x + relR);
  }
  // Teleport: no blast at all — the whole event IS the warp. Handled first so a
  // teleport det never falls into the round-particle burst-puff branch below.
  if (det.tp) { startWarp(det.tp); return; }
  // Seismic Slam: no fireball — the EARTH convulses. Ground rings, rock chunks
  // and a set of dust pillars via S.quakes; drawQuakes renders the columns.
  if (S.anim && S.anim.m && S.anim.m.weapon === 'b_quake') {
    S.rings.push({ x: det.x, y: det.y, r: det.r * 0.08, rMax: det.r * 2.6, age: 0, life: 0.75, color: '#c98a4b' });
    S.rings.push({ x: det.x, y: det.y, r: det.r * 0.05, rMax: det.r * 1.5, age: 0, life: 0.5, color: '#ffd9a0' });
    S.quakes.push({ x: det.x, y: det.y, r: det.r, age: 0, life: 0.95 });
    for (let k = 0; k < 30; k++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.9, sp = 300 + Math.random() * 900;
      S.particles.push({ x: det.x + (Math.random() - 0.5) * det.r * 0.8, y: det.y,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.5 + Math.random() * 0.5, age: 0,
        r: 2.2 + Math.random() * 3, g: 1.6, shape: 'rect', color: k % 3 ? '#7a5f3c' : '#4d3b22' });
    }
    S.shake = Math.max(S.shake, 26);
    boomFor(det.r);
    return;
  }
  if (det.kind === 'none' && det.r < 30 && !det.hz) { // burst puff / beacon flare
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2, sp = 120 + Math.random() * 200;
      S.particles.push({ x: det.x, y: det.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0.4, age: 0, r: 2.2, shape: 'spark', color: det.color });
    }
    S.rings.push({ x: det.x, y: det.y, r: 20, rMax: 160, age: 0, life: 0.4, color: det.color });
    return;
  }
  // The four lines a blast is FELT by (the flash, the haptic, the shake and
  // the buzz) run for every blast in every turn-based mode, and in a World
  // Boss fight only for your own: another player's blast there is quiet
  // (blastOpts.quiet, set by WB_HOST.fx.blast), so fifty players firing never
  // keep the screen flashing or shaking (spec 6.2, 6.7).
  const felt = !blastOpts || !blastOpts.quiet;
  if (felt) addFlash((det.r / 500) * 0.35);
  if (felt && window.Bay && window.Bay.haptic) window.Bay.haptic(det.r);   // Launch Bay: haptics pref
  if (felt) S.shake = Math.min(8, S.shake + det.r / 130);   // just a little kick on impact
  S.rings.push({ x: det.x, y: det.y, r: det.r * 0.3, rMax: det.r * 2.2, age: 0, life: 0.5, color: det.color });
  S.rings.push({ x: det.x, y: det.y, r: det.r * 0.15, rMax: det.r * 1.4, age: 0, life: 0.32, color: '#fff2c0' });
  boomFor(det.r);
  if (felt && navigator.vibrate) navigator.vibrate(Math.min(80, det.r / 6));
  // Tactical Nuke: the blast also raises a mushroom cloud. It runs on its OWN
  // clock in S.mush, so it long outlives this shot's animation without holding
  // up the turn handover (nothing in myTurn()/advanceAnim reads S.mush).
  if (isNukeDet(det)) startMushroom(det);
  // fireball flash particles (weapon-coloured)
  const base = det.hz === 'gas' ? '#9dde4b' : det.kind === 'dirt' || det.kind === 'wall' ? '#8a5a2b' : det.color;
  const n = Math.round(8 + det.r / 60);
  for (let i = 0; i < n; i++) {
    const ang = Math.random() * Math.PI * 2;
    const sp = (0.4 + Math.random()) * det.r * 3.0;
    // Fireball: a few soft discs for mass (back layer) plus bright sparks in front.
    const spark = i % 2 === 0;
    S.particles.push({
      x: det.x, y: det.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - det.r * 1.1,
      life: 0.5 + Math.random() * 0.5, age: 0,
      r: spark ? 2 + Math.random() * 2.4 : 9 + Math.random() * (det.r / 22),
      shape: spark ? 'spark' : undefined,
      color: base,
    });
  }
  // Terrain debris — the soil itself blows out. TOPSOIL is loose: lots of
  // small green/grass clods that launch fast and scatter far. DEEP SOIL is
  // dense: fewer, bigger, darker chunks that barely clear the rim and slam
  // back down under heavier gravity.
  if (det.kind === 'crater' || det.kind === 'dirt' || det.kind === 'wall') {
    const gy = surfaceAt(det.x);
    const topsoil = ['#a6d878', '#6fb04a', '#5da23a'];
    const deep = ['#6b5a34', '#4a3a24', '#2e2213'];
    const nTop = Math.min(46, Math.round(12 + det.r / 22));
    for (let i = 0; i < nTop; i++) {
      const ang = -Math.PI * (0.16 + Math.random() * 0.68);          // upward fan
      const sp = (0.9 + Math.random() * 1.1) * det.r * 3.4;          // loose — flies far
      S.particles.push({
        x: det.x + (Math.random() - 0.5) * det.r * 0.9, y: gy - 4,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 0.8 + Math.random() * 0.7, age: 0,
        r: 5 + Math.random() * 5, g: 0.85, shape: 'rect',
        color: topsoil[(Math.random() * topsoil.length) | 0],
      });
    }
    const nDeep = Math.min(26, Math.round(6 + det.r / 45));
    for (let i = 0; i < nDeep; i++) {
      const ang = -Math.PI * (0.28 + Math.random() * 0.44);          // steeper, shorter throw
      const sp = (0.5 + Math.random() * 0.6) * det.r * 2.1;          // dense — doesn't travel
      S.particles.push({
        x: det.x + (Math.random() - 0.5) * det.r * 0.6, y: gy + det.r * 0.25,
        vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp,
        life: 0.6 + Math.random() * 0.45, age: 0,
        r: 13 + Math.random() * 12, g: 1.35, shape: 'rect',
        color: deep[(Math.random() * deep.length) | 0],
      });
    }
    for (let i = 0; i < 5; i++) { // hanging dust
      S.particles.push({
        x: det.x + (Math.random() - 0.5) * det.r, y: gy - det.r * 0.15,
        vx: (Math.random() - 0.5) * 90, vy: -60 - Math.random() * 80,
        life: 1.3 + Math.random() * 0.8, age: 0, r: 20 + Math.random() * (det.r / 10),
        g: 0.12, color: 'rgba(150,125,88,0.35)',
      });
    }
  }
  for (let i = 0; i < 6; i++) { // rising smoke
    S.particles.push({ x: det.x + (Math.random() - 0.5) * det.r, y: det.y, vx: (Math.random() - 0.5) * 120, vy: -160 - Math.random() * 200, life: 1.0 + Math.random() * 0.7, age: 0, r: 16 + Math.random() * (det.r / 9), g: 0.1, color: 'rgba(60,60,70,0.6)' });
  }
}

// The Air Strike marker: coloured smoke boiling off the ground where the
// beacon struck, so the target reads for the whole run-in. Deliberately no
// flash, no ring, no debris — nothing here is an impact.
function markerSmoke(det) {
  const gy = surfaceAt(det.x);
  for (let i = 0; i < 16; i++) {
    const t = i / 16;
    S.particles.push({
      x: det.x + (Math.random() - 0.5) * 180, y: gy - Math.random() * 60,
      vx: (Math.random() - 0.5) * 90, vy: -150 - Math.random() * 190,
      life: 1.5 + Math.random() * 1.1, age: 0, r: 12 + Math.random() * 16, g: 0.06,
      color: t < 0.45 ? 'rgba(235,238,245,0.5)' : 'rgba(120,132,150,0.45)',
    });
  }
  // a few bright motes so the marker catches the eye without reading as a blast
  for (let i = 0; i < 7; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.5, sp = 90 + Math.random() * 190;
    S.particles.push({ x: det.x, y: gy - 12, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      life: 0.5 + Math.random() * 0.4, age: 0, r: 1.9, g: 0.5, shape: 'spark', color: '#9fd8ff' });
  }
  Audio.boom(90);                       // a soft thud, not a detonation
}

function applyResolve(m) {
  trackMyShot(m);
  if (m.terrainDiff) {
    if (!S.terrainAnim) queueTerrainDiff(m.terrainDiff);   // direct path (no replay queued it)
    releaseAllTerrain();                                   // free whatever no blast claimed
  }
  S.tanks = m.tanks.map(t => ({ x: t.x, y: t.y }));
  // GOLF: your ball has come to rest — drop any flag-marker pan, or the camera
  // (your tank + S.panX) would frame cup + shot length instead of your new lie.
  // panToCup() is tank-relative by design; the pan buttons and pinch share the
  // same offset and are cleared with it. The opponent's stroke leaves yours.
  if (S.mode === 'golf' && m.by === S.you) S.panX = 0;
  // HP only ever falls within a match — take the min so a burn 'dot' that
  // already arrived can't be undone by this (higher) pre-burn snapshot.
  S.hp = (m.hp || S.hp).map((h, i) => Math.min(S.hp[i] ?? h, h));
  // Apply elimination HERE, in animation order — never from an out-of-band message,
  // or the scoreboard shows a kill while the shell is still in the air.
  if (m.alive) {
    for (let i = 0; i < m.alive.length; i++) {
      if (m.alive[i] === false && S.alive[i] !== false) {
        S.alive[i] = false;
        showToast(`${S.names[i]} destroyed!`);
        if (i !== S.you && S.anim && S.anim.m && S.anim.m.by === S.you) trackMyKill(i);
      }
    }
  }
  S.hazards = m.hazards || [];
  if (m.scorch) S.scorch = m.scorch;
  if (m.props) S.props = m.props;
  if (m.ruins) S.ruins = m.ruins;
  if (m.shield) S.shield = m.shield.slice();
  if (m.shieldPop) for (let i = 0; i < m.shieldPop.length; i++) {
    if (m.shieldPop[i] && S.tanks[i]) S.floaters.push({ x: S.tanks[i].x, y: S.tanks[i].y - 430, text: 'SHIELD DOWN', age: 0, life: 1.4, color: '#54c8ff' });
  }
  // Chain-detonating props: play each explosion as its own staggered blast.
  if (m.propEvents && m.propEvents.length) {
    for (let k = 0; k < m.propEvents.length; k++) {
      const ev = m.propEvents[k];
      S.chainQueue.push({
        at: performance.now() + 130 * (k + 1),
        det: { x: ev.x, y: ev.y - 60, r: ev.kind === 'barrel' ? 640 : 560, kind: 'crater',
               color: ev.kind === 'barrel' ? '#ff8a3d' : '#aeb9c9', hz: null },
      });
    }
  }
  if (m.ammoSeat === S.you && m.ammo) S.ammo = m.ammo;
  if (m.golf) {
    S.golf = { ...(S.golf || {}), ...m.golf };
    const t = S.tanks[m.golf.noteSeat];
    const NOTES = { holed: 'SUNK IT!', hazard: 'HAZARD +1', oob: 'OUT OF BOUNDS +1', capped: 'PICKED UP', water: 'IN THE WATER — DROP +1' };
    // Out of bounds is said on the banner, in the same words, instead of in a
    // floater over the tank (see showOBBanner). Every other note keeps its floater.
    if (m.golf.note === 'oob') showOBBanner(NOTES.oob, m.golf.noteSeat, !!(m.golf.done && m.golf.done[m.golf.noteSeat]));
    else if (m.golf.note && t) S.floaters.push({ x: t.x, y: t.y - 420, text: NOTES[m.golf.note] || '', age: 0, life: 1.8, color: m.golf.note === 'holed' ? '#b6ff5a' : '#ffd23f' });
    // A splash SELLS the ruling: white spray + blue droplets where the replay
    // path ends (integrate parks the final point ON the waterline). Sparks and
    // rects only — round particles are banned from the front layer.
    if (m.golf.note === 'water') {
      const pr = m.projectiles && m.projectiles[0];
      const tip = pr && pr.path && pr.path.length ? pr.path[pr.path.length - 1] : null;
      if (tip) {
        for (let i = 0; i < 14; i++) {
          S.particles.push({
            x: tip[0] + (Math.random() - 0.5) * 260, y: tip[1] - Math.random() * 60,
            vx: (Math.random() - 0.5) * 900, vy: -400 - Math.random() * 900,
            life: 0.5 + Math.random() * 0.4, age: 0, r: 1.6 + Math.random() * 1.6,
            g: 1.15, shape: i % 3 ? 'spark' : 'rect',
            color: i % 2 ? '#bfe4ff' : '#e8f6ff',
          });
        }
      }
    }
    if (m.golf.note === 'holed' && m.golf.noteSeat === S.you && m.golf.strokes && m.golf.strokes[S.you] === 1) { PROF.aces++; award('ace'); saveProf(); }
  }
  updateHud(); buildWeaponStrip();
  for (let i = 0; i < S.n; i++) {
    const blast = (m.damage && m.damage[i]) || 0;
    const dot = (m.hazardDamage && m.hazardDamage[i]) || 0;
    if (blast > 0) S.floaters.push({ x: S.tanks[i].x, y: S.tanks[i].y - 160, text: `-${blast}`, age: 0, life: 1.3, color: '#ff6b6b' });
    if (dot > 0) S.floaters.push({ x: S.tanks[i].x, y: S.tanks[i].y - 320, text: `-${dot}`, age: 0, life: 1.3, color: '#ff8a3d' });
  }
}

// A tick of the real-time fire/toxic burn (server 'dot' message). The first tick
// is broadcast 1.3s after the shot resolved — often while the client is still
// replaying it — and its `hp` already includes the BLAST damage, so applying it
// on arrival is what makes the bar drop before impact. Gate it.
function applyCrateTaken(m) {
  if (m.how === 'shot' && m.seat === S.you) award('robber');
  S.crates = S.crates.filter(c => c.id !== m.id);
  if (m.hp) S.hp = m.hp.slice();             // pickups can RAISE health (repair) — trust the server
  if (m.shield) S.shield = m.shield.slice();
  if (m.ammoSeat === S.you && m.ammo) { S.ammo = m.ammo; buildWeaponStrip(); }
  const t = S.tanks[m.seat];
  if (t) S.floaters.push({ x: t.x, y: t.y - 380, text: (m.how === 'shot' ? 'CRACKED OPEN: ' : 'SUPPLIES: ') + (m.detail || m.kind.toUpperCase()), age: 0, life: 1.6, color: '#ffd23f' });
  updateHud();
}

function applyDot(m) { deferHp(() => applyDotNow(m)); }
function applyDotNow(m) {
  // Fire ticks carry the live hazard list so a blaze that has burned out (6s)
  // vanishes here instead of lingering until the next shot lands.
  if (m.hazards) S.hazards = m.hazards;
  if (m.hp) S.hp = m.hp.map((h, i) => Math.min(S.hp[i], h));
  if (m.alive) {
    for (let i = 0; i < m.alive.length; i++) {
      if (m.alive[i] === false && S.alive[i] !== false) {
        S.alive[i] = false;
        showToast(`${S.names[i]} destroyed!`);
        if (i !== S.you && S.biome === 'volcanic' && S.tanks[i] && S.lavaY && S.tanks[i].y >= S.lavaY - 320) award('melt');
      }
    }
  }
  updateHud();
  for (let i = 0; i < S.n; i++) {
    const d = (m.damage && m.damage[i]) || 0;
    if (d <= 0) continue;
    S.floaters.push({ x: S.tanks[i].x, y: S.tanks[i].y - 200, text: `-${d}`, age: 0, life: 1.1, color: '#ff8a3d' });
    for (let k = 0; k < 7; k++) {   // sparks, not blobs — the tank stays visible while it cooks
      S.particles.push({
        x: S.tanks[i].x + (Math.random() - 0.5) * 70, y: S.tanks[i].y - 10,
        vx: (Math.random() - 0.5) * 50, vy: -120 - Math.random() * 120,
        life: 0.5 + Math.random() * 0.4, age: 0, r: 1.8 + Math.random() * 2, g: 0.05,
        shape: 'spark',
        color: Math.random() < 0.6 ? 'rgba(255,170,60,0.95)' : 'rgba(255,90,35,0.9)',
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Teleport warp. The firing tank shreds into horizontal slices at the old spot,
// streaks across as a tapered beam, and reassembles at the landing spot.
// Deliberately NO round particles anywhere: slices, shards, chevrons, diamonds.
// The tank artwork itself is NEVER touched — drawTank() is called unmodified
// inside clips/transforms.
// ---------------------------------------------------------------------------
const WARP_SLICES = 9;
const WARP_T = { outEnd: 0.36, beam0: 0.22, beam1: 0.60, in0: 0.44, dur: 1.00 };
const WARP_HOT = '#c86bff', WARP_COOL = '#6be7ff';
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const easeOut3 = (v) => 1 - Math.pow(1 - clamp01(v), 3);

function startWarp(tp) {
  const [fx, fy] = tp.from, [tx, ty] = tp.to;
  S.warp = { seat: tp.seat, fx, fy, tx, ty, lava: !!tp.lava, fizzle: !!tp.fizzle, t: 0, dur: WARP_T.dur, sOut: false, sIn: false };
  S.shake = Math.min(8, S.shake + 3);
  Audio.warp();
  if (navigator.vibrate) navigator.vibrate([18, 40, 26]);
  if (tp.lava) S.floaters.push({ x: tx, y: ty - 340, text: 'LAVA!', age: 0, life: 1.7, color: '#ff8a3d' });
  if (tp.fizzle) S.floaters.push({ x: fx, y: fy - 300, text: 'BLOCKED', age: 0, life: 1.4, color: '#aeb9d6' });
}

function stepWarp(dt) {
  const W = S.warp; if (!W) return;
  W.t += dt;
  if (!W.sOut && W.t > 0.05) { W.sOut = true; warpShards(W.fx, W.fy, -1); }
  if (!W.sIn && W.t > WARP_T.in0 + 0.06) {
    W.sIn = true; warpShards(W.tx, W.ty, 1); S.shake = Math.min(8, S.shake + 2.5);
  }
  if (W.t >= W.dur) S.warp = null;
}

// Angular chips only — shape:'rect' so drawParticles takes its square branch.
function warpShards(x, y, sign) {
  for (let k = 0; k < 26; k++) {
    const a = -Math.PI * (0.12 + Math.random() * 0.76);
    const sp = 420 + Math.random() * 1500;
    S.particles.push({
      x: x + (Math.random() - 0.5) * 150, y: y - 30 - Math.random() * 240,
      vx: Math.cos(a) * sp * (0.4 + Math.random()) + sign * 260,
      vy: Math.sin(a) * sp,
      life: 0.35 + Math.random() * 0.5, age: 0,
      r: 8 + Math.random() * 14, g: 0.25, shape: 'rect',
      color: k % 3 === 0 ? '#ffffff' : (k % 3 === 1 ? WARP_HOT : WARP_COOL),
    });
  }
}

// Wraps drawTank() for the warping seat. Never modifies it.
function drawTankWarped(i) {
  const W = S.warp;
  if (!W || W.seat !== i || W.t >= W.dur) { drawTank(i); return; }
  const outK = 1 - clamp01(W.t / WARP_T.outEnd);                          // 1 → 0
  const inK = clamp01((W.t - WARP_T.in0) / (W.dur - WARP_T.in0));         // 0 → 1
  if (outK > 0) sliceTank(i, W.fx, 1 - outK, outK, -1);                   // shred apart
  if (inK > 0) sliceTank(i, W.tx, 1 - inK, inK, 1);                       // converge back
}

// Draw the tank clipped into horizontal bands that shear apart. `shred` 0 =
// intact, 1 = fully torn. Temporarily points S.tanks[i] at the end of the warp
// being drawn — tankScreen() derives y from surfaceAt(x), so x alone is enough.
function sliceTank(i, worldX, shred, fade, sign) {
  const real = S.tanks[i];
  S.tanks[i] = { x: worldX, y: surfaceAt(worldX) };
  const { sx, sy, r } = tankScreen(i);
  const top = sy - r * 3.0, bot = sy + r * 0.9;
  const band = (bot - top) / WARP_SLICES;
  for (let k = 0; k < WARP_SLICES; k++) {
    const f = k / (WARP_SLICES - 1);
    const lag = clamp01((shred - f * 0.30) / 0.70);
    const jitter = 0.35 + ((k * 7919) % 100) / 100;     // stable per-slice, no RNG flicker
    ctx.save();
    ctx.beginPath(); ctx.rect(-64, top + k * band, view.cssW + 128, band + 1); ctx.clip();
    ctx.globalAlpha = Math.max(0, fade * (1 - lag * 0.9));
    ctx.translate(sign * lag * lag * r * 11 * jitter, lag * r * 0.5 * (k % 2 ? 1 : -1));
    drawTank(i);
    ctx.restore();
  }
  ctx.globalAlpha = 0.85 * fade;                        // hard scan line on the shred front
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(sx - r * 2.0, top + shred * (bot - top) - Math.max(1, r * 0.10), r * 4.0, Math.max(1.5, r * 0.20));
  ctx.globalAlpha = 1;
  S.tanks[i] = real;
}

function drawWarp() {
  const W = S.warp; if (!W || W.t >= W.dur) return;
  const t = W.t;
  const r = TANK_R * cam.zoom;                          // world-scale: sprite == hitbox at every zoom
  const ax = wx2s(W.fx), ayG = wy2s(surfaceAt(W.fx)), ay = ayG - r * 1.1;
  const bx = wx2s(W.tx), byG = wy2s(surfaceAt(W.tx)), by = byG - r * 1.1;

  // 1. Vertical light columns — rect gradients, one opening at each end.
  const column = (cx, gy, k, tint) => {
    if (k <= 0.001) return;
    const h = r * 7.5 * k, w = Math.max(1.5, r * 0.34 * k);
    const g = ctx.createLinearGradient(0, gy - h, 0, gy + r * 0.6);
    g.addColorStop(0, 'rgba(200,107,255,0)');
    g.addColorStop(0.35, tint);
    g.addColorStop(1, 'rgba(255,255,255,0.95)');
    ctx.globalAlpha = 0.85 * k; ctx.fillStyle = g;
    ctx.fillRect(cx - w / 2, gy - h, w, h + r * 0.6);
    ctx.globalAlpha = 1;
  };
  column(ax, ayG, Math.sin(Math.PI * clamp01(t / WARP_T.outEnd)), 'rgba(200,107,255,0.9)');
  column(bx, byG, Math.sin(Math.PI * clamp01((t - WARP_T.in0) / (W.dur - WARP_T.in0))), 'rgba(107,231,255,0.9)');

  // 2. The transit beam — a tapered lozenge, sharp at both ends, plus chevrons.
  const bt = clamp01((t - WARP_T.beam0) / (WARP_T.beam1 - WARP_T.beam0));
  if (bt > 0 && bt < 1 && !W.fizzle) {
    const head = easeOut3(bt), tail = easeOut3(bt - 0.34);
    const hx = ax + (bx - ax) * head, hy = ay + (by - ay) * head;
    const px = ax + (bx - ax) * tail, py = ay + (by - ay) * tail;
    const dx = hx - px, dy = hy - py, L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L, ux = dx / L, uy = dy / L;
    const th = r * 0.9 * Math.sin(Math.PI * bt);
    ctx.globalAlpha = 0.9;
    for (const [wid, col] of [[th, WARP_HOT], [th * 0.42, '#ffffff']]) {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(px + nx * wid + dx * 0.30, py + ny * wid + dy * 0.30);
      ctx.lineTo(px, py);
      ctx.lineTo(px - nx * wid + dx * 0.30, py - ny * wid + dy * 0.30);
      ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = WARP_COOL; ctx.lineWidth = Math.max(1.5, r * 0.16); ctx.lineCap = 'round';
    for (let k = 0; k < 4; k++) {
      const f = head - k * 0.09; if (f <= tail) continue;
      const cx = ax + (bx - ax) * f, cy = ay + (by - ay) * f, s = r * 0.85;
      ctx.globalAlpha = 0.75 - k * 0.15;
      ctx.beginPath();
      ctx.moveTo(cx - ux * s + nx * s, cy - uy * s + ny * s);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx - ux * s - nx * s, cy - uy * s - ny * s);
      ctx.stroke();
    }
    ctx.lineCap = 'butt'; ctx.globalAlpha = 1;
  }

  // 3. Diamond shockwaves — the angular stand-in for S.rings' circles.
  const diamond = (cx, cy, k, col) => {
    if (k <= 0 || k >= 1) return;
    const rad = r * (0.6 + k * 5.2), fadeK = 1 - k;
    ctx.globalAlpha = fadeK * 0.8;
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.5, r * 0.18 * fadeK);
    ctx.beginPath();
    ctx.moveTo(cx, cy - rad * 1.25); ctx.lineTo(cx + rad, cy);
    ctx.lineTo(cx, cy + rad * 0.55); ctx.lineTo(cx - rad, cy);
    ctx.closePath(); ctx.stroke();
    ctx.globalAlpha = 1;
  };
  diamond(ax, ay, clamp01(t / 0.42), WARP_HOT);
  if (!W.fizzle) diamond(bx, by, clamp01((t - WARP_T.in0) / 0.45), WARP_COOL);
}

// ---------------------------------------------------------------------------
// Tactical Nuke — mushroom cloud. Its own render pass with its own state slot
// and lifetime (exactly like S.muzzle / S.warp), so it long outlives the shot
// animation and can NEVER delay the turn handover.
//
// House style: every silhouette here is built from quadratic curves and filled
// with a gradient. There is not one ctx.arc / ctx.ellipse in this section — see
// mzPuff() for the same "lumpy mass, no disc" trick, and drawMuzzleFlashes()'
// bloom for "gradient to alpha 0 inside a rect reads as glare, not a circle".
// The whole pass draws BEHIND the tanks (see the call site in draw()), because
// the cloud is enormous and a tank must never get lost inside it.
// ---------------------------------------------------------------------------
const MUSH = {
  life:   6.6,    // total seconds on screen
  rise:   2.7,    // seconds for the cap to reach full height
  hgt:    3.15,   // cap-centre height at full rise, in blast radii
  capR:   1.55,   // cap radius at full billow, in blast radii
  billow: 3.0,    // seconds for the cap to reach full radius
  flash:  0.34,   // seconds of white-hot ground-zero glare
  hot:    1.55,   // seconds the fireball keeps glowing inside the column
  ring0:  0.26,   // condensation shell window (seconds)
  ring1:  2.30,
  skirt:  3.40,   // seconds the ground-hugging base surge lives
  fade:   0.60,   // fraction of `life` before the fade-out starts
};
const MUSH_DARK = [72, 70, 74];      // charcoal shadow — cooler, less muddy
const MUSH_LIT  = [236, 234, 230];   // near-white sunlit cap
// k = 0 shadow … 1 sunlit. Returns the "r,g,b" body of an rgba() string.
function ashRGB(k) {
  const t = k < 0 ? 0 : k > 1 ? 1 : k;
  return `${(MUSH_DARK[0] + (MUSH_LIT[0] - MUSH_DARK[0]) * t) | 0},` +
         `${(MUSH_DARK[1] + (MUSH_LIT[1] - MUSH_DARK[1]) * t) | 0},` +
         `${(MUSH_DARK[2] + (MUSH_LIT[2] - MUSH_DARK[2]) * t) | 0}`;
}
function hexRGB(hex, fb) {
  const n = parseInt(String(hex || '').slice(1), 16);
  return Number.isFinite(n) ? `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}` : fb;
}

// The det payload carries no weapon id (game-core stays pure), so identify the
// nuke from the shot that is currently playing — exact — and fall back on its
// unique signature: the only weapon that CRATERS and leaves a GAS hazard.
function isNukeDet(det) {
  const wid = S.anim && S.anim.m && S.anim.m.weapon;
  if (wid) return wid === 'nuke';
  return det.kind === 'crater' && det.hz === 'gas';
}

function startMushroom(det) {
  S.mush = {
    x: det.x,
    gy: surfaceAt(det.x),                       // ground zero, on the local heightmap
    r: Math.max(240, det.r),                    // world units — everything scales off this
    tint: hexRGB(det.color, '182,255,90'),      // weapon colour, used only as a glow tint
    // Barely any drift: the column stays planted on the impact point.
    wind: (Math.random() < 0.5 ? -1 : 1) * (0.02 + Math.random() * 0.03),
    seed: Math.random() * 1000,
    t: 0, life: MUSH.life,
  };
}

// dt can be up to 2s when this is driven by the hidden-tab interval, so the cull
// is a plain ">=" on the accumulated clock — a big jump can never step over it.
function stepMushroom(dt) {
  const M = S.mush; if (!M) return;
  M.t += dt;
  if (M.t >= M.life) { S.mush = null; return; }
  if (M.t < 0.9) S.shake = Math.max(S.shake, 5 * (1 - M.t / 0.9));   // the ground keeps rolling
}

// Ellipse-ish lens from four quadratics. Deliberately a touch over-bulged so it
// reads as a cloud shell rather than a drawn circle.
function mushLens(cx, cy, rx, ry) {
  ctx.moveTo(cx - rx, cy);
  ctx.quadraticCurveTo(cx - rx, cy - ry * 1.06, cx, cy - ry);
  ctx.quadraticCurveTo(cx + rx, cy - ry * 1.06, cx + rx, cy);
  ctx.quadraticCurveTo(cx + rx, cy + ry * 1.06, cx, cy + ry);
  ctx.quadraticCurveTo(cx - rx, cy + ry * 1.06, cx - rx, cy);
  ctx.closePath();
}

// Lumpy, non-circular mass — mzPuff's idiom with independent rx/ry and a
// caller-supplied colour ramp, so the same helper does ash, dust and hot gas.
function mushBlob(cx, cy, rx, ry, seed, stops, lift) {
  if (!(rx > 0.6) || !(ry > 0.6)) return;
  const N = 9;
  const fAt = (th) => 0.82 + 0.20 * Math.sin(th * 3 + seed) + 0.11 * Math.sin(th * 5 - seed * 1.7);
  ctx.beginPath();
  for (let k = 0; k <= N; k++) {
    const th = (k / N) * Math.PI * 2, f = fAt(th);
    const x = cx + Math.cos(th) * rx * f, y = cy + Math.sin(th) * ry * f;
    if (k === 0) { ctx.moveTo(x, y); continue; }
    const tm = ((k - 0.5) / N) * Math.PI * 2, fm = fAt(tm) * 1.10;
    ctx.quadraticCurveTo(cx + Math.cos(tm) * rx * fm, cy + Math.sin(tm) * ry * fm, x, y);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(cx, cy - ry * (lift ?? 0.28), Math.max(0.5, rx * 0.06),
                                     cx, cy, Math.max(rx, ry) * 1.04);
  for (const [p, c] of stops) g.addColorStop(p, c);
  ctx.fillStyle = g; ctx.fill();
}

function drawMushroom() {
  const M = S.mush; if (!M || M.t >= M.life) return;
  const t = M.t, tn = t / M.life;
  const U = Math.max(9, M.r * cam.zoom);            // one blast radius, in screen px
  const gx = wx2s(M.x), gy = wy2s(M.gy);
  if (gx + U * 5.4 < 0 || gx - U * 5.4 > view.cssW || gy - U * 6.6 > view.cssH) return;

  const rise = 1 - Math.pow(1 - clamp01(t / MUSH.rise), 2.4);   // fast then decelerating
  const bil  = Math.pow(clamp01(t / MUSH.billow), 0.62);
  const flat = 1 + 0.30 * clamp01((t - MUSH.rise) / Math.max(0.1, M.life - MUSH.rise));
  const H  = U * MUSH.hgt * rise;                              // cap centre above ground
  const CR = U * (0.30 + (MUSH.capR - 0.30) * bil);            // cap radius
  const drift = U * M.wind * 1.9 * Math.pow(tn, 1.35);         // downwind lean (0 at t=0)
  const cx = gx + drift, cy = gy - H;
  const boil = t * 1.15 + M.seed;

  const fadeK = t < M.life * MUSH.fade ? 1
              : 1 - (t - M.life * MUSH.fade) / (M.life * (1 - MUSH.fade));
  // Zoomed hard in, the cap can be bigger than the screen; thin it out so the
  // battlefield stays readable instead of going flat grey.
  const over = clamp01((CR - view.cssH * 0.55) / Math.max(1, view.cssH * 0.9));
  const A = Math.max(0, fadeK) * (1 - 0.45 * over);
  if (A <= 0.01) return;
  // Deep zoom-in only: the cloud is then far bigger than the screen, so trade a
  // couple of lobes for fillrate. Normal play never crosses this.
  const lod = U > view.cssH * 0.80 ? 1 : 0;

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';

  // 1. Condensation shell (Wilson cloud) — a thin lens BAND racing outward past
  //    the cap and thinning away. Two lens subpaths + evenodd, never a stroke.
  const rt = clamp01((t - MUSH.ring0) / (MUSH.ring1 - MUSH.ring0));
  if (rt > 0 && rt < 1) {
    const k = Math.pow(rt, 0.55);
    const rx = CR * (0.90 + 3.10 * k), ry = rx * (0.42 + 0.16 * k);
    const th = Math.max(1.2, CR * 0.20 * (1 - rt));
    ctx.beginPath();
    mushLens(cx, cy + CR * 0.15, rx, ry);
    mushLens(cx, cy + CR * 0.15, Math.max(1, rx - th), Math.max(1, ry - th * 0.6));
    ctx.fillStyle = `rgba(232,244,255,${A * 0.30 * Math.sin(Math.PI * Math.pow(rt, 0.72))})`;
    ctx.fill('evenodd');
  }

  // 2. Stem — one closed hourglass silhouette, sheared downwind at the top so
  //    the column bends the way a real one does.
  if (H > U * 0.10) {
    const wB = U * 0.52, wW = U * 0.30, wT = Math.min(U * 0.66, CR * 0.80);
    const sxAt = (hf) => gx + drift * hf * hf;          // bends more the higher it goes
    ctx.beginPath();
    ctx.moveTo(sxAt(0) - wB, gy);
    ctx.quadraticCurveTo(sxAt(0.24) - wB * 0.92, gy - H * 0.24, sxAt(0.48) - wW, gy - H * 0.48);
    ctx.quadraticCurveTo(sxAt(0.76) - wW * 1.05, gy - H * 0.76, sxAt(1) - wT, gy - H);
    ctx.lineTo(sxAt(1) + wT, gy - H);
    ctx.quadraticCurveTo(sxAt(0.76) + wW * 1.05, gy - H * 0.76, sxAt(0.48) + wW, gy - H * 0.48);
    ctx.quadraticCurveTo(sxAt(0.24) + wB * 0.92, gy - H * 0.24, sxAt(0) + wB, gy);
    ctx.closePath();
    const sg = ctx.createLinearGradient(gx, gy, cx, cy);
    sg.addColorStop(0,    `rgba(255,150,54,${A * 0.55})`);    // incandescent base
    sg.addColorStop(0.30, `rgba(160,120,96,${A * 0.78})`);
    sg.addColorStop(0.65, `rgba(120,114,118,${A * 0.82})`);
    sg.addColorStop(1,    `rgba(190,186,184,${A * 0.74})`);   // pale where it meets the cap
    ctx.fillStyle = sg; ctx.fill();

    const hotK = Math.max(0, 1 - t / MUSH.hot);
    if (hotK > 0.02) {                                  // fireball still lighting the column
      ctx.globalCompositeOperation = 'lighter';
      const hg = ctx.createLinearGradient(gx, gy, cx, cy);
      hg.addColorStop(0,    `rgba(255,170,60,${A * 0.42 * hotK})`);
      hg.addColorStop(0.35, `rgba(230,110,30,${A * 0.24 * hotK})`);
      hg.addColorStop(1,    'rgba(160,60,20,0)');
      ctx.fillStyle = hg; ctx.fill();                   // same path — no beginPath between
      ctx.globalCompositeOperation = 'source-over';
    }

    // Striations scrolling upward — the only cue that the column is MOVING
    // rather than merely growing. Kept inside the waist so no clip is needed.
    for (let k = 0; k < 3 - lod; k++) {
      const ph = (t * 0.5 + k * 0.34 + (M.seed % 1)) % 1;
      const y0 = gy - H * ph, y1 = gy - H * Math.min(1, ph + 0.26);
      const hw = U * (0.07 + 0.035 * k);
      const ox = sxAt(ph) + (k - 1) * U * 0.12;
      ctx.beginPath();
      ctx.moveTo(ox - hw, y0);
      ctx.quadraticCurveTo(ox - hw * 0.5, (y0 + y1) / 2, ox, y1);
      ctx.quadraticCurveTo(ox + hw * 0.5, (y0 + y1) / 2, ox + hw, y0);
      ctx.closePath();
      ctx.fillStyle = `rgba(86,78,70,${A * 0.16 * (1 - ph)})`;
      ctx.fill();
    }
  }

  // 3. Base surge — dust rolling outward along the ground. Sampled against the
  //    real heightmap so it hugs the terrain instead of floating over it.
  const st = clamp01(t / MUSH.skirt);
  if (st < 1) {
    const sa = A * 0.42 * (1 - st) * Math.min(1, t / 0.16);
    const spread = U * (0.55 + 2.35 * Math.pow(st, 0.45));
    const nS = 3 - lod;                                  // lobes run -nS .. nS
    for (let k = -nS; k <= nS; k++) {
      const f = k / nS;
      const sx = gx + f * spread;
      if (sx < -U || sx > view.cssW + U) continue;
      const sy = wy2s(surfaceAt(M.x + (f * spread) / Math.max(cam.zoom, 1e-4)));
      const rr = U * (0.62 - 0.20 * Math.abs(f)) * (0.70 + st * 0.90);
      mushBlob(sx, sy - rr * 0.45, rr * 1.35, rr * 0.72, M.seed + k * 3.1, [
        [0,   `rgba(178,152,112,${sa})`],
        [0.6, `rgba(140,116,84,${sa * 0.7})`],
        [1,   'rgba(110,92,68,0)'],
      ], 0.20);
    }
  }

  // 4. Cap — a rolling, billowing mass that curls under at the rim.
  {
    const cA = A * Math.min(1, t / 0.20);
    // shadowed underside first, so the body and the crown overlap it
    mushBlob(cx, cy + CR * 0.30, CR * 1.28 * flat, CR * 0.52, M.seed + 11, [
      [0,    `rgba(74,68,62,${cA * 0.80})`],
      [0.62, `rgba(58,53,49,${cA * 0.55})`],
      [1,    'rgba(46,42,39,0)'],
    ], 0.05);
    // main mass — flattens and spreads as it tops out
    mushBlob(cx, cy, CR * 1.34 * flat, (CR * 0.80) / flat, M.seed + 3, [
      [0,    `rgba(${ashRGB(0.92)},${cA * 0.92})`],
      [0.52, `rgba(${ashRGB(0.46)},${cA * 0.88})`],
      [1,    `rgba(${ashRGB(0.10)},${cA * 0.30})`],
    ], 0.42);
    // the roll-under: two dense lobes tucking beneath the outer edges
    for (const s of [-1, 1]) {
      mushBlob(cx + s * CR * 1.02 * flat, cy + CR * 0.40, CR * 0.46, CR * 0.36,
               M.seed + 7 + s, [
        [0,    `rgba(104,96,88,${cA * 0.80})`],
        [0.55, `rgba(72,66,61,${cA * 0.62})`],
        [1,    'rgba(54,49,45,0)'],
      ], -0.30);
    }
    // crown billows, boiling on their own slow clock
    const nB = lod ? 4 : 6;
    for (let k = 0; k < nB; k++) {
      const th = -Math.PI * (0.10 + 0.80 * (k / (nB - 1)));
      const pu = 0.86 + 0.16 * Math.sin(boil * 1.7 + k * 2.1);
      const bx = cx + Math.cos(th) * CR * 1.00 * flat;
      const by = cy + Math.sin(th) * CR * 0.62;
      const br = CR * 0.44 * pu;
      const lit = 0.50 - 0.50 * Math.sin(th);            // 1 at the crown, 0.5 at the rim
      mushBlob(bx, by, br * 1.18, br, M.seed + k * 4.3, [
        [0,    `rgba(${ashRGB(lit)},${cA * 0.90})`],
        [0.58, `rgba(${ashRGB(lit * 0.55)},${cA * 0.70})`],
        [1,    `rgba(${ashRGB(0)},0)`],
      ], 0.34);
    }
    // still burning inside — additive, composite restored immediately after.
    const hk = Math.max(0, 1 - t / MUSH.hot);
    if (hk > 0.02) {
      ctx.globalCompositeOperation = 'lighter';
      const hy = cy + CR * 0.22, hr = CR * (0.95 + 0.50 * (1 - hk));
      const hg = ctx.createRadialGradient(cx, hy, 0, cx, hy, hr);
      hg.addColorStop(0,    `rgba(255,236,180,${A * 0.55 * hk})`);
      hg.addColorStop(0.38, `rgba(255,152,48,${A * 0.34 * hk})`);
      hg.addColorStop(0.72, `rgba(${M.tint},${A * 0.16 * hk})`);
      hg.addColorStop(1,    'rgba(120,40,10,0)');
      ctx.fillStyle = hg;
      ctx.fillRect(cx - hr, hy - hr, hr * 2, hr * 2);   // dies to alpha 0: glare, no rim
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  // 5. Ground zero — the initial flash. Glare is a radial gradient inside a RECT
  //    (no rim, so it reads as light, not a disc) plus mzLanceFill light lances,
  //    the exact shapes the muzzle blast uses.
  const ft = clamp01(t / MUSH.flash);
  if (ft < 1) {
    // Scaled under reduced motion, on the same reasoning as the blast wash: the
    // mushroom cloud is what tells you a nuke landed and it stays at full
    // strength — this is only the white-hot ground-zero glare on top of it.
    const fa = Math.pow(1 - ft, 1.5) * (MOTION_OK ? 1 : 0.25);
    const fy = gy - U * 0.25;
    ctx.globalCompositeOperation = 'lighter';
    const bl = U * (1.10 + 2.40 * Math.pow(ft, 0.40));
    const bg = ctx.createRadialGradient(gx, fy, 0, gx, fy, bl);
    bg.addColorStop(0,    `rgba(255,255,250,${0.92 * fa})`);
    bg.addColorStop(0.30, `rgba(255,238,176,${0.55 * fa})`);
    bg.addColorStop(0.62, `rgba(${M.tint},${0.24 * fa})`);
    bg.addColorStop(1,    'rgba(255,120,30,0)');
    ctx.fillStyle = bg;
    ctx.fillRect(gx - bl, fy - bl, bl * 2, bl * 2);
    const len = U * (1.60 + 3.00 * ft), hw = U * 0.30 * (1 - ft * 0.60);
    for (const [dx, dy, lf] of [[1, 0, 1], [-1, 0, 1], [0, -1, 1.25],
                                [0.71, -0.71, 0.7], [-0.71, -0.71, 0.7]]) {
      mzLanceFill(gx, gy - U * 0.15, dx, dy, len * lf, hw, [
        [0,   `rgba(255,252,232,${0.55 * fa})`],
        [0.4, `rgba(255,196,90,${0.30 * fa})`],
        [1,   'rgba(210,80,20,0)'],
      ]);
    }
  }

  ctx.restore();          // restores composite, fillStyle and globalAlpha
}

// Between golf holes: what everyone just carded (Jordan, 8.22 — strokes and
// how many under/over par). The finished hole's strokes ride the fresh 'hole'
// snapshot in g.grid; its 0-based index is g.hole - 2 (g.hole is the NEW one).
let holeScoreTimer = 0;
function showHoleScore(g) {
  const hi = (g.hole || 1) - 2;
  if (hi < 0 || !g.grid || !g.pars) return;
  const par = g.pars[hi];
  const term = (s, d) => s === 1 ? 'ACE' : d <= -3 ? 'ALBATROSS' : d === -2 ? 'EAGLE'
    : d === -1 ? 'BIRDIE' : d === 0 ? 'PAR' : d === 1 ? 'BOGEY' : d === 2 ? 'DOUBLE BOGEY' : null;
  const rel = (d) => d === 0 ? 'LEVEL PAR' : `${Math.abs(d)} ${d < 0 ? 'UNDER' : 'OVER'} PAR`;
  const rows = [];
  for (let i = 0; i < S.n; i++) {
    const s = g.grid[i] && g.grid[i][hi];
    if (!s) continue;                                   // never teed off (joined late)
    if (S.alive && S.alive[i] === false) continue;       // scuttled: stopped scoring
    const d = s - par, t = term(s, d);
    const cls = d < 0 ? 'hs-under' : d > 0 ? 'hs-over' : '';
    rows.push(`<div class="hs-row"><b>${S.names[i] || ''}</b>` +
      `<span class="${cls}">${s} STROKE${s === 1 ? '' : 'S'} · ${rel(d)}${t ? ` (${t})` : ''}</span></div>`);
  }
  if (!rows.length) return;
  const el = $('holeScore');
  el.innerHTML = `<div class="hs-head">HOLE ${hi + 1} · PAR ${par}</div>${rows.join('')}` +
    `<div class="hs-next">NEXT: HOLE ${g.hole} OF ${g.holes} · PAR ${g.par}</div>`;
  el.classList.add('show');
  clearTimeout(holeScoreTimer);
  holeScoreTimer = setTimeout(() => el.classList.remove('show'), 4600);
}

// A ball that leaves the course, said where nobody can miss it (owner,
// 2026-10-07: "a clear banner when the ball goes out"). It used to be one of
// the small floaters over the tank, and the camera does not follow the ball, so
// a player watching a drive sail off the far end was looking somewhere else
// when it appeared. The banner keeps the note's own words and the penalty
// notes' yellow, in the hole card's panel and slot, and says what happens next:
// the ball plays again from where it was struck, unless that stroke reached
// the hole's limit and the ball was picked up. Any player's ball, named when it
// is not yours. Text only, never markup: names come from other players.
let obBannerTimer = 0;
function showOBBanner(words, seat, pickedUp) {
  const el = $('obBanner'); if (!el) return;
  const who = seat === S.you ? '' : (S.names[seat] || 'A player');
  const next = pickedUp
    ? (who ? `${who} reached the stroke limit and picked up.` : 'That was the stroke limit. Ball picked up.')
    : (who ? `${who}'s ball left the course.` : 'Your ball left the course. Play again from the same spot.');
  el.replaceChildren();
  const head = document.createElement('div'); head.className = 'ob-head'; head.textContent = words;
  const sub = document.createElement('div'); sub.className = 'ob-sub'; sub.textContent = next;
  el.append(head, sub);
  el.classList.add('show');
  clearTimeout(obBannerTimer);
  obBannerTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

// THE HOST FOLLOWS THE SCREEN THAT IS ON STAGE. #toast lives in #app (see
// index.html) because `.screen { display: none }` hid every toast the Launch
// Bay ever raised — a Report that confirmed itself into an invisible subtree.
// On the battlefield it is parked back under #stage, which is the ONLY way to
// keep the pill exactly where it has always been: #stage starts below #hud-top,
// so an #app-level `top: 12px` would slide the pill up over the scoreboard by
// the height of the HUD (21px on every shipped landscape phone, 73-84px on a
// desktop, where it also varies with the player count — so no fixed offset
// could reproduce it). Moving the node is exact at every size.
function toastHost() {
  const el = $('toast');
  if (!el) return null;
  const game = $('game');
  const want = (game && game.classList.contains('active') && $('stage')) || $('app') || document.body;
  if (el.parentNode !== want) want.appendChild(el);
  return el;
}
// TOASTS WAIT FOR THE QUICK DOORS (round 2 review). #toast (z 90) is over
// intro.js's canvas (z 89) on purpose, so a boot message still shows over the
// full intro. The quick doors are different: they are the launch image, shut
// for as long as a reopened screen or a held seat's match takes to be drawn
// under them (up to about fifteen seconds, intro.js Q.hold), and a resume's
// "Reconnected — battle on!" landed on them before they parted. So while
// they are up every toast is held, in order, and all of them are shown the
// moment intro.js says the doors have gone (cc:doorsgone), on whatever screen
// they opened onto. intro.js ends the doors on every path, a fault and its
// 30 s watchdog included, so a held toast cannot wait for ever.
let toastsHeld = null;
function showHeldToasts() { const q = toastsHeld || []; toastsHeld = null; q.forEach((x) => showToast(x.text, x.long)); }
// `long`: a sentence the player has to read, not glance at (tellRenamed), stays
// up for five seconds instead of two (styles.css .toast-item.long).
function showToast(text, long) {
  if (window.CC_DOORS === 'quick' && window.CC_DOORS_UP === true) {
    if (!toastsHeld) { toastsHeld = []; document.addEventListener('cc:doorsgone', showHeldToasts, { once: true }); }
    toastsHeld.push({ text, long: long === true });
    return;
  }
  const host = toastHost();
  if (!host) return;
  const t = document.createElement('div');
  t.className = long === true ? 'toast-item long' : 'toast-item'; t.textContent = text;
  host.appendChild(t);
  setTimeout(() => t.remove(), long === true ? 4900 : 1900);
}

// ---------------------------------------------------------------------------
// Game over — a tank was destroyed
// ---------------------------------------------------------------------------
function onGameOver(m) {
  S.playing = false;
  // The next match says who is in it again (wbMatchKind; task C18). Here, with
  // S.playing, not on the frame: while the last shot still plays, the match is
  // the one it was, with people in it or not.
  S.wbPeople = false;
  // The end of a match is a change of view too, kept at once and with its
  // time (noteLastView); handle()'s 'opponentLeft' does the same.
  noteLastView(true);
  clearKillcam();
  try { trackGameOver(m); } catch {}
  if (m.hp) S.hp = m.hp.slice();
  if (m.alive) S.alive = m.alive.slice();
  updateHud();
  let title, cls, win = false;
  if (m.golf) {                                  // Artillery Golf: the scorecard IS the verdict
    const g = m.golf;
    const mine = g.totals[S.you] ?? g.totals[0];
    const diff = mine - g.parTotal;
    const vsPar = diff === 0 ? 'even par' : diff > 0 ? `+${diff}` : `${diff}`;
    if (g.totals.length < 2) { title = `Round complete — ${mine} strokes (${vsPar})`; cls = 'win'; win = true; }
    else if (m.winner === S.you) { title = `You win the round! ${mine} strokes (${vsPar})`; cls = 'win'; win = true; }
    else if (m.winner === -1) { title = `All square — ${mine} strokes (${vsPar})`; cls = 'draw'; }
    else { title = `${S.names[m.winner]} takes the round`; cls = 'lose'; }
    Audio.chime(win);
    const rt = $('resultTitle'); rt.textContent = title; rt.className = 'result ' + cls;
    if (g.pars && g.strokes) {                     // full scorecard summary
      $('finalScores').innerHTML =
        '<div class="gc-scroll" style="width:100%"><table class="gc-table">' +
        golfCardHTML({ grid: g.strokes, pars: g.pars, totals: g.totals, finished: true }) +
        '</table></div>';
    } else {                                       // legacy fallback: totals only
      $('finalScores').innerHTML = g.totals.map((t, i) =>
        `<div class="fs" style="--seat:${seatColor(i)}"><b>${t}</b><span>${(S.names[i] || '')} strokes</span></div>`
      ).join('');
    }
    $('rematchBtn').style.display = '';
    $('overlay').classList.remove('hidden');
    wbBannerHide(true); wbOverBtn();         // the match is over: no banner, and the fight's button while it is live
    return;
  }
  if (m.team) {                                  // team-mode verdicts (boss / horde)
    if (S.mode === 'aliens' && m.team === 'players') { title = 'INVASION REPELLED!'; cls = 'win'; win = true; }
    else if (S.mode === 'aliens' && m.team === 'horde') { title = 'The invasion overruns you'; cls = 'lose'; }
    else if (m.team === 'players') { title = 'WARLORD-7 DESTROYED!'; cls = 'win'; win = true; }
    else if (m.team === 'boss') { title = 'Your squad was wiped out'; cls = 'lose'; }
    else { title = 'Mutual destruction!'; cls = 'draw'; }
    Audio.chime(win);
    showOverlay(title, m.hp, cls, false);
    // After-action report: what each commander dealt to the boss and took back.
    if (m.stats) {
      const rows = [];
      for (let i = 0; i < S.n; i++) {
        if (i === S.boss) continue;
        rows.push(`<div class="br-row" style="--seat:${seatColor(i)}"><span class="br-name">${S.names[i] || ''}</span>` +
          `<span class="br-stat">${UI_IC.sword} ${m.stats.dealt[i] || 0} dealt</span><span class="br-stat">${UI_IC.shieldIc} ${m.stats.received[i] || 0} taken</span></div>`);
      }
      const rep = document.createElement('div');
      rep.id = 'battleReport';
      rep.innerHTML = `<div class="br-title">AFTER-ACTION REPORT</div>${rows.join('')}`;
      const fsEl = $('finalScores');
      fsEl.parentNode.insertBefore(rep, fsEl.nextSibling);
    }
    // The spoils: felling the WARLORD unlocks the Midnight paint, permanently.
    if (m.loot && win) {
      let lootLine = `${UI_IC.coin} WAR SPOILS: salvage recovered`;
      try {
        if (localStorage.getItem('cc_loot_midnight') !== '1') {
          localStorage.setItem('cc_loot_midnight', '1');
          lootLine = `${UI_IC.coin} WAR SPOILS: <b>Midnight paint unlocked!</b>`;
          cloudQueue();          // the unlock is progression: it rides to the cloud too
        }
      } catch {}
      const lt = document.createElement('div');
      lt.id = 'lootLine';
      lt.innerHTML = lootLine;
      $('resultTitle').parentNode.insertBefore(lt, $('resultTitle').nextSibling);
      buildSkinRow();
    }
    return;
  }
  if (m.winner === -1) { title = 'Mutual destruction!'; cls = 'draw'; }
  else if (m.winner === S.you) { title = S.n > 2 ? 'Last tank standing!' : 'Enemy destroyed!'; cls = 'win'; win = true; }
  else if (S.n > 2) { title = `${S.names[m.winner]} takes the canyon`; cls = 'lose'; }
  else { title = 'Your tank was destroyed'; cls = 'lose'; }
  // A golf round that ends WITHOUT a scorecard payload was abandoned (the
  // partner was scuttled after disconnecting) — 'Enemy destroyed!' and health
  // bars read absurd on a course.
  if (S.mode === 'golf' && !m.golf && win) title = 'Opponent left the course';
  Audio.chime(win);
  showOverlay(title, m.hp, cls, false);
}
function showOverlay(title, hp, cls, hideRematch) {
  stopClipRecording();
  // Freeze what the share card needs the moment the verdict is known.
  S.lastResult = {
    title: (title || '').replace(/[a-z].*$/s, (m0) => m0),      // keep as-is; card truncates visually
    win: cls === 'win',
    subtitle: `${({ duel: 'Duel', ffa: 'Free-for-all', boss: 'Boss Fight', golf: 'Artillery Golf', aliens: 'Alien Invasion' })[S.mode] || 'Battle'} · ${S.biome || ''} canyon`,
    lines: (hp || []).map((h, i) => ({ me: i === S.you, text: `${S.names[i] || 'Player'} — ${Math.max(0, h)} Health` })),
    statLine: PROF.maxDmg ? `Career: ${PROF.kills} kills · biggest hit ${PROF.maxDmg} · longest ${PROF.longest}` : '',
  };
  const rt = $('resultTitle'); rt.textContent = title; rt.className = 'result ' + cls;
  const oldRep = $('battleReport'); if (oldRep) oldRep.remove();
  const oldLoot = $('lootLine'); if (oldLoot) oldLoot.remove();
  const fs = $('finalScores');
  fs.innerHTML = hp ? hp.map((h, i) =>
    `<div class="fs" style="--seat:${seatColor(i)}"><b>${Math.max(0, h)}</b><span>${(S.names[i] || '')} Health</span></div>`
  ).join('') : '';
  $('rematchBtn').style.display = hideRematch ? 'none' : '';
  const clipBtn = $('shareClipBtn');
  if (clipBtn) clipBtn.classList.toggle('hidden', !lastClip);
  $('overlay').classList.remove('hidden');
  wbBannerHide(true); wbOverBtn();           // the match is over: no banner, and the fight's button while it is live
}
$('shareCardBtn').onclick = () => {
  buildResultCard().toBlob((b) => { if (b) shareBlob(b, 'cannons-result.png'); }, 'image/png');
};
$('shareClipBtn').onclick = () => {
  if (!lastClip) return;
  const ext = lastClip.type.includes('mp4') ? 'mp4' : 'webm';
  shareBlob(lastClip, `cannons-replay.${ext}`);
};
$('rematchBtn').onclick = () => sendMsg({ type: 'rematch' });
// JOIN THE WORLD BOSS, from the game-over overlay (task C18; spec 2.2, 9.6).
// The match is over but its room is not: a rematch any player asks for would
// start it again under the fight, and its teardown would put 'Opponent left'
// over it. So the room is left first, as Back to menu leaves it (without the
// reload), and Rematch goes with it.
// A page whose index.html predates the button (a cached copy) has none to hook.
if ($('wbJoinBtn')) $('wbJoinBtn').onclick = () => {
  if (S.local || !wbLiveNow() || wbJoinLoading() || wbActive()) return;
  if (S.code) { sendMsg({ type: 'leave' }); S.code = null; }
  $('rematchBtn').style.display = 'none';
  wbJoin('gameover');
};
$('exitBtn').onclick = () => { clearResume(); sendMsg({ type: 'leave' }); location.href = location.origin; };

// Leave mid-game — always behind an "are you sure?" so a stray tap can't quit.
// In a fight the same buttons ask the fight's own question (wbScreen.askLeave,
// task C13): Leave takes the player out of the fight, never out of a held match.
$('leaveBtn').onclick = () => { closeStageMenus(); if (wbActive()) { WB.leave(); return; } $('confirmLeave').classList.remove('hidden'); };
$('stayBtn').onclick = () => { if (wbAsk) { wbScreen.closeAsk(); return; } $('confirmLeave').classList.add('hidden'); };
$('confirmLeave').onclick = (e) => { if (e.target.id !== 'confirmLeave') return; if (wbAsk) { wbScreen.closeAsk(); return; } $('confirmLeave').classList.add('hidden'); };
$('leaveYesBtn').onclick = () => {
  if (wbAsk) { const yes = wbAsk.onYes; wbScreen.closeAsk(); if (typeof yes === 'function') yes(); return; }
  clearResume(); sendMsg({ type: 'leave' }); location.href = location.origin;
};

// ---------------------------------------------------------------------------
// Help — controls guide + full arsenal, one row per weapon, built from the
// same ICONS/TRAJ art the dock uses so the guide always matches the game.
// ---------------------------------------------------------------------------
const HELP_WEAPONS = [
  { id: 'cannon',   name: 'Cannon',        note: 'unlimited',        desc: 'Standard HE shell. Reliable, always available.' },
  { id: 'mortar',   name: 'Heavy Mortar',  note: '4 rounds',         desc: 'A massive lobbed round that cracks open the landscape.' },
  { id: 'volley',   name: 'Rocket Volley', note: '3 rounds',         desc: 'Six rockets in a fan — saturates a whole slope.' },
  { id: 'cluster',  name: 'Cluster Bomb',  note: '2 rounds',         desc: 'Bursts at the top of its arc into five falling bomblets.' },
  { id: 'napalm',   name: 'Napalm',        note: '2 rounds',         desc: 'Splashes burning fuel over a wide area. The fire keeps biting for several turns.' },
  { id: 'gas',      name: 'Toxic Gas',     note: '2 rounds',         desc: 'No blast — a wide lingering cloud that poisons anyone inside it every couple of seconds.' },
  { id: 'airstrike', name: 'Air Strike',   note: '2 beacons',        desc: 'Fire a beacon; a bomber flattens wherever it lands.' },
  { id: 'buster',   name: 'Bunker Buster', note: '2 rounds',         desc: 'Burrows deep before detonating — digs a brutal pit under whatever it hits.' },
  { id: 'minigun',  name: 'Minigun',       note: '2 belts',          desc: 'Fourteen rounds in one long ripping burst. Death by a thousand cuts.' },
  { id: 'wall',     name: 'Earthworks',    note: '3 charges',        desc: 'Heaps up a huge mound of dirt where it lands. Deals no damage — pure cover.' },
  { id: 'teleport', name: 'Teleport',      note: '2 charges',        desc: 'Warp your tank to wherever the shell lands. No blast — pick your ground.' },
  { id: 'nuke',     name: 'Tactical Nuke', note: '1 warhead',        desc: 'The big one. Leaves a fallout cloud over the crater that keeps hurting.' },
  { id: 'railgun',  name: 'Railgun',       note: 'supply drops only', desc: 'A flat hypervelocity slug that punches straight through hills. Only found in supply crates.' },
  // Bag order — matches the in-game strip (8.22): Driver, Iron, Wedge, Putter.
  { id: 'driver',   name: 'Driver',        note: 'Golf mode',        desc: 'Maximum carry and it keeps running after it lands. Off the tee, nothing else comes close.' },
  { id: 'golfball', name: 'Iron',          note: 'Golf mode',        desc: 'The all-rounder: honest carry, bites on landing, modest release.' },
  { id: 'wedge',    name: 'Wedge',         note: 'Golf mode',        desc: 'Launches steeper than you aim: high and short, about half the carry of the Iron, and it stops almost dead where it lands.' },
  { id: 'putter',   name: 'Putter',        note: 'Golf mode',        desc: 'Never leaves the turf — a pure roll whose pace you set. The closer, the deadlier.' },
];
let helpBuilt = false;
function buildHelp() {
  if (helpBuilt) return; helpBuilt = true;
  // One self-contained row per round: icon, name, ammo note, what it does, and
  // its flight-shape badge. Nothing is hidden behind a tap (the old grid made
  // you press every cell to read a one-line detail below it).
  $('helpWeapons').innerHTML = HELP_WEAPONS.map(w =>
    `<div class="hw-row">${ICONS[w.id] || ''}` +
    `<div class="hw-txt"><div class="hw-top"><b class="hw-nm">${w.name}</b><i class="hw-note">${w.note}</i></div>` +
    `<p class="hw-desc">${w.desc}</p></div>${TRAJ[w.id] || ''}</div>`).join('');
  // Field manual: a rail of chapters beside one pane. Delegated, so the rail
  // can gain a chapter without touching this. Deliberately not .tab/.tabpane —
  // #careerModal shares those and would inherit any restyle.
  $('fmRail').addEventListener('click', (e) => {
    const b = e.target.closest('.fm-ch'); if (!b) return;
    showChapter(b.dataset.chap);
  });
  $('fmNext').onclick = () => {
    const list = fmChapters();
    const i = list.indexOf(fmChapter);
    if (i >= 0 && i < list.length - 1) showChapter(list[i + 1]);
    else closeHelp();                          // last chapter: Next becomes Done
  };
}
const fmChapters = () => [...$('fmRail').children].map(b => b.dataset.chap);
let fmChapter = 'aiming';
function showChapter(key) {
  const list = fmChapters();
  const i = list.indexOf(key); if (i < 0) return;
  fmChapter = key;
  for (const b of $('fmRail').children) b.classList.toggle('active', b.dataset.chap === key);
  for (const sec of document.querySelectorAll('#fmPane .fm-chap')) sec.classList.toggle('active', sec.dataset.chap === key);
  $('fmPane').scrollTop = 0;                   // a new chapter starts at its own top
  $('fmCount').textContent = `Chapter ${i + 1} of ${list.length}`;
  $('fmNext').textContent = i === list.length - 1 ? 'Done' : 'Next';
}
function closeHelp() { $('helpModal').classList.add('hidden'); }
const openHelp = () => {
  buildHelp();
  showChapter('aiming');                       // always opens where a new player should start
  // The demo replay needs a live battlefield AND a player who still takes
  // turns — the home screen and an eliminated spectator don't qualify.
  const db = $('helpDemoBtn');
  db.classList.toggle('hidden', !S.playing || S.alive[S.you] === false);
  // The label mirrors the demo's REAL visibility predicate (aimGuideOn's flag
  // term), not just the force switch: for a first-timer the natural guide is
  // already running, and 'Hide' must genuinely end it.
  db.textContent = (!aimGuideDone || guideForced) ? 'Hide the aim demo' : 'Replay the aim demo';
  $('helpModal').classList.remove('hidden');
};
// Toggle the ghost-hand demo on demand (Jordan: 'view the visual demonstration
// whenever they want'). Hiding consumes the one-shot (markAimGuideDone — also
// clears the force); showing forces past the done flag. A real pull or a shot
// still ends any replay on its own.
$('helpDemoBtn').onclick = () => {
  if (!S.playing || S.alive[S.you] === false) return;
  if (!aimGuideDone || guideForced) markAimGuideDone();
  else { guideForced = true; guideHoldOff = 0; guideWasOn = false; }
  $('helpModal').classList.add('hidden');
};

// ---- Golf scorecard ------------------------------------------------------------
// Built from the golf wire: per-hole par (g.pars) + the full per-seat stroke
// grid (g.grid, or g.strokes at gameover). Used both for the on-screen button
// during the round and for the end-of-round summary.
function golfToPar(v) { return v === 0 ? 'E' : (v > 0 ? '+' + v : String(v)); }
function golfCardHTML(g) {
  const pars = g.pars || [];
  const grid = g.grid || [];
  const H = pars.length;
  const n = grid.length || (g.totals ? g.totals.length : 0);
  const finished = !!g.finished;
  const cur = g.hole || H;                       // 1-based current hole (H when finished)
  const done = g.done || [];
  const parTot = pars.reduce((a, b) => a + b, 0);
  let head = '<tr><th class="gc-head">Hole</th>';
  for (let h = 0; h < H; h++) head += `<th${h === 0 ? ' class="gc-sep"' : ''}>${h + 1}</th>`;
  head += '<th class="gc-sep">Tot</th><th>+/-</th></tr>';
  let parRow = '<tr class="gc-parrow"><td class="gc-head">Par</td>';
  for (let h = 0; h < H; h++) parRow += `<td${h === 0 ? ' class="gc-sep"' : ''}>${pars[h]}</td>`;
  parRow += `<td class="gc-sep gc-tot">${parTot}</td><td></td></tr>`;
  let rows = '';
  for (let s = 0; s < n; s++) {
    // A seat scuttled mid-round stops scoring, and the server ranks only the
    // live seats: its short total must never read as a finished card.
    const out = !!(S.alive && S.alive[s] === false);
    let vs = 0, cells = '';
    for (let h = 0; h < H; h++) {
      const strokes = (grid[s] && grid[s][h]) || 0;
      const holeDone = finished || (h < cur - 1) || (h === cur - 1 && !!done[s]);
      let cls = h === 0 ? 'gc-sep' : '';
      if (strokes > 0 && holeDone) {
        const d = strokes - pars[h]; if (!out) vs += d;
        if (d < 0) cls += ' gc-under'; else if (d > 0) cls += ' gc-over';
      }
      if (!finished && h === cur - 1 && !done[s] && !out) cls += ' gc-now';
      cells += `<td class="${cls.trim()}">${strokes > 0 ? strokes : ''}</td>`;
    }
    const tot = (g.totals && g.totals[s] != null) ? g.totals[s]
      : (grid[s] ? grid[s].reduce((a, b) => a + b, 0) : 0);
    const vsCls = vs > 0 ? 'up' : vs < 0 ? 'down' : '';
    const nm = (S.names && S.names[s]) || `P${s + 1}`;
    rows += `<tr${out ? ' class="gc-out"' : ''}><td class="gc-name" style="--seat:${seatColor(s)}"><i></i>${nm}</td>${cells}` +
      `<td class="gc-sep gc-tot">${out ? 'OUT' : tot}</td><td class="gc-vs ${vsCls}">${out ? '&mdash;' : golfToPar(vs)}</td></tr>`;
  }
  return `<thead>${head}</thead><tbody>${parRow}${rows}</tbody>`;
}
function openGolfCard() {
  if (!S.golf) return;
  $('golfCardTable').innerHTML = golfCardHTML(S.golf);
  $('golfCard').classList.remove('hidden');
}
$('golfCardBtn').onclick = () => { closeStageMenus(); openGolfCard(); };
$('golfCardClose').onclick = () => $('golfCard').classList.add('hidden');
$('golfCard').addEventListener('click', (e) => { if (e.target.id === 'golfCard') $('golfCard').classList.add('hidden'); });

// ---- Career screen -------------------------------------------------------------
function totalWins() { return Object.values(PROF.modes).reduce((a, s) => a + (s.w || 0), 0); }
function refreshCareerChip() { const el = $('careerWins'); if (el) el.textContent = `${totalWins()} wins`; }
function buildCareer() {
  const fav = Object.entries(PROF.weapons).sort((a, b) => b[1] - a[1])[0];
  const favName = fav ? ((HELP_WEAPONS.find(w => w.id === fav[0]) || {}).name || fav[0]) : null;
  const acc = PROF.shots ? Math.round((PROF.hits / PROF.shots) * 100) : 0;
  const MODES = [['duel', 'Duel'], ['ffa', 'Free-for-all'], ['boss', 'Boss Fight'], ['aliens', 'Aliens'], ['golf', 'Golf']];
  $('careerStats').innerHTML =
    MODES.map(([id, nm]) => {
      const s = PROF.modes[id] || { w: 0, l: 0 };
      return `<div class="cs-row"><span>${nm}</span><b>${s.w} W – ${s.l} L</b></div>`;
    }).join('') +
    `<div class="cs-row cs-sep"><span>Accuracy</span><b>${acc}% (${PROF.hits}/${PROF.shots})</b></div>` +
    `<div class="cs-row"><span>Favourite weapon</span><b>${favName || '—'}</b></div>` +
    `<div class="cs-row"><span>Kills</span><b>${PROF.kills}</b></div>` +
    `<div class="cs-row"><span>Most damage, one shot</span><b>${PROF.maxDmg || 0}</b></div>` +
    `<div class="cs-row"><span>Longest hit</span><b>${PROF.longest ? PROF.longest.toLocaleString() + ' u' : '—'}</b></div>` +
    `<div class="cs-row"><span>Best golf round</span><b>${PROF.golfBest != null ? PROF.golfBest + ' strokes' : '—'}</b></div>` +
    `<div class="cs-row"><span>Holes in one</span><b>${PROF.aces || 0}</b></div>` +
    `<div class="cs-row"><span>Alien invasion kills, best run</span><b>${PROF.hordeBest.aliens || 0}</b></div>`;
  // Every challenge SHOWS what it actually asks for — no hidden tooltips. The
  // two that hand over a tank paint say so up front, so the reward is a reason
  // to go after them rather than a surprise afterwards.
  $('careerAchs').innerHTML = ACHS.map(([id, nm, desc]) => {
    const got = !!PROF.ach[id];
    const paint = SKIN_FOR_ACH[id];
    return `<div class="ach${got ? ' got' : ''}">` +
      `<span class="ach-ic">${got ? UI_IC.crown : UI_IC.lock}</span>` +
      `<span class="ach-txt"><b>${nm}</b><i>${desc}${paint ? ` — unlocks the ${paint} paint` : ''}</i></span></div>`;
  }).join('');
}
$('careerBtn').onclick = () => { buildCareer(); $('careerModal').classList.remove('hidden'); };
$('careerTabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab'); if (!t) return;
  for (const el of $('careerTabs').children) el.classList.toggle('active', el === t);
  for (const pane of document.querySelectorAll('#careerModal .tabpane'))
    pane.classList.toggle('active', pane.dataset.pane === t.dataset.tab);
});
$('careerCloseBtn').onclick = () => $('careerModal').classList.add('hidden');
$('careerModal').onclick = (e) => { if (e.target.id === 'careerModal') $('careerModal').classList.add('hidden'); };
refreshCareerChip();
$('helpBtn').onclick = () => { closeStageMenus(); openHelp(); };
$('helpHomeBtn').onclick = openHelp;
$('helpCloseBtn').onclick = closeHelp;
$('helpModal').onclick = (e) => { if (e.target.id === 'helpModal') closeHelp(); };
// Escape closes the manual. Scoped to this modal on purpose: there is no global
// Escape handler in this app, and adding one would silently change behaviour
// for the five other overlays that have never had it.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if ($('helpModal').classList.contains('hidden')) return;
  e.preventDefault();
  closeHelp();
});

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
let lastT = performance.now();
let frameFailAt = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
  try {
    if (wbActive()) {
      // THE FIGHT'S FRAME (task C13; spec 6.1). The turn-based frame below
      // reads `S` from top to bottom; the fight never does, so it owns its
      // own state, camera and replay, and this loop only hands it the time.
      // Only what a fight borrows from `S` is stepped here: the flash and the
      // shake its blasts add through detonate decay as stepEffects decays
      // them, and the flash is washed over the picture as draw() washes it,
      // so a held match comes back with neither left over.
      if (view.dispW !== (canvas.clientWidth || 0) || view.dispH !== (canvas.clientHeight || 0)) resize();
      WB.frame(dt, now);
      S.flash = Math.max(0, S.flash - dt * 1.6);
      S.shake = Math.max(0, S.shake - dt * 30);
      const flashA = MOTION_OK ? S.flash : S.flash * 0.25;
      if (flashA > 0.01) { ctx.fillStyle = `rgba(255,240,210,${flashA})`; ctx.fillRect(0, 0, view.cssW, view.cssH); }
    } else {
      if (S.terrain) {
        stepKillcam(dt);                     // real time: bars, phases, audio cue
        const sdt = dt * killcamScale();     // battlefield time (=== dt outside a killcam)
        advanceAnim(sdt); stepTerrainAnim(sdt); stepEffects(sdt);
        updateCamera(dt);                    // camera eases in REAL time, so it never crawls
      }
      draw();
      if (S.playing) updateWatching();   // rides the existing loop; no new timer
    }
  } catch (err) {
    // ONE bad frame must never kill the loop. Before this guard, any throw in
    // here skipped the rAF re-arm below and froze the canvas on whatever had
    // painted — usually just the sky (drawn first, screen-space), with the
    // DOM alive around it and only a full reload as the cure (Jordan's
    // 'sky-only' report, 2026-07-31). Now: log it, launder the context (the
    // canvas.width assignment in resize() resets the FULL ctx state including
    // a leaked save-stack/transform/alpha from the aborted draw), re-seat the
    // camera, and carry on.
    if (now - frameFailAt > 2000) { frameFailAt = now; console.error('frame recovered from:', err); }
    // A follow caught in the throw is dropped with it, so the camera snaps
    // back to your framing below and the next shot starts its follow clean.
    S.follow = null; S.followTo = null;
    try {
      resize();
      ctx.globalAlpha = 1; ctx.setLineDash([]); ctx.textAlign = 'left'; ctx.lineCap = 'butt';
      snapCamera();
    } catch {}
  }
  requestAnimationFrame(frame);
}

// Keep playback advancing while the tab is hidden (rAF pauses there).
let bgLast = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(2, (now - bgLast) / 1000);
  bgLast = now;
  // Never during a fight: the held match waits, untouched, until the player
  // leaves it (its resume brings it back), and the fight replays from server
  // time on its own when the page is shown again.
  if (document.hidden && S.terrain && !wbActive()) {
    stepKillcam(dt);                     // must still run, or pendingOver never releases
    const sdt = dt * killcamScale();
    advanceAnim(sdt); stepTerrainAnim(sdt); stepEffects(sdt);
  }
}, 400);

// A blast's particles, damage floaters, rings and quake columns age here, on
// the battlefield's dt. stepEffects calls it at the point these lines always
// stood, and a World Boss fight calls it (WB_HOST.fx.step) for the blasts it
// lends detonate() to, so both age by the same code.
function stepBlastFx(dt) {
  for (const p of S.particles) { p.age += dt; p.vy += 900 * (p.g ?? 1) * dt; p.x += p.vx * dt; p.y += p.vy * dt; }
  S.particles = S.particles.filter(p => p.age < p.life);
  for (const f of S.floaters) { f.age += dt; f.y -= 90 * dt; }
  S.floaters = S.floaters.filter(f => f.age < f.life);
  for (const r of S.rings) r.age += dt;
  S.rings = S.rings.filter(r => r.age < r.life);
  for (const q of S.quakes) q.age += dt;
  S.quakes = S.quakes.filter(q => q.age < q.life);
}

function stepEffects(dt) {
  stepWarp(dt);
  stepMushroom(dt);
  stepPlane(dt);
  // Supply crates float down on their chutes (~2.4s), purely cosmetic — the
  // server considers a crate collectable the moment it broadcasts it.
  for (const c of S.crates) if (c.dropT < 1) c.dropT = Math.min(1, c.dropT + dt / 4.6);
  // Staggered chain explosions from barrels/bunkers.
  if (S.chainQueue.length) {
    const now = performance.now();
    const due = S.chainQueue.filter(q => q.at <= now);
    if (due.length) {
      S.chainQueue = S.chainQueue.filter(q => q.at > now);
      for (const q of due) detonate(q.det);
    }
  }
  // Barrel runs back out to battery (shaped by recAmt in drawTank).
  for (let i = 0; i < S.n; i++) if (S.recoil[i] > 0) S.recoil[i] = Math.max(0, S.recoil[i] - dt * 3.4);
  // Muzzle blasts age on their own clock — they are NOT particles.
  if (S.muzzle.length) {
    for (const mz of S.muzzle) mz.age += dt;
    S.muzzle = S.muzzle.filter(mz => mz.age < mz.life);
  }
  // Drive lean: the hull leans into the direction of travel, then rocks back and
  // settles when you stop (a damped spring — so movement never looks stale).
  const now = performance.now();
  for (let i = 0; i < S.n; i++) {
    if (now - (S.moveAt[i] || 0) > 130) S.leanTarget[i] = 0;    // stopped driving
    const k = 150, damp = 9.5;
    S.leanV[i] += ((S.leanTarget[i] || 0) - S.lean[i]) * k * dt;
    S.leanV[i] -= S.leanV[i] * damp * dt;
    S.lean[i] += S.leanV[i] * dt;
  }
  S.flash = Math.max(0, S.flash - dt * 1.6);
  S.shake = Math.max(0, S.shake - dt * 30);
  stepBlastFx(dt);
  if (S.particles.length < 220) {
    for (const h of S.hazards) {
      if (h.type === 'fire') {
        // Embers + rolling smoke pouring off the blaze.
        for (let n = 0; n < 3; n++) {
          if (Math.random() > dt * 16) continue;
          const fx = h.x + (Math.random() - 0.5) * h.r * 1.8;
          // The blaze itself is the flame TONGUES in drawHazards(); these are only
          // sparks and a little back-layer haze, so a tank standing in the fire
          // stays fully readable.
          const ember = Math.random() < 0.82;
          S.particles.push({
            x: fx, y: surfaceAt(fx) - 10,
            vx: (Math.random() - 0.5) * 190, vy: -300 - Math.random() * 320,
            life: ember ? 0.55 + Math.random() * 0.5 : 1.0 + Math.random() * 0.7, age: 0,
            r: ember ? 1.6 + Math.random() * 2.2 : 10 + Math.random() * 12,
            g: ember ? 0.12 : 0.05,
            shape: ember ? 'spark' : undefined,
            color: ember
              ? (Math.random() < 0.5 ? 'rgba(255,208,90,0.95)' : 'rgba(255,130,40,0.9)')
              : 'rgba(70,62,58,0.28)',
          });
        }
      }
    }
    if (S.playing) {
      for (let i = 0; i < S.n; i++) {
        const hp = S.hp[i];
        if (S.alive[i] === false || hp > S.maxHp * 0.45 || hp <= 0) continue;
        const heavy = hp <= S.maxHp * 0.2;
        if (Math.random() < dt * (heavy ? 13 : 5)) {
          const t = S.tanks[i];
          S.particles.push({
            x: t.x + (Math.random() - 0.5) * 50, y: t.y - 60,
            vx: (Math.random() - 0.5) * 40 + 15, vy: -140 - Math.random() * 130,
            life: 1.1 + Math.random() * 0.7, age: 0,
            r: heavy ? 9 : 6,
            color: heavy ? 'rgba(35,35,42,0.5)' : 'rgba(105,105,115,0.38)',
          });
          if (heavy && Math.random() < 0.5) {
            S.particles.push({ x: t.x + (Math.random() - 0.5) * 40, y: t.y - 45, vx: (Math.random() - 0.5) * 60, vy: -110, life: 0.45, age: 0, r: 2.4, shape: 'spark', color: '#ffb45a' });
          }
        }
      }
    }
  }
}

function draw() {
  if (view.dispW !== (canvas.clientWidth || 0) || view.dispH !== (canvas.clientHeight || 0)) resize();
  const { cssW, cssH } = view;
  ctx.save();
  // Gated here, at the one place shake is APPLIED, so all six writers are covered.
  // The shake moves the whole picture, the sky too, so the strip along the edge it
  // moves away from is left unpainted and keeps the last frame's pixels. A canvas
  // resize() has just cleared has none: that strip would stay transparent, and the
  // page would show through it (the dock changing height as a blast lands, with
  // the camera looking above the world's top edge). So a cleared canvas is drawn
  // once unshaken, whole, and the shake goes on from the next frame.
  if (MOTION_OK && S.shake > 0.15 && !canvasBlank) ctx.translate((Math.random() - 0.5) * S.shake, (Math.random() - 0.5) * S.shake);
  canvasBlank = false;

  drawSky(cssW, cssH);
  if (S.terrain) {
    drawPlane();              // in the sky, BEFORE the terrain — peaks occlude it
    drawTerrain(cssW, cssH);
    drawLava(cssW, cssH);
    drawTrees();
    drawProps();
    drawCrates();
    drawGolfBunkers();
    drawGolfWater();
    drawTeeBox();
    drawGolfCup();
    drawGolfBounds();
    drawHazards();
    drawMushroom();               // nuke column — biggest and furthest back, BEHIND the tanks
    drawParticles(true);          // soft discs (fire glow, smoke, dust) — BEHIND the tanks
    // Tanks may now share an x (crossing is legal), and a hull is 2 x TANK_HW (746)
    // world units wide — so draw the tank that matters LAST: the acting seat on top, then
    // yours. Cosmetic only; no state, no geometry change, drawTank untouched.
    {
      const order = [];
      for (let i = 0; i < S.n; i++) if (S.alive[i] !== false) order.push(i);
      order.sort((a, b) => (a === S.turn) - (b === S.turn) || (a === S.you) - (b === S.you));
      for (const i of order) {
        if (S.golf && S.golf.done && S.golf.done[i]) continue;   // holed out — in the clubhouse
        const kind = (S.kinds && S.kinds[i]) || (i === S.boss ? 'mech' : 'tank');
        if (kind === 'mech') drawMech(i);
        else if (kind === 'alien') drawAlien(i);
        else drawTankWarped(i);
        if (S.shield && S.shield[i] > 0) drawShieldAura(i);
      }
    }
    drawWarp();
    drawEdgeIndicators();
    drawCupIndicator();
    drawAim();
    drawProjectiles();
    drawMuzzleFlashes();      // over the gun and the shell, under damage numbers
    drawRings();
    drawQuakes();
    drawParticles(false);     // soil chips + sparks — too small to ever hide a tank
    drawFloaters();
  }
  ctx.restore();

  drawAimGuide();                 // first-play gesture demo — screen space, above the shake
  // The coach card's visibility depends on turn, anim and open overlays, none
  // of which fire a single reliable event — so it is re-evaluated here, beside
  // the demo it accompanies. renderCoach() writes to the DOM only when
  // something actually changed, so the steady state is a handful of reads.
  renderCoach();
  // Scaled, not removed: with reduced motion the blast should still register,
  // just not as a full-strength wash across the whole screen.
  const flashA = MOTION_OK ? S.flash : S.flash * 0.25;
  if (flashA > 0.01) { ctx.fillStyle = `rgba(255,240,210,${flashA})`; ctx.fillRect(0, 0, cssW, cssH); }
  drawKillcam(cssW, cssH);        // bars/vignette sit outside the shake transform
}

// Posterized bright daytime sky (Level-6 look) — flat blue bands, a chunky
// pixel sun and a couple of blocky clouds. Drawn in screen space (a skybox).
// ---- Biome themes -----------------------------------------------------------
// One entry per server biome. sky = posterized bands, tl = terrain depth layers
// (same shape as the old TLAYERS), trees = canopy rows, dead = skeletal trees.
const BIOME_THEMES = {
  alpine:   { sky: ['#3fb0ff', '#54bcff', '#74caff', '#93d6ff', '#b0e2ff'],
              tl: [[55, '#83cf4f'], [230, '#4e9235'], [820, '#6b4d28'], [Infinity, '#3a2a14']] },
  desert:   { sky: ['#ffb45a', '#ffc478', '#ffd79a', '#ffe7bd', '#fff3d9'],
              tl: [[55, '#eecf8a'], [230, '#d8b269'], [820, '#a97f42'], [Infinity, '#6b4c24']] },
  ice:      { sky: ['#9fd2ff', '#b6deff', '#cde9ff', '#e1f2ff', '#f2faff'],
              tl: [[55, '#f2f8ff'], [230, '#c3ddf2'], [820, '#7d9fc0'], [Infinity, '#3c526b']] },
  volcanic: { sky: ['#2a1418', '#3c1b1c', '#552420', '#742e20', '#93401f'],
              tl: [[55, '#6b5a52'], [230, '#544741'], [820, '#3a322e'], [Infinity, '#221d1b']], dead: true },
  ruins:    { sky: ['#8fa6b8', '#a3b6c4', '#b8c8d2', '#ccd8e0', '#dfe8ed'],
              tl: [[55, '#7f9c60'], [230, '#5d7a48'], [820, '#5c5347'], [Infinity, '#37312a']] },
};
let THEME = BIOME_THEMES.alpine;
let SKY_BANDS = THEME.sky;
const B = 1;                                    // draw at native backing res; the low-res canvas does the pixelation
function pxRect(x, y, w2, h2) { const q = v => Math.round(v / B) * B; ctx.fillRect(q(x), q(y), q(w2), q(h2)); }
function pxDisc(cx, cy, r, col) { ctx.fillStyle = col; for (let y = -r; y <= r; y += B) for (let x = -r; x <= r; x += B) if (x * x + y * y <= r * r + r * B * 0.5) ctx.fillRect(Math.round((cx + x) / B) * B, Math.round((cy + y) / B) * B, B, B); }
function cloud(cx, cy, s) {
  ctx.fillStyle = '#ffffff';
  pxRect(cx - 26 * s, cy, 52 * s, 10 * s);
  pxRect(cx - 16 * s, cy - 8 * s, 34 * s, 10 * s);
  ctx.fillStyle = '#dceeff';
  pxRect(cx - 26 * s, cy + 8 * s, 52 * s, 4 * s);
}
function drawSky(w, h) {
  const bh = h / SKY_BANDS.length;
  for (let i = 0; i < SKY_BANDS.length; i++) {
    ctx.fillStyle = SKY_BANDS[i];
    ctx.fillRect(0, Math.floor(i * bh), w, Math.ceil(bh) + 1);
  }
  // pixel sun with a soft halo
  const sx = Math.round(w * 0.84), sy = Math.round(h * 0.17);
  pxDisc(sx, sy, 56, 'rgba(255,244,190,.22)');
  pxDisc(sx, sy, 34, '#fff2a8');
  pxDisc(sx, sy, 26, '#ffe873');
  cloud(w * 0.16, h * 0.16, 1.15);
  cloud(w * 0.5, h * 0.1, 0.85);
}

// Terrain colours: exactly FOUR shades, each a fixed DEPTH BELOW THE SURFACE.
// Because every seam is "surface + constant depth", the colour lines follow the
// terrain's angle (parallel to the slope) instead of running flat — no more
// horizontal banding. Two greens on top, two browns below.
let TLAYERS = [
  [55,        '#83cf4f'],   // bright grass cap (0..55 world units below surface)
  [230,       '#4e9235'],   // deeper green slope
  [820,       '#6b4d28'],   // brown soil
  [Infinity,  '#3a2a14'],   // deep dirt to the base
];
// ---- Burn scars -------------------------------------------------------------
// Fire never moves dirt — it blackens it. The server sends merged world-x ranges
// (S.scorch); each terrain column inside one has its TOP layers tinted toward
// charcoal, hardest at the grass cap and fading with depth, plus a thin crust
// line right on the surface. Every tint string is precomputed at load, so the
// per-column loop only ever does a fillStyle swap — no per-frame allocation.
const SCORCH_FEATHER = 300;                    // world units of soft edge each side
const SCORCH_STEPS = 6;                        // quantised tint levels
const SCORCH_TINT = [0.90, 0.62, 0.24, 0.06];  // how hard each TLAYER chars
const SCORCH_CHAR = [24, 19, 16];              // charcoal target colour
function mixToward(hex, rgb, t) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return `rgb(${Math.round(r + (rgb[0] - r) * t)},${Math.round(g + (rgb[1] - g) * t)},${Math.round(b + (rgb[2] - b) * t)})`;
}
// TCHAR[layer][step] — step 0 is byte-identical to the clean colour.
const buildTCHAR = () => TLAYERS.map((L, li) =>
  Array.from({ length: SCORCH_STEPS + 1 }, (_, s) =>
    mixToward(L[1], SCORCH_CHAR, (s / SCORCH_STEPS) * SCORCH_TINT[li])));
let TCHAR = buildTCHAR();

// Swap every biome-coloured table in one place. Called from applySnapshot, so a
// resume or a golf hole change restyles the whole battlefield atomically.
function setBiomeTheme(biome) {
  THEME = BIOME_THEMES[biome] || BIOME_THEMES.alpine;
  SKY_BANDS = THEME.sky;
  TLAYERS = THEME.tl;
  TCHAR = buildTCHAR();
}
const SCORCH_CRUST = Array.from({ length: SCORCH_STEPS + 1 },
  (_, s) => `rgba(12,10,8,${((s / SCORCH_STEPS) * 0.6).toFixed(3)})`);

// Burn intensity 0 (clean) .. 1 (fully charred) at a world x.
function scorchAt(wx) {
  let k = 0;
  for (const s of S.scorch) {
    if (wx < s.a - SCORCH_FEATHER || wx > s.b + SCORCH_FEATHER) continue;
    const d = wx < s.a ? s.a - wx : (wx > s.b ? wx - s.b : 0);
    const v = d <= 0 ? 1 : 1 - d / SCORCH_FEATHER;
    if (v > k) { k = v; if (k >= 1) break; }
  }
  return k;
}

// Concrete deck lookup for the ruins biome. Ranges are few (≤5), so a linear
// scan per column is cheap.
function ruinAt(wx) {
  if (!S.ruins || !S.ruins.length) return null;
  for (const r of S.ruins) if (r.alive !== false && wx >= r.a && wx <= r.b) return r;
  return null;
}
const RUIN_COLS = [[90, '#cdd6dd'], [430, '#99a3ab'], [Infinity, '#565f66']];

function drawTerrain(w, h) {
  const z = cam.zoom;                            // low-res px per world unit
  const burnt = S.scorch && S.scorch.length > 0;
  const crustPx = Math.max(1, Math.round(26 * z));
  for (let sx = 0; sx < w; sx++) {
    const wxc = s2wx(sx + 0.5);
    // Letterbox when zoomed out past the map, except in golf: there the camera
    // shows the out-of-bounds strip past each end on purpose, and it needs
    // ground under it. surfaceAt() holds the end column's height, so the
    // course runs on flat past the line, and drawGolfBounds() darkens it.
    if ((wxc < 0 || wxc > WW()) && S.mode !== 'golf') continue;
    const surf = wy2s(surfaceAt(wxc));
    if (surf >= h) continue;
    const sc = burnt ? Math.round(scorchAt(wxc) * SCORCH_STEPS) : 0;
    const golfC = S.golf ? golfTopColor(wxc, TLAYERS[0][1]) : null;
    const golfDeep = golfC && golfSandAt(wxc) ? 'rgb(216,196,150)' : null;   // bunkers get real depth
    let top = surf;
    // Indestructible concrete reads as concrete, not painted grass — but only
    // while the deck itself is the surface (dirt piled on top covers it).
    const ruin = ruinAt(wxc);
    if (ruin && Math.abs(S.terrain[Math.round(wxc)] - ruin.top) < 60) {
      for (let li = 0; li < RUIN_COLS.length; li++) {
        const bottom = RUIN_COLS[li][0] === Infinity ? h : surf + RUIN_COLS[li][0] * z;
        const y0 = Math.max(0, Math.round(top)), y1 = Math.min(h, Math.round(bottom));
        if (y1 > y0) { ctx.fillStyle = RUIN_COLS[li][1]; ctx.fillRect(sx, y0, 1, y1 - y0); }
        top = bottom;
        if (top >= h) break;
      }
      continue;
    }
    for (let li = 0; li < TLAYERS.length; li++) {
      const bottom = TLAYERS[li][0] === Infinity ? h : surf + TLAYERS[li][0] * z;
      const y0 = Math.max(0, Math.round(top)), y1 = Math.min(h, Math.round(bottom));
      if (y1 > y0) { ctx.fillStyle = (li === 0 && golfC) ? golfC : (li === 1 && golfDeep) ? golfDeep : TCHAR[li][sc]; ctx.fillRect(sx, y0, 1, y1 - y0); }
      top = bottom;
      if (top >= h) break;
    }
    if (sc > 0) {                                // charred crust right on the surface
      const cy0 = Math.max(0, Math.round(surf));
      const ch = Math.min(h - cy0, crustPx);
      if (ch > 0) { ctx.fillStyle = SCORCH_CRUST[sc]; ctx.fillRect(sx, cy0, 1, ch); }
    }
  }
}

// Blocky pixel pines — spaced out, a bit taller.
function drawTrees() {
  const { cssW } = view;
  const palms = !!S.golf && S.biome === 'desert';   // oasis course: palms, not pines
  for (const t of S.trees) {
    const gy = surfaceAt(t.x);
    if (gy - t.y0 > 60) continue;                 // ground was blasted away — tree destroyed
    const sx = Math.round(wx2s(t.x));
    if (sx < -60 || sx > cssW + 60) continue;
    const sy = Math.round(wy2s(gy));
    const hgt = Math.max(5, 340 * t.s * cam.zoom);   // Max Alpine — larger pines
    if (palms) { drawPalm(sx, sy, hgt * 1.15, t.x); continue; }
    const u = hgt / 6;
    ctx.fillStyle = '#4a3320';
    ctx.fillRect(sx - u * 0.35, sy - u * 1.5, u * 0.7, u * 1.6);
    const burn = (S.scorch && S.scorch.length) ? scorchAt(t.x) : 0;
    const rows = (burn > 0.45 || THEME.dead)
      ? [[5, '#2a241d'], [4, '#332c23'], [2.9, '#2a241d'], [1.7, '#332c23']]   // burnt to a black skeleton
      : [[5, '#2f5a2b'], [4, '#3a6f34'], [2.9, '#2f5a2b'], [1.7, '#3a6f34']];
    let y = sy - u * 1.4;
    for (const [wMul, col] of rows) {
      const rw = u * wMul;
      ctx.fillStyle = col;
      ctx.fillRect(sx - rw / 2, y - u * 1.15, rw, u * 1.2);
      y -= u * 1.1;
    }
  }
}

// A palm for the desert golf holes: a gently curving trunk of stacked,
// narrowing segments with bark rings, a crown of six drooping fronds
// (quadratic blades — leaf shapes, not fire-FX discs) and a pair of
// coconuts. Lean alternates by position so a stand of palms sways both ways.
function drawPalm(sx, sy, hgt, wx) {
  const u = hgt / 6;
  const lean = ((Math.round(wx / 97) % 2) ? 1 : -1) * u * 0.55;
  ctx.fillStyle = '#9a7146';
  let px = sx, py = sy;
  for (let i = 0; i < 5; i++) {
    const w2 = u * (0.62 - i * 0.06);
    px = sx + lean * Math.pow(i / 4, 1.6);
    ctx.fillRect(px - w2 / 2, py - u * 1.35, w2, u * 1.45);
    if (i % 2) {                                   // bark ring
      ctx.fillStyle = '#7c5a36';
      ctx.fillRect(px - w2 / 2, py - u * 0.32, w2, u * 0.18);
      ctx.fillStyle = '#9a7146';
    }
    py -= u * 1.3;
  }
  const cx2 = px, cy2 = py;
  const F = [[-1.9, -0.4], [-1.5, -1.05], [-0.6, -1.5], [0.6, -1.5], [1.5, -1.05], [1.9, -0.4]];
  for (let i = 0; i < F.length; i++) {
    const [dx, dy] = F[i];
    ctx.fillStyle = i % 2 ? '#2f7a3c' : '#3f8f4a';
    const tipX = cx2 + dx * u * 1.55, tipY = cy2 + dy * u * 1.2 + Math.abs(dx) * u * 0.38;   // tips droop
    ctx.beginPath();
    ctx.moveTo(cx2, cy2 + u * 0.15);
    ctx.quadraticCurveTo(cx2 + dx * u * 0.75, cy2 + dy * u * 0.9, tipX, tipY);
    ctx.quadraticCurveTo(cx2 + dx * u * 0.7, cy2 + dy * u * 0.55 + u * 0.3, cx2, cy2 + u * 0.4);
    ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#5c422a';                       // coconuts
  ctx.fillRect(cx2 - u * 0.38, cy2 + u * 0.1, u * 0.3, u * 0.3);
  ctx.fillRect(cx2 + u * 0.08, cy2 + u * 0.18, u * 0.3, u * 0.3);
}

// Lingering battlefield hazards: burning ground and toxic gas clouds.
function drawHazards() {
  const t = performance.now() / 1000;
  for (const h of S.hazards) {
    const scx = wx2s(h.x);
    if (scx < -view.cssW || scx > view.cssW * 2) continue;
    if (h.type === 'fire') {
      // Big, hectic blaze: many tongues, each flickering on its own rhythm and
      // wavering side to side so the fire never looks static.
      const n = 13;
      for (let k = 0; k < n; k++) {
        const seed = k * 2.393 + h.id;
        const fx = h.x + ((k / (n - 1)) * 2 - 1) * h.r * 0.92 + Math.sin(t * 3.1 + seed) * h.r * 0.07;
        const fy = surfaceAt(fx);
        const sway = Math.sin(t * 6.3 + seed * 1.7) * 0.28;
        const flick = 0.55 + 0.45 * Math.abs(Math.sin(t * 13 + seed * 2.1)) + 0.18 * Math.sin(t * 27 + seed);
        const sx = wx2s(fx), sy = wy2s(fy);
        const fh = Math.max(10, h.r * 1.05 * cam.zoom) * flick;
        const fw = fh * 0.42;
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = '#e0350c';                       // deep red outer
        ctx.beginPath(); ctx.moveTo(sx + sway * fw * 2, sy - fh); ctx.quadraticCurveTo(sx + fw * 1.25, sy - fh * 0.42, sx, sy); ctx.quadraticCurveTo(sx - fw * 1.25, sy - fh * 0.42, sx + sway * fw * 2, sy - fh); ctx.fill();
        ctx.fillStyle = '#ff7a1e';                       // orange body
        ctx.beginPath(); ctx.moveTo(sx + sway * fw * 1.5, sy - fh * 0.74); ctx.quadraticCurveTo(sx + fw * 0.8, sy - fh * 0.3, sx, sy); ctx.quadraticCurveTo(sx - fw * 0.8, sy - fh * 0.3, sx + sway * fw * 1.5, sy - fh * 0.74); ctx.fill();
        ctx.fillStyle = '#ffe066';                       // white-hot core
        ctx.beginPath(); ctx.moveTo(sx + sway * fw, sy - fh * 0.42); ctx.quadraticCurveTo(sx + fw * 0.4, sy - fh * 0.16, sx, sy); ctx.quadraticCurveTo(sx - fw * 0.4, sy - fh * 0.16, sx + sway * fw, sy - fh * 0.42); ctx.fill();
      }
      ctx.globalAlpha = 1;
    } else { // gas
      const sy = wy2s(h.y);
      const pulse = 1 + 0.06 * Math.sin(t * 2 + h.id);
      ctx.globalAlpha = 0.20;
      ctx.fillStyle = '#9dde4b';
      for (let k = 0; k < 4; k++) {
        const ox = ((k % 2) * 2 - 1) * h.r * 0.35 * (k < 2 ? 1 : 0.5);
        const oy = -h.r * (0.12 + 0.14 * k);
        ctx.beginPath();
        ctx.ellipse(wx2s(h.x + ox), sy + oy * cam.zoom * 8, h.r * 0.62 * cam.zoom * pulse, h.r * 0.4 * cam.zoom * pulse, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}

// When a tank is off-screen, point to it from the screen edge.
function drawEdgeIndicators() {
  for (let i = 0; i < S.n; i++) {
    const t = S.tanks[i];
    if (!t || S.alive[i] === false) continue;
    const sx = wx2s(t.x);
    if (sx >= -10 && sx <= view.cssW + 10) continue;
    const left = sx < 0;
    const ex = left ? 14 : view.cssW - 14;
    // Stagger by seat so two off-screen tanks on the same edge don't overlap.
    const ey = Math.min(view.cssH - 60, Math.max(70, wy2s(t.y - 300))) + i * 22;
    const c = seatColor(i);
    ctx.fillStyle = c;
    ctx.beginPath();
    if (left) { ctx.moveTo(ex - 8, ey); ctx.lineTo(ex + 8, ey - 8); ctx.lineTo(ex + 8, ey + 8); }
    else { ctx.moveTo(ex + 8, ey); ctx.lineTo(ex - 8, ey - 8); ctx.lineTo(ex - 8, ey + 8); }
    ctx.closePath(); ctx.fill();
    if (i !== S.you) {
      const dist = Math.abs(t.x - S.tanks[S.you].x);
      ctx.font = '800 14px system-ui, sans-serif';
      ctx.textAlign = left ? 'left' : 'right';
      ctx.fillText(`${(dist / 1000).toFixed(1)}k`, left ? ex + 14 : ex - 14, ey + 5);
      ctx.textAlign = 'left';
    }
  }
}

// ---- Golf: the off-screen flag -----------------------------------------------
// Owner (2026-09-18): on a long hole the cup is often off-screen and nothing
// said where. Same language as the off-screen tank marker above — a chevron at
// the edge and a distance — plus a small flag glyph in the pin's own colours.
// It sits one band ABOVE the tank markers (those stagger downward), so the cup
// and your own tank at the same height never overlap. Gone once you have holed
// out, and whenever the cup is in view. Pure: draw and tap both read it.
function cupMarker() {
  const g = S.golf;
  if (S.mode !== 'golf' || !g || !g.cup || golfHoledMe()) return null;
  const sx = wx2s(g.cup.x);
  if (sx >= -10 && sx <= view.cssW + 10) return null;
  const left = sx < 0;
  const ex = left ? 14 : view.cssW - 14;
  const ey = Math.min(view.cssH - 60, Math.max(70, wy2s(surfaceAt(g.cup.x) - 300))) - 30;
  const me = S.tanks[S.you];
  return { left, ex, ey, dist: me ? Math.abs(g.cup.x - me.x) : null };
}
function drawCupIndicator() {
  const m = cupMarker(); if (!m) return;
  const { left, ex, ey } = m;
  ctx.fillStyle = '#ff3b30';                                    // the pin's flag red
  ctx.beginPath();
  if (left) { ctx.moveTo(ex - 8, ey); ctx.lineTo(ex + 8, ey - 8); ctx.lineTo(ex + 8, ey + 8); }
  else { ctx.moveTo(ex + 8, ey); ctx.lineTo(ex - 8, ey - 8); ctx.lineTo(ex - 8, ey + 8); }
  ctx.closePath(); ctx.fill();
  const fx = left ? ex + 18 : ex - 18;                          // the pole, beside the chevron
  ctx.fillStyle = '#e8ecf2';                                    // the pin's pole white
  ctx.fillRect(fx - 1, ey - 11, 2, 22);
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  if (left) { ctx.moveTo(fx + 1, ey - 11); ctx.lineTo(fx + 13, ey - 6); ctx.lineTo(fx + 1, ey - 1); }
  else { ctx.moveTo(fx - 1, ey - 11); ctx.lineTo(fx - 13, ey - 6); ctx.lineTo(fx - 1, ey - 1); }
  ctx.closePath(); ctx.fill();
  if (m.dist != null) {
    ctx.fillStyle = '#e8ecf2';
    ctx.font = '800 14px system-ui, sans-serif';
    ctx.textAlign = left ? 'left' : 'right';
    ctx.fillText(`${(m.dist / 1000).toFixed(1)}k`, left ? fx + 18 : fx - 18, ey + 5);
    ctx.textAlign = 'left';
  }
}
// The marker's touch target: chevron, glyph and distance, padded to a
// comfortable tap. Draw-space coordinates, like the pointer handler's.
function cupMarkerHit(x, y) {
  const m = cupMarker(); if (!m) return false;
  const x0 = m.left ? m.ex - 14 : m.ex - 84, x1 = m.left ? m.ex + 84 : m.ex + 14;
  return x >= x0 && x <= x1 && Math.abs(y - m.ey) <= 24;
}
// Owner decision: a tap on the marker pans the view to the cup. The camera
// centres on your tank plus S.panX (golf skips the survey blend), so this
// offset puts the cup mid-screen; same clamp as the pan buttons. The pan
// buttons bring the view back.
function panToCup() {
  cancelFollow();   // the pan to the cup is the player's own pan
  const g = S.golf; if (!g || !g.cup) return;
  const focus = S.tanks[S.you] || S.tanks[0]; if (!focus) return;
  S.panX = Math.max(-WW(), Math.min(WW(), g.cup.x - focus.x));
}

// ---- Battle tank size ----------------------------------------------------------
// The radius every battle tank is drawn in multiples of, in WORLD units: the
// sprite's r is TANK_R x zoom screen px, and game-core builds the hitbox and
// the muzzle from the same number, so the outline you see is the outline a
// shell hits at every zoom. A COPY of game-core's TANK_R: this is a classic
// script and cannot import it, so test/house-rules.mjs section 4 holds the two
// equal, the same guard as the mirrored ballistics constants. It was 240 until
// update 8, when the owner asked for battle tanks 15% bigger in every mode
// (2026-10-07): 240 x 1.15 = 276. The WARLORD (r x 1.8) and the alien saucers
// are drawn off the same r, so they grew with it and kept their proportions.
// The menu's pictures of the tank (bay.js tankURL) divide by this number, so
// those did NOT change size.
const TANK_R = 276;
// game-core's muzzle origin and putter tee, derived the same way from the same
// TANK_R, so the aim line starts where the server fires from to the unit
// (house rules section 4 holds each multiplier equal to game-core's).
const BARREL_LEN     = Math.round(1.71 * TANK_R);   // 472 — pivot -> muzzle tip
const BARREL_PIVOT_X = Math.round(0.47 * TANK_R);   // 130 — pivot forward of the hull centre
const TANK_CY        = Math.round(1.14 * TANK_R);   // 315 — pivot height above the ground point
const PUTT_AHEAD     = Math.round(1.46 * TANK_R);   // 403 — the putt's tee ahead of the tank
// game-core's puttTeeX, mirrored: the tee never passes the cup. When the cup
// is nearer than PUTT_AHEAD in the putt's direction the ball is struck on the
// cup, so the pace line starts there too (test/tank_size.mjs section 5). With
// no golf state yet the line starts PUTT_AHEAD out, as it always did, rather
// than throwing inside drawAim and losing the line.
function puttTeeX(tankX, pdir) {
  const cup = S.golf && S.golf.cup;
  const toCup = cup ? (cup.x - tankX) * pdir : -1;
  return toCup >= 0 && toCup < PUTT_AHEAD ? cup.x : tankX + pdir * PUTT_AHEAD;
}

function tankScreen(i) {
  const t = S.tanks[i];
  // Render on the LOCAL surface so tanks visibly ride collapsing ground down
  // (matches the server's final y once the crumble settles).
  // Tank is drawn at its TRUE world size (TANK_R world units x zoom, NO
  // clamp): the sprite outline then matches the server's world-space hitbox
  // pixel-for-pixel at every zoom, and the tank stays locked to the world (it
  // never changes size relative to the battlefield). A clamp here would draw
  // the tank off its hitbox at zoom extremes — the old "hitbox is wrong" bug.
  const r = TANK_R * cam.zoom;
  return { sx: wx2s(t.x), sy: wy2s(surfaceAt(t.x)), r };
}

// Compact military AFV in the player's chosen paint. Damaged tanks blacken
// with scorch (plus smoke and flames from stepEffects).
// "Clean Sweep" tank palette + barrel geometry. Shared by drawTank and the
// muzzle-blast helper so the shot always leaves the very end of the gun.

// ---- Paint jobs -----------------------------------------------------------------
// The menu swatch now paints the ARMOUR — hull, skirts, turret, hatch, mantlet —
// while tracks, wheels and gun steel stay military dark. The locked tank
// geometry is untouched; only fills change. Palettes derive from the three
// swatch tones and are cached per skin.
const hexRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const rgbHex = (c) => '#' + c.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const hexMix = (a, b, t) => { const A = hexRgb(a), B = hexRgb(b); return rgbHex([0, 1, 2].map(k => A[k] + (B[k] - A[k]) * t)); };
const PAINT_CACHE = {};
function tankPaint(skinId) {
  if (PAINT_CACHE[skinId]) return PAINT_CACHE[skinId];
  const sk = SKINS[skinId] || SKINS.olive;
  const pal = {
    skirt: hexMix(sk.dark, '#0c0e12', 0.25), skirtDk: hexMix(sk.dark, '#0c0e12', 0.45),
    hull: sk.mid, hullLite: hexMix(sk.mid, sk.lite, 0.55),
    turret: hexMix(sk.mid, '#0c0e12', 0.22), hatch: hexMix(sk.mid, '#0c0e12', 0.08),
    mantlet: hexMix(sk.mid, sk.lite, 0.3),
  };
  PAINT_CACHE[skinId] = pal;
  return pal;
}

const TANK_G = {
  track: '#121418', wheel: '#252931', skirt: '#2e333b', skirtDk: '#262b32',
  hull: '#3a3f47', hullLite: '#474d57', turret: '#31363d', hatch: '#3e444d',
  mantlet: '#4b525c', barrel: '#5b626c', barrelLite: '#6d747f',
  brake: '#434952', brakeSlot: '#23272e',
};
const BARREL = { ox: 0.47, oy: -0.72, len: 1.45, brake: 0.26 };
// Recoil: how far the gun tube telescopes back INTO the mantlet, in tank radii,
// and the shape of the run-out. Kept here so drawTank and the muzzle pass agree.
const REC_MAX = 0.62;
const recAmt = (i) => Math.pow(S.recoil[i] || 0, 1.8);   // slams back, eases into battery

// Local slope the tank sits on (also used for the muzzle position).
function tankTilt(i, r) {
  if (i === S.boss) return 0;                    // the mech stands level on its struts
  const wx = S.tanks[i].x;
  const wSpan = Math.max(30, (r * 1.15) / Math.max(cam.zoom, 1e-4));
  const t = Math.atan2(surfaceAt(wx + wSpan) - surfaceAt(wx - wSpan), 2 * wSpan);
  return Math.max(-0.6, Math.min(0.6, t)) + (S.lean[i] || 0);
}

// World position of the very end of the barrel — where shots and the muzzle
// blast come from. Mirrors drawTank's tilt/lift transform.
// ---------------------------------------------------------------------------
// WARLORD-7 — the boss mecha-tank. Its OWN renderer (the player tank art is
// locked and untouched): a wide tracked chassis under hydraulic struts, an
// armoured torso with a glowing eye slit, a shoulder missile rack, and a spinal
// rail gun that follows its aim and shares the recoil spring. Drawn ~1.8x the
// player silhouette to match its server hitbox scale.
// ---------------------------------------------------------------------------
// The WARLORD-7 mecha-tank. Modelled on its concept art: a hunched armoured
// carcass on QUAD track pods, desert digi-camo plating, a beaked sensor cowl,
// one arm ending in a triple gatling cluster (this is the gun that follows its
// aim) and the other in a raised missile-pod claw, a six-tube rocket rack on
// its back — and a ridge of armour spikes down the spine, because it earned
// them. Deterministic pixel-camo (no per-frame RNG), polygons and rects only.
const MEK = {
  tan: '#b3a175', dk: '#7e7050', pale: '#d7c89c', patch: '#665d42',
  gun: '#3a3e35', dark: '#23262c', glow: '#ff3b30', steel: '#8d9298',
};
function camoPatch(x, y, w, h, seed) {
  // stable two-tone digital camo: cell grid with a hash deciding each cell
  const cols = 6, rows = 3;
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const hsh = Math.abs((seed * 73856093) ^ (cx * 19349663) ^ (cy * 83492791)) % 100;
      if (hsh < 26) ctx.fillStyle = MEK.patch;
      else if (hsh < 44) ctx.fillStyle = MEK.pale;
      else continue;
      ctx.fillRect(x + (cx / cols) * w, y + (cy / rows) * h, w / cols * 0.86, h / rows * 0.8);
    }
  }
}
function drawMech(i) {
  if (!S.tanks[i]) return;
  let { sx, sy, r } = tankScreen(i);
  r *= 1.8;
  const dir = facingOf(i);
  ctx.save();

  // ground shadow spanning both pods
  ctx.fillStyle = 'rgba(10,12,16,0.35)';
  ctx.fillRect(sx - r * 1.75, sy - r * 0.04, r * 3.5, r * 0.12);

  // QUAD tracks: two armoured pods, each a full track unit with skirt + wheels
  for (const [px0, px1] of [[-1.7, -0.12], [0.12, 1.7]]) {
    const x0 = sx + px0 * r, x1 = sx + px1 * r, w = x1 - x0;
    ctx.fillStyle = MEK.dark;                                   // track run
    ctx.fillRect(x0, sy - r * 0.42, w, r * 0.42);
    ctx.fillStyle = '#14171c';                                  // road wheels
    for (let k = 0; k < 3; k++) ctx.fillRect(x0 + w * (0.14 + k * 0.3), sy - r * 0.3, w * 0.16, r * 0.24);
    ctx.fillStyle = MEK.tan;                                    // armoured skirt
    ctx.fillRect(x0 - r * 0.06, sy - r * 0.66, w + r * 0.12, r * 0.3);
    camoPatch(x0 - r * 0.06, sy - r * 0.66, w + r * 0.12, r * 0.3, 11 + px0 * 7);
    ctx.fillStyle = MEK.dk;                                     // skirt lip
    ctx.fillRect(x0 - r * 0.06, sy - r * 0.4, w + r * 0.12, r * 0.07);
  }

  // hull deck bridging the pods
  ctx.fillStyle = MEK.dk;
  ctx.fillRect(sx - r * 1.2, sy - r * 0.86, r * 2.4, r * 0.26);
  const hpFrac = S.hpMax && S.hpMax[i] ? Math.max(0, (S.hp[i] || 0) / S.hpMax[i]) : 1;
  const tnow = performance.now();

  // hunched torso: a big beaked carcass leaning over its facing
  const lean = dir * r * 0.16;
  ctx.fillStyle = MEK.tan;
  ctx.beginPath();
  ctx.moveTo(sx - r * 1.0 + lean * 0.2, sy - r * 0.84);              // rear hip
  ctx.lineTo(sx - r * 1.16 + lean, sy - r * 1.9);                    // rear shoulder hump
  ctx.lineTo(sx - r * 0.3 + lean, sy - r * 2.42);                    // spine crest
  ctx.lineTo(sx + r * 0.62 + lean, sy - r * 2.3);                    // brow
  ctx.lineTo(sx + r * 1.12 + lean, sy - r * 1.72);                   // beak tip
  ctx.lineTo(sx + r * 0.78 + lean, sy - r * 1.34);                   // jaw
  ctx.lineTo(sx + r * 0.88 + lean * 0.4, sy - r * 0.84);             // front hip
  ctx.closePath(); ctx.fill();
  camoPatch(sx - r * 1.05 + lean, sy - r * 2.3, r * 1.9, r * 1.3, 29);
  ctx.fillStyle = MEK.dk;                                            // underbelly shade
  ctx.fillRect(sx - r * 0.98 + lean * 0.5, sy - r * 1.06, r * 1.8, r * 0.22);

  // reactor heart: a caged core in the torso, pulsing hotter as the WARLORD
  // takes damage — at low health it beats fast and angry.
  const beat = 0.55 + 0.45 * Math.sin(tnow / (hpFrac < 0.35 ? 130 : 320));
  const rcx = sx - r * 0.18 + lean, rcy = sy - r * 1.5;
  ctx.fillStyle = `rgba(255,${Math.round(120 * hpFrac + 40)},30,${(0.35 + 0.45 * beat).toFixed(2)})`;
  ctx.fillRect(rcx - r * 0.17, rcy - r * 0.17, r * 0.34, r * 0.34);
  ctx.fillStyle = MEK.dark;                                          // cage bars
  ctx.fillRect(rcx - r * 0.2, rcy - r * 0.035, r * 0.4, r * 0.07);
  ctx.fillRect(rcx - r * 0.035, rcy - r * 0.2, r * 0.07, r * 0.4);

  // battle damage: below half health the plating blackens and arcs spit
  if (hpFrac < 0.5) {
    ctx.fillStyle = 'rgba(16,14,12,0.55)';
    ctx.fillRect(sx - r * 0.85 + lean, sy - r * 2.1, r * 0.5, r * 0.34);
    ctx.fillRect(sx + r * 0.15 + lean, sy - r * 1.35, r * 0.42, r * 0.26);
    ctx.fillRect(sx - r * 1.35, sy - r * 0.6, r * 0.4, r * 0.2);
    if (Math.sin(tnow / 90 + i) > 0.86) {                           // sputtering short-circuit
      ctx.strokeStyle = '#8affde'; ctx.lineWidth = Math.max(1, r * 0.05);
      ctx.beginPath();
      ctx.moveTo(sx - r * 0.6 + lean, sy - r * 1.95);
      ctx.lineTo(sx - r * 0.48 + lean, sy - r * 1.78);
      ctx.lineTo(sx - r * 0.58 + lean, sy - r * 1.66);
      ctx.stroke();
    }
  }

  // beak cowl plating + eye visor (glows toward its facing)
  ctx.fillStyle = MEK.dk;
  ctx.beginPath();
  ctx.moveTo(sx + r * 0.3 + lean, sy - r * 2.3);
  ctx.lineTo(sx + r * 1.12 + lean, sy - r * 1.72);
  ctx.lineTo(sx + r * 0.78 + lean, sy - r * 1.34);
  ctx.lineTo(sx + r * 0.34 + lean, sy - r * 1.78);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = MEK.glow;
  ctx.fillRect(sx + r * (0.4 + 0.1 * dir) + lean, sy - r * 2.02, r * 0.42, Math.max(1.5, r * 0.09));
  ctx.fillStyle = 'rgba(255,90,82,0.28)';
  ctx.fillRect(sx + r * (0.32 + 0.1 * dir) + lean, sy - r * 2.1, r * 0.62, r * 0.24);

  // SPIKES along the spine crest — the trophy ridge
  ctx.fillStyle = MEK.dark;
  for (let k = 0; k < 5; k++) {
    const t = k / 4;
    const bx = sx + (-1.06 + t * 1.28) * r + lean;
    const by = sy - r * (1.94 + Math.sin(t * Math.PI) * 0.5);
    const hgt = r * (0.34 + (k % 2) * 0.14);
    ctx.beginPath();
    ctx.moveTo(bx - r * 0.09, by);
    ctx.lineTo(bx + r * 0.02 * (k % 2 ? 1 : -1), by - hgt);
    ctx.lineTo(bx + r * 0.11, by);
    ctx.closePath(); ctx.fill();
  }

  // back rocket rack: 2x3 tube block on the rear shoulder
  const rkx = sx - dir * r * 1.05 + lean * 0.4, rky = sy - r * 2.06;
  ctx.fillStyle = MEK.dk;
  ctx.fillRect(rkx - r * 0.44, rky, r * 0.88, r * 0.6);
  camoPatch(rkx - r * 0.44, rky, r * 0.88, r * 0.6, 47);
  ctx.fillStyle = '#0f1216';
  for (let ry = 0; ry < 2; ry++)
    for (let rx = 0; rx < 3; rx++)
      ctx.fillRect(rkx - r * 0.34 + rx * r * 0.26, rky + r * 0.08 + ry * r * 0.26, r * 0.18, r * 0.18);

  // missile-pod ARM on the off side: raised claw pod, cells forward
  const pax = sx - dir * r * 0.55 + lean * 0.3;
  ctx.strokeStyle = MEK.dk; ctx.lineWidth = Math.max(3, r * 0.2); ctx.lineCap = 'butt';
  ctx.beginPath(); ctx.moveTo(pax, sy - r * 1.7); ctx.lineTo(pax - dir * r * 0.5, sy - r * 1.15); ctx.stroke();
  ctx.fillStyle = MEK.tan;
  ctx.fillRect(pax - dir * r * 0.94, sy - r * 1.5, r * 0.78, r * 0.62);
  camoPatch(pax - dir * r * 0.94, sy - r * 1.5, r * 0.78, r * 0.62, 61);
  ctx.fillStyle = '#0f1216';
  for (let k = 0; k < 2; k++)
    for (let j = 0; j < 2; j++)
      ctx.fillRect(pax - dir * r * (0.84 - k * 0.3), sy - r * (1.4 - j * 0.28), r * 0.18, r * 0.18);

  // GATLING ARM on the facing side — this is the gun that tracks its aim
  const aim = S.aim[i] || { angle: 45, power: 60 };
  const rad = aim.angle * Math.PI / 180;
  const cosA = Math.cos(rad) * dir, sinA = -Math.sin(rad);
  const gx0 = sx + dir * r * 0.62 + lean, gy0 = sy - r * 1.5;
  const rc = Math.pow(S.recoil[i] || 0, 1.8);
  const bLen = r * (1.35 - 0.4 * rc);
  ctx.strokeStyle = MEK.dk; ctx.lineWidth = Math.max(3, r * 0.22);   // shoulder actuator
  ctx.beginPath(); ctx.moveTo(sx + dir * r * 0.3 + lean, sy - r * 1.8); ctx.lineTo(gx0, gy0); ctx.stroke();
  // triple rotary barrels — while the WARLORD charges a shot they visibly
  // SPIN (the bright barrel cycles through the three positions)
  const perpX = -sinA * dir, perpY = cosA * dir;   // unit-ish perpendicular
  const spinHot = S.bossCharge && i === S.boss ? (Math.floor(tnow / 90) % 3) - 1 : 0;
  for (let k = -1; k <= 1; k++) {
    ctx.strokeStyle = k === spinHot ? MEK.steel : MEK.gun;
    ctx.lineWidth = Math.max(2, r * 0.1);
    ctx.beginPath();
    ctx.moveTo(gx0 + perpX * k * r * 0.09, gy0 + perpY * k * r * 0.09);
    ctx.lineTo(gx0 + cosA * bLen + perpX * k * r * 0.09, gy0 + sinA * bLen + perpY * k * r * 0.09);
    ctx.stroke();
  }
  ctx.fillStyle = MEK.gun;                                           // gatling hub
  ctx.fillRect(gx0 - r * 0.17, gy0 - r * 0.17, r * 0.34, r * 0.34);
  ctx.strokeStyle = MEK.dark; ctx.lineWidth = Math.max(3, r * 0.26); // muzzle shroud
  ctx.beginPath();
  ctx.moveTo(gx0 + cosA * (bLen - r * 0.05), gy0 + sinA * (bLen - r * 0.05));
  ctx.lineTo(gx0 + cosA * (bLen + r * 0.16), gy0 + sinA * (bLen + r * 0.16));
  ctx.stroke();

  // wind-up: between the WARLORD's aim and its shot, energy visibly gathers on
  // the gatling hub — cyan for the Phase Spear, furnace-orange for the rest.
  if (S.bossCharge && i === S.boss) {
    const t = Math.min(1, (performance.now() - S.bossCharge.t0) / 1400);
    const col = S.bossCharge.weapon === 'b_spear' ? '#8affde' : '#ffb84d';
    const mzx = gx0 + cosA * bLen, mzy = gy0 + sinA * bLen;
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1, r * 0.06);
    for (let k = 0; k < 6; k++) {
      const a2 = (performance.now() / 130 + k * 1.05) % (Math.PI * 2);
      const rr = r * (0.62 - 0.34 * t);
      ctx.globalAlpha = 0.25 + 0.6 * t;
      ctx.beginPath();
      ctx.moveTo(mzx + Math.cos(a2) * rr, mzy + Math.sin(a2) * rr);
      ctx.lineTo(mzx + Math.cos(a2) * rr * 0.35, mzy + Math.sin(a2) * rr * 0.35);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.2 + 0.5 * t;
    ctx.fillStyle = col;
    ctx.fillRect(mzx - r * 0.09, mzy - r * 0.09, r * 0.18, r * 0.18);
    ctx.globalAlpha = 1;
  }

  ctx.restore();
}

// ---- Horde enemy renderers ---------------------------------------------------
// Alien saucer-tank: a hovering lens hull with a glass dome, blinking rim lights
// and an anti-grav shimmer instead of tracks. Bobs on a slow sine so it never
// sits still. Barrel follows the same aim/recoil conventions as drawTank.
const ALIEN = { hull: '#3a4d5c', rim: '#22303a', dome: 'rgba(122,255,190,0.30)', glow: '#7dff6a', lite: '#5b7386' };
function drawAlien(i) {
  if (!S.tanks[i]) return;
  const { sx, sy, r } = tankScreen(i);
  const dir = facingOf(i);
  const t = performance.now() / 1000;
  const bob = Math.sin(t * 1.9 + i * 2.1) * r * 0.15;
  const cy = sy - r * 1.05 + bob;                      // hull centreline, hovering

  ctx.save();
  // anti-grav shimmer: tapering light slats between hull and ground (lines, not blobs)
  ctx.strokeStyle = 'rgba(125,255,106,0.35)';
  for (let k = -2; k <= 2; k++) {
    const px = sx + k * r * 0.42 + Math.sin(t * 5 + k * 1.9) * r * 0.06;
    const kk = 0.5 + 0.5 * Math.sin(t * 6 + k * 2.4);
    ctx.lineWidth = Math.max(1, r * 0.07);
    ctx.globalAlpha = 0.25 + 0.35 * kk;
    ctx.beginPath(); ctx.moveTo(px, cy + r * 0.42); ctx.lineTo(px, sy + r * 0.06); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // ground scorch shadow
  ctx.fillStyle = 'rgba(10,14,10,0.30)';
  ctx.fillRect(sx - r * 1.1, sy - r * 0.03, r * 2.2, r * 0.1);

  // saucer lens hull — two mirrored quads with a bright equator seam
  ctx.fillStyle = ALIEN.rim;
  ctx.beginPath();
  ctx.moveTo(sx - r * 1.5, cy);
  ctx.lineTo(sx - r * 0.75, cy + r * 0.46);
  ctx.lineTo(sx + r * 0.75, cy + r * 0.46);
  ctx.lineTo(sx + r * 1.5, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = ALIEN.hull;
  ctx.beginPath();
  ctx.moveTo(sx - r * 1.5, cy);
  ctx.lineTo(sx - r * 0.75, cy - r * 0.42);
  ctx.lineTo(sx + r * 0.75, cy - r * 0.42);
  ctx.lineTo(sx + r * 1.5, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = ALIEN.lite;                          // equator band
  ctx.fillRect(sx - r * 1.5, cy - r * 0.05, r * 3.0, r * 0.1);

  // rim running lights, chasing around the saucer
  for (let k = 0; k < 5; k++) {
    const on = ((Math.floor(t * 3) + k) % 5) === 0;
    ctx.fillStyle = on ? ALIEN.glow : 'rgba(125,255,106,0.25)';
    const lx = sx - r * 1.16 + k * r * 0.58;
    ctx.fillRect(lx - r * 0.07, cy + r * 0.10, r * 0.14, r * 0.14);
  }

  // glass dome + pilot silhouette (big head, two eye dots — kept angular)
  ctx.fillStyle = ALIEN.dome;
  ctx.beginPath();
  ctx.moveTo(sx - r * 0.62, cy - r * 0.40);
  ctx.lineTo(sx - r * 0.40, cy - r * 1.05);
  ctx.lineTo(sx + r * 0.40, cy - r * 1.05);
  ctx.lineTo(sx + r * 0.62, cy - r * 0.40);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(16,28,20,0.85)';               // occupant
  ctx.fillRect(sx - r * 0.16, cy - r * 0.88, r * 0.32, r * 0.42);
  ctx.fillStyle = ALIEN.glow;                          // eyes toward its facing
  ctx.fillRect(sx + dir * r * 0.02 - r * 0.10, cy - r * 0.80, r * 0.09, r * 0.06);
  ctx.fillRect(sx + dir * r * 0.02 + r * 0.02, cy - r * 0.80, r * 0.09, r * 0.06);

  // plasma cannon under the leading rim — same aim/recoil conventions
  const aim = S.aim[i] || { angle: 45, power: 60 };
  const rad = aim.angle * Math.PI / 180;
  const cosA = Math.cos(rad) * dir, sinA = -Math.sin(rad);
  const px = sx + dir * r * 0.62, py = cy - r * 0.10;
  const bLen = r * 1.05 - r * 0.35 * Math.pow(S.recoil[i] || 0, 1.8);
  ctx.strokeStyle = ALIEN.lite; ctx.lineWidth = Math.max(2.5, r * 0.17);
  ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + cosA * bLen, py + sinA * bLen); ctx.stroke();
  ctx.strokeStyle = ALIEN.glow; ctx.lineWidth = Math.max(1, r * 0.06);   // charge line
  ctx.globalAlpha = 0.5 + 0.5 * Math.sin(t * 8 + i);
  ctx.beginPath();
  ctx.moveTo(px + cosA * r * 0.2, py + sinA * r * 0.2);
  ctx.lineTo(px + cosA * bLen, py + sinA * bLen);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.restore();
}

function muzzleTipWorld(i) {
  if (!S.tanks[i] || !cam.zoom) return null;
  let { sx, sy, r } = tankScreen(i);
  if (i === S.boss) r *= 1.8;                    // the mech's rail rides higher and further
  const front = facingOf(i), dir = front;
  const tilt = tankTilt(i, r), LIFT = r * 0.42;
  const px = sx + front * r * BARREL.ox, py = sy + r * BARREL.oy;
  const rad = (S.aim[i] ? S.aim[i].angle : 45) * Math.PI / 180;
  const wcos = Math.cos(rad) * dir, wsin = -Math.sin(rad);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const vx0 = px - sx, vy0 = py - sy - LIFT;
  const ox = sx + vx0 * ct - vy0 * st, oy = sy + vx0 * st + vy0 * ct;
  const bLen = r * (BARREL.len + BARREL.brake);   // out to the tip of the muzzle brake
  const tipX = ox + wcos * bLen, tipY = oy + wsin * bLen;
  return {
    x: (tipX - view.cssW / 2) / cam.zoom + cam.cx,
    y: (tipY - view.cssH / 2) / cam.zoom + cam.cy,
    dx: wcos, dy: wsin,
  };
}

// Kick the gun back and blast a directional flash out of the bore. NO particles:
// the flash is its own polygon/gradient pass (drawMuzzleFlashes), so nothing
// round is ever drawn. Anchored at the barrel tip AT REST — the gas leaves
// before the tube has moved.
function muzzleBlast(i) {
  S.recoil[i] = 1;
  const tip = muzzleTipWorld(i);
  if (!tip) return;
  const { r } = tankScreen(i);
  S.muzzle.push({
    seat: i,
    x: tip.x, y: tip.y,                        // world position of the muzzle brake tip
    dx: tip.dx, dy: tip.dy,                    // ABSOLUTE aim vector (not tilt-compensated)
    w: r / Math.max(cam.zoom, 1e-4),           // one tank-radius in WORLD units
    age: 0, life: 0.62,                        // fire ~0.16s, smoke rides out the rest
    seed: Math.random() * 1000,
  });
  addFlash(0.05);                              // the blast lights the scene
  S.shake = Math.min(8, S.shake + 2.2);        // ~0.07s of kick
}

// ---------------------------------------------------------------------------
// HD muzzle blast. A flame lance along the bore — hot-white core into yellow
// into orange into smoke — plus star spikes and the slotted brake's side jets.
// Every shape is a polygon or a gradient; there is not one ctx.arc in here.
// Drawn in SCREEN space, so it uses the entry's absolute dx/dy, never cosA/sinA.
// ---------------------------------------------------------------------------
const MZ_FLAME = 0.155;                     // seconds of visible fire
const MZ_SPIKES = [                         // [angle off bore, length x, half-width x]
  [0, 1.34, 0.075], [0.30, 0.70, 0.055], [-0.30, 0.70, 0.055],
  [0.66, 0.44, 0.045], [-0.66, 0.44, 0.045],
];

// Tapered spearhead along (dx,dy): quadratic curves only, so nothing reads round.
function mzLancePath(x, y, dx, dy, len, hw) {
  const nx = -dy, ny = dx;
  const p = (a, n) => [x + dx * a + nx * n, y + dy * a + ny * n];
  ctx.beginPath();
  ctx.moveTo(...p(-len * 0.12, 0));
  ctx.quadraticCurveTo(...p(len * 0.10, hw * 0.95), ...p(len * 0.40, hw));
  ctx.quadraticCurveTo(...p(len * 0.76, hw * 0.50), ...p(len, 0));
  ctx.quadraticCurveTo(...p(len * 0.76, -hw * 0.50), ...p(len * 0.40, -hw));
  ctx.quadraticCurveTo(...p(len * 0.10, -hw * 0.95), ...p(-len * 0.12, 0));
  ctx.closePath();
}
function mzLanceFill(x, y, dx, dy, len, hw, stops) {
  mzLancePath(x, y, dx, dy, len, hw);
  const g = ctx.createLinearGradient(x, y, x + dx * len, y + dy * len);
  for (const [p, c] of stops) g.addColorStop(p, c);
  ctx.fillStyle = g; ctx.fill();
}
function mzSpike(x, y, dx, dy, ang, len, hw, col) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const sx = dx * c - dy * s, sy = dx * s + dy * c;
  const px = -sy, py = sx;
  ctx.beginPath();
  ctx.moveTo(x + px * hw, y + py * hw);
  ctx.lineTo(x + sx * len, y + sy * len);
  ctx.lineTo(x - px * hw, y - py * hw);
  ctx.closePath();
  ctx.fillStyle = col; ctx.fill();
}
// Lumpy smoke puff — an irregular closed curve with a soft gradient fill, so it
// never reads as a disc.
function mzPuff(cx, cy, rad, seed, alpha) {
  if (alpha <= 0.01 || rad <= 0.5) return;
  const N = 8;
  const rAt = (th) => rad * (0.80 + 0.22 * Math.sin(th * 3 + seed) + 0.13 * Math.sin(th * 5 - seed * 1.7));
  ctx.beginPath();
  for (let k = 0; k <= N; k++) {
    const th = (k / N) * Math.PI * 2, r0 = rAt(th);
    const x = cx + Math.cos(th) * r0, y = cy + Math.sin(th) * r0;
    if (k === 0) { ctx.moveTo(x, y); continue; }
    const tm = ((k - 0.5) / N) * Math.PI * 2, rm = rAt(tm) * 1.10;
    ctx.quadraticCurveTo(cx + Math.cos(tm) * rm, cy + Math.sin(tm) * rm, x, y);
  }
  ctx.closePath();
  const g = ctx.createRadialGradient(cx, cy, rad * 0.10, cx, cy, rad * 1.05);
  g.addColorStop(0, `rgba(126,120,116,${0.40 * alpha})`);
  g.addColorStop(0.6, `rgba(96,91,88,${0.26 * alpha})`);
  g.addColorStop(1, 'rgba(70,66,64,0)');
  ctx.fillStyle = g; ctx.fill();
}

function drawMuzzleFlashes() {
  if (!S.muzzle.length) return;
  ctx.save();
  for (const m of S.muzzle) {
    const ox = wx2s(m.x), oy = wy2s(m.y);
    const R = Math.max(6, m.w * cam.zoom);       // one tank-radius, in screen px
    const ax = m.dx, ay = m.dy;                  // along the bore
    const nx = -ay, ny = ax;                     // across the bore
    const at = (a, n) => [ox + ax * a + nx * n, oy + ay * a + ny * n];

    // -- Smoke first: it sits behind the fire and outlives it -----------------
    const st = Math.min(1, m.age / m.life);
    const sa = Math.pow(1 - st, 1.7) * Math.min(1, m.age / 0.045);
    if (sa > 0.01) {
      ctx.globalCompositeOperation = 'source-over';
      for (let k = 0; k < 3; k++) {
        const d = R * (0.9 + k * 1.25) * (0.4 + st * 1.6);
        const [cx, cy] = at(d, (k - 1) * R * 0.38 * (0.5 + st));
        mzPuff(cx, cy - R * st * (0.7 + k * 0.3),
               R * (0.8 + k * 0.3) * (0.5 + st * 1.5),
               m.seed + k * 2.7, sa * (0.9 - k * 0.2));
      }
    }

    // -- Fire -----------------------------------------------------------------
    const ft = m.age / MZ_FLAME;
    if (ft < 1) {
      const g = Math.pow(ft, 0.38);              // punches out fast, then holds
      const a = Math.pow(1 - ft, 1.25);          // and dies quickly
      const len = R * (1.8 + 2.0 * g);
      const hw = R * (0.55 + 0.50 * g);
      ctx.globalCompositeOperation = 'lighter';  // overlaps burn to white

      for (const [sang, lf, wf] of MZ_SPIKES) {
        mzSpike(ox, oy, ax, ay, sang, len * lf, R * wf * (0.6 + 0.4 * a),
                `rgba(255,241,196,${0.42 * a})`);
      }
      // Brake side jets — this gun has a slotted muzzle brake, gas vents sideways
      for (const s of [1, -1]) {
        const sang = s * 1.62, c = Math.cos(sang), si = Math.sin(sang);
        const jx = ax * c - ay * si, jy = ax * si + ay * c;
        mzLanceFill(ox - ax * R * 0.30, oy - ay * R * 0.30, jx, jy, len * 0.42, hw * 0.85, [
          [0, `rgba(255,238,190,${0.55 * a})`],
          [0.5, `rgba(255,164,52,${0.34 * a})`],
          [1, 'rgba(220,80,16,0)'],
        ]);
      }
      // Outer orange body
      mzLanceFill(ox, oy, ax, ay, len, hw, [
        [0, `rgba(255,252,226,${0.90 * a})`],
        [0.22, `rgba(255,206,92,${0.82 * a})`],
        [0.58, `rgba(255,134,28,${0.55 * a})`],
        [1, 'rgba(190,52,10,0)'],
      ]);
      // Inner white-hot core
      mzLanceFill(ox, oy, ax, ay, len * 0.52, hw * 0.44, [
        [0, `rgba(255,255,255,${0.98 * a})`],
        [0.55, `rgba(255,250,222,${0.75 * a})`],
        [1, 'rgba(255,214,120,0)'],
      ]);
      // Soft bloom at the bore. Radial gradient fading to alpha 0 inside a rect —
      // there is no rim, so it reads as glare, not as a circle.
      const bl = R * (1.5 + 0.9 * g);
      const bg = ctx.createRadialGradient(ox, oy, 0, ox, oy, bl);
      bg.addColorStop(0, `rgba(255,255,246,${0.62 * a})`);
      bg.addColorStop(0.45, `rgba(255,196,92,${0.30 * a})`);
      bg.addColorStop(1, 'rgba(255,120,30,0)');
      ctx.fillStyle = bg;
      ctx.fillRect(ox - bl, oy - bl, bl * 2, bl * 2);
    }
  }
  ctx.restore();                                 // restores composite + fillStyle
}

// ---------------------------------------------------------------------------
// Air Strike delivery aircraft.
//
// PURELY COSMETIC and PURELY DERIVED. The server already sends five bombs with
// authoritative paths; the plane is reconstructed from them and decides nothing.
// It works because every bomb shares identical vertical motion (spawn y -400,
// vy 120, same g), so they all cross any altitude at the same flight time — which
// makes the release points exactly collinear in (elapsed, x). A constant-velocity
// aircraft therefore passes through every bomb bay release on the exact frame.
//
// House style, per drawMuzzleFlashes: own state (S.plane), own step (stepPlane),
// own draw pass (drawPlane). Polygons, quadratics and gradients only — there is
// not one ctx.arc in here.
// ---------------------------------------------------------------------------
const PLANE_RUNIN = 60;      // elapsed points of run-in before the first release
const PLANE_RUNIN_K = 2.4;   // run-in covers K x cruise distance, easing onto the run
const PLANE_CLEAR = 1200;    // world units the plane must clear the highest impact by
const PLANE_TRAIL = 26;      // contrail samples kept
const PLANE_BODY = '#2b323c', PLANE_LITE = '#48525f', PLANE_DARK = '#1b2028';
const PLANE_GLASS = '#8fd4ff';

// First fractional path index at which a path descends past world-y `py`.
// null when it never does (an edge-clamped bomb that flies straight off the map).
function crossIndex(path, py) {
  for (let i = 1; i < path.length; i++) {
    const y0 = path[i - 1][1], y1 = path[i][1];
    if (y0 < py && y1 >= py) return (i - 1) + (py - y0) / Math.max(1e-6, y1 - y0);
  }
  return null;
}
function pathXAt(path, idx) {
  const i = Math.floor(idx), f = idx - i;
  if (i >= path.length - 1) return path[path.length - 1][0];
  return path[i][0] * (1 - f) + path[i + 1][0] * f;
}

// Called once per shot from startNextShot(). No-op unless this shot is an Air Strike.
function armAirstrike(A, m) {
  if (m.weapon !== 'airstrike') return;
  const bombs = A.projectiles.filter(p => !p.beacon && p.path && p.path.length > 1);
  if (!bombs.length) return;                      // beacon missed — nothing is coming
  const beacon = A.projectiles.find(p => p.beacon);

  // Slow motion starts as the beacon lands and holds for the whole bomb run.
  A.strike = { slowAt: beacon ? beacon.path.length - 1 : 0 };

  // Altitude: high in the CURRENT frame, but always clear of the highest bomb
  // impact so every bomb is guaranteed to cross it (the crossing IS the release).
  const viewH = view.cssH / Math.max(cam.zoom, 1e-4);
  let top = Infinity;
  for (const b of bombs) top = Math.min(top, b.path[b.path.length - 1][1]);
  let py = cam.cy - viewH * 0.35;                 // ~15% down from the top of the view
  py = Math.min(py, top - PLANE_CLEAR);
  py = Math.max(py, -300);                        // bombs spawn at y -400; stay below it

  // Release events. Skipping each bomb forward to the release index deletes the
  // 100+ points of fall that happen above the top of the screen; the bomb still
  // becomes visible at exactly its original delay, right under the aircraft.
  const rel = [];
  for (const b of bombs) {
    const idx = crossIndex(b.path, py);
    if (idx == null) continue;                    // never reaches altitude — leave it alone
    const at = b.delay;                           // its ORIGINAL delay = its release moment
    b.from = idx;
    b.delay = at - idx;                           // so pos == idx when elapsed == at
    rel.push({ e: at, x: pathXAt(b.path, idx) });
  }
  if (rel.length < 1) return;
  rel.sort((p, q) => p.e - q.e);

  const first = rel[0], last = rel[rel.length - 1];
  const span = last.e - first.e;
  // World units per elapsed point along the drop line — EXACT, so every bomb
  // leaves the bay. Degenerate sticks (map-edge clamped spawns) get a sane default.
  let v = span > 0.5 ? (last.x - first.x) / span : 0;
  if (!Number.isFinite(v) || Math.abs(v) < 1) v = (m.by != null && S.tanks[m.by] && last.x < S.tanks[m.by].x) ? -23 : 23;

  S.plane = {
    y: py, v, dir: v >= 0 ? 1 : -1,
    x0: first.x, e0: first.e, eEnd: last.e,
    born: first.e - PLANE_RUNIN,
    e: 0, life: 0, alpha: 0, x: 0,
    seed: Math.random() * 6.283,
    drops: rel.map(r => ({ e: r.e, done: false })),
    trail: [],
  };
  S.plane.x = planeX(S.plane, S.plane.born);
  Audio.plane(((last.e - first.e) + PLANE_RUNIN * 2.5) / STRIKE_RATE);
}

// Position along the run. Past e0 it is exactly the drop line. Before e0 it eases
// out of a faster approach into that line, so the plane settles onto its bomb run
// instead of materialising at cruise speed.
function planeX(P, e) {
  const d = e - P.e0;
  if (d >= 0) return P.x0 + P.v * d;
  const u = Math.min(1, -d / PLANE_RUNIN);
  return P.x0 - P.v * PLANE_RUNIN * (u + (PLANE_RUNIN_K - 1) * u * u);
}

function stepPlane(dt) {
  const P = S.plane; if (!P) return;
  // Rides the SHOT clock while the shot plays, so releases land on the exact
  // frame each bomb appears; coasts out on its own once the shot is resolved.
  P.e = S.anim ? S.anim.elapsed : P.e + STRIKE_RATE * dt;
  if (P.e < P.born) { P.alpha = 0; P.x = planeX(P, P.born); return; }
  P.life += dt;
  P.x = planeX(P, P.e);

  // Fades up out of the altitude haze, and away once the stick is gone. If the
  // run-in happens to start beyond the view edge the fade is simply invisible.
  const outFor = P.e - (P.eEnd + PLANE_RUNIN * 0.8);
  P.alpha = Math.min(1, P.life / 0.35) *
            (outFor > 0 ? Math.max(0, 1 - outFor / (PLANE_RUNIN * 0.7)) : 1);

  const step = 10 / Math.max(cam.zoom, 1e-4);     // one contrail sample per ~10 css px
  const tail = P.trail[P.trail.length - 1];
  if (!tail || Math.abs(P.x - tail[0]) > step) {
    P.trail.push([P.x, P.y]);
    if (P.trail.length > PLANE_TRAIL) P.trail.shift();
  }

  // Bomb-bay cues, fired on the exact frame each bomb becomes visible. Sparks
  // only — shape:'spark' is the sanctioned front-layer primitive, never a disc.
  for (const d of P.drops) {
    if (d.done || P.e < d.e) continue;
    d.done = true;
    Audio.whistle();
    for (let k = 0; k < 4; k++) {
      S.particles.push({
        x: P.x + (Math.random() - 0.5) * 60, y: P.y + 26,
        vx: (Math.random() - 0.5) * 180 + P.v * 8,
        vy: 40 + Math.random() * 130,
        life: 0.3, age: 0, r: 1.8, g: 0.15, shape: 'spark', color: '#dfe9f5',
      });
    }
  }
  if (P.alpha <= 0 && P.life > 1) S.plane = null;
}

// One "plane unit" in css px. Small: it is high up, and a compact silhouette
// reads as flying far better than a big one at this ground speed.
function planeUnit() { return Math.max(4, Math.min(8, 130 * cam.zoom)); }

function planePoly(pts) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  ctx.closePath(); ctx.fill();
}

// Twin vapour ribbons built from straight quads — no round caps anywhere.
function drawContrail(P, u) {
  const T = P.trail, n = T.length; if (n < 3) return;
  ctx.fillStyle = 'rgb(238,246,255)';
  for (const off of [-0.42, 0.42]) {
    for (let k = 1; k < n; k++) {
      const f0 = (k - 1) / (n - 1), f1 = k / (n - 1);      // 0 = oldest, 1 = at the plane
      const a = Math.pow(f1, 1.6) * 0.30;
      if (a < 0.012) continue;
      const x0 = wx2s(T[k - 1][0]), x1 = wx2s(T[k][0]);
      const y0 = wy2s(T[k - 1][1]) + off * u * (1.7 - f0);
      const y1 = wy2s(T[k][1]) + off * u * (1.7 - f1);
      const h0 = u * (0.09 + 0.24 * (1 - f0)), h1 = u * (0.09 + 0.24 * (1 - f1));
      ctx.globalAlpha = P.alpha * a;
      ctx.beginPath();
      ctx.moveTo(x0, y0 - h0); ctx.lineTo(x1, y1 - h1);
      ctx.lineTo(x1, y1 + h1); ctx.lineTo(x0, y0 + h0);
      ctx.closePath(); ctx.fill();
    }
  }
  ctx.globalAlpha = P.alpha;
}

// Swept-wing attack jet, side on, nose at local +x. Far surfaces first so the
// fuselage overlaps them, then near surfaces on top: reads solid at 38 px long.
function drawPlaneBody(u, P) {
  const U = (a, b) => [a * u, b * u];
  // far wing + far tailplane (behind the body)
  ctx.fillStyle = PLANE_DARK;
  planePoly([U(0.95, -0.12), U(-1.55, -1.50), U(-2.25, -1.44), U(-0.55, -0.02)]);
  planePoly([U(-2.35, -0.05), U(-3.25, -0.60), U(-3.48, -0.55), U(-2.85, -0.02)]);
  // fuselage: one closed curve, nose to tail
  ctx.beginPath();
  ctx.moveTo(...U(3.40, 0));
  ctx.quadraticCurveTo(...U(1.30, -0.62), ...U(-1.60, -0.52));
  ctx.lineTo(...U(-3.00, -0.30));
  ctx.lineTo(...U(-3.00, 0.30));
  ctx.lineTo(...U(-1.60, 0.50));
  ctx.quadraticCurveTo(...U(1.30, 0.64), ...U(3.40, 0));
  ctx.closePath();
  const gf = ctx.createLinearGradient(0, -0.7 * u, 0, 0.7 * u);
  gf.addColorStop(0, PLANE_LITE);
  gf.addColorStop(0.45, PLANE_BODY);
  gf.addColorStop(1, PLANE_DARK);
  ctx.fillStyle = gf; ctx.fill();
  // tail fin
  ctx.fillStyle = PLANE_BODY;
  planePoly([U(-2.05, -0.28), U(-3.05, -1.40), U(-3.40, -1.36), U(-2.72, -0.26)]);
  // near wing + near tailplane
  ctx.fillStyle = PLANE_LITE;
  planePoly([U(1.05, 0.10), U(-1.45, 1.58), U(-2.20, 1.52), U(-0.45, 0.14)]);
  planePoly([U(-2.35, 0.06), U(-3.28, 0.66), U(-3.50, 0.61), U(-2.85, 0.04)]);
  // canopy — a faceted bubble with a glint, never a disc
  ctx.beginPath();
  ctx.moveTo(...U(2.42, -0.30));
  ctx.quadraticCurveTo(...U(1.95, -0.74), ...U(1.20, -0.60));
  ctx.lineTo(...U(1.48, -0.26));
  ctx.closePath();
  const gc = ctx.createLinearGradient(1.2 * u, -0.74 * u, 2.42 * u, -0.20 * u);
  gc.addColorStop(0, 'rgba(255,255,255,0.92)');
  gc.addColorStop(0.55, PLANE_GLASS);
  gc.addColorStop(1, 'rgba(60,110,150,0.9)');
  ctx.fillStyle = gc; ctx.fill();
  // exhaust — the muzzle-blast lance, reused verbatim. Gradient, no rim, no arc.
  const fl = 1.0 + 0.5 * (0.5 + 0.5 * Math.sin(P.e * 1.7 + P.seed * 3.1));
  ctx.globalCompositeOperation = 'lighter';
  mzLanceFill(-3.0 * u, 0.04 * u, -1, 0, u * 2.4 * fl, u * 0.24, [
    [0, 'rgba(255,247,214,0.85)'],
    [0.30, 'rgba(140,205,255,0.55)'],
    [0.70, 'rgba(84,150,255,0.24)'],
    [1, 'rgba(40,80,200,0)'],
  ]);
  ctx.globalCompositeOperation = 'source-over';
}

function drawPlane() {
  const P = S.plane; if (!P || P.alpha <= 0.01) return;
  const u = planeUnit();
  ctx.save();
  ctx.globalAlpha = P.alpha;
  drawContrail(P, u);                     // always: it trails off-screen behind the plane
  const sx = wx2s(P.x), sy = wy2s(P.y);
  if (sx > -24 * u && sx < view.cssW + 24 * u && sy > -24 * u && sy < view.cssH + 24 * u) {
    ctx.translate(sx, sy);
    ctx.scale(P.dir, 1);                                       // nose points along travel
    ctx.rotate(Math.sin(P.e * 0.09 + P.seed) * 0.025);         // lazy bob at altitude
    drawPlaneBody(u, P);
  }
  ctx.restore();
}

// Thin indestructible lava floor at the very bottom of the map. Drawn over the
// terrain fill so it shows through anything blasted down to it.
// ---- Golf course dressing --------------------------------------------------------
// The top grass band restyles by zone: mowed GREEN around the cup (bright,
// tight stripes), FAIRWAY stripes tee->green, darker rough everywhere else.
// Colours derive from the biome's own grass so a desert hole reads as baked
// links and an ice hole as frost — same course language, same biome.
function golfTopColor(wx, base) {
  const g = S.golf; if (!g || !g.cup) return null;
  // Bunkers own their ground: raked sand with a faint grain, over everything
  // else the column would have been. (The basin shape itself comes dished
  // from the server, so the recolour lands exactly on the bowl.)
  if (golfSandAt(wx)) {
    // Bright silica sand, deliberately PALER and less saturated than any
    // biome's own ground (the desert top is rgb(238,207,138) — the original
    // bunker tan was invisible on it). The rim + rake pass in
    // drawGolfBunkers() carries the read; this is just the fill.
    const grain = Math.floor(wx / 90) % 3;
    return grain === 0 ? 'rgb(246,232,196)' : grain === 1 ? 'rgb(238,222,182)' : 'rgb(250,238,206)';
  }
  const inGreen = Math.abs(wx - g.cup.x) <= 2200;
  const inFringe = !inGreen && Math.abs(wx - g.cup.x) <= 2750;
  const inFair = wx >= g.tee - 700 && wx <= g.cup.x + 700;
  // The green is REAL turf on every biome — mown lawn stripes, whether the
  // course runs through snow, sand or alpine meadow.
  // (These once returned bare [r,g,b] arrays — an INVALID canvas fillStyle
  // that is silently ignored, so the green was painting in whatever colour
  // the previous column left behind. fillStyle wants strings. Found while
  // adding the bunker recolour, 2026-07-29.)
  if (inGreen) return (Math.floor(wx / 300) % 2 === 0) ? 'rgb(88,166,74)' : 'rgb(70,146,60)';
  if (inFringe) return 'rgb(58,118,52)';                       // collar of deeper turf
  if (inFair)  return (Math.floor(wx / 800) % 2 === 0) ? mixToward(base, [110, 190, 96], 0.28) : mixToward(base, [90, 168, 80], 0.18);
  return mixToward(base, [20, 26, 18], 0.22);                  // the rough
}
// Is this column inside a bunker? Shared by the top-band recolour above and
// drawTerrain's second-layer fill — one 55u band of sand is invisible at
// survey zoom, so a bunker paints BOTH top layers (~285u of depth: a pocket).
function golfSandAt(wx) {
  const g = S.golf; if (!g || !g.hazards) return false;
  for (const h of g.hazards) if (h.kind === 'sand' && wx >= h.a && wx <= h.b) return true;
  return false;
}

// The bunker's READ comes from structure, not hue — a flat recolour cannot
// contrast with the desert biome's own sand. A dark carved lip traces the
// bowl (with a little overhang past each end), and raked grooves run through
// the sand. Works on green turf, white ice and desert tan alike.
function drawGolfBunkers() {
  const g = S.golf; if (!g || !g.hazards) return;
  for (const h of g.hazards) {
    if (h.kind !== 'sand') continue;
    const x0 = wx2s(h.a - 100), x1 = wx2s(h.b + 100);
    if (x1 < -40 || x0 > view.cssW + 40) continue;
    // The lip: follows the bowl's surface, drawn just above it.
    ctx.strokeStyle = 'rgba(94,70,38,0.9)';
    ctx.lineWidth = Math.max(1.5, 34 * cam.zoom);
    ctx.beginPath();
    const step = Math.max(2, (h.b - h.a + 200) / 64);
    let started = false;
    for (let wx = h.a - 100; wx <= h.b + 100; wx += step) {
      const sxp = wx2s(wx), syp = wy2s(surfaceAt(wx)) - Math.max(0.5, 12 * cam.zoom);
      if (!started) { ctx.moveTo(sxp, syp); started = true; } else ctx.lineTo(sxp, syp);
    }
    ctx.stroke();
    // Rake grooves: short slanted strokes hugging the sand, world-spaced.
    ctx.strokeStyle = 'rgba(168,138,88,0.7)';
    ctx.lineWidth = Math.max(1, 14 * cam.zoom);
    const gap = Math.max(180, (h.b - h.a) / 8);
    for (let wx = h.a + gap * 0.6; wx < h.b - gap * 0.4; wx += gap) {
      const sy0 = wy2s(surfaceAt(wx) + 55);
      ctx.beginPath();
      ctx.moveTo(wx2s(wx - 55), sy0 + Math.max(1, 40 * cam.zoom));
      ctx.lineTo(wx2s(wx + 55), sy0);
      ctx.stroke();
    }
  }
}

// A water hazard is a filled basin: a still surface at the stored waterline
// with a soft depth gradient down to the dug bed, plus a slow light shimmer
// on the surface. Drawn after the terrain so the banks frame it, before the
// tanks so a ball at the drop point stands on the bank in front of it.
function drawGolfWater() {
  const g = S.golf; if (!g || !g.hazards) return;
  for (const h of g.hazards) {
    if (h.kind !== 'water') continue;
    const x0 = wx2s(h.a), x1 = wx2s(h.b);
    if (x1 < -40 || x0 > view.cssW + 40) continue;
    const yS = wy2s(h.y);
    // Body: follow the bed contour so the fill never leaks past the banks.
    let bot = yS;
    ctx.beginPath();
    ctx.moveTo(x0, yS);
    ctx.lineTo(x1, yS);
    const step = Math.max(2, (h.b - h.a) / 48);
    for (let wx = h.b; wx >= h.a; wx -= step) {
      const by = wy2s(Math.max(h.y, surfaceAt(wx)));
      bot = Math.max(bot, by);
      ctx.lineTo(wx2s(wx), by);
    }
    ctx.closePath();
    const gr = ctx.createLinearGradient(0, yS, 0, Math.max(yS + 1, bot));
    gr.addColorStop(0, 'rgba(64,150,210,0.62)');
    gr.addColorStop(1, 'rgba(14,52,104,0.82)');
    ctx.fillStyle = gr;
    ctx.fill();
    // Surface line + drifting shimmer dashes.
    ctx.strokeStyle = 'rgba(190,228,255,0.65)';
    ctx.lineWidth = Math.max(1, 26 * cam.zoom);
    ctx.beginPath(); ctx.moveTo(x0, yS); ctx.lineTo(x1, yS); ctx.stroke();
    const t = performance.now() / 1000;
    ctx.strokeStyle = 'rgba(230,246,255,0.5)';
    ctx.lineWidth = Math.max(1, 14 * cam.zoom);
    for (let i2 = 0; i2 < 3; i2++) {
      const k = ((t * 0.09 + i2 * 0.33) % 1);
      const cxp = x0 + (x1 - x0) * k;
      const w2 = Math.min(34, (x1 - x0) * 0.14);
      ctx.beginPath(); ctx.moveTo(cxp - w2 / 2, yS + 2); ctx.lineTo(cxp + w2 / 2, yS + 2); ctx.stroke();
    }
  }
}

// Real-course tee colours: championship black at the back, then men's white,
// women's red, junior gold up front. Every box is drawn; the set being PLAYED
// gets the glowing mat.
const TEE_COLS = { champ: '#16181c', mens: '#f2f5f7', womens: '#ff5a52', junior: '#ffd23f' };
function drawTeeBox() {
  const g = S.golf; if (!g || !g.tee) return;
  let sets = g.tees ? Object.entries(g.tees) : [['mens', g.tee]];
  // Boxes that overlap on screen when the camera is far out collapse to only
  // the set being PLAYED, so markers never pile up.
  if (sets.length > 1) {
    const xs = sets.map(([, tx]) => wx2s(tx)).sort((a, b) => a - b);
    let minGap = Infinity;
    for (let i = 1; i < xs.length; i++) minGap = Math.min(minGap, xs[i] - xs[i - 1]);
    if (minGap < 78) sets = sets.filter(([set]) => set === (g.teeSet || 'mens'));
  }
  // WORLD-scaled (2026-07-29, Jordan: golf objects must not change size
  // against the course when zooming — same contract as barrels/crates). The
  // mat spans 1,560 world units with knee-high markers; the floor only stops
  // it going sub-pixel at the widest survey zoom.
  const u = Math.max(2.2, 300 * cam.zoom);
  for (const [set, tx] of sets) {
    const sx = wx2s(tx);
    if (sx < -u * 4 || sx > view.cssW + u * 4) continue;
    const gy = wy2s(surfaceAt(tx));
    const active = set === (g.teeSet || 'mens');
    ctx.fillStyle = active ? 'rgba(60,232,143,0.5)' : 'rgba(20,30,18,0.55)';   // tee mat
    ctx.fillRect(sx - u * 2.6, gy - Math.max(1, u * 0.3), u * 5.2, Math.max(2, u * 0.42));
    ctx.fillStyle = TEE_COLS[set] || '#f2f5f7';                                // set-coloured markers
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(sx + s * u * 2.3, gy - u * 1.3);
      ctx.lineTo(sx + s * u * 2.3 + u * 0.42, gy);
      ctx.lineTo(sx + s * u * 2.3 - u * 0.42, gy);
      ctx.closePath(); ctx.fill();
      if ((TEE_COLS[set] || '') === '#16181c') {                 // black markers get a rim
        ctx.strokeStyle = '#8a93a8'; ctx.lineWidth = Math.max(1, u * 0.09);
        ctx.stroke();
      }
    }
  }
}

function drawGolfCup() {
  const g = S.golf; if (!g || !g.cup) return;
  const sx = wx2s(g.cup.x);
  // WORLD-scaled (2026-07-29): the pin used to be a constant 13px 'yardstick',
  // but a fixed-px sprite in a world-scaled scene visibly changes size against
  // the course — the exact barrel complaint from batch 8.13. The stick is now
  // ~1,200 world units (about two tank heights); the floor only stops it going
  // sub-pixel when the whole 155k-unit hole is on screen.
  const u = Math.max(2.6, 260 * cam.zoom);
  if (sx < -u * 3 || sx > view.cssW + u * 3) return;
  const gy = wy2s(surfaceAt(g.cup.x));
  // cup shadow (the notch itself is carved into the terrain server-side)
  ctx.fillStyle = 'rgba(10,12,16,0.55)';
  ctx.fillRect(sx - u * 0.5, gy - u * 0.12, u, u * 0.3);
  // pole
  ctx.fillStyle = '#e8ecf2';
  ctx.fillRect(sx - Math.max(1, u * 0.07), gy - u * 4.6, Math.max(2, u * 0.14), u * 4.6);
  // flag (waves gently)
  const wob = Math.sin(performance.now() / 420) * u * 0.14;
  ctx.fillStyle = '#ff3b30';
  ctx.beginPath();
  ctx.moveTo(sx + u * 0.07, gy - u * 4.55);
  ctx.lineTo(sx + u * 1.7 + wob, gy - u * 4.05);
  ctx.lineTo(sx + u * 0.07, gy - u * 3.55);
  ctx.closePath(); ctx.fill();
  // hole marker dash — scales with the pin like everything else on it
  ctx.strokeStyle = 'rgba(182,255,90,0.45)'; ctx.lineWidth = Math.max(1, u * 0.11);
  ctx.setLineDash([5, 6]);
  ctx.beginPath(); ctx.moveTo(sx - u * 1.1, gy + u * 0.35); ctx.lineTo(sx + u * 1.1, gy + u * 0.35); ctx.stroke();
  ctx.setLineDash([]);
}

// ---- Golf out of bounds ----------------------------------------------------------
// WHERE THE COURSE ENDS, drawn exactly where the engine ends it. integrate() in
// game-core.js rules a FLYING ball out of bounds the moment x < 0 or
// x > terrain.length - 1, and the server then scores the stroke plus one and
// the ball plays again from where it was struck. A ROLLING ball never gets
// there, because integrate() stops it 200 units short of either end. These are
// the same two numbers, so a ball the line shows past is out and a ball short
// of it is not. test/golf_bounds.mjs holds the drawing to the engine's rule.
function golfOBLimits() { return [0, S.terrain.length - 1]; }
const GOLF_OB_LABEL = 'OUT OF BOUNDS';
const GOLF_OB_FONT = '900 13px system-ui, sans-serif';
// At each end (owner, 2026-10-07: "white OB stakes + dashed line at both ends,
// the ground beyond darkened, striped and labelled OUT OF BOUNDS"): everything
// past the line is darkened and striped like a hazard board, a dashed white
// boundary line rises from a white stake, and the label sits in the strip. The
// strip, the line and the label are in screen pixels, so they read the same at
// every zoom, and the camera can always show the whole strip at an end (see
// GOLF_OB_PX). The stake is world-scaled like the tee markers. Drawn after the
// course dressing and before the tanks and the ball, so a ball that goes out
// is seen to cross the line.
function drawGolfBounds() {
  if (S.mode !== 'golf' || !S.terrain) return;
  const { cssW, cssH } = view;
  const [lo, hi] = golfOBLimits();
  for (const [lim, side] of [[lo, -1], [hi, 1]]) {
    const sx = wx2s(lim);
    // The out side runs from the line to the screen edge it faces.
    const x0 = side < 0 ? 0 : Math.max(0, sx), x1 = side < 0 ? Math.min(cssW, sx) : cssW;
    if (x1 > x0) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, 0, x1 - x0, cssH); ctx.clip();
      ctx.fillStyle = 'rgba(8,10,18,0.5)';
      ctx.fillRect(x0, 0, x1 - x0, cssH);
      // 45-degree stripes, phased off the line so they travel with the course.
      // A stripe from (a, 0) to (a - cssH, cssH) crosses the strip when a lies
      // in [x0, x1 + cssH].
      ctx.strokeStyle = 'rgba(255,255,255,0.2)'; ctx.lineWidth = 6;
      ctx.beginPath();
      for (let a = sx + Math.ceil((x0 - sx) / 16) * 16; a <= x1 + cssH; a += 16) {
        ctx.moveTo(a, 0); ctx.lineTo(a - cssH, cssH);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (sx < -GOLF_OB_PX || sx > cssW + GOLF_OB_PX) continue;
    const gy = wy2s(surfaceAt(lim));
    // The line runs from the ground at the boundary to the top of the screen:
    // white dashes on a dark under-stroke, which reads against a pale sky as
    // well as a blue one.
    const foot = Math.min(cssH, gy);
    if (foot > 0) {
      ctx.save();
      ctx.setLineDash([9, 7]);
      for (const [col, lw] of [['rgba(10,12,20,0.55)', 4.5], ['rgba(255,255,255,0.95)', 2.5]]) {
        ctx.strokeStyle = col; ctx.lineWidth = lw;
        ctx.beginPath(); ctx.moveTo(sx, foot); ctx.lineTo(sx, 0); ctx.stroke();
      }
      ctx.restore();
    }
    // The stake stands on the line at its foot: a white post about as tall as
    // a tee marker, with a dark rim so it holds up against white snow.
    const u = Math.max(2.4, 300 * cam.zoom);
    const pw = Math.max(2, u * 0.22), ph = u * 1.4;
    ctx.fillStyle = 'rgba(12,14,20,0.75)';
    ctx.fillRect(sx - pw / 2 - 1, gy - ph - 1, pw + 2, ph + 1);
    ctx.fillStyle = '#f4f6f8';
    ctx.fillRect(sx - pw / 2, gy - ph, pw, ph);
    // The label, centred on the strip's full width and turned to run along
    // it, baseline toward the course. It rides with the line, so it slides in
    // with the strip. It sits in the sky between the camera and scorecard
    // buttons (top 54) and the ground when there is room, else mid-canvas.
    const lx = sx + side * GOLF_OB_PX / 2;
    if (lx < -12 || lx > cssW + 12) continue;
    ctx.save();
    ctx.font = GOLF_OB_FONT;
    ctx.letterSpacing = '0.12em';                 // no-op on browsers without it
    const len = ctx.measureText(GOLF_OB_LABEL).width + 20;
    const sky = Math.min(cssH - 8, gy - ph - 8);
    const cy = sky - 54 >= len ? (54 + sky) / 2 : (54 + cssH - 8) / 2;
    ctx.translate(lx, cy);
    ctx.rotate(side * Math.PI / 2);
    ctx.fillStyle = 'rgba(8,12,26,0.88)';
    ctx.beginPath();
    ctx.arc(-len / 2 + 11, 0, 11, Math.PI / 2, Math.PI * 1.5);
    ctx.arc(len / 2 - 11, 0, 11, -Math.PI / 2, Math.PI / 2);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(GOLF_OB_LABEL, 0, 1);
    ctx.letterSpacing = '0px';
    ctx.restore();
  }
}

// ---- Battlefield props --------------------------------------------------------
// Fuel barrels (one blast cooks them off, and they cook each other off) and
// concrete bunkers whose raised deck is the cover. Everything is rects/polygons.
function drawProps() {
  if (!S.props || !S.props.length) return;
  for (const p of S.props) {
    if (p.alive === false) continue;
    const sx = wx2s(p.x);
    if (sx < -80 || sx > view.cssW + 80) continue;
    if (p.kind === 'barrel') {
      const gy = wy2s(surfaceAt(p.x));
      // WORLD object: drawn at the exact footprint the physics uses
      // (game-core SOLID_BOXES.barrel — half-width 230, height 580), so it holds
      // its proportion against the terrain and tanks at every zoom AND the
      // sprite you aim at is the box the shell actually hits.
      const u = 230 * cam.zoom;                                  // half-width, screen px
      const hgt = 580 * cam.zoom;
      ctx.fillStyle = '#b8352c';
      ctx.fillRect(sx - u, gy - hgt, u * 2, hgt);
      ctx.fillStyle = '#8f2019';                                  // shadow side
      ctx.fillRect(sx + u * 0.25, gy - hgt, u * 0.75, hgt);
      ctx.fillStyle = '#5c120e';                                  // rims
      ctx.fillRect(sx - u, gy - hgt, u * 2, Math.max(1, u * 0.22));
      ctx.fillRect(sx - u, gy - hgt * 0.55, u * 2, Math.max(1, u * 0.18));
      ctx.fillRect(sx - u, gy - Math.max(1, u * 0.22), u * 2, Math.max(1, u * 0.22));
      ctx.fillStyle = '#ffd23f';                                  // hazard diamond
      const d = u * 0.55, cy2 = gy - hgt * 0.78;
      ctx.beginPath(); ctx.moveTo(sx, cy2 - d); ctx.lineTo(sx + d, cy2); ctx.lineTo(sx, cy2 + d); ctx.lineTo(sx - d, cy2); ctx.closePath(); ctx.fill();
    } else if (p.kind === 'bunker') {
      const deckY = wy2s(p.deck);
      const x0 = wx2s(p.x - p.w), x1 = wx2s(p.x + p.w);
      // WORLD object: the deck is CARVED into the terrain across ±p.w, so the
      // whole structure is sized off that same world width. Everything then
      // holds its proportion against the platform it stands on at every zoom.
      const u = 0.25 * p.w * cam.zoom;
      // Parapet lip along the deck edge + a casemate block with a firing slit.
      ctx.fillStyle = '#9aa4ac';
      ctx.fillRect(x0, deckY - u * 0.5, x1 - x0, u * 0.5);
      ctx.fillStyle = '#7b858d';
      ctx.fillRect(sx - u * 2.4, deckY - u * 2.2, u * 4.8, u * 1.8);
      ctx.fillStyle = '#20262b';
      ctx.fillRect(sx - u * 1.7, deckY - u * 1.7, u * 3.4, Math.max(1, u * 0.5));
      if (p.hp < 40) {                                           // battle damage cracks
        ctx.strokeStyle = '#39424a'; ctx.lineWidth = Math.max(1, u * 0.14);
        ctx.beginPath();
        ctx.moveTo(sx - u, deckY - u * 2.1); ctx.lineTo(sx - u * 0.4, deckY - u * 1.2); ctx.lineTo(sx - u * 0.9, deckY - u * 0.5);
        ctx.moveTo(sx + u * 1.3, deckY - u * 2.0); ctx.lineTo(sx + u * 0.8, deckY - u * 1.0);
        ctx.stroke();
      }
    }
  }
}

// ---- Supply crates --------------------------------------------------------------
function drawCrates() {
  if (!S.crates || !S.crates.length) return;
  const KIND_COL = { railgun: '#3ce88f', ammo: '#ffd23f', shield: '#54c8ff', repair: '#b6ff5a' };
  for (const c of S.crates) {
    const t = c.dropT ?? 1;
    const ease = 1 - Math.pow(1 - t, 1.6);                       // decelerating fall
    // The chute rides down from the VERY top of the world (y=300 is above every
    // peak), and a landed crate reads the terrain LIVE — if the ground under it
    // is blasted away or heaped up, the box rides the new surface and can never
    // end up buried.
    const grounded = surfaceAt(c.x);
    const wy = t >= 1 ? grounded : 300 + ease * (grounded - 300);
    const sx = wx2s(c.x), sy = wy2s(wy);
    if (sx < -90 || sx > view.cssW + 90) continue;
    // WORLD object, like the barrels and bunkers: u*2.3 wide x u*2.1 tall works
    // out to the 600x548 footprint game-core collides against.
    const u = 261 * cam.zoom;
    if (t < 1) {                                                 // parachute canopy + lines
      const cw = u * 3.1, ch = u * 2.0, cy2 = sy - u * 2.1 - ch;
      ctx.fillStyle = '#e8e2d2';
      ctx.beginPath();
      ctx.moveTo(sx - cw, cy2 + ch);
      ctx.quadraticCurveTo(sx, cy2 - ch * 0.55, sx + cw, cy2 + ch);
      ctx.lineTo(sx + cw * 0.62, cy2 + ch * 0.72);
      ctx.quadraticCurveTo(sx, cy2 + ch * 0.10, sx - cw * 0.62, cy2 + ch * 0.72);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(230,225,210,0.9)'; ctx.lineWidth = Math.max(1, u * 0.1);
      ctx.beginPath();
      ctx.moveTo(sx - cw, cy2 + ch); ctx.lineTo(sx - u * 0.8, sy - u);
      ctx.moveTo(sx + cw, cy2 + ch); ctx.lineTo(sx + u * 0.8, sy - u);
      ctx.moveTo(sx, cy2 + ch * 0.8); ctx.lineTo(sx, sy - u);
      ctx.stroke();
    }
    // The box: a proper CARE PACKAGE — pale planked pine, dark straps over the
    // top, riveted corner brackets, a big stencilled star, and a kind-coloured
    // tag so you can tell what's inside from across the canyon.
    const bw = u * 2.3, bh = u * 2.1, bx0 = sx - bw / 2, by0 = sy - bh;
    ctx.fillStyle = '#c9a468';                                   // pine face
    ctx.fillRect(bx0, by0, bw, bh);
    ctx.fillStyle = '#b28c50';                                   // shadow side
    ctx.fillRect(bx0 + bw * 0.72, by0, bw * 0.28, bh);
    ctx.fillStyle = '#96743e';                                   // plank seams
    for (let k = 1; k <= 2; k++) ctx.fillRect(bx0, by0 + (bh / 3) * k, bw, Math.max(1, u * 0.07));
    ctx.fillStyle = '#4c3b22';                                   // straps
    ctx.fillRect(bx0 + bw * 0.16, by0, Math.max(2, u * 0.2), bh);
    ctx.fillRect(bx0 + bw * 0.64, by0, Math.max(2, u * 0.2), bh);
    ctx.fillStyle = '#7a828c';                                   // corner brackets
    for (const [cxk, cyk] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      ctx.fillRect(bx0 + cxk * (bw - u * 0.34), by0 + cyk * (bh - u * 0.34), u * 0.34, u * 0.34);
    }
    // Contents stencil — read what's inside from across the canyon: a cross
    // for repairs, a shield chevron, a rail slug, or a fan of shells.
    ctx.fillStyle = 'rgba(240,240,235,0.92)';
    ctx.strokeStyle = 'rgba(240,240,235,0.92)';
    const gx = sx - bw * 0.06, gy2 = by0 + bh * 0.44, gr = u * 0.5;
    if (c.kind === 'repair') {
      ctx.fillRect(gx - gr * 0.3, gy2 - gr, gr * 0.6, gr * 2);
      ctx.fillRect(gx - gr, gy2 - gr * 0.3, gr * 2, gr * 0.6);
    } else if (c.kind === 'shield') {
      ctx.lineWidth = Math.max(1.5, u * 0.16);
      ctx.beginPath();
      ctx.moveTo(gx, gy2 - gr);
      ctx.lineTo(gx + gr * 0.9, gy2 - gr * 0.45);
      ctx.lineTo(gx + gr * 0.9, gy2 + gr * 0.2);
      ctx.lineTo(gx, gy2 + gr);
      ctx.lineTo(gx - gr * 0.9, gy2 + gr * 0.2);
      ctx.lineTo(gx - gr * 0.9, gy2 - gr * 0.45);
      ctx.closePath(); ctx.stroke();
    } else if (c.kind === 'railgun') {
      ctx.fillRect(gx - gr, gy2 - gr * 0.17, gr * 1.5, gr * 0.34);
      ctx.beginPath();
      ctx.moveTo(gx + gr * 0.45, gy2 - gr * 0.38); ctx.lineTo(gx + gr, gy2); ctx.lineTo(gx + gr * 0.45, gy2 + gr * 0.38);
      ctx.closePath(); ctx.fill();
      ctx.fillRect(gx - gr, gy2 - gr * 0.62, gr * 0.85, Math.max(1, u * 0.09));
      ctx.fillRect(gx - gr, gy2 + gr * 0.53, gr * 0.85, Math.max(1, u * 0.09));
    } else {                                                     // ammo
      for (let k = -1; k <= 1; k++) {
        const cx2 = gx + k * gr * 0.6;
        ctx.fillRect(cx2 - gr * 0.15, gy2 - gr * 0.25, gr * 0.3, gr * 1.0);
        ctx.beginPath();
        ctx.moveTo(cx2 - gr * 0.15, gy2 - gr * 0.25); ctx.lineTo(cx2, gy2 - gr * 0.72); ctx.lineTo(cx2 + gr * 0.15, gy2 - gr * 0.25);
        ctx.closePath(); ctx.fill();
      }
    }
    ctx.fillStyle = KIND_COL[c.kind] || '#ffd23f';               // contents tag
    ctx.fillRect(bx0, by0 + bh - Math.max(2, u * 0.34), bw, Math.max(2, u * 0.34));
    // Ground marker once landed so a distant crate is spottable.
    if (t >= 1) {
      const gy = wy2s(surfaceAt(c.x));
      ctx.fillStyle = 'rgba(255,210,63,0.5)';
      ctx.beginPath();
      ctx.moveTo(sx, gy - u * 3.4); ctx.lineTo(sx + u * 0.55, gy - u * 2.5); ctx.lineTo(sx - u * 0.55, gy - u * 2.5);
      ctx.closePath(); ctx.fill();
    }
  }
}

// ---- Crate shield -----------------------------------------------------------
// An angular hex cocoon — polygons only, pulsing gently so it reads as active.
function drawShieldAura(i) {
  const t = S.tanks[i]; if (!t) return;
  const { sx, sy, r } = tankScreen(i);
  const R = r * 2.5 + Math.sin(performance.now() / 300) * r * 0.12;
  ctx.save();
  ctx.strokeStyle = 'rgba(84,200,255,0.75)'; ctx.lineWidth = Math.max(1.5, r * 0.14);
  ctx.fillStyle = 'rgba(84,200,255,0.08)';
  ctx.beginPath();
  for (let k = 0; k <= 6; k++) {
    const a = -Math.PI / 2 + (k / 6) * Math.PI * 2;
    const px = sx + Math.cos(a) * R, py = sy - r * 0.6 + Math.sin(a) * R * 0.86;
    k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}

function drawLava(w, h) {
  const lavaY = S.lavaY || (WH() - 300);
  const top = wy2s(lavaY);
  if (top > h) return;                     // lava is off the bottom of the view
  const y0 = Math.max(0, top);
  const g = ctx.createLinearGradient(0, y0, 0, h);
  g.addColorStop(0, '#ffd24a');
  g.addColorStop(0.18, '#ff8a1e');
  g.addColorStop(0.6, '#e0350c');
  g.addColorStop(1, '#7d1405');
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, w, h - y0);
  // molten shimmer along the surface
  const t = performance.now() / 620;
  ctx.fillStyle = 'rgba(255,236,150,0.75)';
  for (let sx = 0; sx < w; sx += 12) {
    const bob = Math.sin(t + sx * 0.05) * 2.2 + Math.sin(t * 1.7 + sx * 0.013) * 1.6;
    ctx.fillRect(sx, y0 + bob - 1.5, 12, 3);
  }
  ctx.fillStyle = 'rgba(255,120,30,0.30)';
  ctx.fillRect(0, Math.max(0, y0 - 10), w, 10);   // heat glow above the surface
}

function drawTank(i) {
  if (!S.tanks[i]) return;
  const { sx, sy, r } = tankScreen(i);
  const front = facingOf(i);
  const sk = SKINS[S.skins[i]] || SKINS[SEAT_SKIN[i % SEAT_SKIN.length]];
  // Seat accent (pennant/turret band). SEAT_COLORS[0..1] are the exact old duel
  // colours, so a 2-player match renders identically — this only gives seats 2
  // and 3 their own colour instead of both drawing as seat 1. No geometry change.
  const PG = tankPaint(S.skins[i] || SEAT_SKIN[i % SEAT_SKIN.length]);
  const P = { lite: sk.lite, mid: sk.mid, dark: sk.dark, accent: seatColor(i) };
  const steel = '#9aa1ad', steelDk = '#565d68';
  const hp = S.hp[i];

  if (S.playing && S.turn === i && !S.anim) {
    ctx.fillStyle = 'rgba(255,255,255,.92)';
    const by = sy - r * 3.6 - 6 + Math.sin(performance.now() / 260) * 3;
    ctx.beginPath(); ctx.moveTo(sx, by + 9); ctx.lineTo(sx - 7, by); ctx.lineTo(sx + 7, by); ctx.closePath(); ctx.fill();
  }

  // Tilt the tank to sit flush on the terrain slope, and lift it so the tracks
  // rest ON the surface instead of sinking into the mountain.
  const tilt = tankTilt(i, r);        // terrain slope + drive lean / settle rock
  const LIFT = r * 0.42;

  ctx.fillStyle = 'rgba(0,0,0,.32)';
  ctx.beginPath(); ctx.ellipse(sx, sy, r * 1.5, r * 0.32, tilt, 0, Math.PI * 2); ctx.fill();

  ctx.save();
  ctx.translate(sx, sy); ctx.rotate(tilt); ctx.translate(-sx, -sy - LIFT);

  // ── "Clean Sweep": low dark-grey wedge hull, skirted running gear ────────
  // Tracks + road wheels
  ctx.fillStyle = TANK_G.track;
  roundedRect(sx - r * 1.33, sy - r * 0.06, r * 2.66, r * 0.58, r * 0.26); ctx.fill();
  ctx.fillStyle = TANK_G.wheel;
  for (let k = 0; k < 6; k++) {
    const wx = sx - r * 1.04 + (k / 5) * r * 2.08;
    ctx.beginPath(); ctx.arc(wx, sy + r * 0.24, r * 0.155, 0, Math.PI * 2); ctx.fill();
  }
  // Side skirt with panel breaks
  ctx.fillStyle = PG.skirt;
  ctx.fillRect(sx - r * 1.26, sy - r * 0.20, r * 2.52, r * 0.30);
  ctx.fillStyle = PG.skirtDk;
  for (let k = 0; k < 3; k++) ctx.fillRect(sx - r * 0.96 + k * r * 0.66, sy - r * 0.15, r * 0.46, r * 0.17);

  // Low wedge hull
  const hullPath = () => {
    ctx.beginPath();
    ctx.moveTo(sx - r * 1.35, sy - r * 0.18);
    ctx.lineTo(sx - r * 0.99, sy - r * 0.58);
    ctx.lineTo(sx + r * 0.99, sy - r * 0.58);
    ctx.lineTo(sx + r * 1.35, sy - r * 0.18);
    ctx.closePath();
  };
  ctx.fillStyle = PG.hull; hullPath(); ctx.fill();
  ctx.fillStyle = PG.hullLite;                     // lighter rear quarter
  ctx.beginPath();
  ctx.moveTo(sx - front * r * 1.35, sy - r * 0.18);
  ctx.lineTo(sx - front * r * 0.99, sy - r * 0.58);
  ctx.lineTo(sx - front * r * 0.16, sy - r * 0.58);
  ctx.lineTo(sx - front * r * 0.29, sy - r * 0.18);
  ctx.closePath(); ctx.fill();

  // Low flat turret
  const tb = sy - r * 0.58;
  ctx.fillStyle = PG.turret;
  ctx.beginPath();
  ctx.moveTo(sx - front * r * 0.76, tb);
  ctx.lineTo(sx - front * r * 0.52, tb - r * 0.36);
  ctx.lineTo(sx + front * r * 0.41, tb - r * 0.36);
  ctx.lineTo(sx + front * r * 0.65, tb);
  ctx.closePath(); ctx.fill();
  // Player paint reads as a turret band so the two tanks stay tellable apart
  ctx.fillStyle = P.mid;
  ctx.fillRect(sx - front * r * 0.50, tb - r * 0.30, r * 0.84, r * 0.10);
  ctx.fillStyle = PG.hatch;                        // commander hatch
  roundedRect(sx - front * r * 0.34, tb - r * 0.49, r * 0.30, r * 0.13, r * 0.05); ctx.fill();

  if (hp < 70) {
    ctx.fillStyle = `rgba(10,11,14,${Math.min(0.55, (70 - hp) / 110)})`;
    hullPath(); ctx.fill();
  }

  // Whip antenna + player pennant
  const antX = sx - front * r * 0.66, antTop = tb - r * 1.02;
  ctx.strokeStyle = 'rgba(220,228,240,.55)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(antX, tb - r * 0.3); ctx.lineTo(antX, antTop); ctx.stroke();
  ctx.fillStyle = P.accent;
  ctx.beginPath();
  ctx.moveTo(antX, antTop);
  ctx.lineTo(antX + front * r * 0.30, antTop + r * 0.10);
  ctx.lineTo(antX, antTop + r * 0.20);
  ctx.closePath(); ctx.fill();

  const aim = S.aim[i] || { angle: 45, power: 60 }; const dir = front;
  const rad = aim.angle * Math.PI / 180;
  const px = sx + front * r * BARREL.ox, py = sy + r * BARREL.oy;
  // Barrel aims at the ABSOLUTE angle regardless of body tilt — rotate the aim
  // vector by −tilt so the surrounding +tilt context cancels out.
  const wcos = Math.cos(rad) * dir, wsin = -Math.sin(rad);
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const cosA = wcos * ct + wsin * st, sinA = -wcos * st + wsin * ct;
  const bLen = r * BARREL.len;
  // Recoil: the gun tube telescopes BACK INTO the mantlet — the base stays put
  // and the DRAWN length shortens, then runs back out to battery. At rest
  // (S.recoil = 0) bLenR === bLen and bx,by === px,py, so the tank renders
  // exactly as before.
  const rc = S.recoil[i] || 0;
  const bLenR = Math.max(r * 0.78, bLen - r * REC_MAX * recAmt(i));
  const bx = px, by = py;                            // mantlet mouth — fixed
  const nx = -sinA, ny = cosA;                       // perpendicular to the barrel

  ctx.lineCap = 'butt';
  ctx.fillStyle = PG.mantlet;                    // mantlet collar
  ctx.beginPath(); ctx.arc(bx, by, r * 0.23, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = TANK_G.barrel; ctx.lineWidth = Math.max(3, r * 0.30);
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + cosA * bLenR, by + sinA * bLenR); ctx.stroke();
  ctx.strokeStyle = TANK_G.barrelLite; ctx.lineWidth = Math.max(1, r * 0.07);
  ctx.beginPath();
  ctx.moveTo(bx + cosA * r * 0.18 + nx * r * 0.08, by + sinA * r * 0.18 + ny * r * 0.08);
  ctx.lineTo(bx + cosA * bLenR * 0.94 + nx * r * 0.08, by + sinA * bLenR * 0.94 + ny * r * 0.08);
  ctx.stroke();
  // Shadowed gap at the mantlet mouth where the tube has run in. Alpha is 0 at
  // rest, so the resting silhouette is untouched.
  if (rc > 0.002) {
    ctx.strokeStyle = `rgba(12,14,18,${0.55 * rc})`;
    ctx.lineWidth = Math.max(2, r * 0.30);
    ctx.beginPath();
    ctx.moveTo(bx + cosA * r * 0.16, by + sinA * r * 0.16);
    ctx.lineTo(bx + cosA * r * 0.34, by + sinA * r * 0.34);
    ctx.stroke();
  }
  // Chunky slotted muzzle brake on the end
  const mb = r * BARREL.brake;
  ctx.strokeStyle = TANK_G.brake; ctx.lineWidth = Math.max(4, r * 0.46);
  ctx.beginPath();
  ctx.moveTo(bx + cosA * (bLenR - r * 0.02), by + sinA * (bLenR - r * 0.02));
  ctx.lineTo(bx + cosA * (bLenR + mb), by + sinA * (bLenR + mb));
  ctx.stroke();
  ctx.strokeStyle = TANK_G.brakeSlot; ctx.lineWidth = Math.max(1, r * 0.05);
  for (const f of [0.30, 0.66]) {
    const d = bLenR + mb * f;
    ctx.beginPath();
    ctx.moveTo(bx + cosA * d + nx * r * 0.22, by + sinA * d + ny * r * 0.22);
    ctx.lineTo(bx + cosA * d - nx * r * 0.22, by + sinA * d - ny * r * 0.22);
    ctx.stroke();
  }
  ctx.restore();
}
function roundedRect(x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Aim + charge visualisation — shown whenever you're in a match, so you can
// line up your next shot while the opponent takes theirs.
function drawAim() {
  if (!S.playing) return;
  if (golfHoledMe()) return;                       // in the clubhouse — no reticle
  if (S.killcam && S.killcam.mix > 0.02) return;   // no reticle over the killcam
  // Your own tank is mid-warp — the reticle would snap to the new x the moment
  // applyResolve lands. Hide it until the tank has materialised.
  if (S.warp && S.warp.seat === S.you && S.warp.t < S.warp.dur) return;
  const t = S.tanks[S.you]; if (!t) return;
  const aim = myAim(); const dir = facingOf(S.you);
  const rad = aim.angle * Math.PI / 180;
  const sx = wx2s(t.x), sy = wy2s(surfaceAt(t.x) - 24);
  const pct = aim.power / 100;
  // Mirrors game-core's muzzle origin (BARREL_PIVOT_X, TANK_CY, BARREL_LEN —
  // the drawn barrel tip, all multiples of TANK_R). If the muzzle is at or
  // under the local surface the shell detonates in your own lap, so warn in red.
  const mox = t.x + dir * BARREL_PIVOT_X + Math.cos(rad) * dir * BARREL_LEN;
  const moy = (t.y - TANK_CY) - Math.sin(rad) * BARREL_LEN;
  const danger = moy >= surfaceAt(mox) - 8;

  // THE TRUE ARC: integrate the selected weapon's exact ballistics (same
  // constants and Euler step as the server: G 900, 58 u/s per power point,
  // DT 1/120) from the muzzle tip, and mark precisely where it lands. Pierce
  // rounds (railgun) trace through terrain with no landing mark; apex-burst
  // rounds (cluster/napalm) trace to their burst point.
  const msx = wx2s(mox), msy = wy2s(moy);
  ctx.save();
  // The whole hint is wrapped so NO edge case (short flight, odd weapon data)
  // can ever throw inside the render loop — a mid-frame exception here leaks
  // ctx.save() state and quietly wrecks everything drawn after it.
  try {
    const selW = (S.weapons || []).find(w => w.id === S.selected) || {};
    if (selW.ground) {
      // PUTTER: the ball never lofts, so an arc would be a lie. Show a dotted
      // pace line hugging the turf — its length is the true flat-ground roll
      // (v^2 / 2·rr·g, rr 0.05 mirrors game-core's putter), first 60% shown.
      const v = aim.power * 52 * (selW.speedMul || 1);
      const roll = (v * v) / (2 * 0.05 * 900);
      const pdir = dir * (Math.cos(rad) < 0 ? -1 : 1);   // aim past 90° = putt backwards
      const tee = puttTeeX(t.x, pdir);                   // game-core's putt tee, never past the cup
      for (let i = 1; i <= 22; i++) {
        const f = (i / 22) * 0.6;
        const pxg = tee + pdir * roll * f;
        if (pxg < 0 || pxg > WW()) break;
        const gx = wx2s(pxg), gy = wy2s(surfaceAt(pxg) - 10);
        const k = 3.2 - f * 1.8;
        ctx.globalAlpha = Math.max(0.2, 0.95 - f * 1.1);
        ctx.fillStyle = 'rgba(10,12,16,0.6)';
        ctx.fillRect(gx - k / 2 - 1, gy - k / 2 - 1, k + 2, k + 2);
        ctx.fillStyle = 'rgba(255,214,70,.95)';
        ctx.fillRect(gx - k / 2, gy - k / 2, k, k);
      }
      throw 0;   // skip the ballistic arc below; finally{} resets alpha
    }
    const speed = aim.power * 52 * (selW.speedMul || 1);   // mirrors game-core SPEED_PER_POWER
    const G = 900 * (selW.gravityMul || 1), DTs = 1 / 120;
    // The ball leaves the muzzle (on `rad`, where the barrel is drawn) on its
    // REAL heading: a lofted club, the Wedge, turns it toward vertical exactly
    // as game-core's simulateShot does. For every other weapon lrad is rad.
    const lrad = loftedAngleC(aim.angle, selW.loft) * Math.PI / 180;
    let px = mox, py = moy, vx = Math.cos(lrad) * dir * speed, vy = -Math.sin(lrad) * speed;
    let landed = null, burst = null, prevVy = vy;
    const dots = [];
    for (let i = 0; i < 3120; i++) {                 // 26 s cap, same as the sim
      vy += G * DTs; px += vx * DTs; py += vy * DTs;
      if (selW.apex && prevVy < 0 && vy >= 0) { burst = [px, py]; break; }
      prevVy = vy;
      if (px < 0 || px > WW() || py > WH()) break;
      if (!selW.pierce && py >= surfaceAt(px)) { landed = [px, surfaceAt(px)]; break; }
      if (i % 4 === 3) dots.push([px, py]);          // fine path; thinned out below
    }
    if (!dots.length) dots.push([px, py]);           // a dribbler that lands at once
    // The arc warns in RED when this shot would hurt YOU: muzzle buried, or
    // the landing sits inside your own weapon's blast radius. (No landing
    // marker — reading the fall is part of the craft.) The point 150 above
    // your ground point is a rough hull centre, not a copy of a game-core
    // number, and it deliberately did not grow with TANK_R in update 8: the
    // server measures to the outline, and moving this point UP would only
    // shrink the warning's reach along the ground.
    const selfBlast = landed && selW.radius
      ? Math.hypot(landed[0] - t.x, landed[1] - (t.y - 150)) <= selW.radius * 1.56
      : false;                                   // 1.56 mirrors game-core DMG_REACH
    const hot = danger || selfBlast;
    // The FIRST ~45% of the flight is drawn — a clear, confident curve that
    // still leaves the fall to the player's judgement. (The full path is
    // integrated regardless, for the red self-damage warning.) NEVER more
    // dots than exist: a steep shot may land within a handful of steps.
    const shown = Math.min(dots.length, Math.max(4, Math.ceil(dots.length * 0.45)));
    // The line is DOTTED, not chained: measure how long the drawn arc really is
    // on screen and thin it to at most 16 squares, never closer than ~18 css px.
    // (A fixed step interval put ~80 squares 5px apart at battle zoom — a solid
    // streak — and a different density again at every other zoom and power.)
    let arcLen = 0;
    for (let i = 1; i < shown; i++) arcLen += Math.hypot(dots[i][0] - dots[i - 1][0], dots[i][1] - dots[i - 1][1]);
    const want = Math.max(2, Math.min(16, Math.round(arcLen * cam.zoom / 18)));
    const stride = Math.max(1, Math.floor((shown - 1) / want) || 1);
    // The last TWO dots that actually made it past the cull give the coach
    // arrowhead both its position and its heading. The cull matters: a dot can
    // be skipped off-screen, so dots[shown - 1] is not necessarily drawn.
    let lastSX = null, lastSY = null, prevSX = null, prevSY = null;
    for (let i = 0; i < shown; i += stride) {
      const dsx = wx2s(dots[i][0]), dsy = wy2s(dots[i][1]);
      if (dsx < -20 || dsx > view.cssW + 20 || dsy < -20 || dsy > view.cssH + 20) continue;
      prevSX = lastSX; prevSY = lastSY; lastSX = dsx; lastSY = dsy;
      const f = i / shown;
      const k = 3.6 - f * 1.6;                                 // bold near the muzzle
      ctx.globalAlpha = Math.max(0.15, 0.95 - f * 0.8);
      ctx.fillStyle = 'rgba(10,12,16,0.6)';                    // dark under-dot: reads on
      ctx.fillRect(dsx - k / 2 - 1, dsy - k / 2 - 1, k + 2, k + 2);   // sky, snow and sand
      ctx.fillStyle = hot ? 'rgba(255,90,82,.95)' : 'rgba(255,214,70,.95)';
      ctx.fillRect(dsx - k / 2, dsy - k / 2, k, k);
    }
    // FIRST BATTLE ONLY: cap the trace with an arrowhead, so "the shell flies
    // the other way" is shown rather than asserted. Screen space and a fixed
    // css size — the dots are sized that way too, so it stays legible at every
    // zoom. Never drawn in the red self-damage state: that warning owns the
    // arc, and decorating it would soften it.
    if (lastSX !== null && prevSX !== null && !hot && coachCurrent() === 'pull') {
      const ax2 = lastSX - prevSX, ay2 = lastSY - prevSY;
      const m2 = Math.hypot(ax2, ay2) || 1;
      const ux2 = ax2 / m2, uy2 = ay2 / m2, px2 = -uy2, py2 = ux2;
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = 'rgba(84,200,255,.95)';
      ctx.beginPath();
      ctx.moveTo(lastSX + ux2 * 9, lastSY + uy2 * 9);
      ctx.lineTo(lastSX - ux2 * 4 + px2 * 6, lastSY - uy2 * 4 + py2 * 6);
      ctx.lineTo(lastSX - ux2 * 4 - px2 * 6, lastSY - uy2 * 4 - py2 * 6);
      ctx.closePath(); ctx.fill();
    }
  } catch {} finally {
    ctx.globalAlpha = 1;
  }

  const col = pct < 0.5 ? lerpColor([76, 232, 143], [255, 210, 63], pct / 0.5)
    : lerpColor([255, 210, 63], [255, 90, 82], (pct - 0.5) / 0.5);
  // Power cradle (replaces the 12 px ring, which was twice the tank's width
  // and drawn across it): an arc under the tracks, sized off the tank so it
  // scales with zoom. Its ends sit outside the hull (+/-1.71r against +/-1.35r)
  // and below the tracks, so it never crosses the tank.
  {
    const ts = tankScreen(S.you);
    const cR = Math.max(16, 1.9 * ts.r), ccy = ts.sy - 0.55 * ts.r;
    const s0 = Math.PI * 0.86, e0 = Math.PI * 0.14;      // left end, right end
    ctx.lineWidth = 3.2; ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.20)';           // track: readable on dark dirt
    ctx.beginPath(); ctx.arc(ts.sx, ccy, cR, e0, s0); ctx.stroke();
    ctx.strokeStyle = col;                               // fills left to right with power
    ctx.beginPath(); ctx.arc(ts.sx, ccy, cR, s0, s0 - (s0 - e0) * pct, true); ctx.stroke();
    ctx.lineCap = 'butt';
  }

  if (S.charging) {
    ctx.fillStyle = col; ctx.font = '900 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(aim.power)}%`, sx, sy - 26);
    ctx.textAlign = 'left';
  }
  // The relative drag, made visible: a faint tether from where the finger
  // landed (cross) to where it is now. Reads which way you are pulling and how
  // far while your hand stays clear of the tank and the arc.
  if (S.charging && S.pullAnchor && S.pullPointer) {
    const ax2 = S.pullAnchor.x, ay2 = S.pullAnchor.y;
    ctx.strokeStyle = 'rgba(159,216,255,.38)'; ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 6]);
    ctx.beginPath(); ctx.moveTo(ax2, ay2); ctx.lineTo(S.pullPointer.sx, S.pullPointer.sy); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(159,216,255,.75)'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ax2 - 7, ay2); ctx.lineTo(ax2 + 7, ay2);
    ctx.moveTo(ax2, ay2 - 7); ctx.lineTo(ax2, ay2 + 7);
    ctx.stroke();
  }
  ctx.restore();
}
function lerpColor(a, b, t) {
  t = Math.max(0, Math.min(1, t));
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

// ---------------------------------------------------------------------------
// IN-FLIGHT ORDNANCE
// Every weapon flies its own round. Each sprite is drawn in a LOCAL frame:
// origin at the middle of the round, +x along the velocity vector (so it always
// points where it is going), +y "down" relative to the round. Polygons, rects
// and linear gradients ONLY — there is not one ctx.arc in here, so a round in
// front of a tank can never read as a blob (same house rule as drawParticles
// and drawMuzzleFlashes). R = half-length of the round in screen px.
// ---------------------------------------------------------------------------
function oRect(xa, xb, h, f) { ctx.fillStyle = f; ctx.fillRect(xa, -h, xb - xa, h * 2); }
function oPoly(f, ...p) {
  ctx.beginPath(); ctx.moveTo(p[0], p[1]);
  for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
  ctx.closePath(); ctx.fillStyle = f; ctx.fill();
}
// Cylinder + ogive nose: rear x0, shoulder x1, tip x2, half-height h.
function oOgive(x0, x1, x2, h, f) {
  ctx.beginPath();
  ctx.moveTo(x0, -h); ctx.lineTo(x1, -h);
  ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62, -h * 0.66, x2, 0);
  ctx.quadraticCurveTo(x1 + (x2 - x1) * 0.62,  h * 0.66, x1,  h);
  ctx.lineTo(x0, h); ctx.closePath();
  ctx.fillStyle = f; ctx.fill();
}
// Flared fin can — the flat side-on silhouette every bomb/mortar round has.
function oTail(x0, x1, h, f) { oPoly(f, x0, -h, x1, -h * 0.42, x1, h * 0.42, x0, h); }
// Tapered lance along +x (pass a negative len for an exhaust plume). Same
// spearhead trick as mzLanceFill, so plumes never read round.
function oLance(x0, len, h, stops) {
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.quadraticCurveTo(x0 + len * 0.35, -h, x0 + len, 0);
  ctx.quadraticCurveTo(x0 + len * 0.35,  h, x0, 0);
  ctx.closePath();
  const g = ctx.createLinearGradient(x0, 0, x0 + len, 0);
  for (const [s, c] of stops) g.addColorStop(s, c);
  ctx.fillStyle = g; ctx.fill();
}

// One drawer per kind. `ph` is pr.pos (playback points) — a monotonic, RNG-free
// phase for the few sprites that pulse.
const ORD = {
  // Minigun round: a stubby tracer slug — mostly its own streak.
  minigun(R) {
    ctx.fillStyle = '#ffd9a0';
    ctx.fillRect(-0.7 * R, -0.12 * R, 1.1 * R, 0.24 * R);
    oPoly('#fff3d0', 0.4 * R, -0.12 * R, 0.75 * R, 0, 0.4 * R, 0.12 * R);
  },
  // A golf ball: white dimpled octagon — the one honest sphere in the arsenal.
  golfball(R) {
    ctx.fillStyle = '#f4f6f2';
    ctx.beginPath();
    for (let k = 0; k <= 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(a) * 0.52 * R, py = Math.sin(a) * 0.52 * R;
      k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c9cfd8';
    ctx.fillRect(-0.18 * R, -0.16 * R, 0.1 * R, 0.1 * R);
    ctx.fillRect(0.06 * R, 0.02 * R, 0.1 * R, 0.1 * R);
    ctx.fillRect(-0.05 * R, 0.2 * R, 0.1 * R, 0.1 * R);
  },
  // Steel HE shell: ogive nose, copper driving band, red ballistic cap.
  cannon(R) {
    oOgive(-1.05 * R, 0.25 * R, 1.25 * R, 0.40 * R, '#aab4c4');
    ctx.fillStyle = '#d7dfea'; ctx.fillRect(-1.05 * R, -0.40 * R, 1.30 * R, 0.20 * R);
    oRect(-0.88 * R, -0.60 * R, 0.44 * R, '#c98a4b');
    oRect(-1.18 * R, -1.05 * R, 0.34 * R, '#7c8698');
    oPoly('#ff5a52', 0.72 * R, -0.29 * R, 1.25 * R, 0, 0.72 * R, 0.29 * R);
  },
  // Heavy mortar bomb: fat olive body, big fin can, orange fuze.
  mortar(R) {
    oTail(-1.45 * R, -0.75 * R, 0.62 * R, '#3a4436');
    oRect(-1.48 * R, -1.20 * R, 0.86 * R, '#2f3a2b');
    oOgive(-0.80 * R, 0.10 * R, 1.15 * R, 0.54 * R, '#4d5a44');
    ctx.fillStyle = '#66755b'; ctx.fillRect(-0.80 * R, -0.54 * R, 0.90 * R, 0.24 * R);
    oRect(-0.58 * R, -0.34 * R, 0.58 * R, '#2f3a2b');
    oPoly('#ffb02e', 0.70 * R, -0.30 * R, 1.15 * R, 0, 0.70 * R, 0.30 * R);
  },
  // Rocket: slim tube, white nose cone, swept fins, live motor plume.
  volley(R) {
    oLance(-0.95 * R, -1.6 * R, 0.34 * R, [[0, 'rgba(255,236,190,.95)'], [0.45, 'rgba(255,150,60,.5)'], [1, 'rgba(255,90,40,0)']]);
    oPoly('#4a3fb0', -0.95 * R, -0.30 * R, -0.40 * R, -0.78 * R, -0.28 * R, -0.30 * R);
    oPoly('#4a3fb0', -0.95 * R,  0.30 * R, -0.40 * R,  0.78 * R, -0.28 * R,  0.30 * R);
    oRect(-0.95 * R, 0.55 * R, 0.30 * R, '#7c6cff');
    ctx.fillStyle = '#a99cff'; ctx.fillRect(-0.95 * R, -0.30 * R, 1.50 * R, 0.13 * R);
    oPoly('#eceaff', 0.55 * R, -0.30 * R, 1.25 * R, 0, 0.55 * R, 0.30 * R);
  },
  // Hypervelocity sabot dart inside a plasma sheath. Long, thin, no arc.
  railgun(R) {
    oLance(-2.2 * R, 3.7 * R, 0.30 * R, [[0, 'rgba(60,232,143,0)'], [0.5, 'rgba(60,232,143,.5)'], [0.85, 'rgba(214,255,233,.95)'], [1, 'rgba(255,255,255,0)']]);
    oPoly('#0f2a1e', -1.25 * R, -0.12 * R, -0.60 * R, -0.34 * R, -0.60 * R, 0.34 * R, -1.25 * R, 0.12 * R);
    oPoly('#d6ffe9', -1.15 * R, -0.14 * R, 0.95 * R, -0.09 * R, 1.50 * R, 0, 0.95 * R, 0.09 * R, -1.15 * R, 0.14 * R);
  },
  // Cluster dispenser: segmented canister with a steel nose cap and fuze probe.
  cluster(R) {
    oTail(-1.35 * R, -0.85 * R, 0.64 * R, '#8a6c14');
    oRect(-1.38 * R, -1.12 * R, 0.86 * R, '#6d5510');
    oRect(-0.92 * R, 0.62 * R, 0.54 * R, '#ffd23f');
    ctx.fillStyle = '#fff0a8'; ctx.fillRect(-0.92 * R, -0.54 * R, 1.54 * R, 0.20 * R);
    ctx.fillStyle = '#b8890f';
    ctx.fillRect(-0.46 * R, -0.54 * R, 0.11 * R, 1.08 * R);
    ctx.fillRect( 0.02 * R, -0.54 * R, 0.11 * R, 1.08 * R);
    oPoly('#e0e6f0', 0.62 * R, -0.54 * R, 1.08 * R, -0.24 * R, 1.08 * R, 0.24 * R, 0.62 * R, 0.54 * R);
    oRect(1.08 * R, 1.34 * R, 0.13 * R, '#8a93a8');
  },
  // Sub-munition: ribbon-tailed bomblet. Tumbles (see ORD_SPIN).
  bomblet(R) {
    oPoly('rgba(255,210,63,.7)', -0.34 * R, 0, -1.30 * R, -0.46 * R, -1.02 * R, 0, -1.30 * R, 0.46 * R);
    oRect(-0.36 * R, 0.34 * R, 0.38 * R, '#ffd23f');
    ctx.fillStyle = '#b8890f'; ctx.fillRect(-0.36 * R, 0.12 * R, 0.70 * R, 0.26 * R);
    oPoly('#e0e6f0', 0.34 * R, -0.30 * R, 0.70 * R, 0, 0.34 * R, 0.30 * R);
  },
  // Napalm tank: a fat, blunt, deliberately un-aerodynamic drum with strapping.
  napalm(R) {
    oPoly('#3a2018', -1.00 * R, -0.62 * R, -1.36 * R, -0.34 * R, -1.36 * R, 0.34 * R, -1.00 * R, 0.62 * R);
    oRect(-1.00 * R, 0.74 * R, 0.62 * R, '#c4503a');
    ctx.fillStyle = '#ff6a3d'; ctx.fillRect(-1.00 * R, -0.62 * R, 1.74 * R, 0.26 * R);
    ctx.fillStyle = '#7a2a18';
    ctx.fillRect(-0.62 * R, -0.62 * R, 0.13 * R, 1.24 * R);
    ctx.fillRect( 0.18 * R, -0.62 * R, 0.13 * R, 1.24 * R);
    oPoly('#8a93a8', 0.74 * R, -0.62 * R, 1.16 * R, -0.26 * R, 1.16 * R, 0.26 * R, 0.74 * R, 0.62 * R);
  },
  // Burning gobbet thrown out by the napalm burst — a tapered flame, not a disc.
  firebomb(R) {
    oLance(-1.5 * R, 2.7 * R, 0.58 * R, [[0, 'rgba(120,20,0,0)'], [0.35, 'rgba(255,106,61,.72)'], [0.8, 'rgba(255,210,63,.92)'], [1, 'rgba(255,255,235,0)']]);
    oPoly('#fff1c0', -0.32 * R, -0.26 * R, 0.80 * R, 0, -0.32 * R, 0.26 * R);
  },
  // Chemical shell: hazard bands and a weeping vapour trail, no fireball tip.
  gas(R) {
    oLance(-0.95 * R, -2.0 * R, 0.52 * R, [[0, 'rgba(157,222,75,.5)'], [0.55, 'rgba(157,222,75,.2)'], [1, 'rgba(157,222,75,0)']]);
    oOgive(-0.95 * R, 0.35 * R, 1.08 * R, 0.44 * R, '#6c7a55');
    ctx.fillStyle = '#8b9b6e'; ctx.fillRect(-0.95 * R, -0.44 * R, 1.30 * R, 0.20 * R);
    oRect(-0.58 * R, -0.24 * R, 0.48 * R, '#9dde4b');
    oRect( 0.08 * R,  0.34 * R, 0.48 * R, '#9dde4b');
    oRect(-1.08 * R, -0.95 * R, 0.36 * R, '#4d5741');
  },
  // Air-strike marker: a target dart with a strobing red flare.
  beacon(R, ph) {
    const k = 0.55 + 0.45 * Math.sin(ph * 0.9);
    oLance(-0.85 * R, -2.3 * R, 0.44 * R, [[0, `rgba(255,90,82,${0.85 * k})`], [0.5, `rgba(255,150,60,${0.35 * k})`], [1, 'rgba(255,90,82,0)']]);
    oPoly('#54c8ff', -0.85 * R, -0.24 * R, -0.32 * R, -0.78 * R, -0.20 * R, -0.24 * R);
    oPoly('#54c8ff', -0.85 * R,  0.24 * R, -0.32 * R,  0.78 * R, -0.20 * R,  0.24 * R);
    oRect(-0.85 * R, 0.52 * R, 0.24 * R, '#e6edf8');
    oPoly('#ff5a52', 0.52 * R, -0.24 * R, 1.22 * R, 0, 0.52 * R, 0.24 * R);
  },
  // The stick that follows the beacon: classic aerial bomb, boxed tail.
  bomb(R) {
    oTail(-1.42 * R, -0.72 * R, 0.68 * R, '#465165');
    oRect(-1.45 * R, -1.18 * R, 0.84 * R, '#2f394a');
    oOgive(-0.72 * R, 0.15 * R, 1.18 * R, 0.52 * R, '#5d6a7d');
    ctx.fillStyle = '#7d8b9f'; ctx.fillRect(-0.72 * R, -0.52 * R, 0.87 * R, 0.22 * R);
    oRect(-0.32 * R, -0.06 * R, 0.56 * R, '#3c4657');
    oPoly('#54c8ff', 0.80 * R, -0.24 * R, 1.18 * R, 0, 0.80 * R, 0.24 * R);
  },
  // Bunker buster: long slim penetrator with a hardened steel nose.
  buster(R) {
    oTail(-1.50 * R, -0.88 * R, 0.56 * R, '#7a5a30');
    oRect(-1.52 * R, -1.24 * R, 0.74 * R, '#5c421f');
    oRect(-1.08 * R, 0.35 * R, 0.34 * R, '#c98a4b');
    ctx.fillStyle = '#e0a668'; ctx.fillRect(-1.08 * R, -0.34 * R, 1.43 * R, 0.13 * R);
    oPoly('#8e969f', 0.35 * R, -0.34 * R, 1.50 * R, 0, 0.35 * R, 0.34 * R);
    oPoly('#5a6069', 0.35 * R,  0.05 * R, 1.50 * R, 0, 0.35 * R, 0.34 * R);
  },
  // Earthworks charge: a strapped earth drum. No fuze glow — it is not HE.
  wall(R) {
    oPoly('#6b451f', -0.85 * R, -0.64 * R, -1.20 * R, -0.30 * R, -1.20 * R, 0.30 * R, -0.85 * R, 0.64 * R);
    oRect(-0.85 * R, 0.85 * R, 0.64 * R, '#8a5a2b');
    ctx.fillStyle = '#a06b35'; ctx.fillRect(-0.85 * R, -0.64 * R, 1.70 * R, 0.26 * R);
    ctx.fillStyle = '#5d3c1c';
    ctx.fillRect(-0.42 * R, -0.64 * R, 0.15 * R, 1.28 * R);
    ctx.fillRect( 0.22 * R, -0.64 * R, 0.15 * R, 1.28 * R);
    oPoly('#6b451f', 0.85 * R, -0.64 * R, 1.20 * R, -0.30 * R, 1.20 * R, 0.30 * R, 0.85 * R, 0.64 * R);
  },
  // Warp probe: the same violet/cyan lozenge the teleport effect uses.
  teleport(R, ph) {
    const k = 0.6 + 0.4 * Math.sin(ph * 0.9);
    oPoly(`rgba(200,107,255,${0.28 * k})`, -1.95 * R, 0, -0.70 * R, -0.72 * R, 1.65 * R, 0, -0.70 * R, 0.72 * R);
    oPoly('#c86bff', -1.15 * R, 0, -0.15 * R, -0.46 * R, 1.32 * R, 0, -0.15 * R, 0.46 * R);
    oPoly('#6be7ff', -0.55 * R, 0,  0.05 * R, -0.22 * R, 0.98 * R, 0,  0.05 * R, 0.22 * R);
    ctx.fillStyle = `rgba(255,255,255,${0.8 * k})`;
    ctx.fillRect(-0.10 * R, -0.10 * R, 0.58 * R, 0.20 * R);
    ctx.strokeStyle = `rgba(107,231,255,${0.55 * k})`; ctx.lineWidth = Math.max(1, R * 0.12);
    ctx.beginPath();
    ctx.moveTo(-1.38 * R, -0.44 * R); ctx.lineTo(-1.02 * R, 0); ctx.lineTo(-1.38 * R, 0.44 * R);
    ctx.moveTo(-2.05 * R, -0.44 * R); ctx.lineTo(-1.70 * R, 0); ctx.lineTo(-2.05 * R, 0.44 * R);
    ctx.stroke();
  },
  // Tactical nuke: fat casing, boxed tail, trefoil warhead band. Reads as THE one.
  nuke(R) {
    oTail(-1.58 * R, -0.88 * R, 0.88 * R, '#3d4652');
    oRect(-1.60 * R, -1.32 * R, 1.02 * R, '#2b323c');
    oOgive(-0.95 * R, 0.30 * R, 1.38 * R, 0.74 * R, '#aeb9c9');
    ctx.fillStyle = '#d7e0ec'; ctx.fillRect(-0.95 * R, -0.74 * R, 1.25 * R, 0.30 * R);
    oRect(-0.64 * R, -0.26 * R, 0.78 * R, '#b6ff5a');
    ctx.fillStyle = '#26350f';
    ctx.fillRect(-0.52 * R, -0.24 * R, 0.11 * R, 0.48 * R);
    ctx.fillRect(-0.16 * R, -0.24 * R, 0.11 * R, 0.48 * R);
    oPoly('#8a93a8', 0.98 * R, -0.30 * R, 1.38 * R, 0, 0.98 * R, 0.30 * R);
  },
  // ---- WARLORD ordnance ---------------------------------------------------------
  // Shredder Storm: a fat sawtooth tracer with a heat halo. Reads as a wall of
  // metal even at speed.
  bossslug(R) {
    ctx.globalAlpha = 0.35;
    oPoly('#ffb84d', -2.2 * R, -0.34 * R, 0.9 * R, -0.34 * R, 0.9 * R, 0.34 * R, -2.2 * R, 0.34 * R);
    ctx.globalAlpha = 1;
    oPoly('#8a6a3a', -1.3 * R, -0.3 * R, 0.7 * R, -0.3 * R, 1.25 * R, 0, 0.7 * R, 0.3 * R, -1.3 * R, 0.3 * R);
    oPoly('#ffe9c4', -0.8 * R, -0.12 * R, 0.85 * R, -0.12 * R, 1.1 * R, 0, 0.85 * R, 0.12 * R, -0.8 * R, 0.12 * R);
    oPoly('#ffb84d', -1.55 * R, -0.2 * R, -1.3 * R, 0, -1.55 * R, 0.2 * R);
  },
  // Hellstorm: a finned rocket riding its own exhaust; the flame flickers with
  // the playback position so a rack of eight never strobes in unison.
  bossmissile(R, pos) {
    const fl = 0.7 + 0.3 * Math.sin((pos || 0) * 1.7);
    oPoly('#ff9d3d', -2.1 * R * fl, -0.16 * R, -1.15 * R, -0.3 * R, -1.15 * R, 0.3 * R, -2.1 * R * fl, 0.16 * R);
    oPoly('#ffe2b0', -1.7 * R * fl, -0.08 * R, -1.15 * R, -0.16 * R, -1.15 * R, 0.16 * R, -1.7 * R * fl, 0.08 * R);
    oPoly('#5d4a35', -1.2 * R, -0.62 * R, -0.7 * R, -0.24 * R, -1.2 * R, -0.24 * R);
    oPoly('#5d4a35', -1.2 * R, 0.62 * R, -0.7 * R, 0.24 * R, -1.2 * R, 0.24 * R);
    oOgive(-1.2 * R, 0.5 * R, 1.3 * R, 0.26 * R, '#b8a888');
    ctx.fillStyle = '#7d3b1e'; ctx.fillRect(-0.2 * R, -0.26 * R, 0.4 * R, 0.52 * R);
  },
  // Magma Spew: the shell is a cracked slag boulder, the gobs are molten teeth.
  magmashell(R) {
    oPoly('#3a2c26', -1.1 * R, -0.3 * R, -0.45 * R, -0.85 * R, 0.5 * R, -0.7 * R, 1.1 * R, 0, 0.55 * R, 0.8 * R, -0.6 * R, 0.65 * R);
    ctx.strokeStyle = '#ff6a3d'; ctx.lineWidth = Math.max(1, R * 0.14);
    ctx.beginPath();
    ctx.moveTo(-0.7 * R, -0.2 * R); ctx.lineTo(0.1 * R, 0.05 * R); ctx.lineTo(0.7 * R, -0.3 * R);
    ctx.moveTo(-0.2 * R, 0.6 * R); ctx.lineTo(0.05 * R, 0.02 * R);
    ctx.stroke();
  },
  magmagob(R) {
    oPoly('#ff6a3d', -0.95 * R, 0, -0.4 * R, -0.7 * R, 0.5 * R, -0.55 * R, 0.95 * R, 0.1 * R, 0.3 * R, 0.75 * R, -0.5 * R, 0.55 * R);
    oPoly('#ffd9a0', -0.4 * R, -0.2 * R, 0.25 * R, -0.25 * R, 0.4 * R, 0.2 * R, -0.2 * R, 0.3 * R);
  },
  // Phase Spear: a long coherent energy dart with after-images phasing behind it.
  phasespear(R) {
    const k = 0.6 + 0.4 * Math.sin(performance.now() / 70);
    ctx.globalAlpha = 0.22;
    oPoly('#8affde', -3.4 * R, -0.14 * R, -1.2 * R, -0.14 * R, -1.2 * R, 0.14 * R, -3.4 * R, 0.14 * R);
    ctx.globalAlpha = 0.45;
    oPoly('#8affde', -2.4 * R, -0.2 * R, -0.6 * R, -0.2 * R, -0.6 * R, 0.2 * R, -2.4 * R, 0.2 * R);
    ctx.globalAlpha = 1;
    oPoly('#37e0b0', -1.6 * R, -0.24 * R, 1.7 * R, 0, -1.6 * R, 0.24 * R);
    oPoly(`rgba(235,255,250,${k})`, -0.8 * R, -0.1 * R, 1.5 * R, 0, -0.8 * R, 0.1 * R);
  },
  // Seismic Slam: a blunt piledriver — all mass, no grace.
  quakehammer(R) {
    oTail(-1.5 * R, -0.8 * R, 0.6 * R, '#5d4a35');
    ctx.fillStyle = '#8a7458'; ctx.fillRect(-0.9 * R, -0.5 * R, 1.5 * R, R);
    ctx.fillStyle = '#c9b391'; ctx.fillRect(-0.9 * R, -0.5 * R, 1.5 * R, 0.3 * R);
    ctx.fillStyle = '#3b3227'; ctx.fillRect(0.6 * R, -0.66 * R, 0.55 * R, 1.32 * R);
    ctx.fillStyle = '#c98a4b'; ctx.fillRect(0.28 * R, -0.5 * R, 0.18 * R, R);
  },

  // ---- Horde ordnance ---------------------------------------------------------
  // Plasma Bolt: a green energy shard — nested diamonds with a pulsing core.
  plasma(R) {
    const k = 0.75 + 0.25 * Math.sin(performance.now() / 90);
    oPoly('rgba(125,255,106,0.35)', -1.5 * R, 0, 0, -0.85 * R, 1.5 * R, 0, 0, 0.85 * R);
    oPoly('#7dff6a', -1.05 * R, 0, 0, -0.55 * R, 1.05 * R, 0, 0, 0.55 * R);
    oPoly(`rgba(235,255,220,${k})`, -0.5 * R, 0, 0, -0.26 * R, 0.5 * R, 0, 0, 0.26 * R);
  },
  // Spore pod shell: a veined purple husk, and the spores it bursts into.
  podshell(R) {
    oPoly('#5c3a80', -1.2 * R, 0, -0.3 * R, -0.8 * R, 0.9 * R, -0.5 * R, 1.2 * R, 0, 0.9 * R, 0.5 * R, -0.3 * R, 0.8 * R);
    ctx.strokeStyle = '#b06bff'; ctx.lineWidth = Math.max(1, R * 0.12);
    ctx.beginPath();
    ctx.moveTo(-0.9 * R, 0); ctx.lineTo(0.9 * R, 0);
    ctx.moveTo(-0.3 * R, -0.7 * R); ctx.lineTo(-0.1 * R, 0.7 * R);
    ctx.stroke();
  },
  spore(R) {
    oPoly('#7a4fae', -0.9 * R, 0, 0, -0.7 * R, 0.9 * R, 0, 0, 0.7 * R);
    oPoly('#d9b8ff', -0.35 * R, 0, 0, -0.28 * R, 0.35 * R, 0, 0, 0.28 * R);
  },
  // Phase Lance: a long magenta needle with a phase-shift echo behind it.
  lance(R) {
    ctx.globalAlpha = 0.35;
    oPoly('#ff6bf0', -2.6 * R, -0.16 * R, -0.6 * R, -0.16 * R, -0.6 * R, 0.16 * R, -2.6 * R, 0.16 * R);
    ctx.globalAlpha = 1;
    oPoly('#ff6bf0', -1.8 * R, -0.2 * R, 1.6 * R, 0, -1.8 * R, 0.2 * R);
    oPoly('#ffe2fb', -0.9 * R, -0.09 * R, 1.35 * R, 0, -0.9 * R, 0.09 * R);
  },
};

// Sub-munitions and the airstrike stick are a DIFFERENT object from the round
// that was fired, so they get their own key. game-core gives every child a
// non-zero `delay` (parent path length), which is the only signal needed.
function ordnanceKind(A, pr) {
  if (pr.beacon) return 'beacon';
  const w = A.m.weapon;
  if (w === 'airstrike') return 'bomb';
  if (w === 'cluster')   return pr.delay > 0 ? 'bomblet'  : 'cluster';
  if (w === 'napalm')    return pr.delay > 0 ? 'firebomb' : 'napalm';
  // The WARLORD's arsenal is all its own — nothing borrowed from the players.
  if (w === 'b_gatling')   return 'bossslug';
  if (w === 'b_hellstorm') return 'bossmissile';
  if (w === 'b_magma')     return pr.delay > 0 ? 'magmagob' : 'magmashell';
  if (w === 'b_spear')     return 'phasespear';
  if (w === 'b_quake')     return 'quakehammer';
  // Horde kit gets its own silhouettes so alien fire reads on-theme.
  if (w === 'a_plasma')  return 'plasma';
  if (w === 'a_pods')    return pr.delay > 0 ? 'spore' : 'podshell';
  if (w === 'a_lance')   return 'lance';
  if (w === 'driver' || w === 'wedge' || w === 'putter') return 'golfball';   // every club strikes the same ball
  return ORD[w] ? w : 'cannon';          // cannon is the sensible default round
}
// R0 above took the full 50% cut for every fat payload round (mortar, nuke,
// buster, the airstrike stick...). The entries below re-inflate ONLY what must
// stay readable at the smaller base: fragments that would go sub-pixel
// (bomblet/spore/firebomb/magmagob), thin streaks whose identity is their
// length (railgun/minigun/lance/plasma/bossslug), the strike beacon you have
// to be able to track, and the golf ball — which nets out UNCHANGED (x2 on the
// halved base) because in golf the ball IS the game.
const ORD_SCALE = { nuke: 1.30, mortar: 1.12, buster: 1.10, bomb: 0.92, firebomb: 1.2, bomblet: 1.0,
                    spore: 1.0, podshell: 1.05,
                    golfball: 2.0, minigun: 1.6, railgun: 1.4, beacon: 1.3, plasma: 1.2, lance: 1.3,
                    bossslug: 1.2, bossmissile: 1.15, magmashell: 1.05, magmagob: 1.1, phasespear: 1.25, quakehammer: 1.35 };
const ORD_SPIN  = { bomblet: 0.16, firebomb: 0.10, wall: 0.07,
                    spore: 0.12,
                    magmagob: 0.15 };   // radians per path point
const ORD_TRAIL = {
  golfball: 'rgba(244,246,242,.5)', driver: 'rgba(244,246,242,.5)', wedge: 'rgba(244,246,242,.5)', putter: 'rgba(244,246,242,.5)',
  minigun: 'rgba(255,217,160,.55)',
  cannon: 'rgba(255,220,150,.5)', mortar: 'rgba(255,190,110,.5)', volley: 'rgba(180,170,255,.55)',
  railgun: 'rgba(60,232,143,.75)', cluster: 'rgba(255,210,63,.45)', napalm: 'rgba(255,120,70,.55)',
  gas: 'rgba(157,222,75,.45)', airstrike: 'rgba(84,200,255,.5)', buster: 'rgba(201,138,75,.5)',
  wall: 'rgba(160,120,70,.45)', teleport: 'rgba(200,107,255,.55)', nuke: 'rgba(182,255,90,.5)',
  a_plasma: 'rgba(125,255,106,.65)', a_pods: 'rgba(176,107,255,.5)', a_lance: 'rgba(255,107,240,.7)',
  b_gatling: 'rgba(255,184,77,.75)', b_hellstorm: 'rgba(255,157,61,.6)', b_magma: 'rgba(255,106,61,.6)',
  b_spear: 'rgba(138,255,222,.85)', b_quake: 'rgba(201,138,75,.55)',
};

// Heading straight off the server's path — the client never decides anything.
// Screen space is a positive-scale affine map of world space (wx2s/wy2s), so the
// world angle IS the screen angle.
function projAngle(pr) {
  const path = pr.path;
  if (!path || path.length < 2) return 0;
  let i = Math.floor(pr.pos);
  if (i > path.length - 2) i = path.length - 2;
  if (i < 0) i = 0;
  let dx = path[i + 1][0] - path[i][0], dy = path[i + 1][1] - path[i][1];
  if (dx === 0 && dy === 0) {                       // degenerate step — widen the window
    const j = Math.max(0, i - 1);
    dx = path[i + 1][0] - path[j][0]; dy = path[i + 1][1] - path[j][1];
  }
  return (dx === 0 && dy === 0) ? 0 : Math.atan2(dy, dx);
}

function drawProjectiles() {
  const A = S.anim; if (!A) return;
  const wid = A.m.weapon || 'cannon';
  const trail = ORD_TRAIL[wid] || 'rgba(255,220,150,.5)';
  // Fixed screen size (the camera spans a 12x zoom range — a world-scaled round
  // would vanish when zoomed out). Same clamping idea as tankScreen's radius.
  // HALVED 2026-07-29 (Jordan: 'payloads are too big... at least 50% smaller'):
  // at the fit-all battle frame the tank draws ~14px wide, and a 9px-R mortar
  // read nearly tank-sized in flight.
  const R0 = 4.5;                                                // shells: one size at every zoom
  for (const pr of A.projectiles) {
    if (A.elapsed - pr.delay < pr.from) continue;
    if (pr.done && pr.exploded) continue;
    const p = projPos(pr); if (!p) continue;
    pr.trail.push([p.x, p.y]); if (pr.trail.length > 10) pr.trail.shift();
    ctx.strokeStyle = trail; ctx.lineWidth = 2;
    ctx.beginPath();
    pr.trail.forEach((pt, idx) => { const x = wx2s(pt[0]), y = wy2s(pt[1]); idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    const kind = ordnanceKind(A, pr);
    ctx.save();
    ctx.translate(wx2s(p.x), wy2s(p.y));
    ctx.rotate(projAngle(pr) + (ORD_SPIN[kind] || 0) * pr.pos);
    ORD[kind](R0 * (ORD_SCALE[kind] || 1), pr.pos);
    ctx.restore();
  }
}
// A falling bomb: tapered body + boxed tail fins, canted along its own velocity.
// Polygons and one quadratic — no arcs.
function drawBomb(sx, sy, trail) {
  const u = 3.8;                                                 // bombs: one size at every zoom
  const a = trail.length >= 2
    ? Math.atan2(trail[trail.length - 1][1] - trail[trail.length - 2][1],
                 trail[trail.length - 1][0] - trail[trail.length - 2][0])
    : Math.PI / 2;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(a - Math.PI / 2);                    // local +y = direction of travel
  ctx.fillStyle = '#596374';                      // fins
  ctx.beginPath();
  ctx.moveTo(-u * 0.42, -u * 0.70); ctx.lineTo(-u * 0.92, -u * 1.55);
  ctx.lineTo(u * 0.92, -u * 1.55); ctx.lineTo(u * 0.42, -u * 0.70);
  ctx.closePath(); ctx.fill();
  const g = ctx.createLinearGradient(-u * 0.5, 0, u * 0.5, 0);
  g.addColorStop(0, '#20262e'); g.addColorStop(0.5, '#454e5a'); g.addColorStop(1, '#20262e');
  ctx.fillStyle = g;                              // body
  ctx.beginPath();
  ctx.moveTo(0, u * 1.5);
  ctx.quadraticCurveTo(u * 0.52, u * 0.20, u * 0.42, -u * 0.85);
  ctx.lineTo(-u * 0.42, -u * 0.85);
  ctx.quadraticCurveTo(-u * 0.52, u * 0.20, 0, u * 1.5);
  ctx.closePath(); ctx.fill();
  ctx.restore();
}

function projPos(pr) {
  const path = pr.path; if (!path.length) return null;
  const i = Math.floor(pr.pos), f = pr.pos - i;
  if (i >= path.length - 1) return { x: path[path.length - 1][0], y: path[path.length - 1][1] };
  return { x: path[i][0] * (1 - f) + path[i + 1][0] * f, y: path[i][1] * (1 - f) + path[i + 1][1] * f };
}

// Seismic Slam aftermath: columns of dust and shattered rock heaving out of
// the ground, then sagging back. Rectangles and polygons only — house rule.
function drawQuakes() {
  for (const q of S.quakes) {
    const k = q.age / q.life;                       // 0 → 1 over the effect
    const up = Math.sin(Math.min(1, k * 1.6) * Math.PI);  // rise fast, settle slow
    for (let c = -3; c <= 3; c++) {
      const wx = q.x + c * q.r * 0.28;
      const sx = wx2s(wx);
      const gy = wy2s(surfaceAt(wx));   // each column roots in ITS OWN ground
      const jag = 0.7 + ((Math.abs(c * 2654435761) % 97) / 97) * 0.6;   // stable per column
      const h = Math.max(0, up * q.r * 0.5 * jag * (1 - Math.abs(c) * 0.18)) * cam.zoom;
      const w = Math.max(2, q.r * 0.11 * cam.zoom);
      ctx.globalAlpha = (1 - k) * 0.85;
      ctx.fillStyle = c % 2 ? '#6b543a' : '#87683f';
      ctx.fillRect(sx - w / 2, gy - h, w, h);
      ctx.fillStyle = '#c9b391';
      ctx.fillRect(sx - w / 2, gy - h, w, Math.max(1.5, h * 0.12));
    }
    ctx.globalAlpha = 1;
  }
}

function drawRings() {
  for (const rg of S.rings) {
    const a = 1 - rg.age / rg.life;
    const r = rg.r + (rg.rMax - rg.r) * (rg.age / rg.life);
    ctx.globalAlpha = Math.max(0, a * 0.7);
    ctx.strokeStyle = rg.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(wx2s(rg.x), wy2s(rg.y), Math.max(2, r * cam.zoom), 0, Math.PI * 2); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
// Two passes, so fire can NEVER hide a tank:
//   back  — soft discs (fire glow, smoke, dust) draw behind the tanks.
//   front — 'rect' soil chips and 'spark' embers only; both are capped to a few
//           pixels, so they read as detail on top of the tank, not a blob over it.
// The shape alone decides the layer — no per-particle flag to forget at a spawn site.
function drawParticles(back) {
  const wantDisc = !!back;
  for (const p of S.particles) {
    const isDisc = p.shape !== 'rect' && p.shape !== 'spark';
    if (isDisc !== wantDisc) continue;
    const a = 1 - p.age / p.life;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = p.color;
    if (p.shape === 'rect') {
      // square soil chunks — crisp pixel-art debris
      const s = Math.max(2, p.r * cam.zoom * 6 * (0.55 + a * 0.45));
      ctx.fillRect(Math.round(wx2s(p.x) - s / 2), Math.round(wy2s(p.y) - s / 2), Math.round(s), Math.round(s));
    } else if (p.shape === 'spark') {
      // Embers: 1..3px motes with a short motion streak. Never a disc.
      const s = Math.max(1, Math.min(3, p.r * cam.zoom * 6));
      const x = Math.round(wx2s(p.x)), y = Math.round(wy2s(p.y));
      const tail = Math.min(8, Math.hypot(p.vx, p.vy) * cam.zoom * 0.045);
      ctx.fillRect(x, y, Math.round(s), Math.round(s + tail));
    } else {
      ctx.beginPath(); ctx.arc(wx2s(p.x), wy2s(p.y), Math.max(1, p.r * cam.zoom * (0.6 + a) * 6), 0, Math.PI * 2); ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
}
// ---------------------------------------------------------------------------
// KILLCAM presentation. Drawn in SCREEN space after ctx.restore(), so the bars
// and label never wobble with S.shake. Every shape is a rect or a gradient
// inside a rect — the same trick drawMuzzleFlashes uses for its bore bloom —
// so there is not one ctx.arc in here and nothing reads as a round blob.
// ---------------------------------------------------------------------------
// 'saturation' is a non-separable blend mode; unsupported browsers silently fall
// back to 'source-over', which would paint solid grey over the battlefield. Probe
// once and skip the desaturation entirely where it isn't real.
const HAS_SAT_BLEND = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d');
    c.globalCompositeOperation = 'saturation';
    return c.globalCompositeOperation === 'saturation';
  } catch { return false; }
})();

function drawKillcam(w, h) {
  const K = S.killcam; if (!K || K.mix <= 0.001) return;
  drawKillcamLook(K, w, h, {
    left: 'KILLCAM',
    right: `${(S.names[K.seat] || 'TANK').toUpperCase()} ELIMINATED`,
    bottom: `SLOW MOTION \u00d7${killcamScale().toFixed(2)}`,
  });
}

// The killcam's LOOK on its own, so a World Boss fight's final-blow replay
// (spec 6.9) wears exactly the turn-based killcam without being one: the
// replay runs on the fight's own clock and camera, never on S.killcam or
// S.anim. K = {mix, x, y, and seat or accent}: how far in the look is (0 to
// 1), the world point the vignette centres on, and the bars' inner edge
// colour (accent, or the seat's colour). labels = {left, right, bottom}: the
// top bar's two words and the bottom bar's line (none when bottom is absent).
function drawKillcamLook(K, w, h, labels) {
  if (!K || K.mix <= 0.001) return;
  const k = K.mix;
  const L = labels || {};

  // 1. Drain the colour out of the battlefield.
  if (HAS_SAT_BLEND) {
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.globalAlpha = 0.55 * k;
    ctx.fillStyle = 'hsl(0,0%,50%)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // 2. Vignette centred on the impact — gradient inside a rect, so it has no rim.
  const vx = wx2s(K.x), vy = wy2s(K.y);
  const vg = ctx.createRadialGradient(vx, vy, Math.min(w, h) * 0.16, vx, vy, Math.max(w, h) * 0.80);
  vg.addColorStop(0, 'rgba(4,6,14,0)');
  vg.addColorStop(0.55, `rgba(4,6,14,${(0.30 * k).toFixed(3)})`);
  vg.addColorStop(1, `rgba(2,3,9,${(0.72 * k).toFixed(3)})`);
  ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);

  // 3. Letterbox bars, seat-coloured on the inner edge.
  const barH = Math.round(Math.max(20, Math.min(70, h * 0.105)) * k);
  if (barH < 2) return;
  ctx.fillStyle = '#05070f';
  ctx.fillRect(0, 0, w, barH);
  ctx.fillRect(0, h - barH, w, barH);
  const accent = K.accent || seatColor(K.seat);
  ctx.globalAlpha = 0.85 * k; ctx.fillStyle = accent;
  ctx.fillRect(0, barH - 2, w, 2);
  ctx.fillRect(0, h - barH, w, 2);
  ctx.globalAlpha = 1;
  if (barH < 14) return;                       // too thin to letter — bars alone

  // 4. Label: blinking diamond + KILLCAM left, the casualty right.
  const fs = Math.max(11, Math.min(22, barH * 0.46));
  const cy = barH / 2;
  const blink = 0.55 + 0.45 * Math.sin(performance.now() / 130);
  ctx.save();
  ctx.globalAlpha = Math.min(1, k * 1.4);
  ctx.textBaseline = 'middle';
  const d = fs * 0.34, dx = 16 + d;
  ctx.fillStyle = `rgba(255,64,64,${blink.toFixed(3)})`;
  ctx.beginPath();
  ctx.moveTo(dx, cy - d); ctx.lineTo(dx + d, cy); ctx.lineTo(dx, cy + d); ctx.lineTo(dx - d, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = `900 ${Math.round(fs)}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.letterSpacing = '0.22em';                // no-op on browsers without it
  ctx.fillText(L.left || '', dx + d + 10, cy + 1);
  ctx.letterSpacing = '0px';
  ctx.textAlign = 'right';
  ctx.fillStyle = accent;
  ctx.font = `800 ${Math.round(fs * 0.8)}px system-ui, sans-serif`;
  ctx.fillText(L.right || '', w - 16, cy + 1);
  if (L.bottom) {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,.72)';
    ctx.font = `800 ${Math.round(fs * 0.72)}px system-ui, sans-serif`;
    ctx.fillText(L.bottom, 16, h - barH / 2 + 1);
  }
  ctx.restore();
  ctx.textAlign = 'left';
}

function drawFloaters() {
  for (const f of S.floaters) {
    const a = 1 - f.age / f.life;
    ctx.globalAlpha = Math.max(0, a);
    ctx.fillStyle = f.color; ctx.font = '900 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(f.text, wx2s(f.x), wy2s(f.y));
  }
  ctx.globalAlpha = 1; ctx.textAlign = 'left';
}

// ---------------------------------------------------------------------------
// THE WORLD BOSS HOST BRIDGE (spec 6.1; Plan C, task C11)
// ---------------------------------------------------------------------------
// A World Boss fight is its own world of ES modules under public/wb/, and it
// never reads or writes S: the turn-based camera, killcam and frame loop all
// run on S, so a fight that wrote it would leave a different match behind for
// the player who goes back to the one they held. What the two share is CODE,
// lent through one frozen object, window.WB_HOST: the locked drawTank,
// detonate's effects, addFlash, the killcam's look, the synth audio and the
// dock. Each lending function borrows the parts of S, cam and view it needs for
// the length of one call and puts every one of them back in a finally, so the
// fight never sees S and a held match never sees the fight.

// The fight's world, 49,800 x 5,520 (WB_W and WB_H in public/wb/wb-const.js:
// app.js is a classic script and cannot import the module, so the two numbers
// are written here). A fresh object each time, so nothing can edit a shared one.
const wbWorld = () => ({ w: 49800, h: 5520 });
// The seat the bridge draws in: 8, past every real seat, as bay.js tankURL
// borrows it for the menu picture.
const WB_SEAT = 8;
const WB_SEAT_ARRAYS = ['tanks', 'skins', 'facing', 'aim', 'hp', 'recoil', 'lean'];
// Each seat array's length and seat 8's entry as they stand, to put back.
function wbKeepSeat() { return WB_SEAT_ARRAYS.map((k) => [k, S[k].length, S[k][WB_SEAT]]); }
function wbReturnSeat(kept) {
  for (const [k, n, v] of kept) { const a = S[k]; if (n > WB_SEAT) a[WB_SEAT] = v; a.length = n; }
}
function wbFillSeat(t) {
  S.tanks[WB_SEAT] = { x: t.x, y: t.y };
  S.skins[WB_SEAT] = t.skin;
  S.facing[WB_SEAT] = t.facing === -1 ? -1 : 1;
  S.aim[WB_SEAT] = { angle: Number.isFinite(t.aimDeg) ? t.aimDeg : 45, power: 60 };
  S.hp[WB_SEAT] = Number.isFinite(t.hp) ? t.hp : 150;
  S.recoil[WB_SEAT] = t.recoil || 0;
  S.lean[WB_SEAT] = t.lean || 0;
}
// The fight's camera, field by field (it may carry more than cam has).
function wbSetCam(c) { cam.zoom = c.zoom; cam.cx = c.cx; cam.cy = c.cy; }

// The locked tank painted into a sprite, dst2d (the fight caches one per
// look): ground contact at 50% across and 80% down, on level ground, with no
// recoil and no lean; r is drawTank's r (TANK_R x zoom) in dst2d's pixels.
// drawTank draws only on the main canvas, so it draws there, in the top-left
// corner one device pixel to one sprite pixel and clipped to the sprite's
// size, and is copied out; the corner is cleared again. The fight calls it at
// the start of a frame, before it draws, so the corner it used is painted over.
function paintTank(dst2d, spec) {
  const o = spec || {};
  const W = dst2d.canvas.width, H = dst2d.canvas.height;
  const kept = wbKeepSeat();
  const keep = { cam: { ...cam }, view: { ...view }, terrain: S.terrain };
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    view.cssW = W; view.cssH = H;
    S.terrain = null;                     // no terrain: surfaceAt answers a level floor
    const floorY = WH() * 0.72;
    cam.zoom = o.r / TANK_R; cam.cx = 0;
    cam.cy = floorY - (0.80 * H - H / 2) / cam.zoom;
    wbFillSeat({ x: 0, y: floorY, skin: o.skin, facing: o.facing, aimDeg: o.aimDeg, hp: o.hp, recoil: 0, lean: 0 });
    drawTank(WB_SEAT);
    dst2d.save();
    dst2d.setTransform(1, 0, 0, 1, 0, 0);
    dst2d.clearRect(0, 0, W, H);
    dst2d.drawImage(canvas, 0, 0, W, H, 0, 0, W, H);
    dst2d.restore();
    ctx.clearRect(0, 0, W, H);
  } finally {
    ctx.restore();
    wbReturnSeat(kept);
    Object.assign(cam, keep.cam); Object.assign(view, keep.view);
    S.terrain = keep.terrain;
  }
}

// Your own tank, live, on the main canvas at the fight's camera: tilted on the
// fight's terrain (drawTank's tankTilt reads the ground under it), with its
// own recoil and drive lean.
function drawTankLive(t, camW, terrain) {
  const kept = wbKeepSeat();
  const keep = { cam: { ...cam }, terrain: S.terrain, world: S.world };
  try {
    S.terrain = terrain; S.world = wbWorld(); wbSetCam(camW);
    wbFillSeat(t || {});
    drawTank(WB_SEAT);
  } finally {
    wbReturnSeat(kept);
    Object.assign(cam, keep.cam);
    S.terrain = keep.terrain; S.world = keep.world;
  }
}

// One blast through the real detonate(), over the fight's terrain: your own
// in full; another player's quiet (particles and rings only, its boom at
// `vol`). The oldest particles above `cap` (the Arena detail level's) go, so a
// storm of blasts never outgrows the phone. detonate() never raises the
// turn-based mushroom cloud or warp for a fight: those stay as they were.
function wbBlast(det, opts) {
  const o = opts || {};
  const keep = { terrain: S.terrain, world: S.world, anim: S.anim, terrainAnim: S.terrainAnim, mush: S.mush, warp: S.warp };
  try {
    S.terrain = o.terrain || null; S.world = wbWorld(); S.anim = null; S.terrainAnim = null;
    blastOpts = { quiet: !o.own, vol: o.vol };
    detonate(det);
  } finally {
    blastOpts = null;
    S.terrain = keep.terrain; S.world = keep.world; S.anim = keep.anim; S.terrainAnim = keep.terrainAnim;
    S.mush = keep.mush; S.warp = keep.warp;
  }
  if (o.cap >= 0 && S.particles.length > o.cap) S.particles.splice(0, S.particles.length - o.cap);
}
// The blasts' rings and particles at the fight's camera, in the two passes
// draw() uses: back (soft discs, behind the tanks) and front (rings, then soil
// chips and sparks, over them).
function wbFxDraw(camW, back) {
  const keep = { ...cam };
  try {
    wbSetCam(camW);
    if (back) drawParticles(true);
    else { drawRings(); drawParticles(false); }
  } finally { Object.assign(cam, keep); }
}
// Fire and gas left by players' shells, in today's drawHazards look.
function wbHazards(list, camW, terrain) {
  const keep = { cam: { ...cam }, hazards: S.hazards, terrain: S.terrain, world: S.world };
  try {
    S.hazards = Array.isArray(list) ? list : []; S.terrain = terrain; S.world = wbWorld(); wbSetCam(camW);
    drawHazards();
  } finally {
    Object.assign(cam, keep.cam);
    S.hazards = keep.hazards; S.terrain = keep.terrain; S.world = keep.world;
  }
}
function wbFxClear() {
  S.particles = []; S.rings = []; S.quakes = []; S.floaters = [];
  S.flash = 0; S.shake = 0;
}
// The killcam's look under the fight's camera: K.cam = {zoom, cx, cy} is the
// camera the vignette's world point is seen through.
function wbKillcamLook(K, w, h, labels) {
  const keep = { ...cam };
  try {
    if (K && K.cam) wbSetCam(K.cam);
    drawKillcamLook(K, w, h, labels);
  } finally { Object.assign(cam, keep); }
}

// app.js's own ?v= stamp, read from its script tag while it runs (bay.js's
// ASSET_V pattern): the fight loads its art scripts under the same stamp, the
// URLs sw.js precaches. '' when the tag has none.
const APP_V = (() => {
  const m = /[?&]v=(\d+)/.exec((document.currentScript && document.currentScript.src) || '');
  return m ? '?v=' + m[1] : '';
})();

// The fight's three weapons beside the Cannon: the first three distinct picks
// of the player's loadout the fight can use (no Earthworks, no Teleport, which
// a fight has no use for), filled from the default loadout in order.
function wbRack() {
  let picks = [];
  try { const p = JSON.parse(localStorage.getItem('cc_loadout') || 'null'); if (Array.isArray(p)) picks = p; } catch {}
  const out = [];
  for (const id of [...picks, ...ARM_DEFAULT]) {
    if (out.length === 3) break;
    if (ARM_POOL.includes(id) && id !== 'wall' && id !== 'teleport' && !out.includes(id)) out.push(id);
  }
  return out;
}

// The display's refresh interval R, in ms, which Arena detail's Auto judges a
// fight's frame rate against (spec 6.10). Measured once a launch, from 2 s of
// requestAnimationFrame intervals while home is the screen (a fight's own
// frames are no measure of the display); 60 Hz's 16.7 until then.
// refreshFrom is a twin of public/wb/wb-detail.js's (this classic script
// cannot import that module): test/wb_detail_unit.mjs pins that copy and
// wb_ui's c11 pins this one to the same answers, so change both together.
function refreshFrom(intervalsMs) {
  const s = (Array.isArray(intervalsMs) ? intervalsMs : []).filter((v) => Number.isFinite(v) && v > 0 && v <= 50).sort((a, b) => a - b);
  if (!s.length) return 16.7;
  const q = (s.length - 1) * 0.5, lo = Math.floor(q), hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (q - lo) * (s[hi] - s[lo]);
}
let WB_R = 16.7, wbRefreshDone = false, wbRefreshOn = false;
function measureRefresh() {
  if (wbRefreshDone || wbRefreshOn) return;
  wbRefreshOn = true;
  const gaps = [];
  let last = null, span = 0;
  const tick = (ts) => {
    const v = window.Bay && typeof window.Bay.where === 'function' ? window.Bay.where() : null;
    if (document.hidden || !v || v.scr !== 'home') { gaps.length = 0; last = null; span = 0; }
    else {
      const gap = last === null ? 0 : ts - last;
      // A gap over 250 ms is a pause (a hidden tab, an alert), not a frame:
      // the 2 s start again from here.
      if (gap > 250) { gaps.length = 0; span = 0; }
      else if (gap > 0) { gaps.push(gap); span += gap; }
      last = ts;
      if (span >= 2000) { WB_R = refreshFrom(gaps); wbRefreshDone = true; wbRefreshOn = false; return; }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// The dock, for a fight: the same FIRE button, aim drums and weapon strip a
// match uses, seeded with the fight's Cannon and rack. A held match gets its
// own back from its snapshot on 'restore' (applySnapshot rebuilds all three).
const wbDock = {
  enter({ facing, weapons, ammo } = {}) {
    S.you = 0;
    S.facing[0] = facing === -1 ? -1 : 1;
    S.aim[0] = { angle: 45, power: 60 };
    // the fight's aim range is game-core's own (a held golf match may have
    // narrowed it), and its drive buttons answer at once (task C13)
    S.aimMin = -60; S.aimMax = 240;
    $('moveLeft').disabled = false; $('moveRight').disabled = false;
    S.selected = 'cannon';
    S.weapons = Array.isArray(weapons) ? weapons.slice() : [];
    S.weaponById = Object.fromEntries(S.weapons.map((w) => [w.id, w]));
    S.loadout = null;                          // every weapon the fight lists gets its chip
    S.ammo = { ...(ammo || {}), cannon: 99 };
    buildWeaponStrip();
    updateAimUI();
  },
  ammo(map) { S.ammo = { ...(map || {}), cannon: 99 }; buildWeaponStrip(); },
  // the weapon in hand, chosen by the fight (a special used up leaves the Cannon)
  select(id) { if (S.weaponById[id]) { S.selected = id; buildWeaponStrip(); } },
  aim() { return myAim(); },
  // frac is the reload's progress, for the ring task C14 adds around FIRE.
  fire({ label, disabled } = {}) {
    $('fireBtn').disabled = !!disabled;
    const b = document.querySelector('#fireBtn .fb-label');
    if (b) b.textContent = label || 'FIRE';
  },
  leave() {
    wbDock.fire({ disabled: true });
    $('weaponStrip').innerHTML = '';
  },
};

// Into and out of the fight's screen. In: the game screen with the fight's
// scope (.wbf) on it, and nothing of the turn-based match left to step or
// draw. Out: the full canvas resolution back, then the match the player held
// (its resume, on the open socket, brings it back through 'restore'), or home.
// The reason (`why`) is for the caller's own notice; leaving is the same.
// The fight's Leave question borrows the match's #confirmLeave with its own
// words (wbScreen.askLeave, task C13): Stay or a tap outside closes it and
// sends nothing; Leave runs the fight's own leave. The match's words go back
// the moment it closes, so a held match's confirm is never the fight's.
let wbAsk = null;
const wbScreen = {
  askLeave({ title, line, yes, no } = {}, onYes) {
    const box = $('confirmLeave');
    const t = box.querySelector('.result'), p = box.querySelector('p'), y = $('leaveYesBtn'), n = $('stayBtn');
    if (!wbAsk) wbAsk = { keep: [t.textContent, p.textContent, y.textContent, n.textContent] };
    wbAsk.onYes = onYes;
    t.textContent = title || ''; p.textContent = line || ''; y.textContent = yes || ''; n.textContent = no || '';
    box.classList.remove('hidden');
  },
  closeAsk() {
    if (!wbAsk) return;
    const box = $('confirmLeave');
    const [t, p, y, n] = wbAsk.keep;
    box.querySelector('.result').textContent = t; box.querySelector('p').textContent = p;
    $('leaveYesBtn').textContent = y; $('stayBtn').textContent = n;
    box.classList.add('hidden');
    wbAsk = null;
  },
  enterFight() {
    wbJoinEnd();                           // the fight is open: the timer's Loading is over (task C17)
    // Nothing of the match it was joined from is left over it (task C18): the
    // banner, the game-over overlay, and the match's own Leave confirm, whose
    // Leave would end the held match.
    wbBannerHide(true);
    $('overlay').classList.add('hidden');
    if (!wbAsk) $('confirmLeave').classList.add('hidden');
    showScreen('game');
    $('game').classList.add('wbf');
    S.playing = false; S.anim = null; S.terrain = null;
    clearKillcam();
    wbFxClear();
  },
  leaveFight(why) {
    wbScreen.closeAsk();
    $('game').classList.remove('wbf');
    setDprCap(3);
    const r = loadResume();
    if (r && r.code && r.token && S.ws && S.ws.readyState === 1) sendMsg({ type: 'resume', code: r.code, token: r.token });
    else showScreen('home');               // the bay's home (showScreen hands it to Bay.show)
  },
};

window.WB_HOST = Object.freeze({
  api: 1, assetV: APP_V, canvas, ctx, view, KC,
  motionOk: () => MOTION_OK,
  paintTank, drawTankLive,
  fx: Object.freeze({ blast: wbBlast, step: stepBlastFx, draw: wbFxDraw, hazards: wbHazards, shake: () => S.shake, clear: wbFxClear }),
  flash: addFlash,
  audio: Object.freeze({ boom: (r, vol) => Audio.boom(r, vol), killcam: () => Audio.killcam(), fire: () => Audio.fire() }),
  killcamLook: wbKillcamLook,
  toast: showToast, send: sendMsg, setDprCap, refreshMs: () => WB_R,
  rack: wbRack, skin: mySkin,
  dock: Object.freeze(wbDock),
  screen: Object.freeze(wbScreen),
  // A socket that went quiet under a suspended app (task C13): stop believing
  // it and open a new one at once, as resyncOnReturn's watchdog does; its
  // onopen sends the fight's resume. The old socket's handlers are taken off
  // first, so its late close neither marks the new one down nor schedules a
  // second reconnect.
  reconnect() {
    const old = S.ws;
    if (old) { old.onclose = null; old.onmessage = null; old.onerror = null; try { old.close(); } catch { /* already dying */ } }
    S.ws = null;
    connect();
  },
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
// What boot is about to do with this launch, published for the cold-start
// intro (intro.js), which must stay out of the way of a launch that is going
// somewhere: such a launch gets the quick doors, never the full intro. Set
// from the SAME expression boot routes on below, so the two can never
// disagree: 'resume' for a held seat, 'room' or 'squad' for a link boot is
// acting on, 'wb' for a World Boss alert's link (task C18), null for a launch
// that lands on home. A room or squad link without a saved name is only
// prefilled, so it is null too; a World Boss link needs no name (boot()).
let BOOT_CLAIM = null;
// THE LAST VIEW, FOR A QUICK REOPEN (owner, 2026-10-07: "the doors open fast
// but when the doors open they open into whatever the player was viewing
// last"). cc_last_view keeps when the app was last in use and what the bay
// was showing: the screen, the screens Back returns through and the armed
// mode (Bay.where()). A match is not kept here: cc_resume already holds it,
// and boot's resume takes the player back to it. REOPEN is that view when the
// app was last in use under REOPEN_MS ago, read ONCE at boot beside BOOT_CLAIM
// and for the same readers: intro.js opens its quick doors instead of playing
// the full intro, and bay.js puts the screen back under them. A record from
// the future (a clock set back) is not recent, or it would stay recent until
// the clock caught up with it.
// THE RECORD IS KEPT CURRENT, NOT ONLY WRITTEN ON THE WAY OUT (round 2
// review). A swipe from the iOS app switcher can kill the app without a
// pagehide and without the page being hidden first, so a record written only
// when the page was put away was missing (the full intro played) or older
// than the screen the player left (the doors opened onto that one). So the
// view is written the moment it changes: every bay screen, every step Back
// and every mode armed (bay.js render()), and every switch between the bay
// and a match, a match's start and its end included. Its time is kept by a
// beat every LAST_USE_MS while the page is on screen, so it is never more
// than that behind the last use; the beat writes nothing while the page is
// hidden, because a page nobody can see is not in use. Putting the page away
// and bringing it back still write it at once. A redraw of the same view
// writes nothing: bay.js redraws a screen on every social and squad push, and
// that would be a write per push.
const LAST_VIEW_KEY = 'cc_last_view', REOPEN_MS = 10 * 60 * 1000, LAST_USE_MS = 15 * 1000;
let REOPEN = null;
let lastViewKept = '';                 // the view last written here, less its time
function noteLastView(always) {
  const v = window.Bay && typeof window.Bay.where === 'function' ? window.Bay.where() : null;
  const view = { scr: v ? v.scr : 'home', path: v ? v.path : [], mode: ccMode };
  const key = JSON.stringify(view);
  if (always !== true && key === lastViewKept) return;
  try { localStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ t: Date.now(), ...view })); lastViewKept = key; } catch {}
}
function lastView() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(LAST_VIEW_KEY) || 'null'); } catch { return null; }
  const age = v && typeof v.t === 'number' ? Date.now() - v.t : NaN;
  return age >= 0 && age < REOPEN_MS ? v : null;
}
window.addEventListener('pagehide', () => noteLastView(true));
document.addEventListener('visibilitychange', () => noteLastView(true));
setInterval(() => { if (!document.hidden) noteLastView(true); }, LAST_USE_MS);
function boot() {
  // Capture this BEFORE seeding — the deep-link auto-join must still require a
  // name the player actually owns, not one we just handed them a millisecond ago.
  const hadName = !!savedName();
  if (hadName) $('nameInput').value = savedName();
  else { setOwnName(rollCallsign(null)); nameFresh = true; }
  // A DEVICE FROM BEFORE BUILD 8 kept its name in pt_name alone. A rolled pair
  // there is its own default, so it is remembered as such and a sign-out comes
  // back to it; anything else there was an account's chosen name, which is not
  // the device's to keep, and a sign-out gives that device its one default.
  if (hadName && !ownName() && rolledPair(savedName())) { try { localStorage.setItem(OWN_NAME_KEY, savedName()); } catch {} }
  $('muteBtn').innerHTML = Audio.muted ? UI_IC.speakerOff : UI_IC.speakerOn;
  // A MATCH THAT ENDED WHILE THE PLAYER WAS AWAY, found by a resume refused
  // mid-match just before this page was reloaded ('resumeError' above). Read
  // once and removed, so a later reload in this tab says nothing.
  try {
    if (sessionStorage.getItem(MATCH_GONE_KEY)) { sessionStorage.removeItem(MATCH_GONE_KEY); matchGone(); }
  } catch { /* no session storage: carryMatchGone could not have set it */ }
  buildSkinRow();
  // ONE PARSER, and the legacy field is prefilled for a ROOM link only: that
  // field is #codeInput, it feeds $('joinBtn').onclick, and a squad code put
  // there would be handed to the ENGINE's join path, which knows nothing about
  // squads and would answer "No game with that code."
  const link = deepLink(location.href);
  if (link && link.kind === 'room') $('codeInput').value = link.code;
  resize();
  snapCamera();
  connect();
  // Cloud restore runs beside the socket, never ahead of it: an existing
  // session merges its profile row into PROF and pushes the result; a fresh
  // visitor does nothing (lazy sign-in — see cloudWorthIt).
  cloudBoot();
  requestAnimationFrame(frame);
  measureRefresh();          // the display's refresh, measured at home once a launch (WB_HOST.refreshMs)
  // FOUR CLAIMANTS ON BOOT, ONE WINNER, AND THE RULE IS WRITTEN DOWN.
  // deepLink() has already chosen between ?room=, ?squad= and ?wb=; a held
  // seat beats them all. One principle decides all four -- THE MOST
  // PERISHABLE CLAIM WINS:
  //   1. cc_resume: a seat a server is holding RIGHT NOW, for RESUME_GRACE_MS
  //      (120 s; ASYNC_GRACE_MS, 24 h, for an async duel; SOLO_HOLD_MS, 24 h,
  //      for a match with no other human). Miss it and the player forfeits a
  //      match in progress.
  //   2. ?room=: a room is joinable only while its state is `waiting`, and the
  //      lobby is filling as the link is being read.
  //   3. ?squad=: a squad persists until its last member leaves or the server
  //      restarts. It is still there in a minute.
  //   4. ?wb=1: a World Boss alert's link (task C18; spec 8.6). It only opens
  //      home, pulses the timer and, with a boss live, asks (wbTapHome): no
  //      automatic join, so it needs no saved name, and it waits for the
  //      first state frame to know what is up.
  // THE LOSER IS DROPPED, NOT QUEUED. The link is still in the address bar, so
  // reloading once the match is over makes it the winner on the next boot; a
  // queue that fired later would drag a player out of a screen they chose.
  // hadName is unchanged and gates a room and a squad, for the reason it was
  // captured above: a name the player has never seen is not a name to enter
  // someone's squad under.
  BOOT_CLAIM = loadResume() ? 'resume' : (link && (hadName || link.kind === 'wb') ? link.kind : null);
  REOPEN = lastView();
  if (link && hadName && !loadResume()) {
    if (link.kind === 'room') {
      setTimeout(() => intent({ type: 'join', code: link.code, name: savedName(), skin: mySkin() }), 300);
    } else if (link.kind === 'squad') {
      joinSquadByCode(link.code);   // no timer: it parks until the socket's hello settles
    }
  }
  if (link && link.kind === 'wb' && !loadResume()) wbTapHome();
  // THE FIFTH CLAIMANT: the notification tap that launched the app. The plugin
  // holds it until this listener exists (listenForPushTaps) and delivers it a
  // moment later, so it goes on LAST, once the four claims above are settled:
  // BOOT_CLAIM is published and a held seat's resume is already promised by
  // connect()'s onopen. onPushTap arbitrates against exactly that state.
  if (IS_NATIVE) {
    const Push = window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications;
    if (Push) listenForPushTaps(Push);
  }
}
boot();
