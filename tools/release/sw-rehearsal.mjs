// The stale-worker rehearsal: what a returning player's phone does on the first
// load after a release, played out against two real builds on one origin.
//
//   node tools/release/sw-rehearsal.mjs --old <dir> --new <dir> --old-v <n> --new-v <n> [--port 3899] [--dbg 9333]
//
// WHY THIS EXISTS: the service worker is the one part of a release that runs
// on the player's side and cannot be seen from the server. If the worker's
// VERSION does not move with the ?v= stamp, activate() never deletes the old
// cache and the player keeps an old app.js under the new index.html (the blank
// screen the Launch Bay cutover shipped, ISSUE-038). Rule 7c pins the two
// numbers in the source; this proves the behaviour, in a browser, across an
// upgrade, before a release is pushed. It lived in a scratchpad until World
// Boss build 10 and was lost; it is tracked now.
//
// Phase old: the old build is served and Chrome installs its worker. Phase new:
// the server is swapped for the new build on the SAME port and the SAME Chrome
// profile, as a deploy swaps it under a returning player. Both servers and
// Chrome die in the finally, and nothing here reaches past 127.0.0.1 (house
// rule 25: Chrome is told to resolve no other host, and the servers get no
// Supabase settings).
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : dflt; };
const OLD = opt('old'), NEW = opt('new'), OLD_V = opt('old-v'), NEW_V = opt('new-v');
const PORT = Number(opt('port', '3899')), DBG = Number(opt('dbg', '9333'));
if (!OLD || !NEW || !/^\d+$/.test(OLD_V || '') || !/^\d+$/.test(NEW_V || '') || !PORT || !DBG) {
  console.error('usage: node tools/release/sw-rehearsal.mjs --old <dir> --new <dir> --old-v <n> --new-v <n> [--port 3899] [--dbg 9333]');
  process.exit(2);
}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(CHROME)) { console.error(`FAIL no Chrome at ${CHROME}`); process.exit(1); }
for (const d of [OLD, NEW]) if (!existsSync(join(resolve(d), 'server.js'))) { console.error(`FAIL ${d} has no server.js`); process.exit(2); }

const ORIGIN = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });
let failed = 0;
const pass = (m) => console.log(`PASS ${m}`);
const fail = (m) => { failed++; console.log(`FAIL ${m}`); };
const check = (cond, m) => (cond ? pass(m) : fail(m));

let srv = null, chrome = null, prof = null, ws = null;
const stopServer = async () => {
  if (!srv) return;
  const s = srv; srv = null;
  const done = new Promise((r) => s.once('exit', r));
  try { s.kill('SIGKILL'); } catch {}
  await Promise.race([done, sleep(3000)]);
};
const cleanup = () => {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill('SIGKILL'); } catch {}
  try { srv && srv.kill('SIGKILL'); } catch {}
  try { prof && rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
};
process.on('exit', cleanup);
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });

const startServer = async (dir) => {
  const env = { ...process.env, PORT: String(PORT) };
  for (const k of Object.keys(env)) if (/^SUPABASE_/.test(k)) delete env[k];
  srv = spawn(process.execPath, ['server.js'], { cwd: resolve(dir), env, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { const r = await get(`${ORIGIN}/health`); if (r.ok) return; } catch {} await sleep(150); }
  throw new Error(`the server in ${dir} never answered /health on ${PORT}`);
};

// ---- Chrome over CDP ----
const CDP_MS = 15000;
let id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  const t = setTimeout(() => { pend.delete(i); rej(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pend.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description));
  return r.result.value;
};
const navigate = async (url) => {
  await send('Page.navigate', { url });
  for (let i = 0; i < 100; i++) { try { if (await ev('document.readyState') === 'complete') return; } catch {} await sleep(150); }
  throw new Error(`${url} never finished loading`);
};
const until = async (expr, ms) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) { try { last = await ev(expr); if (last) return last; } catch (e) { last = e.message; } await sleep(250); }
  return last;
};
const shellOf = (dir) => {
  const sw = readFileSync(join(resolve(dir), 'public/sw.js'), 'utf8');
  const block = sw.match(/const SHELL = \[([\s\S]*?)\]/);
  return block ? (block[1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1)) : [];
};
const keysIs = (v) => `caches.keys().then(k => JSON.stringify(k) === JSON.stringify(['cc-v${v}']))`;

