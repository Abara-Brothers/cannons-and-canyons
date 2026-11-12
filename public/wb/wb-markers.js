// The World Boss edge markers (spec 2.4 item 13, 6.3, 6.12; Plan C, task C6).
//
// Why they exist: the widened arena is three to four times wider than a
// phone shows at the approved scale, so the camera pans along it (answer 58)
// and whatever matters out of view gets a small hand-drawn chevron at the
// view's edge, pointing to it: the boss while its weak spot (what players aim
// at) is out of view, in its level colour or MEGA lilac after the merge, with
// a gold dot while the weak spot is exposed; the nearest three minions on
// each edge within one view width of it; each squad mate with its callsign;
// and your own tank whenever it is out of view (you panned away, or the
// camera is following your shell), red and pulsing while a warning marker
// covers it.
//
// Markers are never tappable, because one finger aims from anywhere on the
// screen (B4): nothing here is a hit target, and nothing may ever make one.
// Strangers never get a marker (answer 61: strangers are unnamed, and 49
// arrows would bury the four that matter), so there is no input for them,
// and layoutMarkers drops any kind but the four it knows. There are none
// during the merge, the replay, the finale or the escape (the caller says so
// with `suppressed`): there is nothing to fire at or dodge then.
//
// The rules are the approved preview's (its WB_CAMERA.markers, Plan P's
// P10), split in two so the renderer can choose once and lay out against the
// live HUD: each marker's tip sits where the line from the view's centre to
// the object meets the view's border, 10 px inside it, and is then slid along
// that inset border, 1 px at a time and nearest first, until its square (and
// a squad mate's callsign) is inside the view and 4 px clear of every HUD
// rectangle and of every marker placed before it, in the priority YOU, the
// boss, squad mates (in the order given), minions (nearest first). A marker
// with no room anywhere is left out rather than drawn over another. Task C8
// checks that these markers land within 0.5 px of the approved ones; when
// they differ, the approved behaviour wins and this file changes.
//
// It is pure: no DOM, no clock, no random number, no global, no drawing.
// Every function reads only its arguments and changes none of them. The look
// (a notched chevron with a dark rim, the gold dot, the 12 px callsign, the
// YOU marker's gentle 1 Hz pulse, steady under reduced motion) is the
// hand-off's WB_CAMERA.drawMarkers; a marker's `gold` is what that function
// calls `dot`, and `pulse` is true while your tank is covered, the drawer
// holding it steady when motion is reduced (spec 6.12: a steady red tint).
//
// Units: world points are the fight's world units; everything else is the
// view's css px, (0, 0) at its top-left, as the camera's toScreen gives them.
//
// Exports:
//   MARKER       the numbers (inset, gap, alpha, sizes in U, per-edge count, label font)
//   chooseMarkers({you, boss, squad, minions, cam, view, suppressed}) -> items
//       you {x, y, covered}; boss {x, y, weakX, weakY, exposed, lv, mega};
//       squad [{x, y, name}]; minions [{x, y, color}]; cam the fight camera,
//       view {w, h}; items [{kind, x, y, color, label, gold, pulse}], x and y
//       the object's own view px, kind 'you' | 'boss' | 'squad' | 'minion'
//   layoutMarkers(items, {viewW, viewH, U, hud}) ->
//       [{kind, x, y, ang, size, color, label, alpha, gold, pulse}]
//       x and y the tip, ang the pointing direction (radians, toward the
//       object), size the chevron's height in px; hud [{l, t, r, b}] in px
//   labelRect(marker) -> {l, t, r, b, align, px} | null   a callsign's box
import { LEVELS, MEGA_COLOR } from './wb-const.js';
import { toScreen } from './wb-camera.js';

export const MARKER = Object.freeze({
  INSET: 10,            // a marker's tip sits 10 px inside the view's border
  GAP: 4,               // markers keep 4 px from each other and from the HUD
  ALPHA: 0.85,          // markers are 85% opaque
  SIZE: 0.85,           // a chevron is 0.85 U tall (16 px with the dock open)
  MINION_SIZE: 0.65,    // a minion's, 0.65 U
  MINIONS_PER_EDGE: 3,  // the nearest three minions on each edge
  LABEL_PX: 12,         // squad callsigns, 12 px (no word below 12 px)
  LABEL_EM: 0.66,       // a callsign's width per character, an upper estimate for bold capitals
});
// The approved colours: YOU in the YOU chip's cyan, red (the warning
// markers' red) while a warning marker covers your tank, squad mates in a
// light neutral. None reaches pure white (the comfort rule).
const COLORS = Object.freeze({ you: '#54c8ff', warn: '#ff3b30', squad: '#dfe5f2' });
// A boss level outside 1-5 keeps the approved preview's fallback, EXTREME's
// red, so the boss never loses its marker over a bad frame.
const BOSS_FALLBACK = '#ff4b4b';
// The only kinds there are, in their priority order. A Map, so a kind such
// as 'constructor' or '__proto__' never matches an object's own machinery.
const PRIORITY = new Map([['you', 0], ['boss', 1], ['squad', 2], ['minion', 3]]);

