// The World Boss client's fight state (Plan C task C3; spec 5.9, 6.4, 6.5,
// 6.14, 4.6). Headless: public/wb/wb-state.js is pure.
//
// Every number a player sees in a fight (the boss bar, their share and kill
// credit, the clock, where every tank and minion stands, what the arena
// reacts to) is worked out from the frames the server sent, by one reducer.
// The first seventeen cases are the plan's own, value for value; the cases
// after them pin the edges the plan leaves open (a resume snap, minion
// attacks, the volley count, a snap in the merge, a tank that stood still, a
// size step, the minions the merge sends away, the server's rounding of kill
// credit, when an impact happened, the tags a frame returns, a busy fight).
import assert from 'node:assert/strict';
import {
  createFight, applyFrame, arenaT, arenaO, youView, tanksAt, minionsAt, bossBar, finaleStart, addHazard, hazardsAt,
} from '../public/wb/wb-state.js';
import { fightClock } from '../public/wb/wb-clock.js';
import { poseAt } from '../public/wb/boss-script.js';
import { laneX } from '../public/wb/arena-ground.js';
import { MINIONS, PLAYBACK_HZ } from '../public/wb/wb-const.js';
import {
  SERVER0, handle, snapFrame, tickFrame, shotFrame, impactFrame, atkFrame, hitFrame, minionFrame, phaseFrame, growFrame,
  megaFrame, volleyFrame, leftFrame, respawnFrame, youFrame, endFrame, endYouFrame, stateFrame, storm,
} from './fixtures/wb-frames.mjs';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const YOU = handle(0), P2 = handle(1), P3 = handle(2);
const mk = (o) => createFight(snapFrame(o), null);
const ap = (f, ...ms) => { for (const m of ms) applyFrame(f, m); return f; };
const burst = [24900, 3000, 750];
const evs = (f, now, kind) => arenaO(f, now, {}).events.filter((e) => e.kind === kind);

t('a snap opens the fight', () => {
  const f = mk();
  assert.equal(f.lv, 1); assert.equal(f.bossId, 'cratermaw'); assert.equal(f.arenaId, 'lunar');
  assert.equal(f.you.lane, 3); assert.equal(f.you.side, -1); assert.equal(f.players.size, 8);
  const b = bossBar(f, SERVER0);
  assert.equal(b.pct, 85); assert.equal(b.word, 'NORMAL'); assert.equal(b.color, '#3ce88f');
});

t('impacts settle in the order they arrive', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: P2, dmg: 25, hp: 8000, burst }), impactFrame({ id: 2, by: P2, dmg: 80, hp: 7600, burst }));
  assert.equal(f.boss.hp, 7600);
  assert.deepEqual(evs(f, SERVER0, 'impact').map((e) => e.power), [1, 2]);
});

t('your share counts only your hits, in parts of the bar', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: YOU, dmg: 100, max: 10000, hp: 8400, burst }), impactFrame({ id: 2, by: P2, dmg: 300, max: 10000, hp: 8100, burst }));
  const v = youView(f, SERVER0);
  assert.equal(v.share, 0.01); assert.equal(v.credit, true);
});

t('the merge shrinks your share and the coin can turn back', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: YOU, dmg: 120, max: 10000, hp: 8380, burst }));
  assert.equal(youView(f, SERVER0).credit, true);
  ap(f, megaFrame({ at: SERVER0 + 1000, xm: 0.3 }));
  const v = youView(f, SERVER0 + 1000);
  assert.ok(Math.abs(v.share - 0.012 / 1.7) < 1e-12, `share ${v.share}`);
  assert.equal(v.credit, false);
});

t('the bar fills from x_m to 100% between 3.4 s and 4.6 s', () => {
  const A = SERVER0 + 1000;
  const f = ap(mk(), megaFrame({ at: A, xm: 0.3 }));
  assert.equal(bossBar(f, A + 3000).pct, 30);
  assert.equal(bossBar(f, A + 3700).pct, 41, 'eased (smoothstep), not straight');
  assert.equal(bossBar(f, A + 4000).pct, 65);
  const full = bossBar(f, A + 4600);
  assert.equal(full.pct, 100); assert.equal(full.fused, true);
  assert.equal(bossBar(f, A + 4500).fused, false);
});

