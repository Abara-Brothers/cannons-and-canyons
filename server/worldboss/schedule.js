// The World Boss's daily schedule (Plan S task S17; spec 5.3, 5.11, 5.13
// and 13.3; owner answers 4, 5, 7, 14, 30 and 57).
//
// Once a day, at a time nobody can guess, a boss spawns. This file decides
// when, and which level, and then keeps to it:
//   - the Brisbane day: which day a moment belongs to, and the 24 hours a
//     day's spawn may fall in;
//   - the day rows: world_boss_events always holds today's row and
//     tomorrow's, each drawn once and kept, whichever process drew it;
//   - the moments a row passes on its way to a fight: the 5-minute alert,
//     the spawn itself, or the outage that came back too late for it;
//   - the deploy freeze (13.3), and a developer's spawn move (5.11).
// It never opens a fight, sends an alert or builds a frame. At each of those
// moments it calls the runtime (S18), which does: onSpawn(row, at),
// onAlert5(row), onMissed(row).
//
// Every read and write goes through persist.js (S16), which answers what the
// database said or throws, and makes every write repeatable: a day row is
// inserted with on conflict (day) do nothing and read back, and the alert
// claim and the spawn move are conditional updates. So two processes (Render
// runs two during a deploy, 5.3) can run this file over the same rows and
// still agree on every spawn, send every alert once and never move a
// published time. Nothing here reads a clock or a random source of its own:
// the time comes in as `now`, and every draw from the `randInt` it is given
// (crypto.randomInt in the server, a stub in a suite).
//
// WHAT THE RUNTIME CAN COUNT ON
//   - tick(now) may be called as often as it likes; once a second is the
//     intent. Ticks never overlap: a tick called while one is running gets
//     that one's promise, and a move waits for it.
//   - Each callback is called at most once for a row and its spawn time in
//     this process, from inside tick, and is NOT waited for: an alert run
//     over every device (up to 90 s, 8.4) or a spawn's own database writes
//     never hold the schedule up. A callback that throws, or whose promise
//     rejects, is handed to report(kind, err), and the schedule goes on. A
//     callback is called with a copy of the row; nothing it does to it
//     reaches this file.
//   - onSpawn is called once, at the spawn, by a process that reads the row
//     still scheduled then; one that reads it already live (the other
//     process opened it) leaves it to the runtime's own lease polling
//     (S18). What onSpawn has to do (setLive, the lease, the event) is the
//     runtime's, retries included. Until the row reads live, the scheduler
//     keeps the freeze on for it.
//   - A request that fails makes tick reject, after every other step of that
//     tick has been tried; the next tick tries again. Nothing is counted as
//     done (an alert sent, a row missed) until the database has said so.
//
// createScheduler({ persist, now, randInt, onSpawn, onAlert5, onMissed,
// report }) -> { tick, next, freeze, move }, each described where it is
// written. The pure functions brisbaneDay, dayBounds, drawLevel and
// drawSpawn are exported for the runtime, the developer backend and the
// suites.

// 5.3: a day is a calendar day in Australia/Brisbane, UTC+10, which keeps no
// daylight saving, so the offset is a constant and never a time zone lookup
// (wb_schedule pins it against the time zone database).
export const BRISBANE_OFFSET_MS = 36000000;

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY_MS = 24 * HOUR;

// The spec's values (5.3, 5.11, 13.3), each where its rule is written below.
const GAP_MS = 8 * HOUR;
const FIRST_LEAD_MS = 30 * MINUTE;
const FIRST_CUT_MS = 45 * MINUTE;
const OUTAGE_MS = 10 * MINUTE;
const GATHER_MS = 60 * SECOND;
const ALERT_LEAD_MS = 300 * SECOND;
const ALERT_MIN_LEFT_MS = 60 * SECOND;
const FREEZE_LEAD_MS = 30 * MINUTE;
const MOVE_LEAD_MS = 6 * MINUTE;
// PROPOSAL (plan S): how late a running process may act on a spawn and
// still open it at the published moment. A tick comes once a second and a
// request gives up after sbRest's 8 s, so one failed read and the next good
// one fit inside 15 s. Later than that the process could not act at the
// spawn (its database was down, or the module was off), which is an outage
// like any other: opening the fight at spawn_at then would cut its clock.
const ON_TIME_MS = 15 * SECOND;
// PROPOSAL (plan S): how often the rows are read again when nothing else
// has read them. The runtime moves an event to live, finishing and ended
// (S18), and a developer's move may come through the other process; each
// reaches next() and freeze() within this. A spawn, an alert and a missed
// mark each read their row afresh first, so none of them waits on it.
const REREAD_MS = 30 * SECOND;
// The days kept in hand, from two days back to tomorrow. A boss that spawns
// just before midnight is still fighting, or still having its results
// written (finishing, up to the 24 hours the pending results are kept,
// 5.10), on the next day or the one after, and the freeze holds for it all
// that time; so "yesterday" alone would drop it.
const BACK_DAYS = 2;

