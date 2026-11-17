// THE FIGHT HUD (Plan C task C14; spec 2.3, 2.4, 2.8-2.10, 6.2, 6.8, 6.11, 6.12).
//
// WHY THIS FILE EXISTS. A World Boss fight shows things no match shows: the
// boss's bar with its level, its phase ticks and the merge, a 10:00 clock that
// holds through the merge, the players in the arena, your own health and your
// share of the damage with its kill-credit coin, FIRE's 5-second reload ring,
// the volley and weak-spot pops, the destroyed countdown, the Leave menu and a
// one-time card that says how it works. The approved screen (section B of the
// preview) drew all of it as DOM over the canvas, and so does this: one owner
// for the fight's DOM, built when a fight opens and taken down when it ends,
// so nothing of it is left behind in the turn-based game.
//
// What it reads: only what the controller hands it (the Fight that
// wb-state.js keeps, read through its selectors bossBar and youView, the
// clock through fightClock and cooldownAt, and your predicted fuel) at the
// server time of the frame being drawn. Every number it shows is therefore
// the one every other player sees at that moment. Its own animations (the
// coin's turn, the VOLLEY letters, the pops, the tick's flash) run on the
// page's own clock, because they are this screen's decoration, not the
// fight's state.
//
// What it must never do: read or write `S` or anything else of app.js (it
// reaches only its own nodes, the FIRE button's ring, the FIRE button's
// state classes and the dock's fuel bar, all plain DOM); decide anything
// about the fight; take a touch that is meant for the canvas (only the
// menu, its button and the first-time card take taps); flip anything flat
// (every turn is a rotation in perspective with thickness and light, the 3D
// motion rule; reduced motion fades instead); or flash white (the tick's
// flash is the approved amber).
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { LEVELS, BOSSES, MERGE_MS, FUEL_MAX, TANK_HP, RESPAWN_MS } from './wb-const.js';
import { fightClock, cooldownAt, mmss } from './wb-clock.js';
import { bossBar, youView } from './wb-state.js';

// The FIRE ring: a circle of radius 46 in a 100-unit box (the approved
// screen's), so its whole length is 2 pi 46.
const RING = 289.03;
// The destroyed card's countdown ring: radius 19.
const RESPAWN_RING = 119.4;
const SEEN_KEY = 'cc_wb_seen';

// Spec 2.4 item 10, both columns verbatim: each boss's line until its parts
// have fused (4.6 s into the merge), then its mega form's.
const MERGE_LINES = Object.freeze({
  hydra: Object.freeze(['15+ players: its spark snakes braid into new necks. Firing and the clock pause.', 'Nine heads, one health bar, a new weapon: Laser Grid. Firing resumes in a moment.']),
  cratermaw: Object.freeze(['15+ players: its armour flies in and locks on. Firing and the clock pause.', 'Suited up, one health bar, new weapons: Orbital Drill and Crown Grinder. Firing resumes in a moment.']),
  scorpion: Object.freeze(['15+ players: crystal armour flies in and locks on. Firing and the clock pause.', 'Two tails, one health bar, new weapons: Twin Stinger Beams and Claw Mortar. Firing resumes in a moment.']),
  stormwing: Object.freeze(['15+ players: its storm armour flies in and locks on. Firing and the clock pause.', 'Jet engines lit, one health bar, a new weapon: Railstorm. Firing resumes in a moment.']),
  warden: Object.freeze(['15+ players: its relics fly in and lock on. Firing and the clock pause.', 'Great arms raised, one health bar, new weapons: Black Sun and Sun Chakrams. Firing resumes in a moment.']),
});
const MERGE_TITLE = 'MEGA MERGE';

// Spec 2.3: the first-time card, each line one string as the spec gives it
// (ruling RL-39: no joins, no markup, so the words can be checked verbatim).
const CARD_TITLE = 'How it works';
const CARD_LINES = Object.freeze([
  'Everyone fires at once. After each shot you reload for 5 seconds.',
  'Red on the ground means a big attack lands there in 1.5 seconds. Drive out.',
  'Hit the glowing weak spot for double damage. Three players on it within a second is a VOLLEY: +25% each.',
  'Deal 1% of its health to earn kill credit.',
]);