t('the clock pauses for the merge', () => {
  const A = SERVER0 + 1000;
  const f = ap(mk(), megaFrame({ at: A, xm: 0.3 }));
  assert.equal(fightClock(f.clock, A + 2000).paused, true);
});

t('phase frames set phase, phaseAt and prevPhase', () => {
  const f = mk();
  const at = f.t0 + 61300;
  ap(f, phaseFrame({ phase: 2, at }));
  const o = arenaO(f, at + 100, {});
  assert.equal(o.phase, 2); assert.equal(o.phaseAt, 61.3); assert.equal(o.prevPhase, 1);
});

t('events older than 8 s are dropped', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: P2, dmg: 25, burst }));
  assert.equal(evs(f, SERVER0 + 7999, 'impact').length, 1);
  assert.equal(evs(f, SERVER0 + 8000, 'impact').length, 0);
  ap(f, tickFrame({ t: SERVER0 + 9000, hp: 8000 }));
  assert.equal(f.events.length, 0);
});

t('o.boss is the boss script\'s pose', () => {
  const f = mk();
  const now = SERVER0 + 500;
  const p = poseAt(f.boss.script, now);
  assert.deepEqual(arenaO(f, now, {}).boss, { x01: p.x01, y01: p.y01, r01: p.r01 });
});

t('a defeat\'s arena finale starts with the Victory finale', () => {
  const E = SERVER0 + 2000;
  const f = ap(mk(), endFrame({ kind: 'defeat', at: E }));
  assert.equal(finaleStart(f, false), E + 3000);
  assert.deepEqual(arenaO(f, E + 100, { reduced: false }).end, { kind: 'defeat', at: arenaT(f, E + 3000) });
  assert.deepEqual(arenaO(f, E + 100, { reduced: true }).end, { kind: 'defeat', at: arenaT(f, E + 2000) });
  const g = ap(mk(), endFrame({ kind: 'escape', at: E }));
  assert.deepEqual(arenaO(g, E + 100, {}).end, { kind: 'escape', at: arenaT(g, E) });
});

t('other tanks are drawn 250 ms behind', () => {
  const f = ap(mk(), tickFrame({ t: SERVER0, m: [[P2, 1000, 1, 450]], hp: 8500 }), tickFrame({ t: SERVER0 + 200, m: [[P2, 1200, 1, 450]], hp: 8500 }));
  const x = (now) => tanksAt(f, now).find((k) => k.h === P2).x;
  assert.equal(x(SERVER0 + 350), 1100);
  assert.equal(x(SERVER0 + 600), 1350);
  assert.equal(x(SERVER0 + 900), 1400);
});

t('minions move with the ticks', () => {
  const f = ap(mk(), minionFrame({ ev: 'spawn', m: { id: 'm1', kind: 'driller', x: 22620, y: 4300 } }),
    tickFrame({ t: SERVER0, hp: 8500, mn: [['m1', 22620, 4300]] }), tickFrame({ t: SERVER0 + 200, hp: 8500, mn: [['m1', 22680, 4300]] }));
  const m = minionsAt(f, SERVER0 + 350);
  assert.equal(m.length, 1); assert.equal(m[0].id, 'm1'); assert.equal(m[0].kind, 'driller'); assert.equal(m[0].x, 22650);
  assert.equal(m[0].r, 0.5 * MINIONS.driller.size * 439);
  assert.equal(m[0].py, 4300); assert.equal(m[0].y, 4300 - m[0].r, 'a walker\'s hit circle sits on the ground (attacks.js circles)');
  ap(f, minionFrame({ ev: 'down', m: { id: 'm1', kind: 'driller', x: 22680, y: 4300 }, by: YOU }));
  assert.equal(minionsAt(f, SERVER0 + 400).length, 0);
});

t('grow keeps the bar\'s percentage', () => {
  const f = mk({ hpFrac: 0.5, max: 10000 });
  assert.equal(bossBar(f, SERVER0).pct, 50);
  ap(f, growFrame({ max: 20000, hp: 10000, size: 'S' }));
  assert.equal(bossBar(f, SERVER0).pct, 50);
});

