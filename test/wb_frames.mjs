// THE SCRIPTED FIGHT AND ITS CLOCK SHIFT (Plan C task C24; spec 12.5).
//
// WHY THIS SUITE EXISTS. test/fixtures/wb-frames.mjs fullFight() is the
// whole fight tools/worldboss/stand.mjs --script plays to Safari, to the app
// and to headless Chrome in the simulator run, and rebase() moves its times
// to the moment of the join. Only that manual run uses them, so a change that
// put a shell in the air across the merge, left the boss alive after the
// final blow, or sent a time field unmoved would show only as a puzzling
// picture on a phone. This suite holds what the run relies on: one seed
// gives one fight; nothing flies across the merge; the boss reaches exactly
// 0 at END_AT and not before; every op the fight sends is one rebase knows;
// rebase moves every time field by the shift and nothing else; and its three
// refusals and fullFight's final-blow guard throw. Headless, no browser.
import assert from 'node:assert/strict';
import {
  fullFight, rebase, REBASE_OK, FULL, SERVER0,
  stateFrame, snapFrame, tickFrame, shotFrame, impactFrame, reendFrame, atkFrame, hitFrame, phaseFrame, growFrame, megaFrame,
  volleyFrame, joinFrame, leftFrame, respawnFrame, youFrame, endFrame, endYouFrame,
} from './fixtures/wb-frames.mjs';
import { MERGE_MS, PLAYBACK_HZ } from '../public/wb/wb-const.js';

let failed = 0;
const t = (name, fn) => { try { fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); } };

const F = fullFight({ seed: 1 });
const all = [F.snap, ...F.frames.map((f) => f.m)];
const MERGE_AT = SERVER0 + FULL.MERGE_AT, MERGE_END = MERGE_AT + MERGE_MS, END_AT = SERVER0 + FULL.END_AT;
const shots = F.frames.filter((f) => f.m.op === 'shot');
// A shell's arrival as the fixture schedules its impact: its end point on the
// playback clock (115 points a second) from the moment it was fired.
const arrive = (m) => m.t0 + Math.round((m.ends[0][2] * 1000) / PLAYBACK_HZ);

t('wb_frames fullFight is deterministic per seed', () => {
  assert.deepEqual(fullFight({ seed: 1 }), F, 'seed 1 twice gave two fights');
  assert.deepEqual(fullFight({ seed: 7 }), fullFight({ seed: 7 }), 'seed 7 twice gave two fights');
  assert.notDeepEqual(fullFight({ seed: 2 }).frames, F.frames, 'seeds 1 and 2 gave the same fight');
  for (let i = 1; i < F.frames.length; i++) assert.ok(F.frames[i].at >= F.frames[i - 1].at, 'the frames are not in arrival order at ' + i);
  assert.ok(shots.length > 100, 'a storm of ' + shots.length + ' shots');
});

t('wb_frames no shell is in the air across the merge', () => {
  const before = shots.filter((f) => arrive(f.m) < MERGE_AT), after = shots.filter((f) => f.m.t0 >= MERGE_END);
  assert.ok(before.length > 10 && after.length > 10, `shells before the merge ${before.length}, after it ${after.length}`);
  for (const f of shots) {
    const a = arrive(f.m);
    assert.ok(!(f.m.t0 < MERGE_END && a >= MERGE_AT), `shot ${f.m.id} flies from ${f.m.t0 - SERVER0} to ${a - SERVER0} ms, across the merge (${FULL.MERGE_AT} to ${FULL.MERGE_AT + MERGE_MS})`);
    assert.equal(f.at, f.m.t0, `shot ${f.m.id} is sent at another moment than it is fired`);
  }
  // Each shell's impact comes at its arrival, so none lands in the merge.
  const byId = new Map(shots.map((f) => [f.m.id, f.m]));
  const imps = F.frames.filter((f) => f.m.op === 'impact');
  assert.equal(imps.length, shots.length, 'a shot without its impact');
  for (const f of imps) {
    assert.equal(f.at, arrive(byId.get(f.m.id)), `impact ${f.m.id} is not at its shell's arrival`);
    assert.ok(f.at < MERGE_AT || f.at >= MERGE_END, `impact ${f.m.id} lands ${f.at - SERVER0} ms in, inside the merge`);
  }
  const mega = F.frames.filter((f) => f.m.op === 'mega');
  assert.deepEqual(mega.map((f) => [f.at, f.m.at]), [[MERGE_AT, MERGE_AT]], 'one mega frame at the merge');
});

t('wb_frames the boss is at exactly 0 at END_AT, and not before', () => {
  const imps = F.frames.filter((f) => f.m.op === 'impact');
  const last = imps[imps.length - 1];
  assert.equal(last.at, END_AT, 'the last impact lands ' + (last.at - SERVER0) + ' ms in');
  assert.deepEqual([last.m.hp, last.m.by, last.m.dmg > 0], [0, F.snap.you.h, true], 'the final blow');
  for (const f of imps.slice(0, -1)) assert.ok(f.m.hp > 0, `impact ${f.m.id} at ${f.at - SERVER0} ms leaves ${f.m.hp}`);
  for (const f of F.frames.filter((x) => x.m.op === 'tick')) assert.ok(f.at < END_AT && f.m.hp > 0, `a tick at ${f.at - SERVER0} ms holds ${f.m.hp}`);
  const end = F.frames.filter((f) => f.at >= END_AT).map((f) => [f.at, f.m.op]);
  assert.deepEqual(end, [[END_AT, 'impact'], [END_AT, 'end'], [END_AT, 'endYou']], 'what comes at and after END_AT');
  const e = F.frames.find((f) => f.m.op === 'end').m;
  assert.deepEqual([e.kind, e.at, e.card.bossPct], ['defeat', END_AT, 0]);
});

