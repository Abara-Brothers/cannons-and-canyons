// server.js — the HOST. Serves public/ over HTTP, terminates WebSockets, owns
// web push, and shuts down cleanly. It does NOT know the rules of the game.
//
// Everything about rooms, turns, bots, damage and modes lives in
// public/room-engine.js, which is browser-safe so that an offline match runs the
// SAME engine rather than a second implementation of it (ADR-001 / BQ-007). The
// seam is narrow on purpose: this file parses and rate-limits frames, then hands
// them to handleClientMessage. It injects pushNudge back the other way, because
// VAPID keys and a Node push library are host concerns the browser copy has no
// business carrying.
import http from 'http';
import https from 'https';     // web push is sent by hand: see webPushSend
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';   // FCM JWT signing — node:crypto, NOT the WebCrypto global
// APNs speaks HTTP/2 and nothing else. Node's global fetch() is HTTP/1.1 only,
// so the Apple push path CANNOT be written in the shape fcmSend uses.
import http2 from 'node:http2';
import { fileURLToPath } from 'url';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import v8 from 'node:v8';      // /health's heapLimitMB: the pinned heap limit (ruling C10-N40)
import { WebSocketServer } from 'ws';
import {
  rooms, send, handleClientMessage, handleClose, resolveSeatHandle, resolveSeatName, setCodeTaken, setNameCheck, setNameFree,
  setNameReadings, setNameLive, liveNameReadings, nameReadingsOf, standInFor,
  MODE_SEATS, TEE_IDS, validRackFor, abandonRoom, holdForWorldBoss, setRoomCapOffset, roomCap,

  setPushNudge, setAuthSink, setPushSubSink, setFaultSink, setCapacitySink, setMatchSink, clearPushSeatCopies,
} from './public/room-engine.js';
// Server-only, and under server/ rather than public/ for a reason: the static
// route serves nothing outside PUBLIC (containment check below), so
// server/blocklist.txt is not web-reachable, and the offline page's copy of the
// engine gains no database (ADR-001).
import { createStore } from './server/store.js';
import { createSocial, SOCIAL_TYPES, codeOf } from './server/social.js';
import { createSeatSquad } from './server/seat-squad.js';
import { loadBlocklist, shownSpelling } from './server/callsign.js';
// The name rules, for the room engine's door (setNameCheck below). The same
// factory the social layer builds its proofs from, so the check op that tells
// a player a name may be kept and the door that shows it to everyone else are
// one function, not two copies of it.
import { createNameProofs } from './server/display-name.js';
// Which callsign keys an account holds, kept in memory so the engine's door
// can ask synchronously whether a typed name is somebody's chosen callsign.
import { createNameIndex } from './server/name-index.js';
// Every player's one name, held by the server (owner, 2026-10-10, item 28: no
// two players with the same name). Off until its table answers; see the file.
import { createReservations, combineStates, nameReadings } from './server/reservations.js';
// The address a connection comes from, for the reservations' per-address
// budget of new names and nothing else (round 3 fix, 2026-10-10).
import { clientAddressOf } from './server/client-address.js';
// Which hosts a web push may be sent to. See server/push-hosts.js for why a
// client-supplied endpoint must never choose where this process connects.
import { webPushHostAllowed } from './server/push-hosts.js';
// A device's two switches, Nudges and World Boss alerts, read back and changed
// by the account that owns it (design 8.1, 8.2); and the one rule for a time
// zone a phone gives us, which the push-subscription sink below applies too.
import { createPushPrefs, pushTz } from './server/push-prefs.js';
// The page a squad link opens in a browser: never the game (owner, 2026-10-10).
import { squadPage, squadPathCode } from './server/squad-page.js';
// The World Boss (build 10, Plan S): a server-only module tree in this process,
// wired below (createWorldBoss). It never imports the room engine (ADR-001);
// what it needs of the engine, the sockets and the social layer is handed in.
// The boss script and its hit volumes are the browser-safe modules the client
// loads too, so the server and every client test a shell against one boss.
import { createWorldBoss } from './server/worldboss/index.js';
import * as wbScript from './public/wb/boss-script.js';
import { HIT as wbVolumes } from './public/wb/hit-volumes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;
// Reported by /health so a deploy can be identified without guessing from
// asset contents. Read once at boot; a missing package.json must not be fatal.
let pkgVersion = 'unknown';
try {
  const pk = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  pkgVersion = `${pk.version}+${pk.build}`;
} catch {}

// ---- Static file server ----------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

// ---- Web Push (turn nudges) ---------------------------------------------------
// VAPID keys come from env in production; otherwise they're generated once and
// persisted next to the process so subscriptions survive restarts on the same
// disk. If web-push is somehow unavailable, everything degrades to no-op.
let webpush = null, vapidPublicKey = '';
try {
  webpush = (await import('web-push')).default;
  let pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    const vf = path.join(process.cwd(), 'data', 'vapid.json');
    try {
      ({ pub, priv } = JSON.parse(fs.readFileSync(vf, 'utf8')));
    } catch {
      const k = webpush.generateVAPIDKeys();
      pub = k.publicKey; priv = k.privateKey;
      try { fs.mkdirSync(path.dirname(vf), { recursive: true }); fs.writeFileSync(vf, JSON.stringify({ pub, priv })); } catch {}
    }
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:jordan@bluepixel.com.au', pub, priv);
  vapidPublicKey = pub;
} catch { webpush = null; }
// Web push is only ever SENT to a real push service's host (server/push-hosts.js).
// PUSH_EXTRA_HOSTS exists for ONE reason: test/push_persist.mjs and
// test/push_invite.mjs run their own https inbox on 127.0.0.1, which no browser
// ever hands out. Production never sets it, and render.yaml does not and must
// not list it. Comma-separated; each entry an exact host, or host:port for any
// port but 443. Read once, here. Lowercasing and dropping empties only keep the
// list tidy: webPushHostAllowed() lowercases each entry itself, and an empty
// entry can never match a host.
const PUSH_EXTRA_HOSTS = (process.env.PUSH_EXTRA_HOSTS || '')
  .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
// A web push refused by webPushHostAllowed() is logged once per distinct host per
// process, by HOSTNAME only: the endpoint itself is a capability URL. Worded so
// it never claims the host is not a push service: an endpoint at a real one can
// still be refused for its port or spelling. Capped, so a stream of invented
// hosts cannot turn the log into a flood, and the cap says once that it was
// reached, so a reader knows the log is incomplete from then on.
const refusedPushHosts = new Set();
let refusedPushLogFull = false;
function noteRefusedPushHost(endpoint) {
  let host = '(unparseable)';
  try { host = new URL(endpoint).hostname.slice(0, 253); } catch {}
  if (refusedPushHosts.has(host)) return;
  if (refusedPushHosts.size >= 100) {
    if (!refusedPushLogFull) console.warn('[push] refusal log full at 100 hosts: no further refused host is logged until restart');
    refusedPushLogFull = true;
    return;
  }
  refusedPushHosts.add(host);
  console.warn(`[push] web push not sent: endpoint not allowed (host ${JSON.stringify(host)})`);
}
// THE GATE, and its log: may a web push be sent to this URL? Asked twice for
// every web device, with the URL webPushSend requests: by pushToUser when it
// counts devices, so a refused one is never counted, sent to or deleted; and by
// webPushSend itself, on the very string it hands to https.request, so nothing
// else — wherever a sub came from — can reach a host this did not approve.
function webPushGate(endpoint) {
  if (webPushHostAllowed(endpoint, PUSH_EXTRA_HOSTS)) return true;
  noteRefusedPushHost(endpoint);
  return false;
}

// ONE web push, SENT BY HAND, and only to a push service. web-push still builds
// it — the VAPID signature, the aes128gcm body, every header — and the URL it
// hands back is gated (webPushGate) on the line before the request is made from
// it. A refusal carries no `statusCode`, so its row is skipped, not deleted.
// web-push's own sendNotification is not trusted with the connection. Measured
// on Node 26 against a local TLS endpoint:
//   * with no `timeout` a push service that never answers holds the socket for
//     ever, and `timeout` is an IDLE timer — one that sends a header line every
//     few seconds holds it for ever all the same;
//   * it buffers the whole response body into one string, so a reply that
//     streams without end throws `RangeError: Invalid string length` inside a
//     socket handler: an uncaughtException, which is shutdown.
// The gate keeps a player's own host out; this keeps a push service that stalls
// or misbehaves from holding a socket or the process. So there is ONE ABSOLUTE
// DEADLINE, armed before the connect, and the status line is all that is read:
// the connection is closed the moment it arrives. Rejects like sendNotification
// did, with `statusCode` for an HTTP refusal — that is all its callers read.
//
// `ttl` (seconds) is how long the push service may hold the push for a device
// that is offline: web push's TTL header (design 8.4). Left out, it is
// web-push's own default (four weeks), which is what every turn nudge and
// squad invite has always had; the only option ever passed is TTL, which sets
// that one header and moves nothing about where the request goes.
const WEB_PUSH_MS = 10000;
function webPushSend(sub, payload, ttl) {
  const opts = ttl === undefined ? undefined : { TTL: ttl };
  return new Promise((resolve, reject) => {
    let req, sent;
    try {
      sent = webpush.generateRequestDetails(sub, payload, opts);
      if (!webPushGate(sent.endpoint)) return reject(new Error('web push host not allowed'));
      req = https.request(sent.endpoint, { method: sent.method, headers: sent.headers });
    } catch (e) { return reject(e); }
    const deadline = setTimeout(() => req.destroy(new Error('web push timeout')), WEB_PUSH_MS);
    req.on('error', (e) => { clearTimeout(deadline); reject(e); });
    req.on('response', (res) => {
      clearTimeout(deadline);
      const { statusCode } = res;
      res.on('error', () => {});   // abandoned unread: nothing it says matters now
      req.destroy();
      if (statusCode >= 200 && statusCode < 300) resolve(statusCode);
      else reject(Object.assign(new Error(`web push ${statusCode}`), { statusCode }));
    });
    req.end(sent.body);
  });
}

// ---- Supabase (ADR-005) -------------------------------------------------------
// Two keys, two jobs, deliberately separated:
//   PUBLISHABLE verifies a client's access token (GET /auth/v1/user) — it can
//   see nothing a browser could not.
//   SECRET reads and writes push_subscriptions, a table whose RLS has NO
//   policies precisely so only this process can touch it. It must never
//   appear under public/ and never in a client-reachable response.
// All of it degrades to no-ops when the env is absent (local dev, CI).
const SB_URL = process.env.SUPABASE_URL || '';
const SB_PUB = process.env.SUPABASE_PUBLISHABLE_KEY || '';
const SB_SECRET = process.env.SUPABASE_SECRET_KEY || '';

// ---- Seating a squad (plan R2, R5, R6) ----------------------------------------
// THE OTHER PLACE THE TWO HALVES MEET, beside resolveSeatHandle below. The
// leader's Start is answered by the social layer, which may not import
// public/room-engine.js — the offline page imports it and must gain no
// database (ADR-001) — so it cannot seat anybody. This file holds both halves,
// builds the seating from the engine's own pieces, and injects it into
// createSocial as `seatSquad`. What it does, and why each step is there, is in
// server/seat-squad.js, which imports nothing and is driven in process with the
// real engine by test/squad_seat.mjs. Engine faults go where every other
// server fault goes, and a start is one line on stdout.
const seatSquadRoom = createSeatSquad({
  rooms, handleClientMessage, abandonRoom,
  report: (kind, err) => reportServerError(kind, err),
  log: (line) => console.log(line),
});
// THE WORLD BOSS, declared here and built further down (createWorldBoss),
// once everything it is handed exists. Declared this early because the seams
// made above that point read it when they are called: the squad seating
// below, the social layer's two World Boss questions and the reservations'
// guest move. Each reads it late, and each answers as if there were no World
// Boss while it is null.
let worldBoss = null;
// A SQUAD START LEAVES THE WORLD BOSS (World Boss 5.2): every member seated in
// the squad's match leaves the arena they were fighting in, its seat let go,
// before the room is built, so nobody is in a fight and a match at once. The
// same seam as seatSquadRoom, and only the World Boss's step added to it: a
// fault there is reported and never stops the start.
const seatSquad = (seats, opts) => {
  if (worldBoss) {
    for (const st of Array.isArray(seats) ? seats : []) {
      if (!st || !st.ws) continue;
      try { worldBoss.leaveFor(st.ws, 'squad'); } catch (e) { reportServerError('worldBossLeave', e); }
    }
  }
  return seatSquadRoom(seats, opts);
};

// ---- The social layer (design 4.1, 4.2, 4.5) --------------------------------
// Built ONCE at module load, beside the other sinks. It owns no sockets: this
// file hands it frames and tells it when a socket authenticates or closes.
//
// It degrades to nothing without the secret key, exactly like the push path:
// with no Supabase there are no accounts, so there is nobody to be friends
// with, and every social frame is answered 'unavailable' rather than dropped.
// A missing or malformed blocklist turns the whole layer OFF rather than
// running it unfiltered — an unfiltered chosen callsign is the one outcome
// this feature must never produce — and says so loudly on stderr. It also
// leaves the room engine with no name check, so no typed name is shown either.
let store = null, social = null, names = null, reserved = null;
try {
  const terms = loadBlocklist(path.join(__dirname, 'server', 'blocklist.txt'));
  // THE ROOM ENGINE'S NAME CHECK (owner, 2026-10-07: every player may name
  // themselves, "as long as it stays within the guidelines"). Installed HERE,
  // before and outside the Supabase test, because a lobby needs no database:
  // a guest playing on a deploy with no secret key still meets the same rules
  // at the door. Installed only once the blocklist has loaded, so a missing or
  // malformed list leaves the door shut — every typed name falls back to a
  // rolled pair, which is the fail-closed answer, and the catch below says so.
  //
  // AND NOBODY'S CHOSEN CALLSIGN (round 2, 2026-10-08). `keyState` asks the
  // name index built below, read when a name is checked, never at boot. With
  // no Supabase there are no accounts, so no key can be taken and every key is
  // free. With Supabase configured but no index (createStore threw), every key
  // is unknown, and the door refuses typed names rather than guess.
  //
  // AND NOBODY'S RESERVED NAME (round 3, 2026-10-10: "no 2 players can have
  // the same exact name"). The reservations (server/reservations.js, built
  // below) answer 'free' until their table has been read, so before the
  // migration, and with no Supabase, the rule is exactly the round 2 one.
  const chosenState = (key) => (names ? names.state(key) : SB_URL && SB_SECRET ? 'unknown' : 'free');
  const keyState = (key) => combineStates(chosenState(key), reserved ? reserved.state(key) : 'free');
  const proofs = createNameProofs({ terms, keyState });
  setNameCheck(proofs.playerName);
  // THE DOOR'S OTHER QUESTION (room-engine.js setNameFree): may a socket show
  // a rolled pair, or a stand-in name, that it does not hold itself? Not when
  // another player has reserved it or holds it as a chosen callsign.
  setNameFree((name) => (reserved ? reserved.free(name) : true));
  // AND WHEN TWO NAMES ARE ONE (round 3 fix, 2026-10-10: room-engine.js
  // setNameReadings). The door keeps two players in one room, one squad, or
  // live anywhere from being shown one name, whatever the reservations can
  // say, and it reads names apart by the reservations' own rule: capitals and
  // look-alike letters. Installed here, with the check, so a deploy with no
  // Supabase keeps names apart by the same rule.
  setNameReadings(nameReadings);
  if (SB_URL && SB_SECRET) {
    store = createStore({ sbAdmin });
    // THE NAME INDEX (server/name-index.js): every chosen callsign's key, read
    // at boot and every ten minutes, and kept exact between reads by the Set
    // and the roll, which call add and remove in the social layer. It refuses
    // every typed name until its first read lands, and that read retries after
    // thirty seconds when it fails. Its timers are unref'd.
    names = createNameIndex({
      load: (after, limit) => store.chosenCallsignKeys(after, limit),
      onError: (e) => console.error(`[names] index read failed: ${e && e.message}`),
    });
    names.start();
    // THE NAME RESERVATIONS: one row per player in name_reservations, read
    // into memory at boot and every ten minutes like the index above, so the
    // door can ask them synchronously. OFF until that read lands: a missing
    // table (the migration is applied by hand) is a failed read, retried every
    // thirty seconds, and until then every question is answered the old way.
    // Once a day it deletes the reservations of guests unseen for 90 days.
    // A missing table is said ONCE, not every thirty seconds: /health and the
    // boot line carry it from then on.
    let missingSaid = false;
    reserved = createReservations({
      store, chosenState, checkName: proofs.checkPlayerName,
      // THE WORLD BOSS'S GUEST MOVE (7.4, S19): a verified account claiming a
      // device's row with no account on it takes that row's World Boss
      // results and record with it. Read late (worldBoss is built below), and
      // never waited for: the reservations report a hook that rejects.
      onDeviceAccount: (devId, userId) => (worldBoss ? worldBoss.onDeviceAccount(devId, userId) : undefined),
      // A default is never a name a live player is shown under (round 3 fix):
      // the engine's rooms and, through setNameLive below, the squads.
      liveNames: () => liveNameReadings(null),
      onError: (e) => {
        const m = String(e && e.message);
        if (!/ 40[04]$/.test(m)) console.error(`[names] reservations: ${m}`);
        else if (!missingSaid) { missingSaid = true; console.error('[names] reservations OFF: name_reservations is not there yet (its migration has not been applied); the old name rules apply'); }
      },
    });
    reserved.start();
    // resolveSeatHandle is the JOIN, and this line is the only place the two
    // halves meet (BINDING.md resolution 24). The room engine mints a per-room
    // opaque handle for every occupied, accounted seat and puts it in the lobby
    // payload; this layer resolves one back to an account, in the asking
    // socket's own room, and only to answer a report or a block. Neither module
    // gains the other's dependencies: the engine stays browser-safe for the
    // offline page, and the social layer still knows nothing about rooms.
    social = createSocial({
      store, terms, send, now: Date.now,
      resolveHandle: resolveSeatHandle,
      // AND THE WORLD BOSS'S TWO ANSWERS (5.9, 9.6), across the same kind of
      // seam: who a score card's handle is, for Report and Block, and whether
      // a socket is in a fight, for a squad's Ready. Read late, as worldBoss
      // is built further down; with none, no handle resolves and nobody is
      // in a fight.
      resolveWbHandle: (ws, q) => (worldBoss ? worldBoss.resolveWbHandle(ws, q) : null),
      inFight: (ws) => (worldBoss ? worldBoss.inFight(ws) : false),
      // THE OTHER HALF OF THE SAME SEAM. resolveSeatHandle lets the social
      // layer ask "who is on this seat"; this lets it ask "is this string a
      // live room". Both are injected rather than imported for the one rule
      // that governs this file: nothing under server/ may pull in the engine,
      // because the OFFLINE page imports it (ADR-001). server.js holds both
      // and joins them, here and nowhere else.
      roomExists: (code) => rooms.has(code),
      // AND THE ENGINE'S OWN MODE TABLE, TEE SETS AND RACK PREDICATE, across
      // the same seam for the same reason. A squad's `fits`, its armed mode
      // and its members' racks must be judged by the numbers the room will
      // really enforce, not by a copy of them. Data and one predicate: the
      // engine still knows nothing about squads. Each defaults to failing
      // closed in createSocial, so leaving one out refuses, never over-promises.
      seats: MODE_SEATS, teeIds: TEE_IDS, validRack: validRackFor,
      // AND THE SEATING ITSELF (plan R2): a squad start is answered by the
      // social layer, but only this file holds the engine that can seat it.
      // See seatSquad above.
      seatSquad,
      // AND THE INVITE'S PUSH TRANSPORT, for the same reason: web push, FCM
      // and APNs all live in this file. A FUNCTION DECLARATION on purpose —
      // this call runs at module load, hundreds of lines above it, and a
      // `const` would still be in its temporal dead zone here: the throw would
      // land in the catch below as '[boot] social off'.
      pushInvite: pushSquadInvite,
      // AND THE NAME INDEX, so the guest check op and a guest's squad seat ask
      // the same question the door above asks, of the same memory.
      names,
      // AND THE NAME ON A SEAT, beside resolveHandle and across the same seam:
      // a report against a lobby seat records the name the reporter saw.
      seatName: resolveSeatName,
      // AND THE RESERVATIONS, for the claim, the guest's rename, the Set's
      // check and the names on squad rows.
      reservations: reserved,
      // AND THE ENGINE'S NAME DOOR, so a squad's box never shows two members
      // one name and shows a moved member the stand-in their seat will get.
      door: { standInFor, liveNameReadings, nameReadingsOf },
    });
    // THE OTHER WAY ROUND: the names live in squads, for the engine's door,
    // so a stand-in or a name nobody holds is never one a squad's box shows.
    setNameLive(() => social.liveNames());
    // ONE CODE NAMESPACE (plan R4). makeCode has always collided against
    // `rooms` alone, so a squad code drawn from the same 31-character
    // alphabet could equal a live room code and the Bay's single "Enter a
    // code" field would have two honest answers and no way to choose. The
    // predicate crosses the same seam in the other direction: the engine asks
    // the squad container. The squad minter asks `rooms` in turn, and
    // roomExists above is the only route from server/ to it.
    //
    // WIRED INSIDE THE BLOCK THAT BUILT THE LAYER, so a deploy with no
    // Supabase — where `social` is never built and there are no squads at all
    // — leaves the engine's `() => false` default in place and makeCode
    // behaves exactly as it does today (plan R14).
    setCodeTaken(social.hasSquad);

  }
} catch (err) {
  console.error(`[boot] social off — ${err.message}`);
}