t('a hit destroys your tank and respawn brings it back', () => {
  const f = mk();
  const home = laneX('lunar', -1, 3);
  ap(f, tickFrame({ t: SERVER0, m: [[YOU, home + 900, 1, 450]], hp: 8500 }), hitFrame({ id: 9, hits: [[YOU, 50, 0, true]] }));
  let v = youView(f, SERVER0);
  assert.equal(v.alive, false); assert.equal(v.respawnIn, 10);
  ap(f, respawnFrame({ h: YOU, x: home, lane: 3 }));
  v = youView(f, SERVER0 + 10000);
  assert.equal(v.alive, true); assert.equal(v.lane, 3);
  assert.equal(tanksAt(f, SERVER0 + 10000).find((k) => k.you).x, home);
});

t('player hazards come and go', () => {
  const f = mk();
  for (let i = 0; i < 13; i++) addHazard(f, { type: 'fire', x: 1000 + i, r: 300, ms: 60000 }, SERVER0 + i);
  assert.equal(f.hazards.length, 12); assert.equal(f.hazards[0].x, 1001);
  const g = mk();
  addHazard(g, { type: 'gas', x: 5000, r: 400, ms: 1000 }, SERVER0);
  ap(g, tickFrame({ t: SERVER0 + 999, hp: 8500 }));
  assert.equal(g.hazards.length, 1);
  ap(g, tickFrame({ t: SERVER0 + 1000, hp: 8500 }));
  assert.equal(g.hazards.length, 0);
});

t('a hazard is gone at its time, tick or no tick', () => {
  // No tick comes after the end (an arena ending gets none), so what is drawn
  // goes by time: hazardsAt, and the end's own last prune.
  const f = mk();
  addHazard(f, { type: 'gas', x: 5000, r: 400, ms: 1000 }, SERVER0);
  addHazard(f, { type: 'fire', x: 6000, r: 300, ms: 9000 }, SERVER0);
  assert.equal(hazardsAt(f, SERVER0 + 999).length, 2);
  assert.deepEqual(hazardsAt(f, SERVER0 + 1000).map((hz) => hz.x), [6000], 'no tick between: the gas is out at at + ms');
  ap(f, endFrame({ kind: 'escape', at: SERVER0 + 1500 }));
  assert.deepEqual(f.hazards.map((hz) => hz.x), [6000], 'the end prunes what is out by then');
  assert.equal(hazardsAt(f, SERVER0 + 8999).length, 1);
  assert.equal(hazardsAt(f, SERVER0 + 9000).length, 0, 'the fire goes out in the ending with no tick');
});

t('the end sends the minions away', () => {
  // fight.js finish -> stopAttacks -> minions.clear: no down frame, and no
  // tick after the end. A player who joins in the ending gets a snap with no
  // minions, so every screen shows the same field.
  const f = ap(mk(), minionFrame({ ev: 'spawn', m: { id: 'm1', kind: 'driller', x: 22620, y: 4300 } }), minionFrame({ ev: 'spawn', m: { id: 'm2', kind: 'driller', x: 26000, y: 4300 } }));
  ap(f, minionFrame({ ev: 'down', m: { id: 'm1', kind: 'driller', x: 22620, y: 4300 }, by: YOU }));
  const downs = f.tally.minions;
  assert.equal(downs, 1, 'the down frame counted');
  assert.equal(minionsAt(f, SERVER0 + 300).length, 1);
  const tags = applyFrame(f, endFrame({ kind: 'defeat', at: SERVER0 + 400 }));
  assert.ok(tags.includes('minions'), 'the end says the minions changed');
  assert.equal(minionsAt(f, SERVER0 + 500).length, 0);
  assert.equal(minionsAt(f, SERVER0 + 60000).length, 0, 'none in the replay, the finale or the card');
  assert.equal(f.tally.minions, downs, 'sent away, not downed');
  assert.ok(!applyFrame(mk(), endFrame({ kind: 'escape', at: SERVER0 + 400 })).includes('minions'), 'no minions: no minions tag');
});

