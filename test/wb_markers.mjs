// The World Boss edge markers (Plan C task C6; spec 2.4 item 13, 6.3, 6.12).
// Headless: public/wb/wb-markers.js is pure. chooseMarkers picks what gets a
// marker from world points and the fight camera; layoutMarkers puts each one
// on the view's border, clear of the HUD and of the others.
//
// The view and the camera are the approved preview's own marker check
// (.qa/p0/camera.mjs: 750 x 238.3 with the dock open, the camera on left lane
// 25 at mid-height, U 19.064), so the pinned tip of its boss case (740,
// 112.938) is pinned here too: task C8's check that the game's markers are
// the approved markers starts from the same numbers.
import assert from 'node:assert/strict';
import { chooseMarkers, layoutMarkers, labelRect, MARKER } from '../public/wb/wb-markers.js';
import { zBase, toScreen } from '../public/wb/wb-camera.js';
import { LEVELS, MEGA_COLOR, WB_FX, WB_FW, WB_H } from '../public/wb/wb-const.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not within ${eps} of ${b}`);
const VW = 750, VH = 238.3, U = 19.064, CX = VW / 2, CY = VH / 2;
const VIEW = { w: VW, h: VH };
const CAM = { cx: WB_FX - 0.851195 * WB_FW, cy: WB_H / 2, z: zBase(VW, VH), vw: VW, vh: VH };
// The world point the camera shows at view px (X, Y).
const W = (X, Y, cam = CAM) => ({ x: cam.cx + (X - VW / 2) / cam.z, y: cam.cy + (Y - VH / 2) / cam.z });
const run = (o, lay = {}) => layoutMarkers(chooseMarkers({ cam: CAM, view: VIEW, ...o }), { viewW: VW, viewH: VH, U, hud: [], ...lay });
const kinds = (L) => L.map((m) => m.kind);
// The weak spot at the approved check's boss point: the frame's middle, 0.45 of the way down.
const BOSS = Object.freeze({ x: WB_FX + 0.5 * WB_FW, y: WB_H / 2, weakX: WB_FX + 0.5 * WB_FW, weakY: 0.45 * WB_H, exposed: false, lv: 1, mega: false });
// The marker's square, worked out here and not taken from the module: a
// size x size square whose centre lies size / 2 back from the tip along the
// pointing direction (the approved check's boxOf).
const boxOf = (m) => {
  const cx = m.x - m.size / 2 * Math.cos(m.ang), cy = m.y - m.size / 2 * Math.sin(m.ang);
  return { l: cx - m.size / 2, t: cy - m.size / 2, r: cx + m.size / 2, b: cy + m.size / 2 };
};
const apart = (a, b, g) => a.r + g <= b.l + 1e-9 || b.r + g <= a.l + 1e-9 || a.b + g <= b.t + 1e-9 || b.b + g <= a.t + 1e-9;
const inside = (r) => r.l >= -1e-9 && r.t >= -1e-9 && r.r <= VW + 1e-9 && r.b <= VH + 1e-9;
const rectsOf = (m) => (m.label ? [boxOf(m), labelRect(m)] : [boxOf(m)]);

t('the boss gets a marker only while its weak spot is out of view', () => {
  const L = run({ boss: BOSS });
  assert.deepEqual(kinds(L), ['boss']);
  // The approved check's M2: where the line from the view's centre to the
  // weak spot meets the right border, 10 px inside it.
  near(L[0].x, 740, 0.01, 'tip x'); near(L[0].y, 112.938, 0.01, 'tip y');
  // (the approved projection, task C8: x as toScreen gives it, y in the
  // fitted frame's heights, toScreen's y scaled by 402 x 12,000 / (874 x 5,520))
  const q = toScreen(CAM, VIEW, BOSS.weakX, BOSS.weakY), qy = CY + (q.y - CY) * (402 * 12000) / (874 * 5520);
  near(L[0].ang, Math.atan2(qy - L[0].y, q.x - L[0].x), 1e-12, 'it points at the weak spot');
  // The body in view, the weak spot out of it: the marker stays.
  const body = W(700, CY);
  assert.deepEqual(kinds(run({ boss: { ...BOSS, x: body.x, y: body.y } })), ['boss'], 'body in view, weak spot out');
  // The weak spot in view, the body far out of it: no marker.
  const ws = W(600, 100);
  assert.deepEqual(run({ boss: { ...BOSS, weakX: ws.x, weakY: ws.y } }), [], 'weak spot in view');
  // Each half holds the rule on its own: chooseMarkers picks nothing in
  // view, and layoutMarkers places nothing in view.
  assert.deepEqual(chooseMarkers({ cam: CAM, view: VIEW, boss: { ...BOSS, weakX: ws.x, weakY: ws.y } }), [], 'chooseMarkers: in view');
  assert.deepEqual(layoutMarkers([{ kind: 'boss', x: 600, y: 100, color: '#3ce88f', label: null, gold: false, pulse: false }],
    { viewW: VW, viewH: VH, U, hud: [] }), [], 'layoutMarkers: in view');
  // Just past the top border: a marker on the top edge.
  const up = W(CX, -6);
  const top = run({ boss: { ...BOSS, weakX: up.x, weakY: up.y } });
  assert.deepEqual(kinds(top), ['boss'], 'weak spot above the view');
  near(top[0].y, MARKER.INSET, 1e-9, 'its tip 10 px inside the top border');
});