// ---- Native app identity (Universal Links / App Links) ----------------------
// The bundle/package id is the same string on both platforms and is FIXED: it
// is already registered with Apple and Google and cannot be changed after the
// first submission. Kept in step with capacitor.config.json appId, iOS
// PRODUCT_BUNDLE_IDENTIFIER and Android applicationId by house-rules §8.
const NATIVE_APP_ID = 'com.abarabrothers.cannonsandcanyons';
const APPLE_TEAM_ID = (process.env.APPLE_TEAM_ID || '').trim();
// Comma-separated; Play App Signing and an upload key can both be listed.
const ANDROID_CERT_SHA256 = (process.env.ANDROID_CERT_SHA256 || '').trim();

// Who does this access token belong to, AND what KIND of account is it? null on
// any failure — a garbage or expired token must cost the sender nothing but the
// feature.
//
// `anonymous` is the field the whole social layer turns on. public/cloud.js
// mints an ANONYMOUS Supabase account for every player who saves anything, so
// a guest arrives with a perfectly real uuid: "has no ws.userId" is NOT "is a
// guest", and a gate written that way lets every guest straight through
// (BINDING.md resolution 1). GoTrue reports it on the same GET this function
// already makes, so the kind costs nothing extra to learn.
async function sbAccountFromToken(token) {
  if (!SB_URL || !SB_PUB || typeof token !== 'string' || !token || token.length > 4096) return null;
  try {
    // BOUND THE WAIT. Without a signal a degraded GoTrue leaves every one of
    // these pending forever, and each pending fetch holds its request, response
    // and closure alive. Measured on 2026-08-22: 8 anonymous sockets pushed RSS
    // from 64 MB to 191 MB in ten seconds against a hanging upstream, with no
    // recovery afterwards — the RISK-014 OOM path, reachable with no account.
    const res = await fetch(`${SB_URL}/auth/v1/user`, {
      headers: { apikey: SB_PUB, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const u = await res.json();
    if (!u || typeof u.id !== 'string') return null;
    // FAIL CLOSED ON THE KIND. Anything that is not an explicit `false` counts
    // as anonymous, so a GoTrue that stops sending the field, or sends it as a
    // string, costs a linked player the friends panel — it never hands a guest
    // a chosen callsign, which is the failure that ends up on other screens.
    return { id: u.id, anonymous: u.is_anonymous !== false };
  } catch { return null; }
}

// The id alone, for the three callers that only ever needed that. Delegating
// rather than copying keeps ONE outbound call, one timeout and one place where
// a token is judged; this signature and its call sites are unchanged.
async function sbUserFromToken(token) {
  const acct = await sbAccountFromToken(token);
  return acct ? acct.id : null;
}

// Privileged PostgREST call. Body-parsing mirrors the client's hard-won
// lesson: return=minimal answers 2xx with an EMPTY body, so parse by content.
async function sbAdmin(method, path, body, prefer) {
  // BOUND THE WAIT — the same reasoning as sbUserFromToken above, and the same
  // measured cost: 8 sockets against a hanging upstream took RSS from 64 MB to
  // 191 MB in ten seconds with no recovery (RISK-014). This call had no signal
  // while its only callers were push and crash reporting, which fire rarely and
  // from the server's own timers. The social layer changes that: every social
  // frame from every signed-in socket is a new path to this fetch, so an
  // unbounded wait here is now reachable by anyone with an account (BINDING.md
  // resolution 4). A timeout surfaces as a throw and becomes 'unavailable' like
  // any other store failure, so no caller needs to know.
  const res = await fetch(`${SB_URL}/rest/v1${path}`, {
    method,
    headers: {
      apikey: SB_SECRET,
      Authorization: `Bearer ${SB_SECRET}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`sb ${method} ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// The World Boss's PostgREST call (plan S, R5). sbAdmin above throws
// `sb METHOD STATUS` and throws the body away with it, which suits every one
// of its callers: to each of them any failure is simply 'unavailable'. The
// World Boss's writes cannot work that way. Design 7.3 must tell a results
// row whose account was deleted during the fight (PostgREST answers 409 with
// code 23503, a foreign key) apart from a timeout, so that it drops that one
// row and writes the rest; the alert claims and the lease must tell "the
// database said no" apart from "the database could not be asked", because
// one ends a fight and the other must not. A thrown `sb POST 409` has
// already thrown away the code that tells them apart.
//
// So this one ANSWERS instead of throwing: {ok, status, code, data}, where
// code is PostgREST's own error code ('23503', '23505', '42703', ...) or
// null, and data is the parsed body (the text itself when it is not JSON,
// null when it is empty, as return=minimal answers). status 0 means there
// was no answer: code 'network' for a timeout or a connection that failed,
// 'body' for a body that cannot be sent. Nothing it is handed and nothing
// it is answered makes it throw, so a caller that forgets a catch still
// cannot take the process down. Its wait is bounded exactly as sbAdmin's is,
// for sbAdmin's reason (RISK-014): every World Boss write goes through here.
async function sbRest(method, path, body, prefer) {
  let payload;
  try { payload = body !== undefined ? JSON.stringify(body) : undefined; }
  catch { return { ok: false, status: 0, code: 'body', data: null }; }
  try {
    const res = await fetch(`${SB_URL}/rest/v1${path}`, {
      method,
      headers: {
        apikey: SB_SECRET,
        Authorization: `Bearer ${SB_SECRET}`,
        'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(payload !== undefined ? { body: payload } : {}),
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
    const code = !res.ok && data && typeof data === 'object' && typeof data.code === 'string' ? data.code : null;
    return { ok: res.ok, status: res.status, code, data };
  } catch {
    return { ok: false, status: 0, code: 'network', data: null };
  }
}

// A socket says hello with its account token: verify, remember. The userId
// rides on the socket object, so a resumed seat keeps its identity as long
// as the reconnecting socket says hello too (the client does, on every open).
//
// THE ONE DOOR TO AN IDENTITY. A named function rather than the sink's
// closure because the push-subscription sink below introduces a socket that
// never said hello, and it must do it HERE: ws.isGuest beside ws.userId, the
// generation cancel, and social.onAuth, whose sign-in door checks any squad
// row the socket holds against the account's blocks.
function helloSink(ws, token) {
  // A HELLO WITH NO TOKEN AT ALL is a guest's (round 3 fix, 2026-10-10): a
  // player with no account says hello before their name claim, because a
  // claim that may reserve a new name must follow one (server/reservations.js,
  // the first of its layers). It introduces nobody and changes nothing here:
  // the message loop has already marked the socket (ws.saidHello). Without
  // this line, on a socket that had sent a token before, it would have
  // started a verification of no token: one of the socket's five hello
  // tokens spent, and its generation bumped, so a claim in flight on it would
  // have been answered 'unavailable'.
  if (token === undefined) return;
  // An explicit null token means "this socket is nobody now" — the client
  // sends it on sign-out. Without it the socket kept the PREVIOUS account's
  // identity for its whole life, so a device that signed out carried on
  // receiving that account's turn nudges, and any subscription it registered
  // was filed under the wrong person.
  if (token === null) {
    // Presence is dropped BEFORE the id is cleared: onClose finds the socket by
    // ws.userId, so clearing first would strand this socket in the online map
    // under an account it no longer speaks for (design 4.1).
    if (social) social.onClose(ws);
    // BUMP THE GENERATION FIRST. Clearing the four fields does not reach a
    // verification that is ALREADY in flight: that promise resolves a moment
    // later and writes ws.userId, ws.isGuest and ws.chosenName straight back,
    // so a sign-out that lands mid-hello is silently undone and the socket
    // keeps the account's presence entry and its free-text exemption. The
    // generation is the cancel: the callback below bails when it no longer
    // holds the current one.
    ws.authGen = (ws.authGen || 0) + 1;
    ws.userId = null; ws.isGuest = false; ws.chosenName = null; ws.authPending = null;
    // The reserved name goes with the identity (round 3): it may have been the
    // account's. The client claims again after this hello, as a guest.
    ws.reservedName = null; ws.nameRow = null;
    // AND THE WORLD BOSS IS TOLD (5.2): a sign-out mid-fight leaves the seat
    // to the identity it was, and the state goes again if the developer role
    // changed. Its own net: a throw there must not undo the sign-out.
    if (worldBoss) { try { worldBoss.onSignOut(ws); } catch (e) { reportServerError('worldBossAuth', e); } }
    return;
  }

  // BUDGET AND DEDUPE. `hello` is unauthenticated, needs no room and no seat, and
  // relayed 1:1 to GoTrue with nothing in the way — measured at 3,976 frames
  // producing 3,976 outbound calls from 8 sockets in ten seconds, each staying
  // under the 60 frames/s limiter so it never fired. `accountDelete` has carried a
  // budget for exactly this since it was written, and its comment names the
  // reason: stopping a junk-token flood turning an endpoint into a relay that
  // hammers GoTrue. This is the same relay, at ~6x the rate, unauthenticated.
  //
  // The dedupe carries most of the weight: a real client sends ONE token and
  // repeats it, so it verifies once and every repeat is free. Only a client
  // rotating its token pays, which no honest client does.
  if (ws.lastHelloToken === token) return;
  const now = Date.now();
  ws.authTokens = Math.min(5, (ws.authTokens ?? 5) + (now - (ws.authRefill || now)) / 10000);
  ws.authRefill = now;
  if (ws.authTokens < 1) return;
  ws.authTokens -= 1;
  ws.lastHelloToken = token;
  // sbAccountFromToken, not sbUserFromToken: this sink is the ONLY place that
  // needs the account KIND, and it is the place every social gate reads from.
  // ws.isGuest travels beside ws.userId and is cleared with it, because a stale
  // `false` left on a socket that later hellos as a guest is a guest holding a
  // linked account's privileges (BINDING.md resolution 1).
  //
  // Verification is async and a social frame can arrive in the next
  // millisecond. `authPending` is the handle the message loop waits on, so a
  // `friends` sent straight after `hello` is answered for the account instead
  // of being refused with sign_in for a race the client cannot see.
  //
  // ONE GENERATION PER VERIFICATION, taken before the fetch. It is what makes
  // the callback cancellable: a sign-out, or a second hello for a different
  // account, bumps it, and every write below is then refused. Without it the
  // callback wrote the id and the guest flag unconditionally when the fetch
  // settled — so a sign-out landing mid-flight was undone, and of two
  // concurrent hellos the LOSER's answer could overwrite the winner's.
  const gen = (ws.authGen = (ws.authGen || 0) + 1);
  ws.authPending = sbAccountFromToken(token).then(async (acct) => {
    if (!acct || ws.authGen !== gen) return;
    const id = acct.id;
    // A socket that hellos as a DIFFERENT account would otherwise leave the
    // previous one's presence behind — same reason as the sign-out branch.
    if (social && ws.userId && ws.userId !== id) social.onClose(ws);
    // ANOTHER ACCOUNT, ANOTHER NAME (round 3). A name this socket reserved for
    // a different account is not this one's, so it is let go, and the claim
    // the client sends after every hello names the socket again. A socket
    // that had NO account keeps its name: the device's row moves to the
    // account it has just got, name and all (server/reservations.js), and a
    // hello that is never followed by a claim (the push opt-in's) must not
    // leave the player unnamed until they reconnect.
    if (ws.userId && ws.userId !== id) { ws.reservedName = null; ws.nameRow = null; }
    ws.userId = id;
    ws.isGuest = acct.anonymous;
    ws.chosenName = null;
    // THE WORLD BOSS AFTER ws.isGuest, which its developer role and its guest
    // carry (a linked account's hello may carry a guest account's key, 7.4)
    // both read, and ahead of the social layer's test, because a deploy with
    // no social layer still has accounts. Its own net, for the reason the
    // sign-out branch has one: a throw in this callback would otherwise skip
    // everything after it, the social layer's sign-in door included.
    if (worldBoss) { try { worldBoss.onAuth(ws); } catch (e) { reportServerError('worldBossAuth', e); } }
    if (!social) return;
    social.onAuth(ws);
    // The one name this socket may present as free text (public/room-engine.js
    // sanitizeName). ONLY a chosen callsign carries a key; a rolled one leaves
    // it null and goes through the ordinary rolled-pair check like everyone
    // else's. A guest is skipped outright: it cannot hold a chosen name, so the
    // read would be a PostgREST round trip per throwaway account to learn null.
    // Best-effort: if the read fails the player keeps a rolled name, which is
    // exactly what they had before this feature existed.
    if (ws.isGuest) return;
    try {
      const p = await store.profileById(id);
      // Re-check the GENERATION, not just the id: a sign-out, or a second hello
      // for any account, may have landed while this read was in flight, and the
      // generation is the one handle that catches all three.
      //
      // THE STRING MUST PROVE THE SERVER STORED IT, not merely that a key
      // exists beside it. `callsign_key` is server-only and the migration
      // revokes it — but `callsign` is NOT: the same migration grants
      // `update (id, callsign, progression, progression_version)` to
      // `authenticated`, because public/cloud.js save() writes the rolled name
      // on every cloud save, and the column's only constraint is a length
      // check with no content rule. So: sign in with a linked account, send ONE
      // legitimate callsign frame (which sets callsign_key permanently), then
      // PATCH your own row's `callsign` to any 16 characters and reconnect. A
      // key-only test hands that string to sanitizeName as `allowed` and it
      // reaches every opponent's screen and the shared result card verbatim —
      // with no socket frame sent, so the blocklist, the character class, the
      // once-a-day gate and the 3/min bucket are all bypassed.
      //
      // The key IS the proof: server/callsign.js validateCallsign returns
      // key = normaliseCallsign(name).toLowerCase(), so a name the server
      // stored still normalises to the key beside it and a substituted one
      // does not. That normaliser is IMPORTED, inside shownSpelling below, and
      // never re-spelled here: a second hand-rolled copy drifts from the one
      // that wrote the key, and every drift in this direction fails OPEN.
      //
      // What is kept is the NORMALISED form, not the raw column: it is what
      // passed validation up to case, and it is the exact shape the engine
      // compares the client's copy against.
      //
      // AND ONLY A CASING THAT READS AS THE KEY (round 2 fix, 2026-10-08).
      // "Up to case" was the gap: the client may PATCH any mixture of
      // capitals, and a Greek key in capitals can read as another account's
      // Latin name. shownSpelling (server/callsign.js) is the one rule every
      // reader of the column applies: the column when it reads as one of the
      // key's own readings, the key itself for any other casing of it, and
      // null when it does not lower-case to the key at all.
      if (ws.authGen === gen && ws.userId === id) {
        const key = p && typeof p.callsign_key === 'string' ? p.callsign_key : '';
        ws.chosenName = shownSpelling(p && typeof p.callsign === 'string' ? p.callsign : '', key);
      }
    } catch {}
  }).catch(() => {}).finally(() => {
    // ONLY THE CURRENT generation clears the handle. Clearing it unconditionally
    // meant the FIRST hello to settle dropped the handle the message loop is
    // waiting on, and a social frame sent during the second verification was
    // answered sign_in for a race the client cannot see.
    if (ws.authGen === gen) ws.authPending = null;
  });
}
setAuthSink(helloSink);

// A player registered a push subscription: persist it keyed to their account
// so it survives room teardown, deploys, and works from every device. The
// engine already stored the in-memory copy and sent pushOk; this is the
// durable half, best-effort by design (ISSUE-003).
//
// A SOCKET THAT NEVER SAID HELLO IS INTRODUCED BY THIS TOKEN THROUGH THE
// HELLO PATH, never by writing ws.userId here. It used to write it and
// nothing else: no ws.isGuest, so an ANONYMOUS account passed requireLinked
// (friends, chosen names), and no onAuth, so a squad row the socket held
// never met the sign-in door. The client's first nudge opt-in is exactly this
// socket — Cloud.token(true) mints the account and no hello follows — so the
// identity still lands, now the one way every identity does. A hello already
// in flight is waited for first; a null token (no cloud) introduces nobody.
//
// THE KINDS (design 8.1, 8.2). Since build 10 the engine hands over which
// kinds this subscription turns on (the ones it acknowledged), the phone's
// time zone and Quiet at night. With the build 10 columns there (wbColumns,
// the column probe further down) the row stores them. BEFORE THE MIGRATION
// the body is exactly today's, because PostgREST refuses a body naming a
// column it does not have and the opt-in would be lost; and a subscription
// that does not turn nudges on writes no row at all (7.6): the row it would
// write has no column to say "no nudges", so every turn nudge would reach a
// device that only asked for World Boss alerts.
//
// A pushSub ONLY EVER TURNS A KIND ON (final review X-1). Offs go through
// pushPrefs alone (server/push-prefs.js): the engine hands a subscription over
// only when it acknowledged a kind (room-engine.js, case 'pushSub'), and the
// client sends only the kind the player is turning on. So the device's stored
// row is read first, and when it is this account's the write is a merge:
//   - nudges and wb_alerts: on if this opt-in turns them on OR the row has them
//     on, so turning one kind on never turns the other off (an upsert of what
//     the client sent used to: a client that had not read the row back yet sent
//     the other kind as off, and Quiet at night as on);
//   - quiet: the client's, when it sent one (it does only once the server
//     has answered the row's value on that page, ruling C10-N44), else the
//     row's; a new row starts with it on (8.5);
//   - tz: pushTz's rule, kept ONLY while the row has World Boss alerts (final
//     review R-1: the privacy policy and the review notes say the zone is kept
//     with them, only for Quiet at night); a frame with no usable zone keeps
//     the stored one. Otherwise null, which Quiet at night reads as Brisbane.
// With no row, or another account's, every column is written as given, nudges
// included: never left out, because the column's default is true (for the
// build 9 rows), and a World Boss-only opt-in must never start turn nudges.
// When the row cannot be read the opt-in is written as given too (it is not
// lost), and the failure reported. A build 1-9 frame (no kinds) still means
// what it always did: nudges on, and World Boss alerts as they are.
setPushSubSink((ws, sub, token, opts) => {
  // Web subscriptions carry a URL endpoint; native ones carry an FCM token
  // under `sub.token` with `sub.platform` naming the OS. One row shape, one
  // upsert — see the 8.57 migration for why endpoint holds both.
  const native = !!sub && (sub.platform === 'android' || sub.platform === 'ios');
  const endpoint = !sub ? null : native ? sub.token : sub.endpoint;
  if (!endpoint) return;
  pushRowInTurn(endpoint, async () => {
    if (!ws.userId && ws.authPending) await ws.authPending;
    if (!ws.userId && typeof token === 'string' && token) {
      helloSink(ws, token);
      if (ws.authPending) await ws.authPending;
    }
    const id = ws.userId || await sbUserFromToken(token);
    if (!id || !SB_SECRET) return;
    // A caller with no kinds is a build 1-9 opt-in: nudges, and nothing else.
    const kinds = opts && opts.kinds ? opts.kinds : { nudges: true, wb: false };
    const row = {
      user_id: id,
      endpoint,
      sub,
      platform: native ? sub.platform : 'web',
      last_seen_at: new Date().toISOString(),
    };
    if (wbColumns === true) {
      if (kinds.nudges !== true && kinds.wb !== true) return;
      const was = await pushSubStored(endpoint, id);
      row.nudges = kinds.nudges === true || (was !== null && was.nudges === true);
      row.wb_alerts = kinds.wb === true || (was !== null && was.wb_alerts === true);
      row.tz = row.wb_alerts ? pushTz(opts && opts.tz) || (was !== null ? pushTz(was.tz) : null) : null;
      row.quiet = opts && typeof opts.quiet === 'boolean' ? opts.quiet : was === null || was.quiet !== false;
    } else if (kinds.nudges !== true) {
      return;
    }
    await sbAdmin('POST', '/push_subscriptions?on_conflict=endpoint', row, 'resolution=merge-duplicates,return=minimal');
  });
});

// This account's stored row for the device, or null: no row, another
// account's row (written as given, as a device that changed hands always
// was), or a read that failed (reported).
async function pushSubStored(endpoint, id) {
  const read = await sbRest('GET', `/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}&select=user_id,nudges,wb_alerts,tz,quiet&limit=1`);
  if (!read.ok || !Array.isArray(read.data)) {
    reportOnce('pushSubRead', new Error(`a device's stored row could not be read (${read.status}${read.code ? ' ' + read.code : ''}), so its opt-in was written as given`));
    return null;
  }
  const r = read.data[0];
  return r && r.user_id === id ? r : null;
}

// ONE WRITE AT A TIME PER DEVICE (final review X-1; S29 review, ruling
// C10-N44). An opt-in reads the row and writes it merged, so nothing else may
// write that row between its read and its write: not a second opt-in (Nudges
// and World Boss alerts tapped together would both read the old row, and the
// later write would take the earlier one's kind off again), and not a
// pushPrefs change (a Nudges off landing there would be written back on by
// the merge). So every opt-in and every pushPrefs change for an endpoint
// takes its turn on one promise chain (createPushPrefs' inTurn, below); a
// pushPrefs read changes nothing and waits for nothing. In this process (the
// one server process holds every socket), dropped when its last turn is done.
// -> the job's own promise (its answer, for pushPrefs); a job that fails
// never stops the chain.
const pushRowTurns = new Map();
function pushRowInTurn(endpoint, job) {
  const out = (pushRowTurns.get(endpoint) || Promise.resolve()).then(job);
  const turn = out.catch(() => {});
  pushRowTurns.set(endpoint, turn);
  turn.then(() => { if (pushRowTurns.get(endpoint) === turn) pushRowTurns.delete(endpoint); });
  return out;
}

// A store fault that nobody is waiting on is reported, at most once every 10
// minutes a kind (as the World Boss module's reportOnce does), so a database
// that is down cannot fill error_reports from every opt-in.
const REPORT_ONCE_MS = 10 * 60 * 1000;
const reportedOnceAt = new Map();
function reportOnce(kind, err) {
  const t = Date.now();
  if (reportedOnceAt.has(kind) && t - reportedOnceAt.get(kind) < REPORT_ONCE_MS) return;
  reportedOnceAt.set(kind, t);
  reportServerError(kind, err);
}

// THE pushPrefs FRAME (server/push-prefs.js): built here, beside the sink that
// writes the rows it reads, from the same three things: the store (sbRest,
// which answers rather than throws), the column probe, and the engine's seat
// copies, which nudges off must clear at once; and the sink's per-device
// chain, which every change takes its turn on. The message loop routes the
// frame to it and sends its one answer.
const pushPrefs = createPushPrefs({ rest: sbRest, columns: () => wbColumns === true, clearSeatCopies: clearPushSeatCopies, inTurn: pushRowInTurn });

// ---- Firebase Cloud Messaging (native push, batch 8.57) ----------------------
// FCM's HTTP v1 API needs an OAuth2 access token, which means signing a JWT
// with the service account's private key. That is ~40 lines with node:crypto
// and zero dependencies — the same reasoning as ADR-007. The legacy server-key
// API would have been one header, but Google retired it.
//
// FIREBASE_SERVICE_ACCOUNT holds the service-account JSON as a single env
// string. It is a SECRET (it can mint tokens for the project): server-side
// only, never in public/, never logged. Absent it, native push degrades to a
// no-op and web push is unaffected.
let fcm = null;
try {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw) {
    const sa = JSON.parse(raw);
    if (sa.client_email && sa.private_key && sa.project_id) {
      fcm = { email: sa.client_email, key: sa.private_key.replace(/\\n/g, '\n'), project: sa.project_id, token: null, exp: 0 };
    }
  }
} catch { fcm = null; }   // malformed JSON must not take the process down

// Test seam. Google's real hosts are the defaults; test/push_persist.mjs points
// these at a local mock so the WHOLE FCM path — JWT signing, token caching,
// send shape, dead-token cleanup — is exercised without a Firebase project.
// Overriding them in production would send push tokens to a third party, so
// they are deliberately env-only and undocumented outside this comment.
const FCM_OAUTH_URL = process.env.FCM_OAUTH_URL || 'https://oauth2.googleapis.com/token';
const FCM_API_BASE = process.env.FCM_API_BASE || 'https://fcm.googleapis.com';

const b64url = (b) => Buffer.from(b).toString('base64url');

// Mint (and cache) a Google OAuth2 access token for the FCM scope.
// Single-flight guard for the OAuth mint below.
let fcmMint = null;

async function fcmAccessToken() {
  if (!fcm) return null;
  const now = Math.floor(Date.now() / 1000);
  if (fcm.token && fcm.exp - 60 > now) return fcm.token;
  // One nudge fans out across every stored subscription, and each send asks for
  // a token — so an expired cache meant a burst minted one token PER DEVICE,
  // several OAuth round-trips for a single credential. Share the in-flight mint
  // instead. The derived promise is assigned before it can settle and cleared
  // by `.finally`, so a failed mint can never latch a rejected promise in for
  // the life of the process (the shape that bit cloud.js in 8.62).
  if (!fcmMint) fcmMint = mintFcmToken().finally(() => { fcmMint = null; });
  return fcmMint;
}

async function mintFcmToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: fcm.email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claim}`), fcm.key).toString('base64url');
  const res = await fetch(FCM_OAUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${header}.${claim}.${sig}`,
    }),
  });
  if (!res.ok) throw new Error(`fcm oauth ${res.status}`);
  const j = await res.json();
  fcm.token = j.access_token;
  fcm.exp = now + (j.expires_in || 3600);
  return fcm.token;
}

// Deliver one nudge to one native device. Resolves to 'gone' when FCM says the
// token is dead, so the caller can clean the row out — the same self-cleaning
// contract the web push path has.
//
// `ttl` (seconds) becomes android.ttl, how long FCM may hold the message for an
// offline phone (design 8.4: a World Boss alert is worthless once its boss has
// spawned). Left out, the message carries no ttl at all, exactly as a turn
// nudge and a squad invite always have, so FCM keeps its own default.
async function fcmSend(token, title, body, url, tag, ttl) {
  const access = await fcmAccessToken();
  if (!access) return 'skip';
  // PASSED IN since squads. A squad invite reusing 'cc-turn' would replace
  // an unread turn alert in the shade rather than sit beside it (R13).
  const notification = { tag: String(tag || 'cc-turn') };
  const res = await fetch(`${FCM_API_BASE}/v1/projects/${fcm.project}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        data: { url: String(url || '/') },
        android: ttl === undefined
          ? { priority: 'high', notification }
          : { priority: 'high', ttl: `${ttl}s`, notification },
      },
    }),
  });
  if (res.ok) return 'ok';
  // 404 / UNREGISTERED / INVALID_ARGUMENT on the token all mean: stop trying.
  if (res.status === 404 || res.status === 400) return 'gone';
  throw new Error(`fcm send ${res.status}`);
}

// ---- Apple Push Notification service (iOS native push) -----------------------
// DIRECT to Apple, NOT through Firebase, and that was a deliberate reversal.
// @capacitor/push-notifications on iOS hands back a RAW APNs device token —
// PushNotificationsPlugin.swift hex-encodes the deviceToken Data, and there is
// not one Firebase reference anywhere in the plugin's iOS source. FCM's HTTP v1
// API accepts only FCM registration tokens, so routing iOS through Firebase
// would have meant adding the Firebase iOS SDK, a GoogleService-Info.plist and
// new Swift to the native project: a brand-new native dependency riding inside
// the first archive this project ever submits. Talking to Apple directly costs
// one more sender here and leaves the app side completely untouched.
//
// APNS_KEY holds the .p8 contents. It is a SECRET — it can push to every device
// this app is installed on. Server-side only, never in public/, never logged.
// Absent any of the three settings, iOS push degrades to a no-op and web push
// and Android FCM are unaffected.
const APNS_KEY_ID = (process.env.APNS_KEY_ID || '').trim();
const APNS_TOPIC = (process.env.APNS_TOPIC || NATIVE_APP_ID).trim();
// Test seam, same reasoning as FCM_API_BASE: push_apns.mjs points these at a
// local HTTP/2 mock so JWT signing, the request shape, the dead-token contract
// and the sandbox retry are all exercised without an Apple account.
const APNS_HOST = (process.env.APNS_HOST || 'https://api.push.apple.com').trim();
// A token minted by a DEVELOPMENT build (installed from Xcode) is only valid on
// the sandbox host, and production answers BadDeviceToken for it. Without this
// retry, every push from a locally-installed build looks like a broken sender
// and sends you hunting through the Apple portal. Set empty to disable.
const APNS_FALLBACK_HOST = (process.env.APNS_FALLBACK_HOST === undefined
  ? 'https://api.sandbox.push.apple.com' : process.env.APNS_FALLBACK_HOST).trim();

let apns = null;
if (process.env.APNS_KEY && APNS_KEY_ID && APPLE_TEAM_ID) {
  apns = {
    key: process.env.APNS_KEY.replace(/\\n/g, '\n'),   // env vars flatten newlines
    kid: APNS_KEY_ID, iss: APPLE_TEAM_ID, jwt: null, jwtAt: 0,
  };
}

function apnsJwt() {
  const now = Math.floor(Date.now() / 1000);
  // Apple REFUSES a provider token regenerated more often than once every 20
  // minutes (TooManyProviderTokenUpdates) and expires one at 60. Refresh in the
  // middle of that window; minting per-send would be rejected outright.
  if (apns.jwt && now - apns.jwtAt < 2400) return apns.jwt;
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: apns.kid }));
  const claim = b64url(JSON.stringify({ iss: apns.iss, iat: now }));
  // `dsaEncoding: 'ieee-p1363'` IS NOT OPTIONAL. node:crypto signs an EC key
  // into DER-wrapped ASN.1 by default; JWS ES256 requires the bare r||s pair,
  // 64 bytes, no wrapper. Omit it and every single push returns 403
  // InvalidProviderToken — which reads like a wrong key or a wrong team and
  // sends you to the Apple portal, not to this line.
  const sig = crypto.sign('sha256', Buffer.from(`${header}.${claim}`),
    { key: apns.key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  apns.jwt = `${header}.${claim}.${sig}`;
  apns.jwtAt = now;
  return apns.jwt;
}

// One HTTP/2 session per host, reused. Apple explicitly asks providers to keep
// connections open rather than reconnecting per notification.
const apnsSessions = new Map();
function apnsSession(host) {
  const live = apnsSessions.get(host);
  if (live && !live.closed && !live.destroyed) return live;
  const s = http2.connect(host);
  const forget = () => { if (apnsSessions.get(host) === s) apnsSessions.delete(host); };
  // An http2 session that emits 'error' with NO listener throws globally, which
  // would reach uncaughtException and shut the whole process down — every live
  // match dropped because one push failed. Same lesson as the engine timers.
  s.on('error', () => { forget(); try { s.destroy(); } catch {} });
  s.on('close', forget);
  s.on('goaway', forget);   // Apple cycles connections; reconnect next send
  s.setTimeout(600000, () => { forget(); try { s.destroy(); } catch {} });
  apnsSessions.set(host, s);
  return s;
}

function apnsRequest(host, token, payload, jwt, tag, ttl) {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = apnsSession(host).request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${jwt}`,
        'apns-topic': APNS_TOPIC,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        // Drop rather than store-and-forward. A turn nudge delivered an hour
        // late is worse than none: the turn has moved on and the notification
        // is a lie about the state of the match. Ten minutes unless the send
        // says otherwise (`ttl`, seconds): a World Boss alert expires when its
        // boss spawns (design 8.4).
        'apns-expiration': String(Math.floor(Date.now() / 1000) + (ttl === undefined ? 600 : ttl)),
        // Same intent as the Android notification tag, and the same key — one
        // pending nudge per player, replaced rather than stacked into a column
        // of them, and an invite beside it rather than over it (R13).
        'apns-collapse-id': String(tag || 'cc-turn'),
        'content-type': 'application/json',
      });
    } catch (e) { return reject(e); }
    let status = 0, body = '';
    req.setEncoding('utf8');
    req.on('response', (h) => { status = Number(h[':status']) || 0; });
    req.on('data', (c) => { if (body.length < 4096) body += c; });
    req.on('error', reject);
    req.on('end', () => resolve({ status, body }));
    req.setTimeout(10000, () => {
      try { req.close(http2.constants.NGHTTP2_CANCEL); } catch {}
      reject(new Error('apns timeout'));
    });
    req.end(payload);
  });
}

