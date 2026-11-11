// The World Boss client in a real page (Plan C): the host bridge app.js lends
// the fight (block c11), and the blocks later tasks add on the same harness.
// Headless Chrome over CDP against a server of its own on a free port, through
// test/fixtures/wb-page.mjs; exit 3 = SKIP when Chrome is absent.
//
// WHY c11 EXISTS. The fight module never reads or writes the turn-based state
// `S`; app.js lends it the locked tank, detonate's effects, the killcam look,
// the synth audio and the dock through a frozen bridge, window.WB_HOST, and
// borrows and restores whatever `S` those need for the length of one call.
// Two failures would be invisible in ordinary play and are pinned here:
//   * an edit that makes another player's blast quiet must not change one
//     particle, ring, flash, shake, boom or buzz of a blast in every existing
//     mode. The goldens in test/fixtures/detonate-golden.json were captured at
//     213284d, before the bridge existed, by this suite's own update mode:
//     WB_UI_GOLDEN=update WB_UI_ONLY=c11 node test/wb_ui.mjs (run it again
//     only at a commit whose detonate and killcam are known good, because it
//     overwrites the oracle with whatever the page draws now).
//   * a borrow that is not given back (a terrain, a camera, a seat array one
//     longer than it was) changes a held match the player returns to.
//
// ONE BLOCK AT A TIME, ON REQUEST: WB_UI_ONLY=c11 runs only that block (as
// SQUAD_UI_ONLY does for squad_ui). Every CDP call has a deadline (the
// harness), and so does the whole run (the watchdog below).
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHROME, ROOT, hasChrome, sleep, startServer, openChrome, openGame, stubSocket, inject, pixelHash, TAP_SOCKET } from './fixtures/wb-page.mjs';

