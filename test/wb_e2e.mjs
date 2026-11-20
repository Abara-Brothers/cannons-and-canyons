// THE WORLD BOSS, END TO END (Plan C task C24; spec 12.3, 12.5). Headless
// Chrome over CDP against the REAL server.js, started by
// tools/worldboss/stand.mjs --real on this machine: WORLD_BOSS=on, one
// developer (the synthetic id of house rule 27) and the mock Supabase of
// test/fixtures/wb-mock-db.mjs (house rule 25: no suite reaches the live
// database; every Chrome here resolves nothing but 127.0.0.1).
//
// WHY THIS SUITE EXISTS. Every other World Boss browser suite drives the
// client with frames a fixture built (wb_ui, wb_render, wb_camera, wb_perf),
// and every server suite drives the server with sockets of its own
// (wb_wire). Both sides follow the pinned frame shapes (spec 5.9), but only
// a fight between the two proves the client and the server agree in fact:
// that the developer's hello is believed, that the Developer sheet's frames
// start a fight the client opens, that a shot the client aims is the one the
// server flies and scores, that the server's reload is the ring the player
// watches, that a crowd of computer tanks merges the boss the client draws,
// and that Leave goes back to a home that still counts down. A failure here
// from a field named differently on the two sides is fixed on the side that
// differs from the pinned interface, never by a translation in the client.
//
// The four cases run in order on one fight (the second and third need the
// fight the first starts), so there is no per-block filter. The Cloud of the
// page is stubbed to the developer's token (Cloud.enabled, Cloud.token);
// everything else is the game as it ships. Every CDP call has a deadline
// (the harness), the run has a watchdog, and exit 3 is SKIP when Chrome is
// absent.
import assert from 'node:assert/strict';
import { CHROME, hasChrome, sleep, openChrome, openGame } from './fixtures/wb-page.mjs';
import { startStand, DEV_TOKEN } from '../tools/worldboss/stand.mjs';
import { solveAim } from '../server/worldboss/aim.js';
import { surfaceAt, simulateShot } from '../public/game-core.js';
import { baseTerrain, gravityMul } from '../public/wb/arena-ground.js';
import { WB_FX, WB_FW, WB_W, WB_H, PLAYBACK_HZ, COOLDOWN_MS, MERGE_MS, BOSSES } from '../public/wb/wb-const.js';

if (!hasChrome()) { console.log(`SKIP  wb_e2e tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 240000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_e2e overran ${RUN_MS} ms -- a CDP peer or the server stopped answering`); process.exit(1); }, RUN_MS);
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};

// Before any page script: the developer's Cloud (cloud.js assigns
// window.Cloud once; the setter gives that object the developer's token),
// and a tap on the page's WebSocket that keeps every frame it sends
// (window.__tx) and every World Boss frame but the ticks it is sent
// (window.__rx), each with its arrival time, while passing them all through.
const INIT = `(() => {
  let C = null;
  Object.defineProperty(window, 'Cloud', { configurable: true, get: () => C, set: (v) => {
    if (v && typeof v === 'object') { v.enabled = () => true; v.token = async () => ${JSON.stringify(DEV_TOKEN)}; }
    C = v;
  } });
  const Real = window.WebSocket;
  window.__tx = []; window.__rx = [];
  const Tap = function (url, proto) {
    const s = new Real(url, proto);
    const real = s.send.bind(s);
    s.send = (d) => { try { window.__tx.push(JSON.parse(d)); } catch {} real(d); };
    s.addEventListener('message', (e) => { try { const m = JSON.parse(e.data); if (m && m.type === 'wb' && m.op !== 'tick') window.__rx.push(Object.assign({ __at: Date.now() }, m)); } catch {} });
    return s;
  };
  Tap.prototype = Real.prototype;
  Tap.OPEN = Real.OPEN; Tap.CONNECTING = Real.CONNECTING; Tap.CLOSING = Real.CLOSING; Tap.CLOSED = Real.CLOSED;
  window.WebSocket = Tap;
})();`;