const noop = () => {};
const DAY_RE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

// A day's midnight UTC (the date's own 00:00 UTC, not Brisbane's), or a
// RangeError for anything that is not a real day written YYYY-MM-DD.
function utcMidnight(day, what) {
  const m = typeof day === 'string' ? DAY_RE.exec(day) : null;
  const t = m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN;
  if (!m || !Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== day) {
    throw new RangeError(`world boss schedule: ${what} is a day, YYYY-MM-DD, not ${String(day)}`);
  }
  return t;
}
const addDays = (day, n) => new Date(utcMidnight(day, 'a day') + n * DAY_MS).toISOString().slice(0, 10);

// brisbaneDay(ms): the Brisbane day a moment belongs to, 'YYYY-MM-DD'.
export function brisbaneDay(ms) {
  if (!Number.isFinite(ms)) throw new RangeError(`world boss schedule: brisbaneDay takes a time in milliseconds, not ${String(ms)}`);
  return new Date(ms + BRISBANE_OFFSET_MS).toISOString().slice(0, 10);
}

// dayBounds(day): the day's 24 hours, start included and end not, in ms.
// 5.3: day D runs from (D-1) 14:00 UTC to D 14:00 UTC. Its end is the next
// day's start, and a moment there belongs to the next day.
export function dayBounds(day) {
  const start = utcMidnight(day, 'dayBounds\' day') - BRISBANE_OFFSET_MS;
  return { start, end: start + DAY_MS };
}

// drawLevel(r): the level for a draw r of 0-99 (crypto.randomInt(100)).
// Answer 14: the level is drawn at random, weighted L1 30%, L2 25%, L3 20%,
// L4 15%, L5 10%, so the bands are 0-29, 30-54, 55-74, 75-89 and 90-99. It
// stays secret until the spawn (answer 7): see next().
export function drawLevel(r) {
  if (!(Number.isInteger(r) && r >= 0 && r <= 99)) throw new RangeError(`world boss schedule: drawLevel takes a whole number 0-99, not ${String(r)}`);
  if (r < 30) return 1;
  if (r < 55) return 2;
  if (r < 75) return 3;
  if (r < 90) return 4;
  return 5;
}

// drawSpawn({ day, prevSpawnAt, now, first, randInt }): a day's spawn,
// uniform to the second over
//   [max(day start, prevSpawnAt + 8 h, first ? now + 30 min : day start), day end)
// or null when the day gets no spawn now.
//   - Answer 4: once a day at a random time; answer 5: any time of the 24
//     hours. So the whole Brisbane day is open, and every whole second in
//     it is equally likely: randInt(n) picks one of the n whole seconds.
//   - Spawns are at least 8 hours apart (5.3), from the day before's spawn,
//     so a boss at 23:55 is not followed by another at 00:10.
//   - Answer 57: the first boss lands after the deploy, never during it. A
//     first spawn is at least 30 minutes after now, and with under 45
//     minutes of its day left the day gets none (null): only tomorrow's row
//     is made. (Which draws the scheduler counts as first is written at
//     drawRow below.)
// The range starts at its first whole second, so every bound holds after
// the rounding. A randInt answering outside [0, n) throws rather than write
// a time nobody drew.
export function drawSpawn({ day, prevSpawnAt = null, now, first = false, randInt } = {}) {
  const { start, end } = dayBounds(day);
  if (!Number.isFinite(now)) throw new RangeError(`world boss schedule: drawSpawn's now is a time in milliseconds, not ${String(now)}`);
  if (prevSpawnAt != null && !Number.isFinite(prevSpawnAt)) throw new RangeError(`world boss schedule: prevSpawnAt is a time in milliseconds or null, not ${String(prevSpawnAt)}`);
  if (typeof randInt !== 'function') throw new TypeError('world boss schedule: randInt(n) answers a whole number in [0, n) (crypto.randomInt)');
  if (first && end - now < FIRST_CUT_MS) return null;
  let lo = start;
  if (prevSpawnAt != null) lo = Math.max(lo, prevSpawnAt + GAP_MS);
  if (first) lo = Math.max(lo, now + FIRST_LEAD_MS);
  const loS = Math.ceil(lo / SECOND);
  const n = end / SECOND - loS;
  if (!(n > 0)) return null;
  const k = randInt(n);
  if (!(Number.isInteger(k) && k >= 0 && k < n)) throw new RangeError(`world boss schedule: randInt(${n}) answered ${String(k)}, not a whole number in [0, ${n})`);
  return (loS + k) * SECOND;
}

