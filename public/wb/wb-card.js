// THE SCORE CARD (Plan C task C16; spec 2.12, 2.14, 5.9, 6.11).
//
// WHY THIS FILE EXISTS. Every fight ends on one card (approved screens
// section C): the stamp and the boss, your numbers on the left, every
// player's damage on the right, the achievements this fight earned you and
// one button out. It is a DOM overlay over the cinema's last framing of the
// boss, built when the card is due (wb.js, on the cinema's clock) and taken
// down with the fight, so nothing of it is left in the turn-based game.
//
// What it reads: only the end frames as the server sent them (the end
// frame's card: the rows, the players, the health the boss kept, the fight's
// time and the next spawn; your own endYou: rank, damage, share, credit, the
// fight's counts, the streak, the achievements and whom you have blocked) and
// the Fight's boss for its name and level at the end. Every number on it is
// the server's: the client counts nothing here, so every player's card agrees
// with every other's.
//
// THE NAMES ARE STRANGERS' (Apple 1.2). A tap on a name opens the game's one
// player menu (bay.js pmOpen, through its document-level [data-pmenu]
// listener) with the card's own address for the row, '<ev>:<arena>:<h>',
// which bay.js sends as wb: {ev, arena, h} and the server resolves within
// that fight for 30 minutes after it (5.9). A player with no account yet
// (the row's noacct) gets Report name only. A player you have blocked reads
// Blocked player, and their name is in neither the text nor the attributes
// of the card. Your own row is not a button: it opens nothing.
//
// What it must never do: read or write `S` or anything else of app.js (its
// ways out are the caller's onDone, which leaves the fight through the
// bridge's screen.leaveFight, and the [data-pmenu] attributes bay.js reads);
// parse a name as HTML (every name is escaped); put an icon beside a name, a
// boss icon in the header or a legend anywhere (F4); or count, rank or round
// anything the server has already decided (a share is the server's basis
// points to one decimal, damage the whole number it sent).
//
// Browser-safe: no Node builtins, no bare imports; it runs in the page.

import { LEVELS, ARENAS, ACHIEVEMENTS } from './wb-const.js';
import { mmss, hhmmss } from './wb-clock.js';
import { bossBar } from './wb-state.js';

const finite = Number.isFinite;

// Spec 2.12, verbatim (and 2.14's names and hows, from ACHIEVEMENTS).
const TEXT = Object.freeze({
  label: 'Score card',
  defeated: 'Defeated',
  escaped: 'Escaped',
  allDown: (n) => 'All ' + n + ' players brought it down',
  away: (p) => 'It got away with ' + p + '% of its health left',
  next: 'Next boss in',
  fight: 'Fight',
  rank: 'Your rank',
  of: 'of',
  dmg: 'Damage dealt',
  kc: 'Kill credit',
  yes: 'Yes',
  no: 'No',
  noteDefeat: (s) => "You get the kill if you deal at least 1% of the boss's health. You dealt " + s + '%.',
  noteWould: (s) => 'The boss escaped, so nobody gets the kill. Had it fallen, your ' + s + '% would have counted (1% is enough).',
  noteUnder: (s) => 'The boss escaped, so nobody gets the kill. You dealt ' + s + '%; 1% earns it.',
  time: 'Time in fight',
  weak: 'Weak-spot hits',
  volleys: 'Volleys',
  minions: 'Minions downed',
  deaths: 'Times destroyed',
  streak: 'Daily streak',
  days: (n) => n + (n === 1 ? ' day' : ' days'),
  best: (n) => 'best ' + n,
  all: (n) => 'All ' + n + ' players',
  damage: 'Damage',
  share: 'Share',
  hint: 'Tap a name to report or block.',
  blocked: 'Blocked player',
  noName: 'No callsign',
  you: 'YOU',
  ach: 'Achievements earned',
  cont: 'Continue',
  back: 'Back to your match',
  none: '-',
  list: 'All players, scrollable',
});