// Spec 2.4 items 5, 11 and 12, 2.7 and 2.8: the rest of the HUD's words.
const TEXT = Object.freeze({
  destroyed: 'DESTROYED',
  backIn: 'Back in',
  safe: 'You come back at a safe spot, full health.',
  volleyEach: 'WEAK SPOT +25% EACH',
  weak: 'WEAK SPOT',
  down: 'DOWN',
  leave: 'Leave fight',
  of: '/ 50',
  coinNo: 'Kill credit at 1%: not reached yet',
  coinYes: 'Kill credit earned: you have dealt 1% or more',
});
// Spec 2.7: each boss's own minion, by the name the fight calls it.
const MINION_NAME = Object.freeze({ driller: 'DRILLER', scorpling: 'SCORPLING', spark_snake: 'SPARK SNAKE', wingling: 'WINGLING', sentinel: 'TEMPLE SENTINEL' });

// The approved screen's icons, hand drawn (house rule 1: no glyphs).
const SVG_CLOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4.4l2.8 1.8M9.6 2.6h4.8"/></svg>';
const SVG_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4.2" height="14" rx="1.2" fill="currentColor"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.2" fill="currentColor"/></svg>';
const SVG_PLAYERS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15.5h7.6l1-2.4H4.4z" fill="var(--g-muted)"/><rect x="2.4" y="15.5" width="9.4" height="3.4" rx="1.7" fill="var(--g-muted)"/><path d="M12.2 12.6h8.2l1.1-2.6H13.6z" fill="var(--g-text)"/><rect x="11.6" y="12.6" width="10.2" height="3.7" rx="1.8" fill="var(--g-text)"/><path d="M17.2 10l3.4-2.6" stroke="var(--g-text)" stroke-width="1.6" stroke-linecap="round"/></svg>';
const SVG_META = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.4" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="18.6" cy="12" r="1.9"/></svg>';
const SVG_LEAVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8"/><path d="M17 16l4-4-4-4M21 12H9"/></svg>';
const SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

// The fixed markup: words and numbers are set with textContent afterwards,
// so nothing that varies is ever parsed as HTML.
const LAYERS = ['x5', 'x4', 'x3', 'x2', 'x1', 'x0'];
const MARKUP =
  '<header class="whud">' +
    '<b class="lvb"></b><svg class="pips" viewBox="0 0 46 10" aria-hidden="true"></svg><span class="lw"></span><span class="bn"></span>' +
    '<span class="bt" role="img" aria-label="Boss health"><i></i><s class="t66" style="left:66%"></s><s class="t33" style="left:33%"></s></span>' +
    '<span class="bp"></span><span class="sep"></span>' +
    '<span class="clk wbclk" aria-label="Time left">' + SVG_CLOCK + '<b></b></span>' +
    '<span class="ppl" aria-label="Players">' + SVG_PLAYERS + '<b></b> <em></em></span>' +
  '</header>' +
  '<div class="stg">' +
    '<div class="you wbk" role="group" aria-label="You: health and damage share">' +
      '<span class="yl">YOU</span><b class="hp"></b><span class="hb"><i></i></span><span class="vs"></span>' +
      '<span class="kc"><span class="kc3"><i class="kr"></i><i class="kr"></i><i class="kr"></i><i class="kr"></i><i class="kr"></i>' +
        '<canvas class="kcoin" role="img"></canvas><i class="kgl"></i><canvas class="kcb" aria-hidden="true"></canvas><i class="kgl kglb"></i></span><i class="kcs"></i></span>' +
      '<b class="dv"></b><span class="db"><i></i><s></s></span>' +
    '</div>' +
    '<button class="gbtn meta wbk" type="button" aria-label="More options" aria-haspopup="menu" aria-expanded="false">' + SVG_META + '</button>' +
    '<div class="wbmenu wbk" role="menu" hidden><button class="wbml" type="button" role="menuitem">' + SVG_LEAVE + '<span></span></button></div>' +
    '<div class="wbn wbk" role="status" hidden><span class="wbn-t"></span><span class="wbn-c"></span></div>' +
    '<div class="volley" aria-live="polite"><div class="vx"><span class="vt">' + LAYERS.map((k) => '<b class="' + k + '"' + (k === 'x0' ? '' : ' aria-hidden="true"') + '></b>').join('') + '</span><span class="vs"></span></div></div>' +
    '<div class="wbpop" aria-live="polite"><span></span></div>' +
    '<div class="merge" role="status"><div class="band"><span class="h"></span><span class="s"></span><span class="p"><i></i></span></div></div>' +
    '<div class="respawn" role="status"><div class="card">' +
      '<svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="4"/><circle class="rr" cx="22" cy="22" r="19" fill="none" stroke="var(--b-amber)" stroke-width="4" stroke-linecap="round" transform="rotate(-90 22 22)" stroke-dasharray="' + RESPAWN_RING + '" stroke-dashoffset="0"/></svg>' +
      '<span class="h"></span><span class="n"><span></span> <em></em></span><span class="s"></span></div></div>' +
    '<div class="wbft wbk" hidden><div class="card" role="dialog" aria-modal="false"><button class="wbx" type="button" aria-label="Close">' + SVG_CLOSE + '</button><span class="t"></span>' +
      CARD_LINES.map(() => '<span class="ftl"></span>').join('') + '</div></div>' +
  '</div>';