// ONLY these mean "this device is gone, delete the row". Everything else 4xx is
// a configuration or payload fault that applies to EVERY device equally — a
// wrong apns-topic answers 400 BadTopic for all of them — and the caller
// DELETES the subscription on 'gone'. Treating those as dead tokens would wipe
// every iOS subscription in the database on the first nudge after a
// misconfiguration, silently and irreversibly. Throw instead: the next turn
// retries and nothing is lost.
const APNS_DEAD = /(BadDeviceToken|Unregistered|DeviceTokenNotForTopic)/;

// Same contract as fcmSend: 'ok' | 'gone' | 'skip', throws on transient.
// `ttl` (seconds) is apnsRequest's: left out, ten minutes, as always.
async function apnsSend(token, title, body, url, tag, ttl) {
  if (!apns) return 'skip';
  const payload = JSON.stringify({
    aps: { alert: { title, body }, sound: 'default', 'thread-id': String(tag || 'cc-turn') },
    // TOP LEVEL, beside `aps` and not inside it. Capacitor surfaces every key
    // outside `aps` as notification.data, which is where the client's
    // pushNotificationActionPerformed listener reads `url` to deep-link into
    // the room. Nested inside `aps` it is simply never delivered to the app.
    url: String(url || '/'),
  });

  let r = await apnsRequest(APNS_HOST, token, payload, apnsJwt(), tag, ttl);
  // The cached provider token aged out mid-flight. Mint once and retry rather
  // than dropping a nudge every time one expires.
  if (r.status === 403 && /ExpiredProviderToken/.test(r.body)) {
    apns.jwt = null;
    r = await apnsRequest(APNS_HOST, token, payload, apnsJwt(), tag, ttl);
  }
  if (r.status === 200) return 'ok';
  if (r.status === 400 && /BadDeviceToken/.test(r.body) && APNS_FALLBACK_HOST) {
    const alt = await apnsRequest(APNS_FALLBACK_HOST, token, payload, apnsJwt(), tag, ttl);
    if (alt.status === 200) return 'ok';
    if (alt.status === 410 || APNS_DEAD.test(alt.body)) return 'gone';
    throw new Error(`apns send ${alt.status} ${alt.body.slice(0, 120)}`);
  }
  if (r.status === 410 || APNS_DEAD.test(r.body)) return 'gone';
  throw new Error(`apns send ${r.status} ${r.body.slice(0, 120)}`);
}