if (!hasChrome()) { console.log(`SKIP  wb_ui tests -- no Chrome at ${CHROME}`); process.exit(3); }
const RUN_MS = 300000;
const watchdog = setTimeout(() => { console.error(`FAIL wb_ui overran ${RUN_MS} ms -- a CDP peer stopped answering`); process.exit(1); }, RUN_MS);
const ONLY = (process.env.WB_UI_ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const want = (k) => !ONLY.length || ONLY.includes(k);
let failed = 0;
const t = async (name, fn) => {
  try { await fn(); console.log('  ok -- ' + name); } catch (e) { failed++; console.error('FAIL ' + name + ': ' + e.message); }
};

// ---- c11: the host bridge ----------------------------------------------------
const GOLDEN = join(ROOT, 'test/fixtures/detonate-golden.json');
const UPDATE = process.env.WB_UI_GOLDEN === 'update';

// Home's Launch, then Match setup's Start Game, the way a player starts a duel
// against the computer (test/tank_size.mjs's launch).
async function launchDuel(cdp) {
  await cdp.ev(`(() => { ccMode = 'duel'; Bay.show('home'); document.querySelector('#bay .launch').click();
    document.querySelector('#bay .pfoot [data-launch]').click(); return true; })()`);
  if (!(await cdp.until(`S.playing === true && S.mode === 'duel' && !!S.terrain && $('game').classList.contains('active')`, 15000)))
    throw new Error('launchDuel: no duel started');
}

// The five blasts of the golden, each from the same seeded Math.random
// (mulberry32(7)) over the same synthetic ground, with the boom, the haptic
// and the buzz recorded instead of played, then three 1/30 s steps of
// stepEffects with nothing else to step (no hazards, no damaged tanks), which
// pins the blast's ageing as well as its birth. One synchronous evaluate, so
// no frame of the running duel can step anything in between; everything it
// borrows is put back in `finally`.
const DETS = `(() => {
  const mulberry32 = (a) => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const W = 48000, H = 13500;
  const ground = (x) => 9000 + Math.round(600 * Math.sin(x / 2300));
  const T = new Array(W + 1); for (let i = 0; i <= W; i++) T[i] = ground(i);
  const dets = [
    ['crater', { x: 21000, y: ground(21000), r: 750, kind: 'crater', color: '#ff5a52', hz: null }, false],
    ['dirt', { x: 24000, y: ground(24000), r: 600, kind: 'dirt', color: '#8a5a2b', hz: null }, false],
    ['gas', { x: 27000, y: ground(27000), r: 660, kind: 'none', color: '#9dde4b', hz: 'gas' }, false],
    ['puff', { x: 22000, y: ground(22000) - 300, r: 20, kind: 'none', color: '#ffd23f', hz: null }, false],
    ['quake', { x: 25000, y: ground(25000), r: 650, kind: 'crater', color: '#c98a4b', hz: null }, true],
  ];
  const keep = { random: Math.random, terrain: S.terrain, world: S.world, anim: S.anim, terrainAnim: S.terrainAnim,
    particles: S.particles, rings: S.rings, quakes: S.quakes, floaters: S.floaters, flash: S.flash, shake: S.shake,
    hazards: S.hazards, playing: S.playing, boom: Audio.boom, haptic: Bay.haptic, lastFlashAt };
  const out = {};
  try {
    for (const [name, det, quake] of dets) {
      const calls = { boom: [], haptic: [], vibrate: [] };
      Audio.boom = (...a) => { calls.boom.push(a); };
      Bay.haptic = (...a) => { calls.haptic.push(a); };
      Object.defineProperty(navigator, 'vibrate', { value: (...a) => { calls.vibrate.push(a); return true; }, configurable: true, writable: true });
      Math.random = mulberry32(7);
      S.terrain = T; S.world = { w: W, h: H }; S.terrainAnim = null;
      S.anim = quake ? { m: { weapon: 'b_quake' } } : null;
      S.particles = []; S.rings = []; S.quakes = []; S.floaters = []; S.flash = 0; S.shake = 0;
      lastFlashAt = -1e12;
      detonate({ ...det });
      const snap = JSON.parse(JSON.stringify({ particles: S.particles, rings: S.rings, quakes: S.quakes, flash: S.flash, shake: S.shake, calls }));
      S.anim = null; S.hazards = []; S.playing = false;
      for (let k = 0; k < 3; k++) stepEffects(1 / 30);
      snap.aged = JSON.parse(JSON.stringify({ particles: S.particles, rings: S.rings, quakes: S.quakes, floaters: S.floaters, flash: S.flash, shake: S.shake }));
      out[name] = snap;
    }
  } finally {
    Math.random = keep.random; S.terrain = keep.terrain; S.world = keep.world; S.anim = keep.anim; S.terrainAnim = keep.terrainAnim;
    S.particles = keep.particles; S.rings = keep.rings; S.quakes = keep.quakes; S.floaters = keep.floaters;
    S.flash = keep.flash; S.shake = keep.shake; S.hazards = keep.hazards; S.playing = keep.playing;
    Audio.boom = keep.boom; Bay.haptic = keep.haptic; delete navigator.vibrate; lastFlashAt = keep.lastFlashAt;
  }
  return out;
})()`;

// The turn-based killcam drawn over a fixed striped scene on a fixed 874 x 402
// canvas at 2x, with a fixed camera, names and clock (the KILLCAM diamond
// blinks on performance.now), at full strength in the hold and half way out;
// each frame is copied to a canvas of its own for pixelHash, all in one
// evaluate, and the page's canvas is resized back.
const KILLCAM = `(() => {
  const keep = { killcam: S.killcam, names: S.names, cam: { ...cam }, view: { ...view } };
  const shots = [];
  try {
    for (const K of [
      { seat: 1, pi: 0, x: 24600, y: 9200, phase: 'hold', t: 0, pt: 0, mix: 1 },
      { seat: 0, pi: 0, x: 23000, y: 8800, phase: 'out', t: 0, pt: 0.3, mix: 0.45 },
    ]) {
      canvas.width = 1748; canvas.height = 804;
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      for (let i = 0; i < 8; i++) { ctx.fillStyle = 'hsl(' + (i * 45) + ',70%,50%)'; ctx.fillRect(i * 874 / 8, 0, 874 / 8 + 1, 402); }
      Object.assign(cam, { zoom: 0.05, cx: 24000, cy: 9000 });
      view.cssW = 874; view.cssH = 402;
      performance.now = () => 123456;
      S.names = ['Ace', 'Rival'];
      S.killcam = K;
      drawKillcam(874, 402);
      const shot = document.createElement('canvas'); shot.width = canvas.width; shot.height = canvas.height;
      shot.getContext('2d').drawImage(canvas, 0, 0);
      shots.push(shot);
    }
  } finally {
    delete performance.now;
    S.killcam = keep.killcam; S.names = keep.names; Object.assign(cam, keep.cam); Object.assign(view, keep.view);
    resize();
  }
  window.__kc = shots;
  return shots.length;
})()`;

// A fight terrain in the page: one Int16 height per column of the 49,800-wide
// World Boss world (y down), as public/wb/wb-world.js holds it.
const FIGHT_TERRAIN = `(window.__TW = (() => { const a = new Int16Array(49801); for (let x = 0; x <= 49800; x++) a[x] = 4200 + Math.round(300 * Math.sin(x / 1700)); return a; })(), true)`;
const CAM_W = '{ zoom: 0.05, cx: 24000, cy: 4000 }';

// The turn-based state the bridge borrows, as it stands: the references by
// identity (window.__ref, taken just before), the small objects by value and
// the seat arrays by length and by value. duel: S.terrain is still the duel's
// own terrain (window.__duelT, kept when the duel began), so a blast that left
// the fight's terrain behind in an earlier block cannot hide here.
const SNAP = `(() => ({
  duel: !!window.__duelT && S.terrain === window.__duelT,
  terrain: S.terrain === __ref.terrain, world: S.world === __ref.world && JSON.stringify(S.world),
  anim: S.anim === __ref.anim, terrainAnim: S.terrainAnim === __ref.terrainAnim,
  hazards: S.hazards === __ref.hazards && JSON.stringify(S.hazards),
  cam: JSON.stringify(cam), view: JSON.stringify(view), canvas: canvas.width + 'x' + canvas.height,
  lengths: ['tanks', 'skins', 'facing', 'aim', 'hp', 'recoil', 'lean'].map((k) => S[k].length),
  seats: JSON.stringify(['tanks', 'skins', 'facing', 'aim', 'hp', 'recoil', 'lean'].map((k) => S[k])),
  blastOpts: blastOpts === null,
}))()`;

if (want('c11')) {
  const srv = await startServer();
  const cdp = await openChrome();
  try {
    // ---- a duel against the computer, at the approved frame's size --------
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2 });
    await launchDuel(cdp);
    await cdp.ev('(window.__duelT = S.terrain, true)');
    const dets = await cdp.ev(DETS);
    await cdp.ev(KILLCAM);
    const killcam = [await pixelHash(cdp, 'window.__kc[0]'), await pixelHash(cdp, 'window.__kc[1]')];
    if (UPDATE) {
      writeFileSync(GOLDEN, JSON.stringify({ captured: 'test/wb_ui.mjs WB_UI_GOLDEN=update', dets, killcam }) + '\n');
      console.log('  wrote ' + GOLDEN);
      cdp.close(); srv.stop();
      process.exit(0);
    }
    const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));
    await t('c11 detonate is unchanged in every mode', () => {
      assert.deepEqual(Object.keys(dets), ['crater', 'dirt', 'gas', 'puff', 'quake']);
      for (const k of Object.keys(golden.dets)) assert.deepEqual(dets[k], golden.dets[k], k + ' differs from the golden');
    });
    await t('c11 the turn-based killcam draws as before', () => {
      assert.deepEqual(killcam, golden.killcam);
      assert.ok(killcam.every((h) => h.lit > 0));
    });

    await cdp.ev(FIGHT_TERRAIN);

    await t('c11 the bridge is frozen and lends what the fight needs', async () => {
      const r = await cdp.ev(`(() => ({
        frozen: Object.isFrozen(WB_HOST) && ['fx', 'audio', 'dock', 'screen'].every((k) => Object.isFrozen(WB_HOST[k])),
        api: WB_HOST.api, canvas: WB_HOST.canvas === canvas, ctx: WB_HOST.ctx === ctx, view: WB_HOST.view === view, KC: WB_HOST.KC === KC,
        motion: WB_HOST.motionOk() === MOTION_OK, flash: WB_HOST.flash === addFlash, toast: WB_HOST.toast === showToast, send: WB_HOST.send === sendMsg,
        skin: WB_HOST.skin === mySkin,
      }))()`);
      assert.deepEqual(r, { frozen: true, api: 1, canvas: true, ctx: true, view: true, KC: true, motion: true, flash: true, toast: true, send: true, skin: true });
    });

    // The spies stand in for the feel of a blast; addFlash is wrapped, not
    // replaced, so a flash still lands when the code asks for one.
    const SPY = `const calls = { boom: [], haptic: 0, vibrate: 0, flash: 0 };
      const keep = { boom: Audio.boom, haptic: Bay.haptic, addFlash: window.addFlash };
      Audio.boom = (...a) => { calls.boom.push(a); };
      Bay.haptic = () => { calls.haptic++; };
      Object.defineProperty(navigator, 'vibrate', { value: () => { calls.vibrate++; return true; }, configurable: true, writable: true });
      window.addFlash = (a) => { calls.flash++; keep.addFlash(a); };
      lastFlashAt = -1e12;
      const unspy = () => { Audio.boom = keep.boom; Bay.haptic = keep.haptic; delete navigator.vibrate; window.addFlash = keep.addFlash; };`;
    const DET = `{ x: 24000, y: __TW[24000], r: 750, kind: 'crater', color: '#ff5a52', hz: null }`;
    const blast = (opts) => cdp.ev(`(() => { ${SPY}
      S.flash = 0.1; S.shake = 2; const n0 = S.particles.length;
      try { WB_HOST.fx.blast(${DET}, ${opts}); return { flash: S.flash, shake: S.shake, added: S.particles.length - n0, calls }; }
      finally { unspy(); }
    })()`);

    await t("c11 another player's blast draws particles only", async () => {
      const r = await blast(`{ own: false, vol: 0.45, cap: 400, terrain: __TW }`);
      assert.equal(r.flash, 0.1, 'S.flash changed');
      assert.equal(r.shake, 2, 'S.shake changed');
      assert.ok(r.added > 0, 'no particles were added');
      assert.deepEqual(r.calls, { boom: [[750, 0.45]], haptic: 0, vibrate: 0, flash: 0 });
    });

    await t('c11 your own blast flashes once', async () => {
      const r = await blast(`{ own: true, vol: 1, cap: 400, terrain: __TW }`);
      assert.equal(r.calls.flash, 1);
      assert.ok(r.flash > 0.1 && r.shake > 2, 'no flash or shake landed');
      assert.deepEqual(r.calls, { boom: [[750, 1]], haptic: 1, vibrate: 1, flash: 1 });
    });

    await t('c11 the particle cap holds', async () => {
      const r = await cdp.ev(`(() => { ${SPY}
        const keepP = S.particles;
        try {
          const run = (cap) => { S.particles = []; for (let i = 0; i < 3; i++) WB_HOST.fx.blast(${DET}, { own: false, vol: 0, cap, terrain: __TW }); return S.particles.length; };
          return { free: run(Infinity), capped: run(120), booms: calls.boom.length };
        } finally { S.particles = keepP; unspy(); }
      })()`);
      assert.ok(r.free > 120, 'three blasts make only ' + r.free + ' particles, so the cap is not tested');
      assert.ok(r.capped <= 120 && r.capped > 0, 'capped at 120 left ' + r.capped);
      assert.equal(r.booms, 0, 'a blast at volume 0 still boomed');
    });

    await t('c11 the bridge leaves the turn-based state as it found it', async () => {
      const r = await cdp.ev(`(() => {
        S.hazards = [{ type: 'fire', x: 21000, r: 400, id: 7 }];
        const camW = ${CAM_W};
        const dst = document.createElement('canvas'); dst.width = 120; dst.height = 80;
        const calls = {
          paintTank: () => WB_HOST.paintTank(dst.getContext('2d'), { skin: 'olive', facing: 1, aimDeg: 40, hp: 150, r: 18 }),
          drawTankLive: () => WB_HOST.drawTankLive({ x: 24000, y: __TW[24000], skin: 'desert', facing: -1, aimDeg: 60, hp: 120, recoil: 0.5, lean: 0.1 }, camW, __TW),
          blast: () => WB_HOST.fx.blast(${DET}, { own: true, vol: 0, cap: 400, terrain: __TW }),
          drawBack: () => WB_HOST.fx.draw(camW, true),
          drawFront: () => WB_HOST.fx.draw(camW, false),
          hazards: () => WB_HOST.fx.hazards([{ type: 'fire', x: 24000, r: 500, id: 1 }, { type: 'gas', x: 25500, r: 600, id: 2 }], camW, __TW),
          killcamLook: () => WB_HOST.killcamLook({ mix: 1, x: 24000, y: 4200, accent: '#c9a6ff', cam: camW }, 874, 402, { left: 'FINAL BLOW', right: 'Ace' }),
        };
        const out = {};
        for (const [k, f] of Object.entries(calls)) {
          window.__ref = { terrain: S.terrain, world: S.world, anim: S.anim, terrainAnim: S.terrainAnim, hazards: S.hazards };
          const before = ${SNAP};
          f();
          const after = ${SNAP};
          out[k] = { before, after };
        }
        return out;
      })()`);
      for (const [k, { before, after }] of Object.entries(r)) {
        assert.deepEqual(after, before, k + ' left the turn-based state changed');
        assert.ok(before.duel, k + ': S.terrain was no longer the duel\'s before the call (an earlier blast left it behind)');
        assert.ok(before.terrain && before.world && before.hazards && before.blastOpts, k + ': the snapshot compared nothing');
      }
    });

    await t('c11 a painted tank is the locked tank', async () => {
      const r = await cdp.ev(`(() => {
        const mk = () => { const c = document.createElement('canvas'); c.width = 132; c.height = 90; return c; };
        const spec = { skin: 'olive', facing: 1, aimDeg: 40, hp: 150, r: 20 };
        const before = canvas.width + 'x' + canvas.height;
        window.__spr = [spec, spec, { ...spec, skin: 'desert' }, { ...spec, hp: 30 }, { ...spec, facing: -1 }].map((s) => {
          const c = mk(); WB_HOST.paintTank(c.getContext('2d'), s); return c;
        });
        // The corner it borrowed is cleared again.
        const corner = ctx.getImageData(0, 0, 132, 90).data;
        let cornerLit = 0; for (let i = 3; i < corner.length; i += 4) if (corner[i]) cornerLit++;
        // Where the first one stands: its lowest and leftmost lit pixels.
        const d = __spr[0].getContext('2d').getImageData(0, 0, 132, 90).data;
        let bottom = -1, left = 132;
        for (let y = 0; y < 90; y++) for (let x = 0; x < 132; x++) if (d[(y * 132 + x) * 4 + 3] > 8) { bottom = Math.max(bottom, y); left = Math.min(left, x); }
        return { before, after: canvas.width + 'x' + canvas.height, cornerLit, bottom, left };
      })()`);
      const h = [];
      for (let i = 0; i < 5; i++) h.push(await pixelHash(cdp, `window.__spr[${i}]`));
      assert.equal(h[0].hash, h[1].hash, 'one spec painted twice differs');
      assert.ok(h[0].lit > 0, 'the painted tank is empty');
      assert.notEqual(h[2].hash, h[0].hash, 'the skin did not reach drawTank');
      assert.notEqual(h[3].hash, h[0].hash, 'the hp (scorch) did not reach drawTank');
      assert.notEqual(h[4].hash, h[0].hash, 'the facing did not reach drawTank');
      assert.equal(r.after, r.before, 'the main canvas changed size');
      assert.equal(r.cornerLit, 0, 'the borrowed corner was left painted');
      // Ground contact 80% down (72 px) and 50% across (66 px): the contact
      // shadow reaches 0.32 r below it and 1.5 r to the side.
      assert.ok(Math.abs(r.bottom - (72 + 0.32 * 20)) <= 1.5, 'lowest lit row ' + r.bottom);
      assert.ok(Math.abs(r.left - (66 - 1.5 * 20)) <= 1.5, 'leftmost lit column ' + r.left);
    });

    await t('c11 the rack', async () => {
      const r = await cdp.ev(`(() => {
        const keep = localStorage.getItem('cc_loadout'); const out = [];
        try {
          localStorage.setItem('cc_loadout', JSON.stringify(['wall', 'teleport', 'gas', 'mortar', 'minigun'])); out.push(WB_HOST.rack());
          localStorage.removeItem('cc_loadout'); out.push(WB_HOST.rack());
          localStorage.setItem('cc_loadout', JSON.stringify(['gas'])); out.push(WB_HOST.rack());
          localStorage.setItem('cc_loadout', JSON.stringify(['gas', 'gas', 'nuke', 'railgun', 5, null])); out.push(WB_HOST.rack());
          localStorage.setItem('cc_loadout', '{not json'); out.push(WB_HOST.rack());
        } finally { if (keep === null) localStorage.removeItem('cc_loadout'); else localStorage.setItem('cc_loadout', keep); }
        return out;
      })()`);
      assert.deepEqual(r, [['gas', 'mortar', 'minigun'], ['mortar', 'cluster', 'napalm'], ['gas', 'mortar', 'cluster'], ['gas', 'mortar', 'cluster'], ['mortar', 'cluster', 'napalm']]);
    });

    await t("c11 assetV is app.js's own stamp", async () => {
      const r = await cdp.ev(`(() => {
        const tag = [...document.scripts].find((s) => /(^|\\/)app\\.js(\\?|$)/.test(s.getAttribute('src') || ''));
        const m = tag && /[?&]v=(\\d+)/.exec(tag.src);
        return { want: m ? '?v=' + m[1] : '', got: WB_HOST.assetV };
      })()`);
      assert.ok(r.want, 'the served index.html has no ?v= on app.js');
      assert.equal(r.got, r.want);
    });

    await t('c11 a quieter boom', async () => {
      // A stand-in AudioContext records the two gains boom() opens with.
      const r = await cdp.ev(`(() => {
        const gains = [];
        const node = () => ({ connect(n) { return n; }, start() {}, stop() {} });
        const param = (list) => ({ setValueAtTime(v) { if (list) list.push(v); }, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} });
        const fake = { state: 'running', currentTime: 0, sampleRate: 1000, destination: {},
          createBufferSource: () => ({ ...node(), buffer: null }),
          createBuffer: (c, n) => ({ getChannelData: () => new Float32Array(n) }),
          createBiquadFilter: () => ({ ...node(), type: '', Q: { value: 0 }, frequency: param() }),
          createGain: () => ({ ...node(), gain: param(gains) }),
          createOscillator: () => ({ ...node(), type: '', frequency: param() }) };
        const keep = { ctx: Audio.ctx, muted: Audio.muted };
        Audio.ctx = fake; Audio.muted = false;
        try {
          Audio.boom(700); const plain = gains.splice(0);
          Audio.boom(700, 0.45); const quiet = gains.splice(0);
          WB_HOST.audio.boom(700); const bridged = gains.splice(0);
          return { plain, quiet, bridged };
        } finally { Audio.ctx = keep.ctx; Audio.muted = keep.muted; }
      })()`);
      assert.deepEqual(r.plain, [Math.min(0.5, 0.25 + 700 / 1400), 0.3]);
      assert.deepEqual(r.quiet, r.plain.map((g) => g * 0.45));
      assert.deepEqual(r.bridged, r.plain);
    });

    await t('c11 state frames reach CC_WB', async () => {
      const r = await cdp.ev(`(() => {
        window.__wbEvents = 0; document.addEventListener('cc:wb', () => { window.__wbEvents++; });
        const q0 = wbQueue.length;
        const now = Date.now() + 5000;
        const next = { at: now + 600000, boss: 'cratermaw' };
        handle({ type: 'wb', op: 'state', on: true, next, live: null, dev: null, now });
        const seen = { on: CC_WB.on, next: CC_WB.next, live: CC_WB.live, dev: CC_WB.dev, offset: CC_WB.offset, lag: Date.now() - CC_WB.at, events: window.__wbEvents, queued: wbQueue.length - q0 };
        for (const f of [{ op: 'snap', n: 1 }, { op: 'dev', n: 2 }, { op: 'tick', n: 3 }, { op: 'record', n: 4 }, { op: 'carry', n: 5 }, { op: 'impact', n: 6 }]) handle({ type: 'wb', ...f });
        return { ...seen, after: wbQueue.slice(q0).map((f) => f.op + f.n), events2: window.__wbEvents };
      })()`);
      assert.equal(r.on, true);
      assert.deepEqual(r.next, { at: r.next.at, boss: 'cratermaw' });
      assert.equal(r.live, null);
      assert.equal(r.dev, null);
      assert.ok(r.offset > 4900 && r.offset <= 5000, 'offset ' + r.offset);
      assert.ok(r.lag >= 0 && r.lag < 1000, 'at ' + r.lag + ' ms ago');
      assert.equal(r.events, 1, 'cc:wb events');
      assert.equal(r.queued, 0, 'a state frame was queued for the fight');
      // A fight frame before the module exists waits in wbQueue, in arrival
      // order; the replies to the Bay controls and the Service record never do.
      assert.deepEqual(r.after, ['snap1', 'tick3', 'impact6']);
      assert.equal(r.events2, 1, 'a fight frame raised cc:wb');
    });

    await t('c11 the canvas cap', async () => {
      // A device-pixel-ratio change alone fires no resize event, so the
      // canvas is resized by hand, as the page does on a real resize.
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 3, mobile: false });
      if (!(await cdp.until('devicePixelRatio === 3 && (resize(), canvas.width === Math.round(view.cssW * 3)) && view.cssW > 100', 5000))) throw new Error('the DPR-3 emulation never reached the canvas');
      const r = await cdp.ev(`(() => {
        WB_HOST.setDprCap(1.5); const a = { w: canvas.width, h: canvas.height, cssW: view.cssW, cssH: view.cssH };
        resize(); const again = canvas.width;
        WB_HOST.setDprCap(3); const b = { w: canvas.width, h: canvas.height, cssW: view.cssW, cssH: view.cssH };
        return { a, again, b };
      })()`);
      assert.equal(r.a.w, Math.round(r.a.cssW * 1.5));
      assert.equal(r.a.h, Math.round(r.a.cssH * 1.5));
      assert.equal(r.again, r.a.w, 'a resize under the cap did not keep it');
      assert.equal(r.b.w, Math.round(r.b.cssW * 3));
      assert.equal(r.b.h, Math.round(r.b.cssH * 3));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 874, height: 402, deviceScaleFactor: 2, mobile: false });
      await cdp.until('devicePixelRatio === 2 && (resize(), canvas.width === Math.round(view.cssW * 2))', 5000);
    });

    await t('c11 the fight screen and the dock', async () => {
      await stubSocket(cdp);
      const r = await cdp.ev(`(() => {
        WB_HOST.screen.enterFight();
        const rack = WB_HOST.rack();
        const weapons = ['cannon', ...rack].map((id) => S.weaponById[id] || { id, name: id, ammo: 2, desc: '' });
        WB_HOST.dock.enter({ facing: -1, weapons, ammo: { [rack[0]]: 2, [rack[1]]: 3, [rack[2]]: 1 } });
        const inFight = { game: $('game').classList.contains('active'), wbf: $('game').classList.contains('wbf'), playing: S.playing, anim: S.anim, terrain: S.terrain,
          particles: S.particles.length, rings: S.rings.length, flash: S.flash, shake: S.shake, killcam: S.killcam,
          you: S.you, facing: S.facing[0], aim: WB_HOST.dock.aim(), selected: S.selected, cannon: S.ammo.cannon,
          chips: [...document.querySelectorAll('#weaponStrip .wchip')].map((c) => c.dataset.wid), rack };
        WB_HOST.dock.fire({ frac: 0.5, label: 'RELOAD', disabled: true });
        const fire1 = { disabled: $('fireBtn').disabled, label: document.querySelector('#fireBtn .fb-label').textContent };
        WB_HOST.dock.fire({ frac: 1, disabled: false });
        const fire2 = { disabled: $('fireBtn').disabled, label: document.querySelector('#fireBtn .fb-label').textContent };
        WB_HOST.dock.ammo({ [rack[0]]: 0 });
        const emptied = !!document.querySelector('#weaponStrip .wchip.empty[data-wid="' + rack[0] + '"]');
        WB_HOST.setDprCap(1.5);
        localStorage.setItem('cc_resume', JSON.stringify({ code: 'QWER', token: 'tok-held' }));
        __tx.length = 0;
        WB_HOST.dock.leave();
        WB_HOST.screen.leaveFight('test');
        const held = { wbf: $('game').classList.contains('wbf'), sent: __tx.slice(), full: canvas.width === Math.round(view.cssW * Math.min(3, devicePixelRatio)),
          label: document.querySelector('#fireBtn .fb-label').textContent };
        localStorage.removeItem('cc_resume');
        WB_HOST.screen.enterFight();
        __tx.length = 0;
        WB_HOST.screen.leaveFight('test');
        const home = { bay: $('bay').classList.contains('active'), scr: (Bay.where() || {}).scr, wbf: $('game').classList.contains('wbf'), sent: __tx.slice() };
        return { inFight, fire1, fire2, emptied, held, home };
      })()`);
      const f = r.inFight;
      assert.deepEqual({ game: f.game, wbf: f.wbf, playing: f.playing, anim: f.anim, terrain: f.terrain, particles: f.particles, rings: f.rings, flash: f.flash, shake: f.shake, killcam: f.killcam },
        { game: true, wbf: true, playing: false, anim: null, terrain: null, particles: 0, rings: 0, flash: 0, shake: 0, killcam: null });
      assert.deepEqual({ you: f.you, facing: f.facing, aim: f.aim, selected: f.selected, cannon: f.cannon }, { you: 0, facing: -1, aim: { angle: 45, power: 60 }, selected: 'cannon', cannon: 99 });
      assert.deepEqual(f.chips, ['cannon', ...f.rack]);
      assert.deepEqual(r.fire1, { disabled: true, label: 'RELOAD' });
      assert.deepEqual(r.fire2, { disabled: false, label: 'FIRE' });
      assert.ok(r.emptied, 'dock.ammo did not reach the strip');
      assert.deepEqual(r.held, { wbf: false, sent: [{ type: 'resume', code: 'QWER', token: 'tok-held' }], full: true, label: 'FIRE' });
      assert.deepEqual(r.home, { bay: true, scr: 'home', wbf: false, sent: [] });
    });
    await t('c11 no page errors', () => { assert.deepEqual(cdp.errors, []); });
    cdp.errors.length = 0;

    // ---- every hello carries the capability, on the tapped socket --------
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: TAP_SOCKET });
    await t("c11 every hello carries the World Boss capability", async () => {
      // The guest hello: boot's own, on the real socket.
      if (!(await cdp.until(`__tx.some((f) => f.type === 'hello')`, 8000))) throw new Error('boot sent no hello');
      // The token hello and the sign-out hello, through their own senders.
      const r = await cdp.ev(`(async () => {
        const keep = { enabled: Cloud.enabled, token: Cloud.token, signOut: Cloud.signOut, confirm: window.confirm };
        try {
          Cloud.enabled = () => true; Cloud.token = async () => 'tok-c11';
          S.ws.ccHello = false;
          await sendHello(S.ws);
          window.confirm = () => true; Cloud.signOut = async () => {};
          await $('accSignOutBtn').onclick();
        } finally { Cloud.enabled = keep.enabled; Cloud.token = keep.token; Cloud.signOut = keep.signOut; window.confirm = keep.confirm; }
        return __tx.slice();
      })()`);
      const hellos = r.filter((f) => f.type === 'hello');
      const guest = hellos.find((f) => !('token' in f));
      const token = hellos.find((f) => f.token === 'tok-c11');
      const out = hellos.find((f) => 'token' in f && f.token === null);
      assert.deepEqual(guest, { type: 'hello', caps: ['wb1'] });
      assert.deepEqual(token, { type: 'hello', token: 'tok-c11', caps: ['wb1'] });
      assert.deepEqual(out, { type: 'hello', token: null, caps: ['wb1'] });
      assert.ok(hellos.every((f) => JSON.stringify(f.caps) === '["wb1"]'), JSON.stringify(hellos));
      assert.ok(r.filter((f) => f.type !== 'hello').every((f) => !('caps' in f)), 'a frame other than hello carries caps');
    });

    // ---- the refresh is measured at home, once, from rAF intervals -------
    // The clock shim replaces requestAnimationFrame before any page script:
    // every callback still runs, every 5 ms, but at a timestamp that moves
    // only by window.__rafSteps (in turn) and stands still while it is null,
    // so the suite decides what the display's refresh is and when it passes.
    const RAF_SHIM = (steps) => `(() => {
      let q = [], t = performance.now(), k = 0, id = 0;
      window.__rafSteps = ${JSON.stringify(steps)};
      window.requestAnimationFrame = (cb) => { q.push([++id, cb]); return id; };
      window.cancelAnimationFrame = (n) => { q = q.filter((e) => e[0] !== n); };
      setInterval(() => {
        const s = window.__rafSteps;
        if (s && s.length) t += s[k++ % s.length];
        const run = q; q = [];
        for (const [, cb] of run) { try { cb(t); } catch (e) { setTimeout(() => { throw e; }); } }
      }, 5);
    })();`;
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: RAF_SHIM([16.6, 16.7, 16.8]) });
    await t('c11 refresh at home', async () => {
      if (!(await cdp.until('wbRefreshDone === true', 8000))) throw new Error('2 s at home measured nothing');
      const r = await cdp.ev('WB_HOST.refreshMs()');
      assert.ok(Math.abs(r - 16.7) < 1e-6, 'refreshMs ' + r);
    });
    await openGame(cdp, srv.port, { w: 874, h: 402, dpr: 2, init: RAF_SHIM(null) });
    await t('c11 refresh at home only, once per launch', async () => {
      // Time stands still: nothing is measured, and R is 60 Hz's.
      await cdp.ev(`(Bay.show('settings'), true)`);
      await sleep(300);
      assert.equal(await cdp.ev('WB_HOST.refreshMs()'), 16.7);
      // A 120 Hz display, 3 s away from home: still nothing.
      await cdp.ev('(window.__rafSteps = [8.2, 8.3, 8.4], true)');
      await sleep(1800);
      assert.equal(await cdp.ev('wbRefreshDone'), false, 'measured away from home');
      assert.equal(await cdp.ev('WB_HOST.refreshMs()'), 16.7);
      // Home: measured within 2 s.
      await cdp.ev(`(Bay.show('home'), true)`);
      if (!(await cdp.until('wbRefreshDone === true', 8000))) throw new Error('home measured nothing');
      const r = await cdp.ev('WB_HOST.refreshMs()');
      assert.ok(Math.abs(r - 8.3) < 1e-6, 'refreshMs ' + r);
      // Once per launch: a 60 Hz spell at home later changes nothing.
      await cdp.ev(`(window.__rafSteps = [16.6, 16.7, 16.8], Bay.show('settings'), Bay.show('home'), true)`);
      await sleep(1500);
      assert.equal(await cdp.ev('WB_HOST.refreshMs()'), r);
    });
    await t("c11 app.js's refreshFrom is C7's", async () => {
      // The five answers test/wb_detail_unit.mjs pins for wb-detail.js.
      const r = await cdp.ev(`[refreshFrom([16.6, 16.7, 16.8, 120, 16.7]), refreshFrom([8.3, 8.4, 8.3, 8.2, 8.3, 60]), refreshFrom([]), refreshFrom([51, 120, 400]), refreshFrom(undefined)]`);
      assert.deepEqual(r, [16.7, 8.3, 16.7, 16.7, 16.7]);
      const mod = await cdp.ev(`import('/wb/wb-detail.js').then((m) => [[16.6, 16.7, 16.8, 120, 16.7], [8.3, 8.4, 8.3, 8.2, 8.3, 60], [], [51, 120, 400], undefined, [16.6, 16.8], [9, 0, -3, NaN, 12, 30]].map((a) => [m.refreshFrom(a), refreshFrom(a)]))`);
      for (const [a, b] of mod) assert.equal(b, a);
    });
    await t('c11 no page errors on the hello and refresh pages', () => { assert.deepEqual(cdp.errors, []); });
  } finally {
    cdp.close(); srv.stop();
  }
}

clearTimeout(watchdog);
process.exit(failed ? 1 : 0);
