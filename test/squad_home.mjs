// The squad on home, in a real page (build 10, task Q4; World Boss spec 9.2,
// owner answers 51, 62 and 64): your squad mates' tanks stand beside yours in
// their own paint, with their callsigns and a READY tick on the top layer, and
// each empty seat is a faint plus that opens Manage squad. The layout is
// option C, "You in front, mates a step back", whose tables are the private
// preview's layouts.json, copied into bay.js (HSQ, Bay.hsqSpots) and into
// LAYOUT_C below. Headless Chrome over CDP; skips without Chrome like the
// other client suites. The socket is a STUB: nothing here reaches a real
// squad server, and nothing reaches a real backend at all.
//
// WHY THIS EXISTS. The seats are positional markup that home's morph patches
// in place, a tank drawn through the locked drawTank at a seat no match uses,
// a name a player typed, and the owner's size rule (answer 62: the tanks
// shrink by one shared factor as the squad grows, and the names are the top
// layer). Each of those fails silently: a stale tank in an emptied seat, a
// pennant drawn in your own blue, a name read as markup, a seat that eats the
// tap meant for the board under it, a mate drawn bigger than you, a barrel
// over a name, a tank under the World Boss timer.
//
// EVERY CDP CALL HAS A DEADLINE, and so does the whole run: a Chrome that
// stops answering must fail this suite loudly, never hang the pre-push hook.
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(CHROME)) { console.log(`SKIP  squad_home tests -- no Chrome at ${CHROME}`); process.exit(3); }
const ROOT = fileURLToPath(new URL('..', import.meta.url));   // decoded: the path has spaces
const CDP_MS = 15000;                                           // one call
// The whole suite: about a minute and a half on its own; a busy machine
// running other suites at the same time must not trip the watchdog meant for
// a hung Chrome.
const RUN_MS = 300000;
const errors = [];
const ok = (m) => console.log('  ok -- ' + m);
const fail = (m) => { errors.push(m); console.error('FAIL ' + m); };
const check = (m, cond, detail) => (cond ? ok(m) : fail(m + (detail ? ' -- ' + detail : '')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const get = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });

let srv = null, chrome = null, prof = null;
// SIGKILL: a stopped process ignores SIGTERM until it is continued, so a
// frozen Chrome -- the hang the deadlines exist for -- would outlive SIGTERM.
const cleanup = () => {
  try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv && srv.kill('SIGKILL'); } catch {}
  try { prof && rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 }); } catch {}
};
process.on('exit', cleanup);
// An interrupted run cleans up too, and exits as a shell reports a signal.
for (const [sig, n] of [['SIGINT', 2], ['SIGTERM', 15], ['SIGHUP', 1]]) process.on(sig, () => { cleanup(); process.exit(128 + n); });
const watchdog = setTimeout(() => { console.error(`FAIL squad_home overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);

// ONE CHECK AT A TIME, ON REQUEST: SQUAD_HOME_ONLY=sh4,sh13 runs only those
// (a fault injection takes the check that pins the line it changed). Unset,
// everything runs.
const ONLY = (process.env.SQUAD_HOME_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);

const appPort = await freePort();
srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(appPort) }, stdio: 'ignore' });
for (let i = 0; i < 80; i++) { try { await get(`http://127.0.0.1:${appPort}/health`); break; } catch {} await sleep(150); }
const dbg = await freePort(); prof = join(tmpdir(), `cc-sqh-${dbg}`); rmSync(prof, { recursive: true, force: true });
// House rule 25: this Chrome resolves no host but this machine.
chrome = spawn(CHROME, ['--headless=new', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', `--remote-debugging-port=${dbg}`, `--user-data-dir=${prof}`, '--no-first-run', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 60; i++) { try { const l = await (await get(`http://127.0.0.1:${dbg}/json/list`)).json(); const p = l.find((t) => t.type === 'page'); if (p?.webSocketDebuggerUrl) { wsUrl = p.webSocketDebuggerUrl; break; } } catch {} await sleep(200); }
if (!wsUrl) { console.error('FAIL squad_home: Chrome never offered a page to drive'); process.exit(1); }
let id = 0; const pend = new Map(); const ws = new WebSocket(wsUrl);
await Promise.race([new Promise((r) => (ws.onopen = r)), sleep(CDP_MS).then(() => { throw new Error('CDP socket never opened'); })]);
ws.onmessage = (e) => { const m = JSON.parse(e.data); const p = pend.get(m.id); if (!p) return; pend.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); };
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id;
  const t = setTimeout(() => { pend.delete(i); rej(new Error(`CDP ${method} gave no answer in ${CDP_MS} ms`)); }, CDP_MS);
  pend.set(i, { resolve: (v) => { clearTimeout(t); res(v); }, reject: (e) => { clearTimeout(t); rej(e); } });
  ws.send(JSON.stringify({ id: i, method, params }));
});
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + JSON.stringify(r.exceptionDetails.exception && r.exceptionDetails.exception.description)); return r.result.value; };

// The cold-start intro is off (test/intro.mjs owns it), and nothing reaches a
// real backend, production least of all.
await send('Page.enable'); await send('Network.enable');
await send('Network.setBlockedURLs', { urls: ['*supabase.co*', '*googleapis*', '*abarabrothers.com*'] });
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.__ccNoIntro = true;' });

// House rule 27: synthetic ids only.
const ME = '00000000-0000-4000-8000-000000000006';
const LINKED = `{ id: '${ME}', anonymous: false, google: true, apple: false, email: 'me@example.com', accounts: [{ provider: 'google', email: 'me@example.com' }] }`;
const GUEST  = `{ id: '00000000-0000-4000-8000-000000000007', anonymous: true, google: false, apple: false, email: null, accounts: [] }`;
const ACC = { in: LINKED, guest: GUEST, out: 'null' };

// THE SOCKET BECOMES A RECORDER, and the account is set the way app.js reads
// it: test/squad_ui.mjs's stubSocket and setWho, copied as the plan mandates
// (ruling RL-31: one self-contained harness per CDP suite).
const stubSocket = () => ev(`(() => {
  const real = S.ws;
  if (real) { try { real.onclose = null; real.onmessage = null; real.onerror = null; real.close(); } catch {} }
  window.__connect = window.__connect || connect;
  window.connect = () => {};
  window.__tx = [];
  S.ws = { readyState: 1, send(s) { window.__tx.push(JSON.parse(s)); } };
  S.connected = true; S.local = false;
  window.CC_SOCIAL = null; window.CC_SOCIAL_ERR = ''; window.CC_SOCIAL_ASKING = false;
  return true;
})()`);
const setWho = (who, hidden = false) => ev(`(() => {
  const b = $('accountBtn'); b.classList.toggle('hidden', ${hidden}); b.dataset.state = ${JSON.stringify(who)};
  window.CC_ACCOUNT = ${ACC[who]}; document.dispatchEvent(new CustomEvent('cc:account'));
  for (const f of window.__tx.filter((x) => x.type === 'friends')) handle({ type: 'friends', error: 'unavailable', id: f.id });
  window.CC_SOCIAL_ERR = '';
  return true; })()`);
const up = (on) => ev(`(S.ws.readyState = ${on ? 1 : 3}, true)`);

