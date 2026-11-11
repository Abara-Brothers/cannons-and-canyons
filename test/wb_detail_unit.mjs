// World Boss Arena detail (Plan C task C7; spec 6.10, answer 53). Headless:
// public/wb/wb-detail.js is pure. The meter judges 3 s of frame intervals
// against the display's own refresh interval R; startLevel and afterVerdict
// pick and step the level; LEVELS is the spec's table of what each level
// changes.
//
// Every frame here is fed the way requestAnimationFrame delivers them: each
// sample's time is the previous one's plus its interval, so the samples cover
// time back to back from 0. Task C11's five-line twin of refreshFrom in
// app.js is pinned to the same answers as this file's last test.
import assert from 'node:assert/strict';
import { LEVELS, refreshFrom, createMeter, startLevel, afterVerdict } from '../public/wb/wb-detail.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const R60 = 16.7;
// Pushes one frame after another from `start` until `ms` of frames have been
// fed, the intervals taken in turn from `ivs` (cycled) and every draw `draw`.
// Calls `each(at)` after every push and returns the last frame's time.
const feed = (m, { ivs, draw, ms, start = 0, each = () => {} }) => {
  let at = start, k = 0;
  while (at - start < ms) {
    const iv = ivs[k++ % ivs.length];
    at += iv;
    m.push(iv, draw, at);
    each(at);
  }
  return at;
};
// The same, but a fixed number of frames.
const frames = (m, n, iv, draw, start = 0) => {
  let at = start;
  for (let i = 0; i < n; i++) { at += iv; m.push(iv, draw, at); }
  return at;
};

t('a steady 60 fps is ok', () => {
  const m = createMeter(R60);
  // 179 frames of 16.7 ms cover 2,989.3 ms: not yet 3 s of samples.
  let at = frames(m, 179, 16.7, 4);
  assert.equal(m.verdict(at), 'filling');
  // The 180th covers 3,006 ms: decided.
  at = frames(m, 1, 16.7, 4, at);
  assert.equal(m.verdict(at), 'ok');
  assert.equal(m.p90(), 16.7);
  // It stays ok as the window slides on.
  at = frames(m, 600, 16.7, 4, at);
  assert.equal(m.verdict(at), 'ok');
  // Slow needs both: a steady 45 fps (median above 1.25 R, 90th percentile
  // not above 1.5 R) is ok, and so are occasional hitches (90th percentile
  // above 1.5 R, median not above 1.25 R).
  const steady45 = createMeter(R60);
  assert.equal(steady45.verdict(feed(steady45, { ivs: [22], draw: 4, ms: 3000 })), 'ok');
  const hitches = createMeter(R60);
  const ivs = [16.7, 16.7, 16.7, 16.7, 16.7, 40, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 40];
  assert.equal(hitches.verdict(feed(hitches, { ivs, draw: 4, ms: 3000 })), 'ok');
});

t('Low Power Mode at 30 fps is capped, not slow', () => {
  // On a 60 Hz display (R 16.7) these intervals are far above 1.25 R and
  // their 90th percentile above 1.5 R, so only the capped rule, checked
  // first, keeps them from reading as slow.
  const m = createMeter(R60);
  const at = feed(m, { ivs: [32.8, 33.3, 33.8], draw: 4, ms: 3000 });
  assert.equal(m.verdict(at), 'capped');
  // A draw of 13.3 ms is not under 40% of 33.3: the same steady 30 fps is
  // then the phone's own cost, and slow.
  const heavy = createMeter(R60);
  const at2 = feed(heavy, { ivs: [32.8, 33.3, 33.8], draw: 13.3, ms: 3000 });
  assert.equal(heavy.verdict(at2), 'slow');
  // Intervals spread wider than 3 ms across their middle half are not a cap.
  const ragged = createMeter(R60);
  const at3 = feed(ragged, { ivs: [30, 37], draw: 4, ms: 3000 });
  assert.equal(ragged.verdict(at3), 'slow');
});

t('jittery 28 to 40 fps is slow within 3 s', () => {
  const m = createMeter(R60);
  const seen = [];
  const at = feed(m, { ivs: [25.0, 35.7], draw: 4, ms: 3000, each: (a) => seen.push([a, m.verdict(a)]) });
  // Every frame before 3 s of samples is still filling; the first frame that
  // completes 3 s is slow.
  const [lastAt, lastVerdict] = seen[seen.length - 1];
  assert.equal(lastAt, at);
  assert.ok(at >= 3000 && at < 3000 + 35.7, `decided at ${at} ms`);
  assert.equal(lastVerdict, 'slow');
  assert.deepEqual([...new Set(seen.slice(0, -1).map(([, v]) => v))], ['filling']);
});

t('a heavy draw alone counts as slow', () => {
  const m = createMeter(R60);
  const at = frames(m, 180, 16.7, 15);
  assert.equal(m.verdict(at), 'slow');
  // A median draw of exactly 14 ms is not above 14.
  const edge = createMeter(R60);
  const at2 = frames(edge, 180, 16.7, 14);
  assert.equal(edge.verdict(at2), 'ok');
});