try {
  // Phase old
  await startServer(OLD);
  prof = join(tmpdir(), `cc-swreh-${DBG}`); rmSync(prof, { recursive: true, force: true });
  chrome = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${DBG}`, `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
  let wsUrl = null;
  for (let i = 0; i < 60 && !wsUrl; i++) {
    try { const l = await (await get(`http://127.0.0.1:${DBG}/json/list`)).json(); wsUrl = (l.find((t) => t.type === 'page') || {}).webSocketDebuggerUrl || null; } catch {}
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) throw new Error('Chrome never offered a page to drive');
  ws = new WebSocket(wsUrl);
  await Promise.race([new Promise((r) => (ws.onopen = r)), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
  ws.onmessage = (e) => { const m = JSON.parse(e.data); const p = pend.get(m.id); if (!p) return; pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ccNoIntro = true;' });

  await navigate(`${ORIGIN}/`);
  const controlled = await until(`!!navigator.serviceWorker.controller || navigator.serviceWorker.ready.then(() => false)`, 20000);
  if (!controlled) {   // first load registers; the worker claims the page on activate, a reload settles it
    await until(`navigator.serviceWorker.ready.then(() => true)`, 20000);
    await navigate(`${ORIGIN}/`);
  }
  const oldReady = await until(`!!navigator.serviceWorker.controller && ${keysIs(OLD_V)}`, 20000);
  check(oldReady === true, `old build (?v=${OLD_V}) is installed: a worker controls the page and the caches are exactly cc-v${OLD_V}`);

  // Phase new: same port, same profile
  await stopServer();
  await startServer(NEW);
  await navigate(`${ORIGIN}/`);
  const first = await ev(`JSON.stringify({
    src: [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')).filter(u => /^app\\.js/.test(u)),
    ran: performance.getEntriesByType('resource').some(r => r.name.endsWith('/app.js?v=${NEW_V}'))
  })`).then(JSON.parse);
  check(first.src.length === 1 && first.src[0] === `app.js?v=${NEW_V}` && first.ran,
    `(1) the first navigation references app.js?v=${NEW_V} and it ran (document says ${JSON.stringify(first.src)}, fetched: ${first.ran})`);

  const swapped = await until(keysIs(NEW_V), 20000);
  const keys = await ev(`caches.keys().then(k => JSON.stringify(k))`);
  check(swapped === true, `(2) within 20 s the caches are exactly cc-v${NEW_V}, the old one deleted (they are ${keys})`);

  await navigate(`${ORIGIN}/`);
  const state = await until(`navigator.serviceWorker.getRegistration().then(r => !!(r && r.active && !r.waiting && !r.installing && navigator.serviceWorker.controller && navigator.serviceWorker.controller.state === 'activated'))`, 20000);
  const hit = await ev(`caches.match('app.js?v=${NEW_V}').then(r => !!r)`);
  check(state === true && hit === true,
    `(3) after one reload the new worker controls the page (settled: ${state}) and caches.match('app.js?v=${NEW_V}') resolves (${hit})`);

  const want = shellOf(NEW);
  const held = await ev(`caches.open('cc-v${NEW_V}').then(c => c.keys()).then(rs => JSON.stringify(rs.map(r => r.url)))`).then(JSON.parse);
  const heldSet = new Set(held);
  const absent = want.filter((e) => !heldSet.has(new URL(e, `${ORIGIN}/`).href));
  check(want.length > 0 && absent.length === 0,
    `(4) every one of the ${want.length} SHELL entries of the new sw.js is in cc-v${NEW_V}${absent.length ? `; missing: ${absent.slice(0, 8).join(', ')}${absent.length > 8 ? ` and ${absent.length - 8} more` : ''}` : ''}`);
} catch (e) {
  fail(`the rehearsal could not run: ${e.message}`);
} finally {
  cleanup();
}
console.log(failed ? 'rehearsal: FAIL' : 'rehearsal: PASS');
process.exit(failed ? 1 : 0);