// A ROSTER ROW and A ROSTER PUSH (no request id, as the server fans one out),
// through app.js's real handle(), so the real CC_SQUAD write and the real
// cc:squad repaint of home are what is measured. Every row carries `rid` and,
// unless a check says otherwise, the paint the server sends since Q2 (`skin`).
const RID = (tag) => (tag + '0'.repeat(32)).slice(0, 32);
let rn = 0;
const M = (o) => Object.assign({ id: null, rid: RID('f' + (++rn).toString(16)), callsign: null, guest: false, online: true, ready: false, dropped: false, skin: 'olive' }, o);
const YOU = (o) => M(Object.assign({ id: ME, rid: RID('a1'), callsign: 'Dusty Crag' }, o));
const fits = (n) => ({ duel: n === 2, ffa: n >= 2 && n <= 4, boss: n >= 1 && n <= 2, aliens: n >= 1 && n <= 2, golf: n >= 1 && n <= 4 });
const roster = async (members, you = 0, patch = {}) => {
  await ev(`(handle(Object.assign({ type: 'squad', op: 'state', code: 'QK7T', leader: ${JSON.stringify(ME)}, mode: 'ffa', tees: null, max: null,
    you: ${you}, held: true, members: ${JSON.stringify(members)}, fits: ${JSON.stringify(fits(members.length))} }, ${JSON.stringify(patch)})), true)`);
  await sleep(90);
};
const noSquad = async () => { await ev(`(handle({ type: 'squad', op: 'gone' }), true)`); await sleep(90); };
const W16 = 'W'.repeat(16), W15 = 'W'.repeat(15), WI = 'W'.repeat(15) + 'i';
// The preview's checked squads (task Q1, answer 62), with you first: the
// brief's, Q5's (a 15-W guest in seat 3) and the worst case, every mate a
// 16-W name and ready (the tick widens the pill).
const BRIEF4 = () => [YOU(), M({ callsign: 'Steel Mule', skin: 'desert', ready: true }), M({ callsign: 'Ridge Pike', skin: 'jungle' }), M({ callsign: WI, skin: 'arctic', ready: true })];
const Q5SQ = () => [YOU(), M({ callsign: 'Steel Mule', skin: 'desert' }), M({ guest: true, callsign: W15, skin: 'desert' }), M({ callsign: WI, skin: 'gold' })];
const WORST = (n) => [YOU({ ready: true }), ...[1, 2, 3].slice(0, n - 1).map(() => M({ callsign: W16, ready: true, skin: 'midnight' }))];

// LAYOUT C, as the preview's layouts.json has it (the owner's pick, Round 18
// answer 64), less its `nudged` record and `fits` flag: bay.js must hold
// exactly this.
const S_ = (cx, cy, w) => ({ cx, cy, w });
const LAYOUT_C = {
  name: 'You in front, mates a step back',
  factor: { 1: 1, 2: 0.6, 3: 0.44, 4: 0.44 },
  sizes: {
    1: { you: { cx: 466, cy: 320, w: 204, sink: 20 }, spots: [S_(323, 310, 81), S_(609, 310, 81), S_(646, 232, 81)] },
    2: { you: { cx: 466, cy: 320, w: 122, sink: 12 }, spots: [S_(297, 307, 110), S_(568, 310, 81), S_(646, 310, 81)] },
    3: { you: { cx: 466, cy: 320, w: 90, sink: 9 }, spots: [S_(318, 310, 81), S_(556, 314, 81), S_(650, 310, 81)] },
    4: { you: { cx: 466, cy: 320, w: 90, sink: 9 }, spots: [S_(318, 310, 81), S_(556, 314, 81), S_(653, 274, 81)] },
  },
  spots: [S_(318, 310, 81), S_(556, 314, 81), S_(653, 274, 81)],
};

// THE VIEWPORTS (home_fit's eight); the iPhone 17's safe areas emulated as
// home_fit emulates them.
const IPHONE17 = ':root{--sa-l:62px;--sa-r:62px;--sa-b:21px;--sa-t:0px}';
const VP = {
  v667: { name: '667x375', w: 667, h: 375 }, v812: { name: '812x375', w: 812, h: 375 }, v874: { name: '874x402', w: 874, h: 402 },
  i17: { name: '874x402 iPhone 17 safe areas', w: 874, h: 402, css: IPHONE17 }, v932: { name: '932x430', w: 932, h: 430 },
  v568: { name: '568x320', w: 568, h: 320 }, pad: { name: '1194x834 iPad', w: 1194, h: 834 }, port: { name: '834x1194 iPad portrait', w: 834, h: 1194 },
};
// Frozen motion (test only), so every box is where its layout puts it and
// every tank stands at the bottom of its bob.
const QUIET = '*,*::before,*::after{transition:none !important;animation:none !important}';
const style = (sid, css) => ev(`(() => { let s = document.getElementById(${JSON.stringify(sid)}); if (!s) { s = document.createElement('style'); s.id = ${JSON.stringify(sid)}; document.head.appendChild(s); }
  s.textContent = ${JSON.stringify(css || '')}; return true; })()`);
const view = async (v) => {
  await send('Emulation.setDeviceMetricsOverride', { width: v.w, height: v.h, deviceScaleFactor: 2, mobile: true });
  await style('sqh-sa', v.css || '');
  await ev(`(Bay.show('settings'), Bay.show('home'), true)`);
  await sleep(160);
  await ev(`document.fonts.ready.then(() => true)`);
};
const home = () => ev(`(Bay.show('home'), true)`);
const load = async () => {
  await send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: `http://127.0.0.1:${appPort}/` });
  for (let i = 0; i < 80; i++) {
    if (await ev('!!window.Bay && typeof handle === "function" && !!document.querySelector("#bay .stage .lbar")').catch(() => false)) {
      for (let k = 0; k < 40 && (await ev(`document.getElementById('bay').classList.contains('enter')`)); k++) await sleep(100);
      await ev(`document.fonts.ready.then(() => true)`);
      return true;
    }
    await sleep(200);
  }
  return false;
};

// ONE READER FOR THE SEATS. Visible means rendered: a node carrying .hidden is
// in the tree for the morph's sake and says nothing. Each seat's expected
// sprite is asked of Bay.tankURL at the seat and the width the layout gives
// it, so a wrong seat, size or paint cannot read as right.
const SEATS = `(() => {
  const vis = (e) => !!e && !e.closest('.hidden') && e.getClientRects().length > 0;
  const q = (s) => document.querySelector(s);
  const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:-9999px;top:0;height:0;width:' + css; document.body.appendChild(d); const b = d.getBoundingClientRect(); d.remove(); return Math.max(b.width, b.height); };
  const u = len('calc(var(--u) * 1000)') / 1000;
  const spots = [...document.querySelectorAll('#bay .stage > .hsq > .hsqs')];
  const names = [...document.querySelectorAll('#bay .stage > .hsqnl > .hsqn')];
  return {
    u, scr: q('#bay').dataset.scr, nSpots: spots.length, nNames: names.length,
    layers: [...q('#bay .stage').children].map((c) => c.className.split(' ')[0]).filter((c) => ['hsq', 'plat', 'refl', 'tankw', 'hsqnl'].includes(c)),
    // Your tank's image that stays: a change of sprite crossfades the old one out (bay.js crossfade).
    you: { src: [...document.querySelectorAll('#bay .stage > .tankw > img')].filter((i) => !i.classList.contains('xf-out')).pop().getAttribute('src'), tk: q('#bay .stage > .tankw').getAttribute('data-tk') },
    seats: spots.map((s, i) => {
      const t = s.querySelector(':scope > .hsqt'), img = t && t.querySelector('img'), e = s.querySelector(':scope > .hsqe'), p = s.querySelector(':scope > .hsqp');
      const n = names[i], nt = n && n.querySelector('.hsqnt'), k = n && n.querySelector('.hsqk');
      return { spot: s.getAttribute('data-spot'), kids: [...s.children].map((c) => c.className.split(' ')[0]), dim: s.classList.contains('dim'),
        tank: vis(t), src: img ? img.getAttribute('src') : null, op: t ? getComputedStyle(t).opacity : null, tk: t && t.getAttribute('data-tk'),
        disc: vis(p), plus: vis(e), plusSvg: !!(e && e.querySelector('svg')), plusText: e ? e.textContent.trim() : null, go: e && e.getAttribute('data-go'),
        label: e && e.getAttribute('aria-label'), aria: [p, t].map((x) => x && x.getAttribute('aria-hidden')),
        nameSpot: n && n.getAttribute('data-spot'), name: vis(n) ? nt.textContent : null, nameHidden: n ? n.classList.contains('hidden') : null,
        nameAria: n && n.getAttribute('aria-hidden'), tick: vis(k), tickSvg: !!(k && k.querySelector('svg')), nameImgs: n ? n.querySelectorAll('img').length : -1 };
    }),
  };
})()`;
const seats = () => ev(SEATS);
// What each filled seat should show, from the roster as the server sent it:
// [skin, name, ready, dim] or null for an empty seat.
const expectSrc = (n, rows) => ev(`(() => { const t = Bay.hsqSpots.sizes[${n}].spots; return ${JSON.stringify(rows)}.map((r, i) => r ? Bay.tankURL(r[0], t[i].w, 9 + i) : null); })()`);
const seatsAre = async (label, n, rows) => {
  const r = await seats(), want = await expectSrc(n, rows), bad = [];
  if (r.nSpots !== 3 || r.nNames !== 3) bad.push(`${r.nSpots} seats and ${r.nNames} names`);
  r.seats.forEach((s, i) => {
    const w = rows[i];
    if (s.spot !== String(i + 2) || s.nameSpot !== String(i + 2)) bad.push(`seat ${i}: data-spot ${s.spot}/${s.nameSpot}`);
    if (s.kids.join(',') !== 'hsqp,hsqt,hsqe') bad.push(`seat ${s.spot}: children ${s.kids}`);
    if (!s.disc) bad.push(`seat ${s.spot}: no disc`);
    if (w) {
      if (!s.tank || s.src !== want[i] || !s.src) bad.push(`seat ${s.spot}: tank ${s.tank} src ${s.src === want[i] ? 'right' : 'WRONG'}`);
      if (s.plus) bad.push(`seat ${s.spot}: a filled seat shows its plus`);
      if (s.name !== w[1]) bad.push(`seat ${s.spot}: name ${JSON.stringify(s.name)} (want ${JSON.stringify(w[1])})`);
      if (s.tick !== !!w[2]) bad.push(`seat ${s.spot}: tick ${s.tick} (want ${!!w[2]})`);
      if (s.dim !== !!w[3]) bad.push(`seat ${s.spot}: dim ${s.dim}`);
      if (Math.abs(+s.op - (w[3] ? 0.45 : 1)) > 1e-6) bad.push(`seat ${s.spot}: tank opacity ${s.op}`);
    } else {
      if (s.tank) bad.push(`seat ${s.spot}: an empty seat shows a tank`);
      if (!s.plus || !s.plusSvg || s.plusText !== '' || s.go !== 'squad') bad.push(`seat ${s.spot}: plus ${JSON.stringify({ p: s.plus, svg: s.plusSvg, t: s.plusText, go: s.go })}`);
      if (s.name !== null || !s.nameHidden || s.tick) bad.push(`seat ${s.spot}: an empty seat shows a name or tick`);
      if (s.dim) bad.push(`seat ${s.spot}: an empty seat is dim`);
    }
  });
  check(label, bad.length === 0, bad.slice(0, 6).join('; '));
  return r;
};
const OPEN3 = [null, null, null];

