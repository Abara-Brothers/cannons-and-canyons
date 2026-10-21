// THE DEPLOY FREEZE (spec 13.3, the owner's answer 30): the rule in
// tools/hooks/freeze-check.mjs, its command line, and the pre-push hook that
// runs it. Headless: every /health here is a stub on this machine's own free
// ports, and every child process is pointed at one, so this suite never reads
// the live server.
//
// WHY THIS EXISTS: a push to main is a deploy, a deploy restarts the server, and
// a restart ends every World Boss fight in progress. The owner asked for no
// deploys from 30 minutes before a spawn until the event has ended. The hook
// keeps that promise only if the rule is right at its edges, if a live server
// that cannot be read refuses the push rather than allowing it, and if the hook
// asks before the suite and again after it (the suite runs long enough for a
// spawn window to open meanwhile). Each of those is pinned below.
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, writeSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = path.join(ROOT, 'tools/hooks/freeze-check.mjs');
const HOOK = path.join(ROOT, 'tools/hooks/pre-push');

const errors = [];
const ok = (m) => console.log('  ok — ' + m);
const fail = (m) => { errors.push(m); console.error('FAIL ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (cond, okMsg, failMsg) => (cond ? ok(okMsg) : fail(failMsg));

// ---- stub /health servers ---------------------------------------------------
// answer(n) is called with the request's number (1, 2, ...) and returns
// { status, body } (a string body is sent as it is), or 'hang' to never answer.
const stubs = [];
function stub(answer) {
  return new Promise((resolve, reject) => {
    const s = { hits: 0 };
    s.server = http.createServer((req, res) => {
      s.hits += 1;
      const a = answer(s.hits);
      if (a === 'hang') return;
      res.writeHead(a.status || 200, { 'content-type': 'application/json', connection: 'close' });
      res.end(typeof a.body === 'string' ? a.body : JSON.stringify(a.body));
    });
    s.server.on('error', reject);
    s.server.listen(0, '127.0.0.1', () => {
      s.url = `http://127.0.0.1:${s.server.address().port}/health`;
      stubs.push(s);
      resolve(s);
    });
  });
}
const closeStub = (s) => new Promise((r) => {
  if (typeof s.server.closeAllConnections === 'function') s.server.closeAllConnections();
  s.server.close(() => r());
});
const freePort = () => new Promise((res, rej) => {
  const s = net.createServer();
  s.on('error', rej);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

// Every child gets a /health on this machine, never the live default, and no
// GIT_* variables: under a real pre-push run git exports GIT_DIR, which would
// point the scratch repository's git commands at this checkout instead.
function childEnv(extra) {
  if (!extra || !extra.CC_HEALTH_URL) throw new Error('a child process without a stub /health would read the live server');
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return { ...env, CC_HEALTH_TIMEOUT_MS: '3000', ...extra };
}

// Runs a child in its own process group and kills the whole group at limitMs,
// so a hook that wrongly starts a suite is stopped rather than left running.
function runChild(argv, { cwd = ROOT, env, input = '', limitMs = 10000 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(argv[0], argv.slice(1), { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let killed = false;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      killed = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }, limitMs);
    child.on('error', (e) => { stderr += String(e); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, ms: Date.now() - t0, killed }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const SHA_A = 'a'.repeat(40);
const SHA_0 = '0'.repeat(40);
const PUSH_MAIN = `refs/heads/main ${SHA_A} refs/heads/main ${SHA_0}\n`;
const PUSH_OTHER = `refs/heads/other ${SHA_A} refs/heads/other ${SHA_0}\n`;
const DELETE_MAIN = `(delete) ${SHA_0} refs/heads/main ${SHA_A}\n`;

// A run that ends before its last line (something called process.exit under
// it, such as a command line run on import) fails loudly, whatever code it
// exited with. writeSync, because an 'exit' listener cannot wait for a pipe.
let finished = false;
process.on('exit', (code) => {
  if (finished) return;
  writeSync(2, `FAIL the suite ended early (exit ${code}) before its last check; did importing freeze-check.mjs run its command line?\n`);
  process.exitCode = 1;
});

// ---- 0. Importing the module runs no command line (RL-24) -------------------
// CC_HEALTH_URL points at a stub that answers 503 BEFORE the import: if the
// module ran its CLI on import, it would read this stub (never the live server)
// and end this process early, a visible failure rather than a silent pass.
const importGuard = await stub(() => ({ status: 503, body: 'no' }));
process.env.CC_HEALTH_URL = importGuard.url;
process.env.CC_HEALTH_TIMEOUT_MS = '500';
const { freezeVerdict } = await import('../tools/hooks/freeze-check.mjs');
await sleep(400);
check(importGuard.hits === 0,
  'importing freeze-check.mjs reads no /health: its command line runs only as the entry module',
  `importing freeze-check.mjs read /health ${importGuard.hits} time(s): its command line runs on import, so every suite run would read the live server`);

// ---- 1. The rule ------------------------------------------------------------
{
  const now = Date.parse('2026-10-28T02:00:00Z');
  const wb = (o) => ({ ok: true, worldBoss: { state: 'scheduled', freeze: false, nextSpawnAt: null, ...o } });
  const CASES = [
    // The 14 cases Plan R pins.
    ['unreachable', null, false],
    ['no worldBoss (build 9)', { ok: true, version: '1.0.0+9' }, true],
    ['migration_missing', wb({ state: 'migration_missing' }), true],
    ['off', wb({ state: 'off' }), true],
    ['36 min ahead', wb({ nextSpawnAt: '2026-10-28T02:36:00Z' }), true],
    ['34:59 ahead', wb({ nextSpawnAt: '2026-10-28T02:34:59Z' }), false],
    ['33 min ahead', wb({ nextSpawnAt: '2026-10-28T02:33:00Z' }), false],
    ['freeze true', wb({ freeze: true, nextSpawnAt: '2026-10-28T05:00:00Z' }), false],
    ['live', wb({ state: 'live' }), false],
    ['finishing', wb({ state: 'finishing' }), false],
    ['recovering', wb({ state: 'recovering' }), false],
    ['15 min past, freeze false', wb({ nextSpawnAt: '2026-10-28T01:45:00Z' }), false],
    ['31 min past', wb({ nextSpawnAt: '2026-10-28T01:29:00Z' }), true],
    ['ms number 10 min ahead', wb({ nextSpawnAt: now + 600000 }), false],
    // The rule's other words and its two edges ("less than" is strict).
    ['unconfigured', wb({ state: 'unconfigured' }), true],
    ['scheduled, nothing next', wb({}), true],
    ['exactly 35 min ahead', wb({ nextSpawnAt: '2026-10-28T02:35:00Z' }), true],
    ['exactly 30 min past', wb({ nextSpawnAt: '2026-10-28T01:30:00Z' }), true],
    ['at the spawn time', wb({ nextSpawnAt: '2026-10-28T02:00:00Z' }), false],
    ['ms number 3 h ahead', wb({ nextSpawnAt: now + 3 * 3600000 }), true],
    // An answer that is not the shape /health gives cannot say whether a fight
    // is due, so it refuses as an unreadable one does.
    ['answer is an array', [], false],
    ['answer is a number', 42, false],
    ['worldBoss is null', { ok: true, worldBoss: null }, false],
    ['nextSpawnAt not a time', wb({ nextSpawnAt: 'soon' }), false],
    ['nextSpawnAt a boolean', wb({ nextSpawnAt: true }), false],
    ['nextSpawnAt out of range', wb({ nextSpawnAt: 1e20 }), false],
  ];
  const sentence = (s) => typeof s === 'string' && /^[A-Z].*\.$/.test(s) && s.length > 20;
  for (const [name, h, want] of CASES) {
    let v;
    try { v = freezeVerdict(h, now); } catch (e) { fail(`${name}: freezeVerdict threw ${e && e.message}`); continue; }
    if (!v || v.push !== want) fail(`${name}: push ${v && v.push}, want ${want} (${v && v.why})`);
    else if (!sentence(v.why)) fail(`${name}: why is not a sentence: ${JSON.stringify(v.why)}`);
    else ok(`${name}: ${want ? 'push' : 'refuse'} — ${v.why}`);
  }
  const r = freezeVerdict(null, now, 'HTTP 503');
  check(r.push === false && r.why.includes('HTTP 503'),
    'an unreadable /health names its reason in the refusal',
    `an unreadable /health does not name its reason: ${JSON.stringify(r)}`);
}

// ---- 2. The command line, against stub servers ------------------------------
{
  const wbLive = (o) => ({ ok: true, worldBoss: { state: 'scheduled', freeze: false, nextSpawnAt: null, ...o } });
  const cli = async (answer, extra = {}) => {
    const s = await stub(answer);
    const r = await runChild([process.execPath, CHECK], { env: childEnv({ CC_HEALTH_URL: s.url, ...extra }) });
    r.hits = s.hits;
    await closeStub(s);
    return r;
  };

  let r = await cli(() => ({ body: { ok: true } }));
  check(r.code === 0 && /^freeze-check: push allowed\./m.test(r.stdout) && r.hits === 1,
    'CLI: {ok:true} (no worldBoss) exits 0 and says the push is allowed',
    `CLI: {ok:true} gave exit ${r.code}, hits ${r.hits}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ body: wbLive({ freeze: true }) }));
  check(r.code === 1 && /freeze/.test(r.stderr) && /^freeze-check: push refused\./m.test(r.stderr),
    'CLI: freeze true exits 1 with the freeze named on stderr',
    `CLI: freeze true gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ body: wbLive({ nextSpawnAt: new Date(Date.now() + 10 * 60000).toISOString() }) }));
  check(r.code === 1 && /less than 35 minutes away/.test(r.stderr),
    'CLI: a spawn 10 minutes from now (the real clock) exits 1',
    `CLI: a spawn 10 minutes from now gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ body: wbLive({ nextSpawnAt: new Date(Date.now() + 3 * 3600000).toISOString() }) }));
  check(r.code === 0 && /^freeze-check: push allowed\./m.test(r.stdout),
    'CLI: a spawn 3 hours from now exits 0',
    `CLI: a spawn 3 hours from now gave exit ${r.code}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ status: 503, body: { ok: false } }));
  check(r.code === 1 && /HTTP 503/.test(r.stderr),
    'CLI: HTTP 503 exits 1 and names the status',
    `CLI: HTTP 503 gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ body: 'not json' }));
  check(r.code === 1 && /not JSON/.test(r.stderr),
    'CLI: a body that is not JSON exits 1',
    `CLI: body "not json" gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => ({ body: '[1,2]' }));
  check(r.code === 1 && /not a JSON object/.test(r.stderr),
    'CLI: JSON that is not an object exits 1',
    `CLI: body [1,2] gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);

  r = await cli(() => 'hang', { CC_HEALTH_TIMEOUT_MS: '500' });
  check(r.code === 1 && r.ms < 2000 && /500 ms/.test(r.stderr),
    `CLI: a server that never answers exits 1 after the 500 ms timeout (${r.ms} ms)`,
    `CLI: a server that never answers gave exit ${r.code} after ${r.ms} ms, stderr ${JSON.stringify(r.stderr)}`);

  const dead = `http://127.0.0.1:${await freePort()}/health`;
  r = await runChild([process.execPath, CHECK], { env: childEnv({ CC_HEALTH_URL: dead }) });
  check(r.code === 1 && /could not be read/.test(r.stderr),
    'CLI: a closed port exits 1',
    `CLI: a closed port gave exit ${r.code}, stderr ${JSON.stringify(r.stderr)}`);
}

// ---- 3. The hook in place ---------------------------------------------------
// The real tools/hooks/pre-push in this checkout. A refused push must stop
// before the suite: the process group is killed at 5 s, and PORT is a free one,
// so a hook that wrongly started the suite is caught here and cannot touch
// another run's port or logs.
{
  const freezeStub = await stub(() => ({ body: { ok: true, worldBoss: { state: 'scheduled', freeze: true, nextSpawnAt: null } } }));
  const env = childEnv({ CC_HEALTH_URL: freezeStub.url, PORT: String(await freePort()) });
  let r = await runChild(['bash', HOOK], { env, input: PUSH_MAIN, limitMs: 5000 });
  check(!r.killed && r.code === 1 && /PUSH REFUSED/.test(r.stderr) && /freeze/.test(r.stderr)
      && /--no-verify/.test(r.stderr) && !/running the suite/.test(r.stdout) && freezeStub.hits === 1,
    `hook: a push to main during the freeze is refused before the suite (${r.ms} ms), naming the reason and --no-verify`,
    `hook: a push to main during the freeze gave exit ${r.code}, killed ${r.killed}, ${r.ms} ms, hits ${freezeStub.hits}, stdout ${JSON.stringify(r.stdout.slice(0, 300))}, stderr ${JSON.stringify(r.stderr.slice(0, 600))}`);

  const before = freezeStub.hits;
  r = await runChild(['bash', HOOK], { env, input: PUSH_OTHER, limitMs: 5000 });
  check(r.code === 0 && r.ms < 2000 && freezeStub.hits === before,
    `hook: a push to another branch exits 0 at once (${r.ms} ms) without reading /health`,
    `hook: a push to refs/heads/other gave exit ${r.code} after ${r.ms} ms, hits ${freezeStub.hits - before}`);

  r = await runChild(['bash', HOOK], { env, input: DELETE_MAIN, limitMs: 5000 });
  check(r.code === 0 && freezeStub.hits === before,
    'hook: deleting main (a zero sha, nothing deploys) exits 0 without reading /health',
    `hook: deleting main gave exit ${r.code}, hits ${freezeStub.hits - before}`);
  await closeStub(freezeStub);
}

// ---- 4. The hook around a suite, in a scratch repository --------------------
// A scratch git repository holds byte copies of the hook and the check, and a
// stand-in test/run-all.sh that leaves a mark and exits with STUB_SUITE_RC. So
// the hook's order is proven with the real files: the check, then the suite,
// then the check again (RL-23), and the suite never starts after a refusal.
{
  const scratch = mkdtempSync(path.join(tmpdir(), 'cc-freeze-'));
  try {
    const gitEnv = childEnv({ CC_HEALTH_URL: 'http://127.0.0.1:9/health' });
    execFileSync('git', ['init', '-q'], { cwd: scratch, env: gitEnv, stdio: 'ignore' });
    mkdirSync(path.join(scratch, 'tools/hooks'), { recursive: true });
    mkdirSync(path.join(scratch, 'test'), { recursive: true });
    copyFileSync(HOOK, path.join(scratch, 'tools/hooks/pre-push'));
    copyFileSync(CHECK, path.join(scratch, 'tools/hooks/freeze-check.mjs'));
    writeFileSync(path.join(scratch, 'test/run-all.sh'),
      '#!/usr/bin/env bash\n# A stand-in for the suite: it leaves a mark and exits as told.\ntouch suite-ran\nexit "${STUB_SUITE_RC:-0}"\n');
    const MARK = path.join(scratch, 'suite-ran');
    const hookIn = async (answer, extra = {}) => {
      rmSync(MARK, { force: true });
      const s = await stub(answer);
      const r = await runChild(['bash', path.join(scratch, 'tools/hooks/pre-push')],
        { cwd: scratch, env: childEnv({ CC_HEALTH_URL: s.url, ...extra }), input: PUSH_MAIN, limitMs: 15000 });
      r.hits = s.hits;
      r.suiteRan = existsSync(MARK);
      await closeStub(s);
      return r;
    };
    const quiet = { ok: true, worldBoss: { state: 'scheduled', freeze: false, nextSpawnAt: null } };
    const frozen = { ok: true, worldBoss: { state: 'scheduled', freeze: true, nextSpawnAt: null } };

    let r = await hookIn(() => ({ body: quiet }));
    check(r.code === 0 && r.suiteRan && r.hits === 2 && /suite green — pushing/.test(r.stdout),
      'scratch hook: no freeze -> check, suite, check again, push (2 reads)',
      `scratch hook: no freeze gave exit ${r.code}, suite ran ${r.suiteRan}, hits ${r.hits}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr)}`);

    r = await hookIn((n) => ({ body: n === 1 ? quiet : frozen }));
    check(r.code === 1 && r.suiteRan && r.hits === 2 && /PUSH REFUSED/.test(r.stderr) && /freeze/.test(r.stderr)
        && !/suite green — pushing/.test(r.stdout),
      'scratch hook: a freeze that begins while the suite runs refuses the push after it (RL-23)',
      `scratch hook: freeze after the suite gave exit ${r.code}, suite ran ${r.suiteRan}, hits ${r.hits}, stdout ${JSON.stringify(r.stdout)}, stderr ${JSON.stringify(r.stderr)}`);

    r = await hookIn(() => ({ body: frozen }));
    check(r.code === 1 && !r.suiteRan && r.hits === 1 && /PUSH REFUSED/.test(r.stderr),
      'scratch hook: a freeze before the suite refuses and the suite never starts',
      `scratch hook: freeze before the suite gave exit ${r.code}, suite ran ${r.suiteRan}, hits ${r.hits}, stderr ${JSON.stringify(r.stderr)}`);

    r = await hookIn(() => ({ status: 503, body: { ok: false } }));
    check(r.code === 1 && !r.suiteRan && /PUSH REFUSED/.test(r.stderr) && /HTTP 503/.test(r.stderr),
      'scratch hook: an unreadable /health refuses with its reason and the suite never starts',
      `scratch hook: HTTP 503 gave exit ${r.code}, suite ran ${r.suiteRan}, stderr ${JSON.stringify(r.stderr)}`);

    r = await hookIn(() => ({ body: quiet }), { STUB_SUITE_RC: '1' });
    check(r.code === 1 && r.suiteRan && r.hits === 1 && /the suite failed/.test(r.stderr),
      'scratch hook: a failing suite still refuses as before (1 read)',
      `scratch hook: failing suite gave exit ${r.code}, suite ran ${r.suiteRan}, hits ${r.hits}, stderr ${JSON.stringify(r.stderr)}`);

    // A check that exits 0 without saying "push allowed" (an edit that stopped
    // its command line from running) must not open the gate.
    writeFileSync(path.join(scratch, 'tools/hooks/freeze-check.mjs'), '// A check that says nothing and exits 0.\n');
    r = await hookIn(() => ({ body: quiet }));
    check(r.code === 1 && !r.suiteRan && /PUSH REFUSED/.test(r.stderr),
      'scratch hook: a check that exits 0 without its verdict refuses the push',
      `scratch hook: a silent check gave exit ${r.code}, suite ran ${r.suiteRan}, stderr ${JSON.stringify(r.stderr)}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

await Promise.all(stubs.filter((s) => s.server.listening).map(closeStub));
finished = true;
console.log(errors.length ? `\n${errors.length} FAILED` : '\nall freeze checks passed');
process.exit(errors.length ? 1 : 0);