t('a fizzled impact changes nothing', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: YOU, dmg: 100, max: 10000, hp: 8400, burst }));
  const hp = f.boss.hp, share = youView(f, SERVER0).share, gen = f.world.gen, n = f.events.length;
  const tags = applyFrame(f, impactFrame({ id: 2, by: YOU, fz: 1, dmg: 0, crater: null, hp: 1234, max: 99999 }));
  assert.deepEqual(tags, ['shells']);
  assert.equal(f.boss.hp, hp); assert.equal(youView(f, SERVER0).share, share); assert.equal(f.world.gen, gen); assert.equal(f.events.length, n);
});

t('a player who left is off the field but stays on the card', () => {
  const f = ap(mk(), leftFrame({ h: P2 }));
  assert.equal(tanksAt(f, SERVER0).some((k) => k.h === P2), false);
  ap(f, endFrame({ kind: 'defeat', at: SERVER0 + 100, rows: [[YOU, 'Player AA', 900, 900, 1, 0], [P2, 'Player AB', 100, 100, 2, 0]] }));
  assert.ok(f.end.card.rows.some((r) => r[0] === P2));
});

// ---- The edges the plan leaves open ----------------------------------------------------------

t('a resume snap rebuilds the fight in place and keeps your share', () => {
  const f = ap(mk(), impactFrame({ id: 1, by: YOU, dmg: 100, max: 10000, hp: 8400, burst }), leftFrame({ h: P2 }));
  const world = f.world;
  const tags = applyFrame(f, snapFrame({ now: SERVER0 + 5000, hpFrac: 0.8 }));
  assert.ok(tags.includes('players') && tags.includes('terrain') && tags.includes('me'));
  assert.equal(f.world, world, 'the same world (the renderer holds it)');
  assert.equal(youView(f, SERVER0 + 5000).share, 0.01);
  assert.equal(f.players.has(P2), true);
  assert.equal(bossBar(f, SERVER0 + 5000).pct, 80);
});

t('minion attacks stay out of the boss script; boss attacks land as boss events', () => {
  const f = mk();
  const gen0 = f.boss.script.records.gen;
  const n0 = f.boss.script.records.attacks.length;
  ap(f, atkFrame({ a: { id: 'm1.1', weapon: 'minion_driller', t0: SERVER0, impactAt: SERVER0 + 1500, markers: [{ k: 'strip', x0: 9000, x1: 9600 }], m: 'm1' } }));
  assert.equal(f.boss.script.records.attacks.length, n0); assert.equal(f.boss.script.records.gen, gen0);
  assert.equal(f.attacks.has('m1.1'), true, 'its markers still warn');
  ap(f, atkFrame({ a: { id: 5, weapon: 'drill_charge', t0: SERVER0, impactAt: SERVER0 + 2000, markers: [{ k: 'strip', x0: 14000, x1: 16000 }] }, gen: gen0 + 1 }));
  assert.equal(f.boss.script.records.attacks.length, n0 + 1); assert.equal(f.boss.gen, gen0 + 1);
  assert.equal(evs(f, SERVER0 + 1999, 'boss').length, 0, 'nothing before it lands');
  const b = evs(f, SERVER0 + 2100, 'boss');
  assert.equal(b.length, 1); assert.equal(b[0].at, arenaT(f, SERVER0 + 2000));
  assert.ok(Math.abs(b[0].x01 - (15000 - 18900) / 12000) < 1e-12);
  ap(f, atkFrame({ a: { id: 6, weapon: 'shadow_meteors', t0: SERVER0, impactAt: SERVER0 + 2600, markers: [{ k: 'circle', x: 6000, r: 500, at: SERVER0 + 2000 }, { k: 'circle', x: 7000, r: 500, at: SERVER0 + 2600 }] } }));
  assert.equal(evs(f, SERVER0 + 2300, 'boss').length, 2, 'each meteor at its own landing');
  ap(f, atkFrame({ a: { id: 5, weapon: 'drill_charge', t0: SERVER0, impactAt: SERVER0 + 2000, markers: [{ k: 'strip', x0: 14000, x1: 16000 }], cancel: 1 } }));
  assert.equal(evs(f, SERVER0 + 2700, 'boss').length, 2, 'a cancelled attack lands nowhere');
  // A snap's records hold the minions' attacks too (fight.js
  // addMinionAttack); the boss script is built without them, as the server's.
  const bolt = atkFrame({ a: { id: 'm2.1', weapon: 'minion_driller', t0: SERVER0 - 500, impactAt: SERVER0 + 1000, markers: [{ k: 'strip', x0: 9000, x1: 9600 }], m: 'm2' } }).a;
  const slam = atkFrame({ a: { id: 9, weapon: 'drill_charge', t0: SERVER0 - 500, impactAt: SERVER0 + 1500 } }).a;
  const g = mk({ attacks: [bolt, slam] });
  assert.deepEqual(g.boss.script.records.attacks.map((a) => a.id), [9]);
  assert.deepEqual([...g.attacks.keys()], ['m2.1', 9], 'both still warn');
  assert.equal(evs(g, SERVER0 + 1600, 'boss').length, 1);
});

