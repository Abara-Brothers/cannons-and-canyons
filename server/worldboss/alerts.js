// The World Boss's phone alerts (Plan S task S21; spec 8.4 and 8.5; owner
// answers 8, 17, 18, 37, 55 and 60; ADR-002).
//
// Three alerts, each only to the devices whose push_subscriptions row has
// World Boss alerts on (wb_alerts, the build 10 migration):
//   - the 5-minute alert before each day's spawn (sendFive). It never says
//     which boss is coming: the level, the boss and the arena are the
//     surprise until the spawn (answer 7), so its words are one fixed text
//     and nothing of the row it is sent for ever reaches them;
//   - the mega alert, the first time a day's boss fuses into its mega form
//     (sendMega), to everyone not already in that event's fight;
//   - a developer's test alert, either text, to their own devices only
//     (sendTest, the Developer menu's Send test alert, S22).
// WHEN is the runtime's (index.js): the schedule's onAlert5 comes after its
// claim on alert_sent_at, and the event's first merge is claimed on
// mega_alert_sent_at before sendMega (persist.claim). A day has one row and a
// claim is won once, so of two processes during a deploy only one sends, and
// a device gets at most one of each a day. This file only sends.
//
// HOW A RUN GOES (8.4)
//   1. The rows are read by id, 500 a page, until a short page, and the
//      event loop is given a turn between pages (yieldNow), so a large table
//      never holds up the fights for long. Every page is read before the
//      first send: an account's devices can be on any page, and only the
//      whole list says which ten of them it was seen on last.
//   2. At most ten devices an account, the ones seen last first, as the turn
//      nudge picks them. An account in the fight (mega) is left out whole.
//   3. Sixteen sends in flight at most, across every run at once, through
//      server.js's sendToDevice: one promise a device, answering ok, dead or
//      error. Quiet at night is decided as each device's turn comes, by the
//      local hour at that moment (8.5), and each send expires when the alert
//      stops being true (at the spawn; with the merged arena's clock).
//   4. At 90 s no new send starts; the sends in flight finish, and every
//      device not reached is counted unsent. A skipped alert is never sent
//      later (8.5): its moment has passed.
//   5. A dead device's row is deleted by its endpoint, as the turn nudge
//      deletes one; an error keeps it (the next alert tries again).
//
// Every run answers Stats = { sent, quiet, fighting, dead, unsent }, counted
// in devices: sent (answered ok), quiet (in its Quiet at night hours),
// fighting (its account is in the event's fight), dead (gone for good, its
// row deleted) and unsent (read, and should have been sent, and was not: the
// 90 s ran out before its turn, or the transport answered an error).
// PROPOSAL (plan S): an account's devices past its ten are not counted at
// all, as the turn nudge never counts them; they were never to be sent. Nor
// are the devices on a page that could not be read (nothing is known of
// them); that failure is reported instead, as is a stop at 90 s.
//
// createAlerts({ rest, sendToDevice, now, report, yieldNow }) -> {
//   sendFive(event), sendMega(event, megaName, fighting, ttlS),
//   sendTest(userId, kind, megaName?), queued() }, each described where it
// is written. rest is sbRest (never throws, R5) or a suite's fake-rest;
// sendToDevice is server.js's (S20); now() the time in ms; report(kind, err)
// reportServerError; yieldNow() a promise that gives the event loop a turn
// (setImmediate unless a suite gives its own). The local hour (localHour)
// and the quiet test (quietNow) are exported for the suites.

import { BOSSES } from '../../public/wb/wb-const.js';

// The spec's values (8.4, 8.5), each where its rule is written above.
const PAGE = 500;
const POOL = 16;
const RUN_MS = 90 * 1000;
const PER_ACCOUNT = 10;
const FIVE_TTL_MAX = 300;
const MEGA_TTL_MAX = 600;
const TEST_TTL = 300;
const QUIET_FROM = 22;          // 22:00 ...
const QUIET_UNTIL = 8;          // ... to 07:59, the device's own time
const HOME_TZ = 'Australia/Brisbane';
// PROPOSAL (plan S): a page that cannot be read is asked for again, three
// times in all, while the 90 s last. The alert has been claimed by then, so
// one failed request would otherwise cost every device after it the alert;
// a request gives up after sbRest's own 8 s.
const READ_TRIES = 3;
// PROPOSAL (plan S): the mega form named by a developer's mega test alert
// when the Developer menu names none: the first level's.
const TEST_MEGA = BOSSES.cratermaw.mega;
// The time zone formatters kept: one a zone. Stored zones are checked by
// Intl before they are written (push-prefs.js pushTz), so a few hundred at
// most; the cap only keeps a table of nonsense from growing without end.
const FORMATS_MAX = 512;