const finite = Number.isFinite;

// The view's inset border: its four sides 10 px inside the view, its
// perimeter P, and the view's centre the lines start from. A view too small
// to hold an inset border (a hidden stage measures 0 x 0) has no markers.
function border(vw, vh) {
  if (!finite(vw) || !finite(vh) || vw <= 2 * MARKER.INSET || vh <= 2 * MARKER.INSET) return null;
  const L = MARKER.INSET, R = vw - MARKER.INSET, T = MARKER.INSET, B = vh - MARKER.INSET, w = R - L, h = B - T;
  return { vw, vh, cx: vw / 2, cy: vh / 2, L, R, T, B, w, h, P: 2 * (w + h) };
}
// Out of view: past any side of the view itself (not the inset border).
const away = (g, X, Y) => X < 0 || X > g.vw || Y < 0 || Y > g.vh;
// Where the line from the centre to (X, Y) meets the inset border: the
// point, its edge and its distance p along the border, clockwise from the
// top-left corner.
function hit(g, X, Y) {
  const dx = X - g.cx, dy = Y - g.cy;
  const tx = dx > 0 ? (g.R - g.cx) / dx : dx < 0 ? (g.L - g.cx) / dx : Infinity;
  const ty = dy > 0 ? (g.B - g.cy) / dy : dy < 0 ? (g.T - g.cy) / dy : Infinity;
  if (tx <= ty) {
    const y = g.cy + tx * dy;
    return dx > 0 ? { x: g.R, y, edge: 'right', p: g.w + (y - g.T) } : { x: g.L, y, edge: 'left', p: 2 * g.w + g.h + (g.B - y) };
  }
  const x = g.cx + ty * dx;
  return dy > 0 ? { x, y: g.B, edge: 'bottom', p: g.w + g.h + (g.R - x) } : { x, y: g.T, edge: 'top', p: x - g.L };
}
// The point at distance p along the inset border (any p, wrapped).
function pointAt(g, p) {
  p = ((p % g.P) + g.P) % g.P;
  if (p <= g.w) return { x: g.L + p, y: g.T };
  if (p <= g.w + g.h) return { x: g.R, y: g.T + (p - g.w) };
  if (p <= 2 * g.w + g.h) return { x: g.R - (p - g.w - g.h), y: g.B };
  return { x: g.L, y: g.B - (p - 2 * g.w - g.h) };
}
// The size square behind a tip: its centre lies size / 2 back along the
// pointing direction, so the chevron's point touches the tip.
function boxAt(x, y, ang, s) {
  const cx = x - s / 2 * Math.cos(ang), cy = y - s / 2 * Math.sin(ang);
  return { l: cx - s / 2, t: cy - s / 2, r: cx + s / 2, b: cy + s / 2 };
}
// A callsign sits on the chevron's inward side (level with it on a side
// edge, below or above it on the top or bottom edge), so it never runs along
// the border into the next marker.
function labelAt(box, ang, text) {
  const lw = Math.ceil(text.length * MARKER.LABEL_EM * MARKER.LABEL_PX) + 2, lh = MARKER.LABEL_PX + 4;
  const c = Math.cos(ang), s = Math.sin(ang), mx = (box.l + box.r) / 2, my = (box.t + box.b) / 2;
  if (Math.abs(c) >= Math.abs(s)) {
    const l = c > 0 ? box.l - MARKER.GAP - lw : box.r + MARKER.GAP;
    return { l, t: my - lh / 2, r: l + lw, b: my + lh / 2, align: c > 0 ? 'right' : 'left', px: MARKER.LABEL_PX };
  }
  const t = s > 0 ? box.t - MARKER.GAP - lh : box.b + MARKER.GAP;
  return { l: mx - lw / 2, t, r: mx + lw / 2, b: t + lh, align: 'center', px: MARKER.LABEL_PX };
}
const apart = (a, b) => a.r + MARKER.GAP <= b.l || b.r + MARKER.GAP <= a.l || a.b + MARKER.GAP <= b.t || b.b + MARKER.GAP <= a.t;
const rectOk = (r) => !!r && finite(r.l) && finite(r.t) && finite(r.r) && finite(r.b);

export function labelRect(m) {
  if (!m || typeof m.label !== 'string' || m.label === '') return null;
  return labelAt(boxAt(m.x, m.y, m.ang, m.size), m.ang, m.label);
}

// The approved projection (the hand-off's WB_CAMERA.markers): x as the
// camera's toScreen gives it, y in the fitted frame's heights, (y - cy) /
// 5,520 x fh x the zoom. The frame is 874:402 and the world 12,000:5,520, so
// that is toScreen's y scaled by 0.99990, a hundredth of a pixel at most; but
// the slide along the border moves a marker 1 px at a time, and a hundredth
// can decide the step, so the game projects as the approved camera does
// (task C8 holds the two within 0.5 px).
const Y_K = (402 * 12000) / (874 * 5520);

