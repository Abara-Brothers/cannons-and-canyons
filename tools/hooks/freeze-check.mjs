// THE DEPLOY FREEZE (spec 13.3, the owner's answer 30): may a push to main go
// live now, or would it restart the server under a World Boss fight?
//
// A push to main is a deploy (tools/hooks/pre-push explains why), and a deploy
// restarts the server, which ends every World Boss fight in progress. The fight
// comes back from its snapshot in about a minute, but the owner asked for no
// deploys from 30 minutes before a spawn until the event has ended. The live
// /health says where the event stands; this file turns that into a yes or a no.
//
// THE RULE (Plan R, R10): refuse when /health cannot be read; allow when it has
// no worldBoss (a build before 10) or the state is off, unconfigured or
// migration_missing; refuse when freeze is true, when the state is live,
// finishing or recovering, or when nextSpawnAt is less than 35 minutes ahead or
// less than 30 minutes past; otherwise allow. An answer that is not the shape
// /health gives (not an object, a worldBoss that is not an object, a
// nextSpawnAt that is not a time) cannot say whether a fight is due, so it is
// treated as unreadable: no answer is not a yes.
//
// tools/hooks/pre-push runs the command line before the suite and again after
// it. test/freeze_check.mjs pins the rule, the command line and the hook.
//
//   node tools/hooks/freeze-check.mjs
//     exit 0 = push ("freeze-check: push allowed. <why>" on stdout)
//     exit 1 = refuse ("freeze-check: push refused. <why>" on stderr)
//   CC_HEALTH_URL         the /health to read (default the live game's)
//   CC_HEALTH_TIMEOUT_MS  how long to wait for it, in ms (default 8000)
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_URL = 'https://tanks.abarabrothers.com/health';
const DEFAULT_TIMEOUT_MS = 8000;

const MINUTE = 60 * 1000;
const AHEAD_MS = 35 * MINUTE;   // refuse while the next spawn is less than this far ahead
const PAST_MS = 30 * MINUTE;    // and while a spawn time is less than this far past

const NO_EVENT = new Set(['off', 'unconfigured', 'migration_missing']);
const IN_EVENT = new Set(['live', 'finishing', 'recovering']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// nextSpawnAt as epoch ms: an ISO 8601 string, or a number of ms. Anything else,
// or a value no Date can hold, is NaN.
function spawnMs(v) {
  let t = NaN;
  if (typeof v === 'string') t = Date.parse(v);
  else if (typeof v === 'number') t = v;
  return Number.isFinite(t) && !Number.isNaN(new Date(t).getTime()) ? t : NaN;
}

function span(ms) {
  const s = Math.floor(Math.abs(ms) / 1000);
  return `${Math.floor(s / 60)} min ${s % 60} s`;
}

const allow = (why) => ({ push: true, why });
const refuse = (why) => ({ push: false, why });

/**
 * The deploy freeze verdict for one /health answer.
 * @param {object|null} health  the parsed /health body, or null when it could not be read
 * @param {number} nowMs        the time to judge at, epoch ms
 * @param {string} [reason]     why /health could not be read, named in the refusal
 * @returns {{push: boolean, why: string}}  why is one sentence
 */
export function freezeVerdict(health, nowMs, reason) {
  if (!isObject(health)) {
    const said = reason || (health == null ? 'no answer' : 'the answer is not a JSON object');
    return refuse(`The live server's /health could not be read (${said}), so nothing says whether a World Boss is due.`);
  }
  const wb = health.worldBoss;
  if (wb === undefined) {
    return allow("The live server's /health has no worldBoss (a build before 10), so no World Boss fight can be running.");
  }
  if (!isObject(wb)) {
    return refuse("The live server's /health has a worldBoss that is not an object, so nothing says whether a World Boss is due.");
  }
  if (NO_EVENT.has(wb.state)) {
    return allow(`The World Boss is ${wb.state} on the live server, so no fight can be running.`);
  }
  if (wb.freeze === true) {
    return refuse('The live server reports the deploy freeze on (worldBoss.freeze is true).');
  }
  if (IN_EVENT.has(wb.state)) {
    return refuse(`A World Boss event is ${wb.state} on the live server.`);
  }
  if (wb.nextSpawnAt == null) {
    return allow('No World Boss is live, and none is scheduled.');
  }
  const t = spawnMs(wb.nextSpawnAt);
  if (Number.isNaN(t)) {
    const shown = JSON.stringify(wb.nextSpawnAt).slice(0, 40);
    return refuse(`The live server's worldBoss.nextSpawnAt (${shown}) is not a time, so nothing says when the next World Boss spawns.`);
  }
  const at = new Date(t).toISOString();
  const ahead = t - nowMs;
  if (ahead >= 0 && ahead < AHEAD_MS) {
    return refuse(`The next World Boss spawns in ${span(ahead)} (${at}), less than 35 minutes away.`);
  }
  if (ahead < 0 && -ahead < PAST_MS) {
    return refuse(`A World Boss spawned ${span(ahead)} ago (${at}), less than 30 minutes past.`);
  }
  if (ahead >= 0) return allow(`No World Boss is live, and the next spawn is ${span(ahead)} away (${at}).`);
  return allow(`No World Boss is live, and the spawn time it reports (${at}) is ${span(ahead)} past.`);
}

// ---- the command line -------------------------------------------------------

function failure(e, timeoutMs) {
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return `no answer within ${timeoutMs} ms`;
  const c = e && e.cause;
  return String((c && (c.code || c.message)) || (e && e.message) || e);
}

// Any non-200, network error, timeout or body that is not a JSON object is an
// unreadable /health: { health: null, reason }.
async function readHealth(url, timeoutMs) {
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
  } catch (e) {
    return { health: null, reason: failure(e, timeoutMs) };
  }
  if (res.status !== 200) {
    try { await res.body?.cancel(); } catch { /* the status already decides it */ }
    return { health: null, reason: `HTTP ${res.status}` };
  }
  let text;
  try { text = await res.text(); } catch (e) { return { health: null, reason: failure(e, timeoutMs) }; }
  let body;
  try { body = JSON.parse(text); } catch { return { health: null, reason: 'the answer is not JSON' }; }
  if (!isObject(body)) return { health: null, reason: 'the answer is not a JSON object' };
  return { health: body, reason: '' };
}

// Exit only once the line is written: a pipe on macOS is written asynchronously,
// and process.exit before the write lands would drop the reason.
function finish(stream, line, code) {
  process.exitCode = code;
  stream.write(line + '\n', () => process.exit(code));
}

async function main() {
  const url = process.env.CC_HEALTH_URL || DEFAULT_URL;
  const t = Number(process.env.CC_HEALTH_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(t) && t > 0 ? t : DEFAULT_TIMEOUT_MS;
  const { health, reason } = await readHealth(url, timeoutMs);
  const v = freezeVerdict(health, Date.now(), reason ? `${url}: ${reason}` : undefined);
  if (v.push) finish(process.stdout, `freeze-check: push allowed. ${v.why}`, 0);
  else finish(process.stderr, `freeze-check: push refused. ${v.why}`, 1);
}

// The command line runs only when this file is the program (RL-24):
// test/freeze_check.mjs imports freezeVerdict, and a read of the live /health on
// import would make every suite run reach production. Both paths are resolved
// through symlinks, so a symlinked checkout still runs the check; and the hook
// refuses a check that exits without saying "push allowed" in any case.
function isEntry() {
  try {
    return Boolean(process.argv[1])
      && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) {
  main().catch((e) => finish(process.stderr,
    `freeze-check: push refused. The check itself failed (${(e && e.message) || e}).`, 1));
}