// ---- the build 10 push columns (design 7.6) ---------------------------------
// The World Boss migration adds four columns to push_subscriptions: nudges,
// wb_alerts, tz and quiet. The migration is applied by hand, after a deploy
// may already be running this file, so nothing may assume them: until a read
// has seen them, every push read and write is exactly today's (the nudges
// filter in pushToUser, the push-subscription sink's body, the pushPrefs
// frame). This is that read: a zero-row select naming the four, which reads
// nobody's data and which PostgREST refuses (42703) while any is missing. At
// boot, then at most once a minute until it is answered, and never again
// after that: the columns do not go away under a running process (a rollback
// of the migration is a release step, and a restart follows it).
//
// IT FOLLOWS THE COLUMNS, NOT THE WORLD BOSS'S KILL SWITCH (7.6): under
// WORLD_BOSS=off the columns are still there, and a device that declined
// nudges must still never get them. The World Boss runtime's own probe of its
// tables is a separate question with a separate answer; this flag is the one
// the push path reads.
let wbColumns = false;
let pushColumnsProbing = false;
async function probePushColumns() {
  if (wbColumns || pushColumnsProbing) return;
  pushColumnsProbing = true;
  try {
    const r = await sbRest('GET', '/push_subscriptions?select=nudges,wb_alerts,tz,quiet&limit=0');
    if (r.ok) wbColumns = true;
  } finally {
    pushColumnsProbing = false;
  }
}
if (SB_URL && SB_SECRET) {
  probePushColumns();
  const pushColumnsTimer = setInterval(() => {
    if (wbColumns) clearInterval(pushColumnsTimer);
    else probePushColumns();
  }, 60000);
  pushColumnsTimer.unref();
}

// ---- one device, one send (design 8.4) --------------------------------------
// The device-level half of every push, extracted from pushToUser when the World
// Boss's alerts became a sender that is not one account at a time: they page
// thousands of rows, keep sixteen sends in flight and count what came back, so
// each send must be a promise with an answer of its own, which pushToUser's
// fire-and-forget sends never were. pushToUser below is now a thin wrapper
// over it, with exactly the values it always sent.
//
// `row` is a stored device ({endpoint, sub, platform}, a push_subscriptions
// row; a seat's copy is one too, as a web row). The payload is the
// notification; `tag` is its collapse key on every transport (R13), the
// payload's own when the options do not name one. `ttl` (seconds) is how long
// a push service may hold it for a device that is offline: web push's TTL,
// FCM's android.ttl and APNs' apns-expiration (now + ttl). Left out, each
// transport gets exactly what a turn nudge has always had: web-push's own
// default TTL, no FCM ttl, and APNs now + 600.
//
// It answers 'ok', 'dead' (the transport says this device is gone for good:
// web push 404 or 410, FCM UNREGISTERED, APNs' narrow APNS_DEAD; the caller
// deletes the row) or 'error' (anything else: a transport this host does not
// have, a host that is no push service, a configuration fault that applies to
// every device, a timeout). Nothing it is handed and nothing it is answered
// makes it throw, so a caller that forgets a catch still cannot take the
// process down; it deletes nothing itself.
async function sendToDevice(row, payload, opts) {
  try {
    // Unpacked in here, not in the parameter list: a null there would throw
    // before this try, as a rejection the caller never expected.
    const { title, body, url, tag } = payload || {};
    const { ttl, tag: key } = opts || {};
    if (!row || typeof row !== 'object') return 'error';
    const collapse = key || tag;
    // Whole seconds, never negative: what all three transports can carry. A
    // ttl that is not a number is left out, which is today's expiry.
    const secs = Number.isFinite(ttl) ? Math.max(0, Math.floor(ttl)) : undefined;
    const platform = row.platform || 'web';
    if (platform === 'web') {
      if (!webpush || !row.sub) return 'error';
      try {
        await webPushSend(row.sub, JSON.stringify({ title, body, url, tag: collapse }), secs);
        return 'ok';
      } catch (err) {
        // A deadline, a lost connection or a refused host has no statusCode:
        // not a dead endpoint.
        return err && (err.statusCode === 404 || err.statusCode === 410) ? 'dead' : 'error';
      }
    }
    // A native row's endpoint IS its token: a raw APNs device token for iOS,
    // which goes straight to Apple and which FCM would reject; an FCM
    // registration token for Android.
    const r = platform === 'ios'
      ? await apnsSend(row.endpoint, title, body, url, collapse, secs)
      : await fcmSend(row.endpoint, title, body, url, collapse, secs);
    return r === 'ok' ? 'ok' : r === 'gone' ? 'dead' : 'error';
  } catch {
    return 'error';   // transient: the next send tries again
  }
}

// ---- one transport, two callers ---------------------------------------------
// Every device on one account, one payload, one collapse key. Extracted from
// pushNudgeAsync when squad invites became a second sender: the target
// gathering, the per-platform fan-out and the dead-endpoint DELETE are generic,
// and a second copy of them would mean a second copy of the narrow APNS_DEAD
// contract to keep in step.
//
// Each device is sent to through sendToDevice above, with no ttl, so every
// transport carries exactly the expiry a turn nudge always has.
//
// THREE THINGS ARE NOT GENERIC, so they are parameters rather than assumptions:
//   * `tag` — the collapse key (R13). See fcmSend / apnsSend.
//   * `seed` — an in-memory subscription. Only the nudge has one: it hangs off
//     the ROOM SEAT, not the account, and it is the copy that still works when
//     the persist did not land.
//   * `onDrop` — the caller's own cleanup for a dead endpoint. The Supabase
//     DELETE below is generic; clearing `pl.pushSub` belongs to the seat and to
//     nothing else, and dropping it would silently re-send to a dead endpoint
//     on every later nudge in that room.
// Never throws, and never awaits a send: a push must never delay or fail a
// game action. Resolves whether a device on a transport this host has was
// found, which is the whole of a squad invite's answer (pushSquadInvite):
// `dryRun` stops there with that answer and sends nothing, and so does an
// aborted `signal` — its caller has stopped waiting and answered without it.
const PUSH_DEVICES_MAX = 10;   // devices one push is sent to
const PUSH_ROWS_READ = 25;     // the newest rows read to find them
async function pushToUser(uid, { title, body, url, tag }, { seed = null, onDrop = null, dryRun = false, signal = null, noDelete = false } = {}) {
  // Either transport is enough to be worth trying: a web-only server (no FCM
  // key) still nudges browsers, and an FCM-only one still nudges phones.
  if (!webpush && !fcm && !apns) return false;
  const targets = new Map();   // endpoint -> { sub, platform }
  if (seed && seed.endpoint) targets.set(seed.endpoint, { sub: seed, platform: 'web' });
  if (uid && SB_SECRET) {
    try {
      // THE MOST RECENTLY SEEN ROWS, not every row. The table has no
      // per-account cap, the engine takes five subscriptions per socket and
      // any number of sockets, and an invite needs no match: uncapped, one
      // account could collect a thousand rows and make every nudge or invite
      // to it a thousand sends. last_seen_at is refreshed by every upsert, so
      // the devices still in use come first. The window is wider than the ten
      // sends below, because some rows can never be sent to (see `ready`).
      //
      // AND ONLY THE DEVICES THAT TAKE NUDGES, once there is a column to say
      // so (design 7.6, 8.1). A turn nudge and a squad invite skip a row with
      // nudges = false from the moment the build 10 migration's columns exist,
      // so a device that turned nudges off, or opted in to World Boss alerts
      // alone, is never sent one. NOT BEFORE THEM: PostgREST refuses a filter
      // on a column it does not have, this read would fail inside its catch,
      // and every stored-row turn nudge and squad invite would silently stop.
      // So the filter follows the column probe (wbColumns, above), never the
      // World Boss's kill switch: with the columns present it stays on under
      // WORLD_BOSS=off, so a device that declined nudges never gets them.
      const rows = await sbAdmin('GET',
        `/push_subscriptions?user_id=eq.${encodeURIComponent(uid)}&select=endpoint,sub,platform`
        + `${wbColumns === true ? '&nudges=is.true' : ''}`
        + `&order=last_seen_at.desc&limit=${PUSH_ROWS_READ}`);
      for (const r of rows || []) {
        if (r.endpoint) targets.set(r.endpoint, { sub: r.sub, platform: r.platform || 'web' });
      }
    } catch { /* the in-memory sub still gets its chance */ }
  }
  // A device counts only on a transport this host has: a web row needs the
  // VAPID keys, an iOS token APNs, an Android token FCM. A web device counts
  // only at a push service's host, judged on sub.endpoint, the URL webPushSend
  // requests — not the map key, which for a stored row need not match it. A
  // refused one is not counted, not sent to and not deleted (webPushGate).
  // THEN the ten: a row that cannot be sent to takes none of their places, or
  // ten refused or transport-less rows (never deleted) would silence every
  // real device behind them. The seed, when usable, is first.
  const ready = [...targets].filter(([, t]) =>
    (t.platform === 'web' ? webpush && t.sub && webPushGate(t.sub.endpoint) : t.platform === 'ios' ? apns : fcm))
    .slice(0, PUSH_DEVICES_MAX);
  // AFTER the read, before any send, and read rather than listened for: an
  // 'abort' listener that throws is an uncaughtException, which is shutdown.
  if (!ready.length || (signal && signal.aborted)) return false;
  if (dryRun) return true;

  const drop = (endpoint) => {
    // The caller's half FIRST: a throw out of it must not cost the DELETE.
    if (onDrop) { try { onDrop(endpoint); } catch { /* the store half still runs */ } }
    // `noDelete`: a squad invite's sends clean nothing (see pushSquadInvite).
    if (SB_SECRET && !noDelete) {
      sbAdmin('DELETE', `/push_subscriptions?endpoint=eq.${encodeURIComponent(endpoint)}`).catch(() => {});
    }
  };

  const sendAll = () => {
    for (const [endpoint, { sub, platform }] of ready) {
      // Only 'dead' deletes: a deadline, a lost connection or a fault that
      // applies to every device is 'error', and the next send tries again.
      sendToDevice({ endpoint, sub, platform }, { title, body, url, tag })
        .then((r) => { if (r === 'dead') drop(endpoint); })
        .catch(() => {});
    }
  };
  // SENT ON THE NEXT TURN OF THE EVENT LOOP, after the caller has used this
  // answer: a real invite is then answered where a dropped one is — the same
  // read, the same path — and not after the encryption and signing above.
  // Only the ANSWER is matched. What follows it happens for a real invite
  // alone: that encryption and signing, and the DELETE of a dead endpoint,
  // which can turn the next answer for the same friend from 'push' to 'none'.
  // An inviter who times the frames after an invite, or invites again, could
  // tell the two apart over many tries: inference by probing, accepted under
  // D-BLOCK-2 A.
  new Promise((go) => setImmediate(go)).then(sendAll).catch(() => {});
  return true;
}

// Nudge every device the player has, not just the one that subscribed in this
// room's lifetime: the in-memory sub (if any) plus every persisted sub for
// the account. A push endpoint answering 404/410 is dead — drop it from both
// stores so the lists self-clean (ISSUE-002's cleanup requirement).
function pushNudge(room, seat) { pushNudgeAsync(room, seat).catch(() => {}); }
async function pushNudgeAsync(room, seat) {
  const pl = room.players[seat];
  if (!pl || pl.bot || pl.connected) return;
  const opp = room.players.find((p, i) => p && i !== seat && !p.bot);
  // The live socket first; the identity the engine carried over at disconnect
  // second — the disconnect case is precisely when a nudge matters.
  const uid = (pl.ws && pl.ws.userId) || pl.userId;
  await pushToUser(uid, {
    title: 'Cannons & Canyons — your move',
    body: opp ? `${opp.name} has taken their shot. Your turn.` : 'Your turn is up.',
    url: `/?room=${room.code}`,
    tag: 'cc-turn',
  }, {
    seed: pl.pushSub,
    onDrop: (endpoint) => { if (pl.pushSub && pl.pushSub.endpoint === endpoint) pl.pushSub = null; },
  });
}

// A squad invite to a friend with no live socket: server/social.js's pushInvite
// seam (design 4.4). Same transport as the nudge, its own copy, and
// DELIBERATELY its own collapse key (R13) — per squad, so invites from two
// squads sit side by side while a second invite from the SAME squad replaces
// the first rather than stacking.
//
// The contract is the seam's (see the comment above createSocial): true when
// one of the invitee's devices is on a transport this host has — the one
// subscription read, the sends NOT awaited, because the inviter is waiting on
// the answer. `dryRun` is a dropped invite (D-BLOCK 4): the same read and the
// same answer, nothing sent. `signal` is aborted once the inviter has been
// answered 'none', and nothing may be sent after that.
//
// AN INVITE NEVER DELETES A DEVICE (D-PUSH-1 Q). A real invite used to DELETE
// every endpoint that answered dead, and a dropped one sends nothing, so it
// deleted nothing: for a friend whose only device was dead, a second invite
// then answered 'none' after a real one and 'push' after a dropped one, and
// those two frames named a block between two other players. Only turn nudges
// clean dead rows now, so both leave the store as they found it.
async function pushSquadInvite(toUserId, { code, from, size, max }, { dryRun = false, signal = null } = {}) {
  // `from` is displayName()'s, and null is legitimate — an unprovable name
  // keeps its invite everywhere else, so it keeps it here. 'A player' is
  // app.js's own in-sentence fallback for a missing name.
  const who = (typeof from === 'string' && from) ? from : 'A player';
  return pushToUser(toUserId, {
    title: 'Cannons & Canyons — squad invite',
    body: `${who} invites you to their squad (${size} of ${max}).`,
    url: `/?squad=${code}`,
    tag: `cc-squad-${code}`,
  }, { dryRun, signal, noDelete: true });
}

// The one capability the engine cannot have: sending a push needs the VAPID keys
// and the Node library above. Injected rather than imported so the browser copy
// of the engine simply keeps its no-op default.
setPushNudge(pushNudge);

// A timer callback inside the engine that throws no longer reaches
// 'uncaughtException' (which would shut the process down and destroy every live
// match). It is contained to its own room instead — but containment without
// visibility is how a room silently stops advancing and nobody ever finds out,
// so route the fault to the same table every other server fault lands in.
// Throttled, for the same reason the capacity sink below is: a fault that
// repeats — a per-frame timer, or many rooms hitting one bad input at once —
// would otherwise turn one defect into a sustained write storm against a
// free-plan database, on the very table real client crashes land in. Defence in
// depth: safeInterval now disarms a throwing interval at the source, and this
// caps whatever still gets through.
let lastFaultReport = 0;
let suppressedFaults = 0;
setFaultSink((err) => {
  const now = Date.now();
  if (now - lastFaultReport < 60000) { suppressedFaults += 1; return; }
  lastFaultReport = now;
  const note = suppressedFaults ? ` (+${suppressedFaults} suppressed in the last minute)` : '';
  suppressedFaults = 0;
  reportServerError('engineTimer' + note, err);
});