t('wb_frames every op the scripted fight sends is one rebase knows', () => {
  const ops = [...new Set(all.map((m) => m.op))].sort();
  assert.deepEqual(ops, ['end', 'endYou', 'impact', 'mega', 'shot', 'snap', 'tick']);
  for (const op of ops) assert.ok(REBASE_OK.has(op), op + ' is not in REBASE_OK');
  for (const m of all) assert.equal(rebase(m, 1000).op, m.op);
});

t('wb_frames rebase moves every time field by the shift and nothing else', () => {
  // A time is any number from 10^12 up (SERVER0 is 1.7 x 10^12; no count,
  // coordinate, seed or duration in a frame comes near it): each one must
  // move by exactly the shift, and every other leaf stay as it was.
  const MS = 123457;
  const walk = (a, b, at, seen) => {
    if (typeof a === 'number') {
      if (a >= 1e12) { assert.equal(b, a + MS, at + ' (a time) moved by ' + (b - a)); seen.n++; } else assert.equal(b, a, at + ' changed');
      return;
    }
    if (a === null || typeof a !== 'object') { assert.equal(b, a, at + ' changed'); return; }
    assert.equal(Array.isArray(b), Array.isArray(a), at + ' changed its kind');
    assert.deepEqual(Object.keys(b), Object.keys(a), at + ' gained or lost a field');
    for (const k of Object.keys(a)) walk(a[k], b[k], at + '.' + k, seen);
  };
  // Every frame of the scripted fight, and a frame of each other kind rebase
  // knows with every time field it can hold filled in.
  const snap = snapFrame({ phase: 3, megaAt: SERVER0 - 1000, now: SERVER0 });
  snap.boss.script.size.push({ at: SERVER0 - 500, size: 'M' });
  snap.boss.script.end = { at: SERVER0 + 9000, kind: 'defeat' };
  snap.me.cdUntil = SERVER0 + 2000; snap.me.respawnAt = SERVER0 + 3000;
  const more = [
    stateFrame({ next: SERVER0 + 7200000 }), stateFrame({ live: { lv: 1, boss: 'cratermaw', arena: 'lunar', mega: false, ends: SERVER0 + 480000, players: 19, full: false } }),
    snap, tickFrame({ t: SERVER0 + 200, hp: 5, endsAt: SERVER0 + 600000 }), shotFrame({ t0: SERVER0 + 10 }), impactFrame(), megaFrame(), phaseFrame(), volleyFrame(),
    endFrame({ nextAt: SERVER0 + 86400000 }), endYouFrame(), reendFrame(), hitFrame({ hits: [['AA', 5, 95, 0]] }), leftFrame(), joinFrame(), respawnFrame(), growFrame({ max: 12000, hp: 9000 }),
  ];
  assert.deepEqual([...new Set(more.map((m) => m.op))].sort(), [...REBASE_OK].sort(), 'a frame of every op rebase knows');
  const seen = { n: 0 };
  for (const m of [...all, ...more]) {
    const keep = JSON.stringify(m);
    const r = rebase(m, MS);
    walk(m, r, m.op, seen);
    assert.equal(JSON.stringify(m), keep, 'rebase changed the frame it was given (' + m.op + ')');
  }
  // The full snap above holds 15 times (now; the clock's start, end and
  // pause; the boss's phaseAt and megaAt; the script's openAt, startAt,
  // megaAt, two phases, one size and its end; your reload and respawn), so
  // the walk did meet every kind of time a snap can carry.
  const snapSeen = { n: 0 };
  walk(snap, rebase(snap, MS), 'snap', snapSeen);
  assert.equal(snapSeen.n, 15, 'times found in the full snap');
  console.log(`    rebase: ${seen.n} times moved across ${all.length + more.length} frames`);
});

t('wb_frames rebase refuses an op it does not know', () => {
  for (const m of [youFrame({ cdUntil: SERVER0 + 5000 }), atkFrame(), { type: 'wb', op: 'nope', at: SERVER0 }, { type: 'game', op: 'tick', t: SERVER0 }, null])
    assert.throws(() => rebase(m, 1000), (e) => e instanceof TypeError && /no time fields are known/.test(e.message), 'rebase took ' + JSON.stringify(m));
});

t('wb_frames rebase refuses a shift that is not a number', () => {
  for (const ms of [NaN, Infinity, -Infinity, '1000', undefined, null])
    assert.throws(() => rebase(tickFrame(), ms), (e) => e instanceof RangeError && /ms is a number/.test(e.message), 'rebase took a shift of ' + String(ms));
});

t('wb_frames rebase refuses a snap with attacks, shells, events or crates', () => {
  for (const o of [{ attacks: [{ id: 1, t0: SERVER0 }] }, { shells: [{ id: 1, t0: SERVER0 }] }, { events: [['x', SERVER0]] }, { crates: [{ id: 1, until: SERVER0 }] }])
    assert.throws(() => rebase(snapFrame(o), 1000), (e) => e instanceof TypeError && /attacks, shells, events or crates/.test(e.message), 'rebase moved a snap with ' + Object.keys(o)[0]);
});

t('wb_frames fullFight refuses a final blow that leaves the boss alive', () => {
  assert.throws(() => fullFight({ seed: 1, finalShort: 1 }), /^Error: fullFight: the final blow left the boss 1$/);
  assert.throws(() => fullFight({ seed: 3, finalShort: 250 }), /the final blow left the boss 250/);
});

process.exit(failed ? 1 : 0);