// GEOMETRY, in CSS px against the stage: every seat's boxes and yours, and the
// layout's formulas for them (the preview's spot geometry). M is the ribbon's
// margin, --ht + --tg, read off a probe inside the stage, not off any layer.
const GEOM = `(() => {
  const q = (s) => document.querySelector(s), stg = q('#bay .stage'), sr = stg.getBoundingClientRect();
  const probe = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:0;top:0;height:0;width:' + css; stg.appendChild(d); const w = d.getBoundingClientRect().width; d.remove(); return w; };
  const u = probe('calc(var(--u) * 1000)') / 1000, M = probe('calc(var(--ht) + var(--tg) + 1000px)') - 1000, Mh = probe('calc(var(--ht) + 1000px)') - 1000;
  const B = (e) => { const b = e.getBoundingClientRect(); return { l: b.left - sr.left, t: b.top - sr.top, w: b.width, h: b.height }; };
  const vis = (e) => !!e && !e.closest('.hidden') && e.getClientRects().length > 0;
  return { u, M, Mh,
    you: { tankw: B(q('#bay .stage > .tankw')), plat: B(q('#bay .stage > .plat')) },
    seats: [...document.querySelectorAll('#bay .stage > .hsq > .hsqs')].map((s, i) => ({
      box: B(s), disc: B(s.querySelector('.hsqp')), t: vis(s.querySelector('.hsqt')) ? B(s.querySelector('.hsqt')) : null,
      e: vis(s.querySelector('.hsqe')) ? B(s.querySelector('.hsqe')) : null,
      n: vis(document.querySelectorAll('#bay .stage > .hsqnl > .hsqn')[i]) ? B(document.querySelectorAll('#bay .stage > .hsqnl > .hsqn')[i]) : null })) };
})()`;
const geomOf = (s) => { const w = s.w, h = Math.round(w * 246 / 300), sink = Math.round(w * 20 / 204), top = s.cy - 3 - h + sink, pw = Math.round(1.5 * w), ph = Math.round(pw * 0.193);
  return { w, h, top, left: s.cx - w / 2, pw, ph, pillBottom: top - Math.round(0.128 * w) - 11 }; };
const nearBox = (a, b, tol = 0.5) => ['l', 't', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) <= tol);
const fmt = (b) => b && `[${['l', 't', 'w', 'h'].map((k) => b[k].toFixed(1)).join(',')}]`;
const geomBad = (g, n) => {
  const T = LAYOUT_C.sizes[n], u = g.u, M = g.M, bad = [];
  const yh = Math.round(T.you.w * 246 / 300), ypw = Math.round(T.you.w * 1.5), yph = Math.round(ypw * 0.193);
  const ytw = { l: (T.you.cx - T.you.w / 2) * u, t: (T.you.cy - 3 - yh + T.you.sink) * u + M, w: T.you.w * u, h: g.you.tankw.h };
  if (!nearBox(g.you.tankw, ytw)) bad.push(`your tank ${fmt(g.you.tankw)} not ${fmt(ytw)}`);
  // Your platform rides with the ribbon by --ht alone; the tank sinks a further --tg into it (styles.css).
  const ypl = { l: (T.you.cx - ypw / 2) * u, t: (T.you.cy - yph / 2) * u + g.Mh, w: ypw * u, h: yph * u };
  if (!nearBox(g.you.plat, ypl)) bad.push(`your platform ${fmt(g.you.plat)} not ${fmt(ypl)}`);
  g.seats.forEach((s, i) => {
    const o = geomOf(T.spots[i]), box = { l: o.left * u, t: o.top * u + M, w: o.w * u, h: o.h * u };
    if (!nearBox(s.box, box)) bad.push(`seat ${i + 2} box ${fmt(s.box)} not ${fmt(box)}`);
    const disc = { l: (T.spots[i].cx - o.pw / 2) * u, t: (T.spots[i].cy - o.ph / 2) * u + M, w: o.pw * u, h: o.ph * u };
    if (!nearBox(s.disc, disc)) bad.push(`seat ${i + 2} disc ${fmt(s.disc)} not ${fmt(disc)}`);
    if (s.t && !nearBox(s.t, box)) bad.push(`seat ${i + 2} tank ${fmt(s.t)} not ${fmt(box)}`);
    if (s.e) {
      const d = Math.max(44, (o.w / 2) * u), e = { l: box.l + (o.w / 2) * u - d / 2, t: box.t + 0.6 * o.h * u - d / 2, w: d, h: d };
      if (!nearBox(s.e, e)) bad.push(`seat ${i + 2} plus ${fmt(s.e)} not ${fmt(e)}`);
    }
    if (s.n) {
      const cx = T.spots[i].cx * u, bottom = o.pillBottom * u + M;
      if (Math.abs(s.n.l + s.n.w / 2 - cx) > 0.5 || Math.abs(s.n.t + s.n.h - bottom) > 0.5 || s.n.w > Math.round(1.5 * o.w) * u + 0.5) bad.push(`seat ${i + 2} name ${fmt(s.n)}: centre ${cx.toFixed(1)}, bottom ${bottom.toFixed(1)} wanted`);
    }
  });
  return bad;
};

