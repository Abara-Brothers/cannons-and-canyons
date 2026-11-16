// The World Boss boss script (spec 5.8; Plan C task C9; rulings C9-F1..F11,
// RL-6, RL-7, RL-40): public/wb/boss-script.js held to the approved modules'
// own poses.
//
// The oracle is test/fixtures/wb-pose-probe/<boss>.json, which
// tools/worldboss/pose-probe.mjs records from Plan P's P2 checkpoint of each
// approved module in headless Chrome: every frame of the views p1, p2, p3 and
// mega at 30 frames a second, normalised to the world scale (C9-F1), with the
// body, part and weak-spot frames the module's own rig draws (C9-F4), and the
// records that reproduce each view. The reach comes from the approved
// hand-off's wb-cam-data.json (test/fixtures/wb-approved/, task C8). This suite
// reads only committed files (RL-6) and runs headless, with no browser and no
// server.
//
// Every boss is moved: Cratermaw (C9a), the Crystal Scorpion (C9b), the Neon
// Hydra (C9c), Stormwing (C9d) and the Eclipse Warden (C9e).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as SCRIPT from '../public/wb/boss-script.js';
import * as STUB from './fixtures/wb-script-stub.mjs';
import { ENTRANCE_MS, MERGE_MS, TRANSITION_MS, WB_FX, WB_FW, WB_H, BOSSES } from '../public/wb/wb-const.js';
import { WEAPONS, ATTACK_GAP_MS, attackInterval } from '../server/worldboss/bosses.js';

const { createScript, applyRecord, poseAt, weakSpotAt, artPoseAt, reach, MOVES, PARTS } = SCRIPT;
let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };
const note = (m) => console.log('  note -- ' + m);

const MOVED = ['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'];
// How each boss's weak circle grows as the art opens it (the boss script's
// header): Cratermaw's core with its louvres (vent), the Scorpion's glow with
// its plate (plateOpen); nothing opens the Hydra's or Stormwing's (double
// damage always); the Warden's core blazes in Totality and in the Titan
// (makeQ's expose 1 in phase 3, titanQ's 0.6), its circle growing as the
// core's inner light does (0.16 x expose over 0.30 + 0.16 x 0.5, :1113).
const c01 = (v) => Math.min(1, Math.max(0, v || 0));
const WEAK_GROW = {
  cratermaw: (a) => (7.2 + 1.8 * c01(a.vent)) / 7.2, scorpion: (a) => (2.2 + 1.6 * c01(a.plateOpen)) / 2.2, hydra: () => 1, stormwing: () => 1,
  warden: (a, V) => 1 + (0.16 * (V.mega ? 0.6 : a.phase === 3 ? 1 : 0)) / (0.30 + 0.16 * 0.5),
};
// The Warden's act (the boss script's header): its views pose it with weights, never an act, so the
// act is read from them as the module's own actPose names them: an attack's weights 'attack', the
// halo's spread, the raised arms and the Titan's reach 'special', a walk or a turn 'move', the
// levitation 'fly', else 'idle'.
function wardenAct(a) {
  const w = a.pose || {};
  if (['charge', 'orb', 'throw', 'launch', 'stomp', 'slam'].some((k) => w[k] > 0)) return 'attack';
  if (['spread', 'raise', 'reach'].some((k) => w[k] > 0)) return 'special';
  if (w.walk > 0 || a.turnStep !== undefined) return 'move';
  return w.hover >= 0.5 ? 'fly' : 'idle';
}
// every number in a field, in one order (an object's keys sorted)
const flat = (v) => (Array.isArray(v) ? v.flatMap(flat) : v && typeof v === 'object' ? Object.keys(v).sort().flatMap((k) => flat(v[k])) : [v]);
// a module-shaped pose without its functions (the Scorpion's rootAt), for deepEqual
const plain = (a) => Object.fromEntries(Object.entries(a).filter(([, v]) => typeof v !== 'function'));
const fixture = (b) => JSON.parse(readFileSync(new URL(`./fixtures/wb-pose-probe/${b}.json`, import.meta.url), 'utf8'));
// The reach the boss must keep inside is the approved hand-off's wb-cam-data.json
// (frozen by task C8 as test/fixtures/wb-approved/wb-cam-data.json, RL-6); the
// pose probe's own copy must agree with it byte for byte.
const CAM_TEXT = readFileSync(new URL('./fixtures/wb-approved/wb-cam-data.json', import.meta.url), 'utf8');
assert.equal(readFileSync(new URL('./fixtures/wb-pose-probe/cam-data.json', import.meta.url), 'utf8'), CAM_TEXT,
  'test/fixtures/wb-pose-probe/cam-data.json differs from the approved wb-cam-data.json (RL-6)');
const CAM = JSON.parse(CAM_TEXT);
const X = (x01) => WB_FX + x01 * WB_FW;
const OPEN = 1000000, START = OPEN + ENTRANCE_MS;
const SIZE_MUL = { S: 1, M: 1.15, L: 1.3 };
const U01 = Math.min(WB_H * 0.08, WB_FW * 0.0368) / WB_H;     // one tank height, in frame heights
const angle = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
// a Broadside's five circles at one target, as the server lays them (attacks.js markersFor: FAN_STEP 700)
const fan = (x01) => [0, 1, 2, 3, 4].map((i) => ({ k: 'circle', x: X(x01) + (i - 2) * 700, r: 600 }));