// Room capacity refusals were invisible server-side (RISK-014's residual): the
// player was told the server was full and nothing recorded that it had happened.
// Reported at most once a minute — at the cap this fires on every single attempt,
// and a refusal storm turning into a report storm would be a self-inflicted
// outage on the very endpoint meant to diagnose it.
// The match ledger (RISK-004 steps 1-2). Best-effort and fire-and-forget, in the
// same shape as the push sinks: a ledger write must never be able to affect a
// live match, and a failure here must never propagate back into the engine.
//
// A failed write IS counted, though — silently losing the evidence base for
// entitlement is precisely the class of blindness that cost this project nine
// batches with ISSUE-035, and `errorsDropped` exists because of it.
let ledgerDropped = 0;
setMatchSink((r) => {
  if (!SB_SECRET) return;
  // ONE ACCOUNT ON TWO SEATS IS NOT A MATCH. Two tabs of one account can
  // create a duel in one and join it by code from the other, and the engine
  // lets them play; recorded, that is the account winning against itself,
  // on the one table earnings will ever be derived from. `players` holds one
  // entry per human seat that proved an account, so a repeat in it is two
  // seats sharing one. Nothing is written, not even a pared-down solo row:
  // a win nobody else took part in is no evidence of anything.
  const seated = Array.isArray(r.players) ? r.players.map((p) => String(p).trim().toLowerCase()) : [];
  if (new Set(seated).size !== seated.length) return;
  sbAdmin('POST', '/match_results', {
    mode: r.mode,
    players: r.players || [],
    player_count: r.playerCount,
    vs_bot: !!r.vsBot,
    winner_seat: r.winnerSeat,
    winner_user: r.winnerUser,
    golf: r.golf,
  }, 'return=minimal').catch(() => { ledgerDropped += 1; });
});

let lastCapacityReport = 0;
setCapacitySink((live, cap) => {
  const now = Date.now();
  if (now - lastCapacityReport < 60000) return;
  lastCapacityReport = now;
  console.error(`[capacity] room creation REFUSED — ${live}/${cap} rooms in memory`);
  reportServerError('capacity', new Error(`room creation refused at ${live}/${cap} rooms`));
});

// ---- Account deletion (ADR-003; a hard store requirement on both platforms) --
// GoTrue has no self-serve delete, so this host brokers it: verify the
// caller's own access token, then delete that user with the secret key. The
// FK cascade wipes profiles and push_subscriptions with the auth row. Same
// verify-then-privileged pattern as the push sinks; degrades to 503 without
// env. The global limiter is deliberately crude — deletion is rare, and the
// cap's job is only to stop a junk-token flood from turning this endpoint
// into a relay that hammers GoTrue.
let delTokens = 10;
setInterval(() => { delTokens = Math.min(10, delTokens + 1); }, 6000).unref();

async function accountDelete(req, res, cors) {
  const json = (code, obj) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...cors });
    res.end(JSON.stringify(obj));
  };
  if (!SB_URL || !SB_PUB || !SB_SECRET) return json(503, { error: 'accounts are not enabled on this server' });

  // A request carrying no credential at all cannot become a GoTrue relay, so it
  // must not touch the budget. Previously the token was spent BEFORE the header
  // was even read (`delTokens -= 1` preceded it), which meant ten header-less
  // requests emptied the bucket and one every six seconds held it at zero —
  // denying real players the deletion that `delete-account.html` promises
  // happens "immediately and permanently" and that both stores require in-app.
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return json(401, { error: 'invalid or expired session' });

  // The budget gates the RELAY, which is what the cap is for. It is spent only
  // when verification FAILS: a genuine deletion now costs nothing, so ordinary
  // use can never exhaust the endpoint for anyone else.
  //
  // HONEST RESIDUAL: a flood of well-formed-but-invalid tokens still drains the
  // budget and blocks everyone, because telling that flood apart from a real
  // player needs per-client identity — and this server deliberately keeps none
  // (see the /errors note; privacy.html promises no IP is stored). Closing that
  // is an owner decision, not an oversight.
  // SPEND BEFORE THE AWAIT. Checking here and decrementing after
  // `sbUserFromToken` put a network round-trip between the two, so N concurrent
  // junk tokens all passed this line and all decremented afterwards: the counter
  // went arbitrarily NEGATIVE (measured: 15 concurrent junk requests left it at
  // -5 and denied real deletions for 36 s; the relationship is linear, so ~10k
  // requests buys about 17 hours). It also meant the cap no longer capped the
  // relay — 300 concurrent junk tokens produced 300 verifications against GoTrue
  // instead of 10. Both are worse than the drained-bucket residual documented
  // below, and both were introduced by moving the spend.
  if (delTokens < 1) return json(429, { error: 'try again shortly' });
  delTokens -= 1;
  const uid = await sbUserFromToken(token);
  // A genuine deletion still costs nothing: refund once the token proves valid,
  // which keeps ordinary use from ever exhausting the endpoint for anyone else.
  if (uid) delTokens = Math.min(10, delTokens + 1);
  if (!uid) return json(401, { error: 'invalid or expired session' });
  try {
    const del = await fetch(`${SB_URL}/auth/v1/admin/users/${encodeURIComponent(uid)}`, {
      method: 'DELETE',
      headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
    });
    // 404 = already gone (a retry after a dropped response) — that IS success.
    if (!del.ok && del.status !== 404) return json(502, { error: 'deletion failed upstream' });
    // THE ACCOUNT'S LIVE SOCKETS BECOME NOBODY, NOW. Nothing re-verifies a
    // socket after its hello, so without this every open socket of the
    // deleted account kept ws.userId and went on acting as it: in its squad,
    // at the social gates, on every write (each then failing on a foreign
    // key). Each is made exactly what a sign-out makes it — helloSink's null
    // branch: presence and squad rows first (onClose), the generation bumped
    // so a later hello already in flight on it cannot put the identity back,
    // then the fields cleared. Compared case-blind, the way the social layer
    // reads ids. RESIDUAL: a socket whose FIRST hello GoTrue answered before
    // the delete, and that lands after it, is not known to be this account
    // yet and is not reached; any later hello with the token fails.
    const gone = String(uid).trim().toLowerCase();
    for (const c of wss.clients) {
      if (c.userId && String(c.userId).trim().toLowerCase() === gone) helloSink(c, null);
    }
    json(200, { ok: true });
  } catch { json(502, { error: 'deletion failed upstream' }); }
}

// ---- Crash / error reports (ISSUE-006) ---------------------------------------
// Unauthenticated on purpose: crash reporting must work precisely when
// everything else (auth included) is broken. The defences are caps, not
// identity: a global rate bucket, an 8KB body ceiling, hard field truncation,
// and a 204 regardless of outcome so the endpoint leaks nothing. No IP and no
// account id are ever stored — privacy.html promises exactly that.
let errTokens = 30;
setInterval(() => { errTokens = Math.min(30, errTokens + 1); }, 2000).unref();

// RESERVE BUCKET (2026-08-22, owner decision). The single bucket above could be
// drained by one source and held at zero, after which every genuine crash report
// was dropped with a 204 — indistinguishable from "no crashes", which is the
// exact blindness this endpoint exists to remove.
//
// The obvious fix is a per-IP limit. It is deliberately NOT used: privacy.html
// promises "no IP addresses against your account or your crash reports", and that
// promise is worth more than the marginal protection.
//
// So: a second, slower bucket that only a message we have NOT SEEN RECENTLY can
// spend. This is aimed at the realistic failure — one build crash-looping and
// repeating the SAME message thousands of times, which is what actually exhausts
// a shared bucket in practice. That flood cannot touch the reserve at all, so
// unrelated players' first-time crashes still get through.
//
// HONEST LIMIT, stated rather than implied: an attacker who randomises the
// message text can still spend the reserve, and without identity nothing here can
// stop that. What it cannot do any more is go UNNOTICED — see errDropped below.
let errReserve = 6;
setInterval(() => { errReserve = Math.min(6, errReserve + 1); }, 10000).unref();

// Seen-message memory for the novelty test. Bounded in both directions: at most
// SEEN_MAX entries, each forgotten after SEEN_TTL, so it cannot grow unboundedly
// and a message stops being "old news" once the incident is over.
const SEEN_TTL = 10 * 60 * 1000;
const SEEN_MAX = 300;
const seenErrors = new Map();          // message -> last seen ms
function isNovelError(msg) {
  const now = Date.now();
  if (seenErrors.size > SEEN_MAX) {
    for (const [k, t] of seenErrors) { if (now - t > SEEN_TTL) seenErrors.delete(k); }
    while (seenErrors.size > SEEN_MAX) seenErrors.delete(seenErrors.keys().next().value);
  }
  const last = seenErrors.get(msg);
  // Delete before set. Map.set on an EXISTING key keeps its original position, so
  // the eviction below was FIFO by first insertion, not LRU: a constantly-repeated
  // message kept its early slot and was evicted while colder newer entries
  // survived — after which it counted as novel again and could spend the reserve,
  // exactly inverting the point of the reserve. Measured: a message seen 3,000
  // times was judged novel 10 times; with this line, once.
  seenErrors.delete(msg);
  seenErrors.set(msg, now);
  return last === undefined || now - last > SEEN_TTL;
}

// BEING BLIND MUST NOT LOOK LIKE BEING HEALTHY. Every dropped report is counted
// and surfaced on /health, so "zero errors" can be told apart from "the limiter
// ate them". That distinction is the whole lesson of ISSUE-035.
let errDropped = 0;