// ---- the icons (hand drawn, house rule 1: no glyphs) ---------------------------------------
// Kill credit: the approved tick and escape (screens.js IC.check, IC.escape),
// and for a defeat without credit a cross in the same coin.
const SVG_YES = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7 12.4l3.2 3.2L17.2 8.6" fill="none" stroke="#06210f" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_ESCAPE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M8 16l7.6-7.6M10 8.2h5.8V14" fill="none" stroke="#2a1600" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_NO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M8.6 8.6l6.8 6.8M15.4 8.6l-6.8 6.8" fill="none" stroke="#2a1600" stroke-width="2.6" stroke-linecap="round"/></svg>';
const SVG_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.6l14 8.4-14 8.4z"/></svg>';
// The achievements (spec 2.14): the approved fang, aim, volley, shield and
// flame (screens.js cRender's AIC), and in the same style a flag (First
// Contact), a coin with the credit tick (Kill Credit), a burst (Final Blow)
// and the fang in the mega form's lilac (Mega Slayer).
const BURST = (() => {
  const p = [];
  for (let i = 0; i < 16; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 8, r = i % 2 ? 4.8 : 11;
    p.push((13 + r * Math.cos(a)).toFixed(1) + ',' + (13 + r * Math.sin(a)).toFixed(1));
  }
  return p.join(' ');
})();
const fang = (a, b) => '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M5 5c0 7 3 11 8 16 5-5 8-9 8-16" fill="none" stroke="' + a + '" stroke-width="2.4" stroke-linecap="round"/><path d="M9 6l1.6 6M17 6l-1.6 6" stroke="' + b + '" stroke-width="2.2" stroke-linecap="round"/><circle cx="13" cy="5.4" r="2.4" fill="' + b + '"/></svg>';
const ACH_ICON = Object.freeze({
  fang: fang('#ff8a2e', '#ffd23f'),
  mega: fang('#b46bff', '#c9a6ff'),
  aim: '<svg viewBox="0 0 26 26" fill="none" stroke="#ffd23f" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="13" cy="13" r="8"/><circle cx="13" cy="13" r="2.6" fill="#ffd23f"/><path d="M13 1.6v5M13 19.4v5M1.6 13h5M19.4 13h5"/></svg>',
  volley: '<svg viewBox="0 0 26 26" aria-hidden="true"><g fill="#ffd23f"><path d="M5 22l3-12 3 12z"/><path d="M11 22l2-15 2 15z"/><path d="M17 22l3-12 3 12z" opacity=".8"/></g><path d="M3 24h20" stroke="#ff8a2e" stroke-width="2" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M13 2l9 3.2v7c0 5.4-3.8 9.4-9 11.4-5.2-2-9-6-9-11.4v-7z" fill="none" stroke="#ffd23f" stroke-width="2.2"/><path d="M8.6 13l3 3 5.8-6" fill="none" stroke="#3ce88f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  streak: '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M13 23c-4.6 0-7.6-3-7.6-7.2 0-5.4 4.4-7 4.4-12 2.8 1.8 4 4.4 3.6 6.8 2-1.4 3-3 3-5.2 3.2 2.6 4.4 6.2 4.4 9 0 5.6-3.2 8.6-7.8 8.6z" fill="#ff8a2e"/><path d="M13 23c-2.2 0-3.8-1.8-3.8-4 0-2.6 2.2-3.8 3.4-6.4 1.8 2 4 3.4 4 6.2S15.2 23 13 23z" fill="#ffd23f"/></svg>',
  first: '<svg viewBox="0 0 26 26" aria-hidden="true"><path d="M7 23.4V3.6" stroke="#ff8a2e" stroke-width="2.4" stroke-linecap="round"/><path d="M8.2 4.4h12.4l-3 4.4 3 4.4H8.2z" fill="#ffd23f"/></svg>',
  credit: '<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="9.6" fill="none" stroke="#ffd23f" stroke-width="2.2"/><path d="M8.6 13.2l3 3 5.8-6.2" fill="none" stroke="#3ce88f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  final: '<svg viewBox="0 0 26 26" aria-hidden="true"><polygon points="' + BURST + '" fill="#ffd23f"/><circle cx="13" cy="13" r="3.4" fill="#ff8a2e"/></svg>',
});
const ACH_KIND = Object.freeze({
  wb_first: 'first', wb_credit: 'credit', wb_l1: 'fang', wb_l2: 'fang', wb_l3: 'fang', wb_l4: 'fang', wb_l5: 'fang',
  wb_mega: 'mega', wb_final: 'final', wb_sharp: 'aim', wb_volley: 'volley', wb_held: 'shield', wb_streak: 'streak',
});

