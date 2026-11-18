// World Boss Arena detail in a real fight (Plan C task C22; spec 6.10, 2.17,
// answer 53). Headless Chrome over CDP against a server of its own on a free
// port, through test/fixtures/wb-page.mjs; exit 3 = SKIP when Chrome is absent.
//
// WHY THIS EXISTS. wb_detail_unit proves the meter and the level rules on
// numbers; this proves the fight obeys them in the page, where the numbers
// come from requestAnimationFrame and the draw: a phone held at 30 fps by Low
// Power Mode never steps down, a jittery 28-40 fps or a heavy draw does within
// 3 s of frames, the quality, the particle cap and the others' shell trails
// change at once while the canvas resolution waits for a re-bake point (a
// phase, the merge, your own respawn, the next fight), leaving puts the
// game's cap of 3 back, Auto remembers what it picked and tries one level up
// after a smooth fight, a manual level never moves, and a return from the
// background starts the 3 s again rather than reading the pause as a frame.
//
// THE CLOCK. A real headless Chrome paints at whatever rate the machine gives
// it (half rate on a low battery), so the frame times here are scripted: a
// shim owns requestAnimationFrame from before the first page script. Until a
// test holds it, it calls the page's callbacks on every real frame with a
// time that steps exactly 1000/60 ms, so app.js measures the display's
// refresh R at home as 16.7 ms on any machine. While held, a test runs frames
// itself, back to back, at the intervals it scripts. The draw time stays
// real (the meter's second signal); window.__wbDrawPadMs (wb-draw.js, a
// test-only hook) shapes it where a test needs a heavy draw. Every CDP call
// has a deadline (the harness), and so does the whole run (the watchdog).
import assert from 'node:assert/strict';
import { CHROME, hasChrome, startServer, openChrome, openGame, stubSocket } from './fixtures/wb-page.mjs';
import { snapFrame, phaseFrame, respawnFrame, megaFrame, shotFrame, handle as hOf } from './fixtures/wb-frames.mjs';
import { LEVELS } from '../public/wb/wb-detail.js';