const PUSH = '/push_subscriptions';
const COLS = 'id,user_id,endpoint,sub,platform,tz,quiet,last_seen_at';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The words of each alert (8.4, approved copy, screens section D). The mega
// alert names the form the boss fused into: wb-const's BOSSES[boss].mega.
export const COPY = Object.freeze({
  five: Object.freeze({ title: 'World Boss in 5 minutes', body: 'Tap to get ready. The level stays secret until it spawns.', url: '/?wb=1', tag: 'cc-wb' }),
  mega: (megaName) => ({ title: 'MEGA World Boss!', body: `It fused into the ${megaName}. Join before it escapes.`, url: '/?wb=1', tag: 'cc-wb-mega' }),
  testTag: 'cc-wb-test',
});

// ---- Quiet at night (8.5) ------------------------------------------------------------
// The local hour comes from the time zone database (Intl), for the device's
// own zone at the moment asked, so daylight saving and every zone on either
// side of Brisbane are right without a table of offsets here. A zone that is
// missing, not a string, or that Intl does not know reads as Brisbane's (8.5).
const formats = new Map();
function formatFor(tz) {
  const zone = typeof tz === 'string' && tz ? tz : HOME_TZ;
  let f = formats.get(zone);
  if (f) return f;
  try {
    f = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
  } catch {
    // An unknown zone is Brisbane. Brisbane itself always builds: Node's
    // time zone data holds it.
    if (zone === HOME_TZ) throw new RangeError('world boss alerts: this Node has no Australia/Brisbane time zone');
    f = formatFor(HOME_TZ);
  }
  if (formats.size >= FORMATS_MAX) formats.clear();
  formats.set(zone, f);
  return f;
}

// localHour(tz, ms): the hour, 0-23, on a clock in that zone at that moment.
export function localHour(tz, ms) {
  if (!Number.isFinite(ms)) throw new RangeError(`world boss alerts: localHour takes a time in milliseconds, not ${String(ms)}`);
  const part = formatFor(tz).formatToParts(ms).find((p) => p.type === 'hour');
  return Number(part.value) % 24;
}

// quietNow(row, ms): whether this device is in its Quiet at night hours now.
// Quiet at night is on unless the row says false (every new subscription
// starts on, 8.5), and its hours are 22:00 to 07:59 local time.
export function quietNow(row, ms) {
  if (row && row.quiet === false) return false;
  const h = localHour(row ? row.tz : null, ms);
  return h >= QUIET_FROM || h < QUIET_UNTIL;
}

// An expiry in whole seconds: what is left of `ms`, at least 1 and at most
// `max` (8.4). At least 1 so a send made at the very last moment is still a
// send that expires, not one a push service keeps for weeks (a ttl of 0 or
// none is web push's 4-week default).
const ttlOf = (ms, max) => Math.max(1, Math.min(max, Math.floor(ms / 1000)));
const seenAt = (row) => {
  const t = typeof row.last_seen_at === 'string' ? Date.parse(row.last_seen_at) : NaN;
  return Number.isFinite(t) ? t : -Infinity;
};
// An account's devices, the ones seen last first (the newer row first when
// two were seen at one moment), cut to ten.
function newestTen(list) {
  list.sort((a, b) => seenAt(b) - seenAt(a) || (Number(b.id) || 0) - (Number(a.id) || 0));
  if (list.length > PER_ACCOUNT) list.length = PER_ACCOUNT;
  return list;
}