t("a MEGA boss's marker is lilac and an exposed weak spot adds the gold dot", () => {
  for (let lv = 1; lv <= 5; lv++) {
    const m = run({ boss: { ...BOSS, lv } })[0];
    assert.equal(m.color, LEVELS[lv].color, 'level ' + lv + ' colour');
    assert.equal(m.gold, false, 'no gold dot while the weak spot is closed');
    assert.equal(run({ boss: { ...BOSS, lv, mega: true } })[0].color, MEGA_COLOR, 'level ' + lv + ' MEGA');
  }
  assert.equal(MEGA_COLOR, '#c9a6ff');
  const open = run({ boss: { ...BOSS, lv: 3, mega: true, exposed: true } })[0];
  assert.deepEqual([open.color, open.gold], ['#c9a6ff', true], 'MEGA and exposed');
  assert.equal(run({ boss: { ...BOSS, exposed: true } })[0].gold, true, 'exposed before the merge');
  // Only the boss's marker ever carries the dot.
  const off = W(1300, CY);
  const all = run({ boss: { ...BOSS, exposed: true }, you: { ...off, covered: false }, squad: [{ ...off, name: 'RAVEN' }], minions: [{ ...W(900, CY), color: '#a1a1a1' }] });
  assert.deepEqual(all.filter((m) => m.gold).map((m) => m.kind), ['boss']);
});

t('the nearest three minions on an edge, none beyond one view width', () => {
  const COL = ['#a1a1a1', '#a2a2a2', '#a3a3a3', '#a4a4a4', '#a5a5a5'];
  // Five off the right edge, given farthest first: the nearest three are kept.
  const right = [1100, 1000, 900, 800, 760].map((X, i) => ({ ...W(X, CY), color: COL[4 - i] }));
  const L = run({ minions: right });
  assert.deepEqual(kinds(L), ['minion', 'minion', 'minion']);
  assert.deepEqual(L.map((m) => m.color), COL.slice(0, 3), 'the three nearest, nearest first');
  assert.ok(L.every((m) => Math.abs(m.x - (VW - MARKER.INSET)) < 1e-9), 'all on the right border');
  // 1.5 view widths past the edge: none.
  assert.deepEqual(run({ minions: [{ ...W(VW + 1.5 * VW, CY), color: '#a6a6a6' }] }), [], '1.5 view widths out');
  // Within one view width it counts (0.98 of a width past the edge).
  assert.equal(run({ minions: [{ ...W(VW + 0.98 * VW, CY), color: '#a6a6a6' }] }).length, 1, '0.98 view widths out');
  // Each edge has its own three: two more off the left edge are both kept.
  const left = [-10, -100].map((X) => ({ ...W(X, CY), color: '#b0b0b0' }));
  const both = run({ minions: [...right, ...left] });
  assert.deepEqual([both.length, both.filter((m) => m.x > CX).length, both.filter((m) => m.x < CX).length], [5, 3, 2]);
  // A minion in view gets none.
  assert.deepEqual(chooseMarkers({ cam: CAM, view: VIEW, minions: [{ ...W(500, CY), color: '#a6a6a6' }] }), []);
});