if (!hasChrome()) { console.log(`SKIP  detail tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 300000;
const watchdog = setTimeout(() => { console.error(`FAIL detail overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};

// The requestAnimationFrame shim (see THE CLOCK above). Callbacks are queued
// by id; each frame calls the ones queued before it began, so a callback that
// asks for the next frame waits for it, as with the real one.
const RAF_SHIM = `(() => {
  const real = window.requestAnimationFrame.bind(window);
  const q = new Map();
  let id = 0, t = null, held = false;
  const fire = () => {
    const cbs = [...q.values()];
    q.clear();
    for (const cb of cbs) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }, 0); } }
  };
  const pump = () => {
    if (!held) { t = t === null ? performance.now() : t + 1000 / 60; fire(); }
    real(pump);
  };
  window.requestAnimationFrame = (cb) => { q.set(++id, cb); return id; };
  window.cancelAnimationFrame = (i) => { q.delete(i); };
  window.__raf = {
    hold() { held = true; },
    free() { held = false; },
    run(iv) { t += iv; fire(); return t; },
    // time passing with no frame at all (a page in the background)
    skip(ms) { t += ms; },
  };
  real(pump);
})();`;

const R60 = 1000 / 60;
const jitter = (n) => Array.from({ length: n }, (_, i) => (i % 2 ? 35.7 : 25.0));
const steady = (n, iv) => Array.from({ length: n }, () => iv);
// The frames up to and including the one that brings `ms` of frames, and the
// running total at each.
const until = (ivs, ms) => { const out = []; let s = 0; for (const iv of ivs) { out.push(iv); s += iv; if (s >= ms) break; } return out; };
const sums = (ivs, from = 0) => { let s = from; return ivs.map((iv) => (s += iv)); };

const srv = await startServer();
const cdp = await openChrome();
let EV = 0;
// Opens a fight (its art is fetched the first time) with the shim held, and
// draws its first frame, which has no interval before it.
const open = async (o = {}) => {
  const snap = snapFrame({ ...o, ev: ++EV });
  await cdp.ev(`(__raf.hold(), handle(${JSON.stringify(snap)}), true)`);
  if (!(await cdp.until(`wbActive() && WB.peek().f.ev === ${snap.ev}`, 30000, 100))) throw new Error('fight ' + snap.ev + ' never opened');
  await run([R60]);
  return snap.ev;
};
// Runs scripted frames, 40 to a call; pad, when given, is __wbDrawPadMs for
// them. Answers the level after each frame and each frame's real ms.
const run = async (ivs, pad) => {
  const lv = [], ms = [];
  for (let i = 0; i < ivs.length; i += 40) {
    const r = await cdp.ev(`(() => {
      window.__wbDrawPadMs = ${pad === undefined ? 'undefined' : Number(pad)};
      const lv = [], ms = [];
      try {
        for (const iv of ${JSON.stringify(ivs.slice(i, i + 40))}) {
          const a = performance.now();
          __raf.run(iv);
          ms.push(performance.now() - a);
          const p = WB.peek();
          lv.push(p ? p.level : null);
        }
      } finally { window.__wbDrawPadMs = undefined; }
      return { lv, ms };
    })()`);
    lv.push(...r.lv); ms.push(...r.ms);
  }
  return { lv, ms };
};
// One frame drawn with the renderer's test hooks on: what it drew with.
const drawn = () => cdp.ev(`(() => { window.__wbPerf = true; try { __raf.run(${R60}); } finally { window.__wbPerf = false; }
  return { ...window.__wbDetail, level: WB.peek().level, canvas: canvas.width, cssW: view.cssW }; })()`);
const leave = async () => {
  await cdp.ev(`(WB.leave(), $('leaveYesBtn').click(), true)`);
  if (!(await cdp.until('!wbActive()', 5000))) throw new Error('the fight did not close');
  await cdp.ev('(__raf.free(), true)');
};
// Each test starts here: a fight a failed test left open is left first (its
// teardown writes Auto's history, so before the storage is set), and no match
// is held.
const begin = async (o) => {
  if (await cdp.ev('wbActive()')) await leave();
  await setStore({ cc_resume: null, ...o });
};
const setStore = (o) => cdp.ev(`(() => { for (const [k, v] of Object.entries(${JSON.stringify(o)})) { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } return true; })()`);
const history = () => cdp.ev(`JSON.parse(localStorage.getItem('cc_wb_detail_auto') || 'null')`);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
// Another player's shell fired 1 s before the last frame drawn, and the
// points of its trail exactly 1 s (115 points) into its flight: 19 on High, 6
// on Medium (wb-shells.js TRAIL), whatever frame asks.
const SHOT_ID = 700;
const trailOf = (t0) => cdp.ev(`(() => { const s = WB.peek().shells.at(${t0} + 1000, { max: 64 }).find((q) => q.id === ${SHOT_ID}); return s ? s.trail.length : null; })()`);
// Hands the page a frame whose `key` is the last drawn frame's server time
// plus dt ms, as the server would stamp it then.
const injectAt = (frame, key, dt = 0) => cdp.ev(`(() => { const m = ${JSON.stringify(frame)}; m[${JSON.stringify(key)}] = WB.peek().drawnAt + ${dt}; handle(m); return m[${JSON.stringify(key)}]; })()`);
const fireOther = () => injectAt(shotFrame({ id: SHOT_ID, h: hOf(1), x: 15000, y: 4000, ends: [[24900, 3000, 400, 'burst']] }), 't0', -1000);

try {
  // DPR 3, as an iPhone: High's own cap is 3, but the fight's art cap
  // (wb.js ART_DPR_MAX 2, task C13) holds High and Medium at 2; Low is 1.5.
  await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 3, init: RAF_SHIM + `\ntry { localStorage.setItem('cc_wb_seen', '1'); } catch {}` });
  await stubSocket(cdp);
  if (!(await cdp.until('wbRefreshDone === true', 20000))) throw new Error('home never measured the refresh');
  const R = await cdp.ev('WB_HOST.refreshMs()');
  assert.ok(Math.abs(R - R60) < 1e-6, 'R measured at home through the shim is ' + R);

  await t('detail Low Power Mode never steps down', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    // 10 s of steady 33.3 ms frames: a phone held at 30 fps, with the draw it
    // really has here (little: the median is printed)
    const r = await run(steady(300, 33.3));
    console.log('    real frame ms, median ' + median(r.ms).toFixed(2));
    assert.ok(r.lv.every((v) => v === 2), 'the level moved: ' + [...new Set(r.lv)].join(','));
    const d = await drawn();
    assert.deepEqual({ quality: d.quality, particles: d.particles }, { quality: 2, particles: LEVELS[2].particles });
    await leave();
    const h = await history();
    assert.equal(h.level, 2, 'stored ' + JSON.stringify(h));
  });

  await t('detail a jittery 28 to 40 fps steps down within 3 s', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    // High until 3 s of frames have been judged
    const a = until(jitter(400), 2990);
    const r1 = await run(a);
    assert.ok(r1.lv.every((v) => v === 2), 'stepped down before 3 s of frames: ' + r1.lv.join(','));
    // another player's shell, 1 s into its flight
    const t0 = await fireOther();
    assert.equal(await trailOf(t0), 19, 'the others\' trail on High');
    const before = await cdp.ev('({ canvas: canvas.width, cssW: view.cssW })');
    assert.equal(before.canvas, Math.round(before.cssW * 2), 'the fight opened at the art cap of 2');
    // the frame that completes 3 s gives the verdict: Medium from the next draw
    const b = until(jitter(400).slice(a.length), 3000 - a.reduce((x, y) => x + y, 0));
    const r2 = await run(b);
    const at = sums(b, a.reduce((x, y) => x + y, 0));
    const k = r2.lv.indexOf(1);
    assert.ok(k >= 0, 'still ' + r2.lv.join(',') + ' after ' + at[at.length - 1].toFixed(1) + ' ms');
    assert.ok(at[k] <= 3000 + 35.7, 'Medium came at ' + at[k].toFixed(1) + ' ms of frames');
    const d = await drawn();
    assert.deepEqual({ quality: d.quality, particles: d.particles, cine: d.cine }, { quality: 1, particles: 220, cine: LEVELS[1].cine });
    assert.equal(await trailOf(t0), 6, 'the others\' trail went short at once');
    assert.equal(d.canvas, Math.round(d.cssW * 2));
    // a phase frame is a re-bake point: Medium's cap (2) is the canvas's
    await injectAt(phaseFrame({ phase: 2 }), 'at');
    let e = await drawn();
    assert.equal(e.canvas, Math.round(e.cssW * 2), 'after the phase');
    // 3 s more of the same: Low, whose cap (1.5) waits for the next re-bake point
    const r3 = await run(until(jitter(400), 3000));
    assert.equal(r3.lv[r3.lv.length - 1], 0, 'not Low after 3 s more: ' + r3.lv.join(','));
    e = await drawn();
    assert.deepEqual({ quality: e.quality, particles: e.particles }, { quality: 0, particles: 120 });
    assert.equal(e.canvas, Math.round(e.cssW * 2), 'the resolution changed mid-action');
    await cdp.ev(`(handle(${JSON.stringify(respawnFrame({ h: hOf(1), side: 1, lane: 1 }))}), true)`);
    e = await drawn();
    assert.equal(e.canvas, Math.round(e.cssW * 2), 'another player\'s respawn is no re-bake point');
    await cdp.ev(`(handle(${JSON.stringify(respawnFrame({ lane: 3 }))}), true)`);
    e = await drawn();
    assert.equal(e.canvas, Math.round(e.cssW * 1.5), 'your own respawn is a re-bake point');
    await leave();
  });

  await t('detail the first fight picks and remembers', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    // High for 3 s of frames, slow: Medium for the next 3 s, slow again: Low
    const ivs = until(jitter(400), 6100), at = sums(ivs);
    const r = await run(ivs);
    const m = r.lv.indexOf(1), l = r.lv.indexOf(0);
    assert.ok(m >= 0 && l > m && r.lv[r.lv.length - 1] === 0, 'slow, slow did not reach Low: ' + [...new Set(r.lv)].join(','));
    assert.ok(at[m] >= 3000 && at[m] <= 3000 + 35.7, 'Medium at ' + at[m].toFixed(1) + ' ms');
    assert.ok(at[l] - at[m] >= 3000 && at[l] - at[m] <= 3000 + 35.7, 'Low ' + (at[l] - at[m]).toFixed(1) + ' ms after Medium');
    let h = await history();
    assert.equal(h && h.level, 0, 'Low not stored: ' + JSON.stringify(h));
    assert.ok(Math.abs(h.R - R60) < 1e-6, 'R stored ' + h.R);
    // the merge is a re-bake point
    await injectAt(megaFrame({}), 'at');
    let d = await drawn();
    assert.equal(d.canvas, Math.round(d.cssW * 1.5), 'after the merge');
    // smooth from here: never one level up inside a fight
    const s = await run(steady(240, R60));
    assert.ok(s.lv.every((v) => v === 0), 'went up inside the fight: ' + [...new Set(s.lv)].join(','));
    await leave();
    h = await history();
    assert.equal(h.level, 0);
    assert.ok(Number.isFinite(h.p90) && h.p90 <= 1.1 * h.R, 'the smooth fight stored p90 ' + h.p90);
    // the next fight tries one level up (the next fight is a re-bake point too)
    await open();
    d = await drawn();
    assert.equal(d.level, 1, 'the next fight opened at ' + d.level);
    assert.equal(d.canvas, Math.round(d.cssW * 2));
    await leave();
    // after a fight that was not smooth, it starts where it was left
    await setStore({ cc_wb_detail_auto: JSON.stringify({ level: 1, p90: 30, R: R60 }) });
    await open();
    assert.equal((await drawn()).level, 1, 'tried up after a slow fight');
    await leave();
  });

  await t('detail leaving restores the game\'s canvas cap', async () => {
    await begin({ cc_wb_detail: 'low' });
    await open();
    const d = await drawn();
    assert.equal(d.canvas, Math.round(d.cssW * 1.5), 'Low\'s cap in the fight');
    // a match held for you: leaving goes back to it, on the game's canvas
    await setStore({ cc_resume: JSON.stringify({ code: 'WXYZ', token: 'held-token' }) });
    await leave();
    const g = await cdp.ev(`({ canvas: canvas.width, cssW: view.cssW, cap: dprCap, resume: __tx.some((m) => m.type === 'resume') })`);
    assert.ok(g.resume, 'the held match was not resumed');
    assert.ok(g.cssW > 400, 'the game canvas is not on screen: ' + g.cssW);
    assert.equal(g.cap, 3);
    assert.equal(g.canvas, Math.round(g.cssW * 3), 'the canvas kept the fight\'s cap');
    await setStore({ cc_resume: null, cc_wb_detail: null });
    await cdp.ev(`(showScreen('home'), true)`);
  });

  await t('detail manual levels are fixed', async () => {
    const keep = JSON.stringify({ level: 1, p90: null, R: R60 });
    await begin({ cc_wb_detail: 'low', cc_wb_detail_auto: keep });
    await open();
    const fast = await run(steady(240, R60));
    assert.ok(fast.lv.every((v) => v === 0), 'manual Low moved: ' + [...new Set(fast.lv)].join(','));
    await leave();
    await setStore({ cc_wb_detail: 'high' });
    await open();
    const slow = await run(until(jitter(400), 7000));
    assert.ok(slow.lv.every((v) => v === 2), 'manual High moved: ' + [...new Set(slow.lv)].join(','));
    await leave();
    assert.equal(await cdp.ev(`localStorage.getItem('cc_wb_detail_auto')`), keep, 'a manual fight wrote Auto\'s history');
    await setStore({ cc_wb_detail: null });
  });

  await t('detail heavy draw alone steps down', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    const ivs = until(steady(400, R60), 3000 + R60);
    const r = await run(ivs, 15);
    const at = sums(ivs);
    const k = r.lv.indexOf(1);
    assert.ok(k >= 0 && at[k] <= 3000 + R60, 'not Medium within 3 s: ' + [...new Set(r.lv)].join(','));
    assert.equal(r.lv[r.lv.length - 1], 1);
    // the same frames without the pad stay Medium
    const s = await run(steady(240, R60));
    assert.ok(s.lv.every((v) => v === 1), 'a light draw moved it: ' + [...new Set(s.lv)].join(','));
    // heavy again: Low, whose cap waits for the next phase
    const h = await run(until(steady(400, R60), 3000 + R60), 15);
    assert.equal(h.lv[h.lv.length - 1], 0, 'heavy again did not reach Low: ' + [...new Set(h.lv)].join(','));
    let d = await drawn();
    assert.equal(d.canvas, Math.round(d.cssW * 2), 'the resolution changed mid-action');
    await injectAt(phaseFrame({ phase: 2 }), 'at');
    d = await drawn();
    assert.equal(d.canvas, Math.round(d.cssW * 1.5), 'a phase is a re-bake point');
    await leave();
  });

  await t('detail a return from the background starts the 3 s again', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    const a = await run(until(jitter(400), 2500));
    assert.ok(a.lv.every((v) => v === 2));
    // 0.6 s in the background (no frame; under the 1 s a pause needs), then
    // back (the pong keeps the socket believed)
    await cdp.ev(`(() => { __raf.skip(600); document.dispatchEvent(new Event('visibilitychange')); const p = __tx.filter((m) => m.op === 'ping').pop();
      handle({ type: 'wb', op: 'pong', c: p.c, now: WB.now() }); return true; })()`);
    const b = await run(until(jitter(400), 2900));
    assert.ok(b.lv.every((v) => v === 2), 'the frames before the pause were counted: ' + b.lv.join(','));
    const c = await run(until(jitter(400), 200));
    assert.equal(c.lv[c.lv.length - 1], 1, '3 s after the return it did not judge');
    await leave();
  });

  await t('detail a pause, or a clock that goes back, is no frame rate', async () => {
    await begin({ cc_wb_detail: null, cc_wb_detail_auto: null });
    await open();
    // 1.5 s with no frame and no visibility change (an alert, a frozen web view)
    assert.ok((await run(until(jitter(400), 2500))).lv.every((v) => v === 2));
    await cdp.ev('(__raf.skip(1500), true)');
    assert.ok((await run(until(jitter(400), 2900))).lv.every((v) => v === 2), 'the frames before the pause were counted');
    assert.equal((await run(until(jitter(400), 200))).lv.pop(), 1, '3 s after the pause it did not judge');
    // the frame clock 5 s back (a harness that drives the frames itself)
    assert.ok((await run(until(jitter(400), 2500))).lv.every((v) => v === 1));
    await cdp.ev('(__raf.skip(-5000), true)');
    assert.ok((await run(until(jitter(400), 2900))).lv.every((v) => v === 1), 'the frames before the clock went back were counted');
    assert.equal((await run(until(jitter(400), 200))).lv.pop(), 0, '3 s after it did not judge');
    await leave();
  });

  await t('detail no page errors', () => { assert.deepEqual(cdp.errors, []); });
} finally {
  cdp.close(); srv.stop();
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