const stand = await startStand({ mode: 'real' });
const cdp = await openChrome();
let cdp2 = null;
const click = (c, sel) => c.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('no element ' + ${JSON.stringify(sel)}); e.click(); return true; })()`);
const text = (c, sel) => c.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent.replace(/\\s+/g, ' ').trim() : null; })()`);
const wbSent = (c) => c.ev(`window.__tx.filter((f) => f.type === 'wb')`);
// How long a Cannon shell aimed sol = {a, p} from `from` takes to come level
// with x (ms from its t0): game-core's own flight (simulateShot) over the
// arena's bare ground, with the firer's tank a wreck as the server's
// shot-state.js has it, read on the playback clock every client and the
// server share (point i is i / 115 s after t0).
function flightTo(arenaId, from, facing, sol, x) {
  const { terrain, guard } = baseTerrain(arenaId);
  const st = { terrain: Int16Array.from(terrain), guard: Int16Array.from(guard), tanks: [{ x: from.x, y: from.y, scale: 1, facing, alive: false }], lavaY: WB_H + 10000, gravityMul: gravityMul(arenaId), wells: [], bounds: { w: WB_W, h: WB_H } };
  const q = simulateShot(st, { by: 0, weapon: 'cannon', angle: sol.a / 10, power: sol.p, dir: facing }).projectiles[0];
  const i = q.path.findIndex((pt) => (pt[0] - x) * facing >= 0);
  return (((q.delay || 0) + (i < 0 ? q.path.length - 1 : i)) * 1000) / PLAYBACK_HZ;
}
// The boss's centre at server time tt, by the client's own boss script.
const poseAtT = (tt) => cdp.ev(`(async () => { const BS = await import('/wb/boss-script.js'); const p = BS.poseAt(WB.peek().f.boss.script, ${tt}); return { x01: p.x01, y01: p.y01 }; })()`);
// From the solve to the server's t0 for the shot: the fire's trip and the
// server's fire tick. A first guess; each shot prints what it was.
const FIRE_LAG_MS = 100;
// Page errors the run lets pass, each by its exact text and the reason it is
// harmless here ([text, reason] pairs). Any other page error fails the run.
// None is known: no run of this suite has shown a page error.
const BENIGN = new Map([
]);
// Waits for the page to show the developer's state, then opens the
// Developer sheet from Bay controls.
async function developerSheet(c) {
  if (!(await c.until(`!!(window.CC_WB && CC_WB.dev && CC_WB.dev.role === 'dev')`, 10000))) throw new Error('the server never said this account is a developer: ' + JSON.stringify(await c.ev('window.CC_WB')));
  await c.ev(`(Bay.show('settings'), true)`);
  if (!(await c.until(`!!document.querySelector('#bay .wbdev')`, 5000))) throw new Error('Bay controls shows no Developer button');
  assert.equal(await text(c, '#bay .wbdev'), 'Developer');
  await click(c, '#bay .wbdev');
  if (!(await c.until(`!!document.getElementById('wbd') && !document.getElementById('wbd').hidden`, 5000))) throw new Error('the Developer sheet did not open');
}