// ---- The records that reproduce a view (the probe's timeline) -------------------------------
// The view's loop starts at T0 = startAt + T s, so the script's animation
// clock is the scene's own t. Before it: p1 one loop with no record; p2 and
// p3 their phase one loop and the 2 s transition earlier (Cratermaw's p2 one
// loop held and p3 its stand; the Scorpion's p2 one 18 s loop, and p3 its
// climb to the crown and the loop before's drop, in the timeline); mega the
// merge, 6 s before.
function viewRecords(view, V, size) {
  const T0 = START + V.T * 1000;
  const recs = [{ kind: 'size', size, at: OPEN }];
  if (view === 'p2' || view === 'p3') recs.push({ kind: 'phase', phase: V.phase, at: T0 - TRANSITION_MS - V.loop * 1000 });
  if (view === 'mega') recs.push({ kind: 'mega', at: T0 - MERGE_MS });
  let id = 0;
  for (const r of V.timeline) {
    const markers = r.markers.map((m) => (m.k === 'strip' ? { k: 'strip', x0: X(m.x01[0]), x1: X(m.x01[1]) }
      : m.k === 'line' ? { k: 'line', x0: X(m.x01[0]), y0: 0, x1: X(m.x01[1]), y1: 0, w: 0 }
        : m.k === 'beam' ? { k: 'beam', x: X(m.x01), w: 600 } : m.k === 'chain' ? { k: 'chain', h: 'aa' } : { k: 'circle', x: X(m.x01), r: 500 }));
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

// a fixture row as {tau, a: art fields, d: derived (at M), dBy: {[size]: derived}}: a boss
// drawn at every size (V.derivedSizes, the Scorpion) has a block per size; else only M's
function rows(V) {
  const nA = V.artCols.length, nD = V.derivedCols.length;
  return V.rows.map((r) => {
    const a = {};
    V.artCols.forEach((c, j) => { if (r[1 + j] !== null) a[c] = r[1 + j]; });
    const dBy = {};
    (V.derivedSizes || ['M']).forEach((z, b) => {
      const d = {};
      V.derivedCols.forEach((c, j) => { d[c] = r[1 + nA + b * nD + j]; });
      dBy[z] = d;
    });
    return { tau: r[0], a, d: dBy.M, dBy };
  });
}

// ---- 1. the approved poses -------------------------------------------------------------------
t('script poses are the approved poses', () => {
  const bad = [], nBy = {}, wantBy = {};
  let n = 0;
  for (const boss of MOVED) {
    const F = fixture(boss);
    nBy[boss] = 0;
    wantBy[boss] = Object.values(F.views).reduce((m, V) => m + V.rows.length * (V.mega ? 1 : 3), 0);
    for (const [view, V] of Object.entries(F.views)) {
      const R = rows(V);
      for (const size of V.mega ? ['M'] : ['S', 'M', 'L']) {
        const { T0, recs } = viewRecords(view, V, size);
        const s = scriptOf(boss, recs);
        const k = V.mega ? 1 : SIZE_MUL[size] / SIZE_MUL.M;
        // drawn at this size by the probe (the Scorpion), or M's rescaled about the ground point
        // (Cratermaw: the probe checked that rule against the module itself)
        const drawn = !V.mega && (V.derivedSizes || []).includes(size);
        for (const { tau, a, d: dM, dBy } of R) {
          const tMs = T0 + tau * 1000;
          const at = `${boss} ${view} ${size} tau ${tau.toFixed(4)}`;
          const p = poseAt(s, tMs), w = weakSpotAt(s, tMs), A = artPoseAt(s, tMs);
          const d = drawn ? dBy[size] : dM;
          n++; nBy[boss]++;
          const hidden = d.hidden;
          // the pose the module draws (C9-F3), field by field; a burrowed pose's ground point is
          // where the tracking marker led it, which follows a live tank no record can carry
          for (const c of V.artCols) {
            if (V.mega && (c === 'phase' || c === 'size')) continue;
            if (hidden && (c === 'x01' || c === 'groundY01')) continue;
            // Stormwing's Broadside barrels: aimed at each size (the probe's aim0-4 at that size; the art
            // row's are M's), as the boss's muzzles stand at that size
            const want = c === 'size' ? size : boss === 'stormwing' && c === 'barrels' && a.barrels !== undefined ? [0, 1, 2, 3, 4].map((i) => d['aim' + i]) : a[c], got = A[c];
            if (want === undefined) { if (got !== undefined) bad.push(`${at}: art ${c} is ${JSON.stringify(got)}, the module has none`); continue; }
            if (got === undefined) { bad.push(`${at}: art ${c} missing (the module's ${JSON.stringify(want)})`); continue; }
            if (typeof want === 'string' || typeof want === 'boolean') { if (got !== want) bad.push(`${at}: art ${c} ${got}, not ${want}`); continue; }
            const ws = flat(want), gs = flat(got);
            if (ws.length !== gs.length || ws.some((v, j) => (typeof v === 'number' ? !(Math.abs(v - gs[j]) <= 1e-4) : v !== gs[j]))) bad.push(`${at}: art ${c} ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
          }
          // the Scorpion's root path (its gait reads it at other moments): at the pose's own moment, its root
          if (typeof A.rootAt === 'function') {
            const r = A.rootAt(A.t);
            if (!flat(r).every((v, j) => Math.abs(v - flat(A.root)[j]) <= 1e-9)) bad.push(`${at}: rootAt(t) ${JSON.stringify(r)}, not root ${JSON.stringify(A.root)}`);
          }
          for (const c of Object.keys(A)) if (!V.artCols.includes(c) && !['mega', 'size', 'phase', 'rootAt'].includes(c)) bad.push(`${at}: art ${c} the module never has in ${view}`);
          const by = a.groundY01 - (a.alt || 0) * U01;
          const px = (v) => (drawn || V.mega ? v : a.x01 + k * (v - a.x01)), py = (v) => (drawn || V.mega ? v : by + k * (v - by));
          // the Warden's act from its weights (wardenAct), on the art pose held to the module's above
          // (unrounded, as the key below)
          const act = boss === 'warden' ? wardenAct(A) : a.act;
          if (p.act !== act) bad.push(`${at}: act ${p.act}, not ${act}`);
          if (p.facing !== d.facing) bad.push(`${at}: facing ${p.facing}, not ${d.facing}`);
          // the hit volumes' pose key (the boss script's header), from the art pose held to the
          // module's above (unrounded: the fixture's 6 decimals would put a burrow of 1e-7 at none):
          // the Scorpion's surface from its root's up (wall- past 60 degrees from the world's, roof-
          // from 120), Cratermaw's 'burrow' while sunk at all, the Hydra's body on its cable (cable-:
          // the run's blend at half or more) and its heads flying (swarm-)
          const up = boss === 'scorpion' ? A.root.U[1] / Math.hypot(...A.root.U) : 1;
          const surface = A.act === 'fly' || up >= 0.5 ? '' : up <= -0.5 ? 'roof-' : 'wall-';
          const shape = boss === 'hydra' && !V.mega ? (A.pose.blend >= 0.5 ? 'cable-' : '') + (A.pose.heads.some((h) => h.off) ? 'swarm-' : '') : '';
          const key = (V.mega ? 'mega-' : '') + surface + shape + ((A.burrow || 0) > 0 ? 'burrow' : boss === 'warden' ? act : A.act) + (d.facing < 0 ? '-l' : '-r');
          if (p.key !== key) bad.push(`${at}: key ${p.key}, not ${key}`);
          if (p.hidden !== d.hidden) bad.push(`${at}: hidden ${p.hidden}, not ${d.hidden}`);
          const plane = a.back ? 'behind' : 'play';      // the module draws a boss on the cave behind the play terrain
          if (p.plane !== plane) bad.push(`${at}: plane ${p.plane}, not ${plane}`);
          if (p.mega !== !!V.mega) bad.push(`${at}: mega ${p.mega}`);
          if (p.size !== size) bad.push(`${at}: size ${p.size}, not the fight's ${size}`);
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
            const wr = d['weak.r01'] * (drawn ? 1 : k) * WEAK_GROW[boss](a, V);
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
  // every view of every boss at every size (the mega form at its own): a whole loop (10-18 s) at 30
  // frames a second each
  for (const boss of MOVED) assert.ok(nBy[boss] === wantBy[boss] && nBy[boss] >= 300 * 10, `only ${nBy[boss]} of the ${boss}'s ${wantBy[boss]} poses compared`);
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
// P2-1, C9-F5), as is the Stormwing p2 loop (C9d: its sky raid's ends, x01
// 0.08 and 0.92, are approved past the frame, P2-1).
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
          if ((size === 'M' || V.mega) && !(boss === 'stormwing' && view === 'p2')) bad.push(m); else reported.push(m);
        }
      }
    }
  }
  if (reported.length) note(`${reported.length} S/L (and Stormwing sky raid) poses reach past the frame (report-only, P2-1): ${reported.slice(0, 3).join('; ')}`);
  assert.equal(bad.length, 0, bad.slice(0, 8).join('\n      '));
});

// ---- 4. gen (RL-7) and MOVES (RL-40) -------------------------------------------------------------
const atk = (id, weapon, t0, extra = {}) => ({ kind: 'atk', a: { id, weapon, t0, markerAt: t0, impactAt: t0 + (WEAPONS[weapon] ? WEAPONS[weapon].leadMs : 800), markers: [{ k: 'circle', x: X(0.2), r: 500 }], seed: 1, targets: ['aa'], ...extra } });
t('gen bumps when the boss will move', () => {
  // the most each boss's weapons move it, over every form measured below (C9-F10's measure)
  const measured = {};
  const seen = (boss, w, m) => { const b = measured[boss] || (measured[boss] = {}); b[w] = Math.max(b[w] || 0, m); };
  for (const w of ['drill_charge', 'moon_slam', 'undermine', 'crown_grinder', 'ceiling_drop', 'emp_pulse', 'carpet_bomb']) assert.equal(MOVES[w], true, `MOVES lacks ${w} (RL-40)`);
  for (const w of Object.keys(MOVES)) assert.ok(WEAPONS[w], `MOVES names ${w}, no weapon of the server's`);
  const s = createScript({ bossId: 'cratermaw', seed: 1, openAt: OPEN });
  const g = () => s.records.gen;
  assert.equal(g(), 0);
  // Cratermaw's Regolith Spit and Orbital Drill swing its arms (ruling C9-F10: a thrown beat that
  // turns a part's frame is in MOVES, so the server re-tests shells against the arms)
  applyRecord(s, atk(1, 'regolith_spit', START + 1000)); assert.equal(g(), 1, 'a Regolith Spit swings the arms');
  applyRecord(s, atk(2, 'drill_charge', START + 5000)); assert.equal(g(), 2, 'a Drill Charge moves it');
  applyRecord(s, { kind: 'size', size: 'M', at: START + 8000 }); assert.equal(g(), 3, 'a size step (RL-7)');
  applyRecord(s, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(g(), 4, 'a phase');
  applyRecord(s, atk(3, 'moon_slam', START + 13000, { markers: [{ k: 'circle', x: 23340, r: 1100 }] })); assert.equal(g(), 5, 'a Moon Slam');
  applyRecord(s, atk(4, 'regolith_spit', START + 13000)); assert.equal(g(), 6, 'its substitute');
  applyRecord(s, atk(5, 'driller', START + 14000)); assert.equal(g(), 6, 'a minion\'s bite');
  applyRecord(s, { kind: 'mega', at: START + 20000 }); assert.equal(g(), 7, 'the merge');
  applyRecord(s, atk(6, 'orbital_drill', START + 30000)); assert.equal(g(), 8, 'an Orbital Drill charges the arms');
  applyRecord(s, { kind: 'end', end: { kind: 'defeat', at: START + 40000 } }); assert.equal(g(), 9, 'the end');
  // a snap's records give the same count as the records applied one by one
  const snap = { phases: s.records.phases, size: s.records.size, attacks: s.records.attacks, megaAt: s.records.megaAt, end: s.records.end };
  assert.equal(createScript({ bossId: 'cratermaw', seed: 1, openAt: OPEN }, snap).records.gen, 9);
  assert.throws(() => applyRecord(s, { kind: 'teleport', at: 0 }), RangeError);
  assert.throws(() => applyRecord(s, { kind: 'phase', phase: 4, at: 0 }), RangeError);
  // the Scorpion: its Ceiling Drop moves it; its Shard Volley, Stinger Laser, Twin Stinger Beams and
  // Claw Mortar are thrown from where it is and swing the tail or the claws (C9-F10: in MOVES)
  const c = createScript({ bossId: 'scorpion', seed: 1, openAt: OPEN });
  const gc = () => c.records.gen;
  const line = { k: 'line', x0: X(0.1), y0: 0, x1: X(0.3), y1: 0, w: 0 };
  applyRecord(c, atk(1, 'shard_volley', START + 1000, { markers: [{ k: 'strip', x0: X(0.1), x1: X(0.25) }] })); assert.equal(gc(), 1, 'a Shard Volley whips the tail');
  applyRecord(c, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(gc(), 2, 'a phase');
  applyRecord(c, atk(2, 'stinger_laser', START + 12000, { markers: [line] })); assert.equal(gc(), 3, 'a Stinger Laser aims the tail');
  applyRecord(c, atk(3, 'minion_scorpling', START + 13000)); assert.equal(gc(), 3, 'a Scorpling\'s bolt');
  applyRecord(c, { kind: 'phase', phase: 3, at: START + 20000 }); assert.equal(gc(), 4, 'a phase');
  applyRecord(c, atk(4, 'ceiling_drop', START + 25000, { markers: [{ k: 'circle', x: X(0.3), r: 1000 }] })); assert.equal(gc(), 5, 'a Ceiling Drop moves it');
  applyRecord(c, { kind: 'mega', at: START + 30000 }); assert.equal(gc(), 6, 'the merge');
  applyRecord(c, atk(5, 'twin_stinger_beams', START + 40000, { markers: [line, line] })); assert.equal(gc(), 7, 'the Twin Stinger Beams aim both tails');
  applyRecord(c, atk(6, 'claw_mortar', START + 45000)); assert.equal(gc(), 8, 'a Claw Mortar raises the claws');
  // the Hydra (C9c): its Neon Darts turn its whole upper body toward their side in phase 1 (the coil
  // twists, the collar and the heads swing) and the Laser Grid settles the Overlord's sway; the EMP
  // Pulse pitches the middle head (RL-40) and the Glitch Missiles the side heads: all four move it
  const h = createScript({ bossId: 'hydra', seed: 1, openAt: OPEN });
  const gh = () => h.records.gen;
  const strip = (x01) => [{ k: 'strip', x0: X(x01) - 900, x1: X(x01) + 900 }];
  applyRecord(h, atk(1, 'neon_darts', START + 1000, { markers: strip(0.75) })); assert.equal(gh(), 1, 'Neon Darts turn the body');
  applyRecord(h, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(gh(), 2, 'a phase');
  applyRecord(h, atk(2, 'minion_spark_snake', START + 13000)); assert.equal(gh(), 2, 'a spark snake\'s zap');
  applyRecord(h, { kind: 'phase', phase: 3, at: START + 20000 }); assert.equal(gh(), 3, 'a phase');
  applyRecord(h, atk(3, 'glitch_missiles', START + 25000)); assert.equal(gh(), 4, 'Glitch Missiles pitch the side heads');
  applyRecord(h, atk(4, 'emp_pulse', START + 30000, { markers: strip(0.5) })); assert.equal(gh(), 5, 'the EMP Pulse pitches the middle head');
  applyRecord(h, { kind: 'mega', at: START + 40000 }); assert.equal(gh(), 6, 'the merge');
  applyRecord(h, atk(5, 'laser_grid', START + 50000, { markers: [line] })); assert.equal(gh(), 7, 'the Laser Grid settles the sway');
  // MOVES measured, not declared (Plan S: every record that moves the boss or a part; spec 5.8: a
  // shell never passes through the art): each Hydra weapon in each form the server throws it in (the
  // Overlord its phase's too, spec 3.0), its beat against the same records without it. A weapon whose
  // beat moves the body or turns a part's frame is in MOVES (ruling C9-F10, for every boss: the end of
  // this test measures Cratermaw's and the Scorpion's too, and holds every boss weapon to its measure).
  const hm = (w, recs, markers) => {
    const t0 = START + 30000, a = atk(99, w, t0, { markers });
    const without = scriptOf('hydra', recs), withIt = scriptOf('hydra', [...recs, a]);
    let most = 0;
    for (let tm = t0; tm <= a.a.impactAt + 3000; tm += 10) {
      const p = poseAt(withIt, tm), q = poseAt(without, tm);
      most = Math.max(most, Math.abs(p.x01 - q.x01), Math.abs(p.y01 - q.y01));
      for (const part of PARTS.hydra) most = Math.max(most, Math.abs(p.parts[part].x01 - q.parts[part].x01), Math.abs(p.parts[part].y01 - q.parts[part].y01), angle(p.parts[part].rot, q.parts[part].rot));
    }
    return most;
  };
  const ph = (n) => ({ kind: 'phase', phase: n, at: START }), merge = { kind: 'mega', at: START + 10000 };
  const circles = [{ k: 'circle', x: X(0.15), r: 800 }, { k: 'circle', x: X(0.8), r: 800 }];
  for (const [w, recs, markers, form] of [
    ['neon_darts', [], strip(0.75), 'phase 1'], ['neon_darts', [ph(2)], strip(0.8), 'phase 2'], ['neon_darts', [merge], strip(0.2), 'the Overlord in phase 1'],
    ['glitch_missiles', [ph(3)], circles, 'phase 3'], ['glitch_missiles', [ph(3), merge], circles, 'the Overlord in phase 3'],
    ['emp_pulse', [ph(3)], strip(0.5), 'phase 3'], ['emp_pulse', [ph(3), merge], strip(0.5), 'the Overlord in phase 3'],
    ['laser_grid', [merge], [line], 'the Overlord'],
  ]) {
    const m = hm(w, recs, markers);
    seen('hydra', w, m);
    assert.ok(m > 0.01, `${w} in ${form} plays no beat (its parts move ${m.toFixed(4)})`);
    assert.equal(MOVES[w], true, `${w} in ${form} moves the Hydra's parts (${m.toFixed(3)} of the frame or rad), so it must be in MOVES`);
  }
  // Stormwing (C9d): a Broadside or a Railstorm turns it to face its fan or its first circle and
  // pitches it to fire, a Carpet Bomb flies its run, Chain Lightning throws its head up (its act
  // special, the wings flared): each moves the body or turns a part's frame in some form the server
  // throws it in (the sky raid's substitute Broadside and the mega form's Carpet Bomb bay play on the
  // battery and the bay only), so all four are in MOVES, measured as the Hydra's are
  const w = createScript({ bossId: 'stormwing', seed: 1, openAt: OPEN });
  const gw = () => w.records.gen;
  const stripC = (x01) => [{ k: 'strip', x0: X(x01) - 1600, x1: X(x01) + 1600 }], chainM = [{ k: 'chain', h: 'aa' }];
  applyRecord(w, atk(1, 'broadside', START + 1000, { markers: fan(0.2) })); assert.equal(gw(), 1, 'a Broadside');
  applyRecord(w, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(gw(), 2, 'a phase');
  applyRecord(w, atk(2, 'carpet_bomb', START + 14000, { markers: stripC(0.4) })); assert.equal(gw(), 3, 'a Carpet Bomb run');
  applyRecord(w, atk(3, 'minion_wingling', START + 16000)); assert.equal(gw(), 3, 'a Wingling\'s bolt');
  applyRecord(w, { kind: 'phase', phase: 3, at: START + 20000 }); assert.equal(gw(), 4, 'a phase');
  applyRecord(w, atk(4, 'chain_lightning', START + 25000, { markers: chainM })); assert.equal(gw(), 5, 'Chain Lightning');
  applyRecord(w, { kind: 'mega', at: START + 30000 }); assert.equal(gw(), 6, 'the merge');
  applyRecord(w, atk(5, 'railstorm', START + 40000)); assert.equal(gw(), 7, 'a Railstorm');
  const sw = (wp, recs, markers) => {
    const t0 = START + 30000, a = atk(99, wp, t0, { markers });
    const without = scriptOf('stormwing', recs), withIt = scriptOf('stormwing', [...recs, a]);
    let most = 0, beat = false;
    for (let tm = t0; tm <= a.a.impactAt + 3000; tm += 10) {
      const p = poseAt(withIt, tm), q = poseAt(without, tm);
      most = Math.max(most, Math.abs(p.x01 - q.x01), Math.abs(p.y01 - q.y01));
      for (const part of PARTS.stormwing) most = Math.max(most, Math.abs(p.parts[part].x01 - q.parts[part].x01), Math.abs(p.parts[part].y01 - q.parts[part].y01), angle(p.parts[part].rot, q.parts[part].rot));
      if (!beat) try { assert.deepEqual(plain(artPoseAt(withIt, tm)), plain(artPoseAt(without, tm))); } catch { beat = true; }
    }
    return { most, beat };
  };
  const mergeS = { kind: 'mega', at: START + 10000 }, most = {};
  for (const [wp, recs, markers, form] of [
    ['broadside', [], fan(0.2), 'phase 1'], ['broadside', [ph(2)], fan(-1.5), 'the sky raid (a far lane\'s substitute)'], ['broadside', [mergeS], fan(0.8), 'the mega form'],
    ['carpet_bomb', [ph(2)], stripC(0.4), 'the sky raid'], ['carpet_bomb', [mergeS], stripC(0.4), 'the mega form'],
    ['chain_lightning', [ph(3)], chainM, 'phase 3'], ['chain_lightning', [mergeS], chainM, 'the mega form'],
    ['railstorm', [mergeS], [{ k: 'circle', x: X(0.8), r: 650 }], 'the mega form'],
  ]) {
    const { most: m, beat } = sw(wp, recs, markers);
    assert.ok(beat, `${wp} in ${form} plays no beat`);
    most[wp] = Math.max(most[wp] || 0, m);
  }
  for (const [wp, m] of Object.entries(most)) {
    seen('stormwing', wp, m);
    assert.ok(m > 0.01, `${wp} never moves Stormwing's body or turns a part (${m.toFixed(4)})`);
    assert.equal(MOVES[wp], true, `${wp} moves Stormwing's body or turns a part (${m.toFixed(3)} of the frame or rad), so it must be in MOVES`);
  }
  // The Eclipse Warden (C9e): its Sunfire Orbs charge and throw its arms (turning it to face their side
  // first where it faces away), its Temple Stomp lifts a leg and slams its body down, its Corona Flare
  // spreads its arms, the Titan's Black Sun turns it to the flank and launches, its Sun Chakrams flare
  // its arms: each moves the body or turns a part's frame in some form the server throws it in (the Titan
  // its phase's too, spec 3.0), so all five are in MOVES, measured as the Hydra's are. Its Shadow Meteors
  // fall from the eclipse while its arms stay raised in Totality's stance: they move nothing.
  const wd = createScript({ bossId: 'warden', seed: 1, openAt: OPEN });
  const gd = () => wd.records.gen;
  const stripW = (x01) => [{ k: 'strip', x0: X(x01) - 1000, x1: X(x01) + 1000 }];
  const pair = [{ k: 'circle', x: X(0.35), r: 500 }, { k: 'circle', x: X(0.65), r: 500 }];
  applyRecord(wd, atk(1, 'sunfire_orbs', START + 1000, { markers: [{ k: 'circle', x: X(0.8), r: 700 }] })); assert.equal(gd(), 1, 'Sunfire Orbs');
  applyRecord(wd, atk(2, 'temple_stomp', START + 5000, { markers: [...stripW(0.2), ...stripW(0.8)] })); assert.equal(gd(), 2, 'a Temple Stomp');
  applyRecord(wd, { kind: 'phase', phase: 2, at: START + 9000 }); assert.equal(gd(), 3, 'a phase');
  applyRecord(wd, atk(3, 'corona_flare', START + 13000, { markers: [...stripW(0.2), ...stripW(0.8)] })); assert.equal(gd(), 4, 'a Corona Flare');
  applyRecord(wd, atk(4, 'minion_sentinel', START + 15000)); assert.equal(gd(), 4, 'a Sentinel\'s dart');
  applyRecord(wd, { kind: 'phase', phase: 3, at: START + 20000 }); assert.equal(gd(), 5, 'a phase');
  applyRecord(wd, atk(5, 'shadow_meteors', START + 25000)); assert.equal(gd(), 5, 'Shadow Meteors move nothing');
  applyRecord(wd, { kind: 'mega', at: START + 30000 }); assert.equal(gd(), 6, 'the merge');
  applyRecord(wd, atk(6, 'black_sun', START + 40000, { markers: [{ k: 'circle', x: X(0.2), r: 1600 }] })); assert.equal(gd(), 7, 'the Black Sun');
  applyRecord(wd, atk(7, 'sun_chakrams', START + 46000, { markers: pair })); assert.equal(gd(), 8, 'the Sun Chakrams');
  assert.ok(!MOVES.shadow_meteors, 'the Shadow Meteors are not in MOVES');
  const wm = (wp, recs, markers) => {
    const t0 = START + 30000, a = atk(99, wp, t0, { markers });
    const without = scriptOf('warden', recs), withIt = scriptOf('warden', [...recs, a]);
    let most = 0;
    for (let tm = t0 - 2000; tm <= a.a.impactAt + 3000; tm += 10) {
      const p = poseAt(withIt, tm), q = poseAt(without, tm);
      most = Math.max(most, Math.abs(p.x01 - q.x01), Math.abs(p.y01 - q.y01));
      for (const part of PARTS.warden) most = Math.max(most, Math.abs(p.parts[part].x01 - q.parts[part].x01), Math.abs(p.parts[part].y01 - q.parts[part].y01), angle(p.parts[part].rot, q.parts[part].rot));
    }
    return most;
  };
  const mergeW = (at) => ({ kind: 'mega', at }), mostW = {};
  const orbsR = [{ k: 'circle', x: X(0.8), r: 700 }, { k: 'circle', x: X(0.85), r: 700 }], orbsL = [{ k: 'circle', x: X(0.15), r: 700 }];
  for (const [wp, recs, markers, form] of [
    ['sunfire_orbs', [], orbsR, 'phase 1, facing its side'], ['sunfire_orbs', [], orbsL, 'phase 1, facing away'], ['sunfire_orbs', [ph(3)], orbsL, 'Totality'],
    ['sunfire_orbs', [ph(3), mergeW(START + 10000)], orbsR, 'the Titan in phase 3'],
    ['temple_stomp', [], [...stripW(0.2), ...stripW(0.8)], 'phase 1'], ['temple_stomp', [mergeW(START + 10000)], [...stripW(0.2), ...stripW(0.8)], 'the Titan in phase 1'],
    ['corona_flare', [ph(2)], [...stripW(0.2), ...stripW(0.8)], 'the ascension'], ['corona_flare', [ph(2), mergeW(START + 10000)], [...stripW(0.2), ...stripW(0.8)], 'the Titan in phase 2'],
    ['black_sun', [mergeW(START + 10000)], [{ k: 'circle', x: X(0.2), r: 1600 }], 'the Titan, the left flank'], ['black_sun', [mergeW(START + 10000)], [{ k: 'circle', x: X(0.8), r: 1600 }], 'the Titan, the right flank'],
    ['sun_chakrams', [mergeW(START + 10000)], pair, 'the Titan'],
  ]) {
    const m = wm(wp, recs, markers);
    assert.ok(m > 0.01, `${wp} in ${form} plays no beat (the Warden's parts move ${m.toFixed(4)})`);
    mostW[wp] = Math.max(mostW[wp] || 0, m);
  }
  for (const [wp, m] of Object.entries(mostW)) {
    seen('warden', wp, m);
    assert.equal(MOVES[wp], true, `${wp} moves the Warden's body or turns a part (${m.toFixed(3)} of the frame or rad), so it must be in MOVES`);
  }
  for (const [recs, form] of [[[ph(3)], 'Totality'], [[ph(3), mergeW(START + 10000)], 'the Titan']]) {
    const m = wm('shadow_meteors', recs, [{ k: 'circle', x: X(0.2), r: 600, at: START + 31500 }, { k: 'circle', x: X(0.3), r: 600, at: START + 31900 }]);
    seen('warden', 'shadow_meteors', m);
    assert.equal(m, 0, `the Shadow Meteors in ${form} move the Warden (${m})`);
  }
  // Cratermaw and the Crystal Scorpion (ruling C9-F10, task C9f), measured as the Hydra's are: each
  // weapon in each form the server throws it in (a far lane's substitute too, spec 3.0, and the mega
  // form its phase's weapons). Cratermaw's Regolith Spit scoops and spits with its arms and its
  // Orbital Drill charges them; the Scorpion's Shard Volley whips its tail, its Stinger Laser and Twin
  // Stinger Beams aim its tails, its Claw Mortar raises its claws: each turns a part's frame, so all six
  // are in MOVES with the body attacks (RL-40). Two forms play no beat and are left out of the list:
  // the mega form's Moon Slam (spec 3.0: it never flies, the slam lands with the body standing) and its
  // Regolith Spit (the mega form's arms are its stance's: the spit's act moves the body 0.0026, its
  // arms not at all; the art has no mega spit, a G1 item).
  const moveOf = (boss, recs, w, markers) => {
    const t0 = START + 30000, a = atk(99, w, t0, { markers }).a, add = [{ kind: 'atk', a }];
    if (WEAPONS[w].track) {
      // a tracking attack's lock, as the server sends it (R8)
      const lockAt = a.impactAt - WEAPONS[w].track.lockBeforeMs;
      a.track = [{ h: 'aa', lockAt }];
      add.push({ kind: 'atk', a: { ...a, lockAt } });
    }
    const without = scriptOf(boss, recs), withIt = scriptOf(boss, [...recs, ...add]);
    let most = 0;
    for (let tm = t0 - 2000; tm <= a.impactAt + 3000; tm += 10) {
      const p = poseAt(withIt, tm), q = poseAt(without, tm);
      most = Math.max(most, Math.abs(p.x01 - q.x01), Math.abs(p.y01 - q.y01));
      for (const part of PARTS[boss]) most = Math.max(most, Math.abs(p.parts[part].x01 - q.parts[part].x01), Math.abs(p.parts[part].y01 - q.parts[part].y01), angle(p.parts[part].rot, q.parts[part].rot));
    }
    return most;
  };
  const circ = (x01, r) => ({ k: 'circle', x: X(x01), r }), along = (x01, half) => ({ k: 'strip', x0: X(x01) - half, x1: X(x01) + half });
  const spit = [circ(0.6, 450), circ(0.7, 450), circ(0.8, 450)], lineAt = (x01, dir) => ({ k: 'line', x0: X(x01) - dir * 1200, y0: 0, x1: X(x01) + dir * 1200, y1: 0, w: 0 });
  for (const [boss, wp, recs, markers, form] of [
    ['cratermaw', 'regolith_spit', [], spit, 'phase 1'], ['cratermaw', 'regolith_spit', [ph(2)], spit, 'phase 2 (the Moon Slam\'s substitute)'], ['cratermaw', 'regolith_spit', [ph(3)], spit, 'phase 3 (the Undermine\'s substitute)'],
    ['cratermaw', 'orbital_drill', [merge], [{ k: 'beam', x: X(0.3), w: 600 }], 'the mega form'],
    ['cratermaw', 'drill_charge', [], [along(0.2, 1100)], 'phase 1'], ['cratermaw', 'drill_charge', [merge], [along(0.2, 1100)], 'the mega form in phase 1'],
    ['cratermaw', 'moon_slam', [ph(2)], [{ k: 'circle', x: 23340, r: 1100 }], 'phase 2'], ['cratermaw', 'undermine', [ph(3)], [circ(0.3, 700)], 'phase 3'],
    ['cratermaw', 'crown_grinder', [merge], [along(0.3, 1300)], 'the mega form'],
    ['scorpion', 'shard_volley', [], [along(0.2, 1000)], 'phase 1'], ['scorpion', 'shard_volley', [merge], [along(0.2, 1000)], 'the mega form in phase 1'],
    ['scorpion', 'stinger_laser', [ph(2)], [lineAt(0.3, 1)], 'phase 2'], ['scorpion', 'stinger_laser', [ph(3)], [lineAt(0.3, 1)], 'phase 3 (the Ceiling Drop\'s substitute)'],
    ['scorpion', 'stinger_laser', [ph(2), merge], [lineAt(0.3, 1)], 'the mega form in phase 2'],
    ['scorpion', 'ceiling_drop', [ph(3)], [circ(0.4, 1000)], 'phase 3'],
    ['scorpion', 'twin_stinger_beams', [merge], [lineAt(0.3, 1), lineAt(0.7, -1)], 'the mega form'], ['scorpion', 'claw_mortar', [merge], [circ(0.3, 700), circ(0.7, 700)], 'the mega form'],
  ]) {
    const m = moveOf(boss, recs, wp, markers);
    seen(boss, wp, m);
    assert.ok(m > 0.01, `the ${boss}'s ${wp} in ${form} plays no beat (its parts move ${m.toFixed(4)})`);
  }
  // Every boss weapon of the server's is measured, and is in MOVES exactly when it moves the body or
  // turns a part's frame in some form (over 0.01 of the frame or rad); one that moves nothing measures
  // 0 and stays out (the Warden's Shadow Meteors), and none lies in between.
  for (const boss of MOVED) {
    for (const wp of Object.keys(WEAPONS).filter((w) => WEAPONS[w].boss === boss)) {
      const m = (measured[boss] || {})[wp];
      assert.ok(m !== undefined, `the ${boss}'s ${wp} is never measured`);
      assert.ok(m > 0.01 || m === 0, `the ${boss}'s ${wp} moves it ${m} at most, neither a beat nor nothing`);
      assert.equal(MOVES[wp] === true, m > 0.01, `the ${boss}'s ${wp} moves it ${m.toFixed(4)} at most, so it is ${m > 0.01 ? '' : 'not '}in MOVES`);
    }
  }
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
  return clientOrder(out);
}
// records in the order they reach a client
function clientOrder(out) {
  const arrive = (r) => (r.arrive !== undefined ? r.arrive : r.kind === 'atk' ? r.a.t0 : r.kind === 'end' ? r.end.at : r.at);
  return out.map((r, i) => ({ r, i, at: arrive(r) })).sort((p, q) => p.at - q.at || p.i - q.i).map((x) => ({ rec: (({ arrive: _, ...rest }) => rest)(x.r), at: x.at }));
}

// The Scorpion's: its Shard Volleys in phase 1, its Stinger Lasers from the
// wall and the roof, the phase-3 change while it is on the roof, Ceiling Drops
// from the climb, from the floor across the whole roof, beyond the roof's
// reach and after a long hang, a laser between drops, the merge, the mega
// form's weapons and a drop it never makes, a cancel, the end.
const line = (x01, dir) => ({ k: 'line', x0: X(x01) - dir * 1200, y0: 0, x1: X(x01) + dir * 1200, y1: 0, w: 0 });
function scorpionRecords() {
  const S = START, out = [];
  let id = 0;
  const a = (weapon, t0, markers) => {
    const rec = { id: ++id, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: id, targets: ['aa'] };
    out.push({ kind: 'atk', a: rec });
    return rec;
  };
  const circle = (x01, r = 1000) => ({ k: 'circle', x: X(x01), r });
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 1000, x1: X(x01) + 1000 });
  out.push({ kind: 'size', size: 'S', at: OPEN });
  a('shard_volley', S + 2000, [strip(0.2)]);
  a('shard_volley', S + 9000, [strip(0.8)]);
  out.push({ kind: 'size', size: 'M', at: S + 12000 });
  a('shard_volley', S + 15000, [strip(0.85)]);
  out.push({ kind: 'phase', phase: 2, at: S + 20000 });
  a('stinger_laser', S + 24000, [line(0.15, 1)]);                         // climbing the wall
  out.push({ kind: 'atk', a: { id: 900, weapon: 'minion_scorpling', t0: S + 27000, markerAt: S + 27000, impactAt: S + 27800, markers: [strip(0.3)], seed: 1, targets: ['aa'] } });
  a('stinger_laser', S + 28500, [line(0.8, -1)]);                         // from the roof
  out.push({ kind: 'phase', phase: 3, at: S + 31000 });                    // on the roof: it lets go
  a('ceiling_drop', S + 45000, [circle(0.245)]);                          // from the roof, back along it
  a('ceiling_drop', S + 50000, [circle(0.875)]);                          // from the floor, across the whole roof
  a('ceiling_drop', S + 54500, [circle(0.0833)]);                         // beyond the roof's reach
  out.push({ kind: 'size', size: 'L', at: S + 57000 });
  a('ceiling_drop', S + 66000, [circle(0.68)]);                           // after a long hang at the crown
  a('stinger_laser', S + 70000, [line(0.6, -1)]);                         // the far lane's substitute
  out.push({ kind: 'mega', at: S + 76000 });
  a('twin_stinger_beams', S + 84000, [line(0.2, 1), line(0.25, -1)]);
  a('claw_mortar', S + 89000, [circle(0.88, 700), circle(0.95, 700)]);
  a('ceiling_drop', S + 93000, [circle(0.32)]);                           // spec 3.0: the mega form stays on the stage
  a('shard_volley', S + 97000, [strip(0.2)]);
  const g = a('claw_mortar', S + 101000, [circle(0.1, 700)]);
  out.push({ kind: 'atk', a: { ...g, cancel: 1 }, arrive: S + 101600 });
  out.push({ kind: 'end', end: { kind: 'defeat', at: S + 106000 } });
  return clientOrder(out);
}
// The Hydra's: Neon Darts at each side and at both at once in phase 1 (a size
// step between), darts from the cable run going out and coming back and at a
// far lane, the phase-3 change while it is on the cable with a dart's beat
// still playing (its heads blast off and fly to the swarm), Glitch Missiles
// at one side and at both, EMP Pulses, the merge, Laser Grids (two at the
// server's own cadence, the second taking over in the first one's settle),
// the Overlord's phase-3 weapons (spec 3.0: Glitch Missiles and an EMP Pulse,
// each over a grid's settle), a cancel, the end.
function hydraRecords() {
  const S = START, out = [];
  let id = 0;
  const a = (weapon, t0, markers) => {
    const rec = { id: ++id, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: id, targets: ['aa'] };
    out.push({ kind: 'atk', a: rec });
    return rec;
  };
  const circle = (x01) => ({ k: 'circle', x: X(x01), r: 800 });
  const strip = (x01, len = 1800) => ({ k: 'strip', x0: X(x01) - len / 2, x1: X(x01) + len / 2 });
  out.push({ kind: 'size', size: 'S', at: OPEN });
  a('neon_darts', S + 2000, [strip(0.75)]);
  a('neon_darts', S + 9000, [strip(0.2)]);
  out.push({ kind: 'size', size: 'M', at: S + 12000 });
  a('neon_darts', S + 15000, [strip(0.15), strip(0.85)]);                 // both sides at once
  out.push({ kind: 'phase', phase: 2, at: S + 20000 });                   // its loop from 22 s
  a('neon_darts', S + 25000, [strip(0.86)]);                              // the run out, facing its way
  out.push({ kind: 'atk', a: { id: 900, weapon: 'minion_spark_snake', t0: S + 27000, markerAt: S + 27000, impactAt: S + 27600, markers: [strip(0.3, 400)], seed: 1, targets: ['aa'] } });
  a('neon_darts', S + 30500, [strip(0.3)]);                               // the run back, looking over its shoulder
  a('neon_darts', S + 34000, [strip(-0.5)]);                              // a far lane
  a('neon_darts', S + 40000, [strip(0.84)]);                              // at the far end of the run
  out.push({ kind: 'phase', phase: 3, at: S + 40300 });                   // on the cable, the dart's beat still playing at the heads' blast-off
  a('glitch_missiles', S + 46000, [circle(0.1), circle(0.2)]);
  a('emp_pulse', S + 51000, [strip(0.5, 3000)]);
  a('glitch_missiles', S + 55000, [circle(0.7), circle(0.9), circle(0.2)]);   // both sides
  out.push({ kind: 'size', size: 'L', at: S + 58000 });
  a('emp_pulse', S + 61000, [strip(0.4, 3000)]);
  out.push({ kind: 'mega', at: S + 66000 });
  a('laser_grid', S + 75000, [line(0.58, 1), line(0.42, -1)]);
  a('laser_grid', S + 78150, [line(0.66, 1), line(0.34, -1)]);           // 3,150 ms on: in the first one's settle
  a('glitch_missiles', S + 81300, [circle(0.2), circle(0.8)]);            // the Overlord's phase weapons, over the settle
  a('laser_grid', S + 84000, [line(0.7, 1), line(0.3, -1)]);
  a('emp_pulse', S + 87100, [strip(0.5, 3000)]);                          // the server's soonest: over the grid's settle
  const g = a('laser_grid', S + 92000, [line(0.6, 1)]);
  out.push({ kind: 'atk', a: { ...g, cancel: 1 }, arrive: S + 92600 });
  out.push({ kind: 'end', end: { kind: 'defeat', at: S + 96000 } });
  return clientOrder(out);
}
// Stormwing's: Broadsides in phase 1 facing their fan's side, from facing away (it turns first), at two
// targets (the fan on the side it faces) and at a far lane, a size step between; the take-off into the
// sky raid; Carpet Bomb runs across the loop (one at two strips), a Wingling's bolt, the far lane's
// substitute Broadside over the flight; the landing into phase 3; Chain Lightnings standing, after a
// size step and over the lift; the merge; Railstorms facing their side and from mid-turn (it turns
// back), a Chain Lightning over the mega form, a cancel, the end.
function stormwingRecords() {
  const S = START, out = [];
  let id = 0;
  const a = (weapon, t0, markers, extra = {}) => {
    const W = WEAPONS[weapon], rec = { id: ++id, weapon, t0, markerAt: t0, impactAt: t0 + W.leadMs, markers, seed: id, targets: ['aa'] };
    out.push({ kind: 'atk', a: rec });
    if (W.track) {
      rec.track = [{ h: 'aa', lockAt: t0 + W.track.followMs }];
      out.push({ kind: 'atk', a: { ...rec, lockAt: t0 + W.track.followMs, markers: extra.lockTo }, arrive: t0 + W.track.followMs });
    }
    return rec;
  };
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 1600, x1: X(x01) + 1600 });
  const circle = (x01) => ({ k: 'circle', x: X(x01), r: 650 });
  const chain = [{ k: 'chain', h: 'aa' }];
  out.push({ kind: 'size', size: 'S', at: OPEN });
  a('broadside', S + 2000, fan(0.15));                                   // facing its fan (the left)
  a('broadside', S + 7500, fan(0.15));                                   // facing the right: it turns first
  out.push({ kind: 'size', size: 'M', at: S + 12000 });
  a('broadside', S + 14500, [...fan(0.8), ...fan(0.2)]);                  // two targets: the fan it faces
  a('broadside', S + 18700, fan(-1.4));                                  // a far lane
  out.push({ kind: 'phase', phase: 2, at: S + 24000 });                   // it takes off: the loop from 26 s
  a('carpet_bomb', S + 29000, [strip(0.3)]);
  out.push({ kind: 'atk', a: { id: 900, weapon: 'minion_wingling', t0: S + 31000, markerAt: S + 31000, impactAt: S + 31800, markers: [strip(0.4)], seed: 1, targets: ['aa'] } });
  a('carpet_bomb', S + 33000, [strip(0.75)]);
  a('broadside', S + 37000, fan(-1.5));                                  // the far lane's substitute
  a('carpet_bomb', S + 41500, [strip(0.6), strip(0.2)]);                  // two strips: the run over the first
  out.push({ kind: 'phase', phase: 3, at: S + 46000 });                   // it comes down: the loop from 48 s
  a('chain_lightning', S + 51000, chain);
  out.push({ kind: 'size', size: 'L', at: S + 55000 });
  a('chain_lightning', S + 56500, chain);
  a('chain_lightning', S + 59200, chain);                                 // over the lift for the next landing
  out.push({ kind: 'mega', at: S + 64000 });                              // its loop from 70 s
  a('railstorm', S + 72000, [circle(0.2), circle(0.1)], { lockTo: [circle(0.22), circle(0.12)] });
  a('chain_lightning', S + 78000, chain);
  a('railstorm', S + 83000, [circle(0.85)], { lockTo: [circle(0.83)] });  // mid-turn to the left: it turns back
  const g = a('chain_lightning', S + 90000, chain);
  out.push({ kind: 'atk', a: { ...g, cancel: 1 }, arrive: S + 90600 });
  out.push({ kind: 'end', end: { kind: 'defeat', at: S + 96000 } });
  return clientOrder(out);
}
// The Warden's: Sunfire Orbs in phase 1 at the side it faces, at the other side (it turns to face them
// and back), at both sides and at a far lane from mid-turn, a Temple Stomp mid-walk, a size step; the
// ascension: Corona Flares on the figure-eight (both of the art's windows), a Sentinel's dart; Totality:
// Sunfire Orbs at the side it flies toward and at the other, Shadow Meteors, a size step; the merge; the
// Black Sun at each flank, the Sun Chakrams, the Titan's phase-3 Sunfire Orbs and Shadow Meteors, a
// cancel, the end.
function wardenRecords() {
  const S = START, out = [];
  let id = 0;
  const a = (weapon, t0, markers) => {
    const W = WEAPONS[weapon], rec = { id: ++id, weapon, t0, markerAt: t0, impactAt: t0 + W.leadMs, markers, seed: id, targets: ['aa'] };
    if (W.apartMs) { markers.forEach((m, i) => { m.at = t0 + W.leadMs + i * W.apartMs; }); rec.impactAt = Math.max(...markers.map((m) => m.at)); }
    out.push({ kind: 'atk', a: rec });
    return rec;
  };
  const circle = (x01, r = 700) => ({ k: 'circle', x: X(x01), r });
  const strip = (x01, len = 2000) => ({ k: 'strip', x0: X(x01) - len / 2, x1: X(x01) + len / 2 });
  out.push({ kind: 'size', size: 'S', at: OPEN });
  a('sunfire_orbs', S + 2500, [circle(0.8), circle(0.85)]);                 // facing right at xR: no turn
  a('temple_stomp', S + 7300, [strip(0.2), strip(0.8)]);                    // walking to the left
  a('sunfire_orbs', S + 9500, [circle(0.8), circle(0.9)]);                  // facing left: it turns first
  out.push({ kind: 'size', size: 'M', at: S + 12000 });
  a('sunfire_orbs', S + 14000, [circle(0.1), circle(0.85), circle(0.9)]);   // both sides: the one it faces
  a('sunfire_orbs', S + 18500, [circle(-1.5), circle(-1.45)]);              // a far lane, from mid-turn
  out.push({ kind: 'phase', phase: 2, at: S + 24000 });                     // it ascends: the loop from 26 s
  a('corona_flare', S + 28000, [strip(0.15, 2400), strip(0.85, 2400)]);
  out.push({ kind: 'atk', a: { id: 900, weapon: 'minion_sentinel', t0: S + 31000, markerAt: S + 31000, impactAt: S + 31800, markers: [strip(0.4, 500)], seed: 1, targets: ['aa'] } });
  a('corona_flare', S + 34500, [strip(0.3, 2400), strip(0.7, 2400)]);
  a('corona_flare', S + 41000, [strip(0.1, 2400), strip(0.9, 2400)]);
  out.push({ kind: 'phase', phase: 3, at: S + 46000 });                     // Totality: the loop from 48 s
  a('sunfire_orbs', S + 50000, [circle(0.8), circle(0.85)]);
  a('shadow_meteors', S + 53500, [circle(0.2, 600), circle(0.3, 600), circle(0.75, 600), circle(0.85, 600)]);
  out.push({ kind: 'size', size: 'L', at: S + 55000 });
  a('sunfire_orbs', S + 57000, [circle(0.15), circle(0.2)]);                // flying right: it turns to the left
  out.push({ kind: 'mega', at: S + 64000 });                                // the Titan's loop from 70 s
  a('black_sun', S + 72000, [circle(0.2, 1600)]);
  a('black_sun', S + 80000, [circle(0.8, 1600)]);
  a('sun_chakrams', S + 86000, [circle(0.35, 500), circle(0.65, 500)]);
  a('sunfire_orbs', S + 90000, [circle(0.15), circle(0.2)]);
  a('shadow_meteors', S + 94000, [circle(0.4, 600), circle(0.6, 600), circle(0.1, 600), circle(0.9, 600)]);
  const g = a('black_sun', S + 100000, [circle(0.75, 1600)]);
  out.push({ kind: 'atk', a: { ...g, cancel: 1 }, arrive: S + 100600 });
  out.push({ kind: 'end', end: { kind: 'defeat', at: S + 106000 } });
  return clientOrder(out);
}
const FIGHT = { cratermaw: fightRecords, scorpion: scorpionRecords, hydra: hydraRecords, stormwing: stormwingRecords, warden: wardenRecords };

// ---- 6. purity --------------------------------------------------------------------------------
t('the same records give the same pose', () => {
  for (const boss of MOVED) {
    const F = FIGHT[boss]();
    const one = scriptOf(boss, F.map((x) => x.rec)), two = scriptOf(boss, F.map((x) => x.rec));
    const R = one.records;
    const snap = createScript({ bossId: boss, seed: 7, openAt: OPEN }, { phases: R.phases, size: R.size, attacks: R.attacks, megaAt: R.megaAt, end: R.end });
    assert.equal(snap.records.gen, R.gen, `${boss}: a snap counts the same generations`);
    for (let i = 0; i < 200; i++) {
      const tm = OPEN + i * 613.7;
      const p = poseAt(one, tm);
      assert.deepEqual(poseAt(two, tm), p, `${boss} at ${tm}`);
      assert.deepEqual(poseAt(snap, tm), p, `${boss}: the snap's at ${tm}`);
      assert.deepEqual(weakSpotAt(two, tm), weakSpotAt(one, tm));
      const A = artPoseAt(one, tm), B = artPoseAt(two, tm);
      assert.deepEqual(plain(B), plain(A));
      // the Scorpion's root path, around the moment as its gait reads it
      if (A.rootAt) for (const dt of [-0.5, -0.1, 0, 0.2, 0.4]) assert.deepEqual(B.rootAt(A.t + dt), A.rootAt(A.t + dt));
    }
  }
  // nothing in the module reads a clock or draws a random number
  const src = readFileSync(new URL('../public/wb/boss-script.js', import.meta.url), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
  assert.ok(!/Math\.random|\bDate\b|performance\.|document\.|window\./.test(src), 'the boss script reads a clock, a random number or the page');
});

// ---- 7. the weak spot's exposure ----------------------------------------------------------------
// Cratermaw: the louvres open after every eruption in phase 3 and the core is
// exposed for 3 s (spec 3.1; the art opens them 0.5 s after the eruption, k
// 2.0, and closes them at k 5.2). The Scorpion's plate after each Ceiling Drop
// (C9b, below), the Warden's Totality (C9e, below).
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

  // The Scorpion (spec 3.2): "after each Ceiling Drop the plate swings open and the core is
  // exposed". The art swings it open 0.2 s after the landing (lt 11.7-12.0) and shuts it 2.1 s
  // later (1.6-1.9 of the next loop): exposed while it is open at all, "double damage while the
  // plate is open", its glow (and so the circle) growing to 3.8 / 2.2 of the core open.
  const sc = scriptOf('scorpion', scorpionRecords().map((x) => x.rec));
  const drops = sc.records.attacks.filter((a) => a.weapon === 'ceiling_drop' && sc.records.megaAt > a.impactAt);
  assert.equal(drops.length, 4);
  for (const d of drops) {
    const shut = [];
    for (let tm = d.t0 - 500; tm < d.impactAt + 3000; tm += 10) if (weakSpotAt(sc, tm).exposed) shut.push(tm);
    const from = shut[0] - d.impactAt, to = shut[shut.length - 1] - d.impactAt;
    assert.ok(shut.length === Math.round((to - from) / 10) + 1, `the drop at ${d.t0 - START}: exposed in more than one stretch`);
    assert.ok(from >= 200 && from <= 220 && to >= 2380 && to <= 2400, `the drop at ${d.t0 - START}: exposed ${from}..${to} ms after the landing, not from the plate swinging open (0.2 s) to its shutting (2.4 s)`);
    // crouched on the landing spot, shut (+150) and open (+700): the circle grows as the glow does
    const grow = weakSpotAt(sc, d.impactAt + 700).r01 / weakSpotAt(sc, d.impactAt + 150).r01;
    assert.ok(Math.abs(grow / (3.8 / 2.2) - 1) < 0.005, `the open plate grows the circle ${grow.toFixed(4)} times, not as the glow grows`);
  }
  // never in phases 1 and 2, nor with the mega form's armour (its plate stays shut)
  for (let tm = OPEN; tm < START + 108000; tm += 100) {
    if (drops.some((d) => tm >= d.impactAt && tm <= d.impactAt + 2400)) continue;
    assert.equal(weakSpotAt(sc, tm).exposed, false, `the Scorpion's core exposed at ${tm - START} with no Ceiling Drop`);
  }

  // The Hydra (spec 3.3): the middle head's gold core between its visors, double damage always and
  // nothing that opens it more (R16: exposure is in r01, and the Hydra has none), so never exposed;
  // its circle sits on the middle head's brow wherever the head is, and in phase 3 it flies loose
  // with the head (brighter as the EMP charges, which is the drawing's glow, not a larger circle).
  const hy = scriptOf('hydra', hydraRecords().map((x) => x.rec));
  let lo = Infinity, hi = -Infinity;
  for (let tm = OPEN; tm < START + 100000; tm += 50) {
    const w = weakSpotAt(hy, tm), p = poseAt(hy, tm), hm = p.parts.headM;
    assert.equal(w.exposed, false, `the Hydra's core exposed at ${tm - START}`);
    const d = Math.hypot((w.x01 - hm.x01) * WB_FW, (w.y01 - hm.y01) * WB_H);
    assert.ok(d < 4 * w.r01 * WB_H, `the Hydra's weak spot is ${d.toFixed(0)} units from the middle head at ${tm - START}`);
    if (tm >= START + 42300 && tm < START + 66000) { lo = Math.min(lo, w.x01); hi = Math.max(hi, w.x01); }
  }
  assert.ok(hi - lo > 0.02, `the weak spot never flies loose in phase 3 (x01 ${lo.toFixed(4)}..${hi.toFixed(4)})`);

  // Stormwing (spec 3.4): the chest turbine through its chest, "visible on both flanks": double damage
  // always and nothing that opens it more, so never exposed; its circle on the flank toward the viewer,
  // in front of the hip (the turbine sits 15 frame units forward of it), wherever the boss flies
  const st = scriptOf('stormwing', stormwingRecords().map((x) => x.rec));
  const flanks = new Set();
  for (let tm = OPEN; tm < START + 100000; tm += 50) {
    const w = weakSpotAt(st, tm), p = poseAt(st, tm);
    assert.equal(w.exposed, false, `Stormwing's turbine exposed at ${tm - START}`);
    const d = Math.hypot((w.x01 - p.x01) * WB_FW, (w.y01 - p.y01) * WB_H);
    assert.ok(d < p.r01 * WB_H && w.r01 > 0 && w.r01 < p.r01, `Stormwing's weak spot is ${d.toFixed(0)} units from its hip at ${tm - START} (r ${w.r01})`);
    flanks.add(p.facing);
  }
  assert.equal(flanks.size, 2, 'its weak spot never shows on the other flank');

  // The Eclipse Warden (spec 3.5): the eclipse core in its chest, which "blazes brighter in Totality"
  // (spec 2.8: exposed more; R16: exposure is in r01): its circle is larger in phase 3 than in phase 1
  // (by the core's inner light, WEAK_GROW above), exposed in Totality and in the Titan (titanQ's expose
  // 0.6, its weak spot open, spec 3.0), never in phases 1 and 2; always on the chest.
  const wd = scriptOf('warden', wardenRecords().map((x) => x.rec)), R = wd.records;
  const p2At = R.phases.find((p) => p.phase === 2).at, p3At = R.phases.find((p) => p.phase === 3).at;
  const med = (v) => v.slice().sort((p, q) => p - q)[v.length >> 1];
  const r1 = [], r3 = [];
  for (let tm = OPEN; tm < R.end.at; tm += 50) {
    const w = weakSpotAt(wd, tm), p = poseAt(wd, tm);
    const inP3 = tm >= p3At && tm < R.megaAt, mega = tm >= R.megaAt;
    assert.equal(w.exposed, inP3 || mega, `the Warden's core exposed ${w.exposed} at ${tm - START} (phase ${p.phase}, mega ${p.mega})`);
    const d = Math.hypot((w.x01 - p.x01) * WB_FW, (w.y01 - p.y01) * WB_H);
    assert.ok(d < p.r01 * WB_H * 0.4 && w.r01 > 0 && w.r01 < p.r01, `the Warden's weak spot is ${d.toFixed(0)} units from its body at ${tm - START} (r ${w.r01})`);
    // size M in both (phase 1 from 12 s, Totality before the size step at 55 s), standing or flying as approved
    if (tm >= START + 12000 && tm < p2At) r1.push(w.r01);
    if (tm >= p3At + TRANSITION_MS && tm < START + 55000) r3.push(w.r01);
  }
  assert.ok(med(r3) > 1.25 * med(r1), `the Warden's core is no larger a target in Totality (median r01 ${med(r3).toFixed(5)} against ${med(r1).toFixed(5)} in phase 1)`);
  note(`the Warden's weak circle: median r01 ${med(r1).toFixed(5)} in phase 1, ${med(r3).toFixed(5)} in Totality (size M)`);
});

// ---- 8. the stub's shape ---------------------------------------------------------------------
t('the server\'s stub has the same shape', () => {
  const keys = (o) => Object.keys(o).sort();
  for (const boss of MOVED) {
    const recs = FIGHT[boss]().map((x) => x.rec);
    const real = scriptOf(boss, recs);
    const stub = STUB.createScript({ bossId: boss, seed: 7, openAt: OPEN });
    for (const r of recs) STUB.applyRecord(stub, r);
    for (const tm of [OPEN, START + 5000, START + 26000, START + 31000, START + 45500, START + 56000, START + 90000]) {
      const p = poseAt(real, tm), q = STUB.poseAt(stub, tm);
      assert.deepEqual(keys(p), keys(q), `${boss} poseAt`);
      for (const part of PARTS[boss]) assert.deepEqual(keys(p.parts[part]), keys(q.parts.body), `${boss} parts.${part}`);
      assert.deepEqual(keys(p.parts), [...PARTS[boss]].sort(), `${boss}: a transform for every part`);
      assert.deepEqual(keys(weakSpotAt(real, tm)), keys(STUB.weakSpotAt(stub, tm)), `${boss} weakSpotAt`);
      for (const k of ['x01', 'y01', 'r01']) assert.equal(typeof p[k], 'number');
      assert.ok([1, -1].includes(p.facing) && typeof p.act === 'string' && typeof p.key === 'string' && ['play', 'behind'].includes(p.plane) && typeof p.hidden === 'boolean');
      // the bones, the camera, the clip and the stage (ruling C10-N13 1.2, 1.7, A1, A11)
      assert.deepEqual(keys(p.cam), keys(q.cam), `${boss} cam`);
      assert.deepEqual(keys(q.cam), ['D', 'kz', 'mn', 'ox', 'oy'], `${boss} cam: {ox, oy, D, mn, kz}`);
      for (const c of [p.clip, q.clip]) assert.ok(c === null || Number.isFinite(c), `${boss} clip is null or a number`);
      for (const f of [...Object.values(p.bones), ...Object.values(q.bones)]) {
        assert.ok(f === null || (keys(f).join() === 'm,w' && f.m.length === 12 && f.m.every(Number.isFinite) && (f.w === null || (Number.isFinite(f.w) && f.w > 0))), `${boss} bones are {m, w} or null`);
      }
      assert.deepEqual(keys(p.bones), Object.values(SCRIPT.BONES[boss] || {}).flatMap((o) => Object.keys(o)).sort(), `${boss}: a frame (or null) for every bone`);
      assert.deepEqual(keys(q.bones), ['body'], `${boss}: the stub's one bone`);
      assert.ok(Number.isInteger(p.stage) && p.stage === q.stage, `${boss} stage ${p.stage} and the stub's ${q.stage}`);
    }
    assert.deepEqual(keys(reach(boss, 1, 'S', false)), keys(STUB.reach(boss, 1, 'S', false)), `${boss} reach`);
  }
  assert.deepEqual(keys(PARTS), keys(STUB.PARTS), 'PARTS names every boss');
  assert.deepEqual(keys(STUB.BONES), keys(BOSSES), 'the stub\'s BONES names every boss');
  for (const bones of [...Object.values(SCRIPT.BONES), ...Object.values(STUB.BONES)]) {
    for (const [part, list] of Object.entries(bones)) {
      for (const [id, b] of Object.entries(list)) {
        assert.ok(['solid', 'plate'].includes(b.kind) && ['all', 'base', 'mega'].includes(b.forms) && !id.includes('.') && (id === part || id.startsWith(`${part}_`)), `bone ${id} of ${part}: {kind, forms}, named <part>_<piece>`);
      }
    }
  }
  // each boss's damage stage, the stub's and the real script's, over the
  // thresholds and either side of each by one step (ruling C10-N13 A1)
  const step = (v, d) => v + d * Number.EPSILON * Math.max(1, Math.abs(v));
  const hps = [1, 0.9, 0.5, 0.2, 0.05, 0, null, undefined, NaN].concat(...[0.66, 0.33, 0.1].map((v) => [step(v, -1), v, step(v, 1)]));
  for (const boss of Object.keys(BOSSES)) {
    for (const hp of hps) assert.equal(STUB.stageOf(boss, hp), SCRIPT.stageOf(boss, hp), `${boss} stageOf(${hp})`);
  }
  assert.deepEqual(['cratermaw', 'scorpion', 'hydra', 'stormwing', 'warden'].map((b) => [SCRIPT.stageOf(b, 0.66), SCRIPT.stageOf(b, 0.1)]),
    [[0, 2], [1, 3], [0, 2], [1, 3], [2, 3]], 'each boss\'s own comparator at the ties (its art\'s stageOf)');
  for (const w of Object.keys(STUB.MOVES)) assert.equal(MOVES[w], true, `the stub moves the boss for ${w}`);
  // every boss is moved, so none can fight on made-up poses
  assert.deepEqual([...MOVED].sort(), Object.keys(BOSSES).sort(), 'a boss whose poses are not in the boss script');
  assert.throws(() => createScript({ bossId: 'nobody', seed: 1, openAt: OPEN }), RangeError);
});

// The bone frames are built part by part, when they are first asked for
// (ruling C10-N19 (2)), so a shot far from a part builds none of its frames:
// pose.boneFrames(part) is that part's frames in BONES order, built once, the
// same frames pose.bones answers for the whole boss; a pose's bones set by
// hand win over the frames it would build.
t('the bone frames are built part by part, as they are asked for', () => {
  for (const boss of Object.keys(SCRIPT.BONES)) {
    const real = scriptOf(boss, FIGHT[boss]().map((x) => x.rec));
    for (const tm of [OPEN, START + 5000, START + 26000, START + 45500, START + 90000]) {
      const p = poseAt(real, tm), whole = poseAt(real, tm).bones;
      const d = Object.getOwnPropertyDescriptor(p, 'bones');
      assert.ok(d && d.enumerable && typeof d.get === 'function' && typeof p.boneFrames === 'function' && !Object.keys(p).includes('boneFrames'),
        `${boss}: pose.bones an own accessor, pose.boneFrames a hidden function`);
      for (const part of Object.keys(SCRIPT.BONES[boss])) {
        const f = p.boneFrames(part);
        assert.deepEqual(Object.keys(f), Object.keys(SCRIPT.BONES[boss][part]), `${boss} ${part}: its own bones, in BONES order`);
        assert.equal(p.boneFrames(part), f, `${boss} ${part}: built once`);
        for (const b of Object.keys(f)) assert.deepEqual(f[b], whole[b], `${boss} ${b}: the frame built alone is the one built with the rest`);
      }
      assert.throws(() => p.boneFrames('nobody'), RangeError, `${boss}: an unknown part`);
      const q = poseAt(real, tm), mine = { body: null };
      q.bones = mine;
      assert.ok(q.bones === mine && q.boneFrames('body') === mine, `${boss}: bones set by hand win`);
      // an unknown part throws however the frames stand, read whole or set by hand (ruling C10-N23 (2))
      assert.throws(() => q.boneFrames('nobody'), RangeError, `${boss}: an unknown part once bones are set`);
      const w = poseAt(real, tm);
      void w.bones;
      assert.throws(() => w.boneFrames('nobody'), RangeError, `${boss}: an unknown part once bones are read`);
    }
  }
});

// ---- 8b. the damage stage record (ruling C10-N13 A1) -------------------------------------------
t('a stage record sets the damage stage from its moment, for every boss', () => {
  for (const boss of Object.keys(BOSSES)) {
    const s = createScript({ bossId: boss, seed: 7, openAt: OPEN });
    const full = SCRIPT.stageOf(boss, 1), next = full + 1;
    assert.equal(poseAt(s, START + 1000).stage, full, `${boss}: the full bar's stage with no record`);
    const gen = s.records.gen;
    applyRecord(s, { kind: 'stage', stage: next, at: START + 5000 });
    assert.equal(s.records.gen, gen + 1, `${boss}: a stage record moves the boss`);
    assert.deepEqual([poseAt(s, START + 4999).stage, poseAt(s, START + 5000).stage], [full, next], `${boss}: stage ${next} from the record's at`);
    assert.throws(() => applyRecord(s, { kind: 'stage', stage: full - 1, at: START + 6000 }), RangeError, `${boss}: a stage it never draws`);
    assert.throws(() => applyRecord(s, { kind: 'stage', stage: next, at: NaN }), RangeError, `${boss}: a stage record with no time`);
    const again = createScript({ bossId: boss, seed: 7, openAt: OPEN }, { phases: [], size: [], attacks: [], megaAt: null, end: null, stages: [{ stage: next, at: START + 5000 }] });
    assert.deepEqual(poseAt(again, START + 9000), poseAt(s, START + 9000), `${boss}: a snap's stages give the same pose`);
  }
});

// ---- 9. a pose shown never changes (ruling C9-F2) -------------------------------------------------
// Records reach a client one by one; each changes nothing before the moment
// it is about (its t0, a lock's lockAt, a phase's or the merge's at). A
// cancel (R17) carries no moment, so it changes no pose at all (test 12).
t('a pose shown never changes before its record\'s moment', () => {
  for (const boss of MOVED) {
    const F = FIGHT[boss]();
    const s = createScript({ bossId: boss, seed: 7, openAt: OPEN });
    const times = [];
    for (let tm = OPEN; tm < START + 120000; tm += 100) times.push(tm);
    let before = times.map((tm) => poseAt(s, tm));
    for (const { rec } of F) {
      applyRecord(s, rec);
      const from = rec.kind === 'atk' ? (rec.a.cancel ? Infinity : rec.a.lockAt !== undefined ? rec.a.lockAt : rec.a.t0) : rec.kind === 'end' ? rec.end.at : rec.at;
      const after = times.map((tm) => poseAt(s, tm));
      times.forEach((tm, i) => { if (tm < from) assert.deepEqual(after[i], before[i], `${boss}: ${rec.kind} ${rec.a ? rec.a.weapon : ''} changed the pose at ${tm - from} ms`); });
      before = after;
    }
  }
});

// ---- 10. it never jumps -------------------------------------------------------------------------
// Everywhere but the merge (the fusion cinema draws those 6 s), the ground
// point it stands over and its height above it change by at most a fast
// beat's step in 2 ms: the fastest approved moves are the tunnel (about 1.4
// of the frame a second, time-scaled) and the eruption hop's rise (about 20
// tank heights a second). The body's own snaps the art has (the crouch's
// squash let go at lift-off, the slam's at landing) are not jumps.
// The Scorpion's body: its root runs along the cave, so the body centre is
// held to it instead (a size step grows the body about its root, by design):
// the fastest approved move is the Ceiling Drop's fall, which ends at about
// 0.011 of the frame's height in 2 ms (it keeps its own speed, the boss
// script's header), and the fastest derived one the way to the hang along
// the roof, time-scaled.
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

  const c = scriptOf('scorpion', scorpionRecords().map((x) => x.rec));
  const MC = c.records.megaAt, steps = c.records.size.map((z) => z.at);
  let prev = null, wx = 0, wy = 0, ax = 0, ay = 0;
  for (let tm = OPEN; tm < START + 110000; tm += 2) {
    const p = poseAt(c, tm);
    if ((tm >= MC && tm <= MC + MERGE_MS) || steps.some((z) => z > tm - 2 && z <= tm)) { prev = null; continue; }
    if (prev) {
      const dx = Math.abs(p.x01 - prev.x01), dy = Math.abs(p.y01 - prev.y01);
      if (dx > wx) { wx = dx; ax = tm; }
      if (dy > wy) { wy = dy; ay = tm; }
    }
    prev = p;
  }
  assert.ok(wx < 0.01, `the Scorpion moves ${wx.toFixed(4)} of the frame across in 2 ms at ${ax - START} ms after the clock started`);
  assert.ok(wy < 0.015, `the Scorpion moves ${wy.toFixed(4)} of the frame up or down in 2 ms at ${ay - START} ms after the clock started`);

  // The server's own phase-3 cadence (bosses.js attackInterval at the
  // Scorpion's level, for one player and at the crowd's floor, never sooner
  // than ATTACK_GAP_MS after the last landing): the art drops once a 12 s
  // loop, the server every 3.6-5.2 s, so each drop finds the body on the
  // floor or the climb and squeezes its way to the hang (the boss script's
  // header). Every drop still lands with the body on its circle, and the body
  // and its parts move without a jump: the squeezed way reaches about 0.013
  // of the frame in 2 ms at the quickest cadence (a cut onto the roof would
  // be some 0.2).
  const TUNING = JSON.parse(readFileSync(new URL('../server/worldboss/tuning.json', import.meta.url), 'utf8'));
  const DROP = WEAPONS.ceiling_drop.leadMs;
  for (const n of [1, 16]) {
    const gap = Math.max(attackInterval(3, BOSSES.scorpion.level, n, TUNING), DROP + ATTACK_GAP_MS);
    const recs = [{ kind: 'phase', phase: 3, at: START }];
    [0.3, 0.7, 0.15, 0.85, 0.5, 0.25, 0.6, 0.0833, 0.9167, 0.45].forEach((x, i) => {
      const t0 = START + TRANSITION_MS + 3000 + i * gap;
      recs.push({ kind: 'atk', a: { id: i + 1, weapon: 'ceiling_drop', t0, markerAt: t0, impactAt: t0 + DROP, markers: [{ k: 'circle', x: X(x), r: 1000 }], seed: i, targets: ['aa'] } });
    });
    const q = scriptOf('scorpion', recs);
    for (const { a } of recs.slice(1)) {
      const p = poseAt(q, a.impactAt + 1), x = (a.markers[0].x - WB_FX) / WB_FW;
      assert.ok(artPoseAt(q, a.impactAt + 1).act !== 'fly' && Math.abs(p.x01 - x) < 0.03 && p.plane === 'play',
        `${n} player(s), a drop every ${gap} ms: the drop at ${a.t0 - START} ms lands without the body (x01 ${p.x01.toFixed(4)}, not ${x.toFixed(4)}; ${p.plane})`);
    }
    let was = null, worst = 0, at = 0;
    for (let tm = START + TRANSITION_MS; tm < recs[recs.length - 1].a.impactAt + 3000; tm += 2) {
      const p = poseAt(q, tm);
      if (was) {
        for (const part of ['body', ...PARTS.scorpion]) {
          const g = part === 'body' ? p : p.parts[part], h = part === 'body' ? was : was.parts[part];
          const d = Math.max(Math.abs(g.x01 - h.x01), Math.abs(g.y01 - h.y01));
          if (d > worst) { worst = d; at = tm; }
        }
      }
      was = p;
    }
    assert.ok(worst < 0.015, `${n} player(s), a drop every ${gap} ms: the Scorpion moves ${worst.toFixed(4)} of the frame in 2 ms at ${at - START} ms after the clock started`);
  }

  // The Hydra: the body (its collar) and every head, phase changes and their derived moves included
  // (the run back down the cable, the heads blasting off and flying to the swarm), the merge's 6 s and
  // the size steps left out. Its approved moves are slow (the swarm's orbits at about 0.08 of the
  // frame a second), so a step of 0.005 of the frame in 2 ms is a jump. Positions only: the art's own
  // phase-3 heads turn to face the way they fly through a branch cut (atan2) twice a loop each, a turn
  // of the head's frame the probe records as approved (for G1, under the 3D motion rule). Every head's
  // jaw and charge too: no beat's glow snaps on or off (the fastest the art has is the EMP jaw opening
  // again over 0.05 s after the pulse, 0.04 in 2 ms; a beat that overwrote another's charge where the
  // two overlap, the Overlord's missiles or EMP over a grid's settle, dropped it at once).
  const hy = scriptOf('hydra', hydraRecords().map((x) => x.rec));
  const MH = hy.records.megaAt, zs = hy.records.size.map((z) => z.at);
  let hp = null, ha = null, hw = 0, hat = 0, hpart = '', hg = 0, hgAt = 0, hgWhat = '';
  for (let tm = OPEN; tm < START + 100000; tm += 2) {
    const p = poseAt(hy, tm), A = artPoseAt(hy, tm).pose;
    if ((tm >= MH && tm <= MH + MERGE_MS) || zs.some((z) => z > tm - 2 && z <= tm)) { hp = null; continue; }
    if (hp) {
      for (const part of ['body', ...PARTS.hydra]) {
        const g = part === 'body' ? p : p.parts[part], q = part === 'body' ? hp : hp.parts[part];
        const d = Math.max(Math.abs(g.x01 - q.x01), Math.abs(g.y01 - q.y01));
        if (d > hw) { hw = d; hat = tm; hpart = part; }
      }
      if (A.heads.length === ha.heads.length) {
        A.heads.forEach((h, i) => { for (const f of ['jaw', 'charge']) { const d = Math.abs(h[f] - ha.heads[i][f]); if (d > hg) { hg = d; hgAt = tm; hgWhat = `head ${i}'s ${f}`; } } });
      }
    }
    hp = p; ha = A;
  }
  assert.ok(hw < 0.005, `the Hydra's ${hpart} moves ${hw.toFixed(4)} of the frame in 2 ms at ${hat - START} ms after the clock started`);
  assert.ok(hg < 0.05, `the Hydra's ${hgWhat} changes ${hg.toFixed(4)} in 2 ms at ${hgAt - START} ms after the clock started`);
  note(`the Hydra's body and heads move at most ${hw.toFixed(5)} of the frame in 2 ms (the ${hpart}, ${hat - START} ms); a jaw or charge at most ${hg.toFixed(4)} (${hgWhat}, ${hgAt - START} ms)`);

  // The Overlord's Laser Grids at the server's own cadence (bosses.js attackInterval at the Hydra's
  // level in each phase, for the 15 or more players a mega form has, never sooner than ATTACK_GAP_MS
  // after the last landing): 3.1-3.24 s apart in phase 3, the beat 3.6 s long. Each grid takes over
  // in the last one's settle (the boss script's header): its beams fire from fully charged heads with
  // the sway settled, and nothing snaps, the heads' charge and the sway included (a dropped grid's
  // heads had no charge at its beams; a take-over from rest would drop the charge 0.4-0.75 at once).
  const GRID = WEAPONS.laser_grid.leadMs, gaps = new Set();
  for (const ph of [1, 2, 3]) for (const n of [15, 16]) gaps.add(Math.max(attackInterval(ph, BOSSES.hydra.level, n, TUNING), GRID + ATTACK_GAP_MS));
  for (const gap of gaps) {
    const recs = [{ kind: 'mega', at: START }];
    for (let i = 0; i < 8; i++) {
      const t0 = START + MERGE_MS + 2000 + i * gap, w = 0.08 + 0.02 * i;
      recs.push({ kind: 'atk', a: { id: i + 1, weapon: 'laser_grid', t0, markerAt: t0, impactAt: t0 + GRID, markers: [line(0.5 + w, 1), line(0.5 - w, -1)], seed: i, targets: ['aa'] } });
    }
    const q = scriptOf('hydra', recs);
    for (const { a } of recs.slice(1)) {
      const A = artPoseAt(q, a.impactAt);
      const low = [0, 1, 2, 3, 5, 6, 7, 8].filter((i) => !(A.pose.heads[i].charge >= 0.999));
      assert.ok(!low.length, `grids ${gap} ms apart: the grid at ${a.t0 - START} ms fires from uncharged heads ${low} (head 0's charge ${A.pose.heads[0].charge})`);
      const sway = 0.24 * Math.sin((2 * Math.PI * ((a.impactAt - START - MERGE_MS) / 1000)) / 12);
      assert.ok(Math.abs(A.yaw - sway * 0.2) < 1e-9, `grids ${gap} ms apart: the sway is not settled at the beams of the grid at ${a.t0 - START} ms (${A.yaw} vs ${sway * 0.2})`);
    }
    let was = null, wasP = null, dC = 0, dY = 0, dR = 0, dX = 0, at = 0;
    for (let tm = START + MERGE_MS + 1000; tm < recs[recs.length - 1].a.impactAt + 3000; tm += 2) {
      const A = artPoseAt(q, tm), p = poseAt(q, tm);
      if (was) {
        for (let i = 0; i < 9; i++) { const d = Math.abs(A.pose.heads[i].charge - was.pose.heads[i].charge); if (d > dC) { dC = d; at = tm; } }
        dY = Math.max(dY, Math.abs(A.yaw - was.yaw));
        for (const part of ['body', ...PARTS.hydra]) {
          const g = part === 'body' ? p : p.parts[part], h = part === 'body' ? wasP : wasP.parts[part];
          dX = Math.max(dX, Math.abs(g.x01 - h.x01), Math.abs(g.y01 - h.y01));
          if (part !== 'body') dR = Math.max(dR, angle(g.rot, h.rot));
        }
      }
      was = A; wasP = p;
    }
    assert.ok(dC < 0.02 && dY < 0.005 && dR < 0.02 && dX < 0.005, `grids ${gap} ms apart: in 2 ms a head's charge changes ${dC.toFixed(4)} (at ${at - START} ms), the sway ${dY.toFixed(5)} rad, a head's frame ${dR.toFixed(4)} rad and a part ${dX.toFixed(5)} of the frame`);
    note(`the Overlord's grids ${gap} ms apart: in 2 ms at most a charge step of ${dC.toFixed(4)}, a sway step of ${dY.toFixed(5)} rad, a head turn of ${dR.toFixed(4)} rad`);
  }

  // Stormwing: its body (the hip) and its wings, positions only (a wing's projected bone swings fast
  // where the wing points along the view, as the sky raid turns through its front and back views,
  // C9-F4's frame), the merge's 6 s and the size steps left out; its height and yaw too. The art's own
  // snaps are its act changes (Chain Lightning flares the wings at once, as the approved view does): a
  // wing may step at most 0.01 there, 0.005 elsewhere (its flight loop time-scaled to a run reaches
  // about 0.0035). The take-off into the sky raid and the landing change the wing beat's pace, which
  // the phase change's move carries (a pop of the whole body, about 0.01, without it).
  const sw = scriptOf('stormwing', stormwingRecords().map((x) => x.rec));
  const MS = sw.records.megaAt, zw = sw.records.size.map((z) => z.at);
  let sp = null, sa = null;
  const worst = { body: [0, 0], wing: [0, 0], snap: [0, 0], alt: [0, 0], yaw: [0, 0] };
  const up = (k, v, tm) => { if (v > worst[k][0]) worst[k] = [v, tm - START]; };
  for (let tm = OPEN; tm < START + 100000; tm += 2) {
    const p = poseAt(sw, tm), A = artPoseAt(sw, tm);
    if ((tm >= MS && tm <= MS + MERGE_MS) || zw.some((z) => z > tm - 2 && z <= tm)) { sp = null; continue; }
    if (sp) {
      up('body', Math.max(Math.abs(p.x01 - sp.x01), Math.abs(p.y01 - sp.y01)), tm);
      for (const part of ['wingL', 'wingR']) up(A.act === sa.act ? 'wing' : 'snap', Math.max(Math.abs(p.parts[part].x01 - sp.parts[part].x01), Math.abs(p.parts[part].y01 - sp.parts[part].y01)), tm);
      up('alt', Math.abs(A.alt - sa.alt), tm);
      up('yaw', angle(A.yaw, sa.yaw), tm);
    }
    sp = p; sa = A;
  }
  assert.ok(worst.body[0] < 0.005, `Stormwing's body moves ${worst.body[0].toFixed(5)} of the frame in 2 ms at ${worst.body[1]} ms after the clock started`);
  assert.ok(worst.wing[0] < 0.005 && worst.snap[0] < 0.01, `a wing moves ${worst.wing[0].toFixed(5)} of the frame in 2 ms at ${worst.wing[1]} ms (${worst.snap[0].toFixed(5)} at an act change, ${worst.snap[1]} ms)`);
  assert.ok(worst.alt[0] < 0.05 && worst.yaw[0] < 0.03, `Stormwing's height changes ${worst.alt[0].toFixed(4)} hover units (${worst.alt[1]} ms) or its yaw ${worst.yaw[0].toFixed(4)} rad (${worst.yaw[1]} ms) in 2 ms`);
  note(`Stormwing in 2 ms: the body at most ${worst.body[0].toFixed(5)} of the frame (${worst.body[1]} ms), a wing ${worst.wing[0].toFixed(5)} (${worst.snap[0].toFixed(5)} at an act change), its height ${worst.alt[0].toFixed(4)} hover units, its yaw ${worst.yaw[0].toFixed(4)} rad`);

  // The server's own cadence (bosses.js attackInterval at Stormwing's level, one player and the crowd's
  // floor, never sooner than ATTACK_GAP_MS after the last landing), Carpet Bombs across the stage on
  // the sky raid: each run is the art's run shifted along the loop to its strip, the loop's clock
  // time-scaled to it (the boss script's header): every first bomb lands with the boss over its strip
  // and the bay open, and the boss never jumps however fast the loop is played to reach it.
  for (const n of [1, 16]) {
    const gap = Math.max(attackInterval(2, BOSSES.stormwing.level, n, TUNING), WEAPONS.carpet_bomb.leadMs + ATTACK_GAP_MS);
    const recs = [{ kind: 'phase', phase: 2, at: START }];
    [0.25, 0.75, 0.2, 0.8, 0.5, 0.15, 0.85, 0.4, 0.6, 0.3, 0.1333, 0.8667].forEach((x, i) => {
      const t0 = START + TRANSITION_MS + 3000 + i * gap;
      recs.push({ kind: 'atk', a: { id: i + 1, weapon: 'carpet_bomb', t0, markerAt: t0, impactAt: t0 + WEAPONS.carpet_bomb.leadMs, markers: [{ k: 'strip', x0: X(x) - 1600, x1: X(x) + 1600 }], seed: i, targets: ['aa'] } });
    });
    const q = scriptOf('stormwing', recs);
    for (const { a } of recs.slice(1)) {
      const A = artPoseAt(q, a.impactAt), lo = (a.markers[0].x0 - WB_FX) / WB_FW, hi = (a.markers[0].x1 - WB_FX) / WB_FW;
      assert.ok(A.x01 > lo && A.x01 < hi && A.bay > 0.99 && A.act === 'fly', `${n} player(s), a run every ${gap} ms: the first bomb of the run at ${a.t0 - START} ms lands with the boss at ${A.x01.toFixed(4)}, not over its strip ${lo.toFixed(4)}..${hi.toFixed(4)} (bay ${A.bay})`);
    }
    let was = null, wst = 0, at = 0;
    for (let tm = START + TRANSITION_MS; tm < recs[recs.length - 1].a.impactAt + 3000; tm += 2) {
      const p = poseAt(q, tm);
      if (was) for (const part of ['body', 'wingL', 'wingR']) {
        const g = part === 'body' ? p : p.parts[part], h = part === 'body' ? was : was.parts[part];
        const d = Math.max(Math.abs(g.x01 - h.x01), Math.abs(g.y01 - h.y01));
        if (d > wst) { wst = d; at = tm; }
      }
      was = p;
    }
    assert.ok(wst < 0.005, `${n} player(s), a run every ${gap} ms: Stormwing moves ${wst.toFixed(5)} of the frame in 2 ms at ${at - START} ms`);
    note(`Stormwing's Carpet Bomb runs every ${gap} ms: at most ${wst.toFixed(5)} of the frame in 2 ms`);
  }

  // A long sky raid at the same cadence (C9d fix round 1). Each new record rebuilds the plan from
  // every record before it, so a run's shift along the loop (runShift: 66 strips of four rigs) is
  // solved once per record and kept with it: a rebuild late in the raid costs no more than a fresh
  // script's first run (each a median of 10, so the machine's speed cancels out), and gives the
  // poses a script fed fresh copies of the same records gives.
  {
    const gap = Math.max(attackInterval(2, BOSSES.stormwing.level, 16, TUNING), WEAPONS.carpet_bomb.leadMs + ATTACK_GAP_MS);
    const xs = [0.25, 0.75, 0.2, 0.8, 0.5, 0.15, 0.85, 0.4, 0.6, 0.3, 0.1333, 0.8667];
    const bomb = (i) => {
      const t0 = START + TRANSITION_MS + 3000 + i * gap, x = xs[i % xs.length];
      return { kind: 'atk', a: { id: i + 1, weapon: 'carpet_bomb', t0, markerAt: t0, impactAt: t0 + WEAPONS.carpet_bomb.leadMs, markers: [{ k: 'strip', x0: X(x) - 1600, x1: X(x) + 1600 }], seed: i, targets: ['aa'] } };
    };
    const N = 60, K = 10, p2 = { kind: 'phase', phase: 2, at: START };
    const med = (v) => v.slice().sort((p, q) => p - q)[v.length >> 1];
    const long = scriptOf('stormwing', [p2]), recs = [p2], late = [], first = [];
    for (let i = 0; i < N; i++) {
      const r = bomb(i);
      recs.push(r);
      applyRecord(long, r);
      const c = performance.now();
      artPoseAt(long, r.a.t0);
      if (i >= N - K) late.push(performance.now() - c);
    }
    for (let i = 0; i < K; i++) {
      const one = scriptOf('stormwing', [p2, bomb(N - K + i)]);
      const c = performance.now();
      artPoseAt(one, START);
      first.push(performance.now() - c);
    }
    assert.ok(med(late) < 4 * med(first), `a plan rebuild after ${N} Carpet Bomb runs takes ${med(late).toFixed(3)} ms, against ${med(first).toFixed(3)} ms for a fresh script's first run: each rebuild re-solves every run`);
    const fresh = scriptOf('stormwing', structuredClone(recs));
    for (const r of recs.slice(1)) for (const tm of [r.a.t0, r.a.t0 + 700, r.a.impactAt, r.a.impactAt + 1500]) assert.deepEqual(poseAt(fresh, tm), poseAt(long, tm), `fresh copies of the records give another pose at ${tm - START} ms`);
    // a guard (the server sends copies, RL-7): a record's strip changed in place, then a new record
    // read, flies that run to the new strip, as fresh copies do
    const moved = recs[5].a, last = bomb(N), was = poseAt(long, moved.impactAt);
    moved.markers[0].x0 += 3000; moved.markers[0].x1 += 3000;
    recs.push(last); applyRecord(long, last);
    const again = scriptOf('stormwing', structuredClone(recs)), now = poseAt(again, moved.impactAt);
    assert.ok(Math.abs(now.x01 - was.x01) > 0.05, `the moved strip moves the run (${was.x01.toFixed(4)} -> ${now.x01.toFixed(4)})`);
    assert.deepEqual(poseAt(long, moved.impactAt), now, 'a strip changed in place keeps the shift solved for the old strip');
    note(`a plan rebuild after ${N} Carpet Bomb runs: ${med(late).toFixed(3)} ms (a fresh script's first run ${med(first).toFixed(3)} ms)`);
  }

  // The Eclipse Warden: its body and every arm's shoulder (the parts' joints) never jump, through its
  // walks, its turns to face an attack's side and back, its take-off into the figure-eight, Totality's
  // smaller loop and the Titan's turns (the size steps grow it about its feet, by design: left out),
  // and no arm's frame turns in 2 ms more than a quarter past the approved views' own fastest turn
  // (their records played as the art plays them: the Temple Stomp's slam, about 0.145 rad in 2 ms),
  // the beats being time-scaled and laid over its walks.
  {
    let artRot = 0;
    for (const [view, V] of Object.entries(fixture('warden').views)) {
      const { T0, recs } = viewRecords(view, V, 'M'), s = scriptOf('warden', recs);
      let was = null;
      for (let tm = T0; tm < T0 + V.loop * 1000; tm += 2) {
        const p = poseAt(s, tm);
        if (was) for (const part of PARTS.warden) artRot = Math.max(artRot, angle(p.parts[part].rot, was.parts[part].rot));
        was = p;
      }
    }
    const wd = scriptOf('warden', wardenRecords().map((x) => x.rec));
    const MW = wd.records.megaAt, steps = wd.records.size.map((z) => z.at);
    let was = null, wst = 0, at = 0, rot = 0, atR = 0, wasA = null, turn = 0, atT = 0;
    for (let tm = OPEN; tm < wd.records.end.at + 1000; tm += 2) {
      const p = poseAt(wd, tm), A = artPoseAt(wd, tm);
      if ((tm >= MW && tm <= MW + MERGE_MS) || steps.some((z) => z > tm - 2 && z <= tm)) { was = null; wasA = null; continue; }
      // its face and its head's (a turn's own rate is at most about 0.017 of the whole swing's 2 in 2 ms,
      // phase 1's 0.8 s turn time-scaled into a Sunfire Orbs' 1.5 s)
      if (wasA) { const d = Math.max(Math.abs(A.face - wasA.face), Math.abs(A.headFace - wasA.headFace)); if (d > turn) { turn = d; atT = tm; } }
      wasA = A;
      if (was) for (const part of PARTS.warden) {
        const d = Math.max(Math.abs(p.parts[part].x01 - was.parts[part].x01), Math.abs(p.parts[part].y01 - was.parts[part].y01));
        if (d > wst) { wst = d; at = tm; }
        const r = angle(p.parts[part].rot, was.parts[part].rot);
        if (r > rot) { rot = r; atR = tm; }
      }
      was = p;
    }
    assert.ok(wst < 0.002, `the Warden moves a joint ${wst.toFixed(5)} of the frame in 2 ms at ${at - START} ms`);
    assert.ok(turn < 0.03, `the Warden's face or head turns ${turn.toFixed(4)} in 2 ms at ${atT - START} ms`);
    assert.ok(artRot > 0.1 && rot < 1.25 * artRot, `an arm of the Warden snaps ${rot.toFixed(4)} rad in 2 ms at ${atR - START} ms (the approved views' own fastest ${artRot.toFixed(4)})`);
    note(`the Warden: a joint moves at most ${wst.toFixed(5)} of the frame, its face or head ${turn.toFixed(4)}, and a part turns at most ${rot.toFixed(4)} rad in 2 ms (the worst at ${atR - START} ms; the approved views' own fastest ${artRot.toFixed(4)})`);
  }
});

// ---- 11. the mega form stays on the centre stage (spec 3.0) ----------------------------------
// "No flying, burrowing or climbing": a Moon Slam or an Undermine drawn from
// its phase's weapons lands with the body standing; its rams keep it on the
// stage (x 0.31-0.69).
// The Scorpion's TWINSTING: its Ceiling Drop never climbs (it lands without
// the body), it stays on the play plane and turns on the home spot.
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

  const c = scriptOf('scorpion', scorpionRecords().map((x) => x.rec));
  const MC = c.records.megaAt, EC = c.records.end.at, seen = new Set();
  for (let tm = MC; tm <= EC; tm += 20) {
    const a = artPoseAt(c, tm), p = poseAt(c, tm);
    seen.add(a.act);
    assert.ok(p.mega && a.size === 'S' && p.size === 'L', `TWINSTING is drawn at size S twice over (${a.size}), its hit volumes the fight's size (${p.size})`);
    assert.ok(a.act !== 'fly' && p.plane === 'play' && !p.hidden && Math.abs(a.root.o[0]) < 1e-9 && Math.abs(a.root.o[2]) < 1e-9, `TWINSTING climbs or falls at ${tm - MC} ms: ${JSON.stringify({ act: a.act, root: a.root.o })}`);
    assert.ok(p.x01 >= 0.31 && p.x01 <= 0.69, `TWINSTING leaves the centre stage: x01 ${p.x01} at ${tm - MC} ms`);
  }
  assert.ok(seen.has('attack'), 'its Shard Volley never whipped its tails');

  // The HYDRA OVERLORD: on its spire at the centre of the stage, coiled (never on a cable), its heads
  // on their necks (never flying), its Laser Grids charging the eight side heads.
  const hy = scriptOf('hydra', hydraRecords().map((x) => x.rec));
  const MY = hy.records.megaAt, EY = hy.records.end.at;
  let charged = 0;
  for (let tm = MY; tm <= EY; tm += 20) {
    const a = artPoseAt(hy, tm), p = poseAt(hy, tm);
    assert.ok(p.mega && a.pose.blend === 0 && a.pose.cab === null && a.pose.heads.length === 9 && a.pose.heads.every((q) => !q.off), `the Overlord leaves its spire at ${tm - MY} ms: ${JSON.stringify({ blend: a.pose.blend, cab: a.pose.cab })}`);
    assert.ok(a.x01 === 0.5 && p.x01 >= 0.31 && p.x01 <= 0.69 && p.key.startsWith('mega-'), `the Overlord leaves the centre stage: x01 ${p.x01} at ${tm - MY} ms`);
    if (a.pose.heads[0].charge > 0.9 && a.pose.heads[8].charge > 0.9) charged++;
  }
  assert.ok(charged > 10, 'its Laser Grids never charged the side heads');

  // TEMPEST STORMWING: hovering over the stage's middle (spec 3.0: no flying), turning there, its
  // Railstorms aimed, its Chain Lightning flaring it
  const sw = scriptOf('stormwing', stormwingRecords().map((x) => x.rec));
  const MW = sw.records.megaAt, EW = sw.records.end.at, wActs = new Set();
  for (let tm = MW; tm <= EW; tm += 20) {
    const a = artPoseAt(sw, tm), p = poseAt(sw, tm);
    wActs.add(a.act);
    assert.ok(p.mega && a.x01 === 0.5 && a.alt === 0.55 && a.act !== 'fly' && a.size === undefined && p.key.startsWith('mega-'), `TEMPEST STORMWING leaves its stage at ${tm - MW} ms: ${JSON.stringify({ x01: a.x01, alt: a.alt, act: a.act, key: p.key })}`);
  }
  assert.ok(wActs.has('attack') && wActs.has('special') && wActs.has('move'), `the mega form's beats never played: ${[...wActs]}`);

  // The ECLIPSE TITAN: floating on its tiers over the stage's middle (its own small sway, x 0.488-0.512),
  // never flying off (no altitude of its own: titanQ floats it), turning to the flank of its Black Sun
  // and back, its Sun Chakrams flaring its arms
  const wd = scriptOf('warden', wardenRecords().map((x) => x.rec));
  const MD = wd.records.megaAt, ED = wd.records.end.at, dActs = new Set();
  for (let tm = MD; tm <= ED; tm += 20) {
    const a = artPoseAt(wd, tm), p = poseAt(wd, tm);
    dActs.add(p.act);
    assert.ok(p.mega && a.alt === undefined && a.size === undefined && p.act !== 'fly' && Math.abs(a.x01 - 0.5) <= 0.012 + 1e-9 && p.key.startsWith('mega-'), `the ECLIPSE TITAN leaves its stage at ${tm - MD} ms: ${JSON.stringify({ x01: a.x01, alt: a.alt, act: p.act, key: p.key })}`);
  }
  assert.ok(dActs.has('attack') && dActs.has('special') && dActs.has('move') && dActs.has('idle'), `the Titan's beats never played: ${[...dActs]}`);
  // the fusion's 6 s are its cinema's: a record laid in them plays no beat
  const fuse = { kind: 'mega', at: START + 10000 }, during = { kind: 'atk', a: { id: 1, weapon: 'black_sun', t0: START + 12000, markerAt: START + 12000, impactAt: START + 15000, markers: [{ k: 'circle', x: X(0.2), r: 1600 }], seed: 1, targets: ['aa'] } };
  const still = scriptOf('warden', [fuse]), laid = scriptOf('warden', [fuse, during]);
  for (let tm = START + 10000; tm < START + 20000; tm += 20) assert.deepEqual(artPoseAt(laid, tm), artPoseAt(still, tm), `a Black Sun laid in the fusion moves the Titan at ${tm - START - 10000} ms`);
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
// The Scorpion's Ceiling Drop lands within 1.5 s, so only the end cancels it.
t('an R17 cancel changes no pose, shown or still to come', () => {
  const UM = WEAPONS.undermine, SP = WEAPONS.regolith_spit;
  const t0 = START + 30000, s0 = START + 2000;
  const under = { id: 1, weapon: 'undermine', t0, markerAt: t0, impactAt: t0 + UM.leadMs, markers: [{ k: 'circle', x: X(0.2), r: 700 }], seed: 1, targets: ['aa'], track: [{ h: 'aa', lockAt: t0 + UM.track.followMs }] };
  const lock = { ...under, lockAt: t0 + UM.track.followMs, markers: [{ k: 'circle', x: X(0.25), r: 700 }] };
  const spit = { id: 2, weapon: 'regolith_spit', t0: s0, markerAt: s0, impactAt: s0 + SP.leadMs, markers: [{ k: 'circle', x: X(0.1), r: 450 }], seed: 2, targets: ['aa'] };
  const drop = { id: 3, weapon: 'ceiling_drop', t0, markerAt: t0, impactAt: t0 + WEAPONS.ceiling_drop.leadMs, markers: [{ k: 'circle', x: X(0.3), r: 1000 }], seed: 3, targets: ['aa'] };
  const grid = { id: 4, weapon: 'laser_grid', t0, markerAt: t0, impactAt: t0 + WEAPONS.laser_grid.leadMs, markers: [line(0.58, 1), line(0.42, -1)], seed: 4, targets: ['aa'] };
  const bomb = { id: 5, weapon: 'carpet_bomb', t0, markerAt: t0, impactAt: t0 + WEAPONS.carpet_bomb.leadMs, markers: [{ k: 'strip', x0: X(0.3) - 1600, x1: X(0.3) + 1600 }], seed: 5, targets: ['aa'] };
  const rail = { id: 6, weapon: 'railstorm', t0, markerAt: t0, impactAt: t0 + WEAPONS.railstorm.leadMs, markers: [{ k: 'circle', x: X(0.85), r: 650 }], seed: 6, targets: ['aa'], track: [{ h: 'aa', lockAt: t0 + 1000 }] };
  const sun = { id: 7, weapon: 'black_sun', t0, markerAt: t0, impactAt: t0 + WEAPONS.black_sun.leadMs, markers: [{ k: 'circle', x: X(0.8), r: 1600 }], seed: 7, targets: ['aa'] };
  const orbs = { id: 8, weapon: 'sunfire_orbs', t0, markerAt: t0, impactAt: t0 + WEAPONS.sunfire_orbs.leadMs, markers: [{ k: 'circle', x: X(0.15), r: 700 }], seed: 8, targets: ['aa'] };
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
    // the Scorpion (C9b): the end in a Ceiling Drop's fall freezes it in the air, the cancel changing nothing
    { name: 'the end in the Scorpion\'s Ceiling Drop', boss: 'scorpion', burrowed: null, recs: [p3, { rec: { kind: 'atk', a: drop }, at: t0 },
      { rec: { kind: 'atk', a: { ...drop, cancel: 1 } }, at: t0 + 1200 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 1200 } }, at: t0 + 1200 }] },
    // the Hydra (C9c): the end in the Overlord's Laser Grid, its side heads charging; the Laser Grid is in MOVES
    { name: 'the end in the Hydra Overlord\'s Laser Grid', boss: 'hydra', burrowed: null, recs: [{ rec: { kind: 'mega', at: t0 - 9000 }, at: t0 - 9000 }, { rec: { kind: 'atk', a: grid }, at: t0 },
      { rec: { kind: 'atk', a: { ...grid, cancel: 1 } }, at: t0 + 1200 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 1200 } }, at: t0 + 1200 }] },
    // Stormwing (C9d): the end in a Carpet Bomb run, its loop played fast to the strip: it freezes there,
    // the cancel changing nothing; and the merge in a mega form's Railstorm (its turn to the right, 2 s
    // before the merge cancels it: the run plays on)
    { name: 'the end in Stormwing\'s Carpet Bomb run', boss: 'stormwing', burrowed: null, recs: [{ rec: { kind: 'phase', phase: 2, at: t0 - 9000 }, at: t0 - 9000 }, { rec: { kind: 'atk', a: bomb }, at: t0 },
      { rec: { kind: 'atk', a: { ...bomb, cancel: 1 } }, at: t0 + 700 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 700 } }, at: t0 + 700 }] },
    { name: 'the end in TEMPEST STORMWING\'s Railstorm', boss: 'stormwing', burrowed: null, recs: [{ rec: { kind: 'mega', at: t0 - 9000 }, at: t0 - 9000 }, { rec: { kind: 'atk', a: rail }, at: t0 },
      { rec: { kind: 'atk', a: { ...rail, cancel: 1 } }, at: t0 + 500 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 500 } }, at: t0 + 500 }] },
    // the Eclipse Warden (C9e): the end in the Titan's Black Sun as it turns to the flank, and in phase 1's
    // Sunfire Orbs as it turns to face their side: it freezes mid-turn, the cancel changing nothing
    { name: 'the end in the ECLIPSE TITAN\'s Black Sun', boss: 'warden', burrowed: null, recs: [{ rec: { kind: 'mega', at: t0 - 9000 }, at: t0 - 9000 }, { rec: { kind: 'atk', a: sun }, at: t0 },
      { rec: { kind: 'atk', a: { ...sun, cancel: 1 } }, at: t0 + 800 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 800 } }, at: t0 + 800 }] },
    { name: 'the end in the Warden\'s Sunfire Orbs', boss: 'warden', burrowed: null, recs: [{ rec: { kind: 'atk', a: orbs }, at: t0 },
      { rec: { kind: 'atk', a: { ...orbs, cancel: 1 } }, at: t0 + 300 }, { rec: { kind: 'end', end: { kind: 'escape', at: t0 + 300 } }, at: t0 + 300 }] },
  ];
  for (const C of cases) {
    const boss = C.boss || 'cratermaw';
    const s = createScript({ bossId: boss, seed: 7, openAt: OPEN });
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
        // Cratermaw's ground point; the Scorpion's body (its root runs along the cave)
        const gx = (q) => (boss === 'cratermaw' ? q.a.x01 : q.p.x01);
        const dx = Math.abs(gx({ a, p }) - gx(last)), dy = Math.abs(p.y01 - last.p.y01), dAlt = Math.abs((a.alt || 0) - (last.a.alt || 0));
        if (dx > worstX || dy > worstY || dAlt > worstAlt) at = tm;
        worstX = Math.max(worstX, dx); worstY = Math.max(worstY, dy); worstAlt = Math.max(worstAlt, dAlt);
      }
      last = { a, p };
    }
    assert.equal(k, C.recs.length, `${C.name}: a record never arrived`);
    assert.ok(worstX < 0.01 && worstY < 0.02 && worstAlt < 0.1, `${C.name}: the boss jumps (x01 ${worstX.toFixed(4)}, y01 ${worstY.toFixed(4)}, alt ${worstAlt.toFixed(3)} in 2 ms, the worst by ${at - first} ms)`);
  }
});