const RING_MARKUP = '<svg class="cdr" viewBox="0 0 100 100" aria-hidden="true"><circle class="bg" cx="50" cy="50" r="46" stroke-width="7"/><circle class="fg" cx="50" cy="50" r="46" stroke-width="7" transform="rotate(-90 50 50)" stroke-dasharray="' + RING + '" stroke-dashoffset="' + RING + '"/></svg>';

const finite = Number.isFinite;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => { k = clamp01(k); return k * k * (3 - 2 * k); };
const easeOut = (k) => { k = clamp01(k); return 1 - Math.pow(1 - k, 3); };
const easeIO = (k) => { k = clamp01(k); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; };
// The approved turn: a slow start, a 3% overshoot and a settle (screens.js turnEase).
const turnEase = (p) => (p < 0.82 ? 1.03 * easeIO(p / 0.82) : 1.03 - 0.03 * ease((p - 0.82) / 0.18));
// The approved key light, from the upper left and in front (screens.js KEY).
const KEY = (() => { const v = [-0.42, -0.62, 0.66], m = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / m); })();

// ---- the coin's two faces (the approved art, screens.js coinFaces) ------------------------
// Not yet: a target in the HUD's steel with the amber 1% dot. Earned: a green
// tick. Each drawn once, at the screen's own resolution, into its own canvas;
// the coin's body (CSS 3D) turns them.
function drawFace(cv, earned) {
  const dpr = Math.min(2.5, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
  const px = Math.max(1, Math.round(17 * dpr));
  cv.width = px; cv.height = px;
  const c = cv.getContext('2d');
  if (!c) return;
  const s = (px / 17) * 0.92;
  c.setTransform(s, 0, 0, s, px / 2, px / 2);
  const TAU = Math.PI * 2;
  let g;
  if (!earned) {
    c.beginPath(); c.arc(0, 0, 8, 0, TAU); g = c.createLinearGradient(-6, -7, 6, 7); g.addColorStop(0, '#a9b5da'); g.addColorStop(1, '#5d6890'); c.fillStyle = g; c.fill();
    c.beginPath(); c.arc(0, 0, 6.6, 0, TAU); c.fillStyle = '#121a33'; c.fill();
    c.beginPath(); c.arc(0, 0, 4.4, 0, TAU); c.strokeStyle = '#8f9bc4'; c.lineWidth = 1.3; c.stroke();
    c.beginPath(); c.arc(0, 0, 1.7, 0, TAU); c.fillStyle = '#ffc94a'; c.fill();
  } else {
    c.beginPath(); c.arc(0, 0, 8, 0, TAU); g = c.createLinearGradient(-6, -7, 6, 7); g.addColorStop(0, '#9bf0c2'); g.addColorStop(1, '#1f8a55'); c.fillStyle = g; c.fill();
    c.beginPath(); c.arc(0, 0, 6.6, 0, TAU); g = c.createLinearGradient(0, -6, 0, 6); g.addColorStop(0, '#46e595'); g.addColorStop(1, '#24a866'); c.fillStyle = g; c.fill();
    c.beginPath(); c.moveTo(-3.6, 0.2); c.lineTo(-0.9, 2.9); c.lineTo(3.9, -2.6); c.strokeStyle = '#06210f'; c.lineWidth = 1.9; c.lineCap = 'round'; c.lineJoin = 'round'; c.stroke();
  }
}

// Five hex pips, filled to the level in its colour (the approved screen's).
function pipsMarkup(level, col) {
  let s = '';
  for (let i = 0; i < 5; i++) {
    const x = 4.6 + i * 9.2, on = i < level;
    const pts = [[x - 3.6, 5], [x - 1.8, 1.4], [x + 1.8, 1.4], [x + 3.6, 5], [x + 1.8, 8.6], [x - 1.8, 8.6]].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    s += '<polygon points="' + pts + '" fill="' + (on ? col : 'none') + '" stroke="' + (on ? col : 'rgba(234,240,255,.35)') + '" stroke-width="1.2"/>';
  }
  return s;
}

// Layout offsets, not client rects: the portrait rotation shim turns the
// whole app, and a client rect is then in the turned screen's axes.
function offsetOf(n) { let x = 0, y = 0; for (let e = n; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { x, y }; }

export function createHud(host, { onLeave } = {}) {
  const motionOk = () => !(host && typeof host.motionOk === 'function') || host.motionOk() !== false;
  let root = null, Q = null, fire = null, ring = null, fuelBar = null, fuelWas = null;
  // what is on screen now, so a frame touches only what changed
  const shown = {};
  let lv = null, phase = null, credited = null;
  // the coin's turn: yaw 0 shows the target, pi the tick
  const coin = { yaw: 0, from: 0, to: 0, at: null, calm: null, earned: false };
  // the VOLLEY letters and the small pops (WEAK SPOT, a minion down)
  const vol = { at: null }, pop = { at: null };
  let wasCool = false;
  const offs = [];
  const on = (t, type, fn, opt) => { t.addEventListener(type, fn, opt); offs.push(() => t.removeEventListener(type, fn, opt)); };
  const set = (k, node, text) => { if (shown[k] !== text) { shown[k] = text; node.textContent = text; } };

  function menu(open) {
    if (!Q) return;
    Q.menu.hidden = !open;
    Q.meta.setAttribute('aria-expanded', String(!!open));
    Q.meta.classList.toggle('on', !!open);
  }

  function closeCard() {
    if (!Q || Q.card.hidden) return;
    Q.card.hidden = true;
    try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* private mode: it shows again next time */ }
  }

  // ---- the coin -------------------------------------------------------------------------
  // Turning over: a rotation about its upright axis in perspective, the
  // approved 780 ms with its overshoot and a small hop; turning back goes on
  // round (pi to 2 pi), never back the way it came. The faces take the key
  // light as they turn (darker turning away, a warm sheen turning in), the
  // rim between them is its thickness, and its shadow narrows on the chip.
  // Reduced motion: the tick fades in over the target where it stands.
  const TAU = 2 * Math.PI;
  function coinRest(earned) {
    coin.at = null; coin.calm = null; coin.earned = earned; coin.yaw = earned ? Math.PI : 0;
    Q.kc.classList.remove('turning', 'calm');
    Q.kc.classList.toggle('earned', earned);
    Q.kc3.style.transform = '';
    Q.kc3.dataset.turn = '';
    Q.coinB.style.opacity = '';
    Q.coinF.style.filter = ''; Q.coinB.style.filter = '';
    Q.glF.style.opacity = '0'; Q.glB.style.opacity = '0';
    Q.kc.style.setProperty('--kr', earned ? '#2f9e66' : '#6f7aa3');
    Q.kcs.style.transform = ''; Q.kcs.style.opacity = '';
  }
  function coinTurn(earned, now, instant) {
    if (instant) { coinRest(earned); return; }
    const from = coin.at !== null && !coin.calm ? coin.yaw : coin.earned ? Math.PI : 0;
    coin.calm = !motionOk();
    coin.at = now;
    coin.earned = earned;
    coin.from = from;
    // earning turns 0 -> pi (or 2 pi -> 3 pi from part way round); losing goes on round to 2 pi
    coin.to = earned ? (from <= Math.PI ? Math.PI : 3 * Math.PI) : TAU;
    Q.kc.classList.toggle('turning', !coin.calm);
    Q.kc.classList.toggle('calm', coin.calm);
    if (coin.calm) Q.kc.classList.remove('earned');
  }
  // The body's pose at yaw: the turn in perspective with its hop, each face's
  // light, the rim's colour (the face in front's) and the shadow's width.
  function coinPose(hop) {
    const yaw = coin.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    Q.kc3.style.transform = 'perspective(46px) rotateY(' + (yaw * 180 / Math.PI).toFixed(3) + 'deg) translateY(' + (-hop).toFixed(3) + 'px)';
    Q.kc3.dataset.turn = 'rotateY';
    for (const [face, gl, nz] of [[Q.coinF, Q.glF, 1], [Q.coinB, Q.glB, -1]]) {
      // d: how squarely this face meets the key light (its normal is nz along z, turned by yaw)
      const d = nz * sn * KEY[0] + nz * cs * KEY[2], d0 = KEY[2];
      const k = d < d0 ? 1 - Math.min(0.72, (d0 - d) * 0.95) : 1 + Math.min(0.16, (d - d0) * 0.55);
      face.style.filter = 'brightness(' + k.toFixed(3) + ')';
      const u = Math.max(-0.3, Math.min(1.3, 0.5 - 0.95 * nz * sn));
      gl.style.opacity = Math.max(0, d).toFixed(3);
      gl.style.backgroundPosition = (u * 100).toFixed(1) + '% 0';
    }
    Q.kc.style.setProperty('--kr', cs >= 0 ? '#6f7aa3' : '#2f9e66');
    Q.kcs.style.transform = 'scaleX(' + (0.45 + 0.55 * Math.abs(cs)).toFixed(3) + ')';
    Q.kcs.style.opacity = (0.55 - 0.15 * hop).toFixed(3);
  }
  function coinStep(now) {
    if (coin.at === null) return;
    if (coin.calm) {
      // reduced motion: only the tick's opacity changes, over the target where it stands
      const k = ease((now - coin.at) / 420);
      Q.coinB.style.opacity = (coin.earned ? k : 1 - k).toFixed(3);
      Q.kc3.dataset.turn = 'fade';
      if (k >= 1) coinRest(coin.earned);
      return;
    }
    const p = clamp01((now - coin.at) / 780);
    if (p >= 1) { coinRest(coin.earned); return; }
    coin.yaw = lerp(coin.from, coin.to, turnEase(p));
    coinPose(Math.sin(clamp01(p * 1.2) * Math.PI) * 1.6);
  }

  // ---- VOLLEY: extruded letters swing up out of the floor of the screen
  // toward you, settle, then tip away (the approved 1.7 s); reduced motion fades.
  function volleyStep(now) {
    if (vol.at === null) return;
    const p = (now - vol.at) / 1700;
    const el = Q.volley, vx = Q.vx;
    if (p >= 1) { vol.at = null; el.style.opacity = '0'; vx.style.transform = ''; el.classList.remove('up'); return; }
    if (!motionOk()) { el.style.opacity = (p < 0.1 ? p / 0.1 : p > 0.8 ? (1 - p) / 0.2 : 1).toFixed(3); vx.style.transform = ''; return; }
    let rx, tz, ty, op;
    if (p < 0.16) { const e = easeOut(p / 0.16); rx = lerp(80, -9, e); tz = lerp(-80, 8, e); ty = lerp(10, 0, e); op = clamp01(p / 0.06); }
    else if (p < 0.28) { const e = ease((p - 0.16) / 0.12); rx = lerp(-9, 0, e); tz = lerp(8, 0, e); ty = 0; op = 1; }
    else if (p < 0.8) { rx = 0; tz = 0; ty = -2 * (p - 0.28) / 0.52; op = 1; }
    else { const e = ease((p - 0.8) / 0.2); rx = lerp(0, 66, e); tz = lerp(0, -60, e); ty = lerp(-2, -12, e); op = 1 - e; }
    el.style.opacity = op.toFixed(3);
    vx.style.transform = 'translateY(' + ty.toFixed(2) + 'px) translateZ(' + tz.toFixed(2) + 'px) rotateX(' + rx.toFixed(2) + 'deg)';
  }
  // The small pops in the same place, shorter: up out of the floor on its
  // own axis, a hold, away; reduced motion fades.
  function popStep(now) {
    if (pop.at === null) return;
    const p = (now - pop.at) / 1100;
    const el = Q.pop, s = Q.popS;
    if (p >= 1) { pop.at = null; el.style.opacity = '0'; s.style.transform = ''; return; }
    if (!motionOk()) { el.style.opacity = (p < 0.12 ? p / 0.12 : p > 0.75 ? (1 - p) / 0.25 : 1).toFixed(3); s.style.transform = ''; return; }
    let rx, op;
    if (p < 0.2) { const e = easeOut(p / 0.2); rx = lerp(75, 0, e); op = clamp01(p / 0.08); }
    else if (p < 0.75) { rx = 0; op = 1; }
    else { const e = ease((p - 0.75) / 0.25); rx = lerp(0, -70, e); op = 1 - e; }
    el.style.opacity = op.toFixed(3);
    s.style.transform = 'rotateX(' + rx.toFixed(2) + 'deg)';
  }

  // A phase change: the tick it crossed flashes once in the approved amber
  // (a glow under normal motion, a plain colour fade under reduced motion).
  function flashTick(node) {
    node.classList.remove('flash');
    void node.offsetWidth;   // restart the animation
    node.classList.add('flash');
  }

  const api = {
    mount() {
      if (root) return;
      const stage = host && host.canvas && host.canvas.parentNode;
      root = document.createElement('div');
      root.id = 'wbHud';
      root.innerHTML = MARKUP;
      const $ = (s) => root.querySelector(s);
      Q = {
        hud: $('.whud'), stg: $('.stg'), lvb: $('.lvb'), pips: $('.pips'), lw: $('.lw'), bn: $('.bn'), fill: $('.bt > i'), t66: $('.t66'), t33: $('.t33'), pct: $('.bp'),
        clk: $('.clk'), clkB: $('.clk b'), ppl: $('.ppl b'), pplOf: $('.ppl em'),
        you: $('.you'), hp: $('.you .hp'), hb: $('.you .hb i'), kc: $('.kc'), kc3: $('.kc3'), coinF: $('canvas.kcoin'), coinB: $('canvas.kcb'),
        glF: $('.kgl:not(.kglb)'), glB: $('.kglb'), kcs: $('.kcs'), dv: $('.you .dv'), db: $('.you .db > i'),
        meta: $('.gbtn.meta'), menu: $('.wbmenu'), leave: $('.wbml'),
        note: $('.wbn'), noteT: $('.wbn-t'), noteC: $('.wbn-c'),
        volley: $('.volley'), vx: $('.volley .vx'), vt: [...root.querySelectorAll('.volley .vt b')], vs: $('.volley .vs'),
        pop: $('.wbpop'), popS: $('.wbpop span'),
        merge: $('.merge'), mh: $('.merge .h'), ms: $('.merge .s'), mp: $('.merge .p i'),
        dead: $('.respawn'), rh: $('.respawn .h'), rn0: $('.respawn .n > span'), rn: $('.respawn .n em'), rs: $('.respawn .s'), rr: $('.respawn .rr'),
        card: $('.wbft'), cardX: $('.wbft .wbx'), cardT: $('.wbft .t'), cardL: [...root.querySelectorAll('.wbft .ftl')],
      };
      Q.leave.querySelector('span').textContent = TEXT.leave;
      Q.vs.textContent = TEXT.volleyEach;
      Q.rh.textContent = TEXT.destroyed;
      Q.rn0.textContent = TEXT.backIn;
      Q.rs.textContent = TEXT.safe;
      Q.pplOf.textContent = TEXT.of;
      Q.cardT.textContent = CARD_TITLE;
      CARD_LINES.forEach((line, i) => { Q.cardL[i].textContent = line; });
      drawFace(Q.coinF, false);
      drawFace(Q.coinB, true);
      if (stage) stage.appendChild(root);
      // the menu: Leave fight asks first (the controller's leave)
      on(Q.meta, 'click', (e) => { e.stopPropagation(); menu(Q.menu.hidden); });
      on(Q.leave, 'click', (e) => { e.stopPropagation(); menu(false); if (typeof onLeave === 'function') onLeave(); });
      on(document, 'pointerdown', (e) => { if (Q && !Q.menu.hidden && !(e.target.closest && e.target.closest('#wbHud .wbmenu, #wbHud .gbtn.meta'))) menu(false); }, true);
      on(document, 'keydown', (e) => { if (e.key === 'Escape') { menu(false); closeCard(); } });
      // the first-time card goes with any tap on it or around it
      on(Q.card, 'click', (e) => { e.stopPropagation(); closeCard(); });
      // a tick's flash ends with its animation, so nothing restarts it (a
      // change of the motion setting swaps the animation of a class still on)
      for (const tick of [Q.t66, Q.t33]) on(tick, 'animationend', () => tick.classList.remove('flash'));
      // FIRE's reload ring, on its hazard band, inside the button's own scale
      fire = document.getElementById('fireBtn');
      if (fire) {
        const tmp = document.createElement('div');
        tmp.innerHTML = RING_MARKUP;
        ring = tmp.firstChild;
        const band = fire.querySelector('.fb-band');
        if (band && band.nextSibling) fire.insertBefore(ring, band.nextSibling); else fire.appendChild(ring);
      }
      fuelBar = document.getElementById('fuelBar');
      fuelWas = fuelBar ? fuelBar.style.width : null;
    },

    // view: {f: the Fight, fuel: your fuel now (the prediction's), you: your
    // tank's screen point {x, y} or null, cine: the cinema's beat (wb-cinema.js
    // cinemaAt's kind, 'card' once the score card is due, or null)};
    // serverNow: the frame's server time.
    update(view, serverNow) {
      if (!Q || !view || !view.f || !finite(serverNow)) return;
      const f = view.f, b = f.boss, now = performance.now();
      root.classList.toggle('calm', !motionOk());
      // the end's cinema has the screen (task C15): the bar and the stage give
      // way to the replay, the finale or the escape, and the score card after
      const away = view.cine === 'replay' || view.cine === 'finale' || view.cine === 'escape' || view.cine === 'card';
      if (Q.hud.hidden !== away) {
        Q.hud.hidden = away; Q.stg.hidden = away;
        if (away) menu(false);
      }
      // the boss bar
      const bb = bossBar(f, serverNow);
      if (lv !== bb.lv) {
        lv = bb.lv;
        const col = (LEVELS[lv] || LEVELS[1]).color;
        Q.hud.style.setProperty('--lc', col);
        Q.pips.innerHTML = pipsMarkup(lv, col);
        set('lw', Q.lw, (LEVELS[lv] || LEVELS[1]).word);
      }
      set('lvb', Q.lvb, bb.fused ? 'MEGA' : 'LVL ' + bb.lv);
      Q.lvb.classList.toggle('mega', bb.fused);
      root.classList.toggle('mega', bb.fused);
      set('bn', Q.bn, bb.name);
      if (shown.pct !== bb.pct) { shown.pct = bb.pct; Q.fill.style.width = bb.pct + '%'; Q.pct.textContent = bb.pct + '%'; }
      if (phase !== null && b.phase > phase) flashTick(b.phase >= 3 ? Q.t33 : Q.t66);
      phase = b.phase;
      // the clock: held, with the pause icon, through the merge
      const ck = fightClock(f.clock, serverNow);
      set('clk', Q.clkB, mmss(ck.left));
      if (shown.paused !== ck.paused) {
        shown.paused = ck.paused;
        Q.clk.classList.toggle('paused', ck.paused);
        const old = Q.clk.querySelector('svg');
        old.insertAdjacentHTML('beforebegin', ck.paused ? SVG_PAUSE : SVG_CLOCK);
        old.remove();
      }
      set('ppl', Q.ppl, String(f.players.size));
      // you: health, your share and its coin
      const y = youView(f, serverNow);
      const hp = Math.max(0, Math.round(finite(y.hp) ? y.hp : 0));
      if (shown.hp !== hp) { shown.hp = hp; Q.hp.textContent = String(hp); Q.hb.style.width = (clamp01(hp / TANK_HP) * 100).toFixed(1) + '%'; }
      const share = (finite(y.share) ? y.share : 0) * 100;
      const st = share.toFixed(1) + '%';
      if (shown.share !== st) { shown.share = st; Q.dv.textContent = st; Q.db.style.width = (clamp01(share / 2) * 100).toFixed(1) + '%'; }
      if (credited !== y.credit) {
        const first = credited === null;
        credited = y.credit;
        Q.you.classList.toggle('credit', y.credit);
        Q.coinF.setAttribute('aria-label', y.credit ? TEXT.coinYes : TEXT.coinNo);
        coinTurn(y.credit, now, first);
      }
      coinStep(now);
      // FIRE: the reload's ring and the button's look (its words and its
      // disabled state are the controller's, through host.dock.fire)
      if (fire) {
        const cd = cooldownAt(y.cdUntil, serverNow);
        const cool = !cd.ready && y.alive && !ck.paused && !f.end;
        fire.classList.toggle('cool', cool);
        fire.classList.toggle('off', !y.alive || ck.paused);
        if (cool && ring) {
          const off = (RING * (1 - cd.frac)).toFixed(2);
          if (shown.ring !== off) { shown.ring = off; ring.lastChild.setAttribute('stroke-dashoffset', off); }
        }
        if (wasCool && !cool && y.alive && !ck.paused && motionOk()) { fire.classList.remove('ready'); void fire.offsetWidth; fire.classList.add('ready'); }
        wasCool = cool;
      }
      // the dock's fuel bar: your fuel, refilling while you are not driving
      if (fuelBar && finite(view.fuel)) {
        const w = (clamp01(view.fuel / FUEL_MAX) * 100).toFixed(2) + '%';
        if (shown.fuel !== w) { shown.fuel = w; fuelBar.style.width = w; }
      }
      // the merge: its banner, its words and its progress
      const mAt = b.megaAt;
      const merging = mAt !== null && finite(mAt) && serverNow >= mAt && serverNow < mAt + MERGE_MS;
      root.classList.toggle('st-merge', merging);
      if (merging) {
        const lines = MERGE_LINES[f.bossId] || MERGE_LINES.hydra;
        set('mh', Q.mh, bb.fused ? bb.name : MERGE_TITLE);
        set('ms', Q.ms, lines[bb.fused ? 1 : 0]);
        Q.mp.style.width = (clamp01((serverNow - mAt) / MERGE_MS) * 100).toFixed(1) + '%';
      }
      // destroyed: the countdown to the respawn, the spotlight on your wreck
      const dead = !y.alive && !f.end;
      root.classList.toggle('st-dead', dead);
      if (dead) {
        const left = finite(y.respawnIn) ? y.respawnIn : 0;
        set('rn', Q.rn, String(Math.max(0, Math.ceil(left - 1e-6))));
        Q.rr.setAttribute('stroke-dashoffset', (RESPAWN_RING * clamp01(1 - left / (RESPAWN_MS / 1000))).toFixed(2));
        if (view.you && finite(view.you.x) && finite(view.you.y)) {
          Q.dead.style.setProperty('--sx', view.you.x.toFixed(1) + 'px');
          Q.dead.style.setProperty('--sy', view.you.y.toFixed(1) + 'px');
        }
      }
      volleyStep(now);
      popStep(now);
    },

    // 'volley' {n}: the VOLLEY pop; 'weak': the WEAK SPOT pop (unless a volley
    // is up); 'minion' {kind}: <MINION> DOWN.
    pop(kind, data = {}) {
      if (!Q) return;
      const now = performance.now();
      if (kind === 'volley') {
        const n = Math.max(0, Math.round(Number(data.n) || 0));
        for (const node of Q.vt) node.textContent = 'VOLLEY x' + n;
        vol.at = now;
        pop.at = null; Q.pop.style.opacity = '0';
        return;
      }
      if (vol.at !== null) return;
      if (kind === 'weak') Q.popS.textContent = TEXT.weak;
      else if (kind === 'minion') Q.popS.textContent = (MINION_NAME[data.kind] || MINION_NAME[(BOSSES[data.boss] || {}).minion] || 'MINION') + ' ' + TEXT.down;
      else return;
      pop.at = now;
    },

    // kind null hides the notice line; otherwise data {text, secs}: the
    // words, and the seconds of a countdown beside them (none when not a number).
    notice(kind, data = {}) {
      if (!Q) return;
      const text = kind && data && data.text ? String(data.text) : '';
      const c = text && finite(data.secs) ? mmss(data.secs) : '';
      if (shown.note === text && shown.noteC === c) return;
      shown.note = text; shown.noteC = c;
      Q.note.hidden = !text;
      Q.noteT.textContent = text;
      Q.noteC.textContent = c;
      Q.noteC.hidden = !c;
    },

    // The first fight only: the card, until a tap closes it (cc_wb_seen).
    firstTime() {
      if (!Q) return false;
      let seen = null;
      try { seen = localStorage.getItem(SEEN_KEY); } catch { /* none kept */ }
      if (seen === '1') return false;
      Q.card.hidden = false;
      return true;
    },

    unmount() {
      for (const off of offs.splice(0)) { try { off(); } catch { /* already gone */ } }
      if (ring) ring.remove();
      if (fire) fire.classList.remove('cool', 'off', 'ready');
      if (fuelBar && fuelWas !== null) fuelBar.style.width = fuelWas;
      if (root) root.remove();
      root = null; Q = null; fire = null; ring = null; fuelBar = null;
    },

    // Where the HUD lies over the canvas, in canvas CSS px, for the arena
    // (o.hud) and the edge markers to keep clear of: your chip, the menu's
    // button and the menu, the notice line and the first-time card when
    // shown. The boss bar sits above the canvas, so it is not over it.
    rects() {
      if (!Q || !host.canvas) return [];
      const c = offsetOf(host.canvas), out = [];
      for (const n of root.querySelectorAll('.wbk')) {
        if (n.hidden || !n.offsetWidth || !n.offsetHeight) continue;
        const p = offsetOf(n);
        out.push({ x0: p.x - c.x, y0: p.y - c.y, x1: p.x - c.x + n.offsetWidth, y1: p.y - c.y + n.offsetHeight });
      }
      return out;
    },
  };
  return api;
}