export function createAlerts({ rest, sendToDevice, now, report, yieldNow } = {}) {
  if (typeof rest !== 'function') throw new TypeError('createAlerts: rest is sbRest, a function');
  if (typeof sendToDevice !== 'function') throw new TypeError('createAlerts: sendToDevice is a function');
  if (typeof now !== 'function') throw new TypeError('createAlerts: now is a function');
  const tell = (kind, err) => {
    try { if (typeof report === 'function') report(kind, err); } catch { /* a reporter that throws must not stop an alert */ }
  };
  const pause = typeof yieldNow === 'function' ? yieldNow : () => new Promise((r) => setImmediate(r));

  // ---- Sixteen in flight, across every run --------------------------------------
  // A developer's test can come while the 5-minute alert is going out; the
  // two share the sixteen, so the push services never see more at once. A
  // slot freed is handed straight to the send waiting longest.
  let inFlight = 0;
  const waiting = [];
  const slot = () => {
    if (inFlight < POOL) { inFlight++; return Promise.resolve(); }
    return new Promise((r) => waiting.push(r));
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else inFlight--;
  };
  // The runs going now, each {devices, next}: queued() is /health's
  // pushesQueued (5.13), the devices picked and not yet reached.
  const running = new Set();

  // ---- Reading ------------------------------------------------------------------
  // One page, asked for again on a failure (READ_TRIES) while the run lasts.
  // The rows, or null when it could not be read (reported).
  async function readPage(path, until, what) {
    let r = null;
    for (let n = 1; n <= READ_TRIES; n++) {
      try { r = await rest('GET', path); } catch { r = null; }
      if (r && r.ok && Array.isArray(r.data)) return r.data;
      if (now() >= until) break;
    }
    tell('worldBossAlerts', new Error(`the ${what} alert could not read its devices (${r ? `status ${r.status}${r.code ? ` ${r.code}` : ''}` : 'no answer'}); the devices not yet read get no alert`));
    return null;
  }
  // Every device with World Boss alerts on, page by page (8.4), into
  // accounts (user id -> its rows). An account's list is cut to its ten
  // newest whenever it reaches twice that, so a table with one account of a
  // thousand devices costs no more than ten of them. Answers whether a page
  // could not be read.
  async function readAll(accounts, until, what) {
    let last = 0;
    for (;;) {
      if (now() >= until) return true;
      const page = await readPage(`${PUSH}?wb_alerts=is.true&id=gt.${last}&order=id.asc&limit=${PAGE}&select=${COLS}`, until, what);
      if (!page) return true;
      for (const row of page) take(accounts, row);
      if (page.length < PAGE) return false;
      const id = page[page.length - 1] && page[page.length - 1].id;
      // The next page starts after this one's last id. An id that does not
      // move on would read the same page for ever.
      if (!(Number.isSafeInteger(id) && id > last)) {
        tell('worldBossAlerts', new Error(`the ${what} alert read a page whose last id does not follow the one before it; it stopped reading there`));
        return true;
      }
      last = id;
      await pause();
    }
  }
  function take(accounts, row) {
    if (!row || typeof row !== 'object' || typeof row.endpoint !== 'string' || !row.endpoint) return;
    if (typeof row.user_id !== 'string' || !UUID.test(row.user_id)) return;
    const user = row.user_id.toLowerCase();
    let list = accounts.get(user);
    if (!list) { list = []; accounts.set(user, list); }
    list.push(row);
    if (list.length >= 2 * PER_ACCOUNT) newestTen(list);
  }

  // ---- Sending ------------------------------------------------------------------
  // One run over the accounts read: the accounts in the fight left out, each
  // other's ten newest devices sent, sixteen at a time, until the list or the
  // 90 s runs out. job = {what, payload, ttl(t), quiet (whether Quiet at
  // night applies), fighting (a Set of account ids, or null)}.
  async function deliver(job, accounts, stats, until) {
    const devices = [];
    for (const [user, list] of accounts) {
      newestTen(list);
      if (job.fighting && job.fighting.has(user)) { stats.fighting += list.length; continue; }
      for (const row of list) devices.push(row);
    }
    accounts.clear();
    const run = { devices, next: 0 };
    running.add(run);
    const drops = [];
    // The event loop is given a turn every 500 devices taken, as it is
    // between pages: a long run of devices in their quiet hours is skipped
    // without a send to wait on.
    const worker = async () => {
      for (;;) {
        if (run.next >= devices.length || now() >= until) return;
        const row = devices[run.next++];
        if (run.next % PAGE === 0) await pause();
        if (job.quiet && quietNow(row, now())) { stats.quiet++; continue; }
        await slot();
        let answer = null;
        try {
          // A send waiting for a slot may get one after the 90 s.
          if (now() < until) {
            answer = await sendToDevice(
              { endpoint: row.endpoint, sub: row.sub, platform: row.platform || 'web' },
              { ...job.payload },
              { ttl: job.ttl(now()), tag: job.payload.tag },
            );
          }
        } catch {
          answer = 'error';
        } finally {
          release();
        }
        if (answer === null) { stats.unsent++; return; }
        if (answer === 'ok') stats.sent++;
        else if (answer === 'dead') { stats.dead++; drops.push(drop(row.endpoint)); }
        else stats.unsent++;
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(POOL, devices.length) }, worker));
    } finally {
      running.delete(run);
    }
    const left = devices.length - run.next;
    stats.unsent += left;
    await Promise.all(drops);
    return left;
  }
  // A dead device's row, deleted by its endpoint, as the turn nudge deletes
  // one (server.js pushToUser). A delete that fails is left: the next alert
  // to the device finds it dead again.
  async function drop(endpoint) {
    try { await rest('DELETE', `${PUSH}?endpoint=eq.${encodeURIComponent(endpoint)}`); } catch { /* sbRest never throws; a stand-in might */ }
  }

  // A whole run: read, then send, then the stop at 90 s told.
  async function bulk(job) {
    const start = now();
    const until = start + RUN_MS;
    const stats = { sent: 0, quiet: 0, fighting: 0, dead: 0, unsent: 0 };
    const accounts = new Map();
    await job.read(accounts, until);
    const left = await deliver(job, accounts, stats, until);
    if (left > 0) tell('worldBossAlerts', new Error(`the ${job.what} alert stopped at 90 s with ${left} devices not reached`));
    return stats;
  }

  return Object.freeze({
    // sendFive(event): the 5-minute alert, to every device with World Boss
    // alerts on but in its quiet hours. event is the row the schedule
    // claimed (its spawn_at in ms); nothing of it but that moment is used.
    // Each send expires at the spawn: the seconds left, at most 300.
    sendFive(event) {
      const spawnAt = event && event.spawn_at;
      if (!Number.isFinite(spawnAt)) return Promise.reject(new TypeError('world boss alerts: sendFive takes the event row, its spawn_at a time in ms'));
      return bulk({
        what: '5-minute', payload: COPY.five, quiet: true, fighting: null,
        ttl: (t) => ttlOf(spawnAt - t, FIVE_TTL_MAX),
        read: (accounts, until) => readAll(accounts, until, '5-minute'),
      });
    },

    // sendMega(event, megaName, fighting, ttlS): the mega alert, to every
    // device with World Boss alerts on but in its quiet hours, except every
    // device of an account in `fighting` (the account ids in the event's
    // fight, in any case). ttlS is the merged arena's clock left in seconds;
    // each send expires when that clock would run out, at most 600 s on.
    sendMega(event, megaName, fighting, ttlS) {
      if (typeof megaName !== 'string' || !megaName) return Promise.reject(new TypeError('world boss alerts: sendMega names the mega form'));
      if (!Number.isFinite(ttlS)) return Promise.reject(new TypeError('world boss alerts: sendMega takes the clock left in seconds'));
      const skip = new Set();
      for (const id of fighting || []) if (typeof id === 'string') skip.add(id.toLowerCase());
      const ends = now() + Math.min(MEGA_TTL_MAX, Math.max(0, ttlS)) * 1000;
      return bulk({
        what: 'mega', payload: COPY.mega(megaName), quiet: true, fighting: skip,
        ttl: (t) => ttlOf(ends - t, MEGA_TTL_MAX),
        read: (accounts, until) => readAll(accounts, until, 'mega'),
      });
    },

    // sendTest(userId, kind, megaName?): a developer's test alert (5.11),
    // to their own devices only, either text under the test tag, expiring
    // after 300 s. Quiet at night is ignored (8.5): the developer asked for
    // it now. PROPOSAL (plan S): only the devices with World Boss alerts on
    // get it, as every World Boss alert does: a device that turned them off
    // has them off (8.1). The ten seen last, as for every account.
    sendTest(userId, kind, megaName) {
      const id = typeof userId === 'string' && UUID.test(userId) ? userId.toLowerCase() : null;
      if (!id) return Promise.reject(new TypeError('world boss alerts: sendTest takes the developer\'s account id'));
      if (kind !== '5min' && kind !== 'mega') return Promise.reject(new RangeError(`world boss alerts: a test alert is 5min or mega, not ${String(kind)}`));
      const copy = kind === 'mega' ? COPY.mega(typeof megaName === 'string' && megaName ? megaName : TEST_MEGA) : COPY.five;
      return bulk({
        what: 'test', payload: { ...copy, tag: COPY.testTag }, quiet: false, fighting: null,
        ttl: () => TEST_TTL,
        read: async (accounts, until) => {
          const page = await readPage(`${PUSH}?user_id=eq.${id}&wb_alerts=is.true&order=last_seen_at.desc,id.desc&limit=${PER_ACCOUNT}&select=${COLS}`, until, 'test');
          for (const row of page || []) take(accounts, row);
        },
      });
    },

    // The devices picked by the runs going now and not yet reached (/health's
    // pushesQueued, 5.13).
    queued() {
      let n = 0;
      for (const r of running) n += r.devices.length - r.next;
      return n;
    },
  });
}