// ---- 13. a phase change never cuts a thrown attack's beat (C9-F2) -------------------------------
// The server neither waits for a thrown attack nor cancels it at a phase
// change (fight.js nextPhase): it lands on impactAt whatever the phase. So
// its beat plays on over the transition and the loop after it, to impactAt
// and its recovery, and the limbs never snap back to rest. Each case's
// attack, alone (the uncut beat), with the phase change alone, and with both:
// with both, the beat's own fields are the uncut beat's from t0 to its end
// (the aim held until impactAt), and every 2 ms step of a limb part's frame
// angle is within the uncut beat's step plus the transition's own at that
// moment (a cut snapped the Scorpion's tail 0.22 rad and Cratermaw's arms
// 0.17 rad in 2 ms). A Stinger Laser from the roof with phase 3 at once:
// the body lets go and falls while the laser plays on, still in the air
// (act and hit volume key 'fly'), and the laser plays on after the landing.
t('a phase change never cuts a thrown attack\'s beat', () => {
  const field = (o, f) => f.split('.').reduce((v, k) => (v == null ? v : v[k]), o);
  const p2 = { kind: 'phase', phase: 2, at: START + 20000 };
  const one = (id, weapon, t0, markers) => ({ kind: 'atk', a: { id, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: id, targets: ['aa'] } });
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 1000, x1: X(x01) + 1000 });
  const circle = (x01) => ({ k: 'circle', x: X(x01), r: 450 });
  const cases = [
    { name: 'a phase-2 Stinger Laser, phase 3 1 s in', boss: 'scorpion', base: [p2], atk: one(1, 'stinger_laser', START + 24000, [line(0.15, 1)]), phase: 3, dt: 1000, fields: ['act', 'aim', 'aimK', 'charge', 'open'] },
    { name: 'a phase-1 Shard Volley, phase 2 0.9 s in', boss: 'scorpion', base: [], atk: one(1, 'shard_volley', START + 2000, [strip(0.2)]), phase: 2, dt: 900, fields: ['act', 'atk'] },
    { name: 'a Stinger Laser from the roof, phase 3 0.1 s in', boss: 'scorpion', base: [p2], atk: one(1, 'stinger_laser', START + 28500, [line(0.8, -1)]), phase: 3, dt: 100, fields: ['aim', 'aimK', 'charge', 'open'], falls: true },
    { name: 'Cratermaw\'s Regolith Spit, phase 2 0.7 s in', boss: 'cratermaw', base: [], atk: one(1, 'regolith_spit', START + 2000, [circle(0.2), circle(0.3), circle(0.4)]), phase: 2, dt: 700, fields: ['act', 'atk'] },
    // the Hydra (C9c): phase 1's Neon Darts turn the body and lunge the right head; the turn and the
    // head's beat (its jaw, charge and aim) play on over the transition to the beat's end, 1 s after
    // impactAt (the art's yawTrack), the transition's own turn being none (p1 to p2's start)
    { name: 'the Hydra\'s Neon Darts, phase 2 0.7 s in', boss: 'hydra', base: [], atk: one(1, 'neon_darts', START + 2000, [strip(0.75)]), phase: 2, dt: 700, fields: ['yaw', 'face', 'pose.yaw', 'pose.heads.2'], endAt: START + 2000 + WEAPONS.neon_darts.leadMs + 1000 },
    // the Eclipse Warden (C9e): phase 1's Sunfire Orbs at the side it faces charge and throw its arms; the
    // beat's weights and the face it holds play on over the take-off to the beat's end (the throw done
    // 1.85 of the art's 2.6 s to the impact, time-scaled into the record's 1.5 s)
    { name: 'the Warden\'s Sunfire Orbs, phase 2 0.7 s in', boss: 'warden', base: [], atk: one(1, 'sunfire_orbs', START + 2500, [circle(0.8)]), phase: 2, dt: 700, fields: ['pose.charge', 'pose.orb', 'pose.throw', 'pose.blaze', 'face'], endAt: START + 2500 + 1060 },
  ];
  for (const C of cases) {
    const a = C.atk.a, ph = { kind: 'phase', phase: C.phase, at: a.t0 + C.dt };
    const un = scriptOf(C.boss, [...C.base, C.atk]), only = scriptOf(C.boss, [...C.base, ph]), cut = scriptOf(C.boss, [...C.base, C.atk, ph]);
    // the uncut beat's end: its last moment with a field of its own (or the case's own end, for a
    // beat whose fields are always there: the Hydra's yaw and heads)
    let end = C.endAt !== undefined ? C.endAt : a.t0;
    if (C.endAt === undefined) for (let tm = a.t0; tm < a.t0 + 6000; tm += 2) if (C.fields.some((f) => f !== 'act' && artPoseAt(un, tm)[f] !== undefined)) end = tm;
    assert.ok(end > ph.at + 100, `${C.name}: the uncut beat ends ${end - a.t0} ms after t0, before the phase change cuts in`);
    let fell = 0;
    for (let tm = a.t0; tm <= end; tm += 2) {
      const c = artPoseAt(cut, tm), u = artPoseAt(un, tm);
      for (const f of C.fields) assert.deepEqual(field(c, f), field(u, f), `${C.name}: ${f} at ${tm - a.t0} ms after t0 is not the uncut beat's`);
      if (C.falls && c.act === 'fly') {
        fell++;
        assert.ok(c.aim && poseAt(cut, tm).key.startsWith('fly-'), `${C.name}: falling at ${tm - a.t0} ms without the laser, or not in the air (${poseAt(cut, tm).key})`);
      }
    }
    if (C.fields.includes('aim')) assert.equal(artPoseAt(cut, a.impactAt).aimK, 1, `${C.name}: the aim is not held at impactAt`);
    if (C.falls) {
      assert.ok(fell > 100, `${C.name}: the laser never plays over the fall (${fell} steps)`);
      assert.ok(end > ph.at + TRANSITION_MS + 100, `${C.name}: the laser ends before the loop after the transition`);
    }
    // Every 2 ms step of a limb part's frame angle: within the uncut beat's
    // step plus the transition's own at that moment. Left out are the art's
    // own snaps, whose drawn size turns with the pose: the steps where the
    // beat's fields switch on and off (a Stinger Laser's claws opening at t0
    // and letting go at its end; the fields above are the uncut beat's, so
    // these moments are too), and those where the uncut beat or the
    // transition snaps by itself, over 0.05 rad (the claws spreading for a
    // fall and closing on the landing), but never the phase change's moment,
    // where a cut beat snaps. A step beyond the two may be the beat and the
    // transition together, such as the tail held on the laser's line while
    // the body half-rolls in its fall (about 0.07 rad in 2 ms): it is a snap
    // when one 0.1 ms of it turns the part over 0.02 rad (a cut moves the
    // whole step at once, a swing about a twentieth of it).
    const limbs = PARTS[C.boss].filter((n) => n !== 'body');
    const edge = (tm) => (tm >= a.t0 && tm <= a.t0 + 2) || tm === end + 2;
    let pc = null, pu = null, po = null, worst = 0, at = 0, part = '', snaps = 0, swings = 0, fine = 0;
    for (let tm = a.t0 - 100; tm <= end + 600; tm += 2) {
      const c = poseAt(cut, tm), u = poseAt(un, tm), o = poseAt(only, tm);
      if (pc && edge(tm)) snaps += limbs.length;
      else if (pc) for (const name of limbs) {
        const d = (q, w) => angle(q.parts[name].rot, w.parts[name].rot);
        const dc = d(c, pc), du = d(u, pu), dO = d(o, po);
        if (Math.max(du, dO) > 0.05) {
          assert.ok(Math.abs(tm - ph.at) > 4, `${C.name}: the art snaps the ${name} at the phase change's moment, where the check is blind`);
          snaps++;
          continue;
        }
        const over = dc - du - dO;
        if (over > 0.02) {
          let m = 0;
          for (let k = 1; k <= 20; k++) m = Math.max(m, angle(poseAt(cut, tm - 2 + k * 0.1).parts[name].rot, poseAt(cut, tm - 2 + (k - 1) * 0.1).parts[name].rot));
          assert.ok(m <= 0.02, `${C.name}: the ${name} snaps ${m.toFixed(4)} rad in 0.1 ms at ${tm - a.t0} ms after t0 (${over.toFixed(4)} rad in 2 ms beyond the uncut beat and the transition)`);
          swings++; fine = Math.max(fine, m);
          continue;
        }
        if (over > worst) { worst = over; at = tm; part = name; }
      }
      pc = c; pu = u; po = o;
    }
    note(`${C.name}: a limb's 2 ms step at most ${worst.toFixed(4)} rad over the uncut beat's and the transition's own (${snaps} steps of the art's own snaps left out; ${swings} swings, at most ${fine.toFixed(4)} rad in 0.1 ms)`);
  }
});