function ingestError(req, res, cors) {
  const done = () => { res.writeHead(204, cors); res.end(); };
  // Fast path spends the main bucket. Otherwise the reserve may still admit this
  // report — but only if it survives the novelty test after the body is read, and
  // only while the reserve has a token, so a drained main bucket cannot turn into
  // unlimited body parsing.
  let useReserve = false;
  if (errTokens >= 1) {
    errTokens -= 1;
  } else if (errReserve >= 1) {
    // Spend HERE, at the gate. Deducting at end-of-body meant every request whose
    // body had not yet arrived passed this same test before any of them
    // decremented — and the refill has a ceiling but no floor, so the counter went
    // arbitrarily negative. Measured: 120 novel reports admitted against a cap of
    // 6, purely because head and body arrived in separate writes, which is
    // ordinary on mobile networks. Spending at the gate also means a malformed or
    // repeated body can no longer get a free 8 KB read and JSON.parse.
    errReserve -= 1;
    useReserve = true;
  } else {
    errDropped += 1;
    return done();
  }
  // Collect Buffers and decode ONCE at the end. `body += chunk` decodes each
  // chunk on its own, so a multi-byte UTF-8 character straddling a chunk
  // boundary is torn into replacement characters — and crash text, which is
  // where non-ASCII actually turns up (curly quotes, accented identifiers,
  // non-English messages), is exactly what this endpoint carries. The cap is
  // counted in BYTES for the same reason: string length is not wire size.
  const chunks = [];
  let size = 0;
  let dead = false;
  req.on('data', (c) => {
    size += c.length;
    if (size > 8192) { dead = true; errDropped += 1; try { req.destroy(); } catch {} done(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    if (dead) return;
    try {
      const body = Buffer.concat(chunks).toString('utf8');
      const j = JSON.parse(body || '{}');
      const s = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null);
      const row = {
        side: 'client',
        message: s(j.message, 500) || 'unknown error',
        stack: s(j.stack, 4000),
        source: s(j.source, 300),
        version: s(j.version, 40),
        platform: s(j.platform, 200),
      };
      // Reserve admission: a repeat of something already seen is dropped here,
      // which is what keeps a single crash-looping build from consuming it.
      if (useReserve) {
        // Refund a repeat: the token was taken at the gate, and a message we have
        // already seen was never entitled to it.
        if (!isNovelError(row.message)) { errReserve += 1; errDropped += 1; return done(); }
      } else {
        isNovelError(row.message);          // keep the memory warm on the fast path
      }
      if (SB_SECRET) {
        // Count the DATABASE loss too. Swallowing this meant a grant, RLS or schema
        // fault on error_reports destroyed every report while errorsDropped stayed
        // 0 and every /health signal read green — 25 reports in, 25 destroyed,
        // nothing anywhere. That is the precise blindness this counter exists to
        // remove, reinstated by a different route.
        sbAdmin('POST', '/error_reports', row, 'return=minimal').catch(() => { errDropped += 1; });
      } else {
        console.error('[client-error]', row.message, row.source || '');
      }
    } catch { errDropped += 1; /* malformed body: drop */ }
    done();
  });
}

// Server-side faults land in the same table, so one query shows both halves.
function reportServerError(kind, err) {
  if (!SB_SECRET) return;
  const msg = err && err.message ? err.message : String(err);
  sbAdmin('POST', '/error_reports', {
    side: 'server',
    message: `${kind}: ${msg}`.slice(0, 500),
    stack: err && err.stack ? String(err.stack).slice(0, 4000) : null,
    version: process.env.RENDER_GIT_COMMIT ? String(process.env.RENDER_GIT_COMMIT).slice(0, 40) : null,
    platform: `node ${process.version}`,
  }, 'return=minimal').catch(() => {});
}

// Retention is a promise in privacy.html, so it is enforced here: a daily
// sweep deletes reports older than 30 days. unref'd — housekeeping must never
// hold the process open.
if (SB_SECRET) {
  const sweep = () => {
    const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    sbAdmin('DELETE', `/error_reports?created_at=lt.${encodeURIComponent(cutoff)}`).catch(() => {});
  };
  setTimeout(sweep, 60 * 1000).unref();                       // shortly after boot
  setInterval(sweep, 24 * 60 * 60 * 1000).unref();            // then daily
}

// ---- Health / readiness (batch 8.58) -----------------------------------------
// This exists because a real failure hid for nine batches. Push-subscription
// persistence (8.48) was verified only against a mock; in production every
// upsert was silently dropped because the server could not verify a player's
// token — one wrong Supabase env var — and NOTHING said so. The sink is
// best-effort by design, so it swallowed the error exactly as written.
//
// So: report readiness, out loud at boot and on demand here. No secrets, no
// URLs, no key prefixes — booleans and one probe result. `supabase` is the one
// that matters: 'ok' means this server can actually verify a player token,
// which is the precondition for cloud saves, push persistence and deletion.
// TWO keys, two jobs, two ways to be wrong — and the first version of this
// check only tested one of them. With a correct publishable key and a stale
// SECRET key, everything a player does directly (sign-in, cloud save) works
// while everything the SERVER does on their behalf (push storage, deletion,
// crash reports) fails silently. That is exactly the state production was found
// in, one fix after the URL. Both are probed now.
let supabaseHealth = 'unchecked';        // auth/client path: publishable key
let supabaseAdminHealth = 'unchecked';   // privileged path: secret key
let supabaseSocialHealth = 'unchecked';  // phase 6 tables + profiles columns: the MIGRATION
let supabaseNamesHealth = 'unchecked';   // round 3's name_reservations: ITS migration
let lastHealthCheck = 0;                 // re-probe throttle, see the /health route
// THE VERDICT RULE FOR A SET OF PROBES, IN ONE PLACE.
//
// It lives here as one function because it shipped as two near-copies that
// disagreed, and the disagreement is the bug: the admin verdict collapsed EVERY
// non-2xx into 'bad_secret_key' — a 500, a 503, a 429, a 404, a 403 — while the
// social verdict, written later, discriminated 404/400 and then collapsed the
// rest exactly the same way. Only a 401 means the key is wrong. Observed live on
// 2026-09-21: one probe read 'bad_secret_key' on a process whose key had not
// changed (same uptime, no restart), and eleven samples over the next minutes
// all read 'ok'. It was a transient upstream failure reported as a credential
// failure — and the deploy procedure tells the owner to read these fields and
// act on them at the exact moment boot probes run into connection churn.
//
// Returns a CATEGORY. Each caller says it in its own field's words, because a
// 404 means "the hand-applied migration is not there yet" for the phase 6
// tables, "this privileged table is not there" for the other two, and "the URL
// is wrong" for the auth endpoint, which is not a table at all.
//
// PRECEDENCE IS DELIBERATE — ok, then 401, then 404/400, then 5xx/429:
//   - 401 first: it is the only status here that means the secret itself is
//     refused, and it is the only verdict that asks the owner to change one. If
//     one probe is refused and another is merely having a bad second, the
//     refusal is the actionable truth. It also makes the other answers
//     untrustworthy — you cannot tell whether a table exists through a key that
//     is not allowed to look.
//   - 404/400 above 5xx/429: PostgREST answers exactly that for a relation or
//     column missing from its schema cache, and that answer is DURABLE — it will
//     still be 404 in a minute, where a 503 will not. supabaseSocial's
//     'migration_missing' is the single field the ship procedure reads to decide
//     the hand-applied migration landed, so letting one coincident blip mask it
//     would blind that gate. This also keeps today's behaviour byte for byte:
//     the old expression already reported migration_missing for a 404 mixed
//     with anything else.
//   - anything else — a 403 from a grant or an RLS fault, a 3xx, an oddity —
//     stays with the key. That is the conservative answer and it is the one that
//     shipped; this change narrows what gets blamed on the key, it does not
//     widen what gets excused.
function probeVerdict(responses) {
  if (responses.every((r) => r.ok)) return 'ok';
  if (responses.some((r) => r.status === 401)) return 'bad_key';
  if (responses.some((r) => r.status === 404 || r.status === 400)) return 'schema';
  if (responses.some((r) => r.status >= 500 || r.status === 429)) return 'upstream';
  return 'bad_key';
}
async function checkSupabase() {
  if (!SB_URL || !SB_PUB || !SB_SECRET) {
    supabaseHealth = supabaseAdminHealth = supabaseSocialHealth = supabaseNamesHealth = 'unconfigured';
    return supabaseHealth;
  }
  try {
    // /auth/v1/health is the endpoint that actually DISCRIMINATES: with a valid
    // apikey it answers 200, with a wrong one 401. (/auth/v1/user does not —
    // it answers 401 either way when there is no user token, which is exactly
    // the false negative this check was written wrong with the first time.)
    const res = await fetch(`${SB_URL}/auth/v1/health`, { headers: { apikey: SB_PUB } });
    // A 404 here IS a URL fault — /auth/v1/health is a fixed endpoint, not a
    // table — so 'schema' keeps the existing word. Only 5xx/429 is carved out.
    const v = probeVerdict([res]);
    supabaseHealth = v === 'ok' ? 'ok' : v === 'upstream' ? 'upstream_error' : 'bad_key_or_url';
  } catch { supabaseHealth = 'unreachable'; }
  try {
    // A zero-row read of a table whose RLS has NO policies: only a key that
    // bypasses RLS gets 200, so this proves the secret key without returning
    // any data or writing anything.
    // Probe BOTH privileged tables, and report the worse result. Watching only
    // push_subscriptions meant a grant, RLS or schema fault confined to
    // error_reports was invisible to every signal the server emits — while that
    // is the table crash reporting depends on, and its insert path swallows
    // failures. A zero-row select proves the secret key and the table's
    // reachability without reading a single user's data.
    const probes = await Promise.all([
      fetch(`${SB_URL}/rest/v1/push_subscriptions?select=id&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${SB_URL}/rest/v1/error_reports?select=id&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
    ]);
    // 'tables_missing' names the TABLE, not the key: these two are created by the
    // base migration, so a 404 here is a schema fault on this project and no
    // amount of rotating SUPABASE_SECRET_KEY will move it.
    const v = probeVerdict(probes);
    supabaseAdminHealth = v === 'ok' ? 'ok'
      : v === 'upstream' ? 'upstream_error'
      : v === 'schema' ? 'tables_missing'
      : 'bad_secret_key';
  } catch { supabaseAdminHealth = 'unreachable'; }
  try {
    // Phase 6's tables, probed SEPARATELY from the two above and not folded into
    // supabaseAdminHealth. They are equally service-key only, but they can fail
    // in a way the others cannot: the migration that creates them is applied BY
    // HAND, so between a deploy and that migration the tables are simply absent.
    // Folded in, that reads 'bad_secret_key' and sends whoever is on call to
    // rotate a key that is perfectly fine. PostgREST answers 404 for a table it
    // cannot find in its schema cache, and that deserves a different word.
    //
    // EVERY new table is probed, not one of them, for exactly the reason written
    // above the block above: watching push_subscriptions alone made a fault
    // confined to error_reports invisible to every signal this server emits.
    //
    // The profiles probe names the three NEW COLUMNS rather than id, because an
    // unknown column is a 400 — so that one request proves the column half of
    // the migration landed as well as the table half, and the owner has one
    // field to look at instead of a checklist.
    const social = await Promise.all([
      fetch(`${SB_URL}/rest/v1/profiles?select=friend_code,callsign_key,callsign_set_at&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${SB_URL}/rest/v1/friendships?select=user_a&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${SB_URL}/rest/v1/friend_requests?select=id&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${SB_URL}/rest/v1/blocks?select=blocker&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
      fetch(`${SB_URL}/rest/v1/name_reports?select=id&limit=0`, {
        headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
        signal: AbortSignal.timeout(8000),
      }),
    ]);
    // 'migration_missing' is unchanged and load-bearing: it is what the ship
    // procedure reads to decide the hand-applied migration landed, and the
    // precedence above keeps a coincident 5xx from masking it.
    const v = probeVerdict(social);
    supabaseSocialHealth = v === 'ok' ? 'ok'
      : v === 'upstream' ? 'upstream_error'
      : v === 'schema' ? 'migration_missing'
      : 'bad_secret_key';
  } catch { supabaseSocialHealth = 'unreachable'; }
  try {
    // ROUND 3'S TABLE, name_reservations, ON ITS OWN FIELD for the reason the
    // phase 6 group has one: its migration is applied by hand, and until it is
    // the server runs with the old name rules (server/reservations.js), which
    // is a state to report, not a fault in any key. Every column is named, so
    // a table that exists with the wrong shape is a 400 and reads
    // 'migration_missing' too. A zero-row read: no player's row is returned.
    // `reused` (the prune's column, round 3 fix) is named with the rest, so a
    // table made from an earlier draft of the migration reads as missing.
    const r = await fetch(`${SB_URL}/rest/v1/name_reservations?select=id,name,name_key,secret_hash,user_id,linked,created_at,last_seen_at,reused&limit=0`, {
      headers: { apikey: SB_SECRET, Authorization: `Bearer ${SB_SECRET}` },
      signal: AbortSignal.timeout(8000),
    });
    const v = probeVerdict([r]);
    supabaseNamesHealth = v === 'ok' ? 'ok'
      : v === 'upstream' ? 'upstream_error'
      : v === 'schema' ? 'migration_missing'
      : 'bad_secret_key';
  } catch { supabaseNamesHealth = 'unreachable'; }
  return supabaseHealth;
}
checkSupabase().then(() => {
  const line = `[boot] supabase=${supabaseHealth} supabaseAdmin=${supabaseAdminHealth}`
    + ` supabaseSocial=${supabaseSocialHealth} supabaseNames=${supabaseNamesHealth}`
    + ` webpush=${!!webpush} fcm=${!!fcm}`;
  // 'unconfigured' is the NORMAL state for local dev and CI, which have no
  // Supabase env by design — shouting there would train everyone to ignore
  // this line, which is precisely the failure being fixed. The states that
  // mean something is WIRED WRONG get stderr and an instruction naming the
  // variable to check, because "supabase is broken" cost two round trips.
  //
  // 'upstream_error' is the one state here that names NO variable to change.
  // Supabase answered with a fault of its own — 5xx or 429 — which a boot probe
  // is unusually likely to catch, because a deploy restarts this process and the
  // probes fire into the connection churn that follows. Telling the reader to go
  // and check a secret key at that moment sends them hunting for a fault that
  // will not reproduce; the honest instruction is to look again.
  const bad = [];
  if (supabaseHealth !== 'ok' && supabaseHealth !== 'unconfigured') {
    bad.push(supabaseHealth === 'upstream_error'
      ? 'SIGN-IN/CLOUD SAVES could not be verified: Supabase answered with an error of its own. Nothing here needs changing — read /health again in a minute'
      : 'SIGN-IN/CLOUD SAVES are broken: check SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY');
  }
  if (supabaseAdminHealth !== 'ok' && supabaseAdminHealth !== 'unconfigured') {
    bad.push(supabaseAdminHealth === 'upstream_error'
      ? 'PUSH STORAGE/ACCOUNT DELETION/CRASH REPORTS could not be verified: Supabase answered with an error of its own. Nothing here needs changing — read /health again in a minute'
      : supabaseAdminHealth === 'tables_missing'
        ? 'PUSH STORAGE/ACCOUNT DELETION/CRASH REPORTS are broken: push_subscriptions and/or error_reports are missing from this project'
        : 'PUSH STORAGE/ACCOUNT DELETION/CRASH REPORTS are broken: check SUPABASE_SECRET_KEY');
  }
  if (supabaseSocialHealth !== 'ok' && supabaseSocialHealth !== 'unconfigured') {
    bad.push(supabaseSocialHealth === 'migration_missing'
      ? 'FRIENDS/CALLSIGNS are dead: the phase 6 migration has not been applied to this project'
      : supabaseSocialHealth === 'upstream_error'
        ? 'FRIENDS/CALLSIGNS could not be verified: Supabase answered with an error of its own. Nothing here needs changing — read /health again in a minute'
        : 'FRIENDS/CALLSIGNS are dead: check SUPABASE_SECRET_KEY and the phase 6 tables');
  }
  // NOT A FAULT BEFORE THE OWNER APPLIES IT: unique names are simply off and
  // the old rules run, which this line says in those words.
  if (supabaseNamesHealth !== 'ok' && supabaseNamesHealth !== 'unconfigured') {
    bad.push(supabaseNamesHealth === 'migration_missing'
      ? 'UNIQUE NAMES are off: the name reservations migration has not been applied to this project (the old name rules apply until it is)'
      : supabaseNamesHealth === 'upstream_error'
        ? 'UNIQUE NAMES could not be verified: Supabase answered with an error of its own. Nothing here needs changing — read /health again in a minute'
        : 'UNIQUE NAMES are off: check SUPABASE_SECRET_KEY and the name_reservations table');
  }
  if (!bad.length) console.log(line);
  else console.error(`${line}\n       <-- ${bad.join('\n       <-- ')}`);
});

// /health's worldBoss. ONE READING IS CHANGED, and only toward refusing a
// deploy (S17's finding): until the schedule's first read has landed, a World
// Boss that is on says scheduled with no next spawn, and its freeze is false
// only because nothing is in hand yet. Read as it stands that is "no fight
// due", which a push could act on while a spawn is minutes away. On a running
// server a scheduled World Boss always has the next day's row, so no next
// spawn there means the schedule is not known, and the freeze says so (true).
function worldBossHealth() {
  if (!worldBoss) return null;
  const h = worldBoss.health();
  if (h.state === 'scheduled' && h.nextSpawnAt === null) h.freeze = true;
  return h;
}

const server = http.createServer((req, res) => {
  // EVERY request is wrapped. A synchronous throw in here reaches
  // 'uncaughtException', whose handler shuts the process down — so before
  // batch 8.61 a single `GET /%` killed the server and every live match with
  // it. Verified: the process exited, remotely, from one unauthenticated
  // request. Two ways in, both fixed below, but the wrapper is the real
  // guarantee: no future edit in this handler can take the game down.
  try {
    handleRequest(req, res);
  } catch (err) {
    reportServerError('request', err);
    try { if (!res.headersSent) res.writeHead(400); res.end(); } catch {}
  }
});

// Security response headers. None of these were served before 2026-08-18: a
// live check returned only date, content-type, cf-*, rndr-id, server, vary and
// alt-svc. That matters more here than on a typical site because the Supabase
// session — REFRESH TOKEN INCLUDED — lives in localStorage on this origin
// (cloud.js), and this is a mobile game played on public Wi-Fi. Without HSTS
// there is one plaintext hop in which a hostile network can serve script on the
// real origin and walk away with the account, cloud saves and /account/delete.
//
// The CSP is unusually strict because the page earns it: index.html has zero
// inline <script>, zero inline <style>, zero on* handlers, and app.js contains
// no eval or new Function — verified, not assumed. The one concession is
// 'unsafe-inline' for STYLE only (a single style= attribute), which does not
// carry the script-execution risk that makes the directive notorious.
//
// connect-src is built from SB_URL rather than hardcoded, so a project move
// cannot silently leave the client unable to reach its own backend.
// connect-src must cover the origin the CLIENT will actually call, which is not
// necessarily the one this process has in its env. `public/config.js` hardcodes
// CC_SUPABASE_URL for the browser; the server reads SUPABASE_URL. When the two
// disagree the CSP silently refuses the client's own backend — and running the
// server locally per README (no SUPABASE_URL set) did exactly that: multiplayer
// kept working, because same-origin ws is covered by 'self', while sign-in, cloud
// save, profile sync and account deletion were all blocked with nothing in the
// server log. The nastier variant is an env pointing at a DIFFERENT working
// project: /health then reports supabase:"ok" while every browser is refused.
//
// So take the union, and say so loudly on mismatch rather than leaving it to be
// discovered in a console somewhere.
const CONNECT_ORIGINS = (() => {
  const out = new Set();
  if (SB_URL) out.add(SB_URL);
  let clientOrigin = '';
  try {
    const cfg = fs.readFileSync(path.join(__dirname, 'public', 'config.js'), 'utf8');
    const m = cfg.match(/CC_SUPABASE_URL\s*=\s*['"]([^'"]+)['"]/);
    if (m) { clientOrigin = m[1].replace(/\/+$/, ''); out.add(clientOrigin); }
  } catch { /* no config.js: fall back to the env alone */ }
  if (clientOrigin && SB_URL && clientOrigin !== SB_URL.replace(/\/+$/, '')) {
    console.error(`[csp] WARNING: public/config.js points the browser at ${clientOrigin} `
      + `but SUPABASE_URL is ${SB_URL}. Both are allowed by connect-src, but /health `
      + `reports on the SERVER's origin only — it cannot tell you the client is broken.`);
  }
  return [...out];
})();

const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  `connect-src ${['\'self\'', ...CONNECT_ORIGINS].join(' ')}`,
  "worker-src 'self'",
  "manifest-src 'self'",
].join('; ');

// THE PUBLIC ORIGIN A SHARED SQUAD LINK NAMES: https:// and public/config.js's
// CC_NATIVE_HOST, the one host the client builds every shared link on (app.js
// squadLink), read the way CONNECT_ORIGINS reads CC_SUPABASE_URL so the page's
// QR and the link that was shared can never name two hosts. NEVER the request's
// Host header: that is whatever the asker sent, and the QR would hand it on.
const LINK_ORIGIN = (() => {
  try {
    const cfg = fs.readFileSync(path.join(__dirname, 'public', 'config.js'), 'utf8');
    const m = cfg.match(/CC_NATIVE_HOST\s*=\s*['"]([a-z0-9.-]+(?::\d+)?)['"]/i);
    if (m) return 'https://' + m[1].toLowerCase();
  } catch { /* no config.js: the production host below */ }
  return 'https://tanks.abarabrothers.com';
})();

function setSecurityHeaders(res) {
  // Set once, at the top of every request, so no individual writeHead can
  // forget them. Node merges these with whatever writeHead passes later.
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', CSP);
}

function handleRequest(req, res) {
  setSecurityHeaders(res);
  // decodeURIComponent THROWS on a malformed escape ('%', '%zz', '%e0%a4%a').
  // A bad path is a 400, not a crash.
  const raw = (req.url || '/').split('?')[0];
  let urlPath;
  try { urlPath = decodeURIComponent(raw); }
  catch { res.writeHead(400, { 'Content-Type': 'text/plain' }); return res.end('Bad request'); }
  // A NUL in a path makes fs throw synchronously, which was the second way to
  // kill the process. Nothing legitimate contains one.
  if (urlPath.indexOf('\0') !== -1) {
    res.writeHead(400, { 'Content-Type': 'text/plain' });
    return res.end('Bad request');
  }
  if (urlPath === '/health') {
    // Re-probe at most once a minute. A boot-time snapshot held forever would
    // keep reporting 'ok' long after a key was rotated or Supabase went away —
    // the exact blind spot this endpoint exists to remove. Fire-and-forget so
    // the response is never delayed by the probe.
    if (Date.now() - lastHealthCheck > 60000) {
      lastHealthCheck = Date.now();
      checkSupabase().catch(() => {});
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({
      ok: true,
      version: pkgVersion,
      // `version` is the package version and is IDENTICAL across every revision
      // since 1.0.0, so it carries no deploy identity: it cannot tell you what
      // production is running, cannot confirm a rollback took, and cannot show
      // that the process restarted. Confirming what was live on 2026-08-15 took
      // a byte-comparison of the served app.js against every recent revision.
      // These two fields make that a curl. RENDER_GIT_COMMIT was already read
      // elsewhere in this file; uptime is what makes an unexpected restart —
      // the RISK-014 OOM case — visible at all. docs/ALERTING.md asked for
      // exactly this.
      commit: process.env.RENDER_GIT_COMMIT ? String(process.env.RENDER_GIT_COMMIT).slice(0, 40) : null,
      uptimeSeconds: Math.round(process.uptime()),
      // A non-zero value here means crash reports are being DROPPED by the rate
      // limiter — so an empty error_reports table means "we are blind", not "we
      // are healthy". Alert on any sustained rise; see docs/ALERTING.md.
      errorsDropped: errDropped,
      // Failed match-ledger writes. Non-zero means the evidence base for
      // entitlement is incomplete — and unlike a lost crash report, a lost match
      // cannot be re-observed later.
      ledgerDropped,
      rooms: rooms.size,
      // THE THREE FIELDS THE DEPLOY PROCEDURE READS. Every value each one can
      // take is listed, because this comment is the only documentation of that
      // contract and a stale list here is how the next reader guesses wrong.
      //
      // Two states are NOT faults and must not be acted on as if they were:
      //   'unchecked'      the boot probe has not answered yet. The listener is
      //                    up before it resolves, so a fast enough curl sees
      //                    this. Read again rather than concluding anything.
      //   'upstream_error' Supabase answered 5xx or 429 — its trouble, not this
      //                    project's configuration. NOTHING here needs changing.
      //                    Read again after a minute; the /health re-probe
      //                    throttle is 60s, so a second read inside that minute
      //                    returns the same latched value.
      // A transient upstream failure and a wrong key are not the same thing, and
      // one of them needs no action at all: before 2026-09-21 every one of these
      // collapsed into a verdict blaming the key.
      supabase: supabaseHealth,            // ok | unconfigured | unchecked | bad_key_or_url | upstream_error | unreachable
      supabaseAdmin: supabaseAdminHealth,  // ok | unconfigured | unchecked | bad_secret_key | tables_missing | upstream_error | unreachable
      // The phase 6 migration, watched as its own field. 'migration_missing' is
      // the ordinary state between a deploy and the hand-applied migration —
      // it is NOT a key fault, and the boot line says so in those words. It also
      // OUTRANKS 'upstream_error' on purpose: this field is the gate the ship
      // procedure reads, so a coincident blip must not hide a missing migration.
      supabaseSocial: supabaseSocialHealth, // ok | unconfigured | unchecked | migration_missing | bad_secret_key | upstream_error | unreachable
      // Round 3's name_reservations, the same words for the same states.
      // 'migration_missing' here is not a fault: unique names are off and the
      // old name rules run until the owner applies that migration.
      supabaseNames: supabaseNamesHealth,  // ok | unconfigured | unchecked | migration_missing | bad_secret_key | upstream_error | unreachable
      // WHETHER UNIQUE NAMES ARE ON IN THIS PROCESS, which is not the same
      // question: 'on' once the reservations have been read into memory (at
      // most thirty seconds after the table appears, no restart), 'off' before
      // that and on a deploy with no Supabase.
      nameReservations: reserved && reserved.ready ? 'on' : 'off',
      // THE WORLD BOSS (5.13): its state, the next spawn (ISO 8601 UTC, or
      // null), the deploy freeze and the live event's numbers; `level` only
      // while an event is live (house rule 28). null when it could not be
      // built at boot (the boot line says why). See worldBossHealth for the
      // one reading it changes.
      worldBoss: worldBossHealth(),
      // Its migration, in supabaseNames' words: 'migration_missing' is the
      // ordinary state between the deploy and the hand-applied build 10
      // migration, and the World Boss stays off until it reads 'ok'.
      supabaseWorldBoss: worldBoss ? worldBoss.verdict() : SB_URL && SB_SECRET ? 'unchecked' : 'unconfigured',
      // The process (5.13, 5.14): resident and heap memory in MB, the event
      // loop's p99 lag in ms (lagP99Ms) and the open sockets.
      rssMB: Math.round(process.memoryUsage().rss / 1048576),
      heapMB: Math.round(process.memoryUsage().heapUsed / 1048576),
      // V8's heap size limit in MB (old space and young generation). The
      // start command pins the old space at 256 MB (render.yaml; ruling
      // C10-N40), and this is how the live service shows the pin took: a
      // process started without the flag reads the limit V8 drew from the
      // machine's memory instead, gigabytes on a large host.
      heapLimitMB: Math.round(v8.getHeapStatistics().heap_size_limit / 1048576),
      lagP99Ms: lagP99Ms(),
      sockets: wss.clients.size,
      webpush: !!webpush,
      fcm: !!fcm,
      apns: !!apns,
    }));
  }
  if (urlPath === '/errors') {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405, cors); return res.end(); }
    ingestError(req, res, cors);
    return;
  }
  if (urlPath === '/account/delete') {
    // CORS like /push/key: a packaged build calls cross-origin, and the
    // Authorization header forces a preflight. The header is the whole auth
    // story — the wildcard origin exposes nothing a stolen token would not.
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization',
    };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method !== 'POST') { res.writeHead(405, cors); return res.end(); }
    accountDelete(req, res, cors);
    return;
  }
  if (urlPath === '/push/key') {
    // CORS, narrowly: a packaged Capacitor build fetches this cross-origin
    // (its own origin is capacitor://localhost or https://localhost), so
    // without the header the native app cannot read its own push key. The
    // VAPID *public* key is public by definition — it ships to every browser
    // already — so `*` costs nothing here. Do NOT copy this onto any endpoint
    // that returns player or match data.
    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ key: vapidPublicKey }));
  }
  // ---- Universal Links / App Links association files ------------------------
  // These are how the OS proves this app owns this domain, and they are the
  // whole reason the OAuth callback cannot be stolen by another app. A
  // private-use scheme (com.abarabrothers.…://) can be registered by ANY app on
  // the device, and this client uses the IMPLICIT flow (see cloud.js §Google
  // sign-in) — so what comes back in the fragment is a live ACCESS TOKEN, not a
  // code that is useless without a verifier. Hijacking a scheme here would be
  // account takeover, not interception. That is why the domain-bound route was
  // chosen over the cheaper one.
  //
  // SERVED FROM A ROUTE, NOT public/. Two independent reasons:
  //   1. The static handler types a file by its extension, and
  //      `apple-app-site-association` HAS none — it would have gone out as
  //      application/octet-stream, and Apple ignores anything that is not
  //      application/json, silently, with no diagnostic anywhere.
  //   2. webDir is public/, so a file there is copied into BOTH native bundles
  //      by `npx cap sync` — shipping a domain-verification file inside the very
  //      app it verifies.
  //
  // UNSET ENV => 404, deliberately. Apple fetches this through their CDN and
  // CACHES it; serving a placeholder team id would cache a WRONG association
  // that outlives the fix. An absent file is retried, a wrong one is believed.
  if (urlPath === '/.well-known/apple-app-site-association') {
    if (!APPLE_TEAM_ID) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
    return res.end(JSON.stringify({
      applinks: {
        details: [{
          appIDs: [APPLE_TEAM_ID + '.' + NATIVE_APP_ID],
          // SCOPED TO THE CALLBACK, NEVER "/". An unscoped association makes the
          // OS open the app for EVERY link to this domain — including
          // /delete-account.html, which Play requires to work IN A BROWSER for
          // someone who has already uninstalled the app, and /privacy.html,
          // which a store reviewer opens from the listing. Both would bounce
          // into the app instead, and the deletion path would appear broken to
          // exactly the person the policy exists to protect.
          // AND THE SQUAD LINK (owner, 2026-10-10): a squad's Share hands out
          // /squad/CODE, which opens the app straight into the squad where it
          // is installed (app.js appUrlOpen) and the download page where it is
          // not (the /squad/ route below). Still never "/".
          components: [
            { '/': '/auth/callback', comment: 'OAuth return only' },
            { '/': '/squad/*', comment: 'Squad invite links' },
          ],
        }],
      },
    }));
  }
  if (urlPath === '/.well-known/assetlinks.json') {
    if (!ANDROID_CERT_SHA256) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' });
    return res.end(JSON.stringify([{
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: NATIVE_APP_ID,
        // The PLAY APP SIGNING fingerprint, not the upload key's. Play re-signs
        // every build with a key Google holds, so the certificate that reaches a
        // user's device is NOT the one that left this machine. Verified against
        // the upload key, App Links fail silently: links just open in Chrome and
        // the OAuth return never reaches the app.
        sha256_cert_fingerprints: ANDROID_CERT_SHA256.split(',').map((v) => v.trim()).filter(Boolean),
      },
      // Android has no path scoping HERE — handle_all_urls is the only relation
      // that exists. The narrowing lives in AndroidManifest's intent-filter,
      // which must carry android:path="/auth/callback" for the same reason the
      // Apple components array is scoped above.
    }]));
  }
  // THE OAUTH RETURN PATH IS A REDIRECT. /auth/callback exists for the OS: it
  // is the Universal Link (AASA above) / App Link (intent-filter) that reopens
  // the native app with the provider's reply in the URL fragment. The server
  // only sees it when the OS did NOT route it — a third-party default browser
  // (Chrome on iOS never hands a server redirect to an app), an unverified App
  // Link, the app not installed. Falling through to the SPA fallback below
  // stranded that player on a raw page: index.html links its assets relatively,
  // so under /auth/ every stylesheet and script 404'd. Seen on the owner's
  // iPhone, 2026-09-17.
  //
  // A 302 whose Location has no fragment: browsers carry the request's fragment
  // over to the new URL (RFC 7231 §7.1.2), so /auth/callback#access_token=…
  // lands on /#access_token=…, where cloud.js consumeRedirect() runs as on any
  // web load — this tab never started the flow, so it scrubs the tokens from the
  // address bar and the game opens as before. Fragments never reach the server
  // either way. OS routing is untouched: Universal/App Link matching happens on
  // the URL before any request is made, and the AASA still names this path.
  // The service worker passes it through: a navigation is fetched with
  // redirect=manual, so the worker sees an opaqueredirect (not ok, never
  // cached) and the browser performs the redirect itself.
  if (urlPath === '/auth/callback' || urlPath === '/auth/callback/') {
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
    return res.end();
  }
  // THE SQUAD LINK'S PAGE. /squad/CODE is what a squad's Share and Copy hand
  // out. A browser only gets here when iOS did not open the app (the AASA above
  // claims /squad/*): the friend has no app, or is on a computer. They get the
  // download page, never the game (server/squad-page.js says why). Anything
  // under /squad that names no valid code is a 404 rather than the SPA
  // fallback below, because that fallback IS the game. noindex twice over (the
  // header and the page's meta): an invite is not a page to be found by
  // searching. no-store: a code is a squad's, and a squad ends.
  if (urlPath === '/squad' || urlPath.startsWith('/squad/')) {
    const code = squadPathCode(urlPath);
    if (!code) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    return res.end(squadPage({ code, origin: LINK_ORIGIN }));
  }
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC, path.normalize(urlPath));
  if (!filePath.startsWith(PUBLIC)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback so extension-less deep links still load — but ONLY those.
      // Falling back for everything answered 200 + text/html for a MISSING
      // asset, so a typo'd <script src> or a renamed image looked like a
      // successful load: the browser got HTML where it expected JS, the
      // network tab said 200, and the service worker happily cached the page
      // under the asset's URL. A missing asset must 404 and say so.
      if (path.extname(urlPath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      return fs.readFile(path.join(PUBLIC, 'index.html'), (e2, html) => {
        if (e2) { res.writeHead(404); return res.end('Not found'); }
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(html);
      });
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

// ---- WebSocket wiring -------------------------------------------------------
// maxPayload caps a single frame. Game messages are tiny (the largest inbound
// is a 7-id loadout); 64 KB is generous and stops a single socket buffering
// megabytes into the process.
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

// ---- The World Boss (build 10, Plan S; design 5) ------------------------------------
// Built HERE, once Supabase (sbRest), push (sendToDevice) and the socket server
// exist, because it is handed all three. Everything it knows about this
// process comes through what it is handed, so the suites run it with fakes
// and a virtual clock, and nothing under server/worldboss/ reads the
// environment, the clock or a socket list of its own.
//
// WHO A SOCKET IS (5.6): the account its hello verified, guest or linked, as
// 'u:<id>'; else the name reservation its name claim resolved, as
// 'r:<id>'; else nobody, and nobody can join. The NAME it is shown under is
// the one the room engine's door lets it present: its chosen callsign, else
// its reserved name.
function wbIdentityOf(ws) {
  if (!ws) return null;
  if (typeof ws.userId === 'string' && ws.userId) return `u:${ws.userId.trim().toLowerCase()}`;
  const id = ws.nameRow ? ws.nameRow.id : null;
  if (Number.isSafeInteger(id) && id > 0) return `r:${id}`;
  if (typeof id === 'string' && /^[1-9][0-9]{0,15}$/.test(id)) return `r:${id}`;
  return null;
}
const wbNameOf = (ws) => (ws && ((typeof ws.chosenName === 'string' && ws.chosenName) || (typeof ws.reservedName === 'string' && ws.reservedName))) || null;
// A SOCKET'S SQUAD (9.6), as the fight numbers it: an opaque key and each
// member by identity, with whether they are online now. The social layer
// holds the squads (fightSquad); this turns its members into identities.
function wbSquadOf(ws) {
  if (!social) return null;
  const sq = social.fightSquad(ws);
  if (!sq) return null;
  const members = [];
  for (const m of sq.members) {
    const id = m.userId ? `u:${String(m.userId).trim().toLowerCase()}` : wbIdentityOf(m.ws);
    if (id) members.push({ id, online: m.online === true });
  }
  return { key: sq.key, members };
}
// WHOM AN IDENTITY HAS BLOCKED (5.9), for its end card: the accounts it has
// blocked, as identities. A player with no account has blocked nobody. It
// never rejects: a read that fails is an empty list, and the store's own
// timeout bounds the wait, so the card is always sent.
async function wbBlockedBy(identity) {
  if (!store || typeof identity !== 'string' || !identity.startsWith('u:')) return new Set();
  try {
    const { blocked } = await store.blockIdsOf(identity.slice(2));
    return new Set((blocked || []).map((b) => `u:${String(b).trim().toLowerCase()}`));
  } catch { return new Set(); }
}
// THE EVENT LOOP'S LAG (/health lagP99Ms, 5.13 and 5.14): a histogram of
// the loop's delay, its 99th percentile in milliseconds over the minute so
// far (the last whole minute's while this one has no samples yet), reset
// every 60 s so one bad minute does not stay in the number for good.
const loopLag = monitorEventLoopDelay({ resolution: 20 });
loopLag.enable();
let loopLagLastNs = null;
const loopLagReset = setInterval(() => {
  loopLagLastNs = loopLag.count > 0 ? loopLag.percentile(99) : null;
  loopLag.reset();
}, 60000);
if (loopLagReset.unref) loopLagReset.unref();
function lagP99Ms() {
  const ns = loopLag.count > 0 ? loopLag.percentile(99) : loopLagLastNs;
  return Number.isFinite(ns) ? Math.round(ns / 1e5) / 10 : null;
}
// The World Boss's timers: unref'd, so they never hold the process open, and
// each callback inside a net, so a throw or a rejection in one beat is
// reported and the next beat still runs.
function wbTimerRun(fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') r.then(undefined, (e) => reportServerError('worldBossTimer', e));
  } catch (e) { reportServerError('worldBossTimer', e); }
}
const wbTimers = {
  every(ms, fn) { const h = setInterval(() => wbTimerRun(fn), ms); if (h.unref) h.unref(); return () => clearInterval(h); },
  after(ms, fn) { const h = setTimeout(() => wbTimerRun(fn), ms); if (h.unref) h.unref(); return () => clearTimeout(h); },
};
// SUPABASE_URL's host, for the World Boss's test-only switches, which are
// honoured only against a database on this machine (S25).
let sbHost = '';
try { sbHost = SB_URL ? new URL(SB_URL).hostname : ''; } catch { sbHost = ''; }
// tuning.json: the numbers the tuning harness solved (S24). A copy is read
// here so the test-only arena memory below can be set on it.
const wbTuning = JSON.parse(fs.readFileSync(path.join(__dirname, 'server', 'worldboss', 'tuning.json'), 'utf8'));
// THE ARENA MEMORY, FOR A SUITE ONLY (S23's room cap case): tuning.json holds
// the load test's measured arenaMemMiB and roomMemMiB, and while an event is
// live the room cap is lowered by ceil(arenaMemMiB / roomMemMiB) rooms for
// each open arena (5.12; server/worldboss/index.js roomsPerArena).
// WB_TEST_ARENA_MEM_MIB replaces the measured arenaMemMiB, so a suite sets
// the lowering it checks. It is honoured ONLY when SUPABASE_URL's host is
// 127.0.0.1 or localhost, which a production deploy can never be: that
// database is Supabase's, so a stray variable on Render changes nothing.
if ((sbHost === '127.0.0.1' || sbHost === 'localhost') && process.env.WB_TEST_ARENA_MEM_MIB) {
  const mib = Number(process.env.WB_TEST_ARENA_MEM_MIB);
  if (Number.isFinite(mib) && mib > 0) wbTuning.arenaMemMiB = mib;
}
try {
  worldBoss = createWorldBoss({
    now: Date.now,
    rest: SB_URL && SB_SECRET ? sbRest : null,
    sendToDevice,
    report: (kind, err) => reportServerError(kind, err),
    randInt: (n) => crypto.randomInt(n),
    timers: wbTimers,
    identityOf: wbIdentityOf,
    nameOf: wbNameOf,
    squadOf: wbSquadOf,
    blockedBy: wbBlockedBy,
    engine: { holdForWorldBoss, setRoomCapOffset, roomCap },
    lagP99Ms,
    env: {
      WORLD_BOSS: process.env.WORLD_BOSS,
      WB_DEV_IDS: process.env.WB_DEV_IDS,
      WB_REVIEW_IDS: process.env.WB_REVIEW_IDS,
      WB_TEST_SPAWN_AT: process.env.WB_TEST_SPAWN_AT,
      SB_HOST: sbHost,
    },
    script: wbScript,
    volumes: wbVolumes,
    tuning: wbTuning,
    // This process's lease id (5.3): 12 random bytes, 16 characters.
    boot: crypto.randomBytes(12).toString('base64url'),
    sockets: () => wss.clients,
  });
  worldBoss.start().catch((e) => reportServerError('worldBossStart', e));
} catch (err) {
  // A World Boss that cannot be built is a World Boss that does not run; every
  // match, squad and social frame carries on. /health shows worldBoss null.
  worldBoss = null;
  console.error(`[boot] World Boss off — ${err && err.message}`);
}

// Per-socket message rate limit. maxPayload caps how BIG one frame may be;
// nothing capped how MANY. Legitimate play peaks around 40/s (drive ticks every
// 45ms plus aim relay every 55ms), so 60/s sustained with a 120 burst leaves
// real headroom for a laggy client whose messages arrive bunched, while still
// stopping a flood dead. Breaching it closes the socket — the client's existing
// reconnect path handles that cleanly.
//
// This stays HERE, not in the engine: it is a property of an untrusted network
// peer, and an offline match has no peer to distrust.
const MSG_RATE = Number(process.env.MSG_RATE) || 60;      // sustained messages/second
const MSG_BURST = Number(process.env.MSG_BURST) || 120;   // bucket capacity
// The code frame's own bucket, per socket: its capacity and its refill a minute.
const CODE_RATE = 10;

// THE FRAMES THAT SEAT A PLAYER BY NAME, and why they wait for the hello
// (owner, 2026-10-10: "some game modes does not display the correct
// username"). The room engine gives a seat its socket's chosen callsign
// (ws.chosenName), and the auth sink fills that only once the socket's token
// and profile row have been read, which takes a round trip to GoTrue and one
// to PostgREST. A create or a join that arrived in that window met an empty
// field, so the player's own chosen name went to the name check, which
// refuses every name an account holds, theirs included: the seat got a rolled
// pair. A player who left a match (the page reloads, so the socket is new)
// and tapped the next mode at once met it every time. So while a hello is
// being verified these frames wait for it, as every social frame already does
// (below), and every engine frame that arrives behind one waits too, so a
// socket's frames reach the engine in the order it sent them. Nothing else in
// the engine reads who the socket is, so nothing else waits; a resume, in
// particular, goes at once. A socket that closed while its frames waited acts
// on nothing: handleClose has already run for it, and a room created for a
// dead socket would be a room nobody could ever leave.
//
// THE WAIT HAS A LIMIT, HELLO_HOLD_MS. The verification itself may take up to
// two of sbAdmin's 8 s timeouts against a Supabase that hangs, and a tap that
// does nothing for sixteen seconds is a broken button. A hello that has not
// settled by then lets the frames go: the seat is named by what is known, and
// a name that cannot be used is replaced and its player told (the room
// engine's `renamed`). Every hello GoTrue answers settles long before it.
//
// AND FOR THE NAME CLAIM (round 3, 2026-10-10). The seat's name is now the
// name the server holds for the player (ws.reservedName), which the claim the
// client sends after its hello sets (server/social.js claimName), so these
// frames wait for a claim in flight exactly as they wait for a hello, under
// the same limit. The client sends the claim ahead of any tap it parked, so
// the wait is the claim's own store round trip.
const SEATS_BY_NAME = new Set(['create', 'ai', 'join', 'quick']);
const HELLO_HOLD_MS = 3000;
function engineFrame(ws, msg) {
  if (ws.heldFrames) { ws.heldFrames.push(msg); return; }
  const waits = [ws.authPending, ws.namePending].filter(Boolean);
  if (!(waits.length && SEATS_BY_NAME.has(msg.type))) { handleClientMessage(ws, msg); return; }
  // THIS BATCH, by identity: the limit and the hello both call drain, and
  // whichever comes second must not take a later batch that is waiting on a
  // newer hello. Frames that arrive behind it join this same array.
  const held = ws.heldFrames = [msg];
  let limit = null;
  const drain = () => {
    clearTimeout(limit);
    if (ws.heldFrames !== held) return;
    ws.heldFrames = null;
    for (const m of held) {
      if (ws.readyState !== 1) return;
      // The same net the message loop puts under every frame.
      try { handleClientMessage(ws, m); }
      catch (err) { reportServerError('clientMessage', err); try { ws.close(4000, 'bad frame'); } catch {} return; }
    }
  };
  limit = setTimeout(drain, HELLO_HOLD_MS);
  Promise.allSettled(waits).then(drain);
}

// WHICH ADDRESS A CONNECTION COMES FROM, for the reservations' per-address
// budget of new names (server/client-address.js says how, and why
// X-Forwarded-For is never read). The key is a keyed hash, never the address,
// and it lives on the socket alone. BEING BLIND MUST NOT LOOK LIKE BEING
// HEALTHY (ISSUE-035's lesson): the first connection that came through a
// proxy naming no client this server can trust (no usable CF-Connecting-IP,
// so the edge is not the one this was written for) is said once in the log,
// because every such connection then has no address budget; the per-process
// bounds still hold them. Never the address itself.
//
// AND NOTHING HERE MAY THROW: this runs in the connection handler, ahead of
// every listener the socket needs, and a throw there would reach the process
// as an uncaught exception. A connection whose address cannot be read is one
// with no address.
let addrUnknownSaid = false;
function addressOf(ws, req) {
  let a = { key: null };
  try { a = clientAddressOf(req); } catch { a = { key: null }; }
  ws.clientAddr = a.key;
  if (!a.key && !addrUnknownSaid) {
    addrUnknownSaid = true;
    console.error('[names] a connection came through a proxy with no usable CF-Connecting-IP: new names from it have no per-address budget (the per-process bounds still apply)');
  }
}

wss.on('connection', (ws, req) => {
  addressOf(ws, req);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.tokens = MSG_BURST;
  ws.lastRefill = Date.now();

  ws.on('message', (raw) => {
    // Refill before spending, so an idle socket recovers its burst allowance.
    const now = Date.now();
    ws.tokens = Math.min(MSG_BURST, ws.tokens + ((now - ws.lastRefill) / 1000) * MSG_RATE);
    ws.lastRefill = now;
    if (ws.tokens < 1) { try { ws.close(4029, 'rate limit'); } catch {} return; }
    ws.tokens -= 1;
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    // `JSON.parse` succeeding does NOT mean the frame is a message: 'null',
    // '5' and '"str"' all parse fine, and the engine then reads .type off
    // them. Before batch 8.61 one `null` frame from any anonymous client
    // reached uncaughtException and shut the process down — verified, the
    // server died on the first frame. Two layers now:
    //   * shape check here, so nonsense never enters the engine at all
    //   * try/catch here, so NO future throw in 1,600 lines of engine can
    //     take the process — and every live match — down with it
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    // A HELLO OF ANY KIND MARKS THE SOCKET, here, as it arrives (round 3 fix,
    // 2026-10-10): a claim that may reserve a new name must follow one
    // (server/social.js claimName passes it on as `helloed`). Marked before
    // the frame goes on, because the engine may hold it behind a seat's frame
    // (engineFrame) while the claim behind it, a social frame, runs at once.
    // A token's verification is still waited for by every social frame.
    if (msg.type === 'hello') ws.saidHello = true;
    try {
      // THE HELLO'S WORLD BOSS FIELDS (5.2). caps names what this client can
      // be sent: only a socket whose hello carried 'wb1' is ever sent a wb
      // frame, so an older app never meets one. wbCarry is a guest account's
      // carry key, which a linked account's hello brings across a sign-out
      // (7.4). Both are bounded here, at the door, and a hello without them
      // clears them. The state goes to a wb1 socket at once, token or not.
      if (msg.type === 'hello') {
        ws.caps = Array.isArray(msg.caps) ? msg.caps.filter((c) => typeof c === 'string' && c.length <= 16).slice(0, 8) : [];
        ws.wbCarry = typeof msg.wbCarry === 'string' && msg.wbCarry && msg.wbCarry.length <= 64 ? msg.wbCarry : null;
        if (worldBoss && ws.caps.includes('wb1')) worldBoss.onHello(ws);
      }
      // THE WORLD BOSS'S FRAMES (5.2) never enter the engine, and WAIT for
      // an in-flight hello, as the social frames do: who joins is the
      // socket's identity, and a join sent straight after the hello is
      // answered for the account rather than as nobody.
      if (msg.type === 'wb') {
        if (!worldBoss) return;
        const run = () => { try { worldBoss.route(ws, msg); } catch (e) { reportServerError('worldBoss', e); } };
        if (ws.authPending) ws.authPending.then(run, run); else run();
        return;
      }
      // A SOCKET THAT CREATES OR JOINS A ROOM LEAVES ITS ARENA (5.2): its
      // seat in the fight goes before the room has it, so nobody is in a
      // fight and a match at once. The same four frames engineFrame holds
      // for a name; leaveFor answers nothing for a socket in no fight.
      if (worldBoss && SEATS_BY_NAME.has(msg.type)) {
        try { worldBoss.leaveFor(ws, 'room'); } catch (e) { reportServerError('worldBossLeave', e); }
      }
      // A DEVICE'S PUSH SWITCHES (design 8.2, server/push-prefs.js). A server
      // frame, like the social ones: it never enters the engine, whose
      // offline copy has no database (ADR-001). And like them it WAITS for an
      // in-flight hello, because it is matched by the socket's account: a
      // read-back sent right after sign-in must find the account's row, not
      // answer "no row" for a race the client cannot see.
      if (msg.type === 'pushPrefs') {
        const run = () => pushPrefs.handle(ws, msg).then((a) => send(ws, a));
        (ws.authPending ? ws.authPending.then(run, run) : run())
          .catch((e) => reportServerError('pushPrefs', e));
        return;
      }
      if (SOCIAL_TYPES.has(msg.type)) {
        // Social frames never enter the engine: the offline page imports the
        // same file and must gain no database (ADR-001). They also WAIT for an
        // in-flight hello, so a frame sent immediately after sign-in is
        // answered for the account rather than refused for a race — every
        // type except `code`, which is answered here, first, and waits for
        // nothing.
        //
        // THE CODE FRAME: the "Enter a code" field's one question, "is this a
        // squad, a room, or nothing?". Its answer is two lookups in this
        // process's memory, and it is computed HERE AND NOWHERE ELSE — the
        // social layer has no code handler of its own — AHEAD of three things
        // that would each make a player wait for an answer that needs none of
        // them:
        //
        //   * THE LAYER-OFF BRANCH below. Joining a room by code has never
        //     needed the database, and plan R14 accepts losing squads when
        //     the layer did not build, not rooms. With no layer `social` is
        //     null, so the squad arm cannot answer — no squad can exist, and
        //     'squad' would send the client to a join refused 'unavailable'.
        //   * THE HELLO WAIT (ws.authPending, up to sbAccountFromToken's 8 s).
        //     Safe to skip because the answer does not depend on who asks:
        //     there is no gate here to answer for, and a guest handed a code
        //     is exactly who this field exists for (design 5.1).
        //   * THE PER-SOCKET QUEUE inside social.handle, which can hold a
        //     frame behind a friends read of up to five 8 s store calls. That
        //     queue exists to stop read-then-write races; a code lookup writes
        //     nothing, so there is no race for it to prevent.
        //
        // Waiting on either of the last two on a Supabase that hangs rather
        // than refuses delivered this answer after the client's 12 s waiter
        // had given up, and the field refused a room the engine was holding
        // open. THE ONE CONSEQUENCE of skipping them: a code frame can now
        // overtake an earlier social frame on the same socket. That is
        // harmless for what this field is for — joining SOMEONE ELSE'S code —
        // because nothing the earlier frame can do changes whether a string
        // names a live room or squad.
        //
        // A RATE BUCKET OF ITS OWN, SPENT LIKE A MISS (whole-branch fix wave).
        // There is no store round trip to protect, but the answer is a
        // pre-auth oracle over every live squad and room, and the socket
        // limiter alone let one socket ask 60 a second: the live squad codes
        // could be walked in minutes. CODE_RATE a minute per socket, far above
        // a player typing codes. AN EMPTY BUCKET ANSWERS EXACTLY WHAT A CODE
        // THAT NAMES NOTHING ANSWERS: a distinct 'slow down' would be a new
        // oracle (a miss and a throttled hit told apart), and a prober learns
        // nothing from it that a miss does not already say. SQUADS FIRST,
        // then rooms — the spec's order, and the tie-break if the one
        // namespace (plan R4) were ever broken: makeCode consults codeTaken
        // (wired at boot, above) and the squad minter consults rooms through
        // roomExists, so no string is both.
        //
        // codeOf is server/social.js's, IMPORTED rather than restated — one
        // of exactly two copies of the rule in the tree; the other is
        // public/room-engine.js's roomCode(), which the engine's `join` looks
        // rooms up through. See codeOf's comment for why there are two.
        if (msg.type === 'code') {
          const c = codeOf(msg.code);
          // Refill before spending; the elapsed term is clamped at zero so a
          // clock stepped backwards cannot starve the socket (rateOk's rule).
          ws.codeTokens = Math.min(CODE_RATE, (ws.codeTokens ?? CODE_RATE) + (Math.max(0, now - (ws.codeRefill ?? now)) / 60000) * CODE_RATE);
          ws.codeRefill = now;
          const asked = ws.codeTokens >= 1;
          if (asked) ws.codeTokens -= 1;
          const frame = { type: 'code', kind: asked && social && social.hasSquad(c) ? 'squad' : asked && rooms.has(c) ? 'room' : 'none' };
          if (msg.id !== undefined) frame.id = msg.id;
          send(ws, frame);
          return;
        }
        // ECHO THE ID HERE TOO. Every reply the social layer sends carries the
        // request's id back; this branch is the one that does not go through it,
        // and without the echo a client correlating by id waits for ever for the
        // one answer it was always going to get — on exactly the deploys where
        // the layer is off (no secret key, or a blocklist that would not load).
        if (!social) {
          // A SQUAD REFUSAL CARRIES ITS OP, spelled the way handleSquad spells
          // it (op, or 'unknown'), for handleSquad's own reason: a client with
          // two squad answers outstanding cannot tell which one failed from
          // { type:'squad', error } alone. The other types keep the shape
          // they have always had here.
          const frame = msg.type === 'squad'
            ? { type: 'squad', op: (typeof msg.op === 'string' && msg.op) || 'unknown', error: 'unavailable' }
            : { type: msg.type, error: 'unavailable' };
          if (msg.id !== undefined) frame.id = msg.id;
          send(ws, frame);
          return;
        }
        const run = () => social.handle(ws, msg).catch((e) => reportServerError('social', e));
        const done = ws.authPending ? ws.authPending.then(run, run) : run();
        // A CLAIM IN FLIGHT is what the frames that seat a player wait for
        // (engineFrame above). Only the newest claim is waited on, and it is
        // cleared when it settles, by identity, so an older one settling late
        // cannot clear a newer one's.
        if (msg.type === 'name') {
          const p = ws.namePending = Promise.resolve(done).catch(() => {});
          p.then(() => { if (ws.namePending === p) ws.namePending = null; });
        }
        return;
      }
      engineFrame(ws, msg);
    } catch (err) {
      reportServerError('clientMessage', err);
      try { ws.close(4000, 'bad frame'); } catch {}
    }
  });

  ws.on('close', () => {
    // Presence first: handleClose may release this socket's seat and room, but
    // it knows nothing about accounts, and ws.userId must still be readable.
    if (social) social.onClose(ws);
    // A socket that closed keeps its World Boss seat 60 s (2.18), for a
    // resume from its next socket. Its own net: the room below must still be
    // let go.
    if (worldBoss) { try { worldBoss.onClose(ws); } catch (e) { reportServerError('worldBossClose', e); } }
    handleClose(ws);
  });
  ws.on('error', () => {});
});

// Drop dead sockets so abandoned rooms get cleaned up.
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    try { ws.ping(); } catch {}
  });
}, 30000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`Cannons & Canyons running at http://localhost:${PORT}`);
});

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------
// Render restarts this process on every deploy and whenever a free instance
// spins back up. Previously the process was simply killed: every player in
// every live match was dropped with no explanation, mid-animation, and their
// resume token then failed against a room that no longer existed.
//
// This does NOT save matches — all room state is in memory, and surviving a
// restart needs the persistence layer that ADR-005 is still deciding (see
// ISSUE-003/005). What it does is make the loss HONEST and fast: everyone is
// told before the lights go out, sockets close with the standard 1012
// "service restart" code, and the process exits promptly instead of being
// SIGKILLed part-way through a write.
let shuttingDown = false;
function shutdown(reason, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${reason} — notifying ${wss.clients.size} socket(s), ${rooms.size} room(s) in memory`);
  // Backstop: a shutdown must never hang a deploy. ARMED FIRST, before the
  // World Boss is waited for below, so nothing that waits can outlast it.
  // unref'd so it cannot itself hold the process open.
  const hard = setTimeout(() => process.exit(code), 4000);
  if (hard.unref) hard.unref();
  // THE WORLD BOSS HANDS ITS FIGHT OVER FIRST (5.2, 5.3): its final snapshot
  // and the lease released in one request, so the next process takes the
  // fight over at once instead of waiting 20 s for the lease to go stale.
  // Waited for at most 1.5 s, then the restart goes ahead whatever it did.
  let wbWait = null;
  const wbDone = worldBoss ? Promise.resolve().then(() => worldBoss.shutdown()).catch((e) => reportServerError('worldBossShutdown', e)) : null;
  const waited = wbDone ? Promise.race([wbDone, new Promise((r) => { wbWait = setTimeout(r, 1500); })]) : Promise.resolve();
  waited.then(() => { clearTimeout(wbWait); restartSockets(code); });
}
// The restart itself, as it was before the World Boss: everyone told, then
// every socket closed with 1012 and the process gone.
function restartSockets(code) {
  for (const client of wss.clients) {
    try { send(client, { type: 'serverRestart' }); } catch {}
  }
  clearInterval(heartbeat);
  // Long-lived HTTP/2 sessions to Apple would otherwise hold the event loop
  // open past the exit path and turn a 250ms shutdown into the 4s backstop.
  for (const [, sess] of apnsSessions) { try { sess.destroy(); } catch {} }
  apnsSessions.clear();
  try { wss.close(); } catch {}          // stop accepting new sockets
  try { server.close(); } catch {}       // stop accepting new HTTP
  // Let the notice flush, then close sockets and go.
  setTimeout(() => {
    for (const client of wss.clients) {
      try { client.close(1012, 'server restarting'); } catch {}
    }
    setTimeout(() => process.exit(code), 150);
  }, 250);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// A crash used to take the process down silently. Tell the players first, then
// exit non-zero so the host restarts us.
process.on('uncaughtException', (err) => {
  console.error('[fatal] uncaughtException:', err && err.stack ? err.stack : err);
  reportServerError('uncaughtException', err);   // best-effort: shutdown's 4s backstop may cut it off
  shutdown('uncaughtException', 1);
});
// Do NOT exit on these: a rejected push send or a stray promise must not kill
// live matches. Since 8.52 they also land in error_reports (ISSUE-006).
process.on('unhandledRejection', (err) => {
  console.error('[warn] unhandledRejection:', err && err.stack ? err.stack : err);
  reportServerError('unhandledRejection', err);
});