t('squad mates carry their callsign at 12 px or more', () => {
  const L = run({ squad: [{ ...W(1300, 60), name: 'RAVEN' }, { ...W(-400, 200), name: 'K9' }] });
  assert.deepEqual([kinds(L), L.map((m) => m.label)], [['squad', 'squad'], ['RAVEN', 'K9']]);
  assert.ok(MARKER.LABEL_PX >= 12, 'the label font is ' + MARKER.LABEL_PX + ' px');
  for (const m of L) {
    const r = labelRect(m), b = boxOf(m);
    assert.ok(r.px >= 12 && r.b - r.t >= 12, m.label + ': label ' + r.px + ' px in a ' + (r.b - r.t) + ' px box');
    // An upper estimate of a bold capital's width, so the drawn word fits.
    assert.ok(r.r - r.l >= m.label.length * 0.6 * r.px, m.label + ': label wide enough');
    assert.ok(inside(r), m.label + ': label inside the view');
    assert.ok(apart(r, b, MARKER.GAP), m.label + ': label 4 px clear of its own chevron');
    // On the inward side: left of a chevron on the right edge, right of one on the left.
    assert.ok(m.x > CX ? r.r <= b.l : r.l >= b.r, m.label + ': label on the inward side');
  }
  // A squad mate in view gets none.
  assert.deepEqual(chooseMarkers({ cam: CAM, view: VIEW, squad: [{ ...W(300, CY), name: 'RAVEN' }] }), []);
  // Only a squad mate's marker carries a word.
  assert.equal(labelRect(run({ boss: BOSS })[0]), null);
});

t('strangers never get a marker', () => {
  const X = 1300, Y = CY;
  const items = [
    { kind: 'stranger', x: X, y: Y, color: '#dfe5f2', label: 'NOBODY', gold: false, pulse: false },
    { kind: 'squad', x: X, y: Y, color: '#dfe5f2', label: 'RAVEN', gold: false, pulse: false },
    { kind: 'constructor', x: X, y: Y, color: '#dfe5f2', label: 'X', gold: false, pulse: false },
    { kind: '__proto__', x: X, y: Y, color: '#dfe5f2', label: 'Y', gold: false, pulse: false },
  ];
  const L = layoutMarkers(items, { viewW: VW, viewH: VH, U, hud: [] });
  assert.deepEqual([kinds(L), L.map((m) => m.label)], [['squad'], ['RAVEN']]);
  // chooseMarkers has no input for strangers and makes only the four kinds.
  const off = W(1300, CY);
  const all = chooseMarkers({ cam: CAM, view: VIEW, you: { ...off, covered: true }, boss: BOSS, squad: [{ ...off, name: 'RAVEN' }],
    minions: [{ ...W(900, CY), color: '#a1a1a1' }], strangers: [{ ...off, name: 'NOBODY' }], tanks: [{ ...off, name: 'NOBODY' }] });
  assert.deepEqual(kinds(all), ['you', 'boss', 'squad', 'minion']);
});

t('markers keep clear of the HUD and of each other', () => {
  // Five squad mates projecting to one border point, a HUD rectangle over it.
  const hud = [{ l: 600, t: 100, r: 750, b: 140 }];
  const at = W(1300, CY);
  const L = run({ squad: ['A1', 'B2', 'C3', 'D4', 'E5'].map((name) => ({ ...at, name })) }, { hud });
  assert.equal(L.length, 5, 'all five placed');
  const rs = L.flatMap(rectsOf);
  for (const r of rs) {
    assert.ok(apart(r, hud[0], 0), 'a marker overlaps the HUD: ' + JSON.stringify(r));
    assert.ok(apart(r, hud[0], MARKER.GAP), 'a marker within 4 px of the HUD: ' + JSON.stringify(r));
    assert.ok(inside(r), 'a marker outside the view: ' + JSON.stringify(r));
  }
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) assert.ok(apart(rs[i], rs[j], 4), 'two markers closer than 4 px: ' + i + ', ' + j);
  // The tips stay on the inset border and still point at the squad mate.
  const q = toScreen(CAM, VIEW, at.x, at.y);
  for (const m of L) {
    assert.ok(Math.abs(m.x - (VW - 10)) < 1e-9 || Math.abs(m.y - 10) < 1e-9 || Math.abs(m.y - (VH - 10)) < 1e-9, 'tip on the inset border');
    near(m.ang, Math.atan2(q.y - m.y, q.x - m.x), 1e-12, 'pointing at the squad mate');
  }
  // Priority YOU, boss, squad, minions: given in reverse order at one
  // point, YOU keeps the line's own point and the others move clear of it.
  const items = chooseMarkers({ cam: CAM, view: VIEW, you: { ...at, covered: false }, boss: { ...BOSS, weakX: at.x, weakY: at.y },
    squad: [{ ...at, name: 'RAVEN' }], minions: [{ ...W(1100, CY), color: '#a1a1a1' }] });
  const P = layoutMarkers(items.slice().reverse(), { viewW: VW, viewH: VH, U, hud: [] });
  assert.deepEqual(kinds(P), ['you', 'boss', 'squad', 'minion']);
  near(P[0].x, VW - 10, 1e-9, 'YOU tip x'); near(P[0].y, CY, 1e-9, 'YOU tip y');
  const ps = P.flatMap(rectsOf);
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) assert.ok(apart(ps[i], ps[j], 4), 'priority set: two markers closer than 4 px');
});

