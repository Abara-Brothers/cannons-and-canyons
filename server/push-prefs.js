// server/push-prefs.js — the pushPrefs frame (design 8.1, 8.2): a device's
// two switches, read back and changed by the account that owns the device.
//
// WHY THIS EXISTS. Build 10 gives a device two kinds of push on one
// push_subscriptions row: Nudges (your turn, and squad invites from friends)
// and World Boss alerts, with Quiet at night and the phone's time zone beside
// them. The browser's notification permission cannot show two kinds on one
// device, so Bay controls shows THE ROW'S kinds, read back through this
// frame, and changes them through it too. Before build 10 there was no way
// to turn nudges off at all; from here, off really is off.
//
// THE FRAME AND ITS ONE ANSWER:
//   {type:'pushPrefs', endpoint | token, nudges?, wb?, tz?, quiet?}
//   -> {type:'pushPrefs', row, nudges, wb, quiet, tz}
//   `endpoint` is a browser's subscription URL, `token` a phone's FCM or APNs
//   token: the row's endpoint column holds either (the 8.57 migration). A
//   frame with nothing to change is a read. A device with no row answers
//   row false with both kinds off (NO_ROW), which is what the switches show.
//   Plan C's client reads exactly this shape into window.CC_PUSH.
//   Errors: {type:'pushPrefs', error:'not_found'} when the frame names no
//   device, or a device another account owns; {error:'unavailable'} before
//   the build 10 columns exist, when the store cannot be asked, and when a
//   socket asks faster than any player taps.
//
// OWNER ONLY. A device is matched by its endpoint AND user_id = ws.userId,
// so one account can never read or change another's device (8.2). The read
// goes by the endpoint alone so it can tell "no row" from "another account's
// row", and both writes carry the owner as well as the endpoint, so a row
// that changed hands between the read and the write is never touched.
//
// NUDGES OFF CLEARS THE SEAT COPIES AT ONCE. The room engine hangs a
// browser's subscription on the player's seat (pl.pushSub), and a turn nudge
// sends to that copy whatever the database says. So a player who turns
// nudges off in the middle of a match would still be nudged by it: turning
// them off clears the copy on every seat this socket and this account hold
// (room-engine.js clearPushSeatCopies, injected), before the store is asked.
// BOTH OFF DELETES THE ROW (8.1): a row with no kind on is a device nobody
// may push to, kept for nothing.
//
// BEFORE THE MIGRATION every answer is 'unavailable' and nothing is written
// (7.6): the columns this frame reads and writes are not there to read, and
// the client hides every control that would send it. `columns` is server.js's
// probe of them (wbColumns), asked on every frame, so the frame comes on
// within a minute of the migration with no restart.
//
// ONE WRITE AT A TIME PER DEVICE (S29 review; ruling C10-N44). A change
// reads the row and writes a patch of it, and so does server.js's opt-in sink
// (it merges the row with the kind turned on). A change that lands between
// the sink's read and its write is written over by its merge: a Nudges off
// turned back on. So a change takes its turn on the sink's per-device chain
// (`inTurn`, injected: server.js pushRowInTurn), from its read to its answer.
// A read changes nothing and keeps today's path. The chain sits INSIDE the
// per-socket queue, so one socket's answers still come in the order it asked.
//
// Every store call goes through server.js's sbRest (plan S, R5), which
// answers and never throws; handle() never throws either and always resolves
// to the one answer, which server.js sends.

// A time zone a phone may give us (Intl.DateTimeFormat().resolvedOptions()
// .timeZone, an IANA name): the column's own CHECK shape, and one that Intl
// can actually build, because Quiet at night works the local hour out with
// Intl at the moment of sending (8.5). Anything else is null, which 8.5 reads
// as Australia/Brisbane. Kept as given, never canonicalised: the client sends
// pushPrefs whenever the phone's zone differs from the one it last saw, so a
// stored spelling that differed from the phone's would be sent again on every
// launch.
const TZ_SHAPE = /^[A-Za-z0-9_+/-]{3,64}$/;
export function pushTz(raw) {
  if (typeof raw !== 'string' || !TZ_SHAPE.test(raw)) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw });
    return raw;
  } catch {
    return null;
  }
}

// The longest device key a pushSub is ever stored under: the room engine
// caps a native token at 4096 and a web endpoint at 2048.
const KEY_MAX = 4096;
// What a device with no row reads: both switches off, and Quiet at night at
// the value a new subscription starts with.
const NO_ROW = Object.freeze({ row: false, nudges: false, wb: false, quiet: true, tz: null });
const SELECT = 'user_id,nudges,wb_alerts,quiet,tz';

// A PER-SOCKET BUDGET, like the hello's and the code frame's: every frame is
// one or two PostgREST round trips, and a frame from a signed-in socket
// should not be a free relay to the database (RISK-014). A player sends a
// handful a minute (a read-back at launch and on opening Bay controls, one
// per switch they flip, one when the zone changes); this allows a burst of
// 20 and 20 a minute after it.
const BURST = 20;
const REFILL_MS = 3000;