t('a volley counts once however many join it', () => {
  // score.js createVolleys: a weak hit joins the open volley within 1 s of
  // its last hit, even one that brings no new player (and so sends no volley
  // frame); a later one starts the next volley.
  const f = mk();
  const H3 = handle(3), H4 = handle(4);
  const weak = (id, by, at, vs) => [tickFrame({ t: at, hp: 8500 }), impactFrame({ id, by, dmg: 50, weak: true, volley: vs, burst, hp: 8500 })];
  ap(f, ...weak(1, P3, SERVER0 + 100, [YOU, P2, P3]), volleyFrame({ hs: [YOU, P2, P3], at: SERVER0 + 100 }));
  ap(f, ...weak(2, H3, SERVER0 + 900, [YOU, P2, P3, H3]), volleyFrame({ hs: [YOU, P2, P3, H3], at: SERVER0 + 900 }));
  ap(f, ...weak(3, YOU, SERVER0 + 1800, [YOU, P2, P3, H3]));
  ap(f, ...weak(4, H4, SERVER0 + 2700, [YOU, P2, P3, H3, H4]), volleyFrame({ hs: [YOU, P2, P3, H3, H4], at: SERVER0 + 2700 }));
  assert.equal(f.tally.volleys, 1, 'every hit within 1 s of the last');
  assert.equal(evs(f, SERVER0 + 2800, 'volley').length, 3, 'one event per volley frame');
  assert.ok(evs(f, SERVER0 + 2800, 'volley').every((e) => Math.abs(e.x01 - (24900 - 18900) / 12000) < 1e-12), 'where its impact landed');
  ap(f, ...weak(5, P2, SERVER0 + 3800, [P2, H3, H4]), volleyFrame({ hs: [P2, H3, H4], at: SERVER0 + 3800 }));
  assert.equal(f.tally.volleys, 2, 'more than a second after its last hit: a new volley');
  assert.equal(f.tally.weak, 5);
});

t('a snap in the merge learns the mega bar after the fill', () => {
  // Joined 2.5 s into the merge, before the fill: the snap has the old
  // maximum. Nothing hurts the boss between the fill and the merge's end,
  // so the first tick after the fill gives the whole mega bar.
  const A = SERVER0 - 2500;
  const g = mk({ max: 10000, hpFrac: 0.3, megaAt: A, xm: 0.3 });
  const at = bossBar(g, SERVER0);
  assert.equal(at.pct, 30); assert.equal(at.mega, true); assert.equal(at.fused, false);
  assert.equal(fightClock(g.clock, SERVER0).paused, true);
  assert.equal(arenaO(g, SERVER0, {}).fusion, 2.5);
  ap(g, tickFrame({ t: A + 3000, hp: 3000 }), tickFrame({ t: A + 4800, hp: 30000 }));
  assert.equal(g.boss.max, 30000);
  const after = bossBar(g, A + 6000);
  assert.equal(after.pct, 100, 'whole after the merge');
  assert.equal(after.name, 'CRATERMAW PRIME'); assert.equal(after.color, '#c9a6ff'); assert.equal(after.fused, true);
  ap(g, tickFrame({ t: A + 6200, hp: 27000 }));
  assert.equal(bossBar(g, A + 6200).pct, 90);
});