t('nothing is decided before 3 s', () => {
  const m = createMeter(R60);
  assert.equal(m.verdict(0), 'filling');
  // 1.5 s of samples, even jittery ones.
  let at = feed(m, { ivs: [25.0, 35.7], draw: 4, ms: 1500 });
  assert.ok(at < 3000);
  assert.equal(m.verdict(at), 'filling');
  // Decided once 3 s are in; reset() starts the count again.
  at = feed(m, { ivs: [16.7], draw: 4, ms: 3000, start: at });
  assert.notEqual(m.verdict(at), 'filling');
  m.reset();
  assert.equal(m.verdict(at), 'filling');
  assert.ok(Number.isNaN(m.p90()), 'no samples, no 90th percentile');
  at = frames(m, 90, 16.7, 4, at);
  assert.equal(m.verdict(at), 'filling');
});

t('the first fight steps High, Medium, Low', () => {
  assert.equal(afterVerdict(2, 'slow'), 1);
  assert.equal(afterVerdict(1, 'slow'), 0);
  assert.equal(afterVerdict(0, 'slow'), 0);
  assert.equal(afterVerdict(2, 'capped'), 2);
  assert.equal(afterVerdict(1, 'ok'), 1);
  assert.equal(afterVerdict(1, 'filling'), 1);
});

t('a smooth last fight tries one level up', () => {
  assert.deepEqual(startLevel({ choice: 'auto', auto: { level: 1, p90: 18, R: 16.7 } }), { level: 2, probing: true });
  assert.deepEqual(startLevel({ choice: 'auto', auto: { level: 1, p90: 19, R: 16.7 } }), { level: 1, probing: true });
  // Never above High.
  assert.deepEqual(startLevel({ choice: 'auto', auto: { level: 2, p90: 16.7, R: 16.7 } }), { level: 2, probing: true });
  // Auto with no history (or none that reads as one) probes from High;
  // no choice stored is Auto, the default.
  assert.deepEqual(startLevel({ choice: 'auto' }), { level: 2, probing: true });
  assert.deepEqual(startLevel({}), { level: 2, probing: true });
  assert.deepEqual(startLevel({ choice: null, auto: { level: 7, p90: 16, R: 16.7 } }), { level: 2, probing: true });
  // A fight with no samples stores p90 NaN, which JSON writes as null; null
  // compares as 0 in JavaScript, so it must never read as a smooth fight.
  assert.deepEqual(startLevel({ choice: 'auto', auto: JSON.parse(JSON.stringify({ level: 0, p90: NaN, R: 16.7 })) }), { level: 0, probing: true });
  // The meter's p90 is the whole fight's (since its last reset), not the last
  // 3 s: 30 s smooth then a heavy last 3 s is still a smooth fight.
  const m = createMeter(R60);
  let at = feed(m, { ivs: [16.7], draw: 4, ms: 30000 });
  at = feed(m, { ivs: [40], draw: 4, ms: 3000, start: at });
  assert.equal(m.verdict(at), 'slow');
  assert.equal(m.p90(), 16.7);
  assert.deepEqual(startLevel({ choice: 'auto', auto: { level: 1, p90: m.p90(), R: R60 } }), { level: 2, probing: true });
});

t('a manual level is fixed', () => {
  assert.deepEqual(startLevel({ choice: 'medium' }), { level: 1, probing: false });
  assert.deepEqual(startLevel({ choice: 'high' }), { level: 2, probing: false });
  assert.deepEqual(startLevel({ choice: 'low' }), { level: 0, probing: false });
  // The Auto history never moves a manual level.
  assert.deepEqual(startLevel({ choice: 'low', auto: { level: 1, p90: 16, R: 16.7 } }), { level: 0, probing: false });
});

t('the level table is the spec\'s', () => {
  assert.deepEqual(LEVELS, {
    2: { name: 'High', dprCap: 3, particles: 400, shells: 'full', smoke: 1, cine: 1 },
    1: { name: 'Medium', dprCap: 2, particles: 220, shells: 'short', smoke: 0.6, cine: 0.6 },
    0: { name: 'Low', dprCap: 1.5, particles: 120, shells: 'arcs', smoke: 0.3, cine: 0.35 },
  });
  // One table shared by every screen: frozen, so nothing can edit it.
  assert.ok(Object.isFrozen(LEVELS) && [0, 1, 2].every((l) => Object.isFrozen(LEVELS[l])));
});

t('R is the steady interval at home', () => {
  assert.equal(refreshFrom([16.6, 16.7, 16.8, 120, 16.7]), 16.7);
  assert.equal(refreshFrom([8.3, 8.4, 8.3, 8.2, 8.3, 60]), 8.3);
  // With none to go on, a 60 Hz display.
  assert.equal(refreshFrom([]), 16.7);
  assert.equal(refreshFrom([51, 120, 400]), 16.7);
  assert.equal(refreshFrom(undefined), 16.7);
});

process.exit(failed ? 1 : 0);