// ---- 14. at one moment, an attack that moves the body goes first (the framework's recordEvents) --
// A Drill Charge and a Regolith Spit read at the same moment, the spit first:
// the drill takes the body (and the arms) and the spit, thrown only while
// the arms are free, is not laid; so the poses are the drill's alone, from a
// trundle (the drill's beat blends its arms from the trundle's, not a spit's).
// Both are in MOVES since ruling C9-F10: the body attack still goes first.
t('at one moment an attack that moves the body goes first', () => {
  const t0 = START + 800;
  const rec = (id, weapon, markers) => ({ kind: 'atk', a: { id, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: id, targets: ['aa'] } });
  const drill = rec(2, 'drill_charge', [{ k: 'strip', x0: X(0.2) - 1100, x1: X(0.2) + 1100 }]);
  const spit = rec(1, 'regolith_spit', [0.6, 0.7, 0.8].map((x) => ({ k: 'circle', x: X(x), r: 450 })));
  const alone = scriptOf('cratermaw', [drill]), both = scriptOf('cratermaw', [spit, drill]);
  assert.equal(artPoseAt(alone, t0 - 1).act, 'move', 'not trundling when the records come');
  for (let tm = t0 - 100; tm < t0 + 6000; tm += 10) assert.deepEqual(plain(artPoseAt(both, tm)), plain(artPoseAt(alone, tm)), `the pose ${tm - t0} ms after the two records is not the drill's alone`);
});