t('a tank that stood still starts moving when it did', () => {
  // A tank no tick lists has not moved for a second (protocol.js tickFrame):
  // between two full ticks 2 s apart it is held where it stood, not drifted.
  const f = mk();
  const x0 = f.players.get(P2).x;
  for (let t = SERVER0 + 200; t <= SERVER0 + 1800; t += 200) ap(f, tickFrame({ t, hp: 8500 }));
  ap(f, tickFrame({ t: SERVER0 + 2000, m: [[P2, x0 + 120, 1, 450]], hp: 8500 }));
  const x = (now) => tanksAt(f, now).find((k) => k.h === P2).x;
  assert.equal(x(SERVER0 + 2000), x0, 'still at 1.75 s');
  assert.equal(x(SERVER0 + 2150), x0 + 60, 'half-way at 1.9 s');
});

t('a size step is a boss-script record at the latest server time', () => {
  const f = ap(mk(), tickFrame({ t: SERVER0 + 400, hp: 8500 }));
  const gen = f.boss.gen;
  const tags = applyFrame(f, growFrame({ max: 12000, hp: 10200, size: 'M' }));
  assert.ok(tags.includes('boss') && tags.includes('hp'));
  assert.equal(f.boss.size, 'M'); assert.equal(f.boss.gen, gen + 1);
  assert.deepEqual(f.boss.script.records.size, [{ size: 'M', at: SERVER0 + 400 }]);
  assert.equal(poseAt(f.boss.script, SERVER0 + 500).size, 'M');
  assert.deepEqual(applyFrame(f, growFrame({ max: 11000, hp: 9350, size: 'M' })), ['hp'], 'the same size: the bar only');
});

t('the damage stage is the server\'s: a snap\'s stages are kept and a stage frame is a boss-script record (S27)', () => {
  const at1 = SERVER0 - 2000, at2 = SERVER0 + 300;
  const staged = (o) => { const s = snapFrame(o); s.boss.script.stages = [{ stage: 1, at: at1 }]; return s; };
  const f = createFight(staged({ hpFrac: 0.5 }), null);
  assert.deepEqual(f.boss.script.records.stages, [{ stage: 1, at: at1 }], 'a join keeps the snap\'s stages');
  assert.equal(poseAt(f.boss.script, SERVER0).stage, 1, 'and poses the boss at them');
  applyFrame(f, staged({ now: SERVER0 + 100, hpFrac: 0.5 }));
  assert.deepEqual(f.boss.script.records.stages, [{ stage: 1, at: at1 }], 'so does a resume snap of the same fight');
  // Never worked out from the bar: a snap with no stage record, or a hit past a stage, leaves the stage as the records say.
  const g = ap(mk({ hpFrac: 0.2 }), impactFrame({ id: 1, by: P2, dmg: 1500, max: 10000, hp: 500, burst }));
  assert.deepEqual(g.boss.script.records.stages, []);
  assert.equal(poseAt(g.boss.script, SERVER0 + 100).stage, 0, 'the bar alone never moves the stage');
  // The stage frame: the record, at its own moment, and a new pose generation.
  const gen = f.boss.gen;
  assert.deepEqual(applyFrame(f, { type: 'wb', op: 'stage', stage: 2, at: at2 }), ['boss']);
  assert.equal(f.boss.gen, gen + 1);
  assert.deepEqual(f.boss.script.records.stages, [{ stage: 1, at: at1 }, { stage: 2, at: at2 }]);
  assert.equal(poseAt(f.boss.script, at2 - 1).stage, 1); assert.equal(poseAt(f.boss.script, at2).stage, 2);
  assert.ok(f.lastT >= at2, 'its moment is a server time the frames have shown');
  // A stage frame it cannot read, or a stage this boss does not have, changes nothing.
  for (const m of [{ stage: 4, at: at2 + 1 }, { stage: '3', at: at2 + 1 }, { stage: 3 }, { stage: 3, at: NaN }]) {
    assert.deepEqual(applyFrame(f, { type: 'wb', op: 'stage', ...m }), [], JSON.stringify(m));
  }
  assert.equal(f.boss.gen, gen + 1);
  assert.equal(f.boss.script.records.stages.length, 2);
});

