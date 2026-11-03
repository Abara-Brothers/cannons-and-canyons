// The World Boss boss script (spec 5.8; Plan C task C9; rulings C9-F1..F6,
// RL-6, RL-7, RL-40): public/wb/boss-script.js held to the approved modules'
// own poses.
//
// The oracle is test/fixtures/wb-pose-probe/<boss>.json, which
// tools/worldboss/pose-probe.mjs records from Plan P's P2 checkpoint of each
// approved module in headless Chrome: every frame of the views p1, p2, p3 and
// mega at 30 frames a second, normalised to the world scale (C9-F1), with the
// body, part and weak-spot frames the module's own rig draws (C9-F4), and the
// records that reproduce each view. This suite reads only committed files
// (RL-6) and runs headless, with no browser and no server.
//
// Bosses moved so far: Cratermaw (C9a). C9b-C9e add the Scorpion, the Hydra,
// Stormwing and the Warden to the boss-specific checks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as SCRIPT from '../public/wb/boss-script.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { ENTRANCE_MS, MERGE_MS, WB_FX, WB_FW, WB_H, BOSSES } from '../public/wb/wb-const.js';
import { WEAPONS } from '../server/worldboss/bosses.js';

const { createScript, applyRecord, poseAt, weakSpotAt, artPoseAt, reach, MOVES, PARTS } = SCRIPT;
let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };
const note = (m) => console.log('  note -- ' + m);

const MOVED = ['cratermaw'];
const fixture = (b) => JSON.parse(readFileSync(new URL(`./fixtures/wb-pose-probe/${b}.json`, import.meta.url), 'utf8'));
const CAM = JSON.parse(readFileSync(new URL('./fixtures/wb-pose-probe/cam-data.json', import.meta.url), 'utf8'));
const X = (x01) => WB_FX + x01 * WB_FW;
const OPEN = 1000000, START = OPEN + ENTRANCE_MS;
const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
const U01 = Math.min(WB_H * 0.08, WB_FW * 0.0368) / WB_H;     // one tank height, in frame heights
const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

// ---- The records that reproduce a view (the probe's timeline) -------------------------------
// The view's loop starts at T0 = startAt + T s, so the script's animation
// clock is the scene's own t. Before it: p1 one loop of the trundle with no
// record; p2 and p3 their phase 14 s earlier (its 2 s transition, then p2 one
// loop held and p3 its stand); mega the merge, 6 s before.
function viewRecords(view, V, size) {
  const T0 = START + V.T * 1000;
  const recs = [{ kind: 'size', size, at: OPEN }];
  if (view === 'p2' || view === 'p3') recs.push({ kind: 'phase', phase: V.phase, at: T0 - 14000 });
  if (view === 'mega') recs.push({ kind: 'mega', at: T0 - MERGE_MS });
  let id = 0;
  for (const r of V.timeline) {
    const markers = r.markers.map((m) => (m.k === 'strip' ? { k: 'strip', x0: X(m.x01[0]), x1: X(m.x01[1]) } : m.k === 'beam' ? { k: 'beam', x: X(m.x01), w: 600 } : { k: 'circle', x: X(m.x01), r: 500 }));
    const a = { id: ++id, weapon: r.weapon, t0: T0 + r.a * 1000, markerAt: T0 + r.a * 1000, impactAt: T0 + r.i * 1000, markers, seed: 1, targets: ['aa'] };
    if (r.lock != null) {
      a.track = [{ h: 'aa', lockAt: T0 + r.lock * 1000 }];
      recs.push({ kind: 'atk', a }, { kind: 'atk', a: { ...a, lockAt: T0 + r.lock * 1000 } });
    } else recs.push({ kind: 'atk', a });
  }
  recs.sort((p, q) => (p.kind === 'atk' ? p.a.t0 : p.at) - (q.kind === 'atk' ? q.a.t0 : q.at));
  return { T0, recs };
}
const scriptOf = (boss, recs) => { const s = createScript({ bossId: boss, seed: 7, openAt: OPEN }); for (const r of recs) applyRecord(s, r); return s; };

// a fixture row as {tau, a: art fields, d: derived}
function rows(V) {
  const nA = V.artCols.length;
  return V.rows.map((r) => {
    const a = {};
    V.artCols.forEach((c, j) => { if (r[1 + j] !== null) a[c] = r[1 + j]; });
    const d = {};
    V.derivedCols.forEach((c, j) => { d[c] = r[1 + nA + j]; });
    return { tau: r[0], a, d };
  });
}