// ---- 15. the Hydra's beats where the art shows one case (C9c, the DERIVED list) -------------------
// Phase 1's Neon Darts: the side head on the strip's side fires and the whole upper body turns 0.3
// toward it (the art's two salvos); strips at both sides fire both side heads with no turn. Phase 2's:
// the near head as the run faces (the art's left head facing right; the right one looking back). The
// Glitch Missiles: each side head with a circle on its side plays the art's volley. The EMP Pulse: the
// middle head charged fully at the pulse, pitched up. A phase 3 on the cable: the body runs back and
// coils, then the heads blast off their necks at 1.2 s and fly to the swarm's start by 2 s. The
// Overlord's Laser Grid: the crown's sway settled to a fifth.
t('the Hydra\'s beats are its art\'s, where the art shows one case', () => {
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 900, x1: X(x01) + 900 });
  const rec = (weapon, t0, markers) => ({ kind: 'atk', a: { id: t0, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: 1, targets: ['aa'] } });
  const H = (s, tm) => artPoseAt(s, tm).pose;
  const fires = (h) => h.jaw >= 0.5;
  const t0 = START + 2000, at = t0 + WEAPONS.neon_darts.leadMs;
  for (const [x, head, yaw] of [[0.75, 2, 0.3], [0.2, 0, -0.3], [-0.6, 0, -0.3], [1.4, 2, 0.3]]) {
    const p = H(scriptOf('hydra', [rec('neon_darts', t0, [strip(x)])]), at);
    assert.ok(fires(p.heads[head]) && !fires(p.heads[2 - head]) && Math.abs(p.yaw - yaw) < 1e-9, `phase-1 darts at ${x}: head ${head} fires and the body turns ${yaw} (${JSON.stringify({ yaw: p.yaw, jaws: p.heads.map((q) => q.jaw) })})`);
  }
  const both = H(scriptOf('hydra', [rec('neon_darts', t0, [strip(0.15), strip(0.85)])]), at);
  assert.ok(fires(both.heads[0]) && fires(both.heads[2]) && Math.abs(both.yaw) < 1e-12, 'darts at both sides: both side heads fire and the body does not turn');
  // darts thrown in a phase change's move play over it (ruling C9-F11; test 19 holds every boss to it):
  // nothing changes before the record, and the side head on the strip's side fires at the impact
  const moving = scriptOf('hydra', [{ kind: 'phase', phase: 2, at: t0 - 500 }, rec('neon_darts', t0, [strip(0.75)])]);
  const alone = scriptOf('hydra', [{ kind: 'phase', phase: 2, at: t0 - 500 }]);
  for (let tm = t0 - 500; tm < t0; tm += 25) assert.deepEqual(plain(artPoseAt(moving, tm)), plain(artPoseAt(alone, tm)), `darts in the transition move change the pose ${t0 - tm} ms before the record`);
  assert.ok(H(moving, at).heads.some(fires) && !H(alone, at).heads.some(fires), `darts in the transition move: no head fires at the impact (${H(moving, at).heads.map((q) => q.jaw)})`);
  const p2 = { kind: 'phase', phase: 2, at: START };    // its loop from START + 2 s
  for (const [dt, head] of [[3000, 0], [8500, 2]]) {
    const s = scriptOf('hydra', [p2, rec('neon_darts', START + 2000 + dt, [strip(0.5)])]);
    const p = H(s, START + 2000 + dt + 1500);
    assert.ok(fires(p.heads[head]) && !fires(p.heads[2 - head]), `phase-2 darts ${dt} ms into the run: head ${head} fires (${p.heads.map((q) => q.jaw)})`);
  }
  const p3 = { kind: 'phase', phase: 3, at: START };    // its loop from START + 2 s
  const tm = START + 5000, sig = 2.35 / 1.5;
  for (const [xs, heads] of [[[0.1, 0.2], [0]], [[0.8], [2]], [[0.2, 0.9], [0, 2]]]) {
    const p = H(scriptOf('hydra', [p3, rec('glitch_missiles', tm, xs.map((x) => ({ k: 'circle', x: X(x), r: 800 })))]), tm + (0.45 / sig) * 1000);
    for (const i of [0, 2]) assert.equal(fires(p.heads[i]), heads.includes(i), `missiles at ${xs}: head ${i}`);
  }
  const emp = H(scriptOf('hydra', [p3, rec('emp_pulse', tm, [strip(0.5)])]), tm + 1500);
  assert.ok(emp.heads[1].charge > 0.99 && Math.abs(emp.heads[1].wp - 0.05) < 0.01 && emp.heads[1].thrust > 1.39, `the EMP Pulse at the pulse: ${JSON.stringify(emp.heads[1])}`);
  // phase 3 while far out on the cable (the p2 loop 6 s in, at the run's far end)
  const cable = scriptOf('hydra', [p2, { kind: 'phase', phase: 3, at: START + 8000 }]);
  const b0 = H(cable, START + 7999);
  assert.ok(b0.blend === 1 && b0.heads.every((q) => !q.off), 'not out on the cable when phase 3 comes');
  const mid = H(cable, START + 8000 + 1199), off = H(cable, START + 8000 + 1201), end = H(cable, START + 10000), loop = H(cable, START + 10001);
  assert.ok(mid.blend < 1e-4 && mid.heads.every((q) => !q.off), `coiled with its heads on by 1.2 s: ${mid.blend}`);
  assert.ok(off.heads.every((q) => q.off && q.thrust < 0.05), 'the heads blast off at 1.2 s');
  for (let i = 0; i < 3; i++) for (const f of ['wx', 'wy', 'wz', 'wp', 'thrust']) assert.ok(Math.abs(end.heads[i][f] - loop.heads[i][f]) < 0.05, `head ${i} reaches the swarm's ${f} by 2 s (${end.heads[i][f]} vs ${loop.heads[i][f]})`);
  assert.equal(poseAt(cable, START + 10001).key.startsWith('swarm-'), true);
  // the Overlord's grid settles its sway
  const mg = scriptOf('hydra', [{ kind: 'mega', at: START }, rec('laser_grid', START + 6000 + 2500, [line(0.58, 1)])]);
  const sway = (te) => 0.24 * Math.sin((2 * Math.PI * te) / 12);
  const free = artPoseAt(mg, START + 6000 + 2000).yaw, held = artPoseAt(mg, START + 6000 + 2500 + 1500 + 1000).yaw;
  assert.ok(Math.abs(free - sway(2)) < 1e-9 && Math.abs(held - sway(5) * 0.2) < 1e-9, `the sway is not free before the grid (${free} vs ${sway(2)}) or not settled to a fifth in it (${held} vs ${sway(5) * 0.2})`);

  // The Overlord's phase weapons (spec 3.0: its phase's weapons are 60% of its draws once merged; the
  // merge comes at 15 or more players in any phase), DERIVED: its darts from heads 3 and 5 by side,
  // lunging and aimed (the head's part frame turned toward the strip), no turn of the body; its
  // missiles open the jaws of 3 and 5 by side and pitch them up to launch; its EMP Pulse charges
  // head 4 fully at the pulse and pitches it up. The named heads fire, the others do not, and no head
  // or the body jumps over the beat (the 2 ms rule of test 10).
  const m1 = { kind: 'mega', at: START }, m3 = [p3, { kind: 'mega', at: START + 3000 }];
  const tO = START + 12000;
  const still = (recs) => { const s = scriptOf('hydra', recs); return (tm) => poseAt(s, tm); };
  const leap = (s, from, to) => {
    let was = null, w = 0;
    for (let tm = from; tm < to; tm += 2) {
      const p = poseAt(s, tm);
      if (was) for (const part of ['body', ...PARTS.hydra]) { const g = part === 'body' ? p : p.parts[part], h = part === 'body' ? was : was.parts[part]; w = Math.max(w, Math.abs(g.x01 - h.x01), Math.abs(g.y01 - h.y01)); }
      was = p;
    }
    return w;
  };
  const PART = { 3: 'headL', 4: 'headM', 5: 'headR' };
  for (const [xs, heads] of [[[0.2], [3]], [[0.8], [5]], [[0.15, 0.85], [3, 5]]]) {
    const recs = [m1, rec('neon_darts', tO, xs.map(strip))], s = scriptOf('hydra', recs), at1 = tO + WEAPONS.neon_darts.leadMs;
    const A = artPoseAt(s, at1), p = poseAt(s, at1), q = still([m1])(at1);
    for (const i of [3, 5]) {
      assert.equal(fires(A.pose.heads[i]), heads.includes(i), `the Overlord's darts at ${xs}: head ${i} (${A.pose.heads.map((h) => h.jaw.toFixed(2))})`);
      const turn = angle(p.parts[PART[i]].rot, q.parts[PART[i]].rot);
      assert.ok(heads.includes(i) ? turn > 0.05 : turn < 1e-9, `the Overlord's darts at ${xs}: head ${i}'s frame turns ${turn.toFixed(4)} rad`);
    }
    for (const i of [0, 1, 2, 4, 6, 7, 8]) assert.ok(!fires(A.pose.heads[i]), `the Overlord's darts at ${xs}: head ${i} fires`);
    assert.ok(Math.abs(A.yaw - artPoseAt(scriptOf('hydra', [m1]), at1).yaw) < 1e-12, `the Overlord's darts at ${xs} turn the body`);
    const w = leap(s, tO - 200, at1 + 2000);
    assert.ok(w < 0.005, `the Overlord's darts at ${xs}: a part moves ${w.toFixed(4)} of the frame in 2 ms`);
  }
  const sigM = 2.35 / 1.5;
  for (const [xs, heads] of [[[0.1, 0.2], [3]], [[0.8], [5]], [[0.2, 0.9], [3, 5]]]) {
    const s = scriptOf('hydra', [...m3, rec('glitch_missiles', tO, xs.map((x) => ({ k: 'circle', x: X(x), r: 800 })))]), at1 = tO + (0.45 / sigM) * 1000;
    const A = artPoseAt(s, at1), B0 = artPoseAt(scriptOf('hydra', m3), at1);
    for (const i of [3, 5]) {
      assert.equal(fires(A.pose.heads[i]), heads.includes(i), `the Overlord's missiles at ${xs}: head ${i}`);
      if (heads.includes(i)) assert.ok(A.pose.heads[i].dp < B0.pose.heads[i].dp - 0.4, `the Overlord's missiles at ${xs}: head ${i} not pitched up (${A.pose.heads[i].dp} vs ${B0.pose.heads[i].dp})`);
    }
    for (const i of [0, 1, 2, 4, 6, 7, 8]) assert.ok(!fires(A.pose.heads[i]), `the Overlord's missiles at ${xs}: head ${i} fires`);
    const w = leap(s, tO - 200, tO + 3000);
    assert.ok(w < 0.005, `the Overlord's missiles at ${xs}: a part moves ${w.toFixed(4)} of the frame in 2 ms`);
  }
  const sE = scriptOf('hydra', [...m3, rec('emp_pulse', tO, [strip(0.5)])]);
  const E = artPoseAt(sE, tO + 1500).pose.heads[4], E0 = artPoseAt(scriptOf('hydra', m3), tO + 1500).pose.heads[4];
  assert.ok(E.charge > 0.99 && Math.abs(E.dp - (E0.dp - 0.2 * E.charge)) < 1e-9 && E.thrust === 0 && !E.off, `the Overlord's EMP Pulse at the pulse: ${JSON.stringify(E)}`);
  for (const i of [0, 1, 2, 3, 5, 6, 7, 8]) assert.ok(!(artPoseAt(sE, tO + 1500).pose.heads[i].charge > 0), `the Overlord's EMP Pulse charges head ${i}`);
  const wE = leap(sE, tO - 200, tO + 3000);
  assert.ok(wE < 0.005, `the Overlord's EMP Pulse: a part moves ${wE.toFixed(4)} of the frame in 2 ms`);
});