// ---- What gets a marker ------------------------------------------------------------
export function chooseMarkers({ you, boss, squad, minions, cam, view, suppressed } = {}) {
  if (suppressed) return [];
  if (!cam || !finite(cam.cx) || !finite(cam.cy) || !(cam.z > 0)) return [];
  const g = border(view ? view.w : cam.vw, view ? view.h : cam.vh);
  if (!g) return [];
  const v = { w: g.vw, h: g.vh };
  const at = (x, y) => { const q = toScreen(cam, v, x, y); return { x: q.x, y: v.h / 2 + (q.y - v.h / 2) * Y_K }; };
  const off = (q) => finite(q.x) && finite(q.y) && away(g, q.x, q.y);
  const out = [];
  const add = (kind, q, color, extra) => out.push({ kind, x: q.x, y: q.y, color, label: null, gold: false, pulse: false, ...extra });
  if (you) {
    const q = at(you.x, you.y), covered = !!you.covered;
    if (off(q)) add('you', q, covered ? COLORS.warn : COLORS.you, { pulse: covered });
  }
  if (boss) {
    // The marker is for the weak spot, what players aim at; the body's own
    // point stands in only when no weak spot is given.
    const weak = finite(boss.weakX) && finite(boss.weakY);
    const q = weak ? at(boss.weakX, boss.weakY) : at(boss.x, boss.y);
    const lv = LEVELS[boss.lv];
    const color = boss.mega ? MEGA_COLOR : lv && typeof lv === 'object' ? lv.color : BOSS_FALLBACK;
    if (off(q)) add('boss', q, color, { gold: !!boss.exposed });
  }
  for (const s of Array.isArray(squad) ? squad : []) {
    if (!s) continue;
    const q = at(s.x, s.y), name = s.name == null ? '' : String(s.name);
    if (off(q)) add('squad', q, COLORS.squad, { label: name === '' ? null : name });
  }
  // Minions out of view within one view width of the view's edge, the
  // nearest three on each edge, nearest first.
  const near = [];
  (Array.isArray(minions) ? minions : []).forEach((m, i) => {
    if (!m) return;
    const q = at(m.x, m.y);
    if (!off(q)) return;
    const d = Math.hypot(Math.max(0, -q.x, q.x - g.vw), Math.max(0, -q.y, q.y - g.vh));
    if (d <= g.vw) near.push({ m, q, d, i });
  });
  near.sort((a, b) => a.d - b.d || a.i - b.i);
  const perEdge = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const n of near) {
    const e = hit(g, n.q.x, n.q.y).edge;
    perEdge[e]++;
    if (perEdge[e] <= MARKER.MINIONS_PER_EDGE) add('minion', n.q, typeof n.m.color === 'string' ? n.m.color : COLORS.squad);
  }
  return out;
}

// ---- Where each marker goes --------------------------------------------------------
export function layoutMarkers(items, { viewW, viewH, U, hud } = {}) {
  const g = border(viewW, viewH);
  if (!g || !Array.isArray(items)) return [];
  const u = finite(U) && U > 0 ? U : 0;
  const huds = (Array.isArray(hud) ? hud : []).filter(rectOk);
  // Only the four kinds, only what is out of view, in priority order (the
  // given order kept within a kind: squad as given, minions nearest first).
  const list = items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => !!it && PRIORITY.has(it.kind) && finite(it.x) && finite(it.y) && away(g, it.x, it.y))
    .sort((a, b) => PRIORITY.get(a.it.kind) - PRIORITY.get(b.it.kind) || a.i - b.i);
  const inView = (r) => r.l >= 0 && r.t >= 0 && r.r <= g.vw && r.b <= g.vh;
  const placed = [], out = [];
  const clear = (r) => inView(r) && huds.every((h) => apart(r, h)) && placed.every((p) => apart(r, p));
  for (const { it } of list) {
    const size = (it.kind === 'minion' ? MARKER.MINION_SIZE : MARKER.SIZE) * u;
    const label = it.kind === 'squad' && typeof it.label === 'string' && it.label !== '' ? it.label : null;
    const h0 = hit(g, it.x, it.y);
    let spot = null;
    for (let k = 0; k <= Math.ceil(g.P / 2) && !spot; k++) {
      for (const d of k === 0 ? [0] : [k, -k]) {
        const tip = d === 0 ? h0 : pointAt(g, h0.p + d), ang = Math.atan2(it.y - tip.y, it.x - tip.x);
        const box = boxAt(tip.x, tip.y, ang, size), rects = label ? [box, labelAt(box, ang, label)] : [box];
        if (rects.every(clear)) { spot = { tip, ang, rects }; break; }
      }
    }
    if (!spot) continue;
    for (const r of spot.rects) placed.push(r);
    out.push({
      kind: it.kind, x: spot.tip.x, y: spot.tip.y, ang: spot.ang, size, color: it.color, label,
      alpha: MARKER.ALPHA, gold: it.kind === 'boss' && !!it.gold, pulse: it.kind === 'you' && !!it.pulse,
    });
  }
  return out;
}