// ---- 1. the approved poses -------------------------------------------------------------------
t('script poses are the approved poses', () => {
  const bad = [];
  let n = 0;
  for (const boss of MOVED) {
    const F = fixture(boss);
    for (const [view, V] of Object.entries(F.views)) {
      const R = rows(V);
      for (const size of V.mega ? ['M'] : ['S', 'M', 'L']) {
        const { T0, recs } = viewRecords(view, V, size);
        const s = scriptOf(boss, recs);
        const k = V.mega ? 1 : SIZE_MUL[size] / SIZE_MUL.M;
        for (const { tau, a, d } of R) {
          const tMs = T0 + tau * 1000;
          const at = `${boss} ${view} ${size} tau ${tau.toFixed(4)}`;
          const p = poseAt(s, tMs), w = weakSpotAt(s, tMs), A = artPoseAt(s, tMs);
          n++;
          const hidden = d.hidden;
          // the pose the module draws (C9-F3), field by field; a burrowed pose's ground point is
          // where the tracking marker led it, which follows a live tank no record can carry
          for (const c of V.artCols) {
            if (V.mega && (c === 'phase' || c === 'size')) continue;
            if (hidden && (c === 'x01' || c === 'groundY01')) continue;
            const want = c === 'size' ? size : a[c], got = A[c];
            if (want === undefined) { if (got !== undefined) bad.push(`${at}: art ${c} is ${JSON.stringify(got)}, the module has none`); continue; }
            if (got === undefined) { bad.push(`${at}: art ${c} missing (the module's ${JSON.stringify(want)})`); continue; }
            if (typeof want === 'string') { if (got !== want) bad.push(`${at}: art ${c} ${got}, not ${want}`); continue; }
            const ws = Array.isArray(want) ? want : [want], gs = Array.isArray(got) ? got : [got];
            if (ws.some((v, j) => !(Math.abs(v - gs[j]) <= 1e-4))) bad.push(`${at}: art ${c} ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
          }
          for (const c of Object.keys(A)) if (!V.artCols.includes(c) && !['mega', 'size', 'phase'].includes(c)) bad.push(`${at}: art ${c} the module never has in ${view}`);
          // the derived pose, S and L being M's offsets from the ground point rescaled (the probe checked
          // that rule against the module itself)
          const by = a.groundY01 - (a.alt || 0) * U01;
          const px = (v) => a.x01 + k * (v - a.x01), py = (v) => by + k * (v - by);
          if (p.act !== a.act) bad.push(`${at}: act ${p.act}, not ${a.act}`);
          if (p.facing !== d.facing) bad.push(`${at}: facing ${p.facing}, not ${d.facing}`);
          if (p.hidden !== d.hidden) bad.push(`${at}: hidden ${p.hidden}, not ${d.hidden}`);
          if (p.plane !== 'play') bad.push(`${at}: plane ${p.plane}`);
          if (p.mega !== !!V.mega) bad.push(`${at}: mega ${p.mega}`);
          if (!(Math.abs(p.r01 - V.r01 * k) <= 0.001)) bad.push(`${at}: r01 ${p.r01}, not ${V.r01 * k}`);
          if (!hidden) {
            if (!(Math.abs(p.x01 - px(d.x01)) <= 0.001 && Math.abs(p.y01 - py(d.y01)) <= 0.001)) bad.push(`${at}: body ${p.x01},${p.y01}, not ${px(d.x01)},${py(d.y01)}`);
            for (const part of PARTS[boss]) {
              const g = p.parts[part];
              const want = { x01: px(d[part + '.x01']), y01: py(d[part + '.y01']), rot: d[part + '.rot'], scale: d[part + '.scale'] };
              if (!(Math.abs(g.x01 - want.x01) <= 0.001 && Math.abs(g.y01 - want.y01) <= 0.001 && angle(g.rot, want.rot) <= 0.001 && Math.abs(g.scale - want.scale) <= 0.001)) {
                bad.push(`${at}: ${part} ${JSON.stringify(g)}, not ${JSON.stringify(want)}`);
              }
            }
            const vent = Math.min(1, Math.max(0, a.vent || 0));
            const wr = d['weak.r01'] * k * (7.2 + 1.8 * vent) / 7.2;
            if (!(Math.abs(w.x01 - px(d['weak.x01'])) <= 0.001 && Math.abs(w.y01 - py(d['weak.y01'])) <= 0.001 && Math.abs(w.r01 - wr) <= 0.001)) {
              bad.push(`${at}: weak spot ${JSON.stringify(w)}, not ${px(d['weak.x01'])},${py(d['weak.y01'])} r ${wr}`);
            }
          }
          if (bad.length > 12) break;
        }
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length}+ of ${n} poses differ from the approved module's:\n      ${bad.slice(0, 12).join('\n      ')}`);
  assert.ok(n >= 360 * 10, `only ${n} poses compared`);
});

// ---- 2. reach ----------------------------------------------------------------------------------
t('reach is the measured reach', () => {
  let n = 0;
  for (const boss of Object.keys(BOSSES)) {
    const R = CAM.reach[boss];
    for (const phase of [1, 2, 3]) for (const size of ['S', 'M', 'L']) {
      const r = reach(boss, phase, size, false), want = R['p' + phase][size];
      assert.deepEqual(Object.keys(r).sort(), ['x0', 'x1']);
      assert.ok(Math.abs(r.x0 - want.x0) <= 0.002 && Math.abs(r.x1 - want.x1) <= 0.002, `${boss} p${phase} ${size}: ${JSON.stringify(r)} vs ${JSON.stringify(want)}`);
      n++;
    }
    const m = reach(boss, 3, 'L', true);
    assert.ok(Math.abs(m.x0 - R.mega.x0) <= 0.002 && Math.abs(m.x1 - R.mega.x1) <= 0.002, `${boss} mega: ${JSON.stringify(m)} vs ${JSON.stringify(R.mega)}`);
    n++;
  }
  assert.equal(n, 50);
  assert.throws(() => reach('nobody', 1, 'S', false), RangeError);
  assert.throws(() => reach('cratermaw', 4, 'S', false), RangeError);
});

// ---- 3. inside the approved frame (ruling C9-F5) ----------------------------------------------
// x01 is a fraction of the frame's width (12,000) and r01 of its height
// (5,520): the body's half height across is r01 x 5520 / 12000. Enforced at
// each view's own size (M) and the mega form; S and L are report-only (rulings
// P2-1, C9-F5), as is the Stormwing p2 loop (C9d).
t('every pose lies inside the approved frame', () => {
  const across = WB_H / WB_FW;
  const bad = [], reported = [];
  for (const boss of MOVED) {
    const F = fixture(boss);
    for (const [view, V] of Object.entries(F.views)) {
      for (const size of V.mega ? ['M'] : ['S', 'M', 'L']) {
        const { T0, recs } = viewRecords(view, V, size);
        const s = scriptOf(boss, recs);
        for (const r of V.rows) {
          const p = poseAt(s, T0 + r[0] * 1000);
          const lo = p.x01 - p.r01 * across, hi = p.x01 + p.r01 * across;
          if (lo >= 0 && hi <= 1) continue;
          const m = `${boss} ${view} ${size} tau ${r[0].toFixed(3)}: ${lo.toFixed(4)}..${hi.toFixed(4)}`;
          if (size === 'M' || V.mega) bad.push(m); else reported.push(m);
        }
      }
    }
  }
  if (reported.length) note(`${reported.length} S/L poses reach past the frame (report-only, P2-1): ${reported.slice(0, 3).join('; ')}`);
  assert.equal(bad.length, 0, bad.slice(0, 8).join('\n      '));
});

// ---- 4. gen (RL-7) and MOVES (RL-40) -------------------------------------------------------------
const atk = (id, weapon, t0, extra = {}) => ({ kind: 'atk', a: { id, weapon, t0, markerAt: t0, impactAt: t0 + (WEAPONS[weapon] ? WEAPONS[weapon].leadMs : 800), markers: [{ k: 'circle', x: X(0.2), r: 500 }], seed: 1, targets: ['aa'], ...extra } });
t('gen bumps when the boss will move', () => {
  for (const w of ['drill_charge', 'moon_slam', 'undermine', 'crown_grinder', 'ceiling_drop', 'emp_pulse', 'carpet_bomb']) assert.equal(MOVES[w], true, `MOVES lacks ${w} (RL-40)`);
  for (const w of Object.keys(MOVES)) assert.ok(WEAPONS[w], `MOVES names ${w}, no weapon of the server's`);
  const s = createScript({ bossId: 'cratermaw', seed: 1, openAt: OPEN });
  const g = () => s.records.gen;
  assert.equal(g(), 0);
  applyRecord(s, atk(1, 'regolith_spit', START + 1000)); assert.equal(g(), 0, 'a Regolith Spit moves nothing');
  applyRecord(s, atk(2, 'drill_charge', START + 5000)); assert.equal(g(), 1, 'a Drill Charge moves it');
  applyRecord(s, { kind: 'size', size: 'M', at: START + 8000 }); assert.equal(g(), 2, 'a size step (RL-7)');
  applyRecord(s, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(g(), 3, 'a phase');
  applyRecord(s, atk(3, 'moon_slam', START + 13000, { markers: [{ k: 'circle', x: 23340, r: 1100 }] })); assert.equal(g(), 4, 'a Moon Slam');
  applyRecord(s, atk(4, 'regolith_spit', START + 13000)); assert.equal(g(), 4, 'its substitute');
  applyRecord(s, atk(5, 'driller', START + 14000)); assert.equal(g(), 4, 'a minion\'s bite');
  applyRecord(s, { kind: 'mega', at: START + 20000 }); assert.equal(g(), 5, 'the merge');
  applyRecord(s, atk(6, 'orbital_drill', START + 30000)); assert.equal(g(), 5, 'an Orbital Drill is thrown');
  applyRecord(s, { kind: 'end', end: { kind: 'defeat', at: START + 40000 } }); assert.equal(g(), 6, 'the end');
  // a snap's records give the same count as the records applied one by one
  const snap = { phases: s.records.phases, size: s.records.size, attacks: s.records.attacks, megaAt: s.records.megaAt, end: s.records.end };
  assert.equal(createScript({ bossId: 'cratermaw', seed: 1, openAt: OPEN }, snap).records.gen, 6);
  assert.throws(() => applyRecord(s, { kind: 'teleport', at: 0 }), RangeError);
  assert.throws(() => applyRecord(s, { kind: 'phase', phase: 4, at: 0 }), RangeError);
});

// ---- 5. a tracking attack's lock ---------------------------------------------------------------
t('a tracking attack\'s second record replaces the first', () => {
  const t0 = START + 30000;
  const first = { id: 9, weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + 4000, markers: [{ k: 'circle', x: X(0.15), r: 700 }], seed: 1, targets: ['aa'], track: [{ h: 'aa', lockAt: t0 + 2500 }] };
  const locked = { ...first, lockAt: t0 + 2500, markers: [{ k: 'circle', x: X(0.85), r: 700 }] };
  const base = [{ kind: 'phase', phase: 3, at: START + 20000 }];
  const a = scriptOf('cratermaw', [...base, { kind: 'atk', a: first }]);
  const b = scriptOf('cratermaw', [...base, { kind: 'atk', a: first }, { kind: 'atk', a: locked }]);
  // before the lock nothing shown changes; it erupts under the locked circle, not the first
  for (let tm = START; tm < t0 + 2500; tm += 50) assert.deepEqual(poseAt(b, tm), poseAt(a, tm), `before the lock, at ${tm - t0} ms`);
  assert.ok(Math.abs(artPoseAt(b, t0 + 4000).x01 - 0.85) < 1e-9, `erupts at ${artPoseAt(b, t0 + 4000).x01}, not under the locked circle`);
  assert.ok(Math.abs(artPoseAt(a, t0 + 4000).x01 - 0.15) < 1e-9, 'without the lock it erupts under the first');
  assert.ok(Math.abs(poseAt(b, t0 + 4600).x01 - 0.63) < 0.05 && Math.abs(poseAt(a, t0 + 4600).x01 - 0.37) < 0.05, 'and hops to the plateau spot nearer the locked circle');
  // the tunnel bends at the lock, never jumps
  for (let tm = t0 + 2400; tm < t0 + 2600; tm += 5) assert.ok(Math.abs(artPoseAt(b, tm + 5).x01 - artPoseAt(b, tm).x01) < 0.01, `the tunnel jumps at ${tm - t0} ms`);
  // and a snap carrying both records is the same script
  const snap = createScript({ bossId: 'cratermaw', seed: 7, openAt: OPEN }, { phases: [{ phase: 3, at: START + 20000 }], size: [], attacks: [first, locked], megaAt: null, end: null });
  for (let tm = t0 - 1000; tm < t0 + 9000; tm += 97) assert.deepEqual(poseAt(snap, tm), poseAt(b, tm));
});

// ---- A server-like fight: every phase, the merge and the end ----------------------------------
// Leads, landing spots and tracking from the server's own weapon table.
function fightRecords() {
  const S = START, out = [];
  let id = 0;
  const a = (weapon, t0, markers, extra = {}) => {
    const W = WEAPONS[weapon], rec = { id: ++id, weapon, t0, markerAt: t0, impactAt: t0 + W.leadMs, markers, seed: id, targets: ['aa'], ...extra };
    out.push({ kind: 'atk', a: rec });
    if (W.track) {
      rec.track = [{ h: 'aa', lockAt: t0 + W.track.followMs }];
      out.push({ kind: 'atk', a: { ...rec, lockAt: t0 + W.track.followMs, markers: extra.lockTo }, arrive: t0 + W.track.followMs });
    }
    return rec;
  };
  const circle = (x01, r = 450) => ({ k: 'circle', x: X(x01), r });
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 1100, x1: X(x01) + 1100 });
  out.push({ kind: 'size', size: 'S', at: OPEN });
  a('regolith_spit', S + 2000, [circle(0.1), circle(0.15), circle(0.2)]);
  a('drill_charge', S + 9000, [strip(0.85)]);                      // to the right: the mirrored ram
  out.push({ kind: 'size', size: 'M', at: S + 12000 });
  a('regolith_spit', S + 15000, [circle(0.8), circle(0.85), circle(0.9)]);
  a('drill_charge', S + 21000, [strip(0.15)]);
  out.push({ kind: 'phase', phase: 2, at: S + 26000 });
  a('moon_slam', S + 29000, [circle(0.37, 1100)]);
  a('regolith_spit', S + 29000, [circle(-0.6)]);                     // the far lane's substitute
  a('moon_slam', S + 36000, [circle(0.63, 1100)]);
  a('moon_slam', S + 43000, [circle(0.63, 1100)]);                    // the same spot: a hop in place
  out.push({ kind: 'atk', a: { id: 900, weapon: 'driller', t0: S + 44000, markerAt: S + 44000, impactAt: S + 44800, markers: [circle(0.3)], seed: 1, targets: ['aa'] } });
  out.push({ kind: 'phase', phase: 3, at: S + 50000 });
  a('undermine', S + 53000, [circle(0.08, 700)], { lockTo: [circle(0.12, 700)] });
  out.push({ kind: 'size', size: 'L', at: S + 58000 });
  a('undermine', S + 60000, [circle(0.9, 700)], { lockTo: [circle(0.88, 700)] });
  a('undermine', S + 65800, [circle(0.2, 700)], { lockTo: [circle(0.25, 700)] });   // inside the last one's recovery
  out.push({ kind: 'mega', at: S + 75000 });
  a('orbital_drill', S + 82000, [{ k: 'beam', x: X(0.05), w: 600 }]);
  a('crown_grinder', S + 86000, [strip(0.2)]);
  a('moon_slam', S + 92000, [circle(0.63, 1100)]);
  a('undermine', S + 99000, [circle(0.85, 700)], { lockTo: [circle(0.8, 700)] });
  a('regolith_spit', S + 108000, [circle(0.1)]);
  const g = a('crown_grinder', S + 112000, [strip(0.8)]);
  out.push({ kind: 'atk', a: { ...g, cancel: 1 }, arrive: S + 112600 });
  out.push({ kind: 'end', end: { kind: 'defeat', at: S + 118000 } });
  // in the order they reach a client
  const arrive = (r) => (r.arrive !== undefined ? r.arrive : r.kind === 'atk' ? r.a.t0 : r.kind === 'end' ? r.end.at : r.at);
  return out.map((r, i) => ({ r, i, at: arrive(r) })).sort((p, q) => p.at - q.at || p.i - q.i).map((x) => ({ rec: (({ arrive: _, ...rest }) => rest)(x.r), at: x.at }));
}

// ---- 6. purity --------------------------------------------------------------------------------
t('the same records give the same pose', () => {
  const F = fightRecords();
  const one = scriptOf('cratermaw', F.map((x) => x.rec)), two = scriptOf('cratermaw', F.map((x) => x.rec));
  const R = one.records;
  const snap = createScript({ bossId: 'cratermaw', seed: 7, openAt: OPEN }, { phases: R.phases, size: R.size, attacks: R.attacks, megaAt: R.megaAt, end: R.end });
  assert.equal(snap.records.gen, R.gen, 'a snap counts the same generations');
  for (let i = 0; i < 200; i++) {
    const tm = OPEN + i * 613.7;
    const p = poseAt(one, tm);
    assert.deepEqual(poseAt(two, tm), p, `at ${tm}`);
    assert.deepEqual(poseAt(snap, tm), p, `the snap's at ${tm}`);
    assert.deepEqual(weakSpotAt(two, tm), weakSpotAt(one, tm));
    assert.deepEqual(artPoseAt(two, tm), artPoseAt(one, tm));
  }
  // nothing in the module reads a clock or draws a random number
  const src = readFileSync(new URL('../public/wb/boss-script.js', import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/Math\.random|Date\.|performance\.|document\.|window\./.test(src), 'the boss script reads a clock, a random number or the page');
});

// ---- 7. the weak spot's exposure ----------------------------------------------------------------
// Cratermaw: the louvres open after every eruption in phase 3 and the core is
// exposed for 3 s (spec 3.1; the art opens them 0.5 s after the eruption, k
// 2.0, and closes them at k 5.2). The Scorpion's plate (C9b) and the Warden's
// Totality (C9e) join with their bosses.
t('the weak spot opens when the art says', () => {
  const t0 = START + 30000;
  const first = { id: 1, weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + 4000, markers: [{ k: 'circle', x: X(0.2), r: 700 }], seed: 1, targets: ['aa'], track: [{ h: 'aa', lockAt: t0 + 2500 }] };
  const s = scriptOf('cratermaw', [{ kind: 'phase', phase: 3, at: START + 20000 }, { kind: 'atk', a: first }, { kind: 'atk', a: { ...first, lockAt: t0 + 2500 } }]);
  const erupt = first.impactAt;
  const open = [];
  for (let tm = t0 - 3000; tm < erupt + 6000; tm += 10) if (weakSpotAt(s, tm).exposed) open.push(tm);
  assert.ok(open.length, 'never exposed');
  const from = open[0] - erupt, to = open[open.length - 1] - erupt, span = to - from;
  assert.ok(open.length === Math.round(span / 10) + 1, 'exposed in more than one stretch');
  assert.ok(from >= 500 && from <= 700 && span >= 2900 && span <= 3100, `exposed ${from}..${to} ms after the eruption, not for 3 s from the louvres opening`);
  assert.ok(weakSpotAt(s, erupt + 2000).r01 > weakSpotAt(s, erupt + 5000).r01 * 1.2, 'the open core is no larger a target');
  assert.equal(poseAt(s, erupt - 500).hidden, true, 'burrowed before the eruption');
  assert.equal(poseAt(s, erupt + 600).hidden, false, 'surfaced after it');
  // no other attack exposes it
  const p1 = scriptOf('cratermaw', fightRecords().map((x) => x.rec).filter((x) => x.kind !== 'phase' && !(x.kind === 'atk' && x.a.weapon === 'undermine')));
  for (let tm = OPEN; tm < START + 120000; tm += 100) assert.equal(weakSpotAt(p1, tm).exposed, false, `exposed at ${tm} with no Undermine`);
});

// ---- 8. the stub's shape ---------------------------------------------------------------------
t('the server\'s stub has the same shape', () => {
  const recs = fightRecords().map((x) => x.rec);
  const real = scriptOf('cratermaw', recs);
  const stub = STUB.createScript({ bossId: 'cratermaw', seed: 7, openAt: OPEN });
  for (const r of recs) STUB.applyRecord(stub, r);
  const keys = (o) => Object.keys(o).sort();
  for (const tm of [OPEN, START + 5000, START + 31000, START + 56000, START + 90000]) {
    const p = poseAt(real, tm), q = STUB.poseAt(stub, tm);
    assert.deepEqual(keys(p), keys(q), 'poseAt');
    for (const part of PARTS.cratermaw) assert.deepEqual(keys(p.parts[part]), keys(q.parts.body), `parts.${part}`);
    assert.deepEqual(keys(p.parts), [...PARTS.cratermaw].sort(), 'a transform for every part');
    assert.deepEqual(keys(weakSpotAt(real, tm)), keys(STUB.weakSpotAt(stub, tm)), 'weakSpotAt');
    for (const k of ['x01', 'y01', 'r01']) assert.equal(typeof p[k], 'number');
    assert.ok([1, -1].includes(p.facing) && typeof p.act === 'string' && typeof p.key === 'string' && ['play', 'behind'].includes(p.plane) && typeof p.hidden === 'boolean');
  }
  assert.deepEqual(keys(reach('cratermaw', 1, 'S', false)), keys(STUB.reach('cratermaw', 1, 'S', false)), 'reach');
  assert.deepEqual(keys(PARTS), keys(STUB.PARTS), 'PARTS names every boss');
  for (const w of Object.keys(STUB.MOVES)) assert.equal(MOVES[w], true, `the stub moves the boss for ${w}`);
  // the bosses not moved yet cannot fight on made-up poses
  for (const b of Object.keys(BOSSES)) if (!MOVED.includes(b)) assert.throws(() => createScript({ bossId: b, seed: 1, openAt: OPEN }), /C9b-C9e/);
  assert.throws(() => createScript({ bossId: 'nobody', seed: 1, openAt: OPEN }), RangeError);
});

// ---- 9. a pose shown never changes (ruling C9-F2) -------------------------------------------------
// Records reach a client one by one; each changes nothing before the moment
// it is about (its t0, a lock's lockAt, a phase's or the merge's at). A
// cancel (R17) carries no moment, so it changes no pose at all (test 12).
t('a pose shown never changes before its record\'s moment', () => {
  const F = fightRecords();
  const s = createScript({ bossId: 'cratermaw', seed: 7, openAt: OPEN });
  const times = [];
  for (let tm = OPEN; tm < START + 120000; tm += 100) times.push(tm);
  let before = times.map((tm) => poseAt(s, tm));
  for (const { rec } of F) {
    applyRecord(s, rec);
    const from = rec.kind === 'atk' ? (rec.a.cancel ? Infinity : rec.a.lockAt !== undefined ? rec.a.lockAt : rec.a.t0) : rec.kind === 'end' ? rec.end.at : rec.at;
    const after = times.map((tm) => poseAt(s, tm));
    times.forEach((tm, i) => { if (tm < from) assert.deepEqual(after[i], before[i], `${rec.kind} ${rec.a ? rec.a.weapon : ''} changed the pose at ${tm - from} ms`); });
    before = after;
  }
});

// ---- 10. it never jumps -------------------------------------------------------------------------
// Everywhere but the merge (the fusion cinema draws those 6 s), the ground
// point it stands over and its height above it change by at most a fast
// beat's step in 2 ms: the fastest approved moves are the tunnel (about 1.4
// of the frame a second, time-scaled) and the eruption hop's rise (about 20
// tank heights a second). The body's own snaps the art has (the crouch's
// squash let go at lift-off, the slam's at landing) are not jumps.
t('the boss never jumps', () => {
  const s = scriptOf('cratermaw', fightRecords().map((x) => x.rec));
  const M = s.records.megaAt;
  let last = null, worstX = 0, worstAlt = 0, atX = 0, atAlt = 0;
  for (let tm = OPEN; tm < START + 120000; tm += 2) {
    const a = artPoseAt(s, tm);
    if (tm >= M && tm <= M + MERGE_MS) { last = null; continue; }
    if (last) {
      const dx = Math.abs(a.x01 - last.x01), dAlt = Math.abs((a.alt || 0) - (last.alt || 0));
      if (dx > worstX) { worstX = dx; atX = tm; }
      if (dAlt > worstAlt) { worstAlt = dAlt; atAlt = tm; }
    }
    last = a;
  }
  assert.ok(worstX < 0.01, `the ground point moves ${worstX.toFixed(4)} of the frame in 2 ms at ${atX - START} ms after the clock started`);
  assert.ok(worstAlt < 0.1, `the height changes ${worstAlt.toFixed(3)} tank heights in 2 ms at ${atAlt - START} ms after the clock started`);
});

// ---- 11. the mega form stays on the centre stage (spec 3.0) ----------------------------------
// "No flying, burrowing or climbing": a Moon Slam or an Undermine drawn from
// its phase's weapons lands with the body standing; its rams keep it on the
// stage (x 0.31-0.69).
t('the mega form stays on the centre stage', () => {
  const s = scriptOf('cratermaw', fightRecords().map((x) => x.rec));
  const M = s.records.megaAt, E = s.records.end.at;
  const acts = new Set();
  for (let tm = M; tm <= E; tm += 20) {
    const a = artPoseAt(s, tm), p = poseAt(s, tm);
    assert.equal(p.mega, true);
    acts.add(a.act);
    assert.ok(!(a.alt > 0) && !(a.burrow > 0) && a.act !== 'fly' && !p.hidden, `it flies or burrows at ${tm - M} ms into the mega form: ${JSON.stringify({ act: a.act, alt: a.alt, burrow: a.burrow })}`);
    assert.ok(a.x01 >= 0.31 && a.x01 <= 0.69, `it leaves the centre stage: x01 ${a.x01} at ${tm - M} ms`);
  }
  assert.ok(acts.has('special'), 'its Crown Grinder never rammed');
});

// ---- 12. an R17 cancel rewrites nothing (C9a fix round 1) ---------------------------------------
// The merge cancels every attack landing more than 2 s out (R17, fight.js
// callMerge: an Undermine in its first 2 s, a Regolith Spit in its first
// 0.2 s) and the end every attack still to land (stopAttacks, with the end
// record at the same moment). A cancel record carries no moment of its own,
// so it does no damage and changes no pose: the beat it cancels plays on to
// its end as laid from t0. Played as a client plays it, every 2 ms, each
// record applied when it arrives: the cancel changes no pose, shown or still
// to come, and the boss never jumps (the merge's 6 s are the fusion cinema's).
t('an R17 cancel changes no pose, shown or still to come', () => {
  const UM = WEAPONS.undermine, SP = WEAPONS.regolith_spit;
  const t0 = START + 30000, s0 = START + 2000;
  const under = { id: 1, weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + UM.leadMs, markers: [{ k: 'circle', x: X(0.2), r: 700 }], seed: 1, targets: ['aa'], track: [{ h: 'aa', lockAt: t0 + UM.track.followMs }] };
  const lock = { ...under, lockAt: t0 + UM.track.followMs, markers: [{ k: 'circle', x: X(0.25), r: 700 }] };
  const spit = { id: 2, weapon: 'regolith_spit', t0: s0, markerAt: s0, impactAt: s0 + SP.leadMs, markers: [{ k: 'circle', x: X(0.1), r: 450 }], seed: 2, targets: ['aa'] };
  const p3 = { rec: { kind: 'phase', phase: 3, at: START + 20000 }, at: START + 20000 };
  const cases = [
    // the merge waits 2 s for another attack: the boss is burrowed when the cancel comes (the review's run)
    { name: 'a merge in an Undermine\'s first 2 s', burrowed: t0 + 1500, recs: [p3, { rec: { kind: 'atk', a: under }, at: t0 },
      { rec: { kind: 'atk', a: { ...under, cancel: 1 } }, at: t0 + 1500 }, { rec: { kind: 'mega', at: t0 + 3500 }, at: t0 + 3500 }] },
    // the end comes after the lock: the cancel copies the lock record, and the end record follows at once
    { name: 'the end in an Undermine after its lock', burrowed: t0 + 3000, recs: [p3, { rec: { kind: 'atk', a: under }, at: t0 }, { rec: { kind: 'atk', a: lock }, at: lock.lockAt },
      { rec: { kind: 'atk', a: { ...lock, cancel: 1 } }, at: t0 + 3000 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 3000 } }, at: t0 + 3000 }] },
    // a spit's arms keep throwing while the merge waits
    { name: 'a merge in a Regolith Spit\'s first 0.2 s', burrowed: null, recs: [{ rec: { kind: 'atk', a: spit }, at: s0 },
      { rec: { kind: 'atk', a: { ...spit, cancel: 1 } }, at: s0 + 100 }, { rec: { kind: 'mega', at: s0 + 2100 }, at: s0 + 2100 }] },
  ];
  for (const C of cases) {
    const s = createScript({ bossId: 'cratermaw', seed: 7, openAt: OPEN });
    const first = C.recs.find((r) => r.rec.kind === 'atk').at, until = first + 12000;
    const times = [];
    for (let tm = OPEN; tm < until; tm += 10) times.push(tm);
    let k = 0, last = null, worstX = 0, worstY = 0, worstAlt = 0, at = 0;
    for (let tm = first - 1000; tm < until; tm += 2) {
      while (k < C.recs.length && C.recs[k].at <= tm) {
        const { rec } = C.recs[k++];
        const before = rec.kind === 'atk' && rec.a.cancel ? times.map((x) => poseAt(s, x)) : null;
        const gen = s.records.gen;
        applyRecord(s, rec);
        if (before) {
          assert.equal(s.records.gen, gen + (MOVES[rec.a.weapon] ? 1 : 0), `${C.name}: the cancel counts a pose generation exactly when its weapon is in MOVES (RL-7)`);
          times.forEach((x, i) => assert.deepEqual(poseAt(s, x), before[i], `${C.name}: the cancel changed the pose at ${x - first} ms`));
          if (C.burrowed !== null) assert.equal(poseAt(s, C.burrowed + 16).hidden, true, `${C.name}: the boss pops out of the ground when the cancel comes`);
        }
      }
      const M = s.records.megaAt;
      if (M !== null && tm >= M && tm <= M + MERGE_MS) { last = null; continue; }
      const a = artPoseAt(s, tm), p = poseAt(s, tm);
      if (last) {
        const dx = Math.abs(a.x01 - last.a.x01), dy = Math.abs(p.y01 - last.p.y01), dAlt = Math.abs((a.alt || 0) - (last.a.alt || 0));
        if (dx > worstX || dy > worstY || dAlt > worstAlt) at = tm;
        worstX = Math.max(worstX, dx); worstY = Math.max(worstY, dy); worstAlt = Math.max(worstAlt, dAlt);
      }
      last = { a, p };
    }
    assert.equal(k, C.recs.length, `${C.name}: a record never arrived`);
    assert.ok(worstX < 0.01 && worstY < 0.02 && worstAlt < 0.1, `${C.name}: the boss jumps (x01 ${worstX.toFixed(4)}, y01 ${worstY.toFixed(4)}, alt ${worstAlt.toFixed(3)} in 2 ms, the worst by ${at - first} ms)`);
  }
});

process.exit(failed ? 1 : 0);