// ---- 16. Stormwing's beats where the art shows one case (C9d, the DERIVED list) -------------------
// Phase 1's Broadside (its loop facing the left 0-4 s, turning 4-5, facing the right 5-9, turning back
// 9-10): it fires facing its fan, after a turn when it faced the other way or was mid-turn, at two
// targets the fan on the side it faces, at a far lane too; barrel 0 at the farthest circle (the
// circles' order in the record changes nothing). The mega form's Railstorm faces its first circle. Its
// phase weapons once merged: phase 1's Broadside over its stance, the Carpet Bomb's bay with the body
// on its stage, Chain Lightning. Chain Lightning over the Storm Crown's turn and its lift. The sky
// raid's substitute Broadside over the flight, aimed, playing on over a phase change. The phase
// changes' moves into the sky raid's start and the Storm Crown's. A weapon in a form the server never
// throws it in changes nothing.
t('Stormwing\'s beats are its art\'s, where the art shows one case', () => {
  const rec = (weapon, t0, markers) => ({ kind: 'atk', a: { id: t0, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: 1, targets: ['aa'] } });
  const YL = Math.PI - 0.32, YR = 0.32;
  const beatOf = (s, t0, until) => {
    let turned = false, at = null;
    for (let tm = t0; tm < until; tm += 2) { const A = artPoseAt(s, tm); if (A.act === 'move') turned = true; if (A.act === 'attack' && at === null) at = tm; }
    return { turned, at };
  };
  for (const [dt, markers, Y, turn, what] of [
    [1000, fan(0.2), YL, false, 'facing its fan'], [1000, fan(0.8), YR, true, 'facing away'], [6000, fan(0.15), YL, true, 'facing away'],
    [6000, fan(2.4), YR, false, 'a far lane, facing it'], [1000, fan(-1.6), YL, false, 'a far lane, facing it'],
    [4500, fan(0.2), YL, true, 'mid-turn, turning back'], [4500, fan(0.85), YR, true, 'mid-turn, turning on'],
    [1000, [...fan(0.8), ...fan(0.2)], YL, false, 'two targets, one on the side it faces'],
  ]) {
    const t0 = START + dt, s = scriptOf('stormwing', [rec('broadside', t0, markers)]), b = beatOf(s, t0, t0 + 1500);
    assert.ok(b.at !== null && b.turned === turn, `a Broadside ${what} (${dt} ms in): ${b.at === null ? 'never fires' : turn ? 'never turns' : 'turns'}`);
    const A = artPoseAt(s, b.at + 50);
    assert.ok(A.yaw === Y && A.barrels.length === 5 && A.barrels.every((v, i) => i === 0 || v < A.barrels[i - 1]), `a Broadside ${what}: fires at yaw ${A.yaw} with ${JSON.stringify(A.barrels)}`);
    const r = scriptOf('stormwing', [rec('broadside', t0, [...markers].reverse())]);
    assert.deepEqual(artPoseAt(r, b.at + 50).barrels, A.barrels, `a Broadside ${what}: the circles' order in the record moves its aim`);
    // nothing snaps where the beat takes over, from mid-turn too (the turn's swing and hop blended in
    // from the one it was in) or where the loop picks up again: in 2 ms the ground point moves under
    // 0.002 of the frame, the height under 0.01 hover units, the yaw under 0.03 rad, the swing under 0.02
    let was = null;
    for (let tm = t0 - 100; tm < t0 + 2500; tm += 2) {
      const q = artPoseAt(s, tm);
      if (was) {
        const d = { x01: Math.abs(q.x01 - was.x01), alt: Math.abs(q.alt - was.alt), yaw: angle(q.yaw, was.yaw), swing: Math.max(...['headYaw', 'tailYaw', 'roll', 'spread'].map((f) => Math.abs(q[f] - was[f]))) };
        assert.ok(d.x01 < 0.002 && d.alt < 0.01 && d.yaw < 0.03 && d.swing < 0.02, `a Broadside ${what}: a snap ${tm - t0} ms after the record: ${JSON.stringify(d)}`);
      }
      was = q;
    }
  }
  // from mid-turn the turn is the angle left at the views' own rate: shorter than a whole one
  const whole = beatOf(scriptOf('stormwing', [rec('broadside', START + 1000, fan(0.8))]), START + 1000, START + 2500).at - (START + 1000);
  const part = beatOf(scriptOf('stormwing', [rec('broadside', START + 4700, fan(0.8))]), START + 4700, START + 6200).at - (START + 4700);
  assert.ok(part < whole, `from mid-turn the Broadside turns as long as from the other side (${part} vs ${whole} ms)`);
  // the mega form (its loop from START + 6 s: facing the left 0-5.4 s)
  const mg = { kind: 'mega', at: START }, mt = START + MERGE_MS + 2000;
  for (const [x, Y, turn] of [[0.8, YR, true], [0.2, YL, false]]) {
    const s = scriptOf('stormwing', [mg, rec('railstorm', mt, [{ k: 'circle', x: X(x), r: 650 }])]), b = beatOf(s, mt, mt + 2500);
    const A = artPoseAt(s, b.at + 200);
    assert.ok(b.turned === turn && A.yaw === Y && A.podAim > 0.3 && A.charge > 0, `a Railstorm at ${x}: ${JSON.stringify({ turned: b.turned, yaw: A.yaw, podAim: A.podAim })}`);
  }
  const m1 = scriptOf('stormwing', [mg, rec('broadside', mt, fan(0.85))]), b1 = beatOf(m1, mt, mt + 1500), A1 = artPoseAt(m1, b1.at + 50);
  assert.ok(b1.turned && A1.yaw === YR && A1.barrels.length === 5 && A1.podAim === 0.3 && A1.x01 === 0.5 && A1.alt === 0.55, `the mega form's Broadside: ${JSON.stringify(A1)}`);
  const m2 = scriptOf('stormwing', [{ kind: 'phase', phase: 2, at: START - 1 }, mg, rec('carpet_bomb', mt, [{ k: 'strip', x0: X(0.3) - 1600, x1: X(0.3) + 1600 }])]);
  const A2 = artPoseAt(m2, mt + WEAPONS.carpet_bomb.leadMs);
  assert.ok(A2.bay > 0.99 && A2.x01 === 0.5 && A2.alt === 0.55 && A2.act === 'idle', `the mega form's Carpet Bomb: ${JSON.stringify(A2)}`);
  for (let tm = mt; tm < mt + 3000; tm += 10) assert.equal(artPoseAt(m2, tm).x01, 0.5, 'the mega form flies a Carpet Bomb run');
  const m3 = scriptOf('stormwing', [mg, rec('chain_lightning', mt, [{ k: 'chain', h: 'aa' }])]), A3 = artPoseAt(m3, mt + 1500);
  assert.ok(A3.act === 'special' && A3.charge === 1, `the mega form's Chain Lightning: ${JSON.stringify(A3)}`);
  // Chain Lightning over the Storm Crown's turn (its loop from START + 2 s: 6.0-6.8) and its lift (11-12)
  const p3 = { kind: 'phase', phase: 3, at: START };
  for (const lt of [5.5, 10.6]) {
    const t0 = START + 2000 + lt * 1000, s = scriptOf('stormwing', [p3, rec('chain_lightning', t0, [{ k: 'chain', h: 'aa' }])]), A = artPoseAt(s, t0 + 1500);
    assert.ok(A.act === 'special' && A.charge === 1, `Chain Lightning ${lt} s into the Storm Crown's loop: ${JSON.stringify({ act: A.act, charge: A.charge })}`);
  }
  // the sky raid's substitute Broadside (its loop from START + 2 s), over the flight; on over phase 3
  const p2 = { kind: 'phase', phase: 2, at: START }, ts = START + 7000, sub = rec('broadside', ts, fan(-1.5));
  const un = scriptOf('stormwing', [p2, sub]), cut = scriptOf('stormwing', [p2, sub, { kind: 'phase', phase: 3, at: ts + 700 }]);
  let seen = 0;
  for (let tm = ts; tm < ts + 2000; tm += 2) {
    const A = artPoseAt(un, tm), C = artPoseAt(cut, tm);
    for (const f of ['charge', 'barrels', 'recoil']) assert.deepEqual(C[f], A[f], `the substitute Broadside's ${f} at ${tm - ts} ms is not the uncut beat's`);
    if (A.barrels) { seen++; assert.ok(A.act === 'fly' && A.barrels.every((v) => Math.abs(v) <= Math.PI / 2), `the substitute Broadside over the flight: ${JSON.stringify({ act: A.act, barrels: A.barrels })}`); }
  }
  assert.ok(seen > 100 && artPoseAt(cut, ts + 1000).act === 'move', `the substitute Broadside never plays (${seen}), or phase 3 never cuts in`);
  // a Carpet Bomb right after the take-off, the take-off held back by a Broadside it waited for (the
  // server attacks again as soon as its own 2 s transition ends): flown when the loop can reach the run
  // no faster than a whole loop in the record's warning, else it lands without the body (the loop flies
  // on as it would have); never a jump either way
  for (const [x, flown] of [[0.2, true], [0.85, false]]) {
    const recs = [rec('broadside', START + 1000, fan(0.8)), { kind: 'phase', phase: 2, at: START + 1400 }, rec('carpet_bomb', START + 3400, [{ k: 'strip', x0: X(x) - 1600, x1: X(x) + 1600 }])];
    const s = scriptOf('stormwing', recs), none = scriptOf('stormwing', recs.slice(0, 2)), A = artPoseAt(s, START + 4900);
    assert.equal(A.bay > 0.99, flown, `a Carpet Bomb at ${x} after a held-back take-off: ${flown ? 'not flown' : 'flown too fast'} (bay ${A.bay})`);
    if (!flown) for (let tm = START + 3400; tm < START + 8000; tm += 25) assert.deepEqual(plain(artPoseAt(s, tm)), plain(artPoseAt(none, tm)), `the Carpet Bomb not flown changes the pose at ${tm - START}`);
    let was = null;
    for (let tm = START + 3000; tm < START + 8000; tm += 2) { const p = poseAt(s, tm); if (was) assert.ok(Math.abs(p.x01 - was.x01) < 0.005 && Math.abs(p.y01 - was.y01) < 0.005, `a Carpet Bomb at ${x} after a held-back take-off: a jump at ${tm - START}`); was = p; }
  }
  // the phase changes: into the sky raid's start (its left end) and the Storm Crown's (hovering over the citadel)
  const into2 = artPoseAt(scriptOf('stormwing', [p2]), START + TRANSITION_MS), into3 = artPoseAt(scriptOf('stormwing', [p3]), START + TRANSITION_MS);
  assert.ok(Math.abs(into2.x01 - 0.08) < 1e-9 && into2.act === 'fly' && into2.wing === undefined, `into the sky raid: ${JSON.stringify(into2)}`);
  assert.ok(into3.x01 === 0.5 && Math.abs(into3.alt - 1.5) < 1e-9 && into3.act === 'move', `into the Storm Crown: ${JSON.stringify(into3)}`);
  // a weapon in a form the server never throws it in changes nothing
  for (const [recs, w, markers] of [[[], 'chain_lightning', [{ k: 'chain', h: 'aa' }]], [[], 'railstorm', [{ k: 'circle', x: X(0.3), r: 650 }]], [[p2], 'chain_lightning', [{ k: 'chain', h: 'aa' }]], [[p3], 'broadside', fan(0.2)], [[p3], 'carpet_bomb', [{ k: 'strip', x0: X(0.3) - 1600, x1: X(0.3) + 1600 }]]]) {
    const t0 = START + 9000, a = scriptOf('stormwing', recs), b = scriptOf('stormwing', [...recs, rec(w, t0, markers)]);
    for (let tm = t0; tm < t0 + 4000; tm += 25) assert.deepEqual(plain(artPoseAt(b, tm)), plain(artPoseAt(a, tm)), `${w} after ${JSON.stringify(recs.map((r) => r.phase))} changes the pose`);
  }
});

