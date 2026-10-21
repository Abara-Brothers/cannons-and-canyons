// The World Boss client's world (Plan C task C2; spec 5.7, 5.9, 6.7).
// Headless: public/wb/wb-world.js is pure.
//
// The client's terrain must never drift from the server's: it starts as the
// arena's untouched ground, digs each crater with the server's own call when
// an impact frame says a shell arrived, and on a snap rebuilds from the dug
// stretches the server sent. The arena redraws only the spans a crater could
// have changed, so the world also keeps those spans, merged, until the arena
// takes them. The first six cases are the plan's own; the cases after them pin
// the edges the plan leaves open (the surface off the world's ends and at a
// gap's edge, a snap landing on craters the client already dug, toSurface
// handing the spans over once, spans that touch or arrive out of order, two
// worlds of one arena, an unknown arena).
//
// One reading differs from the plan's words, and the third case says why: the
// plan has every column off the snap's 4-unit sampling grid within 2 units of
// the server's. At a crater's lip the bowl's wall meets its thrown-up rim in a
// step inside 4 columns (171 units at this file's largest crater, more at a
// larger one), and the snap (spec 5.9: heights every 4 units) can only draw a
// straight line across it. So a column off the grid is within 2 units, or
// else it lies on the straight line between its two samples where the true
// ground leaves that line.
import assert from 'node:assert/strict';
import { createWorld, loadSnapTerrain, applyCrater, surfaceY, takeDirty, toSurface } from '../public/wb/wb-world.js';
import { baseTerrain, digCrater, encodeDug, decodeDug, band } from '../public/wb/arena-ground.js';
import { WB_W } from '../public/wb/wb-const.js';
import { surfaceAt, TANK_HW } from '../public/game-core.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

// Byte for byte, as the server's Int16Array holds it.
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const sameBytes = (a, b, what) => assert.ok(a.length === b.length && bytes(a).equals(bytes(b)), what + ': not byte-identical');
// The first column where two heightmaps differ, for a readable failure.
const firstDiff = (a, b) => { for (let c = 0; c < Math.max(a.length, b.length); c++) if (a[c] !== b[c]) return c; return -1; };

t('a new world is the arena\'s untouched ground, as a copy', () => {
  const base = baseTerrain('lunar');
  const world = createWorld('lunar');
  assert.equal(world.arenaId, 'lunar');
  assert.equal(world.gen, 0);
  assert.deepEqual(world.dirty, []);
  assert.ok(world.h instanceof Int16Array && world.h.length === WB_W + 1, 'h is not a 49,801-column Int16Array');
  assert.equal(firstDiff(world.h, base.terrain), -1, 'world.h differs from the untouched ground');
  const was = base.terrain[100];
  world.h[100] = 0;
  assert.equal(base.terrain[100], was, 'writing world.h changed the arena\'s untouched ground');
});

t('a crater lands exactly as the server digs it', () => {
  const world = createWorld('lunar');
  const { terrain, guard } = baseTerrain('lunar');
  const h0 = terrain[24900];
  const copy = Int16Array.from(terrain);
  const span = digCrater(copy, guard, [24900, h0, 750, 'crater']);
  const got = applyCrater(world, [24900, h0, 750, 'crater']);
  sameBytes(world.h, copy, 'world.h after applyCrater');
  assert.ok(world.h[24900] !== h0, 'the crater dug nothing');
  assert.deepEqual(got, span);
  assert.equal(world.gen, 1);
  assert.deepEqual(takeDirty(world), [[span.x0, span.x1]]);
  assert.deepEqual(takeDirty(world), []);
});

t('the snap\'s dug stretches rebuild the terrain', () => {
  const world = createWorld('lunar');
  const { terrain: base, guard } = baseTerrain('lunar');
  const copy = Int16Array.from(base);
  for (const [x, r] of [[24900, 750], [9000, 300], [40001, 1200]]) digCrater(copy, guard, [x, copy[x], r, 'crater']);
  const dug = encodeDug(copy, base);
  loadSnapTerrain(world, dug);
  sameBytes(world.h, decodeDug(dug, base), 'world.h after loadSnapTerrain');
  const last = base.length - 1;
  let offGrid = 0, far = 0, lip = 0;
  for (let c = 0; c <= last; c++) {
    if (c % 4 === 0 || c === last) { if (world.h[c] !== copy[c]) offGrid++; continue; }
    if (Math.abs(world.h[c] - copy[c]) <= 2) continue;
    // More than 2 units off: only where the true ground leaves the straight
    // line between the two samples (a crater's lip), and then on that line.
    const p0 = c - (c % 4), p1 = Math.min(p0 + 4, last);
    const line = copy[p0] + (copy[p1] - copy[p0]) * (c - p0) / (p1 - p0);
    if (world.h[c] !== Math.round(line) || Math.abs(line - copy[c]) <= 1.5) far++;
    else lip++;
  }
  assert.equal(offGrid, 0, 'columns on the 4-unit grid unlike the server\'s');
  assert.equal(far, 0, 'columns off the grid more than 2 units off, away from a bend the samples cannot hold');
  assert.ok(lip > 0 && lip < 60, `the lips: ${lip} columns, want a few at each of the 6 lips`);
});