// The boss's level pips, as the fight HUD draws them (wb-hud.js).
function pips(level, col) {
  let s = '';
  for (let i = 0; i < 5; i++) {
    const x = 4.6 + i * 9.2, on = i < level;
    const pts = [[x - 3.6, 5], [x - 1.8, 1.4], [x + 1.8, 1.4], [x + 3.6, 5], [x + 1.8, 8.6], [x - 1.8, 8.6]].map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    s += '<polygon points="' + pts + '" fill="' + (on ? col : 'none') + '" stroke="' + (on ? col : 'rgba(234,240,255,.35)') + '" stroke-width="1.2"/>';
  }
  return s;
}

const ESC = Object.freeze({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

// 1st, 2nd, 3rd, 4th ... 11th, 12th, 13th ... 21st, 22nd, 23rd.
export function ordinal(n) {
  const v = Math.abs(Math.trunc(n)), t = v % 100;
  return n + (t >= 11 && t <= 13 ? 'th' : v % 10 === 1 ? 'st' : v % 10 === 2 ? 'nd' : v % 10 === 3 ? 'rd' : 'th');
}
// A share in basis points to one decimal (no % sign). Under 1% never reads
// 1.0: the kill-credit line would contradict itself (0.95% rounds up).
export function sharePct(bp) {
  if (!finite(bp) || bp <= 0) return '0.0';
  const v = Math.round(bp / 10) / 10;
  return (bp < 100 && v >= 1 ? 0.9 : v).toFixed(1);
}
// Damage as the whole number the server sent, grouped by thousands.
const whole = (n) => (finite(n) ? String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : TEXT.none);
const count = (n) => (finite(n) ? String(Math.max(0, Math.round(n))) : TEXT.none);
// A row's address, '<ev>:<arena>:<h>' (bay.js pmAim splits it the same way:
// the handle is everything after the second colon).
function parseKey(k) {
  const i = k.indexOf(':'), j = k.indexOf(':', i + 1);
  if (i < 1 || j < 0) return null;
  return { ev: Number(k.slice(0, i)), arena: Number(k.slice(i + 1, j)), h: k.slice(j + 1) };
}

// The card over the screen the fight is on. fight: the Fight (wb-state.js);
// end: its end frame {kind, at, fb, card}; endYou: your own numbers, or null
// until they come (update); held: cc_resume names a match held for you, so
// the button goes back to it; serverNow: the server time now (tick moves it
// on, for the next boss's countdown); onDone: what the button does (wb.js
// leaves the fight; by default the bridge's screen.leaveFight).
// -> {el, close(), update({end, endYou}), tick(serverNow)}
export function showCard(host, o = {}) {
  const f = o.fight;
  if (!f || !f.you || typeof f.you.h !== 'string' || typeof document === 'undefined') throw new TypeError('wb card: showCard(host, {fight, end, endYou, held, serverNow})');
  let end = o.end || null, you = o.endYou || null, now = finite(o.serverNow) ? o.serverNow : null;
  const held = !!o.held;
  const onDone = typeof o.onDone === 'function' ? o.onDone : () => host.screen.leaveFight('card');
  const calm = !!(host && typeof host.motionOk === 'function' && !host.motionOk());
  const mine = new Set();   // handles blocked from this card (bay.js cc:wbblocked)
  const offs = [];
  const on = (t, type, fn, opt) => { t.addEventListener(type, fn, opt); offs.push(() => t.removeEventListener(type, fn, opt)); };
  let Q = null, closed = false, done = false, shownNext = null;

  const card = () => (end && end.card && typeof end.card === 'object' ? end.card : null);
  const rows = () => { const c = card(); return c && Array.isArray(c.rows) ? c.rows.filter((r) => Array.isArray(r) && typeof r[0] === 'string') : []; };
  const escaped = () => !!end && end.kind === 'escape';
  const blocked = () => {
    const s = new Set(mine);
    if (you && Array.isArray(you.blocked)) for (const h of you.blocked) if (typeof h === 'string') s.add(h);
    return s;
  };
  const keyOf = (h) => f.ev + ':' + f.arena + ':' + h;
  // the name a row shows, and whether it is a name at all (pmOpen's anon)
  const nameOf = (r, bl) => {
    if (r[0] !== f.you.h && bl.has(r[0])) return { text: TEXT.blocked, anon: true };
    return typeof r[1] === 'string' && r[1] ? { text: r[1], anon: false } : { text: TEXT.noName, anon: true };
  };

  // Your numbers: endYou's, or your row's until endYou comes.
  function yours() {
    const c = card(), rs = rows(), r = rs.find((x) => x[0] === f.you.h) || null, u = you || {};
    const pick = (a, b) => (finite(a) ? a : finite(b) ? b : null);
    const bp = pick(u.shareBp, r && r[3]);
    return {
      rank: pick(u.rank, r && r[4]), of: pick(u.of, c && c.players), dmg: pick(u.dmg, r && r[2]), bp,
      credit: typeof u.credit === 'boolean' ? u.credit : !escaped() && bp !== null && bp >= 100,
    };
  }

  function nextText() {
    const c = card();
    return hhmmss(Math.ceil(Math.max(0, c.nextAt - now) / 1000));
  }

  function headHTML() {
    const c = card(), x = escaped();
    const bb = bossBar(f, end && finite(end.at) ? end.at : now);
    const lc = bb.color, A = ARENAS[f.arenaId], L = LEVELS[bb.lv] || LEVELS[1];
    let h = '<div class="sch"><div class="res"><div class="stamp ' + (x ? 'lose' : 'win') + '"><span class="sw">' + (x ? TEXT.escaped : TEXT.defeated) + '</span>';
    if (c) h += '<small>' + (x ? TEXT.away(finite(c.bossPct) ? c.bossPct : 0) : TEXT.allDown(finite(c.players) ? c.players : rows().length)) + '</small>';
    h += '</div><div class="who"><span class="bn">' + esc(bb.name) + '</span>'
      + '<b class="lvb' + (bb.fused ? ' mega' : '') + '" style="--lc:' + lc + '">' + (bb.fused ? 'MEGA' : 'LVL ' + bb.lv) + '</b>'
      + '<svg class="pips" viewBox="0 0 46 10" aria-hidden="true">' + pips(bb.lv, lc) + '</svg>'
      + '<span class="lw" style="--lc:' + lc + '">' + L.word + '</span>'
      + (A ? '<span class="dim">' + esc(A.name) + '</span>' : '')
      + (c && finite(c.secs) ? '<span class="dim">' + TEXT.fight + ' ' + mmss(c.secs) + '</span>' : '')
      + '</div></div>';
    if (x && c && finite(c.nextAt) && finite(now)) { shownNext = nextText(); h += '<div class="side"><span class="nxt">' + TEXT.next + ' <b>' + shownNext + '</b></span></div>'; }
    return h + '</div>';
  }

  const tile = (k, v) => '<div class="tile"><span class="k">' + k + '</span><span class="v">' + v + '</span></div>';
  function mineHTML() {
    const m = yours(), x = escaped(), u = you || {};
    const s = m.bp === null ? null : sharePct(m.bp);
    const note = s === null ? '' : x ? (m.bp >= 100 ? TEXT.noteWould(s) : TEXT.noteUnder(s)) : TEXT.noteDefeat(s);
    const best = finite(u.bestStreak) ? ' <em>' + TEXT.best(u.bestStreak) + '</em>' : '';
    return '<div class="hero">'
      + '<div class="tile rank"><span class="k">' + TEXT.rank + '</span><span class="v">' + (m.rank === null ? TEXT.none : ordinal(m.rank))
        + (m.of !== null && m.of > 0 ? ' <small>' + TEXT.of + ' ' + m.of + '</small>' : '') + '</span></div>'
      + '<div class="tile dd"><span class="k">' + TEXT.dmg + '</span><span class="v">' + whole(m.dmg) + (s === null ? '' : ' <small>' + s + '%</small>') + '</span></div>'
      + '<div class="tile kc ' + (m.credit ? 'yes' : 'no') + '"><span class="k">' + TEXT.kc + '</span><span class="v">' + (m.credit ? SVG_YES : x ? SVG_ESCAPE : SVG_NO)
        + '<span>' + (m.credit ? TEXT.yes : TEXT.no) + '</span></span></div>'
      + '</div>'
      + (note ? '<p class="kcnote">' + note + '</p>' : '')
      + '<div class="grid2">' + tile(TEXT.time, finite(u.secs) ? mmss(u.secs) : TEXT.none) + tile(TEXT.weak, count(u.weak)) + tile(TEXT.volleys, count(u.volleys))
      + tile(TEXT.minions, count(u.minions)) + tile(TEXT.deaths, count(u.deaths)) + tile(TEXT.streak, (finite(u.streak) ? TEXT.days(u.streak) : TEXT.none) + best) + '</div>';
  }

  // A row: rank, name, damage bar, damage, share. Yours is highlighted with
  // the YOU tag and is not a button; everyone else's opens the player menu.
  function rowHTML(r, top, bl, pin) {
    const me = r[0] === f.you.h, nm = nameOf(r, bl), share = finite(r[3]) ? r[3] : 0;
    const w = top > 0 ? Math.max(0, Math.min(100, (share / top) * 100)) : 0;
    const cells = '<span class="rk">' + (finite(r[4]) ? r[4] : '') + '</span>'
      + '<span class="nm"><span>' + esc(nm.text) + '</span>' + (me ? '<b class="tag me">' + TEXT.you + '</b>' : '') + '</span>'
      + '<span class="bar"><i style="width:' + w.toFixed(1) + '%"></i></span><span class="dm">' + whole(r[2]) + '</span><span class="sh">' + sharePct(share) + '%</span>';
    const cls = 'prow' + (me ? ' me' : '') + (share < 100 ? ' low' : '');
    if (pin) return '<div class="' + cls + ' pin" aria-hidden="true" hidden>' + cells + '</div>';
    if (me) return '<div class="' + cls + '" data-h="' + esc(r[0]) + '" data-me>' + cells + '</div>';
    return '<button class="' + cls + '" type="button" aria-haspopup="dialog" data-h="' + esc(r[0]) + '" data-pmenu="' + esc(keyOf(r[0])) + '" data-pmkind="wb" data-pmname="' + esc(nm.text) + '"'
      + (nm.anon ? ' data-pmanon="1"' : '') + (r[5] === 1 ? ' data-pmnoblk="1"' : '') + '>' + cells + '</button>';
  }
  function boardHTML() {
    const rs = rows(), c = card(), bl = blocked(), me = rs.find((r) => r[0] === f.you.h);
    const top = rs.reduce((m, r) => (finite(r[3]) && r[3] > m ? r[3] : m), 0);
    return '<div class="board"><div class="bh"><span class="all">' + TEXT.all(c && finite(c.players) ? c.players : rs.length) + '</span><span class="hr">' + TEXT.damage + '</span><span class="hr">' + TEXT.share + '</span></div>'
      + '<p class="hint">' + TEXT.hint + '</p>'
      + '<div class="list" tabindex="0" aria-label="' + TEXT.list + '">' + rs.map((r) => rowHTML(r, top, bl, false)).join('') + '</div>'
      + (me ? rowHTML(me, top, bl, true) : '') + '</div>';
  }
  // The achievements this fight earned you, in the table's order (2.14).
  function achHTML() {
    const ids = you && Array.isArray(you.achievements) ? you.achievements : [];
    const got = ACHIEVEMENTS.filter((a) => ids.includes(a[0]));
    if (!got.length) return '';
    return '<span class="k">' + TEXT.ach + '</span><div class="achrow">'
      + got.map((a) => '<div class="ach">' + ACH_ICON[ACH_KIND[a[0]]] + '<div class="tx"><b>' + esc(a[1]) + '</b><span>' + esc(a[2]) + '</span></div></div>').join('') + '</div>';
  }

  // A number too wide for its tile (a six-figure damage, 23rd, a streak in
  // days beside its label) steps its size down until it and its label fit,
  // never under 12 px (the HUD's floor).
  function fit() {
    for (const t of Q.sc.querySelectorAll('.hero .tile, .grid2 .tile')) {
      const k = t.querySelector('.k'), v = t.querySelector('.v');
      v.style.fontSize = '';
      const base = parseFloat(getComputedStyle(v).fontSize);
      const over = () => v.scrollWidth > v.clientWidth + 0.5 || k.scrollWidth > k.clientWidth + 0.5;
      for (let s = 0.94; over() && base * s >= 12; s -= 0.06) v.style.fontSize = (base * s).toFixed(2) + 'px';
    }
    more();
  }
  // Your row's copy shows at the bottom of the list whenever your row has
  // scrolled out of it (above or below).
  function pinCheck() {
    if (!Q || !Q.pin || !Q.me) return;
    const lb = Q.list.getBoundingClientRect(), mb = Q.me.getBoundingClientRect();
    const out = mb.top > lb.bottom - 3 || mb.bottom < lb.top + 3;
    if (Q.pin.hidden !== !out) Q.pin.hidden = !out;
  }
  // more achievements than the row holds: its edge fades until the last is in view
  function more() {
    const r = Q && Q.sc.querySelector('.achrow');
    if (r) r.classList.toggle('more', r.scrollLeft + r.clientWidth < r.scrollWidth - 1);
  }
  function query() {
    const $ = (s) => el.querySelector(s);
    Q = { sc: $('.sc'), list: $('.list'), me: $('.list .prow.me'), pin: $('.prow.pin'), nxt: $('.nxt b'), mine: $('.mine'), go: $('.go') };
  }
  function paint() {
    const keep = Q && Q.list ? Q.list.scrollTop : 0;
    el.innerHTML = '<div class="sc" role="dialog" aria-modal="true" aria-label="' + TEXT.label + '" tabindex="-1">' + headHTML()
      + '<div class="scb"><div class="mine">' + mineHTML() + '</div>' + boardHTML() + '</div>'
      + '<div class="scf">' + achHTML() + '<button class="go" type="button"><span>' + (held ? TEXT.back : TEXT.cont) + '</span>' + SVG_PLAY + '</button></div></div>';
    query();
    if (keep) Q.list.scrollTop = keep;
    fit();
    pinCheck();
  }
  // endYou after the card is up: your numbers, the achievements and the names
  // (its blocked list) change in place, so the list keeps where it was.
  function paintYou() {
    Q.mine.innerHTML = mineHTML();
    for (const n of Q.sc.querySelectorAll('.scf > .k, .scf > .achrow')) n.remove();
    Q.go.insertAdjacentHTML('beforebegin', achHTML());
    rename();
    fit();
  }
  function rename() {
    const bl = blocked(), by = new Map(rows().map((r) => [r[0], r]));
    for (const b of Q.list.querySelectorAll('button.prow[data-h]')) {
      const r = by.get(b.dataset.h);
      if (!r) continue;
      const nm = nameOf(r, bl), span = b.querySelector('.nm span');
      if (span.textContent !== nm.text) span.textContent = nm.text;
      b.dataset.pmname = nm.text;
      if (nm.anon) b.dataset.pmanon = '1'; else delete b.dataset.pmanon;
    }
  }

  const el = document.createElement('div');
  el.className = 'wbc' + (calm ? ' calm' : '');
  const parent = (host && host.canvas && typeof host.canvas.closest === 'function' && host.canvas.closest('.screen')) || document.body;
  paint();
  parent.appendChild(el);
  fit();
  pinCheck();
  try { Q.sc.focus({ preventScroll: true }); } catch { /* an old engine: the card works without it */ }
  // scroll does not bubble: one listener in the capture phase serves every list a repaint makes
  on(el, 'scroll', () => { pinCheck(); more(); }, { capture: true, passive: true });
  on(window, 'resize', () => { if (Q) { fit(); pinCheck(); } });
  on(el, 'click', (e) => {
    const g = e.target && e.target.closest ? e.target.closest('.go') : null;
    if (!g || done || closed) return;
    done = true;
    onDone();
  });
  // a Block sent from this card (bay.js, once the server has said yes)
  on(document, 'cc:wbblocked', (e) => {
    const k = e && e.detail && e.detail.key, p = typeof k === 'string' ? parseKey(k) : null;
    if (!p || p.ev !== f.ev || p.arena !== f.arena || closed) return;
    mine.add(p.h);
    rename();
  });

  return {
    el,
    close() {
      if (closed) return;
      closed = true;
      for (const off of offs.splice(0)) { try { off(); } catch { /* already gone */ } }
      el.remove();
    },
    update(p = {}) {
      if (closed || !p) return;
      if (p.endYou !== undefined) you = p.endYou || null;
      if (p.end && p.end !== end) { end = p.end; paint(); return; }
      if (p.endYou !== undefined) paintYou();
    },
    tick(serverNow) {
      if (closed || !finite(serverNow)) return;
      now = serverNow;
      if (!Q.nxt) return;
      const s = nextText();
      if (s !== shownNext) { shownNext = s; Q.nxt.textContent = s; }
    },
  };
}