// ---- 17. the Warden's beats where the art shows one case (C9e, the DERIVED list) -------------------
// Sunfire Orbs (phase 1 and Totality): it throws facing their side; facing away (or at a far lane on the
// other side) it turns to face them first, at the art's own turn rate, its head leading, then turns back
// to its loop's face, its walk and its path untouched; at both sides, at the side it faces. A Temple
// Stomp mid-walk lifts the leg and slams while the walk plays on. The ECLIPSE TITAN: its Black Sun at the
// right flank turns it right (the art turns it left for the left flank); its Sunfire Orbs play the Black
// Sun's beat with no orb forming; its Sun Chakrams flare its arms over their 1.6 s; its Corona Flare
// flares them as the halo spreads; its Temple Stomp slams its body down over its tiers.
t('the Warden\'s beats are its art\'s, where the art shows one case', () => {
  const rec = (weapon, t0, markers) => ({ kind: 'atk', a: { id: t0, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: 1, targets: ['aa'] } });
  const circ = (x01) => ({ k: 'circle', x: X(x01), r: 700 });
  const stomp = [{ k: 'strip', x0: X(0.2) - 1000, x1: X(0.2) + 1000 }, { k: 'strip', x0: X(0.8) - 1000, x1: X(0.8) + 1000 }];
  // the throw: the moment its weight first passes half (the orbs leave the hand)
  const throwOf = (s, t0, f) => { for (let tm = t0; tm < t0 + 3000; tm += 2) if (artPoseAt(s, tm).pose[f] >= 0.5) return tm; return null; };
  const turnedBy = (s, t0, until) => { for (let tm = t0; tm < until; tm += 2) if (artPoseAt(s, tm).turnStep !== undefined) return true; return false; };
  const p3 = { kind: 'phase', phase: 3, at: START }, base = (recs) => scriptOf('warden', recs);
  // phase 1 at loop time 2.5 (at xR facing right) and 9.5 (at xL facing left); Totality at loop time 1
  // (flying right) and 4 (flying left), its loop from 2 s
  for (const [recs, dt, markers, side, turns, what] of [
    [[], 2500, [circ(0.8)], 1, false, 'phase 1, facing them'], [[], 2500, [circ(0.2)], -1, true, 'phase 1, facing away'],
    [[], 9500, [circ(0.2)], -1, false, 'phase 1, facing them'], [[], 9500, [circ(0.8), circ(0.9)], 1, true, 'phase 1, facing away'],
    [[], 2500, [circ(0.15), circ(0.85)], 1, false, 'phase 1, at both sides'], [[], 9500, [circ(0.85), circ(0.1)], -1, false, 'phase 1, at both sides'],
    [[], 2500, [circ(-1.5)], -1, true, 'phase 1, at a far lane'],
    [[p3], 3000, [circ(0.2)], -1, true, 'Totality, flying away'], [[p3], 6000, [circ(0.2)], -1, false, 'Totality, flying toward them'], [[p3], 6000, [circ(0.8)], 1, true, 'Totality, flying away'],
    [[p3], 4000, [circ(0.8)], 1, true, 'Totality, its loop turning away from them'],
  ]) {
    const t0 = START + dt, s = base([...recs, rec('sunfire_orbs', t0, markers)]), loop = base(recs);
    const at = throwOf(s, t0, 'throw');
    assert.ok(at !== null && at < t0 + WEAPONS.sunfire_orbs.leadMs, `${what}: never throws before the impact`);
    // from the record on, the body turns only toward their side (the beat takes it from its loop's turn)
    for (let tm = t0; tm < at; tm += 2) {
      const d0 = Math.abs(side - artPoseAt(s, tm).face), d1 = Math.abs(side - artPoseAt(s, tm + 2).face);
      assert.ok(d1 <= d0 + 1e-9, `${what}: turns away from their side ${tm - t0} ms after the record (${d0.toFixed(4)} -> ${d1.toFixed(4)})`);
    }
    const A = artPoseAt(s, at);
    assert.ok(A.face === side && A.headFace === side && poseAt(s, at).facing === side && poseAt(s, at).act === 'attack', `${what}: faces ${A.face} (its head ${A.headFace}) at the throw, not ${side}`);
    assert.equal(turnedBy(s, t0, at), turns, `${what}: turns ${!turns} before the throw`);
    for (const tm of [t0 + 1000, t0 + 2600]) {
      const P = artPoseAt(s, tm), Q = artPoseAt(loop, tm);
      assert.ok(P.x01 === Q.x01 && P.alt === Q.alt && (P.pose.walk || 0) === (Q.pose.walk || 0), `${what}: the beat moves it off its loop at ${tm - t0} ms`);
    }
    assert.ok(Math.abs(artPoseAt(s, t0 + 2600).face - artPoseAt(loop, t0 + 2600).face) < 1e-9, `${what}: not turned back to its loop's face after the beat`);
  }
  // a Temple Stomp mid-walk (loop time 7.3, walking left): the stomp's lift and slam on the art's own
  // times (the record's 1.5 s is the art's), the walk going on under it
  {
    const t0 = START + 7300, s = base([rec('temple_stomp', t0, stomp)]);
    const A = artPoseAt(s, t0 + 1200), B = artPoseAt(s, t0 + 1000);
    assert.ok(A.pose.stomp === 1 && A.pose.walk > 0.99 && A.x01 !== B.x01 && artPoseAt(s, t0 + 1600).pose.slam === 1 && poseAt(s, t0 + 1200).act === 'attack', `the stomp mid-walk: ${JSON.stringify(A.pose)}`);
  }
  // the ECLIPSE TITAN (the merge at START, its loop from 6 s)
  const merge = { kind: 'mega', at: START }, t0 = START + 10000;
  for (const [x01, side] of [[0.2, -1], [0.8, 1]]) {
    const s = base([merge, rec('black_sun', t0, [{ k: 'circle', x: X(x01), r: 1600 }])]), at = throwOf(s, t0, 'launch');
    const A = artPoseAt(s, at);
    assert.ok(A.face === side && A.headFace === side && turnedBy(s, t0, at), `the Black Sun at ${x01}: the Titan faces ${A.face} at the launch, not ${side}`);
    assert.ok(Math.abs(artPoseAt(s, t0 + 3000).face - 0.3) < 1e-9, 'the Titan never turns back to its stance');
  }
  {
    const s = base([merge, rec('sunfire_orbs', t0, [circ(0.8)])]), at = throwOf(s, t0, 'launch');
    assert.ok(at !== null && at < t0 + WEAPONS.sunfire_orbs.leadMs && artPoseAt(s, at).face === 1, 'the Titan\'s Sunfire Orbs: no launch facing their side before the impact');
    for (let tm = t0; tm < t0 + 3000; tm += 10) assert.equal(artPoseAt(s, tm).pose.orb, 0, 'the Titan\'s Sunfire Orbs form a Black Sun');
    let charged = 0; for (let tm = t0; tm < at; tm += 10) charged = Math.max(charged, artPoseAt(s, tm).pose.charge);
    assert.ok(charged > 0.99, 'the Titan\'s Sunfire Orbs: never charged');
  }
  {
    const s = base([merge, rec('sun_chakrams', t0, [circ(0.35), circ(0.65)])]), r = (tm) => artPoseAt(s, tm).pose.reach;
    assert.ok(r(t0 + 400) === 1 && r(t0 + 1500) === 1 && !(r(t0 + 2200) > 0) && r(t0 + 100) > 0 && r(t0 + 100) < 1 && poseAt(s, t0 + 800).act === 'special', 'the Sun Chakrams do not flare its arms over their 1.6 s');
  }
  {
    const s = base([{ kind: 'phase', phase: 2, at: START }, { kind: 'mega', at: START + 3000 }, rec('corona_flare', START + 12000, stomp)]);
    let most = 0; for (let tm = START + 12000; tm < START + 15000; tm += 10) most = Math.max(most, artPoseAt(s, tm).pose.reach || 0);
    assert.ok(most === 1, `the Titan's Corona Flare never flares its arms (${most})`);
    const q = base([merge, rec('temple_stomp', t0, stomp)]);
    assert.ok(artPoseAt(q, t0 + 1200).pose.stomp === 1 && artPoseAt(q, t0 + 1600).pose.slam === 1, 'the Titan\'s Temple Stomp never slams');
  }
  // The glow (a beat's blaze: its eyes' and its glyphs' light) rides over the pose under it and hands
  // it back without a pop: a Corona Flare whose beat ends in Totality's move (the move raising the
  // blaze to Totality's 0.7), and the Titan's, whose own glow (titanQ's 0.4 + 0.6 x charge, :3402)
  // stays as it is. The phase's own +0.35 (makeQ :3265) comes with the phase record, not with a beat.
  {
    const blazeOf = (A) => (A.pose.blaze !== undefined ? A.pose.blaze : A.mega ? 0.4 + 0.6 * c01(A.pose.charge) : 0);
    const p2 = { kind: 'phase', phase: 2, at: START };
    for (const [what, recs, from] of [
      ['a Corona Flare, Totality 1 s in', [p2, rec('corona_flare', START + 5000, stomp), { kind: 'phase', phase: 3, at: START + 6000 }], START + 5000],
      ['a Corona Flare, Totality 0.2 s in', [p2, rec('corona_flare', START + 5000, stomp), { kind: 'phase', phase: 3, at: START + 5200 }], START + 5000],
      ['the Titan\'s Corona Flare', [p2, { kind: 'mega', at: START + 3000 }, rec('corona_flare', START + 12000, stomp)], START + 12000],
    ]) {
      const s = base(recs);
      let was = null, worst = 0, at = 0, most = 0;
      for (let tm = from - 100; tm < from + 6000; tm += 2) {
        const A = artPoseAt(s, tm), g = blazeOf(A);
        most = Math.max(most, A.pose.spread || 0, A.pose.reach || 0);
        if (was !== null && Math.abs(g - was) > worst) { worst = Math.abs(g - was); at = tm - from; }
        was = g;
      }
      assert.ok(most === 1 && worst < 0.05, `${what}: its glow steps ${worst.toFixed(4)} in 2 ms at ${at} ms after the record (the beat at most ${most})`);
    }
  }
});