try {
  await openGame(cdp, stand.port, { w: 874, h: 402, dpr: 2, init: INIT });

  await t('wb_e2e a developer starts a test boss', async () => {
    await developerSheet(cdp);
    await click(cdp, '#wbd [data-pane="boss"]');
    await click(cdp, '#wbd [data-lv="1"]');
    if ((await cdp.ev(`document.querySelector('#wbd [data-mega]').getAttribute('aria-checked')`)) === 'true') await click(cdp, '#wbd [data-mega]');
    await cdp.ev('(window.__tx.length = 0, window.__rx.length = 0, true)');
    await click(cdp, '#wbd [data-start]');
    assert.deepEqual((await wbSent(cdp)).pop(), { type: 'wb', op: 'dev', cmd: 'testBoss', lv: 1, mega: false });
    if (!(await cdp.until(`window.__rx.some((m) => m.op === 'snap')`, 10000))) throw new Error('no snap came: ' + JSON.stringify(await cdp.ev('window.__rx.map((m) => m.op)')));
    const reply = await cdp.ev(`window.__rx.find((m) => m.op === 'dev' && m.cmd === 'testBoss')`);
    assert.ok(reply && reply.ok === true, 'the server refused the test boss: ' + JSON.stringify(reply));
    if (!(await cdp.until('wbActive() && WB.peek().drawnAt !== null', 15000))) throw new Error('the fight never opened and drew');
    if (!(await cdp.until(`(document.querySelector('#wbHud .lvb') || {}).textContent === 'LVL 1'`, 5000))) throw new Error('the HUD level reads ' + (await text(cdp, '#wbHud .lvb')));
    assert.equal(await text(cdp, '#wbHud .bn'), BOSSES.cratermaw.name);
    assert.equal(BOSSES.cratermaw.name, 'CRATERMAW');
    // The canvas is drawn: every pixel opaque, and a picture (many colours
    // over a 32 x 32 sample), not a cleared or a flat canvas.
    const px = await cdp.ev(`(() => {
      const c = document.getElementById('canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const colours = new Set(); let lit = 0, n = 0;
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
        const i = (Math.floor((y + 0.5) * c.height / 32) * c.width + Math.floor((x + 0.5) * c.width / 32)) * 4;
        n++; if (d[i + 3] === 255) lit++; colours.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
      }
      return { w: c.width, h: c.height, lit, n, colours: colours.size };
    })()`);
    assert.ok(px.w >= 874 && px.h >= 402, 'the canvas is ' + px.w + 'x' + px.h);
    assert.ok(px.lit === px.n && px.colours >= 40, 'the canvas is not a drawn fight: ' + JSON.stringify(px));
  });

  await t('wb_e2e a shot lands', async () => {
    // Firing opens after the 3 s entrance.
    if (!(await cdp.until(`wbActive() && WB.now() >= WB.peek().f.clock.startAt + 300 && !$('fireBtn').disabled`, 10000))) throw new Error('FIRE never opened');
    const RING = await cdp.ev(`+document.querySelector('#fireBtn .cdr .fg').getAttribute('stroke-dasharray')`);
    assert.ok(Math.abs(RING - 289.03) < 0.01, 'the ring is ' + RING);
    let landed = null;
    const misses = [];
    // Each shot is aimed at where the boss will be when the shell gets
    // there. A boss's script can still change after the solve (an attack, a
    // growth), so up to four shots, one a reload apart, stay as a fallback;
    // each prints how it went, and the case says on which try one landed.
    for (let k = 0; k < 4 && !landed; k++) {
      if (k) {
        const cd = await cdp.ev('WB.peek().f.me.cdUntil');
        if (!(await cdp.until(`WB.now() >= ${cd} + 100 && !$('fireBtn').disabled`, COOLDOWN_MS + 3000))) throw new Error('FIRE never reopened after shot ' + k);
      }
      // Where you are, and where the boss will be when the shell gets there
      // (the client's own boss script at t0 + the flight), aimed as a
      // computer tank aims (server/worldboss/aim.js): solved at the boss's
      // place now, then again at its place after that solve's flight, until
      // the flight settles.
      const g = await cdp.ev(`(() => {
        const P = WB.peek(), f = P.f, me = f.players.get(f.you.h);
        return { h: f.you.h, x: me.x, facing: me.facing, arenaId: f.arenaId, hp: f.boss.hp, max: f.boss.max, s: WB.now() };
      })()`);
      const from = { x: g.x, y: surfaceAt(baseTerrain(g.arenaId).terrain, g.x) };
      let sol = null, flight = 0, to = null;
      for (let it = 0; it < 4; it++) {
        const pose = await poseAtT(Math.round(g.s + FIRE_LAG_MS + flight));
        to = { x: WB_FX + pose.x01 * WB_FW, y: pose.y01 * WB_H };
        const facing = to.x >= from.x ? 1 : -1;
        assert.equal(g.facing, facing, 'your tank does not face the boss');
        sol = solveAim({ from, to, facing, gravityMul: gravityMul(g.arenaId), weapon: 'cannon' });
        assert.ok(sol, 'no aim reaches the boss from ' + JSON.stringify(from) + ' at ' + JSON.stringify(to));
        const next = flightTo(g.arenaId, from, facing, sol, to.x);
        const settled = Math.abs(next - flight) < 20;
        flight = next;
        if (settled) break;
      }
      const facing = g.facing;
      await cdp.ev(`(window.__tx.length = 0, S.aim[0] = { angle: ${sol.a / 10}, power: ${sol.p} }, $('fireBtn').click(), true)`);
      assert.deepEqual((await wbSent(cdp)).filter((m) => m.op === 'fire'), [{ type: 'wb', op: 'fire', w: 'cannon', a: sol.a, p: sol.p, f: facing }]);
      if (!(await cdp.until(`window.__rx.some((m) => m.op === 'shot' && m.h === ${JSON.stringify(g.h)} && m.t0 >= ${g.s - 1000})`, 5000))) throw new Error('the server sent no shot frame for the fire');
      const shot = await cdp.ev(`window.__rx.filter((m) => m.op === 'shot' && m.h === ${JSON.stringify(g.h)}).pop()`);
      assert.equal(shot.w, 'cannon'); assert.equal(shot.a, sol.a); assert.equal(shot.p, sol.p); assert.equal(shot.f, facing);
      if (!(await cdp.until(`window.__rx.some((m) => m.op === 'impact' && m.id === ${shot.id})`, 12000))) throw new Error('the shot ' + shot.id + ' never landed');
      const imp = await cdp.ev(`window.__rx.find((m) => m.op === 'impact' && m.id === ${shot.id})`);
      // The shot frame came before its impact, as the server sends them.
      assert.ok(await cdp.ev(`window.__rx.findIndex((m) => m.op === 'shot' && m.id === ${shot.id}) < window.__rx.findIndex((m) => m.op === 'impact' && m.id === ${shot.id})`));
      const lag = Math.round(shot.t0 - g.s), served = Math.round((shot.ends[0][2] * 1000) / PLAYBACK_HZ);
      if (imp.dmg > 0) landed = { g, shot, imp, k: k + 1 }; else misses.push({ a: sol.a, p: sol.p, flight: Math.round(flight), lag, crater: imp.crater, burst: imp.burst });
      console.log(`    shot ${k + 1}: ${imp.dmg > 0 ? 'hit' : 'missed'}, aimed ${Math.round(flight)} ms of flight ahead (the server's shell flew ${served} ms to its end); the server fired it ${lag} ms after the solve (${FIRE_LAG_MS} assumed)`);
    }
    assert.ok(landed, 'four shots aimed at the boss all missed: ' + JSON.stringify(misses));
    console.log(`    the shot landed on try ${landed.k} of 4`);
    // The boss bar drops by the server's damage, in the fight and in the HUD.
    const { g, imp } = landed;
    assert.equal(imp.by, g.h);
    assert.equal(imp.hp, g.hp - imp.dmg, 'the server took ' + imp.dmg + ' from ' + g.hp + ' and says ' + imp.hp);
    if (!(await cdp.until(`WB.peek().f.boss.hp <= ${imp.hp}`, 3000))) throw new Error('the fight kept the boss at ' + (await cdp.ev('WB.peek().f.boss.hp')));
    const pct = Math.round((imp.hp / imp.max) * 100);
    if (!(await cdp.until(`parseFloat(document.querySelector('#wbHud .bt > i').style.width) <= ${pct + 0.5} && parseFloat(document.querySelector('#wbHud .bt > i').style.width) < ${Math.round((g.hp / g.max) * 100)}`, 3000)))
      throw new Error('the boss bar reads ' + (await cdp.ev(`document.querySelector('#wbHud .bt > i').style.width`)) + ' after the hit, from ' + Math.round((g.hp / g.max) * 100) + '%');
    // FIRE's ring runs to the server's reload: the cdUntil the server sent
    // after your next fire is the page's, the ring stands where that reload
    // has got to, and FIRE comes back at it.
    await cdp.until(`!$('fireBtn').disabled && WB.now() >= WB.peek().f.me.cdUntil + 100`, COOLDOWN_MS + 3000);
    await cdp.ev(`(window.__rx.length = 0, $('fireBtn').click(), true)`);
    if (!(await cdp.until(`window.__rx.some((m) => m.op === 'you' && m.cdUntil > WB.now())`, 5000))) throw new Error('the server sent no reload for the fire: ' + JSON.stringify(await cdp.ev('window.__rx.map((m) => m.op)')));
    const you = await cdp.ev(`window.__rx.filter((m) => m.op === 'you').pop()`);
    assert.equal(await cdp.ev('WB.peek().f.me.cdUntil'), you.cdUntil, 'the page holds another reload than the server');
    for (const wait of [900, 1800]) {
      await sleep(wait);
      const r = await cdp.ev(`(() => { const s = WB.now(); return { s, off: +document.querySelector('#fireBtn .cdr .fg').getAttribute('stroke-dashoffset'), cool: $('fireBtn').classList.contains('cool') }; })()`);
      const want = (RING * Math.min(COOLDOWN_MS, you.cdUntil - r.s)) / COOLDOWN_MS;
      assert.ok(r.cool, 'FIRE is not cooling ' + (you.cdUntil - r.s) + ' ms before the reload ends');
      assert.ok(Math.abs(r.off - want) <= (RING * 120) / COOLDOWN_MS, `the ring reads ${r.off}, the server's reload ${want.toFixed(2)}, ${you.cdUntil - r.s} ms left`);
    }
    if (!(await cdp.until(`!$('fireBtn').classList.contains('cool')`, COOLDOWN_MS))) throw new Error('FIRE never stopped cooling');
    const back = await cdp.ev('WB.now()');
    assert.ok(back >= you.cdUntil - 50 && back <= you.cdUntil + 250, `FIRE came back ${back - you.cdUntil} ms from the server's reload`);
  });

  await t('wb_e2e the merge plays', async () => {
    // A second page of the same developer adds the crowd from its own
    // Developer sheet (the server finds the developer's test boss from
    // whichever of their sockets asks): 15 computer tanks, so 15 fire and
    // the boss fuses into its mega form.
    cdp2 = await openChrome();
    await openGame(cdp2, stand.port, { w: 874, h: 402, dpr: 1, init: INIT });
    await developerSheet(cdp2);
    await click(cdp2, '#wbd [data-pane="crowd"]');
    await cdp2.ev(`(() => { const r = document.querySelector('#wbd [data-crowd]'); r.value = 15; r.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    assert.deepEqual(await cdp2.ev(`[...document.querySelectorAll('#wbd [data-sz].on')].map((b) => b.textContent)`), ['MEGA']);
    await cdp2.ev('(window.__tx.length = 0, true)');
    await click(cdp2, '#wbd [data-addcrowd]');
    assert.deepEqual((await wbSent(cdp2)).pop(), { type: 'wb', op: 'dev', cmd: 'testCrowd', n: 15 });
    if (!(await cdp2.until(`window.__rx.some((m) => m.op === 'dev' && m.cmd === 'testCrowd')`, 8000))) throw new Error('the crowd was never answered');
    const r = await cdp2.ev(`window.__rx.find((m) => m.op === 'dev' && m.cmd === 'testCrowd')`);
    assert.ok(r.ok === true, 'the server refused the crowd: ' + JSON.stringify(r));
    // The fight: the merge's banner, FIRE paused, then the mega's name.
    if (!(await cdp.until(`window.__rx.some((m) => m.op === 'mega')`, 30000))) throw new Error('the boss never merged: ' + JSON.stringify(await cdp.ev(`[WB.peek().f.players.size, window.__rx.filter((m) => m.op === 'grow')]`)));
    const mega = await cdp.ev(`window.__rx.find((m) => m.op === 'mega')`);
    if (!(await cdp.until(`document.getElementById('wbHud').classList.contains('st-merge') && (document.querySelector('#wbHud .merge .h') || {}).textContent === 'MEGA MERGE'`, 3000))) throw new Error('no MEGA MERGE banner: ' + (await text(cdp, '#wbHud .merge .h')));
    if (!(await cdp.until(`document.querySelector('#fireBtn .fb-label').textContent === 'PAUSED' && $('fireBtn').classList.contains('off')`, 3000))) throw new Error('FIRE reads ' + (await text(cdp, '#fireBtn .fb-label')) + ' in the merge');
    assert.ok((await cdp.ev('WB.now()')) < mega.at + MERGE_MS, 'the merge was over before it was seen');
    if (!(await cdp.until(`WB.now() >= ${mega.at + MERGE_MS} + 300`, MERGE_MS + 4000))) throw new Error('the merge never ended');
    if (!(await cdp.until(`(document.querySelector('#wbHud .bn') || {}).textContent === ${JSON.stringify(BOSSES.cratermaw.mega)}`, 3000))) throw new Error('the HUD names ' + (await text(cdp, '#wbHud .bn')) + ' after the merge');
    assert.equal(BOSSES.cratermaw.mega, 'CRATERMAW PRIME');
    assert.equal(await text(cdp, '#wbHud .lvb'), 'MEGA');
    assert.equal(await text(cdp, '#fireBtn .fb-label'), 'FIRE');
  });

  // The server's own count of the test arenas it fights, from the
  // Developer sheet's Server status on page c (its own dev status frame).
  async function testArenas(c) {
    await c.ev('(window.__rx.length = 0, true)');
    await click(c, '#wbd [data-pane="status"]');
    if (!(await c.until(`window.__rx.some((m) => m.op === 'dev' && m.cmd === 'status')`, 8000))) throw new Error('the server never answered the status');
    const r = await c.ev(`window.__rx.find((m) => m.op === 'dev' && m.cmd === 'status')`);
    assert.ok(r.ok === true && r.data && Number.isInteger(r.data.testArenas), 'the status: ' + JSON.stringify(r));
    return r.data;
  }

  await t('wb_e2e leave goes home', async () => {
    // Before the Leave the server counts the one test arena it fights.
    const seatsBefore = (await testArenas(cdp2)).testArenas;
    assert.equal(seatsBefore, 1, 'the server counted ' + seatsBefore + ' test arenas during the fight');
    await cdp.ev('(window.__tx.length = 0, true)');
    await click(cdp, '#wbHud .gbtn.meta');
    assert.equal(await text(cdp, '#wbHud .wbml'), 'Leave fight');
    await click(cdp, '#wbHud .wbml');
    if (!(await cdp.until(`!$('confirmLeave').classList.contains('hidden')`, 3000))) throw new Error('Leave fight asked nothing');
    await click(cdp, '#leaveYesBtn');
    assert.deepEqual(await wbSent(cdp), [{ type: 'wb', op: 'leave' }]);
    if (!(await cdp.until(`!wbActive() && !$('game').classList.contains('active') && !!document.querySelector('#bay .lbar')`, 8000))) throw new Error('the page never went home');
    // Home, counting down to the day's spawn the stand seeded.
    if (!(await cdp.until(`(() => { const b = document.querySelector('#bay .wbt'); return !!b && !b.hidden && b.getClientRects().length > 0 && /\\bs-count\\b/.test(b.className); })()`, 8000)))
      throw new Error('home shows no countdown: ' + JSON.stringify(await cdp.ev(`(() => { const b = document.querySelector('#bay .wbt'); return b && [b.className, b.hidden]; })()`)));
    assert.equal(await text(cdp, '#bay .wbt .lab'), 'World Boss in');
    // The time left as the panel says it (its digits roll on drums, so their
    // text can hold two digits at once mid-roll): to the minute.
    const said = await cdp.ev(`document.querySelector('#bay .wbt').getAttribute('aria-label')`);
    const m = /^World Boss in (?:(\d+) hours?)? ?(?:(\d+) minutes?)?$/.exec(said || '');
    const mins = (stand.spawnAt - Date.now()) / 60000;
    assert.ok(m && Math.abs(Number(m[1] || 0) * 60 + Number(m[2] || 0) - mins) <= 2, `home says "${said}", the spawn is ${mins.toFixed(1)} minutes away`);
    // The server let the seat go: the developer's test arena, with its 15
    // computer tanks, ended as its only person left (event.js endIfAlone),
    // so the server's status (the Developer sheet's Server status, on the
    // second page, which stayed home) counts no test arena still fought.
    const after = await testArenas(cdp2);
    assert.equal(after.testArenas, 0, 'the server still fights ' + after.testArenas + ' test arena(s) after the Leave');
    assert.equal(after.state, 'scheduled');
  });

  // Every page error fails the run, but those named in BENIGN by their exact text.
  const errs = [...cdp.errors.map((e) => ['page 1', e]), ...(cdp2 ? cdp2.errors.map((e) => ['page 2', e]) : [])].filter(([, e]) => !BENIGN.has(e));
  if (errs.length) { failed++; console.error('FAIL wb_e2e the pages threw: ' + errs.slice(0, 4).map(([w, e]) => w + ': ' + e).join(' | ')); }
} finally {
  clearTimeout(watchdog);
  try { cdp.close(); } catch {}
  try { if (cdp2) cdp2.close(); } catch {}
  await stand.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
