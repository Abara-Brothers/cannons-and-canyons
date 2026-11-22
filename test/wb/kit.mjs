// The World Boss fight suites' test kit (Plan S task S3; spec 12.1).
//
// test/wb_fight.mjs and its sections (test/wb/fight-*.mjs) all report through
// this one suite object, so every section prints the same lines and the run
// fails the same way:
//   - makeSuite(name) registers cases with case(label, fn); run() runs them in
//     order, prints "  ok — <label>" for a case that passed (or "  FAIL —
//     <label>" and what went wrong), then "<name>: P passed, F failed", and
//     exits 1 when any case failed, 0 otherwise.
//   - ok, eq and near are the checks a case makes. A failed check records its
//     message and the case goes on, so one run shows everything that is wrong
//     with a case rather than only the first thing. Each check returns whether
//     it held, so a case can skip the checks that depend on it.
//   - A case that makes no check at all fails. A case that loops over a list
//     that came out empty would otherwise pass while proving nothing.
//   - makeClock(t0) is the virtual clock the fight runs on: the fight code
//     never reads the time itself (it takes `now`), so a suite drives it by
//     hand, and a ten-minute fight runs in milliseconds.
//   - makeArena(opts) is one arena's fight (server/worldboss/fight.js, task
//     S5) on that clock, with the stub boss script and its hit volumes
//     (test/fixtures/wb-script-stub.mjs) and server/worldboss/tuning.json,
//     and every frame the fight sends kept in order, so a case can read what
//     a player or the whole arena was told.
import { readFileSync } from 'node:fs';
import { createFight } from '../../server/worldboss/fight.js';
import * as STUB from '../fixtures/wb-script-stub.mjs';

const SHOW = 8;          // failed checks printed per case; the rest are counted
const CLIP = 300;        // characters of a value printed in a message

// The one value a check is about, printed short. JSON cannot show a Map, a Set,
// a typed array, NaN, an infinity or undefined, and those are exactly the
// values a broken fight produces, so each is spelled out.
function show(v) {
  let s;
  try {
    s = JSON.stringify(v, (k, x) => {
      if (x === undefined) return 'undefined';
      if (typeof x === 'number' && !Number.isFinite(x)) return String(x);
      if (typeof x === 'bigint') return `${x}n`;
      if (x instanceof Map) return { Map: [...x.entries()] };
      if (x instanceof Set) return { Set: [...x.values()] };
      if (ArrayBuffer.isView(x)) return { [x.constructor.name]: Array.from(x) };
      return x;
    });
  } catch (e) { s = String(v); }
  if (s === undefined) s = String(v);
  return s.length > CLIP ? `${s.slice(0, CLIP)}...` : s;
}