// ---- 18. an attack thrown in a phase change's move plays its beat over it (ruling C9-F11) --------
// The server goes on attacking through the boss's 2 s transition (fight.js nextPhase blocks only the
// merge), so the Warden's beat for an attack thrown mid-move plays over the move: a move does not make
// the limbs busy. Phase 2's Corona Flare 1 s into the take-off, and Totality's Sunfire Orbs 1 s into
// its move at each side (turning to face them as it moves). Each with the phase change alone: nothing
// changes before the record; the beat's weight peaks while the move still plays and passes half before
// the impact; the orbs are thrown facing their side; the body's path is the move's own (an overlay
// never carries the body); and no joint jumps (test 10's bound) nor any arm's frame turns faster in 2 ms
// than the approved views' own fastest step (0.1451 rad, test 10's note: the Temple Stomp's slam).
t('a Warden attack thrown in a phase change\'s move plays its beat over it', () => {
  const rec = (weapon, t0, markers) => ({ kind: 'atk', a: { id: t0, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: 1, targets: ['aa'] } });
  const strip = (x01) => ({ k: 'strip', x0: X(x01) - 1200, x1: X(x01) + 1200 }), circ = (x01) => ({ k: 'circle', x: X(x01), r: 700 });
  const p2 = { kind: 'phase', phase: 2, at: START + 2000 };
  for (const [what, base, ph, weapon, markers, f, side] of [
    ['phase 2\'s Corona Flare in the take-off', [], p2, 'corona_flare', [strip(0.15), strip(0.85)], 'spread', null],
    ['Totality\'s Sunfire Orbs in its move, at the left', [p2], { kind: 'phase', phase: 3, at: START + 30000 }, 'sunfire_orbs', [circ(0.15), circ(0.2)], 'throw', -1],
    ['Totality\'s Sunfire Orbs in its move, at the right', [p2], { kind: 'phase', phase: 3, at: START + 30000 }, 'sunfire_orbs', [circ(0.85)], 'throw', 1],
  ]) {
    const t0 = ph.at + 1000, g1 = ph.at + TRANSITION_MS, r = rec(weapon, t0, markers), impactAt = r.a.impactAt;
    const only = scriptOf('warden', [...base, ph]), both = scriptOf('warden', [...base, ph, r]);
    let peak = 0, half = null, wst = 0, rot = 0, was = null;
    for (let tm = ph.at - 200; tm < impactAt + 3000; tm += 2) {
      const A = artPoseAt(both, tm), Q = artPoseAt(only, tm), p = poseAt(both, tm);
      if (tm < t0) assert.deepEqual(A, Q, `${what}: the pose changes ${t0 - tm} ms before the record`);
      assert.ok(A.x01 === Q.x01 && A.groundY01 === Q.groundY01 && A.alt === Q.alt, `${what}: the beat carries the body off the move's path at ${tm - t0} ms`);
      if (tm >= t0 && tm < g1) peak = Math.max(peak, A.pose[f] || 0);
      if (half === null && (A.pose[f] || 0) >= 0.5) half = tm;
      if (was) for (const part of PARTS.warden) {
        wst = Math.max(wst, Math.abs(p.parts[part].x01 - was.parts[part].x01), Math.abs(p.parts[part].y01 - was.parts[part].y01));
        rot = Math.max(rot, angle(p.parts[part].rot, was.parts[part].rot));
      }
      was = p;
    }
    assert.ok(peak > 0.99, `${what}: the beat never plays over the move (its ${f} at most ${peak.toFixed(4)} before ${g1 - t0} ms)`);
    assert.ok(half !== null && half > t0 && half < impactAt, `${what}: its ${f} never passes half before the impact`);
    assert.equal(poseAt(both, half).act, f === 'throw' ? 'attack' : 'special', `${what}: the act at the ${f}`);
    if (side !== null) {
      const A = artPoseAt(both, half);
      assert.ok(A.face === side && A.headFace === side && poseAt(both, half).facing === side, `${what}: thrown facing ${A.face} (its head ${A.headFace}), not ${side}`);
    }
    assert.ok(wst < 0.002, `${what}: a joint moves ${wst.toFixed(5)} of the frame in 2 ms`);
    assert.ok(rot <= 0.1451, `${what}: an arm's frame turns ${rot.toFixed(4)} rad in 2 ms, faster than the approved views' own`);
    note(`${what}: its ${f} at half ${half - t0} ms after the record (the move ends at ${g1 - t0} ms); a joint at most ${wst.toFixed(5)} of the frame, an arm ${rot.toFixed(4)} rad in 2 ms`);
  }
  // And the other way round: Sunfire Orbs thrown facing left in phase 1 (loop time 8.645, at far lanes
  // on both sides), with the phase change 0.19 s or 1 s after the record: the take-off turns the body
  // toward the figure-eight's start (facing right) while the beat holds it left, so after the beat it
  // turns to the move's face, not to the loop's it was thrown over (a random fight found a 0.82 jump
  // of the face in 2 ms there). Its face and its head's within test 10's bound, its joints and arms too.
  for (const dt of [189, 1000]) {
    const t0 = START + 8645, ph = { kind: 'phase', phase: 2, at: t0 + dt };
    const s = scriptOf('warden', [rec('sunfire_orbs', t0, [{ k: 'circle', x: X(-0.884), r: 700 }, { k: 'circle', x: X(1.9), r: 700 }]), ph]);
    let turn = 0, at = 0, wst = 0, rot = 0, wasA = null, was = null;
    for (let tm = t0 - 100; tm < ph.at + TRANSITION_MS + 2000; tm += 2) {
      const A = artPoseAt(s, tm), p = poseAt(s, tm);
      if (wasA) { const d = Math.max(Math.abs(A.face - wasA.face), Math.abs(A.headFace - wasA.headFace)); if (d > turn) { turn = d; at = tm; } }
      if (was) for (const part of PARTS.warden) {
        wst = Math.max(wst, Math.abs(p.parts[part].x01 - was.parts[part].x01), Math.abs(p.parts[part].y01 - was.parts[part].y01));
        rot = Math.max(rot, angle(p.parts[part].rot, was.parts[part].rot));
      }
      wasA = A; was = p;
    }
    assert.ok(artPoseAt(s, t0 + 1000).face === -1, `phase 2 ${dt} ms after Sunfire Orbs facing left: the beat does not hold the face left`);
    assert.ok(turn < 0.03 && wst < 0.002 && rot <= 0.1451, `phase 2 ${dt} ms after Sunfire Orbs facing left: its face or head turns ${turn.toFixed(4)} in 2 ms at ${at - t0} ms after the record (a joint ${wst.toFixed(5)}, an arm ${rot.toFixed(4)} rad)`);
  }
});

// ---- 19. a thrown attack in a phase change's move plays its beat over it, every boss (C9-F11) -----
// A move does not make the limbs busy (ruling C9-F11): an attack thrown in a phase change's move plays
// its beat over the move, as one thrown in a loop does. The server starts none in its own 2 s calm
// (fight.js transitionEnd), but the client's move starts when the body is free (a body beat delays
// it), so the server's next attack can come while the client's move plays: Cratermaw's second case is
// that one. Each case throws one in the move (the Warden's are test 18's) and checks, against the
// move alone: nothing changes before the record; the beat plays over the move; the body keeps to the
// move's path; the beat ends and the boss is the move's and its loop's again; no limb snaps (a 2 ms
// step of a part's frame over the move's own step by more than 0.02 rad must be a swing, at most 0.02
// rad in any 0.1 ms, as test 13's rule; the steps where the beat switches on and off are left out:
// those are the art's own act switches, a Shard Volley's guard, a Stinger Laser's claws letting go,
// Chain Lightning's flare, which its loops show too). The Hydra's heads blasting off their necks in
// the move into phase 3 are flying heads, whose drawn frame turns fast where a head points along the
// view: they are held to their own 3D pitch and heading (wp, whd) instead, no 2 ms step more than
// 0.02 rad over the move's own (the step they leave their necks in is held by the rule above). A body
// beat still takes the limbs, as before: while Cratermaw is burrowed in an Undermine its arms are the
// Undermine's and a Regolith Spit thrown then is not shown, and Chain Lightning thrown in the mega
// form's Railstorm beat is not shown either.
t('a thrown attack fired in a phase change\'s move plays its beat over it, every boss', () => {
  const rec = (weapon, t0, markers) => ({ kind: 'atk', a: { id: t0, weapon, t0, markerAt: t0, impactAt: t0 + WEAPONS[weapon].leadMs, markers, seed: 1, targets: ['aa'] } });
  const circ = (x01, r) => ({ k: 'circle', x: X(x01), r }), along = (x01, half) => ({ k: 'strip', x0: X(x01) - half, x1: X(x01) + half });
  const spit = [circ(0.6, 450), circ(0.7, 450), circ(0.8, 450)], p2 = { kind: 'phase', phase: 2, at: START };
  const drill = rec('drill_charge', START + 1000, [along(0.2, 1100)]);
  const json = (a) => JSON.stringify(plain(a));
  for (const [name, boss, base, phase, at, weapon, markers, dt] of [
    ['Cratermaw\'s Regolith Spit 1 s into the move to phase 2', 'cratermaw', [], 2, START + 2000, 'regolith_spit', spit, 1000],
    ['Cratermaw\'s spit at the server\'s calm end, the move held by a Drill Charge', 'cratermaw', [drill], 2, START + 1500, 'regolith_spit', spit, TRANSITION_MS],
    ['the Scorpion\'s Shard Volley 1 s into the move to phase 2', 'scorpion', [], 2, START + 2000, 'shard_volley', [along(0.2, 1000)], 1000],
    ['the Scorpion\'s Stinger Laser 1 s into the move to phase 3', 'scorpion', [p2], 3, START + 20000, 'stinger_laser', [line(0.3, 1)], 1000],
    ['the Hydra\'s Neon Darts 1 s into the move to phase 2', 'hydra', [], 2, START + 2000, 'neon_darts', [along(0.75, 900)], 1000],
    ['the Hydra\'s Glitch Missiles 1 s into the move to phase 3, over the blast-off', 'hydra', [p2], 3, START + 8000, 'glitch_missiles', [circ(0.15, 800), circ(0.8, 800)], 1000],
    ['the Hydra\'s EMP Pulse 0.3 s into the move to phase 3', 'hydra', [p2], 3, START + 8000, 'emp_pulse', [along(0.5, 1500)], 300],
    ['Stormwing\'s Broadside (a far lane\'s) 1 s into the move to the sky raid', 'stormwing', [], 2, START + 2000, 'broadside', fan(-1.5), 1000],
    ['Stormwing\'s Chain Lightning 1 s into the move to phase 3', 'stormwing', [p2], 3, START + 20000, 'chain_lightning', [{ k: 'chain', h: 'aa' }], 1000],
  ]) {
    const ph = { kind: 'phase', phase, at }, only = scriptOf(boss, [...base, ph]), r = rec(weapon, at + dt, markers);
    const both = scriptOf(boss, [...base, ph, r]), t0 = r.a.t0, impactAt = r.a.impactAt;
    // the move: its first and last moment with the move's own run (a Drill Charge holds it)
    const held = scriptOf(boss, base), bare = (p) => JSON.stringify({ ...p, phase: 0 });
    let g0 = null;
    for (let tm = at; tm < at + 8000 && g0 === null; tm += 2) if (bare(poseAt(only, tm)) !== bare(poseAt(held, tm))) g0 = tm - 2;
    assert.ok(g0 !== null && t0 > g0, `${name}: the record comes before the move`);
    const g1 = g0 + TRANSITION_MS;
    assert.ok(t0 < g1, `${name}: the record comes ${t0 - g1} ms after the move`);
    let played = 0, last = null, body = 0, worst = 0, swings = 0, fine = 0, head3d = 0;
    let pb = null, po = null, hb = null, ho = null;
    const flying = (A) => (boss === 'hydra' && A.pose && A.pose.heads ? A.pose.heads : null);
    for (let tm = at - 200; tm <= t0 + 8000; tm += 2) {
      const A = artPoseAt(both, tm), Q = artPoseAt(only, tm), same = json(A) === json(Q);
      if (tm < t0) assert.deepEqual(plain(A), plain(Q), `${name}: the pose changes ${t0 - tm} ms before the record`);
      if (!same) { last = tm; if (tm < g1) played++; }
      const b = poseAt(both, tm), o = poseAt(only, tm);
      body = Math.max(body, Math.abs(b.x01 - o.x01), Math.abs(b.y01 - o.y01));
      const edge = (tm >= t0 && tm <= t0 + 2) || (last !== null && tm === last + 2 && same);
      const hB = flying(A), hO = flying(Q);
      if (pb && !edge) for (const part of PARTS[boss].filter((n) => n !== 'body')) {
        const i = PARTS.hydra.indexOf(part) - 1;
        if (hB && hb && hB[i] && hB[i].off && hb[i].off) continue;   // a flying head: held in 3D below (its blast-off step here)
        const d = angle(b.parts[part].rot, pb.parts[part].rot), dO = angle(o.parts[part].rot, po.parts[part].rot);
        if (dO > 0.05) continue;                                   // the move's own snap
        const over = d - dO;
        if (over > 0.02) {
          let m = 0;
          for (let k = 1; k <= 20; k++) m = Math.max(m, angle(poseAt(both, tm - 2 + k * 0.1).parts[part].rot, poseAt(both, tm - 2 + (k - 1) * 0.1).parts[part].rot));
          assert.ok(m <= 0.02, `${name}: the ${part} snaps ${m.toFixed(4)} rad in 0.1 ms at ${tm - t0} ms after the record (${over.toFixed(4)} rad in 2 ms over the move's own)`);
          swings++; fine = Math.max(fine, m);
        } else worst = Math.max(worst, over);
      }
      if (hB && hb && !edge) for (let i = 0; i < hB.length; i++) {
        if (!hB[i].off || !hb[i].off) continue;
        for (const f of ['wp', 'whd']) {
          const over = angle(hB[i][f], hb[i][f]) - angle(hO[i][f], ho[i][f]);
          head3d = Math.max(head3d, over);
          assert.ok(over <= 0.02, `${name}: head ${i}'s ${f} steps ${over.toFixed(4)} rad in 2 ms over the move's own at ${tm - t0} ms after the record`);
        }
      }
      pb = b; po = o; hb = hB; ho = hO;
    }
    assert.ok(played > 10, `${name}: the beat never plays over the move (${played} steps)`);
    assert.ok(last !== null && last < impactAt + 3000, `${name}: the beat never ends (still at ${last === null ? null : last - impactAt} ms after the impact)`);
    assert.ok(body < 0.01, `${name}: the beat carries the body ${body.toFixed(4)} off the move's path`);
    note(`${name}: plays ${played * 2} ms of the move, ends ${last - impactAt} ms after the impact; the body at most ${body.toFixed(4)} off the move's; a limb's 2 ms step at most ${worst.toFixed(4)} rad over the move's (${swings} swings, at most ${fine.toFixed(4)} rad in 0.1 ms)${boss === 'hydra' ? `; a flying head's pitch or heading ${head3d.toFixed(4)} rad` : ''}`);
  }
  // while an Undermine has Cratermaw burrowed, a Regolith Spit thrown then is not shown (as before)
  const p3 = { kind: 'phase', phase: 3, at: START }, u0 = START + 5000;
  const under = { kind: 'atk', a: { id: 1, weapon: 'undermine', t0: u0, markerAt: u0, impactAt: u0 + 4000, markers: [circ(0.3, 700)], seed: 1, targets: ['aa'], track: [{ h: 'aa', lockAt: u0 + 2500 }] } };
  const lock = { kind: 'atk', a: { ...under.a, lockAt: u0 + 2500 } };
  const alone = scriptOf('cratermaw', [p3, under, lock]), sp = rec('regolith_spit', u0 + 1500, spit);
  assert.ok(poseAt(alone, sp.a.t0).hidden, 'not burrowed when the spit comes');
  const withSpit = scriptOf('cratermaw', [p3, under, lock, sp]);
  for (let tm = u0; tm < u0 + 10000; tm += 5) assert.deepEqual(plain(artPoseAt(withSpit, tm)), plain(artPoseAt(alone, tm)), `a spit thrown while burrowed changes the pose at ${tm - sp.a.t0} ms`);
  const merge = { kind: 'mega', at: START }, rail = rec('railstorm', START + 10000, [circ(0.8, 650)]), chain = rec('chain_lightning', rail.a.impactAt + 100, [{ k: 'chain', h: 'aa' }]);
  const railOnly = scriptOf('stormwing', [merge, rail]), railChain = scriptOf('stormwing', [merge, rail, chain]);
  assert.notEqual(json(artPoseAt(railOnly, chain.a.t0)), json(artPoseAt(scriptOf('stormwing', [merge]), chain.a.t0)), 'the Railstorm\'s beat is over when the Chain Lightning comes');
  for (let tm = rail.a.t0; tm < chain.a.impactAt + 3000; tm += 5) assert.deepEqual(plain(artPoseAt(railChain, tm)), plain(artPoseAt(railOnly, tm)), `Chain Lightning thrown in the Railstorm's beat changes the pose at ${tm - chain.a.t0} ms`);
});

process.exit(failed ? 1 : 0);