// A row as the scheduler keeps it: every column but the two jsonb ones. A
// live row's snapshot (up to 64 KB) and pending results are the runtime's
// (S18 reads them itself); the schedule needs only the state and the times.
function slim(row) {
  const out = { ...row };
  delete out.snapshot;
  delete out.pending;
  return out;
}

export function createScheduler({ persist, now, randInt, onSpawn, onAlert5 = noop, onMissed = noop, report = noop } = {}) {
  for (const k of ['events', 'ensureDays', 'claim', 'moveSpawn', 'setState']) {
    if (!persist || typeof persist[k] !== 'function') throw new TypeError(`createScheduler: persist is persist.js's (createPersist), with ${k}()`);
  }
  if (typeof now !== 'function') throw new TypeError('createScheduler: now() is the time in milliseconds');
  if (typeof randInt !== 'function') throw new TypeError('createScheduler: randInt(n) is crypto.randomInt');
  if (typeof onSpawn !== 'function') throw new TypeError('createScheduler: onSpawn(row, at) opens the day\'s event');
  if (typeof onAlert5 !== 'function' || typeof onMissed !== 'function') throw new TypeError('createScheduler: onAlert5(row) and onMissed(row) are functions');
  if (typeof report !== 'function') throw new TypeError('createScheduler: report(kind, err) is where a callback\'s failure goes');
  // The moment this process came up. A spawn it was not up for is an
  // outage (5.3), however soon after the spawn it came back.
  const bootAt = now();
  if (!Number.isFinite(bootAt)) throw new RangeError('createScheduler: now() answered no time');

  const rows = new Map();      // day -> row (slim), the days kept in hand
  // id -> what this process has done about the row at one spawn time:
  // { s: spawn_at, alerted, target /* the moment it will spawn */, done: null | 'spawned' | 'missed' }.
  // A spawn moved to another time is a new plan: its alert and its spawn
  // are both still to come.
  const plans = new Map();
  let ensuredDay = null;       // the Brisbane day whose rows were last made
  let readAt = -Infinity;      // when the days in hand were last read

  const windowOf = (day) => {
    const out = [];
    for (let i = -BACK_DAYS; i <= 1; i++) out.push(addDays(day, i));
    return out;
  };
  function load(list, t) {
    rows.clear();
    for (const r of list) rows.set(r.day, slim(r));
    readAt = t;
    const ids = new Set([...rows.values()].map((r) => r.id));
    for (const id of plans.keys()) if (!ids.has(id)) plans.delete(id);
  }
  // One day's row read afresh and kept; the kept object (or null).
  async function refreshDay(day) {
    const [f] = await persist.events([day]);
    if (!f) { rows.delete(day); return null; }
    const r = slim(f);
    rows.set(day, r);
    return r;
  }
  // The row read afresh, if it still stands as `row` read it: the same row,
  // still scheduled, at the same spawn time. Anything else (made live or
  // missed by the other process, moved by a developer) is kept and left to
  // the next tick, which meets it as it now is.
  async function confirm(row) {
    const f = await refreshDay(row.day);
    return f && f.id === row.id && f.state === 'scheduled' && f.spawn_at === row.spawn_at ? f : null;
  }
  function planOf(row) {
    let p = plans.get(row.id);
    if (!p || p.s !== row.spawn_at) {
      p = { s: row.spawn_at, alerted: false, target: null, done: null };
      plans.set(row.id, p);
    }
    return p;
  }
  function fire(kind, fn, ...args) {
    const say = (e) => {
      try { report(kind, e instanceof Error ? e : new Error(String(e))); } catch { /* a reporter that throws must not stop the schedule */ }
    };
    let r;
    try { r = fn(...args); } catch (e) { say(e); return; }
    if (r && typeof r.then === 'function') r.then(noop, say);
  }

  // A new day row, for persist.ensureDays: {spawn_at, level}, or null for a
  // day that gets no row now.
  // WHICH DRAWS COUNT AS FIRST. 5.3 writes the first-ever rule for the
  // tables just made (answer 57: the first boss after the deploy, never
  // during it). The scheduler applies it to every row drawn late: one whose
  // day has begun, or begins within the 30 minutes. That is the tables just
  // made, and also a restart on such a first day after it chose no row
  // (under 45 minutes left), a server that was down for a whole day, or a
  // boot within half an hour of midnight with tomorrow's row missing. In
  // each, nobody has been shown the time, so there is no published time to
  // keep; drawn over the whole day instead, the spawn would land in the past
  // (to be missed at once, or opened 60 s after the boot) or in the next
  // half hour, during the deploy. On a normal day this changes nothing: the
  // only row drawn is tomorrow's, at today's rollover, a whole day ahead.
  function drawRow(day, prev, t) {
    const first = dayBounds(day).start < t + FIRST_LEAD_MS;
    const spawn = drawSpawn({ day, prevSpawnAt: prev ? prev.spawn_at : null, now: t, first, randInt });
    if (spawn === null) return null;
    return { spawn_at: spawn, level: drawLevel(randInt(100)) };
  }

  // One scheduled row's moments: the 5-minute alert, then the spawn, or the
  // outage that missed it.
  async function rowStep(row, t) {
    const p = planOf(row);
    if (p.done) return;
    const s = row.spawn_at;

    // The 5-minute alert (5.3), at spawn_at - 300 s. It is claimed by a
    // conditional update on alert_sent_at (persist.claim): of two processes
    // only one gets the row back, and a day has one row, so it goes out at
    // most once a day. A process that comes up inside the window (or finds
    // its database again there) still sends it while at least 60 s remain;
    // with less it skips it, unclaimed, since an alert to get ready for a
    // boss already arriving helps nobody.
    if (!p.alerted) {
      if (row.alert_sent_at != null) p.alerted = true;
      else if (t >= s - ALERT_LEAD_MS) {
        if (s - t < ALERT_MIN_LEFT_MS) p.alerted = true;
        else {
          // Read afresh first: a developer's move on the other process may
          // not have reached this one yet, and the alert must name the time
          // that stands.
          const f = await confirm(row);
          if (!f) return;
          if (f.alert_sent_at == null && await persist.claim(f.id, 'alert_sent_at')) {
            f.alert_sent_at = t;
            fire('worldBossAlert5', onAlert5, { ...f });
          }
          p.alerted = true;
        }
      }
    }

    // The spawn. A process that was up at spawn_at opens the fight at
    // spawn_at itself: published times never move, and a restart near a
    // spawn does not delay it (5.3; answer 30 keeps deploys out of that
    // window instead). One that was not up for it, or could not act then
    // (see ON_TIME_MS), was in an outage: back within 10 minutes of
    // spawn_at, the fight opens 60 s after it came back, with its full
    // 10:00, so the players cut off by the restart have a minute to come
    // back; later than that, the row becomes missed (streaks are not
    // affected, R19). The row itself keeps its spawn_at either way.
    const target = p.target !== null ? p.target : (bootAt <= s ? s : null);
    if (t < (target !== null ? target : s)) return;
    const f = await confirm(row);
    if (!f) return;
    if (target !== null && t - target <= ON_TIME_MS) {
      p.done = 'spawned';
      fire('worldBossSpawn', onSpawn, { ...f }, target);
      return;
    }
    if (t - s <= OUTAGE_MS) {
      p.target = t + GATHER_MS;
      return;
    }
    // Missed: only from scheduled (persist's own rule), so an event the
    // other process has made live in the meantime is never marked missed.
    if (await persist.setState(f.id, 'missed')) {
      f.state = 'missed';
      p.done = 'missed';
      fire('worldBossMissed', onMissed, { ...f });
    } else {
      await refreshDay(f.day);
    }
  }

  async function step(t) {
    if (!Number.isFinite(t)) throw new RangeError(`world boss schedule: tick takes a time in milliseconds, not ${String(t)}`);
    const today = brisbaneDay(t);
    let failed = null;
    const keep = (e) => { if (!failed) failed = e; };
    // The rollover (5.3): world_boss_events always holds today's and
    // tomorrow's rows, made at boot and at every Brisbane midnight. Each is
    // drawn here and inserted with on conflict (day) do nothing, then READ
    // BACK, so when two processes race to make a day both go on with the
    // row that won. A row that is there is never drawn again: a restart
    // never moves a published spawn.
    try {
      if (ensuredDay !== today) {
        await persist.ensureDays([today, addDays(today, 1)], (day, prev) => drawRow(day, prev, t));
        load(await persist.events(windowOf(today)), t);
        ensuredDay = today;
      } else if (t - readAt >= REREAD_MS) {
        load(await persist.events(windowOf(today)), t);
      }
    } catch (e) { keep(e); }
    // Every scheduled row in hand, the oldest spawn first: a row two days
    // old that nobody was up for is marked missed here too.
    const due = [...rows.values()].filter((r) => r.state === 'scheduled').sort((a, b) => a.spawn_at - b.spawn_at);
    for (const r of due) {
      const row = rows.get(r.day);
      if (!row || row.id !== r.id || row.state !== 'scheduled') continue;
      try { await rowStep(row, t); } catch (e) { keep(e); }
    }
    if (failed) throw failed;
  }

  // tick and move take turns: one at a time, in the order called.
  let chain = Promise.resolve();
  const locked = (fn) => {
    const p = chain.then(fn);
    chain = p.then(noop, noop);
    return p;
  };
  let ticking = null;

  // tick(now): the rollover, the alert claim, the spawn and the outage, for
  // the time given. Resolves when they are done; rejects with the first
  // request that failed, after trying the rest.
  function tick(t) {
    if (ticking) return ticking;
    const p = locked(() => step(t));
    ticking = p;
    const clear = () => { if (ticking === p) ticking = null; };
    p.then(clear, clear);
    return p;
  }

  // next(): the next spawn, the earliest row still scheduled that this
  // process has not spawned or marked missed, or null (none in hand). It is
  // what the runtime's state frame (next) and /health (nextSpawnAt) are
  // built from. The row carries its level, which the runtime needs at the
  // spawn and a developer's status shows (5.11); answer 7 keeps it from
  // everyone else: before the spawn a player's state frame takes only the
  // time from this row, and /health only the time and the freeze (house
  // rule 28; wb_schedule checks the frame built from it).
  function next() {
    let best = null;
    for (const row of rows.values()) {
      if (row.state !== 'scheduled') continue;
      const p = plans.get(row.id);
      if (p && p.s === row.spawn_at && p.done) continue;
      if (!best || row.spawn_at < best.spawn_at) best = row;
    }
    return best ? { ...best } : null;
  }

  // freeze(now): whether deploys are frozen (13.3; answer 30: no deploys
  // from 30 minutes before a spawn until the fight ends). True from
  // spawn_at - 30 min until the event is ended: through live, and through
  // finishing while its results are written. A missed or cancelled event
  // holds nothing. /health reports it, and the pre-push hook refuses a push
  // while it is true (Plan R's R10).
  function freeze(t) {
    if (!Number.isFinite(t)) throw new RangeError(`world boss schedule: freeze takes a time in milliseconds, not ${String(t)}`);
    for (const row of rows.values()) {
      if (row.state === 'live' || row.state === 'finishing') return true;
      if (row.state === 'scheduled' && t >= row.spawn_at - FREEZE_LEAD_MS) return true;
    }
    return false;
  }

  // move(at, now): a developer moves the next spawn (5.11), to a time in
  // [now + 6 min, end of that day]. 'ok' once stored; 'alert_sent' when its
  // 5-minute alert has gone out (players were told a time, and no player
  // ever gets a false alert or a second one that day, so persist.moveSpawn
  // refuses it in the database too); 'range' otherwise. Six minutes, so the
  // moved spawn's own alert, 300 s before it, is still ahead. The end of the
  // day is the next day's first moment and belongs to it. A row is its
  // day's spawn, so it may not move before its day begins either (after
  // today's spawn, the next spawn is tomorrow's): that would give a day two
  // bosses and two alerts. The level stays, and the 8-hour gap is not
  // enforced here (the developer backend warns of it, S22). The rows are
  // read afresh first, so a refusal is the database's answer, not this
  // process's older view.
  function move(at, t) {
    return locked(async () => {
      if (!Number.isFinite(t)) throw new RangeError(`world boss schedule: move's now is a time in milliseconds, not ${String(t)}`);
      load(await persist.events(windowOf(brisbaneDay(t))), t);
      const row = next();
      if (!row) return 'range';
      if (row.alert_sent_at != null) return 'alert_sent';
      const { start, end } = dayBounds(row.day);
      if (!Number.isFinite(at) || at < t + MOVE_LEAD_MS || at < start || at >= end) return 'range';
      if (await persist.moveSpawn(row.id, at)) {
        const kept = rows.get(row.day);
        if (kept && kept.id === row.id) {
          kept.spawn_at = at;
          kept.moved_at = t;
        }
        return 'ok';
      }
      const f = await refreshDay(row.day);
      return f && f.alert_sent_at != null ? 'alert_sent' : 'range';
    });
  }

  return Object.freeze({ tick, next, freeze, move });
}