export function createPushPrefs({ rest, columns, clearSeatCopies, inTurn = (key, job) => job(), now = Date.now } = {}) {
  if (typeof rest !== 'function' || typeof columns !== 'function' || typeof clearSeatCopies !== 'function') {
    throw new TypeError('createPushPrefs needs rest, columns and clearSeatCopies');
  }
  if (typeof inTurn !== 'function') throw new TypeError('createPushPrefs: inTurn, when given, is a function');
  // ONE FRAME AT A TIME PER SOCKET. A switch flipped twice quickly is a read
  // and a write each; two of them interleaved could write the first frame's
  // answer over the second's (both off read as one off, and the row kept).
  // Weak, so a closed socket takes its queue and budget with it.
  const perSocket = new WeakMap();
  const stateOf = (ws) => {
    let s = perSocket.get(ws);
    if (!s) { s = { tail: Promise.resolve(), tokens: BURST, at: now() }; perSocket.set(ws, s); }
    return s;
  };

  const answer = (row) => ({
    type: 'pushPrefs',
    row: true,
    nudges: row.nudges === true,
    wb: row.wb_alerts === true,
    quiet: row.quiet !== false,
    tz: typeof row.tz === 'string' ? row.tz : null,
  });
  const noRow = () => ({ type: 'pushPrefs', ...NO_ROW });
  const error = (e) => ({ type: 'pushPrefs', error: e });

  async function run(ws, msg) {
    if (!columns()) return error('unavailable');
    const raw = typeof msg.endpoint === 'string' && msg.endpoint ? msg.endpoint
      : typeof msg.token === 'string' && msg.token ? msg.token : '';
    if (!raw || raw.length > KEY_MAX) return error('not_found');
    const changes = typeof msg.nudges === 'boolean' || typeof msg.wb === 'boolean'
      || typeof msg.quiet === 'boolean' || msg.tz !== undefined;
    return changes ? inTurn(raw, () => readThenPatch(ws, msg, raw)) : readThenPatch(ws, msg, raw);
  }

  // The read, and for a change the patch: one turn of the device's chain.
  async function readThenPatch(ws, msg, raw) {
    const key = encodeURIComponent(raw);
    const uid = typeof ws.userId === 'string' && ws.userId ? ws.userId : null;

    const read = await rest('GET', `/push_subscriptions?endpoint=eq.${key}&select=${SELECT}&limit=1`);
    if (!read.ok || !Array.isArray(read.data)) return error('unavailable');
    const row = read.data[0] || null;
    // Another account's device, or any device to a socket with no account.
    if (row && (!uid || row.user_id !== uid)) return error('not_found');

    // "So a match in progress stops nudging at once" (8.2): before the store
    // is asked to change anything, and even when it has no row (the seat copy
    // may be the only subscription this player has).
    if (msg.nudges === false) clearSeatCopies({ ws, userId: uid });
    if (!row) return noRow();

    const patch = {};
    if (typeof msg.nudges === 'boolean' && msg.nudges !== row.nudges) patch.nudges = msg.nudges;
    if (typeof msg.wb === 'boolean' && msg.wb !== row.wb_alerts) patch.wb_alerts = msg.wb;
    if (typeof msg.quiet === 'boolean' && msg.quiet !== row.quiet) patch.quiet = msg.quiet;
    // THE TIME ZONE IS KEPT ONLY WITH WORLD BOSS ALERTS (final review R-1):
    // the privacy policy and the review notes say so, and only Quiet at night
    // reads it. Turning them off clears it; a zone sent for a row without them
    // is not stored. Turning them on again is a pushSub, which carries the zone.
    const wbAfter = patch.wb_alerts !== undefined ? patch.wb_alerts : row.wb_alerts;
    if (wbAfter !== true) {
      if (patch.wb_alerts === false && row.tz != null) patch.tz = null;
    } else {
      // A zone that cannot be used changes nothing: the one stored is still
      // the best guess at the player's hours.
      const tz = msg.tz === undefined ? null : pushTz(msg.tz);
      if (tz && tz !== row.tz) patch.tz = tz;
    }
    if (!Object.keys(patch).length) return answer(row);

    const mine = `/push_subscriptions?endpoint=eq.${key}&user_id=eq.${encodeURIComponent(uid)}`;
    const next = { ...row, ...patch };
    if (next.nudges !== true && next.wb_alerts !== true) {
      const del = await rest('DELETE', mine);
      return del.ok ? noRow() : error('unavailable');
    }
    const put = await rest('PATCH', `${mine}&select=${SELECT}`, patch, 'return=representation');
    if (!put.ok || !Array.isArray(put.data)) return error('unavailable');
    // No row came back: it was deleted, or moved to another account, between
    // the read and the write. Either way this device has no row of ours now.
    return put.data[0] ? answer(put.data[0]) : noRow();
  }

  function handle(ws, msg) {
    const s = stateOf(ws);
    const t = now();
    s.tokens = Math.min(BURST, s.tokens + Math.max(0, t - s.at) / REFILL_MS);
    s.at = t;
    if (s.tokens < 1) return Promise.resolve(error('unavailable'));
    s.tokens -= 1;
    const out = s.tail.then(() => run(ws, msg || {})).catch(() => error('unavailable'));
    s.tail = out.then(() => {}, () => {});
    return out;
  }

  return { handle };
}