t('digging stops at the unbreakable floor', () => {
  const world = createWorld('lunar');
  for (let i = 0; i < 40; i++) applyCrater(world, [24900, world.h[24900], 500, 'crater']);
  let below = 0;
  for (let x = 0; x <= WB_W; x++) if (world.h[x] > world.guard[x]) below++;
  assert.equal(below, 0, 'columns dug past the unbreakable floor');
  assert.equal(world.h[24900], world.guard[24900], 'forty craters did not reach the floor');
  assert.equal(world.gen, 40);
});

t('a roof gap has no surface', () => {
  const world = createWorld('skyline');
  const [g0, g1] = band('skyline', -1).gaps[0];
  assert.equal(surfaceY(world, (g0 + g1) / 2), Infinity);
});

t('dirty spans merge', () => {
  const world = createWorld('lunar');
  world.dirty.push([100, 300], [250, 400], [900, 950]);
  assert.deepEqual(takeDirty(world), [[100, 400], [900, 950]]);
  assert.deepEqual(world.dirty, []);
});

// ---- The edges ----------------------------------------------------------------
// surfaceY is game-core's surfaceAt, the call the server stands its tanks on:
// a straight line between columns, held at the world's two ends. A gap is
// open strictly between the last column of one roof and the first of the
// next, as inGap has it, so both roof edges still have a surface.
t('the surface is the server\'s: linear between columns, held at the ends, open only inside a gap', () => {
  const world = createWorld('lunar');
  applyCrater(world, [24900, world.h[24900], 750, 'crater']);
  const h = world.h;
  for (const x of [0, 1.5, 9000.25, 24150.75, 24900, 24900.5, 25650.1, WB_W - 0.5, WB_W]) assert.equal(surfaceY(world, x), surfaceAt(h, x), `x ${x}`);
  assert.equal(surfaceY(world, 24900.25), h[24900] * 0.75 + h[24901] * 0.25);
  assert.equal(surfaceY(world, -40), h[0]);
  assert.equal(surfaceY(world, WB_W + 40), h[WB_W]);
  const sky = createWorld('skyline');
  const [g0, g1] = band('skyline', -1).gaps[0];
  const a = g0 + TANK_HW, b = g1 - TANK_HW;          // the roof edges: 21,060 and 21,300
  assert.equal(surfaceY(sky, a), sky.h[a]);
  assert.equal(surfaceY(sky, b), sky.h[b]);
  assert.equal(surfaceY(sky, a + 0.5), Infinity);
  assert.equal(surfaceY(sky, b - 0.5), Infinity);
  assert.ok(Number.isFinite(surfaceY(sky, a - 0.5)) && Number.isFinite(surfaceY(sky, b + 0.5)), 'a roof just outside the gap has no surface');
});

// A snap arrives on join and on resume, after the client may already have dug
// craters of its own; it rebuilds from the untouched ground, never from what
// the client held, and every column must be redrawn. world.h stays the same
// array, so whoever holds it sees the new ground.
t('a snap replaces every crater the client had dug', () => {
  const world = createWorld('lunar');
  const held = world.h;
  applyCrater(world, [24900, world.h[24900], 750, 'crater']);
  loadSnapTerrain(world, []);
  assert.equal(world.h, held, 'loadSnapTerrain replaced world.h with another array');
  assert.equal(firstDiff(world.h, baseTerrain('lunar').terrain), -1, 'a snap with no dug stretches left the client\'s crater');
  assert.equal(world.gen, 2);
  assert.deepEqual(takeDirty(world), [[0, WB_W]]);
});

t('toSurface hands the arena the live heightmap, and each span once', () => {
  const world = createWorld('lunar');
  const span = applyCrater(world, [24900, world.h[24900], 750, 'crater']);
  const s = toSurface(world);
  assert.equal(s.h, world.h);
  assert.equal(s.gen, 1);
  assert.deepEqual(s.dirty, [[span.x0, span.x1]]);
  const again = toSurface(world);
  assert.equal(again.gen, 1);
  assert.deepEqual(again.dirty, []);
});

// Spans are inclusive column ranges; two that touch are one stretch to redraw.
t('dirty spans merge in any order, nested and touching', () => {
  const world = createWorld('lunar');
  world.dirty.push([900, 950], [100, 300], [150, 200], [301, 320], [952, 960]);
  assert.deepEqual(takeDirty(world), [[100, 320], [900, 950], [952, 960]]);
});

t('two worlds of one arena never share ground, and an unknown arena is refused', () => {
  const one = createWorld('geode'), two = createWorld('geode');
  applyCrater(one, [24900, one.h[24900], 750, 'crater']);
  assert.equal(firstDiff(two.h, baseTerrain('geode').terrain), -1, 'a crater in one world reached another');
  assert.equal(two.gen, 0);
  assert.throws(() => createWorld('atlantis'), RangeError);
});

process.exit(failed ? 1 : 0);