// THE DRAWN PIXELS: every tank on the stage (yours and each mate's) as the
// columns its sprite paints, in CSS px, at the bottom of its bob; every name
// and tick pill; every plus's 44 px target; the World Boss timer's box.
const PIX = `(async () => {
  const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:-9999px;top:0;height:0;width:' + css; document.body.appendChild(d); const b = d.getBoundingClientRect(); d.remove(); return Math.max(b.width, b.height); };
  const u = len('calc(var(--u) * 1000)') / 1000;
  const vis = (e) => !!e && !e.closest('.hidden') && e.getClientRects().length > 0;
  const R = (b) => ({ l: b.left, t: b.top, r: b.right, b: b.bottom });
  const tanks = [];
  for (const img of document.querySelectorAll('#bay .stage > .tankw img, #bay .stage > .hsq .hsqt img')) {
    if (!vis(img) || !img.getAttribute('src') || img.classList.contains('xf-out')) continue;
    await img.decode();
    const W = img.naturalWidth, H = img.naturalHeight, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, W, H).data;
    const b = img.getBoundingClientRect(), kx = b.width / W, ky = b.height / H, cols = [];
    for (let x = 0; x < W; x++) { let t = -1, e = -1; for (let y = 0; y < H; y++) if (d[(y * W + x) * 4 + 3] > 0) { if (t < 0) t = y; e = y; }
      if (t >= 0) cols.push([b.left + x * kx, b.left + (x + 1) * kx, b.top + t * ky, b.top + (e + 1) * ky]); }
    // The point it is scaled about (its transform-origin), from the drawn box.
    const cs = getComputedStyle(img), k = cs.scale === 'none' ? 1 : parseFloat(cs.scale), to = cs.transformOrigin.split(' ').map(parseFloat);
    tanks.push({ who: img.closest('.tankw') ? 'you' : 'seat ' + img.closest('.hsqs').getAttribute('data-spot'), cols, w: b.width, scale: k,
      ox: b.left - to[0] * (1 - k) + to[0], oy: b.top - to[1] * (1 - k) + to[1] });
  }
  const names = [...document.querySelectorAll('#bay .stage > .hsqnl > .hsqn')].filter(vis).map((n) => ({ spot: n.getAttribute('data-spot'), ...R(n.getBoundingClientRect()) }));
  const plus = [...document.querySelectorAll('#bay .stage > .hsq .hsqe')].filter(vis).map((e) => { const b = e.getBoundingClientRect(), cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2, r = Math.max(22, b.width / 2);
    return { spot: e.closest('.hsqs').getAttribute('data-spot'), l: cx - r, r: cx + r, t: cy - r, b: cy + r }; });
  const wb = document.querySelector('#bay .wbt');
  return { u, tanks, names, plus, timer: wb && vis(wb) ? R(wb.getBoundingClientRect()) : null };
})()`;
const hit = (a, b, eps = 0.01) => a.l < b.r - eps && a.r > b.l + eps && a.t < b.b - eps && a.b > b.t + eps;
const colRect = ([l, r, t, b], dy = 0) => ({ l, r, t: t + dy, b: b + dy });
// G10 and G11's geometry: no two tanks share a drawn pixel at any pair of bob
// ends; no tank pixel at either end of its bob, and no plus target, lies under
// a name or tick; no plus target lies over a tank or another plus.
const overlaps = (p) => {
  const bob = -7 * p.u, ends = [0, bob], bad = [];
  for (const n of p.names) for (const T of p.tanks) for (const dy of ends) if (T.cols.some((c) => hit(colRect(c, dy), n))) { bad.push(`${T.who}'s tank under seat ${n.spot}'s name`); break; }
  for (const n of p.names) for (const e of p.plus) if (hit(e, n)) bad.push(`seat ${e.spot}'s plus under seat ${n.spot}'s name`);
  for (let i = 0; i < p.tanks.length; i++) for (let j = i + 1; j < p.tanks.length; j++) {
    const A = p.tanks[i], B = p.tanks[j];
    let hitAB = false;
    for (const da of ends) for (const db of ends) if (!hitAB && A.cols.some((a) => B.cols.some((b) => hit(colRect(a, da), colRect(b, db))))) hitAB = true;
    if (hitAB) bad.push(`${A.who}'s and ${B.who}'s tanks share a pixel`);
  }
  for (const e of p.plus) for (const T of p.tanks) for (const dy of ends) if (T.cols.some((c) => hit(colRect(c, dy), e))) { bad.push(`seat ${e.spot}'s plus target over ${T.who}'s tank`); break; }
  for (let i = 0; i < p.plus.length; i++) for (let j = i + 1; j < p.plus.length; j++) if (hit(p.plus[i], p.plus[j])) bad.push(`seats ${p.plus[i].spot} and ${p.plus[j].spot}'s plus targets overlap`);
  return bad;
};

const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const rgba = (s) => { const n = (String(s).match(/[\d.]+/g) || []).map(Number); return { c: n.slice(0, 3), a: n.length > 3 ? n[3] : 1 }; };
// THE NAMES AS THEY READ: size in u, cut or not, lines, colours.
const NAMES = `(() => {
  const len = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:-9999px;top:0;height:0;width:' + css; document.body.appendChild(d); const b = d.getBoundingClientRect(); d.remove(); return Math.max(b.width, b.height); };
  const u = len('calc(var(--u) * 1000)') / 1000;
  return [...document.querySelectorAll('#bay .stage > .hsqnl > .hsqn:not(.hidden)')].map((n) => {
    const t = n.querySelector('.hsqnt'), cs = getComputedStyle(t), fs = parseFloat(cs.fontSize);
    return { spot: n.getAttribute('data-spot'), text: t.textContent, fu: fs / u, lines: Math.round(t.offsetHeight / (fs * 1.1)),
      cut: [n.scrollWidth - n.clientWidth, t.scrollWidth - t.clientWidth, n.scrollHeight - n.clientHeight], ell: cs.textOverflow,
      fg: cs.color, bg: getComputedStyle(n).backgroundColor };
  });
})()`;