t('sizes follow the tank height', () => {
  const lay = { viewW: VW, viewH: VH, U: 19.04, hud: [] };
  const L = layoutMarkers(chooseMarkers({ cam: CAM, view: VIEW, boss: BOSS, you: { ...W(-300, CY), covered: false },
    squad: [{ ...W(CX, 400), name: 'RAVEN' }], minions: [{ ...W(1000, 40), color: '#a1a1a1' }] }), lay);
  assert.deepEqual(kinds(L), ['you', 'boss', 'squad', 'minion']);
  for (const m of L) {
    near(m.size, m.kind === 'minion' ? 12.38 : 16.18, 0.01, m.kind + ' size');
    assert.equal(m.alpha, 0.85, m.kind + ' alpha');
  }
  // At the 874 x 402 view's U, the same fractions.
  const big = layoutMarkers([{ kind: 'boss', x: 2000, y: 201, color: '#3ce88f', label: null, gold: false, pulse: false },
    { kind: 'minion', x: -50, y: 201, color: '#a1a1a1', label: null, gold: false, pulse: false }], { viewW: 874, viewH: 402, U: 32.16, hud: [] });
  near(big[0].size, 0.85 * 32.16, 1e-9, 'boss at U 32.16'); near(big[1].size, 0.65 * 32.16, 1e-9, 'minion at U 32.16');
});

t('the YOU marker pulses while a warning marker covers your tank', () => {
  const off = W(-300, 180);
  const a = run({ you: { ...off, covered: true } }), b = run({ you: { ...off, covered: false } });
  assert.deepEqual([kinds(a), a[0].pulse, a[0].color], [['you'], true, '#ff3b30'], 'covered: red, pulsing');
  assert.deepEqual([kinds(b), b[0].pulse, b[0].color], [['you'], false, '#54c8ff'], 'not covered: the YOU cyan, steady');
  // Only YOU ever pulses.
  const all = run({ you: { ...off, covered: true }, boss: BOSS, squad: [{ ...W(1300, CY), name: 'RAVEN' }], minions: [{ ...W(900, 60), color: '#a1a1a1' }] });
  assert.deepEqual(all.filter((m) => m.pulse).map((m) => m.kind), ['you']);
  // Your tank in view: no YOU marker, covered or not.
  for (const covered of [true, false]) assert.deepEqual(chooseMarkers({ cam: CAM, view: VIEW, you: { ...W(200, 150), covered } }), []);
});

t('none during the merge, replay, finale and escape', () => {
  const off = W(1300, CY);
  const o = { you: { ...W(-300, CY), covered: true }, boss: BOSS, squad: [{ ...off, name: 'RAVEN' }], minions: [{ ...W(900, 60), color: '#a1a1a1' }] };
  assert.equal(run(o).length, 4, 'four markers in the fight');
  assert.deepEqual(chooseMarkers({ cam: CAM, view: VIEW, ...o, suppressed: true }), []);
  assert.deepEqual(run({ ...o, suppressed: true }), []);
  // Pure: the same input gives the same output and is left as it was.
  const j = JSON.stringify(o);
  assert.equal(JSON.stringify(run(o)), JSON.stringify(run(o)));
  assert.equal(JSON.stringify(o), j);
});

process.exit(failed ? 1 : 0);