t('a tick drops the minions it no longer lists, and the merge sends them away', () => {
  const f = ap(mk(), minionFrame({ ev: 'spawn', m: { id: 'm1', kind: 'driller', x: 22620, y: 4300 } }), minionFrame({ ev: 'spawn', m: { id: 'm2', kind: 'driller', x: 26000, y: 4300 } }));
  ap(f, tickFrame({ t: SERVER0 + 200, hp: 8500, mn: [['m2', 26000, 4300]] }));
  assert.deepEqual(minionsAt(f, SERVER0 + 300).map((m) => m.id), ['m2']);
  ap(f, megaFrame({ at: SERVER0 + 400, xm: 0.85 }));
  assert.equal(minionsAt(f, SERVER0 + 500).length, 0);
  assert.equal(f.tally.minions, 0, 'sent away, not downed');
});

t('kill credit rounds as the server does', () => {
  // score.js's own example: 0.1, 1.3 and 7.6 of a 900 bar add up to a hair
  // under 1% in floating point, and the server credits it.
  const f = mk({ max: 900, hpFrac: 1 });
  ap(f, impactFrame({ id: 1, dmg: 0.1, max: 900, hp: 899.9, burst }), impactFrame({ id: 2, dmg: 1.3, max: 900, hp: 898.6, burst }), impactFrame({ id: 3, dmg: 7.6, max: 900, hp: 891, burst }));
  const v = youView(f, SERVER0);
  assert.ok(v.share < 0.01, `share ${v.share}`); assert.equal(v.credit, true);
});

t('an impact happened when its shell arrived, never before the latest server time', () => {
  const f = mk();
  ap(f, shotFrame({ id: 7, h: P2, t0: SERVER0, ends: [[24900, 3000, 230, 'burst']] }), impactFrame({ id: 7, by: P2, dmg: 25, burst: [24900, 3000, 750] }));
  assert.equal(evs(f, SERVER0 + 3000, 'impact')[0].at, arenaT(f, SERVER0 + Math.round((230 * 1000) / PLAYBACK_HZ)));
  const g = ap(mk(), tickFrame({ t: SERVER0 + 5000, hp: 8500 }), impactFrame({ id: 8, by: P2, dmg: 25, burst }));
  assert.equal(evs(g, SERVER0 + 5100, 'impact')[0].at, arenaT(g, SERVER0 + 5000));
});

t('each frame says what it changed, and the fight ignores what is not its own', () => {
  const f = mk();
  const tags = applyFrame(f, impactFrame({ id: 1, by: YOU, dmg: 25, crater: [9000, f.world.h[9000], 750, 'crater'] }));
  for (const k of ['shells', 'hp', 'terrain', 'events', 'me']) assert.ok(tags.includes(k), k);
  assert.deepEqual(applyFrame(f, youFrame({ fuel: 1200 })), ['me']);
  assert.equal(youView(f, SERVER0).fuel, 1200);
  for (const m of [stateFrame(), { type: 'wb', op: 'pong', c: 1, now: SERVER0 }, { type: 'wb', op: 'dev', cmd: 'status', ok: true }, { type: 'wb', op: 'record', rec: {} }, { type: 'wb', op: 'carry', key: 'k' }]) {
    assert.deepEqual(applyFrame(f, m), []);
  }
  ap(f, endYouFrame({ rank: 2 }));
  assert.equal(f.endYou.rank, 2);
});

t('a 50-player storm settles to the last impact\'s health', () => {
  const { snap, frames } = storm({ n: 50, seconds: 10, seed: 3 });
  const f = createFight(snap, null);
  for (const { m } of frames) applyFrame(f, m);
  const last = frames.filter((x) => x.m.op === 'impact').pop().m;
  assert.equal(f.boss.hp, last.hp); assert.equal(tanksAt(f, SERVER0 + 10000).length, 50);
  assert.ok(f.events.length > 0 && f.events.length <= 128);
});

process.exit(failed ? 1 : 0);
