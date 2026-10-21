// The World Boss fight clock and server time (Plan C task C1; spec 6.14, 2.4,
// 6.8). Headless: public/wb/wb-clock.js is pure.
//
// Every World Boss client runs its fight on the server's clock, not its own:
// the offset comes from ping/pong round trips (the lowest round trip of the
// last 8 sets it), the 10:00 clock holds through the mega merge and runs on
// without a jump, and the FIRE ring runs to the cdUntil the server set when it
// accepted the shot. The first eight cases are the plan's own, value for
// value; the cases after them pin the edges the plan leaves open (a clock
// read just before the merge starts, a cdUntil more than one reload ahead, a
// round trip that came out below zero, a tie between round trips).
import assert from 'node:assert/strict';
import { ClockSync, fightClock, cooldownAt, mmss, hhmmss } from '../public/wb/wb-clock.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

t('offset comes from the lowest round trip of the last 8', () => {
  const c = new ClockSync();
  c.sample(1000, 1560, 1120); c.sample(2000, 2500, 2040); c.sample(3000, 3800, 3300);
  assert.equal(c.offset(), 480); assert.equal(c.rtt(), 40); assert.equal(c.now(10000), 10480);
});
t('a ninth sample pushes the oldest out', () => {
  const c = new ClockSync(); c.sample(0, 500, 10);
  for (let i = 1; i <= 8; i++) c.sample(i * 1000, i * 1000 + 300, i * 1000 + 100);
  assert.equal(c.offset(), 250);
});
t('before any sample the offset is 0', () => assert.equal(new ClockSync().offset(), 0));
t('the clock counts down to endsAt', () => {
  const r = fightClock({ endsAt: 500000, pause: null }, 69000);
  assert.equal(r.left, 431); assert.equal(r.paused, false); assert.equal(mmss(r.left), '07:11');
});
t('the merge holds the clock, then it runs on without a jump', () => {
  const k = { endsAt: 506000, pause: { at: 100000, ms: 6000 } };
  assert.deepEqual(fightClock(k, 103000), { left: 400, paused: true });
  assert.deepEqual(fightClock(k, 106000), { left: 400, paused: false });
  assert.equal(fightClock(k, 107000).left, 399);
});
t('the clock never goes below zero', () => assert.equal(fightClock({ endsAt: 1000, pause: null }, 9000).left, 0));
t('the ring runs from the accepted shot to cdUntil', () => {
  assert.deepEqual(cooldownAt(12400, 10000), { frac: 0.52, secs: 3, ready: false });
  assert.deepEqual(cooldownAt(12400, 12400), { frac: 1, secs: 0, ready: true });
});
t('time formats', () => { assert.equal(mmss(600), '10:00'); assert.equal(mmss(59.9), '00:59'); assert.equal(hhmmss(15154), '04:12:34'); });

// ---- The edges ----------------------------------------------------------------
// The mega frame can be read a moment before its own start (the offset is only
// as good as half a round trip), and endsAt already holds the whole pause, so
// the clock must leave the pause out before it starts as well: 401 one second
// before the hold at 400, never endsAt's 407.
t('before the merge starts the clock already leaves the pause out', () => {
  const k = { endsAt: 506000, pause: { at: 100000, ms: 6000 } };
  assert.deepEqual(fightClock(k, 99000), { left: 401, paused: false });
  assert.equal(fightClock(k, 99999.5).left, 400.0005);
  assert.equal(mmss(fightClock(k, 99999.5).left), '06:40');
});
// The server may set cdUntil up to 5.3 s ahead (its 300 ms tolerance) and a new
// pong can move the offset, so the ring and the cap are held to one reload. A
// cdUntil the client cannot read counts as ready: the server refuses an early
// shot and its reply puts the ring right, where a ring stuck shut could not be.
t('the ring stays inside 0..1 and the cap never reads more than the reload', () => {
  assert.deepEqual(cooldownAt(15300, 10000), { frac: 0, secs: 5, ready: false });
  assert.deepEqual(cooldownAt(15000, 10000), { frac: 0, secs: 5, ready: false });
  assert.deepEqual(cooldownAt(10001, 10000), { frac: 0.9998, secs: 1, ready: false });
  assert.deepEqual(cooldownAt(8000, 10000), { frac: 1, secs: 0, ready: true });
  assert.deepEqual(cooldownAt(undefined, 10000), { frac: 1, secs: 0, ready: true });
});
// A round trip below zero cannot happen on a steady clock; if the client's
// clock steps back mid-ping it would read as the best sample of all and hold a
// wrong offset for the next eight pongs, so it is not a sample. A tie goes to
// the newer sample, the fresher reading of a clock that drifts.
t('a round trip below zero is not a sample, and a tie goes to the newer one', () => {
  const c = new ClockSync();
  c.sample(1000, 1500, 900);
  c.sample(NaN, 1500, 1100);
  assert.equal(c.offset(), 0);
  c.sample(1000, 1500, 1100); c.sample(2000, 2600, 2100);
  assert.equal(c.offset(), 550); assert.equal(c.rtt(), 100);
});
t('before any sample the round trip is unknown and now() is the client clock', () => {
  const c = new ClockSync();
  assert.equal(c.rtt(), Infinity); assert.equal(c.now(5000), 5000);
});
t('time formats at the edges', () => {
  assert.equal(mmss(0), '00:00'); assert.equal(mmss(-3), '00:00'); assert.equal(mmss(NaN), '00:00');
  assert.equal(hhmmss(0), '00:00:00'); assert.equal(hhmmss(86399.9), '23:59:59'); assert.equal(hhmmss(-1), '00:00:00');
});

process.exit(failed ? 1 : 0);