// Deep equality for what the fight deals in: numbers (0 and -0 are equal, and
// NaN equals NaN, so a NaN that should not be there still fails against a
// number), strings, arrays, typed arrays, plain objects (the same own keys in
// any order), Maps, Sets and Dates.
function same(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return a.getTime() === b.getTime();
  if (ArrayBuffer.isView(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !same(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;
    return true;
  }
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !same(a[k], b[k])) return false;
  return true;
}

export function makeSuite(name) {
  const cases = [];
  let current = null;      // the case whose checks are being recorded
  let started = false;

  // A check made outside a running case would be lost (or credited to the
  // wrong case), so it is refused loudly instead.
  const record = (held, message) => {
    if (!current) throw new Error(`${name}: a check was made outside a case (${message})`);
    current.checks++;
    if (!held) current.bad.push(message);
    return held;
  };

  const suite = {
    case(label, fn) {
      if (started) throw new Error(`${name}: case "${label}" was added after run() started`);
      if (typeof label !== 'string' || !label) throw new Error(`${name}: a case needs a label`);
      if (typeof fn !== 'function') throw new Error(`${name}: case "${label}" has no function`);
      // Two cases with one label would print two lines nobody can tell apart.
      if (cases.some((c) => c.label === label)) throw new Error(`${name}: two cases are labelled "${label}"`);
      cases.push({ label, fn });
    },
    ok(c, m = 'ok') { return record(!!c, m); },
    eq(a, b, m = 'eq') { return record(same(a, b), `${m}: got ${show(a)}, want ${show(b)}`); },
    near(a, b, tol, m = 'near') {
      const held = Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(tol) && Math.abs(a - b) <= tol;
      return record(held, `${m}: got ${show(a)}, want ${show(b)} +- ${show(tol)}${Number.isFinite(a) && Number.isFinite(b) ? ` (off by ${show(Math.abs(a - b))})` : ''}`);
    },
    async run() {
      if (started) throw new Error(`${name}: run() was called twice`);
      started = true;
      let passed = 0, failed = 0;
      for (const c of cases) {
        current = { checks: 0, bad: [] };
        try { await c.fn(); }
        catch (e) { current.bad.push(`threw: ${(e && e.stack) || e}`); }
        if (!current.checks && !current.bad.length) current.bad.push('the case made no checks');
        const { bad } = current;
        current = null;
        if (bad.length) {
          failed++;
          console.log(`  FAIL — ${c.label}`);
          for (const m of bad.slice(0, SHOW)) console.log(`      ${m}`);
          if (bad.length > SHOW) console.log(`      ... and ${bad.length - SHOW} more`);
        } else {
          passed++;
          console.log(`  ok — ${c.label}`);
        }
      }
      if (!cases.length) { failed++; console.log(`  FAIL — ${name} has no cases`); }
      console.log(`${name}: ${passed} passed, ${failed} failed`);
      process.exit(failed ? 1 : 0);
    },
  };
  return suite;
}

// The fight's virtual clock. It starts at 2026-11-02 00:00 UTC (10:00 in
// Brisbane) unless a suite gives it another start, and only moves forward:
// the fight code assumes time never runs backwards, so a clock that could
// would let a suite test something no real fight can do.
export function makeClock(t0 = 1793577600000) {
  if (!Number.isFinite(t0)) throw new RangeError(`makeClock: t0 must be a finite number of milliseconds, got ${t0}`);
  let t = t0;
  return {
    now() { return t; },
    advance(ms) {
      if (!(Number.isFinite(ms) && ms >= 0)) throw new RangeError(`clock.advance: ms must be a finite number of 0 or more, got ${ms}`);
      t += ms;
      return t;
    },
  };
}

// The tuning every arena of a suite fights with: server/worldboss/tuning.json
// itself, so a solved tuning.json is what the suites test too.
const TUNING = JSON.parse(readFileSync(new URL('../../server/worldboss/tuning.json', import.meta.url), 'utf8'));

// The starting tuning (Plan S task S3: H 900 at level 1, s and d flat, M and D 1, F 0.6), byte for byte
// as tuning.json held it before the solve: test/fixtures/wb-tuning-start.json (ruling C10-N38). A case
// whose expected values were worked out by hand from those numbers checks a mechanism, not the tuning
// that ships, so it fights on this instead, and says so where it does. Every other case, and every arena
// makeArena opens, keeps tuning.json itself (above). A fresh copy each call, so no case can change
// another's.
export function startTuning() {
  return JSON.parse(readFileSync(new URL('../fixtures/wb-tuning-start.json', import.meta.url), 'utf8'));
}

// The rack a player joins with unless a case gives another: the default
// Armoury rack's first three specials (spec 2.5).
export const KIT_RACK = Object.freeze(['mortar', 'cluster', 'napalm']);

// One arena's fight, opened when the clock starts (unless `openAt` says
// otherwise), on the stub boss script.
//   fight    the fight itself, for its state, its seats and its records;
//   clock    the virtual clock (makeClock);
//   frames   every frame the fight sent, in order, as {to, frame}: `to` is the
//            identity a private frame went to, or null for the whole arena;
//   join(id, extra?)   seats an identity now as 'Tank <the id's last two
//            characters>', with KIT_RACK and the olive skin, unless `extra`
//            says otherwise. The name is never the identity itself: a frame
//            must never carry an identity, and a kit default that did would
//            hide a fight that leaked one;
//   fire(id, shot), drive(id, d)   that player's input, now;
//   step(ms) moves the clock on by ms and brings the fight up to it, and
//            answers the new time;
//   to(id)   the frames one identity was sent, in order (null: the arena's).
// The boss holds its attacks (fight.hooks.holdAttacks) unless `attacks` is
// true: the arena's own cases (the seats, the reload, driving, shells) were
// written for a boss that never hurts a tank, and a boss attacking under
// them would test its attacks by accident. Its attacks have cases of their
// own (fight-attacks.mjs).
export function makeArena({ level = 1, idx = 1, seed = 1, test = false, t0, openAt, attacks = false } = {}) {
  const clock = makeClock(t0);
  const frames = [];
  const fight = createFight({
    level, idx, seed, openAt: openAt === undefined ? clock.now() : openAt, tuning: TUNING,
    script: STUB, volumes: STUB.HIT, out: (frame, to) => frames.push({ to, frame }), test,
  });
  if (!attacks) fight.hooks.holdAttacks();
  return {
    fight, clock, frames,
    join(id, extra = {}) { return fight.join({ id, name: `Tank ${String(id).slice(-2)}`, squad: null, rack: KIT_RACK, skin: 'olive', ...extra }, clock.now()); },
    fire(id, shot) { return fight.fire(id, shot, clock.now()); },
    drive(id, d) { return fight.drive(id, d, clock.now()); },
    step(ms) { clock.advance(ms); fight.step(clock.now()); return clock.now(); },
    to(id) { return frames.filter((e) => e.to === id).map((e) => e.frame); },
  };
}