try {
  if (!(await load())) throw new Error('the page never drew home');
  await stubSocket(); await setWho('in'); await noSquad();
  // The World Boss timer stays hidden until (sh17) shows it, whatever this
  // machine's server says.
  await ev(`(handle({ type: 'wb', op: 'state', on: false, dev: null, now: Date.now(), next: null, live: null }), true)`);
  await style('sqh-q', QUIET);

  // ---- (sh1) NO SQUAD: three faint plus seats that each open Manage squad.
  if (want('sh1')) {
    const r = await seatsAre('(sh1) no squad: three seats (data-spot 2, 3, 4), each a disc and a faint plus with an svg and no text; no tank, name or tick', 1, OPEN3);
    check('(sh1) the plus is labelled for a screen reader; the disc and the tank are aria-hidden', r.seats.every((s) => s.label === 'Manage squad: add a player' && s.aria.every((a) => a === 'true') && s.nameAria === 'true'));
    const went = [];
    for (let i = 0; i < 3; i++) {
      went.push(await ev(`(() => { const b = document.querySelectorAll('#bay .stage > .hsq .hsqe')[${i}]; b.click(); const s = document.getElementById('bay').dataset.scr; Bay.show('home'); return s; })()`));
    }
    check('(sh1) clicking each plus, through the delegated listener, opens Manage squad', went.every((s) => s === 'squad'), went.join(','));
    check('(sh1) the stage stacks the seats behind your platform and the names over your tank', r.layers.join(',') === 'hsq,plat,refl,tankw,hsqnl', r.layers.join(','));
  }

  // ---- (sh2) A SQUAD OF FOUR, `you: 1`: the mates in roster order, in their paint.
  if (want('sh2')) {
    await roster([M({ callsign: 'Steel Mule', skin: 'desert', ready: true }), YOU(), M({ callsign: null, skin: 'jungle' }), M({ callsign: 'Ridge Pike', skin: 'arctic', ready: true })], 1);
    await seatsAre('(sh2) a squad of four with you second: rows A, C, D stand in seats 2, 3, 4, each through Bay.tankURL at its seat (9, 10, 11) and size; a null callsign reads "No callsign"; ticks only on ready rows',
      4, [['desert', 'Steel Mule', true], ['jungle', 'No callsign', false], ['arctic', 'Ridge Pike', true]]);
    const y = await seats(), mine = await ev(`Bay.tankURL(Bay.state().skinId, 90)`);
    check('(sh2) your own tank is your paint at the full squad\'s size (90u, seat 8)', y.you.src === mine && /@90$/.test(y.you.tk), y.you.tk);
    await roster([M({ callsign: 'Steel Mule', skin: 'desert', dropped: true }), YOU(), M({ callsign: 'Ridge Pike', skin: 'jungle', online: false }), M({ callsign: 'Tin Lark', skin: 'gold', ready: true })], 1);
    await seatsAre('(sh2) a dropped row and an offline row are faint (.dim, tank opacity 0.45) with no tick; a ready row beside them keeps its tick', 4,
      [['desert', 'Steel Mule', false, true], ['jungle', 'Ridge Pike', false, true], ['gold', 'Tin Lark', true]]);
  }

  // ---- (sh3) SIZES: two, one, and a roster this socket does not hold.
  if (want('sh3')) {
    await roster([YOU(), M({ callsign: 'Steel Mule', skin: 'desert' })]);
    await seatsAre('(sh3) a squad of two: seat 2 filled, seats 3 and 4 a plus', 2, [['desert', 'Steel Mule', false], null, null]);
    await roster([YOU()]);
    await seatsAre('(sh3) a squad of one: three plus seats', 1, OPEN3);
    const yt = (await seats()).you.tk;
    check('(sh3) a squad of one draws your tank at today\'s 204u', /@204$/.test(yt), yt);
    await roster([YOU(), M({ callsign: 'Steel Mule', skin: 'desert' })], 0, { held: false });
    await seatsAre('(sh3) a held:false roster (CC_SQUAD stays null): three plus seats', 1, OPEN3);
    check('(sh3) ... and CC_SQUAD is indeed null', await ev('window.CC_SQUAD === null'));
  }

  // ---- (sh4) THE ROSTER CHANGES WHILE HOME IS UP: the same nodes, repainted.
  if (want('sh4')) {
    await noSquad();
    const A = M({ callsign: 'Steel Mule', skin: 'desert' }), B = M({ callsign: 'Ridge Pike', skin: 'jungle' }), C = M({ callsign: 'Tin Lark', skin: 'arctic' });
    await roster([YOU(), A, B, C]);
    // Every node of both layers and of your platform, reflection and tank is
    // tagged; your tank's two images are left out, as a change of their sprite
    // crossfades them (bay.js crossfade) by design.
    const tag = () => ev(`(() => { let n = 0; for (const e of document.querySelectorAll('#bay .stage > .hsq, #bay .stage > .hsq *, #bay .stage > .hsqnl, #bay .stage > .hsqnl *, #bay .stage > .plat, #bay .stage > .plat *, #bay .stage > .refl, #bay .stage > .tankw')) { e.__sqh = ++n; } window.__sqhN = n; return n; })()`);
    const kept = () => ev(`(() => { const all = [...document.querySelectorAll('#bay .stage > .hsq, #bay .stage > .hsq *, #bay .stage > .hsqnl, #bay .stage > .hsqnl *, #bay .stage > .plat, #bay .stage > .plat *, #bay .stage > .refl, #bay .stage > .tankw')];
      return { n: all.length, want: window.__sqhN, tagged: all.filter((e) => e.__sqh).length, order: all.every((e, i) => e.__sqh === i + 1) }; })()`);
    const n0 = await tag(), steps = [];
    await roster([YOU(), M({ ...A, skin: 'gold' })]);
    steps.push(['4 -> 2, a new paint', await kept(), await seatsAre('(sh4) 4 -> 2 with a new paint: seat 2 repainted, seats 3 and 4 back to a plus', 2, [['gold', 'Steel Mule', false], null, null])]);
    await roster([YOU({ ready: true }), M({ ...A, skin: 'midnight', ready: true }), M({ ...B, skin: 'desert', dropped: true }), M({ ...C, skin: 'olive' })]);
    steps.push(['2 -> 4, new paints, a ready flip, a drop', await kept(), await seatsAre('(sh4) 2 -> 4 with new paints, a ready flip and a drop: every seat repainted in place', 4, [['midnight', 'Steel Mule', true], ['desert', 'Ridge Pike', false, true], ['olive', 'Tin Lark', false]])]);
    const bad = steps.filter(([, k]) => !(k.n === k.want && k.tagged === k.n && k.order)).map(([s, k]) => `${s}: ${JSON.stringify(k)}`);
    check(`(sh4) after each push the same ${n0} node objects stand in the same order (THE MORPH CONTRACT): none dropped, none added, none reused out of place`, bad.length === 0, bad.join('; '));
  }

  // ---- (sh5) AN OLDER SERVER: no `skin` in the rows, or one this build does not know.
  if (want('sh5')) {
    const bare = (o) => { const r = M(o); delete r.skin; return r; };
    await roster([YOU(), bare({ callsign: 'Steel Mule' }), M({ callsign: 'Ridge Pike', skin: 'chrome' }), M({ callsign: 'Tin Lark', skin: 'constructor' })]);
    await seatsAre('(sh5) rows without `skin`, with skin "chrome" and with skin "constructor": every mate in Olive', 4, [['olive', 'Steel Mule'], ['olive', 'Ridge Pike'], ['olive', 'Tin Lark']]);
  }

  // ---- (sh6) A NAME IS TEXT, NEVER MARKUP.
  if (want('sh6')) {
    const X = '<img src=x onerror=window.__x=1>';
    await roster([YOU(), M({ callsign: X, skin: 'desert' })]);
    await sleep(150);
    const r = await seats();
    check('(sh6) a callsign of markup reads as itself: textContent equal, no img inside the name, nothing ran', r.seats[0].name === X && r.seats[0].nameImgs === 0 && (await ev('window.__x === undefined')), JSON.stringify(r.seats[0].name));
  }

  // ---- (sh7) LEGIBILITY at the smallest tier and the rotated iPad, every checked squad.
  if (want('sh7')) {
    const bad = [], worst = [];
    for (const v of [VP.v568, VP.port]) {
      await view(v);
      for (const [label, rows] of [['Q5\'s squad', Q5SQ()], ['the brief\'s squad', BRIEF4()], ['worst 2', WORST(2)], ['worst 3', WORST(3)], ['worst 4', WORST(4)]]) {
        await roster(rows); await home(); await sleep(60);
        const ns = await ev(NAMES);
        if (ns.length !== rows.length - 1) bad.push(`${v.name} ${label}: ${ns.length} names`);
        for (const n of ns) {
          worst.push(n.fu);
          const fg = rgba(n.fg), bg = rgba(n.bg), over = bg.c.map((x) => bg.a * x + (1 - bg.a) * 255), cr = contrast(fg.c, over);
          if (!(n.fu >= 13 - 0.01 && n.fu <= 15 + 0.01)) bad.push(`${v.name} ${label} seat ${n.spot}: ${n.fu.toFixed(2)}u`);
          if (n.cut.some((x) => x > 0.5)) bad.push(`${v.name} ${label} seat ${n.spot}: cut ${n.cut}`);
          if (n.lines > 2) bad.push(`${v.name} ${label} seat ${n.spot}: ${n.lines} lines`);
          if (n.ell !== 'clip') bad.push(`${v.name} ${label} seat ${n.spot}: text-overflow ${n.ell}`);
          if (fg.c.join() !== '232,238,248' || !(cr >= 7)) bad.push(`${v.name} ${label} seat ${n.spot}: ${n.fg} on ${n.bg} is ${cr.toFixed(2)}:1`);
          if (![W16, W15, WI, 'Steel Mule', 'Ridge Pike'].includes(n.text)) bad.push(`${v.name} ${label} seat ${n.spot}: text ${n.text}`);
        }
      }
    }
    check(`(sh7) at 568x320 and the rotated iPad, every name of every checked squad (a 16-W name, a 15-W guest, ${WI}) is whole, ${Math.min(...worst).toFixed(1)}u to 15u, at most two lines, #e8eef8 at least 7:1 on its pill over white`, bad.length === 0, bad.slice(0, 6).join('; '));
    await view(VP.v874);
  }

  // ---- (sh8) REDUCED MOTION stops the bob, from the phone's setting and from Bay controls.
  if (want('sh8')) {
    await style('sqh-q', '');
    await roster(BRIEF4()); await home(); await sleep(100);
    const dur = () => ev(`[...document.querySelectorAll('#bay .stage > .hsq .hsqt')].map((t) => getComputedStyle(t).animationDuration)`);
    const ms = (s) => (s.endsWith('ms') ? parseFloat(s) : parseFloat(s) * 1000);
    const d0 = await dur();
    await ev(`(localStorage.setItem('cc_motion', '1'), Bay.applyMotion(), true)`); await sleep(60);
    const d1 = await dur();
    await ev(`(localStorage.removeItem('cc_motion'), Bay.applyMotion(), true)`);
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await sleep(60);
    const d2 = await dur();
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    const d3 = await dur();
    check('(sh8) each mate\'s tank bobs over 5.4s, and at most 0.01ms with Bay controls\' Reduce Motion or the phone\'s setting', d0.every((d) => d === '5.4s') && d1.every((d) => ms(d) <= 0.0101) && d2.every((d) => ms(d) <= 0.0101) && d3.every((d) => d === '5.4s'), JSON.stringify({ d0, d1, d2, d3 }));
    // The seats and names come in as your platform does: a fade.
    const fin = await ev(`(Bay.show('settings'), Bay.show('home'), [...document.querySelectorAll('#bay .stage > .hsq, #bay .stage > .hsqnl, #bay .stage > .plat')].map((e) => getComputedStyle(e).animationName))`);
    check('(sh8) entering home, both layers fade in as your platform does (fin)', fin.every((a) => a === 'fin'), fin.join(','));
    for (let k = 0; k < 20 && (await ev(`document.getElementById('bay').classList.contains('enter')`)); k++) await sleep(100);
    await style('sqh-q', QUIET);
  }

  // ---- (sh9) PENNANTS: seat 8 is today's sprite; 9, 10 and 11 differ.
  if (want('sh9')) {
    const r = await ev(`(() => { const a = Bay.tankURL('olive', 132), b = Bay.tankURL('olive', 132, 8), s = [9, 10, 11].map((n) => Bay.tankURL('olive', 132, n));
      return { same: a === b && !!a, diff: s.every((x) => x && x !== a), three: new Set(s).size === 3 }; })()`);
    check('(sh9) Bay.tankURL(olive, 132) is seat 8\'s sprite exactly; seats 9, 10 and 11 give three other sprites', r.same && r.diff && r.three, JSON.stringify(r));
  }

  // ---- (sh10) TARGETS: 44 px pluses that take their own taps; a filled seat takes none.
  if (want('sh10')) {
    await view(VP.v568);
    const bad = [];
    for (const [n, rows] of [[1, [YOU()]], [2, [YOU(), M({ callsign: 'Steel Mule', skin: 'desert' })]], [4, BRIEF4()]]) {
      await roster(rows); await home(); await sleep(60);
      const r = await ev(`(() => {
        const out = [];
        for (const s of document.querySelectorAll('#bay .stage > .hsq .hsqs')) {
          const e = s.querySelector('.hsqe'), t = s.querySelector('.hsqt');
          if (!e.classList.contains('hidden')) { const b = e.getBoundingClientRect(), x = (b.left + b.right) / 2, y = (b.top + b.bottom) / 2, at = document.elementFromPoint(x, y);
            out.push({ kind: 'plus', spot: s.dataset.spot, w: b.width, h: b.height, mine: !!at && at.closest('.hsqe') === e }); }
          if (!t.classList.contains('hidden')) { const b = t.querySelector('img').getBoundingClientRect(), f = s.getBoundingClientRect(), x = (f.left + f.right) / 2, y = (f.top + f.bottom) / 2, at = document.elementFromPoint(x, y);
            out.push({ kind: 'tank', spot: s.dataset.spot, eats: !!at && !!at.closest('.hsq button'), at: at ? at.className : null }); }
        }
        return out; })()`);
      for (const x of r) {
        if (x.kind === 'plus' && !(x.w >= 44 - 1e-6 && x.h >= 44 - 1e-6 && x.mine)) bad.push(`size ${n} seat ${x.spot}: plus ${x.w.toFixed(1)}x${x.h.toFixed(1)}, takes its tap: ${x.mine}`);
        if (x.kind === 'tank' && x.eats) bad.push(`size ${n} seat ${x.spot}: the filled seat takes the tap (${x.at})`);
      }
    }
    check('(sh10) at 568x320, every plus is at least 44 x 44 CSS px and is what a tap at its centre hits; a tap on a filled seat\'s tank hits no seat button', bad.length === 0, bad.join('; '));
    await view(VP.v874);
  }

  // ---- (sh11) A GUEST with no squad: three plus seats; a tap opens the no-squad view.
  if (want('sh11')) {
    await setWho('guest'); await noSquad(); await home();
    await seatsAre('(sh11) a guest with no squad: three plus seats', 1, OPEN3);
    const r = await ev(`(() => { document.querySelector('#bay .stage > .hsq .hsqe').click(); const v = document.getElementById('sqWin-start'); const s = { scr: document.getElementById('bay').dataset.scr, start: !!v && !v.closest('.hidden') && v.getClientRects().length > 0 }; Bay.show('home'); return s; })()`);
    check('(sh11) ... and a tap opens Manage squad on its no-squad view (#sqWin-start)', r.scr === 'squad' && r.start, JSON.stringify(r));
    await setWho('in');
  }

  // ---- (sh12) OFFLINE: three plus seats still drawn; a tap opens Manage squad, which says why.
  if (want('sh12')) {
    await roster(BRIEF4());
    await up(false); await home(); await sleep(60);
    await seatsAre('(sh12) offline, with a squad in the slot: no mates and three plus seats, as the Squad box shows no squad', 1, OPEN3);
    const r = await ev(`(() => { document.querySelector('#bay .stage > .hsq .hsqe').click(); const s = { scr: document.getElementById('bay').dataset.scr, text: document.querySelector('#bay .stage').innerText }; Bay.show('home'); return s; })()`);
    check('(sh12) ... and a tap opens Manage squad, which says it needs a connection', r.scr === 'squad' && /Needs a connection/.test(r.text), r.scr);
    await up(true); await home();
  }

  // ---- (sh13) THE GEOMETRY IS THE PREVIEW'S, at every size, on the ribbon's side.
  if (want('sh13')) {
    const bad = [], Ms = [];
    for (const v of [VP.v874, VP.i17, VP.pad]) {
      await view(v);
      for (const [n, rows] of [[1, null], [2, [YOU(), M({ callsign: 'Steel Mule', skin: 'desert' })]], [3, WORST(3)], [4, BRIEF4()]]) {
        if (rows) await roster(rows); else await noSquad();
        await home(); await sleep(60);
        const g = await ev(GEOM);
        Ms.push(`${v.name} ${g.M.toFixed(1)}px`);
        for (const b of geomBad(g, n)) bad.push(`${v.name} size ${n}: ${b}`);
      }
    }
    check(`(sh13) at 874x402, with the iPhone 17's safe areas and on the iPad, every seat's box, disc, tank, plus and name, your tank and your platform stand where the layout's formulas put them, within 0.5 px, at sizes 1-4 (ribbon margin ${[...new Set(Ms.map((m) => m.split(' ').pop()))].join(', ')})`, bad.length === 0, bad.slice(0, 6).join('; '));
    await view(VP.v874);
  }

  // ---- (sh14) THE SIZE RULE (owner answer 62): one shared factor, yours the biggest, today's alone.
  if (want('sh14')) {
    const bad = [], H = await ev('Bay.hsqSpots');
    const frozen = await ev(`(() => { const H = Bay.hsqSpots; const all = [H, H.factor, H.sizes, H.spots, ...[1, 2, 3, 4].flatMap((n) => [H.sizes[n], H.sizes[n].you, H.sizes[n].spots, ...H.sizes[n].spots])]; return all.every(Object.isFrozen); })()`);
    if (JSON.stringify(H) !== JSON.stringify(LAYOUT_C)) bad.push('Bay.hsqSpots is not layout C as layouts.json has it');
    if (!frozen) bad.push('Bay.hsqSpots is not frozen all the way down');
    let f0 = 2;
    for (const n of [1, 2, 3, 4]) {
      const T = H.sizes[n], f = H.factor[n], w4 = Math.round(0.9 * H.sizes[4].you.w);
      if (!(f <= f0)) bad.push(`size ${n}: the factor grew (${f} after ${f0})`);
      f0 = f;
      if (T.you.cx !== 466 || T.you.cy !== 320 || T.you.w !== Math.round(204 * f) || T.you.sink !== Math.round(T.you.w * 20 / 204)) bad.push(`size ${n}: your tank ${JSON.stringify(T.you)} at factor ${f}`);
      T.spots.forEach((s, i) => {
        const full = i + 2 <= n;
        if (s.w !== (full ? Math.round(0.9 * T.you.w) : w4)) bad.push(`size ${n} seat ${i + 2}: ${s.w}u (${full ? 'a mate is nine tenths of you' : 'an empty seat is the full squad\'s mate size'})`);
        if (full && !(s.w <= T.you.w && s.cy < T.you.cy)) bad.push(`size ${n} seat ${i + 2}: bigger than you or not behind you`);
      });
    }
    if (JSON.stringify(H.sizes[1].you) !== JSON.stringify({ cx: 466, cy: 320, w: 204, sink: 20 })) bad.push('alone, your tank is not today\'s');
    if (JSON.stringify(H.spots) !== JSON.stringify(H.sizes[4].spots)) bad.push('spots is not the full squad\'s');
    // Alone, your platform, reflection and tank are today's nodes exactly:
    // the same markup with no squad, after a squad of four leaves, and in a
    // squad of one.
    const three = () => ev(`[...document.querySelectorAll('#bay .stage > .plat, #bay .stage > .refl, #bay .stage > .tankw')].map((e) => e.outerHTML.replace(/ class="(xf-[a-z]+)?"/g, '')).join('\\n')`);
    await noSquad(); await ev(`(Bay.show('settings'), Bay.show('home'), true)`); await sleep(80);
    const alone0 = await three();
    await roster(BRIEF4()); await home(); await sleep(600);
    await noSquad(); await home(); await sleep(600);
    const alone1 = await three();
    await roster([YOU()]); await home(); await sleep(80);
    const alone2 = await three();
    const today = await ev(`(() => { const w = 204, h = Math.round(w * 246 / 300); const t = document.querySelector('#bay .stage > .tankw'); return t.getAttribute('data-tk') === Bay.state().skinId + '@204' && t.getAttribute('data-at') === (466 - w / 2) + ',' + (320 - 3 - h + 20) && t.getAttribute('style').startsWith('left:calc(364 * var(--u));top:calc(170 * var(--u));width:calc(204 * var(--u))'); })()`);
    if (!(alone0 === alone1 && alone1 === alone2 && today)) bad.push('alone, your platform, reflection or tank differ from today\'s');
    // Drawn: your frame and every seat's at each size, in units.
    for (const [n, rows] of [[2, WORST(2)], [3, WORST(3)], [4, WORST(4)]]) {
      await roster(rows); await home(); await sleep(60);
      const d = await ev(`(() => { const u = document.querySelector('#bay .stage').getBoundingClientRect().width / 932;
        return { you: document.querySelector('#bay .stage > .tankw').getBoundingClientRect().width / u, seats: [...document.querySelectorAll('#bay .stage > .hsq .hsqs')].map((s) => s.getBoundingClientRect().width / u) }; })()`);
      if (Math.abs(d.you - H.sizes[n].you.w) > 0.05 || d.seats.some((w, i) => Math.abs(w - H.sizes[n].spots[i].w) > 0.05) || d.seats.slice(0, n - 1).some((w) => w > d.you + 0.05)) bad.push(`size ${n}: drawn ${d.you.toFixed(1)}u and ${d.seats.map((w) => w.toFixed(1)).join('/')}u`);
    }
    check('(sh14) the size rule: Bay.hsqSpots is layout C exactly and frozen; one factor per size, never growing; your tank 204u times it at (466, 320), every mate nine tenths of you and behind you, an empty seat the full squad\'s mate size; alone, your tank\'s nodes are today\'s exactly; drawn as the table says at sizes 2-4', bad.length === 0, bad.slice(0, 6).join('; '));
  }

  // ---- (sh15) NAMES ON TOP and TANKS APART (owner answer 62), every checked squad.
  if (want('sh15')) {
    const bad = [];
    // Tanks and names made tappable for this check only, so a tap finds
    // whichever paints on top.
    await style('sqh-tap', '#bay .stage > .hsqnl .hsqn,#bay .stage > .hsqnl .hsqn *,#bay .stage > .tankw,#bay .stage > .tankw img,#bay .stage > .hsq .hsqt img{pointer-events:auto !important}');
    for (const v of [VP.v874, VP.v568, VP.v812]) {
      await view(v);
      for (const [label, rows] of [['the brief\'s squad', BRIEF4()], ['Q5\'s squad', Q5SQ()], ['worst 2', WORST(2)], ['worst 3', WORST(3)], ['worst 4', WORST(4)]]) {
        await roster(rows); await home(); await sleep(60);
        const p = await ev(PIX);
        if (p.tanks.length !== rows.length) bad.push(`${v.name} ${label}: ${p.tanks.length} tanks drawn`);
        for (const b of overlaps(p)) bad.push(`${v.name} ${label}: ${b}`);
        const taps = await ev(`(() => { const u = document.querySelector('#bay .stage').getBoundingClientRect().width / 932, ins = 6 * u * 0.3 + 1, out = [];
          for (const n of document.querySelectorAll('#bay .stage > .hsqnl > .hsqn:not(.hidden)')) { const b = n.getBoundingClientRect(), cx = (b.left + b.right) / 2, cy = (b.top + b.bottom) / 2;
            for (const [x, y] of [[cx, cy], [b.left + 1, cy], [b.right - 1, cy], [cx, b.top + 1], [cx, b.bottom - 1], [b.left + ins, b.top + ins], [b.right - ins, b.top + ins], [b.left + ins, b.bottom - ins], [b.right - ins, b.bottom - ins]]) {
              const at = document.elementFromPoint(x, y); if (!at || at.closest('.hsqn') !== n) out.push(n.dataset.spot + '@' + x.toFixed(0) + ',' + y.toFixed(0) + ':' + (at ? at.className || at.tagName : null)); } }
          return out; })()`);
        for (const t of taps) bad.push(`${v.name} ${label}: under seat ${t}`);
      }
    }
    await style('sqh-tap', '');
    check('(sh15) at 874x402, 568x320 and 812x375, for every checked squad: no two tanks share a pixel at either end of their bobs; no tank pixel and no plus target lies under a name or tick; a tap at every name\'s centre, edge middles and corners finds the name on top', bad.length === 0, bad.slice(0, 6).join('; '));
    await view(VP.v874);
  }

  // ---- (sh16) THE SIZE CHANGE GLIDES (.45 s), only for a change of size, and is instant under reduced motion.
  if (want('sh16')) {
    await style('sqh-q', '');
    await noSquad(); await ev(`(Bay.show('settings'), Bay.show('home'), true)`);
    for (let k = 0; k < 20 && (await ev(`document.getElementById('bay').classList.contains('enter')`)); k++) await sleep(100);
    const RD = `(() => { const b = document.getElementById('bay'), t = document.querySelector('#bay .stage > .tankw'), s = document.querySelector('#bay .stage > .hsq .hsqs'), cs = getComputedStyle(t);
      return { go: b.classList.contains('hsqgo'), left: parseFloat(cs.left), sl: parseFloat(getComputedStyle(s).left), prop: cs.transitionProperty, dur: cs.transitionDuration,
        props: [...document.querySelectorAll('#bay .stage > .plat, #bay .stage > .tankw, #bay .stage > .hsq .hsqs, #bay .stage > .hsqnl .hsqn')].map((e) => getComputedStyle(e).transitionProperty).join(' ') }; })()`;
    const r0 = await ev(RD);
    await ev(`(handle({ type: 'squad', op: 'state', code: 'QK7T', leader: ${JSON.stringify(ME)}, mode: 'ffa', tees: null, max: null, you: 0, held: true, members: ${JSON.stringify(BRIEF4())}, fits: ${JSON.stringify(fits(4))} }), true)`);
    const r1 = await ev(RD);
    await sleep(200);
    const r2 = await ev(RD);
    await sleep(600);
    const r3 = await ev(RD);
    const lerp = (a, b, x) => (x > Math.min(a, b) + 0.5 && x < Math.max(a, b) - 0.5);
    const noTurn = !/transform|rotate|translate|scale/.test(r1.props);
    check('(sh16) a squad of four arriving glides your tank and every seat to their new places over .45 s (left, top, width, height), and nothing turns', r1.go && /left/.test(r1.prop) && /0\.45s/.test(r1.dur) && lerp(r0.left, r3.left, r2.left) && !r3.go && noTurn, JSON.stringify({ r0: r0.left, r2: r2.left, r3: r3.left, go: [r1.go, r3.go], dur: r1.dur, prop: r1.prop }));
    // A resize that changes no size does not glide.
    await send('Emulation.setDeviceMetricsOverride', { width: 812, height: 375, deviceScaleFactor: 2, mobile: true }); await sleep(60);
    const rz = await ev(RD);
    await send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: true }); await sleep(60);
    // (your tank, your platform, every seat and every name: none of them glides)
    check('(sh16) a resize with the squad unchanged does not glide', !rz.go && !/\bleft\b/.test(rz.prop + ' ' + rz.props), JSON.stringify(rz));
    // Reduced motion (Bay controls): instant.
    await ev(`(localStorage.setItem('cc_motion', '1'), Bay.applyMotion(), true)`);
    await noSquad();
    const q1 = await ev(RD);
    await sleep(30);
    const q2 = await ev(RD);
    await ev(`(localStorage.removeItem('cc_motion'), Bay.applyMotion(), true)`);
    const ms = (s) => Math.max(...s.split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) : parseFloat(x) * 1000)));
    check('(sh16) under Reduce Motion the same change is instant (every transition at most 0.01ms)', q1.go && ms(q1.dur) <= 0.0101 && Math.abs(q2.left - r0.left) < 0.5, JSON.stringify({ dur: q1.dur, left: q2.left, want: r0.left }));
    await sleep(700);
    // THE TIMER'S CAP IS RIGHT THE MOMENT THE SIZE CHANGES, not a clock tick
    // later: it reads the tanks' places from the layout (data-at), never from
    // boxes that are still gliding.
    const tks = (js) => ev(`(() => { ${js}; return document.getElementById('bay').style.getPropertyValue('--tks'); })()`);
    const wbOn = `handle({ type: 'wb', op: 'state', on: true, dev: null, now: Date.now(), next: Date.now() + 15154000, live: null })`;
    await tks(wbOn); await sleep(300);
    const k1 = await tks(`handle({ type: 'squad', op: 'state', code: 'QK7T', leader: ${JSON.stringify(ME)}, mode: 'ffa', tees: null, max: null, you: 0, held: true, members: ${JSON.stringify(BRIEF4())}, fits: ${JSON.stringify(fits(4))} })`);
    await sleep(1300);
    const k1s = await tks('');
    const k2 = await tks(`handle({ type: 'squad', op: 'gone' })`);
    await sleep(1300);
    const k2s = await tks('');
    await tks(`handle({ type: 'wb', op: 'state', on: false, dev: null, now: Date.now(), next: null, live: null })`);
    check('(sh16) with the World Boss timer up, the cap the tanks are drawn at is right as the squad\'s size changes, both ways, and does not move once the glide ends', k1 === k1s && k2 === k2s && k1 !== k2, JSON.stringify({ k1, k1s, k2, k2s }));
    await sleep(700);
    await style('sqh-q', QUIET);
  }

  // ---- (sh17) UNDER THE WORLD BOSS TIMER (ruling C10-N26 (1)): every tank clears it, all at one scale.
  if (want('sh17')) {
    const bad = [], seen = [];
    const wbs = (on) => ev(`(() => { const n = Date.now(); handle({ type: 'wb', op: 'state', on: ${on}, dev: null, now: n, next: ${on} ? n + 15154000 : null, live: null }); return true; })()`);
    // The scale the suite reads for itself, against the timer as drawn: the
    // largest, in steps of 0.0025, at which every column of every tank under
    // the timer stays 3.5u under it at the top of its bob, each tank scaled
    // about its own floor. Columns are taken back to the layout size first.
    const need = (p) => {
      const u = p.u, bob = 7 * u, T = p.timer;
      for (let i = 0; i <= 280; i++) {
        const k = (1000 - 2.5 * i) / 1000;
        const clear = p.tanks.every((t) => t.cols.every(([l, r, top]) => {
          const x0 = t.ox + (l - t.ox) / t.scale, x1 = t.ox + (r - t.ox) / t.scale, y = t.oy + (top - t.oy) / t.scale;
          if (t.ox + k * (x1 - t.ox) <= T.l - 1 || t.ox + k * (x0 - t.ox) >= T.r + 1) return true;
          return t.oy + k * (y - t.oy) - bob - T.b >= 3.5 * u + 0.25 - 1e-6;
        }));
        if (clear) return k;
      }
      return 0;
    };
    // `fixed`: every state of the timer drawn and measured at one height (test
    // CSS only), so the timer on the screen IS its tallest state and the scale
    // must be exactly what the tanks need; with the real timer the tallest
    // state may be another, so the scale must only be no larger.
    const run = async (label, sizes, fixedU) => {
      await style('sqh-tall', fixedU ? `#bay .wbslot .wbt{height:calc(${fixedU} * var(--u)) !important;min-height:0 !important;max-height:none !important}` : '');
      // The timer keeps what it measured per screen size; a font arriving is
      // what makes it measure again, so the new CSS is announced as one.
      await ev(`(document.fonts.dispatchEvent(new Event('loadingdone')), true)`);
      for (const v of [VP.v874, VP.v812, VP.i17]) {
        await view(v);
        await wbs(true);
        for (const n of sizes) {
          const rows = n === 1 ? null : WORST(n);
          if (rows) await roster(rows); else await noSquad();
          await home(); await sleep(120);
          const p = await ev(PIX);
          if (!p.timer) { bad.push(`${label} ${v.name} size ${n}: no timer drawn`); continue; }
          const yours = p.tanks.find((t) => t.who === 'you'), k = yours.scale, ks = [...new Set(p.tanks.map((t) => t.scale.toFixed(4)))];
          const each = p.tanks.map((t) => need({ ...p, tanks: [t] })), want = need(p);
          seen.push(`${label} ${v.name} size ${n}: ${k.toFixed(4)} (needs ${p.tanks.map((t, i) => t.who + ' ' + each[i].toFixed(4)).join(', ')})`);
          if (p.tanks.length !== n) bad.push(`${label} ${v.name} size ${n}: ${p.tanks.length} tanks drawn`);
          if (ks.length !== 1) bad.push(`${label} ${v.name} size ${n}: the tanks are drawn at ${ks.join(' and ')}, not one scale`);
          for (const t of p.tanks) {
            const under = t.cols.filter(([l, r]) => r > p.timer.l && l < p.timer.r);
            const gap = under.length ? Math.min(...under.map((c) => c[2] - 7 * p.u - p.timer.b)) : Infinity;
            if (!(gap >= 3.5 * p.u - 0.5)) bad.push(`${label} ${v.name} size ${n}: ${t.who}'s tank ${gap.toFixed(2)} px under the timer, not 3.5u`);
          }
          if (!(want >= 0.6)) bad.push(`${label} ${v.name} size ${n}: the tanks would need ${want}, under 0.60`);
          else if (fixedU ? Math.abs(k - want) > 0.0026 : k > want + 0.0026) bad.push(`${label} ${v.name} size ${n}: drawn at ${k} where the tanks need ${want}`);
          if (p.tanks.some((t) => t.w > yours.w + 0.05)) bad.push(`${label} ${v.name} size ${n}: a mate is drawn bigger than you`);
        }
      }
    };
    await run('timer', [1, 2, 3, 4]);
    await run('tall timer', [2, 3, 4], 100);
    await style('sqh-tall', '');
    await wbs(false);
    console.log('       scales: ' + seen.join('; '));
    check('(sh17) under the World Boss timer, and under a taller one, at 874x402, 812x375 and the iPhone 17\'s safe areas: every tank (yours and each mate\'s) stays 3.5u under the timer at the top of its bob, all at one scale, never larger than the tanks need (exactly that under the taller one) and never under 0.60, and no mate is drawn bigger than you', bad.length === 0, bad.slice(0, 6).join('; '));
    await view(VP.v874);
  }
} catch (e) {
  fail('squad_home stopped: ' + (e && e.stack || e));
}

clearTimeout(watchdog);
if (errors.length) { console.error(`\n${errors.length} squad_home check(s) failed`); process.exit(1); }
console.log('\nall squad_home checks passed');
process.exit(0);
