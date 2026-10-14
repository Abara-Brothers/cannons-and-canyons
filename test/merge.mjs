// Progression merge tests — the FIRST client-side coverage in this project
// (RISK-012: ~6,100 lines of public/app.js with no test touching any of it).
//
// `mergeCloudProgression` decides what happens when the device and the cloud
// disagree about a player's career. Get it wrong and someone's progress is
// silently eaten on sign-in — which is the kind of bug players never report,
// they just stop playing. It is also the testable half of ISSUE-008; the other
// half, genuine two-device conflict, needs two clients on the same LINKED
// account and cannot be automated here.
//
// HOW, without refactoring shipping code: app.js is a classic script, so its
// top-level `function` declarations land on `window` and its top-level `const`
// bindings are reachable by name from an evaluated expression in the same
// realm. So this drives the REAL function in a REAL page over CDP, rather than
// testing a copy of the logic that could drift from it.
//
// Self-hosted: spawns its own server on a free port. Skips cleanly (exit 0)
// when Chrome is absent, so CI on a bare runner stays green.
import { spawn, execSync } from 'node:child_process';
import net from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME_PATH
  || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(CHROME)) {
  console.log(`SKIP  merge tests — no Chrome at ${CHROME}`);
  console.log('      (set CHROME_PATH to run them)');
  process.exit(3)   // 3 = SKIPPED. Exiting 0 made run-all.sh score this as PASS,
                    // so the only client-side coverage reported success on every CI
                    // run without ever executing (CI is ubuntu-latest, no CHROME_PATH).;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

// EVERY CDP CALL HAS A DEADLINE, AND SO DOES THE WHOLE RUN (fix wave A4). This
// suite runs in the pre-push hook: a Chrome or a server that stops answering
// must fail it loudly, never hang the push. And EVERY WAY OUT -- the end, a
// throw, a signal, the watchdog -- takes Chrome and the server with it: this
// file had no exit hook at all, so any throw mid-run left both running.
// SIGKILL, because a stopped process ignores SIGTERM until it is continued.
const CDP_MS = 15000;                                           // one call
const RUN_MS = 90000;                                           // the whole suite
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });
let srv = null, chrome = null, profile = null, dbgPort = 0;
let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv && srv.kill('SIGKILL'); } catch {}
  try { profile && rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}   // Chrome may still be writing
  try { dbgPort && execSync(`pkill -f 'cc-merge-${dbgPort}'`, { stdio: 'ignore' }); } catch {}
};
process.on('exit', cleanup);
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });
const watchdog = setTimeout(() => { console.error(`FAIL  merge overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);

// ---- server ----------------------------------------------------------------
const appPort = await freePort();
srv = spawn('node', ['server.js'], {
  env: { ...process.env, PORT: String(appPort) }, stdio: ['ignore', 'pipe', 'pipe'],
});
let serverUp = false;
for (let i = 0; i < 80; i++) {
  try { await get(`http://127.0.0.1:${appPort}/health`); serverUp = true; break; } catch {}
  await sleep(150);
}
if (!serverUp) { console.error('FAIL  server never came up'); process.exit(1); }

// ---- browser ---------------------------------------------------------------
dbgPort = await freePort();
profile = join(tmpdir(), `cc-merge-${dbgPort}`);
rmSync(profile, { recursive: true, force: true });
chrome = spawn(CHROME, [
  '--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbgPort}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  'about:blank',
], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 60; i++) {
  try {
    const list = await (await get(`http://127.0.0.1:${dbgPort}/json/list`)).json();
    const page = list.find((t) => t.type === 'page');
    if (page?.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
  } catch {}
  await sleep(250);
}
if (!wsUrl) { console.error('FAIL  Chrome exposed no debugger'); process.exit(1); }

let id = 0;
const pending = new Map();
const ws = new WebSocket(wsUrl);
await Promise.race([new Promise((r) => { ws.onopen = r; }), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const msgId = ++id;
  const t = setTimeout(() => { pending.delete(msgId); reject(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pending.set(msgId, { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } });
  ws.send(JSON.stringify({ id: msgId, method, params }));
});

async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' :: ' + expression);
  return r.result.value;
}

await send('Page.enable');
// The cold-start intro (public/intro.js) is off for this suite: it covers the bay
// with a pointer-catching canvas for six seconds on a fresh load. test/intro.mjs
// owns it. Scripts for new documents only run while the Page domain is enabled.
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ccNoIntro = true;' });
await send('Runtime.enable');
await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
for (let i = 0; i < 60; i++) {
  const ready = await evalJs('typeof mergeCloudProgression === "function" && typeof PROF === "object"')
    .catch(() => false);
  if (ready) break;
  await sleep(250);
}

// ---- harness ---------------------------------------------------------------
// A complete PROF shape. `modeStat()` and the merge both assume these exist, so
// every case starts from a whole profile rather than a partial one.
const base = (over = {}) => JSON.stringify({
  v: 1, modes: {}, weapons: {}, shots: 0, hits: 0, maxDmg: 0, longest: 0,
  kills: 0, aces: 0, golfBest: null, hordeBest: {}, ach: {}, ...over,
});

/** Set PROF to a known local state, run the real merge, return PROF after. */
async function merge(local, cloud) {
  return evalJs(`(() => {
    try { localStorage.removeItem('cc_loot_midnight'); } catch (e) {}
    for (const k of Object.keys(PROF)) delete PROF[k];
    Object.assign(PROF, ${local});
    mergeCloudProgression(${JSON.stringify(cloud)});
    return JSON.parse(JSON.stringify({ prof: PROF, midnight: lootMidnight() }));
  })()`);
}

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS  ${name}`); }
  else { fail++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
};

// ---- the cases -------------------------------------------------------------

// 1. Counters take the max in BOTH directions — the core anti-loss property.
{
  const r = await merge(base({ shots: 100, hits: 2, kills: 7 }),
    { career: { shots: 5, hits: 90, kills: 7, aces: 3 } });
  check('counters keep the local value when local is ahead', r.prof.shots === 100, `shots=${r.prof.shots}`);
  check('counters adopt the cloud value when cloud is ahead', r.prof.hits === 90, `hits=${r.prof.hits}`);
  check('counters are unchanged when equal', r.prof.kills === 7, `kills=${r.prof.kills}`);
  check('counters absent locally are adopted', r.prof.aces === 3, `aces=${r.prof.aces}`);
}

// 2. A corrupt or empty cloud row must NEVER wipe a real career. This is the
//    data-loss case that actually matters: the row is jsonb and nothing
//    guarantees its shape.
for (const [label, cloud] of [
  ['null', null], ['empty object', {}], ['career:null', { career: null }],
  ['career:garbage', { career: 'not an object' }], ['wrong types', { career: { shots: 'x', modes: 5, ach: null } }],
]) {
  const r = await merge(base({ shots: 42, kills: 9, ach: { firstBlood: '2026-01-01' } }), cloud);
  check(`a ${label} cloud row does not destroy local progress`,
    r.prof.shots === 42 && r.prof.kills === 9 && r.prof.ach.firstBlood === '2026-01-01',
    JSON.stringify({ shots: r.prof.shots, kills: r.prof.kills, ach: r.prof.ach }));
}

// 2b. The two defects this suite found on its first run. Both are regression
//     cases now: a non-numeric value used to NaN a real counter (which
//     JSON.stringify writes as null, so the corruption saved locally AND synced
//     back up), and a null inside `modes` threw — aborting cloudBoot() after
//     restore(), so sign-in half-completed and the player looked signed out.
{
  const r = await merge(base({ shots: 42, modes: { duel: { w: 3, l: 1 } }, weapons: { cannon: 9 } }),
    { career: { shots: 'x', modes: { duel: 'nonsense' }, weapons: { cannon: {} } } });
  check('a non-numeric cloud counter cannot NaN a local one',
    r.prof.shots === 42, `shots=${JSON.stringify(r.prof.shots)}`);
  check('a non-numeric cloud mode cannot NaN a local record',
    r.prof.modes.duel.w === 3 && r.prof.modes.duel.l === 1, JSON.stringify(r.prof.modes.duel));
  check('a non-numeric cloud weapon count cannot NaN a local one',
    r.prof.weapons.cannon === 9, `cannon=${JSON.stringify(r.prof.weapons.cannon)}`);
}
{
  let threw = null;
  const r = await merge(base({ shots: 7 }), { career: { modes: { duel: null, ffa: null } } })
    .catch((e) => { threw = e.message; return null; });
  check('a null inside modes does not throw (it used to, aborting sign-in)',
    threw === null && r && r.prof.shots === 7, threw || JSON.stringify(r && r.prof.shots));
}
{
  // A string that would win a `<` comparison must not become the golf record.
  const r = await merge(base({ golfBest: 30 }), { career: { golfBest: '5' } });
  check('a non-numeric golfBest is ignored', r.prof.golfBest === 30, `got ${JSON.stringify(r.prof.golfBest)}`);
}

// 3. Per-mode wins/losses take the max independently.
{
  const r = await merge(base({ modes: { duel: { w: 5, l: 1 }, golf: { w: 0, l: 0 } } }),
    { career: { modes: { duel: { w: 2, l: 8 }, boss: { w: 3, l: 0 } } } });
  check('mode wins keep the higher of the two', r.prof.modes.duel.w === 5, `duel.w=${r.prof.modes.duel.w}`);
  check('mode losses keep the higher of the two', r.prof.modes.duel.l === 8, `duel.l=${r.prof.modes.duel.l}`);
  check('a mode only in the cloud is adopted', r.prof.modes.boss && r.prof.modes.boss.w === 3,
    JSON.stringify(r.prof.modes.boss));
}

// 4. Weapon counters take the max.
{
  const r = await merge(base({ weapons: { cannon: 50, nuke: 1 } }),
    { career: { weapons: { cannon: 10, napalm: 7 } } });
  check('weapon counts take the max', r.prof.weapons.cannon === 50 && r.prof.weapons.napalm === 7,
    JSON.stringify(r.prof.weapons));
}

// 5. golfBest is the ONE field where max would be wrong — lower is better.
{
  const r1 = await merge(base({ golfBest: 40 }), { career: { golfBest: 33 } });
  check('golfBest takes the LOWER score when the cloud is better', r1.prof.golfBest === 33, `got ${r1.prof.golfBest}`);
  const r2 = await merge(base({ golfBest: 30 }), { career: { golfBest: 45 } });
  check('golfBest keeps the local score when it is better', r2.prof.golfBest === 30, `got ${r2.prof.golfBest}`);
  const r3 = await merge(base({ golfBest: null }), { career: { golfBest: 52 } });
  check('golfBest adopts the cloud score when unset locally', r3.prof.golfBest === 52, `got ${r3.prof.golfBest}`);
}

// 6. hordeBest takes the max per key.
{
  const r = await merge(base({ hordeBest: { waves: 4 } }), { career: { hordeBest: { waves: 9, kills: 20 } } });
  check('hordeBest takes the max per key', r.prof.hordeBest.waves === 9 && r.prof.hordeBest.kills === 20,
    JSON.stringify(r.prof.hordeBest));
}

// 7. Achievements union. These are `Date.now()` NUMBERS (see grantAch), not
//    strings — an earlier version of this test used ISO strings, which passed
//    only because the old code never compared them. An achievement is earned
//    once, so when both sides hold one the truthful record is the FIRST time.
{
  const EARLY = 1767225600000;   // 2026-01-01
  const LATE  = 1772928000000;   // 2026-03-08

  const r1 = await merge(base({ ach: {} }), { career: { ach: { sniper: EARLY } } });
  check('an achievement only in the cloud is adopted', r1.prof.ach.sniper === EARLY, JSON.stringify(r1.prof.ach));

  const r2 = await merge(base({ ach: { sniper: LATE } }), { career: { ach: { sniper: EARLY } } });
  check('both hold it, cloud earlier -> the EARLIER date wins',
    r2.prof.ach.sniper === EARLY, `got ${r2.prof.ach.sniper}`);

  const r3 = await merge(base({ ach: { sniper: EARLY } }), { career: { ach: { sniper: LATE } } });
  check('both hold it, local earlier -> the earlier date is kept',
    r3.prof.ach.sniper === EARLY, `got ${r3.prof.ach.sniper}`);

  const r4 = await merge(base({ ach: { sniper: LATE } }), { career: { ach: { sniper: 'garbage' } } });
  check('a malformed cloud timestamp cannot overwrite a real one',
    r4.prof.ach.sniper === LATE, `got ${JSON.stringify(r4.prof.ach.sniper)}`);

  const r5 = await merge(base({ ach: { sniper: LATE } }), { career: { ach: { sniper: 0 } } });
  check('a zero cloud timestamp is not treated as "earlier"',
    r5.prof.ach.sniper === LATE, `got ${r5.prof.ach.sniper}`);
}

// 8. The midnight cosmetic unlock crosses over from the cloud.
{
  const r = await merge(base(), { career: {}, loot: { midnight: true } });
  check('a cloud-only cosmetic unlock is adopted', r.midnight === true, `midnight=${r.midnight}`);
}

// ---- corruption recovery on LOAD -------------------------------------------
// The other half of `RELEASE_CHECKLIST.md` §6's corruption line. `PROF` is built
// once at module load from `cc_career`, so unlike the merge this can only be
// tested across a reload. What matters is that a damaged local profile degrades
// to defaults instead of bricking the boot — a player whose storage got mangled
// should lose their stats, not their game.
async function bootWith(raw) {
  await evalJs(`try { ${raw === null ? "localStorage.removeItem('cc_career')"
    : `localStorage.setItem('cc_career', ${JSON.stringify(raw)})`} } catch (e) {} 1`);
  await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
  for (let i = 0; i < 60; i++) {
    const ready = await evalJs('typeof PROF === "object" && PROF !== null').catch(() => false);
    if (ready) break;
    await sleep(200);
  }
  return evalJs(`(() => {
    const shapeOk = PROF && PROF.v === 1
      && PROF.modes && typeof PROF.modes === 'object'
      && PROF.weapons && typeof PROF.weapons === 'object'
      && PROF.ach && typeof PROF.ach === 'object'
      && PROF.hordeBest && typeof PROF.hordeBest === 'object';
    // The exact access cloudBoot() makes — it threw on a partial profile.
    let cloudBootSafe = true;
    try { void (PROF.shots > 0 || Object.keys(PROF.ach).length); } catch (e) { cloudBootSafe = false; }
    // And the app must actually be usable, not merely have a PROF.
    // The menu is the Launch Bay now: its Duel board is the "menu came up" canary.
    const menuUp = !!document.querySelector('#bay .board[data-set="mode=duel"]');
    return { shapeOk, cloudBootSafe, menuUp, shots: PROF.shots };
  })()`);
}

for (const [label, raw] of [
  ['unparseable json', '{not json at all'],
  ['literal null', 'null'],
  ['an array', '[1,2,3]'],
  ['a bare string', '"career"'],
  ['wrong version', '{"v":99,"shots":5}'],
  ['no version', '{"shots":5}'],
  ['valid v1 but EMPTY — no sub-objects', '{"v":1}'],
  ['valid v1 with null sub-objects', '{"v":1,"modes":null,"weapons":null,"ach":null,"hordeBest":null}'],
  ['absent', null],
]) {
  const r = await bootWith(raw);
  check(`boot survives ${label}`, r.menuUp && r.cloudBootSafe && r.shapeOk,
    JSON.stringify(r));
}

// The loader normalises onto a default shape, so the risk it introduces is the
// opposite one: silently DROPPING a real career. Prove a full profile round-trips.
{
  const real = {
    v: 1, shots: 1234, hits: 890, maxDmg: 97, longest: 4210, kills: 33, aces: 4,
    golfBest: 28, modes: { duel: { w: 12, l: 5 }, golf: { w: 3, l: 0 } },
    weapons: { cannon: 400, nuke: 7 }, hordeBest: { aliens: 14 },
    streak: 3, bestStreak: 7,   // Launch Bay fields: a complete career carries them too
    ach: { firstBlood: '2026-01-02', sniper: '2026-02-11' },
  };
  await evalJs(`try { localStorage.setItem('cc_career', ${JSON.stringify(JSON.stringify(real))}) } catch (e) {} 1`);
  await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
  for (let i = 0; i < 60; i++) {
    if (await evalJs('typeof PROF === "object" && PROF !== null').catch(() => false)) break;
    await sleep(200);
  }
  const got = await evalJs('JSON.parse(JSON.stringify(PROF))');
  // Compare by VALUE, not by serialised text: the loader builds its default
  // object first and then fills it, so key order legitimately differs from the
  // stored literal. A `JSON.stringify` comparison flags that as data loss when
  // nothing was lost — it did exactly that on the first run of this check.
  const deepEq = (a, b) => {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => deepEq(a[k], b[k]));
  };
  const same = deepEq(got, real);
  check('a complete career survives the loader untouched', same,
    same ? '' : `got ${JSON.stringify(got)}`);
}

// ---- done ------------------------------------------------------------------
ws.close();
clearTimeout(watchdog);
cleanup();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
